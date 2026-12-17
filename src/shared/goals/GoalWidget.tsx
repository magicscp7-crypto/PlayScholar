import { ExtraWidgets } from "../components/PomodoroPill";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useGoals } from "./useGoals";
import { gapLabel } from "./goalPace";

const preference = "playscholar.overlayWidgets.showGoalGap";
const enabled = () => localStorage.getItem(preference) === "1";

export function GoalWidgetSetting() {
  const [show, setShow] = useState(enabled);
  const en = useTranslation().i18n.language.startsWith("en");
  return (
    <>
      <ExtraWidgets />
      <label className="flex items-center gap-2 py-2 text-xs">
        <input
          type="checkbox"
          checked={show}
          onChange={(event) => {
            localStorage.setItem(preference, event.target.checked ? "1" : "0");
            setShow(event.target.checked);
          }}
        />
        {en ? "Show learning goal in the overlay" : "在悬浮窗显示学习目标缺口"}
      </label>
    </>
  );
}

function Gap() {
  const { data, failed } = useGoals();
  const en = useTranslation().i18n.language.startsWith("en");
  if (!data || failed) return null;
  const next =
    data.goals.find((e) => !e.completed && e.gapToday !== 0) ??
    data.goals.find((e) => !e.completed) ??
    data.goals[0];
  return (
    <span
      className="max-w-40 truncate rounded bg-emerald-400/10 px-1.5 text-[11px] text-emerald-200"
      title={next?.goal.title}
    >
      {next
        ? gapLabel(next, en)
        : en
          ? data.overview.due + " due"
          : "待学 " + data.overview.due + " 张"}
    </span>
  );
}

export function GoalWidget() {
  const [show, setShow] = useState(enabled);
  useEffect(() => {
    const update = () => setShow(enabled());
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  return show ? <Gap /> : null;
}
