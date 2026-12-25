import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Compass,
  Eye,
  EyeOff,
  FolderPlus,
  Globe,
  HardDrive,
  Heart,
  Home,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { coverUrl, getSeriesProgressPct, isSeriesCompleted, titleGradient } from '@/lib/api';
import type {
  OnlineFeedSort,
  OnlineMangaItem,
  OnlineSource,
  ReadingDirection,
  ReadingMode,
  Series,
  ThemeMode,
} from '@/lib/types';
import { SeriesDetailView } from '@/views/SeriesDetailView';
import { OnlineSeriesDetailView } from '@/views/OnlineSeriesDetailView';
import { ReaderView } from '@/views/ReaderView';
import { OnlineReaderView } from '@/views/OnlineReaderView';
import { MetadataModal } from '@/components/MetadataModal';
import { CollectionModal } from '@/components/CollectionModal';
import { ToastContainer } from '@/components/ToastContainer';
import { DownloadQueueDrawer } from '@/components/DownloadQueueDrawer';
import appIcon from '../../resources/icon.png';
import './mobile.css';

type MobileTab = 'home' | 'library' | 'favorites' | 'bookmarks' | 'more';
type LibFilter = 'all' | 'reading' | 'unread' | 'completed';

export function MobileApp() {
  const {
    ready,
    systemInfo,
    appMode,
    setAppMode,
    selectedSeriesId,
    selectedOnlineItem,
    activeReaderChapter,
    activeOnlineReader,
    goBack,
    openSeries,
    openReader,
    openOnlineSeries,
    openOnlineReader,
    series,
    libraries,
    bookmarks,
    onlineFavorites,
    onlineBookmarks,
    onlineHomeFeeds,
    onlineHomeLoading,
    loadOnlineHomeFeeds,
    searchQuery,
    setSearchQuery,
    settings,
    updateSettings,
    addLibraryFolder,
    scanAllLibraries,
    isScanning,
    toggleShowNsfw,
    toggleShowOnlineNsfw,
    refreshAll,
    toast,
  } = useApp();

  const [tab, setTab] = useState<MobileTab>('home');
  const [searchOpen, setSearchOpen] = useState(false);
  const [libFilter, setLibFilter] = useState<LibFilter>('all');

  // Online browse state
  const [onlineSource, setOnlineSource] = useState<OnlineSource>('anilist');
  const [onlineSort, setOnlineSort] = useState<OnlineFeedSort>('trending');
  const [onlineItems, setOnlineItems] = useState<OnlineMangaItem[]>([]);
  const [onlinePage, setOnlinePage] = useState(1);
  const [onlineHasMore, setOnlineHasMore] = useState(false);
  const [onlineLoading, setOnlineLoading] = useState(false);

  const isOnline = appMode === 'online';
  const inDetail = selectedSeriesId !== null || selectedOnlineItem !== null;
  const activeNsfwVisible = isOnline
    ? (settings?.showOnlineNsfw ?? false)
    : (settings?.showNsfw ?? true);

  // Load online home feeds when switching to online mode
  useEffect(() => {
    if (isOnline && !onlineHomeFeeds && !onlineHomeLoading) {
      void loadOnlineHomeFeeds();
    }
  }, [isOnline, onlineHomeFeeds, onlineHomeLoading, loadOnlineHomeFeeds]);

  const fetchOnlineBrowse = useCallback(
    async (pageNum: number, append: boolean) => {
      setOnlineLoading(true);
      try {
        const res = await window.akasha.browseOnline({
          source: onlineSource,
          sort: onlineSort,
          query: searchQuery.trim() || undefined,
          page: pageNum,
          perPage: 21,
          includeNsfw: settings?.showOnlineNsfw ?? false,
          language: settings?.onlineLanguage ?? 'prefer_en',
        });
        setOnlineItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setOnlinePage(res.page);
        setOnlineHasMore(res.hasNextPage);
      } catch {
        toast('Failed to load online manga', 'error');
      } finally {
        setOnlineLoading(false);
      }
    },
    [onlineSource, onlineSort, searchQuery, settings?.showOnlineNsfw, settings?.onlineLanguage, toast]
  );

  useEffect(() => {
    if (!isOnline || tab !== 'library') return;
    const t = setTimeout(() => {
      void fetchOnlineBrowse(1, false);
    }, 240);
    return () => clearTimeout(t);
  }, [isOnline, tab, onlineSource, onlineSort, searchQuery, fetchOnlineBrowse]);

  // Filtered local series
  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return series.filter((s) => {
      if (q) {
        const hay = `${s.title} ${s.author} ${s.genres.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (tab === 'favorites' && !s.isFavorite) return false;
      if (tab === 'library') {
        if (libFilter === 'completed' && !isSeriesCompleted(s)) return false;
        if (libFilter === 'unread' && s.readPages > 0) return false;
        if (libFilter === 'reading' && (s.readPages === 0 || isSeriesCompleted(s))) return false;
      }
      return true;
    });
  }, [series, searchQuery, tab, libFilter]);

  const continueReading = useMemo(
    () =>
      series
        .filter((s) => s.lastReadAt && !isSeriesCompleted(s))
        .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))
        .slice(0, 12),
    [series]
  );

  const recentSeries = useMemo(
    () => [...series].sort((a, b) => b.addedAt - a.addedAt).slice(0, 18),
    [series]
  );

  const addAndroidPresetFolder = async (folderPath: string) => {
    try {
      toast(`Scanning ${folderPath}...`, 'info');
      await window.akasha.addLibrary(folderPath);
      await refreshAll();
      toast('Library folder added', 'success');
    } catch {
      toast('Could not open folder — check storage permission', 'error');
    }
  };

  if (!ready) {
    return (
      <div className="m3-shell" data-platform="android" style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <Loader2 size={30} className="spin" color="var(--accent)" />
        <span style={{ fontSize: 14, color: 'var(--m3-on-surface-var)' }}>Loading Akasha…</span>
      </div>
    );
  }

  const renderPosterCard = (s: Series) => {
    const img = coverUrl(s.coverPath);
    const pct = getSeriesProgressPct(s);
    const done = isSeriesCompleted(s);
    const unread = Math.max(0, s.chapterCount - s.readChapterCount);
    return (
      <button key={s.id} className="m3-poster-card" onClick={() => openSeries(s.id)}>
        {img ? (
          <img src={img} alt={s.title} loading="lazy" decoding="async" />
        ) : (
          <div className="m3-poster-fallback" style={{ background: titleGradient(s.title) }}>
            {s.title}
          </div>
        )}
        <div className="m3-poster-badges">
          <div style={{ display: 'flex', gap: 4 }}>
            {!done && unread > 0 && <span className="m3-badge accent">{unread}</span>}
            {done && <span className="m3-badge">Done</span>}
            {s.isNsfw && <span className="m3-badge nsfw">18+</span>}
          </div>
          {s.isFavorite && <Heart size={13} fill="#f43f5e" color="#f43f5e" />}
        </div>
        <div className="m3-poster-gradient">
          <div className="m3-poster-title">{s.title}</div>
          {pct > 0 && !done && (
            <div className="m3-progress-track" style={{ marginTop: 4 }}>
              <div className="m3-progress-fill" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      </button>
    );
  };

  const renderOnlineCard = (item: OnlineMangaItem) => (
    <button key={item.key} className="m3-poster-card" onClick={() => openOnlineSeries(item)}>
      {item.coverUrl ? (
        <img src={item.coverUrl} alt={item.title} loading="lazy" decoding="async" />
      ) : (
        <div className="m3-poster-fallback" style={{ background: titleGradient(item.title) }}>
          {item.title}
        </div>
      )}
      <div className="m3-poster-badges">
        <span className="m3-badge">{item.source}</span>
        {item.isNsfw && <span className="m3-badge nsfw">18+</span>}
      </div>
      <div className="m3-poster-gradient">
        <div className="m3-poster-title">{item.title}</div>
      </div>
    </button>
  );

  const tabTitle: Record<MobileTab, string> = isOnline
    ? {
        home: 'Discover',
        library: 'Browse',
        favorites: 'Following',
        bookmarks: 'Saved',
        more: 'Settings',
      }
    : {
        home: 'Akasha',
        library: 'Library',
        favorites: 'Favorites',
        bookmarks: 'Bookmarks',
        more: 'More',
      };

  return (
    <div className="m3-shell" data-platform="android">
      {/* Top App Bar */}
      <header className="m3-topbar">
        {inDetail ? (
          <>
            <button className="m3-icon-btn" onClick={goBack} aria-label="Back">
              <ArrowLeft size={22} />
            </button>
            <div className="m3-topbar-title">
              <h1>{selectedOnlineItem?.title ?? 'Series Details'}</h1>
            </div>
          </>
        ) : searchOpen ? (
          <div className="m3-searchbar">
            <Search size={18} color="var(--m3-on-surface-var)" />
            <input
              autoFocus
              type="text"
              placeholder={isOnline ? 'Search online manga…' : 'Search your library…'}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (e.target.value.trim() && tab !== 'library') setTab('library');
              }}
            />
            <button
              className="m3-icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={() => {
                setSearchQuery('');
                setSearchOpen(false);
              }}
              aria-label="Close search"
            >
              <X size={18} />
            </button>
          </div>
        ) : (
          <>
            <div className="m3-topbar-title">
              <img src={appIcon} alt="Akasha" />
              <h1>{tabTitle[tab]}</h1>
            </div>
            <div className="m3-mode-pill" role="group" aria-label="Mode">
              <button
                className={`m3-mode-btn ${!isOnline ? 'active' : ''}`}
                onClick={() => setAppMode('local')}
              >
                <HardDrive size={13} />
                Local
              </button>
              <button
                className={`m3-mode-btn ${isOnline ? 'active' : ''}`}
                onClick={() => setAppMode('online')}
              >
                <Globe size={13} />
                Online
              </button>
            </div>
            <button
              className="m3-icon-btn"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
            >
              <Search size={20} />
            </button>
            <button
              className={`m3-icon-btn ${!activeNsfwVisible ? 'active' : ''}`}
              onClick={() => void (isOnline ? toggleShowOnlineNsfw() : toggleShowNsfw())}
              aria-label="Toggle NSFW"
            >
              {activeNsfwVisible ? <Eye size={20} /> : <EyeOff size={20} />}
            </button>
          </>
        )}
      </header>

      {/* Main Content or Detail View */}
      {selectedOnlineItem ? (
        <div className="m3-detail-wrap">
          <OnlineSeriesDetailView key={`on-${selectedOnlineItem.key}`} initialItem={selectedOnlineItem} />
        </div>
      ) : selectedSeriesId !== null ? (
        <div className="m3-detail-wrap">
          <SeriesDetailView key={`loc-${selectedSeriesId}`} seriesId={selectedSeriesId} />
        </div>
      ) : (
        <main className="m3-content">
          {/* LOCAL HOME */}
          {!isOnline && tab === 'home' && (
            <>
              {continueReading.length > 0 && (
                <section className="m3-section">
                  <div className="m3-section-header">
                    <h2 className="m3-section-title">Continue Reading</h2>
                    <button className="m3-text-btn" onClick={() => setTab('library')}>
                      All ({series.length})
                    </button>
                  </div>
                  <div className="m3-carousel">
                    {continueReading.map((s) => {
                      const img = coverUrl(s.coverPath);
                      const pct = getSeriesProgressPct(s);
                      return (
                        <button
                          key={s.id}
                          className="m3-continue-card"
                          onClick={() =>
                            s.resumeChapterId
                              ? openReader(s.resumeChapterId, s.resumePage)
                              : openSeries(s.id)
                          }
                        >
                          <div className="m3-continue-thumb">
                            {img ? (
                              <img src={img} alt={s.title} />
                            ) : (
                              <div className="m3-poster-fallback" style={{ background: titleGradient(s.title) }}>
                                {s.title}
                              </div>
                            )}
                          </div>
                          <div className="m3-continue-info">
                            <div className="m3-continue-title">{s.title}</div>
                            <div className="m3-continue-sub">{pct}% complete</div>
                            <div className="m3-progress-track">
                              <div className="m3-progress-fill" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="m3-section">
                <div className="m3-section-header">
                  <h2 className="m3-section-title">
                    {recentSeries.length > 0 ? 'Recently Added' : 'Your Library'}
                  </h2>
                  {series.length > 0 && (
                    <button
                      className="m3-text-btn"
                      onClick={() => void scanAllLibraries(false)}
                      disabled={isScanning}
                    >
                      {isScanning ? 'Scanning…' : 'Rescan'}
                    </button>
                  )}
                </div>
                {recentSeries.length > 0 ? (
                  <div className="m3-grid">{recentSeries.map(renderPosterCard)}</div>
                ) : (
                  <div className="m3-pref-group" style={{ padding: 20, textAlign: 'center' }}>
                    <BookOpen size={36} color="var(--m3-primary)" style={{ marginBottom: 8 }} />
                    <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
                      No local manga yet
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--m3-on-surface-var)', marginBottom: 14 }}>
                      Add a folder from your phone storage (CBZ, CB7, PDF, or image folders) or switch to Online mode above.
                    </div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                      <button className="m3-pill-btn" onClick={() => void addLibraryFolder()}>
                        <FolderPlus size={16} /> Add Folder
                      </button>
                      <button className="m3-pill-btn tonal" onClick={() => setAppMode('online')}>
                        <Globe size={16} /> Browse Online
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          {/* LOCAL LIBRARY & FAVORITES */}
          {!isOnline && (tab === 'library' || tab === 'favorites') && (
            <>
              {tab === 'library' && (
                <div className="m3-chips">
                  {(
                    [
                      ['all', `All (${series.length})`],
                      ['reading', 'In Progress'],
                      ['unread', 'Unread'],
                      ['completed', 'Completed'],
                    ] as Array<[LibFilter, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      className={`m3-chip ${libFilter === id ? 'active' : ''}`}
                      onClick={() => setLibFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {filteredSeries.length > 0 ? (
                <div className="m3-grid">{filteredSeries.map(renderPosterCard)}</div>
              ) : (
                <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--m3-on-surface-var)' }}>
                  No matching series found.
                </div>
              )}

              {tab === 'library' && (
                <button className="m3-fab" onClick={() => void addLibraryFolder()}>
                  <FolderPlus size={18} />
                  Add Folder
                </button>
              )}
            </>
          )}

          {/* LOCAL BOOKMARKS */}
          {!isOnline && tab === 'bookmarks' && (
            <div className="m3-list">
              {bookmarks.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--m3-on-surface-var)' }}>
                  No bookmarks yet. Tap the bookmark button while reading to save a page.
                </div>
              ) : (
                bookmarks.map((bm) => {
                  const thumb = coverUrl(bm.thumbnailPath || bm.seriesCoverPath);
                  return (
                    <button
                      key={bm.id}
                      className="m3-list-card"
                      onClick={() => openReader(bm.chapterId, bm.pageIndex)}
                    >
                      <div className="m3-list-thumb">
                        {thumb && <img src={thumb} alt={bm.seriesTitle} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="m3-continue-title">{bm.seriesTitle}</div>
                        <div className="m3-continue-sub">
                          {bm.chapterTitle} · Page {bm.pageIndex + 1}
                        </div>
                        {bm.note && (
                          <div style={{ fontSize: 12, color: 'var(--m3-primary)', marginTop: 4 }}>
                            {bm.note}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* ONLINE DISCOVER (HOME) */}
          {isOnline && tab === 'home' && (
            <>
              {onlineHomeLoading && !onlineHomeFeeds ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
                  <Loader2 size={28} className="spin" color="var(--m3-primary)" />
                </div>
              ) : (
                <>
                  {onlineHomeFeeds?.trending && onlineHomeFeeds.trending.length > 0 && (
                    <section className="m3-section">
                      <div className="m3-section-header">
                        <h2 className="m3-section-title">Trending Now</h2>
                        <button className="m3-text-btn" onClick={() => setTab('library')}>
                          Browse All
                        </button>
                      </div>
                      <div className="m3-grid">
                        {onlineHomeFeeds.trending.slice(0, 12).map(renderOnlineCard)}
                      </div>
                    </section>
                  )}
                  {onlineHomeFeeds?.popular && onlineHomeFeeds.popular.length > 0 && (
                    <section className="m3-section">
                      <div className="m3-section-header">
                        <h2 className="m3-section-title">All-Time Popular</h2>
                      </div>
                      <div className="m3-grid">
                        {onlineHomeFeeds.popular.slice(0, 12).map(renderOnlineCard)}
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          )}

          {/* ONLINE BROWSE */}
          {isOnline && tab === 'library' && (
            <>
              <div className="m3-chips">
                {(['anilist', 'mangadex', 'comick', 'nhentai'] as OnlineSource[]).map((src) => (
                  <button
                    key={src}
                    className={`m3-chip ${onlineSource === src ? 'active' : ''}`}
                    onClick={() => setOnlineSource(src)}
                  >
                    {src === 'anilist'
                      ? 'AniList'
                      : src === 'mangadex'
                      ? 'MangaDex'
                      : src === 'comick'
                      ? 'ComicK'
                      : 'nhentai'}
                  </button>
                ))}
              </div>
              <div className="m3-chips">
                {(['trending', 'popular', 'latest'] as OnlineFeedSort[]).map((s) => (
                  <button
                    key={s}
                    className={`m3-chip ${onlineSort === s ? 'active' : ''}`}
                    onClick={() => setOnlineSort(s)}
                  >
                    {s[0].toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>

              {onlineLoading && onlineItems.length === 0 ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
                  <Loader2 size={28} className="spin" color="var(--m3-primary)" />
                </div>
              ) : (
                <>
                  <div className="m3-grid">{onlineItems.map(renderOnlineCard)}</div>
                  {onlineHasMore && (
                    <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                      <button
                        className="m3-pill-btn tonal"
                        onClick={() => void fetchOnlineBrowse(onlinePage + 1, true)}
                        disabled={onlineLoading}
                      >
                        {onlineLoading ? 'Loading…' : 'Load More'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* ONLINE FOLLOWING (FAVORITES) */}
          {isOnline && tab === 'favorites' && (
            <div className="m3-grid">
              {onlineFavorites.length === 0 ? (
                <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '48px 16px', color: 'var(--m3-on-surface-var)' }}>
                  No followed online manga yet.
                </div>
              ) : (
                onlineFavorites.map((fav) => renderOnlineCard(fav.item))
              )}
            </div>
          )}

          {/* ONLINE SAVED (BOOKMARKS) */}
          {isOnline && tab === 'bookmarks' && (
            <div className="m3-list">
              {onlineBookmarks.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--m3-on-surface-var)' }}>
                  No online bookmarks yet.
                </div>
              ) : (
                onlineBookmarks.map((bm) => (
                  <button
                    key={bm.id}
                    className="m3-list-card"
                    onClick={() => {
                      if (bm.manga && bm.chapter) {
                        openOnlineReader(bm.manga, bm.chapter, [bm.chapter], bm.pageIndex);
                      }
                    }}
                  >
                    <div className="m3-list-thumb">
                      {(bm.pageUrl || bm.manga?.coverUrl) && (
                        <img src={bm.pageUrl || bm.manga?.coverUrl || ''} alt={bm.manga?.title || ''} />
                      )}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="m3-continue-title">{bm.manga?.title || 'Online Bookmark'}</div>
                      <div className="m3-continue-sub">
                        {bm.chapterLabel} · Page {bm.pageIndex + 1}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {/* MORE / SETTINGS */}
          {tab === 'more' && settings && (
            <>
              <div className="m3-pref-group-title">Appearance</div>
              <div className="m3-pref-group">
                <div className="m3-pref-row">
                  <div>
                    <div className="m3-pref-row-title">Theme</div>
                    <div className="m3-pref-row-sub">Material You Dark or Light</div>
                  </div>
                  <select
                    className="m3-select"
                    value={settings.theme}
                    onChange={(e) => void updateSettings({ theme: e.target.value as ThemeMode })}
                  >
                    <option value="system">System</option>
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </div>
              </div>

              <div className="m3-pref-group-title">Reader Defaults</div>
              <div className="m3-pref-group">
                <div className="m3-pref-row">
                  <div>
                    <div className="m3-pref-row-title">Reading Mode</div>
                    <div className="m3-pref-row-sub">Default page layout</div>
                  </div>
                  <select
                    className="m3-select"
                    value={settings.defaultReadingMode}
                    onChange={(e) =>
                      void updateSettings({ defaultReadingMode: e.target.value as ReadingMode })
                    }
                  >
                    <option value="single">Single Page</option>
                    <option value="double">Double Spread</option>
                    <option value="webtoon">Webtoon</option>
                  </select>
                </div>
                <div className="m3-pref-row">
                  <div>
                    <div className="m3-pref-row-title">Reading Direction</div>
                    <div className="m3-pref-row-sub">Manga RTL or Comic LTR</div>
                  </div>
                  <select
                    className="m3-select"
                    value={settings.defaultDirection}
                    onChange={(e) =>
                      void updateSettings({ defaultDirection: e.target.value as ReadingDirection })
                    }
                  >
                    <option value="rtl">Right to Left</option>
                    <option value="ltr">Left to Right</option>
                  </select>
                </div>
              </div>

              <div className="m3-pref-group-title">Local Library Folders</div>
              <div className="m3-pref-group">
                {libraries.map((lib) => (
                  <div key={lib.id} className="m3-pref-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="m3-pref-row-title">{lib.name}</div>
                      <div className="m3-pref-row-sub" style={{ wordBreak: 'break-all' }}>
                        {lib.path} · {lib.seriesCount} series
                      </div>
                    </div>
                    <button
                      className="m3-icon-btn"
                      onClick={async () => {
                        await window.akasha.removeLibrary(lib.id);
                        await refreshAll();
                        toast('Library removed', 'info');
                      }}
                      aria-label="Remove library"
                    >
                      <Trash2 size={18} color="var(--m3-danger)" />
                    </button>
                  </div>
                ))}
                <div className="m3-pref-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <button className="m3-pill-btn" onClick={() => void addLibraryFolder()}>
                    <FolderPlus size={16} /> Custom Path
                  </button>
                  <button
                    className="m3-pill-btn tonal"
                    onClick={() => void addAndroidPresetFolder('/storage/emulated/0/Download')}
                  >
                    + /Download
                  </button>
                  <button
                    className="m3-pill-btn tonal"
                    onClick={() => void addAndroidPresetFolder('/storage/emulated/0/Manga')}
                  >
                    + /Manga
                  </button>
                  <button
                    className="m3-pill-btn tonal"
                    onClick={() => void scanAllLibraries(false)}
                    disabled={isScanning}
                  >
                    <RefreshCw size={15} className={isScanning ? 'spin' : ''} /> Rescan
                  </button>
                </div>
              </div>

              <div className="m3-pref-group-title">About</div>
              <div className="m3-pref-group">
                <div className="m3-pref-row">
                  <div>
                    <div className="m3-pref-row-title">Akasha for Android</div>
                    <div className="m3-pref-row-sub">
                      v{systemInfo?.appVersion ?? '6.5.1'} · Standalone Mobile Edition
                    </div>
                  </div>
                  <SlidersHorizontal size={18} color="var(--m3-on-surface-var)" />
                </div>
              </div>
            </>
          )}
        </main>
      )}

      {/* Material 3 Bottom Navigation Bar */}
      {!inDetail && (
        <nav className="m3-navbar" aria-label="Bottom navigation">
          {(
            [
              ['home', isOnline ? 'Discover' : 'Home', <Home size={20} />],
              ['library', isOnline ? 'Browse' : 'Library', isOnline ? <Compass size={20} /> : <BookOpen size={20} />],
              ['favorites', isOnline ? 'Following' : 'Favorites', <Heart size={20} />],
              ['bookmarks', isOnline ? 'Saved' : 'Bookmarks', <Bookmark size={20} />],
              ['more', 'More', <MoreHorizontal size={20} />],
            ] as Array<[MobileTab, string, React.ReactNode]>
          ).map(([id, label, icon]) => (
            <button
              key={id}
              className={`m3-nav-item ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              <span className="m3-nav-pill">{icon}</span>
              <span className="m3-nav-label">{label}</span>
            </button>
          ))}
        </nav>
      )}

      {/* Readers & Shared Overlays */}
      {activeReaderChapter && (
        <ReaderView
          key={`reader-${activeReaderChapter.chapterId}`}
          chapterId={activeReaderChapter.chapterId}
          initialPage={activeReaderChapter.initialPage}
        />
      )}
      {activeOnlineReader && (
        <OnlineReaderView
          key={`online-reader-${activeOnlineReader.manga.key}-${activeOnlineReader.chapter.id}`}
          manga={activeOnlineReader.manga}
          chapter={activeOnlineReader.chapter}
          chapters={activeOnlineReader.chapters}
          initialPage={activeOnlineReader.initialPage}
        />
      )}
      <MetadataModal />
      <CollectionModal />
      <ToastContainer />
      <DownloadQueueDrawer />
    </div>
  );
}
