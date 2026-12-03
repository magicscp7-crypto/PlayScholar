import { listDecks } from "../ipc/db";
import { getAiSettings } from "../ipc/documents";
import {
  enqueueBufferedQuestions,
  listBufferedQuestions,
  listKnowledgeUnits,
  loadDynamicQuizSettings,
  type BufferedQuestionRecord,
  type KnowledgeUnitRecord,
  type ProbeAngle,
} from "../ipc/dynamic";
import type { CardFilter } from "../types";
import {
  chooseNextProbeAngle,
  selectNextKnowledgeUnits,
} from "./masteryEngine";
import {
  generateDynamicQuestionBatch,
  resolveDynamicLlmConfig,
} from "./questionGenerator";

const DAILY_USAGE_KEY = "playscholar_dynamic_daily_usage_v1";
const PREFETCH_LOCK_KEY = "playscholar_dynamic_prefetch_lock_v1";
const LOCK_TTL_MS = 28_000;

let activePrefetchPromise: Promise<PrefetchResult> | null = null;

function todayDateKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getDailyGeneratedCount(): number {
  try {
    const raw = localStorage.getItem(DAILY_USAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; count?: number };
    if (parsed.date !== todayDateKey()) return 0;
    return Math.max(0, Number(parsed.count) || 0);
  } catch {
    return 0;
  }
}

function addDailyGeneratedCount(delta: number): void {
  if (delta <= 0) return;
  try {
    const current = getDailyGeneratedCount();
    localStorage.setItem(
      DAILY_USAGE_KEY,
      JSON.stringify({ date: todayDateKey(), count: current + delta }),
    );
  } catch {
    // Ignore storage errors
  }
}

function tryAcquireCrossWindowLock(): boolean {
  try {
    const now = Date.now();
    const existing = Number(localStorage.getItem(PREFETCH_LOCK_KEY) || 0);
    if (existing > now) return false;
    localStorage.setItem(PREFETCH_LOCK_KEY, String(now + LOCK_TTL_MS));
    return true;
  } catch {
    return true;
  }
}

function releaseCrossWindowLock(): void {
  try {
    localStorage.removeItem(PREFETCH_LOCK_KEY);
  } catch {
    // Ignore
  }
}

export interface PrefetchResult {
  generated: number;
  readyCount: number;
  skippedReason?: string;
  error?: string;
}

/**
 * Ensures the SQLite dynamic question buffer has enough ready questions for the selected decks.
 * Safe to call concurrently from both Main Window and Overlay Window.
 */
export async function ensureDynamicBuffer(params: {
  deckIds?: string[];
  cardFilter?: CardFilter;
  force?: boolean;
}): Promise<PrefetchResult> {
  if (activePrefetchPromise) {
    return activePrefetchPromise;
  }

  const run = async (): Promise<PrefetchResult> => {
    const settings = loadDynamicQuizSettings();
    const ready = await listBufferedQuestions({
      deckIds: params.deckIds,
      cardFilter: params.cardFilter,
    });

    const lowWatermark = Math.max(2, Math.ceil(settings.targetBufferSize * 0.6));
    if (!params.force && ready.length >= lowWatermark) {
      return { generated: 0, readyCount: ready.length };
    }

    if (
      settings.dailyGenerationLimit > 0 &&
      getDailyGeneratedCount() >= settings.dailyGenerationLimit
    ) {
      return {
        generated: 0,
        readyCount: ready.length,
        skippedReason: `已达到今日动态出题上限（${settings.dailyGenerationLimit} 题），可在设置页调高限额。`,
      };
    }

    const aiSettings = await getAiSettings();
    const llmCheck = resolveDynamicLlmConfig(aiSettings, settings);
    if (!llmCheck.ok) {
      return {
        generated: 0,
        readyCount: ready.length,
        error: llmCheck.reason,
      };
    }

    if (!params.force && !tryAcquireCrossWindowLock()) {
      return {
        generated: 0,
        readyCount: ready.length,
        skippedReason: "另一窗口正在预生成缓冲池",
      };
    }

    try {
      const [units, decks] = await Promise.all([
        listKnowledgeUnits(params.deckIds),
        listDecks(),
      ]);

      if (units.length === 0) {
        return {
          generated: 0,
          readyCount: ready.length,
          error: "当前所选牌组暂无可用知识点或卡片。",
        };
      }

      const excludeKeys = new Set(ready.map((q) => `${q.deckId}::${q.kpId}`));
      const deficit = Math.max(1, settings.targetBufferSize - ready.length);
      const countToGenerate = Math.min(settings.batchSize, deficit);

      let chosenUnits = selectNextKnowledgeUnits({
        units,
        decks,
        excludeKeys,
        count: countToGenerate,
      });

      // If all KPs are already in buffer (tiny deck with 1-2 KPs) and user forced prefetch, allow re-selecting
      if (chosenUnits.length === 0 && params.force) {
        chosenUnits = selectNextKnowledgeUnits({
          units,
          decks,
          count: Math.min(countToGenerate, units.length),
        });
      }

      if (chosenUnits.length === 0) {
        return { generated: 0, readyCount: ready.length };
      }

      const targets = chosenUnits.map((unit) => ({
        unit,
        probeAngle: chooseNextProbeAngle(
          unit,
          settings.enabledAngles,
          params.cardFilter ?? "all",
        ),
      }));

      const generatedInputs = await generateDynamicQuestionBatch({
        targets,
        aiSettings,
        dynamicSettings: settings,
      });

      const inserted = await enqueueBufferedQuestions(generatedInputs);
      addDailyGeneratedCount(inserted.length);

      return {
        generated: inserted.length,
        readyCount: ready.length + inserted.length,
      };
    } catch (err) {
      return {
        generated: 0,
        readyCount: ready.length,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      releaseCrossWindowLock();
    }
  };

  activePrefetchPromise = run().finally(() => {
    activePrefetchPromise = null;
  });
  return activePrefetchPromise;
}

/**
 * Immediately generates a fresh question for a specific KnowledgeUnit (e.g. "Re-probe from another angle"
 * or clicking "Targeted Drill" in the Mastery Matrix).
 */
export async function generateImmediateQuestionForUnit(params: {
  unit: KnowledgeUnitRecord;
  avoidAngle?: ProbeAngle;
  cardFilter?: CardFilter;
}): Promise<BufferedQuestionRecord> {
  const settings = loadDynamicQuizSettings();
  if (
    settings.dailyGenerationLimit > 0 &&
    getDailyGeneratedCount() >= settings.dailyGenerationLimit
  ) {
    throw new Error(
      `已达到今日动态出题上限（${settings.dailyGenerationLimit} 题），可在设置页调高限额。`,
    );
  }

  const aiSettings = await getAiSettings();
  const probeAngle = chooseNextProbeAngle(
    params.unit,
    settings.enabledAngles,
    params.cardFilter ?? "all",
    params.avoidAngle,
  );

  const generatedInputs = await generateDynamicQuestionBatch({
    targets: [{ unit: params.unit, probeAngle }],
    aiSettings,
    dynamicSettings: settings,
  });

  if (generatedInputs.length === 0) {
    throw new Error("AI 未能生成符合防重复与格式要求的新题目，请重试。");
  }

  const inserted = await enqueueBufferedQuestions(generatedInputs);
  addDailyGeneratedCount(inserted.length);
  return inserted[0];
}
