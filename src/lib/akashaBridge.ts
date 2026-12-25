import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AkashaApi } from './types';

/** Real file-system paths of the items in the drag currently over the window, keyed by File name. */
const droppedPaths = new Set<string>();

/**
 * Electron honours `-webkit-app-region: drag` natively. Here the same CSS regions (title bar,
 * reader HUD) are made draggable by starting a native window drag on mouse down; double click
 * toggles maximize, exactly like a real title bar.
 */
function installWindowDragging(): void {
  const NO_DRAG =
    '.app-titlebar-no-drag, .reader-hud-btn, .window-controls, button, a, input, select, textarea, [role="button"], [contenteditable="true"]';
  const DRAG = '.app-titlebar, .reader-hud-top';

  const regionOf = (el: Element): 'drag' | 'no-drag' | null => {
    const style = getComputedStyle(el);
    const declared = (
      style.getPropertyValue('-webkit-app-region') || style.getPropertyValue('app-region')
    ).trim();
    if (declared === 'drag' || declared === 'no-drag') return declared;
    if (el.matches(NO_DRAG)) return 'no-drag';
    if (el.matches(DRAG)) return 'drag';
    return null;
  };

  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    let region: 'drag' | 'no-drag' | null = null;
    for (let el: Element | null = e.target; el && !region; el = el.parentElement) {
      region = regionOf(el);
    }
    if (region !== 'drag') return;
    e.preventDefault();
    if (e.detail === 2) {
      void invoke('window_toggle_maximize');
    } else {
      void getCurrentWindow().startDragging();
    }
  });
}

/**
 * The webview reports OS file drags through Tauri instead of HTML5 drag events. Re-dispatch them
 * as the DOM events the app already listens for, carrying placeholder File objects whose names are
 * the real paths (resolved again by getPathForFile).
 */
function installFileDropForwarding(): void {
  const makeEvent = (type: string, paths: string[]): DragEvent => {
    const dataTransfer = new DataTransfer();
    for (const p of paths) dataTransfer.items.add(new File([], p));
    return new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true });
  };

  void getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === 'enter') {
      droppedPaths.clear();
      for (const p of payload.paths) droppedPaths.add(p);
      window.dispatchEvent(makeEvent('dragenter', payload.paths));
    } else if (payload.type === 'drop') {
      for (const p of payload.paths) droppedPaths.add(p);
      window.dispatchEvent(makeEvent('drop', payload.paths));
    } else if (payload.type === 'leave') {
      droppedPaths.clear();
      window.dispatchEvent(makeEvent('dragleave', []));
    }
  });
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function initAkashaBridge(): void {
  if (typeof window === 'undefined') return;
  if (window.akasha) return;
  if (!isTauriRuntime()) return;

  const api: AkashaApi = {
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
    addExternalLibrary: (urlOrId, name) => invoke('libraries_add_gdrive', { urlOrId, name }),
    removeLibrary: (id) => invoke('libraries_remove', { id }),
    scanAllLibraries: (forceCovers = false) => invoke('libraries_scan_all', { forceCovers }),
    scanLibrary: (id, forceCovers = false) => invoke('libraries_scan_one', { id, forceCovers }),
    getScanReports: (limit = 10) => invoke('scan_get_reports', { limit }),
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
    clearSeriesReadHistory: (seriesId) =>
      invoke('series_clear_read_history', { seriesId }),
    deleteLocalSeries: (seriesId) =>
      invoke('series_delete_local', { seriesId }),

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
    getCacheBreakdown: () => invoke('cache_get_breakdown'),
    clearCacheScope: (scope) => invoke('cache_clear_scope', { scope }),
    rebuildCovers: () => invoke('cache_rebuild_covers'),
    coverExists: (filePath) => invoke('series_cover_exists', { filePath }),

    // Online
    getOnlineGenres: () => invoke('online_get_genres'),
    checkOnlineSourcesHealth: () => invoke('online_check_sources_health'),
    checkOnlineFollowUpdates: (includeNsfw = false) =>
      invoke('online_check_follow_updates', { includeNsfw }),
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
    importOnlineFollowList: (filePath) => invoke('online_favs_import', { filePath }),
    exportOnlineFollowList: (format) => invoke('online_favs_export', { format }),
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
    getPathForFile: (file) => (droppedPaths.has(file.name) ? file.name : ''),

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

  window.akasha = api;
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  if (!isAndroid) {
    installWindowDragging();
    installFileDropForwarding();
  }
}
