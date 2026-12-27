export type ThemeMode = 'system' | 'dark' | 'light';
export type ReadingMode = 'single' | 'double' | 'webtoon';
export type ReadingDirection = 'rtl' | 'ltr';
export type FitMode = 'contain' | 'width' | 'height' | 'original';
export type ChapterFormat = 'folder' | 'cbz' | 'cbr' | 'cb7' | 'pdf' | 'gdrive';
export type PublicationStatus = 'ongoing' | 'completed' | 'hiatus' | 'cancelled' | 'unknown';
export type ReadStatus = 'unread' | 'reading' | 'completed';

export interface LibraryFolder {
  id: number;
  path: string;
  name: string;
  isDemo: boolean;
  addedAt: number;
  lastScannedAt: number | null;
  seriesCount: number;
}

export interface Series {
  id: number;
  libraryId: number;
  title: string;
  sortTitle: string;
  path: string;
  author: string;
  artist: string;
  publisher: string;
  year: number | null;
  status: PublicationStatus;
  synopsis: string;
  genres: string[];
  tags: string[];
  rating: number | null;
  coverPath: string | null;
  customCover: boolean;
  isFavorite: boolean;
  isNsfw: boolean;
  nsfwChecked: boolean;
  metadataFetched: boolean;
  chaptersChecked: boolean;
  readingDirection: ReadingDirection | null;
  readingMode: ReadingMode | null;
  fitMode: FitMode | null;
  metadataSource?: string | null;
  externalId?: string | null;
  metadataManual?: boolean;
  altTitles?: string[];
  characters?: string[];
  language?: string;
  addedAt: number;
  updatedAt: number;
  lastReadAt: number | null;
  chapterCount: number;
  readChapterCount: number;
  totalPages: number;
  readPages: number;
  formats: ChapterFormat[];
  latestChapterId: number | null;
  resumeChapterId: number | null;
  resumePage: number;
  collectionIds: number[];
}

export interface Chapter {
  id: number;
  seriesId: number;
  title: string;
  number: number | null;
  volume: number | null;
  path: string;
  subKey: string;
  pageStart: number | null;
  pageEnd: number | null;
  format: ChapterFormat;
  pageCount: number;
  fileSize: number;
  sortOrder: number;
  coverPath: string | null;
  currentPage: number;
  scrollProgress: number;
  isCompleted: boolean;
  lastReadAt: number | null;
  addedAt: number;
}

export interface Bookmark {
  id: number;
  seriesId: number;
  chapterId: number;
  pageIndex: number;
  note: string;
  thumbnailPath: string | null;
  createdAt: number;
  seriesTitle: string;
  chapterTitle: string;
  chapterFormat: ChapterFormat;
  seriesCoverPath: string | null;
}

export interface Collection {
  id: number;
  name: string;
  description: string;
  accentColor: string;
  createdAt: number;
  seriesCount: number;
  coverPaths: string[];
}

export interface ChapterPageEntry {
  index: number;
  name: string;
  url: string;
  isPdf: boolean;
}

export interface ReaderStatePayload {
  series: Series;
  chapter: Chapter;
  chapters: Chapter[];
  pages: ChapterPageEntry[];
  bookmarks: Bookmark[];
}

export interface AppSettings {
  theme: ThemeMode;
  accentColor: string;
  useSystemAccent: boolean;
  defaultReadingMode: ReadingMode;
  defaultDirection: ReadingDirection;
  defaultFitMode: FitMode;
  doublePageOffsetCover: boolean;
  autoDetectWidePages: boolean;
  webtoonGap: number;
  webtoonMaxWidth: number;
  preloadCount: number;
  autoWatchFolders: boolean;
  hideHudOnOpen: boolean;
  showPageNumberOverlay: boolean;
  enableClickZones: boolean;
  smoothScrollWebtoon: boolean;
  readerBackground: 'theme' | 'black' | 'charcoal' | 'paper';
  brightness: number;
  contrast: number;
  warmth: number;
  grayscale: boolean;
  libraryViewMode: 'grid' | 'list';
  cardSize: 'compact' | 'medium' | 'large';
  showUnreadBadges: boolean;
  showNsfw: boolean;
  showOnlineNsfw: boolean;
  panicHotkey: string;
  panicRestoreNsfwReader: boolean;
  autoSlideIntervalSec: number;
  onlineLanguage: 'prefer_en' | 'en' | 'all';
  appMode: 'local' | 'online';
  autoDetectNsfw: boolean;
  autoFetchMetadata: boolean;
  onboardingCompleted: boolean;
  gdriveSyncIntervalMin: number;
  checkOnlineUpdatesOnStartup: boolean;
}

export interface ScanReport {
  libraryId?: number;
  libraryName: string;
  totalScanned: number;
  identified: number;
  metadataUpdated: number;
  newChapters: number;
  skippedUnchanged: number;
  unidentified: number;
  failed: number;
  durationMs: number;
  errors: string[];
  finishedAt: number;
}

export interface ScanProgress {
  phase: 'starting' | 'scanning' | 'covers' | 'done' | 'error';
  libraryId?: number;
  libraryName?: string;
  current: number;
  total: number;
  item?: string;
  error?: string;
}

export interface SeriesMetadataUpdate {
  title?: string;
  sortTitle?: string;
  author?: string;
  artist?: string;
  publisher?: string;
  year?: number | null;
  status?: PublicationStatus;
  synopsis?: string;
  genres?: string[];
  tags?: string[];
  rating?: number | null;
  isFavorite?: boolean;
  isNsfw?: boolean;
  nsfwChecked?: boolean;
  readingDirection?: ReadingDirection | null;
  readingMode?: ReadingMode | null;
  fitMode?: FitMode | null;
}

export interface CacheBreakdown {
  coversBytes: number;
  thumbsBytes: number;
  gdriveBytes: number;
  totalBytes: number;
}

export interface OnlineSourceHealth {
  id: string;
  name: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
}

export interface OnlineFollowUpdateItem {
  itemKey: string;
  item: OnlineMangaItem;
  latestChapter: string | null;
  latestTitle: string;
  chapterCount: number;
  previousCount: number;
  newChapters: number;
}

export interface LibraryStats {
  totalSeries: number;
  totalChapters: number;
  inProgressSeries: number;
  completedSeries: number;
  totalBookmarks: number;
  totalFavorites: number;
  cacheSizeBytes: number;
  dbSizeBytes: number;
}

export type OnlineSource = 'anilist' | 'mangadex' | 'comick' | 'weebcentral' | 'mangapill' | 'nhentai';
export type OnlineFeedSort = 'trending' | 'popular' | 'top_rated' | 'latest';

export interface OnlineMangaItem {
  key: string;
  source: OnlineSource;
  anilistId?: number;
  mangadexId?: string;
  sourceId?: string;
  title: string;
  altTitles: string[];
  coverUrl: string | null;
  bannerUrl: string | null;
  synopsis: string;
  author: string;
  artist: string;
  year: number | null;
  status: PublicationStatus;
  rating: number | null;
  popularity: number | null;
  genres: string[];
  tags: string[];
  isNsfw: boolean;
  formatLabel: string;
}

export interface OnlineChapter {
  id: string;
  mangaId: string;
  title: string;
  chapter: string | null;
  volume: string | null;
  language: string;
  pages: number;
  scanlationGroup: string;
  publishedAt: string | null;
}

export interface OnlineMangaRelation {
  relationLabel: 'Prequel' | 'Sequel' | string;
  item: OnlineMangaItem;
}

export interface OnlineChapterSourceOption {
  source: string;
  label: string;
  chapters: OnlineChapter[];
  availableLanguages: string[];
}

export interface OnlineMangaDetail {
  item: OnlineMangaItem;
  mangadexId: string | null;
  sourceUrl?: string | null;
  chapters: OnlineChapter[];
  availableLanguages: string[];
  recommendations: OnlineMangaItem[];
  relations?: OnlineMangaRelation[];
  sameCreator?: OnlineMangaItem[];
  chapterSources?: OnlineChapterSourceOption[];
  activeChapterSource?: string | null;
}

export interface OnlineBrowseParams {
  source: OnlineSource;
  sort: OnlineFeedSort;
  query?: string;
  genre?: string;
  page?: number;
  perPage?: number;
  includeNsfw?: boolean;
  language?: string;
}

export interface OnlineBrowseResult {
  items: OnlineMangaItem[];
  page: number;
  hasNextPage: boolean;
}

export interface OnlineReaderPayload {
  manga: OnlineMangaItem;
  chapter: OnlineChapter;
  chapters: OnlineChapter[];
  pages: Array<{ index: number; name: string; url: string }>;
}

export interface OnlineFavorite {
  itemKey: string;
  isNsfw: boolean;
  item: OnlineMangaItem;
  addedAt: number;
}

export interface OnlineFollowImportResult {
  cancelled: boolean;
  totalRows: number;
  importedCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  errorCount: number;
  importedTitles: string[];
  duplicateTitles: string[];
  unmatchedTitles: string[];
  errors: string[];
}

export interface OnlineFollowExportResult {
  path: string;
  count: number;
}

export interface OnlineBookmark {
  id: number;
  itemKey: string;
  chapterId: string;
  chapterLabel: string;
  pageIndex: number;
  isNsfw: boolean;
  pageUrl: string | null;
  note: string;
  manga: OnlineMangaItem;
  chapter: OnlineChapter;
  chapters: OnlineChapter[];
  createdAt: number;
}

export interface OnlineHistoryEntry {
  itemKey: string;
  chapterId: string;
  chapterLabel: string;
  pageIndex: number;
  totalPages: number;
  isNsfw: boolean;
  manga: OnlineMangaItem;
  chapter: OnlineChapter;
  chapters: OnlineChapter[];
  lastReadAt: number;
}

export interface SystemInfo {
  isDark: boolean;
  accentColor: string;
  platform: string;
  appVersion: string;
  demoLibraryAvailable: boolean;
  demoLibraryPath: string | null;
}

export interface AkashaApi {
  getSystemInfo: () => Promise<SystemInfo>;
  setTitleBarTheme: (isDark: boolean) => Promise<void>;
  toggleFullscreen: () => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
  revealInExplorer: (targetPath: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  pickFolder: () => Promise<string | null>;
  pickImageFile: () => Promise<string | null>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  getLibraries: () => Promise<LibraryFolder[]>;
  addLibrary: (folderPath: string, name?: string) => Promise<LibraryFolder>;
  addExternalLibrary: (urlOrId: string, name?: string) => Promise<LibraryFolder>;
  removeLibrary: (id: number) => Promise<void>;
  scanAllLibraries: (forceCovers?: boolean) => Promise<void>;
  scanLibrary: (id: number, forceCovers?: boolean) => Promise<void>;
  getScanReports: (limit?: number) => Promise<ScanReport[]>;
  addDemoLibrary: () => Promise<LibraryFolder | null>;
  removeDemoLibrary: () => Promise<void>;
  getAllSeries: () => Promise<Series[]>;
  getSeriesById: (id: number) => Promise<Series | null>;
  updateSeriesMetadata: (id: number, patch: SeriesMetadataUpdate) => Promise<Series | null>;
  toggleFavorite: (id: number) => Promise<Series | null>;
  toggleNsfw: (id: number) => Promise<Series | null>;
  autoScanNsfw: () => Promise<{ scanned: number; flagged: number }>;
  setSeriesNsfwResult: (seriesId: number, isNsfw: boolean) => Promise<void>;
  markSeriesNsfwChecked: (seriesId: number) => Promise<void>;
  resetAllNsfwChecked: () => Promise<void>;
  previewOnlineMetadata: (
    queryTitle: string,
    filePath?: string,
    isNsfw?: boolean
  ) => Promise<{
    ok: boolean;
    source?: 'nhentai' | 'anilist' | 'mangadex';
    matchedTitle?: string;
    metadata?: SeriesMetadataUpdate;
    message?: string;
  }>;
  fetchSeriesMetadata: (
    seriesId: number,
    force?: boolean,
    silent?: boolean
  ) => Promise<{
    ok: boolean;
    source?: 'nhentai' | 'anilist' | 'mangadex';
    matchedTitle?: string;
    metadata?: SeriesMetadataUpdate;
    message?: string;
    series?: Series | null;
  }>;
  resetMissingMetadataFetched: () => Promise<void>;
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
  ) => Promise<Chapter[]>;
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
  ) => Promise<Chapter[]>;
  getCompoundGalleryParts: (
    titleOrPath: string
  ) => Promise<Array<{ id: number; title: string; numPages: number }> | null>;
  setSeriesChaptersChecked: (seriesId: number, checked?: boolean) => Promise<void>;
  resetMissingChaptersChecked: () => Promise<void>;
  setSeriesCoverFromFile: (seriesId: number, imagePath: string) => Promise<string | null>;
  setSeriesCoverFromChapterPage: (
    seriesId: number,
    chapterId: number,
    pageIndex: number
  ) => Promise<string | null>;
  setSeriesCoverFromDataUrl: (
    seriesId: number,
    dataUrl: string,
    custom?: boolean,
    silent?: boolean
  ) => Promise<string | null>;
  resetSeriesCover: (seriesId: number) => Promise<string | null>;
  markSeriesRead: (seriesId: number, isCompleted: boolean) => Promise<void>;
  clearSeriesReadHistory: (seriesId: number) => Promise<void>;
  deleteLocalSeries: (seriesId: number) => Promise<void>;
  getChaptersBySeries: (seriesId: number) => Promise<Chapter[]>;
  openChapterReader: (chapterId: number) => Promise<ReaderStatePayload | null>;
  saveReadingProgress: (input: {
    chapterId: number;
    currentPage: number;
    scrollProgress?: number;
    isCompleted?: boolean;
  }) => Promise<void>;
  updateChapterPageCount: (chapterId: number, pageCount: number) => Promise<void>;
  updateChapterCoverFromDataUrl: (chapterId: number, dataUrl: string) => Promise<string | null>;
  markChapterRead: (chapterId: number, isCompleted: boolean) => Promise<void>;
  getBookmarks: (seriesId?: number) => Promise<Bookmark[]>;
  addBookmark: (input: {
    seriesId: number;
    chapterId: number;
    pageIndex: number;
    note?: string;
    thumbDataUrl?: string;
  }) => Promise<Bookmark>;
  updateBookmarkNote: (id: number, note: string) => Promise<void>;
  removeBookmark: (id: number) => Promise<void>;
  getCollections: () => Promise<Collection[]>;
  createCollection: (name: string, description?: string, accentColor?: string) => Promise<Collection>;
  updateCollection: (
    id: number,
    name: string,
    description?: string,
    accentColor?: string
  ) => Promise<Collection | null>;
  deleteCollection: (id: number) => Promise<void>;
  setSeriesCollections: (seriesId: number, collectionIds: number[]) => Promise<void>;
  toggleSeriesInCollection: (collectionId: number, seriesId: number) => Promise<boolean>;
  getStats: () => Promise<LibraryStats>;
  clearCache: () => Promise<void>;
  getCacheBreakdown: () => Promise<CacheBreakdown>;
  clearCacheScope: (scope: 'covers' | 'thumbs' | 'gdrive' | 'all') => Promise<CacheBreakdown>;
  clearGdriveStreamCache: () => Promise<void>;
  rebuildCovers: () => Promise<void>;
  coverExists: (filePath: string | null) => Promise<boolean>;
  getOnlineGenres: () => Promise<string[]>;
  checkOnlineSourcesHealth: () => Promise<OnlineSourceHealth[]>;
  checkOnlineFollowUpdates: (includeNsfw?: boolean) => Promise<OnlineFollowUpdateItem[]>;
  browseOnline: (params: OnlineBrowseParams) => Promise<OnlineBrowseResult>;
  getOnlineMangaDetail: (item: OnlineMangaItem, includeNsfw?: boolean) => Promise<OnlineMangaDetail>;
  openOnlineChapter: (
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: OnlineChapter[]
  ) => Promise<OnlineReaderPayload | null>;
  downloadOnlineChapter: (
    manga: OnlineMangaItem,
    chapter: OnlineChapter
  ) => Promise<{ filePath: string; seriesDir: string; pageCount: number }>;
  checkDownloadedOnlineChapters: (
    mangaTitle: string,
    chapters: Array<Pick<OnlineChapter, 'id' | 'chapter' | 'title'>>
  ) => Promise<string[]>;
  openOnlineDownloadsFolder: () => Promise<void>;
  getOnlineFavorites: () => Promise<OnlineFavorite[]>;
  toggleOnlineFavorite: (item: OnlineMangaItem) => Promise<boolean>;
  importOnlineFollowList: (filePath?: string) => Promise<OnlineFollowImportResult>;
  exportOnlineFollowList: (format: 'csv' | 'xml') => Promise<OnlineFollowExportResult | null>;
  getOnlineBookmarks: () => Promise<OnlineBookmark[]>;
  addOnlineBookmark: (input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    pageUrl: string | null;
    note?: string;
  }) => Promise<OnlineBookmark>;
  removeOnlineBookmark: (id: number) => Promise<void>;
  getOnlineHistory: () => Promise<OnlineHistoryEntry[]>;
  saveOnlineHistory: (input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    totalPages: number;
  }) => Promise<void>;
  removeOnlineHistory: (itemKey: string) => Promise<void>;
  onOnlineDownloadProgress: (
    cb: (progress: { chapterId: string; current: number; total: number }) => void
  ) => () => void;
  importDroppedPaths: (paths: string[]) => Promise<{ addedLibraries: number; scanned: boolean }>;
  getPathForFile: (file: File) => string;
  onScanProgress: (callback: (progress: ScanProgress) => void) => () => void;
  onLibraryChanged: (callback: () => void) => () => void;
  onThemeChanged: (callback: (info: { isDark: boolean; accentColor: string }) => void) => () => void;
  onFullscreenChanged: (callback: (isFullscreen: boolean) => void) => () => void;
}

export type NavRoute =
  | 'home'
  | 'library'
  | 'collections'
  | 'favorites'
  | 'bookmarks'
  | 'settings';

export type OnlineNavRoute =
  | 'home'
  | 'browse'
  | 'favorites'
  | 'bookmarks'
  | 'settings';

declare global {
  interface Window {
    akasha: AkashaApi;
  }
}
