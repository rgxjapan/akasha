use crate::cache::CacheManager;
use crate::db::TankoDb;
use crate::models::*;
use crate::textures::TextureManager;
use notify::RecommendedWatcher;
use reqwest::Client;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender};
use std::sync::Arc;
use std::time::Instant;
use tokio::runtime::Runtime;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalRoute {
    Home,
    Library,
    Collections,
    Favorites,
    Bookmarks,
    SeriesDetail(i64),
    Settings,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OnlineRoute {
    Home,
    Browse,
    Favorites,
    Bookmarks,
    SeriesDetail(String),
    Settings,
}

pub enum AppEvent {
    ScanProgress(ScanProgress),
    LibraryChanged,
    OnlineHomeLoaded {
        trending: Vec<OnlineMangaItem>,
        popular: Vec<OnlineMangaItem>,
        latest: Vec<OnlineMangaItem>,
        include_nsfw: bool,
    },
    OnlineBrowseLoaded {
        seq: u64,
        append: bool,
        res: Result<OnlineBrowseResult, String>,
    },
    OnlineDetailLoaded {
        key: String,
        detail: OnlineMangaDetail,
    },
    OnlineReaderLoaded {
        res: Result<OnlineReaderPayload, String>,
        initial_page: usize,
    },
    OnlineDownloadProgress {
        chapter_id: String,
        current: usize,
        total: usize,
    },
    OnlineDownloadDone {
        chapter_id: String,
        res: Result<(String, String, usize), String>,
    },
    MetadataFetched {
        series_id: i64,
        res: MetadataPreviewResult,
    },
    Toast(String, bool), // (message, is_error)
}

pub struct ReaderSession {
    pub is_online: bool,
    // Local
    pub local_series: Option<Series>,
    pub local_chapter: Option<Chapter>,
    pub local_chapters: Vec<Chapter>,
    pub local_bookmarks: Vec<Bookmark>,
    // Online
    pub online_manga: Option<OnlineMangaItem>,
    pub online_chapter: Option<OnlineChapter>,
    pub online_chapters: Vec<OnlineChapter>,
    pub online_pages: Vec<OnlineReaderPage>,
    // Shared viewer state
    pub total_pages: usize,
    pub page_index: usize,
    pub mode: String,      // "single" | "double" | "webtoon"
    pub direction: String, // "rtl" | "ltr"
    pub fit: String,       // "contain" | "width" | "height"
    pub zoom: f32,
    pub pan: eframe::egui::Vec2,
    pub brightness: i64,
    pub contrast: i64,
    pub warmth: i64,
    pub grayscale: bool,
    pub show_chapters_drawer: bool,
    pub show_settings_drawer: bool,
    pub hud_visible: bool,
    pub last_saved_page: Option<usize>,
    pub last_save_instant: Instant,
}

pub struct TankoState {
    pub db: Arc<TankoDb>,
    pub cache: CacheManager,
    pub http: Client,
    pub rt: Arc<Runtime>,
    pub textures: TextureManager,
    pub downloads_dir: PathBuf,
    pub demo_library_path: Option<PathBuf>,
    pub watchers: Vec<RecommendedWatcher>,

    pub event_tx: Sender<AppEvent>,
    pub event_rx: Receiver<AppEvent>,

    pub settings: AppSettings,
    pub local_route: LocalRoute,
    pub online_route: OnlineRoute,
    pub search_query: String,
    pub is_scanning: bool,
    pub scan_status_text: String,

    // Cached local data
    pub libraries: Vec<LibraryFolder>,
    pub all_series: Vec<Series>,
    pub bookmarks: Vec<Bookmark>,
    pub collections: Vec<Collection>,
    pub stats: LibraryStats,

    // Local view filters
    pub lib_read_filter: String,
    pub lib_format_filter: String,
    pub lib_nsfw_filter: String,
    pub lib_sort: String,
    pub selected_collection_id: Option<i64>,
    pub new_collection_name: String,
    pub detail_chapters: Vec<Chapter>,
    pub detail_series_id: Option<i64>,
    pub editing_metadata: Option<Series>,
    pub edit_title: String,
    pub edit_author: String,
    pub edit_artist: String,
    pub edit_synopsis: String,
    pub edit_genres: String,

    // Cached online data
    pub online_favorites: Vec<OnlineFavorite>,
    pub online_bookmarks: Vec<OnlineBookmark>,
    pub online_history: Vec<OnlineHistoryEntry>,
    pub online_home_trending: Vec<OnlineMangaItem>,
    pub online_home_popular: Vec<OnlineMangaItem>,
    pub online_home_latest: Vec<OnlineMangaItem>,
    pub online_home_loaded_at: Option<Instant>,
    pub online_home_nsfw: bool,
    pub online_home_loading: bool,

    // Online browse state
    pub browse_source: String,
    pub browse_sort: String,
    pub browse_genre: String,
    pub browse_items: Vec<OnlineMangaItem>,
    pub browse_page: i64,
    pub browse_has_next: bool,
    pub browse_loading: bool,
    pub browse_seq: u64,
    pub last_browse_query: String,

    // Online detail state
    pub online_detail_item: Option<OnlineMangaItem>,
    pub online_detail: Option<OnlineMangaDetail>,
    pub online_detail_loading: bool,
    pub online_detail_lang: String,
    pub online_downloading: HashMap<String, (usize, usize)>,
    pub online_downloaded: HashMap<String, bool>,

    // Active Reader
    pub reader: Option<ReaderSession>,
    pub online_reader_loading: bool,

    // Toast
    pub toast: Option<(String, bool, Instant)>,
    pub app_icon_tex: Option<eframe::egui::TextureHandle>,
}
