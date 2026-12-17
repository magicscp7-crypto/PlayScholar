import { useEffect, useRef, useLayoutEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../ipc/overlay";
import type { CardRecord } from "../types";

type Span = [number, number];
export type Trace = {
  id: string;
  kind: string;
  question: string;
  surface: string;
  spans: Span[];
  at: number;
  correct?: boolean;
  rating?: number;
  card?: string;
  deck?: string;
  exam?: string;
};
export const record = (activity: object) =>
  isTauriRuntime()
    ? invoke<void>("record_study_activity", { activity })
    : Promise.resolve();
export function practice(trace: Trace) {
  return record({
    id: trace.id,
    start: trace.at,
    end: trace.at,
    op: trace.kind,
    items: [trace],
  });
}
export class Stopwatch {
  id = crypto.randomUUID();
  spans: Span[] = [];
  last = 0;
  wall = 0;
  running = false;
  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.wall = Date.now();
  }
  tick() {
    if (!this.running) return;
    const t = performance.now(),
      wall = Date.now();
    const delta = Math.round(t) - Math.round(this.last);
    if (
      delta > 0 &&
      delta <= 5000 &&
      Math.abs(wall - this.wall - delta) < 1000
    ) {
      const prev = this.spans.at(-1);
      if (prev && Math.abs(prev[1] - this.wall) <= 2) prev[1] += delta;
      else this.spans.push([this.wall, this.wall + delta]);
    }
    this.last = t;
    this.wall = wall;
  }
  stop() {
    this.tick();
    this.running = false;
  }
  sample(
    question: string,
    kind: string,
    correct?: boolean,
    surface = "main",
  ): Trace {
    this.tick();
    return {
      id: this.id,
      question,
      kind,
      correct,
      surface,
      at: Date.now(),
      spans: this.spans.map(([a, b]) => [a, b]),
    };
  }
}
export function elapsed(trace: Trace) {
  return Math.min(
    120000,
    trace.spans.reduce((sum, [a, b]) => sum + b - a, 0),
  );
}

function watch(timer: Stopwatch, hud: boolean) {
  const sync = () => {
    if (!document.hidden && (hud || document.hasFocus())) timer.start();
    else timer.stop();
  };
  sync();
  const handle = window.setInterval(() => timer.tick(), 1000);
  for (const name of ["focus", "blur", "visibilitychange"])
    window.addEventListener(name, sync, true);
  return () => {
    timer.stop();
    clearInterval(handle);
    for (const name of ["focus", "blur", "visibilitychange"])
      window.removeEventListener(name, sync, true);
  };
}
export function useAttempt(
  key: string | undefined,
  active = true,
  hud = false,
) {
  const timer = useRef(new Stopwatch());
  useLayoutEffect(() => {
    timer.current = new Stopwatch();
  }, [key]);
  useLayoutEffect(() => {
    if (active && key) return watch(timer.current, hud);
  }, [key, active, hud]);
  return timer;
}
const visible = new Map<string, Stopwatch>();
export function finishVisible(key: string, id: string) {
  const clock = visible.get(key);
  if (clock?.id === id) {
    clock.stop();
    visible.delete(key);
  }
}
export function showQuestion(key: string) {
  return (el: HTMLElement | null) => {
    if (!el) return;
    const timer = visible.get(key) ?? new Stopwatch();
    visible.set(key, timer);
    let cancel: (() => void) | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        if (!cancel) cancel = watch(timer, false);
      } else {
        cancel?.();
        cancel = undefined;
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancel?.();
      queueMicrotask(() => {
        if (!timer.running && visible.get(key) === timer && !el.isConnected)
          visible.delete(key);
      });
    };
  };
}
export function answerVisible(key: string, kind: string, correct?: boolean) {
  const t = visible.get(key) ?? new Stopwatch();
  return t.sample(key, kind, correct);
}

export const activeReadingEnd = (end: number, lastInteraction: number) =>
  Math.min(end, lastInteraction + 120000);
export const readingKey = "playscholar.reading";
export function useReading(
  deck: string | undefined | null,
  page: string | number | undefined | null,
  hud = false,
) {
  useEffect(() => {
    if (!deck || page == null || !isTauriRuntime()) return;
    let last = 0,
      snapshot = 0;
    const timer = new Stopwatch();
    const flush = () => {
      timer.tick();
      for (const [start, end] of timer.spans) {
        if (end <= snapshot || !last) continue;
        const cut = activeReadingEnd(end, last);
        if (cut > Math.max(start, snapshot))
          void record({
            op: "read",
            deck,
            id: timer.id + "-" + Math.max(start, snapshot),
            start: Math.max(start, snapshot),
            end: cut,
            surface: hud ? "overlay" : "main",
          }).catch(console.error);
        snapshot = end;
      }
    };
    const stop = () => {
      timer.stop();
      flush();
      timer.spans = [];
      last = 0;
    };
    const interact = (event: Event) => {
      if (
        document.hidden ||
        !document.hasFocus() ||
        localStorage.getItem(readingKey) === "0" ||
        document.querySelector("dialog[open]")
      ) {
        stop();
        return;
      }
      if (
        event.target instanceof Element &&
        !event.target.closest("[data-reading]") &&
        !document.querySelector("[data-reading]:hover")
      )
        return;
      if (last && Date.now() - last >= 120000) stop();
      last = Date.now();
      timer.start();
    };
    const check = () => {
      if (
        document.hidden ||
        !document.hasFocus() ||
        document.querySelector("dialog[open]") ||
        Date.now() - last >= 120000 ||
        localStorage.getItem(readingKey) === "0"
      )
        stop();
      else timer.tick();
    };
    const pulse = window.setInterval(check, 1000);
    const save = window.setInterval(flush, 10000);
    const events = [
      "pointerdown",
      "wheel",
      "keydown",
      "scroll",
      "touchstart",
      "pointermove",
    ];
    events.forEach((k) => window.addEventListener(k, interact, true));
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(pulse);
      clearInterval(save);
      stop();
      events.forEach((k) => window.removeEventListener(k, interact, true));
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", check);
    };
  }, [deck, page, hud]);
}

export function useExam(
  running: boolean,
  finished: boolean,
  cards: CardRecord[],
  index: number,
  answers: Record<string, unknown>,
  result: (card: CardRecord) => boolean | undefined,
) {
  const state = useRef({
    id: "",
    start: 0,
    clocks: new Map<string, Stopwatch>(),
    changed: new Map<string, number>(),
    saved: false,
  });
  const current = cards[index]?.id;
  useLayoutEffect(() => {
    if (!running || !current) return;
    const s = state.current;
    if (!s.id || s.saved) {
      s.id = crypto.randomUUID();
      s.start = Date.now();
      s.saved = false;
      s.clocks.clear();
      s.changed.clear();
    }
    const clock = s.clocks.get(current) ?? new Stopwatch();
    s.clocks.set(current, clock);
    return watch(clock, false);
  }, [running, current]);
  useLayoutEffect(() => {
    if (running && current) state.current.changed.set(current, Date.now());
  }, [answers]);
  useLayoutEffect(() => {
    const s = state.current;
    if (!finished || s.saved || !s.id) return;
    s.saved = true;
    const items = cards.flatMap((c) => {
      const ok = result(c);
      if (ok === undefined) return [];
      const sample = (s.clocks.get(c.id) ?? new Stopwatch()).sample(
        c.id,
        "exam",
        c.cardType === "mcq" ? ok : undefined,
      );
      return [
        {
          ...sample,
          card: c.id,
          deck: c.deckId,
          at: s.changed.get(c.id) ?? sample.at,
          rating: c.cardType === "mcq" ? undefined : ok ? 3 : 1,
        },
      ];
    });
    const activity = {
      op: "exam",
      id: s.id,
      start: s.start,
      end: Date.now(),
      items,
    };
    void record(activity)
      .catch(() => record(activity))
      .catch(console.error);
  }, [finished, cards, result]);
  return state;
}
