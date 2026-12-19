export type ThemeMode = 'system' | 'dark' | 'light';
export type ReadingMode = 'single' | 'double' | 'webtoon';
export type ReadingDirection = 'rtl' | 'ltr';
export type FitMode = 'contain' | 'width' | 'height' | 'original';
export type ChapterFormat = 'folder' | 'cbz' | 'cbr' | 'cb7' | 'pdf';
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
  addedAt: number;
  updatedAt: number;
  lastReadAt: number | null;
  // Computed fields returned by DB queries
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
  // Progress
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
  // Joined fields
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
  onlineLanguage: 'prefer_en' | 'en' | 'all';
  appMode: 'local' | 'online';
  autoDetectNsfw: boolean;
  autoFetchMetadata: boolean;
  onboardingCompleted: boolean;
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

// ==================== ONLINE (AniList discovery + MangaDex reading) ====================

export type OnlineSource = 'anilist' | 'mangadex';
export type OnlineFeedSort = 'trending' | 'popular' | 'top_rated' | 'latest';

export interface OnlineMangaItem {
  key: string; // e.g., "al:30013" or "md:<uuid>"
  source: OnlineSource;
  anilistId?: number;
  mangadexId?: string;
  title: string;
  altTitles: string[];
  coverUrl: string | null;
  bannerUrl: string | null;
  synopsis: string;
  author: string;
  artist: string;
  year: number | null;
  status: PublicationStatus;
  rating: number | null; // 0-5 scale
  popularity: number | null;
  genres: string[];
  tags: string[];
  isNsfw: boolean;
  formatLabel: string; // e.g., Manga, Manhwa, Webtoon
}

export interface OnlineChapter {
  id: string; // MangaDex chapter UUID
  mangaId: string;
  title: string;
  chapter: string | null;
  volume: string | null;
  language: string; // e.g., "en", "es", "ja", "pt-br"
  pages: number;
  scanlationGroup: string;
  publishedAt: string | null;
}

export interface OnlineMangaDetail {
  item: OnlineMangaItem;
  mangadexId: string | null;
  chapters: OnlineChapter[];
  availableLanguages: string[];
  recommendations: OnlineMangaItem[];
}

export interface OnlineBrowseParams {
  source: OnlineSource;
  sort: OnlineFeedSort;
  query?: string;
  genre?: string;
  page?: number;
  perPage?: number;
  includeNsfw?: boolean;
  language?: string; // 'prefer_en' (default) | 'en' | 'all' | ISO code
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
