import { z } from "zod";
import type { AiSettings } from "../../shared/ipc/documents";
import { callChatCompletion, extractJsonObject } from "../../shared/ai/llmClient";
import type { VocabCardMeta } from "../../shared/types";

const VocabAiEntrySchema = z.object({
  word: z.string().min(1),
  reading: z.string().optional().default(""),
  phonetic: z.string().optional().default(""),
  pos: z.string().optional().default(""),
  meaning: z.string().min(1),
  detailedMeaning: z.string().optional().default(""),
  example: z.string().optional().default(""),
  exampleTranslation: z.string().optional().default(""),
  confusables: z.string().optional().default(""),
});

const VocabBatchSchema = z.object({
  items: z.array(VocabAiEntrySchema).default([]),
});

const MicroStorySchema = z.object({
  title: z.string().default("错词语境微短文"),
  story: z.string().min(1),
  translation: z.string().default(""),
  usedWords: z.array(z.string()).default([]),
});

export interface VocabMicroStoryResult {
  title: string;
  story: string;
  translation: string;
  usedWords: string[];
}

export async function generateVocabCardsFromText(params: {
  rawInput: string;
  inputMode: "wordlist" | "passage";
  targetLang: string;
  supportLang: string;
  aiSettings: AiSettings;
}): Promise<VocabCardMeta[]> {
  const { rawInput, inputMode, targetLang, supportLang, aiSettings } = params;
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  const langHint =
    targetLang === "ja"
      ? "日语（务必填写 reading 为平假名读音、phonetic 为声调核如 ①/⓪、pos 为词性如 名/動1/な形）"
      : targetLang === "en"
        ? "英语（务必填写 phonetic 为标准 IPA 音标如 /.../、pos 为词性如 n./v./adj.）"
        : `目标语种代码 ${targetLang}`;

  const taskInstruction =
    inputMode === "wordlist"
      ? "用户提供了一份生词表（每行一个或多个词）。请为每个词补全高质量词卡。"
      : "用户提供了一段外文文章或游戏台词。请从中提取 8~20 个最值得记忆的核心生词/短语并生成词卡。";

  const systemPrompt = [
    "你是专业的语言学习词典编辑与背单词卡片设计专家。",
    `目标语种：${langHint}；释义/译文语种：${supportLang === "zh" ? "简体中文" : supportLang}。`,
    taskInstruction,
    "输出要求：仅输出严格 JSON 对象，格式为：",
    `{"items":[{"word":"...","reading":"...","phonetic":"...","pos":"...","meaning":"简明核心释义(<=12字，适合4选1选项)","detailedMeaning":"完整释义(可选)","example":"自然地道的目标语例句","exampleTranslation":"例句译文","confusables":"易混词/词根助记(简短一句)"}]}`,
    "禁止输出任何 Markdown 解释文字或额外字段。",
  ].join("\n");

  const raw = await callChatCompletion({
    baseUrl: aiSettings.textBaseUrl,
    apiKey: aiSettings.textApiKey,
    model: aiSettings.textModel,
    reasoningEffort: aiSettings.textReasoningEffort,
    temperature: 0.3,
    allowManualBridge: true,
    bridgeTitle: "AI 词汇工坊制卡",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: trimmed.slice(0, 12000) },
    ],
  });

  const parsedObj = extractJsonObject(raw);
  const validated = VocabBatchSchema.parse(parsedObj);
  return validated.items.map((item, idx) => ({
    word: item.word.trim(),
    reading: item.reading?.trim() || undefined,
    phonetic: item.phonetic?.trim() || undefined,
    pos: item.pos?.trim() || undefined,
    meaning: item.meaning.trim(),
    detailedMeaning: item.detailedMeaning?.trim() || undefined,
    example: item.example?.trim() || undefined,
    exampleTranslation: item.exampleTranslation?.trim() || undefined,
    confusables: item.confusables?.trim() || undefined,
    frequencyRank: idx + 1,
  }));
}

export async function generateMissedWordsMicroStory(params: {
  words: VocabCardMeta[];
  targetLang: string;
  supportLang: string;
  aiSettings: AiSettings;
}): Promise<VocabMicroStoryResult> {
  const { words, targetLang, supportLang, aiSettings } = params;
  const subset = words.slice(0, 15);
  const wordListText = subset
    .map((w, i) => `${i + 1}. ${w.word}${w.pos ? ` (${w.pos})` : ""} — ${w.meaning}`)
    .join("\n");

  const systemPrompt = [
    "你是一位擅长语境记忆法的语言教练。",
    `请用目标语种（${targetLang}）写一篇 90~140 词的趣味微短文，自然串联下方所有错词，帮助学习者在语境中一次性巩固记忆。`,
    "在短文中，请用 **目标词**（Markdown 加粗）标出每一个使用到的错词，并附上自然流畅的母语译文（" +
      (supportLang === "zh" ? "简体中文" : supportLang) +
      "）。",
    '仅输出严格 JSON：{"title":"简短标题","story":"带 **加粗** 错词的微短文","translation":"对应译文","usedWords":["word1","word2"]}',
  ].join("\n");

  const raw = await callChatCompletion({
    baseUrl: aiSettings.textBaseUrl,
    apiKey: aiSettings.textApiKey,
    model: aiSettings.textModel,
    reasoningEffort: aiSettings.textReasoningEffort,
    temperature: 0.65,
    allowManualBridge: true,
    bridgeTitle: "赛后 AI 错词串烧短文",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: `请串联以下错词：\n${wordListText}` },
    ],
  });

  const parsedObj = extractJsonObject(raw);
  return MicroStorySchema.parse(parsedObj);
}
