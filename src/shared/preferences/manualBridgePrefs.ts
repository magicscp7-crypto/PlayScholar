export type CardGenMode = "dual" | "mcq_only" | "cloze_only";

export interface ManualBridgePrefs {
  /** Pages per batch in Step 1 inventory & Express mode (4..60). */
  pagesPerBatch: number;
  /** Knowledge points per batch in Step 4 card generation (4..30). */
  kpsPerCardBatch: number;
  /** Generate both Cloze + MCQ ("dual"), MCQ only ("mcq_only"), or Cloze only ("cloze_only"). */
  cardGenMode: CardGenMode;
  /** Show optional 1-step Express button (inventory + card gen in a single call per chunk). */
  expressOneShotEnabled: boolean;
  /** Automatically copy the prompt to clipboard whenever a bridge batch opens/advances. */
  autoCopyPrompt: boolean;
  /** Automatically read clipboard JSON when returning focus to PlayScholar. */
  autoReadClipboardJson: boolean;
}

const STORAGE_KEY = "playscholar_manual_bridge_prefs_v1";

export const DEFAULT_MANUAL_BRIDGE_PREFS: ManualBridgePrefs = {
  pagesPerBatch: 15,
  kpsPerCardBatch: 12,
  cardGenMode: "dual",
  expressOneShotEnabled: false,
  autoCopyPrompt: true,
  autoReadClipboardJson: true,
};

export function loadManualBridgePrefs(): ManualBridgePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MANUAL_BRIDGE_PREFS };
    const parsed = JSON.parse(raw) as Partial<ManualBridgePrefs>;
    const pagesPerBatch = Number.isFinite(parsed.pagesPerBatch)
      ? Math.max(4, Math.min(60, Math.round(parsed.pagesPerBatch!)))
      : DEFAULT_MANUAL_BRIDGE_PREFS.pagesPerBatch;
    const kpsPerCardBatch = Number.isFinite(parsed.kpsPerCardBatch)
      ? Math.max(4, Math.min(30, Math.round(parsed.kpsPerCardBatch!)))
      : DEFAULT_MANUAL_BRIDGE_PREFS.kpsPerCardBatch;
    const cardGenMode: CardGenMode =
      parsed.cardGenMode === "mcq_only" || parsed.cardGenMode === "cloze_only"
        ? parsed.cardGenMode
        : "dual";
    return {
      pagesPerBatch,
      kpsPerCardBatch,
      cardGenMode,
      expressOneShotEnabled: Boolean(parsed.expressOneShotEnabled),
      autoCopyPrompt: parsed.autoCopyPrompt !== false,
      autoReadClipboardJson: parsed.autoReadClipboardJson !== false,
    };
  } catch {
    return { ...DEFAULT_MANUAL_BRIDGE_PREFS };
  }
}

export function saveManualBridgePrefs(next: ManualBridgePrefs): ManualBridgePrefs {
  const sanitized: ManualBridgePrefs = {
    pagesPerBatch: Math.max(4, Math.min(60, Math.round(next.pagesPerBatch || 15))),
    kpsPerCardBatch: Math.max(4, Math.min(30, Math.round(next.kpsPerCardBatch || 12))),
    cardGenMode:
      next.cardGenMode === "mcq_only" || next.cardGenMode === "cloze_only"
        ? next.cardGenMode
        : "dual",
    expressOneShotEnabled: Boolean(next.expressOneShotEnabled),
    autoCopyPrompt: Boolean(next.autoCopyPrompt),
    autoReadClipboardJson: Boolean(next.autoReadClipboardJson),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    window.dispatchEvent(new CustomEvent("playscholar:manual-bridge-prefs", { detail: sanitized }));
  } catch {
    // Ignore storage errors
  }
  return sanitized;
}
