export interface OverlayScopeProgress {
  totalCards: number;
  dueCards: number;
  completedCards: number;
  halfClearedCards?: number;
  masteredCards: number;
  reviewedDistinctToday: number;
  reviewAttemptsToday: number;
}

export interface OverlayCurriculumProgressInfo {
  currentLessonNum: number;
  completedLessons: number;
  totalLessons: number;
}

export interface OverlayProgressInput {
  isEn: boolean;
  overlayStudyMode: "static" | "mixed" | "dynamic" | "learn";
  sessionGoal: number;
  sessionReviewedCount: number;
  dueQueueLength: number;
  scopeProgress: OverlayScopeProgress | null;
  curriculumProgress?: OverlayCurriculumProgressInfo | null;
}

export interface OverlayProgressDisplay {
  /** Compact header pill text (e.g., "89/395", "本轮 12/30", "第 92/96 课") */
  badgeText: string;
  /** Monotonic 0..100 progress bar percentage */
  progressPct: number;
  /** Full detail string shown on hover tooltip */
  tooltipText: string;
  /** Compact status line shown in collapsed capsule */
  capsuleSubtext: string;
}

export function computeOverlayProgressDisplay(
  input: OverlayProgressInput,
): OverlayProgressDisplay {
  const {
    isEn,
    overlayStudyMode,
    sessionGoal,
    sessionReviewedCount,
    dueQueueLength,
    scopeProgress,
    curriculumProgress,
  } = input;

  // Priority 1: Curriculum / Learn-From-Scratch lesson progress
  if (curriculumProgress && curriculumProgress.totalLessons > 0) {
    const total = Math.max(1, curriculumProgress.totalLessons);
    const completed = Math.max(0, Math.min(total, curriculumProgress.completedLessons));
    const current = Math.max(1, Math.min(total, curriculumProgress.currentLessonNum));
    const pct = Math.min(100, Math.round((completed / total) * 100));
    return {
      badgeText: isEn ? `Lesson ${current}/${total}` : `第 ${current}/${total} 课`,
      progressPct: pct,
      tooltipText: isEn
        ? `Completed ${completed}/${total} lessons (${pct}%)`
        : `已完成 ${completed}/${total} 节微课（${pct}%）`,
      capsuleSubtext: isEn
        ? `Lesson ${current}/${total} · ${completed} done`
        : `第 ${current}/${total} 课 · 已完成 ${completed} 节`,
    };
  }

  // Priority 2: Pure Dynamic Variant mode (generated on-the-fly from buffer)
  if (overlayStudyMode === "dynamic") {
    const done = Math.max(0, sessionReviewedCount);
    const buf = Math.max(0, dueQueueLength);
    if (sessionGoal > 0) {
      const pct = Math.min(100, Math.round((done / sessionGoal) * 100));
      return {
        badgeText: isEn ? `${done}/${sessionGoal}` : `本轮 ${done}/${sessionGoal}`,
        progressPct: pct,
        tooltipText: isEn
          ? `Session target ${done}/${sessionGoal} · Dynamic buffer ${buf}`
          : `本轮目标 ${done}/${sessionGoal} 题 · 动态缓冲 ${buf} 题`,
        capsuleSubtext: isEn
          ? `Session ${done}/${sessionGoal} · Buf ${buf}`
          : `本轮 ${done}/${sessionGoal} · 缓冲 ${buf}`,
      };
    }
    const pct = done + buf > 0 ? Math.min(100, Math.round((done / (done + buf)) * 100)) : 0;
    return {
      badgeText: isEn ? `Done ${done} · Buf ${buf}` : `已刷 ${done} · 缓冲 ${buf}`,
      progressPct: pct,
      tooltipText: isEn
        ? `Dynamic variants passed: ${done} · Ready buffer: ${buf}`
        : `动态变式已通过 ${done} 题 · 待出题缓冲 ${buf} 题`,
      capsuleSubtext: isEn ? `Dynamic · Buf ${buf}` : `动态变式 · 缓冲 ${buf} 题`,
    };
  }

  // Priority 3: Explicit Session Goal (> 0)
  if (sessionGoal > 0) {
    const done = Math.max(0, sessionReviewedCount);
    const pct = Math.min(100, Math.round((done / sessionGoal) * 100));
    const dueLeft = scopeProgress ? scopeProgress.dueCards : dueQueueLength;
    const totalScope = scopeProgress ? scopeProgress.totalCards : dueQueueLength;
    const completedScope = scopeProgress ? scopeProgress.completedCards : 0;
    return {
      badgeText: isEn ? `${done}/${sessionGoal}` : `本轮 ${done}/${sessionGoal}`,
      progressPct: pct,
      tooltipText: isEn
        ? `Session goal ${done}/${sessionGoal} (passed) · Scope progress ${completedScope}/${totalScope} · ${dueLeft} due`
        : `本轮目标 ${done}/${sessionGoal}（仅计通过）· 范围进度 ${completedScope}/${totalScope} · 待复习 ${dueLeft} 张`,
      capsuleSubtext: isEn
        ? `Session ${done}/${sessionGoal} · ${dueLeft} due`
        : `本轮 ${done}/${sessionGoal} · 剩 ${dueLeft} 题`,
    };
  }

  // Priority 4: Scoped Review Progress (cleared unique cards / total unique cards in active deck+filter)
  if (scopeProgress && scopeProgress.totalCards > 0) {
    const total = scopeProgress.totalCards;
    const due = Math.max(0, Math.min(total, scopeProgress.dueCards));
    const halfCleared = Math.max(0, scopeProgress.halfClearedCards ?? 0);
    const fullCleared = Math.max(0, total - due - halfCleared);
    const effectiveCleared = Math.min(total, fullCleared + halfCleared * 0.5);
    const clearedLabel = Number.isInteger(effectiveCleared)
      ? String(effectiveCleared)
      : effectiveCleared.toFixed(1);
    const pct = Math.min(100, Math.round((effectiveCleared / total) * 100));
    const halfSuffixEn = halfCleared > 0 ? ` (${halfCleared} ½-blitz)` : "";
    const halfSuffixZh = halfCleared > 0 ? `（含 ${halfCleared} 张 ½ 极速半进度）` : "";
    return {
      badgeText: `${clearedLabel}/${total}`,
      progressPct: pct,
      tooltipText: isEn
        ? `Cleared ${clearedLabel}/${total} cards${halfSuffixEn} (${pct}%) · ${due} due · Today ${scopeProgress.reviewedDistinctToday} unique (${scopeProgress.reviewAttemptsToday} attempts) · Mastered ${scopeProgress.masteredCards}`
        : `当前范围已清账 ${clearedLabel}/${total} 张${halfSuffixZh}（${pct}%）· 待复习 ${due} 张 · 今日已刷 ${scopeProgress.reviewedDistinctToday} 张（${scopeProgress.reviewAttemptsToday} 次）· 已掌握 ${scopeProgress.masteredCards} 张`,
      capsuleSubtext: isEn
        ? `${clearedLabel}/${total} · ${due} due`
        : `已完成 ${clearedLabel}/${total} · 剩 ${due} 题`,
    };
  }

  // Fallback when scopeProgress is not yet loaded or empty
  const due = Math.max(0, dueQueueLength);
  return {
    badgeText: isEn ? `${due} due` : `剩 ${due} 题`,
    progressPct: due === 0 ? 100 : 0,
    tooltipText: isEn ? `${due} cards due in queue` : `当前队列待复习 ${due} 题`,
    capsuleSubtext: isEn ? `${due} due` : `待复习 ${due} 题`,
  };
}
