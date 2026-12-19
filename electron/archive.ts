import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import StreamZip from 'node-stream-zip';
import { createExtractorFromData } from 'node-unrar-js';
import { path7za } from '7zip-bin';
import { XMLParser } from 'fast-xml-parser';
import type { ChapterFormat, PublicationStatus } from './types';

export const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.bmp',
  '.jfif',
]);

export const ARCHIVE_EXTENSIONS = new Set(['.cbz', '.zip', '.cbr', '.rar', '.cb7', '.7z']);
export const PDF_EXTENSIONS = new Set(['.pdf']);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function isImageFile(filename: string): boolean {
  const base = path.basename(filename);
  if (base.startsWith('.') || base.startsWith('__MACOSX')) return false;
  if (filename.includes('__MACOSX/') || filename.includes('__MACOSX\\')) return false;
  return IMAGE_EXTENSIONS.has(path.extname(base).toLowerCase());
}

export function getFormatFromPath(targetPath: string, isDir: boolean): ChapterFormat | null {
  if (isDir) return 'folder';
  const ext = path.extname(targetPath).toLowerCase();
  if (ext === '.cbz' || ext === '.zip') return 'cbz';
  if (ext === '.cbr' || ext === '.rar') return 'cbr';
  if (ext === '.cb7' || ext === '.7z') return 'cb7';
  if (ext === '.pdf') return 'pdf';
  return null;
}

export function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
    case '.jfif':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.avif':
      return 'image/avif';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Resolve path to 7za.exe whether running in dev or inside packaged asarUnpack.
 */
export function resolve7zaPath(): string {
  if (path7za.includes('app.asar')) {
    return path7za.replace('app.asar', 'app.asar.unpacked');
  }
  return path7za;
}

/**
 * Resolve WASM binary paths inside dev or packaged asarUnpack.
 */
export function resolveUnrarWasmPath(): string | undefined {
  try {
    let dir = path.dirname(require.resolve('node-unrar-js'));
    if (dir.includes('app.asar')) {
      dir = dir.replace('app.asar', 'app.asar.unpacked');
    }
    const candidate = path.join(dir, 'js', 'unrar.wasm');
    if (fs.existsSync(candidate)) return candidate;
    const alt = path.join(dir, 'unrar.wasm');
    if (fs.existsSync(alt)) return alt;
  } catch {
    // ignore
  }
  return undefined;
}

let cachedUnrarWasm: Uint8Array | null | undefined;
function getUnrarWasm(): Uint8Array | undefined {
  if (cachedUnrarWasm !== undefined) {
    return cachedUnrarWasm ?? undefined;
  }
  const p = resolveUnrarWasmPath();
  if (p && fs.existsSync(p)) {
    cachedUnrarWasm = new Uint8Array(fs.readFileSync(p));
    return cachedUnrarWasm;
  }
  cachedUnrarWasm = null;
  return undefined;
}

export interface ComicInfo {
  title?: string;
  series?: string;
  number?: string;
  volume?: string;
  summary?: string;
  writer?: string;
  penciller?: string;
  inker?: string;
  publisher?: string;
  year?: number;
  genre?: string[];
  tags?: string[];
  ageRating?: string;
  web?: string;
  manga?: boolean;
  pageCount?: number;
  status?: PublicationStatus;
}

export function parseComicInfoXml(xml: string): ComicInfo | null {
  try {
    const parser = new XMLParser({
      ignoreAttributes: true,
      trimValues: true,
      parseTagValue: false,
    });
    const parsed = parser.parse(xml);
    const info = parsed?.ComicInfo;
    if (!info || typeof info !== 'object') return null;

    const splitList = (val?: string): string[] => {
      if (!val || typeof val !== 'string') return [];
      return val
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
    };

    const yearNum = info.Year ? parseInt(String(info.Year), 10) : NaN;
    const pageCountNum = info.PageCount ? parseInt(String(info.PageCount), 10) : NaN;
    const mangaVal = String(info.Manga ?? '').toLowerCase();

    return {
      title: info.Title ? String(info.Title) : undefined,
      series: info.Series ? String(info.Series) : undefined,
      number: info.Number ? String(info.Number) : undefined,
      volume: info.Volume ? String(info.Volume) : undefined,
      summary: info.Summary ? String(info.Summary) : undefined,
      writer: info.Writer ? String(info.Writer) : undefined,
      penciller: info.Penciller ? String(info.Penciller) : undefined,
      inker: info.Inker ? String(info.Inker) : undefined,
      publisher: info.Publisher ? String(info.Publisher) : undefined,
      year: Number.isFinite(yearNum) ? yearNum : undefined,
      genre: splitList(info.Genre),
      tags: splitList(info.Tags),
      ageRating: info.AgeRating ? String(info.AgeRating) : undefined,
      web: info.Web ? String(info.Web) : undefined,
      manga: mangaVal.includes('yes') || mangaVal === 'righttoleft' ? true : undefined,
      pageCount: Number.isFinite(pageCountNum) ? pageCountNum : undefined,
    };
  } catch {
    return null;
  }
}

function run7z(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const exe = resolve7zaPath();
    const proc = spawn(exe, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        const msg = Buffer.concat(errChunks).toString('utf8').trim() || `7za exited with code ${code}`;
        reject(new Error(msg));
      }
    });
  });
}

function parse7zListOutput(output: string): string[] {
  const names: string[] = [];
  const blocks = output.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    let pathVal: string | null = null;
    let isFolder = false;
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('Path = ')) {
        pathVal = line.slice(7).trim();
      } else if (line.startsWith('Folder = +')) {
        isFolder = true;
      } else if (line.startsWith('Attributes = ') && line.includes('D')) {
        isFolder = true;
      }
    }
    if (pathVal && !isFolder && !pathVal.endsWith('.7z') && !pathVal.endsWith('.cb7') && !pathVal.endsWith('.cbr') && !pathVal.endsWith('.rar')) {
      names.push(pathVal);
    }
  }
  // Skip the first entry if 7z included archive header "Path = <archivePath>"
  return names;
}

// LRU-ish page list cache so opening/browsing archives is snappy
interface CachedArchiveInfo {
  mtimeMs: number;
  pages: string[];
  comicInfoPath?: string;
}

const pageListCache = new Map<string, CachedArchiveInfo>();

// Small open zip handle cache for instant page streaming
interface OpenZipEntry {
  zip: InstanceType<typeof StreamZip.async>;
  mtimeMs: number;
  lastUsed: number;
}
const openZips = new Map<string, OpenZipEntry>();
const MAX_OPEN_ZIPS = 6;

async function getZipHandle(filePath: string): Promise<InstanceType<typeof StreamZip.async>> {
  const stat = await fsp.stat(filePath);
  const existing = openZips.get(filePath);
  if (existing && existing.mtimeMs === stat.mtimeMs) {
    existing.lastUsed = Date.now();
    return existing.zip;
  }
  if (existing) {
    try { await existing.zip.close(); } catch { /* ignore */ }
    openZips.delete(filePath);
  }
  // Evict least recently used
  if (openZips.size >= MAX_OPEN_ZIPS) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [k, v] of openZips.entries()) {
      if (v.lastUsed < oldestTime) {
        oldestTime = v.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const old = openZips.get(oldestKey);
      openZips.delete(oldestKey);
      try { await old?.zip.close(); } catch { /* ignore */ }
    }
  }
  const zip = new StreamZip.async({ file: filePath, storeEntries: true });
  openZips.set(filePath, { zip, mtimeMs: stat.mtimeMs, lastUsed: Date.now() });
  return zip;
}

export async function closeAllArchives(): Promise<void> {
  const closers: Promise<void>[] = [];
  for (const entry of openZips.values()) {
    closers.push(entry.zip.close().catch(() => {}));
  }
  openZips.clear();
  await Promise.all(closers);
}

// In-memory decoded RAR cache (for the currently read CBR chapter, max 1-2 files)
const cbrMemoryCache = new Map<string, { mtimeMs: number; files: Map<string, Buffer> }>();

async function readRarWithWasm(filePath: string): Promise<Map<string, Buffer> | null> {
  try {
    const stat = await fsp.stat(filePath);
    if (stat.size > 350 * 1024 * 1024) return null; // avoid huge RAM spikes, fall back to 7z
    const data = await fsp.readFile(filePath);
    const wasmBinary = getUnrarWasm();
    const extractor = await createExtractorFromData({
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      wasmBinary,
    });
    const extracted = extractor.extract();
    const map = new Map<string, Buffer>();
    for (const file of extracted.files) {
      if (!file.fileHeader.flags.directory && file.extraction) {
        const name = file.fileHeader.name;
        if (isImageFile(name) || path.basename(name).toLowerCase() === 'comicinfo.xml') {
          map.set(name, Buffer.from(file.extraction));
        }
      }
    }
    return map;
  } catch {
    return null;
  }
}

export async function listChapterPages(targetPath: string, format: ChapterFormat): Promise<string[]> {
  if (format === 'pdf') return [];

  const stat = await fsp.stat(targetPath);
  const cached = pageListCache.get(targetPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.pages;
  }

  let pages: string[] = [];
  let comicInfoPath: string | undefined;

  if (format === 'folder') {
    const entries = await fsp.readdir(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) {
        if (isImageFile(entry.name)) {
          pages.push(entry.name);
        } else if (entry.name.toLowerCase() === 'comicinfo.xml') {
          comicInfoPath = entry.name;
        }
      }
    }
    pages.sort(naturalCompare);
  } else if (format === 'cbz') {
    const zip = await getZipHandle(targetPath);
    const entries = await zip.entries();
    for (const [name, entry] of Object.entries(entries)) {
      if (entry.isDirectory) continue;
      if (isImageFile(name)) {
        pages.push(name);
      } else if (path.basename(name).toLowerCase() === 'comicinfo.xml') {
        comicInfoPath = name;
      }
    }
    pages.sort(naturalCompare);
  } else if (format === 'cbr') {
    let usedWasm = false;
    try {
      const data = await fsp.readFile(targetPath);
      const wasmBinary = getUnrarWasm();
      const extractor = await createExtractorFromData({
        data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        wasmBinary,
      });
      const list = extractor.getFileList();
      for (const fh of list.fileHeaders) {
        if (fh.flags.directory) continue;
        if (isImageFile(fh.name)) {
          pages.push(fh.name);
        } else if (path.basename(fh.name).toLowerCase() === 'comicinfo.xml') {
          comicInfoPath = fh.name;
        }
      }
      pages.sort(naturalCompare);
      usedWasm = pages.length > 0;
    } catch {
      usedWasm = false;
    }
    if (!usedWasm) {
      // Fallback to 7za
      try {
        const out = await run7z(['l', '-slt', targetPath]);
        const all = parse7zListOutput(out.toString('utf8'));
        for (const name of all) {
          if (name === targetPath) continue;
          if (isImageFile(name)) pages.push(name);
          else if (path.basename(name).toLowerCase() === 'comicinfo.xml') comicInfoPath = name;
        }
        pages.sort(naturalCompare);
      } catch {
        pages = [];
      }
    }
  } else if (format === 'cb7') {
    const out = await run7z(['l', '-slt', targetPath]);
    const all = parse7zListOutput(out.toString('utf8'));
    for (const name of all) {
      if (name === targetPath) continue;
      if (isImageFile(name)) pages.push(name);
      else if (path.basename(name).toLowerCase() === 'comicinfo.xml') comicInfoPath = name;
    }
    pages.sort(naturalCompare);
  }

  pageListCache.set(targetPath, { mtimeMs: stat.mtimeMs, pages, comicInfoPath });
  return pages;
}

export async function readChapterPage(
  targetPath: string,
  format: ChapterFormat,
  pageName: string
): Promise<{ data: Buffer; mimeType: string } | null> {
  if (format === 'pdf') return null;
  const mimeType = getMimeType(pageName);

  if (format === 'folder') {
    const base = path.resolve(targetPath);
    const resolved = path.resolve(base, pageName);
    // Prevent path traversal outside targetPath
    if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
    const data = await fsp.readFile(resolved);
    return { data, mimeType };
  }

  if (format === 'cbz') {
    const zip = await getZipHandle(targetPath);
    const data = await zip.entryData(pageName);
    return { data, mimeType };
  }

  if (format === 'cbr') {
    const stat = await fsp.stat(targetPath);
    let cached = cbrMemoryCache.get(targetPath);
    if (!cached || cached.mtimeMs !== stat.mtimeMs) {
      const files = await readRarWithWasm(targetPath);
      if (files) {
        if (cbrMemoryCache.size >= 2) {
          const firstKey = cbrMemoryCache.keys().next().value;
          if (firstKey) cbrMemoryCache.delete(firstKey);
        }
        cached = { mtimeMs: stat.mtimeMs, files };
        cbrMemoryCache.set(targetPath, cached);
      }
    }
    if (cached) {
      const hit = cached.files.get(pageName);
      if (hit) return { data: hit, mimeType };
    }
    // Fallback to 7za
    const data = await run7z(['e', '-so', targetPath, pageName]);
    return { data, mimeType };
  }

  if (format === 'cb7') {
    const data = await run7z(['e', '-so', targetPath, pageName]);
    return { data, mimeType };
  }

  return null;
}

export async function readChapterComicInfo(
  targetPath: string,
  format: ChapterFormat
): Promise<ComicInfo | null> {
  try {
    await listChapterPages(targetPath, format);
    const info = pageListCache.get(targetPath);
    const xmlName = info?.comicInfoPath;
    if (!xmlName) return null;

    if (format === 'folder') {
      const raw = await fsp.readFile(path.join(targetPath, xmlName), 'utf8');
      return parseComicInfoXml(raw);
    }
    if (format === 'cbz') {
      const zip = await getZipHandle(targetPath);
      const buf = await zip.entryData(xmlName);
      return parseComicInfoXml(buf.toString('utf8'));
    }
    if (format === 'cbr') {
      const files = await readRarWithWasm(targetPath);
      const buf = files?.get(xmlName);
      if (buf) return parseComicInfoXml(buf.toString('utf8'));
      const out = await run7z(['e', '-so', targetPath, xmlName]);
      return parseComicInfoXml(out.toString('utf8'));
    }
    if (format === 'cb7') {
      const out = await run7z(['e', '-so', targetPath, xmlName]);
      return parseComicInfoXml(out.toString('utf8'));
    }
  } catch {
    return null;
  }
  return null;
}

export interface VirtualChapterSlice {
  subKey: string;
  title: string;
  number: number | null;
  volume: number | null;
  pageStart: number;
  pageEnd: number;
  pageCount: number;
}

function parseSliceVolAndCh(raw: string): { number: number | null; volume: number | null } {
  const clean = raw.replace(/\.(jpg|jpeg|png|webp|avif|gif|bmp|jfif)$/i, '').replace(/_/g, ' ');
  const volMatch = clean.match(/(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)/i);
  const chMatch = clean.match(/(?:ch(?:apter)?\.?\s*|ep(?:isode)?\.?\s*|c|#)(\d+(?:\.\d+)?)/i);
  const volume = volMatch ? parseFloat(volMatch[1]) : null;
  let number = chMatch ? parseFloat(chMatch[1]) : null;
  if (number === null) {
    const stripped = volMatch ? clean.replace(volMatch[0], ' ') : clean;
    const nums = stripped.match(/(\d+(?:\.\d+)?)/g);
    if (nums && nums.length > 0) number = parseFloat(nums[nums.length - 1]);
  }
  return {
    number: Number.isFinite(number as number) ? number : null,
    volume: Number.isFinite(volume as number) ? volume : null,
  };
}

function normalizeChapterLabel(raw: string): string {
  const cleaned = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const parsed = parseSliceVolAndCh(cleaned);
  // Expand shorthand like "ch02" / "c03" into clean "Chapter 2" / "Vol 1 · Chapter 2"
  if (/^(?:v(?:ol(?:ume)?)?\.?\s*\d+(?:\.\d+)?[\s\-._]*)?(?:ch(?:apter)?|ep(?:isode)?|c)\.?\s*\d+(?:\.\d+)?$/i.test(cleaned)) {
    const chLabel = parsed.number != null ? `Chapter ${parsed.number}` : cleaned;
    return parsed.volume != null ? `Vol ${parsed.volume} · ${chLabel}` : chLabel;
  }
  return cleaned;
}

function extractFilenameChapterKey(pagePath: string): { key: string; title: string; number: number | null; volume: number | null } | null {
  const base = pagePath.split(/[\\/]+/).pop() ?? pagePath;
  const stem = base.replace(/\.[^.]+$/, '');
  // Match explicit chapter tokens like: ch01_001, ch. 2 - 03, chapter_03_p01, v01c02_004, ep02-01
  const vCh = stem.match(/\b(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)[\s\-._]*(?:ch(?:apter)?\.?\s*|c)(\d+(?:\.\d+)?)(?=[\s\-._p]|$)/i);
  if (vCh) {
    const vol = parseFloat(vCh[1]);
    const ch = parseFloat(vCh[2]);
    return {
      key: `v${vol}c${ch}`,
      title: `Vol ${vol} · Chapter ${ch}`,
      volume: Number.isFinite(vol) ? vol : null,
      number: Number.isFinite(ch) ? ch : null,
    };
  }
  const chOnly = stem.match(/\b(chapter|chap|ch|episode|ep)\.?\s*(\d+(?:\.\d+)?)(?=[\s\-._p]|$)/i);
  if (chOnly) {
    const ch = parseFloat(chOnly[2]);
    const word = /^ep/i.test(chOnly[1]) ? 'Episode' : 'Chapter';
    return {
      key: `${word.toLowerCase()}-${ch}`,
      title: `${word} ${ch}`,
      volume: null,
      number: Number.isFinite(ch) ? ch : null,
    };
  }
  return null;
}

/**
 * Detects whether a single archive's sorted page list actually bundles multiple chapters
 * (either via subfolders like "Chapter 01/001.jpg", "Ch 02/001.jpg", or filename prefixes
 * like "ch01_001.jpg", "ch02_001.jpg"). Returns null if the archive looks like one chapter.
 */
export function detectChaptersInPageList(pages: string[]): VirtualChapterSlice[] | null {
  if (pages.length < 4) return null;

  // Strategy A: Subfolder grouping inside the archive
  const normDirs = pages.map((p) => {
    const parts = p.split(/[\\/]+/).filter(Boolean);
    return parts.length > 1 ? parts.slice(0, -1) : [];
  });
  const dirSet = new Set(normDirs.map((d) => d.join('/')));

  if (dirSet.size >= 2) {
    // Strip common leading wrapper folder(s), e.g., "MyManga/Ch 1/01.jpg" -> "Ch 1"
    let commonLen = 0;
    const nonEmpty = normDirs.filter((d) => d.length > 0);
    if (nonEmpty.length === pages.length) {
      const first = nonEmpty[0];
      while (commonLen < first.length) {
        const token = first[commonLen];
        if (nonEmpty.every((d) => d.length > commonLen && d[commonLen] === token)) {
          commonLen += 1;
        } else {
          break;
        }
      }
    }

    const groups: Array<{ key: string; start: number; end: number }> = [];
    for (let i = 0; i < pages.length; i++) {
      const relParts = normDirs[i].slice(commonLen);
      const key = relParts.join('/');
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.end = i + 1;
      } else {
        groups.push({ key, start: i, end: i + 1 });
      }
    }

    // Ignore tiny single-page folders (e.g., cover/credits) when checking if real chapters exist
    const substantive = groups.filter((g) => g.end - g.start >= 2);
    // Ensure folders aren't repeating out of order (which would mean unrelated mixed dirs)
    const uniqueKeys = new Set(groups.map((g) => g.key));
    if (substantive.length >= 2 && uniqueKeys.size === groups.length) {
      // Absorb single-page leading cover/credits into adjacent slice only if needed,
      // otherwise show any 2+ page groups cleanly as separate chapters.
      const slices: VirtualChapterSlice[] = [];
      for (const g of groups) {
        if (g.end - g.start < 2) continue;
        const label = g.key ? normalizeChapterLabel(g.key.replace(/\//g, ' · ')) : 'Prologue / Cover';
        const parsed = parseSliceVolAndCh(g.key || label);
        slices.push({
          subKey: `dir:${g.key || 'root'}`,
          title: label,
          number: parsed.number,
          volume: parsed.volume,
          pageStart: g.start,
          pageEnd: g.end,
          pageCount: g.end - g.start,
        });
      }
      if (slices.length >= 2) return slices;
    }
  }

  // Strategy B: Filename chapter prefixes inside a flat archive (e.g., ch01_001.jpg, ch02_001.jpg)
  const extracted = pages.map((p) => extractFilenameChapterKey(p));
  const matchedCount = extracted.filter(Boolean).length;
  if (matchedCount >= Math.max(4, Math.floor(pages.length * 0.7))) {
    const groups: Array<{
      key: string;
      title: string;
      number: number | null;
      volume: number | null;
      start: number;
      end: number;
    }> = [];

    for (let i = 0; i < pages.length; i++) {
      const info = extracted[i];
      if (!info) continue;
      const last = groups[groups.length - 1];
      if (last && last.key === info.key) {
        last.end = i + 1;
      } else {
        groups.push({
          key: info.key,
          title: info.title,
          number: info.number,
          volume: info.volume,
          start: i,
          end: i + 1,
        });
      }
    }

    const uniqueKeys = new Set(groups.map((g) => g.key));
    const substantive = groups.filter((g) => g.end - g.start >= 2);
    if (substantive.length >= 2 && uniqueKeys.size === groups.length) {
      return substantive.map((g) => ({
        subKey: `fn:${g.key}`,
        title: g.title,
        number: g.number,
        volume: g.volume,
        pageStart: g.start,
        pageEnd: g.end,
        pageCount: g.end - g.start,
      }));
    }
  }

  // Strategy C: Batch-numbered group prefix pattern, e.g.:
  //   "001 (1).webp", "001 (2).webp", ..., "002 (1).webp", ..., "017 (27).jpg"
  //   "01 (1).jpg", "01 (2).jpg", ..., "04 (71).webp"
  // Single-group archives like "704732  (1).webp .. 704732  (198).webp" won't split.
  const parenGroupMatches = pages.map((p) => {
    const base = p.split(/[\\/]+/).pop() ?? p;
    const stem = base.replace(/\.[^.]+$/, '');
    const m = stem.match(/^(\d{1,4}(?:\.\d+)?)\s*\((\d+)\)$/);
    if (!m) return null;
    return {
      groupNum: parseFloat(m[1]),
      pageNum: parseInt(m[2], 10),
    };
  });
  const parenMatched = parenGroupMatches.filter(Boolean).length;
  if (parenMatched >= Math.max(4, Math.floor(pages.length * 0.8))) {
    const groups: Array<{ groupNum: number; start: number; end: number }> = [];
    for (let i = 0; i < pages.length; i++) {
      const m = parenGroupMatches[i];
      if (!m) continue;
      const last = groups[groups.length - 1];
      if (last && last.groupNum === m.groupNum) {
        last.end = i + 1;
      } else {
        groups.push({ groupNum: m.groupNum, start: i, end: i + 1 });
      }
    }
    const uniqueGroups = new Set(groups.map((g) => g.groupNum));
    const substantive = groups.filter((g) => g.end - g.start >= 2);
    if (substantive.length >= 2 && uniqueGroups.size === groups.length) {
      return substantive.map((g) => ({
        subKey: `num:${g.groupNum}`,
        title: `Chapter ${g.groupNum}`,
        number: g.groupNum,
        volume: null,
        pageStart: g.start,
        pageEnd: g.end,
        pageCount: g.end - g.start,
      }));
    }
  }

  return null;
}

export function clearArchiveCaches(): void {
  pageListCache.clear();
  cbrMemoryCache.clear();
}
