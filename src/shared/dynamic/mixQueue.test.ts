import { describe, expect, it } from "vitest";
import { interleaveMixedQueue } from "./mixQueue";
import type { CardRecord } from "../types";

function makeCard(id: string, kpId: string): CardRecord {
  return {
    id,
    knowledgePointId: kpId,
    deckId: "d1",
    cardType: "mcq",
    pageNumber: 1,
    sourceTitle: "Doc.pdf",
    question: `Q ${id}`,
    clozeAnswer: null,
    options: ["A", "B", "C", "D"],
    correctOptionIndex: 0,
    explanation: "Exp",
    speechQuestion: "",
    speechAnswer: "",
    fsrsState: 0,
    dueAt: new Date().toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    suspended: false,
    flaggedForReview: false,
    buriedUntil: null,
    createdAt: new Date().toISOString(),
  };
}

describe("interleaveMixedQueue", () => {
  it("interleaves static and dynamic cards at configured ratio while avoiding back-to-back same KP", () => {
    const statics = [
      makeCard("s1", "kp_a"),
      makeCard("s2", "kp_b"),
      makeCard("s3", "kp_c"),
      makeCard("s4", "kp_d"),
    ];
    const dynamics = [makeCard("d1", "kp_b"), makeCard("d2", "kp_x")];

    const out = interleaveMixedQueue({
      staticCards: statics,
      dynamicCards: dynamics,
      staticPerDynamic: 2,
      staticCompletedSinceDynamic: 0,
    });

    // After s1 (kp_a), s2 (kp_b), should pick d2 (kp_x) instead of d1 (kp_b) to avoid same-KP spoiler!
    expect(out.map((c) => c.id)).toEqual(["s1", "s2", "d2", "s3", "s4", "d1"]);
  });

  it("resumes seamlessly mid-cycle and never stalls when either side is empty", () => {
    const statics = [makeCard("s1", "kp_a"), makeCard("s2", "kp_b")];
    const dynamics = [makeCard("d1", "kp_x")];

    const out = interleaveMixedQueue({
      staticCards: statics,
      dynamicCards: dynamics,
      staticPerDynamic: 2,
      staticCompletedSinceDynamic: 2,
    });
    expect(out.map((c) => c.id)).toEqual(["d1", "s1", "s2"]);

    expect(
      interleaveMixedQueue({
        staticCards: statics,
        dynamicCards: [],
        staticPerDynamic: 2,
        staticCompletedSinceDynamic: 2,
      }).map((c) => c.id),
    ).toEqual(["s1", "s2"]);
  });
});
