import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  DEFAULT_THEME_SETTINGS,
  LEGACY_THEME_STORAGE_KEY,
  loadThemeSettings,
  PALETTE_ACCENTS,
  PALETTE_BASES,
  resolveEffectiveTheme,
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

    // Does not overwrite existing v2 settings with v1
    const bothStorage = createMemoryStorage({
      [LEGACY_THEME_STORAGE_KEY]: "light",
      [THEME_SETTINGS_STORAGE_KEY]: JSON.stringify({
        mode: "system",
        base: "slate",
        accent: "cobalt",
        splitLightDark: true,
        darkBase: "moss",
        darkAccent: "moss",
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
    });
  });

  it("resolves all 3x3 (base, accent) pairs consistently in light and dark modes", () => {
    for (const base of PALETTE_BASES) {
      for (const accent of PALETTE_ACCENTS) {
        for (const mode of ["light", "dark"] as const) {
          const settings: ThemeSettings = {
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
          });
        }
      }
    }
  });

  it("handles splitLightDark and system mode resolution", () => {
    const splitSettings: ThemeSettings = {
      mode: "system",
      base: "warm",
      accent: "ochre",
      splitLightDark: true,
      darkBase: "slate",
      darkAccent: "cobalt",
    };

    expect(resolveEffectiveTheme(splitSettings, true)).toEqual({
      resolvedMode: "light",
      activeBase: "warm",
      activeAccent: "ochre",
    });

    expect(resolveEffectiveTheme(splitSettings, false)).toEqual({
      resolvedMode: "dark",
      activeBase: "slate",
      activeAccent: "cobalt",
    });

    const unifiedSystem: ThemeSettings = {
      ...splitSettings,
      splitLightDark: false,
    };
    expect(resolveEffectiveTheme(unifiedSystem, false)).toEqual({
      resolvedMode: "dark",
      activeBase: "warm",
      activeAccent: "ochre",
    });
  });

  it("sanitizes invalid fields back to safe defaults", () => {
    const sanitized = sanitizeThemeSettings({
      mode: "sepia" as ThemeSettings["mode"],
      base: "neon" as ThemeSettings["base"],
      accent: "crimson" as ThemeSettings["accent"],
      splitLightDark: "yes" as unknown as boolean,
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
    };

    await saveThemeSettings(next);
    expect(attrs.get("data-theme")).toBe("light");
    expect(attrs.get("data-palette-base")).toBe("moss");
    expect(attrs.get("data-palette-accent")).toBe("cobalt");
    expect(storage.getItem(LEGACY_THEME_STORAGE_KEY)).toBe("light");
    expect(JSON.parse(storage.getItem(THEME_SETTINGS_STORAGE_KEY)!)).toEqual(next);

    applyTheme({ ...next, mode: "dark" });
    expect(attrs.get("data-theme")).toBe("dark");
    expect(attrs.get("data-palette-base")).toBe("slate");
    expect(attrs.get("data-palette-accent")).toBe("ochre");
  });
});
