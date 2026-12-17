import { invoke } from "@tauri-apps/api/core";

export type GoalKind =
  | "daily_attempts"
  | "daily_study_minutes"
  | "daily_focus_minutes"
  | "daily_reviews"
  | "deck_mastery"
  | "weakness_clearance";
export interface StudyGoal {
  id: string | null;
  title: string;
  deckId: string | null;
  goalType: GoalKind;
  targetValue: number;
  deadlineDate: string | null;
}

export interface Evaluation {
  goal: StudyGoal & { id: string };
  current: number;
  target: number;
  total: number;
  excluded: number;
  gapToday: number | null;
  recommendedDailyPace: number | null;
  projectedCompletionDate: string | null;
  riskLevel:
    | "completed"
    | "overdue"
    | "insufficient_data"
    | "at_risk"
    | "behind"
    | "on_track"
    | null;
  completed: boolean;
}

export interface GoalDashboard {
  today: string;
  overview: {
    total: number;
    seen: number;
    mastered: number;
    due: number;
    newDue: number;
    weak: number;
    reviews: number;
  };
  goals: Evaluation[];
  masteryDelta: number | null;
}

export const getGoalsEvaluation = () =>
  invoke<GoalDashboard>("get_goals_evaluation");
export const listStudyGoals = () => invoke<StudyGoal[]>("list_study_goals");
export const saveStudyGoal = (goal: StudyGoal) =>
  invoke<string>("upsert_study_goal", { goal });
export const deleteStudyGoal = (id: string) =>
  invoke<void>("delete_study_goal", { id });
export const getMemorySamples = (id: string) =>
  invoke<[number, string][]>("get_goal_memory_samples", { id });
