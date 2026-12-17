use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::DbState;

pub const PROFILES_CHANGED_EVENT: &str = "playscholar://profiles-changed";

fn default_prev_option() -> String {
    "Alt+Q".to_string()
}

fn default_next_option() -> String {
    "Alt+E".to_string()
}

fn default_replay_voice() -> String {
    "MouseX1".to_string()
}

fn default_undo_hotkey() -> String {
    "Ctrl+Alt+Z".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileHotkeys {
    pub panic: String,
    pub toggle_lock: String,
    pub flip: String,
    pub peek_source: String,
    pub flag_review: String,
    #[serde(default = "default_replay_voice")]
    pub replay_voice: String,
    #[serde(default = "default_prev_option")]
    pub prev_option: String,
    #[serde(default = "default_next_option")]
    pub next_option: String,
    #[serde(default = "default_undo_hotkey")]
    pub undo: String,
    pub choices: [String; 4],
}

impl Default for ProfileHotkeys {
    fn default() -> Self {
        Self {
            panic: "Alt+Backquote".to_string(),
            toggle_lock: "Ctrl+Shift+L".to_string(),
            flip: "MouseX2".to_string(),
            peek_source: "Alt+P".to_string(),
            flag_review: "Alt+F".to_string(),
            replay_voice: "MouseX1".to_string(),
            prev_option: "MouseWheelUp".to_string(),
            next_option: "MouseWheelDown".to_string(),
            undo: default_undo_hotkey(),
            choices: ["".to_string(), "".to_string(), "".to_string(), "".to_string()],
        }
    }
}

fn default_safety_tier() -> String {
    "online_strict".to_string()
}

fn default_emulator_pause_key() -> String {
    "F5".to_string()
}

fn default_auto_pause_card_quota() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameProfileRecord {
    pub id: String,
    pub name: String,
    pub archetype: String,
    #[serde(default)]
    pub overlay_layout: Option<String>,
    #[serde(default)]
    pub allow_collapse: Option<bool>,
    pub is_builtin: bool,
    pub process_names: Vec<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub opacity: f64,
    pub click_through_default: bool,
    pub hover_wakeup_ms: Option<u64>,
    pub card_filter: String,
    pub hotkeys: ProfileHotkeys,
    #[serde(default = "default_safety_tier")]
    pub safety_tier: String,
    #[serde(default = "default_emulator_pause_key")]
    pub emulator_pause_key: String,
    #[serde(default)]
    pub auto_pause_on_study: bool,
    #[serde(default)]
    pub dpad_realtime_enabled: bool,
    #[serde(default)]
    pub auto_pause_interval_sec: u32,
    #[serde(default = "default_auto_pause_card_quota")]
    pub auto_pause_card_quota: u32,
}

fn emit_profiles_changed(app: &AppHandle) {
    let _ = app.emit(PROFILES_CHANGED_EVENT, ());
}

pub fn init_profiles_table(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS game_profiles (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            archetype TEXT NOT NULL CHECK(archetype IN ('turn_based', 'action_bar', 'desktop_card')),
            is_builtin INTEGER NOT NULL DEFAULT 0,
            process_names_json TEXT NOT NULL DEFAULT '[]',
            x INTEGER NOT NULL DEFAULT 40,
            y INTEGER NOT NULL DEFAULT 40,
            width INTEGER NOT NULL DEFAULT 400,
            height INTEGER NOT NULL DEFAULT 360,
            opacity REAL NOT NULL DEFAULT 0.86,
            click_through_default INTEGER NOT NULL DEFAULT 1,
            hover_wakeup_ms INTEGER,
            card_filter TEXT NOT NULL DEFAULT 'all',
            hotkeys_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        ",
    )
    .map_err(|e| format!("game_profiles migration failed: {e}"))?;

    // Safe additive migrations for Policy Engine & Emulator Pause fields
    fn ensure_col_with_flag(conn: &Connection, col: &str, def: &str) -> Result<bool, String> {
        let has_col: bool = conn
            .prepare("PRAGMA table_info(game_profiles)")
            .and_then(|mut stmt| {
                let cols: Vec<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                Ok(cols.iter().any(|c| c == col))
            })
            .unwrap_or(false);
        if !has_col {
            conn.execute(&format!("ALTER TABLE game_profiles ADD COLUMN {col} {def}"), [])
                .map_err(|e| format!("Failed adding {col} to game_profiles: {e}"))?;
            return Ok(true);
        }
        Ok(false)
    }

    fn ensure_col(conn: &Connection, col: &str, def: &str) -> Result<(), String> {
        let _ = ensure_col_with_flag(conn, col, def)?;
        Ok(())
    }

    ensure_col(conn, "overlay_layout", "TEXT")?;
    ensure_col(conn, "allow_collapse", "INTEGER")?;
    ensure_col(conn, "safety_tier", "TEXT NOT NULL DEFAULT 'online_strict'")?;
    ensure_col(conn, "emulator_pause_key", "TEXT NOT NULL DEFAULT 'F5'")?;
    ensure_col(conn, "auto_pause_on_study", "INTEGER NOT NULL DEFAULT 0")?;
    let added_dpad = ensure_col_with_flag(conn, "dpad_realtime_enabled", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_col(conn, "auto_pause_interval_sec", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_col(conn, "auto_pause_card_quota", "INTEGER NOT NULL DEFAULT 1")?;

    // Enable D-Pad realtime by default for existing switch_emulator profile on first migration
    if added_dpad {
        let _ = conn.execute(
            "UPDATE game_profiles SET dpad_realtime_enabled = 1 WHERE id = 'switch_emulator'",
            [],
        );
    }

    seed_default_profiles_if_missing(conn)?;
    migrate_missing_replay_voice_hotkeys(conn)?;
    Ok(())
}

/// One-time safe migration: for existing profiles saved before `replayVoice` existed,
/// assign `MouseX1` (后侧键) to `replayVoice` (moving `peekSource` off `MouseX1` to `Alt+P` if needed),
/// or fallback to `Alt+R` if `MouseX1` is already bound to a primary navigation/confirm key.
fn migrate_missing_replay_voice_hotkeys(conn: &Connection) -> Result<(), String> {
    let rows: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, hotkeys_json FROM game_profiles")
            .map_err(|e| e.to_string())?;
        let iter = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        iter.filter_map(|r| r.ok()).collect()
    };

    for (id, raw_json) in rows {
        if raw_json.contains("\"replayVoice\"") {
            continue;
        }
        let Ok(mut hk) = serde_json::from_str::<ProfileHotkeys>(&raw_json) else {
            continue;
        };
        let x1_used_by_primary = hk.flip.eq_ignore_ascii_case("MouseX1")
            || hk.prev_option.eq_ignore_ascii_case("MouseX1")
            || hk.next_option.eq_ignore_ascii_case("MouseX1")
            || hk.panic.eq_ignore_ascii_case("MouseX1")
            || hk.toggle_lock.eq_ignore_ascii_case("MouseX1")
            || hk.choices.iter().any(|c| c.eq_ignore_ascii_case("MouseX1"));

        if !x1_used_by_primary {
            if hk.peek_source.eq_ignore_ascii_case("MouseX1") {
                hk.peek_source = "Alt+P".to_string();
            }
            if hk.flag_review.eq_ignore_ascii_case("MouseX1") {
                hk.flag_review = "Alt+F".to_string();
            }
            hk.replay_voice = "MouseX1".to_string();
        } else {
            hk.replay_voice = "Alt+R".to_string();
        }

        if let Ok(updated_json) = serde_json::to_string(&hk) {
            let _ = conn.execute(
                "UPDATE game_profiles SET hotkeys_json = ?1 WHERE id = ?2",
                params![updated_json, id],
            );
        }
    }
    Ok(())
}

fn default_profiles() -> Vec<GameProfileRecord> {
    vec![
        GameProfileRecord {
            id: "turn_based".to_string(),
            name: "回合制 / 策略卡牌 (Turn-Based)".to_string(),
            archetype: "turn_based".to_string(),
            overlay_layout: None,
            allow_collapse: None,
            is_builtin: true,
            process_names: vec!["Shadowverse.exe".to_string(), "Hearthstone.exe".to_string()],
            x: 32,
            y: 90,
            width: 420,
            height: 460,
            opacity: 0.68,
            click_through_default: true,
            hover_wakeup_ms: Some(250),
            card_filter: "all".to_string(),
            hotkeys: ProfileHotkeys {
                panic: "Alt+Backquote".to_string(),
                toggle_lock: "Ctrl+Shift+L".to_string(),
                flip: "Alt+Space".to_string(),
                peek_source: "Alt+P".to_string(),
                flag_review: "Alt+F".to_string(),
                replay_voice: "MouseX1".to_string(),
                prev_option: "Alt+Q".to_string(),
                next_option: "Alt+E".to_string(),
                undo: default_undo_hotkey(),
                choices: [
                    "Alt+1".to_string(),
                    "Alt+2".to_string(),
                    "Alt+3".to_string(),
                    "Alt+4".to_string(),
                ],
            },
            safety_tier: "online_strict".to_string(),
            emulator_pause_key: "F5".to_string(),
            auto_pause_on_study: false,
            dpad_realtime_enabled: false,
            auto_pause_interval_sec: 0,
            auto_pause_card_quota: 1,
        },
        GameProfileRecord {
            id: "action_bar".to_string(),
            name: "实时动作 / 竞技 MOBA (Action Bar)".to_string(),
            archetype: "action_bar".to_string(),
            overlay_layout: None,
            allow_collapse: None,
            is_builtin: true,
            process_names: vec!["dwrg.exe".to_string(), "League of Legends.exe".to_string()],
            x: 240,
            y: 16,
            width: 760,
            height: 280,
            opacity: 0.58,
            click_through_default: true,
            hover_wakeup_ms: None,
            card_filter: "mcq".to_string(),
            hotkeys: ProfileHotkeys {
                panic: "Alt+Backquote".to_string(),
                toggle_lock: "Ctrl+Shift+L".to_string(),
                flip: "Alt+Space".to_string(),
                peek_source: "Alt+P".to_string(),
                flag_review: "Alt+F".to_string(),
                replay_voice: "MouseX1".to_string(),
                prev_option: "Alt+Q".to_string(),
                next_option: "Alt+E".to_string(),
                undo: default_undo_hotkey(),
                choices: [
                    "Alt+1".to_string(),
                    "Alt+2".to_string(),
                    "Alt+3".to_string(),
                    "Alt+4".to_string(),
                ],
            },
            safety_tier: "online_strict".to_string(),
            emulator_pause_key: "F5".to_string(),
            auto_pause_on_study: false,
            dpad_realtime_enabled: false,
            auto_pause_interval_sec: 0,
            auto_pause_card_quota: 1,
        },
        GameProfileRecord {
            id: "switch_emulator".to_string(),
            name: "Switch 模拟器 / Ryujinx (手柄盲操)".to_string(),
            archetype: "turn_based".to_string(),
            overlay_layout: None,
            allow_collapse: None,
            is_builtin: true,
            process_names: vec![
                "Ryujinx.exe".to_string(),
                "yuzu.exe".to_string(),
                "eden.exe".to_string(),
                "suyu.exe".to_string(),
                "citron.exe".to_string(),
            ],
            x: 28,
            y: 72,
            width: 420,
            height: 460,
            opacity: 0.68,
            click_through_default: true,
            hover_wakeup_ms: None,
            card_filter: "all".to_string(),
            hotkeys: ProfileHotkeys {
                panic: "Alt+Backquote".to_string(),
                toggle_lock: "Ctrl+Shift+L".to_string(),
                flip: "Alt+Space".to_string(),
                peek_source: "Alt+P".to_string(),
                flag_review: "Alt+F".to_string(),
                replay_voice: "MouseX1".to_string(),
                prev_option: "Alt+Q".to_string(),
                next_option: "Alt+E".to_string(),
                undo: default_undo_hotkey(),
                choices: [
                    "Alt+1".to_string(),
                    "Alt+2".to_string(),
                    "Alt+3".to_string(),
                    "Alt+4".to_string(),
                ],
            },
            safety_tier: "offline_emulator".to_string(),
            emulator_pause_key: "F5".to_string(),
            auto_pause_on_study: true,
            dpad_realtime_enabled: true,
            auto_pause_interval_sec: 0,
            auto_pause_card_quota: 1,
        },
        GameProfileRecord {
            id: "desktop_card".to_string(),
            name: "通用桌面 / 伴学模式 (Desktop)".to_string(),
            archetype: "desktop_card".to_string(),
            overlay_layout: None,
            allow_collapse: None,
            is_builtin: true,
            process_names: vec![],
            x: 60,
            y: 60,
            width: 400,
            height: 380,
            opacity: 0.76,
            click_through_default: false,
            hover_wakeup_ms: None,
            card_filter: "all".to_string(),
            hotkeys: ProfileHotkeys {
                panic: "Ctrl+Shift+H".to_string(),
                toggle_lock: "Ctrl+Shift+L".to_string(),
                flip: "Alt+Space".to_string(),
                peek_source: "Alt+P".to_string(),
                flag_review: "Alt+F".to_string(),
                replay_voice: "MouseX1".to_string(),
                prev_option: "Alt+Q".to_string(),
                next_option: "Alt+E".to_string(),
                undo: default_undo_hotkey(),
                choices: [
                    "Alt+1".to_string(),
                    "Alt+2".to_string(),
                    "Alt+3".to_string(),
                    "Alt+4".to_string(),
                ],
            },
            safety_tier: "online_strict".to_string(),
            emulator_pause_key: "F5".to_string(),
            auto_pause_on_study: false,
            dpad_realtime_enabled: false,
            auto_pause_interval_sec: 0,
            auto_pause_card_quota: 1,
        },
    ]
}

fn seed_default_profiles_if_missing(conn: &Connection) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    for p in default_profiles() {
        let procs_json = serde_json::to_string(&p.process_names).unwrap_or_else(|_| "[]".into());
        let hotkeys_json = serde_json::to_string(&p.hotkeys).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO game_profiles (
                id, name, archetype, is_builtin, process_names_json,
                x, y, width, height, opacity, click_through_default,
                hover_wakeup_ms, card_filter, hotkeys_json, created_at,
                safety_tier, emulator_pause_key, auto_pause_on_study,
                dpad_realtime_enabled, auto_pause_interval_sec, auto_pause_card_quota
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
            params![
                &p.id,
                &p.name,
                &p.archetype,
                if p.is_builtin { 1 } else { 0 },
                &procs_json,
                p.x,
                p.y,
                p.width as i64,
                p.height as i64,
                p.opacity,
                if p.click_through_default { 1 } else { 0 },
                p.hover_wakeup_ms.map(|v| v as i64),
                &p.card_filter,
                &hotkeys_json,
                &now,
                &p.safety_tier,
                &p.emulator_pause_key,
                if p.auto_pause_on_study { 1 } else { 0 },
                if p.dpad_realtime_enabled { 1 } else { 0 },
                p.auto_pause_interval_sec as i64,
                p.auto_pause_card_quota.max(1) as i64
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn row_to_profile(row: &rusqlite::Row<'_>) -> rusqlite::Result<GameProfileRecord> {
    let procs_json: String = row.get(4)?;
    let hotkeys_json: String = row.get(13)?;
    let process_names = serde_json::from_str::<Vec<String>>(&procs_json).unwrap_or_default();
    let hotkeys = serde_json::from_str::<ProfileHotkeys>(&hotkeys_json).unwrap_or_else(|_| ProfileHotkeys {
        panic: "Alt+Backquote".into(),
        toggle_lock: "Ctrl+Shift+L".into(),
        flip: "Alt+Space".into(),
        peek_source: "Alt+P".into(),
        flag_review: "Alt+F".into(),
        replay_voice: "MouseX1".into(),
        prev_option: "Alt+Q".into(),
        next_option: "Alt+E".into(),
        undo: default_undo_hotkey(),
        choices: ["Alt+1".into(), "Alt+2".into(), "Alt+3".into(), "Alt+4".into()],
    });

    Ok(GameProfileRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        archetype: row.get(2)?,
        overlay_layout: row.get(20)?,
        allow_collapse: row.get(21)?,
        is_builtin: row.get::<_, i64>(3)? != 0,
        process_names,
        x: row.get(5)?,
        y: row.get(6)?,
        width: row.get::<_, i64>(7)?.max(240) as u32,
        height: row.get::<_, i64>(8)?.max(120) as u32,
        opacity: row.get(9)?,
        click_through_default: row.get::<_, i64>(10)? != 0,
        hover_wakeup_ms: row.get::<_, Option<i64>>(11)?.map(|v| v.max(0) as u64),
        card_filter: row.get(12)?,
        hotkeys,
        safety_tier: row
            .get::<_, Option<String>>(14)?
            .unwrap_or_else(default_safety_tier),
        emulator_pause_key: row
            .get::<_, Option<String>>(15)?
            .unwrap_or_else(default_emulator_pause_key),
        auto_pause_on_study: row.get::<_, Option<i64>>(16)?.unwrap_or(0) != 0,
        dpad_realtime_enabled: row.get::<_, Option<i64>>(17)?.unwrap_or(0) != 0,
        auto_pause_interval_sec: row.get::<_, Option<i64>>(18)?.unwrap_or(0).max(0) as u32,
        auto_pause_card_quota: row.get::<_, Option<i64>>(19)?.unwrap_or(1).max(1) as u32,
    })
}

pub fn query_all_profiles(conn: &Connection) -> Result<Vec<GameProfileRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, name, archetype, is_builtin, process_names_json,
                    x, y, width, height, opacity, click_through_default,
                    hover_wakeup_ms, card_filter, hotkeys_json,
                    safety_tier, emulator_pause_key, auto_pause_on_study,
                    dpad_realtime_enabled, auto_pause_interval_sec, auto_pause_card_quota, overlay_layout, allow_collapse
             FROM game_profiles
             ORDER BY is_builtin DESC, created_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], row_to_profile)
        .map_err(|e| e.to_string())?;

    let mut profiles = Vec::new();
    for item in rows {
        profiles.push(item.map_err(|e| e.to_string())?);
    }
    Ok(profiles)
}

pub fn find_profile_by_id(
    conn: &Connection,
    profile_id: &str,
) -> Result<Option<GameProfileRecord>, String> {
    conn.query_row(
        "SELECT id, name, archetype, is_builtin, process_names_json,
                x, y, width, height, opacity, click_through_default,
                hover_wakeup_ms, card_filter, hotkeys_json,
                safety_tier, emulator_pause_key, auto_pause_on_study,
                dpad_realtime_enabled, auto_pause_interval_sec, auto_pause_card_quota, overlay_layout, allow_collapse
         FROM game_profiles WHERE id = ?1",
        params![profile_id],
        row_to_profile,
    )
    .optional()
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_game_profiles(db: State<'_, DbState>) -> Result<Vec<GameProfileRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    query_all_profiles(&conn)
}

#[tauri::command]
pub fn upsert_game_profile(
    app: AppHandle,
    db: State<'_, DbState>,
    profile: GameProfileRecord,
) -> Result<GameProfileRecord, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let now = Utc::now().to_rfc3339();
    let id = if profile.id.trim().is_empty() {
        format!(
            "profile_{:x}",
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        )
    } else {
        profile.id.clone()
    };
    let procs_json =
        serde_json::to_string(&profile.process_names).unwrap_or_else(|_| "[]".to_string());
    let hotkeys_json = serde_json::to_string(&profile.hotkeys).map_err(|e| e.to_string())?;

    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM game_profiles WHERE id = ?1",
            params![&id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if exists.is_some() {
        conn.execute(
            "UPDATE game_profiles SET
                name = ?1, archetype = ?2, process_names_json = ?3,
                x = ?4, y = ?5, width = ?6, height = ?7,
                opacity = ?8, click_through_default = ?9,
                hover_wakeup_ms = ?10, card_filter = ?11, hotkeys_json = ?12,
                safety_tier = ?13, emulator_pause_key = ?14, auto_pause_on_study = ?15,
                dpad_realtime_enabled = ?16, auto_pause_interval_sec = ?17, auto_pause_card_quota = ?18,
                overlay_layout = ?20, allow_collapse = ?21
             WHERE id = ?19",
            params![
                &profile.name,
                &profile.archetype,
                &procs_json,
                profile.x,
                profile.y,
                profile.width as i64,
                profile.height as i64,
                profile.opacity.clamp(0.25, 1.0),
                if profile.click_through_default { 1 } else { 0 },
                profile.hover_wakeup_ms.map(|v| v as i64),
                &profile.card_filter,
                &hotkeys_json,
                &profile.safety_tier,
                &profile.emulator_pause_key,
                if profile.auto_pause_on_study { 1 } else { 0 },
                if profile.dpad_realtime_enabled { 1 } else { 0 },
                profile.auto_pause_interval_sec as i64,
                profile.auto_pause_card_quota.max(1) as i64,
                &id,
                &profile.overlay_layout,
                profile.allow_collapse
            ],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO game_profiles (
                id, name, archetype, is_builtin, process_names_json,
                x, y, width, height, opacity, click_through_default,
                hover_wakeup_ms, card_filter, hotkeys_json, created_at,
                safety_tier, emulator_pause_key, auto_pause_on_study,
                dpad_realtime_enabled, auto_pause_interval_sec, auto_pause_card_quota, overlay_layout, allow_collapse
            ) VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
            params![
                &id,
                &profile.name,
                &profile.archetype,
                &procs_json,
                profile.x,
                profile.y,
                profile.width as i64,
                profile.height as i64,
                profile.opacity.clamp(0.25, 1.0),
                if profile.click_through_default { 1 } else { 0 },
                profile.hover_wakeup_ms.map(|v| v as i64),
                &profile.card_filter,
                &hotkeys_json,
                &now,
                &profile.safety_tier,
                &profile.emulator_pause_key,
                if profile.auto_pause_on_study { 1 } else { 0 },
                if profile.dpad_realtime_enabled { 1 } else { 0 },
                profile.auto_pause_interval_sec as i64,
                profile.auto_pause_card_quota.max(1) as i64,
                &profile.overlay_layout,
                profile.allow_collapse
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    let saved = find_profile_by_id(&conn, &id)?
        .ok_or_else(|| "Failed to reload saved profile".to_string())?;
    drop(conn);

    // Re-apply active profile settings (hotkeys + policy tier + emulator pause key) immediately
    let active_id = app
        .state::<crate::overlay::OverlayStore>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .active_profile_id
        .clone();
    if saved.id == active_id {
        crate::overlay::apply_profile_record(&app, &saved);
    }

    emit_profiles_changed(&app);
    Ok(saved)
}

#[tauri::command]
pub fn delete_game_profile(
    app: AppHandle,
    db: State<'_, DbState>,
    profile_id: String,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "DELETE FROM game_profiles WHERE id = ?1 AND is_builtin = 0",
        params![&profile_id],
    )
    .map_err(|e| e.to_string())?;
    emit_profiles_changed(&app);
    Ok(())
}

/// Persists the overlay window's current logical position & size into the given profile
/// only when the window is visible, has valid on-screen coordinates, and actually changed.
pub fn persist_overlay_geometry_if_changed(
    app: &AppHandle,
    profile_id: &str,
) -> Result<bool, String> {
    let overlay = match app.get_webview_window("overlay") {
        Some(w) => w,
        None => return Ok(false),
    };
    if !overlay.is_visible().unwrap_or(false) {
        return Ok(false);
    }
    let scale = overlay.scale_factor().unwrap_or(1.0);
    let pos = overlay.outer_position().map_err(|e| e.to_string())?;
    let size = overlay.outer_size().map_err(|e| e.to_string())?;
    let logical_x = (pos.x as f64 / scale).round() as i32;
    let logical_y = (pos.y as f64 / scale).round() as i32;
    let logical_w = (size.width as f64 / scale).round() as i64;
    let logical_h = (size.height as f64 / scale).round() as i64;

    // Ignore Windows minimized (-32000, -32000) or collapsed zero-size states
    if logical_x < -10_000 || logical_y < -10_000 || logical_w < 120 || logical_h < 80 {
        return Ok(false);
    }

    let db = app.state::<DbState>();
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let existing = find_profile_by_id(&conn, profile_id)?;
    if let Some(ref rec) = existing {
        if rec.x == logical_x
            && rec.y == logical_y
            && i64::from(rec.width) == logical_w
            && i64::from(rec.height) == logical_h
        {
            return Ok(false);
        }
    } else {
        return Ok(false);
    }

    conn.execute(
        "UPDATE game_profiles SET x = ?1, y = ?2, width = ?3, height = ?4 WHERE id = ?5",
        params![logical_x, logical_y, logical_w, logical_h, profile_id],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);

    emit_profiles_changed(app);
    Ok(true)
}

#[tauri::command]
pub fn save_overlay_geometry(
    app: AppHandle,
    db: State<'_, DbState>,
    profile_id: String,
) -> Result<GameProfileRecord, String> {
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())?;
    let scale = overlay.scale_factor().unwrap_or(1.0);
    let pos = overlay.outer_position().map_err(|e| e.to_string())?;
    let size = overlay.outer_size().map_err(|e| e.to_string())?;
    let logical_x = (pos.x as f64 / scale).round() as i32;
    let logical_y = (pos.y as f64 / scale).round() as i32;
    let logical_w = (size.width as f64 / scale).round() as i64;
    let logical_h = (size.height as f64 / scale).round() as i64;

    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "UPDATE game_profiles SET x = ?1, y = ?2, width = ?3, height = ?4 WHERE id = ?5",
        params![logical_x, logical_y, logical_w, logical_h, &profile_id],
    )
    .map_err(|e| e.to_string())?;

    let saved = find_profile_by_id(&conn, &profile_id)?
        .ok_or_else(|| "Profile not found".to_string())?;
    emit_profiles_changed(&app);
    Ok(saved)
}

#[tauri::command]
pub fn reset_builtin_profile(
    app: AppHandle,
    db: State<'_, DbState>,
    profile_id: String,
) -> Result<GameProfileRecord, String> {
    let template = default_profiles()
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or_else(|| "Not a builtin profile".to_string())?;
    upsert_game_profile(app, db, template)
}
