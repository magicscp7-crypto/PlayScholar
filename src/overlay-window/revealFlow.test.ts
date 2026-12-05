import { describe, expect, it } from "vitest";
import { detectCardSupportAvailability, resolveConfirmAction } from "./revealFlow";

describe("overlay dual-toggle revealFlow state machine", () => {
  it("handles MCQ with both toggles OFF -> submits immediately", () => {
    expect(
      resolveConfirmAction({
        cardType: "mcq",
        revealed: false,
        hideSupportFirst: false,
        stemHasSupport: true,
        optionsHaveSupport: true,
        supportRevealed: false,
        hideMcqOptions: false,
        mcqOptionsRevealed: false,
        dualRevealOrder: "support_then_options",
      }),
    ).toBe("submit_mcq");
  });

  it("handles MCQ with only Hide Support ON -> reveal_support then submit_mcq", () => {
    const base = {
      cardType: "mcq" as const,
      revealed: false,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: true,
      hideMcqOptions: false,
      mcqOptionsRevealed: false,
      dualRevealOrder: "support_then_options" as const,
    };
    expect(resolveConfirmAction({ ...base, supportRevealed: false })).toBe("reveal_support");
    expect(resolveConfirmAction({ ...base, supportRevealed: true })).toBe("submit_mcq");
  });

  it("handles MCQ with BOTH toggles ON under support_then_options (default)", () => {
    const base = {
      cardType: "mcq" as const,
      revealed: false,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: true,
      hideMcqOptions: true,
      dualRevealOrder: "support_then_options" as const,
    };
    // Step 1: stem translation first (options remain hidden for active recall)
    expect(
      resolveConfirmAction({
        ...base,
        supportRevealed: false,
        optionSupportRevealed: false,
        mcqOptionsRevealed: false,
      }),
    ).toBe("reveal_support");
    // Step 2: reveal target-language options (option translations still hidden)
    expect(
      resolveConfirmAction({
        ...base,
        supportRevealed: true,
        optionSupportRevealed: false,
        mcqOptionsRevealed: false,
      }),
    ).toBe("reveal_options");
    // Step 3: reveal option translations on next click/confirm
    expect(
      resolveConfirmAction({
        ...base,
        supportRevealed: true,
        optionSupportRevealed: false,
        mcqOptionsRevealed: true,
      }),
    ).toBe("reveal_option_support");
    // Step 4: submit chosen option
    expect(
      resolveConfirmAction({
        ...base,
        supportRevealed: true,
        optionSupportRevealed: true,
        mcqOptionsRevealed: true,
      }),
    ).toBe("submit_mcq");
  });

  it("handles MCQ with BOTH toggles ON under options_then_support (immersion)", () => {
    const base = {
      cardType: "mcq" as const,
      revealed: false,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: true,
      hideMcqOptions: true,
      dualRevealOrder: "options_then_support" as const,
    };
    // Step 1: reveal target-language options first
    expect(
      resolveConfirmAction({ ...base, supportRevealed: false, mcqOptionsRevealed: false }),
    ).toBe("reveal_options");
    // Step 2: reveal translation for stem + options
    expect(
      resolveConfirmAction({ ...base, supportRevealed: false, mcqOptionsRevealed: true }),
    ).toBe("reveal_support");
    // Step 3: submit
    expect(
      resolveConfirmAction({ ...base, supportRevealed: true, mcqOptionsRevealed: true }),
    ).toBe("submit_mcq");
  });

  it("avoids no-op reveal_support when stem is target-only and options are still hidden", () => {
    const base = {
      cardType: "mcq" as const,
      revealed: false,
      hideSupportFirst: true,
      stemHasSupport: false,
      optionsHaveSupport: true,
      hideMcqOptions: true,
      dualRevealOrder: "support_then_options" as const,
    };
    expect(
      resolveConfirmAction({ ...base, supportRevealed: false, mcqOptionsRevealed: false }),
    ).toBe("reveal_options");
    expect(
      resolveConfirmAction({ ...base, supportRevealed: false, mcqOptionsRevealed: true }),
    ).toBe("reveal_option_support");
  });

  it("handles Cloze with Hide Support ON -> reveal_support then reveal_cloze", () => {
    const base = {
      cardType: "cloze" as const,
      revealed: false,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: false,
      hideMcqOptions: true,
      mcqOptionsRevealed: false,
      dualRevealOrder: "support_then_options" as const,
    };
    expect(resolveConfirmAction({ ...base, supportRevealed: false })).toBe("reveal_support");
    expect(resolveConfirmAction({ ...base, supportRevealed: true })).toBe("reveal_cloze");
    expect(resolveConfirmAction({ ...base, revealed: true, supportRevealed: true })).toBe(
      "advance_or_grade",
    );
  });

  it("skips reveal_support automatically when card has no strippable support text", () => {
    const avail = detectCardSupportAvailability(
      {
        cardType: "mcq",
        question: "Pure English question without any translation?",
        options: ["Option A", "Option B", "Option C", "Option D"],
      },
      "en",
      "zh",
    );
    expect(avail.anyHasSupport).toBe(false);
    expect(
      resolveConfirmAction({
        cardType: "mcq",
        revealed: false,
        hideSupportFirst: true,
        stemHasSupport: avail.stemHasSupport,
        optionsHaveSupport: avail.optionsHaveSupport,
        explanationHasSupport: avail.explanationHasSupport,
        supportRevealed: false,
        hideMcqOptions: false,
        mcqOptionsRevealed: false,
        dualRevealOrder: "support_then_options",
      }),
    ).toBe("submit_mcq");
  });

  it("handles Cloze under answer_then_support -> reveal_cloze, then reveal_support, then advance_or_grade", () => {
    const base = {
      cardType: "cloze" as const,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: false,
      explanationHasSupport: true,
      hideMcqOptions: false,
      mcqOptionsRevealed: false,
      dualRevealOrder: "answer_then_support" as const,
    };
    // Step 1: reveal target-language answer first (support still hidden)
    expect(resolveConfirmAction({ ...base, revealed: false, supportRevealed: false })).toBe(
      "reveal_cloze",
    );
    // Step 2: reveal translation for stem + answer/explanation
    expect(resolveConfirmAction({ ...base, revealed: true, supportRevealed: false })).toBe(
      "reveal_support",
    );
    // Step 3: grade & advance
    expect(resolveConfirmAction({ ...base, revealed: true, supportRevealed: true })).toBe(
      "advance_or_grade",
    );
  });

  it("handles MCQ under answer_then_support -> reveal_options, submit_mcq, reveal_support, then advance_or_grade", () => {
    const base = {
      cardType: "mcq" as const,
      hideSupportFirst: true,
      stemHasSupport: true,
      optionsHaveSupport: true,
      explanationHasSupport: true,
      hideMcqOptions: true,
      dualRevealOrder: "answer_then_support" as const,
    };
    // Step 1: reveal target-language options first
    expect(
      resolveConfirmAction({
        ...base,
        revealed: false,
        mcqOptionsRevealed: false,
        supportRevealed: false,
        optionSupportRevealed: false,
      }),
    ).toBe("reveal_options");
    // Step 2: submit MCQ directly (skipping pre-answer translation)
    expect(
      resolveConfirmAction({
        ...base,
        revealed: false,
        mcqOptionsRevealed: true,
        supportRevealed: false,
        optionSupportRevealed: false,
      }),
    ).toBe("submit_mcq");
    // Step 3: after answer is revealed, reveal translation for question + options + explanation
    expect(
      resolveConfirmAction({
        ...base,
        revealed: true,
        mcqOptionsRevealed: true,
        supportRevealed: false,
        optionSupportRevealed: false,
      }),
    ).toBe("reveal_support");
    // Step 4: advance to next card
    expect(
      resolveConfirmAction({
        ...base,
        revealed: true,
        mcqOptionsRevealed: true,
        supportRevealed: true,
        optionSupportRevealed: true,
      }),
    ).toBe("advance_or_grade");
  });
});
