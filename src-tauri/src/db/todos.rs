use super::{generate_id, DbState};
use crate::overlay::{emit_overlay_state, set_overlay_visible, OverlayRuntimeState, OverlayStore};
use chrono::{Local, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Policy {
    pub pause: u32,
    pub post: u32,
    pub strength: u8,
    pub every: u32,
    pub keywords: String,
    pub cooldown: u64,
    pub rest: u32,
    pub seconds: u32,
    pub samples: String,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Gate {
    pub id: String,
    pub source: String,
    pub required: usize,
    pub ids: Vec<String>,
    pub day: String,
    pub strength: u8,
    pub hide: bool,
    pub done: usize,
}
#[derive(Serialize)]
struct Task {
    id: String,
    title: String,
    daily: bool,
    done: bool,
    priority: i32,
    notes: String,
    due: String,
}
pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS todo_items(id TEXT PRIMARY KEY,title TEXT,daily INTEGER,completed TEXT DEFAULT '',position INTEGER,priority INTEGER DEFAULT 2,notes TEXT DEFAULT '',due TEXT DEFAULT '');
 CREATE TABLE IF NOT EXISTS task_policies(profile TEXT PRIMARY KEY,settings TEXT);
 CREATE TABLE IF NOT EXISTS task_instances(id TEXT,day TEXT,PRIMARY KEY(id,day));")
}
pub fn policy(db: &Connection, id: &str) -> Policy {
    db.query_row(
        "SELECT settings FROM task_policies WHERE profile=?1",
        [id],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|s| serde_json::from_str(&s).ok())
    .unwrap_or_default()
}
fn day() -> String {
    Local::now().date_naive().to_string()
}
fn tasks(db: &Connection) -> rusqlite::Result<Vec<Task>> {
    let mut stmt=db.prepare("SELECT id,title,daily,completed=CASE WHEN daily=1 THEN ?1 ELSE 'once' END,priority,notes,due FROM todo_items ORDER BY position,id")?;
    let rows = stmt.query_map([day()], |r| {
        Ok(Task {
            id: r.get(0)?,
            title: r.get(1)?,
            daily: r.get(2)?,
            done: r.get(3)?,
            priority: r.get(4)?,
            notes: r.get(5)?,
            due: r.get(6)?,
        })
    })?;
    rows.collect()
}
pub fn gate(app: &AppHandle, s: &OverlayRuntimeState, source: &str) -> Option<Gate> {
    let pause = source == "pause";
    if s.panic_hidden
        || s.gate.is_some()
        || pause && (!s.emulator_paused_by_us || s.active_safety_tier != "offline_emulator")
    {
        return None;
    }
    let n = if pause { s.policy.pause } else { s.policy.post };
    if n == 0 {
        return None;
    }
    let store = app.state::<DbState>();
    let db = store.0.lock().ok()?;
    let ids: Vec<_> = tasks(&db)
        .ok()?
        .into_iter()
        .filter(|t| !t.done)
        .map(|t| t.id)
        .collect();
    if ids.is_empty() {
        return None;
    }
    Some(Gate {
        id: generate_id("gate"),
        source: source.into(),
        required: ids.len().min(n as usize),
        ids,
        day: day(),
        strength: if pause { s.policy.strength.min(2) } else { 0 },
        hide: !s.visible,
        done: 0,
    })
}

pub fn post(app: &AppHandle, manual: bool) {
    let store = app.state::<OverlayStore>();
    let snapshot = {
        let mut s = store.0.lock().unwrap();
        if s.policy.post == 0 || s.panic_hidden || s.gate.is_some() || s.gamepad_study_mode {
            return;
        }
        let now = Utc::now().timestamp();
        if now - s.last_match
            < (if manual {
                3
            } else {
                if s.policy.cooldown == 0 {
                    120
                } else {
                    s.policy.cooldown.max(3) as i64
                }
            })
        {
            return;
        }
        s.last_match = now;
        s.matches += 1;
        if !manual && s.matches < s.policy.every.max(1) {
            return;
        }
        s.matches = 0;
        let Some(g) = gate(app, &s, "post") else {
            return;
        };
        s.gate = Some(g);
        s.clone()
    };
    if !snapshot.visible {
        let _ = set_overlay_visible(app.clone(), store, true);
    } else {
        emit_overlay_state(app, &snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn daily_and_oneshot() {
        let db = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&db).unwrap();
        for (id, daily) in [("repeat", true), ("once", false)] {
            mutate(
                &db,
                "save",
                &json!({"title":"task","id":id,"daily":daily}),
                "p",
            )
            .unwrap();
            for done in [true, false, true] {
                mutate(&db, "check", &json!({"id":id,"done":done}), "p").unwrap();
            }
        }
        db.execute(
            "UPDATE todo_items SET completed='yesterday' WHERE daily=1",
            [],
        )
        .unwrap();
        let tasks = tasks(&db).unwrap();
        assert!(!tasks[0].done);
        assert!(tasks[1].done);
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM reward_ledger WHERE kind='todo'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            2
        );
    }
}

fn mutate(db: &Connection, op: &str, v: &Value, profile: &str) -> rusqlite::Result<()> {
    let tx = db.unchecked_transaction()?;
    let id = v["id"].as_str().unwrap_or("");
    let title = v["title"].as_str().unwrap_or("").trim();
    match op {
        "save" if !title.is_empty() && title.chars().count() <= 240 => {
            let key = if id.is_empty() {
                generate_id("todo")
            } else {
                id.into()
            };
            tx.execute("INSERT INTO todo_items(id,title,daily,position,priority,notes,due) VALUES(?1,?2,?3,(SELECT IFNULL(MAX(position),0)+1 FROM todo_items),?4,?5,?6)
 ON CONFLICT(id) DO UPDATE SET title=?2,daily=?3,priority=?4,notes=?5,due=?6",params![key,title,v["daily"].as_bool().unwrap_or(false),v["priority"].as_i64().unwrap_or(2),v["notes"].as_str().unwrap_or(""),v["due"].as_str().unwrap_or("")])?;
        }
        "delete" => {
            tx.execute("DELETE FROM todo_items WHERE id=?1", [id])?;
        }
        "sort" => {
            for (i, key) in v["ids"]
                .as_array()
                .ok_or(rusqlite::Error::InvalidQuery)?
                .iter()
                .enumerate()
            {
                tx.execute(
                    "UPDATE todo_items SET position=?1 WHERE id=?2",
                    params![i, key.as_str()],
                )?;
            }
        }
        "check" => {
            let daily: bool =
                tx.query_row("SELECT daily FROM todo_items WHERE id=?1", [id], |r| {
                    r.get(0)
                })?;
            let key = if daily { day() } else { "once".into() };
            let done = v["done"].as_bool() == Some(true);
            tx.execute(
                "UPDATE todo_items SET completed=?1 WHERE id=?2",
                params![if done { key.as_str() } else { "" }, id],
            )?;
            if done
                && tx.execute(
                    "INSERT OR IGNORE INTO task_instances VALUES(?1,?2)",
                    params![id, key],
                )? > 0
            {
                tx.execute(
                    "INSERT OR IGNORE INTO study_events VALUES('todo',?1,?2,?3)",
                    params![format!("{id}:{key}"), profile, Utc::now().to_rfc3339()],
                )?;
            }
        }
        "config" => {
            let cfg: Policy =
                serde_json::from_value(v.clone()).map_err(|_| rusqlite::Error::InvalidQuery)?;
            tx.execute(
                "INSERT OR REPLACE INTO task_policies VALUES(?1,?2)",
                params![profile, serde_json::to_string(&cfg).unwrap()],
            )?;
        }
        "skip" | "refresh" | "undo_card" | "exit" => {}
        _ => return Err(rusqlite::Error::InvalidQuery),
    }
    tx.commit()
}

#[tauri::command]
pub fn todo_command(
    app: AppHandle,
    db: State<'_, DbState>,
    op: String,
    value: Value,
) -> Result<Value, String> {
    if op == "post" {
        post(&app, true);
        return Ok(Value::Null);
    }
    let store = app.state::<OverlayStore>();
    let mut s = store.0.lock().unwrap();
    let conn = db.0.lock().unwrap();
    let run = || -> rusqlite::Result<Value> {
        if op == "list" {
            return Ok(
                json!({"tasks":tasks(&conn)?,"policy":s.policy,"profile":s.active_profile_id}),
            );
        }
        mutate(&conn, &op, &value, &s.active_profile_id)?;
        Ok(Value::Null)
    };
    let result = run().map_err(|e| e.to_string())?;
    if op == "list" {
        return Ok(result);
    }
    if op == "config" {
        s.policy = policy(&conn, &s.active_profile_id)
    }
    let items = tasks(&conn).map_err(|e| e.to_string())?;
    let mut hide = false;
    let mut release = false;
    if op == "undo_card" && s.gamepad_study_mode && s.auto_pause_interval_sec > 0 {
        s.auto_pause_remaining_cards =
            (s.auto_pause_remaining_cards + 1).min(s.auto_pause_card_quota);
    }
    if op == "exit" && s.gamepad_study_mode && s.auto_pause_interval_sec > 0 {
        s.auto_pause_remaining_cards = 0;
        release = true;
    }
    if let Some(g) = s.gate.as_mut() {
        let skip = release || op == "skip" && value["id"].as_str() == Some(&g.id);
        g.ids.retain(|id| items.iter().any(|t| t.id == *id));
        g.required = g.required.min(g.ids.len());
        g.done = items
            .iter()
            .filter(|t| t.done && g.ids.contains(&t.id))
            .count();
        let expired = g.day != day();
        if skip || expired || g.done >= g.required {
            let kind = if skip || expired || g.required == 0 {
                "skip"
            } else {
                "gate"
            };
            conn.execute(
                "INSERT OR IGNORE INTO study_events VALUES(?1,?2,?3,?4)",
                params![kind, g.id, g.source, Utc::now().to_rfc3339()],
            )
            .map_err(|e| e.to_string())?;
            hide = g.source == "post" && g.hide;
            release = g.source == "pause";
            s.gate = None;
            let _ = app.emit("playscholar://gate-end", kind);
        }
    }
    drop(conn);
    let snapshot = s.clone();
    drop(s);
    if op == "config" {
        crate::hotkeys::bind_profile_hotkeys(
            &app,
            &snapshot.active_hotkeys,
            snapshot.visible,
            snapshot.panic_hidden,
        );
    }
    emit_overlay_state(&app, &snapshot);
    let _ = app.emit("playscholar://tasks", ());
    if hide {
        let _ = set_overlay_visible(app.clone(), store, false);
    } else if release
        && snapshot.gamepad_study_mode
        && snapshot.auto_pause_remaining_cards == 0
        && snapshot.gate.is_none()
        && snapshot.auto_pause_interval_sec > 0
    {
        crate::overlay::advance_pause(app.clone(), store, false);
    }
    Ok(result)
}

#[tauri::command]
pub fn interval_samples(db: State<'_, DbState>) -> Result<Vec<(String, String, i64)>, String> {
    let conn = db.0.lock().unwrap();
    let mut stmt=conn.prepare("SELECT card_id,card_type,elapsed_ms FROM review_logs JOIN cards ON cards.id=card_id WHERE elapsed_ms BETWEEN 400 AND 300000 ORDER BY reviewed_at DESC LIMIT 2000").map_err(|e|e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}
