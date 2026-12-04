import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";

export const AUDIO_DUCK_EVENT = "playscholar://audio-duck";

export interface AudioDuckingConfig {
  enabled: boolean;
  threshold: number;
  duckedVolume: number;
  restoreDelayMs: number;
}

export interface AudioDuckPayload {
  ducked: boolean;
  volume: number;
  peak: number;
}

export const DEFAULT_AUDIO_DUCKING_CONFIG: AudioDuckingConfig = {
  enabled: false,
  threshold: 0.15,
  duckedVolume: 0.2,
  restoreDelayMs: 1600,
};

export async function getAudioDuckingConfig(): Promise<AudioDuckingConfig> {
  if (!isTauriRuntime()) return { ...DEFAULT_AUDIO_DUCKING_CONFIG };
  return invoke<AudioDuckingConfig>("get_audio_ducking_config");
}

export async function saveAudioDuckingConfig(
  config: AudioDuckingConfig,
): Promise<AudioDuckingConfig> {
  if (!isTauriRuntime()) return config;
  return invoke<AudioDuckingConfig>("save_audio_ducking_config", { config });
}

export async function subscribeAudioDuck(
  handler: (payload: AudioDuckPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<AudioDuckPayload>(AUDIO_DUCK_EVENT, (event) => {
    handler(event.payload);
  });
}
