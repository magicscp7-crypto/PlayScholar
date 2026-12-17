#[cfg(target_os = "windows")]
mod imp {
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter, Manager};
    use windows::Win32::UI::Input::XboxController::{
        XInputGetState, XInputSetState, XINPUT_GAMEPAD_A, XINPUT_GAMEPAD_B, XINPUT_GAMEPAD_BACK,
        XINPUT_GAMEPAD_DPAD_DOWN, XINPUT_GAMEPAD_DPAD_LEFT, XINPUT_GAMEPAD_DPAD_RIGHT,
        XINPUT_GAMEPAD_DPAD_UP, XINPUT_GAMEPAD_LEFT_SHOULDER, XINPUT_GAMEPAD_LEFT_THUMB,
        XINPUT_GAMEPAD_RIGHT_SHOULDER, XINPUT_GAMEPAD_RIGHT_THUMB, XINPUT_GAMEPAD_START,
        XINPUT_GAMEPAD_X, XINPUT_GAMEPAD_Y, XINPUT_STATE, XINPUT_VIBRATION,
    };

    use crate::hotkeys::HOTKEY_ACTION_EVENT;
    use crate::overlay::{
        emit_overlay_state, send_emulator_pause_if_foreground, set_overlay_visible,
        trigger_panic_mode, OverlayRuntimeState, OverlayStore,
    };
    use crate::platform;
    use crate::session_feedback::FeedbackStore;

    /// Triggers a crisp, non-blocking XInput micro-rumble pulse on connected slots `0..4`,
    /// always resetting both motors back to `(0, 0)` when done.
    pub fn trigger_rumble(kind: &str) {
        let steps: &'static [(u16, u16, u64)] = match kind {
            "enter" => &[(12_000, 4_000, 60)],
            "combo" => &[(0, 20_000, 45), (0, 0, 45), (0, 20_000, 45)],
            "correct" => &[(0, 14_000, 45)],
            "wrong" => &[(22_000, 0, 90)],
            _ => return,
        };

        thread::spawn(move || {
            let mut connected_slots = Vec::with_capacity(4);
            for user_idx in 0..4u32 {
                let mut state = XINPUT_STATE::default();
                if unsafe { XInputGetState(user_idx, &mut state) } == 0 {
                    connected_slots.push(user_idx);
                }
            }
            if connected_slots.is_empty() {
                return;
            }

            for &(low, high, ms) in steps {
                let vib = XINPUT_VIBRATION {
                    wLeftMotorSpeed: low,
                    wRightMotorSpeed: high,
                };
                for &slot in &connected_slots {
                    unsafe {
                        let _ = XInputSetState(slot, &vib);
                    }
                }
                thread::sleep(Duration::from_millis(ms));
            }

            let zero = XINPUT_VIBRATION {
                wLeftMotorSpeed: 0,
                wRightMotorSpeed: 0,
            };
            for &slot in &connected_slots {
                unsafe {
                    let _ = XInputSetState(slot, &zero);
                }
            }
        });
    }

    pub const GAMEPAD_DEBUG_EVENT: &str = "playscholar://gamepad-debug";
    pub const GAMEPAD_RAW_TOKEN_EVENT: &str = "playscholar://gamepad-raw-token";

    const BUTTON_LT: u32 = 1 << 16;
    const BUTTON_RT: u32 = 1 << 17;
    const TRIGGER_THRESHOLD: u8 = 120;

    struct MergedXInputState {
        buttons: u32,
        stick_x: i16,
        stick_y: i16,
    }

    const STICK_ACTIVE_THRESHOLD: i16 = 13_500;
    const STICK_RELEASE_THRESHOLD: i16 = 7_500;

    fn token_bit_table() -> [(u32, &'static str); 16] {
        [
            (u32::from(XINPUT_GAMEPAD_LEFT_SHOULDER.0), "LB"),
            (u32::from(XINPUT_GAMEPAD_RIGHT_SHOULDER.0), "RB"),
            (BUTTON_LT, "LT"),
            (BUTTON_RT, "RT"),
            (u32::from(XINPUT_GAMEPAD_BACK.0), "Back"),
            (u32::from(XINPUT_GAMEPAD_START.0), "Start"),
            (u32::from(XINPUT_GAMEPAD_LEFT_THUMB.0), "LS"),
            (u32::from(XINPUT_GAMEPAD_RIGHT_THUMB.0), "RS"),
            (u32::from(XINPUT_GAMEPAD_A.0), "A"),
            (u32::from(XINPUT_GAMEPAD_B.0), "B"),
            (u32::from(XINPUT_GAMEPAD_X.0), "X"),
            (u32::from(XINPUT_GAMEPAD_Y.0), "Y"),
            (u32::from(XINPUT_GAMEPAD_DPAD_UP.0), "DPadUp"),
            (u32::from(XINPUT_GAMEPAD_DPAD_DOWN.0), "DPadDown"),
            (u32::from(XINPUT_GAMEPAD_DPAD_LEFT.0), "DPadLeft"),
            (u32::from(XINPUT_GAMEPAD_DPAD_RIGHT.0), "DPadRight"),
        ]
    }

    fn parse_gamepad_token(token: &str) -> u32 {
        let mut mask: u32 = 0;
        for part in token.split('+') {
            let p = part.trim();
            if p.is_empty() {
                continue;
            }
            for (bit, name) in token_bit_table() {
                if p.eq_ignore_ascii_case(name) {
                    mask |= bit;
                    break;
                }
            }
        }
        mask
    }

    fn format_mask_to_token(mask: u32) -> String {
        let mut parts = Vec::new();
        for (bit, name) in token_bit_table() {
            if (mask & bit) != 0 {
                parts.push(name);
            }
        }
        parts.join("+")
    }

    /// Reads merged buttons (including LT/RT virtual bits) and dominant vertical thumbstick axis
    /// across XInput slots 0..4 while cooling down disconnected slots for 2,000ms.
    fn read_merged_xinput_state(
        slot_cooldowns: &mut [Option<Instant>; 4],
        now: Instant,
    ) -> Option<MergedXInputState> {
        let mut connected = false;
        let mut merged_buttons: u32 = 0;
        let mut best_stick_x: i16 = 0;
        let mut best_stick_y: i16 = 0;
        for user_idx in 0..4usize {
            if let Some(until) = slot_cooldowns[user_idx] {
                if now < until {
                    continue;
                }
            }
            let mut state = XINPUT_STATE::default();
            let res = unsafe { XInputGetState(user_idx as u32, &mut state) };
            if res == 0 {
                slot_cooldowns[user_idx] = None;
                connected = true;
                merged_buttons |= u32::from(state.Gamepad.wButtons.0);
                if state.Gamepad.bLeftTrigger >= TRIGGER_THRESHOLD {
                    merged_buttons |= BUTTON_LT;
                }
                if state.Gamepad.bRightTrigger >= TRIGGER_THRESHOLD {
                    merged_buttons |= BUTTON_RT;
                }
                if state.Gamepad.sThumbLX.saturating_abs() > best_stick_x.saturating_abs() {
                    best_stick_x = state.Gamepad.sThumbLX;
                }
                if state.Gamepad.sThumbLY.saturating_abs() > best_stick_y.saturating_abs() {
                    best_stick_y = state.Gamepad.sThumbLY;
                }
            } else {
                slot_cooldowns[user_idx] = Some(now + Duration::from_secs(2));
            }
        }
        if connected {
            Some(MergedXInputState {
                buttons: merged_buttons,
                stick_x: best_stick_x,
                stick_y: best_stick_y,
            })
        } else {
            None
        }
    }

    fn is_foreground_emulator(state: &OverlayRuntimeState) -> bool {
        if state.active_safety_tier != "offline_emulator" {
            return false;
        }
        let Some(fg_exe) = platform::get_foreground_executable_name() else {
            return false;
        };
        state
            .active_process_names
            .iter()
            .any(|p| p.trim().eq_ignore_ascii_case(&fg_exe))
    }

    fn describe_pressed_buttons(rising: u32) -> Option<String> {
        let tok = format_mask_to_token(rising);
        if tok.is_empty() {
            None
        } else {
            Some(tok)
        }
    }

    fn binding_triggered(
        binding_mask: u32,
        buttons: u32,
        rising: u32,
        falling: u32,
        chord_mask: u32,
        chord_consumed_mask: &mut u32,
    ) -> bool {
        if binding_mask == 0 {
            return false;
        }
        if binding_mask.count_ones() > 1 {
            return (buttons & binding_mask) == binding_mask && (rising & binding_mask) != 0;
        }
        // Single button that participates in a multi-button study chord triggers on release
        if chord_mask.count_ones() > 1 && (chord_mask & binding_mask) != 0 {
            if (falling & binding_mask) != 0 {
                if (*chord_consumed_mask & binding_mask) != 0 {
                    *chord_consumed_mask &= !binding_mask;
                    return false;
                }
                return true;
            }
            return false;
        }
        (rising & binding_mask) != 0
    }

    /// Spawns a lightweight ~60Hz background XInput listener (zero C/SDL dependencies)
    /// plus a periodic emulator auto-pause scheduler.
    ///
    /// Dual-mode for offline emulators:
    /// 1. Real-time D-Pad mode (no pause): D-Pad ↑/↓ cycles options, → confirms/advances, ← replays voice.
    /// 2. Study / Pause mode: triggered either manually via chord (LB+RB / Back+Start) or
    ///    automatically every `auto_pause_interval_sec` of active emulator gameplay; auto-resumes
    ///    once `auto_pause_card_quota` cards are reviewed.
    pub fn spawn_gamepad_listener(app: AppHandle) {
        thread::spawn(move || {
            let mut prev_buttons: u32 = 0;
            let mut chord_latched = false;
            let mut panic_latched = false;
            let mut chord_consumed_mask: u32 = 0;
            let mut last_action_at = Instant::now() - Duration::from_secs(1);

            // Analog stick vertical navigation state (with deadzone + smooth auto-repeat)
            let mut stick_dir: i8 = 0; // 1 = up (prev), -1 = down (next), 0 = neutral
            let mut stick_last_fire = Instant::now() - Duration::from_secs(1);
            let mut stick_repeating = false;

            // Periodic auto-pause tracking state
            let mut last_tick = Instant::now();
            let mut last_fg_check = Instant::now() - Duration::from_secs(1);
            let mut cached_fg_matches = false;
            let mut was_fg_matches = false;
            let mut accumulated_play_ms: u64 = 0;
            let mut last_profile_id = String::new();
            let mut last_interval_sec: u32 = 0;
            let mut slot_cooldowns: [Option<Instant>; 4] = [None; 4];

            loop {
                let state = {
                    let store = app.state::<OverlayStore>();
                    let snap = store.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    snap
                };

                let needs_active_poll = state.gamepad_enabled
                    || (state.active_safety_tier == "offline_emulator"
                        && state.auto_pause_interval_sec > 0);
                thread::sleep(Duration::from_millis(if needs_active_poll { 16 } else { 200 }));
                let now = Instant::now();
                let dt_ms = now.duration_since(last_tick).as_millis() as u64;
                last_tick = now;

                if !needs_active_poll {
                    prev_buttons = 0;
                    continue;
                }

                // --- Periodic Auto-Pause Scheduler (runs even if controller momentarily sleeps) ---
                if state.active_profile_id != last_profile_id
                    || state.auto_pause_interval_sec != last_interval_sec
                {
                    accumulated_play_ms = 0;
                    was_fg_matches = false;
                    last_profile_id = state.active_profile_id.clone();
                    last_interval_sec = state.auto_pause_interval_sec;
                }

                if state.active_safety_tier == "offline_emulator"
                    && state.auto_pause_interval_sec > 0
                {
                    if now.duration_since(last_fg_check) >= Duration::from_millis(500) {
                        last_fg_check = now;
                        cached_fg_matches = is_foreground_emulator(&state);
                    }

                    if !state.gamepad_study_mode && !state.panic_hidden && cached_fg_matches {
                        // In offline single-player/emulator mode, keep overlay hidden during gameplay
                        // while the background countdown continues until the timer expires.
                        if !was_fg_matches && !state.dpad_realtime_enabled && state.visible {
                            let store = app.state::<OverlayStore>();
                            let _ = set_overlay_visible(app.clone(), store, false);
                        }
                        was_fg_matches = true;

                        accumulated_play_ms = accumulated_play_ms.saturating_add(dt_ms);
                        let target_ms = u64::from(state.auto_pause_interval_sec) * 1000;

                        if accumulated_play_ms >= target_ms {
                            accumulated_play_ms = 0;
                            if state.policy.rest>0&&state.rounds>=state.policy.rest{
                                app.state::<OverlayStore>().0.lock().unwrap().rounds=0;continue;
                            }
                            let exe=crate::platform::get_foreground_executable_with_pid();
                            let paused = send_emulator_pause_if_foreground(&state);
                            let updated = {
                                let store = app.state::<OverlayStore>();
                                let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                                guard.gamepad_study_mode = true;
                                guard.auto_pause_remaining_cards =
                                    guard.auto_pause_card_quota.max(1);
                                guard.auto_pause_countdown_sec = None;
                                guard.emulator_paused_by_us = paused;
                                guard.paused_exe=exe;
                                guard.gate=crate::db::todos::gate(&app,&guard,"pause");
                                guard.clone()
                            };
                            emit_overlay_state(&app, &updated);

                            if !updated.visible || updated.panic_hidden {
                                let store = app.state::<OverlayStore>();
                                let _ = set_overlay_visible(app.clone(), store, true);
                            }

                            let _ = app.emit(
                                GAMEPAD_DEBUG_EVENT,
                                "定时暂停触发：答完自动恢复模拟器",
                            );
                        } else {
                            let remaining_sec =
                                ((target_ms - accumulated_play_ms + 999) / 1000) as u32;
                            if state.auto_pause_countdown_sec != Some(remaining_sec) {
                                let store = app.state::<OverlayStore>();
                                let updated = {
                                    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                                    guard.auto_pause_countdown_sec = Some(remaining_sec);
                                    guard.clone()
                                };
                                emit_overlay_state(&app, &updated);
                            }
                        }
                    } else if state.gamepad_study_mode {
                        accumulated_play_ms = 0;
                        if state.auto_pause_countdown_sec.is_some() {
                            let store = app.state::<OverlayStore>();
                            let updated = {
                                let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                                guard.auto_pause_countdown_sec = None;
                                guard.clone()
                            };
                            emit_overlay_state(&app, &updated);
                        }
                    } else if !cached_fg_matches {
                        was_fg_matches = false;
                    }
                } else if state.auto_pause_countdown_sec.is_some() {
                    accumulated_play_ms = 0;
                    let store = app.state::<OverlayStore>();
                    let updated = {
                        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                        guard.auto_pause_countdown_sec = None;
                        guard.clone()
                    };
                    emit_overlay_state(&app, &updated);
                }

                // --- XInput Gamepad Polling (cooldown-protected for zero HID stutter) ---
                if !state.gamepad_enabled {
                    prev_buttons = 0;
                    continue;
                }

                let Some(pad) = read_merged_xinput_state(&mut slot_cooldowns, now) else {
                    prev_buttons = 0;
                    chord_latched = false;
                    panic_latched = false;
                    stick_dir = 0;
                    stick_repeating = false;
                    continue;
                };
                let buttons = pad.buttons;
                let stick_x = pad.stick_x;
                let stick_y = pad.stick_y;

                let rising = buttons & !prev_buttons;
                let falling = !buttons & prev_buttons;

                if rising != 0 {
                    if let Some(label) = describe_pressed_buttons(rising) {
                        let _ = app.emit(GAMEPAD_DEBUG_EVENT, label);
                    }
                    let raw_token = format_mask_to_token(buttons);
                    if !raw_token.is_empty() {
                        let _ = app.emit(GAMEPAD_RAW_TOKEN_EVENT, raw_token);
                    }
                }

                let bindings = &state.gamepad_bindings;
                let chord_mask = parse_gamepad_token(&bindings.toggle_study);
                let panic_mask = parse_gamepad_token(&bindings.panic);

                // 1. Panic Binding (default: LS + RS) -> instant hide + mute + exit study mode
                if panic_mask != 0 && (buttons & panic_mask) == panic_mask {
                    if !panic_latched {
                        panic_latched = true;
                        chord_consumed_mask |= panic_mask;
                        accumulated_play_ms = 0;
                        let store = app.state::<OverlayStore>();
                        let was_paused_by_us = {
                            let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                            let w = guard.emulator_paused_by_us;
                            guard.gamepad_study_mode = false;
                            guard.gate=None;
                            guard.auto_pause_remaining_cards = 0;
                            guard.auto_pause_countdown_sec = None;
                            guard.emulator_paused_by_us = false;
                            w
                        };
                        if was_paused_by_us {
                            let _ = send_emulator_pause_if_foreground(&state);
                        }
                        let _ = trigger_panic_mode(app.clone(), store);
                    }
                    prev_buttons = buttons;
                    continue;
                } else {
                    panic_latched = false;
                }

                // 2. Manual Study Mode Toggle Binding (default: LB + RB)
                if chord_mask != 0 && (buttons & chord_mask) == chord_mask {
                    if !chord_latched {
                        chord_latched = true;
                        chord_consumed_mask |= chord_mask;
                        accumulated_play_ms = 0;
                        let next_study = !state.gamepad_study_mode;

                        let should_send_pause = if next_study {
                            state.auto_pause_on_study
                        } else {
                            state.emulator_paused_by_us && state.paused_exe.is_some() && state.paused_exe==crate::platform::get_foreground_executable_with_pid()
                        };
                        if !next_study&&state.gate.as_ref().is_some_and(|g|g.strength>0){continue}
                        let selected_exe=crate::platform::get_foreground_executable_with_pid();
                        let pause_sent = if should_send_pause {
                            send_emulator_pause_if_foreground(&state)
                        } else {
                            false
                        };

                        let updated = {
                            let store = app.state::<OverlayStore>();
                            let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                            guard.gamepad_study_mode = next_study;
                            guard.auto_pause_remaining_cards = 0;
                            guard.auto_pause_countdown_sec = None;
                            guard.paused_exe=if next_study{selected_exe}else{None};
                            guard.gate=None;
                            guard.emulator_paused_by_us = if next_study { pause_sent } else { false };
                            guard.clone()
                        };
                        emit_overlay_state(&app, &updated);

                        if next_study && (!updated.visible || updated.panic_hidden) {
                            let store = app.state::<OverlayStore>();
                            let _ = set_overlay_visible(app.clone(), store, true);
                        } else if !next_study
                            && updated.active_safety_tier == "offline_emulator"
                            && updated.auto_pause_interval_sec > 0
                            && !updated.dpad_realtime_enabled
                            && updated.visible
                        {
                            let store = app.state::<OverlayStore>();
                            let _ = set_overlay_visible(app.clone(), store, false);
                        }

                        if next_study && app.state::<FeedbackStore>().is_rumble_enabled() {
                            trigger_rumble("enter");
                        }

                        let _ = app.emit(
                            GAMEPAD_DEBUG_EVENT,
                            if next_study {
                                "学习模式 ON (可盲操刷题)"
                            } else {
                                "学习模式 OFF (回到游戏)"
                            },
                        );
                    }
                    prev_buttons = buttons;
                    continue;
                } else {
                    chord_latched = false;
                }

                // 3. Full Gamepad Control while Study Mode is ON (reads custom bindings)
                if state.gamepad_study_mode && state.visible && !state.panic_hidden {
                    let can_fire = now.duration_since(last_action_at) >= Duration::from_millis(45);
                    let mut action: Option<&'static str> = None;

                    if can_fire {
                        let action_table: [(&str, &'static str); 10] = [
                            (&bindings.flip, "flip"),
                            (&bindings.choices[0], "choice0"),
                            (&bindings.choices[1], "choice1"),
                            (&bindings.choices[2], "choice2"),
                            (&bindings.choices[3], "choice3"),
                            (&bindings.prev_option, "cyclePrev"),
                            (&bindings.next_option, "cycleNext"),
                            (&bindings.replay_voice, "replayVoice"),
                            (&bindings.peek_source, "peekSource"),
                            (&bindings.flag_review, "flagReview"),
                        ];
                        for (tok, act_name) in action_table {
                            let m = parse_gamepad_token(tok);
                            if binding_triggered(
                                m,
                                buttons,
                                rising,
                                falling,
                                chord_mask,
                                &mut chord_consumed_mask,
                            ) {
                                action = Some(act_name);
                                break;
                            }
                        }
                    }

                    // Clear consumed flags for any released chord buttons
                    chord_consumed_mask &= !falling;

                    if let Some(act) = action {
                        last_action_at = now;
                        let _ = app.emit(HOTKEY_ACTION_EVENT, act);
                    } else if bindings.stick_nav_enabled {
                        // Analog thumbstick 2D (Up/Left = Prev, Down/Right = Next) in Study Mode
                        let abs_x = stick_x.saturating_abs();
                        let abs_y = stick_y.saturating_abs();
                        let dominant_abs = abs_x.max(abs_y);
                        let desired_dir: i8 = if dominant_abs >= STICK_ACTIVE_THRESHOLD {
                            if abs_y >= abs_x {
                                if stick_y > 0 { 1 } else { -1 }
                            } else if stick_x < 0 {
                                1
                            } else {
                                -1
                            }
                        } else if dominant_abs < STICK_RELEASE_THRESHOLD {
                            0
                        } else {
                            stick_dir
                        };

                        if desired_dir == 0 {
                            stick_dir = 0;
                            stick_repeating = false;
                        } else if desired_dir != stick_dir {
                            stick_dir = desired_dir;
                            stick_repeating = false;
                            stick_last_fire = now;
                            let act = if desired_dir > 0 { "cyclePrev" } else { "cycleNext" };
                            let _ = app.emit(HOTKEY_ACTION_EVENT, act);
                            let _ = app.emit(
                                GAMEPAD_DEBUG_EVENT,
                                if desired_dir > 0 {
                                    "左摇杆 ↑/← (上一项)"
                                } else {
                                    "左摇杆 ↓/→ (下一项)"
                                },
                            );
                        } else {
                            let repeat_delay = if stick_repeating {
                                Duration::from_millis(160)
                            } else {
                                Duration::from_millis(280)
                            };
                            if now.duration_since(stick_last_fire) >= repeat_delay {
                                stick_repeating = true;
                                stick_last_fire = now;
                                let act = if desired_dir > 0 { "cyclePrev" } else { "cycleNext" };
                                let _ = app.emit(HOTKEY_ACTION_EVENT, act);
                            }
                        }
                    } else {
                        stick_dir = 0;
                        stick_repeating = false;
                    }
                } else {
                    stick_dir = 0;
                    stick_repeating = false;
                    chord_consumed_mask &= !falling;

                    // 4. Real-Time D-Pad Answering (no pause) when enabled for offline_emulator
                    if state.active_safety_tier == "offline_emulator"
                        && state.dpad_realtime_enabled
                        && state.visible
                        && !state.panic_hidden
                    {
                        let can_fire =
                            now.duration_since(last_action_at) >= Duration::from_millis(45);
                        let mut action: Option<&'static str> = None;

                        if can_fire {
                            if (rising & u32::from(XINPUT_GAMEPAD_DPAD_UP.0)) != 0 {
                                action = Some("cyclePrev");
                            } else if (rising & u32::from(XINPUT_GAMEPAD_DPAD_DOWN.0)) != 0 {
                                action = Some("cycleNext");
                            } else if (rising & u32::from(XINPUT_GAMEPAD_DPAD_RIGHT.0)) != 0 {
                                action = Some("flip");
                            } else if (rising & u32::from(XINPUT_GAMEPAD_DPAD_LEFT.0)) != 0 {
                                action = Some("replayVoice");
                            }
                        }

                        if let Some(act) = action {
                            last_action_at = now;
                            let _ = app.emit(HOTKEY_ACTION_EVENT, act);
                        }
                    }
                }

                prev_buttons = buttons;
            }
        });
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use tauri::AppHandle;
    pub fn spawn_gamepad_listener(_app: AppHandle) {}
    pub fn trigger_rumble(_kind: &str) {}
}

pub use imp::{spawn_gamepad_listener, trigger_rumble};
