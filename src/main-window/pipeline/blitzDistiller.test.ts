import { describe, expect, it } from "vitest";
import { parseBlitzBatchResponse, parseCardBlitzJson } from "./blitzDistiller";

describe("blitzDistiller", () => {
  it("parses valid blitz batch response and drops unknown/duplicate IDs", () => {
    const raw = JSON.stringify({
      items: [
        {
          cardId: "c1",
          prompt: "Repair paths map to which heuristic?",
          zhHint: "修复路径对应原则",
          options: ["User control & freedom", "Error prevention"],
          correctIndex: 0,
        },
        {
          cardId: "c1",
          prompt: "Duplicate ignored",
          zhHint: "",
          options: ["A", "B"],
          correctIndex: 1,
        },
        {
          cardId: "unknown_id",
          prompt: "Unknown ignored",
          zhHint: "",
          options: ["A", "B"],
          correctIndex: 0,
        },
      ],
    });
    const res = parseBlitzBatchResponse(raw, new Set(["c1", "c2"]));
    expect(res).toHaveLength(1);
    expect(res[0].cardId).toBe("c1");
    expect(res[0].blitz.correctIndex).toBe(0);
    expect(res[0].blitz.options).toEqual(["User control & freedom", "Error prevention"]);
  });

  it("parses stored card blitzJson safely", () => {
    expect(parseCardBlitzJson("")).toBeNull();
    expect(parseCardBlitzJson("{bad")).toBeNull();
    const parsed = parseCardBlitzJson(
      JSON.stringify({
        prompt: "CASA applies to simple desktop UIs?",
        zhHint: "简单界面触发社交规则",
        options: ["Yes (CASA)", "No (MASA only)"],
        correctIndex: 0,
      }),
    );
    expect(parsed?.prompt).toBe("CASA applies to simple desktop UIs?");
    expect(parsed?.correctIndex).toBe(0);
  });
});
