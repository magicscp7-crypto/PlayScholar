import type { VocabCardMeta } from "../types";

export interface ContextClozePrompt {
  maskedSentence: string;
  answer: string;
  matchedForm: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildEnglishWordPattern(word: string): RegExp {
  const clean = word.trim();
  const variants = new Set<string>([clean]);
  const lower = clean.toLowerCase();

  if (/^[a-z-]+$/i.test(clean) && clean.length >= 3) {
    variants.add(`${clean}s`);
    variants.add(`${clean}es`);
    variants.add(`${clean}ed`);
    variants.add(`${clean}ing`);
    variants.add(`${clean}d`);
    if (lower.endsWith("e") && clean.length >= 4) {
      const stem = clean.slice(0, -1);
      variants.add(`${stem}ing`);
      variants.add(`${stem}ed`);
    }
    if (lower.endsWith("y") && clean.length >= 4) {
      const stem = clean.slice(0, -1);
      variants.add(`${stem}ies`);
      variants.add(`${stem}ied`);
    }
  }

  const alts = Array.from(variants)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  return new RegExp(`\\b(${alts.join("|")})\\b`, "i");
}

/**
 * Masks the target word inside `meta.example` for Context Cloze drills.
 * Supports English inflections and CJK/Japanese exact or stem matches.
 */
export function buildContextClozePrompt(meta: VocabCardMeta): ContextClozePrompt | null {
  const example = (meta.example ?? "").trim();
  const word = (meta.word ?? "").trim();
  if (!example || !word) return null;

  const isLatin = /^[A-Za-z\u00c0-\u024f\s'-]+$/.test(word);
  if (isLatin) {
    const pattern = buildEnglishWordPattern(word);
    const match = example.match(pattern);
    if (!match) return null;
    const matchedForm = match[1];
    const maskedSentence = example.replace(pattern, "______");
    return { maskedSentence, answer: word, matchedForm };
  }

  // Non-Latin (Japanese / Korean / Chinese / etc.): exact match first, then Japanese verb/adj stem
  if (example.includes(word)) {
    return {
      maskedSentence: example.replace(word, "（＿＿＿）"),
      answer: word,
      matchedForm: word,
    };
  }
  if (word.length >= 2) {
    const stem = word.slice(0, -1);
    if (stem.length >= 1 && example.includes(stem)) {
      return {
        maskedSentence: example.replace(stem, "（＿＿＿）"),
        answer: word,
        matchedForm: stem,
      };
    }
  }

  return null;
}
