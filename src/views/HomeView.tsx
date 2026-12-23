import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock,
  FolderPlus,
  Heart,
  Info,
  Play,
  Sparkles,
  Star,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import {
  coverUrl,
  formatLabel,
  formatRelativeTime,
  getSeriesProgressPct,
  isSeriesCompleted,
  isSeriesInProgress,
  titleGradient,
} from '@/lib/api';
import { SeriesCard } from '@/components/SeriesCard';
import { EmptyState } from '@/components/EmptyState';

export function HomeView() {
  const {
    series,
    allSeries,
    bookmarks,
    stats,
    nsfwCount,
    settings,
    setRoute,
    openSeries,
    openReader,
    addLibraryFolder,
    systemInfo,
    refreshAll,
    toast,
  } = useApp();

  if (series.length === 0) {
    if (allSeries.length > 0 && settings?.showNsfw === false && nsfwCount > 0) {
      return (
        <div className="view-container">
          <EmptyState
            icon={<BookOpen size={30} />}
            title="All series are hidden (NSFW)"
            description={`You have ${nsfwCount} NSFW ${nsfwCount === 1 ? 'series' : 'series'} hidden. Toggle visibility in the title bar or Settings to view them.`}
          />
        </div>
      );
    }
    return (
      <div className="view-container">
        <EmptyState
          icon={<BookOpen size={30} />}
          title="Welcome to Akasha"
          description="Your clean, native Windows 10 manga & comic library. Add a local folder containing image chapters, CBZ, CBR, CB7, or PDF files to get started."
          action={
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn btn-primary btn-lg" onClick={addLibraryFolder}>
                <FolderPlus size={16} />
                Add Library Folder
              </button>
              {systemInfo?.demoLibraryAvailable && (
                <button
                  className="btn btn-secondary btn-lg"
                  onClick={async () => {
                    toast('Loading demo showcase...', 'info');
                    await window.akasha.addDemoLibrary();
                    await refreshAll();
                    toast('Demo library ready', 'success');
                  }}
                >
                  <Sparkles size={16} />
                  Load Demo Showcase
                </button>
              )}
            </div>
          }
        />
      </div>
    );
  }

  const continueReading = [...series]
    .filter((s) => isSeriesInProgress(s) || s.lastReadAt)
    .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));

  const heroSeries = continueReading[0] ?? series[0];
  const heroImg = coverUrl(heroSeries.coverPath);
  const heroProgress = getSeriesProgressPct(heroSeries);
  const heroCompleted = isSeriesCompleted(heroSeries);

  const recentlyAdded = [...series].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
  const favorites = series.filter((s) => s.isFavorite).slice(0, 12);

  return (
    <div className="view-container">
      {/* Hero Banner */}
      <section className="hero-banner">
        {heroImg && (
          <div className="hero-bg" style={{ backgroundImage: `url("${heroImg}")` }} />
        )}
        <div className="hero-scrim" />

        <div className="hero-cover" onClick={() => openSeries(heroSeries.id)}>
          {heroImg ? (
            <img src={heroImg} alt={heroSeries.title} />
          ) : (
            <div className="series-poster-fallback" style={{ background: titleGradient(heroSeries.title) }}>
              {heroSeries.title}
            </div>
          )}
        </div>

        <div className="hero-info">
          <div className="hero-eyebrow">
            <Clock size={12} />
            {heroSeries.lastReadAt && !heroCompleted ? 'Continue Reading' : 'Featured in Your Library'}
          </div>
          <h1 className="hero-title">{heroSeries.title}</h1>
          <div className="hero-meta">
            {heroSeries.author && <span>{heroSeries.author}</span>}
            {heroSeries.year && <span>• {heroSeries.year}</span>}
            <span>
              • {heroSeries.chapterCount}{' '}
              {heroSeries.chapterCount === 1 ? 'chapter' : 'chapters'}
            </span>
            {heroSeries.rating != null && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                • <Star size={12} fill="#FBBF24" color="#FBBF24" /> {heroSeries.rating.toFixed(1)}
              </span>
            )}
            {heroSeries.formats.map((f) => (
              <span key={f} className="badge badge-dark">
                {formatLabel(f)}
              </span>
            ))}
          </div>

          <p className="hero-synopsis">
            {heroSeries.synopsis ||
              'Pick up right where you left off with distraction-free single page, double-page spread, and vertical webtoon reading modes.'}
          </p>

          <div className="hero-actions">
            <button
              className="btn btn-primary btn-lg"
              onClick={() => {
                if (heroSeries.resumeChapterId) {
                  openReader(heroSeries.resumeChapterId, heroSeries.resumePage);
                } else {
                  openSeries(heroSeries.id);
                }
              }}
            >
              <Play size={16} fill="currentColor" />
              {heroSeries.lastReadAt && !heroCompleted
                ? `Resume · Page ${heroSeries.resumePage + 1}`
                : 'Read Now'}
            </button>
            <button className="btn btn-secondary btn-lg" onClick={() => openSeries(heroSeries.id)}>
              <Info size={15} />
              Series Details
            </button>
          </div>

          {heroProgress > 0 && (
            <div className="hero-progress-wrap">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  marginBottom: 5,
                }}
              >
                <span>
                  {heroCompleted
                    ? 'Completed'
                    : `${heroSeries.readChapterCount}/${heroSeries.chapterCount} chapters · ${heroProgress}%`}
                </span>
                {heroSeries.lastReadAt && <span>{formatRelativeTime(heroSeries.lastReadAt)}</span>}
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${heroProgress}%` }} />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Compact Stats Strip (2-Sided Windows 10/8 Live Tiles) */}
      {stats && (
        <div className="stats-strip">
          <button
            className="stat-card"
            style={{ textAlign: 'left' }}
            onClick={() => setRoute('library')}
          >
            <div className="live-tile-inner">
              <div className="live-tile-face live-tile-front">
                <div className="stat-icon">
                  <BookOpen size={18} />
                </div>
                <div>
                  <div className="stat-value">{series.length}</div>
                  <div className="stat-label">Series</div>
                </div>
              </div>
              <div className="live-tile-face live-tile-back">
                <div className="stat-value">{series.reduce((sum, s) => sum + s.chapterCount, 0)}</div>
                <div className="stat-label">Total Chapters · Open Library ›</div>
              </div>
            </div>
          </button>
          <button
            className="stat-card live-tile-wide"
            style={{ textAlign: 'left' }}
            onClick={() => {
              if (continueReading[0]?.resumeChapterId) {
                openReader(continueReading[0].resumeChapterId, continueReading[0].resumePage);
              } else {
                setRoute('library');
              }
            }}
          >
            <div className="live-tile-inner">
              <div className="live-tile-face live-tile-front">
                {continueReading[0]?.coverPath ? (
                  <img
                    src={coverUrl(continueReading[0].coverPath) ?? ''}
                    alt=""
                    style={{ width: 44, height: 64, objectFit: 'cover', flexShrink: 0, border: '1px solid rgba(255,255,255,0.28)' }}
                  />
                ) : (
                  <div className="stat-icon">
                    <Clock size={18} />
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="stat-value">{series.filter((s) => isSeriesInProgress(s)).length}</div>
                  <div className="stat-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {continueReading[0] ? `Continue · ${continueReading[0].title}` : 'In Progress'}
                  </div>
                </div>
              </div>
              <div className="live-tile-face live-tile-back">
                <div className="live-tile-back-title">
                  {continueReading[0]?.title ?? 'No Active Reads'}
                </div>
                <div className="stat-label">
                  {continueReading[0]
                    ? `Resume · Page ${continueReading[0].resumePage + 1} (${continueReading[0].readChapterCount}/${continueReading[0].chapterCount} ch.)`
                    : 'Start reading a series ›'}
                </div>
              </div>
            </div>
          </button>
          <button
            className="stat-card"
            style={{ textAlign: 'left' }}
            onClick={() => setRoute('favorites')}
          >
            <div className="live-tile-inner">
              <div className="live-tile-face live-tile-front">
                <div className="stat-icon">
                  <Heart size={18} />
                </div>
                <div>
                  <div className="stat-value">{series.filter((s) => s.isFavorite).length}</div>
                  <div className="stat-label">Favorites</div>
                </div>
              </div>
              <div className="live-tile-face live-tile-back">
                <div className="live-tile-back-title">Pinned Collection</div>
                <div className="stat-label">View your favorite series ›</div>
              </div>
            </div>
          </button>
          <button
            className="stat-card"
            style={{ textAlign: 'left' }}
            onClick={() => setRoute('bookmarks')}
          >
            <div className="live-tile-inner">
              <div className="live-tile-face live-tile-front">
                <div className="stat-icon">
                  <Bookmark size={18} />
                </div>
                <div>
                  <div className="stat-value">{bookmarks.length}</div>
                  <div className="stat-label">Bookmarks</div>
                </div>
              </div>
              <div className="live-tile-face live-tile-back">
                <div className="stat-value">
                  {series.filter((s) => isSeriesCompleted(s)).length}{' '}
                  <CheckCircle2 size={16} style={{ verticalAlign: 'middle' }} />
                </div>
                <div className="stat-label">Completed Series</div>
              </div>
            </div>
          </button>
        </div>
      )}

      {/* Continue Reading Shelf */}
      {continueReading.length > 0 && (
        <section>
          <div className="section-header">
            <h2 className="section-title">Continue Reading</h2>
            <button className="section-link" onClick={() => setRoute('library')}>
              View all <ChevronRight size={14} />
            </button>
          </div>
          <div className="series-grid size-medium">
            {continueReading.slice(0, 6).map((s) => (
              <SeriesCard key={s.id} series={s} />
            ))}
          </div>
        </section>
      )}

      {/* Favorites Shelf */}
      {favorites.length > 0 && (
        <section>
          <div className="section-header">
            <h2 className="section-title">Favorites</h2>
            <button className="section-link" onClick={() => setRoute('favorites')}>
              View all <ChevronRight size={14} />
            </button>
          </div>
          <div className="series-grid size-medium">
            {favorites.slice(0, 6).map((s) => (
              <SeriesCard key={s.id} series={s} />
            ))}
          </div>
        </section>
      )}

      {/* Recently Added */}
      <section>
        <div className="section-header">
          <h2 className="section-title">Recently Added</h2>
          <button className="section-link" onClick={() => setRoute('library')}>
            Browse library <ChevronRight size={14} />
          </button>
        </div>
        <div className="series-grid size-medium">
          {recentlyAdded.slice(0, 8).map((s) => (
            <SeriesCard key={s.id} series={s} />
          ))}
        </div>
      </section>
    </div>
  );
}
