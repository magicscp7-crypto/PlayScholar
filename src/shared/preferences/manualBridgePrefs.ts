export type CardGenMode = "dual" | "mcq_only" | "cloze_only" | "roman_multi_trap";

export type CardPriorityScope = "all" | "sab" | "sa";

export type CardFormatPreset =
  | "en_zh_bilingual"
  | "zh_en_bilingual"
  | "en_only"
  | "zh_only";

export interface CardFormatPresetMeta {
  id: CardFormatPreset;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  clozeExample: {
    question: string;
    answer: string;
  };
  mcqExample: {
    question: string;
    options: [string, string, string, string];
    explanation: string;
  };
  promptInstruction: string;
}

export const CARD_FORMAT_PRESETS: readonly CardFormatPresetMeta[] = [
  {
    id: "en_zh_bilingual",
    labelZh: "英→中双语（推荐）",
    labelEn: "EN → ZH Bilingual",
    descZh: "英文题干 → 换行中文题干；英文选项（中文译文）；英文答案（中文答案）",
    descEn: "English stem → Chinese stem; English option (Chinese); English answer (Chinese)",
    clozeExample: {
      question:
        "During software inspection, {{c1::entry criteria}} must be verified before planning roles.\n（中文：在软件审查中，分配角色前必须先核验 ____。）",
      answer: "entry criteria（准入条件）",
    },
    mcqExample: {
      question:
        "Which inspection role logs defects during the meeting without fixing them live?\n（中文：审查会上哪个角色只记录缺陷而不现场修复？）",
      options: [
        "Recorder（记录员）",
        "Moderator（主持人）",
        "Author（作者）",
        "Reader（朗读者）",
      ],
      explanation:
        "Recorder 负责在审查会上逐条记录缺陷；会议严禁现场修复，返工由 Author 会后完成。",
    },
    promptInstruction: `【出题语言与顺序铁律（英→中双语：英文题目 → 中文题目 → 英文答案 → 中文答案）】
- **严禁**只输出纯中文，也**严禁**写成“中文在前、英文在后”！
- 1. **选择题题干（mcqQuestion）**：第 1 行为纯英文题干，第 2 行为中文翻译：\`English question?\\n（中文：对应的自然中文题干？）\`
- 2. **选择题选项（mcqOptions）**：4 个选项统一为 \`English option（中文译文）\`（英文在前、中文括号在后）。
- 3. **挖空题干（clozeQuestion / appliedClozeQuestion）**：第 1 行为英文挖空句（含 \`{{c1::English answer}}\`），第 2 行为中文译文且用 \`____\` 占位、**严禁剧透答案**：\`English sentence with {{c1::term}}.\\n（中文：对应的中文句子 ____。）\`
- 4. **挖空答案（clozeAnswer / appliedClozeAnswer）**：统一为 \`English answer（中文答案）\`（英文答案在前、中文答案在后）。
- 5. **解析（explanation）**：用清晰自然的中文解释因果与干扰项陷阱，并保留英文核心术语。`,
  },
  {
    id: "zh_en_bilingual",
    labelZh: "中→英双语",
    labelEn: "ZH → EN Bilingual",
    descZh: "中文题干 → 换行英文题干；中文选项（英文术语）；中文答案（英文答案）",
    descEn: "Chinese stem → English stem; Chinese option (English); Chinese answer (English)",
    clozeExample: {
      question:
        "在软件审查中，分配角色前必须先核验 {{c1::准入条件}}。\n(EN: During software inspection, ____ must be verified before assigning roles.)",
      answer: "准入条件 (entry criteria)",
    },
    mcqExample: {
      question:
        "审查会上哪个角色只记录缺陷而不现场修复？\n(EN: Which inspection role logs defects during the meeting without fixing them live?)",
      options: [
        "记录员 (Recorder)",
        "主持人 (Moderator)",
        "作者 (Author)",
        "朗读者 (Reader)",
      ],
      explanation:
        "记录员（Recorder）负责在审查会上记录缺陷，现场不改代码，会后由作者（Author）返工。",
    },
    promptInstruction: `【出题语言与顺序铁律（中→英双语：中文在前、英文对照在后）】
- 1. **选择题题干（mcqQuestion）**：第 1 行为中文题干，第 2 行为英文对照：\`中文题干？\\n(EN: English question?)\`
- 2. **选择题选项（mcqOptions）**：4 个选项统一为 \`中文选项 (English option)\`。
- 3. **挖空题干（clozeQuestion / appliedClozeQuestion）**：第 1 行为中文挖空句（含 \`{{c1::中文答案}}\`），第 2 行为英文对照且用 \`____\` 占位、**严禁剧透答案**：\`中文句子 {{c1::答案}}。\\n(EN: English sentence ____.)\`
- 4. **挖空答案（clozeAnswer / appliedClozeAnswer）**：统一为 \`中文答案 (English answer)\`。
- 5. **解析（explanation）**：用清晰自然的中文解释并保留关键英文术语。`,
  },
  {
    id: "en_only",
    labelZh: "纯英文（全英考试）",
    labelEn: "English Only",
    descZh: "题干、选项、答案、解析全英文输出，贴合全英考场",
    descEn: "All stems, options, answers, and explanations strictly in English",
    clozeExample: {
      question:
        "During software inspection, {{c1::entry criteria}} must be verified before assigning roles.",
      answer: "entry criteria",
    },
    mcqExample: {
      question:
        "Which inspection role logs defects during the meeting without fixing them live?",
      options: ["Recorder", "Moderator", "Author", "Reader"],
      explanation:
        "The Recorder logs defects during the inspection meeting; live fixing is prohibited and rework is done by the Author afterward.",
    },
    promptInstruction: `【出题语言规范（纯英文模式）】
- 所有字段（\`clozeQuestion\`、\`clozeAnswer\`、\`mcqQuestion\`、\`mcqOptions\`、\`explanation\`、\`commonMistake\`）必须**100% 使用纯英文**，不要附加任何中文翻译或中文括号。`,
  },
  {
    id: "zh_only",
    labelZh: "纯中文（保留术语）",
    labelEn: "Chinese Only",
    descZh: "题干、选项、答案、解析均为自然中文（必要专有名词可保留英文）",
    descEn: "Natural Chinese for all fields (keeping essential technical terms)",
    clozeExample: {
      question:
        "在软件审查的计划阶段，分配角色前必须先核验 {{c1::准入条件（Entry Criteria）}}。",
      answer: "准入条件（Entry Criteria）",
    },
    mcqExample: {
      question: "在软件审查会议中，哪个角色负责记录缺陷且不进行现场修复？",
      options: ["记录员（Recorder）", "主持人（Moderator）", "作者（Author）", "朗读者（Reader）"],
      explanation: "记录员负责在审查会上逐条记录发现的缺陷，严禁现场修改，会后由作者返工。",
    },
    promptInstruction: `【出题语言规范（纯中文模式）】
- 所有字段（\`clozeQuestion\`、\`clozeAnswer\`、\`mcqQuestion\`、\`mcqOptions\`、\`explanation\`、\`commonMistake\`）统一使用**自然通顺的中文**命制，不要附加整句英文翻译（核心英文专有名词可按需附在术语旁）。`,
  },
];

export function getCardFormatPresetMeta(id?: CardFormatPreset): CardFormatPresetMeta {
  return CARD_FORMAT_PRESETS.find((p) => p.id === id) ?? CARD_FORMAT_PRESETS[0];
}

export interface ManualBridgePrefs {
  /** Pages per batch in Step 1 inventory & Express mode (4..60). */
  pagesPerBatch: number;
  /** Knowledge points per batch in Step 4 card generation (4..30). */
  kpsPerCardBatch: number;
  /** Generate both Cloze + MCQ ("dual"), MCQ only ("mcq_only"), or Cloze only ("cloze_only"). */
  cardGenMode: CardGenMode;
  /** Question & answer language/order preset for Stage 2 & Express card generation. */
  cardFormatPreset: CardFormatPreset;
  /** Which priority tiers to generate cards for: "all" (S-D), "sab" (S/A/B), or "sa" (S/A high-yield only). */
  cardPriorityScope: CardPriorityScope;
  /** Maximum cards to generate per document (0 = unlimited). */
  maxCardsPerDoc: number;
  /** Whether to generate an extra applied/counterexample Cloze card for S/A-tier KPs in dual mode. */
  includeAppliedCloze: boolean;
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
  cardFormatPreset: "en_zh_bilingual",
  cardPriorityScope: "sab",
  maxCardsPerDoc: 60,
  includeAppliedCloze: false,
  expressOneShotEnabled: false,
  autoCopyPrompt: true,
  autoReadClipboardJson: true,
};

function normalizeFormatPreset(val: unknown): CardFormatPreset {
  if (
    val === "en_zh_bilingual" ||
    val === "zh_en_bilingual" ||
    val === "en_only" ||
    val === "zh_only"
  ) {
    return val;
  }
  return DEFAULT_MANUAL_BRIDGE_PREFS.cardFormatPreset;
}

function normalizePriorityScope(val: unknown): CardPriorityScope {
  if (val === "all" || val === "sab" || val === "sa") return val;
  return DEFAULT_MANUAL_BRIDGE_PREFS.cardPriorityScope;
}

const TIER_WEIGHT: Record<string, number> = { S: 0, A: 1, B: 2, C: 3, D: 4 };

/**
 * Filters & caps target KPs according to the user's priority scope and per-document card budget.
 * Prioritizes S -> A -> B -> C -> D so high-yield exam topics are always covered first.
 */
export function selectKpsWithinCardBudget<
  T extends { priorityTier?: string; cardCount?: number; pageNumber?: number },
>(
  activePoints: T[],
  prefs: Pick<ManualBridgePrefs, "cardPriorityScope" | "maxCardsPerDoc" | "cardGenMode" | "includeAppliedCloze">,
  alreadyExistingCards = 0,
): { selected: T[]; estimatedCards: number; remainingBudget: number | null } {
  const allowedTiers =
    prefs.cardPriorityScope === "sa"
      ? new Set(["S", "A"])
      : prefs.cardPriorityScope === "sab"
        ? new Set(["S", "A", "B"])
        : null;

  const scoped = activePoints.filter((kp) => {
    if (!allowedTiers) return true;
    const tier = (kp.priorityTier || "B").toUpperCase();
    return allowedTiers.has(tier);
  });

  // Sort high-yield tiers first, then by slide page order
  const prioritized = [...scoped].sort((a, b) => {
    const wa = TIER_WEIGHT[(a.priorityTier || "B").toUpperCase()] ?? 2;
    const wb = TIER_WEIGHT[(b.priorityTier || "B").toUpperCase()] ?? 2;
    return wa - wb || (a.pageNumber ?? 0) - (b.pageNumber ?? 0);
  });

  const cardsPerKp = (kp: T) => {
    if (prefs.cardGenMode === "mcq_only" || prefs.cardGenMode === "cloze_only") return 1;
    const tier = (kp.priorityTier || "B").toUpperCase();
    const extra = prefs.includeAppliedCloze && (tier === "S" || tier === "A") ? 1 : 0;
    return 2 + extra;
  };

  if (!prefs.maxCardsPerDoc || prefs.maxCardsPerDoc <= 0) {
    const est = prioritized.reduce((acc, kp) => acc + cardsPerKp(kp), 0);
    return { selected: prioritized, estimatedCards: est, remainingBudget: null };
  }

  const remainingBudget = Math.max(0, prefs.maxCardsPerDoc - alreadyExistingCards);
  if (remainingBudget === 0) {
    return { selected: [], estimatedCards: 0, remainingBudget: 0 };
  }

  const selected: T[] = [];
  let estimatedCards = 0;
  for (const kp of prioritized) {
    const cost = cardsPerKp(kp);
    if (selected.length > 0 && estimatedCards + cost > remainingBudget) {
      break;
    }
    selected.push(kp);
    estimatedCards += cost;
    if (estimatedCards >= remainingBudget) break;
  }

  // Restore natural page order for smoother batching
  selected.sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0));
  return { selected, estimatedCards, remainingBudget };
}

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
      parsed.cardGenMode === "mcq_only" ||
      parsed.cardGenMode === "cloze_only" ||
      parsed.cardGenMode === "roman_multi_trap"
        ? parsed.cardGenMode
        : "dual";
    return {
      pagesPerBatch,
      kpsPerCardBatch,
      cardGenMode,
      cardFormatPreset: normalizeFormatPreset(parsed.cardFormatPreset),
      cardPriorityScope: normalizePriorityScope(parsed.cardPriorityScope),
      maxCardsPerDoc:
        Number.isFinite(parsed.maxCardsPerDoc) && parsed.maxCardsPerDoc! >= 0
          ? Math.min(500, Math.round(parsed.maxCardsPerDoc!))
          : DEFAULT_MANUAL_BRIDGE_PREFS.maxCardsPerDoc,
      includeAppliedCloze: Boolean(parsed.includeAppliedCloze),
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
      next.cardGenMode === "mcq_only" ||
      next.cardGenMode === "cloze_only" ||
      next.cardGenMode === "roman_multi_trap"
        ? next.cardGenMode
        : "dual",
    cardFormatPreset: normalizeFormatPreset(next.cardFormatPreset),
    cardPriorityScope: normalizePriorityScope(next.cardPriorityScope),
    maxCardsPerDoc:
      Number.isFinite(next.maxCardsPerDoc) && next.maxCardsPerDoc >= 0
        ? Math.min(500, Math.round(next.maxCardsPerDoc))
        : DEFAULT_MANUAL_BRIDGE_PREFS.maxCardsPerDoc,
    includeAppliedCloze: Boolean(next.includeAppliedCloze),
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
