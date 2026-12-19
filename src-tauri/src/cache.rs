use base64::Engine;
use image::imageops::FilterType;
use image::ImageFormat;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

#[derive(Clone)]
pub struct CacheManager {
    pub root: PathBuf,
    pub covers_dir: PathBuf,
    pub bookmarks_dir: PathBuf,
}

impl CacheManager {
    pub fn new(app_data_dir: &Path) -> Self {
        let root = app_data_dir.join("cache");
        let covers_dir = root.join("covers");
        let bookmarks_dir = root.join("bookmarks");
        let _ = fs::create_dir_all(&covers_dir);
        let _ = fs::create_dir_all(&bookmarks_dir);
        Self {
            root,
            covers_dir,
            bookmarks_dir,
        }
    }

    pub fn save_cover_bytes(&self, key: &str, raw: &[u8]) -> Option<String> {
        let _ = fs::create_dir_all(&self.covers_dir);
        let img = image::load_from_memory(raw).ok()?;
        let resized = if img.width() > 420 {
            let new_h = ((img.height() as f64) * (420.0 / img.width() as f64)).round() as u32;
            img.resize(420, new_h.max(1), FilterType::Triangle)
        } else {
            img
        };

        let out_path = self.covers_dir.join(format!("{key}.jpg"));
        let mut buf = Cursor::new(Vec::new());
        resized.to_rgb8().write_to(&mut buf, ImageFormat::Jpeg).ok()?;
        fs::write(&out_path, buf.into_inner()).ok()?;
        Some(out_path.to_string_lossy().to_string())
    }

    pub fn copy_custom_cover(&self, series_id: i64, src_path: &Path) -> Option<String> {
        let bytes = fs::read(src_path).ok()?;
        let ts = now_ms();
        self.save_cover_bytes(&format!("series-{series_id}-custom-{ts}"), &bytes)
    }

    pub fn save_data_url_cover(&self, key: &str, data_url: &str) -> Option<String> {
        let b64 = data_url.split(',').nth(1)?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
        self.save_cover_bytes(key, &bytes)
    }

    pub fn save_bookmark_thumb(&self, bookmark_key: &str, data_url: &str) -> Option<String> {
        let _ = fs::create_dir_all(&self.bookmarks_dir);
        let b64 = data_url.split(',').nth(1)?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
        let img = image::load_from_memory(&bytes).ok()?;
        let resized = if img.width() > 320 {
            let new_h = ((img.height() as f64) * (320.0 / img.width() as f64)).round() as u32;
            img.resize(320, new_h.max(1), FilterType::Triangle)
        } else {
            img
        };
        let out_path = self.bookmarks_dir.join(format!("{bookmark_key}.jpg"));
        let mut buf = Cursor::new(Vec::new());
        resized.to_rgb8().write_to(&mut buf, ImageFormat::Jpeg).ok()?;
        fs::write(&out_path, buf.into_inner()).ok()?;
        Some(out_path.to_string_lossy().to_string())
    }

    pub fn remove_file_if_exists(&self, path: Option<&str>) {
        if let Some(p) = path {
            let _ = fs::remove_file(p);
        }
    }

    pub fn clear_all(&self) {
        let _ = fs::remove_dir_all(&self.covers_dir);
        let _ = fs::remove_dir_all(&self.bookmarks_dir);
        let _ = fs::create_dir_all(&self.covers_dir);
        let _ = fs::create_dir_all(&self.bookmarks_dir);
    }

    pub fn size_bytes(&self) -> u64 {
        let mut total = 0u64;
        for entry in WalkDir::new(&self.root).into_iter().flatten() {
            if entry.file_type().is_file() {
                if let Ok(m) = entry.metadata() {
                    total += m.len();
                }
            }
        }
        total
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
