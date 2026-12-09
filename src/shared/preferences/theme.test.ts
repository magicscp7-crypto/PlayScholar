import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME_SETTINGS,
  LEGACY_THEME_STORAGE_KEY,
  loadThemeSettings,
  PALETTE_ACCENTS,
  PALETTE_BASES,
  resolveEffectiveTheme,
  resolveOverlayUiStyle,
  sanitizeThemeSettings,
  saveThemeSettings,
  THEME_SETTINGS_STORAGE_KEY,
  type ThemeSettings,
} from "./theme";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (idx: number) => Array.from(store.keys())[idx] ?? null,
    get length() {
      return store.size;
    },
  };
}

describe("theme preferences engine", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns expected defaults when storage is absent or invalid", () => {
    expect(DEFAULT_THEME_SETTINGS).toEqual({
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
    });

    vi.stubGlobal("localStorage", createMemoryStorage());
    expect(loadThemeSettings()).toEqual(DEFAULT_THEME_SETTINGS);

    vi.stubGlobal(
      "localStorage",
      createMemoryStorage({
        [THEME_SETTINGS_STORAGE_KEY]: "{not-valid-json",
      }),
    );
    expect(loadThemeSettings()).toEqual(DEFAULT_THEME_SETTINGS);
  });

  it("migrates legacy playscholar_theme_v1 when v2 is absent", () => {
    const lightStorage = createMemoryStorage({
      [LEGACY_THEME_STORAGE_KEY]: "light",
    });
    vi.stubGlobal("localStorage", lightStorage);

    const migratedLight = loadThemeSettings();
    expect(migratedLight).toEqual({
      ...DEFAULT_THEME_SETTINGS,
      mode: "light",
    });
    expect(JSON.parse(lightStorage.getItem(THEME_SETTINGS_STORAGE_KEY)!)).toEqual(migratedLight);

    const darkStorage = createMemoryStorage({
      [LEGACY_THEME_STORAGE_KEY]: "dark",
    });
    vi.stubGlobal("localStorage", darkStorage);
    expect(loadThemeSettings()).toEqual({
      ...DEFAULT_THEME_SETTINGS,
      mode: "dark",
    });

    const bothStorage = createMemoryStorage({
      [LEGACY_THEME_STORAGE_KEY]: "light",
      [THEME_SETTINGS_STORAGE_KEY]: JSON.stringify({
        mode: "system",
        base: "slate",
        accent: "cobalt",
        splitLightDark: true,
        darkBase: "moss",
        darkAccent: "moss",
        uiStyle: "sao",
        saoVariant: "aincrad",
        saoSoundEnabled: false,
        overlayStyleMode: "sao",
      }),
    });
    vi.stubGlobal("localStorage", bothStorage);
    expect(loadThemeSettings()).toEqual({
      mode: "system",
      base: "slate",
      accent: "cobalt",
      splitLightDark: true,
      darkBase: "moss",
      darkAccent: "moss",
      uiStyle: "sao",
      saoVariant: "aincrad",
      saoSoundEnabled: false,
      overlayStyleMode: "sao",
    });
  });

  it("resolves all 3x3 (base, accent) pairs consistently in light and dark modes", () => {
    for (const base of PALETTE_BASES) {
      for (const accent of PALETTE_ACCENTS) {
        for (const mode of ["light", "dark"] as const) {
          const settings: ThemeSettings = {
            ...DEFAULT_THEME_SETTINGS,
            mode,
            base,
            accent,
            splitLightDark: false,
            darkBase: "moss",
            darkAccent: "cobalt",
          };
          expect(resolveEffectiveTheme(settings)).toEqual({
            resolvedMode: mode,
            activeBase: base,
            activeAccent: accent,
            uiStyle: "classic",
            saoVariant: "ordinal",
            overlayUiStyle: "classic",
          });
        }
      }
    }
  });

  it("handles splitLightDark, system mode, and overlay UI style resolution", () => {
    const splitSettings: ThemeSettings = {
      ...DEFAULT_THEME_SETTINGS,
      mode: "system",
      base: "warm",
      accent: "ochre",
      splitLightDark: true,
      darkBase: "slate",
      darkAccent: "cobalt",
      uiStyle: "sao",
      saoVariant: "ordinal",
      overlayStyleMode: "follow",
    };

    expect(resolveEffectiveTheme(splitSettings, true)).toEqual({
      resolvedMode: "light",
      activeBase: "warm",
      activeAccent: "ochre",
      uiStyle: "sao",
      saoVariant: "ordinal",
      overlayUiStyle: "sao",
    });

    expect(resolveOverlayUiStyle({ uiStyle: "sao", overlayStyleMode: "classic" })).toBe("classic");
    expect(resolveOverlayUiStyle({ uiStyle: "classic", overlayStyleMode: "sao" })).toBe("sao");
    expect(resolveOverlayUiStyle({ uiStyle: "sao", overlayStyleMode: "follow" })).toBe("sao");
  });

  it("sanitizes invalid fields back to safe defaults", () => {
    const sanitized = sanitizeThemeSettings({
      mode: "sepia" as ThemeSettings["mode"],
      base: "neon" as ThemeSettings["base"],
      accent: "crimson" as ThemeSettings["accent"],
      splitLightDark: "yes" as unknown as boolean,
      uiStyle: "retro" as ThemeSettings["uiStyle"],
      saoVariant: "ggo" as ThemeSettings["saoVariant"],
      overlayStyleMode: "auto" as ThemeSettings["overlayStyleMode"],
    });
    expect(sanitized).toEqual(DEFAULT_THEME_SETTINGS);
  });

  it("applies data attributes on documentElement and persists settings", async () => {
    const attrs = new Map<string, string>();
    vi.stubGlobal("document", {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
      },
    });
    const storage = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);

    const next: ThemeSettings = {
      mode: "light",
      base: "moss",
      accent: "cobalt",
      splitLightDark: true,
      darkBase: "slate",
      darkAccent: "ochre",
      uiStyle: "sao",
      saoVariant: "aincrad",
      saoSoundEnabled: false,
      overlayStyleMode: "follow",
    };

    await saveThemeSettings(next);
    expect(attrs.get("data-theme")).toBe("light");
    expect(attrs.get("data-palette-base")).toBe("moss");
    expect(attrs.get("data-palette-accent")).toBe("cobalt");
    expect(attrs.get("data-ui-style")).toBe("sao");
    expect(attrs.get("data-sao-variant")).toBe("aincrad");
    expect(storage.getItem(LEGACY_THEME_STORAGE_KEY)).toBe("light");
    expect(JSON.parse(storage.getItem(THEME_SETTINGS_STORAGE_KEY)!)).toEqual(next);

    applyTheme({ ...next, mode: "dark", saoVariant: "ordinal" });
    expect(attrs.get("data-theme")).toBe("dark");
    expect(attrs.get("data-palette-base")).toBe("slate");
    expect(attrs.get("data-palette-accent")).toBe("ochre");
    expect(attrs.get("data-sao-variant")).toBe("ordinal");
  });
});
