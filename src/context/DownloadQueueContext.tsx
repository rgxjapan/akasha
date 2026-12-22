import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useApp } from '@/context/AppContext';
import type { OnlineChapter, OnlineChapterSourceOption, OnlineMangaItem } from '@/lib/types';

export interface DownloadQueueTask {
  id: string;
  manga: OnlineMangaItem;
  chapter: OnlineChapter;
  chapterSources?: OnlineChapterSourceOption[];
  status: 'queued' | 'downloading' | 'done' | 'error';
  pageCurrent: number;
  pageTotal: number;
  providerUsed?: string;
  error?: string;
}

interface DownloadQueueContextValue {
  tasks: DownloadQueueTask[];
  paused: boolean;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  enqueueChapters: (
    manga: OnlineMangaItem,
    chapters: OnlineChapter[],
    chapterSources?: OnlineChapterSourceOption[]
  ) => number;
  pauseQueue: () => void;
  resumeQueue: () => void;
  cancelTask: (id: string) => void;
  clearCompleted: () => void;
  clearAll: () => void;
}

const DownloadQueueContext = createContext<DownloadQueueContextValue | null>(null);

function buildCandidates(
  ch: OnlineChapter,
  chapterSources?: OnlineChapterSourceOption[]
): Array<{ chapter: OnlineChapter; label: string; prio: number }> {
  const normNum = (v: string | null) => (v ? v.trim().replace(/^0+(?=\d)/, '') : '');
  const targetNum = normNum(ch.chapter);
  const sourcePriority = (src: string) =>
    src === 'mangadex' ? 3 : src === 'weebcentral' ? 2 : src === 'mangapill' ? 1 : 0;

  const candidates: Array<{ chapter: OnlineChapter; label: string; prio: number }> = [];
  const seenIds = new Set<string>();

  if (chapterSources && chapterSources.length > 0 && targetNum) {
    for (const src of chapterSources) {
      const match = src.chapters.find(
        (c) => normNum(c.chapter) === targetNum && (c.language === ch.language || c.language === 'en')
      );
      if (match && !seenIds.has(match.id)) {
        seenIds.add(match.id);
        candidates.push({ chapter: match, label: src.label, prio: sourcePriority(src.source) });
      }
    }
    candidates.sort((a, b) => {
      if (b.chapter.pages !== a.chapter.pages) return b.chapter.pages - a.chapter.pages;
      return b.prio - a.prio;
    });
  }

  if (!seenIds.has(ch.id)) {
    const fallbackLabel = ch.id.startsWith('wc:')
      ? 'WeebCentral'
      : ch.id.startsWith('mp:')
        ? 'MangaPill'
        : ch.id.startsWith('nh:')
          ? 'nhentai'
          : 'MangaDex';
    candidates.unshift({ chapter: ch, label: fallbackLabel, prio: 0 });
  }
  return candidates;
}

export function DownloadQueueProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useApp();
  const [tasks, setTasks] = useState<DownloadQueueTask[]>([]);
  const [paused, setPaused] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const processingRef = useRef(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  useEffect(() => {
    return window.akasha.onOnlineDownloadProgress((p) => {
      setTasks((prev) =>
        prev.map((t) =>
          t.status === 'downloading' && t.chapter.id === p.chapterId
            ? { ...t, pageCurrent: p.current, pageTotal: p.total || t.pageTotal }
            : t
        )
      );
    });
  }, []);

  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const processNext = useCallback(async () => {
    if (processingRef.current || pausedRef.current) return;
    const next = tasksRef.current.find((t) => t.status === 'queued');
    if (!next) return;

    processingRef.current = true;
    setTasks((prev) =>
      prev.map((t) => (t.id === next.id ? { ...t, status: 'downloading' } : t))
    );

    try {
      const candidates = buildCandidates(next.chapter, next.chapterSources);
      let lastErr: unknown = null;
      let saved = false;
      for (const cand of candidates) {
        try {
          const res = await window.akasha.downloadOnlineChapter(next.manga, cand.chapter);
          setTasks((prev) =>
            prev.map((t) =>
              t.id === next.id
                ? {
                    ...t,
                    status: 'done',
                    pageCurrent: res.pageCount,
                    pageTotal: res.pageCount,
                    providerUsed: cand.label,
                  }
                : t
            )
          );
          saved = true;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!saved) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === next.id
              ? {
                  ...t,
                  status: 'error',
                  error: lastErr instanceof Error ? lastErr.message : 'Download failed',
                }
              : t
          )
        );
      }
    } finally {
      processingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!paused && !processingRef.current && tasks.some((t) => t.status === 'queued')) {
      void processNext();
    }
  }, [tasks, paused, processNext]);

  const enqueueChapters = useCallback(
    (
      manga: OnlineMangaItem,
      chapters: OnlineChapter[],
      chapterSources?: OnlineChapterSourceOption[]
    ) => {
      if (chapters.length === 0) return 0;
      let addedCount = 0;
      setTasks((prev) => {
        const existingActive = new Set(
          prev
            .filter((t) => t.status === 'queued' || t.status === 'downloading')
            .map((t) => t.chapter.id)
        );
        const fresh: DownloadQueueTask[] = [];
        for (const ch of chapters) {
          if (existingActive.has(ch.id)) continue;
          existingActive.add(ch.id);
          fresh.push({
            id: `${ch.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            manga,
            chapter: ch,
            chapterSources,
            status: 'queued',
            pageCurrent: 0,
            pageTotal: ch.pages || 0,
          });
        }
        addedCount = fresh.length;
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      if (chapters.length > 0) {
        setDrawerOpen(true);
        toast(`Queued ${chapters.length} chapter(s) for CBZ download`, 'info');
      }
      return addedCount;
    },
    [toast]
  );

  const pauseQueue = useCallback(() => setPaused(true), []);
  const resumeQueue = useCallback(() => setPaused(false), []);
  const cancelTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id || t.status === 'downloading'));
  }, []);
  const clearCompleted = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status === 'queued' || t.status === 'downloading'));
  }, []);
  const clearAll = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status === 'downloading'));
  }, []);

  return (
    <DownloadQueueContext.Provider
      value={{
        tasks,
        paused,
        drawerOpen,
        setDrawerOpen,
        enqueueChapters,
        pauseQueue,
        resumeQueue,
        cancelTask,
        clearCompleted,
        clearAll,
      }}
    >
      {children}
    </DownloadQueueContext.Provider>
  );
}

export function useDownloadQueue() {
  const ctx = useContext(DownloadQueueContext);
  if (!ctx) throw new Error('useDownloadQueue must be used inside DownloadQueueProvider');
  return ctx;
}
