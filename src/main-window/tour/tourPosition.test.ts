import { describe, expect, it } from "vitest";
import { computeTooltipPosition } from "./tourPosition";

const TOOLTIP = { width: 320, height: 180 };
const VIEWPORT = { width: 1200, height: 800 };

describe("computeTooltipPosition", () => {
  it("centers the tooltip when targetRect is null", () => {
    const res = computeTooltipPosition(null, TOOLTIP, VIEWPORT, "auto", 12);
    expect(res.placement).toBe("center");
    expect(res.left).toBe(Math.round((VIEWPORT.width - TOOLTIP.width) / 2));
    expect(res.top).toBe(Math.round((VIEWPORT.height - TOOLTIP.height) / 2));
  });

  it("places tooltip on each explicit side when space is available", () => {
    const centerRect = { top: 360, left: 540, right: 660, bottom: 420, width: 120, height: 60 };

    const topRes = computeTooltipPosition(centerRect, TOOLTIP, VIEWPORT, "top", 12);
    expect(topRes.placement).toBe("top");
    expect(topRes.top).toBe(360 - 12 - TOOLTIP.height);

    const bottomRes = computeTooltipPosition(centerRect, TOOLTIP, VIEWPORT, "bottom", 12);
    expect(bottomRes.placement).toBe("bottom");
    expect(bottomRes.top).toBe(420 + 12);

    const leftRes = computeTooltipPosition(centerRect, TOOLTIP, VIEWPORT, "left", 12);
    expect(leftRes.placement).toBe("left");
    expect(leftRes.left).toBe(540 - 12 - TOOLTIP.width);

    const rightRes = computeTooltipPosition(centerRect, TOOLTIP, VIEWPORT, "right", 12);
    expect(rightRes.placement).toBe("right");
    expect(rightRes.left).toBe(660 + 12);
  });

  it("picks the side with most available viewport space when placement is auto", () => {
    // Near left sidebar -> right side has largest space
    const leftSidebarTarget = { top: 200, left: 16, right: 200, bottom: 236, width: 184, height: 36 };
    const rightChoice = computeTooltipPosition(leftSidebarTarget, TOOLTIP, VIEWPORT, "auto", 12);
    expect(rightChoice.placement).toBe("right");

    // Near bottom edge -> top has far more space than bottom
    const bottomTarget = { top: 730, left: 500, right: 660, bottom: 770, width: 160, height: 40 };
    const topChoice = computeTooltipPosition(bottomTarget, TOOLTIP, VIEWPORT, "auto", 12);
    expect(topChoice.placement).toBe("top");
  });

  it("flips to opposite side when preferred side overflows viewport", () => {
    const nearTop = { top: 24, left: 500, right: 640, bottom: 64, width: 140, height: 40 };
    const flippedBottom = computeTooltipPosition(nearTop, TOOLTIP, VIEWPORT, "top", 12);
    expect(flippedBottom.placement).toBe("bottom");
    expect(flippedBottom.top).toBe(64 + 12);

    const nearRight = { top: 360, left: 1050, right: 1180, bottom: 400, width: 130, height: 40 };
    const flippedLeft = computeTooltipPosition(nearRight, TOOLTIP, VIEWPORT, "right", 12);
    expect(flippedLeft.placement).toBe("left");
    expect(flippedLeft.left).toBe(1050 - 12 - TOOLTIP.width);
  });

  it("clamps resulting top and left at least 12px inside viewport edges", () => {
    // Target flush against top-left corner -> bottom placement should clamp left >= 12
    const topLeftTarget = { top: 0, left: 0, right: 40, bottom: 32, width: 40, height: 32 };
    const clampedTL = computeTooltipPosition(topLeftTarget, TOOLTIP, VIEWPORT, "bottom", 12);
    expect(clampedTL.left).toBeGreaterThanOrEqual(12);
    expect(clampedTL.top).toBeGreaterThanOrEqual(12);

    // Target flush against bottom-right corner -> clamped inside right & bottom edges by >= 12px
    const bottomRightTarget = {
      top: 760,
      left: 1150,
      right: 1200,
      bottom: 800,
      width: 50,
      height: 40,
    };
    const clampedBR = computeTooltipPosition(bottomRightTarget, TOOLTIP, VIEWPORT, "top", 12);
    expect(clampedBR.left).toBeLessThanOrEqual(VIEWPORT.width - TOOLTIP.width - 12);
    expect(clampedBR.top).toBeLessThanOrEqual(VIEWPORT.height - TOOLTIP.height - 12);
    expect(clampedBR.left).toBeGreaterThanOrEqual(12);
    expect(clampedBR.top).toBeGreaterThanOrEqual(12);
  });
});
