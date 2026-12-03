import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Flame,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { RichText } from "../../shared/components/RichText";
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
  const { i18n } = useTranslation();
  const isZh = i18n.language === "zh-CN";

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
      setNotice(
        isZh
          ? "当前筛选条件下没有可用题目，请切换牌组或放宽范围。"
          : "No cards match the selected exam scope.",
      );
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
          elapsedMs: 2000,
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
          elapsedMs: 2000,
          mode: "visual",
          profileId: "desktop_card",
          flagForReview: false,
          burySiblings: false,
        });
      }
      await onRefreshAll();
      setHasReinforced(true);
      setNotice(
        isZh
          ? `已将 ${report.wrongCards.length} 道错题升为核心重练，并将 ${report.guessedCorrectCards.length} 道「蒙对」题记为 Hard 缩短复习间隔！`
          : `Queued ${report.wrongCards.length} missed (Again) and ${report.guessedCorrectCards.length} guessed-right (Hard) cards!`,
      );
    } finally {
      setReinforcing(false);
    }
  };

  const currentCard = examCards[currentIdx] ?? null;
  const answeredCount = examCards.filter((c) => {
    const a = answers[c.id];
    if (!a) return false;
    return c.cardType === "mcq" ? a.mcqChoice !== undefined : a.clozeCorrect !== undefined;
  }).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-indigo-400" />
            <h1 className="text-xl font-semibold text-white">
              {isZh ? "闭卷限时模拟考与薄弱点诊断" : "Closed-Book Mock Exam & Diagnostics"}
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-zinc-400">
            {isZh
              ? "打破「看完资料就以为学会」的错觉：闭卷随机抽题、交卷前不泄答案，考完自动聚类失分页码并一键强化进 FSRS 队列。"
              : "Verify real mastery under closed-book exam conditions. Automatically clusters weak slide pages and reinforces missed cards in FSRS."}
          </p>
        </div>

        {phase !== "setup" && (
          <button
            onClick={() => {
              setPhase("setup");
              setNotice(null);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isZh ? "重新组卷" : "New Exam"}</span>
          </button>
        )}
      </header>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {/* Phase 1: Setup */}
      {phase === "setup" && (
        <section className="max-w-2xl space-y-5 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6">
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <label className="mb-1.5 block text-zinc-400">
                {isZh ? "考试范围（牌组）" : "Target Deck"}
              </label>
              <select
                value={deckId}
                onChange={(e) => setDeckId(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100"
              >
                <option value="all">{isZh ? "全部牌组混合抽题" : "All Decks (Mixed)"}</option>
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.cardCount} {isZh ? "题" : "cards"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-zinc-400">
                {isZh ? "抽题策略" : "Question Scope"}
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as ExamScope)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100"
              >
                <option value="all">{isZh ? "全范围随机抽查（检验广度）" : "Full Random (Breadth)"}</option>
                <option value="high_yield">{isZh ? "仅重点/核心考点（S/A/B 级）" : "High-Yield Only"}</option>
                <option value="weak">{isZh ? "仅历史错题与复盘薄弱项" : "Weak & Flagged Only"}</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-zinc-400">
                {isZh ? "试卷题量" : "Question Count"}
              </label>
              <div className="flex gap-2">
                {[10, 20, 40].map((n) => (
                  <button
                    key={n}
                    onClick={() => setQuestionCount(n)}
                    className={`flex-1 rounded-lg border py-2 font-medium transition ${
                      questionCount === n
                        ? "border-indigo-500 bg-indigo-500/20 text-white"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400"
                    }`}
                  >
                    {n} {isZh ? "题" : "Q"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-zinc-400">
                {isZh ? "限时设置" : "Time Limit"}
              </label>
              <div className="flex gap-2">
                {[
                  [10, "10m"],
                  [15, "15m"],
                  [30, "30m"],
                  [0, isZh ? "不限时" : "Off"],
                ].map(([m, label]) => (
                  <button
                    key={String(m)}
                    onClick={() => setTimeLimitMin(Number(m))}
                    className={`flex-1 rounded-lg border py-2 font-medium transition ${
                      timeLimitMin === Number(m)
                        ? "border-indigo-500 bg-indigo-500/20 text-white"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-xs">
            <div>
              <div className="font-medium text-zinc-200">
                {isZh ? "选择题先隐选项（主动回忆）" : "Hide MCQ options first (Active Recall)"}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                {isZh
                  ? "先看题干回忆答案再展开随机洗牌后的选项，减少选项线索依赖"
                  : "Think from the stem before revealing shuffled options"}
              </div>
            </div>
            <input
              type="checkbox"
              checked={hideOptionsFirst}
              onChange={(e) => setHideOptionsFirst(e.target.checked)}
              className="h-4 w-4 accent-indigo-500"
            />
          </label>

          <button
            onClick={() => void handleStartExam()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 py-3 text-sm font-semibold text-white hover:bg-indigo-400"
          >
            <Play className="h-4 w-4" />
            <span>{isZh ? "开始闭卷模拟考试" : "Start Closed-Book Mock Exam"}</span>
          </button>
        </section>
      )}

      {/* Phase 2: Running Closed-Book Exam */}
      {phase === "running" && currentCard && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-semibold text-white">
                {isZh
                  ? `第 ${currentIdx + 1} / ${examCards.length} 题`
                  : `Question ${currentIdx + 1} / ${examCards.length}`}
              </span>
              <span className="text-zinc-400">
                {isZh
                  ? `已作答 ${answeredCount}/${examCards.length}`
                  : `Answered ${answeredCount}/${examCards.length}`}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {timeLimitMin > 0 && (
                <span
                  className={`flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono ${
                    remainingSec <= 60
                      ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                      : "border-zinc-700 bg-zinc-950 text-zinc-200"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>{formatClock(remainingSec)}</span>
                </span>
              )}
              <button
                onClick={handleSubmitExam}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500"
              >
                {isZh ? "交卷并诊断" : "Submit Exam"}
              </button>
            </div>
          </div>

          {/* Question Card */}
          <div className="space-y-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-6">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {currentCard.cardType === "mcq"
                  ? isZh
                    ? "闭卷单选题（交卷后统一判分）"
                    : "Multiple Choice"
                  : isZh
                    ? "闭卷主动回忆挖空题"
                    : "Active Recall Cloze"}
              </span>
              <span>
                {currentCard.sourceTitle} · P.{currentCard.pageNumber}
              </span>
            </div>

            <div className="text-base leading-relaxed text-zinc-100">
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
                  <span className="text-zinc-500">
                    {isZh ? "把握度自评：" : "Confidence: "}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(["confident", "guess"] as AnswerConfidence[]).map((level) => {
                      const active = (answers[currentCard.id]?.confidence ?? "confident") === level;
                      return (
                        <button
                          key={level}
                          onClick={() =>
                            setAnswers((prev) => ({
                              ...prev,
                              [currentCard.id]: { ...prev[currentCard.id], confidence: level },
                            }))
                          }
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? level === "guess"
                                ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                                : "border-emerald-500/60 bg-emerald-500/20 text-emerald-200"
                              : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {level === "confident"
                            ? isZh
                              ? "稳"
                              : "Sure"
                            : isZh
                              ? "蒙"
                              : "Guess"}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {hideOptionsFirst && !answers[currentCard.id]?.optionsRevealed ? (
                  <button
                    onClick={() =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentCard.id]: { ...prev[currentCard.id], optionsRevealed: true },
                      }))
                    }
                    className="rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                  >
                    {isZh ? "我已先独立回忆 → 显示随机选项" : "Recall Done → Reveal Shuffled Options"}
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
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [currentCard.id]: { ...prev[currentCard.id], mcqChoice: origIdx },
                              }))
                            }
                            className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                              selected
                                ? "border-indigo-500 bg-indigo-500/20 text-white"
                                : "border-zinc-800 bg-zinc-950/60 text-zinc-200 hover:border-zinc-700"
                            }`}
                          >
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-zinc-700 font-mono text-xs">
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
                    onClick={() =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentCard.id]: { ...prev[currentCard.id], clozeRevealed: true },
                      }))
                    }
                    className="rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                  >
                    {isZh ? "我已闭卷回忆完成 → 查看答案自评" : "Reveal Answer to Self-Grade"}
                  </button>
                ) : (
                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="text-xs text-zinc-300">
                      <span className="font-medium text-emerald-300">
                        {isZh ? "标准答案：" : "Answer: "}
                      </span>
                      <RichText text={currentCard.clozeAnswer || ""} revealCloze />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [currentCard.id]: { ...prev[currentCard.id], clozeCorrect: true },
                          }))
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          answers[currentCard.id]?.clozeCorrect === true
                            ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                            : "border-zinc-700 text-zinc-300"
                        }`}
                      >
                        {isZh ? "✓ 准确回忆（掌握）" : "✓ Recalled"}
                      </button>
                      <button
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [currentCard.id]: { ...prev[currentCard.id], clozeCorrect: false },
                          }))
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          answers[currentCard.id]?.clozeCorrect === false
                            ? "border-rose-500 bg-rose-500/20 text-rose-200"
                            : "border-zinc-700 text-zinc-300"
                        }`}
                      >
                        {isZh ? "✗ 模糊 / 没记住（计入失分）" : "✗ Missed"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-zinc-800 pt-4 text-xs">
              <button
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="rounded-lg border border-zinc-800 px-3 py-1.5 text-zinc-300 disabled:opacity-40"
              >
                {isZh ? "上一题" : "Previous"}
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
                      onClick={() => setCurrentIdx(idx)}
                      className={`h-6 w-6 rounded text-[10px] font-mono ${
                        idx === currentIdx
                          ? "bg-indigo-500 text-white"
                          : done
                            ? "bg-emerald-500/25 text-emerald-200"
                            : "bg-zinc-800 text-zinc-400"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <button
                disabled={currentIdx >= examCards.length - 1}
                onClick={() => setCurrentIdx((i) => Math.min(examCards.length - 1, i + 1))}
                className="rounded-lg bg-indigo-500 px-3 py-1.5 font-medium text-white disabled:opacity-40"
              >
                {isZh ? "下一题" : "Next"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phase 3: Diagnostic Report */}
      {phase === "report" && report && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-4">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="text-xs text-zinc-400">{isZh ? "模拟考得分率" : "Exam Score"}</div>
              <div className="mt-1 text-2xl font-bold text-white">{report.scorePct}%</div>
              <div className="text-[11px] text-zinc-400">
                {report.correctCount} / {report.total} {isZh ? "题正确" : "correct"}
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="text-xs text-zinc-400">{isZh ? "待补强错题数" : "Missed Cards"}</div>
              <div className="mt-1 text-2xl font-bold text-rose-300">{report.wrongCards.length}</div>
              <div className="text-[11px] text-zinc-400">
                {isZh
                  ? `涉及 ${report.weakSpots.length} 个薄弱课件页 · 蒙对隐患 ${report.guessedCorrectCards.length} 题`
                  : `Across ${report.weakSpots.length} slide pages · ${report.guessedCorrectCards.length} guessed right`}
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <div className="text-xs text-zinc-400">{isZh ? "闭卷用时" : "Time Taken"}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-indigo-300">
                {formatClock(finishedDurationSec)}
              </div>
            </div>
          </div>

          {(report.wrongCards.length > 0 || report.guessedCorrectCards.length > 0) && (
            <section className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-200">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  <span>{isZh ? "薄弱课件页码失分榜" : "Weak Slide Pages Ranking"}</span>
                </div>
                <button
                  disabled={reinforcing || hasReinforced}
                  onClick={() => void handleReinforceWrongCards()}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>
                    {reinforcing
                      ? "..."
                      : hasReinforced
                        ? isZh
                          ? "已加入强化队列 ✓"
                          : "Reinforced ✓"
                        : isZh
                          ? `一键强化（${report.wrongCards.length} 错题重练 + ${report.guessedCorrectCards.length} 蒙对降为 Hard）`
                          : `Reinforce (${report.wrongCards.length} missed + ${report.guessedCorrectCards.length} guessed)`}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {report.weakSpots.map((spot) => (
                  <span
                    key={`${spot.sourceTitle}-${spot.pageNumber}`}
                    className="rounded-lg border border-rose-500/30 bg-zinc-950/70 px-2.5 py-1 text-xs text-zinc-200"
                  >
                    {spot.sourceTitle} · <strong className="text-rose-300">P.{spot.pageNumber}</strong> (
                    {spot.count} {isZh ? "错" : "missed"})
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* Per-question breakdown */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-zinc-300">
              {isZh ? "逐题复盘与解析" : "Question-by-Question Review"}
            </h2>
            {examCards.map((card, idx) => {
              const ok = isCardCorrect(card, answers[card.id]);
              return (
                <div
                  key={card.id}
                  className={`rounded-xl border p-4 text-xs ${
                    ok
                      ? "border-emerald-500/25 bg-emerald-500/5"
                      : "border-rose-500/35 bg-rose-500/5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-medium text-white">
                      {ok ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-400" />
                      )}
                      <span>#{idx + 1}</span>
                      <span className="text-zinc-400">
                        {card.sourceTitle} · P.{card.pageNumber}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 text-zinc-100">
                    <RichText text={card.question} revealCloze />
                  </div>
                  {card.cardType === "mcq" && card.options && card.correctOptionIndex !== null && (
                    <div className="mt-1.5 text-emerald-300">
                      {isZh ? "正确答案：" : "Correct: "}
                      {String.fromCharCode(65 + card.correctOptionIndex)}.{" "}
                      <RichText text={card.options[card.correctOptionIndex] ?? ""} revealCloze />
                    </div>
                  )}
                  {card.explanation && (
                    <div className="mt-1.5 text-zinc-400">
                      <RichText text={card.explanation} revealCloze />
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </div>
      )}
    </div>
  );
}
