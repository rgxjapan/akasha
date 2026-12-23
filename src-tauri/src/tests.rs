//! Backend tests against the bundled demo library and synthetic libraries in a temp folder.
//! They pin down the behaviour the original (v1) interface relies on.

use crate::cache::CacheManager;
use crate::db::AkashaDb;
use crate::models::*;
use crate::scanner::scan_library;
use crate::{build_reader_payload, read_chapter_page_at};
use serde_json::json;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "akasha-test-{tag}-{}-{}-{}",
            std::process::id(),
            crate::cache::now_ms(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn build_synthetic_library(root: &Path) {
    // 1x1 valid PNG
    const PNG: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
        0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0,
        0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
        0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    // Kurogane Horizon: 2 folder chapters (5 pages each) + cover.jpg
    let kh = root.join("Kurogane Horizon");
    let kh1 = kh.join("Chapter 01 - Iron Clouds");
    let kh2 = kh.join("Chapter 02 - Glass Archipelago");
    fs::create_dir_all(&kh1).unwrap();
    fs::create_dir_all(&kh2).unwrap();
    fs::write(kh.join("cover.jpg"), PNG).unwrap();
    for p in ["001.png", "002.png", "003.png", "004.png", "005.png"] {
        fs::write(kh1.join(p), PNG).unwrap();
        fs::write(kh2.join(p), PNG).unwrap();
    }
    // Paper Lantern Alley: 2 CBZ chapters
    let pla = root.join("Paper Lantern Alley");
    fs::create_dir_all(&pla).unwrap();
    write_zip(&pla.join("Chapter 01.cbz"), &["001.png", "002.png", "003.png", "004.png", "005.png"]);
    write_zip(&pla.join("Chapter 02.cbz"), &["001.png", "002.png"]);
    // Driftwood Signal: single CBZ chapter
    let ds = root.join("Driftwood Signal");
    fs::create_dir_all(&ds).unwrap();
    write_zip(&ds.join("Chapter 01.cbz"), &["001.png", "002.png"]);
    // Solstice Meridian: PDF
    let sm = root.join("Solstice Meridian");
    fs::create_dir_all(&sm).unwrap();
    fs::write(sm.join("Volume 01.pdf"), b"%PDF-1.4\n%%EOF").unwrap();
}

fn quiet(_p: ScanProgress) {}

struct Fixture {
    _tmp: TempDir,
    db: AkashaDb,
    cache: CacheManager,
    library_dir: PathBuf,
    lib: LibraryFolder,
}

/// A private synthetic library, added and scanned once.
fn demo_fixture(tag: &str) -> Fixture {
    let tmp = TempDir::new(tag);
    let library_dir = tmp.path().join("library");
    build_synthetic_library(&library_dir);
    let data_dir = tmp.path().join("data");
    let db = AkashaDb::open(&data_dir).unwrap();
    let cache = CacheManager::new(&data_dir);
    let lib = db.add_library(&library_dir.to_string_lossy(), Some("TestLib"), false).unwrap();
    scan_library(&db, &cache, &lib, false, true, &quiet).unwrap();
    Fixture { _tmp: tmp, db, cache, library_dir, lib }
}

fn series_named(db: &AkashaDb, title: &str) -> Series {
    db.get_all_series()
        .into_iter()
        .find(|s| s.title == title)
        .unwrap_or_else(|| panic!("series {title} not found"))
}

fn write_zip(path: &Path, entries: &[&str]) {
    let file = fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    // A tiny valid 1x1 PNG so covers / thumbnails can be decoded.
    let png: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41,
        0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D, 0x1D, 0x00, 0x00,
        0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    for name in entries {
        zip.start_file(*name, opts).unwrap();
        zip.write_all(png).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn demo_library_scans_like_v1() {
    let fx = demo_fixture("scan");
    let all = fx.db.get_all_series();
    let titles: Vec<&str> = all.iter().map(|s| s.title.as_str()).collect();
    assert_eq!(titles, ["Driftwood Signal", "Kurogane Horizon", "Paper Lantern Alley", "Solstice Meridian"]);

    // cover.jpg in the series folder is the cover, not an extra chapter.
    let kurogane = series_named(&fx.db, "Kurogane Horizon");
    let chapters = fx.db.get_chapters_by_series(kurogane.id);
    let ch_titles: Vec<&str> = chapters.iter().map(|c| c.title.as_str()).collect();
    assert_eq!(ch_titles, ["Chapter 01 - Iron Clouds", "Chapter 02 - Glass Archipelago"]);
    assert!(chapters.iter().all(|c| c.format == "folder" && c.page_count == 5 && c.file_size > 0));
    assert_eq!(chapters[0].number, Some(1.0));
    assert_eq!(chapters[1].number, Some(2.0));
    assert_eq!((kurogane.chapter_count, kurogane.total_pages, kurogane.read_pages), (2, 10, 0));
    assert_eq!(kurogane.resume_chapter_id, Some(chapters[0].id));

    let paper = series_named(&fx.db, "Paper Lantern Alley");
    let paper_chapters = fx.db.get_chapters_by_series(paper.id);
    assert_eq!(paper_chapters.len(), 2);
    assert!(paper_chapters.iter().all(|c| c.format == "cbz" && c.page_count > 0 && c.sub_key.is_empty()));

    let drift = series_named(&fx.db, "Driftwood Signal");
    let drift_chapters = fx.db.get_chapters_by_series(drift.id);
    assert_eq!(drift_chapters.len(), 1);
    assert_eq!(drift_chapters[0].format, "cbz");
    assert!(drift_chapters[0].page_count > 0);

    // PDFs are counted by the renderer (pdf.js), so the scanner leaves the count at 0.
    let solstice = series_named(&fx.db, "Solstice Meridian");
    let pdf = &fx.db.get_chapters_by_series(solstice.id)[0];
    assert_eq!((pdf.format.as_str(), pdf.page_count), ("pdf", 0));

    for s in &all {
        assert!(!s.is_nsfw, "{} must not be flagged", s.title);
        assert!(!s.nsfw_checked, "{} must stay eligible for the visual scan", s.title);
        if s.title != "Solstice Meridian" {
            let cover = s.cover_path.as_deref().unwrap_or_else(|| panic!("{} has no cover", s.title));
            assert!(Path::new(cover).is_file());
        }
    }

    // Every non-PDF chapter is actually readable.
    for s in &all {
        for ch in fx.db.get_chapters_by_series(s.id).iter().filter(|c| c.format != "pdf") {
            let (name, bytes) = read_chapter_page_at(ch, 0).unwrap_or_else(|| panic!("page 0 of {}", ch.title));
            assert!(!bytes.is_empty() && crate::archive::is_image_name(&name));
        }
    }
    assert!(fx.db.get_libraries()[0].last_scanned_at.is_some());
    assert_eq!(fx.db.get_libraries()[0].series_count, 4);
}

#[test]
fn rescan_is_stable_and_prunes_removed_items() {
    let fx = demo_fixture("prune");
    let before: Vec<(i64, String)> = fx.db.get_all_series().into_iter().map(|s| (s.id, s.title)).collect();
    let kurogane = series_named(&fx.db, "Kurogane Horizon");
    let ch_ids: Vec<i64> = fx.db.get_chapters_by_series(kurogane.id).iter().map(|c| c.id).collect();

    scan_library(&fx.db, &fx.cache, &fx.lib, false, true, &quiet).unwrap();
    let after: Vec<(i64, String)> = fx.db.get_all_series().into_iter().map(|s| (s.id, s.title)).collect();
    assert_eq!(before, after, "a rescan must not duplicate or renumber series");
    assert_eq!(ch_ids, fx.db.get_chapters_by_series(kurogane.id).iter().map(|c| c.id).collect::<Vec<_>>());

    fs::remove_dir_all(fx.library_dir.join("Kurogane Horizon").join("Chapter 02 - Glass Archipelago")).unwrap();
    fs::remove_dir_all(fx.library_dir.join("Driftwood Signal")).unwrap();
    scan_library(&fx.db, &fx.cache, &fx.lib, false, true, &quiet).unwrap();

    let titles: Vec<String> = fx.db.get_all_series().into_iter().map(|s| s.title).collect();
    assert_eq!(titles, ["Kurogane Horizon", "Paper Lantern Alley", "Solstice Meridian"]);
    assert_eq!(fx.db.get_chapters_by_series(kurogane.id).len(), 1);
}

#[test]
fn rescan_keeps_user_edits_and_nsfw_choice() {
    let fx = demo_fixture("edits");
    let paper = series_named(&fx.db, "Paper Lantern Alley");
    fx.db.update_series_metadata(
        paper.id,
        &SeriesMetadataUpdate { author: Some("  Edited Author ".into()), ..Default::default() },
    );
    fx.db.toggle_nsfw(paper.id);
    scan_library(&fx.db, &fx.cache, &fx.lib, false, true, &quiet).unwrap();
    let again = fx.db.get_series_by_id(paper.id).unwrap();
    assert_eq!(again.author, "Edited Author");
    assert!(again.is_nsfw && again.nsfw_checked, "a manual NSFW flag survives rescans");
}

#[test]
fn virtual_chapters_use_exclusive_ranges_and_survive_rescans() {
    let fx = demo_fixture("splits");
    let paper = series_named(&fx.db, "Paper Lantern Alley");
    let parent = fx.db.get_chapters_by_series(paper.id)[0].clone();
    let total = parent.page_count;
    assert!(total >= 4, "demo cbz needs at least 4 pages, has {total}");

    let splits = vec![
        SplitInput { sub_key: "vis:0".into(), title: "Part A".into(), number: Some(1.0), volume: None, page_start: 0, page_end: 2 },
        SplitInput { sub_key: "vis:1".into(), title: "Part B".into(), number: Some(2.0), volume: None, page_start: 2, page_end: total },
    ];
    let chapters = fx.db.replace_chapter_with_splits(parent.id, &splits);
    let from_parent: Vec<&Chapter> = chapters.iter().filter(|c| c.path == parent.path).collect();
    assert_eq!(from_parent.len(), 2, "the unsplit parent row is replaced");
    assert_eq!((from_parent[0].page_count, from_parent[1].page_count), (2, total - 2));
    assert_eq!(from_parent[0].sort_order, parent.sort_order * 100);
    assert!(fx.db.get_series_by_id(paper.id).unwrap().chapters_checked);

    // Reader URLs and page reads are relative to the virtual chapter.
    let part_b = from_parent[1].clone();
    let payload = build_reader_payload(&fx.db, part_b.id).unwrap();
    assert_eq!(payload.pages.len() as i64, total - 2);
    assert!(payload.pages[0].url.ends_with(&format!("page/{}/0", part_b.id)));
    let all_pages = crate::archive::list_chapter_pages("cbz", &parent.path).pages;
    assert_eq!(payload.pages[0].name, all_pages[2]);
    assert_eq!(read_chapter_page_at(&part_b, 0).unwrap().0, all_pages[2]);
    assert!(read_chapter_page_at(&part_b, (total - 2) as usize).is_none(), "no page past the range");

    // A rescan must not resurrect the whole-file chapter next to its parts.
    scan_library(&fx.db, &fx.cache, &fx.lib, false, true, &quiet).unwrap();
    let after: Vec<Chapter> = fx.db.get_chapters_by_series(paper.id).into_iter().filter(|c| c.path == parent.path).collect();
    assert_eq!(after.iter().map(|c| c.sub_key.as_str()).collect::<Vec<_>>(), ["vis:0", "vis:1"]);

    // A single "split" is ignored.
    let other = fx.db.get_chapters_by_series(paper.id).into_iter().find(|c| c.path != parent.path).unwrap();
    let unchanged = fx.db.replace_chapter_with_splits(other.id, &splits[..1]);
    assert_eq!(unchanged.len(), 1);
    assert_eq!(unchanged[0].id, other.id);
}

#[test]
fn archive_with_chapter_folders_is_split_at_scan_time() {
    let tmp = TempDir::new("multi");
    let library = tmp.path().join("library");
    fs::create_dir_all(library.join("Bundle Series")).unwrap();
    write_zip(
        &library.join("Bundle Series").join("Volume 01.cbz"),
        &["Ch 01/001.png", "Ch 01/002.png", "Ch 02/001.png", "Ch 02/002.png", "Ch 02/003.png"],
    );
    // A loose archive at the library root is a one-chapter series; underscores become spaces.
    write_zip(&library.join("Loose_One_Shot.cbz"), &["1.png", "2.png"]);
    // A folder of images is a single "Chapter 1". As in v1, folder.jpg is picked up as the cover
    // and (being an image in that folder) is also listed as a page of the flat chapter.
    fs::create_dir_all(library.join("Flat Series")).unwrap();
    for name in ["01.png", "02.png", "folder.jpg"] {
        fs::write(library.join("Flat Series").join(name), b"x").unwrap();
    }

    let data = tmp.path().join("data");
    let db = AkashaDb::open(&data).unwrap();
    let cache = CacheManager::new(&data);
    let lib = db.add_library(&library.to_string_lossy(), None, false).unwrap();
    assert_eq!(lib.name, "library");
    scan_library(&db, &cache, &lib, false, true, &quiet).unwrap();

    let bundle = series_named(&db, "Bundle Series");
    let chapters = db.get_chapters_by_series(bundle.id);
    assert_eq!(chapters.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Chapter 1", "Chapter 2"]);
    assert_eq!(chapters.iter().map(|c| c.sub_key.as_str()).collect::<Vec<_>>(), ["dir:Ch 01", "dir:Ch 02"]);
    assert_eq!(chapters.iter().map(|c| (c.page_start, c.page_end, c.page_count)).collect::<Vec<_>>(), [
        (Some(0), Some(2), 2),
        (Some(2), Some(5), 3)
    ]);
    assert!(chapters.iter().all(|c| c.volume == Some(1.0)), "volume comes from the archive name");
    assert_eq!(build_reader_payload(&db, chapters[1].id).unwrap().pages.len(), 3);

    let loose = series_named(&db, "Loose One Shot");
    assert_eq!(db.get_chapters_by_series(loose.id).len(), 1);

    let flat = series_named(&db, "Flat Series");
    let flat_chapters = db.get_chapters_by_series(flat.id);
    assert_eq!(flat_chapters.len(), 1);
    assert_eq!((flat_chapters[0].title.as_str(), flat_chapters[0].page_count), ("Chapter 1", 3));
    assert!(flat.cover_path.is_some());

    // Scans are idempotent for virtual chapters too.
    scan_library(&db, &cache, &lib, false, true, &quiet).unwrap();
    assert_eq!(db.get_chapters_by_series(bundle.id).len(), 2);
}

#[test]
fn missing_library_folder_reports_an_error() {
    let tmp = TempDir::new("missing");
    let data = tmp.path().join("data");
    let db = AkashaDb::open(&data).unwrap();
    let cache = CacheManager::new(&data);
    let lib = db.add_library(&tmp.path().join("nope").to_string_lossy(), None, false).unwrap();
    let phases = std::sync::Mutex::new(Vec::new());
    let record = |p: ScanProgress| phases.lock().unwrap().push((p.phase, p.error));
    scan_library(&db, &cache, &lib, false, true, &record).unwrap();
    let seen = phases.into_inner().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].0, "error");
    assert!(seen[0].1.as_deref().unwrap().starts_with("Folder not found"));
}

#[test]
fn single_library_scan_reports_start_and_done() {
    let tmp = TempDir::new("phases");
    let library = tmp.path().join("library");
    build_synthetic_library(&library);
    let data = tmp.path().join("data");
    let db = AkashaDb::open(&data).unwrap();
    let cache = CacheManager::new(&data);
    let lib = db.add_library(&library.to_string_lossy(), None, false).unwrap();
    let phases = std::sync::Mutex::new(Vec::new());
    let record = |p: ScanProgress| phases.lock().unwrap().push(p.phase);
    scan_library(&db, &cache, &lib, false, true, &record).unwrap();
    let seen = phases.into_inner().unwrap();
    assert_eq!(seen.first().map(String::as_str), Some("starting"));
    assert_eq!(seen.last().map(String::as_str), Some("done"), "the scanning pill must be cleared");
    assert_eq!(seen.iter().filter(|p| *p == "scanning").count(), 4);
}

#[test]
fn settings_are_stored_per_key_and_resist_bad_values() {
    let tmp = TempDir::new("settings");
    let db = AkashaDb::open(tmp.path()).unwrap();
    let defaults = db.get_settings();
    assert!(defaults.show_nsfw && !defaults.show_online_nsfw);
    assert_eq!((defaults.webtoon_gap, defaults.webtoon_max_width, defaults.theme.as_str()), (8, 920, "system"));
    assert_eq!((defaults.panic_hotkey.as_str(), defaults.auto_slide_interval_sec), ("Backquote", 5));
    let hotkeys = db.update_settings(json!({ "panicHotkey": "F9", "autoSlideIntervalSec": 12 }));
    assert_eq!((hotkeys.panic_hotkey.as_str(), hotkeys.auto_slide_interval_sec), ("F9", 12));

    let updated = db.update_settings(json!({ "theme": "light", "webtoonGap": 12, "unknownKey": true }));
    assert_eq!((updated.theme.as_str(), updated.webtoon_gap), ("light", 12));

    // One wrongly typed value is ignored instead of resetting everything.
    let after_bad = db.update_settings(json!({ "webtoonGap": "wide", "brightness": 80 }));
    assert_eq!((after_bad.theme.as_str(), after_bad.webtoon_gap, after_bad.brightness), ("light", 12, 80));

    // Survives a restart.
    drop(db);
    let reopened = AkashaDb::open(tmp.path()).unwrap().get_settings();
    assert_eq!((reopened.theme.as_str(), reopened.webtoon_gap, reopened.brightness), ("light", 12, 80));
}

#[test]
fn metadata_patch_semantics() {
    let fx = demo_fixture("meta");
    let s = series_named(&fx.db, "Kurogane Horizon");

    let patch: SeriesMetadataUpdate =
        serde_json::from_value(json!({ "title": " The Iron Sky ", "year": 2024, "rating": 4.5, "readingMode": "webtoon" })).unwrap();
    let updated = fx.db.update_series_metadata(s.id, &patch).unwrap();
    assert_eq!((updated.title.as_str(), updated.sort_title.as_str()), ("The Iron Sky", "Iron Sky"));
    assert_eq!((updated.year, updated.rating, updated.reading_mode.as_deref()), (Some(2024), Some(4.5), Some("webtoon")));

    // Explicit nulls clear; absent fields are untouched (the title and sort title stay).
    let clear: SeriesMetadataUpdate = serde_json::from_value(json!({ "year": null, "rating": null, "readingMode": null })).unwrap();
    assert_eq!(clear.year, Some(None));
    assert_eq!(clear.title, None);
    let cleared = fx.db.update_series_metadata(s.id, &clear).unwrap();
    assert_eq!((cleared.year, cleared.rating, cleared.reading_mode), (None, None, None));
    assert_eq!((cleared.title.as_str(), cleared.sort_title.as_str()), ("The Iron Sky", "Iron Sky"));

    // Setting isNsfw through a patch also marks the series as checked.
    let flagged = fx.db.update_series_metadata(s.id, &serde_json::from_value(json!({ "isNsfw": true })).unwrap()).unwrap();
    assert!(flagged.is_nsfw && flagged.nsfw_checked);

    // Absent fields are omitted when sent to the UI, like undefined in the original.
    assert_eq!(serde_json::to_value(&clear).unwrap(), json!({ "year": null, "rating": null, "readingMode": null }));
}

#[test]
fn reading_progress_and_read_state() {
    let fx = demo_fixture("progress");
    let s = series_named(&fx.db, "Kurogane Horizon");
    let chapters = fx.db.get_chapters_by_series(s.id);
    let (first, second) = (chapters[0].id, chapters[1].id);

    fx.db.save_reading_progress(&SaveProgressInput { chapter_id: first, current_page: 2, scroll_progress: Some(0.5), is_completed: None });
    let after = fx.db.get_series_by_id(s.id).unwrap();
    assert_eq!((after.read_pages, after.resume_chapter_id, after.resume_page), (3, Some(first), 2));
    assert!(after.last_read_at.is_some());
    assert_eq!(fx.db.get_stats(0).in_progress_series, 1);

    // Clamped to the last page, which completes the chapter; resume then moves to its start.
    fx.db.save_reading_progress(&SaveProgressInput { chapter_id: first, current_page: 99, scroll_progress: None, is_completed: None });
    let done = fx.db.get_chapter_by_id(first).unwrap();
    assert_eq!((done.current_page, done.is_completed, done.scroll_progress), (4, true, 0.5));
    let after = fx.db.get_series_by_id(s.id).unwrap();
    assert_eq!((after.read_chapter_count, after.read_pages, after.resume_page), (1, 5, 0));

    fx.db.mark_chapter_read(second, true);
    assert_eq!(fx.db.get_stats(0).completed_series, 1);
    fx.db.mark_chapter_read(second, false);
    let unread = fx.db.get_chapter_by_id(second).unwrap();
    assert_eq!((unread.is_completed, unread.current_page), (false, 0));

    // Marking the whole series unread also removes it from "Continue reading".
    fx.db.mark_series_read(s.id, false);
    let reset = fx.db.get_series_by_id(s.id).unwrap();
    assert_eq!((reset.read_pages, reset.read_chapter_count, reset.last_read_at), (0, 0, None));
    assert_eq!(reset.resume_chapter_id, Some(first));
    fx.db.mark_series_read(s.id, true);
    let read = fx.db.get_series_by_id(s.id).unwrap();
    assert_eq!((read.read_chapter_count, read.read_pages), (2, 10));
}

#[test]
fn bookmarks_collections_and_cascades() {
    let fx = demo_fixture("bookmarks");
    let s = series_named(&fx.db, "Kurogane Horizon");
    let ch = fx.db.get_chapters_by_series(s.id)[0].clone();

    let input = AddBookmarkInput { series_id: s.id, chapter_id: ch.id, page_index: 2, note: Some("first".into()), thumb_data_url: None };
    let (_, bytes) = read_chapter_page_at(&ch, 2).unwrap();
    let thumb = fx.cache.save_bookmark_thumb("bm:test", &bytes).expect("thumbnail from the page image");
    assert!(Path::new(&thumb).is_file());
    let first = fx.db.add_bookmark(&input, Some(thumb.clone())).unwrap();
    assert_eq!((first.series_title.as_str(), first.chapter_title.as_str()), ("Kurogane Horizon", "Chapter 01 - Iron Clouds"));

    // Same page again updates the note in place and keeps the thumbnail.
    let again = fx.db.add_bookmark(&AddBookmarkInput { note: Some("second".into()), ..input.clone() }, None).unwrap();
    assert_eq!((again.id, again.note.as_str(), again.thumbnail_path.as_deref()), (first.id, "second", Some(thumb.as_str())));
    assert_eq!(fx.db.get_bookmarks(None).len(), 1);

    let col = fx.db.create_collection("  Shelf ", " desc ", "#F43F5E").unwrap();
    assert_eq!((col.name.as_str(), col.description.as_str()), ("Shelf", "desc"));
    assert!(fx.db.toggle_series_in_collection(col.id, s.id));
    assert_eq!(fx.db.get_series_by_id(s.id).unwrap().collection_ids, vec![col.id]);
    let listed = &fx.db.get_collections()[0];
    assert_eq!((listed.series_count, listed.cover_paths.len()), (1, 1));
    assert!(!fx.db.toggle_series_in_collection(col.id, s.id));

    // Removing the library removes its series, chapters and bookmarks.
    fx.db.remove_library(fx.lib.id);
    assert!(fx.db.get_all_series().is_empty());
    assert!(fx.db.get_bookmarks(None).is_empty());
    assert!(fx.db.get_chapter_by_id(ch.id).is_none());
}

#[test]
fn interim_v2_database_is_migrated_in_place() {
    let tmp = TempDir::new("migrate");
    {
        // Layout written by the interim 2.0.0 Rust builds.
        let conn = rusqlite::Connection::open(tmp.path().join("akasha.sqlite")).unwrap();
        conn.execute_batch(
            "CREATE TABLE libraries (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
                is_demo INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL, last_scanned_at INTEGER);
             CREATE TABLE series (id INTEGER PRIMARY KEY AUTOINCREMENT, library_id INTEGER NOT NULL, title TEXT NOT NULL,
                sort_title TEXT NOT NULL, path TEXT NOT NULL UNIQUE, author TEXT NOT NULL DEFAULT '', artist TEXT NOT NULL DEFAULT '',
                publisher TEXT NOT NULL DEFAULT '', year INTEGER, status TEXT NOT NULL DEFAULT 'unknown', synopsis TEXT NOT NULL DEFAULT '',
                genres_json TEXT NOT NULL DEFAULT '[]', tags_json TEXT NOT NULL DEFAULT '[]', rating REAL, cover_path TEXT,
                custom_cover INTEGER NOT NULL DEFAULT 0, is_favorite INTEGER NOT NULL DEFAULT 0, is_nsfw INTEGER NOT NULL DEFAULT 0,
                nsfw_checked INTEGER NOT NULL DEFAULT 0, metadata_fetched INTEGER NOT NULL DEFAULT 0, chapters_checked INTEGER NOT NULL DEFAULT 0,
                reading_direction TEXT, reading_mode TEXT, added_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_read_at INTEGER);
             CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, series_id INTEGER NOT NULL, title TEXT NOT NULL, number REAL,
                volume REAL, path TEXT NOT NULL, sub_key TEXT NOT NULL DEFAULT '', page_start INTEGER, page_end INTEGER, format TEXT NOT NULL,
                page_count INTEGER NOT NULL DEFAULT 0, file_size INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
                cover_path TEXT, added_at INTEGER NOT NULL, UNIQUE(path, sub_key));
             CREATE TABLE reading_progress (chapter_id INTEGER PRIMARY KEY, current_page INTEGER NOT NULL DEFAULT 0,
                scroll_progress REAL NOT NULL DEFAULT 0, is_completed INTEGER NOT NULL DEFAULT 0, last_read_at INTEGER NOT NULL);
             CREATE TABLE collections (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '',
                accent_color TEXT NOT NULL DEFAULT '#3B82F6', created_at INTEGER NOT NULL);
             CREATE TABLE collection_items (collection_id INTEGER NOT NULL, series_id INTEGER NOT NULL, added_at INTEGER NOT NULL,
                PRIMARY KEY (collection_id, series_id));
             CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
             INSERT INTO libraries (path, name, added_at) VALUES ('/lib', 'Lib', 1);
             INSERT INTO series (library_id, title, sort_title, path, added_at, updated_at) VALUES (1, 'S', 's', '/lib/S', 1, 1);
             INSERT INTO chapters (series_id, title, path, format, page_count, added_at) VALUES (1, 'C1', '/lib/S/c1.cbz', 'cbz', 10, 1);
             INSERT INTO reading_progress (chapter_id, current_page, scroll_progress, is_completed, last_read_at) VALUES (1, 4, 0.4, 0, 99);
             INSERT INTO collections (name, created_at) VALUES ('Shelf', 1);
             INSERT INTO collection_items (collection_id, series_id, added_at) VALUES (1, 1, 1);
             INSERT INTO settings (key, value_json) VALUES ('app', '{\"theme\":\"light\",\"cardSize\":\"large\",\"showNsfw\":false}');",
        )
        .unwrap();
    }
    let db = AkashaDb::open(tmp.path()).unwrap();
    let ch = db.get_chapter_by_id(1).unwrap();
    assert_eq!((ch.current_page, ch.scroll_progress, ch.last_read_at), (4, 0.4, Some(99)));
    let s = db.get_series_by_id(1).unwrap();
    assert_eq!((s.read_pages, s.resume_page, s.collection_ids.clone()), (5, 4, vec![1]));
    let settings = db.get_settings();
    assert_eq!((settings.theme.as_str(), settings.card_size.as_str(), settings.show_nsfw), ("light", "large", false));

    // Reopening is a no-op.
    drop(db);
    let db = AkashaDb::open(tmp.path()).unwrap();
    assert_eq!(db.get_chapter_by_id(1).unwrap().current_page, 4);
    assert_eq!(db.get_settings().card_size, "large");
}

#[test]
fn library_paths_are_normalized() {
    let tmp = TempDir::new("paths");
    let db = AkashaDb::open(&tmp.path().join("data")).unwrap();
    let folder = tmp.path().join("Manga Shelf");
    fs::create_dir_all(&folder).unwrap();
    let plain = folder.to_string_lossy().to_string();
    let (first, created) = db.add_library_ex(&plain, None, false).unwrap();
    assert!(created);
    assert_eq!(first.name, "Manga Shelf");
    let with_sep = format!("{plain}{}", std::path::MAIN_SEPARATOR);
    let (second, created_again) = db.add_library_ex(&with_sep, Some("Other"), false).unwrap();
    assert!(!created_again, "a trailing separator must not create a duplicate library");
    assert_eq!((second.id, second.name.as_str()), (first.id, "Manga Shelf"));
    assert_eq!(db.get_libraries().len(), 1);
}

#[test]
fn online_persistence_roundtrip() {
    let tmp = TempDir::new("online");
    let db = AkashaDb::open(tmp.path()).unwrap();
    // Items saved by v1 omit optional keys entirely (undefined in JS).
    let manga: OnlineMangaItem = serde_json::from_value(json!({
        "key": "md:abc", "source": "mangadex", "mangadexId": "abc", "title": "T", "altTitles": [], "coverUrl": null,
        "bannerUrl": null, "synopsis": "", "author": "", "artist": "", "year": null, "status": "ongoing", "rating": null,
        "popularity": null, "genres": [], "tags": [], "isNsfw": true, "formatLabel": "Manga"
    }))
    .unwrap();
    assert_eq!(manga.anilist_id, None);
    let chapter = |id: &str, n: &str| OnlineChapter {
        id: id.into(),
        manga_id: "abc".into(),
        title: String::new(),
        chapter: Some(n.into()),
        volume: None,
        language: "en".into(),
        pages: 10,
        scanlation_group: String::new(),
        published_at: None,
    };

    assert!(db.toggle_online_favorite(&manga));
    assert_eq!(db.get_online_favorites().len(), 1);
    assert!(db.get_online_favorites()[0].is_nsfw);
    assert!(!db.toggle_online_favorite(&manga));

    let input = OnlineBookmarkInput {
        manga: manga.clone(),
        chapter: chapter("c1", "1"),
        chapters: (0..400).map(|i| chapter(&format!("c{i}"), &i.to_string())).collect(),
        chapter_label: "Ch. 1".into(),
        page_index: 3,
        page_url: Some("u".into()),
        note: None,
    };
    let first = db.add_online_bookmark(&input).unwrap();
    assert_eq!(first.chapters.len(), 300, "stored chapter lists are capped");
    let again = db.add_online_bookmark(&OnlineBookmarkInput { note: Some("n".into()), page_url: None, ..input.clone() }).unwrap();
    assert_eq!((again.id, again.note.as_str(), again.page_url.as_deref()), (first.id, "n", Some("u")));
    assert_eq!(db.get_online_bookmarks().len(), 1);

    for page in [1, 7] {
        db.save_online_history(&OnlineHistoryInput {
            manga: manga.clone(),
            chapter: chapter("c1", "1"),
            chapters: vec![chapter("c1", "1")],
            chapter_label: "Ch. 1".into(),
            page_index: page,
            total_pages: 10,
        });
    }
    let history = db.get_online_history();
    assert_eq!((history.len(), history[0].page_index), (1, 7));
    db.remove_online_history("md:abc");
    assert!(db.get_online_history().is_empty());
}

#[test]
fn incremental_scan_persistence_rename_and_manual_metadata_protection() {
    let tmp = TempDir::new("v65-scan");
    let dir = tmp.path();
    let tiny_png: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00,
        0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
        0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    let lib_a = dir.join("lib_a");
    let lib_b = dir.join("lib_b");
    let series_folder = lib_a.join("706958");
    let series_b = lib_b.join("Same Manga");
    fs::create_dir_all(&series_folder).unwrap();
    fs::create_dir_all(&series_b).unwrap();

    // Multi-chapter 01 (1) / 02 (1) inside a local folder + sequential pages in lib_b
    for name in ["01 (1).jpg", "01 (2).jpg", "02 (1).jpg", "02 (2).jpg"] {
        fs::write(series_folder.join(name), tiny_png).unwrap();
    }
    for name in ["001.jpg", "002.jpg", "003.jpg"] {
        fs::write(series_b.join(name), tiny_png).unwrap();
    }

    let db = AkashaDb::open(dir).unwrap();
    let cache = CacheManager::new(dir);
    let lib1 = db.add_library(&lib_a.to_string_lossy(), Some("Lib A"), false).unwrap();
    let lib2 = db.add_library(&lib_b.to_string_lossy(), Some("Lib B"), false).unwrap();

    // 1. Initial scan detects 2 chapters in folder A (01 & 02) and 1 single chapter in folder B (001..003)
    let r1 = scan_library(&db, &cache, &lib1, false, false, &|_| {}).unwrap();
    let r2 = scan_library(&db, &cache, &lib2, false, false, &|_| {}).unwrap();
    assert_eq!((r1.total_scanned, r1.skipped_unchanged, r1.new_chapters), (1, 0, 2));
    assert_eq!((r2.total_scanned, r2.skipped_unchanged, r2.new_chapters), (1, 0, 1));

    let s1 = db.get_series_by_path(&series_folder.to_string_lossy()).unwrap();
    let chs1 = db.get_chapters_by_series(s1.id);
    assert_eq!(chs1.len(), 2);
    assert_eq!((chs1[0].page_count, chs1[1].page_count), (2, 2));

    // Manual metadata correction must survive rescans
    db.update_series_metadata(
        s1.id,
        &SeriesMetadataUpdate {
            title: Some("Custom Corrected Title".into()),
            ..Default::default()
        },
    );
    let s1_manual = db.get_series_by_id(s1.id).unwrap();
    assert!(s1_manual.metadata_manual);

    // 2. Rescan unchanged -> skipped_unchanged == 1, manual title preserved
    let r1_again = scan_library(&db, &cache, &lib1, false, false, &|_| {}).unwrap();
    assert_eq!(r1_again.skipped_unchanged, 1);
    assert_eq!(db.get_series_by_id(s1.id).unwrap().title, "Custom Corrected Title");

    // 3. Rename folder -> relocate preserves series ID & reading progress
    db.save_reading_progress(&SaveProgressInput {
        chapter_id: chs1[0].id,
        current_page: 1,
        scroll_progress: Some(0.5),
        is_completed: Some(false),
    });
    let renamed = lib_a.join("706958 Renamed");
    fs::rename(&series_folder, &renamed).unwrap();
    let _r1_renamed = scan_library(&db, &cache, &lib1, false, false, &|_| {}).unwrap();
    let relocated_row = db.get_series_by_path(&renamed.to_string_lossy()).unwrap();
    assert_eq!(relocated_row.id, s1.id);
    assert_eq!(db.get_series_by_id(relocated_row.id).unwrap().title, "Custom Corrected Title");
    assert_eq!(db.get_chapters_by_series(relocated_row.id)[0].current_page, 1);

    // 4. Restart DB -> all data & metadata cache persist
    drop(db);
    let reopened = AkashaDb::open(dir).unwrap();
    assert_eq!(reopened.get_series_by_id(s1.id).unwrap().title, "Custom Corrected Title");
    reopened.put_cached_metadata(
        "code:706958",
        &MetadataPreviewResult {
            ok: true,
            source: Some("nhentai".into()),
            external_id: Some("706958".into()),
            matched_title: Some("Sample".into()),
            cover_url: None,
            metadata: None,
            message: None,
        },
    );
    assert!(reopened.get_cached_metadata("code:706958").is_some());

    // 5. Removing Lib A must not touch Lib B
    reopened.remove_library(lib1.id);
    assert!(reopened.get_series_by_path(&series_b.to_string_lossy()).is_some());
}
