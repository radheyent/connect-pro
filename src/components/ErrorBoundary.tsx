import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Catches render errors in the subtree and shows a clean recovery screen
 * instead of blanking the whole app. Used around <Outlet /> in
 * DashboardLayout (per-page crashes) and around the whole app in App.tsx
 * (top-level crashes).
 */
interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  // The project has no @types/react installed, so tsc infers Component from
  // React's JS and does not see `props`. React sets this.props at runtime
  // in the base constructor; this declaration only tells the type-checker.
  declare readonly props: ErrorBoundaryProps;

  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the crash visible in the console for debugging; the UI stays clean.
    console.error('ErrorBoundary caught an error:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-700/60 bg-slate-800/80 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/15 text-2xl text-rose-400">
            !
          </div>
          <h1 className="text-lg font-bold text-white">Something went wrong</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            This part of Connect Pro ran into a problem. Your data is safe —
            reloading usually fixes it.
          </p>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-6 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            Reload
          </button>
          <p className="mt-4 text-xs text-slate-500">
            If this keeps happening, contact your administrator.
          </p>
          {this.state.error?.message && (
            <details className="mt-4 text-left">
              <summary className="cursor-pointer text-xs text-slate-500 hover:text-slate-400">
                Error details
              </summary>
              <p className="mt-2 break-words rounded-lg bg-slate-900/80 p-3 font-mono text-[11px] leading-relaxed text-slate-400">
                {this.state.error.message}
              </p>
            </details>
          )}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
