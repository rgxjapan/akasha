import { useState } from 'react';
import { Download, Loader2, RefreshCw, X } from 'lucide-react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

export type AppUpdate = Update;

export async function checkForAppUpdate(): Promise<Update | null> {
  if (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)) {
    return null;
  }
  try {
    const update = await check();
    return update ?? null;
  } catch {
    return null;
  }
}

export function UpdateModal({
  update,
  currentVersion,
  onClose,
  onError,
}: {
  update: Update;
  currentVersion?: string;
  onClose: () => void;
  onError?: (msg: string) => void;
}) {
  const [installing, setInstalling] = useState(false);
  const [progressPct, setProgressPct] = useState<number | null>(null);

  const handleInstall = async () => {
    if (installing) return;
    setInstalling(true);
    setProgressPct(0);
    let totalBytes = 0;
    let downloadedBytes = 0;

    try {
      await update.downloadAndInstall((ev) => {
        if (ev.event === 'Started') {
          totalBytes = ev.data.contentLength ?? 0;
          downloadedBytes = 0;
          setProgressPct(0);
        } else if (ev.event === 'Progress') {
          downloadedBytes += ev.data.chunkLength;
          if (totalBytes > 0) {
            setProgressPct(Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)));
          }
        } else if (ev.event === 'Finished') {
          setProgressPct(100);
        }
      });
      await relaunch();
    } catch (err) {
      setInstalling(false);
      setProgressPct(null);
      onError?.(err instanceof Error ? err.message : 'Update installation failed');
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => !installing && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Update Available"
    >
      <div
        className="modal-panel"
        style={{ maxWidth: 460, width: '92vw' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={17} color="var(--accent)" />
            <span>New Update Available</span>
          </h2>
          <button
            className="icon-btn icon-btn-sm"
            disabled={installing}
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
            <strong>Akasha v{update.version}</strong> is available
            {currentVersion ? ` (you are on v${currentVersion})` : ''}.
          </div>

          {update.body && (
            <div
              style={{
                maxHeight: 160,
                overflowY: 'auto',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5,
              }}
            >
              {update.body}
            </div>
          )}

          {installing && (
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                <span>Downloading &amp; installing update...</span>
                <span>{progressPct != null ? `${progressPct}%` : ''}</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progressPct ?? 0}%` }} />
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-subtle" disabled={installing} onClick={onClose}>
            Later
          </button>
          <button className="btn btn-primary" disabled={installing} onClick={handleInstall}>
            {installing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
            {installing ? 'Installing...' : 'Update & Restart'}
          </button>
        </div>
      </div>
    </div>
  );
}
