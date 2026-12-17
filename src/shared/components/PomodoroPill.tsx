import { SessionHistory } from "../study/Stats";
import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { Timer } from "lucide-react";
import { playSubtleChime } from "../audio/ttsEngine";
import { isTauriRuntime } from "../ipc/overlay";
interface Config {
  focus: number;
  short: number;
  long: number;
  cycles: number;
  auto: boolean;
  sound: boolean;
}
interface Clock {
  id: string;
  phase: string;
  elapsed: number;
  total: number;
  running: boolean;
  cycles: number;
  today: number;
  config: Config;
}
export function fmt(sec: number) {
  return [Math.floor(sec / 60), sec % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
const command = (op: string, config?: Config) =>
  invoke<Clock>("pomodoro", { op, config });
export function useWidget(key: string) {
  const read = () => localStorage.getItem(key) === "1";
  const [value, set] = useState(read);
  useEffect(() => {
    const sync = () => set(read());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  return [
    value,
    (next: boolean) => {
      localStorage.setItem(key, next ? "1" : "0");
      set(next);
    },
  ] as const;
}
export function ExtraWidgets() {
  const en = useTranslation().i18n.language.startsWith("en");
  const [strip, setStrip] = useWidget("ps.studyStrip");
  const [time, setTime] = useWidget("ps.time"),
    [pet, setPet] = useWidget("ps.pet");
  return (
    <div className="flex gap-3 text-xs py-2">
      <label>
        <input
          type="checkbox"
          checked={time}
          onChange={(e) => setTime(e.target.checked)}
        />{" "}
        {en ? "Focus timer" : "专注计时"}
      </label>
      <label>
        <input
          type="checkbox"
          checked={pet}
          onChange={(e) => setPet(e.target.checked)}
        />{" "}
        {en ? "Companion" : "伴学伙伴"}
      </label>
      <label>
        <input
          type="checkbox"
          checked={strip}
          onChange={(e) => setStrip(e.target.checked)}
        />{" "}
        {en ? "Daily & session stats" : "今日与本轮统计"}
      </label>
    </div>
  );
}
export function PomodoroPill({
  hud = false,
  overview = false,
}: {
  hud?: boolean;
  overview?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selected, pick] = useState("");
  const [notice, showNotice] = useState("");
  const [timer, set] = useState<Clock>();
  const [show] = useWidget("ps.time");
  const [draft, edit] = useState<Config>();
  const dialog = useRef<HTMLDialogElement>(null);
  const en = useTranslation().i18n.language.startsWith("en");
  useEffect(() => {
    if (!isTauriRuntime() || (hud && !show)) return;
    const subs = [
      listen<Clock>("playscholar://pomodoro-tick", (e) => set(e.payload)),
    ];
    let timeout = 0;
    if (!hud) {
      subs.push(
        listen<string>("playscholar://study-round", ({ payload }) => {
          showNotice(payload);
          clearTimeout(timeout);
          timeout = window.setTimeout(() => showNotice(""), 6500);
        }),
      );
      subs.push(
        listen("playscholar://pomodoro-finished", () => playSubtleChime()),
        listen("playscholar://manual-resume", () =>
          alert(en ? "Resume the emulator manually." : "请手动恢复模拟器。"),
        ),
      );
    }
    void command("get").then(set);
    return () => {
      clearTimeout(timeout);
      subs.forEach((s) => void s.then((f) => f()));
    };
  }, [hud, show, en]);
  if (!timer || (hud && !show)) return null;
  const time = fmt(timer.total ? timer.total - timer.elapsed : timer.elapsed);
  if (hud)
    return timer.id ? (
      <span className="shrink-0 tabular-nums">{time}</span>
    ) : null;
  const c = draft ?? timer.config;
  const phase =
    (
      {
        short: en ? "Short break" : "短休",
        long: en ? "Long break" : "长休",
        free: en ? "Free focus" : "自由专注",
        focus: en ? "Focus" : "专注",
      } as Record<string, string>
    )[timer.phase] ?? (en ? "Focus timer" : "番茄钟");
  const run = async (op: string) => {
    try {
      if (draft) {
        await command("config", c);
        edit(undefined);
      }
      set(await command(op));
    } catch (e) {
      console.error(e);
      alert(
        en
          ? "Timer update failed. Check the settings."
          : "计时更新失败，请检查番茄钟设置。",
      );
    }
  };
  const btn = "rounded-md border border-current/20 px-3 py-2";
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          pick("");
          dialog.current?.showModal();
        }}
        aria-label={en ? "Pomodoro" : "番茄钟"}
        title={phase}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-xs tabular-nums"
      >
        <Timer size={16} />
        {overview && (timer.id ? phase : en ? "Pomodoro" : "番茄钟")}
        {timer.id ? time : overview ? fmt(timer.config.focus * 60) : ""}
      </button>
      {notice && !open && (
        <button
          className="fixed right-6 bottom-6 z-[510] rounded-lg bg-[var(--ps-accent)] px-4 py-3 text-xs text-[var(--ps-accent-ink)]"
          onClick={() => {
            setOpen(true);
            pick(notice);
            showNotice("");
            dialog.current?.showModal();
          }}
        >
          {en ? "Session ended · View report" : "本轮已结束 · 查看学习报告"}
        </button>
      )}
      <dialog
        onClose={() => setOpen(false)}
        ref={dialog}
        className="m-auto max-h-[90vh] w-[min(94vw,460px)] overflow-auto rounded-xl bg-[var(--ps-card)] p-5 text-[var(--ps-text)] shadow-2xl backdrop:bg-black/50"
      >
        <div className="flex items-center justify-between">
          {phase}
          <button
            aria-label={en ? "Close" : "关闭"}
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        <div className="my-4 text-center text-4xl font-medium tabular-nums">
          {timer.id ? time : fmt(c.focus * 60)}
        </div>
        <div className="text-center text-xs">
          {en ? "Today " : "今日专注 "}
          {fmt(timer.today)} · {timer.cycles} {en ? "cycles" : "轮"}
        </div>
        <div className="my-4 flex justify-center gap-2 text-sm">
          {timer.id ? (
            <>
              <button
                className={btn}
                onClick={() => run(timer.running ? "pause" : "resume")}
              >
                {timer.running
                  ? en
                    ? "Pause"
                    : "暂停"
                  : en
                    ? "Resume"
                    : "继续"}
              </button>
              <button
                className={btn}
                onClick={() => run(timer.phase === "free" ? "end" : "skip")}
              >
                {timer.phase === "free"
                  ? en
                    ? "Finish"
                    : "结束"
                  : en
                    ? "Skip"
                    : "跳过"}
              </button>
              <button className={btn} onClick={() => run("reset")}>
                {en ? "Reset" : "重置"}
              </button>
            </>
          ) : (
            <>
              <button className={btn} onClick={() => run("start")}>
                {en ? "Start" : "开始专注"}
              </button>
              <button className={btn} onClick={() => run("free")}>
                {en ? "Free focus" : "自由计时"}
              </button>
            </>
          )}
        </div>
        <div className="flex gap-2 mb-3 text-xs">
          {[25, 50].map((f) => (
            <button
              key={f}
              className={btn}
              onClick={() => edit({ ...c, focus: f, short: f / 5 })}
            >
              {f} / {f / 5}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          {(["focus", "short", "long", "cycles"] as const).map((k, i) => (
            <label key={k}>
              {
                (en
                  ? ["Focus", "Short", "Long", "Cycles"]
                  : ["专注分钟", "短休分钟", "长休分钟", "长休间隔"])[i]
              }{" "}
              <input
                className="w-14 rounded border border-current/20 p-1"
                type="number"
                min={1}
                max={240}
                value={c[k] || ""}
                onChange={(e) => edit({ ...c, [k]: Number(e.target.value) })}
              />
            </label>
          ))}
          {(["auto", "sound"] as const).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={c[k]}
                onChange={(e) => edit({ ...c, [k]: e.target.checked })}
              />{" "}
              {k === "auto"
                ? en
                  ? "Auto break"
                  : "自动休息"
                : en
                  ? "Sound"
                  : "提示音"}
            </label>
          ))}
          {draft && (
            <button className={btn} onClick={() => run("get")}>
              {en ? "Save" : "保存配置"}
            </button>
          )}
        </div>
        {open && (
          <SessionHistory
            live={["free", "focus"].includes(timer.phase) ? timer.id : ""}
            selected={selected || notice}
          />
        )}
      </dialog>
    </>
  );
}
