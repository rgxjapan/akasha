import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast-item win10-action-toast">
          <div className="win10-toast-icon">
            {t.tone === 'success' ? (
              <CheckCircle2 size={16} color="var(--success)" />
            ) : t.tone === 'error' ? (
              <AlertCircle size={16} color="var(--danger)" />
            ) : (
              <Info size={16} color="var(--accent)" />
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="win10-toast-app">Akasha</div>
            <div className="win10-toast-msg">{t.text}</div>
          </div>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss"
            style={{ width: 22, height: 22, alignSelf: 'flex-start' }}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
