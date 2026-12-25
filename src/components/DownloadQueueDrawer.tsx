import { Check, ChevronDown, ChevronUp, Download, Loader2, Pause, Play, Trash2, X } from 'lucide-react';
import { useDownloadQueue } from '@/context/DownloadQueueContext';

export function DownloadQueueDrawer() {
  const {
    tasks,
    paused,
    drawerOpen,
    setDrawerOpen,
    pauseQueue,
    resumeQueue,
    cancelTask,
    clearCompleted,
    clearAll,
  } = useDownloadQueue();

  if (tasks.length === 0) return null;

  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const activeTask = tasks.find((t) => t.status === 'downloading');
  const queuedCount = tasks.filter((t) => t.status === 'queued').length;

  return (
    <div
      className="download-queue-drawer"
      style={{
        position: 'fixed',
        right: 20,
        bottom: 20,
        zIndex: 70,
        width: drawerOpen ? 370 : 'auto',
        maxWidth: 'calc(100vw - 32px)',
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.38)',
        overflow: 'hidden',
      }}
    >
      {/* Header / Compact Pill */}
      <div
        onClick={() => setDrawerOpen(!drawerOpen)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 14px',
          cursor: 'pointer',
          background: 'rgba(255,255,255,0.03)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {activeTask && !paused ? (
            <Loader2 size={15} className="spin" color="var(--accent)" />
          ) : (
            <Download size={15} color="var(--accent)" />
          )}
          <div style={{ fontSize: 12.5, fontWeight: 650, whiteSpace: 'nowrap' }}>
            {activeTask
              ? `Downloading (${doneCount + 1}/${tasks.length})`
              : paused
                ? `Queue Paused (${queuedCount} left)`
                : `Downloads Complete (${doneCount}/${tasks.length})`}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {queuedCount > 0 && (
            <button
              className="icon-btn icon-btn-sm"
              onClick={(e) => {
                e.stopPropagation();
                if (paused) resumeQueue();
                else pauseQueue();
              }}
              title={paused ? 'Resume queue' : 'Pause queue'}
            >
              {paused ? <Play size={13} /> : <Pause size={13} />}
            </button>
          )}
          <button
            className="icon-btn icon-btn-sm"
            onClick={(e) => {
              e.stopPropagation();
              setDrawerOpen(!drawerOpen);
            }}
            title={drawerOpen ? 'Collapse' : 'Expand'}
          >
            {drawerOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
        </div>
      </div>

      {drawerOpen && (
        <div style={{ borderTop: '1px solid var(--border)' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 12px',
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span>{queuedCount} queued · {doneCount} saved</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {doneCount > 0 && (
                <button className="btn btn-subtle btn-sm" onClick={clearCompleted}>
                  Clear Done
                </button>
              )}
              <button className="btn btn-subtle btn-sm" onClick={clearAll}>
                <Trash2 size={12} /> Clear
              </button>
            </div>
          </div>

          <div style={{ maxHeight: 260, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {tasks.map((t) => {
              const pct =
                t.status === 'done'
                  ? 100
                  : t.pageTotal > 0
                    ? Math.round((t.pageCurrent / t.pageTotal) * 100)
                    : 0;
              return (
                <div
                  key={t.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t.manga.title} · Ch. {t.chapter.chapter ?? '?'}
                      </div>
                      <div style={{ fontSize: 11, color: t.status === 'error' ? '#EF4444' : 'var(--text-secondary)' }}>
                        {t.status === 'downloading'
                          ? `Saving ${t.pageCurrent}/${t.pageTotal || '?'} pages (${pct}%)`
                          : t.status === 'done'
                            ? `Saved (${t.pageTotal}p${t.providerUsed ? ` via ${t.providerUsed}` : ''})`
                            : t.status === 'error'
                              ? t.error || 'Failed'
                              : 'Queued'}
                      </div>
                    </div>
                    {t.status === 'done' ? (
                      <Check size={14} color="#10B981" />
                    ) : t.status === 'queued' ? (
                      <button
                        className="icon-btn icon-btn-sm"
                        onClick={() => cancelTask(t.id)}
                        title="Remove from queue"
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                  {(t.status === 'downloading' || t.status === 'done') && (
                    <div
                      style={{
                        height: 3,
                        borderRadius: 2,
                        background: 'rgba(255,255,255,0.08)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${pct}%`,
                          background: t.status === 'done' ? '#10B981' : 'var(--accent)',
                          transition: 'width 180ms ease',
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
