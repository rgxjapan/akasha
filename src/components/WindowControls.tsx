import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useApp } from '@/context/AppContext';
import { isTauriRuntime } from '@/lib/akashaBridge';

/**
 * Minimize / maximize / close buttons in the top-right corner, drawn to match the native
 * Windows 11 caption buttons that v1 got from Electron's titleBarOverlay (44px tall, transparent,
 * theme-aware glyphs). The title bar and reader HUD already reserve 144px on the right for them.
 */
export function WindowControls() {
  const { resolvedTheme, activeReaderChapter, activeOnlineReader, systemInfo } = useApp();
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const isAndroid =
    systemInfo?.platform === 'android' ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));

  useEffect(() => {
    if (!isTauriRuntime() || isAndroid) return;
    const win = getCurrentWindow();
    let alive = true;
    const sync = () => {
      win.isMaximized().then((v) => alive && setMaximized(v)).catch(() => {});
      win.isFullscreen().then((v) => alive && setFullscreen(v)).catch(() => {});
    };
    sync();
    const unlistenResize = win.onResized(sync);
    const unlistenFullscreen = window.akasha.onFullscreenChanged((v) => setFullscreen(v));
    return () => {
      alive = false;
      unlistenResize.then((fn) => fn()).catch(() => {});
      unlistenFullscreen();
    };
  }, [isAndroid]);

  if (!isTauriRuntime() || fullscreen || isAndroid) return null;

  // The reader HUD is always dark; elsewhere the glyphs follow the app theme (as in v1).
  const lightGlyphs = resolvedTheme === 'dark' || Boolean(activeReaderChapter || activeOnlineReader);

  return (
    <div className={`window-controls ${lightGlyphs ? 'on-dark' : 'on-light'}`}>
      <button
        className="window-control"
        onClick={() => void invoke('window_minimize')}
        title="Minimize"
        aria-label="Minimize"
        tabIndex={-1}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
      <button
        className="window-control"
        onClick={() => void invoke<boolean>('window_toggle_maximize').then(setMaximized)}
        title={maximized ? 'Restore Down' : 'Maximize'}
        aria-label={maximized ? 'Restore' : 'Maximize'}
        tabIndex={-1}
      >
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 2.5v-2h7v7h-2" stroke="currentColor" strokeWidth="1" fill="none" />
            <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" strokeWidth="1" fill="none" />
          </svg>
        )}
      </button>
      <button
        className="window-control window-control-close"
        onClick={() => void invoke('window_close')}
        title="Close"
        aria-label="Close"
        tabIndex={-1}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" fill="none" />
        </svg>
      </button>
    </div>
  );
}
