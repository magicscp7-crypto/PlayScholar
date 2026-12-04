import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "../i18n";

export interface ErrorBoundaryProps {
  children: ReactNode;
  variant?: "main" | "overlay";
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

function formatErrorMessage(error: Error | null, maxLength: number): string {
  const raw = error?.message?.trim();
  if (!raw) {
    return i18n.t("errorBoundary.unknownError");
  }
  if (raw.length <= maxLength) {
    return raw;
  }
  return `${raw.slice(0, maxLength - 1)}…`;
}

/**
 * React error boundary that catches render/lifecycle exceptions and displays a
 * safe localized fallback with a reload action.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.variant ?? "main"}]`, error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const variant = this.props.variant ?? "main";
    const title = i18n.t("errorBoundary.title");
    const reloadLabel = i18n.t("errorBoundary.reload");

    if (variant === "overlay") {
      const message = formatErrorMessage(this.state.error, 100);
      return (
        <div className="flex min-h-screen w-screen items-start justify-center overflow-hidden p-1.5">
          <div
            role="alert"
            className="w-full max-w-[340px] rounded-xl border px-3 py-2.5 shadow-xl"
            style={{
              backgroundColor: "rgba(14,15,19,0.92)",
              color: "#F3F5F8",
              borderColor: "rgba(255,255,255,0.12)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold">{title}</span>
              <button
                type="button"
                onClick={this.handleReload}
                className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: "rgba(255,255,255,0.12)",
                  color: "#F3F5F8",
                }}
              >
                {reloadLabel}
              </button>
            </div>
            <p
              className="mt-1 break-words text-[11px] leading-snug"
              style={{ color: "rgba(243,245,248,0.72)" }}
            >
              {message}
            </p>
          </div>
        </div>
      );
    }

    const message = formatErrorMessage(this.state.error, 240);
    return (
      <div
        role="alert"
        className="flex min-h-screen w-full items-center justify-center p-6"
        style={{ backgroundColor: "var(--ps-page, #161618)", color: "var(--ps-text, #ececec)" }}
      >
        <div
          className="w-full max-w-md rounded-xl border p-6 shadow-lg"
          style={{
            backgroundColor: "var(--ps-card, #1b1b1e)",
            borderColor: "var(--ps-hairline-strong, rgba(255,255,255,0.14))",
          }}
        >
          <h1 className="text-base font-semibold">{title}</h1>
          <p
            className="mt-2 break-words font-mono text-xs leading-relaxed"
            style={{ color: "var(--ps-text-secondary, #9b9ba1)" }}
          >
            {message}
          </p>
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-md px-3.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: "var(--ps-btn-primary-bg, #ececec)",
                color: "var(--ps-btn-primary-text, #141416)",
              }}
            >
              {reloadLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
