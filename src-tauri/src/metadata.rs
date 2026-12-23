//! Online metadata lookup for local series. A faithful port of v1 electron/metadata.ts:
//! numeric gallery codes are resolved directly, everything else is matched by title on AniList
//! and MangaDex and only accepted when the titles are actually similar.

use crate::models::{MetadataPreviewResult, SeriesMetadataUpdate};
use crate::util::{anilist_rating, get_json, object_strings, post_json, strip_html, title_similarity, unique_in_order, with_query};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};

const TIMEOUT_MS: u64 = 9_000;
const GALLERY_API: &str = "https://nhentai.net/api/v2";

static RE_MEDIA_EXT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(cbz|zip|cbr|rar|cb7|7z|pdf)$").unwrap());
static RE_SQUARE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[[^\]]*\]").unwrap());
static RE_CURLY: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{[^}]*\}").unwrap());
static RE_EQUALS: Lazy<Regex> = Lazy::new(|| Regex::new(r"=[^=]*=").unwrap());
static RE_PARENS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\([^)]*\)").unwrap());
static RE_WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static RE_EDITION_WORDS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"(?i)\b(?:collection|omnibus|complete|anthology|digital|uncensored|official|colored|full\s*color|raw|vol(?:ume)?\.?\s*\d+(?:\s*-\s*\d+)?|(?:ch(?:apter|ap)?|ep(?:isode)?|part)\.?\s*\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?|v\d+|c\d+)\b",
    )
    .unwrap()
});
static RE_HASH_CH: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(?:^|\s)#\d+(?:\s*-\s*\d+)?\b").unwrap());
static RE_CODE_ONLY: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\s\[\]()&#,+\-_0-9]+$").unwrap());
static RE_CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b(\d{4,8})\b").unwrap());
static RE_BRACKET_CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?:[\[(#](\d{4,8})[\])]?|#(\d{4,8})\b)").unwrap());
static RE_WORD_START: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?-u:\b)[a-z]").unwrap());
static RE_LOOKS_ADULT: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)\b(doujin|doujins|hentai|nsfw|r-?18)\b|\b18\+").unwrap());

fn collapse_ws(s: &str) -> String {
    RE_WS.replace_all(s, " ").trim().to_string()
}

fn capitalize_words(s: &str) -> String {
    RE_WORD_START.replace_all(s, |c: &regex::Captures<'_>| c[0].to_uppercase()).to_string()
}

fn clean_gallery_title(raw: &str) -> String {
    let s = RE_SQUARE.replace_all(raw, " ");
    let s = RE_CURLY.replace_all(&s, " ");
    let s = RE_EQUALS.replace_all(&s, " ");
    collapse_ws(&s)
}

/// True for titles made only of digits and separators (e.g. "313521", "473755 & 506935").
pub fn is_code_only_title(title: &str) -> bool {
    RE_CODE_ONLY.is_match(title.trim())
}

/// Cleans a local folder / archive title for a title search. Returns (query, full_clean).
pub fn clean_search_query(raw_title: &str) -> (String, String) {
    let without_ext = RE_MEDIA_EXT.replace(raw_title, "");
    let s = RE_SQUARE.replace_all(&without_ext, " ");
    let s = RE_CURLY.replace_all(&s, " ");
    let mut normalized = s.replace('_', " ");
    if normalized.matches('.').count() >= 2 {
        normalized = normalized.replace('.', " ");
    }
    let full_clean = collapse_ws(&normalized);
    let q = RE_PARENS.replace_all(&full_clean, " ");
    let q = RE_HASH_CH.replace_all(&q, " ");
    let query = collapse_ws(&RE_EDITION_WORDS.replace_all(&q, " "));
    let query = query.trim_matches(|c: char| c == '-' || c == '·' || c.is_whitespace()).to_string();
    (if query.is_empty() { full_clean.clone() } else { query }, full_clean)
}

/// Extracts 4–8 digit numeric gallery codes from a title or file name
/// ("313521" -> ["313521"], "1234" -> ["1234"], "12345678" -> ["12345678"],
/// "473755 & 506935" -> both, "Some Title [313521]" -> ["313521"]).
/// Publication years like "My Manga (2024)" are excluded unless code-only.
pub fn extract_gallery_codes(title: &str) -> Vec<String> {
    let replaced = RE_MEDIA_EXT.replace(title, "");
    let cleaned = replaced.trim();
    let is_code_only = RE_CODE_ONLY.is_match(cleaned);
    let mut codes: Vec<String> = if is_code_only {
        RE_CODE.captures_iter(cleaned).map(|c| c[1].to_string()).collect()
    } else {
        RE_BRACKET_CODE
            .captures_iter(cleaned)
            .filter_map(|c| c.get(1).or_else(|| c.get(2)).map(|m| m.as_str().to_string()))
            .filter(|code| {
                // Avoid mistaking "(2024)" in "Manga Title (2024)" for a 4-digit gallery ID
                if code.len() == 4 {
                    if let Ok(y) = code.parse::<i64>() {
                        if (1970..=2035).contains(&y) && cleaned.contains(&format!("({code})")) {
                            return false;
                        }
                    }
                }
                true
            })
            .collect()
    };
    if codes.is_empty() {
        // Also match standalone 5-8 digit IDs unless preceded by Chapter/Vol/Episode/Page markers
        for cap in RE_CODE.captures_iter(cleaned) {
            let m = cap.get(1).unwrap();
            let prefix = cleaned[..m.start()].trim_end().to_lowercase();
            let is_ch_num = ["ch", "ch.", "chap", "chapter", "vol", "vol.", "volume", "ep", "ep.", "episode", "page", "p"]
                .iter()
                .any(|w| prefix.ends_with(w));
            if m.as_str().len() >= 5 && !is_ch_num {
                codes.push(m.as_str().to_string());
            }
        }
    }
    unique_in_order(codes).into_iter().take(4).collect()
}

struct GalleryInfo {
    id: i64,
    display_title: String,
    alt_titles: Vec<String>,
    artists: Vec<String>,
    groups: Vec<String>,
    parodies: Vec<String>,
    characters: Vec<String>,
    categories: Vec<String>,
    languages: Vec<String>,
    tags: Vec<String>,
    cover_url: Option<String>,
    year: Option<i64>,
    pages: i64,
}

/// Civil year (UTC) of a unix timestamp in seconds.
fn utc_year(unix_secs: i64) -> i64 {
    let days = unix_secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let month_index = (5 * doy + 2) / 153;
    yoe + era * 400 + if month_index >= 10 { 1 } else { 0 }
}

fn parse_gallery(g: &Value) -> Option<GalleryInfo> {
    let id = g.get("id").and_then(Value::as_i64).filter(|id| *id != 0)?;
    let by_type = |kind: &str| -> Vec<String> {
        g.get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|t| t.get("type").and_then(Value::as_str) == Some(kind))
            .filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_string))
            .collect()
    };
    let title_of = |key: &str| g.pointer(&format!("/title/{key}")).and_then(Value::as_str).filter(|s| !s.is_empty());
    let pretty = title_of("pretty").map(str::to_string);
    let english = title_of("english").map(str::to_string);
    let japanese = title_of("japanese").map(str::to_string);
    let raw_title = pretty
        .clone()
        .or_else(|| english.clone())
        .or_else(|| japanese.clone())
        .unwrap_or_else(|| format!("#{id}"));
    let cleaned = clean_gallery_title(&raw_title);
    let display_title = if cleaned.is_empty() { raw_title } else { cleaned };
    let alt_titles = unique_in_order(
        [english, japanese, pretty]
            .into_iter()
            .flatten()
            .filter(|t| !t.eq_ignore_ascii_case(&display_title)),
    );
    let cover_url = g
        .get("cover")
        .and_then(Value::as_str)
        .or_else(|| g.get("thumbnail").and_then(Value::as_str))
        .map(|s| {
            if s.starts_with("http") {
                s.to_string()
            } else {
                format!("https://t3.nhentai.net/{}", s.trim_start_matches('/'))
            }
        });
    let year = g
        .get("upload_date")
        .and_then(Value::as_i64)
        .filter(|t| *t != 0)
        .map(utc_year)
        .filter(|y| *y > 1970 && *y < 2100);
    let cap = |v: Vec<String>| -> Vec<String> { v.iter().map(|s| capitalize_words(s)).collect() };
    Some(GalleryInfo {
        id,
        display_title,
        alt_titles,
        artists: cap(by_type("artist")),
        groups: cap(by_type("group")),
        parodies: cap(by_type("parody").into_iter().filter(|p| p != "original").collect()),
        characters: cap(by_type("character")),
        categories: cap(by_type("category")),
        languages: cap(by_type("language").into_iter().filter(|l| l != "translated").collect()),
        tags: cap(by_type("tag").into_iter().take(18).collect()),
        cover_url,
        year,
        pages: g.get("num_pages").and_then(Value::as_i64).unwrap_or(0),
    })
}

fn build_gallery_synopsis(list: &[GalleryInfo]) -> String {
    if let [info] = list {
        let mut parts: Vec<String> = Vec::new();
        let kind = if info.categories.is_empty() { "Doujinshi".to_string() } else { info.categories.join(", ") };
        let mut lead = format!("{kind} (#{})", info.id);
        if !info.parodies.is_empty() {
            lead.push_str(&format!(" based on {}", info.parodies.join(", ")));
        }
        if !info.artists.is_empty() {
            lead.push_str(&format!(" by {}", info.artists.join(", ")));
        }
        if !info.groups.is_empty() {
            lead.push_str(&format!(" ({})", info.groups.join(", ")));
        }
        parts.push(format!("{lead}."));
        let mut meta: Vec<String> = Vec::new();
        if !info.languages.is_empty() {
            meta.push(format!("Language: {}", info.languages.join(", ")));
        }
        if info.pages > 0 {
            meta.push(format!("{} pages", info.pages));
        }
        if let Some(y) = info.year {
            meta.push(format!("Released {y}"));
        }
        if !meta.is_empty() {
            parts.push(meta.join(" • "));
        }
        if !info.tags.is_empty() {
            let shown: Vec<&str> = info.tags.iter().take(12).map(String::as_str).collect();
            parts.push(format!("Tags: {}.", shown.join(", ")));
        }
        return parts.join("\n\n");
    }

    // Compound gallery codes (e.g. "473755 & 506935")
    let mut lines = vec!["Bundled collection containing:".to_string()];
    for info in list {
        let by = if info.artists.is_empty() { String::new() } else { format!(" by {}", info.artists.join(", ")) };
        let pg = if info.pages > 0 { format!(" ({}p)", info.pages) } else { String::new() };
        lines.push(format!("• {} [#{}]{by}{pg}", info.display_title, info.id));
    }
    let all_tags = unique_in_order(list.iter().flat_map(|i| i.tags.iter().cloned()));
    if !all_tags.is_empty() {
        lines.push(String::new());
        let shown: Vec<&str> = all_tags.iter().take(14).map(String::as_str).collect();
        lines.push(format!("Tags: {}.", shown.join(", ")));
    }
    lines.join("\n")
}

fn ok_result(source: &str, matched_title: String, metadata: SeriesMetadataUpdate) -> MetadataPreviewResult {
    MetadataPreviewResult {
        ok: true,
        source: Some(source.to_string()),
        external_id: metadata.external_id.clone(),
        matched_title: Some(matched_title),
        cover_url: None,
        metadata: Some(metadata),
        message: None,
    }
}

fn failure(message: String) -> MetadataPreviewResult {
    MetadataPreviewResult {
        ok: false,
        source: None,
        external_id: None,
        matched_title: None,
        cover_url: None,
        metadata: None,
        message: Some(message),
    }
}

async fn fetch_gallery(http: &Client, code: &str) -> Option<Value> {
    get_json(http, &format!("{GALLERY_API}/galleries/{code}"), TIMEOUT_MS, 1).await
}

async fn lookup_gallery_codes(http: &Client, codes: &[String]) -> Option<MetadataPreviewResult> {
    let mut results: Vec<GalleryInfo> = Vec::new();
    for code in codes {
        let Ok(expected_id) = code.parse::<i64>() else { continue };
        if let Some(info) = fetch_gallery(http, code).await.as_ref().and_then(parse_gallery) {
            if info.id == expected_id {
                results.push(info);
            }
        }
    }
    let first = results.first()?;
    let artists = unique_in_order(results.iter().flat_map(|r| r.artists.iter().cloned())).join(", ");
    let groups = unique_in_order(results.iter().flat_map(|r| r.groups.iter().cloned())).join(", ");
    let genres: Vec<String> = unique_in_order(results.iter().flat_map(|r| r.categories.iter().chain(r.parodies.iter()).cloned()))
        .into_iter()
        .take(8)
        .collect();
    let tags: Vec<String> = unique_in_order(results.iter().flat_map(|r| r.tags.iter().cloned())).into_iter().take(18).collect();
    let alt_titles = unique_in_order(results.iter().flat_map(|r| r.alt_titles.iter().cloned()));
    let characters = unique_in_order(results.iter().flat_map(|r| r.characters.iter().cloned()));
    let language = unique_in_order(results.iter().flat_map(|r| r.languages.iter().cloned())).join(", ");
    let display_title = if results.len() == 1 {
        first.display_title.clone()
    } else {
        results.iter().map(|r| r.display_title.as_str()).collect::<Vec<_>>().join(" & ")
    };

    let mut res = ok_result(
        "nhentai",
        display_title.clone(),
        SeriesMetadataUpdate {
            title: Some(display_title),
            author: Some(if groups.is_empty() { artists.clone() } else { groups.clone() }),
            artist: Some(artists),
            publisher: Some(groups),
            year: Some(first.year),
            status: Some("completed".to_string()),
            synopsis: Some(build_gallery_synopsis(&results)),
            genres: Some(genres),
            tags: Some(tags),
            is_nsfw: Some(true),
            reading_direction: Some(Some("rtl".to_string())),
            metadata_source: Some("nhentai".to_string()),
            external_id: Some(first.id.to_string()),
            alt_titles: Some(alt_titles),
            characters: Some(characters),
            language: Some(language),
            ..Default::default()
        },
    );
    res.cover_url = first.cover_url.clone();
    res.external_id = Some(first.id.to_string());
    Some(res)
}

async fn search_gallery_by_title(http: &Client, query: &str, full_clean: &str) -> Option<MetadataPreviewResult> {
    let search = |q: &str| with_query(&format!("{GALLERY_API}/search"), &[("query", q.to_string()), ("page", "1".to_string())]);
    let candidates_of = |v: Option<Value>| -> Vec<Value> {
        v.and_then(|v| v.get("result").and_then(Value::as_array).cloned()).unwrap_or_default()
    };
    let primary = if full_clean.is_empty() { query } else { full_clean };
    let mut candidates = candidates_of(get_json(http, &search(primary), TIMEOUT_MS, 0).await);
    if candidates.is_empty() && !query.is_empty() && query != full_clean {
        candidates = candidates_of(get_json(http, &search(query), TIMEOUT_MS, 0).await);
    }

    let mut best: Option<(i64, f64)> = None;
    for c in candidates.iter().take(5) {
        let Some(id) = c.get("id").and_then(Value::as_i64) else { continue };
        let raw = c
            .get("english_title")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .or_else(|| c.get("japanese_title").and_then(Value::as_str))
            .unwrap_or("");
        let cand_title = clean_gallery_title(raw);
        let score = title_similarity(query, &cand_title).max(title_similarity(full_clean, &cand_title));
        if best.map(|b| score > b.1).unwrap_or(true) {
            best = Some((id, score));
        }
    }
    let (id, score) = best?;
    if score < 0.45 {
        return None;
    }
    lookup_gallery_codes(http, &[id.to_string()]).await
}

fn map_anilist_status(s: Option<&str>) -> &'static str {
    match s.unwrap_or("") {
        "RELEASING" => "ongoing",
        "FINISHED" => "completed",
        "HIATUS" => "hiatus",
        "CANCELLED" => "cancelled",
        _ => "unknown",
    }
}

fn map_mangadex_status(s: Option<&str>) -> &'static str {
    match s.unwrap_or("") {
        "ongoing" => "ongoing",
        "completed" => "completed",
        "hiatus" => "hiatus",
        "cancelled" => "cancelled",
        _ => "unknown",
    }
}

fn non_empty(s: String) -> Option<String> {
    Some(s).filter(|v| !v.is_empty())
}

async fn search_anilist(http: &Client, query: &str) -> Option<MetadataPreviewResult> {
    let gql = r#"query ($search: String) {
    Page(page: 1, perPage: 5) {
      media(search: $search, type: MANGA, sort: [SEARCH_MATCH]) {
        title { romaji english native }
        synonyms
        description(asHtml: false)
        averageScore
        status
        isAdult
        startDate { year }
        genres
        tags { name }
        staff(perPage: 8) { edges { role node { name { full } } } }
      }
    }
  }"#;
    let resp = post_json(
        http,
        "https://graphql.anilist.co",
        &json!({ "query": gql, "variables": { "search": query } }),
        TIMEOUT_MS,
        0,
    )
    .await?;
    let list = resp.pointer("/data/Page/media").and_then(Value::as_array)?;

    let mut best: Option<(&Value, f64, String)> = None;
    for item in list {
        let english = item.pointer("/title/english").and_then(Value::as_str).unwrap_or("");
        let romaji = item.pointer("/title/romaji").and_then(Value::as_str).unwrap_or("");
        let native = item.pointer("/title/native").and_then(Value::as_str).unwrap_or("");
        let mut score = title_similarity(query, english)
            .max(title_similarity(query, romaji))
            .max(title_similarity(query, native));
        for syn in item.get("synonyms").and_then(Value::as_array).into_iter().flatten() {
            if let Some(s) = syn.as_str() {
                score = score.max(title_similarity(query, s));
            }
        }
        let display = if !english.is_empty() {
            english
        } else if !romaji.is_empty() {
            romaji
        } else {
            native
        };
        if !display.is_empty() && best.as_ref().is_none_or(|b| score > b.1) {
            best = Some((item, score, display.to_string()));
        }
    }
    let (m, score, display_title) = best?;
    if score < 0.48 {
        return None;
    }

    let mut author = String::new();
    let mut artist = String::new();
    for edge in m.pointer("/staff/edges").and_then(Value::as_array).into_iter().flatten() {
        let role = edge.get("role").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let name = edge.pointer("/node/name/full").and_then(Value::as_str).unwrap_or("");
        if name.is_empty() {
            continue;
        }
        if author.is_empty() && (role.contains("story") || role.contains("original creator") || role.contains("author")) {
            author = name.to_string();
        }
        if artist.is_empty() && role.contains("art") {
            artist = name.to_string();
        }
    }
    if author.is_empty() && !artist.is_empty() {
        author = artist.clone();
    }

    let strings = |key: &str, name_key: Option<&str>, max: usize| -> Vec<String> {
        m.get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|x| match name_key {
                Some(k) => x.get(k).and_then(Value::as_str),
                None => x.as_str(),
            })
            .map(str::to_string)
            .take(max)
            .collect()
    };

    Some(ok_result(
        "anilist",
        display_title,
        SeriesMetadataUpdate {
            author: non_empty(author),
            artist: non_empty(artist),
            year: Some(m.pointer("/startDate/year").and_then(Value::as_i64)),
            status: Some(map_anilist_status(m.get("status").and_then(Value::as_str)).to_string()),
            synopsis: m.get("description").and_then(Value::as_str).filter(|d| !d.is_empty()).map(strip_html),
            genres: Some(strings("genres", None, 8)),
            tags: Some(strings("tags", Some("name"), 12)),
            rating: Some(anilist_rating(m.get("averageScore").and_then(Value::as_f64))),
            is_nsfw: m.get("isAdult").and_then(Value::as_bool).filter(|a| *a),
            ..Default::default()
        },
    ))
}

async fn search_mangadex(http: &Client, query: &str) -> Option<MetadataPreviewResult> {
    let mut qs: Vec<(&str, String)> = vec![("title", query.to_string()), ("limit", "5".to_string())];
    for r in ["safe", "suggestive", "erotica", "pornographic"] {
        qs.push(("contentRating[]", r.to_string()));
    }
    qs.push(("includes[]", "author".to_string()));
    qs.push(("includes[]", "artist".to_string()));
    let data = get_json(http, &with_query("https://api.mangadex.org/manga", &qs), TIMEOUT_MS, 0).await?;

    let mut best: Option<(&Value, f64, String)> = None;
    for item in data.get("data").and_then(Value::as_array).into_iter().flatten() {
        let Some(attrs) = item.get("attributes") else { continue };
        let mut titles = object_strings(attrs.get("title"));
        for alt in attrs.get("altTitles").and_then(Value::as_array).into_iter().flatten() {
            titles.extend(object_strings(Some(alt)));
        }
        let main_title = attrs
            .pointer("/title/en")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| object_strings(attrs.get("title")).into_iter().next())
            .unwrap_or_default();
        let score = titles.iter().map(|t| title_similarity(query, t)).fold(0.0, f64::max);
        if best.as_ref().map(|b| score > b.1).unwrap_or(true) {
            best = Some((item, score, main_title));
        }
    }
    let (item, score, title) = best?;
    if score < 0.45 {
        return None;
    }

    let attrs = item.get("attributes")?;
    let rel_name = |kind: &str| -> String {
        item.get("relationships")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .find(|r| r.get("type").and_then(Value::as_str) == Some(kind))
            .and_then(|r| r.pointer("/attributes/name"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let desc = attrs
        .pointer("/description/en")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| object_strings(attrs.get("description")).into_iter().next())
        .unwrap_or_default();
    let mut genres = Vec::new();
    let mut tags = Vec::new();
    for t in attrs.get("tags").and_then(Value::as_array).into_iter().flatten() {
        let Some(name) = t.pointer("/attributes/name/en").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
            continue;
        };
        if t.pointer("/attributes/group").and_then(Value::as_str) == Some("genre") {
            genres.push(name.to_string());
        } else {
            tags.push(name.to_string());
        }
    }
    genres.truncate(8);
    tags.truncate(12);
    let rating = attrs.get("contentRating").and_then(Value::as_str).unwrap_or("");

    Some(ok_result(
        "mangadex",
        title,
        SeriesMetadataUpdate {
            author: non_empty(rel_name("author")),
            artist: non_empty(rel_name("artist")),
            year: Some(attrs.get("year").and_then(Value::as_i64)),
            status: Some(map_mangadex_status(attrs.get("status").and_then(Value::as_str)).to_string()),
            synopsis: non_empty(desc).map(|d| strip_html(&d)),
            genres: Some(genres),
            tags: Some(tags),
            is_nsfw: Some(rating == "pornographic" || rating == "erotica").filter(|n| *n),
            ..Default::default()
        },
    ))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompoundGalleryPart {
    pub id: i64,
    pub title: String,
    pub num_pages: i64,
}

/// If a file name holds 2+ numeric gallery codes (e.g. "625378 & 645646.pdf"), fetch each work's
/// real title and page count so the bundle can be split into its parts.
pub async fn fetch_compound_gallery_parts(http: &Client, title_or_path: &str) -> Option<Vec<CompoundGalleryPart>> {
    let base = title_or_path.rsplit(['\\', '/']).next().unwrap_or(title_or_path);
    let codes = extract_gallery_codes(base);
    if codes.len() < 2 {
        return None;
    }
    let mut parts = Vec::new();
    for code in &codes {
        let Some(g) = fetch_gallery(http, code).await else { continue };
        let Some(info) = parse_gallery(&g) else { continue };
        if info.pages > 0 {
            parts.push(CompoundGalleryPart { id: info.id, title: info.display_title, num_pages: info.pages });
        }
    }
    Some(parts).filter(|p| p.len() >= 2)
}

async fn search_comick(http: &Client, query: &str) -> Option<MetadataPreviewResult> {
    let url = with_query(
        "https://api.comick.dev/v1.0/search",
        &[("q", query.to_string()), ("limit", "5".into()), ("tachiyomi", "true".into())],
    );
    let list = get_json(http, &url, TIMEOUT_MS, 0).await?;
    let arr = list.as_array()?;
    let mut best: Option<(&Value, f64, String, String)> = None;
    for item in arr {
        let Some(title) = item.get("title").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
            continue;
        };
        let mut score = title_similarity(query, title);
        for alt in item.get("md_titles").and_then(Value::as_array).into_iter().flatten() {
            if let Some(t) = alt.get("title").and_then(Value::as_str) {
                score = score.max(title_similarity(query, t));
            }
        }
        let slug = item.get("slug").and_then(Value::as_str).unwrap_or("").to_string();
        if !slug.is_empty() && best.as_ref().is_none_or(|b| score > b.1) {
            best = Some((item, score, title.to_string(), slug));
        }
    }
    let (item, score, title, slug) = best?;
    if score < 0.50 {
        return None;
    }

    let detail = get_json(http, &format!("https://api.comick.dev/comic/{slug}?tachiyomi=true"), TIMEOUT_MS, 0).await;
    let comic = detail.as_ref().and_then(|d| d.get("comic")).unwrap_or(item);
    let join_names = |key: &str| -> String {
        detail
            .as_ref()
            .and_then(|d| d.get(key))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|x| x.get("name").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let status = match comic.get("status").and_then(Value::as_i64).unwrap_or(0) {
        1 => "ongoing",
        2 => "completed",
        3 => "cancelled",
        4 => "hiatus",
        _ => "unknown",
    };
    let content_rating = comic.get("content_rating").and_then(Value::as_str).unwrap_or("safe");
    let genres: Vec<String> = comic
        .get("md_comic_md_genres")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|g| g.pointer("/md_genres/name").and_then(Value::as_str).map(str::to_string))
        .take(8)
        .collect();
    let desc = comic.get("desc").and_then(Value::as_str).unwrap_or("");

    Some(ok_result(
        "comick",
        title,
        SeriesMetadataUpdate {
            author: non_empty(join_names("authors")),
            artist: non_empty(join_names("artists")),
            year: Some(comic.get("year").and_then(Value::as_i64)),
            status: Some(status.to_string()),
            synopsis: non_empty(desc.to_string()).map(|d| strip_html(&d)),
            genres: if genres.is_empty() { None } else { Some(genres) },
            is_nsfw: Some(content_rating == "erotica" || content_rating == "pornographic").filter(|n| *n),
            ..Default::default()
        },
    ))
}

pub async fn fetch_online_metadata(http: &Client, title: &str, file_path: Option<&str>, is_nsfw: bool) -> MetadataPreviewResult {
    // 1. Direct gallery code lookup ("313521", "473755 & 506935", "Title [688028]")
    let mut codes = extract_gallery_codes(title);
    if codes.is_empty() {
        if let Some(fp) = file_path {
            let base = fp.rsplit(['\\', '/']).next().unwrap_or(fp);
            codes = extract_gallery_codes(base);
        }
    }
    if !codes.is_empty() {
        if let Some(found) = lookup_gallery_codes(http, &codes).await {
            return found;
        }
    }

    // 2. Title based lookup
    let (query, full_clean) = clean_search_query(title);
    if query.chars().count() < 2 {
        return failure("No searchable title or code found.".to_string());
    }
    let looks_adult = is_nsfw || file_path.is_some_and(|p| RE_LOOKS_ADULT.is_match(p));

    let has_synopsis = |r: &MetadataPreviewResult| {
        r.metadata.as_ref().and_then(|m| m.synopsis.as_deref()).is_some_and(|s| !s.is_empty())
    };
    let score_of = |r: &MetadataPreviewResult| -> f64 {
        let mut best = title_similarity(&query, r.matched_title.as_deref().unwrap_or(""));
        if let Some(alts) = r.metadata.as_ref().and_then(|m| m.alt_titles.as_ref()) {
            for a in alts {
                best = best.max(title_similarity(&query, a));
                best = best.max(title_similarity(&full_clean, a));
            }
        }
        best
    };

    // Query AniList, MangaDex, and ComicK in parallel for fast identification
    let (al, md, ck) = tokio::join!(
        search_anilist(http, &query),
        search_mangadex(http, &query),
        search_comick(http, &query),
    );

    for cand in [&al, &md, &ck] {
        if let Some(r) = cand.as_ref() {
            if has_synopsis(r) && score_of(r) >= 0.72 {
                return r.clone();
            }
        }
    }
    if looks_adult {
        if let Some(found) = search_gallery_by_title(http, &query, &full_clean).await {
            if score_of(&found) >= 0.70 {
                return found;
            }
        }
    }

    // Confidence guard: only accept fallback results if title similarity is >= 0.65 (avoid misidentification)
    for cand in [al, md, ck].into_iter().flatten() {
        if score_of(&cand) >= 0.65 {
            return cand;
        }
    }
    failure(format!("No confident online match found for \"{query}\"."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gallery_codes() {
        assert_eq!(extract_gallery_codes("313521"), vec!["313521"]);
        assert_eq!(extract_gallery_codes("1234.zip"), vec!["1234"]);
        assert_eq!(extract_gallery_codes("12345678"), vec!["12345678"]);
        assert_eq!(extract_gallery_codes("473755 & 506935.pdf"), vec!["473755", "506935"]);
        assert_eq!(extract_gallery_codes("Some Title [313521]"), vec!["313521"]);
        assert!(extract_gallery_codes("My Manga (2024)").is_empty());
        assert!(extract_gallery_codes("Chapter 12345 of something").is_empty());
        assert!(extract_gallery_codes("Kurogane Horizon").is_empty());
        assert!(is_code_only_title(" 313521 "));
        assert!(!is_code_only_title("Vol 1"));
    }

    #[test]
    fn search_query_cleanup() {
        let (query, full) = clean_search_query("[Group] My_Series (Digital) Vol. 3 {tag}.cbz");
        assert_eq!(full, "My Series (Digital) Vol. 3");
        assert_eq!(query, "My Series");

        let (q2, _) = clean_search_query("Solo.Leveling.Ch.1-200.Digital.cbz");
        assert_eq!(q2, "Solo Leveling");

        let (q3, _) = clean_search_query("Dr. Stone c001 [Official]");
        assert_eq!(q3, "Dr. Stone");
    }

    #[test]
    fn years_and_caps() {
        assert_eq!(utc_year(0), 1970);
        assert_eq!(utc_year(1_700_000_000), 2023);
        assert_eq!(utc_year(1_704_067_199), 2023);
        assert_eq!(utc_year(1_704_067_200), 2024);
        assert_eq!(capitalize_words("full color"), "Full Color");
    }
}
