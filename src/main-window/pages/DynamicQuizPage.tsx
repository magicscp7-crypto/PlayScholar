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
import {
  ensureDynamicBuffer,
  generateImmediateQuestionForUnit,
  getDailyGeneratedCount,
} from "../../shared/dynamic/bufferManager";
import {
  evaluateDynamicAttempt,
  getMasteryLevelMeta,
  getProbeAngleLabel,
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

export function DynamicQuizPage({
  decks,
  selectedDeckId,
  onRefreshAll,
}: DynamicQuizPageProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";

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
  const [questionStartedAt, setQuestionStartedAt] = useState(() => Date.now());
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
    setQuestionStartedAt(Date.now());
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
        isZh
          ? `已预生成 ${res.generated} 道全新情景题（缓冲池就绪 ${res.readyCount} 题）`
          : `Prefetched ${res.generated} fresh questions (${res.readyCount} ready)`,
      );
      await refreshState({ autoPrefetch: false, keepCurrent: Boolean(activeQuestion) });
    }
  };

  const handleClearBuffer = async () => {
    const cleared = await clearBufferedQuestions(activeDeckIds);
    activeQuestionIdRef.current = null;
    resetQuestionUi(null);
    setNoticeMsg(isZh ? `已清空 ${cleared} 道缓冲题目` : `Cleared ${cleared} buffered questions`);
    await refreshState({ autoPrefetch: false, keepCurrent: false });
  };

  const commitAttempt = useCallback(
    async (params: {
      isCorrect: boolean;
      userChoice: number | null;
      gradeOverride?: Grade;
    }) => {
      if (!activeQuestion || !currentUnit) return;
      const deck = decks.find((d) => d.id === activeQuestion.deckId);
      const elapsedMs = Math.max(300, Math.min(300_000, Date.now() - questionStartedAt));
      const diagnosedGap = !params.isCorrect
        ? activeQuestion.trapAnalysis ||
          (activeQuestion.cardType === "mcq" &&
          params.userChoice !== null &&
          activeQuestion.options?.[params.userChoice]
            ? `误选：${activeQuestion.options[params.userChoice]}`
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
      questionStartedAt,
      confidence,
      settings.enabledAngles,
      activeDeckIds,
      onRefreshAll,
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
        ? `${activeQuestion.explanation}｜排雷：${activeQuestion.trapAnalysis}`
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
    setNoticeMsg(isZh ? "已重置动态掌握度与作答记录" : "Dynamic mastery reset");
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
            className="h-8 rounded-md border px-2.5 text-xs focus:outline-none"
            style={{
              borderColor: "var(--ps-hairline)",
              backgroundColor: "var(--ps-card)",
              color: "var(--ps-text)",
            }}
          >
            <option value="all">{isZh ? "全部卡组" : "All Decks"}</option>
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
                  ? "bg-indigo-500/20 text-indigo-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isZh ? "实时考察" : "Live Quiz"}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView("matrix")}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                subView === "matrix"
                  ? "bg-indigo-500/20 text-indigo-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{isZh ? "掌握图谱" : "Mastery Matrix"}</span>
              <span className="font-mono text-[10px] opacity-75">{summary.totalUnits}</span>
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
            title={isZh ? "后台预生成缓冲池就绪题数 / 今日已生成" : "Ready buffer / daily generated"}
          >
            <span>
              {isZh ? "缓冲池" : "Buffer"} {buffer.length}/{settings.targetBufferSize}
            </span>
            <span className="opacity-40">·</span>
            <span>
              {isZh ? "今日" : "Today"} {dailyUsed}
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
            <span>{isZh ? "预生成新题" : "Prefetch"}</span>
          </button>

          {buffer.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearBuffer()}
              className="ps-btn-secondary flex h-8 items-center gap-1 rounded-md px-2 text-xs"
              title={isZh ? "清空当前缓冲池以按最新设置重新出题" : "Clear ready buffer"}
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
            {isZh ? "考察方式：" : "Probe angles:"}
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
                    ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                    : "border-white/10 text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {getProbeAngleLabel(angle, isZh)}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
          <span>
            {isZh ? "真正掌握" : "Mastered"}{" "}
            <strong className="font-mono text-emerald-400">
              {summary.masteredUnits}/{summary.totalUnits}
            </strong>
          </span>
          <span>
            {isZh ? "薄弱" : "Fragile"}{" "}
            <strong className="font-mono text-amber-400">{summary.fragileUnits}</strong>
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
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
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                  <p className="mt-3 text-sm font-medium">
                    {isZh ? "AI 考官正在构建全新情景题..." : "AI examiner is crafting fresh scenarios..."}
                  </p>
                  <p className="mt-1 text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {isZh
                      ? "每次批量生成 3 题存入缓冲池，后续切题将实现零等待"
                      : "Generating a batch into the buffer for instant transitions"}
                  </p>
                </>
              ) : (
                <>
                  <Sparkles className="h-6 w-6 text-indigo-400" />
                  <p className="mt-3 text-sm font-medium">
                    {summary.totalUnits === 0
                      ? isZh
                        ? "当前牌组暂无可用知识点"
                        : "No knowledge units in this deck yet"
                      : isZh
                        ? "缓冲池为空，点击下方立即生成动态考题"
                        : "Buffer is empty — generate fresh dynamic questions"}
                  </p>
                  <p className="mt-1 max-w-md text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {isZh
                      ? "支持课件审计知识点与静态导入卡组，每题结合历史错因生成绝不重复的新情景。"
                      : "Works with both audited courseware KPs and imported static decks."}
                  </p>
                  {summary.totalUnits > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleManualPrefetch()}
                      className="ps-btn-primary mt-4 flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-medium"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{isZh ? "立即出题" : "Generate Questions"}</span>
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
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-indigo-500/35 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                    {getProbeAngleLabel(activeQuestion.probeAngle, isZh)}
                  </span>
                  {activeQuestion.scenarioTag && (
                    <span
                      className="rounded-md border px-2 py-0.5 text-[11px]"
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
                      className={`rounded-md border px-2 py-0.5 text-[11px] ${
                        getMasteryLevelMeta(currentUnit.masteryLevel, isZh).badgeStyle
                      }`}
                    >
                      {getMasteryLevelMeta(currentUnit.masteryLevel, isZh).label}{" "}
                      {Math.round(currentUnit.masteryScore)}%
                    </span>
                  )}
                </div>

                {/* 3-Dimension Progress Dots */}
                <div className="flex items-center gap-3 text-[11px]">
                  {unitDims && (
                    <div className="flex items-center gap-1.5" title={isZh ? "三维考察通关进度" : "3-angle mastery progress"}>
                      {ALL_PROBE_ANGLES.map((a) => {
                        const st = unitDims[a];
                        const passed = st.passes >= 1 && st.streak >= 1;
                        const failed = st.lastResult === "fail" || st.lastResult === "guess";
                        return (
                          <span
                            key={a}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] ${
                              passed
                                ? "bg-emerald-500/15 text-emerald-300"
                                : failed
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-white/5 text-zinc-500"
                            }`}
                          >
                            <span>{passed ? "●" : failed ? "▲" : "○"}</span>
                            <span>{getProbeAngleLabel(a, isZh).slice(0, 2)}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {activeQuestion.documentId && (
                    <button
                      type="button"
                      onClick={() => void handleTogglePeek()}
                      className="ps-btn-secondary flex h-7 items-center gap-1 rounded px-2 text-[11px]"
                    >
                      <Eye className="h-3 w-3" />
                      <span>P.{activeQuestion.pageNumber}</span>
                    </button>
                  )}

                  {!revealed && (
                    <button
                      type="button"
                      onClick={() => void handleSkipQuestion()}
                      className="ps-btn-secondary flex h-7 items-center gap-1 rounded px-2 text-[11px]"
                      title={isZh ? "跳过此题" : "Skip question"}
                    >
                      <SkipForward className="h-3 w-3" />
                      <span>{isZh ? "换一题" : "Skip"}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Source KP Subtitle */}
              {currentUnit && (
                <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                  {isZh ? "考察知识点：" : "Knowledge Point: "}
                  <span style={{ color: "var(--ps-text-secondary)" }}>{currentUnit.title}</span>
                  {activeQuestion.sourceTitle && (
                    <span>
                      {" "}
                      · {activeQuestion.sourceTitle} (P.{activeQuestion.pageNumber})
                    </span>
                  )}
                </div>
              )}

              {/* Optional Slide Peek */}
              {showPeek && peekImgUrl && (
                <div className="overflow-hidden rounded-md border border-white/10 bg-black/30 p-2">
                  <img
                    src={peekImgUrl}
                    alt={`Page ${activeQuestion.pageNumber}`}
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
                    {isZh ? "作答把握度：" : "Confidence:"}
                  </span>
                  {(
                    [
                      ["confident", isZh ? "笃定" : "Confident"],
                      ["unsure", isZh ? "模糊" : "Unsure"],
                      ["guess", isZh ? "蒙的" : "Guess"],
                    ] as [AnswerConfidence, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setConfidence(val)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                        confidence === val
                          ? "border-indigo-500/45 bg-indigo-500/15 text-indigo-300"
                          : "border-white/10 text-zinc-400 hover:text-zinc-200"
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
                      "border-white/10 hover:border-indigo-400/40 hover:bg-white/[0.03]";
                    if (revealed) {
                      if (isCorrectOpt) {
                        optClasses = "border-emerald-500/50 bg-emerald-500/12 text-emerald-100";
                      } else if (isSelected && !isCorrectOpt) {
                        optClasses = "border-rose-500/50 bg-rose-500/12 text-rose-100";
                      } else {
                        optClasses = "border-white/5 opacity-55";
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
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/15 font-mono text-[11px]">
                          {String.fromCharCode(65 + dispIdx)}
                        </span>
                        <span className="min-w-0 flex-1 leading-relaxed">
                          <RichText text={optText} />
                        </span>
                        {revealed && isCorrectOpt && (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                        )}
                        {revealed && isSelected && !isCorrectOpt && (
                          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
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
                  {isZh ? "揭晓答案 (Space)" : "Reveal Answer (Space)"}
                </button>
              )}

              {activeQuestion.cardType === "cloze" && revealed && !lastEval && (
                <div className="space-y-2">
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {isZh ? "请如实评估你的掌握程度：" : "Rate your recall:"}
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        [Rating.Again, isZh ? "不会 / 错" : "Again", "border-rose-500/40 bg-rose-500/12 text-rose-300"],
                        [Rating.Hard, isZh ? "模糊 / 勉强" : "Hard", "border-amber-500/40 bg-amber-500/12 text-amber-300"],
                        [Rating.Good, isZh ? "掌握" : "Good", "border-emerald-500/40 bg-emerald-500/12 text-emerald-300"],
                        [Rating.Easy, isZh ? "秒答" : "Easy", "border-sky-500/40 bg-sky-500/12 text-sky-300"],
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
                        {isZh ? "解析：" : "Explanation:"}
                      </strong>
                      <RichText text={activeQuestion.explanation} />
                    </div>
                  )}

                  {activeQuestion.trapAnalysis && (
                    <div className="rounded-md border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-xs text-amber-200">
                      <strong className="mr-1.5 text-amber-300">
                        {isZh ? "排雷要点：" : "Trap Analysis:"}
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
                          {isZh ? "知识点状态：" : "KP Mastery:"}
                        </span>
                        <span className={getMasteryLevelMeta(lastEval.prevLevel, isZh).colorClass}>
                          {getMasteryLevelMeta(lastEval.prevLevel, isZh).label}
                        </span>
                        <span>→</span>
                        <span
                          className={`font-medium ${
                            getMasteryLevelMeta(lastEval.result.masteryLevel, isZh).colorClass
                          }`}
                        >
                          {getMasteryLevelMeta(lastEval.result.masteryLevel, isZh).label} (
                          {lastEval.result.masteryScore}%)
                        </span>
                        <span style={{ color: "var(--ps-text-muted)" }}>
                          · {isZh ? "下次考察：" : "Next due: "}
                          <strong className="font-mono">
                            {formatIntervalPreview(new Date(lastEval.result.dueAt))}
                          </strong>
                        </span>
                        {lastEval.result.intervalCappedByGate && (
                          <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                            {isZh ? "多维门控：待跨维度验证" : "Gated: needs another angle"}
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
                          <span>{isZh ? "换个角度立刻再考" : "Re-probe Another Angle"}</span>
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
                              ? isZh
                                ? "已存为静态卡"
                                : "Saved"
                              : isZh
                                ? "存为静态卡"
                                : "Save as Card"}
                          </span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleNextQuestion()}
                        className="ps-btn-primary flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-medium"
                      >
                        <span>{isZh ? "下一题 (Enter)" : "Next (Enter)"}</span>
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
                {isZh ? "真正掌握" : "Mastered"}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-emerald-400">
                {summary.masteredUnits}
                <span className="ml-1 text-xs text-zinc-500">/ {summary.totalUnits}</span>
              </div>
            </div>
            <div className="px-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {isZh ? "已验证 / 发展中" : "Verified / Developing"}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-sky-400">
                {summary.verifiedUnits + summary.developingUnits}
              </div>
            </div>
            <div className="px-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {isZh ? "薄弱待排雷" : "Fragile"}
              </div>
              <div className="mt-1.5 text-2xl font-medium tabular-nums text-amber-400">
                {summary.fragileUnits}
              </div>
            </div>
            <div className="pl-4" style={{ borderColor: "var(--ps-hairline)" }}>
              <div className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {isZh ? "今日动态考察" : "Attempts Today"}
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
                  ["all", isZh ? "全部" : "All"],
                  ["fragile", isZh ? "薄弱" : "Fragile"],
                  ["developing", isZh ? "发展中" : "Developing"],
                  ["verified", isZh ? "已验证" : "Verified"],
                  ["mastered", isZh ? "真正掌握" : "Mastered"],
                  ["unseen", isZh ? "未测" : "Unseen"],
                ] as [MasteryFilter, string][]
              ).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setMasteryFilter(f)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition ${
                    masteryFilter === f
                      ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                      : "border-white/10 text-zinc-400 hover:text-zinc-200"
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
                placeholder={isZh ? "搜索知识点..." : "Search KPs..."}
                className="h-8 w-44 rounded-md border px-2.5 text-xs focus:outline-none"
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
                  <span>{isZh ? "重置掌握度" : "Reset"}</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleResetDynamic()}
                    className="h-7 rounded-md bg-rose-600 px-2.5 text-xs text-white"
                  >
                    {isZh ? "确认重置" : "Confirm"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="ps-btn-secondary h-7 rounded-md px-2 text-xs"
                  >
                    {isZh ? "取消" : "Cancel"}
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
                {isZh ? "暂无匹配的知识点" : "No matching knowledge points"}
              </div>
            ) : (
              filteredUnits.map((unit) => {
                const key = `${unit.deckId}::${unit.kpId}`;
                const dims = parseDimensionStats(unit.dimensionStatsJson);
                const meta = getMasteryLevelMeta(unit.masteryLevel, isZh);
                const isExpanded = expandedKpKey === key;
                const dueMs = new Date(unit.dueAt).getTime();
                const isDueNow = Number.isNaN(dueMs) || dueMs <= Date.now();

                return (
                  <div key={key} style={{ borderColor: "var(--ps-hairline)" }}>
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{unit.title}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] ${meta.badgeStyle}`}
                          >
                            {meta.label} {Math.round(unit.masteryScore)}%
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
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
                      <div className="flex items-center gap-1.5">
                        {ALL_PROBE_ANGLES.map((a) => {
                          const st = dims[a];
                          const passed = st.passes >= 1 && st.streak >= 1;
                          const failed = st.lastResult === "fail" || st.lastResult === "guess";
                          return (
                            <span
                              key={a}
                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                passed
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : failed
                                    ? "bg-amber-500/15 text-amber-300"
                                    : "bg-white/5 text-zinc-500"
                              }`}
                            >
                              {getProbeAngleLabel(a, isZh).slice(0, 2)} {passed ? "✓" : failed ? "!" : "·"}
                            </span>
                          );
                        })}
                      </div>

                      {/* Next due & Actions */}
                      <div className="flex items-center gap-2">
                        <span
                          className="w-16 text-right font-mono text-[11px] tabular-nums"
                          style={{ color: isDueNow ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
                        >
                          {unit.reps === 0
                            ? isZh
                              ? "待首测"
                              : "New"
                            : isDueNow
                              ? isZh
                                ? "已到期"
                                : "Due"
                              : formatIntervalPreview(new Date(unit.dueAt))}
                        </span>

                        <button
                          type="button"
                          disabled={reprobing}
                          onClick={() => void handleReprobeCurrentKp(unit)}
                          className="ps-btn-secondary flex h-7 items-center gap-1 rounded px-2 text-[11px]"
                        >
                          <Target className="h-3 w-3" />
                          <span>{isZh ? "定向考" : "Drill"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleExpandHistory(unit)}
                          className="ps-btn-secondary flex h-7 items-center gap-1 rounded px-2 text-[11px]"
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
                          {isZh ? "历史不重复变式作答轨迹" : "Past Non-Repeating Attempts"}
                        </div>
                        {loadingHistory ? (
                          <div className="flex items-center gap-1.5 text-zinc-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>{isZh ? "加载中..." : "Loading..."}</span>
                          </div>
                        ) : kpHistory.length === 0 ? (
                          <div className="text-zinc-500">
                            {isZh ? "尚未对该知识点进行过动态考察" : "No dynamic attempts yet"}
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
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={
                                        log.isCorrect ? "text-emerald-400" : "text-rose-400"
                                      }
                                    >
                                      {log.isCorrect ? "✓" : "✗"}
                                    </span>
                                    <span className="font-medium">
                                      {getProbeAngleLabel(log.probeAngle, isZh)}
                                    </span>
                                    <span className="text-zinc-400">{log.scenarioTag}</span>
                                    <span className="text-zinc-500">({log.confidence})</span>
                                  </div>
                                  <span className="font-mono text-[10px] text-zinc-500">
                                    {new Date(log.answeredAt).toLocaleString()}
                                  </span>
                                </div>
                                <div className="mt-1 text-xs leading-relaxed">
                                  <RichText text={log.question} />
                                </div>
                                {log.diagnosedGap && (
                                  <div className="mt-1 text-[11px] text-amber-300">
                                    {isZh ? "记录误区：" : "Gap: "}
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
        </div>
      )}
    </div>
  );
}
