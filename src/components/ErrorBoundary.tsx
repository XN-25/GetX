import { Component, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string | null;
}

/**
 * Last-resort error boundary: an uncaught render error in any view shows this
 * friendly recovery screen instead of a blank white window.
 */
export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[GetX] Unhandled UI error:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex flex-col items-center justify-center w-full h-full bg-canvas text-ink p-8 text-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-warning/10 border border-warning/25 flex items-center justify-center">
          <AlertTriangle size={22} strokeWidth={1.75} className="text-warning" />
        </div>
        <h1 className="text-lg font-semibold text-ink">Something went wrong</h1>
        <p className="text-xs text-muted max-w-sm leading-relaxed break-words">
          {this.state.message ?? 'An unexpected error occurred in the GetX interface.'}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all duration-150"
        >
          Reload GetX
        </button>
      </div>
    );
  }
}
