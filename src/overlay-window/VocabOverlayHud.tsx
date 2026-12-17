import {StudyStrip} from "../shared/study/Stats";
import { useAttempt,elapsed,practice,record } from "../shared/study/activity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  CheckCircle2,
  Eye,
  Headphones,
  HelpCircle,
  Lock,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Unlock,
  Volume2,
  X,
} from "lucide-react";
import {
  getVocabDailyNewCounts,
  listCards,
  submitCardReview,
  subscribeDataChanged,
  toggleCardSuspended,
  undoLastReview,
  updateVocabDeckConfig,
} from "../shared/ipc/db";
import {
  isTauriRuntime,
  notifyCardReviewed,
  setOverlayClickThrough,
  triggerPanicMode,
  optionColumns,
  type OverlayThemeId,
} from "../shared/ipc/overlay";
import type { SaoVariant } from "../shared/preferences/theme";
import { recordGameSessionReview, triggerGamepadRumble } from "../shared/ipc/feedback";
import { Rating, scheduleCardReview, type Grade } from "../shared/fsrs/scheduler";
import {
  cardRecordToFsrs,
  type CardRecord,
  type DeckRecord,
  type OverlayRuntimeState,
  type VocabDrillMode,
} from "../shared/types";
import {
  addDailyNewBonus,
  parseVocabCardMeta,
  parseVocabDeckConfig,
} from "../shared/vocab/vocabMeta";
import {
  buildVocabSessionQueue,
  requeueMissedVocabCard,
} from "../shared/vocab/vocabQueue";
import { buildVocabMcqOptions } from "../shared/vocab/distractorEngine";
import { buildContextClozePrompt } from "../shared/vocab/contextCloze";
import {
  speakVocabExample,
  speakVocabHeadword,
  stopVocabAudio,
} from "../shared/vocab/vocabAudio";

interface VocabOverlayHudProps {
  deck: DeckRecord;
  overlay: OverlayRuntimeState;
  isSao: boolean;
  saoVariant?: SaoVariant;
  overlayTheme?: OverlayThemeId;
  cardRef: React.RefObject<HTMLDivElement | null>;
  effectivelyUnlocked: boolean;
  hotkeyHints: {
    flip: string;
    lock: string;
    panic: string;
    undo: string;
    replay: string;
    choices: string[];
  };
}

type UndoAction =
  | { kind: "review"; card: CardRecord; queueIdx: number; wasSnowball: boolean; attemptId:string }
  | { kind: "suspend"; card: CardRecord; queueIdx: number };

const DRILL_MODE_TABS: { id: VocabDrillMode; label: string }[] = [
  { id: "mcq", label: "选义" },
  { id: "flashcard", label: "闪卡" },
  { id: "listen", label: "听辨" },
  { id: "context_cloze", label: "语境" },
];

export function VocabOverlayHud({
  deck,
  overlay,
  isSao,
  saoVariant = "ordinal",
  overlayTheme = "compact_card",
  cardRef,
  effectivelyUnlocked,
  hotkeyHints,
}: VocabOverlayHudProps) {
  const [deckConfig, setDeckConfig] = useState(() =>
    parseVocabDeckConfig(deck.vocabConfigJson),
  );
  const [allDeckCards, setAllDeckCards] = useState<CardRecord[]>([]);
  const [queue, setQueue] = useState<CardRecord[]>([]);
  const [roundCount,round]=useState(0);
  const [queueIdx, setQueueIdx] = useState(0);
  const [learnedNewToday, setLearnedNewToday] = useState(0);
  const [dueReviewTotal, setDueReviewTotal] = useState(0);
  const [newAssignedTotal, setNewAssignedTotal] = useState(0);
  const [totalNewAvailable, setTotalNewAvailable] = useState(0);
  const [effectiveDailyCap, setEffectiveDailyCap] = useState(20);
  const [loading, setLoading] = useState(true);

  const [drillMode, setDrillMode] = useState<VocabDrillMode>(
    () => parseVocabDeckConfig(deck.vocabConfigJson).defaultDrillMode,
  );
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [focusedOption, setFocusedOption] = useState(0);
  const [snowballHint, setSnowballHint] = useState<string | null>(null);
  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [showHotkeys, setShowHotkeys] = useState(false);

  // Track cards that already failed once in this session so snowball retries don't double-penalize FSRS
  const snowballCardIdsRef = useRef<Set<string>>(new Set());

  const undoTimerRef = useRef<number | null>(null);
  const lastSpokenCardKeyRef = useRef<string>("");

  useEffect(() => {
    const parsed = parseVocabDeckConfig(deck.vocabConfigJson);
    setDeckConfig(parsed);
  }, [deck.vocabConfigJson]);

  const loadVocabDeck = useCallback(async () => {
    setLoading(true);
    try {
      const cfg = parseVocabDeckConfig(deck.vocabConfigJson);
      setDeckConfig(cfg);
      const [cards, dailyNewMap] = await Promise.all([
        listCards({ deckId: deck.id, onlyDue: false }),
        getVocabDailyNewCounts(),
      ]);
      const learnedToday = dailyNewMap[deck.id] ?? 0;
      const built = buildVocabSessionQueue(cards, cfg, learnedToday);
      setAllDeckCards(cards);
      setQueue(built.queue);
      setQueueIdx(0);
      setLearnedNewToday(built.learnedNewToday);
      setDueReviewTotal(built.dueReviewCount);
      setNewAssignedTotal(built.newAssignedCount);
      setTotalNewAvailable(built.totalNewAvailable);
      setEffectiveDailyCap(built.effectiveDailyNewLimit);
      setRevealed(false);
      setSelectedOption(null);
      setFocusedOption(0);
      setSnowballHint(null);
      snowballCardIdsRef.current.clear();
      lastSpokenCardKeyRef.current = "";
    } finally {
      setLoading(false);
    }
  }, [deck.id, deck.vocabConfigJson]);

  useEffect(() => {
    void loadVocabDeck();
  }, [loadVocabDeck]);

  // Reload if deck data changed externally (e.g. user imported words in main window)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void subscribeDataChanged(() => {
      // Only refresh if queue is currently empty to avoid disrupting active session queue
      setQueue((curr) => {
        if (curr.length === 0) {
          void loadVocabDeck();
        }
        return curr;
      });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [loadVocabDeck]);

  const currentCard = queue[queueIdx] ?? null;
  const watch=useAttempt(currentCard?.id+":"+queueIdx,overlay.visible&&!overlay.panicHidden,true);
  const currentMeta = useMemo(
    () => (currentCard ? parseVocabCardMeta(currentCard) : null),
    [currentCard],
  );

  // Instant 4-choice options for MCQ / Listen modes
  const mcqSet = useMemo(() => {
    if (!currentCard) return null;
    if (drillMode !== "mcq" && drillMode !== "listen") return null;
    return buildVocabMcqOptions(
      currentCard,
      allDeckCards,
      currentCard.id.length * 31 + queueIdx * 17 + currentCard.reps * 13,
    );
  }, [currentCard, allDeckCards, drillMode, queueIdx]);

  // Context cloze prompt
  const contextCloze = useMemo(() => {
    if (!currentMeta || drillMode !== "context_cloze") return null;
    return buildContextClozePrompt(currentMeta);
  }, [currentMeta, drillMode]);

  // Effective drill mode (graceful fallback if pool < 4 or example missing)
  const effectiveMode: VocabDrillMode = useMemo(() => {
    if ((drillMode === "mcq" || drillMode === "listen") && !mcqSet) {
      return drillMode === "listen" ? "listen" : "flashcard";
    }
    if (drillMode === "context_cloze" && !contextCloze) {
      return "flashcard";
    }
    return drillMode;
  }, [drillMode, mcqSet, contextCloze]);

  const handlePlayHeadword = useCallback(async () => {
    if (!currentCard) return;
    setSpeaking(true);
    try {
      await speakVocabHeadword(currentCard, deckConfig);
    } finally {
      setSpeaking(false);
    }
  }, [currentCard, deckConfig]);

  const handlePlayExample = useCallback(async () => {
    if (!currentCard) return;
    setSpeaking(true);
    try {
      await speakVocabExample(currentCard, deckConfig);
    } finally {
      setSpeaking(false);
    }
  }, [currentCard, deckConfig]);

  // Auto-speak headword when a new card appears
  useEffect(() => {
    if (!currentCard || !overlay.visible || overlay.panicHidden) return;
    const key = `${currentCard.id}:${queueIdx}`;
    if (lastSpokenCardKeyRef.current === key) return;
    lastSpokenCardKeyRef.current = key;

    void handlePlayHeadword();
  }, [currentCard, queueIdx, overlay.visible, overlay.panicHidden, handlePlayHeadword]);

  useEffect(() => {
    return () => stopVocabAudio();
  }, []);

  const scheduleUndoClear = useCallback((action: UndoAction) => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    setUndoAction(action);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoAction(null);
      undoTimerRef.current = null;
    }, 5000);
  }, []);

  const advanceToNextCard = useCallback(() => {
    stopVocabAudio();
    setRevealed(false);
    setSelectedOption(null);
    setFocusedOption(0);
    setSnowballHint(null);
    setQueueIdx((prev) => prev + 1);
  }, []);

  const submitVocabGrade = useCallback(
    async (card: CardRecord, grade: Grade, isMcqFlow: boolean) => {
      const trace={...watch.current.sample(card.id,"vocab",isMcqFlow?grade!==Rating.Again:undefined,"overlay"),deck:card.deckId,card:card.id,rating:grade};
      const elapsedMs=elapsed(trace);
      const isSnowballRetry = snowballCardIdsRef.current.has(card.id);
      const isWrong = grade === Rating.Again;

      if (isWrong) {
        snowballCardIdsRef.current.add(card.id);
        setQueue((prev) => requeueMissedVocabCard(prev, queueIdx, card, 4));
        setSnowballHint("将在 4 词后当轮重现巩固");
        void triggerGamepadRumble("wrong");
      } else {
        snowballCardIdsRef.current.delete(card.id);
        setSnowballHint(null);
        void triggerGamepadRumble("correct");
      }

      // Only persist FSRS review on the first attempt of this card in the session (or if missed again)
      if (!isSnowballRetry) {
        const fsrsCard = cardRecordToFsrs(card);
        const now = new Date();
        const scheduled = scheduleCardReview(fsrsCard, grade, now);
        const nextCard = scheduled.card;
        try {
          await submitCardReview({
            trace,
            cardId: card.id,
            rating: grade,
            fsrsState: nextCard.state,
            dueAt: nextCard.due.toISOString(),
            stability: nextCard.stability,
            difficulty: nextCard.difficulty,
            elapsedDays: nextCard.elapsed_days,
            scheduledDays: nextCard.scheduled_days,
            learningSteps: nextCard.learning_steps,
            reps: nextCard.reps,
            lapses: nextCard.lapses,
            lastReview: now.toISOString(),
            elapsedMs,
            mode: "visual",
            profileId: overlay.activeProfileId,
            flagForReview: isWrong,
            burySiblings: false,
          });
          if (card.reps === 0) {
            setLearnedNewToday((v) => v + 1);
          }
          await notifyCardReviewed();
          void recordGameSessionReview(!isWrong);
        } catch {
          // Non-fatal in preview mode
        }
      }

      if(isSnowballRetry)await practice(trace);
      round(n=>n+1);
      scheduleUndoClear({
        attemptId:trace.id,
        kind: "review",
        card,
        queueIdx,
        wasSnowball: isSnowballRetry,
      });

      if (isMcqFlow) {
        // Strictly stay on the reveal view until user manually presses Confirm/Space
        setRevealed(true);
        if (deckConfig.autoSpeakExampleOnReveal) {
          void speakVocabExample(card, deckConfig);
        }
      } else {
        advanceToNextCard();
      }
    },
    [
      queueIdx,
      overlay.activeProfileId,
      deckConfig,
      scheduleUndoClear,
      advanceToNextCard,
    ],
  );

  const handleSelectMcq = useCallback(
    (idx: number) => {
      if (!currentCard || !mcqSet || revealed) return;
      if (idx < 0 || idx >= mcqSet.options.length) return;
      setSelectedOption(idx);
      setFocusedOption(idx);
      const isCorrect = idx === mcqSet.correctIndex;
      void submitVocabGrade(currentCard, isCorrect ? Rating.Good : Rating.Again, true);
    },
    [currentCard, mcqSet, revealed, submitVocabGrade],
  );

  const handleCutWord = useCallback(async () => {
    if (!currentCard) return;
    stopVocabAudio();
    try {
      await toggleCardSuspended(currentCard.id, true);
    } catch {
      // ignore in preview
    }
    const cutCard = currentCard;
    const cutIdx = queueIdx;
    setQueue((prev) => prev.filter((c, i) => !(i >= cutIdx && c.id === cutCard.id)));
    setRevealed(false);
    setSelectedOption(null);
    setFocusedOption(0);
    setSnowballHint(null);
    scheduleUndoClear({ kind: "suspend", card: cutCard, queueIdx: cutIdx });
  }, [currentCard, queueIdx, scheduleUndoClear]);

  const handleUndo = useCallback(async () => {
    if (!undoAction) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoAction(null);
    if (undoAction.kind === "suspend") {
      try {
        await toggleCardSuspended(undoAction.card.id, false);
      } catch {
        // ignore
      }
      setQueue((prev) => {
        const next = [...prev];
        next.splice(Math.min(undoAction.queueIdx, next.length), 0, undoAction.card);
        return next;
      });
      setQueueIdx(undoAction.queueIdx);
      setRevealed(false);
      setSelectedOption(null);
      return;
    }

    round(n=>Math.max(0,n-1));
    if (undoAction.wasSnowball)await record({op:"undo",id:undoAction.attemptId,start:0,end:0});
    if (!undoAction.wasSnowball) {
      try {
        await undoLastReview(undoAction.card.id);
      } catch {
        // ignore
      }
    }
    setQueueIdx(undoAction.queueIdx);
    setRevealed(false);
    setSelectedOption(null);
    setSnowballHint(null);
  }, [undoAction]);

  const handleBonusNewWords = useCallback(async () => {
    const nextCfg = addDailyNewBonus(deckConfig, 10);
    try {
      await updateVocabDeckConfig(deck.id, JSON.stringify(nextCfg));
    } catch {
      // ignore
    }
    setDeckConfig(nextCfg);
    const [cards, dailyNewMap] = await Promise.all([
      listCards({ deckId: deck.id, onlyDue: false }),
      getVocabDailyNewCounts(),
    ]);
    const built = buildVocabSessionQueue(cards, nextCfg, dailyNewMap[deck.id] ?? 0);
    setAllDeckCards(cards);
    setQueue(built.queue);
    setQueueIdx(0);
    setLearnedNewToday(built.learnedNewToday);
    setDueReviewTotal(built.dueReviewCount);
    setNewAssignedTotal(built.newAssignedCount);
    setTotalNewAvailable(built.totalNewAvailable);
    setEffectiveDailyCap(built.effectiveDailyNewLimit);
    setRevealed(false);
    setSelectedOption(null);
  }, [deck.id, deckConfig]);

  const handleFlipOrConfirm = useCallback(() => {
    if (!currentCard) return;
    const isMcqDriven =
      (effectiveMode === "mcq" || effectiveMode === "listen") && Boolean(mcqSet);

    if (isMcqDriven) {
      if (!revealed) {
        handleSelectMcq(focusedOption);
      } else {
        advanceToNextCard();
      }
      return;
    }

    // Flashcard / Context Cloze
    if (!revealed) {
      setRevealed(true);
      if (deckConfig.autoSpeakExampleOnReveal) {
        void speakVocabExample(currentCard, deckConfig);
      }
    } else {
      // Confirm after reveal defaults to Good
      void submitVocabGrade(currentCard, Rating.Good, false);
    }
  }, [
    currentCard,
    effectiveMode,
    mcqSet,
    revealed,
    focusedOption,
    handleSelectMcq,
    advanceToNextCard,
    deckConfig,
    submitVocabGrade,
  ]);

  // Global hotkey bindings
  const actionRef = useRef({
    onChoice: (_i: number) => {},
    onCycle: (_d: -1 | 1) => {},
    onFlipOrConfirm: () => {},
    onReplayVoice: () => {},
    onCutWord: () => {},
    onUndo: () => {},
  });

  actionRef.current = {
    onChoice: (idx: number) => {
      if (!currentCard) return;
      const isMcqDriven =
        (effectiveMode === "mcq" || effectiveMode === "listen") && Boolean(mcqSet);
      if (isMcqDriven) {
        if (!revealed) {
          handleSelectMcq(idx);
        } else {
          advanceToNextCard();
        }
        return;
      }
      if (!revealed) {
        setRevealed(true);
        return;
      }
      if (idx === 0) void submitVocabGrade(currentCard, Rating.Again, false);
      else if (idx === 1) void submitVocabGrade(currentCard, Rating.Hard, false);
      else if (idx === 2) void submitVocabGrade(currentCard, Rating.Good, false);
      else if (idx === 3) void handleCutWord();
    },
    onCycle: (delta: -1 | 1) => {
      if (revealed || !mcqSet) return;
      setFocusedOption((prev) => (prev + delta + mcqSet.options.length) % mcqSet.options.length);
    },
    onFlipOrConfirm: handleFlipOrConfirm,
    onReplayVoice: () => {
      if (revealed && currentMeta?.example) {
        void handlePlayExample();
      } else {
        void handlePlayHeadword();
      }
    },
    onCutWord: () => void handleCutWord(),
    onUndo: () => void handleUndo(),
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<string>("playscholar://hotkey-action", (event) => {
      if (cancelled) return;
      switch (event.payload) {
        case "choice0":
          actionRef.current.onChoice(0);
          break;
        case "choice1":
          actionRef.current.onChoice(1);
          break;
        case "choice2":
          actionRef.current.onChoice(2);
          break;
        case "choice3":
          actionRef.current.onChoice(3);
          break;
        case "cyclePrev":
          actionRef.current.onCycle(-1);
          break;
        case "cycleNext":
          actionRef.current.onCycle(1);
          break;
        case "flip":
        case "confirm":
          actionRef.current.onFlipOrConfirm();
          break;
        case "replayVoice":
          actionRef.current.onReplayVoice();
          break;
        case "flagReview":
          actionRef.current.onCutWord();
          break;
        case "undoReview":
          actionRef.current.onUndo();
          break;
        default:
          break;
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const progressPct =
    queue.length > 0 ? Math.min(100, Math.round((queueIdx / queue.length) * 100)) : 100;


  const accentText = isSao ? "text-[var(--sao-cyan)]" : "text-[var(--ps-hud-accent)]";
  const accentBg = isSao
    ? "bg-[var(--sao-cyan-soft)] text-[var(--sao-cyan)] border-[var(--sao-cyan)]/50"
    : "bg-[var(--ps-hud-accent)]/18 text-[var(--ps-hud-accent)] border-[var(--ps-hud-accent)]/45";

  const hudBody = (
    <div className="flex w-full flex-col overflow-hidden select-none">
      <StudyStrip count={roundCount} />
      {/* Top Header & Progress */}
      <div
        data-tauri-drag-region
        className={`flex items-center justify-between gap-2 border-b px-3.5 py-2 ${
          isSao ? "border-[var(--sao-border)] bg-black/20" : "border-white/10 bg-white/[0.03]"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className={`truncate text-xs font-semibold ${accentText}`}>
            {deck.name}
          </span>
          <span className="shrink-0 rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 tabular-nums">
            复习 {dueReviewTotal} · 新词 {learnedNewToday}/{effectiveDailyCap}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {undoAction && (
            <button
              type="button"
              onClick={() => void handleUndo()}
              title={`撤销 (${hotkeyHints.undo})`}
              className="flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/25"
            >
              <RotateCcw className="h-3 w-3" />
              撤销
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowHotkeys((v) => !v)}
            title="快捷键速查"
            className={`rounded-md p-1 transition ${
              showHotkeys
                ? "bg-white/15 text-white"
                : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void setOverlayClickThrough(!overlay.clickThrough)}
            title={effectivelyUnlocked ? "锁定穿透" : "解锁交互"}
            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            {effectivelyUnlocked ? (
              <Unlock className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void triggerPanicMode()}
            title={`紧急隐藏 (${hotkeyHints.panic})`}
            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Slim Progress Bar (SAO HP bar style in SAO mode) */}
      <div className="h-1 w-full bg-white/5">
        <div
          className={`h-full transition-all duration-300 ${isSao ? "sao-hp-fill" : ""}`}
          style={{
            width: `${progressPct}%`,
            backgroundColor: isSao ? "var(--sao-cyan)" : "var(--ps-hud-accent)",
          }}
        />
      </div>

      {/* On-demand Hotkey Legend */}
      {showHotkeys && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/10 bg-black/35 px-3.5 py-1.5 font-mono text-[10px] text-zinc-300">
          <span>选义: {hotkeyHints.choices.slice(0, 4).join("/") || "1-4"}</span>
          <span>确认/下一词: {hotkeyHints.flip || "Space"}</span>
          <span>重播: {hotkeyHints.replay || "点击"}</span>
          <span>撤销: {hotkeyHints.undo}</span>
          <span>穿透锁: {hotkeyHints.lock}</span>
        </div>
      )}

      {/* 4 Drill-Mode Switcher Pills */}
      <div className="flex items-center justify-between gap-2 border-b border-white/8 px-3.5 py-1.5">
        <div className="flex items-center gap-1">
          {DRILL_MODE_TABS.map((tab) => {
            const active = drillMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setDrillMode(tab.id);
                  setRevealed(false);
                  setSelectedOption(null);
                  setFocusedOption(0);
                }}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? accentBg
                    : "border-transparent text-zinc-400 hover:bg-white/8 hover:text-zinc-200"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {currentCard && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handlePlayHeadword()}
              title={`重播发音 (${hotkeyHints.replay || "点击"})`}
              className={`rounded-md p-1 transition ${
                speaking
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleCutWord()}
              title="斩词 / 标熟（永久跳过此熟词）"
              className="flex items-center gap-0.5 rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-emerald-400/40 hover:bg-emerald-500/15 hover:text-emerald-200"
            >
              <Scissors className="h-3 w-3" />
              斩词
            </button>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      <div className="flex flex-col gap-3 px-4 py-3.5">
        {loading ? (
          <div className="py-6 text-center text-xs text-zinc-400">正在加载词书队列...</div>
        ) : !currentCard || !currentMeta ? (
          <div className="flex flex-col items-center gap-2.5 py-5 text-center">
            <CheckCircle2 className="h-8 w-8 text-emerald-400" />
            <div className="text-sm font-semibold text-zinc-100">
              今日词书任务已完成！
            </div>
            <div className="text-xs text-zinc-400">
              已学新词 {learnedNewToday}/{effectiveDailyCap} · 本轮新词配额 {newAssignedTotal}
              {totalNewAvailable > newAssignedTotal
                ? ` · 词库剩余未学 ${totalNewAvailable - newAssignedTotal} 词`
                : ""}
            </div>
            {totalNewAvailable > newAssignedTotal && (
              <button
                type="button"
                onClick={() => void handleBonusNewWords()}
                className={`mt-1 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${accentBg} hover:brightness-110`}
              >
                <Plus className="h-3.5 w-3.5" />
                +10 今日新词加练
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Headword / Blind Listen / Context Cloze Prompt */}
            {effectiveMode === "listen" && !revealed ? (
              <div className="flex flex-col items-center gap-2 py-3 text-center">
                <button
                  type="button"
                  onClick={() => void handlePlayHeadword()}
                  className={`flex h-12 w-12 items-center justify-center rounded-full border transition ${
                    speaking
                      ? "scale-105 border-emerald-400/60 bg-emerald-500/20 text-emerald-300"
                      : "border-white/15 bg-white/8 text-zinc-200 hover:bg-white/15"
                  }`}
                >
                  <Headphones className="h-6 w-6" />
                </button>
                <div className="text-xs text-zinc-400">
                  纯听辨模式 · 点击或按 {hotkeyHints.replay || "重播键"} 听发音
                </div>
              </div>
            ) : effectiveMode === "context_cloze" && contextCloze && !revealed ? (
              <div className="flex flex-col gap-1.5 py-1">
                <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  语境挖空
                </div>
                <div className="text-sm leading-relaxed text-zinc-100">
                  {contextCloze.maskedSentence}
                </div>
                {currentMeta.meaning && (
                  <div className="text-xs text-zinc-400">
                    提示：{currentMeta.pos ? `${currentMeta.pos} ` : ""}
                    {currentMeta.meaning}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1 py-1 text-center">
                <div className="text-2xl font-bold tracking-tight text-white">
                  {currentMeta.word}
                </div>
                {(currentMeta.reading || currentMeta.phonetic || currentMeta.pos) && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-zinc-400">
                    {currentMeta.pos && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                        {currentMeta.pos}
                      </span>
                    )}
                    {currentMeta.reading && (
                      <span className="text-amber-200/90">{currentMeta.reading}</span>
                    )}
                    {currentMeta.phonetic && (
                      <span className="font-mono text-zinc-400">{currentMeta.phonetic}</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Instant 4-Choice MCQ Options (2x2 in banner/focus, 1-col in compact/sidebar) */}
            {(effectiveMode === "mcq" || effectiveMode === "listen") && mcqSet && (
              <div className={`grid gap-1.5 ${optionColumns(overlayTheme)}`}>
                {mcqSet.options.map((opt, idx) => {
                  const isCorrect = idx === mcqSet.correctIndex;
                  const isSelected = idx === selectedOption;
                  const isFocused = !revealed && idx === focusedOption;

                  let optStyle =
                    "border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/10";
                  if (revealed) {
                    if (isCorrect) {
                      optStyle =
                        "border-emerald-400/60 bg-emerald-500/20 text-emerald-100 font-medium";
                    } else if (isSelected) {
                      optStyle = "border-rose-400/60 bg-rose-500/20 text-rose-100";
                    } else {
                      optStyle = "border-white/5 bg-white/[0.02] text-zinc-500";
                    }
                  } else if (isFocused) {
                    optStyle = isSao
                      ? "border-amber-400/60 bg-amber-500/15 text-amber-50"
                      : "border-[#d99b3c]/60 bg-[#d99b3c]/15 text-white";
                  }

                  return (
                    <button
                      key={`${idx}-${opt}`}
                      type="button"
                      onClick={() => handleSelectMcq(idx)}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${optStyle}`}
                    >
                      <kbd className="shrink-0 rounded border border-white/15 bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {hotkeyHints.choices[idx] || String(idx + 1)}
                      </kbd>
                      <span className="min-w-0 flex-1 truncate">{opt}</span>
                      {revealed && isCorrect && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Revealed Details: Full Meaning + Example + Confusables */}
            {revealed && (
              <div className="flex flex-col gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-zinc-100">
                    {currentMeta.pos ? `${currentMeta.pos} ` : ""}
                    {currentMeta.detailedMeaning || currentMeta.meaning}
                  </div>
                  {snowballHint && (
                    <span className="shrink-0 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-200">
                      {snowballHint}
                    </span>
                  )}
                </div>

                {currentMeta.example && (
                  <div className="flex items-start justify-between gap-2 border-t border-white/8 pt-1.5 text-zinc-200">
                    <div className="min-w-0 flex-1 leading-relaxed">
                      <div>{currentMeta.example}</div>
                      {currentMeta.exampleTranslation && (
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          {currentMeta.exampleTranslation}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePlayExample()}
                      title="朗读例句"
                      className="shrink-0 rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {currentMeta.confusables && (
                  <div className="flex items-start gap-1 border-t border-white/8 pt-1.5 text-[11px] text-amber-200/85">
                    <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{currentMeta.confusables}</span>
                  </div>
                )}
              </div>
            )}

            {/* Bottom Action Bar */}
            {!revealed ? (
              effectiveMode === "flashcard" ||
              effectiveMode === "context_cloze" ||
              !mcqSet ? (
                <button
                  type="button"
                  onClick={() => {
                    setRevealed(true);
                    if (deckConfig.autoSpeakExampleOnReveal) {
                      void speakVocabExample(currentCard, deckConfig);
                    }
                  }}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold transition ${accentBg} hover:brightness-110`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  显示释义 ({hotkeyHints.flip || "Space"})
                </button>
              ) : null
            ) : (effectiveMode === "mcq" || effectiveMode === "listen") && mcqSet ? (
              <button
                type="button"
                onClick={advanceToNextCard}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold transition ${accentBg} hover:brightness-110`}
              >
                下一词 ({hotkeyHints.flip || "Space"})
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => void submitVocabGrade(currentCard, Rating.Again, false)}
                  className="rounded-lg border border-rose-400/35 bg-rose-500/15 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  1 忘了
                </button>
                <button
                  type="button"
                  onClick={() => void submitVocabGrade(currentCard, Rating.Hard, false)}
                  className="rounded-lg border border-amber-400/35 bg-amber-500/15 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                >
                  2 模糊
                </button>
                <button
                  type="button"
                  onClick={() => void submitVocabGrade(currentCard, Rating.Good, false)}
                  className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                >
                  3 认识
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  if (isSao) {
    return (
      <div
        ref={cardRef}
        data-sao-variant={saoVariant}
        style={{ opacity: overlay.opacity }}
        className="sao-root sao-overlay-root w-full"
      >
        <div className="sao-holo-panel w-full">
          <span className="sao-corner sao-corner--tl" aria-hidden="true" />
          <span className="sao-corner sao-corner--tr" aria-hidden="true" />
          <span className="sao-corner sao-corner--bl" aria-hidden="true" />
          <span className="sao-corner sao-corner--br" aria-hidden="true" />
          <div className="sao-holo-surface text-slate-100">{hudBody}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      style={{ opacity: overlay.opacity }}
      className="w-full overflow-hidden rounded-2xl border border-white/12 bg-zinc-950/92 text-zinc-100 shadow-2xl backdrop-blur-md"
    >
      {hudBody}
    </div>
  );
}
