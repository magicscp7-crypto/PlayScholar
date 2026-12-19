import {StudyStrip} from "../shared/study/Stats";
import { useAttempt,elapsed,practice,useReading } from "../shared/study/activity";
import {RewardsDrawer} from "../shared/gamification/RewardsDrawer";
import {PomodoroPill} from "../shared/components/PomodoroPill";
import {fitInterval} from "../shared/study/intervalPicker";
import { GoalWidget } from "../shared/goals/GoalWidget";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Flag,
  Gamepad2,
  GripVertical,
  Headphones,
  Hourglass,
  Keyboard,
  Lock,
  Mic,
  MoreHorizontal,
  RotateCcw,
  Timer,
  Unlock,
  Volume2,
  X,
} from "lucide-react";
import {
  buildShadowingSequence,
  cleanSpeechText,
  loadVoiceSettings,
  hydrateVoiceSettingsFromDb,
  playMetronomeCue,
  playSubtleChime,
  precacheSpeech,
  saveVoiceSettings,
  setTtsDuckVolume,
  speakText,
  stopAllSpeech,
  type SpeechLangMode,
  type VoiceSettings,
  type VoiceStudyStyle,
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
  getOverlayScopeProgress,
  getTodayStats,
  listCards,
  listDecks,
  submitCardReview,
  subscribeDataChanged,
  toggleCardFlag,
  undoLastReview,
  upsertCard,
  type OverlayScopeProgress,
} from "../shared/ipc/db";
import { computeOverlayProgressDisplay } from "./overlayProgress";
import { extractCoreAudioPrompt } from "./glanceHighlighter";
import { parseCardBlitzJson } from "../main-window/pipeline/blitzDistiller";
import { getPageImageDataUrl, getAiSettings } from "../shared/ipc/documents";
import {
  completeCurriculumLesson,
  completeCurriculumStep,
  getCurriculumOverview,
  getNextOverlayCurriculumBundles,
} from "../shared/ipc/curriculum";
import { prefetchNextCurriculumLesson } from "../main-window/pipeline/curriculumPrefetcher";
import {
  buildSmartOverlayQueue,
  type OverlayCurriculumBundleMeta,
} from "../shared/curriculum/overlayCurriculumQueue";
import { recordGameSessionReview, triggerGamepadRumble } from "../shared/ipc/feedback";
import { ensureDynamicBuffer } from "../shared/dynamic/bufferManager";
import { interleaveMixedQueue } from "../shared/dynamic/mixQueue";
import {
  evaluateDynamicAttempt,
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
  getOverlayState,
  hasSavedOverlayCardFilter,
  isTauriRuntime,
  loadOverlayCardFilter,
  loadOverlayCurriculumPrefs,
  loadOverlayDeckIds,
  loadOverlayFocusPrefs,
  loadOverlayOrderMode,
  loadOverlaySessionGoal,
  loadOverlayStudyMode,
  loadOverlayThemeId,
  resolveOverlayLayout,
  optionColumns,
  loadStudyLanguagePrefs,
  notifyCardReviewed,
  saveOverlayCardFilter,
  saveOverlayOrderMode,
  saveOverlayStudyMode,
  saveStudyLanguagePrefs,
  setOverlayClickThrough,
  setOverlayProfile,
  subscribeOverlayCardFilterChanged,
  subscribeOverlayCurriculumPrefsChanged,
  subscribeOverlayDeckIdsChanged,
  subscribeOverlayFocusPrefsChanged,
  subscribeOverlayOrderModeChanged,
  subscribeOverlaySessionGoalChanged,
  subscribeOverlayState,
  subscribeOverlayStudyModeChanged,
  subscribeOverlayThemeChanged,
  subscribeStudyLanguagePrefsChanged,
  triggerPanicMode,
  type OverlayCurriculumPrefs,
  type OverlayFocusPrefs,
  type OverlayStudyMode,
  type OverlayThemeId,
  type SessionGoalValue,
  type StudyLanguagePrefs,
  type StudyOrderMode,
} from "../shared/ipc/overlay";
import {
  listGameProfiles,
  saveOverlayGeometry,
  subscribeProfilesChanged,
} from "../shared/ipc/profiles";
import {
  subscribeSmartTriggerHush,
  subscribeSmartTriggerStatus,
  type SmartTriggerStatus,
} from "../shared/ipc/smartTrigger";
import { subscribeAudioDuck } from "../shared/ipc/audioDucking";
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
import {
  detectCardSupportAvailability,
  resolveConfirmAction,
  type ConfirmStepAction,
} from "./revealFlow";
import {
  loadThemeSettings,
  resolveOverlayUiStyle,
  subscribeThemeChanged,
  type ThemeSettings,
} from "../shared/preferences/theme";
import { SaoOverlayHud } from "../sao-theme/overlay/SaoOverlayHud";
import { VocabOverlayHud } from "./VocabOverlayHud";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CardFilter,
  type CardRecord,
  type CurriculumStepRecord,
  type DeckRecord,
  type GameProfileRecord,
  type OverlayRuntimeState,
  type TodayStats,
} from "../shared/types";

function stripStepPrefix(raw: string): string {
  let prev: string;
  let curr = (raw ?? "").trimStart();
  do {
    prev = curr;
    curr = curr
      .replace(/^(?:[\s💡📌🔑]|助学铺垫\s*[:：]?|课件核心\s*[:：]?|核心原理\s*[:：]?)+/u, "")
      .trimStart();
  } while (curr !== prev);
  return curr;
}

function Keycap({
  label,
  highlight = false,
  dimmed = false,
}: {
  label: string;
  highlight?: boolean;
  dimmed?: boolean;
}) {
  return (
    <kbd
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium tabular-nums ${
        highlight
          ? "border-[#d99b3c]/50 bg-[#d99b3c]/15 text-[#f3d19c]"
          : dimmed
            ? "border-white/10 bg-white/5 text-zinc-400/65"
            : "border-white/12 bg-white/8 text-zinc-300"
      }`}
    >
      {label}
    </kbd>
  );
}

type VoicePhaseState = {
  icon: "headphones" | "mic" | "volume" | "hourglass" | "check";
  text: string;
} | null;

const REVEAL_ADVANCE_GUARD_MS = 250;
const UNDO_WINDOW_MS = 5000;
const HIDE_MCQ_OPTIONS_KEY = "playscholar_hide_mcq_options";

function loadHideMcqOptions(): boolean {
  try {
    return localStorage.getItem(HIDE_MCQ_OPTIONS_KEY) === "true";
  } catch {
    return false;
  }
}

const VOICE_LOOP_STORAGE_KEY = "playscholar_overlay_voice_enabled_v1";
const OVERLAY_HOTKEY_LEGEND_SEEN_KEY = "playscholar_overlay_hotkey_legend_seen_v1";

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
  const [themeSettings, setThemeSettings] = useState<ThemeSettings>(loadThemeSettings);
  useEffect(() => {
    let unsub: (() => void) | undefined;
    void subscribeThemeChanged(setThemeSettings).then((fn) => {
      unsub = fn;
    });
    return () => unsub?.();
  }, []);
  const [decks, setDecks] = useState<DeckRecord[]>([]);
  const [profiles, setProfiles] = useState<GameProfileRecord[]>([]);
  const [dueCards, setDueCards] = useState<CardRecord[]>([]);
  const [scopeProgress, setScopeProgress] = useState<OverlayScopeProgress | null>(null);
  const [, setStats] = useState<TodayStats>({
    reviewedToday: 0,
    dueCount: 0,
    flaggedCount: 0,
    totalCards: 0,
    newCards: 0,
    learningCards: 0,
    masteredCards: 0,
  });
  const [cardFilter, setCardFilter] = useState<CardFilter>(loadOverlayCardFilter);
  const [focusPrefs, setFocusPrefs] = useState<OverlayFocusPrefs>(loadOverlayFocusPrefs);
  const [manualFocusBurst, setManualFocusBurst] = useState(false);
  const [eliminatedIndices, setEliminatedIndices] = useState<Set<number>>(() => new Set());
  const [readingAnchorIdx, setReadingAnchorIdx] = useState(0);
  const [forceFullCardId, setForceFullCardId] = useState<string | null>(null);
  const suppressDataChangedUntilRef = useRef<number>(0);
  const [overlayDeckIds, setOverlayDeckIds] = useState<string[]>(loadOverlayDeckIds);
  const activeVocabDeck = useMemo(() => {
    if (overlayDeckIds.length === 0) return null;
    const selected = overlayDeckIds
      .map((id) => decks.find((d) => d.id === id))
      .filter((d): d is DeckRecord => Boolean(d));
    if (selected.length > 0 && selected.every((d) => d.learningMode === "vocab")) {
      return selected[0];
    }
    return null;
  }, [overlayDeckIds, decks]);
  const activeVocabDeckRef = useRef<DeckRecord | null>(null);
  activeVocabDeckRef.current = activeVocabDeck;
  const [orderMode, setOrderMode] = useState<StudyOrderMode>(loadOverlayOrderMode);
  const [overlayStudyMode, setOverlayStudyMode] = useState<OverlayStudyMode>(loadOverlayStudyMode);
  const [curriculumPrefs, setCurriculumPrefs] =
    useState<OverlayCurriculumPrefs>(loadOverlayCurriculumPrefs);
  const [backlogPaused, setBacklogPaused] = useState(false);
  const [lessonGraduatedToast, setLessonGraduatedToast] = useState<string | null>(null);
  const lessonToastTimerRef = useRef<number | null>(null);
  const [teachMicroPickedIdx, setTeachMicroPickedIdx] = useState<number | null>(null);
  const [showBeat1InReveal, setShowBeat1InReveal] = useState(false);
  const [showTeachExample, setShowTeachExample] = useState(false);
  const [beat2SupportRevealed, setBeat2SupportRevealed] = useState(false);
  const curriculumMetaRef = useRef<
    Map<string, { step: CurriculumStepRecord; bundleMeta: OverlayCurriculumBundleMeta }>
  >(new Map());
  const [dynamicLoading, setDynamicLoading] = useState(false);
  const [dynamicError, setDynamicError] = useState<string | null>(null);
  const [savedDynamicId, setSavedDynamicId] = useState<string | null>(null);
  const dynamicMetaRef = useRef<
    Map<string, { buffer: BufferedQuestionRecord; unit?: KnowledgeUnitRecord }>
  >(new Map());
  const overlayVisibleRef = useRef(false);
  const lastAutoPrefetchAtRef = useRef(0);
  const staticSinceDynamicRef = useRef(0);
  const [globalLayout, setOverlayTheme] = useState<OverlayThemeId>(loadOverlayThemeId);
  const [sessionGoal, setSessionGoal] = useState<SessionGoalValue>(loadOverlaySessionGoal);
  const [sessionReviewedCount, setSessionReviewedCount] = useState(0);
  const [sessionGoalToast, setSessionGoalToast] = useState(false);
  const sessionGoalToastTimerRef = useRef<number | null>(null);
  const hiddenSinceRef = useRef<number | null>(Date.now());
  const prevExeRef = useRef<string | null>(null);
  const prevSessionReviewedRef = useRef(0);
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
  const comboRef = useRef(0);
  const [peekSource, setPeekSource] = useState(false);
  const [peekImgUrl, setPeekImgUrl] = useState<string | null>(null);
  const [voiceLoopActive, setVoiceLoopActive] = useState<boolean>(loadVoiceLoopActive);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(loadVoiceSettings);

  useEffect(() => {
    void hydrateVoiceSettingsFromDb().then((hydrated) => {
      setVoiceSettings(hydrated);
    });
  }, []);
  const [smartTriggerHushed, setSmartTriggerHushed] = useState(false);
  const [smartTriggerStatus, setSmartTriggerStatus] = useState<SmartTriggerStatus | null>(null);
  const [voiceReplayNonce, setVoiceReplayNonce] = useState(0);
  const [voicePhase, setVoicePhase] = useState<VoicePhaseState>(null);
  const [shadowPhaseLabel, setShadowPhaseLabel] = useState<string | null>(null);
  const [capsuleCollapsed, setCapsuleCollapsed] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showHotkeySheet, setShowHotkeySheet] = useState<boolean>(() => {
    try {
      return localStorage.getItem(OVERLAY_HOTKEY_LEGEND_SEEN_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const dismissHotkeySheet = () => {
    setShowHotkeySheet(false);
    try {
      localStorage.setItem(OVERLAY_HOTKEY_LEGEND_SEEN_KEY, "1");
    } catch {
      // ignore storage failures
    }
  };
  const [cardStartedAt, setCardStartedAt] = useState(() => Date.now());
  const [overlay, setOverlay] = useState<OverlayRuntimeState>({
    visible: false,
    clickThrough: true,
    tempUnlocked: false,
    hoverAwake: false,
    panicHidden: false,
    activeProfileId: "turn_based",
    opacity: 0.68,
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
  const [lastReview, setLastReview] = useState<{ card: CardRecord; at: number } | null>(null);
  const lastReviewRef = useRef<{ card: CardRecord; at: number } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const undoInFlightRef = useRef(false);
  const revealedAtRef = useRef<number>(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [gamepadType, setGamepadType] = useState<GamepadTypeId>(loadGamepadTypeId);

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

  const clearUndoWindow = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    lastReviewRef.current = null;
    setLastReview(null);
  }, []);

  const armUndoWindow = useCallback(
    (cardSnapshot: CardRecord) => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
      const entry = { card: { ...cardSnapshot }, at: Date.now() };
      lastReviewRef.current = entry;
      setLastReview(entry);
      undoTimerRef.current = window.setTimeout(() => {
        undoTimerRef.current = null;
        lastReviewRef.current = null;
        setLastReview(null);
      }, UNDO_WINDOW_MS);
    },
    [],
  );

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
          ? `${b.explanation}${t("overlayExtra.pitfallPrefix")}${b.trapAnalysis}`
          : b.explanation;
        return {
          id: b.id,
          knowledgePointId: b.kpId,
          deckId: b.deckId,
          documentId: b.documentId,
          cardType: b.cardType,
          pageNumber: b.pageNumber,
          sourceTitle: b.sourceTitle || unit?.sourceTitle || t("overlay.dynamicAiSource"),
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

    const maybeReplenishDynamic = (readyCount: number, targetDeckIds: string[] = overlayDeckIds) => {
      const dynSettings = loadDynamicQuizSettings();
      const nowMs = Date.now();
      if (
        overlayVisibleRef.current &&
        readyCount < Math.max(2, Math.ceil(dynSettings.targetBufferSize * 0.6)) &&
        nowMs - lastAutoPrefetchAtRef.current > 15_000
      ) {
        lastAutoPrefetchAtRef.current = nowMs;
        setDynamicLoading(true);
        void ensureDynamicBuffer({ deckIds: targetDeckIds, cardFilter }).then((res) => {
          setDynamicLoading(false);
          if (res.error) {
            setDynamicError(res.error);
          } else if (res.generated > 0) {
            setDynamicError(null);
          }
        });
      }
    };

    const mapStepToOverlayCard = (
      step: CurriculumStepRecord,
      bundleMeta: OverlayCurriculumBundleMeta,
    ): CardRecord => {
      if ((step.stepType === "check_card" || step.stepType === "boss_card") && step.card) {
        return step.card;
      }
      return {
        id: `__teach__${step.id}`,
        knowledgePointId: step.knowledgePointId ?? step.id,
        deckId: step.deckId,
        documentId: step.documentId,
        cardType: "cloze",
        pageNumber: step.pageNumber ?? 1,
        sourceTitle: bundleMeta.lessonTitle,
        question: step.title || bundleMeta.lessonTitle,
        clozeAnswer: null,
        options: null,
        correctOptionIndex: null,
        explanation: step.keyTakeaway || "",
        speechQuestion: step.speechScript || step.bodyMarkdown || step.hook || "",
        speechAnswer: step.keyTakeaway || "",
        fsrsState: 0,
        dueAt: new Date().toISOString(),
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        learningSteps: 0,
        reps: 0,
        lapses: 0,
        lastReview: null,
        suspended: false,
        flaggedForReview: false,
        buriedUntil: null,
        createdAt: new Date().toISOString(),
        importance: 2,
        lessonId: step.lessonId,
        cognitiveTier: step.cognitiveTier,
      };
    };

    if (overlayStudyMode === "learn") {
      const [d, bundles, s] = await Promise.all([
        listDecks(),
        getNextOverlayCurriculumBundles(overlayDeckIds, 6),
        getTodayStats(),
      ]);
      dynamicMetaRef.current = new Map();
      const nextCurrMeta = new Map<
        string,
        { step: CurriculumStepRecord; bundleMeta: OverlayCurriculumBundleMeta }
      >();
      const smart = buildSmartOverlayQueue({
        dueCards: [],
        bundles,
        mode: "learn",
        includeLearnInMixed: true,
        reviewPerBundle: curriculumPrefs.reviewPerBundle,
        backlogThreshold: curriculumPrefs.backlogThreshold,
      });
      const mapped = smart.items
        .filter((it): it is Extract<typeof it, { kind: "curriculum_step" }> => it.kind === "curriculum_step")
        .map((it) => {
          const card = mapStepToOverlayCard(it.step, it.bundleMeta);
          nextCurrMeta.set(card.id, { step: it.step, bundleMeta: it.bundleMeta });
          return card;
        });
      curriculumMetaRef.current = nextCurrMeta;
      setBacklogPaused(false);
      const pinnedId = currentCardIdRef.current;
      const pinnedIdx = pinnedId ? mapped.findIndex((c) => c.id === pinnedId) : -1;
      const finalQueue =
        pinnedIdx > 0
          ? [mapped[pinnedIdx], ...mapped.slice(0, pinnedIdx), ...mapped.slice(pinnedIdx + 1)]
          : mapped;
      setDecks(d);
      setDueCards(finalQueue);
      setStats(s);
      return;
    }

    if (overlayStudyMode === "dynamic") {
      curriculumMetaRef.current = new Map();
      setBacklogPaused(false);
      const [d, s] = await Promise.all([listDecks(), getTodayStats()]);
      const reviewDeckIds = overlayDeckIds.filter(
        (id) => d.find((dk) => dk.id === id)?.deckKind !== "learn",
      );
      const onlyLearnSelected = overlayDeckIds.length > 0 && reviewDeckIds.length === 0;
      const [buffered, units] = onlyLearnSelected
        ? [[] as BufferedQuestionRecord[], [] as KnowledgeUnitRecord[]]
        : await Promise.all([
            listBufferedQuestions({ deckIds: reviewDeckIds, cardFilter }),
            listKnowledgeUnits(reviewDeckIds),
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
      if (!onlyLearnSelected) {
        maybeReplenishDynamic(buffered.length, reviewDeckIds);
      }
      return;
    }

    const [d, s, currBundles] = await Promise.all([
      listDecks(),
      getTodayStats(),
      overlayStudyMode === "mixed" && curriculumPrefs.includeLearnInMixed
        ? getNextOverlayCurriculumBundles(overlayDeckIds, 4)
        : Promise.resolve([]),
    ]);
    const reviewDeckIds = overlayDeckIds.filter(
      (id) => d.find((dk) => dk.id === id)?.deckKind !== "learn",
    );
    const onlyLearnSelected = overlayDeckIds.length > 0 && reviewDeckIds.length === 0;
    const [rawDue, buffered, units, nextScopeProg] = onlyLearnSelected
      ? [
          [] as CardRecord[],
          [] as BufferedQuestionRecord[],
          [] as KnowledgeUnitRecord[],
          null as OverlayScopeProgress | null,
        ]
      : await Promise.all([
          listCards({
            deckId: reviewDeckIds.length === 1 ? reviewDeckIds[0] : undefined,
            onlyDue: true,
            cardFilter,
          }),
          overlayStudyMode === "mixed"
            ? listBufferedQuestions({ deckIds: reviewDeckIds, cardFilter })
            : Promise.resolve([] as BufferedQuestionRecord[]),
          overlayStudyMode === "mixed"
            ? listKnowledgeUnits(reviewDeckIds)
            : Promise.resolve([] as KnowledgeUnitRecord[]),
          getOverlayScopeProgress(reviewDeckIds, cardFilter).catch(() => null),
        ]);
    const due =
      overlayDeckIds.length === 0
        ? rawDue
        : onlyLearnSelected
          ? []
          : rawDue.filter((c) => reviewDeckIds.includes(c.deckId));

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

    sortedStatic=await fitInterval(sortedStatic,overlay.policy?.seconds);
    let combinedQueue: CardRecord[];
    const nextCurrMeta = new Map<
      string,
      { step: CurriculumStepRecord; bundleMeta: OverlayCurriculumBundleMeta }
    >();
    if (overlayStudyMode === "mixed") {
      const { cards: dynamicCards, meta } = mapDynamicBuffer(buffered, units);
      dynamicMetaRef.current = meta;
      const dynSettings = loadDynamicQuizSettings();
      const mixedReviewQueue = interleaveMixedQueue({
        staticCards: sortedStatic,
        dynamicCards,
        staticPerDynamic: dynSettings.mixedStaticPerDynamic,
        staticCompletedSinceDynamic: staticSinceDynamicRef.current,
      });
      const smart = buildSmartOverlayQueue({
        dueCards: mixedReviewQueue,
        bundles: currBundles,
        mode: "mixed",
        includeLearnInMixed: curriculumPrefs.includeLearnInMixed,
        reviewPerBundle: curriculumPrefs.reviewPerBundle,
        backlogThreshold: curriculumPrefs.backlogThreshold,
      });
      setBacklogPaused(smart.backlogPaused);
      combinedQueue = smart.items.map((item) => {
        if (item.kind === "review_card") return item.card;
        const card = mapStepToOverlayCard(item.step, item.bundleMeta);
        nextCurrMeta.set(card.id, { step: item.step, bundleMeta: item.bundleMeta });
        return card;
      });
      if (!onlyLearnSelected) {
        maybeReplenishDynamic(buffered.length, reviewDeckIds);
      }
    } else {
      dynamicMetaRef.current = new Map();
      setBacklogPaused(false);
      combinedQueue = sortedStatic;
    }
    curriculumMetaRef.current = nextCurrMeta;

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
    setScopeProgress(nextScopeProg);
    setStats(s);
  }, [cardFilter, overlayDeckIds, orderMode, overlayStudyMode, curriculumPrefs, overlay.policy?.seconds, t]);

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
    let unlistenSessionGoal: (() => void) | undefined;
    let unlistenSmartHush: (() => void) | undefined;
    let unlistenSmartStatus: (() => void) | undefined;
    let unlistenCurrPrefs: (() => void) | undefined;
    let unlistenCardFilter: (() => void) | undefined;

    void subscribeOverlayState(setOverlay).then((fn) => {
      if (cancelled) fn();
      else unlistenOverlay = fn;
    });
    void subscribeDataChanged(() => {
      if (Date.now() < suppressDataChangedUntilRef.current) return;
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
      setBeat2SupportRevealed(false);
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
      setBeat2SupportRevealed(false);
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
      setBeat2SupportRevealed(false);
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
        setBeat2SupportRevealed(false);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenLangPrefs = fn;
    });
    void subscribeOverlaySessionGoalChanged((nextGoal) => {
      setSessionGoal(nextGoal);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSessionGoal = fn;
    });
    void subscribeOverlayCurriculumPrefsChanged((nextPrefs) => {
      setCurriculumPrefs(nextPrefs);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenCurrPrefs = fn;
    });
    void subscribeOverlayCardFilterChanged((nextFilter) => {
      currentCardIdRef.current = null;
      setCardFilter(nextFilter);
      setRevealed(false);
      setSupportRevealed(false);
      setOptionSupportRevealed(false);
      setBeat2SupportRevealed(false);
      setMcqOptionsRevealed(false);
      setSelectedOption(null);
      setMcqGradeOverride(null);
      setFocusedIndex(0);
      setPeekSource(false);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenCardFilter = fn;
    });
    let unlistenFocusPrefs: (() => void) | undefined;
    void subscribeOverlayFocusPrefsChanged((nextPrefs) => {
      if (!cancelled) setFocusPrefs(nextPrefs);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenFocusPrefs = fn;
    });
    void subscribeSmartTriggerHush((hushed) => {
      setSmartTriggerHushed(hushed);
      if (hushed) {
        stopAllSpeech();
        setVoicePhase(null);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSmartHush = fn;
    });
    void subscribeSmartTriggerStatus((st) => {
      setSmartTriggerStatus(st);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSmartStatus = fn;
    });
    let unlistenAudioDuck: (() => void) | undefined;
    void subscribeAudioDuck((payload) => {
      setTtsDuckVolume(payload.volume);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenAudioDuck = fn;
    });

    return () => {
      cancelled = true;
      clearDwellTimer();
      clearUndoWindow();
      if (sessionGoalToastTimerRef.current !== null) {
        window.clearTimeout(sessionGoalToastTimerRef.current);
        sessionGoalToastTimerRef.current = null;
      }
      unlistenOverlay?.();
      unlistenData?.();
      unlistenProfiles?.();
      unlistenDeck?.();
      unlistenOrder?.();
      unlistenStudyMode?.();
      unlistenTheme?.();
      unlistenPadType?.();
      unlistenLangPrefs?.();
      unlistenSessionGoal?.();
      unlistenSmartHush?.();
      unlistenCardFilter?.();
      unlistenFocusPrefs?.();
      unlistenSmartStatus?.();
      unlistenCurrPrefs?.();
      unlistenAudioDuck?.();
      if (lessonToastTimerRef.current !== null) {
        window.clearTimeout(lessonToastTimerRef.current);
        lessonToastTimerRef.current = null;
      }
      setTtsDuckVolume(1.0);
    };
  }, [refreshProfiles, clearDwellTimer]);

  const currentProfile = useMemo(() => {
    const dbMatch = profiles.find((p) => p.id === overlay.activeProfileId) ?? profiles[0];
    if (dbMatch) return dbMatch;
    const fallback =
      DEFAULT_GAME_PROFILES.find((p) => p.id === overlay.activeProfileId) ??
      DEFAULT_GAME_PROFILES[0];
    return {
      overlayLayout: null,
      allowCollapse: null,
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

  // Only apply profile default cardFilter on initial boot if user hasn't explicitly chosen a cardFilter
  const initialFilterAppliedRef = useRef(false);
  useEffect(() => {
    if (!initialFilterAppliedRef.current && overlay.activeProfileId) {
      initialFilterAppliedRef.current = true;
      if (hasSavedOverlayCardFilter()) return;
      const nextFilter = overlay.activeCardFilter ?? currentProfile.cardFilter;
      if (nextFilter === "all" || nextFilter === "mcq" || nextFilter === "cloze") {
        setCardFilter(nextFilter);
      }
    }
  }, [overlay.activeProfileId, overlay.activeCardFilter, currentProfile.cardFilter]);

  // Keep overlayVisibleRef synced, reset session goal counter after >10m hidden, and refresh queue
  useEffect(() => {
    overlayVisibleRef.current = overlay.visible && !overlay.panicHidden;
    if (!overlay.visible) {
      if (hiddenSinceRef.current === null) {
        hiddenSinceRef.current = Date.now();
      }
    } else {
      if (hiddenSinceRef.current !== null && Date.now() - hiddenSinceRef.current > 600_000) {
        setSessionReviewedCount(0);
        if (sessionGoalToastTimerRef.current !== null) {
          window.clearTimeout(sessionGoalToastTimerRef.current);
          sessionGoalToastTimerRef.current = null;
        }
        setSessionGoalToast(false);
      }
      hiddenSinceRef.current = null;
      if (!overlay.panicHidden && overlayStudyMode !== "static") {
        void refreshQueueRef.current();
      }
    }
  }, [overlay.visible, overlay.panicHidden, overlayStudyMode]);

  // Reset session micro-goal counter when foreground game .exe changes
  useEffect(() => {
    const nextExe = overlay.lastDetectedExe?.trim().toLowerCase() || null;
    if (nextExe !== prevExeRef.current) {
      if (prevExeRef.current !== null || nextExe !== null) {
        setSessionReviewedCount(0);
        if (sessionGoalToastTimerRef.current !== null) {
          window.clearTimeout(sessionGoalToastTimerRef.current);
          sessionGoalToastTimerRef.current = null;
        }
        setSessionGoalToast(false);
      }
      prevExeRef.current = nextExe;
    }
  }, [overlay.lastDetectedExe]);

  // Show a quiet 3s pill only on upward transition to reaching the session goal
  useEffect(() => {
    const prev = prevSessionReviewedRef.current;
    prevSessionReviewedRef.current = sessionReviewedCount;
    if (sessionGoal > 0 && sessionReviewedCount > prev && sessionReviewedCount === sessionGoal) {
      setSessionGoalToast(true);
      if (sessionGoalToastTimerRef.current !== null) {
        window.clearTimeout(sessionGoalToastTimerRef.current);
      }
      sessionGoalToastTimerRef.current = window.setTimeout(() => {
        sessionGoalToastTimerRef.current = null;
        setSessionGoalToast(false);
      }, 3000);
    }
  }, [sessionReviewedCount, sessionGoal]);

  // Instant Panic Mute whenever panicHidden flips true or overlay hides —
  // keep `voiceLoopActive` persisted so reopening the overlay immediately speaks card #1!
  useEffect(() => {
    if (overlay.panicHidden || !overlay.visible) {
      stopAllSpeech();
      setVoicePhase(null);
    }
  }, [overlay.panicHidden, overlay.visible]);

  // Auto-expand collapsed capsule when 250ms hover wakeup triggers
  useEffect(() => {
    if (overlay.hoverAwake && capsuleCollapsed) {
      setCapsuleCollapsed(false);
    }
  }, [overlay.hoverAwake, capsuleCollapsed]);

  const currentCard = dueCards[0] ?? null;
  const watch=useAttempt(currentCard?curriculumMetaRef.current.get(currentCard.id)?.step.id??currentCard.id:undefined,overlay.visible&&!overlay.panicHidden&&!capsuleCollapsed&&!activeVocabDeck,true);
  useEffect(() => {
    currentCardIdRef.current = currentCard?.id ?? null;
    setShowBeat1InReveal(false);
    setShowTeachExample(false);
    setBeat2SupportRevealed(false);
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

  useEffect(() => {
    if (!effectivelyUnlocked) {
      setMoreMenuOpen(false);
    }
  }, [effectivelyUnlocked]);

  const layout = resolveOverlayLayout(globalLayout, currentProfile.overlayLayout);
  const overlayTheme = layout.id;
  const allowCollapse = currentProfile.allowCollapse ?? currentProfile.archetype === "turn_based";
  useEffect(() => { setCapsuleCollapsed(false); }, [allowCollapse, overlay.activeProfileId]);

  const hudOpacity = Math.min(1, Math.max(0.25, overlay.opacity ?? currentProfile.opacity ?? 0.68));
  const hudBackgroundStyle = useMemo(
    () => ({ backgroundColor: `rgba(14, 15, 19, ${hudOpacity})` }),
    [hudOpacity],
  );

  const activeDeckName = useMemo(() => {
    if (currentCard) {
      const match = decks.find((d) => d.id === currentCard.deckId);
      if (match?.name) {
        return match.deckKind === "learn" ? `📖 ${match.name}` : match.name;
      }
    }
    if (overlayDeckIds.length === 1) {
      const match = decks.find((d) => d.id === overlayDeckIds[0]);
      if (match?.name) {
        return match.deckKind === "learn" ? `📖 ${match.name}` : match.name;
      }
    }
    return t("appName");
  }, [currentCard, decks, overlayDeckIds, t]);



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
    setTeachMicroPickedIdx(null);
    setShowBeat1InReveal(false);
    setShowTeachExample(false);
    setBeat2SupportRevealed(false);
    setEliminatedIndices(new Set());
    setReadingAnchorIdx(0);
    setForceFullCardId(null);
    setCardStartedAt(Date.now());
  }, [clearDwellTimer]);

  const completeCurriculumStepAndMaybeLesson = useCallback(
    async (currMeta: { step: CurriculumStepRecord; bundleMeta: OverlayCurriculumBundleMeta }) => {
      await completeCurriculumStep(currMeta.step.id);
      if (currMeta.bundleMeta.isLastStepInLesson) {
        const comp = await completeCurriculumLesson(currMeta.bundleMeta.lessonId, []);
        setLessonGraduatedToast(t("overlay.lessonGraduatedToast"));
        if (lessonToastTimerRef.current !== null) {
          window.clearTimeout(lessonToastTimerRef.current);
        }
        lessonToastTimerRef.current = window.setTimeout(() => {
          lessonToastTimerRef.current = null;
          setLessonGraduatedToast(null);
        }, 4200);

        if (comp.unlockedLessonId && comp.unlockedGenerationStatus === "outline_only") {
          void Promise.all([
            getCurriculumOverview(currMeta.step.deckId),
            getAiSettings(),
          ])
            .then(([ov, aiSettings]) => {
              let parsedMeta = {};
              try {
                parsedMeta = JSON.parse(ov.curriculumMetaJson || "{}");
              } catch {
                parsedMeta = {};
              }
              return prefetchNextCurriculumLesson({
                deckId: currMeta.step.deckId,
                currentLessonId: currMeta.bundleMeta.lessonId,
                overview: ov,
                settings: aiSettings,
                meta: parsedMeta,
                onGenerated: () => void refreshQueue(),
              });
            })
            .catch(() => {});
        }
      }
    },
    [t, refreshQueue],
  );

  const handleCompleteTeachStep = useCallback(
    async (currMeta: { step: CurriculumStepRecord; bundleMeta: OverlayCurriculumBundleMeta }) => {
      clearDwellTimer();
      await completeCurriculumStepAndMaybeLesson(currMeta);
      const nextCombo = comboRef.current + 1;
      comboRef.current = nextCombo;
      setCombo(nextCombo);

      currentCardIdRef.current = null;
      resetCardUi();
      void notifyCardReviewed().then(setOverlay);
      await refreshQueue();
    },
    [clearDwellTimer, completeCurriculumStepAndMaybeLesson, resetCardUi, refreshQueue],
  );

  const commitReview = useCallback(
    async (card: CardRecord, grade: Grade, flagForReview = false) => {
      clearDwellTimer();
      pendingReviewRef.current = null;
      const deck = decks.find((d) => d.id === card.deckId);
      const now = new Date();
      const trace=watch.current.sample(card.id,curriculumMetaRef.current.has(card.id)?"learn":"review",selectedOption==null?undefined:selectedOption===card.correctOptionIndex,"overlay");
      const elapsedMs=elapsed(trace);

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

        // Optimistically advance to next card in the SAME synchronous React batch to prevent old-card flicker
        let remainingAfterDynamic = 0;
        setDueCards((prev) => {
          const next = prev.filter((c) => c.id !== card.id);
          remainingAfterDynamic = next.length;
          currentCardIdRef.current = next[0]?.id ?? null;
          return next;
        });
        setStats((s) => ({
          ...s,
          reviewedToday: s.reviewedToday + 1,
          dueCount: Math.max(0, s.dueCount - 1),
        }));
        setSavedDynamicId(null);
        clearUndoWindow();
        staticSinceDynamicRef.current = 0;
        const nextCombo = isCorrect ? comboRef.current + 1 : 0;
        comboRef.current = nextCombo;
        setCombo(nextCombo);

        resetCardUi();

        suppressDataChangedUntilRef.current = Date.now() + 1000;
        await submitDynamicAttempt({
          trace,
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

        setSessionReviewedCount((c)=>c+1);
      void recordGameSessionReview(isCorrect);
        void triggerGamepadRumble(
          isCorrect ? (nextCombo > 0 && nextCombo % 5 === 0 ? "combo" : "correct") : "wrong",
        );
        void notifyCardReviewed().then(setOverlay);
        if (remainingAfterDynamic <= 2) {
          void refreshQueue();
        }
        return;
      }

      const preReviewSnapshot: CardRecord = { ...card };
      const burySiblings = !(deck?.crunchMode ?? false);
      const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
        crunchMode: deck?.crunchMode,
        examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
      });

      // Optimistically advance to next card + reset UI in ONE synchronous batch -> 0ms switch, zero old-card flash!
      let remainingAfterStatic = 0;
      setDueCards((prev) => {
        const next = prev.filter((c) => {
          if (c.id === card.id) return false;
          if (burySiblings && card.knowledgePointId && c.knowledgePointId === card.knowledgePointId) {
            return false;
          }
          return true;
        });
        remainingAfterStatic = next.length;
        currentCardIdRef.current = next[0]?.id ?? null;
        return next;
      });
      setStats((s) => ({
        ...s,
        reviewedToday: s.reviewedToday + 1,
        dueCount: Math.max(0, s.dueCount - 1),
      }));
      armUndoWindow(preReviewSnapshot);
      if (overlayStudyMode === "mixed") {
        staticSinceDynamicRef.current += 1;
      }
      const isCorrect = grade !== Rating.Again;
      setScopeProgress((prev) => {
        if (!prev) return prev;
        const nextDue = isCorrect ? Math.max(0, prev.dueCards - 1) : prev.dueCards;
        return {
          ...prev,
          dueCards: nextDue,
          completedCards: Math.max(0, prev.totalCards - nextDue),
          reviewAttemptsToday: prev.reviewAttemptsToday + 1,
        };
      });
      const nextCombo = isCorrect ? comboRef.current + 1 : 0;
      comboRef.current = nextCombo;
      setCombo(nextCombo);

      resetCardUi();

      suppressDataChangedUntilRef.current = Date.now() + 1000;
      await submitCardReview({
        trace,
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
        burySiblings,
        blitzHalfCleared: false,
      });

      const currMeta = curriculumMetaRef.current.get(card.id);
      if (currMeta && grade !== Rating.Again) {
        await completeCurriculumStepAndMaybeLesson(currMeta);
      }

      setSessionReviewedCount((c)=>c+1);
      void recordGameSessionReview(isCorrect);
      void triggerGamepadRumble(
        isCorrect ? (nextCombo > 0 && nextCombo % 5 === 0 ? "combo" : "correct") : "wrong",
      );
      void notifyCardReviewed().then(setOverlay);
      if (remainingAfterStatic <= 2 || Boolean(currMeta)) {
        void refreshQueue();
      }
    },
    [
      clearDwellTimer,
      clearUndoWindow,
      armUndoWindow,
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

  // Keep voiceSettings synced if user updates SettingsPage in the main window
  useEffect(() => {
    const syncVoiceSettings = () => {
      setVoiceSettings(loadVoiceSettings());
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === "playscholar_voice_settings_v1") {
        syncVoiceSettings();
      }
    };
    window.addEventListener("storage", onStorage);
    if (overlay.visible) {
      syncVoiceSettings();
    }
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, [overlay.visible]);

  // Hands-Free Voice Loop ("语音磨耳朵") & Shadowing Mode ("听力语感与影子跟读"):
  //   - Quiz mode: Question -> Think Pause -> Auto-Reveal -> Answer & Explanation
  //   - Shadowing mode: Normal repeats -> Slow repeats -> Metronome Cue & Pause -> Optional Translation
  //     (NEVER auto-advances or calls commitReview; loops current card if shadowingLoopSingleCard is true)
  useEffect(() => {
    if (
      !voiceLoopActive ||
      !currentCard ||
      overlay.panicHidden ||
      !overlay.visible ||
      smartTriggerHushed
    ) {
      setShadowPhaseLabel(null);
      return;
    }

    let cancelled = false;
    const settings = loadVoiceSettings();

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

    if (settings.voiceStyle === "shadowing") {
      const isDynamicCard = dynamicMetaRef.current.has(currentCard.id);
      const rawPrimarySource =
        !isDynamicCard && currentCard.speechQuestion && currentCard.speechQuestion.trim().length > 0
          ? currentCard.speechQuestion
          : currentCard.question;
      const unmaskedPrimary =
        currentCard.cardType === "cloze"
          ? rawPrimarySource.replace(/\{\{c\d+::(.*?)\}\}/g, "$1")
          : rawPrimarySource;
      const primaryClean = cleanSpeechText(unmaskedPrimary, settings.speechLangMode);

      const rawAnswer =
        currentCard.speechAnswer?.trim() ||
        currentCard.clozeAnswer?.trim() ||
        (currentCard.options && currentCard.correctOptionIndex !== null
          ? currentCard.options[currentCard.correctOptionIndex]
          : "") ||
        "";
      const rawTranslation = [rawAnswer, currentCard.explanation]
        .filter((s) => Boolean(s && s.trim()))
        .join("。");
      const transLangMode: SpeechLangMode = /[\u4e00-\u9fff]/.test(rawTranslation)
        ? "zh"
        : "both";
      const translationClean = cleanSpeechText(rawTranslation, transLangMode);

      const sequence = buildShadowingSequence({
        primaryText: primaryClean,
        translationText: translationClean,
        settings,
      });

      const prefetchShadowing = async () => {
        for (const step of sequence.slice(1)) {
          if (cancelled) return;
          if (!step.text) continue;
          await precacheSpeech(step.text, {
            ...settings,
            speechLangMode:
              step.phase === "translation" ? "both" : settings.speechLangMode,
            ratePercent: step.ratePercent ?? settings.ratePercent,
          });
        }
      };

      const runShadowing = async () => {
        do {
          for (let idx = 0; idx < sequence.length; idx += 1) {
            if (cancelled) return;
            const step = sequence[idx];
            if (step.phase === "normal") {
              const label = t("overlayExtra.shadowNormal", {
                current: step.repeatIndex ?? 1,
                total: step.totalRepeats ?? 1,
              });
              setShadowPhaseLabel(label);
              setVoicePhase({ icon: "headphones", text: label });
              if (step.text) {
                await speakText(
                  step.text,
                  {
                    ...settings,
                    ratePercent: step.ratePercent ?? settings.ratePercent,
                  },
                  idx === 0
                    ? {
                        onPlaybackStart: () => {
                          if (!cancelled) void prefetchShadowing();
                        },
                      }
                    : undefined,
                );
              }
            } else if (step.phase === "slow") {
              const label = t("overlayExtra.shadowSlow", {
                current: step.repeatIndex ?? 1,
                total: step.totalRepeats ?? 1,
              });
              setShadowPhaseLabel(label);
              setVoicePhase({ icon: "headphones", text: label });
              if (step.text) {
                await speakText(step.text, {
                  ...settings,
                  ratePercent: step.ratePercent ?? settings.shadowingSlowRatePercent,
                });
              }
            } else if (step.phase === "shadow_cue") {
              playMetronomeCue();
              const totalSec = step.pauseSec ?? settings.shadowingPauseSec;
              for (let sec = totalSec; sec > 0; sec -= 1) {
                if (cancelled) return;
                const label = t("overlayExtra.shadowCueCountdown", { sec });
                setShadowPhaseLabel(label);
                setVoicePhase({ icon: "mic", text: label });
                const ok = await sleepCancelable(1000);
                if (!ok || cancelled) return;
              }
            } else if (step.phase === "translation") {
              const label = t("overlayExtra.shadowTranslation");
              setShadowPhaseLabel(label);
              setVoicePhase({ icon: "volume", text: label });
              if (step.text) {
                await speakText(step.text, {
                  ...settings,
                  speechLangMode: "both",
                  ratePercent: step.ratePercent ?? settings.ratePercent,
                });
              }
            }
          }

          if (cancelled) return;
          if (settings.shadowingLoopSingleCard) {
            const label = t("overlayExtra.shadowLoopWaiting");
            setShadowPhaseLabel(label);
            setVoicePhase({ icon: "hourglass", text: label });
            const ok = await sleepCancelable(1000);
            if (!ok || cancelled) return;
          } else {
            const label = t("overlayExtra.shadowWaitingManual");
            setShadowPhaseLabel(label);
            setVoicePhase({ icon: "check", text: label });
          }
        } while (settings.shadowingLoopSingleCard && !cancelled);
      };

      void runShadowing();

      return () => {
        cancelled = true;
        stopAllSpeech();
      };
    }

    setShadowPhaseLabel(null);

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

    const run = async () => {
      const nextCard = dueCards[1];
      const nextScripts = nextCard
        ? [buildQuestionScript(nextCard), buildAnswerScript(nextCard)]
        : [];

      const activeCurrMeta = curriculumMetaRef.current.get(currentCard.id);
      const isTeachVoice = Boolean(
        activeCurrMeta &&
          (activeCurrMeta.step.stepType === "teach" ||
            activeCurrMeta.step.stepType === "rescue_teach"),
      );

      if (isTeachVoice && activeCurrMeta) {
        const beat1Script = [
          activeCurrMeta.step.hook,
          activeCurrMeta.step.analogy,
          activeCurrMeta.step.microPrompt,
        ]
          .filter(Boolean)
          .join("。");
        const beat2Script =
          activeCurrMeta.step.speechScript ||
          [
            activeCurrMeta.step.microBridge,
            activeCurrMeta.step.bodyMarkdown,
            activeCurrMeta.step.keyTakeaway,
          ]
            .filter(Boolean)
            .join("。");

        if (!revealed) {
          setVoicePhase({ icon: "headphones", text: t("overlay.teachBadge") });
          const primaryScript = beat1Script || beat2Script;
          if (primaryScript) {
            await speakText(primaryScript, settings, {
              onPlaybackStart: () => {
                if (cancelled) return;
                void prefetchSequentially([beat2Script, ...nextScripts]);
              },
            });
          }
          if (cancelled) return;
          if (settings.autoAdvance) {
            const ok = await sleepCancelable(1200);
            if (!ok || cancelled) return;
            revealedAtRef.current = Date.now();
            setRevealed(true);
          } else {
            setVoicePhase({ icon: "mic", text: t("overlay.teachRevealHint") });
          }
          return;
        }

        setVoicePhase({ icon: "volume", text: t("overlay.teachBadge") });
        if (beat2Script) {
          await speakText(beat2Script, settings, {
            onPlaybackStart: () => {
              if (cancelled) return;
              void prefetchSequentially(nextScripts);
            },
          });
        } else if (nextScripts.length > 0) {
          void prefetchSequentially(nextScripts);
        }
        if (cancelled) return;
        if (settings.autoAdvance) {
          setVoicePhase({ icon: "hourglass", text: t("overlayExtra.voiceNextSoon") });
          const ok = await sleepCancelable(1200);
          if (!ok || cancelled) return;
          void handleCompleteTeachStep(activeCurrMeta);
        } else {
          setVoicePhase({ icon: "check", text: t("overlay.teachNextCheckHint") });
        }
        return;
      }

      if (!revealed) {
        setVoicePhase({ icon: "headphones", text: t("overlayExtra.voiceReading") });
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
            setVoicePhase({
              icon: "mic",
              text: t("overlayExtra.voiceThinkCountdown", { sec }),
            });
            const ok = await sleepCancelable(1000);
            if (!ok || cancelled) return;
          }
          if (!cancelled) {
            revealedAtRef.current = Date.now();
            setRevealed(true);
          }
        } else {
          setVoicePhase({ icon: "mic", text: t("overlayExtra.voiceWaiting") });
        }
      } else {
        setVoicePhase({ icon: "volume", text: t("overlayExtra.voiceAnswer") });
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
          setVoicePhase({ icon: "hourglass", text: t("overlayExtra.voiceNextSoon") });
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
          setVoicePhase({ icon: "check", text: t("overlayExtra.voiceConfirmNext") });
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
    voiceSettings,
    currentCard?.id,
    voiceSettings.voiceStyle === "quiz" ? revealed : false,
    overlay.panicHidden,
    overlay.visible,
    smartTriggerHushed,
    t,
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
        comboRef.current = 0;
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

  const handleUndoReview = useCallback(async () => {
    const snap = lastReviewRef.current;
    if (!snap || undoInFlightRef.current) return;
    if (Date.now() - snap.at > UNDO_WINDOW_MS) {
      clearUndoWindow();
      return;
    }
    undoInFlightRef.current = true;
    try {
      const restored = await undoLastReview(snap.card.id);
      if(overlay.gamepadStudyMode && overlay.autoPauseIntervalSec>0)void import("@tauri-apps/api/core").then(({invoke})=>invoke("todo_command",{op:"undo_card",value:{}}));
      clearUndoWindow();
      pendingReviewRef.current = null;
      if (overlayStudyMode === "mixed") {
        staticSinceDynamicRef.current = Math.max(0, staticSinceDynamicRef.current - 1);
      }
      currentCardIdRef.current = restored.id;
      setDueCards((prev) => [restored, ...prev.filter((c) => c.id !== restored.id)]);
      setStats((prev) => ({
        ...prev,
        reviewedToday: Math.max(0, prev.reviewedToday - 1),
      }));
      setScopeProgress((prev) => {
        if (!prev) return prev;
        const nextDue = Math.min(prev.totalCards, prev.dueCards + 1);
        return {
          ...prev,
          dueCards: nextDue,
          completedCards: Math.max(0, prev.totalCards - nextDue),
          reviewAttemptsToday: Math.max(0, prev.reviewAttemptsToday - 1),
        };
      });
      setSessionReviewedCount((c) => Math.max(0, c - 1));
      resetCardUi();
      void refreshQueueRef.current();
    } catch {
      clearUndoWindow();
    } finally {
      undoInFlightRef.current = false;
    }
  }, [clearUndoWindow, overlayStudyMode, resetCardUi]);

  const actionRef = useRef({
    onChoice: (_idx: number) => {},
    onCycle: (_delta: number) => {},
    onFlipOrConfirm: () => {},
    onReplayVoice: () => {},
    onPeekSource: () => {},
    onFlagReview: () => {},
    onUndoReview: () => {},
    onToggleLock: () => {},
    onPanic: () => {},
  });

  const isWideBanner = overlayTheme === "wide_banner";
  const isNarrowSidebar = overlayTheme === "narrow_sidebar";
  const isSubtitleTicker = overlayTheme === "subtitle_ticker";
  const isFocusReading = overlayTheme === "focus_reading";

  const activeHotkeys = overlay.activeHotkeys ?? currentProfile.hotkeys;
  const confirmKeyLabel = formatHotkeyLabel(activeHotkeys.flip) || t("overlayExtra.confirmFallback");
  const cycleKeyLabel =
    activeHotkeys.prevOption === "MouseWheelUp" && activeHotkeys.nextOption === "MouseWheelDown"
      ? t("overlayExtra.wheelCycleLegend")
      : formatHotkeyLabel(activeHotkeys.nextOption) ||
        formatHotkeyLabel(activeHotkeys.prevOption) ||
        (overlay.mouseSideMode === "cycle_confirm_swapped"
          ? formatHotkeyLabel("MouseX1")
          : overlay.mouseSideMode === "cycle_confirm"
            ? formatHotkeyLabel("MouseX2")
            : "");

  const isBilingualMode = langPrefs.mode === "bilingual";
  const isForceHideSupport = isBilingualMode && langPrefs.supportVisibility === "force_hide";
  const isHideSupportFirst = isBilingualMode && langPrefs.supportVisibility === "hide_first";
  const keepSupportHiddenAfterReveal =
    isHideSupportFirst && langPrefs.dualRevealOrder === "answer_then_support";
  const shouldHideSupport =
    isForceHideSupport ||
    (isHideSupportFirst && !supportRevealed && (!revealed || keepSupportHiddenAfterReveal));
  const shouldHideOptionSupport =
    isForceHideSupport ||
    (isHideSupportFirst && !optionSupportRevealed && (!revealed || keepSupportHiddenAfterReveal));

  const supportAvail = useMemo(
    () =>
      isBilingualMode
        ? detectCardSupportAvailability(currentCard, langPrefs.targetLang, langPrefs.supportLang)
        : {
            stemHasSupport: false,
            optionsHaveSupport: false,
            explanationHasSupport: false,
            anyHasSupport: false,
          },
    [isBilingualMode, currentCard, langPrefs.targetLang, langPrefs.supportLang],
  );

  const currentCurrMeta = currentCard ? curriculumMetaRef.current.get(currentCard.id) : undefined;
  const focusBurstActive =
    manualFocusBurst ||
    (focusPrefs.focusBurstEnabled &&
      (overlay.emulatorPausedByUs || overlay.gamepadStudyMode));
  const isInSafeBreak =
    currentProfile.archetype === "turn_based" ||
    focusBurstActive ||
    Boolean(smartTriggerStatus?.autoShown) ||
    !overlay.clickThrough;
  const activeAudioOnlyMode =
    Boolean(currentCard) &&
    !currentCurrMeta &&
    !revealed &&
    focusPrefs.realtimeForm === "audio_only" &&
    forceFullCardId !== currentCard?.id &&
    !(focusPrefs.autoSwitchFullOnBreak && isInSafeBreak);

  const activeBlitzProbe = useMemo(() => {
    if (!currentCard || currentCurrMeta || revealed) return null;
    if (focusPrefs.realtimeForm !== "blitz") return null;
    if (forceFullCardId === currentCard.id) return null;
    if (focusPrefs.autoSwitchFullOnBreak && isInSafeBreak) return null;
    return parseCardBlitzJson(currentCard.blitzJson);
  }, [
    currentCard,
    currentCurrMeta,
    revealed,
    focusPrefs.realtimeForm,
    focusPrefs.autoSwitchFullOnBreak,
    forceFullCardId,
    isInSafeBreak,
  ]);

  const handleToggleEliminateOption = useCallback((dispIdx: number) => {
    setEliminatedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(dispIdx)) next.delete(dispIdx);
      else next.add(dispIdx);
      return next;
    });
  }, []);

  // Keyboard shortcuts: E to cross out focused option, Alt+F to toggle Focus Burst
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.altKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        setManualFocusBurst((v) => !v);
        return;
      }
      if (
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.key === "e" || e.key === "E") &&
        currentCard?.cardType === "mcq" &&
        !revealed &&
        !activeBlitzProbe
      ) {
        e.preventDefault();
        handleToggleEliminateOption(focusedIndex);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentCard, revealed, activeBlitzProbe, focusedIndex, handleToggleEliminateOption]);

  // Lightweight one-shot auto-read of core English question on card advance
  // (runs when autoReadQuestion is toggled OR when Audio-Only mode is active)
  const lastAutoReadCardIdRef = useRef<string | null>(null);
  const speakCorePromptNow = useCallback(() => {
    if (!currentCard) return;
    const textToSpeak = activeBlitzProbe
      ? activeBlitzProbe.prompt
      : extractCoreAudioPrompt(currentCard.question);
    if (!textToSpeak.trim()) return;
    void speakText(textToSpeak, voiceSettings).catch(() => {});
  }, [currentCard, activeBlitzProbe, voiceSettings]);

  useEffect(() => {
    const shouldAutoSpeak = focusPrefs.autoReadQuestion || activeAudioOnlyMode;
    if (!shouldAutoSpeak || voiceLoopActive || !overlay.visible || !currentCard) return;
    if (lastAutoReadCardIdRef.current === currentCard.id) return;
    lastAutoReadCardIdRef.current = currentCard.id;
    speakCorePromptNow();
  }, [
    focusPrefs.autoReadQuestion,
    activeAudioOnlyMode,
    voiceLoopActive,
    overlay.visible,
    currentCard,
    speakCorePromptNow,
  ]);

  // Blitz 2-choice answer handler: 0.5x half-step FSRS & half-progress credit
  const handleAnswerBlitz = useCallback(
    async (pickedIdx: 0 | 1) => {
      const card = currentCard;
      if (!card || !activeBlitzProbe) return;
      const now = new Date();
      const isCorrect = pickedIdx === activeBlitzProbe.correctIndex;
      const trace=watch.current.sample(card.id,"review",isCorrect,"overlay");
      const elapsedMs=elapsed(trace);
      const grade: Grade = isCorrect ? Rating.Good : Rating.Again;
      const deck = decks.find((d) => d.id === card.deckId);
      const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
        crunchMode: deck?.crunchMode,
        examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
        blitzHalfStep: isCorrect,
      });

      const preSnapshot: CardRecord = { ...card };
      let remaining = 0;
      setDueCards((prev) => {
        const next = prev.filter((c) => c.id !== card.id);
        remaining = next.length;
        currentCardIdRef.current = next[0]?.id ?? null;
        return next;
      });
      setStats((s) => ({
        ...s,
        reviewedToday: s.reviewedToday + 1,
        dueCount: Math.max(0, s.dueCount - 1),
      }));
      setScopeProgress((prev) => {
        if (!prev) return prev;
        const nextDue = isCorrect ? Math.max(0, prev.dueCards - 1) : prev.dueCards;
        const nextHalf = isCorrect
          ? (prev.halfClearedCards ?? 0) + (card.blitzHalfCleared ? 0 : 1)
          : Math.max(0, (prev.halfClearedCards ?? 0) - (card.blitzHalfCleared ? 1 : 0));
        return {
          ...prev,
          dueCards: nextDue,
          completedCards: Math.max(0, prev.totalCards - nextDue),
          halfClearedCards: nextHalf,
          reviewAttemptsToday: prev.reviewAttemptsToday + 1,
        };
      });
      armUndoWindow(preSnapshot);
      const nextCombo = isCorrect ? comboRef.current + 1 : 0;
      comboRef.current = nextCombo;
      setCombo(nextCombo);

      resetCardUi();

      suppressDataChangedUntilRef.current = Date.now() + 1000;
      await submitCardReview({
        trace,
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
        mode: "visual",
        profileId: currentProfile.id,
        flagForReview: !isCorrect,
        burySiblings: false,
        blitzHalfCleared: isCorrect,
      });

      setSessionReviewedCount((c)=>c+1);
      void recordGameSessionReview(isCorrect);
      void triggerGamepadRumble(isCorrect ? "correct" : "wrong");
      void notifyCardReviewed().then(setOverlay);
      if (remaining <= 2) {
        void refreshQueueRef.current();
      }
    },
    [
      currentCard,
      activeBlitzProbe,
      cardStartedAt,
      decks,
      armUndoWindow,
      resetCardUi,
      currentProfile.id,
    ],
  );

  const progressDisplay = useMemo(() => {
    const isEnLang = i18n.language.toLowerCase().startsWith("en");
    const isCurriculumActive = overlayStudyMode === "learn" || Boolean(currentCurrMeta);
    let curriculumProgress:
      | { currentLessonNum: number; completedLessons: number; totalLessons: number }
      | null = null;
    if (isCurriculumActive) {
      const activeLearnDeck = currentCurrMeta
        ? decks.find((d) => d.id === currentCurrMeta.step.deckId)
        : decks.find(
            (d) =>
              (d.deckKind === "learn" || d.learningMode === "curriculum") &&
              (overlayDeckIds.length === 0 || overlayDeckIds.includes(d.id)),
          );
      const totalLessons = activeLearnDeck?.lessonCount ?? 0;
      const completedLessons = activeLearnDeck?.completedLessonCount ?? 0;
      const currentLessonNum =
        totalLessons > 0 ? Math.min(totalLessons, completedLessons + 1) : 0;
      if (totalLessons > 0) {
        curriculumProgress = { currentLessonNum, completedLessons, totalLessons };
      }
    }
    return computeOverlayProgressDisplay({
      isEn: isEnLang,
      overlayStudyMode,
      sessionGoal,
      sessionReviewedCount,
      dueQueueLength: dueCards.length,
      scopeProgress,
      curriculumProgress,
    });
  }, [
    i18n.language,
    overlayStudyMode,
    currentCurrMeta,
    decks,
    overlayDeckIds,
    sessionGoal,
    sessionReviewedCount,
    dueCards.length,
    scopeProgress,
  ]);

  const progressPct = progressDisplay.progressPct;
  const isTeachStep = Boolean(
    currentCurrMeta &&
      (currentCurrMeta.step.stepType === "teach" ||
        currentCurrMeta.step.stepType === "rescue_teach"),
  );
  const teachStep = currentCurrMeta?.step;
  useReading(currentCard?.deckId,isTeachStep&&overlay.visible&&!overlay.panicHidden&&!capsuleCollapsed?teachStep?.id:null,true);
  const microRecorded=useRef("");
  useEffect(()=>{
    if(teachMicroPickedIdx==null||!teachStep?.microOptions?.length||!currentCard||!isTeachStep)return;
    if(microRecorded.current===watch.current.id)return;
    microRecorded.current=watch.current.id;
    const event=watch.current.sample("step:"+teachStep.id,"learn",teachStep.microAnswerIdx==null?undefined:teachStep.microAnswerIdx===teachMicroPickedIdx,"overlay");
    void practice({...event,deck:currentCard.deckId}).then(()=>setSessionReviewedCount(c=>c+1));
  },[teachMicroPickedIdx]);
  const teachSupportAvail = useMemo(() => {
    if (!isTeachStep || !teachStep) {
      return {
        beat1HasSupport: false,
        beat2HasSupport: false,
        hasTeachExample: false,
      };
    }
    const hasSupportIn = (items: (string | null | undefined)[]) =>
      isBilingualMode &&
      items.filter(Boolean).some((raw) => {
        const clean = stripStepPrefix(raw as string);
        return (
          stripSupportLanguageText(clean, langPrefs.targetLang, langPrefs.supportLang) !== clean
        );
      });
    return {
      beat1HasSupport: hasSupportIn([
        teachStep.title,
        teachStep.hook,
        teachStep.analogy,
        teachStep.microPrompt,
        ...(teachStep.microOptions ?? []),
      ]),
      beat2HasSupport: hasSupportIn([
        teachStep.microBridge,
        teachStep.bodyMarkdown,
        teachStep.workedExample,
        teachStep.keyTakeaway,
      ]),
      hasTeachExample: Boolean(teachStep.workedExample?.trim()),
    };
  }, [isTeachStep, teachStep, isBilingualMode, langPrefs.targetLang, langPrefs.supportLang]);
  const teachExampleCollapsedByDefault = !isWideBanner && !isFocusReading;

  const nextConfirmAction = useMemo(() => {
    if (!currentCard) return null;
    return resolveConfirmAction({
      cardType: currentCard.cardType,
      isTeachStep,
      revealed,
      hideSupportFirst: isHideSupportFirst,
      stemHasSupport: supportAvail.stemHasSupport,
      optionsHaveSupport: supportAvail.optionsHaveSupport,
      explanationHasSupport: supportAvail.explanationHasSupport,
      supportRevealed,
      optionSupportRevealed,
      hideMcqOptions,
      mcqOptionsRevealed,
      dualRevealOrder: langPrefs.dualRevealOrder,
      beat1HasSupport: teachSupportAvail.beat1HasSupport,
      beat2HasSupport: teachSupportAvail.beat2HasSupport,
      beat2SupportRevealed,
      hasTeachExample: teachSupportAvail.hasTeachExample,
      teachExampleCollapsedByDefault,
      teachExampleRevealed: showTeachExample,
    });
  }, [
    currentCard,
    isTeachStep,
    revealed,
    isHideSupportFirst,
    supportAvail.stemHasSupport,
    supportAvail.optionsHaveSupport,
    supportAvail.explanationHasSupport,
    supportRevealed,
    optionSupportRevealed,
    hideMcqOptions,
    mcqOptionsRevealed,
    langPrefs.dualRevealOrder,
    teachSupportAvail.beat1HasSupport,
    teachSupportAvail.beat2HasSupport,
    beat2SupportRevealed,
    teachSupportAvail.hasTeachExample,
    teachExampleCollapsedByDefault,
    showTeachExample,
  ]);

  const revealSupportNow = useCallback(() => {
    setSupportRevealed(true);
    // Only reveal option support simultaneously when options are already visible or answer is revealed;
    // when options are hidden pre-answer, keep option translations hidden until after reveal_options!
    if (revealed || !hideMcqOptions || mcqOptionsRevealed) {
      setOptionSupportRevealed(true);
    }
    revealedAtRef.current = Date.now();
  }, [revealed, hideMcqOptions, mcqOptionsRevealed]);

  const revealOptionSupportNow = useCallback(() => {
    setOptionSupportRevealed(true);
    revealedAtRef.current = Date.now();
  }, []);

  const revealOptionsNow = useCallback(() => {
    setMcqOptionsRevealed(true);
    revealedAtRef.current = Date.now();
  }, []);

  const runTeachConfirmAction = useCallback(
    (action: ConfirmStepAction): boolean => {
      switch (action) {
        case "reveal_support":
          revealSupportNow();
          return true;
        case "reveal_teach_insight":
          if (currentCurrMeta?.step.microOptions?.length) {
            const maxIdx = currentCurrMeta.step.microOptions.length - 1;
            setTeachMicroPickedIdx((prev) => prev ?? Math.min(focusedIndex, maxIdx));
          }
          setRevealed(true);
          revealedAtRef.current = Date.now();
          return true;
        case "reveal_teach_beat2_support":
          setBeat2SupportRevealed(true);
          revealedAtRef.current = Date.now();
          return true;
        case "reveal_teach_example":
          setShowTeachExample(true);
          revealedAtRef.current = Date.now();
          return true;
        case "complete_teach_step":
          if (currentCurrMeta) {
            void handleCompleteTeachStep(currentCurrMeta);
          }
          return true;
        default:
          return false;
      }
    },
    [currentCurrMeta, focusedIndex, handleCompleteTeachStep, revealSupportNow],
  );

  const hideSupportBtnLabel =
    langPrefs.supportLang === "other"
      ? t("overlayExtra.hideSupportTrans")
      : t("overlayExtra.hideSupportLang", {
          lang: t(`overlayExtra.langShort.${langPrefs.supportLang}`),
        });
  const revealSupportActionLabel =
    langPrefs.supportLang === "other"
      ? t("overlayExtra.revealSupportTrans")
      : t("overlayExtra.revealSupportLang", {
          lang: t(`overlayExtra.langShort.${langPrefs.supportLang}`),
        });
  const immersionBadgeLabel =
    langPrefs.targetLang === "other"
      ? t("overlayExtra.immersionTrans")
      : t("overlayExtra.immersionLang", {
          lang: t(`overlayExtra.langShort.${langPrefs.targetLang}`),
        });

  actionRef.current = {
    onChoice: (idx: number) => {
      if (!overlay.visible || overlay.panicHidden || !currentCard) return;
      if (allowCollapse && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (isTeachStep && currentCurrMeta) {
        if (!revealed) {
          if (nextConfirmAction === "reveal_support") {
            revealSupportNow();
            return;
          }
          if (
            currentCurrMeta.step.microOptions &&
            idx < currentCurrMeta.step.microOptions.length
          ) {
            setTeachMicroPickedIdx(idx);
            setRevealed(true);
            revealedAtRef.current = Date.now();
          }
        }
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
      if (allowCollapse && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (isTeachStep && currentCurrMeta) {
        if (!revealed) {
          const microCount = currentCurrMeta.step.microOptions?.length || 2;
          setFocusedIndex((prev) => (prev + delta + microCount) % microCount);
        } else {
          setShowBeat1InReveal((v) => !v);
        }
        return;
      }
      const isSaoOverlay = resolveOverlayUiStyle(themeSettings) === "sao";
      if (
        !isSaoOverlay &&
        currentCard.cardType === "mcq" &&
        !revealed &&
        hideMcqOptions &&
        !mcqOptionsRevealed
      ) {
        // Reveal options only; never reveal translation on wheel/cycle.
        revealOptionsNow();
        return;
      }
      if (currentCard.cardType === "mcq" && revealed && pendingGoodTimer) {
        // Keep left-to-right visual button order: 困难 (1) -> 良好 (2) -> 简单 (3)
        const cycleOrder: (Grade | null)[] = [Rating.Hard, null, Rating.Easy];
        setMcqGradeOverride((prev) => {
          const idx = cycleOrder.indexOf(prev);
          const nextIdx =
            ((idx === -1 ? 1 : idx) + delta + cycleOrder.length) % cycleOrder.length;
          const nextVal = cycleOrder[nextIdx];
          setFocusedIndex(nextVal === Rating.Hard ? 1 : nextVal === Rating.Easy ? 3 : 2);
          return nextVal;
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
      if (allowCollapse && capsuleCollapsed) {
        setCapsuleCollapsed(false);
        return;
      }
      if (!currentCard || !nextConfirmAction) return;
      if (Date.now() - revealedAtRef.current < REVEAL_ADVANCE_GUARD_MS) return;

      // In Holographic HUD mode, teach steps & options are rendered directly,
      // while "Hide Support First" strictly waits for an explicit Confirm press to reveal translation.
      if (resolveOverlayUiStyle(themeSettings) === "sao") {
        if (isTeachStep && currentCurrMeta) {
          void handleCompleteTeachStep(currentCurrMeta);
          return;
        }
        const canRevealSupport = shouldHideSupport && !supportRevealed && supportAvail.anyHasSupport;
        if (!revealed) {
          if (canRevealSupport && langPrefs.dualRevealOrder !== "answer_then_support") {
            revealSupportNow();
            return;
          }
          if (currentCard.cardType === "mcq") {
            handleChooseOption(focusedIndex);
          } else {
            setRevealed(true);
            revealedAtRef.current = Date.now();
            setFocusedIndex(2);
          }
        } else if (canRevealSupport && langPrefs.dualRevealOrder === "answer_then_support") {
          revealSupportNow();
          return;
        } else if (currentCard.cardType === "mcq") {
          handleAdvanceAfterMiss();
        } else {
          const grades: Grade[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];
          void commitReview(currentCard, grades[focusedIndex] ?? Rating.Good, false);
        }
        return;
      }

      if (isTeachStep && runTeachConfirmAction(nextConfirmAction)) {
        return;
      }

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
    onUndoReview: () => {
      if (!overlay.visible || overlay.panicHidden) return;
      if (isTeachStep && revealed) {
        setShowBeat1InReveal((v) => !v);
        return;
      }
      void handleUndoReview();
    },
    onToggleLock: () => {
      void toggleLock();
    },
    onPanic: () => {
      clearDwellTimer();
      stopAllSpeech();
      setVoicePhase(null);
      setShadowPhaseLabel(null);
      void triggerPanicMode().then(setOverlay);
    },
  };

  // Listen to Rust-managed global hotkey & raw mouse events (StrictMode-safe cleanup!)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void listen<string>("playscholar://hotkey-action", (event) => {
      if (cancelled || activeVocabDeckRef.current) return;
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
        case "undoReview":
          actionRef.current.onUndoReview();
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

  // Overlay keyboard shortcut (Ctrl+Z / Backspace) when overlay is unlocked & focused
  useEffect(() => {
    if (!overlay.visible || overlay.panicHidden || !effectivelyUnlocked || !lastReview) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest("input, textarea, select")) return;
      const isCtrlZ =
        (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z";
      const isBackspace = !e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Backspace";
      if (isCtrlZ || isBackspace) {
        e.preventDefault();
        void actionRef.current.onUndoReview();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay.visible, overlay.panicHidden, effectivelyUnlocked, lastReview]);

  const layoutTargetWidth = (allowCollapse && capsuleCollapsed && currentCard && !activeVocabDeck
    ? Math.min(layout.widthPx, 384)
    : layout.widthPx) + 16;


  // Auto-fit overlay logical width & height to show the full card without any scrollbar
  useEffect(() => {
    if (!isTauriRuntime() || !cardRef.current) return;
    const el = cardRef.current;

    const syncSize = () => {
      const measuredHeight = Math.max(el.getBoundingClientRect().height, el.scrollHeight);
      if (measuredHeight <= 0) return;
      const maxWindowHeight = Math.max(
        480,
        Math.floor((window.screen?.availHeight || 1080) - 24),
      );
      const logicalHeight = Math.min(
        Math.max(72, Math.ceil(measuredHeight + 16)),
        maxWindowHeight,
      );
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
    overlay.activeProfileId,
    overlay.visible,
    activeVocabDeck?.id,
    themeSettings,
    currentProfile,
    overlayTheme,
    capsuleCollapsed,
    moreMenuOpen,
    showHotkeySheet,
    revealed,
    supportRevealed,
    beat2SupportRevealed,
    showBeat1InReveal,
    showTeachExample,
    mcqOptionsRevealed,
    shouldHideSupport,
    peekSource,
    peekImgUrl,
    currentCard?.id,
    lastReview,
    sessionGoalToast,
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
  const undoLabel = formatHotkeyLabel(activeHotkeys.undo ?? "Ctrl+Alt+Z");
  const lockLabel = formatHotkeyLabel(activeHotkeys.toggleLock);
  const panicLabel = formatHotkeyLabel(activeHotkeys.panic);
  const cycleLegend =
    activeHotkeys.prevOption === "MouseWheelUp" && activeHotkeys.nextOption === "MouseWheelDown"
      ? t("overlayExtra.wheelCycleLegend")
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

  // Dedicated Vocab HUD Mode (supports both Editorial and SAO themes)
  if (activeVocabDeck) {
    return (
      <VocabOverlayHud
        deck={activeVocabDeck}
        overlay={overlay}
        isSao={resolveOverlayUiStyle(themeSettings) === "sao"}
        saoVariant={themeSettings.saoVariant}
        overlayTheme={overlayTheme}
        cardRef={cardRef}
        effectivelyUnlocked={effectivelyUnlocked}
        hotkeyHints={{
          flip: flipLabel,
          lock: lockLabel,
          panic: panicLabel,
          undo: undoLabel,
          replay: replayLabel,
          choices: choiceLabels,
        }}
      />
    );
  }

  // Holographic HUD Mode (independent UI component, auto-synced with themeSettings)
  if (resolveOverlayUiStyle(themeSettings) === "sao") {
    const displayedQuestion =
      currentCard && shouldHideSupport && !supportRevealed
        ? stripSupportLanguageText(
            currentCard.question,
            langPrefs.targetLang,
            langPrefs.supportLang,
          )
        : currentCard?.question;
    const displayedOptions =
      currentCard?.options && shouldHideSupport && !supportRevealed
        ? currentCard.options.map((opt) =>
            stripSupportLanguageText(opt, langPrefs.targetLang, langPrefs.supportLang),
          )
        : currentCard?.options ?? undefined;

    return (
      <SaoOverlayHud
        cardRef={cardRef}
        saoVariant={themeSettings.saoVariant}
        overlayTheme={overlayTheme}
        overlay={overlay}
        activeDeckName={activeDeckName}
        progressPct={progressDisplay.progressPct}
        progressBadgeText={progressDisplay.badgeText}
        progressTooltip={progressDisplay.tooltipText}
        progressCapsuleSubtext={progressDisplay.capsuleSubtext}
        currentCard={currentCard}
        displayedQuestion={displayedQuestion}
        displayedOptions={displayedOptions}
        optionOrder={optionOrder}
        selectedOption={selectedOption}
        focusedIndex={focusedIndex}
        revealed={revealed}
        voiceLoopActive={voiceLoopActive}
        voicePhaseText={
          voiceLoopActive && voiceSettings.voiceStyle === "shadowing" && shadowPhaseLabel
            ? shadowPhaseLabel
            : voiceLoopActive && voicePhase
              ? voicePhase.text
              : null
        }
        effectivelyUnlocked={effectivelyUnlocked}
        roundCount={sessionReviewedCount}
        allowCollapse={allowCollapse}
        capsuleCollapsed={capsuleCollapsed}
        onExpandCapsule={() => setCapsuleCollapsed(false)}
        onCollapseCapsule={() => setCapsuleCollapsed(true)}
        shouldHideSupport={shouldHideSupport}
        supportRevealed={supportRevealed}
        onToggleSupport={() => setSupportRevealed((v) => !v)}
        peekSource={peekSource}
        peekImgUrl={peekImgUrl}
        onTogglePeekSource={() => setPeekSource((v) => !v)}
        canUndo={Boolean(lastReview)}
        onUndoReview={() => void handleUndoReview()}
        showHotkeySheet={showHotkeySheet}
        onToggleHotkeySheet={() => setShowHotkeySheet((v) => !v)}
        hotkeyHints={{
          flip: flipLabel,
          lock: lockLabel,
          panic: panicLabel,
          undo: undoLabel,
          peek: peekLabel,
        }}
        isTeachStep={isTeachStep}
        teachStep={currentCurrMeta?.step ?? null}
        onCompleteTeachStep={() => {
          if (currentCurrMeta) {
            void handleCompleteTeachStep(currentCurrMeta);
          }
        }}
        focusBurstActive={focusBurstActive}
        onToggleFocusBurst={() => setManualFocusBurst((v) => !v)}
        highContrastBacking={focusPrefs.focusContrast}
        fontScale={focusPrefs.fontScale}
        glanceHighlight={focusPrefs.glanceHighlight}
        readingAnchorIdx={readingAnchorIdx}
        onSelectReadingAnchor={setReadingAnchorIdx}
        eliminatedIndices={eliminatedIndices}
        onToggleEliminateOption={handleToggleEliminateOption}
        activeBlitzProbe={activeBlitzProbe}
        onAnswerBlitz={(picked) => void handleAnswerBlitz(picked)}
        activeAudioOnlyMode={activeAudioOnlyMode}
        onReplayAudioPrompt={speakCorePromptNow}
        onSwitchToFullCard={() => currentCard && setForceFullCardId(currentCard.id)}
        onStartDrag={handleStartDrag}
        onGuardClickCapture={handleGuardClickCapture}
        onToggleLock={() => void toggleLock()}
        onToggleVoice={() => {
          const next = !voiceLoopActive;
          setVoiceLoopActive(next);
          saveVoiceLoopActive(next);
          if (!next) stopAllSpeech();
        }}
        onPanicHide={() => void triggerPanicMode().then(setOverlay)}
        onReveal={() => {
          revealedAtRef.current = Date.now();
          setRevealed(true);
        }}
        onSelectOption={(dispIdx) => handleChooseOption(dispIdx)}
        onGrade={(grade) => {
          if (currentCard) {
            void commitReview(currentCard, grade, grade === Rating.Again);
          }
        }}
        onToggleFlag={() => {
          if (currentCard) {
            void toggleCardFlag(currentCard.id, !currentCard.flaggedForReview).then(refreshQueue);
          }
        }}
      />
    );
  }

  // Collapsing is independent of the selected layout.
  if (allowCollapse && capsuleCollapsed && currentCard) {
    return (
      <div className="box-border flex h-screen w-full items-start justify-center p-1">
        <div
          ref={cardRef}
          data-hud-style={overlayTheme}
          onClickCapture={handleGuardClickCapture}
          onMouseDown={handleStartDrag}
          style={hudBackgroundStyle}
          className={`ps-hud-surface ${isWideBanner ? "ps-hud-surface--flat" : ""} flex w-full max-w-sm cursor-grab items-center justify-between gap-2 rounded-full px-3.5 py-2 active:cursor-grabbing`}
        >
          <span className="ps-hud-text truncate text-[13px] text-[#F3F5F8]">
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
          <div className="flex shrink-0 items-center gap-1.5">
            {effectivelyUnlocked && (
              <span className="inline-flex shrink-0 items-center rounded bg-[#E5A93C] px-2 py-0.5 text-[11px] font-medium text-[#111318]">
                {t("overlay.unlockedPill")}
              </span>
            )}
            <button
              onClick={() => setCapsuleCollapsed(false)}
              className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 px-2 py-0.5 text-[11px] text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/25"
            >
              <ChevronDown className="h-3 w-3" />
              <Keycap label={flipLabel} highlight />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="box-border flex min-h-screen w-full items-start justify-center overflow-hidden p-1">
      <div
        ref={cardRef}
        data-reading={isTeachStep?"":undefined}
        onClickCapture={handleGuardClickCapture}
        onWheel={handleWheelCycle}
        style={hudBackgroundStyle}
        className={`ps-hud-surface ${isWideBanner ? "ps-hud-surface--flat" : ""} relative flex w-full flex-col transition-[opacity,transform] duration-150 ${
          isWideBanner
            ? "max-w-[760px] rounded-xl px-4 py-2.5"
            : isSubtitleTicker
              ? "max-w-[680px] rounded-xl px-3.5 py-2"
              : isFocusReading
                ? "max-w-[540px] rounded-2xl p-4"
                : isNarrowSidebar
                  ? "max-w-[295px] rounded-xl p-2.5"
                  : "max-w-[400px] rounded-2xl p-3.5"
        }`}
      >
        {/* Minimal 2px HUD XP Progress Bar */}
        <div className="absolute inset-x-0 top-0 h-0.5 bg-white/10">
          <div
            className="h-full bg-[var(--ps-hud-accent)] transition-[width] duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <StudyStrip count={sessionReviewedCount} />
        {/* Single-Row Adaptive Header */}
        <div
          className={`${isSubtitleTicker ? "mb-1.5" : "mb-2"} flex shrink-0 items-center justify-between gap-2 text-[11px] text-zinc-300`}
        >
          <div
            onMouseDown={handleStartDrag}
            className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
            <span className="ps-hud-text min-w-0 truncate text-[12px] font-medium text-[#F3F5F8]">
              {activeDeckName}
            </span>
            <span
              className="shrink-0 text-[11px] tabular-nums text-zinc-300"
              title={progressDisplay.tooltipText}
            >
              {progressDisplay.badgeText}
            </span>
            {overlay.visible && <><GoalWidget /><PomodoroPill hud/><RewardsDrawer hud/></>}
            {voiceLoopActive && voiceSettings.voiceStyle === "shadowing" && shadowPhaseLabel ? (
              <span className="inline-flex min-w-0 max-w-[220px] items-center gap-1 truncate rounded bg-sky-500/20 px-1.5 py-0.5 text-[11px] tabular-nums text-sky-200">
                {voicePhase?.icon === "mic" ? (
                  <Mic size={13} strokeWidth={1.75} className="shrink-0" />
                ) : voicePhase?.icon === "volume" ? (
                  <Volume2 size={13} strokeWidth={1.75} className="shrink-0" />
                ) : voicePhase?.icon === "hourglass" ? (
                  <Hourglass size={13} strokeWidth={1.75} className="shrink-0" />
                ) : voicePhase?.icon === "check" ? (
                  <Check size={13} strokeWidth={1.75} className="shrink-0" />
                ) : (
                  <Headphones size={13} strokeWidth={1.75} className="shrink-0" />
                )}
                <span className="truncate">{shadowPhaseLabel}</span>
                <span className="shrink-0 border-l border-sky-300/25 pl-1 text-[10px] text-sky-200/80">
                  {t("overlayExtra.shadowManualCue")}
                </span>
              </span>
            ) : (
              voiceLoopActive &&
              voicePhase && (
                <span className="inline-flex min-w-0 max-w-[120px] items-center gap-1 truncate rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] tabular-nums text-emerald-200">
                  {voicePhase.icon === "headphones" && (
                    <Headphones size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  {voicePhase.icon === "mic" && (
                    <Mic size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  {voicePhase.icon === "volume" && (
                    <Volume2 size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  {voicePhase.icon === "hourglass" && (
                    <Hourglass size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  {voicePhase.icon === "check" && (
                    <Check size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  <span className="truncate">{voicePhase.text}</span>
                </span>
              )
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {overlay.gamepadStudyMode ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#d99b3c]/40 bg-[#d99b3c]/15 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[#f3d19c]">
                <Gamepad2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                <span>
                  {overlay.autoPauseRemainingCards > 0
                    ? t("overlayExtra.timedQuizRemaining", {
                        count: overlay.autoPauseRemainingCards,
                      })
                    : t("overlayExtra.studyModeBadge")}
                </span>
                {overlay.autoPauseRemainingCards > 0 && (
                  <button
                    type="button"
                    title={t("overlayExtra.exitTimedQuiz", {
                      defaultValue: "提前结束本轮定时答题并恢复",
                    })}
                    className="ml-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm opacity-70 transition hover:bg-white/15 hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      void import("@tauri-apps/api/core").then(({ invoke }) =>
                        invoke("todo_command", { op: "exit", value: {} }),
                      );
                    }}
                  >
                    ×
                  </button>
                )}
              </span>
            ) : (
              overlay.activeSafetyTier === "offline_emulator" &&
              overlay.autoPauseCountdownSec !== null && (
                <span className="inline-flex items-center gap-1 rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-sky-200">
                  <Timer size={14} strokeWidth={1.75} className="shrink-0" />
                  <span>
                    {Math.floor(overlay.autoPauseCountdownSec / 60)}:
                    {String(overlay.autoPauseCountdownSec % 60).padStart(2, "0")}
                  </span>
                </span>
              )
            )}
            {effectivelyUnlocked && (
              <span className="inline-flex shrink-0 items-center rounded bg-[#E5A93C] px-2 py-0.5 text-[11px] font-medium text-[#111318]">
                {t("overlay.unlockedPill")}
              </span>
            )}
            {allowCollapse && (
              <button
                onClick={() => setCapsuleCollapsed(true)}
                className="rounded p-1 hover:bg-white/10"
                title={t("overlay.capsuleCollapse")}
              >
                <ChevronUp className="h-3.5 w-3.5 text-zinc-300" />
              </button>
            )}
            <button
              onClick={() => void toggleLock()}
              className="rounded p-1 hover:bg-white/10"
              title={`${overlay.clickThrough ? t("overlay.locked") : t("overlay.unlocked")} (${lockLabel})`}
            >
              {overlay.clickThrough ? (
                <Lock className="h-3.5 w-3.5 text-[var(--ps-warning)]" />
              ) : (
                <Unlock className="h-3.5 w-3.5 text-[#E5A93C]" />
              )}
            </button>
            {effectivelyUnlocked && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (showHotkeySheet) {
                      dismissHotkeySheet();
                    } else {
                      setShowHotkeySheet(true);
                    }
                  }}
                  aria-expanded={showHotkeySheet}
                  aria-label={t("overlayExtra.toggleHotkeysTitle")}
                  title={t("overlayExtra.toggleHotkeysTitle")}
                  className={`rounded p-1 transition ${
                    showHotkeySheet
                      ? "bg-white/15 text-[#F3F5F8]"
                      : "text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-expanded={moreMenuOpen}
                  aria-label={t("overlay.more")}
                  title={t("overlay.more")}
                  className={`rounded p-1 transition ${
                    moreMenuOpen
                      ? "bg-white/15 text-[#F3F5F8]"
                      : "text-zinc-300 hover:bg-white/10"
                  }`}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {lessonGraduatedToast && (
          <div className="mb-1.5 flex shrink-0 items-center">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
              <Check className="h-3 w-3 shrink-0" strokeWidth={2} />
              <span>{lessonGraduatedToast}</span>
            </span>
          </div>
        )}

        {backlogPaused && (
          <div className="mb-1.5 flex shrink-0 items-center">
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
              <span>{t("overlay.backlogCircuitBreakerBadge")}</span>
            </span>
          </div>
        )}

        {sessionGoalToast && sessionGoal > 0 && (
          <div className="mb-1.5 flex shrink-0 items-center">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#D98A2B]/35 bg-[#D98A2B]/15 px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#f3d19c]">
              <Check className="h-3 w-3 shrink-0" strokeWidth={2} />
              <span>
                {t("overlay.sessionGoalReached", { done: sessionGoal, goal: sessionGoal })}
              </span>
            </span>
          </div>
        )}

        {/* Compact Popover Menu for Secondary Toggle Pills (Unlocked Only) */}
        {effectivelyUnlocked && moreMenuOpen && (
          <div className="mb-2 shrink-0 space-y-2 rounded-lg border border-white/15 bg-black/45 p-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1">
              <div className="flex rounded-md border border-white/10 bg-black/30 p-0.5 text-[11px]">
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
                      void saveOverlayCardFilter(filter);
                    }}
                    className={`whitespace-nowrap rounded px-1.5 py-0.5 transition ${
                      cardFilter === filter
                        ? "bg-[var(--ps-hud-accent)]/30 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  const cycle: OverlayStudyMode[] = ["static", "mixed", "dynamic", "learn"];
                  const next = cycle[(cycle.indexOf(overlayStudyMode) + 1) % cycle.length];
                  currentCardIdRef.current = null;
                  staticSinceDynamicRef.current = 0;
                  setDynamicError(null);
                  resetCardUi();
                  setOverlayStudyMode(next);
                  void saveOverlayStudyMode(next);
                }}
                title={t("overlay.studyModeTitle")}
                className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium transition ${
                  overlayStudyMode === "learn"
                    ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                    : overlayStudyMode === "dynamic"
                      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                      : overlayStudyMode === "mixed"
                        ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                        : "border-white/10 bg-black/30 text-zinc-300 hover:text-white"
                }`}
              >
                {overlayStudyMode === "learn"
                  ? t("overlayConfig.studyModeLearn")
                  : overlayStudyMode === "dynamic"
                    ? t("overlay.studyModeDynamic")
                    : overlayStudyMode === "mixed"
                      ? t("overlay.studyModeMixed")
                      : t("overlay.studyModeStatic")}
              </button>

              {overlayStudyMode !== "dynamic" && overlayStudyMode !== "learn" && (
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
                  title={t("overlay.orderTitle")}
                  className="whitespace-nowrap rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[11px] text-zinc-300 transition hover:border-[var(--ps-hud-accent)]/50 hover:text-white"
                >
                  {orderMode === "sequential"
                    ? t("overlay.orderSeq")
                    : orderMode === "random"
                      ? t("overlay.orderShuf")
                      : t("overlay.orderSmart")}
                </button>
              )}

              {isBilingualMode && isForceHideSupport && (
                <span
                  className="whitespace-nowrap rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-200"
                  title={t("overlayExtra.immersionTooltip")}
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
                      setBeat2SupportRevealed(false);
                    }
                    const nextPrefs: StudyLanguagePrefs = {
                      ...langPrefs,
                      supportVisibility: nextVis,
                    };
                    setLangPrefs(nextPrefs);
                    void saveStudyLanguagePrefs(nextPrefs).then(setLangPrefs);
                  }}
                  className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] transition ${
                    isHideSupportFirst
                      ? "border-[var(--ps-hud-accent)]/50 bg-[var(--ps-hud-accent)]/20 text-[#F3F5F8]"
                      : "border-white/10 bg-black/30 text-zinc-300 hover:text-white"
                  }`}
                  title={t("overlayExtra.hideSupportTooltip", {
                    label: hideSupportBtnLabel,
                    target: t(`overlayExtra.langShort.${langPrefs.targetLang}`),
                    support: t(`overlayExtra.langShort.${langPrefs.supportLang}`),
                  })}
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
                className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] transition ${
                  hideMcqOptions
                    ? "border-[var(--ps-hud-accent)]/50 bg-[var(--ps-hud-accent)]/20 text-[#F3F5F8]"
                    : "border-white/10 bg-black/30 text-zinc-300 hover:text-white"
                }`}
                title={t("overlay.hideOptionsTitle")}
              >
                {t("overlay.hideOptionsLabel")}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5">
              <div className="flex items-center gap-1.5 tabular-nums">
                <span className="shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-emerald-300">
                  {t("overlay.combo", { count: combo })}
                </span>
                <span className="shrink-0 text-[11px] text-zinc-300" title={progressDisplay.tooltipText}>
                  {progressDisplay.capsuleSubtext}
                </span>
                {smartTriggerStatus?.enabled && (
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${
                      smartTriggerHushed || smartTriggerStatus.hushedByApm
                        ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                        : "border-white/10 bg-white/5 text-zinc-300"
                    }`}
                  >
                    {smartTriggerHushed || smartTriggerStatus.hushedByApm
                      ? t("overlayExtra.smartTriggerHushed")
                      : t("overlayExtra.smartTriggerActive", { apm: smartTriggerStatus.apm })}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  className="flex rounded-md border border-white/10 bg-black/30 p-0.5 text-[11px]"
                  title={t("overlayExtra.voiceStyleToggleTitle")}
                >
                  {(
                    [
                      ["quiz", t("overlayExtra.voiceStyleQuiz")],
                      ["shadowing", t("overlayExtra.voiceStyleShadowing")],
                    ] as [VoiceStudyStyle, string][]
                  ).map(([style, label]) => (
                    <button
                      key={style}
                      onClick={() => {
                        const nextSettings: VoiceSettings = {
                          ...voiceSettings,
                          voiceStyle: style,
                        };
                        setVoiceSettings(nextSettings);
                        saveVoiceSettings(nextSettings);
                        stopAllSpeech();
                        setVoicePhase(null);
                        setShadowPhaseLabel(null);
                      }}
                      className={`whitespace-nowrap rounded px-1.5 py-0.5 transition focus-visible:outline-none ${
                        voiceSettings.voiceStyle === style
                          ? style === "shadowing"
                            ? "bg-sky-500/30 text-sky-100"
                            : "bg-emerald-500/30 text-emerald-100"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {currentCard && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => actionRef.current.onReplayVoice()}
                      className="rounded p-1 text-zinc-300 transition hover:bg-white/10"
                      title={`${t("overlay.replayVoice")}${replayLabel ? ` (${replayLabel})` : ""}`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        if (voiceLoopActive) {
                          stopAllSpeech();
                          setVoiceLoopActive(false);
                          saveVoiceLoopActive(false);
                          setVoicePhase(null);
                          setShadowPhaseLabel(null);
                        } else {
                          setVoiceLoopActive(true);
                          saveVoiceLoopActive(true);
                        }
                      }}
                      className={`rounded p-1 transition ${
                        voiceLoopActive
                          ? voiceSettings.voiceStyle === "shadowing"
                            ? "bg-sky-500/25 text-sky-300"
                            : "bg-emerald-500/25 text-emerald-300"
                          : "text-zinc-300 hover:bg-white/10"
                      }`}
                      title={t("overlay.voiceLoop")}
                    >
                      <Headphones size={14} strokeWidth={1.75} />
                    </button>
                    <button
                      onClick={() => setPeekSource((v) => !v)}
                      className="rounded p-1 hover:bg-white/10"
                      title={`${t("overlay.peekPage", { page: currentCard.pageNumber })} (${peekLabel})`}
                    >
                      <BookOpen className="h-3.5 w-3.5 text-zinc-300" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Opacity Slider when Unlocked (all profiles) */}
            {!overlay.clickThrough && (
              <div className="flex items-center gap-2 border-t border-white/10 pt-1.5 text-[11px] tabular-nums text-zinc-300">
                <span>{t("overlay.opacity")}</span>
                <input
                  type="range"
                  min={0.25}
                  max={1}
                  step={0.05}
                  value={overlay.opacity}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setOverlay((prev) => ({ ...prev, opacity: val }));
                    void setOverlayProfile(overlay.activeProfileId, val);
                  }}
                  className="h-1 flex-1 accent-[#D98A2B]"
                />
                <span>{Math.round(overlay.opacity * 100)}%</span>
              </div>
            )}
          </div>
        )}

        {/* Body: Empty State vs Active Card (Expands freely with window up to full screen height) */}
        <div className="min-w-0">
        {!currentCard ? (
          overlayStudyMode === "dynamic" ? (
            <div className="space-y-2 py-4 text-center">
              <div className="ps-hud-text text-[13px] font-medium text-[var(--ps-hud-accent)]">
                {dynamicLoading
                  ? t("overlayExtra.dynamicGenerating")
                  : dynamicError
                    ? t("overlayExtra.dynamicUnavailable")
                    : t("overlayExtra.dynamicReplenishing")}
              </div>
              {dynamicError && (
                <div className="mx-auto max-w-xs text-[11px] text-rose-300/90">
                  {dynamicError}
                </div>
              )}
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  onClick={() => {
                    const reviewDeckIds = overlayDeckIds.filter(
                      (id) => decks.find((dk) => dk.id === id)?.deckKind !== "learn",
                    );
                    if (overlayDeckIds.length > 0 && reviewDeckIds.length === 0) return;
                    setDynamicError(null);
                    setDynamicLoading(true);
                    void ensureDynamicBuffer({
                      deckIds: reviewDeckIds,
                      cardFilter,
                      force: true,
                    }).then((res) => {
                      setDynamicLoading(false);
                      if (res.error) setDynamicError(res.error);
                      void refreshQueue();
                    });
                  }}
                  className="rounded border border-[var(--ps-hud-accent)]/40 bg-[var(--ps-hud-accent)]/20 px-2.5 py-1 text-[11px] text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/30"
                >
                  {t("overlayExtra.dynamicRetry")}
                </button>
                <button
                  onClick={() => {
                    setOverlayStudyMode("static");
                    void saveOverlayStudyMode("static");
                  }}
                  className="rounded border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/15"
                >
                  {t("overlayExtra.dynamicSwitchStatic")}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-5 text-center">
              <div className="ps-hud-text text-[13px] font-medium text-emerald-300">
                {t("overlay.allCaughtUp")}
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">{t("overlay.allCaughtUpHint")}</div>
            </div>
          )
        ) : isTeachStep && currentCurrMeta ? (() => {
          const step = currentCurrMeta.step;
          const hideBeat1Support =
            isForceHideSupport || (isHideSupportFirst && !supportRevealed);
          const formatTeachText = (text: string) => {
            const clean = stripStepPrefix(text);
            return hideBeat1Support
              ? stripSupportLanguageText(clean, langPrefs.targetLang, langPrefs.supportLang)
              : clean;
          };
          const shouldHideBeat2Support =
            isForceHideSupport || (isHideSupportFirst && !beat2SupportRevealed);
          const formatBeat2Text = (text: string) => {
            const clean = stripStepPrefix(text);
            return shouldHideBeat2Support
              ? stripSupportLanguageText(clean, langPrefs.targetLang, langPrefs.supportLang)
              : clean;
          };
          const canRevealTeachSupport =
            !revealed && isHideSupportFirst && !supportRevealed && teachSupportAvail.beat1HasSupport;
          const canRevealBeat2Support =
            revealed &&
            isHideSupportFirst &&
            !beat2SupportRevealed &&
            teachSupportAvail.beat2HasSupport;
          const hasBeat1Content = Boolean(
            step.title || step.hook || step.analogy || step.microPrompt,
          );
          const showWorkedExampleInline = isWideBanner || isFocusReading;

          const renderBeat1Card = (fullBilingual: boolean) => {
            const fmt = (txt: string) =>
              fullBilingual ? stripStepPrefix(txt) : formatTeachText(txt);
            return (
              <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2.5">
                {(step.title || (!fullBilingual && canRevealTeachSupport)) && (
                  <div className="flex items-start justify-between gap-2">
                    {step.title ? (
                      <div className="ps-hud-text min-w-0 flex-1 text-[13px] font-semibold text-[#F3F5F8]">
                        {fmt(step.title)}
                      </div>
                    ) : (
                      <span />
                    )}
                    {!fullBilingual && canRevealTeachSupport && (
                      <button
                        type="button"
                        onClick={revealSupportNow}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[#F3F5F8] transition hover:bg-[var(--ps-hud-accent)]/25"
                      >
                        <Eye className="h-3 w-3" />
                        <span>{revealSupportActionLabel}</span>
                      </button>
                    )}
                  </div>
                )}
                {(step.hook || step.analogy) && (
                  <div
                    onClick={() => {
                      if (!fullBilingual && canRevealTeachSupport) {
                        revealSupportNow();
                      }
                    }}
                    title={
                      !fullBilingual && canRevealTeachSupport
                        ? revealSupportActionLabel
                        : undefined
                    }
                    className={`space-y-1.5 ${
                      !fullBilingual && canRevealTeachSupport
                        ? "cursor-pointer rounded transition hover:bg-white/5"
                        : ""
                    }`}
                  >
                    {step.hook && (
                      <div className="ps-hud-text text-[12.5px] leading-snug text-zinc-200">
                        💡 <RichText text={fmt(step.hook)} revealCloze />
                      </div>
                    )}
                    {step.analogy && (
                      <div className="ps-hud-text text-[12px] leading-snug text-zinc-300/90">
                        <RichText text={fmt(step.analogy)} revealCloze />
                      </div>
                    )}
                  </div>
                )}

                {step.microPrompt && (
                  <div className="space-y-1 border-t border-white/10 pt-1.5">
                    <div
                      onClick={() => {
                        if (!fullBilingual && canRevealTeachSupport) {
                          revealSupportNow();
                        }
                      }}
                      title={
                        !fullBilingual && canRevealTeachSupport
                          ? revealSupportActionLabel
                          : undefined
                      }
                      className={`text-[12px] font-medium text-[#F3F5F8] ${
                        !fullBilingual && canRevealTeachSupport
                          ? "cursor-pointer rounded transition hover:bg-white/5"
                          : ""
                      }`}
                    >
                      <RichText text={fmt(step.microPrompt)} revealCloze />
                    </div>
                    {step.microOptions && step.microOptions.length > 0 && (
                      <div
                        className={`grid gap-1 ${
                          isWideBanner || isSubtitleTicker ? "grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        {step.microOptions.map((opt, idx) => {
                          const isPicked = teachMicroPickedIdx === idx;
                          const isRight = idx === (step.microAnswerIdx ?? 0);
                          const isFocused = !revealed && focusedIndex === idx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onMouseEnter={() => {
                                if (!revealed) setFocusedIndex(idx);
                              }}
                              onClick={() => {
                                if (revealed) return;
                                if (nextConfirmAction === "reveal_support") {
                                  setFocusedIndex(idx);
                                  revealSupportNow();
                                  return;
                                }
                                setTeachMicroPickedIdx(idx);
                                setRevealed(true);
                                revealedAtRef.current = Date.now();
                              }}
                              className={`flex items-start gap-1.5 rounded border px-2 py-1 text-left text-[12px] transition ${
                                !revealed
                                  ? isFocused
                                    ? "ring-1 ring-[var(--ps-hud-accent)]/70 border-[var(--ps-hud-accent)]/60 bg-white/10 text-white"
                                    : "border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10"
                                  : isRight
                                    ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-100"
                                    : isPicked
                                      ? "border-amber-400/50 bg-amber-500/20 text-amber-100"
                                      : "border-white/10 bg-white/5 opacity-60"
                              }`}
                            >
                              <Keycap
                                label={choiceLabels[idx]?.trim() || String(idx + 1)}
                                highlight={isFocused}
                              />
                              <span className="min-w-0 flex-1 leading-snug">
                                <RichText text={fmt(opt)} revealCloze />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          };

          const teachConfirmBtnLabel =
            nextConfirmAction === "reveal_support" ||
            nextConfirmAction === "reveal_teach_beat2_support"
              ? revealSupportActionLabel
              : nextConfirmAction === "reveal_teach_insight"
                ? t("overlay.teachRevealHint")
                : nextConfirmAction === "reveal_teach_example"
                  ? t("overlay.toggleWorkedExampleShow")
                  : t("overlay.teachNextCheckHint");

          return (
            <div className="space-y-2">
              {/* Micro-lesson bundle strip */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <div className="flex items-center gap-1.5">
                  <span className="rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-medium text-sky-200">
                    🌱 {t("overlay.teachBadge")}{" "}
                    {t("overlay.learnStepProgress", {
                      step: currentCurrMeta.bundleMeta.lessonStepNumber,
                      total: currentCurrMeta.bundleMeta.lessonStepTotal,
                    })}
                  </span>
                  <span className="rounded border border-white/12 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                    {step.cognitiveTier || "C1"}
                  </span>
                </div>
                <span className="truncate text-zinc-400">
                  {currentCurrMeta.bundleMeta.lessonTitle}
                </span>
              </div>

              {/* Paginated Beat 1 (when !revealed) vs Beat 2 (when revealed) */}
              {!revealed ? (
                renderBeat1Card(false)
              ) : (
                <>
                  {/* Compact top bar inside [Teach] Beat 2 view */}
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5">
                    <div className="ps-hud-text min-w-0 flex-1 truncate text-[12px] font-semibold text-[#F3F5F8]">
                      {formatBeat2Text(step.title || currentCurrMeta.bundleMeta.lessonTitle)}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {canRevealBeat2Support && (
                        <button
                          type="button"
                          onClick={() => {
                            setBeat2SupportRevealed(true);
                            revealedAtRef.current = Date.now();
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 px-1.5 py-0.5 text-[10.5px] font-medium text-[#F3F5F8] transition hover:bg-[var(--ps-hud-accent)]/25"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{revealSupportActionLabel}</span>
                        </button>
                      )}
                      {hasBeat1Content && (
                        <button
                          type="button"
                          onClick={() => setShowBeat1InReveal((v) => !v)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-white/15 bg-white/8 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/15"
                        >
                          <span>
                            {showBeat1InReveal
                              ? t("overlay.toggleBeat1Hide")
                              : t("overlay.toggleBeat1Show")}
                          </span>
                          {cycleKeyLabel && <Keycap label={cycleKeyLabel} />}
                        </button>
                      )}
                    </div>
                  </div>

                  {showBeat1InReveal &&
                    renderBeat1Card(!isForceHideSupport && (beat2SupportRevealed || !shouldHideBeat2Support))}

                  {/* Beat 2: Core Principle + Worked Example + Key Takeaway */}
                  <div
                    onClick={(e) => {
                      if (!canRevealBeat2Support) return;
                      if ((e.target as HTMLElement).closest("button")) return;
                      setBeat2SupportRevealed(true);
                      revealedAtRef.current = Date.now();
                    }}
                    title={canRevealBeat2Support ? revealSupportActionLabel : undefined}
                    className={`space-y-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-2.5 ${
                      canRevealBeat2Support ? "cursor-pointer transition hover:bg-emerald-500/15" : ""
                    }`}
                  >
                    {step.microBridge && (
                      <div className="text-[11.5px] font-medium text-emerald-200">
                        <RichText text={formatBeat2Text(step.microBridge)} revealCloze />
                      </div>
                    )}
                    <div
                      className={
                        showWorkedExampleInline && isWideBanner && step.workedExample
                          ? "grid grid-cols-2 gap-2"
                          : "space-y-1.5"
                      }
                    >
                      {step.bodyMarkdown && (() => {
                        const cleanBody = formatBeat2Text(step.bodyMarkdown);
                        const startsWithBlock = /^\s*(?:[-*]\s+|\d+\.\s+|\||#{1,4}\s+|```|>\s+)/.test(
                          cleanBody,
                        );
                        if (startsWithBlock) {
                          return (
                            <div className="ps-hud-text text-[12.5px] leading-snug text-[#F3F5F8]">
                              <RichText text={cleanBody} revealCloze />
                            </div>
                          );
                        }
                        return (
                          <div className="ps-hud-text flex items-start gap-1.5 text-[12.5px] leading-snug text-[#F3F5F8]">
                            <span className="shrink-0">📌</span>
                            <div className="min-w-0 flex-1">
                              <RichText text={cleanBody} revealCloze />
                            </div>
                          </div>
                        );
                      })()}
                      {step.workedExample &&
                        (showWorkedExampleInline ? (
                          <div className="ps-hud-text rounded border border-white/10 bg-black/25 px-2 py-1.5 text-[12px] leading-snug text-zinc-200">
                            <RichText text={formatBeat2Text(step.workedExample)} revealCloze />
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <button
                              type="button"
                              onClick={() => setShowTeachExample((v) => !v)}
                              className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/8 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/15"
                            >
                              {showTeachExample
                                ? t("overlay.toggleWorkedExampleHide")
                                : t("overlay.toggleWorkedExampleShow")}
                            </button>
                            {showTeachExample && (
                              <div className="ps-hud-text rounded border border-white/10 bg-black/25 px-2 py-1.5 text-[12px] leading-snug text-zinc-200">
                                <RichText text={formatBeat2Text(step.workedExample)} revealCloze />
                              </div>
                            )}
                          </div>
                        ))}
                    </div>
                    {step.keyTakeaway && (
                      <div className="text-[12px] font-medium text-[#f3d19c]">
                        🔑 <RichText text={formatBeat2Text(step.keyTakeaway)} revealCloze />
                      </div>
                    )}
                  </div>
                </>
              )}

              <button
                onClick={() => {
                  if (nextConfirmAction) {
                    runTeachConfirmAction(nextConfirmAction);
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 py-1.5 text-[11px] font-medium text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/25"
              >
                {(nextConfirmAction === "reveal_support" ||
                  nextConfirmAction === "reveal_teach_beat2_support") && (
                  <Eye className="h-3 w-3" />
                )}
                <span>{teachConfirmBtnLabel}</span>
                <Keycap label={confirmKeyLabel} highlight />
              </button>
            </div>
          );
        })() : (
          <>
            {/* Curriculum Step Strip on check/boss cards */}
            {currentCurrMeta && (
              <div className="mb-1 flex items-center justify-between gap-1 text-[11px]">
                <span className="rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-medium text-sky-200">
                  🌱 {currentCurrMeta.bundleMeta.lessonTitle} ·{" "}
                  {t("overlay.learnStepProgress", {
                    step: currentCurrMeta.bundleMeta.lessonStepNumber,
                    total: currentCurrMeta.bundleMeta.lessonStepTotal,
                  })}
                </span>
                <span className="rounded border border-white/12 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {currentCurrMeta.step.cognitiveTier || "C2"}
                </span>
              </div>
            )}
            {/* Dynamic Mode Micro-Strip: Compact Probe Angle + 3-Dimension Dots (no Chinese scenarioTag spoiler) */}
            {overlayStudyMode !== "static" && (() => {
              const meta = dynamicMetaRef.current.get(currentCard.id);
              if (!meta) return null;
              const dims = meta.unit ? parseDimensionStats(meta.unit.dimensionStatsJson) : null;
              return (
                <div className="mb-1 flex items-center justify-between gap-1 text-[11px]">
                  <span className="shrink-0 rounded border border-emerald-400/30 bg-emerald-500/12 px-1.5 py-0.5 font-medium text-emerald-200/90">
                    {t(`overlayExtra.probeAngles.${meta.buffer.probeAngle}`)}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {dims && (
                      <span
                        className="font-mono tracking-wider"
                        title={t("overlayExtra.threeAngleMasteryTitle")}
                      >
                        {ALL_PROBE_ANGLES.map((a) => {
                          const st = dims[a];
                          const ok = st.passes >= 1 && st.streak >= 1;
                          const bad = st.lastResult === "fail" || st.lastResult === "guess";
                          return (
                            <span
                              key={a}
                              className={
                                ok
                                  ? "text-[var(--ps-positive)]"
                                  : bad
                                    ? "text-[var(--ps-warning)]"
                                    : "text-zinc-500"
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
                            sourceTitle: meta.buffer.sourceTitle || t("overlay.dynamicAiSource"),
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
                        className="rounded border border-white/15 bg-white/8 px-1.5 py-0.5 text-[11px] text-zinc-200 hover:bg-white/15"
                      >
                        {savedDynamicId === currentCard.id
                          ? t("overlayExtra.savedStaticCard")
                          : t("overlayExtra.saveStaticCard")}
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
                ? "text-[14px] leading-relaxed"
                : isNarrowSidebar || isSubtitleTicker
                  ? "text-[13px] leading-snug"
                  : "text-[13.5px] leading-relaxed";
              return (
                <div className={isSubtitleTicker ? "space-y-1" : "space-y-1.5"}>
                  <div
                    onClick={() => {
                      if (canClickStemToRevealSupport) {
                        revealSupportNow();
                      }
                    }}
                    title={canClickStemToRevealSupport ? revealSupportActionLabel : undefined}
                    className={`ps-hud-text whitespace-pre-line text-[#F3F5F8] ${qSizeClass} ${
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
                      className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 px-2 py-0.5 text-[11px] font-medium text-[#F3F5F8] transition hover:bg-[var(--ps-hud-accent)]/25"
                    >
                      <Eye className="h-3 w-3" />
                      <span>
                        {nextConfirmAction === "reveal_option_support"
                          ? t("overlayExtra.showOptionSupport")
                          : revealSupportActionLabel}
                      </span>
                      <Keycap label={confirmKeyLabel} highlight />
                    </button>
                  )}
                  {currentCard.cardType === "cloze" && !revealed && !shouldHideSupport && supportLine && (
                    <div
                      className={`ps-hud-text whitespace-pre-line text-zinc-200/90 ${
                        isFocusReading ? "text-[13.5px] leading-relaxed" : "text-[13px] leading-snug"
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
                {hideMcqOptions && !mcqOptionsRevealed && !revealed ? (
                  <div className="flex items-center gap-1.5">
                    {nextConfirmAction === "reveal_support" ? (
                      <>
                        <button
                          onClick={revealSupportNow}
                          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 py-1.5 text-[11px] font-medium text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/25"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{revealSupportActionLabel}</span>
                          <Keycap label={confirmKeyLabel} highlight />
                        </button>
                        <button
                          onClick={revealOptionsNow}
                          className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                        >
                          {t("overlayExtra.skipToOpts")}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={revealOptionsNow}
                          className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 py-1.5 text-[11px] font-medium text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/25"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{t("overlay.revealOptions")}</span>
                          <Keycap label={confirmKeyLabel} highlight />
                        </button>
                        {isHideSupportFirst && supportAvail.stemHasSupport && !supportRevealed && (
                          <button
                            onClick={revealSupportNow}
                            className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                          >
                            {revealSupportActionLabel}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <div
                    className={`grid ${optionColumns(overlayTheme)} ${isSubtitleTicker ? "gap-1" : "gap-1.5"}`}
                  >
                    {optionOrder.map((origIdx, dispIdx) => {
                      const opt = currentCard.options?.[origIdx] ?? "";
                      const isSelected = selectedOption === origIdx;
                      const isCorrect = origIdx === currentCard.correctOptionIndex;
                      const isFocused = !revealed && focusedIndex === dispIdx;
                      let tone = isFocused
                        ? "border-[var(--ps-hud-accent)]/70 bg-[var(--ps-hud-accent)]/20 text-white ring-1 ring-[var(--ps-hud-accent)]/40"
                        : "border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10";
                      if (revealed) {
                        if (isCorrect) {
                          tone = "border-emerald-400/50 bg-emerald-500/20 text-emerald-100";
                        } else if (isSelected) {
                          tone = "border-rose-400/50 bg-rose-500/20 text-rose-100";
                        }
                      }
                      const boundChoiceLabel = choiceLabels[dispIdx]?.trim() || "";
                      const isChoiceUnbound = !boundChoiceLabel;
                      const badgeLabel = boundChoiceLabel || String(dispIdx + 1);
                      return (
                        <button
                          key={`${currentCard.id}-${origIdx}`}
                          onMouseEnter={() => {
                            if (!revealed) setFocusedIndex(dispIdx);
                          }}
                          onClick={() => handleChooseOption(dispIdx)}
                          className={`ps-hud-text flex items-start gap-1.5 rounded-lg border text-left transition ${
                            isFocusReading
                              ? "px-3 py-2 text-[14px]"
                              : isSubtitleTicker || isNarrowSidebar
                                ? "px-2 py-1.5 text-[13px]"
                                : "px-2.5 py-1.5 text-[13px]"
                          } ${tone}`}
                        >
                          <span className="mt-0.5 shrink-0">
                            <Keycap
                              label={badgeLabel}
                              highlight={!revealed && isFocused}
                              dimmed={isChoiceUnbound}
                            />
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
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--ps-hud-accent)]/35 bg-[var(--ps-hud-accent)]/15 py-1.5 text-[11px] font-medium text-[#F3F5F8] hover:bg-[var(--ps-hud-accent)]/25"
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
                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-200">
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
                        <Keycap
                          label={choiceLabels[1]?.trim() || "2"}
                          dimmed={!choiceLabels[1]?.trim()}
                        />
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
                        <Keycap
                          label={choiceLabels[3]?.trim() || "4"}
                          dimmed={!choiceLabels[3]?.trim()}
                        />
                        <span>{t("overlay.overrideEasy")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {currentCard.cardType === "mcq" &&
                  selectedOption !== null &&
                  selectedOption !== currentCard.correctOptionIndex && (
                    <div className="flex items-center justify-between gap-2 rounded-md bg-rose-500/15 px-2 py-1 text-[11px] text-rose-200">
                      <span>{t("overlay.wrongAutoAgain")}</span>
                      {highConfidenceMiss && (
                        <span className="rounded bg-rose-500/30 px-1.5 py-0.5 text-[11px] text-rose-100">
                          {t("overlay.highConfidenceMiss")}
                        </span>
                      )}
                    </div>
                  )}

                {isForceHideSupport || shouldHideSupport ? (
                  currentCard.explanation &&
                  !isSupportDominantText(
                    currentCard.explanation,
                    langPrefs.targetLang,
                    langPrefs.supportLang,
                  ) ? (
                    <div className="ps-hud-text whitespace-pre-line text-[13px] leading-relaxed text-zinc-200">
                      <RichText
                        text={stripSupportLanguageText(
                          currentCard.explanation,
                          langPrefs.targetLang,
                          langPrefs.supportLang,
                        )}
                        revealCloze
                      />
                    </div>
                  ) : isForceHideSupport ? (
                    <div className="text-[11px] text-zinc-400">
                      {t("overlayExtra.immersionHiddenNote", {
                        lang: t(`overlayExtra.langShort.${langPrefs.supportLang}`),
                      })}
                    </div>
                  ) : null
                ) : currentCard.cardType === "cloze" && currentCard.explanation ? (
                  <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-2">
                    <div className="mb-1 text-[11px] font-medium text-emerald-300">
                      {isBilingualMode
                        ? t("overlayExtra.bilingualClozeExplanation", {
                            lang: t(`overlayExtra.langShort.${langPrefs.supportLang}`),
                          })
                        : t("overlayExtra.explanationHeading")}
                    </div>
                    <div className="ps-hud-text whitespace-pre-line text-[13px] leading-relaxed text-emerald-50">
                      <RichText text={currentCard.explanation} revealCloze />
                    </div>
                  </div>
                ) : (
                  currentCard.explanation && (
                    <div className="ps-hud-text whitespace-pre-line text-[13px] leading-relaxed text-zinc-200">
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
                          [Rating.Again, t("ratings.again"), choiceLabels[0]],
                          [Rating.Hard, t("ratings.hard"), choiceLabels[1]],
                          [Rating.Good, t("ratings.good"), choiceLabels[2]],
                          [Rating.Easy, t("ratings.easy"), choiceLabels[3]],
                        ] as [Grade, string, string][]
                      ).map(([grade, label, keyLabel], gIdx) => (
                        <button
                          key={grade}
                          onMouseEnter={() => setFocusedIndex(gIdx)}
                          onClick={() => setFocusedIndex(gIdx)}
                          className={`flex flex-col items-center gap-0.5 rounded border px-2 py-1 text-[11px] transition ${
                            focusedIndex === gIdx
                              ? "border-[var(--ps-hud-accent)]/70 bg-[var(--ps-hud-accent)]/25 text-white ring-1 ring-[var(--ps-hud-accent)]/40"
                              : "border-white/10 bg-white/5 text-zinc-200 hover:bg-[var(--ps-hud-accent)]/15"
                          }`}
                        >
                          <Keycap
                            label={keyLabel?.trim() || String(gIdx + 1)}
                            highlight={focusedIndex === gIdx}
                            dimmed={!keyLabel?.trim()}
                          />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-1 items-center justify-between gap-1.5">
                      <button
                        onClick={() => {
                          if (nextConfirmAction === "reveal_support") {
                            revealSupportNow();
                            return;
                          }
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
                        className="flex flex-1 items-center justify-center gap-2 rounded border border-[var(--ps-hud-accent)]/60 bg-[var(--ps-hud-accent)]/25 py-1 text-[11px] font-medium text-white hover:bg-[var(--ps-hud-accent)]/35"
                      >
                        {nextConfirmAction === "reveal_support" && <Eye className="h-3 w-3" />}
                        <span>
                          {nextConfirmAction === "reveal_support"
                            ? revealSupportActionLabel
                            : t("overlay.nextCard")}
                        </span>
                        <Keycap label={confirmKeyLabel} highlight />
                      </button>
                      <button
                        onClick={() => setPeekSource((v) => !v)}
                        title={t("overlay.peekSource")}
                        className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[11px] tabular-nums text-amber-300 hover:bg-white/10"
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
                        className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[11px] ${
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
                      onClick={() => {
                        if (nextConfirmAction === "reveal_support") {
                          revealSupportNow();
                          return;
                        }
                        handleAdvanceAfterMiss();
                      }}
                      className="flex flex-1 items-center justify-center gap-2 rounded border border-[var(--ps-hud-accent)]/60 bg-[var(--ps-hud-accent)]/25 py-1 text-[11px] font-medium text-white hover:bg-[var(--ps-hud-accent)]/35"
                    >
                      {nextConfirmAction === "reveal_support" && <Eye className="h-3 w-3" />}
                      <span>
                        {nextConfirmAction === "reveal_support"
                          ? revealSupportActionLabel
                          : t("overlay.nextCard")}
                      </span>
                      <Keycap label={confirmKeyLabel} highlight />
                    </button>
                    <button
                      onClick={() => setPeekSource((v) => !v)}
                      title={t("overlay.peekSource")}
                      className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[11px] tabular-nums text-amber-300 hover:bg-white/10"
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
                      className={`flex items-center gap-1 rounded border px-1.5 py-1 text-[11px] ${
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
              <div className="mt-2 space-y-1.5 rounded-lg border border-amber-400/25 bg-black/60 p-2 text-[11px] text-amber-200/90">
                <div>
                  {currentCard.sourceTitle} ·{" "}
                  {t("common.sourcePage", { page: currentCard.pageNumber })}
                </div>
                {peekImgUrl && (
                  <img
                    src={peekImgUrl}
                    alt={t("overlay.slidePeekAlt")}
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

        {/* Slim Action / Status Footer (Steady State) & Optional On-Demand Hotkey Cheat-Sheet */}
        {(lastReview || overlay.uipiBlocked) && (
          <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1.5 border-t border-white/10 pt-1.5 text-[11px] text-zinc-400">
            {lastReview && (
              <button
                type="button"
                onClick={() => void actionRef.current.onUndoReview()}
                title={t("overlay.undoTooltip")}
                className="inline-flex items-center gap-1 rounded border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/25"
              >
                <RotateCcw className="h-3 w-3 shrink-0" />
                <span>
                  {undoLabel
                    ? t("overlay.undoHint", { hotkey: undoLabel })
                    : t("overlay.undoLabel")}
                </span>
              </button>
            )}
            {overlay.uipiBlocked && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] text-amber-300">
                {t("overlayExtra.uipiAdminGame")}
              </span>
            )}
          </div>
        )}

        {showHotkeySheet && (
          <div className="mt-2 shrink-0 space-y-1.5 rounded-lg border border-white/15 bg-black/45 p-2 text-[11px] text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                <Keyboard className="h-3 w-3 shrink-0 text-[#E5A93C]" />
                <span>{t("overlayExtra.hotkeysSheetTitle")}</span>
              </span>
              <button
                type="button"
                onClick={dismissHotkeySheet}
                className="inline-flex items-center gap-1 rounded border border-white/15 bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200 transition hover:bg-white/20"
              >
                <X className="h-3 w-3 shrink-0" />
                <span>{t("overlayExtra.hotkeysGotIt")}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {overlay.gamepadEnabled && overlay.gamepadStudyMode ? (() => {
                const gb = overlay.gamepadBindings ?? DEFAULT_GAMEPAD_BINDINGS;
                const confirmText = formatGamepadToken(gamepadType, gb.flip);
                const peekText = formatGamepadToken(gamepadType, gb.peekSource);
                const chordText = formatGamepadToken(gamepadType, gb.toggleStudy);
                const directChoices = gb.choices
                  .map((tok) => formatGamepadToken(gamepadType, tok))
                  .filter(Boolean);
                const navLabel = gb.stickNavEnabled
                  ? t("overlayExtra.stickDpadNav")
                  : gb.prevOption || gb.nextOption
                    ? t("overlayExtra.gamepadNavSuffix", {
                        keys: `${formatGamepadToken(gamepadType, gb.prevOption)}/${formatGamepadToken(gamepadType, gb.nextOption)}`,
                      })
                    : "";
                return (
                  <span className="inline-flex flex-wrap items-center gap-1 text-amber-200/95">
                    <Gamepad2 className="h-3 w-3 shrink-0" strokeWidth={1.5} />
                    {confirmText && (
                      <Keycap
                        label={t("overlayExtra.gamepadConfirmLabel", { key: confirmText })}
                        highlight
                      />
                    )}
                    {directChoices.length > 0 && (
                      <Keycap
                        label={t("overlayExtra.gamepadOptLabel", {
                          keys: directChoices.join("/"),
                        })}
                      />
                    )}
                    {navLabel && <Keycap label={navLabel} />}
                    {peekText && (
                      <Keycap label={t("overlayExtra.gamepadPeekLabel", { key: peekText })} />
                    )}
                    {chordText && (
                      <Keycap label={t("overlayExtra.gamepadExitLabel", { key: chordText })} />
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
                        <Keycap label={t("overlayExtra.dpadNav")} />
                        <Keycap label={t("overlayExtra.dpadConfirm")} highlight />
                        <Keycap label={t("overlayExtra.dpadReplay")} />
                      </span>
                    )}
                  {cycleLegend && (
                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px] text-zinc-400">{t("overlayExtra.legendNav")}</span>
                      <Keycap label={cycleLegend} />
                    </span>
                  )}
                  {flipLabel && (
                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px] text-zinc-400">{t("overlayExtra.legendOk")}</span>
                      <Keycap label={flipLabel} highlight />
                    </span>
                  )}
                  {replayLabel && (
                    <span className="inline-flex items-center gap-1">
                      <span className="text-[11px] text-zinc-400">{t("overlayExtra.legendReplay")}</span>
                      <Keycap label={replayLabel} />
                    </span>
                  )}
                </>
              )}
              <span className="text-[11px] text-[#C9D1DC]">{t("overlay.altUnlockHint")}</span>
              {lockLabel && (
                <span className="inline-flex items-center gap-1">
                  <span>{t("overlay.lockShort")}</span>
                  <Keycap label={lockLabel} />
                </span>
              )}
              {peekLabel && (
                <span className="inline-flex items-center gap-1">
                  <span>{t("overlay.peekShort")}</span>
                  <Keycap label={peekLabel} />
                </span>
              )}
              {panicLabel && (
                <span className="inline-flex items-center gap-1">
                  <span>{t("overlay.panicShort")}</span>
                  <Keycap label={panicLabel} />
                </span>
              )}
              {undoLabel && (
                <span className="inline-flex items-center gap-1">
                  <span>{t("overlay.undoLabel")}</span>
                  <Keycap label={undoLabel} />
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
