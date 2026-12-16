import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AI_SETTINGS,
  type DocumentPageRecord,
  type KnowledgePointRecord,
} from "../../shared/ipc/documents";
import type {
  CurriculumLessonRecord,
  CurriculumOverview,
  CurriculumStepRecord,
} from "../../shared/types";

const mockSaveLessonGeneratedContent = vi.fn();
const mockCallChatCompletion = vi.fn();

vi.mock("../../shared/ipc/curriculum", () => ({
  saveLessonGeneratedContent: (...args: unknown[]) =>
    mockSaveLessonGeneratedContent(...args),
}));

vi.mock("../../shared/ai/llmClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../shared/ai/llmClient")>();
  return {
    ...actual,
    callChatCompletion: (...args: unknown[]) => mockCallChatCompletion(...args),
  };
});

import {
  buildInstantLocalLessonSteps,
  parseBatchLessonsResponse,
  parseCoursewarePlanResponse,
  parseLessonStepsResponse,
  parseRescueResponse,
  parseSyllabusResponse,
} from "./curriculumPipeline";
import { prefetchNextCurriculumLesson } from "./curriculumPrefetcher";

function makeKp(id: string, pageNumber: number, status: "active" | "ignored" = "active"): KnowledgePointRecord {
  return {
    id,
    deckId: "deck_1",
    documentId: "doc_1",
    pageNumber,
    category: "concept",
    title: `KP ${id}`,
    summary: `Summary for ${id}`,
    sourceExcerpt: `Excerpt for ${id}`,
    status,
    groundingStatus: "verified",
    groundingScore: 1,
    importance: 2,
    cardCount: 0,
    priorityTier: "A",
    priorityReason: "",
    examEvidence: "courseware",
  };
}

function makeLesson(overrides: Partial<CurriculumLessonRecord> = {}): CurriculumLessonRecord {
  return {
    id: "les_1",
    deckId: "deck_1",
    moduleId: "mod_1",
    title: "Lesson 1",
    subtitle: "Intro",
    orderIndex: 0,
    prerequisiteLessonId: null,
    lessonKind: "standard",
    generationStatus: "ready",
    status: "available",
    estimatedMinutes: 8,
    documentId: null,
    pageStart: null,
    pageEnd: null,
    completedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    stepCount: 0,
    completedStepCount: 0,
    cardCount: 0,
    ...overrides,
  };
}

function makeOverview(lessons: CurriculumLessonRecord[]): CurriculumOverview {
  return {
    deckId: "deck_1",
    learningMode: "curriculum",
    curriculumMetaJson: "{}",
    modules: [
      {
        id: "mod_1",
        deckId: "deck_1",
        title: "Module 1",
        description: "Core concepts",
        orderIndex: 0,
        createdAt: "2026-01-01T00:00:00Z",
        lessons,
      },
    ],
    totalLessons: lessons.length,
    completedLessons: 0,
    unlockedCards: 0,
    totalCurriculumCards: 0,
    retiredCards: 0,
  };
}

describe("parseSyllabusResponse", () => {
  it("automatically injects a module_synthesis lesson at the end of modules that lack one", () => {
    const raw = JSON.stringify({
      modules: [
        {
          title: "Attention Mechanism",
          description: "From dot-product to multi-head",
          lessons: [
            { title: "QKV Intuition", subtitle: "Why query and key", pageStart: 3, pageEnd: 5 },
            { title: "Scaled Dot-Product", subtitle: "Preventing gradient vanishing", pageStart: 6, pageEnd: 9 },
          ],
        },
        {
          title: "Positional Encoding",
          lessons: [
            { title: "Sinusoidal Basis", lessonKind: "standard" },
            { title: "Positional Encoding · 全景串联", lessonKind: "module_synthesis" },
          ],
        },
      ],
    });

    const modules = parseSyllabusResponse(raw);
    expect(modules).toHaveLength(2);

    expect(modules[0].lessons).toHaveLength(3);
    expect(modules[0].lessons[2]).toMatchObject({
      title: "Attention Mechanism · 全景串联",
      lessonKind: "module_synthesis",
      pageStart: 3,
      pageEnd: 9,
    });

    expect(modules[1].lessons).toHaveLength(2);
    expect(modules[1].lessons[1].lessonKind).toBe("module_synthesis");
  });

  it("throws Zod error when modules array is empty", () => {
    expect(() => parseSyllabusResponse({ modules: [] })).toThrow();
  });
});

describe("parseCoursewarePlanResponse", () => {
  it("assigns deterministic lesson IDs, populates lessonKpMap, splits oversized lessons, and backfills omitted KPs", () => {
    const points: KnowledgePointRecord[] = [
      makeKp("kp1", 1),
      makeKp("kp2", 2),
      makeKp("kp3", 2),
      makeKp("kp4", 3),
      makeKp("kp5", 4),
      makeKp("kp6", 5),
      makeKp("kp7", 6),
      makeKp("kp_ignored", 7, "ignored"),
    ];

    const raw = {
      modules: [
        {
          title: "Foundations",
          lessons: [
            {
              title: "Core Pipeline",
              kpIds: ["kp1", "kp2", "kp3", "kp4", "kp5", "kp6", "kp_ignored"],
            },
          ],
        },
      ],
    };

    const plan = parseCoursewarePlanResponse(raw, points, "doc_1");
    expect(plan.modules).toHaveLength(1);
    const lessons = plan.modules[0].lessons;
    // 6 KPs split into 3 + 3, plus 1 backfilled lesson for kp7, plus 1 module_synthesis = 4 lessons
    expect(lessons).toHaveLength(4);
    expect(lessons[0].id).toBe("les_cw_0_0");
    expect(lessons[1].id).toBe("les_cw_0_1");
    expect(lessons[2].id).toBe("les_cw_0_2");
    expect(lessons[3].id).toBe("les_cw_0_3");
    expect(lessons[3].lessonKind).toBe("module_synthesis");
    expect(lessons[3].title).toBe("Foundations · 全景串联");

    expect(plan.lessonKpMap["les_cw_0_0"]).toEqual(["kp1", "kp2", "kp3"]);
    expect(plan.lessonKpMap["les_cw_0_1"]).toEqual(["kp4", "kp5", "kp6"]);
    expect(plan.lessonKpMap["les_cw_0_2"]).toEqual(["kp7"]);
    expect(plan.lessonKpMap["les_cw_0_3"]).toEqual(["kp1", "kp2", "kp3", "kp4", "kp5", "kp6", "kp7"]);
  });
});

describe("parseLessonStepsResponse", () => {
  it("preserves 2-beat fields, validates C1..C5 tiers, sanitizes Cloze markup and balances inline LaTeX", () => {
    const raw = `\`\`\`json
{
  "steps": [
    {
      "stepType": "teach",
      "cognitiveTier": "c1",
      "knowledgePointId": "kp1",
      "pageNumber": 4,
      "title": "SoftMax 缩放因子 $d_k",
      "hook": "💡 助学铺垫：为什么直接点积会梯度消失？",
      "analogy": "就像把音量旋钮拧到最大",
      "microPrompt": "💡 助学铺垫：维度越大，点积方差会？",
      "microOptions": ["变大（需要除以 $\\\\sqrt{d_k}$）", "变小"],
      "microAnswerIdx": 0,
      "microBridge": "没错，方差会线性放大",
      "bodyMarkdown": "📌 课件核心 [P.4] 缩放点积注意力公式为 $\\\\text{softmax}(QK^T/\\\\sqrt{d_k})V",
      "workedExample": "当 $d_k = 64$ 时，除以 $8",
      "keyTakeaway": "📌 课件核心 [P.4] 除以 $\\\\sqrt{d_k}$ 稳住梯度",
      "speechScript": "我们来看为什么需要除以根号 d_k",
      "card": null
    },
    {
      "stepType": "check_card",
      "cognitiveTier": "INVALID_TIER",
      "knowledgePointId": "kp1",
      "pageNumber": 4,
      "card": {
        "cardType": "cloze",
        "question": "Scaled dot-product divides QK^T by sqrt(d_k) to keep variance at 1.",
        "clozeAnswer": "sqrt(d_k)",
        "explanation": "防止进入 $\\\\text{softmax} 饱和区"
      }
    },
    {
      "stepType": "boss_card",
      "cognitiveTier": "C4",
      "knowledgePointId": "kp1",
      "pageNumber": 4,
      "card": {
        "cardType": "mcq",
        "question": "若忽略缩放因子 $\\\\sqrt{d_k}，最可能发生什么？",
        "options": ["梯度消失", "梯度消失", "计算复杂度翻倍", "参数量增加"],
        "correctOptionIndex": 5,
        "explanation": "点积方差过大导致 softmax 饱和"
      }
    }
  ]
}
\`\`\``;

    const steps = parseLessonStepsResponse(raw, {
      deckId: "deck_1",
      groundingMode: "courseware_grounded",
      documentId: "doc_1",
      sourceTitle: "Transformer.pdf",
    });

    expect(steps).toHaveLength(3);

    // Step 0: teach with 2-beat fields & balanced LaTeX
    const teach = steps[0];
    expect(teach.stepType).toBe("teach");
    expect(teach.cognitiveTier).toBe("C1");
    expect(teach.groundingMode).toBe("courseware_grounded");
    expect(teach.title).toBe("SoftMax 缩放因子 $d_k$");
    expect(teach.microOptions).toEqual(["变大（需要除以 $\\sqrt{d_k}$）", "变小"]);
    expect(teach.microAnswerIdx).toBe(0);
    expect(teach.bodyMarkdown?.endsWith("$")).toBe(true);
    expect(teach.workedExample?.endsWith("$")).toBe(true);
    expect(teach.card).toBeNull();

    // Step 1: check_card with fallback C2 tier, synthesized {{c1::...}} cloze, balanced explanation LaTeX
    const check = steps[1];
    expect(check.stepType).toBe("check_card");
    expect(check.cognitiveTier).toBe("C2");
    expect(check.card?.cardType).toBe("cloze");
    expect(check.card?.question).toContain("{{c1::sqrt(d_k)}}");
    expect(check.card?.explanation).toBe("防止进入 $\\text{softmax} 饱和区$");

    // Step 2: boss_card with C4 tier, deduplicated 4 MCQ options, clamped index
    const boss = steps[2];
    expect(boss.stepType).toBe("boss_card");
    expect(boss.cognitiveTier).toBe("C4");
    expect(boss.card?.cardType).toBe("mcq");
    expect(boss.card?.question.endsWith("$")).toBe(true);
    expect(boss.card?.options).toEqual([
      "梯度消失",
      "梯度消失 (2)",
      "计算复杂度翻倍",
      "参数量增加",
    ]);
    expect(boss.card?.correctOptionIndex).toBe(3);
  });
});

describe("parseRescueResponse", () => {
  it("normalizes rescue_teach step and inherits metadata from fallback step", () => {
    const fallbackStep: CurriculumStepRecord = {
      id: "step_9",
      lessonId: "les_2",
      deckId: "deck_1",
      orderIndex: 2,
      stepType: "check_card",
      cognitiveTier: "C3",
      groundingMode: "courseware_grounded",
      title: "Original Step",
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
      knowledgePointId: "kp_42",
      documentId: "doc_1",
      pageNumber: 11,
      completed: false,
      completedAt: null,
      card: null,
    };

    const result = parseRescueResponse(
      {
        step: {
          title: "用投篮类比理解方差缩放",
          analogy: "篮筐太远时力气太猛反而投不准",
          bodyMarkdown: "把总和除以 $\\sqrt{d_k} 就像把力度拉回舒适区",
          workedExample: "如果方差是 64，除以 8 后标准差回到 1",
          keyTakeaway: "除根号 d_k 是为了稳住梯度",
        },
      },
      fallbackStep,
    );

    expect(result.stepType).toBe("rescue_teach");
    expect(result.cognitiveTier).toBe("C3");
    expect(result.groundingMode).toBe("courseware_grounded");
    expect(result.knowledgePointId).toBe("kp_42");
    expect(result.documentId).toBe("doc_1");
    expect(result.pageNumber).toBe(11);
    expect(result.bodyMarkdown).toBe("把总和除以 $\\sqrt{d_k} 就像把力度拉回舒适区$");
    expect(result.card).toBeNull();
  });
});

describe("prefetchNextCurriculumLesson", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks prefetch when settings use manual:// baseUrl or manual-bridge model", async () => {
    const overview = makeOverview([
      makeLesson({ id: "les_1", orderIndex: 0, generationStatus: "ready" }),
      makeLesson({
        id: "les_2",
        orderIndex: 1,
        prerequisiteLessonId: "les_1",
        generationStatus: "outline_only",
      }),
    ]);

    await prefetchNextCurriculumLesson({
      deckId: "deck_1",
      currentLessonId: "les_1",
      overview,
      settings: { ...DEFAULT_AI_SETTINGS, textBaseUrl: "manual://chatgpt" },
      meta: { topic: "Transformers", track: "intuition", scale: "standard" },
    });

    await prefetchNextCurriculumLesson({
      deckId: "deck_1",
      currentLessonId: "les_1",
      overview,
      settings: { ...DEFAULT_AI_SETTINGS, textModel: "manual-bridge" },
      meta: { topic: "Transformers", track: "intuition", scale: "standard" },
    });

    expect(mockCallChatCompletion).not.toHaveBeenCalled();
    expect(mockSaveLessonGeneratedContent).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent prefetches for the same next lesson and passes allowManualBridge=false", async () => {
    const overview = makeOverview([
      makeLesson({ id: "les_1", orderIndex: 0, generationStatus: "ready" }),
      makeLesson({
        id: "les_2",
        orderIndex: 1,
        prerequisiteLessonId: "les_1",
        generationStatus: "outline_only",
        documentId: null,
      }),
    ]);

    let resolveLlm!: (value: string) => void;
    mockCallChatCompletion.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveLlm = resolve;
        }),
    );
    mockSaveLessonGeneratedContent.mockResolvedValue([]);

    const onGenerated = vi.fn();

    const p1 = prefetchNextCurriculumLesson({
      deckId: "deck_1",
      currentLessonId: "les_1",
      overview,
      settings: DEFAULT_AI_SETTINGS,
      meta: { topic: "Transformers", track: "intuition", scale: "standard" },
      onGenerated,
    });
    const p2 = prefetchNextCurriculumLesson({
      deckId: "deck_1",
      currentLessonId: "les_1",
      overview,
      settings: DEFAULT_AI_SETTINGS,
      meta: { topic: "Transformers", track: "intuition", scale: "standard" },
      onGenerated,
    });

    expect(mockCallChatCompletion).toHaveBeenCalledTimes(1);
    expect(mockCallChatCompletion.mock.calls[0][0].allowManualBridge).toBe(false);

    resolveLlm(
      JSON.stringify({
        steps: [
          {
            stepType: "teach",
            cognitiveTier: "C1",
            title: "Intro",
            bodyMarkdown: "Core explanation",
          },
        ],
      }),
    );

    await Promise.all([p1, p2]);

    expect(mockSaveLessonGeneratedContent).toHaveBeenCalledTimes(1);
    expect(mockSaveLessonGeneratedContent).toHaveBeenCalledWith(
      "les_2",
      expect.arrayContaining([expect.objectContaining({ stepType: "teach", title: "Intro" })]),
    );
    expect(onGenerated).toHaveBeenCalledTimes(1);
    expect(onGenerated).toHaveBeenCalledWith("les_2");
  });

  it("skips courseware lessons without resolver and swallows errors gracefully with console.warn", async () => {
    const overviewWithDoc = makeOverview([
      makeLesson({ id: "les_1", orderIndex: 0, generationStatus: "ready" }),
      makeLesson({
        id: "les_doc",
        orderIndex: 1,
        generationStatus: "outline_only",
        documentId: "doc_1",
      }),
    ]);

    await prefetchNextCurriculumLesson({
      deckId: "deck_1",
      currentLessonId: "les_1",
      overview: overviewWithDoc,
      settings: DEFAULT_AI_SETTINGS,
      meta: { source: "courseware", track: "engineering" },
    });
    expect(mockCallChatCompletion).not.toHaveBeenCalled();

    // Now provide resolver + simulate LLM failure -> should warn and resolve without throwing
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockCallChatCompletion.mockRejectedValue(new Error("network timeout"));

    const pages: DocumentPageRecord[] = [
      {
        id: "pg_1",
        documentId: "doc_1",
        pageNumber: 1,
        rawText: "Slide text",
        imagePath: null,
        pageRole: "content",
        needsVision: false,
        audited: true,
        kpCount: 1,
      },
    ];

    await expect(
      prefetchNextCurriculumLesson({
        deckId: "deck_1",
        currentLessonId: "les_1",
        overview: overviewWithDoc,
        settings: DEFAULT_AI_SETTINGS,
        meta: { source: "courseware", track: "engineering" },
        resolveCoursewareContext: async () => ({
          points: [makeKp("kp1", 1)],
          pages,
        }),
      }),
    ).resolves.toBeUndefined();

    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe("parseBatchLessonsResponse & buildInstantLocalLessonSteps", () => {
  it("parses multi-lesson batch JSON and maps by lessonId with positional fallback", () => {
    const lesson1: CurriculumLessonRecord = {
      id: "les_1",
      deckId: "deck_1",
      moduleId: "mod_1",
      title: "Lesson One",
      subtitle: "",
      orderIndex: 0,
      prerequisiteLessonId: null,
      lessonKind: "standard",
      generationStatus: "outline_only",
      status: "available",
      estimatedMinutes: 5,
      documentId: "doc_1",
      pageStart: 1,
      pageEnd: 2,
      completedAt: null,
      createdAt: "",
      stepCount: 0,
      completedStepCount: 0,
      cardCount: 0,
    };
    const lesson2: CurriculumLessonRecord = {
      ...lesson1,
      id: "les_2",
      title: "Lesson Two",
      orderIndex: 1,
      pageStart: 3,
      pageEnd: 4,
    };

    const raw = JSON.stringify({
      lessons: [
        {
          lessonId: "les_1",
          steps: [
            {
              stepType: "teach",
              cognitiveTier: "C1",
              title: "Intro 1",
              bodyMarkdown: "[P.1] Core 1",
              card: null,
            },
          ],
        },
        {
          lessonId: "unknown_id_fallback",
          title: "Lesson Two",
          steps: [
            {
              stepType: "teach",
              cognitiveTier: "C1",
              title: "Intro 2",
              bodyMarkdown: "[P.3] Core 2",
              card: null,
            },
          ],
        },
      ],
    });

    const mapped = parseBatchLessonsResponse(raw, "deck_1", [
      { lesson: lesson1, moduleTitle: "M1", points: [makeKp("kp1", 1)], pages: [] },
      { lesson: lesson2, moduleTitle: "M1", points: [makeKp("kp2", 3)], pages: [] },
    ]);

    expect(mapped.size).toBe(2);
    expect(mapped.get("les_1")?.[0].title).toBe("Intro 1");
    expect(mapped.get("les_2")?.[0].title).toBe("Intro 2");
  });

  it("recovers bare JSON arrays, concatenated lesson objects, single-lesson objects, and modules wrappers", () => {
    const lesson1 = makeLesson({ id: "les_1", title: "Lesson One", pageStart: 1, pageEnd: 2 });
    const lesson2 = makeLesson({ id: "les_2", title: "Lesson Two", pageStart: 3, pageEnd: 4 });
    const targets = [
      { lesson: lesson1, moduleTitle: "M1", points: [makeKp("kp1", 1)], pages: [] },
      { lesson: lesson2, moduleTitle: "M1", points: [makeKp("kp2", 3)], pages: [] },
    ];

    const stepA = { stepType: "teach", cognitiveTier: "C1", title: "A1", bodyMarkdown: "- A", card: null };
    const stepB = { stepType: "teach", cognitiveTier: "C1", title: "B1", bodyMarkdown: "- B", card: null };

    // 1. Bare JSON array `[ { lessonId, steps }, ... ]`
    const bareArray = JSON.stringify([
      { lessonId: "les_1", steps: [stepA] },
      { lessonId: "les_2", steps: [stepB] },
    ]);
    const fromBareArray = parseBatchLessonsResponse(bareArray, "deck_1", targets);
    expect(fromBareArray.size).toBe(2);
    expect(fromBareArray.get("les_1")?.[0].title).toBe("A1");
    expect(fromBareArray.get("les_2")?.[0].title).toBe("B1");

    // 2. Concatenated top-level lesson objects without outer wrapper
    const concatenated = `${JSON.stringify({ lessonId: "les_1", steps: [stepA] })}\n${JSON.stringify({ lessonId: "les_2", steps: [stepB] })}`;
    const fromConcat = parseBatchLessonsResponse(concatenated, "deck_1", targets);
    expect(fromConcat.size).toBe(2);

    // 3. Single lesson object missing `lessons` wrapper
    const singleObj = JSON.stringify({ lessonId: "les_1", steps: [stepA] });
    const fromSingle = parseBatchLessonsResponse(singleObj, "deck_1", targets);
    expect(fromSingle.size).toBe(1);
    expect(fromSingle.get("les_1")?.[0].title).toBe("A1");

    // 4. Wrapped inside `modules: [{ lessons: [...] }]`
    const modulesWrapped = JSON.stringify({
      modules: [{ title: "M1", lessons: [{ lessonId: "les_1", steps: [stepA] }] }],
    });
    const fromModules = parseBatchLessonsResponse(modulesWrapped, "deck_1", targets);
    expect(fromModules.size).toBe(1);

    // 5. Keyed map `{ les_1: { steps: [...] }, les_2: { steps: [...] } }`
    const keyedMap = JSON.stringify({
      les_1: { steps: [stepA] },
      les_2: { steps: [stepB] },
    });
    const fromKeyed = parseBatchLessonsResponse(keyedMap, "deck_1", targets);
    expect(fromKeyed.size).toBe(2);
  });

  it("builds instant zero-AI local teach + check/boss steps from audited KPs", () => {
    const lesson: CurriculumLessonRecord = {
      id: "les_instant",
      deckId: "deck_1",
      moduleId: "mod_1",
      title: "Instant Lesson",
      subtitle: "",
      orderIndex: 0,
      prerequisiteLessonId: null,
      lessonKind: "standard",
      generationStatus: "outline_only",
      status: "available",
      estimatedMinutes: 5,
      documentId: "doc_1",
      pageStart: 1,
      pageEnd: 2,
      completedAt: null,
      createdAt: "",
      stepCount: 0,
      completedStepCount: 0,
      cardCount: 0,
    };

    const steps = buildInstantLocalLessonSteps({
      deckId: "deck_1",
      lesson,
      points: [makeKp("kp1", 1), makeKp("kp2", 2), makeKp("kp3", 3, "ignored")],
    });

    // 2 active KPs => 2 teach + 1 check_card + 1 boss_card = 4 steps
    expect(steps).toHaveLength(4);
    expect(steps[0].stepType).toBe("teach");
    expect(steps[1].stepType).toBe("check_card");
    expect(steps[2].stepType).toBe("teach");
    expect(steps[3].stepType).toBe("boss_card");
    expect(steps[1].card?.clozeAnswer).toBe("KP kp1");
  });
});
