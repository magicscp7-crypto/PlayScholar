import { describe, expect, it } from "vitest";
import type {
  AtomicLearnBundle,
  CardRecord,
  CurriculumStepRecord,
} from "../types";
import { buildSmartOverlayQueue } from "./overlayCurriculumQueue";

function makeCard(id: string): CardRecord {
  return {
    id,
    knowledgePointId: `kp-${id}`,
    deckId: "deck-1",
    cardType: "cloze",
    pageNumber: 1,
    sourceTitle: "Deck.pdf",
    question: `Question ${id} {{c1::ans}}`,
    clozeAnswer: "ans",
    options: null,
    correctOptionIndex: null,
    explanation: "exp",
    speechQuestion: `Question ${id}`,
    speechAnswer: "ans",
    fsrsState: 2,
    dueAt: "2026-01-01T00:00:00Z",
    stability: 5,
    difficulty: 5,
    elapsedDays: 1,
    scheduledDays: 2,
    reps: 1,
    lapses: 0,
    lastReview: null,
    suspended: false,
    flaggedForReview: false,
    buriedUntil: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function makeStep(
  id: string,
  lessonId: string,
  orderIndex: number,
  stepType: CurriculumStepRecord["stepType"],
): CurriculumStepRecord {
  return {
    id,
    lessonId,
    deckId: "deck-1",
    orderIndex,
    stepType,
    cognitiveTier: stepType === "boss_card" ? "C4" : stepType === "check_card" ? "C2" : "C1",
    groundingMode: "courseware_grounded",
    title: `Step ${id}`,
    hook: "",
    analogy: "",
    microPrompt: "",
    microOptions: null,
    microAnswerIdx: null,
    microBridge: "",
    bodyMarkdown: "",
    workedExample: "",
    keyTakeaway: "",
    speechScript: "",
    cardId: stepType === "teach" ? null : `card-${id}`,
    knowledgePointId: null,
    documentId: null,
    pageNumber: 1,
    completed: false,
    completedAt: null,
    card: stepType === "teach" ? null : makeCard(`card-${id}`),
  };
}

function makeBundle(
  lessonId: string,
  steps: CurriculumStepRecord[],
  opts?: {
    lessonTitle?: string;
    moduleTitle?: string;
    lessonKind?: AtomicLearnBundle["lessonKind"];
    lessonStepTotal?: number;
    lessonStepCompleted?: number;
  },
): AtomicLearnBundle {
  return {
    deckId: "deck-1",
    moduleId: "mod-1",
    moduleTitle: opts?.moduleTitle ?? "Module 1",
    lessonId,
    lessonTitle: opts?.lessonTitle ?? `Lesson ${lessonId}`,
    lessonKind: opts?.lessonKind ?? "standard",
    lessonStepTotal: opts?.lessonStepTotal ?? steps.length,
    lessonStepCompleted: opts?.lessonStepCompleted ?? 0,
    steps,
  };
}

describe("buildSmartOverlayQueue", () => {
  it("flattens all bundles in learn mode with accurate bundleMeta", () => {
    const b1 = makeBundle(
      "l1",
      [
        makeStep("s1", "l1", 0, "teach"),
        makeStep("s2", "l1", 1, "check_card"),
      ],
      { lessonStepTotal: 3, lessonStepCompleted: 0 },
    );
    const b2 = makeBundle(
      "l1",
      [makeStep("s3", "l1", 2, "boss_card")],
      { lessonStepTotal: 3, lessonStepCompleted: 2, lessonKind: "module_synthesis" },
    );

    const res = buildSmartOverlayQueue({
      dueCards: [makeCard("due-1"), makeCard("due-2")],
      bundles: [b1, b2],
      mode: "learn",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 1,
    });

    expect(res.backlogPaused).toBe(false);
    expect(res.dueCount).toBe(2);
    expect(res.items.map((item) => (item.kind === "curriculum_step" ? item.step.id : item.card.id))).toEqual([
      "s1",
      "s2",
      "s3",
    ]);

    const first = res.items[0];
    const second = res.items[1];
    const third = res.items[2];
    expect(first.kind).toBe("curriculum_step");
    expect(second.kind).toBe("curriculum_step");
    expect(third.kind).toBe("curriculum_step");

    if (
      first.kind === "curriculum_step" &&
      second.kind === "curriculum_step" &&
      third.kind === "curriculum_step"
    ) {
      expect(first.bundleMeta).toMatchObject({
        lessonId: "l1",
        moduleTitle: "Module 1",
        bundleStepIndex: 0,
        bundleStepTotal: 2,
        isLastStepInLesson: false,
      });
      expect(second.bundleMeta).toMatchObject({
        bundleStepIndex: 1,
        bundleStepTotal: 2,
        isLastStepInLesson: false,
      });
      expect(third.bundleMeta).toMatchObject({
        lessonKind: "module_synthesis",
        bundleStepIndex: 0,
        bundleStepTotal: 1,
        isLastStepInLesson: true,
      });
    }
  });

  it("returns only review_card items in static and dynamic modes", () => {
    const dueCards = [makeCard("c1"), makeCard("c2")];
    const bundles = [makeBundle("l1", [makeStep("s1", "l1", 0, "teach")])];

    for (const mode of ["static", "dynamic"] as const) {
      const res = buildSmartOverlayQueue({
        dueCards,
        bundles,
        mode,
        includeLearnInMixed: true,
        reviewPerBundle: 1,
        backlogThreshold: 10,
      });
      expect(res.backlogPaused).toBe(false);
      expect(res.dueCount).toBe(2);
      expect(res.items).toHaveLength(2);
      expect(res.items.every((i) => i.kind === "review_card")).toBe(true);
    }
  });

  it("interleaves review cards and complete atomic bundles in mixed mode without splitting bundles", () => {
    const dueCards = [makeCard("r1"), makeCard("r2"), makeCard("r3"), makeCard("r4"), makeCard("r5")];
    const b1 = makeBundle("l1", [
      makeStep("b1-teach", "l1", 0, "teach"),
      makeStep("b1-check1", "l1", 1, "check_card"),
      makeStep("b1-check2", "l1", 2, "check_card"),
    ]);
    const b2 = makeBundle("l2", [
      makeStep("b2-teach", "l2", 0, "teach"),
      makeStep("b2-boss", "l2", 1, "boss_card"),
    ]);

    const res = buildSmartOverlayQueue({
      dueCards,
      bundles: [b1, b2],
      mode: "mixed",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 10,
    });

    expect(res.backlogPaused).toBe(false);
    expect(res.dueCount).toBe(5);

    const sequence = res.items.map((item) =>
      item.kind === "review_card" ? `R:${item.card.id}` : `S:${item.step.id}`,
    );

    expect(sequence).toEqual([
      "R:r1",
      "R:r2",
      "S:b1-teach",
      "S:b1-check1",
      "S:b1-check2",
      "R:r3",
      "R:r4",
      "S:b2-teach",
      "S:b2-boss",
      "R:r5",
    ]);

    // Verify teach + check steps share the same bundleId and remain contiguous
    const b1Items = res.items.filter(
      (item): item is Extract<typeof item, { kind: "curriculum_step" }> =>
        item.kind === "curriculum_step" && item.bundleMeta.lessonId === "l1",
    );
    expect(new Set(b1Items.map((i) => i.bundleMeta.bundleId)).size).toBe(1);
    expect(b1Items.map((i) => i.bundleMeta.bundleStepIndex)).toEqual([0, 1, 2]);
  });

  it("enforces backlogThreshold circuit breaker in mixed mode", () => {
    const dueCards = [makeCard("r1"), makeCard("r2"), makeCard("r3")];
    const bundles = [makeBundle("l1", [makeStep("s1", "l1", 0, "teach")])];

    const paused = buildSmartOverlayQueue({
      dueCards,
      bundles,
      mode: "mixed",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 2,
    });
    expect(paused.backlogPaused).toBe(true);
    expect(paused.dueCount).toBe(3);
    expect(paused.items.every((i) => i.kind === "review_card")).toBe(true);
    expect(paused.items).toHaveLength(3);

    // Exactly at threshold (<=) should NOT trip circuit breaker
    const atThreshold = buildSmartOverlayQueue({
      dueCards,
      bundles,
      mode: "mixed",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 3,
    });
    expect(atThreshold.backlogPaused).toBe(false);
    expect(atThreshold.items.some((i) => i.kind === "curriculum_step")).toBe(true);

    // Threshold <= 0 disables circuit breaker
    const disabled = buildSmartOverlayQueue({
      dueCards,
      bundles,
      mode: "mixed",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 0,
    });
    expect(disabled.backlogPaused).toBe(false);
    expect(disabled.items.some((i) => i.kind === "curriculum_step")).toBe(true);
  });

  it("skips curriculum bundles in mixed mode when includeLearnInMixed is false", () => {
    const res = buildSmartOverlayQueue({
      dueCards: [makeCard("r1")],
      bundles: [makeBundle("l1", [makeStep("s1", "l1", 0, "teach")])],
      mode: "mixed",
      includeLearnInMixed: false,
      reviewPerBundle: 1,
      backlogThreshold: 10,
    });

    expect(res.backlogPaused).toBe(false);
    expect(res.items).toEqual([{ kind: "review_card", card: expect.objectContaining({ id: "r1" }) }]);
  });

  it("advances lessonStepNumber and lessonStepTotal continuously across multiple bundles of the same lesson", () => {
    const b1 = makeBundle(
      "lesson-5",
      [
        makeStep("s1", "lesson-5", 0, "teach"),
        makeStep("s2", "lesson-5", 1, "check_card"),
      ],
      { lessonStepTotal: 5, lessonStepCompleted: 0 },
    );
    const b2 = makeBundle(
      "lesson-5",
      [
        makeStep("s3", "lesson-5", 2, "teach"),
        makeStep("s4", "lesson-5", 3, "check_card"),
        makeStep("s5", "lesson-5", 4, "boss_card"),
      ],
      { lessonStepTotal: 5, lessonStepCompleted: 0 },
    );

    const res = buildSmartOverlayQueue({
      dueCards: [],
      bundles: [b1, b2],
      mode: "learn",
      includeLearnInMixed: true,
      reviewPerBundle: 2,
      backlogThreshold: 10,
    });

    const stepItems = res.items.filter(
      (item): item is Extract<typeof item, { kind: "curriculum_step" }> =>
        item.kind === "curriculum_step",
    );
    expect(
      stepItems.map((i) => `${i.bundleMeta.lessonStepNumber}/${i.bundleMeta.lessonStepTotal}`),
    ).toEqual(["1/5", "2/5", "3/5", "4/5", "5/5"]);
    expect(stepItems.map((i) => i.bundleMeta.isLastStepInLesson)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});
