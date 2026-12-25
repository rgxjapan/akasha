import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns2,
  ExternalLink,
  Grid2x2,
  Keyboard,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Rows3,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { animateAutoSlide } from '@/lib/slideAnimation';
import { formatLabel, akashaUrl } from '@/lib/api';
import { loadPdfDocument, renderPdfPageToDataUrl } from '@/lib/pdf';
import type {
  Bookmark as BookmarkType,
  Chapter,
  ChapterPageEntry,
  FitMode,
  ReadingDirection,
  ReadingMode,
  Series,
} from '@/lib/types';

interface ReaderViewProps {
  chapterId: number;
  initialPage?: number;
}

export function ReaderView({ chapterId, initialPage }: ReaderViewProps) {
  const { settings, updateSettings, closeReader, toast, setShowShortcuts } = useApp();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pages, setPages] = useState<ChapterPageEntry[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>([]);

  const [currentChapterId, setCurrentChapterId] = useState(chapterId);
  const [pageIndex, setPageIndex] = useState(initialPage ?? 0);
  const [mode, setMode] = useState<ReadingMode>(settings?.defaultReadingMode ?? 'single');
  const [direction, setDirection] = useState<ReadingDirection>(settings?.defaultDirection ?? 'rtl');
  const [fitMode, setFitMode] = useState<FitMode>(settings?.defaultFitMode ?? 'contain');
  const [offsetCover, setOffsetCover] = useState(settings?.doublePageOffsetCover ?? true);
  const [autoWide, setAutoWide] = useState(settings?.autoDetectWidePages ?? true);
  const [bgStyle, setBgStyle] = useState<'theme' | 'black' | 'charcoal' | 'paper'>(
    settings?.readerBackground ?? 'black'
  );
  const [brightness, setBrightness] = useState(settings?.brightness ?? 100);
  const [contrast, setContrast] = useState(settings?.contrast ?? 100);
  const [warmth, setWarmth] = useState(settings?.warmth ?? 0);
  const [grayscale, setGrayscale] = useState(settings?.grayscale ?? false);

  const [hudVisible, setHudVisible] = useState(!(settings?.hideHudOnOpen ?? false));
  const [drawer, setDrawer] = useState<'none' | 'chapters' | 'settings'>('none');
  const [showThumbStrip, setShowThumbStrip] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoSlide, setAutoSlide] = useState(false);
  const [autoSlideSec, setAutoSlideSec] = useState(() =>
    Math.max(1, Math.min(60, settings?.autoSlideIntervalSec ?? 5))
  );

  useEffect(() => {
    if (settings?.autoSlideIntervalSec != null) {
      setAutoSlideSec(Math.max(1, Math.min(60, settings.autoSlideIntervalSec)));
    }
  }, [settings?.autoSlideIntervalSec]);

  // Zoom & Pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [failedPages, setFailedPages] = useState<Record<number, number>>({});
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const wheelLockRef = useRef(0);

  // Track natural aspect ratios for auto double-page wide detection
  const [widePages, setWidePages] = useState<Record<number, boolean>>({});
  // Rendered data URLs for PDF chapters
  const [pdfUrls, setPdfUrls] = useState<Record<number, string>>({});

  const webtoonRef = useRef<HTMLDivElement | null>(null);
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const didInitialScrollRef = useRef(false);
  const pdfUrlsRef = useRef<Record<number, string>>({});
  const pdfInFlightRef = useRef(new Set<string>());
  const imgPreloadedRef = useRef(new Set<string>());

  useEffect(() => {
    pdfUrlsRef.current = pdfUrls;
  }, [pdfUrls]);

  // Load chapter data
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setWidePages({});
    setPdfUrls({});
    setFailedPages({});
    pdfUrlsRef.current = {};
    pdfInFlightRef.current.clear();
    imgPreloadedRef.current.clear();
    setZoom(1);
    setPan({ x: 0, y: 0 });
    didInitialScrollRef.current = false;

    (async () => {
      try {
        const payload = await window.akasha.openChapterReader(currentChapterId);
        if (!alive) return;
        if (!payload) {
          setError('Chapter not found or could not be opened.');
          setLoading(false);
          return;
        }
        setSeries(payload.series);
        setChapter(payload.chapter);
        setChapters(payload.chapters);
        setBookmarks(payload.bookmarks);

        // Apply per-series overrides on first load
        if (payload.series.readingMode) setMode(payload.series.readingMode);
        else if (settings) setMode(settings.defaultReadingMode);

        if (payload.series.readingDirection) setDirection(payload.series.readingDirection);
        else if (settings) setDirection(settings.defaultDirection);

        if (payload.series.fitMode) setFitMode(payload.series.fitMode);
        else if (settings) setFitMode(settings.defaultFitMode);

        let finalPages = payload.pages;
        if (payload.chapter.format === 'pdf') {
          const pdfDoc = await loadPdfDocument(payload.chapter.id);
          if (!alive) return;
          const isSplit =
            payload.chapter.pageStart !== null && payload.chapter.pageEnd !== null;
          const start = isSplit ? payload.chapter.pageStart! : 0;
          const end = isSplit ? Math.min(pdfDoc.numPages, payload.chapter.pageEnd!) : pdfDoc.numPages;
          const total = Math.max(0, end - start);
          if (!isSplit && total !== payload.chapter.pageCount) {
            await window.akasha.updateChapterPageCount(payload.chapter.id, total);
            setChapter((prev) => (prev ? { ...prev, pageCount: total } : prev));
          }
          finalPages = Array.from({ length: total }, (_, idx) => ({
            index: idx,
            name: `Page ${idx + 1}`,
            url: akashaUrl(`pdf/${payload.chapter.id}#page=${start + idx + 1}`),
            isPdf: true,
          }));
        }

        setPages(finalPages);
        const startPg =
          currentChapterId === chapterId && initialPage !== undefined
            ? initialPage
            : payload.chapter.isCompleted
              ? 0
              : payload.chapter.currentPage;
        setPageIndex(Math.max(0, Math.min(Math.max(0, finalPages.length - 1), startPg)));
        setLoading(false);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Failed to load chapter.');
        setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentChapterId]);

  useEffect(() => {
    window.akasha.isFullscreen().then(setIsFullscreen).catch(() => {});
    const off = window.akasha.onFullscreenChanged((fs) => setIsFullscreen(fs));
    return off;
  }, []);

  // Preload current + adjacent pages (deduplicated so flipping pages never double-renders)
  useEffect(() => {
    if (!chapter || pages.length === 0) return;
    let alive = true;
    const count = settings?.preloadCount ?? 3;
    const start = Math.max(0, pageIndex - 1);
    const end = Math.min(pages.length - 1, pageIndex + count);

    // Order current page first so it renders immediately before lookahead pages
    const order: number[] = [pageIndex];
    for (let i = pageIndex + 1; i <= end; i++) order.push(i);
    for (let i = pageIndex - 1; i >= start; i--) order.push(i);

    if (chapter.format === 'pdf') {
      const chId = chapter.id;
      const pageOffset = chapter.pageStart ?? 0;
      (async () => {
        for (const i of order) {
          if (!alive) break;
          if (pdfUrlsRef.current[i]) continue;
          const key = `${chId}:${i}`;
          if (pdfInFlightRef.current.has(key)) continue;
          pdfInFlightRef.current.add(key);
          try {
            const res = await renderPdfPageToDataUrl(chId, pageOffset + i, 1280, 0.88, 1.5);
            if (!alive) break;
            setPdfUrls((prev) => (prev[i] ? prev : { ...prev, [i]: res.dataUrl }));
            if (res.width > 0 && res.height > 0 && res.width > res.height * 1.15) {
              setWidePages((prev) => (prev[i] ? prev : { ...prev, [i]: true }));
            }
          } catch {
            // ignore single page error
          } finally {
            pdfInFlightRef.current.delete(key);
          }
        }
      })();
    } else {
      for (const i of order) {
        const url = pages[i]?.url;
        if (!url || imgPreloadedRef.current.has(url)) continue;
        imgPreloadedRef.current.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }

    return () => {
      alive = false;
    };
  }, [chapter, pages, pageIndex, settings?.preloadCount]);

  // Persist per-series reader overrides (mode, direction, fitMode)
  const initialPrefsSeriesRef = useRef<number | null>(null);
  useEffect(() => {
    if (!series) return;
    if (initialPrefsSeriesRef.current !== series.id) {
      initialPrefsSeriesRef.current = series.id;
      return;
    }
    window.akasha
      .updateSeriesMetadata(series.id, {
        readingMode: mode,
        readingDirection: direction,
        fitMode,
      })
      .catch(() => {});
  }, [series?.id, mode, direction, fitMode]);

  // Preload next chapter's page list + first 3 pages when approaching the end
  const prefetchedNextChapterRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!chapter || pages.length === 0) return;
    const idx = chapters.findIndex((c) => c.id === chapter.id);
    const upcoming = idx >= 0 && idx < chapters.length - 1 ? chapters[idx + 1] : null;
    if (!upcoming || prefetchedNextChapterRef.current.has(upcoming.id)) return;
    if (mode !== 'webtoon' && pageIndex < Math.max(0, pages.length - 4)) return;
    prefetchedNextChapterRef.current.add(upcoming.id);
    window.akasha
      .openChapterReader(upcoming.id)
      .then((payload) => {
        if (!payload || payload.chapter.format === 'pdf') return;
        for (const p of payload.pages.slice(0, 3)) {
          if (p.url && !imgPreloadedRef.current.has(p.url)) {
            imgPreloadedRef.current.add(p.url);
            const img = new Image();
            img.decoding = 'async';
            img.src = p.url;
          }
        }
      })
      .catch(() => {});
  }, [chapter, chapters, pages.length, pageIndex, mode]);

  // Save reading progress (debounced)
  const persistProgress = useCallback(
    (pg: number, scrollPct?: number) => {
      if (!chapter || pages.length === 0) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        window.akasha
          .saveReadingProgress({
            chapterId: chapter.id,
            currentPage: pg,
            scrollProgress: scrollPct ?? (pages.length > 1 ? pg / (pages.length - 1) : 1),
            isCompleted: pg >= pages.length - 1,
          })
          .catch(() => {});
      }, 220);
    },
    [chapter, pages.length]
  );

  useEffect(() => {
    if (!loading && chapter && pages.length > 0) {
      persistProgress(pageIndex);
    }
  }, [pageIndex, loading, chapter, pages.length, persistProgress]);

  useEffect(() => {
    const onBlur = () => {
      draggingRef.current = null;
      setIsDragging(false);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Build spreads for double-page mode
  const displayedIndices = useMemo(() => {
    if (pages.length === 0) return [];
    if (mode !== 'double') return [pageIndex];
    const isCoverSolo = offsetCover && pageIndex === 0;
    const isCurrentWide = autoWide && widePages[pageIndex];
    if (isCoverSolo || isCurrentWide) return [pageIndex];

    const nextIdx = pageIndex + 1;
    if (nextIdx >= pages.length) return [pageIndex];
    if (autoWide && widePages[nextIdx]) return [pageIndex];
    return [pageIndex, nextIdx];
  }, [mode, pageIndex, pages.length, offsetCover, autoWide, widePages]);

  const currentChapterIdx = chapters.findIndex((c) => c.id === currentChapterId);
  const prevChapter = currentChapterIdx > 0 ? chapters[currentChapterIdx - 1] : null;
  const nextChapter =
    currentChapterIdx >= 0 && currentChapterIdx < chapters.length - 1
      ? chapters[currentChapterIdx + 1]
      : null;

  const goPrev = useCallback(() => {
    if (pages.length === 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (pageIndex <= 0) {
      if (prevChapter) {
        setCurrentChapterId(prevChapter.id);
        toast(`Opened ${prevChapter.title}`, 'info');
      } else {
        toast('You are at the beginning', 'info');
      }
      return;
    }
    const step = mode === 'double' ? (offsetCover && pageIndex === 1 ? 1 : 2) : 1;
    setPageIndex((p) => Math.max(0, p - step));
  }, [pageIndex, pages.length, mode, offsetCover, prevChapter, toast]);

  const goNext = useCallback(() => {
    if (pages.length === 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const step = mode === 'double' ? displayedIndices.length : 1;
    if (pageIndex + step >= pages.length) {
      if (nextChapter) {
        setCurrentChapterId(nextChapter.id);
        toast(`Opened ${nextChapter.title}`, 'info');
      } else {
        toast('Finished chapter!', 'success');
      }
      return;
    }
    setPageIndex((p) => Math.min(pages.length - 1, p + step));
  }, [pageIndex, pages.length, mode, displayedIndices.length, nextChapter, toast]);

  // Auto-Slide / Auto-Scroll timer
  useEffect(() => {
    if (!autoSlide || loading || pages.length === 0 || drawer !== 'none') return;
    const ms = Math.max(1, autoSlideSec) * 1000;
    const timer = window.setInterval(() => {
      if (mode === 'webtoon') {
        const el = webtoonRef.current;
        if (!el) return;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
        if (atBottom) {
          if (nextChapter) {
            setCurrentChapterId(nextChapter.id);
            toast(`Opened ${nextChapter.title}`, 'info');
          } else {
            setAutoSlide(false);
            toast('Finished chapter!', 'success');
          }
        } else {
          const stepPx = Math.max(240, Math.round(el.clientHeight * 0.75));
          el.scrollBy({ top: stepPx, behavior: 'smooth' });
        }
        return;
      }

      const step = mode === 'double' ? displayedIndices.length : 1;
      if (pageIndex + step >= pages.length && !nextChapter) {
        setAutoSlide(false);
        toast('Finished chapter!', 'success');
        return;
      }
      animateAutoSlide(spreadRef.current, direction);
      goNext();
    }, ms);
    return () => window.clearInterval(timer);
  }, [
    autoSlide,
    autoSlideSec,
    loading,
    pages.length,
    drawer,
    mode,
    pageIndex,
    displayedIndices.length,
    nextChapter,
    goNext,
    toast,
    direction,
  ]);

  const jumpToPage = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(pages.length - 1, idx));
      setPageIndex(clamped);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      if (mode === 'webtoon') {
        const el = pageRefs.current.get(clamped);
        el?.scrollIntoView({ behavior: settings?.smoothScrollWebtoon ? 'smooth' : 'auto' });
      }
    },
    [pages.length, mode, settings?.smoothScrollWebtoon]
  );

  // Initial scroll in webtoon mode
  useEffect(() => {
    if (!loading && mode === 'webtoon' && !didInitialScrollRef.current && pages.length > 0) {
      didInitialScrollRef.current = true;
      if (pageIndex > 0) {
        requestAnimationFrame(() => {
          pageRefs.current.get(pageIndex)?.scrollIntoView({ behavior: 'auto' });
        });
      }
    }
  }, [loading, mode, pageIndex, pages.length]);

  const isBookmarked = useMemo(
    () => bookmarks.some((b) => b.chapterId === currentChapterId && b.pageIndex === pageIndex),
    [bookmarks, currentChapterId, pageIndex]
  );

  const toggleBookmark = useCallback(async () => {
    if (!series || !chapter) return;
    try {
      const existing = bookmarks.find(
        (b) => b.chapterId === chapter.id && b.pageIndex === pageIndex
      );
      if (existing) {
        await window.akasha.removeBookmark(existing.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
        toast('Bookmark removed', 'info');
      } else {
        const bm = await window.akasha.addBookmark({
          seriesId: series.id,
          chapterId: chapter.id,
          pageIndex,
          thumbDataUrl: chapter.format === 'pdf' ? pdfUrls[pageIndex] : undefined,
        });
        setBookmarks((prev) => [bm, ...prev]);
        toast(`Bookmarked page ${pageIndex + 1}`, 'success');
      }
    } catch {
      toast('Could not update bookmark', 'error');
    }
  }, [series, chapter, bookmarks, pageIndex, pdfUrls, toast]);

  const toggleFullscreen = useCallback(async () => {
    const next = await window.akasha.toggleFullscreen();
    setIsFullscreen(next);
  }, []);

  const handleClose = useCallback(async () => {
    if (chapter && pages.length > 0) {
      await window.akasha
        .saveReadingProgress({
          chapterId: chapter.id,
          currentPage: pageIndex,
          scrollProgress: pages.length > 1 ? pageIndex / (pages.length - 1) : 1,
          isCompleted: pageIndex >= pages.length - 1,
        })
        .catch(() => {});
    }
    if (isFullscreen) {
      await window.akasha.toggleFullscreen().catch(() => {});
    }
    closeReader();
  }, [chapter, pages.length, pageIndex, isFullscreen, closeReader]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (drawer !== 'none') setDrawer('none');
        else handleClose();
      } else if (e.key === 'ArrowRight' || key === 'd') {
        e.preventDefault();
        if (direction === 'rtl') goPrev();
        else goNext();
      } else if (e.key === 'ArrowLeft' || key === 'a') {
        e.preventDefault();
        if (direction === 'rtl') goNext();
        else goPrev();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (mode === 'webtoon' && webtoonRef.current) {
          webtoonRef.current.scrollBy({
            top: e.shiftKey ? -window.innerHeight * 0.8 : window.innerHeight * 0.8,
            behavior: 'smooth',
          });
        } else {
          if (e.shiftKey) goPrev();
          else goNext();
        }
      } else if (e.key === 'Home') {
        jumpToPage(0);
      } else if (e.key === 'End') {
        jumpToPage(pages.length - 1);
      } else if (e.key === '[') {
        if (prevChapter) setCurrentChapterId(prevChapter.id);
      } else if (e.key === ']') {
        if (nextChapter) setCurrentChapterId(nextChapter.id);
      } else if (key === '1') {
        setMode('single');
      } else if (key === '2') {
        setMode('double');
      } else if (key === '3') {
        setMode('webtoon');
      } else if (key === 'r') {
        setDirection((d) => {
          const next = d === 'rtl' ? 'ltr' : 'rtl';
          toast(next === 'rtl' ? 'Direction: RTL (Manga)' : 'Direction: LTR (Comic)', 'info');
          return next;
        });
      } else if (key === 'f' || e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
      } else if (key === 'b') {
        toggleBookmark();
      } else if (key === 'c') {
        setDrawer((d) => (d === 'chapters' ? 'none' : 'chapters'));
      } else if (key === 't') {
        setShowThumbStrip((v) => !v);
        setHudVisible(true);
      } else if (key === 's') {
        setDrawer((d) => (d === 'settings' ? 'none' : 'settings'));
      } else if (key === 'p') {
        const next = !autoSlide;
        setAutoSlide(next);
        toast(next ? `Auto-slide started (${autoSlideSec}s)` : 'Auto-slide paused', 'info');
      } else if (key === 'h') {
        setHudVisible((v) => !v);
      } else if (e.key === '=' || e.key === '+') {
        setZoom((z) => Math.min(4, +(z + 0.2).toFixed(2)));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)));
      } else if (key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === '?') {
        setShowShortcuts(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    drawer,
    direction,
    mode,
    pages.length,
    prevChapter,
    nextChapter,
    goPrev,
    goNext,
    jumpToPage,
    toggleFullscreen,
    toggleBookmark,
    handleClose,
    toast,
    setShowShortcuts,
    autoSlide,
    autoSlideSec,
  ]);

  // Webtoon scroll tracker
  const handleWebtoonScroll = () => {
    const el = webtoonRef.current;
    if (!el || pages.length === 0) return;
    const centerY = el.scrollTop + el.clientHeight * 0.4;
    let closest = pageIndex;
    let minDist = Infinity;
    for (const [idx, node] of pageRefs.current.entries()) {
      const mid = node.offsetTop + node.offsetHeight / 2;
      const dist = Math.abs(mid - centerY);
      if (dist < minDist) {
        minDist = dist;
        closest = idx;
      }
    }
    if (closest !== pageIndex) {
      setPageIndex(closest);
    }
  };

  // Mouse wheel zoom & page turning
  const handleWheel = (e: React.WheelEvent) => {
    if (drawer !== 'none') return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => {
        const next = Math.max(0.5, Math.min(4, +(z + delta).toFixed(2)));
        if (next === 1) setPan({ x: 0, y: 0 });
        return next;
      });
      return;
    }
    if (mode !== 'webtoon' && zoom <= 1.05 && Math.abs(e.deltaY) > 28) {
      const now = Date.now();
      if (now - wheelLockRef.current < 180) return;
      wheelLockRef.current = now;
      if (e.deltaY > 0) goNext();
      else goPrev();
    }
  };

  // Stage click zones, pinch-to-zoom, pan & touch swipe
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);
  const touchPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const swipedRef = useRef(false);
  const hudClickTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hudClickTimerRef.current) window.clearTimeout(hudClickTimerRef.current);
    };
  }, []);

  const scheduleHudToggle = () => {
    if (hudClickTimerRef.current) window.clearTimeout(hudClickTimerRef.current);
    hudClickTimerRef.current = window.setTimeout(() => {
      hudClickTimerRef.current = null;
      setHudVisible((v) => !v);
    }, 210);
  };

  const cancelHudToggle = () => {
    if (hudClickTimerRef.current) {
      window.clearTimeout(hudClickTimerRef.current);
      hudClickTimerRef.current = null;
    }
  };

  const onTouchStartStage = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      cancelHudToggle();
      touchStartRef.current = null;
      touchPanRef.current = null;
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      pinchRef.current = { dist: Math.max(1, dist), startZoom: zoom };
      return;
    }
    if (e.touches.length === 1) {
      if (zoom > 1.05) {
        touchPanRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: pan.x,
          panY: pan.y,
        };
      } else if (mode !== 'webtoon') {
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }
  };

  const onTouchMoveStage = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      swipedRef.current = true;
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const next = Math.min(4, Math.max(1, +(pinchRef.current.startZoom * (dist / pinchRef.current.dist)).toFixed(3)));
      setZoom(next);
      if (next <= 1.03) setPan({ x: 0, y: 0 });
      return;
    }
    if (e.touches.length === 1 && touchPanRef.current) {
      const dx = e.touches[0].clientX - touchPanRef.current.x;
      const dy = e.touches[0].clientY - touchPanRef.current.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) swipedRef.current = true;
      setPan({ x: touchPanRef.current.panX + dx, y: touchPanRef.current.panY + dy });
    }
  };

  const onTouchEndStage = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
    touchPanRef.current = null;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1 || zoom > 1.05 || mode === 'webtoon') return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      swipedRef.current = true;
      cancelHudToggle();
      if (dx < 0) {
        if (direction === 'rtl') goPrev();
        else goNext();
      } else {
        if (direction === 'rtl') goNext();
        else goPrev();
      }
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    if (drawer !== 'none') {
      setDrawer('none');
      return;
    }
    if (zoom > 1.05) {
      scheduleHudToggle();
      return;
    }
    if (!settings?.enableClickZones || mode === 'webtoon') {
      scheduleHudToggle();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX < 0.35) {
      cancelHudToggle();
      if (direction === 'rtl') goNext();
      else goPrev();
    } else if (relX > 0.65) {
      cancelHudToggle();
      if (direction === 'rtl') goPrev();
      else goNext();
    } else {
      scheduleHudToggle();
    }
  };

  // Panning handlers
  const onPointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1.05) return;
    draggingRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y };
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    setPan({
      x: draggingRef.current.origX + (e.clientX - draggingRef.current.startX),
      y: draggingRef.current.origY + (e.clientY - draggingRef.current.startY),
    });
  };

  const onPointerUp = () => {
    draggingRef.current = null;
    setIsDragging(false);
  };

  const imageFilter = useMemo(() => {
    const parts = [`brightness(${brightness}%)`, `contrast(${contrast}%)`];
    if (warmth > 0) parts.push(`sepia(${warmth}%)`);
    if (grayscale) parts.push('grayscale(100%)');
    return parts.join(' ');
  }, [brightness, contrast, warmth, grayscale]);

  const getPageSrc = (idx: number): string | null => {
    const p = pages[idx];
    if (!p) return null;
    if (p.isPdf) return pdfUrls[idx] ?? null;
    return p.url;
  };

  const pageImageStyle = (isSpread: boolean): React.CSSProperties => {
    const base: React.CSSProperties = { filter: imageFilter };
    if (mode === 'webtoon') {
      return {
        ...base,
        width: '100%',
        maxWidth: settings?.webtoonMaxWidth ?? 920,
        height: 'auto',
        margin: '0 auto',
      };
    }
    if (fitMode === 'contain') {
      return {
        ...base,
        maxWidth: isSpread ? 'calc(50% - 4px)' : '100%',
        maxHeight: '100%',
        objectFit: 'contain',
      };
    }
    if (fitMode === 'width') {
      return {
        ...base,
        width: isSpread ? 'calc(50vw - 6px)' : 'min(100vw, 1280px)',
        height: 'auto',
      };
    }
    if (fitMode === 'height') {
      return {
        ...base,
        height: 'calc(100vh - 8px)',
        width: 'auto',
      };
    }
    return { ...base, maxWidth: 'none', maxHeight: 'none' };
  };

  // Visual ordering for double-page spreads in RTL vs LTR
  const visualSpread =
    mode === 'double' && direction === 'rtl'
      ? [...displayedIndices].reverse()
      : displayedIndices;

  const pageLabel =
    mode === 'double' && displayedIndices.length === 2
      ? `${displayedIndices[0] + 1}–${displayedIndices[1] + 1} / ${pages.length}`
      : `${pageIndex + 1} / ${pages.length}`;

  return (
    <div
      className={`reader-root bg-${bgStyle} ${isFullscreen ? 'fullscreen' : ''}`}
      onWheel={handleWheel}
    >
      {/* Top HUD */}
      <header className={`reader-hud-top ${hudVisible ? '' : 'hidden'}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button className="reader-hud-btn" onClick={handleClose} title="Exit reader (Esc)">
            <ArrowLeft size={18} />
          </button>
          <div style={{ minWidth: 0, WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <div
              style={{
                fontWeight: 600,
                fontSize: 13.5,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {series?.title ?? 'Loading...'}
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: 'rgba(255,255,255,0.65)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span>{chapter?.title}</span>
              {chapter && <span className="badge badge-dark">{formatLabel(chapter.format)}</span>}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {/* Mode Switcher */}
          <div
            className="reader-desktop-only"
            style={{
              display: 'flex',
              background: 'rgba(255,255,255,0.08)',
              borderRadius: 7,
              padding: 2,
              marginRight: 6,
              WebkitAppRegion: 'no-drag',
            } as React.CSSProperties}
          >
            <button
              className={`reader-hud-btn ${mode === 'single' ? 'active' : ''}`}
              style={{ width: 30, height: 28 }}
              onClick={() => setMode('single')}
              title="Single page (1)"
            >
              <BookOpen size={15} />
            </button>
            <button
              className={`reader-hud-btn ${mode === 'double' ? 'active' : ''}`}
              style={{ width: 30, height: 28 }}
              onClick={() => setMode('double')}
              title="Double-page spread (2)"
            >
              <Columns2 size={15} />
            </button>
            <button
              className={`reader-hud-btn ${mode === 'webtoon' ? 'active' : ''}`}
              style={{ width: 30, height: 28 }}
              onClick={() => setMode('webtoon')}
              title="Vertical webtoon (3)"
            >
              <Rows3 size={15} />
            </button>
          </div>

          <button
            className="reader-hud-btn reader-desktop-only"
            style={{ width: 'auto', padding: '0 9px', fontSize: 11.5, fontWeight: 650, gap: 5 }}
            onClick={() => setDirection((d) => (d === 'rtl' ? 'ltr' : 'rtl'))}
            title="Toggle RTL / LTR (R)"
          >
            <ArrowLeftRight size={13} />
            {direction.toUpperCase()}
          </button>

          <button
            className={`reader-hud-btn reader-desktop-only ${autoSlide ? 'active' : ''}`}
            style={{ width: 'auto', padding: '0 9px', fontSize: 11.5, fontWeight: 650, gap: 5 }}
            onClick={() => {
              const next = !autoSlide;
              setAutoSlide(next);
              toast(next ? `Auto-slide started (${autoSlideSec}s)` : 'Auto-slide paused', 'info');
            }}
            title={`Auto-slide every ${autoSlideSec}s (P)`}
          >
            {autoSlide ? <Pause size={13} /> : <Play size={13} />}
            {autoSlide ? `${autoSlideSec}s` : 'Auto'}
          </button>

          <button
            className={`reader-hud-btn ${isBookmarked ? 'active' : ''}`}
            onClick={toggleBookmark}
            title="Bookmark page (B)"
          >
            <Bookmark size={16} fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            className={`reader-hud-btn reader-desktop-only ${showThumbStrip ? 'active' : ''}`}
            onClick={() => setShowThumbStrip((v) => !v)}
            title="Page thumbnails (T)"
          >
            <Grid2x2 size={16} />
          </button>
          <button
            className={`reader-hud-btn ${drawer === 'chapters' ? 'active' : ''}`}
            onClick={() => setDrawer((d) => (d === 'chapters' ? 'none' : 'chapters'))}
            title="Chapters (C)"
          >
            <List size={17} />
          </button>
          <button
            className={`reader-hud-btn ${drawer === 'settings' ? 'active' : ''}`}
            onClick={() => setDrawer((d) => (d === 'settings' ? 'none' : 'settings'))}
            title="Display settings (S)"
          >
            <SlidersHorizontal size={16} />
          </button>
          <button
            className="reader-hud-btn reader-desktop-only"
            onClick={() => setShowShortcuts(true)}
            title="Shortcuts (?)"
          >
            <Keyboard size={16} />
          </button>
          <button
            className="reader-hud-btn reader-desktop-only"
            onClick={toggleFullscreen}
            title="Toggle fullscreen (F)"
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>

      {/* Main Stage */}
      {loading ? (
        <div className="reader-stage" style={{ flexDirection: 'column', gap: 12 }}>
          <Loader2 size={32} className="spin" color="var(--accent)" />
          <span style={{ color: 'rgba(255,255,255,0.68)', fontSize: 13 }}>Opening chapter...</span>
        </div>
      ) : error ? (
        <div className="reader-stage" style={{ flexDirection: 'column', gap: 14, padding: 24 }}>
          <p style={{ margin: 0, color: '#fca5a5', fontSize: 15 }}>{error}</p>
          <button className="btn btn-secondary" onClick={handleClose}>
            Return to Library
          </button>
        </div>
      ) : pages.length === 0 ? (
        <div className="reader-stage" style={{ flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, color: 'rgba(255,255,255,0.72)' }}>
            No readable image pages found in this chapter.
          </p>
          <button className="btn btn-secondary" onClick={handleClose}>
            Return to Library
          </button>
        </div>
      ) : mode === 'webtoon' ? (
        <div
          ref={webtoonRef}
          className="reader-stage webtoon"
          onScroll={handleWebtoonScroll}
          onClick={() => {
            if (drawer !== 'none') setDrawer('none');
            else setHudVisible((v) => !v);
          }}
          style={{
            paddingTop: hudVisible ? 64 : 16,
            paddingBottom: 90,
            transition: 'padding-top 200ms ease',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: settings?.webtoonGap ?? 8,
              transform: zoom !== 1 ? `scale(${zoom})` : undefined,
              transformOrigin: 'top center',
            }}
          >
            {pages.map((p) => {
              const src = getPageSrc(p.index);
              return (
                <div
                  key={p.index}
                  ref={(node) => {
                    if (node) pageRefs.current.set(p.index, node);
                    else pageRefs.current.delete(p.index);
                  }}
                  style={{ width: '100%', display: 'flex', justifyContent: 'center', minHeight: src ? undefined : 420 }}
                >
                  {src ? (
                    <img
                      className="reader-page-img"
                      src={src}
                      alt={p.name}
                      style={pageImageStyle(false)}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <WebtoonPdfPlaceholder
                      chapterId={chapter!.id}
                      pageIndex={p.index}
                      pdfPageIndex={(chapter!.pageStart ?? 0) + p.index}
                      onLoaded={(url) =>
                        setPdfUrls((prev) => (prev[p.index] ? prev : { ...prev, [p.index]: url }))
                      }
                    />
                  )}
                </div>
              );
            })}
            {nextChapter && (
              <div style={{ padding: '28px 0 18px' }}>
                <button
                  className="btn btn-primary btn-lg"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentChapterId(nextChapter.id);
                  }}
                >
                  Next Chapter: {nextChapter.title}
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          className="reader-stage"
          onClick={handleStageClick}
          onTouchStart={onTouchStartStage}
          onTouchMove={onTouchMoveStage}
          onTouchEnd={onTouchEndStage}
          onDoubleClick={(e) => {
            cancelHudToggle();
            if (zoom > 1.05) {
              setZoom(1);
              setPan({ x: 0, y: 0 });
              return;
            }
            if (settings?.enableClickZones) {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = (e.clientX - rect.left) / rect.width;
              if (relX < 0.35 || relX > 0.65) return;
            }
            setZoom(1.8);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={onPointerUp}
          style={{
            cursor: zoom > 1.05 ? (isDragging ? 'grabbing' : 'grab') : 'default',
            overflow: fitMode === 'width' || fitMode === 'original' ? 'auto' : 'hidden',
          }}
        >
          <div
            ref={spreadRef}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: mode === 'double' && visualSpread.length > 1 ? 6 : 0,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: isDragging ? 'none' : 'transform 140ms ease',
            }}
          >
            {visualSpread.map((idx) => {
              const src = getPageSrc(idx);
              if (failedPages[idx]) {
                return (
                  <div
                    key={idx}
                    style={{
                      width: 380,
                      height: 520,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 10,
                      background: 'rgba(255,255,255,0.04)',
                      borderRadius: 8,
                    }}
                  >
                    <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.72)' }}>
                      Failed to load page {idx + 1}
                    </span>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFailedPages((prev) => {
                          const next = { ...prev };
                          delete next[idx];
                          return next;
                        });
                      }}
                    >
                      Retry
                    </button>
                  </div>
                );
              }
              if (!src) {
                return (
                  <div
                    key={idx}
                    style={{
                      width: 520,
                      height: 760,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Loader2 size={24} className="spin" color="var(--accent)" />
                  </div>
                );
              }
              return (
                <img
                  key={`${currentChapterId}-${idx}`}
                  className="reader-page-img"
                  src={src}
                  alt={`Page ${idx + 1}`}
                  style={pageImageStyle(mode === 'double' && visualSpread.length > 1)}
                  onError={() => setFailedPages((prev) => ({ ...prev, [idx]: 1 }))}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      const isWide = img.naturalWidth > img.naturalHeight * 1.15;
                      if (isWide) {
                        setWidePages((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
                      }
                    }
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Subtle page counter when HUD is hidden */}
      {!hudVisible && settings?.showPageNumberOverlay && pages.length > 0 && (
        <div className="reader-page-pill">{pageLabel}</div>
      )}

      {mode !== 'webtoon' &&
        nextChapter &&
        pages.length > 0 &&
        pageIndex + displayedIndices.length >= pages.length && (
          <button
            className="btn btn-primary reader-next-ch-btn"
            onClick={(e) => {
              e.stopPropagation();
              setCurrentChapterId(nextChapter.id);
            }}
            style={{
              position: 'fixed',
              bottom: hudVisible ? 84 : 26,
              right: 26,
              zIndex: 45,
              boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            }}
          >
            Continue to {nextChapter.title}
            <ChevronRight size={15} />
          </button>
        )}

      {/* Bottom HUD */}
      {pages.length > 0 && (
        <footer className={`reader-hud-bottom ${hudVisible ? '' : 'hidden'}`}>
          {showThumbStrip && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'safe center',
                gap: 8,
                overflowX: 'auto',
                padding: '6px 4px 12px',
                maxWidth: 1120,
                margin: '0 auto 6px',
                direction: direction === 'rtl' && mode !== 'webtoon' ? 'rtl' : 'ltr',
              }}
            >
              {pages.map((p) => {
                const active = displayedIndices.includes(p.index);
                const thumbSrc = p.isPdf ? pdfUrls[p.index] ?? null : p.url;
                return (
                  <button
                    key={p.index}
                    onClick={() => jumpToPage(p.index)}
                    style={{
                      position: 'relative',
                      width: 64,
                      height: 92,
                      flexShrink: 0,
                      borderRadius: 6,
                      overflow: 'hidden',
                      background: 'rgba(255,255,255,0.08)',
                      border: active ? '2px solid var(--accent)' : '1px solid rgba(255,255,255,0.14)',
                      transform: active ? 'translateY(-3px)' : undefined,
                      transition: 'transform 140ms ease, border-color 140ms ease',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    title={`Page ${p.index + 1}`}
                  >
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={`P.${p.index + 1}`}
                        loading="lazy"
                        decoding="async"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                    ) : (
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.7)' }}>
                        {p.index + 1}
                      </span>
                    )}
                    <span
                      style={{
                        position: 'absolute',
                        bottom: 2,
                        right: 3,
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '0 4px',
                        borderRadius: 3,
                        background: active ? 'var(--accent)' : 'rgba(0,0,0,0.7)',
                        color: '#fff',
                      }}
                    >
                      {p.index + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="reader-desktop-only" style={{ display: 'flex', alignItems: 'center', gap: 12, maxWidth: 1120, margin: '0 auto' }}>
            <button
              className="reader-hud-btn"
              disabled={!prevChapter}
              title={prevChapter ? `Prev: ${prevChapter.title}` : 'No previous chapter'}
              onClick={() => prevChapter && setCurrentChapterId(prevChapter.id)}
            >
              <ChevronLeft size={18} />
            </button>

            <span style={{ fontSize: 12, fontWeight: 550, minWidth: 68, textAlign: 'center', color: 'rgba(255,255,255,0.88)' }}>
              {pageLabel}
            </span>

            <input
              type="range"
              className="reader-range"
              min={0}
              max={Math.max(0, pages.length - 1)}
              value={pageIndex}
              style={{ direction: direction === 'rtl' && mode !== 'webtoon' ? 'rtl' : 'ltr' }}
              onChange={(e) => jumpToPage(Number(e.target.value))}
              aria-label="Page scrubber"
            />

            {/* Quick Zoom */}
            <div className="reader-desktop-only" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button
                className="reader-hud-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)))}
                title="Zoom out (-)"
              >
                <ZoomOut size={14} />
              </button>
              <button
                className="reader-hud-btn"
                style={{ width: 'auto', padding: '0 6px', height: 28, fontSize: 11.5 }}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title="Reset zoom (0)"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="reader-hud-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => setZoom((z) => Math.min(4, +(z + 0.2).toFixed(2)))}
                title="Zoom in (+)"
              >
                <ZoomIn size={14} />
              </button>
            </div>

            <button
              className="reader-hud-btn"
              disabled={!nextChapter}
              title={nextChapter ? `Next: ${nextChapter.title}` : 'No next chapter'}
              onClick={() => nextChapter && setCurrentChapterId(nextChapter.id)}
            >
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="reader-mobile-nav">
            <button
              className="reader-hud-btn"
              disabled={!prevChapter}
              onClick={() => prevChapter && setCurrentChapterId(prevChapter.id)}
              title="Previous chapter"
            >
              <ChevronsLeft size={18} />
            </button>
            <button
              className="reader-hud-btn"
              onClick={goPrev}
              title="Previous page"
            >
              <ChevronLeft size={19} />
            </button>
            <span className="reader-mobile-page-label">{pageLabel}</span>
            <button
              className="reader-hud-btn"
              onClick={goNext}
              title="Next page"
            >
              <ChevronRight size={19} />
            </button>
            <button
              className="reader-hud-btn"
              disabled={!nextChapter}
              onClick={() => nextChapter && setCurrentChapterId(nextChapter.id)}
              title="Next chapter"
            >
              <ChevronsRight size={18} />
            </button>
          </div>

          <div className="reader-mobile-actions">
            <button
              className="reader-mobile-act-btn"
              onClick={() =>
                setMode((m) => (m === 'single' ? 'double' : m === 'double' ? 'webtoon' : 'single'))
              }
            >
              {mode === 'single' ? <BookOpen size={17} /> : mode === 'double' ? <Columns2 size={17} /> : <Rows3 size={17} />}
              <span>{mode === 'single' ? 'Single' : mode === 'double' ? 'Spread' : 'Webtoon'}</span>
            </button>
            <button
              className="reader-mobile-act-btn"
              onClick={() => setDirection((d) => (d === 'rtl' ? 'ltr' : 'rtl'))}
            >
              <ArrowLeftRight size={17} />
              <span>{direction.toUpperCase()}</span>
            </button>
            <button
              className={`reader-mobile-act-btn ${autoSlide ? 'active' : ''}`}
              onClick={() => {
                const next = !autoSlide;
                setAutoSlide(next);
                toast(next ? `Auto-slide started (${autoSlideSec}s)` : 'Auto-slide paused', 'info');
              }}
            >
              {autoSlide ? <Pause size={17} /> : <Play size={17} />}
              <span>{autoSlide ? `${autoSlideSec}s` : 'Auto'}</span>
            </button>
            <button
              className={`reader-mobile-act-btn ${showThumbStrip ? 'active' : ''}`}
              onClick={() => setShowThumbStrip((v) => !v)}
            >
              <Grid2x2 size={17} />
              <span>Pages</span>
            </button>
          </div>
        </footer>
      )}

      {/* Chapters Drawer */}
      {drawer === 'chapters' && (
        <aside className="reader-drawer">
          <div className="modal-header" style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Chapters ({chapters.length})</h3>
            <button className="reader-hud-btn" style={{ width: 28, height: 28 }} onClick={() => setDrawer('none')}>
              <X size={16} />
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {chapters.map((ch) => {
              const active = ch.id === currentChapterId;
              return (
                <button
                  key={ch.id}
                  onClick={() => {
                    setCurrentChapterId(ch.id);
                    setDrawer('none');
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active ? 'rgba(var(--accent-rgb), 0.24)' : 'rgba(255,255,255,0.04)',
                    border: active ? '1px solid rgba(var(--accent-rgb), 0.5)' : '1px solid transparent',
                    color: '#f4f4f5',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: active ? 600 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ch.title}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.55)', marginTop: 2 }}>
                      {formatLabel(ch.format)} {ch.pageCount > 0 ? `· ${ch.pageCount} pages` : ''}
                    </div>
                  </div>
                  {ch.isCompleted && (
                    <span className="badge badge-success">Done</span>
                  )}
                </button>
              );
            })}
            {chapter && (
              <button
                className="btn btn-subtle"
                style={{ marginTop: 10, color: 'rgba(255,255,255,0.75)' }}
                onClick={() => window.akasha.revealInExplorer(chapter.path)}
              >
                <ExternalLink size={14} /> Open file in Explorer
              </button>
            )}
          </div>
        </aside>
      )}

      {/* Reader Settings Drawer */}
      {drawer === 'settings' && (
        <aside className="reader-drawer">
          <div className="modal-header" style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Display Settings</h3>
            <button className="reader-hud-btn" style={{ width: 28, height: 28 }} onClick={() => setDrawer('none')}>
              <X size={16} />
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label className="field-label" style={{ color: 'rgba(255,255,255,0.72)' }}>Reading Mode</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {(['single', 'double', 'webtoon'] as const).map((m) => (
                  <button
                    key={m}
                    className={`btn btn-sm ${mode === m ? 'btn-primary' : 'btn-secondary'}`}
                    style={mode !== m ? { background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.12)' } : undefined}
                    onClick={() => setMode(m)}
                  >
                    {m === 'single' ? 'Single' : m === 'double' ? 'Spread' : 'Webtoon'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="field-label" style={{ color: 'rgba(255,255,255,0.72)' }}>Fit Mode</label>
              <select
                className="select"
                style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.14)' }}
                value={fitMode}
                onChange={(e) => setFitMode(e.target.value as FitMode)}
              >
                <option value="contain" style={{ color: '#000' }}>Fit Entire Page</option>
                <option value="width" style={{ color: '#000' }}>Fit Width</option>
                <option value="height" style={{ color: '#000' }}>Fit Height</option>
                <option value="original" style={{ color: '#000' }}>Original Size</option>
              </select>
            </div>

            <div>
              <label className="field-label" style={{ color: 'rgba(255,255,255,0.72)' }}>Background</label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
                {(
                  [
                    ['black', 'Pure Black'],
                    ['charcoal', 'Charcoal'],
                    ['paper', 'Warm Paper'],
                    ['theme', 'App Theme'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    className={`btn btn-sm ${bgStyle === val ? 'btn-primary' : 'btn-secondary'}`}
                    style={bgStyle !== val ? { background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.12)' } : undefined}
                    onClick={() => {
                      setBgStyle(val);
                      updateSettings({ readerBackground: val });
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {mode === 'double' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.88)' }}>Offset cover page</span>
                  <button className={`toggle ${offsetCover ? 'on' : ''}`} onClick={() => setOffsetCover((v) => !v)} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.88)' }}>Auto-detect wide pages</span>
                  <button className={`toggle ${autoWide ? 'on' : ''}`} onClick={() => setAutoWide((v) => !v)} />
                </div>
              </>
            )}

            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Image Filters
                </span>
                <button
                  className="btn btn-subtle btn-sm"
                  style={{ color: 'rgba(255,255,255,0.75)', height: 24 }}
                  onClick={() => {
                    setBrightness(100);
                    setContrast(100);
                    setWarmth(0);
                    setGrayscale(false);
                  }}
                >
                  <RotateCcw size={12} /> Reset
                </button>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Brightness</span>
                  <span>{brightness}%</span>
                </div>
                <input type="range" className="reader-range" min={50} max={140} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Contrast</span>
                  <span>{contrast}%</span>
                </div>
                <input type="range" className="reader-range" min={60} max={160} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Warm Night Tint</span>
                  <span>{warmth}%</span>
                </div>
                <input type="range" className="reader-range" min={0} max={60} value={warmth} onChange={(e) => setWarmth(Number(e.target.value))} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>Grayscale (Ink Mode)</span>
                <button className={`toggle ${grayscale ? 'on' : ''}`} onClick={() => setGrayscale((v) => !v)} />
              </div>
            </div>

            <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Auto-Slide
                </span>
                <button
                  className={`toggle ${autoSlide ? 'on' : ''}`}
                  onClick={() => setAutoSlide((v) => !v)}
                  aria-label="Toggle auto-slide"
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Scroll / Page Delay</span>
                  <span>{autoSlideSec}s</span>
                </div>
                <input
                  type="range"
                  className="reader-range"
                  min={1}
                  max={60}
                  value={autoSlideSec}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setAutoSlideSec(val);
                    updateSettings({ autoSlideIntervalSec: val });
                  }}
                />
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

function WebtoonPdfPlaceholder({
  chapterId,
  pageIndex,
  pdfPageIndex,
  onLoaded,
}: {
  chapterId: number;
  pageIndex: number;
  pdfPageIndex: number;
  onLoaded: (url: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let alive = true;
    setFailed(false);
    const loadPage = () => {
      renderPdfPageToDataUrl(chapterId, pdfPageIndex, 1200, 0.86, 1.5)
        .then((res) => {
          if (alive) onLoaded(res.dataUrl);
        })
        .catch(() => {
          if (alive) setFailed(true);
        });
    };
    if (attempt > 0) {
      loadPage();
      return () => {
        alive = false;
      };
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          obs.disconnect();
          loadPage();
        }
      },
      { rootMargin: '600px' }
    );
    obs.observe(node);
    return () => {
      alive = false;
      obs.disconnect();
    };
  }, [chapterId, pageIndex, onLoaded, attempt]);

  return (
    <div
      ref={ref}
      style={{
        width: '100%',
        maxWidth: 820,
        height: 460,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(255,255,255,0.03)',
        borderRadius: 4,
      }}
    >
      {failed ? (
        <>
          <span style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.65)' }}>
            Failed to render page {pageIndex + 1}
          </span>
          <button
            className="btn btn-secondary btn-sm"
            onClick={(e) => {
              e.stopPropagation();
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </>
      ) : (
        <Loader2 size={20} className="spin" color="var(--accent)" />
      )}
    </div>
  );
}
