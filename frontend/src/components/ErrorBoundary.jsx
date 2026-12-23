import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

/**
 * React ErrorBoundary with automatic route-change reset (`resetKey`)
 * so an unexpected failure in one view never blanks the entire application.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected rendering error",
    };
  }

  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  componentDidCatch(error, info) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error("ReliefMatch ErrorBoundary caught:", error, info);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  render() {
    if (this.state.hasError) {
      const { title = "Panel Recovery", fullScreen = false } = this.props;
      return (
        <div
          className={`${
            fullScreen ? "min-h-screen" : "min-h-[320px]"
          } w-full flex items-center justify-center bg-cmd-bg p-6 text-cmd-text`}
        >
          <div className="max-w-md w-full rounded-sm border border-cmd-critical/40 bg-cmd-surface p-5 space-y-3 shadow-xl">
            <div className="flex items-center gap-2 text-cmd-critical text-sm font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{title}</span>
            </div>
            <p className="text-xs text-cmd-muted leading-relaxed">
              This view encountered an unexpected interface error and was safely isolated so navigation remains active.
            </p>
            {this.state.errorMessage && (
              <div className="rounded-sm border border-cmd-border bg-cmd-bg px-2.5 py-1.5 text-[11px] font-mono text-cmd-muted break-words">
                {this.state.errorMessage}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 rounded-sm bg-cmd-accent px-3 py-1.5 text-xs font-semibold text-cmd-bg hover:opacity-90"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Reload View</span>
              </button>
              <a
                href="/"
                className="inline-flex items-center rounded-sm border border-cmd-border bg-cmd-elevated px-3 py-1.5 text-xs text-cmd-text hover:border-cmd-accent"
              >
                Home
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
