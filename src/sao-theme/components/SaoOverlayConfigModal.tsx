import { useTranslation } from "react-i18next";
import type {
  OverlayStudyMode,
  OverlayThemeId,
  SessionGoalValue,
  StudyOrderMode,
} from "../../shared/ipc/overlay";
import type { OverlayStyleMode } from "../../shared/preferences/theme";
import type { DeckRecord } from "../../shared/types";
import { playSaoClick } from "../sound";
import { SaoActionBtn, SaoBadge } from "./SaoPrimitives";
import { SaoSystemAlert } from "./SaoSystemAlert";

interface SaoOverlayConfigModalProps {
  decks: DeckRecord[];
  overlayDeckIds: string[];
  overlayOrderMode: StudyOrderMode;
  overlayStudyMode: OverlayStudyMode;
  overlayTheme: OverlayThemeId;
  overlaySessionGoal: SessionGoalValue;
  overlayStyleMode: OverlayStyleMode;
  onChangeDeckIds: (ids: string[]) => void;
  onChangeOrderMode: (mode: StudyOrderMode) => void;
  onChangeStudyMode: (mode: OverlayStudyMode) => void;
  onChangeOverlayTheme: (theme: OverlayThemeId) => void;
  onChangeSessionGoal: (goal: SessionGoalValue) => void;
  onChangeOverlayStyleMode: (mode: OverlayStyleMode) => void;
  onResetPosition: () => void;
  onClose: () => void;
}

export function SaoOverlayConfigModal({
  decks,
  overlayDeckIds,
  overlayOrderMode,
  overlayStudyMode,
  overlayTheme,
  overlaySessionGoal,
  overlayStyleMode,
  onChangeDeckIds,
  onChangeOrderMode,
  onChangeStudyMode,
  onChangeOverlayTheme,
  onChangeSessionGoal,
  onChangeOverlayStyleMode,
  onResetPosition,
  onClose,
}: SaoOverlayConfigModalProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");

  const toggleDeck = (id: string) => {
    playSaoClick();
    if (overlayDeckIds.includes(id)) {
      onChangeDeckIds(overlayDeckIds.filter((x) => x !== id));
    } else {
      onChangeDeckIds([...overlayDeckIds, id]);
    }
  };

  return (
    <SaoSystemAlert
      title={isEn ? "Overlay Settings" : "悬浮窗配置"}
      subtitle={isEn ? "Changes sync immediately to the floating overlay" : "所有修改实时同步至游戏内悬浮窗"}
      hideConfirm
      cancelLabel={isEn ? "Done" : "完成"}
      onCancel={onClose}
      extraFooter={
        <SaoActionBtn size="sm" onClick={onResetPosition}>
          {isEn ? "Reset Position" : "重置悬浮窗位置"}
        </SaoActionBtn>
      }
    >
      <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
        {/* Overlay Skin Mode */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
            {isEn ? "Overlay Appearance" : "悬浮窗视觉风格"}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["follow", isEn ? "Follow Main UI" : "跟随主界面"],
                ["sao", isEn ? "Sci-Fi Holographic" : "科幻全息"],
                ["classic", isEn ? "Classic" : "经典简约"],
              ] as const
            ).map(([val, lbl]) => (
              <SaoActionBtn
                key={val}
                size="sm"
                variant={overlayStyleMode === val ? "primary" : "default"}
                onClick={() => onChangeOverlayStyleMode(val)}
              >
                {lbl}
              </SaoActionBtn>
            ))}
          </div>
        </div>

        {/* Study Mode */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
            {isEn ? "Study Mode" : "出题学习模式"}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["static", isEn ? "Static FSRS" : "静态卡组"],
                ["mixed", isEn ? "Mixed AI" : "静态+动态混排"],
                ["dynamic", isEn ? "Dynamic AI" : "纯动态变式"],
                ["learn", isEn ? "Micro-Lesson" : "零基础微课"],
              ] as const
            ).map(([val, lbl]) => (
              <SaoActionBtn
                key={val}
                size="sm"
                variant={overlayStudyMode === val ? "primary" : "default"}
                onClick={() => onChangeStudyMode(val)}
              >
                {lbl}
              </SaoActionBtn>
            ))}
          </div>
        </div>

        {/* Layout Form Factor */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
            {isEn ? "Layout Size" : "悬浮窗尺寸形态"}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["compact_card", isEn ? "Compact" : "紧凑卡片"],
                ["wide_banner", isEn ? "Wide Banner" : "宽幅横条"],
                ["narrow_sidebar", isEn ? "Sidebar" : "窄侧栏"],
                ["subtitle_ticker", isEn ? "Subtitle" : "字幕条"],
                ["focus_reading", isEn ? "Focus" : "专注阅读"],
              ] as const
            ).map(([val, lbl]) => (
              <SaoActionBtn
                key={val}
                size="sm"
                variant={overlayTheme === val ? "primary" : "default"}
                onClick={() => onChangeOverlayTheme(val)}
              >
                {lbl}
              </SaoActionBtn>
            ))}
          </div>
        </div>

        {/* Order & Goal */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Queue Order" : "出题顺序"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["smart", isEn ? "Smart Priority" : "智能优先"],
                  ["sequential", isEn ? "Sequential" : "顺序刷题"],
                  ["random", isEn ? "Random" : "随机乱序"],
                ] as const
              ).map(([val, lbl]) => (
                <SaoActionBtn
                  key={val}
                  size="sm"
                  variant={overlayOrderMode === val ? "primary" : "default"}
                  onClick={() => onChangeOrderMode(val)}
                >
                  {lbl}
                </SaoActionBtn>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Session Goal" : "单次目标"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {([0, 10, 20, 30, 50] as SessionGoalValue[]).map((g) => (
                <SaoActionBtn
                  key={g}
                  size="sm"
                  variant={overlaySessionGoal === g ? "primary" : "default"}
                  onClick={() => onChangeSessionGoal(g)}
                >
                  {g === 0 ? (isEn ? "Unlimited" : "不限") : g}
                </SaoActionBtn>
              ))}
            </div>
          </div>
        </div>

        {/* Active Deck Scope */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Deck Scope (empty = all)" : "生效牌组范围（不选则全部）"}
            </span>
            {overlayDeckIds.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeDeckIds([])}
                className="text-[11px] underline"
                style={{ color: "var(--sao-cyan)" }}
              >
                {isEn ? "All" : "全部"}
              </button>
            )}
          </div>
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {decks.map((d) => {
              const selected = overlayDeckIds.includes(d.id);
              return (
                <button key={d.id} type="button" onClick={() => toggleDeck(d.id)}>
                  <SaoBadge tone={selected ? "cyan" : "muted"}>
                    {d.name} ({d.dueCount})
                  </SaoBadge>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </SaoSystemAlert>
  );
}
