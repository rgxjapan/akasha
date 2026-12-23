//! Library discovery and scanning. A faithful port of v1 electron/scanner.ts.

use crate::archive::{
    clean_title, clear_archive_caches, detect_chapters_in_page_list, format_from_name, is_archive_or_pdf_name,
    is_image_name, list_chapter_pages, nat_cmp, parse_chapter_number, parse_comic_info, read_chapter_page,
    ParsedComicInfo,
};
use crate::cache::{now_ms, CacheManager};
use crate::db::{AkashaDb, UpsertChapterInput, UpsertSeriesInput};
use crate::models::{LibraryFolder, ScanProgress, ScanReport};
use crate::nsfw::{detect_nsfw, NsfwCheckInput};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

static SCANNING: AtomicBool = AtomicBool::new(false);

pub type ProgressFn<'a> = &'a (dyn Fn(ScanProgress) + Send + Sync);

pub fn is_scanning() -> bool {
    SCANNING.load(Ordering::SeqCst)
}

const COVER_FILENAMES: &[&str] = &[
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",
    "folder.jpg",
    "folder.jpeg",
    "folder.png",
    "poster.jpg",
    "poster.png",
];

#[derive(Debug, Clone)]
pub struct DiscoveredChapter {
    pub path: String,
    pub title: String,
    pub format: &'static str,
    pub file_size: i64,
    pub volume_hint: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct DiscoveredSeries {
    pub path: String,
    pub title: String,
    pub cover_file: Option<PathBuf>,
    pub comic_info_file: Option<PathBuf>,
    pub chapters: Vec<DiscoveredChapter>,
}

struct DirEntryInfo {
    name: String,
    path: PathBuf,
    is_file: bool,
    is_dir: bool,
}

/// Visible entries of a directory in natural order. Follows symlinks / junctions like fs.stat would.
fn read_entries(dir: &Path) -> std::io::Result<Vec<DirEntryInfo>> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let Ok(meta) = fs::metadata(&path) else { continue };
        out.push(DirEntryInfo { name, path, is_file: meta.is_file(), is_dir: meta.is_dir() });
    }
    out.sort_by(|a, b| nat_cmp(&a.name, &b.name));
    Ok(out)
}

fn file_size(path: &Path) -> i64 {
    fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0)
}

/// Total size of the files directly inside a folder chapter.
fn dir_size(dir: &Path) -> i64 {
    read_entries(dir)
        .map(|entries| entries.iter().filter(|e| e.is_file).map(|e| file_size(&e.path)).sum())
        .unwrap_or(0)
}

struct Collected {
    chapters: Vec<DiscoveredChapter>,
    cover_file: Option<PathBuf>,
    comic_info_file: Option<PathBuf>,
}

fn collect_chapters_in_series_dir(series_dir: &Path, depth: usize, volume_hint: Option<f64>) -> std::io::Result<Collected> {
    let entries = read_entries(series_dir)?;
    let mut chapters: Vec<DiscoveredChapter> = Vec::new();
    let mut cover_file: Option<PathBuf> = None;
    let mut comic_info_file: Option<PathBuf> = None;
    let mut direct_images = 0usize;

    for entry in &entries {
        if entry.name.starts_with('.') {
            continue;
        }
        if entry.is_file {
            let lower = entry.name.to_lowercase();
            if depth == 0 && COVER_FILENAMES.contains(&lower.as_str()) {
                if cover_file.is_none() {
                    cover_file = Some(entry.path.clone());
                }
            } else if depth == 0 && lower == "comicinfo.xml" {
                comic_info_file = Some(entry.path.clone());
            } else if is_image_name(&entry.name) {
                direct_images += 1;
            } else if let Some(format) = format_from_name(&entry.name) {
                let parsed = parse_chapter_number(&entry.name);
                chapters.push(DiscoveredChapter {
                    path: entry.path.to_string_lossy().to_string(),
                    title: clean_title(&entry.name),
                    format,
                    file_size: file_size(&entry.path),
                    volume_hint: parsed.volume.or(volume_hint),
                });
            }
        } else if entry.is_dir && depth < 2 {
            let sub_entries = read_entries(&entry.path).unwrap_or_default();
            let has_direct_images = sub_entries.iter().any(|se| se.is_file && is_image_name(&se.name));
            let has_nested_media = sub_entries
                .iter()
                .any(|se| (se.is_file && is_archive_or_pdf_name(&se.name)) || (se.is_dir && !se.name.starts_with('.')));

            if has_direct_images {
                let parsed = parse_chapter_number(&entry.name);
                chapters.push(DiscoveredChapter {
                    path: entry.path.to_string_lossy().to_string(),
                    title: clean_title(&entry.name),
                    format: "folder",
                    file_size: dir_size(&entry.path),
                    volume_hint: parsed.volume.or(volume_hint),
                });
            } else if has_nested_media {
                // Likely a volume folder (e.g. "Volume 01/Ch 01.cbz")
                let parsed_vol = parse_chapter_number(&entry.name);
                if let Ok(nested) =
                    collect_chapters_in_series_dir(&entry.path, depth + 1, parsed_vol.volume.or(parsed_vol.number).or(volume_hint))
                {
                    chapters.extend(nested.chapters);
                }
            }
        }
    }

    // A series folder that holds images directly (and no child chapters) is a single-chapter series.
    if chapters.is_empty() && direct_images > 0 {
        chapters.push(DiscoveredChapter {
            path: series_dir.to_string_lossy().to_string(),
            title: "Chapter 1".to_string(),
            format: "folder",
            file_size: dir_size(series_dir),
            volume_hint: None,
        });
    }

    chapters.sort_by(|a, b| nat_cmp(&a.path, &b.path));
    Ok(Collected { chapters, cover_file, comic_info_file })
}

pub fn discover_library(library_path: &Path) -> std::io::Result<Vec<DiscoveredSeries>> {
    let mut discovered = Vec::new();
    for entry in read_entries(library_path)? {
        if entry.name.starts_with('.') {
            continue;
        }
        if entry.is_dir {
            let result = collect_chapters_in_series_dir(&entry.path, 0, None)?;
            if !result.chapters.is_empty() {
                discovered.push(DiscoveredSeries {
                    path: entry.path.to_string_lossy().to_string(),
                    title: clean_title(&entry.name),
                    cover_file: result.cover_file,
                    comic_info_file: result.comic_info_file,
                    chapters: result.chapters,
                });
            }
        } else if entry.is_file {
            if let Some(format) = format_from_name(&entry.name) {
                let path = entry.path.to_string_lossy().to_string();
                discovered.push(DiscoveredSeries {
                    path: path.clone(),
                    title: clean_title(&entry.name),
                    cover_file: None,
                    comic_info_file: None,
                    chapters: vec![DiscoveredChapter {
                        path,
                        title: clean_title(&entry.name),
                        format,
                        file_size: file_size(&entry.path),
                        volume_hint: None,
                    }],
                });
            }
        }
    }
    Ok(discovered)
}

fn progress_event(phase: &str, lib: Option<&LibraryFolder>, current: usize, total: usize) -> ScanProgress {
    ScanProgress {
        phase: phase.to_string(),
        library_id: lib.map(|l| l.id),
        library_name: lib.map(|l| l.name.clone()),
        current,
        total,
        item: None,
        error: None,
    }
}

fn compute_series_fingerprint(ds: &DiscoveredSeries) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    let mut mix = |bytes: &[u8]| {
        for &b in bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        h ^= 0xff;
    };
    for ch in &ds.chapters {
        let rel_name = if ch.path == ds.path {
            "."
        } else {
            Path::new(&ch.path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&ch.title)
        };
        mix(rel_name.as_bytes());
        mix(ch.format.as_bytes());
        mix(&ch.file_size.to_le_bytes());
        if let Ok(meta) = fs::metadata(&ch.path) {
            if let Ok(modified) = meta.modified() {
                if let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH) {
                    mix(&(dur.as_millis() as u64).to_le_bytes());
                }
            }
        }
    }
    format!("{h:016x}")
}

fn scan_library_inner(
    db: &AkashaDb,
    cache: &CacheManager,
    library: &LibraryFolder,
    force_covers: bool,
    progress: ProgressFn<'_>,
) -> Result<ScanReport, String> {
    let started = std::time::Instant::now();
    let discovered = discover_library(Path::new(&library.path)).map_err(|e| e.to_string())?;
    let total = discovered.len();
    let mut seen_series_paths: HashSet<String> = HashSet::new();
    let auto_detect_nsfw = db.get_settings().auto_detect_nsfw;
    let mut report = ScanReport {
        library_id: Some(library.id),
        library_name: library.name.clone(),
        total_scanned: total,
        ..Default::default()
    };

    for (idx, ds) in discovered.iter().enumerate() {
        seen_series_paths.insert(ds.path.clone());
        progress(ScanProgress { item: Some(ds.title.clone()), ..progress_event("scanning", Some(library), idx + 1, total) });

        let fp = compute_series_fingerprint(ds);

        // Rename / move recovery: if this path isn't in DB yet, check if an identical fingerprint
        // in the same library moved/renamed from a missing path.
        if db.get_series_by_path(&ds.path).is_none() {
            if let Some(relocated_id) = db.find_series_by_fingerprint(library.id, &fp) {
                if let Some(old_series) = db.get_series_by_id(relocated_id) {
                    if !Path::new(&old_series.path).exists() {
                        db.relocate_series_path(relocated_id, &old_series.path, &ds.path, Some(&ds.title));
                    }
                }
            }
        }

        // Fast incremental skip: if fingerprint matches, chapters exist, and cover is intact,
        // skip reopening archives and skip rewriting unchanged rows.
        if !force_covers {
            if let Some(existing) = db.get_series_by_path(&ds.path) {
                let existing_fp = db.get_series_fingerprint(existing.id);
                let has_chapters = !db.get_chapter_paths_for_series(existing.id).is_empty();
                let cover_ok = existing.cover_path.as_deref().is_some_and(|p| Path::new(p).exists());
                if !existing_fp.is_empty() && existing_fp == fp && has_chapters && cover_ok {
                    report.skipped_unchanged += 1;
                    continue;
                }
            }
        }

        // Optional ComicInfo.xml at the series root, else inside the first chapter
        let mut comic_info: Option<ParsedComicInfo> = ds
            .comic_info_file
            .as_ref()
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|xml| parse_comic_info(&xml));
        if comic_info.is_none() {
            if let Some(first) = ds.chapters.first().filter(|c| c.format != "pdf") {
                comic_info = list_chapter_pages(first.format, &first.path)
                    .comic_info_xml
                    .and_then(|xml| parse_comic_info(&xml));
            }
        }
        let ci = comic_info.unwrap_or_default();
        let title = ci.series.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| ds.title.clone());

        let chapter_titles: Vec<String> = ds.chapters.iter().map(|c| c.title.clone()).collect();
        let chapter_paths: Vec<String> = ds.chapters.iter().map(|c| c.path.clone()).collect();
        let is_nsfw = auto_detect_nsfw
            && detect_nsfw(&NsfwCheckInput {
                title: Some(&title),
                series_path: Some(&ds.path),
                library_name: Some(&library.name),
                chapter_titles: &chapter_titles,
                chapter_paths: &chapter_paths,
                genres: &ci.genres,
                tags: &ci.tags,
                publisher: ci.publisher.as_deref(),
                age_rating: ci.age_rating.as_deref(),
                web: ci.web.as_deref(),
                synopsis: ci.summary.as_deref(),
            });

        let series_id = db.upsert_series(&UpsertSeriesInput {
            library_id: library.id,
            path: &ds.path,
            title: &title,
            author: ci.writer.as_deref(),
            artist: ci.penciller.as_deref().or(ci.inker.as_deref()),
            publisher: ci.publisher.as_deref(),
            year: ci.year,
            synopsis: ci.summary.as_deref(),
            genres: &ci.genres,
            tags: &ci.tags,
            is_nsfw,
            reading_direction: if ci.manga { Some("rtl") } else { None },
        })?;

        let existing_chapter_count = db.get_chapter_paths_for_series(series_id).len();
        let mut seen_chapter_keys: HashSet<String> = HashSet::new();
        let mut seen_archive_paths: HashSet<&str> = HashSet::new();
        let mut first_chapter_cover: Option<String> = None;
        let mut sort_idx = 0i64;

        for (i, ch) in ds.chapters.iter().enumerate() {
            seen_archive_paths.insert(ch.path.as_str());
            let parsed = parse_chapter_number(&ch.title);
            // PDFs are opened and counted by the renderer (pdf.js), exactly as in v1.
            let pages: Vec<String> = if ch.format == "pdf" {
                Vec::new()
            } else {
                list_chapter_pages(ch.format, &ch.path).pages
            };

            // Unified chapter grouping for BOTH local folders and archives (01 (1).jpg, 02 (1).jpg, etc.)
            let archive_slices = if ch.format != "pdf" && pages.len() >= 2 {
                detect_chapters_in_page_list(&pages).filter(|s| s.len() >= 2)
            } else {
                None
            };

            let mut primary_chapter_id: Option<i64> = None;
            if let Some(slices) = archive_slices {
                for sl in &slices {
                    let approx_size =
                        ((ch.file_size as f64) * (sl.page_count as f64) / (pages.len().max(1) as f64)).round() as i64;
                    let cid = db.upsert_chapter(&UpsertChapterInput {
                        series_id,
                        title: &sl.title,
                        number: sl.number,
                        volume: sl.volume.or(ch.volume_hint),
                        path: &ch.path,
                        sub_key: &sl.sub_key,
                        page_start: Some(sl.page_start),
                        page_end: Some(sl.page_end),
                        format: ch.format,
                        page_count: sl.page_count,
                        file_size: approx_size,
                        sort_order: sort_idx,
                    })?;
                    sort_idx += 1;
                    seen_chapter_keys.insert(format!("{}::{}", ch.path, sl.sub_key));
                    primary_chapter_id.get_or_insert(cid);
                }
            } else {
                // Keep virtual chapters already split by PDF outline, the visual detector or compound codes
                let existing_splits: Vec<String> = db
                    .get_chapter_paths_for_series(series_id)
                    .into_iter()
                    .filter(|r| {
                        r.path == ch.path
                            && (r.sub_key.starts_with("pdf:") || r.sub_key.starts_with("vis:") || r.sub_key.starts_with("api:"))
                    })
                    .map(|r| r.sub_key)
                    .collect();

                if existing_splits.len() >= 2 {
                    for sub_key in existing_splits {
                        seen_chapter_keys.insert(format!("{}::{}", ch.path, sub_key));
                    }
                } else {
                    let cid = db.upsert_chapter(&UpsertChapterInput {
                        series_id,
                        title: &ch.title,
                        number: parsed.number,
                        volume: parsed.volume.or(ch.volume_hint),
                        path: &ch.path,
                        sub_key: "",
                        page_start: None,
                        page_end: None,
                        format: ch.format,
                        page_count: pages.len() as i64,
                        file_size: ch.file_size,
                        sort_order: sort_idx,
                    })?;
                    sort_idx += 1;
                    seen_chapter_keys.insert(format!("{}::", ch.path));
                    primary_chapter_id = Some(cid);
                }
            }

            // Cover from the first page of the first chapter / archive
            if let (0, false, Some(first_page), Some(cid)) = (i, ch.format == "pdf", pages.first(), primary_chapter_id) {
                let existing_cover = db.get_series_by_path(&ds.path).and_then(|s| s.cover_path);
                let needs_cover = force_covers || !existing_cover.as_deref().is_some_and(|p| Path::new(p).exists());
                if needs_cover {
                    let cover_key = format!("chapter:{}", ch.path);
                    let target = cache.cover_file_path(&cover_key);
                    if force_covers || !target.exists() {
                        if let Some(saved) = read_chapter_page(ch.format, &ch.path, first_page)
                            .and_then(|bytes| cache.save_cover_from_buffer(&cover_key, &bytes, 480))
                        {
                            db.update_chapter_cover(cid, Some(&saved));
                            first_chapter_cover = Some(saved);
                        }
                    } else {
                        let existing = target.to_string_lossy().to_string();
                        db.update_chapter_cover(cid, Some(&existing));
                        first_chapter_cover = Some(existing);
                    }
                }
            }
        }

        // Drop chapters that vanished from disk (or unsplit placeholders replaced by virtual chapters)
        for ec in db.get_chapter_paths_for_series(series_id) {
            let key = format!("{}::{}", ec.path, ec.sub_key);
            if !seen_chapter_keys.contains(&key) || !seen_archive_paths.contains(ec.path.as_str()) {
                db.delete_chapter_by_id(ec.id);
            }
        }

        // Series cover: prefer an explicit cover.jpg unless the user picked a custom cover
        if let Some(meta) = db.get_series_by_path(&ds.path) {
            if !meta.custom_cover || force_covers {
                let current_ok = meta.cover_path.as_deref().is_some_and(|p| Path::new(p).exists());
                if force_covers || !current_ok {
                    let explicit = ds
                        .cover_file
                        .as_ref()
                        .and_then(|f| fs::read(f).ok())
                        .and_then(|raw| cache.save_cover_from_buffer(&format!("series-cover:{}", ds.path), &raw, 520));
                    if let Some(cover) = explicit.or(first_chapter_cover) {
                        db.update_series_cover(series_id, Some(&cover), false);
                    }
                }
            }
        }

        if sort_idx as usize > existing_chapter_count {
            report.new_chapters += sort_idx as usize - existing_chapter_count;
        }
        db.set_series_fingerprint(series_id, &fp);
    }

    // Drop series that no longer exist in this library folder
    for es in db.get_series_paths_in_library(library.id) {
        if !seen_series_paths.contains(es.path.as_str()) {
            db.delete_series_by_id(es.id);
        }
    }

    db.mark_library_scanned(library.id);
    report.duration_ms = started.elapsed().as_millis() as u64;
    report.finished_at = now_ms();
    db.save_scan_report(&report);
    Ok(report)
}

/// Scans one library. With emit_done the "done" / "error" phases are reported too (single-library
/// scans); scan_all passes false and reports one final "done" itself.
pub fn scan_library(
    db: &AkashaDb,
    cache: &CacheManager,
    library: &LibraryFolder,
    force_covers: bool,
    emit_done: bool,
    progress: ProgressFn<'_>,
) -> Result<ScanReport, String> {
    if !Path::new(&library.path).exists() {
        let msg = format!("Folder not found: {}", library.path);
        progress(ScanProgress {
            error: Some(msg.clone()),
            ..progress_event("error", Some(library), 0, 0)
        });
        return Ok(ScanReport {
            library_id: Some(library.id),
            library_name: library.name.clone(),
            failed: 1,
            errors: vec![msg],
            finished_at: now_ms(),
            ..Default::default()
        });
    }

    let owns_scan_flag = !SCANNING.swap(true, Ordering::SeqCst);
    progress(progress_event("starting", Some(library), 0, 0));
    let result = scan_library_inner(db, cache, library, force_covers, progress);
    if owns_scan_flag {
        SCANNING.store(false, Ordering::SeqCst);
    }

    match result {
        Ok(report) => {
            if emit_done {
                progress(progress_event("done", Some(library), report.total_scanned, report.total_scanned));
            }
            Ok(report)
        }
        Err(err) => {
            if emit_done {
                progress(ScanProgress { error: Some(err.clone()), ..progress_event("error", Some(library), 0, 0) });
                Ok(ScanReport {
                    library_id: Some(library.id),
                    library_name: library.name.clone(),
                    failed: 1,
                    errors: vec![err],
                    finished_at: now_ms(),
                    ..Default::default()
                })
            } else {
                Err(err)
            }
        }
    }
}

/// Scans every library. Returns false (and does nothing) when a scan is already running.
pub fn scan_all(db: &AkashaDb, cache: &CacheManager, force_covers: bool, progress: ProgressFn<'_>) -> bool {
    if SCANNING.swap(true, Ordering::SeqCst) {
        return false;
    }
    clear_archive_caches();
    let libraries = db.get_libraries();
    let mut failure: Option<String> = None;
    for lib in &libraries {
        if lib.path.starts_with("gdrive://") {
            continue;
        }
        if let Err(err) = scan_library(db, cache, lib, force_covers, false, progress) {
            failure = Some(err);
            break;
        }
    }
    SCANNING.store(false, Ordering::SeqCst);
    match failure {
        Some(err) => progress(ScanProgress { error: Some(err), ..progress_event("error", None, 0, 0) }),
        None => progress(progress_event("done", None, libraries.len(), libraries.len())),
    }
    true
}
