import { State } from "ts-fsrs";
import { describe, expect, it } from "vitest";
import { cardRecordToFsrs, type CardRecord, type DeckRecord } from "../types";
import {
  newFsrsCard,
  Rating,
  scheduleCardReview,
  sortDueCardsByExamPriority,
} from "./scheduler";

function makeCardRecord(overrides: Partial<CardRecord> = {}): CardRecord {
  const nowIso = "2026-01-10T00:00:00.000Z";
  return {
    id: "card-1",
    knowledgePointId: "kp-1",
    deckId: "deck-1",
    cardType: "mcq",
    pageNumber: 1,
    sourceTitle: "Lecture 1",
    question: "What is X?",
    clozeAnswer: null,
    options: ["A", "B", "C", "D"],
    correctOptionIndex: 0,
    explanation: "Because A.",
    speechQuestion: "What is X?",
    speechAnswer: "A",
    fsrsState: State.New,
    dueAt: nowIso,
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
    createdAt: nowIso,
    ...overrides,
  };
}

function makeDeckRecord(overrides: Partial<DeckRecord> = {}): DeckRecord {
  return {
    id: "deck-1",
    name: "Algorithms",
    description: "",
    examDate: null,
    crunchMode: false,
    cardCount: 10,
    dueCount: 5,
    masteredCount: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("cardRecordToFsrs", () => {
  it("preserves learningSteps when provided and defaults to 0 when undefined", () => {
    const withSteps = cardRecordToFsrs(
      makeCardRecord({
        learningSteps: 2,
        fsrsState: State.Learning,
        lastReview: "2026-01-09T12:00:00.000Z",
      }),
    );
    expect(withSteps.learning_steps).toBe(2);
    expect(withSteps.state).toBe(State.Learning);
    expect(withSteps.last_review).toEqual(new Date("2026-01-09T12:00:00.000Z"));

    const withoutSteps = cardRecordToFsrs(makeCardRecord());
    expect(withoutSteps.learning_steps).toBe(0);
    expect(withoutSteps.last_review).toBeUndefined();
  });
});

describe("scheduleCardReview", () => {
  it("advances learning_steps on a new card graded Good vs Again", () => {
    const now = new Date("2026-01-10T12:00:00.000Z");
    const freshCard = newFsrsCard(now);

    const goodOutcome = scheduleCardReview(freshCard, Rating.Good, now);
    const againOutcome = scheduleCardReview(freshCard, Rating.Again, now);

    expect(freshCard.learning_steps).toBe(0);
    expect(goodOutcome.card.learning_steps).toBeGreaterThan(0);
    expect(againOutcome.card.learning_steps).toBe(0);
    expect(goodOutcome.card.learning_steps).toBeGreaterThan(
      againOutcome.card.learning_steps,
    );
  });
});

describe("sortDueCardsByExamPriority", () => {
  it("prioritizes higher-importance and more overdue cards", () => {
    const nowMs = new Date("2026-01-20T00:00:00.000Z").getTime();
    const deck = makeDeckRecord();

    const lowPriority = makeCardRecord({
      id: "low",
      sourceTitle: "Lecture 1",
      pageNumber: 1,
      importance: 1,
      fsrsState: State.Review,
      reps: 3,
      lapses: 0,
      difficulty: 2,
      scheduledDays: 10,
      dueAt: new Date(nowMs).toISOString(),
    });

    const highPriority = makeCardRecord({
      id: "high",
      sourceTitle: "Lecture 2",
      pageNumber: 5,
      importance: 3,
      fsrsState: State.Review,
      reps: 2,
      lapses: 1,
      difficulty: 8,
      scheduledDays: 2,
      dueAt: new Date(nowMs - 5 * 86_400_000).toISOString(),
    });

    const sorted = sortDueCardsByExamPriority([lowPriority, highPriority], [deck], nowMs);
    expect(sorted.map((c) => c.id)).toEqual(["high", "low"]);
  });

  it("interleaves cards so consecutive cards avoid the same (sourceTitle, pageNumber) when another card is close in score", () => {
    const nowMs = new Date("2026-01-20T00:00:00.000Z").getTime();
    const deck = makeDeckRecord();

    // Base scores: same F (reps=0 -> 0.55), E (0.2), W (0).
    // Only C differs slightly: importance=2 -> +0.13, importance=1 -> +0.05 (gap 0.08 < 0.35 same-page penalty).
    const samePageA = makeCardRecord({
      id: "lec1-p1-a",
      sourceTitle: "Lecture 1",
      pageNumber: 1,
      importance: 2,
      dueAt: new Date(nowMs - 3_000).toISOString(),
    });

    const samePageB = makeCardRecord({
      id: "lec1-p1-b",
      sourceTitle: "Lecture 1",
      pageNumber: 1,
      importance: 2,
      dueAt: new Date(nowMs - 2_000).toISOString(),
    });

    const otherPage = makeCardRecord({
      id: "lec2-p4",
      sourceTitle: "Lecture 2",
      pageNumber: 4,
      importance: 1,
      dueAt: new Date(nowMs - 1_000).toISOString(),
    });

    const sorted = sortDueCardsByExamPriority(
      [samePageA, samePageB, otherPage],
      [deck],
      nowMs,
    );

    expect(sorted.map((c) => c.id)).toEqual(["lec1-p1-a", "lec2-p4", "lec1-p1-b"]);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const sameOrigin =
        prev.sourceTitle === curr.sourceTitle && prev.pageNumber === curr.pageNumber;
      expect(sameOrigin).toBe(false);
    }
  });
});
