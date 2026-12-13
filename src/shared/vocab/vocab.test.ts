import { describe, expect, it } from "vitest";
import type { CardRecord, VocabDeckConfig } from "../types";
import {
  addDailyNewBonus,
  buildVocabUpsertInput,
  DEFAULT_VOCAB_DECK_CONFIG,
  getEffectiveDailyNewLimit,
  parseVocabCardMeta,
  parseVocabDeckConfig,
} from "./vocabMeta";
import { buildVocabSessionQueue, requeueMissedVocabCard } from "./vocabQueue";
import { buildVocabMcqOptions } from "./distractorEngine";
import { buildContextClozePrompt } from "./contextCloze";
import { resolveVocabEdgeVoice } from "./vocabAudio";

function makeVocabCard(
  id: string,
  word: string,
  meaning: string,
  overrides: Partial<CardRecord> = {},
  extraMeta: Record<string, unknown> = {},
): CardRecord {
  return {
    id,
    knowledgePointId: `kp_${id}`,
    deckId: "vdeck_1",
    cardType: "cloze",
    pageNumber: 1,
    sourceTitle: "IELTS",
    question: `${word}\n{{c1::${meaning}}}`,
    clozeAnswer: meaning,
    options: null,
    correctOptionIndex: null,
    explanation: "",
    speechQuestion: word,
    speechAnswer: meaning,
    fsrsState: 0,
    dueAt: "2026-01-01T00:00:00.000Z",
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
    createdAt: `2026-01-01T00:00:0${id.slice(-1)}.000Z`,
    vocabMetaJson: JSON.stringify({ word, meaning, ...extraMeta }),
    ...overrides,
  };
}

describe("vocabMeta", () => {
  it("parses deck config with safe defaults and daily +10 bonus", () => {
    const cfg = parseVocabDeckConfig(JSON.stringify({ targetLang: "ja", dailyNewLimit: 15 }));
    expect(cfg.targetLang).toBe("ja");
    expect(cfg.dailyNewLimit).toBe(15);
    expect(getEffectiveDailyNewLimit(cfg, "2026-12-13")).toBe(15);

    const boosted = addDailyNewBonus(cfg, 10, "2026-12-13");
    expect(getEffectiveDailyNewLimit(boosted, "2026-12-13")).toBe(25);
    expect(getEffectiveDailyNewLimit(boosted, "2026-12-14")).toBe(15);
  });

  it("builds canonical upsert input and parses legacy cloze fallback", () => {
    const upsert = buildVocabUpsertInput("vdeck_1", {
      word: "ubiquitous",
      phonetic: "/juːˈbɪk.wɪ.təs/",
      pos: "adj.",
      meaning: "无处不在的",
      example: "Smartphones are ubiquitous today.",
    });
    expect(upsert.vocabMetaJson).toContain("ubiquitous");
    expect(upsert.clozeAnswer).toBe("无处不在的");

    const fallback = parseVocabCardMeta({
      question: "ephemeral\n{{c1::短暂的}}",
      clozeAnswer: "短暂的",
      explanation: "Fame is ephemeral.",
      vocabMetaJson: "",
    });
    expect(fallback.word).toBe("ephemeral");
    expect(fallback.meaning).toBe("短暂的");
    expect(fallback.example).toBe("Fame is ephemeral.");
  });
});

describe("vocabQueue", () => {
  const baseCfg: VocabDeckConfig = {
    ...DEFAULT_VOCAB_DECK_CONFIG,
    dailyNewLimit: 2,
    queueOrder: "interleaved",
  };

  it("enforces dailyNewLimit, excludes suspended cards, and interleaves review + new", () => {
    const now = new Date("2026-12-13T12:00:00.000Z");
    const cards: CardRecord[] = [
      makeVocabCard("r1", "alpha", "阿尔法", { reps: 3, dueAt: "2026-12-13T10:00:00.000Z" }),
      makeVocabCard("r2", "beta", "贝塔", { reps: 2, dueAt: "2026-12-13T11:00:00.000Z" }),
      makeVocabCard("r3", "future", "未来", { reps: 2, dueAt: "2026-12-15T11:00:00.000Z" }),
      makeVocabCard("n1", "gamma", "伽马", { reps: 0 }, { frequencyRank: 1 }),
      makeVocabCard("n2", "delta", "德尔塔", { reps: 0 }, { frequencyRank: 2 }),
      makeVocabCard("n3", "epsilon", "艾普西隆", { reps: 0 }, { frequencyRank: 3 }),
      makeVocabCard("s1", "known", "熟词", { reps: 0, suspended: true }),
    ];

    const res = buildVocabSessionQueue(cards, baseCfg, 0, now);
    expect(res.dueReviewCount).toBe(2);
    expect(res.newAssignedCount).toBe(2);
    expect(res.totalNewAvailable).toBe(3);
    expect(res.queue.map((c) => c.id)).toEqual(["r1", "r2", "n1", "n2"]);

    // If 1 new card was already learned today, only 1 new card is assigned
    const resAfterOne = buildVocabSessionQueue(cards, baseCfg, 1, now);
    expect(resAfterOne.newAssignedCount).toBe(1);
    expect(resAfterOne.queue.map((c) => c.id)).toEqual(["r1", "r2", "n1"]);
  });

  it("re-queues missed cards 3-5 positions ahead without duplicating", () => {
    const cards = ["c1", "c2", "c3", "c4", "c5", "c6"].map((id) =>
      makeVocabCard(id, id, `m_${id}`),
    );
    const updated = requeueMissedVocabCard(cards, 0, cards[0], 4);
    expect(updated.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4", "c5", "c1", "c6"]);

    // Calling again when already ahead is a no-op
    const deduped = requeueMissedVocabCard(updated, 0, cards[0], 4);
    expect(deduped.length).toBe(updated.length);
  });
});

describe("distractorEngine", () => {
  it("generates 4 unique choices preferring same POS and returns null when pool < 4", () => {
    const pool = [
      makeVocabCard("1", "vivid", "生动的", {}, { pos: "adj." }),
      makeVocabCard("2", "bleak", "荒凉的", {}, { pos: "adj." }),
      makeVocabCard("3", "lucid", "清晰的", {}, { pos: "adj." }),
      makeVocabCard("4", "candid", "坦率的", {}, { pos: "adj." }),
      makeVocabCard("5", "sprint", "冲刺", {}, { pos: "v." }),
    ];
    const mcq = buildVocabMcqOptions(pool[0], pool, 42);
    expect(mcq).not.toBeNull();
    expect(mcq!.options.length).toBe(4);
    expect(mcq!.options[mcq!.correctIndex]).toBe("生动的");
    expect(new Set(mcq!.options).size).toBe(4);

    // Too small pool returns null
    expect(buildVocabMcqOptions(pool[0], pool.slice(0, 3), 42)).toBeNull();
  });
});

describe("contextCloze & vocabAudio", () => {
  it("masks English inflections and Japanese words in example sentences", () => {
    const en = buildContextClozePrompt({
      word: "mitigate",
      meaning: "缓解",
      example: "They are mitigating the risks effectively.",
    });
    expect(en).not.toBeNull();
    expect(en!.maskedSentence).toBe("They are ______ the risks effectively.");
    expect(en!.matchedForm).toBe("mitigating");

    const ja = buildContextClozePrompt({
      word: "曖昧",
      reading: "あいまい",
      meaning: "模糊的",
      example: "彼の返事はいつも曖昧だ。",
    });
    expect(ja).not.toBeNull();
    expect(ja!.maskedSentence).toBe("彼の返事はいつも（＿＿＿）だ。");
  });

  it("maps target languages to appropriate Edge-TTS neural voices", () => {
    expect(resolveVocabEdgeVoice("en")).toBe("en-US-AvaMultilingualNeural");
    expect(resolveVocabEdgeVoice("ja")).toBe("ja-JP-NanamiNeural");
    expect(resolveVocabEdgeVoice("ja", "ja-JP-KeitaNeural")).toBe("ja-JP-KeitaNeural");
  });
});
