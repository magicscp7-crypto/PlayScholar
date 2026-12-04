import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  ClipboardCheck,
  Eye,
  EyeOff,
  Flag,
  Gamepad2,
  Grid2x2Check,
  Languages,
  LayoutDashboard,
  Lock,
  Moon,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import { RichText } from "../shared/components/RichText";
import { ManualBridgeModal } from "./components/ManualBridgeModal";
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
  listDecks,
  resetStudyProgress,
  submitCardReview,
  subscribeDataChanged,
} from "../shared/ipc/db";
import {
  getOverlayState,
  loadOverlayDeckIds,
  loadOverlayOrderMode,
  loadOverlaySessionGoal,
  loadOverlayStudyMode,
  loadOverlayThemeId,
  resetOverlayPosition,
  saveOverlayDeckIds,
  saveOverlayOrderMode,
  saveOverlaySessionGoal,
  saveOverlayStudyMode,
  saveOverlayThemeId,
  setOverlayClickThrough,
  setOverlayProfile,
  setOverlayVisible,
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
import { OverlayConfigModal } from "./components/OverlayConfigModal";
import { StudyAnalyticsPanel } from "./components/StudyAnalyticsPanel";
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
  type DeckRecord,
  type GameProfileRecord,
  type OverlayRuntimeState,
  type StudyProgressSummary,
  type TodayStats,
} from "../shared/types";

const AuditPage = lazy(() =>
  import("./pages/AuditPage").then((m) => ({ default: m.AuditPage })),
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

type NavTab = "dashboard" | "decks" | "audit" | "dynamicQuiz" | "mockExam" | "postMatch" | "profiles" | "settings";

export function App() {
  const { t, i18n } = useTranslation();

  const [themeSettings, setThemeSettings] = useState<ThemeSettings>(loadThemeSettings);
  const effectiveMode = resolveEffectiveTheme(themeSettings).resolvedMode;
  const [showOnboarding, setShowOnboarding] = useState<boolean>(shouldShowOnboarding);
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [decks, setDecks] = useState<DeckRecord[]>([]);
  const [profiles, setProfiles] = useState<GameProfileRecord[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>("starter_deck");
  const [overlayDeckIds, setOverlayDeckIds] = useState<string[]>(loadOverlayDeckIds);
  const [overlayOrderMode, setOverlayOrderMode] = useState<StudyOrderMode>(loadOverlayOrderMode);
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
      const [d, all, due, flagged, s, p] = await Promise.all([
        listDecks(),
        listCards(),
        listCards({ onlyDue: true }),
        listCards({ onlyFlagged: true }),
        getTodayStats(),
        getStudyProgress(),
      ]);
      setDecks(d);
      setAllCards(all);
      setDueCards(sortDueCardsByExamPriority(due, d));
      setFlaggedCards(flagged);
      setStats(s);
      setProgress(p);
      if (d.length > 0 && !d.some((item) => item.id === selectedDeckId)) {
        setSelectedDeckId(d[0].id);
      } else if (d.length === 0 && selectedDeckId !== "") {
        setSelectedDeckId("");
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
    const startedAt = revealedQuickCards[card.id] ?? Date.now() - 2500;
    const elapsedMs = Math.max(300, Math.min(180_000, Date.now() - startedAt));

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
      mode: "visual",
      profileId: overlay.activeProfileId,
      flagForReview: grade === Rating.Again,
      burySiblings: !(deck?.crunchMode ?? false),
    });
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

  const studyNav: { id: NavTab; icon: typeof LayoutDashboard; label: string; count?: number }[] = [
    { id: "dashboard", icon: LayoutDashboard, label: t("nav.dashboard") },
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
  const masteryPct = Math.round((progress.masteredCards / totalSafe) * 100);
  const historyPoints =
    progress.dailyHistory.length > 0
      ? progress.dailyHistory
      : Array.from({ length: 14 }, (_, i) => ({ date: `${i + 1}`, count: 0 }));
  const maxDailyCount = Math.max(1, ...historyPoints.map((d) => d.count));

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
        data-active={active ? "true" : "false"}
        onClick={() => setActiveTab(item.id)}
        className="ps-nav-item flex h-8 w-full items-center justify-between rounded-md px-2.5 text-[13.5px]"
        style={{
          color: active ? "var(--ps-text)" : "var(--ps-text-secondary)",
          fontWeight: active ? 500 : 400,
        }}
      >
        <span className="flex items-center gap-2.5">
          <Icon
            className="h-4 w-4 shrink-0"
            strokeWidth={1.5}
            style={{ color: active ? "var(--ps-text)" : "var(--ps-text-muted)" }}
          />
          <span>{item.label}</span>
        </span>
        {item.count !== undefined && item.count > 0 && (
          <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
            {item.count}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex h-screen" style={{ backgroundColor: "var(--ps-page)", color: "var(--ps-text)" }}>
      {/* Flat Native Sidebar — 228px, zero boxed cards */}
      <aside className="ps-sidebar flex w-[228px] shrink-0 flex-col">
        <div
          className="flex h-13 items-center px-5"
          style={{ borderBottom: "1px solid var(--ps-hairline)" }}
        >
          <span className="text-[15px] font-semibold tracking-tight">{t("appName")}</span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <div className="mb-1.5 px-2.5 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
            {t("mainApp.navStudyGroup")}
          </div>
          <div className="space-y-0.5">{studyNav.map(renderNavButton)}</div>

          <div className="mb-1.5 mt-6 px-2.5 text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
            {t("mainApp.navSystemGroup")}
          </div>
          <div className="space-y-0.5">{systemNav.map(renderNavButton)}</div>
        </nav>

        {/* Bottom-Left Controls: Compact Overlay Config Trigger + Launcher + Global Preferences */}
        <div
          className="space-y-2 p-3"
          style={{ borderTop: "1px solid var(--ps-hairline)" }}
        >
          <button
            type="button"
            onClick={() => setShowOverlayConfig(true)}
            className="ps-row-hover flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left transition"
            style={{
              borderColor: "var(--ps-hairline)",
              backgroundColor: "var(--ps-card)",
            }}
            title={t("mainApp.overlayConfigTitle")}
          >
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium leading-tight" style={{ color: "var(--ps-text)" }}>
                {t("mainApp.overlayConfigLabel")}
              </div>
              <div
                className="mt-0.5 truncate text-[10.5px] leading-tight"
                style={{ color: "var(--ps-text-muted)" }}
              >
                {(() => {
                  const deckLabel =
                    overlayDeckIds.length === 0
                      ? t("mainApp.allDecks")
                      : overlayDeckIds.length === 1
                        ? decks.find((d) => d.id === overlayDeckIds[0])?.name ?? "1"
                        : t("mainApp.deckCount", { count: overlayDeckIds.length });
                  const modeLabel =
                    overlayStudyMode === "dynamic"
                      ? t("mainApp.modeDynamic")
                      : overlayStudyMode === "mixed"
                        ? t("mainApp.modeMixed")
                        : t("mainApp.modeStatic");
                  return `${deckLabel} / ${modeLabel}`;
                })()}
              </div>
            </div>
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0"
              strokeWidth={1.6}
              style={{ color: "var(--ps-text-muted)" }}
            />
          </button>

          <button
            onClick={() => void handleToggleOverlay()}
            className="ps-btn-primary flex h-9 w-full items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium"
          >
            {overlay.visible ? (
              <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} />
            ) : (
              <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
            )}
            <span>{overlay.visible ? t("overlay.hide") : t("overlay.show")}</span>
          </button>

          {overlay.visible && (
            <button
              onClick={() => void handleToggleLock()}
              className="ps-btn-secondary flex h-8 w-full items-center justify-center gap-1.5 rounded-md px-2.5 text-xs"
              style={{ color: overlay.clickThrough ? "var(--ps-text-secondary)" : "var(--ps-accent)" }}
              title={overlay.clickThrough ? t("mainApp.unlockOverlayHint") : t("mainApp.lockOverlayHint")}
            >
              {overlay.clickThrough ? (
                <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
              ) : (
                <Unlock className="h-3.5 w-3.5" strokeWidth={1.5} />
              )}
              <span>{overlay.clickThrough ? t("mainApp.lockedShort") : t("mainApp.unlockedShort")}</span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={toggleTheme}
              className="ps-btn-secondary flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs"
              style={{ color: "var(--ps-text-secondary)" }}
              title={effectiveMode === "dark" ? t("mainApp.switchToLight") : t("mainApp.switchToDark")}
            >
              {effectiveMode === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                  <span>{t("theme.modeLight")}</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                  <span>{t("theme.modeDark")}</span>
                </>
              )}
            </button>

            <button
              onClick={toggleLanguage}
              className="ps-btn-secondary flex h-8 items-center justify-center gap-1 rounded-md px-2 text-xs"
              style={{ color: "var(--ps-text-secondary)" }}
            >
              <Languages className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              <span>{t("common.language")}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Right Workspace: Minimal Top Header + Flat Canvas */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="flex h-13 shrink-0 items-center justify-between px-8"
          style={{ borderBottom: "1px solid var(--ps-hairline)" }}
        >
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium">{currentTabTitle}</span>
            {activeTab === "dashboard" && (
              <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                {t("mainApp.localFsrsTag")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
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

        <main className="flex-1 overflow-y-auto px-10 py-9">
          <div className="mx-auto max-w-4xl">
            {activeTab === "dashboard" ? (
              <div className="space-y-10">
                {resetNotice && (
                  <div
                    className="border-b pb-3 text-xs"
                    style={{ borderColor: "var(--ps-hairline)", color: "var(--ps-text-secondary)" }}
                  >
                    {resetNotice}
                  </div>
                )}

                {/* 1. Flat 4-Column Ledger Strip (Zero rounded stat boxes) */}
                <section
                  className="grid grid-cols-4 divide-x py-5"
                  style={{
                    borderTop: "1px solid var(--ps-hairline)",
                    borderBottom: "1px solid var(--ps-hairline)",
                    borderColor: "var(--ps-hairline)",
                  }}
                >
                  <div className="pr-6">
                    <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("dashboard.dueNow")}
                    </div>
                    <div className="mt-2 text-[32px] font-medium leading-none tabular-nums">
                      {progress.dueCount}
                    </div>
                  </div>
                  <div className="px-6" style={{ borderColor: "var(--ps-hairline)" }}>
                    <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("dashboard.reviewedToday")}
                    </div>
                    <div
                      className="mt-2 text-[32px] font-medium leading-none tabular-nums"
                      style={{ color: "var(--ps-accent)" }}
                    >
                      {progress.reviewedToday}
                    </div>
                  </div>
                  <div className="px-6" style={{ borderColor: "var(--ps-hairline)" }}>
                    <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.streakLabel")}
                    </div>
                    <div className="mt-2 flex items-baseline gap-1.5">
                      <span className="text-[32px] font-medium leading-none tabular-nums">
                        {progress.streakDays}
                      </span>
                      <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                        {t("mainApp.daysUnit")}
                      </span>
                      <span
                        className="ml-1.5 inline-flex items-center gap-1 self-center rounded px-1.5 py-0.5 text-xs tabular-nums"
                        style={{
                          color:
                            progress.streakFreezes > 0
                              ? "var(--ps-accent)"
                              : "var(--ps-text-muted)",
                          backgroundColor: "var(--ps-raised)",
                        }}
                        title={t("dashboard.streakFreezeTooltip", {
                          count: progress.streakFreezes,
                          max: 2,
                        })}
                      >
                        <Snowflake size={13} strokeWidth={1.75} className="shrink-0" />
                        <span>{progress.streakFreezes}</span>
                      </span>
                    </div>
                  </div>
                  <div className="pl-6" style={{ borderColor: "var(--ps-hairline)" }}>
                    <div className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.accuracyLabel")}
                    </div>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="text-[32px] font-medium leading-none tabular-nums">
                        {progress.totalReviews > 0 ? progress.accuracyPct : "—"}
                      </span>
                      {progress.totalReviews > 0 && (
                        <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                          %
                        </span>
                      )}
                    </div>
                  </div>
                </section>

                {/* 2. Study Progress (Flat editorial section with 14-day chart + deck table + reset) */}
                <section className="space-y-6 pb-8" style={{ borderBottom: "1px solid var(--ps-hairline)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-medium">{t("mainApp.studyProgressTitle")}</h2>
                      <p className="mt-0.5 text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                        {t("mainApp.studyProgressSummary", {
                          pct: masteryPct,
                          mastered: progress.masteredCards,
                          total: progress.totalCards,
                          reviews: progress.totalReviews,
                        })}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {!confirmResetAll ? (
                        <button
                          onClick={() => setConfirmResetAll(true)}
                          className="ps-btn-secondary flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs"
                          style={{ color: "var(--ps-text-secondary)" }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>{t("mainApp.resetProgress")}</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-xs" style={{ color: "var(--ps-negative)" }}>
                            {t("mainApp.confirmResetPrompt")}
                          </span>
                          <button
                            onClick={() => void handleResetAllProgress()}
                            className="h-7 rounded-md px-2.5 text-xs font-medium text-white"
                            style={{ backgroundColor: "var(--ps-negative)" }}
                          >
                            {t("mainApp.confirmResetBtn")}
                          </button>
                          <button
                            onClick={() => setConfirmResetAll(false)}
                            className="ps-btn-secondary h-7 rounded-md px-2 text-xs"
                          >
                            {t("mainApp.cancel")}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Mastery Bar */}
                  <div className="space-y-2">
                    <div
                      className="flex h-1.5 overflow-hidden rounded-full"
                      style={{ backgroundColor: "var(--ps-raised)" }}
                    >
                      <div
                        style={{
                          width: `${(progress.masteredCards / totalSafe) * 100}%`,
                          backgroundColor: "var(--ps-positive)",
                        }}
                      />
                      <div
                        style={{
                          width: `${(progress.learningCards / totalSafe) * 100}%`,
                          backgroundColor: "var(--ps-accent)",
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-6 text-xs tabular-nums" style={{ color: "var(--ps-text-secondary)" }}>
                      <span>
                        {t("dashboard.masteredCards")}{" "}
                        <strong className="font-mono font-medium" style={{ color: "var(--ps-text)" }}>
                          {progress.masteredCards}
                        </strong>
                      </span>
                      <span>
                        {t("dashboard.learningCards")}{" "}
                        <strong className="font-mono font-medium" style={{ color: "var(--ps-text)" }}>
                          {progress.learningCards}
                        </strong>
                      </span>
                      <span>
                        {t("dashboard.newCards")}{" "}
                        <strong className="font-mono font-medium" style={{ color: "var(--ps-text)" }}>
                          {progress.newCards}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Asymmetric Data Row: 14-day Activity Chart + Per-Deck Mastery List */}
                  <div className="grid grid-cols-12 gap-10 pt-2">
                    <div className="col-span-7">
                      <div className="flex items-center justify-between text-xs">
                        <span style={{ color: "var(--ps-text-secondary)" }}>
                          {t("mainApp.history14Days")}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                          {hoveredDayIdx !== null
                            ? `${historyPoints[hoveredDayIdx].date}: ${t("mainApp.reviewCountShort", { count: historyPoints[hoveredDayIdx].count })}`
                            : t("mainApp.peakCount", { count: maxDailyCount })}
                        </span>
                      </div>

                      <div
                        className="relative mt-4 flex h-32 items-end gap-1.5 border-b pb-1"
                        style={{ borderColor: "var(--ps-hairline)" }}
                      >
                        {historyPoints.map((pt, idx) => {
                          const isToday = idx === historyPoints.length - 1;
                          const pct =
                            pt.count > 0 ? Math.max(8, Math.round((pt.count / maxDailyCount) * 100)) : 2;
                          return (
                            <div
                              key={`${pt.date}-${idx}`}
                              onMouseEnter={() => setHoveredDayIdx(idx)}
                              onMouseLeave={() => setHoveredDayIdx(null)}
                              className="flex h-full flex-1 flex-col items-center justify-end"
                            >
                              <div
                                className="w-full rounded-t-[2px] transition-opacity duration-150"
                                style={{
                                  height: `${pct}%`,
                                  backgroundColor:
                                    pt.count === 0
                                      ? "var(--ps-hairline-strong)"
                                      : isToday
                                        ? "var(--ps-accent)"
                                        : "var(--ps-text-secondary)",
                                  opacity:
                                    hoveredDayIdx === null || hoveredDayIdx === idx ? 1 : 0.45,
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                      <div className="mt-1.5 flex justify-between font-mono text-[10px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                        <span>{historyPoints[0]?.date}</span>
                        <span>{historyPoints[6]?.date}</span>
                        <span style={{ color: "var(--ps-text-secondary)" }}>{t("mainApp.today")}</span>
                      </div>
                    </div>

                    <div className="col-span-5">
                      <div className="text-xs" style={{ color: "var(--ps-text-secondary)" }}>
                        {t("mainApp.decksProgressTitle")}
                      </div>
                      <div className="mt-3 divide-y" style={{ borderColor: "var(--ps-hairline)" }}>
                        {decks.map((deck) => {
                          const pct =
                            deck.cardCount > 0
                              ? Math.round((deck.masteredCount / deck.cardCount) * 100)
                              : 0;
                          return (
                            <button
                              key={deck.id}
                              onClick={() => {
                                setSelectedDeckId(deck.id);
                                setActiveTab("decks");
                              }}
                              className="ps-row-hover flex w-full items-center justify-between gap-3 py-2.5 px-1 text-left"
                              style={{ borderColor: "var(--ps-hairline)" }}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-medium">{deck.name}</div>
                                <div
                                  className="mt-1.5 h-1 w-full overflow-hidden rounded-full"
                                  style={{ backgroundColor: "var(--ps-raised)" }}
                                >
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${pct}%`,
                                      backgroundColor:
                                        pct === 100 ? "var(--ps-positive)" : "var(--ps-accent)",
                                    }}
                                  />
                                </div>
                              </div>
                              <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                                <div>{pct}%</div>
                                <div style={{ color: "var(--ps-text-muted)" }}>
                                  {deck.masteredCount}/{deck.cardCount}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. Active Game Preset Inline Switcher (Flat segmented bar, zero cards) */}
                <section className="space-y-3 pb-8" style={{ borderBottom: "1px solid var(--ps-hairline)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-medium">{t("nav.profiles")}</h2>
                    <span className="text-xs" style={{ color: "var(--ps-text-muted)" }}>
                      {t("dashboard.borderlessTip")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {profiles.map((profile) => {
                      const selected = profile.id === overlay.activeProfileId;
                      return (
                        <button
                          key={profile.id}
                          onClick={() => void handleSelectProfile(profile.id, profile.opacity)}
                          className="flex h-9 items-center gap-2 rounded-md border px-3 text-xs transition-colors duration-150"
                          style={{
                            borderColor: selected ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                            backgroundColor: selected ? "var(--ps-raised)" : "transparent",
                            color: selected ? "var(--ps-text)" : "var(--ps-text-secondary)",
                            fontWeight: selected ? 500 : 400,
                          }}
                        >
                          {selected && (
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: "var(--ps-accent)" }}
                            />
                          )}
                          <span>{profile.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 4. 180-Day Heatmap & 14-Day Upcoming Due Forecast */}
                <StudyAnalyticsPanel
                  deckId={selectedDeckId === "all" ? undefined : selectedDeckId}
                  refreshNonce={stats.reviewedToday + stats.totalCards}
                />

                {/* 5. Due Queue as Clean Hairline-Divided Editorial List (Zero card boxes) */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between pb-2">
                    <h2 className="text-sm font-medium">{t("dashboard.fsrsDemoTitle")}</h2>
                    <span className="font-mono text-xs tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                      {t("mainApp.dueQueueCount", { count: dueCards.length })}
                    </span>
                  </div>

                  {dueCards.length === 0 ? (
                    <div
                      className="border-t py-10 text-center text-xs"
                      style={{ borderColor: "var(--ps-hairline)", color: "var(--ps-text-muted)" }}
                    >
                      {t("overlay.allCaughtUp")}
                    </div>
                  ) : (
                    <div
                      className="divide-y border-t border-b"
                      style={{ borderColor: "var(--ps-hairline)" }}
                    >
                      {dueCards.slice(0, 8).map((card) => {
                        const isRevealed = card.id in revealedQuickCards;
                        const pickedIdx = quickMcqSelection[card.id];
                        return (
                          <div
                            key={card.id}
                            className="py-5"
                            style={{ borderColor: "var(--ps-hairline)" }}
                          >
                            <div className="flex items-center justify-between gap-3 text-xs">
                              <div className="flex items-center gap-2" style={{ color: "var(--ps-text-muted)" }}>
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
                                          borderColor: "color-mix(in srgb, var(--ps-positive) 50%, transparent)",
                                          backgroundColor: "var(--ps-positive-soft)",
                                        }
                                      : isPicked
                                        ? {
                                            borderColor: "color-mix(in srgb, var(--ps-negative) 50%, transparent)",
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
                                          setRevealedQuickCards((p) => ({ ...p, [card.id]: Date.now() }));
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
                                  className="ps-btn-primary h-7 rounded-md px-3 text-xs"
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
                    </div>
                  )}
                </section>
              </div>
            ) : (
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
                {activeTab === "decks" ? (
                  <DecksPage
                    decks={decks}
                    cards={allCards}
                    selectedDeckId={selectedDeckId}
                    onSelectDeck={setSelectedDeckId}
                    onRefresh={refreshData}
                  />
                ) : activeTab === "audit" ? (
                  <AuditPage
                    decks={decks}
                    selectedDeckId={selectedDeckId}
                    onRefreshDecks={refreshData}
                  />
                ) : activeTab === "dynamicQuiz" ? (
                  <DynamicQuizPage
                    decks={decks}
                    selectedDeckId={selectedDeckId}
                    onRefreshAll={refreshData}
                  />
                ) : activeTab === "mockExam" ? (
                  <MockExamPage
                    decks={decks}
                    selectedDeckId={selectedDeckId}
                    onRefreshAll={refreshData}
                  />
                ) : activeTab === "postMatch" ? (
                  <PostMatchPage flaggedCards={flaggedCards} onRefresh={refreshData} />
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
                  />
                )}
              </Suspense>
            )}
          </div>
        </main>
      </div>
      <ManualBridgeModal />
      <OverlayConfigModal
        open={showOverlayConfig}
        decks={decks}
        overlayDeckIds={overlayDeckIds}
        overlayStudyMode={overlayStudyMode}
        overlayOrderMode={overlayOrderMode}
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
        />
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
            {t("mainApp.sessionReport.summary", {
              game: sessionReport.displayName,
              min: sessionReport.durationMin,
              total: sessionReport.reviewedCount,
              acc: sessionReport.accuracyPct,
            })}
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
