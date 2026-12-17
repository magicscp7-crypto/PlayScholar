import { LayoutScope } from "../../shared/components/ProfileLayoutField";
import { GoalWidgetSetting } from "../../shared/goals/GoalWidget";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  OVERLAY_THEME_PRESETS,
  loadOverlayCurriculumPrefs,
  loadOverlayFocusPrefs,
  saveOverlayCurriculumPrefs,
  saveOverlayFocusPrefs,
  type OverlayCurriculumPrefs,
  type OverlayFocusPrefs,
  type OverlayRealtimeForm,
  type OverlayStudyMode,
  type OverlayThemeId,
  type SessionGoalValue,
  type StudyOrderMode,
} from "../../shared/ipc/overlay";
import {
  loadDynamicQuizSettings,
  saveDynamicQuizSettings,
} from "../../shared/ipc/dynamic";
import type { OverlayStyleMode } from "../../shared/preferences/theme";
import type { CardFilter, DeckRecord } from "../../shared/types";
import { parseVocabDeckConfig } from "../../shared/vocab/vocabMeta";
import { playSaoClick } from "../sound";
import { SaoActionBtn, SaoBadge } from "./SaoPrimitives";
import { SaoSystemAlert } from "./SaoSystemAlert";

interface SaoOverlayConfigModalProps {
  decks: DeckRecord[];
  overlayDeckIds: string[];
  overlayOrderMode: StudyOrderMode;
  overlayCardFilter: CardFilter;
  overlayStudyMode: OverlayStudyMode;
  layoutOverride?: OverlayThemeId | null;
  overlayTheme: OverlayThemeId;
  overlaySessionGoal: SessionGoalValue;
  overlayStyleMode: OverlayStyleMode;
  onChangeDeckIds: (ids: string[]) => void;
  onChangeOrderMode: (mode: StudyOrderMode) => void;
  onChangeCardFilter: (filter: CardFilter) => void;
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
  overlayCardFilter,
  overlayStudyMode,
  layoutOverride,
  overlayTheme,
  overlaySessionGoal,
  overlayStyleMode,
  onChangeDeckIds,
  onChangeOrderMode,
  onChangeCardFilter,
  onChangeStudyMode,
  onChangeOverlayTheme,
  onChangeSessionGoal,
  onChangeOverlayStyleMode,
  onResetPosition,
  onClose,
}: SaoOverlayConfigModalProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [currPrefs, setCurrPrefs] = useState<OverlayCurriculumPrefs>(() => loadOverlayCurriculumPrefs());
  const [focusPrefs, setFocusPrefs] = useState<OverlayFocusPrefs>(() => loadOverlayFocusPrefs());
  const updateFocusPref = <K extends keyof OverlayFocusPrefs>(
    key: K,
    val: OverlayFocusPrefs[K],
  ) => {
    const next = { ...focusPrefs, [key]: val };
    setFocusPrefs(next);
    void saveOverlayFocusPrefs(next);
  };
  const [mixedRatio, setMixedRatio] = useState<number>(() => loadDynamicQuizSettings().mixedStaticPerDynamic);

  const updateCurrPrefs = (patch: Partial<OverlayCurriculumPrefs>) => {
    const next = { ...currPrefs, ...patch };
    setCurrPrefs(next);
    void saveOverlayCurriculumPrefs(next);
  };

  const sortedDecks = useMemo(() => {
    const earliestByCourse = new Map<string, string>();
    for (const d of decks) {
      const key = d.courseId || d.id;
      const prev = earliestByCourse.get(key);
      if (!prev || d.createdAt < prev) {
        earliestByCourse.set(key, d.createdAt);
      }
    }
    return [...decks].sort((a, b) => {
      const courseA = a.courseId || a.id;
      const courseB = b.courseId || b.id;
      if (courseA !== courseB) {
        const dateA = earliestByCourse.get(courseA) ?? a.createdAt;
        const dateB = earliestByCourse.get(courseB) ?? b.createdAt;
        const dateCmp = dateA.localeCompare(dateB);
        if (dateCmp !== 0) return dateCmp;
        return courseA.localeCompare(courseB);
      }
      const kindRankA = a.deckKind === "learn" ? 1 : 0;
      const kindRankB = b.deckKind === "learn" ? 1 : 0;
      if (kindRankA !== kindRankB) return kindRankA - kindRankB;
      const createdCmp = a.createdAt.localeCompare(b.createdAt);
      if (createdCmp !== 0) return createdCmp;
      return a.id.localeCompare(b.id);
    });
  }, [decks]);

  const toggleDeck = (id: string) => {
    playSaoClick();
    const exists = overlayDeckIds.includes(id);
    const next = exists ? overlayDeckIds.filter((x) => x !== id) : [...overlayDeckIds, id];
    onChangeDeckIds(next);

    const selectedDecks = decks.filter((d) => next.includes(d.id));
    if (selectedDecks.length === 0) return;

    const hasLearn = selectedDecks.some((d) => d.deckKind === "learn");
    const hasReview = selectedDecks.some((d) => d.deckKind !== "learn");

    if (hasLearn && !hasReview) {
      if (overlayStudyMode !== "learn") onChangeStudyMode("learn");
    } else if (hasReview && !hasLearn) {
      if (overlayStudyMode === "learn") onChangeStudyMode("static");
    } else if (hasLearn && hasReview) {
      if (overlayStudyMode === "static" || overlayStudyMode === "learn") {
        onChangeStudyMode("mixed");
      }
    }
  };

  const handleStudyModeChange = (mode: OverlayStudyMode) => {
    onChangeStudyMode(mode);
    if (overlayDeckIds.length === 0) return;

    const selectedDecks = decks.filter((d) => overlayDeckIds.includes(d.id));
    if (selectedDecks.length === 0) return;

    if (mode === "learn") {
      const hasLearnSelected = selectedDecks.some((d) => d.deckKind === "learn");
      if (!hasLearnSelected) {
        const mappedLearnIds = Array.from(
          new Set(
            selectedDecks
              .map(
                (revDeck) =>
                  decks.find(
                    (l) => l.courseId && l.courseId === revDeck.courseId && l.deckKind === "learn",
                  )?.id,
              )
              .filter((x): x is string => Boolean(x)),
          ),
        );
        onChangeDeckIds(mappedLearnIds);
      }
    } else if (mode === "static" || mode === "dynamic") {
      const allLearnSelected = selectedDecks.every((d) => d.deckKind === "learn");
      if (allLearnSelected) {
        const mappedReviewIds = Array.from(
          new Set(
            selectedDecks
              .map(
                (learnDeck) =>
                  decks.find(
                    (r) =>
                      r.courseId && r.courseId === learnDeck.courseId && r.deckKind !== "learn",
                  )?.id,
              )
              .filter((x): x is string => Boolean(x)),
          ),
        );
        onChangeDeckIds(mappedReviewIds);
      }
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
                onClick={() => handleStudyModeChange(val)}
              >
                {lbl}
              </SaoActionBtn>
            ))}
          </div>

          {overlayStudyMode === "mixed" && (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
              <span>{isEn ? `Static per 1 Dynamic: ${mixedRatio}` : `每 ${mixedRatio} 道静态卡插入 1 道动态变式`}</span>
              <input
                type="range"
                min={1}
                max={8}
                value={mixedRatio}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setMixedRatio(val);
                  const current = loadDynamicQuizSettings();
                  void saveDynamicQuizSettings({ ...current, mixedStaticPerDynamic: val });
                }}
                className="w-28"
              />
              <label className="flex cursor-pointer items-center gap-1.5" style={{ color: "var(--sao-text)" }}>
                <input
                  type="checkbox"
                  checked={currPrefs.includeLearnInMixed}
                  onChange={(e) => updateCurrPrefs({ includeLearnInMixed: e.target.checked })}
                />
                <span>{isEn ? "Include micro-lessons in mixed" : "混排穿插零基础微课"}</span>
              </label>
            </div>
          )}
        </div>

        {/* Layout Form Factor */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
            {t("profilesPage.overlayLayoutTitle")}
          </div>
          <LayoutScope override={layoutOverride} />
          <div className="flex flex-wrap gap-2">
            {OVERLAY_THEME_PRESETS.map(({ id, widthPx }) => (
              <SaoActionBtn
                key={id}
                size="sm"
                variant={overlayTheme === id ? "primary" : "default"}
                onClick={() => onChangeOverlayTheme(id)}
              >
                {t(`overlayConfig.presets.${id}.name`)} · {widthPx}px
              </SaoActionBtn>
            ))}
          </div>
        </div>

        {/* Card Type Filter */}
        {overlayStudyMode !== "learn" && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Card Type" : "刷题题型"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", isEn ? "All Types" : "全部题型"],
                  ["mcq", isEn ? "MCQ Only" : "仅选择题"],
                  ["cloze", isEn ? "Cloze Only" : "仅挖空卡"],
                ] as [CardFilter, string][]
              ).map(([val, lbl]) => (
                <SaoActionBtn
                  key={val}
                  size="sm"
                  variant={overlayCardFilter === val ? "primary" : "default"}
                  onClick={() => onChangeCardFilter(val)}
                >
                  {lbl}
                </SaoActionBtn>
              ))}
            </div>
          </div>
        )}

        {/* Real-Time Focus & Dual-Form Strategy */}
        <div
          className="space-y-2.5 border-t pt-3"
          style={{ borderColor: "var(--sao-border)" }}
        >
          <div className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
            {isEn
              ? "Real-Time Anti-Distraction & English Focus"
              : "实时游戏防分心与双形态策略"}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                [
                  "full",
                  isEn ? "Full Card" : "完整真题",
                  isEn
                    ? "Always show full 4-option MCQ / Cloze cards during gameplay."
                    : "局内始终显示原版完整 4 选 1 / 填空题。",
                ],
                [
                  "blitz",
                  isEn ? "⚡ Blitz 2-Choice (½)" : "⚡ AI 极速微题 (2选1 · ½进度)",
                  isEn
                    ? "Show AI-distilled <=10-word 2-choice micro-probes in active play (0.5x FSRS progress)."
                    : "操作期显示 ≤10 词英文 + 2 选 1 极速微题（答对按 0.5× 排期并记 ½ 半进度；未蒸馏卡自动显示原题）。",
                ],
                [
                  "audio_only",
                  isEn ? "Audio Focus" : "仅听觉磨耳朵",
                  isEn
                    ? "Collapse card into a minimal audio strip and auto-read the core English question."
                    : "局内自动收折为极简音频条并轻声朗读核心英文问句，彻底解放眼睛（随时可点「看原题」）。",
                ],
              ] as [OverlayRealtimeForm, string, string][]
            ).map(([val, lbl, tip]) => (
              <SaoActionBtn
                key={val}
                size="sm"
                variant={focusPrefs.realtimeForm === val ? "gold" : "default"}
                onClick={() => updateFocusPref("realtimeForm", val)}
                title={tip}
              >
                {lbl}
              </SaoActionBtn>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {focusPrefs.realtimeForm !== "full" && (
              <SaoActionBtn
                size="sm"
                variant={focusPrefs.autoSwitchFullOnBreak ? "primary" : "default"}
                onClick={() =>
                  updateFocusPref("autoSwitchFullOnBreak", !focusPrefs.autoSwitchFullOnBreak)
                }
                title={
                  isEn
                    ? "Automatically switch back to full 4-option exam cards during pauses, turn-based play, or safe breaks."
                    : "当进入自动暂停、回合制、死亡/匹配空档或解锁悬浮窗时，自动切回完整 4 选 1 真题拿全额进度。"
                }
              >
                {isEn ? "Full Card on Safe Break" : "空档/暂停自动切完整题"}
              </SaoActionBtn>
            )}
            <SaoActionBtn
              size="sm"
              variant={focusPrefs.focusBurstEnabled ? "primary" : "default"}
              onClick={() => updateFocusPref("focusBurstEnabled", !focusPrefs.focusBurstEnabled)}
              title={
                isEn
                  ? "Center the card with 92% solid dark backing and a soft full-screen dimmer during auto-pause or Alt+F."
                  : "单机自动暂停、手柄专注态或按 Alt+F 时，居中显示 92% 实底卡片并附带全屏微压暗遮罩。"
              }
            >
              {isEn ? "Focus Burst Dimmer (Alt+F)" : "脉冲专注暗幕 (Alt+F)"}
            </SaoActionBtn>
            <SaoActionBtn
              size="sm"
              variant={focusPrefs.focusContrast ? "primary" : "default"}
              onClick={() => updateFocusPref("focusContrast", !focusPrefs.focusContrast)}
              title={
                isEn
                  ? "Keep 92% solid dark card backing even outside Focus Burst to block busy game backgrounds."
                  : "平时挂在角落边玩边看时也常驻 92% 深色实底，彻底隔绝花哨的游戏画面干扰。"
              }
            >
              {isEn ? "92% Solid Dark Backing" : "92% 高对比深色实底"}
            </SaoActionBtn>
            <SaoActionBtn
              size="sm"
              variant={focusPrefs.fontScale === "large" ? "primary" : "default"}
              onClick={() =>
                updateFocusPref("fontScale", focusPrefs.fontScale === "large" ? "normal" : "large")
              }
              title={
                isEn
                  ? "Enlarge question (15.5px) and option (14px) fonts for easier glancing."
                  : "放大悬浮窗题干（15.5px）与选项（14px）字号，降低余光扫读疲劳。"
              }
            >
              {isEn ? "Large Reading Font" : "大字护眼模式"}
            </SaoActionBtn>
            <SaoActionBtn
              size="sm"
              variant={focusPrefs.glanceHighlight ? "primary" : "default"}
              onClick={() => updateFocusPref("glanceHighlight", !focusPrefs.glanceHighlight)}
              title={
                isEn
                  ? "Dim scenario context, bold the core question, highlight NOT/EXCEPT trap words, and click sentences to set reading anchors."
                  : "自动降暗情景铺垫、加粗核心问句、醒目标注 NOT/EXCEPT 陷阱词，并支持点击句子设置青色阅读锚点。"
              }
            >
              {isEn ? "English Trap & Anchor Highlight" : "英语题眼高亮 + 逐句锚点"}
            </SaoActionBtn>
            <SaoActionBtn
              size="sm"
              variant={focusPrefs.autoReadQuestion ? "primary" : "default"}
              onClick={() => updateFocusPref("autoReadQuestion", !focusPrefs.autoReadQuestion)}
              title={
                isEn
                  ? "Read the core English question aloud once on each new card (auto-yields if Voice Loop is active)."
                  : "每次切到新题自动轻声朗读一遍英文核心问句（若已开启语音循环则自动让位不叠音）。"
              }
            >
              {isEn ? "Auto-Read Core Question" : "切题自动轻声读问句"}
            </SaoActionBtn>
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
              <GoalWidgetSetting />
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

        {/* Active Deck Scope — Distinguishing Review vs Learn (初学 vs 复习) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium" style={{ color: "var(--sao-text)" }}>
              {isEn ? "Deck Scope (empty = all)" : "生效牌组范围（不选则全部）"}
            </span>
            {overlayDeckIds.length > 0 ? (
              <button
                type="button"
                onClick={() => onChangeDeckIds([])}
                className="text-[11px] underline"
                style={{ color: "var(--sao-cyan)" }}
              >
                {isEn ? "Use All" : "全部"}
              </button>
            ) : (
              <span className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                {isEn ? "All active" : "当前全部生效"}
              </span>
            )}
          </div>
          <div
            className="max-h-44 space-y-1.5 overflow-y-auto border p-2"
            style={{ borderColor: "var(--sao-border)", backgroundColor: "var(--sao-panel-elevated)" }}
          >
            {sortedDecks.map((d) => {
              const selected = overlayDeckIds.includes(d.id);
              const isLearn = d.deckKind === "learn";
              const isVocab = d.learningMode === "vocab";
              const vocabCfg = isVocab ? parseVocabDeckConfig(d.vocabConfigJson) : null;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleDeck(d.id)}
                  className="flex w-full items-center justify-between gap-2 border px-2.5 py-2 text-left text-xs transition"
                  style={{
                    borderColor: selected ? "var(--sao-cyan)" : "var(--sao-border)",
                    backgroundColor: selected ? "var(--sao-cyan-soft)" : "transparent",
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center border font-mono text-[10px]"
                      style={{
                        borderColor: selected ? "var(--sao-cyan)" : "var(--sao-border)",
                        backgroundColor: selected ? "var(--sao-cyan)" : "transparent",
                        color: selected ? "#04101d" : "transparent",
                      }}
                    >
                      ✓
                    </span>
                    <SaoBadge
                      tone={isVocab ? "green" : isLearn ? "gold" : "cyan"}
                      className="shrink-0"
                    >
                      {isVocab
                        ? `${isEn ? "Vocab" : "词书"} · ${(vocabCfg?.targetLang ?? "en").toUpperCase()}`
                        : isLearn
                          ? t("overlayConfig.learnBadge", { defaultValue: isEn ? "Learn" : "初学" })
                          : t("overlayConfig.reviewBadge", { defaultValue: isEn ? "Review" : "复习" })}
                    </SaoBadge>
                    <span className="truncate font-medium" style={{ color: "var(--sao-text)" }}>
                      {d.name}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums" style={{ color: "var(--sao-text-sub)" }}>
                    {isVocab
                      ? `${vocabCfg?.dailyNewLimit ?? 20}/${isEn ? "day" : "日"} · ${d.cardCount}${isEn ? "w" : "词"}`
                      : isLearn
                        ? t("overlayConfig.lessonProgress", {
                            completed: d.completedLessonCount ?? 0,
                            total: d.lessonCount ?? 0,
                            defaultValue: `${d.completedLessonCount ?? 0}/${d.lessonCount ?? 0}`,
                          })
                        : t("overlayConfig.dueCount", {
                            count: d.dueCount,
                            defaultValue: `${d.dueCount}`,
                          })}
                  </span>
                </button>
              );
            })}
          </div>
          {overlayDeckIds.length > 0 &&
            overlayDeckIds.every(
              (id) => decks.find((d) => d.id === id)?.learningMode === "vocab",
            ) && (
              <div
                className="border px-3 py-2 text-[11px]"
                style={{
                  borderColor: "var(--sao-green)",
                  backgroundColor: "var(--sao-green-soft)",
                  color: "var(--sao-green)",
                }}
              >
                {isEn
                  ? "Vocab Wordbook selected: Overlay will automatically activate Vocab HUD (4-Choice / Flashcard / Blind Listen / Context Cloze)."
                  : "已选中词书：悬浮窗将自动启用「背单词专属 HUD」（支持即时 4 选 1 / 极简闪卡 / 纯听辨 / 语境挖空）"}
              </div>
            )}
        </div>
      </div>
    </SaoSystemAlert>
  );
}
