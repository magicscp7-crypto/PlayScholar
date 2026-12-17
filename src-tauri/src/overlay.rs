use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State};

use crate::db::{
    profiles::{find_profile_by_id, GameProfileRecord, ProfileHotkeys},
    DbState,
};
use crate::hotkeys;
use crate::platform;

pub const OVERLAY_STATE_EVENT: &str = "playscholar://overlay-state";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GamepadBindings {
    pub flip: String,
    pub prev_option: String,
    pub next_option: String,
    pub choices: [String; 4],
    pub replay_voice: String,
    pub peek_source: String,
    pub flag_review: String,
    pub toggle_study: String,
    pub panic: String,
    pub stick_nav_enabled: bool,
}

impl Default for GamepadBindings {
    fn default() -> Self {
        Self {
            flip: "A".to_string(),
            prev_option: "DPadUp".to_string(),
            next_option: "DPadDown".to_string(),
            choices: [String::new(), String::new(), String::new(), String::new()],
            replay_voice: "X".to_string(),
            peek_source: "LB".to_string(),
            flag_review: "Back".to_string(),
            toggle_study: "LB+RB".to_string(),
            panic: "LS+RS".to_string(),
            stick_nav_enabled: true,
        }
    }
}

fn gamepad_bindings_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("gamepad_bindings.json"))
}

pub fn load_persisted_gamepad_bindings(app: &AppHandle) {
    let Some(path) = gamepad_bindings_path(app) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(bindings) = serde_json::from_str::<GamepadBindings>(&raw) else {
        return;
    };
    let store = app.state::<OverlayStore>();
    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
    guard.gamepad_bindings = bindings;
}

fn persist_gamepad_bindings(app: &AppHandle, bindings: &GamepadBindings) {
    let Some(path) = gamepad_bindings_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(bindings) {
        let _ = std::fs::write(&path, json);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayRuntimeState {
    pub visible: bool,
    pub click_through: bool,
    pub temp_unlocked: bool,
    pub hover_awake: bool,
    pub panic_hidden: bool,
    pub active_profile_id: String,
    pub opacity: f64,
    pub auto_switch_enabled: bool,
    pub mouse_side_mode: String,
    pub wheel_mode_enabled: bool,
    pub last_detected_exe: Option<String>,
    pub gamepad_enabled: bool,
    pub gamepad_study_mode: bool,
    pub gamepad_chord: String,
    pub gamepad_bindings: GamepadBindings,
    pub active_safety_tier: String,
    pub emulator_pause_key: String,
    pub auto_pause_on_study: bool,
    pub dpad_realtime_enabled: bool,
    pub auto_pause_interval_sec: u32,
    pub auto_pause_card_quota: u32,
    pub auto_pause_countdown_sec: Option<u32>,
    pub auto_pause_remaining_cards: u32,
    pub emulator_paused_by_us: bool,
    #[serde(default)] pub gate:Option<crate::db::todos::Gate>,
    #[serde(default)] pub policy:crate::db::todos::Policy,
    #[serde(skip)] pub matches:u32,
    #[serde(skip)] pub last_match:i64,
    #[serde(skip)] pub rounds:u32,
    #[serde(skip)] pub paused_exe:Option<(String,u32)>,
    pub active_process_names: Vec<String>,
    pub active_hotkeys: ProfileHotkeys,
    pub active_card_filter: String,
    pub hover_wakeup_ms: Option<u64>,
    pub hotkey_conflicts: Vec<String>,
    pub uipi_blocked: bool,
}

impl Default for OverlayRuntimeState {
    fn default() -> Self {
        Self {
            visible: false,
            click_through: true,
            temp_unlocked: false,
            hover_awake: false,
            panic_hidden: false,
            active_profile_id: "turn_based".to_string(),
            opacity: 0.68,
            auto_switch_enabled: true,
            mouse_side_mode: "off".to_string(),
            wheel_mode_enabled: false,
            last_detected_exe: None,
            gamepad_enabled: true,
            gamepad_study_mode: false,
            gamepad_chord: "lb_rb".to_string(),
            gamepad_bindings: GamepadBindings::default(),
            active_safety_tier: "online_strict".to_string(),
            emulator_pause_key: "F5".to_string(),
            auto_pause_on_study: false,
            dpad_realtime_enabled: false,
            auto_pause_interval_sec: 0,
            auto_pause_card_quota: 1,
            auto_pause_countdown_sec: None,
            auto_pause_remaining_cards: 0,
            emulator_paused_by_us: false,gate:None,policy:Default::default(),matches:0,last_match:0,rounds:0,paused_exe:None,
            active_process_names: Vec::new(),
            active_hotkeys: ProfileHotkeys::default(),
            active_card_filter: "all".to_string(),
            hover_wakeup_ms: Some(250),
            hotkey_conflicts: Vec::new(),
            uipi_blocked: false,
        }
    }
}

pub struct OverlayStore(pub Mutex<OverlayRuntimeState>);

pub fn emit_overlay_state(app: &AppHandle, state: &OverlayRuntimeState) {
    let _ = app.emit(OVERLAY_STATE_EVENT, state);
}

/// Ensures `(x, y)` intersects at least one currently attached monitor by >= 48 logical px;
/// if the saved monitor was unplugged, clamps safely back onto the primary monitor.
fn clamp_overlay_to_monitors(app: &AppHandle, x: i32, y: i32, width: i32, height: i32) -> (i32, i32) {
    let Ok(monitors) = app.available_monitors() else {
        return (x, y);
    };
    if monitors.is_empty() {
        return (x, y);
    }

    let w = width.max(200);
    let h = height.max(120);
    let visible_on_any = monitors.iter().any(|m| {
        let scale = m.scale_factor().max(0.5);
        let mx = (m.position().x as f64 / scale).round() as i32;
        let my = (m.position().y as f64 / scale).round() as i32;
        let mw = (m.size().width as f64 / scale).round() as i32;
        let mh = (m.size().height as f64 / scale).round() as i32;
        let overlap_x = (x + w).min(mx + mw) - x.max(mx);
        let overlap_y = (y + h).min(my + mh) - y.max(my);
        overlap_x >= 48 && overlap_y >= 48
    });

    if visible_on_any {
        return (x, y);
    }

    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .unwrap_or_else(|| monitors[0].clone());
    let scale = primary.scale_factor().max(0.5);
    let mx = (primary.position().x as f64 / scale).round() as i32;
    let my = (primary.position().y as f64 / scale).round() as i32;
    (mx + 40, my + 40)
}

fn sync_hotkeys_for_state(app: &AppHandle, snapshot: &mut OverlayRuntimeState) {
    let conflicts = hotkeys::bind_profile_hotkeys(
        app,
        &snapshot.active_hotkeys,
        snapshot.visible,
        snapshot.panic_hidden,
    );
    snapshot.hotkey_conflicts = conflicts.clone();
    let store = app.state::<OverlayStore>();
    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
    guard.hotkey_conflicts = conflicts;
}

pub fn apply_profile_record(app: &AppHandle, profile: &GameProfileRecord) -> OverlayRuntimeState {
    let store = app.state::<OverlayStore>();
    let mut snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.emulator_paused_by_us{cancel_gate(app,&mut guard)}
        guard.active_profile_id = profile.id.clone();
        guard.gate=None;guard.matches=0;guard.last_match=0;guard.rounds=0;guard.paused_exe=None;
        guard.policy=crate::db::todos::policy(&app.state::<DbState>().0.lock().unwrap(),&profile.id);
        guard.opacity = profile.opacity.clamp(0.25, 1.0);
        guard.click_through = profile.click_through_default;
        guard.temp_unlocked = false;
        guard.hover_awake = false;
        guard.gamepad_study_mode = false;
        guard.active_safety_tier = profile.safety_tier.clone();
        guard.emulator_pause_key = profile.emulator_pause_key.clone();
        guard.auto_pause_on_study = profile.auto_pause_on_study;
        guard.dpad_realtime_enabled = profile.dpad_realtime_enabled;
        guard.auto_pause_interval_sec = profile.auto_pause_interval_sec;
        guard.auto_pause_card_quota = profile.auto_pause_card_quota.max(1);
        guard.auto_pause_countdown_sec = None;
        guard.auto_pause_remaining_cards = 0;
        guard.emulator_paused_by_us = false;
        guard.active_process_names = profile.process_names.clone();
        guard.active_hotkeys = profile.hotkeys.clone();
        guard.active_card_filter = profile.card_filter.clone();
        guard.hover_wakeup_ms = profile.hover_wakeup_ms;
        guard.clone()
    };

    if let Some(overlay) = app.get_webview_window("overlay") {
        let (safe_x, safe_y) = clamp_overlay_to_monitors(
            app,
            profile.x,
            profile.y,
            profile.width as i32,
            profile.height as i32,
        );
        platform::configure_non_activating_overlay(&overlay);
        let _ = overlay.set_position(LogicalPosition::new(safe_x as f64, safe_y as f64));
        let _ = overlay.set_size(LogicalSize::new(profile.width as f64, profile.height as f64));
        let _ = overlay.set_ignore_cursor_events(snapshot.click_through);
    }

    sync_hotkeys_for_state(app, &mut snapshot);
    // Remember last active profile across restarts so saved overlay position is restored accurately
    if let Some(db) = app.try_state::<DbState>() {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let _ = conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('last_active_profile_id', ?1)",
            rusqlite::params![&profile.id],
        );
    }
    emit_overlay_state(app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn get_overlay_state(store: State<'_, OverlayStore>) -> OverlayRuntimeState {
    store.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[tauri::command]
pub fn set_overlay_visible(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    visible: bool,
) -> Result<OverlayRuntimeState, String> {
    let mut snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if !visible && (guard.gate.is_some()||guard.emulator_paused_by_us){cancel_gate(&app,&mut guard);}
        guard.visible = visible;
        if visible {
            guard.panic_hidden = false;
        }
        guard.clone()
    };

    if let Some(overlay) = app.get_webview_window("overlay") {
        let locked = snapshot.click_through && !snapshot.temp_unlocked;
        platform::configure_non_activating_overlay(&overlay);
        if visible {
            overlay.show().map_err(|e| e.to_string())?;
            overlay
                .set_ignore_cursor_events(locked)
                .map_err(|e| e.to_string())?;
            // Only clamp AFTER show() so Windows returns valid coordinates (never -32000 for hidden windows)
            if let (Ok(pos), Ok(size), Ok(scale)) = (
                overlay.outer_position(),
                overlay.outer_size(),
                overlay.scale_factor(),
            ) {
                if pos.x > -20_000 && pos.y > -20_000 {
                    let s = scale.max(0.5);
                    let lx = (pos.x as f64 / s).round() as i32;
                    let ly = (pos.y as f64 / s).round() as i32;
                    let lw = (size.width as f64 / s).round() as i32;
                    let lh = (size.height as f64 / s).round() as i32;
                    let (safe_x, safe_y) = clamp_overlay_to_monitors(&app, lx, ly, lw, lh);
                    if safe_x != lx || safe_y != ly {
                        let _ = overlay
                            .set_position(LogicalPosition::new(safe_x as f64, safe_y as f64));
                    }
                }
            }
        } else {
            let _ = crate::db::profiles::persist_overlay_geometry_if_changed(
                &app,
                &snapshot.active_profile_id,
            );
            overlay.hide().map_err(|e| e.to_string())?;
        }
    }

    sync_hotkeys_for_state(&app, &mut snapshot);
    emit_overlay_state(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_overlay_click_through(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    enabled: bool,
) -> Result<OverlayRuntimeState, String> {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.click_through = enabled;
        if !enabled {
            guard.temp_unlocked = false;
            guard.hover_awake = false;
        }
        guard.clone()
    };

    if let Some(overlay) = app.get_webview_window("overlay") {
        platform::configure_non_activating_overlay(&overlay);
        overlay
            .set_ignore_cursor_events(enabled)
            .map_err(|e| e.to_string())?;
    }

    emit_overlay_state(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn reset_overlay_position(
    app: AppHandle,
    store: State<'_, OverlayStore>,
) -> Result<OverlayRuntimeState, String> {
    let snapshot = store.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some(overlay) = app.get_webview_window("overlay") {
        let (safe_x, safe_y) = clamp_overlay_to_monitors(&app, -99999, -99999, 400, 300);
        let _ = overlay.set_position(LogicalPosition::new(safe_x as f64, safe_y as f64));
        let _ = crate::db::profiles::persist_overlay_geometry_if_changed(
            &app,
            &snapshot.active_profile_id,
        );
    }
    emit_overlay_state(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_overlay_profile(
    app: AppHandle,
    db: State<'_, DbState>,
    store: State<'_, OverlayStore>,
    profile_id: String,
    opacity: Option<f64>,
) -> Result<OverlayRuntimeState, String> {
    let maybe_profile = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        find_profile_by_id(&conn, &profile_id)?
    };

    if let Some(mut profile) = maybe_profile {
        if let Some(op) = opacity {
            profile.opacity = op.clamp(0.25, 1.0);
        }
        return Ok(apply_profile_record(&app, &profile));
    }

    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.active_profile_id = profile_id;
        if let Some(op) = opacity {
            guard.opacity = op.clamp(0.25, 1.0);
        }
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
pub fn set_auto_switch_enabled(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    enabled: bool,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.auto_switch_enabled = enabled;
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_mouse_side_mode(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    mode: String,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.mouse_side_mode = mode;
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_wheel_mode_enabled(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    enabled: bool,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.wheel_mode_enabled = enabled;
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_gamepad_enabled(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    enabled: bool,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.gamepad_enabled = enabled;
        if !enabled {
            cancel_gate(&app,&mut guard);
            guard.gamepad_study_mode = false;
            guard.auto_pause_countdown_sec = None;
            guard.auto_pause_remaining_cards = 0;
            guard.emulator_paused_by_us = false;
        }
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_gamepad_chord(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    chord: String,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.gamepad_bindings.toggle_study = if chord == "back_start" {
            "Back+Start".to_string()
        } else {
            "LB+RB".to_string()
        };
        guard.gamepad_chord = chord;
        guard.clone()
    };
    persist_gamepad_bindings(&app, &snapshot.gamepad_bindings);
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_gamepad_bindings(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    bindings: GamepadBindings,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.gamepad_chord = if bindings.toggle_study.eq_ignore_ascii_case("Back+Start") {
            "back_start".to_string()
        } else {
            "lb_rb".to_string()
        };
        guard.gamepad_bindings = bindings;
        guard.clone()
    };
    persist_gamepad_bindings(&app, &snapshot.gamepad_bindings);
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn set_gamepad_study_mode(
    app: AppHandle,
    store: State<'_, OverlayStore>,
    enabled: bool,
) -> OverlayRuntimeState {
    let snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if !enabled&&guard.emulator_paused_by_us{cancel_gate(&app,&mut guard);}
        guard.gamepad_study_mode = enabled;
        guard.clone()
    };
    emit_overlay_state(&app, &snapshot);
    snapshot
}

#[tauri::command]
pub fn trigger_panic_mode(
    app: AppHandle,
    store: State<'_, OverlayStore>,
) -> Result<OverlayRuntimeState, String> {
    let mut snapshot = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        guard.panic_hidden = !guard.panic_hidden;
        if guard.panic_hidden {
            cancel_gate(&app,&mut guard);
            guard.visible = false;
            guard.click_through = true;
            guard.temp_unlocked = false;
            guard.hover_awake = false;
        } else {
            guard.visible = true;
        }
        guard.clone()
    };

    if let Some(overlay) = app.get_webview_window("overlay") {
        if snapshot.panic_hidden {
            let _ = overlay.set_ignore_cursor_events(true);
            let _ = overlay.hide();
        } else {
            platform::configure_non_activating_overlay(&overlay);
            let _ = overlay.show();
            let _ = overlay.set_ignore_cursor_events(snapshot.click_through);
        }
    }

    sync_hotkeys_for_state(&app, &mut snapshot);
    emit_overlay_state(&app, &snapshot);
    Ok(snapshot)
}

/// Known online games protected by kernel anti-cheat (Vanguard, EAC, BattlEye, ACE, etc.).
/// PlayScholar HARD-BLOCKS `SendInput` whenever any of these executables is in the foreground,
/// even if a user misconfigures a profile's `safety_tier` to `"offline_emulator"`.
const ONLINE_ANTICHEAT_DENYLIST: &[&str] = &[
    "valorant.exe",
    "valorant-win64-shipping.exe",
    "league of legends.exe",
    "dwrg.exe",
    "r5apex.exe",
    "cs2.exe",
    "tslgame.exe",
    "fortniteclient-win64-shipping.exe",
    "yuanshen.exe",
    "genshinimpact.exe",
    "deltaforceclient-win64-shipping.exe",
    "naraka.exe",
    "overwatch.exe",
];

/// Policy Gate: ONLY sends the emulator pause hotkey (e.g. F5 for Ryujinx) when:
/// 1. Active profile safety_tier == "offline_emulator"
/// 2. Foreground executable is NOT on `ONLINE_ANTICHEAT_DENYLIST`
/// 3. Foreground executable matches the profile's process list (e.g. Ryujinx.exe)
pub fn send_emulator_pause_if_foreground(state: &OverlayRuntimeState) -> bool {
    if state.active_safety_tier != "offline_emulator" {
        return false;
    }
    let key = state.emulator_pause_key.trim();
    if key.is_empty() {
        return false;
    }
    let Some(fg_exe) = platform::get_foreground_executable_name() else {
        return false;
    };
    let fg_lower = fg_exe.trim().to_lowercase();
    if ONLINE_ANTICHEAT_DENYLIST.iter().any(|d| *d == fg_lower) {
        log::warn!("Blocked SendInput on online anti-cheat process: {fg_exe}");
        return false;
    }
    let matches_emulator = state
        .active_process_names
        .iter()
        .any(|p| p.trim().eq_ignore_ascii_case(&fg_exe));
    if matches_emulator {
        platform::send_emulator_key_tap(key)
    } else {
        false
    }
}

#[tauri::command]
pub fn notify_card_reviewed(
    app: AppHandle,
    store: State<'_, OverlayStore>,
) -> OverlayRuntimeState {
    advance_pause(app,store,true)
}
fn cancel_gate(app:&AppHandle,s:&mut OverlayRuntimeState){
 if s.emulator_paused_by_us {let _=app.emit("playscholar://manual-resume",());}
 s.gate=None;s.emulator_paused_by_us=false;s.gamepad_study_mode=false;s.auto_pause_remaining_cards=0;s.paused_exe=None;
}
pub fn advance_pause(app:AppHandle,store:State<'_,OverlayStore>,review:bool)->OverlayRuntimeState{
    let (should_resume, should_hide_overlay, mut snapshot) = {
        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.gamepad_study_mode && (!review||guard.auto_pause_remaining_cards > 0) {
            if review{guard.auto_pause_remaining_cards = guard.auto_pause_remaining_cards.saturating_sub(1);}
            if guard.auto_pause_remaining_cards == 0 && guard.gate.as_ref().is_none_or(|g|g.strength==0) {
                guard.rounds+=1;
                guard.gate=None;
                let was_paused = guard.emulator_paused_by_us;
                guard.gamepad_study_mode = false;
                guard.emulator_paused_by_us = false;
                guard.auto_pause_countdown_sec = if guard.auto_pause_interval_sec > 0 {
                    Some(guard.auto_pause_interval_sec)
                } else {
                    None
                };
                let hide_overlay = guard.active_safety_tier == "offline_emulator"
                    && guard.auto_pause_interval_sec > 0
                    && !guard.dpad_realtime_enabled
                    && guard.visible;
                (was_paused, hide_overlay, guard.clone())
            } else {
                (false, false, guard.clone())
            }
        } else {
            (false, false, guard.clone())
        }
    };

    if should_resume && !snapshot.panic_hidden {
        if snapshot.paused_exe.is_none()||snapshot.paused_exe!=platform::get_foreground_executable_with_pid()||!send_emulator_pause_if_foreground(&snapshot){
          let _=app.emit("playscholar://manual-resume",());
        }
    }

    if should_hide_overlay {
        if let Ok(hidden_state) = set_overlay_visible(app.clone(), store, false) {
            snapshot = hidden_state;
        }
    } else {
        emit_overlay_state(&app, &snapshot);
    }

    snapshot
}

#[tauri::command]
pub fn get_foreground_exe() -> Option<String> {
    platform::get_foreground_executable_name()
}

#[tauri::command]
pub fn get_autostart_enabled() -> bool {
    platform::is_autostart_enabled()
}

#[tauri::command]
pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    platform::set_autostart_enabled(enabled)
}
