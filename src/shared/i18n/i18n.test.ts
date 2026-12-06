/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import i18n from "./index";

type TranslationDict = Record<string, unknown>;

const rawSourceModules = import.meta.glob<string>(
  [
    "../../main-window/**/*.ts",
    "../../main-window/**/*.tsx",
    "../../overlay-window/**/*.ts",
    "../../overlay-window/**/*.tsx",
    "../../shared/**/*.ts",
    "../../shared/**/*.tsx",
    "!**/*.test.ts",
    "!**/*.test.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
);

/** Resolve a dot-separated i18n key inside a nested translation dictionary. */
function resolveKey(dict: TranslationDict, key: string): unknown {
  const parts = key.split(".");
  let current: unknown = dict;
  for (const part of parts) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return undefined;
    }
    current = (current as TranslationDict)[part];
  }
  return current;
}

/** Extract static `t("...")` / `t('...')` / `i18n.t("...")` keys from source code. */
function extractStaticKeys(source: string): string[] {
  const keys: string[] = [];
  const regex = /(?<![a-zA-Z0-9_$.])(?:i18n\.)?t\(\s*["']([a-zA-Z0-9_.-]+)["']\s*[,)]/g;
  for (const match of source.matchAll(regex)) {
    const key = match[1];
    if (key.includes(".") || key === "appName") {
      keys.push(key);
    }
  }
  return keys;
}

describe("i18n translation coverage", () => {
  const zhDict = i18n.getResourceBundle("zh-CN", "translation") as TranslationDict;
  const enDict = i18n.getResourceBundle("en-US", "translation") as TranslationDict;

  it("loads non-empty merged zh-CN and en-US translation bundles", () => {
    expect(zhDict).toBeTruthy();
    expect(enDict).toBeTruthy();
    expect(Object.keys(zhDict).length).toBeGreaterThan(0);
    expect(Object.keys(enDict).length).toBeGreaterThan(0);
  });

  it("resolves every static t(...) and i18n.t(...) key in both zh-CN and en-US", () => {
    const entries = Object.entries(rawSourceModules);
    expect(entries.length).toBeGreaterThan(0);

    const keyLocations = new Map<string, string[]>();
    for (const [filePath, content] of entries) {
      for (const key of extractStaticKeys(content)) {
        const list = keyLocations.get(key) ?? [];
        if (!list.includes(filePath)) list.push(filePath);
        keyLocations.set(key, list);
      }
    }

    expect(keyLocations.size).toBeGreaterThan(0);

    const missingInZh: string[] = [];
    const missingInEn: string[] = [];

    for (const [key, locations] of keyLocations.entries()) {
      const zhVal = resolveKey(zhDict, key);
      if (typeof zhVal !== "string" || zhVal.trim().length === 0) {
        missingInZh.push(`${key} (${locations.join(", ")})`);
      }

      const enVal = resolveKey(enDict, key);
      if (typeof enVal !== "string" || enVal.trim().length === 0) {
        missingInEn.push(`${key} (${locations.join(", ")})`);
      }
    }

    expect(missingInZh, `Missing/empty zh-CN keys:\n${missingInZh.join("\n")}`).toEqual([]);
    expect(missingInEn, `Missing/empty en-US keys:\n${missingInEn.join("\n")}`).toEqual([]);
  });

  it("resolves dynamic template key families in both zh-CN and en-US", () => {
    const dynamicKeys = [
      // ratings.*
      "ratings.again",
      "ratings.hard",
      "ratings.good",
      "ratings.easy",
      // dynamicQuizPage.masteryLevels.*
      "dynamicQuizPage.masteryLevels.mastered",
      "dynamicQuizPage.masteryLevels.verified",
      "dynamicQuizPage.masteryLevels.developing",
      "dynamicQuizPage.masteryLevels.fragile",
      "dynamicQuizPage.masteryLevels.unseen",
      // dynamicQuizPage.probeAngles.* & overlayExtra.probeAngles.*
      "dynamicQuizPage.probeAngles.scenario_mcq",
      "dynamicQuizPage.probeAngles.contrast_trap",
      "dynamicQuizPage.probeAngles.variant_cloze",
      "overlayExtra.probeAngles.scenario_mcq",
      "overlayExtra.probeAngles.contrast_trap",
      "overlayExtra.probeAngles.variant_cloze",
      // learn.* (cognitive tiers & pagination)
      "learn.C1",
      "learn.C2",
      "learn.C3",
      "learn.C4",
      "learn.C5",
      "learn.tiers.C1",
      "learn.tiers.C2",
      "learn.tiers.C3",
      "learn.tiers.C4",
      "learn.tiers.C5",
      "pagination.summary",
      "pagination.perPageLabel",
      "pagination.perPageOption",
      "pagination.prev",
      "pagination.next",
    ];

    for (const key of dynamicKeys) {
      const zhVal = resolveKey(zhDict, key);
      const enVal = resolveKey(enDict, key);
      expect(typeof zhVal, `zh-CN missing ${key}`).toBe("string");
      expect((zhVal as string).trim().length, `zh-CN empty ${key}`).toBeGreaterThan(0);
      expect(typeof enVal, `en-US missing ${key}`).toBe("string");
      expect((enVal as string).trim().length, `en-US empty ${key}`).toBeGreaterThan(0);
    }
  });
});
