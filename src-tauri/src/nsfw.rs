const NSFW_KEYWORDS: &[&str] = &[
    "hentai",
    "nsfw",
    "18+",
    "r18",
    "r-18",
    "ecchi",
    "smut",
    "erotica",
    "adult",
    "doujinshi",
    "uncensored",
    "lewd",
    "yao",
    "yaoi",
    "yuri",
    "netorare",
    "ntr",
    "ahegao",
    "milf",
    "futanari",
    "oppai",
    "harem 18",
    "pornographic",
];

pub fn detect_nsfw(
    title: &str,
    path: &str,
    genres: &[String],
    tags: &[String],
    synopsis: &str,
    chapter_titles: &[String],
) -> bool {
    let mut hay = String::with_capacity(
        title.len() + path.len() + synopsis.len() + 64,
    );
    hay.push_str(&title.to_lowercase());
    hay.push(' ');
    hay.push_str(&path.to_lowercase());
    hay.push(' ');
    for g in genres {
        hay.push_str(&g.to_lowercase());
        hay.push(' ');
    }
    for t in tags {
        hay.push_str(&t.to_lowercase());
        hay.push(' ');
    }
    hay.push_str(&synopsis.to_lowercase());
    hay.push(' ');
    for c in chapter_titles {
        hay.push_str(&c.to_lowercase());
        hay.push(' ');
    }

    NSFW_KEYWORDS.iter().any(|kw| {
        if *kw == "yao" {
            return false;
        }
        if kw.len() <= 4 && kw.chars().all(|c| c.is_ascii_alphanumeric()) {
            hay.split(|c: char| !c.is_ascii_alphanumeric())
                .any(|tok| tok == *kw)
        } else {
            hay.contains(kw)
        }
    })
}
