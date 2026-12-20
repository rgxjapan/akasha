import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error): void {
    console.error('Akasha UI ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="app-shell"
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            padding: 32,
            textAlign: 'center',
            gap: 14,
          }}
        >
          <div className="empty-state-icon" style={{ background: 'rgba(239,68,68,0.14)', color: 'var(--danger)' }}>
            <AlertTriangle size={28} />
          </div>
          <h2 className="empty-state-title">Something went wrong</h2>
          <p className="empty-state-desc" style={{ margin: 0 }}>
            {this.state.message}
          </p>
          <button
            className="btn btn-primary"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              window.location.reload();
            }}
          >
            <RotateCcw size={14} /> Reload Akasha
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
