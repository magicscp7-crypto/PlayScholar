import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { DEFAULT_GAMEPAD_BINDINGS, isTauriRuntime } from "../ipc/overlay";
import type { GamepadBindings, GamepadChord } from "../types";

export type GamepadTypeId = "xbox" | "switch" | "playstation";

export interface GamepadButtonLabels {
  confirm: string;
  opt1: string;
  opt2: string;
  opt3: string;
  opt4: string;
  peek: string;
  flag: string;
  shoulderChord: string;
  menuChord: string;
  panic: string;
  stickUpZh: string;
  stickUpEn: string;
  stickDownZh: string;
  stickDownEn: string;
  dpadUp: string;
  dpadDown: string;
  dpadLeft: string;
  dpadRight: string;
  /** Compact 4-option label for overlay HUD footer, e.g. "B/X/Y/RB" */
  optGroupShort: string;
}

export interface GamepadTypePreset {
  id: GamepadTypeId;
  nameZh: string;
  nameEn: string;
  badge: string;
  hintZh: string;
  hintEn: string;
  labels: GamepadButtonLabels;
}

export const GAMEPAD_TYPE_PRESETS: GamepadTypePreset[] = [
  {
    id: "xbox",
    nameZh: "Xbox 手柄",
    nameEn: "Xbox Controller",
    badge: "A/B/X/Y · LB/RB",
    hintZh: "LB / RB 为顶部肩键，LT / RT 为下方扳机键，Back / Start 为中间功能键。",
    hintEn: "LB / RB are top bumpers, LT / RT are triggers, Back / Start are center buttons.",
    labels: {
      confirm: "A",
      opt1: "B",
      opt2: "X",
      opt3: "Y",
      opt4: "RB",
      peek: "LB",
      flag: "Back (View)",
      shoulderChord: "LB + RB",
      menuChord: "Back + Start",
      panic: "LS + RS",
      stickUpZh: "左/右摇杆 ↑",
      stickUpEn: "Stick ↑",
      stickDownZh: "左/右摇杆 ↓",
      stickDownEn: "Stick ↓",
      dpadUp: "D-Pad ↑",
      dpadDown: "D-Pad ↓",
      dpadLeft: "D-Pad ←",
      dpadRight: "D-Pad →",
      optGroupShort: "B/X/Y/RB",
    },
  },
  {
    id: "switch",
    nameZh: "Nintendo Switch",
    nameEn: "Nintendo Switch",
    badge: "B/A/Y/X · L/R",
    hintZh: "L / R 为顶部肩键，ZL / ZR 为下方扳机键；物理下键为 B（对应 XInput A），- / + 为中间键。",
    hintEn: "L / R are top shoulders, ZL / ZR are triggers; bottom face button is B (XInput A), - / + are center buttons.",
    labels: {
      confirm: "B (下)",
      opt1: "A (右)",
      opt2: "Y (左)",
      opt3: "X (上)",
      opt4: "R",
      peek: "L",
      flag: "- (Minus)",
      shoulderChord: "L + R",
      menuChord: "- + +",
      panic: "L3 + R3",
      stickUpZh: "左/右摇杆 ↑",
      stickUpEn: "Stick ↑",
      stickDownZh: "左/右摇杆 ↓",
      stickDownEn: "Stick ↓",
      dpadUp: "十字键 ↑",
      dpadDown: "十字键 ↓",
      dpadLeft: "十字键 ←",
      dpadRight: "十字键 →",
      optGroupShort: "A/Y/X/R",
    },
  },
  {
    id: "playstation",
    nameZh: "PlayStation",
    nameEn: "PlayStation",
    badge: "✕/○/□/△ · L1/R1",
    hintZh: "L1 / R1 为顶部肩键，L2 / R2 为下方扳机键；需通过 DS4Windows / Steam 等映射为 XInput。",
    hintEn: "L1 / R1 are top bumpers, L2 / R2 are triggers; requires XInput bridge (DS4Windows / Steam).",
    labels: {
      confirm: "✕",
      opt1: "○",
      opt2: "□",
      opt3: "△",
      opt4: "R1",
      peek: "L1",
      flag: "Share / Create",
      shoulderChord: "L1 + R1",
      menuChord: "Share + Options",
      panic: "L3 + R3",
      stickUpZh: "左/右摇杆 ↑",
      stickUpEn: "Stick ↑",
      stickDownZh: "左/右摇杆 ↓",
      stickDownEn: "Stick ↓",
      dpadUp: "方向键 ↑",
      dpadDown: "方向键 ↓",
      dpadLeft: "方向键 ←",
      dpadRight: "方向键 →",
      optGroupShort: "○/□/△/R1",
    },
  },
];

export function getGamepadTypePreset(id: GamepadTypeId): GamepadTypePreset {
  return GAMEPAD_TYPE_PRESETS.find((p) => p.id === id) ?? GAMEPAD_TYPE_PRESETS[0];
}

export function formatGamepadChordLabel(typeId: GamepadTypeId, chord: GamepadChord): string {
  const { labels } = getGamepadTypePreset(typeId);
  return chord === "back_start" ? labels.menuChord : labels.shoulderChord;
}

const SINGLE_TOKEN_DISPLAY: Record<GamepadTypeId, Record<string, string>> = {
  xbox: {
    A: "A",
    B: "B",
    X: "X",
    Y: "Y",
    LB: "LB",
    RB: "RB",
    LT: "LT",
    RT: "RT",
    Back: "Back",
    Start: "Start",
    LS: "LS",
    RS: "RS",
    DPadUp: "D-Pad ↑",
    DPadDown: "D-Pad ↓",
    DPadLeft: "D-Pad ←",
    DPadRight: "D-Pad →",
  },
  switch: {
    A: "B (下)",
    B: "A (右)",
    X: "Y (左)",
    Y: "X (上)",
    LB: "L",
    RB: "R",
    LT: "ZL",
    RT: "ZR",
    Back: "-",
    Start: "+",
    LS: "L3",
    RS: "R3",
    DPadUp: "十字键 ↑",
    DPadDown: "十字键 ↓",
    DPadLeft: "十字键 ←",
    DPadRight: "十字键 →",
  },
  playstation: {
    A: "✕",
    B: "○",
    X: "□",
    Y: "△",
    LB: "L1",
    RB: "R1",
    LT: "L2",
    RT: "R2",
    Back: "Share",
    Start: "Options",
    LS: "L3",
    RS: "R3",
    DPadUp: "方向键 ↑",
    DPadDown: "方向键 ↓",
    DPadLeft: "方向键 ←",
    DPadRight: "方向键 →",
  },
};

export function formatGamepadToken(typeId: GamepadTypeId, token: string): string {
  if (!token || !token.trim()) return "";
  const map = SINGLE_TOKEN_DISPLAY[typeId] ?? SINGLE_TOKEN_DISPLAY.xbox;
  return token
    .split("+")
    .map((part) => {
      const key = part.trim();
      if (!key) return "";
      const match = Object.keys(map).find((k) => k.toLowerCase() === key.toLowerCase());
      return match ? map[match] : key;
    })
    .filter(Boolean)
    .join(" + ");
}

export interface GamepadBindingTemplate {
  id: string;
  labelZh: string;
  labelEn: string;
  bindings: GamepadBindings;
}

export const GAMEPAD_BINDING_TEMPLATES: GamepadBindingTemplate[] = [
  {
    id: "cursor_clean",
    labelZh: "游标极简（默认 · 直选留空）",
    labelEn: "Cursor Only (Default · No Direct 1-4)",
    bindings: { ...DEFAULT_GAMEPAD_BINDINGS, choices: ["", "", "", ""] },
  },
  {
    id: "direct_four",
    labelZh: "四键直选（全槽位）",
    labelEn: "Direct 1-4 Buttons",
    bindings: {
      ...DEFAULT_GAMEPAD_BINDINGS,
      choices: ["B", "X", "Y", "RB"],
      replayVoice: "LT",
    },
  },
  {
    id: "menu_chord",
    labelZh: "不占肩键（功能键组合）",
    labelEn: "Center Chord (Free Shoulders)",
    bindings: {
      ...DEFAULT_GAMEPAD_BINDINGS,
      choices: ["", "", "", ""],
      toggleStudy: "Back+Start",
      flagReview: "",
    },
  },
];

const GAMEPAD_TYPE_STORAGE_KEY = "playscholar.gamepadType";
const GAMEPAD_TYPE_CHANGED_EVENT = "playscholar://gamepad-type-changed";

export function loadGamepadTypeId(): GamepadTypeId {
  try {
    const raw = localStorage.getItem(GAMEPAD_TYPE_STORAGE_KEY) as GamepadTypeId | null;
    if (raw && GAMEPAD_TYPE_PRESETS.some((p) => p.id === raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return "xbox";
}

export async function saveGamepadTypeId(typeId: GamepadTypeId): Promise<void> {
  try {
    localStorage.setItem(GAMEPAD_TYPE_STORAGE_KEY, typeId);
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(GAMEPAD_TYPE_CHANGED_EVENT, typeId);
  }
}

export async function subscribeGamepadTypeChanged(
  handler: (typeId: GamepadTypeId) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === GAMEPAD_TYPE_STORAGE_KEY && e.newValue) {
      handler(e.newValue as GamepadTypeId);
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<GamepadTypeId>(GAMEPAD_TYPE_CHANGED_EVENT, (event) => {
      if (event.payload) handler(event.payload);
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}
