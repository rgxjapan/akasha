import { useEffect, useState } from 'react';
import { Globe, ImagePlus, Loader2, RotateCcw, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { coverUrl, titleGradient } from '@/lib/api';
import type { PublicationStatus, ReadingDirection, ReadingMode } from '@/lib/types';

export function MetadataModal() {
  const { editingSeries, setEditingSeries, refreshAll, toast } = useApp();

  const [title, setTitle] = useState('');
  const [sortTitle, setSortTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [artist, setArtist] = useState('');
  const [publisher, setPublisher] = useState('');
  const [year, setYear] = useState('');
  const [status, setStatus] = useState<PublicationStatus>('unknown');
  const [rating, setRating] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [genres, setGenres] = useState('');
  const [tags, setTags] = useState('');
  const [direction, setDirection] = useState<string>('');
  const [mode, setMode] = useState<string>('');
  const [isNsfw, setIsNsfw] = useState(false);
  const [previewCover, setPreviewCover] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    if (!editingSeries) return;
    setTitle(editingSeries.title);
    setSortTitle(editingSeries.sortTitle);
    setAuthor(editingSeries.author);
    setArtist(editingSeries.artist);
    setPublisher(editingSeries.publisher);
    setYear(editingSeries.year ? String(editingSeries.year) : '');
    setStatus(editingSeries.status);
    setRating(editingSeries.rating != null ? String(editingSeries.rating) : '');
    setSynopsis(editingSeries.synopsis);
    setGenres(editingSeries.genres.join(', '));
    setTags(editingSeries.tags.join(', '));
    setDirection(editingSeries.readingDirection ?? '');
    setMode(editingSeries.readingMode ?? '');
    setIsNsfw(editingSeries.isNsfw);
    setPreviewCover(editingSeries.coverPath);
  }, [editingSeries]);

  if (!editingSeries) return null;

  const parseList = (raw: string) =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const yearNum = year.trim() ? parseInt(year.trim(), 10) : null;
      const ratingNum = rating.trim() ? Math.min(5, Math.max(0, parseFloat(rating.trim()))) : null;
      await window.akasha.updateSeriesMetadata(editingSeries.id, {
        title: title.trim(),
        sortTitle: sortTitle.trim() || title.trim(),
        author,
        artist,
        publisher,
        year: Number.isFinite(yearNum as number) ? yearNum : null,
        status,
        rating: Number.isFinite(ratingNum as number) ? ratingNum : null,
        synopsis,
        genres: parseList(genres),
        tags: parseList(tags),
        readingDirection: direction ? (direction as ReadingDirection) : null,
        readingMode: mode ? (mode as ReadingMode) : null,
        isNsfw,
      });
      await refreshAll();
      toast('Metadata saved', 'success');
      setEditingSeries(null);
    } finally {
      setSaving(false);
    }
  };

  const handlePickCover = async () => {
    const file = await window.akasha.pickImageFile();
    if (!file) return;
    const saved = await window.akasha.setSeriesCoverFromFile(editingSeries.id, file);
    if (saved) {
      setPreviewCover(saved);
      await refreshAll();
      toast('Custom cover updated', 'success');
    }
  };

  const handleResetCover = async () => {
    const saved = await window.akasha.resetSeriesCover(editingSeries.id);
    setPreviewCover(saved);
    await refreshAll();
    toast('Cover reset to default', 'info');
  };

  const handleAutoFill = async () => {
    if (!title.trim()) return;
    setFetching(true);
    try {
      const res = await window.akasha.previewOnlineMetadata(
        title.trim(),
        editingSeries.path,
        isNsfw
      );
      if (!res.ok || !res.metadata) {
        toast(res.message || 'No online match found', 'info');
        return;
      }
      const m = res.metadata;
      if (m.title) setTitle(m.title);
      if (m.author) setAuthor(m.author);
      if (m.artist) setArtist(m.artist);
      if (m.publisher) setPublisher(m.publisher);
      if (m.year != null) setYear(String(m.year));
      if (m.status && m.status !== 'unknown') setStatus(m.status);
      if (m.rating != null) setRating(String(m.rating));
      if (m.synopsis) setSynopsis(m.synopsis);
      if (m.genres?.length) setGenres(m.genres.join(', '));
      if (m.tags?.length) setTags(m.tags.join(', '));
      if (m.readingDirection) setDirection(m.readingDirection);
      if (m.isNsfw) setIsNsfw(true);
      toast(`Auto-filled from ${res.source}: ${res.matchedTitle || m.title || title}`, 'success');
    } finally {
      setFetching(false);
    }
  };

  const img = coverUrl(previewCover);

  return (
    <div className="modal-backdrop" onClick={() => setEditingSeries(null)}>
      <form
        className="modal-panel wide"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSave}
      >
        <div className="modal-header">
          <h2 className="modal-title">Edit Series Metadata</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={fetching}
              onClick={handleAutoFill}
              title="Search AniList, MangaDex, or nhentai v2 using the Title (or numeric gallery code)"
            >
              {fetching ? <Loader2 size={13} className="spin" /> : <Globe size={13} />}
              {fetching ? 'Searching...' : 'Auto-fill from web'}
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              onClick={() => setEditingSeries(null)}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', gap: 22 }}>
          {/* Cover column */}
          <div style={{ width: 148, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                width: '100%',
                aspectRatio: '2 / 3',
                borderRadius: 8,
                overflow: 'hidden',
                boxShadow: 'var(--shadow-poster)',
                background: img ? undefined : titleGradient(title),
              }}
            >
              {img ? (
                <img
                  src={`${img}&t=${Date.now()}`}
                  alt="Cover preview"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <div className="series-poster-fallback">{title}</div>
              )}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handlePickCover}>
              <ImagePlus size={14} />
              Change cover
            </button>
            <button type="button" className="btn btn-subtle btn-sm" onClick={handleResetCover}>
              <RotateCcw size={13} />
              Reset cover
            </button>
          </div>

          {/* Fields column */}
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div style={{ gridColumn: 'span 2' }}>
              <label className="field-label">Title</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div>
              <label className="field-label">Author / Writer</label>
              <input className="input" value={author} onChange={(e) => setAuthor(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Artist / Illustrator</label>
              <input className="input" value={artist} onChange={(e) => setArtist(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Publisher</label>
              <input className="input" value={publisher} onChange={(e) => setPublisher(e.target.value)} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <label className="field-label">Year</label>
                <input
                  className="input"
                  type="number"
                  placeholder="2025"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label">Rating (0–5)</label>
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  min="0"
                  max="5"
                  placeholder="4.8"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="field-label">Publication Status</label>
              <select
                className="select"
                value={status}
                onChange={(e) => setStatus(e.target.value as PublicationStatus)}
              >
                <option value="unknown">Unknown</option>
                <option value="ongoing">Ongoing</option>
                <option value="completed">Completed</option>
                <option value="hiatus">Hiatus</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <label className="field-label">Sort Title</label>
              <input className="input" value={sortTitle} onChange={(e) => setSortTitle(e.target.value)} />
            </div>
            <div>
              <label className="field-label">Reading Direction Override</label>
              <select className="select" value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="">Use default</option>
                <option value="rtl">Right-to-Left (Manga)</option>
                <option value="ltr">Left-to-Right (Comic)</option>
              </select>
            </div>
            <div>
              <label className="field-label">Reading Mode Override</label>
              <select className="select" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="">Use default</option>
                <option value="single">Single Page</option>
                <option value="double">Double-Page Spread</option>
                <option value="webtoon">Vertical Webtoon</option>
              </select>
            </div>
            <div style={{ gridColumn: 'span 2' }}>
              <label className="field-label">Genres (comma separated)</label>
              <input
                className="input"
                placeholder="Sci-Fi, Mystery, Slice of Life"
                value={genres}
                onChange={(e) => setGenres(e.target.value)}
              />
            </div>
            <div style={{ gridColumn: 'span 2' }}>
              <label className="field-label">Tags (comma separated)</label>
              <input
                className="input"
                placeholder="Award Winner, Monochrome, Favorite"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
              />
            </div>
            <div style={{ gridColumn: 'span 2' }}>
              <label className="field-label">Synopsis</label>
              <textarea
                className="textarea"
                value={synopsis}
                onChange={(e) => setSynopsis(e.target.value)}
                rows={4}
              />
            </div>
            <div
              style={{
                gridColumn: 'span 2',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 550 }}>Mark as NSFW (18+)</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Hidden across Home, Library, Favorites, Collections, and Bookmarks when NSFW is hidden
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${isNsfw ? 'on' : ''}`}
                onClick={() => setIsNsfw((v) => !v)}
                aria-label="Mark as NSFW"
              />
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={() => setEditingSeries(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
