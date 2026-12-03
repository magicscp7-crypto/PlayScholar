import { useEffect } from "react";
import { Check, Gamepad2, Settings2, X } from "lucide-react";
import {
  OVERLAY_THEME_PRESETS,
  type OverlayStudyMode,
  type OverlayThemeId,
  type StudyOrderMode,
} from "../../shared/ipc/overlay";
import type { DeckRecord } from "../../shared/types";

interface OverlayConfigModalProps {
  open: boolean;
  isZh: boolean;
  decks: DeckRecord[];
  overlayDeckIds: string[];
  overlayStudyMode: OverlayStudyMode;
  overlayOrderMode: StudyOrderMode;
  overlayTheme: OverlayThemeId;
  mixedStaticPerDynamic: number;
  onChangeDeckIds: (next: string[]) => void;
  onChangeStudyMode: (next: OverlayStudyMode) => void;
  onChangeOrderMode: (next: StudyOrderMode) => void;
  onChangeTheme: (next: OverlayThemeId) => void;
  onChangeMixedRatio: (next: number) => void;
  onOpenSettings: (sectionId?: string) => void;
  onOpenProfiles: () => void;
  onClose: () => void;
}

export function OverlayConfigModal({
  open,
  isZh,
  decks,
  overlayDeckIds,
  overlayStudyMode,
  overlayOrderMode,
  overlayTheme,
  mixedStaticPerDynamic,
  onChangeDeckIds,
  onChangeStudyMode,
  onChangeOrderMode,
  onChangeTheme,
  onChangeMixedRatio,
  onOpenSettings,
  onOpenProfiles,
  onClose,
}: OverlayConfigModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const toggleDeck = (deckId: string) => {
    const exists = overlayDeckIds.includes(deckId);
    const next = exists
      ? overlayDeckIds.filter((id) => id !== deckId)
      : [...overlayDeckIds, deckId];
    onChangeDeckIds(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.42)", backdropFilter: "blur(3px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isZh ? "悬浮窗学习配置" : "Overlay Study Configuration"}
        className="flex max-h-[86vh] w-full max-w-[480px] flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ps-page)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: "1px solid var(--ps-hairline)" }}
        >
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight">
              {isZh ? "悬浮窗学习配置" : "Overlay study settings"}
            </h2>
            <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--ps-text-muted)" }}>
              {isZh
                ? "所有更改会实时同步至游戏悬浮窗"
                : "Changes sync immediately with the overlay window"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            className="flex h-7 w-7 items-center justify-center rounded-md transition"
            style={{ color: "var(--ps-text-muted)" }}
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Study Decks */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: "var(--ps-text)" }}>
                {isZh ? "学习牌组" : "Study decks"}
              </span>
              {overlayDeckIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onChangeDeckIds([])}
                  className="text-[11px] hover:underline"
                  style={{ color: "var(--ps-accent)" }}
                >
                  {isZh ? "恢复全部牌组" : "Use all decks"}
                </button>
              ) : (
                <span className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                  {isZh ? "当前：全部牌组" : "All decks active"}
                </span>
              )}
            </div>

            <div
              className="max-h-36 divide-y overflow-y-auto rounded-lg border"
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-card)",
              }}
            >
              {decks.length === 0 ? (
                <div
                  className="px-3 py-4 text-center text-xs"
                  style={{ color: "var(--ps-text-muted)" }}
                >
                  {isZh ? "暂无可用牌组" : "No decks available"}
                </div>
              ) : (
                decks.map((d) => {
                  const checked = overlayDeckIds.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDeck(d.id)}
                      className="ps-row-hover flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-xs"
                      style={{ borderColor: "var(--ps-hairline)" }}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition"
                          style={
                            checked
                              ? {
                                  backgroundColor: "var(--ps-btn-primary-bg)",
                                  borderColor: "var(--ps-btn-primary-bg)",
                                  color: "var(--ps-btn-primary-text)",
                                }
                              : {
                                  backgroundColor: "transparent",
                                  borderColor: "var(--ps-hairline-strong)",
                                }
                          }
                        >
                          {checked && <Check className="h-3 w-3" strokeWidth={2.5} />}
                        </span>
                        <span className="truncate font-medium" style={{ color: "var(--ps-text)" }}>
                          {d.name}
                        </span>
                      </span>
                      <span
                        className="shrink-0 font-mono text-[11px] tabular-nums"
                        style={{ color: "var(--ps-text-muted)" }}
                      >
                        {d.dueCount} {isZh ? "待复习" : "due"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* 2. Quiz Mode & Order */}
          <section
            className="space-y-3.5 pt-4"
            style={{ borderTop: "1px solid var(--ps-hairline)" }}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">{isZh ? "出题来源" : "Question source"}</span>
                {overlayStudyMode !== "static" && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings("dynamic-quiz-settings");
                    }}
                    className="text-[11px] hover:underline"
                    style={{ color: "var(--ps-accent)" }}
                  >
                    {isZh ? "调整模型与缓冲池" : "Model & buffer settings"}
                  </button>
                )}
              </div>

              <div
                className="grid grid-cols-3 gap-1 rounded-lg border p-1"
                style={{
                  borderColor: "var(--ps-hairline)",
                  backgroundColor: "var(--ps-raised)",
                }}
              >
                {(
                  [
                    ["static", isZh ? "静态卡库" : "Static"],
                    ["mixed", isZh ? "混合穿插" : "Mixed"],
                    ["dynamic", isZh ? "AI 实时" : "Live AI"],
                  ] as [OverlayStudyMode, string][]
                ).map(([mode, label]) => {
                  const active = overlayStudyMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeStudyMode(mode)}
                      className="rounded-md py-1.5 text-xs transition"
                      style={
                        active
                          ? {
                              backgroundColor: "var(--ps-card)",
                              color: "var(--ps-text)",
                              fontWeight: 500,
                              boxShadow: "0 1px 2px rgba(0, 0, 0, 0.12)",
                            }
                          : {
                              backgroundColor: "transparent",
                              color: "var(--ps-text-secondary)",
                            }
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                {overlayStudyMode === "dynamic"
                  ? isZh
                    ? "按知识点掌握度实时生成不重复新情景题，跨维度通关后自动降低出题频率。"
                    : "Generates fresh non-repeating scenarios per knowledge point and adapts frequency to true mastery."
                  : overlayStudyMode === "mixed"
                    ? isZh
                      ? "静态到期卡与 AI 实时变式题交替穿插，各自记录进度；缓冲池未就绪时无缝续刷静态卡。"
                      : "Interleaves static due cards with live AI questions, tracking both independently without stalling."
                    : isZh
                      ? "使用牌组中已生成的固定卡片，按本地 FSRS 间隔调度。"
                      : "Reviews fixed cards in your decks using the local FSRS scheduler."}
              </p>
            </div>

            {overlayStudyMode === "mixed" && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span style={{ color: "var(--ps-text-secondary)" }}>
                  {isZh ? "穿插节奏（每 N 张静态卡插 1 道动态题）" : "Mix rhythm (static cards per 1 AI)"}
                </span>
                <div
                  className="inline-flex gap-0.5 rounded-md border p-0.5"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-raised)",
                  }}
                >
                  {[1, 2, 3, 4, 5].map((n) => {
                    const active = mixedStaticPerDynamic === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => onChangeMixedRatio(n)}
                        className="h-6 w-6 rounded font-mono text-[11px] transition"
                        style={
                          active
                            ? {
                                backgroundColor: "var(--ps-card)",
                                color: "var(--ps-text)",
                                fontWeight: 600,
                                boxShadow: "0 1px 2px rgba(0, 0, 0, 0.12)",
                              }
                            : {
                                backgroundColor: "transparent",
                                color: "var(--ps-text-muted)",
                              }
                        }
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {overlayStudyMode !== "dynamic" && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium">
                  {isZh ? "静态出题顺序" : "Card order"}
                </span>
                <div
                  className="grid grid-cols-3 gap-1 rounded-lg border p-1"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-raised)",
                  }}
                >
                  {(
                    [
                      ["smart", isZh ? "智能优先" : "Smart"],
                      ["sequential", isZh ? "按页顺序" : "Sequential"],
                      ["random", isZh ? "随机乱序" : "Shuffle"],
                    ] as [StudyOrderMode, string][]
                  ).map(([mode, label]) => {
                    const active = overlayOrderMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeOrderMode(mode)}
                        className="rounded-md py-1.5 text-xs transition"
                        style={
                          active
                            ? {
                                backgroundColor: "var(--ps-card)",
                                color: "var(--ps-text)",
                                fontWeight: 500,
                                boxShadow: "0 1px 2px rgba(0, 0, 0, 0.12)",
                              }
                            : {
                                backgroundColor: "transparent",
                                color: "var(--ps-text-secondary)",
                              }
                        }
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 3. Overlay Layout Preset */}
          <section
            className="space-y-2 pt-4"
            style={{ borderTop: "1px solid var(--ps-hairline)" }}
          >
            <span className="block text-xs font-medium">
              {isZh ? "悬浮窗排版样式" : "Overlay layout"}
            </span>
            <div className="grid grid-cols-2 gap-2">
              {OVERLAY_THEME_PRESETS.map((preset) => {
                const active = overlayTheme === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onChangeTheme(preset.id)}
                    className="flex flex-col items-start rounded-lg border px-3 py-2 text-left transition"
                    style={{
                      backgroundColor: active ? "var(--ps-card)" : "transparent",
                      borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                    }}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className="truncate text-xs font-medium"
                        style={{ color: "var(--ps-text)" }}
                      >
                        {isZh ? preset.nameZh : preset.nameEn}
                      </span>
                      {active && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: "var(--ps-accent)" }}
                        />
                      )}
                    </div>
                    <span
                      className="mt-0.5 truncate text-[10.5px]"
                      style={{ color: "var(--ps-text-muted)" }}
                    >
                      {isZh ? preset.tagZh : preset.tagEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Footer with Deep-Links to Settings / Profiles */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-5 py-3"
          style={{
            borderTop: "1px solid var(--ps-hairline)",
            backgroundColor: "var(--ps-sidebar)",
          }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings(
                  overlayStudyMode === "dynamic" ? "dynamic-quiz-settings" : undefined,
                );
              }}
              className="ps-btn-secondary flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px]"
            >
              <Settings2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{isZh ? "更多设置" : "More settings"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProfiles();
              }}
              className="ps-btn-secondary flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px]"
            >
              <Gamepad2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{isZh ? "键位与预设" : "Profiles"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ps-btn-primary h-7 rounded-md px-3.5 text-xs font-medium"
          >
            {isZh ? "完成" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
}
