import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Globe, HardDrive, Heart, Loader2, ShieldOff, Star } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { titleGradient } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';
import type { OnlineFeedSort, OnlineMangaItem, OnlineSource, OnlineSourceHealth } from '@/lib/types';

let lastAutoOpenedNhCode = '';

export function OnlineLibraryView() {
  const {
    searchQuery,
    setAppMode,
    openOnlineSeries,
    openOnlineContextMenu,
    isOnlineFavorite,
    toggleOnlineFavorite,
    settings,
    updateSettings,
    toast,
  } = useApp();

  const [source, setSource] = useState<OnlineSource>('anilist');
  const [sort, setSort] = useState<OnlineFeedSort>('trending');
  const [genre, setGenre] = useState<string>('all');
  const [genres, setGenres] = useState<string[]>([]);
  const [items, setItems] = useState<OnlineMangaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [debouncedQuery, setDebouncedQuery] = useState(searchQuery.trim());
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});
  const [sourceHealth, setSourceHealth] = useState<OnlineSourceHealth[] | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const fetchSeqRef = useRef(0);

  const checkHealth = useCallback(() => {
    setCheckingHealth(true);
    window.akasha
      .checkOnlineSourcesHealth()
      .then(setSourceHealth)
      .catch(() => {})
      .finally(() => setCheckingHealth(false));
  }, []);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  const includeNsfw = settings?.showOnlineNsfw ?? false;
  const onlineLang = settings?.onlineLanguage ?? 'prefer_en';

  useEffect(() => {
    window.akasha.getOnlineGenres().then(setGenres).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 320);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    if (debouncedQuery !== lastAutoOpenedNhCode) {
      lastAutoOpenedNhCode = '';
    }
  }, [debouncedQuery]);

  const fetchPage = useCallback(
    async (targetPage: number, append: boolean) => {
      const seq = ++fetchSeqRef.current;
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setFailedCovers({});
      }
      try {
        const res = await window.akasha.browseOnline({
          source,
          sort,
          query: debouncedQuery || undefined,
          genre: genre !== 'all' ? genre : undefined,
          page: targetPage,
          perPage: 20,
          includeNsfw,
          language: onlineLang,
        });
        if (seq !== fetchSeqRef.current) return;
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPage(res.page);
        setHasNextPage(res.hasNextPage);
        if (
          !append &&
          targetPage === 1 &&
          source === 'nhentai' &&
          /^#?\d{4,7}$/.test(debouncedQuery) &&
          res.items.length === 1 &&
          lastAutoOpenedNhCode !== debouncedQuery
        ) {
          lastAutoOpenedNhCode = debouncedQuery;
          openOnlineSeries(res.items[0]);
        }
      } catch {
        if (seq !== fetchSeqRef.current) return;
        toast('Could not load online catalog. Check your connection.', 'error');
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [source, sort, debouncedQuery, genre, includeNsfw, onlineLang, openOnlineSeries, toast]
  );

  useEffect(() => {
    fetchPage(1, false);
  }, [fetchPage]);

  const toggleOnlineNsfw = async () => {
    const next = !includeNsfw;
    await updateSettings({ showOnlineNsfw: next });
    toast(
      next ? 'Online NSFW enabled (18+ results shown)' : 'Online NSFW hidden (safe & suggestive only)',
      'info'
    );
  };

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>Browse Online</span>
          </h1>
          <p className="page-subtitle">
            {source === 'anilist'
              ? 'Discovery & rankings via AniList · English prioritized with fallback to all readable languages'
              : source === 'comick'
                ? 'Discovery & rankings via ComicK · Chapters matched via MangaDex & WeebCentral'
                : source === 'weebcentral'
                  ? 'Direct catalog & official English chapters via WeebCentral'
                  : source === 'nhentai'
                    ? '18+ doujinshi & gallery catalog via nhentai'
                    : 'Direct catalog via MangaDex · English prioritized with fallback to all readable languages'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {sourceHealth && (
            <button
              className="btn btn-subtle btn-sm"
              onClick={checkHealth}
              disabled={checkingHealth}
              title={sourceHealth
                .map((s) => `${s.name}: ${s.ok ? `OK (${s.latencyMs}ms)` : s.error || 'Down'}`)
                .join('\n')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Activity
                size={13}
                color={sourceHealth.every((s) => s.ok) ? '#10B981' : '#F59E0B'}
                className={checkingHealth ? 'spin' : ''}
              />
              <span>
                {sourceHealth.filter((s) => s.ok).length}/{sourceHealth.length} Sources Online
              </span>
            </button>
          )}
          <button
            className={`btn btn-sm ${includeNsfw ? 'btn-danger' : 'btn-subtle'}`}
            onClick={toggleOnlineNsfw}
            title="Toggle online 18+ results (off by default)"
          >
            <ShieldOff size={13} />
            {includeNsfw ? 'NSFW: On' : 'NSFW: Off'}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setAppMode('local')}>
            <HardDrive size={13} />
            Back to Local
          </button>
        </div>
      </div>

      {/* Source & sort controls */}
      <div className="filter-bar">
        <div className="pill-group">
          {(
            [
              ['anilist', 'AniList Discover'],
              ['mangadex', 'MangaDex Catalog'],
              ['comick', 'ComicK'],
              ['weebcentral', 'WeebCentral'],
              ['nhentai', 'nhentai'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              className={`pill ${source === val ? 'active' : ''}`}
              onClick={() => setSource(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pill-group">
          {(
            [
              ['trending', 'Trending'],
              ['popular', 'Popular'],
              ['top_rated', 'Top Rated'],
              ['latest', 'Latest'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              className={`pill ${sort === val ? 'active' : ''}`}
              onClick={() => setSort(val)}
            >
              {label}
            </button>
          ))}
        </div>

        {genres.length > 0 && (
          <select
            className="select"
            style={{ width: 160, height: 32, padding: '0 10px' }}
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            aria-label="Filter by genre"
          >
            <option value="all">All Genres</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '80px 0',
            gap: 12,
          }}
        >
          <Loader2 size={26} className="spin" color="var(--accent)" />
          <span style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
            Loading{' '}
            {source === 'anilist'
              ? 'AniList'
              : source === 'comick'
                ? 'ComicK'
                : source === 'weebcentral'
                  ? 'WeebCentral'
                  : source === 'nhentai'
                    ? 'nhentai'
                    : 'MangaDex'}
            ...
          </span>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Globe size={28} />}
          title={source === 'nhentai' && !includeNsfw ? 'NSFW filter is enabled' : 'No online results'}
          description={
            source === 'nhentai' && !includeNsfw
              ? 'nhentai contains 18+ content. Toggle "NSFW: Off" in the top-right to browse nhentai.'
              : debouncedQuery
                ? `No matches found for "${debouncedQuery}". Try switching sources.`
                : 'Could not retrieve titles right now. Check your internet connection or switch sources.'
          }
          action={
            <button className="btn btn-secondary" onClick={() => fetchPage(1, false)}>
              Retry
            </button>
          }
        />
      ) : (
        <>
          <div className={`series-grid size-${settings?.cardSize ?? 'medium'}`}>
            {items.map((item) => (
              <div
                key={item.key}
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
                  {item.coverUrl && !failedCovers[item.key] ? (
                    <img
                      className="series-poster-img"
                      src={item.coverUrl}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      onError={() => setFailedCovers((prev) => ({ ...prev, [item.key]: true }))}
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
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {item.rating != null && (
                        <span
                          className="badge badge-dark"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                        >
                          <Star size={9} fill="#FBBF24" color="#FBBF24" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                      <button
                        className={`series-fav-dot ${isOnlineFavorite(item.key) ? 'active' : ''}`}
                        title={isOnlineFavorite(item.key) ? 'Remove from Online Favorites' : 'Add to Online Favorites'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleOnlineFavorite(item);
                        }}
                      >
                        <Heart
                          size={12}
                          fill={isOnlineFavorite(item.key) ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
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
            ))}
          </div>

          {hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 28 }}>
              <button
                className="btn btn-secondary btn-lg"
                disabled={loadingMore}
                onClick={() => fetchPage(page + 1, true)}
              >
                {loadingMore ? <Loader2 size={15} className="spin" /> : null}
                {loadingMore ? 'Loading more...' : 'Load More'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
