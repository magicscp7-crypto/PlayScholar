import { describe, expect, it } from "vitest";
import {
  exportDeckToAnkiTsv,
  exportDeckToCsv,
  exportDeckToJson,
  exportDeckToMarkdown,
} from "./deckExporter";
import type { CardRecord, DeckRecord } from "../types";

const sampleDeck: DeckRecord = {
  id: "d1",
  name: "Algorithms",
  description: "CS101",
  examDate: null,
  crunchMode: false,
  createdAt: "2026-01-01T00:00:00Z",
  cardCount: 2,
  dueCount: 2,
  masteredCount: 0,
};

const sampleCards: CardRecord[] = [
  {
    id: "c1",
    knowledgePointId: "kp1",
    deckId: "d1",
    documentId: null,
    cardType: "mcq",
    pageNumber: 12,
    sourceTitle: "Lec1.pdf",
    question: "Time complexity of merge sort?",
    clozeAnswer: null,
    options: ["O(n)", "O(n log n)", "O(n^2)", "O(1)"],
    correctOptionIndex: 1,
    explanation: "Master theorem case 2",
    speechQuestion: "",
    speechAnswer: "",
    fsrsState: 0,
    dueAt: "2026-01-01T00:00:00Z",
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    suspended: false,
    flaggedForReview: false,
    buriedUntil: null,
    createdAt: "2026-01-01T00:00:00Z",
    importance: 3,
  },
  {
    id: "c2",
    knowledgePointId: "kp2",
    deckId: "d1",
    documentId: null,
    cardType: "cloze",
    pageNumber: 5,
    sourceTitle: "Lec1.pdf",
    question: "A hash table has {{c1::O(1)}} average lookup, with \"chaining\".",
    clozeAnswer: "O(1)",
    options: null,
    correctOptionIndex: null,
    explanation: "Assuming uniform hashing",
    speechQuestion: "",
    speechAnswer: "",
    fsrsState: 0,
    dueAt: "2026-01-01T00:00:00Z",
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    suspended: false,
    flaggedForReview: false,
    buriedUntil: null,
    createdAt: "2026-01-01T00:00:00Z",
    importance: 1,
  },
];

describe("deckExporter", () => {
  it("exports Markdown with provenance and MCQ/Cloze syntax", () => {
    const md = exportDeckToMarkdown(sampleDeck, sampleCards);
    expect(md).toContain("# Algorithms");
    expect(md).toContain("[Lec1.pdf P.12] [★★★]");
    expect(md).toContain("Answer: B");
    expect(md).toContain("{{c1::O(1)}}");
  });

  it("exports Anki TSV with tabs and tags", () => {
    const tsv = exportDeckToAnkiTsv(sampleCards);
    const lines = tsv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("\t");
    expect(lines[0]).toContain("high_yield");
  });

  it("exports RFC4180-escaped CSV", () => {
    const csv = exportDeckToCsv(sampleCards);
    expect(csv.split("\n")).toHaveLength(3);
    expect(csv).toContain('""chaining""');
  });

  it("exports structured JSON", () => {
    const parsed = JSON.parse(exportDeckToJson(sampleDeck, sampleCards));
    expect(parsed.format).toBe("playscholar-deck-v1");
    expect(parsed.cards).toHaveLength(2);
  });
});
