import type { CardRecord } from "../types";
import { parseVocabCardMeta } from "./vocabMeta";

export interface VocabMcqChoiceSet {
  options: string[];
  correctIndex: number;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizeMeaningKey(meaning: string): string {
  return meaning
    .toLowerCase()
    .replace(/[\s，,；;。.、()（）[\]【】]+/g, "")
    .trim();
}

function normalizePos(pos?: string): string {
  if (!pos) return "";
  return pos.toLowerCase().replace(/[^a-z\u4e00-\u9fff\u3040-\u30ff]/g, "");
}

/**
 * Generates an instant, zero-AI-cost 4-choice MCQ from the same vocab deck.
 * Prioritizes distractors with the same part-of-speech and similar meaning length.
 * Returns null if fewer than 4 distinct meanings exist in the pool.
 */
export function buildVocabMcqOptions(
  targetCard: CardRecord,
  pool: CardRecord[],
  seed?: number,
): VocabMcqChoiceSet | null {
  const targetMeta = parseVocabCardMeta(targetCard);
  const targetMeaning = targetMeta.meaning.trim();
  if (!targetMeaning) return null;

  const targetKey = normalizeMeaningKey(targetMeaning);
  const targetPos = normalizePos(targetMeta.pos);
  const targetLen = targetMeaning.length;

  const seenKeys = new Set<string>([targetKey]);
  const candidates: { meaning: string; score: number }[] = [];

  for (const card of pool) {
    if (card.id === targetCard.id) continue;
    const meta = parseVocabCardMeta(card);
    const meaning = meta.meaning.trim();
    if (!meaning) continue;
    const key = normalizeMeaningKey(meaning);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const samePos = targetPos && normalizePos(meta.pos) === targetPos ? 1 : 0;
    const lenDiff = Math.abs(meaning.length - targetLen);
    const lenScore = Math.max(0, 1 - lenDiff / Math.max(8, targetLen));
    candidates.push({
      meaning,
      score: samePos * 2 + lenScore,
    });
  }

  if (candidates.length < 3) return null;

  const rng = seededRandom(
    seed ?? hashString(`${targetCard.id}:${targetCard.reps}:${targetCard.lapses}`),
  );

  // Add slight jitter so repeated reviews of the same word get varied distractors
  const ranked = candidates
    .map((c) => ({ ...c, sortScore: c.score + rng() * 1.4 }))
    .sort((a, b) => b.sortScore - a.sortScore);

  const distractors = ranked.slice(0, 3).map((c) => c.meaning);
  const all = [targetMeaning, ...distractors];

  // Fisher-Yates shuffle
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }

  const correctIndex = all.indexOf(targetMeaning);
  return {
    options: all,
    correctIndex: correctIndex >= 0 ? correctIndex : 0,
  };
}
