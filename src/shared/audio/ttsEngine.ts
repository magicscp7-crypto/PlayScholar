import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../ipc/overlay";

export type TtsEngineKind = "edge" | "system" | "custom";
export type CustomTtsProtocol = "gpt_sovits" | "fish_audio" | "openai";
export type SpeechLangMode = "both" | "en" | "zh";
export type VoiceStudyStyle = "quiz" | "shadowing";

export interface CustomVoiceProfile {
  id: string;
  name: string;
  protocol: CustomTtsProtocol;
  refAudioPath?: string;
  refAudioName?: string;
  refText?: string;
  refLang?: "ja" | "zh" | "en";
  remoteVoiceId?: string;
}

export interface VoiceSettings {
  engine: TtsEngineKind;
  edgeVoice: string;
  systemVoiceName: string;
  speechLangMode: SpeechLangMode;
  ratePercent: number; // -30 to +60
  /** Opt-in hands-free auto-advance (default false: waits for manual flip/next). */
  autoAdvance: boolean;
  thinkPauseSec: number; // 2 to 10
  autoGradeGood: boolean;
  customProtocol: CustomTtsProtocol;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  customVoice: string;
  voiceProfiles: CustomVoiceProfile[];
  activeVoiceProfileId: string;
  voiceStyle: VoiceStudyStyle;
  shadowingNormalRepeats: number; // 1..3
  shadowingSlowRepeats: number; // 0..3
  shadowingSlowRatePercent: number; // -35..-5
  shadowingPauseSec: number; // 2..10
  shadowingSpeakTranslation: boolean;
  /** Repeats only the current card until user manually advances; never auto-advances. */
  shadowingLoopSingleCard: boolean;
}

export const EDGE_VOICE_OPTIONS: { value: string; label: string }[] = [
  { value: "zh-CN-XiaoxiaoMultilingualNeural", label: "晓晓 多语版 (女声 · 中英混读最自然)" },
  { value: "zh-CN-XiaoxiaoNeural", label: "晓晓 (女声 · 温暖自然)" },
  { value: "zh-CN-YunxiNeural", label: "云希 (男声 · 清朗少年)" },
  { value: "zh-CN-XiaoyiNeural", label: "晓伊 (女声 · 轻快柔和)" },
  { value: "zh-CN-YunjianNeural", label: "云健 (男声 · 沉稳播讲)" },
  { value: "ja-JP-KeitaNeural", label: "Keita (日配清朗男声)" },
  { value: "ja-JP-NanamiNeural", label: "Nanami (日配自然女声)" },
  { value: "en-US-AndrewMultilingualNeural", label: "Andrew Multilingual (英文为主 · 支持中文)" },
  { value: "en-US-AvaMultilingualNeural", label: "Ava Multilingual (英文女声 · 支持中文)" },
];

export const CUSTOM_TTS_PRESETS: {
  id: string;
  label: string;
  protocol: CustomTtsProtocol;
  baseUrl: string;
  model: string;
  voice: string;
  hint: string;
}[] = [
  {
    id: "gpt_sovits",
    label: "本地 GPT-SoVITS（导入参考音频本地克隆）",
    protocol: "gpt_sovits",
    baseUrl: "http://127.0.0.1:9880",
    model: "gpt-sovits-v2",
    voice: "",
    hint: "免费本地 GPU 克隆：导入 5~10 秒声优干声（.wav/.mp3）与台词，启动 GPT-SoVITS api_v2.py 即可用该声优音色跨语种朗读中英卡片。",
  },
  {
    id: "fish_audio",
    label: "Fish Audio 云端声优克隆（免显卡 · 支持日配声优）",
    protocol: "fish_audio",
    baseUrl: "https://api.fish.audio",
    model: "s1",
    voice: "",
    hint: "填入 Fish Audio API Key 和任意社区/自传音色的 Reference ID（如日配声优克隆模型），无需本地显卡即可跨语种自然朗读。",
  },
  {
    id: "siliconflow",
    label: "硅基流动 CosyVoice2 / FishSpeech（超低价）",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "FunAudioLLM/CosyVoice2-0.5B",
    voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
    hint: "支持硅基流动预设人声及自定义上传音色 URI（speech:xxx），兼容 OpenAI /audio/speech 格式。",
  },
  {
    id: "openai",
    label: "OpenAI / 兼容本地 TTS（Kokoro / CosyVoice-OpenAI）",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini-tts",
    voice: "alloy",
    hint: "支持 OpenAI gpt-4o-mini-tts 或任何兼容 /audio/speech 接口的本地 TTS 服务。",
  },
];

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  engine: "edge",
  edgeVoice: "zh-CN-XiaoxiaoMultilingualNeural",
  systemVoiceName: "",
  speechLangMode: "both",
  ratePercent: 5,
  autoAdvance: false,
  thinkPauseSec: 4,
  autoGradeGood: false,
  customProtocol: "gpt_sovits",
  customBaseUrl: "http://127.0.0.1:9880",
  customApiKey: "",
  customModel: "gpt-sovits-v2",
  customVoice: "",
  voiceProfiles: [],
  activeVoiceProfileId: "",
  voiceStyle: "quiz",
  shadowingNormalRepeats: 1,
  shadowingSlowRepeats: 1,
  shadowingSlowRatePercent: -20,
  shadowingPauseSec: 4,
  shadowingSpeakTranslation: true,
  shadowingLoopSingleCard: true,
};

const STORAGE_KEY = "playscholar_voice_settings_v1";

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function parseVoiceSettingsJson(raw: string | null): VoiceSettings | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    return {
      ...DEFAULT_VOICE_SETTINGS,
      ...parsed,
      voiceProfiles: Array.isArray(parsed.voiceProfiles) ? parsed.voiceProfiles : [],
      voiceStyle: parsed.voiceStyle === "shadowing" ? "shadowing" : "quiz",
      shadowingNormalRepeats: clampInt(
        parsed.shadowingNormalRepeats,
        DEFAULT_VOICE_SETTINGS.shadowingNormalRepeats,
        1,
        3,
      ),
      shadowingSlowRepeats: clampInt(
        parsed.shadowingSlowRepeats,
        DEFAULT_VOICE_SETTINGS.shadowingSlowRepeats,
        0,
        3,
      ),
      shadowingSlowRatePercent: clampInt(
        parsed.shadowingSlowRatePercent,
        DEFAULT_VOICE_SETTINGS.shadowingSlowRatePercent,
        -35,
        -5,
      ),
      shadowingPauseSec: clampInt(
        parsed.shadowingPauseSec,
        DEFAULT_VOICE_SETTINGS.shadowingPauseSec,
        2,
        10,
      ),
      shadowingSpeakTranslation:
        typeof parsed.shadowingSpeakTranslation === "boolean"
          ? parsed.shadowingSpeakTranslation
          : DEFAULT_VOICE_SETTINGS.shadowingSpeakTranslation,
      shadowingLoopSingleCard:
        typeof parsed.shadowingLoopSingleCard === "boolean"
          ? parsed.shadowingLoopSingleCard
          : DEFAULT_VOICE_SETTINGS.shadowingLoopSingleCard,
    };
  } catch {
    return null;
  }
}

export function loadVoiceSettings(): VoiceSettings {
  try {
    return parseVoiceSettingsJson(localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_VOICE_SETTINGS;
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  const serialized = JSON.stringify(settings);
  try {
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota issues
  }
  if (isTauriRuntime()) {
    void invoke("save_voice_settings_json", { valueJson: serialized }).catch(() => {
      // Ignore persistence errors in non-initialized contexts
    });
  }
}

export async function hydrateVoiceSettingsFromDb(): Promise<VoiceSettings> {
  const local = loadVoiceSettings();
  if (!isTauriRuntime()) return local;
  try {
    const raw = await invoke<string | null>("get_voice_settings_json");
    const fromDb = parseVoiceSettingsJson(raw);
    if (fromDb) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fromDb));
      } catch {
        // Ignore storage quota issues
      }
      return fromDb;
    }
    // One-time migration: if SQLite has no row yet but localStorage has saved settings, persist it to SQLite
    const rawLocal = localStorage.getItem(STORAGE_KEY);
    if (rawLocal) {
      void invoke("save_voice_settings_json", { valueJson: rawLocal }).catch(() => {});
    }
  } catch {
    // Fall back to localStorage cache
  }
  return local;
}

let activeAudio: HTMLAudioElement | null = null;
let duckVolume = 1.0;
let activeAbort: (() => void) | null = null;
let lastTtsErrorMsg: string | null = null;
let speechGeneration = 0;

// In-flight deduplication so precacheSpeech() and speakText() share the same
// pending TTS request instead of firing duplicate HTTP calls to custom APIs.
const inflightSynthesis = new Map<string, Promise<string>>();

// Session-scoped in-memory audio cache (automatically cleared when the app exits / restarts).
// Keeps every card's synthesized audio for the whole run so revisiting a card is instant.
const MAX_SESSION_AUDIO_CACHE = 600;
const sessionAudioCache = new Map<string, string>();

function getSessionCachedAudio(key: string): string | undefined {
  return sessionAudioCache.get(key);
}

function setSessionCachedAudio(key: string, url: string): void {
  if (sessionAudioCache.has(key)) {
    sessionAudioCache.set(key, url);
    return;
  }
  while (sessionAudioCache.size >= MAX_SESSION_AUDIO_CACHE) {
    const oldestKey = sessionAudioCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = sessionAudioCache.get(oldestKey);
    if (oldestUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(oldestUrl);
    }
    sessionAudioCache.delete(oldestKey);
  }
  sessionAudioCache.set(key, url);
}

export function getLastTtsError(): string | null {
  return lastTtsErrorMsg;
}

export function setTtsDuckVolume(volume: number): void {
  const clamped = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1.0;
  duckVolume = clamped;
  if (activeAudio) {
    activeAudio.volume = duckVolume;
  }
}

/**
 * Immediately silences any ongoing Edge-TTS, Custom TTS, or Windows SAPI playback (<10ms),
 * and invalidates any in-flight synthesis so stale audio can NEVER start playing later.
 * Linked directly to Panic Key so gameplay audio is never obscured.
 */
export function stopAllSpeech(): void {
  speechGeneration += 1;
  if (activeAbort) {
    const abort = activeAbort;
    activeAbort = null;
    abort();
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio.removeAttribute("src");
      activeAudio.load();
    } catch {
      // Ignore
    }
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

export function playSubtleChime(): void {
  try {
    const ctx = new AudioContext();
    const startTone = () => {
      const now = ctx.currentTime + 0.01;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(784, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
      osc.onended = () => {
        void ctx.close();
      };
    };
    if (ctx.state === "suspended") {
      void ctx.resume().then(startTone).catch(() => {});
    } else {
      startTone();
    }
  } catch {
    // AudioContext blocked or unavailable
  }
}

/**
 * Subtle two-tone soft WebAudio cue signaling "your turn to shadow aloud".
 */
export function playMetronomeCue(): void {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    const tones = [
      { freq: 523.25, start: 0, dur: 0.06, peak: 0.045 },
      { freq: 659.25, start: 0.085, dur: 0.075, peak: 0.05 },
    ];
    let lastOsc: OscillatorNode | null = null;
    for (const tone of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(tone.freq, now + tone.start);
      gain.gain.setValueAtTime(0.0001, now + tone.start);
      gain.gain.linearRampToValueAtTime(tone.peak, now + tone.start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + tone.start);
      osc.stop(now + tone.start + tone.dur + 0.01);
      lastOsc = osc;
    }
    if (lastOsc) {
      lastOsc.onended = () => {
        void ctx.close();
      };
    }
  } catch {
    // AudioContext blocked or unavailable
  }
}

export interface ShadowingStep {
  phase: "normal" | "slow" | "shadow_cue" | "translation";
  text?: string;
  ratePercent?: number;
  pauseSec?: number;
  repeatIndex?: number;
  totalRepeats?: number;
}

/**
 * Builds the pure shadowing playback sequence for a single card.
 * Never produces any auto-advance step; the user always advances cards manually.
 */
export function buildShadowingSequence(params: {
  primaryText: string;
  translationText?: string;
  settings: VoiceSettings;
}): ShadowingStep[] {
  const primary = params.primaryText.trim();
  const translation = params.translationText?.trim() ?? "";
  const { settings } = params;

  const normalRepeats = clampInt(
    settings.shadowingNormalRepeats,
    DEFAULT_VOICE_SETTINGS.shadowingNormalRepeats,
    1,
    3,
  );
  const slowRepeats = clampInt(
    settings.shadowingSlowRepeats,
    DEFAULT_VOICE_SETTINGS.shadowingSlowRepeats,
    0,
    3,
  );
  const slowRatePercent = clampInt(
    settings.shadowingSlowRatePercent,
    DEFAULT_VOICE_SETTINGS.shadowingSlowRatePercent,
    -35,
    -5,
  );
  const pauseSec = clampInt(
    settings.shadowingPauseSec,
    DEFAULT_VOICE_SETTINGS.shadowingPauseSec,
    2,
    10,
  );

  const steps: ShadowingStep[] = [];
  if (primary) {
    for (let i = 1; i <= normalRepeats; i += 1) {
      steps.push({
        phase: "normal",
        text: primary,
        ratePercent: settings.ratePercent,
        repeatIndex: i,
        totalRepeats: normalRepeats,
      });
    }
    for (let i = 1; i <= slowRepeats; i += 1) {
      steps.push({
        phase: "slow",
        text: primary,
        ratePercent: slowRatePercent,
        repeatIndex: i,
        totalRepeats: slowRepeats,
      });
    }
  }

  steps.push({
    phase: "shadow_cue",
    pauseSec,
  });

  if (settings.shadowingSpeakTranslation && translation) {
    steps.push({
      phase: "translation",
      text: translation,
      ratePercent: settings.ratePercent,
    });
  }

  return steps;
}

/**
 * Removes balanced parenthetical segments `( ... )` / `（ ... ）` that contain CJK characters,
 * correctly handling arbitrarily nested parentheses such as `（航空团队用 Ada（1970 年代末开发））`.
 */
function stripChineseParentheticals(input: string): string {
  const opens = new Set(["(", "（"]);
  const closes = new Set([")", "）"]);
  let result = input;
  let changed = true;
  let guard = 0;

  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    let out = "";
    let i = 0;
    while (i < result.length) {
      if (opens.has(result[i])) {
        let depth = 0;
        let j = i;
        while (j < result.length) {
          if (opens.has(result[j])) depth += 1;
          else if (closes.has(result[j])) {
            depth -= 1;
            if (depth === 0) break;
          }
          j += 1;
        }
        if (depth === 0 && j < result.length) {
          const segment = result.slice(i, j + 1);
          if (/[\u4e00-\u9fff]/.test(segment)) {
            changed = true;
            i = j + 1;
            continue;
          }
        } else if (/[\u4e00-\u9fff]/.test(result.slice(i))) {
          // Unclosed trailing Chinese parenthetical
          changed = true;
          break;
        }
      }
      out += result[i];
      i += 1;
    }
    result = out;
  }

  return result;
}

/**
 * Extracts the longest/outermost balanced parenthetical `( ... )` / `（ ... ）` containing CJK characters,
 * correctly handling nested parentheses like `（在非对称（主/从）多处理系统中...？）`.
 */
function extractOuterChineseParenthetical(input: string): { content: string; start: number } | null {
  const opens = new Set(["(", "（"]);
  const closes = new Set([")", "）"]);
  let best: { content: string; start: number } | null = null;
  let i = 0;

  while (i < input.length) {
    if (opens.has(input[i])) {
      let depth = 0;
      let j = i;
      while (j < input.length) {
        if (opens.has(input[j])) depth += 1;
        else if (closes.has(input[j])) {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      if (depth === 0 && j < input.length) {
        const inner = input.slice(i + 1, j).trim();
        if (/[\u4e00-\u9fff]/.test(inner)) {
          if (!best || inner.length > best.content.length) {
            best = { content: inner, start: i };
          }
        }
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }

  return best;
}

/**
 * Removes balanced parenthetical glosses that contain ONLY English/ASCII (no CJK),
 * e.g. `同时（simultaneously）` -> `同时`, for clean Chinese-only playback.
 */
function stripEnglishOnlyParentheticals(input: string): string {
  const opens = new Set(["(", "（"]);
  const closes = new Set([")", "）"]);
  let out = "";
  let i = 0;

  while (i < input.length) {
    if (opens.has(input[i])) {
      let depth = 0;
      let j = i;
      while (j < input.length) {
        if (opens.has(input[j])) depth += 1;
        else if (closes.has(input[j])) {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      if (depth === 0 && j < input.length) {
        const inner = input.slice(i + 1, j).trim();
        if (!/[\u4e00-\u9fff]/.test(inner) && /[A-Za-z]{2,}/.test(inner)) {
          i = j + 1;
          continue;
        }
      }
    }
    out += input[i];
    i += 1;
  }

  return out;
}

function filterTextByLangMode(raw: string, mode: SpeechLangMode): string {
  if (mode === "both") return raw;

  if (mode === "en") {
    // 1. Drop trailing "中文：..." block whether preceded by newline, whitespace, or line start
    let text = raw.replace(/(?:^|\r?\n|\s+)中文[:：][\s\S]*$/i, "");
    // 2. Strip provenance tags & category badges (e.g. [P.12], 【场景应用】) BEFORE counting CJK chars
    //    so English lines prefixed with 【场景应用】 are never mistaken for Chinese prose!
    text = text
      .replace(/\[[^\]\n]{1,60}(?:P\.?|Slide|第)\s*\d+[^\]\n]*\]/gi, " ")
      .replace(/【[^】]{1,20}】/g, " ");
    // 3. Strip balanced Chinese parentheticals per line, then drop Chinese-dominant prose lines
    //    (even if those Chinese lines contain English terms like CPU / Java / Processor Manager).
    text = text
      .split(/\r?\n/)
      .map((line) => stripChineseParentheticals(line).trim())
      .filter((t) => {
        if (!t) return false;
        const zhCount = (t.match(/[\u4e00-\u9fff]/g) ?? []).length;
        if (zhCount === 0) return true;
        const enWords = (t.match(/[A-Za-z]{2,}/g) ?? []).length;
        // Keep English-dominant lines; drop Chinese-dominant prose lines
        return enWords > zhCount;
      })
      .join(" ");
    // 4. Remove any remaining stray CJK characters — NEVER leak Chinese in EN mode!
    text = text.replace(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g, " ").trim();
    return text;
  }

  // mode === "zh": extract dedicated Chinese translation cleanly without leaking English stem
  const zhMarkerMatch = /(?:^|\r?\n|\s+)中文[:：]\s*/.exec(raw);
  if (zhMarkerMatch) {
    const zhPart = raw.slice(zhMarkerMatch.index + zhMarkerMatch[0].length).trim();
    return stripEnglishOnlyParentheticals(zhPart);
  }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const zhLines = lines.filter((l) => /[\u4e00-\u9fff]/.test(l));
  if (zhLines.length > 0 && zhLines.length < lines.length) {
    return stripEnglishOnlyParentheticals(zhLines.join("。"));
  }
  // Single-line bilingual stem or option: e.g. "In an asymmetric (master/slave)...? （在非对称（主/从）...？）"
  const outer = extractOuterChineseParenthetical(raw);
  if (outer) {
    const prefix = raw.slice(0, outer.start);
    const prefixEnWords = (prefix.match(/[A-Za-z]{2,}/g) ?? []).length;
    const prefixZhChars = (prefix.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (prefixEnWords >= 2 && prefixZhChars < 4) {
      return stripEnglishOnlyParentheticals(outer.content);
    }
  }
  return stripEnglishOnlyParentheticals(raw);
}

/**
 * Thoroughly strips Markdown formatting (`**`, `*`, `` ` ``, `#`, `~~`),
 * provenance tags (`[L10 P.5]`), LaTeX backslashes, and placeholder underscores
 * so TTS NEVER reads "星号 / asterisk / backslash" aloud.
 */
export function cleanSpeechText(raw: string, langMode: SpeechLangMode = "both"): string {
  const filtered = filterTextByLangMode(raw, langMode);
  return (
    filtered
      // Reveal cloze syntax cleanly
      .replace(/\{\{c\d+::(.*?)\}\}/g, (_, inner: string) => inner.split("::")[0])
      // Strip provenance tags like [P.12], [L10 P.5], [Lecture 9.pdf P.14]
      .replace(/\[[^\]\n]{1,60}(?:P\.?|Slide|第)\s*\d+[^\]\n]*\]/gi, " ")
      // Strip category badges like 【场景应用】【简答踩分】
      .replace(/【[^】]{1,16}】/g, " ")
      // Replace blank underscores with a brief natural pause (do not read literal "blank" / "填空" aloud)
      .replace(/_{2,}/g, langMode === "en" ? ", " : "，")
      // Replace common LaTeX commands before stripping math delimiters
      .replace(/\\times/g, langMode === "en" ? " times " : " 乘以 ")
      .replace(/\\div/g, langMode === "en" ? " divided by " : " 除以 ")
      .replace(/\\le(?:q)?/g, langMode === "en" ? " less than or equal to " : " 小于等于 ")
      .replace(/\\ge(?:q)?/g, langMode === "en" ? " greater than or equal to " : " 大于等于 ")
      .replace(/\\ne(?:q)?/g, langMode === "en" ? " not equal to " : " 不等于 ")
      .replace(/\\to|\\rightarrow/g, langMode === "en" ? " implies " : " 推出 ")
      .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "$1 / $2")
      .replace(/\$\$/g, " ")
      .replace(/\$/g, " ")
      // Strip Markdown formatting symbols completely (never read '*' or '`')
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*[-*•●]\s+/gm, "")
      .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*\n]+)\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/[*`~#\\]/g, "")
      // Convert separators & arrows into smooth natural pauses
      .replace(/\s*[|｜]\s*/g, langMode === "en" ? ". " : "。")
      .replace(/\s*—+\s*/g, langMode === "en" ? ", " : "，")
      .replace(/\s*→\s*/g, langMode === "en" ? " implies " : " 推出 ")
      .replace(/[（(]\s*([^）)]+?)\s*[）)]/g, langMode === "en" ? ", $1, " : "，$1，")
      .replace(/\r?\n+/g, langMode === "en" ? ". " : "。")
      .replace(/[，,]+/g, langMode === "en" ? ", " : "，")
      .replace(/[。]+/g, "。")
      .replace(/，。|。，/g, "。")
      .replace(/\s+/g, " ")
      .trim()
  );
}

export function listSystemVoices(): SpeechSynthesisVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  return window.speechSynthesis.getVoices();
}

function pickBestSystemVoice(preferredName?: string): SpeechSynthesisVoice | null {
  const voices = listSystemVoices();
  if (!voices.length) return null;
  if (preferredName) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) return exact;
  }
  // Prefer Edge WebView2 Natural Online Neural voices (much more human than SAPI!)
  return (
    voices.find((v) => /Xiaoxiao.*Natural|Yunxi.*Natural|Xiaoyi.*Natural/i.test(v.name)) ??
    voices.find((v) => /zh[-_]CN/i.test(v.lang) && /Natural|Online/i.test(v.name)) ??
    voices.find((v) => /zh[-_]CN/i.test(v.lang)) ??
    voices[0] ??
    null
  );
}

function speakWithSystemVoice(
  text: string,
  ratePercent: number,
  preferredName: string | undefined,
  expectedGen: number,
  onPlaybackStart?: () => void,
): Promise<void> {
  return new Promise((resolve) => {
    if (
      expectedGen !== speechGeneration ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const preferred = pickBestSystemVoice(preferredName);
    if (preferred) {
      utter.voice = preferred;
      utter.lang = preferred.lang;
    } else {
      utter.lang = "zh-CN";
    }
    utter.rate = Math.max(0.6, Math.min(2.0, 1 + ratePercent / 100));

    let settled = false;
    let startedNotified = false;
    const notifyStart = () => {
      if (startedNotified || settled || expectedGen !== speechGeneration) return;
      startedNotified = true;
      onPlaybackStart?.();
    };
    const done = () => {
      if (settled) return;
      settled = true;
      if (activeAbort === done) activeAbort = null;
      resolve();
    };

    activeAbort = done;
    utter.onstart = notifyStart;
    utter.onend = done;
    utter.onerror = done;
    window.speechSynthesis.speak(utter);
    notifyStart();
  });
}

function playAudioUrl(
  url: string,
  expectedGen: number,
  onPlaybackStart?: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (expectedGen !== speechGeneration) {
      resolve();
      return;
    }
    // Defensive guard: ensure no previous Audio element can ever overlap.
    if (activeAudio) {
      try {
        activeAudio.pause();
        activeAudio.removeAttribute("src");
        activeAudio.load();
      } catch {
        // Ignore
      }
      activeAudio = null;
    }

    const audio = new Audio(url);
    audio.volume = duckVolume;
    activeAudio = audio;
    let settled = false;

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (activeAbort === abortHandler) activeAbort = null;
      if (activeAudio === audio) activeAudio = null;
      if (err) reject(err);
      else resolve();
    };

    const abortHandler = () => {
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute("src");
        audio.load();
      } catch {
        // Ignore
      }
      finish();
    };

    activeAbort = abortHandler;
    audio.onended = () => finish();
    audio.onerror = () => {
      if (expectedGen !== speechGeneration) finish();
      else finish(new Error("Audio playback error"));
    };

    void audio
      .play()
      .then(() => {
        if (expectedGen !== speechGeneration) {
          abortHandler();
          return;
        }
        onPlaybackStart?.();
      })
      .catch((err) => {
        if (expectedGen !== speechGeneration) finish();
        else finish(err);
      });
  });
}

function resolveActiveVoiceProfile(settings: VoiceSettings): CustomVoiceProfile | null {
  if (!settings.activeVoiceProfileId) return null;
  return settings.voiceProfiles.find((p) => p.id === settings.activeVoiceProfileId) ?? null;
}

async function synthesizeCustomTtsUrl(
  text: string,
  settings: VoiceSettings,
): Promise<string> {
  const profile = resolveActiveVoiceProfile(settings);
  const protocol = profile?.protocol ?? settings.customProtocol ?? "openai";
  const speed = Math.max(0.5, Math.min(2.0, 1 + settings.ratePercent / 100));
  const voice = profile?.remoteVoiceId?.trim() || settings.customVoice.trim();

  if (isTauriRuntime()) {
    return invoke<string>("synthesize_custom_tts", {
      req: {
        protocol,
        baseUrl: settings.customBaseUrl.trim(),
        apiKey: settings.customApiKey.trim() || null,
        model: settings.customModel.trim() || null,
        voice: voice || null,
        text,
        speed,
        refAudioPath: profile?.refAudioPath ?? null,
        refText: profile?.refText ?? null,
        refLang: profile?.refLang ?? "ja",
      },
    });
  }

  // Browser dev fallback (OpenAI-compatible)
  const endpoint = `${settings.customBaseUrl.replace(/\/+$/, "")}/audio/speech`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(settings.customApiKey.trim()
        ? { Authorization: `Bearer ${settings.customApiKey.trim()}` }
        : {}),
    },
    body: JSON.stringify({
      model: settings.customModel || "tts-1",
      voice: voice || "alloy",
      input: text,
      speed,
    }),
  });
  if (!resp.ok) throw new Error(`Custom TTS HTTP ${resp.status}`);
  const blob = await resp.blob();
  return URL.createObjectURL(blob);
}

/**
 * Imports a user's reference voice audio file (.wav/.mp3/.flac/.ogg) into app data
 * so local voice-cloning engines (GPT-SoVITS / CosyVoice) can use it directly.
 */
export async function importVoiceReferenceFile(
  file: File,
  voiceId: string,
): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64Data = btoa(binary);
  const ext = file.name.split(".").pop() || "wav";

  if (isTauriRuntime()) {
    return invoke<string>("save_voice_reference_audio", {
      voiceId,
      ext,
      base64Data,
    });
  }
  return file.name;
}

export async function removeVoiceReferenceFile(filePath?: string): Promise<void> {
  if (!filePath || !isTauriRuntime()) return;
  try {
    await invoke("delete_voice_reference_audio", { filePath });
  } catch {
    // Ignore cleanup errors
  }
}

function buildEdgeSynthesisKey(text: string, settings: VoiceSettings): string {
  return `edge|${settings.edgeVoice}|${settings.ratePercent}|${text}`;
}

function buildCustomSynthesisKey(text: string, settings: VoiceSettings): string {
  const profile = resolveActiveVoiceProfile(settings);
  const protocol = profile?.protocol ?? settings.customProtocol ?? "openai";
  const speed = Math.max(0.5, Math.min(2.0, 1 + settings.ratePercent / 100)).toFixed(2);
  const voice = profile?.remoteVoiceId?.trim() || settings.customVoice.trim();
  const baseUrl = settings.customBaseUrl.trim().replace(/\/+$/, "");
  const model = settings.customModel.trim();
  const refPath = profile?.refAudioPath ?? "";
  return `custom|${protocol}|${baseUrl}|${model}|${voice}|${refPath}|${speed}|${text}`;
}

function synthesizeEdgeTtsDeduplicated(
  text: string,
  settings: VoiceSettings,
): Promise<string> {
  const key = buildEdgeSynthesisKey(text, settings);
  const cached = getSessionCachedAudio(key);
  if (cached) return Promise.resolve(cached);

  const existing = inflightSynthesis.get(key);
  if (existing) return existing;

  const task = invoke<string>("synthesize_edge_tts", {
    text,
    voice: settings.edgeVoice,
    rate: settings.ratePercent,
  })
    .then((dataUrl) => {
      setSessionCachedAudio(key, dataUrl);
      return dataUrl;
    })
    .finally(() => {
      inflightSynthesis.delete(key);
    });
  inflightSynthesis.set(key, task);
  return task;
}

function synthesizeCustomTtsDeduplicated(
  text: string,
  settings: VoiceSettings,
): Promise<string> {
  const key = buildCustomSynthesisKey(text, settings);
  const cached = getSessionCachedAudio(key);
  if (cached) return Promise.resolve(cached);

  const existing = inflightSynthesis.get(key);
  if (existing) return existing;

  const task = synthesizeCustomTtsUrl(text, settings)
    .then((url) => {
      setSessionCachedAudio(key, url);
      return url;
    })
    .finally(() => {
      inflightSynthesis.delete(key);
    });
  inflightSynthesis.set(key, task);
  return task;
}

/**
 * Background pre-cache for zero-latency card transitions.
 * Shares in-flight requests with speakText() so the same segment is never synthesized twice.
 */
export async function precacheSpeech(
  rawText: string,
  settings: VoiceSettings,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const text = cleanSpeechText(rawText, settings.speechLangMode);
  if (!text) return;
  try {
    if (settings.engine === "edge") {
      await synthesizeEdgeTtsDeduplicated(text, settings);
    } else if (settings.engine === "custom" && settings.customBaseUrl.trim()) {
      await synthesizeCustomTtsDeduplicated(text, settings);
    }
  } catch {
    // Silent precache failure; fallback handles playback
  }
}

export interface SpeakTextOptions {
  /** Called the moment audio playback actually begins (ideal hook to prefetch the next segment). */
  onPlaybackStart?: () => void;
}

/**
 * Speaks text using the configured engine with automatic offline Windows SAPI fallback.
 * Strictly single-channel: calling speakText() immediately stops any previous playback
 * and invalidates any earlier in-flight synthesis so two audios can never overlap.
 */
export async function speakText(
  rawText: string,
  settings: VoiceSettings,
  options?: SpeakTextOptions,
): Promise<"edge" | "custom" | "system"> {
  const text = cleanSpeechText(rawText, settings.speechLangMode);
  if (!text) return "system";

  stopAllSpeech();
  const myGen = speechGeneration;
  lastTtsErrorMsg = null;

  if (settings.engine === "edge" && isTauriRuntime()) {
    try {
      const dataUrl = await synthesizeEdgeTtsDeduplicated(text, settings);
      if (myGen !== speechGeneration) return "edge";
      await playAudioUrl(dataUrl, myGen, options?.onPlaybackStart);
      return "edge";
    } catch (err) {
      if (myGen !== speechGeneration) return "edge";
      lastTtsErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  if (settings.engine === "custom" && settings.customBaseUrl.trim()) {
    try {
      const url = await synthesizeCustomTtsDeduplicated(text, settings);
      if (myGen !== speechGeneration) {
        return "custom";
      }
      await playAudioUrl(url, myGen, options?.onPlaybackStart);
      return "custom";
    } catch (err) {
      if (myGen !== speechGeneration) return "custom";
      lastTtsErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  if (myGen !== speechGeneration) return "system";
  await speakWithSystemVoice(
    text,
    settings.ratePercent,
    settings.systemVoiceName,
    myGen,
    options?.onPlaybackStart,
  );
  return "system";
}
