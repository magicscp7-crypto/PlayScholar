import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./overlay";
import type { GameProfileRecord } from "../types";

export const PROFILES_CHANGED_EVENT = "playscholar://profiles-changed";

export async function listGameProfiles(): Promise<GameProfileRecord[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GameProfileRecord[]>("list_game_profiles");
}

export async function upsertGameProfile(
  profile: GameProfileRecord,
): Promise<GameProfileRecord> {
  return invoke<GameProfileRecord>("upsert_game_profile", { profile });
}

export async function deleteGameProfile(profileId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_game_profile", { profileId });
}

export async function saveOverlayGeometry(profileId: string): Promise<GameProfileRecord> {
  return invoke<GameProfileRecord>("save_overlay_geometry", { profileId });
}

export async function resetBuiltinProfile(profileId: string): Promise<GameProfileRecord> {
  return invoke<GameProfileRecord>("reset_builtin_profile", { profileId });
}

export async function subscribeProfilesChanged(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen(PROFILES_CHANGED_EVENT, () => handler());
}

/**
 * Converts a browser KeyboardEvent into a canonical Tauri global-shortcut string
 * (e.g. "Alt+1", "Numpad1", "Ctrl+Shift+L", "Pause", "Alt+Backquote").
 * Returns null if the user only pressed a modifier key or Escape (cancel).
 */
export function keyboardEventToShortcut(e: KeyboardEvent): string | null {
  const code = e.code;
  if (
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "MetaLeft" ||
    code === "MetaRight" ||
    code === "Escape"
  ) {
    return null;
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  let keyName = "";
  if (/^Digit(\d)$/.test(code)) {
    keyName = code.replace("Digit", "");
  } else if (/^Key([A-Z])$/.test(code)) {
    keyName = code.replace("Key", "");
  } else if (/^Numpad\d$/.test(code)) {
    keyName = code;
  } else if (
    code === "NumpadDecimal" ||
    code === "NumpadSubtract" ||
    code === "NumpadAdd" ||
    code === "NumpadMultiply" ||
    code === "NumpadDivide" ||
    code === "NumpadEnter" ||
    code === "Space" ||
    code === "Backquote" ||
    code === "Pause" ||
    code === "Insert" ||
    code === "Delete" ||
    code === "Home" ||
    code === "End" ||
    code === "PageUp" ||
    code === "PageDown" ||
    /^F([1-9]|1[0-2])$/.test(code)
  ) {
    keyName = code;
  } else if (code === "Minus") {
    keyName = "Minus";
  } else if (code === "Equal") {
    keyName = "Equal";
  } else if (code === "BracketLeft") {
    keyName = "BracketLeft";
  } else if (code === "BracketRight") {
    keyName = "BracketRight";
  } else {
    return null;
  }

  return mods.length > 0 ? `${mods.join("+")}+${keyName}` : keyName;
}
