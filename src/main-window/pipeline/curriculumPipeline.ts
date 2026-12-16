import { z } from "zod";
import {
  balanceInlineLatex,
  callChatCompletion,
  extractBalancedJsonSlices,
  extractJsonObject,
  sanitizeClozeQuestion,
} from "../../shared/ai/llmClient";
import type {
  AiSettings,
  DocumentPageRecord,
  KnowledgePointRecord,
} from "../../shared/ipc/documents";
import {
  loadStudyLanguagePrefs,
  type StudyLanguagePrefs,
} from "../../shared/preferences/studyLanguage";
import type {
  CardType,
  CognitiveTier,
  CurriculumGroundingMode,
  CurriculumLessonKind,
  CurriculumLessonRecord,
  CurriculumScale,
  CurriculumStepRecord,
  CurriculumStepType,
  CurriculumTrack,
  OutlineLessonInput,
  OutlineModuleInput,
  SaveStepInput,
  UpsertCardInput,
} from "../../shared/types";
import { buildLanguageFormatInstruction } from "./aiPipeline";

export { extractJsonObject };

export interface CoursewarePlanResult {
  modules: OutlineModuleInput[];
  lessonKpMap: Record<string, string[]>;
}

const VALID_TIERS = new Set<CognitiveTier>(["C1", "C2", "C3", "C4", "C5"]);

const TRACK_GUIDANCE: Record<CurriculumTrack, string> = {
  intuition:
    "直觉与通俗理解路线：优先用生活类比、直观画面与因果链条建立物理/几何/概念直觉，避免一上来堆砌复杂符号。",
  engineering:
    "工程与实战应用路线：侧重实际架构、代码/算法实现、工程权衡、边界条件、性能与常见线上故障陷阱。",
  math_rigor:
    "数学推导与严谨证明路线：保留精确定义、前提假设、定理推导骨架、符号细节与反例辨析。",
};

const SCALE_GUIDANCE: Record<
  CurriculumScale,
  { moduleCountDesc: string; lessonCountDesc: string }
> = {
  quick: {
    moduleCountDesc: "2 个模块",
    lessonCountDesc: "每个模块 2-3 节标准微课（不含末尾自动串联课）",
  },
  standard: {
    moduleCountDesc: "3-4 个模块",
    lessonCountDesc: "每个模块 3 节标准微课（不含末尾自动串联课）",
  },
  deep: {
    moduleCountDesc: "5-6 个模块",
    lessonCountDesc: "每个模块 3-4 节标准微课（不含末尾自动串联课）",
  },
};

const SyllabusLessonSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1),
  subtitle: z.string().optional().default(""),
  lessonKind: z
    .string()
    .optional()
    .default("standard")
    .transform((val): CurriculumLessonKind =>
      val.trim().toLowerCase() === "module_synthesis" ? "module_synthesis" : "standard",
    ),
  estimatedMinutes: z.coerce.number().optional().default(8),
  documentId: z.string().nullable().optional(),
  pageStart: z.coerce.number().int().nullable().optional(),
  pageEnd: z.coerce.number().int().nullable().optional(),
});

const SyllabusResponseSchema = z.object({
  modules: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string().min(1),
        description: z.string().optional().default(""),
        lessons: z.array(SyllabusLessonSchema).min(1),
      }),
    )
    .min(1),
});

const CoursewarePlanResponseSchema = z.object({
  modules: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().optional().default(""),
        lessons: z
          .array(
            z.object({
              title: z.string().min(1),
              subtitle: z.string().optional().default(""),
              kpIds: z.array(z.string()).default([]),
              estimatedMinutes: z.coerce.number().optional().default(8),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

const LessonCardSchema = z.object({
  knowledgePointId: z.string().optional(),
  pageNumber: z.coerce.number().int().optional(),
  sourceTitle: z.string().optional().default(""),
  cardType: z
    .string()
    .default("mcq")
    .transform((val): CardType => (val.trim().toLowerCase() === "cloze" ? "cloze" : "mcq")),
  question: z.string().min(1),
  clozeAnswer: z.string().nullable().optional(),
  options: z.array(z.string()).nullable().optional(),
  correctOptionIndex: z.coerce.number().int().nullable().optional(),
  explanation: z.string().optional().default(""),
  speechQuestion: z.string().optional().default(""),
  speechAnswer: z.string().optional().default(""),
  importance: z.coerce.number().int().min(1).max(3).optional().default(1),
});

const LessonStepSchema = z.object({
  stepType: z.string().transform((val): CurriculumStepType => {
    const norm = val.trim().toLowerCase();
    if (
      norm === "teach" ||
      norm === "check_card" ||
      norm === "boss_card" ||
      norm === "rescue_teach"
    ) {
      return norm;
    }
    return "teach";
  }),
  cognitiveTier: z.string().optional(),
  groundingMode: z.string().optional(),
  title: z.string().optional().default(""),
  hook: z.string().optional().default(""),
  analogy: z.string().optional().default(""),
  microPrompt: z.string().optional().default(""),
  microOptions: z.array(z.string()).nullable().optional(),
  microAnswerIdx: z.coerce.number().int().nullable().optional(),
  microBridge: z.string().optional().default(""),
  bodyMarkdown: z.string().optional().default(""),
  workedExample: z.string().optional().default(""),
  keyTakeaway: z.string().optional().default(""),
  speechScript: z.string().optional().default(""),
  knowledgePointId: z.string().nullable().optional(),
  pageNumber: z.coerce.number().int().nullable().optional(),
  card: LessonCardSchema.nullable().optional(),
});

const LessonStepsResponseSchema = z.object({
  steps: z.array(LessonStepSchema).min(1),
});

const RescueResponseSchema = z.object({
  title: z.string().min(1).default("换个角度再理解一下"),
  analogy: z.string().optional().default(""),
  bodyMarkdown: z.string().min(1),
  workedExample: z.string().optional().default(""),
  keyTakeaway: z.string().optional().default(""),
  speechScript: z.string().optional().default(""),
});

function parseJsonInput(raw: string | unknown): unknown {
  return typeof raw === "string" ? extractJsonObject(raw) : raw;
}

/**
 * Strips repeated leading step icons and label prefixes (`💡`, `📌`, `🔑`, `助学铺垫:`, `课件核心:`, `核心原理:`)
 * so UI badges never double up.
 */
export function stripStepPrefix(raw: string): string {
  let prev: string;
  let curr = (raw ?? "").trimStart();
  do {
    prev = curr;
    curr = curr
      .replace(/^(?:[\s💡📌🔑]|助学铺垫\s*[:：]?|课件核心\s*[:：]?|核心原理\s*[:：]?)+/u, "")
      .trimStart();
  } while (curr !== prev);
  return curr;
}

const TEACH_MICRO_CARD_BUDGET_RULE = `
【微卡可读性与排版规范（紧凑清晰、禁止电报体硬砍字）】
- \`title\`: <= 10 words EN（自然简明中文，不生造缩略词）
- \`hook\`: **1 句通顺痛点引入**（<= 25 words EN + \`\\n（自然通顺的完整中文，约 20–45 字）\`），**严禁**自带 \`💡\` 或 \`助学铺垫：\` 前缀！
- \`analogy\`: **1 句直观类比**（<= 25 words EN + \`\\n（自然完整中文）\`），若 \`hook\` 已够直观则可留空 \`""\`
- \`microPrompt\`: **1 句短问**（<= 20 words EN + \`\\n（自然完整中文）\`）
- \`microOptions\`: 恰好 2 个短选项，每项 \`English option（自然中文）\`
- \`microBridge\`: **1 句清晰过渡**（<= 18 words EN + \`\\n（自然完整中文）\`）
- \`bodyMarkdown\`: **最多 2–3 条要点**（每条必须以 \`- \` 开头，页码 \`[P.n]\` 放在 \`- \` 之后，**严禁**写成 \`[P.n] - \` 破坏列表渲染！），**必须逐条中英对齐**，例如：
  \`- [P.16] English point 1 with key terms.\\n  （对应的自然完整中文解释 1，保留关键术语，严禁省略角色/条件）\\n- English point 2.\\n  （对应的自然完整中文解释 2）\`
  **严禁**把多条英文的中文译文合并塞在最底部一个大括号里！**严禁**自带 \`📌\`、\`课件核心：\` 或 \`核心原理：\` 前缀！（仅 \`module_synthesis\` 允许 1 张 <= 5 行的紧凑表格 + 1 个 <= 5 节点的 Mermaid 图）
- \`workedExample\`: **1 条 1–2 行紧凑推演**（<= 35 words EN + \`\\n（自然完整中文推演）\`）
- \`keyTakeaway\`: **1 句完整易记的口诀/总结**（<= 20 words EN + \`\\n（自然完整中文，严禁为了省字数把“独立准备”砍成“独立备”、把“验证闭环”砍成“验闭环”等电报体！）\`），**严禁**自带 \`🔑\` 前缀！`;

function buildTeachLanguageRule(prefs: StudyLanguagePrefs): string {
  const base = buildLanguageFormatInstruction(prefs);
  if (prefs.mode === "monolingual") {
    return base;
  }

  const isEnZh = prefs.targetLang === "en" && prefs.supportLang === "zh";
  const bilingualOrderDetail = isEnZh
    ? `
【[Teach] / [Check] / [Boss] 双语对照与自然中文铁律（目标语 EN 在前，辅助语 ZH 在后）】
- 当目标语=英文、辅助语=中文时，**每一个字段**（包括 \`title\`、\`hook\`、\`analogy\`、\`microPrompt\`、\`microOptions\`、\`microBridge\`、\`bodyMarkdown\`、\`workedExample\`、\`keyTakeaway\`、以及 \`check_card\`/\`boss_card\` 的题干与选项）都必须 **英文在前、中文译文在后**：
  - 单句字段（\`hook\` / \`analogy\` / \`workedExample\` / \`keyTakeaway\`）：\`English sentence\\n（自然通顺的完整中文译文）\`
  - 多条列表字段（\`bodyMarkdown\`）：**必须逐条一一对应**——每一条 \`- [P.n] English bullet\` 紧跟下一行 \`  （该条的完整中文解释）\`，严禁把全部中文挤在最后一大段里！
  - 中文质量硬要求：译文必须**主谓完整、语义忠实、读起来像母语老师讲课**；**严禁**机翻电报体（如“独立备”“验闭环”“核验准入”），**严禁**漏译英文中列出的核心角色、条件或对比项！
  - 选项（\`microOptions\` 与 \`options\`）：\`English option（中文译文）\`
  - 挖空（\`cloze\`）：\`[file P.n] English {{c1::term}}\\n中文：... ____ ...\`
  - \`explanation\`：用简明自然的中文解析并引用英文关键术语。
- **严禁**写成「中文在前 + (English) 在括号里」的倒装格式！`
    : `
【[Teach] / [Check] / [Boss] 双语先后铁律（目标语=${prefs.targetLang} 在前，辅助语=${prefs.supportLang} 在后）】
- 每一个 \`[Teach]\`、\`[Check]\`、\`[Boss]\` 字段都必须把**目标语放前面**、**辅助译文放后面**（列表必须逐条对齐，使用自然完整语句，严禁电报体缩略语），严禁辅助语反客为主排在前面！`;

  return `${base}${bilingualOrderDetail}`;
}

function cleanText(text: string | null | undefined): string {
  const trimmed = (text ?? "").trim();
  const stripped = stripStepPrefix(trimmed);
  return stripped ? balanceInlineLatex(stripped) : "";
}

function clampMinutes(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(2, Math.min(60, Math.round(value)));
}

function normalizeCognitiveTier(
  raw: string | undefined,
  stepType: CurriculumStepType,
): CognitiveTier {
  const norm = (raw ?? "").trim().toUpperCase() as CognitiveTier;
  if (VALID_TIERS.has(norm)) return norm;
  if (stepType === "boss_card") return "C3";
  if (stepType === "check_card") return "C2";
  return "C1";
}

function normalizeMcqOptions(rawOptions: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const base = rawOptions ?? [];
  const result: string[] = [];
  for (let i = 0; i < 4; i++) {
    let text = balanceInlineLatex((base[i] ?? "").trim() || `选项 ${String.fromCharCode(65 + i)}`);
    if (seen.has(text.toLowerCase())) {
      text = `${text} (${i + 1})`;
    }
    seen.add(text.toLowerCase());
    result.push(text);
  }
  return result;
}

function extractFirstClozeAnswer(question: string): string {
  const match = question.match(/\{\{c\d+::([^:}]+)(?:::[^}]*)?\}\}/);
  return match?.[1]?.trim() ?? "";
}

function computePageRange(
  lessons: OutlineLessonInput[],
): { pageStart: number | null; pageEnd: number | null } {
  const starts = lessons
    .map((l) => l.pageStart)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const ends = lessons
    .map((l) => l.pageEnd)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return {
    pageStart: starts.length > 0 ? Math.min(...starts) : null,
    pageEnd: ends.length > 0 ? Math.max(...ends) : null,
  };
}

function buildModuleSynthesisLesson(
  moduleTitle: string,
  lessons: OutlineLessonInput[],
  documentId?: string | null,
  id?: string,
): OutlineLessonInput {
  const { pageStart, pageEnd } = computePageRange(lessons);
  return {
    ...(id ? { id } : {}),
    title: `${moduleTitle} · 全景串联`,
    subtitle: "模块概念对比图谱与跨节综合迁移检验",
    lessonKind: "module_synthesis",
    estimatedMinutes: 6,
    documentId: documentId ?? null,
    pageStart,
    pageEnd,
  };
}

/**
 * Splits an oversized list of knowledge point IDs into balanced chunks of 3-5 items.
 */
function splitKpIdsIntoBalancedChunks(ids: string[], maxSize = 5): string[][] {
  if (ids.length <= maxSize) return ids.length > 0 ? [ids] : [];
  const numChunks = Math.ceil(ids.length / maxSize);
  const base = Math.floor(ids.length / numChunks);
  const rem = ids.length % numChunks;
  const chunks: string[][] = [];
  let offset = 0;
  for (let i = 0; i < numChunks; i++) {
    const size = base + (i < rem ? 1 : 0);
    chunks.push(ids.slice(offset, offset + size));
    offset += size;
  }
  return chunks;
}

/**
 * Shared 2-attempt LLM invocation + validation wrapper matching aiPipeline conventions.
 */
async function callAndParseJson<T>(params: {
  settings: AiSettings;
  messages: unknown[];
  parse: (raw: string) => T;
  temperature?: number;
  bridgeTitle?: string;
  allowManualBridge?: boolean;
}): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await callChatCompletion({
        baseUrl: params.settings.textBaseUrl,
        apiKey: params.settings.textApiKey,
        model: params.settings.textModel,
        reasoningEffort: params.settings.textReasoningEffort,
        temperature: params.temperature ?? 0.25,
        bridgeTitle: params.bridgeTitle,
        allowManualBridge: params.allowManualBridge,
        validateBridgeResponse: (text) => {
          params.parse(text);
        },
        messages: params.messages,
      });
      return params.parse(raw);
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
 * Parses and normalizes an AI-generated syllabus response, guaranteeing that every
 * module ends with a `module_synthesis` micro-lesson.
 */
export function parseSyllabusResponse(
  raw: string | unknown,
  options?: { documentId?: string | null },
): OutlineModuleInput[] {
  const parsed = SyllabusResponseSchema.parse(parseJsonInput(raw));
  return parsed.modules.map((mod) => {
    const modTitle = cleanText(mod.title);
    const lessons: OutlineLessonInput[] = mod.lessons.map((les) => ({
      ...(les.id?.trim() ? { id: les.id.trim() } : {}),
      title: cleanText(les.title),
      subtitle: cleanText(les.subtitle),
      lessonKind: les.lessonKind,
      estimatedMinutes: clampMinutes(
        les.estimatedMinutes,
        les.lessonKind === "module_synthesis" ? 6 : 8,
      ),
      documentId: les.documentId ?? options?.documentId ?? null,
      pageStart: les.pageStart ?? null,
      pageEnd: les.pageEnd ?? null,
    }));

    const lastLesson = lessons[lessons.length - 1];
    if (!lastLesson || lastLesson.lessonKind !== "module_synthesis") {
      lessons.push(buildModuleSynthesisLesson(modTitle, lessons, options?.documentId ?? null));
    }

    return {
      ...(mod.id?.trim() ? { id: mod.id.trim() } : {}),
      title: modTitle,
      description: cleanText(mod.description),
      lessons,
    };
  });
}

/**
 * Parses a courseware curriculum outline response, reconciles every active KP ID,
 * assigns deterministic lesson IDs (`les_cw_${mIdx}_${lIdx}`), and appends a
 * `module_synthesis` lesson at the end of every module.
 */
export function parseCoursewarePlanResponse(
  raw: string | unknown,
  points: KnowledgePointRecord[],
  documentId?: string,
): CoursewarePlanResult {
  const activePoints = [...points]
    .filter((p) => p.status !== "ignored")
    .sort((a, b) => a.pageNumber - b.pageNumber);

  if (activePoints.length === 0) {
    return { modules: [], lessonKpMap: {} };
  }

  const kpById = new Map(activePoints.map((kp) => [kp.id, kp]));
  const parsed = CoursewarePlanResponseSchema.parse(parseJsonInput(raw));
  const assigned = new Set<string>();

  interface DraftLesson {
    title: string;
    subtitle: string;
    kpIds: string[];
    estimatedMinutes: number;
  }
  interface DraftModule {
    title: string;
    description: string;
    lessons: DraftLesson[];
  }

  const draftModules: DraftModule[] = [];

  for (const mod of parsed.modules) {
    const draftLessons: DraftLesson[] = [];
    for (const les of mod.lessons) {
      const validIds: string[] = [];
      for (const kpId of les.kpIds) {
        if (kpById.has(kpId) && !assigned.has(kpId)) {
          assigned.add(kpId);
          validIds.push(kpId);
        }
      }
      if (validIds.length === 0) continue;

      const chunks = splitKpIdsIntoBalancedChunks(validIds, 5);
      chunks.forEach((chunk, chunkIdx) => {
        const suffix = chunks.length > 1 ? ` (${chunkIdx + 1}/${chunks.length})` : "";
        draftLessons.push({
          title: `${cleanText(les.title)}${suffix}`,
          subtitle: cleanText(les.subtitle),
          kpIds: chunk,
          estimatedMinutes: clampMinutes(les.estimatedMinutes, 8),
        });
      });
    }

    if (draftLessons.length > 0) {
      draftModules.push({
        title: cleanText(mod.title),
        description: cleanText(mod.description),
        lessons: draftLessons,
      });
    }
  }

  const unassigned = activePoints.filter((kp) => !assigned.has(kp.id)).map((kp) => kp.id);
  if (unassigned.length > 0) {
    const extraChunks = splitKpIdsIntoBalancedChunks(unassigned, 5);
    if (draftModules.length === 0) {
      draftModules.push({
        title: "核心知识梳理",
        description: "按页序组织的课件核心知识点",
        lessons: [],
      });
    }
    const targetMod = draftModules[draftModules.length - 1];
    extraChunks.forEach((chunk, idx) => {
      const pages = chunk.map((id) => kpById.get(id)?.pageNumber ?? 1);
      const pMin = Math.min(...pages);
      const pMax = Math.max(...pages);
      targetMod.lessons.push({
        title: `补充精讲 P.${pMin}${pMax !== pMin ? `-${pMax}` : ""}${extraChunks.length > 1 ? ` (${idx + 1})` : ""}`,
        subtitle: "未覆盖知识点顺序补全",
        kpIds: chunk,
        estimatedMinutes: 7,
      });
    });
  }

  const resolveDominantDocId = (
    kpIds: string[],
    fallback: string | null,
  ): string | null => {
    const counts = new Map<string, number>();
    for (const id of kpIds) {
      const docId = kpById.get(id)?.documentId?.trim();
      if (docId) {
        counts.set(docId, (counts.get(docId) ?? 0) + 1);
      }
    }
    let bestDoc: string | null = null;
    let bestCount = 0;
    for (const [docId, count] of counts.entries()) {
      if (count > bestCount) {
        bestDoc = docId;
        bestCount = count;
      }
    }
    return bestDoc ?? fallback;
  };

  const fallbackDocId = documentId ?? activePoints[0]?.documentId ?? null;
  const lessonKpMap: Record<string, string[]> = {};

  const modules: OutlineModuleInput[] = draftModules.map((mod, mIdx) => {
    const standardLessons: OutlineLessonInput[] = mod.lessons.map((les, lIdx) => {
      const lessonId = `les_cw_${mIdx}_${lIdx}`;
      lessonKpMap[lessonId] = les.kpIds;
      const pageNums = les.kpIds
        .map((id) => kpById.get(id)?.pageNumber)
        .filter((n): n is number => typeof n === "number");
      const pageStart = pageNums.length > 0 ? Math.min(...pageNums) : null;
      const pageEnd = pageNums.length > 0 ? Math.max(...pageNums) : null;
      const lessonDocId = resolveDominantDocId(les.kpIds, fallbackDocId);
      return {
        id: lessonId,
        title: les.title,
        subtitle: les.subtitle,
        lessonKind: "standard",
        estimatedMinutes: les.estimatedMinutes,
        documentId: lessonDocId,
        pageStart,
        pageEnd,
      };
    });

    const moduleKpIds = mod.lessons.flatMap((les) => les.kpIds);
    const moduleDocId = resolveDominantDocId(moduleKpIds, fallbackDocId);
    const synthesisId = `les_cw_${mIdx}_${standardLessons.length}`;
    const synthesisLesson = buildModuleSynthesisLesson(
      mod.title,
      standardLessons,
      moduleDocId,
      synthesisId,
    );
    lessonKpMap[synthesisId] = moduleKpIds;

    return {
      title: mod.title,
      description: mod.description,
      lessons: [...standardLessons, synthesisLesson],
    };
  });

  return { modules, lessonKpMap };
}

/**
 * Parses and sanitizes generated lesson steps (`teach` / `check_card` / `boss_card`),
 * enforcing inline LaTeX balance, valid `C1..C5` cognitive tiers, Cloze markup, and 4-option MCQ invariants.
 */
export function parseLessonStepsResponse(
  raw: string | unknown,
  context: {
    deckId: string;
    groundingMode: CurriculumGroundingMode;
    documentId?: string | null;
    defaultPageNumber?: number;
    sourceTitle?: string;
    kpLookup?: Map<string, KnowledgePointRecord>;
  },
): SaveStepInput[] {
  const parsed = LessonStepsResponseSchema.parse(parseJsonInput(raw));

  const lookupValues = context.kpLookup ? Array.from(context.kpLookup.values()) : [];

  return parsed.steps.map((step) => {
    const tier = normalizeCognitiveTier(step.cognitiveTier, step.stepType);
    const rawKpId = step.knowledgePointId?.trim() || step.card?.knowledgePointId?.trim() || null;
    let matchedKp = rawKpId ? context.kpLookup?.get(rawKpId) : undefined;
    const rawPage = step.pageNumber ?? step.card?.pageNumber ?? context.defaultPageNumber ?? null;
    if (!matchedKp && lookupValues.length > 0) {
      if (rawPage != null) {
        matchedKp =
          lookupValues.find((kp) => kp.pageNumber === rawPage) ??
          lookupValues.reduce((best, kp) =>
            Math.abs(kp.pageNumber - rawPage) < Math.abs(best.pageNumber - rawPage) ? kp : best,
          );
      } else {
        matchedKp = lookupValues[0];
      }
    }
    const kpId = matchedKp?.id ?? rawKpId;
    const resolvedDocId = matchedKp?.documentId ?? context.documentId ?? null;
    const resolvedPage =
      step.pageNumber ?? step.card?.pageNumber ?? matchedKp?.pageNumber ?? context.defaultPageNumber ?? null;

    const cleanMicroOptions =
      step.microOptions && step.microOptions.length > 0
        ? step.microOptions.map((opt) => cleanText(opt)).filter(Boolean)
        : null;
    const cleanMicroAnswerIdx =
      cleanMicroOptions &&
      cleanMicroOptions.length > 0 &&
      typeof step.microAnswerIdx === "number" &&
      Number.isFinite(step.microAnswerIdx)
        ? Math.max(0, Math.min(cleanMicroOptions.length - 1, Math.round(step.microAnswerIdx)))
        : null;

    let normalizedCard: UpsertCardInput | null = null;
    if ((step.stepType === "check_card" || step.stepType === "boss_card") && step.card) {
      const card = step.card;
      const cardPage = card.pageNumber ?? resolvedPage ?? 1;
      const cardSource = cleanText(card.sourceTitle) || context.sourceTitle || "";
      const cardExplanation = cleanText(card.explanation);

      if (card.cardType === "cloze") {
        const rawAnswer = (card.clozeAnswer ?? "").trim() || extractFirstClozeAnswer(card.question) || "核心概念";
        const sanitized = sanitizeClozeQuestion(card.question, rawAnswer);
        normalizedCard = {
          knowledgePointId: kpId ?? undefined,
          deckId: context.deckId,
          documentId: resolvedDocId,
          cardType: "cloze",
          pageNumber: cardPage,
          sourceTitle: cardSource,
          question: sanitized.text,
          clozeAnswer: balanceInlineLatex(rawAnswer),
          options: null,
          correctOptionIndex: null,
          explanation: cardExplanation,
          speechQuestion: cleanText(card.speechQuestion) || sanitized.text,
          speechAnswer: cleanText(card.speechAnswer) || rawAnswer,
          importance: card.importance ?? matchedKp?.importance ?? 1,
          cognitiveTier: tier,
        };
      } else {
        const cleanQuestion = cleanText(card.question);
        const cleanOptions = normalizeMcqOptions(card.options);
        const correctIdx = Math.max(0, Math.min(3, card.correctOptionIndex ?? 0));
        normalizedCard = {
          knowledgePointId: kpId ?? undefined,
          deckId: context.deckId,
          documentId: resolvedDocId,
          cardType: "mcq",
          pageNumber: cardPage,
          sourceTitle: cardSource,
          question: cleanQuestion,
          clozeAnswer: null,
          options: cleanOptions,
          correctOptionIndex: correctIdx,
          explanation: cardExplanation,
          speechQuestion: cleanText(card.speechQuestion) || cleanQuestion,
          speechAnswer: cleanText(card.speechAnswer) || cleanOptions[correctIdx] || "",
          importance: card.importance ?? matchedKp?.importance ?? 1,
          cognitiveTier: tier,
        };
      }
    }

    return {
      stepType: step.stepType,
      cognitiveTier: tier,
      groundingMode: context.groundingMode,
      title: cleanText(step.title),
      hook: cleanText(step.hook),
      analogy: cleanText(step.analogy),
      microPrompt: cleanText(step.microPrompt),
      microOptions: cleanMicroOptions,
      microAnswerIdx: cleanMicroAnswerIdx,
      microBridge: cleanText(step.microBridge),
      bodyMarkdown: cleanText(step.bodyMarkdown),
      workedExample: cleanText(step.workedExample),
      keyTakeaway: cleanText(step.keyTakeaway),
      speechScript: cleanText(step.speechScript),
      knowledgePointId: kpId,
      documentId: resolvedDocId,
      pageNumber: resolvedPage,
      card: normalizedCard,
    };
  });
}

/**
 * Parses and sanitizes an inline rescue explanation into a `rescue_teach` `SaveStepInput`.
 */
export function parseRescueResponse(
  raw: string | unknown,
  fallbackStep?: CurriculumStepRecord,
): SaveStepInput {
  const obj = parseJsonInput(raw);
  const candidate =
    obj && typeof obj === "object" && "step" in obj && (obj as { step?: unknown }).step
      ? (obj as { step: unknown }).step
      : obj;
  const parsed = RescueResponseSchema.parse(candidate);

  return {
    stepType: "rescue_teach",
    cognitiveTier: fallbackStep?.cognitiveTier ?? "C1",
    groundingMode: fallbackStep?.groundingMode ?? "topic",
    title: cleanText(parsed.title),
    hook: "",
    analogy: cleanText(parsed.analogy),
    microPrompt: "",
    microOptions: null,
    microAnswerIdx: null,
    microBridge: "",
    bodyMarkdown: cleanText(parsed.bodyMarkdown),
    workedExample: cleanText(parsed.workedExample),
    keyTakeaway: cleanText(parsed.keyTakeaway),
    speechScript: cleanText(parsed.speechScript) || cleanText(parsed.bodyMarkdown),
    knowledgePointId: fallbackStep?.knowledgePointId ?? null,
    documentId: fallbackStep?.documentId ?? null,
    pageNumber: fallbackStep?.pageNumber ?? null,
    card: null,
  };
}

/**
 * Plans a courseware-grounded curriculum outline by grouping active knowledge points
 * sequentially by page dependency into modules and 3-5 KP lessons, appending a
 * `module_synthesis` lesson at the end of every module.
 */
export async function runCoursewareCurriculumPlanner(params: {
  settings: AiSettings;
  deckId: string;
  documentId?: string;
  sourceTitle: string;
  points: KnowledgePointRecord[];
  track?: CurriculumTrack;
  bridgeTitle?: string;
}): Promise<CoursewarePlanResult> {
  const activePoints = [...params.points]
    .filter((p) => p.status !== "ignored")
    .sort((a, b) => a.pageNumber - b.pageNumber);

  if (activePoints.length === 0) {
    return { modules: [], lessonKpMap: {} };
  }

  const track = params.track ?? "intuition";
  const kpSummaryPayload = activePoints.map((kp) => ({
    id: kp.id,
    pageNumber: kp.pageNumber,
    priorityTier: kp.priorityTier || "B",
    category: kp.category,
    title: kp.title,
    summary: kp.summary.slice(0, 140),
  }));

  const systemPrompt = `你是擅长「先教后测、循序渐进」的大学课程架构师。请根据给定课件《${params.sourceTitle}》的知识点序列，规划结构化的学习路径大纲（Modules -> Standard Lessons）。

教学路线风格：${TRACK_GUIDANCE[track]}

编排硬性规则：
1. **页码依赖顺序**：严格尊重知识点的 pageNumber 递进顺序（先前置概念，再核心机制，后综合应用），不可打乱逻辑先修关系。
2. **微课粒度**：每节标准微课（lesson）包含 **3 到 5 个** 关联知识点 \`kpIds\`（若总知识点较少可适当合并为一节）。
3. **零遗漏**：传入的每一个 \`id\` 必须且只能出现在一节微课的 \`kpIds\` 中，不可遗漏或杜撰 ID。
4. **模块数量**：根据知识点规模划分为 2-5 个逻辑连贯的模块（Module）；系统会自动在每个模块末尾追加「全景串联」课，你只需规划标准微课即可。

严格只输出以下 JSON：
{
  "modules": [
    {
      "title": "模块标题（简洁有力）",
      "description": "模块学习目标一句话概括",
      "lessons": [
        {
          "title": "微课标题",
          "subtitle": "本节核心目标",
          "kpIds": ["kp_1", "kp_2", "kp_3"],
          "estimatedMinutes": 8
        }
      ]
    }
  ]
}`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `课件课程规划 · ${params.sourceTitle}`,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `deckId=${params.deckId}，共 ${activePoints.length} 个有效知识点，请规划大纲 JSON：\n${JSON.stringify(kpSummaryPayload, null, 2)}`,
      },
    ],
    parse: (raw) => parseCoursewarePlanResponse(raw, activePoints, params.documentId),
  });
}

/**
 * Generates an interactive dual-track micro-lesson grounded in courseware KPs and slide rawText:
 * `💡 助学铺垫` for intuitive hooks/analogies/2-option predictions, and `📌 课件核心 [P.n]`
 * for body/examples/keyTakeaway/check_card/boss_card items.
 */
export async function runCoursewareLessonGenerator(params: {
  settings: AiSettings;
  deckId: string;
  lesson: CurriculumLessonRecord;
  points: KnowledgePointRecord[];
  pages: DocumentPageRecord[];
  track?: CurriculumTrack;
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
  allowManualBridge?: boolean;
}): Promise<SaveStepInput[]> {
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);
  const track = params.track ?? "intuition";
  const isSynthesis = params.lesson.lessonKind === "module_synthesis";

  const targetPages = new Set<number>(params.points.map((p) => p.pageNumber));
  if (params.lesson.pageStart != null && params.lesson.pageEnd != null) {
    for (let p = params.lesson.pageStart; p <= params.lesson.pageEnd; p++) {
      targetPages.add(p);
    }
  }

  const relevantPages = params.pages
    .filter((pg) => targetPages.size === 0 || targetPages.has(pg.pageNumber))
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .map((pg) => ({
      pageNumber: pg.pageNumber,
      rawText: pg.rawText.slice(0, 1800),
    }));

  const kpPayload = params.points.map((kp) => ({
    id: kp.id,
    pageNumber: kp.pageNumber,
    priorityTier: kp.priorityTier || "B",
    category: kp.category,
    title: kp.title,
    summary: kp.summary,
    sourceExcerpt: kp.sourceExcerpt,
  }));

  const kpLookup = new Map(params.points.map((kp) => [kp.id, kp]));

  const structureInstruction = isSynthesis
    ? `本节为「模块全景串联课 (module_synthesis)」：
1. 先输出 1 个 \`teach\` 步骤：在 \`bodyMarkdown\` 中用 **1 张 <= 5 行的紧凑 Markdown 对比表格** 与 **1 个 <= 5 节点的 Mermaid 关系图 (\`\`\`mermaid ... \`\`\`)** 串联本模块全部核心概念，核心结论标注 \`[P.n]\`（不要加 \`📌\` 或 \`课件核心：\` 前缀）。
2. 紧接着输出 **2 个** \`boss_card\` 步骤（\`cognitiveTier\` 分别为 \`"C4"\` 和 \`"C5"\`），聚焦跨页/跨概念辨析与综合边界判断。`
    : `本节为标准互动微课（先教后测、穿插巩固）：
1. 采用「\`teach\` (2-beat) -> \`check_card\` (C1 或 C2) -> ... -> \`boss_card\` (C3 或 C4)」的交替节拍，将给定知识点自然拆分为 2-3 个教学闭环，最后以 1 个 \`boss_card\` 收尾。
2. 每个 \`teach\` 必须包含完整的 2-beat 互动字段：
   - Beat 1 铺垫：\`hook\`（1 句痛点引入）、\`analogy\`（1 句直观类比，若 hook 已够直观可为 \`""\`）、\`microPrompt\`（1 句无惩罚 2 选 1 预测短问）、\`microOptions\`（恰好 2 个短选项）、\`microAnswerIdx\`（0 或 1）、\`microBridge\`（1 句揭晓过渡）。
   - Beat 2 核心：\`bodyMarkdown\`（最多 2-3 条短 bullet）、\`workedExample\`（1-2 行紧凑推演）、\`keyTakeaway\`（1 句单行口诀）、\`speechScript\`（适合直接口语朗读的讲解稿）。`;

  const systemPrompt = `你是 PlayScholar 的双轨循证微课导师。你正在为微课《${params.lesson.title}》生成学习步骤。

教学路线风格：${TRACK_GUIDANCE[track]}

【双轨溯源铁律（必须严格遵守）】
1. **助学铺垫轨道（Beat 1）**：\`hook\`、\`analogy\`、\`microPrompt\`、\`microOptions\`、\`microBridge\` 用直观生活类比与 2 选 1 直觉预测降低门槛；**禁止**在字段开头输出 \`💡\` 或 \`助学铺垫：\`（HUD 会自动渲染图标）。
2. **课件核心轨道（Beat 2 & Check/Boss）**：\`bodyMarkdown\`、\`workedExample\`、\`keyTakeaway\` 以及所有 \`C2-C5\` 认知层级的 \`check_card\` / \`boss_card\` 必须严格忠于下方知识点与课件原文 \`rawText\`，在核心论断处标注页码 \`[P.n]\`，**严禁编造课件中不存在的定义或结论**，也**禁止**在字段开头输出 \`📌\`、\`🔑\`、\`课件核心：\` 或 \`核心原理：\`！

${structureInstruction}
${TEACH_MICRO_CARD_BUDGET_RULE}
- 数学公式请使用 \`$...$\` 并保证 \`$\` 成对闭合；挖空题必须包含 \`{{c1::答案}}\`；选择题 \`options\` 必须为 4 个互不相同且有迷惑性的选项。
${languageRuleBlock}

严格只输出以下 JSON：
{
  "steps": [
    {
      "stepType": "teach | check_card | boss_card",
      "cognitiveTier": "C1 | C2 | C3 | C4 | C5",
      "knowledgePointId": "对应的kp id（可选）",
      "pageNumber": 1,
      "title": "Short step title (<=10 words EN / <=12字)",
      "hook": "One crisp pain-point sentence (<=25 words EN)\\n（<=35字中文译文）",
      "analogy": "One crisp analogy sentence (<=25 words EN)\\n（<=35字中文译文）",
      "microPrompt": "One short prediction question? (<=20 words EN)\\n（<=30字中文问题？）",
      "microOptions": ["Short option A（短选项A）", "Short option B（短选项B）"],
      "microAnswerIdx": 0,
      "microBridge": "One short bridge sentence (<=18 words EN)\\n（<=25字中文过渡）",
      "bodyMarkdown": "- [P.n] English bullet 1\\n  （对应自然完整中文解释 1）\\n- English bullet 2\\n  （对应自然完整中文解释 2）",
      "workedExample": "[P.n] 1-2 line compact trace (<=35 words EN)\\n（<=40字中文推演）",
      "keyTakeaway": "One punchy 1-line rule (<=20 words EN)\\n（<=25字中文口诀）",
      "speechScript": "自然口语化语音讲解脚本",
      "card": {
        "knowledgePointId": "对应的kp id",
        "pageNumber": 1,
        "cardType": "cloze | mcq",
        "question": "题干（cloze 必须含 {{c1::答案}}）",
        "clozeAnswer": "cloze 答案（仅 cloze）",
        "options": ["Option A（选项A）", "Option B（选项B）", "Option C（选项C）", "Option D（选项D）"],
        "correctOptionIndex": 0,
        "explanation": "简明中文解析（引用英文关键术语）",
        "speechQuestion": "口语题干",
        "speechAnswer": "口语答案"
      }
    }
  ]
}
注意：当 \`stepType\` 为 \`"teach"\` 时，\`card\` 设为 \`null\`；当 \`stepType\` 为 \`"check_card"\` 或 \`"boss_card"\` 时，必须提供完整 \`card\`。`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `课件微课生成 · ${params.lesson.title}`,
    allowManualBridge: params.allowManualBridge,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请基于以下课件知识点与页面原文生成微课步骤 JSON：\n\n[知识点]\n${JSON.stringify(kpPayload, null, 2)}\n\n[课件页面原文]\n${JSON.stringify(relevantPages, null, 2)}`,
      },
    ],
    parse: (raw) =>
      parseLessonStepsResponse(raw, {
        deckId: params.deckId,
        groundingMode: "courseware_grounded",
        documentId: params.lesson.documentId,
        defaultPageNumber: params.lesson.pageStart ?? params.points[0]?.pageNumber ?? 1,
        sourceTitle: params.lesson.title,
        kpLookup,
      }),
  });
}

/**
 * Generates an outline syllabus for a free-form topic tailored to `track` and `scale`,
 * ensuring every module ends with a `module_synthesis` lesson.
 */
export async function runTopicSyllabusGenerator(params: {
  settings: AiSettings;
  topic: string;
  track: CurriculumTrack;
  scale: CurriculumScale;
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
}): Promise<OutlineModuleInput[]> {
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildLanguageFormatInstruction(effectiveLangPrefs);
  const scaleCfg = SCALE_GUIDANCE[params.scale];

  const systemPrompt = `你是精通认知脚手架与课程设计的领域导师。请为主题「${params.topic}」设计一套循序渐进的学习课程大纲。

学习路线：${TRACK_GUIDANCE[params.track]}
课程规模：共规划 **${scaleCfg.moduleCountDesc}**，**${scaleCfg.lessonCountDesc}**，并在每个模块末尾附加 1 节 \`lessonKind: "module_synthesis"\` 的「全景串联」复习课。
${languageRuleBlock}

严格只输出以下 JSON：
{
  "modules": [
    {
      "title": "模块标题",
      "description": "模块目标简介",
      "lessons": [
        {
          "title": "微课标题",
          "subtitle": "一句话核心问题",
          "lessonKind": "standard",
          "estimatedMinutes": 8
        },
        {
          "title": "模块标题 · 全景串联",
          "subtitle": "跨节概念对比与综合迁移",
          "lessonKind": "module_synthesis",
          "estimatedMinutes": 6
        }
      ]
    }
  ]
}`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `主题课程大纲 · ${params.topic}`,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请为主题「${params.topic}」（track=${params.track}, scale=${params.scale}）生成完整课程大纲 JSON。`,
      },
    ],
    parse: (raw) => parseSyllabusResponse(raw),
  });
}

/**
 * Generates a topic-mode micro-lesson (`standard` 2-beat teach + C1/C2/C3 cards,
 * or `module_synthesis` comparison/Mermaid table + 2 C4/C5 boss cards).
 */
export async function runTopicLessonGenerator(params: {
  settings: AiSettings;
  deckId: string;
  topic: string;
  moduleTitle: string;
  lesson: CurriculumLessonRecord;
  track: CurriculumTrack;
  scale: CurriculumScale;
  priorLessonTitles?: string[];
  siblingLessonTitles?: string[];
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
  allowManualBridge?: boolean;
}): Promise<SaveStepInput[]> {
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);
  const isSynthesis = params.lesson.lessonKind === "module_synthesis";

  const priorBlock =
    params.priorLessonTitles && params.priorLessonTitles.length > 0
      ? `\n学生已完成的前置课程：${params.priorLessonTitles.join(" -> ")}（可自然衔接，无需重复已学基础）。`
      : "";
  const siblingBlock =
    params.siblingLessonTitles && params.siblingLessonTitles.length > 0
      ? `\n本模块包含的子课：${params.siblingLessonTitles.join("、")}。`
      : "";

  const modeInstruction = isSynthesis
    ? `本节为「模块全景串联微课 (module_synthesis)」：
1. 生成 1 个 \`teach\`（\`cognitiveTier: "C4"\`）：\`bodyMarkdown\` 必须包含 **1 张 <= 5 行的紧凑概念对比 Markdown 表格**与 **1 个 <= 5 节点的知识关联 Mermaid 图（\`\`\`mermaid ... \`\`\`）**，横跨本模块各子课，提炼易混边界与适用条件。
2. 生成 **2 个** \`boss_card\` 步骤（\`cognitiveTier\` 分别为 \`"C4"\` 和 \`"C5"\`），跨越多节子课概念进行迁移判断与综合辨析，严禁只考单一名词定义。`
    : `本节为标准互动微课：
1. 采用「\`teach\` (2-beat) -> \`check_card\` (C1/C2) -> \`teach\` (2-beat) -> \`check_card\` (C2) -> \`boss_card\` (C3)」节奏（共 4-6 步，视知识点紧凑度而定）。
2. 每个 \`teach\` 必须完整包含 2-beat 字段：
   - Beat 1 铺垫：\`hook\`、\`analogy\`（可为 \`""\`）、\`microPrompt\`（2 选 1 预测思考）、\`microOptions\`（2 个短选项）、\`microAnswerIdx\`（0 或 1）、\`microBridge\`；
   - Beat 2 核心：\`bodyMarkdown\`（最多 2-3 条短 bullet）、\`workedExample\`（1-2 行紧凑推演）、\`keyTakeaway\`（1 句单行口诀）、\`speechScript\`。
   - **禁止**在字段开头输出 \`💡\`、\`📌\`、\`🔑\`、\`助学铺垫：\`、\`课件核心：\` 或 \`核心原理：\` 前缀（HUD 会自动渲染图标）。
3. 卡片认知层级依次递增：\`check_card\` 使用 \`C1\`/\`C2\`，末尾 \`boss_card\` 使用 \`C3\`（场景应用/条件反例）。`;

  const systemPrompt = `你是 PlayScholar 的互动微课名师，正在为主题课程「${params.topic}」的模块「${params.moduleTitle}」编写微课《${params.lesson.title}》（副标题：${params.lesson.subtitle || "无"}）。

教学路线：${TRACK_GUIDANCE[params.track]}（课程深度：${params.scale}）${priorBlock}${siblingBlock}

${modeInstruction}
${TEACH_MICRO_CARD_BUDGET_RULE}
- 数学公式使用 \`$...$\` 并保证 \`$\` 闭合；Cloze 挖空必须包含 \`{{c1::答案}}\`；MCQ 必须 4 个互不相同选项。
${languageRuleBlock}

严格只输出以下 JSON：
{
  "steps": [
    {
      "stepType": "teach | check_card | boss_card",
      "cognitiveTier": "C1 | C2 | C3 | C4 | C5",
      "title": "Short title (<=10 words EN / <=12字)",
      "hook": "1 crisp sentence (<=25 words EN)\\n（<=35字中文）",
      "analogy": "1 crisp sentence (<=25 words EN)\\n（<=35字中文）",
      "microPrompt": "1 short question? (<=20 words EN)\\n（<=30字中文？）",
      "microOptions": ["Short option A（短选项A）", "Short option B（短选项B）"],
      "microAnswerIdx": 0,
      "microBridge": "1 short sentence (<=18 words EN)\\n（<=25字中文）",
      "bodyMarkdown": "- Short bullet 1\\n- Short bullet 2\\n（<=65 words EN total）",
      "workedExample": "1-2 line trace (<=35 words EN)\\n（<=40字中文）",
      "keyTakeaway": "1-line rule (<=20 words EN)\\n（<=25字中文）",
      "speechScript": "自然口语讲解脚本",
      "card": null
    }
  ]
}
当 \`stepType\` 为 \`"check_card"\` 或 \`"boss_card"\` 时，\`card\` 必须为完整对象（\`cardType\`, \`question\`, \`clozeAnswer\` 或 \`options\`+\`correctOptionIndex\`, \`explanation\`, \`speechQuestion\`, \`speechAnswer\`）。`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `主题微课生成 · ${params.lesson.title}`,
    allowManualBridge: params.allowManualBridge,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请生成微课《${params.lesson.title}》（lessonKind=${params.lesson.lessonKind}）的完整步骤 JSON。`,
      },
    ],
    parse: (raw) =>
      parseLessonStepsResponse(raw, {
        deckId: params.deckId,
        groundingMode: "topic",
        sourceTitle: params.lesson.title,
      }),
  });
}

function stepRecordToSaveStepInput(
  step: CurriculumStepRecord,
  deckId: string,
): SaveStepInput {
  let cardInput: UpsertCardInput | null = null;
  if (step.card) {
    const c = step.card;
    cardInput = {
      id: c.id,
      knowledgePointId: c.knowledgePointId,
      deckId: c.deckId || deckId,
      documentId: c.documentId ?? step.documentId ?? null,
      cardType: c.cardType,
      pageNumber: c.pageNumber,
      sourceTitle: c.sourceTitle,
      question: c.question,
      clozeAnswer: c.clozeAnswer,
      options: c.options,
      correctOptionIndex: c.correctOptionIndex,
      explanation: c.explanation,
      speechQuestion: c.speechQuestion,
      speechAnswer: c.speechAnswer,
      importance: c.importance,
      lessonId: c.lessonId,
      cognitiveTier: c.cognitiveTier ?? step.cognitiveTier,
      curriculumLocked: c.curriculumLocked,
      curriculumRetired: c.curriculumRetired,
      stepOrder: c.stepOrder,
    };
  }

  return {
    id: step.id,
    stepType: step.stepType,
    cognitiveTier: step.cognitiveTier,
    groundingMode: step.groundingMode,
    title: step.title,
    hook: step.hook,
    analogy: step.analogy,
    microPrompt: step.microPrompt,
    microOptions: step.microOptions,
    microAnswerIdx: step.microAnswerIdx,
    microBridge: step.microBridge,
    bodyMarkdown: step.bodyMarkdown,
    workedExample: step.workedExample,
    keyTakeaway: step.keyTakeaway,
    speechScript: step.speechScript,
    knowledgePointId: step.knowledgePointId,
    documentId: step.documentId,
    pageNumber: step.pageNumber,
    card: cardInput,
  };
}

/**
 * Synthesizes 1-2 introductory `teach` steps at the start of a retrofitted deck's lesson
 * based on its existing cards, returning `[...teachSteps, ...existingCardSteps]`.
 */
export async function runSynthesizeTeachStepsForLesson(params: {
  settings: AiSettings;
  deckId: string;
  lesson: CurriculumLessonRecord;
  existingSteps: CurriculumStepRecord[];
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
}): Promise<SaveStepInput[]> {
  const existingCardSteps = params.existingSteps
    .filter((s) => s.stepType === "check_card" || s.stepType === "boss_card")
    .map((s) => stepRecordToSaveStepInput(s, params.deckId));

  const cardSummaries = params.existingSteps
    .filter((s) => s.card !== null)
    .map((s, idx) => ({
      index: idx + 1,
      cardType: s.card!.cardType,
      question: s.card!.question,
      answer:
        s.card!.cardType === "cloze"
          ? s.card!.clozeAnswer
          : s.card!.options?.[s.card!.correctOptionIndex ?? 0] ?? "",
      explanation: s.card!.explanation,
    }));

  if (cardSummaries.length === 0) {
    return existingCardSteps;
  }

  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);

  const systemPrompt = `你是 PlayScholar 的教材编排专家。当前有一节从旧题库改造（Retrofit）的微课《${params.lesson.title}》，它已有测验卡片但缺少前置讲解。
请阅读这些测验卡片，为本节反推并撰写 **1 到 2 个**精炼的 \`teach\` 前置教学步骤，帮助学生在做这些卡片之前先建立直觉与核心框架（不要直接泄露卡片原题答案，而是讲清底层原理与判断方法）。

每个 \`teach\` 步骤需包含 2-beat 互动字段（\`hook\`, \`analogy\`, \`microPrompt\`, \`microOptions\` 2项, \`microAnswerIdx\`, \`microBridge\`, \`bodyMarkdown\`, \`workedExample\`, \`keyTakeaway\`, \`speechScript\`），且**禁止**在字段开头输出 \`💡\`、\`📌\`、\`🔑\`、\`助学铺垫：\`、\`课件核心：\` 或 \`核心原理：\` 前缀。
${TEACH_MICRO_CARD_BUDGET_RULE}
${languageRuleBlock}

严格只输出 JSON：
{
  "steps": [
    {
      "stepType": "teach",
      "cognitiveTier": "C1",
      "title": "Short title (<=10 words EN / <=12字)",
      "hook": "1 crisp sentence (<=25 words EN)\\n（<=35字中文）",
      "analogy": "1 crisp analogy (<=25 words EN)\\n（<=35字中文）",
      "microPrompt": "1 short question? (<=20 words EN)\\n（<=30字中文？）",
      "microOptions": ["Short option A（短选项A）", "Short option B（短选项B）"],
      "microAnswerIdx": 0,
      "microBridge": "1 short bridge (<=18 words EN)\\n（<=25字中文）",
      "bodyMarkdown": "- Short bullet 1\\n- Short bullet 2\\n（<=65 words EN total）",
      "workedExample": "1-2 line trace (<=35 words EN)\\n（<=40字中文）",
      "keyTakeaway": "1-line rule (<=20 words EN)\\n（<=25字中文）",
      "speechScript": "口语讲解",
      "card": null
    }
  ]
}`;

  const groundingMode: CurriculumGroundingMode = params.lesson.documentId
    ? "courseware_grounded"
    : "topic";

  const synthesized = await callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `补全微课前置讲解 · ${params.lesson.title}`,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请基于以下 ${cardSummaries.length} 张已有卡片生成 1-2 个 teach 前置步骤：\n${JSON.stringify(cardSummaries, null, 2)}`,
      },
    ],
    parse: (raw) => {
      const steps = parseLessonStepsResponse(raw, {
        deckId: params.deckId,
        groundingMode,
        documentId: params.lesson.documentId,
        defaultPageNumber: params.lesson.pageStart ?? undefined,
        sourceTitle: params.lesson.title,
      })
        .filter((s) => s.stepType === "teach")
        .slice(0, 2);
      if (steps.length === 0) {
        throw new Error("AI response did not include at least one teach step.");
      }
      return steps;
    },
  });

  return [...synthesized, ...existingCardSteps];
}

/**
 * Generates an inline empathetic `rescue_teach` step when a learner gets stuck on a step.
 */
export async function runInlineStepRescue(params: {
  settings: AiSettings;
  step: CurriculumStepRecord;
  mode: "simpler" | "prerequisite" | "custom";
  customQuestion?: string;
  langPrefs?: StudyLanguagePrefs;
}): Promise<SaveStepInput> {
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);

  const modePrompt: Record<"simpler" | "prerequisite" | "custom", string> = {
    simpler: "请用最通俗的语言、大白话和日常类比重新拆解这一步，去掉一切不必要的术语压迫感。",
    prerequisite: "请退后一步，快速补齐理解这一步最关键的 1-2 个前置基础概念，再无缝接回当前问题。",
    custom: `请直接、精准地解答学生的具体追问：「${(params.customQuestion ?? "").trim() || "这一步的核心逻辑没看懂"}」。`,
  };

  const contextSnapshot = {
    stepType: params.step.stepType,
    title: params.step.title,
    bodyMarkdown: params.step.bodyMarkdown.slice(0, 900),
    keyTakeaway: params.step.keyTakeaway,
    cardQuestion: params.step.card?.question ?? "",
    cardExplanation: params.step.card?.explanation ?? "",
  };

  const systemPrompt = `你是耐心且充满同理心的 PlayScholar 随身助教。学生在学习当前步骤时卡住了。
急救模式：${modePrompt[params.mode]}

要求：
1. 简短清晰、直击卡点，给出「换个角度的理解 + 一个小例子 + 一句话记忆锚点」；严格控制字数（\`title\` <= 10 words / 12字；\`analogy\` 1 句 <= 25 words；\`bodyMarkdown\` 最多 2–3 条短 bullet <= 65 words；\`workedExample\` 1–2 行 <= 35 words；\`keyTakeaway\` 1 句 <= 20 words），**禁止**在字段开头输出 \`💡\`、\`📌\`、\`🔑\` 等前缀。
2. 数学公式用 \`$...$\` 并保证成对闭合。
${languageRuleBlock}

严格只输出以下 JSON：
{
  "title": "Short rescue title",
  "analogy": "1 crisp analogy (<=25 words EN)\\n（<=35字中文）",
  "bodyMarkdown": "- Short bullet 1\\n- Short bullet 2\\n（<=65 words EN total）",
  "workedExample": "1-2 line trace (<=35 words EN)\\n（<=40字中文）",
  "keyTakeaway": "1-line anchor (<=20 words EN)\\n（<=25字中文）",
  "speechScript": "温柔清晰的口语讲解稿"
}`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: `步骤卡点急救 · ${params.step.title || "当前步骤"}`,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `当前步骤上下文：\n${JSON.stringify(contextSnapshot, null, 2)}`,
      },
    ],
    parse: (raw) => parseRescueResponse(raw, params.step),
  });
}

export interface BatchLessonTarget {
  lesson: CurriculumLessonRecord;
  moduleTitle: string;
  points: KnowledgePointRecord[];
  pages: DocumentPageRecord[];
}

const BatchLessonsResponseSchema = z.object({
  lessons: z
    .array(
      z.object({
        lessonId: z.string().optional().default(""),
        title: z.string().optional().default(""),
        steps: z.array(z.unknown()).min(1),
      }),
    )
    .min(1),
});

function isLessonLikeObject(val: unknown): val is Record<string, unknown> {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    !Array.isArray(val) &&
    Array.isArray((val as Record<string, unknown>).steps) &&
    ((val as Record<string, unknown>).steps as unknown[]).length > 0
  );
}

function isStepLikeObject(val: unknown): boolean {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  return typeof rec.stepType === "string" || typeof rec.bodyMarkdown === "string" || Boolean(rec.card);
}

function coerceLessonsFromObject(obj: unknown, depth = 0): unknown[] | null {
  if (depth > 3 || !obj) return null;
  if (Array.isArray(obj)) {
    if (obj.some(isLessonLikeObject)) return obj.filter(isLessonLikeObject);
    if (obj.length > 0 && obj.every(isStepLikeObject)) return [{ steps: obj }];
    return null;
  }
  if (typeof obj !== "object") return null;

  const rec = obj as Record<string, unknown>;
  for (const key of ["lessons", "microLessons", "micro_lessons", "batch", "items"]) {
    if (Array.isArray(rec[key])) {
      const coerced = coerceLessonsFromObject(rec[key], depth + 1);
      if (coerced && coerced.length > 0) return coerced;
    }
  }
  if (Array.isArray(rec.modules)) {
    const flattened: unknown[] = [];
    for (const mod of rec.modules) {
      if (mod && typeof mod === "object" && Array.isArray((mod as Record<string, unknown>).lessons)) {
        flattened.push(...((mod as Record<string, unknown>).lessons as unknown[]));
      }
    }
    if (flattened.length > 0) return flattened;
  }
  for (const wrapperKey of ["data", "result", "output", "response"]) {
    if (rec[wrapperKey] && typeof rec[wrapperKey] === "object") {
      const nested = coerceLessonsFromObject(rec[wrapperKey], depth + 1);
      if (nested && nested.length > 0) return nested;
    }
  }
  if (isLessonLikeObject(rec)) {
    return [rec];
  }

  // Keyed map: { "les_cw_2_15": { title?, steps: [...] }, ... }
  const keyedLessons: unknown[] = [];
  for (const [k, v] of Object.entries(rec)) {
    if (isLessonLikeObject(v)) {
      keyedLessons.push({ lessonId: (v.lessonId as string | undefined) || k, ...v });
    } else if (Array.isArray(v) && v.length > 0 && v.every(isStepLikeObject)) {
      keyedLessons.push({ lessonId: k, steps: v });
    }
  }
  if (keyedLessons.length > 0) return keyedLessons;

  return null;
}

function tryParseBatchRaw(rawText: string): { lessons: unknown[] } {
  const trimmed = rawText.trim();
  const candidates: string[] = [];
  const outerFence = trimmed.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  if (outerFence) candidates.push(outerFence[1].trim());
  candidates.push(trimmed);

  // 1. Check for top-level JSON array `[ { lessonId, steps }, ... ]` first
  for (const candidate of candidates) {
    const arrStart = candidate.indexOf("[");
    const objStart = candidate.indexOf("{");
    if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
      const arrEnd = candidate.lastIndexOf("]");
      if (arrEnd > arrStart) {
        try {
          const parsedArr = JSON.parse(candidate.slice(arrStart, arrEnd + 1));
          const coerced = coerceLessonsFromObject(parsedArr);
          if (coerced && coerced.length > 0) {
            return { lessons: coerced };
          }
        } catch {
          // fall through to balanced slice scanner below
        }
      }
    }
  }

  // 2. Scan all balanced top-level `{ ... }` slices (recovers multiple concatenated lesson objects
  //    or completed lessons inside a bare array that had trailing text)
  for (const candidate of candidates) {
    const slices = extractBalancedJsonSlices(candidate);
    if (slices.length > 1) {
      const recovered: unknown[] = [];
      for (const slice of slices) {
        try {
          const parsed = JSON.parse(slice);
          const coerced = coerceLessonsFromObject(parsed);
          if (coerced && coerced.length > 0) {
            recovered.push(...coerced);
          }
        } catch {
          // ignore unparseable slices
        }
      }
      if (recovered.length > 0) {
        return { lessons: recovered };
      }
    }
  }

  // 3. Standard single JSON object extraction + flexible key coercion
  const extracted = extractJsonObject(rawText);
  const coerced = coerceLessonsFromObject(extracted);
  if (coerced && coerced.length > 0) {
    return { lessons: coerced };
  }

  const keys =
    extracted && typeof extracted === "object" && !Array.isArray(extracted)
      ? Object.keys(extracted as Record<string, unknown>).slice(0, 8).join(", ")
      : typeof extracted;
  throw new Error(`批量微课 JSON 缺少 lessons 数组（实际顶层字段：${keys || "空"}）。`);
}

/**
 * Parses a batched multi-lesson JSON response `{ lessons: [{ lessonId, steps }] }`
 * (as well as bare JSON arrays, concatenated lesson objects, `modules` wrappers,
 * or lessonId-keyed maps) into a map of `lessonId -> SaveStepInput[]`.
 */
export function parseBatchLessonsResponse(
  rawText: string,
  deckId: string,
  targets: BatchLessonTarget[],
): Map<string, SaveStepInput[]> {
  const normalized = tryParseBatchRaw(rawText);
  const parsed = BatchLessonsResponseSchema.parse(normalized);
  const result = new Map<string, SaveStepInput[]>();
  const targetById = new Map(targets.map((t) => [t.lesson.id, t]));
  const usedIds = new Set<string>();

  for (let i = 0; i < parsed.lessons.length; i++) {
    const item = parsed.lessons[i];
    let target = item.lessonId ? targetById.get(item.lessonId) : undefined;
    if (!target && item.title) {
      const lower = item.title.trim().toLowerCase();
      target = targets.find(
        (t) => !usedIds.has(t.lesson.id) && t.lesson.title.trim().toLowerCase() === lower,
      );
    }
    if (!target) {
      target = targets[i] && !usedIds.has(targets[i].lesson.id)
        ? targets[i]
        : targets.find((t) => !usedIds.has(t.lesson.id));
    }
    if (!target) continue;

    usedIds.add(target.lesson.id);
    const kpLookup = new Map(target.points.map((kp) => [kp.id, kp]));
    const steps = parseLessonStepsResponse(JSON.stringify({ steps: item.steps }), {
      deckId,
      groundingMode: target.points.length > 0 ? "courseware_grounded" : "topic",
      documentId: target.lesson.documentId,
      defaultPageNumber: target.lesson.pageStart ?? target.points[0]?.pageNumber ?? 1,
      sourceTitle: target.lesson.title,
      kpLookup,
    });
    if (steps.length > 0) {
      result.set(target.lesson.id, steps);
    }
  }

  if (result.size === 0) {
    throw new Error("批量微课 JSON 未能解析出有效步骤，请检查 lessons 数组格式。");
  }
  return result;
}

/**
 * Generates steps for multiple micro-lessons in a SINGLE AI call (or single Manual Bridge paste).
 * Dramatically speeds up generating a whole module or multiple lessons at once.
 */
export async function runBatchLessonsGenerator(params: {
  settings: AiSettings;
  deckId: string;
  topic: string;
  targets: BatchLessonTarget[];
  track?: CurriculumTrack;
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
  allowManualBridge?: boolean;
}): Promise<Map<string, SaveStepInput[]>> {
  if (params.targets.length === 0) return new Map();

  // If only 1 lesson, reuse the dedicated single-lesson generator for maximum depth
  if (params.targets.length === 1) {
    const only = params.targets[0];
    const steps =
      only.points.length > 0
        ? await runCoursewareLessonGenerator({
            settings: params.settings,
            deckId: params.deckId,
            lesson: only.lesson,
            points: only.points,
            pages: only.pages,
            track: params.track,
            langPrefs: params.langPrefs,
            bridgeTitle: params.bridgeTitle,
            allowManualBridge: params.allowManualBridge,
          })
        : await runTopicLessonGenerator({
            settings: params.settings,
            deckId: params.deckId,
            topic: params.topic,
            moduleTitle: only.moduleTitle,
            lesson: only.lesson,
            track: params.track ?? "intuition",
            scale: "standard",
            langPrefs: params.langPrefs,
            bridgeTitle: params.bridgeTitle,
            allowManualBridge: params.allowManualBridge,
          });
    return new Map([[only.lesson.id, steps]]);
  }

  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);
  const track = params.track ?? "intuition";

  const lessonsPayload = params.targets.map((t) => {
    const targetPages = new Set<number>(t.points.map((p) => p.pageNumber));
    if (t.lesson.pageStart != null && t.lesson.pageEnd != null) {
      for (let p = t.lesson.pageStart; p <= t.lesson.pageEnd; p++) targetPages.add(p);
    }
    const pageSnippets = t.pages
      .filter((pg) => targetPages.size === 0 || targetPages.has(pg.pageNumber))
      .sort((a, b) => a.pageNumber - b.pageNumber)
      .slice(0, 6)
      .map((pg) => ({
        pageNumber: pg.pageNumber,
        rawText: pg.rawText.slice(0, 750),
      }));

    return {
      lessonId: t.lesson.id,
      moduleTitle: t.moduleTitle,
      title: t.lesson.title,
      subtitle: t.lesson.subtitle,
      lessonKind: t.lesson.lessonKind,
      pageRange:
        t.lesson.pageStart != null
          ? `P.${t.lesson.pageStart}${t.lesson.pageEnd && t.lesson.pageEnd !== t.lesson.pageStart ? `-${t.lesson.pageEnd}` : ""}`
          : "",
      knowledgePoints: t.points.slice(0, 8).map((kp) => ({
        id: kp.id,
        pageNumber: kp.pageNumber,
        priorityTier: kp.priorityTier || "B",
        title: kp.title,
        summary: kp.summary,
        sourceExcerpt: kp.sourceExcerpt.slice(0, 260),
      })),
      pageSnippets,
    };
  });

  const systemPrompt = `你是 PlayScholar 的批量微课引擎。请一次性为下方给定的 **${params.targets.length} 节微课** 分别生成精炼高质的学习步骤！

教学路线风格：${TRACK_GUIDANCE[track]}

【批量微课生成规则】
1. 必须严格按原 \`lessonId\` 为每一节微课输出对应的 \`steps\` 数组，**严禁漏掉任何一节微课**。
2. 每节标准微课 (\`standard\`) 生成 **3–4 个紧凑步骤**：\`teach\` (含 Beat 1 类比铺垫 + Beat 2 核心要点) -> \`check_card\` (4选1选择题或挖空) -> \`boss_card\` (综合辨析题)。
3. 模块全景串联课 (\`module_synthesis\`) 生成 **1 个 \`teach\`**（含紧凑对比表）+ **1–2 个 \`boss_card\`**。
4. 若某节课提供了 \`knowledgePoints\` 与 \`pageSnippets\`，核心结论必须忠于课件原文并标注 \`[P.n]\`；禁止在字段开头输出 \`💡\`、\`📌\`、\`🔑\` 等前缀。
${TEACH_MICRO_CARD_BUDGET_RULE}
- 数学公式使用 \`$...$\` 并成对闭合；挖空题必须含 \`{{c1::答案}}\`；选择题 \`options\` 必须为 4 个互不相同选项。
${languageRuleBlock}

严格只输出以下 JSON：
{
  "lessons": [
    {
      "lessonId": "原样复制输入中的 lessonId",
      "title": "微课标题",
      "steps": [
        {
          "stepType": "teach | check_card | boss_card",
          "cognitiveTier": "C1 | C2 | C3 | C4 | C5",
          "knowledgePointId": "对应kp id（可选）",
          "pageNumber": 1,
          "title": "Short step title",
          "hook": "1 crisp pain-point sentence",
          "analogy": "1 crisp analogy sentence",
          "microPrompt": "1 short 2-choice prediction question?",
          "microOptions": ["Option A", "Option B"],
          "microAnswerIdx": 0,
          "microBridge": "1 short bridge sentence",
          "bodyMarkdown": "- [P.n] English bullet 1\\n  （对应自然完整中文解释 1）\\n- English bullet 2\\n  （对应自然完整中文解释 2）",
          "workedExample": "[P.n] 1-2 line compact trace",
          "keyTakeaway": "1-line rule",
          "speechScript": "自然口语讲解稿",
          "card": null
        }
      ]
    }
  ]
}
注意：\`stepType\` 为 \`"teach"\` 时 \`card\` 设为 \`null\`；为 \`"check_card"\` 或 \`"boss_card"\` 时 \`card\` 必须提供完整 \`cardType/question/options/correctOptionIndex/clozeAnswer/explanation\`。`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle:
      params.bridgeTitle ??
      `⚡ 批量微课打包生成（${params.targets.length} 节 · ${params.targets[0].moduleTitle}）`,
    allowManualBridge: params.allowManualBridge,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `课程主题：${params.topic}\n\n请一次性为以下 ${params.targets.length} 节微课生成 JSON：\n${JSON.stringify(lessonsPayload, null, 2)}`,
      },
    ],
    parse: (raw) => parseBatchLessonsResponse(raw, params.deckId, params.targets),
  });
}

/**
 * Zero-AI instant shortcut: builds playable `teach` + `check_card` micro-lesson steps
 * locally from already-audited courseware knowledge points in < 100ms.
 */
export function buildInstantLocalLessonSteps(params: {
  deckId: string;
  lesson: CurriculumLessonRecord;
  points: KnowledgePointRecord[];
}): SaveStepInput[] {
  const usable = params.points.filter((kp) => kp.status !== "ignored");
  const steps: SaveStepInput[] = [];

  if (usable.length === 0) {
    steps.push({
      stepType: "teach",
      cognitiveTier: "C1",
      groundingMode: "courseware_grounded",
      title: params.lesson.title,
      hook: params.lesson.subtitle || `快速掌握「${params.lesson.title}」核心概念。`,
      bodyMarkdown: `- 本节微课范围：${params.lesson.title}${params.lesson.pageStart != null ? ` [P.${params.lesson.pageStart}${params.lesson.pageEnd && params.lesson.pageEnd !== params.lesson.pageStart ? `-P.${params.lesson.pageEnd}` : ""}]` : ""}\n- 可随时点击单课重新用 AI 深度精讲。`,
      keyTakeaway: params.lesson.title,
      speechScript: params.lesson.title,
      documentId: params.lesson.documentId,
      pageNumber: params.lesson.pageStart ?? 1,
    });
    return steps;
  }

  for (let i = 0; i < usable.length; i++) {
    const kp = usable[i];
    const pageTag = kp.pageNumber > 0 ? `[P.${kp.pageNumber}] ` : "";
    const summaryText = (kp.summary || kp.sourceExcerpt || kp.title).trim();
    const excerptText = (kp.sourceExcerpt || "").trim();

    steps.push({
      stepType: "teach",
      cognitiveTier: i === 0 ? "C1" : "C2",
      groundingMode: "courseware_grounded",
      title: kp.title,
      hook: `${pageTag}核心考点：${kp.title}`,
      bodyMarkdown: `${pageTag}${summaryText}`,
      workedExample: excerptText && excerptText !== summaryText ? `${pageTag}${excerptText.slice(0, 260)}` : "",
      keyTakeaway: `${pageTag}${kp.title}`,
      speechScript: `${kp.title}。${summaryText.slice(0, 160)}`,
      knowledgePointId: kp.id,
      documentId: kp.documentId || params.lesson.documentId,
      pageNumber: kp.pageNumber || params.lesson.pageStart || 1,
    });

    const isLast = i === usable.length - 1;
    const clozeQuestion = `${pageTag}根据课件，核心概念 {{c1::${kp.title}}} 的关键要点是：\n${summaryText.slice(0, 220)}`;
    steps.push({
      stepType: isLast && usable.length >= 2 ? "boss_card" : "check_card",
      cognitiveTier: isLast && usable.length >= 2 ? "C3" : "C2",
      groundingMode: "courseware_grounded",
      title: `${isLast && usable.length >= 2 ? "综合检验" : "随堂快测"} · ${kp.title}`,
      knowledgePointId: kp.id,
      documentId: kp.documentId || params.lesson.documentId,
      pageNumber: kp.pageNumber || params.lesson.pageStart || 1,
      card: {
        deckId: params.deckId,
        documentId: kp.documentId || params.lesson.documentId,
        knowledgePointId: kp.id,
        sourceTitle: params.lesson.title,
        pageNumber: kp.pageNumber || params.lesson.pageStart || 1,
        cardType: "cloze",
        question: clozeQuestion,
        clozeAnswer: kp.title,
        options: null,
        correctOptionIndex: null,
        explanation: `${pageTag}${summaryText}`,
        speechQuestion: `请回忆课件第 ${kp.pageNumber || 1} 页的核心概念：${summaryText.slice(0, 80)}`,
        speechAnswer: kp.title,
        importance: kp.priorityTier === "S" ? 3 : kp.priorityTier === "A" ? 2 : 1,
        cognitiveTier: isLast && usable.length >= 2 ? "C3" : "C2",
      },
    });
  }

  return steps;
}

/**
 * Re-polishes already-generated micro-lesson steps so every English bullet / sentence
 * is paired 1-to-1 with natural, complete Chinese (fixing telegraphic truncation & misaligned blocks)
 * without altering step types, page provenance, or correct answers.
 */
export async function runPolishLessonBilingual(params: {
  settings: AiSettings;
  deckId: string;
  lesson: CurriculumLessonRecord;
  existingSteps: CurriculumStepRecord[];
  langPrefs?: StudyLanguagePrefs;
  bridgeTitle?: string;
}): Promise<SaveStepInput[]> {
  if (params.existingSteps.length === 0) return [];
  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const languageRuleBlock = buildTeachLanguageRule(effectiveLangPrefs);

  const snapshot = params.existingSteps.map((s) => ({
    stepType: s.stepType,
    cognitiveTier: s.cognitiveTier,
    knowledgePointId: s.knowledgePointId ?? undefined,
    pageNumber: s.pageNumber ?? params.lesson.pageStart ?? 1,
    title: s.title,
    hook: s.hook,
    analogy: s.analogy,
    microPrompt: s.microPrompt,
    microOptions: s.microOptions,
    microAnswerIdx: s.microAnswerIdx,
    microBridge: s.microBridge,
    bodyMarkdown: s.bodyMarkdown,
    workedExample: s.workedExample,
    keyTakeaway: s.keyTakeaway,
    speechScript: s.speechScript,
    card: s.card
      ? {
          knowledgePointId: s.card.knowledgePointId ?? undefined,
          pageNumber: s.card.pageNumber,
          cardType: s.card.cardType,
          question: s.card.question,
          clozeAnswer: s.card.clozeAnswer,
          options: s.card.options,
          correctOptionIndex: s.card.correctOptionIndex,
          explanation: s.card.explanation,
          speechQuestion: s.card.speechQuestion,
          speechAnswer: s.card.speechAnswer,
          importance: s.card.importance,
        }
      : null,
  }));

  const systemPrompt = `你是 PlayScholar 的双语微课润色专家。下方是一节已生成的微课《${params.lesson.title}》的全部步骤，其中部分中英文存在「中文整段堆在底部未逐条对应」「硬砍字成电报体（如“独立备”“验闭环”）」「[P.n] 放在 - 前面破坏列表」或漏译术语的问题。

你的唯一任务：在**完全保留原有知识点、步骤顺序、\`stepType\`、\`cognitiveTier\`、\`pageNumber\`、\`knowledgePointId\` 以及题卡正确答案索引 (\`correctOptionIndex\`)** 的前提下，重写并优化所有文本字段的中英文对照质量！

【核心润色标准】
1. **\`bodyMarkdown\` 逐条中英对齐**：每条必须以 \`- \` 开头（页码 \`[P.n]\` 紧跟在 \`- \` 之后，严禁写成 \`[P.n] - \`），每一条英文要点正下方紧跟 \`  （该条的完整自然中文解释）\`，彻底拆散原来挤在底部的大括号汇总译文！
2. **自然通顺中文**：严禁生造电报体缩略词（如“独立备”→“会前独立准备”，“验闭环”→“跟进验证闭环”），保留英文中提到的全部关键术语、角色与条件，读起来像大学助教自然讲解。
3. **题卡对齐**：选择题的题干与 4 个选项保持「英文在前 + 自然中文译文在后」，挖空题保留 \`{{c1::...}}\` 标记不变。
${TEACH_MICRO_CARD_BUDGET_RULE}
${languageRuleBlock}

严格只输出 JSON：\`{ "steps": [ ... ] }\`，数组长度必须与输入完全一致（共 ${snapshot.length} 步）。`;

  return callAndParseJson({
    settings: params.settings,
    bridgeTitle: params.bridgeTitle ?? `✨ 优化中英对照 · ${params.lesson.title}`,
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: `请润色优化以下 ${snapshot.length} 个步骤的中英文对照并返回完整 JSON：\n${JSON.stringify({ steps: snapshot }, null, 2)}`,
      },
    ],
    parse: (raw) =>
      parseLessonStepsResponse(raw, {
        deckId: params.deckId,
        groundingMode:
          params.existingSteps[0]?.groundingMode === "topic"
            ? "topic"
            : "courseware_grounded",
        documentId: params.lesson.documentId,
        defaultPageNumber: params.lesson.pageStart ?? 1,
        sourceTitle: params.lesson.title,
      }),
  });
}
