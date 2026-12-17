import type { GameProfileRecord } from "./types";

export function profileLabel(
  id: string,
  profile: Pick<GameProfileRecord, "name"> | null | undefined,
  language: string,
): string {
  const defaults: Record<string, string> = {
    turn_based: "回合制 / 策略卡牌 (Turn-Based)",
    action_bar: "实时动作 / 竞技 MOBA (Action Bar)",
    switch_emulator: "Switch 模拟器 / Ryujinx (手柄盲操)",
    desktop_card: "通用桌面 / 伴学模式 (Desktop)",
  };
  if (profile?.name && profile.name !== defaults[id]) return profile.name;
  const zh = !language.toLowerCase().startsWith("en");
  const fallback: Record<string, [string, string]> = {
    turn_based: ["回合制 / 策略卡牌", "Turn-Based / Card Games"],
    action_bar: ["实时动作 / 竞技 MOBA", "Real-Time Action / MOBA"],
    switch_emulator: ["Switch 模拟器 / Ryujinx", "Switch Emulator / Ryujinx"],
    desktop_card: ["通用桌面 / 伴学模式", "Desktop Companion"],
  };
  return fallback[id]?.[zh ? 0 : 1] ?? (zh ? "当前档案" : "Current profile");
}
