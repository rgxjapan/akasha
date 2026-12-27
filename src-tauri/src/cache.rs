//! Cover / bookmark thumbnail cache on disk. Mirrors v1 electron/cache.ts.

use base64::Engine;
use image::imageops::FilterType;
use lru::LruCache;
use std::fs;
use std::io::Cursor;
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use walkdir::WalkDir;

const GDRIVE_STREAM_MAX_PAGES: usize = 12;
const GDRIVE_STREAM_MAX_BYTES: usize = 32 * 1024 * 1024;

struct GdriveStreamBuffer {
    entries: LruCache<String, (String, Vec<u8>)>,
    total_bytes: usize,
}

impl GdriveStreamBuffer {
    fn new() -> Self {
        Self {
            entries: LruCache::new(NonZeroUsize::new(GDRIVE_STREAM_MAX_PAGES).unwrap()),
            total_bytes: 0,
        }
    }
}

#[derive(Clone)]
pub struct CacheManager {
    pub root: PathBuf,
    pub covers_dir: PathBuf,
    pub thumbs_dir: PathBuf,
    pub gdrive_dir: PathBuf,
    gdrive_stream: Arc<Mutex<GdriveStreamBuffer>>,
}

/// Stable 128-bit FNV-1a hex digest: cache file names must not change between runs.
fn stable_hash(key: &str) -> String {
    let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
    for b in key.as_bytes() {
        h ^= *b as u128;
        h = h.wrapping_mul(0x0000000001000000000000000000013b);
    }
    format!("{h:032x}")
}

/// Decodes and downsizes to a JPEG. Returns None when the image crate cannot decode the data
/// (e.g. AVIF), in which case callers store the original bytes, as v1 did.
fn to_resized_jpeg(raw: &[u8], max_width: u32, quality: u8) -> Option<Vec<u8>> {
    let img = image::load_from_memory(raw).ok()?;
    let resized = if img.width() > max_width {
        let new_h = ((img.height() as f64) * (max_width as f64 / img.width() as f64)).round() as u32;
        img.resize_exact(max_width, new_h.max(1), FilterType::Triangle)
    } else {
        img
    };
    let mut buf = Cursor::new(Vec::new());
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
    resized.to_rgb8().write_with_encoder(encoder).ok()?;
    Some(buf.into_inner())
}

fn decode_data_url(data_url: &str) -> Option<Vec<u8>> {
    let (_, b64) = data_url.split_once(',')?;
    base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()
}

impl CacheManager {
    pub fn new(app_data_dir: &Path) -> Self {
        let root = app_data_dir.join("cache");
        let covers_dir = root.join("covers");
        let thumbs_dir = root.join("thumbs");
        let gdrive_dir = root.join("gdrive");
        let _ = fs::create_dir_all(&covers_dir);
        let _ = fs::create_dir_all(&thumbs_dir);
        // Clean up any legacy persistent Google Drive page cache from older versions
        if gdrive_dir.exists() {
            let _ = fs::remove_dir_all(&gdrive_dir);
        }
        Self {
            root,
            covers_dir,
            thumbs_dir,
            gdrive_dir,
            gdrive_stream: Arc::new(Mutex::new(GdriveStreamBuffer::new())),
        }
    }

    pub fn get_gdrive_stream_page(&self, file_id: &str) -> Option<(String, Vec<u8>)> {
        let mut guard = self.gdrive_stream.lock().ok()?;
        guard.entries.get(file_id).cloned()
    }

    pub fn put_gdrive_stream_page(&self, file_id: String, name: String, bytes: Vec<u8>) {
        let size = bytes.len();
        if size == 0 || size > GDRIVE_STREAM_MAX_BYTES {
            return;
        }
        let Ok(mut guard) = self.gdrive_stream.lock() else {
            return;
        };
        if let Some((_, prev)) = guard.entries.pop(&file_id) {
            guard.total_bytes = guard.total_bytes.saturating_sub(prev.len());
        }
        while guard.entries.len() >= GDRIVE_STREAM_MAX_PAGES
            || guard.total_bytes.saturating_add(size) > GDRIVE_STREAM_MAX_BYTES
        {
            let Some((_, (_, evicted))) = guard.entries.pop_lru() else {
                break;
            };
            guard.total_bytes = guard.total_bytes.saturating_sub(evicted.len());
        }
        guard.total_bytes = guard.total_bytes.saturating_add(size);
        guard.entries.put(file_id, (name, bytes));
    }

    pub fn clear_gdrive_stream(&self) {
        if let Ok(mut guard) = self.gdrive_stream.lock() {
            guard.entries.clear();
            guard.total_bytes = 0;
        }
    }

    pub fn gdrive_stream_bytes(&self) -> u64 {
        self.gdrive_stream
            .lock()
            .map(|g| g.total_bytes as u64)
            .unwrap_or(0)
    }

    pub fn gdrive_page_path(&self, file_id: &str, name: &str) -> PathBuf {
        let ext = Path::new(name)
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| !e.is_empty() && e.len() <= 5 && e.chars().all(|c| c.is_ascii_alphanumeric()))
            .unwrap_or("jpg");
        let safe_id: String = file_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        self.gdrive_dir.join(format!("{safe_id}.{ext}"))
    }

    pub fn cover_file_path(&self, key: &str) -> PathBuf {
        self.covers_dir.join(format!("{}.jpg", stable_hash(key)))
    }

    pub fn thumb_file_path(&self, key: &str) -> PathBuf {
        self.thumbs_dir.join(format!("{}.jpg", stable_hash(key)))
    }

    fn save_image(out_path: &Path, raw: &[u8], max_width: u32, quality: u8) -> Option<String> {
        if let Some(parent) = out_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        match to_resized_jpeg(raw, max_width, quality) {
            Some(jpeg) => fs::write(out_path, jpeg).ok()?,
            None => fs::write(out_path, raw).ok()?,
        }
        Some(out_path.to_string_lossy().to_string())
    }

    /// Saves a poster cover (v1 default width 480, explicit covers 520).
    pub fn save_cover_from_buffer(&self, key: &str, raw: &[u8], max_width: u32) -> Option<String> {
        if raw.is_empty() {
            return None;
        }
        Self::save_image(&self.cover_file_path(key), raw, max_width, 88)
    }

    pub fn save_cover_from_data_url(&self, key: &str, data_url: &str) -> Option<String> {
        self.save_cover_from_buffer(key, &decode_data_url(data_url)?, 520)
    }

    pub fn save_bookmark_thumb(&self, key: &str, raw: &[u8]) -> Option<String> {
        if raw.is_empty() {
            return None;
        }
        Self::save_image(&self.thumb_file_path(key), raw, 360, 82)
    }

    pub fn save_bookmark_thumb_from_data_url(&self, key: &str, data_url: &str) -> Option<String> {
        self.save_bookmark_thumb(key, &decode_data_url(data_url)?)
    }

    pub fn clear_covers(&self) {
        let _ = fs::remove_dir_all(&self.covers_dir);
        let _ = fs::create_dir_all(&self.covers_dir);
    }

    pub fn clear_scope(&self, scope: &str) {
        match scope {
            "covers" => self.clear_covers(),
            "thumbs" => {
                let _ = fs::remove_dir_all(&self.thumbs_dir);
                let _ = fs::create_dir_all(&self.thumbs_dir);
            }
            "gdrive" => {
                self.clear_gdrive_stream();
                if self.gdrive_dir.exists() {
                    let _ = fs::remove_dir_all(&self.gdrive_dir);
                }
            }
            _ => self.clear_all(),
        }
    }

    pub fn clear_all(&self) {
        self.clear_gdrive_stream();
        let _ = fs::remove_dir_all(&self.root);
        let _ = fs::create_dir_all(&self.covers_dir);
        let _ = fs::create_dir_all(&self.thumbs_dir);
    }

    pub fn dir_size_bytes(path: &Path) -> u64 {
        WalkDir::new(path)
            .into_iter()
            .flatten()
            .filter(|e| e.file_type().is_file())
            .filter_map(|e| e.metadata().ok())
            .map(|m| m.len())
            .sum()
    }

    pub fn breakdown(&self) -> crate::models::CacheBreakdown {
        let covers_bytes = Self::dir_size_bytes(&self.covers_dir);
        let thumbs_bytes = Self::dir_size_bytes(&self.thumbs_dir);
        let gdrive_bytes = self.gdrive_stream_bytes();
        let total_bytes = Self::dir_size_bytes(&self.root);
        crate::models::CacheBreakdown {
            covers_bytes,
            thumbs_bytes,
            gdrive_bytes,
            total_bytes,
        }
    }

    pub fn size_bytes(&self) -> u64 {
        Self::dir_size_bytes(&self.root)
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_stable_and_distinct() {
        assert_eq!(stable_hash("chapter:a"), stable_hash("chapter:a"));
        assert_ne!(stable_hash("chapter:a"), stable_hash("chapter:b"));
        assert_eq!(stable_hash("x").len(), 32);
    }

    #[test]
    fn gdrive_stream_buffer_evicts_and_clears() {
        let tmp = std::env::temp_dir().join(format!("akasha-cache-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let legacy_dir = tmp.join("cache").join("gdrive");
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(legacy_dir.join("old.jpg"), vec![1u8; 64]).unwrap();

        let cache = CacheManager::new(&tmp);
        assert!(!legacy_dir.exists(), "legacy gdrive disk cache should be cleaned up on startup");

        for i in 0..15 {
            cache.put_gdrive_stream_page(format!("id-{i}"), format!("{i}.jpg"), vec![i as u8; 16]);
        }
        assert!(cache.get_gdrive_stream_page("id-0").is_none());
        assert!(cache.get_gdrive_stream_page("id-14").is_some());
        assert_eq!(cache.gdrive_stream_bytes(), (GDRIVE_STREAM_MAX_PAGES * 16) as u64);

        cache.clear_gdrive_stream();
        assert_eq!(cache.gdrive_stream_bytes(), 0);
        let _ = fs::remove_dir_all(&tmp);
    }
}
