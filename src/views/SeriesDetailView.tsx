import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  Circle,
  FolderOpen,
  Globe,
  Heart,
  Layers,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  Scissors,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import {
  coverUrl,
  formatBytes,
  formatLabel,
  formatRelativeTime,
  getSeriesProgressPct,
  isSeriesCompleted,
  titleGradient,
} from '@/lib/api';
import type { Chapter } from '@/lib/types';

export function SeriesDetailView({ seriesId }: { seriesId: number }) {
  const {
    allSeries,
    collections,
    bookmarks,
    goBack,
    openReader,
    toggleFavorite,
    toggleNsfw,
    fetchSeriesMetadata,
    detectChaptersForSeries,
    setEditingSeries,
    setCollectionModalSeries,
    refreshAll,
    toast,
  } = useApp();

  const item = allSeries.find((s) => s.id === seriesId) ?? null;
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [sortAsc, setSortAsc] = useState(true);
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [detectingCh, setDetectingCh] = useState<{ cur: number; tot: number } | null>(null);

  const loadChapters = useCallback(async () => {
    const chs = await window.akasha.getChaptersBySeries(seriesId);
    setChapters(chs);
  }, [seriesId]);

  useEffect(() => {
    loadChapters();
  }, [loadChapters, item?.updatedAt, item?.readChapterCount]);

  if (!item) {
    return (
      <div className="view-container">
        <button className="btn btn-subtle" onClick={goBack}>
          <ArrowLeft size={15} /> Back
        </button>
        <p style={{ marginTop: 20, color: 'var(--text-secondary)' }}>Series not found.</p>
      </div>
    );
  }

  const img = coverUrl(item.coverPath);
  const progress = getSeriesProgressPct(item);
  const completed = isSeriesCompleted(item);
  const seriesBookmarks = bookmarks.filter((b) => b.seriesId === item.id);
  const assignedCollections = collections.filter((c) => item.collectionIds.includes(c.id));
  const displayedChapters = sortAsc ? chapters : [...chapters].reverse();

  return (
    <div className="view-container">
      <button
        className="btn btn-subtle btn-sm"
        style={{ marginBottom: 14, marginLeft: -8 }}
        onClick={goBack}
      >
        <ArrowLeft size={15} /> Back
      </button>

      {/* Blurred Hero Detail Header */}
      <section className="detail-hero">
        {img && (
          <div className="hero-bg" style={{ backgroundImage: `url("${img}")` }} />
        )}
        <div className="hero-scrim" />

        <div className="detail-cover">
          {img ? (
            <img src={img} alt={item.title} />
          ) : (
            <div className="series-poster-fallback" style={{ background: titleGradient(item.title) }}>
              {item.title}
            </div>
          )}
        </div>

        <div className="detail-info">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            {item.status !== 'unknown' && (
              <span className="badge badge-accent">{item.status}</span>
            )}
            {item.isNsfw && (
              <span className="badge badge-nsfw" title="NSFW / 18+">
                18+
              </span>
            )}
            {item.formats.map((f) => (
              <span key={f} className="badge badge-dark">
                {formatLabel(f)}
              </span>
            ))}
            {item.readingDirection && (
              <span className="badge badge-dark">
                {item.readingDirection === 'rtl' ? 'RTL · Manga' : 'LTR · Comic'}
              </span>
            )}
            {item.rating != null && (
              <span
                className="badge badge-dark"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <Star size={10} fill="#FBBF24" color="#FBBF24" /> {item.rating.toFixed(1)}
              </span>
            )}
          </div>

          <h1 className="detail-title">{item.title}</h1>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 14px',
              marginTop: 8,
              fontSize: 13.5,
              color: 'var(--text-secondary)',
            }}
          >
            {item.author && <span>By <strong style={{ color: 'var(--text-primary)' }}>{item.author}</strong></span>}
            {item.artist && item.artist !== item.author && <span>Art by {item.artist}</span>}
            {item.publisher && <span>{item.publisher}</span>}
            {item.year && <span>{item.year}</span>}
          </div>

          <p
            className="selectable"
            style={{
              margin: '14px 0 18px',
              maxWidth: 680,
              fontSize: 13.5,
              lineHeight: 1.6,
              color: 'var(--text-secondary)',
            }}
          >
            {item.synopsis || 'No synopsis added yet. Click Edit to add summary, author, tags, or a custom cover.'}
          </p>

          {(item.genres.length > 0 || item.tags.length > 0 || assignedCollections.length > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 18 }}>
              {item.genres.map((g) => (
                <span key={`g-${g}`} className="badge-subtle">
                  {g}
                </span>
              ))}
              {item.tags.map((t) => (
                <span key={`t-${t}`} className="badge-subtle" style={{ opacity: 0.85 }}>
                  #{t}
                </span>
              ))}
              {assignedCollections.map((c) => (
                <span
                  key={`c-${c.id}`}
                  className="badge-subtle"
                  style={{ borderColor: `${c.accentColor}66`, color: c.accentColor }}
                >
                  ● {c.name}
                </span>
              ))}
            </div>
          )}

          {/* Action bar */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
            <button
              className="btn btn-primary btn-lg"
              disabled={!item.resumeChapterId}
              onClick={() => {
                if (item.resumeChapterId) openReader(item.resumeChapterId, item.resumePage);
              }}
            >
              <Play size={16} fill="currentColor" />
              {item.lastReadAt && !completed
                ? `Continue · P.${item.resumePage + 1}`
                : completed
                  ? 'Read Again'
                  : 'Start Reading'}
            </button>
            <button
              className="btn btn-secondary btn-lg"
              onClick={() => toggleFavorite(item.id)}
              style={{ color: item.isFavorite ? '#FB7185' : undefined }}
            >
              <Heart size={15} fill={item.isFavorite ? 'currentColor' : 'none'} />
              {item.isFavorite ? 'Favorited' : 'Favorite'}
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => toggleNsfw(item.id)}
              style={
                item.isNsfw
                  ? { color: '#FB7185', borderColor: 'rgba(244, 63, 94, 0.45)' }
                  : undefined
              }
              title={item.isNsfw ? 'Remove NSFW mark' : 'Mark as NSFW (18+)'}
            >
              <ShieldAlert size={15} />
              {item.isNsfw ? '18+ NSFW' : 'Mark NSFW'}
            </button>
            {(item.lastReadAt != null || item.readPages > 0) && (
              <button
                className="btn btn-secondary"
                onClick={async () => {
                  await window.akasha.clearSeriesReadHistory(item.id);
                  await refreshAll();
                  toast('Removed from Recently Read & cleared progress', 'success');
                }}
                title="Remove from Continue Reading and clear all chapter progress"
              >
                <RotateCcw size={15} />
                Clear Progress
              </button>
            )}
            <button
              className="btn btn-secondary"
              onClick={() => setCollectionModalSeries(item)}
            >
              <Layers size={15} />
              Collections
            </button>
            <button className="btn btn-secondary" onClick={() => setEditingSeries(item)}>
              <Pencil size={14} />
              Edit
            </button>
            <button
              className="btn btn-secondary"
              disabled={fetchingMeta}
              onClick={async () => {
                setFetchingMeta(true);
                try {
                  await fetchSeriesMetadata(item.id, true);
                } finally {
                  setFetchingMeta(false);
                }
              }}
              title="Auto-fetch title, tags, artist, and synopsis from online databases (supports numeric codes)"
            >
              {fetchingMeta ? <Loader2 size={14} className="spin" /> : <Globe size={14} />}
              {fetchingMeta ? 'Fetching...' : 'Fetch Info'}
            </button>
            <button
              className="btn btn-subtle"
              onClick={async () => {
                await window.akasha.markSeriesRead(item.id, !completed);
                await refreshAll();
                await loadChapters();
                toast(completed ? 'Reset progress' : 'Marked series completed', 'success');
              }}
            >
              {completed ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
              {completed ? 'Reset' : 'Mark Read'}
            </button>
            {!item.path.startsWith('gdrive://') && (
              <button
                className="icon-btn"
                title="Show in File Explorer"
                onClick={() => window.akasha.revealInExplorer(item.path)}
              >
                <FolderOpen size={16} />
              </button>
            )}
          </div>

          {progress > 0 && (
            <div style={{ marginTop: 14, maxWidth: 380 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  marginBottom: 4,
                }}
              >
                <span>
                  {item.readChapterCount} / {item.chapterCount} chapters read
                </span>
                <span>{progress}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Chapters Section */}
      <div className="section-header" style={{ marginTop: 10 }}>
        <h2 className="section-title">Chapters ({chapters.length})</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {chapters.length === 1 && chapters[0].pageCount >= 16 && (
            <button
              className="btn btn-secondary btn-sm"
              disabled={detectingCh !== null}
              onClick={async () => {
                setDetectingCh({ cur: 0, tot: chapters[0].pageCount });
                try {
                  await detectChaptersForSeries(item.id, (cur, tot) =>
                    setDetectingCh({ cur, tot })
                  );
                  await loadChapters();
                } finally {
                  setDetectingCh(null);
                }
              }}
              title="Scan pages inside this book for chapter divider pages, color covers, or compound codes"
            >
              {detectingCh ? <Loader2 size={13} className="spin" /> : <Scissors size={13} />}
              {detectingCh
                ? `Scanning ${detectingCh.cur}/${detectingCh.tot}`
                : 'Detect Chapters'}
            </button>
          )}
          <button className="btn btn-subtle btn-sm" onClick={() => setSortAsc((v) => !v)}>
            Order: {sortAsc ? '1 → End' : 'End → 1'}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {displayedChapters.map((ch) => {
          const chPct = ch.isCompleted
            ? 100
            : ch.pageCount > 0 && ch.currentPage > 0
              ? Math.round(((ch.currentPage + 1) / ch.pageCount) * 100)
              : 0;
          return (
            <div
              key={ch.id}
              className={`chapter-row ${ch.isCompleted ? 'completed' : ''}`}
              onClick={() => openReader(ch.id, ch.isCompleted ? 0 : ch.currentPage)}
            >
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  background: ch.isCompleted
                    ? 'rgba(16,185,129,0.16)'
                    : chPct > 0
                      ? 'rgba(var(--accent-rgb), 0.16)'
                      : 'var(--bg-subtle)',
                  color: ch.isCompleted
                    ? 'var(--success)'
                    : chPct > 0
                      ? 'var(--accent)'
                      : 'var(--text-tertiary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {ch.isCompleted ? <Check size={16} /> : chPct > 0 ? <Play size={13} fill="currentColor" /> : <Circle size={12} />}
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 550, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>{ch.title}</span>
                  <span className="badge badge-subtle" style={{ padding: '1px 6px', fontSize: 10.5 }}>
                    {formatLabel(ch.format)}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 2 }}>
                  {[
                    ch.pageCount > 0 ? `${ch.pageCount} pages` : ch.format === 'pdf' ? 'PDF document' : null,
                    ch.fileSize > 0 ? formatBytes(ch.fileSize) : null,
                    ch.lastReadAt ? `Read ${formatRelativeTime(ch.lastReadAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>

              {chPct > 0 && !ch.isCompleted && (
                <div style={{ width: 92 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3, textAlign: 'right' }}>
                    P.{ch.currentPage + 1}/{ch.pageCount}
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${chPct}%` }} />
                  </div>
                </div>
              )}

              <button
                className="icon-btn icon-btn-sm"
                title={ch.isCompleted ? 'Mark unread' : 'Mark completed'}
                onClick={async (e) => {
                  e.stopPropagation();
                  await window.akasha.markChapterRead(ch.id, !ch.isCompleted);
                  await refreshAll();
                  await loadChapters();
                }}
              >
                {ch.isCompleted ? <RotateCcw size={14} /> : <CheckCircle2 size={15} />}
              </button>
              {!ch.path.startsWith('gdrive://') && (
                <button
                  className="icon-btn icon-btn-sm"
                  title="Show in Explorer"
                  onClick={(e) => {
                    e.stopPropagation();
                    window.akasha.revealInExplorer(ch.path);
                  }}
                >
                  <FolderOpen size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Bookmarks for this series */}
      {seriesBookmarks.length > 0 && (
        <section>
          <div className="section-header">
            <h2 className="section-title">Saved Bookmarks ({seriesBookmarks.length})</h2>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
            {seriesBookmarks.map((bm) => (
              <button
                key={bm.id}
                className="chapter-row"
                style={{ textAlign: 'left', padding: 10 }}
                onClick={() => openReader(bm.chapterId, bm.pageIndex)}
              >
                <Bookmark size={15} color="var(--accent)" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 550 }}>{bm.chapterTitle}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                    Page {bm.pageIndex + 1} {bm.note ? `· ${bm.note}` : ''}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
