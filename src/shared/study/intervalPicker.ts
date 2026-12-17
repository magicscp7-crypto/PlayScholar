import { invoke } from "@tauri-apps/api/core";
import type { CardRecord } from "../types";
export function prioritize<
  T extends Pick<CardRecord, "id" | "cardType" | "dueAt" | "flaggedForReview">,
>(cards: T[], samples: [string, string, number][], seconds: number) {
  if (!seconds) return cards;
  const times = new Map<string, number[]>();
  for (const [id, type, ms] of samples)
    for (const key of [id, type]) {
      const list = times.get(key) ?? [];
      list.push(ms);
      times.set(key, list);
    }
  const medians = new Map(
    [...times].map(([k, v]) => [
      k,
      v.sort((a, b) => a - b)[Math.floor(v.length / 2)],
    ]),
  );
  const rank = (c: T) =>
    ((medians.get(c.id) ??
      medians.get(c.cardType) ??
      (c.cardType === "cloze" ? 8000 : 18000)) >
    seconds * 1000
      ? 2
      : 0) + (seconds >= 60 && !c.flaggedForReview ? 1 : 0);
  return [...cards].sort(
    (a, b) =>
      a.dueAt.slice(0, 10).localeCompare(b.dueAt.slice(0, 10)) ||
      rank(a) - rank(b),
  );
}
export async function fitInterval(cards: CardRecord[], seconds?: number) {
  if (!seconds) return cards;
  const samples = await invoke<[string, string, number][]>(
    "interval_samples",
  ).catch(() => []);
  return prioritize(cards, samples, seconds);
}
