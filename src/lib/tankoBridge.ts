import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { TankoApi } from './types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function initTankoBridge(): void {
  if (typeof window === 'undefined') return;
  if (window.tanko) return;
  if (!isTauriRuntime()) return;

  const api: TankoApi = {
    // System & Window
    getSystemInfo: () => invoke('system_get_info'),
    setTitleBarTheme: (isDark: boolean) => invoke('window_set_title_bar_theme', { isDark }),
    toggleFullscreen: () => invoke('window_toggle_fullscreen'),
    isFullscreen: () => invoke('window_is_fullscreen'),
    revealInExplorer: (targetPath: string) => invoke('shell_reveal', { targetPath }),
    openExternal: (url: string) => invoke('shell_open_external', { url }),

    // Dialogs
    pickFolder: () => invoke('dialog_pick_folder'),
    pickImageFile: () => invoke('dialog_pick_image_file'),

    // Settings
    getSettings: () => invoke('settings_get'),
    updateSettings: (patch) => invoke('settings_update', { patch }),

    // Libraries
    getLibraries: () => invoke('libraries_list'),
    addLibrary: (folderPath, name) => invoke('libraries_add', { folderPath, name }),
    removeLibrary: (id) => invoke('libraries_remove', { id }),
    scanAllLibraries: (forceCovers = false) => invoke('libraries_scan_all', { forceCovers }),
    scanLibrary: (id, forceCovers = false) => invoke('libraries_scan_one', { id, forceCovers }),
    addDemoLibrary: () => invoke('libraries_add_demo'),
    removeDemoLibrary: () => invoke('libraries_remove_demo'),

    // Series
    getAllSeries: () => invoke('series_list'),
    getSeriesById: (id) => invoke('series_get', { id }),
    updateSeriesMetadata: (id, patch) => invoke('series_update_metadata', { id, patch }),
    toggleFavorite: (id) => invoke('series_toggle_favorite', { id }),
    toggleNsfw: (id) => invoke('series_toggle_nsfw', { id }),
    autoScanNsfw: () => invoke('nsfw_auto_scan'),
    setSeriesNsfwResult: (seriesId, isNsfw) => invoke('nsfw_set_result', { seriesId, isNsfw }),
    markSeriesNsfwChecked: (seriesId) => invoke('nsfw_mark_checked', { seriesId }),
    resetAllNsfwChecked: () => invoke('nsfw_reset_checked'),
    previewOnlineMetadata: (queryTitle, filePath, isNsfw) =>
      invoke('metadata_preview', { queryTitle, filePath, isNsfw }),
    fetchSeriesMetadata: (seriesId, force = false, silent = false) =>
      invoke('metadata_fetch_for_series', { seriesId, force, silent }),
    resetMissingMetadataFetched: () => invoke('metadata_reset_missing'),
    splitPdfChapters: (parentChapterId, splits) =>
      invoke('chapters_split_pdf', { parentChapterId, splits }),
    splitGenericChapters: (parentChapterId, splits) =>
      invoke('chapters_split_generic', { parentChapterId, splits }),
    getCompoundGalleryParts: (titleOrPath) =>
      invoke('chapters_get_compound_parts', { titleOrPath }),
    setSeriesChaptersChecked: (seriesId, checked = true) =>
      invoke('series_set_chapters_checked', { seriesId, checked }),
    resetMissingChaptersChecked: () => invoke('series_reset_missing_chapters_checked'),
    setSeriesCoverFromFile: (seriesId, imagePath) =>
      invoke('series_set_cover_from_file', { seriesId, imagePath }),
    setSeriesCoverFromChapterPage: (seriesId, chapterId, pageIndex) =>
      invoke('series_set_cover_from_chapter_page', { seriesId, chapterId, pageIndex }),
    setSeriesCoverFromDataUrl: (seriesId, dataUrl, custom = false, silent = false) =>
      invoke('series_set_cover_from_data_url', { seriesId, dataUrl, custom, silent }),
    resetSeriesCover: (seriesId) => invoke('series_reset_cover', { seriesId }),
    markSeriesRead: (seriesId, isCompleted) =>
      invoke('series_mark_read', { seriesId, isCompleted }),

    // Chapters & Reader
    getChaptersBySeries: (seriesId) => invoke('chapters_by_series', { seriesId }),
    openChapterReader: (chapterId) => invoke('reader_open_chapter', { chapterId }),
    saveReadingProgress: (input) => invoke('reader_save_progress', { input }),
    updateChapterPageCount: (chapterId, pageCount) =>
      invoke('chapters_update_page_count', { chapterId, pageCount }),
    updateChapterCoverFromDataUrl: (chapterId, dataUrl) =>
      invoke('chapters_update_cover_from_data_url', { chapterId, dataUrl }),
    markChapterRead: (chapterId, isCompleted) =>
      invoke('chapters_mark_read', { chapterId, isCompleted }),

    // Bookmarks
    getBookmarks: (seriesId) => invoke('bookmarks_list', { seriesId }),
    addBookmark: (input) => invoke('bookmarks_add', { input }),
    updateBookmarkNote: (id, note) => invoke('bookmarks_update_note', { id, note }),
    removeBookmark: (id) => invoke('bookmarks_remove', { id }),

    // Collections
    getCollections: () => invoke('collections_list'),
    createCollection: (name, description, accentColor) =>
      invoke('collections_create', { name, description, accentColor }),
    updateCollection: (id, name, description, accentColor) =>
      invoke('collections_update', { id, name, description, accentColor }),
    deleteCollection: (id) => invoke('collections_delete', { id }),
    setSeriesCollections: (seriesId, collectionIds) =>
      invoke('collections_set_series', { seriesId, collectionIds }),
    toggleSeriesInCollection: (collectionId, seriesId) =>
      invoke('collections_toggle_series', { collectionId, seriesId }),

    // Maintenance & Stats
    getStats: () => invoke('stats_get'),
    clearCache: () => invoke('cache_clear'),
    rebuildCovers: () => invoke('cache_rebuild_covers'),
    coverExists: (filePath) => invoke('series_cover_exists', { filePath }),

    // Online
    getOnlineGenres: () => invoke('online_get_genres'),
    browseOnline: (params) => invoke('online_browse', { params }),
    getOnlineMangaDetail: (item, includeNsfw = false) =>
      invoke('online_detail', { item, includeNsfw }),
    openOnlineChapter: (manga, chapter, chapters) =>
      invoke('online_open_chapter', { manga, chapter, chapters }),
    downloadOnlineChapter: (manga, chapter) =>
      invoke('online_download_chapter', { manga, chapter }),
    checkDownloadedOnlineChapters: (mangaTitle, chapters) =>
      invoke('online_check_downloaded', { mangaTitle, chapters }),
    openOnlineDownloadsFolder: () => invoke('online_open_downloads_folder'),
    getOnlineFavorites: () => invoke('online_favs_list'),
    toggleOnlineFavorite: (item) => invoke('online_favs_toggle', { item }),
    getOnlineBookmarks: () => invoke('online_bookmarks_list'),
    addOnlineBookmark: (input) => invoke('online_bookmarks_add', { input }),
    removeOnlineBookmark: (id) => invoke('online_bookmarks_remove', { id }),
    getOnlineHistory: () => invoke('online_history_list'),
    saveOnlineHistory: (input) => invoke('online_history_save', { input }),
    removeOnlineHistory: (itemKey) => invoke('online_history_remove', { itemKey }),

    onOnlineDownloadProgress: (cb) => {
      let unlisten: (() => void) | null = null;
      let active = true;
      listen<{ chapterId: string; current: number; total: number }>(
        'online:downloadProgress',
        (ev) => cb(ev.payload)
      ).then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });
      return () => {
        active = false;
        unlisten?.();
      };
    },
    importDroppedPaths: (paths) => invoke('libraries_import_dropped_paths', { paths }),
    getPathForFile: (_file) => '',

    // Events
    onScanProgress: (callback) => {
      let unlisten: (() => void) | null = null;
      let active = true;
      listen<Parameters<typeof callback>[0]>('scan:progress', (ev) => callback(ev.payload)).then(
        (fn) => {
          if (active) unlisten = fn;
          else fn();
        }
      );
      return () => {
        active = false;
        unlisten?.();
      };
    },
    onLibraryChanged: (callback) => {
      let unlisten: (() => void) | null = null;
      let active = true;
      listen('library:changed', () => callback()).then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });
      return () => {
        active = false;
        unlisten?.();
      };
    },
    onThemeChanged: (callback) => {
      let unlisten: (() => void) | null = null;
      let active = true;
      listen<Parameters<typeof callback>[0]>('system:themeChanged', (ev) =>
        callback(ev.payload)
      ).then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });
      return () => {
        active = false;
        unlisten?.();
      };
    },
    onFullscreenChanged: (callback) => {
      let unlisten: (() => void) | null = null;
      let active = true;
      listen<boolean>('window:fullscreenChanged', (ev) => callback(ev.payload)).then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });
      return () => {
        active = false;
        unlisten?.();
      };
    },
  };

  window.tanko = api;
}
