import { useState } from 'react';
import { Heart, Star } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { titleGradient } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';

export function OnlineFavoritesView() {
  const {
    onlineFavorites,
    openOnlineSeries,
    openOnlineContextMenu,
    toggleOnlineFavorite,
    setOnlineRoute,
  } = useApp();
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Online Favorites</h1>
          <p className="page-subtitle">
            {onlineFavorites.length} online {onlineFavorites.length === 1 ? 'series' : 'series'} saved
          </p>
        </div>
      </div>

      {onlineFavorites.length === 0 ? (
        <EmptyState
          icon={<Heart size={28} />}
          title="No online favorites yet"
          description="Tap the heart icon on any online manga from Home or Browse to pin it here separately from your local library."
          action={
            <button className="btn btn-primary" onClick={() => setOnlineRoute('browse')}>
              Browse Online
            </button>
          }
        />
      ) : (
        <div className="series-grid size-medium">
          {onlineFavorites.map(({ item }) => (
            <div
              key={item.key}
              className="series-card"
              tabIndex={0}
              onClick={() => openOnlineSeries(item)}
              onContextMenu={(e) => openOnlineContextMenu(e, item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openOnlineSeries(item);
                }
              }}
            >
              <div className="series-poster-wrap">
                {item.coverUrl && !failedCovers[item.key] ? (
                  <img
                    className="series-poster-img"
                    src={item.coverUrl}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailedCovers((prev) => ({ ...prev, [item.key]: true }))}
                  />
                ) : (
                  <div
                    className="series-poster-fallback"
                    style={{ background: titleGradient(item.title) }}
                  >
                    <span>{item.title}</span>
                  </div>
                )}

                <div className="series-badges-top">
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    <span className="badge badge-dark">{item.formatLabel}</span>
                    {item.isNsfw && <span className="badge badge-nsfw">18+</span>}
                    {item.rating != null && (
                      <span
                        className="badge badge-dark"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        <Star size={9} fill="#FBBF24" color="#FBBF24" />
                        {item.rating.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <button
                    className="series-fav-dot active"
                    title="Remove online favorite"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleOnlineFavorite(item);
                    }}
                  >
                    <Heart size={13} fill="currentColor" />
                  </button>
                </div>
              </div>

              <div className="series-card-title" title={item.title}>
                {item.title}
              </div>
              <div className="series-card-meta">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.author || item.genres[0] || item.source}
                </span>
                <span style={{ flexShrink: 0 }}>{item.year ?? ''}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
