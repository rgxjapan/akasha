use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFolder {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub is_demo: bool,
    pub added_at: i64,
    pub last_scanned_at: Option<i64>,
    pub series_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Series {
    pub id: i64,
    pub library_id: i64,
    pub title: String,
    pub sort_title: String,
    pub path: String,
    pub author: String,
    pub artist: String,
    pub publisher: String,
    pub year: Option<i64>,
    pub status: String,
    pub synopsis: String,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub rating: Option<f64>,
    pub cover_path: Option<String>,
    pub custom_cover: bool,
    pub is_favorite: bool,
    pub is_nsfw: bool,
    pub nsfw_checked: bool,
    pub metadata_fetched: bool,
    pub chapters_checked: bool,
    pub reading_direction: Option<String>,
    pub reading_mode: Option<String>,
    #[serde(default)]
    pub fit_mode: Option<String>,
    #[serde(default)]
    pub metadata_source: Option<String>,
    #[serde(default)]
    pub external_id: Option<String>,
    #[serde(default)]
    pub metadata_manual: bool,
    #[serde(default)]
    pub alt_titles: Vec<String>,
    #[serde(default)]
    pub characters: Vec<String>,
    #[serde(default)]
    pub language: String,
    pub added_at: i64,
    pub updated_at: i64,
    pub last_read_at: Option<i64>,
    // Computed
    pub chapter_count: i64,
    pub read_chapter_count: i64,
    pub total_pages: i64,
    pub read_pages: i64,
    pub formats: Vec<String>,
    pub latest_chapter_id: Option<i64>,
    pub resume_chapter_id: Option<i64>,
    pub resume_page: i64,
    pub collection_ids: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub id: i64,
    pub series_id: i64,
    pub title: String,
    pub number: Option<f64>,
    pub volume: Option<f64>,
    pub path: String,
    pub sub_key: String,
    pub page_start: Option<i64>,
    pub page_end: Option<i64>,
    pub format: String,
    pub page_count: i64,
    pub file_size: i64,
    pub sort_order: i64,
    pub cover_path: Option<String>,
    pub current_page: i64,
    pub scroll_progress: f64,
    pub is_completed: bool,
    pub last_read_at: Option<i64>,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: i64,
    pub series_id: i64,
    pub chapter_id: i64,
    pub page_index: i64,
    pub note: String,
    pub thumbnail_path: Option<String>,
    pub created_at: i64,
    pub series_title: String,
    pub chapter_title: String,
    pub chapter_format: String,
    pub series_cover_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub accent_color: String,
    pub created_at: i64,
    pub series_count: i64,
    pub cover_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChapterPageEntry {
    pub index: usize,
    pub name: String,
    pub url: String,
    pub is_pdf: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderStatePayload {
    pub series: Series,
    pub chapter: Chapter,
    pub chapters: Vec<Chapter>,
    pub pages: Vec<ChapterPageEntry>,
    pub bookmarks: Vec<Bookmark>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub accent_color: String,
    pub use_system_accent: bool,
    pub default_reading_mode: String,
    pub default_direction: String,
    pub default_fit_mode: String,
    pub double_page_offset_cover: bool,
    pub auto_detect_wide_pages: bool,
    pub webtoon_gap: i64,
    pub webtoon_max_width: i64,
    pub preload_count: i64,
    pub auto_watch_folders: bool,
    pub hide_hud_on_open: bool,
    pub show_page_number_overlay: bool,
    pub enable_click_zones: bool,
    pub smooth_scroll_webtoon: bool,
    pub reader_background: String,
    pub brightness: i64,
    pub contrast: i64,
    pub warmth: i64,
    pub grayscale: bool,
    pub library_view_mode: String,
    pub card_size: String,
    pub show_unread_badges: bool,
    pub show_nsfw: bool,
    pub show_online_nsfw: bool,
    /// KeyboardEvent.code of the NSFW panic key ("none" disables it).
    pub panic_hotkey: String,
    /// When true, pressing the panic key again after switching away from an NSFW reader jumps back to it.
    #[serde(default)]
    pub panic_restore_nsfw_reader: bool,
    /// Reader auto-slide / auto-scroll delay in seconds (1-60).
    pub auto_slide_interval_sec: i64,
    pub online_language: String,
    pub app_mode: String,
    pub auto_detect_nsfw: bool,
    pub auto_fetch_metadata: bool,
    pub onboarding_completed: bool,
    #[serde(default)]
    pub gdrive_sync_interval_min: i64,
    #[serde(default)]
    pub check_online_updates_on_startup: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            accent_color: "#3B82F6".to_string(),
            use_system_accent: true,
            default_reading_mode: "single".to_string(),
            default_direction: "rtl".to_string(),
            default_fit_mode: "contain".to_string(),
            double_page_offset_cover: true,
            auto_detect_wide_pages: true,
            webtoon_gap: 8,
            webtoon_max_width: 920,
            preload_count: 3,
            auto_watch_folders: true,
            hide_hud_on_open: false,
            show_page_number_overlay: true,
            enable_click_zones: true,
            smooth_scroll_webtoon: true,
            reader_background: "black".to_string(),
            brightness: 100,
            contrast: 100,
            warmth: 0,
            grayscale: false,
            library_view_mode: "grid".to_string(),
            card_size: "medium".to_string(),
            show_unread_badges: true,
            show_nsfw: true,
            show_online_nsfw: false,
            panic_hotkey: "Backquote".to_string(),
            panic_restore_nsfw_reader: false,
            auto_slide_interval_sec: 5,
            online_language: "prefer_en".to_string(),
            app_mode: "local".to_string(),
            auto_detect_nsfw: true,
            auto_fetch_metadata: true,
            onboarding_completed: false,
            gdrive_sync_interval_min: 0,
            check_online_updates_on_startup: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub phase: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub library_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub library_name: Option<String>,
    pub current: usize,
    pub total: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Distinguishes "field absent" (None) from "field present and null" (Some(None)), which the
/// metadata editor uses to clear year / rating / reading direction / reading mode.
fn double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// A partial series update. Absent fields are left untouched (and omitted when serialized, matching
/// the `undefined` fields of the original TypeScript objects).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SeriesMetadataUpdate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publisher: Option<String>,
    #[serde(deserialize_with = "double_option", skip_serializing_if = "Option::is_none")]
    pub year: Option<Option<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub synopsis: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(deserialize_with = "double_option", skip_serializing_if = "Option::is_none")]
    pub rating: Option<Option<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_favorite: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_nsfw: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nsfw_checked: Option<bool>,
    #[serde(deserialize_with = "double_option", skip_serializing_if = "Option::is_none")]
    pub reading_direction: Option<Option<String>>,
    #[serde(deserialize_with = "double_option", skip_serializing_if = "Option::is_none")]
    pub reading_mode: Option<Option<String>>,
    #[serde(deserialize_with = "double_option", skip_serializing_if = "Option::is_none")]
    pub fit_mode: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata_source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata_manual: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_titles: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub characters: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub total_series: i64,
    pub total_chapters: i64,
    pub in_progress_series: i64,
    pub completed_series: i64,
    pub total_bookmarks: i64,
    pub total_favorites: i64,
    pub cache_size_bytes: u64,
    pub db_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub is_dark: bool,
    pub accent_color: String,
    pub platform: String,
    pub app_version: String,
    pub demo_library_available: bool,
    pub demo_library_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitInput {
    pub sub_key: String,
    pub title: String,
    pub number: Option<f64>,
    pub volume: Option<f64>,
    pub page_start: i64,
    pub page_end: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProgressInput {
    pub chapter_id: i64,
    pub current_page: i64,
    pub scroll_progress: Option<f64>,
    pub is_completed: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddBookmarkInput {
    pub series_id: i64,
    pub chapter_id: i64,
    pub page_index: i64,
    pub note: Option<String>,
    pub thumb_data_url: Option<String>,
}

// ==================== ONLINE ====================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineMangaItem {
    pub key: String,
    pub source: String,
    pub anilist_id: Option<i64>,
    pub mangadex_id: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    pub title: String,
    pub alt_titles: Vec<String>,
    pub cover_url: Option<String>,
    pub banner_url: Option<String>,
    pub synopsis: String,
    pub author: String,
    pub artist: String,
    pub year: Option<i64>,
    pub status: String,
    pub rating: Option<f64>,
    pub popularity: Option<i64>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub is_nsfw: bool,
    pub format_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineChapter {
    pub id: String,
    pub manga_id: String,
    pub title: String,
    pub chapter: Option<String>,
    pub volume: Option<String>,
    pub language: String,
    pub pages: i64,
    pub scanlation_group: String,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineMangaRelation {
    pub relation_label: String,
    pub item: OnlineMangaItem,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineChapterSourceOption {
    pub source: String,
    pub label: String,
    pub chapters: Vec<OnlineChapter>,
    pub available_languages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineMangaDetail {
    pub item: OnlineMangaItem,
    pub mangadex_id: Option<String>,
    #[serde(default)]
    pub source_url: Option<String>,
    pub chapters: Vec<OnlineChapter>,
    pub available_languages: Vec<String>,
    pub recommendations: Vec<OnlineMangaItem>,
    #[serde(default)]
    pub relations: Vec<OnlineMangaRelation>,
    #[serde(default)]
    pub same_creator: Vec<OnlineMangaItem>,
    #[serde(default)]
    pub chapter_sources: Vec<OnlineChapterSourceOption>,
    #[serde(default)]
    pub active_chapter_source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineBrowseParams {
    pub source: String,
    pub sort: String,
    pub query: Option<String>,
    pub genre: Option<String>,
    pub page: Option<i64>,
    pub per_page: Option<i64>,
    pub include_nsfw: Option<bool>,
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineBrowseResult {
    pub items: Vec<OnlineMangaItem>,
    pub page: i64,
    pub has_next_page: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineReaderPage {
    pub index: usize,
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineReaderPayload {
    pub manga: OnlineMangaItem,
    pub chapter: OnlineChapter,
    pub chapters: Vec<OnlineChapter>,
    pub pages: Vec<OnlineReaderPage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineFavorite {
    pub item_key: String,
    pub is_nsfw: bool,
    pub item: OnlineMangaItem,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineBookmark {
    pub id: i64,
    pub item_key: String,
    pub chapter_id: String,
    pub chapter_label: String,
    pub page_index: i64,
    pub is_nsfw: bool,
    pub page_url: Option<String>,
    pub note: String,
    pub manga: OnlineMangaItem,
    pub chapter: OnlineChapter,
    pub chapters: Vec<OnlineChapter>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineHistoryEntry {
    pub item_key: String,
    pub chapter_id: String,
    pub chapter_label: String,
    pub page_index: i64,
    pub total_pages: i64,
    pub is_nsfw: bool,
    pub manga: OnlineMangaItem,
    pub chapter: OnlineChapter,
    pub chapters: Vec<OnlineChapter>,
    pub last_read_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataPreviewResult {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<SeriesMetadataUpdate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub library_id: Option<i64>,
    pub library_name: String,
    pub total_scanned: usize,
    pub identified: usize,
    pub metadata_updated: usize,
    pub new_chapters: usize,
    pub skipped_unchanged: usize,
    pub unidentified: usize,
    pub failed: usize,
    pub duration_ms: u64,
    pub errors: Vec<String>,
    pub finished_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchSeriesMetadataResult {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<SeriesMetadataUpdate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series: Option<Series>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineBookmarkInput {
    pub manga: OnlineMangaItem,
    pub chapter: OnlineChapter,
    pub chapters: Vec<OnlineChapter>,
    pub chapter_label: String,
    pub page_index: i64,
    pub page_url: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineHistoryInput {
    pub manga: OnlineMangaItem,
    pub chapter: OnlineChapter,
    pub chapters: Vec<OnlineChapter>,
    pub chapter_label: String,
    pub page_index: i64,
    pub total_pages: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OnlineFollowImportResult {
    pub cancelled: bool,
    pub total_rows: usize,
    pub imported_count: usize,
    pub duplicate_count: usize,
    pub unmatched_count: usize,
    pub error_count: usize,
    pub imported_titles: Vec<String>,
    pub duplicate_titles: Vec<String>,
    pub unmatched_titles: Vec<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineFollowExportResult {
    pub path: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CacheBreakdown {
    pub covers_bytes: u64,
    pub thumbs_bytes: u64,
    pub gdrive_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineSourceHealth {
    pub id: String,
    pub name: String,
    pub ok: bool,
    pub status_code: Option<u16>,
    pub latency_ms: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineFollowUpdateItem {
    pub item_key: String,
    pub item: OnlineMangaItem,
    pub latest_chapter: Option<String>,
    pub latest_title: String,
    pub chapter_count: usize,
    pub previous_count: usize,
    pub new_chapters: usize,
}
