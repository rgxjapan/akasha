import { memo, useEffect, useState } from 'react';
import { Check, Heart, Play } from 'lucide-react';
import {
  coverUrl,
  formatLabel,
  getSeriesProgressPct,
  isSeriesCompleted,
  titleGradient,
} from '@/lib/api';
import { useApp } from '@/context/AppContext';
import type { Series } from '@/lib/types';

interface SeriesCardProps {
  series: Series;
  showProgress?: boolean;
}

export const SeriesCard = memo(function SeriesCard({ series, showProgress = true }: SeriesCardProps) {
  const { openSeries, openReader, toggleFavorite, openContextMenu, settings } = useApp();
  const img = coverUrl(series.coverPath);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setImgLoaded(false);
  }, [series.coverPath]);

  const progress = getSeriesProgressPct(series);
  const completed = isSeriesCompleted(series);
  const unread = Math.max(0, series.chapterCount - series.readChapterCount);
  const fmt = series.formats[0];

  return (
    <div
      className="series-card"
      tabIndex={0}
      onClick={() => openSeries(series.id)}
      onContextMenu={(e) => openContextMenu(e, series)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openSeries(series.id);
        }
      }}
    >
      <div className="series-poster-wrap">
        {img && !imgFailed ? (
          <img
            ref={(el) => {
              if (el && el.complete && el.naturalWidth > 0 && !imgLoaded) {
                setImgLoaded(true);
              }
            }}
            className={`series-poster-img ${imgLoaded ? 'loaded' : 'loading'}`}
            src={img}
            alt={series.title}
            loading="lazy"
            decoding="async"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="series-poster-fallback" style={{ background: titleGradient(series.title) }}>
            <span>{series.title}</span>
          </div>
        )}

        <div className="series-overlay">
          <button
            className="series-play-btn"
            title={progress > 0 && !completed ? 'Continue reading' : 'Start reading'}
            onClick={(e) => {
              e.stopPropagation();
              if (series.resumeChapterId) {
                openReader(series.resumeChapterId, series.resumePage);
              } else {
                openSeries(series.id);
              }
            }}
          >
            <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
          </button>
        </div>

        <div className="series-badges-top">
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {fmt && <span className="badge badge-dark">{formatLabel(fmt)}</span>}
            {series.isNsfw && (
              <span className="badge badge-nsfw" title="NSFW / 18+">
                18+
              </span>
            )}
            {completed && (
              <span className="badge badge-success" title="Completed">
                <Check size={10} strokeWidth={3} />
              </span>
            )}
            {!completed && settings?.showUnreadBadges && unread > 0 && (
              <span className="badge badge-accent">{unread}</span>
            )}
          </div>
          <button
            className={`series-fav-dot ${series.isFavorite ? 'active' : ''}`}
            title={series.isFavorite ? 'Remove favorite' : 'Add favorite'}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(series.id);
            }}
          >
            <Heart size={13} fill={series.isFavorite ? 'currentColor' : 'none'} />
          </button>
        </div>

        {showProgress && progress > 0 && (
          <div className="series-progress-bar">
            <div className="series-progress-fill" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>

      <div className="series-card-title" title={series.title}>
        {series.title}
      </div>
      <div className="series-card-meta">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {series.author || `${series.chapterCount} ch.`}
        </span>
        <span style={{ flexShrink: 0 }}>
          {completed ? 'Done' : progress > 0 ? `${progress}%` : `${series.chapterCount} ch`}
        </span>
      </div>
    </div>
  );
});
