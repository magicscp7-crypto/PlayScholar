import { beforeEach, describe, expect, it } from "vitest";
import {
  BUILTIN_CHIMES,
  DEFAULT_POMODORO_AUDIO_PREFS,
  loadPomodoroAudioPrefs,
  savePomodoroAudioPrefs,
} from "./pomodoroAudio";

describe("pomodoroAudio preferences", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
      configurable: true,
    });
  });

  it("exposes 6 built-in chimes with bilingual labels", () => {
    expect(BUILTIN_CHIMES.length).toBe(6);
    for (const c of BUILTIN_CHIMES) {
      expect(c.zh.length).toBeGreaterThan(0);
      expect(c.en.length).toBeGreaterThan(0);
    }
  });

  it("loads defaults and clamps volumes when saving preferences", () => {
    expect(loadPomodoroAudioPrefs()).toEqual(DEFAULT_POMODORO_AUDIO_PREFS);
    const saved = savePomodoroAudioPrefs({
      chimeId: "zen_bowl",
      chimeVolume: 1.8,
      bgmVolume: -0.5,
      bgmLoopMode: "single",
      bgmAutoWithFocus: false,
    });
    expect(saved.chimeId).toBe("zen_bowl");
    expect(saved.chimeVolume).toBe(1);
    expect(saved.bgmVolume).toBe(0);
    expect(saved.bgmLoopMode).toBe("single");
    expect(saved.bgmAutoWithFocus).toBe(false);
    expect(loadPomodoroAudioPrefs()).toEqual(saved);
  });
});
