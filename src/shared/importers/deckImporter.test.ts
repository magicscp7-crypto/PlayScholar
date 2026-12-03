import { describe, expect, it } from "vitest";
import { parseImportedDeck, type LinkedDocumentRef } from "./deckImporter";

describe("parseImportedDeck", () => {
  describe("Markdown Cloze parsing", () => {
    it("parses a single cloze card with provenance tag and explanation", () => {
      const md = [
        "### [P.12] In FSRS, {{c1::stability}} measures how long memory lasts before recall drops to 90%.",
        "Explanation: Higher stability means slower forgetting.",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-1", "markdown", "Memory.pdf");

      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        deckId: "deck-1",
        documentId: null,
        cardType: "cloze",
        sourceTitle: "Memory.pdf",
        pageNumber: 12,
        question:
          "In FSRS, {{c1::stability}} measures how long memory lasts before recall drops to 90%.",
        clozeAnswer: "stability",
        explanation: "Higher stability means slower forgetting.",
        speechQuestion:
          "In FSRS, ____ measures how long memory lasts before recall drops to 90%.",
        speechAnswer: "stability",
      });
    });

    it("parses multiple clozes and strips cloze hints from clozeAnswer", () => {
      const md =
        "The {{c1::mitochondria::organelle}} produces {{c2::ATP}} via oxidative phosphorylation.";

      const cards = parseImportedDeck(md, "deck-bio", "auto", "Bio.pdf");

      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        deckId: "deck-bio",
        cardType: "cloze",
        clozeAnswer: "mitochondria / ATP",
        explanation: "mitochondria / ATP",
        speechQuestion:
          "The ____ produces ____ via oxidative phosphorylation.",
        speechAnswer: "mitochondria，ATP",
      });
    });

    it("resolves linked documents from section headings and provenance hints", () => {
      const docs: LinkedDocumentRef[] = [
        { id: "doc-1", filename: "Lecture 10.pdf" },
        { id: "doc-2", filename: "HCI Guidelines.pdf" },
      ];
      const md = [
        "## Lecture 10.pdf",
        "",
        "---",
        "",
        "{{c1::Fitts's Law}} predicts movement time.",
        "",
        "---",
        "",
        "[HCI P.5] {{c1::Nielsen's heuristics}} include visibility of system status.",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-hci", "markdown", "Fallback", docs);

      expect(cards).toHaveLength(2);
      expect(cards[0].documentId).toBe("doc-1");
      expect(cards[0].sourceTitle).toBe("Lecture 10.pdf");
      expect(cards[1].documentId).toBe("doc-2");
      expect(cards[1].sourceTitle).toBe("HCI Guidelines.pdf");
      expect(cards[1].pageNumber).toBe(5);
    });
  });

  describe("Markdown MCQ parsing", () => {
    it("parses checkbox options (- [x] / - [ ]) with question and explanation", () => {
      const md = [
        "Q: [P.4] Which HTTP status code indicates Created?",
        "- [ ] 200 OK",
        "- [x] 201 Created",
        "- [ ] 204 No Content",
        "- [ ] 400 Bad Request",
        "Explanation: POST requests creating a resource return 201.",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-web", "markdown", "HTTP.pdf");

      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        deckId: "deck-web",
        cardType: "mcq",
        sourceTitle: "HTTP.pdf",
        pageNumber: 4,
        question: "Which HTTP status code indicates Created?",
        options: ["200 OK", "201 Created", "204 No Content", "400 Bad Request"],
        correctOptionIndex: 1,
        explanation: "POST requests creating a resource return 201.",
        speechQuestion: "Which HTTP status code indicates Created?",
        speechAnswer: "201 Created",
      });
    });

    it("handles escaped Markdown checkboxes and pads fewer than 4 options", () => {
      const md = [
        "Is TypeScript structurally typed?",
        String.raw`* \[X\] Yes`,
        String.raw`* \[ \] No`,
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-ts", "auto", "TS.pdf");

      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        cardType: "mcq",
        question: "Is TypeScript structurally typed?",
        options: ["Yes", "No", "-", "-"],
        correctOptionIndex: 0,
        speechAnswer: "Yes",
      });
    });

    it("defaults correctOptionIndex to 0 when no option is checked", () => {
      const md = [
        "Pick one:",
        "- [ ] Alpha",
        "- [ ] Beta",
        "- [ ] Gamma",
        "- [ ] Delta",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-1", "markdown");

      expect(cards).toHaveLength(1);
      expect(cards[0].correctOptionIndex).toBe(0);
      expect(cards[0].options).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
    });
  });

  describe("Q:/A: format parsing", () => {
    it("parses standard Q:/A: blocks into cloze cards", () => {
      const md = [
        "Q: [P.7] What is the time complexity of binary search?",
        "A: O(log n)",
        "",
        "Q: What data structure uses LIFO?",
        "A: Stack",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-algo", "auto", "Algo.pdf");

      expect(cards).toHaveLength(2);
      expect(cards[0]).toMatchObject({
        deckId: "deck-algo",
        cardType: "cloze",
        pageNumber: 7,
        question: "What is the time complexity of binary search? {{c1::O(log n)}}",
        clozeAnswer: "O(log n)",
        explanation: "O(log n)",
        speechQuestion: "What is the time complexity of binary search?",
        speechAnswer: "O(log n)",
      });
      expect(cards[1]).toMatchObject({
        cardType: "cloze",
        question: "What data structure uses LIFO? {{c1::Stack}}",
        clozeAnswer: "Stack",
      });
    });

    it("supports Chinese 问：/答： markers and multi-line answers", () => {
      const md = [
        "问：什么是幂等性？",
        "答：多次执行同一操作",
        "产生的结果与执行一次相同。",
      ].join("\n");

      const cards = parseImportedDeck(md, "deck-zh", "markdown");

      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        cardType: "cloze",
        clozeAnswer: "多次执行同一操作\n产生的结果与执行一次相同。",
        speechQuestion: "什么是幂等性？",
      });
    });
  });

  describe("empty and invalid input handling", () => {
    it("returns an empty array for empty or whitespace-only input", () => {
      expect(parseImportedDeck("", "deck-1")).toEqual([]);
      expect(parseImportedDeck("   \n\t\r\n  ", "deck-1", "markdown")).toEqual([]);
      expect(parseImportedDeck("   \n  ", "deck-1", "csv_tsv")).toEqual([]);
    });

    it("ignores plain text, incomplete Q:/A: blocks, and MCQs with fewer than 2 options", () => {
      const invalidMd = [
        "Just a plain paragraph with no card markers.",
        "---",
        "Q: Missing answer line",
        "---",
        "A: Answer before question",
        "Q: Question after answer",
        "---",
        "Only one checkbox option:",
        "- [x] Alone",
        "---",
        "## Pure Section Heading.pdf",
      ].join("\n");

      expect(parseImportedDeck(invalidMd, "deck-1", "markdown")).toEqual([]);
    });

    it("ignores MCQ blocks that have options but no question text", () => {
      const noQuestionMcq = [
        "- [x] Option A",
        "- [ ] Option B",
        "Explanation: Missing stem.",
      ].join("\n");

      expect(parseImportedDeck(noQuestionMcq, "deck-1", "markdown")).toEqual([]);
    });
  });
});
