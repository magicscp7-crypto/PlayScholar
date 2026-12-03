/**
 * Multilingual bilingual text display utilities for PlayScholar cards.
 * Supports arbitrary target + support language pairs (EN-ZH, JA-ZH, KO-ZH, ZH-EN, DE/FR/ES-EN, etc.)
 * while preserving Markdown (`**bold**`, `` `code` ``), KaTeX (`$...$`), and Cloze (`{{c1::...}}`).
 */

import type { StudyLangCode } from "../preferences/studyLanguage";

const PAREN_OPENS = new Set(["(", "（"]);
const PAREN_CLOSES = new Set([")", "）"]);

const HAN_RE = /[\u4e00-\u9fff]/;
const HAN_GLOBAL_RE = /[\u4e00-\u9fff]/g;
const KANA_RE = /[\u3040-\u30ff]/;
const KANA_GLOBAL_RE = /[\u3040-\u30ff]/g;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
const HANGUL_GLOBAL_RE = /[\uac00-\ud7af\u1100-\u11ff]/g;
const CYRILLIC_RE = /[\u0400-\u04ff]/;
const CYRILLIC_GLOBAL_RE = /[\u0400-\u04ff]/g;
const LATIN_WORD_GLOBAL_RE = /[A-Za-z\u00c0-\u024f]{2,}/g;

type ScriptFamily = "han" | "ja" | "ko" | "cyrillic" | "latin";

function getScriptFamily(lang: StudyLangCode): ScriptFamily {
  switch (lang) {
    case "zh":
      return "han";
    case "ja":
      return "ja";
    case "ko":
      return "ko";
    case "ru":
      return "cyrillic";
    default:
      return "latin";
  }
}

function getSupportPrefixRegex(supportLang: StudyLangCode, anchorStart = false): RegExp {
  const lead = anchorStart ? "(?:^|\\r?\\n|\\s+)" : "(?:\\r?\\n|\\s+)";
  let labels: string;
  switch (supportLang) {
    case "zh":
      labels = "(?:中文|译文|释义|译|ZH)";
      break;
    case "en":
      labels = "(?:English|Translation|Meaning|EN)";
      break;
    case "ja":
      labels = "(?:日本語|和訳|JA|JP)";
      break;
    case "ko":
      labels = "(?:한국어|해석|KO|KR)";
      break;
    case "de":
      labels = "(?:Deutsch|Translation|DE)";
      break;
    case "fr":
      labels = "(?:Français|Francais|Translation|FR)";
      break;
    case "es":
      labels = "(?:Español|Espanol|Translation|ES)";
      break;
    case "ru":
      labels = "(?:Русский|Перевод|Translation|RU)";
      break;
    default:
      labels = "(?:Translation|Meaning|中文|译文|译)";
      break;
  }
  return new RegExp(`${lead}${labels}[:：]`, "i");
}

function countScriptUnits(text: string, lang: StudyLangCode): number {
  const family = getScriptFamily(lang);
  switch (family) {
    case "han":
      return (text.match(HAN_GLOBAL_RE) ?? []).length;
    case "ja":
      return (text.match(KANA_GLOBAL_RE) ?? []).length;
    case "ko":
      return (text.match(HANGUL_GLOBAL_RE) ?? []).length;
    case "cyrillic":
      return (text.match(CYRILLIC_GLOBAL_RE) ?? []).length;
    case "latin":
      return (text.match(LATIN_WORD_GLOBAL_RE) ?? []).length;
  }
}

function isSupportParenthetical(
  segmentWithParens: string,
  targetLang: StudyLangCode,
  supportLang: StudyLangCode,
): boolean {
  const inner = segmentWithParens.slice(1, -1).trim();
  if (!inner) return false;

  const targetFamily = getScriptFamily(targetLang);
  const supportFamily = getScriptFamily(supportLang);

  // Special case: Japanese target + Chinese support (both use Han, distinguished by Kana)
  if (targetFamily === "ja" && supportFamily === "han") {
    return HAN_RE.test(inner) && !KANA_RE.test(inner);
  }
  // Special case: Chinese target + Japanese support
  if (targetFamily === "han" && supportFamily === "ja") {
    return KANA_RE.test(inner);
  }

  // Distinct script families
  if (targetFamily !== supportFamily) {
    switch (supportFamily) {
      case "han":
        return HAN_RE.test(inner);
      case "ja":
        return KANA_RE.test(inner);
      case "ko":
        return HANGUL_RE.test(inner);
      case "cyrillic":
        return CYRILLIC_RE.test(inner);
      case "latin": {
        // Avoid stripping short technical acronyms like (CPU) or (SQL) when target is CJK/Cyrillic
        if (countScriptUnits(inner, targetLang) > 0) return false;
        const words = inner.match(LATIN_WORD_GLOBAL_RE) ?? [];
        const lowerChars = (inner.match(/[a-z\u00e0-\u024f]/g) ?? []).length;
        return words.length >= 2 || lowerChars >= 4;
      }
    }
  }

  // Same script family (e.g. de + en, fr + en): only strip longer phrase parentheticals (>= 3 words)
  // so technical parentheticals like (master/slave) or (Figure 8.7) are preserved.
  const words = inner.match(LATIN_WORD_GLOBAL_RE) ?? [];
  return words.length >= 3;
}

function stripSupportParentheticals(
  input: string,
  targetLang: StudyLangCode,
  supportLang: StudyLangCode,
): string {
  const sameLatinFamily =
    getScriptFamily(targetLang) === "latin" && getScriptFamily(supportLang) === "latin";

  let result = input;
  let changed = true;
  let guard = 0;

  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    let out = "";
    let i = 0;
    while (i < result.length) {
      if (PAREN_OPENS.has(result[i])) {
        let depth = 0;
        let j = i;
        while (j < result.length) {
          if (PAREN_OPENS.has(result[j])) depth += 1;
          else if (PAREN_CLOSES.has(result[j])) {
            depth -= 1;
            if (depth === 0) break;
          }
          j += 1;
        }
        if (depth === 0 && j < result.length) {
          const segment = result.slice(i, j + 1);
          const isTrailing = result.slice(j + 1).trim().length === 0;
          if (
            (!sameLatinFamily || isTrailing) &&
            isSupportParenthetical(segment, targetLang, supportLang)
          ) {
            changed = true;
            i = j + 1;
            continue;
          }
        } else if (
          !sameLatinFamily &&
          isSupportParenthetical(`(${result.slice(i + 1)})`, targetLang, supportLang)
        ) {
          changed = true;
          break;
        }
      }
      out += result[i];
      i += 1;
    }
    result = out;
  }

  return result;
}

function shouldKeepLineAsTarget(
  line: string,
  targetLang: StudyLangCode,
  supportLang: StudyLangCode,
): boolean {
  if (!line) return false;

  const targetFamily = getScriptFamily(targetLang);
  const supportFamily = getScriptFamily(supportLang);

  if (targetFamily === "ja" && supportFamily === "han") {
    // Drop pure-Han Chinese translation lines that contain no Kana
    if (HAN_RE.test(line) && !KANA_RE.test(line)) return false;
    return true;
  }
  if (targetFamily === "han" && supportFamily === "ja") {
    if (KANA_RE.test(line)) return false;
    return true;
  }
  if (targetFamily === supportFamily) {
    return true;
  }

  const supportCount = countScriptUnits(line, supportLang);
  if (supportCount === 0) return true;
  const targetCount = countScriptUnits(line, targetLang);
  return targetCount > supportCount;
}

function hasReadableContent(text: string): boolean {
  return /[A-Za-z0-9\u00c0-\u024f\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(
    text,
  );
}

/**
 * Splits a bilingual Cloze stem into its target-language primary line and its trailing
 * support-language line (handling explicit labels like `中文：`, `EN:`, `日本語：`, or `||`).
 */
export function splitBilingualStem(
  text: string,
  targetLang: StudyLangCode = "en",
  supportLang: StudyLangCode = "zh",
): { primary: string; zhLine: string | null; supportLine: string | null } {
  const prefixMatch = getSupportPrefixRegex(supportLang, false).exec(text);
  if (prefixMatch) {
    const supportLine = text.slice(prefixMatch.index).trimStart();
    return {
      primary: text.slice(0, prefixMatch.index).trimEnd(),
      zhLine: supportLine,
      supportLine,
    };
  }

  const pipeIdx = text.indexOf("||");
  if (pipeIdx > 0) {
    const primary = text.slice(0, pipeIdx).trimEnd();
    const supportLine = text.slice(pipeIdx + 2).trimStart();
    if (primary && supportLine) {
      return { primary, zhLine: supportLine, supportLine };
    }
  }

  // Fallback for multi-line stems where the second line is purely in the support language
  const lines = text.split(/\r?\n/);
  if (lines.length >= 2 && getScriptFamily(targetLang) !== getScriptFamily(supportLang)) {
    const firstNonEmpty = lines[0]?.trim() ?? "";
    const rest = lines.slice(1).join("\n").trim();
    if (
      firstNonEmpty &&
      rest &&
      shouldKeepLineAsTarget(firstNonEmpty, targetLang, supportLang) &&
      !shouldKeepLineAsTarget(rest, targetLang, supportLang)
    ) {
      return { primary: firstNonEmpty, zhLine: rest, supportLine: rest };
    }
  }

  return { primary: text, zhLine: null, supportLine: null };
}

/**
 * Strips support-language translations, parentheticals, and category badges from a card stem
 * or option for target-language-first display, while preserving Markdown, KaTeX, and `{{c1::...}}`.
 * Falls back to `raw` if the card has no target-language text so it never renders blank.
 */
export function stripSupportLanguageText(
  raw: string,
  targetLang: StudyLangCode = "en",
  supportLang: StudyLangCode = "zh",
): string {
  // 1. Drop trailing explicit support-language prefix block (e.g. `中文：...`, `EN:...`, `日本語：...`)
  const prefixRe = getSupportPrefixRegex(supportLang, true);
  let text = raw;
  const prefixMatch = prefixRe.exec(text);
  if (prefixMatch) {
    text = text.slice(0, prefixMatch.index);
  }

  // 2. Drop universal `||` bilingual separator suffix
  const pipeIdx = text.indexOf("||");
  if (pipeIdx > 0) {
    text = text.slice(0, pipeIdx);
  }

  // 3. Strip support-language category badges like 【场景应用】 when support is CJK
  const targetFamily = getScriptFamily(targetLang);
  const supportFamily = getScriptFamily(supportLang);
  if (supportFamily === "han" && targetFamily !== "han") {
    text = text.replace(/【[^】]*[\u4e00-\u9fff][^】]*】/g, "");
  } else if (supportFamily === "ko" && targetFamily !== "ko") {
    text = text.replace(/【[^】]*[\uac00-\ud7af][^】]*】/g, "");
  }

  // 4. Per-line: remove balanced support-language parentheticals and drop support-dominant lines
  const keptLines = text
    .split(/\r?\n/)
    .map((line) => stripSupportParentheticals(line, targetLang, supportLang).trim())
    .filter((line) => shouldKeepLineAsTarget(line, targetLang, supportLang));

  let joined = keptLines.join("\n");

  // 5. Final inline cleanup for completely disjoint non-Latin scripts
  if (targetFamily !== supportFamily) {
    if (supportFamily === "han" && targetFamily !== "ja") {
      joined = joined.replace(HAN_GLOBAL_RE, "");
    } else if (supportFamily === "ko") {
      joined = joined.replace(HANGUL_GLOBAL_RE, "");
    } else if (supportFamily === "cyrillic") {
      joined = joined.replace(CYRILLIC_GLOBAL_RE, "");
    } else if (supportFamily === "ja" && targetFamily !== "han") {
      joined = joined.replace(KANA_GLOBAL_RE, "");
    }
  }

  joined = joined.replace(/[ \t]{2,}/g, " ").trim();

  if (!joined || !hasReadableContent(joined)) {
    return raw;
  }
  return joined;
}

/**
 * Returns true if the text is predominantly written in the support language
 * (e.g. a Chinese explanation when targetLang=en, supportLang=zh).
 */
export function isSupportDominantText(
  raw: string,
  targetLang: StudyLangCode = "en",
  supportLang: StudyLangCode = "zh",
): boolean {
  const targetFamily = getScriptFamily(targetLang);
  const supportFamily = getScriptFamily(supportLang);

  if (targetFamily === "ja" && supportFamily === "han") {
    return countScriptUnits(raw, "zh") >= 4 && !KANA_RE.test(raw);
  }
  if (targetFamily === "han" && supportFamily === "ja") {
    return countScriptUnits(raw, "ja") >= 4;
  }
  if (targetFamily === supportFamily) {
    return getSupportPrefixRegex(supportLang, true).test(raw);
  }

  const supportCount = countScriptUnits(raw, supportLang);
  if (supportCount === 0) return false;
  const targetCount = countScriptUnits(raw, targetLang);
  return supportCount >= 4 && supportCount >= targetCount;
}

/** Backward-compatible EN-ZH alias for `stripSupportLanguageText`. */
export function stripChineseDisplayText(raw: string): string {
  return stripSupportLanguageText(raw, "en", "zh");
}

/** Backward-compatible EN-ZH alias for `isSupportDominantText`. */
export function isChineseDominantText(raw: string): boolean {
  return isSupportDominantText(raw, "en", "zh");
}
