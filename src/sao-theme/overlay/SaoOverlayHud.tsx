import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { Rating, type Grade } from "../../shared/fsrs/scheduler";
import type { OverlayThemeId } from "../../shared/ipc/overlay";
import type { SaoVariant } from "../../shared/preferences/theme";
import type { CardRecord, OverlayRuntimeState } from "../../shared/types";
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
  reviewedToday: number;
  dueCount: number;
  currentCard: CardRecord | null;
  optionOrder: number[];
  selectedOption: number | null;
  revealed: boolean;
  voiceLoopActive: boolean;
  effectivelyUnlocked: boolean;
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
  reviewedToday,
  dueCount,
  currentCard,
  optionOrder,
  selectedOption,
  revealed,
  voiceLoopActive,
  effectivelyUnlocked,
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
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const widthClass =
    overlayTheme === "wide_banner"
      ? "max-w-[760px]"
      : overlayTheme === "subtitle_ticker"
        ? "max-w-[680px]"
        : overlayTheme === "focus_reading"
          ? "max-w-[540px]"
          : overlayTheme === "narrow_sidebar"
            ? "max-w-[300px]"
            : "max-w-[408px]";

  const isMcq = currentCard?.cardType === "mcq" && Array.isArray(currentCard.options) && currentCard.options.length > 0;

  return (
    <div
      data-sao-variant={saoVariant}
      className="sao-overlay-root box-border flex min-h-screen w-full items-start justify-center overflow-hidden p-1.5"
    >
      <div
        ref={cardRef}
        onClickCapture={onGuardClickCapture}
        className={`sao-holo-panel sao-holo-panel--gold relative w-full ${widthClass}`}
        style={{
          opacity: Math.min(1, Math.max(0.35, overlay.opacity ?? 0.88)),
        }}
      >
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
              <span className="truncate text-xs font-semibold tracking-wide" style={{ color: "var(--sao-text)" }}>
                {activeDeckName}
              </span>
              <SaoBadge tone="cyan" className="shrink-0">
                {reviewedToday}/{reviewedToday + dueCount}
              </SaoBadge>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {effectivelyUnlocked && (
                <SaoBadge tone="gold">{isEn ? "UNLOCKED" : "已解锁"}</SaoBadge>
              )}
              <SaoOrbButton
                size={26}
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
                size={26}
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
                  size={26}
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

        {/* Card Body */}
        {!currentCard ? (
          <div className="py-5 text-center">
            <div className="text-xs font-semibold" style={{ color: "var(--sao-green)" }}>
              {isEn ? "All Done" : "今日已完成"}
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--sao-text-sub)" }}>
              {isEn ? "All due cards in this deck are cleared!" : "当前牌组今日到期卡片已全部复习完毕！"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Question */}
            <div
              className="sao-glass-tile px-3 py-2.5 text-[13px] leading-relaxed"
              style={{ color: "var(--sao-text)" }}
            >
              <RichText text={currentCard.question} revealCloze={revealed} />
            </div>

            {/* MCQ Options */}
            {isMcq && currentCard.options && (
              <div className="space-y-1.5">
                {optionOrder.map((origIdx, dispIdx) => {
                  const optText = currentCard.options?.[origIdx] ?? "";
                  const isSelected = selectedOption === dispIdx;
                  const isCorrect = currentCard.correctOptionIndex === origIdx;
                  let borderColor = "var(--sao-border)";
                  let bg = "var(--sao-panel-elevated)";
                  if (revealed) {
                    if (isCorrect) {
                      borderColor = "var(--sao-green)";
                      bg = "var(--sao-green-soft)";
                    } else if (isSelected && !isCorrect) {
                      borderColor = "var(--sao-red)";
                      bg = "var(--sao-red-soft)";
                    }
                  } else if (isSelected) {
                    borderColor = "var(--sao-gold-bright)";
                    bg = "var(--sao-gold-soft)";
                  }
                  return (
                    <button
                      key={dispIdx}
                      type="button"
                      onClick={() => {
                        playSaoClick();
                        onSelectOption(dispIdx);
                      }}
                      className="flex w-full items-start gap-2 border px-2.5 py-1.5 text-left text-xs transition"
                      style={{
                        borderColor,
                        backgroundColor: bg,
                        color: "var(--sao-text)",
                        clipPath: "polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px)",
                      }}
                    >
                      <span className="font-mono font-bold" style={{ color: "var(--sao-cyan)" }}>
                        {String.fromCharCode(65 + dispIdx)}
                      </span>
                      <span className="min-w-0 flex-1">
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
                className="border-l-2 px-3 py-2 text-xs leading-relaxed"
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
                    [Rating.Again, isEn ? "Again" : "重来", "danger"],
                    [Rating.Hard, isEn ? "Hard" : "困难", "default"],
                    [Rating.Good, isEn ? "Good" : "良好", "primary"],
                    [Rating.Easy, isEn ? "Easy" : "简单", "gold"],
                  ] as const
                ).map(([grade, lbl, variant]) => (
                  <SaoActionBtn
                    key={grade}
                    size="sm"
                    variant={variant}
                    onClick={() => {
                      playSaoConfirm();
                      onGrade(grade);
                    }}
                  >
                    {lbl}
                  </SaoActionBtn>
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
