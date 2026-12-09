import { describe, expect, it } from "vitest";
import { shouldAutoCheckUpdates, type AppRuntimeInfo } from "./appUpdater";

describe("appUpdater runtime guards", () => {
  it("allows auto update checks only for installed release builds", () => {
    const releaseInstalled: AppRuntimeInfo = {
      version: "1.1.0",
      isDev: false,
      isWorkspaceOrPortable: false,
      canAutoUpdate: true,
      exeDir: "C:/Users/demo/AppData/Local/Programs/PlayScholar",
    };
    expect(shouldAutoCheckUpdates(releaseInstalled)).toBe(true);
  });

  it("blocks auto update checks in dev or workspace/portable directories", () => {
    const devBuild: AppRuntimeInfo = {
      version: "1.1.0",
      isDev: true,
      isWorkspaceOrPortable: false,
      canAutoUpdate: false,
      exeDir: "D:/PlayScholar/src-tauri/target/debug",
    };
    const workspaceExe: AppRuntimeInfo = {
      version: "1.0.4",
      isDev: false,
      isWorkspaceOrPortable: true,
      canAutoUpdate: false,
      exeDir: "D:/PlayScholar",
    };
    expect(shouldAutoCheckUpdates(devBuild)).toBe(false);
    expect(shouldAutoCheckUpdates(workspaceExe)).toBe(false);
  });
});
