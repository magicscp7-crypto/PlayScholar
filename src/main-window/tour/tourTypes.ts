export type NavTab =
  | "dashboard"
  | "learn"
  | "decks"
  | "audit"
  | "dynamicQuiz"
  | "mockExam"
  | "postMatch"
  | "profiles"
  | "settings";

export type TourId = "main" | "learn" | "decks" | "audit" | "settings";

export type TourPlacement = "top" | "bottom" | "left" | "right" | "auto";

export interface TourStep {
  id: string;
  target?: string;
  tab?: NavTab;
  titleKey: string;
  bodyKey: string;
  placement?: TourPlacement;
  chapterKey?: string;
}

export interface TourDef {
  id: TourId;
  titleKey: string;
  steps: TourStep[];
}
