import {anchoredText} from "./semanticChunker";
import { z } from "zod";
import type {
  AiSettings,
  DeckExamContext,
  DocumentPageRecord,
  KnowledgePointRecord,
  KpPriorityUpdateInput,
  PageAuditUpdateInput,
  ReasoningEffort,
  SaveKnowledgePointInput,
} from "../../shared/ipc/documents";
import { getPageImageDataUrl } from "../../shared/ipc/documents";
import {
  getCardFormatPresetMeta,
  loadManualBridgePrefs,
  type CardFormatPreset,
  type CardGenMode,
} from "../../shared/preferences/manualBridgePrefs";
import {
  getStudyLangMeta,
  loadStudyLanguagePrefs,
  type StudyLanguagePrefs,
} from "../../shared/preferences/studyLanguage";
import type { UpsertCardInput } from "../../shared/types";
import {
  balanceInlineLatex,
  callChatCompletion,
  extractJsonObject,
  sanitizeClozeQuestion,
} from "../../shared/ai/llmClient";

export { extractJsonObject };

const Stage1Schema = z.object({
  pages: z
    .array(
      z.object({
        pageNumber: z.coerce.number(),
        pageRole: z
          .string()
          .default("content")
          .transform((val): "content" | "cover" | "toc" | "blank" => {
            const norm = val.trim().toLowerCase();
            if (norm === "cover" || norm === "toc" || norm === "blank") return norm;
            return "content";
          }),
      }),
    )
    .default([]),
  knowledgePoints: z
    .array(
      z.object({
        pageNumber: z.coerce.number(),
        category: z.string().default("concept"),
        title: z.string().min(1),
        summary: z.string().default(""),
        sourceExcerpt: z.string().default(""),
      }),
    )
    .default([]),
});

const Stage2Schema = z.object({
  cards: z.array(
    z.object({
      knowledgePointId: z.string(),
      pageNumber: z.coerce.number(),
      clozeQuestion: z.string().optional().default(""),
      clozeAnswer: z.string().optional().default(""),
      mcqQuestion: z.string().optional().default(""),
      mcqOptions: z.array(z.string()).optional().default([]),
      mcqCorrectIndex: z.coerce.number().int().min(0).max(3).optional().default(0),
      explanation: z.string().default(""),
      commonMistake: z.string().default(""),
      speechQuestion: z.string().default(""),
      speechAnswer: z.string().default(""),
      appliedClozeQuestion: z.string().optional().default(""),
      appliedClozeAnswer: z.string().optional().default(""),
    }),
  ),
});

const ExpressOneShotSchema = z.object({
  pages: z
    .array(
      z.object({
        pageNumber: z.coerce.number(),
        pageRole: z.enum(["content", "cover", "toc", "blank"]).default("content"),
      }),
    )
    .optional()
    .default([]),
  items: z
    .array(
      z.object({
        pageNumber: z.coerce.number(),
        title: z.string().min(1),
        category: z.string().default("concept"),
        summary: z.string().default(""),
        clozeQuestion: z.string().optional().default(""),
        clozeAnswer: z.string().optional().default(""),
        mcqQuestion: z.string().optional().default(""),
        mcqOptions: z.array(z.string()).optional().default([]),
        mcqCorrectIndex: z.coerce.number().int().min(0).max(3).optional().default(0),
        explanation: z.string().default(""),
        commonMistake: z.string().default(""),
      }),
    )
    .default([]),
});

const ReverseAuditSchema = z.object({
  missingKnowledgePoints: z.array(
    z.object({
      pageNumber: z.number(),
      category: z.string().default("exception"),
      title: z.string().min(1),
      summary: z.string().default(""),
      sourceExcerpt: z.string().default(""),
    }),
  ),
});

const EvidenceRankingSchema = z.object({
  rankings: z.array(
    z.object({
      id: z.string(),
      priorityTier: z.enum(["S", "A", "B", "C", "D"]).default("B"),
      priorityReason: z.string().default(""),
      examEvidence: z
        .enum([
          "teacher_scope",
          "syllabus",
          "past_exam",
          "homework_example",
          "slide_summary",
          "ai_inference",
          "courseware",
        ])
        .default("courseware"),
    }),
  ),
});

function normalizeForGrounding(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

/**
 * Lectern-style deterministic grounding check: verifies that the AI's sourceExcerpt
 * actually appears (or strongly overlaps) in the slide's extracted rawText.
 */
export function computeGroundingScore(
  excerpt: string,
  rawText: string,
  usedVision: boolean,
): { groundingStatus: "verified" | "weak" | "vision" | "unverified"; groundingScore: number } {
  const normRaw = normalizeForGrounding(rawText);
  if (usedVision && normRaw.length < 30) {
    return { groundingStatus: "vision", groundingScore: 1.0 };
  }

  const normExcerpt = normalizeForGrounding(excerpt);
  if (!normExcerpt || !normRaw) {
    return { groundingStatus: usedVision ? "vision" : "unverified", groundingScore: usedVision ? 0.85 : 0.0 };
  }

  if (normRaw.includes(normExcerpt)) {
    return { groundingStatus: "verified", groundingScore: 1.0 };
  }

  // Character bigram overlap ratio (works well for both Chinese and English)
  if (normExcerpt.length < 2) {
    return { groundingStatus: "weak", groundingScore: 0.2 };
  }
  let hits = 0;
  const total = normExcerpt.length - 1;
  for (let i = 0; i < total; i++) {
    const bg = normExcerpt.slice(i, i + 2);
    if (normRaw.includes(bg)) hits++;
  }
  const score = Math.round((hits / total) * 100) / 100;
  if (score >= 0.45) return { groundingStatus: "verified", groundingScore: score };
  if (score >= 0.2) return { groundingStatus: "weak", groundingScore: score };
  return { groundingStatus: usedVision ? "vision" : "unverified", groundingScore: score };
}

export interface Stage2Result {
  cards: UpsertCardInput[];
  coveredKpIds: string[];
  missingKpIds: string[];
  qualityFixes: number;
}

export async function testAiConnection(
  baseUrl: string,
  apiKey: string,
  model: string,
  reasoningEffort?: ReasoningEffort,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  if (baseUrl.startsWith("manual://") || model === "manual-bridge") {
    return {
      ok: true,
      latencyMs: 0,
      message: "手动桥接模式已就绪（无需 API Key，兼容桌面端与网页端 AI）",
    };
  }
  const started = Date.now();
  try {
    const content = await callChatCompletion({
      baseUrl,
      apiKey,
      model,
      reasoningEffort,
      messages: [{ role: "user", content: "Reply with OK only." }],
    });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: content.slice(0, 60),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function resolveVisionConfig(settings: AiSettings) {
  if (settings.visionSameAsText) {
    return {
      baseUrl: settings.textBaseUrl,
      apiKey: settings.textApiKey,
      model: settings.textModel,
    };
  }
  return {
    baseUrl: settings.visionBaseUrl,
    apiKey: settings.visionApiKey,
    model: settings.visionModel,
  };
}

/**
 * Stage 1: Zero-omission page-by-page knowledge point inventory for a chunk of pages.
 */
function formatPageRangeLabel(pageNumbers: number[]): string | undefined {
  const valid = pageNumbers.filter((n) => Number.isFinite(n) && n > 0);
  if (valid.length === 0) return undefined;
  const minP = Math.min(...valid);
  const maxP = Math.max(...valid);
  return minP === maxP ? `第 ${minP} 页` : `第 ${minP}–${maxP} 页`;
}

export async function runStage1ChunkAudit(
  settings: AiSettings,
  pages: DocumentPageRecord[],
  forceVision = false,
  bridgeTitle?: string,
  bridgeSourceFile?: string,
): Promise<{
  pageUpdates: PageAuditUpdateInput[];
  knowledgePoints: SaveKnowledgePointInput[];
}> {
  const useVision = forceVision || pages.some((p) => p.needsVision);
  const cfg = useVision
    ? resolveVisionConfig(settings)
    : {
        baseUrl: settings.textBaseUrl,
        apiKey: settings.textApiKey,
        model: settings.textModel,
      };

  const systemPrompt = `你是极其严谨的大学课程助教，负责「全量防遗漏原子知识提取」。
强制规则：
1. 全面性与重要性必须分离：严禁因为主观觉得“不重要”而跳过任何实质性内容，严禁压缩总结！
2. 逐页提取以下全部类型：定义/术语、原理/因果机制、公式及变量含义与适用条件、分类/步骤/优缺点、易混淆概念对比、特殊情况/例外/限制条件、图表隐含结论、课堂例题。
3. 禁止使用学科常识替代课件原文；所有知识点必须附带原页关键摘录（sourceExcerpt）。
4. 若某页仅是封面、目录、过渡页或空白页，将 pageRole 标为 "cover"、"toc" 或 "blank"；否则标为 "content"。

严格只输出以下结构的 JSON（不要额外解释）：
{
  "pages": [{ "pageNumber": 1, "pageRole": "content" }],
  "knowledgePoints": [
    {
      "pageNumber": 1,
      "category": "definition|formula|condition|comparison|concept|exception|example",
      "title": "简短考点标题",
      "summary": "准确核心结论（含适用条件与例外，公式用 $...$ LaTeX 表示）",
      "sourceExcerpt": "原页关键原文摘录"
    }
  ]
}`;

  const userContent: unknown[] = [];
  if (useVision) {
    userContent.push({
      type: "text",
      text: `请逐页分析以下 ${pages.length} 页课件（含文字与页面截图），输出完整考点清单 JSON：`,
    });
    for (const p of pages) {
      userContent.push({
        type: "text",
        text: `--- 第 ${p.pageNumber} 页提取文字 ---\n${anchoredText(p.rawText) || "(无提取文字，请直接识别下方页面截图)"}`,
      });
      const dataUrl = await getPageImageDataUrl(p.documentId, p.pageNumber);
      if (dataUrl) {
        userContent.push({
          type: "image_url",
          image_url: { url: dataUrl },
        });
      }
    }
  } else {
    const joined = pages
      .map((p) => `=== 第 ${p.pageNumber} 页 ===\n${p.rawText}`)
      .join("\n\n");
    userContent.push({
      type: "text",
      text: `请逐页分析以下 ${pages.length} 页课件，严禁遗漏任何一页的细节，输出 JSON：\n\n${joined}`,
    });
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await callChatCompletion({
        ...cfg,
        reasoningEffort: useVision ? undefined : settings.textReasoningEffort,
        bridgeTitle,
        bridgeSourceFile,
        bridgePageRange: formatPageRangeLabel(pages.map((p) => p.pageNumber)),
        validateBridgeResponse: (text) => {
          Stage1Schema.parse(extractJsonObject(text));
        },
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: useVision ? userContent : (userContent[0] as { text: string }).text,
          },
        ],
      });
      const parsed = Stage1Schema.parse(extractJsonObject(raw));
      const roleMap = new Map(parsed.pages.map((p) => [p.pageNumber, p.pageRole]));
      const pageTextMap = new Map(pages.map((p) => [p.pageNumber, p.rawText]));

      const enrichedKps: SaveKnowledgePointInput[] = parsed.knowledgePoints.map((kp) => {
        const rawPageText = pageTextMap.get(kp.pageNumber) ?? "";
        const grounding = computeGroundingScore(kp.sourceExcerpt, rawPageText, useVision);
        return {
          ...kp,
          groundingStatus: grounding.groundingStatus,
          groundingScore: grounding.groundingScore,
        };
      });

      return {
        pageUpdates: pages.map((p) => ({
          pageNumber: p.pageNumber,
          pageRole: roleMap.get(p.pageNumber) ?? "content",
          audited: true,
        })),
        knowledgePoints: enrichedKps,
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes("已取消手动桥接")) {
        throw err;
      }
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Independent Reverse Audit: cross-checks raw slide text against already-extracted KPs
 * to catch omitted definitions, formula conditions, exceptions, and subtle distinctions.
 */
export async function runIndependentReverseAudit(
  settings: AiSettings,
  pages: DocumentPageRecord[],
  existingPoints: KnowledgePointRecord[],
  bridgeTitle?: string,
  bridgeSourceFile?: string,
): Promise<SaveKnowledgePointInput[]> {
  const systemPrompt = `你是独立的「课程覆盖率反向审计员」。
你的唯一任务是对照原始课件逐页文本，审查已提取的知识点清单，找出被遗漏的实质性考点！
重点排查普通 AI 最容易漏掉的内容：
1. 不起眼的定义、术语缩写、边界条件与公式适用前提；
2. 特殊情况、例外、反例、限制条件；
3. 列表/表格中被一笔带过的对比项或优缺点；
4. 课堂例题、备注中的隐藏考点。
不要重复输出已有清单里已经覆盖的知识点！如果没有遗漏，返回空数组 []。

严格只输出以下 JSON：
{
  "missingKnowledgePoints": [
    {
      "pageNumber": 1,
      "category": "condition|exception|comparison|definition|formula|example",
      "title": "被遗漏的知识点标题",
      "summary": "完整准确结论（公式用 $...$）",
      "sourceExcerpt": "该页原文摘录"
    }
  ]
}`;

  const pageTextMap = new Map(pages.map((p) => [p.pageNumber, p.rawText]));
  const existingSummary = existingPoints.map((kp) => ({
    pageNumber: kp.pageNumber,
    title: kp.title,
    summary: kp.summary,
  }));

  const rawJoined = pages
    .filter((p) => p.pageRole === "content" && p.rawText.trim().length > 0)
    .map((p) => `=== 第 ${p.pageNumber} 页原文 ===\n${p.rawText}`)
    .join("\n\n");

  if (!rawJoined.trim()) return [];

  const raw = await callChatCompletion({
    baseUrl: settings.textBaseUrl,
    apiKey: settings.textApiKey,
    model: settings.textModel,
    reasoningEffort: settings.textReasoningEffort,
    bridgeTitle,
    bridgeSourceFile,
    bridgePageRange: formatPageRangeLabel(pages.map((p) => p.pageNumber)),
    validateBridgeResponse: (text) => {
      ReverseAuditSchema.parse(extractJsonObject(text));
    },
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `【已提取知识点清单】\n${JSON.stringify(existingSummary, null, 2)}\n\n【原始课件文本】\n${rawJoined}\n\n请独立反向审计，只输出被遗漏的知识点 JSON：`,
      },
    ],
  });

  const parsed = ReverseAuditSchema.parse(extractJsonObject(raw));
  return parsed.missingKnowledgePoints.map((kp) => {
    const rawPageText = pageTextMap.get(kp.pageNumber) ?? "";
    const grounding = computeGroundingScore(kp.sourceExcerpt, rawPageText, false);
    return {
      ...kp,
      groundingStatus: grounding.groundingStatus,
      groundingScore: grounding.groundingScore,
    };
  });
}

/**
 * Exam Evidence Ranking: assigns S/A/B/C/D priority tiers strictly based on evidence hierarchy
 * (teacher scope > syllabus > past exams/homework > class examples > slide summary > AI inference).
 */
export async function runExamEvidenceRanking(
  settings: AiSettings,
  points: KnowledgePointRecord[],
  examContext: DeckExamContext,
  bridgeTitle?: string,
  bridgeSourceFile?: string,
): Promise<KpPriorityUpdateInput[]> {
  const hasEvidence = Boolean(
    examContext.teacherNotes.trim() || examContext.pastExams.trim(),
  );

  const systemPrompt = `你是大学期末高分备考策略专家，负责对「全量知识点」进行客观的 S/A/B/C/D 应试优先级分级（只排序，不删除任何知识点）。

严格遵守证据优先顺序：
- S 级：老师明确强调会考、官方复习范围/大纲明确要求（examEvidence: "teacher_scope" 或 "syllabus"）
- A 级：历年真题反复出现、重点作业或课堂例题直接考察（examEvidence: "past_exam" 或 "homework_example"）
- B 级：课程核心定义、核心公式与主干原理（examEvidence: "slide_summary" 或 "courseware"）
- C 级：容易忽略的细节、公式适用条件、例外与易混淆点（examEvidence: "courseware" 或 "ai_inference"）
- D 级：纯背景介绍或拓展材料（examEvidence: "courseware"）

诚实约束：
- 如果用户未提供教师重点或历年真题，禁止伪造真题依据，必须在 priorityReason 中明确注明「仅基于课件结构推测（无真题/大纲佐证）」，且尽量不要随意给 S 级。
- 必须为传入的每一个 id 输出一条记录。

严格只输出 JSON：
{
  "rankings": [
    {
      "id": "传入的kp_id",
      "priorityTier": "S|A|B|C|D",
      "priorityReason": "一句话说明分级依据（引用具体真题/老师重点，或诚实注明仅课件推测）",
      "examEvidence": "teacher_scope|syllabus|past_exam|homework_example|slide_summary|ai_inference|courseware"
    }
  ]
}`;

  const kpPayload = points.map((kp) => ({
    id: kp.id,
    pageNumber: kp.pageNumber,
    category: kp.category,
    title: kp.title,
    summary: kp.summary,
  }));

  const contextBlock = hasEvidence
    ? `【教师强调重点 / 课堂录音 / 考试大纲】\n${examContext.teacherNotes.trim() || "(未提供)"}\n\n【历年真题 / 作业题 / 评分标准】\n${examContext.pastExams.trim() || "(未提供)"}`
    : "【注意：用户尚未提供教师重点、大纲或历年真题，请诚实注明仅基于课件结构推测，不要编造必考结论】";

  const raw = await callChatCompletion({
    baseUrl: settings.textBaseUrl,
    apiKey: settings.textApiKey,
    model: settings.textModel,
    reasoningEffort: settings.textReasoningEffort,
    bridgeTitle,
    bridgeSourceFile,
    bridgePageRange: formatPageRangeLabel(points.map((p) => p.pageNumber)),
    validateBridgeResponse: (text) => {
      EvidenceRankingSchema.parse(extractJsonObject(text));
    },
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `${contextBlock}\n\n【待分级知识点列表 (${points.length} 条)】\n${JSON.stringify(kpPayload, null, 2)}`,
      },
    ],
  });

  const parsed = EvidenceRankingSchema.parse(extractJsonObject(raw));
  return parsed.rankings;
}

function isSameLatinPair(target: string, support: string): boolean {
  const latin = new Set(["en", "de", "fr", "es", "other"]);
  return latin.has(target) && latin.has(support);
}

export function buildLanguageFormatInstruction(prefs: StudyLanguagePrefs): string {
  if (prefs.mode === "monolingual") {
    return `\n【语言输出规范（单语复习模式）】
- 用户当前处于「单语复习模式」：请直接严格使用原课件的主语言命制题干、选项、挖空与解析，**不要**额外附加双语逐句翻译或中英对照括号，保持题面简洁精准。`;
  }

  const targetMeta = getStudyLangMeta(prefs.targetLang);
  const supportMeta = getStudyLangMeta(prefs.supportLang);
  const sameLatin = isSameLatinPair(prefs.targetLang, prefs.supportLang);
  const optionFormat = sameLatin
    ? `<${targetMeta.shortZh}选项> || <${supportMeta.shortZh}翻译>`
    : `<${targetMeta.shortZh}选项>（<${supportMeta.shortZh}翻译>）`;
  const mcqStemFormat = sameLatin
    ? `<${targetMeta.shortZh}题干>\\n${supportMeta.cardPrefixLabel} <${supportMeta.shortZh}题干翻译>`
    : `<${targetMeta.shortZh}题干>\\n（<${supportMeta.shortZh}题干翻译>）`;

  return `\n【语言输出规范（双语学习模式：目标语=${targetMeta.nameZh}，辅助译文语=${supportMeta.nameZh}）】
- 必须严格分离「目标语」与「辅助译文语」，以适配 PlayScholar 悬浮窗的「先隐${supportMeta.shortZh}」「先隐选项」与考场沉浸模式：
  1. **选择题（mcqQuestion / mcqOptions）**：
     - \`mcqQuestion\` 格式：\`${mcqStemFormat}\`（目标语在前，辅助语译文换行在后）；
     - \`mcqOptions\` 的 4 个选项必须统一格式：\`${optionFormat}\`；
  2. **挖空卡（clozeQuestion / appliedClozeQuestion）**：
     - 第 1 行为纯 ${targetMeta.shortZh} 挖空句（含 \`{{c1::${targetMeta.shortZh}答案}}\`）；
     - 第 2 行为辅助语译文，必须以 \`${supportMeta.cardPrefixLabel}\` 开头，且用 \`____\` 占位对应每个挖空，**严禁剧透答案**；
  3. **解析（explanation）**：使用 ${supportMeta.shortZh} 清晰解释因果与陷阱，并保留关键的 ${targetMeta.shortZh} 专业术语。`;
}

/**
 * Stage 2: Generate deep exam-oriented dual-track cards (Cloze + high-distractor MCQ + spoken TTS,
 * plus applied/condition Cloze card for S/A-tier high-yield KPs),
 * with deterministic Quality Gate validation and automatic Coverage Ledger backfill for skipped KPs.
 */
export async function runStage2DualCardGeneration(
  settings: AiSettings,
  deckId: string,
  documentId: string,
  sourceTitle: string,
  points: KnowledgePointRecord[],
  examContext?: DeckExamContext,
  bridgeTitle?: string,
  langPrefs?: StudyLanguagePrefs,
  cardGenMode: CardGenMode = "dual",
  cardFormatPreset?: CardFormatPreset,
  includeAppliedCloze?: boolean,
): Promise<Stage2Result> {
  const effectiveLangPrefs = langPrefs ?? loadStudyLanguagePrefs();
  const savedPrefs = loadManualBridgePrefs();
  const wantAppliedCloze = includeAppliedCloze ?? savedPrefs.includeAppliedCloze;
  const formatMeta = getCardFormatPresetMeta(
    cardFormatPreset ?? savedPrefs.cardFormatPreset,
  );
const SELF_CONTAINED_CARD_RULE = `【复习卡组真题级难度与自包含铁律（最高优先级 · 对齐 Course Planner / Bloom C3–C5）】
1. **考试级认知难度（严禁 Bloom C1/C2 送分水题）**：
   - 绝对禁止「X 的定义是什么？」「以下哪项属于 X？」等浅层记忆复述题。
   - 目标认知层级严格瞄准 **Bloom C3（应用）、C4（分析）、C5（评价）**：每道选择题必须以 **2–3 句贴近大学期末/期中真题的工程、架构、代码、计算或业务场景**开篇，考察故障诊断、方案权衡（trade-off）、边界条件判定、反例识别或带完整条件的现场推导。
2. **严禁照抄课件原例题**：
   - **禁止**直接复述、照搬课件里的原例题场景、原代码或原数值，更禁止考「按课件例题算出来的孤立数字」。
   - 必须保留原考点的核心原理、公式与判定口径，**原创一个全新的同构变式场景、精简新代码或新数值**，真正检验学生迁移到考试陌生新题的能力。
3. **题干 100% 自包含（Self-Contained）**：
   - 学生刷题时看不到原 PPT！**严禁**任何外部指代词（"the slide's example"、"in the lecture example"、"shown in the figure/table"、"按课件例题"、"如图所示"、"表中数据"、"上述代码"）。
   - 若考察代码/计算/图表分析，必须把精简后的新代码片段、数值条件与口径前提**直接内联写进题干**，或升维考察背后的判定规则与易错边界。
4. **真题级干扰项与评分点挖空**：
   - MCQ 的 4 个选项必须长度相近、全部使用同级别课程专业术语；3 个干扰项必须分别对应真实考场常见误区（混淆相邻概念、忽略前置适用条件、半对半错的局部真命题），严禁一眼假的凑数项；explanation 需同时解释正解依据与核心干扰陷阱（｜陷阱：...）。
   - Cloze 必须采用真实考试简答/分析题口吻，将 {{c1::...}} 精准挖在评分标准的**判定规则、因果机制、公式适用前提、例外边界或关键推导步骤**，禁止只挖孤立名词。`;

  const languageRuleBlock = `\n${SELF_CONTAINED_CARD_RULE}\n${formatMeta.promptInstruction}\n${buildLanguageFormatInstruction(effectiveLangPrefs)}`;
  const exClozeQ = JSON.stringify(formatMeta.clozeExample.question);
  const exClozeA = JSON.stringify(formatMeta.clozeExample.answer);
  const exMcqQ = JSON.stringify(formatMeta.mcqExample.question);
  const exMcqOpts = JSON.stringify(formatMeta.mcqExample.options);
  const exExp = JSON.stringify(formatMeta.mcqExample.explanation);
  const pastExamHint = examContext?.pastExams?.trim()
    ? `\n参考历年真题/作业出题风格（尽量贴近真实考试难度与陷阱）：\n${examContext.pastExams.trim().slice(0, 1200)}\n`
    : "";

  const systemPrompt =
    cardGenMode === "roman_multi_trap"
      ? `你是大学期末/期中真题命题专家（擅长 I/II/III/IV 四陈述复合排雷选择题）。请为给定的每个知识点生成 1 道高难度「I/II/III/IV 复合排雷选择题（MCQ）」：
1. mcqQuestion 结构必须为：1–2 句贴近真实考试的场景引入 + 换行依次列出 4 条陈述（\`I. ...\` \`II. ...\` \`III. ...\` \`IV. ...\`），要求判断哪几条陈述正确；
2. 4 条陈述中必须有 **2–3 条真命题 + 1–2 条高迷惑度假命题**；假命题必须采用考场常见「微调偷换陷阱」（如：把约束方向写反、偷换相邻 UML 符号/术语、悄悄塞入多余条件、混淆静态/动态视图或公式口径），严禁一眼假的凑数句；
3. mcqOptions 必须为 4 个互不相同的罗马数字组合（如 \`I and II\` / \`I, II and IV\` / \`II, III and IV\` / \`I, II, III and IV\`，双语模式可保持英文罗马组合或附中文括号），且正确答案不要总落在全选；
4. explanation 必须逐条点评 \`I / II / III / IV\` 的对错并点破假命题中的陷阱词（如 \`I ✓；II ✗（陷阱：...）；III ✓；IV ✓\`）；
5. 仅生成该复合排雷选择题，不生成挖空卡。
重要：输入的每一个 knowledgePointId 都必须产出对应条目，严禁漏题！${languageRuleBlock}${pastExamHint}

严格按以下格式示例输出纯 JSON：
{
  "cards": [
    {
      "knowledgePointId": "传入的id",
      "pageNumber": 1,
      "mcqQuestion": "A team is evaluating UML notations for a booking system. Which statements are correct?\\nI. ...\\nII. ...\\nIII. ...\\nIV. ...",
      "mcqOptions": ["I and II", "I, II and IV", "II, III and IV", "I, II, III and IV"],
      "mcqCorrectIndex": 1,
      "explanation": "I ✓ ...；II ✓ ...；III ✗（陷阱：...）；IV ✓ ...",
      "commonMistake": "容易忽略 III 中偷换的关键词"
    }
  ]
}`
      : cardGenMode === "mcq_only"
      ? `你是大学高分应试出题专家。请为给定的每个知识点生成 1 道高质量「4选1 场景辨析选择题（MCQ）」：
1. mcqOptions 必须为 4 个互不相同、长度相近、贴近真实考试陷阱的干扰项，严禁送分水题；
2. explanation + commonMistake 给出精准解析与常见陷阱；
3. 仅生成选择题，不需要生成挖空卡（节省输出篇幅）。
重要：输入的每一个 knowledgePointId 都必须产出对应条目，严禁漏题！${languageRuleBlock}${pastExamHint}

严格按以下格式示例输出纯 JSON：
{
  "cards": [
    {
      "knowledgePointId": "传入的id",
      "pageNumber": 1,
      "mcqQuestion": ${exMcqQ},
      "mcqOptions": ${exMcqOpts},
      "mcqCorrectIndex": 0,
      "explanation": ${exExp},
      "commonMistake": "常见错误或易混淆点提醒"
    }
  ]
}`
      : cardGenMode === "cloze_only"
        ? `你是大学高分应试出题专家。请为给定的每个知识点生成 1 张高质量「概念/条件挖空卡（Cloze）」：
1. clozeQuestion 必须包含 {{c1::关键答案}}，优先挖核心定义、公式适用条件、例外与易漏细节，公式用 $...$；
2. explanation + commonMistake 给出精准解析与常见陷阱；
3. 仅生成挖空卡，不需要生成选择题。
重要：输入的每一个 knowledgePointId 都必须产出对应条目，严禁漏题！${languageRuleBlock}${pastExamHint}

严格按以下格式示例输出纯 JSON：
{
  "cards": [
    {
      "knowledgePointId": "传入的id",
      "pageNumber": 1,
      "clozeQuestion": ${exClozeQ},
      "clozeAnswer": ${exClozeA},
      "explanation": ${exExp},
      "commonMistake": "常见错误或易混淆点提醒"
    }
  ]
}`
        : `你是大学高分应试出题专家。请为给定的每个知识点同时生成高质量应试记忆卡：
1. 「概念/条件挖空卡」（clozeQuestion 必须包含 {{c1::关键答案}}，优先挖核心定义、公式适用条件、例外与易漏细节，公式用 $...$）；
2. 「4选1 易混淆辨析选择题」（mcqOptions 必须 4 个互不相同、长度相近、贴近真实考试陷阱的干扰项，严禁出送分水题）；
3. 「精准解析 + 常见易错点」（explanation + commonMistake）；
4. 「口语化朗读文本」（speechQuestion / speechAnswer），将公式和英文缩写转成自然口语方便语音播报；${
  wantAppliedCloze
    ? `\n5. 对于 priorityTier 为 "S" 或 "A" 的高频重点考点，额外生成一张「场景应用/条件反例挖空卡」（appliedClozeQuestion + appliedClozeAnswer），防止学生只会背定义却不会做考试应用题！`
    : ""
}
重要：输入的每一个 knowledgePointId 都必须产出对应条目，严禁漏题！${languageRuleBlock}${pastExamHint}

严格按以下格式示例输出纯 JSON：
{
  "cards": [
    {
      "knowledgePointId": "传入的id",
      "pageNumber": 1,
      "clozeQuestion": ${exClozeQ},
      "clozeAnswer": ${exClozeA},
      "mcqQuestion": ${exMcqQ},
      "mcqOptions": ${exMcqOpts},
      "mcqCorrectIndex": 0,
      "explanation": ${exExp},
      "commonMistake": "常见错误或易混淆点提醒",
      "speechQuestion": "适合直接朗读的口语问题",
      "speechAnswer": "适合直接朗读的口语答案"${
        wantAppliedCloze
          ? `,\n      "appliedClozeQuestion": "（仅 S/A 级必填）按同一出题语言格式命制的场景应用挖空题",\n      "appliedClozeAnswer": "（仅 S/A 级必填）按同一答案语言格式命制的应用题答案"`
          : ""
      }
    }
  ]
}`;

  const invokeBatch = async (batchPoints: KnowledgePointRecord[]) => {
    const payload = batchPoints.map((kp) => ({
      knowledgePointId: kp.id,
      pageNumber: kp.pageNumber,
      priorityTier: kp.priorityTier || "B",
      priorityReason: kp.priorityReason || "",
      category: kp.category,
      title: kp.title,
      summary: kp.summary,
      sourceExcerpt: kp.sourceExcerpt,
    }));

    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await callChatCompletion({
          baseUrl: settings.textBaseUrl,
          apiKey: settings.textApiKey,
          model: settings.textModel,
          bridgeTitle,
          bridgeSourceFile: sourceTitle,
          bridgePageRange: formatPageRangeLabel(batchPoints.map((p) => p.pageNumber)),
          validateBridgeResponse: (text) => {
            Stage2Schema.parse(extractJsonObject(text));
          },
          messages: [
            { role: "system", content: systemPrompt },
            {
              role: "user",
              content: `请为以下 ${batchPoints.length} 个知识点生成双轨卡片 JSON（必须全部覆盖，不可遗漏任何 knowledgePointId）：\n${JSON.stringify(payload, null, 2)}`,
            },
          ],
        });
        return Stage2Schema.parse(extractJsonObject(raw)).cards;
      } catch (err) {
        if (err instanceof Error && err.message.includes("已取消手动桥接")) {
          throw err;
        }
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };

  const kpMap = new Map(points.map((kp) => [kp.id, kp]));
  const rawItems = await invokeBatch(points);

  // Coverage Ledger: detect any KPs omitted by the LLM and run 1 targeted backfill pass
  const seenIds = new Set(rawItems.map((it) => it.knowledgePointId));
  const missingPoints = points.filter((kp) => !seenIds.has(kp.id));
  if (missingPoints.length > 0) {
    try {
      const backfilled = await invokeBatch(missingPoints);
      for (const item of backfilled) {
        if (!seenIds.has(item.knowledgePointId)) {
          rawItems.push(item);
          seenIds.add(item.knowledgePointId);
        }
      }
    } catch {
      // Keep partial results and report remaining gaps in missingKpIds
    }
  }

  const out: UpsertCardInput[] = [];
  const coveredKpIds: string[] = [];
  let qualityFixes = 0;

  for (const item of rawItems) {
    const kp = kpMap.get(item.knowledgePointId);
    const importance = kp?.importance ?? 1;
    coveredKpIds.push(item.knowledgePointId);

    const baseExp = balanceInlineLatex(item.explanation.trim());
    const mistake = item.commonMistake?.trim();
    const cleanExplanation = mistake ? `${baseExp}｜易错点：${balanceInlineLatex(mistake)}` : baseExp;

    // Track 1: Cloze card (dual or cloze_only)
    if (
      cardGenMode !== "mcq_only" &&
      cardGenMode !== "roman_multi_trap" &&
      (item.clozeQuestion.trim() || item.clozeAnswer.trim())
    ) {
      const clozeCheck = sanitizeClozeQuestion(item.clozeQuestion, item.clozeAnswer);
      if (clozeCheck.fixed) qualityFixes++;
      out.push({
        knowledgePointId: item.knowledgePointId,
        deckId,
        documentId,
        cardType: "cloze",
        pageNumber: item.pageNumber,
        sourceTitle,
        question: clozeCheck.text,
        clozeAnswer: item.clozeAnswer.trim(),
        explanation: cleanExplanation,
        speechQuestion: item.speechQuestion || clozeCheck.text,
        speechAnswer: item.speechAnswer || item.clozeAnswer,
        importance,
      });
    }

    // Track 2: 4-Choice MCQ card (dual or mcq_only)
    if (cardGenMode !== "cloze_only" && item.mcqQuestion.trim() && item.mcqOptions.length >= 2) {
      const seenOpts = new Set<string>();
      const padded = [
        item.mcqOptions[0] ?? "",
        item.mcqOptions[1] ?? "",
        item.mcqOptions[2] ?? "",
        item.mcqOptions[3] ?? "",
      ];
      const cleanOptions = padded.map((opt, idx) => {
        let trimmed = balanceInlineLatex(opt.trim() || `选项 ${String.fromCharCode(65 + idx)}`);
        if (seenOpts.has(trimmed.toLowerCase())) {
          trimmed = `${trimmed} (${idx + 1})`;
          qualityFixes++;
        }
        seenOpts.add(trimmed.toLowerCase());
        return trimmed;
      });
      const cleanMcqQuestion = balanceInlineLatex(item.mcqQuestion.trim());
      out.push({
        knowledgePointId: item.knowledgePointId,
        deckId,
        documentId,
        cardType: "mcq",
        pageNumber: item.pageNumber,
        sourceTitle,
        question: cleanMcqQuestion,
        options: cleanOptions,
        correctOptionIndex: Math.min(3, Math.max(0, item.mcqCorrectIndex)),
        explanation: cleanExplanation,
        speechQuestion: item.speechQuestion || cleanMcqQuestion,
        speechAnswer: item.speechAnswer || cleanOptions[item.mcqCorrectIndex] || "",
        importance,
      });
    }

    // Track 3 (Bonus for S/A-tier high-yield KPs in dual mode)
    if (
      cardGenMode === "dual" &&
      wantAppliedCloze &&
      (kp?.priorityTier === "S" || kp?.priorityTier === "A") &&
      item.appliedClozeQuestion?.trim() &&
      item.appliedClozeAnswer?.trim()
    ) {
      const appliedCheck = sanitizeClozeQuestion(
        item.appliedClozeQuestion,
        item.appliedClozeAnswer,
      );
      if (appliedCheck.fixed) qualityFixes++;
      out.push({
        knowledgePointId: `${item.knowledgePointId}_app`,
        deckId,
        documentId,
        cardType: "cloze",
        pageNumber: item.pageNumber,
        sourceTitle,
        question: `[应用/条件] ${appliedCheck.text}`,
        clozeAnswer: item.appliedClozeAnswer.trim(),
        explanation: cleanExplanation,
        speechQuestion: appliedCheck.text,
        speechAnswer: item.appliedClozeAnswer.trim(),
        importance: 3,
      });
    }
  }

  const coveredSet = new Set(coveredKpIds);
  const missingKpIds = points.filter((kp) => !coveredSet.has(kp.id)).map((kp) => kp.id);

  return {
    cards: out,
    coveredKpIds: Array.from(coveredSet),
    missingKpIds,
    qualityFixes,
  };
}

/**
 * Emergency Express 1-Step Pipeline: extracts KPs and generates study cards from raw slides
 * in a SINGLE AI call per batch (dramatically reduces Manual Bridge rounds).
 */
export async function runExpressOneShotPipeline(params: {
  settings: AiSettings;
  deckId: string;
  documentId: string;
  sourceTitle: string;
  pages: DocumentPageRecord[];
  examContext?: DeckExamContext;
  cardGenMode?: CardGenMode;
  cardFormatPreset?: CardFormatPreset;
  bridgeTitle?: string;
  langPrefs?: StudyLanguagePrefs;
}): Promise<{
  pageUpdates: PageAuditUpdateInput[];
  knowledgePoints: SaveKnowledgePointInput[];
  cards: UpsertCardInput[];
}> {
  const mode = params.cardGenMode ?? "dual";
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const formatMeta = getCardFormatPresetMeta(
    params.cardFormatPreset ?? loadManualBridgePrefs().cardFormatPreset,
  );
const SELF_CONTAINED_CARD_RULE = `【复习卡组真题级难度与自包含铁律（最高优先级 · 对齐 Course Planner / Bloom C3–C5）】
1. **考试级认知难度（严禁 Bloom C1/C2 送分水题）**：
   - 绝对禁止「X 的定义是什么？」「以下哪项属于 X？」等浅层记忆复述题。
   - 目标认知层级严格瞄准 **Bloom C3（应用）、C4（分析）、C5（评价）**：每道选择题必须以 **2–3 句贴近大学期末/期中真题的工程、架构、代码、计算或业务场景**开篇，考察故障诊断、方案权衡（trade-off）、边界条件判定、反例识别或带完整条件的现场推导。
2. **严禁照抄课件原例题**：
   - **禁止**直接复述、照搬课件里的原例题场景、原代码或原数值，更禁止考「按课件例题算出来的孤立数字」。
   - 必须保留原考点的核心原理、公式与判定口径，**原创一个全新的同构变式场景、精简新代码或新数值**，真正检验学生迁移到考试陌生新题的能力。
3. **题干 100% 自包含（Self-Contained）**：
   - 学生刷题时看不到原 PPT！**严禁**任何外部指代词（"the slide's example"、"in the lecture example"、"shown in the figure/table"、"按课件例题"、"如图所示"、"表中数据"、"上述代码"）。
   - 若考察代码/计算/图表分析，必须把精简后的新代码片段、数值条件与口径前提**直接内联写进题干**，或升维考察背后的判定规则与易错边界。
4. **真题级干扰项与评分点挖空**：
   - MCQ 的 4 个选项必须长度相近、全部使用同级别课程专业术语；3 个干扰项必须分别对应真实考场常见误区（混淆相邻概念、忽略前置适用条件、半对半错的局部真命题），严禁一眼假的凑数项；explanation 需同时解释正解依据与核心干扰陷阱（｜陷阱：...）。
   - Cloze 必须采用真实考试简答/分析题口吻，将 {{c1::...}} 精准挖在评分标准的**判定规则、因果机制、公式适用前提、例外边界或关键推导步骤**，禁止只挖孤立名词。`;

  const languageRuleBlock = `\n${SELF_CONTAINED_CARD_RULE}\n${formatMeta.promptInstruction}\n${buildLanguageFormatInstruction(effectiveLangPrefs)}`;
  const exClozeQ = JSON.stringify(formatMeta.clozeExample.question);
  const exClozeA = JSON.stringify(formatMeta.clozeExample.answer);
  const exMcqQ = JSON.stringify(formatMeta.mcqExample.question);
  const exMcqOpts = JSON.stringify(formatMeta.mcqExample.options);
  const exExp = JSON.stringify(formatMeta.mcqExample.explanation);
  const examNote = params.examContext?.teacherNotes?.trim()
    ? `\n【老师重点/考纲】\n${params.examContext.teacherNotes.trim().slice(0, 800)}\n`
    : "";

  const cardRule =
    mode === "roman_multi_trap"
      ? "每个考点只生成 1 道高难度「I/II/III/IV 四陈述复合排雷 MCQ」（mcqQuestion 内含 1–2 句场景 + I/II/III/IV 四条陈述，1–2 条埋入细微术语/方向/边界偷换陷阱；mcqOptions 为 4 个罗马数字组合；explanation 逐条点评 I–IV 对错与陷阱）。"
      : mode === "mcq_only"
      ? "每个考点只生成 1 道高质量 4 选 1 场景选择题（mcqQuestion + 4 个 mcqOptions + mcqCorrectIndex + explanation + commonMistake）。"
      : mode === "cloze_only"
        ? "每个考点只生成 1 张核心挖空卡（clozeQuestion 含 {{c1::...}} + clozeAnswer + explanation）。"
        : "每个考点同时生成 1 张挖空卡（clozeQuestion/clozeAnswer）+ 1 道 4 选 1 场景选择题（mcqQuestion/mcqOptions/mcqCorrectIndex）+ explanation。";

  const systemPrompt = `你是大学高分应试速通专家。请阅读以下课件页面，一步完成「逐页考点提取 + 直接制卡」：
- 覆盖每一页实质内容（封面/目录/空白页只需在 pages 中标明 pageRole）；
- ${cardRule}${languageRuleBlock}${examNote}

严格按以下格式示例输出纯 JSON：
{
  "pages": [{ "pageNumber": 1, "pageRole": "content" }],
  "items": [
    {
      "pageNumber": 1,
      "title": "考点标题",
      "category": "concept",
      "summary": "一句话要点",
      "clozeQuestion": ${exClozeQ},
      "clozeAnswer": ${exClozeA},
      "mcqQuestion": ${exMcqQ},
      "mcqOptions": ${exMcqOpts},
      "mcqCorrectIndex": 0,
      "explanation": ${exExp},
      "commonMistake": "易错陷阱"
    }
  ]
}`;

  const joined = params.pages
    .map((p) => `=== 第 ${p.pageNumber} 页 ===\n${p.rawText}`)
    .join("\n\n");

  const raw = await callChatCompletion({
    baseUrl: params.settings.textBaseUrl,
    apiKey: params.settings.textApiKey,
    model: params.settings.textModel,
    reasoningEffort: params.settings.textReasoningEffort,
    bridgeTitle: params.bridgeTitle,
    bridgeSourceFile: params.sourceTitle,
    bridgePageRange: formatPageRangeLabel(params.pages.map((p) => p.pageNumber)),
    validateBridgeResponse: (text) => {
      ExpressOneShotSchema.parse(extractJsonObject(text));
    },
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请一步提取并制卡以下 ${params.pages.length} 页课件（${params.sourceTitle}），严格输出 JSON：\n\n${joined}`,
      },
    ],
  });

  const parsed = ExpressOneShotSchema.parse(extractJsonObject(raw));
  const roleMap = new Map(parsed.pages.map((p) => [p.pageNumber, p.pageRole]));
  const pageUpdates: PageAuditUpdateInput[] = params.pages.map((p) => ({
    pageNumber: p.pageNumber,
    pageRole: roleMap.get(p.pageNumber) ?? "content",
    audited: true,
  }));

  const knowledgePoints: SaveKnowledgePointInput[] = [];
  const cards: UpsertCardInput[] = [];

  for (const item of parsed.items) {
    knowledgePoints.push({
      pageNumber: item.pageNumber,
      category: item.category || "concept",
      title: item.title.trim(),
      summary: item.summary.trim(),
      sourceExcerpt: "",
      groundingStatus: "verified",
      groundingScore: 0.9,
    });

    const baseExp = balanceInlineLatex(item.explanation.trim());
    const mistake = item.commonMistake?.trim();
    const cleanExp = mistake ? `${baseExp}｜易错点：${balanceInlineLatex(mistake)}` : baseExp;

    if (
      mode !== "mcq_only" &&
      mode !== "roman_multi_trap" &&
      (item.clozeQuestion.trim() || item.clozeAnswer.trim())
    ) {
      const clozeCheck = sanitizeClozeQuestion(item.clozeQuestion, item.clozeAnswer);
      cards.push({
        deckId: params.deckId,
        documentId: params.documentId,
        cardType: "cloze",
        pageNumber: item.pageNumber,
        sourceTitle: params.sourceTitle,
        question: clozeCheck.text,
        clozeAnswer: item.clozeAnswer.trim(),
        explanation: cleanExp,
        importance: 2,
      });
    }

    if (mode !== "cloze_only" && item.mcqQuestion.trim() && item.mcqOptions.length >= 2) {
      const padded = [
        item.mcqOptions[0] ?? "",
        item.mcqOptions[1] ?? "",
        item.mcqOptions[2] ?? "",
        item.mcqOptions[3] ?? "",
      ].map((opt, idx) => balanceInlineLatex(opt.trim() || `选项 ${String.fromCharCode(65 + idx)}`));
      cards.push({
        deckId: params.deckId,
        documentId: params.documentId,
        cardType: "mcq",
        pageNumber: item.pageNumber,
        sourceTitle: params.sourceTitle,
        question: balanceInlineLatex(item.mcqQuestion.trim()),
        options: padded,
        correctOptionIndex: Math.min(3, Math.max(0, item.mcqCorrectIndex)),
        explanation: cleanExp,
        importance: 2,
      });
    }
  }

  return { pageUpdates, knowledgePoints, cards };
}
