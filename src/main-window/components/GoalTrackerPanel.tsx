import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Target } from "lucide-react";
import { createScheduler } from "../../shared/fsrs/scheduler";
import { useGoals } from "../../shared/goals/useGoals";
import {
  dayDifference,
  estimateRecall,
  gapLabel,
  percent,
} from "../../shared/goals/goalPace";
import {
  deleteStudyGoal,
  getMemorySamples,
  saveStudyGoal,
  type StudyGoal,
  type GoalKind,
  type Evaluation,
} from "../../shared/ipc/goals";
import type { DeckRecord } from "../../shared/types";

function Recall({ item, en }: { item: Evaluation; en: boolean }) {
  const [text, setText] = useState("");
  useEffect(() => {
    let active = true;
    const scheduler = createScheduler();
    getMemorySamples(item.goal.id)
      .then((samples) => {
        if (!active) return;
        const result = estimateRecall(
          samples,
          item.goal.deadlineDate!,
          (d, s) => scheduler.forgetting_curve(d, s),
        );
        setText(result ? result.percent + "% (" + result.count + ")" : "—");
      })
      .catch(() => {
        if (active) setText("—");
      });
    return () => {
      active = false;
    };
  }, [item]);
  return (
    <span>
      {en
        ? "Expected recall without further review (sample size) "
        : "若期间不再复习，目标日预计记忆率（样本数） "}
      {text || "…"}
    </span>
  );
}

function GoalRow({
  item,
  en,
  onEdit,
  today,
  scope,
}: {
  item: Evaluation;
  en: boolean;
  onEdit: () => void;
  today: string;
  scope: string;
}) {
  const { goal, projectedCompletionDate: eta, riskLevel: risk } = item;
  const [open, setOpen] = useState(false);
  const deadline = goal.deadlineDate;
  const days = deadline ? dayDifference(today, deadline) : 0;
  const late = deadline && eta ? dayDifference(deadline, eta) : 0;
  const mastery = goal.goalType === "deck_mastery";
  return (
    <div className="border-t border-current/10 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="max-w-56 truncate" title={goal.title}>
          {goal.title}
        </strong>
        <span className="max-w-40 truncate opacity-70">{scope}</span>
        <span>
          {mastery
            ? percent(item.current, item.total) + " / " + goal.targetValue + "%"
            : item.current + " / " + item.target}
        </span>
        <progress
          aria-label={goal.title}
          className="h-1.5 w-24"
          max={Math.max(item.target, 1)}
          value={item.current}
        />
        <span className="ml-auto font-medium">{gapLabel(item, en)}</span>
        <button
          type="button"
          className="p-1"
          aria-label={(en ? "Edit " : "编辑 ") + goal.title}
          onClick={onEdit}
        >
          <Pencil size={13} />
        </button>
      </div>
      {item.excluded > 0 && (
        <div>
          {en ? "Removed from scope, not counted " : "移出范围，未计入已攻克 "}
          {item.excluded}
        </div>
      )}
      {deadline && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 opacity-80">
          <span>{deadline}</span>
          {risk === "overdue" ? (
            <span>{en ? "Overdue" : "已逾期"}</span>
          ) : (
            !item.completed && (
              <>
                <span>
                  {days === 0
                    ? en
                      ? "Due today"
                      : "今日截止"
                    : en
                      ? days + " days left"
                      : "还剩 " + days + " 天"}
                </span>
                {item.recommendedDailyPace != null && (
                  <span>
                    {en ? "Daily target " : "每日建议 "}
                    {item.recommendedDailyPace}
                    {en ? " cards" : " 张"}
                  </span>
                )}
                {eta && (
                  <span>
                    {en ? "Estimated finish " : "预计完成 "}
                    {eta}
                  </span>
                )}
                {late > 0 && (
                  <strong className="text-amber-600">
                    {en ? late + " days behind" : "预计延期 " + late + " 天"}
                  </strong>
                )}
                {risk === "insufficient_data" && (
                  <span>
                    {en
                      ? "No reliable trend yet"
                      : "尚无稳定增长趋势，暂无法预测"}
                  </span>
                )}
              </>
            )
          )}
          {days >= 0 && (
            <button
              type="button"
              aria-expanded={open}
              className="underline underline-offset-2"
              onClick={() => setOpen(!open)}
            >
              {en ? "Recall estimate" : "记忆率估算"}
            </button>
          )}
          {open && days >= 0 && <Recall item={item} en={en} />}
        </div>
      )}
    </div>
  );
}

interface Props {
  decks: DeckRecord[];
  sao?: boolean;
  onStart: () => void;
}
export function GoalTrackerPanel({ decks, sao, onStart }: Props) {
  const en = useTranslation().i18n.language.startsWith("en");
  const { data, failed } = useGoals();
  const [draft, setDraft] = useState<StudyGoal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (draft && !dialog.current?.open) dialog.current?.showModal();
  }, [draft]);
  if (!data)
    return failed ? (
      <p role="alert">{en ? "Could not load goals" : "无法载入学习目标"}</p>
    ) : null;
  const m = data.overview;
  const accent = sao ? "var(--sao-cyan)" : "var(--ps-accent)";
  const bg = sao ? "var(--sao-panel-elevated)" : "var(--ps-card)";
  const kinds = {
    daily_focus_minutes: en ? "Daily focus (minutes)" : "每日专注分钟",
    daily_attempts: en ? "Daily attempts" : "每日总作答次数",
    daily_study_minutes: en ? "Daily study (minutes)" : "每日学习总分钟",
    daily_reviews: en ? "Daily reviews" : "每日复习次数",
    deck_mastery: en ? "Mastery (%)" : "掌握率（%）",
    weakness_clearance: en ? "Weak cards to clear" : "攻克薄弱卡（张）",
  };
  const all = en ? "All review decks" : "全部复习牌组";
  const edit = (g: StudyGoal) => {
    setError("");
    setDeleting(false);
    setDraft(g);
  };
  const submit = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      if (deleting && draft.id) await deleteStudyGoal(draft.id);
      else
        await saveStudyGoal({
          ...draft,
          title: draft.title.trim() || kinds[draft.goalType],
        });
      setDraft(null);
    } catch (e) {
      const message = String(e);
      setError(
        message.startsWith("weak_limit:")
          ? (en ? "Available weak cards: " : "目前可选薄弱卡数量为 ") +
              message.split(":")[1]
          : en
            ? "Could not save. Check the goal and deck."
            : "操作失败，请检查目标数值和牌组。",
      );
    } finally {
      setBusy(false);
    }
  };
  const input =
    "block mt-1 w-full rounded-md border border-current/25 bg-transparent px-3 py-2 text-sm";
  return (
    <section
      className="my-3 rounded-xl border px-4 py-3 text-xs tabular-nums"
      style={{
        background: bg,
        borderColor: sao ? "var(--sao-gold-soft)" : "var(--ps-hairline)",
        color: sao ? "var(--sao-text)" : "var(--ps-text)",
      }}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Target size={17} style={{ color: accent }} />
        <h3 className="text-sm font-semibold">
          {en ? "Learning goals" : "学习目标"}
        </h3>
        <span>
          {en ? "Seen " : "已接触 "}
          {percent(m.seen, m.total)}
        </span>
        <span>
          {en ? "Mastered " : "已掌握 "}
          {percent(m.mastered, m.total)}
          {data.masteryDelta != null && (
            <span className="ml-1 opacity-70">
              {en ? "Recent " : "近期 "}
              {data.masteryDelta > 0 ? "+" : ""}
              {data.masteryDelta}
            </span>
          )}
        </span>
        <button
          type="button"
          className="ml-auto flex items-center gap-1 py-1 font-medium"
          style={{ color: accent }}
          onClick={() =>
            edit({
              id: null,
              title: "",
              deckId: null,
              goalType: "daily_reviews",
              targetValue: 20,
              deadlineDate: null,
            })
          }
        >
          <Plus size={15} />
          {en ? "New goal" : "添加目标"}
        </button>
      </div>
      <div className="my-2 flex flex-wrap items-center gap-3">
        {!m.total ? (
          <span>{en ? "No eligible cards" : "暂无可学卡"}</span>
        ) : (
          <>
            <span>
              {!m.due
                ? en
                  ? "All clear today"
                  : "今日已清"
                : en
                  ? "Due for review " +
                    (m.due - m.newDue) +
                    " · New " +
                    m.newDue
                  : "待复习 " +
                    (m.due - m.newDue) +
                    " 张 · 可新学 " +
                    m.newDue +
                    " 张"}
            </span>
            <span>
              {en ? "Weak " : "薄弱 "}
              {m.weak}
            </span>
            <span>
              {en ? "Reviews today " : "今日已复习 "}
              {m.reviews}
              {en ? "" : " 次"}
            </span>
          </>
        )}
        {m.due > 0 && (
          <button
            type="button"
            className="ml-auto rounded-md px-3 py-1.5 font-medium"
            style={{
              background: accent,
              color: sao ? "#101820" : "var(--ps-accent-ink)",
            }}
            onClick={onStart}
          >
            {en ? "Start today's queue" : "开始今日任务"}
          </button>
        )}
      </div>
      {data.goals.slice(0, more ? undefined : 3).map((item) => (
        <GoalRow
          key={item.goal.id}
          item={item}
          en={en}
          today={data.today}
          scope={decks.find((d) => d.id === item.goal.deckId)?.name ?? all}
          onEdit={() => edit(item.goal)}
        />
      ))}
      {data.goals.length > 3 && (
        <button type="button" onClick={() => setMore(!more)}>
          {more ? (en ? "Show less" : "收起") : en ? "Show all" : "查看全部"}
        </button>
      )}
      {draft && (
        <dialog
          ref={dialog}
          onCancel={() => setDraft(null)}
          aria-labelledby="study-goal-title"
          className="m-auto w-[min(92vw,400px)] rounded-xl p-5 shadow-xl backdrop:bg-black/50"
          style={{
            background: sao ? "var(--sao-bg-mid)" : bg,
            color: "inherit",
          }}
        >
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <h3 id="study-goal-title" className="text-base font-semibold">
              {draft.id
                ? en
                  ? "Edit goal"
                  : "编辑目标"
                : en
                  ? "New goal"
                  : "添加目标"}
            </h3>
            <label className="block">
              {en ? "Title (optional)" : "名称（可选）"}
              <input
                className={input}
                placeholder={kinds[draft.goalType]}
                maxLength={80}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label className="block">
              {en ? "Review deck" : "复习牌组"}
              <select
                className={input}
                style={{ background: bg }}
                value={draft.deckId ?? ""}
                disabled={
                  !!draft.id ||
                  [
                    "daily_focus_minutes",
                    "daily_study_minutes",
                    "daily_attempts",
                  ].includes(draft.goalType)
                }
                onChange={(e) =>
                  setDraft({ ...draft, deckId: e.target.value || null })
                }
              >
                <option value="">{all}</option>
                {decks
                  .filter((d) => !d.deckKind || d.deckKind === "review")
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              {en ? "Measure" : "目标类型"}
              <select
                className={input}
                style={{ background: bg }}
                disabled={!!draft.id}
                value={draft.goalType}
                onChange={(e) => {
                  const goalType = e.target.value as GoalKind;
                  setDraft({
                    ...draft,
                    goalType,
                    deckId: [
                      "daily_focus_minutes",
                      "daily_study_minutes",
                      "daily_attempts",
                    ].includes(goalType)
                      ? null
                      : draft.deckId,
                    targetValue: goalType.endsWith("_minutes")
                      ? 25
                      : goalType.startsWith("daily_")
                        ? 20
                        : goalType === "deck_mastery"
                          ? 85
                          : 1,
                    deadlineDate: null,
                  });
                }}
              >
                {Object.entries(kinds).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              {kinds[draft.goalType]}
              <input
                className={input}
                required
                type="number"
                min={1}
                max={draft.goalType === "deck_mastery" ? 100 : 1000000}
                value={draft.targetValue || ""}
                onChange={(e) =>
                  setDraft({ ...draft, targetValue: Number(e.target.value) })
                }
              />
            </label>
            {!draft.goalType.startsWith("daily_") && (
              <label className="block">
                {en
                  ? "Deadline (leave blank for ongoing study)"
                  : "截止日期（留空即长期学习）"}
                <input
                  className={input}
                  type="date"
                  value={draft.deadlineDate ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, deadlineDate: e.target.value || null })
                  }
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="flex items-center gap-3 pt-2">
              {draft.id && (
                <button
                  type="button"
                  className="text-red-500"
                  disabled={busy}
                  onClick={() => setDeleting(!deleting)}
                >
                  {deleting
                    ? en
                      ? "Keep goal"
                      : "保留目标"
                    : en
                      ? "Delete"
                      : "删除"}
                </button>
              )}
              <button
                type="button"
                className="ml-auto"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                {en ? "Cancel" : "取消"}
              </button>
              <button
                disabled={busy}
                formNoValidate={deleting}
                className="rounded-md px-3 py-2"
                style={{
                  background: deleting ? "#b91c1c" : accent,
                  color: deleting
                    ? "white"
                    : sao
                      ? "#101820"
                      : "var(--ps-accent-ink)",
                }}
              >
                {deleting
                  ? en
                    ? "Confirm deletion"
                    : "确认删除"
                  : en
                    ? "Save"
                    : "保存"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}
