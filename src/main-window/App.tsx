import { StudyOverview, GameResult } from "../shared/study/Stats";
import { finishVisible,showQuestion,answerVisible,elapsed } from "../shared/study/activity";
import { useDesktopPet } from "../shared/gamification/DesktopPet";
import { profileLabel } from "../shared/profileDisplay";
import {RewardsDrawer} from "../shared/gamification/RewardsDrawer";
import {PomodoroPill} from "../shared/components/PomodoroPill";
import {TodoPanel} from "../shared/components/TodoPanel";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowUpCircle,
  BookOpen,
  ClipboardCheck,
  Compass,
  Eye,
  EyeOff,
  Flag,
  Gamepad2,
  GraduationCap,
  Grid2x2Check,
  HelpCircle,
  Languages,
  LayoutDashboard,
  Lock,
  MapPin,
  Moon,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import { RichText } from "../shared/components/RichText";
import { PaginationBar, usePagination } from "../shared/components/PaginationBar";
import { ManualBridgeModal } from "./components/ManualBridgeModal";
import {
  subscribeAiStreamProgress,
  type AiStreamLiveState,
} from "../shared/ai/llmClient";
import {
  formatIntervalPreview,
  Rating,
  scheduleCardReview,
  sortDueCardsByExamPriority,
  type Grade,
} from "../shared/fsrs/scheduler";
import {
  getStudyProgress,
  getTodayStats,
  listCards,
  listCourses,
  listDecks,
  resetStudyProgress,
  submitCardReview,
  subscribeDataChanged,
} from "../shared/ipc/db";
import { ensureCourseLearnDeck } from "../shared/ipc/curriculum";
import {
  getOverlayState,
  loadOverlayCardFilter,
  loadOverlayDeckIds,
  loadOverlayOrderMode,
  loadOverlaySessionGoal,
  loadOverlayStudyMode,
  loadOverlayThemeId,
  resetOverlayPosition,
  saveOverlayCardFilter,
  saveOverlayDeckIds,
  saveOverlayOrderMode,
  saveOverlaySessionGoal,
  saveOverlayStudyMode,
  saveOverlayThemeId,
  setOverlayClickThrough,
  setOverlayProfile,
  setOverlayVisible,
  subscribeOverlayCardFilterChanged,
  subscribeOverlayOrderModeChanged,
  subscribeOverlaySessionGoalChanged,
  subscribeOverlayState,
  subscribeOverlayStudyModeChanged,
  subscribeOverlayThemeChanged,
  type OverlayStudyMode,
  type OverlayThemeId,
  type SessionGoalValue,
  type StudyOrderMode,
} from "../shared/ipc/overlay";
import { setUiLanguage } from "../shared/i18n";
import { OnboardingModal, shouldShowOnboarding } from "./components/OnboardingModal";
import { TourProvider, useTour } from "./tour/TourProvider";
import { isTourDone } from "./tour/tourStorage";
import type { NavTab, TourId } from "./tour/tourTypes";
import { UpdateModal } from "./components/UpdateModal";
import {
  checkForAppUpdate,
  getAppRuntimeInfo,
  getFallbackAppVersion,
  getSkippedUpdateVersion,
  shouldAutoCheckUpdates,
  type AppRuntimeInfo,
  type AvailableUpdateInfo,
} from "../shared/updater/appUpdater";
import { OverlayConfigModal } from "./components/OverlayConfigModal";
import { StudyAnalyticsPanel } from "./components/StudyAnalyticsPanel";
import { DailyStudySummaryPanel } from "./components/DailyStudySummaryPanel";
import { GoalTrackerPanel } from "./components/GoalTrackerPanel";
import { listGameProfiles, subscribeProfilesChanged } from "../shared/ipc/profiles";
import { subscribeGameSessionReport, type GameSessionReport } from "../shared/ipc/feedback";
import {
  loadDynamicQuizSettings,
  saveDynamicQuizSettings,
  subscribeDynamicSettingsChanged,
} from "../shared/ipc/dynamic";
import {
  loadThemeSettings,
  resolveEffectiveTheme,
  saveThemeSettings,
  subscribeThemeChanged,
  type ThemeSettings,
} from "../shared/preferences/theme";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CardRecord,
  type CourseRecord,
  type DeckRecord,
  type GameProfileRecord,
  type OverlayRuntimeState,
  type StudyProgressSummary,
  type TodayStats,
} from "../shared/types";

const AuditPage = lazy(() =>
  import("./pages/AuditPage").then((m) => ({ default: m.AuditPage })),
);
const LearnPage = lazy(() =>
  import("./pages/LearnPage").then((m) => ({ default: m.LearnPage })),
);
const DecksPage = lazy(() =>
  import("./pages/DecksPage").then((m) => ({ default: m.DecksPage })),
);
const DynamicQuizPage = lazy(() =>
  import("./pages/DynamicQuizPage").then((m) => ({ default: m.DynamicQuizPage })),
);
const MockExamPage = lazy(() =>
  import("./pages/MockExamPage").then((m) => ({ default: m.MockExamPage })),
);
const PostMatchPage = lazy(() =>
  import("./pages/PostMatchPage").then((m) => ({ default: m.PostMatchPage })),
);
const ProfilesPage = lazy(() =>
  import("./pages/ProfilesPage").then((m) => ({ default: m.ProfilesPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const SaoAppShell = lazy(() =>
  import("../sao-theme/SaoAppShell").then((m) => ({ default: m.SaoAppShell })),
);

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  return (
    <TourProvider onNavigateTab={setActiveTab}>
      <AppWorkspace activeTab={activeTab} setActiveTab={setActiveTab} />
    </TourProvider>
  );
}

interface AppWorkspaceProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
}

function AppWorkspace({ activeTab, setActiveTab }: AppWorkspaceProps) {
  const { t, i18n } = useTranslation();
  useDesktopPet();
  const { startTour, activeTourId } = useTour();

  const [themeSettings, setThemeSettings] = useState<ThemeSettings>(loadThemeSettings);
  const effectiveMode = resolveEffectiveTheme(themeSettings).resolvedMode;
  const [showOnboarding, setShowOnboarding] = useState<boolean>(shouldShowOnboarding);
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);
  const [helpMenuAnchor, setHelpMenuAnchor] = useState<{ bottom: number; left: number } | null>(null);
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);
  const helpMenuRef = useRef<HTMLDivElement | null>(null);
  const prevShowOnboardingRef = useRef(showOnboarding);
  const skipAutoMainTourRef = useRef(false);
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckNotice, setUpdateCheckNotice] = useState<string | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<AppRuntimeInfo>({
    version: getFallbackAppVersion(),
    isDev: Boolean(import.meta.env?.DEV),
    isWorkspaceOrPortable: false,
    canAutoUpdate: !import.meta.env?.DEV,
    exeDir: "",
  });
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [decks, setDecks] = useState<DeckRecord[]>([]);
  const [profiles, setProfiles] = useState<GameProfileRecord[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>("starter_deck");
  const [overlayDeckIds, setOverlayDeckIds] = useState<string[]>(loadOverlayDeckIds);
  const [overlayOrderMode, setOverlayOrderMode] = useState<StudyOrderMode>(loadOverlayOrderMode);
  const [overlayCardFilter, setOverlayCardFilter] = useState<"all" | "mcq" | "cloze">(loadOverlayCardFilter);
  const [overlayStudyMode, setOverlayStudyMode] = useState<OverlayStudyMode>(loadOverlayStudyMode);
  const [overlayTheme, setOverlayTheme] = useState<OverlayThemeId>(loadOverlayThemeId);
  const [overlaySessionGoal, setOverlaySessionGoal] =
    useState<SessionGoalValue>(loadOverlaySessionGoal);
  const [mixedRatio, setMixedRatio] = useState<number>(
    () => loadDynamicQuizSettings().mixedStaticPerDynamic,
  );
  const [showOverlayConfig, setShowOverlayConfig] = useState(false);
  const [settingsScrollTarget, setSettingsScrollTarget] = useState<string | null>(null);
  const [allCards, setAllCards] = useState<CardRecord[]>([]);
  const [dueCards, setDueCards] = useState<CardRecord[]>([]);
  const [flaggedCards, setFlaggedCards] = useState<CardRecord[]>([]);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [sessionReport, setSessionReport] = useState<GameSessionReport | null>(null);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [deckFilter, setDeckFilter] = useState<"all" | "curriculum" | "review" | "due">("all");
  const [deckSearch, setDeckSearch] = useState("");

  // Auto-start main tour after onboarding closes on first run
  useEffect(() => {
    const wasOpen = prevShowOnboardingRef.current;
    prevShowOnboardingRef.current = showOnboarding;
    if (!wasOpen || showOnboarding) return;
    if (skipAutoMainTourRef.current) {
      skipAutoMainTourRef.current = false;
      return;
    }
    if (isTourDone("main")) return;
    const timer = window.setTimeout(() => {
      if (!isTourDone("main")) {
        startTour("main");
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [showOnboarding, startTour]);

  // Auto-start per-page tour on first visit after main tour is completed
  useEffect(() => {
    if (
      activeTab !== "learn" &&
      activeTab !== "decks" &&
      activeTab !== "audit" &&
      activeTab !== "settings"
    ) {
      return;
    }
    if (!isTourDone("main") || activeTourId || showOnboarding || isTourDone(activeTab)) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (isTourDone("main") && !isTourDone(activeTab)) {
        startTour(activeTab);
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activeTab, activeTourId, showOnboarding, startTour]);

  // Close Help popover menu on outside click, Escape, or resize
  useEffect(() => {
    if (!helpMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        (helpMenuRef.current && target && helpMenuRef.current.contains(target)) ||
        (helpBtnRef.current && target && helpBtnRef.current.contains(target))
      ) {
        return;
      }
      setHelpMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHelpMenuOpen(false);
      }
    };
    const onResize = () => setHelpMenuOpen(false);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [helpMenuOpen]);

  const handleToggleHelpMenu = () => {
    if (helpMenuOpen) {
      setHelpMenuOpen(false);
      return;
    }
    const rect = helpBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 196;
      const left = Math.min(window.innerWidth - menuWidth - 12, Math.max(12, rect.left));
      const bottom = Math.max(12, window.innerHeight - rect.top + 8);
      setHelpMenuAnchor({ bottom, left });
    }
    setHelpMenuOpen(true);
  };

  const pageTourId: TourId | null =
    activeTab === "learn" ||
    activeTab === "decks" ||
    activeTab === "audit" ||
    activeTab === "settings"
      ? activeTab
      : null;

  // Hydrate runtime version/environment and run silent startup update check ONLY for installed release builds
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    void getAppRuntimeInfo().then((info) => {
      if (cancelled) return;
      setRuntimeInfo(info);
      if (!shouldAutoCheckUpdates(info)) {
        return;
      }
      timer = window.setTimeout(() => {
        void checkForAppUpdate()
          .then((updateInfo) => {
            if (!cancelled && updateInfo && updateInfo.version !== getSkippedUpdateVersion()) {
              setAvailableUpdate(updateInfo);
            }
          })
          .catch(() => {
            // Silent failure on startup (offline or local dev)
          });
      }, 3000);
    });
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  const handleManualCheckUpdate = useCallback(async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateCheckNotice(null);
    try {
      const info = await checkForAppUpdate({ allowInDevOrWorkspace: true });
      if (info) {
        setAvailableUpdate(info);
      } else {
        setUpdateCheckNotice(t("mainApp.updateLatest"));
        window.setTimeout(() => setUpdateCheckNotice(null), 4000);
      }
    } catch {
      setUpdateCheckNotice(t("mainApp.updateError"));
      window.setTimeout(() => setUpdateCheckNotice(null), 4000);
    } finally {
      setCheckingUpdate(false);
    }
  }, [checkingUpdate, t]);

  const [stats, setStats] = useState<TodayStats>({
    reviewedToday: 0,
    dueCount: 0,
    flaggedCount: 0,
    totalCards: 0,
    newCards: 0,
    learningCards: 0,
    masteredCards: 0,
  });

  const [progress, setProgress] = useState<StudyProgressSummary>({
    totalCards: 0,
    newCards: 0,
    learningCards: 0,
    masteredCards: 0,
    dueCount: 0,
    flaggedCount: 0,
    reviewedToday: 0,
    totalReviews: 0,
    accuracyPct: 0,
    streakDays: 0,
    streakFreezes: 0,
    dailyHistory: [],
  });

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

  const refreshProfiles = useCallback(async () => {
    try {
      const list = await listGameProfiles();
      setProfiles(list);
    } catch (err) {
      console.error("[App] refreshProfiles failed:", err);
    }
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const [c, d, all, due, flagged, s, p] = await Promise.all([
        listCourses(),
        listDecks(),
        listCards(),
        listCards({ onlyDue: true }),
        listCards({ onlyFlagged: true }),
        getTodayStats(),
        getStudyProgress(),
      ]);
      setCourses(c);
      setDecks(d);
      setAllCards(all);
      setDueCards(sortDueCardsByExamPriority(due, d));
      setFlaggedCards(flagged);
      setStats(s);
      setProgress(p);
      const hasValidSelection =
        d.some((item) => item.id === selectedDeckId) ||
        c.some((item) => item.id === selectedDeckId);
      if (!hasValidSelection) {
        const firstReview = d.find((item) => item.deckKind !== "learn") ?? d[0];
        if (firstReview) {
          setSelectedDeckId(firstReview.id);
        } else if (c[0]) {
          setSelectedDeckId(c[0].id);
        } else if (selectedDeckId !== "") {
          setSelectedDeckId("");
        }
      }
      if (overlayDeckIds.length > 0) {
        const validIds = overlayDeckIds.filter((id) => d.some((item) => item.id === id));
        if (validIds.length !== overlayDeckIds.length) {
          setOverlayDeckIds(validIds);
          void saveOverlayDeckIds(validIds).catch((err) => {
            console.error("[App] saveOverlayDeckIds failed:", err);
          });
        }
      }
    } catch (err) {
      console.error("[App] refreshData failed:", err);
    }
  }, [selectedDeckId, overlayDeckIds]);

  const refreshDataRef = useRef(refreshData);
  refreshDataRef.current = refreshData;
  const refreshProfilesRef = useRef(refreshProfiles);
  refreshProfilesRef.current = refreshProfiles;

  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const register = (promise: Promise<() => void>, label: string) => {
      void promise
        .then((unlisten) => {
          if (cancelled) {
            unlisten();
          } else {
            unlisteners.push(unlisten);
          }
        })
        .catch((err) => {
          console.error(`[App] Failed to subscribe (${label}):`, err);
        });
    };

    void refreshDataRef.current();
    void refreshProfilesRef.current();
    void (async () => {
      try {
        const next = await getOverlayState();
        if (!cancelled) setOverlay(next);
      } catch (err) {
        console.error("[App] getOverlayState failed:", err);
      }
    })();

    register(
      subscribeOverlayState((next) => {
        if (!cancelled) setOverlay(next);
      }),
      "overlay-state",
    );
    register(
      subscribeDataChanged(() => {
        if (!cancelled) void refreshDataRef.current();
      }),
      "data-changed",
    );
    register(
      subscribeProfilesChanged(() => {
        if (!cancelled) void refreshProfilesRef.current();
      }),
      "profiles-changed",
    );
    register(
      subscribeOverlayThemeChanged((next) => {
        if (!cancelled) setOverlayTheme(next);
      }),
      "overlay-theme",
    );
    register(
      subscribeOverlayOrderModeChanged((next) => {
        if (!cancelled) setOverlayOrderMode(next);
      }),
      "overlay-order-mode",
    );
    register(
      subscribeOverlayCardFilterChanged((next) => {
        if (!cancelled) setOverlayCardFilter(next);
      }),
      "overlay-card-filter",
    );
    register(
      subscribeOverlayStudyModeChanged((next) => {
        if (!cancelled) setOverlayStudyMode(next);
      }),
      "overlay-study-mode",
    );
    register(
      subscribeOverlaySessionGoalChanged((next) => {
        if (!cancelled) setOverlaySessionGoal(next);
      }),
      "overlay-session-goal",
    );
    register(
      subscribeDynamicSettingsChanged((s) => {
        if (!cancelled) setMixedRatio(s.mixedStaticPerDynamic);
      }),
      "dynamic-settings",
    );
    register(
      subscribeThemeChanged((next) => {
        if (!cancelled) setThemeSettings(next);
      }),
      "theme-changed",
    );
    register(
      subscribeGameSessionReport((report) => {
        if (!cancelled) setSessionReport(report);
      }),
      "game-session-report",
    );

    return () => {
      cancelled = true;
      for (const unlisten of unlisteners) {
        try {
          unlisten();
        } catch (err) {
          console.error("[App] Failed to unlisten:", err);
        }
      }
    };
  }, []);

  const toggleLanguage = () => {
    void setUiLanguage(i18n.language === "zh-CN" ? "en-US" : "zh-CN");
  };

  const toggleTheme = () => {
    const nextMode = effectiveMode === "dark" ? "light" : "dark";
    const next: ThemeSettings = { ...themeSettings, mode: nextMode };
    setThemeSettings(next);
    void saveThemeSettings(next);
  };

  const handleToggleOverlay = async () => {
    try {
      const next = await setOverlayVisible(!overlay.visible);
      setOverlay(next);
    } catch (err) {
      console.error("[App] handleToggleOverlay failed:", err);
    }
  };

  const handleToggleLock = async () => {
    try {
      const next = await setOverlayClickThrough(!overlay.clickThrough);
      setOverlay(next);
    } catch (err) {
      console.error("[App] handleToggleLock failed:", err);
    }
  };

  const handleSelectProfile = async (profileId: string, opacity: number) => {
    try {
      const next = await setOverlayProfile(profileId, opacity);
      setOverlay(next);
    } catch (err) {
      console.error("[App] handleSelectProfile failed:", err);
    }
  };

  const handleResetAllProgress = async () => {
    const affected = await resetStudyProgress();
    setConfirmResetAll(false);
    await refreshData();
    setResetNotice(t("mainApp.resetNotice", { count: affected }));
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const [revealedQuickCards, setRevealedQuickCards] = useState<Record<string, number>>({});
  const [quickMcqSelection, setQuickMcqSelection] = useState<Record<string, number>>({});

  const handleQuickFsrsGrade = async (card: CardRecord, grade: Grade) => {
    const deck = decks.find((d) => d.id === card.deckId);
    const now = new Date();
    const res = scheduleCardReview(cardRecordToFsrs(card), grade, now, {
      crunchMode: deck?.crunchMode,
      examDaysRemaining: computeExamDaysRemaining(deck?.examDate ?? null),
    });
    const picked=quickMcqSelection[card.id];
    const trace=answerVisible(card.id,deck?.learningMode==="vocab"?"vocab":"review",picked==null?undefined:picked===card.correctOptionIndex);
    const elapsedMs=elapsed(trace);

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
      profileId: overlay.activeProfileId,
      flagForReview: grade === Rating.Again,
      burySiblings: !(deck?.crunchMode ?? false),
    });
    finishVisible(card.id,trace.id);
    setRevealedQuickCards((prev) => {
      const next = { ...prev };
      delete next[card.id];
      return next;
    });
    setQuickMcqSelection((prev) => {
      const next = { ...prev };
      delete next[card.id];
      return next;
    });
    await refreshData();
  };

  const reviewDecks = decks.filter((d) => d.deckKind !== "learn");
  const learnDecks = decks.filter((d) => d.deckKind === "learn");
  const learnDeckIdSet = new Set(learnDecks.map((d) => d.id));
  const reviewDueCards = dueCards.filter((c) => !learnDeckIdSet.has(c.deckId));
  const reviewFlaggedCards = flaggedCards.filter((c) => !learnDeckIdSet.has(c.deckId));

  const resolveReviewDeckId = (id: string): string => {
    if (id === "all") return "all";
    if (reviewDecks.some((d) => d.id === id)) return id;
    const matchedCourse = courses.find(
      (c) => c.id === id || c.learnDeckId === id || c.reviewDeckId === id,
    );
    if (matchedCourse?.reviewDeckId) return matchedCourse.reviewDeckId;
    return reviewDecks[0]?.id ?? "";
  };

  const totalPendingLessons = courses.reduce(
    (acc, c) => acc + Math.max(0, c.lessonCount - c.completedLessonCount),
    0,
  );

  const studyNav: { id: NavTab; icon: typeof LayoutDashboard; label: string; count?: number }[] = [
    { id: "dashboard", icon: LayoutDashboard, label: t("nav.dashboard") },
    { id: "learn", icon: GraduationCap, label: t("nav.learn"), count: totalPendingLessons },
    { id: "decks", icon: BookOpen, label: t("nav.decks"), count: stats.totalCards },
    { id: "audit", icon: Grid2x2Check, label: t("nav.audit") },
    { id: "dynamicQuiz", icon: Sparkles, label: t("nav.dynamicQuiz") },
    { id: "mockExam", icon: ClipboardCheck, label: t("nav.mockExam") },
    { id: "postMatch", icon: Flag, label: t("nav.postMatch"), count: stats.flaggedCount },
  ];

  const systemNav: { id: NavTab; icon: typeof LayoutDashboard; label: string }[] = [
    { id: "profiles", icon: Gamepad2, label: t("nav.profiles") },
    { id: "settings", icon: Settings, label: t("nav.settings") },
  ];

  const currentTabTitle =
    [...studyNav, ...systemNav].find((n) => n.id === activeTab)?.label ?? t("appName");

  const totalSafe = Math.max(1, progress.totalCards);
  const masteredPct =
    progress.totalCards > 0
      ? Number(((progress.masteredCards / totalSafe) * 100).toFixed(1))
      : 0;
  const historyPoints =
    progress.dailyHistory.length > 0
      ? progress.dailyHistory
      : Array.from({ length: 14 }, (_, i) => ({ date: `${i + 1}`, count: 0 }));
  const maxDailyCount = Math.max(1, ...historyPoints.map((d) => d.count));
  const avgDailyCount = (
    historyPoints.reduce((acc, d) => acc + d.count, 0) / Math.max(1, historyPoints.length)
  ).toFixed(1);
  const activeProfile = profiles.find((p) => p.id === overlay.activeProfileId) ?? profiles[0] ?? null;
  const formattedToday = new Intl.DateTimeFormat(i18n.language || "zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date());
  const totalLessonsCount = courses.reduce((acc, c) => acc + c.lessonCount, 0);
  const completedLessonsCount = courses.reduce((acc, c) => acc + c.completedLessonCount, 0);
  const learnCompletionPct =
    totalLessonsCount > 0 ? Math.round((completedLessonsCount / totalLessonsCount) * 100) : 0;

  const sortedCourses = [...courses].sort((a, b) => {
    const aPending = Math.max(0, a.lessonCount - a.completedLessonCount);
    const bPending = Math.max(0, b.lessonCount - b.completedLessonCount);
    const aActive = a.reviewDueCount + aPending * 5;
    const bActive = b.reviewDueCount + bPending * 5;
    return (
      bActive - aActive ||
      b.lessonCount - a.lessonCount ||
      b.reviewCardCount - a.reviewCardCount
    );
  });
  const dueCoursesCount = courses.filter((c) => c.reviewDueCount > 0).length;
  const curriculumCoursesCount = courses.filter(
    (c) => Boolean(c.learnDeckId) || c.lessonCount > 0,
  ).length;
  const reviewOnlyCoursesCount = courses.length - curriculumCoursesCount;
  const visibleCourses = sortedCourses.filter((c) => {
    const hasLearn = Boolean(c.learnDeckId) || c.lessonCount > 0;
    if (deckFilter === "due" && c.reviewDueCount <= 0) return false;
    if (deckFilter === "curriculum" && !hasLearn) return false;
    if (deckFilter === "review" && hasLearn) return false;
    const q = deckSearch.trim().toLowerCase();
    if (q) {
      return (
        c.name.toLowerCase().includes(q) ||
        (c.description || "").toLowerCase().includes(q)
      );
    }
    return true;
  });
  const paginatedCourses = usePagination(visibleCourses, 6);
  const paginatedDueQueue = usePagination(reviewDueCards, 5);
  const stabilityRows = [
    {
      key: "mastered",
      label: t("mainApp.distMastered"),
      count: progress.masteredCards,
      color: "var(--ps-positive)",
    },
    {
      key: "learning",
      label: t("mainApp.distLearning"),
      count: progress.learningCards,
      color: "var(--ps-warning)",
    },
    {
      key: "new",
      label: t("mainApp.distNew"),
      count: progress.newCards,
      color: "var(--ps-info)",
    },
    {
      key: "flagged",
      label: t("mainApp.distFlagged"),
      count: progress.flaggedCount,
      color: "var(--ps-negative)",
    },
  ];

  const startToday = async () => {
    await Promise.all([saveOverlayDeckIds([]), saveOverlayCardFilter("all"), saveOverlayStudyMode("static")]);
    setOverlayDeckIds([]);
    setOverlayCardFilter("all");
    setOverlayStudyMode("static");
    if (!overlay.visible) await handleToggleOverlay();
  };

  const handleStartCourseReview = (course: CourseRecord) => {
    const reviewId = course.reviewDeckId || course.id;
    setSelectedDeckId(reviewId);
    if (course.reviewDueCount > 0 && course.reviewDeckId) {
      const nextIds = [course.reviewDeckId];
      setOverlayDeckIds(nextIds);
      void saveOverlayDeckIds(nextIds).catch((err) => {
        console.error("[App] saveOverlayDeckIds failed:", err);
      });
      if (overlayStudyMode === "learn") {
        setOverlayStudyMode("static");
        void saveOverlayStudyMode("static");
      }
      if (!overlay.visible) {
        void handleToggleOverlay();
      }
    } else {
      setActiveTab("decks");
    }
  };

  const handleOpenOverlayLearn = async (deckOrCourseId: string) => {
    let targetLearnId = "";
    if (deckOrCourseId && deckOrCourseId !== "all") {
      const existingLearn = decks.find(
        (d) =>
          d.deckKind === "learn" &&
          (d.id === deckOrCourseId || d.courseId === deckOrCourseId),
      );
      if (existingLearn) {
        targetLearnId = existingLearn.id;
      } else {
        const courseMatch = courses.find(
          (c) =>
            c.id === deckOrCourseId ||
            c.reviewDeckId === deckOrCourseId ||
            c.learnDeckId === deckOrCourseId,
        );
        if (courseMatch?.learnDeckId) {
          targetLearnId = courseMatch.learnDeckId;
        } else {
          try {
            const ensured = await ensureCourseLearnDeck(deckOrCourseId);
            targetLearnId = ensured.id;
            await refreshData();
          } catch (err) {
            console.error("[App] ensureCourseLearnDeck failed:", err);
            targetLearnId = deckOrCourseId;
          }
        }
      }
    }
    const nextIds = targetLearnId ? [targetLearnId] : [];
    setOverlayDeckIds(nextIds);
    setOverlayStudyMode("learn");
    void saveOverlayDeckIds(nextIds);
    void saveOverlayStudyMode("learn");
    if (!overlay.visible) {
      void handleToggleOverlay();
    }
  };

  const renderNavButton = (item: {
    id: NavTab;
    icon: typeof LayoutDashboard;
    label: string;
    count?: number;
  }) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        data-tour={`nav-${item.id}`}
        onClick={() => setActiveTab(item.id)}
        className="relative flex h-9 w-full items-center justify-between rounded-md px-3 text-[13.5px] transition-colors hover:bg-[var(--ps-raised)]"
        style={{
          backgroundColor: active ? "var(--ps-accent-soft)" : undefined,
          color: active ? "var(--ps-text)" : "var(--ps-text-secondary)",
          fontWeight: active ? 500 : 400,
        }}
      >
        {active && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-r-full"
            style={{ backgroundColor: "var(--ps-accent)" }}
          />
        )}
        <span className="flex items-center gap-2.5">
          <Icon
            className="h-4 w-4 shrink-0"
            strokeWidth={1.6}
            style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
          />
          <span>{item.label}</span>
        </span>
        {item.count !== undefined && item.count > 0 && (
          <span
            className="font-mono text-[11px] tabular-nums"
            style={{ color: active ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
          >
            {item.count}
          </span>
        )}
      </button>
    );
  };

  const updateTheme = (next: ThemeSettings) => {
    setThemeSettings(next);
    void saveThemeSettings(next);
  };

  if (themeSettings.uiStyle === "sao") {
    return (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-[#030711] text-xs text-[#67e8f9]">
            Loading...
          </div>
        }
      >
        <SaoAppShell
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          themeSettings={themeSettings}
          onUpdateTheme={updateTheme}
          onToggleLanguage={toggleLanguage}
          runtimeInfo={runtimeInfo}
          availableUpdate={availableUpdate}
          checkingUpdate={checkingUpdate}
          updateCheckNotice={updateCheckNotice}
          onCheckUpdates={() => void handleManualCheckUpdate()}
          onCloseUpdateModal={() => setAvailableUpdate(null)}
          courses={courses}
          decks={decks}
          allCards={allCards}
          dueCards={reviewDueCards}
          flaggedCards={reviewFlaggedCards}
          profiles={profiles}
          stats={stats}
          progress={progress}
          overlay={overlay}
          selectedDeckId={selectedDeckId}
          setSelectedDeckId={setSelectedDeckId}
          overlayDeckIds={overlayDeckIds}
          overlayOrderMode={overlayOrderMode}
          overlayCardFilter={overlayCardFilter}
          overlayStudyMode={overlayStudyMode}
          overlayTheme={overlayTheme}
          overlaySessionGoal={overlaySessionGoal}
          onChangeOverlayDeckIds={(ids) => {
            setOverlayDeckIds(ids);
            void saveOverlayDeckIds(ids);
          }}
          onChangeOverlayOrderMode={(mode) => {
            setOverlayOrderMode(mode);
            void saveOverlayOrderMode(mode);
          }}
          onChangeOverlayCardFilter={(filter) => {
            setOverlayCardFilter(filter);
            void saveOverlayCardFilter(filter);
          }}
          onChangeOverlayStudyMode={(mode) => {
            setOverlayStudyMode(mode);
            void saveOverlayStudyMode(mode);
          }}
          onChangeOverlayTheme={(theme) => {
            setOverlayTheme(theme);
            void saveOverlayThemeId(theme);
          }}
          onChangeOverlaySessionGoal={(goal) => {
            setOverlaySessionGoal(goal);
            void saveOverlaySessionGoal(goal);
          }}
          onToggleOverlay={() => void handleToggleOverlay()}
          onToggleLock={() => void handleToggleLock()}
          onResetOverlayPos={() =>
            void resetOverlayPosition()
              .then(setOverlay)
              .catch((err) => console.error("[App] resetOverlayPosition failed:", err))
          }
          onOverlayChanged={setOverlay}
          onStartCourseReview={handleStartCourseReview}
          onStartToday={startToday}
          onOpenOverlayLearn={(id) => void handleOpenOverlayLearn(id)}
          onQuickGrade={handleQuickFsrsGrade}
          onDataChanged={() => void refreshData()}
          onProfilesChanged={() => void refreshProfiles()}
          sessionReport={sessionReport}
          onDismissSessionReport={() => setSessionReport(null)}
        />
      </Suspense>
    );
  }

  return (
    <div className="flex h-screen" style={{ backgroundColor: "var(--ps-page)", color: "var(--ps-text)" }}>
      {/* Refined Sidebar — 224px editorial rail */}
      <aside className="ps-sidebar flex w-[224px] shrink-0 flex-col">
        <div className="flex h-14 items-center gap-2.5 px-4">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]"
            style={{ backgroundColor: "var(--ps-accent)", color: "var(--ps-accent-ink)" }}
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[15px] font-semibold tracking-tight">{t("appName")}</div>
            <div
              className="font-mono text-[10px] tabular-nums"
              style={{ color: "var(--ps-text-muted)" }}
              title={
                runtimeInfo.isDev
                  ? "DEV"
                  : runtimeInfo.isWorkspaceOrPortable
                    ? "Workspace / Local"
                    : undefined
              }
            >
              v{runtimeInfo.version}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3">
          <div className="mb-1.5 px-3 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
            {t("mainApp.navStudyGroup")}
          </div>
          <div className="space-y-0.5">{studyNav.map(renderNavButton)}</div>

          <div className="mt-6 mb-1.5 px-3 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
            {t("mainApp.navSystemGroup")}
          </div>
          <div className="space-y-0.5">{systemNav.map(renderNavButton)}</div>
        </nav>

        {/* Clean Sidebar Footer: Status row + 5-col evenly spaced utility row + Overlay switch */}
        <div
          className="space-y-2 px-3.5 py-3"
          style={{ borderTop: "1px solid var(--ps-hairline)" }}
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <div
              className="flex min-w-0 items-center gap-2 text-xs font-medium"
              style={{ color: "var(--ps-text-secondary)" }}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: overlay.visible
                    ? "var(--ps-positive)"
                    : "var(--ps-text-muted)",
                }}
              />
              <span className="truncate">
                {overlay.visible ? t("mainApp.sidebarOverlayActive") : t("mainApp.sidebarStandby")}
              </span>
            </div>
            <span
              className="shrink-0 font-mono text-[10px]"
              style={{ color: "var(--ps-text-muted)" }}
            >
              FSRS-5
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1" data-tour="sidebar-settings-icons">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--ps-raised)]"
              style={{ color: "var(--ps-text-muted)" }}
              title={effectiveMode === "dark" ? t("mainApp.switchToLight") : t("mainApp.switchToDark")}
              aria-label={effectiveMode === "dark" ? t("mainApp.switchToLight") : t("mainApp.switchToDark")}
            >
              {effectiveMode === "dark" ? (
                <Sun className="h-3.5 w-3.5" strokeWidth={1.6} />
              ) : (
                <Moon className="h-3.5 w-3.5" strokeWidth={1.6} />
              )}
            </button>
            <button
              type="button"
              onClick={toggleLanguage}
              className="flex h-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--ps-raised)]"
              style={{ color: "var(--ps-text-muted)" }}
              title={t("common.language")}
              aria-label={t("common.language")}
            >
              <Languages className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => void handleManualCheckUpdate()}
              disabled={checkingUpdate}
              className="flex h-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--ps-raised)] disabled:opacity-50"
              style={{ color: availableUpdate ? "var(--ps-accent)" : "var(--ps-text-muted)" }}
              title={t("mainApp.checkUpdates")}
              aria-label={t("mainApp.checkUpdates")}
            >
              <ArrowUpCircle className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-pulse" : ""}`} strokeWidth={1.6} />
            </button>
            <button
              ref={helpBtnRef}
              type="button"
              data-tour="sidebar-help"
              onClick={handleToggleHelpMenu}
              aria-expanded={helpMenuOpen}
              aria-haspopup="menu"
              className="flex h-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--ps-raised)]"
              style={{
                color: helpMenuOpen ? "var(--ps-accent)" : "var(--ps-text-muted)",
                backgroundColor: helpMenuOpen ? "var(--ps-accent-soft)" : undefined,
              }}
              title={t("mainApp.quickStartGuide")}
              aria-label={t("mainApp.quickStartGuide")}
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => setShowOverlayConfig(true)}
              className="flex h-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--ps-raised)]"
              style={{ color: "var(--ps-text-muted)" }}
              title={t("mainApp.overlayConfigTitle")}
              aria-label={t("mainApp.overlayConfigLabel")}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-tour="sidebar-overlay-toggle"
              onClick={() => void handleToggleOverlay()}
              className="ps-btn-secondary flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium"
              style={
                overlay.visible
                  ? {
                      backgroundColor: "var(--ps-accent-soft)",
                      borderColor: "color-mix(in srgb, var(--ps-accent) 45%, transparent)",
                      color: "var(--ps-accent)",
                    }
                  : undefined
              }
            >
              {overlay.visible ? (
                <EyeOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              ) : (
                <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              )}
              <span className="truncate">{overlay.visible ? t("overlay.hide") : t("overlay.show")}</span>
            </button>

            {overlay.visible && (
              <button
                type="button"
                onClick={() => void handleToggleLock()}
                className="ps-btn-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
                style={{ color: overlay.clickThrough ? "var(--ps-text-secondary)" : "var(--ps-accent)" }}
                title={overlay.clickThrough ? t("mainApp.unlockOverlayHint") : t("mainApp.lockOverlayHint")}
                aria-label={overlay.clickThrough ? t("mainApp.lockedShort") : t("mainApp.unlockedShort")}
              >
                {overlay.clickThrough ? (
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.6} />
                ) : (
                  <Unlock className="h-3.5 w-3.5" strokeWidth={1.6} />
                )}
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Right Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {activeTab !== "dashboard" && (
          <header
            className="flex h-13 shrink-0 items-center justify-between px-8"
            style={{ borderBottom: "1px solid var(--ps-hairline)" }}
          >
            <span className="text-sm font-medium">{currentTabTitle}</span>
            <div className="flex items-center gap-2">
              <PomodoroPill/><RewardsDrawer/>
              {overlay.visible && (
                <button
                  onClick={() =>
                    void resetOverlayPosition()
                      .then(setOverlay)
                      .catch((err) => console.error("[App] resetOverlayPosition failed:", err))
                  }
                  className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
                  title={t("mainApp.resetOverlayPosHint")}
                >
                  {t("mainApp.resetOverlayPos")}
                </button>
              )}
            </div>
          </header>
        )}

        {(overlay.uipiBlocked || (overlay.hotkeyConflicts && overlay.hotkeyConflicts.length > 0)) && (
          <div
            className="space-y-1 border-b px-8 py-2 text-xs text-[var(--ps-warning)]"
            style={{
              borderColor: "color-mix(in srgb, var(--ps-warning) 30%, transparent)",
              backgroundColor: "var(--ps-warning-soft)",
            }}
          >
            {overlay.uipiBlocked && <div>{t("mainApp.uipiWarning")}</div>}
            {overlay.hotkeyConflicts && overlay.hotkeyConflicts.length > 0 && (
              <div>
                {t("mainApp.hotkeyConflictPrefix")}
                <span className="font-mono">{overlay.hotkeyConflicts.join(", ")}</span>
              </div>
            )}
          </div>
        )}

        <main className="flex-1 overflow-y-auto">
          {activeTab === "dashboard" ? (
            <div className="mx-auto max-w-[1160px] space-y-6 px-7 py-6">
              {/* Top Editorial Header */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="text-[22px] font-semibold tracking-tight leading-tight">
                    {t("mainApp.overviewTitle")}
                  </h1>
                  <p className="mt-1 text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {formattedToday} · {t("mainApp.localFsrsTag")}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <PomodoroPill overview />
                  <RewardsDrawer overview />
                  {overlay.visible && (
                    <button
                      type="button"
                      onClick={() =>
                        void resetOverlayPosition()
                          .then(setOverlay)
                          .catch((err) => console.error("[App] resetOverlayPosition failed:", err))
                      }
                      className="ps-btn-secondary h-9 rounded-lg px-3 text-xs"
                      title={t("mainApp.resetOverlayPosHint")}
                    >
                      {t("mainApp.resetOverlayPos")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab("decks")}
                    className="ps-btn-secondary h-9 rounded-lg px-3.5 text-xs font-medium"
                  >
                    {t("mainApp.importDeck")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleOverlay()}
                    className="ps-btn-primary h-9 rounded-lg px-4 text-xs font-medium"
                  >
                    {overlay.visible
                      ? t("overlay.hide")
                      : progress.dueCount > 0
                        ? t("mainApp.startTodayReview")
                        : t("overlay.show")}
                  </button>
                </div>
              </div>

              <StudyOverview decks={decks} courses={courses} />
              <GoalTrackerPanel decks={decks} onStart={startToday} />
              <TodoPanel overlay={overlay} profiles={profiles} />
              {resetNotice && (
                <div
                  className="rounded-lg border px-4 py-2.5 text-xs"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-card)",
                    color: "var(--ps-text-secondary)",
                  }}
                >
                  {resetNotice}
                </div>
              )}

              {/* 1. Connected 5-Column KPI Ledger (Review + Learn) */}
              <section className="ps-surface-card grid grid-cols-2 divide-y divide-[var(--ps-hairline)] lg:grid-cols-5 lg:divide-x lg:divide-y-0">
                {/* Col 1: Due Today */}
                <div className="px-5 py-4">
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("mainApp.kpiDueToday")}
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold tabular-nums">
                      {progress.dueCount}
                    </span>
                    <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.cardsUnit")}
                    </span>
                  </div>
                  <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                    <span style={{ color: "var(--ps-info)" }}>
                      {t("mainApp.kpiDueSubNew", { count: progress.newCards })}
                    </span>
                    <span className="mx-1.5">/</span>
                    <span>{t("mainApp.kpiDueSubDue", { count: progress.dueCount })}</span>
                  </div>
                </div>

                {/* Col 2: Learn / Curriculum Progress */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setActiveTab("learn")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setActiveTab("learn");
                  }}
                  className="cursor-pointer px-5 py-4 transition hover:bg-[var(--ps-raised)]/50"
                >
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {i18n.language.toLowerCase().startsWith("en") ? "Learn Progress" : "初学微课进度"}
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold tabular-nums">
                      {learnCompletionPct}%
                    </span>
                  </div>
                  <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                    {totalLessonsCount > 0 ? (
                      <>
                        <span style={{ color: totalPendingLessons > 0 ? "var(--ps-accent)" : "var(--ps-positive)" }}>
                          {i18n.language.toLowerCase().startsWith("en")
                            ? `${completedLessonsCount}/${totalLessonsCount} lessons`
                            : `已通 ${completedLessonsCount}/${totalLessonsCount} 节`}
                        </span>
                        {totalPendingLessons > 0 && (
                          <span className="ml-1.5">
                            {i18n.language.toLowerCase().startsWith("en")
                              ? `(${totalPendingLessons} left)`
                              : `· 剩 ${totalPendingLessons} 节`}
                          </span>
                        )}
                      </>
                    ) : (
                      <span>
                        {i18n.language.toLowerCase().startsWith("en") ? "Create micro-lessons" : "点击前往新建微课"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Col 2: Mastery Rate */}
                <div className="px-5 py-4">
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("mainApp.kpiMasteryRate")}
                  </div>
                  <div className="mt-2 flex items-baseline gap-1">
                    <span className="text-[28px] leading-none font-semibold tabular-nums">
                      {masteredPct}%
                    </span>
                  </div>
                  <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                    {t("mainApp.kpiMasteredOfTotal", {
                      mastered: progress.masteredCards,
                      total: progress.totalCards,
                    })}
                  </div>
                </div>

                {/* Col 3: Study Streak */}
                <div className="px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.kpiStreak")}
                    </span>
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                      style={{
                        color:
                          progress.streakFreezes > 0
                            ? "var(--ps-accent)"
                            : "var(--ps-text-muted)",
                        backgroundColor:
                          progress.streakFreezes > 0
                            ? "var(--ps-accent-soft)"
                            : "var(--ps-raised)",
                      }}
                      title={t("dashboard.streakFreezeTooltip", {
                        count: progress.streakFreezes,
                        max: 2,
                      })}
                    >
                      <Snowflake className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                      <span>{t("mainApp.freezeBadge", { count: progress.streakFreezes })}</span>
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold tabular-nums">
                      {progress.streakDays}
                    </span>
                    <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.daysUnit")}
                    </span>
                  </div>
                  <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                    {t("mainApp.todayCompleted", { count: progress.reviewedToday })}
                  </div>
                </div>

                {/* Col 4: Total Reviews & Accuracy */}
                <div className="px-5 py-4">
                  <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                    {t("mainApp.kpiTotalReviews")}
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold tabular-nums">
                      {progress.totalReviews}
                    </span>
                    <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.reviewsUnit")}
                    </span>
                  </div>
                  <div className="mt-2 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                    <span
                      style={{
                        color:
                          progress.totalReviews > 0 && progress.accuracyPct >= 80
                            ? "var(--ps-positive)"
                            : "var(--ps-text-secondary)",
                      }}
                    >
                      {t("mainApp.accuracyInline", {
                        pct: progress.totalReviews > 0 ? `${progress.accuracyPct}%` : "—",
                      })}
                    </span>
                  </div>
                </div>
              </section>

              {/* 2. 2-Column Data Row: 14-Day FSRS Bar Chart + Memory Stability Distribution */}
              <section className="grid grid-cols-12 gap-5">
                {/* Left: 14-Day FSRS Activity Chart */}
                <div className="ps-surface-card col-span-12 flex flex-col justify-between p-5 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[13.5px] font-medium">{t("mainApp.chart14dTitle")}</h2>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="font-mono text-[11.5px] tabular-nums"
                        style={{ color: "var(--ps-text-muted)" }}
                      >
                        {hoveredDayIdx !== null
                          ? `${historyPoints[hoveredDayIdx].date}: ${t("mainApp.reviewCountShort", { count: historyPoints[hoveredDayIdx].count })}`
                          : t("mainApp.chartPeakAvg", { peak: maxDailyCount, avg: avgDailyCount })}
                      </span>

                      {!confirmResetAll ? (
                        <button
                          type="button"
                          onClick={() => setConfirmResetAll(true)}
                          className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--ps-raised)]"
                          style={{ color: "var(--ps-text-muted)" }}
                          title={t("mainApp.resetProgress")}
                          aria-label={t("mainApp.resetProgress")}
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleResetAllProgress()}
                            className="h-6 rounded px-2 text-[11px] font-medium text-white"
                            style={{ backgroundColor: "var(--ps-negative)" }}
                          >
                            {t("mainApp.confirmResetBtn")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmResetAll(false)}
                            className="ps-btn-secondary h-6 rounded px-2 text-[11px]"
                          >
                            {t("mainApp.cancel")}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5">
                    <div
                      className="relative flex h-40 items-end gap-2 border-b pb-1.5"
                      style={{ borderColor: "var(--ps-hairline)" }}
                    >
                      {historyPoints.map((pt, idx) => {
                        const isToday = idx === historyPoints.length - 1;
                        const isPeak = pt.count > 0 && pt.count === maxDailyCount;
                        const pct =
                          pt.count > 0
                            ? Math.max(10, Math.round((pt.count / maxDailyCount) * 86))
                            : 3;
                        return (
                          <div
                            key={`${pt.date}-${idx}`}
                            onMouseEnter={() => setHoveredDayIdx(idx)}
                            onMouseLeave={() => setHoveredDayIdx(null)}
                            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                          >
                            <span
                              className="font-mono text-[10px] leading-none tabular-nums"
                              style={{
                                color:
                                  hoveredDayIdx === idx || isToday
                                    ? "var(--ps-text)"
                                    : "var(--ps-text-muted)",
                                opacity:
                                  hoveredDayIdx === idx || isToday || isPeak ? 1 : 0,
                              }}
                            >
                              {pt.count > 0 ? pt.count : ""}
                            </span>
                            <div
                              className="w-full max-w-[20px] rounded-t-[3px] transition-opacity duration-150"
                              style={{
                                height: `${pct}%`,
                                backgroundColor:
                                  pt.count === 0
                                    ? "var(--ps-raised)"
                                    : isToday
                                      ? "var(--ps-accent)"
                                      : "color-mix(in srgb, var(--ps-accent) 42%, var(--ps-raised))",
                                opacity:
                                  hoveredDayIdx === null || hoveredDayIdx === idx ? 1 : 0.5,
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>

                    <div
                      className="mt-2 flex items-center gap-2 font-mono text-[10px] tabular-nums"
                      style={{ color: "var(--ps-text-muted)" }}
                    >
                      {historyPoints.map((pt, idx) => {
                        const isToday = idx === historyPoints.length - 1;
                        const showLabel = isToday || idx === 0 || idx % 2 === 0;
                        return (
                          <span
                            key={`lbl-${pt.date}-${idx}`}
                            className="flex-1 truncate text-center"
                            style={{
                              color: isToday ? "var(--ps-accent)" : "var(--ps-text-muted)",
                              fontWeight: isToday ? 500 : 400,
                            }}
                          >
                            {isToday ? t("mainApp.today") : showLabel ? pt.date.slice(5) : ""}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right: Memory Stability Distribution + Active Profile & Overlay Footer */}
                <div className="ps-surface-card col-span-12 flex flex-col justify-between p-5 lg:col-span-5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13.5px] font-medium">
                        {t("mainApp.stabilityDistTitle")}
                      </h2>
                      <span
                        className="font-mono text-xs tabular-nums"
                        style={{ color: "var(--ps-text-muted)" }}
                      >
                        {t("mainApp.totalCardsCount", { count: progress.totalCards })}
                      </span>
                    </div>

                    <div className="mt-4 space-y-3.5">
                      {stabilityRows.map((row) => {
                        const pct =
                          progress.totalCards > 0
                            ? Number(((row.count / totalSafe) * 100).toFixed(1))
                            : 0;
                        return (
                          <div key={row.key} className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span style={{ color: "var(--ps-text-secondary)" }}>
                                {row.label}
                              </span>
                              <span
                                className="font-mono tabular-nums"
                                style={{ color: "var(--ps-text-muted)" }}
                              >
                                {row.count} · {pct}%
                              </span>
                            </div>
                            <div
                              className="h-1.5 w-full overflow-hidden rounded-full"
                              style={{ backgroundColor: "var(--ps-raised)" }}
                            >
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${Math.min(100, pct)}%`,
                                  backgroundColor: row.color,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bottom Hairline Row: Active Game Profile & Quick Overlay Toggle */}
                  <div
                    className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3.5"
                    style={{ borderColor: "var(--ps-hairline)" }}
                  >
                    <div className="flex min-w-0 items-center gap-2 text-xs">
                      <span className="shrink-0" style={{ color: "var(--ps-text-muted)" }}>
                        {t("mainApp.activeProfileLabel")}
                      </span>
                      {profiles.length > 0 ? (
                        <select
                          aria-label={t("mainApp.activeProfileLabel")}
                          value={overlay.activeProfileId}
                          onChange={(e) => {
                            const next = profiles.find((p) => p.id === e.target.value);
                            if (next) {
                              void handleSelectProfile(next.id, next.opacity);
                            }
                          }}
                          className="max-w-[160px] truncate rounded border bg-transparent px-1.5 py-0.5 text-xs font-medium"
                          style={{
                            borderColor: "var(--ps-hairline-strong)",
                            color: "var(--ps-text)",
                          }}
                        >
                          {profiles.map((p) => (
                            <option
                              key={p.id}
                              value={p.id}
                              style={{ backgroundColor: "var(--ps-card)", color: "var(--ps-text)" }}
                            >
                              {profileLabel(p.id, p, i18n.language)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="truncate font-medium" style={{ color: "var(--ps-text)" }}>
                          {profileLabel(overlay.activeProfileId, activeProfile, i18n.language)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowOverlayConfig(true)}
                        className="ps-btn-secondary h-7 rounded-md px-2 text-[11px]"
                        title={t("mainApp.overlayConfigTitle")}
                      >
                        {t("mainApp.configBtn")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleOverlay()}
                        className="ps-btn-secondary flex h-7 items-center gap-1 rounded-md px-2 text-[11px]"
                        style={
                          overlay.visible
                            ? {
                                backgroundColor: "var(--ps-accent-soft)",
                                borderColor: "color-mix(in srgb, var(--ps-accent) 45%, transparent)",
                                color: "var(--ps-accent)",
                              }
                            : undefined
                        }
                      >
                        {overlay.visible ? (
                          <EyeOff className="h-3 w-3" strokeWidth={1.6} />
                        ) : (
                          <Eye className="h-3 w-3" strokeWidth={1.6} />
                        )}
                        <span>{overlay.visible ? t("overlay.hide") : t("overlay.show")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              {/* 3. Tabular Active Courses List */}
              <section className="ps-surface-card overflow-hidden" data-tour="dashboard-active-decks">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[13.5px] font-medium">{t("mainApp.activeCoursesTitle")}</h2>
                    <div className="ml-1 flex flex-wrap items-center gap-1">
                      {(
                        [
                          ["all", t("mainApp.filterAllDecks", { count: courses.length })],
                          ["curriculum", t("mainApp.filterCurriculumDecks", { count: curriculumCoursesCount })],
                          ["review", t("mainApp.filterReviewDecks", { count: reviewOnlyCoursesCount })],
                          ["due", t("mainApp.filterDueToday", { count: dueCoursesCount })],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setDeckFilter(key)}
                          className="whitespace-nowrap rounded-md px-2.5 py-1 text-xs tabular-nums transition-colors"
                          style={{
                            backgroundColor:
                              deckFilter === key ? "var(--ps-raised)" : "transparent",
                            color:
                              deckFilter === key ? "var(--ps-text)" : "var(--ps-text-muted)",
                            fontWeight: deckFilter === key ? 500 : 400,
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--ps-text-muted)]" />
                    <input
                      value={deckSearch}
                      onChange={(e) => setDeckSearch(e.target.value)}
                      placeholder={t("mainApp.searchDecksPlaceholder")}
                      className="h-7 w-48 rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] pr-2.5 pl-8 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
                    />
                  </div>
                </div>

                {/* Column Header */}
                <div
                  className="grid grid-cols-12 items-center gap-3 border-t px-5 py-2 text-[11px] font-medium"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "color-mix(in srgb, var(--ps-raised) 50%, transparent)",
                    color: "var(--ps-text-muted)",
                  }}
                >
                  <div className="col-span-4">{t("mainApp.colCourseName")}</div>
                  <div className="col-span-2">{t("mainApp.colLearnDeck")}</div>
                  <div className="col-span-3">{t("mainApp.colReviewDeck")}</div>
                  <div className="col-span-3 text-right">{t("mainApp.colActions")}</div>
                </div>

                {paginatedCourses.pageItems.length === 0 ? (
                  <div
                    className="border-t px-5 py-8 text-center text-xs"
                    style={{ borderColor: "var(--ps-hairline)", color: "var(--ps-text-muted)" }}
                  >
                    {courses.length === 0
                      ? t("mainApp.noCoursesYet")
                      : t("mainApp.emptyFilterCourses")}
                  </div>
                ) : (
                  <div>
                    {paginatedCourses.pageItems.map((course) => {
                      const examDays = computeExamDaysRemaining(course.examDate);
                      const hasLearnLessons = Boolean(course.learnDeckId) && course.lessonCount > 0;
                      const hasLearnDeckOnly = Boolean(course.learnDeckId) && course.lessonCount === 0;
                      const learnDeck = course.learnDeckId
                        ? decks.find((d) => d.id === course.learnDeckId)
                        : undefined;
                      return (
                        <div
                          key={course.id}
                          className="grid grid-cols-12 items-center gap-3 border-t px-5 py-3.5 transition-colors hover:bg-[var(--ps-raised)]/50"
                          style={{ borderColor: "var(--ps-hairline)" }}
                        >
                          <div className="col-span-4 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedDeckId(
                                    course.reviewDeckId || course.learnDeckId || course.id,
                                  );
                                  setActiveTab(course.learnDeckId ? "learn" : "decks");
                                }}
                                className="min-w-0 truncate text-left text-[13.5px] font-medium hover:underline"
                                style={{ color: "var(--ps-text)" }}
                              >
                                {course.name}
                              </button>
                              {examDays !== null && (
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap tabular-nums"
                                  style={{
                                    backgroundColor:
                                      examDays <= 7
                                        ? "var(--ps-warning-soft)"
                                        : "var(--ps-raised)",
                                    color:
                                      examDays <= 7
                                        ? "var(--ps-warning)"
                                        : "var(--ps-text-muted)",
                                  }}
                                >
                                  {t("decks.daysLeft", { days: examDays })}
                                </span>
                              )}
                            </div>
                            {(course.description || course.documentCount > 0) && (
                              <div
                                className="mt-0.5 truncate text-[11.5px]"
                                style={{ color: "var(--ps-text-muted)" }}
                              >
                                {course.documentCount > 0
                                  ? t("mainApp.courseDocsCount", { count: course.documentCount })
                                  : ""}
                                {course.documentCount > 0 && course.description ? " · " : ""}
                                {course.description}
                              </div>
                            )}
                          </div>

                          <div className="col-span-2">
                            <span
                              className="inline-flex items-center rounded px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap tabular-nums"
                              style={
                                hasLearnLessons
                                  ? {
                                      backgroundColor: "var(--ps-accent-soft)",
                                      color: "var(--ps-accent)",
                                    }
                                  : hasLearnDeckOnly
                                    ? {
                                        backgroundColor: "var(--ps-raised)",
                                        color: "var(--ps-text-secondary)",
                                      }
                                    : {
                                        backgroundColor: "var(--ps-raised)",
                                        color: "var(--ps-text-muted)",
                                      }
                              }
                            >
                              {hasLearnLessons
                                ? learnDeck && learnDeck.cardCount > 0
                                  ? t("mainApp.courseLearnWithChecks", {
                                      completed: course.completedLessonCount,
                                      total: course.lessonCount,
                                      checks: learnDeck.cardCount,
                                    })
                                  : t("mainApp.learnStatusLessons", {
                                      done: course.completedLessonCount,
                                      total: course.lessonCount,
                                    })
                                : hasLearnDeckOnly
                                  ? t("mainApp.learnStatusEmpty")
                                  : t("mainApp.learnStatusNone")}
                            </span>
                            {hasLearnLessons && (
                              <div className="mt-1.5 h-1.5 w-32 overflow-hidden rounded-full bg-[var(--ps-raised)]">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${Math.round((course.completedLessonCount / course.lessonCount) * 100)}%`,
                                    backgroundColor:
                                      course.completedLessonCount >= course.lessonCount
                                        ? "var(--ps-positive)"
                                        : "var(--ps-accent)",
                                  }}
                                />
                              </div>
                            )}
                          </div>

                          <div className="col-span-3">
                            <span
                              className="inline-flex items-center rounded px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap tabular-nums"
                              style={
                                course.reviewDueCount > 0
                                  ? {
                                      backgroundColor: "var(--ps-accent-soft)",
                                      color: "var(--ps-accent)",
                                    }
                                  : {
                                      backgroundColor: "var(--ps-positive-soft)",
                                      color: "var(--ps-positive)",
                                    }
                              }
                            >
                              {t("mainApp.reviewStatusSummary", {
                                total: course.reviewCardCount,
                                due: course.reviewDueCount,
                              })}
                            </span>
                          </div>

                          <div className="col-span-3 flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDeckId(course.learnDeckId || course.id);
                                setActiveTab("learn");
                              }}
                              className="ps-btn-primary h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium"
                            >
                              {course.learnDeckId
                                ? t("mainApp.enterLearnBtn")
                                : t("mainApp.createLearnBtn")}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStartCourseReview(course)}
                              className="ps-btn-secondary h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium"
                            >
                              {t("mainApp.startReviewBtn")}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {visibleCourses.length > 6 && (
                      <div
                        className="border-t px-5 py-2.5"
                        style={{ borderColor: "var(--ps-hairline)" }}
                      >
                        <PaginationBar
                          totalItems={paginatedCourses.totalItems}
                          page={paginatedCourses.page}
                          pageSize={paginatedCourses.pageSize}
                          onPageChange={paginatedCourses.setPage}
                        />
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 3.5. Deep Daily Study Summary & Analytics */}
              <DailyStudySummaryPanel
                theme="editorial"
                deckId={
                  selectedDeckId === "all"
                    ? undefined
                    : resolveReviewDeckId(selectedDeckId) || undefined
                }
                refreshNonce={stats.reviewedToday + stats.totalCards + stats.flaggedCount}
                onDataChanged={() => void refreshData()}
                onOpenPostMatch={() => setActiveTab("postMatch")}
              />

              {/* 4. 180-Day Study Heatmap (Single compact .ps-surface-card) */}
              <StudyAnalyticsPanel
                deckId={
                  selectedDeckId === "all"
                    ? undefined
                    : resolveReviewDeckId(selectedDeckId) || undefined
                }
                refreshNonce={stats.reviewedToday + stats.totalCards}
              />

              {/* 5. Inline Quick-Review Due Queue */}
              <section className="ps-surface-card overflow-hidden" data-tour="dashboard-quick-review">
                <div className="flex items-center justify-between px-5 py-3.5">
                  <h2 className="text-[13.5px] font-medium">{t("dashboard.fsrsDemoTitle")}</h2>
                  <span
                    className="font-mono text-xs tabular-nums"
                    style={{ color: "var(--ps-text-muted)" }}
                  >
                    {t("mainApp.dueQueueCount", { count: reviewDueCards.length })}
                  </span>
                </div>

                {reviewDueCards.length === 0 ? (
                  <div
                    className="border-t px-5 py-8 text-center text-xs"
                    style={{ borderColor: "var(--ps-hairline)", color: "var(--ps-text-muted)" }}
                  >
                    {t("overlay.allCaughtUp")}
                  </div>
                ) : (
                  <div
                    className="divide-y border-t"
                    style={{ borderColor: "var(--ps-hairline)" }}
                  >
                    {paginatedDueQueue.pageItems.map((card) => {
                      const isRevealed = card.id in revealedQuickCards;
                      const pickedIdx = quickMcqSelection[card.id];
                      return (
                        <div
                          key={card.id}
                          ref={showQuestion(card.id)}
                          className="px-5 py-4"
                          style={{ borderColor: "var(--ps-hairline)" }}
                        >
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <div
                              className="flex items-center gap-2"
                              style={{ color: "var(--ps-text-muted)" }}
                            >
                              <span className="ps-kbd">
                                {card.cardType === "mcq"
                                  ? t("mainApp.cardTypeMcq")
                                  : t("mainApp.cardTypeCloze")}
                              </span>
                              <span>{card.sourceTitle}</span>
                              <span className="font-mono tabular-nums">P.{card.pageNumber}</span>
                              {card.flaggedForReview && (
                                <span style={{ color: "var(--ps-accent)" }}>
                                  {t("mainApp.flaggedLabel")}
                                </span>
                              )}
                            </div>
                            <span
                              className="font-mono text-[11px] tabular-nums"
                              style={{ color: "var(--ps-text-muted)" }}
                            >
                              {`${
                                new Date(card.dueAt).getTime() <= Date.now()
                                  ? t("mainApp.cardDueNow")
                                  : t("mainApp.cardDueIn", {
                                      interval: formatIntervalPreview(new Date(card.dueAt)),
                                    })
                              } · ${
                                card.reps > 0
                                  ? t("mainApp.cardReps", { count: card.reps })
                                  : t("mainApp.cardNew")
                              }`}
                            </span>
                          </div>

                          <div className="mt-2.5 max-w-[70ch] text-[14.5px] leading-relaxed">
                            <RichText text={card.question} revealCloze={isRevealed} />
                          </div>

                          {card.cardType === "mcq" && card.options && (
                            <div className="mt-3 grid max-w-[70ch] grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {card.options.map((opt, idx) => {
                                const isCorrect = idx === card.correctOptionIndex;
                                const isPicked = pickedIdx === idx;
                                const toneClass = !isRevealed
                                  ? "ps-btn-secondary text-left"
                                  : isCorrect
                                    ? "border text-left text-[var(--ps-positive)]"
                                    : isPicked
                                      ? "border text-left text-[var(--ps-negative)]"
                                      : "border opacity-60 text-left";
                                const toneStyle = !isRevealed
                                  ? undefined
                                  : isCorrect
                                    ? {
                                        borderColor:
                                          "color-mix(in srgb, var(--ps-positive) 50%, transparent)",
                                        backgroundColor: "var(--ps-positive-soft)",
                                      }
                                    : isPicked
                                      ? {
                                          borderColor:
                                            "color-mix(in srgb, var(--ps-negative) 50%, transparent)",
                                          backgroundColor: "var(--ps-negative-soft)",
                                        }
                                      : {
                                          borderColor: "var(--ps-hairline)",
                                        };
                                return (
                                  <button
                                    key={idx}
                                    onClick={() => {
                                      if (!isRevealed) {
                                        setRevealedQuickCards((p) => ({
                                          ...p,
                                          [card.id]: Date.now(),
                                        }));
                                        setQuickMcqSelection((p) => ({ ...p, [card.id]: idx }));
                                      }
                                    }}
                                    className={`rounded-lg px-3 py-2 text-xs transition ${toneClass}`}
                                    style={toneStyle}
                                  >
                                    <span className="mr-1.5 font-mono opacity-70">{idx + 1}.</span>
                                    <RichText text={opt} revealCloze />
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {isRevealed && card.explanation && (
                            <div
                              className="mt-2.5 max-w-[70ch] rounded-lg border px-3 py-2 text-xs"
                              style={{
                                borderColor: "var(--ps-hairline)",
                                color: "var(--ps-text-secondary)",
                              }}
                            >
                              <RichText text={card.explanation} revealCloze />
                            </div>
                          )}

                          <div className="mt-3.5 flex flex-wrap gap-2">
                            {!isRevealed ? (
                              <button
                                onClick={() =>
                                  setRevealedQuickCards((p) => ({ ...p, [card.id]: Date.now() }))
                                }
                                className="ps-btn-primary h-7 rounded-md px-3 text-xs font-medium"
                              >
                                {t("overlay.revealAnswer")}
                              </button>
                            ) : (
                              (
                                [
                                  [Rating.Again, "ratings.again"],
                                  [Rating.Hard, "ratings.hard"],
                                  [Rating.Good, "ratings.good"],
                                  [Rating.Easy, "ratings.easy"],
                                ] as [Grade, string][]
                              ).map(([grade, labelKey]) => (
                                <button
                                  key={grade}
                                  onClick={() => void handleQuickFsrsGrade(card, grade)}
                                  className="ps-btn-secondary h-7 rounded-md px-2.5 text-xs"
                                >
                                  {t(labelKey)}
                                </button>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {reviewDueCards.length > 5 && (
                      <div className="px-5 py-3">
                        <PaginationBar
                          totalItems={paginatedDueQueue.totalItems}
                          page={paginatedDueQueue.page}
                          pageSize={paginatedDueQueue.pageSize}
                          onPageChange={paginatedDueQueue.setPage}
                        />
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div
              className={
                activeTab === "learn"
                  ? "mx-auto max-w-6xl px-8 py-7"
                  : "mx-auto max-w-4xl px-10 py-9"
              }
            >
              <Suspense
                fallback={
                  <div
                    className="py-12 text-center text-xs"
                    style={{ color: "var(--ps-text-muted)" }}
                  >
                    {t("mainApp.loadingPage")}
                  </div>
                }
              >
                {activeTab === "learn" ? (
                  <LearnPage
                    courses={courses}
                    decks={decks}
                    selectedDeckId={selectedDeckId}
                    onSelectDeck={setSelectedDeckId}
                    onRefreshAll={refreshData}
                    onOpenOverlayLearn={(id) => void handleOpenOverlayLearn(id)}
                    onNavigateTab={(tab) => setActiveTab(tab)}
                  />
                ) : activeTab === "decks" ? (
                  <DecksPage
                    decks={decks}
                    cards={allCards}
                    selectedDeckId={selectedDeckId}
                    onSelectDeck={setSelectedDeckId}
                    onRefresh={refreshData}
                    onOpenLearn={(dId) => {
                      setSelectedDeckId(dId);
                      setActiveTab("learn");
                    }}
                  />
                ) : activeTab === "audit" ? (
                  <AuditPage
                    decks={decks}
                    selectedDeckId={selectedDeckId}
                    onRefreshDecks={refreshData}
                    onOpenLearn={(dId) => {
                      setSelectedDeckId(dId);
                      setActiveTab("learn");
                    }}
                  />
                ) : activeTab === "dynamicQuiz" ? (
                  <DynamicQuizPage
                    decks={reviewDecks}
                    selectedDeckId={resolveReviewDeckId(selectedDeckId)}
                    onRefreshAll={refreshData}
                  />
                ) : activeTab === "mockExam" ? (
                  <MockExamPage
                    decks={reviewDecks}
                    selectedDeckId={resolveReviewDeckId(selectedDeckId)}
                    onRefreshAll={refreshData}
                  />
                ) : activeTab === "postMatch" ? (
                  <PostMatchPage flaggedCards={reviewFlaggedCards} onRefresh={refreshData} />
                ) : activeTab === "profiles" ? (
                  <ProfilesPage
                    profiles={profiles}
                    overlay={overlay}
                    onRefreshProfiles={refreshProfiles}
                    onOverlayStateChange={setOverlay}
                  />
                ) : (
                  <SettingsPage
                    scrollToSection={settingsScrollTarget}
                    onScrolledToSection={() => setSettingsScrollTarget(null)}
                    runtimeInfo={runtimeInfo}
                    checkingUpdate={checkingUpdate}
                    hasAvailableUpdate={Boolean(availableUpdate)}
                    availableVersion={availableUpdate?.version ?? null}
                    onCheckUpdates={() => void handleManualCheckUpdate()}
                  />
                )}
              </Suspense>
            </div>
          )}
        </main>
      </div>
      <ManualBridgeModal />
      <ClassicStreamProgressPill />
      <OverlayConfigModal
        layoutOverride={activeProfile?.overlayLayout}
        open={showOverlayConfig}
        decks={decks}
        overlayDeckIds={overlayDeckIds}
        overlayStudyMode={overlayStudyMode}
        overlayOrderMode={overlayOrderMode}
        overlayCardFilter={overlayCardFilter}
        overlayTheme={overlayTheme}
        sessionGoal={overlaySessionGoal}
        mixedStaticPerDynamic={mixedRatio}
        onChangeDeckIds={(next) => {
          setOverlayDeckIds(next);
          void saveOverlayDeckIds(next);
        }}
        onChangeStudyMode={(next) => {
          setOverlayStudyMode(next);
          void saveOverlayStudyMode(next);
        }}
        onChangeOrderMode={(next) => {
          setOverlayOrderMode(next);
          void saveOverlayOrderMode(next);
        }}
        onChangeCardFilter={(next) => {
          setOverlayCardFilter(next);
          void saveOverlayCardFilter(next);
        }}
        onChangeTheme={(next) => {
          setOverlayTheme(next);
          void saveOverlayThemeId(next);
        }}
        onChangeSessionGoal={(next) => {
          setOverlaySessionGoal(next);
          void saveOverlaySessionGoal(next);
        }}
        onChangeMixedRatio={(next) => {
          setMixedRatio(next);
          const cur = loadDynamicQuizSettings();
          void saveDynamicQuizSettings({ ...cur, mixedStaticPerDynamic: next });
        }}
        onOpenSettings={(sectionId) => {
          setSettingsScrollTarget(sectionId ?? null);
          setActiveTab("settings");
        }}
        onOpenProfiles={() => setActiveTab("profiles")}
        onClose={() => setShowOverlayConfig(false)}
      />
      {showOnboarding && (
        <OnboardingModal
          onClose={() => setShowOnboarding(false)}
          onLaunchOverlay={() => void handleToggleOverlay()}
          onNavigate={(tab) => setActiveTab(tab)}
          onStartTour={() => {
            skipAutoMainTourRef.current = true;
            startTour("main");
          }}
        />
      )}
      {helpMenuOpen &&
        helpMenuAnchor &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={helpMenuRef}
            role="menu"
            className="fixed z-[9998] w-48 rounded-xl border p-1.5 shadow-xl"
            style={{
              bottom: helpMenuAnchor.bottom,
              left: helpMenuAnchor.left,
              backgroundColor: "var(--ps-card)",
              borderColor: "var(--ps-hairline-strong)",
              color: "var(--ps-text)",
              boxShadow: "0 14px 32px rgba(0, 0, 0, 0.36)",
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setHelpMenuOpen(false);
                startTour("main");
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-[var(--ps-raised)]"
            >
              <Compass className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ps-accent)" }} />
              <span>{t("tour.menu.globalTour")}</span>
            </button>
            {pageTourId && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setHelpMenuOpen(false);
                  startTour(pageTourId);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-[var(--ps-raised)]"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ps-accent)" }} />
                <span>{t("tour.menu.pageTour")}</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setHelpMenuOpen(false);
                setShowOnboarding(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors hover:bg-[var(--ps-raised)]"
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ps-text-muted)" }} />
              <span>{t("tour.menu.quickGuide")}</span>
            </button>
          </div>,
          document.body,
        )}
      {availableUpdate && (
        <UpdateModal
          info={availableUpdate}
          canAutoUpdate={runtimeInfo.canAutoUpdate}
          onClose={() => setAvailableUpdate(null)}
        />
      )}
      {updateCheckNotice && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 rounded-lg border px-3.5 py-2 text-xs shadow-lg"
          style={{
            backgroundColor: "var(--ps-card)",
            borderColor: "var(--ps-hairline-strong)",
            color: "var(--ps-text)",
          }}
        >
          {updateCheckNotice}
        </div>
      )}
      {sessionReport && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-lg border p-3.5 shadow-lg"
          style={{
            backgroundColor: "var(--ps-card)",
            borderColor: "var(--ps-hairline-strong)",
            color: "var(--ps-text)",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--ps-accent)" }}>
              <Gamepad2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
              <span>{t("mainApp.sessionReport.title")}</span>
            </div>
            <button
              type="button"
              onClick={() => setSessionReport(null)}
              aria-label={t("mainApp.sessionReport.dismiss")}
              className="rounded p-0.5 transition hover:opacity-80"
              style={{ color: "var(--ps-text-muted)" }}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
          <p
            className="mt-1.5 text-xs leading-relaxed tabular-nums"
            style={{ color: "var(--ps-text-secondary)" }}
          >
            <GameResult report={sessionReport} />
          </p>
          {sessionReport.wrongCount > 0 && (
            <div className="mt-2.5 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("postMatch");
                  setSessionReport(null);
                }}
                className="rounded-md border px-2.5 py-1 text-[11px] font-medium tabular-nums transition hover:opacity-90"
                style={{
                  borderColor: "var(--ps-accent)",
                  backgroundColor: "var(--ps-accent-soft)",
                  color: "var(--ps-accent)",
                }}
              >
                {t("mainApp.sessionReport.reviewWrong", { wrong: sessionReport.wrongCount })}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ClassicStreamProgressPill() {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [live, setLive] = useState<AiStreamLiveState | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => subscribeAiStreamProgress(setLive), []);

  useEffect(() => {
    if (!live?.active) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - live.startedAt) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [live?.active, live?.startedAt]);

  if (!live?.active) return null;
  return (
    <div
      role="status"
      className="fixed right-5 bottom-5 z-50 flex items-center gap-2 rounded-lg border border-[var(--ps-accent)] bg-[var(--ps-surface)] px-3.5 py-2 font-mono text-xs text-[var(--ps-ink)] shadow-lg"
    >
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
      <span>
        {isEn
          ? `Streaming · ${live.model} · ${live.chars.toLocaleString()} chars${live.reasoningChars > 0 ? ` (+${live.reasoningChars.toLocaleString()} thought)` : ""} · ${elapsedSec}s`
          : `⚡ 流式生成中 · ${live.model} · 已接收 ${live.chars.toLocaleString()} 字${live.reasoningChars > 0 ? `（含思考 ${live.reasoningChars.toLocaleString()} 字）` : ""} · ${elapsedSec}s`}
      </span>
    </div>
  );
}
