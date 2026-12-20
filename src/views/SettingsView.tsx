import {
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatBytes, formatRelativeTime } from '@/lib/api';
import type { FitMode, ReadingDirection, ReadingMode, ThemeMode } from '@/lib/types';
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
    toast,
  } = useApp();

  if (!settings) return null;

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
      </div>

      {/* Library Folders */}
      <div className="settings-group">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 className="settings-group-title" style={{ margin: 0 }}>Library Folders</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-secondary btn-sm"
              disabled={isScanning}
              onClick={() => scanAllLibraries(false)}
            >
              <RefreshCw size={13} className={isScanning ? 'spin' : ''} />
              Rescan All
            </button>
            <button className="btn btn-primary btn-sm" onClick={addLibraryFolder}>
              <FolderPlus size={14} />
              Add Folder
            </button>
          </div>
        </div>

        {libraries.length === 0 ? (
          <div className="settings-card">
            <div className="settings-card-desc">No folders added yet. Click “Add Folder” to point Akasha at your local manga or comics directory.</div>
          </div>
        ) : (
          libraries.map((lib) => (
            <div key={lib.id} className="settings-card">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="settings-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>{lib.name}</span>
                  {lib.isDemo && <span className="badge badge-accent">Demo</span>}
                </div>
                <div
                  className="settings-card-desc selectable"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {lib.path} · {lib.seriesCount} series · Scanned {formatRelativeTime(lib.lastScannedAt)}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="icon-btn icon-btn-sm"
                  title="Show in Explorer"
                  onClick={() => window.akasha.revealInExplorer(lib.path)}
                >
                  <FolderOpen size={15} />
                </button>
                <button
                  className="icon-btn icon-btn-sm"
                  title="Rescan folder"
                  onClick={async () => {
                    toast(`Scanning ${lib.name}...`, 'info');
                    await window.akasha.scanLibrary(lib.id, false);
                    await refreshAll();
                    toast('Folder rescanned', 'success');
                  }}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  className="icon-btn icon-btn-sm"
                  title="Remove folder from Akasha (files stay on disk)"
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
          ))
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
          <button
            className="btn btn-secondary btn-sm"
            style={{ flexShrink: 0 }}
            onClick={() => window.akasha.openExternal('https://github.com/rgxjapan')}
            title="Open GitHub profile (github.com/rgxjapan)"
          >
            <ExternalLink size={14} /> GitHub (@rgxjapan)
          </button>
        </div>
      </div>
    </div>
  );
}
