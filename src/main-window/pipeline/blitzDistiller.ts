import { z } from "zod";
import { callChatCompletion, extractJsonObject } from "../../shared/ai/llmClient";
import type { AiSettings } from "../../shared/ipc/documents";
import type { CardRecord } from "../../shared/types";

export interface BlitzMicroProbe {
  prompt: string;
  zhHint: string;
  options: [string, string];
  correctIndex: 0 | 1;
}

const BlitzItemSchema = z.object({
  cardId: z.string().min(1),
  prompt: z.string().min(3),
  zhHint: z.string().optional().default(""),
  options: z.array(z.string().min(1)).length(2),
  correctIndex: z.union([z.literal(0), z.literal(1)]),
});

const BlitzBatchResponseSchema = z.object({
  items: z.array(BlitzItemSchema),
});

export function parseCardBlitzJson(raw?: string | null): BlitzMicroProbe | null {
  if (!raw || !raw.trim()) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof obj.prompt === "string" &&
      obj.prompt.trim().length > 0 &&
      Array.isArray(obj.options) &&
      obj.options.length === 2 &&
      typeof obj.options[0] === "string" &&
      typeof obj.options[1] === "string" &&
      (obj.correctIndex === 0 || obj.correctIndex === 1)
    ) {
      return {
        prompt: obj.prompt.trim(),
        zhHint: typeof obj.zhHint === "string" ? obj.zhHint.trim() : "",
        options: [obj.options[0].trim(), obj.options[1].trim()],
        correctIndex: obj.correctIndex,
      };
    }
  } catch {
    // ignore malformed json
  }
  return null;
}

export function parseBlitzBatchResponse(
  rawText: string,
  validCardIds: Set<string>,
): Array<{ cardId: string; blitz: BlitzMicroProbe }> {
  const parsed = BlitzBatchResponseSchema.parse(extractJsonObject(rawText));
  const seen = new Set<string>();
  const results: Array<{ cardId: string; blitz: BlitzMicroProbe }> = [];

  for (const item of parsed.items) {
    if (!validCardIds.has(item.cardId) || seen.has(item.cardId)) continue;
    seen.add(item.cardId);
    results.push({
      cardId: item.cardId,
      blitz: {
        prompt: item.prompt.trim(),
        zhHint: item.zhHint.trim(),
        options: [item.options[0].trim(), item.options[1].trim()],
        correctIndex: item.correctIndex,
      },
    });
  }
  return results;
}

/**
 * Offline AI batch distiller: converts long university exam cards into ultra-short
 * (<= 10 English words) 2-choice micro-probes stored in `cards.blitz_json` for
 * 1-second glances during real-time gaming (0.5x half-progress FSRS).
 */
export async function runBlitzBatchDistillation(params: {
  settings: AiSettings;
  deckName: string;
  cards: CardRecord[];
  batchLabel?: string;
}): Promise<Array<{ cardId: string; blitz: BlitzMicroProbe }>> {
  if (params.cards.length === 0) return [];
  const validIds = new Set(params.cards.map((c) => c.id));

  const payload = params.cards.map((c) => ({
    cardId: c.id,
    cardType: c.cardType,
    question: c.question.slice(0, 420),
    answer:
      c.cardType === "mcq" && c.options && c.correctOptionIndex !== null
        ? c.options[c.correctOptionIndex] ?? ""
        : c.clozeAnswer ?? "",
    distractorSample:
      c.cardType === "mcq" && c.options && c.correctOptionIndex !== null
        ? c.options.find((_, idx) => idx !== c.correctOptionIndex) ?? ""
        : "",
  }));

  const systemPrompt = `你是擅长「实时游戏极速复习」的考题蒸馏专家。请将下方大学课程卡片批量蒸馏为 **极速微题（Blitz Micro-Probe）**，让玩家在游戏间隙 1–2 秒一眼看完并完成核心考点判断。

硬性规范：
1. \`prompt\`：严格控制在 **<= 10 个英文单词**（直击核心考点或陷阱，保留关键英文术语，不要冗长背景）。
2. \`zhHint\`：<= 14 字极简中文题眼提示（帮助英文卡壳时瞬间锚定，严禁直接剧透答案！）。
3. \`options\`：恰好 **2 个** 极短选项（每个 <= 6 个英文单词，1 个绝对正确 + 1 个极具迷惑性的强干扰项），随机分配 \`correctIndex\` 为 0 或 1（不要全放 0）。
4. 必须严格原样保留输入的 \`cardId\`，不可遗漏。

严格只输出以下 JSON：
{
  "items": [
    {
      "cardId": "原样复制输入 cardId",
      "prompt": "Repair paths map to which Nielsen heuristic?",
      "zhHint": "微行为「修复路径」对应原则",
      "options": ["User control and freedom", "Visibility of system status"],
      "correctIndex": 0
    }
  ]
}`;

  const userContent = `牌组：${params.deckName}（本批 ${params.cards.length} 张卡）\n请输出蒸馏 JSON：\n${JSON.stringify(payload, null, 2)}`;

  const raw = await callChatCompletion({
    baseUrl: params.settings.textBaseUrl,
    apiKey: params.settings.textApiKey,
    model: params.settings.textModel,
    reasoningEffort: params.settings.textReasoningEffort,
    temperature: 0.25,
    bridgeTitle: params.batchLabel ?? `⚡ 蒸馏极速微题 · ${params.deckName}`,
    allowManualBridge: true,
    validateBridgeResponse: (text) => {
      parseBlitzBatchResponse(text, validIds);
    },
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userContent },
    ],
  });
  return parseBlitzBatchResponse(raw, validIds);
}
