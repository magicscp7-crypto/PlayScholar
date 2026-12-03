import { describe, expect, it } from "vitest";
import {
  isChineseDominantText,
  isSupportDominantText,
  splitBilingualStem,
  stripChineseDisplayText,
  stripSupportLanguageText,
} from "./bilingual";

describe("bilingual display helpers", () => {
  it("strips Chinese from space-separated Cloze stem while preserving {{c1::...}} and Markdown", () => {
    const raw =
      "In a **parallel** system, CPUs execute {{c1::simultaneously}} with $O(1)$ sync. 中文：在并行系统中，CPU 会 ____ 执行。";
    const en = stripChineseDisplayText(raw);
    expect(en).toBe("In a **parallel** system, CPUs execute {{c1::simultaneously}} with $O(1)$ sync.");
    expect(en).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it("strips nested Chinese parenthetical from MCQ stem while keeping English (master/slave)", () => {
    const raw =
      "In an asymmetric (master/slave) system, which CPU runs control programs? （在非对称（主/从）系统中，哪颗 CPU 运行控制程序？）";
    const en = stripChineseDisplayText(raw);
    expect(en).toBe("In an asymmetric (master/slave) system, which CPU runs control programs?");
  });

  it("strips Chinese from bilingual MCQ option with nested parens", () => {
    const raw =
      "Ada (ISO standard ADA 2012) for aerospace; Java for web（航空用 Ada（ISO 标准 ADA 2012）；Web 用 Java）";
    expect(stripChineseDisplayText(raw)).toBe("Ada (ISO standard ADA 2012) for aerospace; Java for web");
  });

  it("strips 【场景应用】 badge and newline Chinese translation", () => {
    const raw =
      "【场景应用】In *Adventure Builder* (Figure 8.7), flow continues.\n（在《Adventure Builder》图 8.7 中，流程继续。）";
    expect(stripChineseDisplayText(raw)).toBe("In *Adventure Builder* (Figure 8.7), flow continues.");
  });

  it("splits both space-separated and newline-separated 中文： stems", () => {
    expect(splitBilingualStem("Hello world. 中文：你好世界。")).toMatchObject({
      primary: "Hello world.",
      zhLine: "中文：你好世界。",
      supportLine: "中文：你好世界。",
    });
    expect(splitBilingualStem("Hello world.\n中文：你好世界。")).toMatchObject({
      primary: "Hello world.",
      zhLine: "中文：你好世界。",
      supportLine: "中文：你好世界。",
    });
  });

  it("identifies Chinese-dominant explanations accurately", () => {
    expect(isChineseDominantText("在主/从（master/slave）配置中，主处理器故障会导致全系统崩溃。")).toBe(true);
    expect(isChineseDominantText("In master/slave configuration, a master failure halts the system.")).toBe(false);
  });

  it("handles Japanese target + Chinese support without stripping Japanese Kanji", () => {
    const raw = "並列システムでは、複数のCPUが{{c1::同時}}に命令を実行します。（在并行系统中，多个 CPU 同时执行指令。）";
    const stripped = stripSupportLanguageText(raw, "ja", "zh");
    expect(stripped).toBe("並列システムでは、複数のCPUが{{c1::同時}}に命令を実行します。");
    expect(isSupportDominantText("这是纯中文的解析说明，没有假名。", "ja", "zh")).toBe(true);
    expect(isSupportDominantText("これは日本語の解説です。", "ja", "zh")).toBe(false);
  });

  it("handles Korean target + Chinese support", () => {
    const raw = "비대칭 시스템에서 제어 프로그램을 실행하는 CPU는?（在非对称系统中运行控制程序的 CPU 是？）";
    expect(stripSupportLanguageText(raw, "ko", "zh")).toBe(
      "비대칭 시스템에서 제어 프로그램을 실행하는 CPU는?",
    );
  });

  it("handles Chinese target + English support (keeping short technical acronyms)", () => {
    const raw = "在主从(CPU)架构中，哪颗处理器负责调度？(Which processor handles scheduling in master-slave architecture?)";
    expect(stripSupportLanguageText(raw, "zh", "en")).toBe("在主从(CPU)架构中，哪颗处理器负责调度？");
    expect(
      splitBilingualStem("并行系统中多个处理器同时执行。\nEN: Multiple processors execute simultaneously.", "zh", "en"),
    ).toMatchObject({
      primary: "并行系统中多个处理器同时执行。",
      supportLine: "EN: Multiple processors execute simultaneously.",
    });
  });

  it("handles same-script Latin pairs (German + English) via explicit labels, ||, and trailing parens", () => {
    expect(
      stripSupportLanguageText("Das Betriebssystem verwaltet Speicher. || The OS manages memory.", "de", "en"),
    ).toBe("Das Betriebssystem verwaltet Speicher.");
    expect(
      stripSupportLanguageText("Welche Datenstruktur (FIFO) wird verwendet? (Which data structure is used here?)", "de", "en"),
    ).toBe("Welche Datenstruktur (FIFO) wird verwendet?");
    expect(
      splitBilingualStem("Der Prozess wartet auf I/O.\nEN: The process waits for I/O.", "de", "en"),
    ).toMatchObject({
      primary: "Der Prozess wartet auf I/O.",
      supportLine: "EN: The process waits for I/O.",
    });
  });

  it("falls back safely to raw text for monolingual cards so it never renders blank", () => {
    const pureZh = "在 PlayScholar 的实时动作预设中，核心实现原则是什么？";
    expect(stripSupportLanguageText(pureZh, "en", "zh")).toBe(pureZh);
  });
});
