use crate::db::{emit_data_changed, generate_id, DbState};
use chrono::{Local, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    focus: u64,
    short: u64,
    long: u64,
    cycles: u64,
    auto: bool,
    sound: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            focus: 25,
            short: 5,
            long: 15,
            cycles: 4,
            auto: false,
            sound: true,
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Timer {
    id: String,
    phase: String,
    elapsed: u64,
    #[serde(default)]
    fraction: u64,
    total: u64,
    running: bool,
    cycles: u64,
    today: u64,
    day: String,
    config: Config,
}
struct Clock {
    timer: Timer,
    at: Instant,
    wall: i64,
    anchor: i64,
}

pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS pomodoro_sessions(id TEXT PRIMARY KEY,phase TEXT,planned_sec INTEGER,actual_sec INTEGER DEFAULT 0,completed INTEGER DEFAULT 0,started_at TEXT,ended_at TEXT);
 CREATE TABLE IF NOT EXISTS focus_days(day TEXT PRIMARY KEY,seconds INTEGER DEFAULT 0);")
}
fn total(db: &Connection, day: &str) -> rusqlite::Result<u64> {
    db.query_row(
        "SELECT IFNULL((SELECT seconds FROM focus_days WHERE day=?1),0)",
        [day],
        |r| r.get(0),
    )
}
fn start(t: &mut Timer, db: &Connection, phase: &str, run: bool) -> rusqlite::Result<()> {
    t.id = generate_id("session");
    t.elapsed = 0;
    t.fraction = 0;
    t.phase = phase.into();
    t.running = run;
    t.total = 60
        * match phase {
            "focus" => t.config.focus,
            "short" => t.config.short,
            "long" => t.config.long,
            _ => 0,
        };
    db.execute(
        "INSERT INTO pomodoro_sessions(id,phase,planned_sec,started_at) VALUES(?1,?2,?3,?4)",
        params![t.id, t.phase, t.total, Utc::now().to_rfc3339()],
    )?;
    Ok(())
}
fn finish(t: &mut Timer, db: &Connection, full: bool, advance: bool) -> rusqlite::Result<()> {
    if t.id.is_empty() {
        return Ok(());
    }
    let now = Utc::now().to_rfc3339();
    db.execute(
        "UPDATE pomodoro_sessions SET actual_sec=?1,completed=?2,ended_at=?3 WHERE id=?4",
        params![t.elapsed, full, now, t.id],
    )?;
    db.execute("UPDATE study_sessions SET closed=1 WHERE id=?1", [&t.id])?;
    let focus = t.phase == "focus";
    if full && focus {
        t.cycles += 1;
        db.execute(
            "INSERT OR IGNORE INTO study_events VALUES('pomodoro',?1,'global',?2)",
            params![t.id, now],
        )?;
    }
    if advance && t.phase != "free" {
        let next = if !focus {
            "focus"
        } else if full && t.cycles % t.config.cycles == 0 {
            "long"
        } else {
            "short"
        };
        start(t, db, next, focus && t.config.auto && full)?;
    } else {
        t.id.clear();
        t.phase.clear();
        t.elapsed = 0;
        t.fraction = 0;
        t.total = 0;
        t.running = false;
    }
    Ok(())
}
#[cfg(test)]
fn tick(t: &mut Timer, db: &Connection, diff: u64, now: i64) -> rusqlite::Result<bool> {
    advance(t, db, diff * 1000, (now - diff as i64) * 1000)
}
fn advance(t: &mut Timer, db: &Connection, delta: u64, start_ms: i64) -> rusqlite::Result<bool> {
    if !t.running {
        return Ok(false);
    }
    if delta > 5000 {
        t.running = false;
        return Ok(false);
    }
    let amount = if t.total == 0 {
        delta
    } else {
        delta.min((t.total.saturating_sub(t.elapsed) * 1000).saturating_sub(t.fraction))
    };
    t.elapsed += (t.fraction + amount) / 1000;
    t.fraction = (t.fraction + amount) % 1000;
    if matches!(t.phase.as_str(), "focus" | "free") {
        let end = start_ms + amount as i64;
        crate::db::stats::focus(db, &t.id, &t.phase, start_ms, end, false)?;
        let mut a = start_ms;
        while a < end {
            let day = chrono::DateTime::from_timestamp_millis(a)
                .unwrap()
                .with_timezone(&Local)
                .date_naive();
            let b = end.min(crate::db::stats::bounds(day).1);
            if b <= a {
                return Err(rusqlite::Error::InvalidQuery);
            }
            db.execute("INSERT INTO focus_millis VALUES(?1,?2) ON CONFLICT(day) DO UPDATE SET ms=ms+excluded.ms",params![day.to_string(),b-a])?;
            db.execute("INSERT OR REPLACE INTO focus_days SELECT day,ms/1000 FROM focus_millis WHERE day=?1",[day.to_string()])?;
            a = b;
        }
    }
    db.execute(
        "UPDATE pomodoro_sessions SET actual_sec=?1 WHERE id=?2",
        params![t.elapsed, t.id],
    )?;
    if t.total > 0 && t.elapsed >= t.total {
        finish(t, db, true, true)?;
        return Ok(true);
    }
    Ok(false)
}
fn update(app: &AppHandle, op: &str, config: Option<Config>) -> Result<Timer, String> {
    let clock = app.state::<Mutex<Clock>>();
    let mut c = clock.lock().unwrap();
    let instant = Instant::now();
    let wall = Utc::now().timestamp();
    let day = Local::now().date_naive().to_string();
    let mut t = c.timer.clone();
    if op == "get" {
        return Ok(t);
    }
    if op == "tick" && !t.running && day == t.day {
        return Ok(t);
    }
    let store = app.state::<DbState>();
    let db = store.0.lock().unwrap();
    let diff = instant.duration_since(c.at).as_millis() as u64;
    let mut finished = false;
    let was_running = t.running;
    let mut reset_time = !was_running;
    let work = || -> rusqlite::Result<()> {
        let tx = db.unchecked_transaction()?;
        if (!(0..=5).contains(&(wall - c.wall))
            || (Utc::now().timestamp_millis() - c.anchor - diff as i64).abs() > 1500)
            && was_running
        {
            t.running = false
        }
        let at = Utc::now().timestamp_millis();
        if t.running {
            finished = advance(&mut t, &tx, diff, c.anchor)?;
        }
        if !finished {
            match op {
                "config" => {
                    if let Some(cfg) = config {
                        if [cfg.focus, cfg.short, cfg.long, cfg.cycles]
                            .iter()
                            .any(|n| *n < 1 || *n > 240)
                        {
                            return Err(rusqlite::Error::InvalidQuery);
                        }
                        t.config = cfg;
                    }
                }
                "start" | "free" if t.id.is_empty() => start(
                    &mut t,
                    &tx,
                    if op == "free" { "free" } else { "focus" },
                    true,
                )?,
                "resume" if !t.id.is_empty() => t.running = true,
                "pause" => t.running = false,
                "reset" | "end" => {
                    finish(&mut t, &tx, op == "end" && c.timer.phase == "free", false)?;
                    if op == "reset" {
                        t.cycles = 0
                    }
                }
                "skip" => {
                    finish(&mut t, &tx, false, true)?;
                    reset_time = true
                }
                _ => {}
            }
        }
        if t.running && (!was_running || c.timer.id != t.id) {
            crate::db::stats::focus(&tx, &t.id, &t.phase, at, at, false)?;
        }
        t.day = day;
        t.today = total(&tx, &t.day)?;
        if finished || op != "tick" || t.today / 60 != c.timer.today / 60 || t.day != c.timer.day {
            let before: i64 =
                tx.query_row("SELECT COALESCE(MAX(rowid),0) FROM study_awards", [], |r| {
                    r.get(0)
                })?;
            if was_running && t.day != c.timer.day {
                crate::db::goals::reconcile_previous(&tx, c.anchor)?;
            }
            crate::db::goals::record_change(&tx, None)
                .map_err(|_| rusqlite::Error::InvalidQuery)?;
            // Settle a threshold crossed by this tick inside its contributing interval.
            if was_running && matches!(c.timer.phase.as_str(), "free" | "focus") {
                tx.execute("UPDATE study_awards SET at=(SELECT finish-1 FROM study_sessions WHERE id=?1)
                WHERE kind='goal' AND rowid>?2 AND EXISTS(SELECT 1 FROM study_sessions WHERE id=?1 AND finish>?3)",
                params![c.timer.id,before,c.anchor])?;
            }
        }
        tx.execute(
            "INSERT OR REPLACE INTO app_settings(key,value_json) VALUES('focus_state',?1)",
            [serde_json::to_string(&t).unwrap()],
        )?;
        tx.commit()
    };
    work().map_err(|e| e.to_string())?;
    drop(db);
    let ended = !c.timer.id.is_empty()
        && c.timer.id != t.id
        && matches!(c.timer.phase.as_str(), "focus" | "free");
    let prior = c.timer.id.clone();
    let changed =
        finished || op != "tick" || t.today / 60 != c.timer.today / 60 || t.day != c.timer.day;
    c.anchor = if reset_time || finished || !t.running {
        Utc::now().timestamp_millis()
    } else {
        c.anchor + diff as i64
    };
    c.at = if reset_time || finished || !t.running {
        instant
    } else {
        c.at + Duration::from_millis(diff)
    };
    c.wall = wall;
    c.timer = t.clone();
    drop(c);
    if ended {
        let _ = app.emit("playscholar://study-round", prior);
    }
    if changed || ended {
        emit_data_changed(app)
    }
    if finished && t.config.sound {
        let _ = app.emit("playscholar://pomodoro-finished", ());
    }
    let _ = app.emit("playscholar://pomodoro-tick", &t);
    let sec = if t.total == 0 {
        t.elapsed
    } else {
        t.total.saturating_sub(t.elapsed)
    };
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(if t.id.is_empty() {
            "PlayScholar".into()
        } else {
            format!("PlayScholar · {} {:02}:{:02}", t.phase, sec / 60, sec % 60)
        }));
    }
    Ok(t)
}

#[tauri::command]
pub fn pomodoro(app: AppHandle, op: String, config: Option<Config>) -> Result<Timer, String> {
    update(&app, &op, config)
}
pub fn restore(app: &AppHandle) {
    if let Some(clock) = app.try_state::<Mutex<Clock>>() {
        let mut c = clock.lock().unwrap();
        c.timer = load_timer(app);
        c.at = Instant::now();
        c.wall = Utc::now().timestamp();
        c.anchor = Utc::now().timestamp_millis();
        let _ = app.emit("playscholar://pomodoro-tick", &c.timer);
    }
}
fn load_timer(app: &AppHandle) -> Timer {
    let mut timer: Timer = {
        let store = app.state::<DbState>();
        let db = store.0.lock().unwrap();
        db.query_row(
            "SELECT value_json FROM app_settings WHERE key='focus_state'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
    };
    timer.running = false;
    timer.day.clear();
    timer
}
pub fn launch(app: AppHandle) {
    let timer = load_timer(&app);
    app.manage(Mutex::new(Clock {
        timer,
        at: Instant::now(),
        wall: Utc::now().timestamp(),
        anchor: Utc::now().timestamp_millis(),
    }));
    std::thread::spawn(move || loop {
        if let Err(e) = update(&app, "tick", None) {
            log::warn!("Timer: {e}")
        }
        std::thread::sleep(Duration::from_secs(1));
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sleep_midnight_break_and_recovery() {
        let db = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&db).unwrap();
        let mut t = Timer::default();
        start(&mut t, &db, "focus", true).unwrap();
        let today = Local::now().date_naive();
        let midnight =
            chrono::DateTime::parse_from_rfc3339(&(crate::db::local_day_bounds_utc(today).0 + "Z"))
                .unwrap()
                .timestamp();
        t.total = 4;
        assert!(tick(&mut t, &db, 4, midnight + 2).unwrap());
        assert_eq!(total(&db, &today.to_string()).unwrap(), 2);
        assert_eq!(
            total(&db, &today.pred_opt().unwrap().to_string()).unwrap(),
            2
        );
        assert_eq!(t.phase, "short");
        t.running = true;
        tick(&mut t, &db, 3, midnight + 5).unwrap();
        assert_eq!(total(&db, &today.to_string()).unwrap(), 2);
        tick(&mut t, &db, 3600, midnight + 3605).unwrap();
        assert!(!t.running);
        assert_eq!(t.elapsed, 3);
    }
}
