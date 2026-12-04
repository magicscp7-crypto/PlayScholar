import { getAiSettings } from "../ipc/documents";
import type { CardRecord } from "../types";
import { callChatCompletion, extractJsonObject } from "./llmClient";

export interface MisconceptionDiagnosis {
  confusionPoint: string;
  whyWrong: string;
  mnemonic: string;
}

export interface DiagnosisLabels {
  heading: string;
  confusion: string;
  whyWrong: string;
  mnemonic: string;
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stripMarkdownPrefix(line: string): string {
  return line
    .replace(/^\s*[-*•]\s*/, "")
    .replace(/^\s*\d+[.)]\s*/, "")
    .replace(/\*\*/g, "")
    .trim();
}

function parseLabeledProse(raw: string): MisconceptionDiagnosis | null {
  const lines = raw
    .split(/\r?\n/)
    .map(stripMarkdownPrefix)
    .filter(Boolean);

  let confusionPoint = "";
  let whyWrong = "";
  let mnemonic = "";

  const confusionRe =
    /^(?:混淆点|易混点|核心混淆点|confusion(?:\s*point)?)\s*[:：]\s*(.+)$/i;
  const whyWrongRe =
    /^(?:易错原因|错因|错误原因|原因|why\s*(?:it'?s\s*)?wrong|why)\s*[:：]\s*(.+)$/i;
  const mnemonicRe = /^(?:记忆口诀|口诀|助记|mnemonic|memory\s*tip)\s*[:：]\s*(.+)$/i;

  for (const line of lines) {
    const cMatch = line.match(confusionRe);
    if (cMatch) {
      confusionPoint = cMatch[1].trim();
      continue;
    }
    const wMatch = line.match(whyWrongRe);
    if (wMatch) {
      whyWrong = wMatch[1].trim();
      continue;
    }
    const mMatch = line.match(mnemonicRe);
    if (mMatch) {
      mnemonic = mMatch[1].trim();
    }
  }

  if (confusionPoint || whyWrong || mnemonic) {
    return { confusionPoint, whyWrong, mnemonic };
  }
  return null;
}

/**
 * Parses an LLM misconception diagnosis response from plain JSON,
 * markdown-fenced JSON, labeled prose, or unstructured prose fallback.
 */
export function parseDiagnosisResponse(raw: string): MisconceptionDiagnosis {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { confusionPoint: "", whyWrong: "", mnemonic: "" };
  }

  try {
    const parsed = extractJsonObject(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const confusionPoint = asTrimmedString(record.confusionPoint);
      const whyWrong = asTrimmedString(record.whyWrong);
      const mnemonic = asTrimmedString(record.mnemonic);
      if (confusionPoint || whyWrong || mnemonic) {
        return { confusionPoint, whyWrong, mnemonic };
      }
    }
  } catch {
    // Fall through to prose parsing when response is not valid JSON.
  }

  const labeled = parseLabeledProse(trimmed);
  if (labeled) {
    return labeled;
  }

  const cleanProse = trimmed.replace(/```[\s\S]*?```/g, "").trim() || trimmed;
  const lineChunks = cleanProse
    .split(/\r?\n+/)
    .map(stripMarkdownPrefix)
    .filter(Boolean);

  const chunks =
    lineChunks.length >= 2
      ? lineChunks
      : cleanProse
          .split(/(?<=[。！？.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  if (chunks.length === 0) {
    return { confusionPoint: "", whyWrong: "", mnemonic: "" };
  }
  if (chunks.length === 1) {
    return { confusionPoint: chunks[0], whyWrong: "", mnemonic: "" };
  }
  if (chunks.length === 2) {
    return { confusionPoint: chunks[0], whyWrong: chunks[1], mnemonic: "" };
  }
  return {
    confusionPoint: chunks[0],
    whyWrong: chunks[1],
    mnemonic: chunks.slice(2).join(" "),
  };
}

/**
 * Appends a formatted diagnosis block to an existing card explanation.
 * Idempotent: skips appending if `diagnosis.confusionPoint` is already present.
 */
export function appendDiagnosisToExplanation(
  existingExplanation: string,
  diagnosis: MisconceptionDiagnosis,
  labels: DiagnosisLabels,
): string {
  const existing = existingExplanation ?? "";
  const confusionPoint = diagnosis.confusionPoint.trim();
  const whyWrong = diagnosis.whyWrong.trim();
  const mnemonic = diagnosis.mnemonic.trim();

  if (!confusionPoint && !whyWrong && !mnemonic) {
    return existing;
  }
  if (confusionPoint && existing.includes(confusionPoint)) {
    return existing;
  }
  if (!confusionPoint && whyWrong && existing.includes(whyWrong)) {
    return existing;
  }

  const lines: string[] = [];
  if (labels.heading.trim()) {
    lines.push(`[${labels.heading.trim()}]`);
  }
  if (confusionPoint) {
    lines.push(`• ${labels.confusion}: ${confusionPoint}`);
  }
  if (whyWrong) {
    lines.push(`• ${labels.whyWrong}: ${whyWrong}`);
  }
  if (mnemonic) {
    lines.push(`• ${labels.mnemonic}: ${mnemonic}`);
  }

  const block = lines.join("\n");
  const trimmedExisting = existing.trim();
  return trimmedExisting ? `${trimmedExisting}\n\n${block}` : block;
}

function isLocalEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(
    baseUrl.trim(),
  );
}

function buildDiagnosisMessages(params: {
  card: CardRecord;
  chosenOptionIndex?: number | null;
  language: "zh" | "en";
}) {
  const { card, chosenOptionIndex, language } = params;
  const isChinese = language === "zh";

  const systemPrompt = isChinese
    ? [
        "你是一位精准、凝练的学科错因诊断导师。",
        "根据题目、正确答案及学习者误选的选项，指出核心混淆点、易错原因和一句记忆口诀。",
        "严格只输出 JSON（不要 markdown 代码块或额外说明），总长度控制在 2–3 句短话内，保留必要的 $LaTeX$ 公式：",
        '{"confusionPoint":"...","whyWrong":"...","mnemonic":"..."}',
      ].join("\n")
    : [
        "You are a concise, high-precision misconception tutor.",
        "Given the question, correct answer, and the learner's mistaken choice (if any), pinpoint the confusion point, why the trap occurs, and one crisp mnemonic.",
        "Output strict JSON only (no markdown fences or extra prose), 2–3 concise sentences total, preserving any $LaTeX$ math:",
        '{"confusionPoint":"...","whyWrong":"...","mnemonic":"..."}',
      ].join("\n");

  const lines: string[] = [];
  if (card.sourceTitle) {
    lines.push(`Source: ${card.sourceTitle} (P.${card.pageNumber})`);
  }
  lines.push(`Type: ${card.cardType}`);
  lines.push(`Question: ${card.question}`);

  if (card.cardType === "mcq" && card.options && card.options.length > 0) {
    lines.push("Options:");
    card.options.forEach((opt, idx) => {
      const tags: string[] = [];
      if (idx === card.correctOptionIndex) tags.push("CORRECT");
      if (chosenOptionIndex != null && idx === chosenOptionIndex) tags.push("LEARNER_CHOSE");
      const suffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
      lines.push(`${idx + 1}. ${opt}${suffix}`);
    });
  } else if (card.clozeAnswer) {
    lines.push(`Reference Answer: ${card.clozeAnswer}`);
  }

  if (card.explanation.trim()) {
    lines.push(`Existing Explanation: ${card.explanation.trim()}`);
  }

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: lines.join("\n") },
  ];
}

/**
 * Calls the configured text LLM to generate a structured misconception micro-diagnosis
 * for a missed or flagged card. Throws `Error("AI_NOT_CONFIGURED")` if settings are incomplete.
 */
export async function diagnoseMisconception(params: {
  card: CardRecord;
  chosenOptionIndex?: number | null;
  language: "zh" | "en";
}): Promise<MisconceptionDiagnosis> {
  const settings = await getAiSettings();
  const baseUrl = settings.textBaseUrl?.trim() ?? "";
  const model = settings.textModel?.trim() ?? "";
  const apiKey = settings.textApiKey?.trim() ?? "";

  if (!baseUrl || !model || (!isLocalEndpoint(baseUrl) && !apiKey)) {
    throw new Error("AI_NOT_CONFIGURED");
  }

  const raw = await callChatCompletion({
    baseUrl,
    apiKey,
    model,
    reasoningEffort: settings.textReasoningEffort,
    temperature: 0.2,
    messages: buildDiagnosisMessages(params),
  });

  return parseDiagnosisResponse(raw);
}
