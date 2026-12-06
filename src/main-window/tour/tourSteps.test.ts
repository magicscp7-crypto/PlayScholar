/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import i18n from "../../shared/i18n";
import { TOURS } from "./tourSteps";
import type { TourId } from "./tourTypes";

const rawMainWindowSources = import.meta.glob<string>(
  ["../**/*.ts", "../**/*.tsx", "!**/*.test.ts", "!**/*.test.tsx"],
  { query: "?raw", import: "default", eager: true },
);

function resolveKey(dict: Record<string, unknown>, key: string): unknown {
  let current: unknown = dict;
  for (const part of key.split(".")) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

describe("tourSteps definitions", () => {
  const zhDict = i18n.getResourceBundle("zh-CN", "translation") as Record<string, unknown>;
  const enDict = i18n.getResourceBundle("en-US", "translation") as Record<string, unknown>;

  it("defines all 5 tour IDs with non-empty steps and unique step IDs", () => {
    const expectedIds: TourId[] = ["main", "learn", "decks", "audit", "settings"];
    expect(Object.keys(TOURS).sort()).toEqual([...expectedIds].sort());

    const seenStepIds = new Set<string>();
    for (const id of expectedIds) {
      const def = TOURS[id];
      expect(def.id).toBe(id);
      expect(def.steps.length).toBeGreaterThan(0);
      for (const step of def.steps) {
        expect(seenStepIds.has(step.id), `Duplicate step id: ${step.id}`).toBe(false);
        seenStepIds.add(step.id);
      }
    }
  });

  it("resolves every tour i18n key in both zh-CN and en-US", () => {
    for (const def of Object.values(TOURS)) {
      const keys = [def.titleKey];
      for (const step of def.steps) {
        keys.push(step.titleKey, step.bodyKey);
        if (step.chapterKey) keys.push(step.chapterKey);
      }
      for (const key of keys) {
        const zhVal = resolveKey(zhDict, key);
        const enVal = resolveKey(enDict, key);
        expect(typeof zhVal, `zh-CN missing ${key}`).toBe("string");
        expect((zhVal as string).trim().length, `zh-CN empty ${key}`).toBeGreaterThan(0);
        expect(typeof enVal, `en-US missing ${key}`).toBe("string");
        expect((enVal as string).trim().length, `en-US empty ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("matches every step target to a data-tour attribute in main-window sources", () => {
    const combinedSource = Object.values(rawMainWindowSources).join("\n");
    const declaredTargets = new Set<string>();
    for (const m of combinedSource.matchAll(/data-tour=["']([^"']+)["']/g)) {
      declaredTargets.add(m[1]);
    }
    // Also recognize dynamic nav button targets: data-tour={`nav-${item.id}`}
    for (const navId of [
      "dashboard",
      "learn",
      "decks",
      "audit",
      "dynamicQuiz",
      "mockExam",
      "postMatch",
      "profiles",
      "settings",
    ]) {
      if (combinedSource.includes("`nav-${item.id}`")) {
        declaredTargets.add(`nav-${navId}`);
      }
    }

    const missingTargets: string[] = [];
    for (const def of Object.values(TOURS)) {
      for (const step of def.steps) {
        if (step.target && !declaredTargets.has(step.target)) {
          missingTargets.push(`${def.id}:${step.id} -> ${step.target}`);
        }
      }
    }
    expect(missingTargets, `Missing data-tour targets:\n${missingTargets.join("\n")}`).toEqual([]);
  });
});
