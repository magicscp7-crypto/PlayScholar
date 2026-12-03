import type { DualRevealOrder, StudyLangCode } from "../shared/preferences/studyLanguage";
import type { CardRecord, CardType } from "../shared/types";
import { splitBilingualStem, stripSupportLanguageText } from "../shared/utils/bilingual";

export type ConfirmStepAction =
  | "reveal_support"
  | "reveal_options"
  | "reveal_option_support"
  | "submit_mcq"
  | "reveal_cloze"
  | "advance_or_grade";

export interface CardSupportAvailability {
  stemHasSupport: boolean;
  optionsHaveSupport: boolean;
  anyHasSupport: boolean;
}

export interface RevealFlowInput {
  cardType: CardType;
  revealed: boolean;
  hideSupportFirst: boolean;
  stemHasSupport: boolean;
  optionsHaveSupport: boolean;
  supportRevealed: boolean;
  optionSupportRevealed?: boolean;
  hideMcqOptions: boolean;
  mcqOptionsRevealed: boolean;
  dualRevealOrder: DualRevealOrder;
}

export function detectCardSupportAvailability(
  card: Pick<CardRecord, "cardType" | "question" | "options"> | null,
  targetLang: StudyLangCode,
  supportLang: StudyLangCode,
): CardSupportAvailability {
  if (!card) {
    return { stemHasSupport: false, optionsHaveSupport: false, anyHasSupport: false };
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

  return {
    stemHasSupport,
    optionsHaveSupport,
    anyHasSupport: stemHasSupport || optionsHaveSupport,
  };
}

/**
 * Resolves the exact next step when the user presses Confirm / Flip (or clicks the primary action)
 * given the current combination of "Hide Support Language First" and "Hide Options First".
 */
export function resolveConfirmAction(input: RevealFlowInput): ConfirmStepAction {
  if (input.revealed) {
    return "advance_or_grade";
  }

  if (input.cardType === "cloze") {
    if (input.hideSupportFirst && input.stemHasSupport && !input.supportRevealed) {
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

  if (stemSupportHidden) {
    return "reveal_support";
  }

  if (optionSupportHidden) {
    return "reveal_option_support";
  }

  return "submit_mcq";
}
