import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { TourOverlay } from "./TourOverlay";
import type { RectLike } from "./tourPosition";
import { TOURS } from "./tourSteps";
import { markTourDone } from "./tourStorage";
import type { NavTab, TourId } from "./tourTypes";

interface TourContextValue {
  startTour: (id: TourId) => void;
  activeTourId: TourId | null;
  stopTour: () => void;
}

const TourContext = createContext<TourContextValue>({
  startTour: () => {},
  activeTourId: null,
  stopTour: () => {},
});

export function useTour(): TourContextValue {
  return useContext(TourContext);
}

interface TourProviderProps {
  onNavigateTab: (tab: NavTab) => void;
  children: ReactNode;
}

const TARGET_POLL_TIMEOUT_MS = 1500;
const CELEBRATION_TOAST_MS = 2500;

function toRectLike(rect: DOMRect): RectLike {
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function rectsClose(a: RectLike | null, b: RectLike | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

export function TourProvider({ onNavigateTab, children }: TourProviderProps) {
  const { t } = useTranslation();
  const [activeTourId, setActiveTourId] = useState<TourId | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [toastTourId, setToastTourId] = useState<TourId | null>(null);

  const onNavigateTabRef = useRef(onNavigateTab);
  onNavigateTabRef.current = onNavigateTab;
  const toastTimerRef = useRef<number | null>(null);

  const activeTour = activeTourId ? TOURS[activeTourId] : null;
  const currentStep = activeTour ? activeTour.steps[stepIndex] ?? null : null;

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showCompletionToast = useCallback((tourId: TourId) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastTourId(tourId);
    toastTimerRef.current = window.setTimeout(() => {
      setToastTourId(null);
      toastTimerRef.current = null;
    }, CELEBRATION_TOAST_MS);
  }, []);

  const startTour = useCallback((id: TourId) => {
    const def = TOURS[id];
    if (!def || def.steps.length === 0) return;
    setActiveTourId(id);
    setStepIndex(0);
    setTargetRect(null);
  }, []);

  const stopTour = useCallback(() => {
    setActiveTourId(null);
    setStepIndex(0);
    setTargetRect(null);
  }, []);

  const skipTour = useCallback(() => {
    if (activeTourId) {
      markTourDone(activeTourId);
    }
    stopTour();
  }, [activeTourId, stopTour]);

  const handlePrev = useCallback(() => {
    setStepIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const handleNext = useCallback(() => {
    if (!activeTourId || !activeTour) return;
    if (stepIndex >= activeTour.steps.length - 1) {
      const finishedId = activeTourId;
      markTourDone(finishedId);
      stopTour();
      showCompletionToast(finishedId);
    } else {
      setStepIndex((idx) => idx + 1);
    }
  }, [activeTour, activeTourId, showCompletionToast, stepIndex, stopTour]);

  // Navigate to step tab and track target element bounds
  useEffect(() => {
    if (!activeTourId || !currentStep) {
      setTargetRect(null);
      return;
    }

    if (currentStep.tab) {
      onNavigateTabRef.current(currentStep.tab);
    }

    if (!currentStep.target) {
      setTargetRect(null);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let trackedEl: Element | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let scrollSettledTimer: number | null = null;
    const selector = `[data-tour="${currentStep.target}"]`;
    const startedAt = performance.now();

    const updateRectFromEl = (el: Element) => {
      if (cancelled) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const next = toRectLike(rect);
      setTargetRect((prev) => (rectsClose(prev, next) ? prev : next));
    };

    const onWindowMeasure = () => {
      if (trackedEl) {
        updateRectFromEl(trackedEl);
      }
    };

    const attachTracking = (el: Element) => {
      trackedEl = el;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      updateRectFromEl(el);

      window.addEventListener("resize", onWindowMeasure);
      window.addEventListener("scroll", onWindowMeasure, true);

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          updateRectFromEl(el);
        });
        resizeObserver.observe(el);
      }

      // Smooth scrolling settles over ~350ms; sample briefly so the ring stays locked on target
      let frames = 0;
      const followSmoothScroll = () => {
        if (cancelled || !trackedEl || frames > 30) return;
        frames += 1;
        updateRectFromEl(trackedEl);
        rafId = window.requestAnimationFrame(followSmoothScroll);
      };
      rafId = window.requestAnimationFrame(followSmoothScroll);

      scrollSettledTimer = window.setTimeout(() => {
        if (!cancelled && trackedEl) updateRectFromEl(trackedEl);
      }, 420);
    };

    const pollForTarget = () => {
      if (cancelled) return;
      const el = document.querySelector(selector);
      if (el) {
        attachTracking(el);
        return;
      }
      if (performance.now() - startedAt >= TARGET_POLL_TIMEOUT_MS) {
        setTargetRect(null);
        return;
      }
      rafId = window.requestAnimationFrame(pollForTarget);
    };

    setTargetRect(null);
    rafId = window.requestAnimationFrame(pollForTarget);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (scrollSettledTimer !== null) {
        window.clearTimeout(scrollSettledTimer);
      }
      window.removeEventListener("resize", onWindowMeasure);
      window.removeEventListener("scroll", onWindowMeasure, true);
      resizeObserver?.disconnect();
    };
  }, [activeTourId, currentStep, stepIndex]);

  const contextValue = useMemo<TourContextValue>(
    () => ({
      startTour,
      activeTourId,
      stopTour,
    }),
    [activeTourId, startTour, stopTour],
  );

  return (
    <TourContext.Provider value={contextValue}>
      {children}
      {activeTour && currentStep && (
        <TourOverlay
          step={currentStep}
          stepIndex={stepIndex}
          totalSteps={activeTour.steps.length}
          targetRect={targetRect}
          onPrev={handlePrev}
          onNext={handleNext}
          onSkip={skipTour}
        />
      )}
      {toastTourId &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="status"
            className="fixed right-5 bottom-5 z-[9999] flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl"
            style={{
              backgroundColor: "var(--ps-card)",
              borderColor: "color-mix(in srgb, var(--ps-accent) 45%, var(--ps-hairline-strong))",
              color: "var(--ps-text)",
              boxShadow: "0 12px 30px rgba(0, 0, 0, 0.35)",
            }}
          >
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
              style={{
                backgroundColor: "var(--ps-accent-soft)",
                color: "var(--ps-accent)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
            </span>
            <span>
              {t("tour.completedToast", {
                title: t(TOURS[toastTourId].titleKey),
              })}
            </span>
          </div>,
          document.body,
        )}
    </TourContext.Provider>
  );
}
