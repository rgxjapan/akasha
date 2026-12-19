import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';

export function ToastContainer() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast-item">
          {t.tone === 'success' ? (
            <CheckCircle2 size={16} color="var(--success)" style={{ flexShrink: 0 }} />
          ) : t.tone === 'error' ? (
            <AlertCircle size={16} color="var(--danger)" style={{ flexShrink: 0 }} />
          ) : (
            <Info size={16} color="var(--accent)" style={{ flexShrink: 0 }} />
          )}
          <span style={{ flex: 1 }}>{t.text}</span>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss"
            style={{ width: 22, height: 22 }}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
