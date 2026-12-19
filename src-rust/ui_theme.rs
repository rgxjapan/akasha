use eframe::egui::{self, Color32, CornerRadius, Margin, RichText, Stroke, Vec2};

pub fn hex_to_color(hex: &str) -> Color32 {
    let h = hex.trim_start_matches('#');
    if h.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&h[0..2], 16),
            u8::from_str_radix(&h[2..4], 16),
            u8::from_str_radix(&h[4..6], 16),
        ) {
            return Color32::from_rgb(r, g, b);
        }
    }
    Color32::from_rgb(59, 130, 246)
}

#[derive(Clone, Copy)]
pub struct Palette {
    pub is_dark: bool,
    pub bg: Color32,
    pub sidebar_bg: Color32,
    pub card_bg: Color32,
    pub card_hover: Color32,
    pub border: Color32,
    pub text: Color32,
    pub text_muted: Color32,
    pub accent: Color32,
    pub danger: Color32,
    pub success: Color32,
    pub warn: Color32,
}

impl Palette {
    pub fn new(theme: &str, accent_hex: &str) -> Self {
        let is_dark = theme != "light";
        let accent = hex_to_color(accent_hex);
        if is_dark {
            Self {
                is_dark: true,
                bg: Color32::from_rgb(13, 16, 23),
                sidebar_bg: Color32::from_rgb(18, 22, 31),
                card_bg: Color32::from_rgb(24, 29, 41),
                card_hover: Color32::from_rgb(32, 39, 54),
                border: Color32::from_rgba_unmultiplied(255, 255, 255, 22),
                text: Color32::from_rgb(241, 245, 249),
                text_muted: Color32::from_rgb(148, 163, 184),
                accent,
                danger: Color32::from_rgb(244, 63, 94),
                success: Color32::from_rgb(16, 185, 129),
                warn: Color32::from_rgb(245, 158, 11),
            }
        } else {
            Self {
                is_dark: false,
                bg: Color32::from_rgb(244, 246, 250),
                sidebar_bg: Color32::from_rgb(236, 240, 246),
                card_bg: Color32::from_rgb(255, 255, 255),
                card_hover: Color32::from_rgb(241, 245, 249),
                border: Color32::from_rgba_unmultiplied(15, 23, 42, 24),
                text: Color32::from_rgb(15, 23, 42),
                text_muted: Color32::from_rgb(100, 116, 139),
                accent,
                danger: Color32::from_rgb(225, 29, 72),
                success: Color32::from_rgb(5, 150, 105),
                warn: Color32::from_rgb(217, 119, 6),
            }
        }
    }

    pub fn apply_to_ctx(&self, ctx: &egui::Context) {
        let mut visuals = if self.is_dark {
            egui::Visuals::dark()
        } else {
            egui::Visuals::light()
        };
        visuals.panel_fill = self.bg;
        visuals.window_fill = self.card_bg;
        visuals.extreme_bg_color = self.sidebar_bg;
        visuals.widgets.noninteractive.bg_fill = self.card_bg;
        visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0_f32, self.text);
        visuals.widgets.inactive.bg_fill = self.card_bg;
        visuals.widgets.inactive.weak_bg_fill = self.card_bg;
        visuals.widgets.hovered.bg_fill = self.card_hover;
        visuals.widgets.active.bg_fill = self.accent;
        visuals.selection.bg_fill = self.accent;
        visuals.widgets.noninteractive.corner_radius = CornerRadius::same(8);
        visuals.widgets.inactive.corner_radius = CornerRadius::same(8);
        visuals.widgets.hovered.corner_radius = CornerRadius::same(8);
        visuals.widgets.active.corner_radius = CornerRadius::same(8);
        ctx.set_visuals(visuals);
    }
}

pub fn title_gradient_color(title: &str) -> Color32 {
    let hash = title
        .bytes()
        .fold(5381u32, |acc, b| acc.wrapping_mul(33).wrapping_add(b as u32));
    let colors = [
        Color32::from_rgb(30, 58, 138),
        Color32::from_rgb(67, 56, 202),
        Color32::from_rgb(109, 40, 217),
        Color32::from_rgb(157, 23, 77),
        Color32::from_rgb(15, 118, 110),
        Color32::from_rgb(3, 105, 161),
    ];
    colors[(hash as usize) % colors.len()]
}

pub fn badge(ui: &mut egui::Ui, text: &str, bg: Color32, fg: Color32) {
    egui::Frame::NONE
        .fill(bg)
        .corner_radius(CornerRadius::same(5))
        .inner_margin(Margin::symmetric(6, 2))
        .show(ui, |ui| {
            ui.label(RichText::new(text).size(10.5).strong().color(fg));
        });
}

pub fn card_frame(pal: &Palette) -> egui::Frame {
    egui::Frame::NONE
        .fill(pal.card_bg)
        .stroke(Stroke::new(1.0_f32, pal.border))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::same(12))
}

pub fn draw_poster(
    ui: &mut egui::Ui,
    tex: Option<&egui::TextureHandle>,
    title: &str,
    size: Vec2,
    pal: &Palette,
) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(size, egui::Sense::click());
    let painter = ui.painter_at(rect);
    let radius = CornerRadius::same(8);

    if let Some(t) = tex {
        let tex_size = t.size_vec2();
        let aspect_box = size.x / size.y;
        let aspect_img = tex_size.x / tex_size.y.max(1.0);
        let uv = if aspect_img > aspect_box {
            let w = aspect_box / aspect_img;
            let x0 = (1.0 - w) * 0.5;
            egui::Rect::from_min_max(egui::pos2(x0, 0.0), egui::pos2(x0 + w, 1.0))
        } else {
            let h = aspect_img / aspect_box;
            let y0 = (1.0 - h) * 0.5;
            egui::Rect::from_min_max(egui::pos2(0.0, y0), egui::pos2(1.0, y0 + h))
        };
        painter.image(t.id(), rect, uv, Color32::WHITE);
    } else {
        painter.rect_filled(rect, radius, title_gradient_color(title));
        painter.text(
            rect.center(),
            egui::Align2::CENTER_CENTER,
            title,
            egui::FontId::proportional(13.0),
            Color32::WHITE,
        );
    }

    if resp.hovered() {
        painter.rect_stroke(
            rect,
            radius,
            Stroke::new(2.0_f32, pal.accent),
            egui::StrokeKind::Inside,
        );
    } else {
        painter.rect_stroke(
            rect,
            radius,
            Stroke::new(1.0_f32, pal.border),
            egui::StrokeKind::Inside,
        );
    }
    resp
}
