import { GameResult } from "../shared/study/Stats";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  subscribeAiStreamProgress,
  type AiStreamLiveState,
} from "../shared/ai/llmClient";
import {
  clearLearnJobError,
  getLearnJobState,
  subscribeLearnJob,
  type LearnJobState,
} from "../shared/stores/learnJobStore";
import {
  isValidBridgeClipboardJson,
  registerManualBridgeHandler,
  type ManualBridgeRequest,
} from "../main-window/pipeline/manualBridge";
import type { NavTab } from "../main-window/tour/tourTypes";
import type { Grade } from "../shared/fsrs/scheduler";
import type { GameSessionReport } from "../shared/ipc/feedback";
import type {
  OverlayStudyMode,
  OverlayThemeId,
  SessionGoalValue,
  StudyOrderMode,
} from "../shared/ipc/overlay";
import type { OverlayStyleMode, ThemeSettings } from "../shared/preferences/theme";
import {
  loadManualBridgePrefs,
  saveManualBridgePrefs,
  type ManualBridgePrefs,
} from "../shared/preferences/manualBridgePrefs";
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
import { SaoActionBtn, SaoBadge } from "./components/SaoPrimitives";
import { SaoStatusBar } from "./components/SaoStatusBar";
import { SaoSystemAlert } from "./components/SaoSystemAlert";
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
  overlayCardFilter: "all" | "mcq" | "cloze";
  overlayStudyMode: OverlayStudyMode;
  overlayTheme: OverlayThemeId;
  overlaySessionGoal: SessionGoalValue;
  onChangeOverlayDeckIds: (ids: string[]) => void;
  onChangeOverlayOrderMode: (mode: StudyOrderMode) => void;
  onChangeOverlayCardFilter: (filter: "all" | "mcq" | "cloze") => void;
  onChangeOverlayStudyMode: (mode: OverlayStudyMode) => void;
  onChangeOverlayTheme: (theme: OverlayThemeId) => void;
  onChangeOverlaySessionGoal: (goal: SessionGoalValue) => void;
  onToggleOverlay: () => void;
  onToggleLock: () => void;
  onResetOverlayPos: () => void;
  onOverlayChanged: (next: OverlayRuntimeState) => void;
  onStartCourseReview: (course: CourseRecord) => void;
  onStartToday: () => void;
  onOpenOverlayLearn: (deckOrCourseId: string) => void;
  onQuickGrade: (card: CardRecord, grade: Grade) => Promise<void>;
  onDataChanged: () => void;
  onProfilesChanged: () => void;
  sessionReport?: GameSessionReport | null;
  onDismissSessionReport?: () => void;
}

export function SaoAppShell(props: SaoAppShellProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [showOverlayConfig, setShowOverlayConfig] = useState(false);

  // Independent Holographic Manual Bridge Modal state
  const [bridgeReq, setBridgeReq] = useState<ManualBridgeRequest | null>(null);
  const [bridgeInput, setBridgeInput] = useState("");
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeCopied, setBridgeCopied] = useState(false);
  const [bridgeAutoStatus, setBridgeAutoStatus] = useState<string | null>(null);
  const [bridgePrefs, setBridgePrefs] = useState<ManualBridgePrefs>(() => loadManualBridgePrefs());
  const lastCopiedPromptRef = useRef<string>("");
  const bridgeResolveRef = useRef<{
    resolve: (val: string) => void;
    reject: (err: Error) => void;
  } | null>(null);

  useEffect(() => {
    const onPrefs = () => setBridgePrefs(loadManualBridgePrefs());
    window.addEventListener("playscholar:manual-bridge-prefs", onPrefs);
    return () => window.removeEventListener("playscholar:manual-bridge-prefs", onPrefs);
  }, []);

  const updateBridgePrefs = (patch: Partial<ManualBridgePrefs>) => {
    const saved = saveManualBridgePrefs({ ...loadManualBridgePrefs(), ...patch });
    setBridgePrefs(saved);
  };

  useEffect(() => {
    registerManualBridgeHandler((req) => {
      return new Promise<string>((resolve, reject) => {
        bridgeResolveRef.current = { resolve, reject };
        setBridgeReq(req);
        setBridgeInput("");
        setBridgeError(null);
        setBridgeCopied(false);
        setBridgeAutoStatus(null);
      });
    });
    return () => {
      registerManualBridgeHandler(null);
      if (bridgeResolveRef.current) {
        bridgeResolveRef.current.reject(new Error("Manual bridge closed"));
        bridgeResolveRef.current = null;
      }
    };
  }, []);

  // Auto-copy prompt whenever a new batch opens (including immediately after advancing from previous batch)
  useEffect(() => {
    if (!bridgeReq) return;
    const latestPrefs = loadManualBridgePrefs();
    setBridgePrefs(latestPrefs);
    if (!latestPrefs.autoCopyPrompt) return;
    void navigator.clipboard
      ?.writeText(bridgeReq.promptText)
      .then(() => {
        lastCopiedPromptRef.current = bridgeReq.promptText;
        setBridgeCopied(true);
        setBridgeAutoStatus(
          isEn
            ? "Prompt auto-copied to clipboard — paste into your AI now!"
            : "已自动复制本批提示词，直接切去外部 AI 粘贴即可！",
        );
      })
      .catch(() => {});
  }, [bridgeReq, isEn]);

  // Auto-read clipboard JSON when user switches back to PlayScholar window
  useEffect(() => {
    if (!bridgeReq || !bridgePrefs.autoReadClipboardJson) return;
    const tryAutoFill = () => {
      if (bridgeInput.trim().length > 0) return;
      void navigator.clipboard
        ?.readText()
        .then((clip) => {
          const trimmed = (clip ?? "").trim();
          if (
            isValidBridgeClipboardJson(
              trimmed,
              bridgeReq.promptText,
              lastCopiedPromptRef.current,
              bridgeReq.validate,
            )
          ) {
            setBridgeInput(trimmed);
            setBridgeError(null);
            setBridgeAutoStatus(
              isEn
                ? "Auto-filled JSON from clipboard — click Submit!"
                : "已自动填入剪贴板 JSON，核对后直接点提交即可！",
            );
          }
        })
        .catch(() => {});
    };
    window.addEventListener("focus", tryAutoFill);
    return () => window.removeEventListener("focus", tryAutoFill);
  }, [bridgeReq, bridgePrefs.autoReadClipboardJson, bridgeInput, isEn]);

  const handleBridgeCancel = () => {
    const pending = bridgeResolveRef.current;
    bridgeResolveRef.current = null;
    setBridgeReq(null);
    setBridgeError(null);
    if (pending) pending.reject(new Error(isEn ? "Manual bridge cancelled" : "用户取消了手动桥接"));
  };

  const handleBridgeSubmit = () => {
    const trimmed = bridgeInput.trim();
    if (!trimmed) {
      setBridgeError(isEn ? "Please paste the AI JSON response first." : "请先粘贴 AI 返回的 JSON 内容。");
      return;
    }
    if (bridgeReq?.validate) {
      try {
        bridgeReq.validate(trimmed);
      } catch (err) {
        setBridgeError(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    const pending = bridgeResolveRef.current;
    bridgeResolveRef.current = null;
    setBridgeReq(null);
    setBridgeError(null);
    if (pending) pending.resolve(trimmed);
  };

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
          overview={props.activeTab === "dashboard"}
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
              profiles={props.profiles}
              courses={props.courses}
              decks={props.decks}
              dueCards={props.dueCards}
              progress={props.progress}
              overlay={props.overlay}
              onToggleOverlay={props.onToggleOverlay}
              onNavigateTab={props.setActiveTab}
              onStartCourseReview={props.onStartCourseReview}
              onStartToday={props.onStartToday}
              onOpenOverlayLearn={props.onOpenOverlayLearn}
              onQuickGrade={props.onQuickGrade}
              onDataChanged={props.onDataChanged}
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
                  onOpenLearn={(deckId) => {
                    props.setSelectedDeckId(deckId);
                    props.setActiveTab("learn");
                  }}
                  onDataChanged={props.onDataChanged}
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
                  globalLayout={props.overlayTheme}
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
          layoutOverride={props.profiles.find((p) => p.id === props.overlay.activeProfileId)?.overlayLayout}
          decks={props.decks}
          overlayDeckIds={props.overlayDeckIds}
          overlayOrderMode={props.overlayOrderMode}
          overlayCardFilter={props.overlayCardFilter}
          overlayStudyMode={props.overlayStudyMode}
          overlayTheme={props.overlayTheme}
          overlaySessionGoal={props.overlaySessionGoal}
          overlayStyleMode={props.themeSettings.overlayStyleMode}
          onChangeDeckIds={props.onChangeOverlayDeckIds}
          onChangeOrderMode={props.onChangeOverlayOrderMode}
          onChangeCardFilter={props.onChangeOverlayCardFilter}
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

      {/* SAO Manual AI Bridge Modal */}
      {bridgeReq && (
        <SaoSystemAlert
          title={bridgeReq.title || (isEn ? "Manual AI Bridge" : "手动 AI 桥接")}
          subtitle={
            isEn
              ? "Copy the prompt below to any external AI (ChatGPT / Claude / DeepSeek), then paste the JSON reply back."
              : "复制下方提示词发给任意外部 AI（ChatGPT / Claude / DeepSeek 网页端），再将返回的 JSON 粘贴回来。"
          }
          onCancel={handleBridgeCancel}
          onConfirm={handleBridgeSubmit}
          cancelLabel={isEn ? "Cancel" : "取消"}
          confirmLabel={isEn ? "Validate & Submit JSON" : "校验并提交 JSON"}
        >
          <div className="space-y-3">
            {/* Courseware & Page Range Guidance Banner */}
            {(() => {
              const detectedPages = Array.from(
                bridgeReq.promptText.matchAll(/===\s*第\s*(\d+)\s*页/g),
              ).map((m) => Number(m[1]));
              const fallbackRange =
                detectedPages.length > 0
                  ? Math.min(...detectedPages) === Math.max(...detectedPages)
                    ? `第 ${Math.min(...detectedPages)} 页`
                    : `第 ${Math.min(...detectedPages)}–${Math.max(...detectedPages)} 页`
                  : undefined;
              const pageRange = bridgeReq.pageRange || fallbackRange;
              const sourceFile = bridgeReq.sourceFile;
              if (!sourceFile && !pageRange && !bridgeReq.hasImages) return null;
              return (
                <div
                  className="sao-glass-tile flex flex-wrap items-center gap-x-4 gap-y-1.5 border-l-2 p-3 text-xs"
                  style={{ borderColor: "var(--sao-gold-bright)" }}
                >
                  {sourceFile && (
                    <div className="flex items-center gap-1.5">
                      <span style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Upload courseware:" : "请上传课件:"}
                      </span>
                      <SaoBadge tone="gold">{sourceFile}</SaoBadge>
                    </div>
                  )}
                  {pageRange && (
                    <div className="flex items-center gap-1.5">
                      <span style={{ color: "var(--sao-text-sub)" }}>
                        {isEn ? "Page range:" : "当前页码范围:"}
                      </span>
                      <SaoBadge tone="cyan">{pageRange}</SaoBadge>
                    </div>
                  )}
                  {bridgeReq.hasImages && (
                    <span className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                      {isEn
                        ? "This batch includes slide visuals — attach the PDF/images when sending to AI."
                        : "本批含图表/原页图，发送提示词时请同步附上对应 PDF 课件。"}
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Auto-Copy & Auto-Read Clipboard Toggles + Status Banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex cursor-pointer items-center gap-1.5" style={{ color: "var(--sao-text)" }}>
                  <input
                    type="checkbox"
                    checked={bridgePrefs.autoCopyPrompt}
                    onChange={(e) => updateBridgePrefs({ autoCopyPrompt: e.target.checked })}
                  />
                  <span>{isEn ? "Auto-copy prompt" : "进入下批自动复制提示词"}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5" style={{ color: "var(--sao-text)" }}>
                  <input
                    type="checkbox"
                    checked={bridgePrefs.autoReadClipboardJson}
                    onChange={(e) => updateBridgePrefs({ autoReadClipboardJson: e.target.checked })}
                  />
                  <span>{isEn ? "Auto-read clipboard JSON" : "切回自动填入剪贴板 JSON"}</span>
                </label>
              </div>
              {bridgeAutoStatus && <SaoBadge tone="green">✓ {bridgeAutoStatus}</SaoBadge>}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: "var(--sao-cyan)" }}>
                {isEn ? "1. Copy Prompt" : "1. 复制提示词"}
              </span>
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(bridgeReq.promptText);
                    lastCopiedPromptRef.current = bridgeReq.promptText;
                    setBridgeCopied(true);
                    setBridgeAutoStatus(
                      isEn ? "Prompt copied!" : "已复制本批提示词！",
                    );
                    window.setTimeout(() => setBridgeCopied(false), 2000);
                  } catch {
                    setBridgeError(isEn ? "Clipboard copy failed" : "复制失败，请手动全选复制");
                  }
                }}
              >
                {bridgeCopied ? (isEn ? "Copied!" : "已复制！") : isEn ? "Copy Prompt" : "一键复制提示词"}
              </SaoActionBtn>
            </div>
            <textarea
              readOnly
              rows={5}
              value={bridgeReq.promptText}
              className="sao-field w-full p-2.5 font-mono text-[11px]"
            />

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: "var(--sao-cyan)" }}>
                  {isEn ? "2. Paste AI JSON Response" : "2. 粘贴外部 AI 返回的 JSON"}
                </span>
                {bridgeError && <SaoBadge tone="red">{bridgeError}</SaoBadge>}
              </div>
              <textarea
                rows={6}
                value={bridgeInput}
                onChange={(e) => {
                  setBridgeInput(e.target.value);
                  setBridgeError(null);
                }}
                placeholder={isEn ? "Paste ```json ... ``` response here..." : "将外部 AI 返回的 JSON 代码块粘贴到此处..."}
                className="sao-field w-full p-2.5 font-mono text-[11px]"
              />
            </div>
          </div>
        </SaoSystemAlert>
      )}

      {/* Floating Notification Stack (true fixed container, never affects flex layout) */}
      <div
        className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col items-end gap-2.5"
        style={{ position: "fixed" }}
      >
        {/* Post-Match Game Session Report Toast */}
        {props.sessionReport && (
          <div
            role="status"
            className="sao-holo-panel sao-holo-panel--gold pointer-events-auto w-80 max-w-[calc(100vw-2rem)]"
          >
            <span className="sao-corner sao-corner--tl" aria-hidden="true" />
            <span className="sao-corner sao-corner--br" aria-hidden="true" />
            <div className="sao-holo-surface space-y-2 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold" style={{ color: "var(--sao-gold-bright)" }}>
                  {t("mainApp.sessionReport.title")}
                </span>
                <button
                  type="button"
                  onClick={props.onDismissSessionReport}
                  className="px-1 text-xs hover:opacity-80"
                  style={{ color: "var(--sao-text-muted)" }}
                >
                  ✕
                </button>
              </div>
              <p className="leading-relaxed" style={{ color: "var(--sao-text)" }}>
                <GameResult report={props.sessionReport} />
              </p>
              {props.sessionReport.wrongCount > 0 && (
                <div className="flex justify-end">
                  <SaoActionBtn
                    size="sm"
                    variant="gold"
                    onClick={() => {
                      props.setActiveTab("postMatch");
                      props.onDismissSessionReport?.();
                    }}
                  >
                    {t("mainApp.sessionReport.reviewWrong", { wrong: props.sessionReport.wrongCount })}
                  </SaoActionBtn>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Isolated Live SSE Streaming Progress Pill (never re-renders SaoAppShell) */}
        <SaoStreamProgressToast />

        {/* Status Toast */}
        {props.updateCheckNotice && (
          <div
            role="status"
            className="sao-holo-panel pointer-events-auto max-w-[calc(100vw-2rem)]"
          >
            <div
              className="sao-holo-surface px-3.5 py-2 font-mono text-xs"
              style={{ color: "var(--sao-cyan)" }}
            >
              {props.updateCheckNotice}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SaoStreamProgressToast() {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [streamLive, setStreamLive] = useState<AiStreamLiveState | null>(null);
  const [learnJob, setLearnJob] = useState<LearnJobState>(() => getLearnJobState());
  const [streamElapsedSec, setStreamElapsedSec] = useState(0);

  useEffect(() => subscribeAiStreamProgress(setStreamLive), []);
  useEffect(() => subscribeLearnJob(setLearnJob), []);

  useEffect(() => {
    if (!streamLive?.active) {
      setStreamElapsedSec(0);
      return;
    }
    const tick = () =>
      setStreamElapsedSec(Math.max(0, Math.floor((Date.now() - streamLive.startedAt) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [streamLive?.active, streamLive?.startedAt]);

  const showStream = Boolean(streamLive?.active);
  const showJobBusy = !showStream && Boolean(learnJob.running && learnJob.busyMsg);
  const showJobError = Boolean(learnJob.errorMsg);
  if (!showStream && !showJobBusy && !showJobError) return null;

  return (
    <div className="pointer-events-auto flex max-w-[min(460px,calc(100vw-2rem))] flex-col items-end gap-2">
      {showJobError && (
        <div
          role="alert"
          className="flex w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 font-mono text-xs shadow-lg backdrop-blur-md"
          style={{
            borderColor: "var(--sao-red)",
            backgroundColor: "var(--sao-glass-dock)",
            color: "var(--sao-red)",
          }}
        >
          <span className="shrink-0 font-bold">⚠</span>
          <span className="min-w-0 flex-1 break-words leading-relaxed">{learnJob.errorMsg}</span>
          <button
            type="button"
            onClick={() => clearLearnJobError()}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] opacity-80 transition hover:opacity-100"
            style={{ border: "1px solid currentColor" }}
          >
            {isEn ? "Close" : "关闭"}
          </button>
        </div>
      )}

      {showStream && streamLive && (
        <div
          role="status"
          className="flex max-w-full items-center gap-2 rounded-lg border px-3.5 py-2 font-mono text-xs shadow-lg backdrop-blur-md"
          style={{
            borderColor: "var(--sao-border-strong)",
            backgroundColor: "var(--sao-glass-dock)",
            color: "var(--sao-cyan)",
          }}
        >
          <span
            className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
            style={{ backgroundColor: "var(--sao-green)" }}
          />
          <span className="truncate">
            {isEn
              ? `Streaming · ${streamLive.model} · ${streamLive.chars.toLocaleString()} chars${streamLive.reasoningChars > 0 ? ` (+${streamLive.reasoningChars.toLocaleString()} thought)` : ""} · ${streamElapsedSec}s`
              : `⚡ 流式生成中 · ${streamLive.model} · 已接收 ${streamLive.chars.toLocaleString()} 字${streamLive.reasoningChars > 0 ? `（含思考 ${streamLive.reasoningChars.toLocaleString()} 字）` : ""} · ${streamElapsedSec}s`}
          </span>
        </div>
      )}

      {showJobBusy && (
        <div
          role="status"
          className="flex max-w-full items-center gap-2 rounded-lg border px-3.5 py-2 font-mono text-xs shadow-lg backdrop-blur-md"
          style={{
            borderColor: "var(--sao-border-strong)",
            backgroundColor: "var(--sao-glass-dock)",
            color: "var(--sao-cyan)",
          }}
        >
          <span
            className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
            style={{ backgroundColor: "var(--sao-gold-bright)" }}
          />
          <span className="truncate">
            {learnJob.busyMsg}
            {learnJob.batchProgress
              ? ` (${learnJob.batchProgress.done}/${learnJob.batchProgress.total})`
              : ""}
          </span>
        </div>
      )}
    </div>
  );
}
