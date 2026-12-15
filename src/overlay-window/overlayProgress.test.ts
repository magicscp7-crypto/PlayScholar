import { describe, expect, it } from "vitest";
import { computeOverlayProgressDisplay } from "./overlayProgress";

describe("computeOverlayProgressDisplay", () => {
  it("shows cleared/total unique cards in normal review mode without inflating denominator", () => {
    const res = computeOverlayProgressDisplay({
      isEn: false,
      overlayStudyMode: "static",
      sessionGoal: 0,
      sessionReviewedCount: 0,
      dueQueueLength: 306,
      scopeProgress: {
        totalCards: 395,
        dueCards: 306,
        completedCards: 89,
        masteredCards: 19,
        reviewedDistinctToday: 42,
        reviewAttemptsToday: 109,
      },
    });
    expect(res.badgeText).toBe("89/395");
    expect(res.progressPct).toBe(23);
    expect(res.capsuleSubtext).toBe("已完成 89/395 · 剩 306 题");
    expect(res.tooltipText).toContain("今日已刷 42 张（109 次）");
    expect(res.tooltipText).toContain("已掌握 19 张");
  });

  it("prioritizes session goal when sessionGoal > 0", () => {
    const res = computeOverlayProgressDisplay({
      isEn: false,
      overlayStudyMode: "static",
      sessionGoal: 30,
      sessionReviewedCount: 12,
      dueQueueLength: 300,
      scopeProgress: {
        totalCards: 395,
        dueCards: 300,
        completedCards: 95,
        masteredCards: 19,
        reviewedDistinctToday: 45,
        reviewAttemptsToday: 115,
      },
    });
    expect(res.badgeText).toBe("本轮 12/30");
    expect(res.progressPct).toBe(40);
    expect(res.capsuleSubtext).toBe("本轮 12/30 · 剩 300 题");
  });

  it("prioritizes curriculum lesson progress for Learn-From-Scratch cards", () => {
    const res = computeOverlayProgressDisplay({
      isEn: false,
      overlayStudyMode: "learn",
      sessionGoal: 20,
      sessionReviewedCount: 5,
      dueQueueLength: 10,
      scopeProgress: null,
      curriculumProgress: {
        currentLessonNum: 92,
        completedLessons: 91,
        totalLessons: 96,
      },
    });
    expect(res.badgeText).toBe("第 92/96 课");
    expect(res.progressPct).toBe(95);
    expect(res.capsuleSubtext).toBe("第 92/96 课 · 已完成 91 节");
  });

  it("handles pure dynamic mode cleanly with buffer count", () => {
    const res = computeOverlayProgressDisplay({
      isEn: true,
      overlayStudyMode: "dynamic",
      sessionGoal: 0,
      sessionReviewedCount: 8,
      dueQueueLength: 12,
      scopeProgress: null,
    });
    expect(res.badgeText).toBe("Done 8 · Buf 12");
    expect(res.progressPct).toBe(40);
  });

  it("handles 100% cleared scope gracefully", () => {
    const res = computeOverlayProgressDisplay({
      isEn: true,
      overlayStudyMode: "static",
      sessionGoal: 0,
      sessionReviewedCount: 0,
      dueQueueLength: 0,
      scopeProgress: {
        totalCards: 50,
        dueCards: 0,
        completedCards: 50,
        masteredCards: 30,
        reviewedDistinctToday: 10,
        reviewAttemptsToday: 12,
      },
    });
    expect(res.badgeText).toBe("50/50");
    expect(res.progressPct).toBe(100);
  });
});
