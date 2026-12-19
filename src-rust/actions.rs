use crate::app_state::*;
use crate::archive::list_chapter_pages;
use crate::metadata::fetch_online_metadata;
use crate::models::*;
use crate::online::{
    browse_online, download_online_chapter_to_cbz, fetch_online_manga_detail,
    get_online_chapter_download_path, open_online_chapter_payload,
};
use crate::pdf::pdf_page_count;
use crate::scanner::scan_all_libraries_sync;
use eframe::egui::Vec2;
use notify::{Event, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

impl TankoState {
    pub fn show_toast(&mut self, msg: impl Into<String>, is_error: bool) {
        self.toast = Some((msg.into(), is_error, Instant::now()));
    }

    pub fn refresh_all(&mut self) {
        self.settings = self.db.get_settings();
        self.libraries = self.db.get_libraries();
        self.all_series = self.db.get_all_series();
        self.bookmarks = self.db.get_bookmarks(None);
        self.collections = self.db.get_collections();
        self.stats = self.db.get_stats(self.cache.size_bytes());
        self.online_favorites = self.db.get_online_favorites();
        self.online_bookmarks = self.db.get_online_bookmarks();
        self.online_history = self.db.get_online_history();
        if let Some(sid) = self.detail_series_id {
            self.detail_chapters = self.db.get_chapters_by_series(sid);
        }
    }

    pub fn visible_local_series(&self) -> Vec<&Series> {
        self.all_series
            .iter()
            .filter(|s| self.settings.show_nsfw || !s.is_nsfw)
            .collect()
    }

    pub fn visible_online_favorites(&self) -> Vec<&OnlineFavorite> {
        self.online_favorites
            .iter()
            .filter(|f| self.settings.show_online_nsfw || !f.is_nsfw)
            .collect()
    }

    pub fn visible_online_bookmarks(&self) -> Vec<&OnlineBookmark> {
        self.online_bookmarks
            .iter()
            .filter(|b| self.settings.show_online_nsfw || !b.is_nsfw)
            .collect()
    }

    pub fn visible_online_history(&self) -> Vec<&OnlineHistoryEntry> {
        self.online_history
            .iter()
            .filter(|h| self.settings.show_online_nsfw || !h.is_nsfw)
            .collect()
    }

    pub fn is_online_favorite(&self, key: &str) -> bool {
        self.online_favorites.iter().any(|f| f.item_key == key)
    }

    pub fn toggle_online_favorite(&mut self, item: &OnlineMangaItem) {
        let added = self.db.toggle_online_favorite(item);
        self.online_favorites = self.db.get_online_favorites();
        self.show_toast(
            if added {
                format!("Added \"{}\" to Online Favorites", item.title)
            } else {
                format!("Removed \"{}\" from Online Favorites", item.title)
            },
            false,
        );
    }

    pub fn update_settings(&mut self, patch: serde_json::Value) {
        self.settings = self.db.update_settings(patch);
    }

    pub fn trigger_scan_all(&mut self, force_covers: bool) {
        if self.is_scanning {
            return;
        }
        self.is_scanning = true;
        self.scan_status_text = "Scanning libraries...".to_string();
        let db = Arc::clone(&self.db);
        let cache = self.cache.clone();
        let tx = self.event_tx.clone();
        std::thread::spawn(move || {
            let (ptx, prx) = std::sync::mpsc::channel();
            let tx_fwd = tx.clone();
            std::thread::spawn(move || {
                while let Ok(p) = prx.recv() {
                    let _ = tx_fwd.send(AppEvent::ScanProgress(p));
                }
            });
            scan_all_libraries_sync(Some(&ptx), &db, &cache, force_covers);
            let _ = tx.send(AppEvent::LibraryChanged);
        });
    }

    pub fn add_library_folder_dialog(&mut self) {
        if let Some(folder) = rfd::FileDialog::new().pick_folder() {
            let path_s = folder.to_string_lossy().to_string();
            match self.db.add_library(&path_s, None, false) {
                Ok(lib) => {
                    self.setup_watchers();
                    self.show_toast(format!("Added folder \"{}\"", lib.name), false);
                    self.trigger_scan_all(false);
                }
                Err(e) => self.show_toast(e, true),
            }
        }
    }

    pub fn add_demo_library(&mut self) {
        let Some(demo) = self.demo_library_path.clone() else {
            self.show_toast("Demo library folder not found", true);
            return;
        };
        if self
            .db
            .add_library(&demo.to_string_lossy(), Some("Demo Showcase"), true)
            .is_ok()
        {
            self.show_toast("Added Demo Showcase library", false);
            self.trigger_scan_all(false);
        }
    }

    pub fn open_local_series(&mut self, series_id: i64) {
        self.detail_series_id = Some(series_id);
        self.detail_chapters = self.db.get_chapters_by_series(series_id);
        self.local_route = LocalRoute::SeriesDetail(series_id);
    }

    pub fn open_local_reader(&mut self, chapter_id: i64, initial_page: Option<usize>) {
        let Some(mut ch) = self.db.get_chapter_by_id(chapter_id) else {
            self.show_toast("Chapter not found", true);
            return;
        };
        let Some(series) = self.db.get_series_by_id(ch.series_id) else {
            return;
        };
        let chapters = self.db.get_chapters_by_series(series.id);
        let bookmarks = self.db.get_bookmarks(Some(series.id));

        let total_pages = if ch.format == "pdf" {
            if ch.page_count <= 0 {
                let count = pdf_page_count(Path::new(&ch.path)) as i64;
                if count > 0 {
                    self.db.update_chapter_page_count(ch.id, count);
                    ch.page_count = count;
                }
            }
            ch.page_count.max(0) as usize
        } else {
            let info = list_chapter_pages(&ch.format, &ch.path);
            info.pages.len()
        };

        if total_pages == 0 {
            self.show_toast("No readable pages found in chapter", true);
            return;
        }

        let start_page = initial_page
            .unwrap_or_else(|| ch.current_page.max(0) as usize)
            .min(total_pages.saturating_sub(1));

        let mode = series
            .reading_mode
            .clone()
            .unwrap_or_else(|| self.settings.default_reading_mode.clone());
        let direction = series
            .reading_direction
            .clone()
            .unwrap_or_else(|| self.settings.default_direction.clone());

        self.reader = Some(ReaderSession {
            is_online: false,
            local_series: Some(series),
            local_chapter: Some(ch),
            local_chapters: chapters,
            local_bookmarks: bookmarks,
            online_manga: None,
            online_chapter: None,
            online_chapters: Vec::new(),
            online_pages: Vec::new(),
            total_pages,
            page_index: start_page,
            mode,
            direction,
            fit: self.settings.default_fit_mode.clone(),
            zoom: 1.0,
            pan: Vec2::ZERO,
            brightness: self.settings.brightness,
            contrast: self.settings.contrast,
            warmth: self.settings.warmth,
            grayscale: self.settings.grayscale,
            show_chapters_drawer: false,
            show_settings_drawer: false,
            hud_visible: true,
            last_saved_page: None,
            last_save_instant: Instant::now(),
        });
    }

    pub fn fetch_series_metadata_async(&mut self, series_id: i64) {
        let Some(s) = self.db.get_series_by_id(series_id) else {
            return;
        };
        let http = self.http.clone();
        let tx = self.event_tx.clone();
        let db = Arc::clone(&self.db);
        self.show_toast(format!("Fetching online info for \"{}\"...", s.title), false);
        self.rt.spawn(async move {
            let res = fetch_online_metadata(&http, &s.title, Some(&s.path), s.is_nsfw).await;
            db.mark_series_metadata_fetched(series_id);
            if let Some(ref meta) = res.metadata {
                db.update_series_metadata(series_id, meta);
            }
            let _ = tx.send(AppEvent::MetadataFetched { series_id, res });
        });
    }

    pub fn load_online_home(&mut self, force: bool) {
        let include_nsfw = self.settings.show_online_nsfw;
        let fresh = self
            .online_home_loaded_at
            .is_some_and(|t| t.elapsed() < Duration::from_secs(300))
            && self.online_home_nsfw == include_nsfw
            && !self.online_home_trending.is_empty();
        if !force && fresh {
            return;
        }
        if self.online_home_loading {
            return;
        }
        self.online_home_loading = true;
        let http = self.http.clone();
        let tx = self.event_tx.clone();
        let lang = self.settings.online_language.clone();
        self.rt.spawn(async move {
            let p_tr = OnlineBrowseParams {
                source: "anilist".into(),
                sort: "trending".into(),
                query: None,
                genre: None,
                page: Some(1),
                per_page: Some(12),
                include_nsfw: Some(include_nsfw),
                language: Some(lang.clone()),
            };
            let p_pop = OnlineBrowseParams {
                source: "anilist".into(),
                sort: "popular".into(),
                query: None,
                genre: None,
                page: Some(1),
                per_page: Some(12),
                include_nsfw: Some(include_nsfw),
                language: Some(lang.clone()),
            };
            let p_lat = OnlineBrowseParams {
                source: "mangadex".into(),
                sort: "latest".into(),
                query: None,
                genre: None,
                page: Some(1),
                per_page: Some(12),
                include_nsfw: Some(include_nsfw),
                language: Some(lang),
            };
            let (r_tr, r_pop, r_lat) = tokio::join!(
                browse_online(&http, &p_tr),
                browse_online(&http, &p_pop),
                browse_online(&http, &p_lat)
            );
            let _ = tx.send(AppEvent::OnlineHomeLoaded {
                trending: r_tr.map(|r| r.items).unwrap_or_default(),
                popular: r_pop.map(|r| r.items).unwrap_or_default(),
                latest: r_lat.map(|r| r.items).unwrap_or_default(),
                include_nsfw,
            });
        });
    }

    pub fn fetch_online_browse(&mut self, page: i64, append: bool) {
        self.browse_seq += 1;
        let seq = self.browse_seq;
        self.browse_loading = true;
        let q = self.search_query.trim().to_string();
        self.last_browse_query = q.clone();
        let params = OnlineBrowseParams {
            source: self.browse_source.clone(),
            sort: self.browse_sort.clone(),
            query: if q.is_empty() { None } else { Some(q) },
            genre: if self.browse_genre == "all" {
                None
            } else {
                Some(self.browse_genre.clone())
            },
            page: Some(page),
            per_page: Some(20),
            include_nsfw: Some(self.settings.show_online_nsfw),
            language: Some(self.settings.online_language.clone()),
        };
        let http = self.http.clone();
        let tx = self.event_tx.clone();
        self.rt.spawn(async move {
            let res = browse_online(&http, &params).await;
            let _ = tx.send(AppEvent::OnlineBrowseLoaded { seq, append, res });
        });
    }

    pub fn open_online_series(&mut self, item: OnlineMangaItem) {
        self.online_detail_item = Some(item.clone());
        self.online_detail = None;
        self.online_detail_loading = true;
        self.online_downloaded.clear();
        self.online_detail_lang = if self.settings.online_language == "all" {
            "all".to_string()
        } else {
            "en".to_string()
        };
        self.online_route = OnlineRoute::SeriesDetail(item.key.clone());

        let http = self.http.clone();
        let tx = self.event_tx.clone();
        let include_nsfw = self.settings.show_online_nsfw;
        let key = item.key.clone();
        self.rt.spawn(async move {
            let detail = fetch_online_manga_detail(&http, item, include_nsfw).await;
            let _ = tx.send(AppEvent::OnlineDetailLoaded { key, detail });
        });
    }

    pub fn open_online_reader(
        &mut self,
        manga: OnlineMangaItem,
        chapter: OnlineChapter,
        chapters: Vec<OnlineChapter>,
        initial_page: usize,
    ) {
        self.online_reader_loading = true;
        let http = self.http.clone();
        let tx = self.event_tx.clone();
        self.rt.spawn(async move {
            let res = open_online_chapter_payload(&http, manga, chapter, chapters).await;
            let _ = tx.send(AppEvent::OnlineReaderLoaded { res, initial_page });
        });
    }

    pub fn download_online_chapter(&mut self, manga: OnlineMangaItem, chapter: OnlineChapter) {
        if self.online_downloading.contains_key(&chapter.id) {
            return;
        }
        self.online_downloading
            .insert(chapter.id.clone(), (0, chapter.pages.max(1) as usize));
        let http = self.http.clone();
        let dl_root = self.downloads_dir.clone();
        let tx = self.event_tx.clone();
        let ch_id = chapter.id.clone();

        self.rt.spawn(async move {
            let (ptx, prx) = std::sync::mpsc::channel();
            let tx_p = tx.clone();
            std::thread::spawn(move || {
                while let Ok((cid, cur, tot)) = prx.recv() {
                    let _ = tx_p.send(AppEvent::OnlineDownloadProgress {
                        chapter_id: cid,
                        current: cur,
                        total: tot,
                    });
                }
            });
            let res = download_online_chapter_to_cbz(&http, &dl_root, &manga, &chapter, Some(ptx)).await;
            let _ = tx.send(AppEvent::OnlineDownloadDone {
                chapter_id: ch_id,
                res,
            });
        });
    }

    pub fn check_downloaded_chapters(&mut self, title: &str, chapters: &[OnlineChapter]) {
        self.online_downloaded.clear();
        for ch in chapters {
            let (_, fp) = get_online_chapter_download_path(&self.downloads_dir, title, ch);
            if fp.exists() {
                self.online_downloaded.insert(ch.id.clone(), true);
            }
        }
    }

    pub fn setup_watchers(&mut self) {
        self.watchers.clear();
        if !self.settings.auto_watch_folders {
            return;
        }
        let libs = self.db.get_libraries();
        let last_trig = Arc::new(std::sync::Mutex::new(Instant::now() - Duration::from_secs(10)));
        for lib in libs {
            let p = PathBuf::from(&lib.path);
            if !p.exists() {
                continue;
            }
            let db = Arc::clone(&self.db);
            let cache = self.cache.clone();
            let tx = self.event_tx.clone();
            let trig = Arc::clone(&last_trig);
            if let Ok(mut w) = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    if ev.paths.iter().any(|x| {
                        x.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|s| s.starts_with('.'))
                    }) {
                        return;
                    }
                    if let Ok(mut t) = trig.lock() {
                        if t.elapsed() < Duration::from_secs(3) {
                            return;
                        }
                        *t = Instant::now();
                    }
                    if !crate::scanner::is_scanning() {
                        let db_t = Arc::clone(&db);
                        let cache_t = cache.clone();
                        let tx_t = tx.clone();
                        std::thread::spawn(move || {
                            scan_all_libraries_sync(None, &db_t, &cache_t, false);
                            let _ = tx_t.send(AppEvent::LibraryChanged);
                        });
                    }
                }
            }) {
                if w.watch(&p, RecursiveMode::Recursive).is_ok() {
                    self.watchers.push(w);
                }
            }
        }
    }

    pub fn poll_events(&mut self, ctx: &eframe::egui::Context) {
        self.textures.poll(ctx);
        while let Ok(ev) = self.event_rx.try_recv() {
            match ev {
                AppEvent::ScanProgress(p) => {
                    if let Some(item) = p.item {
                        self.scan_status_text = format!("Scanning {}/{}: {}", p.current, p.total, item);
                    }
                    if p.phase == "done" {
                        self.is_scanning = false;
                        self.scan_status_text.clear();
                    }
                }
                AppEvent::LibraryChanged => {
                    self.is_scanning = false;
                    self.scan_status_text.clear();
                    self.refresh_all();
                }
                AppEvent::OnlineHomeLoaded {
                    trending,
                    popular,
                    latest,
                    include_nsfw,
                } => {
                    self.online_home_loading = false;
                    self.online_home_trending = trending;
                    self.online_home_popular = popular;
                    self.online_home_latest = latest;
                    self.online_home_nsfw = include_nsfw;
                    self.online_home_loaded_at = Some(Instant::now());
                }
                AppEvent::OnlineBrowseLoaded { seq, append, res } => {
                    if seq != self.browse_seq {
                        continue;
                    }
                    self.browse_loading = false;
                    match res {
                        Ok(r) => {
                            if append {
                                self.browse_items.extend(r.items);
                            } else {
                                self.browse_items = r.items;
                            }
                            self.browse_page = r.page;
                            self.browse_has_next = r.has_next_page;
                        }
                        Err(e) => self.show_toast(format!("Online browse failed: {e}"), true),
                    }
                }
                AppEvent::OnlineDetailLoaded { key, detail } => {
                    if self.online_detail_item.as_ref().is_some_and(|i| i.key == key) {
                        self.online_detail_loading = false;
                        if self.settings.online_language != "all"
                            && detail.available_languages.iter().any(|l| l == "en")
                        {
                            self.online_detail_lang = "en".to_string();
                        } else {
                            self.online_detail_lang = "all".to_string();
                        }
                        self.check_downloaded_chapters(&detail.item.title, &detail.chapters);
                        self.online_detail = Some(detail);
                    }
                }
                AppEvent::OnlineReaderLoaded { res, initial_page } => {
                    self.online_reader_loading = false;
                    match res {
                        Ok(payload) => {
                            let total = payload.pages.len();
                            if total == 0 {
                                self.show_toast("Could not load pages for this chapter", true);
                                continue;
                            }
                            let start = initial_page.min(total.saturating_sub(1));
                            let mode = if payload.manga.format_label == "Manhwa"
                                || payload.manga.format_label == "Manhua"
                            {
                                "webtoon".to_string()
                            } else {
                                self.settings.default_reading_mode.clone()
                            };
                            let direction = if payload.manga.format_label == "Manga" {
                                "rtl".to_string()
                            } else {
                                "ltr".to_string()
                            };
                            self.reader = Some(ReaderSession {
                                is_online: true,
                                local_series: None,
                                local_chapter: None,
                                local_chapters: Vec::new(),
                                local_bookmarks: Vec::new(),
                                online_manga: Some(payload.manga),
                                online_chapter: Some(payload.chapter),
                                online_chapters: payload.chapters,
                                online_pages: payload.pages,
                                total_pages: total,
                                page_index: start,
                                mode,
                                direction,
                                fit: self.settings.default_fit_mode.clone(),
                                zoom: 1.0,
                                pan: Vec2::ZERO,
                                brightness: self.settings.brightness,
                                contrast: self.settings.contrast,
                                warmth: self.settings.warmth,
                                grayscale: self.settings.grayscale,
                                show_chapters_drawer: false,
                                show_settings_drawer: false,
                                hud_visible: true,
                                last_saved_page: None,
                                last_save_instant: Instant::now(),
                            });
                        }
                        Err(e) => self.show_toast(format!("Reader load failed: {e}"), true),
                    }
                }
                AppEvent::OnlineDownloadProgress {
                    chapter_id,
                    current,
                    total,
                } => {
                    self.online_downloading.insert(chapter_id, (current, total));
                }
                AppEvent::OnlineDownloadDone { chapter_id, res } => {
                    self.online_downloading.remove(&chapter_id);
                    match res {
                        Ok((_fp, _dir, count)) => {
                            self.online_downloaded.insert(chapter_id, true);
                            self.show_toast(format!("Saved chapter ({count} pages) as .cbz"), false);
                        }
                        Err(e) => self.show_toast(format!("Download failed: {e}"), true),
                    }
                }
                AppEvent::MetadataFetched { series_id, res } => {
                    self.refresh_all();
                    if res.ok {
                        self.show_toast(
                            format!(
                                "Updated metadata from {} ({})",
                                res.source.as_deref().unwrap_or("online"),
                                res.matched_title.as_deref().unwrap_or("")
                            ),
                            false,
                        );
                    } else {
                        self.show_toast(
                            res.message.unwrap_or_else(|| format!("No match for series #{series_id}")),
                            true,
                        );
                    }
                }
                AppEvent::Toast(m, err) => self.show_toast(m, err),
            }
            ctx.request_repaint();
        }
    }
}
