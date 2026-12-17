import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { subscribeDataChanged } from "../ipc/db";
import { isTauriRuntime } from "../ipc/overlay";
import { getGoalsEvaluation, type GoalDashboard } from "../ipc/goals";

export function useGoals() {
  const [data, setData] = useState<GoalDashboard>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let generation = 0,
      timer = 0,
      disposed = false;
    const reload = async () => {
      if (disposed) return;
      const seq = ++generation;
      try {
        const next = await getGoalsEvaluation();
        if (seq === generation && !disposed) {
          setData(next);
          setFailed(false);
        }
      } catch (error) {
        console.error("Goal refresh failed", error);
        if (seq === generation && !disposed) setFailed(true);
      }
    };
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 120);
    };
    const sub = subscribeDataChanged(changed);
    const stats = listen("playscholar://study-stats", changed);
    void reload();
    const tick = window.setInterval(reload, 60000);
    window.addEventListener("focus", changed);
    return () => {
      disposed = true;
      void stats.then((fn) => fn());
      void sub.then((fn) => fn());
      window.clearTimeout(timer);
      window.clearInterval(tick);
      window.removeEventListener("focus", changed);
    };
  }, []);
  return { data, failed };
}
