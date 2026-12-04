import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildShadowingSequence,
  cleanSpeechText,
  DEFAULT_VOICE_SETTINGS,
  loadVoiceSettings,
  type VoiceSettings,
} from "./ttsEngine";

describe("cleanSpeechText strict EN / ZH language isolation", () => {
  it("strips space-separated ' 中文：...' from Cloze stems in EN mode (never leaks Chinese)", () => {
    const raw =
      "In a parallel processing system, two or more CPUs execute instructions ____ whether the work is related or not, while the ____ coordinates the activity of each processor. 中文：在并行处理系统中，无论工作是否相关，两个或多个 CPU 都会 ____ 执行指令，同时由 ____ 协调每个处理器的活动。";

    const en = cleanSpeechText(raw, "en");
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    expect(en.toLowerCase()).not.toContain("blank");
    expect(en).toContain("In a parallel processing system");
    expect(en).toContain("coordinates the activity of each processor.");
    // Ensure 'CPU' from the Chinese translation was not appended at the end
    expect(en.match(/CPU/g)?.length).toBe(1);

    const zh = cleanSpeechText(raw, "zh");
    expect(zh).not.toContain("In a parallel processing system");
    expect(zh).not.toContain("填空");
    expect(zh).toContain("在并行处理系统中");
  });

  it("strips newline-separated '\\n中文：...' and keeps English stem with 【场景应用】 badge", () => {
    const raw =
      "【场景应用】In *Adventure Builder* (Figure 8.7), after `Bank` executes `Check balance`, the flow goes to ____.\n中文：在《Adventure Builder》（图 8.7）中，执行检查余额后流程进入 ____。";

    const en = cleanSpeechText(raw, "en");
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    expect(en).toContain("Adventure Builder");
    expect(en).toContain("Check balance");

    const zh = cleanSpeechText(raw, "zh");
    expect(zh).not.toContain("executes");
    expect(zh).toContain("执行检查余额后流程进入");
  });

  it("handles nested Chinese parentheses on same line without leaking English technical terms", () => {
    const raw =
      "In an asymmetric (master/slave) multiprocessing system, which processor runs control programs? （在非对称（主/从）多处理系统中，哪颗处理器负责执行由 Processor Manager 管理的控制程序？）";

    const en = cleanSpeechText(raw, "en");
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    expect(en).toContain("asymmetric");
    expect(en).toContain("master/slave");
    expect(en).not.toContain("Processor Manager");

    const zh = cleanSpeechText(raw, "zh");
    expect(zh).not.toContain("asymmetric");
    expect(zh).toContain("在非对称");
    expect(zh).toContain("控制程序");
  });

  it("cleanly separates single-line bilingual MCQ options with nested parentheses", () => {
    const raw =
      "Ada (developed in the late 1970s; ISO standard ADA 2012 replacing ADA 2005) for the aerospace team; Java for the web startup（航空团队用 Ada（1970 年代末开发；ISO 标准 ADA 2012 取代 ADA 2005）；互联网公司用 Java）";

    const en = cleanSpeechText(raw, "en");
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    expect(en).toContain("Ada");
    expect(en).toContain("Java for the web startup");
    expect(en.match(/Java/g)?.length).toBe(1);

    const zh = cleanSpeechText(raw, "zh");
    expect(zh).not.toContain("aerospace");
    expect(zh).toContain("航空团队用 Ada");
    expect(zh).toContain("互联网公司用 Java");
  });

  it("strips pure-English parenthetical glosses in ZH mode explanations", () => {
    const raw =
      "在并行处理系统中，两个或多个 CPU 都会同时（simultaneously）执行指令，同时由处理器管理器（Processor Manager）协调活动。";

    const zh = cleanSpeechText(raw, "zh");
    expect(zh).toContain("同时执行指令");
    expect(zh).toContain("处理器管理器协调活动");
    expect(zh).not.toContain("simultaneously");
    expect(zh).not.toContain("Processor Manager");
  });
});

describe("buildShadowingSequence and shadowing settings", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("builds default 1 normal + 1 slow + shadow_cue + translation sequence", () => {
    const steps = buildShadowingSequence({
      primaryText: "Symmetric multiprocessing shares a single OS kernel.",
      translationText: "对称多处理系统共享同一个操作系统内核。",
      settings: { ...DEFAULT_VOICE_SETTINGS, voiceStyle: "shadowing" },
    });

    expect(steps).toEqual([
      {
        phase: "normal",
        text: "Symmetric multiprocessing shares a single OS kernel.",
        ratePercent: DEFAULT_VOICE_SETTINGS.ratePercent,
        repeatIndex: 1,
        totalRepeats: 1,
      },
      {
        phase: "slow",
        text: "Symmetric multiprocessing shares a single OS kernel.",
        ratePercent: -20,
        repeatIndex: 1,
        totalRepeats: 1,
      },
      {
        phase: "shadow_cue",
        pauseSec: 4,
      },
      {
        phase: "translation",
        text: "对称多处理系统共享同一个操作系统内核。",
        ratePercent: DEFAULT_VOICE_SETTINGS.ratePercent,
      },
    ]);
  });

  it("skips slow steps when shadowingSlowRepeats is 0", () => {
    const settings: VoiceSettings = {
      ...DEFAULT_VOICE_SETTINGS,
      voiceStyle: "shadowing",
      shadowingNormalRepeats: 2,
      shadowingSlowRepeats: 0,
      shadowingPauseSec: 6,
    };
    const steps = buildShadowingSequence({
      primaryText: "Deadlock requires four Coffman conditions.",
      translationText: "死锁需要四个科夫曼条件。",
      settings,
    });

    expect(steps.map((s) => s.phase)).toEqual([
      "normal",
      "normal",
      "shadow_cue",
      "translation",
    ]);
    expect(steps[0].repeatIndex).toBe(1);
    expect(steps[1].repeatIndex).toBe(2);
    expect(steps[1].totalRepeats).toBe(2);
    expect(steps[2].pauseSec).toBe(6);
  });

  it("skips translation when shadowingSpeakTranslation is false or translationText is empty", () => {
    const disabledSteps = buildShadowingSequence({
      primaryText: "Cache coherence keeps shared data consistent.",
      translationText: "缓存一致性保证共享数据一致。",
      settings: {
        ...DEFAULT_VOICE_SETTINGS,
        shadowingSpeakTranslation: false,
      },
    });
    expect(disabledSteps.some((s) => s.phase === "translation")).toBe(false);

    const blankSteps = buildShadowingSequence({
      primaryText: "Cache coherence keeps shared data consistent.",
      translationText: "   ",
      settings: {
        ...DEFAULT_VOICE_SETTINGS,
        shadowingSpeakTranslation: true,
      },
    });
    expect(blankSteps.some((s) => s.phase === "translation")).toBe(false);
  });

  it("defaults voiceStyle to 'quiz' and clamps out-of-range shadowing settings", () => {
    expect(DEFAULT_VOICE_SETTINGS.voiceStyle).toBe("quiz");

    const rawStored = JSON.stringify({
      voiceStyle: "invalid_mode",
      shadowingNormalRepeats: 10,
      shadowingSlowRepeats: -3,
      shadowingSlowRatePercent: -90,
      shadowingPauseSec: 42,
    });
    vi.stubGlobal("localStorage", {
      getItem: () => rawStored,
    });

    const loaded = loadVoiceSettings();
    expect(loaded.voiceStyle).toBe("quiz");
    expect(loaded.shadowingNormalRepeats).toBe(3);
    expect(loaded.shadowingSlowRepeats).toBe(0);
    expect(loaded.shadowingSlowRatePercent).toBe(-35);
    expect(loaded.shadowingPauseSec).toBe(10);

    const clampedSteps = buildShadowingSequence({
      primaryText: "Pipelining overlaps instruction stages.",
      settings: {
        ...DEFAULT_VOICE_SETTINGS,
        shadowingNormalRepeats: 0,
        shadowingSlowRepeats: 5,
        shadowingSlowRatePercent: 10,
        shadowingPauseSec: 1,
      },
    });
    const normalSteps = clampedSteps.filter((s) => s.phase === "normal");
    const slowSteps = clampedSteps.filter((s) => s.phase === "slow");
    const cueStep = clampedSteps.find((s) => s.phase === "shadow_cue");
    expect(normalSteps).toHaveLength(1);
    expect(slowSteps).toHaveLength(3);
    expect(slowSteps[0].ratePercent).toBe(-5);
    expect(cueStep?.pauseSec).toBe(2);
  });
});
