import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "../ipc/overlay";

export type FontChoiceKind = "system" | "pack" | "custom";

export interface FontChoice {
  kind: FontChoiceKind;
  family: string;
  packId?: string;
  file?: string;
}

export interface FontSettings {
  uiFont: FontChoice;
  monoFont: FontChoice;
  cjkFallback?: string;
}

export type FontPackRole = "sans" | "mono" | "cjk";

export interface FontPackInfo {
  id: string;
  name: string;
  role: FontPackRole;
  family: string;
  license: string;
  sizeBytes: number;
  url: string;
  installed: boolean;
  files: string[];
}

export interface CustomFontFile {
  file: string;
  family: string;
  sizeBytes: number;
}

export interface FontPackCatalog {
  packs: FontPackInfo[];
  customFiles: CustomFontFile[];
}

export interface ImportFontResult {
  file: string;
  family: string;
}

export interface FontDownloadProgress {
  id: string;
  received: number;
  total: number;
}

export const DEFAULT_FONT_SANS_STACK =
  '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
export const DEFAULT_FONT_MONO_STACK =
  '"Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", ui-monospace, monospace';

export const SYSTEM_UI_FONT_PRESETS = [
  "Microsoft YaHei UI",
  "Segoe UI Variable Text",
  "Segoe UI",
  "DengXian",
  "SimSun",
] as const;

export const SYSTEM_MONO_FONT_PRESETS = [
  "Cascadia Mono",
  "Cascadia Code",
  "Consolas",
] as const;

export const FONT_SETTINGS_STORAGE_KEY = "playscholar_font_settings_v1";
export const FONTS_UPDATED_EVENT = "playscholar:fonts-updated";
export const FONT_DOWNLOAD_PROGRESS_EVENT = "font-download-progress";

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  uiFont: { kind: "system", family: "" },
  monoFont: { kind: "system", family: "" },
  cjkFallback: "",
};

const VALID_KINDS = new Set<FontChoiceKind>(["system", "pack", "custom"]);
const GENERIC_FONT_FAMILIES = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "system-ui",
  "ui-monospace",
  "ui-sans-serif",
  "cursive",
  "fantasy",
]);

const loadedFontKeys = new Set<string>();

function sanitizeFontChoice(raw: Partial<FontChoice> | undefined | null): FontChoice {
  const kind: FontChoiceKind =
    raw?.kind && VALID_KINDS.has(raw.kind) ? raw.kind : "system";
  const family = typeof raw?.family === "string" ? raw.family.trim() : "";
  const packId =
    kind === "pack" && typeof raw?.packId === "string" && raw.packId.trim()
      ? raw.packId.trim()
      : undefined;
  const file =
    kind === "custom" && typeof raw?.file === "string" && raw.file.trim()
      ? raw.file.trim()
      : undefined;

  if (kind === "pack" && !packId) {
    return { kind: "system", family };
  }
  if (kind === "custom" && !file) {
    return { kind: "system", family };
  }
  return {
    kind,
    family,
    ...(packId ? { packId } : {}),
    ...(file ? { file } : {}),
  };
}

export function sanitizeFontSettings(
  raw: Partial<FontSettings> | null | undefined,
): FontSettings {
  return {
    uiFont: sanitizeFontChoice(raw?.uiFont),
    monoFont: sanitizeFontChoice(raw?.monoFont),
    cjkFallback: typeof raw?.cjkFallback === "string" ? raw.cjkFallback.trim() : "",
  };
}

export function loadFontSettings(): FontSettings {
  try {
    const raw = localStorage.getItem(FONT_SETTINGS_STORAGE_KEY);
    if (raw) {
      return sanitizeFontSettings(JSON.parse(raw) as Partial<FontSettings>);
    }
  } catch {
    // Ignore storage errors
  }
  return {
    uiFont: { ...DEFAULT_FONT_SETTINGS.uiFont },
    monoFont: { ...DEFAULT_FONT_SETTINGS.monoFont },
    cjkFallback: "",
  };
}

export async function saveFontSettings(settings: FontSettings): Promise<FontSettings> {
  const sanitized = sanitizeFontSettings(settings);
  try {
    localStorage.setItem(FONT_SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage errors
  }
  await applyFonts(sanitized);
  if (isTauriRuntime()) {
    try {
      await emit(FONTS_UPDATED_EVENT, sanitized);
    } catch {
      // Ignore IPC emit errors
    }
  }
  return sanitized;
}

export async function subscribeFontSettingsChanged(
  handler: (settings: FontSettings) => void,
): Promise<UnlistenFn> {
  const onStorage = (e: StorageEvent) => {
    if (e.key === FONT_SETTINGS_STORAGE_KEY && e.newValue) {
      try {
        handler(sanitizeFontSettings(JSON.parse(e.newValue) as Partial<FontSettings>));
      } catch {
        // Ignore malformed storage payload
      }
    }
  };
  window.addEventListener("storage", onStorage);

  let unlistenTauri: UnlistenFn | undefined;
  if (isTauriRuntime()) {
    unlistenTauri = await listen<FontSettings>(FONTS_UPDATED_EVENT, (event) => {
      if (event.payload) {
        handler(sanitizeFontSettings(event.payload));
      }
    });
  }

  return () => {
    window.removeEventListener("storage", onStorage);
    unlistenTauri?.();
  };
}

export async function listFontPacks(): Promise<FontPackCatalog> {
  if (!isTauriRuntime()) {
    return { packs: [], customFiles: [] };
  }
  return invoke<FontPackCatalog>("list_font_packs");
}

export async function downloadFontPack(id: string): Promise<FontPackInfo> {
  if (!isTauriRuntime()) {
    throw new Error("Font pack downloads require Tauri desktop runtime");
  }
  return invoke<FontPackInfo>("download_font_pack", { id });
}

export async function importFontBytes(name: string, b64: string): Promise<ImportFontResult> {
  if (!isTauriRuntime()) {
    throw new Error("Importing local font files requires Tauri desktop runtime");
  }
  return invoke<ImportFontResult>("import_font_bytes", { name, b64 });
}

export async function readFontFile(id: string, file: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("Reading local font files requires Tauri desktop runtime");
  }
  return invoke<string>("read_font_file", { id, file });
}

export async function deleteFontPack(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_font_pack", { id });
  invalidateLoadedFontPrefix(`::${id}::`);
}

export async function deleteCustomFont(file: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_custom_font", { file });
  invalidateLoadedFontPrefix(`::custom::${file}`);
}

export async function subscribeFontDownloadProgress(
  handler: (progress: FontDownloadProgress) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<FontDownloadProgress>(FONT_DOWNLOAD_PROGRESS_EVENT, (event) => {
    if (event.payload) {
      handler(event.payload);
    }
  });
}

function invalidateLoadedFontPrefix(needle: string): void {
  for (const key of Array.from(loadedFontKeys)) {
    if (key.includes(needle)) {
      loadedFontKeys.delete(key);
    }
  }
}

export function quoteFontFamily(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed
    .split(",")
    .map((part) => part.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .map((part) =>
      GENERIC_FONT_FAMILIES.has(part.toLowerCase())
        ? part
        : `"${part.replace(/["\\]/g, "\\$&")}"`,
    )
    .join(", ");
}

export function buildFontStacks(settings: FontSettings): { sans: string; mono: string } {
  const sansParts: string[] = [];
  const uiFam = quoteFontFamily(settings.uiFont.family);
  if (uiFam) {
    sansParts.push(uiFam);
  }
  const cjkFam = quoteFontFamily(settings.cjkFallback ?? "");
  if (cjkFam && cjkFam !== uiFam) {
    sansParts.push(cjkFam);
  }
  sansParts.push(DEFAULT_FONT_SANS_STACK);

  const monoParts: string[] = [];
  const monoFam = quoteFontFamily(settings.monoFont.family);
  if (monoFam) {
    monoParts.push(monoFam);
  }
  monoParts.push(DEFAULT_FONT_MONO_STACK);

  return {
    sans: sansParts.join(", "),
    mono: monoParts.join(", "),
  };
}

export function inferFontDescriptors(filename: string): FontFaceDescriptors {
  const lower = filename.toLowerCase();
  const isItalic = /italic|oblique/.test(lower);
  const style = isItalic ? "italic" : "normal";

  if (/variable|\[.*wght.*\]/.test(lower)) {
    return { weight: "100 900", style };
  }

  let weight = "400";
  if (/extralight|ultralight/.test(lower)) {
    weight = "200";
  } else if (/semibold|demibold/.test(lower)) {
    weight = "600";
  } else if (/extrabold|ultrabold/.test(lower)) {
    weight = "800";
  } else if (/thin|hairline/.test(lower)) {
    weight = "100";
  } else if (/light/.test(lower)) {
    weight = "300";
  } else if (/medium/.test(lower)) {
    weight = "500";
  } else if (/bold/.test(lower)) {
    weight = "700";
  } else if (/black|heavy/.test(lower)) {
    weight = "900";
  } else if (/regular|normal|book|roman/.test(lower)) {
    weight = "400";
  }

  return { weight, style };
}

export function selectPackFilesToLoad(files: string[]): string[] {
  if (files.length <= 1) return files;

  const variableFiles = files.filter((f) => /variable|\[.*wght.*\]/i.test(f));
  if (variableFiles.length > 0) {
    return variableFiles.slice(0, 4);
  }

  if (files.length <= 6) {
    return files;
  }

  const essential = files.filter((f) => {
    const lower = f.toLowerCase();
    if (/condensed|narrow|mono|display/.test(lower) && !/jetbrains/i.test(lower)) {
      return false;
    }
    return /(regular|normal|medium|semibold|bold|italic)/.test(lower);
  });

  if (essential.length > 0) {
    return essential.slice(0, 10);
  }
  return files.slice(0, 6);
}

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function registerSingleFontFace(
  family: string,
  bucketId: string,
  file: string,
  descriptors?: FontFaceDescriptors,
): Promise<void> {
  const cacheKey = `${family}::${bucketId}::${file}`;
  if (loadedFontKeys.has(cacheKey)) return;

  const b64 = await readFontFile(bucketId, file);
  const bytes = base64ToUint8Array(b64);
  const face = new FontFace(family, bytes, descriptors);
  await face.load();
  document.fonts.add(face);
  loadedFontKeys.add(cacheKey);
}

async function ensureFontChoiceLoaded(
  choice: FontChoice,
  getCatalog: () => Promise<FontPackCatalog>,
): Promise<void> {
  if (choice.kind === "system" || !choice.family.trim()) return;

  if (choice.kind === "custom" && choice.file) {
    await registerSingleFontFace(choice.family, "custom", choice.file);
    return;
  }

  if (choice.kind === "pack" && choice.packId) {
    const catalog = await getCatalog();
    const pack = catalog.packs.find((p) => p.id === choice.packId);
    if (!pack || !pack.installed || pack.files.length === 0) return;
    const filesToLoad = selectPackFilesToLoad(pack.files);
    await Promise.all(
      filesToLoad.map((file) =>
        registerSingleFontFace(
          choice.family,
          pack.id,
          file,
          inferFontDescriptors(file),
        ),
      ),
    );
  }
}

async function ensureCjkFallbackLoaded(
  cjkFallback: string | undefined,
  getCatalog: () => Promise<FontPackCatalog>,
): Promise<void> {
  const fam = cjkFallback?.trim();
  if (!fam) return;

  const catalog = await getCatalog();
  const matchedPack = catalog.packs.find((p) => p.installed && p.family === fam);
  if (matchedPack) {
    const filesToLoad = selectPackFilesToLoad(matchedPack.files);
    await Promise.all(
      filesToLoad.map((file) =>
        registerSingleFontFace(
          matchedPack.family,
          matchedPack.id,
          file,
          inferFontDescriptors(file),
        ),
      ),
    );
    return;
  }

  const matchedCustom = catalog.customFiles.find((c) => c.family === fam);
  if (matchedCustom) {
    await registerSingleFontFace(matchedCustom.family, "custom", matchedCustom.file);
  }
}

export async function applyFonts(overrideSettings?: FontSettings): Promise<void> {
  try {
    const settings = overrideSettings
      ? sanitizeFontSettings(overrideSettings)
      : loadFontSettings();

    if (typeof document === "undefined") return;

    const needsCatalog =
      settings.uiFont.kind === "pack" ||
      settings.monoFont.kind === "pack" ||
      Boolean(settings.cjkFallback?.trim());

    let cachedCatalog: Promise<FontPackCatalog> | null = null;
    const getCatalog = () => {
      if (!cachedCatalog) {
        cachedCatalog = listFontPacks();
      }
      return cachedCatalog;
    };

    if (isTauriRuntime() && typeof FontFace !== "undefined") {
      await Promise.allSettled([
        ensureFontChoiceLoaded(settings.uiFont, getCatalog),
        ensureFontChoiceLoaded(settings.monoFont, getCatalog),
        needsCatalog ? ensureCjkFallbackLoaded(settings.cjkFallback, getCatalog) : Promise.resolve(),
      ]);
    }

    const { sans, mono } = buildFontStacks(settings);
    document.documentElement.style.setProperty("--ps-font-sans", sans);
    document.documentElement.style.setProperty("--ps-font-mono", mono);
  } catch {
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty("--ps-font-sans", DEFAULT_FONT_SANS_STACK);
      document.documentElement.style.setProperty("--ps-font-mono", DEFAULT_FONT_MONO_STACK);
    }
  }
}
