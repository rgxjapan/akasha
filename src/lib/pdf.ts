import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
// Bundle legacy worker cleanly via Vite ?url import (includes polyfills for Chromium 136 / Electron 36)
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { akashaUrl } from './api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// pdf.js support files are copied to <dist>/pdf-assets by vite.config.ts and served with the app itself.
const PDF_ASSET_BASE = new URL('./pdf-assets/', document.baseURI).href;

const PDF_ASSET_OPTIONS = {
  cMapUrl: `${PDF_ASSET_BASE}cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${PDF_ASSET_BASE}standard_fonts/`,
  wasmUrl: `${PDF_ASSET_BASE}wasm/`,
  useSystemFonts: true,
};

interface CachedDoc {
  doc: pdfjsLib.PDFDocumentProxy;
  refs: number;
  pendingDestroy: boolean;
}

const MAX_CACHED_DOCS = 5;
const MAX_RENDER_CACHE = 36;

const docCache = new Map<number, CachedDoc>();
const loadingDocs = new Map<number, Promise<pdfjsLib.PDFDocumentProxy>>();
const renderCache = new Map<string, { dataUrl: string; width: number; height: number }>();
const inFlightRenders = new Map<string, Promise<{ dataUrl: string; width: number; height: number }>>();

function evictOldestDocIfNeeded(): void {
  if (docCache.size < MAX_CACHED_DOCS) return;
  for (const [id, entry] of docCache.entries()) {
    if (entry.refs === 0) {
      docCache.delete(id);
      entry.doc.destroy().catch(() => {});
      if (docCache.size < MAX_CACHED_DOCS) return;
    } else {
      entry.pendingDestroy = true;
    }
  }
}

function retainDoc(chapterId: number): pdfjsLib.PDFDocumentProxy | null {
  const entry = docCache.get(chapterId);
  if (!entry) return null;
  entry.refs += 1;
  // Refresh LRU order
  docCache.delete(chapterId);
  docCache.set(chapterId, entry);
  return entry.doc;
}

function releaseDoc(chapterId: number): void {
  const entry = docCache.get(chapterId);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0 && entry.pendingDestroy) {
    docCache.delete(chapterId);
    entry.doc.destroy().catch(() => {});
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label}`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function openPdfWithFallback(chapterId: number): Promise<pdfjsLib.PDFDocumentProxy> {
  const url = akashaUrl(`pdf/${chapterId}`);
  try {
    // Stream with Range requests first — avoids reading huge PDFs fully into RAM
    const loadingTask = pdfjsLib.getDocument({
      url,
      rangeChunkSize: 65536,
      disableAutoFetch: true,
      disableStream: false,
      ...PDF_ASSET_OPTIONS,
    });
    return await withTimeout(loadingTask.promise, 20000, `open PDF ${chapterId}`);
  } catch {
    // Fallback to direct ArrayBuffer fetch for malformed/non-linearized PDFs
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to fetch PDF (${resp.status})`);
    }
    const buf = await resp.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      ...PDF_ASSET_OPTIONS,
    });
    return await withTimeout(loadingTask.promise, 25000, `open PDF fallback ${chapterId}`);
  }
}

export async function loadPdfDocument(chapterId: number): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = docCache.get(chapterId);
  if (existing) {
    docCache.delete(chapterId);
    docCache.set(chapterId, existing);
    return existing.doc;
  }

  const inflight = loadingDocs.get(chapterId);
  if (inflight) return inflight;

  const task = openPdfWithFallback(chapterId)
    .then((pdf) => {
      evictOldestDocIfNeeded();
      docCache.set(chapterId, { doc: pdf, refs: 0, pendingDestroy: false });
      return pdf;
    })
    .finally(() => {
      loadingDocs.delete(chapterId);
    });

  loadingDocs.set(chapterId, task);
  return task;
}

async function withPdfDocument<T>(
  chapterId: number,
  fn: (pdf: pdfjsLib.PDFDocumentProxy) => Promise<T>
): Promise<T> {
  const doc = await loadPdfDocument(chapterId);
  retainDoc(chapterId);
  try {
    return await fn(doc);
  } finally {
    releaseDoc(chapterId);
  }
}

export async function renderPdfPageToDataUrl(
  chapterId: number,
  pageIndex: number,
  targetWidth = 1280,
  jpegQuality = 0.88,
  maxDpr = 1.5
): Promise<{ dataUrl: string; width: number; height: number }> {
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const effectiveWidth = Math.round(targetWidth * dpr);
  const cacheKey = `${chapterId}:${pageIndex}:${effectiveWidth}`;
  const cached = renderCache.get(cacheKey);
  if (cached) {
    // Refresh LRU
    renderCache.delete(cacheKey);
    renderCache.set(cacheKey, cached);
    return cached;
  }

  const inflight = inFlightRenders.get(cacheKey);
  if (inflight) return inflight;

  const job = withPdfDocument(chapterId, async (pdf) => {
    const pageNumber = Math.max(1, Math.min(pdf.numPages, pageIndex + 1));
    const page = await pdf.getPage(pageNumber);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const rawScale = effectiveWidth / Math.max(1, baseViewport.width);
      const scale = Math.max(0.25, Math.min(3.0, rawScale));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Could not create canvas context');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await withTimeout(
        page.render({ canvas, canvasContext: ctx, viewport }).promise,
        20000,
        `render PDF ${chapterId} p${pageNumber}`
      );
      const width = canvas.width;
      const height = canvas.height;
      const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);

      // Release backing canvas memory promptly
      canvas.width = 0;
      canvas.height = 0;

      const result = { dataUrl, width, height };
      if (renderCache.size >= MAX_RENDER_CACHE) {
        const firstKey = renderCache.keys().next().value;
        if (firstKey) renderCache.delete(firstKey);
      }
      renderCache.set(cacheKey, result);
      return result;
    } finally {
      page.cleanup();
    }
  }).finally(() => {
    inFlightRenders.delete(cacheKey);
  });

  inFlightRenders.set(cacheKey, job);
  return job;
}

export interface PdfChapterSplit {
  subKey: string;
  title: string;
  number: number | null;
  volume: number | null;
  pageStart: number;
  pageEnd: number;
}

function parseOutlineNum(raw: string): { number: number | null; volume: number | null } {
  const volMatch = raw.match(/(?:vol(?:ume)?\.?\s*|v)(\d+(?:\.\d+)?)/i);
  const chMatch = raw.match(/(?:ch(?:apter)?\.?\s*|ep(?:isode)?\.?\s*|c|#)(\d+(?:\.\d+)?)/i);
  const volume = volMatch ? parseFloat(volMatch[1]) : null;
  let number = chMatch ? parseFloat(chMatch[1]) : null;
  if (number === null) {
    const stripped = volMatch ? raw.replace(volMatch[0], ' ') : raw;
    const nums = stripped.match(/(\d+(?:\.\d+)?)/g);
    if (nums && nums.length > 0) number = parseFloat(nums[nums.length - 1]);
  }
  return {
    number: Number.isFinite(number as number) ? number : null,
    volume: Number.isFinite(volume as number) ? volume : null,
  };
}

/**
 * Reads PDF bookmarks/outline to detect bundled chapters (e.g., Ch 1, Ch 2, Ch 3).
 * Returns null if the PDF has fewer than 2 distinct chapter markers.
 */
export async function extractPdfChapterSplits(
  chapterId: number
): Promise<PdfChapterSplit[] | null> {
  return withPdfDocument(chapterId, async (pdf) => {
    const total = pdf.numPages;
    if (total < 4) return null;
    const outline = await pdf.getOutline().catch(() => null);
    if (!outline || outline.length < 2) return null;

    const entries: Array<{ title: string; pageIndex: number }> = [];
    for (const item of outline) {
      const title = (item.title || '').trim();
      if (!title || !item.dest) continue;
      try {
        const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
        if (!Array.isArray(dest) || !dest[0]) continue;
        const pageIndex = await pdf.getPageIndex(dest[0] as Parameters<typeof pdf.getPageIndex>[0]);
        if (Number.isFinite(pageIndex) && pageIndex >= 0 && pageIndex < total) {
          entries.push({ title, pageIndex });
        }
      } catch {
        // skip unresolved outline entries
      }
    }

    if (entries.length < 2) return null;
    entries.sort((a, b) => a.pageIndex - b.pageIndex);

    // Deduplicate entries pointing to the same start page
    const deduped: Array<{ title: string; pageIndex: number }> = [];
    for (const e of entries) {
      if (deduped.length === 0 || deduped[deduped.length - 1].pageIndex !== e.pageIndex) {
        deduped.push(e);
      }
    }
    if (deduped.length < 2) return null;

    // Require outline to look chapter-like (or clearly span sections of >= 2 pages each)
    const chapterLikeCount = deduped.filter((e) =>
      /\b(ch(?:apter|ap)?|ep(?:isode)?|vol(?:ume)?|part|act|prologue|epilogue|extra|omake|bonus)\b/i.test(
        e.title
      )
    ).length;
    if (chapterLikeCount === 0 && deduped.length > 40) return null;

    const splits: PdfChapterSplit[] = [];
    for (let i = 0; i < deduped.length; i++) {
      const start = deduped[i].pageIndex;
      const end = i + 1 < deduped.length ? deduped[i + 1].pageIndex : total;
      if (end <= start) continue;
      const parsed = parseOutlineNum(deduped[i].title);
      splits.push({
        subKey: `pdf:${start}-${end}`,
        title: deduped[i].title,
        number: parsed.number,
        volume: parsed.volume,
        pageStart: start,
        pageEnd: end,
      });
    }

    return splits.length >= 2 ? splits : null;
  });
}

export async function extractPdfCoverAndCount(
  chapterId: number
): Promise<{ pageCount: number; coverDataUrl: string }> {
  return withPdfDocument(chapterId, async (pdf) => {
    const rendered = await renderPdfPageToDataUrl(chapterId, 0, 380, 0.85, 1);
    return {
      pageCount: pdf.numPages,
      coverDataUrl: rendered.dataUrl,
    };
  });
}

/**
 * Release cached PDF document handle promptly when not in use (e.g., after background thumbnailing).
 */
export function releaseCachedPdfDocument(chapterId: number): void {
  const entry = docCache.get(chapterId);
  if (!entry) return;
  if (entry.refs === 0) {
    docCache.delete(chapterId);
    entry.doc.destroy().catch(() => {});
  } else {
    entry.pendingDestroy = true;
  }
}
