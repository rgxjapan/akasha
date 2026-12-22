import type { ChapterFormat, Series } from './types';

// WebView2 (Windows) exposes Tauri custom URI schemes as http://<scheme>.localhost/,
// while WKWebView / WebKitGTK use <scheme>://localhost/. The Rust side routes on the path only.
const AKASHA_ORIGIN =
  typeof navigator !== 'undefined' && /Windows|Android/i.test(navigator.userAgent)
    ? 'http://akasha.localhost'
    : 'akasha://localhost';

/** Build a URL for the app's internal `akasha` protocol, e.g. akashaUrl('page/12/0'). */
export function akashaUrl(route: string): string {
  return `${AKASHA_ORIGIN}/${route.replace(/^\/+/, '')}`;
}

export function coverUrl(filePath: string | null | undefined): string | null {
  if (!filePath) return null;
  return akashaUrl(`cover?path=${encodeURIComponent(filePath)}`);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function formatRelativeTime(timestamp: number | null | undefined): string {
  if (!timestamp) return 'Never';
  const diff = Date.now() - timestamp;
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function formatLabel(fmt: ChapterFormat): string {
  switch (fmt) {
    case 'folder':
      return 'IMG';
    case 'cbz':
      return 'CBZ';
    case 'cbr':
      return 'CBR';
    case 'cb7':
      return 'CB7';
    case 'pdf':
      return 'PDF';
    case 'gdrive':
      return 'GDRIVE';
    default:
      return String(fmt).toUpperCase();
  }
}

export function getSeriesProgressPct(series: Series): number {
  if (series.chapterCount === 0) return 0;
  if (series.readChapterCount >= series.chapterCount) return 100;
  if (series.totalPages > 0) {
    return Math.min(99, Math.round((series.readPages / series.totalPages) * 100));
  }
  return Math.round((series.readChapterCount / series.chapterCount) * 100);
}

export function isSeriesCompleted(series: Series): boolean {
  return series.chapterCount > 0 && series.readChapterCount >= series.chapterCount;
}

export function isSeriesInProgress(series: Series): boolean {
  if (isSeriesCompleted(series)) return false;
  return series.readChapterCount > 0 || series.readPages > 0 || Boolean(series.lastReadAt);
}

export function hexToRgbString(hex: string): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(num)) return '59, 130, 246';
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

/**
 * Generates a tasteful fallback gradient cover color from a series title string.
 */
export function titleGradient(title: string): string {
  const palettes = [
    ['#1e3a8a', '#3b82f6'],
    ['#312e81', '#6366f1'],
    ['#134e4a', '#14b8a6'],
    ['#4c1d95', '#8b5cf6'],
    ['#7f1d1d', '#ef4444'],
    ['#78350f', '#f59e0b'],
    ['#1f2937', '#64748b'],
    ['#831843', '#ec4899'],
  ];
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  const [a, b] = palettes[Math.abs(hash) % palettes.length];
  return `linear-gradient(155deg, ${a} 0%, ${b} 100%)`;
}
