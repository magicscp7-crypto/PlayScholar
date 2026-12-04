import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";

export const SMART_TRIGGER_STATUS_EVENT = "playscholar://smart-trigger-status";
export const SMART_TRIGGER_HUSH_EVENT = "playscholar://smart-trigger-hush";

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VisualFingerprint {
  id: string;
  name: string;
  dhash: number;
  meanLuma: number;
  meanSat: number;
  roi: NormalizedRect | null;
}

export interface SmartTriggerProfileConfig {
  enabled: boolean;
  ocrEnabled: boolean;
  ocrKeywords: string[];
  ocrExcludeKeywords: string[];
  ocrIntervalMs: number;
  ocrConfirmFrames: number;
  ocrRoi: NormalizedRect | null;
  ocrFollowEnabled: boolean;
  visualEnabled: boolean;
  visualSamples: VisualFingerprint[];
  apmGuardEnabled: boolean;
  apmThreshold: number;
  apmCooldownSec: number;
  titleEnabled: boolean;
  titleWakeKeywords: string[];
  titleHideKeywords: string[];
  idleEnabled: boolean;
  idleSeconds: number;
}

export interface SmartTriggerSettings {
  profiles: Record<string, SmartTriggerProfileConfig>;
}

export interface SmartTriggerStatus {
  enabled: boolean;
  apm: number;
  hushedByApm: boolean;
  matchedSource: string | null;
  matchedKeyword: string | null;
  lastOcrSnippet: string;
  windowTitle: string;
  idleMs: number;
  autoShown: boolean;
  followActive: boolean;
}

export interface OcrTestResult {
  engineAvailable: boolean;
  fullText: string;
  matchedKeyword: string | null;
  matchedRect: NormalizedRect | null;
  windowTitle: string;
  foregroundExe: string | null;
  latencyMs: number;
}

export function createDefaultSmartTriggerProfileConfig(): SmartTriggerProfileConfig {
  return {
    enabled: false,
    ocrEnabled: true,
    ocrKeywords: [
      "正在匹配",
      "匹配中",
      "预计时间",
      "寻找对局",
      "对手回合",
      "等待复活",
      "Loading",
    ],
    ocrExcludeKeywords: [],
    ocrIntervalMs: 1800,
    ocrConfirmFrames: 2,
    ocrRoi: null,
    ocrFollowEnabled: true,
    visualEnabled: false,
    visualSamples: [],
    apmGuardEnabled: true,
    apmThreshold: 90,
    apmCooldownSec: 6,
    titleEnabled: false,
    titleWakeKeywords: [],
    titleHideKeywords: [],
    idleEnabled: false,
    idleSeconds: 4,
  };
}

export const OCR_KEYWORD_PRESETS: Record<
  "identity5_queue" | "turn_based" | "loading_respawn",
  string[]
> = {
  identity5_queue: ["正在匹配", "匹配中", "预计时间", "寻找对局", "等待玩家", "匹配成功"],
  turn_based: ["对手回合", "敌方回合", "Enemy Turn", "Opponent's Turn", "等待对手"],
  loading_respawn: ["Loading", "加载中", "载入中", "等待复活", "正在复活", "Respawning"],
};

export async function getSmartTriggerSettings(): Promise<SmartTriggerSettings> {
  if (!isTauriRuntime()) return { profiles: {} };
  return invoke<SmartTriggerSettings>("get_smart_trigger_settings");
}

export async function saveSmartTriggerSettings(
  settings: SmartTriggerSettings,
): Promise<SmartTriggerSettings> {
  if (!isTauriRuntime()) return settings;
  return invoke<SmartTriggerSettings>("save_smart_trigger_settings", { settings });
}

export async function testSmartTriggerOcr(params?: {
  profileId?: string;
  config?: SmartTriggerProfileConfig;
}): Promise<OcrTestResult> {
  if (!isTauriRuntime()) {
    return {
      engineAvailable: false,
      fullText: "",
      matchedKeyword: null,
      matchedRect: null,
      windowTitle: "",
      foregroundExe: null,
      latencyMs: 0,
    };
  }
  return invoke<OcrTestResult>("test_smart_trigger_ocr", {
    profileId: params?.profileId ?? null,
    config: params?.config ?? null,
  });
}

export async function captureVisualFingerprint(
  name: string,
  roi: NormalizedRect | null = null,
): Promise<VisualFingerprint> {
  if (!isTauriRuntime()) {
    return {
      id: `vf_${Date.now()}`,
      name,
      dhash: 0,
      meanLuma: 0,
      meanSat: 0,
      roi,
    };
  }
  return invoke<VisualFingerprint>("capture_visual_fingerprint", { name, roi });
}

export async function subscribeSmartTriggerStatus(
  handler: (status: SmartTriggerStatus) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SmartTriggerStatus>(SMART_TRIGGER_STATUS_EVENT, (event) => {
    handler(event.payload);
  });
}

export async function subscribeSmartTriggerHush(
  handler: (hushed: boolean) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<boolean>(SMART_TRIGGER_HUSH_EVENT, (event) => {
    handler(Boolean(event.payload));
  });
}
