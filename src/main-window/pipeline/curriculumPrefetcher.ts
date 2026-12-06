import { saveLessonGeneratedContent } from "../../shared/ipc/curriculum";
import type {
  AiSettings,
  DocumentPageRecord,
  KnowledgePointRecord,
} from "../../shared/ipc/documents";
import type { StudyLanguagePrefs } from "../../shared/preferences/studyLanguage";
import type {
  CurriculumLessonRecord,
  CurriculumMeta,
  CurriculumModuleRecord,
  CurriculumOverview,
} from "../../shared/types";
import {
  runCoursewareLessonGenerator,
  runTopicLessonGenerator,
} from "./curriculumPipeline";

export interface PrefetchNextLessonParams {
  deckId: string;
  currentLessonId: string;
  overview: CurriculumOverview;
  settings: AiSettings;
  meta: CurriculumMeta;
  langPrefs?: StudyLanguagePrefs;
  onGenerated?: (lessonId: string) => void;
  resolveCoursewareContext?: (
    lesson: CurriculumLessonRecord,
  ) => Promise<{ points: KnowledgePointRecord[]; pages: DocumentPageRecord[] } | null>;
}

interface OrderedLessonEntry {
  lesson: CurriculumLessonRecord;
  module: CurriculumModuleRecord;
}

const inflightPrefetches = new Map<string, Promise<void>>();

function flattenOrderedLessons(overview: CurriculumOverview): OrderedLessonEntry[] {
  const sortedModules = [...overview.modules].sort((a, b) => a.orderIndex - b.orderIndex);
  const entries: OrderedLessonEntry[] = [];
  for (const mod of sortedModules) {
    const sortedLessons = [...mod.lessons].sort((a, b) => a.orderIndex - b.orderIndex);
    for (const lesson of sortedLessons) {
      entries.push({ lesson, module: mod });
    }
  }
  return entries;
}

function findNextLessonEntry(
  entries: OrderedLessonEntry[],
  currentLessonId: string,
): { next: OrderedLessonEntry; index: number } | null {
  const prereqIdx = entries.findIndex(
    (entry) => entry.lesson.prerequisiteLessonId === currentLessonId,
  );
  if (prereqIdx !== -1) {
    return { next: entries[prereqIdx], index: prereqIdx };
  }

  const currentIdx = entries.findIndex((entry) => entry.lesson.id === currentLessonId);
  if (currentIdx !== -1 && currentIdx + 1 < entries.length) {
    return { next: entries[currentIdx + 1], index: currentIdx + 1 };
  }

  return null;
}

function isManualBridgeSettings(settings: AiSettings): boolean {
  return (
    settings.textBaseUrl.startsWith("manual://") || settings.textModel === "manual-bridge"
  );
}

/**
 * Background single-flight prefetcher for the next `outline_only` curriculum lesson.
 * Deduplicates concurrent requests per `lessonId`, blocks `manual://` / `manual-bridge`
 * providers, and swallows background errors with `console.warn`.
 */
export async function prefetchNextCurriculumLesson(
  params: PrefetchNextLessonParams,
): Promise<void> {
  if (isManualBridgeSettings(params.settings)) {
    return;
  }

  const entries = flattenOrderedLessons(params.overview);
  const found = findNextLessonEntry(entries, params.currentLessonId);
  if (!found) {
    return;
  }

  const { next, index } = found;
  const nextLesson = next.lesson;

  if (nextLesson.generationStatus !== "outline_only") {
    return;
  }

  if (nextLesson.documentId && !params.resolveCoursewareContext) {
    return;
  }

  const existing = inflightPrefetches.get(nextLesson.id);
  if (existing) {
    return existing;
  }

  let settled = false;
  const task = (async () => {
    try {
      if (nextLesson.documentId) {
        const ctx = await params.resolveCoursewareContext!(nextLesson);
        if (!ctx) {
          return;
        }
        const steps = await runCoursewareLessonGenerator({
          settings: params.settings,
          deckId: params.deckId,
          lesson: nextLesson,
          points: ctx.points,
          pages: ctx.pages,
          track: params.meta.track,
          langPrefs: params.langPrefs,
          allowManualBridge: false,
        });
        await saveLessonGeneratedContent(nextLesson.id, steps);
        params.onGenerated?.(nextLesson.id);
        return;
      }

      const priorLessonTitles = entries
        .slice(0, index)
        .map((e) => e.lesson.title);
      const siblingLessonTitles = next.module.lessons
        .filter((l) => l.id !== nextLesson.id)
        .map((l) => l.title);

      const steps = await runTopicLessonGenerator({
        settings: params.settings,
        deckId: params.deckId,
        topic: params.meta.topic ?? "",
        moduleTitle: next.module.title,
        lesson: nextLesson,
        track: params.meta.track ?? "intuition",
        scale: params.meta.scale ?? "standard",
        priorLessonTitles,
        siblingLessonTitles,
        langPrefs: params.langPrefs,
        allowManualBridge: false,
      });

      await saveLessonGeneratedContent(nextLesson.id, steps);
      params.onGenerated?.(nextLesson.id);
    } catch (err) {
      console.warn(
        `[curriculumPrefetcher] Failed to prefetch lesson ${nextLesson.id}:`,
        err,
      );
    } finally {
      settled = true;
      inflightPrefetches.delete(nextLesson.id);
    }
  })();

  if (!settled) {
    inflightPrefetches.set(nextLesson.id, task);
  }
  return task;
}
