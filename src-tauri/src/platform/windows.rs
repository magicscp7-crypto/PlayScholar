use super::{OcrScanResult, OcrWordBox, RunningWindowProcess};
use std::collections::HashMap;
use std::path::Path;
use tauri::WebviewWindow;
use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, BOOL, HANDLE, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    DIB_RGB_COLORS, HALFTONE, SRCCOPY,
};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetExitCodeProcess, OpenProcess, OpenProcessToken,
    QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetLastInputInfo, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD,
    KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, LASTINPUTINFO,
    MAPVK_VK_TO_VSC, VIRTUAL_KEY, VK_BACK, VK_CONTROL, VK_ESCAPE, VK_F1, VK_F10, VK_F11, VK_F12,
    VK_F2, VK_F3, VK_F4, VK_F5, VK_F6, VK_F7, VK_F8, VK_F9, VK_MENU, VK_OEM_3, VK_P, VK_PAUSE,
    VK_RETURN, VK_SHIFT, VK_SPACE, VK_TAB,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetCursorPos, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsWindowVisible, SetWindowLongW, SetWindowPos, GWL_EXSTYLE,
    SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW,
};

/// Permanently keeps `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` on the overlay HWND so that
/// unlocking click-through, hovering, clicking options, or dragging NEVER steals
/// foreground focus from an active game.
pub fn configure_non_activating_overlay(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let hwnd = HWND(raw_hwnd.0 as *mut core::ffi::c_void);
            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
            let target = ex_style | (WS_EX_TOOLWINDOW.0 as i32) | (WS_EX_NOACTIVATE.0 as i32);
            if target != ex_style {
                SetWindowLongW(hwnd, GWL_EXSTYLE, target);
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }
}

unsafe fn is_process_handle_elevated(process_handle: HANDLE) -> bool {
    let mut token = HANDLE::default();
    if OpenProcessToken(process_handle, TOKEN_QUERY, &mut token).is_err() {
        return false;
    }
    let mut elevation = TOKEN_ELEVATION::default();
    let mut return_len = 0u32;
    let ok = GetTokenInformation(
        token,
        TokenElevation,
        Some(&mut elevation as *mut _ as *mut core::ffi::c_void),
        std::mem::size_of::<TOKEN_ELEVATION>() as u32,
        &mut return_len,
    )
    .is_ok();
    let _ = CloseHandle(token);
    ok && elevation.TokenIsElevated != 0
}

pub fn is_current_process_elevated() -> bool {
    unsafe { is_process_handle_elevated(GetCurrentProcess()) }
}

/// Returns true if the currently focused foreground window belongs to an elevated (Admin)
/// process while PlayScholar is running non-elevated (UIPI isolation may block hotkeys/mouse).
pub fn is_foreground_uipi_blocked() -> bool {
    if is_current_process_elevated() {
        return false;
    }
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return false;
        }
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            // Access denied on limited info also indicates a higher-privilege/protected process
            return false;
        };
        let elevated = is_process_handle_elevated(handle);
        let _ = CloseHandle(handle);
        elevated
    }
}

pub fn get_foreground_executable_with_pid() -> Option<(String, u32)> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 1024];
        let mut size = buffer.len() as u32;
        let query_ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buffer.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);

        if !query_ok || size == 0 {
            return None;
        }

        let full_path = String::from_utf16_lossy(&buffer[..size as usize]);
        let exe_name = Path::new(&full_path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())?;
        Some((exe_name, pid))
    }
}

pub fn get_foreground_executable_name() -> Option<String> {
    get_foreground_executable_with_pid().map(|(name, _)| name)
}

fn is_ignored_picker_exe(exe_lower: &str) -> bool {
    matches!(
        exe_lower,
        "playscholar.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "explorer.exe"
            | "applicationframehost.exe"
            | "textinputhost.exe"
            | "lockapp.exe"
            | "systemsettings.exe"
    )
}

unsafe extern "system" fn enum_visible_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }

    let mut title_buf = [0u16; 512];
    let title_len = GetWindowTextW(hwnd, &mut title_buf);
    if title_len <= 0 {
        return BOOL(1);
    }
    let window_title = String::from_utf16_lossy(&title_buf[..title_len as usize])
        .trim()
        .to_string();
    if window_title.is_empty() {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 {
        return BOOL(1);
    }

    let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return BOOL(1);
    };
    let mut path_buf = [0u16; 1024];
    let mut size = path_buf.len() as u32;
    let query_ok = QueryFullProcessImageNameW(
        handle,
        PROCESS_NAME_FORMAT(0),
        PWSTR(path_buf.as_mut_ptr()),
        &mut size,
    )
    .is_ok();
    let _ = CloseHandle(handle);

    if !query_ok || size == 0 {
        return BOOL(1);
    }

    let full_path = String::from_utf16_lossy(&path_buf[..size as usize]);
    let Some(exe_name) = Path::new(&full_path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
    else {
        return BOOL(1);
    };

    let exe_lower = exe_name.to_ascii_lowercase();
    if is_ignored_picker_exe(&exe_lower) {
        return BOOL(1);
    }

    let map = &mut *(lparam.0 as *mut HashMap<String, RunningWindowProcess>);
    match map.get_mut(&exe_lower) {
        Some(existing) => {
            if window_title.len() > existing.window_title.len() {
                existing.window_title = window_title;
            }
        }
        None => {
            map.insert(
                exe_lower,
                RunningWindowProcess {
                    exe_name,
                    window_title,
                },
            );
        }
    }

    BOOL(1)
}

/// Read-only enumeration of visible top-level Windows processes with non-empty window titles,
/// deduplicated by lowercase `.exe` name and sorted alphabetically.
pub fn list_running_window_processes() -> Vec<RunningWindowProcess> {
    let mut map: HashMap<String, RunningWindowProcess> = HashMap::new();
    unsafe {
        let _ = EnumWindows(
            Some(enum_visible_windows_proc),
            LPARAM(&mut map as *mut HashMap<String, RunningWindowProcess> as isize),
        );
    }
    let mut list: Vec<RunningWindowProcess> = map.into_values().collect();
    list.sort_by(|a, b| {
        a.exe_name
            .to_ascii_lowercase()
            .cmp(&b.exe_name.to_ascii_lowercase())
    });
    list
}

/// Read-only check whether a Windows process ID is still running (`STILL_ACTIVE == 259`).
pub fn is_process_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code).is_ok();
        let _ = CloseHandle(handle);
        ok && exit_code == 259
    }
}

/// Returns true while either Left Alt or Right Alt is physically held down.
pub fn is_alt_key_held() -> bool {
    unsafe { (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0 }
}

/// Returns true if the global screen cursor currently sits inside `window`'s screen rectangle.
pub fn is_cursor_inside_window(window: &WebviewWindow) -> bool {
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let hwnd = HWND(raw_hwnd.0 as *mut core::ffi::c_void);
            let mut rect = RECT::default();
            let mut pt = POINT::default();
            if GetWindowRect(hwnd, &mut rect).is_ok() && GetCursorPos(&mut pt).is_ok() {
                return pt.x >= rect.left
                    && pt.x <= rect.right
                    && pt.y >= rect.top
                    && pt.y <= rect.bottom;
            }
        }
    }
    false
}

fn parse_virtual_key(key_name: &str) -> Option<VIRTUAL_KEY> {
    let upper = key_name.trim().to_uppercase();
    match upper.as_str() {
        "ESC" | "ESCAPE" => Some(VK_ESCAPE),
        "F1" => Some(VK_F1),
        "F2" => Some(VK_F2),
        "F3" => Some(VK_F3),
        "F4" => Some(VK_F4),
        "F5" => Some(VK_F5),
        "F6" => Some(VK_F6),
        "F7" => Some(VK_F7),
        "F8" => Some(VK_F8),
        "F9" => Some(VK_F9),
        "F10" => Some(VK_F10),
        "F11" => Some(VK_F11),
        "F12" => Some(VK_F12),
        "PAUSE" => Some(VK_PAUSE),
        "SPACE" => Some(VK_SPACE),
        "TAB" => Some(VK_TAB),
        "ENTER" | "RETURN" => Some(VK_RETURN),
        "BACKSPACE" | "BACK" => Some(VK_BACK),
        "BACKQUOTE" | "`" | "~" => Some(VK_OEM_3),
        "P" => Some(VK_P),
        _ => {
            let bytes = upper.as_bytes();
            if bytes.len() == 1 && (bytes[0].is_ascii_uppercase() || bytes[0].is_ascii_digit()) {
                Some(VIRTUAL_KEY(bytes[0] as u16))
            } else {
                None
            }
        }
    }
}

fn build_key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    let scan = unsafe { MapVirtualKeyW(u32::from(vk.0), MAPVK_VK_TO_VSC) } as u16;
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if vk == VK_PAUSE {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    if key_up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

/// Sends a realistic hardware-scancode key press + 45ms hold + release to the active offline
/// emulator/single-player game window (supports F1-F12, Esc, P, Space, Tab, A-Z, 0-9, and Ctrl/Alt/Shift combos).
pub fn send_emulator_key_tap(key_name: &str) -> bool {
    let parts: Vec<&str> = key_name
        .split('+')
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() {
        return false;
    }

    let mut modifiers: Vec<VIRTUAL_KEY> = Vec::new();
    let main_token = parts[parts.len() - 1];
    for &mod_tok in &parts[..parts.len() - 1] {
        match mod_tok.to_uppercase().as_str() {
            "CTRL" | "CONTROL" => modifiers.push(VK_CONTROL),
            "ALT" => modifiers.push(VK_MENU),
            "SHIFT" => modifiers.push(VK_SHIFT),
            _ => {}
        }
    }

    let Some(main_vk) = parse_virtual_key(main_token) else {
        log::warn!("Unsupported emulator pause key: {key_name}");
        return false;
    };

    let mut down_inputs: Vec<INPUT> = modifiers
        .iter()
        .map(|&m| build_key_input(m, false))
        .collect();
    down_inputs.push(build_key_input(main_vk, false));

    let sent_down = unsafe {
        SendInput(&down_inputs, std::mem::size_of::<INPUT>() as i32) as usize == down_inputs.len()
    };

    // Hold key for 45ms so 30/60fps game engines (DirectInput, SDL2, Unity, Unreal, Ryujinx) sample it reliably.
    std::thread::sleep(std::time::Duration::from_millis(45));

    let mut up_inputs: Vec<INPUT> = vec![build_key_input(main_vk, true)];
    for &m in modifiers.iter().rev() {
        up_inputs.push(build_key_input(m, true));
    }
    let sent_up = unsafe {
        SendInput(&up_inputs, std::mem::size_of::<INPUT>() as i32) as usize == up_inputs.len()
    };

    sent_down && sent_up
}

const AUTOSTART_RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const AUTOSTART_VALUE_NAME: &str = "PlayScholar";

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn is_autostart_enabled() -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };

    let subkey = to_wide_null(AUTOSTART_RUN_SUBKEY);
    let value_name = to_wide_null(AUTOSTART_VALUE_NAME);
    let mut hkey = HKEY::default();
    let opened = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if opened.is_err() {
        return false;
    }
    let mut data_len: u32 = 0;
    let exists = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(value_name.as_ptr()),
            None,
            None,
            None,
            Some(&mut data_len),
        )
        .is_ok()
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    exists && data_len > 0
}

pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };

    let subkey = to_wide_null(AUTOSTART_RUN_SUBKEY);
    let value_name = to_wide_null(AUTOSTART_VALUE_NAME);
    let mut hkey = HKEY::default();
    let opened = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        )
    };
    if let Err(err) = opened.ok() {
        return Err(format!("Failed to open Windows Run registry key: {err}"));
    }

    let result = if enabled {
        let exe = std::env::current_exe().map_err(|e| format!("Cannot resolve exe path: {e}"))?;
        let command = format!("\"{}\" --autostart", exe.display());
        let wide = to_wide_null(&command);
        let bytes = unsafe {
            std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2)
        };
        unsafe {
            RegSetValueExW(
                hkey,
                PCWSTR(value_name.as_ptr()),
                0,
                REG_SZ,
                Some(bytes),
            )
            .ok()
            .map(|_| true)
            .map_err(|e| format!("Failed to write autostart registry value: {e}"))
        }
    } else {
        let _ = unsafe { RegDeleteValueW(hkey, PCWSTR(value_name.as_ptr())) };
        Ok(false)
    };

    unsafe {
        let _ = RegCloseKey(hkey);
    }
    result
}

/// Reads the title text of the currently focused foreground window.
pub fn get_foreground_window_title() -> Option<String> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, &mut buf);
        if len <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Returns milliseconds elapsed since the last global keyboard or mouse input event.
pub fn get_idle_ms() -> u64 {
    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if !GetLastInputInfo(&mut lii).as_bool() {
            return 0;
        }
        let now32 = (GetTickCount64() & 0xFFFF_FFFF) as u32;
        now32.wrapping_sub(lii.dwTime) as u64
    }
}

/// Returns the screen bounding rectangle `(left, top, right, bottom)` of the foreground window.
pub fn get_foreground_window_rect() -> Option<(i32, i32, i32, i32)> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_ok()
            && rect.right > rect.left
            && rect.bottom > rect.top
        {
            Some((rect.left, rect.top, rect.right, rect.bottom))
        } else {
            None
        }
    }
}

/// Returns the screen bounding rectangle `(left, top, right, bottom)` of a Tauri WebviewWindow.
pub fn get_window_rect(window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    let raw_hwnd = window.hwnd().ok()?;
    unsafe {
        let hwnd = HWND(raw_hwnd.0 as *mut core::ffi::c_void);
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_ok()
            && rect.right > rect.left
            && rect.bottom > rect.top
        {
            Some((rect.left, rect.top, rect.right, rect.bottom))
        } else {
            None
        }
    }
}

/// Read-only GDI screen region capture returning top-down 32-bit BGRA pixels.
/// Downscales proportionally if the source exceeds `max_w` or `max_h`.
pub fn capture_screen_region_bgra(
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    max_w: u32,
    max_h: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    if width <= 0 || height <= 0 {
        return Err("Invalid capture dimensions".to_string());
    }
    let src_w = width as u32;
    let src_h = height as u32;
    let max_w = max_w.max(1);
    let max_h = max_h.max(1);

    let scale = (max_w as f64 / src_w as f64)
        .min(max_h as f64 / src_h as f64)
        .min(1.0);
    let out_w = ((src_w as f64 * scale).round() as u32).max(1);
    let out_h = ((src_h as f64 * scale).round() as u32).max(1);

    unsafe {
        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return Err("GetDC(None) failed".to_string());
        }

        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_invalid() {
            let _ = ReleaseDC(None, screen_dc);
            return Err("CreateCompatibleDC failed".to_string());
        }

        let bmp = CreateCompatibleBitmap(screen_dc, out_w as i32, out_h as i32);
        if bmp.is_invalid() {
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(None, screen_dc);
            return Err("CreateCompatibleBitmap failed".to_string());
        }

        let old_obj = SelectObject(mem_dc, bmp);

        let blit_ok = if out_w == src_w && out_h == src_h {
            BitBlt(
                mem_dc,
                0,
                0,
                out_w as i32,
                out_h as i32,
                screen_dc,
                left,
                top,
                SRCCOPY,
            )
            .is_ok()
        } else {
            let _ = SetStretchBltMode(mem_dc, HALFTONE);
            StretchBlt(
                mem_dc,
                0,
                0,
                out_w as i32,
                out_h as i32,
                screen_dc,
                left,
                top,
                width,
                height,
                SRCCOPY,
            )
            .as_bool()
        };

        let result = if !blit_ok {
            Err("GDI BitBlt/StretchBlt failed".to_string())
        } else {
            let mut bmi = BITMAPINFO::default();
            bmi.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: out_w as i32,
                biHeight: -(out_h as i32), // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            };

            let byte_len = (out_w as usize)
                .checked_mul(out_h as usize)
                .and_then(|px| px.checked_mul(4))
                .ok_or_else(|| "Capture buffer size overflow".to_string())?;
            let mut pixels = vec![0u8; byte_len];

            let lines = GetDIBits(
                mem_dc,
                bmp,
                0,
                out_h,
                Some(pixels.as_mut_ptr() as *mut core::ffi::c_void),
                &mut bmi,
                DIB_RGB_COLORS,
            );
            if lines == 0 {
                Err("GetDIBits failed".to_string())
            } else {
                Ok((pixels, out_w, out_h))
            }
        };

        let _ = SelectObject(mem_dc, old_obj);
        let _ = DeleteObject(bmp);
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);

        result
    }
}

/// Runs Windows built-in offline WinRT OCR (`Windows.Media.Ocr.OcrEngine`) on a 32-bit BGRA buffer.
/// Gracefully returns `engine_available: false` if no Windows OCR language pack is installed.
pub fn run_windows_offline_ocr(
    bgra: &[u8],
    width: u32,
    height: u32,
) -> Result<OcrScanResult, String> {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    let expected_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .unwrap_or(0);
    if width == 0 || height == 0 || bgra.len() < expected_len {
        return Err("Invalid BGRA buffer for OCR".to_string());
    }

    let engine = match OcrEngine::TryCreateFromUserProfileLanguages() {
        Ok(e) => e,
        Err(_) => {
            return Ok(OcrScanResult {
                engine_available: false,
                full_text: String::new(),
                words: Vec::new(),
            });
        }
    };

    let writer = DataWriter::new().map_err(|e| format!("DataWriter::new failed: {e}"))?;
    writer
        .WriteBytes(&bgra[..expected_len])
        .map_err(|e| format!("DataWriter::WriteBytes failed: {e}"))?;
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("DataWriter::DetachBuffer failed: {e}"))?;

    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        width as i32,
        height as i32,
    )
    .map_err(|e| format!("SoftwareBitmap::CreateCopyFromBuffer failed: {e}"))?;

    let ocr_result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OcrEngine::RecognizeAsync failed: {e}"))?
        .get()
        .map_err(|e| format!("OcrEngine::RecognizeAsync::get failed: {e}"))?;

    let full_text = ocr_result
        .Text()
        .map(|s| s.to_string_lossy())
        .unwrap_or_default();

    let mut words = Vec::new();
    let wf = width as f32;
    let hf = height as f32;
    if let Ok(lines) = ocr_result.Lines() {
        for line in lines {
            if let Ok(line_words) = line.Words() {
                for word in line_words {
                    if let (Ok(w_text), Ok(rect)) = (word.Text(), word.BoundingRect()) {
                        words.push(OcrWordBox {
                            text: w_text.to_string_lossy(),
                            x: (rect.X / wf).clamp(0.0, 1.0),
                            y: (rect.Y / hf).clamp(0.0, 1.0),
                            w: (rect.Width / wf).clamp(0.0, 1.0),
                            h: (rect.Height / hf).clamp(0.0, 1.0),
                        });
                    }
                }
            }
        }
    }

    Ok(OcrScanResult {
        engine_available: true,
        full_text,
        words,
    })
}
