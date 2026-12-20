//! Small helpers shared by the online / metadata modules and the command layer.

use once_cell::sync::Lazy;
use regex::Regex;
use reqwest::Client;
use serde_json::Value;
use std::collections::HashSet;
use std::time::Duration;

pub const USER_AGENT: &str = "AkashaReader/1.0";
pub const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/// URL of a route on the app's internal "akasha" protocol. WebView2 (Windows) and Android expose
/// custom schemes as http://<scheme>.localhost/, other webviews as <scheme>://localhost/.
pub fn akasha_url(route: &str) -> String {
    let route = route.trim_start_matches('/');
    if cfg!(any(target_os = "windows", target_os = "android")) {
        format!("http://akasha.localhost/{route}")
    } else {
        format!("akasha://localhost/{route}")
    }
}

static RE_BR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)<br\s*/?>").unwrap());
static RE_P_CLOSE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)</p>").unwrap());
static RE_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());
static RE_APOS: Lazy<Regex> = Lazy::new(|| Regex::new(r"&#0*39;").unwrap());
static RE_MANY_NL: Lazy<Regex> = Lazy::new(|| Regex::new(r"\n{3,}").unwrap());

pub fn strip_html(raw: &str) -> String {
    let s = RE_BR.replace_all(raw, "\n");
    let s = RE_P_CLOSE.replace_all(&s, "\n\n");
    let s = RE_TAG.replace_all(&s, "");
    let s = s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"");
    let s = RE_APOS.replace_all(&s, "'");
    let s = s.replace("&mdash;", "—").replace("&ndash;", "–").replace("&hellip;", "…");
    RE_MANY_NL.replace_all(&s, "\n\n").trim().to_string()
}

fn alnum_only(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect()
}

fn tokenize(s: &str) -> HashSet<String> {
    s.to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_lowercase() || c.is_ascii_digit() || c.is_whitespace() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .filter(|t| t.len() >= 2)
        .map(str::to_string)
        .collect()
}

/// 0..=1 similarity between a search query and a candidate title (v1 titleSimilarity).
pub fn title_similarity(query: &str, candidate: &str) -> f64 {
    let q = alnum_only(query);
    let c = alnum_only(candidate);
    if q.is_empty() || c.is_empty() {
        return 0.0;
    }
    if q == c {
        return 1.0;
    }
    if c.contains(&q) || q.contains(&c) {
        let ratio = q.len().min(c.len()) as f64 / q.len().max(c.len()) as f64;
        return ratio.max(0.7);
    }
    let qt = tokenize(query);
    let ct = tokenize(candidate);
    if qt.is_empty() || ct.is_empty() {
        return 0.0;
    }
    let overlap = qt.iter().filter(|t| ct.contains(*t)).count() as f64;
    overlap / (qt.len().max(ct.len().min(qt.len() + 1)) as f64)
}

/// parseFloat()-style: the leading decimal number of a string ("12.5a" -> 12.5).
pub fn leading_float(s: &str) -> Option<f64> {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*[-+]?(?:\d+\.?\d*|\.\d+)").unwrap());
    RE.find(s).and_then(|m| m.as_str().trim().parse::<f64>().ok())
}

/// AniList scores are 0-100; the UI shows 0-5 with one decimal. 0 / missing means "no rating".
pub fn anilist_rating(score: Option<f64>) -> Option<f64> {
    score.filter(|s| *s != 0.0).map(|s| (s / 20.0 * 10.0).round() / 10.0)
}

enum Body<'a> {
    Get,
    Post(&'a Value),
}

async fn fetch_json_inner(http: &Client, url: &str, body: Body<'_>, timeout_ms: u64, retries: u32) -> Option<Value> {
    for attempt in 0..=retries {
        let req = match body {
            Body::Get => http.get(url),
            Body::Post(json) => http.post(url).json(json),
        }
        .header(reqwest::header::ACCEPT, "application/json")
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .timeout(Duration::from_millis(timeout_ms));

        match req.send().await {
            Ok(res) => {
                if res.status().as_u16() == 429 && attempt < retries {
                    let retry_after = res
                        .headers()
                        .get(reqwest::header::RETRY_AFTER)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| v.trim().parse::<f64>().ok())
                        .filter(|v| v.is_finite() && *v > 0.0);
                    let delay_ms = match retry_after {
                        Some(secs) => (secs * 1000.0).min(4000.0) as u64,
                        None => 700 * (attempt as u64 + 1),
                    };
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    continue;
                }
                if !res.status().is_success() {
                    return None;
                }
                match res.json::<Value>().await {
                    Ok(v) => return Some(v),
                    Err(_) if attempt == retries => return None,
                    Err(_) => {}
                }
            }
            Err(_) if attempt == retries => return None,
            Err(_) => {}
        }
        tokio::time::sleep(Duration::from_millis(350 * (attempt as u64 + 1))).await;
    }
    None
}

/// GET JSON with a timeout; retries transient failures and HTTP 429. None on any failure.
pub async fn get_json(http: &Client, url: &str, timeout_ms: u64, retries: u32) -> Option<Value> {
    fetch_json_inner(http, url, Body::Get, timeout_ms, retries).await
}

/// POST a JSON body and parse a JSON response; same failure handling as get_json.
pub async fn post_json(http: &Client, url: &str, body: &Value, timeout_ms: u64, retries: u32) -> Option<Value> {
    fetch_json_inner(http, url, Body::Post(body), timeout_ms, retries).await
}

/// GET HTML/text with a browser-like User-Agent and retries; None on any failure.
pub async fn get_text(http: &Client, url: &str, timeout_ms: u64, retries: u32) -> Option<String> {
    for attempt in 0..=retries {
        let req = http
            .get(url)
            .header(reqwest::header::ACCEPT, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
            .timeout(Duration::from_millis(timeout_ms));

        match req.send().await {
            Ok(res) => {
                if res.status().as_u16() == 429 && attempt < retries {
                    tokio::time::sleep(Duration::from_millis(700 * (attempt as u64 + 1))).await;
                    continue;
                }
                if !res.status().is_success() {
                    return None;
                }
                if let Ok(text) = res.text().await {
                    return Some(text);
                }
            }
            Err(_) if attempt == retries => return None,
            Err(_) => {}
        }
        tokio::time::sleep(Duration::from_millis(350 * (attempt as u64 + 1))).await;
    }
    None
}

/// Builds "base?k=v&k=v" with percent-encoded keys and values.
pub fn with_query(base: &str, pairs: &[(&str, String)]) -> String {
    let qs: Vec<String> = pairs
        .iter()
        .map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v)))
        .collect();
    if qs.is_empty() {
        base.to_string()
    } else {
        format!("{base}?{}", qs.join("&"))
    }
}

/// All string values of a JSON object, in order (Object.values()).
pub fn object_strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_object)
        .map(|o| o.values().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// De-duplicates while keeping first-seen order (Array.from(new Set(...))).
pub fn unique_in_order(items: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items.into_iter().filter(|s| seen.insert(s.clone())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn similarity() {
        assert_eq!(title_similarity("One Piece", "one-piece!"), 1.0);
        assert!(title_similarity("Berserk", "Berserk Deluxe") >= 0.7);
        assert!(title_similarity("Kurogane Horizon", "Completely Different") < 0.45);
        assert_eq!(title_similarity("", "x"), 0.0);
    }

    #[test]
    fn html_and_numbers() {
        assert_eq!(strip_html("a<br>b<i>c</i> &amp; d"), "a\nbc & d");
        assert_eq!(leading_float("12.5a"), Some(12.5));
        assert_eq!(leading_float("x"), None);
        assert_eq!(anilist_rating(Some(87.0)), Some(4.4));
        assert_eq!(anilist_rating(Some(0.0)), None);
    }

    #[test]
    fn query_strings() {
        assert_eq!(
            with_query("https://x/y", &[("includes[]", "a b".to_string())]),
            "https://x/y?includes%5B%5D=a%20b"
        );
    }
}
