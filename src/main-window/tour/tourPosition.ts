import type { TourPlacement } from "./tourTypes";

export interface RectLike {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SizeLike {
  width: number;
  height: number;
}

export type ResolvedPlacement = "top" | "bottom" | "left" | "right" | "center";

export interface TooltipPositionResult {
  top: number;
  left: number;
  placement: ResolvedPlacement;
  arrowOffset?: number;
}

const VIEWPORT_EDGE_PADDING = 12;

const OPPOSITE_SIDE: Record<"top" | "bottom" | "left" | "right", "top" | "bottom" | "left" | "right"> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute viewport-clamped tooltip coordinates around a target element rect.
 * Falls back to centered placement when `targetRect` is null.
 */
export function computeTooltipPosition(
  targetRect: RectLike | null,
  tooltipSize: SizeLike,
  viewport: SizeLike,
  placement: TourPlacement = "auto",
  gap = 12,
): TooltipPositionResult {
  if (!targetRect) {
    const top = Math.max(VIEWPORT_EDGE_PADDING, Math.round((viewport.height - tooltipSize.height) / 2));
    const left = Math.max(VIEWPORT_EDGE_PADDING, Math.round((viewport.width - tooltipSize.width) / 2));
    return { top, left, placement: "center" };
  }

  const spaces: Record<"top" | "bottom" | "left" | "right", number> = {
    top: targetRect.top - VIEWPORT_EDGE_PADDING,
    bottom: viewport.height - targetRect.bottom - VIEWPORT_EDGE_PADDING,
    left: targetRect.left - VIEWPORT_EDGE_PADDING,
    right: viewport.width - targetRect.right - VIEWPORT_EDGE_PADDING,
  };

  const fitsSide = (side: "top" | "bottom" | "left" | "right"): boolean => {
    if (side === "top" || side === "bottom") {
      return spaces[side] >= tooltipSize.height + gap;
    }
    return spaces[side] >= tooltipSize.width + gap;
  };

  let chosen: "top" | "bottom" | "left" | "right";
  if (placement === "auto") {
    const order: Array<"bottom" | "right" | "top" | "left"> = ["bottom", "right", "top", "left"];
    const fitting = order.filter(fitsSide);
    const pool = fitting.length > 0 ? fitting : order;
    chosen = pool.reduce((best, candidate) =>
      spaces[candidate] > spaces[best] ? candidate : best,
    );
  } else {
    chosen = placement;
    if (!fitsSide(chosen)) {
      const opposite = OPPOSITE_SIDE[chosen];
      if (fitsSide(opposite) || spaces[opposite] > spaces[chosen]) {
        chosen = opposite;
      }
    }
  }

  let rawTop = 0;
  let rawLeft = 0;

  if (chosen === "top") {
    rawTop = targetRect.top - gap - tooltipSize.height;
    rawLeft = targetRect.left + targetRect.width / 2 - tooltipSize.width / 2;
  } else if (chosen === "bottom") {
    rawTop = targetRect.bottom + gap;
    rawLeft = targetRect.left + targetRect.width / 2 - tooltipSize.width / 2;
  } else if (chosen === "left") {
    rawLeft = targetRect.left - gap - tooltipSize.width;
    rawTop = targetRect.top + targetRect.height / 2 - tooltipSize.height / 2;
  } else {
    rawLeft = targetRect.right + gap;
    rawTop = targetRect.top + targetRect.height / 2 - tooltipSize.height / 2;
  }

  const maxTop = Math.max(VIEWPORT_EDGE_PADDING, viewport.height - tooltipSize.height - VIEWPORT_EDGE_PADDING);
  const maxLeft = Math.max(VIEWPORT_EDGE_PADDING, viewport.width - tooltipSize.width - VIEWPORT_EDGE_PADDING);

  const top = Math.round(clamp(rawTop, VIEWPORT_EDGE_PADDING, maxTop));
  const left = Math.round(clamp(rawLeft, VIEWPORT_EDGE_PADDING, maxLeft));

  let arrowOffset: number;
  if (chosen === "top" || chosen === "bottom") {
    const targetCenterX = targetRect.left + targetRect.width / 2;
    arrowOffset = Math.round(
      clamp(targetCenterX - left, 18, Math.max(18, tooltipSize.width - 18)),
    );
  } else {
    const targetCenterY = targetRect.top + targetRect.height / 2;
    arrowOffset = Math.round(
      clamp(targetCenterY - top, 18, Math.max(18, tooltipSize.height - 18)),
    );
  }

  return {
    top,
    left,
    placement: chosen,
    arrowOffset,
  };
}
