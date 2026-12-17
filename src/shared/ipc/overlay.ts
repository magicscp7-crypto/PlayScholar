import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  CardFilter,
  GamepadBindings,
  GamepadChord,
  MouseSideMode,
  OverlayRuntimeState,
} from "../types";

export const OVERLAY_STATE_EVENT = "playscholar://overlay-state";

export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  flip: "A",
  prevOption: "DPadUp",
  nextOption: "DPadDown",
  choices: ["", "", "", ""],
  replayVoice: "X",
  peekSource: "LB",
  flagReview: "Back",
  toggleStudy: "LB+RB",
  panic: "LS+RS",
  stickNavEnabled: true,
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const FALLBACK_STATE: OverlayRuntimeState = {
  visible: false,
  clickThrough: true,
  tempUnlocked: false,
  hoverAwake: false,
  panicHidden: false,
  activeProfileId: "turn_based",
  opacity: 0.68,
  autoSwitchEnabled: true,
  mouseSideMode: "cycle_confirm_swapped",
  wheelModeEnabled: false,
  lastDetectedExe: null,
  gamepadEnabled: true,
  gamepadStudyMode: false,
  gamepadChord: "lb_rb",
  gamepadBindings: DEFAULT_GAMEPAD_BINDINGS,
  activeSafetyTier: "online_strict",
  emulatorPauseKey: "F5",
  autoPauseOnStudy: false,
  dpadRealtimeEnabled: false,
  autoPauseIntervalSec: 0,
  autoPauseCardQuota: 1,
  autoPauseCountdownSec: null,
  autoPauseRemainingCards: 0,
  emulatorPausedByUs: false,
  activeProcessNames: [],
  activeCardFilter: "all",
  hoverWakeupMs: 250,
  hotkeyConflicts: [],
  uipiBlocked: false,
};

export async function getOverlayState(): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return FALLBACK_STATE;
  return invoke<OverlayRuntimeState>("get_overlay_state");
}

export async function setOverlayVisible(visible: boolean): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, visible };
  return invoke<OverlayRuntimeState>("set_overlay_visible", { visible });
}

export async function setOverlayClickThrough(
  enabled: boolean,
): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, visible: true, clickThrough: enabled };
  return invoke<OverlayRuntimeState>("set_overlay_click_through", { enabled });
}

export async function resetOverlayPosition(): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return FALLBACK_STATE;
  return invoke<OverlayRuntimeState>("reset_overlay_position");
}

export async function setOverlayProfile(
  profileId: string,
  opacity?: number,
): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) {
    return {
      ...FALLBACK_STATE,
      visible: true,
      activeProfileId: profileId,
      opacity: opacity ?? 0.68,
    };
  }
  return invoke<OverlayRuntimeState>("set_overlay_profile", {
    profileId,
    opacity: opacity ?? null,
  });
}

export async function setAutoSwitchEnabled(enabled: boolean): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, autoSwitchEnabled: enabled };
  return invoke<OverlayRuntimeState>("set_auto_switch_enabled", { enabled });
}

export async function setMouseSideMode(mode: MouseSideMode): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, mouseSideMode: mode };
  return invoke<OverlayRuntimeState>("set_mouse_side_mode", { mode });
}

export async function setWheelModeEnabled(enabled: boolean): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, wheelModeEnabled: enabled };
  return invoke<OverlayRuntimeState>("set_wheel_mode_enabled", { enabled });
}

export async function setGamepadEnabled(enabled: boolean): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, gamepadEnabled: enabled };
  return invoke<OverlayRuntimeState>("set_gamepad_enabled", { enabled });
}

export async function setGamepadChord(chord: GamepadChord): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, gamepadChord: chord };
  return invoke<OverlayRuntimeState>("set_gamepad_chord", { chord });
}

export async function setGamepadBindings(
  bindings: GamepadBindings,
): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) {
    return { ...FALLBACK_STATE, gamepadBindings: bindings };
  }
  return invoke<OverlayRuntimeState>("set_gamepad_bindings", { bindings });
}

export async function setGamepadStudyMode(enabled: boolean): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, gamepadStudyMode: enabled };
  return invoke<OverlayRuntimeState>("set_gamepad_study_mode", { enabled });
}

export async function notifyCardReviewed(): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return FALLBACK_STATE;
  return invoke<OverlayRuntimeState>("notify_card_reviewed");
}

export async function triggerPanicMode(): Promise<OverlayRuntimeState> {
  if (!isTauriRuntime()) return { ...FALLBACK_STATE, panicHidden: true };
  return invoke<OverlayRuntimeState>("trigger_panic_mode");
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function getForegroundExe(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_foreground_exe");
}

export interface RunningWindowProcess {
  exeName: string;
  windowTitle: string;
}

export async function listRunningWindowProcesses(): Promise<RunningWindowProcess[]> {
  if (!isTauriRuntime()) return [];
  return invoke<RunningWindowProcess[]>("list_running_window_processes");
}

export async function getMcpBinaryPath(): Promise<string> {
  if (!isTauriRuntime()) return "playscholar-mcp.exe";
  return invoke<string>("get_mcp_binary_path");
}

export async function broadcastOverlayState(state: OverlayRuntimeState): Promise<void> {
  if (!isTauriRuntime()) return;
  await emit(OVERLAY_STATE_EVENT, state);
}

export async function subscribeOverlayState(
  handler: (state: OverlayRuntimeState) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<OverlayRuntimeState>(OVERLAY_STATE_EVENT, (event) => {
    handler(event.payload);
  });
}

const OVERLAY_DECK_STORAGE_KEY = "playscholar_overlay_deck_id";
const OVERLAY_DECK_IDS_STORAGE_KEY = "playscholar_overlay_deck_ids_v1";
export const OVERLAY_DECK_CHANGED_EVENT = "playscholar://overlay-deck-changed";

/**
 * Loads the list of checked deck IDs for the overlay study queue.
 * Empty array `[]` means "All decks".
 */
export function loadOverlayDeckIds(): string[] {
  try {
    const raw = localStorage.getItem(OVERLAY_DECK_IDS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
      }
    }
    const legacy = localStorage.getItem(OVERLAY_DECK_STORAGE_KEY);
    if (legacy && legacy !== "all") {
      return [legacy];
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

export async function saveOverlayDeckIds(deckIds: string[]): Promise<void> {
  const clean = Array.from(new Set(deckIds.filter((id) => id && id !== "all")));
  try {
    localStorage.setItem(OVERLAY_DECK_IDS_STORAGE_KEY, JSON.stringify(clean));
    localStorage.setItem(OVERLAY_DECK_STORAGE_KEY, clean.length === 1 ? clean[0] : "all");
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_DECK_CHANGED_EVENT, clean);
  }
}

export async function subscribeOverlayDeckIdsChanged(
  handler: (deckIds: string[]) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_DECK_IDS_STORAGE_KEY) {
      handler(loadOverlayDeckIds());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<string[] | string>(OVERLAY_DECK_CHANGED_EVENT, (event) => {
      const payload = event.payload;
      if (Array.isArray(payload)) {
        handler(payload.filter((id) => typeof id === "string" && id !== "all"));
      } else if (typeof payload === "string") {
        handler(payload && payload !== "all" ? [payload] : []);
      }
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export function loadOverlayDeckId(): string {
  const ids = loadOverlayDeckIds();
  return ids.length === 1 ? ids[0] : "all";
}

export async function saveOverlayDeckId(deckId: string): Promise<void> {
  await saveOverlayDeckIds(deckId && deckId !== "all" ? [deckId] : []);
}

export async function subscribeOverlayDeckChanged(
  handler: (deckId: string) => void,
): Promise<UnlistenFn> {
  return subscribeOverlayDeckIdsChanged((ids) => {
    handler(ids.length === 1 ? ids[0] : "all");
  });
}

export type OverlayThemeId =
  | "compact_card"
  | "wide_banner"
  | "narrow_sidebar"
  | "subtitle_ticker"
  | "focus_reading";

export interface OverlayThemePreset {
  id: OverlayThemeId;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
  widthPx: number;
  tagZh: string;
  tagEn: string;
}

export const OVERLAY_THEME_PRESETS: OverlayThemePreset[] = [
  {
    id: "compact_card",
    nameZh: "经典紧凑卡",
    nameEn: "Compact Card",
    descZh: "均衡角落卡片，纵向单列选项，通用百搭",
    descEn: "Balanced corner card, 1-col options",
    widthPx: 400,
    tagZh: "400px · 1列",
    tagEn: "400px · 1-col",
  },
  {
    id: "wide_banner",
    nameZh: "顶部宽屏横条",
    nameEn: "Wide Top Banner",
    descZh: "超宽扁平 2×2 选项网格，贴顶/贴底不挡视野",
    descEn: "Wide low-profile 2×2 grid for top/bottom edge",
    widthPx: 760,
    tagZh: "760px · 2×2",
    tagEn: "760px · 2×2",
  },
  {
    id: "narrow_sidebar",
    nameZh: "极窄侧边条",
    nameEn: "Narrow Side Strip",
    descZh: "细长贴边排版，精简顶栏，专为左右边缘设计",
    descEn: "Slim edge-hugging strip for left/right border",
    widthPx: 295,
    tagZh: "295px · 贴边",
    tagEn: "295px · Slim",
  },
  {
    id: "subtitle_ticker",
    nameZh: "极简字幕条",
    nameEn: "Subtitle Ticker",
    descZh: "隐藏大顶栏，4列横向选项条，像电影字幕一样低遮挡",
    descEn: "Minimal header + 4-col horizontal strip like subtitles",
    widthPx: 680,
    tagZh: "680px · 超扁",
    tagEn: "680px · Flat",
  },
  {
    id: "focus_reading",
    nameZh: "宽幅精读卡",
    nameEn: "Focus Reading",
    descZh: "舒展大字号与大留白，大尺寸原件图，适合回合制/挂机",
    descEn: "Larger typography & spacious layout for reading",
    widthPx: 540,
    tagZh: "540px · 大字",
    tagEn: "540px · Large",
  },
];

export function resolveOverlayLayout(
  globalLayout: OverlayThemeId,
  profileLayout?: OverlayThemeId | null,
): OverlayThemePreset {
  return OVERLAY_THEME_PRESETS.find((p) => p.id === profileLayout)
    ?? OVERLAY_THEME_PRESETS.find((p) => p.id === globalLayout)
    ?? OVERLAY_THEME_PRESETS[0];
}

export function optionColumns(layout: OverlayThemeId) {
  return layout === "subtitle_ticker" ? "grid-cols-4" : layout === "wide_banner" ? "grid-cols-2" : "grid-cols-1";
}

const OVERLAY_THEME_STORAGE_KEY = "playscholar_overlay_layout_id";
export const OVERLAY_THEME_CHANGED_EVENT = "playscholar://overlay-theme-changed";

export function loadOverlayThemeId(): OverlayThemeId {
  try {
    const raw = localStorage.getItem(OVERLAY_THEME_STORAGE_KEY) as OverlayThemeId | null;
    if (raw && OVERLAY_THEME_PRESETS.some((p) => p.id === raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return "compact_card";
}

export async function saveOverlayThemeId(themeId: OverlayThemeId): Promise<void> {
  try {
    localStorage.setItem(OVERLAY_THEME_STORAGE_KEY, themeId);
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_THEME_CHANGED_EVENT, themeId);
  }
}

export async function subscribeOverlayThemeChanged(
  handler: (themeId: OverlayThemeId) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_THEME_STORAGE_KEY && e.newValue) {
      handler(e.newValue as OverlayThemeId);
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<OverlayThemeId>(OVERLAY_THEME_CHANGED_EVENT, (event) => {
      if (event.payload) handler(event.payload);
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export type StudyOrderMode = "smart" | "sequential" | "random";
export type OverlayStudyMode = "static" | "mixed" | "dynamic" | "learn";

export interface OverlayCurriculumPrefs {
  includeLearnInMixed: boolean;
  reviewPerBundle: number;
  backlogThreshold: number;
}

export const DEFAULT_OVERLAY_CURRICULUM_PREFS: OverlayCurriculumPrefs = {
  includeLearnInMixed: true,
  reviewPerBundle: 3,
  backlogThreshold: 15,
};

const OVERLAY_CURRICULUM_PREFS_KEY = "playscholar_overlay_curriculum_prefs_v1";
export const OVERLAY_CURRICULUM_PREFS_CHANGED_EVENT =
  "playscholar://overlay-curriculum-prefs-changed";

export function loadOverlayCurriculumPrefs(): OverlayCurriculumPrefs {
  try {
    const raw = localStorage.getItem(OVERLAY_CURRICULUM_PREFS_KEY);
    if (!raw) return DEFAULT_OVERLAY_CURRICULUM_PREFS;
    const parsed = JSON.parse(raw) as Partial<OverlayCurriculumPrefs>;
    return {
      includeLearnInMixed:
        typeof parsed.includeLearnInMixed === "boolean"
          ? parsed.includeLearnInMixed
          : DEFAULT_OVERLAY_CURRICULUM_PREFS.includeLearnInMixed,
      reviewPerBundle: Math.min(
        6,
        Math.max(1, Math.round(Number(parsed.reviewPerBundle) || DEFAULT_OVERLAY_CURRICULUM_PREFS.reviewPerBundle)),
      ),
      backlogThreshold: Math.min(
        60,
        Math.max(0, Math.round(Number(parsed.backlogThreshold ?? DEFAULT_OVERLAY_CURRICULUM_PREFS.backlogThreshold))),
      ),
    };
  } catch {
    return DEFAULT_OVERLAY_CURRICULUM_PREFS;
  }
}

export async function saveOverlayCurriculumPrefs(prefs: OverlayCurriculumPrefs): Promise<void> {
  const clean: OverlayCurriculumPrefs = {
    includeLearnInMixed: Boolean(prefs.includeLearnInMixed),
    reviewPerBundle: Math.min(6, Math.max(1, Math.round(prefs.reviewPerBundle || 3))),
    backlogThreshold: Math.min(60, Math.max(0, Math.round(prefs.backlogThreshold ?? 15))),
  };
  try {
    localStorage.setItem(OVERLAY_CURRICULUM_PREFS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_CURRICULUM_PREFS_CHANGED_EVENT, clean);
  }
}

export async function subscribeOverlayCurriculumPrefsChanged(
  handler: (prefs: OverlayCurriculumPrefs) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_CURRICULUM_PREFS_KEY) {
      handler(loadOverlayCurriculumPrefs());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<OverlayCurriculumPrefs>(
      OVERLAY_CURRICULUM_PREFS_CHANGED_EVENT,
      (event) => {
        if (event.payload) handler(event.payload);
      },
    );
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

const OVERLAY_STUDY_MODE_STORAGE_KEY = "playscholar_overlay_study_mode_v1";
export const OVERLAY_STUDY_MODE_CHANGED_EVENT = "playscholar://overlay-study-mode-changed";

export function loadOverlayStudyMode(): OverlayStudyMode {
  try {
    const raw = localStorage.getItem(OVERLAY_STUDY_MODE_STORAGE_KEY);
    if (raw === "static" || raw === "mixed" || raw === "dynamic" || raw === "learn") return raw;
  } catch {
    // Ignore storage errors
  }
  return "static";
}

export async function saveOverlayStudyMode(mode: OverlayStudyMode): Promise<void> {
  try {
    localStorage.setItem(OVERLAY_STUDY_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_STUDY_MODE_CHANGED_EVENT, mode);
  }
}

export async function subscribeOverlayStudyModeChanged(
  handler: (mode: OverlayStudyMode) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_STUDY_MODE_STORAGE_KEY) {
      handler(loadOverlayStudyMode());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<string>(OVERLAY_STUDY_MODE_CHANGED_EVENT, (event) => {
      const m = event.payload;
      if (m === "static" || m === "mixed" || m === "dynamic" || m === "learn") {
        handler(m);
      }
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

const OVERLAY_ORDER_STORAGE_KEY = "playscholar_overlay_order_mode_v1";
export const OVERLAY_ORDER_CHANGED_EVENT = "playscholar://overlay-order-changed";

export function loadOverlayOrderMode(): StudyOrderMode {
  try {
    const raw = localStorage.getItem(OVERLAY_ORDER_STORAGE_KEY);
    if (raw === "smart" || raw === "sequential" || raw === "random") return raw;
  } catch {
    // Ignore storage errors
  }
  return "smart";
}

export async function saveOverlayOrderMode(mode: StudyOrderMode): Promise<void> {
  try {
    localStorage.setItem(OVERLAY_ORDER_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_ORDER_CHANGED_EVENT, mode);
  }
}

export async function subscribeOverlayOrderModeChanged(
  handler: (mode: StudyOrderMode) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_ORDER_STORAGE_KEY) {
      handler(loadOverlayOrderMode());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<string>(OVERLAY_ORDER_CHANGED_EVENT, (event) => {
      const m = event.payload;
      if (m === "smart" || m === "sequential" || m === "random") {
        handler(m);
      }
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

const OVERLAY_CARD_FILTER_KEY = "playscholar_overlay_card_filter_v1";
export const OVERLAY_CARD_FILTER_CHANGED_EVENT = "playscholar://overlay-card-filter-changed";

export function hasSavedOverlayCardFilter(): boolean {
  try {
    const raw = localStorage.getItem(OVERLAY_CARD_FILTER_KEY);
    return raw === "all" || raw === "mcq" || raw === "cloze";
  } catch {
    return false;
  }
}

export function loadOverlayCardFilter(): CardFilter {
  try {
    const raw = localStorage.getItem(OVERLAY_CARD_FILTER_KEY);
    if (raw === "all" || raw === "mcq" || raw === "cloze") return raw;
  } catch {
    // Ignore storage errors
  }
  return "all";
}

export async function saveOverlayCardFilter(filter: CardFilter): Promise<void> {
  try {
    localStorage.setItem(OVERLAY_CARD_FILTER_KEY, filter);
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_CARD_FILTER_CHANGED_EVENT, filter);
  }
}

export async function subscribeOverlayCardFilterChanged(
  handler: (filter: CardFilter) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_CARD_FILTER_KEY) {
      handler(loadOverlayCardFilter());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<string>(OVERLAY_CARD_FILTER_CHANGED_EVENT, (event) => {
      const f = event.payload;
      if (f === "all" || f === "mcq" || f === "cloze") {
        handler(f);
      }
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export type SessionGoalValue = 5 | 8 | 10 | 15 | 0;
export const SESSION_GOAL_OPTIONS: readonly SessionGoalValue[] = [5, 8, 10, 15, 0] as const;

const OVERLAY_SESSION_GOAL_STORAGE_KEY = "playscholar_overlay_session_goal_v1";
export const OVERLAY_SESSION_GOAL_CHANGED_EVENT = "playscholar://overlay-session-goal-changed";

export function parseSessionGoal(raw: unknown): SessionGoalValue {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (n === 5 || n === 8 || n === 10 || n === 15 || n === 0) return n;
  return 8;
}

export function loadOverlaySessionGoal(): SessionGoalValue {
  try {
    const raw = localStorage.getItem(OVERLAY_SESSION_GOAL_STORAGE_KEY);
    if (raw === null) return 8;
    return parseSessionGoal(raw);
  } catch {
    // Ignore storage errors
  }
  return 8;
}

export async function saveOverlaySessionGoal(goal: SessionGoalValue): Promise<void> {
  const clean = parseSessionGoal(goal);
  try {
    localStorage.setItem(OVERLAY_SESSION_GOAL_STORAGE_KEY, String(clean));
  } catch {
    // Ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_SESSION_GOAL_CHANGED_EVENT, clean);
  }
}

export async function subscribeOverlaySessionGoalChanged(
  handler: (goal: SessionGoalValue) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_SESSION_GOAL_STORAGE_KEY) {
      handler(loadOverlaySessionGoal());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<number>(OVERLAY_SESSION_GOAL_CHANGED_EVENT, (event) => {
      handler(parseSessionGoal(event.payload));
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export type OverlayRealtimeForm = "full" | "blitz" | "audio_only";
export type OverlayFontScale = "normal" | "large";

export interface OverlayFocusPrefs {
  focusBurstEnabled: boolean;
  focusContrast: boolean;
  fontScale: OverlayFontScale;
  glanceHighlight: boolean;
  autoReadQuestion: boolean;
  realtimeForm: OverlayRealtimeForm;
  autoSwitchFullOnBreak: boolean;
}

export const DEFAULT_OVERLAY_FOCUS_PREFS: OverlayFocusPrefs = {
  focusBurstEnabled: true,
  focusContrast: false,
  fontScale: "normal",
  glanceHighlight: true,
  autoReadQuestion: false,
  realtimeForm: "full",
  autoSwitchFullOnBreak: true,
};

const OVERLAY_FOCUS_PREFS_STORAGE_KEY = "playscholar_overlay_focus_prefs_v1";
const OVERLAY_FOCUS_PREFS_CHANGED_EVENT = "playscholar://overlay-focus-prefs-changed";

function sanitizeOverlayFocusPrefs(raw: unknown): OverlayFocusPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_OVERLAY_FOCUS_PREFS };
  const obj = raw as Record<string, unknown>;
  const rt = obj.realtimeForm;
  const realtimeForm: OverlayRealtimeForm =
    rt === "blitz" || rt === "audio_only" || rt === "full" ? rt : "full";
  const fs = obj.fontScale;
  const fontScale: OverlayFontScale = fs === "large" ? "large" : "normal";
  return {
    focusBurstEnabled:
      typeof obj.focusBurstEnabled === "boolean"
        ? obj.focusBurstEnabled
        : DEFAULT_OVERLAY_FOCUS_PREFS.focusBurstEnabled,
    focusContrast:
      typeof obj.focusContrast === "boolean"
        ? obj.focusContrast
        : DEFAULT_OVERLAY_FOCUS_PREFS.focusContrast,
    fontScale,
    glanceHighlight:
      typeof obj.glanceHighlight === "boolean"
        ? obj.glanceHighlight
        : DEFAULT_OVERLAY_FOCUS_PREFS.glanceHighlight,
    autoReadQuestion:
      typeof obj.autoReadQuestion === "boolean"
        ? obj.autoReadQuestion
        : DEFAULT_OVERLAY_FOCUS_PREFS.autoReadQuestion,
    realtimeForm,
    autoSwitchFullOnBreak:
      typeof obj.autoSwitchFullOnBreak === "boolean"
        ? obj.autoSwitchFullOnBreak
        : DEFAULT_OVERLAY_FOCUS_PREFS.autoSwitchFullOnBreak,
  };
}

export function loadOverlayFocusPrefs(): OverlayFocusPrefs {
  try {
    const raw = localStorage.getItem(OVERLAY_FOCUS_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OVERLAY_FOCUS_PREFS };
    return sanitizeOverlayFocusPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OVERLAY_FOCUS_PREFS };
  }
}

export async function saveOverlayFocusPrefs(next: OverlayFocusPrefs): Promise<void> {
  const clean = sanitizeOverlayFocusPrefs(next);
  try {
    localStorage.setItem(OVERLAY_FOCUS_PREFS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  if (isTauriRuntime()) {
    await emit(OVERLAY_FOCUS_PREFS_CHANGED_EVENT, clean);
  }
}

export async function subscribeOverlayFocusPrefsChanged(
  handler: (prefs: OverlayFocusPrefs) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === OVERLAY_FOCUS_PREFS_STORAGE_KEY) {
      handler(loadOverlayFocusPrefs());
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<OverlayFocusPrefs>(
      OVERLAY_FOCUS_PREFS_CHANGED_EVENT,
      (event) => {
        handler(sanitizeOverlayFocusPrefs(event.payload));
      },
    );
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export {
  DEFAULT_STUDY_LANGUAGE_PREFS,
  STUDY_LANG_OPTIONS,
  STUDY_LANG_PREFS_CHANGED_EVENT,
  getHideSupportButtonLabel,
  getImmersionBadgeLabel,
  getRevealSupportActionLabel,
  getStudyLangMeta,
  loadStudyLanguagePrefs,
  saveStudyLanguagePrefs,
  subscribeStudyLanguagePrefsChanged,
  type DualRevealOrder,
  type ReviewLanguageMode,
  type StudyLangCode,
  type StudyLangMeta,
  type StudyLanguagePrefs,
  type SupportVisibility,
} from "../preferences/studyLanguage";
