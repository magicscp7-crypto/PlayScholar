import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Sparkles, X } from "lucide-react";
import { computeTooltipPosition, type RectLike, type SizeLike } from "./tourPosition";
import type { TourStep } from "./tourTypes";

interface TourOverlayProps {
  step: TourStep;
  stepIndex: number;
  totalSteps: number;
  targetRect: RectLike | null;
  onPrev: () => void;
  onNext: () => void;
  onSkip: () => void;
}

const SPOTLIGHT_PADDING = 8;
const SPOTLIGHT_RADIUS = 10;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

export function TourOverlay({
  step,
  stepIndex,
  totalSteps,
  targetRect,
  onPrev,
  onNext,
  onSkip,
}: TourOverlayProps) {
  const { t } = useTranslation();
  const maskId = useId();
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [tooltipSize, setTooltipSize] = useState<SizeLike>({ width: 340, height: 210 });
  const [viewport, setViewport] = useState<SizeLike>(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useLayoutEffect(() => {
    const el = tooltipRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setTooltipSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [step.id, stepIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onSkip();
        return;
      }
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) {
        return;
      }
      if (e.key === "ArrowLeft") {
        if (stepIndex > 0) {
          e.preventDefault();
          onPrev();
        }
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
        return;
      }
      if (e.key === "Enter") {
        // Let focused buttons inside the tour card handle Enter natively
        if (
          e.target instanceof HTMLElement &&
          tooltipRef.current?.contains(e.target) &&
          e.target.closest("button")
        ) {
          return;
        }
        e.preventDefault();
        onNext();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onNext, onPrev, onSkip, stepIndex]);

  const hole = targetRect
    ? (() => {
        const top = Math.max(0, Math.round(targetRect.top - SPOTLIGHT_PADDING));
        const left = Math.max(0, Math.round(targetRect.left - SPOTLIGHT_PADDING));
        const right = Math.min(viewport.width, Math.round(targetRect.right + SPOTLIGHT_PADDING));
        const bottom = Math.min(viewport.height, Math.round(targetRect.bottom + SPOTLIGHT_PADDING));
        return {
          top,
          left,
          right,
          bottom,
          width: Math.max(0, right - left),
          height: Math.max(0, bottom - top),
        };
      })()
    : null;

  const pos = computeTooltipPosition(
    targetRect,
    tooltipSize,
    viewport,
    step.placement ?? "auto",
    14,
  );

  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= totalSteps - 1;
  const progressPct = totalSteps > 0 ? Math.round(((stepIndex + 1) / totalSteps) * 100) : 100;

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999]"
      style={{ pointerEvents: "none" }}
      role="dialog"
      aria-modal="true"
      aria-label={t(step.titleKey)}
    >
      <style>{`
        @keyframes psTourPulse {
          0%, 100% {
            box-shadow: 0 0 0 0 color-mix(in srgb, var(--ps-accent) 55%, transparent), 0 0 18px color-mix(in srgb, var(--ps-accent) 28%, transparent);
          }
          50% {
            box-shadow: 0 0 0 5px color-mix(in srgb, var(--ps-accent) 18%, transparent), 0 0 26px color-mix(in srgb, var(--ps-accent) 45%, transparent);
          }
        }
        .ps-tour-ring {
          animation: psTourPulse 1.9s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .ps-tour-ring {
            animation: none !important;
          }
        }
      `}</style>

      {/* Visual SVG dimmed backdrop with rounded cutout */}
      <svg
        className="fixed inset-0 h-full w-full"
        style={{ pointerEvents: "none" }}
        aria-hidden="true"
      >
        {hole ? (
          <>
            <defs>
              <mask id={maskId}>
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                <rect
                  x={hole.left}
                  y={hole.top}
                  width={hole.width}
                  height={hole.height}
                  rx={SPOTLIGHT_RADIUS}
                  ry={SPOTLIGHT_RADIUS}
                  fill="black"
                />
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width="100%"
              height="100%"
              fill="rgba(0, 0, 0, 0.55)"
              mask={`url(#${maskId})`}
            />
          </>
        ) : (
          <rect x="0" y="0" width="100%" height="100%" fill="rgba(0, 0, 0, 0.55)" />
        )}
      </svg>

      {/* 4 pointer-blocking panels outside the spotlight hole so clicks inside the hole pass through */}
      {hole ? (
        <>
          <div
            aria-hidden="true"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              height: hole.top,
              pointerEvents: "auto",
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "fixed",
              top: hole.bottom,
              left: 0,
              right: 0,
              bottom: 0,
              pointerEvents: "auto",
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "fixed",
              top: hole.top,
              left: 0,
              width: hole.left,
              height: hole.height,
              pointerEvents: "auto",
            }}
          />
          <div
            aria-hidden="true"
            style={{
              position: "fixed",
              top: hole.top,
              left: hole.right,
              right: 0,
              height: hole.height,
              pointerEvents: "auto",
            }}
          />

          {/* Pulsing accent spotlight ring */}
          <div
            aria-hidden="true"
            className="ps-tour-ring"
            style={{
              position: "fixed",
              top: hole.top,
              left: hole.left,
              width: hole.width,
              height: hole.height,
              borderRadius: `${SPOTLIGHT_RADIUS}px`,
              border: "2px solid var(--ps-accent)",
              pointerEvents: "none",
              transition: "top 180ms var(--ps-ease), left 180ms var(--ps-ease), width 180ms var(--ps-ease), height 180ms var(--ps-ease)",
            }}
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0"
          style={{ pointerEvents: "auto" }}
        />
      )}

      {/* Tooltip Card */}
      <div
        ref={tooltipRef}
        className="w-[340px] max-w-[calc(100vw-24px)] rounded-xl border p-4 shadow-2xl"
        style={{
          position: "fixed",
          top: pos.top,
          left: pos.left,
          pointerEvents: "auto",
          backgroundColor: "var(--ps-card)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
          boxShadow: "0 18px 42px rgba(0, 0, 0, 0.42)",
          transition: "top 180ms var(--ps-ease), left 180ms var(--ps-ease)",
        }}
      >
        {/* Directional Arrow */}
        {pos.placement !== "center" && pos.arrowOffset !== undefined && (
          <span
            aria-hidden="true"
            style={{
              position: "absolute",
              width: 10,
              height: 10,
              backgroundColor: "var(--ps-card)",
              transform: "rotate(45deg)",
              ...(pos.placement === "bottom"
                ? {
                    top: -6,
                    left: pos.arrowOffset - 5,
                    borderTop: "1px solid var(--ps-hairline-strong)",
                    borderLeft: "1px solid var(--ps-hairline-strong)",
                  }
                : pos.placement === "top"
                  ? {
                      bottom: -6,
                      left: pos.arrowOffset - 5,
                      borderBottom: "1px solid var(--ps-hairline-strong)",
                      borderRight: "1px solid var(--ps-hairline-strong)",
                    }
                  : pos.placement === "right"
                    ? {
                        left: -6,
                        top: pos.arrowOffset - 5,
                        borderBottom: "1px solid var(--ps-hairline-strong)",
                        borderLeft: "1px solid var(--ps-hairline-strong)",
                      }
                    : {
                        right: -6,
                        top: pos.arrowOffset - 5,
                        borderTop: "1px solid var(--ps-hairline-strong)",
                        borderRight: "1px solid var(--ps-hairline-strong)",
                      }),
            }}
          />
        )}

        {/* Header Row: Chapter Chip + Step Counter + Close */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {step.chapterKey ? (
              <span
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--ps-accent-soft)",
                  color: "var(--ps-accent)",
                }}
              >
                <Sparkles className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                <span>{t(step.chapterKey)}</span>
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--ps-accent-soft)",
                  color: "var(--ps-accent)",
                }}
              >
                <Sparkles className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                <span>PlayScholar</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span
              className="font-mono text-[11px] font-medium tabular-nums"
              style={{ color: "var(--ps-text-muted)" }}
            >
              {t("tour.stepCounter", { current: stepIndex + 1, total: totalSteps })}
            </span>
            <button
              type="button"
              onClick={onSkip}
              aria-label={t("tour.closeAria")}
              className="rounded-md p-1 transition-colors hover:bg-[var(--ps-raised)]"
              style={{ color: "var(--ps-text-muted)" }}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Thin Accent Progress Bar */}
        <div
          className="mt-2.5 h-1 w-full overflow-hidden rounded-full"
          style={{ backgroundColor: "var(--ps-raised)" }}
        >
          <div
            className="h-full rounded-full transition-all duration-200"
            style={{
              width: `${progressPct}%`,
              backgroundColor: "var(--ps-accent)",
            }}
          />
        </div>

        {/* Title & Body */}
        <h3 className="mt-3 text-[14px] font-semibold leading-snug" style={{ color: "var(--ps-text)" }}>
          {t(step.titleKey)}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--ps-text-secondary)" }}>
          {t(step.bodyKey)}
        </p>

        {/* Footer Controls */}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="rounded-md px-2 py-1 text-[11.5px] transition-colors hover:bg-[var(--ps-raised)]"
            style={{ color: "var(--ps-text-muted)" }}
          >
            {t("tour.skip")}
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={onPrev}
                className="ps-btn-secondary flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium"
              >
                <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{t("tour.prev")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onNext}
              className="ps-btn-primary flex h-7 items-center gap-1 rounded-md px-3 text-xs font-medium"
            >
              <span>{isLast ? t("tour.finish") : t("tour.next")}</span>
              {!isLast && <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
