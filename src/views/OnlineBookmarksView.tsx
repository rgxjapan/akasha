import { Bookmark as BookmarkIcon, ExternalLink, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatRelativeTime, titleGradient } from '@/lib/api';
import { EmptyState } from '@/components/EmptyState';

export function OnlineBookmarksView() {
  const {
    onlineBookmarks,
    openOnlineReader,
    removeOnlineBookmark,
    setOnlineRoute,
    toast,
  } = useApp();

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Online Bookmarks</h1>
          <p className="page-subtitle">
            {onlineBookmarks.length} saved online {onlineBookmarks.length === 1 ? 'page' : 'pages'}
          </p>
        </div>
      </div>

      {onlineBookmarks.length === 0 ? (
        <EmptyState
          icon={<BookmarkIcon size={28} />}
          title="No online bookmarks yet"
          description="While streaming any online chapter, press B or click the bookmark icon in the top bar to save panels right here."
          action={
            <button className="btn btn-primary" onClick={() => setOnlineRoute('browse')}>
              Browse Online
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
          {onlineBookmarks.map((bm) => {
            const thumb = bm.pageUrl || bm.manga.coverUrl;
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
                onClick={() =>
                  openOnlineReader(
                    bm.manga,
                    bm.chapter,
                    bm.chapters.length > 0 ? bm.chapters : [bm.chapter],
                    bm.pageIndex
                  )
                }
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
                    background: thumb ? '#0f172a' : titleGradient(bm.manga.title),
                    overflow: 'hidden',
                  }}
                >
                  {thumb && (
                    <img
                      src={thumb}
                      alt={`${bm.manga.title} page ${bm.pageIndex + 1}`}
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
                    <span className="badge badge-dark">{bm.chapter.language.toUpperCase()}</span>
                    <span className="badge badge-accent">Page {bm.pageIndex + 1}</span>
                  </div>
                  <button
                    className="icon-btn icon-btn-sm"
                    title="Remove online bookmark"
                    style={{
                      position: 'absolute',
                      top: 6,
                      right: 6,
                      background: 'rgba(12,12,16,0.72)',
                      color: '#fff',
                    }}
                    onClick={async (e) => {
                      e.stopPropagation();
                      await removeOnlineBookmark(bm.id);
                      toast('Online bookmark removed', 'info');
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div style={{ padding: '12px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{bm.manga.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{bm.chapterLabel}</div>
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
