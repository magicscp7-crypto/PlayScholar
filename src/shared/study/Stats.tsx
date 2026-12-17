import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BookOpen,
  Clock3,
  CheckCircle2,
  Layers,
  ChevronDown,
} from "lucide-react";
import { isTauriRuntime } from "../ipc/overlay";
import type { CourseRecord, DeckRecord } from "../types";
import { readingKey } from "./activity";
import type { GameSessionReport } from "../ipc/feedback";

type Summary = {
  day: string;
  since: number;
  total: number | null;
  focus: number;
  answer: number;
  read: number;
  estimated: number;
  attempts: number;
  unique: number;
  fresh: number;
  correct: number;
  objective: number;
  remembered: number;
  assessed: number;
  passed: number;
  reviews: number;
  earned: number;
  improved: number;
  mastered: number;
  counts: Record<string, number>;
  times: Record<string, number>;
  xp: number;
  dust: number;
  elapsed: number;
};
type Session = {
  id: string;
  start: number;
  end: number;
  kind: string;
  label?: string;
};
type Segment = { start: number; end: number; kind: string; surface: string };
const useEn = () => useTranslation().i18n.language.startsWith("en");
const date = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
const pct = (n: number, d: number, en: boolean) =>
  d ? Math.round((n * 100) / d) + "%" : en ? "No data" : "暂无数据";
const dur = (ms: number | null, en: boolean) => {
  if (ms === null) return "—";
  const m = Math.floor(ms / 60000),
    s = Math.floor(ms / 1000) % 60;
  return m
    ? m + (en ? "m" : "分") + (s ? s + (en ? "s" : "秒") : "")
    : s + (en ? "s" : "秒");
};
const names: Record<string, [string, string]> = {
  focus: ["专注计时", "Focus"],
  timer: ["计时器", "Timer"],
  free: ["自由专注", "Free focus"],
  read: ["阅读", "Reading"],
  review: ["普通复习", "Review"],
  learn: ["初学练习", "Practice"],
  dynamic: ["动态题", "Dynamic"],
  vocab: ["词汇训练", "Vocabulary"],
  exam: ["模拟考", "Exam"],
  game: ["游戏间隙", "In game"],
  main: ["主窗口", "Main"],
  overlay: ["悬浮窗", "Overlay"],
  unknown: ["历史记录", "Legacy"],
};
const label = (k: string, en: boolean) => names[k]?.[en ? 1 : 0] ?? k;

function useQuery<T>(
  command: string,
  args: object,
  enabled = true,
  seconds = 0,
) {
  const [data, set] = useState<T>();
  const [error, fail] = useState(false);
  const key = JSON.stringify(args);
  useEffect(() => {
    set(undefined);
    fail(false);
    if (!enabled || !isTauriRuntime()) return;
    let disposed = false,
      serial = 0,
      debounce = 0;
    const refresh = () => {
      const request = ++serial;
      void invoke<T>(command, JSON.parse(key))
        .then((result) => {
          if (!disposed && request === serial) {
            set(result);
            fail(false);
          }
        })
        .catch((e) => {
          if (!disposed && request === serial) {
            console.error(command, e);
            fail(true);
          }
        });
    };
    const trigger = () => {
      clearTimeout(debounce);
      debounce = window.setTimeout(refresh, 100);
    };
    refresh();
    const subs = ["data-changed", "study-stats", "study-round"].map((k) =>
      listen("playscholar://" + k, trigger),
    );
    const timer = seconds ? window.setInterval(refresh, seconds * 1000) : 0;
    return () => {
      disposed = true;
      clearTimeout(debounce);
      clearInterval(timer);
      subs.forEach((s) => void s.then((fn) => fn()));
    };
  }, [key, command, enabled, seconds]);
  return { data, error };
}
const field =
  "max-w-full rounded-md border border-current/20 bg-[var(--ps-card)] px-2 py-1.5 text-xs";
function Measures({ s, round = false }: { s: Summary; round?: boolean }) {
  const en = useEn();
  const items = [
    [en ? "Focus" : "计时专注", dur(s.focus, en)],
    [en ? "Answering" : "作答用时", dur(s.answer, en)],
    [en ? "Reading" : "阅读用时", dur(s.read, en)],
    [en ? "Self recall" : "自评记住率", pct(s.remembered, s.assessed, en)],
    [en ? "FSRS pass" : "FSRS 通过率", pct(s.passed, s.reviews, en)],
    [en ? "Rewarded reviews" : "奖励有效次数", s.earned],
    [en ? "Newly mastered" : "新增掌握", s.mastered],
    [en ? "Weak items improved" : "薄弱项改善", s.improved],
    [en ? "New cards" : "首次复习", s.fresh],
  ];
  return (
    <>
      <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
        {items.map(([k, v]) => (
          <div key={k} className="rounded-lg bg-current/5 p-2">
            <dt className="opacity-70">{k}</dt>
            <dd className="mt-1 font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {round && (
        <p className="mt-2 text-xs">
          {en ? "Companion growth" : "伙伴成长"} +{s.xp} XP · ✦ +{s.dust}{" "}
          {en ? "stardust" : "星尘"}
        </p>
      )}
    </>
  );
}

export function StudyOverview({
  courses,
  decks,
  sao = false,
}: {
  courses: CourseRecord[];
  decks: DeckRecord[];
  sao?: boolean;
}) {
  const en = useEn();
  const [open, toggle] = useState(false);
  const [period, choose] = useState("1");
  const [from, setFrom] = useState(date(-6)),
    [to, setTo] = useState(date());
  const [course, setCourse] = useState(""),
    [deck, setDeck] = useState(""),
    [kind, setKind] = useState(""),
    [surface, setSurface] = useState("");
  const custom = period === "custom";
  const start = custom
      ? from
      : period === "0"
        ? date(-1)
        : date(1 - Number(period)),
    end = custom ? to : period === "0" ? date(-1) : date();
  const valid = !!start && !!end && start <= end;
  const filter = open
    ? {
        from: start,
        to: end,
        course: course || undefined,
        deck: deck || undefined,
        kind: kind || undefined,
        surface: surface || undefined,
      }
    : {};
  const { data: s, error } = useQuery<Summary>(
    "get_study_summary",
    { filter },
    !open || valid,
    open ? 15 : 10,
  );
  const trends = useQuery<Summary[]>(
    "get_study_trends",
    { filter },
    open && valid,
  );
  const [limit, more] = useState(25);
  const [showEvents, timeline] = useState(false);
  const events = useQuery<Segment[]>(
    "get_study_timeline",
    { filter, limit: limit + 1 },
    open && valid && showEvents,
  );
  useEffect(() => more(25), [course, deck, kind, surface, start, end]);
  const accent = sao ? "var(--sao-cyan)" : "var(--ps-accent)";
  const max = Math.max(1, ...(trends.data ?? []).map((d) => d.attempts));
  const cards = s
    ? ([
        [
          Clock3,
          en ? "Study time" : "学习时长",
          dur(s.total, en),
          (en ? "Focus " : "专注 ") + dur(s.focus, en),
        ],
        [
          CheckCircle2,
          en ? "Attempts" : "作答次数",
          s.attempts,
          (en ? "Repeated " : "重复 ") + (s.attempts - s.unique),
        ],
        [
          Layers,
          en ? "Unique questions" : "独立题目",
          s.unique,
          (en ? "New cards " : "新卡 ") + s.fresh,
        ],
        [
          BookOpen,
          en ? "Objective accuracy" : "客观正确率",
          pct(s.correct, s.objective, en),
          s.objective
            ? s.correct + "/" + s.objective
            : en
              ? "Excludes self ratings"
              : "不含自评",
        ],
      ] as const)
    : [];
  const selector = (
    current: string,
    set: (v: string) => void,
    placeholder: string,
    items: string[],
  ) => (
    <select
      className={field}
      aria-label={placeholder}
      value={current}
      onChange={(e) => set(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {items.map((x) => (
        <option key={x} value={x}>
          {label(x, en)}
        </option>
      ))}
    </select>
  );
  return (
    <section
      className={
        "space-y-3 rounded-xl border p-4 " +
        (sao ? "mt-4" : "bg-[var(--ps-card)]")
      }
      style={{ borderColor: sao ? "var(--sao-border)" : "var(--ps-hairline)" }}
    >
      <div className="flex items-center justify-between text-xs">
        <h2 className="font-semibold">
          {open
            ? en
              ? "Study details"
              : "学习明细"
            : en
              ? "Today"
              : "今日学习"}
        </h2>
        <button
          onClick={() => toggle(!open)}
          aria-expanded={open}
          style={{ color: accent }}
          className="inline-flex items-center gap-1"
        >
          {open ? (en ? "Close" : "收起") : en ? "Explore" : "查看明细"}
          <ChevronDown size={14} className={open ? "rotate-180" : ""} />
        </button>
      </div>
      {open && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={field}
            value={period}
            aria-label={en ? "Period" : "日期范围"}
            onChange={(e) => choose(e.target.value)}
          >
            {["1", "0", "7", "30", "custom"].map((x, i) => (
              <option value={x} key={x}>
                {
                  (en
                    ? [
                        "Today",
                        "Yesterday",
                        "Last 7 days",
                        "Last 30 days",
                        "Custom",
                      ]
                    : ["今日", "昨日", "近 7 天", "近 30 天", "自定义"])[i]
                }
              </option>
            ))}
          </select>
          {custom && (
            <>
              <input
                className={field}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              –
              <input
                className={field}
                type="date"
                min={from}
                max={date()}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          )}
          <select
            className={field}
            value={course}
            onChange={(e) => {
              setCourse(e.target.value);
              setDeck("");
            }}
          >
            <option value="">{en ? "All courses" : "所有课程"}</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            className={field}
            value={deck}
            onChange={(e) => setDeck(e.target.value)}
          >
            <option value="">{en ? "All decks" : "所有卡组"}</option>
            {decks
              .filter((d) => !course || course === d.courseId)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
          {selector(kind, setKind, en ? "All activities" : "全部学习类型", [
            "review",
            "learn",
            "vocab",
            "dynamic",
            "exam",
            "read",
            "focus",
          ])}
          {selector(surface, setSurface, en ? "All contexts" : "全部场景", [
            "main",
            "overlay",
            "game",
            "timer",
          ])}
        </div>
      )}
      {open && !valid ? (
        <p>{en ? "Check date range" : "请检查日期范围"}</p>
      ) : error ? (
        <p role="alert">
          {en ? "Unable to read statistics" : "暂时无法读取统计"}
        </p>
      ) : (
        s && (
          <>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {cards.map(([Icon, title, value, hint]) => (
                <button
                  key={title}
                  onClick={() => toggle(true)}
                  className="rounded-lg p-2 text-left hover:bg-current/5"
                >
                  <span className="flex items-center gap-2 text-xs opacity-80">
                    <Icon size={14} style={{ color: accent }} />
                    {title}
                  </span>
                  <strong className="my-1 block text-xl font-semibold tabular-nums">
                    {value}
                  </strong>
                  <span className="block text-[11px] opacity-70">{hint}</span>
                </button>
              ))}
            </div>
            {(s.total == null ||
              new Date((open ? start : s.day) + "T00:00:00").getTime() <
                s.since) && (
              <p className="text-[11px] opacity-70">
                {s.total == null
                  ? en
                    ? "Incomplete historical time"
                    : "缺少完整时间记录"
                  : (en
                      ? "Merged time tracked since "
                      : "去重时长自以下时间起算 ") +
                    new Date(s.since).toLocaleString()}{" "}
                {s.estimated > 0 &&
                  (en ? " · Legacy estimate " : " · 历史作答估时 ") +
                    dur(s.estimated, en)}
              </p>
            )}
            {open && (
              <>
                <p className="text-xs opacity-70">
                  {start} – {end}
                </p>
                <Measures s={s} />
                <p className="text-xs opacity-70">
                  {en
                    ? "Overlaps count once. Unassigned focus time only appears under all courses and decks."
                    : "重叠时段只计一次。未绑定课程的专注时间仅计入全局。"}{" "}
                  {en
                    ? "Self recall uses Good or Easy. Legacy reviews without grading details only count toward FSRS pass rate."
                    : "自评记住率按良好或简单计算。无法区分判题方式的历史复习仅参与 FSRS 通过率计算。"}
                </p>
                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="space-y-2 text-xs">
                    <h3 className="font-medium">
                      {en ? "Time distribution" : "时间与作答分布"}
                    </h3>
                    {[
                      "focus",
                      "read",
                      "review",
                      "learn",
                      "vocab",
                      "dynamic",
                      "exam",
                    ].map((k) => (
                      <div
                        key={k}
                        className="grid grid-cols-[6rem_1fr_8rem] items-center gap-2"
                      >
                        <span>{label(k, en)}</span>
                        <div className="h-1.5 overflow-hidden rounded bg-current/10">
                          <div
                            style={{
                              width:
                                Math.min(
                                  100,
                                  ((s.times[k] ?? 0) * 100) /
                                    Math.max(1, s.total ?? 0),
                                ) + "%",
                              background: accent,
                            }}
                            className="h-full"
                          />
                        </div>
                        <span className="text-right tabular-nums">
                          {s.counts[k]
                            ? s.counts[k] + (en ? " answers · " : " 次 · ")
                            : ""}
                          {s.total == null ? "—" : dur(s.times[k] ?? 0, en)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="text-xs">
                    <h3>
                      {en
                        ? "Daily attempts · Objective accuracy · New mastery"
                        : "每日作答 · 客观正确率 · 新增掌握"}
                    </h3>
                    <div className="mt-2 max-h-48 space-y-2 overflow-auto">
                      {trends.error
                        ? en
                          ? "Try a shorter date range"
                          : "请缩短查询日期范围"
                        : trends.data?.map((d) => (
                            <div
                              key={d.day}
                              className="grid grid-cols-[5rem_1fr_3rem_4rem_2rem] items-center gap-2 text-right tabular-nums"
                            >
                              <span>{d.day.slice(2)}</span>
                              <div
                                className="h-2 rounded"
                                style={{
                                  width: (d.attempts * 100) / max + "%",
                                  background: accent,
                                }}
                              />
                              <span>{d.attempts}</span>
                              <span>{pct(d.correct, d.objective, en)}</span>
                              <span>+{d.mastered}</span>
                            </div>
                          ))}
                    </div>
                  </div>
                </div>
                <details
                  className="text-xs"
                  open={showEvents}
                  onToggle={(e) => timeline(e.currentTarget.open)}
                >
                  <summary className="cursor-pointer">
                    {en ? "Activity timeline" : "学习活动时间轴"}
                  </summary>
                  {events.error
                    ? en
                      ? "Unable to load timeline"
                      : "时间轴读取失败"
                    : events.data?.length === 0
                      ? en
                        ? "No data"
                        : "暂无数据"
                      : null}
                  <div className="max-h-56 overflow-auto">
                    {events.data?.slice(0, limit).map((v, i) => (
                      <div
                        key={i}
                        className="flex justify-between gap-2 py-1 tabular-nums"
                      >
                        <time>
                          {new Date(v.start).toLocaleString()} –{" "}
                          {new Date(v.end).toLocaleTimeString()}
                        </time>
                        <span>
                          {label(v.kind, en)} · {label(v.surface, en)} ·{" "}
                          {dur(v.end - v.start, en)}
                        </span>
                      </div>
                    ))}
                    {(events.data?.length ?? 0) > limit && (
                      <button
                        className={field}
                        onClick={() => more(limit + 50)}
                      >
                        {en ? "More" : "加载更多"}
                      </button>
                    )}
                  </div>
                </details>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}

export function ReadingOption() {
  const en = useEn();
  const [on, set] = useState(() => localStorage.getItem(readingKey) !== "0");
  return (
    <label className="flex items-center gap-2 text-xs">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          localStorage.setItem(readingKey, e.target.checked ? "1" : "0");
          set(e.target.checked);
        }}
      />
      {en
        ? "Track active reading · Pauses after 2 minutes of inactivity"
        : "自动记录应用内阅读时长 · 2 分钟无操作暂停"}
    </label>
  );
}

function Round({ id, live = false }: { id: string; live?: boolean }) {
  const en = useEn();
  const { data: s, error } = useQuery<Summary>(
    "get_study_session_report",
    { id },
    !!id,
    live ? 5 : 0,
  );
  if (!s || error) return null;
  return (
    <div className="space-y-2 py-2 text-xs">
      <p className="tabular-nums">
        {live ? (en ? "This session" : "本轮") : en ? "Study" : "学习"}{" "}
        {dur(s.total, en)} · {s.attempts} {en ? "attempts" : "次作答"} ·{" "}
        {s.unique} {en ? "unique" : "道独立题"} ·{" "}
        {en ? "Accuracy" : "客观正确率"} {pct(s.correct, s.objective, en)}
      </p>
      {!live && (
        <>
          <p>
            {en ? "Elapsed time" : "会话总用时"} {dur(s.elapsed, en)}
          </p>
          <Measures s={s} round />
        </>
      )}
    </div>
  );
}
export function SessionHistory({
  live,
  selected,
}: {
  live: string;
  selected: string;
}) {
  const en = useEn();
  const [day, setDay] = useState("");
  const [id, pick] = useState(selected);
  const { data } = useQuery<Session[]>("list_study_sessions", {
    day: day || null,
  });
  useEffect(() => {
    pick(selected);
    setDay("");
  }, [selected]);
  return (
    <>
      {live && <Round id={live} live />}
      <details
        className="mt-3 border-t border-current/10 pt-2 text-xs"
        open={!!selected || undefined}
      >
        <summary className="cursor-pointer font-medium">
          {en ? "Session history" : "学习会话与历史报告"}
        </summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="date"
            aria-label={en ? "Session date" : "会话日期"}
            className={field}
            value={day}
            onChange={(e) => {
              setDay(e.target.value);
              pick("");
            }}
          />
          <select
            className={field}
            aria-label={en ? "Session" : "学习会话"}
            value={id}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">{en ? "Select session" : "选择记录"}</option>
            {data?.map((v) => (
              <option key={v.id} value={v.id}>
                {new Date(v.start).toLocaleString()} · {label(v.kind, en)}{" "}
                {v.label} · {dur(v.end - v.start, en)}
              </option>
            ))}
          </select>
        </div>
        {id && <Round id={id} />}
      </details>
    </>
  );
}
export function GameResult({ report: r }: { report: GameSessionReport }) {
  const en = useEn();
  return (
    <>
      {r.displayName} · {en ? "Game" : "游戏"} {dur(r.elapsedMs, en)} ·{" "}
      {en ? "Study" : "学习"} {dur(r.studyMs, en)} (
      {pct(r.studyMs, r.elapsedMs, en)}) · {r.reviewedCount}{" "}
      {en ? "attempts" : "次作答"} · {en ? "Objective accuracy" : "客观正确率"}{" "}
      {pct(r.correctCount, r.correctCount + r.wrongCount, en)} ·{" "}
      {en ? "Newly mastered" : "新增掌握"} {r.mastered} ·{" "}
      {en ? "Improved" : "改善"} {r.improved}
    </>
  );
}

export function StudyStrip({ count }: { count: number }) {
  const en = useEn();
  const read = () => localStorage.getItem("ps.studyStrip") === "1";
  const [on, set] = useState(read);
  useEffect(() => {
    const sync = () => set(read());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const { data } = useQuery<Summary>(
    "get_study_summary",
    { filter: {} },
    on,
    30,
  );
  if (!on || !data) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 py-1 text-[10px] tabular-nums opacity-85">
      <span>
        {en ? "Today" : "今日"} {dur(data.total, en)} · {data.attempts}{" "}
        {en ? "attempts" : "次"}
      </span>
      <span>
        {en ? "Session" : "本轮"} {count} {en ? "attempts" : "次"}
      </span>
    </div>
  );
}
