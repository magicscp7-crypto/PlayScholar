use super::{OcrScanResult, RunningWindowProcess};
use tauri::WebviewWindow;

pub fn configure_non_activating_overlay(_window: &WebviewWindow) {}

pub fn get_foreground_executable_with_pid() -> Option<(String, u32)> {
    None
}

pub fn get_foreground_executable_name() -> Option<String> {
    None
}

pub fn list_running_window_processes() -> Vec<RunningWindowProcess> {
    Vec::new()
}

pub fn is_process_alive(_pid: u32) -> bool {
    false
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

pub fn get_foreground_window_title() -> Option<String> {
    None
}

pub fn get_idle_ms() -> u64 {
    0
}

pub fn get_foreground_window_rect() -> Option<(i32, i32, i32, i32)> {
    None
}

pub fn get_window_rect(_window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    None
}

pub fn capture_screen_region_bgra(
    _left: i32,
    _top: i32,
    _width: i32,
    _height: i32,
    _max_w: u32,
    _max_h: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    Err("Screen capture is only supported on Windows".to_string())
}

pub fn run_windows_offline_ocr(
    _bgra: &[u8],
    _width: u32,
    _height: u32,
) -> Result<OcrScanResult, String> {
    Ok(OcrScanResult {
        engine_available: false,
        full_text: String::new(),
        words: Vec::new(),
    })
}
