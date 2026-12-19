pub mod archive;
pub mod cache;
pub mod db;
pub mod metadata;
pub mod models;
pub mod nsfw;
pub mod online;
pub mod scanner;

use crate::archive::{clear_archive_caches, get_mime_type, list_chapter_pages, read_chapter_page};
use crate::cache::CacheManager;
use crate::db::TankoDb;
use crate::metadata::fetch_online_metadata;
use crate::models::*;
use crate::nsfw::detect_nsfw;
use crate::online::{
    browse_online, download_online_chapter_to_cbz, fetch_online_manga_detail,
    get_downloaded_online_chapter_ids, is_allowed_online_image_url, open_online_chapter_payload,
    ANILIST_GENRES,
};
use crate::scanner::{scan_all_libraries_sync, scan_library_sync};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

pub struct AppState {
    pub db: Arc<TankoDb>,
    pub cache: CacheManager,
    pub http: reqwest::Client,
    pub app_data_dir: PathBuf,
    pub downloads_dir: PathBuf,
    pub watchers: Mutex<Vec<RecommendedWatcher>>,
}

fn get_demo_library_path(app: &AppHandle) -> Option<String> {
    let mut candidates = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("demo-library"));
        candidates.push(res_dir.join("_up_").join("demo-library"));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("demo-library"));
        if let Some(p) = cwd.parent() {
            candidates.push(p.join("demo-library"));
        }
    }
    for c in candidates {
        if c.exists() {
            return Some(c.to_string_lossy().to_string());
        }
    }
    None
}

fn resolve_is_dark(theme: &str) -> bool {
    match theme {
        "dark" => true,
        "light" => false,
        _ => true,
    }
}

fn apply_windows_mica(window: &WebviewWindow, is_dark: bool) {
    #[cfg(target_os = "windows")]
    {
        let _ = window_vibrancy::clear_mica(window);
        let _ = window_vibrancy::apply_mica(window, Some(is_dark));
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (window, is_dark);
}

fn setup_folder_watchers(app: &AppHandle, state: &AppState) {
    if let Ok(mut guard) = state.watchers.lock() {
        guard.clear();
    }
    let settings = state.db.get_settings();
    if !settings.auto_watch_folders {
        return;
    }

    let libs = state.db.get_libraries();
    let mut new_watchers = Vec::new();
    let last_trigger = Arc::new(Mutex::new(std::time::Instant::now() - Duration::from_secs(10)));

    for lib in libs {
        let p = PathBuf::from(&lib.path);
        if !p.exists() {
            continue;
        }
        let app_clone = app.clone();
        let db_clone = Arc::clone(&state.db);
        let cache_clone = state.cache.clone();
        let trigger_clone = Arc::clone(&last_trigger);

        if let Ok(mut watcher) = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            if let Ok(ev) = res {
                if ev.paths.iter().any(|p| {
                    p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|s| s.starts_with('.'))
                }) {
                    return;
                }
                if let Ok(mut t) = trigger_clone.lock() {
                    if t.elapsed() < Duration::from_secs(3) {
                        return;
                    }
                    *t = std::time::Instant::now();
                }
                if !scanner::is_scanning() {
                    let a = app_clone.clone();
                    let d = Arc::clone(&db_clone);
                    let c = cache_clone.clone();
                    std::thread::spawn(move || {
                        scan_all_libraries_sync(&a, &d, &c, false);
                    });
                }
            }
        }) {
            if watcher.watch(&p, RecursiveMode::Recursive).is_ok() {
                new_watchers.push(watcher);
            }
        }
    }

    if let Ok(mut guard) = state.watchers.lock() {
        *guard = new_watchers;
    }
}

// ==================== SYSTEM & WINDOW COMMANDS ====================

#[tauri::command]
fn system_get_info(app: AppHandle, state: State<'_, AppState>) -> SystemInfo {
    let settings = state.db.get_settings();
    let demo_path = get_demo_library_path(&app);
    SystemInfo {
        is_dark: resolve_is_dark(&settings.theme),
        accent_color: settings.accent_color,
        platform: "win32".to_string(),
        app_version: app.package_info().version.to_string(),
        demo_library_available: demo_path.is_some(),
        demo_library_path: demo_path,
    }
}

#[tauri::command]
fn window_set_title_bar_theme(window: WebviewWindow, is_dark: bool) {
    apply_windows_mica(&window, is_dark);
}

#[tauri::command]
fn window_toggle_fullscreen(window: WebviewWindow) -> bool {
    let cur = window.is_fullscreen().unwrap_or(false);
    let next = !cur;
    let _ = window.set_fullscreen(next);
    let _ = window.emit("window:fullscreenChanged", next);
    next
}

#[tauri::command]
fn window_is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> bool {
    let is_max = window.is_maximized().unwrap_or(false);
    if is_max {
        let _ = window.unmaximize();
        false
    } else {
        let _ = window.maximize();
        true
    }
}

#[tauri::command]
fn window_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
fn shell_reveal(target_path: String) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .arg(format!("/select,{target_path}"))
            .spawn();
    }
}

#[tauri::command]
fn shell_open_external(url: String) {
    if url.starts_with("https://") || url.starts_with("http://") {
        #[cfg(target_os = "windows")]
        {
            let _ = std::process::Command::new("cmd")
                .args(["/C", "start", "", &url])
                .spawn();
        }
    }
}

#[tauri::command]
async fn dialog_pick_folder() -> Option<String> {
    tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn dialog_pick_image_file() -> Option<String> {
    tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Images", &["png", "jpg", "jpeg", "webp", "avif", "bmp"])
            .pick_file()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

// ==================== SETTINGS ====================

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> AppSettings {
    state.db.get_settings()
}

#[tauri::command]
fn settings_update(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>, patch: Value) -> AppSettings {
    let next = state.db.update_settings(patch);
    apply_windows_mica(&window, resolve_is_dark(&next.theme));
    setup_folder_watchers(&app, &state);
    next
}

// ==================== LIBRARIES ====================

#[tauri::command]
fn libraries_list(state: State<'_, AppState>) -> Vec<LibraryFolder> {
    state.db.get_libraries()
}

#[tauri::command]
async fn libraries_add(
    app: AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
    name: Option<String>,
) -> Result<LibraryFolder, String> {
    let lib = state.db.add_library(&folder_path, name.as_deref(), false)?;
    setup_folder_watchers(&app, &state);
    let db = Arc::clone(&state.db);
    let cache = state.cache.clone();
    let lib_c = lib.clone();
    let app_c = app.clone();
    tokio::task::spawn_blocking(move || {
        scan_library_sync(&app_c, &db, &cache, &lib_c, false);
        let _ = app_c.emit("library:changed", ());
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(lib)
}

#[tauri::command]
fn libraries_remove(app: AppHandle, state: State<'_, AppState>, id: i64) {
    state.db.remove_library(id);
    setup_folder_watchers(&app, &state);
    let _ = app.emit("library:changed", ());
}

#[tauri::command]
async fn libraries_scan_all(app: AppHandle, state: State<'_, AppState>, force_covers: Option<bool>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    let cache = state.cache.clone();
    let force = force_covers.unwrap_or(false);
    let _ = tokio::task::spawn_blocking(move || {
        scan_all_libraries_sync(&app, &db, &cache, force);
    })
    .await;
    Ok(())
}

#[tauri::command]
async fn libraries_scan_one(app: AppHandle, state: State<'_, AppState>, id: i64, force_covers: Option<bool>) -> Result<(), String> {
    let libs = state.db.get_libraries();
    if let Some(lib) = libs.into_iter().find(|l| l.id == id) {
        let db = Arc::clone(&state.db);
        let cache = state.cache.clone();
        let force = force_covers.unwrap_or(false);
        let _ = tokio::task::spawn_blocking(move || {
            scan_library_sync(&app, &db, &cache, &lib, force);
            let _ = app.emit("library:changed", ());
        })
        .await;
    }
    Ok(())
}

#[tauri::command]
async fn libraries_add_demo(app: AppHandle, state: State<'_, AppState>) -> Result<Option<LibraryFolder>, String> {
    let Some(demo_path) = get_demo_library_path(&app) else {
        return Ok(None);
    };
    let lib = match state.db.add_library(&demo_path, Some("Demo Showcase"), true) {
        Ok(l) => l,
        Err(_) => return Ok(None),
    };
    let db = Arc::clone(&state.db);
    let cache = state.cache.clone();
    let lib_c = lib.clone();
    let app_c = app.clone();
    let _ = tokio::task::spawn_blocking(move || {
        scan_library_sync(&app_c, &db, &cache, &lib_c, false);
        let _ = app_c.emit("library:changed", ());
    })
    .await;
    Ok(Some(lib))
}

#[tauri::command]
fn libraries_remove_demo(app: AppHandle, state: State<'_, AppState>) {
    state.db.remove_demo_library();
    let _ = app.emit("library:changed", ());
}

#[tauri::command]
async fn libraries_import_dropped_paths(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Value, String> {
    let mut added = 0i64;
    for p in paths {
        let path = PathBuf::from(&p);
        let folder = if path.is_dir() {
            Some(path)
        } else {
            path.parent().map(Path::to_path_buf)
        };
        if let Some(dir) = folder {
            if state.db.add_library(&dir.to_string_lossy(), None, false).is_ok() {
                added += 1;
            }
        }
    }
    if added > 0 {
        setup_folder_watchers(&app, &state);
        let db = Arc::clone(&state.db);
        let cache = state.cache.clone();
        let app_c = app.clone();
        let _ = tokio::task::spawn_blocking(move || {
            scan_all_libraries_sync(&app_c, &db, &cache, false);
        })
        .await;
    }
    Ok(json!({ "addedLibraries": added, "scanned": added > 0 }))
}

// ==================== SERIES ====================

#[tauri::command]
fn series_list(state: State<'_, AppState>) -> Vec<Series> {
    state.db.get_all_series()
}

#[tauri::command]
fn series_get(state: State<'_, AppState>, id: i64) -> Option<Series> {
    state.db.get_series_by_id(id)
}

#[tauri::command]
fn series_update_metadata(state: State<'_, AppState>, id: i64, patch: SeriesMetadataUpdate) -> Option<Series> {
    state.db.update_series_metadata(id, &patch)
}

#[tauri::command]
fn series_toggle_favorite(state: State<'_, AppState>, id: i64) -> Option<Series> {
    state.db.toggle_favorite(id)
}

#[tauri::command]
fn series_toggle_nsfw(state: State<'_, AppState>, id: i64) -> Option<Series> {
    state.db.toggle_nsfw(id)
}

#[tauri::command]
fn nsfw_auto_scan(state: State<'_, AppState>) -> Value {
    let all = state.db.get_all_series();
    let mut scanned = 0usize;
    let mut flagged = 0usize;
    for s in all {
        scanned += 1;
        let ch_titles: Vec<String> = state
            .db
            .get_chapters_by_series(s.id)
            .into_iter()
            .map(|c| c.title)
            .collect();
        let is_nsfw = detect_nsfw(&s.title, &s.path, &s.genres, &s.tags, &s.synopsis, &ch_titles);
        if is_nsfw {
            flagged += 1;
        }
        state.db.set_series_nsfw_result(s.id, is_nsfw);
    }
    json!({ "scanned": scanned, "flagged": flagged })
}

#[tauri::command]
fn nsfw_set_result(state: State<'_, AppState>, series_id: i64, is_nsfw: bool) {
    state.db.set_series_nsfw_result(series_id, is_nsfw);
}

#[tauri::command]
fn nsfw_mark_checked(state: State<'_, AppState>, series_id: i64) {
    state.db.mark_series_nsfw_checked(series_id);
}

#[tauri::command]
fn nsfw_reset_checked(state: State<'_, AppState>) {
    state.db.reset_all_nsfw_checked();
}

#[tauri::command]
async fn metadata_preview(
    state: State<'_, AppState>,
    query_title: String,
    file_path: Option<String>,
    is_nsfw: Option<bool>,
) -> Result<MetadataPreviewResult, String> {
    Ok(fetch_online_metadata(&state.http, &query_title, file_path.as_deref(), is_nsfw.unwrap_or(false)).await)
}

#[tauri::command]
async fn metadata_fetch_for_series(
    state: State<'_, AppState>,
    series_id: i64,
    _force: Option<bool>,
    _silent: Option<bool>,
) -> Result<FetchSeriesMetadataResult, String> {
    let Some(s) = state.db.get_series_by_id(series_id) else {
        return Ok(FetchSeriesMetadataResult {
            ok: false,
            source: None,
            matched_title: None,
            metadata: None,
            message: Some("Series not found".to_string()),
            series: None,
        });
    };
    let preview = fetch_online_metadata(&state.http, &s.title, Some(&s.path), s.is_nsfw).await;
    state.db.mark_series_metadata_fetched(series_id);
    let updated = if let Some(ref meta) = preview.metadata {
        state.db.update_series_metadata(series_id, meta)
    } else {
        Some(s)
    };
    Ok(FetchSeriesMetadataResult {
        ok: preview.ok,
        source: preview.source,
        matched_title: preview.matched_title,
        metadata: preview.metadata,
        message: preview.message,
        series: updated,
    })
}

#[tauri::command]
fn metadata_reset_missing(state: State<'_, AppState>) {
    state.db.reset_missing_metadata_fetched();
}

#[tauri::command]
fn series_set_chapters_checked(state: State<'_, AppState>, series_id: i64, checked: Option<bool>) {
    state.db.set_series_chapters_checked(series_id, checked.unwrap_or(true));
}

#[tauri::command]
fn series_reset_missing_chapters_checked(state: State<'_, AppState>) {
    state.db.reset_missing_chapters_checked();
}

#[tauri::command]
fn series_set_cover_from_file(state: State<'_, AppState>, series_id: i64, image_path: String) -> Option<String> {
    let saved = state.cache.copy_custom_cover(series_id, Path::new(&image_path))?;
    state.db.update_series_cover(series_id, Some(&saved), true);
    Some(saved)
}

#[tauri::command]
fn series_set_cover_from_chapter_page(
    state: State<'_, AppState>,
    series_id: i64,
    chapter_id: i64,
    page_index: usize,
) -> Option<String> {
    let ch = state.db.get_chapter_by_id(chapter_id)?;
    let info = list_chapter_pages(&ch.format, &ch.path);
    let page_name = info.pages.get(page_index)?;
    let bytes = read_chapter_page(&ch.format, &ch.path, page_name)?;
    let saved = state.cache.save_cover_bytes(&format!("series-{series_id}-custom"), &bytes)?;
    state.db.update_series_cover(series_id, Some(&saved), true);
    Some(saved)
}

#[tauri::command]
fn series_set_cover_from_data_url(
    state: State<'_, AppState>,
    series_id: i64,
    data_url: String,
    custom: Option<bool>,
    _silent: Option<bool>,
) -> Option<String> {
    let is_custom = custom.unwrap_or(false);
    let key = if is_custom {
        format!("series-{series_id}-custom-{}", cache::now_ms())
    } else {
        format!("series-{series_id}")
    };
    let saved = state.cache.save_data_url_cover(&key, &data_url)?;
    state.db.update_series_cover(series_id, Some(&saved), is_custom);
    Some(saved)
}

#[tauri::command]
fn series_reset_cover(state: State<'_, AppState>, series_id: i64) -> Option<String> {
    let chs = state.db.get_chapters_by_series(series_id);
    for ch in chs {
        if ch.format == "pdf" {
            continue;
        }
        let info = list_chapter_pages(&ch.format, &ch.path);
        if let Some(first) = info.pages.first() {
            if let Some(bytes) = read_chapter_page(&ch.format, &ch.path, first) {
                if let Some(saved) = state.cache.save_cover_bytes(&format!("series-{series_id}"), &bytes) {
                    state.db.update_series_cover(series_id, Some(&saved), false);
                    return Some(saved);
                }
            }
        }
    }
    state.db.update_series_cover(series_id, None, false);
    None
}

#[tauri::command]
fn series_mark_read(state: State<'_, AppState>, series_id: i64, is_completed: bool) {
    state.db.mark_series_read(series_id, is_completed);
}

#[tauri::command]
fn series_cover_exists(file_path: Option<String>) -> bool {
    file_path.is_some_and(|p| Path::new(&p).exists())
}

// ==================== CHAPTERS & READER ====================

#[tauri::command]
fn chapters_by_series(state: State<'_, AppState>, series_id: i64) -> Vec<Chapter> {
    state.db.get_chapters_by_series(series_id)
}

#[tauri::command]
fn chapters_split_pdf(state: State<'_, AppState>, parent_chapter_id: i64, splits: Vec<SplitInput>) -> Vec<Chapter> {
    state.db.split_chapter(parent_chapter_id, &splits)
}

#[tauri::command]
fn chapters_split_generic(state: State<'_, AppState>, parent_chapter_id: i64, splits: Vec<SplitInput>) -> Vec<Chapter> {
    state.db.split_chapter(parent_chapter_id, &splits)
}

#[tauri::command]
fn chapters_get_compound_parts(_title_or_path: String) -> Option<Value> {
    None
}

#[tauri::command]
fn chapters_update_page_count(state: State<'_, AppState>, chapter_id: i64, page_count: i64) {
    state.db.update_chapter_page_count(chapter_id, page_count);
}

#[tauri::command]
fn chapters_update_cover_from_data_url(state: State<'_, AppState>, chapter_id: i64, data_url: String) -> Option<String> {
    let saved = state.cache.save_data_url_cover(&format!("chapter-{chapter_id}"), &data_url)?;
    state.db.update_chapter_cover(chapter_id, Some(&saved));
    Some(saved)
}

#[tauri::command]
fn chapters_mark_read(state: State<'_, AppState>, chapter_id: i64, is_completed: bool) {
    state.db.mark_chapter_read(chapter_id, is_completed);
}

#[tauri::command]
fn reader_open_chapter(state: State<'_, AppState>, chapter_id: i64) -> Option<ReaderStatePayload> {
    let chapter = state.db.get_chapter_by_id(chapter_id)?;
    let series = state.db.get_series_by_id(chapter.series_id)?;
    let chapters = state.db.get_chapters_by_series(series.id);
    let bookmarks = state.db.get_bookmarks(Some(series.id));

    let pages = if chapter.format == "pdf" {
        let count = chapter.page_count.max(0) as usize;
        (0..count)
            .map(|i| ChapterPageEntry {
                index: i,
                name: format!("Page {}", i + 1),
                url: format!("http://tanko.localhost/pdf/{}", chapter.id),
                is_pdf: true,
            })
            .collect()
    } else {
        let info = list_chapter_pages(&chapter.format, &chapter.path);
        let start = chapter.page_start.unwrap_or(0).max(0) as usize;
        let end = chapter
            .page_end
            .map(|e| (e + 1).min(info.pages.len() as i64) as usize)
            .unwrap_or(info.pages.len());

        if start < info.pages.len() && start < end {
            info.pages[start..end]
                .iter()
                .enumerate()
                .map(|(rel_idx, name)| ChapterPageEntry {
                    index: rel_idx,
                    name: name.clone(),
                    url: format!("http://tanko.localhost/page/{}/{}", chapter.id, start + rel_idx),
                    is_pdf: false,
                })
                .collect()
        } else {
            info.pages
                .iter()
                .enumerate()
                .map(|(idx, name)| ChapterPageEntry {
                    index: idx,
                    name: name.clone(),
                    url: format!("http://tanko.localhost/page/{}/{}", chapter.id, idx),
                    is_pdf: false,
                })
                .collect()
        }
    };

    Some(ReaderStatePayload {
        series,
        chapter,
        chapters,
        pages,
        bookmarks,
    })
}

#[tauri::command]
fn reader_save_progress(state: State<'_, AppState>, input: SaveProgressInput) {
    state.db.save_reading_progress(&input);
}

// ==================== BOOKMARKS & COLLECTIONS ====================

#[tauri::command]
fn bookmarks_list(state: State<'_, AppState>, series_id: Option<i64>) -> Vec<Bookmark> {
    state.db.get_bookmarks(series_id)
}

#[tauri::command]
fn bookmarks_add(state: State<'_, AppState>, input: AddBookmarkInput) -> Result<Bookmark, String> {
    let thumb_path = input.thumb_data_url.as_deref().and_then(|du| {
        state.cache.save_bookmark_thumb(&format!("bm-{}-{}-{}", input.chapter_id, input.page_index, cache::now_ms()), du)
    });
    state.db.add_bookmark(&input, thumb_path)
}

#[tauri::command]
fn bookmarks_update_note(state: State<'_, AppState>, id: i64, note: String) {
    state.db.update_bookmark_note(id, &note);
}

#[tauri::command]
fn bookmarks_remove(state: State<'_, AppState>, id: i64) {
    state.db.remove_bookmark(id);
}

#[tauri::command]
fn collections_list(state: State<'_, AppState>) -> Vec<Collection> {
    state.db.get_collections()
}

#[tauri::command]
fn collections_create(
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
    accent_color: Option<String>,
) -> Result<Collection, String> {
    state.db.create_collection(
        &name,
        description.as_deref().unwrap_or(""),
        accent_color.as_deref().unwrap_or("#3B82F6"),
    )
}

#[tauri::command]
fn collections_update(
    state: State<'_, AppState>,
    id: i64,
    name: String,
    description: Option<String>,
    accent_color: Option<String>,
) -> Option<Collection> {
    state.db.update_collection(
        id,
        &name,
        description.as_deref().unwrap_or(""),
        accent_color.as_deref().unwrap_or("#3B82F6"),
    )
}

#[tauri::command]
fn collections_delete(state: State<'_, AppState>, id: i64) {
    state.db.delete_collection(id);
}

#[tauri::command]
fn collections_set_series(state: State<'_, AppState>, series_id: i64, collection_ids: Vec<i64>) {
    state.db.set_series_collections(series_id, &collection_ids);
}

#[tauri::command]
fn collections_toggle_series(state: State<'_, AppState>, collection_id: i64, series_id: i64) -> bool {
    state.db.toggle_series_in_collection(collection_id, series_id)
}

// ==================== STATS & CACHE ====================

#[tauri::command]
fn stats_get(state: State<'_, AppState>) -> LibraryStats {
    state.db.get_stats(state.cache.size_bytes())
}

#[tauri::command]
fn cache_clear(state: State<'_, AppState>) {
    clear_archive_caches();
    state.cache.clear_all();
}

#[tauri::command]
async fn cache_rebuild_covers(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    let cache = state.cache.clone();
    let _ = tokio::task::spawn_blocking(move || {
        scan_all_libraries_sync(&app, &db, &cache, true);
    })
    .await;
    Ok(())
}

// ==================== ONLINE COMMANDS ====================

#[tauri::command]
fn online_get_genres() -> Vec<String> {
    ANILIST_GENRES.iter().map(|s| s.to_string()).collect()
}

#[tauri::command]
async fn online_browse(state: State<'_, AppState>, params: OnlineBrowseParams) -> Result<OnlineBrowseResult, String> {
    browse_online(&state.http, &params).await
}

#[tauri::command]
async fn online_detail(
    state: State<'_, AppState>,
    item: OnlineMangaItem,
    include_nsfw: Option<bool>,
) -> Result<OnlineMangaDetail, String> {
    Ok(fetch_online_manga_detail(&state.http, item, include_nsfw.unwrap_or(false)).await)
}

#[tauri::command]
async fn online_open_chapter(
    state: State<'_, AppState>,
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: Vec<OnlineChapter>,
) -> Result<OnlineReaderPayload, String> {
    open_online_chapter_payload(&state.http, manga, chapter, chapters).await
}

#[tauri::command]
async fn online_download_chapter(
    app: AppHandle,
    state: State<'_, AppState>,
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
) -> Result<Value, String> {
    let (file_path, series_dir, page_count) =
        download_online_chapter_to_cbz(&app, &state.http, &state.downloads_dir, &manga, &chapter).await?;
    Ok(json!({
        "filePath": file_path,
        "seriesDir": series_dir,
        "pageCount": page_count
    }))
}

#[tauri::command]
fn online_check_downloaded(
    state: State<'_, AppState>,
    manga_title: String,
    chapters: Vec<OnlineChapter>,
) -> Vec<String> {
    get_downloaded_online_chapter_ids(&state.downloads_dir, &manga_title, &chapters)
}

#[tauri::command]
fn online_open_downloads_folder(state: State<'_, AppState>) {
    let _ = std::fs::create_dir_all(&state.downloads_dir);
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .arg(&state.downloads_dir)
            .spawn();
    }
}

#[tauri::command]
fn online_favs_list(state: State<'_, AppState>) -> Vec<OnlineFavorite> {
    state.db.get_online_favorites()
}

#[tauri::command]
fn online_favs_toggle(state: State<'_, AppState>, item: OnlineMangaItem) -> bool {
    state.db.toggle_online_favorite(&item)
}

#[tauri::command]
fn online_bookmarks_list(state: State<'_, AppState>) -> Vec<OnlineBookmark> {
    state.db.get_online_bookmarks()
}

#[tauri::command]
fn online_bookmarks_add(state: State<'_, AppState>, input: OnlineBookmarkInput) -> Result<OnlineBookmark, String> {
    state.db.add_online_bookmark(&input)
}

#[tauri::command]
fn online_bookmarks_remove(state: State<'_, AppState>, id: i64) {
    state.db.remove_online_bookmark(id);
}

#[tauri::command]
fn online_history_list(state: State<'_, AppState>) -> Vec<OnlineHistoryEntry> {
    state.db.get_online_history()
}

#[tauri::command]
fn online_history_save(state: State<'_, AppState>, input: OnlineHistoryInput) {
    state.db.save_online_history(&input);
}

#[tauri::command]
fn online_history_remove(state: State<'_, AppState>, item_key: String) {
    state.db.remove_online_history(&item_key);
}

// ==================== PROTOCOL & ENTRYPOINT ====================

fn cors_response(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn run() {
    let http = reqwest::Client::builder()
        .user_agent("Tanko/5.0.0 (Windows; +https://github.com/rgxjapan/tanko)")
        .timeout(Duration::from_secs(20))
        .pool_max_idle_per_host(8)
        .build()
        .expect("Failed to build HTTP client");

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("tanko", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                if request.method() == tauri::http::Method::OPTIONS {
                    responder.respond(cors_response(StatusCode::NO_CONTENT, "text/plain", Vec::new()));
                    return;
                }

                let state = app.state::<AppState>();
                let uri = request.uri();
                let path = uri.path();
                let query = uri.query().unwrap_or("");

                if path == "/online-img" {
                    let raw_url = query
                        .split('&')
                        .find_map(|pair| pair.strip_prefix("url="))
                        .and_then(|v| urlencoding::decode(v).ok())
                        .map(|s| s.into_owned());

                    let Some(target) = raw_url.filter(|u| is_allowed_online_image_url(u)) else {
                        responder.respond(cors_response(StatusCode::FORBIDDEN, "text/plain", b"Forbidden".to_vec()));
                        return;
                    };

                    match state.http.get(&target).send().await {
                        Ok(resp) if resp.status().is_success() => {
                            let ct = resp
                                .headers()
                                .get(header::CONTENT_TYPE)
                                .and_then(|v| v.to_str().ok())
                                .unwrap_or("image/jpeg")
                                .to_string();
                            if let Ok(bytes) = resp.bytes().await {
                                responder.respond(cors_response(StatusCode::OK, &ct, bytes.to_vec()));
                                return;
                            }
                        }
                        _ => {}
                    }
                    responder.respond(cors_response(StatusCode::NOT_FOUND, "text/plain", b"Not found".to_vec()));
                    return;
                }

                if path == "/cover" || path == "/file/" || path == "/file" {
                    let file_path = query
                        .split('&')
                        .find_map(|pair| pair.strip_prefix("path="))
                        .and_then(|v| urlencoding::decode(v).ok())
                        .map(|s| s.into_owned());

                    if let Some(fp) = file_path {
                        if let Ok(bytes) = tokio::fs::read(&fp).await {
                            let mime = get_mime_type(&fp);
                            responder.respond(cors_response(StatusCode::OK, mime, bytes));
                            return;
                        }
                    }
                    responder.respond(cors_response(StatusCode::NOT_FOUND, "text/plain", b"Cover not found".to_vec()));
                    return;
                }

                if let Some(rest) = path.strip_prefix("/pdf/") {
                    if let Ok(ch_id) = rest.parse::<i64>() {
                        if let Some(ch) = state.db.get_chapter_by_id(ch_id) {
                            if let Ok(bytes) = tokio::fs::read(&ch.path).await {
                                responder.respond(cors_response(StatusCode::OK, "application/pdf", bytes));
                                return;
                            }
                        }
                    }
                    responder.respond(cors_response(StatusCode::NOT_FOUND, "text/plain", b"PDF not found".to_vec()));
                    return;
                }

                if let Some(rest) = path.strip_prefix("/page/") {
                    let mut parts = rest.split('/');
                    if let (Some(cid_s), Some(idx_s)) = (parts.next(), parts.next()) {
                        if let (Ok(cid), Ok(idx)) = (cid_s.parse::<i64>(), idx_s.parse::<usize>()) {
                            if let Some(ch) = state.db.get_chapter_by_id(cid) {
                                let db_fmt = ch.format.clone();
                                let db_path = ch.path.clone();
                                let res = tokio::task::spawn_blocking(move || {
                                    let info = list_chapter_pages(&db_fmt, &db_path);
                                    let page_name = info.pages.get(idx)?.clone();
                                    let bytes = read_chapter_page(&db_fmt, &db_path, &page_name)?;
                                    Some((get_mime_type(&page_name), bytes))
                                })
                                .await
                                .ok()
                                .flatten();

                                if let Some((mime, bytes)) = res {
                                    responder.respond(cors_response(StatusCode::OK, mime, bytes));
                                    return;
                                }
                            }
                        }
                    }
                    responder.respond(cors_response(StatusCode::NOT_FOUND, "text/plain", b"Page not found".to_vec()));
                    return;
                }

                responder.respond(cors_response(StatusCode::NOT_FOUND, "text/plain", b"Not found".to_vec()));
            });
        })
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("tanko"));
            let downloads_dir = app_data_dir.join("downloads");
            let _ = std::fs::create_dir_all(&downloads_dir);

            let db = Arc::new(TankoDb::open(&app_data_dir).expect("Failed to open SQLite DB"));
            let cache = CacheManager::new(&app_data_dir);
            let settings = db.get_settings();

            if let Some(win) = app.get_webview_window("main") {
                apply_windows_mica(&win, resolve_is_dark(&settings.theme));
            }

            let state = AppState {
                db,
                cache,
                http,
                app_data_dir,
                downloads_dir,
                watchers: Mutex::new(Vec::new()),
            };
            setup_folder_watchers(app.handle(), &state);
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            system_get_info,
            window_set_title_bar_theme,
            window_toggle_fullscreen,
            window_is_fullscreen,
            window_minimize,
            window_toggle_maximize,
            window_close,
            shell_reveal,
            shell_open_external,
            dialog_pick_folder,
            dialog_pick_image_file,
            settings_get,
            settings_update,
            libraries_list,
            libraries_add,
            libraries_remove,
            libraries_scan_all,
            libraries_scan_one,
            libraries_add_demo,
            libraries_remove_demo,
            libraries_import_dropped_paths,
            series_list,
            series_get,
            series_update_metadata,
            series_toggle_favorite,
            series_toggle_nsfw,
            nsfw_auto_scan,
            nsfw_set_result,
            nsfw_mark_checked,
            nsfw_reset_checked,
            metadata_preview,
            metadata_fetch_for_series,
            metadata_reset_missing,
            series_set_chapters_checked,
            series_reset_missing_chapters_checked,
            series_set_cover_from_file,
            series_set_cover_from_chapter_page,
            series_set_cover_from_data_url,
            series_reset_cover,
            series_mark_read,
            series_cover_exists,
            chapters_by_series,
            chapters_split_pdf,
            chapters_split_generic,
            chapters_get_compound_parts,
            chapters_update_page_count,
            chapters_update_cover_from_data_url,
            chapters_mark_read,
            reader_open_chapter,
            reader_save_progress,
            bookmarks_list,
            bookmarks_add,
            bookmarks_update_note,
            bookmarks_remove,
            collections_list,
            collections_create,
            collections_update,
            collections_delete,
            collections_set_series,
            collections_toggle_series,
            stats_get,
            cache_clear,
            cache_rebuild_covers,
            online_get_genres,
            online_browse,
            online_detail,
            online_open_chapter,
            online_download_chapter,
            online_check_downloaded,
            online_open_downloads_folder,
            online_favs_list,
            online_favs_toggle,
            online_bookmarks_list,
            online_bookmarks_add,
            online_bookmarks_remove,
            online_history_list,
            online_history_save,
            online_history_remove
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tankō");
}
