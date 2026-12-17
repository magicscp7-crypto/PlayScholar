export type BuiltinChimeId =
  | "bell"
  | "marimba"
  | "zen_bowl"
  | "digital"
  | "holo_ping"
  | "soft_chord";

export interface BuiltinChimeMeta {
  id: BuiltinChimeId;
  zh: string;
  en: string;
}

export const BUILTIN_CHIMES: BuiltinChimeMeta[] = [
  { id: "bell", zh: "清脆风铃", en: "Crystal Bell" },
  { id: "marimba", zh: "温暖木琴", en: "Warm Marimba" },
  { id: "zen_bowl", zh: "禅意颂钵", en: "Zen Bowl" },
  { id: "digital", zh: "经典电子提示", en: "Classic Digital" },
  { id: "holo_ping", zh: "全息脉冲音", en: "Holo Ping" },
  { id: "soft_chord", zh: "柔和和弦", en: "Soft Chord" },
];

export type AudioAssetKind = "chime" | "bgm";

export interface StoredAudioMeta {
  id: string;
  kind: AudioAssetKind;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

interface StoredAudioRecord extends StoredAudioMeta {
  blob: Blob;
}

export interface PomodoroAudioPrefs {
  chimeId: string; // BuiltinChimeId or custom `chime_...`
  chimeVolume: number; // 0..1
  bgmId: string; // "" or custom `bgm_...`
  bgmVolume: number; // 0..1
  bgmLoopMode: "single" | "list";
  bgmAutoWithFocus: boolean;
}

const PREFS_KEY = "playscholar.pomodoro.audio.v1";
const PREFS_EVENT = "playscholar:pomodoro-audio-prefs";
const BGM_STATE_EVENT = "playscholar:pomodoro-bgm-state";
const DB_NAME = "playscholar_audio_library_v1";
const STORE_NAME = "audio_assets";

export const DEFAULT_POMODORO_AUDIO_PREFS: PomodoroAudioPrefs = {
  chimeId: "bell",
  chimeVolume: 0.8,
  bgmId: "",
  bgmVolume: 0.45,
  bgmLoopMode: "list",
  bgmAutoWithFocus: true,
};

function clamp01(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

export function loadPomodoroAudioPrefs(): PomodoroAudioPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_POMODORO_AUDIO_PREFS };
    const parsed = JSON.parse(raw) as Partial<PomodoroAudioPrefs>;
    return {
      chimeId:
        typeof parsed.chimeId === "string" && parsed.chimeId.trim()
          ? parsed.chimeId
          : DEFAULT_POMODORO_AUDIO_PREFS.chimeId,
      chimeVolume: clamp01(
        Number(parsed.chimeVolume),
        DEFAULT_POMODORO_AUDIO_PREFS.chimeVolume,
      ),
      bgmId: typeof parsed.bgmId === "string" ? parsed.bgmId : "",
      bgmVolume: clamp01(
        Number(parsed.bgmVolume),
        DEFAULT_POMODORO_AUDIO_PREFS.bgmVolume,
      ),
      bgmLoopMode: parsed.bgmLoopMode === "single" ? "single" : "list",
      bgmAutoWithFocus:
        typeof parsed.bgmAutoWithFocus === "boolean"
          ? parsed.bgmAutoWithFocus
          : DEFAULT_POMODORO_AUDIO_PREFS.bgmAutoWithFocus,
    };
  } catch {
    return { ...DEFAULT_POMODORO_AUDIO_PREFS };
  }
}

export function savePomodoroAudioPrefs(
  patch: Partial<PomodoroAudioPrefs>,
): PomodoroAudioPrefs {
  const next: PomodoroAudioPrefs = {
    ...loadPomodoroAudioPrefs(),
    ...patch,
  };
  next.chimeVolume = clamp01(next.chimeVolume, 0.8);
  next.bgmVolume = clamp01(next.bgmVolume, 0.45);
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  if (bgmAudioEl) {
    bgmAudioEl.volume = next.bgmVolume;
    bgmAudioEl.loop = next.bgmLoopMode === "single";
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PREFS_EVENT));
  }
  return next;
}

export function subscribePomodoroAudioPrefs(
  cb: (prefs: PomodoroAudioPrefs) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb(loadPomodoroAudioPrefs());
  window.addEventListener(PREFS_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(PREFS_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

// ─── IndexedDB Storage for Custom Chimes & Study BGM ──────────────────────────

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("kind", "kind", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open audio DB"));
  });
}

export async function listStoredAudioAssets(
  kind?: AudioAssetKind,
): Promise<StoredAudioMeta[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openAudioDb();
  try {
    return await new Promise<StoredAudioMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = kind ? store.index("kind").getAll(kind) : store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredAudioRecord[])
          .map(({ id, kind: k, name, mimeType, size, createdAt }) => ({
            id,
            kind: k,
            name,
            mimeType,
            size,
            createdAt,
          }))
          .sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error ?? new Error("Failed to list audio assets"));
    });
  } finally {
    db.close();
  }
}

export async function getStoredAudioBlob(id: string): Promise<Blob | null> {
  if (typeof indexedDB === "undefined" || !id) return null;
  const db = await openAudioDb();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = req.result as StoredAudioRecord | undefined;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => reject(req.error ?? new Error("Failed to read audio blob"));
    });
  } finally {
    db.close();
  }
}

export async function importAudioFile(
  file: File,
  kind: AudioAssetKind,
): Promise<StoredAudioMeta> {
  const db = await openAudioDb();
  const id = `${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanName = file.name.replace(/\.[^.]+$/, "").trim() || file.name;
  const record: StoredAudioRecord = {
    id,
    kind,
    name: cleanName,
    mimeType: file.type || "audio/mpeg",
    size: file.size,
    createdAt: Date.now(),
    blob: file,
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to store audio file"));
    });
  } finally {
    db.close();
  }
  return {
    id: record.id,
    kind: record.kind,
    name: record.name,
    mimeType: record.mimeType,
    size: record.size,
    createdAt: record.createdAt,
  };
}

export async function deleteStoredAudioAsset(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  if (bgmCurrentId === id) {
    stopStudyBgm();
  }
  const db = await openAudioDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to delete audio asset"));
    });
  } finally {
    db.close();
  }
  const prefs = loadPomodoroAudioPrefs();
  if (prefs.chimeId === id) {
    savePomodoroAudioPrefs({ chimeId: "bell" });
  }
  if (prefs.bgmId === id) {
    savePomodoroAudioPrefs({ bgmId: "" });
  }
}

// ─── Shared Unlocked WebAudio Context & Built-in Chime Synthesizer ────────────

let sharedAudioCtx: AudioContext | null = null;
let unlockRegistered = false;
let lastChimePlayedAt = 0;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function ensureAudioUnlocked(): void {
  if (typeof window === "undefined" || unlockRegistered) return;
  unlockRegistered = true;
  const unlock = () => {
    const ctx = getSharedAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
}

interface ToneSpec {
  freq: number;
  start: number;
  dur: number;
  gain: number;
  type?: OscillatorType;
}

function getBuiltinChimePattern(id: BuiltinChimeId): ToneSpec[] {
  switch (id) {
    case "bell":
      return [
        { freq: 1046.5, start: 0.0, dur: 0.55, gain: 0.42, type: "sine" },
        { freq: 1318.5, start: 0.14, dur: 0.65, gain: 0.4, type: "sine" },
        { freq: 1568.0, start: 0.28, dur: 0.85, gain: 0.45, type: "sine" },
        { freq: 3136.0, start: 0.28, dur: 0.45, gain: 0.12, type: "sine" },
      ];
    case "marimba":
      return [
        { freq: 523.25, start: 0.0, dur: 0.22, gain: 0.48, type: "triangle" },
        { freq: 659.25, start: 0.14, dur: 0.22, gain: 0.48, type: "triangle" },
        { freq: 783.99, start: 0.28, dur: 0.24, gain: 0.5, type: "triangle" },
        { freq: 1046.5, start: 0.42, dur: 0.55, gain: 0.52, type: "triangle" },
      ];
    case "zen_bowl":
      return [
        { freq: 261.63, start: 0.0, dur: 1.5, gain: 0.42, type: "sine" },
        { freq: 523.25, start: 0.02, dur: 1.35, gain: 0.24, type: "sine" },
        { freq: 784.88, start: 0.05, dur: 1.0, gain: 0.14, type: "sine" },
      ];
    case "digital":
      return [
        { freq: 880, start: 0.0, dur: 0.12, gain: 0.36, type: "square" },
        { freq: 1174.66, start: 0.15, dur: 0.14, gain: 0.36, type: "square" },
        { freq: 880, start: 0.42, dur: 0.12, gain: 0.36, type: "square" },
        { freq: 1174.66, start: 0.57, dur: 0.24, gain: 0.38, type: "square" },
      ];
    case "holo_ping":
      return [
        { freq: 987.77, start: 0.0, dur: 0.22, gain: 0.38, type: "sine" },
        { freq: 1479.98, start: 0.12, dur: 0.48, gain: 0.44, type: "sine" },
        { freq: 1975.53, start: 0.22, dur: 0.65, gain: 0.32, type: "triangle" },
      ];
    case "soft_chord":
      return [
        { freq: 349.23, start: 0.0, dur: 1.0, gain: 0.3, type: "sine" },
        { freq: 440.0, start: 0.06, dur: 0.95, gain: 0.3, type: "sine" },
        { freq: 523.25, start: 0.12, dur: 0.9, gain: 0.32, type: "sine" },
        { freq: 659.25, start: 0.18, dur: 0.95, gain: 0.32, type: "sine" },
      ];
  }
}

async function playBuiltinChime(id: BuiltinChimeId, volume: number): Promise<void> {
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    await ctx.resume();
  }
  const now = ctx.currentTime + 0.01;
  const master = Math.max(0.05, Math.min(1, volume));
  const tones = getBuiltinChimePattern(id);

  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone.type ?? "sine";
    osc.frequency.setValueAtTime(tone.freq, now + tone.start);

    const peak = Math.min(0.85, tone.gain * master);
    gain.gain.setValueAtTime(0.0001, now + tone.start);
    gain.gain.linearRampToValueAtTime(peak, now + tone.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + tone.start);
    osc.stop(now + tone.start + tone.dur + 0.03);
  }
}

let activeChimeAudio: HTMLAudioElement | null = null;
let activeChimeUrl: string | null = null;

async function playCustomChimeBlob(blob: Blob, volume: number): Promise<void> {
  if (activeChimeAudio) {
    activeChimeAudio.pause();
    activeChimeAudio = null;
  }
  if (activeChimeUrl) {
    URL.revokeObjectURL(activeChimeUrl);
    activeChimeUrl = null;
  }
  const url = URL.createObjectURL(blob);
  activeChimeUrl = url;
  const audio = new Audio(url);
  audio.volume = Math.max(0.05, Math.min(1, volume));
  activeChimeAudio = audio;
  audio.onended = () => {
    if (activeChimeUrl === url) {
      URL.revokeObjectURL(url);
      activeChimeUrl = null;
      activeChimeAudio = null;
    }
  };
  await audio.play();
}

export async function playPomodoroChime(opts?: {
  chimeId?: string;
  volume?: number;
  dedupeMs?: number;
}): Promise<void> {
  const nowMs = Date.now();
  const dedupeMs = opts?.dedupeMs ?? 0;
  if (dedupeMs > 0 && nowMs - lastChimePlayedAt < dedupeMs) {
    return;
  }
  lastChimePlayedAt = nowMs;

  const prefs = loadPomodoroAudioPrefs();
  const chimeId = opts?.chimeId ?? prefs.chimeId;
  const volume = opts?.volume ?? prefs.chimeVolume;

  const isBuiltin = BUILTIN_CHIMES.some((c) => c.id === chimeId);
  try {
    if (!isBuiltin) {
      const blob = await getStoredAudioBlob(chimeId);
      if (blob) {
        await playCustomChimeBlob(blob, volume);
        return;
      }
    }
    await playBuiltinChime(
      (isBuiltin ? chimeId : "bell") as BuiltinChimeId,
      volume,
    );
  } catch {
    // Fallback to bell if custom audio fails to decode
    try {
      await playBuiltinChime("bell", volume);
    } catch {
      // Ignore if audio device unavailable
    }
  }
}

// ─── Study BGM Singleton Player ───────────────────────────────────────────────

let bgmAudioEl: HTMLAudioElement | null = null;
let bgmObjectUrl: string | null = null;
let bgmCurrentId = "";
let bgmPlaying = false;

export interface BgmPlaybackState {
  playing: boolean;
  trackId: string;
}

export function getBgmPlaybackState(): BgmPlaybackState {
  return { playing: bgmPlaying, trackId: bgmCurrentId };
}

function emitBgmState(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(BGM_STATE_EVENT));
  }
}

export function subscribeBgmPlaybackState(
  cb: (state: BgmPlaybackState) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb(getBgmPlaybackState());
  window.addEventListener(BGM_STATE_EVENT, handler);
  return () => window.removeEventListener(BGM_STATE_EVENT, handler);
}

export async function playStudyBgm(trackId?: string): Promise<boolean> {
  const prefs = loadPomodoroAudioPrefs();
  let targetId = trackId ?? prefs.bgmId;
  if (!targetId) {
    const all = await listStoredAudioAssets("bgm");
    if (all.length === 0) return false;
    targetId = all[0].id;
    savePomodoroAudioPrefs({ bgmId: targetId });
  }

  // Resume existing element if same track
  if (bgmAudioEl && bgmCurrentId === targetId) {
    bgmAudioEl.volume = prefs.bgmVolume;
    bgmAudioEl.loop = prefs.bgmLoopMode === "single";
    try {
      await bgmAudioEl.play();
      bgmPlaying = true;
      emitBgmState();
      return true;
    } catch {
      return false;
    }
  }

  const blob = await getStoredAudioBlob(targetId);
  if (!blob) return false;

  stopStudyBgm();

  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.volume = prefs.bgmVolume;
  audio.loop = prefs.bgmLoopMode === "single";
  audio.onended = () => {
    const latestPrefs = loadPomodoroAudioPrefs();
    if (latestPrefs.bgmLoopMode === "list") {
      void playNextStudyBgm();
    } else {
      bgmPlaying = false;
      emitBgmState();
    }
  };
  audio.onpause = () => {
    if (bgmAudioEl === audio && bgmPlaying) {
      bgmPlaying = false;
      emitBgmState();
    }
  };

  bgmAudioEl = audio;
  bgmObjectUrl = url;
  bgmCurrentId = targetId;

  try {
    await audio.play();
    bgmPlaying = true;
    emitBgmState();
    return true;
  } catch {
    bgmPlaying = false;
    emitBgmState();
    return false;
  }
}

export async function playNextStudyBgm(): Promise<boolean> {
  const list = await listStoredAudioAssets("bgm");
  if (list.length === 0) {
    stopStudyBgm();
    return false;
  }
  const idx = list.findIndex((t) => t.id === bgmCurrentId);
  const next = list[(idx + 1) % list.length];
  savePomodoroAudioPrefs({ bgmId: next.id });
  return playStudyBgm(next.id);
}

export function pauseStudyBgm(): void {
  if (bgmAudioEl && !bgmAudioEl.paused) {
    bgmAudioEl.pause();
  }
  bgmPlaying = false;
  emitBgmState();
}

export function stopStudyBgm(): void {
  if (bgmAudioEl) {
    bgmAudioEl.onended = null;
    bgmAudioEl.onpause = null;
    bgmAudioEl.pause();
    bgmAudioEl = null;
  }
  if (bgmObjectUrl) {
    URL.revokeObjectURL(bgmObjectUrl);
    bgmObjectUrl = null;
  }
  bgmCurrentId = "";
  bgmPlaying = false;
  emitBgmState();
}

/**
 * Syncs Study BGM with Pomodoro focus/break state when `bgmAutoWithFocus` is enabled.
 */
export function syncStudyBgmWithPomodoro(phase: string, running: boolean): void {
  const prefs = loadPomodoroAudioPrefs();
  if (!prefs.bgmAutoWithFocus || !prefs.bgmId) return;
  const isFocus = running && (phase === "focus" || phase === "free");
  if (isFocus && !bgmPlaying) {
    void playStudyBgm(prefs.bgmId);
  } else if (!isFocus && bgmPlaying) {
    pauseStudyBgm();
  }
}
