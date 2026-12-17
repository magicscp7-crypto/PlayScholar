export function rewardError(error: unknown, en: boolean): string {
  const code = String(error).replace(/^Error:\s*/, "");
  const messages: Record<string, [string, string]> = {
    insufficient_dust: ["星尘不足", "Insufficient stardust"],
    insufficient_fragments: ["碎片不足", "Insufficient fragments"],
    shield_full: ["连胜护盾已达上限", "Streak shield is full"],
    pack_locked: ["该主题包尚未解锁", "This subject pack is locked"],
    invalid_order: ["无效的抽取数量", "Invalid draw amount"],
    invalid_choice: ["无效的收藏操作", "Invalid collection action"],
  };
  const pair = messages[code];
  return pair
    ? pair[en ? 1 : 0]
    : en
      ? "Collection action failed"
      : "收藏操作失败";
}
