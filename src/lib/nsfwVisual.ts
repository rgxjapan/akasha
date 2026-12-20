import type { NSFWJS, PredictionType } from 'nsfwjs/core';
import { akashaUrl } from '@/lib/api';
import { renderPdfPageToDataUrl, releaseCachedPdfDocument } from '@/lib/pdf';
import type { Chapter } from '@/lib/types';

let modelPromise: Promise<NSFWJS> | null = null;

async function getNsfwModel(): Promise<NSFWJS> {
  if (!modelPromise) {
    modelPromise = (async () => {
      const [{ load }, { MobileNetV2Model }] = await Promise.all([
        import('nsfwjs/core'),
        import('nsfwjs/models/mobilenet_v2'),
      ]);
      // Bundle only the compact ~3.5 MB MobileNetV2 model (not InceptionV3 / MobileNetV2Mid)
      const model = await load('MobileNetV2', {
        modelDefinitions: [MobileNetV2Model],
        size: 224,
      });
      return model;
    })().catch((err) => {
      modelPromise = null;
      throw err;
    });
  }
  return modelPromise;
}

function scorePredictions(preds: PredictionType[]): {
  porn: number;
  hentai: number;
  sexy: number;
  isStrongHit: boolean;
  isModerateHit: boolean;
} {
  let porn = 0;
  let hentai = 0;
  let sexy = 0;
  for (const p of preds) {
    if (p.className === 'Porn') porn = p.probability;
    else if (p.className === 'Hentai') hentai = p.probability;
    else if (p.className === 'Sexy') sexy = p.probability;
  }
  const explicit = porn + hentai;
  const isStrongHit = hentai >= 0.78 || porn >= 0.78 || explicit >= 0.80;
  const isModerateHit = explicit >= 0.48 || explicit + sexy >= 0.82;
  return { porn, hentai, sexy, isStrongHit, isModerateHit };
}

function drawUrlToCanvas224(url: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      img.src = '';
      reject(new Error('Image load timeout'));
    }, 10000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 224;
        canvas.height = 224;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, 224, 224);
        ctx.drawImage(img, 0, 0, 224, 224);
        resolve(canvas);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}

function pickSampleTargets(
  chapters: Chapter[],
  maxSamples = 5
): Array<{ chapter: Chapter; pageIndex: number }> {
  const valid = chapters.filter((c) => c.pageCount > 0);
  if (valid.length === 0) return [];

  const totalPages = valid.reduce((sum, c) => sum + c.pageCount, 0);
  const ratios = totalPages <= 5 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.15, 0.35, 0.6, 0.8];
  const seen = new Set<string>();
  const targets: Array<{ chapter: Chapter; pageIndex: number }> = [];

  for (const r of ratios) {
    if (targets.length >= maxSamples) break;
    let globalIdx = Math.min(totalPages - 1, Math.floor(r * totalPages));
    for (const ch of valid) {
      if (globalIdx < ch.pageCount) {
        const key = `${ch.id}:${globalIdx}`;
        if (!seen.has(key)) {
          seen.add(key);
          targets.push({ chapter: ch, pageIndex: globalIdx });
        }
        break;
      }
      globalIdx -= ch.pageCount;
    }
  }
  return targets;
}

export interface VisualNsfwResult {
  isNsfw: boolean;
  checkedPages: number;
  maxScore: number;
}

/**
 * Classifies up to 5 sampled pages inside a manga/comic series offline using
 * the bundled quantized MobileNetV2 NSFW model.
 */
export async function analyzeSeriesContentForNsfw(
  chapters: Chapter[],
  activeReaderChapterId: number | null = null
): Promise<VisualNsfwResult> {
  const targets = pickSampleTargets(chapters, 5);
  if (targets.length === 0) {
    return { isNsfw: false, checkedPages: 0, maxScore: 0 };
  }

  const model = await getNsfwModel();
  let checkedPages = 0;
  let moderateHits = 0;
  let maxScore = 0;
  const touchedPdfIds = new Set<number>();

  try {
    for (const { chapter, pageIndex } of targets) {
      let canvas: HTMLCanvasElement | null = null;
      try {
        let imageUrl: string;
        if (chapter.format === 'pdf') {
          touchedPdfIds.add(chapter.id);
          const absPage = (chapter.pageStart ?? 0) + pageIndex;
          const rendered = await renderPdfPageToDataUrl(chapter.id, absPage, 256, 0.72, 1);
          imageUrl = rendered.dataUrl;
        } else {
          imageUrl = akashaUrl(`page/${chapter.id}/${pageIndex}`);
        }

        canvas = await drawUrlToCanvas224(imageUrl);
        const preds = await model.classify(canvas, 5);
        checkedPages += 1;

        const score = scorePredictions(preds);
        maxScore = Math.max(maxScore, score.porn + score.hentai);

        if (score.isStrongHit) {
          return { isNsfw: true, checkedPages, maxScore };
        }
        if (score.isModerateHit) {
          moderateHits += 1;
          if (moderateHits >= 2) {
            return { isNsfw: true, checkedPages, maxScore };
          }
        }
      } catch {
        // skip unreadable individual sample page
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
      // Yield gently between page inferences so UI stays responsive
      await new Promise((r) => setTimeout(r, 12));
    }
  } finally {
    for (const pid of touchedPdfIds) {
      if (activeReaderChapterId !== pid) {
        releaseCachedPdfDocument(pid);
      }
    }
  }

  return { isNsfw: false, checkedPages, maxScore };
}
