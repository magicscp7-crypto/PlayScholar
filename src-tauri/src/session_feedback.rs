use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Instant;
use tauri::State;

use crate::db::DbState;

pub const GAME_SESSION_REPORT_EVENT: &str = "playscholar://game-session-report";
const SETTINGS_KEY: &str = "feedback_settings_v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct FeedbackSettings {
    pub gamepad_rumble_enabled: bool,
    pub session_report_enabled: bool,
    pub min_cards_for_report: u32,
}

impl Default for FeedbackSettings {
    fn default() -> Self {
        Self {
            gamepad_rumble_enabled: false,
            session_report_enabled: false,
            min_cards_for_report: 3,
        }
    }
}

impl FeedbackSettings {
    pub fn clamped(&self) -> Self {
        Self {
            gamepad_rumble_enabled: self.gamepad_rumble_enabled,
            session_report_enabled: self.session_report_enabled,
            min_cards_for_report: self.min_cards_for_report.clamp(1, 50),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GameSessionReport {
    pub exe_name: String,
    pub display_name: String,
    pub duration_min: u32,
    pub elapsed_ms: i64,
    pub study_ms: i64,
    pub improved: i64,
    pub mastered: i64,
    pub reviewed_count: u32,
    pub correct_count: u32,
    pub wrong_count: u32,
    pub accuracy_pct: u32,
}

#[derive(Debug, Clone)]
struct ActiveGameSession {
    key: String,
    exe_name: String,
    pid: u32,
    started_at: Instant,
    reviewed_count: u32,
    correct_count: u32,
    wrong_count: u32,
}

fn is_ignored_exe(exe_name: &str) -> bool {
    let trimmed = exe_name.trim();
    if trimmed.is_empty() {
        return true;
    }
    matches!(
        trimmed.to_ascii_lowercase().as_str(),
        "playscholar.exe"
            | "explorer.exe"
            | "searchhost.exe"
            | "shellexperiencehost.exe"
            | "startmenuexperiencehost.exe"
            | "applicationframehost.exe"
            | "lockapp.exe"
            | "taskmgr.exe"
            | "dwm.exe"
            | "textinputhost.exe"
    )
}

fn exe_to_display_name(exe_name: &str) -> String {
    let trimmed = exe_name.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with(".exe") && trimmed.len() > 4 {
        trimmed[..trimmed.len() - 4].to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Debug, Default)]
pub struct GameSessionTracker {
    active: Option<ActiveGameSession>,
}

impl GameSessionTracker {
    pub fn new() -> Self {
        Self { active: None }
    }

    pub fn tracked_pid(&self) -> Option<u32> {
        self.active.as_ref().map(|s| s.pid)
    }

    pub fn on_foreground_game(&mut self, exe_name: &str, pid: u32, now: Instant) {
        if pid == 0 || is_ignored_exe(exe_name) {
            return;
        }
        let trimmed = exe_name.trim();
        if let Some(ref cur) = self.active {
            if cur.pid == pid && cur.exe_name.eq_ignore_ascii_case(trimmed) {
                return;
            }
        }
        self.active = Some(ActiveGameSession {
            key: crate::db::generate_id("game"),
            exe_name: trimmed.to_string(),
            pid,
            started_at: now,
            reviewed_count: 0,
            correct_count: 0,
            wrong_count: 0,
        });
    }

    pub fn persist(
        &mut self,
        db: &Connection,
        end: bool,
        instant: Instant,
    ) -> rusqlite::Result<()> {
        let Some(s) = self.active.as_mut() else {
            return Ok(());
        };
        let b = chrono::Utc::now().timestamp_millis();
        let a = b - instant.saturating_duration_since(s.started_at).as_millis() as i64;
        crate::db::stats::session(
            db,
            &s.key,
            "game",
            a,
            b,
            end,
            Some(&exe_to_display_name(&s.exe_name)),
        )?;
        Ok(())
    }
    pub fn close(
        &mut self,
        db: &Connection,
        cfg: &FeedbackSettings,
        instant: Instant,
    ) -> Option<GameSessionReport> {
        self.persist(db, true, instant).ok()?;
        let key = self.active.as_ref()?.key.clone();
        let m = crate::db::stats::report(db, &key).ok()?;
        let s = self.active.as_mut()?;
        s.reviewed_count = m.attempts as u32;
        s.correct_count = m.correct as u32;
        s.wrong_count = (m.objective - m.correct) as u32;
        let mut r = self.check_process_exit(false, cfg, instant)?;
        r.elapsed_ms = m.elapsed;
        r.study_ms = m.total.unwrap_or(0);
        r.mastered = m.mastered;
        r.improved = m.improved;
        r.accuracy_pct = if m.objective > 0 {
            (100.0 * m.correct as f64 / m.objective as f64).round() as u32
        } else {
            0
        };
        Some(r)
    }

    pub fn record_review(&mut self, is_correct: bool, _now: Instant) {
        if let Some(session) = self.active.as_mut() {
            session.reviewed_count = session.reviewed_count.saturating_add(1);
            if is_correct {
                session.correct_count = session.correct_count.saturating_add(1);
            } else {
                session.wrong_count = session.wrong_count.saturating_add(1);
            }
        }
    }

    pub fn check_process_exit(
        &mut self,
        is_alive: bool,
        cfg: &FeedbackSettings,
        now: Instant,
    ) -> Option<GameSessionReport> {
        if is_alive {
            return None;
        }
        let session = self.active.take()?;
        let cfg = cfg.clamped();
        if !cfg.session_report_enabled || session.reviewed_count < cfg.min_cards_for_report {
            return None;
        }

        let elapsed_secs = now.saturating_duration_since(session.started_at).as_secs();
        let duration_min = ((elapsed_secs + 30) / 60).max(1) as u32;
        let accuracy_pct =
            ((session.correct_count as f64 / session.reviewed_count as f64) * 100.0).round() as u32;

        Some(GameSessionReport {
            display_name: exe_to_display_name(&session.exe_name),
            exe_name: session.exe_name,
            duration_min,
            elapsed_ms: 0,
            study_ms: 0,
            improved: 0,
            mastered: 0,
            reviewed_count: session.reviewed_count,
            correct_count: session.correct_count,
            wrong_count: session.wrong_count,
            accuracy_pct,
        })
    }
}

pub struct FeedbackStore {
    pub settings: Mutex<FeedbackSettings>,
    pub tracker: Mutex<GameSessionTracker>,
}

impl FeedbackStore {
    pub fn new(initial: FeedbackSettings) -> Self {
        Self {
            settings: Mutex::new(initial.clamped()),
            tracker: Mutex::new(GameSessionTracker::new()),
        }
    }

    pub fn is_rumble_enabled(&self) -> bool {
        self.settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .gamepad_rumble_enabled
    }
}

pub fn load_persisted_settings(conn: &Connection) -> FeedbackSettings {
    conn.query_row(
        "SELECT value_json FROM app_settings WHERE key = ?1",
        [SETTINGS_KEY],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|json| serde_json::from_str::<FeedbackSettings>(&json).ok())
    .map(|cfg| cfg.clamped())
    .unwrap_or_default()
}

fn persist_settings(conn: &Connection, cfg: &FeedbackSettings) -> Result<(), String> {
    let json = serde_json::to_string(cfg).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO app_settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        [SETTINGS_KEY, json.as_str()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_feedback_settings(store: State<'_, FeedbackStore>) -> FeedbackSettings {
    store
        .settings
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[tauri::command]
pub fn save_feedback_settings(
    db: State<'_, DbState>,
    store: State<'_, FeedbackStore>,
    settings: FeedbackSettings,
) -> Result<FeedbackSettings, String> {
    let clamped = settings.clamped();
    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        persist_settings(&conn, &clamped)?;
    }
    {
        let mut guard = store.settings.lock().unwrap_or_else(|e| e.into_inner());
        *guard = clamped.clone();
    }
    Ok(clamped)
}

#[tauri::command]
pub fn trigger_gamepad_rumble(
    store: State<'_, FeedbackStore>,
    kind: String,
    force_test: Option<bool>,
) -> bool {
    if !force_test.unwrap_or(false) && !store.is_rumble_enabled() {
        return false;
    }
    crate::platform::gamepad::trigger_rumble(&kind);
    true
}

#[tauri::command]
pub fn record_game_session_review(store: State<'_, FeedbackStore>, is_correct: bool) {
    let mut tracker = store.tracker.lock().unwrap_or_else(|e| e.into_inner());
    tracker.record_review(is_correct, Instant::now());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn disabled_report_returns_none() {
        let mut tracker = GameSessionTracker::new();
        let t0 = Instant::now();
        tracker.on_foreground_game("Hades2.exe", 4242, t0);
        for _ in 0..5 {
            tracker.record_review(true, t0 + Duration::from_secs(10));
        }
        let cfg = FeedbackSettings {
            gamepad_rumble_enabled: false,
            session_report_enabled: false,
            min_cards_for_report: 3,
        };
        let report = tracker.check_process_exit(false, &cfg, t0 + Duration::from_secs(600));
        assert!(report.is_none());
        assert_eq!(tracker.tracked_pid(), None);
    }

    #[test]
    fn below_min_cards_returns_none() {
        let mut tracker = GameSessionTracker::new();
        let t0 = Instant::now();
        tracker.on_foreground_game("eldenring.exe", 1001, t0);
        tracker.record_review(true, t0 + Duration::from_secs(30));
        tracker.record_review(false, t0 + Duration::from_secs(60));
        let cfg = FeedbackSettings {
            gamepad_rumble_enabled: false,
            session_report_enabled: true,
            min_cards_for_report: 3,
        };
        let report = tracker.check_process_exit(false, &cfg, t0 + Duration::from_secs(300));
        assert!(report.is_none());
        assert_eq!(tracker.tracked_pid(), None);
    }

    #[test]
    fn process_exit_emits_accurate_report_and_resets_tracker() {
        let mut tracker = GameSessionTracker::new();
        let t0 = Instant::now();
        // Shell and self exes should be ignored
        tracker.on_foreground_game("PlayScholar.exe", 99, t0);
        tracker.on_foreground_game("explorer.exe", 100, t0);
        assert_eq!(tracker.tracked_pid(), None);

        tracker.on_foreground_game("Balatro.exe", 7777, t0);
        assert_eq!(tracker.tracked_pid(), Some(7777));

        tracker.record_review(true, t0 + Duration::from_secs(60));
        tracker.record_review(true, t0 + Duration::from_secs(120));
        tracker.record_review(false, t0 + Duration::from_secs(180));
        tracker.record_review(true, t0 + Duration::from_secs(240));

        let cfg = FeedbackSettings {
            gamepad_rumble_enabled: true,
            session_report_enabled: true,
            min_cards_for_report: 3,
        };

        // Still alive -> None
        assert!(tracker
            .check_process_exit(true, &cfg, t0 + Duration::from_secs(300))
            .is_none());

        // Process exits at 12 minutes (720s)
        let report = tracker
            .check_process_exit(false, &cfg, t0 + Duration::from_secs(720))
            .expect("expected report on process exit");

        assert_eq!(report.exe_name, "Balatro.exe");
        assert_eq!(report.display_name, "Balatro");
        assert_eq!(report.duration_min, 12);
        assert_eq!(report.reviewed_count, 4);
        assert_eq!(report.correct_count, 3);
        assert_eq!(report.wrong_count, 1);
        assert_eq!(report.accuracy_pct, 75);

        // Tracker is reset after emitting
        assert_eq!(tracker.tracked_pid(), None);
        assert!(tracker
            .check_process_exit(false, &cfg, t0 + Duration::from_secs(725))
            .is_none());
    }

    #[test]
    fn config_clamping_bounds_min_cards() {
        let low = FeedbackSettings {
            gamepad_rumble_enabled: false,
            session_report_enabled: true,
            min_cards_for_report: 0,
        }
        .clamped();
        assert_eq!(low.min_cards_for_report, 1);

        let high = FeedbackSettings {
            gamepad_rumble_enabled: true,
            session_report_enabled: true,
            min_cards_for_report: 999,
        }
        .clamped();
        assert_eq!(high.min_cards_for_report, 50);

        let def = FeedbackSettings::default();
        assert!(!def.gamepad_rumble_enabled);
        assert!(!def.session_report_enabled);
        assert_eq!(def.min_cards_for_report, 3);
    }
}
