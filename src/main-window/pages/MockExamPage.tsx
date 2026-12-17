import { useExam } from "../../shared/study/activity";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { RichText } from "../../shared/components/RichText";
import { PaginationBar, usePagination } from "../../shared/components/PaginationBar";
import { Rating, scheduleCardReview } from "../../shared/fsrs/scheduler";
import {
  listCards,
  setCardImportance,
  submitCardReview,
  toggleCardFlag,
} from "../../shared/ipc/db";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CardRecord,
  type DeckRecord,
} from "../../shared/types";
import { loadStudyLanguagePrefs } from "../../shared/preferences/studyLanguage";
import { stripSupportLanguageText } from "../../shared/utils/bilingual";
import { createOptionOrder, type AnswerConfidence } from "../../shared/utils/mcq";

interface MockExamPageProps {
  decks: DeckRecord[];
  selectedDeckId: string;
  onRefreshAll: () => Promise<void>;
}

type ExamScope = "all" | "high_yield" | "weak";
type ExamPhase = "setup" | "running" | "report";

interface AnswerState {
  mcqChoice?: number;
  optionsRevealed?: boolean;
  confidence?: AnswerConfidence;
  clozeRevealed?: boolean;
  clozeCorrect?: boolean;
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatClock(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function MockExamPage({ decks, selectedDeckId, onRefreshAll }: MockExamPageProps) {
  const { t } = useTranslation();

  const [deckId, setDeckId] = useState<string>(selectedDeckId || "all");
  const [scope, setScope] = useState<ExamScope>("all");
  const [questionCount, setQuestionCount] = useState<number>(20);
  const [timeLimitMin, setTimeLimitMin] = useState<number>(15);
  const [hideOptionsFirst, setHideOptionsFirst] = useState<boolean>(false);

  const [phase, setPhase] = useState<ExamPhase>("setup");
  const [examCards, setExamCards] = useState<CardRecord[]>([]);
  const [optionOrders, setOptionOrders] = useState<Record<string, number[]>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>({});
  const [remainingSec, setRemainingSec] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [finishedDurationSec, setFinishedDurationSec] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [reinforcing, setReinforcing] = useState(false);
  const [hasReinforced, setHasReinforced] = useState(false);
  const langPrefs = useMemo(() => loadStudyLanguagePrefs(), [phase]);

  // Countdown timer during running exam
  useEffect(() => {
    if (phase !== "running" || timeLimitMin <= 0) return;
    const id = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setFinishedDurationSec(Math.round((Date.now() - startedAt) / 1000));
          setPhase("report");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase, timeLimitMin, startedAt]);

  const handleStartExam = async () => {
    setNotice(null);
    const pool = await listCards({
      deckId: deckId === "all" ? undefined : deckId,
    });
    let filtered = pool.filter((c) => !c.suspended);
    if (scope === "high_yield") {
      filtered = filtered.filter((c) => (c.importance ?? 1) >= 2);
    } else if (scope === "weak") {
      filtered = filtered.filter((c) => c.lapses > 0 || c.flaggedForReview);
    }

    if (filtered.length === 0) {
      setNotice(t("mockExamPage.noMatchingCards"));
      return;
    }

    const picked = shuffleArray(filtered).slice(0, Math.min(questionCount, filtered.length));
    const orders: Record<string, number[]> = {};
    for (const c of picked) {
      if (c.cardType === "mcq" && c.options?.length) {
        orders[c.id] = createOptionOrder(c.options.length);
      }
    }
    setExamCards(picked);
    setOptionOrders(orders);
    setAnswers({});
    setHasReinforced(false);
    setCurrentIdx(0);
    setStartedAt(Date.now());
    setRemainingSec(timeLimitMin * 60);
    setPhase("running");
  };

  // Keyboard shortcuts during running mock exam: 1-4 / A-D choose option, Arrows navigate
  useEffect(() => {
    if (phase !== "running") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const card = examCards[currentIdx];
      if (!card) return;
      if (e.key === "ArrowLeft" && currentIdx > 0) {
        e.preventDefault();
        setCurrentIdx((i) => Math.max(0, i - 1));
        return;
      }
      if ((e.key === "ArrowRight" || e.key === "Enter") && currentIdx < examCards.length - 1) {
        e.preventDefault();
        setCurrentIdx((i) => Math.min(examCards.length - 1, i + 1));
        return;
      }
      if (card.cardType === "mcq" && card.options?.length) {
        const keyMap: Record<string, number> = {
          "1": 0, "2": 1, "3": 2, "4": 3,
          a: 0, b: 1, c: 2, d: 3,
          A: 0, B: 1, C: 2, D: 3,
        };
        const dispIdx = keyMap[e.key];
        if (dispIdx !== undefined && dispIdx < card.options.length) {
          e.preventDefault();
          const order = optionOrders[card.id] ?? card.options.map((_, idx) => idx);
          const origIdx = order[dispIdx] ?? dispIdx;
          setAnswers((prev) => ({
            ...prev,
            [card.id]: { ...prev[card.id], mcqChoice: origIdx, optionsRevealed: true },
          }));
        }
      } else if (card.cardType === "cloze" && e.key === " ") {
        e.preventDefault();
        setAnswers((prev) => ({
          ...prev,
          [card.id]: { ...prev[card.id], clozeRevealed: true },
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, examCards, currentIdx, optionOrders]);

  const handleSubmitExam = () => {
    setFinishedDurationSec(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    setPhase("report");
  };

  const isCardCorrect = (card: CardRecord, ans?: AnswerState): boolean => {
    if (!ans) return false;
    if (card.cardType === "mcq") {
      return ans.mcqChoice !== undefined && ans.mcqChoice === card.correctOptionIndex;
    }
    return Boolean(ans.clozeCorrect);
  };

  const exam = useExam(phase==="running",phase==="report",examCards,currentIdx,answers,c=>{
    const a=answers[c.id];
    return (c.cardType==="mcq"?a?.mcqChoice:a?.clozeCorrect)===undefined ? undefined : isCardCorrect(c,a);
  });
  const report = useMemo(() => {
    if (phase !== "report") return null;
    const total = examCards.length;
    const wrongCards: CardRecord[] = [];
    const guessedCorrectCards: CardRecord[] = [];
    let correctCount = 0;

    for (const c of examCards) {
      const ans = answers[c.id];
      if (isCardCorrect(c, ans)) {
        correctCount++;
        if (ans?.confidence === "guess") {
          guessedCorrectCards.push(c);
        }
      } else {
        wrongCards.push(c);
      }
    }

    // Group weak spots by sourceTitle + pageNumber
    const weakMap = new Map<
      string,
      { sourceTitle: string; pageNumber: number; count: number; cards: CardRecord[] }
    >();
    for (const c of wrongCards) {
      const key = `${c.sourceTitle}::${c.pageNumber}`;
      const existing = weakMap.get(key);
      if (existing) {
        existing.count++;
        existing.cards.push(c);
      } else {
        weakMap.set(key, {
          sourceTitle: c.sourceTitle,
          pageNumber: c.pageNumber,
          count: 1,
          cards: [c],
        });
      }
    }

    const weakSpots = Array.from(weakMap.values()).sort((a, b) => b.count - a.count);
    const scorePct = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    return { total, correctCount, wrongCards, guessedCorrectCards, weakSpots, scorePct };
  }, [phase, examCards, answers]);

  const handleReinforceWrongCards = async () => {
    if (
      hasReinforced ||
      !report ||
      (report.wrongCards.length === 0 && report.guessedCorrectCards.length === 0)
    )
      return;
    setReinforcing(true);
    try {
      const now = new Date();
      for (const card of report.wrongCards) {
        const deck = decks.find((d) => d.id === card.deckId);
        const res = scheduleCardReview(cardRecordToFsrs(card), Rating.Again, now, {
          crunchMode: deck?.crunchMode,
          examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
        });
        await toggleCardFlag(card.id, true);
        await setCardImportance(card.id, 3);
        await submitCardReview({
          cardId: card.id,
          rating: Rating.Again,
          fsrsState: res.card.state,
          dueAt: res.card.due.toISOString(),
          stability: res.card.stability,
          difficulty: res.card.difficulty,
          elapsedDays: res.card.elapsed_days,
          scheduledDays: res.card.scheduled_days,
          learningSteps: res.card.learning_steps,
          reps: res.card.reps,
          lapses: res.card.lapses,
          lastReview: now.toISOString(),
          elapsedMs: 0,
          trace: {kind:"adjust",exam:exam.current.id},
          mode: "visual",
          profileId: "desktop_card",
          flagForReview: true,
          burySiblings: false,
        });
      }
      for (const card of report.guessedCorrectCards) {
        const deck = decks.find((d) => d.id === card.deckId);
        const res = scheduleCardReview(cardRecordToFsrs(card), Rating.Hard, now, {
          crunchMode: deck?.crunchMode,
          examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
        });
        await submitCardReview({
          cardId: card.id,
          rating: Rating.Hard,
          fsrsState: res.card.state,
          dueAt: res.card.due.toISOString(),
          stability: res.card.stability,
          difficulty: res.card.difficulty,
          elapsedDays: res.card.elapsed_days,
          scheduledDays: res.card.scheduled_days,
          learningSteps: res.card.learning_steps,
          reps: res.card.reps,
          lapses: res.card.lapses,
          lastReview: now.toISOString(),
          elapsedMs: 0,
          trace: {kind:"adjust",exam:exam.current.id},
          mode: "visual",
          profileId: "desktop_card",
          flagForReview: false,
          burySiblings: false,
        });
      }
      await onRefreshAll();
      setHasReinforced(true);
      setNotice(
        t("mockExamPage.reinforcedNotice", {
          wrong: report.wrongCards.length,
          guessed: report.guessedCorrectCards.length,
        }),
      );
    } finally {
      setReinforcing(false);
    }
  };

  const currentCard = examCards[currentIdx] ?? null;
  const paginatedBreakdown = usePagination(examCards, 10);
  const answeredCount = examCards.filter((c) => {
    const a = answers[c.id];
    if (!a) return false;
    return c.cardType === "mcq" ? a.mcqChoice !== undefined : a.clozeCorrect !== undefined;
  }).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[var(--ps-text)]">
            {t("mockExamPage.title")}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--ps-text-secondary)]">
            {t("mockExamPage.subtitle")}
          </p>
        </div>

        {phase !== "setup" && (
          <button
            type="button"
            onClick={() => {
              setPhase("setup");
              setNotice(null);
            }}
            className="ps-btn-secondary flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t("mockExamPage.newExam")}</span>
          </button>
        )}
      </header>

      {notice && (
        <div className="rounded-xl border border-[var(--ps-positive)]/35 bg-[var(--ps-positive-soft)] px-4 py-3 text-xs text-[var(--ps-positive)]">
          {notice}
        </div>
      )}

      {/* Phase 1: Setup */}
      {phase === "setup" && (
        <section className="max-w-2xl space-y-5 rounded-2xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-6">
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <label className="mb-1.5 block text-[var(--ps-text-secondary)]">
                {t("mockExamPage.targetDeck")}
              </label>
              <select
                value={deckId}
                onChange={(e) => setDeckId(e.target.value)}
                className="w-full rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[var(--ps-text)] focus-visible:outline-none"
              >
                <option value="all">{t("mockExamPage.allDecks")}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {t("mockExamPage.deckOption", { name: d.name, count: d.cardCount })}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[var(--ps-text-secondary)]">
                {t("mockExamPage.questionScope")}
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as ExamScope)}
                className="w-full rounded-lg border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-3 py-2 text-[var(--ps-text)] focus-visible:outline-none"
              >
                <option value="all">{t("mockExamPage.scopeAll")}</option>
                <option value="high_yield">{t("mockExamPage.scopeHighYield")}</option>
                <option value="weak">{t("mockExamPage.scopeWeak")}</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[var(--ps-text-secondary)]">
                {t("mockExamPage.questionCount")}
              </label>
              <div className="flex gap-2">
                {[10, 20, 40].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setQuestionCount(n)}
                    className={`flex-1 rounded-lg border py-2 font-medium tabular-nums transition ${
                      questionCount === n
                        ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                        : "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                    }`}
                  >
                    {t("mockExamPage.countOption", { count: n })}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[var(--ps-text-secondary)]">
                {t("mockExamPage.timeLimit")}
              </label>
              <div className="flex gap-2">
                {[
                  [10, "10m"],
                  [15, "15m"],
                  [30, "30m"],
                  [0, t("mockExamPage.timeOff")],
                ].map(([m, label]) => (
                  <button
                    key={String(m)}
                    type="button"
                    onClick={() => setTimeLimitMin(Number(m))}
                    className={`flex-1 rounded-lg border py-2 font-medium tabular-nums transition ${
                      timeLimitMin === Number(m)
                        ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-accent)]"
                        : "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)]/60 px-4 py-3 text-xs">
            <div>
              <div className="font-medium text-[var(--ps-text)]">
                {t("mockExamPage.hideOptionsTitle")}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--ps-text-muted)]">
                {t("mockExamPage.hideOptionsDesc")}
              </div>
            </div>
            <input
              type="checkbox"
              checked={hideOptionsFirst}
              onChange={(e) => setHideOptionsFirst(e.target.checked)}
              className="h-4 w-4"
            />
          </label>

          <button
            type="button"
            onClick={() => void handleStartExam()}
            className="ps-btn-primary flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold"
          >
            <Play className="h-4 w-4" />
            <span>{t("mockExamPage.startExam")}</span>
          </button>
        </section>
      )}

      {/* Phase 2: Running Closed-Book Exam */}
      {phase === "running" && currentCard && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] px-4 py-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold tabular-nums text-[var(--ps-text)]">
                {t("mockExamPage.questionProgress", {
                  current: currentIdx + 1,
                  total: examCards.length,
                })}
              </span>
              <span className="text-[var(--ps-text-secondary)] tabular-nums">
                {t("mockExamPage.answeredProgress", {
                  answered: answeredCount,
                  total: examCards.length,
                })}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {timeLimitMin > 0 && (
                <span
                  className={`flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono tabular-nums ${
                    remainingSec <= 60
                      ? "border-[var(--ps-negative)]/50 bg-[var(--ps-negative-soft)] text-[var(--ps-negative)]"
                      : "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text)]"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>{formatClock(remainingSec)}</span>
                </span>
              )}
              <button
                type="button"
                onClick={handleSubmitExam}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500"
              >
                {t("mockExamPage.submitExam")}
              </button>
            </div>
          </div>

          {/* Question Card */}
          <div className="space-y-4 rounded-2xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-6">
            <div className="flex items-center justify-between text-[11px] text-[var(--ps-text-secondary)]">
              <span>
                {currentCard.cardType === "mcq"
                  ? t("mockExamPage.typeMcq")
                  : t("mockExamPage.typeCloze")}
              </span>
              <span className="tabular-nums">
                {currentCard.sourceTitle} · P.{currentCard.pageNumber}
              </span>
            </div>

            <div className="text-base leading-relaxed text-[var(--ps-text)]">
              <RichText
                text={
                  langPrefs.mode === "bilingual" && langPrefs.supportVisibility !== "always_show"
                    ? stripSupportLanguageText(
                        currentCard.question,
                        langPrefs.targetLang,
                        langPrefs.supportLang,
                      )
                    : currentCard.question
                }
                revealCloze={Boolean(answers[currentCard.id]?.clozeRevealed)}
              />
            </div>

            {currentCard.cardType === "mcq" && currentCard.options ? (
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--ps-text-muted)]">
                    {t("mockExamPage.confidenceLabel")}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(["confident", "guess"] as AnswerConfidence[]).map((level) => {
                      const active = (answers[currentCard.id]?.confidence ?? "confident") === level;
                      return (
                        <button
                          key={level}
                          type="button"
                          onClick={() =>
                            setAnswers((prev) => ({
                              ...prev,
                              [currentCard.id]: { ...prev[currentCard.id], confidence: level },
                            }))
                          }
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? level === "guess"
                                ? "border-[var(--ps-warning)]/60 bg-[var(--ps-warning-soft)] text-[var(--ps-warning)]"
                                : "border-[var(--ps-positive)]/60 bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
                              : "border-[var(--ps-hairline-strong)] bg-[var(--ps-raised)] text-[var(--ps-text-secondary)] hover:text-[var(--ps-text)]"
                          }`}
                        >
                          {level === "confident"
                            ? t("mockExamPage.confidenceSure")
                            : t("mockExamPage.confidenceGuess")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {hideOptionsFirst && !answers[currentCard.id]?.optionsRevealed ? (
                  <button
                    type="button"
                    onClick={() =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentCard.id]: { ...prev[currentCard.id], optionsRevealed: true },
                      }))
                    }
                    className="rounded-lg border border-[var(--ps-accent)]/50 bg-[var(--ps-accent-soft)] px-4 py-2 text-xs font-medium text-[var(--ps-accent)] hover:brightness-110"
                  >
                    {t("mockExamPage.revealOptions")}
                  </button>
                ) : (
                  <div className="space-y-2">
                    {(optionOrders[currentCard.id] ?? currentCard.options.map((_, i) => i)).map(
                      (origIdx, dispIdx) => {
                        const opt = currentCard.options?.[origIdx] ?? "";
                        const selected = answers[currentCard.id]?.mcqChoice === origIdx;
                        return (
                          <button
                            key={origIdx}
                            type="button"
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [currentCard.id]: { ...prev[currentCard.id], mcqChoice: origIdx },
                              }))
                            }
                            className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                              selected
                                ? "border-[var(--ps-accent)] bg-[var(--ps-accent-soft)] text-[var(--ps-text)]"
                                : "border-[var(--ps-hairline)] bg-[var(--ps-raised)]/50 text-[var(--ps-text-secondary)] hover:border-[var(--ps-hairline-strong)] hover:text-[var(--ps-text)]"
                            }`}
                          >
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--ps-hairline-strong)] font-mono text-xs">
                              {String.fromCharCode(65 + dispIdx)}
                            </span>
                            <RichText text={opt} revealCloze />
                          </button>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 pt-2">
                {!answers[currentCard.id]?.clozeRevealed ? (
                  <button
                    type="button"
                    onClick={() =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentCard.id]: { ...prev[currentCard.id], clozeRevealed: true },
                      }))
                    }
                    className="rounded-lg border border-[var(--ps-accent)]/50 bg-[var(--ps-accent-soft)] px-4 py-2 text-xs font-medium text-[var(--ps-accent)] hover:brightness-110"
                  >
                    {t("mockExamPage.revealCloze")}
                  </button>
                ) : (
                  <div className="space-y-3 rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)]/70 p-4">
                    <div className="text-xs text-[var(--ps-text-secondary)]">
                      <span className="font-medium text-[var(--ps-positive)]">
                        {t("mockExamPage.standardAnswer")}
                      </span>
                      <RichText text={currentCard.clozeAnswer || ""} revealCloze />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [currentCard.id]: { ...prev[currentCard.id], clozeCorrect: true },
                          }))
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          answers[currentCard.id]?.clozeCorrect === true
                            ? "border-[var(--ps-positive)] bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
                            : "border-[var(--ps-hairline-strong)] text-[var(--ps-text-secondary)]"
                        }`}
                      >
                        {t("mockExamPage.clozeRecalled")}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [currentCard.id]: { ...prev[currentCard.id], clozeCorrect: false },
                          }))
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          answers[currentCard.id]?.clozeCorrect === false
                            ? "border-[var(--ps-negative)] bg-[var(--ps-negative-soft)] text-[var(--ps-negative)]"
                            : "border-[var(--ps-hairline-strong)] text-[var(--ps-text-secondary)]"
                        }`}
                      >
                        {t("mockExamPage.clozeMissed")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[var(--ps-hairline)] pt-4 text-xs">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 disabled:opacity-40"
              >
                {t("mockExamPage.previous")}
              </button>
              <div className="flex flex-wrap gap-1">
                {examCards.map((c, idx) => {
                  const a = answers[c.id];
                  const done =
                    c.cardType === "mcq"
                      ? a?.mcqChoice !== undefined
                      : a?.clozeCorrect !== undefined;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCurrentIdx(idx)}
                      className={`h-6 w-6 rounded font-mono text-[10px] tabular-nums ${
                        idx === currentIdx
                          ? "bg-[var(--ps-btn-primary-bg)] text-[var(--ps-btn-primary-text)]"
                          : done
                            ? "bg-[var(--ps-positive-soft)] text-[var(--ps-positive)]"
                            : "bg-[var(--ps-raised)] text-[var(--ps-text-muted)]"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={currentIdx >= examCards.length - 1}
                onClick={() => setCurrentIdx((i) => Math.min(examCards.length - 1, i + 1))}
                className="ps-btn-primary rounded-lg px-3 py-1.5 font-medium disabled:opacity-40"
              >
                {t("mockExamPage.next")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phase 3: Diagnostic Report */}
      {phase === "report" && report && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-4">
            <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
              <div className="text-xs text-[var(--ps-text-secondary)]">
                {t("mockExamPage.examScore")}
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--ps-text)]">
                {report.scorePct}%
              </div>
              <div className="text-[11px] tabular-nums text-[var(--ps-text-secondary)]">
                {t("mockExamPage.scoreCorrect", {
                  correct: report.correctCount,
                  total: report.total,
                })}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
              <div className="text-xs text-[var(--ps-text-secondary)]">
                {t("mockExamPage.missedCards")}
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--ps-negative)]">
                {report.wrongCards.length}
              </div>
              <div className="text-[11px] tabular-nums text-[var(--ps-text-secondary)]">
                {t("mockExamPage.missedSummary", {
                  pages: report.weakSpots.length,
                  guessed: report.guessedCorrectCards.length,
                })}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-card)] p-4">
              <div className="text-xs text-[var(--ps-text-secondary)]">
                {t("mockExamPage.timeTaken")}
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--ps-accent)]">
                {formatClock(finishedDurationSec)}
              </div>
            </div>
          </div>

          {(report.wrongCards.length > 0 || report.guessedCorrectCards.length > 0) && (
            <section className="space-y-3 rounded-xl border border-[var(--ps-negative)]/35 bg-[var(--ps-negative-soft)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ps-negative)]">
                  <AlertTriangle className="h-4 w-4 text-[var(--ps-negative)]" />
                  <span>{t("mockExamPage.weakPagesRanking")}</span>
                </div>
                <button
                  type="button"
                  disabled={reinforcing || hasReinforced}
                  onClick={() => void handleReinforceWrongCards()}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>
                    {reinforcing
                      ? "..."
                      : hasReinforced
                        ? t("mockExamPage.reinforcedBtn")
                        : t("mockExamPage.reinforceBtn", {
                            wrong: report.wrongCards.length,
                            guessed: report.guessedCorrectCards.length,
                          })}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {report.weakSpots.map((spot) => (
                  <span
                    key={`${spot.sourceTitle}-${spot.pageNumber}`}
                    className="rounded-lg border border-[var(--ps-negative)]/30 bg-[var(--ps-card)] px-2.5 py-1 text-xs tabular-nums text-[var(--ps-text)]"
                  >
                    {spot.sourceTitle} ·{" "}
                    <strong className="text-[var(--ps-negative)]">P.{spot.pageNumber}</strong> (
                    {t("mockExamPage.spotMissed", { count: spot.count })})
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Per-question breakdown */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-[var(--ps-text-secondary)]">
              {t("mockExamPage.questionReviewTitle")}
            </h2>
            {paginatedBreakdown.pageItems.map((card, idx) => {
              const displayIdx =
                (paginatedBreakdown.page - 1) * paginatedBreakdown.pageSize + idx + 1;
              const ok = isCardCorrect(card, answers[card.id]);
              return (
                <div
                  key={card.id}
                  className={`rounded-xl border p-4 text-xs ${
                    ok
                      ? "border-[var(--ps-positive)]/30 bg-[var(--ps-positive-soft)]"
                      : "border-[var(--ps-negative)]/35 bg-[var(--ps-negative-soft)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--ps-text)]">
                      {ok ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--ps-positive)]" />
                      ) : (
                        <XCircle className="h-4 w-4 text-[var(--ps-negative)]" />
                      )}
                      <span className="tabular-nums">#{displayIdx}</span>
                      <span className="tabular-nums text-[var(--ps-text-secondary)]">
                        {card.sourceTitle} · P.{card.pageNumber}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 text-[var(--ps-text)]">
                    <RichText text={card.question} revealCloze />
                  </div>
                  {card.cardType === "mcq" && card.options && card.correctOptionIndex !== null && (
                    <div className="mt-1.5 text-[var(--ps-positive)]">
                      {t("mockExamPage.correctAnswerLabel")}
                      {String.fromCharCode(65 + card.correctOptionIndex)}.{" "}
                      <RichText text={card.options[card.correctOptionIndex] ?? ""} revealCloze />
                    </div>
                  )}
                  {card.explanation && (
                    <div className="mt-1.5 text-[var(--ps-text-secondary)]">
                      <RichText text={card.explanation} revealCloze />
                    </div>
                  )}
                </div>
              );
            })}
            <PaginationBar
              totalItems={paginatedBreakdown.totalItems}
              page={paginatedBreakdown.page}
              pageSize={paginatedBreakdown.pageSize}
              pageSizeOptions={[10, 20, 40]}
              onPageChange={paginatedBreakdown.setPage}
              onPageSizeChange={paginatedBreakdown.setPageSize}
            />
          </section>
        </div>
      )}
    </div>
  );
}
