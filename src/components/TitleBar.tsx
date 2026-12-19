import { ArrowLeft, Eye, EyeOff, FolderPlus, Globe, HardDrive, Loader2, Menu, Minus, Moon, RefreshCw, Search, Square, Sun, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useApp } from '@/context/AppContext';
import { isTauriRuntime } from '@/lib/tankoBridge';
import appIcon from '../../resources/icon.svg';

export function TitleBar() {
  const {
    canGoBack,
    goBack,
    toggleSidebar,
    searchQuery,
    setSearchQuery,
    setRoute,
    route,
    onlineRoute,
    setOnlineRoute,
    isScanning,
    scanProgress,
    nsfwScanStatus,
    metadataFetchStatus,
    chapterScanStatus,
    scanAllLibraries,
    addLibraryFolder,
    resolvedTheme,
    updateSettings,
    settings,
    nsfwCount,
    toggleShowNsfw,
    toggleShowOnlineNsfw,
    appMode,
    setAppMode,
  } = useApp();

  const showNsfw = settings?.showNsfw ?? true;
  const showOnlineNsfw = settings?.showOnlineNsfw ?? false;
  const activeNsfwVisible = appMode === 'online' ? showOnlineNsfw : showNsfw;

  const isTauri = isTauriRuntime();

  return (
    <header
      className="app-titlebar"
      data-tauri-drag-region={isTauri ? true : undefined}
      style={isTauri ? { paddingRight: 10 } : undefined}
    >
      <div className="app-titlebar-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          className="icon-btn icon-btn-sm"
          onClick={goBack}
          disabled={!canGoBack}
          title="Back (Alt+Left)"
          aria-label="Back"
        >
          <ArrowLeft size={16} />
        </button>
        <button
          className="icon-btn icon-btn-sm"
          onClick={toggleSidebar}
          title="Toggle navigation"
          aria-label="Toggle navigation"
        >
          <Menu size={16} />
        </button>
        <div className="titlebar-brand">
          <img src={appIcon} alt="Tankō" />
          <span>Tankō</span>
        </div>
      </div>

      <div className="titlebar-search-wrap app-titlebar-no-drag">
        <span className="titlebar-search-icon">
          <Search size={14} />
        </span>
        <input
          className="titlebar-search"
          type="text"
          placeholder={
            appMode === 'online'
              ? 'Search online manga, manhwa, webtoons...'
              : 'Search manga, comics, authors, tags...'
          }
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (e.target.value.trim()) {
              if (appMode === 'online' && onlineRoute !== 'browse') setOnlineRoute('browse');
              else if (appMode === 'local' && route !== 'library') setRoute('library');
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearchQuery('');
            if (e.key === 'Enter') {
              if (appMode === 'online' && onlineRoute !== 'browse') setOnlineRoute('browse');
              else if (appMode === 'local' && route !== 'library') setRoute('library');
            }
          }}
        />
        {searchQuery && (
          <button
            className="titlebar-search-clear"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="app-titlebar-no-drag" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        {appMode === 'local' && (
          isScanning && scanProgress ? (
            <span className="titlebar-scan-pill">
              <Loader2 size={12} className="spin" />
              <span>
                {scanProgress.total > 0
                  ? `Scanning ${scanProgress.current}/${scanProgress.total}`
                  : 'Scanning...'}
              </span>
            </span>
          ) : chapterScanStatus ? (
            <span className="titlebar-scan-pill">
              <Loader2 size={12} className="spin" />
              <span>{`Chapters ${chapterScanStatus.current}/${chapterScanStatus.total}`}</span>
            </span>
          ) : metadataFetchStatus ? (
            <span className="titlebar-scan-pill">
              <Loader2 size={12} className="spin" />
              <span>{`Info ${metadataFetchStatus.current}/${metadataFetchStatus.total}`}</span>
            </span>
          ) : nsfwScanStatus ? (
            <span className="titlebar-scan-pill">
              <Loader2 size={12} className="spin" />
              <span>{`NSFW ${nsfwScanStatus.current}/${nsfwScanStatus.total}`}</span>
            </span>
          ) : null
        )}
        <div
          className="mode-toggle"
          role="group"
          aria-label="Library mode"
        >
          <button
            className={`mode-toggle-btn ${appMode === 'local' ? 'active' : ''}`}
            onClick={() => setAppMode('local')}
            title="Local library only"
          >
            <HardDrive size={12} />
            <span>Local</span>
          </button>
          <button
            className={`mode-toggle-btn ${appMode === 'online' ? 'active' : ''}`}
            onClick={() => setAppMode('online')}
            title="Browse online (AniList + MangaDex)"
          >
            <Globe size={12} />
            <span>Online</span>
          </button>
        </div>
        {appMode === 'local' && (
          <>
            <button
              className="icon-btn icon-btn-sm"
              onClick={addLibraryFolder}
              title="Add library folder"
              aria-label="Add library folder"
            >
              <FolderPlus size={15} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              onClick={() => scanAllLibraries(false)}
              disabled={isScanning}
              title="Rescan library, check chapter splits & fetch missing info"
              aria-label="Rescan library"
            >
              <RefreshCw size={14} className={isScanning ? 'spin' : ''} />
            </button>
          </>
        )}
        <button
          className="icon-btn icon-btn-sm"
          onClick={appMode === 'online' ? toggleShowOnlineNsfw : toggleShowNsfw}
          title={
            appMode === 'online'
              ? showOnlineNsfw
                ? 'Online NSFW: On (click to hide 18+ results)'
                : 'Online NSFW: Off (click to show 18+ results)'
              : showNsfw
                ? `Hide local NSFW content${nsfwCount > 0 ? ` (${nsfwCount})` : ''}`
                : `Show local NSFW content${nsfwCount > 0 ? ` (${nsfwCount} hidden)` : ''}`
          }
          aria-label={appMode === 'online' ? 'Toggle online NSFW' : 'Toggle local NSFW'}
          style={
            appMode === 'online'
              ? showOnlineNsfw
                ? { color: '#FB7185' }
                : undefined
              : !showNsfw
                ? { color: '#FB7185' }
                : undefined
          }
        >
          {activeNsfwVisible ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>
        <button
          className="icon-btn icon-btn-sm"
          onClick={() => updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })}
          title={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
          aria-label="Toggle theme"
        >
          {resolvedTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        {isTauri && (
          <div style={{ display: 'flex', alignItems: 'center', marginLeft: 6, gap: 2 }}>
            <button
              className="icon-btn icon-btn-sm"
              onClick={() => void invoke('window_minimize')}
              title="Minimize"
              aria-label="Minimize"
            >
              <Minus size={14} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              onClick={() => void invoke('window_toggle_maximize')}
              title="Maximize / Restore"
              aria-label="Maximize"
            >
              <Square size={12} />
            </button>
            <button
              className="icon-btn icon-btn-sm"
              onClick={() => void invoke('window_close')}
              title="Close"
              aria-label="Close"
              style={{ color: '#FB7185' }}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
