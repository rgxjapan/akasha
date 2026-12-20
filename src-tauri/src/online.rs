//! Online discovery (AniList) and reading (MangaDex). A faithful port of v1 electron/online.ts.

use crate::models::{
    OnlineBrowseParams, OnlineBrowseResult, OnlineChapter, OnlineMangaDetail, OnlineMangaItem, OnlineReaderPage,
    OnlineReaderPayload,
};
use crate::util::{
    anilist_rating, get_json, leading_float, object_strings, post_json, strip_html, akasha_url, title_similarity,
    unique_in_order, with_query, USER_AGENT,
};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::OnceCell;

const MANGADEX_API: &str = "https://api.mangadex.org";
const ANILIST_API: &str = "https://graphql.anilist.co";
const TIMEOUT_MS: u64 = 12_000;
const RETRIES: u32 = 2;

pub const ANILIST_GENRES: &[&str] = &[
    "Action",
    "Adventure",
    "Comedy",
    "Drama",
    "Fantasy",
    "Horror",
    "Mahou Shoujo",
    "Mecha",
    "Mystery",
    "Psychological",
    "Romance",
    "Sci-Fi",
    "Slice of Life",
    "Sports",
    "Supernatural",
    "Thriller",
];

/// Only cover / page hosts we actually load from may go through the image proxy.
pub fn is_allowed_online_image_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url) else { return false };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str().map(str::to_lowercase) else { return false };
    host == "uploads.mangadex.org" || host == "s4.anilist.co" || host.ends_with(".mangadex.network")
}

pub fn proxy_online_image_url(raw_url: Option<&str>) -> Option<String> {
    let raw = raw_url.filter(|u| !u.is_empty() && is_allowed_online_image_url(u))?;
    Some(akasha_url(&format!("online-img?url={}", urlencoding::encode(raw))))
}

static RE_ILLEGAL_FS: Lazy<Regex> = Lazy::new(|| Regex::new(r#"[<>:"/\\|?*\x00-\x1f]"#).unwrap());
static RE_WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

fn sanitize_file_name(name: &str) -> String {
    let replaced = RE_ILLEGAL_FS.replace_all(name, " ");
    let collapsed = RE_WS.replace_all(&replaced, " ");
    let cut: String = collapsed.trim().chars().take(120).collect();
    // Windows silently drops trailing dots / spaces from names, which would break later lookups.
    let cleaned = cut.trim().trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() {
        "untitled".to_string()
    } else {
        cleaned
    }
}

fn map_anilist_status(s: Option<&str>) -> String {
    match s.unwrap_or("") {
        "RELEASING" => "ongoing",
        "FINISHED" => "completed",
        "HIATUS" => "hiatus",
        "CANCELLED" => "cancelled",
        _ => "unknown",
    }
    .to_string()
}

fn map_mangadex_status(s: Option<&str>) -> String {
    match s.unwrap_or("") {
        "ongoing" => "ongoing",
        "completed" => "completed",
        "hiatus" => "hiatus",
        "cancelled" => "cancelled",
        _ => "unknown",
    }
    .to_string()
}

fn str_at<'a>(v: &'a Value, pointer: &str) -> Option<&'a str> {
    v.pointer(pointer).and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn content_ratings(include_nsfw: bool) -> &'static [&'static str] {
    if include_nsfw {
        &["safe", "suggestive", "erotica", "pornographic"]
    } else {
        &["safe", "suggestive"]
    }
}

// ==================== ANILIST (discovery, trending, rankings, genres, recommendations) ====================

fn map_anilist_item(m: &Value) -> Option<OnlineMangaItem> {
    let id = m.get("id")?.as_i64()?;
    let mut author = String::new();
    let mut artist = String::new();
    for edge in m.pointer("/staff/edges").and_then(Value::as_array).into_iter().flatten() {
        let role = edge.get("role").and_then(Value::as_str).unwrap_or("").to_lowercase();
        let Some(name) = str_at(edge, "/node/name/full") else { continue };
        if author.is_empty() && (role.contains("story") || role.contains("author") || role.contains("original")) {
            author = name.to_string();
        }
        if artist.is_empty() && role.contains("art") {
            artist = name.to_string();
        }
    }
    if author.is_empty() && !artist.is_empty() {
        author = artist.clone();
    }

    let english = str_at(m, "/title/english");
    let romaji = str_at(m, "/title/romaji");
    let native = str_at(m, "/title/native");
    let title = english.or(romaji).or(native).map(str::to_string).unwrap_or_else(|| format!("#{id}"));
    let synonyms = m
        .get("synonyms")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|s| s.as_str().filter(|x| !x.is_empty()).map(str::to_string));
    let alt_titles = unique_in_order(romaji.into_iter().chain(english).map(str::to_string).chain(synonyms));

    let country = m.get("countryOfOrigin").and_then(Value::as_str).unwrap_or("");
    let format_label = match country {
        "KR" => "Manhwa",
        "CN" | "TW" => "Manhua",
        _ if m.get("format").and_then(Value::as_str) == Some("ONE_SHOT") => "One-Shot",
        _ => "Manga",
    };

    let list = |key: &str, name_key: Option<&str>, max: usize| -> Vec<String> {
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

    Some(OnlineMangaItem {
        key: format!("al:{id}"),
        source: "anilist".to_string(),
        anilist_id: Some(id),
        mangadex_id: None,
        title,
        alt_titles,
        cover_url: proxy_online_image_url(str_at(m, "/coverImage/large").or(str_at(m, "/coverImage/extraLarge"))),
        banner_url: proxy_online_image_url(str_at(m, "/bannerImage")),
        synopsis: str_at(m, "/description").map(strip_html).unwrap_or_default(),
        author,
        artist,
        year: m.pointer("/startDate/year").and_then(Value::as_i64),
        status: map_anilist_status(m.get("status").and_then(Value::as_str)),
        rating: anilist_rating(m.get("averageScore").and_then(Value::as_f64)),
        popularity: m.get("popularity").and_then(Value::as_i64),
        genres: list("genres", None, 8),
        tags: list("tags", Some("name"), 12),
        is_nsfw: m.get("isAdult").and_then(Value::as_bool).unwrap_or(false),
        format_label: format_label.to_string(),
    })
}

async fn browse_anilist(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    let per_page = params.per_page.unwrap_or(20).clamp(6, 30);
    let search = params.query.as_deref().map(str::trim).filter(|q| !q.is_empty());
    let sort = if search.is_some() {
        "SEARCH_MATCH"
    } else {
        match params.sort.as_str() {
            "popular" => "POPULARITY_DESC",
            "top_rated" => "SCORE_DESC",
            "latest" => "UPDATED_AT_DESC",
            _ => "TRENDING_DESC",
        }
    };

    let mut variables = json!({ "page": page, "perPage": per_page, "sort": [sort] });
    if let Some(q) = search {
        variables["search"] = json!(q);
    }
    if let Some(g) = params.genre.as_deref().filter(|g| !g.is_empty() && *g != "all") {
        variables["genre"] = json!(g);
    }
    if !params.include_nsfw.unwrap_or(false) {
        variables["isAdult"] = json!(false);
    }

    let query = r#"query ($page: Int, $perPage: Int, $sort: [MediaSort], $search: String, $genre: String, $isAdult: Boolean) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { hasNextPage }
      media(type: MANGA, sort: $sort, search: $search, genre: $genre, isAdult: $isAdult, format_in: [MANGA, ONE_SHOT]) {
        id
        title { romaji english native }
        synonyms
        coverImage { large extraLarge }
        bannerImage
        description(asHtml: false)
        averageScore
        popularity
        status
        countryOfOrigin
        format
        isAdult
        startDate { year }
        genres
        tags { name }
        staff(perPage: 6) { edges { role node { name { full } } } }
      }
    }
  }"#;

    let resp = post_json(http, ANILIST_API, &json!({ "query": query, "variables": variables }), TIMEOUT_MS, RETRIES).await;
    let items = resp
        .as_ref()
        .and_then(|r| r.pointer("/data/Page/media"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(map_anilist_item).collect())
        .unwrap_or_default();
    OnlineBrowseResult {
        items,
        page,
        has_next_page: resp
            .as_ref()
            .and_then(|r| r.pointer("/data/Page/pageInfo/hasNextPage"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
    }
}

async fn fetch_anilist_detail(http: &Client, anilist_id: i64, include_nsfw: bool) -> Option<(OnlineMangaItem, Vec<OnlineMangaItem>)> {
    let query = r#"query ($id: Int) {
    Media(id: $id, type: MANGA) {
      id
      title { romaji english native }
      synonyms
      coverImage { large extraLarge }
      bannerImage
      description(asHtml: false)
      averageScore
      popularity
      status
      countryOfOrigin
      format
      isAdult
      startDate { year }
      genres
      tags { name }
      staff(perPage: 8) { edges { role node { name { full } } } }
      recommendations(page: 1, perPage: 10, sort: [RATING_DESC]) {
        nodes {
          mediaRecommendation {
            id
            title { romaji english native }
            coverImage { large }
            averageScore
            popularity
            status
            countryOfOrigin
            format
            isAdult
            startDate { year }
            genres
          }
        }
      }
    }
  }"#;
    let resp = post_json(http, ANILIST_API, &json!({ "query": query, "variables": { "id": anilist_id } }), TIMEOUT_MS, RETRIES).await?;
    let media = resp.pointer("/data/Media").filter(|m| !m.is_null())?;
    let recommendations = media
        .pointer("/recommendations/nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|n| n.get("mediaRecommendation").filter(|r| !r.is_null()))
        .filter(|r| include_nsfw || !r.get("isAdult").and_then(Value::as_bool).unwrap_or(false))
        .filter_map(map_anilist_item)
        .collect();
    Some((map_anilist_item(media)?, recommendations))
}

// ==================== MANGADEX (primary reading source) ====================

fn mangadex_titles(attrs: &Value) -> Vec<String> {
    let mut out = object_strings(attrs.get("title"));
    for alt in attrs.get("altTitles").and_then(Value::as_array).into_iter().flatten() {
        out.extend(object_strings(Some(alt)));
    }
    out
}

fn map_mangadex_item(m: &Value) -> Option<OnlineMangaItem> {
    let id = m.get("id")?.as_str()?.to_string();
    let empty = json!({});
    let attrs = m.get("attributes").unwrap_or(&empty);
    let title = str_at(attrs, "/title/en")
        .map(str::to_string)
        .or_else(|| object_strings(attrs.get("title")).into_iter().find(|s| !s.is_empty()))
        .unwrap_or_else(|| "Untitled".to_string());
    let alt_titles = unique_in_order(mangadex_titles(attrs));

    let rels: Vec<&Value> = m.get("relationships").and_then(Value::as_array).into_iter().flatten().collect();
    let rel_attr = |kind: &str, field: &str| -> Option<&str> {
        rels.iter()
            .find(|r| r.get("type").and_then(Value::as_str) == Some(kind))
            .and_then(|r| r.pointer(&format!("/attributes/{field}")))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    };
    let cover_file = rel_attr("cover_art", "fileName");
    let cover_raw = cover_file.map(|f| format!("https://uploads.mangadex.org/covers/{id}/{f}.256.jpg"));
    let banner_raw = cover_file.map(|f| format!("https://uploads.mangadex.org/covers/{id}/{f}.512.jpg"));

    let desc = str_at(attrs, "/description/en")
        .map(str::to_string)
        .or_else(|| object_strings(attrs.get("description")).into_iter().find(|s| !s.is_empty()))
        .unwrap_or_default();

    let mut genres = Vec::new();
    let mut tags = Vec::new();
    for t in attrs.get("tags").and_then(Value::as_array).into_iter().flatten() {
        let Some(name) = str_at(t, "/attributes/name/en") else { continue };
        if t.pointer("/attributes/group").and_then(Value::as_str) == Some("genre") {
            genres.push(name.to_string());
        } else {
            tags.push(name.to_string());
        }
    }
    genres.truncate(8);
    tags.truncate(12);

    let format_label = match attrs.get("originalLanguage").and_then(Value::as_str).unwrap_or("") {
        "ko" => "Manhwa",
        "zh" | "zh-hk" => "Manhua",
        _ => "Manga",
    };
    let rating = attrs.get("contentRating").and_then(Value::as_str).unwrap_or("safe");

    Some(OnlineMangaItem {
        key: format!("md:{id}"),
        source: "mangadex".to_string(),
        anilist_id: None,
        mangadex_id: Some(id),
        title,
        alt_titles,
        cover_url: proxy_online_image_url(cover_raw.as_deref()),
        banner_url: proxy_online_image_url(banner_raw.as_deref()),
        synopsis: if desc.is_empty() { String::new() } else { strip_html(&desc) },
        author: rel_attr("author", "name").unwrap_or("").to_string(),
        artist: rel_attr("artist", "name").unwrap_or("").to_string(),
        year: attrs.get("year").and_then(Value::as_i64),
        status: map_mangadex_status(attrs.get("status").and_then(Value::as_str)),
        rating: None,
        popularity: None,
        genres,
        tags,
        is_nsfw: rating == "erotica" || rating == "pornographic",
        format_label: format_label.to_string(),
    })
}

static MD_TAG_MAP: OnceCell<HashMap<String, String>> = OnceCell::const_new();

async fn mangadex_tag_id_by_name(http: &Client, name: &str) -> Option<String> {
    let map = MD_TAG_MAP
        .get_or_try_init(|| async {
            let resp = get_json(http, &format!("{MANGADEX_API}/manga/tag"), TIMEOUT_MS, RETRIES).await.ok_or(())?;
            let mut map = HashMap::new();
            for t in resp.get("data").and_then(Value::as_array).into_iter().flatten() {
                if let (Some(id), Some(en)) = (t.get("id").and_then(Value::as_str), str_at(t, "/attributes/name/en")) {
                    map.insert(en.to_lowercase(), id.to_string());
                }
            }
            Ok::<_, ()>(map)
        })
        .await
        .ok()?;
    map.get(&name.to_lowercase()).cloned()
}

async fn browse_mangadex(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    let limit = params.per_page.unwrap_or(20).clamp(6, 30);
    let offset = (page - 1) * limit;

    let mut qs: Vec<(&str, String)> = vec![
        ("limit", limit.to_string()),
        ("offset", offset.to_string()),
        ("includes[]", "cover_art".into()),
        ("includes[]", "author".into()),
        ("includes[]", "artist".into()),
    ];
    // Only restrict by language when explicitly requested; the default shows the catalog broadly.
    match params.language.as_deref() {
        Some("en") => qs.push(("availableTranslatedLanguage[]", "en".into())),
        Some(lang) if !lang.is_empty() && lang != "all" && lang != "prefer_en" => {
            qs.push(("availableTranslatedLanguage[]", lang.to_string()))
        }
        _ => {}
    }
    for r in content_ratings(params.include_nsfw.unwrap_or(false)) {
        qs.push(("contentRating[]", r.to_string()));
    }
    match params.query.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        Some(q) => {
            qs.push(("title", q.to_string()));
            qs.push(("order[relevance]", "desc".into()));
        }
        None => match params.sort.as_str() {
            "top_rated" => qs.push(("order[rating]", "desc".into())),
            "latest" => qs.push(("order[latestUploadedChapter]", "desc".into())),
            _ => qs.push(("order[followedCount]", "desc".into())),
        },
    }
    if let Some(genre) = params.genre.as_deref().filter(|g| !g.is_empty() && *g != "all") {
        if let Some(tag_id) = mangadex_tag_id_by_name(http, genre).await {
            qs.push(("includedTags[]", tag_id));
        }
    }

    let resp = get_json(http, &with_query(&format!("{MANGADEX_API}/manga"), &qs), TIMEOUT_MS, RETRIES).await;
    let list: Vec<&Value> = resp.as_ref().and_then(|r| r.get("data")).and_then(Value::as_array).into_iter().flatten().collect();
    let total = resp.as_ref().and_then(|r| r.get("total")).and_then(Value::as_i64).unwrap_or(0);
    OnlineBrowseResult {
        has_next_page: offset + (list.len() as i64) < total,
        items: list.into_iter().filter_map(map_mangadex_item).collect(),
        page,
    }
}

static RE_TITLE_PUNCT: Lazy<Regex> = Lazy::new(|| Regex::new(r"[:!?()\[\]{}]").unwrap());

/// Finds the MangaDex entry for an AniList title: scores candidates by title similarity and
/// prefers one that actually has readable chapters.
async fn match_mangadex_by_title(http: &Client, titles: &[String], include_nsfw: bool) -> Option<String> {
    let cleaned = titles.iter().flat_map(|t| {
        let stripped = RE_WS.replace_all(&RE_TITLE_PUNCT.replace_all(t, " "), " ").trim().to_string();
        [t.trim().to_string(), stripped]
    });
    let unique: Vec<String> = unique_in_order(cleaned.filter(|t| t.chars().count() >= 2)).into_iter().take(6).collect();
    let ratings = content_ratings(include_nsfw);

    let mut order: Vec<String> = Vec::new();
    let mut scores: HashMap<String, f64> = HashMap::new();

    for q in &unique {
        let mut qs: Vec<(&str, String)> = vec![("title", q.clone()), ("limit", "10".into())];
        for r in ratings {
            qs.push(("contentRating[]", r.to_string()));
        }
        let resp = get_json(http, &with_query(&format!("{MANGADEX_API}/manga"), &qs), TIMEOUT_MS, RETRIES).await;
        for item in resp.as_ref().and_then(|r| r.get("data")).and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(attrs)) = (item.get("id").and_then(Value::as_str), item.get("attributes")) else {
                continue;
            };
            let score = mangadex_titles(attrs).iter().map(|ct| title_similarity(q, ct)).fold(0.0, f64::max);
            match scores.get_mut(id) {
                Some(prev) => {
                    if score > *prev {
                        *prev = score;
                    }
                }
                None => {
                    order.push(id.to_string());
                    scores.insert(id.to_string(), score);
                }
            }
        }
        if scores.values().any(|s| *s >= 0.92) {
            break;
        }
    }

    let mut ranked: Vec<(String, f64)> = order
        .into_iter()
        .filter_map(|id| scores.get(&id).copied().map(|s| (id, s)))
        .filter(|(_, s)| *s >= 0.5)
        .collect();
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    ranked.truncate(3);
    let first = ranked.first()?.0.clone();

    for (id, _) in &ranked {
        let mut qs: Vec<(&str, String)> = vec![("limit", "5".into()), ("order[chapter]", "asc".into())];
        for r in ratings {
            qs.push(("contentRating[]", r.to_string()));
        }
        let check = get_json(http, &with_query(&format!("{MANGADEX_API}/manga/{id}/feed"), &qs), TIMEOUT_MS, RETRIES).await;
        let has_readable = check
            .as_ref()
            .and_then(|c| c.get("data"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .any(|c| {
                c.pointer("/attributes/pages").and_then(Value::as_i64).unwrap_or(0) > 0
                    && str_at(c, "/attributes/externalUrl").is_none()
            });
        if has_readable {
            return Some(id.clone());
        }
    }
    Some(first)
}

/// Readable chapters of a MangaDex title across all languages (up to 600 feed rows), de-duplicated
/// per (language, chapter number) and sorted numerically with English first on ties.
pub async fn fetch_online_chapters(http: &Client, mangadex_id: &str, include_nsfw: bool) -> (Vec<OnlineChapter>, Vec<String>) {
    let limit = 100usize;
    let mut offset = 0usize;
    let mut raw: Vec<OnlineChapter> = Vec::new();

    while offset < 600 {
        let mut qs: Vec<(&str, String)> = vec![
            ("limit", limit.to_string()),
            ("offset", offset.to_string()),
            ("order[chapter]", "asc".into()),
            ("includes[]", "scanlation_group".into()),
        ];
        for r in content_ratings(include_nsfw) {
            qs.push(("contentRating[]", r.to_string()));
        }
        let resp = get_json(http, &with_query(&format!("{MANGADEX_API}/manga/{mangadex_id}/feed"), &qs), TIMEOUT_MS, RETRIES).await;
        let batch: Vec<&Value> = resp.as_ref().and_then(|r| r.get("data")).and_then(Value::as_array).into_iter().flatten().collect();
        for c in &batch {
            let (Some(id), Some(a)) = (c.get("id").and_then(Value::as_str), c.get("attributes")) else { continue };
            let pages = a.get("pages").and_then(Value::as_i64).unwrap_or(0);
            if pages <= 0 || str_at(a, "/externalUrl").is_some() {
                continue;
            }
            let group = c
                .get("relationships")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .find(|r| r.get("type").and_then(Value::as_str) == Some("scanlation_group"))
                .and_then(|r| str_at(r, "/attributes/name"))
                .unwrap_or("");
            raw.push(OnlineChapter {
                id: id.to_string(),
                manga_id: mangadex_id.to_string(),
                title: a.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string(),
                chapter: a.get("chapter").and_then(Value::as_str).map(str::to_string),
                volume: a.get("volume").and_then(Value::as_str).map(str::to_string),
                language: str_at(a, "/translatedLanguage").unwrap_or("en").to_lowercase(),
                pages,
                scanlation_group: group.to_string(),
                published_at: a.get("publishAt").and_then(Value::as_str).map(str::to_string),
            });
        }
        let total = resp.as_ref().and_then(|r| r.get("total")).and_then(Value::as_u64).unwrap_or(0) as usize;
        offset += batch.len();
        if batch.len() < limit || offset >= total {
            break;
        }
    }

    // Duplicate scanlation uploads: keep the one with the most pages, at its first position.
    let mut index_by_key: HashMap<String, usize> = HashMap::new();
    let mut chapters: Vec<OnlineChapter> = Vec::new();
    for ch in raw {
        let key = format!("{}::{}", ch.language, ch.chapter.as_deref().unwrap_or(&ch.id));
        match index_by_key.get(&key) {
            Some(&i) => {
                if ch.pages > chapters[i].pages {
                    chapters[i] = ch;
                }
            }
            None => {
                index_by_key.insert(key, chapters.len());
                chapters.push(ch);
            }
        }
    }

    chapters.sort_by(|a, b| {
        let na = a.chapter.as_deref().and_then(leading_float);
        let nb = b.chapter.as_deref().and_then(leading_float);
        if let (Some(x), Some(y)) = (na, nb) {
            if x != y {
                return x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal);
            }
        }
        match (a.language == "en", b.language == "en") {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.language.cmp(&b.language),
        }
    });

    let mut languages = unique_in_order(chapters.iter().map(|c| c.language.clone()));
    languages.sort_by(|a, b| match (a == "en", b == "en") {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.cmp(b),
    });
    (chapters, languages)
}

pub async fn browse_online(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    if params.source == "mangadex" {
        browse_mangadex(http, params).await
    } else {
        browse_anilist(http, params).await
    }
}

pub async fn fetch_online_manga_detail(http: &Client, item: OnlineMangaItem, include_nsfw: bool) -> OnlineMangaDetail {
    let mut resolved = item.clone();
    let mut recommendations: Vec<OnlineMangaItem> = Vec::new();
    let mut mangadex_id: Option<String> = item.mangadex_id.clone().filter(|s| !s.is_empty());

    if let (true, Some(anilist_id)) = (item.source == "anilist", item.anilist_id) {
        if let Some((detail, recs)) = fetch_anilist_detail(http, anilist_id, include_nsfw).await {
            resolved = detail;
            recommendations = recs;
        }
        if mangadex_id.is_none() {
            let mut titles = vec![resolved.title.clone()];
            titles.extend(resolved.alt_titles.iter().cloned());
            mangadex_id = match_mangadex_by_title(http, &titles, include_nsfw).await;
        }
    } else if let Some(id) = mangadex_id.clone() {
        let qs: Vec<(&str, String)> = vec![
            ("includes[]", "cover_art".into()),
            ("includes[]", "author".into()),
            ("includes[]", "artist".into()),
        ];
        let resp = get_json(http, &with_query(&format!("{MANGADEX_API}/manga/{id}"), &qs), TIMEOUT_MS, RETRIES).await;
        if let Some(mapped) = resp.as_ref().and_then(|r| r.get("data")).and_then(map_mangadex_item) {
            resolved = mapped;
        }
    }

    let (chapters, available_languages) = match &mangadex_id {
        Some(id) => fetch_online_chapters(http, id, include_nsfw).await,
        None => (Vec::new(), Vec::new()),
    };
    OnlineMangaDetail {
        item: resolved,
        mangadex_id,
        chapters,
        available_languages,
        recommendations,
    }
}

pub struct OnlinePageRef {
    pub index: usize,
    pub name: String,
    pub raw_url: String,
    pub url: String,
}

/// Page image URLs of a chapter from the MangaDex@Home network; falls back between the full
/// quality and data-saver lists when one of them is empty.
pub async fn fetch_online_chapter_pages(http: &Client, chapter_id: &str, prefer_data_saver: bool) -> Vec<OnlinePageRef> {
    let Some(resp) = get_json(http, &format!("{MANGADEX_API}/at-home/server/{chapter_id}"), TIMEOUT_MS, RETRIES).await else {
        return Vec::new();
    };
    let (Some(base_url), Some(hash)) = (str_at(&resp, "/baseUrl"), str_at(&resp, "/chapter/hash")) else {
        return Vec::new();
    };
    let names = |key: &str| -> Vec<String> {
        resp.pointer(&format!("/chapter/{key}"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|f| f.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    let (primary, fallback) = if prefer_data_saver {
        (names("dataSaver"), names("data"))
    } else {
        (names("data"), names("dataSaver"))
    };
    let (files, use_saver) = if primary.is_empty() { (fallback, !prefer_data_saver) } else { (primary, prefer_data_saver) };
    let mode_dir = if use_saver { "data-saver" } else { "data" };

    files
        .into_iter()
        .enumerate()
        .map(|(index, name)| {
            let raw_url = format!("{base_url}/{mode_dir}/{hash}/{name}");
            let url = proxy_online_image_url(Some(&raw_url)).unwrap_or_else(|| raw_url.clone());
            OnlinePageRef { index, name, raw_url, url }
        })
        .collect()
}

pub async fn open_online_chapter_payload(
    http: &Client,
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: Vec<OnlineChapter>,
) -> Option<OnlineReaderPayload> {
    let pages = fetch_online_chapter_pages(http, &chapter.id, false).await;
    if pages.is_empty() {
        return None;
    }
    Some(OnlineReaderPayload {
        manga,
        chapter,
        chapters,
        pages: pages.into_iter().map(|p| OnlineReaderPage { index: p.index, name: p.name, url: p.url }).collect(),
    })
}

// ==================== CHAPTER DOWNLOADS (.cbz) ====================

/// The id / chapter / title subset the UI sends when asking which chapters are already saved.
#[derive(Debug, Clone, Deserialize)]
pub struct ChapterRef {
    pub id: String,
    #[serde(default)]
    pub chapter: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn build_comic_info_xml(manga: &OnlineMangaItem, chapter: &OnlineChapter) -> String {
    let tag = |name: &str, value: &str| -> String {
        if value.is_empty() {
            String::new()
        } else {
            format!("  <{name}>{}</{name}>\n", xml_escape(value))
        }
    };
    let mut xml = String::from("<?xml version=\"1.0\"?>\n<ComicInfo xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">\n");
    xml.push_str(&tag("Series", &manga.title));
    xml.push_str(&tag("Number", chapter.chapter.as_deref().unwrap_or("")));
    xml.push_str(&tag("Volume", chapter.volume.as_deref().unwrap_or("")));
    xml.push_str(&tag("Title", &chapter.title));
    xml.push_str(&tag("Summary", &manga.synopsis));
    xml.push_str(&tag("Writer", &manga.author));
    xml.push_str(&tag("Penciller", &manga.artist));
    if let Some(year) = manga.year.filter(|y| *y != 0) {
        xml.push_str(&format!("  <Year>{year}</Year>\n"));
    }
    xml.push_str(&tag("Genre", &manga.genres.join(", ")));
    xml.push_str(&tag("Tags", &manga.tags.join(", ")));
    xml.push_str("  <LanguageISO>en</LanguageISO>\n");
    xml.push_str(&format!(
        "  <Manga>{}</Manga>\n</ComicInfo>",
        if manga.format_label == "Manga" { "YesAndRightToLeft" } else { "No" }
    ));
    xml
}

/// "<downloads>/<Series>/Chapter 001 - Title.cbz"
pub fn get_online_chapter_download_path(
    downloads_root: &Path,
    manga_title: &str,
    chapter_id: &str,
    chapter_number: Option<&str>,
    chapter_title: Option<&str>,
) -> (PathBuf, PathBuf) {
    let series_dir = downloads_root.join(sanitize_file_name(manga_title));
    let number = chapter_number.filter(|c| !c.is_empty());
    let title = chapter_title.filter(|t| !t.is_empty());
    let ch_part = match number {
        Some(c) => format!("Chapter {c:0>3}"),
        None => "Chapter".to_string(),
    };
    let title_part = match (title, number) {
        (Some(t), _) => format!(" - {}", sanitize_file_name(t)),
        (None, None) => format!(" - {}", chapter_id.chars().take(8).collect::<String>()),
        (None, Some(_)) => String::new(),
    };
    let file_path = series_dir.join(format!("{}.cbz", sanitize_file_name(&format!("{ch_part}{title_part}"))));
    (series_dir, file_path)
}

pub fn get_downloaded_online_chapter_ids(downloads_root: &Path, manga_title: &str, chapters: &[ChapterRef]) -> Vec<String> {
    chapters
        .iter()
        .filter(|ch| {
            get_online_chapter_download_path(downloads_root, manga_title, &ch.id, ch.chapter.as_deref(), ch.title.as_deref())
                .1
                .exists()
        })
        .map(|ch| ch.id.clone())
        .collect()
}

/// Writes a stored (uncompressed) zip: page images are already compressed.
fn write_stored_zip(dest: &Path, entries: &[(String, Vec<u8>)]) -> Result<(), String> {
    let file = std::fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        zip.start_file(name.as_str(), opts).map_err(|e| e.to_string())?;
        zip.write_all(data).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

pub struct DownloadedChapter {
    pub file_path: PathBuf,
    pub series_dir: PathBuf,
    pub page_count: usize,
}

pub async fn download_online_chapter_to_cbz(
    http: &Client,
    downloads_root: &Path,
    manga: &OnlineMangaItem,
    chapter: &OnlineChapter,
    on_progress: impl Fn(usize, usize),
) -> Result<DownloadedChapter, String> {
    let pages = fetch_online_chapter_pages(http, &chapter.id, false).await;
    if pages.is_empty() {
        return Err("No readable pages found for this chapter.".to_string());
    }
    let (series_dir, file_path) = get_online_chapter_download_path(
        downloads_root,
        &manga.title,
        &chapter.id,
        chapter.chapter.as_deref(),
        Some(&chapter.title),
    );
    tokio::fs::create_dir_all(&series_dir).await.map_err(|e| e.to_string())?;

    let total = pages.len();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::with_capacity(total + 1);
    for (i, page) in pages.iter().enumerate() {
        on_progress(i + 1, total);
        let resp = http
            .get(&page.raw_url)
            .header(reqwest::header::USER_AGENT, USER_AGENT)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|e| format!("Failed downloading page {} ({e})", i + 1))?;
        if !resp.status().is_success() {
            return Err(format!("Failed downloading page {} ({})", i + 1, resp.status().as_u16()));
        }
        let bytes = resp.bytes().await.map_err(|e| format!("Failed downloading page {} ({e})", i + 1))?;
        let ext = Path::new(&page.name).extension().and_then(|e| e.to_str()).filter(|e| !e.is_empty()).unwrap_or("jpg");
        entries.push((format!("{:04}.{ext}", i + 1), bytes.to_vec()));
    }
    entries.push(("ComicInfo.xml".to_string(), build_comic_info_xml(manga, chapter).into_bytes()));

    // Write to a temp file first so a failed download never leaves a truncated .cbz behind.
    let tmp_path = PathBuf::from(format!("{}.tmp", file_path.to_string_lossy()));
    let tmp_for_task = tmp_path.clone();
    tokio::task::spawn_blocking(move || write_stored_zip(&tmp_for_task, &entries))
        .await
        .map_err(|e| e.to_string())??;
    if file_path.exists() {
        let _ = tokio::fs::remove_file(&file_path).await;
    }
    tokio::fs::rename(&tmp_path, &file_path).await.map_err(|e| e.to_string())?;

    Ok(DownloadedChapter { file_path, series_dir, page_count: total })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_host_allow_list() {
        assert!(is_allowed_online_image_url("https://uploads.mangadex.org/covers/a/b.jpg"));
        assert!(is_allowed_online_image_url("https://abc.mangadex.network/data/x/1.png"));
        assert!(!is_allowed_online_image_url("http://uploads.mangadex.org/covers/a/b.jpg"));
        assert!(!is_allowed_online_image_url("https://evil.example/uploads.mangadex.org"));
        assert!(!is_allowed_online_image_url("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn download_paths() {
        let root = Path::new("root");
        let (dir, file) = get_online_chapter_download_path(root, "My: Manga?", "abcdef123456", Some("5"), Some("Start"));
        assert_eq!(dir, root.join("My Manga"));
        assert_eq!(file, root.join("My Manga").join("Chapter 005 - Start.cbz"));
        let (_, oneshot) = get_online_chapter_download_path(root, "M", "abcdef123456", None, None);
        assert_eq!(oneshot, root.join("M").join("Chapter - abcdef12.cbz"));
        let (_, plain) = get_online_chapter_download_path(root, "M", "abcdef123456", Some("12.5"), Some(""));
        assert_eq!(plain, root.join("M").join("Chapter 12.5.cbz"));
    }

    #[test]
    fn comic_info_is_well_formed() {
        let manga = OnlineMangaItem {
            key: "md:1".into(),
            source: "mangadex".into(),
            anilist_id: None,
            mangadex_id: Some("1".into()),
            title: "A & B".into(),
            alt_titles: vec![],
            cover_url: None,
            banner_url: None,
            synopsis: "x < y".into(),
            author: "W".into(),
            artist: String::new(),
            year: Some(2020),
            status: "ongoing".into(),
            rating: None,
            popularity: None,
            genres: vec!["Action".into()],
            tags: vec![],
            is_nsfw: false,
            format_label: "Manga".into(),
        };
        let chapter = OnlineChapter {
            id: "c".into(),
            manga_id: "1".into(),
            title: String::new(),
            chapter: Some("3".into()),
            volume: None,
            language: "en".into(),
            pages: 1,
            scanlation_group: String::new(),
            published_at: None,
        };
        let xml = build_comic_info_xml(&manga, &chapter);
        let parsed = crate::archive::parse_comic_info(&xml).expect("valid ComicInfo");
        assert_eq!(parsed.series.as_deref(), Some("A & B"));
        assert_eq!(parsed.summary.as_deref(), Some("x < y"));
        assert!(parsed.manga);
        assert_eq!(parsed.year, Some(2020));
    }
}
