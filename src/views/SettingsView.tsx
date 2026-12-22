import { useState } from 'react';
import {
  Download,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatBytes, formatRelativeTime } from '@/lib/api';
import { checkForAppUpdate, UpdateModal, type AppUpdate } from '@/components/UpdateModal';
import type {
  FitMode,
  OnlineFollowImportResult,
  ReadingDirection,
  ReadingMode,
  ThemeMode,
} from '@/lib/types';
import appIcon from '../../resources/icon.png';

const ACCENTS = ['#3B82F6', '#6366F1', '#8B5CF6', '#EC4899', '#F43F5E', '#F59E0B', '#10B981', '#0EA5E9'];

export function SettingsView() {
  const {
    settings,
    updateSettings,
    libraries,
    addLibraryFolder,
    scanAllLibraries,
    refreshAll,
    stats,
    systemInfo,
    isScanning,
    nsfwCount,
    toggleShowNsfw,
    toggleShowOnlineNsfw,
    nsfwScanStatus,
    runDeepNsfwScan,
    metadataFetchStatus,
    runBatchMetadataFetch,
    onlineFavorites,
    refreshOnlineFavorites,
    toast,
  } = useApp();

  const [importingFollows, setImportingFollows] = useState(false);
  const [exportingFollows, setExportingFollows] = useState<'csv' | 'xml' | null>(null);
  const [importSummary, setImportSummary] = useState<OnlineFollowImportResult | null>(null);
  const [externalModalOpen, setExternalModalOpen] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [externalName, setExternalName] = useState('');
  const [addingExternal, setAddingExternal] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdate | null>(null);

  if (!settings) return null;

  const handleImportFollowList = async () => {
    if (importingFollows) return;
    setImportingFollows(true);
    try {
      const res = await window.akasha.importOnlineFollowList();
      if (res.cancelled) return;
      await refreshOnlineFavorites();
      setImportSummary(res);
      if (res.importedCount > 0) {
        toast(`Imported ${res.importedCount} series into Online Favorites`, 'success');
      } else if (res.errorCount > 0 && res.totalRows === 0) {
        toast(res.errors[0] || 'Could not parse follow list file', 'error');
      } else {
        toast('Import finished — see summary for details', 'info');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setImportingFollows(false);
    }
  };

  const handleExportFollowList = async (format: 'csv' | 'xml') => {
    if (exportingFollows || onlineFavorites.length === 0) return;
    setExportingFollows(format);
    try {
      const res = await window.akasha.exportOnlineFollowList(format);
      if (!res) return;
      toast(`Exported ${res.count} series to ${format.toUpperCase()}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExportingFollows(null);
    }
  };

  const handleAddExternalLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingExternal || !externalUrl.trim()) return;
    setAddingExternal(true);
    try {
      const lib = await window.akasha.addExternalLibrary(
        externalUrl.trim(),
        externalName.trim() || undefined
      );
      await refreshAll();
      setExternalModalOpen(false);
      setExternalUrl('');
      setExternalName('');
      toast(`Added external library "${lib.name}"`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add external library', 'error');
    } finally {
      setAddingExternal(false);
    }
  };

  const hasDemo = libraries.some((l) => l.isDemo);

  return (
    <div className="view-container" style={{ maxWidth: 920 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Personalize Akasha’s appearance, library folders, and reader defaults</p>
        </div>
      </div>

      {/* Appearance */}
      <div className="settings-group">
        <h2 className="settings-group-title">Appearance</h2>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Theme</div>
            <div className="settings-card-desc">Follow Windows 11 system theme or choose light/dark mode</div>
          </div>
          <select
            className="select"
            style={{ width: 170 }}
            value={settings.theme}
            onChange={(e) => updateSettings({ theme: e.target.value as ThemeMode })}
          >
            <option value="system">System (Default)</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Use Windows Accent Color</div>
            <div className="settings-card-desc">Automatically sync highlights with your Windows 11 accent color</div>
          </div>
          <button
            className={`toggle ${settings.useSystemAccent ? 'on' : ''}`}
            onClick={() => updateSettings({ useSystemAccent: !settings.useSystemAccent })}
            aria-label="Use Windows Accent Color"
          />
        </div>

        {!settings.useSystemAccent && (
          <div className="settings-card">
            <div>
              <div className="settings-card-title">Custom Accent Color</div>
              <div className="settings-card-desc">Pick a highlight color for buttons, active tabs, and progress bars</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {ACCENTS.map((hex) => (
                <button
                  key={hex}
                  onClick={() => updateSettings({ accentColor: hex })}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: hex,
                    outline: settings.accentColor.toLowerCase() === hex.toLowerCase() ? '2px solid var(--text-primary)' : 'none',
                    outlineOffset: 2,
                  }}
                />
              ))}
            </div>
          </div>
        )}

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Unread Count Badges</div>
            <div className="settings-card-desc">Show unread chapter badges on poster cards</div>
          </div>
          <button
            className={`toggle ${settings.showUnreadBadges ? 'on' : ''}`}
            onClick={() => updateSettings({ showUnreadBadges: !settings.showUnreadBadges })}
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Show NSFW (18+) Content</div>
            <div className="settings-card-desc">
              {nsfwCount > 0
                ? `${nsfwCount} ${nsfwCount === 1 ? 'series' : 'series'} marked NSFW. Toggle anytime from the title bar.`
                : 'Hide or show series you mark as NSFW (18+). Toggle anytime from the title bar.'}
            </div>
          </div>
          <button
            className={`toggle ${settings.showNsfw ? 'on' : ''}`}
            onClick={toggleShowNsfw}
            aria-label="Show NSFW content"
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">NSFW Panic Button Hotkey</div>
            <div className="settings-card-desc">
              Instantly hides all 18+ manga and switches to your most recently read SFW title; press it again to turn NSFW reading back on
            </div>
          </div>
          <select
            className="select"
            style={{ width: 200 }}
            value={settings.panicHotkey ?? 'Backquote'}
            onChange={(e) => updateSettings({ panicHotkey: e.target.value })}
          >
            <option value="Backquote">` / ~ (Backquote · Default)</option>
            <option value="F9">F9</option>
            <option value="F10">F10</option>
            <option value="F12">F12</option>
            <option value="Insert">Insert</option>
            <option value="Pause">Pause / Break</option>
            <option value="Backslash">\ (Backslash)</option>
            <option value="none">Disabled</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Panic Key Switch-Back Mode</div>
            <div className="settings-card-desc">
              When enabled, pressing the panic key again after switching away from an 18+ manga re-enables NSFW and jumps straight back to the exact page you were reading
            </div>
          </div>
          <button
            className={`toggle ${settings.panicRestoreNsfwReader ? 'on' : ''}`}
            onClick={() =>
              updateSettings({ panicRestoreNsfwReader: !settings.panicRestoreNsfwReader })
            }
            aria-label="Toggle panic key switch-back mode"
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Auto-Detect NSFW on Import</div>
            <div className="settings-card-desc">
              {nsfwScanStatus
                ? `Analyzing manga page content (${nsfwScanStatus.current}/${nsfwScanStatus.total})...`
                : 'Checks filenames, folders, tags, ComicInfo.xml, and analyzes sampled manga pages offline using a local content model (never overrides manual unmarks)'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={nsfwScanStatus !== null}
              onClick={runDeepNsfwScan}
            >
              {nsfwScanStatus
                ? `Scanning ${nsfwScanStatus.current}/${nsfwScanStatus.total}`
                : 'Scan Existing'}
            </button>
            <button
              className={`toggle ${settings.autoDetectNsfw ? 'on' : ''}`}
              onClick={() => updateSettings({ autoDetectNsfw: !settings.autoDetectNsfw })}
              aria-label="Auto-detect NSFW on import"
            />
          </div>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Auto-Fetch Info & Synopsis</div>
            <div className="settings-card-desc">
              {metadataFetchStatus
                ? `Fetching online info (${metadataFetchStatus.current}/${metadataFetchStatus.total})...`
                : 'Automatically looks up titles, artists, tags, and synopses from AniList, MangaDex, and nhentai API v2 (including numeric codes like 313521)'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={metadataFetchStatus !== null}
              onClick={runBatchMetadataFetch}
            >
              {metadataFetchStatus
                ? `Fetching ${metadataFetchStatus.current}/${metadataFetchStatus.total}`
                : 'Fetch Missing'}
            </button>
            <button
              className={`toggle ${settings.autoFetchMetadata ? 'on' : ''}`}
              onClick={() => updateSettings({ autoFetchMetadata: !settings.autoFetchMetadata })}
              aria-label="Auto-fetch info and synopsis"
            />
          </div>
        </div>
      </div>

      {/* Online Mode */}
      <div className="settings-group">
        <h2 className="settings-group-title">Online Mode (AniList + MangaDex)</h2>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Startup Mode</div>
            <div className="settings-card-desc">Choose whether Akasha opens in Local Library or Browse Online</div>
          </div>
          <select
            className="select"
            style={{ width: 170 }}
            value={settings.appMode}
            onChange={(e) => updateSettings({ appMode: e.target.value as 'local' | 'online' })}
          >
            <option value="local">Local Library</option>
            <option value="online">Browse Online</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Show Online NSFW (18+)</div>
            <div className="settings-card-desc">Separate from Local NSFW. Off by default (Safe & Suggestive only).</div>
          </div>
          <button
            className={`toggle ${settings.showOnlineNsfw ? 'on' : ''}`}
            onClick={toggleShowOnlineNsfw}
            aria-label="Show online NSFW content"
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Default Online Language</div>
            <div className="settings-card-desc">Prioritize English chapters or fall back to all readable languages</div>
          </div>
          <select
            className="select"
            style={{ width: 190 }}
            value={settings.onlineLanguage}
            onChange={(e) =>
              updateSettings({ onlineLanguage: e.target.value as 'prefer_en' | 'en' | 'all' })
            }
          >
            <option value="prefer_en">Prefer English (Fallback All)</option>
            <option value="en">English Only</option>
            <option value="all">All Languages</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Online Downloads Folder</div>
            <div className="settings-card-desc">Saved .cbz chapters with embedded ComicInfo.xml appear under Local → Downloads</div>
          </div>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => window.akasha.openOnlineDownloadsFolder()}
          >
            <FolderOpen size={14} /> Open Folder
          </button>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Online Follow List (Import / Export)</div>
            <div className="settings-card-desc">
              Import from CSV or MyAnimeList (MAL) XML, or export your {onlineFavorites.length} saved online{' '}
              {onlineFavorites.length === 1 ? 'series' : 'series'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={importingFollows}
              onClick={handleImportFollowList}
              title="Import follow list from CSV or MyAnimeList (MAL) XML"
            >
              {importingFollows ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              {importingFollows ? 'Importing...' : 'Import'}
            </button>
            <button
              className="btn btn-subtle btn-sm"
              disabled={exportingFollows !== null || onlineFavorites.length === 0}
              onClick={() => handleExportFollowList('csv')}
              title="Export follow list as CSV"
            >
              {exportingFollows === 'csv' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
              Export CSV
            </button>
            <button
              className="btn btn-subtle btn-sm"
              disabled={exportingFollows !== null || onlineFavorites.length === 0}
              onClick={() => handleExportFollowList('xml')}
              title="Export follow list as MyAnimeList (MAL) XML"
            >
              {exportingFollows === 'xml' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
              Export XML
            </button>
          </div>
        </div>
      </div>

      {/* Library Folders */}
      <div className="settings-group">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 className="settings-group-title" style={{ margin: 0 }}>Library Folders</h2>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={isScanning}
              onClick={() => scanAllLibraries(false)}
            >
              <RefreshCw size={13} className={isScanning ? 'spin' : ''} />
              Rescan All
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setExternalModalOpen(true)}
              title="Add a read-only shared Google Drive folder"
            >
              <ExternalLink size={14} />
              Add External Library
            </button>
            <button className="btn btn-primary btn-sm" onClick={addLibraryFolder}>
              <FolderPlus size={14} />
              Add Folder
            </button>
          </div>
        </div>

        {libraries.length === 0 ? (
          <div className="settings-card">
            <div className="settings-card-desc">No folders added yet. Click “Add Folder” or “Add External Library” to connect your manga directory.</div>
          </div>
        ) : (
          libraries.map((lib) => {
            const isGdrive = lib.path.startsWith('gdrive://');
            return (
            <div key={lib.id} className="settings-card">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="settings-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>{lib.name}</span>
                  {lib.isDemo && <span className="badge badge-accent">Demo</span>}
                  {isGdrive && <span className="badge badge-accent">External · Google Drive</span>}
                </div>
                <div
                  className="settings-card-desc selectable"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {lib.path} · {lib.seriesCount} series · Scanned {formatRelativeTime(lib.lastScannedAt)}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {!isGdrive && (
                  <button
                    className="icon-btn icon-btn-sm"
                    title="Show in Explorer"
                    onClick={() => window.akasha.revealInExplorer(lib.path)}
                  >
                    <FolderOpen size={15} />
                  </button>
                )}
                <button
                  className="icon-btn icon-btn-sm"
                  title={isGdrive ? 'Rescan Google Drive folder' : 'Rescan folder'}
                  onClick={async () => {
                    toast(`Scanning ${lib.name}...`, 'info');
                    await window.akasha.scanLibrary(lib.id, false);
                    await refreshAll();
                    toast('Library rescanned', 'success');
                  }}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  className="icon-btn icon-btn-sm"
                  title={isGdrive ? 'Remove external library from Akasha' : 'Remove folder from Akasha (files stay on disk)'}
                  style={{ color: 'var(--danger)' }}
                  onClick={async () => {
                    await window.akasha.removeLibrary(lib.id);
                    await refreshAll();
                    toast(`Removed "${lib.name}" from library`, 'info');
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
            );
          })
        )}

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Auto-watch Folders</div>
            <div className="settings-card-desc">Automatically detect new chapters or archives dropped into your library</div>
          </div>
          <button
            className={`toggle ${settings.autoWatchFolders ? 'on' : ''}`}
            onClick={() => updateSettings({ autoWatchFolders: !settings.autoWatchFolders })}
          />
        </div>

        {systemInfo?.demoLibraryAvailable && (
          <div className="settings-card">
            <div>
              <div className="settings-card-title">Demo Showcase Library</div>
              <div className="settings-card-desc">
                {hasDemo
                  ? 'Sample manga/comic series (IMG, CBZ, CB7, PDF) are currently loaded. Remove anytime in one click.'
                  : 'Load sample manga/comic series to test all reading modes and archive formats.'}
              </div>
            </div>
            {hasDemo ? (
              <button
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  await window.akasha.removeDemoLibrary();
                  await refreshAll();
                  toast('Demo showcase removed', 'info');
                }}
              >
                <Trash2 size={13} /> Remove Demo
              </button>
            ) : (
              <button
                className="btn btn-secondary btn-sm"
                onClick={async () => {
                  toast('Loading demo showcase...', 'info');
                  await window.akasha.addDemoLibrary();
                  await refreshAll();
                  toast('Demo showcase loaded', 'success');
                }}
              >
                <Sparkles size={13} /> Load Demo
              </button>
            )}
          </div>
        )}
      </div>

      {/* Reader Defaults */}
      <div className="settings-group">
        <h2 className="settings-group-title">Reader Defaults</h2>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Default Reading Mode</div>
            <div className="settings-card-desc">Can be overridden per series or inside the reader</div>
          </div>
          <select
            className="select"
            style={{ width: 190 }}
            value={settings.defaultReadingMode}
            onChange={(e) => updateSettings({ defaultReadingMode: e.target.value as ReadingMode })}
          >
            <option value="single">Single Page</option>
            <option value="double">Double-Page Spread</option>
            <option value="webtoon">Vertical Webtoon</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Default Reading Direction</div>
            <div className="settings-card-desc">RTL for Japanese manga, LTR for western comics & manhwa</div>
          </div>
          <select
            className="select"
            style={{ width: 190 }}
            value={settings.defaultDirection}
            onChange={(e) => updateSettings({ defaultDirection: e.target.value as ReadingDirection })}
          >
            <option value="rtl">Right-to-Left (Manga)</option>
            <option value="ltr">Left-to-Right (Comic)</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Default Page Fit</div>
            <div className="settings-card-desc">How pages scale inside the reading canvas</div>
          </div>
          <select
            className="select"
            style={{ width: 190 }}
            value={settings.defaultFitMode}
            onChange={(e) => updateSettings({ defaultFitMode: e.target.value as FitMode })}
          >
            <option value="contain">Fit Entire Page</option>
            <option value="width">Fit Width</option>
            <option value="height">Fit Height</option>
            <option value="original">Original Size</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Auto-Slide Interval</div>
            <div className="settings-card-desc">
              Time in seconds before automatically advancing pages or scrolling in the reader (toggle with P)
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={1}
              max={60}
              value={settings.autoSlideIntervalSec ?? 5}
              onChange={(e) => updateSettings({ autoSlideIntervalSec: Number(e.target.value) })}
              style={{ width: 130, accentColor: 'var(--accent)' }}
              aria-label="Auto-slide interval in seconds"
            />
            <span style={{ minWidth: 34, textAlign: 'right', fontSize: 13, fontWeight: 600 }}>
              {settings.autoSlideIntervalSec ?? 5}s
            </span>
          </div>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Reader Background</div>
            <div className="settings-card-desc">Backdrop color behind manga pages</div>
          </div>
          <select
            className="select"
            style={{ width: 190 }}
            value={settings.readerBackground}
            onChange={(e) =>
              updateSettings({
                readerBackground: e.target.value as 'theme' | 'black' | 'charcoal' | 'paper',
              })
            }
          >
            <option value="black">Pure Black (OLED)</option>
            <option value="charcoal">Charcoal</option>
            <option value="paper">Warm Paper</option>
            <option value="theme">Match App Theme</option>
          </select>
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Offset First Page in Spread Mode</div>
            <div className="settings-card-desc">Show cover page solo so spreads align correctly</div>
          </div>
          <button
            className={`toggle ${settings.doublePageOffsetCover ? 'on' : ''}`}
            onClick={() => updateSettings({ doublePageOffsetCover: !settings.doublePageOffsetCover })}
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Auto-detect Wide Double-Page Scans</div>
            <div className="settings-card-desc">Automatically display landscape scans solo in spread mode</div>
          </div>
          <button
            className={`toggle ${settings.autoDetectWidePages ? 'on' : ''}`}
            onClick={() => updateSettings({ autoDetectWidePages: !settings.autoDetectWidePages })}
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Click / Tap Zones</div>
            <div className="settings-card-desc">Click left/right sides to turn pages and center to toggle HUD</div>
          </div>
          <button
            className={`toggle ${settings.enableClickZones ? 'on' : ''}`}
            onClick={() => updateSettings({ enableClickZones: !settings.enableClickZones })}
          />
        </div>

        <div className="settings-card">
          <div>
            <div className="settings-card-title">Show Page Counter Pill</div>
            <div className="settings-card-desc">Keep a subtle page indicator visible when HUD is hidden</div>
          </div>
          <button
            className={`toggle ${settings.showPageNumberOverlay ? 'on' : ''}`}
            onClick={() => updateSettings({ showPageNumberOverlay: !settings.showPageNumberOverlay })}
          />
        </div>
      </div>

      {/* Storage & Maintenance */}
      <div className="settings-group">
        <h2 className="settings-group-title">Storage & Cache</h2>

        <div className="settings-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <HardDrive size={18} color="var(--accent)" />
            <div>
              <div className="settings-card-title">Local Database & Cover Cache</div>
              <div className="settings-card-desc">
                SQLite DB: {formatBytes(stats?.dbSizeBytes ?? 0)} · Cached Covers & Thumbnails:{' '}
                {formatBytes(stats?.cacheSizeBytes ?? 0)}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                toast('Rebuilding covers...', 'info');
                await window.akasha.rebuildCovers();
                await refreshAll();
                toast('Covers rebuilt', 'success');
              }}
            >
              Rebuild Covers
            </button>
            <button
              className="btn btn-subtle btn-sm"
              onClick={async () => {
                await window.akasha.clearCache();
                await refreshAll();
                toast('Cache cleared', 'info');
              }}
            >
              Clear Cache
            </button>
          </div>
        </div>
      </div>

      {/* About */}
      <div className="settings-group">
        <h2 className="settings-group-title">About Akasha</h2>
        <div className="settings-card" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 0 }}>
            <img src={appIcon} alt="Akasha" style={{ width: 52, height: 52, borderRadius: 12, flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div className="settings-card-title" style={{ fontSize: 15.5, fontWeight: 700 }}>
                Akasha v{systemInfo?.appVersion ?? '1.0.0'}
              </div>
              <div className="settings-card-desc" style={{ marginTop: 2 }}>
                Windows 11 manga & comic library and reader · Local archives (IMG, CBZ/ZIP, CBR/RAR, CB7/7Z, PDF) & Online discovery (AniList + MangaDex)
              </div>
              <div
                style={{
                  marginTop: 8,
                  fontSize: 12.5,
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <span>
                  Created by <strong style={{ color: 'var(--text-primary)' }}>rgxjapan</strong> (
                  <strong style={{ color: 'var(--accent)' }}>kawaiisenpai</strong>)
                </span>
                <span style={{ opacity: 0.45 }}>·</span>
                <span>MIT License · © 2026 rgxjapan</span>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={checkingUpdate}
              onClick={async () => {
                setCheckingUpdate(true);
                try {
                  const u = await checkForAppUpdate();
                  if (u) {
                    setAvailableUpdate(u);
                  } else {
                    toast(
                      `You're on the latest version (v${systemInfo?.appVersion ?? '6.3.0'})`,
                      'success'
                    );
                  }
                } finally {
                  setCheckingUpdate(false);
                }
              }}
              title="Check GitHub Releases for a newer version of Akasha"
            >
              {checkingUpdate ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              {checkingUpdate ? 'Checking...' : 'Check for Updates'}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => window.akasha.openExternal('https://github.com/rgxjapan')}
              title="Open GitHub profile (github.com/rgxjapan)"
            >
              <ExternalLink size={14} /> GitHub (@rgxjapan)
            </button>
          </div>
        </div>
      </div>

      {availableUpdate && (
        <UpdateModal
          update={availableUpdate}
          currentVersion={systemInfo?.appVersion}
          onClose={() => setAvailableUpdate(null)}
          onError={(msg) => toast(msg, 'error')}
        />
      )}

      {externalModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => !addingExternal && setExternalModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Add External Google Drive Library"
        >
          <form
            className="modal-panel"
            style={{ maxWidth: 480, width: '92vw' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddExternalLibrary}
          >
            <div className="modal-header">
              <h2 className="modal-title">Add External Library (Google Drive)</h2>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => !addingExternal && setExternalModalOpen(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Paste a Google Drive folder link shared with <strong>Anyone with the link – Viewer</strong>.
                Akasha will scan series, chapters, and pages in read-only mode and cache images locally as you read.
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Google Drive Folder Link or ID</span>
                <input
                  className="input"
                  type="text"
                  placeholder="https://drive.google.com/drive/folders/..."
                  value={externalUrl}
                  onChange={(e) => setExternalUrl(e.target.value)}
                  autoFocus
                  required
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Library Name (Optional)</span>
                <input
                  className="input"
                  type="text"
                  placeholder="e.g. Friend's Manga Share"
                  value={externalName}
                  onChange={(e) => setExternalName(e.target.value)}
                />
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-subtle"
                disabled={addingExternal}
                onClick={() => setExternalModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={addingExternal || !externalUrl.trim()}
              >
                {addingExternal ? <Loader2 size={14} className="spin" /> : <ExternalLink size={14} />}
                {addingExternal ? 'Scanning Drive...' : 'Add & Scan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {importSummary && (
        <div
          className="modal-backdrop"
          onClick={() => setImportSummary(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Follow List Import Summary"
        >
          <div
            className="modal-panel"
            style={{ maxWidth: 520, width: '92vw' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 className="modal-title">Follow List Import Summary</h2>
              <button
                className="icon-btn icon-btn-sm"
                onClick={() => setImportSummary(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                <div className="settings-card" style={{ padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <span style={{ fontSize: 18, fontWeight: 700, color: '#10B981' }}>{importSummary.importedCount}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Imported</span>
                </div>
                <div className="settings-card" style={{ padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--accent)' }}>{importSummary.duplicateCount}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Duplicates</span>
                </div>
                <div className="settings-card" style={{ padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <span style={{ fontSize: 18, fontWeight: 700, color: '#F59E0B' }}>{importSummary.unmatchedCount}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Unmatched</span>
                </div>
                <div className="settings-card" style={{ padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <span style={{ fontSize: 18, fontWeight: 700, color: '#EF4444' }}>{importSummary.errorCount}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Errors</span>
                </div>
              </div>

              {importSummary.importedTitles.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Imported</div>
                  <div style={{ maxHeight: 90, overflowY: 'auto', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {importSummary.importedTitles.join(' · ')}
                  </div>
                </div>
              )}
              {importSummary.duplicateTitles.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Already in Follow List (Skipped)</div>
                  <div style={{ maxHeight: 80, overflowY: 'auto', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {importSummary.duplicateTitles.join(' · ')}
                  </div>
                </div>
              )}
              {importSummary.unmatchedTitles.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Unmatched Titles</div>
                  <div style={{ maxHeight: 80, overflowY: 'auto', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    {importSummary.unmatchedTitles.join(' · ')}
                  </div>
                </div>
              )}
              {importSummary.errors.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4, color: '#EF4444' }}>Errors</div>
                  <div style={{ maxHeight: 80, overflowY: 'auto', fontSize: 12, color: '#EF4444', lineHeight: 1.5 }}>
                    {importSummary.errors.map((e, i) => (
                      <div key={i}>{e}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-primary" onClick={() => setImportSummary(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
