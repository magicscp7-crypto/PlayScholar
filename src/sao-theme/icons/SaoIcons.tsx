import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps) {
  return {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "square" as const,
    strokeLinejoin: "miter" as const,
    ...props,
  };
}

/** Dashboard: Hexagonal Command Core */
export function SaoCommandIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 21 7 21 17 12 22 3 17 3 7" />
      <polygon points="12 7 16 9.5 16 14.5 12 17 8 14.5 8 9.5" />
      <line x1="12" y1="2" x2="12" y2="7" />
      <line x1="12" y1="17" x2="12" y2="22" />
    </svg>
  );
}

/** Learn: Crossed Sword / Floor Ascension */
export function SaoSwordLearnIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 15 8 12 19 9 8" />
      <line x1="6" y1="15" x2="18" y2="15" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <polygon points="12 22 10.5 20.5 13.5 20.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Decks: Stacked Data Crystals */
export function SaoCrystalDeckIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 3 21 8 12 13 3 8" />
      <polyline points="3 12.5 12 17.5 21 12.5" />
      <polyline points="3 17 12 22 21 17" />
    </svg>
  );
}

/** Audit: Radar Scanner Matrix */
export function SaoRadarAuditIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="4 4 20 4 20 20 4 20" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <polygon points="12 8 16 12 12 16 8 12" />
    </svg>
  );
}

/** Dynamic Quiz: Neural Pulse Prism */
export function SaoPulseQuizIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 22 12 12 22 2 12" />
      <polyline points="6.5 12 10 12 11.5 8.5 13 15.5 14.5 12 17.5 12" />
    </svg>
  );
}

/** Mock Exam: Boss Arena Shield */
export function SaoShieldExamIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 20 5.5 18.5 15.5 12 22 5.5 15.5 4 5.5" />
      <polyline points="8.5 12 11 14.5 16 9.5" />
    </svg>
  );
}

/** Post-Match: Target Flag */
export function SaoReplayFlagIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="5" y1="3" x2="5" y2="21" />
      <polygon points="5 4 19 4 16 9 19 14 5 14" />
    </svg>
  );
}

/** Game Profiles: NerveGear Link */
export function SaoLinkGearIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="3 9 7 5 17 5 21 9 21 15 17 19 7 19 3 15" />
      <line x1="8" y1="12" x2="11" y2="12" />
      <line x1="9.5" y1="10.5" x2="9.5" y2="13.5" />
      <polygon points="15.5 10 17 11.5 15.5 13 14 11.5" fill="currentColor" stroke="none" />
      <polygon points="17.5 12 19 13.5 17.5 15 16 13.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Settings: Core Octagon Gear */
export function SaoCoreSettingsIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="9 2 15 2 22 9 22 15 15 22 9 22 2 15 2 9" />
      <polygon points="12 8 16 12 12 16 8 12" />
    </svg>
  );
}

/** SAO Signature Confirm Circle ◯ */
export function SaoCircleConfirmIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="7.5" strokeWidth="2.2" />
    </svg>
  );
}

/** SAO Signature Cancel Cross ✕ */
export function SaoCrossCancelIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="6" y1="6" x2="18" y2="18" strokeWidth="2.2" />
      <line x1="18" y1="6" x2="6" y2="18" strokeWidth="2.2" />
    </svg>
  );
}

/** Overlay / Link Start */
export function SaoLinkStartIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 3 21 12 12 21 3 12" />
      <polygon points="10 8.5 16 12 10 15.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Lock / Click-through */
export function SaoLockShieldIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="5 11 19 11 19 20 5 20" />
      <polyline points="8 11 8 7 12 4 16 7 16 11" />
    </svg>
  );
}

export function SaoUnlockShieldIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="5 11 19 11 19 20 5 20" />
      <polyline points="8 11 8 7 12 4 16 7" />
    </svg>
  );
}

/** Sound Wave */
export function SaoSoundWaveIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="3 9 8 9 13 5 13 19 8 15 3 15" />
      <polyline points="17 8 20 12 17 16" />
    </svg>
  );
}

export function SaoSoundMuteIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="3 9 8 9 13 5 13 19 8 15 3 15" />
      <line x1="16" y1="9" x2="21" y2="15" />
      <line x1="21" y1="9" x2="16" y2="15" />
    </svg>
  );
}

/** Update Orb */
export function SaoUpdateOrbIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 21 12 12 22 3 12" />
      <polyline points="8.5 12.5 12 8.5 15.5 12.5" />
      <line x1="12" y1="8.5" x2="12" y2="16" />
    </svg>
  );
}

/** Light / Dark Crystal Icons */
export function SaoSunCrystalIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="4" />
      <line x1="12" y1="2.5" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="21.5" />
      <line x1="2.5" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="21.5" y2="12" />
      <line x1="5.2" y1="5.2" x2="7" y2="7" />
      <line x1="17" y1="17" x2="18.8" y2="18.8" />
      <line x1="18.8" y1="5.2" x2="17" y2="7" />
      <line x1="7" y1="17" x2="5.2" y2="18.8" />
    </svg>
  );
}

export function SaoMoonCrystalIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z" />
    </svg>
  );
}

/** Theme Prism */
export function SaoThemePrismIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 3 21 19 3 19" />
      <line x1="12" y1="3" x2="12" y2="19" />
    </svg>
  );
}

/** Language Globe */
export function SaoGlobeLinkIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <polygon points="12 2 20 6 22 12 20 18 12 22 4 18 2 12 4 6" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <polyline points="12 2 15.5 12 12 22 8.5 12 12 2" />
    </svg>
  );
}

/** Plus / Add */
export function SaoPlusCrossIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="12" y1="4" x2="12" y2="20" />
      <line x1="4" y1="12" x2="20" y2="12" />
    </svg>
  );
}

/** Trash / Delete */
export function SaoTrashSlashIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <polygon points="6 6 18 6 17 20 7 20" />
      <line x1="9" y1="3" x2="15" y2="3" />
    </svg>
  );
}

/** Sliders / HUD Config */
export function SaoSlidersHudIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <line x1="3" y1="7" x2="21" y2="7" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="17" x2="21" y2="17" />
      <polygon points="9 5 11 7 9 9 7 7" fill="currentColor" stroke="none" />
      <polygon points="15 10 17 12 15 14 13 12" fill="currentColor" stroke="none" />
      <polygon points="10 15 12 17 10 19 8 17" fill="currentColor" stroke="none" />
    </svg>
  );
}
