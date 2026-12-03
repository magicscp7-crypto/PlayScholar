import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Eye,
  Flag,
  Gamepad2,
  GripVertical,
  Headphones,
  Lock,
  RotateCcw,
  Unlock,
} from "lucide-react";
import {
  cleanSpeechText,
  loadVoiceSettings,
  playSubtleChime,
  precacheSpeech,
  speakText,
  stopAllSpeech,
} from "../shared/audio/ttsEngine";
import { RichText } from "../shared/components/RichText";
import { DEFAULT_GAME_PROFILES, formatHotkeyLabel } from "../shared/data/sampleDeck";
import {
  Rating,
  scheduleCardReview,
  sortDueCardsByExamPriority,
  type Grade,
} from "../shared/fsrs/scheduler";
import {
  createOptionOrder,
  resolveConfidenceGrade,
  type AnswerConfidence,
} from "../shared/utils/mcq";
import {
  getTodayStats,
  listCards,
  listDecks,
  submitCardReview,
  subscribeDataChanged,
  toggleCardFlag,
  upsertCard,
} from "../shared/ipc/db";
import { getPageImageDataUrl } from "../shared/ipc/documents";
import { ensureDynamicBuffer } from "../shared/dynamic/bufferManager";
import { interleaveMixedQueue } from "../shared/dynamic/mixQueue";
import {
  evaluateDynamicAttempt,
  getProbeAngleLabel,
  parseDimensionStats,
} from "../shared/dynamic/masteryEngine";
import {
  ALL_PROBE_ANGLES,
  listBufferedQuestions,
  listKnowledgeUnits,
  loadDynamicQuizSettings,
  submitDynamicAttempt,
  type BufferedQuestionRecord,
  type KnowledgeUnitRecord,
} from "../shared/ipc/dynamic";
import {
  getHideSupportButtonLabel,
  getImmersionBadgeLabel,
  getOverlayState,
  getRevealSupportActionLabel,
  getStudyLangMeta,
  isTauriRuntime,
  loadOverlayDeckIds,
  loadOverlayOrderMode,
  loadOverlayStudyMode,
  loadOverlayThemeId,
  loadStudyLanguagePrefs,
  notifyCardReviewed,
  saveOverlayOrderMode,
  saveOverlayStudyMode,
  saveStudyLanguagePrefs,
  setOverlayClickThrough,
  setOverlayProfile,
  subscribeOverlayDeckIdsChanged,
  subscribeOverlayOrderModeChanged,
  subscribeOverlayState,
  subscribeOverlayStudyModeChanged,
  subscribeOverlayThemeChanged,
  subscribeStudyLanguagePrefsChanged,
  triggerPanicMode,
  type OverlayStudyMode,
  type OverlayThemeId,
  type StudyLanguagePrefs,
  type StudyOrderMode,
} from "../shared/ipc/overlay";
import {
  listGameProfiles,
  saveOverlayGeometry,
  subscribeProfilesChanged,
} from "../shared/ipc/profiles";
import {
  formatGamepadToken,
  loadGamepadTypeId,
  subscribeGamepadTypeChanged,
  type GamepadTypeId,
} from "../shared/gamepad/presets";
import { DEFAULT_GAMEPAD_BINDINGS } from "../shared/ipc/overlay";
import {
  isSupportDominantText,
  splitBilingualStem,
  stripSupportLanguageText,
} from "../shared/utils/bilingual";
import { detectCardSupportAvailability, resolveConfirmAction } from "./revealFlow";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CardFilter,
  type CardRecord,
  type DeckRecord,
  type GameProfileRecord,
  type OverlayRuntimeState,
  type TodayStats,
} from "../shared/types";

function Keycap({ label, highlight = false }: { label: string; highlight?: boolean }) {
  return (
    <kbd
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium tabular-nums ${
        highlight
          ? "border-[#d99b3c]/50 bg-[#d99b3c]/15 text-[#f3d19c]"
          : "border-white/12 bg-white/8 text-zinc-300"
      }`}
    >
      {label}
    </kbd>
  );
}

const REVEAL_ADVANCE_GUARD_MS = 250;
const HIDE_MCQ_OPTIONS_KEY = "playscholar_hide_mcq_options";

function loadHideMcqOptions(): boolean {
  try {
    return localStorage.getItem(HIDE_MCQ_OPTIONS_KEY) === "true";
  } catch {
    return false;
  }
}

const VOICE_LOOP_STORAGE_KEY = "playscholar_overlay_voice_enabled_v1";

function loadVoiceLoopActive(): boolean {
  try {
    const saved = localStorage.getItem(VOICE_LOOP_STORAGE_KEY);
    // Default ON only if user explicitly enabled it before; keep persisted across overlay open/close
    return saved === "true";
  } catch {
    return false;
  }
}

function saveVoiceLoopActive(enabled: boolean): void {
  try {
    localStorage.setItem(VOICE_LOOP_STORAGE_KEY, String(enabled));
  } catch {
    // ignore storage failures
  }
}

export function OverlayApp() {
  const { t, i18n } = useTranslation();
  const isZhUi = i18n.language === "zh-CN";
  const [decks, setDecks] = useState<DeckRecord[]>([]);
  const [profiles, setProfiles] = useState<GameProfileRecord[]>([]);
  const [dueCards, setDueCards] = useState<CardRecord[]>([]);
  const [stats, setStats] = useState<TodayStats>({
    reviewedToday: 0,
    dueCount: 0,
    flaggedCount: 0,
    totalCards: 0,
    newCards: 0,
    learningCards: 0,
    masteredCards: 0,
  });
  const [cardFilter, setCardFilter] = useState<CardFilter>("all");
  const [overlayDeckIds, setOverlayDeckIds] = useState<string[]>(loadOverlayDeckIds);
  const [orderMode, setOrderMode] = useState<StudyOrderMode>(loadOverlayOrderMode);
  const [overlayStudyMode, setOverlayStudyMode] = useState<OverlayStudyMode>(loadOverlayStudyMode);
  const [dynamicLoading, setDynamicLoading] = useState(false);
  const [dynamicError, setDynamicError] = useState<string | null>(null);
  const [savedDynamicId, setSavedDynamicId] = useState<string | null>(null);
  const dynamicMetaRef = useRef<
    Map<string, { buffer: BufferedQuestionRecord; unit?: KnowledgeUnitRecord }>
  >(new Map());
  const overlayVisibleRef = useRef(false);
  const lastAutoPrefetchAtRef = useRef(0);
  const staticSinceDynamicRef = useRef(0);
  const [overlayTheme, setOverlayTheme] = useState<OverlayThemeId>(loadOverlayThemeId);
  const [revealed, setRevealed] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [pendingGoodTimer, setPendingGoodTimer] = useState(false);
  const [mcqGradeOverride, setMcqGradeOverride] = useState<Grade | null>(null);
  const [hideMcqOptions, setHideMcqOptions] = useState<boolean>(loadHideMcqOptions);
  const [langPrefs, setLangPrefs] = useState<StudyLanguagePrefs>(loadStudyLanguagePrefs);
  const [supportRevealed, setSupportRevealed] = useState(false);
  const [optionSupportRevealed, setOptionSupportRevealed] = useState(false);
  const [mcqOptionsRevealed, setMcqOptionsRevealed] = useState(false);
  const [confidence, setConfidence] = useState<AnswerConfidence>("confident");
  const [highConfidenceMiss, setHighConfidenceMiss] = useState(false);
  const [combo, setCombo] = useState(0);
  const [peekSource, setPeekSource] = useState(false);
  const [peekImgUrl, setPeekImgUrl] = useState<string | null>(null);
  const [voiceLoopActive, setVoiceLoopActive] = useState<boolean>(loadVoiceLoopActive);
  const [voiceReplayNonce, setVoiceReplayNonce] = useState(0);
  const [voicePhase, setVoicePhase] = useState<string>("");
  const [capsuleCollapsed, setCapsuleCollapsed] = useState(false);
  const [cardStartedAt, setCardStartedAt] = useState(() => Date.now());
  const [overlay, setOverlay] = useState<OverlayRuntimeState>({
    visible: false,
    clickThrough: true,
    tempUnlocked: false,
    hoverAwake: false,
    panicHidden: false,
    activeProfileId: "turn_based",
    opacity: 0.86,
    autoSwitchEnabled: true,
    mouseSideMode: "cycle_confirm_swapped",
    wheelModeEnabled: false,
    lastDetectedExe: null,
    gamepadEnabled: true,
    gamepadStudyMode: false,
    gamepadChord: "lb_rb",
    activeSafetyTier: "online_strict",
    emulatorPauseKey: "F5",
    autoPauseOnStudy: false,
    dpadRealtimeEnabled: false,
    autoPauseIntervalSec: 0,
    autoPauseCardQuota: 1,
    autoPauseCountdownSec: null,
    autoPauseRemainingCards: 0,
    emulatorPausedByUs: false,
    activeProcessNames: [],
  });

  const dwellTimerRef = useRef<number | null>(null);
  const pendingReviewRef = useRef<{ card: CardRecord; grade: Grade; flag: boolean } | null>(null);
  const revealedAtRef = useRef<number>(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [gamepadType, setGamepadType] = useState<GamepadTypeId>(loadGamepadTypeId);
  const isZh = i18n.language === "zh-CN";

  const refreshProfiles = useCallback(async () => {
    const list = await listGameProfiles();
    setProfiles(list);
  }, []);

  const clearDwellTimer = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    setPendingGoodTimer(false);
  }, []);

  const currentCardIdRef = useRef<string | null>(null);
  const shuffleWeightsRef = useRef<Map<string, number>>(new Map());

  const refreshQueue = useCallback(async () => {
    const mapDynamicBuffer = (
      buffered: BufferedQuestionRecord[],
      units: KnowledgeUnitRecord[],
    ): {
      cards: CardRecord[];
      meta: Map<string, { buffer: BufferedQuestionRecord; unit?: KnowledgeUnitRecord }>;
    } => {
      const unitMap = new Map(units.map((u) => [`${u.deckId}::${u.kpId}`, u]));
      const meta = new Map<
        string,
        { buffer: BufferedQuestionRecord; unit?: KnowledgeUnitRecord }
      >();
      const cards: CardRecord[] = buffered.map((b) => {
        const unit = unitMap.get(`${b.deckId}::${b.kpId}`);
        meta.set(b.id, { buffer: b, unit });
        const combinedExplanation = b.trapAnalysis
          ? `${b.explanation}｜排雷：${b.trapAnalysis}`
          : b.explanation;
        return {
          id: b.id,
          knowledgePointId: b.kpId,
          deckId: b.deckId,
          documentId: b.documentId,
          cardType: b.cardType,
          pageNumber: b.pageNumber,
          sourceTitle: b.sourceTitle || unit?.sourceTitle || "Dynamic AI",
          question: b.question,
          clozeAnswer: b.clozeAnswer,
          options: b.options,
          correctOptionIndex: b.correctOptionIndex,
          explanation: combinedExplanation,
          // Always speak the actual question stem for dynamic cards so audio matches what's shown
          speechQuestion: b.question,
          speechAnswer:
            b.clozeAnswer ||
            (b.options && b.correctOptionIndex !== null ? b.options[b.correctOptionIndex] : "") ||
            b.speechAnswer ||
            "",
          fsrsState: unit?.fsrsState ?? 0,
          dueAt: unit?.dueAt ?? b.createdAt,
          stability: unit?.stability ?? 0,
          difficulty: unit?.difficulty ?? 0,
          elapsedDays: unit?.elapsedDays ?? 0,
          scheduledDays: unit?.scheduledDays ?? 0,
          learningSteps: unit?.learningSteps ?? 0,
          reps: unit?.reps ?? 0,
          lapses: unit?.lapses ?? 0,
          lastReview: unit?.lastReview ?? null,
          suspended: false,
          flaggedForReview: false,
          buriedUntil: null,
          createdAt: b.createdAt,
          importance: unit?.importance ?? 2,
        };
      });
      return { cards, meta };
    };

    const maybeReplenishDynamic = (readyCount: number) => {
      const dynSettings = loadDynamicQuizSettings();
      const nowMs = Date.now();
      if (
        overlayVisibleRef.current &&
        readyCount < Math.max(2, Math.ceil(dynSettings.targetBufferSize * 0.6)) &&
        nowMs - lastAutoPrefetchAtRef.current > 15_000
      ) {
        lastAutoPrefetchAtRef.current = nowMs;
        setDynamicLoading(true);
        void ensureDynamicBuffer({ deckIds: overlayDeckIds, cardFilter }).then((res) => {
          setDynamicLoading(false);
          if (res.error) {
            setDynamicError(res.error);
          } else if (res.generated > 0) {
            setDynamicError(null);
          }
        });
      }
    };

    if (overlayStudyMode === "dynamic") {
      const [d, buffered, units, s] = await Promise.all([
        listDecks(),
        listBufferedQuestions({ deckIds: overlayDeckIds, cardFilter }),
        listKnowledgeUnits(overlayDeckIds),
        getTodayStats(),
      ]);
      const { cards: mappedCards, meta } = mapDynamicBuffer(buffered, units);
      dynamicMetaRef.current = meta;
      const pinnedId = currentCardIdRef.current;
      const pinnedIdx = pinnedId ? mappedCards.findIndex((c) => c.id === pinnedId) : -1;
      const finalQueue =
        pinnedIdx > 0
          ? [
              mappedCards[pinnedIdx],
              ...mappedCards.slice(0, pinnedIdx),
              ...mappedCards.slice(pinnedIdx + 1),
            ]
          : mappedCards;

      setDecks(d);
      setDueCards(finalQueue);
      setStats(s);
      maybeReplenishDynamic(buffered.length);
      return;
    }

    const [d, rawDue, s, buffered, units] = await Promise.all([
      listDecks(),
      listCards({
        deckId: overlayDeckIds.length === 1 ? overlayDeckIds[0] : undefined,
        onlyDue: true,
        cardFilter,
      }),
      getTodayStats(),
      overlayStudyMode === "mixed"
        ? listBufferedQuestions({ deckIds: overlayDeckIds, cardFilter })
        : Promise.resolve([] as BufferedQuestionRecord[]),
      overlayStudyMode === "mixed"
        ? listKnowledgeUnits(overlayDeckIds)
        : Promise.resolve([] as KnowledgeUnitRecord[]),
    ]);
    const due =
      overlayDeckIds.length > 0
        ? rawDue.filter((c) => overlayDeckIds.includes(c.deckId))
        : rawDue;

    let sortedStatic: CardRecord[];
    if (orderMode === "sequential") {
      sortedStatic = [...due].sort((a, b) => {
        const srcCmp = (a.sourceTitle || "").localeCompare(b.sourceTitle || "");
        if (srcCmp !== 0) return srcCmp;
        if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
        const tsCmp = (a.createdAt || "").localeCompare(b.createdAt || "");
        if (tsCmp !== 0) return tsCmp;
        return a.id.localeCompare(b.id);
      });
    } else if (orderMode === "random") {
      const weights = shuffleWeightsRef.current;
      for (const c of due) {
        if (!weights.has(c.id)) {
          weights.set(c.id, Math.random());
        }
      }
      sortedStatic = [...due].sort((a, b) => (weights.get(a.id) ?? 0) - (weights.get(b.id) ?? 0));
    } else {
      sortedStatic = sortDueCardsByExamPriority(due, d);
    }

    let combinedQueue: CardRecord[];
    if (overlayStudyMode === "mixed") {
      const { cards: dynamicCards, meta } = mapDynamicBuffer(buffered, units);
      dynamicMetaRef.current = meta;
      const dynSettings = loadDynamicQuizSettings();
      combinedQueue = interleaveMixedQueue({
        staticCards: sortedStatic,
        dynamicCards,
        staticPerDynamic: dynSettings.mixedStaticPerDynamic,
        staticCompletedSinceDynamic: staticSinceDynamicRef.current,
      });
      maybeReplenishDynamic(buffered.length);
    } else {
      dynamicMetaRef.current = new Map();
      combinedQueue = sortedStatic;
    }

    // Keep the card the user is currently reading pinned at index 0 if it is still in queue
    const pinnedId = currentCardIdRef.current;
    const pinnedIdx = pinnedId ? combinedQueue.findIndex((c) => c.id === pinnedId) : -1;
    const finalQueue =
      pinnedIdx > 0
        ? [
            combinedQueue[pinnedIdx],
            ...combinedQueue.slice(0, pinnedIdx),
            ...combinedQueue.slice(pinnedIdx + 1),
          ]
        : combinedQueue;
    setDecks(d);
    setDueCards(finalQueue);
    setStats(s);
  }, [cardFilter, overlayDeckIds, orderMode, overlayStudyMode]);

  const refreshQueueRef = useRef(refreshQueue);
  useEffect(() => {
    refreshQueueRef.current = refreshQueue;
    void refreshQueue();
  }, [refreshQueue]);

  // Mount-only Tauri event subscriptions (never torn down when cardFilter/deck/profile changes!)
  useEffect(() => {
    void refreshProfiles();
    void getOverlayState().then(setOverlay);

    let cancelled = false;
    let unlistenOverlay: (() => void) | undefined;
    let unlistenData: (() => void) | undefined;
    let unlistenProfiles: (() => void) | undefined;
    let unlistenDeck: (() => void) | undefined;
    let unlistenOrder: (() => void) | undefined;
    let unlistenStudyMode: (() => void) | undefined;
    let unlistenTheme: (() => void) | undefined;
    let unlistenPadType: (() => void) | undefined;
    let unlistenLangPrefs: (() => void) | undefined;

    void subscribeOverlayState(setOverlay).then((fn) => {
      if (cancelled) fn();
      else unlistenOverlay = fn;
    });
    void subscribeDataChanged(() => {
      void refreshQueueRef.current();
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenData = fn;
    });
    void subscribeProfilesChanged(() => {
      void refreshProfiles();
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenProfiles = fn;
    });
    void subscribeOverlayDeckIdsChanged((nextDeckIds) => {
      currentCardIdRef.current = null;
      setOverlayDeckIds(nextDeckIds);
      setRevealed(false);
      setSupportRevealed(false);
      setOptionSupportRevealed(false);
      setMcqOptionsRevealed(false);
      setSelectedOption(null);
      setMcqGradeOverride(null);
      setFocusedIndex(0);
      setPeekSource(false);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenDeck = fn;
    });
    void subscribeOverlayOrderModeChanged((nextMode) => {
      currentCardIdRef.current = null;
      if (nextMode === "random") {
        shuffleWeightsRef.current.clear();
      }
      setOrderMode(nextMode);
      setRevealed(false);
      setSupportRevealed(false);
      setOptionSupportRevealed(false);
      setMcqOptionsRevealed(false);
      setSelectedOption(null);
      setMcqGradeOverride(null);
      setFocusedIndex(0);
      setPeekSource(false);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenOrder = fn;
    });
    void subscribeOverlayThemeChanged((nextTheme) => {
      setOverlayTheme(nextTheme);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenTheme = fn;
    });
    void subscribeGamepadTypeChanged((nextType) => {
      setGamepadType(nextType);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenPadType = fn;
    });
    void subscribeOverlayStudyModeChanged((nextMode) => {
      currentCardIdRef.current = null;
      setDynamicError(null);
      setOverlayStudyMode(nextMode);
      setRevealed(false);
      setSupportRevealed(false);
      setOptionSupportRevealed(false);
      setMcqOptionsRevealed(false);
      setSelectedOption(null);
      setMcqGradeOverride(null);
      setFocusedIndex(0);
      setPeekSource(false);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenStudyMode = fn;
    });
    void subscribeStudyLanguagePrefsChanged((nextPrefs) => {
      setLangPrefs(nextPrefs);
      if (nextPrefs.supportVisibility === "hide_first") {
        setSupportRevealed(false);
        setOptionSupportRevealed(false);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenLangPrefs = fn;
    });

    return () => {
      cancelled = true;
      clearDwellTimer();
      unlistenOverlay?.();
      unlistenData?.();
      unlistenProfiles?.();
      unlistenDeck?.();
      unlistenOrder?.();
      unlistenStudyMode?.();
      unlistenTheme?.();
      unlistenPadType?.();
      unlistenLangPrefs?.();
    };
  }, [refreshProfiles, clearDwellTimer]);

  const currentProfile = useMemo(() => {
    const dbMatch = profiles.find((p) => p.id === overlay.activeProfileId) ?? profiles[0];
    if (dbMatch) return dbMatch;
    const fallback =
      DEFAULT_GAME_PROFILES.find((p) => p.id === overlay.activeProfileId) ??
      DEFAULT_GAME_PROFILES[0];
    return {
      id: fallback.id,
      name: fallback.id,
      archetype: fallback.archetype,
      isBuiltin: true,
      processNames: fallback.processNames,
      x: 40,
      y: 40,
      width: 400,
      height: 360,
      opacity: fallback.opacity,
      clickThroughDefault: fallback.clickThroughDefault,
      hoverWakeupMs: fallback.hoverWakeupMs,
      cardFilter: fallback.cardFilter,
      hotkeys: fallback.hotkeys,
      safetyTier: "online_strict",
      emulatorPauseKey: "F5",
      autoPauseOnStudy: false,
      dpadRealtimeEnabled: false,
      autoPauseIntervalSec: 0,
      autoPauseCardQuota: 1,
    } satisfies GameProfileRecord;
  }, [profiles, overlay.activeProfileId]);

  // Only apply profile default cardFilter on initial boot (do not abruptly wipe current question when switching games)
  const initialFilterAppliedRef = useRef(false);
  useEffect(() => {
    if (!initialFilterAppliedRef.current && overlay.activeProfileId) {
      initialFilterAppliedRef.current = true;
      const nextFilter = overlay.activeCardFilter ?? currentProfile.cardFilter;
      if (nextFilter === "all" || nextFilter === "mcq" || nextFilter === "cloze") {
        setCardFilter(nextFilter);
      }
    }
  }, [overlay.activeProfileId, overlay.activeCardFilter, currentProfile.cardFilter]);

  // Keep overlayVisibleRef synced and refresh queue when overlay becomes visible
  useEffect(() => {
    overlayVisibleRef.current = overlay.visible && !overlay.panicHidden;
    if (overlay.visible && !overlay.panicHidden && overlayStudyMode !== "static") {
      void refreshQueueRef.current();
    }
  }, [overlay.visible, overlay.panicHidden, overlayStudyMode]);

  // Instant Panic Mute whenever panicHidden flips true or overlay hides —
  // keep `voiceLoopActive` persisted so reopening the overlay immediately speaks card #1!
  useEffect(() => {
    if (overlay.panicHidden || !overlay.visible) {
      stopAllSpeech();
      setVoicePhase("");
    }
  }, [overlay.panicHidden, overlay.visible]);

  // Auto-expand collapsed capsule when 250ms hover wakeup triggers
  useEffect(() => {
    if (overlay.hoverAwake && capsuleCollapsed) {
      setCapsuleCollapsed(false);
    }
  }, [overlay.hoverAwake, capsuleCollapsed]);

  const currentCard = dueCards[0] ?? null;
  useEffect(() => {
    currentCardIdRef.current = currentCard?.id ?? null;
  }, [currentCard?.id]);
  const optionOrder = useMemo(() => {
    if (currentCard?.cardType !== "mcq" || !currentCard.options?.length) return [];
    return createOptionOrder(currentCard.options.length);
  }, [currentCard?.id, currentCard?.cardType, currentCard?.options?.length]);

  // Load real cached slide image on demand when user peeks source slide in-game
  useEffect(() => {
    if (!peekSource || !currentCard?.documentId) {
      setPeekImgUrl(null);
      return;
    }
    let cancelled = false;
    void getPageImageDataUrl(currentCard.documentId, currentCard.pageNumber).then((url) => {
      if (!cancelled) setPeekImgUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [peekSource, currentCard?.documentId, currentCard?.pageNumber]);

  const effectivelyUnlocked = !overlay.clickThrough || overlay.tempUnlocked;

  const isActionBar = currentProfile.archetype === "action_bar";
  const isTurnBased = currentProfile.archetype === "turn_based";

  const progressPct = useMemo(() => {
    const total = Math.max(1, stats.reviewedToday + dueCards.length);
    return Math.min(100, Math.round((stats.reviewedToday / total) * 100));
  }, [stats.reviewedToday, dueCards.length]);

  const resetCardUi = useCallback(() => {
    clearDwellTimer();
    setRevealed(false);
    setSupportRevealed(false);
    setOptionSupportRevealed(false);
    setSelectedOption(null);
    setMcqGradeOverride(null);
    setMcqOptionsRevealed(false);
    setConfidence("confident");
    setHighConfidenceMiss(false);
    setFocusedIndex(0);
    setPeekSource(false);
    setCardStartedAt(Date.now());
  }, [clearDwellTimer]);

  const commitReview = useCallback(
    async (card: CardRecord, grade: Grade, flagForReview = false) => {
      clearDwellTimer();
      pendingReviewRef.current = null;
      const deck = decks.find((d) => d.id === card.deckId);
      const now = new Date();
      const elapsedMs = Math.max(200, Date.now() - cardStartedAt);

      const dynMeta = overlayStudyMode !== "static" ? dynamicMetaRef.current.get(card.id) : undefined;
      if (dynMeta) {
        const dynSettings = loadDynamicQuizSettings();
        const isCorrect =
          card.cardType === "mcq"
            ? selectedOption !== null && selectedOption === card.correctOptionIndex
            : grade !== Rating.Again;
        const unitForEval: KnowledgeUnitRecord = dynMeta.unit ?? {
          kpId: dynMeta.buffer.kpId,
          deckId: dynMeta.buffer.deckId,
          source: "card_group",
          documentId: dynMeta.buffer.documentId,
          pageNumber: dynMeta.buffer.pageNumber,
          sourceTitle: dynMeta.buffer.sourceTitle,
          category: "concept",
          title: dynMeta.buffer.scenarioTag,
          summary: dynMeta.buffer.explanation,
          sourceExcerpt: "",
          importance: 2,
          priorityTier: "B",
          priorityReason: "",
          fsrsState: 0,
          dueAt: now.toISOString(),
          stability: 0,
          difficulty: 0,
          elapsedDays: 0,
          scheduledDays: 0,
          learningSteps: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
          masteryLevel: "unseen",
          masteryScore: 0,
          dimensionStatsJson: "{}",
          recentScenariosJson: "[]",
          weakAnglesJson: "[]",
          misconceptionsJson: "[]",
          suspended: false,
        };
        const diagnosedGap = !isCorrect
          ? dynMeta.buffer.trapAnalysis || dynMeta.buffer.scenarioTag
          : "";
        const evalRes = evaluateDynamicAttempt({
          unit: unitForEval,
          deck,
          probeAngle: dynMeta.buffer.probeAngle,
          scenarioTag: dynMeta.buffer.scenarioTag,
          stemSummary: dynMeta.buffer.question,
          isCorrect,
          confidence,
          gradeOverride: card.cardType === "cloze" ? grade : undefined,
          diagnosedGap,
          elapsedMs,
          enabledAngles: dynSettings.enabledAngles,
          now,
        });

        await submitDynamicAttempt({
          bufferId: dynMeta.buffer.id,
          deckId: dynMeta.buffer.deckId,
          kpId: dynMeta.buffer.kpId,
          probeAngle: dynMeta.buffer.probeAngle,
          scenarioTag: dynMeta.buffer.scenarioTag,
          cardType: dynMeta.buffer.cardType,
          question: dynMeta.buffer.question,
          options: dynMeta.buffer.options,
          correctOptionIndex: dynMeta.buffer.correctOptionIndex,
          clozeAnswer: dynMeta.buffer.clozeAnswer,
          explanation: dynMeta.buffer.explanation,
          userChoice: card.cardType === "mcq" ? selectedOption : null,
          isCorrect,
          confidence,
          rating: evalRes.rating,
          diagnosedGap,
          elapsedMs,
          surface: "overlay",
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

        setSavedDynamicId(null);
        staticSinceDynamicRef.current = 0;
        setCombo((c) => (grade === Rating.Again ? 0 : c + 1));
        currentCardIdRef.current = null;
        resetCardUi();
        void notifyCardReviewed().then(setOverlay);
        await refreshQueue();
        return;
      }

      const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
        crunchMode: deck?.crunchMode,
        examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
      });

      await submitCardReview({
        cardId: card.id,
        rating: grade,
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
        elapsedMs,
        mode: voiceLoopActive ? "voice" : "visual",
        profileId: currentProfile.id,
        flagForReview: flagForReview || grade === Rating.Again,
        burySiblings: !(deck?.crunchMode ?? false),
      });

      if (overlayStudyMode === "mixed") {
        staticSinceDynamicRef.current += 1;
      }
      setCombo((c) => (grade === Rating.Again ? 0 : c + 1));
      currentCardIdRef.current = null;
      resetCardUi();
      void notifyCardReviewed().then(setOverlay);
      await refreshQueue();
    },
    [
      clearDwellTimer,
      decks,
      cardStartedAt,
      overlayStudyMode,
      selectedOption,
      confidence,
      voiceLoopActive,
      currentProfile.id,
      resetCardUi,
      refreshQueue,
    ],
  );

  // Flush any pending MCQ review if user switches deck/filter or hides overlay before pressing Next
  useEffect(() => {
    if (!overlay.visible && pendingReviewRef.current) {
      const pending = pendingReviewRef.current;
      pendingReviewRef.current = null;
      void commitReview(pending.card, pending.grade, pending.flag);
    }
  }, [overlay.visible, commitReview]);

  // Hands-Free Voice Loop ("语音磨耳朵"):
  //   Question -> Think Pause countdown (thinkPauseSec) -> Auto-Reveal -> Answer & Explanation
  //   -> 1.2s pause -> Auto-advance (autoGradeGood commits Good, else rotates passive listen).
  useEffect(() => {
    if (!voiceLoopActive || !currentCard || overlay.panicHidden || !overlay.visible) {
      return;
    }

    let cancelled = false;
    const settings = loadVoiceSettings();

    const buildQuestionScript = (card: CardRecord): string => {
      const isDynamicCard = dynamicMetaRef.current.has(card.id);
      const rawSource =
        !isDynamicCard && card.speechQuestion && card.speechQuestion.trim().length > 0
          ? card.speechQuestion
          : card.question;
      const masked =
        card.cardType === "cloze"
          ? rawSource.replace(/\{\{c\d+::.*?\}\}/g, "____")
          : rawSource;
      // When Hide Support / Immersion is active in bilingual mode, strip support translation
      // so voice reading never spoils the hidden Chinese line
      if (
        langPrefs.mode === "bilingual" &&
        (langPrefs.supportVisibility === "force_hide" ||
          (langPrefs.supportVisibility === "hide_first" && !supportRevealed))
      ) {
        return stripSupportLanguageText(masked, langPrefs.targetLang, langPrefs.supportLang);
      }
      return masked;
    };

    const buildAnswerScript = (card: CardRecord): string => {
      const rawAnswer =
        card.speechAnswer ||
        card.clozeAnswer ||
        (card.options && card.correctOptionIndex !== null
          ? card.options[card.correctOptionIndex]
          : "") ||
        "";
      if (settings.speechLangMode === "en") {
        return rawAnswer;
      }
      if (settings.speechLangMode === "zh") {
        if (card.cardType === "cloze" && /[\u4e00-\u9fff]/.test(card.explanation)) {
          return card.explanation;
        }
        const zhOpt = rawAnswer ? cleanSpeechText(rawAnswer, "zh") : "";
        return [zhOpt, card.explanation].filter(Boolean).join("。");
      }
      return [rawAnswer, card.explanation].filter(Boolean).join("。");
    };

    const prefetchSequentially = async (scripts: string[]) => {
      for (const script of scripts) {
        if (cancelled) return;
        if (!script.trim()) continue;
        await precacheSpeech(script, settings);
      }
    };

    const sleepCancelable = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(!cancelled), ms);
        const check = window.setInterval(() => {
          if (cancelled) {
            window.clearTimeout(timer);
            window.clearInterval(check);
            resolve(false);
          }
        }, 120);
        window.setTimeout(() => window.clearInterval(check), ms + 150);
      });

    const run = async () => {
      const nextCard = dueCards[1];
      const nextScripts = nextCard
        ? [buildQuestionScript(nextCard), buildAnswerScript(nextCard)]
        : [];

      if (!revealed) {
        setVoicePhase(isZh ? "🎧 读题中..." : "🎧 Reading...");
        const qScript = buildQuestionScript(currentCard);
        const answerScript = buildAnswerScript(currentCard);
        const upcoming = [answerScript, ...nextScripts];
        await speakText(qScript, settings, {
          onPlaybackStart: () => {
            if (cancelled) return;
            void prefetchSequentially(upcoming);
          },
        });
        if (cancelled) return;

        // Opt-in hands-free auto-countdown (disabled by default so cards never skip unexpectedly)
        const pauseSec = settings.autoAdvance
          ? Math.max(1, Math.min(15, Math.round(settings.thinkPauseSec ?? 4)))
          : 0;
        if (pauseSec > 0) {
          for (let sec = pauseSec; sec > 0; sec--) {
            if (cancelled) return;
            setVoicePhase(isZh ? `🎙 默答 ${sec}s...` : `🎙 Think ${sec}s...`);
            const ok = await sleepCancelable(1000);
            if (!ok || cancelled) return;
          }
          if (!cancelled) {
            revealedAtRef.current = Date.now();
            setRevealed(true);
          }
        } else {
          setVoicePhase(isZh ? "🎙 等待作答" : "🎙 Waiting...");
        }
      } else {
        setVoicePhase(isZh ? "🔊 播报解析..." : "🔊 Answer...");
        const fullScript = buildAnswerScript(currentCard);
        if (fullScript) {
          await speakText(fullScript, settings, {
            onPlaybackStart: () => {
              if (cancelled) return;
              void prefetchSequentially(nextScripts);
            },
          });
        } else if (nextScripts.length > 0) {
          void prefetchSequentially(nextScripts);
        }
        if (cancelled) return;

        if (settings.autoAdvance && selectedOption === null) {
          setVoicePhase(isZh ? "⏳ 即将切题..." : "⏳ Next soon...");
          const ok = await sleepCancelable(1200);
          if (!ok || cancelled) return;
          if (settings.autoGradeGood) {
            void commitReview(currentCard, Rating.Good, false);
          } else {
            // Passive listening mode: rotate current card to back of queue without mutating FSRS
            resetCardUi();
            setDueCards((prev) => (prev.length > 1 ? [...prev.slice(1), prev[0]] : prev));
          }
        } else {
          setVoicePhase(isZh ? "✓ 按确认下一题" : "✓ Confirm for next");
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      stopAllSpeech();
    };
  }, [
    voiceLoopActive,
    voiceReplayNonce,
    currentCard?.id,
    revealed,
    overlay.panicHidden,
    overlay.visible,
    isZh,
  ]);

  const handleChooseOption = useCallback(
    (dispIdx: number) => {
      if (!currentCard || selectedOption !== null) return;
      const origIdx = optionOrder[dispIdx] ?? dispIdx;
      setSelectedOption(origIdx);
      setRevealed(true);
      revealedAtRef.current = Date.now();
      const isCorrect = origIdx === currentCard.correctOptionIndex;
      const elapsedMs = Math.max(200, Date.now() - cardStartedAt);
      const outcome = resolveConfidenceGrade({
        isCorrect,
        confidence,
        elapsedMs,
      });

      if (isCorrect) {
        if (outcome.grade !== Rating.Good) {
          setMcqGradeOverride(outcome.grade);
        }
        pendingReviewRef.current = {
          card: currentCard,
          grade: outcome.grade,
          flag: false,
        };
        // Stay on explanation so the user can read calmly and confirm when ready
        setPendingGoodTimer(true);
      } else {
        setHighConfidenceMiss(outcome.highConfidenceMiss);
        pendingReviewRef.current = {
          card: currentCard,
          grade: Rating.Again,
          flag: true,
        };
        if (!dynamicMetaRef.current.has(currentCard.id)) {
          void toggleCardFlag(currentCard.id, true);
        }
        setCombo(0);
      }
    },
    [
      currentCard,
      selectedOption,
      optionOrder,
      cardStartedAt,
      confidence,
      voiceLoopActive,
      clearDwellTimer,
      commitReview,
    ],
  );

  const handleAdvanceAfterMiss = useCallback(() => {
    if (!currentCard) return;
    if (Date.now() - revealedAtRef.current < REVEAL_ADVANCE_GUARD_MS) return;
    if (pendingGoodTimer) {
      void commitReview(currentCard, mcqGradeOverride ?? Rating.Good, false);
    } else if (revealed && currentCard.cardType === "mcq") {
      void commitReview(currentCard, Rating.Again, true);
    }
  }, [currentCard, pendingGoodTimer, mcqGradeOverride, revealed, commitReview]);

  const toggleLock = useCallback(async () => {
    const next = await setOverlayClickThrough(!overlay.clickThrough);
    setOverlay(next);
  }, [overlay.clickThrough]);

  const actionRef = useRef({
    onChoice: (_idx: number) => {},
    onCycle: (_delta: number) => {},
    onFlipOrConfirm: () => {},
    onReplayVoice: () => {},
    onPeekSource: () => {},
    onFlagReview: () => {},
    onToggleLock: () => {},
    onPanic: () => {},
  });

  const activeHotkeys = overlay.activeHotkeys ?? currentProfile.hotkeys;
  const hasDirectChoiceKeys = activeHotkeys.choices.some((c) => Boolean(c.trim()));
  const confirmKeyLabel = formatHotkeyLabel(activeHotkeys.flip) || "确认";

  const isBilingualMode = langPrefs.mode === "bilingual";
  const isForceHideSupport = isBilingualMode && langPrefs.supportVisibility === "force_hide";
  const isHideSupportFirst = isBilingualMode && langPrefs.supportVisibility === "hide_first";
  const shouldHideSupport =
    isForceHideSupport || (isHideSupportFirst && !supportRevealed && !revealed);
  const shouldHideOptionSupport =
    isForceHideSupport || (isHideSupportFirst && !optionSupportRevealed && !revealed);

  const supportAvail = useMemo(
    () =>
      isBilingualMode
        ? detectCardSupportAvailability(currentCard, langPrefs.targetLang, langPrefs.supportLang)
        : { stemHasSupport: false, optionsHaveSupport: false, anyHasSupport: false },
    [isBilingualMode, currentCard, langPrefs.targetLang, langPrefs.supportLang],
  );

  const nextConfirmAction = useMemo(() => {
    if (!currentCard) return null;
    return resolveConfirmAction({
      cardType: currentCard.cardType,
      revealed,
      hideSupportFirst: isHideSupportFirst,
      stemHasSupport: supportAvail.stemHasSupport,
      optionsHaveSupport: supportAvail.optionsHaveSupport,
      supportRevealed,
      optionSupportRevealed,
      hideMcqOptions,
      mcqOptionsRevealed,
      dualRevealOrder: langPrefs.dualRevealOrder,
    });
  }, [
    currentCard,
    revealed,
    isHideSupportFirst,
    supportAvail.stemHasSupport,
    supportAvail.optionsHaveSupport,
    supportRevealed,
    optionSupportRevealed,
    hideMcqOptions,
    mcqOptionsRevealed,
    langPrefs.dualRevealOrder,
  ]);

  const revealSupportNow = useCallback(() => {
    setSupportRevealed(true);
    // Only reveal option support simultaneously when options are already visible;
    // when options are hidden, keep option translations hidden until the step after reveal_options!
    if (!hideMcqOptions || mcqOptionsRevealed) {
      setOptionSupportRevealed(true);
    }
    revealedAtRef.current = Date.now();
  }, [hideMcqOptions, mcqOptionsRevealed]);

  const revealOptionSupportNow = useCallback(() => {
    setOptionSupportRevealed(true);
    revealedAtRef.current = Date.now();
  }, []);

  const revealOptionsNow = useCallback(() => {
    setMcqOptionsRevealed(true);
    revealedAtRef.current = Date.now();
  }, []);

  const hideSupportBtnLabel = getHideSupportButtonLabel(langPrefs.supportLang, isZhUi);
  const revealSupportActionLabel = getRevealSupportActionLabel(langPrefs.supportLang, isZhUi);
  const immersionBadgeLabel = getImmersionBadgeLabel(langPrefs.targetLang, isZhUi);

  actionRef.current = {
    onChoice: (idx: number) => {
      if (!overlay.visible || overlay.panicHidden || !currentCard) return;
      if (isTurnBased && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (currentCard.cardType === "mcq") {
        if (!revealed) {
          if (hideMcqOptions && !mcqOptionsRevealed) {
            if (nextConfirmAction === "reveal_support") {
              revealSupportNow();
            } else {
              revealOptionsNow();
            }
            return;
          }
          handleChooseOption(idx);
        } else if (pendingGoodTimer) {
          if (idx === 1) setMcqGradeOverride(Rating.Hard);
          if (idx === 3) setMcqGradeOverride(Rating.Easy);
        }
      } else if (revealed) {
        // Select rating without auto-advancing; user presses Confirm to go to next card
        setFocusedIndex(idx);
      }
    },
    onCycle: (delta: number) => {
      if (!overlay.visible || overlay.panicHidden || !currentCard) return;
      if (isTurnBased && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (currentCard.cardType === "mcq" && !revealed && hideMcqOptions && !mcqOptionsRevealed) {
        if (nextConfirmAction === "reveal_support") {
          revealSupportNow();
        } else {
          revealOptionsNow();
        }
        return;
      }
      if (currentCard.cardType === "mcq" && revealed && pendingGoodTimer) {
        const cycleOrder: (Grade | null)[] = [null, Rating.Hard, Rating.Easy];
        setMcqGradeOverride((prev) => {
          const idx = cycleOrder.indexOf(prev);
          const nextIdx =
            ((idx === -1 ? 0 : idx) + delta + cycleOrder.length) % cycleOrder.length;
          return cycleOrder[nextIdx];
        });
        return;
      }
      const optionCount =
        currentCard.cardType === "mcq" && !revealed
          ? (currentCard.options?.length ?? 4)
          : 4;
      setFocusedIndex((prev) => (prev + delta + optionCount) % optionCount);
    },
    onFlipOrConfirm: () => {
      if (!overlay.visible || overlay.panicHidden) return;
      if (isTurnBased && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (!currentCard || !nextConfirmAction) return;
      if (Date.now() - revealedAtRef.current < REVEAL_ADVANCE_GUARD_MS) return;

      switch (nextConfirmAction) {
        case "reveal_support":
          revealSupportNow();
          return;
        case "reveal_options":
          revealOptionsNow();
          return;
        case "reveal_option_support":
          revealOptionSupportNow();
          return;
        case "submit_mcq":
          handleChooseOption(focusedIndex);
          return;
        case "reveal_cloze":
          setRevealed(true);
          revealedAtRef.current = Date.now();
          setFocusedIndex(2); // Default highlight on "Good" after Cloze reveal
          return;
        case "advance_or_grade":
          if (currentCard.cardType === "mcq") {
            handleAdvanceAfterMiss();
          } else {
            const grades: Grade[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];
            void commitReview(currentCard, grades[focusedIndex] ?? Rating.Good, false);
          }
          return;
      }
    },
    onReplayVoice: () => {
      if (!overlay.visible || overlay.panicHidden || !currentCard) return;
      if (!voiceLoopActive) {
        setVoiceLoopActive(true);
        saveVoiceLoopActive(true);
      }
      setVoiceReplayNonce((n) => n + 1);
    },
    onPeekSource: () => {
      if (!overlay.visible || overlay.panicHidden) return;
      setPeekSource((v) => !v);
    },
    onFlagReview: () => {
      if (!overlay.visible || overlay.panicHidden || !currentCard) return;
      if (voiceLoopActive) {
        stopAllSpeech();
        playSubtleChime();
        void commitReview(currentCard, Rating.Again, true);
      } else {
        void toggleCardFlag(currentCard.id, true).then(refreshQueue);
      }
    },
    onToggleLock: () => {
      void toggleLock();
    },
    onPanic: () => {
      clearDwellTimer();
      stopAllSpeech();
      setVoicePhase("");
      void triggerPanicMode().then(setOverlay);
    },
  };

  // Listen to Rust-managed global hotkey & raw mouse events (StrictMode-safe cleanup!)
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
        case "peekSource":
          actionRef.current.onPeekSource();
          break;
        case "flagReview":
          actionRef.current.onFlagReview();
          break;
        case "toggleLock":
          actionRef.current.onToggleLock();
          break;
        case "panic":
          actionRef.current.onPanic();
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

  const isWideBanner = overlayTheme === "wide_banner" || (overlayTheme === "compact_card" && isActionBar);
  const isNarrowSidebar = overlayTheme === "narrow_sidebar";
  const isSubtitleTicker = overlayTheme === "subtitle_ticker";
  const isFocusReading = overlayTheme === "focus_reading";

  const layoutTargetWidth = isWideBanner
    ? 776
    : isSubtitleTicker
      ? 696
      : isFocusReading
        ? 556
        : isNarrowSidebar
          ? 308
          : 412;

  // Auto-fit overlay logical width & height to show the full card without any scrollbar
  useEffect(() => {
    if (!isTauriRuntime() || !cardRef.current) return;
    const el = cardRef.current;

    const syncSize = () => {
      const measuredHeight = Math.max(el.getBoundingClientRect().height, el.scrollHeight);
      if (measuredHeight <= 0) return;
      const logicalHeight = Math.max(72, Math.ceil(measuredHeight + 24));
      void getCurrentWindow()
        .setSize(new LogicalSize(layoutTargetWidth, logicalHeight))
        .catch(() => {});
    };

    syncSize();
    const rafId = window.requestAnimationFrame(syncSize);
    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [
    layoutTargetWidth,
    overlayTheme,
    capsuleCollapsed,
    revealed,
    supportRevealed,
    mcqOptionsRevealed,
    shouldHideSupport,
    peekSource,
    peekImgUrl,
    currentCard?.id,
  ]);

  const handleGuardClickCapture = (e: React.MouseEvent) => {
    // When click-through lock is active, strictly require Alt to click any overlay button
    if (overlay.clickThrough && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleStartDrag = (e: React.MouseEvent) => {
    if (!isTauriRuntime()) return;
    // Strictly require holding Alt to move the overlay so gameplay clicks never drag it accidentally
    if (!e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, a")) return;
    void getCurrentWindow()
      .startDragging()
      .finally(() => {
        void saveOverlayGeometry(overlay.activeProfileId).catch(() => {});
      })
      .catch(() => {});
  };

  if (overlay.panicHidden) {
    return null;
  }

  const choiceLabels = activeHotkeys.choices.map(formatHotkeyLabel);
  const prevLabel = formatHotkeyLabel(activeHotkeys.prevOption);
  const nextLabel = formatHotkeyLabel(activeHotkeys.nextOption);
  const flipLabel = formatHotkeyLabel(activeHotkeys.flip);
  const replayLabel = formatHotkeyLabel(activeHotkeys.replayVoice ?? "");
  const peekLabel = formatHotkeyLabel(activeHotkeys.peekSource);
  const lockLabel = formatHotkeyLabel(activeHotkeys.toggleLock);
  const panicLabel = formatHotkeyLabel(activeHotkeys.panic);
  const cycleLegend =
    activeHotkeys.prevOption === "MouseWheelUp" && activeHotkeys.nextOption === "MouseWheelDown"
      ? "滚轮↑/↓"
      : [prevLabel, nextLabel].filter(Boolean).join("/");

  const wheelBoundInRust =
    activeHotkeys.prevOption === "MouseWheelUp" ||
    activeHotkeys.nextOption === "MouseWheelDown" ||
    activeHotkeys.prevOption === "MouseWheelDown" ||
    activeHotkeys.nextOption === "MouseWheelUp";

  const handleWheelCycle = (e: React.WheelEvent) => {
    // Only handle DOM wheel if not already handled globally by Rust raw_mouse.rs
    if (wheelBoundInRust || !currentCard || e.deltaY === 0) return;
    // Do not hijack wheel unless user explicitly bound wheel
  };

  // Archetype 1 Collapsed Capsule Mode (Turn-Based Games)
  if (isTurnBased && capsuleCollapsed && currentCard) {
    return (
      <div
        className="flex h-screen w-screen items-start justify-center p-2"
        style={{ opacity: overlay.opacity }}
      >
        <div
          ref={cardRef}
          data-hud-style={overlayTheme}
          onClickCapture={handleGuardClickCapture}
          onMouseDown={handleStartDrag}
          className={`ps-overlay-glass flex w-full max-w-sm cursor-grab items-center justify-between gap-2 rounded-full px-3.5 py-2 shadow-xl active:cursor-grabbing ${
            effectivelyUnlocked ? "ring-2 ring-sky-400/70" : "ring-1 ring-white/10"
          }`}
        >
          <span className="truncate text-[11px] text-zinc-200">
            <RichText
              text={
                shouldHideSupport
                  ? stripSupportLanguageText(
                      currentCard.question,
                      langPrefs.targetLang,
                      langPrefs.supportLang,
                    )
                  : currentCard.question
              }
              revealCloze={false}
            />
          </span>
          <button
            onClick={() => setCapsuleCollapsed(false)}
            className="flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-200 hover:bg-indigo-500/35"
          >
            <ChevronDown className="h-3 w-3" />
            <Keycap label={flipLabel} highlight />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-screen w-screen items-start justify-center overflow-hidden p-2"
      style={{ opacity: overlay.opacity }}
    >
      <div
        ref={cardRef}
        onClickCapture={handleGuardClickCapture}
        onWheel={handleWheelCycle}
        className={`ps-overlay-glass relative flex w-full flex-col overflow-hidden shadow-2xl transition-all ${
          isWideBanner
            ? "max-w-[760px] rounded-xl px-4 py-2.5"
            : isSubtitleTicker
              ? "max-w-[680px] rounded-xl px-3.5 py-2"
              : isFocusReading
                ? "max-w-[540px] rounded-2xl p-4"
                : isNarrowSidebar
                  ? "max-w-[292px] rounded-xl p-2.5"
                  : "max-w-[396px] rounded-2xl p-3.5"
        } ${effectivelyUnlocked ? "ring-2 ring-sky-400/70" : "ring-1 ring-white/10"}`}
      >
        {/* Minimal 2px HUD XP Progress Bar */}
        <div className="absolute inset-x-0 top-0 h-0.5 bg-white/10">
          <div
            className="h-full bg-gradient-to-r from-indigo-400 via-sky-400 to-emerald-400 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Header Strip (Two-row non-overlapping adaptive header) */}
        <div className={`${isSubtitleTicker ? "mb-1.5 space-y-1" : "mb-2 space-y-1.5"} shrink-0 text-[11px] text-zinc-400`}>
          {/* Row 1: Drag handle + Brand/Voice Status + Compact Icon Controls */}
          <div
            onMouseDown={handleStartDrag}
            className="flex cursor-grab items-center justify-between gap-2 active:cursor-grabbing"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              {!isSubtitleTicker && (
                <span className="shrink-0 font-medium text-indigo-300">PlayScholar</span>
              )}
              {voiceLoopActive && voicePhase && (
                <span className="min-w-0 truncate rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-200">
                  {voicePhase}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {overlay.gamepadStudyMode ? (
                <span className="mr-1 inline-flex items-center gap-1 rounded border border-[#d99b3c]/40 bg-[#d99b3c]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#f3d19c]">
                  <Gamepad2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                  <span>
                    {overlay.autoPauseRemainingCards > 0
                      ? `定时答题 · 剩 ${overlay.autoPauseRemainingCards} 题`
                      : "学习模式"}
                  </span>
                </span>
              ) : (
                overlay.activeSafetyTier === "offline_emulator" &&
                overlay.autoPauseCountdownSec !== null && (
                  <span className="mr-1 inline-flex items-center gap-1 rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-sky-200">
                    <span>
                      ⏱ {Math.floor(overlay.autoPauseCountdownSec / 60)}:
                      {String(overlay.autoPauseCountdownSec % 60).padStart(2, "0")}
                    </span>
                  </span>
                )
              )}
              {isTurnBased && (
                <button
                  onClick={() => setCapsuleCollapsed(true)}
                  className="rounded p-1 hover:bg-white/10"
                  title={t("overlay.capsuleCollapse")}
                >
                  <ChevronUp className="h-3 w-3 text-zinc-300" />
                </button>
              )}
              {currentCard && (
                <button
                  onClick={() => actionRef.current.onReplayVoice()}
                  className="rounded p-1 text-zinc-300 transition hover:bg-white/10"
                  title={`重播当前语音${replayLabel ? ` (${replayLabel})` : ""}`}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
              {currentCard && (
                <button
                  onClick={() => {
                    if (voiceLoopActive) {
                      stopAllSpeech();
                      setVoiceLoopActive(false);
                      saveVoiceLoopActive(false);
                      setVoicePhase("");
                    } else {
                      setVoiceLoopActive(true);
                      saveVoiceLoopActive(true);
                    }
                  }}
                  className={`rounded p-1 transition ${
                    voiceLoopActive
                      ? "bg-emerald-500/25 text-emerald-300"
                      : "text-zinc-300 hover:bg-white/10"
                  }`}
                  title="语音磨耳朵模式 (Voice Loop)"
                >
                  <Headphones className="h-3 w-3" />
                </button>
              )}
              {currentCard && (
                <button
                  onClick={() => setPeekSource((v) => !v)}
                  className="rounded p-1 hover:bg-white/10"
                  title={`${t("overlay.peekPage", { page: currentCard.pageNumber })} (${peekLabel})`}
                >
                  <BookOpen className="h-3 w-3 text-zinc-300" />
                </button>
              )}
              <button
                onClick={() => void toggleLock()}
                className="rounded p-1 hover:bg-white/10"
                title={`${overlay.clickThrough ? t("overlay.locked") : t("overlay.unlocked")} (${lockLabel})`}
              >
                {overlay.clickThrough ? (
                  <Lock className="h-3 w-3 text-amber-400" />
                ) : (
                  <Unlock className="h-3 w-3 text-sky-400" />
                )}
              </button>
            </div>
          </div>

          {/* Row 2: Stats + Quick Card Type Filter + Hide Options Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="flex items-center gap-1.5">
              {!isSubtitleTicker && (
                <span className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  {t("overlay.combo", { count: combo })}
                </span>
              )}
              <span className="shrink-0 text-[10px] text-zinc-400">
                {t("overlay.coverage", { done: stats.reviewedToday, due: dueCards.length })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <div className="flex rounded-md border border-white/10 bg-black/30 p-0.5 text-[9px]">
                {(
                  [
                    ["all", t("overlay.filterAll")],
                    ["mcq", t("overlay.filterMcq")],
                    ["cloze", t("overlay.filterCloze")],
                  ] as [CardFilter, string][]
                ).map(([filter, label]) => (
                  <button
                    key={filter}
                    onClick={() => {
                      resetCardUi();
                      setCardFilter(filter);
                    }}
                    className={`whitespace-nowrap rounded px-1.5 py-0.5 transition ${
                      cardFilter === filter
                        ? "bg-indigo-500/40 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  const cycle: OverlayStudyMode[] = ["static", "mixed", "dynamic"];
                  const next = cycle[(cycle.indexOf(overlayStudyMode) + 1) % cycle.length];
                  currentCardIdRef.current = null;
                  staticSinceDynamicRef.current = 0;
                  setDynamicError(null);
                  resetCardUi();
                  setOverlayStudyMode(next);
                  void saveOverlayStudyMode(next);
                }}
                title={
                  isZhUi
                    ? "点击切换：静态卡库 / 混合穿插 / AI 实时"
                    : "Switch: Static / Mixed / Live AI"
                }
                className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[9px] font-medium transition ${
                  overlayStudyMode === "dynamic"
                    ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                    : overlayStudyMode === "mixed"
                      ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                      : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {overlayStudyMode === "dynamic"
                  ? isZhUi
                    ? "AI实时"
                    : "Live AI"
                  : overlayStudyMode === "mixed"
                    ? isZhUi
                      ? "混合"
                      : "Mixed"
                    : isZhUi
                      ? "静态"
                      : "Static"}
              </button>

              {overlayStudyMode !== "dynamic" && (
                <button
                  onClick={() => {
                    const cycle: StudyOrderMode[] = ["smart", "sequential", "random"];
                    const next = cycle[(cycle.indexOf(orderMode) + 1) % cycle.length];
                    currentCardIdRef.current = null;
                    if (next === "random") shuffleWeightsRef.current.clear();
                    resetCardUi();
                    setOrderMode(next);
                    void saveOverlayOrderMode(next);
                  }}
                  title={isZhUi ? "点击切换出题顺序：智能 / 顺序(按页码) / 乱序" : "Switch order: Smart / Sequential / Shuffle"}
                  className="whitespace-nowrap rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[9px] text-zinc-300 transition hover:border-indigo-400/50 hover:text-white"
                >
                  {orderMode === "sequential"
                    ? isZhUi
                      ? "顺序"
                      : "Seq"
                    : orderMode === "random"
                      ? isZhUi
                        ? "乱序"
                        : "Shuf"
                      : isZhUi
                        ? "智能"
                        : "Smart"}
                </button>
              )}

              {isBilingualMode && isForceHideSupport && (
                <span
                  className="whitespace-nowrap rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-200"
                  title={
                    isZhUi
                      ? "已在「设置 → 学习语言模式」中开启考场沉浸（全程隐藏辅助译文）"
                      : "Immersion mode active in Settings (support language hidden)"
                  }
                >
                  {immersionBadgeLabel}
                </span>
              )}

              {isBilingualMode && !isForceHideSupport && (
                <button
                  onClick={() => {
                    const nextVis = isHideSupportFirst ? "always_show" : "hide_first";
                    if (nextVis === "hide_first") {
                      setSupportRevealed(false);
                    }
                    const nextPrefs: StudyLanguagePrefs = {
                      ...langPrefs,
                      supportVisibility: nextVis,
                    };
                    setLangPrefs(nextPrefs);
                    void saveStudyLanguagePrefs(nextPrefs).then(setLangPrefs);
                  }}
                  className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[9px] transition ${
                    isHideSupportFirst
                      ? "border-indigo-400/50 bg-indigo-500/25 text-indigo-100"
                      : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                  }`}
                  title={
                    isZhUi
                      ? `${hideSupportBtnLabel}：先仅显示${getStudyLangMeta(langPrefs.targetLang).shortZh}，点击或按确认后再显示${getStudyLangMeta(langPrefs.supportLang).shortZh}`
                      : `${hideSupportBtnLabel}: show ${getStudyLangMeta(langPrefs.targetLang).nameEn} first, then reveal ${getStudyLangMeta(langPrefs.supportLang).nameEn} on click/confirm`
                  }
                >
                  {hideSupportBtnLabel}
                </button>
              )}

              <button
                onClick={() => {
                  setHideMcqOptions((prev) => {
                    const next = !prev;
                    try {
                      localStorage.setItem(HIDE_MCQ_OPTIONS_KEY, String(next));
                    } catch {
                      // ignore storage failures
                    }
                    return next;
                  });
                }}
                className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[9px] transition ${
                  hideMcqOptions
                    ? "border-indigo-400/50 bg-indigo-500/25 text-indigo-100"
                    : "border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200"
                }`}
                title={t("overlay.hideOptionsTitle")}
              >
                {t("overlay.hideOptionsLabel")}
              </button>
            </div>
          </div>
        </div>

        {/* Opacity Slider when Unlocked in Desktop Companion Mode */}
        {!overlay.clickThrough && currentProfile.archetype === "desktop_card" && (
          <div className="mb-2 flex items-center gap-2 text-[10px] text-zinc-400">
            <span>{t("overlay.opacity")}</span>
            <input
              type="range"
              min={0.35}
              max={1}
              step={0.05}
              value={overlay.opacity}
              onChange={(e) => {
                const val = Number(e.target.value);
                setOverlay((prev) => ({ ...prev, opacity: val }));
                void setOverlayProfile(overlay.activeProfileId, val);
              }}
              className="h-1 flex-1 accent-indigo-400"
            />
            <span>{Math.round(overlay.opacity * 100)}%</span>
          </div>
        )}

        {/* Body: Empty State vs Active Card (Full height, no internal scrollbar) */}
        <div className="min-w-0">
        {!currentCard ? (
          overlayStudyMode === "dynamic" ? (
            <div className="space-y-2 py-4 text-center">
              <div className="text-xs font-medium text-indigo-300">
                {dynamicLoading
                  ? isZhUi
                    ? "AI 考官正在实时生成新情景题..."
                    : "AI examiner is generating fresh scenarios..."
                  : dynamicError
                    ? isZhUi
                      ? "动态出题暂不可用"
                      : "Dynamic quiz unavailable"
                    : isZhUi
                      ? "缓冲池已空，正在补货..."
                      : "Buffer empty, replenishing..."}
              </div>
              {dynamicError && (
                <div className="mx-auto max-w-xs text-[10px] text-rose-300/90">
                  {dynamicError}
                </div>
              )}
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  onClick={() => {
                    setDynamicError(null);
                    setDynamicLoading(true);
                    void ensureDynamicBuffer({
                      deckIds: overlayDeckIds,
                      cardFilter,
                      force: true,
                    }).then((res) => {
                      setDynamicLoading(false);
                      if (res.error) setDynamicError(res.error);
                      void refreshQueue();
                    });
                  }}
                  className="rounded border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-1 text-[10px] text-indigo-200 hover:bg-indigo-500/30"
                >
                  {isZhUi ? "重试出题" : "Retry"}
                </button>
                <button
                  onClick={() => {
                    setOverlayStudyMode("static");
                    void saveOverlayStudyMode("static");
                  }}
                  className="rounded border border-white/15 bg-white/8 px-2.5 py-1 text-[10px] text-zinc-200 hover:bg-white/15"
                >
                  {isZhUi ? "切回静态卡库" : "Switch to Static"}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-5 text-center">
              <div className="text-xs font-medium text-emerald-300">{t("overlay.allCaughtUp")}</div>
              <div className="mt-1 text-[10px] text-zinc-400">{t("overlay.allCaughtUpHint")}</div>
            </div>
          )
        ) : (
          <>
            {/* Dynamic Mode Micro-Strip: Compact Probe Angle + 3-Dimension Dots (no Chinese scenarioTag spoiler) */}
            {overlayStudyMode !== "static" && (() => {
              const meta = dynamicMetaRef.current.get(currentCard.id);
              if (!meta) return null;
              const dims = meta.unit ? parseDimensionStats(meta.unit.dimensionStatsJson) : null;
              return (
                <div className="mb-1 flex items-center justify-between gap-1 text-[9.5px]">
                  <span className="shrink-0 rounded border border-emerald-400/30 bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-200/90">
                    {getProbeAngleLabel(meta.buffer.probeAngle, isZhUi)}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {dims && (
                      <span
                        className="font-mono tracking-wider"
                        title={isZhUi ? "三维掌握进度（情景/辨析/挖空）" : "3-angle mastery progress"}
                      >
                        {ALL_PROBE_ANGLES.map((a) => {
                          const st = dims[a];
                          const ok = st.passes >= 1 && st.streak >= 1;
                          const bad = st.lastResult === "fail" || st.lastResult === "guess";
                          return (
                            <span
                              key={a}
                              className={
                                ok ? "text-emerald-400" : bad ? "text-amber-400" : "text-zinc-500"
                              }
                            >
                              {ok ? "●" : bad ? "▲" : "○"}
                            </span>
                          );
                        })}
                      </span>
                    )}
                    {revealed && (
                      <button
                        onClick={async () => {
                          if (savedDynamicId === currentCard.id) return;
                          await upsertCard({
                            knowledgePointId: meta.buffer.kpId,
                            deckId: meta.buffer.deckId,
                            documentId: meta.buffer.documentId,
                            cardType: meta.buffer.cardType,
                            pageNumber: meta.buffer.pageNumber,
                            sourceTitle: meta.buffer.sourceTitle || "Dynamic AI",
                            question: meta.buffer.question,
                            clozeAnswer: meta.buffer.clozeAnswer,
                            options: meta.buffer.options,
                            correctOptionIndex: meta.buffer.correctOptionIndex,
                            explanation: currentCard.explanation,
                            speechQuestion: currentCard.speechQuestion,
                            speechAnswer: currentCard.speechAnswer,
                            importance: currentCard.importance ?? 2,
                          });
                          setSavedDynamicId(currentCard.id);
                        }}
                        className="rounded border border-white/15 bg-white/8 px-1.5 py-0.5 text-[9px] text-zinc-200 hover:bg-white/15"
                      >
                        {savedDynamicId === currentCard.id
                          ? isZhUi
                            ? "已存"
                            : "Saved"
                          : isZhUi
                            ? "+存静态卡"
                            : "+Save"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {/* Question with KaTeX + Cloze Masking */}
            {(() => {
              const { primary, supportLine } =
                currentCard.cardType === "cloze" && isBilingualMode
                  ? splitBilingualStem(
                      currentCard.question,
                      langPrefs.targetLang,
                      langPrefs.supportLang,
                    )
                  : { primary: currentCard.question, supportLine: null };
              const displayPrimary = shouldHideSupport
                ? stripSupportLanguageText(primary, langPrefs.targetLang, langPrefs.supportLang)
                : primary;
              const canClickStemToRevealSupport =
                !revealed && isHideSupportFirst && !supportRevealed && supportAvail.anyHasSupport;
              const showInlineMcqSupportBtn =
                currentCard.cardType === "mcq" &&
                !revealed &&
                (!hideMcqOptions || mcqOptionsRevealed) &&
                (nextConfirmAction === "reveal_support" ||
                  nextConfirmAction === "reveal_option_support");
              const qSizeClass = isFocusReading
                ? "text-[13.5px] leading-relaxed"
                : isNarrowSidebar || isSubtitleTicker
                  ? "text-[11.5px] leading-snug"
                  : "text-xs leading-relaxed";
              return (
                <div className={isSubtitleTicker ? "space-y-1" : "space-y-1.5"}>
                  <div
                    onClick={() => {
                      if (canClickStemToRevealSupport) {
                        revealSupportNow();
                      }
                    }}
                    title={canClickStemToRevealSupport ? revealSupportActionLabel : undefined}
                    className={`whitespace-pre-line text-zinc-100 ${qSizeClass} ${
                      canClickStemToRevealSupport
                        ? "cursor-pointer rounded transition hover:bg-white/5"
                        : ""
                    }`}
                  >
                    <RichText
                      text={displayPrimary}
                      revealCloze={currentCard.cardType === "cloze" ? revealed : true}
                    />
                  </div>
                  {showInlineMcqSupportBtn && (
                    <button
                      onClick={
                        nextConfirmAction === "reveal_option_support"
                          ? revealOptionSupportNow
                          : revealSupportNow
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
                    >
                      <Eye className="h-2.5 w-2.5" />
                      <span>
                        {nextConfirmAction === "reveal_option_support"
                          ? isZh
                            ? "显示选项中文"
                            : "Show Option Translation"
                          : revealSupportActionLabel}
                      </span>
                      <Keycap label={confirmKeyLabel} highlight />
                    </button>
                  )}
                  {currentCard.cardType === "cloze" && !revealed && !shouldHideSupport && supportLine && (
                    <div
                      className={`whitespace-pre-line text-zinc-300/90 ${
                        isFocusReading ? "text-xs leading-relaxed" : "text-[11px] leading-snug"
                      }`}
                    >
                      <RichText text={supportLine} revealCloze={false} />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* MCQ Fast Flow */}
            {currentCard.cardType === "mcq" && currentCard.options && (
              <div className="mt-2 space-y-1.5">
                {!revealed && (
                  <div className="flex items-center justify-end gap-1" title={t("overlay.confidenceToggleTitle")}>
                    {(["confident", "guess"] as AnswerConfidence[]).map((level) => (
                      <button
                        key={level}
                        onClick={() => setConfidence(level)}
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-medium transition ${
                          confidence === level
                            ? level === "guess"
                              ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
                              : "border-emerald-400/50 bg-emerald-500/20 text-emerald-100"
                            : "border-white/10 bg-black/25 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {level === "confident"
                          ? t("overlay.confidenceConfident")
                          : t("overlay.confidenceGuess")}
                      </button>
                    ))}
                  </div>
                )}

                {hideMcqOptions && !mcqOptionsRevealed && !revealed ? (
                  <div className="flex items-center gap-1.5">
                    {nextConfirmAction === "reveal_support" ? (
                      <>
                        <button
                          onClick={revealSupportNow}
                          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/15 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{revealSupportActionLabel}</span>
                          <Keycap label={confirmKeyLabel} highlight />
                        </button>
                        <button
                          onClick={revealOptionsNow}
                          className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                        >
                          {isZhUi ? "直接看选项" : "Skip to Opts"}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={revealOptionsNow}
                          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/15 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{t("overlay.revealOptions")}</span>
                          <Keycap label={confirmKeyLabel} highlight />
                        </button>
                        {isHideSupportFirst && supportAvail.stemHasSupport && !supportRevealed && (
                          <button
                            onClick={revealSupportNow}
                            className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                          >
                            {revealSupportActionLabel}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <div
                    className={`grid ${
                      isSubtitleTicker
                        ? "grid-cols-4 gap-1"
                        : isWideBanner
                          ? "grid-cols-2 gap-1.5"
                          : "grid-cols-1 gap-1.5"
                    }`}
                  >
                    {optionOrder.map((origIdx, dispIdx) => {
                      const opt = currentCard.options?.[origIdx] ?? "";
                      const isSelected = selectedOption === origIdx;
                      const isCorrect = origIdx === currentCard.correctOptionIndex;
                      const isFocused = !revealed && focusedIndex === dispIdx;
                      let tone = isFocused
                        ? "border-indigo-400/70 bg-indigo-500/20 text-white ring-1 ring-indigo-400/40"
                        : "border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10";
                      if (revealed) {
                        if (isCorrect) {
                          tone = "border-emerald-400/50 bg-emerald-500/20 text-emerald-100";
                        } else if (isSelected) {
                          tone = "border-rose-400/50 bg-rose-500/20 text-rose-100";
                        }
                      }
                      const badgeLabel =
                        hasDirectChoiceKeys && choiceLabels[dispIdx]
                          ? choiceLabels[dispIdx]
                          : String.fromCharCode(65 + dispIdx);
                      return (
                        <button
                          key={`${currentCard.id}-${origIdx}`}
                          onMouseEnter={() => {
                            if (!revealed) setFocusedIndex(dispIdx);
                          }}
                          onClick={() => handleChooseOption(dispIdx)}
                          className={`flex items-start gap-1.5 rounded-lg border text-left transition ${
                            isFocusReading
                              ? "px-3 py-2 text-xs"
                              : isSubtitleTicker
                                ? "px-2 py-1 text-[10.5px]"
                                : isNarrowSidebar
                                  ? "px-2 py-1 text-[10.5px]"
                                  : "px-2.5 py-1.5 text-[11px]"
                          } ${tone}`}
                        >
                          <span className="mt-0.5 shrink-0">
                            <Keycap label={badgeLabel} highlight={!revealed && isFocused} />
                          </span>
                          <span className="min-w-0 flex-1 break-words leading-snug">
                            <RichText
                              text={
                                shouldHideOptionSupport
                                  ? stripSupportLanguageText(
                                      opt,
                                      langPrefs.targetLang,
                                      langPrefs.supportLang,
                                    )
                                  : opt
                              }
                              revealCloze
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Cloze Reveal */}
            {currentCard.cardType === "cloze" && !revealed && (
              <button
                onClick={() => {
                  if (nextConfirmAction === "reveal_support") {
                    revealSupportNow();
                    return;
                  }
                  setRevealed(true);
                  revealedAtRef.current = Date.now();
                  setFocusedIndex(2);
                }}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/15 py-1.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
              >
                <Eye className="h-3 w-3" />
                <span>
                  {nextConfirmAction === "reveal_support"
                    ? revealSupportActionLabel
                    : t("overlay.flipHint")}
                </span>
                <Keycap label={confirmKeyLabel} highlight />
              </button>
            )}

            {/* Explanation & Grading Footer */}
            {revealed && (
              <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2">
                {pendingGoodTimer && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md bg-emerald-500/15 px-2 py-1 text-[10px] text-emerald-200">
                    <span>
                      {mcqGradeOverride === Rating.Hard
                        ? t("overlay.selectedHard")
                        : mcqGradeOverride === Rating.Easy
                          ? t("overlay.selectedEasy")
                          : t("overlay.correctAutoGood")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          setMcqGradeOverride((prev) =>
                            prev === Rating.Hard ? null : Rating.Hard,
                          )
                        }
                        className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${
                          mcqGradeOverride === Rating.Hard
                            ? "bg-amber-500/35 text-amber-100 ring-1 ring-amber-400/60"
                            : "bg-black/30 hover:bg-black/50"
                        }`}
                      >
                        {hasDirectChoiceKeys && choiceLabels[1] && <Keycap label={choiceLabels[1]} />}
                        <span>{t("overlay.overrideHard")}</span>
                      </button>
                      <button
                        onClick={() =>
                          setMcqGradeOverride((prev) =>
                            prev === Rating.Easy ? null : Rating.Easy,
                          )
                        }
                        className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${
                          mcqGradeOverride === Rating.Easy
                            ? "bg-emerald-500/35 text-emerald-100 ring-1 ring-emerald-400/60"
                            : "bg-black/30 hover:bg-black/50"
                        }`}
                      >
                        {hasDirectChoiceKeys && choiceLabels[3] && <Keycap label={choiceLabels[3]} />}
                        <span>{t("overlay.overrideEasy")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {currentCard.cardType === "mcq" &&
                  selectedOption !== null &&
                  selectedOption !== currentCard.correctOptionIndex && (
                    <div className="flex items-center justify-between gap-2 rounded-md bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200">
                      <span>{t("overlay.wrongAutoAgain")}</span>
                      {highConfidenceMiss && (
                        <span className="rounded bg-rose-500/30 px-1.5 py-0.5 text-[9px] text-rose-100">
                          {t("overlay.highConfidenceMiss")}
                        </span>
                      )}
                    </div>
                  )}

                {isForceHideSupport ? (
                  currentCard.explanation &&
                  !isSupportDominantText(
                    currentCard.explanation,
                    langPrefs.targetLang,
                    langPrefs.supportLang,
                  ) ? (
                    <div className="whitespace-pre-line text-[11px] leading-relaxed text-zinc-300">
                      <RichText
                        text={stripSupportLanguageText(
                          currentCard.explanation,
                          langPrefs.targetLang,
                          langPrefs.supportLang,
                        )}
                        revealCloze
                      />
                    </div>
                  ) : (
                    <div className="text-[10px] text-zinc-500">
                      {isZhUi
                        ? `已开启考场沉浸（全程隐藏${getStudyLangMeta(langPrefs.supportLang).shortZh}译文与解析）`
                        : `Immersion mode active (${getStudyLangMeta(langPrefs.supportLang).nameEn} hidden)`}
                    </div>
                  )
                ) : currentCard.cardType === "cloze" && currentCard.explanation ? (
                  <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-2">
                    <div className="mb-1 text-[10px] font-medium text-emerald-300">
                      {isBilingualMode
                        ? isZhUi
                          ? `${getStudyLangMeta(langPrefs.supportLang).shortZh}挖空答案 / 解析`
                          : `${getStudyLangMeta(langPrefs.supportLang).nameEn} Answer / Explanation`
                        : isZhUi
                          ? "答案解析"
                          : "Explanation"}
                    </div>
                    <div className="whitespace-pre-line text-[11px] leading-relaxed text-emerald-50">
                      <RichText text={currentCard.explanation} revealCloze />
                    </div>
                  </div>
                ) : (
                  currentCard.explanation && (
                    <div className="whitespace-pre-line text-[11px] leading-relaxed text-zinc-300">
                      <RichText text={currentCard.explanation} revealCloze />
                    </div>
                  )
                )}

                {currentCard.cardType === "cloze" ? (
                  <div
                    className={
                      isWideBanner || isSubtitleTicker
                        ? "flex items-center gap-1.5"
                        : "space-y-1.5"
                    }
                  >
                    <div
                      className={`grid gap-1 ${
                        isNarrowSidebar
                          ? "grid-cols-2"
                          : isWideBanner || isSubtitleTicker
                            ? "grid-cols-4 shrink-0"
                            : "grid-cols-4"
                      }`}
                    >
                      {(
                        [
                          [Rating.Again, "Again", choiceLabels[0]],
                          [Rating.Hard, "Hard", choiceLabels[1]],
                          [Rating.Good, "Good", choiceLabels[2]],
                          [Rating.Easy, "Easy", choiceLabels[3]],
                        ] as [Grade, string, string][]
                      ).map(([grade, label, keyLabel], gIdx) => (
                        <button
                          key={grade}
                          onMouseEnter={() => setFocusedIndex(gIdx)}
                          onClick={() => setFocusedIndex(gIdx)}
                          className={`flex flex-col items-center gap-0.5 rounded border px-2 py-1 text-[10px] transition ${
                            focusedIndex === gIdx
                              ? "border-indigo-400/70 bg-indigo-500/25 text-white ring-1 ring-indigo-400/40"
                              : "border-white/10 bg-white/5 text-zinc-200 hover:bg-indigo-500/20"
                          }`}
                        >
                          {hasDirectChoiceKeys && keyLabel && (
                            <Keycap label={keyLabel} highlight={focusedIndex === gIdx} />
                          )}
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-1 items-center justify-between gap-1.5">
                      <button
                        onClick={() => {
                          const grades: Grade[] = [
                            Rating.Again,
                            Rating.Hard,
                            Rating.Good,
                            Rating.Easy,
                          ];
                          void commitReview(
                            currentCard,
                            grades[focusedIndex] ?? Rating.Good,
                            false,
                          );
                        }}
                        className="flex flex-1 items-center justify-center gap-2 rounded bg-indigo-500/80 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                      >
                        <span>{t("overlay.nextCard")}</span>
                        <Keycap label={confirmKeyLabel} highlight />
                      </button>
                      <button
                        onClick={() => setPeekSource((v) => !v)}
                        title={t("overlay.peekSource")}
                        className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-amber-300 hover:bg-white/10"
                      >
                        <Eye className="h-3 w-3" />
                        <span>P.{currentCard.pageNumber}</span>
                      </button>
                      <button
                        onClick={() =>
                          void toggleCardFlag(currentCard.id, !currentCard.flaggedForReview).then(
                            refreshQueue,
                          )
                        }
                        title={t("overlay.markReview")}
                        className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] ${
                          currentCard.flaggedForReview
                            ? "border-rose-400/50 bg-rose-500/20 text-rose-300"
                            : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                        }`}
                      >
                        <Flag className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      onClick={handleAdvanceAfterMiss}
                      className="flex flex-1 items-center justify-center gap-2 rounded bg-indigo-500/80 py-1 text-[11px] font-medium text-white hover:bg-indigo-500"
                    >
                      <span>{t("overlay.nextCard")}</span>
                      <Keycap label={confirmKeyLabel} highlight />
                    </button>
                    <button
                      onClick={() => setPeekSource((v) => !v)}
                      title={t("overlay.peekSource")}
                      className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-amber-300 hover:bg-white/10"
                    >
                      <Eye className="h-3 w-3" />
                      <span>P.{currentCard.pageNumber}</span>
                    </button>
                    <button
                      onClick={() =>
                        void toggleCardFlag(currentCard.id, !currentCard.flaggedForReview).then(
                          refreshQueue,
                        )
                      }
                      title={t("overlay.markReview")}
                      className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] ${
                        currentCard.flaggedForReview
                          ? "border-rose-400/50 bg-rose-500/20 text-rose-300"
                          : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                      }`}
                    >
                      <Flag className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Non-Focus Source Page Peek Preview */}
            {peekSource && (
              <div className="mt-2 space-y-1.5 rounded-lg border border-amber-400/25 bg-black/60 p-2 text-[10px] text-amber-200/90">
                <div>
                  {currentCard.sourceTitle} ·{" "}
                  {t("common.sourcePage", { page: currentCard.pageNumber })}
                </div>
                {peekImgUrl && (
                  <img
                    src={peekImgUrl}
                    alt="Slide Peek"
                    className={`w-full rounded border border-white/10 object-contain ${
                      isFocusReading
                        ? "max-h-72"
                        : isNarrowSidebar || isSubtitleTicker
                          ? "max-h-36"
                          : "max-h-48"
                    }`}
                  />
                )}
              </div>
            )}
          </>
        )}
        </div>

        {/* Compact Bottom Hotkey Legend (Reflects Exact Active Bindings) */}
        <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-white/10 pt-1.5 text-[10px] text-zinc-400">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {overlay.gamepadEnabled && overlay.gamepadStudyMode ? (() => {
              const gb = overlay.gamepadBindings ?? DEFAULT_GAMEPAD_BINDINGS;
              const confirmText = formatGamepadToken(gamepadType, gb.flip);
              const peekText = formatGamepadToken(gamepadType, gb.peekSource);
              const chordText = formatGamepadToken(gamepadType, gb.toggleStudy);
              const directChoices = gb.choices
                .map((tok) => formatGamepadToken(gamepadType, tok))
                .filter(Boolean);
              const navLabel = gb.stickNavEnabled
                ? isZh
                  ? "摇杆/十字键 切项"
                  : "Stick/D-Pad Nav"
                : gb.prevOption || gb.nextOption
                  ? `${formatGamepadToken(gamepadType, gb.prevOption)}/${formatGamepadToken(gamepadType, gb.nextOption)} ${isZh ? "切项" : "Nav"}`
                  : "";
              return (
                <span className="inline-flex flex-wrap items-center gap-1 text-amber-200/95">
                  <Gamepad2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                  {confirmText && (
                    <Keycap
                      label={isZh ? `${confirmText} 确认/翻面` : `${confirmText} Confirm`}
                      highlight
                    />
                  )}
                  {directChoices.length > 0 && (
                    <Keycap
                      label={
                        isZh
                          ? `${directChoices.join("/")} 选项`
                          : `${directChoices.join("/")} Opt`
                      }
                    />
                  )}
                  {navLabel && <Keycap label={navLabel} />}
                  {peekText && (
                    <Keycap label={isZh ? `${peekText} 速览` : `${peekText} Peek`} />
                  )}
                  {chordText && (
                    <Keycap label={isZh ? `${chordText} 退出` : `${chordText} Exit`} />
                  )}
                </span>
              );
            })() : (
              <>
                {overlay.activeSafetyTier === "offline_emulator" &&
                  overlay.gamepadEnabled &&
                  overlay.dpadRealtimeEnabled && (
                    <span className="inline-flex items-center gap-1 text-emerald-300/90">
                      <Gamepad2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                      <Keycap label="↑↓切项" />
                      <Keycap label="→确认" highlight />
                      <Keycap label="←重播" />
                    </span>
                  )}
                {cycleLegend && (
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[10px] text-zinc-400">{isZh ? "切项" : "Nav"}</span>
                    <Keycap label={cycleLegend} />
                  </span>
                )}
                {flipLabel && (
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[10px] text-zinc-400">{isZh ? "确认" : "OK"}</span>
                    <Keycap label={flipLabel} highlight />
                  </span>
                )}
                {replayLabel && (
                  <span className="inline-flex items-center gap-1">
                    <span className="text-[10px] text-zinc-400">{isZh ? "重播" : "Replay"}</span>
                    <Keycap label={replayLabel} />
                  </span>
                )}
              </>
            )}
            {overlay.clickThrough && !overlay.tempUnlocked && !isNarrowSidebar && (
              <span className="text-[10px] text-zinc-500">{t("overlay.altUnlockHint")}</span>
            )}
            {overlay.uipiBlocked && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] text-amber-300">
                {isZh ? "管理员游戏：热键受限" : "Admin Game: UIPI"}
              </span>
            )}
          </div>
          {!isNarrowSidebar && !isSubtitleTicker && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {lockLabel && (
                <div className="flex items-center gap-1">
                  <span>{t("overlay.lockShort")}</span>
                  <Keycap label={lockLabel} />
                </div>
              )}
              {peekLabel && (
                <div className="flex items-center gap-1">
                  <span>{t("overlay.peekShort")}</span>
                  <Keycap label={peekLabel} />
                </div>
              )}
              {panicLabel && (
                <div className="flex items-center gap-1">
                  <span>{t("overlay.panicShort")}</span>
                  <Keycap label={panicLabel} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
