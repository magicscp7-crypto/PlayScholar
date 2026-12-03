import { Rating, type Grade } from "ts-fsrs";

/** Self-reported confidence level when submitting an MCQ answer. */
export type AnswerConfidence = "confident" | "guess";

/** Parameters for resolving the FSRS grade of an MCQ attempt. */
export interface ResolveConfidenceGradeParams {
  isCorrect: boolean;
  confidence: AnswerConfidence;
  elapsedMs: number;
  override?: Grade | null;
  slowThresholdMs?: number;
}

/** Result of resolving an MCQ attempt's FSRS grade and calibration flag. */
export interface ConfidenceGradeResult {
  grade: Grade;
  highConfidenceMiss: boolean;
}

const DEFAULT_SLOW_THRESHOLD_MS = 20000;

/**
 * Generates a shuffled array of option indices `[0, ..., count - 1]` using Fisher-Yates.
 * Returns `[]` when `count <= 0`.
 */
export function createOptionOrder(
  count: number,
  rng: () => number = Math.random,
): number[] {
  const length = Number.isFinite(count) ? Math.floor(count) : 0;
  if (length <= 0) {
    return [];
  }

  const order = Array.from({ length }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rng() * (i + 1))));
    const temp = order[i];
    order[i] = order[j];
    order[j] = temp;
  }
  return order;
}

/**
 * Maps an MCQ answer's correctness, confidence, response time, and optional manual override
 * to an FSRS `Grade` and whether it constitutes a high-confidence miss.
 */
export function resolveConfidenceGrade(
  params: ResolveConfidenceGradeParams,
): ConfidenceGradeResult {
  if (params.override != null) {
    return { grade: params.override, highConfidenceMiss: false };
  }

  if (!params.isCorrect) {
    return {
      grade: Rating.Again,
      highConfidenceMiss: params.confidence === "confident",
    };
  }

  const slowThresholdMs = params.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS;
  if (params.confidence === "guess" || params.elapsedMs >= slowThresholdMs) {
    return { grade: Rating.Hard, highConfidenceMiss: false };
  }

  return { grade: Rating.Good, highConfidenceMiss: false };
}
