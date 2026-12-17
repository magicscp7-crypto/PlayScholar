import { describe, it, expect } from "vitest";
import { profileLabel } from "./profileDisplay";
import {
  optionColumns,
  resolveOverlayLayout,
  OVERLAY_THEME_PRESETS,
} from "./ipc/overlay";
import { rewardError } from "./gamification/messages";
import { phaseNotice } from "./gamification/DesktopPet";

describe("study overview and HUD", () => {
  it("uses localized defaults without hiding renamed profiles", () => {
    expect(
      profileLabel(
        "turn_based",
        { name: "回合制 / 策略卡牌 (Turn-Based)" },
        "zh-CN",
      ),
    ).toBe("回合制 / 策略卡牌");
    expect(profileLabel("turn_based", { name: "象棋" }, "en-US")).toBe("象棋");
    expect(profileLabel("profile_4", undefined, "zh-CN")).toBe("当前档案");
  });
  it("uses a single language and identifies the missing currency", () => {
    expect(rewardError("insufficient_dust", false)).toBe("星尘不足");
    expect(rewardError("insufficient_fragments", false)).toBe("碎片不足");
    expect(rewardError("insufficient_fragments", true)).toBe(
      "Insufficient fragments",
    );
    expect(rewardError("shield_full", false)).not.toMatch(/[a-z]/i);
    expect(rewardError("SQL failure", false)).not.toContain("SQL");
  });
  it("preserves every layout and honors explicit compact overrides", () => {
    for (const preset of OVERLAY_THEME_PRESETS) {
      expect(resolveOverlayLayout(preset.id, null)).toBe(preset);
      expect(resolveOverlayLayout("wide_banner", preset.id)).toBe(preset);
    }
    expect(optionColumns("compact_card")).toBe("grid-cols-1");
    expect(optionColumns("wide_banner")).toBe("grid-cols-2");
    expect(optionColumns("subtitle_ticker")).toBe("grid-cols-4");
  });
  it("only sends notifications on timer transitions", () => {
    const idle = { id: "", phase: "", running: false };
    const focus = { id: "1", phase: "focus", running: true };
    const rest = { id: "2", phase: "short", running: true };
    expect(phaseNotice(idle, focus)).toBe("focus");
    expect(phaseNotice(focus, focus)).toBeUndefined();
    expect(phaseNotice(focus, rest)).toBe("break");
    expect(phaseNotice(rest, { ...focus, running: false })).toBe("finished");
    expect(phaseNotice(rest, idle)).toBeUndefined();
  });
});
