import { describe, expect, it } from "vitest";
import {
  chooseNextProbeAngle,
  evaluateDynamicAttempt,
  selectNextKnowledgeUnits,
} from "./masteryEngine";
import type { KnowledgeUnitRecord } from "../ipc/dynamic";

function makeUnit(overrides: Partial<KnowledgeUnitRecord> = {}): KnowledgeUnitRecord {
  return {
    kpId: "kp_1",
    deckId: "deck_1",
    source: "kp",
    documentId: "doc_1",
    pageNumber: 5,
    sourceTitle: "Networks.pdf",
    category: "concept",
    title: "TCP Congestion Control",
    summary: "Slow start doubles cwnd; timeout halves ssthresh and resets cwnd to 1 MSS.",
    sourceExcerpt: "cwnd doubles every RTT until ssthresh",
    importance: 2,
    priorityTier: "A",
    priorityReason: "",
    fsrsState: 0,
    dueAt: new Date("2026-12-01T00:00:00Z").toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    masteryLevel: "unseen",
    masteryScore: 0,
    dimensionStatsJson: "{}",
    recentScenariosJson: "[]",
    weakAnglesJson: "[]",
    misconceptionsJson: "[]",
    suspended: false,
    ...overrides,
  };
}

describe("masteryEngine", () => {
  it("caps interval on single-angle pass to prevent false mastery and promotes after multi-angle passes", () => {
    const t0 = new Date("2026-12-02T00:00:00Z");
    const u0 = makeUnit();

    // Pass 1: scenario_mcq -> developing, interval capped <= 1 day
    const r1 = evaluateDynamicAttempt({
      unit: u0,
      probeAngle: "scenario_mcq",
      scenarioTag: "卫星高延迟链路",
      stemSummary: "卫星链路丢包后的 cwnd 变化",
      isCorrect: true,
      confidence: "confident",
      elapsedMs: 3000,
      now: t0,
    });
    expect(r1.masteryLevel).toBe("developing");
    expect(r1.scheduledDays).toBeLessThanOrEqual(1);
    expect(r1.weakAngles).toHaveLength(0);

    // Next probe angle should automatically rotate to an untested angle (contrast_trap)
    const u1 = makeUnit({
      ...u0,
      fsrsState: r1.fsrsState,
      dueAt: r1.dueAt,
      stability: r1.stability,
      difficulty: r1.difficulty,
      reps: r1.reps,
      lapses: r1.lapses,
      lastReview: r1.lastReview,
      masteryLevel: r1.masteryLevel,
      masteryScore: r1.masteryScore,
      dimensionStatsJson: JSON.stringify(r1.dimensionStats),
      recentScenariosJson: JSON.stringify(r1.recentScenarios),
      weakAnglesJson: JSON.stringify(r1.weakAngles),
    });
    expect(chooseNextProbeAngle(u1, ["scenario_mcq", "contrast_trap", "variant_cloze"])).toBe(
      "contrast_trap",
    );

    // Pass 2: contrast_trap 1 day later -> verified
    const t1 = new Date("2026-12-03T00:00:00Z");
    const r2 = evaluateDynamicAttempt({
      unit: u1,
      probeAngle: "contrast_trap",
      scenarioTag: "三重复ACK与超时辨析",
      stemSummary: "以下关于快重传与超时的说法哪项错误",
      isCorrect: true,
      confidence: "confident",
      elapsedMs: 3200,
      now: t1,
    });
    expect(r2.masteryLevel).toBe("verified");
    expect(r2.scheduledDays).toBeLessThanOrEqual(5);

    // Pass 3: variant_cloze 4 days later -> mastered (all 3 angles passed + stability >= 4 + >=2 scenarios)
    const u2 = makeUnit({
      ...u1,
      fsrsState: r2.fsrsState,
      dueAt: r2.dueAt,
      stability: Math.max(r2.stability, 5),
      difficulty: r2.difficulty,
      reps: r2.reps,
      lapses: r2.lapses,
      lastReview: r2.lastReview,
      masteryLevel: r2.masteryLevel,
      masteryScore: r2.masteryScore,
      dimensionStatsJson: JSON.stringify(r2.dimensionStats),
      recentScenariosJson: JSON.stringify(r2.recentScenarios),
      weakAnglesJson: JSON.stringify(r2.weakAngles),
    });
    const t2 = new Date("2026-12-07T00:00:00Z");
    const r3 = evaluateDynamicAttempt({
      unit: u2,
      probeAngle: "variant_cloze",
      scenarioTag: "数据中心拥塞窗口恢复",
      stemSummary: "发生超时后 ssthresh 设为 {{c1::cwnd/2}}",
      isCorrect: true,
      confidence: "confident",
      elapsedMs: 2800,
      now: t2,
    });
    expect(r3.masteryLevel).toBe("mastered");
    expect(r3.intervalCappedByGate).toBe(false);
    expect(r3.masteryScore).toBeGreaterThanOrEqual(75);
  });

  it("marks lucky guess or wrong answer as fragile and targets that weak angle next", () => {
    const t0 = new Date("2026-12-02T00:00:00Z");
    const u0 = makeUnit();

    const rGuess = evaluateDynamicAttempt({
      unit: u0,
      probeAngle: "contrast_trap",
      scenarioTag: "边界条件辨析",
      stemSummary: "哪项陈述错误？",
      isCorrect: true,
      confidence: "guess",
      elapsedMs: 5000,
      now: t0,
    });
    expect(rGuess.masteryLevel).toBe("fragile");
    expect(rGuess.weakAngles).toContain("contrast_trap");

    const uWeak = makeUnit({
      ...u0,
      masteryLevel: rGuess.masteryLevel,
      dimensionStatsJson: JSON.stringify(rGuess.dimensionStats),
      weakAnglesJson: JSON.stringify(rGuess.weakAngles),
    });
    expect(chooseNextProbeAngle(uWeak, ["scenario_mcq", "contrast_trap", "variant_cloze"])).toBe(
      "contrast_trap",
    );
  });

  it("prioritizes fragile due units over mastered units and respects excludeKeys", () => {
    const nowMs = new Date("2026-12-02T12:00:00Z").getTime();
    const fragile = makeUnit({ kpId: "kp_fragile", masteryLevel: "fragile", reps: 2, lapses: 1 });
    const mastered = makeUnit({
      kpId: "kp_mastered",
      masteryLevel: "mastered",
      reps: 5,
      stability: 30,
      dueAt: new Date("2026-12-20T00:00:00Z").toISOString(),
    });
    const developing = makeUnit({ kpId: "kp_dev", masteryLevel: "developing", reps: 1 });

    const picked = selectNextKnowledgeUnits({
      units: [mastered, developing, fragile],
      decks: [],
      excludeKeys: new Set(["deck_1::kp_dev"]),
      count: 2,
      nowMs,
    });

    expect(picked.map((u) => u.kpId)).toEqual(["kp_fragile", "kp_mastered"]);
  });
});
