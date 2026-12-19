export type {
  AppSettings,
  Bookmark,
  Chapter,
  ChapterFormat,
  ChapterPageEntry,
  Collection,
  FitMode,
  LibraryFolder,
  LibraryStats,
  OnlineBookmark,
  OnlineBrowseParams,
  OnlineBrowseResult,
  OnlineChapter,
  OnlineFavorite,
  OnlineFeedSort,
  OnlineHistoryEntry,
  OnlineMangaDetail,
  OnlineMangaItem,
  OnlineReaderPayload,
  OnlineSource,
  PublicationStatus,
  ReadingDirection,
  ReadingMode,
  ReaderStatePayload,
  ReadStatus,
  ScanProgress,
  Series,
  SeriesMetadataUpdate,
  ThemeMode,
} from '../../electron/types';

export type { SystemInfo, TankoApi } from '../../electron/preload';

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
    tanko: import('../../electron/preload').TankoApi;
  }
}
