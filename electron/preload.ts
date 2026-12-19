import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  Bookmark,
  Chapter,
  Collection,
  LibraryFolder,
  LibraryStats,
  OnlineBookmark,
  OnlineBrowseParams,
  OnlineBrowseResult,
  OnlineChapter,
  OnlineFavorite,
  OnlineHistoryEntry,
  OnlineMangaDetail,
  OnlineMangaItem,
  OnlineReaderPayload,
  ReaderStatePayload,
  ScanProgress,
  Series,
  SeriesMetadataUpdate,
} from './types';

export interface SystemInfo {
  isDark: boolean;
  accentColor: string;
  platform: string;
  appVersion: string;
  demoLibraryAvailable: boolean;
  demoLibraryPath: string | null;
}

const api = {
  // System & Window
  getSystemInfo: (): Promise<SystemInfo> => ipcRenderer.invoke('system:getInfo'),
  setTitleBarTheme: (isDark: boolean): Promise<void> =>
    ipcRenderer.invoke('window:setTitleBarTheme', isDark),
  toggleFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:toggleFullscreen'),
  isFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:isFullscreen'),
  revealInExplorer: (targetPath: string): Promise<void> =>
    ipcRenderer.invoke('shell:reveal', targetPath),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),

  // Dialogs
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickFolder'),
  pickImageFile: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickImageFile'),

  // Settings
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:update', patch),

  // Libraries
  getLibraries: (): Promise<LibraryFolder[]> => ipcRenderer.invoke('libraries:list'),
  addLibrary: (folderPath: string, name?: string): Promise<LibraryFolder> =>
    ipcRenderer.invoke('libraries:add', folderPath, name),
  removeLibrary: (id: number): Promise<void> => ipcRenderer.invoke('libraries:remove', id),
  scanAllLibraries: (forceCovers = false): Promise<void> =>
    ipcRenderer.invoke('libraries:scanAll', forceCovers),
  scanLibrary: (id: number, forceCovers = false): Promise<void> =>
    ipcRenderer.invoke('libraries:scanOne', id, forceCovers),
  addDemoLibrary: (): Promise<LibraryFolder | null> => ipcRenderer.invoke('libraries:addDemo'),
  removeDemoLibrary: (): Promise<void> => ipcRenderer.invoke('libraries:removeDemo'),

  // Series
  getAllSeries: (): Promise<Series[]> => ipcRenderer.invoke('series:list'),
  getSeriesById: (id: number): Promise<Series | null> => ipcRenderer.invoke('series:get', id),
  updateSeriesMetadata: (id: number, patch: SeriesMetadataUpdate): Promise<Series | null> =>
    ipcRenderer.invoke('series:updateMetadata', id, patch),
  toggleFavorite: (id: number): Promise<Series | null> =>
    ipcRenderer.invoke('series:toggleFavorite', id),
  toggleNsfw: (id: number): Promise<Series | null> =>
    ipcRenderer.invoke('series:toggleNsfw', id),
  autoScanNsfw: (): Promise<{ scanned: number; flagged: number }> =>
    ipcRenderer.invoke('nsfw:autoScan'),
  setSeriesNsfwResult: (seriesId: number, isNsfw: boolean): Promise<void> =>
    ipcRenderer.invoke('nsfw:setResult', seriesId, isNsfw),
  markSeriesNsfwChecked: (seriesId: number): Promise<void> =>
    ipcRenderer.invoke('nsfw:markChecked', seriesId),
  resetAllNsfwChecked: (): Promise<void> =>
    ipcRenderer.invoke('nsfw:resetChecked'),
  previewOnlineMetadata: (
    queryTitle: string,
    filePath?: string,
    isNsfw?: boolean
  ): Promise<{
    ok: boolean;
    source?: 'nhentai' | 'anilist' | 'mangadex';
    matchedTitle?: string;
    metadata?: SeriesMetadataUpdate;
    message?: string;
  }> => ipcRenderer.invoke('metadata:preview', queryTitle, filePath, isNsfw),
  fetchSeriesMetadata: (
    seriesId: number,
    force = false,
    silent = false
  ): Promise<{
    ok: boolean;
    source?: 'nhentai' | 'anilist' | 'mangadex';
    matchedTitle?: string;
    metadata?: SeriesMetadataUpdate;
    message?: string;
    series?: Series | null;
  }> => ipcRenderer.invoke('metadata:fetchForSeries', seriesId, force, silent),
  resetMissingMetadataFetched: (): Promise<void> =>
    ipcRenderer.invoke('metadata:resetMissing'),
  splitPdfChapters: (
    parentChapterId: number,
    splits: Array<{
      subKey: string;
      title: string;
      number: number | null;
      volume: number | null;
      pageStart: number;
      pageEnd: number;
    }>
  ): Promise<Chapter[]> => ipcRenderer.invoke('chapters:splitPdf', parentChapterId, splits),
  splitGenericChapters: (
    parentChapterId: number,
    splits: Array<{
      subKey: string;
      title: string;
      number: number | null;
      volume: number | null;
      pageStart: number;
      pageEnd: number;
    }>
  ): Promise<Chapter[]> => ipcRenderer.invoke('chapters:splitGeneric', parentChapterId, splits),
  getCompoundGalleryParts: (
    titleOrPath: string
  ): Promise<Array<{ id: number; title: string; numPages: number }> | null> =>
    ipcRenderer.invoke('chapters:getCompoundParts', titleOrPath),
  setSeriesChaptersChecked: (seriesId: number, checked = true): Promise<void> =>
    ipcRenderer.invoke('series:setChaptersChecked', seriesId, checked),
  resetMissingChaptersChecked: (): Promise<void> =>
    ipcRenderer.invoke('series:resetMissingChaptersChecked'),
  setSeriesCoverFromFile: (seriesId: number, imagePath: string): Promise<string | null> =>
    ipcRenderer.invoke('series:setCoverFromFile', seriesId, imagePath),
  setSeriesCoverFromChapterPage: (
    seriesId: number,
    chapterId: number,
    pageIndex: number
  ): Promise<string | null> =>
    ipcRenderer.invoke('series:setCoverFromChapterPage', seriesId, chapterId, pageIndex),
  setSeriesCoverFromDataUrl: (
    seriesId: number,
    dataUrl: string,
    custom = false,
    silent = false
  ): Promise<string | null> =>
    ipcRenderer.invoke('series:setCoverFromDataUrl', seriesId, dataUrl, custom, silent),
  resetSeriesCover: (seriesId: number): Promise<string | null> =>
    ipcRenderer.invoke('series:resetCover', seriesId),
  markSeriesRead: (seriesId: number, isCompleted: boolean): Promise<void> =>
    ipcRenderer.invoke('series:markRead', seriesId, isCompleted),

  // Chapters & Reader
  getChaptersBySeries: (seriesId: number): Promise<Chapter[]> =>
    ipcRenderer.invoke('chapters:bySeries', seriesId),
  openChapterReader: (chapterId: number): Promise<ReaderStatePayload | null> =>
    ipcRenderer.invoke('reader:openChapter', chapterId),
  saveReadingProgress: (input: {
    chapterId: number;
    currentPage: number;
    scrollProgress?: number;
    isCompleted?: boolean;
  }): Promise<void> => ipcRenderer.invoke('reader:saveProgress', input),
  updateChapterPageCount: (chapterId: number, pageCount: number): Promise<void> =>
    ipcRenderer.invoke('chapters:updatePageCount', chapterId, pageCount),
  updateChapterCoverFromDataUrl: (chapterId: number, dataUrl: string): Promise<string | null> =>
    ipcRenderer.invoke('chapters:updateCoverFromDataUrl', chapterId, dataUrl),
  markChapterRead: (chapterId: number, isCompleted: boolean): Promise<void> =>
    ipcRenderer.invoke('chapters:markRead', chapterId, isCompleted),

  // Bookmarks
  getBookmarks: (seriesId?: number): Promise<Bookmark[]> =>
    ipcRenderer.invoke('bookmarks:list', seriesId),
  addBookmark: (input: {
    seriesId: number;
    chapterId: number;
    pageIndex: number;
    note?: string;
    thumbDataUrl?: string;
  }): Promise<Bookmark> => ipcRenderer.invoke('bookmarks:add', input),
  updateBookmarkNote: (id: number, note: string): Promise<void> =>
    ipcRenderer.invoke('bookmarks:updateNote', id, note),
  removeBookmark: (id: number): Promise<void> => ipcRenderer.invoke('bookmarks:remove', id),

  // Collections
  getCollections: (): Promise<Collection[]> => ipcRenderer.invoke('collections:list'),
  createCollection: (name: string, description?: string, accentColor?: string): Promise<Collection> =>
    ipcRenderer.invoke('collections:create', name, description, accentColor),
  updateCollection: (
    id: number,
    name: string,
    description?: string,
    accentColor?: string
  ): Promise<Collection | null> =>
    ipcRenderer.invoke('collections:update', id, name, description, accentColor),
  deleteCollection: (id: number): Promise<void> => ipcRenderer.invoke('collections:delete', id),
  setSeriesCollections: (seriesId: number, collectionIds: number[]): Promise<void> =>
    ipcRenderer.invoke('collections:setSeries', seriesId, collectionIds),
  toggleSeriesInCollection: (collectionId: number, seriesId: number): Promise<boolean> =>
    ipcRenderer.invoke('collections:toggleSeries', collectionId, seriesId),

  // Maintenance & Stats
  getStats: (): Promise<LibraryStats> => ipcRenderer.invoke('stats:get'),
  clearCache: (): Promise<void> => ipcRenderer.invoke('cache:clear'),
  rebuildCovers: (): Promise<void> => ipcRenderer.invoke('cache:rebuildCovers'),
  coverExists: (filePath: string | null): Promise<boolean> =>
    ipcRenderer.invoke('series:coverExists', filePath),

  // Online (AniList discovery + MangaDex reading)
  getOnlineGenres: (): Promise<string[]> => ipcRenderer.invoke('online:getGenres'),
  browseOnline: (params: OnlineBrowseParams): Promise<OnlineBrowseResult> =>
    ipcRenderer.invoke('online:browse', params),
  getOnlineMangaDetail: (
    item: OnlineMangaItem,
    includeNsfw = false
  ): Promise<OnlineMangaDetail> => ipcRenderer.invoke('online:detail', item, includeNsfw),
  openOnlineChapter: (
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: OnlineChapter[]
  ): Promise<OnlineReaderPayload | null> =>
    ipcRenderer.invoke('online:openChapter', manga, chapter, chapters),
  downloadOnlineChapter: (
    manga: OnlineMangaItem,
    chapter: OnlineChapter
  ): Promise<{ filePath: string; seriesDir: string; pageCount: number }> =>
    ipcRenderer.invoke('online:downloadChapter', manga, chapter),
  checkDownloadedOnlineChapters: (
    mangaTitle: string,
    chapters: Array<Pick<OnlineChapter, 'id' | 'chapter' | 'title'>>
  ): Promise<string[]> => ipcRenderer.invoke('online:checkDownloaded', mangaTitle, chapters),
  openOnlineDownloadsFolder: (): Promise<void> =>
    ipcRenderer.invoke('online:openDownloadsFolder'),
  getOnlineFavorites: (): Promise<OnlineFavorite[]> => ipcRenderer.invoke('onlineFavs:list'),
  toggleOnlineFavorite: (item: OnlineMangaItem): Promise<boolean> =>
    ipcRenderer.invoke('onlineFavs:toggle', item),
  getOnlineBookmarks: (): Promise<OnlineBookmark[]> => ipcRenderer.invoke('onlineBookmarks:list'),
  addOnlineBookmark: (input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    pageUrl: string | null;
    note?: string;
  }): Promise<OnlineBookmark> => ipcRenderer.invoke('onlineBookmarks:add', input),
  removeOnlineBookmark: (id: number): Promise<void> =>
    ipcRenderer.invoke('onlineBookmarks:remove', id),
  getOnlineHistory: (): Promise<OnlineHistoryEntry[]> => ipcRenderer.invoke('onlineHistory:list'),
  saveOnlineHistory: (input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    totalPages: number;
  }): Promise<void> => ipcRenderer.invoke('onlineHistory:save', input),
  removeOnlineHistory: (itemKey: string): Promise<void> =>
    ipcRenderer.invoke('onlineHistory:remove', itemKey),
  onOnlineDownloadProgress: (
    cb: (progress: { chapterId: string; current: number; total: number }) => void
  ): (() => void) => {
    const listener = (
      _e: Electron.IpcRendererEvent,
      p: { chapterId: string; current: number; total: number }
    ) => cb(p);
    ipcRenderer.on('online:downloadProgress', listener);
    return () => ipcRenderer.removeListener('online:downloadProgress', listener);
  },
  importDroppedPaths: (paths: string[]): Promise<{ addedLibraries: number; scanned: boolean }> =>
    ipcRenderer.invoke('libraries:importDroppedPaths', paths),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  // Events
  onScanProgress: (callback: (progress: ScanProgress) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, progress: ScanProgress) => callback(progress);
    ipcRenderer.on('scan:progress', handler);
    return () => ipcRenderer.removeListener('scan:progress', handler);
  },
  onLibraryChanged: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('library:changed', handler);
    return () => ipcRenderer.removeListener('library:changed', handler);
  },
  onThemeChanged: (callback: (info: { isDark: boolean; accentColor: string }) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: { isDark: boolean; accentColor: string }) =>
      callback(info);
    ipcRenderer.on('system:themeChanged', handler);
    return () => ipcRenderer.removeListener('system:themeChanged', handler);
  },
  onFullscreenChanged: (callback: (isFullscreen: boolean) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, fs: boolean) => callback(fs);
    ipcRenderer.on('window:fullscreenChanged', handler);
    return () => ipcRenderer.removeListener('window:fullscreenChanged', handler);
  },
};

contextBridge.exposeInMainWorld('tanko', api);

export type TankoApi = typeof api;
