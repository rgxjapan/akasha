use lru::LruCache;
use once_cell::sync::Lazy;
use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::num::NonZeroUsize;
use std::path::Path;
use std::sync::Mutex;
use zip::write::SimpleFileOptions;

#[derive(Debug, Clone)]
pub struct CachedArchiveInfo {
    pub mtime_ms: u128,
    pub pages: Vec<String>,
    pub comic_info_xml: Option<String>,
}

static PAGE_LIST_CACHE: Lazy<Mutex<LruCache<String, CachedArchiveInfo>>> =
    Lazy::new(|| Mutex::new(LruCache::new(NonZeroUsize::new(128).unwrap())));

pub fn clear_archive_caches() {
    if let Ok(mut guard) = PAGE_LIST_CACHE.lock() {
        guard.clear();
    }
}

pub fn is_image_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    if lower.contains("__macosx") || Path::new(&lower).file_name().and_then(|s| s.to_str()).is_some_and(|f| f.starts_with('.')) {
        return false;
    }
    matches!(
        Path::new(&lower).extension().and_then(|e| e.to_str()),
        Some("jpg" | "jpeg" | "png" | "webp" | "avif" | "gif" | "bmp")
    )
}

pub fn get_mime_type(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    match Path::new(&lower).extension().and_then(|e| e.to_str()) {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("pdf") => "application/pdf",
        _ => "image/jpeg",
    }
}

pub fn nat_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();

    loop {
        match (ia.peek().copied(), ib.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ca), Some(cb)) if ca.is_ascii_digit() && cb.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(&c) = ia.peek() {
                    if c.is_ascii_digit() {
                        na.push(c);
                        ia.next();
                    } else {
                        break;
                    }
                }
                let mut nb = String::new();
                while let Some(&c) = ib.peek() {
                    if c.is_ascii_digit() {
                        nb.push(c);
                        ib.next();
                    } else {
                        break;
                    }
                }
                let ta = na.trim_start_matches('0');
                let tb = nb.trim_start_matches('0');
                let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if ord != Ordering::Equal {
                    return ord;
                }
                let len_ord = na.len().cmp(&nb.len());
                if len_ord != Ordering::Equal {
                    return len_ord;
                }
            }
            (Some(ca), Some(cb)) => {
                ia.next();
                ib.next();
                let la = ca.to_ascii_lowercase();
                let lb = cb.to_ascii_lowercase();
                if la != lb {
                    return la.cmp(&lb);
                }
            }
        }
    }
}

fn file_mtime_ms(path: &Path) -> u128 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub fn list_chapter_pages(format: &str, target_path: &str) -> CachedArchiveInfo {
    let path = Path::new(target_path);
    let mtime_ms = file_mtime_ms(path);
    let cache_key = format!("{format}:{target_path}");

    if let Ok(mut guard) = PAGE_LIST_CACHE.lock() {
        if let Some(hit) = guard.get(&cache_key) {
            if hit.mtime_ms == mtime_ms {
                return hit.clone();
            }
        }
    }

    let info = match format {
        "folder" => list_folder(path, mtime_ms),
        "cbz" => list_zip(path, mtime_ms),
        "cb7" => list_7z(path, mtime_ms),
        "cbr" => list_rar(path, mtime_ms),
        _ => CachedArchiveInfo {
            mtime_ms,
            pages: Vec::new(),
            comic_info_xml: None,
        },
    };

    if let Ok(mut guard) = PAGE_LIST_CACHE.lock() {
        guard.put(cache_key, info.clone());
    }
    info
}

fn list_folder(dir: &Path, mtime_ms: u128) -> CachedArchiveInfo {
    let mut pages = Vec::new();
    let mut comic_info_xml = None;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let ft = entry.file_type();
            if ft.map(|t| t.is_file()).unwrap_or(false) {
                if name.eq_ignore_ascii_case("ComicInfo.xml") {
                    comic_info_xml = fs::read_to_string(entry.path()).ok();
                } else if is_image_name(&name) {
                    pages.push(name);
                }
            }
        }
    }
    pages.sort_by(|a, b| nat_cmp(a, b));
    CachedArchiveInfo {
        mtime_ms,
        pages,
        comic_info_xml,
    }
}

fn list_zip(path: &Path, mtime_ms: u128) -> CachedArchiveInfo {
    let mut pages = Vec::new();
    let mut comic_info_xml = None;
    if let Ok(file) = File::open(path) {
        if let Ok(mut archive) = zip::ZipArchive::new(file) {
            let mut comic_idx = None;
            for i in 0..archive.len() {
                if let Ok(entry) = archive.by_index(i) {
                    if entry.is_dir() {
                        continue;
                    }
                    let name = entry.name().to_string();
                    if name.to_lowercase().ends_with("comicinfo.xml") && comic_idx.is_none() {
                        comic_idx = Some(i);
                    } else if is_image_name(&name) {
                        pages.push(name);
                    }
                }
            }
            if let Some(ci) = comic_idx {
                if let Ok(mut entry) = archive.by_index(ci) {
                    let mut s = String::new();
                    if entry.read_to_string(&mut s).is_ok() {
                        comic_info_xml = Some(s);
                    }
                }
            }
        }
    }
    pages.sort_by(|a, b| nat_cmp(a, b));
    CachedArchiveInfo {
        mtime_ms,
        pages,
        comic_info_xml,
    }
}

fn list_7z(path: &Path, mtime_ms: u128) -> CachedArchiveInfo {
    let mut pages = Vec::new();
    let mut comic_info_xml = None;
    if let Ok(mut reader) = sevenz_rust::SevenZReader::open(path, sevenz_rust::Password::empty()) {
        for entry in &reader.archive().files {
            if entry.is_directory() {
                continue;
            }
            let name = entry.name().to_string();
            if is_image_name(&name) {
                pages.push(name);
            }
        }
        let _ = reader.for_each_entries(|entry, r| {
            if !entry.is_directory() && entry.name().to_lowercase().ends_with("comicinfo.xml") {
                let mut s = String::new();
                if r.read_to_string(&mut s).is_ok() {
                    comic_info_xml = Some(s);
                }
                return Ok(false);
            }
            Ok(true)
        });
    }
    pages.sort_by(|a, b| nat_cmp(a, b));
    CachedArchiveInfo {
        mtime_ms,
        pages,
        comic_info_xml,
    }
}

fn list_rar(path: &Path, mtime_ms: u128) -> CachedArchiveInfo {
    let mut pages = Vec::new();
    let mut comic_info_xml = None;
    if let Ok(archive) = unrar::Archive::new(path).open_for_listing() {
        for entry in archive.flatten() {
            if entry.is_directory() {
                continue;
            }
            let name = entry.filename.to_string_lossy().to_string();
            if is_image_name(&name) {
                pages.push(name);
            }
        }
    }
    if pages.is_empty() {
        // Fallback if listing returned nothing
        return CachedArchiveInfo {
            mtime_ms,
            pages,
            comic_info_xml,
        };
    }
    if let Ok(mut archive) = unrar::Archive::new(path).open_for_processing() {
        while let Ok(Some(header)) = archive.read_header() {
            let name = header.entry().filename.to_string_lossy().to_string();
            if !header.entry().is_directory() && name.to_lowercase().ends_with("comicinfo.xml") {
                if let Ok((bytes, next)) = header.read() {
                    comic_info_xml = String::from_utf8(bytes).ok();
                    let _ = next;
                    break;
                } else {
                    break;
                }
            } else if let Ok(next) = header.skip() {
                archive = next;
            } else {
                break;
            }
        }
    }
    pages.sort_by(|a, b| nat_cmp(a, b));
    CachedArchiveInfo {
        mtime_ms,
        pages,
        comic_info_xml,
    }
}

pub fn read_chapter_page(format: &str, target_path: &str, page_name: &str) -> Option<Vec<u8>> {
    match format {
        "folder" => fs::read(Path::new(target_path).join(page_name)).ok(),
        "cbz" => {
            let file = File::open(target_path).ok()?;
            let mut archive = zip::ZipArchive::new(file).ok()?;
            let mut entry = archive.by_name(page_name).ok()?;
            let mut buf = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut buf).ok()?;
            Some(buf)
        }
        "cb7" => {
            let mut reader = sevenz_rust::SevenZReader::open(target_path, sevenz_rust::Password::empty()).ok()?;
            let mut out: Option<Vec<u8>> = None;
            let target_norm = page_name.replace('\\', "/");
            let _ = reader.for_each_entries(|entry, r| {
                let ename = entry.name().replace('\\', "/");
                if ename == target_norm {
                    let mut buf = Vec::new();
                    if r.read_to_end(&mut buf).is_ok() {
                        out = Some(buf);
                    }
                    return Ok(false);
                }
                Ok(true)
            });
            out
        }
        "cbr" => {
            let mut archive = unrar::Archive::new(target_path).open_for_processing().ok()?;
            let target_norm = page_name.replace('\\', "/");
            while let Ok(Some(header)) = archive.read_header() {
                let ename = header.entry().filename.to_string_lossy().replace('\\', "/");
                if ename == target_norm {
                    if let Ok((bytes, _next)) = header.read() {
                        return Some(bytes);
                    }
                    return None;
                }
                archive = header.skip().ok()?;
            }
            None
        }
        _ => None,
    }
}

pub fn write_cbz_archive(dest_path: &Path, entries: &[(String, Vec<u8>)]) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = File::create(dest_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in entries {
        zip.start_file(name, opts).map_err(|e| e.to_string())?;
        zip.write_all(data).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Debug, Default)]
pub struct ParsedComicInfo {
    pub title: Option<String>,
    pub series: Option<String>,
    pub number: Option<f64>,
    pub volume: Option<f64>,
    pub summary: Option<String>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub publisher: Option<String>,
    pub year: Option<i64>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub manga: Option<String>,
}

pub fn parse_comic_info(xml: &str) -> Option<ParsedComicInfo> {
    let doc = roxmltree::Document::parse(xml).ok()?;
    let mut info = ParsedComicInfo::default();
    for node in doc.descendants().filter(|n| n.is_element()) {
        let text = node.text().map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
        let Some(val) = text else { continue };
        match node.tag_name().name() {
            "Title" => info.title = Some(val),
            "Series" => info.series = Some(val),
            "Number" => info.number = val.parse().ok(),
            "Volume" => info.volume = val.parse().ok(),
            "Summary" => info.summary = Some(val),
            "Writer" => info.writer = Some(val),
            "Penciller" => info.penciller = Some(val),
            "Publisher" => info.publisher = Some(val),
            "Year" => info.year = val.parse().ok(),
            "Genre" => {
                info.genres = val.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
            }
            "Tags" => {
                info.tags = val.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
            }
            "Manga" => info.manga = Some(val),
            _ => {}
        }
    }
    Some(info)
}
