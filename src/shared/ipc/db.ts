import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";
import type { OptimizerReviewLog } from "../fsrs/optimizer";
import type {
  CardFilter,
  CardRecord,
  CourseRecord,
  DeckRecord,
  StudyProgressSummary,
  SubmitReviewInput,
  TodayStats,
  UpsertCardInput,
} from "../types";

export const DATA_CHANGED_EVENT = "playscholar://data-changed";

export async function listCourses(): Promise<CourseRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CourseRecord[]>("list_courses");
}

export async function createCourse(input: {
  name: string;
  description?: string;
  examDate?: string | null;
  crunchMode?: boolean;
}): Promise<CourseRecord> {
  return invoke<CourseRecord>("create_course", {
    name: input.name,
    description: input.description ?? null,
    examDate: input.examDate ?? null,
    crunchMode: input.crunchMode ?? null,
  });
}

export async function deleteCourse(courseId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_course", { courseId });
}

export async function listDecks(): Promise<DeckRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DeckRecord[]>("list_decks");
}

export async function createDeck(input: {
  name: string;
  description?: string;
  examDate?: string | null;
  crunchMode?: boolean;
}): Promise<DeckRecord> {
  return invoke<DeckRecord>("create_deck", {
    name: input.name,
    description: input.description ?? "",
    examDate: input.examDate ?? null,
    crunchMode: input.crunchMode ?? false,
  });
}

export async function createVocabDeck(input: {
  name: string;
  description?: string;
  vocabConfigJson?: string;
}): Promise<DeckRecord> {
  return invoke<DeckRecord>("create_vocab_deck", {
    name: input.name,
    description: input.description ?? "",
    vocabConfigJson: input.vocabConfigJson ?? "{}",
  });
}

export async function updateVocabDeckConfig(
  deckId: string,
  vocabConfigJson: string,
): Promise<DeckRecord> {
  return invoke<DeckRecord>("update_vocab_deck_config", {
    deckId,
    vocabConfigJson,
  });
}

export async function getVocabDailyNewCounts(): Promise<Record<string, number>> {
  if (!isTauriRuntime()) return {};
  return invoke<Record<string, number>>("get_vocab_daily_new_counts");
}

export async function readVocabAudioBase64(
  deckId: string,
  filename: string,
): Promise<string> {
  return invoke<string>("read_vocab_audio_base64", { deckId, filename });
}

export async function renameDeck(deckId: string, name: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("rename_deck", { deckId, name });
}

export async function updateDeckExam(
  deckId: string,
  examDate: string | null,
  crunchMode: boolean,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("update_deck_exam", { deckId, examDate, crunchMode });
}

export async function deleteDeck(deckId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_deck", { deckId });
}

export async function listCards(params?: {
  deckId?: string;
  onlyDue?: boolean;
  onlyFlagged?: boolean;
  cardFilter?: CardFilter;
}): Promise<CardRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CardRecord[]>("list_cards", {
    deckId: params?.deckId ?? null,
    onlyDue: params?.onlyDue ?? false,
    onlyFlagged: params?.onlyFlagged ?? false,
    cardFilter: params?.cardFilter ?? null,
  });
}

export async function upsertCard(input: UpsertCardInput): Promise<CardRecord> {
  return invoke<CardRecord>("upsert_card", { input });
}

export async function importCardsBatch(cards: UpsertCardInput[]): Promise<number> {
  return invoke<number>("import_cards_batch", { cards });
}

export async function deleteCard(cardId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_card", { cardId });
}

export async function toggleCardFlag(cardId: string, flagged: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_card_flag", { cardId, flagged });
}

export async function setCardImportance(cardId: string, importance: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_card_importance", { cardId, importance });
}

export async function toggleCardSuspended(cardId: string, suspended: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("toggle_card_suspended", { cardId, suspended });
}

export async function batchDeleteCards(cardIds: string[]): Promise<number> {
  if (!isTauriRuntime() || cardIds.length === 0) return 0;
  return invoke<number>("batch_delete_cards", { cardIds });
}

export async function batchMoveCards(cardIds: string[], targetDeckId: string): Promise<number> {
  if (!isTauriRuntime() || cardIds.length === 0) return 0;
  return invoke<number>("batch_move_cards", { cardIds, targetDeckId });
}

export interface StudyAnalyticsPayload {
  heatmap: { date: string; count: number }[];
  dueForecast: { date: string; count: number }[];
}

export async function getStudyAnalytics(deckId?: string): Promise<StudyAnalyticsPayload> {
  if (!isTauriRuntime()) return { heatmap: [], dueForecast: [] };
  return invoke<StudyAnalyticsPayload>("get_study_analytics", { deckId: deckId ?? null });
}

export async function listReviewLogsForOptimizer(
  deckId?: string | null,
): Promise<OptimizerReviewLog[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OptimizerReviewLog[]>("list_review_logs_for_optimizer", {
    deckId: deckId ?? null,
  });
}

export interface ApkgImportResult {
  deckId: string;
  importedCount: number;
  skippedCount: number;
}

export async function importApkgDeck(
  deckId: string,
  sourceTitle: string,
  apkgBase64: string,
): Promise<ApkgImportResult> {
  return invoke<ApkgImportResult>("import_apkg_deck", { deckId, sourceTitle, apkgBase64 });
}

export interface ApkgPreviewResult {
  fieldNames: string[];
  sampleRows: string[][];
  totalNotes: number;
  hasMedia: boolean;
}

export interface VocabFieldMapping {
  wordCol: number;
  meaningCol: number;
  readingCol?: number | null;
  phoneticCol?: number | null;
  posCol?: number | null;
  exampleCol?: number | null;
  exampleTranslationCol?: number | null;
  confusablesCol?: number | null;
}

export async function previewApkgFields(apkgBase64: string): Promise<ApkgPreviewResult> {
  return invoke<ApkgPreviewResult>("preview_apkg_fields", { apkgBase64 });
}

export async function importApkgVocabDeck(
  deckId: string,
  sourceTitle: string,
  apkgBase64: string,
  mapping: VocabFieldMapping,
): Promise<ApkgImportResult> {
  return invoke<ApkgImportResult>("import_apkg_vocab_deck", {
    deckId,
    sourceTitle,
    apkgBase64,
    mapping,
  });
}

export interface OnlineWordbookInfo {
  id: string;
  name: string;
  category: string;
  targetLang: string;
  wordCount: number;
  description: string;
  license: string;
}

export interface DownloadWordbookResult {
  deckId: string;
  deckName: string;
  importedCount: number;
  skippedCount: number;
}

export async function listOnlineWordbooks(): Promise<OnlineWordbookInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<OnlineWordbookInfo[]>("list_online_wordbooks");
}

export async function downloadOnlineWordbook(
  packId: string,
  targetDeckId?: string | null,
): Promise<DownloadWordbookResult> {
  return invoke<DownloadWordbookResult>("download_online_wordbook", {
    packId,
    targetDeckId: targetDeckId ?? null,
  });
}

export async function exportFullBackupBase64(): Promise<string> {
  return invoke<string>("export_full_backup_base64");
}

export async function importFullBackupBase64(zipBase64: string): Promise<number> {
  return invoke<number>("import_full_backup_base64", { zipBase64 });
}

export async function submitCardReview(input: SubmitReviewInput & {trace?: Partial<import("../study/activity").Trace>}): Promise<CardRecord> {
  return invoke<CardRecord>("submit_card_review", { input });
}

export async function undoLastReview(cardId: string): Promise<CardRecord> {
  return invoke<CardRecord>("undo_last_review", { cardId });
}

export async function getTodayStats(): Promise<TodayStats> {
  if (!isTauriRuntime()) {
    return {
      reviewedToday: 0,
      dueCount: 0,
      flaggedCount: 0,
      totalCards: 0,
      newCards: 0,
      learningCards: 0,
      masteredCards: 0,
    };
  }
  return invoke<TodayStats>("get_today_stats");
}

export async function getStudyProgress(deckId?: string): Promise<StudyProgressSummary> {
  if (!isTauriRuntime()) {
    return {
      totalCards: 0,
      newCards: 0,
      learningCards: 0,
      masteredCards: 0,
      dueCount: 0,
      flaggedCount: 0,
      reviewedToday: 0,
      totalReviews: 0,
      accuracyPct: 0,
      streakDays: 0,
      streakFreezes: 0,
      dailyHistory: [],
    };
  }
  return invoke<StudyProgressSummary>("get_study_progress", { deckId: deckId ?? null });
}

export interface OverlayScopeProgress {
  totalCards: number;
  dueCards: number;
  completedCards: number;
  halfClearedCards?: number;
  masteredCards: number;
  reviewedDistinctToday: number;
  reviewAttemptsToday: number;
}

export interface CardBlitzPatch {
  cardId: string;
  blitzJson: string;
}

export async function saveCardBlitzBatch(items: CardBlitzPatch[]): Promise<number> {
  if (!isTauriRuntime() || items.length === 0) return 0;
  return invoke<number>("save_card_blitz_batch", { items });
}

export async function getOverlayScopeProgress(
  deckIds: string[],
  cardFilter?: "all" | "mcq" | "cloze",
): Promise<OverlayScopeProgress> {
  if (!isTauriRuntime()) {
    return {
      totalCards: 0,
      dueCards: 0,
      completedCards: 0,
      halfClearedCards: 0,
      masteredCards: 0,
      reviewedDistinctToday: 0,
      reviewAttemptsToday: 0,
    };
  }
  return invoke<OverlayScopeProgress>("get_overlay_scope_progress", {
    deckIds,
    cardFilter: cardFilter ?? "all",
  });
}

export interface HourlyReviewPoint {
  hour: number;
  attempts: number;
  passed: number;
  accuracyPct: number;
}

export interface DailyTrendPoint {
  date: string;
  distinctCards: number;
  attempts: number;
  accuracyPct: number;
  studyMinutes: number;
}

export interface DeckTodayBreakdown {
  deckId: string;
  deckName: string;
  distinctCards: number;
  attempts: number;
  accuracyPct: number;
  dueRemaining: number;
}

export interface ToughestCardItem {
  cardId: string;
  deckId: string;
  deckName: string;
  cardType: string;
  questionPreview: string;
  againCountToday: number;
  totalAttemptsToday: number;
  flaggedForReview: boolean;
}

export interface DailyStudySummary {
  todayDistinctCards: number;
  todayAttempts: number;
  todayNewCards: number;
  todayLessonsCompleted: number;
  todayStudySeconds: number;
  avgResponseMs: number;
  todayAccuracyPct: number;
  yesterdayAttempts: number;
  yesterdayAccuracyPct: number;
  yesterdayStudySeconds: number;
  ratingAgain: number;
  ratingHard: number;
  ratingGood: number;
  ratingEasy: number;
  mcqAttemptsToday: number;
  mcqAccuracyPct: number;
  mcqAvgMs: number;
  clozeAttemptsToday: number;
  clozeAccuracyPct: number;
  clozeAvgMs: number;
  hourlyCounts: HourlyReviewPoint[];
  dailyTrend: DailyTrendPoint[];
  upcomingDue: Array<{ date: string; count: number }>;
  todayByDeck: DeckTodayBreakdown[];
  toughestCardsToday: ToughestCardItem[];
}

export async function getDailyStudySummary(deckId?: string): Promise<DailyStudySummary> {
  if (!isTauriRuntime()) {
    return {
      todayDistinctCards: 0,
      todayAttempts: 0,
      todayNewCards: 0,
      todayLessonsCompleted: 0,
      todayStudySeconds: 0,
      avgResponseMs: 0,
      todayAccuracyPct: 0,
      yesterdayAttempts: 0,
      yesterdayAccuracyPct: 0,
      yesterdayStudySeconds: 0,
      ratingAgain: 0,
      ratingHard: 0,
      ratingGood: 0,
      ratingEasy: 0,
      mcqAttemptsToday: 0,
      mcqAccuracyPct: 0,
      mcqAvgMs: 0,
      clozeAttemptsToday: 0,
      clozeAccuracyPct: 0,
      clozeAvgMs: 0,
      hourlyCounts: [],
      dailyTrend: [],
      upcomingDue: [],
      todayByDeck: [],
      toughestCardsToday: [],
    };
  }
  return invoke<DailyStudySummary>("get_daily_study_summary", { deckId: deckId ?? null });
}

export async function resetStudyProgress(deckId?: string): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("reset_study_progress", { deckId: deckId ?? null });
}

export async function subscribeDataChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen(DATA_CHANGED_EVENT, () => handler());
}
