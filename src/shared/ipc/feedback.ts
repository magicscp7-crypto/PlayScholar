import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";

export const GAME_SESSION_REPORT_EVENT = "playscholar://game-session-report";

export type RumbleKind = "enter" | "combo" | "correct" | "wrong";

export interface FeedbackSettings {
  gamepadRumbleEnabled: boolean;
  sessionReportEnabled: boolean;
  minCardsForReport: number;
}

export interface GameSessionReport {
  studyMs:number;elapsedMs:number;mastered:number;improved:number;
  exeName: string;
  displayName: string;
  durationMin: number;
  reviewedCount: number;
  correctCount: number;
  wrongCount: number;
  accuracyPct: number;
}

export const DEFAULT_FEEDBACK_SETTINGS: FeedbackSettings = {
  gamepadRumbleEnabled: false,
  sessionReportEnabled: false,
  minCardsForReport: 3,
};

export async function getFeedbackSettings(): Promise<FeedbackSettings> {
  if (!isTauriRuntime()) return { ...DEFAULT_FEEDBACK_SETTINGS };
  return invoke<FeedbackSettings>("get_feedback_settings");
}

export async function saveFeedbackSettings(
  settings: FeedbackSettings,
): Promise<FeedbackSettings> {
  if (!isTauriRuntime()) return settings;
  return invoke<FeedbackSettings>("save_feedback_settings", { settings });
}

export async function triggerGamepadRumble(
  kind: RumbleKind,
  forceTest = false,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("trigger_gamepad_rumble", { kind, forceTest });
}

export async function recordGameSessionReview(isCorrect: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("record_game_session_review", { isCorrect });
}

export async function subscribeGameSessionReport(
  handler: (report: GameSessionReport) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<GameSessionReport>(GAME_SESSION_REPORT_EVENT, (event) => {
    handler(event.payload);
  });
}
