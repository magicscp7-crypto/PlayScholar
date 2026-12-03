import { z } from "zod";
import { buildLanguageFormatInstruction } from "../../main-window/pipeline/aiPipeline";
import {
  balanceInlineLatex,
  callChatCompletion,
  extractJsonObject,
  sanitizeClozeQuestion,
} from "../ai/llmClient";
import type { AiSettings, ReasoningEffort } from "../ipc/documents";
import type {
  DynamicQuizSettings,
  EnqueueBufferedQuestionInput,
  KnowledgeUnitRecord,
  ProbeAngle,
  RecentScenarioEntry,
} from "../ipc/dynamic";
import {
  loadStudyLanguagePrefs,
  type StudyLanguagePrefs,
} from "../preferences/studyLanguage";
import {
  parseRecentScenarios,
  parseStringArray,
} from "./masteryEngine";

const DynamicItemSchema = z.object({
  kpId: z.string().min(1),
  probeAngle: z.enum(["scenario_mcq", "contrast_trap", "variant_cloze"]),
  scenarioTag: z.string().default("新情景"),
  question: z.string().min(4),
  clozeAnswer: z.string().nullable().optional().default(null),
  options: z.array(z.string()).nullable().optional().default(null),
  correctOptionIndex: z.number().int().min(0).max(3).nullable().optional().default(null),
  explanation: z.string().default(""),
  trapAnalysis: z.string().default(""),
  speechQuestion: z.string().default(""),
  speechAnswer: z.string().default(""),
});

const DynamicBatchSchema = z.object({
  questions: z.array(DynamicItemSchema).default([]),
});

export function normalizeStemForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/\{\{c\d+::(.*?)\}\}/g, "$1")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

export function computeStemFingerprint(text: string): string {
  const norm = normalizeStemForDedup(text);
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(16)}_${norm.length}`;
}

export function computeBigramJaccard(a: string, b: string): number {
  const na = normalizeStemForDedup(a);
  const nb = normalizeStemForDedup(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;

  const setA = new Set<string>();
  for (let i = 0; i < na.length - 1; i++) setA.add(na.slice(i, i + 2));
  const setB = new Set<string>();
  for (let i = 0; i < nb.length - 1; i++) setB.add(nb.slice(i, i + 2));

  let intersection = 0;
  for (const bg of setA) {
    if (setB.has(bg)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function isStemTooSimilar(
  newStem: string,
  recentScenarios: RecentScenarioEntry[],
  threshold = 0.65,
): boolean {
  for (const prev of recentScenarios) {
    if (prev.stemSummary && computeBigramJaccard(newStem, prev.stemSummary) >= threshold) {
      return true;
    }
  }
  return false;
}

export interface ResolvedDynamicLlmConfig {
  ok: boolean;
  reason?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort: ReasoningEffort;
}

export function resolveDynamicLlmConfig(
  aiSettings: AiSettings,
  dynamicSettings: DynamicQuizSettings,
): ResolvedDynamicLlmConfig {
  let baseUrl = aiSettings.textBaseUrl.trim();
  let apiKey = aiSettings.textApiKey.trim();
  let model = aiSettings.textModel.trim();
  let baseEffort: ReasoningEffort = aiSettings.textReasoningEffort || "default";

  if (dynamicSettings.modelSource === "profile" && dynamicSettings.selectedProfileId) {
    const profile = (aiSettings.savedProfiles ?? []).find(
      (p) => p.id === dynamicSettings.selectedProfileId,
    );
    if (profile) {
      baseUrl = profile.textBaseUrl.trim();
      apiKey = profile.textApiKey.trim();
      model = profile.textModel.trim();
      baseEffort = profile.textReasoningEffort || "default";
    }
  } else if (
    (dynamicSettings.modelSource === "custom" || dynamicSettings.useCustomModel) &&
    dynamicSettings.customBaseUrl.trim().length > 0 &&
    dynamicSettings.customModel.trim().length > 0
  ) {
    baseUrl = dynamicSettings.customBaseUrl.trim();
    apiKey = dynamicSettings.customApiKey.trim();
    model = dynamicSettings.customModel.trim();
    baseEffort = "default";
  }

  const reasoningEffort: ReasoningEffort =
    dynamicSettings.reasoningEffort && dynamicSettings.reasoningEffort !== "inherit"
      ? dynamicSettings.reasoningEffort
      : baseEffort;

  if (!baseUrl || !model) {
    return {
      ok: false,
      reason: "尚未配置 AI 接口地址或模型，请前往「设置」页配置文本 AI 或实时出题模型。",
      baseUrl,
      apiKey,
      model,
      reasoningEffort,
    };
  }
  if (baseUrl.startsWith("manual://") || model === "manual-bridge") {
    return {
      ok: false,
      reason: "当前为「手动桥接」模式；实时动态出题需要可直连的 API（DeepSeek / Gemini / Qwen / 本地 Ollama 等）。",
      baseUrl,
      apiKey,
      model,
      reasoningEffort,
    };
  }
  const isLocal =
    /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?/i.test(baseUrl);
  if (!isLocal && !apiKey) {
    return {
      ok: false,
      reason: "请先在「设置」页填入文本 AI（或实时出题专用模型）的 API Key。",
      baseUrl,
      apiKey,
      model,
      reasoningEffort,
    };
  }
  return { ok: true, baseUrl, apiKey, model, reasoningEffort };
}

export interface GenerationTarget {
  unit: KnowledgeUnitRecord;
  probeAngle: ProbeAngle;
}

export function buildDynamicSystemPrompt(langPrefs: StudyLanguagePrefs): string {
  const langRule = buildLanguageFormatInstruction(langPrefs);
  return `你是顶尖的「自适应动态考官」，专门针对学习者的知识点设计**绝不重复、不同情景、直击真掌握**的高质量考题。

核心原则：
1. **严格事实锚定**：所有结论必须严格忠于输入的 \`summary\` 与 \`sourceExcerpt\`，严禁编造与原知识点矛盾的结论；数学/物理公式使用 \`$...$\` LaTeX 格式。
2. **绝不重复情景与措辞**：必须避开 \`avoidScenarios\` 中已考过的情景标签、具体案例、数值与题干句式，每次构造全新切入点！
3. **定向排雷**：若 \`pastMisconceptions\` 非空，说明学习者曾在该点踩坑，请在新情景中巧妙检验其是否真正克服了该误区。
4. **严格按 \`targetProbeAngle\` 出题**：
   - \`scenario_mcq\`（情景应用单选）：构造一个具体、新颖的现实/工程/实验/考试场景，要求运用知识点做判断或推导。必须输出 4 个长度相近、高迷惑性的 \`options\` 与 \`correctOptionIndex\` (0-3)，\`clozeAnswer\` 设为 null。
   - \`contrast_trap\`（辨析 / 边界反例 / 找错排雷单选）：考察边界前提、例外条件、易混淆概念对比或「以下哪项陈述/步骤存在逻辑漏洞或违反适用前提？」。必须输出 4 个 \`options\` 与 \`correctOptionIndex\` (0-3)，\`clozeAnswer\` 设为 null。
   - \`variant_cloze\`（变式挖空）：换一种表述方式或反转因果/条件方向来挖空核心机制或适用前提（严禁照抄原文定义！）。\`question\` 必须包含 \`{{c1::关键答案}}\`，\`clozeAnswer\` 填写答案关键词，\`options\` 和 \`correctOptionIndex\` 设为 null。
5. **精炼适屏与语音一致**：题干清晰紧凑（适合桌面端与悬浮窗阅读，一般不超过 120 字），解析一针见血；\`trapAnalysis\` 用一句话点破干扰项陷阱或最容易遗漏的边界条件；\`scenarioTag\` 用 4~10 字概括本题新情景。\`speechQuestion\` 与 \`speechAnswer\` 必须与 \`question\` 及正确答案**逐字一致、保持相同语种**（仅当含 LaTeX 数学公式时把公式转成口语读法，严禁自由改写、缩写或把英文题干翻译成中文）。
${langRule}

严格只输出以下 JSON（不要任何额外文字）：
{
  "questions": [
    {
      "kpId": "传入的 kpId",
      "probeAngle": "scenario_mcq | contrast_trap | variant_cloze",
      "scenarioTag": "简短新情景标签",
      "question": "题干（变式挖空题必须含 {{c1::答案}}）",
      "clozeAnswer": "仅 variant_cloze 必填，否则 null",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "correctOptionIndex": 0,
      "explanation": "精准因果解析",
      "trapAnalysis": "干扰项排雷 / 边界条件提醒",
      "speechQuestion": "与 question 保持同语种、逐字一致的朗读文本（无公式可直接留空）",
      "speechAnswer": "与正确答案同语种的简短朗读文本（无公式可直接留空）"
    }
  ]
}`;
}

export function sanitizeGeneratedBatch(
  rawItems: z.infer<typeof DynamicItemSchema>[],
  targetMap: Map<string, GenerationTarget>,
): { accepted: EnqueueBufferedQuestionInput[]; rejectedKpIds: string[] } {
  const accepted: EnqueueBufferedQuestionInput[] = [];
  const rejectedKpIds: string[] = [];
  const seenKp = new Set<string>();

  for (const item of rawItems) {
    const target = targetMap.get(item.kpId);
    if (!target || seenKp.has(item.kpId)) continue;
    seenKp.add(item.kpId);

    const { unit, probeAngle } = target;
    const recentScenarios = parseRecentScenarios(unit.recentScenariosJson);

    if (isStemTooSimilar(item.question, recentScenarios, 0.65)) {
      rejectedKpIds.push(item.kpId);
      continue;
    }

    const effectiveAngle: ProbeAngle = probeAngle;
    const isCloze = effectiveAngle === "variant_cloze";
    const explanation = balanceInlineLatex(item.explanation.trim() || unit.summary);
    const trapAnalysis = balanceInlineLatex(item.trapAnalysis.trim());
    const scenarioTag = item.scenarioTag.trim().slice(0, 28) || "新情景";

    if (isCloze) {
      const ans = (item.clozeAnswer ?? "").trim() || unit.title;
      const clozeChecked = sanitizeClozeQuestion(item.question, ans);
      accepted.push({
        deckId: unit.deckId,
        kpId: unit.kpId,
        documentId: unit.documentId,
        pageNumber: unit.pageNumber,
        sourceTitle: unit.sourceTitle,
        probeAngle: effectiveAngle,
        cardType: "cloze",
        scenarioTag,
        stemFingerprint: computeStemFingerprint(clozeChecked.text),
        question: clozeChecked.text,
        clozeAnswer: ans,
        options: null,
        correctOptionIndex: null,
        explanation,
        trapAnalysis,
        speechQuestion: item.speechQuestion.trim() || clozeChecked.text,
        speechAnswer: item.speechAnswer.trim() || ans,
      });
    } else {
      const rawOpts = Array.isArray(item.options) ? item.options : [];
      if (rawOpts.length < 4 || item.correctOptionIndex === null) {
        rejectedKpIds.push(item.kpId);
        continue;
      }
      const seenOpt = new Set<string>();
      const cleanOpts = rawOpts.slice(0, 4).map((opt, idx) => {
        let trimmed = balanceInlineLatex(opt.trim() || `选项 ${String.fromCharCode(65 + idx)}`);
        if (seenOpt.has(trimmed.toLowerCase())) {
          trimmed = `${trimmed} (${idx + 1})`;
        }
        seenOpt.add(trimmed.toLowerCase());
        return trimmed;
      });
      const correctIdx = Math.max(0, Math.min(3, item.correctOptionIndex));
      const cleanQuestion = balanceInlineLatex(item.question.trim());

      accepted.push({
        deckId: unit.deckId,
        kpId: unit.kpId,
        documentId: unit.documentId,
        pageNumber: unit.pageNumber,
        sourceTitle: unit.sourceTitle,
        probeAngle: effectiveAngle,
        cardType: "mcq",
        scenarioTag,
        stemFingerprint: computeStemFingerprint(cleanQuestion),
        question: cleanQuestion,
        clozeAnswer: null,
        options: cleanOpts,
        correctOptionIndex: correctIdx,
        explanation,
        trapAnalysis,
        speechQuestion: item.speechQuestion.trim() || cleanQuestion,
        speechAnswer: item.speechAnswer.trim() || cleanOpts[correctIdx] || "",
      });
    }
  }

  for (const kpId of targetMap.keys()) {
    if (!seenKp.has(kpId)) {
      rejectedKpIds.push(kpId);
    }
  }

  return { accepted, rejectedKpIds };
}

export async function generateDynamicQuestionBatch(params: {
  targets: GenerationTarget[];
  aiSettings: AiSettings;
  dynamicSettings: DynamicQuizSettings;
  langPrefs?: StudyLanguagePrefs;
}): Promise<EnqueueBufferedQuestionInput[]> {
  if (params.targets.length === 0) return [];

  const llmCfg = resolveDynamicLlmConfig(params.aiSettings, params.dynamicSettings);
  if (!llmCfg.ok) {
    throw new Error(llmCfg.reason ?? "AI 配置不可用");
  }

  const effectiveLangPrefs = params.langPrefs ?? loadStudyLanguagePrefs();
  const systemPrompt = buildDynamicSystemPrompt(effectiveLangPrefs);

  const invokeTargets = async (
    batchTargets: GenerationTarget[],
    extraDiversityHint: string,
  ): Promise<EnqueueBufferedQuestionInput[]> => {
    const targetMap = new Map(batchTargets.map((t) => [t.unit.kpId, t]));
    const payload = batchTargets.map(({ unit, probeAngle }) => {
      const recent = parseRecentScenarios(unit.recentScenariosJson);
      const misconceptions = parseStringArray(unit.misconceptionsJson);
      return {
        kpId: unit.kpId,
        targetProbeAngle: probeAngle,
        priorityTier: unit.priorityTier,
        masteryLevel: unit.masteryLevel,
        title: unit.title,
        summary: unit.summary,
        sourceExcerpt: unit.sourceExcerpt,
        avoidScenarios: recent.map((r) => ({
          scenarioTag: r.scenarioTag,
          angle: r.probeAngle,
          stemSummary: r.stemSummary,
        })),
        pastMisconceptions: misconceptions,
      };
    });

    const raw = await callChatCompletion({
      baseUrl: llmCfg.baseUrl,
      apiKey: llmCfg.apiKey,
      model: llmCfg.model,
      reasoningEffort: llmCfg.reasoningEffort,
      temperature: 0.68,
      allowManualBridge: false,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: `请为以下 ${batchTargets.length} 个知识点各生成 1 道全新的动态考察题（严格遵守 targetProbeAngle 与防重复要求）：${extraDiversityHint}\n${JSON.stringify(payload, null, 2)}`,
        },
      ],
    });

    const parsed = DynamicBatchSchema.parse(extractJsonObject(raw));
    const { accepted, rejectedKpIds } = sanitizeGeneratedBatch(parsed.questions, targetMap);

    if (rejectedKpIds.length > 0 && !extraDiversityHint) {
      const retryTargets = batchTargets.filter((t) => rejectedKpIds.includes(t.unit.kpId));
      if (retryTargets.length > 0) {
        try {
          const retried = await invokeTargets(
            retryTargets,
            "\n注意：上次生成与历史题干过于相似或格式不完整，请彻底更换全新生活/工程场景与提问方式！",
          );
          return [...accepted, ...retried];
        } catch {
          return accepted;
        }
      }
    }

    return accepted;
  };

  return invokeTargets(params.targets, "");
}
