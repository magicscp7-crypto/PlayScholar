import { describe, expect, it } from "vitest";
import {
  extractCoreAudioPrompt,
  highlightTrapWords,
  splitGlanceSegments,
} from "./glanceHighlighter";

describe("glanceHighlighter", () => {
  it("separates scenario context, core question, and translation lines", () => {
    const stem =
      "A warehouse uses an object-oriented allocation component. A repair centre needs the same logic. Which proposal gives the strongest evidence of reusability?\n（中文：仓库使用面向对象组件……哪项提案最能证明复用性？）";
    const segs = splitGlanceSegments(stem);
    expect(segs.map((s) => s.role)).toEqual(["context", "context", "question", "translation"]);
    expect(segs[2].text).toBe("Which proposal gives the strongest evidence of reusability?");
    expect(extractCoreAudioPrompt(stem)).toBe(
      "Which proposal gives the strongest evidence of reusability?",
    );
  });

  it("extracts Roman I/II/III/IV statements as distinct anchor rows", () => {
    const stem =
      "Evaluate the following:\nI. First rule holds.\nII. Second rule fails.\nIII. Third rule holds.";
    const segs = splitGlanceSegments(stem);
    expect(segs.filter((s) => s.role === "roman").map((s) => s.romanLabel)).toEqual([
      "I.",
      "II.",
      "III.",
    ]);
  });

  it("highlights uppercase exam trap words while protecting LaTeX and Cloze", () => {
    const tokens = highlightTrapWords("All statements are true EXCEPT which ONE is NOT valid?");
    expect(tokens.filter((t) => t.isTrap).map((t) => t.text)).toEqual(["EXCEPT", "NOT"]);

    const mathTokens = highlightTrapWords("Compute $O(n)$ when NOT zero");
    expect(mathTokens).toEqual([{ text: "Compute $O(n)$ when NOT zero", isTrap: false }]);
  });
});
