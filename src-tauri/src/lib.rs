mod ai_proxy;
mod audio_ducking;
mod companion;
pub mod db;
mod fonts;
mod hotkeys;
mod monitor;
mod overlay;
mod pomodoro;
mod parser;
mod platform;
mod session_feedback;
mod smart_trigger;
mod sync;
mod tts;
mod wordbooks;

use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};

use db::{
    backup::{
        export_full_backup_base64, import_apkg_deck, import_apkg_vocab_deck,
        import_full_backup_base64, preview_apkg_fields,
    },
    batch_delete_cards, batch_move_cards, create_course, create_deck, create_vocab_deck,
    delete_card, delete_course, delete_deck, ensure_course_learn_deck,
    documents::{
        append_missing_knowledge_points, create_document_with_pages, delete_document,
        get_ai_settings, get_deck_exam_context, get_page_image_data_url, list_document_pages,
        list_documents, list_knowledge_points, reassign_document_deck, save_ai_settings,
        save_chunk_audit_result, save_deck_exam_context, set_kp_importance,
        toggle_knowledge_point_status, update_kp_priorities,
    },
    dynamic::{
        clear_buffered_questions, discard_buffered_question, enqueue_buffered_questions,
        get_dynamic_stats_summary, list_buffered_questions, list_dynamic_attempts,
        list_knowledge_units, reset_dynamic_mastery, submit_dynamic_attempt,
        toggle_kp_mastery_suspended,
    },
    get_daily_study_summary, get_overlay_scope_progress, get_study_analytics, get_study_progress,
    get_today_stats, get_vocab_daily_new_counts,
    get_voice_settings_json, import_cards_batch, list_cards, list_courses, list_decks,
    list_review_logs_for_optimizer, read_vocab_audio_base64, save_card_blitz_batch,
    save_voice_settings_json, update_vocab_deck_config,
    profiles::{
        delete_game_profile, list_game_profiles, reset_builtin_profile, save_overlay_geometry,
        upsert_game_profile,
    },
    rename_deck, reset_study_progress, set_card_importance, submit_card_review, toggle_card_flag,
    toggle_card_suspended, undo_last_review, update_deck_exam, upsert_card, DbState, UndoStore,
};
use overlay::{
    get_autostart_enabled, get_foreground_exe, get_overlay_state, notify_card_reviewed,
    reset_overlay_position, set_auto_switch_enabled, set_autostart_enabled, set_gamepad_bindings,
    set_gamepad_chord, set_gamepad_enabled, set_gamepad_study_mode, set_mouse_side_mode,
    set_overlay_click_through, set_overlay_profile, set_overlay_visible,
    set_wheel_mode_enabled, trigger_panic_mode, OverlayRuntimeState, OverlayStore,
};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppRuntimeInfo {
    version: String,
    is_dev: bool,
    is_workspace_or_portable: bool,
    can_auto_update: bool,
    exe_dir: String,
}

fn detect_workspace_or_portable_dir(dir: &std::path::Path) -> bool {
    let norm = dir.to_string_lossy().replace('\\', "/").to_lowercase();
    if norm.contains("/target/debug") || norm.contains("/target/release") {
        return true;
    }
    let mut cursor: Option<&std::path::Path> = Some(dir);
    for _ in 0..3 {
        if let Some(p) = cursor {
            if p.join("package.json").exists()
                || p.join("src-tauri").is_dir()
                || p.join("Cargo.toml").exists()
            {
                return true;
            }
            cursor = p.parent();
        } else {
            break;
        }
    }
    false
}

#[tauri::command]
fn get_app_runtime_info(app: tauri::AppHandle) -> AppRuntimeInfo {
    let version = app.package_info().version.to_string();
    let is_dev = cfg!(debug_assertions);
    let exe_dir_path = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    let is_workspace_or_portable = exe_dir_path
        .as_deref()
        .map(detect_workspace_or_portable_dir)
        .unwrap_or(false);
    let exe_dir = exe_dir_path
        .map(|d| d.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let can_auto_update = !is_dev && !is_workspace_or_portable;
    AppRuntimeInfo {
        version,
        is_dev,
        is_workspace_or_portable,
        can_auto_update,
        exe_dir,
    }
}

#[tauri::command]
fn get_mcp_binary_path() -> String {
    let binary_name = if cfg!(windows) {
        "playscholar-mcp.exe"
    } else {
        "playscholar-mcp"
    };
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.join(binary_name).to_string_lossy().replace('\\', "/");
        }
    }
    binary_name.to_string()
}

#[tauri::command]
fn list_running_window_processes() -> Vec<platform::RunningWindowProcess> {
    platform::list_running_window_processes()
}

struct StartupReady;

#[tauri::command]
fn startup_ready(app: tauri::AppHandle) -> bool {
    app.try_state::<StartupReady>().is_some()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.unminimize();
                let _ = main_win.show();
                let _ = main_win.set_focus();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OverlayStore(Mutex::new(OverlayRuntimeState::default())))
        .manage(UndoStore::default())
        .setup(|app| {
            let conn = db::init_db(app.handle())?;
            let last_profile_id: String = conn
                .query_row(
                    "SELECT value_json FROM app_settings WHERE key = 'last_active_profile_id'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .unwrap_or_else(|_| "turn_based".to_string());
            let initial_profile = db::profiles::find_profile_by_id(&conn, &last_profile_id)
                .ok()
                .flatten()
                .or_else(|| {
                    db::profiles::find_profile_by_id(&conn, "turn_based")
                        .ok()
                        .flatten()
                });
            let initial_smart_trigger = smart_trigger::load_persisted_settings(&conn);
            app.manage(smart_trigger::SmartTriggerStore(Mutex::new(
                initial_smart_trigger,
            )));
            let initial_audio_ducking = audio_ducking::load_persisted_config(&conn);
            app.manage(audio_ducking::AudioDuckingStore(Mutex::new(
                initial_audio_ducking,
            )));
            let initial_feedback = session_feedback::load_persisted_settings(&conn);
            app.manage(session_feedback::FeedbackStore::new(initial_feedback));
            app.manage(DbState(Mutex::new(conn)));

            // Intercept main window close (X) -> hide to system tray so tray can always reopen it
            let launched_by_autostart = std::env::args().any(|a| a == "--autostart");
            if let Some(main_win) = app.get_webview_window("main") {
                if launched_by_autostart {
                    let _ = main_win.hide();
                }
                let main_for_close = main_win.clone();
                main_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = main_for_close.hide();
                    }
                });
            }

            if let Some(overlay_win) = app.get_webview_window("overlay") {
                platform::configure_non_activating_overlay(&overlay_win);
                let _ = overlay_win.set_ignore_cursor_events(true);

                // Single debounced worker thread to persist overlay geometry (zero thread-per-event spawning)
                let (geom_tx, geom_rx) = mpsc::channel::<()>();
                let handle_for_geom = app.handle().clone();
                std::thread::spawn(move || {
                    while geom_rx.recv().is_ok() {
                        while geom_rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
                        let (visible, profile_id) = {
                            let store = handle_for_geom.state::<OverlayStore>();
                            let guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
                            (guard.visible, guard.active_profile_id.clone())
                        };
                        if visible {
                            let _ = db::profiles::persist_overlay_geometry_if_changed(
                                &handle_for_geom,
                                &profile_id,
                            );
                        }
                    }
                });

                overlay_win.on_window_event(move |event| {
                    if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                        let _ = geom_tx.send(());
                    }
                });
            }

            if let Some(profile) = initial_profile {
                overlay::apply_profile_record(app.handle(), &profile);
            }
            overlay::load_persisted_gamepad_bindings(app.handle());

            monitor::spawn_background_monitor(app.handle().clone());
            smart_trigger::spawn_smart_trigger_monitor(app.handle().clone());
            audio_ducking::spawn_audio_ducking_monitor(app.handle().clone());
            platform::raw_mouse::spawn_raw_mouse_listener(app.handle().clone());
            platform::gamepad::spawn_gamepad_listener(app.handle().clone());

            let show_main = MenuItem::with_id(
                app,
                "show_main",
                "打开 PlayScholar / Open",
                true,
                None::<&str>,
            )?;
            let toggle_overlay = MenuItem::with_id(
                app,
                "toggle_overlay",
                "显示/隐藏悬浮窗 / Toggle Overlay",
                true,
                None::<&str>,
            )?;
            let reset_pos = MenuItem::with_id(
                app,
                "reset_overlay_pos",
                "重置悬浮窗位置 / Reset Position",
                true,
                None::<&str>,
            )?;
            let quit = MenuItem::with_id(app, "quit", "退出 / Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_main, &toggle_overlay, &reset_pos, &quit])?;

            let mut tray_builder = TrayIconBuilder::with_id("main")
                .menu(&menu)
                .tooltip("PlayScholar")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.unminimize();
                            let _ = main_win.show();
                            let _ = main_win.set_focus();
                        }
                    }
                })
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show_main" => {
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.unminimize();
                            let _ = main_win.show();
                            let _ = main_win.set_focus();
                        }
                    }
                    "toggle_overlay" => {
                        let store = app.state::<OverlayStore>();
                        let current_visible =
                            store.0.lock().unwrap_or_else(|e| e.into_inner()).visible;
                        let _ = set_overlay_visible(app.clone(), store, !current_visible);
                    }
                    "reset_overlay_pos" => {
                        let store = app.state::<OverlayStore>();
                        let _ = reset_overlay_position(app.clone(), store);
                    }
                    "quit" => {
                        tts::clear_session_tts_cache();
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;
            pomodoro::launch(app.handle().clone());
            app.manage(StartupReady);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            startup_ready,
            get_app_runtime_info,
            get_overlay_state,
            get_mcp_binary_path,
            set_overlay_visible,
            set_overlay_click_through,
            reset_overlay_position,
            set_overlay_profile,
            set_auto_switch_enabled,
            set_mouse_side_mode,
            set_wheel_mode_enabled,
            set_gamepad_enabled,
            set_gamepad_chord,
            set_gamepad_bindings,
            set_gamepad_study_mode,
            notify_card_reviewed,
            trigger_panic_mode,
            get_foreground_exe,
            list_running_window_processes,
            get_autostart_enabled,
            set_autostart_enabled,
            list_courses,
            create_course,
            ensure_course_learn_deck,
            delete_course,
            list_decks,
            create_deck,
            create_vocab_deck,
            update_vocab_deck_config,
            get_vocab_daily_new_counts,
            read_vocab_audio_base64,
            rename_deck,
            update_deck_exam,
            delete_deck,
            list_cards,
            upsert_card,
            import_cards_batch,
            delete_card,
            batch_delete_cards,
            batch_move_cards,
            toggle_card_flag,
            toggle_card_suspended,
            set_card_importance,
            submit_card_review,
            save_card_blitz_batch,
            undo_last_review,
            get_today_stats,
            db::gamification::rewards,
            companion::companion_notice,
            db::stats::get_study_summary,
            db::stats::get_study_timeline,
            db::stats::get_study_trends,
            db::stats::list_study_sessions,
            db::stats::get_study_session_report,
            db::stats::record_study_activity,
            pomodoro::pomodoro,
            db::todos::todo_command,
            db::todos::interval_samples,
            db::goals::list_study_goals,
            db::goals::get_goals_evaluation,
            db::goals::upsert_study_goal,
            db::goals::delete_study_goal,
            db::goals::get_goal_memory_samples,
            get_study_progress,
            get_overlay_scope_progress,
            get_daily_study_summary,
            get_study_analytics,
            list_review_logs_for_optimizer,
            reset_study_progress,
            import_apkg_deck,
            preview_apkg_fields,
            import_apkg_vocab_deck,
            export_full_backup_base64,
            import_full_backup_base64,
            list_game_profiles,
            upsert_game_profile,
            delete_game_profile,
            save_overlay_geometry,
            reset_builtin_profile,
            get_ai_settings,
            save_ai_settings,
            create_document_with_pages,
            reassign_document_deck,
            delete_document,
            list_documents,
            list_document_pages,
            list_knowledge_points,
            save_chunk_audit_result,
            append_missing_knowledge_points,
            toggle_knowledge_point_status,
            set_kp_importance,
            get_deck_exam_context,
            save_deck_exam_context,
            update_kp_priorities,
            get_page_image_data_url,
            list_knowledge_units,
            list_buffered_questions,
            enqueue_buffered_questions,
            discard_buffered_question,
            clear_buffered_questions,
            submit_dynamic_attempt,
            list_dynamic_attempts,
            get_dynamic_stats_summary,
            toggle_kp_mastery_suspended,
            reset_dynamic_mastery,
            db::curriculum::get_curriculum_overview,
            db::curriculum::get_lesson_steps,
            db::curriculum::get_next_overlay_curriculum_bundles,
            db::curriculum::save_curriculum_outline,
            db::curriculum::delete_curriculum_module,
            db::curriculum::delete_curriculum_course,
            db::curriculum::save_lesson_generated_content,
            db::curriculum::import_curriculum_tree,
            db::curriculum::insert_curriculum_rescue_step,
            db::curriculum::complete_curriculum_step,
            db::curriculum::complete_curriculum_lesson,
            db::curriculum::unlock_curriculum_lesson,
            db::curriculum::set_deck_learning_mode,
            db::curriculum::retrofit_deck_into_curriculum,
            parser::convert_pptx_to_pdf_native,
            ai_proxy::proxy_http_json,
            ai_proxy::proxy_http_stream,
            tts::synthesize_edge_tts,
            tts::save_voice_reference_audio,
            tts::delete_voice_reference_audio,
            tts::synthesize_custom_tts,
            get_voice_settings_json,
            save_voice_settings_json,
            fonts::list_font_packs,
            fonts::download_font_pack,
            fonts::import_font_bytes,
            fonts::read_font_file,
            fonts::delete_font_pack,
            fonts::delete_custom_font,
            smart_trigger::get_smart_trigger_settings,
            smart_trigger::save_smart_trigger_settings,
            smart_trigger::test_smart_trigger_ocr,
            smart_trigger::capture_visual_fingerprint,
            audio_ducking::get_audio_ducking_config,
            audio_ducking::save_audio_ducking_config,
            session_feedback::get_feedback_settings,
            session_feedback::save_feedback_settings,
            session_feedback::trigger_gamepad_rumble,
            session_feedback::record_game_session_review,
            sync::get_sync_settings,
            sync::save_sync_settings,
            sync::test_webdav_connection,
            sync::webdav_push_backup,
            sync::webdav_pull_backup,
            sync::ankiconnect_ping,
            sync::ankiconnect_pull_deck,
            sync::ankiconnect_push_deck,
            wordbooks::list_online_wordbooks,
            wordbooks::download_online_wordbook,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PlayScholar");
}
