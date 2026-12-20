//! Keyword / metadata based NSFW detection. A faithful port of v1 electron/nsfw.ts.

use once_cell::sync::Lazy;
use regex::Regex;

#[derive(Default)]
pub struct NsfwCheckInput<'a> {
    pub title: Option<&'a str>,
    pub series_path: Option<&'a str>,
    pub library_name: Option<&'a str>,
    pub chapter_titles: &'a [String],
    pub chapter_paths: &'a [String],
    pub genres: &'a [String],
    pub tags: &'a [String],
    pub publisher: Option<&'a str>,
    pub age_rating: Option<&'a str>,
    pub web: Option<&'a str>,
    pub synopsis: Option<&'a str>,
}

const NSFW_AGE_RATINGS: &[&str] = &[
    "adults only 18+",
    "adults only",
    "x18+",
    "x-18+",
    "r18+",
    "r-18+",
    "r18",
    "r-18",
    "ao",
    "nc-17",
    "nc17",
    "xxx",
    "18+",
    "nsfw",
    "erotica",
    "hentai",
];

// JS \b treats '+' as a non-word character, so "18+" style tokens are bounded manually below.
static RE_AGE_RATING: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(adults?\s*only|x\s*18\+|r[\s-]?18\+?|18\+|nc-?17|xxx|nsfw)(?:\b|$|\W)").unwrap()
});

// Unambiguous adult domains (ComicInfo <Web>)
static RE_DOMAIN: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(nhentai|e-hentai|exhentai|hitomi\.la|hentai2read|fakku\.net|tsumino|pururin|wnacg|asmhentai|imhentai|hanime|luscious\.net|hentaifox|multporn|rule34|gelbooru|danbooru\.donmai|sankakucomplex|ehgt\.org|irodoricomics|2d-market)\b").unwrap()
});

// Unambiguous adult manga/comic imprints (ComicInfo <Publisher>)
static RE_PUBLISHER: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(fakku|irodori\s*comics|2d\s*market|project[\s-]*h|h[\s-]*manga|denpa\s*hentai|j18\s*publishing|kuma|fujoshi|wanimagazine\s*adult|core\s*magazine|got\s*corporation|bazooka98|digital\s*manga\s*guild|june\s*hentai|eros\s*comix|naughty\s*comix)\b").unwrap()
});

// Explicit rating markers & unambiguous keywords, delimited by separators on both sides.
static RE_KEYWORD: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(?:^|[\s_\-.,()\[\]{}\\/|+])(nsfw|hentai|doujin|doujinshi|r[\s-]?18\+?|18\+|x[\s-]?18\+?|xxx|porn|porno|pornographic|erotica|erotic|smut|ecchi|lewd|uncensored|decensored|ahegao|bukkake|creampie|blowjob|handjob|paizuri|titfuck|footjob|deepthroat|gangbang|netorare|ntr|futanari|futa|oppai|milf|hentaigame|boobs|pussy|cumshot|orgy|bondage|bdsm|shibari|lactation|tentacles|lactate|incest|femdom|furry\s*nsfw|adult\s*only|adults\s*only|explicit|h[\s-]?scene|fap|masturbat\w*|sex\s*slave|gang\s*rape|barely\s*legal|stepmom|stepsister|stepbro|stepson|sugar\s*daddy|onlyfans|fansly|patreon\s*nsfw|r18g)(?:$|[\s_\-.,()\[\]{}\\/|+])").unwrap()
});

// Exact standalone bracketed markers common in manga archives, e.g. [H], (18+), [R-18]
static RE_BRACKET: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[\[(]\s*(?:18\+|r[\s-]?18\+?|x[\s-]?18\+?|nsfw|xxx|h|adult|adults\s*only|uncensored|decensored|hentai|erotica|smut|ao|nc[\s-]?17)\s*[\])]").unwrap()
});

// Stricter list for synopsis (avoid accidental matches on normal drama/fantasy blurbs)
static RE_SYNOPSIS: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(hentai|porn|pornographic|erotica|explicit\s+sex|explicit\s+adult|nsfw|r-?18\+?|adults?\s+only|uncensored\s+edition|blowjob|handjob|creampie|paizuri|ahegao|bukkake|netorare|futanari|gangbang)\b").unwrap()
});

static RE_DRIVE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[a-zA-Z]:$").unwrap());

fn match_text(text: Option<&str>) -> bool {
    let Some(t) = text.map(str::trim).filter(|t| !t.is_empty()) else {
        return false;
    };
    RE_BRACKET.is_match(t) || RE_KEYWORD.is_match(t)
}

pub fn detect_nsfw(input: &NsfwCheckInput<'_>) -> bool {
    // 1. ComicInfo AgeRating (highest signal)
    if let Some(rating) = input.age_rating {
        let norm = rating.trim().to_lowercase();
        if !norm.is_empty() && (NSFW_AGE_RATINGS.contains(&norm.as_str()) || RE_AGE_RATING.is_match(&norm)) {
            return true;
        }
    }
    // 2. ComicInfo Web source domain
    if input.web.is_some_and(|w| RE_DOMAIN.is_match(w)) {
        return true;
    }
    // 3. ComicInfo Publisher imprint
    if input.publisher.is_some_and(|p| RE_PUBLISHER.is_match(p)) {
        return true;
    }
    // 4. Explicit genres / tags
    if input.genres.iter().chain(input.tags.iter()).any(|g| match_text(Some(g))) {
        return true;
    }
    // 5. Library name & series path segments (catches folders like D:\Manga\NSFW\...)
    if match_text(input.library_name) {
        return true;
    }
    if let Some(path) = input.series_path {
        for seg in path.split(['\\', '/']).filter(|s| !s.is_empty()) {
            if RE_DRIVE.is_match(seg) {
                continue;
            }
            if match_text(Some(seg)) {
                return true;
            }
        }
    }
    // 6. Title
    if match_text(input.title) {
        return true;
    }
    // 7. Chapter titles & file names
    if input.chapter_titles.iter().any(|t| match_text(Some(t))) {
        return true;
    }
    for cp in input.chapter_paths {
        let base = cp.rsplit(['\\', '/']).next().unwrap_or("");
        if match_text(Some(base)) {
            return true;
        }
    }
    // 8. Synopsis (strict list only)
    input.synopsis.is_some_and(|s| RE_SYNOPSIS.is_match(s))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn title(t: &str) -> bool {
        detect_nsfw(&NsfwCheckInput { title: Some(t), ..Default::default() })
    }

    #[test]
    fn plain_titles_are_not_flagged() {
        assert!(!title("Young Adult Adventures"));
        assert!(!title("Kurogane Horizon"));
        assert!(!title("Yuri on Ice Anthology"));
        assert!(!title("Chapter 18"));
    }

    #[test]
    fn explicit_markers_are_flagged() {
        assert!(title("Some Book [H]"));
        assert!(title("Some Book (18+)"));
        assert!(title("my_hentai_collection"));
        assert!(title("Title R-18"));
    }

    #[test]
    fn metadata_signals() {
        assert!(detect_nsfw(&NsfwCheckInput { age_rating: Some("Adults Only 18+"), ..Default::default() }));
        assert!(!detect_nsfw(&NsfwCheckInput { age_rating: Some("Teen"), ..Default::default() }));
        assert!(detect_nsfw(&NsfwCheckInput { web: Some("https://nhentai.net/g/1/"), ..Default::default() }));
        assert!(detect_nsfw(&NsfwCheckInput { series_path: Some("D:\\Manga\\NSFW\\Series"), ..Default::default() }));
        assert!(!detect_nsfw(&NsfwCheckInput { synopsis: Some("An explicit warning about adult life."), ..Default::default() }));
    }
}
