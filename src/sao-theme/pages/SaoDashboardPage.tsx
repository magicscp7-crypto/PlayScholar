import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { RichText } from "../../shared/components/RichText";
import { formatIntervalPreview, Rating, scheduleCardReview, type Grade } from "../../shared/fsrs/scheduler";
import {
  cardRecordToFsrs,
  computeExamDaysRemaining,
  type CardRecord,
  type CourseRecord,
  type DeckRecord,
  type OverlayRuntimeState,
  type StudyProgressSummary,
} from "../../shared/types";
import type { NavTab } from "../../main-window/tour/tourTypes";
import { SaoLinkStartIcon, SaoSwordLearnIcon } from "../icons/SaoIcons";
import { playSaoClick, playSaoConfirm, playSaoOpen } from "../sound";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoInput,
  SaoPaginationBar,
  SaoSectionTitle,
} from "../components/SaoPrimitives";

interface SaoDashboardPageProps {
  courses: CourseRecord[];
  decks: DeckRecord[];
  dueCards: CardRecord[];
  progress: StudyProgressSummary;
  overlay: OverlayRuntimeState;
  onToggleOverlay: () => void;
  onNavigateTab: (tab: NavTab) => void;
  onStartCourseReview: (course: CourseRecord) => void;
  onOpenOverlayLearn: (courseOrDeckId: string) => void;
  onQuickGrade: (card: CardRecord, grade: Grade) => Promise<void>;
}

export function SaoDashboardPage({
  courses,
  decks,
  dueCards,
  progress,
  overlay,
  onToggleOverlay,
  onNavigateTab,
  onStartCourseReview,
  onOpenOverlayLearn,
  onQuickGrade,
}: SaoDashboardPageProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [search, setSearch] = useState("");
  const [coursePage, setCoursePage] = useState(1);
  const COURSES_PER_PAGE = 6;
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [gradingId, setGradingId] = useState<string | null>(null);

  const visibleCourses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...courses]
      .sort((a, b) => b.reviewDueCount - a.reviewDueCount || b.reviewCardCount - a.reviewCardCount)
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q));
  }, [courses, search]);

  const history =
    progress.dailyHistory.length > 0
      ? progress.dailyHistory.slice(-14)
      : Array.from({ length: 14 }, (_, i) => ({ date: `D${i + 1}`, count: 0 }));
  const maxDay = Math.max(1, ...history.map((d) => d.count));
  const masteryPct =
    progress.totalCards > 0 ? Math.round((progress.masteredCards / progress.totalCards) * 100) : 0;

  const blitzCards = dueCards.slice(0, 4);

  const handleGrade = async (card: CardRecord, grade: Grade) => {
    setGradingId(card.id);
    playSaoConfirm();
    try {
      await onQuickGrade(card, grade);
      setRevealedIds((prev) => {
        const next = { ...prev };
        delete next[card.id];
        return next;
      });
    } finally {
      setGradingId(null);
    }
  };

  return (
    <div className="sao-animate-enter mx-auto max-w-[1220px] space-y-5">
      {/* Top Hero Command Banner */}
      <SaoHoloPanel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight" style={{ color: "var(--sao-text)" }}>
                {isEn ? "Study Overview" : "学习总览"}
              </h1>
              <SaoBadge tone={overlay.visible ? "green" : "muted"}>
                {overlay.visible
                  ? isEn
                    ? "Overlay Active"
                    : "悬浮窗运行中"
                  : isEn
                    ? "Standby"
                    : "悬浮窗待命"}
              </SaoBadge>
            </div>
            <p className="text-xs" style={{ color: "var(--sao-text-sub)" }}>
              {isEn
                ? `${progress.dueCount} due today · ${progress.reviewedToday} reviewed · ${progress.accuracyPct}% accuracy`
                : `今日待复习 ${progress.dueCount} 张 · 已完成 ${progress.reviewedToday} 次 · 正确率 ${progress.accuracyPct}%`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <SaoActionBtn onClick={() => onNavigateTab("decks")}>
              {isEn ? "Import Deck" : "导入题库"}
            </SaoActionBtn>
            <SaoActionBtn onClick={() => onNavigateTab("audit")}>
              {isEn ? "Slide Audit" : "课件核对"}
            </SaoActionBtn>
            <SaoActionBtn variant="primary" onClick={onToggleOverlay}>
              <SaoLinkStartIcon className="h-4 w-4" />
              <span>
                {overlay.visible
                  ? isEn
                    ? "Hide Overlay"
                    : "隐藏悬浮窗"
                  : isEn
                    ? "Launch Overlay"
                    : "开启游戏悬浮窗"}
              </span>
            </SaoActionBtn>
          </div>
        </div>

        {/* 4 Telemetry Gauges */}
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            {
              label: isEn ? "Due Today" : "今日待复习",
              val: progress.dueCount,
              sub: isEn ? `${progress.newCards} new` : `含新卡 ${progress.newCards}`,
              tone: "cyan" as const,
              pct: Math.min(100, Math.round((progress.reviewedToday / Math.max(1, progress.reviewedToday + progress.dueCount)) * 100)),
            },
            {
              label: isEn ? "Mastery" : "整体掌握度",
              val: `${masteryPct}%`,
              sub: `${progress.masteredCards} / ${progress.totalCards}`,
              tone: "cyan" as const,
              pct: masteryPct,
            },
            {
              label: isEn ? "Accuracy" : "复习正确率",
              val: `${progress.accuracyPct}%`,
              sub: isEn ? `${progress.totalReviews} reviews` : `累计 ${progress.totalReviews} 次`,
              tone: "green" as const,
              pct: progress.accuracyPct,
            },
            {
              label: isEn ? "Flagged" : "标红难点",
              val: progress.flaggedCount,
              sub: isEn ? `${progress.streakDays}d streak` : `连续 ${progress.streakDays} 天`,
              tone: progress.flaggedCount > 0 ? ("red" as const) : ("cyan" as const),
              pct: Math.min(100, progress.streakDays * 10),
            },
          ].map((m) => (
            <div key={m.label} className="sao-glass-tile p-3.5">
              <div className="text-[11px]" style={{ color: "var(--sao-text-muted)" }}>
                {m.label}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-bold tabular-nums" style={{ color: "var(--sao-text)" }}>
                  {m.val}
                </span>
                <span className="font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                  {m.sub}
                </span>
              </div>
              <SaoHealthBar percent={m.pct} tone={m.tone} className="mt-2" />
            </div>
          ))}
        </div>
      </SaoHoloPanel>

      {/* Main Split: Course Floor Progression + 14-Day Sync Wave */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Floor / Course Progression */}
        <SaoHoloPanel className="space-y-4 p-5 lg:col-span-7">
          <SaoSectionTitle
            title={isEn ? "Floor / Course Progression" : "课程楼层攻略进度"}
            subtitle={isEn ? "Select a course bar to unfold tactical actions" : "点击任意课程条目展开快捷战术操作"}
            right={
              <SaoInput
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCoursePage(1);
                }}
                placeholder={isEn ? "Filter courses..." : "搜索课程..."}
                className="w-44"
              />
            }
          />

          {visibleCourses.length === 0 ? (
            <div className="border border-dashed p-6 text-center text-xs" style={{ borderColor: "var(--sao-border)", color: "var(--sao-text-muted)" }}>
              {isEn ? "No courses yet. Import a deck or courseware to start." : "暂无课程，前往「牌组晶库」或「课件核对」导入内容。"}
            </div>
          ) : (
            (() => {
              const totalCoursePages = Math.max(1, Math.ceil(visibleCourses.length / COURSES_PER_PAGE));
              const safeCoursePage = Math.min(coursePage, totalCoursePages);
              const pagedCourses = visibleCourses.slice(
                (safeCoursePage - 1) * COURSES_PER_PAGE,
                safeCoursePage * COURSES_PER_PAGE,
              );
              return (
                <div className="space-y-2.5">
                  {pagedCourses.map((course, idx) => {
                    const globalIdx = (safeCoursePage - 1) * COURSES_PER_PAGE + idx;
                    const expanded = selectedCourseId === course.id;
                    const pct =
                      course.reviewCardCount > 0
                        ? Math.round(((course.reviewCardCount - course.reviewDueCount) / course.reviewCardCount) * 100)
                        : 100;
                    return (
                      <div
                        key={course.id}
                        className="border transition"
                        style={{
                          borderColor: expanded ? "var(--sao-gold-bright)" : "var(--sao-border)",
                          backgroundColor: expanded ? "var(--sao-gold-soft)" : "var(--sao-panel-elevated)",
                          clipPath: "polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            playSaoOpen();
                            setSelectedCourseId(expanded ? null : course.id);
                          }}
                          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="font-mono text-xs font-bold" style={{ color: "var(--sao-cyan)" }}>
                              F{String(globalIdx + 1).padStart(2, "0")}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold" style={{ color: "var(--sao-text)" }}>
                                {course.name}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px]" style={{ color: "var(--sao-text-sub)" }}>
                                {course.reviewCardCount} {isEn ? "cards" : "卡"} · {course.lessonCount} {isEn ? "lessons" : "微课"}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            {course.reviewDueCount > 0 && (
                              <SaoBadge tone="gold">
                                {course.reviewDueCount} {isEn ? "DUE" : "待刷"}
                              </SaoBadge>
                            )}
                            <div className="hidden w-24 sm:block">
                              <SaoHealthBar percent={pct} tone={course.reviewDueCount > 0 ? "gold" : "green"} />
                            </div>
                          </div>
                        </button>

                        {expanded && (
                          <div
                            className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2.5"
                            style={{ borderColor: "var(--sao-border)" }}
                          >
                            <SaoActionBtn size="sm" variant="primary" onClick={() => onStartCourseReview(course)}>
                              {isEn ? "Raid Due Cards" : "启动悬浮窗复习"}
                            </SaoActionBtn>
                            <SaoActionBtn size="sm" variant="gold" onClick={() => onOpenOverlayLearn(course.id)}>
                              <SaoSwordLearnIcon className="h-3.5 w-3.5" />
                              <span>{isEn ? "Micro-Lesson" : "悬浮微课学习"}</span>
                            </SaoActionBtn>
                            <SaoActionBtn size="sm" onClick={() => onNavigateTab("decks")}>
                              {isEn ? "Inspect Deck" : "管理卡片"}
                            </SaoActionBtn>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <SaoPaginationBar
                    page={safeCoursePage}
                    totalPages={totalCoursePages}
                    totalItems={visibleCourses.length}
                    onPageChange={setCoursePage}
                    isEn={isEn}
                    compact
                  />
                </div>
              );
            })()
          )}
        </SaoHoloPanel>

        {/* 14-Day Telemetry Wave + Memory Distribution */}
        <SaoHoloPanel className="flex flex-col justify-between space-y-5 p-5 lg:col-span-5">
          <div className="space-y-4">
            <SaoSectionTitle
              title={isEn ? "14-Day Neural Sync Wave" : "14 日全息记忆波形"}
              subtitle={isEn ? "Daily review throughput" : "近 14 天每日复习吞吐量"}
            />
            <div className="flex h-36 items-end gap-1.5 border-b pb-2" style={{ borderColor: "var(--sao-border)" }}>
              {history.map((pt, idx) => {
                const hPct = Math.max(6, Math.round((pt.count / maxDay) * 100));
                const isToday = idx === history.length - 1;
                return (
                  <div key={pt.date} className="group flex flex-1 flex-col items-center gap-1">
                    <span className="font-mono text-[9px] opacity-0 transition group-hover:opacity-100" style={{ color: "var(--sao-gold-bright)" }}>
                      {pt.count}
                    </span>
                    <div
                      className="w-full transition-all"
                      style={{
                        height: `${hPct}%`,
                        background: isToday
                          ? "linear-gradient(180deg, var(--sao-gold-bright), var(--sao-gold))"
                          : "linear-gradient(180deg, var(--sao-cyan), rgba(2, 132, 199, 0.35))",
                        boxShadow: isToday ? "var(--sao-glow-gold)" : undefined,
                      }}
                      title={`${pt.date}: ${pt.count}`}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color: "var(--sao-text-sub)" }}>
              {isEn ? "Memory Stability" : "记忆稳定度分布"}
            </div>
            {[
              { label: isEn ? "Mastered" : "已掌握", count: progress.masteredCards, tone: "green" as const },
              { label: isEn ? "Learning" : "学习中", count: progress.learningCards, tone: "gold" as const },
              { label: isEn ? "New" : "新卡片", count: progress.newCards, tone: "cyan" as const },
              { label: isEn ? "Flagged" : "标红错题", count: progress.flaggedCount, tone: "red" as const },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span style={{ color: "var(--sao-text-sub)" }}>{row.label}</span>
                  <span className="font-mono font-semibold tabular-nums" style={{ color: "var(--sao-text)" }}>
                    {row.count}
                  </span>
                </div>
                <SaoHealthBar
                  percent={Math.round((row.count / Math.max(1, progress.totalCards)) * 100)}
                  tone={row.tone}
                />
              </div>
            ))}
          </div>
        </SaoHoloPanel>
      </div>

      {/* Quick Tactical Blitz Queue */}
      {blitzCards.length > 0 && (
        <SaoHoloPanel className="space-y-4 p-5">
          <SaoSectionTitle
            title={isEn ? "Quick Tactical Queue" : "今日到期快刷队列"}
            subtitle={isEn ? "Reveal and grade right from the command deck" : "无需跳转页面，直接在主控台快速过一遍高优到期卡"}
          />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {blitzCards.map((card) => {
              const revealed = Boolean(revealedIds[card.id]);
              const deck = decks.find((d) => d.id === card.deckId);
              const fsrsCard = cardRecordToFsrs(card);
              const examDays = computeExamDaysRemaining(deck?.examDate ?? null);
              return (
                <div
                  key={card.id}
                  className="flex flex-col justify-between gap-3 border p-4"
                  style={{
                    borderColor: "var(--sao-border)",
                    backgroundColor: "var(--sao-panel-elevated)",
                    clipPath: "polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)",
                  }}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <SaoBadge tone="cyan">{deck?.name ?? "Deck"}</SaoBadge>
                      <SaoBadge tone="muted">FSRS</SaoBadge>
                    </div>
                    <div className="text-xs leading-relaxed" style={{ color: "var(--sao-text)" }}>
                      <RichText text={card.question} />
                    </div>
                    {revealed && (
                      <div
                        className="border-t pt-2 text-xs leading-relaxed"
                        style={{ borderColor: "var(--sao-border)", color: "var(--sao-cyan)" }}
                      >
                        <RichText text={card.clozeAnswer || card.explanation || ""} />
                      </div>
                    )}
                  </div>

                  {!revealed ? (
                    <SaoActionBtn
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        playSaoClick();
                        setRevealedIds((p) => ({ ...p, [card.id]: true }));
                      }}
                    >
                      {isEn ? "Reveal Answer" : "显示答案"}
                    </SaoActionBtn>
                  ) : (
                    <div className="grid grid-cols-4 gap-1.5">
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
                          disabled={gradingId === card.id}
                          onClick={() => void handleGrade(card, grade)}
                          className="flex-col !h-auto py-1"
                        >
                          <span>{lbl}</span>
                          <span className="font-mono text-[9px] opacity-80">
                            {formatIntervalPreview(
                              scheduleCardReview(fsrsCard, grade, new Date(), {
                                crunchMode: deck?.crunchMode,
                                examDaysRemaining: examDays,
                              }).card.due,
                            )}
                          </span>
                        </SaoActionBtn>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </SaoHoloPanel>
      )}
    </div>
  );
}
