import { describe, expect, it } from "vitest";
import type {
  CardRecord,
  CurriculumLessonRecord,
  CurriculumOverview,
  CurriculumStepRecord,
} from "../types";
import { computeLearnDocCoverage, extractCitedPageNumbers } from "./learnCoverage";

function makeCard(overrides: Partial<CardRecord> = {}): CardRecord {
  return {
    id: "card-1",
    knowledgePointId: "kp-1",
    deckId: "learn-deck-1",
    documentId: "doc-1",
    cardType: "mcq",
    pageNumber: 1,
    sourceTitle: "Lecture 9.pdf",
    question: "Sample question",
    clozeAnswer: null,
    options: ["A", "B", "C", "D"],
    correctOptionIndex: 0,
    explanation: "Explanation",
    speechQuestion: "Sample question",
    speechAnswer: "A",
    fsrsState: 0,
    dueAt: "2026-01-01T00:00:00Z",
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
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeLesson(overrides: Partial<CurriculumLessonRecord> = {}): CurriculumLessonRecord {
  return {
    id: "lesson-1",
    deckId: "learn-deck-1",
    moduleId: "mod-1",
    title: "Lesson 1",
    subtitle: "Intro",
    orderIndex: 0,
    prerequisiteLessonId: null,
    lessonKind: "standard",
    generationStatus: "ready",
    status: "available",
    estimatedMinutes: 5,
    documentId: "doc-1",
    pageStart: 1,
    pageEnd: 15,
    completedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    stepCount: 0,
    completedStepCount: 0,
    cardCount: 0,
    ...overrides,
  };
}

function makeStep(overrides: Partial<CurriculumStepRecord> = {}): CurriculumStepRecord {
  return {
    id: "step-1",
    lessonId: "lesson-1",
    deckId: "learn-deck-1",
    orderIndex: 0,
    stepType: "teach",
    cognitiveTier: "C1",
    groundingMode: "courseware_grounded",
    title: "Teach Step",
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
    cardId: null,
    knowledgePointId: null,
    documentId: null,
    pageNumber: null,
    completed: false,
    completedAt: null,
    card: null,
    ...overrides,
  };
}

describe("extractCitedPageNumbers", () => {
  it("parses single citations like [P.7] and [Lecture 9.pdf P.12]", () => {
    expect(extractCitedPageNumbers("See [P.7] and [Lecture 9.pdf P.12] or [p.3].")).toEqual([
      3, 7, 12,
    ]);
  });

  it("expands ranges like [P.9-11] and [L10 P.3–5] and respects maxPage & span cap", () => {
    expect(extractCitedPageNumbers("Covers [P.9-11] and [L10 P.3–5]")).toEqual([
      3, 4, 5, 9, 10, 11,
    ]);
    // Respects maxPage clamp
    expect(extractCitedPageNumbers("[P.9-15]", 11)).toEqual([9, 10, 11]);
    // Caps bogus huge ranges to span <= 30
    const capped = extractCitedPageNumbers("[P.2-500]");
    expect(capped[0]).toBe(2);
    expect(capped[capped.length - 1]).toBe(32);
    expect(capped.length).toBe(31);
  });
});

describe("computeLearnDocCoverage", () => {
  it("filters out steps belonging to other documents so they never leak into docId", () => {
    const lessonDoc1 = makeLesson({ id: "l-doc1", documentId: "doc-1", pageStart: 1, pageEnd: 10 });
    const lessonDoc2 = makeLesson({ id: "l-doc2", documentId: "doc-2", pageStart: 1, pageEnd: 10 });

    const overview: CurriculumOverview = {
      deckId: "learn-deck-1",
      learningMode: "curriculum",
      curriculumMetaJson: "{}",
      modules: [
        {
          id: "mod-1",
          deckId: "learn-deck-1",
          title: "M1",
          description: "",
          orderIndex: 0,
          createdAt: "2026-01-01T00:00:00Z",
          lessons: [lessonDoc1, lessonDoc2],
        },
      ],
      totalLessons: 2,
      completedLessons: 0,
      unlockedCards: 0,
      totalCurriculumCards: 0,
      retiredCards: 0,
    };

    const stepsByLessonId: Record<string, CurriculumStepRecord[]> = {
      "l-doc1": [
        makeStep({
          id: "s1",
          lessonId: "l-doc1",
          stepType: "teach",
          bodyMarkdown: "Concept explained on [P.4].",
        }),
        makeStep({
          id: "s-other-doc",
          lessonId: "l-doc1",
          documentId: "doc-2",
          pageNumber: 6,
          stepType: "teach",
          bodyMarkdown: "Belongs explicitly to doc-2 [P.6].",
        }),
      ],
      "l-doc2": [
        makeStep({
          id: "s2",
          lessonId: "l-doc2",
          stepType: "teach",
          pageNumber: 2,
          bodyMarkdown: "From doc-2 [P.2-3].",
        }),
      ],
    };

    const cov = computeLearnDocCoverage({
      docId: "doc-1",
      totalPages: 10,
      overview,
      stepsByLessonId,
    });

    expect(Array.from(cov.keys())).toEqual([4]);
    expect(cov.get(4)?.teachSteps.map((s) => s.id)).toEqual(["s1"]);
    // Pages 1..10 not blindly marked covered by lessonDoc1.pageStart..pageEnd
    expect(cov.has(1)).toBe(false);
    expect(cov.has(6)).toBe(false);
    expect(cov.has(2)).toBe(false);
  });

  it("separates teachSteps (teach/rescue_teach) from checkSteps (check_card/boss_card) and tracks lessons", () => {
    const lesson1 = makeLesson({ id: "l1", title: "Lesson 1", documentId: "doc-1" });
    const lesson2 = makeLesson({ id: "l2", title: "Lesson 2", documentId: "doc-1" });

    const overview: CurriculumOverview = {
      deckId: "learn-deck-1",
      learningMode: "curriculum",
      curriculumMetaJson: "{}",
      modules: [
        {
          id: "mod-1",
          deckId: "learn-deck-1",
          title: "M1",
          description: "",
          orderIndex: 0,
          createdAt: "2026-01-01T00:00:00Z",
          lessons: [lesson1, lesson2],
        },
      ],
      totalLessons: 2,
      completedLessons: 0,
      unlockedCards: 0,
      totalCurriculumCards: 2,
      retiredCards: 0,
    };

    const stepsByLessonId: Record<string, CurriculumStepRecord[]> = {
      l1: [
        makeStep({
          id: "teach-1",
          lessonId: "l1",
          stepType: "teach",
          pageNumber: 5,
          workedExample: "See [P.6-7] for derivation.",
        }),
        makeStep({
          id: "check-1",
          lessonId: "l1",
          stepType: "check_card",
          pageNumber: 5,
          card: makeCard({ id: "c1", pageNumber: 5, documentId: "doc-1" }),
        }),
      ],
      l2: [
        makeStep({
          id: "rescue-1",
          lessonId: "l2",
          stepType: "rescue_teach",
          keyTakeaway: "Recall [Lecture 9.pdf P.5]",
        }),
        makeStep({
          id: "boss-1",
          lessonId: "l2",
          stepType: "boss_card",
          documentId: null,
          pageNumber: null,
          card: makeCard({ id: "c2", pageNumber: 7, documentId: "doc-1" }),
        }),
      ],
    };

    const cov = computeLearnDocCoverage({
      docId: "doc-1",
      totalPages: 12,
      overview,
      stepsByLessonId,
    });

    const p5 = cov.get(5);
    expect(p5).toBeDefined();
    expect(p5?.teachSteps.map((s) => s.id)).toEqual(["teach-1", "rescue-1"]);
    expect(p5?.checkSteps.map((s) => s.id)).toEqual(["check-1"]);
    expect(p5?.lessons.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(p5?.totalCount).toBe(3);

    const p6 = cov.get(6);
    expect(p6?.teachSteps.map((s) => s.id)).toEqual(["teach-1"]);
    expect(p6?.checkSteps).toEqual([]);
    expect(p6?.totalCount).toBe(1);

    const p7 = cov.get(7);
    expect(p7?.teachSteps.map((s) => s.id)).toEqual(["teach-1"]);
    expect(p7?.checkSteps.map((s) => s.id)).toEqual(["boss-1"]);
    expect(p7?.totalCount).toBe(2);
  });
});
