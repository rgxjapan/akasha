import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  FolderPlus,
  Heart,
  LayoutGrid,
  List,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import {
  coverUrl,
  formatLabel,
  getSeriesProgressPct,
  isSeriesCompleted,
  isSeriesInProgress,
  titleGradient,
} from '@/lib/api';
import { SeriesCard } from '@/components/SeriesCard';
import { EmptyState } from '@/components/EmptyState';
import { OnlineLibraryView } from '@/views/OnlineLibraryView';
import type { ChapterFormat, ReadStatus } from '@/lib/types';

type SortKey = 'title' | 'recent' | 'added' | 'author' | 'rating' | 'chapters' | 'progress';

export function LibraryView() {
  const {
    series,
    libraries,
    searchQuery,
    setSearchQuery,
    settings,
    updateSettings,
    addLibraryFolder,
    openSeries,
    openReader,
    openContextMenu,
    toggleFavorite,
    appMode,
  } = useApp();

  const [readFilter, setReadFilter] = useState<'all' | ReadStatus>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | ChapterFormat>('all');
  const [libraryFilter, setLibraryFilter] = useState<number | 'all'>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [nsfwFilter, setNsfwFilter] = useState<'all' | 'safe' | 'nsfw'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('title');
  const [sortAsc, setSortAsc] = useState(true);
  const [showFilters, setShowFilters] = useState(false);

  const viewMode = settings?.libraryViewMode ?? 'grid';
  const cardSize = settings?.cardSize ?? 'medium';

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const s of series) {
      for (const g of s.genres) set.add(g);
      for (const t of s.tags) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [series]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = series.filter((s) => {
      if (libraryFilter !== 'all' && s.libraryId !== libraryFilter) return false;
      if (formatFilter !== 'all' && !s.formats.includes(formatFilter)) return false;
      if (readFilter === 'unread' && (isSeriesInProgress(s) || isSeriesCompleted(s))) return false;
      if (readFilter === 'reading' && !isSeriesInProgress(s)) return false;
      if (readFilter === 'completed' && !isSeriesCompleted(s)) return false;
      if (tagFilter !== 'all' && !s.genres.includes(tagFilter) && !s.tags.includes(tagFilter)) {
        return false;
      }
      if (nsfwFilter === 'safe' && s.isNsfw) return false;
      if (nsfwFilter === 'nsfw' && !s.isNsfw) return false;
      if (q) {
        const hay = `${s.title} ${s.author} ${s.artist} ${s.publisher} ${s.genres.join(' ')} ${s.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'title':
          cmp = a.sortTitle.localeCompare(b.sortTitle, undefined, { numeric: true, sensitivity: 'base' });
          break;
        case 'recent':
          cmp = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
          break;
        case 'added':
          cmp = b.addedAt - a.addedAt;
          break;
        case 'author':
          cmp = (a.author || 'zzz').localeCompare(b.author || 'zzz');
          break;
        case 'rating':
          cmp = (b.rating ?? -1) - (a.rating ?? -1);
          break;
        case 'chapters':
          cmp = b.chapterCount - a.chapterCount;
          break;
        case 'progress':
          cmp = getSeriesProgressPct(b) - getSeriesProgressPct(a);
          break;
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [series, searchQuery, readFilter, formatFilter, libraryFilter, tagFilter, nsfwFilter, sortKey, sortAsc]);

  const activeFiltersCount =
    (readFilter !== 'all' ? 1 : 0) +
    (formatFilter !== 'all' ? 1 : 0) +
    (libraryFilter !== 'all' ? 1 : 0) +
    (tagFilter !== 'all' ? 1 : 0) +
    (nsfwFilter !== 'all' ? 1 : 0);

  if (appMode === 'online') {
    return <OnlineLibraryView />;
  }

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Library</h1>
          <p className="page-subtitle">
            {filtered.length} of {series.length} series
            {searchQuery.trim() ? ` matching "${searchQuery.trim()}"` : ''}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            className={`btn ${showFilters || activeFiltersCount > 0 ? 'btn-secondary' : 'btn-subtle'}`}
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={14} />
            Filters {activeFiltersCount > 0 ? `(${activeFiltersCount})` : ''}
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <select
              className="select"
              style={{ width: 148, height: 32, padding: '0 10px' }}
              value={sortKey}
              onChange={(e) => {
                const key = e.target.value as SortKey;
                setSortKey(key);
                setSortAsc(key === 'title' || key === 'author');
              }}
              aria-label="Sort by"
            >
              <option value="title">Title</option>
              <option value="recent">Recently Read</option>
              <option value="added">Date Added</option>
              <option value="author">Author</option>
              <option value="rating">Rating</option>
              <option value="chapters">Chapter Count</option>
              <option value="progress">Progress</option>
            </select>
            <button
              className="icon-btn"
              onClick={() => setSortAsc((v) => !v)}
              title={sortAsc ? 'Ascending' : 'Descending'}
            >
              <ArrowUpDown size={15} />
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              background: 'var(--bg-subtle)',
              borderRadius: 6,
              padding: 2,
              border: '1px solid var(--border-subtle)',
            }}
          >
            <button
              className={`icon-btn icon-btn-sm ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => updateSettings({ libraryViewMode: 'grid' })}
              title="Poster grid"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              className={`icon-btn icon-btn-sm ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => updateSettings({ libraryViewMode: 'list' })}
              title="Compact list"
            >
              <List size={15} />
            </button>
          </div>

          <button className="btn btn-primary" onClick={addLibraryFolder}>
            <FolderPlus size={14} />
            Add Folder
          </button>
        </div>
      </div>

      {/* Primary status pills */}
      <div className="filter-bar">
        <div className="pill-group">
          {(
            [
              ['all', 'All'],
              ['reading', 'In Progress'],
              ['unread', 'Unread'],
              ['completed', 'Completed'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              className={`pill ${readFilter === val ? 'active' : ''}`}
              onClick={() => setReadFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pill-group">
          {(['all', 'folder', 'cbz', 'cbr', 'cb7', 'pdf'] as const).map((fmt) => (
            <button
              key={fmt}
              className={`pill ${formatFilter === fmt ? 'active' : ''}`}
              onClick={() => setFormatFilter(fmt)}
            >
              {fmt === 'all' ? 'All Formats' : formatLabel(fmt)}
            </button>
          ))}
        </div>
      </div>

      {/* Expanded secondary filters */}
      {showFilters && (
        <div
          className="settings-card"
          style={{ marginBottom: 18, flexWrap: 'wrap', gap: 16, justifyContent: 'flex-start' }}
        >
          {libraries.length > 1 && (
            <div style={{ minWidth: 180 }}>
              <label className="field-label">Library Folder</label>
              <select
                className="select"
                value={libraryFilter}
                onChange={(e) =>
                  setLibraryFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                }
              >
                <option value="all">All Folders</option>
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name} ({lib.seriesCount})
                  </option>
                ))}
              </select>
            </div>
          )}

          {allTags.length > 0 && (
            <div style={{ minWidth: 190 }}>
              <label className="field-label">Genre / Tag</label>
              <select
                className="select"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
              >
                <option value="all">All Genres & Tags</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          )}

          {viewMode === 'grid' && (
            <div style={{ minWidth: 160 }}>
              <label className="field-label">Poster Size</label>
              <select
                className="select"
                value={cardSize}
                onChange={(e) =>
                  updateSettings({ cardSize: e.target.value as 'compact' | 'medium' | 'large' })
                }
              >
                <option value="compact">Compact</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
            </div>
          )}

          {(settings?.showNsfw ?? true) && (
            <div style={{ minWidth: 150 }}>
              <label className="field-label">Content Rating</label>
              <select
                className="select"
                value={nsfwFilter}
                onChange={(e) => setNsfwFilter(e.target.value as 'all' | 'safe' | 'nsfw')}
              >
                <option value="all">All Content</option>
                <option value="safe">Safe Only</option>
                <option value="nsfw">NSFW (18+) Only</option>
              </select>
            </div>
          )}

          {activeFiltersCount > 0 && (
            <button
              className="btn btn-subtle"
              style={{ alignSelf: 'flex-end' }}
              onClick={() => {
                setReadFilter('all');
                setFormatFilter('all');
                setLibraryFilter('all');
                setTagFilter('all');
                setNsfwFilter('all');
              }}
            >
              Reset filters
            </button>
          )}
        </div>
      )}

      {/* Content */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={28} />}
          title={series.length === 0 ? 'Your library is empty' : 'No matching series'}
          description={
            series.length === 0
              ? 'Add a local folder containing manga chapters, CBZ, CBR, CB7, or PDF files.'
              : 'Try adjusting your search or clearing the active filters.'
          }
          action={
            series.length === 0 ? (
              <button className="btn btn-primary" onClick={addLibraryFolder}>
                <FolderPlus size={15} /> Add Folder
              </button>
            ) : (
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery('');
                  setReadFilter('all');
                  setFormatFilter('all');
                  setLibraryFilter('all');
                  setTagFilter('all');
                  setNsfwFilter('all');
                }}
              >
                Clear search & filters
              </button>
            )
          }
        />
      ) : viewMode === 'grid' ? (
        <div className={`series-grid size-${cardSize}`}>
          {filtered.map((s) => (
            <SeriesCard key={s.id} series={s} />
          ))}
        </div>
      ) : (
        <div className="series-list win10-explorer-list">
          <div className="win10-explorer-header">
            <span style={{ flex: 1 }}>Name</span>
            <span style={{ width: 140 }}>Format</span>
            <span style={{ width: 96, textAlign: 'right' }}>Progress</span>
            <span style={{ width: 112, textAlign: 'right' }}>Actions</span>
          </div>
          {filtered.map((s) => {
            const img = coverUrl(s.coverPath);
            const pct = getSeriesProgressPct(s);
            return (
              <div
                key={s.id}
                className="series-list-row"
                onClick={() => openSeries(s.id)}
                onContextMenu={(e) => openContextMenu(e, s)}
              >
                <div className="series-list-thumb">
                  {img ? (
                    <img src={img} alt={s.title} loading="lazy" decoding="async" />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        background: titleGradient(s.title),
                      }}
                    />
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{s.title}</span>
                    {s.isNsfw && <span className="badge badge-nsfw">18+</span>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 2 }}>
                    {[s.author, s.year, `${s.chapterCount} ch.`].filter(Boolean).join(' · ')}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 5 }}>
                  {s.formats.map((f) => (
                    <span key={f} className="badge badge-subtle">
                      {formatLabel(f)}
                    </span>
                  ))}
                </div>

                <div style={{ width: 96 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4, textAlign: 'right' }}>
                    {pct}%
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <button
                  className="icon-btn icon-btn-sm"
                  style={{ color: s.isFavorite ? '#FB7185' : undefined }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavorite(s.id);
                  }}
                >
                  <Heart size={15} fill={s.isFavorite ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (s.resumeChapterId) openReader(s.resumeChapterId, s.resumePage);
                  }}
                >
                  <Play size={12} fill="currentColor" />
                  Read
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
