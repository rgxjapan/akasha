use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::Pdf;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{render, PixmapSettings, RenderCache, RenderSettings};
use image::{ImageFormat, RgbaImage};
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;

pub fn pdf_page_count(path: &Path) -> usize {
    let Ok(bytes) = std::fs::read(path) else {
        return 0;
    };
    let Ok(pdf) = Pdf::new(Arc::new(bytes)) else {
        return 0;
    };
    pdf.pages().len()
}

pub fn render_pdf_page_rgba(path: &Path, page_index: usize, target_width: u32) -> Option<(u32, u32, Vec<u8>)> {
    let bytes = std::fs::read(path).ok()?;
    let pdf = Pdf::new(Arc::new(bytes)).ok()?;
    let pages = pdf.pages();
    let page = pages.get(page_index)?;
    let (w, _h) = page.render_dimensions();
    let scale = if w > 1.0 {
        (target_width as f32 / w).clamp(0.4, 3.0)
    } else {
        1.5
    };
    let cache = RenderCache::new();
    let pixmap = render(
        page,
        &cache,
        &InterpreterSettings::default(),
        &RenderSettings::default(),
        &PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: WHITE,
        },
    );
    let pw = pixmap.width() as u32;
    let ph = pixmap.height() as u32;
    let rgba = pixmap.data_as_u8_slice().to_vec();
    Some((pw, ph, rgba))
}

pub fn render_pdf_page_jpeg(path: &Path, page_index: usize, max_width: u32) -> Option<Vec<u8>> {
    let (w, h, rgba) = render_pdf_page_rgba(path, page_index, max_width)?;
    let img = RgbaImage::from_raw(w, h, rgba)?;
    let mut buf = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .to_rgb8()
        .write_to(&mut buf, ImageFormat::Jpeg)
        .ok()?;
    Some(buf.into_inner())
}
