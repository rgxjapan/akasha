import { Bookmark as BookmarkIcon, ExternalLink, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { coverUrl, formatLabel, formatRelativeTime, titleGradient } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';

export function BookmarksView() {
  const { bookmarks, openReader, refreshAll, toast, setRoute } = useApp();

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Bookmarks</h1>
          <p className="page-subtitle">
            {bookmarks.length} saved {bookmarks.length === 1 ? 'page' : 'pages'} across your library
          </p>
        </div>
      </div>

      {bookmarks.length === 0 ? (
        <EmptyState
          icon={<BookmarkIcon size={28} />}
          title="No bookmarks yet"
          description="While reading any chapter, press B or tap the bookmark icon to save memorable panels and jump right back to them."
          action={
            <button className="btn btn-primary" onClick={() => setRoute('library')}>
              Start Reading
            </button>
          }
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: 16,
          }}
        >
          {bookmarks.map((bm) => {
            const thumb = coverUrl(bm.thumbnailPath ?? bm.seriesCoverPath);
            return (
              <div
                key={bm.id}
                style={{
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-card)',
                  overflow: 'hidden',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: 'var(--shadow-card)',
                  transition: 'transform 160ms var(--ease-fluent), box-shadow 160ms var(--ease-fluent)',
                }}
                onClick={() => openReader(bm.chapterId, bm.pageIndex)}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-3px)';
                  e.currentTarget.style.boxShadow = 'var(--shadow-card-hover)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = '';
                  e.currentTarget.style.boxShadow = 'var(--shadow-card)';
                }}
              >
                <div
                  style={{
                    position: 'relative',
                    aspectRatio: '16 / 10',
                    background: thumb ? '#0f172a' : titleGradient(bm.seriesTitle),
                    overflow: 'hidden',
                  }}
                >
                  {thumb && (
                    <img
                      src={thumb}
                      alt={`${bm.seriesTitle} page ${bm.pageIndex + 1}`}
                      loading="lazy"
                      decoding="async"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  )}
                  <div
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      display: 'flex',
                      gap: 5,
                    }}
                  >
                    <span className="badge badge-dark">{formatLabel(bm.chapterFormat)}</span>
                    <span className="badge badge-accent">Page {bm.pageIndex + 1}</span>
                  </div>
                  <button
                    className="icon-btn icon-btn-sm"
                    title="Remove bookmark"
                    style={{
                      position: 'absolute',
                      top: 6,
                      right: 6,
                      background: 'rgba(12,12,16,0.72)',
                      color: '#fff',
                    }}
                    onClick={async (e) => {
                      e.stopPropagation();
                      await window.akasha.removeBookmark(bm.id);
                      await refreshAll();
                      toast('Bookmark removed', 'info');
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div style={{ padding: '12px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{bm.seriesTitle}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{bm.chapterTitle}</div>
                  {bm.note && (
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        fontStyle: 'italic',
                      }}
                    >
                      “{bm.note}”
                    </div>
                  )}
                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: 8,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    <span>{formatRelativeTime(bm.createdAt)}</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--accent)' }}>
                      Jump <ExternalLink size={11} />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
