import { useAttempt, elapsed } from "../../shared/study/activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  History,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Target,
  Trash2,
  XCircle,
} from "lucide-react";
import { RichText } from "../../shared/components/RichText";
import { PaginationBar, usePagination } from "../../shared/components/PaginationBar";
import {
  ensureDynamicBuffer,
  generateImmediateQuestionForUnit,
  getDailyGeneratedCount,
} from "../../shared/dynamic/bufferManager";
import {
  evaluateDynamicAttempt,
  parseDimensionStats,
  type MasteryEvaluationResult,
} from "../../shared/dynamic/masteryEngine";
import { formatIntervalPreview, Rating, type Grade } from "../../shared/fsrs/scheduler";
import { subscribeDataChanged, upsertCard } from "../../shared/ipc/db";
import { getPageImageDataUrl } from "../../shared/ipc/documents";
import {
  ALL_PROBE_ANGLES,
  clearBufferedQuestions,
  discardBufferedQuestion,
  getDynamicStatsSummary,
  listBufferedQuestions,
  listDynamicAttempts,
  listKnowledgeUnits,
  loadDynamicQuizSettings,
  resetDynamicMastery,
  saveDynamicQuizSettings,
  submitDynamicAttempt,
  subscribeDynamicSettingsChanged,
  type BufferedQuestionRecord,
  type DynamicAttemptRecord,
  type DynamicQuizSettings,
  type DynamicStatsSummary,
  type KnowledgeUnitRecord,
  type MasteryLevel,
  type ProbeAngle,
} from "../../shared/ipc/dynamic";
import type { DeckRecord } from "../../shared/types";
import { createOptionOrder, type AnswerConfidence } from "../../shared/utils/mcq";

interface DynamicQuizPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onRefreshAll: () => Promise<void>;
}

type SubView = "quiz" | "matrix";
type MasteryFilter = "all" | MasteryLevel;

const MASTERY_STYLE_MAP: Record<
  MasteryLevel,
  { colorClass: string; badgeStyle: string }
> = {
  mastered: {
    colorClass: "text-[var(--ps-positive)]",
    badgeStyle:
      "border-[var(--ps-positive)]/35 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]",
  },
  verified: {
    colorClass: "text-[var(--ps-info)]",
    badgeStyle:
      "border-[var(--ps-info)]/35 bg-[var(--ps-info-soft)] text-[var(--ps-info)]",
  },
  developing: {
    colorClass: "text-[var(--ps-accent)]",
    badgeStyle:
      "border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]",
  },
  fragile: {
    colorClass: "text-[var(--ps-warning)]",
    badgeStyle:
      "border-[var(--ps-warning)]/35 bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]",
  },
  unseen: {
    colorClass: "text-[var(--ps-text-muted)]",
    badgeStyle:
      "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text-muted)]",
  },
};

export function DynamicQuizPage({
  decks,
  selectedDeckId,
  onRefreshAll,
}: DynamicQuizPageProps) {
  const { t } = useTranslation();

  const [deckId, setDeckId] = useState<string>(selectedDeckId || "all");
  const [subView, setSubView] = useState<SubView>("quiz");
  const [settings, setSettings] = useState<DynamicQuizSettings>(loadDynamicQuizSettings);
  const [units, setUnits] = useState<KnowledgeUnitRecord[]>([]);
  const [buffer, setBuffer] = useState<BufferedQuestionRecord[]>([]);
  const [summary, setSummary] = useState<DynamicStatsSummary>({
    totalUnits: 0,
    masteredUnits: 0,
    verifiedUnits: 0,
    developingUnits: 0,
    fragileUnits: 0,
    unseenUnits: 0,
    readyBufferCount: 0,
    attemptsToday: 0,
  });

  const [activeQuestion, setActiveQuestion] = useState<BufferedQuestionRecord | null>(null);
  const [optionOrder, setOptionOrder] = useState<number[]>([]);
  const [confidence, setConfidence] = useState<AnswerConfidence>("confident");
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [lastEval, setLastEval] = useState<{
    prevLevel: MasteryLevel;
    result: MasteryEvaluationResult;
    isCorrect: boolean;
  } | null>(null);

  const [savedStaticId, setSavedStaticId] = useState<string | null>(null);
  const [peekImgUrl, setPeekImgUrl] = useState<string | null>(null);
  const [showPeek, setShowPeek] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [reprobing, setReprobing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Matrix view states
  const [masteryFilter, setMasteryFilter] = useState<MasteryFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedKpKey, setExpandedKpKey] = useState<string | null>(null);
  const [kpHistory, setKpHistory] = useState<DynamicAttemptRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const activeDeckIds = useMemo(
    () => (deckId && deckId !== "all" ? [deckId] : []),
    [deckId],
  );
  const activeQuestionIdRef = useRef<string | null>(null);

  const resetQuestionUi = useCallback((nextQ: BufferedQuestionRecord | null) => {
    activeQuestionIdRef.current = nextQ?.id ?? null;
    setActiveQuestion(nextQ);
    setOptionOrder(
      nextQ?.cardType === "mcq" && nextQ.options?.length
        ? createOptionOrder(nextQ.options.length)
        : [],
    );
    setSelectedOption(null);
    setRevealed(false);
    setLastEval(null);
    setConfidence("confident");

    setSavedStaticId(null);
    setShowPeek(false);
    setPeekImgUrl(null);
  }, []);

  const refreshState = useCallback(
    async (opts?: { autoPrefetch?: boolean; keepCurrent?: boolean }) => {
      const [u, b, s] = await Promise.all([
        listKnowledgeUnits(activeDeckIds),
        listBufferedQuestions({ deckIds: activeDeckIds }),
        getDynamicStatsSummary(activeDeckIds),
      ]);
      setUnits(u);
      setBuffer(b);
      setSummary(s);

      if (!opts?.keepCurrent || !activeQuestionIdRef.current) {
        const pinned = activeQuestionIdRef.current
          ? b.find((q) => q.id === activeQuestionIdRef.current)
          : undefined;
        if (!pinned) {
          resetQuestionUi(b[0] ?? null);
        }
      }

      if (opts?.autoPrefetch && b.length < Math.max(2, Math.ceil(settings.targetBufferSize * 0.6))) {
        setGenerating(true);
        const res = await ensureDynamicBuffer({ deckIds: activeDeckIds });
        setGenerating(false);
        if (res.error) {
          setErrorMsg(res.error);
        } else if (res.skippedReason && b.length === 0) {
          setNoticeMsg(res.skippedReason);
        } else if (res.generated > 0) {
          setErrorMsg(null);
          const [b2, s2] = await Promise.all([
            listBufferedQuestions({ deckIds: activeDeckIds }),
            getDynamicStatsSummary(activeDeckIds),
          ]);
          setBuffer(b2);
          setSummary(s2);
          if (!activeQuestionIdRef.current && b2.length > 0) {
            resetQuestionUi(b2[0]);
          }
        }
      }
    },
    [activeDeckIds, resetQuestionUi, settings.targetBufferSize],
  );

  useEffect(() => {
    setErrorMsg(null);
    setNoticeMsg(null);
    activeQuestionIdRef.current = null;
    void refreshState({ autoPrefetch: false, keepCurrent: false });
  }, [deckId]);

  useEffect(() => {
    let cancelled = false;
    let unlistenData: (() => void) | undefined;
    let unlistenSettings: (() => void) | undefined;

    void subscribeDataChanged(() => {
      if (!cancelled) {
        void refreshState({ autoPrefetch: false, keepCurrent: true });
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenData = fn;
    });

    void subscribeDynamicSettingsChanged((next) => {
      if (!cancelled) setSettings(next);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSettings = fn;
    });

    return () => {
      cancelled = true;
      unlistenData?.();
      unlistenSettings?.();
    };
  }, [refreshState]);

  const currentUnit = useMemo(() => {
    if (!activeQuestion) return null;
    return (
      units.find(
        (u) => u.deckId === activeQuestion.deckId && u.kpId === activeQuestion.kpId,
      ) ?? null
    );
  }, [activeQuestion, units]);

  const handleToggleAngle = async (angle: ProbeAngle) => {
    const exists = settings.enabledAngles.includes(angle);
    if (exists && settings.enabledAngles.length <= 1) return;
    const nextAngles = exists
      ? settings.enabledAngles.filter((a) => a !== angle)
      : [...settings.enabledAngles, angle];
    const saved = await saveDynamicQuizSettings({
      ...settings,
      enabledAngles: nextAngles,
    });
    setSettings(saved);
  };

  const handleManualPrefetch = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setGenerating(true);
    const res = await ensureDynamicBuffer({ deckIds: activeDeckIds, force: true });
    setGenerating(false);
    if (res.error) {
      setErrorMsg(res.error);
    } else if (res.skippedReason) {
      setNoticeMsg(res.skippedReason);
    } else {
      setNoticeMsg(
        t("dynamicQuizPage.prefetchedNotice", {
          generated: res.generated,
          readyCount: res.readyCount,
        }),
      );
      await refreshState({ autoPrefetch: false, keepCurrent: Boolean(activeQuestion) });
    }
  };

  const handleClearBuffer = async () => {
    const cleared = await clearBufferedQuestions(activeDeckIds);
    activeQuestionIdRef.current = null;
    resetQuestionUi(null);
    setNoticeMsg(t("dynamicQuizPage.clearedBufferNotice", { count: cleared }));
    await refreshState({ autoPrefetch: false, keepCurrent: false });
  };

  const watch = useAttempt(activeQuestion?.id);
  const commitAttempt = useCallback(
    async (params: {
      isCorrect: boolean;
      userChoice: number | null;
      gradeOverride?: Grade;
    }) => {
      if (!activeQuestion || !currentUnit) return;
      const deck = decks.find((d) => d.id === activeQuestion.deckId);
      const trace=watch.current.sample(activeQuestion.id,"dynamic",params.isCorrect);
      const elapsedMs=elapsed(trace);
      const diagnosedGap = !params.isCorrect
        ? activeQuestion.trapAnalysis ||
          (activeQuestion.cardType === "mcq" &&
          params.userChoice !== null &&
          activeQuestion.options?.[params.userChoice]
            ? t("dynamicQuizPage.wrongChoiceGap", {
                option: activeQuestion.options[params.userChoice],
              })
            : activeQuestion.scenarioTag)
        : "";

      const evalRes = evaluateDynamicAttempt({
        unit: currentUnit,
        deck,
        probeAngle: activeQuestion.probeAngle,
        scenarioTag: activeQuestion.scenarioTag,
        stemSummary: activeQuestion.question,
        isCorrect: params.isCorrect,
        confidence,
        gradeOverride: params.gradeOverride,
        diagnosedGap,
        elapsedMs,
        enabledAngles: settings.enabledAngles,
      });

      setLastEval({
        prevLevel: currentUnit.masteryLevel,
        result: evalRes,
        isCorrect: params.isCorrect,
      });

      await submitDynamicAttempt({
        trace,
        bufferId: activeQuestion.id,
        deckId: activeQuestion.deckId,
        kpId: activeQuestion.kpId,
        probeAngle: activeQuestion.probeAngle,
        scenarioTag: activeQuestion.scenarioTag,
        cardType: activeQuestion.cardType,
        question: activeQuestion.question,
        options: activeQuestion.options,
        correctOptionIndex: activeQuestion.correctOptionIndex,
        clozeAnswer: activeQuestion.clozeAnswer,
        explanation: activeQuestion.explanation,
        userChoice: params.userChoice,
        isCorrect: params.isCorrect,
        confidence,
        rating: evalRes.rating,
        diagnosedGap,
        elapsedMs,
        surface: "main",
        fsrsState: evalRes.fsrsState,
        dueAt: evalRes.dueAt,
        stability: evalRes.stability,
        difficulty: evalRes.difficulty,
        elapsedDays: evalRes.elapsedDays,
        scheduledDays: evalRes.scheduledDays,
        learningSteps: evalRes.learningSteps,
        reps: evalRes.reps,
        lapses: evalRes.lapses,
        lastReview: evalRes.lastReview,
        masteryLevel: evalRes.masteryLevel,
        masteryScore: evalRes.masteryScore,
        dimensionStatsJson: JSON.stringify(evalRes.dimensionStats),
        recentScenariosJson: JSON.stringify(evalRes.recentScenarios),
        weakAnglesJson: JSON.stringify(evalRes.weakAngles),
        misconceptionsJson: JSON.stringify(evalRes.misconceptions),
      });

      // Quietly replenish buffer in background while user reads explanation
      void ensureDynamicBuffer({ deckIds: activeDeckIds });
      void onRefreshAll();
    },
    [
      activeQuestion,
      currentUnit,
      decks,
      watch,
      confidence,
      settings.enabledAngles,
      activeDeckIds,
      onRefreshAll,
      t,
    ],
  );

  const handleChooseMcq = useCallback(
    (dispIdx: number) => {
      if (!activeQuestion || activeQuestion.cardType !== "mcq" || revealed) return;
      const origIdx = optionOrder[dispIdx] ?? dispIdx;
      setSelectedOption(origIdx);
      setRevealed(true);
      const isCorrect = origIdx === activeQuestion.correctOptionIndex;
      void commitAttempt({ isCorrect, userChoice: origIdx });
    },
    [activeQuestion, revealed, optionOrder, commitAttempt],
  );

  const handleGradeCloze = useCallback(
    (grade: Grade) => {
      if (!activeQuestion || activeQuestion.cardType !== "cloze" || !revealed || lastEval) return;
      const isCorrect = grade !== Rating.Again;
      void commitAttempt({ isCorrect, userChoice: null, gradeOverride: grade });
    },
    [activeQuestion, revealed, lastEval, commitAttempt],
  );

  const handleNextQuestion = useCallback(async () => {
    const nextReady = await listBufferedQuestions({ deckIds: activeDeckIds });
    setBuffer(nextReady);
    const next = nextReady.find((q) => q.id !== activeQuestion?.id) ?? nextReady[0] ?? null;
    resetQuestionUi(next);
    if (!next) {
      await refreshState({ autoPrefetch: true, keepCurrent: false });
    }
  }, [activeDeckIds, activeQuestion?.id, resetQuestionUi, refreshState]);

  const handleSkipQuestion = async () => {
    if (!activeQuestion) return;
    await discardBufferedQuestion(activeQuestion.id);
    await handleNextQuestion();
  };

  const handleReprobeCurrentKp = async (targetUnit?: KnowledgeUnitRecord, avoidAngle?: ProbeAngle) => {
    const u = targetUnit ?? currentUnit;
    if (!u) return;
    setErrorMsg(null);
    setReprobing(true);
    try {
      // Refresh unit so latest attempt's scenario is in recentScenarios blacklist
      const freshUnits = await listKnowledgeUnits([u.deckId]);
      const latest = freshUnits.find((x) => x.kpId === u.kpId) ?? u;
      const freshQ = await generateImmediateQuestionForUnit({
        unit: latest,
        avoidAngle: avoidAngle ?? activeQuestion?.probeAngle,
      });
      setSubView("quiz");
      resetQuestionUi(freshQ);
      await refreshState({ autoPrefetch: false, keepCurrent: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setReprobing(false);
    }
  };

  const handleSaveAsStaticCard = async () => {
    if (!activeQuestion || savedStaticId === activeQuestion.id) return;
    await upsertCard({
      knowledgePointId: activeQuestion.kpId,
      deckId: activeQuestion.deckId,
      documentId: activeQuestion.documentId,
      cardType: activeQuestion.cardType,
      pageNumber: activeQuestion.pageNumber,
      sourceTitle: activeQuestion.sourceTitle || "Dynamic AI",
      question: activeQuestion.question,
      clozeAnswer: activeQuestion.clozeAnswer,
      options: activeQuestion.options,
      correctOptionIndex: activeQuestion.correctOptionIndex,
      explanation: activeQuestion.trapAnalysis
        ? t("dynamicQuizPage.explanationWithTrap", {
            explanation: activeQuestion.explanation,
            trap: activeQuestion.trapAnalysis,
          })
        : activeQuestion.explanation,
      speechQuestion: activeQuestion.speechQuestion,
      speechAnswer: activeQuestion.speechAnswer,
      importance: currentUnit?.importance ?? 2,
    });
    setSavedStaticId(activeQuestion.id);
    await onRefreshAll();
  };

  const handleTogglePeek = async () => {
    if (!activeQuestion?.documentId) return;
    if (showPeek) {
      setShowPeek(false);
      return;
    }
    const url = await getPageImageDataUrl(activeQuestion.documentId, activeQuestion.pageNumber);
    setPeekImgUrl(url);
    setShowPeek(true);
  };

  const handleExpandHistory = async (unit: KnowledgeUnitRecord) => {
    const key = `${unit.deckId}::${unit.kpId}`;
    if (expandedKpKey === key) {
      setExpandedKpKey(null);
      return;
    }
    setExpandedKpKey(key);
    setLoadingHistory(true);
    const logs = await listDynamicAttempts({
      deckId: unit.deckId,
      kpId: unit.kpId,
      limit: 20,
    });
    setKpHistory(logs);
    setLoadingHistory(false);
  };

  const handleResetDynamic = async () => {
    await resetDynamicMastery(deckId === "all" ? undefined : deckId);
    setConfirmReset(false);
    activeQuestionIdRef.current = null;
    resetQuestionUi(null);
    await refreshState({ autoPrefetch: false, keepCurrent: false });
    setNoticeMsg(t("dynamicQuizPage.resetMasteryNotice"));
  };

  // Keyboard shortcuts in Quiz view
  useEffect(() => {
    if (subView !== "quiz" || !activeQuestion) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (activeQuestion.cardType === "mcq" && !revealed && activeQuestion.options?.length) {
        const keyMap: Record<string, number> = {
          "1": 0, "2": 1, "3": 2, "4": 3,
          a: 0, b: 1, c: 2, d: 3,
          A: 0, B: 1, C: 2, D: 3,
        };
        const idx = keyMap[e.key];
        if (idx !== undefined && idx < activeQuestion.options.length) {
          e.preventDefault();
          handleChooseMcq(idx);
        }
      } else if (activeQuestion.cardType === "cloze" && !revealed && e.key === " ") {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && lastEval && (e.key === "Enter" || e.key === "ArrowRight")) {
        e.preventDefault();
        void handleNextQuestion();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [subView, activeQuestion, revealed, lastEval, handleChooseMcq, handleNextQuestion]);

  const filteredUnits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return units
      .filter((u) => !u.suspended)
      .filter((u) => (masteryFilter === "all" ? true : u.masteryLevel === masteryFilter))
      .filter((u) =>
        !q
          ? true
          : u.title.toLowerCase().includes(q) ||
            u.summary.toLowerCase().includes(q) ||
            u.sourceTitle.toLowerCase().includes(q),
      )
      .sort((a, b) => {
        const order: Record<MasteryLevel, number> = {
          fragile: 0,
          developing: 1,
          unseen: 2,
          verified: 3,
          mastered: 4,
        };
        const diff = (order[a.masteryLevel] ?? 2) - (order[b.masteryLevel] ?? 2);
        if (diff !== 0) return diff;
        return a.masteryScore - b.masteryScore;
      });
  }, [units, masteryFilter, searchQuery]);

  const dailyUsed = getDailyGeneratedCount();
  const paginatedUnits = usePagination(filteredUnits, 15);
  const unitDims = currentUnit ? parseDimensionStats(currentUnit.dimensionStatsJson) : null;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 pb-4"
        style={{ borderBottom: "1px solid var(--ps-hairline)" }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={deckId}
            onChange={(e) => setDeckId(e.target.value)}
            className="h-8 rounded-md border px-2.5 text-xs focus-visible:outline-none"
            style={{
              borderColor: "var(--ps-hairline)",
              backgroundColor: "var(--ps-card)",
              color: "var(--ps-text)",
            }}
          >
            <option value="all">{t("dynamicQuizPage.allDecks")}</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <div
            className="inline-flex rounded-md border p-0.5 text-xs"
            style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-card)" }}
          >
            <button
              type="button"
              onClick={() => setSubView("quiz")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                subView === "quiz"
                  ? "bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                  : "text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t("dynamicQuizPage.tabLiveQuiz")}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView("matrix")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                subView === "matrix"
                  ? "bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                  : "text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{t("dynamicQuizPage.tabMasteryMatrix")}</span>
              <span className="font-mono text-[10px] tabular-nums opacity-75">
                {summary.totalUnits}
              </span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-mono tabular-nums"
            style={{
              borderColor: "var(--ps-hairline)",
              color: "var(--ps-text-secondary)",
            }}
            title={t("dynamicQuizPage.bufferTooltip")}
          >
            <span>
              {t("dynamicQuizPage.bufferLabel")} {buffer.length}/{settings.targetBufferSize}
            </span>
            <span className="opacity-40">·</span>
            <span>
              {t("dynamicQuizPage.todayLabel")} {dailyUsed}
              {settings.dailyGenerationLimit > 0 ? `/${settings.dailyGenerationLimit}` : ""}
            </span>
          </span>

          <button
            type="button"
            disabled={generating}
            onClick={() => void handleManualPrefetch()}
            className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{t("dynamicQuizPage.prefetchBtn")}</span>
          </button>

          {buffer.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearBuffer()}
              className="ps-btn-secondary flex h-8 items-center gap-1 rounded-md px-2 text-xs"
              title={t("dynamicQuizPage.clearBufferTitle")}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Probe Angle Filter Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span style={{ color: "var(--ps-text-muted)" }}>
            {t("dynamicQuizPage.probeAnglesLabel")}
          </span>
          {ALL_PROBE_ANGLES.map((angle) => {
            const active = settings.enabledAngles.includes(angle);
            return (
              <button
                key={angle}
                type="button"
                onClick={() => void handleToggleAngle(angle)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? "border-[var(--ps-accent)]/50 bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                    : "border-[var(--ps-hairline-strong)] text-[var(--ps-text-muted)] hover:text-[var(--ps-text-secondary)]"
                }`}
              >
                {t(`dynamicQuizPage.probeAngles.${angle}`)}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
          <span>
            {t("dynamicQuizPage.masteredShort")}{" "}
            <strong className="font-mono text-[var(--ps-positive)]">
              {summary.masteredUnits}/{summary.totalUnits}
            </strong>
          </span>
          <span>
            {t("dynamicQuizPage.fragileShort")}{" "}
            <strong className="font-mono text-[var(--ps-warning)]">{summary.fragileUnits}</strong>
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-md border border-[var(--ps-negative)]/35 bg-[var(--ps-negative-soft)] px-3.5 py-2.5 text-xs text-[var(--ps-negative)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-negative)]" />
          <div className="min-w-0 flex-1">{errorMsg}</div>
        </div>
      )}

      {noticeMsg && !errorMsg && (
        <div
          className="rounded-md border px-3.5 py-2 text-xs"
          style={{
            borderColor: "var(--ps-hairline)",
            backgroundColor: "var(--ps-card)",
            color: "var(--ps-text-secondary)",
          }}
        >
          {noticeMsg}
        </div>
      )}

      {/* SUB-VIEW 1: LIVE QUIZ */}
      {subView === "quiz" ? (
        <div className="space-y-5">
          {!activeQuestion ? (
            <div
              className="flex flex-col items-center justify-center rounded-lg border py-14 text-center"
              style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-card)" }}
            >
              {generating || reprobing ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-[var(--ps-accent)]" />
                  <p className="mt-3 text-sm font-medium">
                    {t("dynamicQuizPage.generatingTitle")}
                  </p>
                  <p className="mt-1 text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("dynamicQuizPage.generatingDesc")}
                  </p>
                </>
              ) : (
                <>
                  <Sparkles className="h-6 w-6 text-[var(--ps-accent)]" />
                  <p className="mt-3 text-sm font-medium">
                    {summary.totalUnits === 0
                      ? t("dynamicQuizPage.emptyNoUnits")
                      : t("dynamicQuizPage.emptyBuffer")}
                  </p>
                  <p className="mt-1 max-w-md text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("dynamicQuizPage.emptyDesc")}
                  </p>
                  {summary.totalUnits > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleManualPrefetch()}
                      className="ps-btn-primary mt-4 flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-medium"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{t("dynamicQuizPage.generateNow")}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div
              className="space-y-5 rounded-lg border p-6"
              style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-card)" }}
            >
              {/* Question Header Metadata */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-nowrap items-center gap-2">
                  <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ps-accent)]">
                    {t(`dynamicQuizPage.probeAngles.${activeQuestion.probeAngle}`)}
                  </span>
                  {activeQuestion.scenarioTag && (
                    <span
                      className="truncate rounded-md border px-2 py-0.5 text-[11px]"
                      style={{
                        borderColor: "var(--ps-hairline)",
                        color: "var(--ps-text-secondary)",
                      }}
                    >
                      {activeQuestion.scenarioTag}
                    </span>
                  )}
                  {currentUnit && (
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] tabular-nums ${
                        MASTERY_STYLE_MAP[currentUnit.masteryLevel].badgeStyle
                      }`}
                    >
                      {t(`dynamicQuizPage.masteryLevels.${currentUnit.masteryLevel}`)}{" "}
                      {Math.round(currentUnit.masteryScore)}%
                    </span>
                  )}
                </div>

                {/* 3-Dimension Progress Dots */}
                <div className="flex shrink-0 flex-nowrap items-center gap-3 text-[11px]">
                  {unitDims && (
                    <div
                      className="flex flex-nowrap items-center gap-1.5"
                      title={t("dynamicQuizPage.dimsProgressTitle")}
                    >
                      {ALL_PROBE_ANGLES.map((a) => {
                        const st = unitDims[a];
                        const passed = st.passes >= 1 && st.streak >= 1;
                        const failed = st.lastResult === "fail" || st.lastResult === "guess";
                        return (
                          <span
                            key={a}
                            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                              passed
                                ? "bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
                                : failed
                                  ? "bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]"
                                  : "bg-[var(--ps-raised)] text-[var(--ps-text-muted)]"
                            }`}
                          >
                            <span>{passed ? "●" : failed ? "▲" : "○"}</span>
                            <span>{t(`dynamicQuizPage.probeAngles.${a}`).slice(0, 2)}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {activeQuestion.documentId && (
                    <button
                      type="button"
                      onClick={() => void handleTogglePeek()}
                      className="ps-btn-secondary flex h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded px-2 text-[11px] tabular-nums"
                    >
                      <Eye className="h-3 w-3" />
                      <span>P.{activeQuestion.pageNumber}</span>
                    </button>
                  )}

                  {!revealed && (
                    <button
                      type="button"
                      onClick={() => void handleSkipQuestion()}
                      className="ps-btn-secondary flex h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded px-2 text-[11px]"
                      title={t("dynamicQuizPage.skipTitle")}
                    >
                      <SkipForward className="h-3 w-3" />
                      <span>{t("dynamicQuizPage.skipBtn")}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Source KP Subtitle */}
              {currentUnit && (
                <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                  {t("dynamicQuizPage.knowledgePointLabel")}
                  <span style={{ color: "var(--ps-text-secondary)" }}>{currentUnit.title}</span>
                  {activeQuestion.sourceTitle && (
                    <span className="tabular-nums">
                      {" "}
                      · {activeQuestion.sourceTitle} (P.{activeQuestion.pageNumber})
                    </span>
                  )}
                </div>
              )}

              {/* Optional Slide Peek */}
              {showPeek && peekImgUrl && (
                <div className="overflow-hidden rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] p-2">
                  <img
                    src={peekImgUrl}
                    alt={t("dynamicQuizPage.pageAlt", { page: activeQuestion.pageNumber })}
                    className="mx-auto max-h-72 rounded object-contain"
                  />
                </div>
              )}

              {/* Question Stem */}
              <div className="text-[15px] leading-relaxed font-medium">
                <RichText
                  text={activeQuestion.question}
                  revealCloze={activeQuestion.cardType !== "cloze" || revealed}
                />
              </div>

              {/* Confidence Selector (MCQ before reveal) */}
              {activeQuestion.cardType === "mcq" && !revealed && (
                <div className="flex items-center gap-2 text-xs">
                  <span style={{ color: "var(--ps-text-muted)" }}>
                    {t("dynamicQuizPage.confidenceLabel")}
                  </span>
                  {(
                    [
                      ["confident", t("dynamicQuizPage.confidenceConfident")],
                      ["unsure", t("dynamicQuizPage.confidenceUnsure")],
                      ["guess", t("dynamicQuizPage.confidenceGuess")],
                    ] as [AnswerConfidence, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setConfidence(val)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                        confidence === val
                          ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                          : "border-[var(--ps-hairline-strong)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {/* MCQ Options */}
              {activeQuestion.cardType === "mcq" && activeQuestion.options && (
                <div className="space-y-2">
                  {optionOrder.map((origIdx, dispIdx) => {
                    const optText = activeQuestion.options?.[origIdx] ?? "";
                    const isSelected = selectedOption === origIdx;
                    const isCorrectOpt = origIdx === activeQuestion.correctOptionIndex;
                    let optClasses =
                      "border-[var(--ps-hairline-strong)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-raised)]";
                    if (revealed) {
                      if (isCorrectOpt) {
                        optClasses =
                          "border-[var(--ps-positive)]/50 bg-[var(--ps-positive-soft)] text-[var(--ps-text)]";
                      } else if (isSelected && !isCorrectOpt) {
                        optClasses =
                          "border-[var(--ps-negative)]/50 bg-[var(--ps-negative-soft)] text-[var(--ps-text)]";
                      } else {
                        optClasses = "border-[var(--ps-hairline)] opacity-55";
                      }
                    }

                    return (
                      <button
                        key={`${activeQuestion.id}_${origIdx}`}
                        type="button"
                        disabled={revealed}
                        onClick={() => handleChooseMcq(dispIdx)}
                        className={`flex w-full items-start gap-3 rounded-md border px-3.5 py-2.5 text-left text-sm transition ${optClasses}`}
                      >
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--ps-hairline-strong)] font-mono text-[11px]">
                          {String.fromCharCode(65 + dispIdx)}
                        </span>
                        <span className="min-w-0 flex-1 leading-relaxed">
                          <RichText text={optText} />
                        </span>
                        {revealed && isCorrectOpt && (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-positive)]" />
                        )}
                        {revealed && isSelected && !isCorrectOpt && (
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ps-negative)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Cloze Reveal & Self-Grade */}
              {activeQuestion.cardType === "cloze" && !revealed && (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="ps-btn-primary h-9 rounded-md px-4 text-xs font-medium"
                >
                  {t("dynamicQuizPage.revealAnswer")}
                </button>
              )}

              {activeQuestion.cardType === "cloze" && revealed && !lastEval && (
                <div className="space-y-2">
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("dynamicQuizPage.rateRecall")}
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        [
                          Rating.Again,
                          t("dynamicQuizPage.gradeAgain"),
                          "border-[var(--ps-negative)]/40 bg-[var(--ps-negative-soft)] text-[var(--ps-negative)]",
                        ],
                        [
                          Rating.Hard,
                          t("dynamicQuizPage.gradeHard"),
                          "border-[var(--ps-warning)]/40 bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]",
                        ],
                        [
                          Rating.Good,
                          t("dynamicQuizPage.gradeGood"),
                          "border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]",
                        ],
                        [
                          Rating.Easy,
                          t("dynamicQuizPage.gradeEasy"),
                          "border-[var(--ps-info)]/40 bg-[var(--ps-info-soft)] text-[var(--ps-info)]",
                        ],
                      ] as [Grade, string, string][]
                    ).map(([grade, label, cls]) => (
                      <button
                        key={grade}
                        type="button"
                        onClick={() => handleGradeCloze(grade)}
                        className={`h-9 rounded-md border text-xs font-medium transition hover:brightness-110 ${cls}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Explanation + Trap Analysis + Mastery Delta */}
              {revealed && (
                <div
                  className="space-y-3 pt-4"
                  style={{ borderTop: "1px solid var(--ps-hairline)" }}
                >
                  {activeQuestion.explanation && (
                    <div className="text-xs leading-relaxed" style={{ color: "var(--ps-text-secondary)" }}>
                      <strong className="mr-1.5" style={{ color: "var(--ps-text)" }}>
                        {t("dynamicQuizPage.explanationLabel")}
                      </strong>
                      <RichText text={activeQuestion.explanation} />
                    </div>
                  )}

                  {activeQuestion.trapAnalysis && (
                    <div className="rounded-md border border-[var(--ps-warning)]/30 bg-[var(--ps-warning-soft)] px-3 py-2 text-xs text-[var(--ps-text)]">
                      <strong className="mr-1.5 text-[var(--ps-warning)]">
                        {t("dynamicQuizPage.trapAnalysisLabel")}
                      </strong>
                      <RichText text={activeQuestion.trapAnalysis} />
                    </div>
                  )}

                  {lastEval && (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                      style={{
                        borderColor: "var(--ps-hairline)",
                        backgroundColor: "var(--ps-raised)",
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span style={{ color: "var(--ps-text-muted)" }}>
                          {t("dynamicQuizPage.kpMasteryLabel")}
                        </span>
                        <span className={MASTERY_STYLE_MAP[lastEval.prevLevel].colorClass}>
                          {t(`dynamicQuizPage.masteryLevels.${lastEval.prevLevel}`)}
                        </span>
                        <span>→</span>
                        <span
                          className={`font-medium tabular-nums ${
                            MASTERY_STYLE_MAP[lastEval.result.masteryLevel].colorClass
                          }`}
                        >
                          {t(`dynamicQuizPage.masteryLevels.${lastEval.result.masteryLevel}`)} (
                          {lastEval.result.masteryScore}%)
                        </span>
                        <span style={{ color: "var(--ps-text-muted)" }}>
                          · {t("dynamicQuizPage.nextDueLabel")}
                          <strong className="font-mono tabular-nums">
                            {formatIntervalPreview(new Date(lastEval.result.dueAt))}
                          </strong>
                        </span>
                        {lastEval.result.intervalCappedByGate && (
                          <span className="rounded bg-[var(--ps-accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--ps-accent)]">
                            {t("dynamicQuizPage.gatedBadge")}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Post-answer Action Buttons */}
                  {lastEval && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={reprobing}
                          onClick={() => void handleReprobeCurrentKp()}
                          className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-md px-3 text-xs"
                        >
                          {reprobing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Target className="h-3.5 w-3.5" />
                          )}
                          <span>{t("dynamicQuizPage.reprobeBtn")}</span>
                        </button>

                        <button
                          type="button"
                          disabled={savedStaticId === activeQuestion.id}
                          onClick={() => void handleSaveAsStaticCard()}
                          className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-md px-3 text-xs"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          <span>
                            {savedStaticId === activeQuestion.id
                              ? t("dynamicQuizPage.savedStatic")
                              : t("dynamicQuizPage.saveStatic")}
                          </span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleNextQuestion()}
                        className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-medium"
                      >
                        <span>{t("dynamicQuizPage.nextBtn")}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* SUB-VIEW 2: MASTERY MATRIX */
        <div className="space-y-5">
          {/* 4-column summary strip */}
          <div
            className="grid grid-cols-4 divide-x py-4"
            style={{
              borderTop: "1px solid var(--ps-hairline)",
              borderBottom: "1px solid var(--ps-hairline)",
              borderColor: "var(--ps-hairline)",
            }}
          >
            <div className="pr-4">
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {t("dynamicQuizPage.matrixMastered")}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-[var(--ps-positive)]">
                {summary.masteredUnits}
                <span className="ml-1 text-xs text-[var(--ps-text-muted)]">
                  / {summary.totalUnits}
                </span>
              </div>
            </div>
            <div className="px-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {t("dynamicQuizPage.matrixVerifiedDeveloping")}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-[var(--ps-info)]">
                {summary.verifiedUnits + summary.developingUnits}
              </div>
            </div>
            <div className="px-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {t("dynamicQuizPage.matrixFragile")}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-[var(--ps-warning)]">
                {summary.fragileUnits}
              </div>
            </div>
            <div className="pl-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {t("dynamicQuizPage.matrixAttemptsToday")}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums">
                {summary.attemptsToday}
              </div>
            </div>
          </div>

          {/* Filters + Search + Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", t("dynamicQuizPage.filterAll")],
                  ["fragile", t("dynamicQuizPage.filterFragile")],
                  ["developing", t("dynamicQuizPage.filterDeveloping")],
                  ["verified", t("dynamicQuizPage.filterVerified")],
                  ["mastered", t("dynamicQuizPage.filterMastered")],
                  ["unseen", t("dynamicQuizPage.filterUnseen")],
                ] as [MasteryFilter, string][]
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setMasteryFilter(f)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition ${
                    masteryFilter === f
                      ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                      : "border-[var(--ps-hairline-strong)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("dynamicQuizPage.searchPlaceholder")}
                className="h-8 w-44 rounded-md border px-2.5 text-xs focus-visible:outline-none"
                style={{
                  borderColor: "var(--ps-hairline)",
                  backgroundColor: "var(--ps-card)",
                  color: "var(--ps-text)",
                }}
              />

              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="ps-btn-secondary flex h-8 items-center gap-1 rounded-md px-2.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t("dynamicQuizPage.resetBtn")}</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleResetDynamic()}
                    className="h-7 rounded-md bg-rose-600 px-2.5 text-xs text-white"
                  >
                    {t("dynamicQuizPage.confirmResetBtn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="ps-btn-secondary h-7 rounded-md px-2 text-xs"
                  >
                    {t("dynamicQuizPage.cancelBtn")}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Knowledge Units Table */}
          <div
            className="divide-y rounded-lg border"
            style={{
              borderColor: "var(--ps-hairline)",
              backgroundColor: "var(--ps-card)",
            }}
          >
            {filteredUnits.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: "var(--ps-text-muted)" }}>
                {t("dynamicQuizPage.noMatchingUnits")}
              </div>
            ) : (
              paginatedUnits.pageItems.map((unit) => {
                const key = `${unit.deckId}::${unit.kpId}`;
                const dims = parseDimensionStats(unit.dimensionStatsJson);
                const meta = MASTERY_STYLE_MAP[unit.masteryLevel];
                const isExpanded = expandedKpKey === key;
                const dueMs = new Date(unit.dueAt).getTime();
                const isDueNow = Number.isNaN(dueMs) || dueMs <= Date.now();

                return (
                  <div key={key} style={{ borderColor: "var(--ps-hairline)" }}>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-nowrap items-center gap-2">
                          <span className="min-w-0 truncate text-sm font-medium">{unit.title}</span>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] tabular-nums ${meta.badgeStyle}`}
                          >
                            {t(`dynamicQuizPage.masteryLevels.${unit.masteryLevel}`)}{" "}
                            {Math.round(unit.masteryScore)}%
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono text-[10px] tabular-nums text-[var(--ps-text-muted)]">
                            {unit.priorityTier} · P.{unit.pageNumber}
                          </span>
                        </div>
                        <div
                          className="mt-1 truncate text-xs"
                          style={{ color: "var(--ps-text-muted)" }}
                        >
                          {unit.summary || unit.sourceTitle}
                        </div>
                      </div>

                      {/* 3-Dimension status badges */}
                      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
                        {ALL_PROBE_ANGLES.map((a) => {
                          const st = dims[a];
                          const passed = st.passes >= 1 && st.streak >= 1;
                          const failed = st.lastResult === "fail" || st.lastResult === "guess";
                          return (
                            <span
                              key={a}
                              className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] ${
                                passed
                                  ? "bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
                                  : failed
                                    ? "bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]"
                                    : "bg-[var(--ps-raised)] text-[var(--ps-text-muted)]"
                              }`}
                            >
                              {t(`dynamicQuizPage.probeAngles.${a}`).slice(0, 2)}{" "}
                              {passed ? "✓" : failed ? "!" : "·"}
                            </span>
                          );
                        })}
                      </div>

                      {/* Next due & Actions */}
                      <div className="flex shrink-0 flex-nowrap items-center gap-2">
                        <span
                          className="w-16 shrink-0 whitespace-nowrap text-right font-mono text-[11px] tabular-nums"
                          style={{ color: isDueNow ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                        >
                          {unit.reps === 0
                            ? t("dynamicQuizPage.statusNew")
                            : isDueNow
                              ? t("dynamicQuizPage.statusDue")
                              : formatIntervalPreview(new Date(unit.dueAt))}
                        </span>

                        <button
                          type="button"
                          disabled={reprobing}
                          onClick={() => void handleReprobeCurrentKp(unit)}
                          className="ps-btn-secondary flex h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded px-2 text-[11px]"
                        >
                          <Target className="h-3 w-3" />
                          <span>{t("dynamicQuizPage.drillBtn")}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleExpandHistory(unit)}
                          className="ps-btn-secondary flex h-7 shrink-0 whitespace-nowrap items-center gap-1 rounded px-2 text-[11px] tabular-nums"
                        >
                          <History className="h-3 w-3" />
                          <span>{unit.reps}</span>
                        </button>
                      </div>
                    </div>

                    {/* Expanded History Drawer */}
                    {isExpanded && (
                      <div
                        className="space-y-2 border-t px-4 py-3 text-xs"
                        style={{
                          borderColor: "var(--ps-hairline)",
                          backgroundColor: "var(--ps-raised)",
                        }}
                      >
                        <div className="font-medium" style={{ color: "var(--ps-text-secondary)" }}>
                          {t("dynamicQuizPage.historyTitle")}
                        </div>
                        {loadingHistory ? (
                          <div className="flex items-center gap-1.5 text-[var(--ps-text-secondary)]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>{t("dynamicQuizPage.loading")}</span>
                          </div>
                        ) : kpHistory.length === 0 ? (
                          <div className="text-[var(--ps-text-muted)]">
                            {t("dynamicQuizPage.noAttemptsYet")}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {kpHistory.map((log) => (
                              <div
                                key={log.id}
                                className="rounded border px-3 py-2"
                                style={{
                                  borderColor: "var(--ps-hairline)",
                                  backgroundColor: "var(--ps-card)",
                                }}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex flex-nowrap items-center gap-2">
                                    <span
                                      className={
                                        log.isCorrect
                                          ? "text-[var(--ps-positive)]"
                                          : "text-[var(--ps-negative)]"
                                      }
                                    >
                                      {log.isCorrect ? "✓" : "✗"}
                                    </span>
                                    <span className="shrink-0 whitespace-nowrap font-medium">
                                      {t(`dynamicQuizPage.probeAngles.${log.probeAngle}`)}
                                    </span>
                                    <span className="truncate text-[var(--ps-text-secondary)]">
                                      {log.scenarioTag}
                                    </span>
                                    <span className="shrink-0 whitespace-nowrap text-[var(--ps-text-muted)]">
                                      ({log.confidence})
                                    </span>
                                  </div>
                                  <span className="shrink-0 whitespace-nowrap font-mono text-[10px] tabular-nums text-[var(--ps-text-muted)]">
                                    {new Date(log.answeredAt).toLocaleString()}
                                  </span>
                                </div>
                                <div className="mt-1 text-xs leading-relaxed">
                                  <RichText text={log.question} />
                                </div>
                                {log.diagnosedGap && (
                                  <div className="mt-1 text-[11px] text-[var(--ps-warning)]">
                                    {t("dynamicQuizPage.gapLabel")}
                                    {log.diagnosedGap}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <PaginationBar
            totalItems={paginatedUnits.totalItems}
            page={paginatedUnits.page}
            pageSize={paginatedUnits.pageSize}
            pageSizeOptions={[15, 30, 50]}
            onPageChange={paginatedUnits.setPage}
            onPageSizeChange={paginatedUnits.setPageSize}
          />
        </div>
      )}
    </div>
  );
}
