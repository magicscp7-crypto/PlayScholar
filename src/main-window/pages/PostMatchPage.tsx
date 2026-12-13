import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  BookOpen,
  CheckCheck,
  CheckCircle2,
  Eye,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  appendDiagnosisToExplanation,
  diagnoseMisconception,
  type DiagnosisLabels,
  type MisconceptionDiagnosis,
} from "../../shared/ai/misconceptionDiagnosis";
import { PaginationBar, usePagination } from "../../shared/components/PaginationBar";
import { RichText } from "../../shared/components/RichText";
import { toggleCardFlag, upsertCard } from "../../shared/ipc/db";
import { getPageImageDataUrl } from "../../shared/ipc/documents";
import type { CardRecord, UpsertCardInput } from "../../shared/types";
import { createOptionOrder } from "../../shared/utils/mcq";
import { VocabMicroStoryCard } from "../components/VocabMicroStoryCard";

interface PostMatchPageProps {
  flaggedCards: CardRecord[];
  onRefresh: () => Promise<void>;
}

function buildUpsertCardInput(
  card: CardRecord,
  overrides: Partial<UpsertCardInput> = {},
): UpsertCardInput {
  return {
    id: card.id,
    deckId: card.deckId,
    knowledgePointId: card.knowledgePointId,
    documentId: card.documentId,
    cardType: card.cardType,
    pageNumber: card.pageNumber,
    sourceTitle: card.sourceTitle,
    question: card.question,
    clozeAnswer: card.clozeAnswer,
    options: card.options,
    correctOptionIndex: card.correctOptionIndex,
    explanation: card.explanation,
    speechQuestion: card.speechQuestion,
    speechAnswer: card.speechAnswer,
    importance: card.importance,
    ...overrides,
  };
}

function resolveDiagnosisLanguage(language: string): "zh" | "en" {
  return language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function getDefaultDistractorIndex(card: CardRecord): number | null {
  if (card.cardType !== "mcq" || !card.options || card.options.length === 0) {
    return null;
  }
  const idx = card.options.findIndex((_, i) => i !== card.correctOptionIndex);
  return idx >= 0 ? idx : null;
}

interface DiagnosisCalloutProps {
  diagnosis: MisconceptionDiagnosis;
  alreadyAppended: boolean;
  appending: boolean;
  onAppend: () => void;
  labels: {
    heading: string;
    confusion: string;
    whyWrong: string;
    mnemonic: string;
    appendBtn: string;
    appendingBtn: string;
    appendedBtn: string;
  };
}

function DiagnosisCallout({
  diagnosis,
  alreadyAppended,
  appending,
  onAppend,
  labels,
}: DiagnosisCalloutProps) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-3 space-y-2 rounded-xl border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-[var(--ps-accent)]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{labels.heading}</span>
        </span>
        <button
          type="button"
          disabled={alreadyAppended || appending}
          onClick={onAppend}
          className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium focus-visible:outline-none ${
            alreadyAppended
              ? "border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
              : "ps-btn-secondary disabled:opacity-50"
          }`}
        >
          {appending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : alreadyAppended ? (
            <CheckCircle2 className="h-3 w-3" />
          ) : (
            <Save className="h-3 w-3" />
          )}
          <span>
            {alreadyAppended
              ? labels.appendedBtn
              : appending
                ? labels.appendingBtn
                : labels.appendBtn}
          </span>
        </button>
      </div>

      <div className="space-y-1.5 leading-relaxed text-[var(--ps-text)]">
        {diagnosis.confusionPoint && (
          <div>
            <span className="mr-1.5 font-semibold text-[var(--ps-warning)]">
              {labels.confusion}:
            </span>
            <RichText text={diagnosis.confusionPoint} revealCloze />
          </div>
        )}
        {diagnosis.whyWrong && (
          <div>
            <span className="mr-1.5 font-semibold text-[var(--ps-negative)]">
              {labels.whyWrong}:
            </span>
            <RichText text={diagnosis.whyWrong} revealCloze />
          </div>
        )}
        {diagnosis.mnemonic && (
          <div>
            <span className="mr-1.5 font-semibold text-[var(--ps-positive)]">
              {labels.mnemonic}:
            </span>
            <RichText text={diagnosis.mnemonic} revealCloze />
          </div>
        )}
      </div>
    </div>
  );
}

export function PostMatchPage({ flaggedCards, onRefresh }: PostMatchPageProps) {
  const { t, i18n } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(flaggedCards[0]?.id ?? null);
  const [slideImg, setSlideImg] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [clearingAll, setClearingAll] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editQuestion, setEditQuestion] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // AI misconception micro-diagnosis state
  const [confusedOptionByCard, setConfusedOptionByCard] = useState<Record<string, number>>({});
  const [diagnosisByCard, setDiagnosisByCard] = useState<Record<string, MisconceptionDiagnosis>>({});
  const [diagnosingCardId, setDiagnosingCardId] = useState<string | null>(null);
  const [diagnosisErrorByCard, setDiagnosisErrorByCard] = useState<Record<string, string>>({});
  const [appendingCardId, setAppendingCardId] = useState<string | null>(null);
  const [appendedCardIds, setAppendedCardIds] = useState<Record<string, boolean>>({});

  // Closed-loop drill state
  const [drillActive, setDrillActive] = useState(false);
  const [drillQueue, setDrillQueue] = useState<CardRecord[]>([]);
  const [drillTotal, setDrillTotal] = useState(0);
  const [clearedCount, setClearedCount] = useState(0);
  const [drillTurnKey, setDrillTurnKey] = useState(0);
  const [drillSelectedOriginalIdx, setDrillSelectedOriginalIdx] = useState<number | null>(null);
  const [drillClozeRevealed, setDrillClozeRevealed] = useState(false);
  const [drillSubmitting, setDrillSubmitting] = useState(false);
  const [drillSlideImg, setDrillSlideImg] = useState<string | null>(null);

  const uniqueSources = useMemo(
    () => Array.from(new Set(flaggedCards.map((c) => c.sourceTitle).filter(Boolean))),
    [flaggedCards],
  );

  const visibleCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return flaggedCards.filter((c) => {
      if (sourceFilter !== "all" && c.sourceTitle !== sourceFilter) return false;
      if (!q) return true;
      return (
        c.question.toLowerCase().includes(q) ||
        c.explanation.toLowerCase().includes(q) ||
        c.sourceTitle.toLowerCase().includes(q)
      );
    });
  }, [flaggedCards, sourceFilter, searchQuery]);

  const paginatedCards = usePagination(visibleCards, 10);
  const { setPage: setCardsPage } = paginatedCards;
  useEffect(() => {
    setCardsPage(1);
  }, [sourceFilter, searchQuery, setCardsPage]);

  const selectedCard =
    visibleCards.find((c) => c.id === selectedId) ?? visibleCards[0] ?? null;

  const drillCurrentCard = drillActive ? (drillQueue[0] ?? null) : null;

  const drillOptionOrder = useMemo(() => {
    if (!drillCurrentCard || drillCurrentCard.cardType !== "mcq" || !drillCurrentCard.options) {
      return [];
    }
    return createOptionOrder(drillCurrentCard.options.length);
    // drillTurnKey intentionally triggers a fresh shuffle when a card returns to the front.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drillCurrentCard?.id, drillCurrentCard?.options?.length, drillTurnKey]);

  useEffect(() => {
    if (!selectedCard?.documentId) {
      setSlideImg(null);
      return;
    }
    let cancelled = false;
    void getPageImageDataUrl(selectedCard.documentId, selectedCard.pageNumber).then((url) => {
      if (!cancelled) setSlideImg(url);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCard?.documentId, selectedCard?.pageNumber]);

  useEffect(() => {
    if (!drillActive || !drillCurrentCard?.documentId) {
      setDrillSlideImg(null);
      return;
    }
    let cancelled = false;
    void getPageImageDataUrl(drillCurrentCard.documentId, drillCurrentCard.pageNumber).then(
      (url) => {
        if (!cancelled) setDrillSlideImg(url);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [drillActive, drillCurrentCard?.documentId, drillCurrentCard?.pageNumber]);

  const diagnosisLabels: DiagnosisLabels = useMemo(
    () => ({
      heading: t("postMatchPage.diagnosisHeading"),
      confusion: t("postMatchPage.diagnosisConfusion"),
      whyWrong: t("postMatchPage.diagnosisWhyWrong"),
      mnemonic: t("postMatchPage.diagnosisMnemonic"),
    }),
    [t],
  );

  const diagnosisCalloutLabels = useMemo(
    () => ({
      heading: diagnosisLabels.heading,
      confusion: diagnosisLabels.confusion,
      whyWrong: diagnosisLabels.whyWrong,
      mnemonic: diagnosisLabels.mnemonic,
      appendBtn: t("postMatchPage.appendToExplanation"),
      appendingBtn: t("postMatchPage.appendingExplanation"),
      appendedBtn: t("postMatchPage.appendedToExplanation"),
    }),
    [diagnosisLabels, t],
  );

  const handleClearAll = async () => {
    if (visibleCards.length === 0) return;
    setClearingAll(true);
    try {
      for (const c of visibleCards) {
        await toggleCardFlag(c.id, false);
      }
      await onRefresh();
    } finally {
      setClearingAll(false);
    }
  };

  const handleStartEdit = (card: CardRecord) => {
    setEditingCardId(card.id);
    setEditQuestion(card.question);
    setEditExplanation(card.explanation);
  };

  const handleSaveEdit = async (card: CardRecord) => {
    if (!editQuestion.trim()) return;
    setSavingEdit(true);
    try {
      await upsertCard(
        buildUpsertCardInput(card, {
          question: editQuestion.trim(),
          explanation: editExplanation.trim(),
        }),
      );
      setEditingCardId(null);
      await onRefresh();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDiagnoseCard = async (
    card: CardRecord,
    explicitOptionIndex?: number | null,
  ) => {
    const resolvedOptionIndex =
      card.cardType === "mcq"
        ? explicitOptionIndex !== undefined
          ? explicitOptionIndex
          : (confusedOptionByCard[card.id] ?? getDefaultDistractorIndex(card))
        : null;

    setDiagnosingCardId(card.id);
    setDiagnosisErrorByCard((prev) => {
      const next = { ...prev };
      delete next[card.id];
      return next;
    });

    try {
      const diagnosis = await diagnoseMisconception({
        card,
        chosenOptionIndex: resolvedOptionIndex,
        language: resolveDiagnosisLanguage(i18n.language),
      });
      setDiagnosisByCard((prev) => ({ ...prev, [card.id]: diagnosis }));
      setAppendedCardIds((prev) => ({ ...prev, [card.id]: false }));
    } catch (err) {
      const msg =
        err instanceof Error && err.message === "AI_NOT_CONFIGURED"
          ? t("postMatchPage.aiNotConfigured")
          : t("postMatchPage.aiDiagnosisFailed", {
              error: err instanceof Error ? err.message : String(err),
            });
      setDiagnosisErrorByCard((prev) => ({ ...prev, [card.id]: msg }));
    } finally {
      setDiagnosingCardId((cur) => (cur === card.id ? null : cur));
    }
  };

  const isDiagnosisAlreadyAppended = (card: CardRecord, diagnosis: MisconceptionDiagnosis) => {
    if (appendedCardIds[card.id]) return true;
    const cp = diagnosis.confusionPoint.trim();
    return Boolean(cp && card.explanation.includes(cp));
  };

  const handleAppendDiagnosis = async (
    card: CardRecord,
    diagnosis: MisconceptionDiagnosis,
  ) => {
    setAppendingCardId(card.id);
    try {
      const updatedExplanation = appendDiagnosisToExplanation(
        card.explanation,
        diagnosis,
        diagnosisLabels,
      );
      if (updatedExplanation !== card.explanation) {
        await upsertCard(
          buildUpsertCardInput(card, {
            explanation: updatedExplanation,
          }),
        );
        if (drillActive) {
          setDrillQueue((prev) =>
            prev.map((item) =>
              item.id === card.id ? { ...item, explanation: updatedExplanation } : item,
            ),
          );
        }
        await onRefresh();
      }
      setAppendedCardIds((prev) => ({ ...prev, [card.id]: true }));
    } finally {
      setAppendingCardId((cur) => (cur === card.id ? null : cur));
    }
  };

  const handleStartDrill = () => {
    if (visibleCards.length === 0) return;
    setEditingCardId(null);
    setDrillQueue([...visibleCards]);
    setDrillTotal(visibleCards.length);
    setClearedCount(0);
    setDrillTurnKey((k) => k + 1);
    setDrillSelectedOriginalIdx(null);
    setDrillClozeRevealed(false);
    setDrillSubmitting(false);
    setDrillActive(true);
  };

  const handleExitDrill = () => {
    const hadClears = clearedCount > 0;
    setDrillActive(false);
    setDrillQueue([]);
    setDrillSelectedOriginalIdx(null);
    setDrillClozeRevealed(false);
    if (hadClears) {
      void onRefresh();
    }
  };

  const handleAdvanceClearedCard = useCallback(() => {
    setDrillQueue((prev) => {
      const next = prev.slice(1);
      if (next.length === 0) {
        void onRefresh();
      }
      return next;
    });
    setDrillSelectedOriginalIdx(null);
    setDrillClozeRevealed(false);
    setDrillTurnKey((k) => k + 1);
  }, [onRefresh]);

  const handleRequeueCurrentCard = useCallback(() => {
    setDrillQueue((prev) => {
      if (prev.length === 0) return prev;
      const [head, ...rest] = prev;
      return [...rest, head];
    });
    setDrillSelectedOriginalIdx(null);
    setDrillClozeRevealed(false);
    setDrillTurnKey((k) => k + 1);
  }, []);

  const handleSelectDrillMcqOption = useCallback(
    async (displayIndex: number) => {
      if (
        !drillActive ||
        !drillCurrentCard ||
        drillCurrentCard.cardType !== "mcq" ||
        drillSelectedOriginalIdx !== null ||
        drillSubmitting
      ) {
        return;
      }
      const originalIdx = drillOptionOrder[displayIndex];
      if (originalIdx === undefined) return;

      setDrillSelectedOriginalIdx(originalIdx);
      if (originalIdx === drillCurrentCard.correctOptionIndex) {
        setDrillSubmitting(true);
        try {
          await toggleCardFlag(drillCurrentCard.id, false);
          setClearedCount((c) => c + 1);
        } finally {
          setDrillSubmitting(false);
        }
      }
    },
    [drillActive, drillCurrentCard, drillOptionOrder, drillSelectedOriginalIdx, drillSubmitting],
  );

  const handleMasteredClozeCard = useCallback(async () => {
    if (!drillCurrentCard || drillSubmitting) return;
    setDrillSubmitting(true);
    try {
      await toggleCardFlag(drillCurrentCard.id, false);
      setClearedCount((c) => c + 1);
      handleAdvanceClearedCard();
    } finally {
      setDrillSubmitting(false);
    }
  }, [drillCurrentCard, drillSubmitting, handleAdvanceClearedCard]);

  useEffect(() => {
    if (!drillActive || !drillCurrentCard) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (drillCurrentCard.cardType === "mcq") {
        if (drillSelectedOriginalIdx === null && !drillSubmitting) {
          if (e.key >= "1" && e.key <= "4") {
            const pos = Number(e.key) - 1;
            if (pos < drillOptionOrder.length) {
              e.preventDefault();
              void handleSelectDrillMcqOption(pos);
            }
          }
        } else if (e.key === "Enter" && !drillSubmitting) {
          e.preventDefault();
          if (drillSelectedOriginalIdx === drillCurrentCard.correctOptionIndex) {
            handleAdvanceClearedCard();
          } else {
            handleRequeueCurrentCard();
          }
        }
      } else if (!drillClozeRevealed && (e.code === "Space" || e.key === " ")) {
        e.preventDefault();
        setDrillClozeRevealed(true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    drillActive,
    drillCurrentCard,
    drillSelectedOriginalIdx,
    drillSubmitting,
    drillOptionOrder.length,
    drillClozeRevealed,
    handleSelectDrillMcqOption,
    handleAdvanceClearedCard,
    handleRequeueCurrentCard,
  ]);

  const drillMcqAnswered =
    drillCurrentCard?.cardType === "mcq" && drillSelectedOriginalIdx !== null;
  const drillMcqIsCorrect =
    drillMcqAnswered && drillSelectedOriginalIdx === drillCurrentCard?.correctOptionIndex;
  const drillSlideUnlocked =
    drillCurrentCard?.cardType === "mcq" ? drillMcqAnswered : drillClozeRevealed;
  const drillProgressPct =
    drillTotal > 0 ? Math.min(100, Math.round((clearedCount / drillTotal) * 100)) : 0;

  return (
    <div className="mx-auto max-w-[1160px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("postMatch.title")}
          </h1>
          <p className="text-xs text-[var(--ps-text-muted)]">{t("postMatch.subtitle")}</p>
        </div>

        {!drillActive && flaggedCards.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
                strokeWidth={1.5}
                style={{ color: "var(--ps-text-muted)" }}
              />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("postMatchPage.searchPlaceholder")}
                className="h-8 w-52 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] pr-2.5 pl-8 text-xs text-[var(--ps-text)] placeholder:text-[var(--ps-text-muted)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
              />
            </div>
            {uniqueSources.length > 1 && (
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2.5 py-1.5 text-xs text-[var(--ps-text)] tabular-nums focus:border-[var(--ps-accent)] focus-visible:outline-none"
              >
                <option value="all">
                  {t("postMatchPage.allSources", { count: flaggedCards.length })}
                </option>
                {uniqueSources.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            )}
            {visibleCards.length > 0 && (
              <button
                type="button"
                onClick={handleStartDrill}
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium tabular-nums focus-visible:outline-none"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t("postMatchPage.startDrill", { count: visibleCards.length })}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleClearAll()}
              disabled={clearingAll}
              className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[var(--ps-positive)]" />
              <span>{t("postMatchPage.clearAll")}</span>
            </button>
          </div>
        )}
      </header>

      {!drillActive && <VocabMicroStoryCard flaggedCards={flaggedCards} />}

      {drillActive ? (
        <div className="space-y-5">
          {/* Compact Drill Progress Header */}
          <div className="ps-surface-card flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-md border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] px-2.5 py-0.5 font-mono text-xs font-medium text-[var(--ps-positive)] tabular-nums">
                {t("postMatchPage.drillClearedProgress", {
                  cleared: clearedCount,
                  total: drillTotal,
                })}
              </span>
              <span className="text-xs text-[var(--ps-text-secondary)] tabular-nums">
                · {t("postMatchPage.drillRemaining", { remaining: drillQueue.length })}
              </span>
            </div>
            <button
              type="button"
              onClick={handleExitDrill}
              className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t("postMatchPage.exitDrill")}</span>
            </button>
          </div>

          {drillCurrentCard === null ? (
            /* Calm Completion Summary Card */
            <div className="ps-surface-card mx-auto max-w-xl border-[var(--ps-positive)]/40 p-8 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-[var(--ps-text)]">
                {t("postMatchPage.drillCompleteTitle")}
              </h2>
              <p className="mt-1.5 text-xs text-[var(--ps-text-secondary)] tabular-nums">
                {t("postMatchPage.drillCompleteSummary", {
                  cleared: clearedCount,
                  total: drillTotal,
                })}
              </p>
              <button
                type="button"
                onClick={handleExitDrill}
                className="ps-btn-primary mt-5 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium focus-visible:outline-none"
              >
                <span>{t("postMatchPage.drillBackToList")}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
              {/* Left/Center Editorial Reading Card */}
              <div className="ps-surface-card min-w-0 flex-1 max-w-[720px] overflow-hidden">
                {/* Top 2px progress bar */}
                <div className="h-[2px] w-full bg-[var(--ps-hairline)]">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${drillProgressPct}%`,
                      backgroundColor: "var(--ps-accent)",
                    }}
                  />
                </div>

                <div className="space-y-5 p-6">
                  {/* Card Meta Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ps-text-secondary)]">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 rounded border border-[var(--ps-accent)]/35 bg-[var(--ps-accent-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ps-accent)]">
                        {drillCurrentCard.cardType === "mcq"
                          ? t("postMatchPage.typeMcq")
                          : t("postMatchPage.typeCloze")}
                      </span>
                      <span className="truncate text-[var(--ps-text-secondary)]">
                        {drillCurrentCard.sourceTitle}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-[var(--ps-text-muted)] tabular-nums">
                      {t("common.sourcePage", { page: drillCurrentCard.pageNumber })}
                    </span>
                  </div>

                  {/* Question Stem */}
                  <div className="text-[16px] leading-relaxed font-medium text-[var(--ps-text)] sm:text-[17px]">
                    <RichText
                      text={drillCurrentCard.question}
                      revealCloze={
                        drillCurrentCard.cardType === "cloze" ? drillClozeRevealed : true
                      }
                    />
                  </div>

                  {/* MCQ Option Rows */}
                  {drillCurrentCard.cardType === "mcq" && drillCurrentCard.options && (
                    <div className="space-y-2.5">
                      {drillOptionOrder.map((originalIdx, displayIdx) => {
                        const optText = drillCurrentCard.options?.[originalIdx] ?? "";
                        const isChosen = drillSelectedOriginalIdx === originalIdx;
                        const isCorrectOpt = originalIdx === drillCurrentCard.correctOptionIndex;

                        let optionStyle =
                          "border-[var(--ps-hairline)] bg-[var(--ps-raised)]/40 text-[var(--ps-text)] hover:border-[var(--ps-accent)] hover:bg-[var(--ps-raised)]";
                        let keycapStyle =
                          "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)]";

                        if (drillMcqAnswered) {
                          if (isCorrectOpt) {
                            optionStyle =
                              "border-[var(--ps-positive)] bg-[var(--ps-positive-soft)] text-[var(--ps-text)]";
                            keycapStyle =
                              "border-[var(--ps-positive)]/60 bg-[var(--ps-positive)] text-[var(--ps-accent-ink)]";
                          } else if (isChosen) {
                            optionStyle =
                              "border-[var(--ps-negative)] bg-[var(--ps-negative-soft)] text-[var(--ps-text)]";
                            keycapStyle =
                              "border-[var(--ps-negative)]/60 bg-[var(--ps-negative)] text-white";
                          } else {
                            optionStyle =
                              "border-[var(--ps-hairline)] bg-transparent text-[var(--ps-text-muted)]";
                          }
                        }

                        return (
                          <button
                            key={`${drillTurnKey}-${originalIdx}`}
                            type="button"
                            disabled={drillMcqAnswered || drillSubmitting}
                            onClick={() => void handleSelectDrillMcqOption(displayIdx)}
                            className={`flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left text-[14px] transition-colors focus-visible:outline-none ${optionStyle}`}
                          >
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] font-medium tabular-nums ${keycapStyle}`}
                            >
                              {displayIdx + 1}
                            </span>
                            <span className="flex-1 leading-relaxed">
                              <RichText text={optText} revealCloze />
                            </span>
                            {drillMcqAnswered && isCorrectOpt && (
                              <span className="shrink-0 text-xs font-medium text-[var(--ps-positive)]">
                                ✓ {t("postMatchPage.optionCorrectTag")}
                              </span>
                            )}
                            {drillMcqAnswered && isChosen && !isCorrectOpt && (
                              <span className="shrink-0 text-xs font-medium text-[var(--ps-negative)]">
                                ✕ {t("postMatchPage.optionWrongTag")}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Cloze Revealed Answer */}
                  {drillCurrentCard.cardType === "cloze" &&
                    drillClozeRevealed &&
                    drillCurrentCard.clozeAnswer && (
                      <div className="rounded-xl border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] px-4 py-3 text-sm text-[var(--ps-text)]">
                        <RichText text={drillCurrentCard.clozeAnswer} revealCloze />
                      </div>
                    )}

                  {/* Inline Explanation Callout */}
                  {(drillMcqAnswered || drillClozeRevealed) && drillCurrentCard.explanation && (
                    <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)]/40 p-4">
                      <div className="border-l-2 border-[var(--ps-accent)] pl-3.5">
                        <div className="text-[11px] font-semibold tracking-wide text-[var(--ps-text)]">
                          {t("postMatchPage.coreExplanationLabel")}
                        </div>
                        <div className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--ps-text-secondary)]">
                          <RichText text={drillCurrentCard.explanation} revealCloze />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Wrong/Correct Feedback & AI Misconception Diagnosis */}
                  {drillMcqAnswered && !drillMcqIsCorrect && (
                    <div className="rounded-xl border border-[var(--ps-negative)]/35 bg-[var(--ps-negative-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--ps-negative)]">
                      {t("postMatchPage.drillWrongNotice")}
                    </div>
                  )}

                  {(drillMcqAnswered && !drillMcqIsCorrect) || drillClozeRevealed ? (
                    <>
                      {diagnosisErrorByCard[drillCurrentCard.id] && (
                        <div className="rounded-xl border border-[var(--ps-negative)]/40 bg-[var(--ps-negative-soft)] px-3.5 py-2.5 text-xs text-[var(--ps-negative)]">
                          {diagnosisErrorByCard[drillCurrentCard.id]}
                        </div>
                      )}

                      {diagnosisByCard[drillCurrentCard.id] && (
                        <DiagnosisCallout
                          diagnosis={diagnosisByCard[drillCurrentCard.id]}
                          alreadyAppended={isDiagnosisAlreadyAppended(
                            drillCurrentCard,
                            diagnosisByCard[drillCurrentCard.id],
                          )}
                          appending={appendingCardId === drillCurrentCard.id}
                          onAppend={() =>
                            void handleAppendDiagnosis(
                              drillCurrentCard,
                              diagnosisByCard[drillCurrentCard.id],
                            )
                          }
                          labels={diagnosisCalloutLabels}
                        />
                      )}
                    </>
                  ) : null}

                  {/* Bottom Action & Grading Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ps-hairline)] pt-4">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {drillCurrentCard.cardType === "mcq" && !drillMcqAnswered && (
                        <span className="text-xs text-[var(--ps-text-muted)]">
                          {t("postMatchPage.drillHotkeyHint")}
                        </span>
                      )}
                      {drillCurrentCard.cardType === "cloze" && !drillClozeRevealed && (
                        <span className="text-xs text-[var(--ps-text-muted)]">
                          {t("postMatchPage.drillClozeHotkeyHint")}
                        </span>
                      )}
                      {drillMcqAnswered && drillMcqIsCorrect && (
                        <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--ps-positive)]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>{t("postMatchPage.drillCorrectNotice")}</span>
                        </span>
                      )}
                      {((drillMcqAnswered && !drillMcqIsCorrect) || drillClozeRevealed) && (
                        <button
                          type="button"
                          disabled={diagnosingCardId === drillCurrentCard.id}
                          onClick={() =>
                            void handleDiagnoseCard(
                              drillCurrentCard,
                              drillCurrentCard.cardType === "mcq"
                                ? drillSelectedOriginalIdx
                                : null,
                            )
                          }
                          className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                        >
                          {diagnosingCardId === drillCurrentCard.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-accent)]" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                          )}
                          <span>
                            {diagnosingCardId === drillCurrentCard.id
                              ? t("postMatchPage.aiDiagnosing")
                              : t("postMatchPage.aiDiagnoseBtn")}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {drillCurrentCard.cardType === "cloze" && !drillClozeRevealed && (
                        <button
                          type="button"
                          onClick={() => setDrillClozeRevealed(true)}
                          className="ps-btn-primary flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium focus-visible:outline-none"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{t("postMatchPage.drillRevealAnswer")}</span>
                          <span className="ps-kbd">{t("postMatchPage.drillSpaceHint")}</span>
                        </button>
                      )}

                      {drillCurrentCard.cardType === "cloze" && drillClozeRevealed && (
                        <>
                          <button
                            type="button"
                            disabled={drillSubmitting}
                            onClick={handleRequeueCurrentCard}
                            className="ps-btn-secondary flex items-center gap-1.5 rounded-lg border-[var(--ps-warning)]/40 bg-[var(--ps-warning-soft)] px-3 py-1.5 text-xs font-medium text-[var(--ps-warning)] focus-visible:outline-none disabled:opacity-50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>{t("postMatchPage.drillStillShakyRequeue")}</span>
                          </button>
                          <button
                            type="button"
                            disabled={drillSubmitting}
                            onClick={() => void handleMasteredClozeCard()}
                            className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{t("postMatchPage.drillMasteredClear")}</span>
                          </button>
                        </>
                      )}

                      {drillMcqAnswered && !drillMcqIsCorrect && (
                        <button
                          type="button"
                          onClick={handleRequeueCurrentCard}
                          className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium focus-visible:outline-none"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t("postMatchPage.drillRequeueContinue")}</span>
                        </button>
                      )}

                      {drillMcqAnswered && drillMcqIsCorrect && (
                        <button
                          type="button"
                          disabled={drillSubmitting}
                          onClick={handleAdvanceClearedCard}
                          className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                        >
                          <span>{t("postMatchPage.drillNextEnter")}</span>
                          <span className="ps-kbd">{t("postMatchPage.drillEnterKey")}</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Card Inspector */}
              <aside className="hidden w-[280px] shrink-0 space-y-4 lg:block">
                <div className="ps-surface-card p-4">
                  <div className="flex items-center justify-between gap-2 pb-3">
                    <span className="text-xs font-semibold text-[var(--ps-text)]">
                      {t("postMatchPage.inspectorTitle")}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--ps-text-muted)] tabular-nums">
                      P.{drillCurrentCard.pageNumber}
                    </span>
                  </div>

                  <div className="pb-1.5 text-[11px] text-[var(--ps-text-muted)]">
                    {t("postMatchPage.inspectorMetadata")}
                  </div>

                  <dl className="divide-y divide-[var(--ps-hairline)] text-xs">
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-[var(--ps-text-secondary)]">
                        {t("postMatchPage.metaSourcePage")}
                      </dt>
                      <dd className="font-mono font-medium text-[var(--ps-text)] tabular-nums">
                        P.{drillCurrentCard.pageNumber}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-[var(--ps-text-secondary)]">
                        {t("postMatchPage.metaStability")}
                      </dt>
                      <dd className="font-mono font-medium text-[var(--ps-text)] tabular-nums">
                        {drillCurrentCard.stability.toFixed(1)} {t("postMatchPage.unitDays")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-[var(--ps-text-secondary)]">
                        {t("postMatchPage.metaDifficulty")}
                      </dt>
                      <dd className="font-mono font-medium text-[var(--ps-text)] tabular-nums">
                        {drillCurrentCard.difficulty.toFixed(1)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-[var(--ps-text-secondary)]">
                        {t("postMatchPage.metaReps")}
                      </dt>
                      <dd className="font-mono font-medium text-[var(--ps-text)] tabular-nums">
                        {drillCurrentCard.reps} {t("postMatchPage.unitTimes")}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2 py-2">
                      <dt className="text-[var(--ps-text-secondary)]">
                        {t("postMatchPage.metaLapses")}
                      </dt>
                      <dd
                        className="font-mono font-medium tabular-nums"
                        style={{
                          color:
                            drillCurrentCard.lapses > 0
                              ? "var(--ps-negative)"
                              : "var(--ps-positive)",
                        }}
                      >
                        {drillCurrentCard.lapses} {t("postMatchPage.unitTimes")}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Cached Source Slide Thumbnail (revealed after answering) */}
                {drillCurrentCard.documentId && (
                  <div className="ps-surface-card space-y-2.5 p-4">
                    <div className="flex items-center gap-1.5 text-xs text-[var(--ps-text-secondary)]">
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--ps-accent)]" />
                      <span className="truncate font-medium tabular-nums">
                        {`${drillCurrentCard.sourceTitle} · P.${drillCurrentCard.pageNumber}`}
                      </span>
                    </div>
                    {!drillSlideUnlocked ? (
                      <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)]/40 p-4 text-center text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                        {t("postMatchPage.drillSlideRevealHint")}
                      </div>
                    ) : drillSlideImg ? (
                      <img
                        src={drillSlideImg}
                        alt="Original Slide"
                        className="w-full rounded-lg border border-[var(--ps-hairline)] object-contain"
                      />
                    ) : (
                      <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-[var(--ps-hairline-strong)] p-4 text-center text-[11px] leading-relaxed text-[var(--ps-text-muted)]">
                        {t("postMatchPage.noSlideImageHint")}
                      </div>
                    )}
                  </div>
                )}
              </aside>
            </div>
          )}
        </div>
      ) : visibleCards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] p-12 text-center text-sm text-[var(--ps-text-muted)]">
          {t("postMatch.empty")}
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-5">
          {/* Left: High-Res Original Slide Preview */}
          <div className="col-span-6 space-y-2.5 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
            <div className="flex items-center justify-between text-xs text-[var(--ps-text-secondary)]">
              <span className="flex items-center gap-1.5 font-medium">
                <BookOpen className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                <span className="tabular-nums">
                  {selectedCard
                    ? `${selectedCard.sourceTitle} · P.${selectedCard.pageNumber}`
                    : ""}
                </span>
              </span>
            </div>
            {slideImg ? (
              <img
                src={slideImg}
                alt="Original Slide"
                className="w-full rounded-lg border border-[var(--ps-hairline)] object-contain"
              />
            ) : (
              <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[var(--ps-hairline-strong)] p-6 text-center text-xs text-[var(--ps-text-muted)]">
                {t("postMatchPage.noSlideImageHint")}
              </div>
            )}
          </div>

          {/* Right: Flagged Mistake Cards */}
          <div className="col-span-6 space-y-3">
            {paginatedCards.pageItems.map((card) => {
              const active = card.id === selectedCard?.id;
              const isEditing = editingCardId === card.id;
              const diagnosis = diagnosisByCard[card.id];
              const diagnosisError = diagnosisErrorByCard[card.id];
              const isDiagnosing = diagnosingCardId === card.id;
              const selectedDistractorIdx =
                card.cardType === "mcq"
                  ? (confusedOptionByCard[card.id] ?? getDefaultDistractorIndex(card))
                  : null;

              return (
                <div
                  key={card.id}
                  onClick={() => setSelectedId(card.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    active
                      ? "border-[var(--ps-accent)] bg-[var(--ps-raised)]"
                      : "border-[var(--ps-hairline)] bg-[var(--ps-card)] hover:border-[var(--ps-hairline-strong)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ps-text-secondary)]">
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-1.5 py-0.5 font-mono text-[var(--ps-warning)]">
                        {card.cardType === "mcq"
                          ? t("postMatchPage.typeMcq")
                          : t("postMatchPage.typeCloze")}
                      </span>
                      <span>{card.sourceTitle}</span>
                      <span className="tabular-nums">
                        · {t("common.sourcePage", { page: card.pageNumber })}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isDiagnosing}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDiagnoseCard(card);
                        }}
                        className="ps-btn-secondary flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                      >
                        {isDiagnosing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--ps-accent)]" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5 text-[var(--ps-accent)]" />
                        )}
                        <span>
                          {isDiagnosing
                            ? t("postMatchPage.aiDiagnosing")
                            : t("postMatchPage.aiDiagnoseBtn")}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isEditing) setEditingCardId(null);
                          else handleStartEdit(card);
                        }}
                        className="flex items-center gap-1 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] px-2 py-1 text-xs text-[var(--ps-text-secondary)] hover:border-[var(--ps-accent)] hover:text-[var(--ps-text)] focus-visible:outline-none"
                        title={t("postMatchPage.quickEditTitle")}
                      >
                        {isEditing ? (
                          <X className="h-3.5 w-3.5" />
                        ) : (
                          <Pencil className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleCardFlag(card.id, false).then(onRefresh);
                        }}
                        className="flex items-center gap-1.5 rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-positive-soft)] px-2.5 py-1 text-xs font-medium text-[var(--ps-positive)] transition hover:brightness-110 focus-visible:outline-none"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{t("postMatch.markCleared")}</span>
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="mt-3 space-y-2" onClick={(e) => e.stopPropagation()}>
                      <textarea
                        value={editQuestion}
                        onChange={(e) => setEditQuestion(e.target.value)}
                        rows={3}
                        className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] p-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                      />
                      <textarea
                        value={editExplanation}
                        onChange={(e) => setEditExplanation(e.target.value)}
                        rows={2}
                        placeholder={t("postMatchPage.explanationPlaceholder")}
                        className="w-full rounded-lg border border-[var(--ps-hairline-strong)] bg-[var(--ps-card)] p-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingCardId(null)}
                          className="ps-btn-secondary rounded-lg px-2.5 py-1 text-xs focus-visible:outline-none"
                        >
                          {t("postMatchPage.cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(card)}
                          className="ps-btn-primary flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-medium focus-visible:outline-none disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>{t("postMatchPage.save")}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mt-2.5 text-sm leading-relaxed text-[var(--ps-text)]">
                        <RichText text={card.question} revealCloze />
                      </div>

                      {card.cardType === "mcq" && card.options && (
                        <div className="mt-2.5 space-y-1.5">
                          <div className="text-[11px] text-[var(--ps-text-muted)]">
                            {t("postMatchPage.pickDistractorHint")}
                          </div>
                          <div className="grid grid-cols-1 gap-1.5">
                            {card.options.map((opt, idx) => {
                              const isCorrectOpt = idx === card.correctOptionIndex;
                              const isChosenDistractor =
                                !isCorrectOpt && selectedDistractorIdx === idx;
                              if (isCorrectOpt) {
                                return (
                                  <div
                                    key={idx}
                                    className="rounded-lg border border-[var(--ps-positive)] bg-[var(--ps-positive-soft)] px-2.5 py-1.5 text-xs text-[var(--ps-text)]"
                                  >
                                    <span className="mr-1.5 font-mono tabular-nums">
                                      {idx + 1}.
                                    </span>
                                    <RichText text={opt} revealCloze />
                                  </div>
                                );
                              }
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedId(card.id);
                                    setConfusedOptionByCard((prev) => ({
                                      ...prev,
                                      [card.id]: idx,
                                    }));
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition focus-visible:outline-none ${
                                    isChosenDistractor
                                      ? "border-[var(--ps-negative)]/60 bg-[var(--ps-negative-soft)] text-[var(--ps-text)]"
                                      : "border-[var(--ps-hairline)] bg-[var(--ps-card)] text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)]"
                                  }`}
                                >
                                  <span>
                                    <span className="mr-1.5 font-mono tabular-nums">
                                      {idx + 1}.
                                    </span>
                                    <RichText text={opt} revealCloze />
                                  </span>
                                  {isChosenDistractor && (
                                    <span className="shrink-0 rounded bg-[var(--ps-negative-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ps-negative)]">
                                      {t("postMatchPage.selectedDistractorBadge")}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {card.explanation && (
                        <div className="mt-2.5 whitespace-pre-wrap rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-2.5 text-xs leading-relaxed text-[var(--ps-text-secondary)]">
                          <RichText text={card.explanation} revealCloze />
                        </div>
                      )}

                      {diagnosisError && (
                        <div className="mt-2.5 rounded-lg border border-[var(--ps-negative)]/40 bg-[var(--ps-negative-soft)] px-3 py-2 text-xs text-[var(--ps-negative)]">
                          {diagnosisError}
                        </div>
                      )}

                      {diagnosis && (
                        <DiagnosisCallout
                          diagnosis={diagnosis}
                          alreadyAppended={isDiagnosisAlreadyAppended(card, diagnosis)}
                          appending={appendingCardId === card.id}
                          onAppend={() => void handleAppendDiagnosis(card, diagnosis)}
                          labels={diagnosisCalloutLabels}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}
            <PaginationBar
              totalItems={paginatedCards.totalItems}
              page={paginatedCards.page}
              pageSize={paginatedCards.pageSize}
              pageSizeOptions={[10, 20, 40]}
              onPageChange={paginatedCards.setPage}
              onPageSizeChange={paginatedCards.setPageSize}
            />
          </div>
        </div>
      )}
    </div>
  );
}
