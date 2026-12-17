import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./overlay";

// WebViews can finish loading while Rust is still migrating the database.
export async function whenReady() {
  if (!isTauriRuntime()) return;
  while ((await invoke<boolean>("startup_ready")) === false) {
    await new Promise((resolve) => window.setTimeout(resolve, 50));
  }
}
