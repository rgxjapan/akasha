use crate::app_state::{LocalRoute, TankoState};
use crate::models::SeriesMetadataUpdate;
use crate::textures::ImageSource;
use crate::ui_theme::{badge, card_frame, draw_poster, Palette};
use eframe::egui::{self, Color32, RichText, Vec2};
use serde_json::json;
use std::path::PathBuf;

pub fn render_local_view(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    match state.local_route.clone() {
        LocalRoute::Home => render_local_home(state, ui, ctx, pal),
        LocalRoute::Library => render_local_library(state, ui, ctx, pal),
        LocalRoute::Collections => render_local_collections(state, ui, ctx, pal),
        LocalRoute::Favorites => render_local_favorites(state, ui, ctx, pal),
        LocalRoute::Bookmarks => render_local_bookmarks(state, ui, ctx, pal),
        LocalRoute::SeriesDetail(id) => render_series_detail(state, id, ui, ctx, pal),
        LocalRoute::Settings => render_settings(state, ui, pal),
    }
}

fn series_cover_tex(state: &mut TankoState, ctx: &egui::Context, s: &crate::models::Series) -> Option<egui::TextureHandle> {
    let cp = s.cover_path.as_ref()?;
    let key = format!("local-cover:{}", cp);
    state.textures.get_or_load(ctx, &key, ImageSource::File(PathBuf::from(cp)))
}

fn render_series_grid(
    state: &mut TankoState,
    ui: &mut egui::Ui,
    ctx: &egui::Context,
    pal: &Palette,
    list: &[crate::models::Series],
) {
    let card_w = match state.settings.card_size.as_str() {
        "compact" => 145.0,
        "large" => 210.0,
        _ => 172.0,
    };
    let avail = ui.available_width().max(card_w);
    let cols = ((avail + 14.0) / (card_w + 14.0)).floor().max(1.0) as usize;

    let mut open_id: Option<i64> = None;
    let mut toggle_fav_id: Option<i64> = None;

    for row in list.chunks(cols) {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 14.0;
            for s in row {
                let tex = series_cover_tex(state, ctx, s);
                ui.vertical(|ui| {
                    ui.set_width(card_w);
                    let poster_size = Vec2::new(card_w, card_w * 1.42);
                    let resp = draw_poster(ui, tex.as_ref(), &s.title, poster_size, pal);
                    if resp.clicked() {
                        open_id = Some(s.id);
                    }
                    ui.add_space(4.0);
                    ui.label(
                        RichText::new(&s.title)
                            .size(13.0)
                            .strong()
                            .color(pal.text),
                    );
                    ui.horizontal(|ui| {
                        let unread = (s.chapter_count - s.read_chapter_count).max(0);
                        ui.label(
                            RichText::new(format!("{} ch · {} unread", s.chapter_count, unread))
                                .size(11.0)
                                .color(pal.text_muted),
                        );
                        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                            let heart = if s.is_favorite { "♥" } else { "♡" };
                            let h_col = if s.is_favorite { pal.danger } else { pal.text_muted };
                            if ui
                                .add(egui::Button::new(RichText::new(heart).color(h_col)).frame(false))
                                .clicked()
                            {
                                toggle_fav_id = Some(s.id);
                            }
                            if s.is_nsfw {
                                badge(ui, "18+", pal.danger, Color32::WHITE);
                            }
                        });
                    });
                });
            }
        });
        ui.add_space(14.0);
    }

    if let Some(id) = toggle_fav_id {
        state.db.toggle_favorite(id);
        state.refresh_all();
    }
    if let Some(id) = open_id {
        state.open_local_series(id);
    }
}

fn render_local_home(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Home").size(24.0).strong().color(pal.text));
    ui.label(
        RichText::new("Your local manga & comic library")
            .size(13.0)
            .color(pal.text_muted),
    );
    ui.add_space(14.0);

    let visible: Vec<_> = state.visible_local_series().into_iter().cloned().collect();
    if visible.is_empty() {
        card_frame(pal).show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.vertical_centered(|ui| {
                ui.add_space(24.0);
                ui.heading(RichText::new("Welcome to Tankō").size(20.0).strong().color(pal.text));
                ui.add_space(6.0);
                ui.label(
                    RichText::new("Add a local manga/comic folder or load the Demo Showcase to get started.")
                        .color(pal.text_muted),
                );
                ui.add_space(14.0);
                ui.horizontal(|ui| {
                    if ui.button("📁 Add Library Folder").clicked() {
                        state.add_library_folder_dialog();
                    }
                    if state.demo_library_path.is_some() && ui.button("✨ Load Demo Showcase").clicked() {
                        state.add_demo_library();
                    }
                });
                ui.add_space(24.0);
            });
        });
        return;
    }

    // Continue Reading hero
    let mut in_progress: Vec<_> = visible
        .iter()
        .filter(|s| s.last_read_at.is_some() || s.read_pages > 0)
        .cloned()
        .collect();
    in_progress.sort_by(|a, b| b.last_read_at.unwrap_or(0).cmp(&a.last_read_at.unwrap_or(0)));

    if let Some(hero) = in_progress.first().cloned() {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                let tex = series_cover_tex(state, ctx, &hero);
                if draw_poster(ui, tex.as_ref(), &hero.title, Vec2::new(110.0, 156.0), pal).clicked() {
                    state.open_local_series(hero.id);
                }
                ui.add_space(14.0);
                ui.vertical(|ui| {
                    badge(ui, "CONTINUE READING", pal.accent, Color32::WHITE);
                    ui.add_space(4.0);
                    ui.heading(RichText::new(&hero.title).size(20.0).strong().color(pal.text));
                    if !hero.author.is_empty() {
                        ui.label(RichText::new(&hero.author).color(pal.text_muted));
                    }
                    ui.add_space(6.0);
                    let pct = if hero.total_pages > 0 {
                        (hero.read_pages as f32 / hero.total_pages as f32 * 100.0).round()
                    } else {
                        0.0
                    };
                    ui.label(
                        RichText::new(format!(
                            "{}/{} chapters · {:.0}% read",
                            hero.read_chapter_count, hero.chapter_count, pct
                        ))
                        .color(pal.text_muted),
                    );
                    ui.add_space(10.0);
                    ui.horizontal(|ui| {
                        if let Some(cid) = hero.resume_chapter_id {
                            if ui
                                .add(
                                    egui::Button::new(RichText::new("▶ Resume Reading").color(Color32::WHITE))
                                        .fill(pal.accent),
                                )
                                .clicked()
                            {
                                state.open_local_reader(cid, Some(hero.resume_page.max(0) as usize));
                            }
                        }
                        if ui.button("View Series").clicked() {
                            state.open_local_series(hero.id);
                        }
                    });
                });
            });
        });
        ui.add_space(18.0);
    }

    // Stats strip
    ui.horizontal(|ui| {
        for (label, val) in [
            ("Series", visible.len().to_string()),
            ("Chapters", state.stats.total_chapters.to_string()),
            ("In Progress", state.stats.in_progress_series.to_string()),
            ("Favorites", state.stats.total_favorites.to_string()),
            ("Bookmarks", state.stats.total_bookmarks.to_string()),
        ] {
            card_frame(pal).show(ui, |ui| {
                ui.vertical(|ui| {
                    ui.label(RichText::new(val).size(18.0).strong().color(pal.accent));
                    ui.label(RichText::new(label).size(11.5).color(pal.text_muted));
                });
            });
        }
    });
    ui.add_space(18.0);

    ui.label(RichText::new("Recently Added").size(16.0).strong().color(pal.text));
    ui.add_space(8.0);
    let mut recent = visible;
    recent.sort_by(|a, b| b.added_at.cmp(&a.added_at));
    recent.truncate(12);
    render_series_grid(state, ui, ctx, pal, &recent);
}

fn render_local_library(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            ui.heading(RichText::new("Library").size(24.0).strong().color(pal.text));
            ui.label(
                RichText::new(format!("{} series indexed", state.visible_local_series().len()))
                    .size(12.5)
                    .color(pal.text_muted),
            );
        });
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if ui.button("🔄 Rescan").clicked() {
                state.trigger_scan_all(false);
            }
            if ui.button("📁 Add Folder").clicked() {
                state.add_library_folder_dialog();
            }
        });
    });
    ui.add_space(10.0);

    // Filter bar
    ui.horizontal(|ui| {
        ui.label("Status:");
        egui::ComboBox::from_id_salt("lib_read_filter")
            .selected_text(&state.lib_read_filter)
            .show_ui(ui, |ui| {
                for opt in ["all", "unread", "reading", "completed"] {
                    ui.selectable_value(&mut state.lib_read_filter, opt.to_string(), opt);
                }
            });
        ui.label("Format:");
        egui::ComboBox::from_id_salt("lib_fmt_filter")
            .selected_text(&state.lib_format_filter)
            .show_ui(ui, |ui| {
                for opt in ["all", "folder", "cbz", "cbr", "cb7", "pdf"] {
                    ui.selectable_value(&mut state.lib_format_filter, opt.to_string(), opt);
                }
            });
        ui.label("Sort:");
        egui::ComboBox::from_id_salt("lib_sort")
            .selected_text(&state.lib_sort)
            .show_ui(ui, |ui| {
                for opt in ["title", "recent", "chapters"] {
                    ui.selectable_value(&mut state.lib_sort, opt.to_string(), opt);
                }
            });
    });
    ui.add_space(12.0);

    let q = state.search_query.trim().to_lowercase();
    let mut filtered: Vec<_> = state
        .visible_local_series()
        .into_iter()
        .filter(|s| {
            if !q.is_empty()
                && !s.title.to_lowercase().contains(&q)
                && !s.author.to_lowercase().contains(&q)
            {
                return false;
            }
            if state.lib_format_filter != "all" && !s.formats.contains(&state.lib_format_filter) {
                return false;
            }
            match state.lib_read_filter.as_str() {
                "unread" => s.read_pages == 0 && s.last_read_at.is_none(),
                "reading" => (s.read_pages > 0 || s.last_read_at.is_some()) && s.read_chapter_count < s.chapter_count,
                "completed" => s.chapter_count > 0 && s.read_chapter_count >= s.chapter_count,
                _ => true,
            }
        })
        .cloned()
        .collect();

    match state.lib_sort.as_str() {
        "recent" => filtered.sort_by(|a, b| b.added_at.cmp(&a.added_at)),
        "chapters" => filtered.sort_by(|a, b| b.chapter_count.cmp(&a.chapter_count)),
        _ => filtered.sort_by(|a, b| a.sort_title.cmp(&b.sort_title)),
    }

    if filtered.is_empty() {
        card_frame(pal).show(ui, |ui| {
            ui.label(RichText::new("No matching series found.").color(pal.text_muted));
        });
    } else {
        render_series_grid(state, ui, ctx, pal, &filtered);
    }
}

fn render_local_collections(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Collections").size(24.0).strong().color(pal.text));
    ui.add_space(8.0);
    ui.horizontal(|ui| {
        ui.text_edit_singleline(&mut state.new_collection_name);
        if ui.button("➕ Create Collection").clicked() && !state.new_collection_name.trim().is_empty() {
            let name = state.new_collection_name.trim().to_string();
            if state.db.create_collection(&name, "", "#3B82F6").is_ok() {
                state.new_collection_name.clear();
                state.refresh_all();
            }
        }
    });
    ui.add_space(12.0);

    let mut delete_id = None;
    ui.horizontal_wrapped(|ui| {
        if ui
            .selectable_label(state.selected_collection_id.is_none(), "All Collections")
            .clicked()
        {
            state.selected_collection_id = None;
        }
        for c in &state.collections {
            let sel = state.selected_collection_id == Some(c.id);
            if ui
                .selectable_label(sel, format!("{} ({})", c.name, c.series_count))
                .clicked()
            {
                state.selected_collection_id = Some(c.id);
            }
            if sel && ui.small_button("🗑").clicked() {
                delete_id = Some(c.id);
            }
        }
    });
    if let Some(id) = delete_id {
        state.db.delete_collection(id);
        state.selected_collection_id = None;
        state.refresh_all();
    }
    ui.add_space(12.0);

    let list: Vec<_> = state
        .visible_local_series()
        .into_iter()
        .filter(|s| match state.selected_collection_id {
            Some(cid) => s.collection_ids.contains(&cid),
            None => !s.collection_ids.is_empty(),
        })
        .cloned()
        .collect();
    if list.is_empty() {
        ui.label(RichText::new("No series in this collection yet. Open a series to add it.").color(pal.text_muted));
    } else {
        render_series_grid(state, ui, ctx, pal, &list);
    }
}

fn render_local_favorites(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Favorites").size(24.0).strong().color(pal.text));
    ui.add_space(10.0);
    let list: Vec<_> = state
        .visible_local_series()
        .into_iter()
        .filter(|s| s.is_favorite)
        .cloned()
        .collect();
    if list.is_empty() {
        ui.label(RichText::new("No local favorites yet. Click ♥ on any series.").color(pal.text_muted));
    } else {
        render_series_grid(state, ui, ctx, pal, &list);
    }
}

fn render_local_bookmarks(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Bookmarks").size(24.0).strong().color(pal.text));
    ui.add_space(10.0);
    let bms = state.bookmarks.clone();
    if bms.is_empty() {
        ui.label(RichText::new("No local bookmarks yet. Press B while reading to save a page.").color(pal.text_muted));
        return;
    }

    let mut remove_id = None;
    let mut open_target: Option<(i64, usize)> = None;

    for bm in &bms {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                let thumb = bm.thumbnail_path.as_ref().or(bm.series_cover_path.as_ref()).and_then(|p| {
                    let key = format!("bm-thumb:{p}");
                    state.textures.get_or_load(ctx, &key, ImageSource::File(PathBuf::from(p)))
                });
                if draw_poster(ui, thumb.as_ref(), &bm.series_title, Vec2::new(64.0, 90.0), pal).clicked() {
                    open_target = Some((bm.chapter_id, bm.page_index.max(0) as usize));
                }
                ui.add_space(10.0);
                ui.vertical(|ui| {
                    ui.label(RichText::new(&bm.series_title).strong().size(15.0).color(pal.text));
                    ui.label(
                        RichText::new(format!("{} · Page {}", bm.chapter_title, bm.page_index + 1))
                            .color(pal.text_muted),
                    );
                    if !bm.note.is_empty() {
                        ui.label(RichText::new(&bm.note).italics().color(pal.text));
                    }
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        if ui.button("▶ Jump to Page").clicked() {
                            open_target = Some((bm.chapter_id, bm.page_index.max(0) as usize));
                        }
                        if ui.button("🗑 Remove").clicked() {
                            remove_id = Some(bm.id);
                        }
                    });
                });
            });
        });
        ui.add_space(8.0);
    }

    if let Some(id) = remove_id {
        state.db.remove_bookmark(id);
        state.refresh_all();
    }
    if let Some((cid, page)) = open_target {
        state.open_local_reader(cid, Some(page));
    }
}

fn render_series_detail(state: &mut TankoState, series_id: i64, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    let Some(series) = state.all_series.iter().find(|s| s.id == series_id).cloned() else {
        state.local_route = LocalRoute::Library;
        return;
    };

    if ui.button("← Back to Library").clicked() {
        state.local_route = LocalRoute::Library;
        return;
    }
    ui.add_space(10.0);

    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            let tex = series_cover_tex(state, ctx, &series);
            draw_poster(ui, tex.as_ref(), &series.title, Vec2::new(165.0, 236.0), pal);
            ui.add_space(16.0);
            ui.vertical(|ui| {
                ui.heading(RichText::new(&series.title).size(22.0).strong().color(pal.text));
                if !series.author.is_empty() || !series.artist.is_empty() {
                    ui.label(
                        RichText::new(format!(
                            "{}{}",
                            series.author,
                            if !series.artist.is_empty() && series.artist != series.author {
                                format!(" · Art: {}", series.artist)
                            } else {
                                String::new()
                            }
                        ))
                        .color(pal.text_muted),
                    );
                }
                ui.add_space(6.0);
                if !series.synopsis.is_empty() {
                    ui.label(RichText::new(&series.synopsis).size(12.5).color(pal.text));
                    ui.add_space(8.0);
                }
                ui.horizontal_wrapped(|ui| {
                    for g in &series.genres {
                        badge(ui, g, pal.card_hover, pal.text_muted);
                    }
                    if series.is_nsfw {
                        badge(ui, "18+ NSFW", pal.danger, Color32::WHITE);
                    }
                });
                ui.add_space(10.0);
                ui.horizontal_wrapped(|ui| {
                    if let Some(cid) = series.resume_chapter_id {
                        if ui
                            .add(
                                egui::Button::new(RichText::new("▶ Start / Continue Reading").color(Color32::WHITE))
                                    .fill(pal.accent),
                            )
                            .clicked()
                        {
                            state.open_local_reader(cid, Some(series.resume_page.max(0) as usize));
                        }
                    }
                    if ui
                        .button(if series.is_favorite { "♥ Favorited" } else { "♡ Favorite" })
                        .clicked()
                    {
                        state.db.toggle_favorite(series.id);
                        state.refresh_all();
                    }
                    if ui
                        .button(if series.is_nsfw { "🔞 Unmark NSFW" } else { "🔞 Mark NSFW" })
                        .clicked()
                    {
                        state.db.toggle_nsfw(series.id);
                        state.refresh_all();
                    }
                    if ui.button("🌐 Fetch Online Info").clicked() {
                        state.fetch_series_metadata_async(series.id);
                    }
                    if ui.button("✏ Edit Info").clicked() {
                        state.edit_title = series.title.clone();
                        state.edit_author = series.author.clone();
                        state.edit_artist = series.artist.clone();
                        state.edit_synopsis = series.synopsis.clone();
                        state.edit_genres = series.genres.join(", ");
                        state.editing_metadata = Some(series.clone());
                    }
                });
                if !state.collections.is_empty() {
                    ui.add_space(8.0);
                    ui.horizontal_wrapped(|ui| {
                        ui.label(RichText::new("Collections:").size(12.0).color(pal.text_muted));
                        let cols = state.collections.clone();
                        for c in cols {
                            let active = series.collection_ids.contains(&c.id);
                            if ui.selectable_label(active, &c.name).clicked() {
                                state.db.toggle_series_in_collection(c.id, series.id);
                                state.refresh_all();
                            }
                        }
                    });
                }
            });
        });
    });

    // Metadata Editor Modal
    if state.editing_metadata.is_some() {
        egui::Window::new("Edit Series Metadata")
            .collapsible(false)
            .resizable(true)
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label("Title:");
                    ui.text_edit_singleline(&mut state.edit_title);
                });
                ui.horizontal(|ui| {
                    ui.label("Author:");
                    ui.text_edit_singleline(&mut state.edit_author);
                });
                ui.horizontal(|ui| {
                    ui.label("Artist:");
                    ui.text_edit_singleline(&mut state.edit_artist);
                });
                ui.horizontal(|ui| {
                    ui.label("Genres:");
                    ui.text_edit_singleline(&mut state.edit_genres);
                });
                ui.label("Synopsis:");
                ui.text_edit_multiline(&mut state.edit_synopsis);
                ui.horizontal(|ui| {
                    if ui.button("Save").clicked() {
                        let genres: Vec<String> = state
                            .edit_genres
                            .split(',')
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect();
                        let patch = SeriesMetadataUpdate {
                            title: Some(state.edit_title.clone()),
                            author: Some(state.edit_author.clone()),
                            artist: Some(state.edit_artist.clone()),
                            synopsis: Some(state.edit_synopsis.clone()),
                            genres: Some(genres),
                            ..Default::default()
                        };
                        state.db.update_series_metadata(series.id, &patch);
                        state.editing_metadata = None;
                        state.refresh_all();
                    }
                    if ui.button("Cancel").clicked() {
                        state.editing_metadata = None;
                    }
                });
            });
    }

    ui.add_space(14.0);
    ui.label(
        RichText::new(format!("Chapters ({})", state.detail_chapters.len()))
            .size(16.0)
            .strong()
            .color(pal.text),
    );
    ui.add_space(6.0);

    let chapters = state.detail_chapters.clone();
    for ch in &chapters {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(RichText::new(&ch.title).strong().color(pal.text));
                    ui.label(
                        RichText::new(format!(
                            "{} · {} pages{}",
                            ch.format.to_uppercase(),
                            ch.page_count,
                            if ch.is_completed {
                                " · Completed"
                            } else if ch.current_page > 0 {
                                " · In Progress"
                            } else {
                                ""
                            }
                        ))
                        .size(11.5)
                        .color(pal.text_muted),
                    );
                });
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if ui.button("▶ Read").clicked() {
                        state.open_local_reader(ch.id, None);
                    }
                    if ui
                        .button(if ch.is_completed { "Mark Unread" } else { "Mark Read" })
                        .clicked()
                    {
                        state.db.mark_chapter_read(ch.id, !ch.is_completed);
                        state.refresh_all();
                    }
                });
            });
        });
        ui.add_space(6.0);
    }
}

pub fn render_settings(state: &mut TankoState, ui: &mut egui::Ui, pal: &Palette) {
    ui.heading(RichText::new("Settings").size(24.0).strong().color(pal.text));
    ui.add_space(12.0);

    // Appearance
    ui.label(RichText::new("Appearance").size(15.0).strong().color(pal.text));
    ui.add_space(6.0);
    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label("Theme:");
            for t in ["dark", "light"] {
                if ui.selectable_label(state.settings.theme == t, t.to_uppercase()).clicked() {
                    state.update_settings(json!({ "theme": t }));
                }
            }
        });
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            ui.label("Accent Color:");
            for hex in ["#3B82F6", "#6366F1", "#8B5CF6", "#EC4899", "#F43F5E", "#10B981"] {
                let c = crate::ui_theme::hex_to_color(hex);
                let btn = egui::Button::new("  ").fill(c);
                if ui.add(btn).clicked() {
                    state.update_settings(json!({ "accentColor": hex, "useSystemAccent": false }));
                }
            }
        });
    });

    ui.add_space(14.0);
    ui.label(RichText::new("Library Folders").size(15.0).strong().color(pal.text));
    ui.add_space(6.0);
    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            if ui.button("📁 Add Folder").clicked() {
                state.add_library_folder_dialog();
            }
            if ui.button("🔄 Rescan All").clicked() {
                state.trigger_scan_all(false);
            }
            let has_demo = state.libraries.iter().any(|l| l.is_demo);
            if !has_demo && state.demo_library_path.is_some() && ui.button("✨ Add Demo Showcase").clicked() {
                state.add_demo_library();
            }
            if has_demo && ui.button("Remove Demo").clicked() {
                state.db.remove_demo_library();
                state.refresh_all();
            }
        });
        ui.add_space(8.0);
        let libs = state.libraries.clone();
        for lib in libs {
            ui.horizontal(|ui| {
                ui.label(RichText::new(&lib.name).strong().color(pal.text));
                ui.label(RichText::new(format!("({})", lib.path)).size(11.5).color(pal.text_muted));
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if ui.button("Remove").clicked() {
                        state.db.remove_library(lib.id);
                        state.setup_watchers();
                        state.refresh_all();
                    }
                });
            });
        }
    });

    ui.add_space(14.0);
    ui.label(RichText::new("Content & NSFW Controls").size(15.0).strong().color(pal.text));
    ui.add_space(6.0);
    card_frame(pal).show(ui, |ui| {
        let mut show_local = state.settings.show_nsfw;
        if ui.checkbox(&mut show_local, "Show Local 18+ NSFW series").changed() {
            state.update_settings(json!({ "showNsfw": show_local }));
        }
        let mut show_online = state.settings.show_online_nsfw;
        if ui.checkbox(&mut show_online, "Show Online 18+ NSFW results").changed() {
            state.update_settings(json!({ "showOnlineNsfw": show_online }));
            state.online_home_loaded_at = None;
        }
    });

    ui.add_space(14.0);
    ui.label(RichText::new("Storage & Cache").size(15.0).strong().color(pal.text));
    ui.add_space(6.0);
    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(format!(
                "SQLite DB: {:.1} KB · Cache: {:.1} MB",
                state.stats.db_size_bytes as f64 / 1024.0,
                state.stats.cache_size_bytes as f64 / (1024.0 * 1024.0)
            ));
            if ui.button("Rebuild Covers").clicked() {
                state.trigger_scan_all(true);
            }
            if ui.button("Clear Cache").clicked() {
                state.cache.clear_all();
                state.textures.clear();
                state.refresh_all();
                state.show_toast("Cache cleared", false);
            }
        });
    });

    ui.add_space(14.0);
    ui.label(RichText::new("About Tankō").size(15.0).strong().color(pal.text));
    ui.add_space(6.0);
    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            if let Some(ref tex) = state.app_icon_tex {
                ui.image((tex.id(), Vec2::new(52.0, 52.0)));
            }
            ui.add_space(10.0);
            ui.vertical(|ui| {
                ui.label(RichText::new("Tankō v2.0.0 (Native Rust)").size(16.0).strong().color(pal.text));
                ui.label(
                    RichText::new("100% Native Windows Manga & Comic Reader · Zero Browser/WebView · IMG, CBZ, CBR, CB7 & PDF + AniList/MangaDex")
                        .size(12.0)
                        .color(pal.text_muted),
                );
                ui.add_space(4.0);
                ui.horizontal(|ui| {
                    ui.label(RichText::new("Created by rgxjapan (kawaiisenpai)").strong().color(pal.accent));
                    ui.label(RichText::new("· MIT License · © 2026 rgxjapan").color(pal.text_muted));
                    if ui.button("🌐 GitHub (@rgxjapan)").clicked() {
                        let _ = std::process::Command::new("cmd")
                            .args(["/C", "start", "", "https://github.com/rgxjapan"])
                            .spawn();
                    }
                });
            });
        });
    });
}
