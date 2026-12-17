import {RewardsDrawer} from "../../shared/gamification/RewardsDrawer";
import {PomodoroPill} from "../../shared/components/PomodoroPill";
import { useTranslation } from "react-i18next";
import type { SaoVariant } from "../../shared/preferences/theme";
import type { StudyProgressSummary } from "../../shared/types";
import type { AppRuntimeInfo } from "../../shared/updater/appUpdater";
import {
  SaoGlobeLinkIcon,
  SaoMoonCrystalIcon,
  SaoSoundMuteIcon,
  SaoSoundWaveIcon,
  SaoSunCrystalIcon,
} from "../icons/SaoIcons";
import { SaoHealthBar, SaoOrbButton } from "./SaoPrimitives";

interface SaoStatusBarProps {
  overview: boolean;
  activeTabLabel: string;
  progress: StudyProgressSummary;
  runtimeInfo: AppRuntimeInfo;
  saoVariant: SaoVariant;
  saoSoundEnabled: boolean;
  onToggleVariant: () => void;
  onToggleSound: () => void;
  onToggleLanguage: () => void;
}

export function SaoStatusBar({
  overview,
  activeTabLabel,
  progress,
  runtimeInfo,
  saoVariant,
  saoSoundEnabled,
  onToggleVariant,
  onToggleSound,
  onToggleLanguage,
}: SaoStatusBarProps) {
  const { i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const isDark = saoVariant === "ordinal";

  const masteryPct =
    progress.totalCards > 0
      ? Math.round((progress.masteredCards / Math.max(1, progress.totalCards)) * 100)
      : 0;

  return (
    <header className="sao-floating-dock flex h-14 shrink-0 items-center justify-between gap-4 px-5">
      {/* Left: Primary Brand + Minimal Version + Current Page Title */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="leading-tight">
          <div className="text-sm font-semibold tracking-tight" style={{ color: "var(--sao-text)" }}>
            PlayScholar
          </div>
          <div
            className="font-mono text-[10px] tabular-nums"
            style={{ color: "var(--sao-text-muted)" }}
            title={
              runtimeInfo.isDev
                ? "DEV"
                : runtimeInfo.isWorkspaceOrPortable
                  ? isEn
                    ? "Workspace / Local"
                    : "工程/便携目录"
                  : undefined
            }
          >
            v{runtimeInfo.version}
          </div>
        </div>
        <span className="text-xs opacity-35" style={{ color: "var(--sao-text-sub)" }}>
          /
        </span>
        <h1 className="truncate text-sm font-semibold" style={{ color: "var(--sao-cyan)" }}>
          {activeTabLabel}
        </h1>
      </div>

      {/* Center: Compact Luminous Mastery Telemetry */}
      <div className="hidden items-center gap-4 md:flex">
        <div className="flex w-44 flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]">
            <span style={{ color: "var(--sao-text-sub)" }}>
              {isEn ? "Mastery" : "掌握度"} · {progress.masteredCards}/{progress.totalCards}
            </span>
            <span className="font-mono font-semibold tabular-nums" style={{ color: "var(--sao-cyan)" }}>
              {masteryPct}%
            </span>
          </div>
          <SaoHealthBar percent={masteryPct} tone={masteryPct >= 65 ? "green" : "cyan"} />
        </div>
        <div
          className="rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums"
          style={{
            borderColor: "var(--sao-border)",
            backgroundColor: "var(--sao-glass-elevated)",
            color: "var(--sao-text-sub)",
          }}
        >
          {isEn ? `${progress.streakDays}d streak` : `连续 ${progress.streakDays} 天`}
        </div>
      </div>

      {/* Right: Clean Quiet Utility Orbs Only */}
      <div className="flex items-center gap-2">
        {!overview && <><PomodoroPill /><RewardsDrawer /></>}
        <SaoOrbButton
          size={34}
          onClick={onToggleVariant}
          title={
            isDark
              ? isEn
                ? "Switch to Light"
                : "切换浅色"
              : isEn
                ? "Switch to Dark"
                : "切换深色"
          }
          aria-label={isDark ? "Switch to Light" : "Switch to Dark"}
        >
          {isDark ? (
            <SaoSunCrystalIcon className="h-4 w-4" />
          ) : (
            <SaoMoonCrystalIcon className="h-4 w-4" />
          )}
        </SaoOrbButton>

        <SaoOrbButton
          size={34}
          active={saoSoundEnabled}
          onClick={onToggleSound}
          title={
            saoSoundEnabled
              ? isEn
                ? "Mute UI Sound"
                : "关闭界面音效"
              : isEn
                ? "Enable UI Sound"
                : "开启界面音效"
          }
          aria-label="Toggle Sound"
        >
          {saoSoundEnabled ? (
            <SaoSoundWaveIcon className="h-4 w-4" />
          ) : (
            <SaoSoundMuteIcon className="h-4 w-4" />
          )}
        </SaoOrbButton>

        <SaoOrbButton
          size={34}
          onClick={onToggleLanguage}
          title={isEn ? "Switch Language" : "切换语言"}
          aria-label="Switch Language"
        >
          <SaoGlobeLinkIcon className="h-4 w-4" />
        </SaoOrbButton>
      </div>
    </header>
  );
}
