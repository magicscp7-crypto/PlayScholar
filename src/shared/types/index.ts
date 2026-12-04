import type { Card as FsrsCard, State as FsrsState } from "ts-fsrs";

export type ProfileArchetype = "turn_based" | "action_bar" | "desktop_card";
export type SafetyTier = "online_strict" | "offline_emulator";
export type GamepadChord = "lb_rb" | "back_start";
export type CardType = "cloze" | "mcq";
export type CardFilter = "all" | "mcq" | "cloze";

export interface GameProfile {
  id: string;
  nameKey: string;
  archetype: ProfileArchetype;
  processNames: string[];
  opacity: number;
  clickThroughDefault: boolean;
  hoverWakeupMs: number | null;
  cardFilter: CardFilter;
  hotkeys: {
    panic: string;
    toggleLock: string;
    flip: string;
    peekSource: string;
    flagReview: string;
    replayVoice?: string;
    prevOption: string;
    nextOption: string;
    undo?: string;
    choices: [string, string, string, string];
  };
}

export interface ProfileHotkeys {
  panic: string;
  toggleLock: string;
  flip: string;
  peekSource: string;
  flagReview: string;
  replayVoice?: string;
  prevOption: string;
  nextOption: string;
  undo?: string;
  choices: [string, string, string, string];
}

export interface GameProfileRecord {
  id: string;
  name: string;
  archetype: ProfileArchetype;
  isBuiltin: boolean;
  processNames: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  clickThroughDefault: boolean;
  hoverWakeupMs: number | null;
  cardFilter: CardFilter;
  hotkeys: ProfileHotkeys;
  safetyTier: SafetyTier;
  emulatorPauseKey: string;
  autoPauseOnStudy: boolean;
  dpadRealtimeEnabled: boolean;
  autoPauseIntervalSec: number;
  autoPauseCardQuota: number;
}

export type MouseSideMode =
  | "cycle_confirm"
  | "cycle_confirm_swapped"
  | "panic_flag"
  | "off";

export interface GamepadBindings {
  flip: string;
  prevOption: string;
  nextOption: string;
  choices: [string, string, string, string];
  replayVoice: string;
  peekSource: string;
  flagReview: string;
  toggleStudy: string;
  panic: string;
  stickNavEnabled: boolean;
}

export interface OverlayRuntimeState {
  visible: boolean;
  clickThrough: boolean;
  tempUnlocked: boolean;
  hoverAwake: boolean;
  panicHidden: boolean;
  activeProfileId: string;
  opacity: number;
  autoSwitchEnabled: boolean;
  mouseSideMode: MouseSideMode;
  wheelModeEnabled: boolean;
  lastDetectedExe: string | null;
  gamepadEnabled: boolean;
  gamepadStudyMode: boolean;
  gamepadChord: GamepadChord;
  gamepadBindings?: GamepadBindings;
  activeSafetyTier: SafetyTier;
  emulatorPauseKey: string;
  autoPauseOnStudy: boolean;
  dpadRealtimeEnabled: boolean;
  autoPauseIntervalSec: number;
  autoPauseCardQuota: number;
  autoPauseCountdownSec: number | null;
  autoPauseRemainingCards: number;
  emulatorPausedByUs: boolean;
  activeProcessNames: string[];
  activeHotkeys?: ProfileHotkeys;
  activeCardFilter?: CardFilter;
  hoverWakeupMs?: number | null;
  hotkeyConflicts?: string[];
  uipiBlocked?: boolean;
}

export interface DeckRecord {
  id: string;
  name: string;
  description: string;
  examDate: string | null;
  crunchMode: boolean;
  cardCount: number;
  dueCount: number;
  masteredCount: number;
  createdAt: string;
}

export interface CardRecord {
  id: string;
  knowledgePointId: string;
  deckId: string;
  documentId?: string | null;
  cardType: CardType;
  pageNumber: number;
  sourceTitle: string;
  question: string;
  clozeAnswer: string | null;
  options: string[] | null;
  correctOptionIndex: number | null;
  explanation: string;
  speechQuestion: string;
  speechAnswer: string;
  fsrsState: number;
  dueAt: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps?: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
  suspended: boolean;
  flaggedForReview: boolean;
  buriedUntil: string | null;
  createdAt: string;
  importance?: number;
}

export interface UpsertCardInput {
  id?: string;
  knowledgePointId?: string;
  deckId: string;
  documentId?: string | null;
  cardType: CardType;
  pageNumber?: number;
  sourceTitle?: string;
  question: string;
  clozeAnswer?: string | null;
  options?: string[] | null;
  correctOptionIndex?: number | null;
  explanation?: string;
  speechQuestion?: string;
  speechAnswer?: string;
  importance?: number;
}

export interface SubmitReviewInput {
  cardId: string;
  rating: number;
  fsrsState: number;
  dueAt: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps?: number;
  reps: number;
  lapses: number;
  lastReview: string;
  elapsedMs: number;
  mode: "visual" | "voice";
  profileId: string;
  flagForReview: boolean;
  burySiblings: boolean;
}

export interface TodayStats {
  reviewedToday: number;
  dueCount: number;
  flaggedCount: number;
  totalCards: number;
  newCards: number;
  learningCards: number;
  masteredCards: number;
}

export interface DailyReviewPoint {
  date: string;
  count: number;
}

export interface StudyProgressSummary {
  totalCards: number;
  newCards: number;
  learningCards: number;
  masteredCards: number;
  dueCount: number;
  flaggedCount: number;
  reviewedToday: number;
  totalReviews: number;
  accuracyPct: number;
  streakDays: number;
  streakFreezes: number;
  dailyHistory: DailyReviewPoint[];
}

export function cardRecordToFsrs(card: CardRecord): FsrsCard {
  return {
    due: new Date(card.dueAt),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsedDays,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps ?? 0,
    reps: card.reps,
    lapses: card.lapses,
    state: card.fsrsState as FsrsState,
    last_review: card.lastReview ? new Date(card.lastReview) : undefined,
  };
}

export function computeExamDaysRemaining(examDate: string | null): number | null {
  if (!examDate) return null;
  const target = new Date(examDate);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

export interface StudyCard {
  id: string;
  knowledgePointId: string;
  deckId: string;
  type: CardType;
  pageNumber: number;
  sourceTitle: string;
  question: string;
  clozeAnswer?: string;
  options?: [string, string, string, string];
  correctOptionIndex?: number;
  explanation: string;
  speechQuestion: string;
  speechAnswer: string;
  fsrs: FsrsCard;
  flaggedForReview: boolean;
}
