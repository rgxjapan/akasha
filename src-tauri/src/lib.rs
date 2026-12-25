//! Akasha — Tauri command layer. Each command mirrors an IPC handler of the v1 Electron main
//! process (electron/main.ts) so the original React UI runs unchanged on a Rust backend.

pub mod archive;
pub mod cache;
pub mod db;
pub mod gdrive;
pub mod metadata;
pub mod models;
pub mod nsfw;
pub mod online;
pub mod scanner;
#[cfg(test)]
mod tests;
pub mod util;

use crate::archive::{get_mime_type, is_image_name, list_chapter_pages, read_chapter_page, slice_chapter_pages};
use crate::cache::{now_ms, CacheManager};
use crate::db::AkashaDb;
use crate::metadata::{fetch_compound_gallery_parts, fetch_online_metadata, is_code_only_title, CompoundGalleryPart};
use crate::models::*;
use crate::nsfw::{detect_nsfw, NsfwCheckInput};
use crate::online::{
    browse_online, check_follow_updates, check_sources_health, download_online_chapter_to_cbz,
    export_follow_list_csv, export_follow_list_mal_xml, fetch_online_manga_detail,
    get_downloaded_online_chapter_ids, import_follow_list_content, is_allowed_online_image_url,
    open_online_chapter_payload, ChapterRef, ANILIST_GENRES,
};
use crate::scanner::{scan_all, scan_library};
use crate::util::{akasha_url, BROWSER_USER_AGENT, USER_AGENT};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

const WATCH_DEBOUNCE: Duration = Duration::from_millis(1800);
const DEFAULT_ACCENT: &str = "#3B82F6";

pub struct AppState {
    pub db: Arc<AkashaDb>,
    pub cache: CacheManager,
    pub http: reqwest::Client,
    pub app_data_dir: PathBuf,
    pub watchers: Mutex<Vec<RecommendedWatcher>>,
}

type CmdResult<T> = Result<T, String>;

// ==================== HELPERS ====================

fn emit_library_changed(app: &AppHandle) {
    let _ = app.emit("library:changed", ());
}

/// Progress callback that forwards scan progress to the UI ("Scanning x / y" pill).
fn scan_progress_emitter(app: &AppHandle) -> impl Fn(ScanProgress) + Send + Sync + 'static {
    let app = app.clone();
    move |progress| {
        let _ = app.emit("scan:progress", progress);
    }
}

fn silent_progress(_progress: ScanProgress) {}

/// Runs blocking work (disk scans, archive reads, image resizing) off the async runtime.
async fn blocking<T, F>(f: F) -> CmdResult<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())
}

fn downloads_root(app: &AppHandle, state: &AppState) -> PathBuf {
    app.path()
        .download_dir()
        .unwrap_or_else(|_| state.app_data_dir.join("downloads"))
        .join("Akasha Downloads")
}

fn same_path(a: &str, b: &str) -> bool {
    let (na, nb) = (db::normalize_folder_path(a), db::normalize_folder_path(b));
    if cfg!(windows) {
        na.eq_ignore_ascii_case(&nb)
    } else {
        na == nb
    }
}

// ---------- System theme / accent ----------

#[cfg(target_os = "windows")]
fn windows_accent_hex() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\DWM").ok()?;
    // AccentColor is stored as 0xAABBGGRR.
    let abgr: u32 = key.get_value("AccentColor").ok()?;
    Some(format!("#{:02X}{:02X}{:02X}", abgr & 0xff, (abgr >> 8) & 0xff, (abgr >> 16) & 0xff))
}

#[cfg(not(target_os = "windows"))]
fn windows_accent_hex() -> Option<String> {
    None
}

fn system_accent_hex() -> String {
    windows_accent_hex().unwrap_or_else(|| DEFAULT_ACCENT.to_string())
}

#[cfg(target_os = "windows")]
fn system_prefers_dark(_window: Option<&WebviewWindow>) -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    // Read the OS preference itself: window.theme() reflects any theme we forced on the window.
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize")
        .and_then(|k| k.get_value::<u32, _>("AppsUseLightTheme"))
        .map(|light| light == 0)
        .unwrap_or(true)
}

#[cfg(not(target_os = "windows"))]
fn system_prefers_dark(window: Option<&WebviewWindow>) -> bool {
    window.and_then(|w| w.theme().ok()).map(|t| t == tauri::Theme::Dark).unwrap_or(true)
}

fn resolve_is_dark(theme: &str, window: Option<&WebviewWindow>) -> bool {
    match theme {
        "dark" => true,
        "light" => false,
        _ => system_prefers_dark(window),
    }
}

/// Mirrors Electron's nativeTheme.themeSource: pins the window (and prefers-color-scheme) to the
/// chosen theme, or follows the OS for "system".
fn apply_theme_source(window: &WebviewWindow, theme: &str) {
    let forced = match theme {
        "dark" => Some(tauri::Theme::Dark),
        "light" => Some(tauri::Theme::Light),
        _ => None,
    };
    let _ = window.set_theme(forced);
}

fn apply_window_material(window: &WebviewWindow, is_dark: bool) {
    #[cfg(target_os = "windows")]
    {
        if window_vibrancy::apply_tabbed(window, Some(is_dark)).is_err() {
            let _ = window_vibrancy::apply_mica(window, Some(is_dark));
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (window, is_dark);
}

// ---------- Folder watching ----------

/// Watches every library folder and rescans once changes have settled (trailing debounce, so a
/// large copy triggers a single scan after it finishes).
fn setup_folder_watchers(app: &AppHandle, state: &AppState) {
    if let Ok(mut guard) = state.watchers.lock() {
        guard.clear(); // dropping the watchers drops their senders, which ends the old debounce thread
    }
    if !state.db.get_settings().auto_watch_folders {
        return;
    }

    let (tx, rx) = mpsc::channel::<()>();
    let mut new_watchers = Vec::new();
    for lib in state.db.get_libraries() {
        if gdrive::is_gdrive_path(&lib.path) {
            continue;
        }
        let path = PathBuf::from(&lib.path);
        if !path.exists() {
            continue;
        }
        let tx = tx.clone();
        let handler = move |res: Result<Event, notify::Error>| {
            let Ok(event) = res else { return };
            if matches!(event.kind, notify::EventKind::Access(_)) {
                return;
            }
            let hidden_only = !event.paths.is_empty()
                && event.paths.iter().all(|p| {
                    p.file_name().and_then(|n| n.to_str()).is_some_and(|name| name.starts_with('.'))
                });
            if !hidden_only {
                let _ = tx.send(());
            }
        };
        if let Ok(mut watcher) = notify::recommended_watcher(handler) {
            if watcher.watch(&path, RecursiveMode::Recursive).is_ok() {
                new_watchers.push(watcher);
            }
        }
    }
    drop(tx);
    if new_watchers.is_empty() {
        return;
    }

    let app_for_thread = app.clone();
    let db = Arc::clone(&state.db);
    let cache = state.cache.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            // Keep absorbing events until the folder has been quiet for the debounce window.
            loop {
                match rx.recv_timeout(WATCH_DEBOUNCE) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if !scanner::is_scanning() {
                let progress = scan_progress_emitter(&app_for_thread);
                if scan_all(&db, &cache, false, &progress) {
                    emit_library_changed(&app_for_thread);
                }
            }
        }
    });

    if let Ok(mut guard) = state.watchers.lock() {
        *guard = new_watchers;
    }
}

// ---------- Opening things in the OS shell ----------

fn open_in_shell(target: &str) {
    #[cfg(target_os = "windows")]
    {
        // rundll32 receives the target verbatim: no cmd.exe parsing of '&' and no console flash.
        let _ = std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", target]).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(target).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(target).spawn();
    }
    #[cfg(target_os = "android")]
    {
        let _ = target;
    }
}

fn reveal_in_file_manager(target: &Path) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // explorer needs /select,"<path>" as one raw argument; std's quoting would break it.
        let _ = std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", target.to_string_lossy()))
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg("-R").arg(target).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        if let Some(parent) = target.parent() {
            let _ = std::process::Command::new("xdg-open").arg(parent).spawn();
        }
    }
    #[cfg(target_os = "android")]
    {
        let _ = target;
    }
}

// ==================== SYSTEM & WINDOW ====================

#[tauri::command]
fn system_get_info(app: AppHandle, window: WebviewWindow) -> SystemInfo {
    SystemInfo {
        is_dark: system_prefers_dark(Some(&window)),
        accent_color: system_accent_hex(),
        platform: if cfg!(target_os = "android") { "android" } else { "win32" }.to_string(),
        app_version: app.package_info().version.to_string(),
        demo_library_available: false,
        demo_library_path: None,
    }
}

#[tauri::command]
fn window_set_title_bar_theme(window: WebviewWindow, is_dark: bool) {
    apply_window_material(&window, is_dark);
}

#[tauri::command]
fn window_toggle_fullscreen(window: WebviewWindow) -> bool {
    #[cfg(not(target_os = "android"))]
    {
        let next = !window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(next);
        let _ = window.emit("window:fullscreenChanged", next);
        return next;
    }
    #[cfg(target_os = "android")]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
fn window_is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn window_minimize(window: WebviewWindow) {
    #[cfg(not(target_os = "android"))]
    let _ = window.minimize();
    #[cfg(target_os = "android")]
    let _ = window;
}

#[tauri::command]
fn window_toggle_maximize(window: WebviewWindow) -> bool {
    #[cfg(not(target_os = "android"))]
    {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
            return false;
        } else {
            let _ = window.maximize();
            return true;
        }
    }
    #[cfg(target_os = "android")]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
fn window_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
fn shell_reveal(target_path: String) {
    let path = Path::new(&target_path);
    if path.exists() {
        reveal_in_file_manager(path);
    }
}

#[tauri::command]
fn shell_open_external(url: String) {
    if url.starts_with("https://") || url.starts_with("http://") {
        open_in_shell(&url);
    }
}

#[tauri::command]
async fn dialog_pick_folder() -> Option<String> {
    #[cfg(not(target_os = "android"))]
    {
        blocking(|| {
            rfd::FileDialog::new()
                .set_title("Select Manga / Comics Library Folder")
                .pick_folder()
                .map(|p| p.to_string_lossy().to_string())
        })
        .await
        .ok()
        .flatten()
    }
    #[cfg(target_os = "android")]
    {
        None
    }
}

#[tauri::command]
async fn dialog_pick_image_file() -> Option<String> {
    #[cfg(not(target_os = "android"))]
    {
        blocking(|| {
            rfd::FileDialog::new()
                .set_title("Choose Custom Cover Image")
                .add_filter("Images", &["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp"])
                .pick_file()
                .map(|p| p.to_string_lossy().to_string())
        })
        .await
        .ok()
        .flatten()
    }
    #[cfg(target_os = "android")]
    {
        None
    }
}

// ==================== SETTINGS ====================

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> AppSettings {
    state.db.get_settings()
}

#[tauri::command]
fn settings_update(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>, patch: Value) -> AppSettings {
    let touches = |key: &str| patch.get(key).is_some();
    let (watch_changed, theme_changed) = (touches("autoWatchFolders"), touches("theme"));
    let updated = state.db.update_settings(patch);
    if watch_changed {
        setup_folder_watchers(&app, &state);
    }
    if theme_changed {
        apply_theme_source(&window, &updated.theme);
        apply_window_material(&window, resolve_is_dark(&updated.theme, Some(&window)));
    }
    updated
}

// ==================== LIBRARIES ====================

#[tauri::command]
fn libraries_list(state: State<'_, AppState>) -> Vec<LibraryFolder> {
    state.db.get_libraries()
}

/// Adds (or re-uses) a library, scans it with progress + done/error events, and returns the fresh row.
async fn add_and_scan_library(
    app: &AppHandle,
    state: &AppState,
    folder_path: String,
    name: Option<String>,
    is_demo: bool,
) -> CmdResult<LibraryFolder> {
    let lib = state.db.add_library(&folder_path, name.as_deref(), is_demo)?;
    let (db, cache, lib_for_scan) = (Arc::clone(&state.db), state.cache.clone(), lib.clone());
    let progress = scan_progress_emitter(app);
    blocking(move || scan_library(&db, &cache, &lib_for_scan, false, true, &progress)).await??;
    setup_folder_watchers(app, state);
    emit_library_changed(app);
    Ok(state.db.get_libraries().into_iter().find(|l| l.id == lib.id).unwrap_or(lib))
}

#[tauri::command]
async fn libraries_add(app: AppHandle, state: State<'_, AppState>, folder_path: String, name: Option<String>) -> CmdResult<LibraryFolder> {
    add_and_scan_library(&app, &state, folder_path, name, false).await
}

#[tauri::command]
async fn libraries_add_gdrive(
    app: AppHandle,
    state: State<'_, AppState>,
    url_or_id: String,
    name: Option<String>,
) -> CmdResult<LibraryFolder> {
    let Some(folder_id) = gdrive::parse_gdrive_folder_id(&url_or_id) else {
        return Err("Invalid Google Drive folder link or ID.".into());
    };
    let (root_title, _) = gdrive::list_gdrive_folder(&state.http, &folder_id).await?;
    let lib_path = format!("gdrive://{folder_id}");
    let display_name = name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or(root_title)
        .unwrap_or_else(|| "Google Drive Library".to_string());

    let lib = state.db.add_library(&lib_path, Some(&display_name), false)?;
    let progress = scan_progress_emitter(&app);
    gdrive::scan_gdrive_library(&state.http, &state.db, &state.cache, &lib, false, &progress).await?;
    emit_library_changed(&app);
    Ok(state.db.get_libraries().into_iter().find(|l| l.id == lib.id).unwrap_or(lib))
}

#[tauri::command]
fn libraries_remove(app: AppHandle, state: State<'_, AppState>, id: i64) {
    state.db.remove_library(id);
    setup_folder_watchers(&app, &state);
    emit_library_changed(&app);
}

#[tauri::command]
async fn libraries_scan_all(app: AppHandle, state: State<'_, AppState>, force_covers: Option<bool>) -> CmdResult<()> {
    let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
    let progress = scan_progress_emitter(&app);
    let force = force_covers.unwrap_or(false);
    blocking(move || scan_all(&db, &cache, force, &progress)).await?;
    let gdrive_libs: Vec<LibraryFolder> = state
        .db
        .get_libraries()
        .into_iter()
        .filter(|l| gdrive::is_gdrive_path(&l.path))
        .collect();
    if !gdrive_libs.is_empty() {
        let progress = scan_progress_emitter(&app);
        for lib in gdrive_libs {
            let _ = gdrive::scan_gdrive_library(&state.http, &state.db, &state.cache, &lib, force, &progress).await;
        }
    }
    emit_library_changed(&app);
    Ok(())
}

#[tauri::command]
async fn libraries_scan_one(app: AppHandle, state: State<'_, AppState>, id: i64, force_covers: Option<bool>) -> CmdResult<()> {
    let Some(lib) = state.db.get_libraries().into_iter().find(|l| l.id == id) else {
        return Ok(());
    };
    let force = force_covers.unwrap_or(false);
    let progress = scan_progress_emitter(&app);
    if gdrive::is_gdrive_path(&lib.path) {
        gdrive::scan_gdrive_library(&state.http, &state.db, &state.cache, &lib, force, &progress).await?;
    } else {
        let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
        blocking(move || scan_library(&db, &cache, &lib, force, true, &progress)).await??;
    }
    emit_library_changed(&app);
    Ok(())
}

#[tauri::command]
async fn libraries_add_demo(_app: AppHandle, _state: State<'_, AppState>) -> CmdResult<Option<LibraryFolder>> {
    Ok(None)
}

#[tauri::command]
fn libraries_remove_demo(app: AppHandle, state: State<'_, AppState>) {
    for lib in state.db.get_libraries().into_iter().filter(|l| l.is_demo) {
        state.db.remove_library(lib.id);
    }
    setup_folder_watchers(&app, &state);
    emit_library_changed(&app);
}

#[tauri::command]
async fn libraries_import_dropped_paths(app: AppHandle, state: State<'_, AppState>, paths: Vec<String>) -> CmdResult<Value> {
    let mut added = 0i64;
    for raw in paths {
        let path = PathBuf::from(&raw);
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        let folder = if meta.is_dir() {
            path
        } else {
            match path.parent() {
                Some(parent) => parent.to_path_buf(),
                None => continue,
            }
        };
        let folder_str = folder.to_string_lossy().to_string();
        if state.db.get_libraries().iter().any(|l| same_path(&l.path, &folder_str)) {
            continue;
        }
        let name = folder.file_name().map(|n| n.to_string_lossy().to_string());
        if matches!(state.db.add_library_ex(&folder_str, name.as_deref(), false), Ok((_, true))) {
            added += 1;
        }
    }
    if added == 0 {
        return Ok(json!({ "addedLibraries": 0, "scanned": false }));
    }
    let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
    let progress = scan_progress_emitter(&app);
    blocking(move || scan_all(&db, &cache, false, &progress)).await?;
    setup_folder_watchers(&app, &state);
    emit_library_changed(&app);
    Ok(json!({ "addedLibraries": added, "scanned": true }))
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
fn series_update_metadata(app: AppHandle, state: State<'_, AppState>, id: i64, patch: SeriesMetadataUpdate) -> Option<Series> {
    let updated = state.db.update_series_metadata(id, &patch);
    emit_library_changed(&app);
    updated
}

#[tauri::command]
fn series_toggle_favorite(app: AppHandle, state: State<'_, AppState>, id: i64) -> Option<Series> {
    let updated = state.db.toggle_favorite(id);
    emit_library_changed(&app);
    updated
}

#[tauri::command]
fn series_toggle_nsfw(app: AppHandle, state: State<'_, AppState>, id: i64) -> Option<Series> {
    let updated = state.db.toggle_nsfw(id);
    emit_library_changed(&app);
    updated
}

/// Keyword scan over every series that is not flagged yet. Only ever sets the flag, never clears it.
#[tauri::command]
fn nsfw_auto_scan(app: AppHandle, state: State<'_, AppState>) -> Value {
    let libraries: HashMap<i64, LibraryFolder> = state.db.get_libraries().into_iter().map(|l| (l.id, l)).collect();
    let all = state.db.get_all_series();
    let mut flagged = 0usize;
    for s in &all {
        if s.is_nsfw {
            continue;
        }
        let chapters = state.db.get_chapters_by_series(s.id);
        let chapter_titles: Vec<String> = chapters.iter().map(|c| c.title.clone()).collect();
        let chapter_paths: Vec<String> = chapters.iter().map(|c| c.path.clone()).collect();
        let hit = detect_nsfw(&NsfwCheckInput {
            title: Some(&s.title),
            series_path: Some(&s.path),
            library_name: libraries.get(&s.library_id).map(|l| l.name.as_str()),
            chapter_titles: &chapter_titles,
            chapter_paths: &chapter_paths,
            genres: &s.genres,
            tags: &s.tags,
            publisher: Some(&s.publisher),
            age_rating: None,
            web: None,
            synopsis: Some(&s.synopsis),
        });
        if hit {
            state.db.set_series_nsfw(s.id, true, true);
            flagged += 1;
        }
    }
    if flagged > 0 {
        emit_library_changed(&app);
    }
    json!({ "scanned": all.len(), "flagged": flagged })
}

#[tauri::command]
fn nsfw_set_result(state: State<'_, AppState>, series_id: i64, is_nsfw: bool) {
    state.db.set_series_nsfw(series_id, is_nsfw, true);
}

#[tauri::command]
fn nsfw_mark_checked(state: State<'_, AppState>, series_id: i64) {
    state.db.set_series_nsfw_checked(series_id, true);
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
) -> CmdResult<MetadataPreviewResult> {
    Ok(fetch_online_metadata(&state.http, &query_title, file_path.as_deref(), is_nsfw.unwrap_or(false)).await)
}

/// Builds the patch applied after an online lookup: without force only empty fields are filled,
/// so ComicInfo data and manual edits are never overwritten.
fn merge_fetched_metadata(series: &Series, incoming: &SeriesMetadataUpdate, force: bool) -> SeriesMetadataUpdate {
    let mut patch = SeriesMetadataUpdate::default();
    let filled = |v: &Option<String>| v.clone().filter(|s| !s.is_empty());

    // Rename pure code / number titles (e.g. "313521" -> the real title)
    if let Some(title) = filled(&incoming.title) {
        if force || is_code_only_title(&series.title) {
            patch.title = Some(title);
        }
    }
    if let Some(v) = filled(&incoming.author).filter(|_| force || series.author.is_empty()) {
        patch.author = Some(v);
    }
    if let Some(v) = filled(&incoming.artist).filter(|_| force || series.artist.is_empty()) {
        patch.artist = Some(v);
    }
    if let Some(v) = filled(&incoming.publisher).filter(|_| force || series.publisher.is_empty()) {
        patch.publisher = Some(v);
    }
    if let Some(Some(year)) = incoming.year {
        if force || series.year.is_none() {
            patch.year = Some(Some(year));
        }
    }
    if let Some(status) = filled(&incoming.status).filter(|s| s != "unknown") {
        if force || series.status == "unknown" {
            patch.status = Some(status);
        }
    }
    if let Some(v) = filled(&incoming.synopsis).filter(|_| force || series.synopsis.is_empty()) {
        patch.synopsis = Some(v);
    }
    if let Some(Some(rating)) = incoming.rating {
        if force || series.rating.is_none() {
            patch.rating = Some(Some(rating));
        }
    }
    if let Some(genres) = incoming.genres.as_ref().filter(|g| !g.is_empty()) {
        if force || series.genres.is_empty() {
            patch.genres = Some(genres.clone());
        }
    }
    if let Some(tags) = incoming.tags.as_ref().filter(|t| !t.is_empty()) {
        if force || series.tags.is_empty() {
            patch.tags = Some(tags.clone());
        }
    }
    if let Some(Some(direction)) = incoming.reading_direction.as_ref() {
        if !direction.is_empty() && (force || series.reading_direction.is_none()) {
            patch.reading_direction = Some(Some(direction.clone()));
        }
    }
    if incoming.is_nsfw == Some(true) {
        patch.is_nsfw = Some(true);
    }
    if let Some(v) = &incoming.metadata_source {
        if force || series.metadata_source.is_none() {
            patch.metadata_source = Some(v.clone());
        }
    }
    if let Some(v) = &incoming.external_id {
        if force || series.external_id.is_none() {
            patch.external_id = Some(v.clone());
        }
    }
    if let Some(v) = incoming.alt_titles.as_ref().filter(|a| !a.is_empty()) {
        if force || series.alt_titles.is_empty() {
            patch.alt_titles = Some(v.clone());
        }
    }
    if let Some(v) = incoming.characters.as_ref().filter(|c| !c.is_empty()) {
        if force || series.characters.is_empty() {
            patch.characters = Some(v.clone());
        }
    }
    if let Some(v) = filled(&incoming.language).filter(|_| force || series.language.is_empty()) {
        patch.language = Some(v);
    }
    patch
}

fn patch_is_empty(patch: &SeriesMetadataUpdate) -> bool {
    serde_json::to_value(patch).ok().and_then(|v| v.as_object().map(|o| o.is_empty())).unwrap_or(true)
}

#[tauri::command]
async fn metadata_fetch_for_series(
    app: AppHandle,
    state: State<'_, AppState>,
    series_id: i64,
    force: Option<bool>,
    silent: Option<bool>,
) -> CmdResult<FetchSeriesMetadataResult> {
    let (force, silent) = (force.unwrap_or(false), silent.unwrap_or(false));
    let Some(series) = state.db.get_series_by_id(series_id) else {
        return Ok(FetchSeriesMetadataResult {
            ok: false,
            source: None,
            matched_title: None,
            metadata: None,
            message: Some("Series not found.".to_string()),
            series: None,
        });
    };
    if series.metadata_manual && !force {
        return Ok(FetchSeriesMetadataResult {
            ok: false,
            source: series.metadata_source.clone(),
            matched_title: Some(series.title.clone()),
            metadata: None,
            message: Some("Manually edited metadata preserved.".to_string()),
            series: Some(series),
        });
    }

    let codes = crate::metadata::extract_gallery_codes(&series.title);
    let cache_key = if !codes.is_empty() {
        format!("code:{}", codes.join(","))
    } else {
        let (q, _) = crate::metadata::clean_search_query(&series.title);
        format!("title:{}", q.to_lowercase())
    };
    let result = if !force {
        if let Some(cached) = state.db.get_cached_metadata(&cache_key) {
            cached
        } else {
            let fresh = fetch_online_metadata(&state.http, &series.title, Some(&series.path), series.is_nsfw).await;
            state.db.put_cached_metadata(&cache_key, &fresh);
            fresh
        }
    } else {
        let fresh = fetch_online_metadata(&state.http, &series.title, Some(&series.path), series.is_nsfw).await;
        state.db.put_cached_metadata(&cache_key, &fresh);
        fresh
    };
    state.db.set_series_metadata_fetched(series_id, true);

    let mut updated_series = None;
    if let (true, Some(incoming)) = (result.ok, result.metadata.as_ref()) {
        let patch = merge_fetched_metadata(&series, incoming, force);
        if !patch_is_empty(&patch) {
            state.db.update_series_metadata(series_id, &patch);
        }
        // Cache online cover image if the series does not have a valid local/custom cover yet
        let cover_missing = !series.custom_cover
            && !series.cover_path.as_deref().is_some_and(|p| Path::new(p).exists());
        if cover_missing {
            if let Some(url) = result.cover_url.as_deref() {
                if let Ok(resp) = state.http.get(url).timeout(Duration::from_secs(10)).send().await {
                    if let Ok(bytes) = resp.bytes().await {
                        let cache = state.cache.clone();
                        let cover_key = format!("series-online-cover:{series_id}");
                        if let Ok(Some(saved)) = blocking(move || cache.save_cover_from_buffer(&cover_key, &bytes, 520)).await {
                            state.db.update_series_cover(series_id, Some(&saved), false);
                        }
                    }
                }
            }
        }
        if !silent {
            emit_library_changed(&app);
        }
        updated_series = state.db.get_series_by_id(series_id);
    }
    Ok(FetchSeriesMetadataResult {
        ok: result.ok,
        source: result.source,
        matched_title: result.matched_title,
        metadata: result.metadata,
        message: result.message,
        series: updated_series,
    })
}

#[tauri::command]
fn metadata_reset_missing(state: State<'_, AppState>) {
    state.db.reset_missing_metadata_fetched();
}

#[tauri::command]
fn scan_get_reports(state: State<'_, AppState>, limit: Option<usize>) -> Vec<ScanReport> {
    state.db.get_scan_reports(limit.unwrap_or(10))
}

#[tauri::command]
fn series_set_chapters_checked(state: State<'_, AppState>, series_id: i64, checked: Option<bool>) {
    state.db.set_series_chapters_checked(series_id, checked.unwrap_or(true));
}

#[tauri::command]
fn series_reset_missing_chapters_checked(state: State<'_, AppState>) {
    state.db.reset_missing_chapters_checked();
}

fn custom_cover_key(series_id: i64) -> String {
    format!("custom-series:{series_id}:{}", now_ms())
}

#[tauri::command]
async fn series_set_cover_from_file(app: AppHandle, state: State<'_, AppState>, series_id: i64, image_path: String) -> CmdResult<Option<String>> {
    let cache = state.cache.clone();
    let saved = blocking(move || {
        let data = std::fs::read(&image_path).ok()?;
        cache.save_cover_from_buffer(&custom_cover_key(series_id), &data, 520)
    })
    .await?;
    if let Some(path) = &saved {
        state.db.update_series_cover(series_id, Some(path), true);
        emit_library_changed(&app);
    }
    Ok(saved)
}

/// Reads page_index of a chapter, relative to the chapter's own page range (virtual chapters).
fn read_chapter_page_at(chapter: &Chapter, page_index: usize) -> Option<(String, Vec<u8>)> {
    if chapter.format == "pdf" {
        return None;
    }
    let info = list_chapter_pages(&chapter.format, &chapter.path);
    let name = slice_chapter_pages(&info.pages, chapter.page_start, chapter.page_end).get(page_index)?.clone();
    let bytes = read_chapter_page(&chapter.format, &chapter.path, &name)?;
    Some((name, bytes))
}

#[tauri::command]
async fn series_set_cover_from_chapter_page(
    app: AppHandle,
    state: State<'_, AppState>,
    series_id: i64,
    chapter_id: i64,
    page_index: usize,
) -> CmdResult<Option<String>> {
    let Some(chapter) = state.db.get_chapter_by_id(chapter_id) else {
        return Ok(None);
    };
    let cache = state.cache.clone();
    let saved = blocking(move || {
        let (_, bytes) = read_chapter_page_at(&chapter, page_index)?;
        cache.save_cover_from_buffer(&custom_cover_key(series_id), &bytes, 520)
    })
    .await?;
    if let Some(path) = &saved {
        state.db.update_series_cover(series_id, Some(path), true);
        emit_library_changed(&app);
    }
    Ok(saved)
}

#[tauri::command]
async fn series_set_cover_from_data_url(
    app: AppHandle,
    state: State<'_, AppState>,
    series_id: i64,
    data_url: String,
    custom: Option<bool>,
    silent: Option<bool>,
) -> CmdResult<Option<String>> {
    let (custom, silent) = (custom.unwrap_or(false), silent.unwrap_or(false));
    let Some(series) = state.db.get_series_by_id(series_id) else {
        return Ok(None);
    };
    // An automatic (PDF first page) cover must never replace one the user picked.
    if !custom && series.custom_cover {
        return Ok(series.cover_path);
    }
    let key = if custom { custom_cover_key(series_id) } else { format!("series-pdf:{}", series.path) };
    let cache = state.cache.clone();
    let saved = blocking(move || cache.save_cover_from_data_url(&key, &data_url)).await?;
    if let Some(path) = &saved {
        state.db.update_series_cover(series_id, Some(path), custom);
        if !silent {
            emit_library_changed(&app);
        }
    }
    Ok(saved)
}

#[tauri::command]
async fn series_reset_cover(app: AppHandle, state: State<'_, AppState>, series_id: i64) -> CmdResult<Option<String>> {
    let Some(first) = state.db.get_chapters_by_series(series_id).into_iter().next() else {
        return Ok(None);
    };
    if first.format == "pdf" {
        state.db.update_series_cover(series_id, first.cover_path.as_deref(), false);
        emit_library_changed(&app);
        return Ok(first.cover_path);
    }
    let cache = state.cache.clone();
    let saved = blocking(move || {
        let info = list_chapter_pages(&first.format, &first.path);
        let bytes = read_chapter_page(&first.format, &first.path, info.pages.first()?)?;
        cache.save_cover_from_buffer(&format!("chapter:{}", first.path), &bytes, 520)
    })
    .await?;
    if let Some(path) = &saved {
        state.db.update_series_cover(series_id, Some(path), false);
        emit_library_changed(&app);
    }
    Ok(saved)
}

#[tauri::command]
fn series_mark_read(app: AppHandle, state: State<'_, AppState>, series_id: i64, is_completed: bool) {
    state.db.mark_series_read(series_id, is_completed);
    emit_library_changed(&app);
}

#[tauri::command]
fn series_clear_read_history(app: AppHandle, state: State<'_, AppState>, series_id: i64) {
    state.db.clear_series_read_history(series_id);
    emit_library_changed(&app);
}

#[tauri::command]
fn series_delete_local(app: AppHandle, state: State<'_, AppState>, series_id: i64) -> CmdResult<()> {
    if state
        .db
        .get_series_by_id(series_id)
        .is_some_and(|s| gdrive::is_gdrive_path(&s.path))
    {
        return Err("External Google Drive libraries are read-only. Remove the library in Settings instead.".into());
    }
    let Some((lib_id, series_path)) = state.db.delete_local_series(series_id) else {
        return Err("Series not found".into());
    };
    let lib_root = state
        .db
        .get_libraries()
        .into_iter()
        .find(|l| l.id == lib_id)
        .map(|l| l.path);
    let target = PathBuf::from(&series_path);
    // Safety guard: never delete the library root itself, only a child series folder/file inside it.
    let is_safe_child = lib_root
        .as_deref()
        .is_some_and(|root| !same_path(root, &series_path) && target.starts_with(Path::new(root)));
    if is_safe_child && target.exists() {
        if target.is_dir() {
            std::fs::remove_dir_all(&target).map_err(|e| format!("Failed to delete folder: {e}"))?;
        } else {
            std::fs::remove_file(&target).map_err(|e| format!("Failed to delete file: {e}"))?;
        }
    }
    emit_library_changed(&app);
    Ok(())
}

#[tauri::command]
fn series_cover_exists(file_path: Option<String>) -> bool {
    file_path.is_some_and(|p| !p.is_empty() && Path::new(&p).exists())
}

// ==================== CHAPTERS & READER ====================

#[tauri::command]
fn chapters_by_series(state: State<'_, AppState>, series_id: i64) -> Vec<Chapter> {
    state.db.get_chapters_by_series(series_id)
}

#[tauri::command]
fn chapters_split_pdf(state: State<'_, AppState>, parent_chapter_id: i64, splits: Vec<SplitInput>) -> Vec<Chapter> {
    state.db.replace_chapter_with_splits(parent_chapter_id, &splits)
}

#[tauri::command]
fn chapters_split_generic(state: State<'_, AppState>, parent_chapter_id: i64, splits: Vec<SplitInput>) -> Vec<Chapter> {
    state.db.replace_chapter_with_splits(parent_chapter_id, &splits)
}

#[tauri::command]
async fn chapters_get_compound_parts(state: State<'_, AppState>, title_or_path: String) -> CmdResult<Option<Vec<CompoundGalleryPart>>> {
    Ok(fetch_compound_gallery_parts(&state.http, &title_or_path).await)
}

#[tauri::command]
fn chapters_update_page_count(state: State<'_, AppState>, chapter_id: i64, page_count: i64) {
    state.db.update_chapter_page_count(chapter_id, page_count);
}

#[tauri::command]
async fn chapters_update_cover_from_data_url(state: State<'_, AppState>, chapter_id: i64, data_url: String) -> CmdResult<Option<String>> {
    let Some(chapter) = state.db.get_chapter_by_id(chapter_id) else {
        return Ok(None);
    };
    let cache = state.cache.clone();
    let saved = blocking(move || cache.save_cover_from_data_url(&format!("chapter:{}", chapter.path), &data_url)).await?;
    if let Some(path) = &saved {
        state.db.update_chapter_cover(chapter_id, Some(path));
    }
    Ok(saved)
}

#[tauri::command]
fn chapters_mark_read(app: AppHandle, state: State<'_, AppState>, chapter_id: i64, is_completed: bool) {
    state.db.mark_chapter_read(chapter_id, is_completed);
    emit_library_changed(&app);
}

/// Everything the reader needs for one chapter. Page URLs index into the chapter's own page range.
fn build_reader_payload(db: &AkashaDb, chapter_id: i64) -> Option<ReaderStatePayload> {
    let mut chapter = db.get_chapter_by_id(chapter_id)?;
    let series = db.get_series_by_id(chapter.series_id)?;
    let chapters = db.get_chapters_by_series(series.id);
    let bookmarks = db.get_bookmarks(Some(series.id));

    let pages: Vec<ChapterPageEntry> = if chapter.format == "gdrive" {
        let gpages = gdrive::parse_gdrive_pages_json(&chapter.sub_key);
        if gpages.len() as i64 != chapter.page_count {
            db.update_chapter_page_count(chapter.id, gpages.len() as i64);
            chapter.page_count = gpages.len() as i64;
        }
        gpages
            .iter()
            .enumerate()
            .map(|(idx, p)| ChapterPageEntry {
                index: idx,
                name: p.name.clone(),
                url: akasha_url(&format!("page/{}/{}", chapter.id, idx)),
                is_pdf: false,
            })
            .collect()
    } else if chapter.format == "pdf" {
        let start = chapter.page_start.unwrap_or(0);
        let count = match (chapter.page_start, chapter.page_end) {
            (Some(s), Some(e)) => (e - s).max(0),
            _ => chapter.page_count.max(0),
        };
        (0..count)
            .map(|idx| ChapterPageEntry {
                index: idx as usize,
                name: format!("Page {}", idx + 1),
                url: akasha_url(&format!("pdf/{}#page={}", chapter.id, start + idx + 1)),
                is_pdf: true,
            })
            .collect()
    } else {
        let info = list_chapter_pages(&chapter.format, &chapter.path);
        let names = slice_chapter_pages(&info.pages, chapter.page_start, chapter.page_end);
        if names.len() as i64 != chapter.page_count {
            db.update_chapter_page_count(chapter.id, names.len() as i64);
            chapter.page_count = names.len() as i64;
        }
        names
            .iter()
            .enumerate()
            .map(|(idx, name)| ChapterPageEntry {
                index: idx,
                name: name.clone(),
                url: akasha_url(&format!("page/{}/{}", chapter.id, idx)),
                is_pdf: false,
            })
            .collect()
    };

    Some(ReaderStatePayload { series, chapter, chapters, pages, bookmarks })
}

#[tauri::command]
async fn reader_open_chapter(state: State<'_, AppState>, chapter_id: i64) -> CmdResult<Option<ReaderStatePayload>> {
    let db = Arc::clone(&state.db);
    blocking(move || build_reader_payload(&db, chapter_id)).await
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
async fn bookmarks_add(app: AppHandle, state: State<'_, AppState>, input: AddBookmarkInput) -> CmdResult<Bookmark> {
    let key = format!("bm:{}:{}", input.chapter_id, input.page_index);
    let cache = state.cache.clone();
    let chapter = state.db.get_chapter_by_id(input.chapter_id);
    let (data_url, page_index) = (input.thumb_data_url.clone(), input.page_index.max(0) as usize);
    // The reader sends a rendered thumbnail for PDFs; for image chapters we make one from the page.
    let thumb_path = blocking(move || match data_url {
        Some(url) => cache.save_bookmark_thumb_from_data_url(&key, &url),
        None => {
            let (_, bytes) = read_chapter_page_at(&chapter?, page_index)?;
            cache.save_bookmark_thumb(&key, &bytes)
        }
    })
    .await?;
    let bookmark = state.db.add_bookmark(&input, thumb_path)?;
    emit_library_changed(&app);
    Ok(bookmark)
}

#[tauri::command]
fn bookmarks_update_note(state: State<'_, AppState>, id: i64, note: String) {
    state.db.update_bookmark_note(id, &note);
}

#[tauri::command]
fn bookmarks_remove(app: AppHandle, state: State<'_, AppState>, id: i64) {
    state.db.remove_bookmark(id);
    emit_library_changed(&app);
}

#[tauri::command]
fn collections_list(state: State<'_, AppState>) -> Vec<Collection> {
    state.db.get_collections()
}

#[tauri::command]
fn collections_create(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    description: Option<String>,
    accent_color: Option<String>,
) -> CmdResult<Collection> {
    let created = state.db.create_collection(
        &name,
        description.as_deref().unwrap_or(""),
        accent_color.as_deref().unwrap_or(DEFAULT_ACCENT),
    )?;
    emit_library_changed(&app);
    Ok(created)
}

#[tauri::command]
fn collections_update(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i64,
    name: String,
    description: Option<String>,
    accent_color: Option<String>,
) -> Option<Collection> {
    let updated = state.db.update_collection(
        id,
        &name,
        description.as_deref().unwrap_or(""),
        accent_color.as_deref().unwrap_or(DEFAULT_ACCENT),
    );
    emit_library_changed(&app);
    updated
}

#[tauri::command]
fn collections_delete(app: AppHandle, state: State<'_, AppState>, id: i64) {
    state.db.delete_collection(id);
    emit_library_changed(&app);
}

#[tauri::command]
fn collections_set_series(app: AppHandle, state: State<'_, AppState>, series_id: i64, collection_ids: Vec<i64>) {
    state.db.set_series_collections(series_id, &collection_ids);
    emit_library_changed(&app);
}

#[tauri::command]
fn collections_toggle_series(app: AppHandle, state: State<'_, AppState>, collection_id: i64, series_id: i64) -> bool {
    let added = state.db.toggle_series_in_collection(collection_id, series_id);
    emit_library_changed(&app);
    added
}

// ==================== MAINTENANCE & STATS ====================

#[tauri::command]
async fn stats_get(state: State<'_, AppState>) -> CmdResult<LibraryStats> {
    let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
    blocking(move || db.get_stats(cache.size_bytes())).await
}

#[tauri::command]
async fn cache_clear(state: State<'_, AppState>) -> CmdResult<()> {
    let cache = state.cache.clone();
    blocking(move || cache.clear_all()).await
}

#[tauri::command]
async fn cache_get_breakdown(state: State<'_, AppState>) -> CmdResult<CacheBreakdown> {
    let cache = state.cache.clone();
    blocking(move || cache.breakdown()).await
}

#[tauri::command]
async fn cache_clear_scope(state: State<'_, AppState>, scope: String) -> CmdResult<CacheBreakdown> {
    let cache = state.cache.clone();
    blocking(move || {
        cache.clear_scope(&scope);
        cache.breakdown()
    })
    .await
}

#[tauri::command]
async fn cache_rebuild_covers(app: AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
    let progress = scan_progress_emitter(&app);
    blocking(move || {
        cache.clear_covers();
        scan_all(&db, &cache, true, &progress)
    })
    .await?;
    emit_library_changed(&app);
    Ok(())
}

// ==================== ONLINE (AniList discovery + MangaDex reading) ====================

#[tauri::command]
fn online_get_genres() -> Vec<&'static str> {
    ANILIST_GENRES.to_vec()
}

#[tauri::command]
async fn online_browse(state: State<'_, AppState>, params: OnlineBrowseParams) -> CmdResult<OnlineBrowseResult> {
    Ok(browse_online(&state.http, &params).await)
}

#[tauri::command]
async fn online_detail(state: State<'_, AppState>, item: OnlineMangaItem, include_nsfw: Option<bool>) -> CmdResult<OnlineMangaDetail> {
    Ok(fetch_online_manga_detail(&state.http, item, include_nsfw.unwrap_or(false)).await)
}

#[tauri::command]
async fn online_open_chapter(
    state: State<'_, AppState>,
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: Vec<OnlineChapter>,
) -> CmdResult<Option<OnlineReaderPayload>> {
    Ok(open_online_chapter_payload(&state.http, manga, chapter, chapters).await)
}

#[tauri::command]
async fn online_download_chapter(app: AppHandle, state: State<'_, AppState>, manga: OnlineMangaItem, chapter: OnlineChapter) -> CmdResult<Value> {
    let root = downloads_root(&app, &state);
    let chapter_id = chapter.id.clone();
    let app_for_progress = app.clone();
    let downloaded = download_online_chapter_to_cbz(&state.http, &root, &manga, &chapter, move |current, total| {
        let _ = app_for_progress.emit(
            "online:downloadProgress",
            json!({ "chapterId": chapter_id, "current": current, "total": total }),
        );
    })
    .await?;

    // Register the downloads folder as a library and index it quietly (no scan pill in the title bar).
    let root_str = root.to_string_lossy().to_string();
    let lib = match state.db.get_libraries().into_iter().find(|l| same_path(&l.path, &root_str)) {
        Some(existing) => existing,
        None => state.db.add_library(&root_str, Some("Downloads"), false)?,
    };
    let (db, cache) = (Arc::clone(&state.db), state.cache.clone());
    let _ = blocking(move || scan_library(&db, &cache, &lib, false, false, &silent_progress)).await?;

    let series_dir = downloaded.series_dir.to_string_lossy().to_string();
    if let Some(saved) = state.db.get_series_by_path(&series_dir) {
        state.db.set_series_metadata_fetched(saved.id, true);
        state.db.set_series_chapters_checked(saved.id, true);
        state.db.set_series_nsfw(saved.id, manga.is_nsfw, true);
    }
    setup_folder_watchers(&app, &state);

    Ok(json!({
        "filePath": downloaded.file_path.to_string_lossy(),
        "seriesDir": series_dir,
        "pageCount": downloaded.page_count,
    }))
}

#[tauri::command]
fn online_check_downloaded(app: AppHandle, state: State<'_, AppState>, manga_title: String, chapters: Vec<ChapterRef>) -> Vec<String> {
    get_downloaded_online_chapter_ids(&downloads_root(&app, &state), &manga_title, &chapters)
}

#[tauri::command]
fn online_open_downloads_folder(app: AppHandle, state: State<'_, AppState>) {
    let root = downloads_root(&app, &state);
    let _ = std::fs::create_dir_all(&root);
    open_in_shell(&root.to_string_lossy());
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
async fn online_favs_import(state: State<'_, AppState>, file_path: Option<String>) -> CmdResult<OnlineFollowImportResult> {
    let picked = match file_path.filter(|p| !p.trim().is_empty()) {
        Some(p) => Some(PathBuf::from(p)),
        None => {
            #[cfg(not(target_os = "android"))]
            {
                blocking(|| {
                    rfd::FileDialog::new()
                        .set_title("Import Online Follow List (CSV or MAL XML)")
                        .add_filter("Follow Lists (CSV, XML)", &["csv", "xml", "txt"])
                        .pick_file()
                })
                .await
                .ok()
                .flatten()
            }
            #[cfg(target_os = "android")]
            {
                None
            }
        }
    };
    let Some(path) = picked else {
        return Ok(OnlineFollowImportResult { cancelled: true, ..Default::default() });
    };
    let raw = tokio::fs::read_to_string(&path)
        .await
        .map_err(|e| format!("Failed to read file: {e}"))?;
    let is_xml = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("xml"))
        || raw.trim_start().starts_with('<');
    Ok(import_follow_list_content(&state.http, &state.db, &raw, is_xml).await)
}

#[tauri::command]
async fn online_favs_export(state: State<'_, AppState>, format: String) -> CmdResult<Option<OnlineFollowExportResult>> {
    let favorites = state.db.get_online_favorites();
    let is_xml = format.eq_ignore_ascii_case("xml");
    let default_name = if is_xml { "akasha-follow-list.xml" } else { "akasha-follow-list.csv" };
    #[cfg(not(target_os = "android"))]
    let picked = blocking(move || {
        let mut dlg = rfd::FileDialog::new()
            .set_title("Export Online Follow List")
            .set_file_name(default_name);
        dlg = if is_xml {
            dlg.add_filter("MyAnimeList XML", &["xml"])
        } else {
            dlg.add_filter("CSV", &["csv"])
        };
        dlg.save_file()
    })
    .await
    .ok()
    .flatten();
    #[cfg(target_os = "android")]
    let picked = Some(state.app_data_dir.join(default_name));
    let Some(path) = picked else {
        return Ok(None);
    };
    let content = if is_xml {
        export_follow_list_mal_xml(&favorites)
    } else {
        export_follow_list_csv(&favorites)
    };
    tokio::fs::write(&path, content.as_bytes())
        .await
        .map_err(|e| format!("Failed to write export file: {e}"))?;
    Ok(Some(OnlineFollowExportResult {
        path: path.to_string_lossy().to_string(),
        count: favorites.len(),
    }))
}

#[tauri::command]
fn online_bookmarks_list(state: State<'_, AppState>) -> Vec<OnlineBookmark> {
    state.db.get_online_bookmarks()
}

#[tauri::command]
fn online_bookmarks_add(state: State<'_, AppState>, input: OnlineBookmarkInput) -> CmdResult<OnlineBookmark> {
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

#[tauri::command]
async fn online_check_sources_health(state: State<'_, AppState>) -> CmdResult<Vec<OnlineSourceHealth>> {
    Ok(check_sources_health(&state.http).await)
}

#[tauri::command]
async fn online_check_follow_updates(
    state: State<'_, AppState>,
    include_nsfw: bool,
) -> CmdResult<Vec<OnlineFollowUpdateItem>> {
    Ok(check_follow_updates(&state.http, &state.db, include_nsfw).await)
}

// ==================== "akasha" PROTOCOL (covers, pages, PDFs, proxied online images) ====================

type ProtocolResponse = Response<Vec<u8>>;

fn respond(status: StatusCode, mime: &str, cache_control: &str, body: Vec<u8>) -> ProtocolResponse {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Accept-Ranges, Content-Range, Content-Length")
        .header(header::CACHE_CONTROL, cache_control)
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn respond_text(status: StatusCode, message: &str) -> ProtocolResponse {
    respond(status, "text/plain", "no-store", message.as_bytes().to_vec())
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| urlencoding::decode(&v.replace('+', " ")).ok().map(|s| s.into_owned())).flatten()
    })
}

/// Parses "bytes=a-b", "bytes=a-" and "bytes=-n" against a file of total bytes.
/// Ok(None): no usable Range header. Err(()): unsatisfiable (HTTP 416).
fn parse_range(range_header: Option<&str>, total: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(spec) = range_header.and_then(|h| h.trim().strip_prefix("bytes=")) else {
        return Ok(None);
    };
    let Some((start_s, end_s)) = spec.split(',').next().unwrap_or("").trim().split_once('-') else {
        return Ok(None);
    };
    let (start_s, end_s) = (start_s.trim(), end_s.trim());
    let (start, end) = match (start_s.is_empty(), end_s.is_empty()) {
        (true, true) => return Ok(None),
        (true, false) => {
            // Suffix range: the last N bytes
            let suffix: u64 = end_s.parse().map_err(|_| ())?;
            (total.saturating_sub(suffix), total.saturating_sub(1))
        }
        (false, true) => (start_s.parse().map_err(|_| ())?, total.saturating_sub(1)),
        (false, false) => (start_s.parse().map_err(|_| ())?, end_s.parse().map_err(|_| ())?),
    };
    if total == 0 || start > end || start >= total {
        return Err(());
    }
    Ok(Some((start, end.min(total - 1))))
}

/// Serves a file with HTTP Range support so pdf.js can read large PDFs in chunks.
fn serve_file_with_range(path: &Path, mime: &str, cache_control: &str, range_header: Option<&str>) -> ProtocolResponse {
    let Ok(mut file) = std::fs::File::open(path) else {
        return respond_text(StatusCode::NOT_FOUND, "File missing");
    };
    let total = file.metadata().map(|m| m.len()).unwrap_or(0);
    let range = match parse_range(range_header, total) {
        Ok(range) => range,
        Err(()) => {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }
    };

    let (start, end) = range.unwrap_or((0, total.saturating_sub(1)));
    let len = if total == 0 { 0 } else { end - start + 1 };
    let mut body = vec![0u8; len as usize];
    if len > 0 && (file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut body).is_err()) {
        return respond_text(StatusCode::INTERNAL_SERVER_ERROR, "Read error");
    }

    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Accept-Ranges, Content-Range, Content-Length")
        .header(header::CONTENT_LENGTH, len.to_string());
    builder = if range.is_some() {
        builder
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
    } else {
        builder.status(StatusCode::OK)
    };
    builder.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

async fn handle_protocol_request(app: AppHandle, request: tauri::http::Request<Vec<u8>>) -> ProtocolResponse {
    if request.method() == tauri::http::Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let state = app.state::<AppState>();
    let uri = request.uri();
    let path = uri.path().trim_start_matches('/').to_string();
    let query = uri.query().unwrap_or("").to_string();
    let range_header = request.headers().get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
    let mut segments = path.split('/').filter(|s| !s.is_empty());

    match segments.next() {
        // /cover?path=<absolute image path>: cached covers and bookmark thumbnails
        Some("cover") => {
            let Some(file_path) = query_param(&query, "path") else {
                return respond_text(StatusCode::BAD_REQUEST, "Missing path");
            };
            if !is_image_name(&file_path) {
                return respond_text(StatusCode::FORBIDDEN, "Not an image");
            }
            let mime = get_mime_type(&file_path);
            match blocking(move || serve_file_with_range(Path::new(&file_path), mime, "public, max-age=86400", range_header.as_deref())).await {
                Ok(resp) => resp,
                Err(_) => respond_text(StatusCode::INTERNAL_SERVER_ERROR, "Read error"),
            }
        }

        // /online-img?url=<https image on an allow-listed host>
        Some("online-img") => {
            let Some(target) = query_param(&query, "url").filter(|u| is_allowed_online_image_url(u)) else {
                return respond_text(StatusCode::FORBIDDEN, "Forbidden image host");
            };
            let candidates = online_image_candidates(&target);
            let mut last_status = StatusCode::BAD_GATEWAY;
            for (idx, candidate) in candidates.iter().enumerate() {
                if !is_allowed_online_image_url(candidate) {
                    continue;
                }
                let referer = online_image_referer(candidate);
                for attempt in 0..=1 {
                    let mut req = state
                        .http
                        .get(candidate)
                        .header(header::USER_AGENT, BROWSER_USER_AGENT)
                        .timeout(Duration::from_secs(15));
                    if let Some(ref_url) = referer {
                        req = req.header(header::REFERER, ref_url);
                    }
                    match req.send().await {
                        Ok(resp) if resp.status().is_success() => {
                            let mime = resp
                                .headers()
                                .get(header::CONTENT_TYPE)
                                .and_then(|v| v.to_str().ok())
                                .unwrap_or("image/jpeg")
                                .to_string();
                            if let Ok(bytes) = resp.bytes().await {
                                return respond(StatusCode::OK, &mime, "public, max-age=86400", bytes.to_vec());
                            }
                            last_status = StatusCode::BAD_GATEWAY;
                        }
                        Ok(resp) => {
                            let code = resp.status().as_u16();
                            last_status = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_GATEWAY);
                            if (code == 429 || code >= 500) && attempt == 0 {
                                tokio::time::sleep(Duration::from_millis(250)).await;
                                continue;
                            }
                            if idx + 1 < candidates.len() {
                                break;
                            }
                        }
                        Err(_) => {
                            last_status = StatusCode::BAD_GATEWAY;
                            if attempt == 0 {
                                tokio::time::sleep(Duration::from_millis(200)).await;
                                continue;
                            }
                        }
                    }
                    break;
                }
            }
            respond_text(last_status, "Upstream error")
        }

        // /page/<chapterId>/<pageIndex>: index is relative to the chapter's own page range
        Some("page") => {
            let ids = (
                segments.next().and_then(|s| s.parse::<i64>().ok()),
                segments.next().and_then(|s| s.parse::<usize>().ok()),
            );
            let (Some(chapter_id), Some(page_index)) = ids else {
                return respond_text(StatusCode::BAD_REQUEST, "Invalid page URL");
            };
            let Some(chapter) = state.db.get_chapter_by_id(chapter_id) else {
                return respond_text(StatusCode::NOT_FOUND, "Chapter not found");
            };
            if chapter.format == "gdrive" {
                match gdrive::read_gdrive_page_cached(&state.http, &state.cache, &chapter, page_index).await {
                    Some((name, bytes)) => respond(StatusCode::OK, get_mime_type(&name), "public, max-age=86400", bytes),
                    None => respond_text(StatusCode::BAD_GATEWAY, "Failed to load Google Drive page"),
                }
            } else {
                match blocking(move || read_chapter_page_at(&chapter, page_index)).await {
                    Ok(Some((name, bytes))) => respond(StatusCode::OK, get_mime_type(&name), "public, max-age=3600", bytes),
                    _ => respond_text(StatusCode::NOT_FOUND, "Page not found"),
                }
            }
        }

        // /pdf/<chapterId>: the PDF file itself, with Range support for pdf.js
        Some("pdf") => {
            let chapter = segments.next().and_then(|s| s.parse::<i64>().ok()).and_then(|id| state.db.get_chapter_by_id(id));
            let Some(chapter) = chapter.filter(|c| c.format == "pdf") else {
                return respond_text(StatusCode::NOT_FOUND, "PDF not found");
            };
            match blocking(move || {
                serve_file_with_range(Path::new(&chapter.path), "application/pdf", "public, max-age=3600", range_header.as_deref())
            })
            .await
            {
                Ok(resp) => resp,
                Err(_) => respond_text(StatusCode::INTERNAL_SERVER_ERROR, "Read error"),
            }
        }

        _ => respond_text(StatusCode::NOT_FOUND, "Unknown akasha route"),
    }
}

fn online_image_referer(url: &str) -> Option<&'static str> {
    let parsed = reqwest::Url::parse(url).ok()?;
    let host = parsed.host_str()?.to_lowercase();
    if host.ends_with("mangadex.org") || host.ends_with("mangadex.network") {
        Some("https://mangadex.org/")
    } else if host.ends_with("nhentai.net") {
        Some("https://nhentai.net/")
    } else if host.ends_with("comick.pictures") {
        Some("https://comick.dev/")
    } else if host.ends_with("anilist.co") {
        Some("https://anilist.co/")
    } else if host.ends_with("mangapill.com") || host.ends_with("readdetectiveconan.com") {
        Some("https://mangapill.com/")
    } else if host.ends_with("weebcentral.com")
        || host.ends_with("compsci88.com")
        || host.ends_with("lastation.us")
        || host.ends_with("planeptune.us")
        || host.ends_with("lowee.us")
        || host.ends_with("leanbox.us")
        || host.ends_with("gamindustri.us")
        || host.ends_with("nep-cdn.com")
    {
        Some("https://weebcentral.com/")
    } else {
        None
    }
}

fn online_image_candidates(url: &str) -> Vec<String> {
    let mut out = vec![url.to_string()];
    if let Ok(parsed) = reqwest::Url::parse(url) {
        if let Some(host) = parsed.host_str().map(str::to_lowercase) {
            if host.ends_with(".nhentai.net") {
                let fallbacks: &[&str] = if host.starts_with('t') {
                    &["t.nhentai.net", "t2.nhentai.net", "t7.nhentai.net", "t3.nhentai.net"]
                } else {
                    &["i.nhentai.net", "i2.nhentai.net", "i7.nhentai.net", "i3.nhentai.net"]
                };
                for alt in fallbacks {
                    if *alt != host {
                        let mut cloned = parsed.clone();
                        if cloned.set_host(Some(alt)).is_ok() {
                            out.push(cloned.to_string());
                        }
                    }
                }
            } else if host.ends_with("compsci88.com") && url.contains("/cover/normal/") && url.ends_with(".webp") {
                let fallback = url.replace("/cover/normal/", "/cover/fallback/").replace(".webp", ".jpg");
                out.push(fallback);
            }
        }
    }
    out
}

// ==================== FIRST RUN ====================

/// v1 (Electron) kept its database and cover cache in %APPDATA%\<app name>. If this install has no
/// database yet, carry that data over so an upgrade keeps the library, progress and settings.
fn import_v1_user_data(app_data_dir: &Path) {
    if app_data_dir.join("akasha.sqlite").exists() {
        return;
    }
    let Some(roaming) = dirs_roaming() else { return };
    // Folder names used by earlier releases, when the product was still called Tankō.
    for name in ["com.tanko.reader", "Tank\u{14d}", "tanko", "Tanko"] {
        let old_dir = roaming.join(name);
        let old_db = old_dir.join("tanko.sqlite");
        if old_dir == app_data_dir || !old_db.is_file() {
            continue;
        }
        if std::fs::create_dir_all(app_data_dir).is_err() || std::fs::copy(&old_db, app_data_dir.join("akasha.sqlite")).is_err() {
            return;
        }
        // Covers / thumbnails are referenced by absolute path inside the old folder and keep working
        // from there; anything missing is simply regenerated by the next scan.
        return;
    }
}

fn dirs_roaming() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        None
    }
}

// ==================== APP ====================

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(30))
        .pool_max_idle_per_host(8)
        .build()
        .expect("Failed to build HTTP client");

    let builder = tauri::Builder::default().plugin(tauri_plugin_process::init());

    #[cfg(not(target_os = "android"))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));

    builder
        .register_asynchronous_uri_scheme_protocol("akasha", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(handle_protocol_request(app, request).await);
            });
        })
        .setup(move |app| {
            let app_data_dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("akasha"));
            import_v1_user_data(&app_data_dir);

            let db = Arc::new(AkashaDb::open(&app_data_dir)?);
            let cache = CacheManager::new(&app_data_dir);
            if !db.get_settings().onboarding_completed {
                db.update_settings(json!({ "onboardingCompleted": true }));
            }

            let theme = db.get_settings().theme;
            if let Some(window) = app.get_webview_window("main") {
                apply_theme_source(&window, &theme);
                apply_window_material(&window, resolve_is_dark(&theme, Some(&window)));
            }

            let state = AppState { db, cache, http, app_data_dir, watchers: Mutex::new(Vec::new()) };
            setup_folder_watchers(app.handle(), &state);
            app.manage(state);
            Ok(())
        })
        .on_window_event(|window, event| {
            // The OS switched between light and dark (or the accent colour changed with it).
            if let tauri::WindowEvent::ThemeChanged(_) = event {
                let webview = window.app_handle().get_webview_window(window.label());
                let _ = window.emit(
                    "system:themeChanged",
                    json!({ "isDark": system_prefers_dark(webview.as_ref()), "accentColor": system_accent_hex() }),
                );
            }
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
            libraries_add_gdrive,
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
            scan_get_reports,
            series_set_chapters_checked,
            series_reset_missing_chapters_checked,
            series_set_cover_from_file,
            series_set_cover_from_chapter_page,
            series_set_cover_from_data_url,
            series_reset_cover,
            series_mark_read,
            series_clear_read_history,
            series_delete_local,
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
            cache_get_breakdown,
            cache_clear_scope,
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
            online_favs_import,
            online_favs_export,
            online_bookmarks_list,
            online_bookmarks_add,
            online_bookmarks_remove,
            online_history_list,
            online_history_save,
            online_history_remove,
            online_check_sources_health,
            online_check_follow_updates
        ])
        .run(tauri::generate_context!())
        .expect("error while running Akasha");
}

#[cfg(test)]
mod protocol_tests {
    use super::*;

    #[test]
    fn range_parsing() {
        assert_eq!(parse_range(None, 100), Ok(None));
        assert_eq!(parse_range(Some("bytes=0-9"), 100), Ok(Some((0, 9))));
        assert_eq!(parse_range(Some("bytes=90-"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=50-500"), 100), Ok(Some((50, 99))));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=9-3"), 100), Err(()));
        assert_eq!(parse_range(Some("items=0-9"), 100), Ok(None));
    }

    #[test]
    fn query_params_are_decoded() {
        assert_eq!(query_param("path=C%3A%5CUsers%5Ca%20b%5Cc.jpg", "path").as_deref(), Some("C:\\Users\\a b\\c.jpg"));
        assert_eq!(query_param("a=1&url=https%3A%2F%2Fx%2Fy%3Fq%3D1%26r%3D2", "url").as_deref(), Some("https://x/y?q=1&r=2"));
        assert_eq!(query_param("a=1", "path"), None);
    }
}
