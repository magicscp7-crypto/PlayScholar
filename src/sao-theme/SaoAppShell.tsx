import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { NavTab } from "../main-window/tour/tourTypes";
import type { Grade } from "../shared/fsrs/scheduler";
import type {
  OverlayStudyMode,
  OverlayThemeId,
  SessionGoalValue,
  StudyOrderMode,
} from "../shared/ipc/overlay";
import type { OverlayStyleMode, ThemeSettings } from "../shared/preferences/theme";
import type {
  CardRecord,
  CourseRecord,
  DeckRecord,
  GameProfileRecord,
  OverlayRuntimeState,
  StudyProgressSummary,
  TodayStats,
} from "../shared/types";
import type { AppRuntimeInfo, AvailableUpdateInfo } from "../shared/updater/appUpdater";
import { SaoOrbNav } from "./components/SaoOrbNav";
import { SaoOverlayConfigModal } from "./components/SaoOverlayConfigModal";
import { SaoStatusBar } from "./components/SaoStatusBar";
import { SaoUpdateModal } from "./components/SaoUpdateModal";
import { SaoDashboardPage } from "./pages/SaoDashboardPage";
import "./sao.css";

const SaoLearnPage = lazy(() =>
  import("./pages/SaoLearnPage").then((m) => ({ default: m.SaoLearnPage })),
);
const SaoDecksPage = lazy(() =>
  import("./pages/SaoDecksPage").then((m) => ({ default: m.SaoDecksPage })),
);
const SaoAuditPage = lazy(() =>
  import("./pages/SaoAuditPage").then((m) => ({ default: m.SaoAuditPage })),
);
const SaoDynamicQuizPage = lazy(() =>
  import("./pages/SaoDynamicQuizPage").then((m) => ({ default: m.SaoDynamicQuizPage })),
);
const SaoMockExamPage = lazy(() =>
  import("./pages/SaoMockExamPage").then((m) => ({ default: m.SaoMockExamPage })),
);
const SaoPostMatchPage = lazy(() =>
  import("./pages/SaoPostMatchPage").then((m) => ({ default: m.SaoPostMatchPage })),
);
const SaoProfilesPage = lazy(() =>
  import("./pages/SaoProfilesPage").then((m) => ({ default: m.SaoProfilesPage })),
);
const SaoSettingsPage = lazy(() =>
  import("./pages/SaoSettingsPage").then((m) => ({ default: m.SaoSettingsPage })),
);

export interface SaoAppShellProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  themeSettings: ThemeSettings;
  onUpdateTheme: (next: ThemeSettings) => void;
  onToggleLanguage: () => void;
  runtimeInfo: AppRuntimeInfo;
  availableUpdate: AvailableUpdateInfo | null;
  checkingUpdate: boolean;
  updateCheckNotice: string | null;
  onCheckUpdates: () => void;
  onCloseUpdateModal: () => void;
  courses: CourseRecord[];
  decks: DeckRecord[];
  allCards: CardRecord[];
  dueCards: CardRecord[];
  flaggedCards: CardRecord[];
  profiles: GameProfileRecord[];
  stats: TodayStats;
  progress: StudyProgressSummary;
  overlay: OverlayRuntimeState;
  selectedDeckId: string;
  setSelectedDeckId: (id: string) => void;
  overlayDeckIds: string[];
  overlayOrderMode: StudyOrderMode;
  overlayStudyMode: OverlayStudyMode;
  overlayTheme: OverlayThemeId;
  overlaySessionGoal: SessionGoalValue;
  onChangeOverlayDeckIds: (ids: string[]) => void;
  onChangeOverlayOrderMode: (mode: StudyOrderMode) => void;
  onChangeOverlayStudyMode: (mode: OverlayStudyMode) => void;
  onChangeOverlayTheme: (theme: OverlayThemeId) => void;
  onChangeOverlaySessionGoal: (goal: SessionGoalValue) => void;
  onToggleOverlay: () => void;
  onToggleLock: () => void;
  onResetOverlayPos: () => void;
  onOverlayChanged: (next: OverlayRuntimeState) => void;
  onStartCourseReview: (course: CourseRecord) => void;
  onOpenOverlayLearn: (deckOrCourseId: string) => void;
  onQuickGrade: (card: CardRecord, grade: Grade) => Promise<void>;
  onDataChanged: () => void;
  onProfilesChanged: () => void;
}

export function SaoAppShell(props: SaoAppShellProps) {
  const { t } = useTranslation();
  const [showOverlayConfig, setShowOverlayConfig] = useState(false);

  const pendingLessons = props.courses.reduce(
    (acc, c) => acc + Math.max(0, c.lessonCount - c.completedLessonCount),
    0,
  );

  const tabLabelMap: Record<NavTab, string> = {
    dashboard: t("nav.dashboard"),
    learn: t("nav.learn"),
    decks: t("nav.decks"),
    audit: t("nav.audit"),
    dynamicQuiz: t("nav.dynamicQuiz"),
    mockExam: t("nav.mockExam"),
    postMatch: t("nav.postMatch"),
    profiles: t("nav.profiles"),
    settings: t("nav.settings"),
  };

  return (
    <div
      data-sao-variant={props.themeSettings.saoVariant}
      className="sao-root relative flex h-screen w-screen gap-3 overflow-hidden p-3"
    >
      {/* 3D Perspective Holographic Stage Floor + Slowly Rotating Orbital Rings */}
      <div className="sao-stage-floor" aria-hidden="true">
        <svg
          className="absolute top-1/2 left-1/2 h-[880px] w-[880px] -translate-x-1/2 -translate-y-1/2 opacity-80"
          viewBox="0 0 800 800"
          fill="none"
        >
          <g className="sao-orbit-cw">
            <circle
              cx="400"
              cy="400"
              r="340"
              stroke="var(--sao-ring-line)"
              strokeWidth="1"
              strokeDasharray="18 10 4 10"
            />
            <circle
              cx="400"
              cy="400"
              r="285"
              stroke="var(--sao-ring-amber)"
              strokeWidth="1"
              strokeDasharray="2 16"
            />
          </g>
          <g className="sao-orbit-ccw">
            <circle
              cx="400"
              cy="400"
              r="220"
              stroke="var(--sao-ring-line)"
              strokeWidth="1"
              strokeDasharray="48 18 8 18"
            />
          </g>
        </svg>
      </div>

      {/* Left Detached Floating Glass Dock */}
      <SaoOrbNav
        activeTab={props.activeTab}
        onSelectTab={props.setActiveTab}
        counts={{
          pendingLessons,
          totalCards: props.stats.totalCards,
          flaggedCount: props.stats.flaggedCount,
        }}
        overlayVisible={props.overlay.visible}
        overlayClickThrough={props.overlay.clickThrough}
        onToggleOverlay={props.onToggleOverlay}
        onToggleLock={props.onToggleLock}
        onOpenOverlayConfig={() => setShowOverlayConfig(true)}
      />

      {/* Right Main Holographic Stage */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-3">
        <SaoStatusBar
          activeTabLabel={tabLabelMap[props.activeTab] ?? t("appName")}
          progress={props.progress}
          runtimeInfo={props.runtimeInfo}
          saoVariant={props.themeSettings.saoVariant}
          saoSoundEnabled={props.themeSettings.saoSoundEnabled}
          onToggleVariant={() =>
            props.onUpdateTheme({
              ...props.themeSettings,
              saoVariant: props.themeSettings.saoVariant === "ordinal" ? "aincrad" : "ordinal",
            })
          }
          onToggleSound={() =>
            props.onUpdateTheme({
              ...props.themeSettings,
              saoSoundEnabled: !props.themeSettings.saoSoundEnabled,
            })
          }
          onToggleLanguage={props.onToggleLanguage}
        />

        <main className="flex-1 overflow-y-auto px-2 py-1">
          {props.activeTab === "dashboard" ? (
            <SaoDashboardPage
              courses={props.courses}
              decks={props.decks}
              dueCards={props.dueCards}
              progress={props.progress}
              overlay={props.overlay}
              onToggleOverlay={props.onToggleOverlay}
              onNavigateTab={props.setActiveTab}
              onStartCourseReview={props.onStartCourseReview}
              onOpenOverlayLearn={props.onOpenOverlayLearn}
              onQuickGrade={props.onQuickGrade}
            />
          ) : (
            <Suspense
              fallback={
                <div className="py-12 text-center font-mono text-xs" style={{ color: "var(--sao-cyan)" }}>
                  SYNCHRONIZING NEURAL MODULE...
                </div>
              }
            >
              {props.activeTab === "learn" ? (
                <SaoLearnPage
                  courses={props.courses}
                  decks={props.decks}
                  selectedDeckId={props.selectedDeckId}
                  onSelectDeckId={props.setSelectedDeckId}
                  onOpenOverlayLearn={props.onOpenOverlayLearn}
                  onDataChanged={props.onDataChanged}
                />
              ) : props.activeTab === "decks" ? (
                <SaoDecksPage
                  decks={props.decks}
                  cards={props.allCards}
                  selectedDeckId={props.selectedDeckId}
                  onSelectDeckId={props.setSelectedDeckId}
                  onDataChanged={props.onDataChanged}
                />
              ) : props.activeTab === "audit" ? (
                <SaoAuditPage
                  decks={props.decks}
                  selectedDeckId={props.selectedDeckId}
                  onSelectDeckId={props.setSelectedDeckId}
                  onOpenAiSettings={() => props.setActiveTab("settings")}
                />
              ) : props.activeTab === "dynamicQuiz" ? (
                <SaoDynamicQuizPage
                  decks={props.decks}
                  selectedDeckId={props.selectedDeckId}
                  onSelectDeckId={props.setSelectedDeckId}
                  onOpenDynamicSettings={() => props.setActiveTab("settings")}
                />
              ) : props.activeTab === "mockExam" ? (
                <SaoMockExamPage
                  decks={props.decks}
                  cards={props.allCards}
                  selectedDeckId={props.selectedDeckId}
                  onSelectDeckId={props.setSelectedDeckId}
                />
              ) : props.activeTab === "postMatch" ? (
                <SaoPostMatchPage
                  flaggedCards={props.flaggedCards}
                  decks={props.decks}
                  onQuickGrade={props.onQuickGrade}
                  onDataChanged={props.onDataChanged}
                />
              ) : props.activeTab === "profiles" ? (
                <SaoProfilesPage
                  profiles={props.profiles}
                  overlay={props.overlay}
                  onOverlayChanged={props.onOverlayChanged}
                  onProfilesChanged={props.onProfilesChanged}
                />
              ) : (
                <SaoSettingsPage
                  runtimeInfo={props.runtimeInfo}
                  checkingUpdate={props.checkingUpdate}
                  hasAvailableUpdate={Boolean(props.availableUpdate)}
                  availableVersion={props.availableUpdate?.version ?? null}
                  onCheckUpdates={props.onCheckUpdates}
                />
              )}
            </Suspense>
          )}
        </main>
      </div>

      {/* SAO Overlay Config Modal */}
      {showOverlayConfig && (
        <SaoOverlayConfigModal
          decks={props.decks}
          overlayDeckIds={props.overlayDeckIds}
          overlayOrderMode={props.overlayOrderMode}
          overlayStudyMode={props.overlayStudyMode}
          overlayTheme={props.overlayTheme}
          overlaySessionGoal={props.overlaySessionGoal}
          overlayStyleMode={props.themeSettings.overlayStyleMode}
          onChangeDeckIds={props.onChangeOverlayDeckIds}
          onChangeOrderMode={props.onChangeOverlayOrderMode}
          onChangeStudyMode={props.onChangeOverlayStudyMode}
          onChangeOverlayTheme={props.onChangeOverlayTheme}
          onChangeSessionGoal={props.onChangeOverlaySessionGoal}
          onChangeOverlayStyleMode={(mode: OverlayStyleMode) =>
            props.onUpdateTheme({ ...props.themeSettings, overlayStyleMode: mode })
          }
          onResetPosition={props.onResetOverlayPos}
          onClose={() => setShowOverlayConfig(false)}
        />
      )}

      {/* SAO System Update Modal */}
      {props.availableUpdate && (
        <SaoUpdateModal
          info={props.availableUpdate}
          canAutoUpdate={props.runtimeInfo.canAutoUpdate}
          onClose={props.onCloseUpdateModal}
        />
      )}

      {/* Status Toast */}
      {props.updateCheckNotice && (
        <div
          role="status"
          className="sao-holo-panel fixed right-5 bottom-5 z-50 px-4 py-2.5 font-mono text-xs"
          style={{ color: "var(--sao-cyan)" }}
        >
          {props.updateCheckNotice}
        </div>
      )}
    </div>
  );
}
