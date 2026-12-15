import { describe, expect, it } from "vitest";
import type { CardRecord } from "../types";
import {
  computeCardFilterCounts,
  filterDeckCards,
  isRomanMultiTrapCard,
} from "./cardFilters";

function makeCard(overrides: Partial<CardRecord>): CardRecord {
  return {
    id: "c1",
    knowledgePointId: "kp1",
    deckId: "d1",
    cardType: "mcq",
    pageNumber: 1,
    sourceTitle: "Lecture 10.pdf",
    question: "Which statement is true?",
    clozeAnswer: null,
    options: ["A", "B", "C", "D"],
    correctOptionIndex: 0,
    explanation: "",
    speechQuestion: "",
    speechAnswer: "",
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

describe("cardFilters", () => {
  const nowMs = new Date("2026-06-01T00:00:00Z").getTime();
  const sample: CardRecord[] = [
    makeCard({
      id: "mcq_plain",
      cardType: "mcq",
      sourceTitle: "Lecture 10.pdf",
      dueAt: "2026-05-01T00:00:00Z",
    }),
    makeCard({
      id: "mcq_roman",
      cardType: "mcq",
      sourceTitle: "Humanising_HCI.pdf",
      question: "Evaluate:\nI. First statement.\nII. Second statement.\nIII. Third statement.",
      flaggedForReview: true,
      fsrsState: 2,
      stability: 12,
      dueAt: "2026-07-01T00:00:00Z",
    }),
    makeCard({
      id: "cloze_1",
      cardType: "cloze",
      sourceTitle: "Humanising_HCI.pdf",
      question: "CASA stands for {{c1::Computers as Social Actors}}.",
      clozeAnswer: "Computers as Social Actors",
      options: null,
      correctOptionIndex: null,
      dueAt: "2026-05-01T00:00:00Z",
    }),
    makeCard({
      id: "cloze_susp",
      cardType: "cloze",
      sourceTitle: "Lecture 10.pdf",
      suspended: true,
    }),
  ];

  it("detects Roman numeral multi-statement trap MCQs", () => {
    expect(isRomanMultiTrapCard(sample[1])).toBe(true);
    expect(isRomanMultiTrapCard(sample[0])).toBe(false);
    expect(isRomanMultiTrapCard(sample[2])).toBe(false);
  });

  it("combines typeFilter, statusFilter, and sourceFilter orthogonally", () => {
    expect(
      filterDeckCards(sample, { typeFilter: "roman_mcq", statusFilter: "flagged", nowMs }).map(
        (c) => c.id,
      ),
    ).toEqual(["mcq_roman"]);

    expect(
      filterDeckCards(sample, {
        typeFilter: "cloze",
        statusFilter: "due",
        sourceFilter: "Humanising_HCI.pdf",
        nowMs,
      }).map((c) => c.id),
    ).toEqual(["cloze_1"]);

    expect(
      filterDeckCards(sample, { typeFilter: "mcq", statusFilter: "mastered", nowMs }).map(
        (c) => c.id,
      ),
    ).toEqual(["mcq_roman"]);
  });

  it("computes accurate facet counts and source list", () => {
    const counts = computeCardFilterCounts(sample, nowMs);
    expect(counts.all).toBe(4);
    expect(counts.mcq).toBe(2);
    expect(counts.cloze).toBe(2);
    expect(counts.romanMcq).toBe(1);
    expect(counts.due).toBe(2);
    expect(counts.mastered).toBe(1);
    expect(counts.flagged).toBe(1);
    expect(counts.suspended).toBe(1);
    expect(counts.sources).toEqual([
      { name: "Humanising_HCI.pdf", count: 2 },
      { name: "Lecture 10.pdf", count: 2 },
    ]);
  });
});
