import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./overlay";

export interface WebDavConfig {
  enabled: boolean;
  endpointUrl: string;
  username: string;
  password: string;
  remoteFilename: string;
  autoPullOnStart: boolean;
  autoPushOnExit: boolean;
  lastSyncedAt: string | null;
}

export interface AnkiConnectConfig {
  url: string;
  apiKey: string;
  lastAnkiDeck: string;
}

export interface SyncSettings {
  webdav: WebDavConfig;
  ankiConnect: AnkiConnectConfig;
}

export interface WebDavTestResult {
  ok: boolean;
  status: number;
  message: string;
}

export interface WebDavPushResult {
  ok: boolean;
  bytesUploaded: number;
  syncedAt: string;
}

export interface WebDavPullResult {
  ok: boolean;
  bytesDownloaded: number;
  safetyBackupPath: string;
  syncedAt: string;
}

export interface AnkiConnectPingResult {
  ok: boolean;
  version: number | null;
  decks: string[];
  error: string | null;
}

export interface AnkiConnectPullResult {
  imported: number;
  updated: number;
  skipped: number;
}

export interface AnkiConnectPushResult {
  added: number;
  skipped: number;
  failed: number;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  webdav: {
    enabled: false,
    endpointUrl: "",
    username: "",
    password: "",
    remoteFilename: "playscholar-sync.zip",
    autoPullOnStart: false,
    autoPushOnExit: false,
    lastSyncedAt: null,
  },
  ankiConnect: {
    url: "http://127.0.0.1:8765",
    apiKey: "",
    lastAnkiDeck: "",
  },
};

export async function getSyncSettings(): Promise<SyncSettings> {
  if (!isTauriRuntime()) {
    return {
      webdav: { ...DEFAULT_SYNC_SETTINGS.webdav },
      ankiConnect: { ...DEFAULT_SYNC_SETTINGS.ankiConnect },
    };
  }
  return invoke<SyncSettings>("get_sync_settings");
}

export async function saveSyncSettings(settings: SyncSettings): Promise<SyncSettings> {
  if (!isTauriRuntime()) return settings;
  return invoke<SyncSettings>("save_sync_settings", { settings });
}

export async function testWebDavConnection(config: WebDavConfig): Promise<WebDavTestResult> {
  if (!isTauriRuntime()) {
    return { ok: false, status: 0, message: "Tauri runtime unavailable" };
  }
  return invoke<WebDavTestResult>("test_webdav_connection", { config });
}

export async function webDavPushBackup(config: WebDavConfig): Promise<WebDavPushResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime unavailable");
  }
  return invoke<WebDavPushResult>("webdav_push_backup", { config });
}

export async function webDavPullBackup(config: WebDavConfig): Promise<WebDavPullResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime unavailable");
  }
  return invoke<WebDavPullResult>("webdav_pull_backup", { config });
}

export async function ankiConnectPing(
  url: string,
  apiKey: string,
): Promise<AnkiConnectPingResult> {
  if (!isTauriRuntime()) {
    return { ok: false, version: null, decks: [], error: "Tauri runtime unavailable" };
  }
  return invoke<AnkiConnectPingResult>("ankiconnect_ping", { url, apiKey });
}

export async function ankiConnectPullDeck(params: {
  url: string;
  apiKey: string;
  ankiDeckName: string;
  targetDeckName: string;
}): Promise<AnkiConnectPullResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime unavailable");
  }
  return invoke<AnkiConnectPullResult>("ankiconnect_pull_deck", {
    url: params.url,
    apiKey: params.apiKey,
    ankiDeckName: params.ankiDeckName,
    targetDeckName: params.targetDeckName,
  });
}

export async function ankiConnectPushDeck(params: {
  url: string;
  apiKey: string;
  deckId: string;
  ankiDeckName: string;
}): Promise<AnkiConnectPushResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime unavailable");
  }
  return invoke<AnkiConnectPushResult>("ankiconnect_push_deck", {
    url: params.url,
    apiKey: params.apiKey,
    deckId: params.deckId,
    ankiDeckName: params.ankiDeckName,
  });
}
