import { LayoutScope } from "../../shared/components/ProfileLayoutField";
import { GoalWidgetSetting } from "../../shared/goals/GoalWidget";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Gamepad2, Settings2, X } from "lucide-react";
import {
  loadOverlayCurriculumPrefs,
  loadOverlayFocusPrefs,
  OVERLAY_THEME_PRESETS,
  saveOverlayCurriculumPrefs,
  saveOverlayFocusPrefs,
  SESSION_GOAL_OPTIONS,
  subscribeOverlayCurriculumPrefsChanged,
  type OverlayCurriculumPrefs,
  type OverlayFocusPrefs,
  type OverlayRealtimeForm,
  type OverlayStudyMode,
  type OverlayThemeId,
  type SessionGoalValue,
  type StudyOrderMode,
} from "../../shared/ipc/overlay";
import type { CardFilter, DeckRecord } from "../../shared/types";
import { parseVocabDeckConfig } from "../../shared/vocab/vocabMeta";

interface OverlayConfigModalProps {
  open: boolean;
  decks: DeckRecord[];
  overlayDeckIds: string[];
  overlayStudyMode: OverlayStudyMode;
  overlayOrderMode: StudyOrderMode;
  overlayCardFilter: CardFilter;
  layoutOverride?: OverlayThemeId | null;
  overlayTheme: OverlayThemeId;
  sessionGoal: SessionGoalValue;
  mixedStaticPerDynamic: number;
  onChangeDeckIds: (next: string[]) => void;
  onChangeStudyMode: (next: OverlayStudyMode) => void;
  onChangeOrderMode: (next: StudyOrderMode) => void;
  onChangeCardFilter: (next: CardFilter) => void;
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
  overlayCardFilter,
  layoutOverride,
  overlayTheme,
  sessionGoal,
  mixedStaticPerDynamic,
  onChangeDeckIds,
  onChangeStudyMode,
  onChangeOrderMode,
  onChangeCardFilter,
  onChangeTheme,
  onChangeSessionGoal,
  onChangeMixedRatio,
  onOpenSettings,
  onOpenProfiles,
  onClose,
}: OverlayConfigModalProps) {
  const { t, i18n } = useTranslation();
  const [curriculumPrefs, setCurriculumPrefs] = useState<OverlayCurriculumPrefs>(() =>
    loadOverlayCurriculumPrefs(),
  );
  const [focusPrefs, setFocusPrefs] = useState<OverlayFocusPrefs>(() => loadOverlayFocusPrefs());
  const updateFocusPref = <K extends keyof OverlayFocusPrefs>(
    key: K,
    val: OverlayFocusPrefs[K],
  ) => {
    const next = { ...focusPrefs, [key]: val };
    setFocusPrefs(next);
    void saveOverlayFocusPrefs(next);
  };

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void subscribeOverlayCurriculumPrefsChanged((next) => {
      if (!cancelled) setCurriculumPrefs(next);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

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

  if (!open) return null;

  const updateCurriculumPrefs = (patch: Partial<OverlayCurriculumPrefs>) => {
    const next: OverlayCurriculumPrefs = { ...curriculumPrefs, ...patch };
    setCurriculumPrefs(next);
    void saveOverlayCurriculumPrefs(next);
  };

  const toggleDeck = (deckId: string) => {
    const exists = overlayDeckIds.includes(deckId);
    const next = exists
      ? overlayDeckIds.filter((id) => id !== deckId)
      : [...overlayDeckIds, deckId];
    onChangeDeckIds(next);

    const selectedDecks = decks.filter((d) => next.includes(d.id));
    if (selectedDecks.length === 0) return;

    const hasLearn = selectedDecks.some((d) => d.deckKind === "learn");
    const hasReview = selectedDecks.some((d) => d.deckKind !== "learn");

    if (hasLearn && !hasReview) {
      if (overlayStudyMode !== "learn") {
        onChangeStudyMode("learn");
      }
    } else if (hasReview && !hasLearn) {
      if (overlayStudyMode === "learn") {
        onChangeStudyMode("static");
      }
    } else if (hasLearn && hasReview) {
      if (overlayStudyMode === "static" || overlayStudyMode === "learn") {
        onChangeStudyMode("mixed");
        updateCurriculumPrefs({ includeLearnInMixed: true });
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
              .filter((id): id is string => Boolean(id)),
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
              .filter((id): id is string => Boolean(id)),
          ),
        );
        onChangeDeckIds(mappedReviewIds);
      }
    }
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
              className="max-h-48 divide-y overflow-y-auto rounded-lg border"
              style={{
                borderColor: "var(--ps-hairline)",
                backgroundColor: "var(--ps-card)",
              }}
            >
              {sortedDecks.length === 0 ? (
                <div
                  className="px-3 py-4 text-center text-xs"
                  style={{ color: "var(--ps-text-muted)" }}
                >
                  {t("overlayConfig.noDecks")}
                </div>
              ) : (
                sortedDecks.map((d) => {
                  const checked = overlayDeckIds.includes(d.id);
                  const isLearn = d.deckKind === "learn";
                  const isVocab = d.learningMode === "vocab";
                  const vocabCfg = isVocab ? parseVocabDeckConfig(d.vocabConfigJson) : null;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => toggleDeck(d.id)}
                      className="ps-row-hover flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-xs"
                      style={{ borderColor: "var(--ps-hairline)" }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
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
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={
                            isVocab
                              ? {
                                  backgroundColor: "var(--ps-positive-soft)",
                                  color: "var(--ps-positive)",
                                }
                              : isLearn
                                ? {
                                    backgroundColor: "var(--ps-accent-soft)",
                                    color: "var(--ps-accent)",
                                  }
                                : {
                                    backgroundColor: "var(--ps-raised)",
                                    color: "var(--ps-text-muted)",
                                  }
                          }
                        >
                          {isVocab
                            ? `词书 · ${(vocabCfg?.targetLang ?? "en").toUpperCase()}`
                            : isLearn
                              ? t("overlayConfig.learnBadge")
                              : t("overlayConfig.reviewBadge")}
                        </span>
                      </span>
                      <span
                        className="shrink-0 font-mono text-[11px] tabular-nums"
                        style={{ color: "var(--ps-text-muted)" }}
                      >
                        {isVocab
                          ? `${vocabCfg?.dailyNewLimit ?? 20}/日 · ${d.cardCount}词`
                          : isLearn
                            ? t("overlayConfig.lessonProgress", {
                                completed: d.completedLessonCount ?? 0,
                                total: d.lessonCount ?? 0,
                              })
                            : t("overlayConfig.dueCount", { count: d.dueCount })}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {overlayDeckIds.length > 0 &&
              overlayDeckIds.every(
                (id) => decks.find((d) => d.id === id)?.learningMode === "vocab",
              ) && (
                <div
                  className="rounded-lg border px-3 py-2 text-[11px]"
                  style={{
                    borderColor: "var(--ps-positive)",
                    backgroundColor: "var(--ps-positive-soft)",
                    color: "var(--ps-positive)",
                  }}
                >
                  已选中词书：悬浮窗将自动启用「背单词专属 HUD」（支持即时 4 选 1 / 极简闪卡 / 纯听辨 / 语境挖空）
                </div>
              )}
          </section>

          {/* 2. Quiz Mode & Order */}
          <section
            className="space-y-3.5 pt-4"
            style={{ borderTop: "1px solid var(--ps-hairline)" }}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">{t("overlayConfig.questionSource")}</span>
                {(overlayStudyMode === "mixed" || overlayStudyMode === "dynamic") && (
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
                className="grid grid-cols-4 gap-1 rounded-lg border p-1"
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
                    ["learn", t("overlayConfig.studyModeLearn")],
                  ] as [OverlayStudyMode, string][]
                ).map(([mode, label]) => {
                  const active = overlayStudyMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleStudyModeChange(mode)}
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
                {overlayStudyMode === "learn"
                  ? t("overlayConfig.studyModeLearnDesc")
                  : overlayStudyMode === "dynamic"
                    ? t("overlayConfig.descDynamic")
                    : overlayStudyMode === "mixed"
                      ? t("overlayConfig.descMixed")
                      : t("overlayConfig.descStatic")}
              </p>
            </div>

            {overlayStudyMode === "mixed" && (
              <div className="space-y-3">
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

                {/* Curriculum interleaving options in Mixed mode */}
                <div
                  className="space-y-2.5 rounded-lg border p-2.5"
                  style={{
                    borderColor: "var(--ps-hairline)",
                    backgroundColor: "var(--ps-card)",
                  }}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={curriculumPrefs.includeLearnInMixed}
                    onClick={() =>
                      updateCurriculumPrefs({
                        includeLearnInMixed: !curriculumPrefs.includeLearnInMixed,
                      })
                    }
                    className="flex w-full items-center gap-2.5 text-left text-xs"
                  >
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition"
                      style={
                        curriculumPrefs.includeLearnInMixed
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
                      {curriculumPrefs.includeLearnInMixed && (
                        <Check className="h-3 w-3" strokeWidth={2.5} />
                      )}
                    </span>
                    <span className="font-medium" style={{ color: "var(--ps-text)" }}>
                      {t("overlayConfig.includeLearnInMixed")}
                    </span>
                  </button>

                  {curriculumPrefs.includeLearnInMixed && (
                    <div
                      className="space-y-2.5 pt-2"
                      style={{ borderTop: "1px solid var(--ps-hairline)" }}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span style={{ color: "var(--ps-text-secondary)" }}>
                          {t("overlayConfig.reviewPerBundle")}
                        </span>
                        <div
                          className="inline-flex gap-0.5 rounded-md border p-0.5"
                          style={{
                            borderColor: "var(--ps-hairline)",
                            backgroundColor: "var(--ps-raised)",
                          }}
                        >
                          {[1, 2, 3, 4, 5].map((n) => {
                            const active = curriculumPrefs.reviewPerBundle === n;
                            return (
                              <button
                                key={n}
                                type="button"
                                onClick={() => updateCurriculumPrefs({ reviewPerBundle: n })}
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

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span style={{ color: "var(--ps-text-secondary)" }}>
                            {t("overlayConfig.backlogThreshold")}
                          </span>
                          <div
                            className="inline-flex gap-0.5 rounded-md border p-0.5"
                            style={{
                              borderColor: "var(--ps-hairline)",
                              backgroundColor: "var(--ps-raised)",
                            }}
                          >
                            {[0, 10, 15, 20, 30].map((threshold) => {
                              const active = curriculumPrefs.backlogThreshold === threshold;
                              return (
                                <button
                                  key={threshold}
                                  type="button"
                                  onClick={() =>
                                    updateCurriculumPrefs({ backlogThreshold: threshold })
                                  }
                                  className="h-6 min-w-[28px] rounded px-1.5 font-mono text-[11px] tabular-nums transition"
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
                                  {threshold === 0
                                    ? t("overlay.sessionGoalOff")
                                    : `>${threshold}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <p className="text-[10.5px]" style={{ color: "var(--ps-text-muted)" }}>
                          {t("overlayConfig.backlogThresholdHint")}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Card Type Filter (All / MCQ / Cloze) */}
            {overlayStudyMode !== "learn" && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium">
                  {i18n.language.toLowerCase().startsWith("en") ? "Card Type" : "刷题题型"}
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
                      ["all", i18n.language.toLowerCase().startsWith("en") ? "All Types" : "全部题型"],
                      ["mcq", i18n.language.toLowerCase().startsWith("en") ? "MCQ Only" : "仅选择题"],
                      ["cloze", i18n.language.toLowerCase().startsWith("en") ? "Cloze Only" : "仅挖空卡"],
                    ] as [CardFilter, string][]
                  ).map(([filter, label]) => {
                    const active = overlayCardFilter === filter;
                    return (
                      <button
                        key={filter}
                        type="button"
                        onClick={() => onChangeCardFilter(filter)}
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

            {overlayStudyMode !== "dynamic" && overlayStudyMode !== "learn" && (
              <div
                className="space-y-2 rounded-lg border p-3"
                style={{ borderColor: "var(--ps-hairline)", backgroundColor: "var(--ps-raised)" }}
              >
                <div className="text-xs font-medium" style={{ color: "var(--ps-text)" }}>
                  {i18n.language.toLowerCase().startsWith("en")
                    ? "Real-Time Anti-Distraction & Dual-Form"
                    : "实时游戏防分心与双形态策略"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["full", i18n.language.toLowerCase().startsWith("en") ? "Full Card" : "完整真题"],
                      [
                        "blitz",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "⚡ Blitz 2-Choice (½)"
                          : "⚡ AI 极速微题 (2选1 · ½进度)",
                      ],
                      [
                        "audio_only",
                        i18n.language.toLowerCase().startsWith("en") ? "Audio Focus" : "仅听觉磨耳朵",
                      ],
                    ] as [OverlayRealtimeForm, string][]
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateFocusPref("realtimeForm", val)}
                      className="rounded-md border px-2.5 py-1 text-xs transition"
                      style={{
                        borderColor:
                          focusPrefs.realtimeForm === val
                            ? "var(--ps-accent)"
                            : "var(--ps-hairline)",
                        backgroundColor:
                          focusPrefs.realtimeForm === val ? "var(--ps-accent)" : "var(--ps-card)",
                        color:
                          focusPrefs.realtimeForm === val
                            ? "var(--ps-accent-ink)"
                            : "var(--ps-text-secondary)",
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      ...(focusPrefs.realtimeForm !== "full"
                        ? ([
                            [
                              "autoSwitchFullOnBreak",
                              i18n.language.toLowerCase().startsWith("en")
                                ? "Full Card on Break"
                                : "空档/暂停自动切完整题",
                              i18n.language.toLowerCase().startsWith("en")
                                ? "Switch back to full 4-option cards during pauses or safe breaks."
                                : "暂停/回合制/空档期自动切回完整真题拿全额进度。",
                            ],
                          ] as const)
                        : []),
                      [
                        "focusBurstEnabled",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Focus Burst (Alt+F)"
                          : "脉冲专注暗幕 (Alt+F)",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Center card with 92% solid dark backing and full-screen dimmer on pause or Alt+F."
                          : "暂停或按 Alt+F 时居中显示 92% 实底卡片与全屏微压暗。",
                      ],
                      [
                        "focusContrast",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "92% Solid Dark"
                          : "92% 高对比实底",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Keep 92% solid dark backing at all times to block busy backgrounds."
                          : "平时也常驻 92% 深色实底，隔绝花哨背景干扰。",
                      ],
                      [
                        "glanceHighlight",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "English Glance Highlight"
                          : "英语题眼高亮+锚点",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Bold core question, highlight NOT/EXCEPT traps, click sentences for reading anchors."
                          : "加粗核心问句、标注 NOT/EXCEPT 陷阱词，点击句子打阅读锚点。",
                      ],
                      [
                        "autoReadQuestion",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Auto-Read Question"
                          : "切题自动读问句",
                        i18n.language.toLowerCase().startsWith("en")
                          ? "Read core English question once per new card (yields to Voice Loop)."
                          : "切到新题自动轻声朗读核心英文问句（与语音循环不冲突）。",
                      ],
                    ] as const
                  ).map(([key, lbl, tip]) => {
                    const active = Boolean(focusPrefs[key]);
                    return (
                      <button
                        key={key}
                        type="button"
                        title={tip}
                        onClick={() => updateFocusPref(key, !active)}
                        className="rounded-md border px-2 py-1 text-[11px] transition"
                        style={{
                          borderColor: active ? "var(--ps-accent)" : "var(--ps-hairline)",
                          backgroundColor: active ? "var(--ps-accent-soft)" : "var(--ps-card)",
                          color: active ? "var(--ps-accent)" : "var(--ps-text-secondary)",
                        }}
                      >
                        {active ? "✓ " : ""}
                        {lbl}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      updateFocusPref(
                        "fontScale",
                        focusPrefs.fontScale === "large" ? "normal" : "large",
                      )
                    }
                    className="rounded-md border px-2 py-1 text-[11px] transition"
                    style={{
                      borderColor:
                        focusPrefs.fontScale === "large"
                          ? "var(--ps-accent)"
                          : "var(--ps-hairline)",
                      backgroundColor:
                        focusPrefs.fontScale === "large"
                          ? "var(--ps-accent-soft)"
                          : "var(--ps-card)",
                      color:
                        focusPrefs.fontScale === "large"
                          ? "var(--ps-accent)"
                          : "var(--ps-text-secondary)",
                    }}
                  >
                    {focusPrefs.fontScale === "large" ? "✓ " : ""}
                    {i18n.language.toLowerCase().startsWith("en") ? "Large Font" : "大字护眼"}
                  </button>
                </div>
              </div>
            )}

            {overlayStudyMode !== "dynamic" && overlayStudyMode !== "learn" && (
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
              {t("profilesPage.overlayLayoutTitle")}
            </span>
            <LayoutScope override={layoutOverride} />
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

          <GoalWidgetSetting />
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
