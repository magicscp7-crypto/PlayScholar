import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../ipc/overlay";

export type PaletteBase = "warm" | "slate" | "moss";
export type PaletteAccent = "ochre" | "cobalt" | "moss";
export type ThemeMode = "light" | "dark" | "system";
export type UiStyle = "classic" | "sao";
export type SaoVariant = "ordinal" | "aincrad";
export type OverlayStyleMode = "follow" | "classic" | "sao";

export interface ThemeSettings {
  mode: ThemeMode;
  base: PaletteBase;
  accent: PaletteAccent;
  splitLightDark: boolean;
  darkBase: PaletteBase;
  darkAccent: PaletteAccent;
  uiStyle: UiStyle;
  saoVariant: SaoVariant;
  saoSoundEnabled: boolean;
  overlayStyleMode: OverlayStyleMode;
}

export interface ResolvedTheme {
  resolvedMode: "light" | "dark";
  activeBase: PaletteBase;
  activeAccent: PaletteAccent;
  uiStyle: UiStyle;
  saoVariant: SaoVariant;
  overlayUiStyle: UiStyle;
}

export const THEME_SETTINGS_STORAGE_KEY = "playscholar_theme_settings_v2";
export const LEGACY_THEME_STORAGE_KEY = "playscholar_theme_v1";
export const THEME_UPDATED_EVENT = "playscholar:theme-updated";

export const PALETTE_BASES: readonly PaletteBase[] = ["warm", "slate", "moss"];
export const PALETTE_ACCENTS: readonly PaletteAccent[] = ["ochre", "cobalt", "moss"];

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  mode: "dark",
  base: "warm",
  accent: "ochre",
  splitLightDark: false,
  darkBase: "warm",
  darkAccent: "ochre",
  uiStyle: "classic",
  saoVariant: "ordinal",
  saoSoundEnabled: true,
  overlayStyleMode: "follow",
};

const VALID_MODES = new Set<ThemeMode>(["light", "dark", "system"]);
const VALID_BASES = new Set<PaletteBase>(PALETTE_BASES);
const VALID_ACCENTS = new Set<PaletteAccent>(PALETTE_ACCENTS);
const VALID_UI_STYLES = new Set<UiStyle>(["classic", "sao"]);
const VALID_SAO_VARIANTS = new Set<SaoVariant>(["ordinal", "aincrad"]);
const VALID_OVERLAY_STYLE_MODES = new Set<OverlayStyleMode>(["follow", "classic", "sao"]);

function sanitizeBase(value: unknown, fallback: PaletteBase): PaletteBase {
  return typeof value === "string" && VALID_BASES.has(value as PaletteBase)
    ? (value as PaletteBase)
    : fallback;
}

function sanitizeAccent(value: unknown, fallback: PaletteAccent): PaletteAccent {
  return typeof value === "string" && VALID_ACCENTS.has(value as PaletteAccent)
    ? (value as PaletteAccent)
    : fallback;
}

export function sanitizeThemeSettings(
  raw: Partial<ThemeSettings> | null | undefined,
): ThemeSettings {
  const mode: ThemeMode =
    typeof raw?.mode === "string" && VALID_MODES.has(raw.mode as ThemeMode)
      ? (raw.mode as ThemeMode)
      : DEFAULT_THEME_SETTINGS.mode;
  const base = sanitizeBase(raw?.base, DEFAULT_THEME_SETTINGS.base);
  const accent = sanitizeAccent(raw?.accent, DEFAULT_THEME_SETTINGS.accent);
  const splitLightDark =
    typeof raw?.splitLightDark === "boolean"
      ? raw.splitLightDark
      : DEFAULT_THEME_SETTINGS.splitLightDark;
  const darkBase = sanitizeBase(raw?.darkBase, base);
  const darkAccent = sanitizeAccent(raw?.darkAccent, accent);
  const uiStyle: UiStyle =
    typeof raw?.uiStyle === "string" && VALID_UI_STYLES.has(raw.uiStyle as UiStyle)
      ? (raw.uiStyle as UiStyle)
      : DEFAULT_THEME_SETTINGS.uiStyle;
  const saoVariant: SaoVariant =
    typeof raw?.saoVariant === "string" && VALID_SAO_VARIANTS.has(raw.saoVariant as SaoVariant)
      ? (raw.saoVariant as SaoVariant)
      : DEFAULT_THEME_SETTINGS.saoVariant;
  const saoSoundEnabled =
    typeof raw?.saoSoundEnabled === "boolean"
      ? raw.saoSoundEnabled
      : DEFAULT_THEME_SETTINGS.saoSoundEnabled;
  const overlayStyleMode: OverlayStyleMode =
    typeof raw?.overlayStyleMode === "string" &&
    VALID_OVERLAY_STYLE_MODES.has(raw.overlayStyleMode as OverlayStyleMode)
      ? (raw.overlayStyleMode as OverlayStyleMode)
      : DEFAULT_THEME_SETTINGS.overlayStyleMode;

  return {
    mode,
    base,
    accent,
    splitLightDark,
    darkBase,
    darkAccent,
    uiStyle,
    saoVariant,
    saoSoundEnabled,
    overlayStyleMode,
  };
}

export function resolveOverlayUiStyle(settings: Pick<ThemeSettings, "uiStyle" | "overlayStyleMode">): UiStyle {
  if (settings.overlayStyleMode === "sao") return "sao";
  if (settings.overlayStyleMode === "classic") return "classic";
  return settings.uiStyle;
}

export function loadThemeSettings(): ThemeSettings {
  try {
    if (typeof localStorage === "undefined") {
      return { ...DEFAULT_THEME_SETTINGS };
    }

    const raw = localStorage.getItem(THEME_SETTINGS_STORAGE_KEY);
    if (raw) {
      return sanitizeThemeSettings(JSON.parse(raw) as Partial<ThemeSettings>);
    }

    const legacy = localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (legacy === "light" || legacy === "dark") {
      const migrated: ThemeSettings = {
        ...DEFAULT_THEME_SETTINGS,
        mode: legacy,
      };
      try {
        localStorage.setItem(THEME_SETTINGS_STORAGE_KEY, JSON.stringify(migrated));
      } catch {
        // Ignore storage write errors
      }
      return migrated;
    }
  } catch {
    // Ignore storage errors
  }

  return { ...DEFAULT_THEME_SETTINGS };
}

function detectSystemPrefersLight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

export function resolveEffectiveTheme(
  settings: ThemeSettings,
  prefersLight?: boolean,
): ResolvedTheme {
  const resolvedMode: "light" | "dark" =
    settings.mode === "light"
      ? "light"
      : settings.mode === "dark"
        ? "dark"
        : (prefersLight ?? detectSystemPrefersLight())
          ? "light"
          : "dark";

  const overlayUiStyle = resolveOverlayUiStyle(settings);

  if (!settings.splitLightDark || resolvedMode === "light") {
    return {
      resolvedMode,
      activeBase: settings.base,
      activeAccent: settings.accent,
      uiStyle: settings.uiStyle,
      saoVariant: settings.saoVariant,
      overlayUiStyle,
    };
  }

  return {
    resolvedMode,
    activeBase: settings.darkBase,
    activeAccent: settings.darkAccent,
    uiStyle: settings.uiStyle,
    saoVariant: settings.saoVariant,
    overlayUiStyle,
  };
}

export function applyTheme(settings?: ThemeSettings): ResolvedTheme {
  const effective = settings ? sanitizeThemeSettings(settings) : loadThemeSettings();
  const resolved = resolveEffectiveTheme(effective);

  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.setAttribute("data-theme", resolved.resolvedMode);
    document.documentElement.setAttribute("data-palette-base", resolved.activeBase);
    document.documentElement.setAttribute("data-palette-accent", resolved.activeAccent);
    document.documentElement.setAttribute("data-ui-style", resolved.uiStyle);
    document.documentElement.setAttribute("data-sao-variant", resolved.saoVariant);
  }

  return resolved;
}

export async function saveThemeSettings(next: ThemeSettings): Promise<ThemeSettings> {
  const sanitized = sanitizeThemeSettings(next);
  const { resolvedMode } = resolveEffectiveTheme(sanitized);

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
      localStorage.setItem(LEGACY_THEME_STORAGE_KEY, resolvedMode);
    }
  } catch {
    // Ignore storage errors
  }

  applyTheme(sanitized);

  if (isTauriRuntime()) {
    try {
      await emit(THEME_UPDATED_EVENT, sanitized);
    } catch {
      // Ignore IPC emit errors
    }
  }

  return sanitized;
}

export async function subscribeThemeChanged(
  handler: (settings: ThemeSettings) => void,
): Promise<UnlistenFn> {
  if (typeof window === "undefined") {
    return () => {};
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_SETTINGS_STORAGE_KEY && e.newValue) {
      try {
        handler(sanitizeThemeSettings(JSON.parse(e.newValue) as Partial<ThemeSettings>));
      } catch {
        // Ignore malformed storage payload
      }
    }
  };
  window.addEventListener("storage", onStorage);

  const mediaQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)")
      : null;
  const onMediaChange = () => {
    const current = loadThemeSettings();
    if (current.mode === "system") {
      handler(current);
    }
  };
  mediaQuery?.addEventListener?.("change", onMediaChange);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    try {
      unlistenTauri = await listen<ThemeSettings>(THEME_UPDATED_EVENT, (event) => {
        if (event.payload) {
          handler(sanitizeThemeSettings(event.payload));
        }
      });
    } catch {
      // Ignore IPC listen errors
    }
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    mediaQuery?.removeEventListener?.("change", onMediaChange);
    unlistenTauri?.();
  };
}
