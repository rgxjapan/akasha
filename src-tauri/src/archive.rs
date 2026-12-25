//! Archive / folder page listing and reading, ComicInfo.xml parsing and in-archive chapter
//! detection. Behaviour follows v1 electron/archive.ts.

use lru::LruCache;
use once_cell::sync::Lazy;
use regex::Regex;
use std::cmp::Ordering;
use std::collections::HashSet;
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

fn base_name(name: &str) -> &str {
    name.rsplit(['/', '\\']).next().unwrap_or(name)
}

fn lower_ext(name: &str) -> String {
    Path::new(base_name(name))
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default()
}

fn is_comic_info_name(name: &str) -> bool {
    base_name(name).eq_ignore_ascii_case("comicinfo.xml")
}

pub fn is_image_name(name: &str) -> bool {
    let base = base_name(name);
    if base.starts_with('.') || base.starts_with("__MACOSX") {
        return false;
    }
    if name.contains("__MACOSX/") || name.contains("__MACOSX\\") {
        return false;
    }
    matches!(
        lower_ext(name).as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "avif" | "gif" | "bmp" | "jfif"
    )
}

pub fn is_archive_or_pdf_name(name: &str) -> bool {
    matches!(lower_ext(name).as_str(), "cbz" | "zip" | "cbr" | "rar" | "cb7" | "7z" | "pdf")
}

pub fn format_from_name(name: &str) -> Option<&'static str> {
    match lower_ext(name).as_str() {
        "cbz" | "zip" => Some("cbz"),
        "cbr" | "rar" => Some("cbr"),
        "cb7" | "7z" => Some("cb7"),
        "pdf" => Some("pdf"),
        _ => None,
    }
}

pub fn get_mime_type(name: &str) -> &'static str {
    match lower_ext(name).as_str() {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

/// Natural, case-insensitive ordering ("page2" < "page10").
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
                let la = ca.to_lowercase().next().unwrap_or(ca);
                let lb = cb.to_lowercase().next().unwrap_or(cb);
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
        #[cfg(not(target_os = "android"))]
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
                    if is_comic_info_name(&name) && comic_idx.is_none() {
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
            if !entry.is_directory() && is_comic_info_name(entry.name()) {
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

#[cfg(not(target_os = "android"))]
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
            if !header.entry().is_directory() && is_comic_info_name(&name) {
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
        "folder" => {
            // Page names come from our own directory listing; still refuse anything that escapes the folder.
            let rel = Path::new(page_name);
            if rel.is_absolute() || rel.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
                return None;
            }
            fs::read(Path::new(target_path).join(rel)).ok()
        }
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
        #[cfg(not(target_os = "android"))]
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

#[derive(Debug, Default, Clone)]
pub struct ParsedComicInfo {
    pub title: Option<String>,
    pub series: Option<String>,
    pub number: Option<String>,
    pub volume: Option<String>,
    pub summary: Option<String>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub inker: Option<String>,
    pub publisher: Option<String>,
    pub year: Option<i64>,
    pub genres: Vec<String>,
    pub tags: Vec<String>,
    pub age_rating: Option<String>,
    pub web: Option<String>,
    /// True when <Manga> says the book reads right-to-left ("Yes", "YesAndRightToLeft", "RightToLeft").
    pub manga: bool,
}

fn split_list(val: &str) -> Vec<String> {
    val.split([',', ';', '|'])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn parse_comic_info(xml: &str) -> Option<ParsedComicInfo> {
    let doc = roxmltree::Document::parse(xml.trim_start_matches('\u{feff}')).ok()?;
    let root = doc.root_element();
    if root.tag_name().name() != "ComicInfo" {
        return None;
    }
    let mut info = ParsedComicInfo::default();
    for node in root.children().filter(|n| n.is_element()) {
        let Some(val) = node.text().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else {
            continue;
        };
        match node.tag_name().name() {
            "Title" => info.title = Some(val),
            "Series" => info.series = Some(val),
            "Number" => info.number = Some(val),
            "Volume" => info.volume = Some(val),
            "Summary" => info.summary = Some(val),
            "Writer" => info.writer = Some(val),
            "Penciller" => info.penciller = Some(val),
            "Inker" => info.inker = Some(val),
            "Publisher" => info.publisher = Some(val),
            "Year" => info.year = leading_int(&val),
            "Genre" => info.genres = split_list(&val),
            "Tags" => info.tags = split_list(&val),
            "AgeRating" => info.age_rating = Some(val),
            "Web" => info.web = Some(val),
            "Manga" => {
                let lower = val.to_lowercase();
                info.manga = lower.contains("yes") || lower == "righttoleft";
            }
            _ => {}
        }
    }
    Some(info)
}

/// parseInt()-style: leading integer of the string, if any.
fn leading_int(s: &str) -> Option<i64> {
    let t = s.trim();
    let end = t
        .char_indices()
        .take_while(|(i, c)| c.is_ascii_digit() || (*i == 0 && (*c == '-' || *c == '+')))
        .map(|(i, c)| i + c.len_utf8())
        .last()?;
    t[..end].parse().ok()
}

// ==================== VOLUME / CHAPTER NUMBER PARSING ====================

static RE_VOL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\b(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)").unwrap());
static RE_CH: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(?:\b(?:ch(?:apter)?\.?\s*|c)|#)(\d+(?:\.\d+)?)").unwrap());
static RE_CH_EP: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:\b(?:ch(?:apter)?\.?\s*|ep(?:isode)?\.?\s*|c)|#)(\d+(?:\.\d+)?)").unwrap());
static RE_BRACKET_TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[[^\]]*\]|\([^)]*\)").unwrap());
static RE_NUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"\d+(?:\.\d+)?").unwrap());
static RE_MEDIA_EXT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(cbz|zip|cbr|rar|cb7|7z|pdf)$").unwrap());
static RE_IMAGE_EXT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(jpg|jpeg|png|webp|avif|gif|bmp|jfif)$").unwrap());
static RE_WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VolCh {
    pub number: Option<f64>,
    pub volume: Option<f64>,
}

fn parse_vol_ch(clean: &str, with_episode: bool) -> VolCh {
    let vol_match = RE_VOL.captures(clean);
    let ch_re: &Regex = if with_episode { &RE_CH_EP } else { &RE_CH };
    let volume = vol_match.as_ref().and_then(|c| c.get(1)).and_then(|m| m.as_str().parse::<f64>().ok());
    let mut number = ch_re.captures(clean).and_then(|c| c.get(1)).and_then(|m| m.as_str().parse::<f64>().ok());
    if number.is_none() {
        // Strip the volume token and bracketed tags (years/resolutions/groups) before taking the last standalone number
        let no_vol = match vol_match.as_ref().and_then(|c| c.get(0)) {
            Some(m) => format!("{} {}", &clean[..m.start()], &clean[m.end()..]),
            None => clean.to_string(),
        };
        let stripped = RE_BRACKET_TAGS.replace_all(&no_vol, " ");
        number = RE_NUM.find_iter(&stripped).last().and_then(|m| m.as_str().parse::<f64>().ok());
    }
    VolCh {
        number: number.filter(|n| n.is_finite()),
        volume: volume.filter(|n| n.is_finite()),
    }
}

/// Chapter / volume numbers from a chapter file or folder name ("Vol 2 Ch 03.cbz", "012").
pub fn parse_chapter_number(name: &str) -> VolCh {
    parse_vol_ch(&RE_MEDIA_EXT.replace(name, ""), false)
}

fn parse_slice_vol_and_ch(raw: &str) -> VolCh {
    parse_vol_ch(&RE_IMAGE_EXT.replace(raw, "").replace('_', " "), true)
}

/// "My_Series  v2.cbz" -> "My Series v2"
pub fn clean_title(raw_name: &str) -> String {
    let without_ext = RE_MEDIA_EXT.replace(raw_name, "");
    RE_WS.replace_all(&without_ext.replace('_', " "), " ").trim().to_string()
}

/// Formats like JavaScript's number-to-string: 2 -> "2", 2.5 -> "2.5".
pub fn fmt_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

// ==================== IN-ARCHIVE CHAPTER DETECTION ====================

#[derive(Debug, Clone, PartialEq)]
pub struct VirtualChapterSlice {
    pub sub_key: String,
    pub title: String,
    pub number: Option<f64>,
    pub volume: Option<f64>,
    pub page_start: i64,
    /// Exclusive.
    pub page_end: i64,
    pub page_count: i64,
}

static RE_SHORTHAND_LABEL: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)^(?:v(?:ol(?:ume)?)?\.?\s*\d+(?:\.\d+)?[\s\-._]*)?(?:ch(?:apter)?|ep(?:isode)?|c)\.?\s*\d+(?:\.\d+)?$").unwrap()
});
static RE_FN_VOL_CH: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)[\s\-._]*(?:ch(?:apter)?\.?\s*|c)(\d+(?:\.\d+)?)(?:[\s\-._p]|$)").unwrap()
});
static RE_FN_CH: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(chapter|chap|ch|episode|ep|c)\.?\s*(\d+(?:\.\d+)?)(?:[\s\-._p]|$)").unwrap()
});
static RE_FN_NUM_PAIR: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^(\d{1,4}(?:\.\d+)?)[-_](\d{1,4})$").unwrap()
});
static RE_PURE_NUM_LABEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{1,5}(?:\.\d+)?$").unwrap());
static RE_PAREN_GROUP: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\d{1,5}(?:\.\d+)?)\s*\((\d{1,5})\)$").unwrap());
static RE_OS_COPY_SUFFIX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:\s*-\s*copy(?:\s*\(\d+\))?|\s*\(copy(?:\s+\d+)?\))+$").unwrap()
});

fn strip_os_copy_suffix(stem: &str) -> &str {
    let trimmed = stem.trim();
    if let Some(m) = RE_OS_COPY_SUFFIX.find(trimmed) {
        trimmed[..m.start()].trim_end()
    } else {
        trimmed
    }
}

fn normalize_chapter_label(raw: &str) -> String {
    let cleaned = RE_WS.replace_all(&raw.replace('_', " "), " ").trim().to_string();
    if RE_PURE_NUM_LABEL.is_match(&cleaned) {
        if let Ok(n) = cleaned.parse::<f64>() {
            return format!("Chapter {}", fmt_num(n));
        }
    }
    // Expand shorthand like "ch02" / "c03" into "Chapter 2" / "Vol 1 · Chapter 2"
    if RE_SHORTHAND_LABEL.is_match(&cleaned) {
        let parsed = parse_slice_vol_and_ch(&cleaned);
        let ch_label = match parsed.number {
            Some(n) => format!("Chapter {}", fmt_num(n)),
            None => cleaned.clone(),
        };
        return match parsed.volume {
            Some(v) => format!("Vol {} · {}", fmt_num(v), ch_label),
            None => ch_label,
        };
    }
    cleaned
}

fn file_stem(page_path: &str) -> &str {
    let base = base_name(page_path);
    match base.rfind('.') {
        Some(idx) if idx > 0 => &base[..idx],
        _ => base,
    }
}

fn clean_page_stem(page_path: &str) -> &str {
    strip_os_copy_suffix(file_stem(page_path))
}

struct FilenameKey {
    key: String,
    title: String,
    number: Option<f64>,
    volume: Option<f64>,
}

/// Explicit chapter tokens in a page file name: ch01_001, ch. 2 - 03, chapter_03_p01, v01c02_004, ep02-01
fn extract_filename_chapter_key(page_path: &str) -> Option<FilenameKey> {
    let stem = clean_page_stem(page_path);
    if let Some(c) = RE_FN_VOL_CH.captures(stem) {
        let vol: f64 = c.get(1)?.as_str().parse().ok()?;
        let ch: f64 = c.get(2)?.as_str().parse().ok()?;
        return Some(FilenameKey {
            key: format!("v{}c{}", fmt_num(vol), fmt_num(ch)),
            title: format!("Vol {} · Chapter {}", fmt_num(vol), fmt_num(ch)),
            volume: Some(vol),
            number: Some(ch),
        });
    }
    if let Some(c) = RE_FN_CH.captures(stem) {
        let ch: f64 = c.get(2)?.as_str().parse().ok()?;
        let word = if c.get(1)?.as_str().to_lowercase().starts_with("ep") { "Episode" } else { "Chapter" };
        return Some(FilenameKey {
            key: format!("{}-{}", word.to_lowercase(), fmt_num(ch)),
            title: format!("{} {}", word, fmt_num(ch)),
            volume: None,
            number: Some(ch),
        });
    }
    if let Some(c) = RE_FN_NUM_PAIR.captures(stem) {
        let ch: f64 = c.get(1)?.as_str().parse().ok()?;
        return Some(FilenameKey {
            key: format!("num-{}", fmt_num(ch)),
            title: format!("Chapter {}", fmt_num(ch)),
            volume: None,
            number: Some(ch),
        });
    }
    None
}

struct Group {
    key: String,
    start: usize,
    end: usize,
}

fn group_runs<'a>(keys: impl Iterator<Item = (usize, &'a str)>) -> Vec<Group> {
    let mut groups: Vec<Group> = Vec::new();
    for (i, key) in keys {
        match groups.last_mut() {
            Some(last) if last.key == key => last.end = i + 1,
            _ => groups.push(Group { key: key.to_string(), start: i, end: i + 1 }),
        }
    }
    groups
}

fn keys_are_unique(groups: &[Group]) -> bool {
    let unique: HashSet<&str> = groups.iter().map(|g| g.key.as_str()).collect();
    unique.len() == groups.len()
}

/// Detects whether one archive or folder's sorted page list bundles several chapters, via
/// subfolders ("Chapter 01/001.jpg"), parenthesized chapter+page ("01 (1).jpg", "001 (1).jpg"),
/// or explicit filename prefixes ("ch01_001.jpg").
/// Pure sequential pages ("001.jpg", "01.jpg", "1.jpg") and ambiguous layouts always return None
/// (one single chapter).
pub fn detect_chapters_in_page_list(pages: &[String]) -> Option<Vec<VirtualChapterSlice>> {
    if pages.len() < 2 {
        return None;
    }

    // Strategy A: subfolder grouping inside the archive / folder
    let norm_dirs: Vec<Vec<&str>> = pages
        .iter()
        .map(|p| {
            let parts: Vec<&str> = p.split(['\\', '/']).filter(|s| !s.is_empty()).collect();
            if parts.len() > 1 {
                parts[..parts.len() - 1].to_vec()
            } else {
                Vec::new()
            }
        })
        .collect();
    let dir_set: HashSet<String> = norm_dirs.iter().map(|d| d.join("/")).collect();

    if dir_set.len() >= 2 {
        // Strip common leading wrapper folder(s), e.g. "MyManga/Ch 1/01.jpg" -> "Ch 1"
        let mut common_len = 0usize;
        if norm_dirs.iter().all(|d| !d.is_empty()) {
            let first = &norm_dirs[0];
            while common_len < first.len() {
                let token = first[common_len];
                if norm_dirs.iter().all(|d| d.len() > common_len && d[common_len] == token) {
                    common_len += 1;
                } else {
                    break;
                }
            }
        }

        let rel_keys: Vec<String> = norm_dirs
            .iter()
            .map(|d| d.get(common_len..).map(|r| r.join("/")).unwrap_or_default())
            .collect();
        let groups = group_runs(rel_keys.iter().enumerate().map(|(i, k)| (i, k.as_str())));

        let substantive = groups.iter().filter(|g| g.end - g.start >= 2).count();
        let min_len = if substantive >= 2 { 2 } else { 1 };
        if groups.len() >= 2 && keys_are_unique(&groups) {
            let slices: Vec<VirtualChapterSlice> = groups
                .iter()
                .filter(|g| g.end - g.start >= min_len)
                .map(|g| {
                    let label = if g.key.is_empty() {
                        "Prologue / Cover".to_string()
                    } else {
                        normalize_chapter_label(&g.key.replace('/', " · "))
                    };
                    let parsed = parse_slice_vol_and_ch(if g.key.is_empty() { &label } else { &g.key });
                    VirtualChapterSlice {
                        sub_key: format!("dir:{}", if g.key.is_empty() { "root" } else { &g.key }),
                        title: label,
                        number: parsed.number,
                        volume: parsed.volume,
                        page_start: g.start as i64,
                        page_end: g.end as i64,
                        page_count: (g.end - g.start) as i64,
                    }
                })
                .collect();
            if slices.len() >= 2 {
                return Some(slices);
            }
        }
    }

    // Guard: pure sequential page numbers ("001.jpg", "01.jpg", "1.jpg") are ALWAYS one chapter.
    let pure_seq_count = pages
        .iter()
        .filter(|p| RE_PURE_NUM_LABEL.is_match(clean_page_stem(p)))
        .count();
    if pure_seq_count * 10 >= pages.len() * 6 {
        return None;
    }

    // Strategy B: batch-numbered chapter+page pairs, e.g. "01 (1).jpg", "001 (2).webp", "02 (1).jpg"
    let paren: Vec<Option<f64>> = pages
        .iter()
        .map(|p| {
            RE_PAREN_GROUP
                .captures(clean_page_stem(p))
                .and_then(|c| c.get(1))
                .and_then(|m| m.as_str().parse::<f64>().ok())
        })
        .collect();
    let paren_matched = paren.iter().filter(|m| m.is_some()).count();
    if paren_matched >= 2 && paren_matched * 10 >= pages.len() * 8 {
        let keys: Vec<Option<String>> = paren.iter().map(|m| m.map(fmt_num)).collect();
        let groups = group_runs(keys.iter().enumerate().filter_map(|(i, k)| k.as_deref().map(|k| (i, k))));
        if groups.len() >= 2 && keys_are_unique(&groups) {
            return Some(
                groups
                    .iter()
                    .map(|g| VirtualChapterSlice {
                        sub_key: format!("num:{}", g.key),
                        title: format!("Chapter {}", g.key),
                        number: paren[g.start],
                        volume: None,
                        page_start: g.start as i64,
                        page_end: g.end as i64,
                        page_count: (g.end - g.start) as i64,
                    })
                    .collect(),
            );
        }
    }

    // Strategy C: explicit filename chapter prefixes inside a flat archive (ch01_001.jpg, ch02_001.jpg)
    let extracted: Vec<Option<FilenameKey>> = pages.iter().map(|p| extract_filename_chapter_key(p)).collect();
    let matched = extracted.iter().filter(|e| e.is_some()).count();
    if matched >= 2 && matched * 10 >= pages.len() * 7 {
        let groups = group_runs(
            extracted
                .iter()
                .enumerate()
                .filter_map(|(i, e)| e.as_ref().map(|k| (i, k.key.as_str()))),
        );
        if groups.len() >= 2 && keys_are_unique(&groups) {
            return Some(
                groups
                    .iter()
                    .filter_map(|g| {
                        let info = extracted[g.start].as_ref()?;
                        Some(VirtualChapterSlice {
                            sub_key: format!("fn:{}", g.key),
                            title: info.title.clone(),
                            number: info.number,
                            volume: info.volume,
                            page_start: g.start as i64,
                            page_end: g.end as i64,
                            page_count: (g.end - g.start) as i64,
                        })
                    })
                    .collect(),
            );
        }
    }

    None
}

/// The page names a chapter actually covers: the whole list, or its [page_start, page_end) slice.
pub fn slice_chapter_pages(all: &[String], page_start: Option<i64>, page_end: Option<i64>) -> &[String] {
    match (page_start, page_end) {
        (Some(s), Some(e)) => {
            let start = (s.max(0) as usize).min(all.len());
            let end = (e.max(0) as usize).clamp(start, all.len());
            &all[start..end]
        }
        _ => all,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn natural_order() {
        let mut v = names(&["page10.jpg", "page2.jpg", "Page1.jpg"]);
        v.sort_by(|a, b| nat_cmp(a, b));
        assert_eq!(v, names(&["Page1.jpg", "page2.jpg", "page10.jpg"]));
    }

    #[test]
    fn chapter_numbers() {
        assert_eq!(parse_chapter_number("Chapter 01 - Iron Clouds"), VolCh { number: Some(1.0), volume: None });
        assert_eq!(parse_chapter_number("Vol 2 Ch 03.cbz"), VolCh { number: Some(3.0), volume: Some(2.0) });
        assert_eq!(parse_chapter_number("Volume 2 Chapter 3"), VolCh { number: Some(3.0), volume: Some(2.0) });
        assert_eq!(parse_chapter_number("012 [Group]").number, Some(12.0));
        assert_eq!(parse_chapter_number("Issue 01.pdf").number, Some(1.0));
        assert_eq!(parse_chapter_number("My Manga (2024) - 012 [Digital].cbz"), VolCh { number: Some(12.0), volume: None });
        assert_eq!(parse_chapter_number("Naruto c007.cbz"), VolCh { number: Some(7.0), volume: None });
        assert_eq!(parse_chapter_number("Extras"), VolCh { number: None, volume: None });
    }

    #[test]
    fn titles_are_cleaned() {
        assert_eq!(clean_title("My_Series  v2.cbz"), "My Series v2");
        assert_eq!(clean_title("Episode 01.cb7"), "Episode 01");
    }

    #[test]
    fn detects_subfolder_chapters() {
        let pages = names(&["Book/Ch 01/1.jpg", "Book/Ch 01/2.jpg", "Book/Ch 02/1.jpg", "Book/Ch 02/2.jpg"]);
        let slices = detect_chapters_in_page_list(&pages).expect("two chapters");
        assert_eq!(slices.len(), 2);
        assert_eq!(slices[0].sub_key, "dir:Ch 01");
        assert_eq!(slices[0].title, "Chapter 1");
        assert_eq!((slices[1].page_start, slices[1].page_end, slices[1].page_count), (2, 4, 2));
    }

    #[test]
    fn detects_filename_prefix_chapters() {
        let pages = names(&["ch01_001.jpg", "ch01_002.jpg", "ch02_001.jpg", "ch02_002.jpg"]);
        let slices = detect_chapters_in_page_list(&pages).expect("two chapters");
        assert_eq!(slices[0].sub_key, "fn:chapter-1");
        assert_eq!(slices[1].title, "Chapter 2");

        let c_pages = names(&["c001_001.jpg", "c001_002.jpg", "c002_001.jpg", "c002_002.jpg"]);
        let c_slices = detect_chapters_in_page_list(&c_pages).expect("c-prefix chapters");
        assert_eq!((c_slices[0].number, c_slices[1].number), (Some(1.0), Some(2.0)));

        let pair_pages = names(&["001-001.jpg", "001-002.jpg", "002-001.jpg", "002-002.jpg"]);
        let pair_slices = detect_chapters_in_page_list(&pair_pages).expect("numeric pair chapters");
        assert_eq!((pair_slices[0].number, pair_slices[1].number), (Some(1.0), Some(2.0)));
    }

    #[test]
    fn detects_paren_groups_and_ignores_single_chapter() {
        let pages = names(&["001 (1).jpg", "001 (2).jpg", "002 (1).jpg", "002 (2).jpg"]);
        let slices = detect_chapters_in_page_list(&pages).expect("two chapters");
        assert_eq!(slices[1].sub_key, "num:2");

        // 2-digit chapters with OS duplicate suffix
        let copy_pages = names(&["01 (1).jpg", "01 (2) - Copy.jpg", "02 (1).jpg", "02 (2).jpg"]);
        let copy_slices = detect_chapters_in_page_list(&copy_pages).expect("two chapters with copy suffix");
        assert_eq!(copy_slices.len(), 2);
        assert_eq!((copy_slices[0].number, copy_slices[1].number), (Some(1.0), Some(2.0)));

        // Sequential pages (padded and unpadded) are ALWAYS one single chapter
        let single = names(&["001.jpg", "002.jpg", "003.jpg", "004.jpg", "005.jpg"]);
        assert!(detect_chapters_in_page_list(&single).is_none());
        let unpadded = names(&["1.jpg", "2.jpg", "3.jpg", "5.jpg"]);
        assert!(detect_chapters_in_page_list(&unpadded).is_none());
    }

    #[test]
    fn comic_info_fields() {
        let xml = "<?xml version=\"1.0\"?><ComicInfo><Series>S</Series><Genre>Action; Drama|Sci-Fi</Genre><Manga>YesAndRightToLeft</Manga><Year>2024</Year><AgeRating>Teen</AgeRating></ComicInfo>";
        let ci = parse_comic_info(xml).unwrap();
        assert_eq!(ci.series.as_deref(), Some("S"));
        assert_eq!(ci.genres, names(&["Action", "Drama", "Sci-Fi"]));
        assert!(ci.manga);
        assert_eq!(ci.year, Some(2024));
        assert_eq!(ci.age_rating.as_deref(), Some("Teen"));
    }

    #[test]
    fn page_slices_use_exclusive_end() {
        let all = names(&["a", "b", "c", "d"]);
        assert_eq!(slice_chapter_pages(&all, Some(1), Some(3)), &all[1..3]);
        assert_eq!(slice_chapter_pages(&all, None, None), &all[..]);
        assert_eq!(slice_chapter_pages(&all, Some(3), Some(99)), &all[3..]);
    }
}
