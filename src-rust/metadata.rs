use crate::models::{MetadataPreviewResult, SeriesMetadataUpdate};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde_json::{json, Value};

static RE_CLEAN_BRACKETS: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\[\(][^\]\)]*[\]\)]").unwrap());
static RE_MULTI_SPACE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
static RE_HTML_TAGS: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());

fn clean_title_query(raw: &str) -> String {
    let no_brackets = RE_CLEAN_BRACKETS.replace_all(raw, " ");
    let replaced = no_brackets.replace(['_', '.'], " ");
    RE_MULTI_SPACE.replace_all(replaced.trim(), " ").to_string()
}

fn strip_html(raw: &str) -> String {
    RE_HTML_TAGS
        .replace_all(raw, "")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

pub async fn fetch_online_metadata(
    http: &Client,
    query_title: &str,
    _file_path: Option<&str>,
    _is_nsfw: bool,
) -> MetadataPreviewResult {
    let cleaned = clean_title_query(query_title);
    if cleaned.is_empty() {
        return MetadataPreviewResult {
            ok: false,
            source: None,
            matched_title: None,
            metadata: None,
            message: Some("Empty title".to_string()),
        };
    }

    // 1. Try AniList GraphQL
    if let Ok(Some(res)) = search_anilist_meta(http, &cleaned).await {
        return res;
    }

    // 2. Try MangaDex REST
    if let Ok(Some(res)) = search_mangadex_meta(http, &cleaned).await {
        return res;
    }

    MetadataPreviewResult {
        ok: false,
        source: None,
        matched_title: None,
        metadata: None,
        message: Some(format!("No online metadata match found for \"{cleaned}\"")),
    }
}

async fn search_anilist_meta(http: &Client, query: &str) -> Result<Option<MetadataPreviewResult>, reqwest::Error> {
    let gql = r#"
    query ($search: String) {
      Media(search: $search, type: MANGA) {
        title { english romaji native }
        description(asHtml: false)
        genres
        tags { name rank isAdult }
        status
        averageScore
        startDate { year }
        isAdult
        staff(perPage: 4) {
          edges { role node { name { full } } }
        }
      }
    }"#;

    let resp = http
        .post("https://graphql.anilist.co")
        .json(&json!({ "query": gql, "variables": { "search": query } }))
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(None);
    }

    let body: Value = resp.json().await?;
    let Some(media) = body.pointer("/data/Media").filter(|v| !v.is_null()) else {
        return Ok(None);
    };

    let matched_title = media
        .pointer("/title/english")
        .and_then(|v| v.as_str())
        .or_else(|| media.pointer("/title/romaji").and_then(|v| v.as_str()))
        .unwrap_or(query)
        .to_string();

    let synopsis = media
        .get("description")
        .and_then(|v| v.as_str())
        .map(strip_html)
        .unwrap_or_default();

    let genres: Vec<String> = media
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default();

    let tags: Vec<String> = media
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .take(8)
                .collect()
        })
        .unwrap_or_default();

    let mut author = String::new();
    let mut artist = String::new();
    if let Some(edges) = media.pointer("/staff/edges").and_then(|v| v.as_array()) {
        for e in edges {
            let role = e.get("role").and_then(|r| r.as_str()).unwrap_or("").to_lowercase();
            let name = e.pointer("/node/name/full").and_then(|n| n.as_str()).unwrap_or("");
            if name.is_empty() {
                continue;
            }
            if role.contains("story") && author.is_empty() {
                author = name.to_string();
            }
            if role.contains("art") && artist.is_empty() {
                artist = name.to_string();
            }
        }
    }

    let status = match media.get("status").and_then(|v| v.as_str()).unwrap_or("") {
        "FINISHED" => "completed",
        "RELEASING" => "ongoing",
        "HIATUS" => "hiatus",
        "CANCELLED" => "cancelled",
        _ => "unknown",
    }
    .to_string();

    let year = media.pointer("/startDate/year").and_then(|v| v.as_i64());
    let rating = media
        .get("averageScore")
        .and_then(|v| v.as_f64())
        .map(|s| ((s / 20.0) * 10.0).round() / 10.0);
    let is_adult = media.get("isAdult").and_then(|v| v.as_bool()).unwrap_or(false);

    Ok(Some(MetadataPreviewResult {
        ok: true,
        source: Some("anilist".to_string()),
        matched_title: Some(matched_title),
        metadata: Some(SeriesMetadataUpdate {
            author: if author.is_empty() { None } else { Some(author) },
            artist: if artist.is_empty() { None } else { Some(artist) },
            year: year.map(Some),
            status: Some(status),
            synopsis: if synopsis.is_empty() { None } else { Some(synopsis) },
            genres: if genres.is_empty() { None } else { Some(genres) },
            tags: if tags.is_empty() { None } else { Some(tags) },
            rating: rating.map(Some),
            is_nsfw: if is_adult { Some(true) } else { None },
            ..Default::default()
        }),
        message: None,
    }))
}

async fn search_mangadex_meta(http: &Client, query: &str) -> Result<Option<MetadataPreviewResult>, reqwest::Error> {
    let resp = http
        .get("https://api.mangadex.org/manga")
        .query(&[
            ("title", query),
            ("limit", "1"),
            ("includes[]", "author"),
            ("includes[]", "artist"),
        ])
        .send()
        .await?;

    if !resp.status().is_success() {
        return Ok(None);
    }
    let body: Value = resp.json().await?;
    let Some(m) = body.pointer("/data/0") else {
        return Ok(None);
    };
    let Some(attrs) = m.get("attributes") else {
        return Ok(None);
    };

    let matched_title = attrs
        .pointer("/title/en")
        .and_then(|v| v.as_str())
        .or_else(|| {
            attrs.get("title").and_then(|t| t.as_object()).and_then(|o| o.values().next()).and_then(|v| v.as_str())
        })
        .unwrap_or(query)
        .to_string();

    let synopsis = attrs
        .pointer("/description/en")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut author = String::new();
    let mut artist = String::new();
    if let Some(rels) = m.get("relationships").and_then(|v| v.as_array()) {
        for r in rels {
            let rtype = r.get("type").and_then(|t| t.as_str()).unwrap_or("");
            let name = r.pointer("/attributes/name").and_then(|n| n.as_str()).unwrap_or("");
            if rtype == "author" && author.is_empty() {
                author = name.to_string();
            } else if rtype == "artist" && artist.is_empty() {
                artist = name.to_string();
            }
        }
    }

    let genres: Vec<String> = attrs
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.pointer("/attributes/name/en").and_then(|n| n.as_str()).map(str::to_string))
                .take(8)
                .collect()
        })
        .unwrap_or_default();

    let status = match attrs.get("status").and_then(|v| v.as_str()).unwrap_or("") {
        "completed" => "completed",
        "ongoing" => "ongoing",
        "hiatus" => "hiatus",
        "cancelled" => "cancelled",
        _ => "unknown",
    }
    .to_string();

    let year = attrs.get("year").and_then(|v| v.as_i64());
    let cr = attrs.get("contentRating").and_then(|v| v.as_str()).unwrap_or("safe");
    let is_nsfw = matches!(cr, "erotica" | "pornographic");

    Ok(Some(MetadataPreviewResult {
        ok: true,
        source: Some("mangadex".to_string()),
        matched_title: Some(matched_title),
        metadata: Some(SeriesMetadataUpdate {
            author: if author.is_empty() { None } else { Some(author) },
            artist: if artist.is_empty() { None } else { Some(artist) },
            year: year.map(Some),
            status: Some(status),
            synopsis: if synopsis.is_empty() { None } else { Some(synopsis) },
            genres: if genres.is_empty() { None } else { Some(genres) },
            is_nsfw: if is_nsfw { Some(true) } else { None },
            ..Default::default()
        }),
        message: None,
    }))
}
