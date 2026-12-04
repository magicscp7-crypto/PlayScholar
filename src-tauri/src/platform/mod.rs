pub mod gamepad;
pub mod raw_mouse;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(not(target_os = "windows"))]
mod fallback;

use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWordBox {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrScanResult {
    pub engine_available: bool,
    pub full_text: String,
    pub words: Vec<OcrWordBox>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningWindowProcess {
    pub exe_name: String,
    pub window_title: String,
}

/// Applies OS-specific non-activating overlay styles so interacting with
/// PlayScholar never steals keyboard/mouse focus from an active game.
pub fn configure_non_activating_overlay(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    windows::configure_non_activating_overlay(window);

    #[cfg(not(target_os = "windows"))]
    fallback::configure_non_activating_overlay(window);
}

/// Reads the executable filename and PID of the currently focused foreground window
/// using standard OS UI APIs (zero DLL injection, zero process memory reads).
pub fn get_foreground_executable_with_pid() -> Option<(String, u32)> {
    #[cfg(target_os = "windows")]
    {
        windows::get_foreground_executable_with_pid()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_foreground_executable_with_pid()
    }
}

/// Reads the executable filename of the currently focused foreground window
/// using standard OS UI APIs (zero DLL injection, zero process memory reads).
pub fn get_foreground_executable_name() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        windows::get_foreground_executable_name()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_foreground_executable_name()
    }
}

/// Read-only enumeration of visible top-level desktop windows (exe name + window title).
pub fn list_running_window_processes() -> Vec<RunningWindowProcess> {
    #[cfg(target_os = "windows")]
    {
        windows::list_running_window_processes()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::list_running_window_processes()
    }
}

/// Read-only check whether a process ID is still alive.
pub fn is_process_alive(pid: u32) -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_process_alive(pid)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::is_process_alive(pid)
    }
}

pub fn is_alt_key_held() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_alt_key_held()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::is_alt_key_held()
    }
}

pub fn is_cursor_inside_window(window: &WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_cursor_inside_window(window)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::is_cursor_inside_window(window)
    }
}

/// Returns true when the foreground window is elevated (Admin) while PlayScholar is not.
pub fn is_foreground_uipi_blocked() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_foreground_uipi_blocked()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::is_foreground_uipi_blocked()
    }
}

/// Sends a single virtual key tap (e.g. "F5" for Ryujinx pause).
/// MUST ONLY be called when the Policy Engine confirms `safety_tier == "offline_emulator"`.
pub fn send_emulator_key_tap(key_name: &str) -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::send_emulator_key_tap(key_name)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::send_emulator_key_tap(key_name)
    }
}

pub fn is_autostart_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::is_autostart_enabled()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::is_autostart_enabled()
    }
}

pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        windows::set_autostart_enabled(enabled)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::set_autostart_enabled(enabled)
    }
}

pub fn get_foreground_window_title() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        windows::get_foreground_window_title()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_foreground_window_title()
    }
}

pub fn get_idle_ms() -> u64 {
    #[cfg(target_os = "windows")]
    {
        windows::get_idle_ms()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_idle_ms()
    }
}

pub fn get_foreground_window_rect() -> Option<(i32, i32, i32, i32)> {
    #[cfg(target_os = "windows")]
    {
        windows::get_foreground_window_rect()
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_foreground_window_rect()
    }
}

pub fn get_window_rect(window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    #[cfg(target_os = "windows")]
    {
        windows::get_window_rect(window)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::get_window_rect(window)
    }
}

pub fn capture_screen_region_bgra(
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    max_w: u32,
    max_h: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    #[cfg(target_os = "windows")]
    {
        windows::capture_screen_region_bgra(left, top, width, height, max_w, max_h)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::capture_screen_region_bgra(left, top, width, height, max_w, max_h)
    }
}

pub fn run_windows_offline_ocr(
    bgra: &[u8],
    width: u32,
    height: u32,
) -> Result<OcrScanResult, String> {
    #[cfg(target_os = "windows")]
    {
        windows::run_windows_offline_ocr(bgra, width, height)
    }

    #[cfg(not(target_os = "windows"))]
    {
        fallback::run_windows_offline_ocr(bgra, width, height)
    }
}
