import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";
import type { CardFilter, CardType } from "../types";
import type { ReasoningEffort } from "./documents";

export type ProbeAngle = "scenario_mcq" | "contrast_trap" | "variant_cloze";
export type MasteryLevel = "unseen" | "fragile" | "developing" | "verified" | "mastered";

export const ALL_PROBE_ANGLES: ProbeAngle[] = [
  "scenario_mcq",
  "contrast_trap",
  "variant_cloze",
];

export interface DimensionStat {
  attempts: number;
  passes: number;
  streak: number;
  lastResult: "pass" | "guess" | "fail" | null;
  lastAt: string | null;
}

export interface RecentScenarioEntry {
  scenarioTag: string;
  stemSummary: string;
  probeAngle: ProbeAngle;
  correct: boolean;
  at: string;
}

export interface KnowledgeUnitRecord {
  kpId: string;
  deckId: string;
  source: "kp" | "card_group" | string;
  documentId: string | null;
  pageNumber: number;
  sourceTitle: string;
  category: string;
  title: string;
  summary: string;
  sourceExcerpt: string;
  importance: number;
  priorityTier: string;
  priorityReason: string;
  fsrsState: number;
  dueAt: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
  masteryLevel: MasteryLevel;
  masteryScore: number;
  dimensionStatsJson: string;
  recentScenariosJson: string;
  weakAnglesJson: string;
  misconceptionsJson: string;
  suspended: boolean;
}

export interface BufferedQuestionRecord {
  id: string;
  deckId: string;
  kpId: string;
  documentId: string | null;
  pageNumber: number;
  sourceTitle: string;
  probeAngle: ProbeAngle;
  cardType: CardType;
  scenarioTag: string;
  stemFingerprint: string;
  question: string;
  clozeAnswer: string | null;
  options: string[] | null;
  correctOptionIndex: number | null;
  explanation: string;
  trapAnalysis: string;
  speechQuestion: string;
  speechAnswer: string;
  status: "ready" | "consumed" | "discarded" | string;
  createdAt: string;
}

export interface EnqueueBufferedQuestionInput {
  deckId: string;
  kpId: string;
  documentId?: string | null;
  pageNumber?: number;
  sourceTitle?: string;
  probeAngle: ProbeAngle;
  cardType: CardType;
  scenarioTag: string;
  stemFingerprint: string;
  question: string;
  clozeAnswer?: string | null;
  options?: string[] | null;
  correctOptionIndex?: number | null;
  explanation: string;
  trapAnalysis?: string;
  speechQuestion?: string;
  speechAnswer?: string;
}

export interface SubmitDynamicAttemptInput {
  bufferId?: string | null;
  deckId: string;
  kpId: string;
  probeAngle: ProbeAngle;
  scenarioTag: string;
  cardType: CardType;
  question: string;
  options?: string[] | null;
  correctOptionIndex?: number | null;
  clozeAnswer?: string | null;
  explanation: string;
  userChoice?: number | null;
  isCorrect: boolean;
  confidence: "confident" | "unsure" | "guess";
  rating: number;
  diagnosedGap?: string;
  elapsedMs: number;
  surface: "overlay" | "main";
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
  dimensionStatsJson: string;
  recentScenariosJson: string;
  weakAnglesJson: string;
  misconceptionsJson: string;
}

export interface DynamicAttemptRecord {
  id: string;
  deckId: string;
  kpId: string;
  probeAngle: ProbeAngle;
  scenarioTag: string;
  cardType: CardType;
  question: string;
  options: string[] | null;
  correctOptionIndex: number | null;
  clozeAnswer: string | null;
  explanation: string;
  userChoice: number | null;
  isCorrect: boolean;
  confidence: "confident" | "unsure" | "guess" | string;
  rating: number;
  diagnosedGap: string;
  elapsedMs: number;
  surface: "overlay" | "main" | string;
  answeredAt: string;
}

export interface DynamicStatsSummary {
  totalUnits: number;
  masteredUnits: number;
  verifiedUnits: number;
  developingUnits: number;
  fragileUnits: number;
  unseenUnits: number;
  readyBufferCount: number;
  attemptsToday: number;
}

export type DynamicModelSource = "main" | "profile" | "custom";
export type DynamicReasoningEffort = "inherit" | ReasoningEffort;

export interface DynamicQuizSettings {
  targetBufferSize: number;
  batchSize: number;
  mixedStaticPerDynamic: number;
  enabledAngles: ProbeAngle[];
  dailyGenerationLimit: number;
  modelSource: DynamicModelSource;
  selectedProfileId: string;
  useCustomModel: boolean;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  reasoningEffort: DynamicReasoningEffort;
}

const DYNAMIC_SETTINGS_KEY = "playscholar_dynamic_quiz_settings_v1";
export const DYNAMIC_SETTINGS_CHANGED_EVENT = "playscholar://dynamic-settings-changed";

export const DEFAULT_DYNAMIC_SETTINGS: DynamicQuizSettings = {
  targetBufferSize: 5,
  batchSize: 3,
  mixedStaticPerDynamic: 2,
  enabledAngles: ["scenario_mcq", "contrast_trap", "variant_cloze"],
  dailyGenerationLimit: 100,
  modelSource: "main",
  selectedProfileId: "",
  useCustomModel: false,
  customBaseUrl: "",
  customApiKey: "",
  customModel: "",
  reasoningEffort: "inherit",
};

const VALID_DYNAMIC_EFFORTS: DynamicReasoningEffort[] = [
  "inherit",
  "default",
  "none",
  "low",
  "medium",
  "high",
];

export function loadDynamicQuizSettings(): DynamicQuizSettings {
  try {
    const raw = localStorage.getItem(DYNAMIC_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_DYNAMIC_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<DynamicQuizSettings> & {
      customReasoningEffort?: string;
    };
    const validAngles = Array.isArray(parsed.enabledAngles)
      ? parsed.enabledAngles.filter((a): a is ProbeAngle =>
          ALL_PROBE_ANGLES.includes(a as ProbeAngle),
        )
      : DEFAULT_DYNAMIC_SETTINGS.enabledAngles;
    const legacyCustom = Boolean(parsed.useCustomModel);
    const modelSource: DynamicModelSource =
      parsed.modelSource === "main" ||
      parsed.modelSource === "profile" ||
      parsed.modelSource === "custom"
        ? parsed.modelSource
        : legacyCustom
          ? "custom"
          : "main";
    const rawEffort = parsed.reasoningEffort ?? parsed.customReasoningEffort;
    const reasoningEffort: DynamicReasoningEffort = VALID_DYNAMIC_EFFORTS.includes(
      rawEffort as DynamicReasoningEffort,
    )
      ? (rawEffort as DynamicReasoningEffort)
      : "inherit";
    return {
      targetBufferSize: Math.max(2, Math.min(12, Math.round(Number(parsed.targetBufferSize) || 5))),
      batchSize: Math.max(1, Math.min(5, Math.round(Number(parsed.batchSize) || 3))),
      mixedStaticPerDynamic: Math.max(
        1,
        Math.min(5, Math.round(Number(parsed.mixedStaticPerDynamic) || 2)),
      ),
      enabledAngles: validAngles.length > 0 ? validAngles : [...DEFAULT_DYNAMIC_SETTINGS.enabledAngles],
      dailyGenerationLimit: Math.max(0, Math.round(Number(parsed.dailyGenerationLimit ?? 100))),
      modelSource,
      selectedProfileId: typeof parsed.selectedProfileId === "string" ? parsed.selectedProfileId : "",
      useCustomModel: modelSource === "custom",
      customBaseUrl: typeof parsed.customBaseUrl === "string" ? parsed.customBaseUrl : "",
      customApiKey: typeof parsed.customApiKey === "string" ? parsed.customApiKey : "",
      customModel: typeof parsed.customModel === "string" ? parsed.customModel : "",
      reasoningEffort,
    };
  } catch {
    return { ...DEFAULT_DYNAMIC_SETTINGS };
  }
}

export async function saveDynamicQuizSettings(
  settings: DynamicQuizSettings,
): Promise<DynamicQuizSettings> {
  const clean: DynamicQuizSettings = {
    ...settings,
    targetBufferSize: Math.max(2, Math.min(12, Math.round(settings.targetBufferSize))),
    batchSize: Math.max(1, Math.min(5, Math.round(settings.batchSize))),
    mixedStaticPerDynamic: Math.max(
      1,
      Math.min(5, Math.round(settings.mixedStaticPerDynamic || 2)),
    ),
    enabledAngles:
      settings.enabledAngles.length > 0
        ? Array.from(new Set(settings.enabledAngles))
        : [...DEFAULT_DYNAMIC_SETTINGS.enabledAngles],
    dailyGenerationLimit: Math.max(0, Math.round(settings.dailyGenerationLimit)),
  };
  try {
    localStorage.setItem(DYNAMIC_SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(DYNAMIC_SETTINGS_CHANGED_EVENT, clean);
  }
  return clean;
}

export async function subscribeDynamicSettingsChanged(
  handler: (settings: DynamicQuizSettings) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === DYNAMIC_SETTINGS_KEY) {
      handler(loadDynamicQuizSettings());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<DynamicQuizSettings>(
      DYNAMIC_SETTINGS_CHANGED_EVENT,
      (event) => handler(event.payload),
    );
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export async function listKnowledgeUnits(deckIds?: string[]): Promise<KnowledgeUnitRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<KnowledgeUnitRecord[]>("list_knowledge_units", {
    deckIds: deckIds && deckIds.length > 0 ? deckIds : null,
  });
}

export async function listBufferedQuestions(params?: {
  deckIds?: string[];
  cardFilter?: CardFilter;
}): Promise<BufferedQuestionRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<BufferedQuestionRecord[]>("list_buffered_questions", {
    deckIds: params?.deckIds && params.deckIds.length > 0 ? params.deckIds : null,
    cardFilter: params?.cardFilter && params.cardFilter !== "all" ? params.cardFilter : null,
  });
}

export async function enqueueBufferedQuestions(
  items: EnqueueBufferedQuestionInput[],
): Promise<BufferedQuestionRecord[]> {
  if (!isTauriRuntime() || items.length === 0) return [];
  return invoke<BufferedQuestionRecord[]>("enqueue_buffered_questions", { items });
}

export async function discardBufferedQuestion(bufferId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("discard_buffered_question", { bufferId });
}

export async function clearBufferedQuestions(deckIds?: string[]): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("clear_buffered_questions", {
    deckIds: deckIds && deckIds.length > 0 ? deckIds : null,
  });
}

export async function submitDynamicAttempt(input: SubmitDynamicAttemptInput & {trace?: import("../study/activity").Trace}): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("submit_dynamic_attempt", { input });
}

export async function listDynamicAttempts(params?: {
  deckId?: string;
  kpId?: string;
  limit?: number;
}): Promise<DynamicAttemptRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DynamicAttemptRecord[]>("list_dynamic_attempts", {
    deckId: params?.deckId ?? null,
    kpId: params?.kpId ?? null,
    limit: params?.limit ?? 50,
  });
}

export async function getDynamicStatsSummary(deckIds?: string[]): Promise<DynamicStatsSummary> {
  if (!isTauriRuntime()) {
    return {
      totalUnits: 0,
      masteredUnits: 0,
      verifiedUnits: 0,
      developingUnits: 0,
      fragileUnits: 0,
      unseenUnits: 0,
      readyBufferCount: 0,
      attemptsToday: 0,
    };
  }
  return invoke<DynamicStatsSummary>("get_dynamic_stats_summary", {
    deckIds: deckIds && deckIds.length > 0 ? deckIds : null,
  });
}

export async function toggleKpMasterySuspended(
  deckId: string,
  kpId: string,
  suspended: boolean,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_kp_mastery_suspended", { deckId, kpId, suspended });
}

export async function resetDynamicMastery(deckId?: string): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("reset_dynamic_mastery", { deckId: deckId ?? null });
}
