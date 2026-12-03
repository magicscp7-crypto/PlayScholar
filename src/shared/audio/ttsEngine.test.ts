import { describe, expect, it } from "vitest";
import { cleanSpeechText } from "./ttsEngine";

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
