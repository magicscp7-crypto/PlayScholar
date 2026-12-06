import { describe, expect, it } from "vitest";
import { exportCurriculumToMarkdown } from "../exporters/deckExporter";
import type {
  CurriculumOverview,
  CurriculumStepRecord,
  DeckRecord,
} from "../types";
import {
  hasCurriculumMarkup,
  parseImportedCurriculum,
  type LinkedDocumentRef,
} from "./deckImporter";

describe("hasCurriculumMarkup", () => {
  it("detects explicit [Teach], 【微课】, [Check], [Boss], and escaped tags", () => {
    expect(hasCurriculumMarkup("[Teach]\nHook: Why?")).toBe(true);
    expect(hasCurriculumMarkup("【微课】二分的直觉")).toBe(true);
    expect(hasCurriculumMarkup("[Check] [C2] Question?\n- [x] A\n- [ ] B")).toBe(true);
    expect(hasCurriculumMarkup("[Boss] [C4] Hard question {{c1::ans}}")).toBe(true);
    expect(hasCurriculumMarkup(String.raw`\[Teach\] Escaped`)).toBe(true);
  });

  it("detects # Module + ## Lesson headings alongside cards", () => {
    const md = [
      "# Module 1: Trees",
      "## Lesson 1: BST",
      "Q: Search time in balanced BST?",
      "A: O(log n)",
    ].join("\n");
    expect(hasCurriculumMarkup(md)).toBe(true);
  });

  it("returns false for standard flashcard markdown without curriculum markup", () => {
    const plainDeck = [
      "## Lecture 10.pdf",
      "---",
      "{{c1::Fitts's Law}} predicts movement time.",
    ].join("\n");
    expect(hasCurriculumMarkup(plainDeck)).toBe(false);

    const h1Deck = [
      "# Algorithms",
      "Q: [Lec1.pdf P.1] Time complexity?",
      "A: O(n)",
    ].join("\n");
    expect(hasCurriculumMarkup(h1Deck)).toBe(false);

    const outlineOnly = ["# Module 1", "## Lesson 1", "Just prose without cards."].join("\n");
    expect(hasCurriculumMarkup(outlineOnly)).toBe(false);
  });
});

describe("parseImportedCurriculum", () => {
  it("parses modules, standard and synthesis lessons, and subtitles", () => {
    const md = [
      "# Module 1: Searching",
      "## Binary Search",
      "> Divide and conquer on sorted arrays",
      "",
      "[Check] [P.4] Binary search requires {{c1::sorted}} input.",
      "",
      "## [串联] Searching Trade-offs",
      "<!-- subtitle: Comparing linear, binary, and hash lookup -->",
      "[Boss] Which structure gives O(1) expected lookup?",
      "A. Array",
      "B. Hash Table",
      "C. Linked List",
      "D. Stack",
      "Answer: B",
    ].join("\n");

    const tree = parseImportedCurriculum(md, "deck-1", "Algo.pdf");
    expect(tree.modules).toHaveLength(1);
    expect(tree.modules[0].title).toBe("Module 1: Searching");
    expect(tree.modules[0].lessons).toHaveLength(2);

    const [l1, l2] = tree.modules[0].lessons;
    expect(l1.title).toBe("Binary Search");
    expect(l1.subtitle).toBe("Divide and conquer on sorted arrays");
    expect(l1.lessonKind).toBe("standard");

    expect(l2.title).toBe("Searching Trade-offs");
    expect(l2.subtitle).toBe("Comparing linear, binary, and hash lookup");
    expect(l2.lessonKind).toBe("module_synthesis");
    expect(l2.steps[0].stepType).toBe("boss_card");
    expect(l2.steps[0].cognitiveTier).toBe("C4");
  });

  it("recognizes [Synthesis] and Module Synthesis prefixes", () => {
    const md = [
      "# Mod",
      "## [Synthesis] Recap A",
      "Q: Q1?",
      "A: A1",
      "## Module Synthesis: Recap B",
      "Q: Q2?",
      "A: A2",
    ].join("\n");

    const tree = parseImportedCurriculum(md, "d1");
    expect(tree.modules[0].lessons[0].lessonKind).toBe("module_synthesis");
    expect(tree.modules[0].lessons[0].title).toBe("Recap A");
    expect(tree.modules[0].lessons[1].lessonKind).toBe("module_synthesis");
    expect(tree.modules[0].lessons[1].title).toBe("Recap B");
  });

  it("parses [Teach] and 【微课】 blocks with Chinese/English keys, unlabeled paragraphs, and auto-speech", () => {
    const docs: LinkedDocumentRef[] = [{ id: "doc-lec3", filename: "Lecture 3.pdf" }];
    const md = [
      "# Module 1",
      "## Lesson 1",
      "[Teach] [C2] [L3 P.11]",
      "Title: Recursion Base Case",
      "Hook: Infinite loops crash the call stack.",
      "Analogy: Russian nesting dolls eventually reach the smallest doll.",
      "Prompt: What stops recursion from running forever?",
      "Options: [ ] Stack overflow | [x] Base case",
      "Bridge: Every recursive function needs a terminating base case.",
      "Body:",
      "A base case returns directly without a recursive call.",
      "",
      "Unlabeled follow-up paragraph.",
      "Example: factorial(0) === 1",
      "Takeaway: Always define base case before recursive step.",
      "",
      "---",
      "",
      "【微课】 [P.15]",
      "痛点: 容易混淆栈与队列的顺序",
      "类比: 叠盘子 vs 排队买奶茶",
      "微猜想: 先放进去的盘子什么时候拿出来？",
      "选项:",
      "- [ ] 最先拿出来",
      "- [x] 最后拿出来",
      "过渡: 栈是后进先出 (LIFO)。",
      "",
      "未标注标签的正文段落会自动放入 bodyMarkdown。",
      "要点: 栈遵循 LIFO，队列遵循 FIFO。",
    ].join("\n");

    const tree = parseImportedCurriculum(md, "d1", "Fallback.pdf", docs);
    const steps = tree.modules[0].lessons[0].steps;
    expect(steps).toHaveLength(2);

    expect(steps[0]).toMatchObject({
      stepType: "teach",
      cognitiveTier: "C2",
      documentId: "doc-lec3",
      pageNumber: 11,
      title: "Recursion Base Case",
      hook: "Infinite loops crash the call stack.",
      analogy: "Russian nesting dolls eventually reach the smallest doll.",
      microPrompt: "What stops recursion from running forever?",
      microOptions: ["Stack overflow", "Base case"],
      microAnswerIdx: 1,
      microBridge: "Every recursive function needs a terminating base case.",
      workedExample: "factorial(0) === 1",
      keyTakeaway: "Always define base case before recursive step.",
    });
    expect(steps[0].bodyMarkdown).toContain("A base case returns directly");
    expect(steps[0].bodyMarkdown).toContain("Unlabeled follow-up paragraph.");
    expect(steps[0].speechScript).toContain("Infinite loops crash the call stack.");
    expect(steps[0].speechScript).toContain("Always define base case before recursive step.");

    expect(steps[1]).toMatchObject({
      stepType: "teach",
      pageNumber: 15,
      hook: "容易混淆栈与队列的顺序",
      analogy: "叠盘子 vs 排队买奶茶",
      microPrompt: "先放进去的盘子什么时候拿出来？",
      microOptions: ["最先拿出来", "最后拿出来"],
      microAnswerIdx: 1,
      microBridge: "栈是后进先出 (LIFO)。",
      bodyMarkdown: "未标注标签的正文段落会自动放入 bodyMarkdown。",
      keyTakeaway: "栈遵循 LIFO，队列遵循 FIFO。",
    });
    expect(steps[1].speechScript).toContain("容易混淆栈与队列的顺序");
  });

  it("parses [Check], [Boss], and plain cards with tiers, stripped tags, and curriculumLocked", () => {
    const md = [
      "# Module",
      "## Lesson",
      "[Check] [P.2] What does LIFO stand for?",
      "- [x] Last In First Out",
      "- [ ] Last In Fast Out",
      "Explanation: Stack order.",
      "",
      "---",
      "",
      "[Boss] [C5] [P.9] Evaluate why quicksort degrades to {{c1::O(n^2)}} on already-sorted input with naive pivot.",
      "Explanation: Unbalanced partitions.",
      "",
      "---",
      "",
      "Q: What is the default tier for a plain Q/A card?",
      "A: C2",
    ].join("\n");

    const tree = parseImportedCurriculum(md, "deck-x", "CS.pdf");
    const steps = tree.modules[0].lessons[0].steps;
    expect(steps).toHaveLength(3);

    expect(steps[0]).toMatchObject({
      stepType: "check_card",
      cognitiveTier: "C2",
      pageNumber: 2,
    });
    expect(steps[0].card).toMatchObject({
      deckId: "deck-x",
      cardType: "mcq",
      question: "What does LIFO stand for?",
      options: ["Last In First Out", "Last In Fast Out", "-", "-"],
      correctOptionIndex: 0,
      explanation: "Stack order.",
      cognitiveTier: "C2",
      curriculumLocked: true,
    });

    expect(steps[1]).toMatchObject({
      stepType: "boss_card",
      cognitiveTier: "C5",
      pageNumber: 9,
    });
    expect(steps[1].card).toMatchObject({
      cardType: "cloze",
      question:
        "Evaluate why quicksort degrades to {{c1::O(n^2)}} on already-sorted input with naive pivot.",
      clozeAnswer: "O(n^2)",
      explanation: "Unbalanced partitions.",
      cognitiveTier: "C5",
      curriculumLocked: true,
    });

    expect(steps[2]).toMatchObject({
      stepType: "check_card",
      cognitiveTier: "C2",
    });
    expect(steps[2].card).toMatchObject({
      cardType: "cloze",
      clozeAnswer: "C2",
      cognitiveTier: "C2",
      curriculumLocked: true,
    });
  });

  it("round-trips cleanly with exportCurriculumToMarkdown", () => {
    const deck: DeckRecord = {
      id: "deck-rt",
      name: "Algorithms",
      description: "Core",
      examDate: null,
      crunchMode: false,
      cardCount: 2,
      dueCount: 2,
      masteredCount: 0,
      createdAt: "2026-01-01T00:00:00Z",
      learningMode: "curriculum",
    };

    const overview: CurriculumOverview = {
      deckId: "deck-rt",
      learningMode: "curriculum",
      curriculumMetaJson: "{}",
      totalLessons: 2,
      completedLessons: 0,
      unlockedCards: 0,
      totalCurriculumCards: 2,
      retiredCards: 0,
      modules: [
        {
          id: "m1",
          deckId: "deck-rt",
          title: "Divide and Conquer",
          description: "Recursive problem solving",
          orderIndex: 0,
          createdAt: "2026-01-01T00:00:00Z",
          lessons: [
            {
              id: "l1",
              deckId: "deck-rt",
              moduleId: "m1",
              title: "Merge Sort",
              subtitle: "Guaranteed O(n log n)",
              orderIndex: 0,
              prerequisiteLessonId: null,
              lessonKind: "standard",
              generationStatus: "ready",
              status: "available",
              estimatedMinutes: 5,
              documentId: null,
              pageStart: 12,
              pageEnd: 14,
              completedAt: null,
              createdAt: "2026-01-01T00:00:00Z",
              stepCount: 2,
              completedStepCount: 0,
              cardCount: 1,
            },
            {
              id: "l2",
              deckId: "deck-rt",
              moduleId: "m1",
              title: "Sorting Comparison",
              subtitle: "Synthesis across algorithms",
              orderIndex: 1,
              prerequisiteLessonId: "l1",
              lessonKind: "module_synthesis",
              generationStatus: "ready",
              status: "locked",
              estimatedMinutes: 6,
              documentId: null,
              pageStart: 20,
              pageEnd: 20,
              completedAt: null,
              createdAt: "2026-01-01T00:00:00Z",
              stepCount: 1,
              completedStepCount: 0,
              cardCount: 1,
            },
          ],
        },
      ],
    };

    const stepsByLesson: Record<string, CurriculumStepRecord[]> = {
      l1: [
        {
          id: "s1",
          lessonId: "l1",
          deckId: "deck-rt",
          orderIndex: 0,
          stepType: "teach",
          cognitiveTier: "C1",
          groundingMode: "courseware_grounded",
          title: "Splitting & Merging",
          hook: "Insertion sort degrades to O(n^2).",
          analogy: "Sorting two already-sorted card piles together.",
          microPrompt: "How many comparisons to merge two halves of size n/2?",
          microOptions: ["O(n)", "O(n^2)"],
          microAnswerIdx: 0,
          microBridge: "Linear merge combined with log n levels yields O(n log n).",
          bodyMarkdown: "Split array in half.\n\nMerge sorted halves.",
          workedExample: "[3,1,4,2] -> [1,3] & [2,4] -> [1,2,3,4]",
          keyTakeaway: "Always O(n log n) worst-case.",
          speechScript: "Think about merging two sorted piles of cards.",
          cardId: null,
          knowledgePointId: null,
          documentId: null,
          pageNumber: 12,
          completed: false,
          completedAt: null,
          card: null,
        },
        {
          id: "s2",
          lessonId: "l1",
          deckId: "deck-rt",
          orderIndex: 1,
          stepType: "check_card",
          cognitiveTier: "C2",
          groundingMode: "courseware_grounded",
          title: "",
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
          cardId: "c1",
          knowledgePointId: "kp1",
          documentId: null,
          pageNumber: 14,
          completed: false,
          completedAt: null,
          card: {
            id: "c1",
            knowledgePointId: "kp1",
            deckId: "deck-rt",
            documentId: null,
            cardType: "mcq",
            pageNumber: 14,
            sourceTitle: "Lec2.pdf",
            question: "What is the worst-case time complexity of merge sort?",
            clozeAnswer: null,
            options: ["O(n)", "O(n log n)", "O(n^2)", "O(1)"],
            correctOptionIndex: 1,
            explanation: "Log n recursion depth times O(n) merge per level.",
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
            cognitiveTier: "C2",
          },
        },
      ],
      l2: [
        {
          id: "s3",
          lessonId: "l2",
          deckId: "deck-rt",
          orderIndex: 0,
          stepType: "boss_card",
          cognitiveTier: "C4",
          groundingMode: "courseware_grounded",
          title: "",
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
          cardId: "c2",
          knowledgePointId: "kp2",
          documentId: null,
          pageNumber: 20,
          completed: false,
          completedAt: null,
          card: {
            id: "c2",
            knowledgePointId: "kp2",
            deckId: "deck-rt",
            documentId: null,
            cardType: "cloze",
            pageNumber: 20,
            sourceTitle: "Lec2.pdf",
            question: "Merge sort requires {{c1::O(n)}} auxiliary space for arrays.",
            clozeAnswer: "O(n)",
            options: null,
            correctOptionIndex: null,
            explanation: "Temporary buffer for merging.",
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
            cognitiveTier: "C4",
          },
        },
      ],
    };

    const exported = exportCurriculumToMarkdown(deck, overview, stepsByLesson);
    expect(hasCurriculumMarkup(exported)).toBe(true);
    expect(exported).toContain("## [串联] Sorting Comparison");
    expect(exported).toContain("[Check] [C2] [Lec2.pdf P.14]");
    expect(exported).toContain("[Boss] [C4] [Lec2.pdf P.20]");

    const reimported = parseImportedCurriculum(exported, "deck-rt");
    expect(reimported.modules).toHaveLength(1);
    expect(reimported.modules[0].title).toBe("Divide and Conquer");
    expect(reimported.modules[0].description).toBe("Recursive problem solving");
    expect(reimported.modules[0].lessons).toHaveLength(2);

    const [rl1, rl2] = reimported.modules[0].lessons;
    expect(rl1.title).toBe("Merge Sort");
    expect(rl1.subtitle).toBe("Guaranteed O(n log n)");
    expect(rl1.lessonKind).toBe("standard");
    expect(rl1.steps).toHaveLength(2);

    expect(rl1.steps[0]).toMatchObject({
      stepType: "teach",
      cognitiveTier: "C1",
      pageNumber: 12,
      title: "Splitting & Merging",
      hook: "Insertion sort degrades to O(n^2).",
      analogy: "Sorting two already-sorted card piles together.",
      microPrompt: "How many comparisons to merge two halves of size n/2?",
      microOptions: ["O(n)", "O(n^2)"],
      microAnswerIdx: 0,
      microBridge: "Linear merge combined with log n levels yields O(n log n).",
      bodyMarkdown: "Split array in half.\n\nMerge sorted halves.",
      workedExample: "[3,1,4,2] -> [1,3] & [2,4] -> [1,2,3,4]",
      keyTakeaway: "Always O(n log n) worst-case.",
      speechScript: "Think about merging two sorted piles of cards.",
    });

    expect(rl1.steps[1]).toMatchObject({
      stepType: "check_card",
      cognitiveTier: "C2",
      pageNumber: 14,
    });
    expect(rl1.steps[1].card).toMatchObject({
      cardType: "mcq",
      sourceTitle: "Lec2.pdf",
      pageNumber: 14,
      question: "What is the worst-case time complexity of merge sort?",
      options: ["O(n)", "O(n log n)", "O(n^2)", "O(1)"],
      correctOptionIndex: 1,
      explanation: "Log n recursion depth times O(n) merge per level.",
      cognitiveTier: "C2",
      curriculumLocked: true,
    });

    expect(rl2.title).toBe("Sorting Comparison");
    expect(rl2.lessonKind).toBe("module_synthesis");
    expect(rl2.steps[0]).toMatchObject({
      stepType: "boss_card",
      cognitiveTier: "C4",
      pageNumber: 20,
    });
    expect(rl2.steps[0].card).toMatchObject({
      cardType: "cloze",
      sourceTitle: "Lec2.pdf",
      pageNumber: 20,
      question: "Merge sort requires {{c1::O(n)}} auxiliary space for arrays.",
      clozeAnswer: "O(n)",
      explanation: "Temporary buffer for merging.",
      cognitiveTier: "C4",
      curriculumLocked: true,
    });
  });
});
