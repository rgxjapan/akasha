import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Compass,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderPlus,
  Globe,
  HardDrive,
  Heart,
  Home,
  Info,
  Layers,
  Loader2,
  MoreHorizontal,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import {
  coverUrl,
  formatBytes,
  formatRelativeTime,
  getSeriesProgressPct,
  isSeriesCompleted,
  titleGradient,
} from '@/lib/api';
import type {
  CacheBreakdown,
  ChapterFormat,
  FitMode,
  OnlineFeedSort,
  OnlineMangaItem,
  OnlineSource,
  OnlineSourceHealth,
  ReadingDirection,
  ReadingMode,
  ScanReport,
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
type MoreSection = 'hub' | 'collections' | 'appearance' | 'reader' | 'library' | 'online' | 'storage';
type LibFilter = 'all' | 'reading' | 'unread' | 'completed';
type LibSort = 'added' | 'title' | 'recent' | 'chapters' | 'rating';

const ACCENT_PRESETS = ['#3B82F6', '#8B5CF6', '#EC4899', '#10B981', '#F59E0B', '#EF4444'];

function Toggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`m3-switch ${on ? 'on' : ''}`}
      onClick={onToggle}
    />
  );
}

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
    collections,
    bookmarks,
    stats,
    onlineFavorites,
    onlineBookmarks,
    onlineHistory,
    onlineUpdates,
    checkingOnlineUpdates,
    checkOnlineFollowUpdates,
    isOnlineFavorite,
    toggleOnlineFavorite,
    refreshOnlineFavorites,
    removeOnlineHistory,
    removeOnlineBookmark,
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
    toggleFavorite,
    toggleNsfw,
    toggleShowNsfw,
    toggleShowOnlineNsfw,
    fetchSeriesMetadata,
    detectChaptersForSeries,
    runBatchMetadataFetch,
    runDeepNsfwScan,
    metadataFetchStatus,
    nsfwScanStatus,
    setEditingSeries,
    setCollectionModalSeries,
    refreshAll,
    toast,
  } = useApp();

  const [tab, setTab] = useState<MobileTab>('home');
  const [moreSection, setMoreSection] = useState<MoreSection>('hub');
  const [searchOpen, setSearchOpen] = useState(false);
  const [libFilter, setLibFilter] = useState<LibFilter>('all');
  const [libSort, setLibSort] = useState<LibSort>('added');
  const [libFormat, setLibFormat] = useState<'all' | ChapterFormat>('all');
  const [libCollectionId, setLibCollectionId] = useState<number | 'all'>('all');
  const [sheetSeries, setSheetSeries] = useState<Series | null>(null);
  const [sheetOnlineItem, setSheetOnlineItem] = useState<OnlineMangaItem | null>(null);

  // Online browse state
  const [onlineSource, setOnlineSource] = useState<OnlineSource>('anilist');
  const [onlineSort, setOnlineSort] = useState<OnlineFeedSort>('trending');
  const [onlineGenre, setOnlineGenre] = useState<string>('all');
  const [onlineGenres, setOnlineGenres] = useState<string[]>([]);
  const [onlineItems, setOnlineItems] = useState<OnlineMangaItem[]>([]);
  const [onlinePage, setOnlinePage] = useState(1);
  const [onlineHasMore, setOnlineHasMore] = useState(false);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [sourceHealth, setSourceHealth] = useState<OnlineSourceHealth[] | null>(null);

  // Maintenance & reports in More tab
  const [cacheBreakdown, setCacheBreakdown] = useState<CacheBreakdown | null>(null);
  const [scanReports, setScanReports] = useState<ScanReport[]>([]);

  const longPressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);

  const isOnline = appMode === 'online';
  const inDetail = selectedSeriesId !== null || selectedOnlineItem !== null;
  const activeNsfwVisible = isOnline
    ? (settings?.showOnlineNsfw ?? false)
    : (settings?.showNsfw ?? true);

  useEffect(() => {
    window.akasha.getOnlineGenres().then(setOnlineGenres).catch(() => {});
  }, []);

  useEffect(() => {
    if (isOnline && !onlineHomeFeeds && !onlineHomeLoading) {
      void loadOnlineHomeFeeds();
    }
  }, [isOnline, onlineHomeFeeds, onlineHomeLoading, loadOnlineHomeFeeds]);

  const refreshMoreData = useCallback(() => {
    window.akasha.getCacheBreakdown().then(setCacheBreakdown).catch(() => {});
    window.akasha.getScanReports(5).then(setScanReports).catch(() => {});
    window.akasha.checkOnlineSourcesHealth().then(setSourceHealth).catch(() => {});
  }, []);

  useEffect(() => {
    if (tab === 'more') {
      refreshMoreData();
    } else {
      setMoreSection('hub');
    }
  }, [tab, refreshMoreData]);

  const fetchOnlineBrowse = useCallback(
    async (pageNum: number, append: boolean) => {
      setOnlineLoading(true);
      try {
        const res = await window.akasha.browseOnline({
          source: onlineSource,
          sort: onlineSort,
          query: searchQuery.trim() || undefined,
          genre: onlineGenre !== 'all' ? onlineGenre : undefined,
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
    [
      onlineSource,
      onlineSort,
      onlineGenre,
      searchQuery,
      settings?.showOnlineNsfw,
      settings?.onlineLanguage,
      toast,
    ]
  );

  useEffect(() => {
    if (!isOnline || tab !== 'library') return;
    const t = setTimeout(() => {
      void fetchOnlineBrowse(1, false);
    }, 240);
    return () => clearTimeout(t);
  }, [isOnline, tab, onlineSource, onlineSort, onlineGenre, searchQuery, fetchOnlineBrowse]);

  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = series.filter((s) => {
      if (q) {
        const hay = `${s.title} ${s.author} ${s.genres.join(' ')} ${s.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (tab === 'favorites' && !s.isFavorite) return false;
      if (tab === 'library') {
        if (libFilter === 'completed' && !isSeriesCompleted(s)) return false;
        if (libFilter === 'unread' && s.readPages > 0) return false;
        if (libFilter === 'reading' && (s.readPages === 0 || isSeriesCompleted(s))) return false;
        if (libFormat !== 'all' && !s.formats.includes(libFormat)) return false;
        if (libCollectionId !== 'all' && !s.collectionIds.includes(libCollectionId)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (libSort) {
        case 'title':
          return a.title.localeCompare(b.title);
        case 'recent':
          return (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
        case 'chapters':
          return b.chapterCount - a.chapterCount;
        case 'rating':
          return (b.rating ?? 0) - (a.rating ?? 0);
        default:
          return b.addedAt - a.addedAt;
      }
    });
    return list;
  }, [series, searchQuery, tab, libFilter, libFormat, libCollectionId, libSort]);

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
      toast('Could not open folder — check Android storage permission', 'error');
    }
  };

  const handleAddGdrive = async () => {
    const urlOrId = window.prompt('Paste public Google Drive folder URL or ID:');
    if (!urlOrId?.trim()) return;
    const name = window.prompt('Optional library name:', '') ?? undefined;
    try {
      toast('Indexing Google Drive folder…', 'info');
      await window.akasha.addExternalLibrary(urlOrId.trim(), name?.trim() || undefined);
      await refreshAll();
      toast('Google Drive library added', 'success');
    } catch {
      toast('Failed to add Google Drive folder', 'error');
    }
  };

  const handleCreateCollection = async () => {
    const name = window.prompt('Collection name:');
    if (!name?.trim()) return;
    const desc = window.prompt('Description (optional):', '') ?? '';
    await window.akasha.createCollection(name.trim(), desc.trim(), settings?.accentColor ?? '#3B82F6');
    await refreshAll();
    toast('Collection created', 'success');
  };

  const handleExportFollowList = async (format: 'csv' | 'xml') => {
    const res = await window.akasha.exportOnlineFollowList(format);
    if (res) {
      toast(`Exported ${res.count} series to ${res.path}`, 'success');
    }
  };

  const handleImportFollowList = async () => {
    const path = window.prompt(
      'Enter path to CSV or MAL XML file:',
      '/storage/emulated/0/Download/akasha-follow-list.csv'
    );
    if (!path?.trim()) return;
    try {
      const res = await window.akasha.importOnlineFollowList(path.trim());
      if (!res.cancelled) {
        await refreshOnlineFavorites();
        toast(`Imported ${res.importedCount} series (${res.duplicateCount} duplicates)`, 'success');
      }
    } catch {
      toast('Could not read follow list file', 'error');
    }
  };

  if (!ready) {
    return (
      <div
        className="m3-shell"
        data-platform="android"
        style={{ alignItems: 'center', justifyContent: 'center', gap: 14 }}
      >
        <img src={appIcon} alt="Akasha" style={{ width: 68, height: 68, borderRadius: 18 }} />
        <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>Akasha</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--m3-on-surface-var)', fontSize: 13 }}>
          <Loader2 size={16} className="spin" color="var(--accent)" />
          <span>Loading library…</span>
        </div>
      </div>
    );
  }

  const startLongPress = (cb: () => void) => {
    longPressFired.current = false;
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressFired.current = true;
      cb();
    }, 420);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const renderPosterCard = (s: Series) => {
    const img = coverUrl(s.coverPath);
    const pct = getSeriesProgressPct(s);
    const done = isSeriesCompleted(s);
    const unread = Math.max(0, s.chapterCount - s.readChapterCount);
    return (
      <div
        key={s.id}
        className="m3-poster-card"
        onClick={() => {
          if (longPressFired.current) {
            longPressFired.current = false;
            return;
          }
          openSeries(s.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setSheetSeries(s);
        }}
        onPointerDown={(e) => {
          if (e.button === 0) startLongPress(() => setSheetSeries(s));
        }}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerMove={cancelLongPress}
      >
        {img ? (
          <img src={img} alt={s.title} loading="lazy" decoding="async" />
        ) : (
          <div className="m3-poster-fallback" style={{ background: titleGradient(s.title) }}>
            {s.title}
          </div>
        )}
        <div className="m3-poster-badges">
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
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
      </div>
    );
  };

  const renderOnlineCard = (item: OnlineMangaItem) => {
    const fav = isOnlineFavorite(item.key);
    return (
      <div
        key={item.key}
        className="m3-poster-card"
        onClick={() => {
          if (longPressFired.current) {
            longPressFired.current = false;
            return;
          }
          openOnlineSeries(item);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setSheetOnlineItem(item);
        }}
        onPointerDown={(e) => {
          if (e.button === 0) startLongPress(() => setSheetOnlineItem(item));
        }}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerMove={cancelLongPress}
      >
        {item.coverUrl ? (
          <img src={item.coverUrl} alt={item.title} loading="lazy" decoding="async" />
        ) : (
          <div className="m3-poster-fallback" style={{ background: titleGradient(item.title) }}>
            {item.title}
          </div>
        )}
        <div className="m3-poster-badges">
          <div style={{ display: 'flex', gap: 4 }}>
            <span className="m3-badge">{item.source}</span>
            {item.isNsfw && <span className="m3-badge nsfw">18+</span>}
          </div>
          {fav && <Heart size={13} fill="#f43f5e" color="#f43f5e" />}
        </div>
        <div className="m3-poster-gradient">
          <div className="m3-poster-title">{item.title}</div>
        </div>
      </div>
    );
  };

  const moreSubTitle: Record<MoreSection, string> = {
    hub: 'More & Settings',
    collections: 'Collections',
    appearance: 'Appearance',
    reader: 'Reader Settings',
    library: 'Library & Storage',
    online: 'Online & Sync',
    storage: 'Cache & Scan History',
  };

  const tabTitle: Record<MobileTab, string> = isOnline
    ? {
        home: 'Discover',
        library: 'Browse',
        favorites: 'Following',
        bookmarks: 'Saved',
        more: moreSubTitle[moreSection],
      }
    : {
        home: 'Akasha',
        library: 'Library',
        favorites: 'Favorites',
        bookmarks: 'Bookmarks',
        more: moreSubTitle[moreSection],
      };

    return (
    <div className="m3-shell" data-platform="android">
      {/* Clean Material 3 Top App Bar */}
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
        ) : tab === 'more' && moreSection !== 'hub' ? (
          <>
            <button
              className="m3-icon-btn"
              onClick={() => setMoreSection('hub')}
              aria-label="Back to settings"
            >
              <ArrowLeft size={22} />
            </button>
            <div className="m3-topbar-title">
              <h1>{moreSubTitle[moreSection]}</h1>
            </div>
          </>
        ) : searchOpen ? (
          <div className="m3-searchbar">
            <Search size={18} color="var(--m3-on-surface-var)" />
            <input
              autoFocus
              type="text"
              placeholder={isOnline ? 'Search title or nhentai ID…' : 'Search title, author, tags…'}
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
              {tab === 'home' && <img src={appIcon} alt="Akasha" />}
              <h1>{tabTitle[tab]}</h1>
            </div>
            {!isOnline && (
              <button
                className="m3-icon-btn"
                onClick={() => void scanAllLibraries(false)}
                disabled={isScanning}
                title="Rescan library, check chapter splits & fetch missing info"
                aria-label="Rescan library"
              >
                <RefreshCw size={19} className={isScanning ? 'spin' : ''} />
              </button>
            )}
            <button
              className={`m3-mode-chip ${isOnline ? 'online' : ''}`}
              onClick={() => setAppMode(isOnline ? 'local' : 'online')}
              title="Switch Local / Online"
            >
              {isOnline ? <Globe size={14} /> : <HardDrive size={14} />}
              <span>{isOnline ? 'Online' : 'Local'}</span>
            </button>
            <button className="m3-icon-btn" onClick={() => setSearchOpen(true)} aria-label="Search">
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
          <OnlineSeriesDetailView
            key={`on-${selectedOnlineItem.key}`}
            initialItem={selectedOnlineItem}
          />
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
              {stats && stats.totalSeries > 0 && (
                <div className="m3-stats-row">
                  <div className="m3-stat-pill">
                    <div className="m3-stat-val">{stats.totalSeries}</div>
                    <div className="m3-stat-lbl">Series</div>
                  </div>
                  <div className="m3-stat-pill">
                    <div className="m3-stat-val">{stats.totalChapters}</div>
                    <div className="m3-stat-lbl">Chapters</div>
                  </div>
                  <div className="m3-stat-pill">
                    <div className="m3-stat-val">{stats.completedSeries}</div>
                    <div className="m3-stat-lbl">Completed</div>
                  </div>
                  <div className="m3-stat-pill">
                    <div className="m3-stat-val">{stats.totalFavorites}</div>
                    <div className="m3-stat-lbl">Favorites</div>
                  </div>
                </div>
              )}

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
                              <div
                                className="m3-poster-fallback"
                                style={{ background: titleGradient(s.title) }}
                              >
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
                  <div className="m3-pref-group" style={{ padding: 22, textAlign: 'center' }}>
                    <BookOpen size={36} color="var(--m3-primary)" style={{ marginBottom: 8 }} />
                    <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
                      No local manga yet
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--m3-on-surface-var)', marginBottom: 14 }}>
                      Add a folder from storage (CBZ, CB7, PDF, or images) or switch to Online mode.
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
                <>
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
                  <div className="m3-filter-row">
                    <select
                      className="m3-select"
                      value={libSort}
                      onChange={(e) => setLibSort(e.target.value as LibSort)}
                    >
                      <option value="added">Sort: Added</option>
                      <option value="title">Sort: Title A–Z</option>
                      <option value="recent">Sort: Last Read</option>
                      <option value="chapters">Sort: Chapters</option>
                      <option value="rating">Sort: Rating</option>
                    </select>
                    <select
                      className="m3-select"
                      value={libFormat}
                      onChange={(e) => setLibFormat(e.target.value as 'all' | ChapterFormat)}
                    >
                      <option value="all">All Formats</option>
                      <option value="cbz">CBZ / ZIP</option>
                      <option value="cb7">CB7 / 7Z</option>
                      <option value="pdf">PDF</option>
                      <option value="folder">Folder</option>
                      <option value="gdrive">Google Drive</option>
                    </select>
                    {collections.length > 0 && (
                      <select
                        className="m3-select"
                        value={String(libCollectionId)}
                        onChange={(e) =>
                          setLibCollectionId(
                            e.target.value === 'all' ? 'all' : Number(e.target.value)
                          )
                        }
                      >
                        <option value="all">All Collections</option>
                        {collections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.seriesCount})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </>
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
                  No bookmarks yet. Tap the bookmark icon while reading to save a page.
                </div>
              ) : (
                bookmarks.map((bm) => {
                  const thumb = coverUrl(bm.thumbnailPath || bm.seriesCoverPath);
                  return (
                    <div key={bm.id} className="m3-list-card">
                      <button
                        style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, textAlign: 'left' }}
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
                      <button
                        className="m3-icon-btn"
                        aria-label="Delete bookmark"
                        onClick={async () => {
                          await window.akasha.removeBookmark(bm.id);
                          await refreshAll();
                          toast('Bookmark removed', 'info');
                        }}
                      >
                        <Trash2 size={18} color="var(--m3-danger)" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ONLINE DISCOVER */}
          {isOnline && tab === 'home' && (
            <>
              {onlineHistory.length > 0 && (
                <section className="m3-section">
                  <div className="m3-section-header">
                    <h2 className="m3-section-title">Continue Reading</h2>
                  </div>
                  <div className="m3-carousel">
                    {onlineHistory.slice(0, 12).map((h) => (
                      <div key={h.itemKey} className="m3-continue-card">
                        <button
                          style={{ display: 'flex', gap: 10, alignItems: 'center', flex: 1, minWidth: 0, textAlign: 'left' }}
                          onClick={() => {
                            if (h.manga && h.chapter) {
                              openOnlineReader(h.manga, h.chapter, h.chapters ?? [h.chapter], h.pageIndex);
                            } else if (h.manga) {
                              openOnlineSeries(h.manga);
                            }
                          }}
                        >
                          <div className="m3-continue-thumb">
                            {h.manga?.coverUrl && <img src={h.manga.coverUrl} alt={h.manga.title} />}
                          </div>
                          <div className="m3-continue-info">
                            <div className="m3-continue-title">{h.manga?.title}</div>
                            <div className="m3-continue-sub">
                              {h.chapterLabel} · p.{h.pageIndex + 1}
                            </div>
                          </div>
                        </button>
                        <button
                          className="m3-icon-btn"
                          style={{ width: 28, height: 28 }}
                          aria-label="Remove history"
                          onClick={() => void removeOnlineHistory(h.itemKey)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {onlineFavorites.length > 0 && (
                <section className="m3-section">
                  <div className="m3-section-header">
                    <h2 className="m3-section-title">Follow Updates</h2>
                    <button
                      className="m3-text-btn"
                      onClick={() => void checkOnlineFollowUpdates()}
                      disabled={checkingOnlineUpdates}
                    >
                      {checkingOnlineUpdates ? 'Checking…' : 'Check Now'}
                    </button>
                  </div>
                  {onlineUpdates.length > 0 ? (
                    <div className="m3-carousel">
                      {onlineUpdates.map((u) => (
                        <button
                          key={u.item.key}
                          className="m3-continue-card"
                          onClick={() => openOnlineSeries(u.item)}
                        >
                          <div className="m3-continue-thumb">
                            {u.item.coverUrl && <img src={u.item.coverUrl} alt={u.item.title} />}
                          </div>
                          <div className="m3-continue-info">
                            <div className="m3-continue-title">{u.item.title}</div>
                            <div className="m3-continue-sub" style={{ color: 'var(--m3-primary)' }}>
                              {u.latestChapter || u.latestTitle || `+${u.newChapters} new`}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12.5, color: 'var(--m3-on-surface-var)' }}>
                      Tap "Check Now" to check {onlineFavorites.length} followed series for new chapters.
                    </div>
                  )}
                </section>
              )}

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
                  {onlineHomeFeeds?.latest && onlineHomeFeeds.latest.length > 0 && (
                    <section className="m3-section">
                      <div className="m3-section-header">
                        <h2 className="m3-section-title">Latest Updates</h2>
                      </div>
                      <div className="m3-grid">
                        {onlineHomeFeeds.latest.slice(0, 12).map(renderOnlineCard)}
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
                {(['anilist', 'mangadex', 'comick', 'weebcentral', 'mangapill', 'nhentai'] as OnlineSource[]).map(
                  (src) => (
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
                        : src === 'weebcentral'
                        ? 'WeebCentral'
                        : src === 'mangapill'
                        ? 'MangaPill'
                        : 'nhentai'}
                    </button>
                  )
                )}
              </div>
              <div className="m3-filter-row">
                <select
                  className="m3-select"
                  value={onlineSort}
                  onChange={(e) => setOnlineSort(e.target.value as OnlineFeedSort)}
                >
                  <option value="trending">Sort: Trending</option>
                  <option value="popular">Sort: Popular</option>
                  <option value="latest">Sort: Latest</option>
                </select>
                {onlineGenres.length > 0 && (
                  <select
                    className="m3-select"
                    value={onlineGenre}
                    onChange={(e) => setOnlineGenre(e.target.value)}
                  >
                    <option value="all">All Genres</option>
                    {onlineGenres.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}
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

          {/* ONLINE FOLLOWING */}
          {isOnline && tab === 'favorites' && (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                <button className="m3-pill-btn tonal" onClick={() => void handleImportFollowList()}>
                  <Upload size={15} /> Import
                </button>
                <button
                  className="m3-pill-btn tonal"
                  onClick={() => void handleExportFollowList('csv')}
                >
                  <Download size={15} /> Export CSV
                </button>
                <button
                  className="m3-pill-btn tonal"
                  onClick={() => void handleExportFollowList('xml')}
                >
                  <Download size={15} /> Export XML
                </button>
              </div>
              <div className="m3-grid">
                {onlineFavorites.length === 0 ? (
                  <div
                    style={{
                      gridColumn: '1/-1',
                      textAlign: 'center',
                      padding: '48px 16px',
                      color: 'var(--m3-on-surface-var)',
                    }}
                  >
                    No followed online manga yet.
                  </div>
                ) : (
                  onlineFavorites.map((fav) => renderOnlineCard(fav.item))
                )}
              </div>
            </>
          )}

          {/* ONLINE SAVED */}
          {isOnline && tab === 'bookmarks' && (
            <div className="m3-list">
              {onlineBookmarks.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--m3-on-surface-var)' }}>
                  No online bookmarks yet.
                </div>
              ) : (
                onlineBookmarks.map((bm) => (
                  <div key={bm.id} className="m3-list-card">
                    <button
                      style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, textAlign: 'left' }}
                      onClick={() => {
                        if (bm.manga && bm.chapter) {
                          openOnlineReader(bm.manga, bm.chapter, [bm.chapter], bm.pageIndex);
                        }
                      }}
                    >
                      <div className="m3-list-thumb">
                        {(bm.pageUrl || bm.manga?.coverUrl) && (
                          <img
                            src={bm.pageUrl || bm.manga?.coverUrl || ''}
                            alt={bm.manga?.title || ''}
                          />
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="m3-continue-title">{bm.manga?.title || 'Online Bookmark'}</div>
                        <div className="m3-continue-sub">
                          {bm.chapterLabel} · Page {bm.pageIndex + 1}
                        </div>
                      </div>
                    </button>
                    <button
                      className="m3-icon-btn"
                      aria-label="Delete online bookmark"
                      onClick={() => void removeOnlineBookmark(bm.id)}
                    >
                      <Trash2 size={18} color="var(--m3-danger)" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* MORE / CATEGORIZED SETTINGS HUB */}
          {tab === 'more' && settings && (
            <>
              {moreSection === 'hub' && (
                <>
                  <div className="m3-pref-group">
                    <button className="m3-pref-row" onClick={() => setMoreSection('collections')}>
                      <div className="m3-pref-leading">
                        <Layers size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Collections</div>
                          <div className="m3-pref-row-sub">{collections.length} collections</div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                    <button className="m3-pref-row" onClick={() => setMoreSection('appearance')}>
                      <div className="m3-pref-leading">
                        <Palette size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Appearance</div>
                          <div className="m3-pref-row-sub">Theme, accent color & badges</div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                    <button className="m3-pref-row" onClick={() => setMoreSection('reader')}>
                      <div className="m3-pref-leading">
                        <SlidersHorizontal size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Reader</div>
                          <div className="m3-pref-row-sub">Mode, direction, fit, warmth & tap zones</div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                    <button className="m3-pref-row" onClick={() => setMoreSection('library')}>
                      <div className="m3-pref-leading">
                        <FolderPlus size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Library & Storage</div>
                          <div className="m3-pref-row-sub">
                            {libraries.length} folders · Metadata & NSFW scan
                          </div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                    <button className="m3-pref-row" onClick={() => setMoreSection('online')}>
                      <div className="m3-pref-leading">
                        <Globe size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Online, Sync & Privacy</div>
                          <div className="m3-pref-row-sub">Language, NSFW filters & source health</div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                    <button className="m3-pref-row" onClick={() => setMoreSection('storage')}>
                      <div className="m3-pref-leading">
                        <Database size={20} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Cache & Scan History</div>
                          <div className="m3-pref-row-sub">
                            {cacheBreakdown ? formatBytes(cacheBreakdown.totalBytes) : 'Inspect cache'}
                          </div>
                        </div>
                      </div>
                      <ChevronRight size={18} color="var(--m3-on-surface-var)" />
                    </button>
                  </div>

                  <div className="m3-pref-group">
                    <div className="m3-pref-row">
                      <div className="m3-pref-leading">
                        <img src={appIcon} alt="Akasha" style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0 }} />
                        <div>
                          <div className="m3-pref-row-title">Akasha for Android</div>
                          <div className="m3-pref-row-sub">
                            v{systemInfo?.appVersion ?? '6.5.1'} · by rgxjapan (kawaiisenpai)
                          </div>
                          <div className="m3-pref-row-sub" style={{ color: 'var(--m3-primary)' }}>
                            github.com/rgxjapan/akasha
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {moreSection === 'collections' && (
                <div className="m3-pref-group" style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span style={{ fontSize: 13, color: 'var(--m3-on-surface-var)' }}>
                      {collections.length} collections
                    </span>
                    <button className="m3-pill-btn" onClick={() => void handleCreateCollection()}>
                      <Plus size={15} /> New
                    </button>
                  </div>
                  {collections.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: 24, color: 'var(--m3-on-surface-var)' }}>
                      No collections yet.
                    </div>
                  ) : (
                    collections.map((c) => (
                      <div key={c.id} className="m3-pref-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
                        <button
                          style={{ textAlign: 'left', flex: 1 }}
                          onClick={() => {
                            setAppMode('local');
                            setLibCollectionId(c.id);
                            setTab('library');
                          }}
                        >
                          <div className="m3-pref-row-title">{c.name}</div>
                          <div className="m3-pref-row-sub">{c.seriesCount} series</div>
                        </button>
                        <button
                          className="m3-icon-btn"
                          onClick={async () => {
                            await window.akasha.deleteCollection(c.id);
                            await refreshAll();
                            toast('Collection deleted', 'info');
                          }}
                        >
                          <Trash2 size={17} color="var(--m3-danger)" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {moreSection === 'appearance' && (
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
                  <div className="m3-pref-row">
                    <div>
                      <div className="m3-pref-row-title">Accent Color</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {ACCENT_PRESETS.map((hex) => (
                        <button
                          key={hex}
                          onClick={() => void updateSettings({ accentColor: hex, useSystemAccent: false })}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: '50%',
                            background: hex,
                            border:
                              settings.accentColor.toLowerCase() === hex.toLowerCase()
                                ? '2.5px solid #fff'
                                : '1px solid rgba(255,255,255,0.2)',
                          }}
                          aria-label={`Accent ${hex}`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="m3-pref-row">
                    <div>
                      <div className="m3-pref-row-title">Show Unread Badges</div>
                    </div>
                    <Toggle
                      on={settings.showUnreadBadges}
                      onToggle={() => void updateSettings({ showUnreadBadges: !settings.showUnreadBadges })}
                    />
                  </div>
                </div>
              )}

              {moreSection === 'reader' && (
                <>
                  <div className="m3-pref-group-title">Layout & Navigation</div>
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
                        <div className="m3-pref-row-title">Direction</div>
                        <div className="m3-pref-row-sub">Manga RTL or Comic LTR</div>
                      </div>
                      <select
                        className="m3-select"
                        value={settings.defaultDirection}
                        onChange={(e) =>
                          void updateSettings({ defaultDirection: e.target.value as ReadingDirection })
                        }
                      >
                        <option value="rtl">RTL (Manga)</option>
                        <option value="ltr">LTR (Comic)</option>
                      </select>
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Fit Mode</div>
                        <div className="m3-pref-row-sub">How pages scale to screen</div>
                      </div>
                      <select
                        className="m3-select"
                        value={settings.defaultFitMode}
                        onChange={(e) => void updateSettings({ defaultFitMode: e.target.value as FitMode })}
                      >
                        <option value="contain">Fit Screen</option>
                        <option value="width">Fit Width</option>
                        <option value="height">Fit Height</option>
                        <option value="original">Original</option>
                      </select>
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Double-Page Offset Cover</div>
                        <div className="m3-pref-row-sub">Keep page 1 solo in spread mode</div>
                      </div>
                      <Toggle
                        on={settings.doublePageOffsetCover}
                        onToggle={() =>
                          void updateSettings({ doublePageOffsetCover: !settings.doublePageOffsetCover })
                        }
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Auto-Detect Wide Pages</div>
                        <div className="m3-pref-row-sub">Show 2-page spreads solo</div>
                      </div>
                      <Toggle
                        on={settings.autoDetectWidePages}
                        onToggle={() =>
                          void updateSettings({ autoDetectWidePages: !settings.autoDetectWidePages })
                        }
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Tap Zones</div>
                        <div className="m3-pref-row-sub">Left/Right tap to turn pages</div>
                      </div>
                      <Toggle
                        on={settings.enableClickZones}
                        onToggle={() => void updateSettings({ enableClickZones: !settings.enableClickZones })}
                      />
                    </div>
                  </div>

                  <div className="m3-pref-group-title">Display & Filters</div>
                  <div className="m3-pref-group">
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Background</div>
                      <select
                        className="m3-select"
                        value={settings.readerBackground}
                        onChange={(e) =>
                          void updateSettings({
                            readerBackground: e.target.value as 'theme' | 'black' | 'charcoal' | 'paper',
                          })
                        }
                      >
                        <option value="black">AMOLED Black</option>
                        <option value="charcoal">Charcoal</option>
                        <option value="paper">Warm Paper</option>
                        <option value="theme">App Theme</option>
                      </select>
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Brightness ({settings.brightness}%)</div>
                      <input
                        type="range"
                        className="m3-range"
                        min={40}
                        max={150}
                        value={settings.brightness}
                        onChange={(e) => void updateSettings({ brightness: Number(e.target.value) })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Contrast ({settings.contrast}%)</div>
                      <input
                        type="range"
                        className="m3-range"
                        min={60}
                        max={150}
                        value={settings.contrast}
                        onChange={(e) => void updateSettings({ contrast: Number(e.target.value) })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Warmth ({settings.warmth}%)</div>
                      <input
                        type="range"
                        className="m3-range"
                        min={0}
                        max={60}
                        value={settings.warmth}
                        onChange={(e) => void updateSettings({ warmth: Number(e.target.value) })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Grayscale</div>
                      <Toggle
                        on={settings.grayscale}
                        onToggle={() => void updateSettings({ grayscale: !settings.grayscale })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Preload ({settings.preloadCount ?? 3} pages)</div>
                      <input
                        type="range"
                        className="m3-range"
                        min={1}
                        max={10}
                        value={settings.preloadCount ?? 3}
                        onChange={(e) => void updateSettings({ preloadCount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Hide HUD on Open</div>
                        <div className="m3-pref-row-sub">Start reading distraction-free</div>
                      </div>
                      <Toggle
                        on={settings.hideHudOnOpen}
                        onToggle={() => void updateSettings({ hideHudOnOpen: !settings.hideHudOnOpen })}
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div className="m3-pref-row-title">Page Number Overlay</div>
                      <Toggle
                        on={settings.showPageNumberOverlay}
                        onToggle={() =>
                          void updateSettings({ showPageNumberOverlay: !settings.showPageNumberOverlay })
                        }
                      />
                    </div>
                  </div>
                </>
              )}

              {moreSection === 'library' && (
                <>
                  <div className="m3-pref-group-title">Folders ({libraries.length})</div>
                  <div className="m3-pref-group">
                    {libraries.length === 0 ? (
                      <div className="m3-pref-row">
                        <div className="m3-pref-row-sub">No local folders added yet.</div>
                      </div>
                    ) : (
                      libraries.map((lib) => (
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
                      ))
                    )}
                    <div className="m3-action-grid">
                      <button className="m3-pill-btn" onClick={() => void addLibraryFolder()}>
                        <FolderPlus size={15} /> Custom Folder
                      </button>
                      <button className="m3-pill-btn tonal" onClick={() => void handleAddGdrive()}>
                        <Globe size={15} /> Google Drive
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
                    </div>
                  </div>

                  <div className="m3-pref-group-title">Maintenance & Scanning</div>
                  <div className="m3-pref-group">
                    <div className="m3-pref-row">
                      <div className="m3-pref-leading" style={{ flex: 1 }}>
                        <RefreshCw size={18} color="var(--m3-primary)" className={isScanning ? 'spin' : ''} />
                        <div>
                          <div className="m3-pref-row-title">Rescan Libraries</div>
                          <div className="m3-pref-row-sub">Check for new series & chapter splits</div>
                        </div>
                      </div>
                      <button
                        className="m3-pill-btn tonal"
                        style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                        onClick={() => void scanAllLibraries(false)}
                        disabled={isScanning}
                      >
                        {isScanning ? 'Scanning…' : 'Rescan'}
                      </button>
                    </div>

                    <div className="m3-pref-row">
                      <div className="m3-pref-leading" style={{ flex: 1 }}>
                        <BookOpen size={18} color="var(--m3-primary)" />
                        <div>
                          <div className="m3-pref-row-title">Rebuild Covers</div>
                          <div className="m3-pref-row-sub">Regenerate all series thumbnails</div>
                        </div>
                      </div>
                      <button
                        className="m3-pill-btn tonal"
                        style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                        onClick={() => void scanAllLibraries(true)}
                        disabled={isScanning}
                      >
                        Rebuild
                      </button>
                    </div>

                    <div className="m3-pref-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div className="m3-pref-leading" style={{ flex: 1 }}>
                          <Sparkles size={18} color="var(--m3-primary)" />
                          <div>
                            <div className="m3-pref-row-title">Fetch Missing Metadata</div>
                            <div className="m3-pref-row-sub">
                              {metadataFetchStatus
                                ? `Fetching ${metadataFetchStatus.current} of ${metadataFetchStatus.total}…`
                                : 'Match AniList, MangaDex, ComicK & nhentai IDs'}
                            </div>
                          </div>
                        </div>
                        <button
                          className="m3-pill-btn tonal"
                          style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                          onClick={() => void runBatchMetadataFetch()}
                          disabled={Boolean(metadataFetchStatus)}
                        >
                          {metadataFetchStatus ? <Loader2 size={14} className="spin" /> : 'Fetch'}
                        </button>
                      </div>
                      {metadataFetchStatus && metadataFetchStatus.total > 0 && (
                        <div className="m3-progress-track">
                          <div
                            className="m3-progress-fill"
                            style={{
                              width: `${Math.round((metadataFetchStatus.current / metadataFetchStatus.total) * 100)}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>

                    <div className="m3-pref-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div className="m3-pref-leading" style={{ flex: 1 }}>
                          <ShieldAlert size={18} color="var(--m3-primary)" />
                          <div>
                            <div className="m3-pref-row-title">Deep NSFW Scan</div>
                            <div className="m3-pref-row-sub">
                              {nsfwScanStatus
                                ? `Scanning ${nsfwScanStatus.current} of ${nsfwScanStatus.total}…`
                                : 'Scan covers & titles for 18+ content'}
                            </div>
                          </div>
                        </div>
                        <button
                          className="m3-pill-btn tonal"
                          style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                          onClick={() => void runDeepNsfwScan()}
                          disabled={Boolean(nsfwScanStatus)}
                        >
                          {nsfwScanStatus ? <Loader2 size={14} className="spin" /> : 'Scan'}
                        </button>
                      </div>
                      {nsfwScanStatus && nsfwScanStatus.total > 0 && (
                        <div className="m3-progress-track">
                          <div
                            className="m3-progress-fill"
                            style={{
                              width: `${Math.round((nsfwScanStatus.current / nsfwScanStatus.total) * 100)}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="m3-pref-group-title">Automation</div>
                  <div className="m3-pref-group">
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Auto-Fetch Metadata</div>
                        <div className="m3-pref-row-sub">Fetch info automatically on scan</div>
                      </div>
                      <Toggle
                        on={settings.autoFetchMetadata}
                        onToggle={() =>
                          void updateSettings({ autoFetchMetadata: !settings.autoFetchMetadata })
                        }
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Auto-Detect NSFW</div>
                        <div className="m3-pref-row-sub">Flag 18+ series automatically</div>
                      </div>
                      <Toggle
                        on={settings.autoDetectNsfw}
                        onToggle={() => void updateSettings({ autoDetectNsfw: !settings.autoDetectNsfw })}
                      />
                    </div>
                  </div>
                </>
              )}

              {moreSection === 'online' && (
                <>
                  <div className="m3-pref-group-title">Preferences</div>
                  <div className="m3-pref-group">
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Online Language</div>
                        <div className="m3-pref-row-sub">Chapter language priority</div>
                      </div>
                      <select
                        className="m3-select"
                        value={settings.onlineLanguage ?? 'prefer_en'}
                        onChange={(e) =>
                          void updateSettings({
                            onlineLanguage: e.target.value as 'prefer_en' | 'en' | 'all',
                          })
                        }
                      >
                        <option value="prefer_en">Prefer English</option>
                        <option value="en">English Only</option>
                        <option value="all">All Languages</option>
                      </select>
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Check Follow Updates on Startup</div>
                        <div className="m3-pref-row-sub">Notify on new chapters</div>
                      </div>
                      <Toggle
                        on={settings.checkOnlineUpdatesOnStartup}
                        onToggle={() =>
                          void updateSettings({
                            checkOnlineUpdatesOnStartup: !settings.checkOnlineUpdatesOnStartup,
                          })
                        }
                      />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Google Drive Auto-Sync</div>
                        <div className="m3-pref-row-sub">Background refresh interval</div>
                      </div>
                      <select
                        className="m3-select"
                        value={settings.gdriveSyncIntervalMin ?? 0}
                        onChange={(e) =>
                          void updateSettings({ gdriveSyncIntervalMin: Number(e.target.value) })
                        }
                      >
                        <option value={0}>Manual</option>
                        <option value={5}>Every 5m</option>
                        <option value={15}>Every 15m</option>
                        <option value={30}>Every 30m</option>
                        <option value={60}>Every 60m</option>
                      </select>
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Show Local NSFW (18+)</div>
                        <div className="m3-pref-row-sub">Display 18+ local series</div>
                      </div>
                      <Toggle on={settings.showNsfw} onToggle={() => void toggleShowNsfw()} />
                    </div>
                    <div className="m3-pref-row">
                      <div>
                        <div className="m3-pref-row-title">Show Online NSFW (18+)</div>
                        <div className="m3-pref-row-sub">Include 18+ results online</div>
                      </div>
                      <Toggle on={settings.showOnlineNsfw} onToggle={() => void toggleShowOnlineNsfw()} />
                    </div>
                  </div>

                  {sourceHealth && (
                    <>
                      <div className="m3-pref-group-title">Source Health</div>
                      <div className="m3-pref-group">
                        {sourceHealth.map((h) => (
                          <div key={h.id} className="m3-pref-row">
                            <div className="m3-pref-leading">
                              <span
                                style={{
                                  width: 9,
                                  height: 9,
                                  borderRadius: '50%',
                                  background: h.ok ? '#22c55e' : '#ef4444',
                                  flexShrink: 0,
                                }}
                              />
                              <div className="m3-pref-row-title">{h.name}</div>
                            </div>
                            <span className="m3-pref-row-sub">
                              {h.ok ? `${h.latencyMs} ms` : 'Unavailable'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}

              {moreSection === 'storage' && (
                <>
                  {cacheBreakdown && (
                    <>
                      <div className="m3-pref-group-title">
                        Cache ({formatBytes(cacheBreakdown.totalBytes)})
                      </div>
                      <div className="m3-pref-group">
                        <div className="m3-pref-row">
                          <div>
                            <div className="m3-pref-row-title">Covers Cache</div>
                            <div className="m3-pref-row-sub">{formatBytes(cacheBreakdown.coversBytes)}</div>
                          </div>
                          <button
                            className="m3-pill-btn tonal"
                            style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                            onClick={async () => {
                              await window.akasha.clearCacheScope('covers');
                              refreshMoreData();
                              toast('Cover cache cleared', 'info');
                            }}
                          >
                            Clear
                          </button>
                        </div>
                        <div className="m3-pref-row">
                          <div>
                            <div className="m3-pref-row-title">Google Drive Cache</div>
                            <div className="m3-pref-row-sub">{formatBytes(cacheBreakdown.gdriveBytes)}</div>
                          </div>
                          <button
                            className="m3-pill-btn tonal"
                            style={{ height: 34, padding: '0 14px', fontSize: 12.5 }}
                            onClick={async () => {
                              await window.akasha.clearCacheScope('gdrive');
                              refreshMoreData();
                              toast('GDrive cache cleared', 'info');
                            }}
                          >
                            Clear
                          </button>
                        </div>
                        <div className="m3-pref-row">
                          <div>
                            <div className="m3-pref-row-title">Clear All Cached Data</div>
                            <div className="m3-pref-row-sub">Frees {formatBytes(cacheBreakdown.totalBytes)}</div>
                          </div>
                          <button
                            className="m3-pill-btn tonal"
                            style={{ height: 34, padding: '0 14px', fontSize: 12.5, color: 'var(--m3-danger)' }}
                            onClick={async () => {
                              await window.akasha.clearCacheScope('all');
                              refreshMoreData();
                              toast('All cache cleared', 'info');
                            }}
                          >
                            Clear All
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                  {scanReports.length > 0 && (
                    <>
                      <div className="m3-pref-group-title">Recent Scans</div>
                      <div className="m3-pref-group">
                        {scanReports.slice(0, 5).map((r, i) => (
                          <div key={i} className="m3-pref-row">
                            <div>
                              <div className="m3-pref-row-title">{r.libraryName}</div>
                              <div className="m3-pref-row-sub">
                                {r.totalScanned} scanned · +{r.newChapters} chapters ·{' '}
                                {formatRelativeTime(r.finishedAt)}
                              </div>
                            </div>
                            <CheckCircle2 size={16} color="var(--m3-primary)" />
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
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
              [
                'library',
                isOnline ? 'Browse' : 'Library',
                isOnline ? <Compass size={20} /> : <BookOpen size={20} />,
              ],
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

      {/* Series Action Bottom Sheet */}
      {sheetSeries && (
        <div className="m3-sheet-backdrop" onClick={() => setSheetSeries(null)}>
          <div className="m3-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="m3-sheet-handle" />
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 10, padding: '0 8px' }}>
              {sheetSeries.title}
            </div>
            <button
              className="m3-sheet-item"
              onClick={() => {
                const s = sheetSeries;
                setSheetSeries(null);
                if (s.resumeChapterId) openReader(s.resumeChapterId, s.resumePage);
                else openSeries(s.id);
              }}
            >
              <Play size={18} /> Continue / Read
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                const s = sheetSeries;
                setSheetSeries(null);
                openSeries(s.id);
              }}
            >
              <BookOpen size={18} /> Open Details
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                void toggleFavorite(sheetSeries.id);
                setSheetSeries(null);
              }}
            >
              <Heart size={18} /> {sheetSeries.isFavorite ? 'Remove Favorite' : 'Add Favorite'}
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                void toggleNsfw(sheetSeries.id);
                setSheetSeries(null);
              }}
            >
              <ShieldAlert size={18} /> {sheetSeries.isNsfw ? 'Unmark NSFW' : 'Mark NSFW (18+)'}
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                void fetchSeriesMetadata(sheetSeries.id, true);
                setSheetSeries(null);
              }}
            >
              <Sparkles size={18} /> Fetch Online Metadata
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                void detectChaptersForSeries(sheetSeries.id);
                setSheetSeries(null);
              }}
            >
              <RefreshCw size={18} /> Detect Chapters
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                setCollectionModalSeries(sheetSeries);
                setSheetSeries(null);
              }}
            >
              <Layers size={18} /> Add to Collection
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                setEditingSeries(sheetSeries);
                setSheetSeries(null);
              }}
            >
              <Pencil size={18} /> Edit Metadata
            </button>
            <button
              className="m3-sheet-item"
              onClick={async () => {
                await window.akasha.markSeriesRead(sheetSeries.id, !isSeriesCompleted(sheetSeries));
                await refreshAll();
                setSheetSeries(null);
              }}
            >
              <CheckCircle2 size={18} />{' '}
              {isSeriesCompleted(sheetSeries) ? 'Mark Unread' : 'Mark All Read'}
            </button>
            <button
              className="m3-sheet-item danger"
              onClick={async () => {
                if (window.confirm(`Delete "${sheetSeries.title}" from storage?`)) {
                  await window.akasha.deleteLocalSeries(sheetSeries.id);
                  await refreshAll();
                  toast('Series deleted', 'info');
                }
                setSheetSeries(null);
              }}
            >
              <Trash2 size={18} /> Delete Local Files
            </button>
          </div>
        </div>
      )}

      {/* Online Series Action Bottom Sheet */}
      {sheetOnlineItem && (
        <div className="m3-sheet-backdrop" onClick={() => setSheetOnlineItem(null)}>
          <div className="m3-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="m3-sheet-handle" />
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 10, padding: '0 8px' }}>
              {sheetOnlineItem.title}
            </div>
            <button
              className="m3-sheet-item"
              onClick={() => {
                const item = sheetOnlineItem;
                setSheetOnlineItem(null);
                openOnlineSeries(item);
              }}
            >
              <BookOpen size={18} /> Open Details & Chapters
            </button>
            <button
              className="m3-sheet-item"
              onClick={() => {
                void toggleOnlineFavorite(sheetOnlineItem);
                setSheetOnlineItem(null);
              }}
            >
              <Heart size={18} />{' '}
              {isOnlineFavorite(sheetOnlineItem.key) ? 'Unfollow Manga' : 'Follow Manga'}
            </button>
          </div>
        </div>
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
