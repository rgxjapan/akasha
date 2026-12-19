import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ARCHIVE_EXTENSIONS,
  PDF_EXTENSIONS,
  clearArchiveCaches,
  detectChaptersInPageList,
  getFormatFromPath,
  isImageFile,
  listChapterPages,
  naturalCompare,
  parseComicInfoXml,
  readChapterComicInfo,
  readChapterPage,
  type ComicInfo,
} from './archive';
import type { CacheManager } from './cache';
import type { TankoDatabase } from './db';
import { detectNsfw } from './nsfw';
import type { ChapterFormat, LibraryFolder, ScanProgress } from './types';

function cleanTitle(rawName: string): string {
  const withoutExt = rawName.replace(/\.(cbz|zip|cbr|rar|cb7|7z|pdf)$/i, '');
  return withoutExt
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseChapterNumber(name: string): { number: number | null; volume: number | null } {
  const clean = name.replace(/\.(cbz|zip|cbr|rar|cb7|7z|pdf)$/i, '');
  const volMatch = clean.match(/(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)/i);
  const chMatch = clean.match(/(?:ch(?:apter)?\.?\s*|c|#)(\d+(?:\.\d+)?)/i);

  let volume = volMatch ? parseFloat(volMatch[1]) : null;
  let number = chMatch ? parseFloat(chMatch[1]) : null;

  if (number === null) {
    // Strip volume token and look for trailing/standalone number
    const stripped = volMatch ? clean.replace(volMatch[0], ' ') : clean;
    const nums = stripped.match(/(\d+(?:\.\d+)?)/g);
    if (nums && nums.length > 0) {
      number = parseFloat(nums[nums.length - 1]);
    }
  }
  return {
    number: Number.isFinite(number as number) ? number : null,
    volume: Number.isFinite(volume as number) ? volume : null,
  };
}

function isArchiveOrPdf(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return ARCHIVE_EXTENSIONS.has(ext) || PDF_EXTENSIONS.has(ext);
}

const COVER_FILENAMES = new Set([
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp',
  'folder.jpg',
  'folder.jpeg',
  'folder.png',
  'poster.jpg',
  'poster.png',
]);

interface DiscoveredChapter {
  path: string;
  title: string;
  format: ChapterFormat;
  fileSize: number;
  volumeHint: number | null;
}

interface DiscoveredSeries {
  path: string;
  title: string;
  coverFile?: string;
  comicInfoFile?: string;
  chapters: DiscoveredChapter[];
}

async function getDirSize(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile()) {
        const st = await fsp.stat(path.join(dirPath, e.name));
        total += st.size;
      }
    }
  } catch {
    // ignore
  }
  return total;
}

async function collectChaptersInSeriesDir(
  seriesDir: string,
  depth = 0,
  volumeHint: number | null = null
): Promise<{ chapters: DiscoveredChapter[]; coverFile?: string; comicInfoFile?: string }> {
  const entries = await fsp.readdir(seriesDir, { withFileTypes: true });
  const chapters: DiscoveredChapter[] = [];
  let coverFile: string | undefined;
  let comicInfoFile: string | undefined;
  let directImages = 0;

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(seriesDir, entry.name);
    if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (depth === 0 && COVER_FILENAMES.has(lower)) {
        coverFile = fullPath;
      } else if (depth === 0 && lower === 'comicinfo.xml') {
        comicInfoFile = fullPath;
      } else if (isImageFile(entry.name)) {
        directImages += 1;
      } else if (isArchiveOrPdf(entry.name)) {
        const format = getFormatFromPath(fullPath, false);
        if (format) {
          const st = await fsp.stat(fullPath);
          const parsed = parseChapterNumber(entry.name);
          chapters.push({
            path: fullPath,
            title: cleanTitle(entry.name),
            format,
            fileSize: st.size,
            volumeHint: parsed.volume ?? volumeHint,
          });
        }
      }
    } else if (entry.isDirectory() && depth < 2) {
      const subEntries = await fsp.readdir(fullPath, { withFileTypes: true }).catch(() => []);
      const hasDirectImages = subEntries.some((se) => se.isFile() && isImageFile(se.name));
      const hasNestedMedia = subEntries.some(
        (se) =>
          (se.isFile() && isArchiveOrPdf(se.name)) ||
          (se.isDirectory() && !se.name.startsWith('.'))
      );

      if (hasDirectImages) {
        const size = await getDirSize(fullPath);
        const parsed = parseChapterNumber(entry.name);
        chapters.push({
          path: fullPath,
          title: cleanTitle(entry.name),
          format: 'folder',
          fileSize: size,
          volumeHint: parsed.volume ?? volumeHint,
        });
      } else if (hasNestedMedia) {
        // Likely a Volume folder (e.g., Volume 01/Ch 01.cbz)
        const parsedVol = parseChapterNumber(entry.name);
        const nested = await collectChaptersInSeriesDir(
          fullPath,
          depth + 1,
          parsedVol.volume ?? parsedVol.number ?? volumeHint
        );
        chapters.push(...nested.chapters);
      }
    }
  }

  // If the series folder itself contains images directly (and no child chapters), treat it as a single-chapter series
  if (chapters.length === 0 && directImages > 0) {
    const size = await getDirSize(seriesDir);
    chapters.push({
      path: seriesDir,
      title: 'Chapter 1',
      format: 'folder',
      fileSize: size,
      volumeHint: null,
    });
  }

  chapters.sort((a, b) => naturalCompare(a.path, b.path));
  return { chapters, coverFile, comicInfoFile };
}

export async function discoverLibrary(libraryPath: string): Promise<DiscoveredSeries[]> {
  const discovered: DiscoveredSeries[] = [];
  if (!fs.existsSync(libraryPath)) return discovered;

  const entries = await fsp.readdir(libraryPath, { withFileTypes: true });
  entries.sort((a, b) => naturalCompare(a.name, b.name));

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(libraryPath, entry.name);

    if (entry.isDirectory()) {
      const result = await collectChaptersInSeriesDir(fullPath);
      if (result.chapters.length > 0) {
        discovered.push({
          path: fullPath,
          title: cleanTitle(entry.name),
          coverFile: result.coverFile,
          comicInfoFile: result.comicInfoFile,
          chapters: result.chapters,
        });
      }
    } else if (entry.isFile() && isArchiveOrPdf(entry.name)) {
      const format = getFormatFromPath(fullPath, false);
      if (format) {
        const st = await fsp.stat(fullPath);
        discovered.push({
          path: fullPath,
          title: cleanTitle(entry.name),
          chapters: [
            {
              path: fullPath,
              title: cleanTitle(entry.name),
              format,
              fileSize: st.size,
              volumeHint: null,
            },
          ],
        });
      }
    }
  }

  return discovered;
}

export class LibraryScanner {
  private scanning = false;

  constructor(
    private readonly db: TankoDatabase,
    private readonly cache: CacheManager,
    private readonly onProgress?: (progress: ScanProgress) => void
  ) {}

  public isScanning(): boolean {
    return this.scanning;
  }

  public async scanLibrary(library: LibraryFolder, forceCovers = false, emitDone = true): Promise<void> {
    if (!fs.existsSync(library.path)) {
      this.onProgress?.({
        phase: 'error',
        libraryId: library.id,
        libraryName: library.name,
        current: 0,
        total: 0,
        error: `Folder not found: ${library.path}`,
      });
      return;
    }

    const ownsScanFlag = !this.scanning;
    if (ownsScanFlag) this.scanning = true;

    try {
      this.onProgress?.({
        phase: 'starting',
        libraryId: library.id,
        libraryName: library.name,
        current: 0,
        total: 0,
      });

    const discovered = await discoverLibrary(library.path);
    const seenSeriesPaths = new Set<string>();
    let idx = 0;

    for (const ds of discovered) {
      idx += 1;
      seenSeriesPaths.add(ds.path);
      this.onProgress?.({
        phase: 'scanning',
        libraryId: library.id,
        libraryName: library.name,
        current: idx,
        total: discovered.length,
        item: ds.title,
      });

      // Read optional ComicInfo.xml at series root or first chapter
      let comicInfo: ComicInfo | null = null;
      if (ds.comicInfoFile) {
        try {
          const xml = await fsp.readFile(ds.comicInfoFile, 'utf8');
          comicInfo = parseComicInfoXml(xml);
        } catch {
          comicInfo = null;
        }
      }
      if (!comicInfo && ds.chapters.length > 0 && ds.chapters[0].format !== 'pdf') {
        comicInfo = await readChapterComicInfo(ds.chapters[0].path, ds.chapters[0].format);
      }

      const autoDetectNsfw = this.db.getSettings().autoDetectNsfw;
      const nsfwDetection = autoDetectNsfw
        ? detectNsfw({
            title: comicInfo?.series || ds.title,
            seriesPath: ds.path,
            libraryName: library.name,
            libraryPath: library.path,
            chapterTitles: ds.chapters.map((c) => c.title),
            chapterPaths: ds.chapters.map((c) => c.path),
            genres: comicInfo?.genre,
            tags: comicInfo?.tags,
            publisher: comicInfo?.publisher,
            ageRating: comicInfo?.ageRating,
            web: comicInfo?.web,
            synopsis: comicInfo?.summary,
          })
        : { isNsfw: false };

      const seriesId = this.db.upsertSeries({
        libraryId: library.id,
        path: ds.path,
        title: comicInfo?.series || ds.title,
        author: comicInfo?.writer,
        artist: comicInfo?.penciller || comicInfo?.inker,
        publisher: comicInfo?.publisher,
        year: comicInfo?.year ?? null,
        synopsis: comicInfo?.summary,
        genres: comicInfo?.genre,
        tags: comicInfo?.tags,
        isNsfw: nsfwDetection.isNsfw,
        readingDirection: comicInfo?.manga ? 'rtl' : null,
      });

      const seenChapterKeys = new Set<string>();
      const seenArchivePaths = new Set<string>();
      let firstChapterCoverPath: string | null = null;
      let sortIdx = 0;

      for (let i = 0; i < ds.chapters.length; i++) {
        const ch = ds.chapters[i];
        seenArchivePaths.add(ch.path);
        const parsedNum = parseChapterNumber(ch.title);

        let pages: string[] = [];
        if (ch.format !== 'pdf') {
          try {
            pages = await listChapterPages(ch.path, ch.format);
          } catch {
            pages = [];
          }
        }

        // Check if a single archive bundles multiple chapters (e.g., Ch 1, Ch 2, Ch 3)
        const archiveSlices =
          ch.format !== 'pdf' && ch.format !== 'folder' && pages.length >= 4
            ? detectChaptersInPageList(pages)
            : null;

        let primaryChapterId: number | null = null;
        if (archiveSlices && archiveSlices.length >= 2) {
          for (const sl of archiveSlices) {
            const approxSize = Math.round((ch.fileSize * sl.pageCount) / Math.max(1, pages.length));
            const cid = this.db.upsertChapter({
              seriesId,
              title: sl.title,
              number: sl.number,
              volume: sl.volume ?? ch.volumeHint,
              path: ch.path,
              subKey: sl.subKey,
              pageStart: sl.pageStart,
              pageEnd: sl.pageEnd,
              format: ch.format,
              pageCount: sl.pageCount,
              fileSize: approxSize,
              sortOrder: sortIdx++,
            });
            seenChapterKeys.add(`${ch.path}::${sl.subKey}`);
            if (primaryChapterId === null) primaryChapterId = cid;
          }
        } else {
          // Preserve virtual chapters already split by PDF outline, visual detector, or compound API codes
          const existingForPath = this.db
            .getChapterPathsForSeries(seriesId)
            .filter(
              (r) =>
                r.path === ch.path &&
                (r.subKey.startsWith('pdf:') || r.subKey.startsWith('vis:') || r.subKey.startsWith('api:'))
            );

          if (existingForPath.length >= 2) {
            for (const row of existingForPath) {
              seenChapterKeys.add(`${row.path}::${row.subKey}`);
            }
          } else {
            primaryChapterId = this.db.upsertChapter({
              seriesId,
              title: ch.title,
              number: parsedNum.number,
              volume: parsedNum.volume ?? ch.volumeHint,
              path: ch.path,
              subKey: '',
              pageStart: null,
              pageEnd: null,
              format: ch.format,
              pageCount: pages.length,
              fileSize: ch.fileSize,
              sortOrder: sortIdx++,
            });
            seenChapterKeys.add(`${ch.path}::`);
          }
        }

        // Generate cover for first chapter/archive if needed
        if (i === 0 && ch.format !== 'pdf' && pages.length > 0 && primaryChapterId !== null) {
          const existingSeries = this.db.getSeriesById(seriesId);
          const needsCover =
            forceCovers ||
            !existingSeries?.coverPath ||
            !fs.existsSync(existingSeries.coverPath);

          if (needsCover) {
            const coverKey = `chapter:${ch.path}`;
            const targetFile = this.cache.getCoverFilePath(coverKey);
            if (forceCovers || !fs.existsSync(targetFile)) {
              try {
                const pageBuf = await readChapterPage(ch.path, ch.format, pages[0]);
                if (pageBuf) {
                  firstChapterCoverPath = await this.cache.saveCoverFromBuffer(coverKey, pageBuf.data);
                  this.db.updateChapterCover(primaryChapterId, firstChapterCoverPath);
                }
              } catch {
                // ignore cover extraction failure
              }
            } else {
              firstChapterCoverPath = targetFile;
              this.db.updateChapterCover(primaryChapterId, firstChapterCoverPath);
            }
          }
        }
      }

      // Remove chapters that no longer exist on disk (or unsplit placeholders replaced by virtual chapters)
      const existingChapters = this.db.getChapterPathsForSeries(seriesId);
      for (const ec of existingChapters) {
        const key = `${ec.path}::${ec.subKey}`;
        if (!seenChapterKeys.has(key) || !seenArchivePaths.has(ec.path)) {
          this.db.deleteChapterById(ec.id);
        }
      }

      // Set series cover (prefer explicit cover.jpg unless user picked custom cover)
      const seriesMeta = this.db.getSeriesByPath(ds.path);
      if (seriesMeta && (!seriesMeta.customCover || forceCovers)) {
        const currentOk = seriesMeta.coverPath && fs.existsSync(seriesMeta.coverPath);
        if (forceCovers || !currentOk) {
          if (ds.coverFile) {
            try {
              const raw = await fsp.readFile(ds.coverFile);
              const saved = await this.cache.saveCoverFromBuffer(`series-cover:${ds.path}`, raw, 520);
              this.db.updateSeriesCover(seriesId, saved, false);
            } catch {
              if (firstChapterCoverPath) {
                this.db.updateSeriesCover(seriesId, firstChapterCoverPath, false);
              }
            }
          } else if (firstChapterCoverPath) {
            this.db.updateSeriesCover(seriesId, firstChapterCoverPath, false);
          }
        }
      }
    }

    // Remove series that no longer exist in this library folder
    const existingSeries = this.db.getSeriesPathsInLibrary(library.id);
    for (const es of existingSeries) {
      if (!seenSeriesPaths.has(es.path)) {
        this.db.deleteSeriesById(es.id);
      }
    }

    this.db.touchLibraryScanned(library.id);
    this.db.persistNow();
      if (emitDone) {
        this.onProgress?.({
          phase: 'done',
          libraryId: library.id,
          libraryName: library.name,
          current: discovered.length,
          total: discovered.length,
        });
      }
    } catch (err) {
      if (emitDone) {
        this.onProgress?.({
          phase: 'error',
          libraryId: library.id,
          libraryName: library.name,
          current: 0,
          total: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      } else {
        throw err;
      }
    } finally {
      if (ownsScanFlag) this.scanning = false;
    }
  }

  public async scanAll(forceCovers = false): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    try {
      clearArchiveCaches();
      const libraries = this.db.getLibraries();
      for (const lib of libraries) {
        await this.scanLibrary(lib, forceCovers, false);
      }
      this.onProgress?.({ phase: 'done', current: libraries.length, total: libraries.length });
    } catch (err) {
      this.onProgress?.({
        phase: 'error',
        current: 0,
        total: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.scanning = false;
    }
  }
}
