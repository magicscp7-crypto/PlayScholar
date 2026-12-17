import { describe, expect, it } from "vitest";
import type { Evaluation } from "../ipc/goals";
import { createScheduler } from "../fsrs/scheduler";
import { dayDifference, estimateRecall, gapLabel, percent } from "./goalPace";

const goal: Evaluation = {
  goal: {
    id: "g",
    title: "Reading",
    deckId: null,
    goalType: "deck_mastery",
    targetValue: 85,
    deadlineDate: null,
  },
  current: 30,
  target: 85,
  total: 100,
  excluded: 0,
  gapToday: null,
  recommendedDailyPace: null,
  projectedCompletionDate: null,
  riskLevel: null,
  completed: false,
};

describe("learning goals", () => {
  it("shows a long-term gap without a deadline or daily quota", () => {
    expect(gapLabel(goal, false)).toBe("还需掌握 55 张");
    expect(gapLabel({ ...goal, gapToday: 0 }, false)).toBe("✓ 今日达标");
    expect(gapLabel({ ...goal, target: 0 }, true)).toBe("No eligible cards");
  });
  it("distinguishes reviews and cards", () => {
    expect(
      gapLabel(
        {
          ...goal,
          goal: { ...goal.goal, goalType: "daily_reviews" },
          gapToday: 3,
        },
        false,
      ),
    ).toBe("今日还差 3 次");
    expect(
      gapLabel(
        { ...goal, goal: { ...goal.goal, goalType: "weakness_clearance" } },
        true,
      ),
    ).toBe("Clear 55 more");
  });
  it("keeps study minutes and all attempts separate", () => {
    const daily = (goalType: Evaluation["goal"]["goalType"]) => ({
      ...goal, goal: { ...goal.goal, goalType }, gapToday: 5,
    });
    expect(gapLabel(daily("daily_study_minutes"), false)).toBe("今日还差 5 分钟");
    expect(gapLabel(daily("daily_attempts"), false)).toBe("今日还差 5 次作答");
    expect(gapLabel(daily("daily_attempts"), true)).toBe("5 attempts left");
  });
  it("never rounds an unfinished goal up to 100%", () => {
    expect(percent(0, 0)).toBe("—");
    expect(percent(999, 1000)).toBe("99%");
  });
  it("uses calendar days even across clock changes", () => {
    expect(dayDifference("2026-03-08", "2026-03-09")).toBe(1);
  });
  it("excludes invalid and never-reviewed samples from recall", () => {
    const fsrs = createScheduler();
    const curve = (d: number, s: number) => fsrs.forgetting_curve(d, s);
    expect(estimateRecall([], "2026-12-10", curve)).toBeNull();
    expect(
      estimateRecall(
        [
          [7, "2026-12-03T08:00:00"],
          [0, ""],
          [4, "invalid"],
        ],
        "2026-12-10",
        curve,
      ),
    ).toEqual({ percent: 90, count: 1 });
  });
});
