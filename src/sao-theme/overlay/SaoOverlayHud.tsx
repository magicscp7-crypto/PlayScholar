import { invoke } from "@tauri-apps/api/core";
import {StudyStrip} from "../../shared/study/Stats";
import {GoalWidget} from "../../shared/goals/GoalWidget";
import {PomodoroPill} from "../../shared/components/PomodoroPill";
import {RewardsDrawer} from "../../shared/gamification/RewardsDrawer";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { GlanceQuestionText } from "../../overlay-window/GlanceQuestionText";
import type { BlitzMicroProbe } from "../../main-window/pipeline/blitzDistiller";
import type { OverlayFontScale } from "../../shared/ipc/overlay";
import { Rating, type Grade } from "../../shared/fsrs/scheduler";
import { optionColumns, type OverlayThemeId } from "../../shared/ipc/overlay";
import type { SaoVariant } from "../../shared/preferences/theme";
import type { CardRecord, CurriculumStepRecord, OverlayRuntimeState } from "../../shared/types";
import {
  SaoCircleConfirmIcon,
  SaoCrossCancelIcon,
  SaoLockShieldIcon,
  SaoReplayFlagIcon,
  SaoSoundMuteIcon,
  SaoSoundWaveIcon,
  SaoUnlockShieldIcon,
} from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm } from "../sound";
import { SaoActionBtn, SaoBadge, SaoHealthBar, SaoOrbButton } from "../components/SaoPrimitives";
import "../sao.css";

interface SaoOverlayHudProps {
  cardRef: RefObject<HTMLDivElement | null>;
  saoVariant: SaoVariant;
  overlayTheme: OverlayThemeId;
  overlay: OverlayRuntimeState;
  activeDeckName: string;
  progressPct: number;
  progressBadgeText: string;
  progressTooltip: string;
  progressCapsuleSubtext: string;
  currentCard: CardRecord | null;
  displayedQuestion?: string;
  displayedOptions?: string[];
  optionOrder: number[];
  selectedOption: number | null;
  focusedIndex?: number;
  revealed: boolean;
  voiceLoopActive: boolean;
  voicePhaseText?: string | null;
  effectivelyUnlocked: boolean;
  // Parity features
  roundCount?:number;
  allowCollapse?: boolean;
  capsuleCollapsed?: boolean;
  onExpandCapsule?: () => void;
  onCollapseCapsule?: () => void;
  shouldHideSupport?: boolean;
  supportRevealed?: boolean;
  onToggleSupport?: () => void;
  peekSource?: boolean;
  peekImgUrl?: string | null;
  onTogglePeekSource?: () => void;
  canUndo?: boolean;
  onUndoReview?: () => void;
  showHotkeySheet?: boolean;
  onToggleHotkeySheet?: () => void;
  hotkeyHints?: {
    flip: string;
    lock: string;
    panic: string;
    undo: string;
    peek: string;
  };
  isTeachStep?: boolean;
  teachStep?: CurriculumStepRecord | null;
  onCompleteTeachStep?: () => void;
  // Focus Burst + Anti-Amnesia + Blitz Micro-Probe
  focusBurstActive?: boolean;
  onToggleFocusBurst?: () => void;
  highContrastBacking?: boolean;
  fontScale?: OverlayFontScale;
  glanceHighlight?: boolean;
  readingAnchorIdx?: number;
  onSelectReadingAnchor?: (idx: number) => void;
  eliminatedIndices?: Set<number>;
  onToggleEliminateOption?: (dispIdx: number) => void;
  activeBlitzProbe?: BlitzMicroProbe | null;
  onAnswerBlitz?: (pickedIdx: 0 | 1) => void;
  activeAudioOnlyMode?: boolean;
  onReplayAudioPrompt?: () => void;
  onSwitchToFullCard?: () => void;
  onStartDrag: (e: React.MouseEvent) => void;
  onGuardClickCapture: (e: React.MouseEvent) => void;
  onToggleLock: () => void;
  onToggleVoice: () => void;
  onPanicHide: () => void;
  onReveal: () => void;
  onSelectOption: (displayIdx: number) => void;
  onGrade: (grade: Grade) => void;
  onToggleFlag: () => void;
}

export function SaoOverlayHud({
  cardRef,
  saoVariant,
  overlayTheme,
  overlay,
  activeDeckName,
  progressPct,
  progressBadgeText,
  progressTooltip,
  progressCapsuleSubtext,
  currentCard,
  displayedQuestion,
  displayedOptions,
  optionOrder,
  selectedOption,
  focusedIndex = 0,
  revealed,
  voiceLoopActive,
  voicePhaseText = null,
  effectivelyUnlocked,
  roundCount=0,
  allowCollapse = false,
  capsuleCollapsed = false,
  onExpandCapsule,
  onCollapseCapsule,
  shouldHideSupport = false,
  supportRevealed = false,
  onToggleSupport,
  peekSource = false,
  peekImgUrl = null,
  onTogglePeekSource,
  canUndo = false,
  onUndoReview,
  showHotkeySheet = false,
  onToggleHotkeySheet,
  hotkeyHints,
  isTeachStep = false,
  teachStep = null,
  onCompleteTeachStep,
  focusBurstActive = false,
  onToggleFocusBurst,
  highContrastBacking = false,
  fontScale = "normal",
  glanceHighlight = true,
  readingAnchorIdx = 0,
  onSelectReadingAnchor,
  eliminatedIndices,
  onToggleEliminateOption,
  activeBlitzProbe = null,
  onAnswerBlitz,
  activeAudioOnlyMode = false,
  onReplayAudioPrompt,
  onSwitchToFullCard,
  onStartDrag,
  onGuardClickCapture,
  onToggleLock,
  onToggleVoice,
  onPanicHide,
  onReveal,
  onSelectOption,
  onGrade,
  onToggleFlag,
}: SaoOverlayHudProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const countdownBadge = overlay.gamepadStudyMode ? (
    <SaoBadge tone="gold" className="shrink-0">
      {overlay.autoPauseRemainingCards > 0 ? (
        <span className="inline-flex items-center gap-1.5">
          <span>
            {t("overlayExtra.timedQuizRemaining", { count: overlay.autoPauseRemainingCards })}
          </span>
          <button
            type="button"
            title={isEn ? "End timed quiz early & resume" : "提前结束本轮定时答题并恢复"}
            className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm opacity-70 transition hover:bg-white/15 hover:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              void invoke("todo_command", { op: "exit", value: {} });
            }}
          >
            ×
          </button>
        </span>
      ) : (
        t("overlayExtra.studyModeBadge")
      )}
    </SaoBadge>
  ) : overlay.activeSafetyTier === "offline_emulator" &&
    overlay.autoPauseCountdownSec !== null ? (
    <SaoBadge tone={overlay.autoPauseCountdownSec <= 15 ? "red" : "cyan"} className="shrink-0">
      ⏱ {Math.floor(overlay.autoPauseCountdownSec / 60)}:
      {String(overlay.autoPauseCountdownSec % 60).padStart(2, "0")}
    </SaoBadge>
  ) : null;

  const widthClass =
    overlayTheme === "wide_banner"
      ? "max-w-[760px]"
      : overlayTheme === "subtitle_ticker"
        ? "max-w-[680px]"
        : overlayTheme === "focus_reading"
          ? "max-w-[540px]"
          : overlayTheme === "narrow_sidebar"
            ? "max-w-[295px]"
            : "max-w-[400px]";

  const isMcq =
    !isTeachStep &&
    currentCard?.cardType === "mcq" &&
    Array.isArray(currentCard.options) &&
    currentCard.options.length > 0;

  // Direct numeric rgba alphas (no CSS calc inside rgba) so WebView2 renders true crystal-clear AR glass,
  // or 92% high-contrast solid dark backing in Focus Burst / High-Contrast mode.
  const useSolidBacking = focusBurstActive || highContrastBacking;
  const rawOpacity = Math.min(1, Math.max(0.15, overlay.opacity ?? 0.68));
  const surfaceAlphaTop = useSolidBacking ? 0.93 : Math.min(0.46, Math.max(0.08, rawOpacity * 0.32));
  const surfaceAlphaBot = useSolidBacking ? 0.95 : Math.min(0.56, Math.max(0.12, rawOpacity * 0.42));
  const tileAlpha = useSolidBacking ? 0.82 : Math.min(0.26, Math.max(0.05, rawOpacity * 0.16));

  const qTextSize = fontScale === "large" ? "text-[15.5px]" : "text-[13px]";
  const optTextSize = fontScale === "large" ? "text-[14px]" : "text-xs";

  const glassStyle = {
    ["--sao-glass-top" as string]: `rgba(6, 16, 34, ${surfaceAlphaTop.toFixed(3)})`,
    ["--sao-glass-bottom" as string]: `rgba(3, 10, 22, ${surfaceAlphaBot.toFixed(3)})`,
    ["--sao-glass-elevated" as string]: `rgba(8, 22, 46, ${tileAlpha.toFixed(3)})`,
    ["--sao-panel-elevated" as string]: `rgba(8, 22, 46, ${tileAlpha.toFixed(3)})`,
  };

  // Collapsed capsule
  if (allowCollapse && capsuleCollapsed && currentCard) {
    return (
      <div
        data-sao-variant={saoVariant}
        style={glassStyle}
        className="sao-overlay-root box-border flex min-h-screen w-full items-start justify-center overflow-hidden p-1.5"
      >
        <div
          ref={cardRef}
          onClickCapture={onGuardClickCapture}
          onMouseDown={onStartDrag}
          className="sao-holo-panel sao-holo-panel--gold relative w-full max-w-[320px]"
        >
          <span className="sao-corner sao-corner--tl" aria-hidden="true" />
          <span className="sao-corner sao-corner--br" aria-hidden="true" />
          <div className="sao-holo-surface flex items-center justify-between gap-2 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="sao-hud-text truncate text-xs font-semibold" style={{ color: "var(--sao-text)" }}>
                {activeDeckName}
              </div>
              <div className="font-mono text-[10px]" style={{ color: "var(--sao-cyan)" }}>
                {progressCapsuleSubtext}
              </div>
            </div>
            {countdownBadge}
            <SaoActionBtn size="sm" variant="primary" onClick={onExpandCapsule}>
              {isEn ? "Expand" : "展开"}
            </SaoActionBtn>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-sao-variant={saoVariant}
      style={{
        ...glassStyle,
        ...(focusBurstActive ? { backgroundColor: "rgba(2, 6, 16, 0.56)" } : {}),
      }}
      className={`sao-overlay-root box-border flex min-h-screen w-full justify-center overflow-hidden p-1.5 ${
        focusBurstActive ? "items-center" : "items-start"
      }`}
    >
      <div
        ref={cardRef}
        data-reading={isTeachStep?"":undefined}
        onClickCapture={onGuardClickCapture}
        className={`sao-holo-panel sao-holo-panel--gold relative w-full ${
          widthClass
        }`}
      >
        <StudyStrip count={roundCount} />
        <span className="sao-corner sao-corner--tl" aria-hidden="true" />
        <span className="sao-corner sao-corner--tr" aria-hidden="true" />
        <span className="sao-corner sao-corner--bl" aria-hidden="true" />
        <span className="sao-corner sao-corner--br" aria-hidden="true" />
        <div className="sao-holo-surface flex w-full flex-col p-3.5">
          {/* Top Floating Holographic Header + Progress Bar */}
          <div className="mb-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div
                onMouseDown={onStartDrag}
                className="flex min-w-0 flex-1 cursor-grab items-center gap-2 active:cursor-grabbing"
              >
                <span className="sao-hud-text truncate text-xs font-semibold tracking-wide" style={{ color: "var(--sao-text)" }}>
                  {activeDeckName}
                </span>
                <span className="shrink-0" title={progressTooltip}>
                  <SaoBadge tone="cyan">{progressBadgeText}</SaoBadge>
                </span>
                {overlay.visible && <><GoalWidget/><PomodoroPill hud/><RewardsDrawer hud/></>}
                {currentCard?.blitzHalfCleared && (
                  <SaoBadge tone="gold" className="shrink-0">
                    {isEn ? "½ Blitz" : "½ 半进度"}
                  </SaoBadge>
                )}
                {voiceLoopActive && voicePhaseText && (
                  <SaoBadge tone="green" className="max-w-[120px] truncate">
                    {voicePhaseText}
                  </SaoBadge>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {countdownBadge}
                {canUndo && onUndoReview && (
                  <SaoActionBtn size="sm" onClick={onUndoReview}>
                    {isEn ? "Undo" : "撤销"}
                  </SaoActionBtn>
                )}
                {onToggleFocusBurst && (
                  <SaoActionBtn
                    size="sm"
                    variant="default"
                    onClick={onToggleFocusBurst}
                    title={isEn ? "Toggle Focus Burst (Alt+F)" : "开关脉冲专注模式 (Alt+F)"}
                  >
                    {focusBurstActive ? (isEn ? "Exit Focus" : "退出专注") : isEn ? "Focus" : "专注"}
                  </SaoActionBtn>
                )}
                {allowCollapse && onCollapseCapsule && (
                  <SaoActionBtn size="sm" onClick={onCollapseCapsule}>
                    {isEn ? "Min" : "折叠"}
                  </SaoActionBtn>
                )}
                {onToggleHotkeySheet && (
                  <SaoOrbButton
                    size={24}
                    active={showHotkeySheet}
                    onClick={onToggleHotkeySheet}
                    title={isEn ? "Hotkey Legend" : "快捷键说明"}
                  >
                    <span className="font-mono text-[10px] font-bold">?</span>
                  </SaoOrbButton>
                )}
                <SaoOrbButton
                  size={24}
                  active={voiceLoopActive}
                  onClick={onToggleVoice}
                  title={isEn ? "Toggle Voice Loop" : "开关语音循环"}
                >
                  {voiceLoopActive ? (
                    <SaoSoundWaveIcon className="h-3.5 w-3.5" />
                  ) : (
                    <SaoSoundMuteIcon className="h-3.5 w-3.5" />
                  )}
                </SaoOrbButton>
                <SaoOrbButton
                  size={24}
                  active={!overlay.clickThrough}
                  onClick={onToggleLock}
                  title={overlay.clickThrough ? (isEn ? "Unlock HUD" : "解锁交互") : isEn ? "Lock Click-Through" : "锁定穿透"}
                >
                  {overlay.clickThrough ? (
                    <SaoLockShieldIcon className="h-3.5 w-3.5" />
                  ) : (
                    <SaoUnlockShieldIcon className="h-3.5 w-3.5" />
                  )}
                </SaoOrbButton>
                {effectivelyUnlocked && (
                  <SaoOrbButton
                    size={24}
                    tone="cancel"
                    onClick={onPanicHide}
                    title={isEn ? "Hide HUD" : "隐藏悬浮窗"}
                  >
                    <SaoCrossCancelIcon className="h-3.5 w-3.5" />
                  </SaoOrbButton>
                )}
              </div>
            </div>
            <SaoHealthBar percent={progressPct} tone="cyan" />
          </div>

          {/* Hotkey Legend Sheet */}
          {showHotkeySheet && hotkeyHints && (
            <div
              className="mb-2.5 grid grid-cols-2 gap-1.5 border p-2 font-mono text-[10px]"
              style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-panel-elevated)", color: "var(--sao-text)" }}
            >
              <div>{isEn ? "Flip" : "翻面"}: {hotkeyHints.flip}</div>
              <div>{isEn ? "Lock" : "穿透"}: {hotkeyHints.lock}</div>
              <div>{isEn ? "Peek" : "原页"}: {hotkeyHints.peek}</div>
              <div>{isEn ? "Undo" : "撤销"}: {hotkeyHints.undo}</div>
              <div>{isEn ? "Panic" : "秒隐"}: {hotkeyHints.panic}</div>
            </div>
          )}

          {/* Micro-Lesson Teach Step Mode */}
          {isTeachStep && teachStep ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5">
                <SaoBadge tone="gold">{isEn ? "MICRO-LESSON" : "微课讲解"}</SaoBadge>
                {teachStep.cognitiveTier && <SaoBadge tone="cyan">{teachStep.cognitiveTier}</SaoBadge>}
              </div>
              {teachStep.hook && (
                <div className="sao-hud-text border-l-2 pl-2 text-xs" style={{ borderColor: "var(--sao-gold-bright)", color: "var(--sao-text-sub)" }}>
                  <RichText text={teachStep.hook} />
                </div>
              )}
              <div
                className="sao-glass-tile sao-hud-text px-3 py-2.5 text-[13px] leading-relaxed"
                style={{ color: "var(--sao-text)" }}
              >
                <RichText text={teachStep.bodyMarkdown || teachStep.analogy || teachStep.title || ""} />
              </div>
              {teachStep.keyTakeaway && (
                <div
                  className="sao-hud-text border-l-2 px-2.5 py-1.5 text-xs"
                  style={{ borderColor: "var(--sao-cyan)", backgroundColor: "var(--sao-cyan-soft)", color: "var(--sao-text)" }}
                >
                  <RichText text={teachStep.keyTakeaway} />
                </div>
              )}
              <div className="flex justify-end pt-1">
                <SaoActionBtn
                  variant="gold"
                  size="sm"
                  onClick={() => {
                    playSaoConfirm();
                    onCompleteTeachStep?.();
                  }}
                >
                  {isEn ? "Got It · Next Step" : "理解了 · 下一节点"}
                </SaoActionBtn>
              </div>
            </div>
          ) : !currentCard ? (
            <div className="py-5 text-center">
              <div className="text-xs font-semibold" style={{ color: "var(--sao-green)" }}>
                {isEn ? "All Done" : "今日已完成"}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "All due cards in this deck are cleared!" : "当前牌组今日到期卡片已全部复习完毕！"}
              </p>
            </div>
          ) : activeAudioOnlyMode ? (
            /* Minimal Audio-Only Listening Strip (keeps eyes 100% on real-time game) */
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SaoBadge tone="cyan">
                    {isEn ? "🎧 AUDIO FOCUS" : "🎧 仅听觉磨耳朵"}
                  </SaoBadge>
                  <span className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                    {isEn ? "Listening without visual clutter" : "纯听觉读题，不占视线"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {onReplayAudioPrompt && (
                    <SaoActionBtn size="sm" variant="primary" onClick={onReplayAudioPrompt}>
                      {isEn ? "Replay" : "重听"}
                    </SaoActionBtn>
                  )}
                  {onSwitchToFullCard && (
                    <SaoActionBtn size="sm" onClick={onSwitchToFullCard}>
                      {isEn ? "Show Card" : "看原题"}
                    </SaoActionBtn>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <SaoActionBtn
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    playSaoClick();
                    onGrade(Rating.Again);
                  }}
                >
                  {isEn ? "Again (Missed)" : "没听懂 / 重来"}
                </SaoActionBtn>
                <SaoActionBtn
                  size="sm"
                  variant="gold"
                  onClick={() => {
                    playSaoConfirm();
                    onGrade(Rating.Good);
                  }}
                >
                  {isEn ? "Got It (Good)" : "听懂了 / 下一题"}
                </SaoActionBtn>
              </div>
            </div>
          ) : activeBlitzProbe && onAnswerBlitz ? (
            /* Ultra-short AI-distilled Blitz 2-Choice Micro-Probe (0.5x Half Progress) */
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <SaoBadge tone="gold">
                    {isEn ? "⚡ BLITZ · ½ PROGRESS" : "⚡ 极速微题 · ½ 半进度"}
                  </SaoBadge>
                  {activeBlitzProbe.zhHint && (
                    <span className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                      {activeBlitzProbe.zhHint}
                    </span>
                  )}
                </div>
                {onSwitchToFullCard && (
                  <SaoActionBtn size="sm" onClick={onSwitchToFullCard}>
                    {isEn ? "Full Q" : "看原题"}
                  </SaoActionBtn>
                )}
              </div>
              <div
                className={`sao-glass-tile sao-hud-text px-3 py-2.5 font-semibold leading-snug ${qTextSize}`}
                style={{ color: "var(--sao-text)" }}
              >
                <GlanceQuestionText
                  text={activeBlitzProbe.prompt}
                  enabled={glanceHighlight}
                  anchorIdx={0}
                  variant="sao"
                />
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {activeBlitzProbe.options.map((opt, idx) => {
                  const picked = idx as 0 | 1;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        playSaoConfirm();
                        onAnswerBlitz(picked);
                      }}
                      className={`flex w-full items-center gap-2 border px-3 py-2 text-left font-medium transition hover:border-[var(--sao-gold-bright)] ${optTextSize}`}
                      style={{
                        borderColor: "var(--sao-cyan)",
                        backgroundColor: "var(--sao-panel-elevated)",
                        color: "var(--sao-text)",
                        clipPath: "polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)",
                      }}
                    >
                      <span className="font-mono font-bold" style={{ color: "var(--sao-gold-bright)" }}>
                        {idx === 0 ? "A" : "B"}
                      </span>
                      <span className="sao-hud-text min-w-0 flex-1">{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Question */}
              <div
                className={`sao-glass-tile sao-hud-text px-3 py-2.5 leading-relaxed ${qTextSize}`}
                style={{ color: "var(--sao-text)" }}
              >
                {currentCard.cardType === "cloze" ? (
                  <RichText text={displayedQuestion ?? currentCard.question} revealCloze={revealed} />
                ) : (
                  <GlanceQuestionText
                    text={displayedQuestion ?? currentCard.question}
                    enabled={glanceHighlight}
                    anchorIdx={readingAnchorIdx}
                    onSelectAnchor={onSelectReadingAnchor}
                    variant="sao"
                  />
                )}
              </div>

              {/* Bilingual support toggle + Peek slide toolbar */}
              {(shouldHideSupport || (currentCard.documentId && currentCard.pageNumber > 0)) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {shouldHideSupport && onToggleSupport && (
                    <SaoActionBtn size="sm" onClick={onToggleSupport}>
                      {supportRevealed ? (isEn ? "Hide Translation" : "隐藏译文") : isEn ? "Show Translation" : "展开译文"}
                    </SaoActionBtn>
                  )}
                  {currentCard.documentId && currentCard.pageNumber > 0 && onTogglePeekSource && (
                    <SaoActionBtn size="sm" variant={peekSource ? "primary" : "default"} onClick={onTogglePeekSource}>
                      {peekSource ? (isEn ? "Hide Slide" : "收起原页") : isEn ? `Slide P.${currentCard.pageNumber}` : `原页 P.${currentCard.pageNumber}`}
                    </SaoActionBtn>
                  )}
                </div>
              )}

              {/* Inline Peek Source Slide Image */}
              {peekSource && peekImgUrl && (
                <div className="overflow-hidden border" style={{ borderColor: "var(--sao-cyan)" }}>
                  <img src={peekImgUrl} alt="Slide source" className="max-h-48 w-full object-contain" />
                </div>
              )}

              {/* MCQ Options */}
              {isMcq && currentCard.options && (
                <div className={`grid gap-1.5 ${optionColumns(overlayTheme)}`}>
                  {optionOrder.map((origIdx, dispIdx) => {
                    const optText = (displayedOptions ?? currentCard.options)?.[origIdx] ?? "";
                    const isSelected = selectedOption === origIdx;
                    const isFocused = !revealed && focusedIndex === dispIdx;
                    const isCorrect = currentCard.correctOptionIndex === origIdx;
                    const isEliminated = !revealed && Boolean(eliminatedIndices?.has(dispIdx));
                    let borderColor = "var(--sao-border)";
                    let bg = "var(--sao-panel-elevated)";
                    let boxShadow: string | undefined;
                    if (revealed) {
                      if (isCorrect) {
                        borderColor = "var(--sao-green)";
                        bg = "var(--sao-green-soft)";
                      } else if (isSelected && !isCorrect) {
                        borderColor = "var(--sao-red)";
                        bg = "var(--sao-red-soft)";
                      }
                    } else if (isFocused || isSelected) {
                      borderColor = "var(--sao-gold-bright)";
                      bg = "rgba(255, 196, 54, 0.24)";
                      boxShadow = "0 0 14px rgba(255, 196, 54, 0.35), inset 0 0 0 1px rgba(255, 196, 54, 0.7)";
                    }
                    return (
                      <button
                        key={dispIdx}
                        type="button"
                        onClick={() => {
                          if (isEliminated) return;
                          playSaoClick();
                          onSelectOption(dispIdx);
                        }}
                        onContextMenu={(e) => {
                          if (revealed || !onToggleEliminateOption) return;
                          e.preventDefault();
                          playSaoClick();
                          onToggleEliminateOption(dispIdx);
                        }}
                        title={!revealed ? (isEn ? "Right-click or press E to cross out" : "右键或按 E 划掉排除项") : undefined}
                        className={`flex w-full items-start gap-2 border px-2.5 py-1.5 text-left transition ${optTextSize} ${
                          isEliminated ? "opacity-40 line-through" : ""
                        }`}
                        style={{
                          borderColor,
                          backgroundColor: bg,
                          boxShadow,
                          color: "var(--sao-text)",
                          clipPath: "polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)",
                        }}
                      >
                        <span
                          className="flex shrink-0 items-center gap-1 font-mono font-bold"
                          style={{ color: isFocused ? "var(--sao-gold-bright)" : "var(--sao-cyan)" }}
                        >
                          {isFocused && <span aria-hidden="true">▶</span>}
                          <span>{String.fromCharCode(65 + dispIdx)}</span>
                        </span>
                        <span className="sao-hud-text min-w-0 flex-1">
                          <RichText text={optText} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Revealed Answer */}
              {revealed && (
                <div
                  className="sao-hud-text border-l-2 px-3 py-2 text-xs leading-relaxed"
                  style={{
                    borderColor: "var(--sao-cyan)",
                    backgroundColor: "var(--sao-cyan-soft)",
                    color: "var(--sao-text)",
                  }}
                >
                  <RichText text={currentCard.clozeAnswer || currentCard.explanation || ""} />
                </div>
              )}

              {/* Footer Controls */}
              {!revealed ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <SaoOrbButton
                    size={30}
                    active={currentCard.flaggedForReview}
                    onClick={onToggleFlag}
                    title={isEn ? "Flag card" : "标红难点"}
                  >
                    <SaoReplayFlagIcon className="h-3.5 w-3.5" />
                  </SaoOrbButton>
                  <SaoActionBtn variant="primary" size="sm" onClick={onReveal} className="flex-1">
                    <SaoCircleConfirmIcon className="h-3.5 w-3.5" />
                    <span>{isEn ? "Reveal Answer" : "展开答案"}</span>
                  </SaoActionBtn>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {(
                    [
                      [Rating.Again, isEn ? "Again" : "重来", "var(--sao-red)", "rgba(255, 86, 112, 0.30)"],
                      [Rating.Hard, isEn ? "Hard" : "困难", "var(--sao-gold-bright)", "rgba(255, 196, 54, 0.28)"],
                      [Rating.Good, isEn ? "Good" : "良好", "var(--sao-cyan)", "rgba(45, 212, 255, 0.30)"],
                      [Rating.Easy, isEn ? "Easy" : "简单", "var(--sao-green)", "rgba(52, 211, 153, 0.30)"],
                    ] as const
                  ).map(([grade, lbl, accentColor, activeBg], idx) => {
                    const isFocused = focusedIndex === idx;
                    return (
                      <button
                        key={grade}
                        type="button"
                        onClick={() => {
                          playSaoConfirm();
                          onGrade(grade);
                        }}
                        className="sao-hud-text flex h-8 items-center justify-center gap-1 border px-2 text-xs font-semibold transition"
                        style={{
                          borderColor: isFocused ? accentColor : "var(--sao-border)",
                          backgroundColor: isFocused ? activeBg : "var(--sao-panel-elevated)",
                          color: isFocused ? "#ffffff" : accentColor,
                          boxShadow: isFocused
                            ? `0 0 14px ${activeBg}, inset 0 0 0 1px ${accentColor}`
                            : "none",
                          transform: isFocused ? "translateY(-1px)" : "none",
                          clipPath:
                            "polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)",
                        }}
                      >
                        {isFocused && <span aria-hidden="true" className="text-[10px]">▶</span>}
                        <span>{lbl}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
