import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { hexToRgbString } from '@/lib/api';
import {
  extractPdfChapterSplits,
  extractPdfCoverAndCount,
  releaseCachedPdfDocument,
} from '@/lib/pdf';
import { analyzeSeriesContentForNsfw } from '@/lib/nsfwVisual';
import { detectVisualChaptersForChapter } from '@/lib/chapterDetect';
import type {
  AppSettings,
  Bookmark,
  Collection,
  LibraryFolder,
  LibraryStats,
  NavRoute,
  OnlineBookmark,
  OnlineChapter,
  OnlineFavorite,
  OnlineFollowUpdateItem,
  OnlineHistoryEntry,
  OnlineMangaItem,
  OnlineNavRoute,
  ScanProgress,
  Series,
  SystemInfo,
} from '@/lib/types';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

export interface ContextMenuState {
  x: number;
  y: number;
  series: Series;
}

export interface OnlineContextMenuState {
  x: number;
  y: number;
  item: OnlineMangaItem;
}

interface AppContextValue {
  ready: boolean;
  systemInfo: SystemInfo | null;
  settings: AppSettings | null;
  resolvedTheme: 'dark' | 'light';
  route: NavRoute;
  setRoute: (route: NavRoute) => void;
  onlineRoute: OnlineNavRoute;
  setOnlineRoute: (route: OnlineNavRoute) => void;
  selectedSeriesId: number | null;
  openSeries: (id: number) => void;
  selectedCollectionId: number | null;
  openCollection: (id: number | null) => void;
  appMode: 'local' | 'online';
  setAppMode: (mode: 'local' | 'online') => void;
  selectedOnlineItem: OnlineMangaItem | null;
  openOnlineSeries: (item: OnlineMangaItem) => void;
  closeOnlineSeries: () => void;
  activeOnlineReader: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    initialPage?: number;
  } | null;
  openOnlineReader: (
    manga: OnlineMangaItem,
    chapter: OnlineChapter,
    chapters: OnlineChapter[],
    initialPage?: number
  ) => void;
  closeOnlineReader: () => void;
  onlineFavorites: OnlineFavorite[];
  onlineBookmarks: OnlineBookmark[];
  onlineHistory: OnlineHistoryEntry[];
  onlineUpdates: OnlineFollowUpdateItem[];
  checkingOnlineUpdates: boolean;
  checkOnlineFollowUpdates: () => Promise<void>;
  isOnlineFavorite: (itemKey: string) => boolean;
  toggleOnlineFavorite: (item: OnlineMangaItem) => Promise<void>;
  refreshOnlineFavorites: () => Promise<void>;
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
  saveOnlineProgress: (input: {
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    chapterLabel: string;
    pageIndex: number;
    totalPages: number;
  }) => Promise<void>;
  removeOnlineHistory: (itemKey: string) => Promise<void>;
  onlineHomeFeeds: {
    trending: OnlineMangaItem[];
    popular: OnlineMangaItem[];
    latest: OnlineMangaItem[];
  } | null;
  onlineHomeLoading: boolean;
  loadOnlineHomeFeeds: (force?: boolean) => Promise<void>;
  goBack: () => void;
  canGoBack: boolean;
  activeReaderChapter: { chapterId: number; initialPage?: number } | null;
  openReader: (chapterId: number, initialPage?: number) => void;
  closeReader: () => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  libraries: LibraryFolder[];
  series: Series[];
  allSeries: Series[];
  nsfwCount: number;
  collections: Collection[];
  bookmarks: Bookmark[];
  stats: LibraryStats | null;
  scanProgress: ScanProgress | null;
  isScanning: boolean;
  refreshAll: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  addLibraryFolder: () => Promise<void>;
  scanAllLibraries: (forceCovers?: boolean) => Promise<void>;
  toggleFavorite: (seriesId: number) => Promise<void>;
  toggleNsfw: (seriesId: number) => Promise<void>;
  toggleShowNsfw: () => Promise<void>;
  toggleShowOnlineNsfw: () => Promise<void>;
  nsfwScanStatus: { current: number; total: number } | null;
  runDeepNsfwScan: () => Promise<void>;
  metadataFetchStatus: { current: number; total: number } | null;
  chapterScanStatus: { current: number; total: number } | null;
  fetchSeriesMetadata: (seriesId: number, force?: boolean) => Promise<void>;
  runBatchMetadataFetch: () => Promise<void>;
  detectChaptersForSeries: (
    seriesId: number,
    onProgress?: (current: number, total: number) => void
  ) => Promise<number>;
  toast: (text: string, tone?: ToastMessage['tone']) => void;
  toasts: ToastMessage[];
  dismissToast: (id: number) => void;
  contextMenu: ContextMenuState | null;
  openContextMenu: (e: React.MouseEvent, series: Series) => void;
  closeContextMenu: () => void;
  onlineContextMenu: OnlineContextMenuState | null;
  openOnlineContextMenu: (e: React.MouseEvent, item: OnlineMangaItem) => void;
  editingSeries: Series | null;
  setEditingSeries: (s: Series | null) => void;
  collectionModalSeries: Series | null;
  setCollectionModalSeries: (s: Series | null) => void;
  showShortcuts: boolean;
  setShowShortcuts: (show: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sysIsDark, setSysIsDark] = useState(true);
  const [sysAccent, setSysAccent] = useState('#3B82F6');

  const [route, setRouteRaw] = useState<NavRoute>('home');
  const [onlineRoute, setOnlineRouteRaw] = useState<OnlineNavRoute>('home');
  const [selectedSeriesId, setSelectedSeriesId] = useState<number | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);
  const [selectedOnlineItem, setSelectedOnlineItem] = useState<OnlineMangaItem | null>(null);
  const [activeOnlineReader, setActiveOnlineReader] = useState<{
    manga: OnlineMangaItem;
    chapter: OnlineChapter;
    chapters: OnlineChapter[];
    initialPage?: number;
  } | null>(null);
  const [activeReaderChapter, setActiveReaderChapter] = useState<{
    chapterId: number;
    initialPage?: number;
  } | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [localSearchQuery, setLocalSearchQuery] = useState('');
  const [onlineSearchQuery, setOnlineSearchQuery] = useState('');

  const [libraries, setLibraries] = useState<LibraryFolder[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [onlineFavoritesRaw, setOnlineFavoritesRaw] = useState<OnlineFavorite[]>([]);
  const [onlineBookmarksRaw, setOnlineBookmarksRaw] = useState<OnlineBookmark[]>([]);
  const [onlineHistoryRaw, setOnlineHistoryRaw] = useState<OnlineHistoryEntry[]>([]);
  const [onlineUpdates, setOnlineUpdates] = useState<OnlineFollowUpdateItem[]>([]);
  const [checkingOnlineUpdates, setCheckingOnlineUpdates] = useState(false);
  const [onlineHomeFeeds, setOnlineHomeFeeds] = useState<{
    trending: OnlineMangaItem[];
    popular: OnlineMangaItem[];
    latest: OnlineMangaItem[];
  } | null>(null);
  const [onlineHomeLoading, setOnlineHomeLoading] = useState(false);
  const onlineHomeCacheMetaRef = useRef<{ key: string; fetchedAt: number } | null>(null);
  const savedNsfwSessionRef = useRef<
    | { kind: 'local'; seriesId: number; chapterId: number; page: number; title: string }
    | {
        kind: 'online';
        manga: OnlineMangaItem;
        chapter: OnlineChapter;
        chapters: OnlineChapter[];
        pageIndex: number;
      }
    | null
  >(null);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [onlineContextMenu, setOnlineContextMenu] = useState<OnlineContextMenuState | null>(null);
  const [editingSeries, setEditingSeries] = useState<Series | null>(null);
  const [collectionModalSeries, setCollectionModalSeries] = useState<Series | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const pdfAttemptsRef = useRef(new Map<number, number>());
  const pdfHydratingRef = useRef(false);
  const pdfPendingListRef = useRef<Series[] | null>(null);
  const activeReaderIdRef = useRef<number | null>(null);
  const nsfwScanningRef = useRef(false);
  const nsfwPendingRef = useRef<Series[] | null>(null);
  const autoDetectNsfwRef = useRef(true);
  const autoFetchMetaRef = useRef(true);
  const appModeRef = useRef<'local' | 'online'>('local');
  const metaFetchingRef = useRef(false);
  const metaPendingRef = useRef<Series[] | null>(null);
  const chapterScanningRef = useRef(false);
  const chapterPendingRef = useRef<Series[] | null>(null);
  const [nsfwScanStatus, setNsfwScanStatus] = useState<{ current: number; total: number } | null>(null);
  const [metadataFetchStatus, setMetadataFetchStatus] = useState<{ current: number; total: number } | null>(null);
  const [chapterScanStatus, setChapterScanStatus] = useState<{ current: number; total: number } | null>(null);

  useEffect(() => {
    autoDetectNsfwRef.current = settings?.autoDetectNsfw ?? true;
    autoFetchMetaRef.current = settings?.autoFetchMetadata ?? true;
    appModeRef.current = settings?.appMode ?? 'local';
  }, [settings?.autoDetectNsfw, settings?.autoFetchMetadata, settings?.appMode]);

  useEffect(() => {
    activeReaderIdRef.current = activeReaderChapter?.chapterId ?? null;
  }, [activeReaderChapter]);

  const toast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev, { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const hydratePdfMetadata = useCallback(async (seriesList: Series[]) => {
    if (pdfHydratingRef.current) {
      pdfPendingListRef.current = seriesList;
      return;
    }
    pdfHydratingRef.current = true;
    let changed = false;

    try {
      const pdfSeries = seriesList.filter((s) => s.formats.includes('pdf'));
      for (const s of pdfSeries) {
        let chs;
        try {
          chs = await window.akasha.getChaptersBySeries(s.id);
        } catch {
          continue;
        }
        const seriesCoverOk = s.coverPath ? await window.akasha.coverExists(s.coverPath) : false;

        for (let i = 0; i < chs.length; i++) {
          const ch = chs[i];
          if (ch.format !== 'pdf') continue;
          const attempts = pdfAttemptsRef.current.get(ch.id) ?? 0;
          if (attempts >= 2) continue;

          const chCoverOk = ch.coverPath ? await window.akasha.coverExists(ch.coverPath) : false;
          const needsSeriesCover = i === 0 && !s.customCover && !seriesCoverOk;
          if (ch.pageCount > 0 && chCoverOk && !needsSeriesCover) continue;

          pdfAttemptsRef.current.set(ch.id, attempts + 1);
          try {
            const info = await extractPdfCoverAndCount(ch.id);
            await window.akasha.updateChapterPageCount(ch.id, info.pageCount);
            await window.akasha.updateChapterCoverFromDataUrl(ch.id, info.coverDataUrl);
            let newSeriesCover: string | null = null;
            if (needsSeriesCover || (i === 0 && !s.customCover && !s.coverPath)) {
              // silent=true prevents recursive library:changed -> refreshAll storms
              newSeriesCover = await window.akasha.setSeriesCoverFromDataUrl(
                s.id,
                info.coverDataUrl,
                false,
                true
              );
            }
            // Split bundled PDF into separate chapters if PDF outline has chapter bookmarks
            if (!ch.subKey) {
              try {
                const splits = await extractPdfChapterSplits(ch.id);
                if (splits && splits.length >= 2) {
                  await window.akasha.splitPdfChapters(ch.id, splits);
                }
              } catch {
                // ignore outline extraction failures
              }
            }
            changed = true;
            // Push progressive cover update into React state without full library refetch
            if (newSeriesCover) {
              setSeries((prev) =>
                prev.map((item) =>
                  item.id === s.id
                    ? {
                        ...item,
                        coverPath: newSeriesCover,
                        totalPages: Math.max(item.totalPages, info.pageCount),
                      }
                    : item
                )
              );
            }
            // Free PDF document memory if user isn't actively reading this chapter
            if (activeReaderIdRef.current !== ch.id) {
              releaseCachedPdfDocument(ch.id);
            }
          } catch {
            // Keep failed PDF bounded to max 2 retries per session so it won't stall UI
          }
          // Yield to event loop between PDFs to keep scrolling and clicks responsive
          await new Promise((r) => setTimeout(r, 16));
        }
      }
    } finally {
      pdfHydratingRef.current = false;
    }

    if (changed) {
      try {
        const [freshSeries, freshStats] = await Promise.all([
          window.akasha.getAllSeries(),
          window.akasha.getStats(),
        ]);
        setSeries(freshSeries);
        setStats(freshStats);
      } catch {
        // ignore transient refresh error
      }
    }

    const pending = pdfPendingListRef.current;
    pdfPendingListRef.current = null;
    if (pending) {
      hydratePdfMetadata(pending).catch(() => {});
    }
  }, []);

  const runVisualNsfwScan = useCallback(
    async (seriesList: Series[], showToastSummary = false) => {
      if (nsfwScanningRef.current) {
        if (!showToastSummary) nsfwPendingRef.current = seriesList;
        return;
      }
      const candidates = seriesList.filter((s) => !s.isNsfw && !s.nsfwChecked && s.chapterCount > 0);
      if (candidates.length === 0) {
        if (showToastSummary) {
          toast('All series already analyzed — no new NSFW matches', 'info');
        }
        return;
      }

      nsfwScanningRef.current = true;
      let flagged = 0;
      setNsfwScanStatus({ current: 0, total: candidates.length });

      try {
        for (let i = 0; i < candidates.length; i++) {
          const s = candidates[i];
          setNsfwScanStatus({ current: i + 1, total: candidates.length });
          try {
            const chs = await window.akasha.getChaptersBySeries(s.id);
            const result = await analyzeSeriesContentForNsfw(chs, activeReaderIdRef.current);
            if (result.isNsfw) {
              await window.akasha.setSeriesNsfwResult(s.id, true);
              flagged += 1;
              setSeries((prev) =>
                prev.map((item) =>
                  item.id === s.id ? { ...item, isNsfw: true, nsfwChecked: true } : item
                )
              );
            } else if (result.checkedPages > 0) {
              await window.akasha.markSeriesNsfwChecked(s.id);
              setSeries((prev) =>
                prev.map((item) => (item.id === s.id ? { ...item, nsfwChecked: true } : item))
              );
            }
          } catch {
            // keep unchecked so a transient error can retry next scan
          }
          await new Promise((r) => setTimeout(r, 40));
        }

        if (showToastSummary) {
          toast(
            flagged > 0
              ? `Content scan flagged ${flagged} of ${candidates.length} series as NSFW`
              : `Analyzed ${candidates.length} series — no NSFW content detected`,
            flagged > 0 ? 'success' : 'info'
          );
        } else if (flagged > 0) {
          toast(
            `Auto-flagged ${flagged} ${flagged === 1 ? 'series' : 'series'} as NSFW based on page content`,
            'info'
          );
        }
      } finally {
        nsfwScanningRef.current = false;
        setNsfwScanStatus(null);
      }

      const pending = nsfwPendingRef.current;
      nsfwPendingRef.current = null;
      if (pending && autoDetectNsfwRef.current) {
        runVisualNsfwScan(pending, false).catch(() => {});
      }
    },
    [toast]
  );

  const runDeepNsfwScan = useCallback(async () => {
    toast('Scanning metadata and page content for NSFW...', 'info');
    await window.akasha.autoScanNsfw();
    await window.akasha.resetAllNsfwChecked();
    const fresh = await window.akasha.getAllSeries();
    setSeries(fresh);
    await runVisualNsfwScan(fresh, true);
  }, [runVisualNsfwScan, toast]);

  const runMetadataAutoFetch = useCallback(
    async (seriesList: Series[], showToastSummary = false) => {
      if (metaFetchingRef.current) {
        if (!showToastSummary) metaPendingRef.current = seriesList;
        return;
      }
      const candidates = seriesList.filter((s) => !s.metadataFetched && !s.synopsis);
      if (candidates.length === 0) {
        if (showToastSummary) {
          toast('All series already have fetched info', 'info');
        }
        return;
      }

      metaFetchingRef.current = true;
      let updatedCount = 0;
      let doneCount = 0;
      setMetadataFetchStatus({ current: 0, total: candidates.length });

      try {
        const queue = [...candidates];
        const concurrency = Math.min(3, queue.length);
        const worker = async () => {
          while (queue.length > 0) {
            const s = queue.shift();
            if (!s) break;
            try {
              const res = await window.akasha.fetchSeriesMetadata(s.id, false, true);
              if (res.ok && res.series) {
                updatedCount += 1;
                setSeries((prev) =>
                  prev.map((item) => (item.id === s.id ? res.series! : item))
                );
              } else {
                setSeries((prev) =>
                  prev.map((item) =>
                    item.id === s.id ? { ...item, metadataFetched: true } : item
                  )
                );
              }
            } catch {
              // ignore transient network error
            } finally {
              doneCount += 1;
              setMetadataFetchStatus({ current: doneCount, total: candidates.length });
            }
            await new Promise((r) => setTimeout(r, 150));
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        if (showToastSummary) {
          toast(
            updatedCount > 0
              ? `Fetched info & synopsis for ${updatedCount} of ${candidates.length} series`
              : `No online matches found for ${candidates.length} series`,
            updatedCount > 0 ? 'success' : 'info'
          );
        } else if (updatedCount > 0) {
          toast(
            `Auto-fetched info & synopsis for ${updatedCount} ${updatedCount === 1 ? 'series' : 'series'}`,
            'success'
          );
        }
      } finally {
        metaFetchingRef.current = false;
        setMetadataFetchStatus(null);
      }

      const pending = metaPendingRef.current;
      metaPendingRef.current = null;
      if (pending && autoFetchMetaRef.current) {
        runMetadataAutoFetch(pending, false).catch(() => {});
      }
    },
    [toast]
  );

  const fetchSeriesMetadata = useCallback(
    async (seriesId: number, force = true) => {
      toast('Searching online info & synopsis...', 'info');
      const res = await window.akasha.fetchSeriesMetadata(seriesId, force, false);
      if (res.ok && res.series) {
        setSeries((prev) => prev.map((item) => (item.id === seriesId ? res.series! : item)));
        toast(
          `Updated from ${res.source}: ${res.matchedTitle || res.series.title}`,
          'success'
        );
      } else {
        toast(res.message || 'No online match found', 'info');
      }
    },
    [toast]
  );

  const runChapterBoundaryScan = useCallback(async (seriesList: Series[]) => {
    if (chapterScanningRef.current) {
      chapterPendingRef.current = seriesList;
      return;
    }
    const candidates = seriesList.filter(
      (s) => s.chapterCount === 1 && s.totalPages >= 16 && !s.chaptersChecked
    );
    if (candidates.length === 0) return;

    chapterScanningRef.current = true;
    setChapterScanStatus({ current: 0, total: candidates.length });
    let splitCount = 0;
    try {
      for (let i = 0; i < candidates.length; i++) {
        const s = candidates[i];
        setChapterScanStatus({ current: i + 1, total: candidates.length });
        try {
          const chs = await window.akasha.getChaptersBySeries(s.id);
          if (chs.length !== 1 || chs[0].pageCount < 16) {
            await window.akasha.setSeriesChaptersChecked(s.id, true);
            continue;
          }
          const ch = chs[0];
          const splits = await detectVisualChaptersForChapter(ch, activeReaderIdRef.current);
          if (splits && splits.length >= 2) {
            await window.akasha.splitGenericChapters(ch.id, splits);
            splitCount += 1;
            setSeries((prev) =>
              prev.map((item) =>
                item.id === s.id
                  ? { ...item, chapterCount: splits.length, chaptersChecked: true }
                  : item
              )
            );
          } else {
            await window.akasha.setSeriesChaptersChecked(s.id, true);
            setSeries((prev) =>
              prev.map((item) => (item.id === s.id ? { ...item, chaptersChecked: true } : item))
            );
          }
        } catch {
          // keep unchecked if transient error
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      if (splitCount > 0) {
        toast(
          `Auto-detected chapters in ${splitCount} bundled ${splitCount === 1 ? 'book' : 'books'}`,
          'success'
        );
      }
    } finally {
      chapterScanningRef.current = false;
      setChapterScanStatus(null);
    }

    const pending = chapterPendingRef.current;
    chapterPendingRef.current = null;
    if (pending) {
      runChapterBoundaryScan(pending).catch(() => {});
    }
  }, [toast]);

  const runBatchMetadataFetch = useCallback(async () => {
    toast('Fetching missing info & synopses...', 'info');
    await window.akasha.resetMissingMetadataFetched();
    const fresh = await window.akasha.getAllSeries();
    setSeries(fresh);
    await runMetadataAutoFetch(fresh, true);
  }, [runMetadataAutoFetch, toast]);

  const refreshAll = useCallback(async () => {
    const [libs, ser, cols, bms, st, oFavs, oBms, oHist] = await Promise.all([
      window.akasha.getLibraries(),
      window.akasha.getAllSeries(),
      window.akasha.getCollections(),
      window.akasha.getBookmarks(),
      window.akasha.getStats(),
      window.akasha.getOnlineFavorites(),
      window.akasha.getOnlineBookmarks(),
      window.akasha.getOnlineHistory(),
    ]);
    setLibraries(libs);
    setSeries(ser);
    setCollections(cols);
    setBookmarks(bms);
    setStats(st);
    setOnlineFavoritesRaw(oFavs);
    setOnlineBookmarksRaw(oBms);
    setOnlineHistoryRaw(oHist);
    // Fire background PDF cover + page count + outline chapter-split indexing
    hydratePdfMetadata(ser).catch(() => {});
    // Fire background visual NSFW detection once per newly imported series
    if (autoDetectNsfwRef.current) {
      runVisualNsfwScan(ser, false).catch(() => {});
    }
    // Auto-identify newly added / unidentified series (skipping already-fetched or manual ones)
    if (autoFetchMetaRef.current) {
      runMetadataAutoFetch(ser, false).catch(() => {});
    }
    // Fire background visual chapter-divider detection once per large single-chapter book
    runChapterBoundaryScan(ser).catch(() => {});
  }, [hydratePdfMetadata, runVisualNsfwScan, runMetadataAutoFetch, runChapterBoundaryScan]);

  const detectChaptersForSeries = useCallback(
    async (
      seriesId: number,
      onProgress?: (current: number, total: number) => void
    ): Promise<number> => {
      const chs = await window.akasha.getChaptersBySeries(seriesId);
      if (chs.length !== 1) {
        toast('Chapters are already separated for this series', 'info');
        return chs.length;
      }
      const ch = chs[0];
      const splits = await detectVisualChaptersForChapter(
        ch,
        activeReaderIdRef.current,
        onProgress
      );
      if (splits && splits.length >= 2) {
        await window.akasha.splitGenericChapters(ch.id, splits);
        await refreshAll();
        const reason = splits[0].reason ? ` (${splits[0].reason})` : '';
        toast(`Split into ${splits.length} chapters${reason}`, 'success');
        return splits.length;
      }
      await window.akasha.setSeriesChaptersChecked(seriesId, true);
      setSeries((prev) =>
        prev.map((item) => (item.id === seriesId ? { ...item, chaptersChecked: true } : item))
      );
      toast('No clear chapter dividers found — kept as 1 chapter', 'info');
      return 1;
    },
    [refreshAll, toast]
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      const [info, cfg] = await Promise.all([
        window.akasha.getSystemInfo(),
        window.akasha.getSettings(),
      ]);
      if (!alive) return;
      setSystemInfo(info);
      setSettings(cfg);
      const onAndroid =
        info.platform === 'android' ||
        (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));
      setSysIsDark(
        onAndroid && typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
          : info.isDark
      );
      setSysAccent(info.accentColor || '#3B82F6');
      await refreshAll();
      if (alive) setReady(true);
    })();

    const offScan = window.akasha.onScanProgress((prog) => {
      setScanProgress(prog);
      if (prog.phase === 'done') {
        setTimeout(() => setScanProgress(null), 1600);
        refreshAll().catch(() => {});
      } else if (prog.phase === 'error' && prog.error) {
        toast(prog.error, 'error');
        setTimeout(() => setScanProgress(null), 2600);
      }
    });
    const offLib = window.akasha.onLibraryChanged(() => {
      refreshAll().catch(() => {});
    });
    const isAndroidUa = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
    const mq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const onMediaTheme = (e: MediaQueryListEvent) => {
      if (isAndroidUa) setSysIsDark(e.matches);
    };
    mq?.addEventListener('change', onMediaTheme);

    const offTheme = window.akasha.onThemeChanged((info) => {
      if (!isAndroidUa) setSysIsDark(info.isDark);
      if (info.accentColor) setSysAccent(info.accentColor);
    });

    return () => {
      alive = false;
      offScan();
      offLib();
      offTheme();
      mq?.removeEventListener('change', onMediaTheme);
    };
  }, [refreshAll, toast]);

  const resolvedTheme: 'dark' | 'light' =
    settings?.theme === 'light'
      ? 'light'
      : settings?.theme === 'dark'
        ? 'dark'
        : sysIsDark
          ? 'dark'
          : 'light';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    window.akasha.setTitleBarTheme(resolvedTheme === 'dark').catch(() => {});
  }, [resolvedTheme]);

  useEffect(() => {
    const accent = settings?.useSystemAccent ? sysAccent : settings?.accentColor || '#3B82F6';
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-rgb', hexToRgbString(accent));
    document.documentElement.style.setProperty('--accent-hover', accent);
  }, [settings?.useSystemAccent, settings?.accentColor, sysAccent]);

  const appMode: 'local' | 'online' = settings?.appMode ?? 'local';

  const searchQuery = appMode === 'online' ? onlineSearchQuery : localSearchQuery;
  const setSearchQuery = useCallback(
    (q: string) => {
      if (appModeRef.current === 'online') setOnlineSearchQuery(q);
      else setLocalSearchQuery(q);
    },
    []
  );

  const setAppMode = useCallback(
    (mode: 'local' | 'online') => {
      appModeRef.current = mode;
      setSelectedSeriesId(null);
      setSelectedOnlineItem(null);
      setContextMenu(null);
      setEditingSeries(null);
      setCollectionModalSeries(null);
      if (mode === 'local') {
        // Refresh local library silently so newly downloaded online chapters appear right away
        window.akasha.getLibraries().then(setLibraries).catch(() => {});
        window.akasha.getAllSeries().then(setSeries).catch(() => {});
        window.akasha.getStats().then(setStats).catch(() => {});
      }
      window.akasha.updateSettings({ appMode: mode }).then(setSettings).catch(() => {});
    },
    []
  );

  const setRoute = useCallback((next: NavRoute) => {
    setRouteRaw(next);
    setSelectedSeriesId(null);
    setSelectedOnlineItem(null);
    setContextMenu(null);
    if (next !== 'collections') setSelectedCollectionId(null);
  }, []);

  const setOnlineRoute = useCallback((next: OnlineNavRoute) => {
    setOnlineRouteRaw(next);
    setSelectedSeriesId(null);
    setSelectedOnlineItem(null);
    setContextMenu(null);
  }, []);

  const openOnlineSeries = useCallback((item: OnlineMangaItem) => {
    setSelectedSeriesId(null);
    setContextMenu(null);
    setSelectedOnlineItem(item);
  }, []);

  const closeOnlineSeries = useCallback(() => {
    setSelectedOnlineItem(null);
  }, []);

  const openOnlineReader = useCallback(
    (
      manga: OnlineMangaItem,
      chapter: OnlineChapter,
      chapters: OnlineChapter[],
      initialPage?: number
    ) => {
      setActiveReaderChapter(null);
      setActiveOnlineReader({ manga, chapter, chapters, initialPage });
    },
    []
  );

  const closeOnlineReader = useCallback(() => {
    setActiveOnlineReader(null);
    window.akasha.getOnlineHistory().then(setOnlineHistoryRaw).catch(() => {});
    window.akasha.getOnlineBookmarks().then(setOnlineBookmarksRaw).catch(() => {});
  }, []);

  const showOnlineNsfw = settings?.showOnlineNsfw ?? false;
  const onlineFavorites = useMemo(
    () => (showOnlineNsfw ? onlineFavoritesRaw : onlineFavoritesRaw.filter((f) => !f.isNsfw)),
    [onlineFavoritesRaw, showOnlineNsfw]
  );
  const onlineBookmarks = useMemo(
    () => (showOnlineNsfw ? onlineBookmarksRaw : onlineBookmarksRaw.filter((b) => !b.isNsfw)),
    [onlineBookmarksRaw, showOnlineNsfw]
  );
  const onlineHistory = useMemo(
    () => (showOnlineNsfw ? onlineHistoryRaw : onlineHistoryRaw.filter((h) => !h.isNsfw)),
    [onlineHistoryRaw, showOnlineNsfw]
  );

  const onlineFavKeys = useMemo(
    () => new Set(onlineFavoritesRaw.map((f) => f.itemKey)),
    [onlineFavoritesRaw]
  );

  const isOnlineFavorite = useCallback(
    (itemKey: string) => onlineFavKeys.has(itemKey),
    [onlineFavKeys]
  );

  const refreshOnlineFavorites = useCallback(async () => {
    const list = await window.akasha.getOnlineFavorites();
    setOnlineFavoritesRaw(list);
  }, []);

  const checkOnlineFollowUpdates = useCallback(async () => {
    if (checkingOnlineUpdates) return;
    setCheckingOnlineUpdates(true);
    try {
      const updates = await window.akasha.checkOnlineFollowUpdates(showOnlineNsfw);
      setOnlineUpdates(updates);
      if (updates.length > 0) {
        toast(`Found new chapters for ${updates.length} followed series`, 'success');
      } else {
        toast('All followed series are up to date', 'info');
      }
    } catch {
      toast('Could not check for new chapters', 'error');
    } finally {
      setCheckingOnlineUpdates(false);
    }
  }, [checkingOnlineUpdates, showOnlineNsfw, toast]);

  const startupUpdatesCheckedRef = useRef(false);
  useEffect(() => {
    if (!ready || !settings?.checkOnlineUpdatesOnStartup || startupUpdatesCheckedRef.current) return;
    if (onlineFavoritesRaw.length === 0) return;
    startupUpdatesCheckedRef.current = true;
    window.akasha
      .checkOnlineFollowUpdates(settings.showOnlineNsfw)
      .then((updates) => {
        if (updates.length > 0) setOnlineUpdates(updates);
      })
      .catch(() => {});
  }, [ready, settings?.checkOnlineUpdatesOnStartup, settings?.showOnlineNsfw, onlineFavoritesRaw.length]);

  // Background Google Drive auto-sync interval
  useEffect(() => {
    const mins = settings?.gdriveSyncIntervalMin ?? 0;
    if (!ready || mins <= 0) return;
    const gdriveLibs = libraries.filter((l) => l.path.startsWith('gdrive://'));
    if (gdriveLibs.length === 0) return;
    const timer = setInterval(() => {
      void (async () => {
        for (const lib of gdriveLibs) {
          await window.akasha.scanLibrary(lib.id, false).catch(() => {});
        }
        await refreshAll();
      })();
    }, mins * 60 * 1000);
    return () => clearInterval(timer);
  }, [ready, settings?.gdriveSyncIntervalMin, libraries, refreshAll]);

  const toggleOnlineFavorite = useCallback(
    async (item: OnlineMangaItem) => {
      const added = await window.akasha.toggleOnlineFavorite(item);
      const list = await window.akasha.getOnlineFavorites();
      setOnlineFavoritesRaw(list);
      toast(
        added
          ? `Added "${item.title}" to Online Favorites`
          : `Removed "${item.title}" from Online Favorites`,
        'info'
      );
    },
    [toast]
  );

  const addOnlineBookmark = useCallback(
    async (input: {
      manga: OnlineMangaItem;
      chapter: OnlineChapter;
      chapters: OnlineChapter[];
      chapterLabel: string;
      pageIndex: number;
      pageUrl: string | null;
      note?: string;
    }) => {
      const bm = await window.akasha.addOnlineBookmark(input);
      const list = await window.akasha.getOnlineBookmarks();
      setOnlineBookmarksRaw(list);
      return bm;
    },
    []
  );

  const removeOnlineBookmark = useCallback(async (id: number) => {
    await window.akasha.removeOnlineBookmark(id);
    setOnlineBookmarksRaw((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const saveOnlineProgress = useCallback(
    async (input: {
      manga: OnlineMangaItem;
      chapter: OnlineChapter;
      chapters: OnlineChapter[];
      chapterLabel: string;
      pageIndex: number;
      totalPages: number;
    }) => {
      await window.akasha.saveOnlineHistory(input);
    },
    []
  );

  const removeOnlineHistory = useCallback(async (itemKey: string) => {
    await window.akasha.removeOnlineHistory(itemKey);
    setOnlineHistoryRaw((prev) => prev.filter((h) => h.itemKey !== itemKey));
  }, []);

  const loadOnlineHomeFeeds = useCallback(
    async (force = false) => {
      const includeNsfw = settings?.showOnlineNsfw ?? false;
      const lang = settings?.onlineLanguage ?? 'prefer_en';
      const cacheKey = `${includeNsfw}:${lang}`;
      const meta = onlineHomeCacheMetaRef.current;
      // 5-minute TTL cache makes Online Home ↔ Browse ↔ Favorites ↔ Bookmarks instant (0ms)
      if (!force && meta && meta.key === cacheKey && Date.now() - meta.fetchedAt < 5 * 60 * 1000) {
        return;
      }
      setOnlineHomeLoading(true);
      try {
        const [tr, pop, lat] = await Promise.all([
          window.akasha.browseOnline({
            source: 'anilist',
            sort: 'trending',
            page: 1,
            perPage: 12,
            includeNsfw,
          }),
          window.akasha.browseOnline({
            source: 'anilist',
            sort: 'popular',
            page: 1,
            perPage: 12,
            includeNsfw,
          }),
          window.akasha.browseOnline({
            source: 'mangadex',
            sort: 'latest',
            page: 1,
            perPage: 12,
            includeNsfw,
            language: lang,
          }),
        ]);
        setOnlineHomeFeeds({
          trending: tr.items,
          popular: pop.items,
          latest: lat.items,
        });
        onlineHomeCacheMetaRef.current = { key: cacheKey, fetchedAt: Date.now() };
      } finally {
        setOnlineHomeLoading(false);
      }
    },
    [settings?.showOnlineNsfw, settings?.onlineLanguage]
  );

  const openSeries = useCallback((id: number) => {
    setSelectedOnlineItem(null);
    setSelectedSeriesId(id);
  }, []);

  const openCollection = useCallback((id: number | null) => {
    setSelectedCollectionId(id);
    setSelectedSeriesId(null);
    setSelectedOnlineItem(null);
  }, []);

  const canGoBack =
    selectedOnlineItem !== null ||
    selectedSeriesId !== null ||
    (route === 'collections' && selectedCollectionId !== null);

  const goBack = useCallback(() => {
    if (selectedOnlineItem !== null) {
      setSelectedOnlineItem(null);
    } else if (selectedSeriesId !== null) {
      setSelectedSeriesId(null);
    } else if (route === 'collections' && selectedCollectionId !== null) {
      setSelectedCollectionId(null);
    }
  }, [selectedOnlineItem, selectedSeriesId, route, selectedCollectionId]);

  const openReader = useCallback((chapterId: number, initialPage?: number) => {
    setActiveOnlineReader(null);
    setActiveReaderChapter({ chapterId, initialPage });
  }, []);

  const closeReader = useCallback(() => {
    setActiveReaderChapter(null);
    refreshAll().catch(() => {});
  }, [refreshAll]);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
  }, []);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const updated = await window.akasha.updateSettings(patch);
    setSettings(updated);
  }, []);

  const addLibraryFolder = useCallback(async () => {
    let folder = await window.akasha.pickFolder();
    if (!folder && systemInfo?.platform === 'android') {
      const entered = window.prompt(
        'Enter Android folder path containing your manga/comics:',
        '/storage/emulated/0/Download'
      );
      folder = entered?.trim() || null;
    }
    if (!folder) return;
    toast(`Scanning ${folder}...`, 'info');
    await window.akasha.addLibrary(folder);
    toast('Library folder added', 'success');
    await refreshAll();
  }, [refreshAll, systemInfo?.platform, toast]);

  const scanAllLibraries = useCallback(
    async (forceCovers = false) => {
      pdfAttemptsRef.current.clear();
      toast(
        forceCovers
          ? 'Rebuilding all covers & refreshing library...'
          : 'Rescanning library, checking chapter splits & missing info...',
        'info'
      );
      await Promise.all([
        window.akasha.resetMissingChaptersChecked(),
        window.akasha.resetMissingMetadataFetched(),
      ]);
      await window.akasha.scanAllLibraries(forceCovers);
      await refreshAll();
      const reports = await window.akasha.getScanReports(3).catch(() => []);
      if (reports.length > 0) {
        const r = reports[0];
        toast(
          `Scanned ${r.totalScanned} · Skipped ${r.skippedUnchanged} unchanged · +${r.newChapters} chapters`,
          r.failed > 0 ? 'info' : 'success'
        );
      } else {
        toast('Library rescanned — checking chapters & missing info', 'success');
      }
    },
    [refreshAll, toast]
  );

  const toggleFavorite = useCallback(
    async (seriesId: number) => {
      const updated = await window.akasha.toggleFavorite(seriesId);
      if (updated) {
        toast(
          updated.isFavorite
            ? `Added "${updated.title}" to Favorites`
            : `Removed "${updated.title}" from Favorites`,
          'info'
        );
      }
      await refreshAll();
    },
    [refreshAll, toast]
  );

  const toggleNsfw = useCallback(
    async (seriesId: number) => {
      const updated = await window.akasha.toggleNsfw(seriesId);
      if (updated) {
        const hiddenNow = settings?.showNsfw === false;
        toast(
          updated.isNsfw
            ? hiddenNow
              ? `Marked "${updated.title}" as NSFW (hidden)`
              : `Marked "${updated.title}" as NSFW`
            : `Removed NSFW mark from "${updated.title}"`,
          'info'
        );
      }
      await refreshAll();
    },
    [refreshAll, settings?.showNsfw, toast]
  );

  const showNsfw = settings?.showNsfw ?? true;

  const nsfwCount = useMemo(() => series.filter((s) => s.isNsfw).length, [series]);

  const visibleSeries = useMemo(
    () => (showNsfw ? series : series.filter((s) => !s.isNsfw)),
    [series, showNsfw]
  );

  const visibleSeriesIds = useMemo(
    () => new Set(visibleSeries.map((s) => s.id)),
    [visibleSeries]
  );

  const visibleBookmarks = useMemo(
    () => (showNsfw ? bookmarks : bookmarks.filter((b) => visibleSeriesIds.has(b.seriesId))),
    [bookmarks, showNsfw, visibleSeriesIds]
  );

  const visibleCollections = useMemo(() => {
    if (showNsfw) return collections;
    return collections.map((col) => {
      const members = visibleSeries.filter((s) => s.collectionIds.includes(col.id));
      return {
        ...col,
        seriesCount: members.length,
        coverPaths: members
          .map((m) => m.coverPath)
          .filter((p): p is string => Boolean(p))
          .slice(0, 4),
      };
    });
  }, [collections, showNsfw, visibleSeries]);

  const toggleShowNsfw = useCallback(async () => {
    const next = !(settings?.showNsfw ?? true);
    await updateSettings({ showNsfw: next, showOnlineNsfw: next });
    toast(
      next
        ? 'NSFW content visible (Local & Online)'
        : 'NSFW content hidden (Local & Online)',
      'info'
    );
  }, [settings?.showNsfw, updateSettings, toast]);

  const toggleShowOnlineNsfw = useCallback(async () => {
    const next = !(settings?.showOnlineNsfw ?? false);
    await updateSettings({ showNsfw: next, showOnlineNsfw: next });
    toast(
      next
        ? 'NSFW content visible (Local & Online)'
        : 'NSFW content hidden (Local & Online)',
      'info'
    );
  }, [settings?.showOnlineNsfw, updateSettings, toast]);

  const openContextMenu = useCallback((e: React.MouseEvent, target: Series) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 248);
    const y = Math.min(e.clientY, window.innerHeight - 340);
    setOnlineContextMenu(null);
    setContextMenu({ x, y, series: target });
  }, []);

  const openOnlineContextMenu = useCallback((e: React.MouseEvent, item: OnlineMangaItem) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 248);
    const y = Math.min(e.clientY, window.innerHeight - 200);
    setContextMenu(null);
    setOnlineContextMenu({ x, y, item });
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
    setOnlineContextMenu(null);
  }, []);

  const isScanning =
    scanProgress !== null && scanProgress.phase !== 'done' && scanProgress.phase !== 'error';

  // Global Panic Button Hotkey: hide NSFW and switch to the most recently read SFW title; press again to restore
  useEffect(() => {
    const panicCode = settings?.panicHotkey ?? 'Backquote';
    if (!panicCode || panicCode === 'none') return;

    const onPanicKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.code !== panicCode || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();

      const currentlyVisible = Boolean(settings?.showNsfw || settings?.showOnlineNsfw);
      const isReadingLocal = Boolean(activeReaderChapter);
      const isReadingOnline = Boolean(activeOnlineReader);
      const activeLocalSeries = activeReaderChapter
        ? series.find(
            (s) =>
              s.latestChapterId === activeReaderChapter.chapterId ||
              s.resumeChapterId === activeReaderChapter.chapterId ||
              s.id === selectedSeriesId
          )
        : undefined;
      const isReadingNsfw = Boolean(
        (isReadingLocal && activeLocalSeries?.isNsfw) ||
          (isReadingOnline && activeOnlineReader?.manga.isNsfw)
      );

      if (isReadingNsfw) {
        // Case A: Reading an NSFW manga -> hide NSFW immediately and jump to last SFW read.
        if (settings?.panicRestoreNsfwReader) {
          if (isReadingLocal && activeLocalSeries && activeReaderChapter) {
            savedNsfwSessionRef.current = {
              kind: 'local',
              seriesId: activeLocalSeries.id,
              chapterId: activeReaderChapter.chapterId,
              page: activeLocalSeries.resumePage ?? activeReaderChapter.initialPage ?? 0,
              title: activeLocalSeries.title,
            };
          } else if (isReadingOnline && activeOnlineReader) {
            const hist = onlineHistoryRaw.find((h) => h.itemKey === activeOnlineReader.manga.key);
            savedNsfwSessionRef.current = {
              kind: 'online',
              manga: activeOnlineReader.manga,
              chapter: activeOnlineReader.chapter,
              chapters: activeOnlineReader.chapters,
              pageIndex: hist?.pageIndex ?? activeOnlineReader.initialPage ?? 0,
            };
          }
        } else {
          savedNsfwSessionRef.current = null;
        }

        let openedTitle: string | null = null;
        if (isReadingLocal && activeLocalSeries?.isNsfw) {
          setActiveReaderChapter(null);
        }
        if (isReadingOnline && activeOnlineReader?.manga.isNsfw) {
          setActiveOnlineReader(null);
        }
        if (selectedSeriesId != null) {
          const sel = series.find((s) => s.id === selectedSeriesId);
          if (sel?.isNsfw) setSelectedSeriesId(null);
        }
        if (selectedOnlineItem?.isNsfw) {
          setSelectedOnlineItem(null);
        }

        const localPick = series
          .filter((s) => !s.isNsfw && s.lastReadAt != null && s.resumeChapterId != null)
          .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))[0];
        const onlinePick = onlineHistoryRaw
          .filter((h) => !h.isNsfw)
          .sort((a, b) => b.lastReadAt - a.lastReadAt)[0];

        if (localPick && (!onlinePick || (localPick.lastReadAt ?? 0) >= onlinePick.lastReadAt)) {
          setAppMode('local');
          setSelectedOnlineItem(null);
          setSelectedSeriesId(localPick.id);
          setActiveOnlineReader(null);
          setActiveReaderChapter({
            chapterId: localPick.resumeChapterId as number,
            initialPage: localPick.resumePage,
          });
          openedTitle = localPick.title;
        } else if (onlinePick) {
          setAppMode('online');
          setSelectedSeriesId(null);
          setSelectedOnlineItem(onlinePick.manga);
          setActiveReaderChapter(null);
          setActiveOnlineReader({
            manga: onlinePick.manga,
            chapter: onlinePick.chapter,
            chapters: onlinePick.chapters,
            initialPage: onlinePick.pageIndex,
          });
          openedTitle = onlinePick.manga.title;
        }

        void updateSettings({ showNsfw: false, showOnlineNsfw: false });
        toast(
          openedTitle
            ? `Panic: NSFW hidden · opened ${openedTitle}`
            : 'Panic: NSFW hidden immediately',
          'success'
        );
        return;
      }

      // Case B (browsing) & Case C (reading normal/SFW): toggle NSFW without switching or disturbing the reader.
      const next = !currentlyVisible;
      if (next && settings?.panicRestoreNsfwReader && savedNsfwSessionRef.current) {
        const saved = savedNsfwSessionRef.current;
        savedNsfwSessionRef.current = null;
        void updateSettings({ showNsfw: true, showOnlineNsfw: true });
        if (saved.kind === 'local') {
          setAppMode('local');
          setSelectedOnlineItem(null);
          setSelectedSeriesId(saved.seriesId);
          setActiveOnlineReader(null);
          setActiveReaderChapter({ chapterId: saved.chapterId, initialPage: saved.page });
          toast(`Panic: NSFW restored · ${saved.title}`, 'info');
        } else {
          setAppMode('online');
          setSelectedSeriesId(null);
          setSelectedOnlineItem(saved.manga);
          setActiveReaderChapter(null);
          setActiveOnlineReader({
            manga: saved.manga,
            chapter: saved.chapter,
            chapters: saved.chapters,
            initialPage: saved.pageIndex,
          });
          toast(`Panic: NSFW restored · ${saved.manga.title}`, 'info');
        }
        return;
      }

      if (!next && !isReadingLocal && !isReadingOnline) {
        if (selectedSeriesId != null) {
          const sel = series.find((s) => s.id === selectedSeriesId);
          if (sel?.isNsfw) setSelectedSeriesId(null);
        }
        if (selectedOnlineItem?.isNsfw) {
          setSelectedOnlineItem(null);
        }
      }
      void updateSettings({ showNsfw: next, showOnlineNsfw: next });
      toast(
        next ? 'NSFW content enabled (Panic key)' : 'NSFW content hidden (Panic key)',
        next ? 'info' : 'success'
      );
    };

    window.addEventListener('keydown', onPanicKeyDown, true);
    return () => window.removeEventListener('keydown', onPanicKeyDown, true);
  }, [
    settings?.panicHotkey,
    settings?.panicRestoreNsfwReader,
    settings?.showNsfw,
    settings?.showOnlineNsfw,
    activeReaderChapter,
    activeOnlineReader,
    selectedSeriesId,
    selectedOnlineItem,
    series,
    onlineHistoryRaw,
    updateSettings,
    toast,
  ]);

  return (
    <AppContext.Provider
      value={{
        ready,
        systemInfo,
        settings,
        resolvedTheme,
        route,
        setRoute,
        onlineRoute,
        setOnlineRoute,
        selectedSeriesId,
        openSeries,
        selectedCollectionId,
        openCollection,
        appMode,
        setAppMode,
        selectedOnlineItem,
        openOnlineSeries,
        closeOnlineSeries,
        activeOnlineReader,
        openOnlineReader,
        closeOnlineReader,
        onlineFavorites,
        onlineBookmarks,
        onlineHistory,
        onlineUpdates,
        checkingOnlineUpdates,
        checkOnlineFollowUpdates,
        isOnlineFavorite,
        toggleOnlineFavorite,
        refreshOnlineFavorites,
        addOnlineBookmark,
        removeOnlineBookmark,
        saveOnlineProgress,
        removeOnlineHistory,
        onlineHomeFeeds,
        onlineHomeLoading,
        loadOnlineHomeFeeds,
        goBack,
        canGoBack,
        activeReaderChapter,
        openReader,
        closeReader,
        sidebarCollapsed,
        toggleSidebar,
        searchQuery,
        setSearchQuery,
        libraries,
        series: visibleSeries,
        allSeries: series,
        nsfwCount,
        collections: visibleCollections,
        bookmarks: visibleBookmarks,
        stats,
        scanProgress,
        isScanning,
        refreshAll,
        updateSettings,
        addLibraryFolder,
        scanAllLibraries,
        toggleFavorite,
        toggleNsfw,
        toggleShowNsfw,
        toggleShowOnlineNsfw,
        nsfwScanStatus,
        runDeepNsfwScan,
        metadataFetchStatus,
        chapterScanStatus,
        fetchSeriesMetadata,
        runBatchMetadataFetch,
        detectChaptersForSeries,
        toast,
        toasts,
        dismissToast,
        contextMenu,
        openContextMenu,
        closeContextMenu,
        onlineContextMenu,
        openOnlineContextMenu,
        editingSeries,
        setEditingSeries,
        collectionModalSeries,
        setCollectionModalSeries,
        showShortcuts,
        setShowShortcuts,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
