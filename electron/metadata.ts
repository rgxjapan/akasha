import type { PublicationStatus, SeriesMetadataUpdate } from './types';

export interface FetchedMetadataResult {
  ok: boolean;
  source?: 'nhentai' | 'anilist' | 'mangadex';
  matchedTitle?: string;
  metadata?: SeriesMetadataUpdate;
  message?: string;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function capitalizeWords(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function cleanGalleryTitle(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/=[^=]*=/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clean a local folder/archive title for title-based web search.
 */
export function cleanSearchQuery(rawTitle: string): { query: string; fullClean: string } {
  const withoutExt = rawTitle.replace(/\.(cbz|zip|cbr|rar|cb7|7z|pdf)$/i, '');
  const fullClean = withoutExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const query = fullClean
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(collection|omnibus|complete|anthology|vol(?:ume)?\.?\s*\d+(?:\s*-\s*\d+)?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { query: query || fullClean, fullClean };
}

/**
 * Extract 5-7 digit numeric gallery codes from a title or filename
 * (e.g., "313521" -> ["313521"], "473755 & 506935" -> ["473755", "506935"]).
 */
export function extractGalleryCodes(title: string): string[] {
  const cleaned = title.replace(/\.(cbz|zip|cbr|rar|cb7|7z|pdf)$/i, '').trim();
  // Pure single or compound numeric codes separated by &, +, comma, space, or hyphen
  if (/^[\s[\]()&#,+\-_0-9]+$/.test(cleaned)) {
    const matches = cleaned.match(/\b(\d{5,7})\b/g);
    return matches ? Array.from(new Set(matches)).slice(0, 4) : [];
  }
  // Explicit bracketed code, e.g. "Some Title [313521]" or "Some Title (452083)"
  const bracketMatches = Array.from(cleaned.matchAll(/[\[(](\d{5,7})[\])]/g)).map((m) => m[1]);
  return Array.from(new Set(bracketMatches)).slice(0, 4);
}

function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

function titleSimilarity(query: string, candidate: string): number {
  const qNorm = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cNorm = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 1;
  if (cNorm.includes(qNorm) || qNorm.includes(cNorm)) {
    return Math.max(0.7, Math.min(qNorm.length, cNorm.length) / Math.max(qNorm.length, cNorm.length));
  }
  const qt = tokenize(query);
  const ct = tokenize(candidate);
  if (qt.size === 0 || ct.size === 0) return 0;
  let overlap = 0;
  for (const tok of qt) {
    if (ct.has(tok)) overlap += 1;
  }
  return overlap / Math.max(qt.size, Math.min(ct.size, qt.size + 1));
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 9000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TankoReader/1.0',
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface NhentaiTag {
  id: number;
  type: string;
  name: string;
  description?: string;
}

interface NhentaiGallery {
  id: number;
  title?: { english?: string; japanese?: string; pretty?: string };
  upload_date?: number;
  num_pages?: number;
  num_favorites?: number;
  tags?: NhentaiTag[];
}

function parseNhentaiGallery(g: NhentaiGallery): {
  displayTitle: string;
  artists: string[];
  groups: string[];
  parodies: string[];
  categories: string[];
  languages: string[];
  tags: string[];
  year: number | null;
  pages: number;
  favorites: number;
} {
  const tags = g.tags ?? [];
  const byType = (t: string) => tags.filter((x) => x.type === t).map((x) => x.name);
  const rawTitle = g.title?.pretty || g.title?.english || g.title?.japanese || `#${g.id}`;
  const displayTitle = cleanGalleryTitle(rawTitle) || rawTitle;
  const year = g.upload_date ? new Date(g.upload_date * 1000).getUTCFullYear() : null;
  return {
    displayTitle,
    artists: byType('artist').map(capitalizeWords),
    groups: byType('group').map(capitalizeWords),
    parodies: byType('parody').filter((p) => p !== 'original').map(capitalizeWords),
    categories: byType('category').map(capitalizeWords),
    languages: byType('language').filter((l) => l !== 'translated').map(capitalizeWords),
    tags: byType('tag').slice(0, 18).map(capitalizeWords),
    year: year && year > 1970 && year < 2100 ? year : null,
    pages: g.num_pages ?? 0,
    favorites: g.num_favorites ?? 0,
  };
}

function buildNhentaiSynopsis(
  parsedList: Array<{ id: number; info: ReturnType<typeof parseNhentaiGallery> }>
): string {
  if (parsedList.length === 1) {
    const { id, info } = parsedList[0];
    const parts: string[] = [];
    const kind = info.categories.length > 0 ? info.categories.join(', ') : 'Doujinshi';
    let lead = `${kind} (#${id})`;
    if (info.parodies.length > 0) lead += ` based on ${info.parodies.join(', ')}`;
    if (info.artists.length > 0) lead += ` by ${info.artists.join(', ')}`;
    if (info.groups.length > 0) lead += ` (${info.groups.join(', ')})`;
    parts.push(`${lead}.`);
    const meta: string[] = [];
    if (info.languages.length > 0) meta.push(`Language: ${info.languages.join(', ')}`);
    if (info.pages > 0) meta.push(`${info.pages} pages`);
    if (info.year) meta.push(`Released ${info.year}`);
    if (meta.length > 0) parts.push(meta.join(' • '));
    if (info.tags.length > 0) parts.push(`Tags: ${info.tags.slice(0, 12).join(', ')}.`);
    return parts.join('\n\n');
  }

  // Compound gallery codes (e.g., "473755 & 506935")
  const lines: string[] = ['Bundled collection containing:'];
  const allTags = new Set<string>();
  for (const { id, info } of parsedList) {
    const by = info.artists.length > 0 ? ` by ${info.artists.join(', ')}` : '';
    const pg = info.pages > 0 ? ` (${info.pages}p)` : '';
    lines.push(`• ${info.displayTitle} [#${id}]${by}${pg}`);
    for (const t of info.tags) allTags.add(t);
  }
  if (allTags.size > 0) {
    lines.push('');
    lines.push(`Tags: ${Array.from(allTags).slice(0, 14).join(', ')}.`);
  }
  return lines.join('\n');
}

async function lookupNhentaiCodes(codes: string[]): Promise<FetchedMetadataResult | null> {
  const results: Array<{ id: number; info: ReturnType<typeof parseNhentaiGallery> }> = [];
  for (const code of codes) {
    const g = await fetchJson<NhentaiGallery>(`https://nhentai.net/api/v2/galleries/${code}`);
    if (g && g.id) {
      results.push({ id: g.id, info: parseNhentaiGallery(g) });
    }
  }
  if (results.length === 0) return null;

  const first = results[0].info;
  const artists = Array.from(new Set(results.flatMap((r) => r.info.artists))).join(', ');
  const groups = Array.from(new Set(results.flatMap((r) => r.info.groups))).join(', ');
  const genres = Array.from(
    new Set(results.flatMap((r) => [...r.info.categories, ...r.info.parodies]))
  ).slice(0, 8);
  const tags = Array.from(new Set(results.flatMap((r) => r.info.tags))).slice(0, 18);
  const displayTitle =
    results.length === 1
      ? first.displayTitle
      : results.map((r) => r.info.displayTitle).join(' & ');

  return {
    ok: true,
    source: 'nhentai',
    matchedTitle: displayTitle,
    metadata: {
      title: displayTitle,
      author: groups || artists,
      artist: artists,
      publisher: groups,
      year: first.year,
      status: 'completed',
      synopsis: buildNhentaiSynopsis(results),
      genres,
      tags,
      isNsfw: true,
      readingDirection: 'rtl',
    },
  };
}

async function searchNhentaiByTitle(query: string, fullClean: string): Promise<FetchedMetadataResult | null> {
  const url = `https://nhentai.net/api/v2/search?query=${encodeURIComponent(fullClean || query)}&page=1`;
  const data = await fetchJson<{
    result?: Array<{ id: number; english_title?: string; japanese_title?: string }>;
  }>(url);
  let candidates = data?.result ?? [];
  if (candidates.length === 0 && query && query !== fullClean) {
    const retry = await fetchJson<{
      result?: Array<{ id: number; english_title?: string; japanese_title?: string }>;
    }>(`https://nhentai.net/api/v2/search?query=${encodeURIComponent(query)}&page=1`);
    candidates = retry?.result ?? [];
  }
  if (candidates.length === 0) return null;

  let best: { id: number; score: number } | null = null;
  for (const c of candidates.slice(0, 5)) {
    const candTitle = cleanGalleryTitle(c.english_title || c.japanese_title || '');
    const score = Math.max(
      titleSimilarity(query, candTitle),
      titleSimilarity(fullClean, candTitle)
    );
    if (!best || score > best.score) best = { id: c.id, score };
  }
  if (!best || best.score < 0.45) return null;
  return lookupNhentaiCodes([String(best.id)]);
}

function mapAniListStatus(s?: string): PublicationStatus {
  switch (s) {
    case 'RELEASING':
      return 'ongoing';
    case 'FINISHED':
      return 'completed';
    case 'HIATUS':
      return 'hiatus';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

async function searchAniList(query: string): Promise<FetchedMetadataResult | null> {
  const gql = `query ($search: String) {
    Media(search: $search, type: MANGA) {
      title { romaji english }
      description(asHtml: false)
      averageScore
      status
      isAdult
      startDate { year }
      genres
      tags { name }
      staff(perPage: 8) { edges { role node { name { full } } } }
    }
  }`;
  const resp = await fetchJson<{
    data?: {
      Media?: {
        title?: { romaji?: string; english?: string };
        description?: string;
        averageScore?: number;
        status?: string;
        isAdult?: boolean;
        startDate?: { year?: number };
        genres?: string[];
        tags?: Array<{ name: string }>;
        staff?: { edges?: Array<{ role?: string; node?: { name?: { full?: string } } }> };
      };
    };
  }>('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: gql, variables: { search: query } }),
  });

  const m = resp?.data?.Media;
  if (!m) return null;

  const displayTitle = m.title?.english || m.title?.romaji || '';
  const sim = Math.max(
    titleSimilarity(query, m.title?.english || ''),
    titleSimilarity(query, m.title?.romaji || '')
  );
  if (sim < 0.45) return null;

  let author = '';
  let artist = '';
  for (const edge of m.staff?.edges ?? []) {
    const role = (edge.role || '').toLowerCase();
    const name = edge.node?.name?.full || '';
    if (!name) continue;
    if (!author && (role.includes('story') || role.includes('original creator') || role.includes('author'))) {
      author = name;
    }
    if (!artist && role.includes('art')) {
      artist = name;
    }
  }
  if (!author && artist) author = artist;

  return {
    ok: true,
    source: 'anilist',
    matchedTitle: displayTitle,
    metadata: {
      author: author || undefined,
      artist: artist || undefined,
      year: m.startDate?.year ?? null,
      status: mapAniListStatus(m.status),
      synopsis: m.description ? stripHtml(m.description) : undefined,
      genres: (m.genres ?? []).slice(0, 8),
      tags: (m.tags ?? []).map((t) => t.name).slice(0, 12),
      rating: m.averageScore ? Number((m.averageScore / 20).toFixed(1)) : null,
      isNsfw: m.isAdult ? true : undefined,
    },
  };
}

function mapMangaDexStatus(s?: string): PublicationStatus {
  switch (s) {
    case 'ongoing':
      return 'ongoing';
    case 'completed':
      return 'completed';
    case 'hiatus':
      return 'hiatus';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

async function searchMangaDex(query: string): Promise<FetchedMetadataResult | null> {
  const params = new URLSearchParams({
    title: query,
    limit: '5',
  });
  for (const r of ['safe', 'suggestive', 'erotica', 'pornographic']) {
    params.append('contentRating[]', r);
  }
  params.append('includes[]', 'author');
  params.append('includes[]', 'artist');

  const data = await fetchJson<{
    data?: Array<{
      attributes?: {
        title?: Record<string, string>;
        altTitles?: Array<Record<string, string>>;
        description?: Record<string, string>;
        year?: number | null;
        status?: string;
        contentRating?: string;
        tags?: Array<{ attributes?: { name?: Record<string, string>; group?: string } }>;
      };
      relationships?: Array<{ type: string; attributes?: { name?: string } }>;
    }>;
  }>(`https://api.mangadex.org/manga?${params.toString()}`);

  const list = data?.data ?? [];
  if (list.length === 0) return null;

  let best: { item: (typeof list)[0]; score: number; title: string } | null = null;
  for (const item of list) {
    const attrs = item.attributes;
    if (!attrs) continue;
    const titles: string[] = [
      ...Object.values(attrs.title ?? {}),
      ...(attrs.altTitles ?? []).flatMap((at) => Object.values(at)),
    ];
    const mainTitle = attrs.title?.en || Object.values(attrs.title ?? {})[0] || '';
    const score = Math.max(0, ...titles.map((t) => titleSimilarity(query, t)));
    if (!best || score > best.score) best = { item, score, title: mainTitle };
  }
  if (!best || best.score < 0.45) return null;

  const attrs = best.item.attributes!;
  const rels = best.item.relationships ?? [];
  const author = rels.find((r) => r.type === 'author')?.attributes?.name || '';
  const artist = rels.find((r) => r.type === 'artist')?.attributes?.name || '';
  const desc = attrs.description?.en || Object.values(attrs.description ?? {})[0] || '';
  const genres: string[] = [];
  const tags: string[] = [];
  for (const t of attrs.tags ?? []) {
    const name = t.attributes?.name?.en;
    if (!name) continue;
    if (t.attributes?.group === 'genre') genres.push(name);
    else tags.push(name);
  }
  const cr = attrs.contentRating || '';
  const isNsfw = cr === 'pornographic' || cr === 'erotica';

  return {
    ok: true,
    source: 'mangadex',
    matchedTitle: best.title,
    metadata: {
      author: author || undefined,
      artist: artist || undefined,
      year: attrs.year ?? null,
      status: mapMangaDexStatus(attrs.status),
      synopsis: desc ? stripHtml(desc) : undefined,
      genres: genres.slice(0, 8),
      tags: tags.slice(0, 12),
      isNsfw: isNsfw ? true : undefined,
    },
  };
}

export interface CompoundGalleryPart {
  id: number;
  title: string;
  numPages: number;
}

/**
 * If a filename/path contains 2+ numeric gallery codes (e.g., "625378 & 645646.pdf"),
 * fetch each work's real title and page count so Tankō can split the bundle cleanly.
 */
export async function fetchCompoundGalleryParts(
  titleOrPath: string
): Promise<CompoundGalleryPart[] | null> {
  const base = titleOrPath.split(/[\\/]+/).pop() ?? titleOrPath;
  const codes = extractGalleryCodes(base);
  if (codes.length < 2) return null;

  const parts: CompoundGalleryPart[] = [];
  for (const code of codes) {
    const g = await fetchJson<NhentaiGallery>(`https://nhentai.net/api/v2/galleries/${code}`);
    if (g && g.id && g.num_pages && g.num_pages > 0) {
      const info = parseNhentaiGallery(g);
      parts.push({ id: g.id, title: info.displayTitle, numPages: g.num_pages });
    }
  }
  return parts.length >= 2 ? parts : null;
}

export async function fetchOnlineMetadata(input: {
  title: string;
  filePath?: string;
  isNsfw?: boolean;
}): Promise<FetchedMetadataResult> {
  // 1. Direct gallery code lookup (e.g., "313521", "473755 & 506935", "Title [688028]")
  const codes = extractGalleryCodes(input.title);
  if (codes.length > 0) {
    const nh = await lookupNhentaiCodes(codes);
    if (nh) return nh;
  }

  // 2. Title-based lookup across AniList, MangaDex, and (if NSFW/doujin) nhentai v2 search
  const { query, fullClean } = cleanSearchQuery(input.title);
  if (!query || query.length < 2) {
    return { ok: false, message: 'No searchable title or code found.' };
  }

  const looksAdult = Boolean(
    input.isNsfw || (input.filePath && /\b(doujin|doujins|hentai|nsfw|r-?18|18\+)\b/i.test(input.filePath))
  );

  // Try AniList first for official manga synopses
  const al = await searchAniList(query);
  if (al && al.metadata?.synopsis && titleSimilarity(query, al.matchedTitle || '') >= 0.72) {
    return al;
  }

  // Try MangaDex (covers safe, suggestive, erotica, pornographic)
  const md = await searchMangaDex(query);
  if (md && md.metadata?.synopsis && titleSimilarity(query, md.matchedTitle || '') >= 0.72) {
    return md;
  }

  // If adult/doujin, check nhentai v2 search (great match rate for doujinshi & parodies)
  if (looksAdult) {
    const nh = await searchNhentaiByTitle(query, fullClean);
    if (nh) return nh;
  }

  // Fallback to weaker-but-valid AniList/MangaDex match
  if (al && al.metadata?.synopsis) return al;
  if (md && md.metadata?.synopsis) return md;
  if (al) return al;
  if (md) return md;

  return { ok: false, message: `No online match found for "${query}".` };
}
