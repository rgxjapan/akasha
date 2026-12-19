export interface NsfwCheckInput {
  title?: string;
  seriesPath?: string;
  libraryName?: string;
  libraryPath?: string;
  chapterTitles?: string[];
  chapterPaths?: string[];
  genres?: string[];
  tags?: string[];
  publisher?: string;
  ageRating?: string;
  web?: string;
  synopsis?: string;
}

export interface NsfwDetectionResult {
  isNsfw: boolean;
  reason?: string;
}

const NSFW_AGE_RATINGS = new Set([
  'adults only 18+',
  'adults only',
  'x18+',
  'x-18+',
  'r18+',
  'r-18+',
  'r18',
  'r-18',
  'ao',
  'nc-17',
  'nc17',
  'xxx',
  '18+',
  'nsfw',
  'erotica',
  'hentai',
]);

// Unambiguous adult domains (ComicInfo <Web>)
const NSFW_DOMAIN_PATTERN =
  /\b(nhentai|e-hentai|exhentai|hitomi\.la|hentai2read|fakku\.net|tsumino|pururin|wnacg|asmhentai|imhentai|hanime|luscious\.net|hentaifox|multporn|rule34|gelbooru|danbooru\.donmai|sankakucomplex|ehgt\.org|irodoricomics|2d-market)\b/i;

// Unambiguous adult manga/comic imprints (ComicInfo <Publisher>)
const NSFW_PUBLISHER_PATTERN =
  /\b(fakku|irodori\s*comics|2d\s*market|project[\s-]*h|h[\s-]*manga|denpa\s*hentai|j18\s*publishing|kuma|fujoshi|wanimagazine\s*adult|core\s*magazine|got\s*corporation|bazooka98|digital\s*manga\s*guild|june\s*hentai|eros\s*comix|naughty\s*comix)\b/i;

// Explicit rating markers & unambiguous keywords (normalized separators)
const NSFW_KEYWORD_PATTERN =
  /(?:^|[\s_\-.,()[\]{}\\/|+])(nsfw|hentai|doujin|doujinshi|r[\s-]?18\+?|18\+|x[\s-]?18\+?|xxx|porn|porno|pornographic|erotica|erotic|smut|ecchi|lewd|uncensored|decensored|ahegao|bukkake|creampie|blowjob|handjob|paizuri|titfuck|footjob|deepthroat|gangbang|netorare|ntr|futanari|futa|oppai|milf|hentaigame|boobs|pussy|cumshot|orgy|bondage|bdsm|shibari|lactation|tentacles|lactate|incest|femdom|furry\s*nsfw|adult\s*only|adults\s*only|explicit|h[\s-]?scene|fap|masturbat\w*|sex\s*slave|gang\s*rape|barely\s*legal|stepmom|stepsister|stepbro|stepson|sugar\s*daddy|onlyfans|fansly|patreon\s*nsfw|r18g)(?:$|[\s_\-.,()[\]{}\\/|+])/i;

// Exact standalone bracketed markers common in manga archives, e.g. [H], (18+), [R-18]
const NSFW_BRACKET_PATTERN =
  /[\[(]\s*(?:18\+|r[\s-]?18\+?|x[\s-]?18\+?|nsfw|xxx|h|adult|adults\s*only|uncensored|decensored|hentai|erotica|smut|ao|nc[\s-]?17)\s*[\])]/i;

// Separate stricter list for synopsis (avoid accidental matches on normal drama/fantasy blurbs)
const NSFW_SYNOPSIS_PATTERN =
  /\b(hentai|porn|pornographic|erotica|explicit\s+sex|explicit\s+adult|nsfw|r-?18\+?|adults?\s+only|uncensored\s+edition|blowjob|handjob|creampie|paizuri|ahegao|bukkake|netorare|futanari|gangbang)\b/i;

function matchText(label: string, text: string | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const bracket = trimmed.match(NSFW_BRACKET_PATTERN);
  if (bracket) return `${label}: ${bracket[0]}`;

  const kw = trimmed.match(NSFW_KEYWORD_PATTERN);
  if (kw) return `${label}: ${kw[1]}`;

  return null;
}

export function detectNsfw(input: NsfwCheckInput): NsfwDetectionResult {
  // 1. ComicInfo AgeRating (highest signal)
  if (input.ageRating) {
    const norm = input.ageRating.trim().toLowerCase();
    if (NSFW_AGE_RATINGS.has(norm) || /\b(adults?\s*only|x\s*18\+|r[\s-]?18\+?|18\+|nc-?17|xxx|nsfw)\b/i.test(norm)) {
      return { isNsfw: true, reason: `AgeRating: ${input.ageRating.trim()}` };
    }
  }

  // 2. ComicInfo Web source domain
  if (input.web) {
    const m = input.web.match(NSFW_DOMAIN_PATTERN);
    if (m) return { isNsfw: true, reason: `Web: ${m[1]}` };
  }

  // 3. ComicInfo Publisher imprint
  if (input.publisher) {
    const m = input.publisher.match(NSFW_PUBLISHER_PATTERN);
    if (m) return { isNsfw: true, reason: `Publisher: ${m[1]}` };
  }

  // 4. Explicit genres / tags
  for (const g of input.genres ?? []) {
    const hit = matchText('Genre', g);
    if (hit) return { isNsfw: true, reason: hit };
  }
  for (const t of input.tags ?? []) {
    const hit = matchText('Tag', t);
    if (hit) return { isNsfw: true, reason: hit };
  }

  // 5. Library name & series path (catches folders like D:\Manga\NSFW\..., D:\Hentai\..., etc.)
  const libHit = matchText('Library', input.libraryName);
  if (libHit) return { isNsfw: true, reason: libHit };

  if (input.seriesPath) {
    // Check path segments from series root upward (skipping drive letter)
    const segments = input.seriesPath.split(/[\\/]+/).filter(Boolean);
    for (const seg of segments) {
      if (/^[a-zA-Z]:$/.test(seg)) continue;
      const hit = matchText('Path', seg);
      if (hit) return { isNsfw: true, reason: hit };
    }
  }

  // 6. Title
  const titleHit = matchText('Title', input.title);
  if (titleHit) return { isNsfw: true, reason: titleHit };

  // 7. Chapter titles & filenames
  for (const ct of input.chapterTitles ?? []) {
    const hit = matchText('Chapter', ct);
    if (hit) return { isNsfw: true, reason: hit };
  }
  for (const cp of input.chapterPaths ?? []) {
    const base = cp.split(/[\\/]+/).pop() ?? '';
    const hit = matchText('File', base);
    if (hit) return { isNsfw: true, reason: hit };
  }

  // 8. Synopsis (strict list only)
  if (input.synopsis) {
    const m = input.synopsis.match(NSFW_SYNOPSIS_PATTERN);
    if (m) return { isNsfw: true, reason: `Synopsis: ${m[1]}` };
  }

  return { isNsfw: false };
}
