import { Heart } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { SeriesCard } from '@/components/SeriesCard';
import { EmptyState } from '@/components/EmptyState';

export function FavoritesView() {
  const { series, setRoute } = useApp();
  const favs = series.filter((s) => s.isFavorite);

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Favorites</h1>
          <p className="page-subtitle">
            {favs.length} {favs.length === 1 ? 'series' : 'series'} hearted
          </p>
        </div>
      </div>

      {favs.length === 0 ? (
        <EmptyState
          icon={<Heart size={28} />}
          title="No favorites yet"
          description="Click the heart icon on any manga or comic card to pin your all-time favorites right here."
          action={
            <button className="btn btn-primary" onClick={() => setRoute('library')}>
              Browse Library
            </button>
          }
        />
      ) : (
        <div className="series-grid size-medium">
          {favs.map((s) => (
            <SeriesCard key={s.id} series={s} />
          ))}
        </div>
      )}
    </div>
  );
}
