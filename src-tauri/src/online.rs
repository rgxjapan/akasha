use crate::archive::write_cbz_archive;
use crate::models::{
    OnlineBrowseParams, OnlineBrowseResult, OnlineChapter, OnlineMangaDetail, OnlineMangaItem,
    OnlineReaderPage, OnlineReaderPayload,
};
use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

pub const ANILIST_GENRES: &[&str] = &[
    "Action",
    "Adventure",
    "Comedy",
    "Drama",
    "Ecchi",
    "Fantasy",
    "Horror",
    "Mahou Shoujo",
    "Mecha",
    "Music",
    "Mystery",
    "Psychological",
    "Romance",
    "Sci-Fi",
    "Slice of Life",
    "Sports",
    "Supernatural",
    "Thriller",
];

static RE_HTML: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_SANITIZE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"[<>:"/\\|?*\x00-\x1f]"#).unwrap());

pub fn is_allowed_online_image_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    h == "s4.anilist.co"
        || h.ends_with(".anilist.co")
        || h == "uploads.mangadex.org"
        || h.ends_with(".mangadex.org")
        || h.ends_with(".mangadex.network")
}

pub fn online_img_proxy_url(raw: Option<String>) -> Option<String> {
    raw.map(|u| format!("http://tanko.localhost/online-img?url={}", urlencoding::encode(&u)))
}

fn strip_html(raw: &str) -> String {
    RE_HTML
        .replace_all(raw, "")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

fn sanitize_filename(name: &str) -> String {
    let cleaned = RE_SANITIZE.replace_all(name, "_");
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn map_anilist_status(raw: Option<&str>) -> String {
    match raw.unwrap_or("") {
        "FINISHED" => "completed",
        "RELEASING" => "ongoing",
        "HIATUS" => "hiatus",
        "CANCELLED" => "cancelled",
        _ => "unknown",
    }
    .to_string()
}

fn map_mangadex_status(raw: Option<&str>) -> String {
    match raw.unwrap_or("") {
        "completed" => "completed",
        "ongoing" => "ongoing",
        "hiatus" => "hiatus",
        "cancelled" => "cancelled",
        _ => "unknown",
    }
    .to_string()
}

fn format_label_from_country(country: Option<&str>, is_webtoon: bool) -> String {
    if is_webtoon {
        return "Webtoon".to_string();
    }
    match country.unwrap_or("") {
        "KR" | "ko" => "Manhwa".to_string(),
        "CN" | "TW" | "zh" | "zh-hk" => "Manhua".to_string(),
        _ => "Manga".to_string(),
    }
}

fn parse_anilist_media(m: &Value) -> Option<OnlineMangaItem> {
    let id = m.get("id")?.as_i64()?;
    let title_obj = m.get("title")?;
    let en = title_obj.get("english").and_then(|v| v.as_str()).unwrap_or("").trim();
    let romaji = title_obj.get("romaji").and_then(|v| v.as_str()).unwrap_or("").trim();
    let native = title_obj.get("native").and_then(|v| v.as_str()).unwrap_or("").trim();
    let title = if !en.is_empty() {
        en
    } else if !romaji.is_empty() {
        romaji
    } else {
        native
    };
    if title.is_empty() {
        return None;
    }

    let mut alt_titles = Vec::new();
    for cand in [en, romaji, native] {
        if !cand.is_empty() && cand != title && !alt_titles.iter().any(|x| x == cand) {
            alt_titles.push(cand.to_string());
        }
    }
    if let Some(syns) = m.get("synonyms").and_then(|v| v.as_array()) {
        for s in syns.iter().filter_map(|v| v.as_str()) {
            let st = s.trim();
            if !st.is_empty() && st != title && !alt_titles.iter().any(|x| x == st) {
                alt_titles.push(st.to_string());
            }
        }
    }

    let cover_raw = m
        .pointer("/coverImage/extraLarge")
        .or_else(|| m.pointer("/coverImage/large"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let banner_raw = m
        .get("bannerImage")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let genres: Vec<String> = m
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default();

    let tags: Vec<String> = m
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .take(8)
                .collect()
        })
        .unwrap_or_default();

    let mut author = String::new();
    let mut artist = String::new();
    if let Some(edges) = m.pointer("/staff/edges").and_then(|v| v.as_array()) {
        for e in edges {
            let role = e.get("role").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
            let name = e.pointer("/node/name/full").and_then(|v| v.as_str()).unwrap_or("");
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

    let country = m.get("countryOfOrigin").and_then(|v| v.as_str());
    let is_webtoon = genres.iter().any(|g| g.eq_ignore_ascii_case("webtoon"))
        || tags.iter().any(|t| t.eq_ignore_ascii_case("webtoon"));

    Some(OnlineMangaItem {
        key: format!("al:{id}"),
        source: "anilist".to_string(),
        anilist_id: Some(id),
        mangadex_id: None,
        title: title.to_string(),
        alt_titles,
        cover_url: online_img_proxy_url(cover_raw),
        banner_url: online_img_proxy_url(banner_raw),
        synopsis: m
            .get("description")
            .and_then(|v| v.as_str())
            .map(strip_html)
            .unwrap_or_default(),
        author,
        artist,
        year: m.pointer("/startDate/year").and_then(|v| v.as_i64()),
        status: map_anilist_status(m.get("status").and_then(|v| v.as_str())),
        rating: m
            .get("averageScore")
            .and_then(|v| v.as_f64())
            .map(|s| ((s / 20.0) * 10.0).round() / 10.0),
        popularity: m.get("popularity").and_then(|v| v.as_i64()),
        genres,
        tags,
        is_nsfw: m.get("isAdult").and_then(|v| v.as_bool()).unwrap_or(false),
        format_label: format_label_from_country(country, is_webtoon),
    })
}

fn pick_mangadex_title(title_map: &Value, alt_arr: Option<&Value>) -> (String, Vec<String>) {
    let mut alts = Vec::new();
    let en = title_map.get("en").and_then(|v| v.as_str()).unwrap_or("").trim();
    let first_val = title_map
        .as_object()
        .and_then(|o| o.values().next())
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    let mut alt_en = "";
    if let Some(arr) = alt_arr.and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(obj) = item.as_object() {
                for (k, v) in obj {
                    if let Some(s) = v.as_str() {
                        let st = s.trim();
                        if !st.is_empty() {
                            if k == "en" && alt_en.is_empty() {
                                alt_en = st;
                            }
                            if !alts.iter().any(|x| x == st) {
                                alts.push(st.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    let primary = if !en.is_empty() {
        en
    } else if !alt_en.is_empty() {
        alt_en
    } else if !first_val.is_empty() {
        first_val
    } else {
        "Untitled"
    };
    alts.retain(|a| a != primary);
    (primary.to_string(), alts)
}

fn parse_mangadex_item(m: &Value) -> Option<OnlineMangaItem> {
    let id = m.get("id")?.as_str()?.to_string();
    let attrs = m.get("attributes")?;
    let title_map = attrs.get("title")?;
    let (title, alt_titles) = pick_mangadex_title(title_map, attrs.get("altTitles"));

    let mut cover_file: Option<String> = None;
    let mut author = String::new();
    let mut artist = String::new();
    if let Some(rels) = m.get("relationships").and_then(|v| v.as_array()) {
        for r in rels {
            let rtype = r.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if rtype == "cover_art" && cover_file.is_none() {
                cover_file = r.pointer("/attributes/fileName").and_then(|v| v.as_str()).map(str::to_string);
            } else if rtype == "author" && author.is_empty() {
                author = r.pointer("/attributes/name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            } else if rtype == "artist" && artist.is_empty() {
                artist = r.pointer("/attributes/name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            }
        }
    }

    let cover_raw = cover_file.map(|f| format!("https://uploads.mangadex.org/covers/{id}/{f}.512.jpg"));
    let cr = attrs.get("contentRating").and_then(|v| v.as_str()).unwrap_or("safe");
    let is_nsfw = matches!(cr, "erotica" | "pornographic");

    let mut genres = Vec::new();
    let mut tags = Vec::new();
    if let Some(tag_arr) = attrs.get("tags").and_then(|v| v.as_array()) {
        for t in tag_arr {
            let group = t.pointer("/attributes/group").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(name) = t.pointer("/attributes/name/en").and_then(|v| v.as_str()) {
                if group == "genre" {
                    genres.push(name.to_string());
                } else {
                    tags.push(name.to_string());
                }
            }
        }
    }

    let orig_lang = attrs.get("originalLanguage").and_then(|v| v.as_str());
    let is_webtoon = genres.iter().any(|g| g.eq_ignore_ascii_case("long strip"))
        || tags.iter().any(|t| t.eq_ignore_ascii_case("web comic"));

    Some(OnlineMangaItem {
        key: format!("md:{id}"),
        source: "mangadex".to_string(),
        anilist_id: None,
        mangadex_id: Some(id),
        title,
        alt_titles,
        cover_url: online_img_proxy_url(cover_raw),
        banner_url: None,
        synopsis: attrs
            .pointer("/description/en")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        author,
        artist,
        year: attrs.get("year").and_then(|v| v.as_i64()),
        status: map_mangadex_status(attrs.get("status").and_then(|v| v.as_str())),
        rating: None,
        popularity: None,
        genres,
        tags,
        is_nsfw,
        format_label: format_label_from_country(orig_lang, is_webtoon),
    })
}

pub async fn browse_online(http: &Client, params: &OnlineBrowseParams) -> Result<OnlineBrowseResult, String> {
    let page = params.page.unwrap_or(1).max(1);
    let per_page = params.per_page.unwrap_or(20).clamp(1, 50);
    let include_nsfw = params.include_nsfw.unwrap_or(false);
    let query_str = params.query.as_deref().map(str::trim).unwrap_or("");
    let genre_str = params.genre.as_deref().map(str::trim).filter(|g| !g.is_empty() && *g != "all");

    if params.source == "anilist" {
        let sort_val = match params.sort.as_str() {
            "popular" => "POPULARITY_DESC",
            "top_rated" => "SCORE_DESC",
            "latest" => "UPDATED_AT_DESC",
            _ => {
                if !query_str.is_empty() {
                    "SEARCH_MATCH"
                } else {
                    "TRENDING_DESC"
                }
            }
        };

        let gql = r#"
        query ($page: Int, $perPage: Int, $search: String, $genre: String, $sort: [MediaSort], $isAdult: Boolean) {
          Page(page: $page, perPage: $perPage) {
            pageInfo { currentPage hasNextPage }
            media(type: MANGA, search: $search, genre: $genre, sort: $sort, isAdult: $isAdult) {
              id
              title { romaji english native }
              synonyms
              coverImage { large extraLarge }
              bannerImage
              description(asHtml: false)
              genres
              tags { name }
              status
              averageScore
              popularity
              startDate { year }
              isAdult
              countryOfOrigin
              staff(perPage: 4) { edges { role node { name { full } } } }
            }
          }
        }"#;

        let mut vars = json!({
            "page": page,
            "perPage": per_page,
            "sort": [sort_val],
        });
        if !query_str.is_empty() {
            vars["search"] = json!(query_str);
        }
        if let Some(g) = genre_str {
            vars["genre"] = json!(g);
        }
        if !include_nsfw {
            vars["isAdult"] = json!(false);
        }

        let resp = http
            .post("https://graphql.anilist.co")
            .json(&json!({ "query": gql, "variables": vars }))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;

        let has_next = body
            .pointer("/data/Page/pageInfo/hasNextPage")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let items: Vec<OnlineMangaItem> = body
            .pointer("/data/Page/media")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(parse_anilist_media).collect())
            .unwrap_or_default();

        return Ok(OnlineBrowseResult {
            items,
            page,
            has_next_page: has_next,
        });
    }

    // MangaDex
    let offset = (page - 1) * per_page;
    let mut qs: Vec<(String, String)> = vec![
        ("limit".into(), per_page.to_string()),
        ("offset".into(), offset.to_string()),
        ("includes[]".into(), "cover_art".into()),
        ("includes[]".into(), "author".into()),
        ("includes[]".into(), "artist".into()),
        ("hasAvailableChapters".into(), "true".into()),
        ("contentRating[]".into(), "safe".into()),
        ("contentRating[]".into(), "suggestive".into()),
    ];
    if include_nsfw {
        qs.push(("contentRating[]".into(), "erotica".into()));
        qs.push(("contentRating[]".into(), "pornographic".into()));
    }
    if params.language.as_deref() == Some("en") || params.language.as_deref() == Some("prefer_en") {
        qs.push(("availableTranslatedLanguage[]".into(), "en".into()));
    }
    if !query_str.is_empty() {
        qs.push(("title".into(), query_str.to_string()));
    } else {
        match params.sort.as_str() {
            "latest" => qs.push(("order[latestUploadedChapter]".into(), "desc".into())),
            "top_rated" => qs.push(("order[rating]".into(), "desc".into())),
            _ => qs.push(("order[followedCount]".into(), "desc".into())),
        }
    }

    let resp = http
        .get("https://api.mangadex.org/manga")
        .query(&qs)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let total = body.get("total").and_then(|v| v.as_i64()).unwrap_or(0);
    let items: Vec<OnlineMangaItem> = body
        .get("data")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_mangadex_item).collect())
        .unwrap_or_default();

    Ok(OnlineBrowseResult {
        items,
        page,
        has_next_page: offset + per_page < total,
    })
}

async fn resolve_mangadex_id(http: &Client, item: &OnlineMangaItem, include_nsfw: bool) -> Option<String> {
    if let Some(id) = &item.mangadex_id {
        return Some(id.clone());
    }
    let mut candidates = vec![item.title.clone()];
    for a in item.alt_titles.iter().take(2) {
        candidates.push(a.clone());
    }

    for q in candidates {
        let mut qs: Vec<(String, String)> = vec![
            ("title".into(), q),
            ("limit".into(), "3".into()),
            ("contentRating[]".into(), "safe".into()),
            ("contentRating[]".into(), "suggestive".into()),
        ];
        if include_nsfw {
            qs.push(("contentRating[]".into(), "erotica".into()));
            qs.push(("contentRating[]".into(), "pornographic".into()));
        }
        if let Ok(resp) = http.get("https://api.mangadex.org/manga").query(&qs).send().await {
            if let Ok(body) = resp.json::<Value>().await {
                if let Some(id) = body.pointer("/data/0/id").and_then(|v| v.as_str()) {
                    return Some(id.to_string());
                }
            }
        }
    }
    None
}

async fn fetch_mangadex_chapters(http: &Client, md_id: &str, include_nsfw: bool) -> Vec<OnlineChapter> {
    let mut qs: Vec<(String, String)> = vec![
        ("limit".into(), "100".into()),
        ("offset".into(), "0".into()),
        ("order[chapter]".into(), "asc".into()),
        ("includes[]".into(), "scanlation_group".into()),
        ("contentRating[]".into(), "safe".into()),
        ("contentRating[]".into(), "suggestive".into()),
    ];
    if include_nsfw {
        qs.push(("contentRating[]".into(), "erotica".into()));
        qs.push(("contentRating[]".into(), "pornographic".into()));
    }

    let url = format!("https://api.mangadex.org/manga/{md_id}/feed");
    let Ok(resp) = http.get(&url).query(&qs).send().await else {
        return Vec::new();
    };
    let Ok(body) = resp.json::<Value>().await else {
        return Vec::new();
    };

    let mut chapters = Vec::new();
    let mut seen_key = HashSet::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for c in arr {
            let Some(id) = c.get("id").and_then(|v| v.as_str()) else { continue };
            let Some(attrs) = c.get("attributes") else { continue };
            let pages = attrs.get("pages").and_then(|v| v.as_i64()).unwrap_or(0);
            let ext_url = attrs.get("externalUrl").and_then(|v| v.as_str()).unwrap_or("");
            if pages <= 0 || !ext_url.is_empty() {
                continue;
            }
            let lang = attrs
                .get("translatedLanguage")
                .and_then(|v| v.as_str())
                .unwrap_or("en")
                .to_string();
            let ch_num = attrs.get("chapter").and_then(|v| v.as_str()).map(str::to_string);
            let vol = attrs.get("volume").and_then(|v| v.as_str()).map(str::to_string);
            let title = attrs.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let published_at = attrs.get("publishAt").and_then(|v| v.as_str()).map(str::to_string);
            let mut group = String::new();
            if let Some(rels) = c.get("relationships").and_then(|v| v.as_array()) {
                for r in rels {
                    if r.get("type").and_then(|v| v.as_str()) == Some("scanlation_group") {
                        if let Some(n) = r.pointer("/attributes/name").and_then(|v| v.as_str()) {
                            group = n.to_string();
                            break;
                        }
                    }
                }
            }
            let dedupe = format!("{lang}:{}", ch_num.as_deref().unwrap_or(id));
            if seen_key.insert(dedupe) {
                chapters.push(OnlineChapter {
                    id: id.to_string(),
                    manga_id: md_id.to_string(),
                    title,
                    chapter: ch_num,
                    volume: vol,
                    language: lang,
                    pages,
                    scanlation_group: group,
                    published_at,
                });
            }
        }
    }
    chapters
}

pub async fn fetch_online_manga_detail(
    http: &Client,
    item: OnlineMangaItem,
    include_nsfw: bool,
) -> OnlineMangaDetail {
    let md_id = resolve_mangadex_id(http, &item, include_nsfw).await;
    let chapters = if let Some(ref id) = md_id {
        fetch_mangadex_chapters(http, id, include_nsfw).await
    } else {
        Vec::new()
    };

    let mut lang_counts: HashMap<String, usize> = HashMap::new();
    for c in &chapters {
        *lang_counts.entry(c.language.clone()).or_insert(0) += 1;
    }
    let mut available_languages: Vec<String> = lang_counts.keys().cloned().collect();
    available_languages.sort_by(|a, b| {
        if a == "en" {
            return std::cmp::Ordering::Less;
        }
        if b == "en" {
            return std::cmp::Ordering::Greater;
        }
        lang_counts.get(b).cmp(&lang_counts.get(a))
    });

    OnlineMangaDetail {
        item,
        mangadex_id: md_id,
        chapters,
        available_languages,
        recommendations: Vec::new(),
    }
}

async fn fetch_chapter_page_raw_urls(http: &Client, chapter_id: &str) -> Result<Vec<(String, String)>, String> {
    let url = format!("https://api.mangadex.org/at-home/server/{chapter_id}");
    let resp = http.get(&url).send().await.map_err(|e| e.to_string())?;
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;

    let base_url = body
        .get("baseUrl")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing MangaDex baseUrl".to_string())?;
    let hash = body
        .pointer("/chapter/hash")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing chapter hash".to_string())?;
    let files = body
        .pointer("/chapter/data")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Missing chapter pages".to_string())?;

    let mut out = Vec::with_capacity(files.len());
    for f in files {
        if let Some(name) = f.as_str() {
            let raw = format!("{base_url}/data/{hash}/{name}");
            out.push((name.to_string(), raw));
        }
    }
    Ok(out)
}

pub async fn open_online_chapter_payload(
    http: &Client,
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: Vec<OnlineChapter>,
) -> Result<OnlineReaderPayload, String> {
    let raw_pages = fetch_chapter_page_raw_urls(http, &chapter.id).await?;
    let pages = raw_pages
        .into_iter()
        .enumerate()
        .map(|(index, (name, raw))| OnlineReaderPage {
            index,
            name,
            url: format!("http://tanko.localhost/online-img?url={}", urlencoding::encode(&raw)),
        })
        .collect();

    Ok(OnlineReaderPayload {
        manga,
        chapter,
        chapters,
        pages,
    })
}

pub fn get_online_chapter_download_path(
    downloads_root: &Path,
    manga_title: &str,
    chapter: &OnlineChapter,
) -> (PathBuf, PathBuf) {
    let series_dir = downloads_root.join(sanitize_filename(manga_title));
    let ch_part = match &chapter.chapter {
        Some(c) if !c.trim().is_empty() => format!("Chapter {:0>3}", c.trim()),
        _ => "Chapter".to_string(),
    };
    let title_part = if !chapter.title.trim().is_empty() {
        format!(" - {}", sanitize_filename(&chapter.title))
    } else if chapter.chapter.as_deref().unwrap_or("").trim().is_empty() {
        let short_id: String = chapter.id.chars().take(8).collect();
        format!(" - {short_id}")
    } else {
        String::new()
    };
    let file_path = series_dir.join(format!("{}.cbz", sanitize_filename(&format!("{ch_part}{title_part}"))));
    (series_dir, file_path)
}

pub fn get_downloaded_online_chapter_ids(
    downloads_root: &Path,
    manga_title: &str,
    chapters: &[OnlineChapter],
) -> Vec<String> {
    chapters
        .iter()
        .filter(|ch| {
            let (_, fp) = get_online_chapter_download_path(downloads_root, manga_title, ch);
            fp.exists()
        })
        .map(|ch| ch.id.clone())
        .collect()
}

pub async fn download_online_chapter_to_cbz(
    app: &AppHandle,
    http: &Client,
    downloads_root: &Path,
    manga: &OnlineMangaItem,
    chapter: &OnlineChapter,
) -> Result<(String, String, usize), String> {
    let raw_pages = fetch_chapter_page_raw_urls(http, &chapter.id).await?;
    if raw_pages.is_empty() {
        return Err("No readable pages found for this chapter.".to_string());
    }
    let (series_dir, file_path) = get_online_chapter_download_path(downloads_root, &manga.title, chapter);
    let total = raw_pages.len();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::with_capacity(total + 1);

    for (i, (name, raw_url)) in raw_pages.into_iter().enumerate() {
        let _ = app.emit(
            "online:downloadProgress",
            json!({ "chapterId": chapter.id, "current": i + 1, "total": total }),
        );
        let resp = http.get(&raw_url).send().await.map_err(|e| e.to_string())?;
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
        let ext = Path::new(&name)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg");
        entries.push((format!("{:04}.{}", i + 1, ext), bytes));
    }

    let comic_info = format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<ComicInfo>\n  <Series>{}</Series>\n  <Number>{}</Number>\n  <Title>{}</Title>\n  <Summary>{}</Summary>\n  <Writer>{}</Writer>\n  <Manga>{}</Manga>\n</ComicInfo>",
        manga.title.replace('&', "&amp;").replace('<', "&lt;"),
        chapter.chapter.as_deref().unwrap_or(""),
        chapter.title.replace('&', "&amp;").replace('<', "&lt;"),
        manga.synopsis.replace('&', "&amp;").replace('<', "&lt;"),
        manga.author.replace('&', "&amp;").replace('<', "&lt;"),
        if manga.format_label == "Manga" { "YesAndRightToLeft" } else { "No" }
    );
    entries.push(("ComicInfo.xml".to_string(), comic_info.into_bytes()));

    let dest_clone = file_path.clone();
    tokio::task::spawn_blocking(move || write_cbz_archive(&dest_clone, &entries))
        .await
        .map_err(|e| e.to_string())??;

    Ok((
        file_path.to_string_lossy().to_string(),
        series_dir.to_string_lossy().to_string(),
        total,
    ))
}
