import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./overlay";
import type {
  AtomicLearnBundle,
  CurriculumOverview,
  CurriculumStepRecord,
  DeckLearningMode,
  DeckRecord,
  ImportCurriculumTreeInput,
  LessonCompletionResult,
  OutlineModuleInput,
  SaveStepInput,
} from "../types";

export async function getCurriculumOverview(deckId: string): Promise<CurriculumOverview> {
  if (!isTauriRuntime()) {
    return {
      deckId,
      learningMode: "review",
      curriculumMetaJson: "{}",
      modules: [],
      totalLessons: 0,
      completedLessons: 0,
      unlockedCards: 0,
      totalCurriculumCards: 0,
      retiredCards: 0,
    };
  }
  return invoke<CurriculumOverview>("get_curriculum_overview", { deckId });
}

export async function getLessonSteps(lessonId: string): Promise<CurriculumStepRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CurriculumStepRecord[]>("get_lesson_steps", { lessonId });
}

export async function getNextOverlayCurriculumBundles(
  deckIds: string[],
  maxBundles = 6,
): Promise<AtomicLearnBundle[]> {
  if (!isTauriRuntime()) return [];
  return invoke<AtomicLearnBundle[]>("get_next_overlay_curriculum_bundles", {
    deckIds,
    maxBundles,
  });
}

export async function saveCurriculumOutline(
  deckId: string,
  metaJson: string,
  modules: OutlineModuleInput[],
  append = false,
): Promise<CurriculumOverview> {
  return invoke<CurriculumOverview>("save_curriculum_outline", {
    deckId,
    metaJson,
    modules,
    append,
  });
}

export async function deleteCurriculumModule(moduleId: string): Promise<CurriculumOverview> {
  return invoke<CurriculumOverview>("delete_curriculum_module", { moduleId });
}

export async function ensureCourseLearnDeck(courseOrDeckId: string): Promise<DeckRecord> {
  return invoke<DeckRecord>("ensure_course_learn_deck", { courseOrDeckId });
}

export async function deleteCurriculumCourse(
  deckId: string,
  keepGraduatedCards = false,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_curriculum_course", { deckId, keepGraduatedCards });
}

export async function saveLessonGeneratedContent(
  lessonId: string,
  steps: SaveStepInput[],
): Promise<CurriculumStepRecord[]> {
  return invoke<CurriculumStepRecord[]>("save_lesson_generated_content", {
    lessonId,
    steps,
  });
}

export async function importCurriculumTree(
  deckId: string,
  tree: ImportCurriculumTreeInput,
): Promise<CurriculumOverview> {
  return invoke<CurriculumOverview>("import_curriculum_tree", { deckId, tree });
}

export async function insertCurriculumRescueStep(
  lessonId: string,
  afterOrderIndex: number,
  stepInput: SaveStepInput,
): Promise<CurriculumStepRecord[]> {
  return invoke<CurriculumStepRecord[]>("insert_curriculum_rescue_step", {
    lessonId,
    afterOrderIndex,
    stepInput,
  });
}

export async function completeCurriculumStep(stepId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("complete_curriculum_step", { stepId });
}

export async function completeCurriculumLesson(
  lessonId: string,
  retriedCardIds: string[] = [],
): Promise<LessonCompletionResult> {
  if (!isTauriRuntime()) {
    return {
      lessonId,
      graduatedCount: 0,
      retiredCount: 0,
      unlockedLessonId: null,
      unlockedGenerationStatus: null,
    };
  }
  return invoke<LessonCompletionResult>("complete_curriculum_lesson", {
    lessonId,
    retriedCardIds,
  });
}

export async function unlockCurriculumLesson(
  lessonId: string,
  unlockCardsImmediately = false,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("unlock_curriculum_lesson", {
    lessonId,
    unlockCardsImmediately,
  });
}

export async function setDeckLearningMode(
  deckId: string,
  learningMode: DeckLearningMode,
  unlockAllCards = false,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_deck_learning_mode", {
    deckId,
    learningMode,
    unlockAllCards,
  });
}

export async function retrofitDeckIntoCurriculum(
  deckId: string,
  cardsPerLesson = 4,
): Promise<CurriculumOverview> {
  return invoke<CurriculumOverview>("retrofit_deck_into_curriculum", {
    deckId,
    cardsPerLesson,
  });
}
