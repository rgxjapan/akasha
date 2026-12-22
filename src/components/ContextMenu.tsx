import { useEffect } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  Globe,
  Heart,
  Info,
  Layers,
  Pencil,
  Play,
  RotateCcw,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { isSeriesCompleted } from '@/lib/api';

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
  } = useApp();

  useEffect(() => {
    if (!contextMenu && !onlineContextMenu) return;
    const onDown = () => closeContextMenu();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    window.addEventListener('click', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu, onlineContextMenu, closeContextMenu]);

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
            className="context-menu-item"
            style={{ color: '#ef4444' }}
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
