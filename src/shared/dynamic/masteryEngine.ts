import type { Card as FsrsCard, State as FsrsState } from "ts-fsrs";
import {
  Rating,
  scheduleCardReview,
  type Grade,
} from "../fsrs/scheduler";
import { computeExamDaysRemaining, type CardFilter, type DeckRecord } from "../types";
import { resolveConfidenceGrade, type AnswerConfidence } from "../utils/mcq";
import {
  ALL_PROBE_ANGLES,
  type DimensionStat,
  type KnowledgeUnitRecord,
  type MasteryLevel,
  type ProbeAngle,
  type RecentScenarioEntry,
} from "../ipc/dynamic";

export function emptyDimensionStat(): DimensionStat {
  return {
    attempts: 0,
    passes: 0,
    streak: 0,
    lastResult: null,
    lastAt: null,
  };
}

export function parseDimensionStats(raw: string): Record<ProbeAngle, DimensionStat> {
  const base: Record<ProbeAngle, DimensionStat> = {
    scenario_mcq: emptyDimensionStat(),
    contrast_trap: emptyDimensionStat(),
    variant_cloze: emptyDimensionStat(),
  };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<ProbeAngle, Partial<DimensionStat>>>;
    for (const angle of ALL_PROBE_ANGLES) {
      const item = parsed?.[angle];
      if (item && typeof item === "object") {
        base[angle] = {
          attempts: Number(item.attempts) || 0,
          passes: Number(item.passes) || 0,
          streak: Number(item.streak) || 0,
          lastResult:
            item.lastResult === "pass" ||
            item.lastResult === "guess" ||
            item.lastResult === "fail"
              ? item.lastResult
              : null,
          lastAt: typeof item.lastAt === "string" ? item.lastAt : null,
        };
      }
    }
  } catch {
    // Use defaults
  }
  return base;
}

export function parseRecentScenarios(raw: string): RecentScenarioEntry[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is RecentScenarioEntry => Boolean(x && typeof x === "object"))
      .slice(-8);
  } catch {
    return [];
  }
}

export function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
  } catch {
    return [];
  }
}

export function knowledgeUnitToFsrs(unit: KnowledgeUnitRecord): FsrsCard {
  return {
    due: new Date(unit.dueAt),
    stability: unit.stability,
    difficulty: unit.difficulty,
    elapsed_days: unit.elapsedDays,
    scheduled_days: unit.scheduledDays,
    learning_steps: unit.learningSteps ?? 0,
    reps: unit.reps,
    lapses: unit.lapses,
    state: unit.fsrsState as FsrsState,
    last_review: unit.lastReview ? new Date(unit.lastReview) : undefined,
  };
}

export interface EvaluateDynamicAttemptParams {
  unit: KnowledgeUnitRecord;
  deck?: DeckRecord;
  probeAngle: ProbeAngle;
  scenarioTag: string;
  stemSummary: string;
  isCorrect: boolean;
  confidence: AnswerConfidence;
  gradeOverride?: Grade;
  diagnosedGap?: string;
  elapsedMs: number;
  enabledAngles?: ProbeAngle[];
  now?: Date;
}

export interface MasteryEvaluationResult {
  rating: Grade;
  highConfidenceMiss: boolean;
  fsrsState: number;
  dueAt: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReview: string;
  masteryLevel: MasteryLevel;
  masteryScore: number;
  dimensionStats: Record<ProbeAngle, DimensionStat>;
  recentScenarios: RecentScenarioEntry[];
  weakAngles: ProbeAngle[];
  misconceptions: string[];
  intervalCappedByGate: boolean;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function evaluateDynamicAttempt(
  params: EvaluateDynamicAttemptParams,
): MasteryEvaluationResult {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const enabledAngles =
    params.enabledAngles && params.enabledAngles.length > 0
      ? params.enabledAngles
      : ALL_PROBE_ANGLES;

  const confidenceOutcome = resolveConfidenceGrade({
    isCorrect: params.isCorrect,
    confidence: params.confidence,
    elapsedMs: params.elapsedMs,
  });
  const rating: Grade = params.gradeOverride ?? confidenceOutcome.grade;

  const dimensionStats = parseDimensionStats(params.unit.dimensionStatsJson);
  const prevDim = dimensionStats[params.probeAngle];
  const weakAngles = parseStringArray(params.unit.weakAnglesJson).filter((a): a is ProbeAngle =>
    ALL_PROBE_ANGLES.includes(a as ProbeAngle),
  );
  const misconceptions = parseStringArray(params.unit.misconceptionsJson);
  const recentScenarios = parseRecentScenarios(params.unit.recentScenariosJson);

  const isCleanPass = params.isCorrect && params.confidence !== "guess" && rating !== Rating.Again;
  const isLuckyGuess = params.isCorrect && params.confidence === "guess";

  if (isCleanPass) {
    dimensionStats[params.probeAngle] = {
      attempts: prevDim.attempts + 1,
      passes: prevDim.passes + 1,
      streak: prevDim.streak + 1,
      lastResult: "pass",
      lastAt: nowIso,
    };
    const idx = weakAngles.indexOf(params.probeAngle);
    if (idx >= 0) weakAngles.splice(idx, 1);
  } else if (isLuckyGuess) {
    dimensionStats[params.probeAngle] = {
      attempts: prevDim.attempts + 1,
      passes: prevDim.passes,
      streak: 0,
      lastResult: "guess",
      lastAt: nowIso,
    };
    if (!weakAngles.includes(params.probeAngle)) {
      weakAngles.push(params.probeAngle);
    }
  } else {
    dimensionStats[params.probeAngle] = {
      attempts: prevDim.attempts + 1,
      passes: prevDim.passes,
      streak: 0,
      lastResult: "fail",
      lastAt: nowIso,
    };
    if (!weakAngles.includes(params.probeAngle)) {
      weakAngles.push(params.probeAngle);
    }
    const gap = params.diagnosedGap?.trim();
    if (gap) {
      const deduped = misconceptions.filter((m) => m !== gap);
      deduped.push(gap);
      misconceptions.splice(0, misconceptions.length, ...deduped.slice(-3));
    }
  }

  recentScenarios.push({
    scenarioTag: params.scenarioTag.trim() || "General",
    stemSummary: params.stemSummary.trim().slice(0, 120),
    probeAngle: params.probeAngle,
    correct: isCleanPass,
    at: nowIso,
  });
  const trimmedScenarios = recentScenarios.slice(-8);

  const scheduled = scheduleCardReview(knowledgeUnitToFsrs(params.unit), rating, now, {
    crunchMode: params.deck?.crunchMode,
    examDaysRemaining: computeExamDaysRemaining(params.deck?.examDate ?? null),
  });
  const fsrsCard = scheduled.card;

  // Determine multi-dimensional mastery level
  const passedAngles = ALL_PROBE_ANGLES.filter(
    (a) => dimensionStats[a].passes >= 1 && dimensionStats[a].streak >= 1,
  );
  const hasAppliedPass =
    passedAngles.includes("scenario_mcq") || passedAngles.includes("contrast_trap");
  const distinctPassedScenarios = new Set(
    trimmedScenarios
      .filter((s) => s.correct)
      .map((s) => s.scenarioTag.toLowerCase()),
  ).size;

  const targetAnglesForMastery = Math.min(3, Math.max(2, enabledAngles.length));
  let masteryLevel: MasteryLevel;
  if (!isCleanPass || weakAngles.length > 0) {
    masteryLevel = "fragile";
  } else if (
    passedAngles.length >= targetAnglesForMastery &&
    hasAppliedPass &&
    fsrsCard.stability >= 4 &&
    distinctPassedScenarios >= 2
  ) {
    masteryLevel = "mastered";
  } else if (passedAngles.length >= 2 && hasAppliedPass) {
    masteryLevel = "verified";
  } else if (passedAngles.length >= 1) {
    masteryLevel = "developing";
  } else {
    masteryLevel = "fragile";
  }

  // Frequency Gating: prevent premature long intervals before multi-angle mastery
  let finalDue = fsrsCard.due;
  let finalScheduledDays = fsrsCard.scheduled_days;
  let intervalCappedByGate = false;

  const capDueMs = (maxDeltaMs: number, maxDays: number) => {
    const capTs = now.getTime() + maxDeltaMs;
    if (finalDue.getTime() > capTs) {
      finalDue = new Date(capTs);
      finalScheduledDays = Math.min(finalScheduledDays, maxDays);
      intervalCappedByGate = true;
    }
  };

  if (masteryLevel === "fragile") {
    capDueMs(6 * HOUR_MS, 0);
  } else if (masteryLevel === "developing") {
    capDueMs(1 * DAY_MS, 1);
  } else if (masteryLevel === "verified") {
    capDueMs(5 * DAY_MS, 5);
  }
  // When masteryLevel === "mastered", no cap — full FSRS exponential interval stretching!

  // Composite mastery score (0..100)
  const dimCoverage = Math.min(1, passedAngles.length / targetAnglesForMastery);
  const stabNorm = Math.min(1, Math.log1p(Math.max(0, fsrsCard.stability)) / Math.log1p(21));
  const lapseRatio = fsrsCard.reps > 0 ? fsrsCard.lapses / fsrsCard.reps : 0;
  const reliability = Math.max(0, 1 - lapseRatio * 0.8 - weakAngles.length * 0.2);
  const masteryScore = Math.round(
    Math.min(100, Math.max(0, dimCoverage * 45 + stabNorm * 35 + reliability * 20)),
  );

  return {
    rating,
    highConfidenceMiss: confidenceOutcome.highConfidenceMiss,
    fsrsState: fsrsCard.state,
    dueAt: finalDue.toISOString(),
    stability: fsrsCard.stability,
    difficulty: fsrsCard.difficulty,
    elapsedDays: fsrsCard.elapsed_days,
    scheduledDays: finalScheduledDays,
    learningSteps: fsrsCard.learning_steps,
    reps: fsrsCard.reps,
    lapses: fsrsCard.lapses,
    lastReview: nowIso,
    masteryLevel,
    masteryScore,
    dimensionStats,
    recentScenarios: trimmedScenarios,
    weakAngles,
    misconceptions,
    intervalCappedByGate,
  };
}

export function getAllowedProbeAngles(
  enabledAngles: ProbeAngle[],
  cardFilter: CardFilter = "all",
): ProbeAngle[] {
  const base = enabledAngles.length > 0 ? enabledAngles : ALL_PROBE_ANGLES;
  if (cardFilter === "mcq") {
    const filtered = base.filter((a) => a === "scenario_mcq" || a === "contrast_trap");
    return filtered.length > 0 ? filtered : ["scenario_mcq", "contrast_trap"];
  }
  if (cardFilter === "cloze") {
    return ["variant_cloze"];
  }
  return base;
}

export function chooseNextProbeAngle(
  unit: KnowledgeUnitRecord,
  enabledAngles: ProbeAngle[],
  cardFilter: CardFilter = "all",
  avoidAngle?: ProbeAngle,
): ProbeAngle {
  const allowed = getAllowedProbeAngles(enabledAngles, cardFilter);
  if (allowed.length === 1) return allowed[0];

  const pool =
    avoidAngle && allowed.length > 1
      ? allowed.filter((a) => a !== avoidAngle)
      : allowed;

  const weakAngles = parseStringArray(unit.weakAnglesJson).filter((a): a is ProbeAngle =>
    pool.includes(a as ProbeAngle),
  );
  if (weakAngles.length > 0) {
    return weakAngles[0];
  }

  const stats = parseDimensionStats(unit.dimensionStatsJson);
  // Natural progression: start with scenario_mcq or variant_cloze, then contrast_trap
  const progressionOrder: ProbeAngle[] = [
    "scenario_mcq",
    "contrast_trap",
    "variant_cloze",
  ];
  const untested = progressionOrder.filter(
    (a) => pool.includes(a) && (stats[a].passes === 0 || stats[a].streak === 0),
  );
  if (untested.length > 0) {
    return untested[0];
  }

  // All allowed angles passed -> rotate least recently tested
  return [...pool].sort((a, b) => {
    const ta = stats[a].lastAt ? new Date(stats[a].lastAt).getTime() : 0;
    const tb = stats[b].lastAt ? new Date(stats[b].lastAt).getTime() : 0;
    return ta - tb;
  })[0];
}

export function computeKnowledgeUnitPriority(
  unit: KnowledgeUnitRecord,
  deck: DeckRecord | undefined,
  nowMs: number = Date.now(),
): number {
  const dueMs = new Date(unit.dueAt).getTime();
  const isDue = Number.isNaN(dueMs) || dueMs <= nowMs;
  const overdueDays = Number.isNaN(dueMs) ? 0 : Math.max(0, (nowMs - dueMs) / DAY_MS);
  const scheduled = Math.max(1, unit.scheduledDays || 1);

  // F: FSRS urgency
  const F =
    unit.reps === 0
      ? 0.58
      : isDue
        ? Math.min(1, 0.45 + (overdueDays / scheduled) * 0.55)
        : Math.max(0.05, 0.25 - ((dueMs - nowMs) / (scheduled * DAY_MS)) * 0.2);

  // E: Exam proximity
  const examDays = computeExamDaysRemaining(deck?.examDate ?? null);
  let E = 0.2;
  if (examDays !== null) {
    const base =
      examDays <= 3
        ? 1.0
        : examDays <= 7
          ? 0.85
          : examDays <= 14
            ? 0.65
            : examDays <= 30
              ? 0.45
              : 0.25;
    E = deck?.crunchMode ? Math.min(1, base + 0.15) : base;
  }

  // M: Mastery gap weight (fragile > developing > unseen > verified > mastered)
  const masteryGapMap: Record<MasteryLevel, number> = {
    fragile: 1.0,
    developing: 0.72,
    unseen: 0.62,
    verified: 0.35,
    mastered: 0.12,
  };
  const M = masteryGapMap[unit.masteryLevel] ?? 0.6;

  // C: Concept importance / priority tier
  const tierBoost =
    unit.priorityTier === "S"
      ? 1.0
      : unit.priorityTier === "A"
        ? 0.78
        : unit.importance >= 3
          ? 0.95
          : unit.importance === 2
            ? 0.65
            : 0.3;

  const isCrunch = Boolean(deck?.crunchMode);
  const w1 = isCrunch ? 0.25 : 0.35;
  const w2 = isCrunch ? 0.25 : 0.15;
  const w3 = isCrunch ? 0.30 : 0.32;
  const w4 = isCrunch ? 0.20 : 0.18;

  return w1 * F + w2 * E + w3 * M + w4 * tierBoost;
}

/**
 * Selects the next N KnowledgeUnits to pre-generate questions for,
 * prioritizing due & fragile KPs while interleaving across pages/sources.
 */
export function selectNextKnowledgeUnits(params: {
  units: KnowledgeUnitRecord[];
  decks: DeckRecord[];
  excludeKeys?: Set<string>;
  count: number;
  nowMs?: number;
}): KnowledgeUnitRecord[] {
  const nowMs = params.nowMs ?? Date.now();
  const deckMap = new Map(params.decks.map((d) => [d.id, d]));
  const exclude = params.excludeKeys ?? new Set<string>();

  const candidates = params.units
    .filter((u) => !u.suspended && !exclude.has(`${u.deckId}::${u.kpId}`))
    .map((unit) => {
      const dueMs = new Date(unit.dueAt).getTime();
      const isDue = Number.isNaN(dueMs) || dueMs <= nowMs;
      return {
        unit,
        isDue,
        score: computeKnowledgeUnitPriority(unit, deckMap.get(unit.deckId), nowMs),
        used: false,
      };
    });

  // Prefer due units first; if fewer than `count` are due, allow non-due units so practice never stalls
  candidates.sort((a, b) => {
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    return b.score - a.score;
  });

  const selected: KnowledgeUnitRecord[] = [];
  const limit = Math.min(params.count, candidates.length);

  while (selected.length < limit) {
    const prev = selected.length > 0 ? selected[selected.length - 1] : undefined;
    let bestIdx = -1;
    let bestEffective = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      if (item.used) continue;

      let penalty = 0;
      if (prev && item.unit.sourceTitle && item.unit.sourceTitle === prev.sourceTitle) {
        penalty = item.unit.pageNumber === prev.pageNumber ? 0.32 : 0.08;
      }
      const dueBonus = item.isDue ? 0.5 : 0;
      const effective = item.score + dueBonus - penalty;
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    candidates[bestIdx].used = true;
    selected.push(candidates[bestIdx].unit);
  }

  return selected;
}

import i18n from "../i18n";

const PROBE_ANGLE_KEY_MAP: Record<ProbeAngle, string> = {
  scenario_mcq: "dynamicQuizPage.probeAngles.scenario_mcq",
  contrast_trap: "dynamicQuizPage.probeAngles.contrast_trap",
  variant_cloze: "dynamicQuizPage.probeAngles.variant_cloze",
};

export function getProbeAngleLabel(angle: ProbeAngle, isZh?: boolean): string {
  if (typeof isZh === "boolean") {
    return i18n.t(PROBE_ANGLE_KEY_MAP[angle], { lng: isZh ? "zh-CN" : "en-US" });
  }
  return i18n.t(PROBE_ANGLE_KEY_MAP[angle]);
}

export function getMasteryLevelMeta(
  level: MasteryLevel,
  isZh?: boolean,
): { label: string; colorClass: string; badgeStyle: string } {
  const lngOpt = typeof isZh === "boolean" ? { lng: isZh ? "zh-CN" : "en-US" } : undefined;
  switch (level) {
    case "mastered":
      return {
        label: i18n.t("dynamicQuizPage.masteryLevels.mastered", lngOpt),
        colorClass: "text-[var(--ps-positive)]",
        badgeStyle: "border-[var(--ps-positive)]/35 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]",
      };
    case "verified":
      return {
        label: i18n.t("dynamicQuizPage.masteryLevels.verified", lngOpt),
        colorClass: "text-[var(--ps-info)]",
        badgeStyle: "border-[var(--ps-info)]/35 bg-[var(--ps-info-soft)] text-[var(--ps-info)]",
      };
    case "developing":
      return {
        label: i18n.t("dynamicQuizPage.masteryLevels.developing", lngOpt),
        colorClass: "text-[var(--ps-accent)]",
        badgeStyle: "border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]",
      };
    case "fragile":
      return {
        label: i18n.t("dynamicQuizPage.masteryLevels.fragile", lngOpt),
        colorClass: "text-[var(--ps-warning)]",
        badgeStyle: "border-[var(--ps-warning)]/35 bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]",
      };
    default:
      return {
        label: i18n.t("dynamicQuizPage.masteryLevels.unseen", lngOpt),
        colorClass: "text-[var(--ps-text-muted)]",
        badgeStyle: "border-[var(--ps-hairline)] bg-[var(--ps-raised)] text-[var(--ps-text-muted)]",
      };
  }
}
