use crate::archive::{is_image_name, list_chapter_pages, nat_cmp, parse_comic_info, read_chapter_page};
use crate::cache::CacheManager;
use crate::db::TankoDb;
use crate::models::{LibraryFolder, ScanProgress};
use crate::nsfw::detect_nsfw;
use once_cell::sync::Lazy;
use regex::Regex;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;

static SCANNING: AtomicBool = AtomicBool::new(false);

static RE_VOL_CH: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:vol\.?|v)\s*(\d+(?:\.\d+)?)\s*(?:ch\.?|c|chapter|ep\.?|#)?\s*(\d+(?:\.\d+)?)?").unwrap()
});
static RE_CH: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:chapter|ch\.?|episode|ep\.?|issue|part|#)\s*(\d+(?:\.\d+)?)").unwrap()
});
static RE_TRAILING_NUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+(?:\.\d+)?)\s*$").unwrap());

pub fn is_scanning() -> bool {
    SCANNING.load(Ordering::SeqCst)
}

pub fn format_from_ext(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_lowercase();
    match ext.as_str() {
        "cbz" | "zip" => Some("cbz"),
        "cbr" | "rar" => Some("cbr"),
        "cb7" | "7z" => Some("cb7"),
        "pdf" => Some("pdf"),
        _ => None,
    }
}

fn parse_chapter_nums(name: &str) -> (Option<f64>, Option<f64>) {
    if let Some(cap) = RE_CH.captures(name) {
        let ch = cap.get(1).and_then(|m| m.as_str().parse::<f64>().ok());
        let vol = RE_VOL_CH
            .captures(name)
            .and_then(|v| v.get(1))
            .and_then(|m| m.as_str().parse::<f64>().ok());
        return (ch, vol);
    }
    if let Some(cap) = RE_VOL_CH.captures(name) {
        let vol = cap.get(1).and_then(|m| m.as_str().parse::<f64>().ok());
        let ch = cap.get(2).and_then(|m| m.as_str().parse::<f64>().ok());
        return (ch, vol);
    }
    if let Some(cap) = RE_TRAILING_NUM.captures(name) {
        let ch = cap.get(1).and_then(|m| m.as_str().parse::<f64>().ok());
        return (ch, None);
    }
    (None, None)
}

#[derive(Clone)]
struct DiscoveredChapter {
    title: String,
    number: Option<f64>,
    volume: Option<f64>,
    path: String,
    format: String,
    page_count: i64,
    file_size: i64,
    comic_info_xml: Option<String>,
    first_page_name: Option<String>,
}

struct DiscoveredSeries {
    title: String,
    path: String,
    chapters: Vec<DiscoveredChapter>,
    local_cover_file: Option<PathBuf>,
}

fn dir_has_direct_images(dir: &Path) -> bool {
    fs::read_dir(dir)
        .ok()
        .map(|rd| {
            rd.flatten()
                .any(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false) && is_image_name(&e.file_name().to_string_lossy()))
        })
        .unwrap_or(false)
}

fn collect_chapters_in_dir(dir: &Path, out: &mut Vec<DiscoveredChapter>, local_cover: &mut Option<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by(|a, b| nat_cmp(&a.file_name().to_string_lossy(), &b.file_name().to_string_lossy()));

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_file() {
            let lower = name.to_lowercase();
            if lower.starts_with("cover.") && is_image_name(&name) && local_cover.is_none() {
                *local_cover = Some(path);
                continue;
            }
            if let Some(fmt) = format_from_ext(&path) {
                let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| name.clone());
                let (ch, vol) = parse_chapter_nums(&stem);
                let file_size = fs::metadata(&path).map(|m| m.len() as i64).unwrap_or(0);
                let (page_count, comic_info_xml, first_page_name) = if fmt == "pdf" {
                    let count = crate::pdf::pdf_page_count(&path) as i64;
                    (count, None, None)
                } else {
                    let info = list_chapter_pages(fmt, &path.to_string_lossy());
                    (info.pages.len() as i64, info.comic_info_xml, info.pages.into_iter().next())
                };
                out.push(DiscoveredChapter {
                    title: stem,
                    number: ch,
                    volume: vol,
                    path: path.to_string_lossy().to_string(),
                    format: fmt.to_string(),
                    page_count,
                    file_size,
                    comic_info_xml,
                    first_page_name,
                });
            }
        } else if ft.is_dir() {
            if dir_has_direct_images(&path) {
                let info = list_chapter_pages("folder", &path.to_string_lossy());
                if !info.pages.is_empty() {
                    let (ch, vol) = parse_chapter_nums(&name);
                    out.push(DiscoveredChapter {
                        title: name,
                        number: ch,
                        volume: vol,
                        path: path.to_string_lossy().to_string(),
                        format: "folder".to_string(),
                        page_count: info.pages.len() as i64,
                        file_size: 0,
                        comic_info_xml: info.comic_info_xml,
                        first_page_name: info.pages.into_iter().next(),
                    });
                }
            } else {
                collect_chapters_in_dir(&path, out, local_cover);
            }
        }
    }
}

fn discover_series(root: &Path) -> Vec<DiscoveredSeries> {
    let mut results = Vec::new();
    let Ok(rd) = fs::read_dir(root) else { return results };
    let mut entries: Vec<_> = rd.flatten().collect();
    entries.sort_by(|a, b| nat_cmp(&a.file_name().to_string_lossy(), &b.file_name().to_string_lossy()));

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_dir() {
            let mut chapters = Vec::new();
            let mut local_cover = None;
            if dir_has_direct_images(&path) {
                let info = list_chapter_pages("folder", &path.to_string_lossy());
                if !info.pages.is_empty() {
                    chapters.push(DiscoveredChapter {
                        title: name.clone(),
                        number: Some(1.0),
                        volume: None,
                        path: path.to_string_lossy().to_string(),
                        format: "folder".to_string(),
                        page_count: info.pages.len() as i64,
                        file_size: 0,
                        comic_info_xml: info.comic_info_xml,
                        first_page_name: info.pages.into_iter().next(),
                    });
                }
            }
            collect_chapters_in_dir(&path, &mut chapters, &mut local_cover);
            if !chapters.is_empty() {
                chapters.sort_by(|a, b| match (a.number, b.number) {
                    (Some(na), Some(nb)) if (na - nb).abs() > f64::EPSILON => na.partial_cmp(&nb).unwrap_or(std::cmp::Ordering::Equal),
                    _ => nat_cmp(&a.title, &b.title),
                });
                results.push(DiscoveredSeries {
                    title: name,
                    path: path.to_string_lossy().to_string(),
                    chapters,
                    local_cover_file: local_cover,
                });
            }
        } else if ft.is_file() {
            if let Some(fmt) = format_from_ext(&path) {
                let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| name.clone());
                let file_size = fs::metadata(&path).map(|m| m.len() as i64).unwrap_or(0);
                let (page_count, comic_info_xml, first_page_name) = if fmt == "pdf" {
                    let count = crate::pdf::pdf_page_count(&path) as i64;
                    (count, None, None)
                } else {
                    let info = list_chapter_pages(fmt, &path.to_string_lossy());
                    (info.pages.len() as i64, info.comic_info_xml, info.pages.into_iter().next())
                };
                results.push(DiscoveredSeries {
                    title: stem.clone(),
                    path: path.to_string_lossy().to_string(),
                    chapters: vec![DiscoveredChapter {
                        title: stem,
                        number: Some(1.0),
                        volume: None,
                        path: path.to_string_lossy().to_string(),
                        format: fmt.to_string(),
                        page_count,
                        file_size,
                        comic_info_xml,
                        first_page_name,
                    }],
                    local_cover_file: None,
                });
            }
        }
    }

    results
}

pub fn scan_library_sync(
    progress_tx: Option<&Sender<ScanProgress>>,
    db: &TankoDb,
    cache: &CacheManager,
    lib: &LibraryFolder,
    force_covers: bool,
) {
    let root = Path::new(&lib.path);
    if !root.exists() {
        return;
    }

    if let Some(tx) = progress_tx {
        let _ = tx.send(ScanProgress {
            phase: "scanning".to_string(),
            library_id: Some(lib.id),
            library_name: Some(lib.name.clone()),
            current: 0,
            total: 1,
            item: Some(lib.name.clone()),
            error: None,
        });
    }

    let discovered = discover_series(root);
    let total = discovered.len();
    let settings = db.get_settings();

    for (idx, ds) in discovered.into_iter().enumerate() {
        if let Some(tx) = progress_tx {
            let _ = tx.send(ScanProgress {
                phase: "scanning".to_string(),
                library_id: Some(lib.id),
                library_name: Some(lib.name.clone()),
                current: idx + 1,
                total: total.max(1),
                item: Some(ds.title.clone()),
                error: None,
            });
        }

        let mut author = String::new();
        let mut artist = String::new();
        let mut publisher = String::new();
        let mut year = None;
        let mut synopsis = String::new();
        let mut genres = Vec::new();
        let mut tags = Vec::new();
        let mut direction: Option<String> = None;

        for ch in &ds.chapters {
            if let Some(xml) = &ch.comic_info_xml {
                if let Some(ci) = parse_comic_info(xml) {
                    if author.is_empty() {
                        if let Some(w) = ci.writer { author = w; }
                    }
                    if artist.is_empty() {
                        if let Some(p) = ci.penciller { artist = p; }
                    }
                    if publisher.is_empty() {
                        if let Some(pub_) = ci.publisher { publisher = pub_; }
                    }
                    if year.is_none() { year = ci.year; }
                    if synopsis.is_empty() {
                        if let Some(s) = ci.summary { synopsis = s; }
                    }
                    if genres.is_empty() && !ci.genres.is_empty() { genres = ci.genres; }
                    if tags.is_empty() && !ci.tags.is_empty() { tags = ci.tags; }
                    if direction.is_none() {
                        if let Some(m) = ci.manga {
                            if m.eq_ignore_ascii_case("YesAndRightToLeft") {
                                direction = Some("rtl".to_string());
                            } else if m.eq_ignore_ascii_case("No") {
                                direction = Some("ltr".to_string());
                            }
                        }
                    }
                }
            }
        }

        let ch_titles: Vec<String> = ds.chapters.iter().map(|c| c.title.clone()).collect();
        let is_nsfw = if settings.auto_detect_nsfw {
            detect_nsfw(&ds.title, &ds.path, &genres, &tags, &synopsis, &ch_titles)
        } else {
            false
        };

        let Ok((series_id, custom_cover)) = db.upsert_series_from_scan(
            lib.id,
            &ds.title,
            &ds.path,
            &author,
            &artist,
            &publisher,
            year,
            &synopsis,
            &genres,
            &tags,
            is_nsfw,
            direction.as_deref(),
        ) else {
            continue;
        };

        for (cidx, ch) in ds.chapters.iter().enumerate() {
            let _ = db.upsert_chapter_from_scan(
                series_id,
                &ch.title,
                ch.number,
                ch.volume,
                &ch.path,
                "",
                &ch.format,
                ch.page_count,
                ch.file_size,
                cidx as i64,
            );
        }

        let existing_cover = db.get_series_by_id(series_id).and_then(|s| s.cover_path);
        let need_cover = !custom_cover
            && (force_covers || existing_cover.as_ref().map(|p| !Path::new(p).exists()).unwrap_or(true));

        if need_cover {
            let mut saved_cover: Option<String> = None;
            if let Some(cover_file) = &ds.local_cover_file {
                if let Ok(bytes) = fs::read(cover_file) {
                    saved_cover = cache.save_cover_bytes(&format!("series-{series_id}"), &bytes);
                }
            }
            if saved_cover.is_none() {
                for ch in &ds.chapters {
                    if ch.format == "pdf" {
                        if let Some(bytes) = crate::pdf::render_pdf_page_jpeg(Path::new(&ch.path), 0, 420) {
                            saved_cover = cache.save_cover_bytes(&format!("series-{series_id}"), &bytes);
                            if saved_cover.is_some() {
                                break;
                            }
                        }
                        continue;
                    }
                    if let Some(page_name) = &ch.first_page_name {
                        if let Some(bytes) = read_chapter_page(&ch.format, &ch.path, page_name) {
                            saved_cover = cache.save_cover_bytes(&format!("series-{series_id}"), &bytes);
                            if saved_cover.is_some() {
                                break;
                            }
                        }
                    }
                }
            }
            if let Some(cp) = saved_cover {
                db.update_series_cover(series_id, Some(&cp), false);
            }
        }
    }

    db.mark_library_scanned(lib.id);
}

pub fn scan_all_libraries_sync(
    progress_tx: Option<&Sender<ScanProgress>>,
    db: &TankoDb,
    cache: &CacheManager,
    force_covers: bool,
) {
    if SCANNING.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(tx) = progress_tx {
        let _ = tx.send(ScanProgress {
            phase: "starting".to_string(),
            library_id: None,
            library_name: None,
            current: 0,
            total: 0,
            item: None,
            error: None,
        });
    }

    let libs = db.get_libraries();
    for lib in &libs {
        scan_library_sync(progress_tx, db, cache, lib, force_covers);
    }

    if let Some(tx) = progress_tx {
        let _ = tx.send(ScanProgress {
            phase: "done".to_string(),
            library_id: None,
            library_name: None,
            current: 1,
            total: 1,
            item: None,
            error: None,
        });
    }
    SCANNING.store(false, Ordering::SeqCst);
}
