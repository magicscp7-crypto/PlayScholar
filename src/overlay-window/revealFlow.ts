import type { DualRevealOrder, StudyLangCode } from "../shared/preferences/studyLanguage";
import type { CardRecord, CardType } from "../shared/types";
import { splitBilingualStem, stripSupportLanguageText } from "../shared/utils/bilingual";

export type ConfirmStepAction =
  | "reveal_support"
  | "reveal_options"
  | "reveal_option_support"
  | "submit_mcq"
  | "reveal_cloze"
  | "advance_or_grade"
  | "reveal_teach_insight"
  | "reveal_teach_beat2_support"
  | "reveal_teach_example"
  | "complete_teach_step";

export interface CardSupportAvailability {
  stemHasSupport: boolean;
  optionsHaveSupport: boolean;
  explanationHasSupport: boolean;
  anyHasSupport: boolean;
}

export interface RevealFlowInput {
  cardType: CardType;
  revealed: boolean;
  hideSupportFirst: boolean;
  stemHasSupport: boolean;
  optionsHaveSupport: boolean;
  explanationHasSupport?: boolean;
  supportRevealed: boolean;
  optionSupportRevealed?: boolean;
  hideMcqOptions: boolean;
  mcqOptionsRevealed: boolean;
  dualRevealOrder: DualRevealOrder;
  /** True when the active card is a micro-lesson `[Teach]` step. */
  isTeachStep?: boolean;
  /** True when Beat 1 of a `[Teach]` step contains strippable support-language text. */
  beat1HasSupport?: boolean;
  /** True when Beat 2 of a `[Teach]` step contains strippable support-language text. */
  beat2HasSupport?: boolean;
  /** True once Beat 2 support-language text has been revealed. */
  beat2SupportRevealed?: boolean;
  /** True when the `[Teach]` step has a non-empty workedExample. */
  hasTeachExample?: boolean;
  /** True in compact layouts where workedExample starts collapsed by default. */
  teachExampleCollapsedByDefault?: boolean;
  /** True once the collapsed workedExample has been expanded. */
  teachExampleRevealed?: boolean;
}

export function detectCardSupportAvailability(
  card: (Pick<CardRecord, "cardType" | "question" | "options"> & { explanation?: string | null }) | null,
  targetLang: StudyLangCode,
  supportLang: StudyLangCode,
): CardSupportAvailability {
  if (!card) {
    return {
      stemHasSupport: false,
      optionsHaveSupport: false,
      explanationHasSupport: false,
      anyHasSupport: false,
    };
  }

  let stemHasSupport = false;
  if (card.cardType === "cloze") {
    const { primary, supportLine } = splitBilingualStem(card.question, targetLang, supportLang);
    stemHasSupport =
      Boolean(supportLine) ||
      stripSupportLanguageText(primary, targetLang, supportLang) !== primary;
  } else {
    stemHasSupport =
      stripSupportLanguageText(card.question, targetLang, supportLang) !== card.question;
  }

  const optionsHaveSupport =
    card.cardType === "mcq" &&
    Boolean(
      card.options?.some(
        (opt) => stripSupportLanguageText(opt, targetLang, supportLang) !== opt,
      ),
    );

  const explanationHasSupport = Boolean(
    card.explanation &&
      stripSupportLanguageText(card.explanation, targetLang, supportLang) !== card.explanation,
  );

  return {
    stemHasSupport,
    optionsHaveSupport,
    explanationHasSupport,
    anyHasSupport: stemHasSupport || optionsHaveSupport || explanationHasSupport,
  };
}

/**
 * Resolves the exact next step when the user presses Confirm / Flip (or clicks the primary action)
 * given the current combination of "Hide Support Language First" and "Hide Options First".
 */
export function resolveConfirmAction(input: RevealFlowInput): ConfirmStepAction {
  if (input.isTeachStep) {
    if (!input.revealed) {
      if (input.hideSupportFirst && input.beat1HasSupport && !input.supportRevealed) {
        return "reveal_support";
      }
      return "reveal_teach_insight";
    }
    if (input.hideSupportFirst && input.beat2HasSupport && !input.beat2SupportRevealed) {
      return "reveal_teach_beat2_support";
    }
    if (
      input.hasTeachExample &&
      input.teachExampleCollapsedByDefault &&
      !input.teachExampleRevealed
    ) {
      return "reveal_teach_example";
    }
    return "complete_teach_step";
  }

  const anySupport = Boolean(
    input.stemHasSupport || input.optionsHaveSupport || input.explanationHasSupport,
  );

  if (input.revealed) {
    if (
      input.dualRevealOrder === "answer_then_support" &&
      input.hideSupportFirst &&
      !input.supportRevealed &&
      anySupport
    ) {
      return "reveal_support";
    }
    return "advance_or_grade";
  }

  if (input.cardType === "cloze") {
    if (
      input.dualRevealOrder !== "answer_then_support" &&
      input.hideSupportFirst &&
      input.stemHasSupport &&
      !input.supportRevealed
    ) {
      return "reveal_support";
    }
    return "reveal_cloze";
  }

  // MCQ
  const optionsHidden = input.hideMcqOptions && !input.mcqOptionsRevealed;
  const optSupportRevealed = input.optionSupportRevealed ?? input.supportRevealed;
  const stemSupportHidden =
    input.hideSupportFirst && !input.supportRevealed && input.stemHasSupport;
  const optionSupportHidden =
    input.hideSupportFirst && !optSupportRevealed && input.optionsHaveSupport;

  if (optionsHidden) {
    if (input.dualRevealOrder === "support_then_options" && stemSupportHidden) {
      return "reveal_support";
    }
    return "reveal_options";
  }

  if (input.dualRevealOrder === "answer_then_support") {
    return "submit_mcq";
  }

  if (stemSupportHidden) {
    return "reveal_support";
  }

  if (optionSupportHidden) {
    return "reveal_option_support";
  }

  return "submit_mcq";
}
