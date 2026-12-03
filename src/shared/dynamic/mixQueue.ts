import type { CardRecord } from "../types";

/**
 * Interleaves static due cards and dynamic buffered questions at a steady ratio
 * (`staticPerDynamic` static cards per 1 dynamic question), while avoiding back-to-back
 * cards from the same knowledge point when alternatives exist.
 */
export function interleaveMixedQueue(params: {
  staticCards: CardRecord[];
  dynamicCards: CardRecord[];
  staticPerDynamic: number;
  staticCompletedSinceDynamic: number;
}): CardRecord[] {
  const ratio = Math.max(1, Math.round(params.staticPerDynamic || 2));
  const statics = [...params.staticCards];
  const dynamics = [...params.dynamicCards];
  const merged: CardRecord[] = [];

  if (statics.length === 0) return dynamics;
  if (dynamics.length === 0) return statics;

  let sinceDynamic = Math.max(0, params.staticCompletedSinceDynamic);

  while (statics.length > 0 || dynamics.length > 0) {
    const needDynamic =
      dynamics.length > 0 && (sinceDynamic >= ratio || statics.length === 0);

    if (needDynamic) {
      const prevKp = merged.length > 0 ? merged[merged.length - 1].knowledgePointId : null;
      const diffIdx = prevKp
        ? dynamics.findIndex((d) => d.knowledgePointId !== prevKp)
        : 0;
      const pickIdx = diffIdx >= 0 ? diffIdx : 0;
      merged.push(dynamics.splice(pickIdx, 1)[0]);
      sinceDynamic = 0;
    } else if (statics.length > 0) {
      merged.push(statics.shift()!);
      sinceDynamic += 1;
    }
  }

  return merged;
}
