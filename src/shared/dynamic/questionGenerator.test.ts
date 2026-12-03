import { describe, expect, it } from "vitest";
import {
  computeBigramJaccard,
  isStemTooSimilar,
  sanitizeGeneratedBatch,
  type GenerationTarget,
} from "./questionGenerator";
import type { KnowledgeUnitRecord } from "../ipc/dynamic";

function makeUnit(recentStem?: string): KnowledgeUnitRecord {
  return {
    kpId: "kp_tcp",
    deckId: "deck_1",
    source: "kp",
    documentId: null,
    pageNumber: 4,
    sourceTitle: "CN.pdf",
    category: "concept",
    title: "TCP Slow Start",
    summary: "cwnd doubles every RTT until ssthresh.",
    sourceExcerpt: "slow start exponential growth",
    importance: 2,
    priorityTier: "A",
    priorityReason: "",
    fsrsState: 0,
    dueAt: new Date().toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 1,
    lapses: 0,
    lastReview: null,
    masteryLevel: "developing",
    masteryScore: 40,
    dimensionStatsJson: "{}",
    recentScenariosJson: recentStem
      ? JSON.stringify([
          {
            scenarioTag: "跨洋链路",
            stemSummary: recentStem,
            probeAngle: "scenario_mcq",
            correct: true,
            at: new Date().toISOString(),
          },
        ])
      : "[]",
    weakAnglesJson: "[]",
    misconceptionsJson: "[]",
    suspended: false,
  };
}

describe("questionGenerator", () => {
  it("detects near-duplicate stems using bigram Jaccard similarity", () => {
    const oldStem = "在跨洋高延迟链路的慢启动阶段，若初始拥塞窗口为1 MSS，经过3个RTT后cwnd变为多少？";
    const almostSame = "在跨洋高延迟链路的慢启动阶段，若初始拥塞窗口为1 MSS，经过3个RTT后cwnd是多少？";
    const brandNew = "某电商平台大促突发流量触发了三次重复ACK，此时协议栈应执行哪种窗口调整策略？";

    expect(computeBigramJaccard(oldStem, almostSame)).toBeGreaterThan(0.7);
    expect(computeBigramJaccard(oldStem, brandNew)).toBeLessThan(0.25);

    const recent = [
      {
        scenarioTag: "跨洋链路",
        stemSummary: oldStem,
        probeAngle: "scenario_mcq" as const,
        correct: true,
        at: new Date().toISOString(),
      },
    ];
    expect(isStemTooSimilar(almostSame, recent, 0.65)).toBe(true);
    expect(isStemTooSimilar(brandNew, recent, 0.65)).toBe(false);
  });

  it("rejects duplicate stems and sanitizes valid cloze & MCQ outputs", () => {
    const oldStem = "在跨洋高延迟链路的慢启动阶段，若初始拥塞窗口为1 MSS，经过3个RTT后cwnd变为多少？";
    const unit = makeUnit(oldStem);
    const targetMap = new Map<string, GenerationTarget>([
      ["kp_tcp", { unit, probeAngle: "scenario_mcq" }],
    ]);

    const dupResult = sanitizeGeneratedBatch(
      [
        {
          kpId: "kp_tcp",
          probeAngle: "scenario_mcq",
          scenarioTag: "跨洋链路",
          question: "在跨洋高延迟链路的慢启动阶段，若初始拥塞窗口为1 MSS，经过3个RTT后cwnd是多少？",
          clozeAnswer: null,
          options: ["2", "4", "8", "16"],
          correctOptionIndex: 2,
          explanation: "指数增长",
          trapAnalysis: "别和线性混淆",
          speechQuestion: "",
          speechAnswer: "",
        },
      ],
      targetMap,
    );
    expect(dupResult.accepted).toHaveLength(0);
    expect(dupResult.rejectedKpIds).toEqual(["kp_tcp"]);

    const freshTargetMap = new Map<string, GenerationTarget>([
      ["kp_tcp", { unit, probeAngle: "variant_cloze" }],
    ]);
    const clozeResult = sanitizeGeneratedBatch(
      [
        {
          kpId: "kp_tcp",
          probeAngle: "variant_cloze",
          scenarioTag: "微服务突发流量",
          question: "当拥塞窗口未达门限时，每经过一个 RTT 窗口按指数翻倍增长（公式 $cwnd = 2^n）。",
          clozeAnswer: "指数翻倍",
          options: null,
          correctOptionIndex: null,
          explanation: "慢启动呈指数增长",
          trapAnalysis: "过门限后才转线性",
          speechQuestion: "",
          speechAnswer: "",
        },
      ],
      freshTargetMap,
    );
    expect(clozeResult.accepted).toHaveLength(1);
    expect(clozeResult.accepted[0].cardType).toBe("cloze");
    expect(clozeResult.accepted[0].question).toContain("{{c1::指数翻倍}}");
    // Unbalanced inline LaTeX `$cwnd = 2^n` should be auto-balanced
    expect(clozeResult.accepted[0].question.endsWith("$")).toBe(true);
  });
});
