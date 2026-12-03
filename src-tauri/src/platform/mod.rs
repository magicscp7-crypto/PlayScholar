pub mod gamepad;
pub mod raw_mouse;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(not(target_os = "windows"))]
mod fallback;

use tauri::WebviewWindow;

/// Applies OS-specific non-activating overlay styles so interacting with
/// PlayScholar never steals keyboard/mouse focus from an active game.
pub fn configure_non_activating_overlay(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    windows::configure_non_activating_overlay(window);

    #[cfg(not(target_os = "windows"))]
    fallback::configure_non_activating_overlay(window);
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
