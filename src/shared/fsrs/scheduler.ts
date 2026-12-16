import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  type Card,
  type Grade,
  type RecordLogItem,
} from "ts-fsrs";
import { DEFAULT_FSRS_WEIGHTS } from "./optimizer";

export interface FsrsWeightsMeta {
  sampleCount: number;
  baselineLogLoss: number;
  optimizedLogLoss: number;
  optimizedAt: string;
}

export interface FsrsUserPreferences {
  targetRetention: number;
  crunchRetention: number;
  maxIntervalDays: number;
  customWeights?: number[] | null;
  weightsMeta?: FsrsWeightsMeta | null;
}

const FSRS_PREFS_KEY = "playscholar_fsrs_prefs_v1";

export const DEFAULT_FSRS_PREFS: FsrsUserPreferences = {
  targetRetention: 0.9,
  crunchRetention: 0.94,
  maxIntervalDays: 36500,
  customWeights: null,
  weightsMeta: null,
};

function sanitizeCustomWeights(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== DEFAULT_FSRS_WEIGHTS.length) {
    return null;
  }
  const out: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isFinite(item)) {
      return null;
    }
    out.push(item);
  }
  return out;
}

function sanitizeWeightsMeta(raw: unknown): FsrsWeightsMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.sampleCount !== "number" ||
    !Number.isFinite(obj.sampleCount) ||
    typeof obj.baselineLogLoss !== "number" ||
    !Number.isFinite(obj.baselineLogLoss) ||
    typeof obj.optimizedLogLoss !== "number" ||
    !Number.isFinite(obj.optimizedLogLoss) ||
    typeof obj.optimizedAt !== "string"
  ) {
    return null;
  }
  return {
    sampleCount: Math.max(0, Math.round(obj.sampleCount)),
    baselineLogLoss: obj.baselineLogLoss,
    optimizedLogLoss: obj.optimizedLogLoss,
    optimizedAt: obj.optimizedAt,
  };
}

export function loadFsrsPrefs(): FsrsUserPreferences {
  try {
    const raw = localStorage.getItem(FSRS_PREFS_KEY);
    if (!raw) return DEFAULT_FSRS_PREFS;
    const parsed = JSON.parse(raw) as Partial<FsrsUserPreferences>;
    const customWeights = sanitizeCustomWeights(parsed.customWeights);
    const weightsMeta = customWeights ? sanitizeWeightsMeta(parsed.weightsMeta) : null;
    return {
      targetRetention: Math.min(0.97, Math.max(0.8, Number(parsed.targetRetention) || 0.9)),
      crunchRetention: Math.min(0.98, Math.max(0.85, Number(parsed.crunchRetention) || 0.94)),
      maxIntervalDays: Math.max(7, Math.round(Number(parsed.maxIntervalDays) || 36500)),
      customWeights,
      weightsMeta,
    };
  } catch {
    return DEFAULT_FSRS_PREFS;
  }
}

export function saveFsrsPrefs(prefs: FsrsUserPreferences): void {
  try {
    localStorage.setItem(FSRS_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export interface SchedulerOptions {
  examDaysRemaining?: number | null;
  crunchMode?: boolean;
  requestRetention?: number;
  /** When passed via in-game Blitz micro-probe, scale the scheduled interval by 0.5x (half progress). */
  blitzHalfStep?: boolean;
}

export function createScheduler(options: SchedulerOptions = {}) {
  const { examDaysRemaining, crunchMode, requestRetention } = options;
  const userPrefs = loadFsrsPrefs();
  const isCrunch = Boolean(crunchMode && examDaysRemaining && examDaysRemaining > 0);

  const params = generatorParameters({
    request_retention:
      requestRetention ?? (isCrunch ? userPrefs.crunchRetention : userPrefs.targetRetention),
    maximum_interval: isCrunch
      ? Math.max(1, Math.floor((examDaysRemaining ?? 7) * 0.4))
      : userPrefs.maxIntervalDays,
    enable_fuzz: true,
    ...(userPrefs.customWeights ? { w: userPrefs.customWeights } : {}),
  });

  return fsrs(params);
}

export function newFsrsCard(now: Date = new Date()): Card {
  return createEmptyCard(now);
}

export function scheduleCardReview(
  card: Card,
  grade: Grade,
  now: Date = new Date(),
  options?: SchedulerOptions,
): RecordLogItem {
  const scheduler = createScheduler(options);
  const outcomes = scheduler.repeat(card, now);
  const res = outcomes[grade];
  if (options?.blitzHalfStep && grade !== Rating.Again) {
    const deltaMs = Math.max(60_000, res.card.due.getTime() - now.getTime());
    const halfDeltaMs = Math.max(60_000, Math.round(deltaMs * 0.5));
    const scaledDays = Math.max(0, Math.round(res.card.scheduled_days * 0.5));
    return {
      ...res,
      card: {
        ...res.card,
        due: new Date(now.getTime() + halfDeltaMs),
        scheduled_days: scaledDays,
        stability: Number((res.card.stability * 0.65).toFixed(4)),
      },
    };
  }
  return res;
}

import type { CardRecord, DeckRecord } from "../types";
import { computeExamDaysRemaining } from "../types";

export function formatIntervalPreview(due: Date, now: Date = new Date()): string {
  const diffMin = Math.max(1, Math.round((due.getTime() - now.getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays}d`;
}

/**
 * Outer Exam Priority Queue score: P = w1*F + w2*E + w3*W + w4*C
 * Keeps FSRS core memory parameters untouched while prioritizing high-yield & overdue cards.
 */
export function computeExamPriorityScore(
  card: CardRecord,
  deck: DeckRecord | undefined,
  nowMs: number = Date.now(),
): number {
  const dueMs = new Date(card.dueAt).getTime();
  const overdueDays = Number.isNaN(dueMs) ? 0 : Math.max(0, (nowMs - dueMs) / 86_400_000);
  const scheduled = Math.max(1, card.scheduledDays || 1);

  // F: FSRS urgency (0..1)
  const F =
    card.reps === 0
      ? 0.55
      : Math.min(1, 0.35 + (overdueDays / scheduled) * 0.65);

  // E: Exam proximity urgency (0..1)
  const examDays = computeExamDaysRemaining(deck?.examDate ?? null);
  let E = 0.2;
  if (examDays !== null) {
    const base = examDays <= 3 ? 1.0 : examDays <= 7 ? 0.85 : examDays <= 14 ? 0.65 : examDays <= 30 ? 0.45 : 0.25;
    E = deck?.crunchMode ? Math.min(1, base + 0.15) : base;
  }

  // W: Recent wrong / difficulty weight (0..1)
  const lapseRate = card.reps > 0 ? Math.min(1, card.lapses / Math.max(1, card.reps)) : 0;
  const diffNorm = Math.min(1, Math.max(0, (card.difficulty || 0) / 10));
  const W = Math.min(1, lapseRate * 0.7 + diffNorm * 0.3);

  // C: Concept importance weight (1=normal, 2=key, 3=critical)
  const imp = card.importance ?? 1;
  const C = imp >= 3 ? 1.0 : imp === 2 ? 0.65 : 0.25;

  const isCrunch = Boolean(deck?.crunchMode);
  const w1 = isCrunch ? 0.25 : 0.40;
  const w2 = isCrunch ? 0.25 : 0.15;
  const w3 = isCrunch ? 0.25 : 0.25;
  const w4 = isCrunch ? 0.25 : 0.20;

  return w1 * F + w2 * E + w3 * W + w4 * C;
}

export function sortDueCardsByExamPriority(
  cards: CardRecord[],
  decks: DeckRecord[],
  nowMs: number = Date.now(),
): CardRecord[] {
  const deckMap = new Map(decks.map((d) => [d.id, d]));
  // Pre-sort descending by baseScore (and ascending by dueMs) -> O(N log N)
  const items = cards
    .map((card) => ({
      card,
      baseScore: computeExamPriorityScore(card, deckMap.get(card.deckId), nowMs),
      dueMs: new Date(card.dueAt).getTime(),
      used: false,
    }))
    .sort((a, b) => {
      const diff = b.baseScore - a.baseScore;
      if (Math.abs(diff) > 1e-6) return diff;
      return a.dueMs - b.dueMs;
    });

  const ordered: CardRecord[] = [];
  let head = 0;

  while (ordered.length < items.length) {
    while (head < items.length && items[head].used) head++;
    if (head >= items.length) break;

    const prev1 = ordered.length >= 1 ? ordered[ordered.length - 1] : undefined;
    const prev2 = ordered.length >= 2 ? ordered[ordered.length - 2] : undefined;

    let bestIdx = head;
    let bestEffective = -Infinity;

    // Because `items` is sorted by baseScore DESC, once items[i].baseScore < bestEffective
    // no further item can beat bestEffective (penalties are >= 0) -> exact optimality in O(N log N).
    for (let i = head; i < items.length; i++) {
      const item = items[i];
      if (item.used) continue;
      if (item.baseScore < bestEffective - 1e-6) break;

      let penalty = 0;
      if (prev1 && item.card.sourceTitle && item.card.sourceTitle === prev1.sourceTitle) {
        penalty = item.card.pageNumber === prev1.pageNumber ? 0.35 : 0.1;
      } else if (prev2 && item.card.sourceTitle && item.card.sourceTitle === prev2.sourceTitle) {
        penalty = item.card.pageNumber === prev2.pageNumber ? 0.15 : 0.04;
      }

      const effective = item.baseScore - penalty;
      const diff = effective - bestEffective;
      if (diff > 1e-6 || (Math.abs(diff) <= 1e-6 && item.dueMs < items[bestIdx].dueMs)) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    items[bestIdx].used = true;
    ordered.push(items[bestIdx].card);
  }

  return ordered;
}

export { Rating };
export type { Grade, Card };
