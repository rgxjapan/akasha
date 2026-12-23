import { useEffect, useState } from 'react';
import {
  Bookmark,
  ChevronRight,
  Clock,
  Compass,
  Flame,
  Heart,
  Info,
  Loader2,
  Play,
  RefreshCw,
  Star,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatRelativeTime, titleGradient } from '@/lib/api';
import type { OnlineMangaItem } from '@/lib/types';

function OnlineCard({ item }: { item: OnlineMangaItem }) {
  const { openOnlineSeries, isOnlineFavorite, toggleOnlineFavorite, openOnlineContextMenu } = useApp();
  const [imgFailed, setImgFailed] = useState(false);
  const fav = isOnlineFavorite(item.key);

  return (
    <div
      className="series-card"
      tabIndex={0}
      onClick={() => openOnlineSeries(item)}
      onContextMenu={(e) => openOnlineContextMenu(e, item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openOnlineSeries(item);
        }
      }}
    >
      <div className="series-poster-wrap">
        {item.coverUrl && !imgFailed ? (
          <img
            className="series-poster-img"
            src={item.coverUrl}
            alt={item.title}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div
            className="series-poster-fallback"
            style={{ background: titleGradient(item.title) }}
          >
            <span>{item.title}</span>
          </div>
        )}

        <div className="series-badges-top">
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            <span className="badge badge-dark">{item.formatLabel}</span>
            {item.isNsfw && <span className="badge badge-nsfw">18+</span>}
            {item.rating != null && (
              <span
                className="badge badge-dark"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
              >
                <Star size={9} fill="#FBBF24" color="#FBBF24" />
                {item.rating.toFixed(1)}
              </span>
            )}
          </div>
          <button
            className={`series-fav-dot ${fav ? 'active' : ''}`}
            title={fav ? 'Remove online favorite' : 'Add online favorite'}
            onClick={(e) => {
              e.stopPropagation();
              toggleOnlineFavorite(item);
            }}
          >
            <Heart size={13} fill={fav ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>

      <div className="series-card-title" title={item.title}>
        {item.title}
      </div>
      <div className="series-card-meta">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {item.author || item.genres[0] || item.source}
        </span>
        <span style={{ flexShrink: 0 }}>{item.year ?? ''}</span>
      </div>
    </div>
  );
}

export function OnlineHomeView() {
  const {
    onlineHistory,
    onlineFavorites,
    onlineBookmarks,
    onlineUpdates,
    checkingOnlineUpdates,
    checkOnlineFollowUpdates,
    onlineHomeFeeds,
    onlineHomeLoading,
    loadOnlineHomeFeeds,
    openOnlineSeries,
    openOnlineReader,
    openOnlineContextMenu,
    setOnlineRoute,
  } = useApp();

  useEffect(() => {
    loadOnlineHomeFeeds(false).catch(() => {});
  }, [loadOnlineHomeFeeds]);

  const latestRead = onlineHistory[0] ?? null;
  const heroManga = latestRead?.manga ?? onlineHomeFeeds?.trending[0] ?? null;
  const heroProgress =
    latestRead && latestRead.totalPages > 0
      ? Math.min(100, Math.round(((latestRead.pageIndex + 1) / latestRead.totalPages) * 100))
      : 0;

  return (
    <div className="view-container">
      {/* Hero Banner */}
      {heroManga && (
        <section className="hero-banner">
          {(heroManga.bannerUrl || heroManga.coverUrl) && (
            <div
              className="hero-bg"
              style={{ backgroundImage: `url("${heroManga.bannerUrl || heroManga.coverUrl}")` }}
            />
          )}
          <div className="hero-scrim" />

          <div className="hero-cover" onClick={() => openOnlineSeries(heroManga)}>
            {heroManga.coverUrl ? (
              <img src={heroManga.coverUrl} alt={heroManga.title} decoding="async" />
            ) : (
              <div
                className="series-poster-fallback"
                style={{ background: titleGradient(heroManga.title) }}
              >
                {heroManga.title}
              </div>
            )}
          </div>

          <div className="hero-info">
            <div className="hero-eyebrow">
              {latestRead ? <Clock size={12} /> : <Flame size={12} />}
              {latestRead ? `Continue Reading Online · ${latestRead.chapterLabel}` : 'Trending on AniList'}
            </div>
            <h1 className="hero-title">{heroManga.title}</h1>
            <div className="hero-meta">
              {heroManga.author && <span>{heroManga.author}</span>}
              {heroManga.year && <span>• {heroManga.year}</span>}
              <span className="badge badge-dark">{heroManga.formatLabel}</span>
              {heroManga.rating != null && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  • <Star size={12} fill="#FBBF24" color="#FBBF24" /> {heroManga.rating.toFixed(1)}
                </span>
              )}
            </div>

            <p className="hero-synopsis">
              {heroManga.synopsis ||
                'Discover trending manga, manhwa, and webtoons on AniList and stream readable chapters directly via MangaDex.'}
            </p>

            <div className="hero-actions">
              {latestRead ? (
                <button
                  className="btn btn-primary btn-lg"
                  onClick={() =>
                    openOnlineReader(
                      latestRead.manga,
                      latestRead.chapter,
                      latestRead.chapters.length > 0 ? latestRead.chapters : [latestRead.chapter],
                      latestRead.pageIndex
                    )
                  }
                >
                  <Play size={16} fill="currentColor" />
                  Resume · Page {latestRead.pageIndex + 1}
                </button>
              ) : (
                <button
                  className="btn btn-primary btn-lg"
                  onClick={() => openOnlineSeries(heroManga)}
                >
                  <Play size={16} fill="currentColor" />
                  Read Online
                </button>
              )}
              <button
                className="btn btn-secondary btn-lg"
                onClick={() => openOnlineSeries(heroManga)}
              >
                <Info size={15} />
                Series Details
              </button>
            </div>

            {latestRead && heroProgress > 0 && (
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
                    {latestRead.chapterLabel} · Page {latestRead.pageIndex + 1}/{latestRead.totalPages} ({heroProgress}%)
                  </span>
                  <span>{formatRelativeTime(latestRead.lastReadAt)}</span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${heroProgress}%` }} />
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Online Stats Strip (2-Sided Windows 10/8 Live Tiles) */}
      <div className="stats-strip">
        <button className="stat-card" style={{ textAlign: 'left' }} onClick={() => setOnlineRoute('browse')}>
          <div className="live-tile-inner">
            <div className="live-tile-face live-tile-front">
              <div className="stat-icon">
                <Compass size={18} />
              </div>
              <div>
                <div className="stat-value">Discover</div>
                <div className="stat-label">AniList + MangaDex</div>
              </div>
            </div>
            <div className="live-tile-face live-tile-back">
              <div className="stat-value">6 Sources</div>
              <div className="stat-label">ComicK · WeebCentral · nhentai</div>
            </div>
          </div>
        </button>
        <button
          className="stat-card live-tile-wide"
          style={{ textAlign: 'left' }}
          onClick={() => {
            if (latestRead) {
              openOnlineReader(
                latestRead.manga,
                latestRead.chapter,
                latestRead.chapters.length > 0 ? latestRead.chapters : [latestRead.chapter],
                latestRead.pageIndex
              );
            } else {
              setOnlineRoute('browse');
            }
          }}
        >
          <div className="live-tile-inner">
            <div className="live-tile-face live-tile-front">
              {latestRead?.manga.coverUrl ? (
                <img
                  src={latestRead.manga.coverUrl}
                  alt=""
                  style={{ width: 44, height: 64, objectFit: 'cover', flexShrink: 0, border: '1px solid rgba(255,255,255,0.28)' }}
                />
              ) : (
                <div className="stat-icon">
                  <Clock size={18} />
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <div className="stat-value">{onlineHistory.length}</div>
                <div className="stat-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {latestRead ? `Continue · ${latestRead.manga.title}` : 'Continue Reading'}
                </div>
              </div>
            </div>
            <div className="live-tile-face live-tile-back">
              <div className="live-tile-back-title">
                {latestRead?.manga.title ?? 'No Recent Reads'}
              </div>
              <div className="stat-label">
                {latestRead ? `${latestRead.chapterLabel} · Page ${latestRead.pageIndex + 1}` : 'Browse Online Catalog ›'}
              </div>
            </div>
          </div>
        </button>
        <button className="stat-card" style={{ textAlign: 'left' }} onClick={() => setOnlineRoute('favorites')}>
          <div className="live-tile-inner">
            <div className="live-tile-face live-tile-front">
              <div className="stat-icon">
                <Heart size={18} />
              </div>
              <div>
                <div className="stat-value">{onlineFavorites.length}</div>
                <div className="stat-label">Online Favorites</div>
              </div>
            </div>
            <div className="live-tile-face live-tile-back">
              <div className="live-tile-back-title">Follow List</div>
              <div className="stat-label">Import/Export CSV & MAL XML</div>
            </div>
          </div>
        </button>
        <button className="stat-card" style={{ textAlign: 'left' }} onClick={() => setOnlineRoute('bookmarks')}>
          <div className="live-tile-inner">
            <div className="live-tile-face live-tile-front">
              <div className="stat-icon">
                <Bookmark size={18} />
              </div>
              <div>
                <div className="stat-value">{onlineBookmarks.length}</div>
                <div className="stat-label">Online Bookmarks</div>
              </div>
            </div>
            <div className="live-tile-face live-tile-back">
              <div className="live-tile-back-title">Saved Pages</div>
              <div className="stat-label">Jump right back to your spot ›</div>
            </div>
          </div>
        </button>
        <button
          className="stat-card"
          style={{ textAlign: 'left' }}
          disabled={checkingOnlineUpdates}
          onClick={() => void checkOnlineFollowUpdates()}
          title="Check followed online manga for newly released chapters"
        >
          <div className="live-tile-inner">
            <div className="live-tile-face live-tile-front">
              <div className="stat-icon">
                <RefreshCw size={18} className={checkingOnlineUpdates ? 'spin' : ''} />
              </div>
              <div>
                <div className="stat-value">
                  {checkingOnlineUpdates ? '...' : onlineUpdates.length}
                </div>
                <div className="stat-label">
                  {checkingOnlineUpdates ? 'Checking...' : 'New Updates'}
                </div>
              </div>
            </div>
            <div className="live-tile-face live-tile-back">
              <div className="live-tile-back-title">Check Follows</div>
              <div className="stat-label">Scan for new chapters now ›</div>
            </div>
          </div>
        </button>
      </div>

      {/* New Chapters in Follows */}
      {onlineUpdates.length > 0 && (
        <section>
          <div className="section-header">
            <h2 className="section-title">New Chapters in Your Follows ({onlineUpdates.length})</h2>
          </div>
          <div className="series-grid size-medium">
            {onlineUpdates.map((u) => (
              <div
                key={u.itemKey}
                className="series-card"
                onClick={() => openOnlineSeries(u.item)}
                onContextMenu={(e) => openOnlineContextMenu(e, u.item)}
              >
                <div className="series-poster-wrap">
                  {u.item.coverUrl ? (
                    <img
                      className="series-poster-img"
                      src={u.item.coverUrl}
                      alt={u.item.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div
                      className="series-poster-fallback"
                      style={{ background: titleGradient(u.item.title) }}
                    >
                      <span>{u.item.title}</span>
                    </div>
                  )}
                  <div className="series-badges-top">
                    <span className="badge badge-accent">+{u.newChapters} New</span>
                    {u.latestChapter && <span className="badge badge-dark">Ch. {u.latestChapter}</span>}
                  </div>
                </div>
                <div className="series-title">{u.item.title}</div>
                <div className="series-sub">
                  {u.latestChapter ? `Latest: Ch. ${u.latestChapter}` : u.latestTitle || `${u.chapterCount} chapters`}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Continue Reading Online */}
      {onlineHistory.length > 0 && (
        <section>
          <div className="section-header">
            <h2 className="section-title">Continue Reading Online</h2>
          </div>
          <div className="series-grid size-medium">
            {onlineHistory.slice(0, 6).map((h) => {
              const pct =
                h.totalPages > 0 ? Math.min(100, Math.round(((h.pageIndex + 1) / h.totalPages) * 100)) : 0;
              return (
                <div
                  key={h.itemKey}
                  className="series-card"
                  onContextMenu={(e) => openOnlineContextMenu(e, h.manga)}
                  onClick={() =>
                    openOnlineReader(
                      h.manga,
                      h.chapter,
                      h.chapters.length > 0 ? h.chapters : [h.chapter],
                      h.pageIndex
                    )
                  }
                >
                  <div className="series-poster-wrap">
                    {h.manga.coverUrl ? (
                      <img
                        className="series-poster-img"
                        src={h.manga.coverUrl}
                        alt={h.manga.title}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div
                        className="series-poster-fallback"
                        style={{ background: titleGradient(h.manga.title) }}
                      >
                        <span>{h.manga.title}</span>
                      </div>
                    )}
                    <div className="series-badges-top">
                      <span className="badge badge-dark">{h.chapterLabel}</span>
                    </div>
                    {pct > 0 && (
                      <div className="series-progress-bar">
                        <div className="series-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="series-card-title" title={h.manga.title}>
                    {h.manga.title}
                  </div>
                  <div className="series-card-meta">
                    <span>Page {h.pageIndex + 1}</span>
                    <span>{formatRelativeTime(h.lastReadAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {onlineHomeLoading && !onlineHomeFeeds ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '40px 0', color: 'var(--text-secondary)' }}>
          <Loader2 size={20} className="spin" color="var(--accent)" />
          <span>Loading Online Home feeds...</span>
        </div>
      ) : onlineHomeFeeds ? (
        <>
          <section>
            <div className="section-header">
              <h2 className="section-title">Trending on AniList</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  className="btn btn-subtle btn-sm"
                  onClick={() => loadOnlineHomeFeeds(true)}
                  disabled={onlineHomeLoading}
                  title="Refresh online feeds"
                >
                  <RefreshCw size={13} className={onlineHomeLoading ? 'spin' : ''} />
                </button>
                <button className="section-link" onClick={() => setOnlineRoute('browse')}>
                  Browse all <ChevronRight size={14} />
                </button>
              </div>
            </div>
            <div className="series-grid size-medium">
              {onlineHomeFeeds.trending.slice(0, 6).map((item) => (
                <OnlineCard key={`tr-${item.key}`} item={item} />
              ))}
            </div>
          </section>

          <section>
            <div className="section-header">
              <h2 className="section-title">Popular Manga & Manhwa</h2>
              <button className="section-link" onClick={() => setOnlineRoute('browse')}>
                Explore <ChevronRight size={14} />
              </button>
            </div>
            <div className="series-grid size-medium">
              {onlineHomeFeeds.popular.slice(0, 6).map((item) => (
                <OnlineCard key={`pop-${item.key}`} item={item} />
              ))}
            </div>
          </section>

          <section>
            <div className="section-header">
              <h2 className="section-title">Latest Updates on MangaDex</h2>
              <button className="section-link" onClick={() => setOnlineRoute('browse')}>
                See more <ChevronRight size={14} />
              </button>
            </div>
            <div className="series-grid size-medium">
              {onlineHomeFeeds.latest.slice(0, 6).map((item) => (
                <OnlineCard key={`lat-${item.key}`} item={item} />
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
