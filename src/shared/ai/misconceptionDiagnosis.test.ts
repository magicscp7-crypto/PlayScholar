import { describe, expect, it } from "vitest";
import {
  appendDiagnosisToExplanation,
  parseDiagnosisResponse,
  type DiagnosisLabels,
  type MisconceptionDiagnosis,
} from "./misconceptionDiagnosis";

describe("parseDiagnosisResponse", () => {
  it("parses plain JSON response", () => {
    const raw = JSON.stringify({
      confusionPoint: "TCP 三次握手 vs UDP 无连接",
      whyWrong: "误以为传输层都提供可靠字节流保障。",
      mnemonic: "TCP 握手讲礼貌，UDP 直发不管到。",
    });

    expect(parseDiagnosisResponse(raw)).toEqual({
      confusionPoint: "TCP 三次握手 vs UDP 无连接",
      whyWrong: "误以为传输层都提供可靠字节流保障。",
      mnemonic: "TCP 握手讲礼貌，UDP 直发不管到。",
    });
  });

  it("parses markdown fenced JSON block with surrounding commentary", () => {
    const raw = [
      "Here is the diagnosis:",
      "```json",
      "{",
      '  "confusionPoint": "Strict < vs <= boundary",',
      '  "whyWrong": "Endpoint equality flips the sign condition.",',
      '  "mnemonic": "Zero stays neutral; strict means exclude."',
      "}",
      "```",
    ].join("\n");

    expect(parseDiagnosisResponse(raw)).toEqual({
      confusionPoint: "Strict < vs <= boundary",
      whyWrong: "Endpoint equality flips the sign condition.",
      mnemonic: "Zero stays neutral; strict means exclude.",
    });
  });

  it("falls back gracefully on labeled non-JSON prose", () => {
    const raw = [
      "- 混淆点：均值与中位数的偏态敏感性",
      "- 易错原因：忽略了极端异常值会显著拉动均值。",
      "- 记忆口诀：均值怕极值，中位稳如山。",
    ].join("\n");

    expect(parseDiagnosisResponse(raw)).toEqual({
      confusionPoint: "均值与中位数的偏态敏感性",
      whyWrong: "忽略了极端异常值会显著拉动均值。",
      mnemonic: "均值怕极值，中位稳如山。",
    });
  });

  it("falls back gracefully on unlabeled plain prose", () => {
    const raw =
      "Stack uses LIFO while Queue uses FIFO. Confusing push/pop order flips traversal. Remember: Stack = plates stacked up.";

    expect(parseDiagnosisResponse(raw)).toEqual({
      confusionPoint: "Stack uses LIFO while Queue uses FIFO.",
      whyWrong: "Confusing push/pop order flips traversal.",
      mnemonic: "Remember: Stack = plates stacked up.",
    });
  });

  it("returns empty fields for blank input", () => {
    expect(parseDiagnosisResponse("   \n  ")).toEqual({
      confusionPoint: "",
      whyWrong: "",
      mnemonic: "",
    });
  });
});

describe("appendDiagnosisToExplanation", () => {
  const labels: DiagnosisLabels = {
    heading: "AI 错因微诊断",
    confusion: "混淆点",
    whyWrong: "易错原因",
    mnemonic: "记忆口诀",
  };

  const diagnosis: MisconceptionDiagnosis = {
    confusionPoint: "栈是后进先出 (LIFO)，队列是先进先出 (FIFO)",
    whyWrong: "做树层序遍历时误用了栈的弹出顺序。",
    mnemonic: "层序排队用队列，深搜回溯用栈堆。",
  };

  it("appends formatted diagnosis block to existing explanation", () => {
    const updated = appendDiagnosisToExplanation("BFS 使用队列实现。", diagnosis, labels);
    expect(updated).toBe(
      [
        "BFS 使用队列实现。",
        "",
        "[AI 错因微诊断]",
        "• 混淆点: 栈是后进先出 (LIFO)，队列是先进先出 (FIFO)",
        "• 易错原因: 做树层序遍历时误用了栈的弹出顺序。",
        "• 记忆口诀: 层序排队用队列，深搜回溯用栈堆。",
      ].join("\n"),
    );
  });

  it("creates clean block when existing explanation is empty", () => {
    const updated = appendDiagnosisToExplanation("", diagnosis, labels);
    expect(updated.startsWith("[AI 错因微诊断]")).toBe(true);
    expect(updated).toContain(diagnosis.confusionPoint);
  });

  it("is idempotent when called repeatedly or when confusionPoint is already present", () => {
    const once = appendDiagnosisToExplanation("BFS 使用队列实现。", diagnosis, labels);
    const twice = appendDiagnosisToExplanation(once, diagnosis, labels);
    expect(twice).toBe(once);

    const alreadyPresent = `已有说明：${diagnosis.confusionPoint}，请注意区分。`;
    expect(appendDiagnosisToExplanation(alreadyPresent, diagnosis, labels)).toBe(alreadyPresent);
  });
});
