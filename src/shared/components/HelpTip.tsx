import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { HelpCircle, X } from "lucide-react";

type ResolvedPlacement = "top" | "bottom" | "left" | "right";
export type HelpTipPlacement = ResolvedPlacement | "auto";

export interface HelpTipProps {
  title?: string;
  children: ReactNode;
  placement?: HelpTipPlacement;
  iconSize?: number;
  maxWidth?: number;
  trigger?: ReactNode;
  triggerLabel?: string;
  dataTour?: string;
  "data-tour"?: string;
  triggerProps?: ButtonHTMLAttributes<HTMLButtonElement> & { "data-tour"?: string };
  ariaLabel?: string;
  className?: string;
}

interface PopoverGeometry {
  top: number;
  left: number;
  placement: ResolvedPlacement;
  arrowTop: number;
  arrowLeft: number;
}

const GAP = 9;
const VIEWPORT_PAD = 12;
const ARROW_HALF = 4;

function clamp(value: number, min: number, max: number): number {
  if (max <= min) return min;
  return Math.min(Math.max(value, min), max);
}

function getCandidateOrder(preferred: HelpTipPlacement): ResolvedPlacement[] {
  switch (preferred) {
    case "top":
      return ["top", "bottom", "right", "left"];
    case "bottom":
      return ["bottom", "top", "right", "left"];
    case "left":
      return ["left", "right", "top", "bottom"];
    case "right":
      return ["right", "left", "top", "bottom"];
    case "auto":
    default:
      return ["bottom", "top", "right", "left"];
  }
}

function computePopoverGeometry(
  triggerRect: DOMRect,
  popoverRect: DOMRect,
  preferred: HelpTipPlacement,
  viewportWidth: number,
  viewportHeight: number,
): PopoverGeometry {
  const pw = Math.min(popoverRect.width, viewportWidth - VIEWPORT_PAD * 2);
  const ph = Math.min(popoverRect.height, viewportHeight - VIEWPORT_PAD * 2);

  const fits: Record<ResolvedPlacement, boolean> = {
    top: triggerRect.top - GAP - ph >= VIEWPORT_PAD,
    bottom: triggerRect.bottom + GAP + ph <= viewportHeight - VIEWPORT_PAD,
    left: triggerRect.left - GAP - pw >= VIEWPORT_PAD,
    right: triggerRect.right + GAP + pw <= viewportWidth - VIEWPORT_PAD,
  };

  const candidates = getCandidateOrder(preferred);
  let chosen: ResolvedPlacement =
    candidates.find((side) => fits[side]) ?? candidates[0];

  if (!fits[chosen]) {
    const spaces: Record<ResolvedPlacement, number> = {
      top: triggerRect.top - VIEWPORT_PAD,
      bottom: viewportHeight - triggerRect.bottom - VIEWPORT_PAD,
      left: triggerRect.left - VIEWPORT_PAD,
      right: viewportWidth - triggerRect.right - VIEWPORT_PAD,
    };
    chosen = candidates.reduce((best, cur) =>
      spaces[cur] > spaces[best] ? cur : best,
    );
  }

  const triggerCenterX = triggerRect.left + triggerRect.width / 2;
  const triggerCenterY = triggerRect.top + triggerRect.height / 2;

  let rawTop = 0;
  let rawLeft = 0;

  if (chosen === "top") {
    rawTop = triggerRect.top - GAP - ph;
    rawLeft = triggerCenterX - pw / 2;
  } else if (chosen === "bottom") {
    rawTop = triggerRect.bottom + GAP;
    rawLeft = triggerCenterX - pw / 2;
  } else if (chosen === "left") {
    rawTop = triggerCenterY - ph / 2;
    rawLeft = triggerRect.left - GAP - pw;
  } else {
    rawTop = triggerCenterY - ph / 2;
    rawLeft = triggerRect.right + GAP;
  }

  const left = clamp(rawLeft, VIEWPORT_PAD, viewportWidth - pw - VIEWPORT_PAD);
  const top = clamp(rawTop, VIEWPORT_PAD, viewportHeight - ph - VIEWPORT_PAD);

  const arrowLeft =
    chosen === "top" || chosen === "bottom"
      ? clamp(triggerCenterX - left - ARROW_HALF, 10, pw - 18)
      : chosen === "left"
        ? pw - ARROW_HALF - 1
        : -ARROW_HALF + 1;

  const arrowTop =
    chosen === "left" || chosen === "right"
      ? clamp(triggerCenterY - top - ARROW_HALF, 10, ph - 18)
      : chosen === "top"
        ? ph - ARROW_HALF - 1
        : -ARROW_HALF + 1;

  return { top, left, placement: chosen, arrowTop, arrowLeft };
}

function getArrowBorderStyle(placement: ResolvedPlacement): CSSProperties {
  const border = "1px solid var(--ps-hairline-strong)";
  switch (placement) {
    case "top":
      return { borderRight: border, borderBottom: border };
    case "bottom":
      return { borderLeft: border, borderTop: border };
    case "left":
      return { borderRight: border, borderTop: border };
    case "right":
      return { borderLeft: border, borderBottom: border };
  }
}

/**
 * Compact "?" help button (or custom trigger) that opens a floating, viewport-aware popover via Portal.
 */
export function HelpTip({
  title,
  children,
  placement = "auto",
  iconSize = 14,
  maxWidth = 320,
  trigger,
  triggerLabel,
  dataTour,
  "data-tour": dataTourAttr,
  triggerProps,
  ariaLabel,
  className = "",
}: HelpTipProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [geometry, setGeometry] = useState<PopoverGeometry | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl) return;
    const next = computePopoverGeometry(
      triggerEl.getBoundingClientRect(),
      popoverEl.getBoundingClientRect(),
      placement,
      window.innerWidth,
      window.innerHeight,
    );
    setGeometry(next);
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) {
      setGeometry(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition, children, title, maxWidth]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      close();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        triggerRef.current?.focus();
      }
    };

    const handleScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      close();
    };

    const handleResize = () => {
      close();
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open, close]);

  const resolvedLabel = ariaLabel ?? triggerLabel ?? t("helpTip.defaultLabel");
  const {
    onClick: extraOnClick,
    className: extraTriggerClassName,
    "data-tour": triggerPropsDataTour,
    ...restTriggerProps
  } = triggerProps ?? {};

  const resolvedDataTour = dataTour ?? dataTourAttr ?? triggerPropsDataTour;

  const defaultButtonClasses = trigger
    ? "inline-flex shrink-0 items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-accent)]"
    : triggerLabel
      ? "ps-btn-secondary flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-accent)]"
      : "inline-flex shrink-0 items-center justify-center rounded-full p-0.5 text-[var(--ps-text-muted)] transition-colors hover:text-[var(--ps-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ps-accent)]";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={resolvedLabel}
        data-tour={resolvedDataTour}
        {...restTriggerProps}
        onClick={(e) => {
          extraOnClick?.(e);
          setOpen((prev) => !prev);
        }}
        className={`${defaultButtonClasses} ${extraTriggerClassName ?? ""} ${className}`.trim()}
      >
        {trigger ? (
          trigger
        ) : triggerLabel ? (
          <>
            <HelpCircle
              size={iconSize}
              strokeWidth={1.75}
              className="shrink-0 text-[var(--ps-accent)]"
              aria-hidden="true"
            />
            <span>{triggerLabel}</span>
          </>
        ) : (
          <HelpCircle size={iconSize} strokeWidth={1.75} aria-hidden="true" />
        )}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={title ?? resolvedLabel}
            className="fixed z-[9000] w-max rounded-lg border p-3.5 shadow-xl"
            style={{
              maxWidth: `min(${maxWidth}px, calc(100vw - ${VIEWPORT_PAD * 2}px))`,
              maxHeight: `calc(100vh - ${VIEWPORT_PAD * 2}px)`,
              overflowY: "auto",
              top: geometry ? `${geometry.top}px` : "-9999px",
              left: geometry ? `${geometry.left}px` : "-9999px",
              visibility: geometry ? "visible" : "hidden",
              backgroundColor: "var(--ps-card)",
              borderColor: "var(--ps-hairline-strong)",
              color: "var(--ps-text)",
            }}
          >
            {geometry && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-2 w-2 rotate-45"
                style={{
                  top: `${geometry.arrowTop}px`,
                  left: `${geometry.arrowLeft}px`,
                  backgroundColor: "var(--ps-card)",
                  ...getArrowBorderStyle(geometry.placement),
                }}
              />
            )}

            {title && (
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="text-xs font-semibold text-[var(--ps-text)]">
                  {title}
                </div>
                <button
                  type="button"
                  onClick={close}
                  aria-label={t("helpTip.closeLabel")}
                  className="-mr-1 -mt-0.5 shrink-0 rounded p-0.5 text-[var(--ps-text-muted)] transition-colors hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="text-xs leading-relaxed text-[var(--ps-text-secondary)]">
              {children}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
