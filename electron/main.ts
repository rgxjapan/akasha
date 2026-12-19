import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  shell,
  systemPreferences,
} from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  closeAllArchives,
  getMimeType,
  listChapterPages,
  readChapterPage,
} from './archive';
import { CacheManager } from './cache';
import { TankoDatabase } from './db';
import { fetchCompoundGalleryParts, fetchOnlineMetadata } from './metadata';
import { detectNsfw } from './nsfw';
import {
  ANILIST_GENRES,
  browseOnline,
  downloadOnlineChapterToCbz,
  fetchOnlineMangaDetail,
  getDownloadedOnlineChapterIds,
  isAllowedOnlineImageUrl,
  openOnlineChapterReaderPayload,
} from './online';
import { LibraryScanner } from './scanner';
import type {
  AppSettings,
  ChapterPageEntry,
  OnlineBrowseParams,
  OnlineChapter,
  OnlineMangaItem,
  ReaderStatePayload,
  ScanProgress,
  SeriesMetadataUpdate,
} from './types';

// Must be called before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'tanko',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let db: TankoDatabase;
let cache: CacheManager;
let scanner: LibraryScanner;
const watchers = new Map<number, fs.FSWatcher>();
let watchDebounceTimer: NodeJS.Timeout | null = null;

function getWindowsAccentHex(): string {
  try {
    if (process.platform === 'win32') {
      const raw = systemPreferences.getAccentColor(); // returns RRGGBBAA
      if (raw && raw.length >= 6) {
        return `#${raw.slice(0, 6)}`;
      }
    }
  } catch {
    // ignore
  }
  return '#3B82F6';
}

function getDemoLibraryPath(): string | null {
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'demo-library') : '',
    path.join(app.getAppPath(), 'demo-library'),
    path.join(__dirname, '..', 'demo-library'),
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function emitToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'icon.ico'),
    path.join(__dirname, '..', 'resources', 'icon.ico'),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(__dirname, '..', 'resources', 'icon.png'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function applyTitleBarOverlay(isDark: boolean): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (process.platform === 'win32' && typeof mainWindow.setTitleBarOverlay === 'function') {
    mainWindow.setTitleBarOverlay({
      color: '#00000000',
      symbolColor: isDark ? '#F3F4F6' : '#18181B',
      height: 44,
    });
  }
}

function resolveInitialIsDark(theme: AppSettings['theme']): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return nativeTheme.shouldUseDarkColors;
}

function setupFolderWatchers(): void {
  if (watchDebounceTimer) {
    clearTimeout(watchDebounceTimer);
    watchDebounceTimer = null;
  }
  for (const w of watchers.values()) {
    try { w.close(); } catch { /* ignore */ }
  }
  watchers.clear();

  const settings = db.getSettings();
  if (!settings.autoWatchFolders) return;

  for (const lib of db.getLibraries()) {
    if (!fs.existsSync(lib.path)) continue;
    try {
      const watcher = fs.watch(lib.path, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        if (filename.startsWith('.')) return;
        if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
        watchDebounceTimer = setTimeout(async () => {
          watchDebounceTimer = null;
          try {
            if (!scanner.isScanning()) {
              await scanner.scanAll(false);
              emitToRenderer('library:changed');
            }
          } catch {
            // ignore background watch scan errors
          }
        }, 1800);
      });
      watchers.set(lib.id, watcher);
    } catch {
      // recursive watch unsupported or permission issue
    }
  }
}

function getPdfAssetsRoot(): string | null {
  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'pdfjs') : '',
    path.join(app.getAppPath(), 'node_modules', 'pdfjs-dist'),
    path.join(__dirname, '..', 'node_modules', 'pdfjs-dist'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getPdfAssetMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.js' || ext === '.mjs') return 'text/javascript';
  if (ext === '.ttf') return 'font/ttf';
  if (ext === '.otf') return 'font/otf';
  return 'application/octet-stream';
}

function createFileStreamResponse(
  filePath: string,
  mimeType: string,
  cacheControl: string,
  rangeHeader: string | null
): Response {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const baseHeaders: Record<string, string> = {
    'Content-Type': mimeType,
    'Cache-Control': cacheControl,
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
  };

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/i);
    if (match) {
      let start = match[1] ? parseInt(match[1], 10) : 0;
      let end = match[2] ? parseInt(match[2], 10) : total - 1;
      if (!match[1] && match[2]) {
        // Suffix byte range: last N bytes
        const suffix = parseInt(match[2], 10);
        start = Math.max(0, total - suffix);
        end = total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
        });
      }
      end = Math.min(end, total - 1);
      const nodeStream = fs.createReadStream(filePath, { start, end });
      const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
      return new Response(webStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(end - start + 1),
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream;
  return new Response(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(total),
    },
  });
}

function registerCustomProtocol(): void {
  const pdfAssetsRoot = getPdfAssetsRoot();
  const ALLOWED_PDF_ASSET_DIRS = new Set(['cmaps', 'standard_fonts', 'wasm']);

  protocol.handle('tanko', async (request) => {
    try {
      const url = new URL(request.url);
      const host = url.hostname;

      if (host === 'file') {
        const rawPath = url.searchParams.get('path');
        if (!rawPath) return new Response('Missing path', { status: 400 });
        if (!fs.existsSync(rawPath)) return new Response('Not found', { status: 404 });
        return createFileStreamResponse(
          rawPath,
          getMimeType(rawPath),
          'public, max-age=86400',
          request.headers.get('range')
        );
      }

      if (host === 'online-img') {
        const rawUrl = url.searchParams.get('url');
        if (!rawUrl || !isAllowedOnlineImageUrl(rawUrl)) {
          return new Response('Forbidden image host', { status: 403 });
        }
        const resp = await fetch(rawUrl, {
          headers: { 'User-Agent': 'TankoReader/1.0' },
          signal: AbortSignal.timeout(15000),
        });
        if (!resp.ok) {
          return new Response(`Upstream ${resp.status}`, { status: resp.status });
        }
        const ct = resp.headers.get('content-type') || 'image/jpeg';
        const data = await resp.arrayBuffer();
        return new Response(new Uint8Array(data), {
          headers: {
            'Content-Type': ct,
            'Cache-Control': 'public, max-age=86400',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }

      if (host === 'pdf-assets') {
        if (!pdfAssetsRoot) return new Response('PDF assets unavailable', { status: 404 });
        const parts = url.pathname.split('/').filter(Boolean);
        const dirName = parts[0];
        const fileName = parts.slice(1).join('/');
        if (!dirName || !ALLOWED_PDF_ASSET_DIRS.has(dirName) || !fileName) {
          return new Response('Invalid asset path', { status: 400 });
        }
        const baseDir = path.resolve(pdfAssetsRoot, dirName);
        const resolved = path.resolve(baseDir, fileName);
        if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
          return new Response('Not found', { status: 404 });
        }
        const data = await fsp.readFile(resolved);
        return new Response(new Uint8Array(data), {
          headers: {
            'Content-Type': getPdfAssetMimeType(resolved),
            'Cache-Control': 'public, max-age=604800, immutable',
          },
        });
      }

      if (host === 'page') {
        // tanko://page/<chapterId>/<pageIndex>
        const parts = url.pathname.split('/').filter(Boolean);
        const chapterId = Number(parts[0]);
        const pageIndex = Number(parts[1]);
        if (!Number.isFinite(chapterId) || !Number.isFinite(pageIndex)) {
          return new Response('Invalid page URL', { status: 400 });
        }
        const chapter = db.getChapterById(chapterId);
        if (!chapter) return new Response('Chapter not found', { status: 404 });
        const allPages = await listChapterPages(chapter.path, chapter.format);
        const pages =
          chapter.pageStart !== null && chapter.pageEnd !== null
            ? allPages.slice(chapter.pageStart, chapter.pageEnd)
            : allPages;
        const pageName = pages[pageIndex];
        if (!pageName) return new Response('Page not found', { status: 404 });
        const result = await readChapterPage(chapter.path, chapter.format, pageName);
        if (!result) return new Response('Read error', { status: 500 });
        return new Response(new Uint8Array(result.data), {
          headers: {
            'Content-Type': result.mimeType,
            'Cache-Control': 'public, max-age=3600',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }

      if (host === 'pdf') {
        // tanko://pdf/<chapterId> — stream with HTTP Range support so PDF.js only reads needed chunks
        const parts = url.pathname.split('/').filter(Boolean);
        const chapterId = Number(parts[0]);
        const chapter = db.getChapterById(chapterId);
        if (!chapter || chapter.format !== 'pdf') {
          return new Response('PDF not found', { status: 404 });
        }
        if (!fs.existsSync(chapter.path)) {
          return new Response('File missing', { status: 404 });
        }
        return createFileStreamResponse(
          chapter.path,
          'application/pdf',
          'public, max-age=3600',
          request.headers.get('range')
        );
      }

      return new Response('Unknown tanko route', { status: 404 });
    } catch (err) {
      return new Response(err instanceof Error ? err.message : 'Protocol error', {
        status: 500,
      });
    }
  });
}

function registerIpcHandlers(): void {
  // System & Window
  ipcMain.handle('system:getInfo', () => {
    const demoPath = getDemoLibraryPath();
    return {
      isDark: nativeTheme.shouldUseDarkColors,
      accentColor: getWindowsAccentHex(),
      platform: process.platform,
      appVersion: app.getVersion(),
      demoLibraryAvailable: Boolean(demoPath),
      demoLibraryPath: demoPath,
    };
  });

  ipcMain.handle('window:setTitleBarTheme', (_e, isDark: boolean) => {
    applyTitleBarOverlay(isDark);
  });

  ipcMain.handle('window:toggleFullscreen', () => {
    if (!mainWindow) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('window:isFullscreen', () => {
    return mainWindow?.isFullScreen() ?? false;
  });

  ipcMain.handle('shell:reveal', (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
    }
  });

  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
  });

  // Dialogs
  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Manga / Comics Library Folder',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dialog:pickImageFile', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Custom Cover Image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  // Settings
  ipcMain.handle('settings:get', () => db.getSettings());
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => {
    const updated = db.updateSettings(patch);
    if (patch.autoWatchFolders !== undefined) {
      setupFolderWatchers();
    }
    if (patch.theme !== undefined) {
      nativeTheme.themeSource = patch.theme;
      applyTitleBarOverlay(resolveInitialIsDark(patch.theme));
    }
    return updated;
  });

  // Libraries
  ipcMain.handle('libraries:list', () => db.getLibraries());
  ipcMain.handle('libraries:add', async (_e, folderPath: string, name?: string) => {
    const lib = db.addLibrary(folderPath, name, false);
    await scanner.scanLibrary(lib, false);
    setupFolderWatchers();
    emitToRenderer('library:changed');
    return db.getLibraries().find((l) => l.id === lib.id) ?? lib;
  });

  ipcMain.handle('libraries:remove', (_e, id: number) => {
    db.removeLibrary(id);
    setupFolderWatchers();
    emitToRenderer('library:changed');
  });

  ipcMain.handle('libraries:scanAll', async (_e, forceCovers = false) => {
    await scanner.scanAll(forceCovers);
    emitToRenderer('library:changed');
  });

  ipcMain.handle('libraries:scanOne', async (_e, id: number, forceCovers = false) => {
    const lib = db.getLibraries().find((l) => l.id === id);
    if (lib) {
      await scanner.scanLibrary(lib, forceCovers);
      emitToRenderer('library:changed');
    }
  });

  ipcMain.handle('libraries:addDemo', async () => {
    const demoPath = getDemoLibraryPath();
    if (!demoPath) return null;
    const lib = db.addLibrary(demoPath, 'Demo Showcase', true);
    await scanner.scanLibrary(lib, false);
    setupFolderWatchers();
    emitToRenderer('library:changed');
    return db.getLibraries().find((l) => l.id === lib.id) ?? lib;
  });

  ipcMain.handle('libraries:removeDemo', () => {
    const demoLibs = db.getLibraries().filter((l) => l.isDemo);
    for (const lib of demoLibs) {
      db.removeLibrary(lib.id);
    }
    setupFolderWatchers();
    emitToRenderer('library:changed');
  });

  ipcMain.handle('libraries:importDroppedPaths', async (_e, rawPaths: string[]) => {
    let addedLibraries = 0;
    for (const p of rawPaths) {
      if (!fs.existsSync(p)) continue;
      const st = await fsp.stat(p);
      const folder = st.isDirectory() ? p : path.dirname(p);
      const existing = db.getLibraries().some((l) => path.resolve(l.path) === path.resolve(folder));
      if (!existing) {
        db.addLibrary(folder, path.basename(folder), false);
        addedLibraries += 1;
      }
    }
    if (addedLibraries > 0) {
      await scanner.scanAll(false);
      setupFolderWatchers();
      emitToRenderer('library:changed');
      return { addedLibraries, scanned: true };
    }
    return { addedLibraries: 0, scanned: false };
  });

  // Series
  ipcMain.handle('series:list', () => db.getAllSeries());
  ipcMain.handle('series:get', (_e, id: number) => db.getSeriesById(id));
  ipcMain.handle('series:updateMetadata', (_e, id: number, patch: SeriesMetadataUpdate) => {
    const updated = db.updateSeriesMetadata(id, patch);
    emitToRenderer('library:changed');
    return updated;
  });
  ipcMain.handle('series:toggleFavorite', (_e, id: number) => {
    const updated = db.toggleFavorite(id);
    emitToRenderer('library:changed');
    return updated;
  });
  ipcMain.handle('series:toggleNsfw', (_e, id: number) => {
    const updated = db.toggleNsfw(id);
    emitToRenderer('library:changed');
    return updated;
  });
  ipcMain.handle('nsfw:autoScan', () => {
    const libraries = db.getLibraries();
    const libMap = new Map(libraries.map((l) => [l.id, l]));
    const allSeries = db.getAllSeries();
    let flagged = 0;

    for (const s of allSeries) {
      if (s.isNsfw) continue;
      const lib = libMap.get(s.libraryId);
      const chs = db.getChaptersBySeries(s.id);
      const res = detectNsfw({
        title: s.title,
        seriesPath: s.path,
        libraryName: lib?.name,
        libraryPath: lib?.path,
        chapterTitles: chs.map((c) => c.title),
        chapterPaths: chs.map((c) => c.path),
        genres: s.genres,
        tags: s.tags,
        publisher: s.publisher,
        synopsis: s.synopsis,
      });
      if (res.isNsfw) {
        db.setSeriesNsfw(s.id, true);
        flagged += 1;
      }
    }

    if (flagged > 0) {
      db.persistNow();
      emitToRenderer('library:changed');
    }
    return { scanned: allSeries.length, flagged };
  });
  ipcMain.handle('series:setCoverFromFile', async (_e, seriesId: number, imagePath: string) => {
    if (!fs.existsSync(imagePath)) return null;
    const data = await fsp.readFile(imagePath);
    const outPath = await cache.saveCoverFromBuffer(`custom-series:${seriesId}:${Date.now()}`, data, 520);
    db.updateSeriesCover(seriesId, outPath, true);
    emitToRenderer('library:changed');
    return outPath;
  });
  ipcMain.handle(
    'series:setCoverFromChapterPage',
    async (_e, seriesId: number, chapterId: number, pageIndex: number) => {
      const ch = db.getChapterById(chapterId);
      if (!ch || ch.format === 'pdf') return null;
      const allPages = await listChapterPages(ch.path, ch.format);
      const pages =
        ch.pageStart !== null && ch.pageEnd !== null
          ? allPages.slice(ch.pageStart, ch.pageEnd)
          : allPages;
      const pageName = pages[pageIndex];
      if (!pageName) return null;
      const res = await readChapterPage(ch.path, ch.format, pageName);
      if (!res) return null;
      const outPath = await cache.saveCoverFromBuffer(`custom-series:${seriesId}:${Date.now()}`, res.data, 520);
      db.updateSeriesCover(seriesId, outPath, true);
      emitToRenderer('library:changed');
      return outPath;
    }
  );
  ipcMain.handle(
    'series:setCoverFromDataUrl',
    async (_e, seriesId: number, dataUrl: string, custom = false, silent = false) => {
      const series = db.getSeriesById(seriesId);
      if (!series) return null;
      if (!custom && series.customCover) return series.coverPath;
      const key = custom ? `custom-series:${seriesId}:${Date.now()}` : `series-pdf:${series.path}`;
      const outPath = await cache.saveCoverFromDataUrl(key, dataUrl);
      db.updateSeriesCover(seriesId, outPath, custom);
      if (!silent) emitToRenderer('library:changed');
      return outPath;
    }
  );
  ipcMain.handle('series:resetCover', async (_e, seriesId: number) => {
    const chs = db.getChaptersBySeries(seriesId);
    if (chs.length === 0) return null;
    const first = chs[0];
    if (first.format === 'pdf') {
      db.updateSeriesCover(seriesId, first.coverPath, false);
      emitToRenderer('library:changed');
      return first.coverPath;
    }
    const pages = await listChapterPages(first.path, first.format);
    if (pages.length === 0) return null;
    const res = await readChapterPage(first.path, first.format, pages[0]);
    if (!res) return null;
    const outPath = await cache.saveCoverFromBuffer(`chapter:${first.path}`, res.data, 520);
    db.updateSeriesCover(seriesId, outPath, false);
    emitToRenderer('library:changed');
    return outPath;
  });
  ipcMain.handle('series:markRead', (_e, seriesId: number, isCompleted: boolean) => {
    db.markSeriesRead(seriesId, isCompleted);
    emitToRenderer('library:changed');
  });

  // Chapters & Reader
  ipcMain.handle('chapters:bySeries', (_e, seriesId: number) => db.getChaptersBySeries(seriesId));
  ipcMain.handle('chapters:updatePageCount', (_e, chapterId: number, pageCount: number) => {
    db.updateChapterPageCount(chapterId, pageCount);
  });
  ipcMain.handle('chapters:updateCoverFromDataUrl', async (_e, chapterId: number, dataUrl: string) => {
    const ch = db.getChapterById(chapterId);
    if (!ch) return null;
    const outPath = await cache.saveCoverFromDataUrl(`chapter:${ch.path}`, dataUrl);
    db.updateChapterCover(chapterId, outPath);
    return outPath;
  });
  ipcMain.handle(
    'chapters:splitPdf',
    (
      _e,
      parentChapterId: number,
      splits: Array<{
        subKey: string;
        title: string;
        number: number | null;
        volume: number | null;
        pageStart: number;
        pageEnd: number;
      }>
    ) => {
      return db.replaceChapterWithSplits(parentChapterId, splits);
    }
  );
  ipcMain.handle(
    'chapters:splitGeneric',
    (
      _e,
      parentChapterId: number,
      splits: Array<{
        subKey: string;
        title: string;
        number: number | null;
        volume: number | null;
        pageStart: number;
        pageEnd: number;
      }>
    ) => {
      return db.replaceChapterWithSplits(parentChapterId, splits);
    }
  );
  ipcMain.handle('chapters:getCompoundParts', async (_e, titleOrPath: string) => {
    return fetchCompoundGalleryParts(titleOrPath);
  });
  ipcMain.handle('series:setChaptersChecked', (_e, seriesId: number, checked = true) => {
    db.setSeriesChaptersChecked(seriesId, checked);
  });
  ipcMain.handle('series:resetMissingChaptersChecked', () => {
    db.resetMissingChaptersChecked();
    db.persistNow();
  });
  ipcMain.handle('nsfw:setResult', (_e, seriesId: number, isNsfw: boolean) => {
    db.setSeriesNsfw(seriesId, isNsfw, true);
  });
  ipcMain.handle('nsfw:markChecked', (_e, seriesId: number) => {
    db.setSeriesNsfwChecked(seriesId, true);
  });
  ipcMain.handle('nsfw:resetChecked', () => {
    db.resetAllNsfwChecked();
    db.persistNow();
  });
  ipcMain.handle(
    'metadata:preview',
    async (_e, queryTitle: string, filePath?: string, isNsfw?: boolean) => {
      return fetchOnlineMetadata({ title: queryTitle, filePath, isNsfw });
    }
  );
  ipcMain.handle(
    'metadata:fetchForSeries',
    async (_e, seriesId: number, force = false, silent = false) => {
      const series = db.getSeriesById(seriesId);
      if (!series) return { ok: false, message: 'Series not found.' };
      const result = await fetchOnlineMetadata({
        title: series.title,
        filePath: series.path,
        isNsfw: series.isNsfw,
      });
      db.setSeriesMetadataFetched(seriesId, true);
      if (!result.ok || !result.metadata) {
        if (!silent) db.persistNow();
        return result;
      }

      const incoming = result.metadata;
      const patch: SeriesMetadataUpdate = {};
      const isCodeOnlyTitle = /^[\s[\]()&#,+\-_0-9]+$/.test(series.title.trim());

      // Rename pure code/number titles (e.g. "313521" -> "Ankai no Umi | Ocean of Darkness")
      if (incoming.title && (isCodeOnlyTitle || force)) {
        patch.title = incoming.title;
      }
      if (incoming.author && (force || !series.author)) patch.author = incoming.author;
      if (incoming.artist && (force || !series.artist)) patch.artist = incoming.artist;
      if (incoming.publisher && (force || !series.publisher)) patch.publisher = incoming.publisher;
      if (incoming.year != null && (force || series.year == null)) patch.year = incoming.year;
      if (incoming.status && incoming.status !== 'unknown' && (force || series.status === 'unknown')) {
        patch.status = incoming.status;
      }
      if (incoming.synopsis && (force || !series.synopsis)) patch.synopsis = incoming.synopsis;
      if (incoming.rating != null && (force || series.rating == null)) patch.rating = incoming.rating;
      if (incoming.genres?.length && (force || series.genres.length === 0)) {
        patch.genres = incoming.genres;
      }
      if (incoming.tags?.length && (force || series.tags.length === 0)) {
        patch.tags = incoming.tags;
      }
      if (incoming.readingDirection && (force || !series.readingDirection)) {
        patch.readingDirection = incoming.readingDirection;
      }
      if (incoming.isNsfw === true) {
        patch.isNsfw = true;
      }

      if (Object.keys(patch).length > 0) {
        db.updateSeriesMetadata(seriesId, patch);
        if (!silent) emitToRenderer('library:changed');
      }
      return {
        ...result,
        series: db.getSeriesById(seriesId),
      };
    }
  );
  ipcMain.handle('metadata:resetMissing', () => {
    db.resetMissingMetadataFetched();
    db.persistNow();
  });
  ipcMain.handle('chapters:markRead', (_e, chapterId: number, isCompleted: boolean) => {
    db.markChapterRead(chapterId, isCompleted);
    emitToRenderer('library:changed');
  });

  ipcMain.handle('reader:openChapter', async (_e, chapterId: number): Promise<ReaderStatePayload | null> => {
    const chapter = db.getChapterById(chapterId);
    if (!chapter) return null;
    const series = db.getSeriesById(chapter.seriesId);
    if (!series) return null;
    const chapters = db.getChaptersBySeries(series.id);
    const bookmarks = db.getBookmarks(series.id);

    let pages: ChapterPageEntry[] = [];
    if (chapter.format === 'pdf') {
      const start = chapter.pageStart ?? 0;
      const count =
        chapter.pageStart !== null && chapter.pageEnd !== null
          ? Math.max(0, chapter.pageEnd - chapter.pageStart)
          : Math.max(0, chapter.pageCount);
      pages = Array.from({ length: count }, (_, idx) => ({
        index: idx,
        name: `Page ${idx + 1}`,
        url: `tanko://pdf/${chapter.id}#page=${start + idx + 1}`,
        isPdf: true,
      }));
    } else {
      const allNames = await listChapterPages(chapter.path, chapter.format);
      const names =
        chapter.pageStart !== null && chapter.pageEnd !== null
          ? allNames.slice(chapter.pageStart, chapter.pageEnd)
          : allNames;
      if (names.length !== chapter.pageCount) {
        db.updateChapterPageCount(chapter.id, names.length);
        chapter.pageCount = names.length;
      }
      pages = names.map((name, idx) => ({
        index: idx,
        name,
        url: `tanko://page/${chapter.id}/${idx}`,
        isPdf: false,
      }));
    }

    return { series, chapter, chapters, pages, bookmarks };
  });

  ipcMain.handle(
    'reader:saveProgress',
    (
      _e,
      input: {
        chapterId: number;
        currentPage: number;
        scrollProgress?: number;
        isCompleted?: boolean;
      }
    ) => {
      db.saveReadingProgress(input);
    }
  );

  // Bookmarks
  ipcMain.handle('bookmarks:list', (_e, seriesId?: number) => db.getBookmarks(seriesId));
  ipcMain.handle(
    'bookmarks:add',
    async (
      _e,
      input: {
        seriesId: number;
        chapterId: number;
        pageIndex: number;
        note?: string;
        thumbDataUrl?: string;
      }
    ) => {
      let thumbPath: string | null = null;
      const key = `bm:${input.chapterId}:${input.pageIndex}`;
      if (input.thumbDataUrl) {
        try {
          thumbPath = await cache.saveBookmarkThumbFromDataUrl(key, input.thumbDataUrl);
        } catch {
          thumbPath = null;
        }
      } else {
        const ch = db.getChapterById(input.chapterId);
        if (ch && ch.format !== 'pdf') {
          try {
            const allPages = await listChapterPages(ch.path, ch.format);
            const pages =
              ch.pageStart !== null && ch.pageEnd !== null
                ? allPages.slice(ch.pageStart, ch.pageEnd)
                : allPages;
            const name = pages[input.pageIndex];
            if (name) {
              const res = await readChapterPage(ch.path, ch.format, name);
              if (res) thumbPath = await cache.saveBookmarkThumb(key, res.data);
            }
          } catch {
            thumbPath = null;
          }
        }
      }
      const bm = db.addBookmark({
        seriesId: input.seriesId,
        chapterId: input.chapterId,
        pageIndex: input.pageIndex,
        note: input.note,
        thumbnailPath: thumbPath,
      });
      emitToRenderer('library:changed');
      return bm;
    }
  );
  ipcMain.handle('bookmarks:updateNote', (_e, id: number, note: string) => {
    db.updateBookmarkNote(id, note);
  });
  ipcMain.handle('bookmarks:remove', (_e, id: number) => {
    db.removeBookmark(id);
    emitToRenderer('library:changed');
  });

  // Collections
  ipcMain.handle('collections:list', () => db.getCollections());
  ipcMain.handle(
    'collections:create',
    (_e, name: string, description?: string, accentColor?: string) => {
      const col = db.createCollection(name, description, accentColor);
      emitToRenderer('library:changed');
      return col;
    }
  );
  ipcMain.handle(
    'collections:update',
    (_e, id: number, name: string, description?: string, accentColor?: string) => {
      const col = db.updateCollection(id, name, description, accentColor);
      emitToRenderer('library:changed');
      return col;
    }
  );
  ipcMain.handle('collections:delete', (_e, id: number) => {
    db.deleteCollection(id);
    emitToRenderer('library:changed');
  });
  ipcMain.handle('collections:setSeries', (_e, seriesId: number, collectionIds: number[]) => {
    db.setSeriesCollections(seriesId, collectionIds);
    emitToRenderer('library:changed');
  });
  ipcMain.handle('collections:toggleSeries', (_e, collectionId: number, seriesId: number) => {
    const added = db.toggleSeriesInCollection(collectionId, seriesId);
    emitToRenderer('library:changed');
    return added;
  });

  // Maintenance & Stats
  ipcMain.handle('stats:get', async () => {
    const cacheSize = await cache.getCacheSizeBytes();
    return db.getStats(cacheSize);
  });
  ipcMain.handle('cache:clear', async () => {
    await cache.clearAll();
  });
  ipcMain.handle('cache:rebuildCovers', async () => {
    await cache.clearCovers();
    await scanner.scanAll(true);
    emitToRenderer('library:changed');
  });
  ipcMain.handle('series:coverExists', (_e, filePath: string | null) => {
    return Boolean(filePath && fs.existsSync(filePath));
  });

  // Online Browse & Reading (AniList discovery + MangaDex reading)
  ipcMain.handle('online:getGenres', () => ANILIST_GENRES);
  ipcMain.handle('online:browse', (_e, params: OnlineBrowseParams) => {
    return browseOnline(params);
  });
  ipcMain.handle('online:detail', (_e, item: OnlineMangaItem, includeNsfw = false) => {
    return fetchOnlineMangaDetail(item, includeNsfw);
  });
  ipcMain.handle(
    'online:openChapter',
    (_e, manga: OnlineMangaItem, chapter: OnlineChapter, chapters: OnlineChapter[]) => {
      return openOnlineChapterReaderPayload(manga, chapter, chapters);
    }
  );
  ipcMain.handle(
    'online:checkDownloaded',
    (_e, mangaTitle: string, chapters: Array<Pick<OnlineChapter, 'id' | 'chapter' | 'title'>>) => {
      const downloadsRoot = path.join(app.getPath('downloads'), 'Tanko Downloads');
      return getDownloadedOnlineChapterIds(downloadsRoot, mangaTitle, chapters);
    }
  );
  ipcMain.handle('online:openDownloadsFolder', () => {
    const downloadsRoot = path.join(app.getPath('downloads'), 'Tanko Downloads');
    fs.mkdirSync(downloadsRoot, { recursive: true });
    shell.openPath(downloadsRoot);
  });
  ipcMain.handle('onlineFavs:list', () => db.getOnlineFavorites());
  ipcMain.handle('onlineFavs:toggle', (_e, item: OnlineMangaItem) => db.toggleOnlineFavorite(item));
  ipcMain.handle('onlineBookmarks:list', () => db.getOnlineBookmarks());
  ipcMain.handle(
    'onlineBookmarks:add',
    (
      _e,
      input: {
        manga: OnlineMangaItem;
        chapter: OnlineChapter;
        chapters: OnlineChapter[];
        chapterLabel: string;
        pageIndex: number;
        pageUrl: string | null;
        note?: string;
      }
    ) => db.addOnlineBookmark(input)
  );
  ipcMain.handle('onlineBookmarks:remove', (_e, id: number) => {
    db.removeOnlineBookmark(id);
  });
  ipcMain.handle('onlineHistory:list', () => db.getOnlineHistory());
  ipcMain.handle(
    'onlineHistory:save',
    (
      _e,
      input: {
        manga: OnlineMangaItem;
        chapter: OnlineChapter;
        chapters: OnlineChapter[];
        chapterLabel: string;
        pageIndex: number;
        totalPages: number;
      }
    ) => {
      db.saveOnlineHistory(input);
    }
  );
  ipcMain.handle('onlineHistory:remove', (_e, itemKey: string) => {
    db.removeOnlineHistory(itemKey);
  });
  ipcMain.handle(
    'online:downloadChapter',
    async (_e, manga: OnlineMangaItem, chapter: OnlineChapter) => {
      const downloadsRoot = path.join(app.getPath('downloads'), 'Tanko Downloads');
      const res = await downloadOnlineChapterToCbz(downloadsRoot, manga, chapter, (cur, tot) => {
        emitToRenderer('online:downloadProgress', {
          chapterId: chapter.id,
          current: cur,
          total: tot,
        });
      });
      // Register Downloads library silently without triggering noisy top-bar local scan pills
      const existingLib = db
        .getLibraries()
        .find((l) => path.resolve(l.path) === path.resolve(downloadsRoot));
      const lib = existingLib ?? db.addLibrary(downloadsRoot, 'Downloads', false);
      await scanner.scanLibrary(lib, false, false);
      const savedSeries = db.getSeriesByPath(res.seriesDir);
      if (savedSeries) {
        db.setSeriesMetadataFetched(savedSeries.id, true);
        db.setSeriesChaptersChecked(savedSeries.id, true);
        db.setSeriesNsfw(savedSeries.id, Boolean(manga.isNsfw), true);
        db.persistNow();
      }
      setupFolderWatchers();
      return res;
    }
  );
}

function createMainWindow(): void {
  const settings = db.getSettings();
  nativeTheme.themeSource = settings.theme;
  const isDark = resolveInitialIsDark(settings.theme);

  const isWin11 = process.platform === 'win32';
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'Tankō',
    icon: getIconPath(),
    titleBarStyle: 'hidden',
    titleBarOverlay: isWin11
      ? {
          color: '#00000000',
          symbolColor: isDark ? '#F3F4F6' : '#18181B',
          height: 44,
        }
      : true,
    backgroundColor: isDark ? '#18181B' : '#F3F3F3',
    ...(isWin11 ? { backgroundMaterial: 'mica' as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });

  mainWindow.removeMenu();

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('enter-full-screen', () => emitToRenderer('window:fullscreenChanged', true));
  mainWindow.on('leave-full-screen', () => emitToRenderer('window:fullscreenChanged', false));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  nativeTheme.on('updated', () => {
    const current = db.getSettings();
    const darkNow = resolveInitialIsDark(current.theme);
    applyTitleBarOverlay(darkNow);
    emitToRenderer('system:themeChanged', {
      isDark: nativeTheme.shouldUseDarkColors,
      accentColor: getWindowsAccentHex(),
    });
  });
}

async function seedDemoLibraryOnFirstRun(): Promise<void> {
  const settings = db.getSettings();
  if (settings.onboardingCompleted) return;
  const existingLibs = db.getLibraries();
  if (existingLibs.length > 0) {
    db.updateSettings({ onboardingCompleted: true });
    return;
  }
  const demoPath = getDemoLibraryPath();
  if (demoPath) {
    const lib = db.addLibrary(demoPath, 'Demo Showcase', true);
    await scanner.scanLibrary(lib, false);

    // Seed tasteful starter metadata for demo showcase series (only if user hasn't edited them)
    const demoMeta: Record<
      string,
      {
        author: string;
        artist: string;
        publisher: string;
        year: number;
        status: 'ongoing' | 'completed';
        synopsis: string;
        genres: string[];
        tags: string[];
        rating: number;
        direction: 'rtl' | 'ltr';
        mode: 'single' | 'double' | 'webtoon';
        favorite?: boolean;
      }
    > = {
      'Kurogane Horizon': {
        author: 'Haruto Takahashi',
        artist: 'Mina Aoki',
        publisher: 'Tankō Press',
        year: 2025,
        status: 'ongoing',
        synopsis:
          'Above a drowned archipelago connected by iron monorails, courier Renji intercepts a weathered star-chart that points to the last unmapped cloud spire.',
        genres: ['Sci-Fi', 'Adventure', 'Mystery'],
        tags: ['Demo', 'Airships', 'Shonen', 'High Contrast'],
        rating: 4.9,
        direction: 'rtl',
        mode: 'single',
        favorite: true,
      },
      'Paper Lantern Alley': {
        author: 'Yui Sato',
        artist: 'Yui Sato',
        publisher: 'Koma Editions',
        year: 2024,
        status: 'completed',
        synopsis:
          'Tucked between two towering commuter stations in Kyoto, a midnight bookshop opens only when rain strikes its cedar eaves—lending forgotten volumes to sleepless strangers.',
        genres: ['Slice of Life', 'Drama', 'Supernatural'],
        tags: ['Demo', 'Cozy', 'CBZ Archive', 'ComicInfo'],
        rating: 4.7,
        direction: 'rtl',
        mode: 'double',
        favorite: true,
      },
      'Solstice Meridian': {
        author: 'Elena Vance',
        artist: 'Devon Park',
        publisher: 'Northstar Comics',
        year: 2026,
        status: 'ongoing',
        synopsis:
          'An architectural thriller serialized in crisp PDF format. Two cartographers race across glass desert observatories before the winter alignment erases every shadow.',
        genres: ['Thriller', 'Graphic Novel', 'Architecture'],
        tags: ['Demo', 'PDF Format', 'Full Color'],
        rating: 4.6,
        direction: 'ltr',
        mode: 'single',
      },
      'Driftwood Signal': {
        author: 'Kenji Mori',
        artist: 'Hana Watanabe',
        publisher: 'Cobalt Scroll',
        year: 2026,
        status: 'ongoing',
        synopsis:
          'Designed for vertical webtoon scrolling: a coastal lighthouse technician begins decoding rhythmic amber flashes coming from beneath the breakwall at 3:14 AM.',
        genres: ['Mystery', 'Webtoon', 'Sci-Fi'],
        tags: ['Demo', 'Webtoon Strip', 'CB7 Archive'],
        rating: 4.8,
        direction: 'ltr',
        mode: 'webtoon',
      },
    };

    const all = db.getAllSeries();
    const sciFiIds: number[] = [];
    const favoriteIds: number[] = [];

    for (const s of all) {
      const m = demoMeta[s.title];
      if (!m) continue;
      db.updateSeriesMetadata(s.id, {
        author: m.author,
        artist: m.artist,
        publisher: m.publisher,
        year: m.year,
        status: m.status,
        synopsis: m.synopsis,
        genres: m.genres,
        tags: m.tags,
        rating: m.rating,
        readingDirection: m.direction,
        readingMode: m.mode,
        isFavorite: Boolean(m.favorite),
      });
      if (m.genres.includes('Sci-Fi') || m.genres.includes('Mystery')) sciFiIds.push(s.id);
      if (m.favorite) favoriteIds.push(s.id);

      // Give Kurogane Horizon a slight progress bar so "Continue Reading" hero shines immediately!
      if (s.title === 'Kurogane Horizon') {
        const chs = db.getChaptersBySeries(s.id);
        if (chs[0]) {
          db.saveReadingProgress({
            chapterId: chs[0].id,
            currentPage: Math.min(2, Math.max(0, chs[0].pageCount - 1)),
            isCompleted: false,
          });
        }
      }
      if (s.title === 'Paper Lantern Alley') {
        const chs = db.getChaptersBySeries(s.id);
        if (chs[0]) {
          db.saveReadingProgress({
            chapterId: chs[0].id,
            currentPage: 1,
            isCompleted: false,
          });
        }
      }
    }

    if (sciFiIds.length > 0) {
      const col = db.createCollection(
        'Late Night Reads',
        'Atmospheric sci-fi and mystery volumes saved for quiet evenings.',
        '#3B82F6'
      );
      for (const sid of sciFiIds) db.toggleSeriesInCollection(col.id, sid);
    }
    if (favoriteIds.length > 0) {
      const col2 = db.createCollection(
        'All-Time Favorites',
        'Essential tankōbon editions worth re-reading anytime.',
        '#F43F5E'
      );
      for (const sid of favoriteIds) db.toggleSeriesInCollection(col2.id, sid);
    }

    db.updateSettings({ onboardingCompleted: true });
    db.persistNow();
  } else {
    db.updateSettings({ onboardingCompleted: true });
  }
}

process.on('uncaughtException', (err) => {
  console.error('Tankō uncaughtException:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Tankō unhandledRejection:', reason);
});

app.setAppUserModelId('com.tanko.reader');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const userDataPath = app.getPath('userData');
    db = new TankoDatabase(userDataPath);
    await db.init();
    cache = new CacheManager(userDataPath);
    scanner = new LibraryScanner(db, cache, (progress: ScanProgress) => {
      emitToRenderer('scan:progress', progress);
    });

    registerCustomProtocol();
    registerIpcHandlers();
    await seedDemoLibraryOnFirstRun();
    setupFolderWatchers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('before-quit', () => {
    if (watchDebounceTimer) {
      clearTimeout(watchDebounceTimer);
      watchDebounceTimer = null;
    }
    for (const w of watchers.values()) {
      try { w.close(); } catch { /* ignore */ }
    }
    watchers.clear();
    if (db) db.close();
    void closeAllArchives();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
