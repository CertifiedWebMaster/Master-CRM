import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  componentDidCatch(error: Error) {
    console.error('OmniReach ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let detail = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) detail = `${parsed.operationType?.toUpperCase() || 'ERROR'} on ${parsed.path || 'database'}: ${parsed.error}`;
      } catch {
        // Keep raw message
      }
      return (
        <div className="min-h-screen omni-bg-grid flex items-center justify-center p-6">
          <div className="omni-surface-3d max-w-lg w-full rounded-2xl p-8 text-center">
            <h2 className="text-xl font-semibold text-emerald-50">Something interrupted your workspace</h2>
            <p className="mt-3 text-sm text-[#98b4a6] break-words">{detail}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="omni-btn-primary mt-6 rounded-xl px-6 py-2.5 text-sm cursor-pointer"
            >
              Reload OmniReach
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
