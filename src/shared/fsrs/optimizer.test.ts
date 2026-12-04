import { describe, expect, it } from "vitest";
import { createEmptyCard, fsrs, generatorParameters, Rating } from "ts-fsrs";
import {
  DEFAULT_FSRS_WEIGHTS,
  FSRS_WEIGHT_BOUNDS,
  optimizeFsrsWeights,
  type OptimizerReviewLog,
} from "./optimizer";

/**
 * Deterministic PRNG (Mulberry32) so synthetic review histories are 100% reproducible.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates synthetic multi-review histories under a target memory curve
 * controlled by `initialStabilityScale` and `growthScale`.
 */
function generateSyntheticLogs(opts: {
  cardCount: number;
  reviewsPerCard: number;
  initialStabilityScale: number;
  growthScale: number;
  seed: number;
}): OptimizerReviewLog[] {
  const rand = mulberry32(opts.seed);
  const logs: OptimizerReviewLog[] = [];
  const baseMs = Date.parse("2026-01-01T09:00:00.000Z");
  const msPerDay = 86_400_000;

  for (let c = 0; c < opts.cardCount; c++) {
    const cardId = `card_${c}`;
    let ts = baseMs + c * 3600_000;
    // Initial review (Good or Hard)
    const initRating = rand() < 0.75 ? 3 : 2;
    logs.push({ cardId, rating: initRating, reviewedAt: new Date(ts).toISOString() });

    let trueStability = (initRating === 3 ? 2.3 : 1.3) * opts.initialStabilityScale;

    for (let r = 1; r < opts.reviewsPerCard; r++) {
      // Schedule reviews at varied intervals (1 to 14 days) so forgetting curve is observable
      const deltaDays = Math.max(1, Math.round(1 + rand() * 8 * Math.min(r, 3)));
      ts += deltaDays * msPerDay;

      // True retrievability under synthetic learner
      const trueR = Math.pow(1 + (19 / 81) * (deltaDays / Math.max(0.1, trueStability)), -0.5);
      const recalled = rand() < trueR;
      const rating = recalled ? (rand() < 0.2 ? 4 : rand() < 0.85 ? 3 : 2) : 1;

      logs.push({ cardId, rating, reviewedAt: new Date(ts).toISOString() });

      if (rating === 1) {
        trueStability = Math.max(0.25, trueStability * 0.35);
      } else {
        trueStability = Math.min(365, trueStability * (1.2 + 0.8 * opts.growthScale));
      }
    }
  }

  return logs;
}

describe("Offline FSRS Personalized Weight Optimizer", () => {
  it("returns insufficientData and default weights when sampleCount < minSamples", () => {
    const tinyLogs = generateSyntheticLogs({
      cardCount: 10,
      reviewsPerCard: 3, // 20 multi-review samples < 100
      initialStabilityScale: 0.4,
      growthScale: 0.5,
      seed: 42,
    });

    const result = optimizeFsrsWeights(tinyLogs, { minSamples: 100 });

    expect(result.insufficientData).toBe(true);
    expect(result.improved).toBe(false);
    expect(result.sampleCount).toBe(20);
    expect(result.minRequiredSamples).toBe(100);
    expect(result.weights).toEqual(Array.from(DEFAULT_FSRS_WEIGHTS));
    expect(result.optimizedLogLoss).toBeCloseTo(result.baselineLogLoss, 10);
  });

  it("reduces logLoss on fast-forgetting history, stays bounded, and works in ts-fsrs", () => {
    const fastForgetLogs = generateSyntheticLogs({
      cardCount: 55,
      reviewsPerCard: 5, // 220 samples
      initialStabilityScale: 0.25,
      growthScale: 0.3,
      seed: 101,
    });

    const result = optimizeFsrsWeights(fastForgetLogs, { minSamples: 100, iterations: 50 });

    expect(result.insufficientData).toBeUndefined();
    expect(result.sampleCount).toBe(220);
    expect(result.improved).toBe(true);
    expect(result.optimizedLogLoss).toBeLessThan(result.baselineLogLoss);
    expect(result.weights).toHaveLength(DEFAULT_FSRS_WEIGHTS.length);

    // Every weight must be finite and within physiological ts-fsrs bounds
    for (let i = 0; i < result.weights.length; i++) {
      const val = result.weights[i];
      const [lo, hi] = FSRS_WEIGHT_BOUNDS[i];
      expect(Number.isFinite(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(lo - 1e-9);
      expect(val).toBeLessThanOrEqual(hi + 1e-9);
    }

    // Must integrate cleanly with ts-fsrs generatorParameters({ w }) and fsrs().repeat()
    const params = generatorParameters({ w: result.weights });
    const scheduler = fsrs(params);
    const now = new Date("2026-06-01T12:00:00.000Z");
    const outcomes = scheduler.repeat(createEmptyCard(now), now);
    for (const grade of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const) {
      const item = outcomes[grade];
      expect(Number.isFinite(item.card.stability)).toBe(true);
      expect(item.card.stability).toBeGreaterThan(0);
      expect(Number.isFinite(item.card.difficulty)).toBe(true);
      expect(item.card.due.getTime()).toBeGreaterThanOrEqual(now.getTime());
    }
  });

  it("reduces logLoss on slow-forgetting / high-retention history and increases initial stability", () => {
    const slowForgetLogs = generateSyntheticLogs({
      cardCount: 55,
      reviewsPerCard: 5, // 220 samples
      initialStabilityScale: 3.5,
      growthScale: 2.2,
      seed: 202,
    });

    const result = optimizeFsrsWeights(slowForgetLogs, { minSamples: 100, iterations: 50 });

    expect(result.improved).toBe(true);
    expect(result.optimizedLogLoss).toBeLessThan(result.baselineLogLoss);
    // High-retention learner should shift initial Good stability w[2] upward
    expect(result.weights[2]).toBeGreaterThan(DEFAULT_FSRS_WEIGHTS[2]);
  });

  it("is deterministic and guarantees monotonic safety (never worse than baseline)", () => {
    const logs = generateSyntheticLogs({
      cardCount: 40,
      reviewsPerCard: 4, // 120 samples
      initialStabilityScale: 1.0,
      growthScale: 1.0,
      seed: 303,
    });

    const run1 = optimizeFsrsWeights(logs, { minSamples: 100, iterations: 40 });
    const run2 = optimizeFsrsWeights(logs, { minSamples: 100, iterations: 40 });

    expect(run1.weights).toEqual(run2.weights);
    expect(run1.optimizedLogLoss).toBe(run2.optimizedLogLoss);
    expect(run1.optimizedLogLoss).toBeLessThanOrEqual(run1.baselineLogLoss);
    if (!run1.improved) {
      expect(run1.weights).toEqual(Array.from(DEFAULT_FSRS_WEIGHTS));
    }
  });
});
