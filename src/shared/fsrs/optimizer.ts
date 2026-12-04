import { CLAMP_PARAMETERS, generatorParameters } from "ts-fsrs";

export const DEFAULT_FSRS_WEIGHTS: readonly number[] = Object.freeze(
  Array.from(generatorParameters().w),
);

export const FSRS_WEIGHT_BOUNDS: readonly (readonly [number, number])[] = Object.freeze(
  CLAMP_PARAMETERS(0.5).map(([lo, hi], idx) =>
    idx < 4 ? ([Math.max(0.01, lo), hi] as const) : ([lo, hi] as const),
  ),
);

export const DEFAULT_MIN_OPTIMIZER_SAMPLES = 100;

export interface OptimizerReviewLog {
  cardId: string;
  rating: number;
  reviewedAt: string;
}

export interface ReviewStep {
  rating: 1 | 2 | 3 | 4;
  deltaDays: number;
}

export interface CardReviewSequence {
  cardId: string;
  steps: ReviewStep[];
}

export interface FsrsLossMetrics {
  logLoss: number;
  rmse: number;
  sampleCount: number;
}

export interface FsrsOptimizationOptions {
  minSamples?: number;
  iterations?: number;
  l2Lambda?: number;
}

export interface FsrsOptimizationResult {
  weights: number[];
  reviewCount: number;
  sampleCount: number;
  baselineLogLoss: number;
  optimizedLogLoss: number;
  baselineRmse: number;
  optimizedRmse: number;
  improved: boolean;
  elapsedMs: number;
  insufficientData?: boolean;
  minRequiredSamples: number;
}

const S_MIN = 0.001;
const S_MAX = 36500;
const MS_PER_DAY = 86_400_000;
const CALIBRATION_BINS = 10;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clampFsrsWeights(weights: readonly number[]): number[] {
  const len = DEFAULT_FSRS_WEIGHTS.length;
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    const raw = i < weights.length && Number.isFinite(weights[i]) ? weights[i] : DEFAULT_FSRS_WEIGHTS[i];
    const [lo, hi] = FSRS_WEIGHT_BOUNDS[i] ?? [0.001, 100];
    out[i] = clamp(raw, lo, hi);
  }
  return out;
}

export function buildReviewSequences(logs: readonly OptimizerReviewLog[]): {
  sequences: CardReviewSequence[];
  reviewCount: number;
  sampleCount: number;
} {
  const grouped = new Map<string, { rating: 1 | 2 | 3 | 4; ts: number }[]>();
  let reviewCount = 0;

  for (const log of logs) {
    if (!log || typeof log.cardId !== "string" || !log.cardId) continue;
    const rating = Math.round(log.rating);
    if (rating < 1 || rating > 4) continue;
    const ts = Date.parse(log.reviewedAt);
    if (!Number.isFinite(ts)) continue;

    reviewCount++;
    let bucket = grouped.get(log.cardId);
    if (!bucket) {
      bucket = [];
      grouped.set(log.cardId, bucket);
    }
    bucket.push({ rating: rating as 1 | 2 | 3 | 4, ts });
  }

  const sequences: CardReviewSequence[] = [];
  let sampleCount = 0;

  for (const [cardId, items] of grouped) {
    items.sort((a, b) => a.ts - b.ts);
    const steps: ReviewStep[] = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const deltaDays = i === 0 ? 0 : Math.max(0, (items[i].ts - items[i - 1].ts) / MS_PER_DAY);
      steps[i] = { rating: items[i].rating, deltaDays };
      if (i > 0 && deltaDays > 0) {
        sampleCount++;
      }
    }
    sequences.push({ cardId, steps });
  }

  return { sequences, reviewCount, sampleCount };
}

/**
 * Evaluates FSRS-5/6 binary cross-entropy (Log-Loss) and binned calibration RMSE
 * across per-card chronological review sequences.
 */
export function evaluateFsrsLoss(
  sequences: readonly CardReviewSequence[],
  w: readonly number[],
): FsrsLossMetrics {
  const decay = w.length >= 21 ? w[20] : 0.5;
  const factor = Math.exp(Math.log(0.9) / -decay) - 1;
  const w19 = w.length >= 20 ? w[19] : 0;
  const d0Easy = w[4] - Math.exp(3 * w[5]) + 1;

  let totalLogLoss = 0;
  let sampleCount = 0;

  const binCounts = new Float64Array(CALIBRATION_BINS);
  const binPredSum = new Float64Array(CALIBRATION_BINS);
  const binActualSum = new Float64Array(CALIBRATION_BINS);

  for (let sIdx = 0; sIdx < sequences.length; sIdx++) {
    const steps = sequences[sIdx].steps;
    if (steps.length === 0) continue;

    const firstRating = steps[0].rating;
    let stability = Math.max(w[firstRating - 1], 0.1);
    let difficulty = clamp(w[4] - Math.exp((firstRating - 1) * w[5]) + 1, 1, 10);

    for (let i = 1; i < steps.length; i++) {
      const { rating, deltaDays } = steps[i];
      const r =
        deltaDays > 0 ? Math.pow(1 + (factor * deltaDays) / Math.max(stability, S_MIN), -decay) : 1;

      if (deltaDays > 0) {
        const y = rating === 1 ? 0 : 1;
        const p = clamp(r, 1e-7, 1 - 1e-7);
        totalLogLoss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
        sampleCount++;

        const bin = Math.min(CALIBRATION_BINS - 1, Math.floor(p * CALIBRATION_BINS));
        binCounts[bin] += 1;
        binPredSum[bin] += p;
        binActualSum[bin] += y;
      }

      // Difficulty update (FSRS-5/6 linear damping + mean reversion toward D0(Easy))
      const deltaD = -w[6] * (rating - 3);
      const nextD = difficulty + (deltaD * (10 - difficulty)) / 9;
      difficulty = clamp(w[7] * d0Easy + (1 - w[7]) * nextD, 1, 10);

      // Stability update
      if (deltaDays < 1) {
        const sinc = Math.pow(Math.max(stability, S_MIN), -w19) * Math.exp(w[17] * (rating - 3 + w[18]));
        const maskedSinc = rating >= 2 ? Math.max(sinc, 1) : sinc;
        stability = clamp(stability * maskedSinc, S_MIN, S_MAX);
      } else if (rating === 1) {
        const nextS =
          w[11] *
          Math.pow(difficulty, -w[12]) *
          (Math.pow(stability + 1, w[13]) - 1) *
          Math.exp((1 - r) * w[14]);
        stability = clamp(nextS, S_MIN, S_MAX);
      } else {
        const hardPenalty = rating === 2 ? w[15] : 1;
        const easyBonus = rating === 4 ? w[16] : 1;
        const nextS =
          stability *
          (1 +
            Math.exp(w[8]) *
              (11 - difficulty) *
              Math.pow(Math.max(stability, S_MIN), -w[9]) *
              (Math.exp((1 - r) * w[10]) - 1) *
              hardPenalty *
              easyBonus);
        stability = clamp(nextS, S_MIN, S_MAX);
      }
    }
  }

  if (sampleCount === 0) {
    return { logLoss: 0, rmse: 0, sampleCount: 0 };
  }

  let weightedSqErr = 0;
  for (let b = 0; b < CALIBRATION_BINS; b++) {
    const count = binCounts[b];
    if (count <= 0) continue;
    const meanPred = binPredSum[b] / count;
    const meanActual = binActualSum[b] / count;
    const diff = meanPred - meanActual;
    weightedSqErr += count * diff * diff;
  }

  return {
    logLoss: totalLogLoss / sampleCount,
    rmse: Math.sqrt(weightedSqErr / sampleCount),
    sampleCount,
  };
}

function l2Regularization(w: readonly number[], lambda: number): number {
  if (lambda <= 0) return 0;
  let sum = 0;
  const len = DEFAULT_FSRS_WEIGHTS.length;
  for (let i = 0; i < len; i++) {
    const scale = Math.max(0.25, Math.abs(DEFAULT_FSRS_WEIGHTS[i]));
    const diff = (w[i] - DEFAULT_FSRS_WEIGHTS[i]) / scale;
    sum += diff * diff;
  }
  return (lambda * sum) / len;
}

/**
 * Pure offline FSRS-5/6 personalized weight optimizer.
 * Uses bounded L2-regularized Adam with central finite-difference gradients
 * and enforces monotonic safety (never returns weights worse than defaults).
 */
export function optimizeFsrsWeights(
  logs: readonly OptimizerReviewLog[],
  options: FsrsOptimizationOptions = {},
): FsrsOptimizationResult {
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const minRequiredSamples = Math.max(1, Math.round(options.minSamples ?? DEFAULT_MIN_OPTIMIZER_SAMPLES));
  const iterations = Math.max(5, Math.round(options.iterations ?? 60));
  const l2Lambda = Math.max(0, options.l2Lambda ?? 0.002);

  const { sequences, reviewCount, sampleCount } = buildReviewSequences(logs);
  const baseline = evaluateFsrsLoss(sequences, DEFAULT_FSRS_WEIGHTS);

  const finishElapsed = () =>
    Math.max(0, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt));

  if (sampleCount < minRequiredSamples) {
    return {
      weights: [...DEFAULT_FSRS_WEIGHTS],
      reviewCount,
      sampleCount,
      baselineLogLoss: baseline.logLoss,
      optimizedLogLoss: baseline.logLoss,
      baselineRmse: baseline.rmse,
      optimizedRmse: baseline.rmse,
      improved: false,
      elapsedMs: finishElapsed(),
      insufficientData: true,
      minRequiredSamples,
    };
  }

  const dim = DEFAULT_FSRS_WEIGHTS.length;
  const w = [...DEFAULT_FSRS_WEIGHTS];
  const m = new Float64Array(dim);
  const v = new Float64Array(dim);
  const grad = new Float64Array(dim);

  const objective = (candidate: readonly number[]): number => {
    const loss = evaluateFsrsLoss(candidateSequences, candidate).logLoss;
    if (!Number.isFinite(loss)) return Number.POSITIVE_INFINITY;
    return loss + l2Regularization(candidate, l2Lambda);
  };
  const candidateSequences = sequences;

  let bestW = [...w];
  let bestObj = objective(w);
  let bestRawLoss = baseline.logLoss;

  const beta1 = 0.9;
  const beta2 = 0.999;
  const adamEps = 1e-8;
  const baseLr = 0.06;
  let stagnantIters = 0;

  for (let iter = 1; iter <= iterations; iter++) {
    // Central finite-difference gradient per coordinate
    for (let i = 0; i < dim; i++) {
      const [lo, hi] = FSRS_WEIGHT_BOUNDS[i];
      const orig = w[i];
      const h = Math.max(1e-4, Math.min(1e-2, (hi - lo) * 1e-3));
      const plus = Math.min(hi, orig + h);
      const minus = Math.max(lo, orig - h);
      const span = plus - minus;
      if (span <= 1e-9) {
        grad[i] = 0;
        continue;
      }

      w[i] = plus;
      const fPlus = objective(w);
      w[i] = minus;
      const fMinus = objective(w);
      w[i] = orig;

      const g = (fPlus - fMinus) / span;
      grad[i] = Number.isFinite(g) ? clamp(g, -20, 20) : 0;
    }

    // Cosine learning rate decay
    const lr = baseLr * (0.15 + 0.85 * 0.5 * (1 + Math.cos((Math.PI * (iter - 1)) / iterations)));
    const bc1 = 1 - Math.pow(beta1, iter);
    const bc2 = 1 - Math.pow(beta2, iter);

    for (let i = 0; i < dim; i++) {
      const g = grad[i];
      m[i] = beta1 * m[i] + (1 - beta1) * g;
      v[i] = beta2 * v[i] + (1 - beta2) * g * g;
      const mHat = m[i] / bc1;
      const vHat = v[i] / bc2;
      const stepScale = Math.max(0.2, Math.abs(DEFAULT_FSRS_WEIGHTS[i]));
      const delta = (lr * stepScale * mHat) / (Math.sqrt(vHat) + adamEps);
      const [lo, hi] = FSRS_WEIGHT_BOUNDS[i];
      w[i] = clamp(w[i] - delta, lo, hi);
    }

    const currMetrics = evaluateFsrsLoss(sequences, w);
    const currObj = Number.isFinite(currMetrics.logLoss)
      ? currMetrics.logLoss + l2Regularization(w, l2Lambda)
      : Number.POSITIVE_INFINITY;

    if (currObj < bestObj - 1e-7 && currMetrics.logLoss < bestRawLoss) {
      bestObj = currObj;
      bestRawLoss = currMetrics.logLoss;
      bestW = [...w];
      stagnantIters = 0;
    } else {
      stagnantIters++;
      if (stagnantIters >= 12) {
        break;
      }
    }
  }

  // Round to 4 decimals and clamp within ts-fsrs physiological bounds
  const roundedWeights = clampFsrsWeights(bestW.map((val) => Math.round(val * 10000) / 10000));
  const optimized = evaluateFsrsLoss(sequences, roundedWeights);

  const allFinite =
    roundedWeights.length === dim &&
    roundedWeights.every((n) => typeof n === "number" && Number.isFinite(n));

  // Monotonic safety guarantee: never return weights worse than baseline defaults
  if (!allFinite || !Number.isFinite(optimized.logLoss) || optimized.logLoss >= baseline.logLoss - 1e-7) {
    return {
      weights: [...DEFAULT_FSRS_WEIGHTS],
      reviewCount,
      sampleCount,
      baselineLogLoss: baseline.logLoss,
      optimizedLogLoss: baseline.logLoss,
      baselineRmse: baseline.rmse,
      optimizedRmse: baseline.rmse,
      improved: false,
      elapsedMs: finishElapsed(),
      minRequiredSamples,
    };
  }

  return {
    weights: roundedWeights,
    reviewCount,
    sampleCount,
    baselineLogLoss: baseline.logLoss,
    optimizedLogLoss: optimized.logLoss,
    baselineRmse: baseline.rmse,
    optimizedRmse: optimized.rmse,
    improved: true,
    elapsedMs: finishElapsed(),
    minRequiredSamples,
  };
}
