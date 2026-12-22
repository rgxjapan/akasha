import { akashaUrl } from '@/lib/api';
import { renderPdfPageToDataUrl, releaseCachedPdfDocument } from '@/lib/pdf';
import type { Chapter } from '@/lib/types';

export interface DetectedChapterSplit {
  subKey: string;
  title: string;
  number: number | null;
  volume: number | null;
  pageStart: number;
  pageEnd: number;
  reason?: string;
}

interface PageVisualStat {
  index: number;
  width: number;
  height: number;
  sat: number;
  white: number;
  black: number;
}

const SAMPLE_W = 48;
const SAMPLE_H = 68;
const MIN_CHAPTER_PAGES = 6;

function analyzeCanvasImage(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  index: number
): PageVisualStat {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, SAMPLE_W, SAMPLE_H);
  ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
  const d = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
  const total = SAMPLE_W * SAMPLE_H;
  let satSum = 0;
  let whitePx = 0;
  let blackPx = 0;
  for (let k = 0; k < d.length; k += 4) {
    const r = d[k];
    const g = d[k + 1];
    const b = d[k + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = (r + g + b) / 3;
    satSum += max === 0 ? 0 : (max - min) / max;
    if (lum > 238) whitePx += 1;
    if (lum < 22) blackPx += 1;
  }
  return {
    index,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    sat: satSum / total,
    white: whitePx / total,
    black: blackPx / total,
  };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      img.src = '';
      reject(new Error('Image load timeout'));
    }, 10000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Image load failed'));
    };
    img.src = url;
  });
}

function filterSpacedStarts(rawStarts: number[], total: number, minGap = MIN_CHAPTER_PAGES): number[] {
  const sorted = Array.from(new Set(rawStarts))
    .filter((i) => i >= minGap && i <= total - minGap)
    .sort((a, b) => a - b);
  const kept: number[] = [];
  for (const s of sorted) {
    if (kept.length === 0 || s - kept[kept.length - 1] >= minGap) {
      kept.push(s);
    }
  }
  return kept;
}

function buildSplitsFromStarts(
  starts: number[],
  total: number,
  prefix: string,
  reason: string
): DetectedChapterSplit[] {
  const boundaries = [0, ...starts.filter((s) => s > 0 && s < total), total];
  const splits: DetectedChapterSplit[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end <= start) continue;
    splits.push({
      subKey: `${prefix}:${start}-${end}`,
      title: `Chapter ${i + 1}`,
      number: i + 1,
      volume: null,
      pageStart: start,
      pageEnd: end,
      reason,
    });
  }
  return splits;
}

/**
 * Pure boundary detector over per-page visual statistics.
 * Combines 3 reliable signals used in real manga/doujinshi compilations:
 *   A. Near-solid white/black title divider pages (e.g., FGO Soushuuhen)
 *   B. Color chapter-cover pages inside a mostly B&W manga (e.g., Angel's Stroke)
 *   C. Sustained resolution shifts between compiled scan releases
 */
export function computeChapterBoundaries(
  stats: PageVisualStat[],
  total: number,
  sampleStep = 1
): { starts: number[]; reason: string } | null {
  if (total < 24 || stats.length < 16) return null;

  // Signal A: Blank / minimal title divider pages (>= 90% white or >= 85% black)
  // Ignore first 2 and last 2 pages (opening credits / back cover)
  const dividerStarts = stats
    .filter((s) => s.index >= 4 && s.index < total - 3)
    .filter((s) => s.white >= 0.90 || s.black >= 0.85)
    .map((s) => s.index);
  const spacedDividers = filterSpacedStarts(dividerStarts, total, MIN_CHAPTER_PAGES);
  if (spacedDividers.length >= 1) {
    return { starts: spacedDividers, reason: 'divider pages' };
  }

  // Signal B: Full-color chapter cover pages inside a mostly black-and-white manga
  const slightlyColored = stats.filter((s) => s.sat >= 0.14).length;
  const isMostlyBW = slightlyColored / stats.length < 0.25;
  if (isMostlyBW) {
    const colorCoverIndices = stats
      .filter((s) => s.index >= 5 && s.index < total - 3)
      .filter((s) => s.sat >= 0.24)
      .map((s) => s.index);

    // Filter out consecutive color pages (e.g., a 2-3 page color opening/insert inside a chapter)
    const isolatedColorStarts: number[] = [];
    for (const idx of colorCoverIndices) {
      const prevWasColor = stats.some(
        (s) => s.index < idx && idx - s.index <= sampleStep && s.sat >= 0.18
      );
      if (!prevWasColor) {
        isolatedColorStarts.push(idx);
      }
    }
    const spacedColor = filterSpacedStarts(isolatedColorStarts, total, MIN_CHAPTER_PAGES);
    if (spacedColor.length >= 1) {
      return { starts: spacedColor, reason: 'color chapter covers' };
    }
  }

  // Signal C: Sustained resolution transitions (new dimensions hold for >= 6 consecutive pages)
  const resStarts: number[] = [];
  const resBucket = (s: PageVisualStat) => `${Math.round(s.width / 40) * 40}x${Math.round(s.height / 50) * 50}`;
  let currentBucket = resBucket(stats[0]);
  let runStart = 0;
  let runCount = 1;
  for (let i = 1; i < stats.length; i++) {
    const b = resBucket(stats[i]);
    if (b === currentBucket) {
      runCount += 1;
    } else {
      // Check if the next bucket sustains for >= 6 pages and isn't a wide spread
      const isWide = stats[i].width > stats[i].height * 1.15;
      if (!isWide) {
        let ahead = 1;
        while (i + ahead < stats.length && resBucket(stats[i + ahead]) === b) ahead += 1;
        if (ahead >= MIN_CHAPTER_PAGES && runCount >= MIN_CHAPTER_PAGES) {
          resStarts.push(stats[i].index);
          currentBucket = b;
          runStart = i;
          runCount = 1;
          continue;
        }
      }
      void runStart;
    }
  }
  const spacedRes = filterSpacedStarts(resStarts, total, MIN_CHAPTER_PAGES);
  if (spacedRes.length >= 1) {
    return { starts: spacedRes, reason: 'page format transitions' };
  }

  return null;
}

/**
 * Inspects pages inside a single-chapter archive/PDF to detect visual chapter
 * separators (blank title dividers, color covers in B&W manga, resolution shifts),
 * and also checks compound numeric gallery codes via nhentai API v2.
 */
export async function detectVisualChaptersForChapter(
  chapter: Chapter,
  activeReaderChapterId: number | null = null,
  onProgress?: (current: number, total: number) => void
): Promise<DetectedChapterSplit[] | null> {
  const total = chapter.pageCount;
  if (total < 16) return null;

  const isPdf = chapter.format === 'pdf';
  const pageOffset = chapter.pageStart ?? 0;

  // 1. Check compound gallery codes first (e.g., "625378 & 645646.pdf") for exact titles + page ratios
  const compoundParts = await window.akasha
    .getCompoundGalleryParts(chapter.path)
    .catch(() => null);

  // 2. Scan pages visually (for PDFs with > 100p, skip visual scan only if compound API already matched)
  const shouldScanVisually = !(isPdf && total > 140 && compoundParts);
  const stats: PageVisualStat[] = [];
  if (shouldScanVisually) {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      // Sample every page for archives (super fast!), and every page up to 120p for PDFs
      const step = isPdf && total > 100 ? 2 : 1;
      try {
        for (let i = 0; i < total; i += step) {
          onProgress?.(i + 1, total);
          try {
            let url: string;
            if (isPdf) {
              const r = await renderPdfPageToDataUrl(chapter.id, pageOffset + i, 220, 0.65, 1);
              url = r.dataUrl;
            } else {
              url = akashaUrl(`page/${chapter.id}/${i}`);
            }
            const img = await loadImage(url);
            stats.push(analyzeCanvasImage(img, canvas, ctx, i));
          } catch {
            // skip unreadable single page
          }
          if (i % 8 === 0) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        if (isPdf && activeReaderChapterId !== chapter.id) {
          releaseCachedPdfDocument(chapter.id);
        }
      }
    }
  }

  const pdfStep = isPdf && total > 100 ? 2 : 1;
  // 3. If compound gallery codes exist, snap proportional API boundaries to the nearest visual divider!
  if (compoundParts && compoundParts.length >= 2) {
    const visual = computeChapterBoundaries(stats, total, pdfStep);
    const apiTotal = compoundParts.reduce((s, p) => s + p.numPages, 0);
    const splits: DetectedChapterSplit[] = [];
    let cursor = 0;
    let apiCursor = 0;
    for (let i = 0; i < compoundParts.length; i++) {
      const part = compoundParts[i];
      apiCursor += part.numPages;
      let end = i === compoundParts.length - 1
        ? total
        : Math.round((apiCursor / apiTotal) * total);
      // Snap to a nearby visual divider within ±10 pages if available
      if (i < compoundParts.length - 1 && visual) {
        const near = visual.starts.find((vs) => Math.abs(vs - end) <= 10 && vs > cursor + 4);
        if (near !== undefined) end = near;
      }
      end = Math.min(total, Math.max(cursor + 1, end));
      splits.push({
        subKey: `api:${part.id}`,
        title: part.title,
        number: i + 1,
        volume: null,
        pageStart: cursor,
        pageEnd: end,
        reason: 'compound code lookup',
      });
      cursor = end;
    }
    if (splits.length >= 2) return splits;
  }

  // 4. Pure visual boundary splits
  const detected = computeChapterBoundaries(stats, total, pdfStep);
  if (!detected || detected.starts.length === 0) return null;

  const prefix = isPdf ? 'pdf' : 'vis';
  const splits = buildSplitsFromStarts(detected.starts, total, prefix, detected.reason);
  return splits.length >= 2 ? splits : null;
}
