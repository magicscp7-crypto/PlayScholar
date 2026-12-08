import type {
  CurriculumLessonRecord,
  CurriculumOverview,
  CurriculumStepRecord,
} from "../types";

export interface LearnPageCoverageItem {
  pageNumber: number;
  teachSteps: CurriculumStepRecord[];
  checkSteps: CurriculumStepRecord[];
  lessons: CurriculumLessonRecord[];
  totalCount: number;
}

const MAX_CITED_RANGE_SPAN = 30;
const BRACKET_CITATIONS_RE = /\[([^\]]+)\]/g;
const PAGE_REF_RE = /P\.(\d+)(?:\s*[-–—~]\s*(?:P\.)?(\d+))?/gi;

/**
 * Extracts referenced slide page numbers from bracketed provenance citations
 * such as `[P.7]`, `[P.9-10]`, `[P.9–11]`, `[Lecture 9.pdf P.12]`, or `[L10 P.3-5]`.
 */
export function extractCitedPageNumbers(text: string, maxPage?: number): number[] {
  if (!text) return [];
  const hasMax = typeof maxPage === "number" && Number.isFinite(maxPage);
  const effectiveMax = hasMax ? Math.floor(maxPage) : undefined;
  if (effectiveMax !== undefined && effectiveMax < 1) return [];

  const pages = new Set<number>();

  for (const bracketMatch of text.matchAll(BRACKET_CITATIONS_RE)) {
    const inner = bracketMatch[1];
    if (!inner) continue;

    PAGE_REF_RE.lastIndex = 0;
    for (const refMatch of inner.matchAll(PAGE_REF_RE)) {
      const startRaw = Number.parseInt(refMatch[1], 10);
      if (!Number.isFinite(startRaw)) continue;

      const endRaw = refMatch[2] ? Number.parseInt(refMatch[2], 10) : startRaw;
      const validRangeEnd =
        Number.isFinite(endRaw) && endRaw >= startRaw
          ? Math.min(endRaw, startRaw + MAX_CITED_RANGE_SPAN)
          : startRaw;

      const start = Math.max(1, startRaw);
      const end = effectiveMax !== undefined ? Math.min(effectiveMax, validRangeEnd) : validRangeEnd;

      if (endRaw < 1 && !refMatch[2]) continue;
      if (start > end) continue;

      for (let page = start; page <= end; page += 1) {
        pages.add(page);
      }
    }
  }

  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * Computes slide-by-slide coverage of a specific courseware document by a Learn Deck's
 * curriculum lessons and steps (`teach`, `rescue_teach`, `check_card`, `boss_card`).
 */
export function computeLearnDocCoverage(params: {
  docId: string;
  totalPages: number;
  overview: CurriculumOverview | null;
  stepsByLessonId: Record<string, CurriculumStepRecord[]>;
}): Map<number, LearnPageCoverageItem> {
  const { docId, totalPages, overview, stepsByLessonId } = params;
  const coverageMap = new Map<number, LearnPageCoverageItem>();

  if (!docId || !overview || totalPages <= 0) {
    return coverageMap;
  }

  const isValidPage = (p: number | null | undefined): p is number =>
    typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= totalPages;

  for (const mod of overview.modules) {
    for (const lesson of mod.lessons) {
      const steps = stepsByLessonId[lesson.id] ?? [];
      for (const step of steps) {
        const belongsToDoc =
          step.documentId === docId ||
          (!step.documentId && lesson.documentId === docId) ||
          step.card?.documentId === docId;
        if (!belongsToDoc) continue;

        const coveredPages = new Set<number>();
        if (isValidPage(step.pageNumber)) {
          coveredPages.add(step.pageNumber);
        }
        if (isValidPage(step.card?.pageNumber)) {
          coveredPages.add(step.card.pageNumber);
        }

        const isTeach = step.stepType === "teach" || step.stepType === "rescue_teach";
        const isCheck = step.stepType === "check_card" || step.stepType === "boss_card";

        if (isTeach) {
          const cited = extractCitedPageNumbers(
            [step.title, step.bodyMarkdown, step.workedExample, step.keyTakeaway].join("\n"),
            totalPages,
          );
          for (const p of cited) {
            coveredPages.add(p);
          }
        }

        for (const pageNumber of coveredPages) {
          let item = coverageMap.get(pageNumber);
          if (!item) {
            item = {
              pageNumber,
              teachSteps: [],
              checkSteps: [],
              lessons: [],
              totalCount: 0,
            };
            coverageMap.set(pageNumber, item);
          }

          if (isTeach && !item.teachSteps.some((s) => s.id === step.id)) {
            item.teachSteps.push(step);
          } else if (isCheck && !item.checkSteps.some((s) => s.id === step.id)) {
            item.checkSteps.push(step);
          }

          if (!item.lessons.some((l) => l.id === lesson.id)) {
            item.lessons.push(lesson);
          }

          item.totalCount = item.teachSteps.length + item.checkSteps.length;
        }
      }
    }
  }

  return coverageMap;
}
