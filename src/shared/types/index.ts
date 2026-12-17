import type { Card as FsrsCard, State as FsrsState } from "ts-fsrs";

export type ProfileArchetype = "turn_based" | "action_bar" | "desktop_card";
export type SafetyTier = "online_strict" | "offline_emulator";
export type GamepadChord = "lb_rb" | "back_start";
export type CardType = "cloze" | "mcq";
export type CardFilter = "all" | "mcq" | "cloze";
export type CognitiveTier = "C1" | "C2" | "C3" | "C4" | "C5";
export type DeckLearningMode = "review" | "curriculum" | "vocab";
export type VocabDrillMode = "mcq" | "flashcard" | "listen" | "context_cloze";
export type VocabQueueOrder = "interleaved" | "review_first";

export interface VocabDeckConfig {
  targetLang: string;
  supportLang: string;
  dailyNewLimit: number;
  dailyNewBonusDate?: string | null;
  dailyNewBonusCount?: number;
  queueOrder: VocabQueueOrder;
  defaultDrillMode: VocabDrillMode;
  autoSpeakExampleOnReveal: boolean;
  preferredVoice?: string;
}

export interface VocabCardMeta {
  word: string;
  reading?: string;
  phonetic?: string;
  pos?: string;
  meaning: string;
  detailedMeaning?: string;
  example?: string;
  exampleTranslation?: string;
  confusables?: string;
  audioFile?: string;
  exampleAudioFile?: string;
  frequencyRank?: number;
}
export type DeckKind = "review" | "learn";
export type CurriculumTrack = "intuition" | "engineering" | "math_rigor";
export type CurriculumScale = "quick" | "standard" | "deep";
export type CurriculumStepType = "teach" | "check_card" | "boss_card" | "rescue_teach";
export type CurriculumLessonStatus = "locked" | "available" | "in_progress" | "completed";
export type CurriculumLessonKind = "standard" | "module_synthesis";
export type CurriculumGenerationStatus = "outline_only" | "generating" | "ready";
export type CurriculumGroundingMode = "courseware_grounded" | "topic";

export interface CurriculumMeta {
  track?: CurriculumTrack;
  scale?: CurriculumScale;
  topic?: string;
  source?: "topic" | "courseware" | "markdown" | "retrofit";
  backlogThreshold?: number;
}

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
  overlayLayout?: import("../ipc/overlay").OverlayThemeId | null;
  allowCollapse?: boolean | null;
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
  gate?:import("../components/TodoPanel").TaskGate|null;
  policy?:import("../components/TodoPanel").Policy;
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
  courseId?: string;
  deckKind?: DeckKind;
  name: string;
  description: string;
  examDate: string | null;
  crunchMode: boolean;
  cardCount: number;
  dueCount: number;
  masteredCount: number;
  createdAt: string;
  learningMode?: DeckLearningMode;
  curriculumMetaJson?: string;
  vocabConfigJson?: string;
  unlockedCardCount?: number;
  lessonCount?: number;
  completedLessonCount?: number;
}

export interface CourseRecord {
  id: string;
  name: string;
  description: string;
  examDate: string | null;
  crunchMode: boolean;
  createdAt: string;
  reviewDeckId: string | null;
  learnDeckId: string | null;
  documentCount: number;
  reviewCardCount: number;
  reviewDueCount: number;
  reviewMasteredCount: number;
  lessonCount: number;
  completedLessonCount: number;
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
  lessonId?: string | null;
  cognitiveTier?: CognitiveTier | string;
  curriculumLocked?: boolean;
  curriculumRetired?: boolean;
  stepOrder?: number;
  vocabMetaJson?: string;
  blitzJson?: string;
  blitzHalfCleared?: boolean;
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
  lessonId?: string | null;
  cognitiveTier?: CognitiveTier | string;
  curriculumLocked?: boolean;
  curriculumRetired?: boolean;
  stepOrder?: number;
  vocabMetaJson?: string;
  blitzJson?: string;
  blitzHalfCleared?: boolean;
}

export interface CurriculumLessonRecord {
  id: string;
  deckId: string;
  moduleId: string;
  title: string;
  subtitle: string;
  orderIndex: number;
  prerequisiteLessonId: string | null;
  lessonKind: CurriculumLessonKind;
  generationStatus: CurriculumGenerationStatus;
  status: CurriculumLessonStatus;
  estimatedMinutes: number;
  documentId: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  completedAt: string | null;
  createdAt: string;
  stepCount: number;
  completedStepCount: number;
  cardCount: number;
}

export interface CurriculumModuleRecord {
  id: string;
  deckId: string;
  title: string;
  description: string;
  orderIndex: number;
  createdAt: string;
  lessons: CurriculumLessonRecord[];
}

export interface CurriculumOverview {
  deckId: string;
  learningMode: DeckLearningMode;
  curriculumMetaJson: string;
  modules: CurriculumModuleRecord[];
  totalLessons: number;
  completedLessons: number;
  unlockedCards: number;
  totalCurriculumCards: number;
  retiredCards: number;
}

export interface CurriculumStepRecord {
  id: string;
  lessonId: string;
  deckId: string;
  orderIndex: number;
  stepType: CurriculumStepType;
  cognitiveTier: CognitiveTier | string;
  groundingMode: CurriculumGroundingMode | string;
  title: string;
  hook: string;
  analogy: string;
  microPrompt: string;
  microOptions: string[] | null;
  microAnswerIdx: number | null;
  microBridge: string;
  bodyMarkdown: string;
  workedExample: string;
  keyTakeaway: string;
  speechScript: string;
  cardId: string | null;
  knowledgePointId: string | null;
  documentId: string | null;
  pageNumber: number | null;
  completed: boolean;
  completedAt: string | null;
  card: CardRecord | null;
}

export interface AtomicLearnBundle {
  deckId: string;
  moduleId: string;
  moduleTitle: string;
  lessonId: string;
  lessonTitle: string;
  lessonKind: CurriculumLessonKind;
  lessonStepTotal: number;
  lessonStepCompleted: number;
  steps: CurriculumStepRecord[];
}

export interface OutlineLessonInput {
  id?: string;
  title: string;
  subtitle?: string;
  lessonKind?: CurriculumLessonKind;
  estimatedMinutes?: number;
  documentId?: string | null;
  pageStart?: number | null;
  pageEnd?: number | null;
}

export interface OutlineModuleInput {
  id?: string;
  title: string;
  description?: string;
  lessons: OutlineLessonInput[];
}

export interface SaveStepInput {
  id?: string;
  stepType: CurriculumStepType;
  cognitiveTier?: CognitiveTier | string;
  groundingMode?: CurriculumGroundingMode | string;
  title?: string;
  hook?: string;
  analogy?: string;
  microPrompt?: string;
  microOptions?: string[] | null;
  microAnswerIdx?: number | null;
  microBridge?: string;
  bodyMarkdown?: string;
  workedExample?: string;
  keyTakeaway?: string;
  speechScript?: string;
  knowledgePointId?: string | null;
  documentId?: string | null;
  pageNumber?: number | null;
  card?: UpsertCardInput | null;
}

export interface ImportCurriculumLessonInput extends OutlineLessonInput {
  steps: SaveStepInput[];
}

export interface ImportCurriculumModuleInput {
  id?: string;
  title: string;
  description?: string;
  lessons: ImportCurriculumLessonInput[];
}

export interface ImportCurriculumTreeInput {
  metaJson?: string;
  modules: ImportCurriculumModuleInput[];
}

export interface LessonCompletionResult {
  lessonId: string;
  graduatedCount: number;
  retiredCount: number;
  unlockedLessonId: string | null;
  unlockedGenerationStatus: CurriculumGenerationStatus | null;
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
  blitzHalfCleared?: boolean;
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
