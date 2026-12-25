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
  Download,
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
import type {
  OnlineChapter,
  OnlineMangaItem,
  ReadingDirection,
  ReadingMode,
} from '@/lib/types';

interface OnlineReaderViewProps {
  manga: OnlineMangaItem;
  chapter: OnlineChapter;
  chapters: OnlineChapter[];
  initialPage?: number;
}

export function OnlineReaderView({ manga, chapter, chapters, initialPage }: OnlineReaderViewProps) {
  const {
    settings,
    updateSettings,
    closeOnlineReader,
    onlineBookmarks,
    addOnlineBookmark,
    removeOnlineBookmark,
    saveOnlineProgress,
    refreshAll,
    toast,
  } = useApp();

  const [currentChapter, setCurrentChapter] = useState<OnlineChapter>(chapter);
  const [pages, setPages] = useState<Array<{ index: number; name: string; url: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [failedPages, setFailedPages] = useState<Record<number, number>>({});

  const prefsKey = `akasha.onlineReaderPrefs.${manga.key}`;
  const storedPrefs = useMemo(() => {
    try {
      const raw = localStorage.getItem(prefsKey);
      return raw ? (JSON.parse(raw) as { mode?: ReadingMode; direction?: ReadingDirection }) : null;
    } catch {
      return null;
    }
  }, [prefsKey]);

  const [mode, setMode] = useState<ReadingMode>(
    storedPrefs?.mode ??
      (manga.formatLabel === 'Manhwa' || manga.formatLabel === 'Manhua'
        ? 'webtoon'
        : settings?.defaultReadingMode ?? 'single')
  );
  const [direction, setDirection] = useState<ReadingDirection>(
    storedPrefs?.direction ?? (manga.formatLabel === 'Manga' ? 'rtl' : 'ltr')
  );
  const [widePages, setWidePages] = useState<Record<number, boolean>>({});
  const offsetCover = settings?.doublePageOffsetCover ?? true;
  const autoWide = settings?.autoDetectWidePages ?? true;
  const [hudVisible, setHudVisible] = useState(true);
  const [drawer, setDrawer] = useState<'none' | 'chapters' | 'settings'>('none');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [brightness, setBrightness] = useState(settings?.brightness ?? 100);
  const [contrast, setContrast] = useState(settings?.contrast ?? 100);
  const [warmth, setWarmth] = useState(settings?.warmth ?? 0);
  const [grayscale, setGrayscale] = useState(settings?.grayscale ?? false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSlide, setAutoSlide] = useState(false);
  const [autoSlideSec, setAutoSlideSec] = useState(() =>
    Math.max(1, Math.min(60, settings?.autoSlideIntervalSec ?? 5))
  );

  useEffect(() => {
    if (settings?.autoSlideIntervalSec != null) {
      setAutoSlideSec(Math.max(1, Math.min(60, settings.autoSlideIntervalSec)));
    }
  }, [settings?.autoSlideIntervalSec]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const webtoonRef = useRef<HTMLDivElement | null>(null);
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLImageElement>>(new Map());
  const didInitialScrollRef = useRef(false);
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const wheelLockRef = useRef(0);
  const initialPageRef = useRef<number | null>(initialPage ?? null);
  const prefetchedChaptersRef = useRef<Map<string, typeof pages>>(new Map());
  const prefetchingKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify({ mode, direction }));
    } catch {
      // ignore storage quota errors
    }
  }, [prefsKey, mode, direction]);

  useEffect(() => {
    setCurrentChapter(chapter);
    initialPageRef.current = initialPage ?? null;
    didInitialScrollRef.current = false;
  }, [chapter, initialPage]);

  useEffect(() => {
    window.akasha.isFullscreen().then(setIsFullscreen).catch(() => {});
    return window.akasha.onFullscreenChanged((fs) => setIsFullscreen(fs));
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setPages([]);
    setPageIndex(0);
    setFailedPages({});
    setWidePages({});
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (webtoonRef.current) webtoonRef.current.scrollTop = 0;

    const cached = prefetchedChaptersRef.current.get(currentChapter.id);
    if (cached && cached.length > 0) {
      setPages(cached);
      if (initialPageRef.current != null) {
        const target = Math.max(0, Math.min(cached.length - 1, initialPageRef.current));
        initialPageRef.current = null;
        didInitialScrollRef.current = false;
        setPageIndex(target);
      }
      setLoading(false);
      return;
    }

    window.akasha
      .openOnlineChapter(manga, currentChapter, chapters)
      .then((res) => {
        if (!alive) return;
        if (!res || res.pages.length === 0) {
          setError('Could not load pages for this chapter.');
          return;
        }
        setPages(res.pages);
        if (initialPageRef.current != null) {
          const target = Math.max(0, Math.min(res.pages.length - 1, initialPageRef.current));
          initialPageRef.current = null;
          didInitialScrollRef.current = false;
          setPageIndex(target);
        }
      })
      .catch(() => {
        if (alive) setError('Network error while loading chapter pages.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [manga, currentChapter, chapters]);

  // Preload next N pages + next chapter when approaching the end
  useEffect(() => {
    if (pages.length === 0) return;
    const count = settings?.preloadCount ?? 3;
    const end = Math.min(pages.length - 1, pageIndex + count);
    for (let i = pageIndex + 1; i <= end; i++) {
      const img = new Image();
      img.decoding = 'async';
      img.src = pages[i].url;
    }

    const idx = chapters.findIndex((c) => c.id === currentChapter.id);
    const upcoming = idx >= 0 && idx < chapters.length - 1 ? chapters[idx + 1] : null;
    if (
      upcoming &&
      !prefetchedChaptersRef.current.has(upcoming.id) &&
      !prefetchingKeysRef.current.has(upcoming.id) &&
      (mode === 'webtoon' || pageIndex >= Math.max(0, pages.length - 4))
    ) {
      prefetchingKeysRef.current.add(upcoming.id);
      window.akasha
        .openOnlineChapter(manga, upcoming, chapters)
        .then((res) => {
          if (res && res.pages.length > 0) {
            prefetchedChaptersRef.current.set(upcoming.id, res.pages);
            for (const p of res.pages.slice(0, 2)) {
              const img = new Image();
              img.decoding = 'async';
              img.src = p.url;
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          prefetchingKeysRef.current.delete(upcoming.id);
        });
    }
  }, [pages, pageIndex, settings?.preloadCount, manga, currentChapter, chapters, mode]);

  const currentIdx = chapters.findIndex((c) => c.id === currentChapter.id);
  const prevChapter = currentIdx > 0 ? chapters[currentIdx - 1] : null;
  const nextChapter = currentIdx >= 0 && currentIdx < chapters.length - 1 ? chapters[currentIdx + 1] : null;

  const displayedIndices = useMemo(() => {
    if (pages.length === 0) return [];
    if (mode !== 'double') return [pageIndex];
    if (offsetCover && pageIndex === 0) return [0];
    if (autoWide && widePages[pageIndex]) return [pageIndex];
    if (pageIndex + 1 >= pages.length) return [pageIndex];
    if (autoWide && widePages[pageIndex + 1]) return [pageIndex];
    return [pageIndex, pageIndex + 1];
  }, [mode, pageIndex, pages.length, offsetCover, autoWide, widePages]);

  const visualSpread =
    mode === 'double' && direction === 'rtl' && displayedIndices.length === 2
      ? [displayedIndices[1], displayedIndices[0]]
      : displayedIndices;

  const goPrev = useCallback(() => {
    if (pages.length === 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (webtoonRef.current) webtoonRef.current.scrollTop = 0;
    if (pageIndex <= 0) {
      if (prevChapter) {
        setCurrentChapter(prevChapter);
        toast(`Opened Ch. ${prevChapter.chapter ?? ''}`, 'info');
      } else {
        toast('You are at the beginning', 'info');
      }
      return;
    }
    const step = mode === 'double' ? (pageIndex === 1 ? 1 : 2) : 1;
    setPageIndex((p) => Math.max(0, p - step));
  }, [pages.length, pageIndex, prevChapter, mode, toast]);

  const goNext = useCallback(() => {
    if (pages.length === 0) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    if (webtoonRef.current) webtoonRef.current.scrollTop = 0;
    const step = mode === 'double' ? displayedIndices.length : 1;
    if (pageIndex + step >= pages.length) {
      if (nextChapter) {
        setCurrentChapter(nextChapter);
        toast(`Opened Ch. ${nextChapter.chapter ?? ''}`, 'info');
      } else {
        toast('Finished chapter!', 'success');
      }
      return;
    }
    setPageIndex((p) => Math.min(pages.length - 1, p + step));
  }, [pages.length, pageIndex, displayedIndices.length, mode, nextChapter, toast]);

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
            setCurrentChapter(nextChapter);
            toast(`Opened Ch. ${nextChapter.chapter ?? ''}`, 'info');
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

  const chapterLabel = currentChapter.chapter ? `Ch. ${currentChapter.chapter}` : 'One-Shot';

  // Debounced auto-save of online reading progress
  useEffect(() => {
    if (pages.length === 0) return;
    const t = window.setTimeout(() => {
      saveOnlineProgress({
        manga,
        chapter: currentChapter,
        chapters,
        chapterLabel,
        pageIndex,
        totalPages: pages.length,
      }).catch(() => {});
    }, 600);
    return () => window.clearTimeout(t);
  }, [manga, currentChapter, chapters, chapterLabel, pageIndex, pages.length, saveOnlineProgress]);

  const activeBookmark = useMemo(
    () =>
      onlineBookmarks.find(
        (b) =>
          b.itemKey === manga.key &&
          b.chapterId === currentChapter.id &&
          b.pageIndex === pageIndex
      ) ?? null,
    [onlineBookmarks, manga.key, currentChapter.id, pageIndex]
  );

  const toggleBookmark = useCallback(async () => {
    if (pages.length === 0) return;
    if (activeBookmark) {
      await removeOnlineBookmark(activeBookmark.id);
      toast('Online bookmark removed', 'info');
    } else {
      await addOnlineBookmark({
        manga,
        chapter: currentChapter,
        chapters,
        chapterLabel,
        pageIndex,
        pageUrl: pages[pageIndex]?.url ?? null,
      });
      toast(`Bookmarked ${chapterLabel} · Page ${pageIndex + 1}`, 'success');
    }
  }, [
    pages,
    activeBookmark,
    removeOnlineBookmark,
    addOnlineBookmark,
    manga,
    currentChapter,
    chapters,
    chapterLabel,
    pageIndex,
    toast,
  ]);

  const handleClose = useCallback(async () => {
    if (pages.length > 0) {
      await saveOnlineProgress({
        manga,
        chapter: currentChapter,
        chapters,
        chapterLabel,
        pageIndex,
        totalPages: pages.length,
      }).catch(() => {});
    }
    if (isFullscreen) {
      await window.akasha.toggleFullscreen().catch(() => {});
    }
    closeOnlineReader();
  }, [
    pages.length,
    saveOnlineProgress,
    manga,
    currentChapter,
    chapters,
    chapterLabel,
    pageIndex,
    isFullscreen,
    closeOnlineReader,
  ]);

  const toggleFullscreen = useCallback(async () => {
    const next = await window.akasha.toggleFullscreen();
    setIsFullscreen(next);
  }, []);

  useEffect(() => {
    const onBlur = () => {
      draggingRef.current = null;
      setIsDragging(false);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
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
        setPageIndex(0);
        if (mode === 'webtoon') {
          requestAnimationFrame(() => pageRefs.current.get(0)?.scrollIntoView({ behavior: 'smooth' }));
        }
      } else if (e.key === 'End') {
        const last = Math.max(0, pages.length - 1);
        setPageIndex(last);
        if (mode === 'webtoon') {
          requestAnimationFrame(() => pageRefs.current.get(last)?.scrollIntoView({ behavior: 'smooth' }));
        }
      } else if (e.key === '[' && prevChapter) {
        setCurrentChapter(prevChapter);
      } else if (e.key === ']' && nextChapter) {
        setCurrentChapter(nextChapter);
      } else if (key === '1') setMode('single');
      else if (key === '2') setMode('double');
      else if (key === '3') setMode('webtoon');
      else if (key === 'r') {
        setDirection((d) => {
          const next = d === 'rtl' ? 'ltr' : 'rtl';
          toast(next === 'rtl' ? 'Direction: RTL (Manga)' : 'Direction: LTR (Comic)', 'info');
          return next;
        });
      } else if (key === 'f' || e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
      } else if (key === 'h') setHudVisible((v) => !v);
      else if (key === 'b') {
        void toggleBookmark();
      } else if (key === 'c') setDrawer((d) => (d === 'chapters' ? 'none' : 'chapters'));
      else if (key === 's') setDrawer((d) => (d === 'settings' ? 'none' : 'settings'));
      else if (key === 'p') {
        const next = !autoSlide;
        setAutoSlide(next);
        toast(next ? `Auto-slide started (${autoSlideSec}s)` : 'Auto-slide paused', 'info');
      } else if (e.key === '=' || e.key === '+') {
        setZoom((z) => Math.min(4, +(z + 0.2).toFixed(2)));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, +(z - 0.2).toFixed(2)));
      } else if (key === '0') {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, handleClose, direction, goPrev, goNext, mode, pages.length, prevChapter, nextChapter, toggleFullscreen, toggleBookmark, toast, autoSlide, autoSlideSec]);

  const handleSaveCbz = async () => {
    if (saving) return;
    setSaving(true);
    toast(`Downloading Ch. ${currentChapter.chapter ?? ''}...`, 'info');
    try {
      const res = await window.akasha.downloadOnlineChapter(manga, currentChapter);
      void refreshAll;
      toast(`Saved (${res.pageCount}p) to Local Downloads`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Download failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Initial scroll in webtoon mode when resuming from bookmark/history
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

  const handleWebtoonScroll = useCallback(() => {
    const el = webtoonRef.current;
    if (!el || mode !== 'webtoon' || pages.length === 0) return;
    const mid = el.getBoundingClientRect().top + el.clientHeight * 0.38;
    let bestIdx = 0;
    let bestDist = Infinity;
    pageRefs.current.forEach((img, idx) => {
      const r = img.getBoundingClientRect();
      const center = (r.top + r.bottom) / 2;
      const dist = Math.abs(center - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    setPageIndex(bestIdx);
  }, [mode, pages.length]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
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
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [drawer, mode, zoom, goNext, goPrev]);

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
    if (zoom > 1.05 || mode === 'webtoon' || settings?.enableClickZones === false) {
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

  const chapterDisplay = `${currentChapter.chapter ? `Ch. ${currentChapter.chapter}` : 'One-Shot'}${
    currentChapter.title ? ` — ${currentChapter.title}` : ''
  }`;
  const pageLabel =
    mode === 'double' && displayedIndices.length === 2
      ? `${displayedIndices[0] + 1}–${displayedIndices[1] + 1} / ${pages.length}`
      : `${pageIndex + 1} / ${pages.length}`;

  const retryUrl = (idx: number, rawUrl: string) => {
    const attempt = failedPages[idx] ?? 0;
    return attempt > 0 ? `${rawUrl}&retry=${attempt}` : rawUrl;
  };

  return (
    <div
      ref={rootRef}
      className={`reader-root bg-black ${isFullscreen ? 'fullscreen' : ''}`}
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
              {manga.title}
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
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 320 }}>
                {chapterDisplay}
              </span>
              <span className="badge badge-dark">{currentChapter.language.toUpperCase()}</span>
              <span className="badge badge-dark">MangaDex</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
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
            className={`reader-hud-btn ${activeBookmark ? 'active' : ''}`}
            disabled={pages.length === 0}
            onClick={() => void toggleBookmark()}
            title={activeBookmark ? 'Remove bookmark (B)' : 'Bookmark this page (B)'}
          >
            <Bookmark size={16} fill={activeBookmark ? 'currentColor' : 'none'} />
          </button>
          <button
            className="reader-hud-btn reader-desktop-only"
            disabled={saving}
            onClick={handleSaveCbz}
            title="Save chapter as .cbz locally"
          >
            {saving ? <Loader2 size={15} className="spin" /> : <Download size={16} />}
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
            className="reader-hud-btn"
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
          <Loader2 size={30} className="spin" color="var(--accent)" />
          <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }}>
            Loading pages from MangaDex...
          </span>
        </div>
      ) : error ? (
        <div className="reader-stage" style={{ flexDirection: 'column', gap: 14, padding: 24 }}>
          <p style={{ margin: 0, color: '#fca5a5', fontSize: 15 }}>{error}</p>
          <button className="btn btn-secondary" onClick={handleClose}>
            Go Back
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
              gap: settings?.webtoonGap ?? 6,
              transform: zoom !== 1 ? `scale(${zoom})` : undefined,
              transformOrigin: 'top center',
            }}
          >
            {pages.map((p) => (
              <img
                key={`${currentChapter.id}-${p.index}-${failedPages[p.index] ?? 0}`}
                ref={(el) => {
                  if (el) pageRefs.current.set(p.index, el);
                  else pageRefs.current.delete(p.index);
                }}
                className="reader-page-img"
                src={retryUrl(p.index, p.url)}
                alt={p.name}
                loading="lazy"
                decoding="async"
                onError={() =>
                  setFailedPages((prev) => {
                    const nextAttempt = (prev[p.index] ?? 0) + 1;
                    if (nextAttempt > 2) return prev;
                    return { ...prev, [p.index]: nextAttempt };
                  })
                }
                style={{
                  width: '100%',
                  maxWidth: settings?.webtoonMaxWidth ?? 920,
                  height: 'auto',
                  margin: '0 auto',
                  filter: imageFilter,
                }}
              />
            ))}
            {nextChapter && (
              <div style={{ padding: '28px 0 36px' }}>
                <button
                  className="btn btn-primary btn-lg"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentChapter(nextChapter);
                  }}
                >
                  Next Chapter: {nextChapter.chapter ?? ''}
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
            if (settings?.enableClickZones !== false) {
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
          style={{ cursor: zoom > 1.05 ? (isDragging ? 'grabbing' : 'grab') : 'default' }}
        >
          <div
            ref={spreadRef}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: visualSpread.length > 1 ? 6 : 0,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: isDragging ? 'none' : 'transform 140ms ease',
            }}
          >
            {visualSpread.map((idx) => {
              const p = pages[idx];
              if (!p) return null;
              const attempts = failedPages[idx] ?? 0;
              if (attempts >= 3) {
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
                        setFailedPages((prev) => ({ ...prev, [idx]: 0 }));
                      }}
                    >
                      Retry
                    </button>
                  </div>
                );
              }
              return (
                <img
                  key={`${currentChapter.id}-${idx}-${attempts}`}
                  className="reader-page-img"
                  src={retryUrl(idx, p.url)}
                  alt={p.name}
                  decoding="async"
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth > img.naturalHeight * 1.15) {
                      setWidePages((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
                    }
                  }}
                  onError={() =>
                    setFailedPages((prev) => ({ ...prev, [idx]: (prev[idx] ?? 0) + 1 }))
                  }
                  style={{
                    maxHeight: '100%',
                    maxWidth: visualSpread.length > 1 ? 'calc(50% - 4px)' : '100%',
                    objectFit: 'contain',
                    filter: imageFilter,
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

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
              setCurrentChapter(nextChapter);
            }}
            style={{
              position: 'fixed',
              bottom: hudVisible ? 84 : 26,
              right: 26,
              zIndex: 45,
              boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            }}
          >
            Continue to Ch. {nextChapter.chapter ?? nextChapter.title}
            <ChevronRight size={15} />
          </button>
        )}

      {/* Bottom HUD */}
      {!loading && !error && pages.length > 0 && (
        <footer className={`reader-hud-bottom ${hudVisible ? '' : 'hidden'}`}>
          <div className="reader-desktop-only" style={{ display: 'flex', alignItems: 'center', gap: 12, maxWidth: 1120, margin: '0 auto' }}>
            <button
              className="reader-hud-btn"
              disabled={!prevChapter}
              onClick={() => prevChapter && setCurrentChapter(prevChapter)}
              title="Previous chapter ([)"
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
              onChange={(e) => {
                const idx = Number(e.target.value);
                setPageIndex(idx);
                if (mode === 'webtoon') {
                  pageRefs.current.get(idx)?.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              aria-label="Page scrubber"
            />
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
              onClick={() => nextChapter && setCurrentChapter(nextChapter)}
              title="Next chapter (])"
            >
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="reader-mobile-nav">
            <button
              className="reader-hud-btn"
              disabled={!prevChapter}
              onClick={() => prevChapter && setCurrentChapter(prevChapter)}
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
              onClick={() => nextChapter && setCurrentChapter(nextChapter)}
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
              className="reader-mobile-act-btn"
              disabled={saving}
              onClick={handleSaveCbz}
            >
              {saving ? <Loader2 size={17} className="spin" /> : <Download size={17} />}
              <span>Save CBZ</span>
            </button>
          </div>
        </footer>
      )}

      {/* Chapters Drawer */}
      {drawer === 'chapters' && (
        <aside className="reader-drawer">
          <div className="modal-header" style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
              Chapters ({chapters.length})
            </h3>
            <button
              className="reader-hud-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setDrawer('none')}
            >
              <X size={16} />
            </button>
          </div>
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            {chapters.map((ch) => {
              const active = ch.id === currentChapter.id;
              return (
                <button
                  key={ch.id}
                  onClick={() => {
                    setCurrentChapter(ch);
                    setDrawer('none');
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '9px 12px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active ? 'rgba(var(--accent-rgb), 0.24)' : 'rgba(255,255,255,0.04)',
                    border: active
                      ? '1px solid rgba(var(--accent-rgb), 0.5)'
                      : '1px solid transparent',
                    color: '#f4f4f5',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: active ? 600 : 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ch.chapter ? `Ch. ${ch.chapter}` : 'One-Shot'}
                      {ch.title ? ` — ${ch.title}` : ''}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.55)', marginTop: 2 }}>
                      {ch.pages} pages{ch.scanlationGroup ? ` · ${ch.scanlationGroup}` : ''}
                    </div>
                  </div>
                  <span className="badge badge-dark">{ch.language.toUpperCase()}</span>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* Display Settings Drawer */}
      {drawer === 'settings' && (
        <aside className="reader-drawer">
          <div className="modal-header" style={{ borderColor: 'rgba(255,255,255,0.1)' }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Display Settings</h3>
            <button
              className="reader-hud-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setDrawer('none')}
            >
              <X size={16} />
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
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
