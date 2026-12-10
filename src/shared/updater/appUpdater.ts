import { invoke } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriRuntime } from "../ipc/overlay";

declare const __APP_VERSION__: string | undefined;

const SKIPPED_VERSION_KEY = "playscholar_skipped_update_version";

export interface AppRuntimeInfo {
  version: string;
  isDev: boolean;
  isWorkspaceOrPortable: boolean;
  canAutoUpdate: boolean;
  exeDir: string;
}

export interface AvailableUpdateInfo {
  currentVersion: string;
  version: string;
  date?: string;
  body?: string;
  update: Update;
}

export interface UpdateDownloadProgress {
  stage: "downloading" | "installing";
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export function getFallbackAppVersion(): string {
  try {
    if (typeof __APP_VERSION__ === "string" && __APP_VERSION__.trim()) {
      return __APP_VERSION__.trim();
    }
  } catch {
    // Ignore undefined define in vitest
  }
  return "1.2.2";
}

let cachedRuntimeInfo: AppRuntimeInfo | null = null;

export async function getAppRuntimeInfo(): Promise<AppRuntimeInfo> {
  if (cachedRuntimeInfo) return cachedRuntimeInfo;
  const fallbackVersion = getFallbackAppVersion();
  const viteDev = Boolean(import.meta.env?.DEV);

  if (!isTauriRuntime()) {
    cachedRuntimeInfo = {
      version: fallbackVersion,
      isDev: viteDev,
      isWorkspaceOrPortable: true,
      canAutoUpdate: false,
      exeDir: "",
    };
    return cachedRuntimeInfo;
  }

  try {
    const info = await invoke<AppRuntimeInfo>("get_app_runtime_info");
    const isDev = Boolean(info.isDev || viteDev);
    const isWorkspaceOrPortable = Boolean(info.isWorkspaceOrPortable);
    cachedRuntimeInfo = {
      version: info.version || fallbackVersion,
      isDev,
      isWorkspaceOrPortable,
      canAutoUpdate: Boolean(info.canAutoUpdate) && !isDev && !isWorkspaceOrPortable,
      exeDir: info.exeDir || "",
    };
    return cachedRuntimeInfo;
  } catch {
    cachedRuntimeInfo = {
      version: fallbackVersion,
      isDev: viteDev,
      isWorkspaceOrPortable: viteDev,
      canAutoUpdate: !viteDev,
      exeDir: "",
    };
    return cachedRuntimeInfo;
  }
}

export function resetCachedRuntimeInfoForTest(): void {
  cachedRuntimeInfo = null;
}

export function shouldAutoCheckUpdates(info: AppRuntimeInfo): boolean {
  return !info.isDev && !info.isWorkspaceOrPortable && info.canAutoUpdate;
}

export function getSkippedUpdateVersion(): string | null {
  try {
    return localStorage.getItem(SKIPPED_VERSION_KEY);
  } catch {
    return null;
  }
}

export function setSkippedUpdateVersion(version: string): void {
  try {
    localStorage.setItem(SKIPPED_VERSION_KEY, version);
  } catch {
    // Ignore storage errors
  }
}

export async function checkForAppUpdate(options?: {
  allowInDevOrWorkspace?: boolean;
}): Promise<AvailableUpdateInfo | null> {
  if (!isTauriRuntime()) return null;
  const runtime = await getAppRuntimeInfo();
  if (!options?.allowInDevOrWorkspace && !shouldAutoCheckUpdates(runtime)) {
    return null;
  }
  const update = await check();
  if (!update) return null;
  return {
    currentVersion: update.currentVersion,
    version: update.version,
    date: update.date,
    body: update.body,
    update,
  };
}

export async function installAppUpdate(
  update: Update,
  onProgress?: (progress: UpdateDownloadProgress) => void,
): Promise<void> {
  let downloadedBytes = 0;
  let totalBytes: number | null = null;

  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      totalBytes = event.data.contentLength ?? null;
      downloadedBytes = 0;
      onProgress?.({
        stage: "downloading",
        downloadedBytes,
        totalBytes,
        percent: totalBytes ? 0 : null,
      });
    } else if (event.event === "Progress") {
      downloadedBytes += event.data.chunkLength;
      const percent =
        totalBytes && totalBytes > 0
          ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
          : null;
      onProgress?.({
        stage: "downloading",
        downloadedBytes,
        totalBytes,
        percent,
      });
    } else if (event.event === "Finished") {
      onProgress?.({
        stage: "installing",
        downloadedBytes,
        totalBytes,
        percent: 100,
      });
    }
  });

  await relaunch();
}
