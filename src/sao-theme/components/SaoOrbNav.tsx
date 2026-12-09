import type { ComponentType, SVGProps } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { NavTab } from "../../main-window/tour/tourTypes";
import {
  SaoCommandIcon,
  SaoCoreSettingsIcon,
  SaoCrystalDeckIcon,
  SaoLinkGearIcon,
  SaoLinkStartIcon,
  SaoLockShieldIcon,
  SaoPulseQuizIcon,
  SaoRadarAuditIcon,
  SaoReplayFlagIcon,
  SaoShieldExamIcon,
  SaoSlidersHudIcon,
  SaoSwordLearnIcon,
  SaoUnlockShieldIcon,
} from "../icons/SaoIcons";
import { playSaoClick } from "../sound";
import { SaoOrbButton } from "./SaoPrimitives";

type IconComp = ComponentType<SVGProps<SVGSVGElement>>;

interface SaoNavItem {
  id: NavTab;
  label: string;
  icon: IconComp;
  count?: number;
}

interface SaoOrbNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  counts: {
    pendingLessons: number;
    totalCards: number;
    flaggedCount: number;
  };
  overlayVisible: boolean;
  overlayClickThrough: boolean;
  onToggleOverlay: () => void;
  onToggleLock: () => void;
  onOpenOverlayConfig: () => void;
}

export function SaoOrbNav({
  activeTab,
  onSelectTab,
  counts,
  overlayVisible,
  overlayClickThrough,
  onToggleOverlay,
  onToggleLock,
  onOpenOverlayConfig,
}: SaoOrbNavProps) {
  const { t, i18n } = useTranslation();
  const isEn = i18n.language.toLowerCase().startsWith("en");
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const navItems: SaoNavItem[] = [
    { id: "dashboard", label: t("nav.dashboard"), icon: SaoCommandIcon },
    { id: "learn", label: t("nav.learn"), icon: SaoSwordLearnIcon, count: counts.pendingLessons },
    { id: "decks", label: t("nav.decks"), icon: SaoCrystalDeckIcon, count: counts.totalCards },
    { id: "audit", label: t("nav.audit"), icon: SaoRadarAuditIcon },
    { id: "dynamicQuiz", label: t("nav.dynamicQuiz"), icon: SaoPulseQuizIcon },
    { id: "mockExam", label: t("nav.mockExam"), icon: SaoShieldExamIcon },
    { id: "postMatch", label: t("nav.postMatch"), icon: SaoReplayFlagIcon, count: counts.flaggedCount },
    { id: "profiles", label: t("nav.profiles"), icon: SaoLinkGearIcon },
    { id: "settings", label: t("nav.settings"), icon: SaoCoreSettingsIcon },
  ];

  return (
    <aside className="sao-floating-dock relative z-30 flex w-[68px] shrink-0 flex-col items-center justify-between py-3.5">
      {/* Floating Vertical Glass Orb Navigation */}
      <nav className="flex flex-col items-center gap-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const hovered = hoveredId === item.id;
          return (
            <div
              key={item.id}
              className="relative flex items-center"
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId((prev) => (prev === item.id ? null : prev))}
            >
              <SaoOrbButton
                size={40}
                active={active}
                data-tour={`nav-${item.id}`}
                onClick={() => onSelectTab(item.id)}
                aria-label={item.label}
              >
                <Icon className="h-[18px] w-[18px]" />
              </SaoOrbButton>

              {item.count !== undefined && item.count > 0 && (
                <span
                  className="pointer-events-none absolute -top-1 -right-1 min-w-[17px] rounded-full px-1 text-center font-mono text-[9px] font-semibold leading-4 shadow"
                  style={{
                    backgroundColor: "var(--sao-cyan)",
                    color: "var(--sao-ink-on-accent)",
                  }}
                >
                  {item.count > 99 ? "99+" : item.count}
                </span>
              )}

              {hovered && (
                <div className="pointer-events-none absolute left-[52px] z-50 flex items-center whitespace-nowrap">
                  <span
                    className="h-0 w-0 border-y-[5px] border-r-[6px] border-y-transparent"
                    style={{ borderRightColor: active ? "var(--sao-gold)" : "var(--sao-cyan)" }}
                  />
                  <div
                    className="border px-3 py-1.5 text-xs font-medium shadow-xl backdrop-blur-xl"
                    style={{
                      backgroundColor: "var(--sao-glass-dock)",
                      borderColor: active ? "var(--sao-gold)" : "var(--sao-cyan)",
                      color: active ? "var(--sao-gold-bright)" : "var(--sao-text)",
                      clipPath: "polygon(0 0, 100% 0, calc(100% - 7px) 100%, 0 100%)",
                    }}
                  >
                    {item.label}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom Floating Overlay Controls */}
      <div className="flex flex-col items-center gap-2 border-t pt-3" style={{ borderColor: "var(--sao-border)" }}>
        <button
          type="button"
          data-tour="sidebar-overlay-toggle"
          onClick={() => {
            playSaoClick();
            onToggleOverlay();
          }}
          title={overlayVisible ? (isEn ? "Hide Overlay" : "隐藏游戏悬浮窗") : isEn ? "Show Overlay" : "开启游戏悬浮窗"}
          className="sao-orb-btn h-10 w-10"
          data-active={overlayVisible ? "true" : "false"}
        >
          <SaoLinkStartIcon className="h-[18px] w-[18px]" />
        </button>

        {overlayVisible && (
          <SaoOrbButton
            size={34}
            active={!overlayClickThrough}
            onClick={onToggleLock}
            title={overlayClickThrough ? (isEn ? "Unlock Overlay" : "解锁悬浮窗交互") : isEn ? "Lock Click-Through" : "锁定鼠标穿透"}
          >
            {overlayClickThrough ? (
              <SaoLockShieldIcon className="h-4 w-4" />
            ) : (
              <SaoUnlockShieldIcon className="h-4 w-4" />
            )}
          </SaoOrbButton>
        )}

        <SaoOrbButton
          size={34}
          onClick={onOpenOverlayConfig}
          title={isEn ? "Overlay Settings" : "悬浮窗配置"}
        >
          <SaoSlidersHudIcon className="h-4 w-4" />
        </SaoOrbButton>
      </div>
    </aside>
  );
}
