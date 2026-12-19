use crate::app_state::{OnlineRoute, TankoState};
use crate::models::OnlineMangaItem;
use crate::online::ANILIST_GENRES;
use crate::textures::ImageSource;
use crate::ui_local::render_settings;
use crate::ui_theme::{badge, card_frame, draw_poster, Palette};
use eframe::egui::{self, Color32, RichText, Vec2};

pub fn render_online_view(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    match state.online_route.clone() {
        OnlineRoute::Home => render_online_home(state, ui, ctx, pal),
        OnlineRoute::Browse => render_online_browse(state, ui, ctx, pal),
        OnlineRoute::Favorites => render_online_favorites(state, ui, ctx, pal),
        OnlineRoute::Bookmarks => render_online_bookmarks(state, ui, ctx, pal),
        OnlineRoute::SeriesDetail(_) => render_online_detail(state, ui, ctx, pal),
        OnlineRoute::Settings => render_settings(state, ui, pal),
    }
}

fn online_cover_tex(
    state: &mut TankoState,
    ctx: &egui::Context,
    item: &OnlineMangaItem,
) -> Option<egui::TextureHandle> {
    let url = item.cover_url.as_ref()?;
    let key = format!("online-cover:{}", item.key);
    state.textures.get_or_load(ctx, &key, ImageSource::Url(url.clone()))
}

fn render_online_grid(
    state: &mut TankoState,
    ui: &mut egui::Ui,
    ctx: &egui::Context,
    pal: &Palette,
    items: &[OnlineMangaItem],
) {
    let card_w = match state.settings.card_size.as_str() {
        "compact" => 145.0,
        "large" => 210.0,
        _ => 172.0,
    };
    let avail = ui.available_width().max(card_w);
    let cols = ((avail + 14.0) / (card_w + 14.0)).floor().max(1.0) as usize;

    let mut open_item: Option<OnlineMangaItem> = None;
    let mut toggle_fav: Option<OnlineMangaItem> = None;

    for row in items.chunks(cols) {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 14.0;
            for item in row {
                let tex = online_cover_tex(state, ctx, item);
                let is_fav = state.is_online_favorite(&item.key);
                ui.vertical(|ui| {
                    ui.set_width(card_w);
                    if draw_poster(ui, tex.as_ref(), &item.title, Vec2::new(card_w, card_w * 1.42), pal).clicked() {
                        open_item = Some(item.clone());
                    }
                    ui.add_space(4.0);
                    ui.label(RichText::new(&item.title).size(13.0).strong().color(pal.text));
                    ui.horizontal(|ui| {
                        let sub = if let Some(r) = item.rating {
                            format!("{} · ★ {:.1}", item.format_label, r)
                        } else {
                            item.format_label.clone()
                        };
                        ui.label(RichText::new(sub).size(11.0).color(pal.text_muted));
                        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                            let heart = if is_fav { "♥" } else { "♡" };
                            let h_col = if is_fav { pal.danger } else { pal.text_muted };
                            if ui
                                .add(egui::Button::new(RichText::new(heart).color(h_col)).frame(false))
                                .clicked()
                            {
                                toggle_fav = Some(item.clone());
                            }
                            if item.is_nsfw {
                                badge(ui, "18+", pal.danger, Color32::WHITE);
                            }
                        });
                    });
                });
            }
        });
        ui.add_space(14.0);
    }

    if let Some(it) = toggle_fav {
        state.toggle_online_favorite(&it);
    }
    if let Some(it) = open_item {
        state.open_online_series(it);
    }
}

fn render_online_home(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    state.load_online_home(false);

    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            ui.heading(RichText::new("Online Home").size(24.0).strong().color(pal.text));
            ui.label(
                RichText::new("AniList discovery & MangaDex reading")
                    .size(13.0)
                    .color(pal.text_muted),
            );
        });
        ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
            if ui.button("🔄 Refresh").clicked() {
                state.load_online_home(true);
            }
            if ui.button("🧭 Browse All").clicked() {
                state.online_route = OnlineRoute::Browse;
            }
        });
    });
    ui.add_space(12.0);

    let history: Vec<_> = state.visible_online_history().into_iter().cloned().collect();
    if let Some(hero) = history.first().cloned() {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                let tex = online_cover_tex(state, ctx, &hero.manga);
                if draw_poster(ui, tex.as_ref(), &hero.manga.title, Vec2::new(100.0, 142.0), pal).clicked() {
                    state.open_online_series(hero.manga.clone());
                }
                ui.add_space(14.0);
                ui.vertical(|ui| {
                    badge(ui, "CONTINUE ONLINE", pal.accent, Color32::WHITE);
                    ui.add_space(4.0);
                    ui.heading(RichText::new(&hero.manga.title).size(19.0).strong().color(pal.text));
                    ui.label(
                        RichText::new(format!(
                            "{} · Page {}/{}",
                            hero.chapter_label,
                            hero.page_index + 1,
                            hero.total_pages.max(1)
                        ))
                        .color(pal.text_muted),
                    );
                    ui.add_space(8.0);
                    ui.horizontal(|ui| {
                        if ui
                            .add(
                                egui::Button::new(RichText::new("▶ Resume Reading").color(Color32::WHITE))
                                    .fill(pal.accent),
                            )
                            .clicked()
                        {
                            state.open_online_reader(
                                hero.manga.clone(),
                                hero.chapter.clone(),
                                hero.chapters.clone(),
                                hero.page_index.max(0) as usize,
                            );
                        }
                        if ui.button("Series Details").clicked() {
                            state.open_online_series(hero.manga.clone());
                        }
                    });
                });
            });
        });
        ui.add_space(16.0);
    }

    if state.online_home_loading && state.online_home_trending.is_empty() {
        ui.spinner();
        ui.label(RichText::new("Loading AniList & MangaDex feeds...").color(pal.text_muted));
        return;
    }

    let trending = state.online_home_trending.clone();
    if !trending.is_empty() {
        ui.label(RichText::new("Trending on AniList").size(16.0).strong().color(pal.text));
        ui.add_space(6.0);
        render_online_grid(state, ui, ctx, pal, &trending);
    }

    let popular = state.online_home_popular.clone();
    if !popular.is_empty() {
        ui.label(RichText::new("All-Time Popular").size(16.0).strong().color(pal.text));
        ui.add_space(6.0);
        render_online_grid(state, ui, ctx, pal, &popular);
    }

    let latest = state.online_home_latest.clone();
    if !latest.is_empty() {
        ui.label(RichText::new("Latest on MangaDex").size(16.0).strong().color(pal.text));
        ui.add_space(6.0);
        render_online_grid(state, ui, ctx, pal, &latest);
    }
}

fn render_online_browse(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    if state.browse_items.is_empty() && !state.browse_loading {
        state.fetch_online_browse(1, false);
    }

    ui.heading(RichText::new("Browse Online").size(24.0).strong().color(pal.text));
    ui.add_space(8.0);

    let mut changed = false;
    ui.horizontal_wrapped(|ui| {
        ui.label("Source:");
        for (id, label) in [("anilist", "AniList"), ("mangadex", "MangaDex")] {
            if ui.selectable_label(state.browse_source == id, label).clicked() && state.browse_source != id {
                state.browse_source = id.to_string();
                changed = true;
            }
        }
        ui.add_space(10.0);
        ui.label("Sort:");
        egui::ComboBox::from_id_salt("online_sort")
            .selected_text(&state.browse_sort)
            .show_ui(ui, |ui| {
                for s in ["trending", "popular", "top_rated", "latest"] {
                    if ui.selectable_value(&mut state.browse_sort, s.to_string(), s).changed() {
                        changed = true;
                    }
                }
            });
        if state.browse_source == "anilist" {
            ui.label("Genre:");
            egui::ComboBox::from_id_salt("online_genre")
                .selected_text(&state.browse_genre)
                .show_ui(ui, |ui| {
                    if ui.selectable_value(&mut state.browse_genre, "all".to_string(), "all").changed() {
                        changed = true;
                    }
                    for g in ANILIST_GENRES {
                        if ui.selectable_value(&mut state.browse_genre, g.to_string(), *g).changed() {
                            changed = true;
                        }
                    }
                });
        }
        if ui.button("🔍 Search").clicked() {
            changed = true;
        }
    });

    if changed || state.search_query.trim() != state.last_browse_query {
        state.fetch_online_browse(1, false);
    }
    ui.add_space(12.0);

    if state.browse_loading && state.browse_items.is_empty() {
        ui.spinner();
        ui.label(RichText::new("Loading catalog...").color(pal.text_muted));
        return;
    }

    let items = state.browse_items.clone();
    if items.is_empty() {
        ui.label(RichText::new("No online results found.").color(pal.text_muted));
    } else {
        render_online_grid(state, ui, ctx, pal, &items);
        if state.browse_has_next {
            ui.vertical_centered(|ui| {
                if ui
                    .add_enabled(!state.browse_loading, egui::Button::new("Load More"))
                    .clicked()
                {
                    let next = state.browse_page + 1;
                    state.fetch_online_browse(next, true);
                }
            });
        }
    }
}

fn render_online_favorites(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Online Favorites").size(24.0).strong().color(pal.text));
    ui.add_space(10.0);
    let items: Vec<_> = state
        .visible_online_favorites()
        .into_iter()
        .map(|f| f.item.clone())
        .collect();
    if items.is_empty() {
        ui.label(RichText::new("No online favorites yet. Click ♥ on any online title.").color(pal.text_muted));
    } else {
        render_online_grid(state, ui, ctx, pal, &items);
    }
}

fn render_online_bookmarks(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    ui.heading(RichText::new("Online Bookmarks").size(24.0).strong().color(pal.text));
    ui.add_space(10.0);
    let bms: Vec<_> = state.visible_online_bookmarks().into_iter().cloned().collect();
    if bms.is_empty() {
        ui.label(RichText::new("No online bookmarks yet. Press B while reading online.").color(pal.text_muted));
        return;
    }

    let mut remove_id = None;
    let mut jump_target: Option<(OnlineMangaItem, crate::models::OnlineChapter, Vec<crate::models::OnlineChapter>, usize)> = None;

    for bm in &bms {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                let tex = bm
                    .page_url
                    .as_ref()
                    .or(bm.manga.cover_url.as_ref())
                    .and_then(|u| state.textures.get_or_load(ctx, &format!("obm:{}", bm.id), ImageSource::Url(u.clone())));
                if draw_poster(ui, tex.as_ref(), &bm.manga.title, Vec2::new(64.0, 90.0), pal).clicked() {
                    jump_target = Some((
                        bm.manga.clone(),
                        bm.chapter.clone(),
                        bm.chapters.clone(),
                        bm.page_index.max(0) as usize,
                    ));
                }
                ui.add_space(10.0);
                ui.vertical(|ui| {
                    ui.label(RichText::new(&bm.manga.title).strong().size(15.0).color(pal.text));
                    ui.label(
                        RichText::new(format!("{} · Page {}", bm.chapter_label, bm.page_index + 1))
                            .color(pal.text_muted),
                    );
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        if ui.button("▶ Jump to Page").clicked() {
                            jump_target = Some((
                                bm.manga.clone(),
                                bm.chapter.clone(),
                                bm.chapters.clone(),
                                bm.page_index.max(0) as usize,
                            ));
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
        state.db.remove_online_bookmark(id);
        state.refresh_all();
    }
    if let Some((m, c, cs, p)) = jump_target {
        state.open_online_reader(m, c, cs, p);
    }
}

fn render_online_detail(state: &mut TankoState, ui: &mut egui::Ui, ctx: &egui::Context, pal: &Palette) {
    let Some(item) = state.online_detail_item.clone() else {
        state.online_route = OnlineRoute::Browse;
        return;
    };

    if ui.button("← Back").clicked() {
        state.online_route = OnlineRoute::Browse;
        return;
    }
    ui.add_space(10.0);

    card_frame(pal).show(ui, |ui| {
        ui.horizontal(|ui| {
            let tex = online_cover_tex(state, ctx, &item);
            draw_poster(ui, tex.as_ref(), &item.title, Vec2::new(165.0, 236.0), pal);
            ui.add_space(16.0);
            ui.vertical(|ui| {
                ui.heading(RichText::new(&item.title).size(22.0).strong().color(pal.text));
                if !item.author.is_empty() {
                    ui.label(RichText::new(&item.author).color(pal.text_muted));
                }
                ui.add_space(6.0);
                if !item.synopsis.is_empty() {
                    ui.label(RichText::new(&item.synopsis).size(12.5).color(pal.text));
                    ui.add_space(8.0);
                }
                ui.horizontal_wrapped(|ui| {
                    for g in &item.genres {
                        badge(ui, g, pal.card_hover, pal.text_muted);
                    }
                    if item.is_nsfw {
                        badge(ui, "18+", pal.danger, Color32::WHITE);
                    }
                });
                ui.add_space(10.0);

                let is_fav = state.is_online_favorite(&item.key);
                let filtered_chs: Vec<_> = state
                    .online_detail
                    .as_ref()
                    .map(|d| {
                        d.chapters
                            .iter()
                            .filter(|c| state.online_detail_lang == "all" || c.language == state.online_detail_lang)
                            .cloned()
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();

                ui.horizontal_wrapped(|ui| {
                    if let Some(first) = filtered_chs.first() {
                        if ui
                            .add(
                                egui::Button::new(RichText::new("▶ Start Reading").color(Color32::WHITE))
                                    .fill(pal.accent),
                            )
                            .clicked()
                        {
                            state.open_online_reader(item.clone(), first.clone(), filtered_chs.clone(), 0);
                        }
                    }
                    if ui
                        .button(if is_fav { "♥ Favorited" } else { "♡ Favorite" })
                        .clicked()
                    {
                        state.toggle_online_favorite(&item);
                    }
                    if let Some(ref md_id) = state
                        .online_detail
                        .as_ref()
                        .and_then(|d| d.mangadex_id.clone())
                        .or(item.mangadex_id.clone())
                    {
                        if ui.button("🌐 Open on MangaDex").clicked() {
                            let url = format!("https://mangadex.org/title/{md_id}");
                            let _ = std::process::Command::new("cmd")
                                .args(["/C", "start", "", &url])
                                .spawn();
                        }
                    }
                });
            });
        });
    });

    ui.add_space(14.0);
    if state.online_detail_loading {
        ui.spinner();
        ui.label(RichText::new("Fetching MangaDex chapters...").color(pal.text_muted));
        return;
    }

    let Some(detail) = state.online_detail.clone() else {
        return;
    };

    ui.horizontal(|ui| {
        ui.label(RichText::new("Chapters").size(16.0).strong().color(pal.text));
        ui.label("Language:");
        if ui.selectable_label(state.online_detail_lang == "all", "All").clicked() {
            state.online_detail_lang = "all".to_string();
        }
        for l in &detail.available_languages {
            if ui.selectable_label(state.online_detail_lang == *l, l.to_uppercase()).clicked() {
                state.online_detail_lang = l.clone();
            }
        }
    });
    ui.add_space(8.0);

    let filtered: Vec<_> = detail
        .chapters
        .iter()
        .filter(|c| state.online_detail_lang == "all" || c.language == state.online_detail_lang)
        .cloned()
        .collect();

    if filtered.is_empty() {
        ui.label(RichText::new("No chapters available for this language.").color(pal.text_muted));
        return;
    }

    for ch in &filtered {
        card_frame(pal).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    let label = format!(
                        "{}{}",
                        ch.chapter
                            .as_deref()
                            .map(|c| format!("Ch. {c}"))
                            .unwrap_or_else(|| "One-Shot".to_string()),
                        if ch.title.is_empty() {
                            String::new()
                        } else {
                            format!(" — {}", ch.title)
                        }
                    );
                    ui.label(RichText::new(label).strong().color(pal.text));
                    ui.label(
                        RichText::new(format!(
                            "{} · {} pages{}",
                            ch.language.to_uppercase(),
                            ch.pages,
                            if ch.scanlation_group.is_empty() {
                                String::new()
                            } else {
                                format!(" · {}", ch.scanlation_group)
                            }
                        ))
                        .size(11.5)
                        .color(pal.text_muted),
                    );
                });
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if ui.button("▶ Read").clicked() {
                        state.open_online_reader(item.clone(), ch.clone(), filtered.clone(), 0);
                    }
                    if let Some((cur, tot)) = state.online_downloading.get(&ch.id) {
                        ui.label(RichText::new(format!("{cur}/{tot}...")).color(pal.accent));
                    } else if state.online_downloaded.get(&ch.id).copied().unwrap_or(false) {
                        ui.label(RichText::new("✓ Saved").color(pal.success));
                    } else if ui.button("⬇ Save .cbz").clicked() {
                        state.download_online_chapter(item.clone(), ch.clone());
                    }
                });
            });
        });
        ui.add_space(6.0);
    }
}
