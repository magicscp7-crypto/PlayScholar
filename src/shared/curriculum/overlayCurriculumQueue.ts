import type { OverlayStudyMode } from "../ipc/overlay";
import type {
  AtomicLearnBundle,
  CardRecord,
  CurriculumStepRecord,
} from "../types";

export interface OverlayCurriculumBundleMeta {
  lessonId: string;
  lessonTitle: string;
  moduleTitle: string;
  lessonKind: string;
  lessonStepTotal: number;
  lessonStepCompleted: number;
  bundleId: string;
  bundleStepIndex: number;
  bundleStepTotal: number;
  isLastStepInLesson: boolean;
}

export type OverlayQueueItem =
  | { kind: "review_card"; card: CardRecord }
  | {
      kind: "curriculum_step";
      step: CurriculumStepRecord;
      bundleMeta: OverlayCurriculumBundleMeta;
    };

export interface BuildSmartOverlayQueueParams {
  dueCards: CardRecord[];
  bundles: AtomicLearnBundle[];
  mode: OverlayStudyMode;
  includeLearnInMixed: boolean;
  reviewPerBundle: number;
  backlogThreshold: number;
}

export interface BuildSmartOverlayQueueResult {
  items: OverlayQueueItem[];
  backlogPaused: boolean;
  dueCount: number;
}

/**
 * Builds the overlay study queue for static, dynamic, learn, or mixed modes.
 * In mixed mode, enforces the review backlog circuit breaker and interleaves
 * `reviewPerBundle` due cards with complete, indivisible `AtomicLearnBundle` units.
 */
export function buildSmartOverlayQueue(
  params: BuildSmartOverlayQueueParams,
): BuildSmartOverlayQueueResult {
  const {
    dueCards,
    bundles,
    mode,
    includeLearnInMixed,
    reviewPerBundle,
    backlogThreshold,
  } = params;

  const dueCount = dueCards.length;
  const lessonSeenCounts = new Map<string, number>();

  const pushBundle = (
    items: OverlayQueueItem[],
    bundle: AtomicLearnBundle,
    bundleIdx: number,
  ) => {
    if (bundle.steps.length === 0) return;
    const bundleId = `${bundle.lessonId}:${bundle.steps[0]?.id ?? bundleIdx}`;
    const bundleStepTotal = bundle.steps.length;

    let seenInLesson =
      lessonSeenCounts.get(bundle.lessonId) ?? bundle.lessonStepCompleted;

    for (let stepIdx = 0; stepIdx < bundleStepTotal; stepIdx++) {
      const step = bundle.steps[stepIdx];
      seenInLesson += 1;
      lessonSeenCounts.set(bundle.lessonId, seenInLesson);

      const effectiveTotal =
        bundle.lessonStepTotal > 0 ? bundle.lessonStepTotal : bundleStepTotal;
      const isLastStepInLesson =
        seenInLesson >= effectiveTotal ||
        (bundle.lessonStepTotal > 0 && step.orderIndex >= bundle.lessonStepTotal - 1);

      items.push({
        kind: "curriculum_step",
        step,
        bundleMeta: {
          lessonId: bundle.lessonId,
          lessonTitle: bundle.lessonTitle,
          moduleTitle: bundle.moduleTitle,
          lessonKind: bundle.lessonKind,
          lessonStepTotal: bundle.lessonStepTotal,
          lessonStepCompleted: bundle.lessonStepCompleted,
          bundleId,
          bundleStepIndex: stepIdx,
          bundleStepTotal,
          isLastStepInLesson,
        },
      });
    }
  };

  if (mode === "learn") {
    const items: OverlayQueueItem[] = [];
    bundles.forEach((bundle, bundleIdx) => {
      pushBundle(items, bundle, bundleIdx);
    });
    return { items, backlogPaused: false, dueCount };
  }

  if (mode === "static" || mode === "dynamic") {
    return {
      items: dueCards.map((card) => ({ kind: "review_card", card })),
      backlogPaused: false,
      dueCount,
    };
  }

  // mode === "mixed"
  if (!includeLearnInMixed) {
    return {
      items: dueCards.map((card) => ({ kind: "review_card", card })),
      backlogPaused: false,
      dueCount,
    };
  }

  if (backlogThreshold > 0 && dueCount > backlogThreshold) {
    return {
      items: dueCards.map((card) => ({ kind: "review_card", card })),
      backlogPaused: true,
      dueCount,
    };
  }

  const validBundles = bundles.filter((b) => b.steps.length > 0);
  const reviewsChunk = Math.max(0, Math.floor(reviewPerBundle));
  const items: OverlayQueueItem[] = [];

  let cardIdx = 0;
  let bundleIdx = 0;

  while (cardIdx < dueCards.length || bundleIdx < validBundles.length) {
    for (let r = 0; r < reviewsChunk && cardIdx < dueCards.length; r++) {
      items.push({ kind: "review_card", card: dueCards[cardIdx++] });
    }

    if (bundleIdx < validBundles.length) {
      pushBundle(items, validBundles[bundleIdx], bundleIdx);
      bundleIdx += 1;
    } else if (reviewsChunk === 0 && cardIdx < dueCards.length) {
      while (cardIdx < dueCards.length) {
        items.push({ kind: "review_card", card: dueCards[cardIdx++] });
      }
    }
  }

  return { items, backlogPaused: false, dueCount };
}
