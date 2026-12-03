use tauri::WebviewWindow;

pub fn configure_non_activating_overlay(_window: &WebviewWindow) {}

pub fn get_foreground_executable_name() -> Option<String> {
    None
}

pub fn is_alt_key_held() -> bool {
    false
}

pub fn is_cursor_inside_window(_window: &WebviewWindow) -> bool {
    false
}

pub fn is_foreground_uipi_blocked() -> bool {
    false
}

pub fn send_emulator_key_tap(_key_name: &str) -> bool {
    false
}

pub fn is_autostart_enabled() -> bool {
    false
}

pub fn set_autostart_enabled(_enabled: bool) -> Result<bool, String> {
    Ok(false)
}
