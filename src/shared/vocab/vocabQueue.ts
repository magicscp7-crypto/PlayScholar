import type { CardRecord, VocabDeckConfig } from "../types";
import { getEffectiveDailyNewLimit, getLocalDateKey, parseVocabCardMeta } from "./vocabMeta";

export interface VocabQueueBuildResult {
  queue: CardRecord[];
  dueReviewCount: number;
  newAssignedCount: number;
  remainingNewQuota: number;
  totalNewAvailable: number;
  effectiveDailyNewLimit: number;
  learnedNewToday: number;
}

/**
 * Builds a daily-capped vocab study queue from all non-suspended cards in a vocab deck.
 * - Due review cards (reps > 0 && dueAt <= now) are always included.
 * - New cards (reps === 0) are capped by `effectiveDailyNewLimit - learnedNewToday`.
 * - Supports `interleaved` (mix 2 review : 1 new) and `review_first` orderings.
 */
export function buildVocabSessionQueue(
  cards: CardRecord[],
  config: VocabDeckConfig,
  learnedNewToday: number,
  now: Date = new Date(),
): VocabQueueBuildResult {
  const nowMs = now.getTime();
  const todayKey = getLocalDateKey(now);
  const effectiveDailyNewLimit = getEffectiveDailyNewLimit(config, todayKey);
  const safeLearnedToday = Math.max(0, Math.round(learnedNewToday));
  const remainingNewQuota = Math.max(0, effectiveDailyNewLimit - safeLearnedToday);

  const dueReviews: CardRecord[] = [];
  const availableNew: CardRecord[] = [];

  for (const card of cards) {
    if (card.suspended || card.curriculumLocked || card.curriculumRetired) continue;
    if (card.buriedUntil) {
      const buriedMs = new Date(card.buriedUntil).getTime();
      if (!Number.isNaN(buriedMs) && buriedMs > nowMs) continue;
    }

    if (card.reps === 0) {
      availableNew.push(card);
    } else {
      const dueMs = new Date(card.dueAt).getTime();
      if (Number.isNaN(dueMs) || dueMs <= nowMs) {
        dueReviews.push(card);
      }
    }
  }

  // Reviews: higher lapses first, then earliest due
  dueReviews.sort((a, b) => {
    if (b.lapses !== a.lapses) return b.lapses - a.lapses;
    return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
  });

  // New cards: frequencyRank ASC if present, then pageNumber ASC, then createdAt ASC
  availableNew.sort((a, b) => {
    const rankA = parseVocabCardMeta(a).frequencyRank ?? Number.MAX_SAFE_INTEGER;
    const rankB = parseVocabCardMeta(b).frequencyRank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const assignedNew = availableNew.slice(0, remainingNewQuota);
  let queue: CardRecord[];

  if (config.queueOrder === "review_first") {
    queue = [...dueReviews, ...assignedNew];
  } else {
    // Interleave roughly 2 review cards per 1 new card for smooth pacing
    queue = [];
    let r = 0;
    let n = 0;
    while (r < dueReviews.length || n < assignedNew.length) {
      if (r < dueReviews.length) queue.push(dueReviews[r++]);
      if (r < dueReviews.length) queue.push(dueReviews[r++]);
      if (n < assignedNew.length) queue.push(assignedNew[n++]);
    }
  }

  return {
    queue,
    dueReviewCount: dueReviews.length,
    newAssignedCount: assignedNew.length,
    remainingNewQuota,
    totalNewAvailable: availableNew.length,
    effectiveDailyNewLimit,
    learnedNewToday: safeLearnedToday,
  };
}

/**
 * In-session snowball re-queue: when the user misses a word (wrong MCQ or Again),
 * inserts it 3-5 cards ahead in the active queue so they recall it again in this session.
 * Avoids inserting a duplicate if the card is already scheduled later in the queue.
 */
export function requeueMissedVocabCard(
  queue: CardRecord[],
  currentIndex: number,
  missedCard: CardRecord,
  offset: number = 4,
): CardRecord[] {
  if (queue.length === 0) return [missedCard];
  const clampedOffset = Math.max(2, Math.min(6, Math.round(offset)));
  // Check if this card is already pending ahead of currentIndex
  const alreadyAhead = queue
    .slice(currentIndex + 1)
    .some((c) => c.id === missedCard.id);
  if (alreadyAhead) return queue;

  const next = [...queue];
  const insertAt = Math.min(next.length, currentIndex + 1 + clampedOffset);
  next.splice(insertAt, 0, missedCard);
  return next;
}
