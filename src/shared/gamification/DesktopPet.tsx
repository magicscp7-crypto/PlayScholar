import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { isTauriRuntime } from "../ipc/overlay";

const key = "ps.companion.ssp";
type Notice = "test" | "focus" | "break" | "finished" | "level";
type Phase = { id: string; phase: string; running: boolean };

function send(message: Notice, en: boolean) {
  if (localStorage.getItem(key) !== "1") return Promise.resolve();
  return invoke<void>("companion_notice", { message, en });
}

export function phaseNotice(before: Phase, next: Phase): Notice | undefined {
  if (next.running && (!before.running || next.id !== before.id))
    return next.phase === "short" || next.phase === "long" ? "break" : "focus";
  if (before.running && before.id !== next.id && next.id) return "finished";
}

// Owned only by the main window. Remains mounted when the user switches tabs.
export function useDesktopPet() {
  const en = useTranslation().i18n.language.startsWith("en");
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let prior: Phase | undefined;
    const sub = listen<Phase>("playscholar://pomodoro-tick", ({ payload }) => {
      if (!active) return;
      const event = prior && phaseNotice(prior, payload);
      prior = payload;
      if (event) void send(event, en).catch(() => {});
    });
    void invoke<Phase>("pomodoro", { op: "get" }).then((state) => {
      prior ??= state;
    });
    return () => {
      active = false;
      void sub.then((f) => f());
    };
  }, [en]);
}

export function notifyLevel(before: number, after: number, en: boolean) {
  if (Math.floor(after / 100) > Math.floor(before / 100))
    void send("level", en).catch(() => {});
}

export function DesktopPetSetting() {
  const en = useTranslation().i18n.language.startsWith("en");
  const [enabled, set] = useState(() => localStorage.getItem(key) === "1");
  const [status, update] = useState<"idle" | "busy" | "ok" | "error">("idle");
  return (
    <section className="my-4 space-y-2 rounded-lg border border-current/15 p-3">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              localStorage.setItem(key, e.target.checked ? "1" : "0");
              set(e.target.checked);
              update("idle");
            }}
          />
          {en ? "Connect to SSP (Ukagaka)" : "联动本机桌宠 SSP（伺か）"}
        </label>
        {enabled && (
          <button
            type="button"
            disabled={status === "busy"}
            className="rounded-md border border-current/20 px-2 py-1 hover:bg-current/10"
            onClick={async () => {
              update("busy");
              try {
                await send("test", en);
                update("ok");
              } catch {
                update("error");
              }
            }}
          >
            {en ? "Test message" : "发送测试提示"}
          </button>
        )}
      </div>
      <p className="leading-relaxed opacity-75">
        {en
          ? "Requires SSP running locally on port 9801. Only preset timer and level-up messages are sent. No study content is shared."
          : "需先启动 SSP 并开启本机 SSTP 端口 9801。只发送计时和升级的预设提示，不传学习内容。"}
      </p>
      {enabled && status !== "idle" && (
        <p role="status">
          {status === "busy"
            ? en
              ? "Sending…"
              : "发送中…"
            : status === "ok"
              ? en
                ? "SSP accepted the message."
                : "SSP 已接收提示。"
              : en
                ? "Check SSP and its SSTP settings."
                : "发送失败，请检查 SSP 是否运行并允许本机消息。"}
        </p>
      )}
    </section>
  );
}
