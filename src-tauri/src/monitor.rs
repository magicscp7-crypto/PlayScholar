use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::db::{profiles::query_all_profiles, DbState};
use crate::overlay::{apply_profile_record, emit_overlay_state, OverlayStore};
use crate::platform;
use crate::session_feedback::{FeedbackStore, GAME_SESSION_REPORT_EVENT};

/// Windows shell / OS UI processes that should never overwrite `last_detected_exe`
/// when the user briefly clicks the Taskbar, Start Menu, Search, or Task Manager.
fn is_ignored_shell_exe(exe_name: &str) -> bool {
    let lower = exe_name.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "playscholar.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "explorer.exe"
            | "applicationframehost.exe"
            | "textinputhost.exe"
            | "lockapp.exe"
            | "taskmgr.exe"
    )
}

/// Spawns a lightweight ~30Hz background monitor handling:
/// 1. Hold-Alt (>= 350ms) temporary click-through unlock (short Alt+Key combos won't flash!)
/// 2. Turn-based configurable delayed hover wakeup (e.g. 250ms)
/// 3. Periodic (~800ms) foreground .exe process auto-switch
/// (Mouse wheel & side buttons are handled event-driven via platform::raw_mouse)
pub fn spawn_background_monitor(app: AppHandle) {
    thread::spawn(move || {
        let mut hover_enter_time: Option<Instant> = None;
        let mut alt_press_time: Option<Instant> = None;
        let mut tick_count: u64 = 0;

        loop {
            thread::sleep(Duration::from_millis(33));
            tick_count = tick_count.wrapping_add(1);

            let Some(overlay_win) = app.get_webview_window("overlay") else {
                continue;
            };

            let state_snapshot = {
                let store = app.state::<OverlayStore>();
                let snap = store.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
                snap
            };

            // 1. Periodic foreground .exe auto-switch & UIPI elevation check (~800ms)
            if tick_count % 24 == 0 {
                let uipi_blocked = platform::is_foreground_uipi_blocked();
                if uipi_blocked != state_snapshot.uipi_blocked {
                    let store = app.state::<OverlayStore>();
                    let updated = {
                        let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                        guard.uipi_blocked = uipi_blocked;
                        guard.clone()
                    };
                    emit_overlay_state(&app, &updated);
                }

                let fg_with_pid = platform::get_foreground_executable_with_pid();

                // Track foreground game process & emit exit study report if opted in
                {
                    let now = Instant::now();
                    let fb_store = app.state::<FeedbackStore>();
                    let database=app.state::<DbState>();
                    let cfg=fb_store.settings.lock().unwrap_or_else(|e|e.into_inner()).clone();
                    let mut tracker=fb_store.tracker.lock().unwrap_or_else(|e|e.into_inner());
                    let current=tracker.tracked_pid();
                    let matched=fg_with_pid.as_ref().filter(|(name,pid)|{
                        Some(*pid)!=current && !is_ignored_shell_exe(name) &&
                        database.0.lock().ok().and_then(|conn|query_all_profiles(&conn).ok())
                        .is_some_and(|profiles|profiles.iter().any(|p|p.process_names.iter().any(|n|n.trim().eq_ignore_ascii_case(name))))
                    });
                    let exit=current.is_some_and(|pid|!platform::is_process_alive(pid)||matched.is_some());
                    if exit||matched.is_some()||(current.is_some()&&tick_count%240==0){
                        let conn=database.0.lock().unwrap_or_else(|e|e.into_inner());
                        if exit{
                            if let Some(report)=tracker.close(&conn,&cfg,now){
                                let _=app.emit(GAME_SESSION_REPORT_EVENT,&report);
                            }
                        }
                        if let Some((exe_name,pid))=matched{tracker.on_foreground_game(exe_name,*pid,now)}
                        if let Err(e)=tracker.persist(&conn,false,now){log::warn!("Game session: {e}")}
                    }
                }

                if state_snapshot.auto_switch_enabled {
                    if let Some((exe_name, _pid)) = fg_with_pid {
                        let lower = exe_name.to_lowercase();
                        if lower != "playscholar.exe" {
                            let matched_profile = {
                                let db = app.state::<DbState>();
                                let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
                                query_all_profiles(&conn).ok().and_then(|profiles| {
                                    profiles.into_iter().find(|p| {
                                        p.process_names
                                            .iter()
                                            .any(|name| name.trim().eq_ignore_ascii_case(&exe_name))
                                    })
                                })
                            };

                            if let Some(profile) = matched_profile {
                                if profile.id != state_snapshot.active_profile_id {
                                    apply_profile_record(&app, &profile);
                                }
                            }

                            if !is_ignored_shell_exe(&exe_name)
                                && state_snapshot.last_detected_exe.as_deref()
                                    != Some(exe_name.as_str())
                            {
                                let store = app.state::<OverlayStore>();
                                let updated = {
                                    let mut guard =
                                        store.0.lock().unwrap_or_else(|e| e.into_inner());
                                    guard.last_detected_exe = Some(exe_name);
                                    guard.clone()
                                };
                                emit_overlay_state(&app, &updated);
                            }
                        }
                    }
                }
            }

            // 2. Skip cursor/Alt logic if overlay is hidden, panic-hidden, or manually unlocked
            if !state_snapshot.visible || state_snapshot.panic_hidden || !state_snapshot.click_through
            {
                hover_enter_time = None;
                alt_press_time = None;
                continue;
            }

            // Require holding Alt >= 350ms to unlock for dragging (prevents flashing on quick Alt+1..4)
            let alt_unlocked = if platform::is_alt_key_held() {
                let started = alt_press_time.get_or_insert_with(Instant::now);
                started.elapsed() >= Duration::from_millis(350)
            } else {
                alt_press_time = None;
                false
            };

            let cursor_inside = platform::is_cursor_inside_window(&overlay_win);

            // Read hover_wakeup_ms from in-memory OverlayRuntimeState (zero 30Hz SQLite queries!)
            let hover_delay_ms = if cursor_inside {
                state_snapshot.hover_wakeup_ms
            } else {
                None
            };

            let hover_awake = match (cursor_inside, hover_delay_ms) {
                (true, Some(delay)) if delay > 0 => {
                    let started = hover_enter_time.get_or_insert_with(Instant::now);
                    started.elapsed() >= Duration::from_millis(delay)
                }
                _ => {
                    hover_enter_time = None;
                    false
                }
            };

            // Strictly require holding Alt (>= 350ms) to temporarily unlock cursor events in locked mode;
            // hovering alone never steals mouse clicks from the game.
            let should_temp_unlock = alt_unlocked;

            if should_temp_unlock != state_snapshot.temp_unlocked
                || hover_awake != state_snapshot.hover_awake
            {
                // Keep WS_EX_NOACTIVATE permanently set; only toggle cursor hit-testing
                platform::configure_non_activating_overlay(&overlay_win);
                let _ = overlay_win.set_ignore_cursor_events(!should_temp_unlock);
                let store = app.state::<OverlayStore>();
                let updated = {
                    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                    guard.temp_unlocked = should_temp_unlock;
                    guard.hover_awake = hover_awake;
                    guard.clone()
                };
                emit_overlay_state(&app, &updated);
            }
        }
    });
}
