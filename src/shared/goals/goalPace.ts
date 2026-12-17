import type { Evaluation } from "../ipc/goals";

export function percent(n: number, total: number) {
  return total > 0 ? Math.floor((n * 100) / total) + "%" : "—";
}

export function dayDifference(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86400000;
}

export function gapLabel(e: Evaluation, en: boolean) {
  if (e.completed) return en ? "✓ Complete" : "✓ 已达成";
  if (!e.target) return en ? "No eligible cards" : "暂无可学卡";
  if (e.goal.goalType.endsWith("_minutes"))
    return en ? e.gapToday + " min left" : "今日还差 " + e.gapToday + " 分钟";
  if (e.goal.goalType === "daily_attempts")
    return en
      ? e.gapToday + " attempts left"
      : "今日还差 " + e.gapToday + " 次作答";
  if (e.goal.goalType === "daily_reviews")
    return en ? e.gapToday + " reviews left" : "今日还差 " + e.gapToday + " 次";
  if (e.gapToday === 0) return en ? "✓ On pace today" : "✓ 今日达标";
  const gap = e.gapToday ?? e.target - e.current;
  const when = e.gapToday == null ? "" : en ? " today" : "今日";
  if (e.goal.goalType === "deck_mastery")
    return en
      ? "Master " + gap + " more" + when
      : when + "还需掌握 " + gap + " 张";
  return en
    ? "Clear " + gap + " more" + when
    : when + "还需攻克 " + gap + " 张";
}

export function estimateRecall(
  samples: [number, string][],
  deadline: string,
  curve: (elapsed: number, stability: number) => number,
) {
  const date = new Date(deadline + "T23:59:59").getTime();
  let sum = 0,
    count = 0;
  for (const [stability, last] of samples) {
    const elapsed = Math.floor((date - Date.parse(last)) / 86400000);
    if (!Number.isFinite(elapsed) || elapsed < 0 || stability <= 0) continue;
    sum += curve(elapsed, stability);
    count++;
  }
  return count ? { percent: Math.round((sum / count) * 100), count } : null;
}
