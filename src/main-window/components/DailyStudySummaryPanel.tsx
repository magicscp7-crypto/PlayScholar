import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getDailyStudySummary,
  toggleCardFlag,
  type DailyStudySummary,
} from "../../shared/ipc/db";
import {
  SaoActionBtn,
  SaoBadge,
  SaoHealthBar,
  SaoHoloPanel,
  SaoSectionTitle,
  SaoTabs,
} from "../../sao-theme/components/SaoPrimitives";

interface DailyStudySummaryPanelProps {
  theme: "sao" | "editorial";
  deckId?: string;
  refreshNonce?: number;
  onDataChanged?: () => void;
  onOpenPostMatch?: () => void;
}

type SummaryTab = "today" | "trend" | "weakness";

function formatDuration(seconds: number, isEn: boolean): string {
  if (seconds <= 0) return isEn ? "0m" : "0 分钟";
  if (seconds < 60) return isEn ? `${seconds}s` : `${seconds} 秒`;
  const mins = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (mins < 60) {
    return isEn
      ? `${mins}m${remSec > 0 ? ` ${remSec}s` : ""}`
      : `${mins} 分${remSec > 0 ? ` ${remSec} 秒` : ""}`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return isEn ? `${hrs}h ${remMin}m` : `${hrs} 小时 ${remMin} 分`;
}

function formatSec(ms: number): string {
  if (ms <= 0) return "0.0s";
  return `${(ms / 1000).toFixed(1)}s`;
}

export function DailyStudySummaryPanel({
  theme,
  deckId,
  refreshNonce = 0,
  onDataChanged,
  onOpenPostMatch,
}: DailyStudySummaryPanelProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const isSao = theme === "sao";

  const [tab, setTab] = useState<SummaryTab>("today");
  const [summary, setSummary] = useState<DailyStudySummary | null>(null);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    const res = await getDailyStudySummary(deckId).catch(() => null);
    if (res) setSummary(res);
  }, [deckId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, refreshNonce]);

  const ratingTotal = useMemo(() => {
    if (!summary) return 0;
    return (
      summary.ratingAgain +
      summary.ratingHard +
      summary.ratingGood +
      summary.ratingEasy
    );
  }, [summary]);

  const maxHourly = useMemo(
    () => Math.max(1, ...(summary?.hourlyCounts.map((h) => h.attempts) ?? [1])),
    [summary],
  );
  const maxTrendAttempts = useMemo(
    () => Math.max(1, ...(summary?.dailyTrend.map((d) => d.attempts) ?? [1])),
    [summary],
  );
  const maxUpcomingDue = useMemo(
    () => Math.max(1, ...(summary?.upcomingDue.map((d) => d.count) ?? [1])),
    [summary],
  );

  if (!summary) return null;

  const attemptsDelta = summary.todayAttempts - summary.yesterdayAttempts;
  const accDelta =
    summary.todayAttempts > 0 && summary.yesterdayAttempts > 0
      ? summary.todayAccuracyPct - summary.yesterdayAccuracyPct
      : null;
  const timeDeltaMin = Math.round(
    (summary.todayStudySeconds - summary.yesterdayStudySeconds) / 60,
  );

  const handleToggleFlag = async (cardId: string, nextFlag: boolean) => {
    setFlaggingId(cardId);
    try {
      await toggleCardFlag(cardId, nextFlag);
      await loadSummary();
      onDataChanged?.();
    } finally {
      setFlaggingId(null);
    }
  };

  const tabItems = [
    { id: "today" as const, label: isEn ? "Today's Debrief" : "今日战报" },
    { id: "trend" as const, label: isEn ? "14D Trend & 7D Forecast" : "14日趋势与7日预测" },
    {
      id: "weakness" as const,
      label: isEn ? "Weakness Radar" : "薄弱诊断",
      count: summary.toughestCardsToday.length,
    },
  ];

  const cardBg = isSao ? "sao-glass-tile p-3.5" : "rounded-xl border border-[var(--ps-hairline)] bg-[var(--ps-raised)]/50 p-3.5";
  const textMain = isSao ? "var(--sao-text)" : "var(--ps-text)";
  const textSub = isSao ? "var(--sao-text-sub)" : "var(--ps-text-secondary)";
  const textMuted = isSao ? "var(--sao-text-muted)" : "var(--ps-text-muted)";
  const borderCol = isSao ? "var(--sao-border)" : "var(--ps-hairline)";
  const accentCyan = isSao ? "var(--sao-cyan)" : "var(--ps-accent)";
  const accentGold = isSao ? "var(--sao-gold-bright)" : "var(--ps-warning)";
  const accentGreen = isSao ? "var(--sao-green)" : "var(--ps-positive)";
  const accentRed = isSao ? "var(--sao-red)" : "var(--ps-negative)";

  const content = (
    <div className="space-y-4">
      {/* Header + View Tabs */}
      {isSao ? (
        <SaoSectionTitle
          title={isEn ? "Daily Study Debrief & Deep Analytics" : "每日学习总结与深度统计"}
          subtitle={
            isEn
              ? "Unique cards, FSRS answer time, rating distribution, 14-day pass rate & toughest cards"
              : "独立卡数、复习作答时长、四档评分结构、14 日量效双曲线与今日顽固错题诊断"
          }
          right={<SaoTabs items={tabItems} activeId={tab} onSelect={setTab} />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: textMain }}>
              {isEn ? "Daily Study Debrief & Deep Analytics" : "每日学习总结与深度统计"}
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: textSub }}>
              {isEn
                ? "Unique cards, FSRS answer time, rating breakdown, 14-day trend & toughest cards"
                : "独立卡数、复习作答时长、四档评分结构、14 日量效趋势与今日顽固错题"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border p-1" style={{ borderColor: borderCol }}>
            {tabItems.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setTab(it.id)}
                className="rounded-md px-2.5 py-1 text-xs transition"
                style={{
                  backgroundColor: tab === it.id ? "var(--ps-accent)" : "transparent",
                  color: tab === it.id ? "var(--ps-accent-ink)" : textSub,
                  fontWeight: tab === it.id ? 600 : 400,
                }}
              >
                {it.label}
                {it.count !== undefined && it.count > 0 ? ` (${it.count})` : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 1: Today's Debrief */}
      {tab === "today" && (
        <div className="space-y-4">
          {/* 4 KPI Cards with Yesterday Delta */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className={cardBg}>
              <div className="text-[11px]" style={{ color: textMuted }}>
                {isEn ? "Distinct FSRS cards" : "今日独立复习卡数"}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-bold tabular-nums" style={{ color: textMain }}>
                  {summary.todayDistinctCards}
                </span>
                <span className="font-mono text-[10px]" style={{ color: accentCyan }}>
                  {isEn
                    ? `${summary.todayAttempts} attempts`
                    : `共 ${summary.todayAttempts} 次作答`}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px]" style={{ color: textSub }}>
                <span>
                  {isEn ? `New: ${summary.todayNewCards}` : `新学 ${summary.todayNewCards} 张`}
                </span>
                <span
                  className="font-mono"
                  style={{ color: attemptsDelta >= 0 ? accentGreen : accentRed }}
                >
                  {attemptsDelta >= 0 ? `↑ +${attemptsDelta}` : `↓ ${attemptsDelta}`}{" "}
                  {isEn ? "vs yest." : "较昨日"}
                </span>
              </div>
            </div>

            <div className={cardBg}>
              <div className="text-[11px]" style={{ color: textMuted }}>
                {isEn ? "FSRS answer time" : "复习作答时长"}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xl font-bold tabular-nums" style={{ color: textMain }}>
                  {formatDuration(summary.todayStudySeconds, isEn)}
                </span>
                <span className="font-mono text-[10px]" style={{ color: accentGold }}>
                  {formatSec(summary.avgResponseMs)}/{isEn ? "q" : "题"}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px]" style={{ color: textSub }}>
                <span>{isEn ? "Capped 120s/card" : "单题上限 120s 去挂机"}</span>
                <span
                  className="font-mono"
                  style={{ color: timeDeltaMin >= 0 ? accentGreen : accentRed }}
                >
                  {timeDeltaMin >= 0 ? `↑ +${timeDeltaMin}m` : `↓ ${timeDeltaMin}m`}
                </span>
              </div>
            </div>

            <div className={cardBg}>
              <div className="text-[11px]" style={{ color: textMuted }}>
                {isEn ? "Today’s FSRS pass rate" : "今日复习通过率"}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-bold tabular-nums" style={{ color: accentGreen }}>
                  {summary.todayAttempts > 0 ? `${summary.todayAccuracyPct}%` : "--"}
                </span>
                <span className="font-mono text-[10px]" style={{ color: textSub }}>
                  {isEn?"MCQ":"选择题"} {summary.mcqAttemptsToday > 0 ? `${summary.mcqAccuracyPct}%` : "--"} · {isEn?"Cloze":"填空题"}{" "}
                  {summary.clozeAttemptsToday > 0 ? `${summary.clozeAccuracyPct}%` : "--"}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px]" style={{ color: textSub }}>
                <span>{isEn ? "Good + Easy ratio" : "良好 + 简单占比"}</span>
                {accDelta !== null && (
                  <span
                    className="font-mono"
                    style={{ color: accDelta >= 0 ? accentGreen : accentRed }}
                  >
                    {accDelta >= 0 ? `↑ +${accDelta}%` : `↓ ${accDelta}%`}
                  </span>
                )}
              </div>
            </div>

            <div className={cardBg}>
              <div className="text-[11px]" style={{ color: textMuted }}>
                {isEn ? "Lessons & Retries" : "微课通关与错题重刷"}
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-2xl font-bold tabular-nums" style={{ color: textMain }}>
                  {summary.todayLessonsCompleted}
                </span>
                <span className="font-mono text-[10px]" style={{ color: summary.ratingAgain > 0 ? accentRed : accentGreen }}>
                  {isEn ? `${summary.ratingAgain} Again` : `重来 ${summary.ratingAgain} 次`}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px]" style={{ color: textSub }}>
                <span>{isEn ? "Lessons cleared today" : "今日完成微课节数"}</span>
                {summary.toughestCardsToday.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTab("weakness")}
                    className="underline"
                    style={{ color: accentGold }}
                  >
                    {isEn ? "Inspect traps" : "查看顽固题"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 4-Tier Rating Breakdown Stacked Bar */}
          <div className={cardBg}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium" style={{ color: textMain }}>
                {isEn ? "Today's Rating Distribution" : "今日四档评分质量结构"}
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                {[
                  { label: isEn ? "Again" : "重来", count: summary.ratingAgain, color: accentRed },
                  { label: isEn ? "Hard" : "困难", count: summary.ratingHard, color: accentGold },
                  { label: isEn ? "Good" : "良好", count: summary.ratingGood, color: accentCyan },
                  { label: isEn ? "Easy" : "简单", count: summary.ratingEasy, color: accentGreen },
                ].map((r) => {
                  const pct = ratingTotal > 0 ? Math.round((r.count / ratingTotal) * 100) : 0;
                  return (
                    <span key={r.label} className="inline-flex items-center gap-1" style={{ color: textSub }}>
                      <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: r.color }} />
                      <span>
                        {r.label} {r.count} ({pct}%)
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>
            <div
              className="flex h-3 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: isSao ? "rgba(148,163,184,0.16)" : "var(--ps-surface)" }}
            >
              {ratingTotal > 0 ? (
                [
                  { count: summary.ratingAgain, color: accentRed, label: "Again" },
                  { count: summary.ratingHard, color: accentGold, label: "Hard" },
                  { count: summary.ratingGood, color: accentCyan, label: "Good" },
                  { count: summary.ratingEasy, color: accentGreen, label: "Easy" },
                ]
                  .filter((seg) => seg.count > 0)
                  .map((seg) => (
                    <div
                      key={seg.label}
                      style={{
                        width: `${(seg.count / ratingTotal) * 100}%`,
                        backgroundColor: seg.color,
                      }}
                      title={`${seg.label}: ${seg.count}`}
                    />
                  ))
              ) : (
                <div className="w-full text-center text-[10px]" style={{ color: textMuted }} />
              )}
            </div>
          </div>

          {/* Hourly Focus Rhythm + Today Per-Deck Breakdown */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className={`${cardBg} lg:col-span-7`}>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium" style={{ color: textMain }}>
                  {isEn ? "Reviews by hour (today)" : "今日复习时段分布"}
                </span>
                <span className="font-mono text-[10px]" style={{ color: textMuted }}>
                  {isEn ? "Hover bars for hourly pass rate" : "悬停柱体查看各时段通过率"}
                </span>
              </div>
              <div className="flex h-24 items-end gap-1 pt-2">
                {summary.hourlyCounts.map((pt) => {
                  const hPct =
                    pt.attempts === 0
                      ? 4
                      : Math.max(14, Math.round((pt.attempts / maxHourly) * 100));
                  return (
                    <div key={pt.hour} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex h-16 w-full items-end">
                        <div
                          className="w-full rounded-t-[2px] transition-all"
                          style={{
                            height: `${hPct}%`,
                            backgroundColor:
                              pt.attempts === 0
                                ? isSao
                                  ? "rgba(148,163,184,0.18)"
                                  : "var(--ps-hairline)"
                                : pt.accuracyPct >= 75
                                  ? accentGreen
                                  : pt.accuracyPct >= 50
                                    ? accentCyan
                                    : accentGold,
                          }}
                          title={
                            isEn
                              ? `${String(pt.hour).padStart(2, "0")}:00 — ${pt.attempts} attempts (${pt.accuracyPct}% passed)`
                              : `${String(pt.hour).padStart(2, "0")}:00 — 作答 ${pt.attempts} 次（通过率 ${pt.accuracyPct}%）`
                          }
                        />
                      </div>
                      <span className="font-mono text-[9px] tabular-nums" style={{ color: textMuted }}>
                        {pt.hour % 4 === 0 ? `${pt.hour}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className={`${cardBg} lg:col-span-5`}>
              <div className="mb-2 text-xs font-medium" style={{ color: textMain }}>
                {isEn ? "Today's Effort by Deck" : "今日各牌组投入明细"}
              </div>
              {summary.todayByDeck.length === 0 ? (
                <div className="py-6 text-center text-xs" style={{ color: textMuted }}>
                  {isEn ? "No reviews logged yet today." : "今天还没有复习记录，打开悬浮窗开始第一题吧！"}
                </div>
              ) : (
                <div className="space-y-2">
                  {summary.todayByDeck.map((d) => (
                    <div
                      key={d.deckId}
                      className="flex items-center justify-between gap-2 border-b pb-1.5 text-xs last:border-b-0 last:pb-0"
                      style={{ borderColor: borderCol }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium" style={{ color: textMain }}>
                          {d.deckName}
                        </div>
                        <div className="font-mono text-[10px]" style={{ color: textMuted }}>
                          {isEn
                            ? `${d.distinctCards} unique (${d.attempts} att) · ${d.dueRemaining} due`
                            : `${d.distinctCards} 张（${d.attempts} 次）· 剩 ${d.dueRemaining} 到期`}
                        </div>
                      </div>
                      <span
                        className="shrink-0 font-mono text-xs font-semibold tabular-nums"
                        style={{ color: d.accuracyPct >= 75 ? accentGreen : accentGold }}
                      >
                        {d.accuracyPct}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 14-Day Dual-Metric Trend & 7-Day Due Forecast */}
      {tab === "trend" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className={`${cardBg} lg:col-span-7`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium" style={{ color: textMain }}>
                {isEn ? "14-Day Review Volume & Pass Rate" : "近 14 日刷题量与通过率双趋势"}
              </span>
              <span className="font-mono text-[10px]" style={{ color: textMuted }}>
                {isEn ? "Bars = attempts · Line = pass rate %" : "柱形 = 作答数 · 折线 = 通过率%"}
              </span>
            </div>
            <div className="relative h-36 w-full pt-2">
              <div className="flex h-28 items-end gap-1.5">
                {summary.dailyTrend.map((pt, idx) => {
                  const hPct =
                    pt.attempts === 0
                      ? 4
                      : Math.max(10, Math.round((pt.attempts / maxTrendAttempts) * 100));
                  const isToday = idx === summary.dailyTrend.length - 1;
                  return (
                    <div key={pt.date} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex h-24 w-full items-end">
                        <div
                          className="w-full rounded-t-[2px] transition-all"
                          style={{
                            height: `${hPct}%`,
                            backgroundColor: isToday
                              ? accentGold
                              : pt.attempts > 0
                                ? accentCyan
                                : isSao
                                  ? "rgba(148,163,184,0.18)"
                                  : "var(--ps-hairline)",
                            opacity: isToday ? 1 : 0.78,
                          }}
                          title={
                            isEn
                              ? `${pt.date}: ${pt.distinctCards} unique (${pt.attempts} attempts), ${pt.accuracyPct}% passed, ${pt.studyMinutes}m`
                              : `${pt.date}：${pt.distinctCards} 张独立卡（${pt.attempts} 次）· 通过率 ${pt.accuracyPct}% · ${pt.studyMinutes} 分钟`
                          }
                        />
                      </div>
                      <span className="font-mono text-[9px] tabular-nums" style={{ color: textMuted }}>
                        {idx % 2 === 0 || isToday ? pt.date.slice(3) : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
              {/* Accuracy Line Overlay SVG */}
              <svg
                viewBox="0 0 140 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-x-0 top-2 h-24 w-full"
              >
                <polyline
                  fill="none"
                  stroke={accentGreen}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={summary.dailyTrend
                    .map((pt, idx) => {
                      const x = idx * 10 + 5;
                      const y = pt.attempts > 0 ? 100 - Math.max(5, Math.min(95, pt.accuracyPct)) : 96;
                      return `${x},${y}`;
                    })
                    .join(" ")}
                />
              </svg>
            </div>
          </div>

          <div className={`${cardBg} lg:col-span-5`}>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium" style={{ color: textMain }}>
                {isEn ? "7-Day Upcoming Review Load" : "未来 7 日到期复习压力预测"}
              </span>
              <span className="font-mono text-[10px]" style={{ color: accentGold }}>
                {isEn
                  ? `${summary.upcomingDue.reduce((a, b) => a + b.count, 0)} total`
                  : `未来 7 天共 ${summary.upcomingDue.reduce((a, b) => a + b.count, 0)} 张`}
              </span>
            </div>
            <div className="flex h-36 items-end gap-2 pt-3">
              {summary.upcomingDue.map((pt, idx) => {
                const hPct =
                  pt.count === 0 ? 5 : Math.max(14, Math.round((pt.count / maxUpcomingDue) * 100));
                return (
                  <div key={pt.date} className="flex flex-1 flex-col items-center gap-1">
                    <span className="font-mono text-[10px] tabular-nums" style={{ color: textSub }}>
                      {pt.count}
                    </span>
                    <div className="flex h-20 w-full items-end">
                      <div
                        className="w-full rounded-t-[3px]"
                        style={{
                          height: `${hPct}%`,
                          backgroundColor:
                            idx === 0 ? accentRed : pt.count > 0 ? accentCyan : borderCol,
                          opacity: idx === 0 ? 0.9 : 0.75,
                        }}
                        title={`${pt.date}: ${pt.count}`}
                      />
                    </div>
                    <span className="font-mono text-[9px] tabular-nums" style={{ color: textMuted }}>
                      {idx === 0 ? (isEn ? "Today" : "今日") : pt.date.slice(3)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Weakness Radar (Card Type Comparison + Top 5 Toughest Today) */}
      {tab === "weakness" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className={`${cardBg} space-y-3 lg:col-span-4`}>
            <div className="text-xs font-medium" style={{ color: textMain }}>
              {isEn ? "FSRS Pass Rate & Speed by Card Type" : "今日分题型表现对比"}
            </div>
            {[
              {
                label: isEn ? "MCQ (Choice)" : "选择题 (MCQ)",
                attempts: summary.mcqAttemptsToday,
                acc: summary.mcqAccuracyPct,
                avgMs: summary.mcqAvgMs,
                tone: "cyan" as const,
              },
              {
                label: isEn ? "Cloze (Recall)" : "填空卡 (Cloze)",
                attempts: summary.clozeAttemptsToday,
                acc: summary.clozeAccuracyPct,
                avgMs: summary.clozeAvgMs,
                tone: "gold" as const,
              },
            ].map((row) => (
              <div key={row.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: textMain }}>{row.label}</span>
                  <span className="font-mono text-[11px] tabular-nums" style={{ color: textSub }}>
                    {row.attempts > 0
                      ? `${row.acc}% · ${formatSec(row.avgMs)} (${row.attempts})`
                      : isEn
                        ? "No attempts"
                        : "今日暂无"}
                  </span>
                </div>
                {isSao ? (
                  <SaoHealthBar percent={row.attempts > 0 ? row.acc : 0} tone={row.tone} />
                ) : (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--ps-surface)]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${row.attempts > 0 ? row.acc : 0}%`,
                        backgroundColor: row.tone === "cyan" ? accentCyan : accentGold,
                      }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className={`${cardBg} space-y-2.5 lg:col-span-8`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: textMain }}>
                {isEn ? "Today's Toughest Cards (Most 'Again' Hits)" : "今日高频失误卡 TOP 5（重来最多）"}
              </span>
              {onOpenPostMatch && (
                <button
                  type="button"
                  onClick={onOpenPostMatch}
                  className="text-[11px] underline"
                  style={{ color: accentCyan }}
                >
                  {isEn ? "Open Post-Match Debrief" : "前往战后复盘"}
                </button>
              )}
            </div>
            {summary.toughestCardsToday.length === 0 ? (
              <div className="py-6 text-center text-xs" style={{ color: accentGreen }}>
                {isEn
                  ? "Zero 'Again' misses today — crisp retention!"
                  : "今日零「重来」失误记录，保持得非常稳！"}
              </div>
            ) : (
              <div className="space-y-2">
                {summary.toughestCardsToday.map((item) => (
                  <div
                    key={item.cardId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                    style={{ borderColor: borderCol }}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isSao ? (
                          <>
                            <SaoBadge tone="red">
                              {isEn ? `Again ×${item.againCountToday}` : `重来 ×${item.againCountToday}`}
                            </SaoBadge>
                            <SaoBadge tone="cyan">{item.cardType.toUpperCase()}</SaoBadge>
                            <SaoBadge tone="muted">{item.deckName}</SaoBadge>
                          </>
                        ) : (
                          <>
                            <span
                              className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                              style={{ backgroundColor: "var(--ps-negative-soft)", color: accentRed }}
                            >
                              {isEn ? `Again ×${item.againCountToday}` : `重来 ×${item.againCountToday}`}
                            </span>
                            <span className="font-mono text-[10px]" style={{ color: textMuted }}>
                              {item.cardType.toUpperCase()} · {item.deckName}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="truncate text-xs" style={{ color: textMain }}>
                        {item.questionPreview}
                      </div>
                    </div>
                    {isSao ? (
                      <SaoActionBtn
                        size="sm"
                        variant={item.flaggedForReview ? "danger" : "default"}
                        disabled={flaggingId === item.cardId}
                        onClick={() => void handleToggleFlag(item.cardId, !item.flaggedForReview)}
                      >
                        {item.flaggedForReview
                          ? isEn
                            ? "Flagged"
                            : "已标红"
                          : isEn
                            ? "Flag"
                            : "一键标红"}
                      </SaoActionBtn>
                    ) : (
                      <button
                        type="button"
                        disabled={flaggingId === item.cardId}
                        onClick={() => void handleToggleFlag(item.cardId, !item.flaggedForReview)}
                        className="ps-btn-secondary h-7 rounded-md px-2.5 text-[11px]"
                      >
                        {item.flaggedForReview
                          ? isEn
                            ? "Flagged"
                            : "已标红"
                          : isEn
                            ? "Flag"
                            : "一键标红"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (isSao) {
    return (
      <SaoHoloPanel accent="cyan" className="p-5">
        {content}
      </SaoHoloPanel>
    );
  }
  return <section className="ps-surface-card p-5">{content}</section>;
}
