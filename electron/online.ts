import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  OnlineBrowseParams,
  OnlineBrowseResult,
  OnlineChapter,
  OnlineMangaDetail,
  OnlineMangaItem,
  OnlineReaderPayload,
  PublicationStatus,
} from './types';

const USER_AGENT = 'TankoReader/1.0';
const MANGADEX_API = 'https://api.mangadex.org';
const ANILIST_API = 'https://graphql.anilist.co';

const ALLOWED_IMAGE_HOSTS = (host: string): boolean => {
  const h = host.toLowerCase();
  return (
    h === 'uploads.mangadex.org' ||
    h === 's4.anilist.co' ||
    h.endsWith('.mangadex.network')
  );
};

export function isAllowedOnlineImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_IMAGE_HOSTS(parsed.hostname);
  } catch {
    return false;
  }
}

export function proxyOnlineImageUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || !isAllowedOnlineImageUrl(rawUrl)) return null;
  return `tanko://online-img/?url=${encodeURIComponent(rawUrl)}`;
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

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'untitled';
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

async function fetchJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 12000,
  retries = 2
): Promise<T | null> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(init?.headers ?? {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429 && attempt < retries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(4000, retryAfter * 1000)
          : 700 * (attempt + 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      if (attempt === retries) return null;
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  return null;
}

function titleSimilarity(query: string, candidate: string): number {
  const qNorm = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cNorm = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!qNorm || !cNorm) return 0;
  if (qNorm === cNorm) return 1;
  if (cNorm.includes(qNorm) || qNorm.includes(cNorm)) {
    return Math.max(0.7, Math.min(qNorm.length, cNorm.length) / Math.max(qNorm.length, cNorm.length));
  }
  const qt = new Set(query.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2));
  const ct = new Set(candidate.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2));
  if (qt.size === 0 || ct.size === 0) return 0;
  let overlap = 0;
  for (const t of qt) if (ct.has(t)) overlap += 1;
  return overlap / Math.max(qt.size, Math.min(ct.size, qt.size + 1));
}

// ==================== ANILIST (Discovery, Trending, Rankings, Genres, Recommendations) ====================

export const ANILIST_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

interface AniListMedia {
  id: number;
  title?: { romaji?: string; english?: string; native?: string };
  synonyms?: string[];
  coverImage?: { extraLarge?: string; large?: string };
  bannerImage?: string | null;
  description?: string | null;
  averageScore?: number | null;
  popularity?: number | null;
  status?: string;
  countryOfOrigin?: string;
  format?: string;
  isAdult?: boolean;
  startDate?: { year?: number | null };
  genres?: string[];
  tags?: Array<{ name: string }>;
  staff?: { edges?: Array<{ role?: string; node?: { name?: { full?: string } } }> };
  recommendations?: {
    nodes?: Array<{
      mediaRecommendation?: AniListMedia | null;
    }>;
  };
}

function mapAniListItem(m: AniListMedia): OnlineMangaItem {
  let author = '';
  let artist = '';
  for (const edge of m.staff?.edges ?? []) {
    const role = (edge.role || '').toLowerCase();
    const name = edge.node?.name?.full || '';
    if (!name) continue;
    if (!author && (role.includes('story') || role.includes('author') || role.includes('original'))) {
      author = name;
    }
    if (!artist && role.includes('art')) artist = name;
  }
  if (!author && artist) author = artist;

  const title = m.title?.english || m.title?.romaji || m.title?.native || `#${m.id}`;
  const altTitles = Array.from(
    new Set([m.title?.romaji, m.title?.english, ...(m.synonyms ?? [])].filter((x): x is string => Boolean(x)))
  );
  const country = m.countryOfOrigin || '';
  const formatLabel =
    country === 'KR' ? 'Manhwa' : country === 'CN' || country === 'TW' ? 'Manhua' : m.format === 'ONE_SHOT' ? 'One-Shot' : 'Manga';

  return {
    key: `al:${m.id}`,
    source: 'anilist',
    anilistId: m.id,
    title,
    altTitles,
    coverUrl: proxyOnlineImageUrl(m.coverImage?.large || m.coverImage?.extraLarge),
    bannerUrl: proxyOnlineImageUrl(m.bannerImage),
    synopsis: m.description ? stripHtml(m.description) : '',
    author,
    artist,
    year: m.startDate?.year ?? null,
    status: mapAniListStatus(m.status),
    rating: m.averageScore ? Number((m.averageScore / 20).toFixed(1)) : null,
    popularity: m.popularity ?? null,
    genres: (m.genres ?? []).slice(0, 8),
    tags: (m.tags ?? []).map((t) => t.name).slice(0, 12),
    isNsfw: Boolean(m.isAdult),
    formatLabel,
  };
}

async function browseAniList(params: OnlineBrowseParams): Promise<OnlineBrowseResult> {
  const page = Math.max(1, params.page ?? 1);
  const perPage = Math.min(30, Math.max(6, params.perPage ?? 20));
  const sortMap: Record<OnlineBrowseParams['sort'], string> = {
    trending: 'TRENDING_DESC',
    popular: 'POPULARITY_DESC',
    top_rated: 'SCORE_DESC',
    latest: 'UPDATED_AT_DESC',
  };
  const sort = params.query?.trim() ? 'SEARCH_MATCH' : sortMap[params.sort];

  const variables: Record<string, unknown> = {
    page,
    perPage,
    sort: [sort],
  };
  if (params.query?.trim()) variables.search = params.query.trim();
  if (params.genre && params.genre !== 'all') variables.genre = params.genre;
  if (!params.includeNsfw) variables.isAdult = false;

  const query = `query ($page: Int, $perPage: Int, $sort: [MediaSort], $search: String, $genre: String, $isAdult: Boolean) {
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
  }`;

  const resp = await fetchJson<{
    data?: { Page?: { pageInfo?: { hasNextPage?: boolean }; media?: AniListMedia[] } };
  }>(ANILIST_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });

  const media = resp?.data?.Page?.media ?? [];
  return {
    items: media.map(mapAniListItem),
    page,
    hasNextPage: Boolean(resp?.data?.Page?.pageInfo?.hasNextPage),
  };
}

async function fetchAniListDetail(anilistId: number, includeNsfw: boolean): Promise<{
  item: OnlineMangaItem;
  recommendations: OnlineMangaItem[];
} | null> {
  const query = `query ($id: Int) {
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
  }`;
  const resp = await fetchJson<{ data?: { Media?: AniListMedia } }>(ANILIST_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { id: anilistId } }),
  });
  const m = resp?.data?.Media;
  if (!m) return null;
  const recs = (m.recommendations?.nodes ?? [])
    .map((n) => n.mediaRecommendation)
    .filter((x): x is AniListMedia => Boolean(x))
    .filter((x) => includeNsfw || !x.isAdult)
    .map(mapAniListItem);
  return { item: mapAniListItem(m), recommendations: recs };
}

// ==================== MANGADEX (Primary Reading Source) ====================

interface MdManga {
  id: string;
  attributes?: {
    title?: Record<string, string>;
    altTitles?: Array<Record<string, string>>;
    description?: Record<string, string>;
    year?: number | null;
    status?: string;
    originalLanguage?: string;
    contentRating?: string;
    tags?: Array<{ attributes?: { name?: Record<string, string>; group?: string } }>;
  };
  relationships?: Array<{
    type: string;
    id?: string;
    attributes?: { name?: string; fileName?: string };
  }>;
}

function mapMangaDexItem(m: MdManga): OnlineMangaItem {
  const attrs = m.attributes ?? {};
  const title = attrs.title?.en || Object.values(attrs.title ?? {})[0] || 'Untitled';
  const altTitles = Array.from(
    new Set([
      ...Object.values(attrs.title ?? {}),
      ...(attrs.altTitles ?? []).flatMap((at) => Object.values(at)),
    ])
  );
  const rels = m.relationships ?? [];
  const coverFile = rels.find((r) => r.type === 'cover_art')?.attributes?.fileName;
  const coverRaw = coverFile ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.256.jpg` : null;
  const bannerRaw = coverFile ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.512.jpg` : null;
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
  const orig = attrs.originalLanguage || '';
  const formatLabel = orig === 'ko' ? 'Manhwa' : orig === 'zh' || orig === 'zh-hk' ? 'Manhua' : 'Manga';
  const cr = attrs.contentRating || 'safe';
  const isNsfw = cr === 'erotica' || cr === 'pornographic';

  return {
    key: `md:${m.id}`,
    source: 'mangadex',
    mangadexId: m.id,
    title,
    altTitles,
    coverUrl: proxyOnlineImageUrl(coverRaw),
    bannerUrl: proxyOnlineImageUrl(bannerRaw),
    synopsis: desc ? stripHtml(desc) : '',
    author,
    artist,
    year: attrs.year ?? null,
    status: mapMangaDexStatus(attrs.status),
    rating: null,
    popularity: null,
    genres: genres.slice(0, 8),
    tags: tags.slice(0, 12),
    isNsfw,
    formatLabel,
  };
}

let cachedMdTagMap: Map<string, string> | null = null;
async function getMangaDexTagIdByName(name: string): Promise<string | null> {
  if (!cachedMdTagMap) {
    const resp = await fetchJson<{
      data?: Array<{ id: string; attributes?: { name?: Record<string, string> } }>;
    }>(`${MANGADEX_API}/manga/tag`);
    cachedMdTagMap = new Map();
    for (const t of resp?.data ?? []) {
      const en = t.attributes?.name?.en;
      if (en) cachedMdTagMap.set(en.toLowerCase(), t.id);
    }
  }
  return cachedMdTagMap.get(name.toLowerCase()) ?? null;
}

async function browseMangaDex(params: OnlineBrowseParams): Promise<OnlineBrowseResult> {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(30, Math.max(6, params.perPage ?? 20));
  const offset = (page - 1) * limit;

  const qs = new URLSearchParams();
  qs.set('limit', String(limit));
  qs.set('offset', String(offset));
  qs.append('includes[]', 'cover_art');
  qs.append('includes[]', 'author');
  qs.append('includes[]', 'artist');
  // Only restrict by English when explicitly requested; default shows readable catalog broadly
  if (params.language === 'en') {
    qs.append('availableTranslatedLanguage[]', 'en');
  } else if (params.language && params.language !== 'all' && params.language !== 'prefer_en') {
    qs.append('availableTranslatedLanguage[]', params.language);
  }

  const ratings = params.includeNsfw
    ? ['safe', 'suggestive', 'erotica', 'pornographic']
    : ['safe', 'suggestive'];
  for (const r of ratings) qs.append('contentRating[]', r);

  if (params.query?.trim()) {
    qs.set('title', params.query.trim());
    qs.set('order[relevance]', 'desc');
  } else {
    switch (params.sort) {
      case 'trending':
      case 'popular':
        qs.set('order[followedCount]', 'desc');
        break;
      case 'top_rated':
        qs.set('order[rating]', 'desc');
        break;
      case 'latest':
        qs.set('order[latestUploadedChapter]', 'desc');
        break;
    }
  }

  if (params.genre && params.genre !== 'all') {
    const tagId = await getMangaDexTagIdByName(params.genre);
    if (tagId) qs.append('includedTags[]', tagId);
  }

  const resp = await fetchJson<{ data?: MdManga[]; total?: number }>(
    `${MANGADEX_API}/manga?${qs.toString()}`
  );
  const list = resp?.data ?? [];
  const total = resp?.total ?? 0;
  return {
    items: list.map(mapMangaDexItem),
    page,
    hasNextPage: offset + list.length < total,
  };
}

async function matchMangaDexByTitle(
  titles: string[],
  includeNsfw: boolean
): Promise<string | null> {
  const cleaned = titles
    .flatMap((t) => [t.trim(), t.replace(/[:!?()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim()])
    .filter((t) => t.length >= 2);
  const unique = Array.from(new Set(cleaned)).slice(0, 6);
  const ratings = includeNsfw
    ? ['safe', 'suggestive', 'erotica', 'pornographic']
    : ['safe', 'suggestive'];

  const candidates = new Map<string, { id: string; score: number }>();

  for (const q of unique) {
    const qs = new URLSearchParams({ title: q, limit: '10' });
    for (const r of ratings) qs.append('contentRating[]', r);
    const resp = await fetchJson<{ data?: MdManga[] }>(`${MANGADEX_API}/manga?${qs.toString()}`);
    const list = resp?.data ?? [];
    for (const item of list) {
      const attrs = item.attributes;
      if (!attrs) continue;
      const candTitles = [
        ...Object.values(attrs.title ?? {}),
        ...(attrs.altTitles ?? []).flatMap((at) => Object.values(at)),
      ];
      const score = Math.max(0, ...candTitles.map((ct) => titleSimilarity(q, ct)));
      const prev = candidates.get(item.id);
      if (!prev || score > prev.score) {
        candidates.set(item.id, { id: item.id, score });
      }
    }
    const strong = Array.from(candidates.values()).find((c) => c.score >= 0.92);
    if (strong) break;
  }

  const ranked = Array.from(candidates.values())
    .filter((c) => c.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (ranked.length === 0) return null;

  // Prefer the matched MangaDex entry that actually has readable chapters (English preferred)
  for (const cand of ranked) {
    const check = await fetchJson<{ data?: Array<{ attributes?: { pages?: number; externalUrl?: string | null } }> }>(
      `${MANGADEX_API}/manga/${cand.id}/feed?limit=5&order[chapter]=asc&contentRating[]=safe&contentRating[]=suggestive${
        includeNsfw ? '&contentRating[]=erotica&contentRating[]=pornographic' : ''
      }`
    );
    const hasReadable = (check?.data ?? []).some(
      (c) => (c.attributes?.pages ?? 0) > 0 && !c.attributes?.externalUrl
    );
    if (hasReadable) return cand.id;
  }

  return ranked[0].id;
}

export async function fetchOnlineChapters(
  mangadexId: string,
  includeNsfw = false
): Promise<{ chapters: OnlineChapter[]; availableLanguages: string[] }> {
  const ratings = includeNsfw
    ? ['safe', 'suggestive', 'erotica', 'pornographic']
    : ['safe', 'suggestive'];
  const rawChapters: OnlineChapter[] = [];
  const limit = 100;
  let offset = 0;

  // Fetch up to 600 readable chapters across ALL languages so manga aren't stuck unreadable
  while (offset < 600) {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      'order[chapter]': 'asc',
    });
    qs.append('includes[]', 'scanlation_group');
    for (const r of ratings) qs.append('contentRating[]', r);

    const resp = await fetchJson<{
      data?: Array<{
        id: string;
        attributes?: {
          title?: string | null;
          chapter?: string | null;
          volume?: string | null;
          translatedLanguage?: string | null;
          pages?: number;
          externalUrl?: string | null;
          publishAt?: string | null;
        };
        relationships?: Array<{ type: string; attributes?: { name?: string } }>;
      }>;
      total?: number;
    }>(`${MANGADEX_API}/manga/${mangadexId}/feed?${qs.toString()}`);

    const batch = resp?.data ?? [];
    for (const c of batch) {
      const a = c.attributes;
      if (!a || !a.pages || a.pages <= 0 || a.externalUrl) continue;
      const group =
        c.relationships?.find((r) => r.type === 'scanlation_group')?.attributes?.name || '';
      rawChapters.push({
        id: c.id,
        mangaId: mangadexId,
        title: a.title?.trim() || '',
        chapter: a.chapter ?? null,
        volume: a.volume ?? null,
        language: (a.translatedLanguage || 'en').toLowerCase(),
        pages: a.pages,
        scanlationGroup: group,
        publishedAt: a.publishAt ?? null,
      });
    }
    const total = resp?.total ?? 0;
    offset += batch.length;
    if (batch.length < limit || offset >= total) break;
  }

  // Deduplicate duplicate scanlation uploads per (language, chapter number), keeping highest page count
  const dedupedMap = new Map<string, OnlineChapter>();
  for (const ch of rawChapters) {
    const key = `${ch.language}::${ch.chapter ?? ch.id}`;
    const existing = dedupedMap.get(key);
    if (!existing || ch.pages > existing.pages) {
      dedupedMap.set(key, ch);
    }
  }
  const chapters = Array.from(dedupedMap.values());

  // Sort numerically by chapter number (English first on ties)
  chapters.sort((a, b) => {
    const na = a.chapter != null ? parseFloat(a.chapter) : NaN;
    const nb = b.chapter != null ? parseFloat(b.chapter) : NaN;
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    if (a.language === 'en' && b.language !== 'en') return -1;
    if (b.language === 'en' && a.language !== 'en') return 1;
    return a.language.localeCompare(b.language);
  });

  const langSet = new Set(chapters.map((c) => c.language));
  const availableLanguages = Array.from(langSet).sort((a, b) => {
    if (a === 'en') return -1;
    if (b === 'en') return 1;
    return a.localeCompare(b);
  });

  return { chapters, availableLanguages };
}

export async function browseOnline(params: OnlineBrowseParams): Promise<OnlineBrowseResult> {
  if (params.source === 'mangadex') return browseMangaDex(params);
  return browseAniList(params);
}

export async function fetchOnlineMangaDetail(
  item: OnlineMangaItem,
  includeNsfw = false
): Promise<OnlineMangaDetail> {
  let resolvedItem = item;
  let recommendations: OnlineMangaItem[] = [];
  let mangadexId: string | null = item.mangadexId ?? null;

  if (item.source === 'anilist' && item.anilistId) {
    const alDetail = await fetchAniListDetail(item.anilistId, includeNsfw);
    if (alDetail) {
      resolvedItem = alDetail.item;
      recommendations = alDetail.recommendations;
    }
    if (!mangadexId) {
      mangadexId = await matchMangaDexByTitle(
        [resolvedItem.title, ...resolvedItem.altTitles],
        includeNsfw
      );
    }
  } else if (item.mangadexId) {
    const qs = new URLSearchParams();
    qs.append('includes[]', 'cover_art');
    qs.append('includes[]', 'author');
    qs.append('includes[]', 'artist');
    const mdResp = await fetchJson<{ data?: MdManga }>(
      `${MANGADEX_API}/manga/${item.mangadexId}?${qs.toString()}`
    );
    if (mdResp?.data) {
      resolvedItem = mapMangaDexItem(mdResp.data);
    }
    mangadexId = item.mangadexId;
  }

  const chData = mangadexId
    ? await fetchOnlineChapters(mangadexId, includeNsfw)
    : { chapters: [], availableLanguages: [] };
  return {
    item: resolvedItem,
    mangadexId,
    chapters: chData.chapters,
    availableLanguages: chData.availableLanguages,
    recommendations,
  };
}

export async function fetchOnlineChapterPages(
  chapterId: string,
  preferDataSaver = false
): Promise<Array<{ index: number; name: string; url: string; rawUrl: string }>> {
  const resp = await fetchJson<{
    baseUrl?: string;
    chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
  }>(`${MANGADEX_API}/at-home/server/${chapterId}`);
  const baseUrl = resp?.baseUrl;
  const hash = resp?.chapter?.hash;
  if (!baseUrl || !hash) return [];

  // Automatic fallback between high-res `data` and `dataSaver` if either is empty
  const primary = preferDataSaver ? resp?.chapter?.dataSaver : resp?.chapter?.data;
  const fallback = preferDataSaver ? resp?.chapter?.data : resp?.chapter?.dataSaver;
  const useSaver =
    Array.isArray(primary) && primary.length > 0 ? preferDataSaver : !preferDataSaver;
  const files = Array.isArray(primary) && primary.length > 0 ? primary : fallback;
  const modeDir = useSaver ? 'data-saver' : 'data';
  if (!Array.isArray(files) || files.length === 0) return [];

  return files.map((fileName, idx) => {
    const rawUrl = `${baseUrl}/${modeDir}/${hash}/${fileName}`;
    return {
      index: idx,
      name: fileName,
      rawUrl,
      url: proxyOnlineImageUrl(rawUrl) || rawUrl,
    };
  });
}

export async function openOnlineChapterReaderPayload(
  manga: OnlineMangaItem,
  chapter: OnlineChapter,
  chapters: OnlineChapter[]
): Promise<OnlineReaderPayload | null> {
  const pages = await fetchOnlineChapterPages(chapter.id, false);
  if (pages.length === 0) return null;
  return {
    manga,
    chapter,
    chapters,
    pages: pages.map((p) => ({ index: p.index, name: p.name, url: p.url })),
  };
}

// ==================== ZERO-DEPENDENCY STORED ZIP (CBZ) WRITER ====================

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store (no compression — images are already compressed)
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + size;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildComicInfoXml(manga: OnlineMangaItem, chapter: OnlineChapter): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  return `<?xml version="1.0"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Series>${esc(manga.title)}</Series>
  ${chapter.chapter ? `<Number>${esc(chapter.chapter)}</Number>` : ''}
  ${chapter.volume ? `<Volume>${esc(chapter.volume)}</Volume>` : ''}
  ${chapter.title ? `<Title>${esc(chapter.title)}</Title>` : ''}
  ${manga.synopsis ? `<Summary>${esc(manga.synopsis)}</Summary>` : ''}
  ${manga.author ? `<Writer>${esc(manga.author)}</Writer>` : ''}
  ${manga.artist ? `<Penciller>${esc(manga.artist)}</Penciller>` : ''}
  ${manga.year ? `<Year>${manga.year}</Year>` : ''}
  ${manga.genres.length ? `<Genre>${esc(manga.genres.join(', '))}</Genre>` : ''}
  ${manga.tags.length ? `<Tags>${esc(manga.tags.join(', '))}</Tags>` : ''}
  <LanguageISO>en</LanguageISO>
  <Manga>${manga.formatLabel === 'Manga' ? 'YesAndRightToLeft' : 'No'}</Manga>
</ComicInfo>`;
}

export function getOnlineChapterDownloadPath(
  downloadsRoot: string,
  mangaTitle: string,
  chapter: Pick<OnlineChapter, 'id' | 'chapter' | 'title'>
): { seriesDir: string; filePath: string } {
  const seriesDir = path.join(downloadsRoot, sanitizeFileName(mangaTitle));
  const chPart = chapter.chapter ? `Chapter ${chapter.chapter.padStart(3, '0')}` : 'Chapter';
  const titlePart = chapter.title
    ? ` - ${sanitizeFileName(chapter.title)}`
    : !chapter.chapter
      ? ` - ${chapter.id.slice(0, 8)}`
      : '';
  const filePath = path.join(seriesDir, `${sanitizeFileName(chPart + titlePart)}.cbz`);
  return { seriesDir, filePath };
}

export function getDownloadedOnlineChapterIds(
  downloadsRoot: string,
  mangaTitle: string,
  chapters: Array<Pick<OnlineChapter, 'id' | 'chapter' | 'title'>>
): string[] {
  const ids: string[] = [];
  for (const ch of chapters) {
    const { filePath } = getOnlineChapterDownloadPath(downloadsRoot, mangaTitle, ch);
    if (fs.existsSync(filePath)) ids.push(ch.id);
  }
  return ids;
}

export async function downloadOnlineChapterToCbz(
  downloadsRoot: string,
  manga: OnlineMangaItem,
  chapter: OnlineChapter,
  onProgress?: (current: number, total: number) => void
): Promise<{ filePath: string; seriesDir: string; pageCount: number }> {
  const pages = await fetchOnlineChapterPages(chapter.id, false);
  if (pages.length === 0) throw new Error('No readable pages found for this chapter.');

  const { seriesDir, filePath } = getOnlineChapterDownloadPath(downloadsRoot, manga.title, chapter);
  await fsp.mkdir(seriesDir, { recursive: true });

  const entries: Array<{ name: string; data: Buffer }> = [];
  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i + 1, pages.length);
    const p = pages[i];
    const resp = await fetch(p.rawUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20000),
    });
    if (!resp.ok) throw new Error(`Failed downloading page ${i + 1} (${resp.status})`);
    const ab = await resp.arrayBuffer();
    const ext = path.extname(p.name) || '.jpg';
    entries.push({
      name: `${String(i + 1).padStart(4, '0')}${ext}`,
      data: Buffer.from(ab),
    });
  }
  entries.push({
    name: 'ComicInfo.xml',
    data: Buffer.from(buildComicInfoXml(manga, chapter), 'utf8'),
  });

  const zipBuf = buildStoredZip(entries);
  const tmpPath = `${filePath}.tmp`;
  await fsp.writeFile(tmpPath, zipBuf);
  if (fs.existsSync(filePath)) await fsp.unlink(filePath);
  await fsp.rename(tmpPath, filePath);

  return { filePath, seriesDir, pageCount: pages.length };
}
