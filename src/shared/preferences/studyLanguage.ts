import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../ipc/overlay";

export type ReviewLanguageMode = "monolingual" | "bilingual";

export type StudyLangCode =
  | "zh"
  | "en"
  | "ja"
  | "ko"
  | "de"
  | "fr"
  | "es"
  | "ru"
  | "other";

export type SupportVisibility = "always_show" | "hide_first" | "force_hide";

export type DualRevealOrder =
  | "support_then_options"
  | "options_then_support"
  | "answer_then_support";

export interface StudyLanguagePrefs {
  mode: ReviewLanguageMode;
  targetLang: StudyLangCode;
  supportLang: StudyLangCode;
  supportVisibility: SupportVisibility;
  dualRevealOrder: DualRevealOrder;
}

export interface StudyLangMeta {
  code: StudyLangCode;
  nameZh: string;
  nameEn: string;
  shortZh: string;
  shortEn: string;
  /** Standard prefix label used in Cloze / bilingual card generation (e.g. `中文：`, `EN:`, `日本語：`). */
  cardPrefixLabel: string;
}

export const STUDY_LANG_OPTIONS: StudyLangMeta[] = [
  { code: "en", nameZh: "英语 (English)", nameEn: "English", shortZh: "英文", shortEn: "EN", cardPrefixLabel: "EN:" },
  { code: "zh", nameZh: "中文 (Chinese)", nameEn: "Chinese", shortZh: "中文", shortEn: "ZH", cardPrefixLabel: "中文：" },
  { code: "ja", nameZh: "日语 (日本語)", nameEn: "Japanese", shortZh: "日文", shortEn: "JA", cardPrefixLabel: "日本語：" },
  { code: "ko", nameZh: "韩语 (한국어)", nameEn: "Korean", shortZh: "韩文", shortEn: "KO", cardPrefixLabel: "한국어：" },
  { code: "de", nameZh: "德语 (Deutsch)", nameEn: "German", shortZh: "德文", shortEn: "DE", cardPrefixLabel: "DE:" },
  { code: "fr", nameZh: "法语 (Français)", nameEn: "French", shortZh: "法文", shortEn: "FR", cardPrefixLabel: "FR:" },
  { code: "es", nameZh: "西语 (Español)", nameEn: "Spanish", shortZh: "西文", shortEn: "ES", cardPrefixLabel: "ES:" },
  { code: "ru", nameZh: "俄语 (Русский)", nameEn: "Russian", shortZh: "俄文", shortEn: "RU", cardPrefixLabel: "RU:" },
  { code: "other", nameZh: "其他语种", nameEn: "Other", shortZh: "译文", shortEn: "Trans", cardPrefixLabel: "Translation:" },
];

export const DEFAULT_STUDY_LANGUAGE_PREFS: StudyLanguagePrefs = {
  mode: "monolingual",
  targetLang: "en",
  supportLang: "zh",
  supportVisibility: "hide_first",
  dualRevealOrder: "support_then_options",
};

const STORAGE_KEY = "playscholar_study_lang_prefs_v1";
const LEGACY_FORCE_HIDE_ZH_KEY = "playscholar_force_hide_chinese_v1";
const LEGACY_OVERLAY_HIDE_ZH_KEY = "playscholar_overlay_hide_chinese_v1";
export const STUDY_LANG_PREFS_CHANGED_EVENT = "playscholar://study-lang-prefs-changed";

const VALID_MODES = new Set<ReviewLanguageMode>(["monolingual", "bilingual"]);
const VALID_LANGS = new Set<StudyLangCode>(STUDY_LANG_OPTIONS.map((o) => o.code));
const VALID_VIS = new Set<SupportVisibility>(["always_show", "hide_first", "force_hide"]);
const VALID_ORDERS = new Set<DualRevealOrder>([
  "support_then_options",
  "options_then_support",
  "answer_then_support",
]);

export function getStudyLangMeta(code: StudyLangCode): StudyLangMeta {
  return STUDY_LANG_OPTIONS.find((item) => item.code === code) ?? STUDY_LANG_OPTIONS[STUDY_LANG_OPTIONS.length - 1];
}

export function getHideSupportButtonLabel(supportLang: StudyLangCode, isZhUi: boolean): string {
  const meta = getStudyLangMeta(supportLang);
  if (isZhUi) {
    return supportLang === "other" ? "先隐译文" : `先隐${meta.shortZh}`;
  }
  return supportLang === "other" ? "Hide Trans" : `Hide ${meta.shortEn}`;
}

export function getRevealSupportActionLabel(supportLang: StudyLangCode, isZhUi: boolean): string {
  const meta = getStudyLangMeta(supportLang);
  if (isZhUi) {
    return supportLang === "other" ? "显示译文" : `显示${meta.shortZh}`;
  }
  return supportLang === "other" ? "Reveal Translation" : `Reveal ${meta.shortEn}`;
}

export function getImmersionBadgeLabel(targetLang: StudyLangCode, isZhUi: boolean): string {
  const meta = getStudyLangMeta(targetLang);
  if (isZhUi) {
    return targetLang === "other" ? "沉浸考场" : `全${meta.shortZh}考场`;
  }
  return targetLang === "other" ? "Immersion" : `${meta.shortEn} Only`;
}

function sanitizePrefs(raw: Partial<StudyLanguagePrefs> | null | undefined): StudyLanguagePrefs {
  const mode: ReviewLanguageMode =
    raw?.mode && VALID_MODES.has(raw.mode) ? raw.mode : DEFAULT_STUDY_LANGUAGE_PREFS.mode;
  const targetLang: StudyLangCode =
    raw?.targetLang && VALID_LANGS.has(raw.targetLang)
      ? raw.targetLang
      : DEFAULT_STUDY_LANGUAGE_PREFS.targetLang;
  let supportLang: StudyLangCode =
    raw?.supportLang && VALID_LANGS.has(raw.supportLang)
      ? raw.supportLang
      : DEFAULT_STUDY_LANGUAGE_PREFS.supportLang;
  if (supportLang === targetLang && supportLang !== "other") {
    supportLang = targetLang === "zh" ? "en" : "zh";
  }
  const supportVisibility: SupportVisibility =
    raw?.supportVisibility && VALID_VIS.has(raw.supportVisibility)
      ? raw.supportVisibility
      : DEFAULT_STUDY_LANGUAGE_PREFS.supportVisibility;
  const dualRevealOrder: DualRevealOrder =
    raw?.dualRevealOrder && VALID_ORDERS.has(raw.dualRevealOrder)
      ? raw.dualRevealOrder
      : DEFAULT_STUDY_LANGUAGE_PREFS.dualRevealOrder;

  return {
    mode,
    targetLang,
    supportLang,
    supportVisibility,
    dualRevealOrder,
  };
}

export function loadStudyLanguagePrefs(): StudyLanguagePrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return sanitizePrefs(JSON.parse(raw) as Partial<StudyLanguagePrefs>);
    }

    // One-time seamless migration from legacy Chinese-only keys
    const legacyForce = localStorage.getItem(LEGACY_FORCE_HIDE_ZH_KEY) === "true";
    const legacyHide = localStorage.getItem(LEGACY_OVERLAY_HIDE_ZH_KEY) === "true";
    if (legacyForce) {
      const migrated: StudyLanguagePrefs = {
        mode: "bilingual",
        targetLang: "en",
        supportLang: "zh",
        supportVisibility: "force_hide",
        dualRevealOrder: "support_then_options",
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
    if (legacyHide) {
      const migrated: StudyLanguagePrefs = {
        mode: "bilingual",
        targetLang: "en",
        supportLang: "zh",
        supportVisibility: "hide_first",
        dualRevealOrder: "support_then_options",
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_STUDY_LANGUAGE_PREFS };
}

export async function saveStudyLanguagePrefs(prefs: StudyLanguagePrefs): Promise<StudyLanguagePrefs> {
  const sanitized = sanitizePrefs(prefs);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(STUDY_LANG_PREFS_CHANGED_EVENT, sanitized);
  }
  return sanitized;
}

export async function subscribeStudyLanguagePrefsChanged(
  handler: (prefs: StudyLanguagePrefs) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        handler(sanitizePrefs(JSON.parse(e.newValue) as Partial<StudyLanguagePrefs>));
      } catch {
        // ignore malformed storage value
      }
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<StudyLanguagePrefs>(STUDY_LANG_PREFS_CHANGED_EVENT, (event) => {
      if (event.payload) handler(sanitizePrefs(event.payload));
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}
