use crate::app_state::{ReaderSession, TankoState};
use crate::models::{AddBookmarkInput, OnlineBookmarkInput, OnlineHistoryInput, SaveProgressInput};
use crate::textures::ImageSource;
use crate::ui_theme::Palette;
use eframe::egui::{self, Color32, Key, RichText, Vec2};
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn page_texture(
    state: &mut TankoState,
    ctx: &egui::Context,
    r: &ReaderSession,
    page_idx: usize,
) -> Option<egui::TextureHandle> {
    if r.is_online {
        let p = r.online_pages.get(page_idx)?;
        let ch_id = r.online_chapter.as_ref()?.id.as_str();
        let key = format!("opage:{ch_id}:{page_idx}");
        state
            .textures
            .get_or_load(ctx, &key, ImageSource::Url(p.url.clone()))
    } else {
        let ch = r.local_chapter.as_ref()?;
        let key = format!("lpage:{}:{page_idx}", ch.id);
        let src = if ch.format == "pdf" {
            ImageSource::PdfPage {
                path: PathBuf::from(&ch.path),
                page_index: page_idx,
                target_width: 1400,
            }
        } else {
            ImageSource::ArchivePage {
                format: ch.format.clone(),
                path: ch.path.clone(),
                page_index: page_idx,
            }
        };
        state.textures.get_or_load(ctx, &key, src)
    }
}

fn save_progress_now(state: &mut TankoState) {
    let Some(ref mut r) = state.reader else {
        return;
    };
    if r.total_pages == 0 {
        return;
    }
    r.last_saved_page = Some(r.page_index);
    r.last_save_instant = Instant::now();

    if r.is_online {
        if let (Some(manga), Some(ch)) = (&r.online_manga, &r.online_chapter) {
            let label = ch
                .chapter
                .as_deref()
                .map(|c| format!("Ch. {c}"))
                .unwrap_or_else(|| "One-Shot".to_string());
            state.db.save_online_history(&OnlineHistoryInput {
                manga: manga.clone(),
                chapter: ch.clone(),
                chapters: r.online_chapters.clone(),
                chapter_label: label,
                page_index: r.page_index as i64,
                total_pages: r.total_pages as i64,
            });
        }
    } else if let Some(ch) = &r.local_chapter {
        state.db.save_reading_progress(&SaveProgressInput {
            chapter_id: ch.id,
            current_page: r.page_index as i64,
            scroll_progress: Some(if r.total_pages > 1 {
                r.page_index as f64 / (r.total_pages - 1) as f64
            } else {
                1.0
            }),
            is_completed: Some(r.page_index + 1 >= r.total_pages),
        });
    }
}

fn toggle_bookmark(state: &mut TankoState) {
    let Some(ref mut r) = state.reader else {
        return;
    };
    if r.is_online {
        if let (Some(manga), Some(ch)) = (&r.online_manga, &r.online_chapter) {
            let existing = state.online_bookmarks.iter().find(|b| {
                b.item_key == manga.key
                    && b.chapter_id == ch.id
                    && b.page_index == r.page_index as i64
            });
            if let Some(bm) = existing {
                let id = bm.id;
                state.db.remove_online_bookmark(id);
                state.online_bookmarks = state.db.get_online_bookmarks();
                state.show_toast("Online bookmark removed", false);
            } else {
                let label = ch
                    .chapter
                    .as_deref()
                    .map(|c| format!("Ch. {c}"))
                    .unwrap_or_else(|| "One-Shot".to_string());
                let page_url = r.online_pages.get(r.page_index).map(|p| p.url.clone());
                let _ = state.db.add_online_bookmark(&OnlineBookmarkInput {
                    manga: manga.clone(),
                    chapter: ch.clone(),
                    chapters: r.online_chapters.clone(),
                    chapter_label: label.clone(),
                    page_index: r.page_index as i64,
                    page_url,
                    note: None,
                });
                let page_num = r.page_index + 1;
                state.online_bookmarks = state.db.get_online_bookmarks();
                state.show_toast(
                    format!("Bookmarked {label} · Page {page_num}"),
                    false,
                );
            }
        }
    } else if let (Some(series), Some(ch)) = (&r.local_series, &r.local_chapter) {
        let existing = r
            .local_bookmarks
            .iter()
            .find(|b| b.chapter_id == ch.id && b.page_index == r.page_index as i64)
            .cloned();
        if let Some(bm) = existing {
            state.db.remove_bookmark(bm.id);
            r.local_bookmarks.retain(|b| b.id != bm.id);
            state.show_toast("Bookmark removed", false);
        } else if let Ok(bm) = state.db.add_bookmark(
            &AddBookmarkInput {
                series_id: series.id,
                chapter_id: ch.id,
                page_index: r.page_index as i64,
                note: None,
                thumb_data_url: None,
            },
            None,
        ) {
            let page_num = r.page_index + 1;
            r.local_bookmarks.insert(0, bm);
            state.show_toast(format!("Bookmarked page {page_num}"), false);
        }
    }
}

pub fn render_reader(state: &mut TankoState, ctx: &egui::Context, pal: &Palette) {
    let Some(mut r) = state.reader.take() else {
        return;
    };

    // Debounced auto-save
    if r.last_saved_page != Some(r.page_index) && r.last_save_instant.elapsed() > Duration::from_millis(600) {
        state.reader = Some(r);
        save_progress_now(state);
        r = state.reader.take().unwrap();
    }

    // Preload next 2 pages
    for offset in 1..=2 {
        let idx = r.page_index + offset;
        if idx < r.total_pages {
            let _ = page_texture(state, ctx, &r, idx);
        }
    }

    // Keyboard shortcuts
    let mut close_reader = false;
    let mut switch_local_ch: Option<i64> = None;
    let mut switch_online_ch: Option<crate::models::OnlineChapter> = None;
    let mut do_bookmark = false;

    ctx.input(|i| {
        if i.key_pressed(Key::Escape) {
            if r.show_chapters_drawer || r.show_settings_drawer {
                r.show_chapters_drawer = false;
                r.show_settings_drawer = false;
            } else {
                close_reader = true;
            }
        }
        let step = if r.mode == "double" && r.page_index > 0 { 2 } else { 1 };
        let go_next = |r: &mut ReaderSession| {
            r.zoom = 1.0;
            r.pan = Vec2::ZERO;
            if r.page_index + step < r.total_pages {
                r.page_index += step;
            }
        };
        let go_prev = |r: &mut ReaderSession| {
            r.zoom = 1.0;
            r.pan = Vec2::ZERO;
            r.page_index = r.page_index.saturating_sub(step);
        };

        if i.key_pressed(Key::ArrowRight) || i.key_pressed(Key::D) {
            if r.direction == "rtl" { go_prev(&mut r); } else { go_next(&mut r); }
        }
        if i.key_pressed(Key::ArrowLeft) || i.key_pressed(Key::A) {
            if r.direction == "rtl" { go_next(&mut r); } else { go_prev(&mut r); }
        }
        if i.key_pressed(Key::Space) {
            if i.modifiers.shift { go_prev(&mut r); } else { go_next(&mut r); }
        }
        if i.key_pressed(Key::Home) {
            r.page_index = 0;
        }
        if i.key_pressed(Key::End) {
            r.page_index = r.total_pages.saturating_sub(1);
        }
        if i.key_pressed(Key::Num1) { r.mode = "single".into(); }
        if i.key_pressed(Key::Num2) { r.mode = "double".into(); }
        if i.key_pressed(Key::Num3) { r.mode = "webtoon".into(); }
        if i.key_pressed(Key::R) {
            r.direction = if r.direction == "rtl" { "ltr".into() } else { "rtl".into() };
        }
        if i.key_pressed(Key::H) {
            r.hud_visible = !r.hud_visible;
        }
        if i.key_pressed(Key::B) {
            do_bookmark = true;
        }
        if i.key_pressed(Key::C) {
            r.show_chapters_drawer = !r.show_chapters_drawer;
            r.show_settings_drawer = false;
        }
        if i.key_pressed(Key::S) {
            r.show_settings_drawer = !r.show_settings_drawer;
            r.show_chapters_drawer = false;
        }
        if i.key_pressed(Key::F) || i.key_pressed(Key::F11) {
            let cur = ctx.input(|inp| inp.viewport().fullscreen.unwrap_or(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(!cur));
        }
        if i.key_pressed(Key::Plus) || i.key_pressed(Key::Equals) {
            r.zoom = (r.zoom + 0.2).min(4.0);
        }
        if i.key_pressed(Key::Minus) {
            r.zoom = (r.zoom - 0.2).max(0.5);
        }
        if i.key_pressed(Key::Num0) {
            r.zoom = 1.0;
            r.pan = Vec2::ZERO;
        }
        if i.modifiers.ctrl && i.raw_scroll_delta.y.abs() > 0.1 {
            let delta = if i.raw_scroll_delta.y > 0.0 { 0.15 } else { -0.15 };
            r.zoom = (r.zoom + delta).clamp(0.5, 4.0);
        }
    });

    // Top HUD
    if r.hud_visible {
        egui::TopBottomPanel::top("reader_top_hud")
            .frame(egui::Frame::NONE.fill(Color32::from_rgba_unmultiplied(10, 12, 18, 235)).inner_margin(8.0))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    if ui.button("← Exit (Esc)").clicked() {
                        close_reader = true;
                    }
                    let title = if r.is_online {
                        format!(
                            "{} — {}",
                            r.online_manga.as_ref().map(|m| m.title.as_str()).unwrap_or(""),
                            r.online_chapter
                                .as_ref()
                                .and_then(|c| c.chapter.as_deref())
                                .map(|c| format!("Ch. {c}"))
                                .unwrap_or_else(|| "One-Shot".to_string())
                        )
                    } else {
                        format!(
                            "{} — {}",
                            r.local_series.as_ref().map(|s| s.title.as_str()).unwrap_or(""),
                            r.local_chapter.as_ref().map(|c| c.title.as_str()).unwrap_or("")
                        )
                    };
                    ui.label(RichText::new(title).strong().color(Color32::WHITE));

                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        if ui.button("⛶ Fullscreen (F)").clicked() {
                            let cur = ctx.input(|inp| inp.viewport().fullscreen.unwrap_or(false));
                            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(!cur));
                        }
                        if ui.selectable_label(r.show_settings_drawer, "⚙ Display (S)").clicked() {
                            r.show_settings_drawer = !r.show_settings_drawer;
                            r.show_chapters_drawer = false;
                        }
                        if ui.selectable_label(r.show_chapters_drawer, "☰ Chapters (C)").clicked() {
                            r.show_chapters_drawer = !r.show_chapters_drawer;
                            r.show_settings_drawer = false;
                        }
                        if ui.button("🔖 Bookmark (B)").clicked() {
                            do_bookmark = true;
                        }
                        if ui.button(r.direction.to_uppercase()).clicked() {
                            r.direction = if r.direction == "rtl" { "ltr".into() } else { "rtl".into() };
                        }
                        for (m, lbl) in [("webtoon", "Webtoon"), ("double", "Double"), ("single", "Single")] {
                            if ui.selectable_label(r.mode == m, lbl).clicked() {
                                r.mode = m.to_string();
                            }
                        }
                    });
                });
            });
    }

    // Bottom Scrubber HUD
    if r.hud_visible {
        egui::TopBottomPanel::bottom("reader_bottom_hud")
            .frame(egui::Frame::NONE.fill(Color32::from_rgba_unmultiplied(10, 12, 18, 235)).inner_margin(8.0))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new(format!("{} / {}", r.page_index + 1, r.total_pages))
                            .color(Color32::WHITE),
                    );
                    let max_idx = r.total_pages.saturating_sub(1);
                    let mut idx = r.page_index;
                    if ui.add(egui::Slider::new(&mut idx, 0..=max_idx).show_value(false)).changed() {
                        r.page_index = idx;
                    }
                    if ui.button("−").clicked() {
                        r.zoom = (r.zoom - 0.2).max(0.5);
                    }
                    if ui.button(format!("{:.0}%", r.zoom * 100.0)).clicked() {
                        r.zoom = 1.0;
                        r.pan = Vec2::ZERO;
                    }
                    if ui.button("+").clicked() {
                        r.zoom = (r.zoom + 0.2).min(4.0);
                    }
                });
            });
    }

    // Side Drawers
    if r.show_chapters_drawer {
        egui::SidePanel::right("reader_chapters_drawer")
            .default_width(280.0)
            .show(ctx, |ui| {
                ui.heading("Chapters");
                ui.separator();
                egui::ScrollArea::vertical().show(ui, |ui| {
                    if r.is_online {
                        let cur_id = r.online_chapter.as_ref().map(|c| c.id.clone()).unwrap_or_default();
                        for ch in &r.online_chapters {
                            let label = ch
                                .chapter
                                .as_deref()
                                .map(|c| format!("Ch. {c} {}", ch.title))
                                .unwrap_or_else(|| "One-Shot".to_string());
                            if ui.selectable_label(ch.id == cur_id, label).clicked() {
                                switch_online_ch = Some(ch.clone());
                            }
                        }
                    } else {
                        let cur_id = r.local_chapter.as_ref().map(|c| c.id).unwrap_or(-1);
                        for ch in &r.local_chapters {
                            if ui.selectable_label(ch.id == cur_id, &ch.title).clicked() {
                                switch_local_ch = Some(ch.id);
                            }
                        }
                    }
                });
            });
    }

    if r.show_settings_drawer {
        egui::SidePanel::right("reader_settings_drawer")
            .default_width(260.0)
            .show(ctx, |ui| {
                ui.heading("Display Settings");
                ui.separator();
                ui.label("Fit Mode:");
                for f in ["contain", "width", "height"] {
                    if ui.selectable_label(r.fit == f, f).clicked() {
                        r.fit = f.to_string();
                    }
                }
                ui.add_space(8.0);
                ui.add(egui::Slider::new(&mut r.brightness, 50..=150).text("Brightness %"));
                ui.add(egui::Slider::new(&mut r.warmth, 0..=60).text("Warm Tint"));
            });
    }

    // Main Reader Stage
    let tint = {
        let b = (r.brightness as f32 / 100.0 * 255.0).clamp(40.0, 255.0) as u8;
        let warm_b = ((b as f32) * (1.0 - r.warmth as f32 / 160.0)) as u8;
        Color32::from_rgb(b, b, warm_b)
    };

    egui::CentralPanel::default()
        .frame(egui::Frame::NONE.fill(Color32::BLACK))
        .show(ctx, |ui| {
            let avail = ui.available_size();
            if r.mode == "webtoon" {
                egui::ScrollArea::vertical().show(ui, |ui| {
                    ui.vertical_centered(|ui| {
                        let start = r.page_index.saturating_sub(2);
                        let end = (r.page_index + 8).min(r.total_pages);
                        if start > 0 && ui.button("▲ Load Earlier Pages").clicked() {
                            r.page_index = start.saturating_sub(1);
                        }
                        for idx in start..end {
                            if let Some(tex) = page_texture(state, ctx, &r, idx) {
                                let tsz = tex.size_vec2();
                                let max_w = (avail.x * 0.92).min(920.0) * r.zoom;
                                let h = max_w * (tsz.y / tsz.x.max(1.0));
                                ui.add(
                                    egui::Image::new((tex.id(), Vec2::new(max_w, h))).tint(tint),
                                );
                                ui.add_space(6.0);
                            } else {
                                ui.spinner();
                            }
                        }
                        if end < r.total_pages && ui.button("▼ Next Pages").clicked() {
                            r.page_index = end;
                        }
                    });
                });
            } else {
                let mut indices = vec![r.page_index];
                if r.mode == "double" && r.page_index > 0 && r.page_index + 1 < r.total_pages {
                    indices.push(r.page_index + 1);
                    if r.direction == "rtl" {
                        indices.swap(0, 1);
                    }
                }

                let stage_rect = ui.available_rect_before_wrap();
                let resp = ui.allocate_rect(stage_rect, egui::Sense::click_and_drag());
                if resp.dragged() && r.zoom > 1.05 {
                    r.pan += resp.drag_delta();
                } else if resp.clicked() {
                    if let Some(pos) = resp.interact_pointer_pos() {
                        let rel_x = (pos.x - stage_rect.left()) / stage_rect.width().max(1.0);
                        let step = if r.mode == "double" && r.page_index > 0 { 2 } else { 1 };
                        if rel_x < 0.28 {
                            if r.direction == "rtl" {
                                if r.page_index + step < r.total_pages { r.page_index += step; }
                            } else {
                                r.page_index = r.page_index.saturating_sub(step);
                            }
                        } else if rel_x > 0.72 {
                            if r.direction == "rtl" {
                                r.page_index = r.page_index.saturating_sub(step);
                            } else if r.page_index + step < r.total_pages {
                                r.page_index += step;
                            }
                        } else {
                            r.hud_visible = !r.hud_visible;
                        }
                    }
                }

                // Render single/double centered
                let count = indices.len() as f32;
                let mut draw_items = Vec::new();
                let mut total_w = 0.0f32;
                let mut max_h = 0.0f32;

                for &idx in &indices {
                    if let Some(tex) = page_texture(state, ctx, &r, idx) {
                        let tsz = tex.size_vec2();
                        let scale = match r.fit.as_str() {
                            "width" => (avail.x / count) / tsz.x.max(1.0),
                            "height" => avail.y / tsz.y.max(1.0),
                            _ => ((avail.x / count) / tsz.x.max(1.0)).min(avail.y / tsz.y.max(1.0)),
                        } * r.zoom;
                        let sz = tsz * scale;
                        total_w += sz.x;
                        max_h = max_h.max(sz.y);
                        draw_items.push((tex, sz));
                    }
                }

                if draw_items.is_empty() {
                    ui.painter().text(
                        stage_rect.center(),
                        egui::Align2::CENTER_CENTER,
                        "Loading page...",
                        egui::FontId::proportional(16.0),
                        pal.text_muted,
                    );
                } else {
                    let mut x = stage_rect.center().x - total_w * 0.5 + r.pan.x;
                    let cy = stage_rect.center().y + r.pan.y;
                    for (tex, sz) in draw_items {
                        let rect = egui::Rect::from_min_size(
                            egui::pos2(x, cy - sz.y * 0.5),
                            sz,
                        );
                        ui.painter().image(
                            tex.id(),
                            rect,
                            egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                            tint,
                        );
                        x += sz.x;
                    }
                }
            }
        });

    state.reader = Some(r);

    if do_bookmark {
        toggle_bookmark(state);
    }
    if close_reader {
        save_progress_now(state);
        ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(false));
        state.reader = None;
        state.refresh_all();
        return;
    }
    if let Some(cid) = switch_local_ch {
        save_progress_now(state);
        state.open_local_reader(cid, None);
    } else if let Some(och) = switch_online_ch {
        save_progress_now(state);
        if let Some(ref r) = state.reader {
            if let Some(m) = r.online_manga.clone() {
                let cs = r.online_chapters.clone();
                state.open_online_reader(m, och, cs, 0);
            }
        }
    }
}
