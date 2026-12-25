import { useEffect, useState } from 'react';
import { FolderPlus, Loader2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { TitleBar } from '@/components/TitleBar';
import { Sidebar } from '@/components/Sidebar';
import { ContextMenu } from '@/components/ContextMenu';
import { MetadataModal } from '@/components/MetadataModal';
import { CollectionModal } from '@/components/CollectionModal';
import { ShortcutsModal } from '@/components/ShortcutsModal';
import { ToastContainer } from '@/components/ToastContainer';
import { DownloadQueueDrawer } from '@/components/DownloadQueueDrawer';
import { checkForAppUpdate, UpdateModal, type AppUpdate } from '@/components/UpdateModal';
import { HomeView } from '@/views/HomeView';
import { LibraryView } from '@/views/LibraryView';
import { CollectionsView } from '@/views/CollectionsView';
import { FavoritesView } from '@/views/FavoritesView';
import { BookmarksView } from '@/views/BookmarksView';
import { SeriesDetailView } from '@/views/SeriesDetailView';
import { SettingsView } from '@/views/SettingsView';
import { ReaderView } from '@/views/ReaderView';
import { OnlineHomeView } from '@/views/OnlineHomeView';
import { OnlineLibraryView } from '@/views/OnlineLibraryView';
import { OnlineFavoritesView } from '@/views/OnlineFavoritesView';
import { OnlineBookmarksView } from '@/views/OnlineBookmarksView';
import { OnlineSeriesDetailView } from '@/views/OnlineSeriesDetailView';
import { OnlineReaderView } from '@/views/OnlineReaderView';
import { MobileApp } from '@/mobile/MobileApp';

export default function App() {
  const {
    ready,
    systemInfo,
    appMode,
    route,
    onlineRoute,
    selectedSeriesId,
    selectedOnlineItem,
    activeReaderChapter,
    activeOnlineReader,
    goBack,
    refreshAll,
    toast,
    setShowShortcuts,
  } = useApp();

  const [draggingFiles, setDraggingFiles] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdate | null>(null);
  const [previewMobile, setPreviewMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const qs = new URLSearchParams(window.location.search).get('mobile') === '1';
    return qs || localStorage.getItem('akasha_mobile_preview') === '1';
  });

  useEffect(() => {
    const onToggle = () => {
      setPreviewMobile((prev) => {
        const next = !prev;
        localStorage.setItem('akasha_mobile_preview', next ? '1' : '0');
        return next;
      });
    };
    window.addEventListener('akasha:toggleMobilePreview', onToggle);
    return () => window.removeEventListener('akasha:toggleMobilePreview', onToggle);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      checkForAppUpdate().then((u) => {
        if (u) setAvailableUpdate(u);
      });
    }, 2000);
    return () => clearTimeout(timer);
  }, [ready]);

  // Global keyboard shortcuts (outside reader)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (activeReaderChapter || activeOnlineReader) return;
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      } else if (
        e.key === '?' &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        setShowShortcuts(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeReaderChapter, activeOnlineReader, goBack, setShowShortcuts]);

  // Drag-and-drop folders/archives onto the window
  useEffect(() => {
    let counter = 0;
    const onDragEnter = (e: DragEvent) => {
      if (activeReaderChapter || activeOnlineReader) return;
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      counter += 1;
      setDraggingFiles(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
    };
    const onDragLeave = () => {
      counter = Math.max(0, counter - 1);
      if (counter === 0) setDraggingFiles(false);
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      counter = 0;
      setDraggingFiles(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const paths = files
        .map((f) => window.akasha.getPathForFile(f))
        .filter((p): p is string => Boolean(p));
      if (paths.length === 0) return;
      const res = await window.akasha.importDroppedPaths(paths);
      if (res.addedLibraries > 0) {
        await refreshAll();
        toast(`Added ${res.addedLibraries} folder(s) to your library`, 'success');
      } else {
        toast('Folder is already in your library', 'info');
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [activeReaderChapter, activeOnlineReader, refreshAll, toast]);

  const isAndroid =
    systemInfo?.platform === 'android' ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));

  if (isAndroid) {
    return <MobileApp />;
  }

  if (previewMobile) {
    return (
      <div className="android-preview-backdrop">
        <div className="android-preview-bar">
          <span>Android Phone Preview (412 × 915)</span>
          <button
            className="m3-pill-btn tonal"
            style={{ height: 32, padding: '0 14px', fontSize: 12 }}
            onClick={() => {
              localStorage.setItem('akasha_mobile_preview', '0');
              setPreviewMobile(false);
            }}
          >
            Exit Mobile Preview
          </button>
        </div>
        <div className="android-preview-phone">
          <div className="android-preview-screen">
            <MobileApp />
          </div>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div
        className="app-shell"
        style={{ alignItems: 'center', justifyContent: 'center', gap: 12 }}
      >
        <Loader2 size={28} className="spin" color="var(--accent)" />
        <span style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>Loading Akasha...</span>
      </div>
    );
  }

  const renderMainView = () => {
    if (selectedOnlineItem !== null) {
      return <OnlineSeriesDetailView key={`online-${selectedOnlineItem.key}`} initialItem={selectedOnlineItem} />;
    }
    if (selectedSeriesId !== null) {
      return <SeriesDetailView key={`series-${selectedSeriesId}`} seriesId={selectedSeriesId} />;
    }
    if (appMode === 'online') {
      switch (onlineRoute) {
        case 'home':
          return <OnlineHomeView />;
        case 'browse':
          return <OnlineLibraryView />;
        case 'favorites':
          return <OnlineFavoritesView />;
        case 'bookmarks':
          return <OnlineBookmarksView />;
        case 'settings':
          return <SettingsView />;
        default:
          return <OnlineHomeView />;
      }
    }
    switch (route) {
      case 'home':
        return <HomeView />;
      case 'library':
        return <LibraryView />;
      case 'collections':
        return <CollectionsView />;
      case 'favorites':
        return <FavoritesView />;
      case 'bookmarks':
        return <BookmarksView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <HomeView />;
    }
  };

  return (
    <div className="app-shell" data-platform={systemInfo?.platform ?? 'win32'}>
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="content-pane">{renderMainView()}</main>
      </div>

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

      {draggingFiles && (
        <div className="drop-overlay">
          <FolderPlus size={44} color="var(--accent)" />
          <span>Drop folder or manga archive to add to Akasha</span>
        </div>
      )}

      <ContextMenu />
      <MetadataModal />
      <CollectionModal />
      <ShortcutsModal />
      <ToastContainer />
      <DownloadQueueDrawer />
      {availableUpdate && (
        <UpdateModal
          update={availableUpdate}
          currentVersion={systemInfo?.appVersion}
          onClose={() => setAvailableUpdate(null)}
          onError={(msg) => toast(msg, 'error')}
        />
      )}
    </div>
  );
}
