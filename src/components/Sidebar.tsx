import {
  Bookmark,
  BookOpen,
  Compass,
  Heart,
  Home,
  Keyboard,
  Layers,
  Settings,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import type { NavRoute, OnlineNavRoute } from '@/lib/types';

export function Sidebar() {
  const {
    route,
    setRoute,
    onlineRoute,
    setOnlineRoute,
    sidebarCollapsed,
    selectedSeriesId,
    selectedOnlineItem,
    appMode,
    series,
    collections,
    bookmarks,
    onlineFavorites,
    onlineBookmarks,
    setShowShortcuts,
  } = useApp();

  const favCount = series.filter((s) => s.isFavorite).length;
  const noDetailOpen = selectedSeriesId === null && selectedOnlineItem === null;

  const localNavItems: Array<{ id: NavRoute; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'home', label: 'Home', icon: <Home /> },
    { id: 'library', label: 'Library', icon: <BookOpen />, badge: series.length || undefined },
    {
      id: 'collections',
      label: 'Collections',
      icon: <Layers />,
      badge: collections.length || undefined,
    },
    { id: 'favorites', label: 'Favorites', icon: <Heart />, badge: favCount || undefined },
    {
      id: 'bookmarks',
      label: 'Bookmarks',
      icon: <Bookmark />,
      badge: bookmarks.length || undefined,
    },
  ];

  const onlineNavItems: Array<{
    id: OnlineNavRoute;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', icon: <Home /> },
    { id: 'browse', label: 'Browse', icon: <Compass /> },
    {
      id: 'favorites',
      label: 'Favorites',
      icon: <Heart />,
      badge: onlineFavorites.length || undefined,
    },
    {
      id: 'bookmarks',
      label: 'Bookmarks',
      icon: <Bookmark />,
      badge: onlineBookmarks.length || undefined,
    },
  ];

  const isSettingsActive =
    noDetailOpen && (appMode === 'online' ? onlineRoute === 'settings' : route === 'settings');

  return (
    <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-section-label">
        {appMode === 'online' ? 'Online' : 'Library'}
      </div>
      <nav className="sidebar-nav" aria-label="Main navigation">
        {appMode === 'online'
          ? onlineNavItems.map((item) => {
              const isActive = onlineRoute === item.id && noDetailOpen;
              return (
                <button
                  key={`on-${item.id}`}
                  className={`sidebar-item ${isActive ? 'active' : ''}`}
                  onClick={() => setOnlineRoute(item.id)}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  {item.icon}
                  <span className="sidebar-label">{item.label}</span>
                  {item.badge !== undefined && <span className="sidebar-badge">{item.badge}</span>}
                </button>
              );
            })
          : localNavItems.map((item) => {
              const isActive = route === item.id && noDetailOpen;
              return (
                <button
                  key={`loc-${item.id}`}
                  className={`sidebar-item ${isActive ? 'active' : ''}`}
                  onClick={() => setRoute(item.id)}
                  title={sidebarCollapsed ? item.label : undefined}
                >
                  {item.icon}
                  <span className="sidebar-label">{item.label}</span>
                  {item.badge !== undefined && <span className="sidebar-badge">{item.badge}</span>}
                </button>
              );
            })}
      </nav>

      <div className="sidebar-divider" />
      <div className="sidebar-section-label">System</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button
          className="sidebar-item"
          onClick={() => setShowShortcuts(true)}
          title={sidebarCollapsed ? 'Shortcuts' : undefined}
        >
          <Keyboard />
          <span className="sidebar-label">Shortcuts</span>
        </button>
        <button
          className={`sidebar-item ${isSettingsActive ? 'active' : ''}`}
          onClick={() => (appMode === 'online' ? setOnlineRoute('settings') : setRoute('settings'))}
          title={sidebarCollapsed ? 'Settings' : undefined}
        >
          <Settings />
          <span className="sidebar-label">Settings</span>
        </button>
      </div>
    </aside>
  );
}
