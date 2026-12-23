//! Read-only Google Drive shared folder scanner and on-demand image streamer.
//! Supports folders shared with "Anyone with the link – Viewer" without requiring an API key.

use crate::archive::{clean_title, detect_chapters_in_page_list, is_image_name, nat_cmp, parse_chapter_number};
use crate::cache::CacheManager;
use crate::db::{AkashaDb, UpsertChapterInput, UpsertSeriesInput};
use crate::models::{Chapter, LibraryFolder, ScanProgress};
use crate::nsfw::{detect_nsfw, NsfwCheckInput};
use crate::scanner::ProgressFn;
use crate::util::{strip_html, BROWSER_USER_AGENT};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::time::Duration;

const GDRIVE_TIMEOUT_SECS: u64 = 15;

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GdrivePageRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GdriveEntry {
    pub id: String,
    pub name: String,
    pub is_folder: bool,
}

static RE_GD_PREFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"^gdrive://([A-Za-z0-9_-]{10,80})$").unwrap());
static RE_GD_FOLDER_URL: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"drive\.google\.com/(?:drive/(?:u/\d+/)?(?:mobile/)?folders/|embeddedfolderview\?id=|open\?id=)([A-Za-z0-9_-]{10,80})").unwrap());
static RE_GD_OPEN_ID: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[?&]id=([A-Za-z0-9_-]{10,80})").unwrap());
static RE_GD_RAW_ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9_-]{15,80}$").unwrap());

/// Extracts a Google Drive folder ID from a share URL, `gdrive://<id>`, or raw folder ID.
pub fn parse_gdrive_folder_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(c) = RE_GD_PREFIX.captures(trimmed) {
        return Some(c[1].to_string());
    }
    if let Some(c) = RE_GD_FOLDER_URL.captures(trimmed) {
        return Some(c[1].to_string());
    }
    if trimmed.contains("drive.google.com") {
        if let Some(c) = RE_GD_OPEN_ID.captures(trimmed) {
            return Some(c[1].to_string());
        }
    }
    if RE_GD_RAW_ID.is_match(trimmed) {
        return Some(trimmed.to_string());
    }
    None
}

pub fn is_gdrive_path(path: &str) -> bool {
    path.starts_with("gdrive://")
}

static RE_HTML_TITLE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<title>(.*?)</title>").unwrap());
static RE_FLIP_ENTRY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?s)id="entry-([A-Za-z0-9_-]+)"(.*?)<div class="flip-entry-title"[^>]*>(.*?)</div>"#).unwrap()
});
static RE_FALLBACK_LINK: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"href="https://drive\.google\.com/(drive/folders/|file/d/)([A-Za-z0-9_-]+)[^"]*"[^>]*>(.*?)</a>"#).unwrap()
});

pub fn parse_gdrive_folder_html(html: &str) -> (Option<String>, Vec<GdriveEntry>) {
    let folder_title = RE_HTML_TITLE
        .captures(html)
        .map(|c| strip_html(&c[1]))
        .map(|t| t.strip_suffix(" - Google Drive").unwrap_or(&t).trim().to_string())
        .filter(|t| !t.is_empty() && !t.eq_ignore_ascii_case("Google Drive"));

    let mut entries: Vec<GdriveEntry> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for cap in RE_FLIP_ENTRY.captures_iter(html) {
        let id = cap[1].to_string();
        if !seen.insert(id.clone()) {
            continue;
        }
        let body = &cap[2];
        let name = strip_html(&cap[3]);
        if name.is_empty() {
            continue;
        }
        let is_folder = body.contains("/folders/") || body.contains("drive-folder");
        entries.push(GdriveEntry { id, name, is_folder });
    }

    if entries.is_empty() {
        for cap in RE_FALLBACK_LINK.captures_iter(html) {
            let kind = &cap[1];
            let id = cap[2].to_string();
            if !seen.insert(id.clone()) {
                continue;
            }
            let name = strip_html(&cap[3]);
            if name.is_empty() {
                continue;
            }
            let is_folder = kind.contains("folders/");
            entries.push(GdriveEntry { id, name, is_folder });
        }
    }

    entries.sort_by(|a, b| nat_cmp(&a.name, &b.name));
    (folder_title, entries)
}

pub async fn list_gdrive_folder(http: &Client, folder_id: &str) -> Result<(Option<String>, Vec<GdriveEntry>), String> {
    let url = format!("https://drive.google.com/embeddedfolderview?id={folder_id}#list");
    let resp = http
        .get(&url)
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .timeout(Duration::from_secs(GDRIVE_TIMEOUT_SECS))
        .send()
        .await
        .map_err(|e| format!("Failed to connect to Google Drive: {e}"))?;

    let status = resp.status();
    let final_url = resp.url().to_string();
    if status.as_u16() == 403 || status.as_u16() == 401 || final_url.contains("accounts.google.com") {
        return Err("Google Drive folder is private or requires sign-in. Share it as 'Anyone with the link – Viewer'.".into());
    }
    if status.as_u16() == 404 {
        return Err("Google Drive folder not found. Check the folder link.".into());
    }
    if !status.is_success() {
        return Err(format!("Google Drive returned HTTP {}", status.as_u16()));
    }

    let html = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read Google Drive folder response: {e}"))?;
    if html.contains("accounts.google.com/ServiceLogin") || html.contains("You need access") {
        return Err("Google Drive folder is private. Share it as 'Anyone with the link – Viewer'.".into());
    }
    Ok(parse_gdrive_folder_html(&html))
}

fn looks_like_image_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < 8 {
        return false;
    }
    let trimmed = bytes.iter().take(32).copied().collect::<Vec<_>>();
    // Reject HTML error/interstitial pages
    if trimmed.starts_with(b"<!") || trimmed.starts_with(b"<html") || trimmed.starts_with(b"<HTML") {
        return false;
    }
    true
}

pub async fn fetch_gdrive_image_bytes(http: &Client, file_id: &str) -> Option<Vec<u8>> {
    let urls = [
        format!("https://lh3.googleusercontent.com/d/{file_id}"),
        format!("https://drive.google.com/uc?export=download&id={file_id}"),
    ];
    for url in urls {
        let Ok(resp) = http
            .get(&url)
            .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
            .timeout(Duration::from_secs(20))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        let is_html = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|ct| ct.to_lowercase().contains("text/html"));
        if is_html {
            continue;
        }
        if let Ok(bytes) = resp.bytes().await {
            if looks_like_image_bytes(&bytes) {
                return Some(bytes.to_vec());
            }
        }
    }
    None
}

pub fn parse_gdrive_pages_json(sub_key: &str) -> Vec<GdrivePageRef> {
    serde_json::from_str::<Vec<GdrivePageRef>>(sub_key).unwrap_or_default()
}

/// Serves a chapter image on demand, caching it locally under `cache/gdrive/` for instant subsequent reads.
pub async fn read_gdrive_page_cached(
    http: &Client,
    cache: &CacheManager,
    chapter: &Chapter,
    page_index: usize,
) -> Option<(String, Vec<u8>)> {
    let pages = parse_gdrive_pages_json(&chapter.sub_key);
    let page = pages.get(page_index)?;
    let cached_path = cache.gdrive_page_path(&page.id, &page.name);
    if cached_path.is_file() {
        if let Ok(bytes) = tokio::fs::read(&cached_path).await {
            if !bytes.is_empty() {
                return Some((page.name.clone(), bytes));
            }
        }
    }

    let bytes = fetch_gdrive_image_bytes(http, &page.id).await?;
    let tmp_path = cached_path.with_extension("tmp");
    if let Some(parent) = cached_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if tokio::fs::write(&tmp_path, &bytes).await.is_ok() {
        let _ = tokio::fs::rename(&tmp_path, &cached_path).await;
    }
    Some((page.name.clone(), bytes))
}

struct DiscoveredGdriveChapter {
    folder_id: String,
    title: String,
    pages: Vec<GdrivePageRef>,
}

struct DiscoveredGdriveSeries {
    folder_id: String,
    title: String,
    cover_file_id: Option<String>,
    chapters: Vec<DiscoveredGdriveChapter>,
}

async fn collect_gdrive_series(http: &Client, series_id: &str, series_title: &str) -> Option<DiscoveredGdriveSeries> {
    let (_, entries) = list_gdrive_folder(http, series_id).await.ok()?;
    let mut chapters: Vec<DiscoveredGdriveChapter> = Vec::new();
    let mut direct_images: Vec<GdrivePageRef> = Vec::new();
    let mut cover_file_id: Option<String> = None;

    for entry in entries {
        if entry.is_folder {
            if let Ok((_, ch_entries)) = list_gdrive_folder(http, &entry.id).await {
                let pages: Vec<GdrivePageRef> = ch_entries
                    .into_iter()
                    .filter(|e| !e.is_folder && is_image_name(&e.name))
                    .map(|e| GdrivePageRef { id: e.id, name: e.name })
                    .collect();
                if !pages.is_empty() {
                    chapters.push(DiscoveredGdriveChapter {
                        folder_id: entry.id,
                        title: entry.name,
                        pages,
                    });
                }
            }
        } else if is_image_name(&entry.name) {
            if cover_file_id.is_none() && COVER_FILENAMES.contains(&entry.name.to_lowercase().as_str()) {
                cover_file_id = Some(entry.id);
            } else {
                direct_images.push(GdrivePageRef { id: entry.id, name: entry.name });
            }
        }
    }

    if !direct_images.is_empty() && chapters.is_empty() {
        let names: Vec<String> = direct_images.iter().map(|p| p.name.clone()).collect();
        if let Some(slices) = detect_chapters_in_page_list(&names) {
            for sl in slices {
                let start = sl.page_start.max(0) as usize;
                let end = (sl.page_end as usize).min(direct_images.len());
                if start < end {
                    chapters.push(DiscoveredGdriveChapter {
                        folder_id: series_id.to_string(),
                        title: sl.title,
                        pages: direct_images[start..end].to_vec(),
                    });
                }
            }
        } else {
            chapters.push(DiscoveredGdriveChapter {
                folder_id: series_id.to_string(),
                title: "Chapter 1".to_string(),
                pages: direct_images,
            });
        }
    }

    if chapters.is_empty() {
        return None;
    }

    if cover_file_id.is_none() {
        cover_file_id = chapters.first().and_then(|c| c.pages.first()).map(|p| p.id.clone());
    }

    Some(DiscoveredGdriveSeries {
        folder_id: series_id.to_string(),
        title: clean_title(series_title),
        cover_file_id,
        chapters,
    })
}

pub async fn scan_gdrive_library(
    http: &Client,
    db: &AkashaDb,
    cache: &CacheManager,
    lib: &LibraryFolder,
    force_covers: bool,
    progress: ProgressFn<'_>,
) -> Result<(), String> {
    let Some(root_id) = parse_gdrive_folder_id(&lib.path) else {
        let msg = format!("Invalid Google Drive library path: {}", lib.path);
        progress(ScanProgress {
            library_id: Some(lib.id),
            library_name: Some(lib.name.clone()),
            phase: "error".into(),
            current: 0,
            total: 0,
            item: None,
            error: Some(msg.clone()),
        });
        return Err(msg);
    };

    progress(ScanProgress {
        library_id: Some(lib.id),
        library_name: Some(lib.name.clone()),
        phase: "starting".into(),
        current: 0,
        total: 0,
        item: Some(lib.name.clone()),
        error: None,
    });

    let (root_title, entries) = match list_gdrive_folder(http, &root_id).await {
        Ok(res) => res,
        Err(err) => {
            progress(ScanProgress {
                library_id: Some(lib.id),
                library_name: Some(lib.name.clone()),
                phase: "error".into(),
                current: 0,
                total: 0,
                item: None,
                error: Some(err.clone()),
            });
            return Err(err);
        }
    };

    let subfolders: Vec<GdriveEntry> = entries.iter().filter(|e| e.is_folder).cloned().collect();
    let mut discovered: Vec<DiscoveredGdriveSeries> = Vec::new();

    if subfolders.is_empty() {
        if let Some(single) = collect_gdrive_series(http, &root_id, root_title.as_deref().unwrap_or(&lib.name)).await {
            discovered.push(single);
        }
    } else {
        let total = subfolders.len();
        for (idx, sub) in subfolders.iter().enumerate() {
            progress(ScanProgress {
                library_id: Some(lib.id),
                library_name: Some(lib.name.clone()),
                phase: "scanning".into(),
                current: idx,
                total,
                item: Some(sub.name.clone()),
                error: None,
            });
            if let Some(s) = collect_gdrive_series(http, &sub.id, &sub.name).await {
                discovered.push(s);
            }
        }
    }

    let mut seen_series_paths: HashSet<String> = HashSet::new();
    for ds in &discovered {
        let series_path = format!("gdrive://{}", ds.folder_id);
        seen_series_paths.insert(series_path.clone());

        let existing = db.get_series_by_path(&series_path);
        let is_nsfw = detect_nsfw(&NsfwCheckInput {
            title: Some(&ds.title),
            series_path: Some(&series_path),
            library_name: Some(&lib.name),
            ..Default::default()
        });

        let series_id = db.upsert_series(&UpsertSeriesInput {
            library_id: lib.id,
            path: &series_path,
            title: &ds.title,
            author: None,
            artist: None,
            publisher: None,
            year: None,
            synopsis: None,
            genres: &[],
            tags: &[],
            is_nsfw,
            reading_direction: None,
        })?;

        let existing_cover = existing.as_ref().and_then(|s| s.cover_path.as_deref());
        let need_cover = force_covers || existing_cover.is_none_or(|p| !fs::metadata(p).is_ok());
        if need_cover {
            if let Some(cid) = ds.cover_file_id.as_deref() {
                if let Some(bytes) = fetch_gdrive_image_bytes(http, cid).await {
                    if let Some(saved) = cache.save_cover_from_buffer(&format!("series-cover:{series_path}"), &bytes, 520) {
                        db.update_series_cover(series_id, Some(&saved), false);
                    }
                }
            }
        }

        let mut seen_chapter_keys: HashSet<String> = HashSet::new();
        for (idx, ch) in ds.chapters.iter().enumerate() {
            let ch_path = format!("gdrive://{}", ch.folder_id);
            let sub_key = serde_json::to_string(&ch.pages).unwrap_or_default();
            let parsed_num = parse_chapter_number(&ch.title);
            seen_chapter_keys.insert(format!("{ch_path}::{sub_key}"));

            db.upsert_chapter(&UpsertChapterInput {
                series_id,
                title: &ch.title,
                number: parsed_num.number,
                volume: parsed_num.volume,
                path: &ch_path,
                sub_key: &sub_key,
                page_start: None,
                page_end: None,
                format: "gdrive",
                page_count: ch.pages.len() as i64,
                file_size: 0,
                sort_order: idx as i64,
            })?;
        }
        for ec in db.get_chapter_paths_for_series(series_id) {
            let key = format!("{}::{}", ec.path, ec.sub_key);
            if !seen_chapter_keys.contains(&key) {
                db.delete_chapter_by_id(ec.id);
            }
        }
    }

    for es in db.get_series_paths_in_library(lib.id) {
        if !seen_series_paths.contains(es.path.as_str()) {
            db.delete_series_by_id(es.id);
        }
    }
    db.mark_library_scanned(lib.id);
    progress(ScanProgress {
        library_id: Some(lib.id),
        library_name: Some(lib.name.clone()),
        phase: "done".into(),
        current: discovered.len(),
        total: discovered.len(),
        item: None,
        error: None,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_various_gdrive_urls() {
        assert_eq!(
            parse_gdrive_folder_id("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing"),
            Some("1AbCdEfGhIjKlMnOpQrStUvWxYz".into())
        );
        assert_eq!(
            parse_gdrive_folder_id("https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz"),
            Some("1AbCdEfGhIjKlMnOpQrStUvWxYz".into())
        );
        assert_eq!(
            parse_gdrive_folder_id("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz"),
            Some("1AbCdEfGhIjKlMnOpQrStUvWxYz".into())
        );
        assert_eq!(
            parse_gdrive_folder_id("gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz"),
            Some("1AbCdEfGhIjKlMnOpQrStUvWxYz".into())
        );
        assert_eq!(parse_gdrive_folder_id("https://example.com/nope"), None);
    }

    #[test]
    fn parses_embeddedfolderview_html() {
        let html = r#"
        <html><head><title>My Manga Share - Google Drive</title></head><body>
        <div class="flip-entry" id="entry-1FolderIdABC123456">
          <div class="flip-entry-info">
            <a href="https://drive.google.com/drive/folders/1FolderIdABC123456?usp=drive_web">
              <div class="flip-entry-title">Chapter 02</div>
            </a>
          </div>
        </div>
        <div class="flip-entry" id="entry-1FolderIdXYZ987654">
          <div class="flip-entry-info">
            <a href="https://drive.google.com/drive/folders/1FolderIdXYZ987654">
              <div class="flip-entry-title">Chapter 1</div>
            </a>
          </div>
        </div>
        <div class="flip-entry" id="entry-1FileImage00112233">
          <div class="flip-entry-info">
            <a href="https://drive.google.com/file/d/1FileImage00112233/view">
              <div class="flip-entry-title">001.jpg</div>
            </a>
          </div>
        </div>
        </body></html>"#;

        let (title, entries) = parse_gdrive_folder_html(html);
        assert_eq!(title.as_deref(), Some("My Manga Share"));
        assert_eq!(entries.len(), 3);
        // Natural sort order: 001.jpg, Chapter 1, Chapter 02
        assert_eq!(entries[0].name, "001.jpg");
        assert!(!entries[0].is_folder);
        assert_eq!(entries[1].name, "Chapter 1");
        assert!(entries[1].is_folder);
        assert_eq!(entries[2].name, "Chapter 02");
        assert!(entries[2].is_folder);
    }

    #[test]
    fn gdrive_db_persistence_and_cache_paths() {
        let tmp_dir = std::env::temp_dir().join(format!("akasha-gdrive-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let db = AkashaDb::open(&tmp_dir).unwrap();
        let cache = CacheManager::new(&tmp_dir);

        let lib = db.add_library("gdrive://1TestFolder123456", Some("Drive Share"), false).unwrap();
        assert_eq!(lib.path, "gdrive://1TestFolder123456");
        assert_eq!(db.get_libraries().len(), 1);

        let sid = db
            .upsert_series(&UpsertSeriesInput {
                library_id: lib.id,
                path: "gdrive://1SeriesFolder12345",
                title: "Shared Manga",
                author: None,
                artist: None,
                publisher: None,
                year: None,
                synopsis: None,
                genres: &[],
                tags: &[],
                is_nsfw: false,
                reading_direction: None,
            })
            .unwrap();

        let pages = vec![
            GdrivePageRef { id: "1PageFileAAA".into(), name: "001.webp".into() },
            GdrivePageRef { id: "1PageFileBBB".into(), name: "002.jpg".into() },
        ];
        let sub_key = serde_json::to_string(&pages).unwrap();
        let ch_id = db
            .upsert_chapter(&UpsertChapterInput {
                series_id: sid,
                title: "Chapter 1",
                number: Some(1.0),
                volume: None,
                path: "gdrive://1ChapterFolder123",
                sub_key: &sub_key,
                page_start: None,
                page_end: None,
                format: "gdrive",
                page_count: 2,
                file_size: 0,
                sort_order: 0,
            })
            .unwrap();

        let payload = crate::build_reader_payload(&db, ch_id).expect("reader payload");
        assert_eq!(payload.pages.len(), 2);
        assert_eq!(payload.pages[0].name, "001.webp");
        assert!(payload.pages[0].url.ends_with(&format!("page/{ch_id}/0")));

        let cached_file = cache.gdrive_page_path("1PageFileAAA", "001.webp");
        assert!(cached_file.ends_with("1PageFileAAA.webp"));

        drop(db);
        // Reopen DB to verify persistence across restarts
        let db2 = AkashaDb::open(&tmp_dir).unwrap();
        assert_eq!(db2.get_libraries()[0].path, "gdrive://1TestFolder123456");
        assert_eq!(db2.get_chapters_by_series(sid)[0].format, "gdrive");
        drop(db2);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
