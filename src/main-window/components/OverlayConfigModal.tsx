import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Check, Gamepad2, Settings2, X } from "lucide-react";
import {
  OVERLAY_THEME_PRESETS,
  SESSION_GOAL_OPTIONS,
  type OverlayStudyMode,
  type OverlayThemeId,
  type SessionGoalValue,
  type StudyOrderMode,
} from "../../shared/ipc/overlay";
import type { DeckRecord } from "../../shared/types";

interface OverlayConfigModalProps {
  open: boolean;
  decks: DeckRecord[];
  overlayDeckIds: string[];
  overlayStudyMode: OverlayStudyMode;
  overlayOrderMode: StudyOrderMode;
  overlayTheme: OverlayThemeId;
  sessionGoal: SessionGoalValue;
  mixedStaticPerDynamic: number;
  onChangeDeckIds: (next: string[]) => void;
  onChangeStudyMode: (next: OverlayStudyMode) => void;
  onChangeOrderMode: (next: StudyOrderMode) => void;
  onChangeTheme: (next: OverlayThemeId) => void;
  onChangeSessionGoal: (next: SessionGoalValue) => void;
  onChangeMixedRatio: (next: number) => void;
  onOpenSettings: (sectionId?: string) => void;
  onOpenProfiles: () => void;
  onClose: () => void;
}

export function OverlayConfigModal({
  open,
  decks,
  overlayDeckIds,
  overlayStudyMode,
  overlayOrderMode,
  overlayTheme,
  sessionGoal,
  mixedStaticPerDynamic,
  onChangeDeckIds,
  onChangeStudyMode,
  onChangeOrderMode,
  onChangeTheme,
  onChangeSessionGoal,
  onChangeMixedRatio,
  onOpenSettings,
  onOpenProfiles,
  onClose,
}: OverlayConfigModalProps) {
  const { t } = useTranslation();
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
        aria-label={t("overlayConfig.ariaLabel")}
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
              {t("overlayConfig.title")}
            </h2>
            <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--ps-text-muted)" }}>
              {t("overlayConfig.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("overlayConfig.close")}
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
                {t("overlayConfig.studyDecks")}
              </span>
              {overlayDeckIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onChangeDeckIds([])}
                  className="text-[11px] hover:underline"
                  style={{ color: "var(--ps-accent)" }}
                >
                  {t("overlayConfig.useAllDecks")}
                </button>
              ) : (
                <span className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
                  {t("overlayConfig.allDecksActive")}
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
                  {t("overlayConfig.noDecks")}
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
                        {t("overlayConfig.dueCount", { count: d.dueCount })}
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
                <span className="text-xs font-medium">{t("overlayConfig.questionSource")}</span>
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
                    {t("overlayConfig.modelBufferSettings")}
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
                    ["static", t("overlayConfig.modeStatic")],
                    ["mixed", t("overlayConfig.modeMixed")],
                    ["dynamic", t("overlayConfig.modeDynamic")],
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
                  ? t("overlayConfig.descDynamic")
                  : overlayStudyMode === "mixed"
                    ? t("overlayConfig.descMixed")
                    : t("overlayConfig.descStatic")}
              </p>
            </div>

            {overlayStudyMode === "mixed" && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span style={{ color: "var(--ps-text-secondary)" }}>
                  {t("overlayConfig.mixRhythm")}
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
                  {t("overlayConfig.cardOrder")}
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
                      ["smart", t("overlayConfig.orderSmart")],
                      ["sequential", t("overlayConfig.orderSequential")],
                      ["random", t("overlayConfig.orderRandom")],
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
              {t("overlayConfig.overlayLayout")}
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
                        {t(`overlayConfig.presets.${preset.id}.name`, {
                          defaultValue: preset.nameEn,
                        })}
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
                      {t(`overlayConfig.presets.${preset.id}.tag`, {
                        defaultValue: preset.tagEn,
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Session Micro-Goal */}
          <section
            className="space-y-2 pt-4"
            style={{ borderTop: "1px solid var(--ps-hairline)" }}
          >
            <span className="block text-xs font-medium">
              {t("overlay.sessionGoalLabel")}
            </span>
            <div
              className="grid grid-cols-5 gap-1 rounded-lg border p-1"
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-raised)",
              }}
            >
              {SESSION_GOAL_OPTIONS.map((goal) => {
                const active = sessionGoal === goal;
                return (
                  <button
                    key={goal}
                    type="button"
                    onClick={() => onChangeSessionGoal(goal)}
                    className="rounded-md py-1.5 text-xs tabular-nums transition"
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
                    {goal === 0
                      ? t("overlay.sessionGoalOff")
                      : t("overlay.sessionGoalCount", { count: goal })}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px]" style={{ color: "var(--ps-text-muted)" }}>
              {t("overlay.sessionGoalDesc")}
            </p>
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
              <span>{t("overlayConfig.moreSettings")}</span>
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
              <span>{t("overlayConfig.profiles")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="ps-btn-primary h-7 rounded-md px-3.5 text-xs font-medium"
          >
            {t("overlayConfig.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
