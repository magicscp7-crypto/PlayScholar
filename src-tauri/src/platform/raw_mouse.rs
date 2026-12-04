#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::sync::{Mutex, OnceLock};
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter, Manager};
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::{
        GetRawInputData, RegisterRawInputDevices, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE,
        RAWINPUTHEADER, RIDEV_INPUTSINK, RID_INPUT, RIM_TYPEMOUSE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
        TranslateMessage, HWND_MESSAGE, MSG, RI_MOUSE_BUTTON_4_DOWN, RI_MOUSE_BUTTON_5_DOWN,
        RI_MOUSE_MIDDLE_BUTTON_DOWN, RI_MOUSE_WHEEL, WINDOW_EX_STYLE, WINDOW_STYLE, WM_INPUT,
        WNDCLASSW,
    };

    use crate::hotkeys::HOTKEY_ACTION_EVENT;
    use crate::overlay::{
        set_overlay_click_through, trigger_panic_mode, OverlayRuntimeState, OverlayStore,
    };

    struct DebounceState {
        last_wheel: Instant,
        last_mid: Instant,
        last_xb1: Instant,
        last_xb2: Instant,
    }

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static DEBOUNCE: OnceLock<Mutex<DebounceState>> = OnceLock::new();
    static LAST_MOVE_APM: OnceLock<Mutex<Instant>> = OnceLock::new();

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_INPUT {
            handle_raw_input(HRAWINPUT(lparam.0 as *mut c_void));
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe fn handle_raw_input(hraw: HRAWINPUT) {
        let Some(app) = APP_HANDLE.get() else {
            return;
        };

        let mut size: u32 = 0;
        if GetRawInputData(
            hraw,
            RID_INPUT,
            None,
            &mut size,
            size_of::<RAWINPUTHEADER>() as u32,
        ) != 0
            || size == 0
            || size as usize > size_of::<RAWINPUT>()
        {
            return;
        }

        let mut raw = RAWINPUT::default();
        let read = GetRawInputData(
            hraw,
            RID_INPUT,
            Some(&mut raw as *mut _ as *mut c_void),
            &mut size,
            size_of::<RAWINPUTHEADER>() as u32,
        );
        if read == u32::MAX || raw.header.dwType != RIM_TYPEMOUSE.0 {
            return;
        }

        let mouse = raw.data.mouse;
        let flags = mouse.Anonymous.Anonymous.usButtonFlags as u32;
        if flags != 0 {
            crate::smart_trigger::record_input_activity();
        } else {
            let move_delta = mouse.lLastX.abs().saturating_add(mouse.lLastY.abs());
            if move_delta >= 40 {
                let now = Instant::now();
                let last_move = LAST_MOVE_APM.get_or_init(|| {
                    Mutex::new(now - Duration::from_secs(1))
                });
                if let Ok(mut guard) = last_move.try_lock() {
                    if now.duration_since(*guard) >= Duration::from_millis(150) {
                        *guard = now;
                        drop(guard);
                        crate::smart_trigger::record_input_activity();
                    }
                }
            }
            return;
        }

        let state = {
            let store = app.state::<OverlayStore>();
            let snap = store.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
            snap
        };

        // O(1) fast-path: if overlay is hidden (not panic-hidden) and no Mouse* hotkey is bound,
        // skip all work and avoid flooding WebViews with raw-mouse-debug IPC events during gameplay.
        let hk = &state.active_hotkeys;
        let has_mouse_binding = hk.panic.starts_with("Mouse")
            || hk.toggle_lock.starts_with("Mouse")
            || hk.flip.starts_with("Mouse")
            || hk.prev_option.starts_with("Mouse")
            || hk.next_option.starts_with("Mouse")
            || hk.peek_source.starts_with("Mouse")
            || hk.flag_review.starts_with("Mouse")
            || hk.replay_voice.starts_with("Mouse")
            || hk.undo.starts_with("Mouse")
            || hk.choices.iter().any(|c| c.starts_with("Mouse"));

        if !has_mouse_binding && !state.wheel_mode_enabled && state.mouse_side_mode == "off" {
            return;
        }

        let now = Instant::now();
        let debounce = DEBOUNCE.get_or_init(|| {
            let past = now - Duration::from_secs(1);
            Mutex::new(DebounceState {
                last_wheel: past,
                last_mid: past,
                last_xb1: past,
                last_xb2: past,
            })
        });
        let mut db = debounce.lock().unwrap_or_else(|e| e.into_inner());

        let wheel_token: Option<&'static str> = if (flags & RI_MOUSE_WHEEL) != 0
            && now.duration_since(db.last_wheel) >= Duration::from_millis(90)
        {
            let delta = mouse.Anonymous.Anonymous.usButtonData as i16;
            if delta != 0 {
                db.last_wheel = now;
                Some(if delta > 0 { "MouseWheelUp" } else { "MouseWheelDown" })
            } else {
                None
            }
        } else {
            None
        };

        let mid_down = (flags & RI_MOUSE_MIDDLE_BUTTON_DOWN) != 0
            && now.duration_since(db.last_mid) >= Duration::from_millis(220);
        if mid_down {
            db.last_mid = now;
        }

        let xb1_down = (flags & RI_MOUSE_BUTTON_4_DOWN) != 0
            && now.duration_since(db.last_xb1) >= Duration::from_millis(220);
        if xb1_down {
            db.last_xb1 = now;
        }

        let xb2_down = (flags & RI_MOUSE_BUTTON_5_DOWN) != 0
            && now.duration_since(db.last_xb2) >= Duration::from_millis(220);
        if xb2_down {
            db.last_xb2 = now;
        }
        drop(db);

        if let Some(tok) = wheel_token {
            dispatch_mouse_token(app, &state, tok);
        }
        if mid_down {
            dispatch_mouse_token(app, &state, "MouseMiddle");
        }
        if xb1_down {
            dispatch_mouse_token(app, &state, "MouseX1");
        }
        if xb2_down {
            dispatch_mouse_token(app, &state, "MouseX2");
        }
    }

    fn dispatch_mouse_token(app: &AppHandle, state: &OverlayRuntimeState, token: &str) {
        let hk = &state.active_hotkeys;
        let overlay_active = state.visible && !state.panic_hidden;

        if hk.panic.eq_ignore_ascii_case(token) {
            let store = app.state::<OverlayStore>();
            let _ = trigger_panic_mode(app.clone(), store);
            return;
        }
        if hk.toggle_lock.eq_ignore_ascii_case(token) {
            let store = app.state::<OverlayStore>();
            let currently_locked = store.0.lock().unwrap_or_else(|e| e.into_inner()).click_through;
            let _ = set_overlay_click_through(app.clone(), store, !currently_locked);
            return;
        }
        if !overlay_active {
            return;
        }

        let action: Option<&'static str> = if hk.flip.eq_ignore_ascii_case(token) {
            Some("confirm")
        } else if hk.prev_option.eq_ignore_ascii_case(token) {
            Some("cyclePrev")
        } else if hk.next_option.eq_ignore_ascii_case(token) {
            Some("cycleNext")
        } else if hk.peek_source.eq_ignore_ascii_case(token) {
            Some("peekSource")
        } else if hk.flag_review.eq_ignore_ascii_case(token) {
            Some("flagReview")
        } else if hk.replay_voice.eq_ignore_ascii_case(token) {
            Some("replayVoice")
        } else if hk.undo.eq_ignore_ascii_case(token) {
            Some("undoReview")
        } else if hk.choices[0].eq_ignore_ascii_case(token) {
            Some("choice0")
        } else if hk.choices[1].eq_ignore_ascii_case(token) {
            Some("choice1")
        } else if hk.choices[2].eq_ignore_ascii_case(token) {
            Some("choice2")
        } else if hk.choices[3].eq_ignore_ascii_case(token) {
            Some("choice3")
        } else {
            None
        };

        if let Some(act) = action {
            let _ = app.emit(HOTKEY_ACTION_EVENT, act);
        }
    }

    pub fn spawn_raw_mouse_listener(app: AppHandle) {
        let _ = APP_HANDLE.set(app);
        thread::spawn(|| unsafe {
            let hinstance = GetModuleHandleW(None).unwrap_or_default();
            let class_name = w!("PlayScholarRawMouseSink");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wnd_proc),
                hInstance: hinstance.into(),
                lpszClassName: class_name,
                ..Default::default()
            };
            RegisterClassW(&wc);

            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class_name,
                w!("PlayScholarRawMouseSink"),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                None,
                hinstance,
                None,
            );
            let Ok(hwnd) = hwnd else {
                eprintln!("[PlayScholar] Failed to create raw mouse message window");
                return;
            };

            let rid = RAWINPUTDEVICE {
                usUsagePage: 0x01, // Generic Desktop Controls
                usUsage: 0x02,     // Mouse
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: hwnd,
            };
            if RegisterRawInputDevices(&[rid], size_of::<RAWINPUTDEVICE>() as u32).is_err() {
                eprintln!("[PlayScholar] RegisterRawInputDevices failed");
                return;
            }

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use tauri::AppHandle;
    pub fn spawn_raw_mouse_listener(_app: AppHandle) {}
}

pub use imp::spawn_raw_mouse_listener;
