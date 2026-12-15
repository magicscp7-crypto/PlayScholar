import type { CardRecord } from "../types";

export type CardTypeFilter = "all" | "mcq" | "cloze" | "roman_mcq";
export type CardStatusFilter =
  | "all"
  | "due"
  | "learning"
  | "mastered"
  | "flagged"
  | "suspended";

const ROMAN_STATEMENT_I_RE = /(?:^|\n)\s*I\.\s+\S/;
const ROMAN_STATEMENT_II_RE = /(?:^|\n)\s*II\.\s+\S/;

/**
 * Identifies university exam-style Roman numeral multi-statement trap MCQs
 * (containing at least `I.` and `II.` statement lines).
 */
export function isRomanMultiTrapCard(card: Pick<CardRecord, "cardType" | "question">): boolean {
  if (card.cardType !== "mcq") return false;
  return ROMAN_STATEMENT_I_RE.test(card.question) && ROMAN_STATEMENT_II_RE.test(card.question);
}

export interface DeckCardFilterOptions {
  query?: string;
  typeFilter?: CardTypeFilter;
  statusFilter?: CardStatusFilter;
  sourceFilter?: string;
  nowMs?: number;
}

export function filterDeckCards(
  cards: readonly CardRecord[],
  opts: DeckCardFilterOptions,
): CardRecord[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const typeFilter = opts.typeFilter ?? "all";
  const statusFilter = opts.statusFilter ?? "all";
  const sourceFilter = (opts.sourceFilter ?? "all").trim();
  const nowMs = opts.nowMs ?? Date.now();

  return cards.filter((c) => {
    if (typeFilter === "mcq" && c.cardType !== "mcq") return false;
    if (typeFilter === "cloze" && c.cardType !== "cloze") return false;
    if (typeFilter === "roman_mcq" && !isRomanMultiTrapCard(c)) return false;

    if (statusFilter === "due") {
      if (c.suspended || new Date(c.dueAt).getTime() > nowMs) return false;
    } else if (statusFilter === "learning") {
      if (c.suspended || !(c.fsrsState === 1 || c.fsrsState === 3)) return false;
    } else if (statusFilter === "mastered") {
      if (c.suspended || !(c.fsrsState === 2 && c.stability >= 7)) return false;
    } else if (statusFilter === "flagged") {
      if (!c.flaggedForReview) return false;
    } else if (statusFilter === "suspended") {
      if (!c.suspended) return false;
    }

    if (sourceFilter && sourceFilter !== "all") {
      const src = (c.sourceTitle || "").trim();
      if (src !== sourceFilter) return false;
    }

    if (q) {
      const hay = [
        c.question,
        c.clozeAnswer ?? "",
        c.explanation ?? "",
        c.sourceTitle ?? "",
        ...(c.options ?? []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

export interface CardFilterCounts {
  all: number;
  mcq: number;
  cloze: number;
  romanMcq: number;
  due: number;
  learning: number;
  mastered: number;
  flagged: number;
  suspended: number;
  sources: Array<{ name: string; count: number }>;
}

export function computeCardFilterCounts(
  cards: readonly CardRecord[],
  nowMs = Date.now(),
): CardFilterCounts {
  let mcq = 0;
  let cloze = 0;
  let romanMcq = 0;
  let due = 0;
  let learning = 0;
  let mastered = 0;
  let flagged = 0;
  let suspended = 0;
  const sourceMap = new Map<string, number>();

  for (const c of cards) {
    if (c.cardType === "mcq") {
      mcq += 1;
      if (isRomanMultiTrapCard(c)) romanMcq += 1;
    } else if (c.cardType === "cloze") {
      cloze += 1;
    }

    if (c.suspended) {
      suspended += 1;
    } else {
      if (new Date(c.dueAt).getTime() <= nowMs) due += 1;
      if (c.fsrsState === 1 || c.fsrsState === 3) learning += 1;
      if (c.fsrsState === 2 && c.stability >= 7) mastered += 1;
    }
    if (c.flaggedForReview) flagged += 1;

    const src = (c.sourceTitle || "").trim();
    if (src) {
      sourceMap.set(src, (sourceMap.get(src) ?? 0) + 1);
    }
  }

  const sources = Array.from(sourceMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    all: cards.length,
    mcq,
    cloze,
    romanMcq,
    due,
    learning,
    mastered,
    flagged,
    suspended,
    sources,
  };
}
