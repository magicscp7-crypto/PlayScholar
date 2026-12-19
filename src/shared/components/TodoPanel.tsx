import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import {
  getOverlayState,
  subscribeOverlayState,
  isTauriRuntime,
} from "../ipc/overlay";
import { playSubtleChime } from "../audio/ttsEngine";
import { profileLabel } from "../profileDisplay";
import type { GameProfileRecord, OverlayRuntimeState } from "../types";
export interface Policy {
  post: number;
  pause: number;
  strength: number;
  rest: number;
  seconds: number;
  every: number;
  keywords: string;
  cooldown: number;
  samples: string;
}
export interface TaskGate {
  id: string;
  ids: string[];
  required: number;
  strength: number;
  done: number;
  source: string;
}
interface Task {
  id: string;
  title: string;
  notes: string;
  due: string;
  daily: boolean;
  priority: number;
  done: boolean;
}
interface Info {
  profile: string;
  policy: Policy;
  tasks: Task[];
}
const send = (op: string, value: unknown = {}) =>
  invoke<Info>("todo_command", { op, value });
const blank = {
  id: "",
  title: "",
  notes: "",
  due: "",
  daily: false,
  priority: 2,
  done: false,
};
export function TodoPanel({
  overlay,
  profiles,
}: {
  overlay: OverlayRuntimeState;
  profiles: GameProfileRecord[];
}) {
  const [data, set] = useState<Info>();
  const [draft, edit] = useState(blank);
  const [cfg, config] = useState<Policy>();
  const [error, fail] = useState("");
  const en = useTranslation().i18n.language.startsWith("en");
  const offline = overlay.activeSafetyTier === "offline_emulator";
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    const sync = () =>
      send("list")
        .then((r) => {
          if (active) set(r);
        })
        .catch((e) => fail(String(e)));
    const sub = listen("playscholar://tasks", sync);
    void sync();
    config(undefined);
    const interval = setInterval(sync, 60000);
    return () => {
      active = false;
      clearInterval(interval);
      void sub.then((f) => f());
    };
  }, [overlay.activeProfileId]);
  const run = async (op: string, v: unknown) => {
    try {
      fail("");
      await send(op, v);
      return true;
    } catch (e) {
      fail(String(e));
      return false;
    }
  };
  if (!data) return error ? <p>{error}</p> : null;
  const c = cfg ?? data.policy;
  const sort = (id: string, target: string) => {
    const ids = data.tasks.map((t) => t.id).filter((i) => i !== id);
    if (!data.tasks.some((t) => t.id === id)) return;
    ids.splice(Math.max(0, ids.indexOf(target)), 0, id);
    void run("sort", { ids });
  };
  const field =
    "min-w-0 rounded border border-current/20 bg-transparent px-2 py-1.5";
  return (
    <details className="my-3 rounded-xl border border-current/10 p-3 text-xs">
      <summary className="cursor-pointer font-medium">
        {en ? "Personal tasks" : "独立待办"}　
        {data.tasks.filter((t) => !t.done).length}
      </summary>
      {error && <p role="alert">{error}</p>}
      <form
        className="my-3 flex gap-2 flex-wrap"
        onSubmit={async (e) => {
          e.preventDefault();
          if (draft.title.trim() && (await run("save", draft))) edit(blank);
        }}
      >
        <input
          className={field + " flex-1"}
          maxLength={240}
          placeholder={en ? "New task" : "输入待办，回车添加"}
          value={draft.title}
          onChange={(e) => edit({ ...draft, title: e.target.value })}
        />
        <label className="self-center">
          <input
            type="checkbox"
            checked={draft.daily}
            onChange={(e) => edit({ ...draft, daily: e.target.checked })}
          />{" "}
          {en ? "Daily" : "每日"}
        </label>
        <button className="px-3 rounded bg-[var(--ps-accent)] text-[var(--ps-accent-ink)]">
          {draft.id ? (en ? "Save" : "保存") : en ? "Add" : "添加"}
        </button>
        {draft.id && (
          <button type="button" onClick={() => edit(blank)}>
            ×
          </button>
        )}
        <details className="basis-full">
          <summary className="cursor-pointer opacity-70">
            {en ? "Notes, priority & date" : "备注、优先级与日期"}
          </summary>
          <input
            className={field}
            value={draft.notes}
            onChange={(e) => edit({ ...draft, notes: e.target.value })}
          />
          <input
            className={field}
            type="date"
            value={draft.due}
            onChange={(e) => edit({ ...draft, due: e.target.value })}
          />
          <select
            className={field}
            value={draft.priority}
            onChange={(e) => edit({ ...draft, priority: +e.target.value })}
          >
            {[1, 2, 3].map((i) => (
              <option key={i} value={i}>
                P{i}
              </option>
            ))}
          </select>
        </details>
      </form>
      {data.tasks.map((t) => (
        <div
          key={t.id}
          className="flex items-center gap-2 border-t border-current/10 py-2"
          draggable
          onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => sort(e.dataTransfer.getData("text/plain"), t.id)}
        >
          <input
            type="checkbox"
            aria-label={t.title}
            checked={t.done}
            onChange={() => void run("check", { id: t.id, done: !t.done })}
          />
          <button
            className={
              "text-left flex-1 " + (t.done ? "line-through opacity-60" : "")
            }
            onClick={() => edit(t)}
          >
            {t.title}{" "}
            <small>
              {t.daily ? "↻" : ""} P{t.priority} {t.due} {t.notes}
            </small>
          </button>
          <button onClick={() => sort(t.id, data.tasks[0].id)}>↑</button>
          <button
            onClick={() => {
              if (confirm((en ? "Delete " : "删除待办 ") + t.title + "?"))
                void run("delete", t);
            }}
          >
            ×
          </button>
        </div>
      ))}
      <details>
        <summary className="cursor-pointer mt-2">
          {en ? "Game reminders & question timing" : "游戏提醒与间隙配题"} ·{" "}
          {profileLabel(
            data.profile,
            profiles.find((p) => p.id === data.profile),
            en ? "en" : "zh",
          )}
        </summary>
        <form
          className="grid grid-cols-2 gap-2 mt-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("config", c)) config(undefined);
          }}
        >
          {(
            [
              ["post", en ? "Post-match quota" : "赛后提醒数量"],
              ["every", en ? "Every N matches" : "每 N 局触发"],
              ["cooldown", en ? "Cooldown (s)" : "冷却秒数"],
              ["seconds", en ? "Question budget (s)" : "间隙秒数"],
              ...(offline
                ? [
                    ["pause", en ? "Pause quota" : "暂停待办数量"],
                    ["rest", en ? "Rest after N rounds" : "每 N 轮放宽一次"],
                  ]
                : []),
            ] as [keyof Policy, string][]
          ).map(([k, label]) => (
            <label key={k}>
              {label}{" "}
              <input
                type="number"
                min={0}
                max={3600}
                className={field + " w-20"}
                value={c[k] || ""}
                placeholder={
                  k === "every" ? "1" : k === "cooldown" ? "120" : "0"
                }
                onChange={(e) => config({ ...c, [k]: +e.target.value })}
              />
            </label>
          ))}
          {offline && (
            <select
              className={field}
              value={c.strength}
              onChange={(e) => config({ ...c, strength: +e.target.value })}
            >
              {(en
                ? ["Gentle", "Self-discipline", "Strict"]
                : ["温和提醒", "自律模式", "严格模式"]
              ).map((x, i) => (
                <option key={i} value={i}>
                  {x}
                </option>
              ))}
            </select>
          )}
          <input
            className={field}
            placeholder={
              en ? "OCR keywords, comma-separated" : "结算关键词，逗号分隔"
            }
            value={c.keywords}
            onChange={(e) => config({ ...c, keywords: e.target.value })}
          />
          <input
            className={field}
            placeholder={en ? "Visual sample names" : "视觉样本名，逗号分隔"}
            value={c.samples}
            onChange={(e) => config({ ...c, samples: e.target.value })}
          />
          <div className="col-span-2 opacity-80">
            {en
              ? "Zero disables quotas and timing. Enable Smart Trigger OCR or samples for automatic detection. Online games only show reminders."
              : "配额与间隙填 0 关闭。自动检测需启用智能触发 OCR 或视觉样本。在线仅提醒。"}{" "}
            Ctrl + Shift + F9
          </div>
          <button className={field}>
            {en ? "Save game settings" : "保存当前游戏设置"}
          </button>
          <button
            type="button"
            disabled={!data.policy.post}
            onClick={() => void run("post", {})}
          >
            {en ? "Post-match reminder" : "手动赛后提醒"}
          </button>
        </form>
      </details>
    </details>
  );
}

export function TaskGateOverlay() {
  const [s, set] = useState<OverlayRuntimeState>();
  const [tasks, items] = useState<Task[]>([]);
  const en = useTranslation().i18n.language.startsWith("en");
  const hold = useRef(0);
  const g = s?.gate;
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const sub = subscribeOverlayState(set),
      end = listen("playscholar://gate-end", (e) => {
        if (e.payload === "gate") playSubtleChime();
      });
    void getOverlayState().then(set);
    return () => {
      void sub.then((f) => f());
      void end.then((f) => f());
    };
  }, []);
  useEffect(() => {
    if (!g) return;
    void send("list").then((r) => items(r.tasks));
    const t = setInterval(() => void send("refresh"), 60000);
    return () => clearInterval(t);
  }, [g]);
  if (!s?.visible || s.panicHidden || !g) return null;
  return (
    <aside className="absolute inset-x-2 bottom-1.5 z-[200] max-h-[45vh] overflow-auto rounded-lg border border-amber-300/35 bg-zinc-950/92 p-2.5 text-xs text-zinc-100 shadow-xl backdrop-blur-md">
      <div className="flex items-center justify-between gap-2">
        <b className="font-medium text-amber-200">
          {g.source === "post"
            ? en
              ? "Match ended"
              : "本局结束"
            : en
              ? "Paused"
              : "暂停待办"}{" "}
          · {g.done}/{g.required}
          <span className="ml-1.5 text-[10px] font-normal text-zinc-400">Alt</span>
        </b>
        <div className="flex items-center gap-1.5">
          {g.source === "pause" && (
            <button
              type="button"
              className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
              onClick={() => void send("exit")}
            >
              {en ? "Exit pause" : "退出暂停"}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
            onPointerDown={() => (hold.current = Date.now())}
            onPointerUp={() => {
              if (g.strength !== 2 || Date.now() - hold.current >= 1000)
                void send("skip", { id: g.id });
            }}
          >
            {g.strength === 2
              ? en
                ? "Hold 1s"
                : "长按 1 秒跳过"
              : en
                ? "Skip"
                : "跳过"}
          </button>
        </div>
      </div>
      {tasks
        .filter((t) => g.ids.includes(t.id))
        .map((t) => (
          <label key={t.id} className="block py-1">
            <input
              type="checkbox"
              checked={t.done}
              onChange={() => void send("check", { id: t.id, done: !t.done })}
            />{" "}
            {t.title}
          </label>
        ))}
    </aside>
  );
}
