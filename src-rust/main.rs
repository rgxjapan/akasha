#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod actions;
mod app_state;
mod archive;
mod cache;
mod db;
mod metadata;
mod models;
mod nsfw;
mod online;
mod pdf;
mod scanner;
mod textures;
#[cfg(test)]
mod tests_e2e;
mod ui_local;
mod ui_online;
mod ui_reader;
mod ui_theme;

use crate::app_state::*;
use crate::cache::CacheManager;
use crate::db::TankoDb;
use crate::textures::TextureManager;
use crate::ui_local::render_local_view;
use crate::ui_online::render_online_view;
use crate::ui_reader::render_reader;
use crate::ui_theme::Palette;
use eframe::egui::{self, Color32, ColorImage, RichText, TextureOptions, Vec2};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{mpsc, Arc};
use std::time::Duration;
use tokio::runtime::Runtime;

const ICON_PNG: &[u8] = include_bytes!("../resources/icon.png");

fn find_demo_library_path() -> Option<PathBuf> {
    let mut cands = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cands.push(dir.join("demo-library"));
            cands.push(dir.join("_up_").join("demo-library"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        cands.push(cwd.join("demo-library"));
    }
    cands.into_iter().find(|p| p.exists())
}

fn load_window_icon() -> Option<egui::IconData> {
    let img = image::load_from_memory(ICON_PNG).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    Some(egui::IconData {
        rgba: img.into_raw(),
        width: w,
        height: h,
    })
}

struct TankoApp {
    state: TankoState,
}

impl TankoApp {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        let app_data_dir = dirs::data_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("Tanko");
        let downloads_dir = app_data_dir.join("downloads");
        let _ = std::fs::create_dir_all(&downloads_dir);

        let db = Arc::new(TankoDb::open(&app_data_dir).expect("Failed to open SQLite DB"));
        let cache = CacheManager::new(&app_data_dir);
        let rt = Arc::new(Runtime::new().expect("Failed to create Tokio runtime"));
        let http = reqwest::Client::builder()
            .user_agent("Tanko/2.0.0 (Windows; +https://github.com/rgxjapan/tanko)")
            .timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(8)
            .build()
            .expect("Failed to build HTTP client");

        let textures = TextureManager::new(Arc::clone(&rt), http.clone(), 240);
        let (event_tx, event_rx) = mpsc::channel();
        let settings = db.get_settings();
        let demo_path = find_demo_library_path();

        let app_icon_tex = image::load_from_memory(ICON_PNG).ok().map(|img| {
            let rgba = img.to_rgba8();
            let sz = [rgba.width() as usize, rgba.height() as usize];
            cc.egui_ctx.load_texture(
                "tanko_app_icon",
                ColorImage::from_rgba_unmultiplied(sz, rgba.as_raw()),
                TextureOptions::LINEAR,
            )
        });

        let mut state = TankoState {
            db,
            cache,
            http,
            rt,
            textures,
            downloads_dir,
            demo_library_path: demo_path.clone(),
            watchers: Vec::new(),
            event_tx,
            event_rx,
            settings,
            local_route: LocalRoute::Home,
            online_route: OnlineRoute::Home,
            search_query: String::new(),
            is_scanning: false,
            scan_status_text: String::new(),
            libraries: Vec::new(),
            all_series: Vec::new(),
            bookmarks: Vec::new(),
            collections: Vec::new(),
            stats: crate::models::LibraryStats {
                total_series: 0,
                total_chapters: 0,
                in_progress_series: 0,
                completed_series: 0,
                total_bookmarks: 0,
                total_favorites: 0,
                cache_size_bytes: 0,
                db_size_bytes: 0,
            },
            lib_read_filter: "all".into(),
            lib_format_filter: "all".into(),
            lib_nsfw_filter: "all".into(),
            lib_sort: "title".into(),
            selected_collection_id: None,
            new_collection_name: String::new(),
            detail_chapters: Vec::new(),
            detail_series_id: None,
            editing_metadata: None,
            edit_title: String::new(),
            edit_author: String::new(),
            edit_artist: String::new(),
            edit_synopsis: String::new(),
            edit_genres: String::new(),
            online_favorites: Vec::new(),
            online_bookmarks: Vec::new(),
            online_history: Vec::new(),
            online_home_trending: Vec::new(),
            online_home_popular: Vec::new(),
            online_home_latest: Vec::new(),
            online_home_loaded_at: None,
            online_home_nsfw: false,
            online_home_loading: false,
            browse_source: "anilist".into(),
            browse_sort: "trending".into(),
            browse_genre: "all".into(),
            browse_items: Vec::new(),
            browse_page: 1,
            browse_has_next: false,
            browse_loading: false,
            browse_seq: 0,
            last_browse_query: String::new(),
            online_detail_item: None,
            online_detail: None,
            online_detail_loading: false,
            online_detail_lang: "en".into(),
            online_downloading: HashMap::new(),
            online_downloaded: HashMap::new(),
            reader: None,
            online_reader_loading: false,
            toast: None,
            app_icon_tex,
        };

        state.refresh_all();
        // Auto-load Demo Showcase on first run if no libraries exist
        if state.libraries.is_empty() && !state.settings.onboarding_completed {
            if let Some(dp) = demo_path {
                if state
                    .db
                    .add_library(&dp.to_string_lossy(), Some("Demo Showcase"), true)
                    .is_ok()
                {
                    state.update_settings(json!({ "onboardingCompleted": true }));
                    state.trigger_scan_all(false);
                }
            }
        }
        state.setup_watchers();
        Self { state }
    }
}

impl eframe::App for TankoApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.state.poll_events(ctx);

        let pal = Palette::new(&self.state.settings.theme, &self.state.settings.accent_color);
        pal.apply_to_ctx(ctx);

        if self.state.reader.is_some() {
            render_reader(&mut self.state, ctx, &pal);
            render_toast(&mut self.state, ctx, &pal);
            return;
        }

        let is_online = self.state.settings.app_mode == "online";

        // Top Bar
        egui::TopBottomPanel::top("tanko_topbar")
            .frame(
                egui::Frame::NONE
                    .fill(pal.sidebar_bg)
                    .stroke(egui::Stroke::new(1.0_f32, pal.border))
                    .inner_margin(egui::Margin::symmetric(12, 8)),
            )
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    if let Some(ref tex) = self.state.app_icon_tex {
                        ui.image((tex.id(), Vec2::new(24.0, 24.0)));
                    }
                    ui.label(RichText::new("Tankō").size(16.0).strong().color(pal.text));
                    ui.add_space(12.0);

                    // Search bar
                    let hint = if is_online {
                        "Search online manga, manhwa, webtoons..."
                    } else {
                        "Search local manga, comics, authors..."
                    };
                    let resp = ui.add(
                        egui::TextEdit::singleline(&mut self.state.search_query)
                            .desired_width(300.0)
                            .hint_text(hint),
                    );
                    if resp.changed() && !self.state.search_query.trim().is_empty() {
                        if is_online {
                            self.state.online_route = OnlineRoute::Browse;
                        } else if matches!(self.state.local_route, LocalRoute::Home | LocalRoute::Settings) {
                            self.state.local_route = LocalRoute::Library;
                        }
                    }

                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        // Theme toggle
                        let theme_btn = if pal.is_dark { "☀ Light" } else { "🌙 Dark" };
                        if ui.button(theme_btn).clicked() {
                            let next = if pal.is_dark { "light" } else { "dark" };
                            self.state.update_settings(json!({ "theme": next }));
                        }

                        // Mode-specific NSFW toggle
                        let nsfw_on = if is_online {
                            self.state.settings.show_online_nsfw
                        } else {
                            self.state.settings.show_nsfw
                        };
                        let nsfw_lbl = if nsfw_on { "👁 18+ Shown" } else { "🙈 18+ Hidden" };
                        if ui.button(nsfw_lbl).clicked() {
                            if is_online {
                                let next = !self.state.settings.show_online_nsfw;
                                self.state.update_settings(json!({ "showOnlineNsfw": next }));
                                self.state.online_home_loaded_at = None;
                            } else {
                                let next = !self.state.settings.show_nsfw;
                                self.state.update_settings(json!({ "showNsfw": next }));
                            }
                        }

                        if !is_online {
                            if ui.button("🔄 Rescan").clicked() {
                                self.state.trigger_scan_all(false);
                            }
                            if ui.button("📁 Add Folder").clicked() {
                                self.state.add_library_folder_dialog();
                            }
                        }

                        // Local / Online Switcher
                        egui::Frame::NONE
                            .fill(pal.card_bg)
                            .corner_radius(egui::CornerRadius::same(8))
                            .inner_margin(2.0)
                            .show(ui, |ui| {
                                ui.horizontal(|ui| {
                                    if ui
                                        .selectable_label(!is_online, "📁 Local")
                                        .clicked()
                                        && is_online
                                    {
                                        self.state.update_settings(json!({ "appMode": "local" }));
                                    }
                                    if ui
                                        .selectable_label(is_online, "🌐 Online")
                                        .clicked()
                                        && !is_online
                                    {
                                        self.state.update_settings(json!({ "appMode": "online" }));
                                    }
                                });
                            });

                        if self.state.is_scanning && !self.state.scan_status_text.is_empty() {
                            ui.label(
                                RichText::new(&self.state.scan_status_text)
                                    .size(11.5)
                                    .color(pal.accent),
                            );
                        }
                        if self.state.online_reader_loading {
                            ui.spinner();
                        }
                    });
                });
            });

        // Left Sidebar
        egui::SidePanel::left("tanko_sidebar")
            .exact_width(196.0)
            .frame(
                egui::Frame::NONE
                    .fill(pal.sidebar_bg)
                    .stroke(egui::Stroke::new(1.0_f32, pal.border))
                    .inner_margin(egui::Margin::same(10)),
            )
            .show(ctx, |ui| {
                ui.label(
                    RichText::new(if is_online { "ONLINE MODE" } else { "LOCAL LIBRARY" })
                        .size(10.5)
                        .strong()
                        .color(pal.text_muted),
                );
                ui.add_space(6.0);

                if is_online {
                    let fav_cnt = self.state.visible_online_favorites().len();
                    let bm_cnt = self.state.visible_online_bookmarks().len();
                    let items = [
                        (OnlineRoute::Home, "🏠  Home".to_string()),
                        (OnlineRoute::Browse, "🧭  Browse".to_string()),
                        (OnlineRoute::Favorites, format!("♥  Favorites ({fav_cnt})")),
                        (OnlineRoute::Bookmarks, format!("🔖  Bookmarks ({bm_cnt})")),
                    ];
                    for (route, label) in items {
                        let active = self.state.online_route == route;
                        if ui.selectable_label(active, RichText::new(label).size(13.5)).clicked() {
                            self.state.online_route = route;
                        }
                    }
                    ui.with_layout(egui::Layout::bottom_up(egui::Align::Min), |ui| {
                        let active = self.state.online_route == OnlineRoute::Settings;
                        if ui
                            .selectable_label(active, RichText::new("⚙  Settings").size(13.5))
                            .clicked()
                        {
                            self.state.online_route = OnlineRoute::Settings;
                        }
                    });
                } else {
                    let vis_cnt = self.state.visible_local_series().len();
                    let fav_cnt = self
                        .state
                        .visible_local_series()
                        .iter()
                        .filter(|s| s.is_favorite)
                        .count();
                    let bm_cnt = self.state.bookmarks.len();
                    let col_cnt = self.state.collections.len();

                    let items = [
                        (LocalRoute::Home, "🏠  Home".to_string()),
                        (LocalRoute::Library, format!("📚  Library ({vis_cnt})")),
                        (LocalRoute::Collections, format!("🗂  Collections ({col_cnt})")),
                        (LocalRoute::Favorites, format!("♥  Favorites ({fav_cnt})")),
                        (LocalRoute::Bookmarks, format!("🔖  Bookmarks ({bm_cnt})")),
                    ];
                    for (route, label) in items {
                        let active = self.state.local_route == route;
                        if ui.selectable_label(active, RichText::new(label).size(13.5)).clicked() {
                            self.state.local_route = route;
                        }
                    }
                    ui.with_layout(egui::Layout::bottom_up(egui::Align::Min), |ui| {
                        let active = self.state.local_route == LocalRoute::Settings;
                        if ui
                            .selectable_label(active, RichText::new("⚙  Settings").size(13.5))
                            .clicked()
                        {
                            self.state.local_route = LocalRoute::Settings;
                        }
                    });
                }
            });

        // Main Content
        egui::CentralPanel::default()
            .frame(egui::Frame::NONE.fill(pal.bg).inner_margin(egui::Margin::same(18)))
            .show(ctx, |ui| {
                egui::ScrollArea::vertical().show(ui, |ui| {
                    if is_online {
                        render_online_view(&mut self.state, ui, ctx, &pal);
                    } else {
                        render_local_view(&mut self.state, ui, ctx, &pal);
                    }
                });
            });

        render_toast(&mut self.state, ctx, &pal);
    }
}

fn render_toast(state: &mut TankoState, ctx: &egui::Context, pal: &Palette) {
    let expired = state
        .toast
        .as_ref()
        .is_some_and(|(_, _, t)| t.elapsed() > Duration::from_secs(4));
    if expired {
        state.toast = None;
    }
    if let Some((ref msg, is_err, _)) = state.toast {
        let bg = if is_err { pal.danger } else { pal.card_bg };
        let fg = if is_err { Color32::WHITE } else { pal.text };
        egui::Area::new(egui::Id::new("tanko_toast"))
            .anchor(egui::Align2::RIGHT_BOTTOM, Vec2::new(-18.0, -18.0))
            .show(ctx, |ui| {
                egui::Frame::NONE
                    .fill(bg)
                    .stroke(egui::Stroke::new(1.0_f32, pal.border))
                    .corner_radius(egui::CornerRadius::same(8))
                    .inner_margin(egui::Margin::symmetric(12, 8))
                    .show(ui, |ui| {
                        ui.label(RichText::new(msg).color(fg).strong());
                    });
            });
    }
}

fn main() -> eframe::Result<()> {
    let mut viewport = egui::ViewportBuilder::default()
        .with_title("Tankō")
        .with_inner_size([1340.0, 860.0])
        .with_min_inner_size([960.0, 640.0]);
    if let Some(icon) = load_window_icon() {
        viewport = viewport.with_icon(Arc::new(icon));
    }
    let options = eframe::NativeOptions {
        viewport,
        ..Default::default()
    };
    eframe::run_native(
        "Tankō",
        options,
        Box::new(|cc| Ok(Box::new(TankoApp::new(cc)))),
    )
}
