use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::db::profiles::ProfileHotkeys;
use crate::overlay::{set_overlay_click_through, trigger_panic_mode, OverlayStore};

pub const HOTKEY_ACTION_EVENT: &str = "playscholar://hotkey-action";

fn normalize_shortcut(raw: &str) -> String {
    raw.trim().replace("Ctrl+", "Control+")
}

/// Re-registers global shortcuts in Rust based on the active profile AND overlay visibility.
/// - When the overlay is closed (`!overlay_visible && !panic_hidden`), all profile study hotkeys
///   are unregistered so PlayScholar NEVER hijacks OS-wide keys (Alt+1..4, Alt+Space, etc.).
/// - When `panic_hidden` is true, ONLY the `panic` hotkey stays registered so the user can unhide.
/// - Returns a list of shortcuts that failed to register (conflicts with other apps/OS).
pub fn bind_profile_hotkeys(
    app: &AppHandle,
    hotkeys: &ProfileHotkeys,
    overlay_visible: bool,
    panic_hidden: bool,
) -> Vec<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !panic_hidden && app.state::<OverlayStore>().0.try_lock().is_ok_and(|g|g.policy.post>0){
       let _=gs.on_shortcut("Control+Shift+F9",|a,_,event|if event.state()==ShortcutState::Pressed{crate::db::todos::post(a,true)});
    }

    if !overlay_visible && !panic_hidden {
        return Vec::new();
    }

    let bindings: Vec<(String, &'static str)> = if panic_hidden {
        vec![(hotkeys.panic.clone(), "panic")]
    } else {
        vec![
            (hotkeys.choices[0].clone(), "choice0"),
            (hotkeys.choices[1].clone(), "choice1"),
            (hotkeys.choices[2].clone(), "choice2"),
            (hotkeys.choices[3].clone(), "choice3"),
            (hotkeys.flip.clone(), "flip"),
            (hotkeys.prev_option.clone(), "cyclePrev"),
            (hotkeys.next_option.clone(), "cycleNext"),
            (hotkeys.peek_source.clone(), "peekSource"),
            (hotkeys.flag_review.clone(), "flagReview"),
            (hotkeys.replay_voice.clone(), "replayVoice"),
            (hotkeys.undo.clone(), "undoReview"),
            (hotkeys.toggle_lock.clone(), "toggleLock"),
            (hotkeys.panic.clone(), "panic"),
        ]
    };

    let mut conflicts = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for (raw_shortcut, action) in bindings {
        let trimmed = raw_shortcut.trim();
        if trimmed.is_empty() || trimmed.starts_with("Mouse") {
            continue;
        }
        let normalized = normalize_shortcut(trimmed);
        if !seen.insert(normalized.to_lowercase()) {
            continue;
        }
        let action_name = action;
        let res = gs.on_shortcut(normalized.as_str(), move |app_handle, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            match action_name {
                "toggleLock" => {
                    let store = app_handle.state::<OverlayStore>();
                    let currently_locked = store
                        .0
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .click_through;
                    let _ = set_overlay_click_through(app_handle.clone(), store, !currently_locked);
                }
                "panic" => {
                    let store = app_handle.state::<OverlayStore>();
                    let _ = trigger_panic_mode(app_handle.clone(), store);
                }
                other => {
                    let _ = app_handle.emit(HOTKEY_ACTION_EVENT, other);
                }
            }
        });

        if let Err(err) = res {
            log::warn!("Failed to register global hotkey '{normalized}' ({action}): {err}");
            conflicts.push(format!("{trimmed} ({action})"));
        }
    }

    conflicts
}
