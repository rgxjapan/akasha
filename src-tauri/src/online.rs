//! Online discovery (AniList) and reading (MangaDex). A faithful port of v1 electron/online.ts.

use crate::models::{
    OnlineBrowseParams, OnlineBrowseResult, OnlineChapter, OnlineChapterSourceOption, OnlineFavorite,
    OnlineFollowImportResult, OnlineMangaDetail, OnlineMangaItem, OnlineMangaRelation, OnlineReaderPage,
    OnlineReaderPayload,
};
use crate::util::{
    akasha_url, anilist_rating, get_json, get_text, leading_float, object_strings, post_json, strip_html,
    title_similarity, unique_in_order, with_query, BROWSER_USER_AGENT,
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
const COMICK_API: &str = "https://api.comick.dev";
const WEEBCENTRAL_BASE: &str = "https://weebcentral.com";
const MANGAPILL_BASE: &str = "https://mangapill.com";
const NHENTAI_API: &str = "https://nhentai.net/api/v2";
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
    host == "uploads.mangadex.org"
        || host.ends_with(".mangadex.org")
        || host.ends_with(".mangadex.network")
        || host == "s4.anilist.co"
        || host.ends_with(".anilist.co")
        || host == "meo.comick.pictures"
        || host.ends_with(".comick.pictures")
        || host == "nhentai.net"
        || host.ends_with(".nhentai.net")
        || host == "weebcentral.com"
        || host.ends_with(".weebcentral.com")
        || host == "mangapill.com"
        || host.ends_with(".mangapill.com")
        || host.ends_with(".readdetectiveconan.com")
        || host.ends_with(".compsci88.com")
        || host.ends_with(".lastation.us")
        || host.ends_with(".planeptune.us")
        || host.ends_with(".lowee.us")
        || host.ends_with(".leanbox.us")
        || host.ends_with(".gamindustri.us")
        || host.ends_with(".nep-cdn.com")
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
        source_id: Some(id.to_string()),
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

fn map_anilist_relations(media: &Value, include_nsfw: bool) -> Vec<OnlineMangaRelation> {
    let mut out = Vec::new();
    for edge in media.pointer("/relations/edges").and_then(Value::as_array).into_iter().flatten() {
        let rel_type = edge.get("relationType").and_then(Value::as_str).unwrap_or("");
        let label = match rel_type {
            "PREQUEL" => "Prequel",
            "SEQUEL" => "Sequel",
            _ => continue,
        };
        let Some(node) = edge.get("node").filter(|n| !n.is_null()) else { continue };
        if node.get("type").and_then(Value::as_str) != Some("MANGA") {
            continue;
        }
        if !include_nsfw && node.get("isAdult").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        if let Some(item) = map_anilist_item(node) {
            out.push(OnlineMangaRelation { relation_label: label.to_string(), item });
        }
    }
    out
}

async fn fetch_anilist_detail(
    http: &Client,
    anilist_id: i64,
    include_nsfw: bool,
) -> Option<(OnlineMangaItem, Vec<OnlineMangaItem>, Vec<OnlineMangaRelation>)> {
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
      relations {
        edges {
          relationType
          node {
            id
            type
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
    let relations = map_anilist_relations(media, include_nsfw);
    Some((map_anilist_item(media)?, recommendations, relations))
}

async fn fetch_anilist_relations_by_title(
    http: &Client,
    anilist_id: Option<i64>,
    title: &str,
    include_nsfw: bool,
) -> Vec<OnlineMangaRelation> {
    if let Some(id) = anilist_id {
        if let Some((_, _, rels)) = fetch_anilist_detail(http, id, include_nsfw).await {
            return rels;
        }
    }
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let query = r#"query ($search: String) {
    Media(search: $search, type: MANGA) {
      id
      title { romaji english native }
      relations {
        edges {
          relationType
          node {
            id
            type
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
    let Some(resp) =
        post_json(http, ANILIST_API, &json!({ "query": query, "variables": { "search": trimmed } }), TIMEOUT_MS, RETRIES).await
    else {
        return Vec::new();
    };
    let Some(media) = resp.pointer("/data/Media").filter(|m| !m.is_null()) else {
        return Vec::new();
    };
    let matched_title = str_at(media, "/title/english")
        .or_else(|| str_at(media, "/title/romaji"))
        .unwrap_or("");
    if title_similarity(trimmed, matched_title) < 0.6 {
        return Vec::new();
    }
    map_anilist_relations(media, include_nsfw)
}

async fn fetch_similar_by_genre(http: &Client, item: &OnlineMangaItem, include_nsfw: bool) -> Vec<OnlineMangaItem> {
    let Some(genre) = item.genres.first().or_else(|| item.tags.first()).cloned() else {
        return Vec::new();
    };
    let res = browse_online(
        http,
        &OnlineBrowseParams {
            source: item.source.clone(),
            sort: "popular".into(),
            query: None,
            genre: Some(genre),
            page: Some(1),
            per_page: Some(12),
            include_nsfw: Some(include_nsfw),
            language: Some("prefer_en".into()),
        },
    )
    .await;
    res.items.into_iter().filter(|it| it.key != item.key).take(10).collect()
}

async fn fetch_same_creator(http: &Client, item: &OnlineMangaItem, include_nsfw: bool) -> Vec<OnlineMangaItem> {
    let raw_creator = if !item.author.trim().is_empty() {
        item.author.as_str()
    } else {
        item.artist.as_str()
    };
    let creator = raw_creator.split(',').next().map(str::trim).unwrap_or("");
    if creator.is_empty() {
        return Vec::new();
    }

    if item.source == "nhentai" {
        if !include_nsfw {
            return Vec::new();
        }
        let res = browse_nhentai(
            http,
            &OnlineBrowseParams {
                source: "nhentai".into(),
                sort: "popular".into(),
                query: Some(format!("artist:\"{}\"", creator.to_lowercase())),
                genre: None,
                page: Some(1),
                per_page: Some(12),
                include_nsfw: Some(true),
                language: None,
            },
        )
        .await;
        return res.items.into_iter().filter(|it| it.key != item.key).take(10).collect();
    }

    let query = r#"query ($search: String) {
    Staff(search: $search) {
      staffMedia(type: MANGA, sort: [POPULARITY_DESC], perPage: 12) {
        nodes {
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
  }"#;
    let Some(resp) =
        post_json(http, ANILIST_API, &json!({ "query": query, "variables": { "search": creator } }), TIMEOUT_MS, RETRIES).await
    else {
        return Vec::new();
    };
    resp.pointer("/data/Staff/staffMedia/nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|m| include_nsfw || !m.get("isAdult").and_then(Value::as_bool).unwrap_or(false))
        .filter_map(map_anilist_item)
        .filter(|m| {
            m.key != item.key
                && m.anilist_id != item.anilist_id
                && title_similarity(&m.title, &item.title) < 0.92
        })
        .take(10)
        .collect()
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
        mangadex_id: Some(id.clone()),
        source_id: Some(id),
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

// ==================== COMICK (discovery + metadata; chapters via MangaDex / WeebCentral) ====================

fn map_comick_status(s: Option<i64>) -> String {
    match s.unwrap_or(0) {
        1 => "ongoing",
        2 => "completed",
        3 => "cancelled",
        4 => "hiatus",
        _ => "unknown",
    }
    .to_string()
}

fn comick_cover_url(m: &Value) -> Option<String> {
    if let Some(u) = m.get("cover_url").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        return Some(u.to_string());
    }
    m.get("md_covers")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("b2key").and_then(Value::as_str))
        .filter(|k| !k.is_empty())
        .map(|k| format!("https://meo.comick.pictures/{k}"))
}

fn map_comick_item(m: &Value) -> Option<OnlineMangaItem> {
    let hid = m.get("hid").and_then(Value::as_str).filter(|s| !s.is_empty());
    let slug = m.get("slug").and_then(Value::as_str).filter(|s| !s.is_empty());
    let id = slug.or(hid)?.to_string();
    let title = m.get("title").and_then(Value::as_str).filter(|s| !s.is_empty())?.to_string();

    let alt_titles = unique_in_order(
        m.get("md_titles")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|t| t.get("title").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)),
    );

    let cover_raw = comick_cover_url(m);
    let country = m.get("country").and_then(Value::as_str).unwrap_or("");
    let format_label = match country {
        "kr" => "Manhwa",
        "cn" | "tw" | "hk" => "Manhua",
        _ => "Manga",
    };

    let rating = m
        .get("bayesian_rating")
        .or_else(|| m.get("rating"))
        .and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse::<f64>().ok())))
        .filter(|r| *r > 0.0)
        .map(|r| ((r / 2.0) * 10.0).round() / 10.0);

    let content_rating = m.get("content_rating").and_then(Value::as_str).unwrap_or("safe");
    let is_nsfw = content_rating == "erotica" || content_rating == "pornographic";

    let anilist_id = m
        .pointer("/external_ids/anilist")
        .or_else(|| m.pointer("/links/al"))
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok())));

    let desc = m.get("desc").and_then(Value::as_str).unwrap_or("");

    Some(OnlineMangaItem {
        key: format!("ck:{id}"),
        source: "comick".to_string(),
        anilist_id,
        mangadex_id: None,
        source_id: Some(id),
        title,
        alt_titles,
        cover_url: proxy_online_image_url(cover_raw.as_deref()),
        banner_url: proxy_online_image_url(cover_raw.as_deref()),
        synopsis: if desc.is_empty() { String::new() } else { strip_html(desc) },
        author: String::new(),
        artist: String::new(),
        year: m.get("year").and_then(Value::as_i64).or_else(|| m.pointer("/mu_comics/year").and_then(Value::as_i64)),
        status: map_comick_status(m.get("status").and_then(Value::as_i64)),
        rating,
        popularity: m.get("user_follow_count").and_then(Value::as_i64),
        genres: Vec::new(),
        tags: Vec::new(),
        is_nsfw,
        format_label: format_label.to_string(),
    })
}

static COMICK_GENRE_MAP: OnceCell<HashMap<String, String>> = OnceCell::const_new();

async fn comick_genre_slug(http: &Client, name: &str) -> Option<String> {
    let map = COMICK_GENRE_MAP
        .get_or_try_init(|| async {
            let resp = get_json(http, &format!("{COMICK_API}/genre/"), TIMEOUT_MS, RETRIES).await.ok_or(())?;
            let mut map = HashMap::new();
            for g in resp.as_array().into_iter().flatten() {
                if let (Some(n), Some(slug)) = (g.get("name").and_then(Value::as_str), g.get("slug").and_then(Value::as_str)) {
                    map.insert(n.to_lowercase(), slug.to_string());
                }
            }
            Ok::<_, ()>(map)
        })
        .await
        .ok()?;
    map.get(&name.to_lowercase()).cloned()
}

async fn browse_comick(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    let limit = params.per_page.unwrap_or(20).clamp(6, 30);
    let include_nsfw = params.include_nsfw.unwrap_or(false);

    let mut qs: Vec<(&str, String)> = vec![
        ("limit", limit.to_string()),
        ("page", page.to_string()),
        ("tachiyomi", "true".into()),
    ];
    match params.query.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        Some(q) => qs.push(("q", q.to_string())),
        None => {
            let sort = match params.sort.as_str() {
                "popular" => "view",
                "top_rated" => "rating",
                "latest" => "uploaded",
                _ => "follow",
            };
            qs.push(("sort", sort.to_string()));
        }
    }
    if let Some(genre) = params.genre.as_deref().filter(|g| !g.is_empty() && *g != "all") {
        if let Some(slug) = comick_genre_slug(http, genre).await {
            qs.push(("genres", slug));
        }
    }

    let resp = get_json(http, &with_query(&format!("{COMICK_API}/v1.0/search"), &qs), TIMEOUT_MS, RETRIES).await;
    let raw = resp.as_ref().and_then(Value::as_array).map(|a| a.as_slice()).unwrap_or(&[]);
    let has_next_page = (raw.len() as i64) >= limit;
    let items = raw
        .iter()
        .filter_map(map_comick_item)
        .filter(|it| include_nsfw || !it.is_nsfw)
        .collect();

    OnlineBrowseResult { items, page, has_next_page }
}

async fn fetch_comick_detail(
    http: &Client,
    slug: &str,
    include_nsfw: bool,
) -> Option<(OnlineMangaItem, Vec<OnlineMangaItem>, Option<String>)> {
    let resp = get_json(http, &format!("{COMICK_API}/comic/{slug}?tachiyomi=true"), TIMEOUT_MS, RETRIES).await?;
    let comic = resp.get("comic")?;
    let mut item = map_comick_item(comic)?;

    let join_names = |key: &str| -> String {
        resp.get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|x| x.get("name").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let author = join_names("authors");
    let artist = join_names("artists");
    if !author.is_empty() {
        item.author = author;
    }
    if !artist.is_empty() {
        item.artist = artist;
    }

    let genres: Vec<String> = comic
        .get("md_comic_md_genres")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|g| g.pointer("/md_genres/name").and_then(Value::as_str).map(str::to_string))
        .take(10)
        .collect();
    if !genres.is_empty() {
        item.genres = genres;
    }

    let recs: Vec<OnlineMangaItem> = comic
        .get("recommendations")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| r.get("relates").and_then(map_comick_item))
        .filter(|r| include_nsfw || !r.is_nsfw)
        .take(12)
        .collect();

    let md_hint = comic
        .pointer("/links/md")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    Some((item, recs, md_hint))
}

// ==================== WEEBCENTRAL (direct HTML/HTMX catalog & reading) ====================

static RE_WC_SERIES_LINK: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"href="https://weebcentral\.com/series/([A-Z0-9]+)/([^"]*)""#).unwrap());
static RE_WC_IMG_ALT: Lazy<Regex> = Lazy::new(|| Regex::new(r#"alt="([^"]+?)\s+cover""#).unwrap());
static RE_WC_COVER_SRC: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?:srcset|src)="(https://[^"]+/cover/[^"]+)""#).unwrap());
static RE_WC_H1: Lazy<Regex> = Lazy::new(|| Regex::new(r"<h1[^>]*>([^<]+)</h1>").unwrap());
static RE_WC_AUTHOR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"href="https://weebcentral\.com/search\?author=[^"]*"[^>]*>([^<]+)</a>"#).unwrap());
static RE_WC_TAG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"href="https://weebcentral\.com/search\?included_tag=[^"]*"[^>]*>([^<]+)</a>"#).unwrap());
static RE_WC_STATUS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?s)Status:.*?<a[^>]*>([^<]+)</a>").unwrap());
static RE_WC_DESC: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?s)Description.*?<p[^>]*>(.*?)</p>").unwrap());
static RE_WC_CHAPTER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?s)href="/chapters/([A-Z0-9]+)".*?<span class="">([^<]+)</span>.*?datetime="([^"]+)""#).unwrap()
});
static RE_WC_PAGE_IMG: Lazy<Regex> = Lazy::new(|| Regex::new(r#"<img[^>]+src="(https://[^"]+)""#).unwrap());

fn parse_weebcentral_search_cards(html: &str) -> Vec<OnlineMangaItem> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for block in html.split("<article class=\"bg-base-300").skip(1) {
        let Some(cap) = RE_WC_SERIES_LINK.captures(block) else { continue };
        let wc_id = cap[1].to_string();
        if !seen.insert(wc_id.clone()) {
            continue;
        }
        let slug = cap[2].replace('-', " ");
        let title = RE_WC_IMG_ALT
            .captures(block)
            .map(|c| strip_html(&c[1]))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| slug.clone());
        let cover_raw = RE_WC_COVER_SRC.captures(block).map(|c| c[1].to_string());
        let author = RE_WC_AUTHOR
            .captures_iter(block)
            .map(|c| strip_html(&c[1]))
            .collect::<Vec<_>>()
            .join(", ");
        let tags: Vec<String> = unique_in_order(RE_WC_TAG.captures_iter(block).map(|c| strip_html(&c[1])))
            .into_iter()
            .take(8)
            .collect();
        let status = RE_WC_STATUS
            .captures(block)
            .map(|c| match c[1].trim().to_lowercase().as_str() {
                "ongoing" => "ongoing",
                "complete" | "completed" => "completed",
                "hiatus" => "hiatus",
                "canceled" | "cancelled" => "cancelled",
                _ => "unknown",
            })
            .unwrap_or("unknown")
            .to_string();

        out.push(OnlineMangaItem {
            key: format!("wc:{wc_id}"),
            source: "weebcentral".to_string(),
            anilist_id: None,
            mangadex_id: None,
            source_id: Some(wc_id),
            title,
            alt_titles: Vec::new(),
            cover_url: proxy_online_image_url(cover_raw.as_deref()),
            banner_url: proxy_online_image_url(cover_raw.as_deref()),
            synopsis: String::new(),
            author,
            artist: String::new(),
            year: None,
            status,
            rating: None,
            popularity: None,
            genres: tags,
            tags: Vec::new(),
            is_nsfw: false,
            format_label: "Manga".to_string(),
        });
    }
    out
}

async fn browse_weebcentral(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    let limit = 24i64;
    let offset = (page - 1) * limit;
    let query = params.query.as_deref().map(str::trim).unwrap_or("");
    let sort = if !query.is_empty() {
        "Best Match"
    } else if params.sort == "latest" {
        "Latest Updates"
    } else {
        "Popularity"
    };
    let adult = if params.include_nsfw.unwrap_or(false) { "Any" } else { "False" };

    let mut qs: Vec<(&str, String)> = vec![
        ("limit", limit.to_string()),
        ("offset", offset.to_string()),
        ("sort", sort.to_string()),
        ("order", "Descending".into()),
        ("official", "Any".into()),
        ("anime", "Any".into()),
        ("adult", adult.to_string()),
        ("display_mode", "Full Display".into()),
    ];
    if !query.is_empty() {
        qs.push(("text", query.to_string()));
    }
    if let Some(g) = params.genre.as_deref().filter(|g| !g.is_empty() && *g != "all") {
        qs.push(("included_tag", g.to_string()));
    }

    let html = get_text(http, &with_query(&format!("{WEEBCENTRAL_BASE}/search/data"), &qs), TIMEOUT_MS, RETRIES)
        .await
        .unwrap_or_default();
    let items = parse_weebcentral_search_cards(&html);
    let has_next_page = (items.len() as i64) >= limit;
    OnlineBrowseResult { items, page, has_next_page }
}

async fn fetch_weebcentral_detail(http: &Client, wc_id: &str) -> Option<OnlineMangaItem> {
    if wc_id.is_empty() {
        return None;
    }
    let html = get_text(http, &format!("{WEEBCENTRAL_BASE}/series/{wc_id}"), TIMEOUT_MS, RETRIES).await?;
    let title = RE_WC_H1.captures(&html).map(|c| strip_html(&c[1])).unwrap_or_else(|| wc_id.to_string());
    let cover_raw = RE_WC_COVER_SRC.captures(&html).map(|c| c[1].to_string());
    let author = unique_in_order(RE_WC_AUTHOR.captures_iter(&html).map(|c| strip_html(&c[1]))).join(", ");
    let genres: Vec<String> = unique_in_order(RE_WC_TAG.captures_iter(&html).map(|c| strip_html(&c[1])))
        .into_iter()
        .take(10)
        .collect();
    let synopsis = RE_WC_DESC.captures(&html).map(|c| strip_html(&c[1])).unwrap_or_default();
    let status = RE_WC_STATUS
        .captures(&html)
        .map(|c| match c[1].trim().to_lowercase().as_str() {
            "ongoing" => "ongoing",
            "complete" | "completed" => "completed",
            "hiatus" => "hiatus",
            "canceled" | "cancelled" => "cancelled",
            _ => "unknown",
        })
        .unwrap_or("unknown")
        .to_string();

    Some(OnlineMangaItem {
        key: format!("wc:{wc_id}"),
        source: "weebcentral".to_string(),
        anilist_id: None,
        mangadex_id: None,
        source_id: Some(wc_id.to_string()),
        title,
        alt_titles: Vec::new(),
        cover_url: proxy_online_image_url(cover_raw.as_deref()),
        banner_url: proxy_online_image_url(cover_raw.as_deref()),
        synopsis,
        author,
        artist: String::new(),
        year: None,
        status,
        rating: None,
        popularity: None,
        genres,
        tags: Vec::new(),
        is_nsfw: false,
        format_label: "Manga".to_string(),
    })
}

fn parse_weebcentral_chapters_html(wc_id: &str, html: &str) -> (Vec<OnlineChapter>, Vec<String>) {
    let mut chapters: Vec<OnlineChapter> = Vec::new();
    for cap in RE_WC_CHAPTER.captures_iter(html) {
        let ch_id = cap[1].to_string();
        let label = strip_html(&cap[2]);
        let published_at = Some(cap[3].to_string());
        let num = label
            .split_whitespace()
            .find_map(|w| leading_float(w).map(|_| w.to_string()));
        chapters.push(OnlineChapter {
            id: format!("wc:{ch_id}"),
            manga_id: format!("wc:{wc_id}"),
            title: if num.is_some() { String::new() } else { label },
            chapter: num,
            volume: None,
            language: "en".to_string(),
            pages: 0,
            scanlation_group: "WeebCentral".to_string(),
            published_at,
        });
    }
    chapters.reverse();
    chapters.sort_by(|a, b| {
        let na = a.chapter.as_deref().and_then(leading_float);
        let nb = b.chapter.as_deref().and_then(leading_float);
        match (na, nb) {
            (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
            _ => std::cmp::Ordering::Equal,
        }
    });
    let langs = if chapters.is_empty() { Vec::new() } else { vec!["en".to_string()] };
    (chapters, langs)
}

async fn fetch_weebcentral_chapters(http: &Client, wc_id: &str) -> (Vec<OnlineChapter>, Vec<String>) {
    if wc_id.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let html = get_text(http, &format!("{WEEBCENTRAL_BASE}/series/{wc_id}/full-chapter-list"), TIMEOUT_MS, RETRIES)
        .await
        .unwrap_or_default();
    parse_weebcentral_chapters_html(wc_id, &html)
}

async fn match_weebcentral_chapters(http: &Client, title: &str) -> Option<(Vec<OnlineChapter>, Vec<String>)> {
    let res = browse_weebcentral(
        http,
        &OnlineBrowseParams {
            source: "weebcentral".into(),
            sort: "trending".into(),
            query: Some(title.to_string()),
            genre: None,
            page: Some(1),
            per_page: Some(6),
            include_nsfw: Some(true),
            language: None,
        },
    )
    .await;
    let best = res
        .items
        .into_iter()
        .max_by(|a, b| {
            title_similarity(title, &a.title)
                .partial_cmp(&title_similarity(title, &b.title))
                .unwrap_or(std::cmp::Ordering::Equal)
        })?;
    if title_similarity(title, &best.title) < 0.72 {
        return None;
    }
    let wc_id = best.source_id?;
    let (chapters, langs) = fetch_weebcentral_chapters(http, &wc_id).await;
    if chapters.is_empty() { None } else { Some((chapters, langs)) }
}

async fn fetch_weebcentral_chapter_pages(http: &Client, ch_id: &str) -> Vec<OnlinePageRef> {
    let url = format!("{WEEBCENTRAL_BASE}/chapters/{ch_id}/images?is_prev=False&current_page=1&reading_style=long_strip");
    let Some(html) = get_text(http, &url, TIMEOUT_MS, RETRIES).await else {
        return Vec::new();
    };
    let urls = unique_in_order(
        RE_WC_PAGE_IMG
            .captures_iter(&html)
            .map(|c| c[1].to_string())
            .filter(|u| !u.contains("/static/")),
    );
    urls.into_iter()
        .enumerate()
        .map(|(index, raw_url)| {
            let name = raw_url.rsplit('/').next().unwrap_or("page.jpg").split('?').next().unwrap_or("page.jpg").to_string();
            let url = proxy_online_image_url(Some(&raw_url)).unwrap_or_else(|| raw_url.clone());
            OnlinePageRef { index, name, raw_url, url }
        })
        .collect()
}

// ==================== NHENTAI (18+ doujinshi API v2) ====================

static RE_NH_BRACKETS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[[^\]]*\]|\([^)]*\)").unwrap());

fn clean_nh_title(raw: &str) -> String {
    let stripped = RE_NH_BRACKETS.replace_all(raw, " ");
    let collapsed = RE_WS.replace_all(&stripped, " ").trim().to_string();
    if collapsed.is_empty() { raw.trim().to_string() } else { collapsed }
}

fn map_nhentai_list_item(g: &Value) -> Option<OnlineMangaItem> {
    let id = g.get("id").and_then(Value::as_i64)?;
    let raw_title = g
        .get("english_title")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| g.get("japanese_title").and_then(Value::as_str).filter(|s| !s.is_empty()))
        .map(str::to_string)
        .unwrap_or_else(|| format!("#{id}"));
    let title = clean_nh_title(&raw_title);
    let alt_titles = unique_in_order(
        [g.get("english_title"), g.get("japanese_title")]
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    );
    let thumb_raw = g
        .get("thumbnail")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(|p| format!("https://t3.nhentai.net/{}", p.trim_start_matches('/')));
    let pages = g.get("num_pages").and_then(Value::as_i64).unwrap_or(0);

    Some(OnlineMangaItem {
        key: format!("nh:{id}"),
        source: "nhentai".to_string(),
        anilist_id: None,
        mangadex_id: None,
        source_id: Some(id.to_string()),
        title,
        alt_titles,
        cover_url: proxy_online_image_url(thumb_raw.as_deref()),
        banner_url: proxy_online_image_url(thumb_raw.as_deref()),
        synopsis: if pages > 0 { format!("Gallery #{id} · {pages} pages") } else { format!("Gallery #{id}") },
        author: String::new(),
        artist: String::new(),
        year: None,
        status: "completed".to_string(),
        rating: None,
        popularity: g.get("num_favorites").and_then(Value::as_i64),
        genres: Vec::new(),
        tags: Vec::new(),
        is_nsfw: true,
        format_label: "Doujinshi".to_string(),
    })
}

fn parse_nhentai_code(query: &str) -> Option<i64> {
    let trimmed = query.trim().trim_start_matches('#').trim();
    if (4..=7).contains(&trimmed.len()) && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        trimmed.parse::<i64>().ok().filter(|&id| id > 0)
    } else {
        None
    }
}

async fn browse_nhentai(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    if !params.include_nsfw.unwrap_or(false) {
        return OnlineBrowseResult { items: Vec::new(), page, has_next_page: false };
    }

    let query_text = params.query.as_deref().map(str::trim).unwrap_or("");
    if page == 1 {
        if let Some(code) = parse_nhentai_code(query_text) {
            if let Some(g) = get_json(http, &format!("{NHENTAI_API}/galleries/{code}"), TIMEOUT_MS, RETRIES).await {
                if let (Some(item), _, _) = map_nhentai_gallery(&g) {
                    return OnlineBrowseResult { items: vec![item], page: 1, has_next_page: false };
                }
            }
            return OnlineBrowseResult { items: Vec::new(), page: 1, has_next_page: false };
        }
    }
    let genre_text = params.genre.as_deref().filter(|g| !g.is_empty() && *g != "all");
    let use_latest_feed = query_text.is_empty() && genre_text.is_none() && params.sort == "latest";

    let url = if use_latest_feed {
        with_query(&format!("{NHENTAI_API}/galleries"), &[("page", page.to_string())])
    } else {
        let mut terms: Vec<String> = Vec::new();
        if !query_text.is_empty() {
            terms.push(query_text.to_string());
        } else if params.language.as_deref() == Some("en") {
            terms.push("language:english".to_string());
        }
        if let Some(g) = genre_text {
            terms.push(format!("tag:\"{}\"", g.to_lowercase()));
        }
        let q = if terms.is_empty() { "*".to_string() } else { terms.join(" ") };
        let sort = match params.sort.as_str() {
            "trending" => "popular-today",
            "top_rated" => "popular-week",
            "latest" => "date",
            _ => "popular",
        };
        with_query(
            &format!("{NHENTAI_API}/search"),
            &[("query", q), ("sort", sort.to_string()), ("page", page.to_string())],
        )
    };

    let resp = get_json(http, &url, TIMEOUT_MS, RETRIES).await;
    let items: Vec<OnlineMangaItem> = resp
        .as_ref()
        .and_then(|r| r.get("result"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(map_nhentai_list_item).collect())
        .unwrap_or_default();
    let num_pages = resp.as_ref().and_then(|r| r.get("num_pages")).and_then(Value::as_i64).unwrap_or(0);
    let has_next_page = if num_pages > 0 { page < num_pages } else { !items.is_empty() };
    OnlineBrowseResult { items, page, has_next_page }
}

async fn fetch_nhentai_detail(http: &Client, nh_id: &str) -> (Option<OnlineMangaItem>, Vec<OnlineChapter>, Vec<String>) {
    let Ok(id) = nh_id.trim().parse::<i64>() else {
        return (None, Vec::new(), Vec::new());
    };
    let Some(g) = get_json(http, &format!("{NHENTAI_API}/galleries/{id}"), TIMEOUT_MS, RETRIES).await else {
        return (None, Vec::new(), Vec::new());
    };
    map_nhentai_gallery(&g)
}

fn map_nhentai_gallery(g: &Value) -> (Option<OnlineMangaItem>, Vec<OnlineChapter>, Vec<String>) {
    let Some(id) = g.get("id").and_then(Value::as_i64).filter(|&id| id > 0) else {
        return (None, Vec::new(), Vec::new());
    };

    let by_type = |kind: &str| -> Vec<String> {
        g.get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|t| t.get("type").and_then(Value::as_str) == Some(kind))
            .filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_string))
            .collect()
    };

    let title_of = |k: &str| g.pointer(&format!("/title/{k}")).and_then(Value::as_str).filter(|s| !s.is_empty());
    let raw_title = title_of("pretty")
        .or_else(|| title_of("english"))
        .or_else(|| title_of("japanese"))
        .map(str::to_string)
        .unwrap_or_else(|| format!("#{id}"));
    let alt_titles = unique_in_order(
        [title_of("english"), title_of("japanese"), title_of("pretty")]
            .into_iter()
            .flatten()
            .map(str::to_string),
    );

    let artists = by_type("artist");
    let groups = by_type("group");
    let parodies: Vec<String> = by_type("parody").into_iter().filter(|p| p != "original").collect();
    let tags: Vec<String> = by_type("tag").into_iter().take(18).collect();
    let langs: Vec<String> = by_type("language").into_iter().filter(|l| l != "translated").collect();
    let num_pages = g.get("num_pages").and_then(Value::as_i64).unwrap_or(0);

    let cover_path = g
        .pointer("/cover/path")
        .or_else(|| g.pointer("/thumbnail/path"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let cover_raw = cover_path.map(|p| format!("https://t3.nhentai.net/{}", p.trim_start_matches('/')));

    let mut synopsis_parts = vec![format!("Gallery #{id} · {num_pages} pages")];
    if !parodies.is_empty() {
        synopsis_parts.push(format!("Parody: {}", parodies.join(", ")));
    }
    if !langs.is_empty() {
        synopsis_parts.push(format!("Language: {}", langs.join(", ")));
    }

    let primary_lang = match langs.first().map(|s| s.to_lowercase()).as_deref() {
        Some("japanese") => "ja",
        Some("chinese") => "zh",
        Some("korean") => "ko",
        Some("spanish") => "es",
        _ => "en",
    }
    .to_string();

    let item = OnlineMangaItem {
        key: format!("nh:{id}"),
        source: "nhentai".to_string(),
        anilist_id: None,
        mangadex_id: None,
        source_id: Some(id.to_string()),
        title: clean_nh_title(&raw_title),
        alt_titles,
        cover_url: proxy_online_image_url(cover_raw.as_deref()),
        banner_url: proxy_online_image_url(cover_raw.as_deref()),
        synopsis: synopsis_parts.join("\n\n"),
        author: artists.join(", "),
        artist: artists.join(", "),
        year: None,
        status: "completed".to_string(),
        rating: None,
        popularity: g.get("num_favorites").and_then(Value::as_i64),
        genres: tags.iter().take(6).cloned().collect(),
        tags,
        is_nsfw: true,
        format_label: "Doujinshi".to_string(),
    };

    let chapters = if num_pages > 0 {
        vec![OnlineChapter {
            id: format!("nh:{id}"),
            manga_id: format!("nh:{id}"),
            title: "Full Gallery".to_string(),
            chapter: Some("1".to_string()),
            volume: None,
            language: primary_lang.clone(),
            pages: num_pages,
            scanlation_group: if groups.is_empty() { artists.join(", ") } else { groups.join(", ") },
            published_at: None,
        }]
    } else {
        Vec::new()
    };
    let available_languages = if chapters.is_empty() { Vec::new() } else { vec![primary_lang] };
    (Some(item), chapters, available_languages)
}

async fn fetch_nhentai_chapter_pages(http: &Client, nh_id: &str) -> Vec<OnlinePageRef> {
    let Ok(id) = nh_id.trim().parse::<i64>() else {
        return Vec::new();
    };
    let Some(g) = get_json(http, &format!("{NHENTAI_API}/galleries/{id}"), TIMEOUT_MS, RETRIES).await else {
        return Vec::new();
    };
    g.get("pages")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, p)| {
            let path = p.get("path").and_then(Value::as_str).filter(|s| !s.is_empty())?;
            let raw_url = format!("https://i3.nhentai.net/{}", path.trim_start_matches('/'));
            let name = path.rsplit('/').next().unwrap_or("page.jpg").to_string();
            let url = proxy_online_image_url(Some(&raw_url)).unwrap_or_else(|| raw_url.clone());
            Some(OnlinePageRef { index, name, raw_url, url })
        })
        .collect()
}

pub async fn browse_online(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    match params.source.as_str() {
        "mangadex" => browse_mangadex(http, params).await,
        "comick" => browse_comick(http, params).await,
        "weebcentral" => browse_weebcentral(http, params).await,
        "mangapill" => browse_mangapill(http, params).await,
        "nhentai" => browse_nhentai(http, params).await,
        _ => browse_anilist(http, params).await,
    }
}

// ==================== MANGAPILL (English aggregator fallback) ====================

static RE_MP_TITLE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"<div class="[^"]*font-black[^"]*"[^>]*>([^<]+)</div>"#).unwrap());
static RE_MP_IMG: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"data-src="(https://[^"]+)""#).unwrap());
static RE_MP_CHAPTER: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"href="/chapters/([^"]+)"[^>]*>([^<]+)</a>"#).unwrap());

fn parse_mangapill_search(html: &str) -> Vec<(String, String, Option<String>)> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for block in html.split("href=\"/manga/").skip(1) {
        let Some(end_q) = block.find('"') else { continue };
        let mp_path = block[..end_q].to_string();
        if !seen.insert(mp_path.clone()) {
            continue;
        }
        let slug_title = mp_path.split('/').nth(1).unwrap_or("").replace('-', " ");
        let title = RE_MP_TITLE
            .captures(block)
            .map(|c| strip_html(&c[1]))
            .filter(|s| !s.is_empty())
            .unwrap_or(slug_title);
        let cover = RE_MP_IMG.captures(block).map(|c| c[1].to_string());
        out.push((mp_path, title, cover));
    }
    out
}

async fn browse_mangapill(http: &Client, params: &OnlineBrowseParams) -> OnlineBrowseResult {
    let page = params.page.unwrap_or(1).max(1);
    if page > 1 {
        return OnlineBrowseResult { items: Vec::new(), page, has_next_page: false };
    }
    let query = params.query.as_deref().map(str::trim).unwrap_or("");
    let url = if query.is_empty() {
        format!("{MANGAPILL_BASE}/mangas/new")
    } else {
        with_query(&format!("{MANGAPILL_BASE}/search"), &[("q", query.to_string())])
    };
    let html = get_text(http, &url, TIMEOUT_MS, RETRIES).await.unwrap_or_default();
    let items = parse_mangapill_search(&html)
        .into_iter()
        .take(24)
        .map(|(mp_path, title, cover)| OnlineMangaItem {
            key: format!("mp:{mp_path}"),
            source: "mangapill".to_string(),
            anilist_id: None,
            mangadex_id: None,
            source_id: Some(mp_path),
            title,
            alt_titles: Vec::new(),
            cover_url: proxy_online_image_url(cover.as_deref()),
            banner_url: proxy_online_image_url(cover.as_deref()),
            synopsis: String::new(),
            author: String::new(),
            artist: String::new(),
            year: None,
            status: "unknown".to_string(),
            rating: None,
            popularity: None,
            genres: Vec::new(),
            tags: Vec::new(),
            is_nsfw: false,
            format_label: "Manga".to_string(),
        })
        .collect();
    OnlineBrowseResult { items, page, has_next_page: false }
}

fn parse_mangapill_chapters_html(mp_path: &str, html: &str) -> (Vec<OnlineChapter>, Vec<String>) {
    let mut chapters = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for cap in RE_MP_CHAPTER.captures_iter(html) {
        let ch_path = cap[1].to_string();
        if !seen.insert(ch_path.clone()) {
            continue;
        }
        let label = strip_html(&cap[2]);
        let num = label
            .split_whitespace()
            .find_map(|w| leading_float(w).map(|_| w.to_string()));
        chapters.push(OnlineChapter {
            id: format!("mp:{ch_path}"),
            manga_id: format!("mp:{mp_path}"),
            title: if num.is_some() { String::new() } else { label },
            chapter: num,
            volume: None,
            language: "en".to_string(),
            pages: 0,
            scanlation_group: "MangaPill".to_string(),
            published_at: None,
        });
    }
    chapters.reverse();
    chapters.sort_by(|a, b| {
        let na = a.chapter.as_deref().and_then(leading_float);
        let nb = b.chapter.as_deref().and_then(leading_float);
        match (na, nb) {
            (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
            _ => std::cmp::Ordering::Equal,
        }
    });
    let langs = if chapters.is_empty() { Vec::new() } else { vec!["en".to_string()] };
    (chapters, langs)
}

async fn fetch_mangapill_chapters(http: &Client, mp_path: &str) -> (Vec<OnlineChapter>, Vec<String>) {
    if mp_path.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let html = get_text(http, &format!("{MANGAPILL_BASE}/manga/{mp_path}"), TIMEOUT_MS, RETRIES)
        .await
        .unwrap_or_default();
    parse_mangapill_chapters_html(mp_path, &html)
}

async fn match_mangapill_chapters(http: &Client, title: &str) -> Option<(Vec<OnlineChapter>, Vec<String>)> {
    let url = with_query(&format!("{MANGAPILL_BASE}/search"), &[("q", title.trim().to_string())]);
    let html = get_text(http, &url, TIMEOUT_MS, RETRIES).await?;
    let best = parse_mangapill_search(&html)
        .into_iter()
        .max_by(|a, b| {
            title_similarity(title, &a.1)
                .partial_cmp(&title_similarity(title, &b.1))
                .unwrap_or(std::cmp::Ordering::Equal)
        })?;
    if title_similarity(title, &best.1) < 0.72 {
        return None;
    }
    let (chapters, langs) = fetch_mangapill_chapters(http, &best.0).await;
    if chapters.is_empty() { None } else { Some((chapters, langs)) }
}

async fn fetch_mangapill_chapter_pages(http: &Client, ch_path: &str) -> Vec<OnlinePageRef> {
    let Some(html) = get_text(http, &format!("{MANGAPILL_BASE}/chapters/{ch_path}"), TIMEOUT_MS, RETRIES).await else {
        return Vec::new();
    };
    let urls = unique_in_order(RE_MP_IMG.captures_iter(&html).map(|c| c[1].to_string()));
    urls.into_iter()
        .enumerate()
        .map(|(index, raw_url)| {
            let name = raw_url.rsplit('/').next().unwrap_or("page.jpg").split('?').next().unwrap_or("page.jpg").to_string();
            let url = proxy_online_image_url(Some(&raw_url)).unwrap_or_else(|| raw_url.clone());
            OnlinePageRef { index, name, raw_url, url }
        })
        .collect()
}

async fn resolve_multi_chapter_sources(
    http: &Client,
    title: &str,
    mangadex_id: Option<&str>,
    include_nsfw: bool,
) -> (Vec<OnlineChapter>, Vec<String>, Vec<OnlineChapterSourceOption>, Option<String>) {
    let (md_res, wc_res, mp_res) = tokio::join!(
        async {
            match mangadex_id {
                Some(id) => fetch_online_chapters(http, id, include_nsfw).await,
                None => (Vec::new(), Vec::new()),
            }
        },
        match_weebcentral_chapters(http, title),
        match_mangapill_chapters(http, title),
    );

    let mut options: Vec<OnlineChapterSourceOption> = Vec::new();
    if !md_res.0.is_empty() {
        options.push(OnlineChapterSourceOption {
            source: "mangadex".into(),
            label: "MangaDex".into(),
            chapters: md_res.0,
            available_languages: md_res.1,
        });
    }
    if let Some((chapters, langs)) = wc_res {
        if !chapters.is_empty() {
            options.push(OnlineChapterSourceOption {
                source: "weebcentral".into(),
                label: "WeebCentral".into(),
                chapters,
                available_languages: langs,
            });
        }
    }
    if let Some((chapters, langs)) = mp_res {
        if !chapters.is_empty() {
            options.push(OnlineChapterSourceOption {
                source: "mangapill".into(),
                label: "MangaPill".into(),
                chapters,
                available_languages: langs,
            });
        }
    }

    if options.is_empty() {
        return (Vec::new(), Vec::new(), Vec::new(), None);
    }

    let en_count = |opt: &OnlineChapterSourceOption| -> usize {
        opt.chapters.iter().filter(|c| c.language == "en").count()
    };
    let best_idx = options
        .iter()
        .enumerate()
        .max_by_key(|(_, opt)| {
            let en = en_count(opt);
            // On ties, prefer MangaDex (2) > WeebCentral (1) > MangaPill (0)
            let prio = match opt.source.as_str() {
                "mangadex" => 2usize,
                "weebcentral" => 1,
                _ => 0,
            };
            (en, opt.chapters.len(), prio)
        })
        .map(|(i, _)| i)
        .unwrap_or(0);

    let best = &options[best_idx];
    (
        best.chapters.clone(),
        best.available_languages.clone(),
        options.clone(),
        Some(best.source.clone()),
    )
}

pub async fn fetch_online_manga_detail(http: &Client, item: OnlineMangaItem, include_nsfw: bool) -> OnlineMangaDetail {
    let mut resolved = item.clone();
    let mut recommendations: Vec<OnlineMangaItem> = Vec::new();
    let mut relations: Vec<OnlineMangaRelation> = Vec::new();
    let mut mangadex_id: Option<String> = item.mangadex_id.clone().filter(|s| !s.is_empty());

    let mut chapter_sources: Vec<OnlineChapterSourceOption> = Vec::new();
    let mut active_chapter_source: Option<String> = None;

    let (chapters, available_languages, source_url) = match item.source.as_str() {
        "anilist" => {
            if let Some(anilist_id) = item.anilist_id {
                if let Some((detail, recs, rels)) = fetch_anilist_detail(http, anilist_id, include_nsfw).await {
                    resolved = detail;
                    recommendations = recs;
                    relations = rels;
                }
            }
            if mangadex_id.is_none() {
                let mut titles = vec![resolved.title.clone()];
                titles.extend(resolved.alt_titles.iter().cloned());
                mangadex_id = match_mangadex_by_title(http, &titles, include_nsfw).await;
            }
            let (chapters, available_languages, opts, active_src) =
                resolve_multi_chapter_sources(http, &resolved.title, mangadex_id.as_deref(), include_nsfw).await;
            chapter_sources = opts;
            active_chapter_source = active_src;
            let source_url = resolved.anilist_id.map(|id| format!("https://anilist.co/manga/{id}"));
            (chapters, available_languages, source_url)
        }
        "comick" => {
            let slug = item
                .source_id
                .clone()
                .or_else(|| item.key.strip_prefix("ck:").map(str::to_string))
                .unwrap_or_default();
            if !slug.is_empty() {
                if let Some((detail, recs, md_hint)) = fetch_comick_detail(http, &slug, include_nsfw).await {
                    resolved = detail;
                    recommendations = recs;
                    if mangadex_id.is_none() {
                        mangadex_id = md_hint;
                    }
                }
            }
            if mangadex_id.is_none() {
                let mut titles = vec![resolved.title.clone()];
                titles.extend(resolved.alt_titles.iter().cloned());
                mangadex_id = match_mangadex_by_title(http, &titles, include_nsfw).await;
            }
            let (chapters, available_languages, opts, active_src) =
                resolve_multi_chapter_sources(http, &resolved.title, mangadex_id.as_deref(), include_nsfw).await;
            chapter_sources = opts;
            active_chapter_source = active_src;
            let source_url = if !slug.is_empty() { Some(format!("https://comick.dev/comic/{slug}")) } else { None };
            (chapters, available_languages, source_url)
        }
        "weebcentral" => {
            let wc_id = item
                .source_id
                .clone()
                .or_else(|| item.key.strip_prefix("wc:").map(str::to_string))
                .unwrap_or_default();
            let (detail_opt, (chapters, available_languages)) =
                tokio::join!(fetch_weebcentral_detail(http, &wc_id), fetch_weebcentral_chapters(http, &wc_id));
            if let Some(detail) = detail_opt {
                resolved = detail;
            }
            let source_url = if !wc_id.is_empty() { Some(format!("{WEEBCENTRAL_BASE}/series/{wc_id}")) } else { None };
            (chapters, available_languages, source_url)
        }
        "nhentai" => {
            let nh_id = item
                .source_id
                .clone()
                .or_else(|| item.key.strip_prefix("nh:").map(str::to_string))
                .unwrap_or_default();
            let (detail_opt, chapters, available_languages) = fetch_nhentai_detail(http, &nh_id).await;
            if let Some(detail) = detail_opt {
                resolved = detail;
            }
            let source_url = if !nh_id.is_empty() { Some(format!("https://nhentai.net/g/{nh_id}/")) } else { None };
            (chapters, available_languages, source_url)
        }
        _ => {
            if let Some(id) = mangadex_id.clone() {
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
            let (chapters, available_languages, opts, active_src) =
                resolve_multi_chapter_sources(http, &resolved.title, mangadex_id.as_deref(), include_nsfw).await;
            chapter_sources = opts;
            active_chapter_source = active_src;
            let source_url = mangadex_id.as_ref().map(|id| format!("https://mangadex.org/title/{id}"));
            (chapters, available_languages, source_url)
        }
    };

    let need_rels = relations.is_empty() && resolved.source != "nhentai";
    let need_similar = recommendations.is_empty();
    let (extra_rels, extra_similar, same_creator) = tokio::join!(
        async {
            if need_rels {
                fetch_anilist_relations_by_title(http, resolved.anilist_id, &resolved.title, include_nsfw).await
            } else {
                Vec::new()
            }
        },
        async {
            if need_similar {
                fetch_similar_by_genre(http, &resolved, include_nsfw).await
            } else {
                Vec::new()
            }
        },
        fetch_same_creator(http, &resolved, include_nsfw),
    );
    if relations.is_empty() {
        relations = extra_rels;
    }
    if recommendations.is_empty() {
        recommendations = extra_similar;
    }

    OnlineMangaDetail {
        item: resolved,
        mangadex_id,
        source_url,
        chapters,
        available_languages,
        recommendations,
        relations,
        same_creator,
        chapter_sources,
        active_chapter_source,
    }
}

pub struct OnlinePageRef {
    pub index: usize,
    pub name: String,
    pub raw_url: String,
    pub url: String,
}

/// Page image URLs of a chapter, routed by chapter ID prefix (`wc:` WeebCentral, `nh:` nhentai,
/// otherwise MangaDex@Home).
pub async fn fetch_online_chapter_pages(http: &Client, chapter_id: &str, prefer_data_saver: bool) -> Vec<OnlinePageRef> {
    if let Some(wc_ch_id) = chapter_id.strip_prefix("wc:") {
        return fetch_weebcentral_chapter_pages(http, wc_ch_id).await;
    }
    if let Some(mp_ch_path) = chapter_id.strip_prefix("mp:") {
        return fetch_mangapill_chapter_pages(http, mp_ch_path).await;
    }
    if let Some(nh_id) = chapter_id.strip_prefix("nh:") {
        return fetch_nhentai_chapter_pages(http, nh_id).await;
    }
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
            .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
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

// ==================== FOLLOW LIST IMPORT / EXPORT (CSV & MAL XML) ====================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedFollowEntry {
    pub title: String,
    pub alt_titles: Vec<String>,
    pub anilist_id: Option<i64>,
    pub mangadex_id: Option<String>,
}

fn normalize_follow_title(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

fn csv_escape(field: &str) -> String {
    if field.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

fn parse_csv_records(raw: &str) -> Vec<Vec<String>> {
    let text = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let mut records: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(c);
            }
        } else {
            match c {
                '"' if field.is_empty() => in_quotes = true,
                ',' => {
                    row.push(field.trim().to_string());
                    field.clear();
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(field.trim().to_string());
                    field.clear();
                    if row.iter().any(|cell| !cell.is_empty()) {
                        records.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                '\n' => {
                    row.push(field.trim().to_string());
                    field.clear();
                    if row.iter().any(|cell| !cell.is_empty()) {
                        records.push(std::mem::take(&mut row));
                    } else {
                        row.clear();
                    }
                }
                _ => field.push(c),
            }
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field.trim().to_string());
        if row.iter().any(|cell| !cell.is_empty()) {
            records.push(row);
        }
    }
    records
}

fn extract_ids_from_url(url: &str) -> (Option<i64>, Option<String>) {
    static RE_AL_URL: Lazy<Regex> = Lazy::new(|| Regex::new(r"anilist\.co/manga/(\d+)").unwrap());
    static RE_MD_URL: Lazy<Regex> = Lazy::new(|| Regex::new(r"mangadex\.org/title/([0-9a-fA-F-]{36})").unwrap());
    let al = RE_AL_URL.captures(url).and_then(|c| c[1].parse::<i64>().ok());
    let md = RE_MD_URL.captures(url).map(|c| c[1].to_string());
    (al, md)
}

pub fn parse_follow_list_csv(raw: &str) -> Result<(Vec<ImportedFollowEntry>, Vec<String>), String> {
    let records = parse_csv_records(raw);
    if records.is_empty() {
        return Err("CSV file is empty".to_string());
    }

    let first_lower: Vec<String> = records[0].iter().map(|h| h.to_lowercase().replace(' ', "_")).collect();
    let find_col = |names: &[&str]| -> Option<usize> {
        first_lower.iter().position(|h| names.iter().any(|n| h == n))
    };

    let title_col = find_col(&["title", "name", "manga_title", "series_title", "series", "manga"]);
    let has_header = title_col.is_some()
        || find_col(&["id", "url", "status", "source", "author", "mangadex_id", "anilist_id"]).is_some();

    let title_idx = title_col.unwrap_or(0);
    let alt_idx = find_col(&["alt_titles", "alt_title", "synonyms", "alternative_titles"]);
    let al_idx = find_col(&["anilist_id", "anilist"]);
    let md_idx = find_col(&["mangadex_id", "mangadex"]);
    let url_idx = find_col(&["url", "link"]);

    let data_rows = if has_header { &records[1..] } else { &records[..] };
    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, row) in data_rows.iter().enumerate() {
        let title = row.get(title_idx).map(|s| s.trim()).unwrap_or("");
        if title.is_empty() {
            errors.push(format!("Row {} is missing a manga title", idx + if has_header { 2 } else { 1 }));
            continue;
        }
        let alt_titles = alt_idx
            .and_then(|i| row.get(i))
            .map(|s| {
                s.split([';', '|'])
                    .map(str::trim)
                    .filter(|t| !t.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let mut anilist_id = al_idx.and_then(|i| row.get(i)).and_then(|s| s.trim().parse::<i64>().ok());
        let mut mangadex_id = md_idx
            .and_then(|i| row.get(i))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if let Some(url) = url_idx.and_then(|i| row.get(i)) {
            let (u_al, u_md) = extract_ids_from_url(url);
            if anilist_id.is_none() {
                anilist_id = u_al;
            }
            if mangadex_id.is_none() {
                mangadex_id = u_md;
            }
        }

        entries.push(ImportedFollowEntry {
            title: title.to_string(),
            alt_titles,
            anilist_id,
            mangadex_id,
        });
    }

    if entries.is_empty() && errors.is_empty() {
        return Err("No manga entries found in CSV".to_string());
    }
    Ok((entries, errors))
}

pub fn parse_follow_list_mal_xml(raw: &str) -> Result<(Vec<ImportedFollowEntry>, Vec<String>), String> {
    let text = raw.strip_prefix('\u{FEFF}').unwrap_or(raw);
    let doc = roxmltree::Document::parse(text).map_err(|e| format!("Invalid MAL XML: {e}"))?;
    let root = doc.root_element();
    if root.tag_name().name() != "myanimelist" && doc.descendants().all(|n| n.tag_name().name() != "manga") {
        return Err("XML file does not look like a MyAnimeList manga export".to_string());
    }

    let mut entries = Vec::new();
    let mut errors = Vec::new();
    for (idx, node) in doc.descendants().filter(|n| n.tag_name().name() == "manga").enumerate() {
        let child_text = |tag: &str| -> Option<String> {
            node.children()
                .find(|c| c.tag_name().name() == tag)
                .and_then(|c| c.text())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        };
        let Some(title) = child_text("manga_title").or_else(|| child_text("series_title")) else {
            errors.push(format!("MAL <manga> entry #{} is missing <manga_title>", idx + 1));
            continue;
        };
        entries.push(ImportedFollowEntry {
            title,
            alt_titles: Vec::new(),
            anilist_id: None,
            mangadex_id: None,
        });
    }

    if entries.is_empty() && errors.is_empty() {
        return Err("No <manga> entries found in MAL XML".to_string());
    }
    Ok((entries, errors))
}

pub fn export_follow_list_csv(favorites: &[OnlineFavorite]) -> String {
    let mut lines = vec![
        "title,source,key,anilist_id,mangadex_id,source_id,author,status,format,year,is_nsfw,url".to_string(),
    ];
    for fav in favorites {
        let it = &fav.item;
        let url = match it.source.as_str() {
            "anilist" => it.anilist_id.map(|id| format!("https://anilist.co/manga/{id}")).unwrap_or_default(),
            "mangadex" => it.mangadex_id.as_ref().map(|id| format!("https://mangadex.org/title/{id}")).unwrap_or_default(),
            "comick" => it.source_id.as_ref().map(|id| format!("https://comick.dev/comic/{id}")).unwrap_or_default(),
            "weebcentral" => it.source_id.as_ref().map(|id| format!("{WEEBCENTRAL_BASE}/series/{id}")).unwrap_or_default(),
            "nhentai" => it.source_id.as_ref().map(|id| format!("https://nhentai.net/g/{id}/")).unwrap_or_default(),
            _ => String::new(),
        };
        let row = [
            csv_escape(&it.title),
            csv_escape(&it.source),
            csv_escape(&it.key),
            it.anilist_id.map(|v| v.to_string()).unwrap_or_default(),
            csv_escape(it.mangadex_id.as_deref().unwrap_or("")),
            csv_escape(it.source_id.as_deref().unwrap_or("")),
            csv_escape(&it.author),
            csv_escape(&it.status),
            csv_escape(&it.format_label),
            it.year.map(|v| v.to_string()).unwrap_or_default(),
            if it.is_nsfw { "true".to_string() } else { "false".to_string() },
            csv_escape(&url),
        ]
        .join(",");
        lines.push(row);
    }
    lines.join("\n")
}

pub fn export_follow_list_mal_xml(favorites: &[OnlineFavorite]) -> String {
    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<myanimelist>\n  <myinfo>\n    <user_export_type>2</user_export_type>\n");
    xml.push_str(&format!("    <user_total_manga>{}</user_total_manga>\n  </myinfo>\n", favorites.len()));
    for fav in favorites {
        let it = &fav.item;
        let db_id = it
            .anilist_id
            .filter(|&id| id > 0)
            .unwrap_or(0);
        xml.push_str("  <manga>\n");
        xml.push_str(&format!("    <manga_mangadb_id>{db_id}</manga_mangadb_id>\n"));
        xml.push_str(&format!("    <manga_title>{}</manga_title>\n", xml_escape(&it.title)));
        xml.push_str("    <manga_volumes>0</manga_volumes>\n");
        xml.push_str("    <manga_chapters>0</manga_chapters>\n");
        xml.push_str("    <my_id>0</my_id>\n");
        xml.push_str("    <my_read_volumes>0</my_read_volumes>\n");
        xml.push_str("    <my_read_chapters>0</my_read_chapters>\n");
        xml.push_str("    <my_status>Reading</my_status>\n");
        xml.push_str("    <update_on_import>1</update_on_import>\n");
        xml.push_str("  </manga>\n");
    }
    xml.push_str("</myanimelist>\n");
    xml
}

async fn match_online_item_for_import(http: &Client, entry: &ImportedFollowEntry) -> Option<OnlineMangaItem> {
    if let Some(md_id) = entry.mangadex_id.as_deref() {
        let qs: Vec<(&str, String)> = vec![
            ("includes[]", "cover_art".into()),
            ("includes[]", "author".into()),
            ("includes[]", "artist".into()),
        ];
        if let Some(resp) = get_json(http, &with_query(&format!("{MANGADEX_API}/manga/{md_id}"), &qs), TIMEOUT_MS, RETRIES).await {
            if let Some(mapped) = resp.get("data").and_then(map_mangadex_item) {
                return Some(mapped);
            }
        }
    }
    if let Some(al_id) = entry.anilist_id {
        if let Some((item, _, _)) = fetch_anilist_detail(http, al_id, true).await {
            return Some(item);
        }
    }

    let mut search_titles = vec![entry.title.clone()];
    search_titles.extend(entry.alt_titles.iter().cloned());

    let best_from = |items: Vec<OnlineMangaItem>| -> Option<(f64, OnlineMangaItem)> {
        let mut best: Option<(f64, OnlineMangaItem)> = None;
        for it in items {
            let mut candidates = vec![it.title.as_str()];
            for alt in &it.alt_titles {
                candidates.push(alt.as_str());
            }
            let score = search_titles
                .iter()
                .flat_map(|q| candidates.iter().map(move |c| title_similarity(q, c)))
                .fold(0.0_f64, f64::max);
            if score >= 0.72 && best.as_ref().is_none_or(|(b, _)| score > *b) {
                best = Some((score, it));
            }
        }
        best
    };

    let make_params = |source: &str, q: &str| OnlineBrowseParams {
        source: source.to_string(),
        sort: "popular".to_string(),
        query: Some(q.to_string()),
        genre: None,
        page: Some(1),
        per_page: Some(6),
        include_nsfw: Some(true),
        language: Some("prefer_en".to_string()),
    };

    for src in ["anilist", "mangadex", "comick", "weebcentral"] {
        let res = browse_online(http, &make_params(src, &entry.title)).await;
        if let Some((_, item)) = best_from(res.items) {
            return Some(item);
        }
    }
    None
}

fn is_duplicate_follow(entry: &ImportedFollowEntry, existing_items: &[OnlineMangaItem], seen_norm: &std::collections::HashSet<String>) -> bool {
    let norm = normalize_follow_title(&entry.title);
    if !norm.is_empty() && seen_norm.contains(&norm) {
        return true;
    }
    for ex in existing_items {
        if let (Some(a), Some(b)) = (entry.anilist_id, ex.anilist_id) {
            if a == b {
                return true;
            }
        }
        if let (Some(a), Some(b)) = (&entry.mangadex_id, &ex.mangadex_id) {
            if a == b {
                return true;
            }
        }
        if !norm.is_empty() && normalize_follow_title(&ex.title) == norm {
            return true;
        }
        if title_similarity(&entry.title, &ex.title) >= 0.92 {
            return true;
        }
        if ex.alt_titles.iter().any(|alt| title_similarity(&entry.title, alt) >= 0.92) {
            return true;
        }
    }
    false
}

pub async fn import_follow_list_content(
    http: &Client,
    db: &crate::db::AkashaDb,
    raw: &str,
    is_xml: bool,
) -> OnlineFollowImportResult {
    let parsed = if is_xml {
        parse_follow_list_mal_xml(raw)
    } else {
        parse_follow_list_csv(raw)
    };
    let (entries, parse_errors) = match parsed {
        Ok(res) => res,
        Err(err) => {
            return OnlineFollowImportResult {
                error_count: 1,
                errors: vec![err],
                ..Default::default()
            };
        }
    };

    let existing: Vec<OnlineMangaItem> = db.get_online_favorites().into_iter().map(|f| f.item).collect();
    let mut seen_norm: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut existing_keys: std::collections::HashSet<String> = existing.iter().map(|it| it.key.clone()).collect();

    let mut result = OnlineFollowImportResult {
        total_rows: entries.len() + parse_errors.len(),
        error_count: parse_errors.len(),
        errors: parse_errors,
        ..Default::default()
    };

    let mut to_match: Vec<ImportedFollowEntry> = Vec::new();
    for entry in entries {
        if is_duplicate_follow(&entry, &existing, &seen_norm) {
            result.duplicate_count += 1;
            result.duplicate_titles.push(entry.title);
            continue;
        }
        let norm = normalize_follow_title(&entry.title);
        if !norm.is_empty() {
            seen_norm.insert(norm);
        }
        to_match.push(entry);
    }

    // Match in bounded concurrent batches of 4 to stay fast without triggering API rate limits.
    for chunk in to_match.chunks(4) {
        let mut set = tokio::task::JoinSet::new();
        for entry in chunk.iter().cloned() {
            let client = http.clone();
            set.spawn(async move {
                let matched = match_online_item_for_import(&client, &entry).await;
                (entry, matched)
            });
        }
        while let Some(joined) = set.join_next().await {
            match joined {
                Ok((_entry, Some(item))) => {
                    if existing_keys.contains(&item.key) || !db.add_online_favorite_if_absent(&item) {
                        result.duplicate_count += 1;
                        result.duplicate_titles.push(item.title);
                    } else {
                        existing_keys.insert(item.key);
                        result.imported_count += 1;
                        result.imported_titles.push(item.title);
                    }
                }
                Ok((entry, None)) => {
                    result.unmatched_count += 1;
                    result.unmatched_titles.push(entry.title);
                }
                Err(e) => {
                    result.error_count += 1;
                    result.errors.push(format!("Lookup task failed: {e}"));
                }
            }
        }
    }

    result
}

async fn probe_source(http: &Client, id: &str, name: &str, url: &str) -> crate::models::OnlineSourceHealth {
    let started = std::time::Instant::now();
    let req = http
        .get(url)
        .timeout(Duration::from_secs(5))
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT);
    match req.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success() || status == 403 || status == 405;
            crate::models::OnlineSourceHealth {
                id: id.to_string(),
                name: name.to_string(),
                ok,
                status_code: Some(status),
                latency_ms: started.elapsed().as_millis() as u64,
                error: if ok { None } else { Some(format!("HTTP {status}")) },
            }
        }
        Err(e) => crate::models::OnlineSourceHealth {
            id: id.to_string(),
            name: name.to_string(),
            ok: false,
            status_code: None,
            latency_ms: started.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

pub async fn check_sources_health(http: &Client) -> Vec<crate::models::OnlineSourceHealth> {
    let (al, md, ck, wc, mp, nh) = tokio::join!(
        probe_source(http, "anilist", "AniList", "https://graphql.anilist.co"),
        probe_source(http, "mangadex", "MangaDex", "https://api.mangadex.org/ping"),
        probe_source(http, "comick", "ComicK", "https://api.comick.fun/top?limit=1"),
        probe_source(http, "weebcentral", "WeebCentral", "https://weebcentral.com/"),
        probe_source(http, "mangapill", "MangaPill", "https://mangapill.com/"),
        probe_source(http, "nhentai", "nhentai", "https://nhentai.net/api/v2/galleries/search?query=naruto&page=1"),
    );
    vec![al, md, ck, wc, mp, nh]
}

pub async fn check_follow_updates(
    http: &Client,
    db: &crate::db::AkashaDb,
    include_nsfw: bool,
) -> Vec<crate::models::OnlineFollowUpdateItem> {
    let favorites: Vec<OnlineFavorite> = db
        .get_online_favorites()
        .into_iter()
        .filter(|f| include_nsfw || !f.is_nsfw)
        .take(30)
        .collect();

    let mut updates = Vec::new();
    for chunk in favorites.chunks(4) {
        let mut set = tokio::task::JoinSet::new();
        for fav in chunk {
            let client = http.clone();
            let item = fav.item.clone();
            let key = fav.item_key.clone();
            set.spawn(async move {
                let detail = fetch_online_manga_detail(&client, item.clone(), include_nsfw).await;
                (key, item, detail.chapters)
            });
        }
        while let Some(joined) = set.join_next().await {
            let Ok((key, item, chapters)) = joined else { continue };
            let count = chapters.len();
            if count == 0 {
                continue;
            }
            let latest = chapters.last();
            let latest_ch = latest.and_then(|c| c.chapter.clone());
            let latest_title = latest.map(|c| c.title.clone()).unwrap_or_default();
            if let Some((prev_count, _)) = db.get_online_follow_state(&key) {
                if count > prev_count {
                    updates.push(crate::models::OnlineFollowUpdateItem {
                        item_key: key.clone(),
                        item,
                        latest_chapter: latest_ch.clone(),
                        latest_title,
                        chapter_count: count,
                        previous_count: prev_count,
                        new_chapters: count - prev_count,
                    });
                }
            }
            db.upsert_online_follow_state(&key, count, latest_ch.as_deref());
        }
    }
    updates
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_host_allow_list() {
        assert!(is_allowed_online_image_url("https://uploads.mangadex.org/covers/a/b.jpg"));
        assert!(is_allowed_online_image_url("https://s2.anilist.co/file/anilistcdn/media/manga/cover/large/x.jpg"));
        assert!(is_allowed_online_image_url("https://abc.mangadex.network/data/x/1.png"));
        assert!(is_allowed_online_image_url("https://meo.comick.pictures/2zB1b.jpg"));
        assert!(is_allowed_online_image_url("https://t3.nhentai.net/galleries/123/thumb.webp"));
        assert!(is_allowed_online_image_url("https://i3.nhentai.net/galleries/123/1.jpg"));
        assert!(is_allowed_online_image_url("https://temp.compsci88.com/cover/normal/abc.webp"));
        assert!(is_allowed_online_image_url("https://scans.lastation.us/manga/Naruto/0001-001.png"));
        assert!(!is_allowed_online_image_url("http://uploads.mangadex.org/covers/a/b.jpg"));
        assert!(!is_allowed_online_image_url("https://evil.example/uploads.mangadex.org"));
        assert!(!is_allowed_online_image_url("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn new_sources_map_cleanly() {
        let ck = json!({
            "hid": "1J46csio",
            "slug": "naruto",
            "title": "Naruto",
            "country": "jp",
            "status": 2,
            "content_rating": "suggestive",
            "bayesian_rating": "8.31",
            "user_follow_count": 11654,
            "md_covers": [{ "b2key": "2zB1b.jpg" }],
            "external_ids": { "anilist": "30011" }
        });
        let ck_item = map_comick_item(&ck).expect("comick item");
        assert_eq!(ck_item.key, "ck:naruto");
        assert_eq!(ck_item.source, "comick");
        assert_eq!(ck_item.anilist_id, Some(30011));
        assert_eq!(ck_item.status, "completed");
        assert!(!ck_item.is_nsfw);

        let nh = json!({
            "id": 473755,
            "english_title": "[Artist] Sample Title [English]",
            "thumbnail": "galleries/2678527/thumb.jpg",
            "num_pages": 48,
            "num_favorites": 120
        });
        let nh_item = map_nhentai_list_item(&nh).expect("nhentai item");
        assert_eq!(nh_item.key, "nh:473755");
        assert_eq!(nh_item.title, "Sample Title");
        assert!(nh_item.is_nsfw);
        assert_eq!(nh_item.format_label, "Doujinshi");

        let wc_html = r#"
<article class="bg-base-300 flex gap-4 p-4">
  <a href="https://weebcentral.com/series/01J76XYBK4HFZMAWWKX52WN8PK/Naruto-Color">
    <img src="https://temp.compsci88.com/cover/fallback/01J76XYBK4HFZMAWWKX52WN8PK.jpg" alt="Naruto (Color) cover">
  </a>
</article>"#;
        let wc_items = parse_weebcentral_search_cards(wc_html);
        assert_eq!(wc_items.len(), 1);
        assert_eq!(wc_items[0].key, "wc:01J76XYBK4HFZMAWWKX52WN8PK");
        assert_eq!(wc_items[0].title, "Naruto (Color)");

        assert_eq!(parse_nhentai_code("706958"), Some(706958));
        assert_eq!(parse_nhentai_code(" #473755 "), Some(473755));
        assert_eq!(parse_nhentai_code("naruto"), None);
        assert_eq!(parse_nhentai_code("12"), None);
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
            source_id: None,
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

    #[test]
    fn follow_list_csv_and_xml_roundtrip() {
        let item = OnlineMangaItem {
            key: "al:30011".into(),
            source: "anilist".into(),
            anilist_id: Some(30011),
            mangadex_id: None,
            source_id: Some("30011".into()),
            title: "Naruto, Shippuuden \"Special\"".into(),
            alt_titles: vec!["NARUTO".into()],
            cover_url: None,
            banner_url: None,
            synopsis: String::new(),
            author: "Kishimoto, Masashi".into(),
            artist: String::new(),
            year: Some(1999),
            status: "completed".into(),
            rating: Some(4.5),
            popularity: None,
            genres: vec![],
            tags: vec![],
            is_nsfw: false,
            format_label: "Manga".into(),
        };
        let fav = OnlineFavorite { item_key: item.key.clone(), is_nsfw: false, item: item.clone(), added_at: 100 };

        let csv = export_follow_list_csv(&[fav.clone()]);
        let (csv_entries, csv_errs) = parse_follow_list_csv(&csv).expect("valid exported CSV");
        assert!(csv_errs.is_empty());
        assert_eq!(csv_entries.len(), 1);
        assert_eq!(csv_entries[0].title, item.title);
        assert_eq!(csv_entries[0].anilist_id, Some(30011));

        let xml = export_follow_list_mal_xml(&[fav]);
        let (xml_entries, xml_errs) = parse_follow_list_mal_xml(&xml).expect("valid exported MAL XML");
        assert!(xml_errs.is_empty());
        assert_eq!(xml_entries.len(), 1);
        assert_eq!(xml_entries[0].title, item.title);

        // MangaFire-style CSV with missing row & duplicate detection
        let mf_csv = "\u{FEFF}title,status,url\nOne Piece,Reading,https://mangadex.org/title/a1c7c817-4e59-43b7-9365-09675a149a6f\n,Reading,\nBerserk,Completed,\n";
        let (mf_entries, mf_errs) = parse_follow_list_csv(mf_csv).expect("mangafire CSV");
        assert_eq!(mf_entries.len(), 2);
        assert_eq!(mf_entries[0].mangadex_id.as_deref(), Some("a1c7c817-4e59-43b7-9365-09675a149a6f"));
        assert_eq!(mf_errs.len(), 1);

        // Invalid XML & empty CSV errors
        assert!(parse_follow_list_mal_xml("<not-valid").is_err());
        assert!(parse_follow_list_csv("   \n  ").is_err());
    }

    #[test]
    fn follow_list_import_preserves_existing_and_handles_duplicates() {
        let tmp_dir = std::env::temp_dir().join(format!("akasha-follow-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let db = crate::db::AkashaDb::open(&tmp_dir).unwrap();

        let existing = OnlineMangaItem {
            key: "al:30011".into(),
            source: "anilist".into(),
            anilist_id: Some(30011),
            mangadex_id: None,
            source_id: Some("30011".into()),
            title: "Naruto".into(),
            alt_titles: vec!["NARUTO -ナルト-".into()],
            cover_url: None,
            banner_url: None,
            synopsis: "Preserved".into(),
            author: String::new(),
            artist: String::new(),
            year: Some(1999),
            status: "completed".into(),
            rating: None,
            popularity: None,
            genres: vec![],
            tags: vec![],
            is_nsfw: false,
            format_label: "Manga".into(),
        };
        assert!(db.add_online_favorite_if_absent(&existing));
        // Inserting again must not overwrite or duplicate.
        let mut modified = existing.clone();
        modified.synopsis = "Overwritten".into();
        assert!(!db.add_online_favorite_if_absent(&modified));
        assert_eq!(db.get_online_favorites()[0].item.synopsis, "Preserved");

        let http = Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let csv = "title,status\nNaruto,Reading\nnaruto,Completed\n,Reading\n";
        let res = rt.block_on(import_follow_list_content(&http, &db, csv, false));
        assert!(!res.cancelled);
        assert_eq!(res.duplicate_count, 2);
        assert_eq!(res.error_count, 1);
        assert_eq!(res.imported_count, 0);
        assert_eq!(db.get_online_favorites().len(), 1);

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
