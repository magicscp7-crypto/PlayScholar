import type {
  CardRecord,
  UpsertCardInput,
  VocabCardMeta,
  VocabDeckConfig,
  VocabDrillMode,
  VocabQueueOrder,
} from "../types";

export const DEFAULT_VOCAB_DECK_CONFIG: VocabDeckConfig = {
  targetLang: "en",
  supportLang: "zh",
  dailyNewLimit: 20,
  dailyNewBonusDate: null,
  dailyNewBonusCount: 0,
  queueOrder: "interleaved",
  defaultDrillMode: "mcq",
  autoSpeakExampleOnReveal: false,
  preferredVoice: "",
};

const VALID_DRILL_MODES = new Set<VocabDrillMode>([
  "mcq",
  "flashcard",
  "listen",
  "context_cloze",
]);
const VALID_QUEUE_ORDERS = new Set<VocabQueueOrder>(["interleaved", "review_first"]);

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseVocabDeckConfig(raw?: string | null): VocabDeckConfig {
  if (!raw || !raw.trim()) return { ...DEFAULT_VOCAB_DECK_CONFIG };
  try {
    const parsed = JSON.parse(raw) as Partial<VocabDeckConfig>;
    const dailyNewLimit = Number.isFinite(Number(parsed.dailyNewLimit))
      ? Math.max(0, Math.min(500, Math.round(Number(parsed.dailyNewLimit))))
      : DEFAULT_VOCAB_DECK_CONFIG.dailyNewLimit;
    const dailyNewBonusCount = Number.isFinite(Number(parsed.dailyNewBonusCount))
      ? Math.max(0, Math.min(500, Math.round(Number(parsed.dailyNewBonusCount))))
      : 0;
    return {
      targetLang:
        typeof parsed.targetLang === "string" && parsed.targetLang.trim()
          ? parsed.targetLang.trim()
          : DEFAULT_VOCAB_DECK_CONFIG.targetLang,
      supportLang:
        typeof parsed.supportLang === "string" && parsed.supportLang.trim()
          ? parsed.supportLang.trim()
          : DEFAULT_VOCAB_DECK_CONFIG.supportLang,
      dailyNewLimit,
      dailyNewBonusDate:
        typeof parsed.dailyNewBonusDate === "string" ? parsed.dailyNewBonusDate : null,
      dailyNewBonusCount,
      queueOrder:
        parsed.queueOrder && VALID_QUEUE_ORDERS.has(parsed.queueOrder)
          ? parsed.queueOrder
          : DEFAULT_VOCAB_DECK_CONFIG.queueOrder,
      defaultDrillMode:
        parsed.defaultDrillMode && VALID_DRILL_MODES.has(parsed.defaultDrillMode)
          ? parsed.defaultDrillMode
          : DEFAULT_VOCAB_DECK_CONFIG.defaultDrillMode,
      autoSpeakExampleOnReveal: Boolean(parsed.autoSpeakExampleOnReveal),
      preferredVoice:
        typeof parsed.preferredVoice === "string" ? parsed.preferredVoice.trim() : "",
    };
  } catch {
    return { ...DEFAULT_VOCAB_DECK_CONFIG };
  }
}

export function getEffectiveDailyNewLimit(
  config: VocabDeckConfig,
  todayKey: string = getLocalDateKey(),
): number {
  const bonus =
    config.dailyNewBonusDate === todayKey && (config.dailyNewBonusCount ?? 0) > 0
      ? config.dailyNewBonusCount ?? 0
      : 0;
  return Math.max(0, config.dailyNewLimit + bonus);
}

export function addDailyNewBonus(
  config: VocabDeckConfig,
  delta: number = 10,
  todayKey: string = getLocalDateKey(),
): VocabDeckConfig {
  const currentBonus =
    config.dailyNewBonusDate === todayKey ? config.dailyNewBonusCount ?? 0 : 0;
  return {
    ...config,
    dailyNewBonusDate: todayKey,
    dailyNewBonusCount: currentBonus + Math.max(1, Math.round(delta)),
  };
}

function stripClozeMarkup(raw: string): string {
  return raw
    .replace(/\{\{c\d+::([^}:]+)(?:::[^}]*)?\}\}/g, "")
    .replace(/\[sound:[^\]]+\]/gi, "")
    .trim();
}

/**
 * Extracts structured VocabCardMeta from a CardRecord.
 * Falls back gracefully for legacy/plain Cloze cards inside a vocab deck.
 */
export function parseVocabCardMeta(
  card: Pick<CardRecord, "question" | "clozeAnswer" | "explanation" | "vocabMetaJson">,
): VocabCardMeta {
  if (card.vocabMetaJson && card.vocabMetaJson.trim()) {
    try {
      const parsed = JSON.parse(card.vocabMetaJson) as Partial<VocabCardMeta>;
      const word = (parsed.word ?? "").trim();
      const meaning = (parsed.meaning ?? "").trim();
      if (word || meaning) {
        return {
          word: word || stripClozeMarkup(card.question),
          reading: parsed.reading?.trim() || undefined,
          phonetic: parsed.phonetic?.trim() || undefined,
          pos: parsed.pos?.trim() || undefined,
          meaning: meaning || (card.clozeAnswer ?? "").trim() || (card.explanation ?? "").trim(),
          detailedMeaning: parsed.detailedMeaning?.trim() || undefined,
          example: parsed.example?.trim() || undefined,
          exampleTranslation: parsed.exampleTranslation?.trim() || undefined,
          confusables: parsed.confusables?.trim() || undefined,
          audioFile: parsed.audioFile?.trim() || undefined,
          exampleAudioFile: parsed.exampleAudioFile?.trim() || undefined,
          frequencyRank:
            typeof parsed.frequencyRank === "number" && Number.isFinite(parsed.frequencyRank)
              ? parsed.frequencyRank
              : undefined,
        };
      }
    } catch {
      // fall through to heuristic fallback
    }
  }

  const word = stripClozeMarkup(card.question) || card.question.trim();
  const meaning = (card.clozeAnswer ?? "").trim() || card.explanation.split(/\r?\n/)[0]?.trim() || "";
  const extraLines = card.explanation
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== meaning);

  return {
    word,
    meaning,
    example: extraLines[0] || undefined,
    exampleTranslation: extraLines[1] || undefined,
  };
}

/**
 * Builds a canonical UpsertCardInput for a vocab entry so it works seamlessly with
 * Vocab HUD, search, FSRS, export, and AnkiConnect.
 */
export function buildVocabUpsertInput(
  deckId: string,
  meta: VocabCardMeta,
  options?: {
    id?: string;
    sourceTitle?: string;
    pageNumber?: number;
    knowledgePointId?: string;
  },
): UpsertCardInput {
  const cleanMeta: VocabCardMeta = {
    word: meta.word.trim(),
    reading: meta.reading?.trim() || undefined,
    phonetic: meta.phonetic?.trim() || undefined,
    pos: meta.pos?.trim() || undefined,
    meaning: meta.meaning.trim(),
    detailedMeaning: meta.detailedMeaning?.trim() || undefined,
    example: meta.example?.trim() || undefined,
    exampleTranslation: meta.exampleTranslation?.trim() || undefined,
    confusables: meta.confusables?.trim() || undefined,
    audioFile: meta.audioFile?.trim() || undefined,
    exampleAudioFile: meta.exampleAudioFile?.trim() || undefined,
    frequencyRank: meta.frequencyRank,
  };

  const expParts: string[] = [];
  if (cleanMeta.pos || cleanMeta.phonetic || cleanMeta.reading) {
    expParts.push(
      [cleanMeta.pos, cleanMeta.reading, cleanMeta.phonetic].filter(Boolean).join(" · "),
    );
  }
  if (cleanMeta.detailedMeaning && cleanMeta.detailedMeaning !== cleanMeta.meaning) {
    expParts.push(cleanMeta.detailedMeaning);
  }
  if (cleanMeta.example) {
    expParts.push(cleanMeta.example);
  }
  if (cleanMeta.exampleTranslation) {
    expParts.push(cleanMeta.exampleTranslation);
  }
  if (cleanMeta.confusables) {
    expParts.push(`易混辨析：${cleanMeta.confusables}`);
  }

  return {
    id: options?.id,
    knowledgePointId:
      options?.knowledgePointId ??
      `vocab_${cleanMeta.word.toLowerCase().replace(/\s+/g, "_")}`,
    deckId,
    cardType: "cloze",
    pageNumber: options?.pageNumber ?? cleanMeta.frequencyRank ?? 1,
    sourceTitle: options?.sourceTitle ?? "Vocab",
    question: `${cleanMeta.word}\n{{c1::${cleanMeta.meaning}}}`,
    clozeAnswer: cleanMeta.meaning,
    explanation: expParts.join("\n"),
    speechQuestion: cleanMeta.word,
    speechAnswer: cleanMeta.example || cleanMeta.meaning,
    vocabMetaJson: JSON.stringify(cleanMeta),
  };
}
