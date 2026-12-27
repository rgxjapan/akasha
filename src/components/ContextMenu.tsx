import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clipboard,
  Copy,
  FolderOpen,
  Globe,
  HardDrive,
  Heart,
  Info,
  Keyboard,
  Layers,
  Moon,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Settings,
  ShieldAlert,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { isSeriesCompleted } from '@/lib/api';

type GlobalMenuState =
  | {
      kind: 'text';
      x: number;
      y: number;
      target: HTMLInputElement | HTMLTextAreaElement;
      hasSelection: boolean;
    }
  | {
      kind: 'app';
      x: number;
      y: number;
      selectedText: string;
    };

function isEditableInput(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const textTypes = new Set(['text', 'search', 'url', 'email', 'password', 'tel', 'number']);
    return textTypes.has(el.type || 'text') && !el.readOnly && !el.disabled;
  }
  return false;
}

export function ContextMenu() {
  const {
    contextMenu,
    onlineContextMenu,
    closeContextMenu,
    openSeries,
    openReader,
    toggleFavorite,
    toggleNsfw,
    fetchSeriesMetadata,
    setEditingSeries,
    setCollectionModalSeries,
    openOnlineSeries,
    isOnlineFavorite,
    toggleOnlineFavorite,
    onlineHistory,
    removeOnlineHistory,
    refreshAll,
    toast,
    appMode,
    setAppMode,
    setRoute,
    setOnlineRoute,
    resolvedTheme,
    updateSettings,
    setShowShortcuts,
    canGoBack,
    goBack,
    activeReaderChapter,
    closeReader,
    activeOnlineReader,
    closeOnlineReader,
    loadOnlineHomeFeeds,
  } = useApp();

  const [globalMenu, setGlobalMenu] = useState<GlobalMenuState | null>(null);

  // Close global menu whenever a series/online card menu opens
  useEffect(() => {
    if (contextMenu || onlineContextMenu) {
      setGlobalMenu(null);
    }
  }, [contextMenu, onlineContextMenu]);

  // Global right-click handler so WebView2's native Windows 11 menu never appears
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      closeContextMenu();

      if (isEditableInput(e.target)) {
        const start = e.target.selectionStart ?? 0;
        const end = e.target.selectionEnd ?? 0;
        setGlobalMenu({
          kind: 'text',
          x: Math.max(4, Math.min(e.clientX, window.innerWidth - 224)),
          y: Math.max(4, Math.min(e.clientY, window.innerHeight - 165)),
          target: e.target,
          hasSelection: end > start,
        });
        return;
      }

      const selectedText = window.getSelection()?.toString().trim() ?? '';
      setGlobalMenu({
        kind: 'app',
        x: Math.max(4, Math.min(e.clientX, window.innerWidth - 232)),
        y: Math.max(4, Math.min(e.clientY, window.innerHeight - 280)),
        selectedText,
      });
    };

    window.addEventListener('contextmenu', onGlobalContextMenu);
    return () => window.removeEventListener('contextmenu', onGlobalContextMenu);
  }, [closeContextMenu]);

  useEffect(() => {
    if (!contextMenu && !onlineContextMenu && !globalMenu) return;
    const onDown = () => {
      closeContextMenu();
      setGlobalMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeContextMenu();
        setGlobalMenu(null);
      }
    };
    window.addEventListener('click', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onDown);
    window.addEventListener('resize', onDown);
    return () => {
      window.removeEventListener('click', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onDown);
      window.removeEventListener('resize', onDown);
    };
  }, [contextMenu, onlineContextMenu, globalMenu, closeContextMenu]);

  if (onlineContextMenu) {
    const { item } = onlineContextMenu;
    const isFav = isOnlineFavorite(item.key);
    const hasHistory = onlineHistory.some((h) => h.itemKey === item.key);
    return (
      <div
        className="context-menu"
        style={{ left: onlineContextMenu.x, top: onlineContextMenu.y }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="context-menu-item"
          onClick={() => {
            closeContextMenu();
            openOnlineSeries(item);
          }}
        >
          <Info size={14} />
          <span>Open Series Details</span>
        </button>
        <button
          className="context-menu-item"
          onClick={() => {
            closeContextMenu();
            toggleOnlineFavorite(item);
          }}
        >
          <Heart size={14} fill={isFav ? 'currentColor' : 'none'} />
          <span>{isFav ? 'Remove from Online Favorites' : 'Add to Online Favorites'}</span>
        </button>
        {hasHistory && (
          <>
            <div className="context-menu-separator" />
            <button
              className="context-menu-item"
              onClick={async () => {
                closeContextMenu();
                await removeOnlineHistory(item.key);
                toast('Removed from Recently Read & cleared progress', 'success');
              }}
            >
              <XCircle size={14} />
              <span>Remove from Recently Read</span>
            </button>
          </>
        )}
      </div>
    );
  }

  if (globalMenu?.kind === 'text') {
    const { target, hasSelection } = globalMenu;
    return (
      <div
        className="context-menu"
        style={{ left: globalMenu.x, top: globalMenu.y }}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <button
          className="context-menu-item"
          disabled={!hasSelection}
          onClick={async () => {
            const start = target.selectionStart ?? 0;
            const end = target.selectionEnd ?? 0;
            const selected = target.value.slice(start, end);
            setGlobalMenu(null);
            if (!selected) return;
            await navigator.clipboard.writeText(selected).catch(() => {});
            target.focus();
            target.setRangeText('', start, end, 'end');
            target.dispatchEvent(new Event('input', { bubbles: true }));
          }}
        >
          <Scissors size={14} />
          <span>Cut</span>
          <span className="context-menu-shortcut">Ctrl+X</span>
        </button>
        <button
          className="context-menu-item"
          disabled={!hasSelection}
          onClick={async () => {
            const start = target.selectionStart ?? 0;
            const end = target.selectionEnd ?? 0;
            const selected = target.value.slice(start, end);
            setGlobalMenu(null);
            if (selected) await navigator.clipboard.writeText(selected).catch(() => {});
          }}
        >
          <Copy size={14} />
          <span>Copy</span>
          <span className="context-menu-shortcut">Ctrl+C</span>
        </button>
        <button
          className="context-menu-item"
          onClick={async () => {
            setGlobalMenu(null);
            try {
              const clip = await navigator.clipboard.readText();
              const start = target.selectionStart ?? target.value.length;
              const end = target.selectionEnd ?? target.value.length;
              target.focus();
              target.setRangeText(clip, start, end, 'end');
              target.dispatchEvent(new Event('input', { bubbles: true }));
            } catch {
              toast('Clipboard paste blocked by system', 'info');
            }
          }}
        >
          <Clipboard size={14} />
          <span>Paste</span>
          <span className="context-menu-shortcut">Ctrl+V</span>
        </button>
        <div className="context-menu-separator" />
        <button
          className="context-menu-item"
          onClick={() => {
            setGlobalMenu(null);
            target.focus();
            target.select();
          }}
        >
          <span>Select All</span>
          <span className="context-menu-shortcut">Ctrl+A</span>
        </button>
      </div>
    );
  }

  if (globalMenu?.kind === 'app') {
    const inReader = Boolean(activeReaderChapter || activeOnlineReader);
    return (
      <div
        className="context-menu"
        style={{ left: globalMenu.x, top: globalMenu.y }}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {globalMenu.selectedText && (
          <>
            <button
              className="context-menu-item"
              onClick={async () => {
                const text = globalMenu.selectedText;
                setGlobalMenu(null);
                await navigator.clipboard.writeText(text).catch(() => {});
                toast('Copied to clipboard', 'success');
              }}
            >
              <Copy size={14} />
              <span>Copy</span>
              <span className="context-menu-shortcut">Ctrl+C</span>
            </button>
            <div className="context-menu-separator" />
          </>
        )}
        <button
          className="context-menu-item"
          disabled={!inReader && !canGoBack}
          onClick={() => {
            setGlobalMenu(null);
            if (activeReaderChapter) closeReader();
            else if (activeOnlineReader) closeOnlineReader();
            else goBack();
          }}
        >
          <ArrowLeft size={14} />
          <span>{inReader ? 'Exit Reader' : 'Back'}</span>
          <span className="context-menu-shortcut">{inReader ? 'Esc' : 'Alt+Left'}</span>
        </button>
        <button
          className="context-menu-item"
          onClick={async () => {
            setGlobalMenu(null);
            if (appMode === 'online') {
              await loadOnlineHomeFeeds(true);
            } else {
              await refreshAll();
            }
            toast('Refreshed', 'success');
          }}
        >
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
        <div className="context-menu-separator" />
        <button
          className="context-menu-item"
          onClick={() => {
            setGlobalMenu(null);
            if (activeReaderChapter) closeReader();
            if (activeOnlineReader) closeOnlineReader();
            setAppMode(appMode === 'local' ? 'online' : 'local');
          }}
        >
          {appMode === 'local' ? <Globe size={14} /> : <HardDrive size={14} />}
          <span>{appMode === 'local' ? 'Switch to Online Mode' : 'Switch to Local Library'}</span>
        </button>
        <button
          className="context-menu-item"
          onClick={() => {
            setGlobalMenu(null);
            updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
          }}
        >
          {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          <span>{resolvedTheme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}</span>
        </button>
        <div className="context-menu-separator" />
        <button
          className="context-menu-item"
          onClick={() => {
            setGlobalMenu(null);
            setShowShortcuts(true);
          }}
        >
          <Keyboard size={14} />
          <span>Keyboard Shortcuts</span>
          <span className="context-menu-shortcut">?</span>
        </button>
        <button
          className="context-menu-item"
          onClick={() => {
            setGlobalMenu(null);
            if (activeReaderChapter) closeReader();
            if (activeOnlineReader) closeOnlineReader();
            if (appMode === 'online') setOnlineRoute('settings');
            else setRoute('settings');
          }}
        >
          <Settings size={14} />
          <span>Settings</span>
        </button>
      </div>
    );
  }

  if (!contextMenu) return null;
  const s = contextMenu.series;
  const completed = isSeriesCompleted(s);

  return (
    <div
      className="context-menu"
      style={{ left: contextMenu.x, top: contextMenu.y }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          if (s.resumeChapterId) openReader(s.resumeChapterId, s.resumePage);
          else openSeries(s.id);
        }}
      >
        <Play size={14} />
        <span>{s.lastReadAt && !completed ? 'Continue reading' : 'Start reading'}</span>
      </button>
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          openSeries(s.id);
        }}
      >
        <Info size={14} />
        <span>View details</span>
      </button>

      <div className="context-menu-separator" />

      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          toggleFavorite(s.id);
        }}
      >
        <Heart size={14} fill={s.isFavorite ? 'currentColor' : 'none'} />
        <span>{s.isFavorite ? 'Remove from favorites' : 'Add to favorites'}</span>
      </button>
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          toggleNsfw(s.id);
        }}
      >
        <ShieldAlert size={14} />
        <span>{s.isNsfw ? 'Remove NSFW mark' : 'Mark as NSFW (18+)'}</span>
      </button>
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          setCollectionModalSeries(s);
        }}
      >
        <Layers size={14} />
        <span>Add to collection...</span>
      </button>
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          fetchSeriesMetadata(s.id, true);
        }}
      >
        <Globe size={14} />
        <span>Fetch info & synopsis</span>
      </button>
      <button
        className="context-menu-item"
        onClick={() => {
          closeContextMenu();
          setEditingSeries(s);
        }}
      >
        <Pencil size={14} />
        <span>Edit metadata & cover</span>
      </button>

      <div className="context-menu-separator" />

      <button
        className="context-menu-item"
        onClick={async () => {
          closeContextMenu();
          await window.akasha.markSeriesRead(s.id, !completed);
          await refreshAll();
          toast(completed ? 'Marked as unread' : 'Marked as completed', 'success');
        }}
      >
        {completed ? <RotateCcw size={14} /> : <CheckCircle2 size={14} />}
        <span>{completed ? 'Mark as unread' : 'Mark as completed'}</span>
      </button>
      {(s.lastReadAt != null || s.readPages > 0) && (
        <button
          className="context-menu-item"
          onClick={async () => {
            closeContextMenu();
            await window.akasha.clearSeriesReadHistory(s.id);
            await refreshAll();
            toast('Removed from Recently Read & cleared progress', 'success');
          }}
        >
          <XCircle size={14} />
          <span>Remove from Recently Read</span>
        </button>
      )}
      {!s.path.startsWith('gdrive://') && (
        <>
          <button
            className="context-menu-item"
            onClick={() => {
              closeContextMenu();
              window.akasha.revealInExplorer(s.path);
            }}
          >
            <FolderOpen size={14} />
            <span>Show in Explorer</span>
          </button>
          <div className="context-menu-separator" />
          <button
            className="context-menu-item danger"
            onClick={async () => {
              closeContextMenu();
              if (
                !window.confirm(
                  `Delete "${s.title}" from your local library and remove its files from disk? This cannot be undone.`
                )
              ) {
                return;
              }
              try {
                await window.akasha.deleteLocalSeries(s.id);
                await refreshAll();
                toast(`Deleted "${s.title}" from local library`, 'success');
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Failed to delete series', 'error');
              }
            }}
          >
            <Trash2 size={14} />
            <span>Delete from Local Library</span>
          </button>
        </>
      )}
    </div>
  );
}
