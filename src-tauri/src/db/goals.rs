use super::{emit_data_changed, generate_id, local_day_bounds_utc, DbState};
use chrono::{Duration, Local, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

#[cfg(test)]
mod tests;

pub(super) fn init(conn: &Connection) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute_batch(include_str!("goals.sql"))?;
    tx.commit()
}
pub(super) fn baseline(conn: &Connection) -> rusqlite::Result<()> {
    snapshots(conn, Local::now().date_naive())?;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Kind {
    DailyReviews,
    DailyAttempts,
    DailyStudyMinutes,
    DailyFocusMinutes,
    DeckMastery,
    WeaknessClearance,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    id: Option<String>,
    title: String,
    goal_type: Kind,
    deck_id: Option<String>,
    target_value: i64,
    deadline_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Metrics {
    total: i64,
    seen: i64,
    mastered: i64,
    due: i64,
    new_due: i64,
    weak: i64,
    revision: i64,
    reviews: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Evaluation {
    goal: Goal,
    current: i64,
    target: i64,
    excluded: i64,
    total: i64,
    gap_today: Option<i64>,
    recommended_daily_pace: Option<i64>,
    projected_completion_date: Option<NaiveDate>,
    risk_level: Option<&'static str>,
    completed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    today: NaiveDate,
    overview: Metrics,
    goals: Vec<Evaluation>,
    mastery_delta: Option<i64>,
}

fn scope(deck: Option<&str>) -> String {
    deck.map_or_else(|| "global".into(), |id| format!("deck:{id}"))
}

// One scan across review decks, even with multiple goals on the same deck.
fn snapshots(
    conn: &Connection,
    day: NaiveDate,
) -> rusqlite::Result<std::collections::HashMap<String, Metrics>> {
    let mut scopes = std::collections::HashMap::new();
    let mut all = Metrics::default();
    let (start, end) = local_day_bounds_utc(day);
    let mut stmt = conn.prepare(
        "WITH available AS (
            SELECT *, (due_at<=?1 AND (buried_until IS NULL OR buried_until<=?1)) AS ready
            FROM goal_cards
         ), counts AS (
            SELECT deck_id,COUNT(*) AS total,SUM(fsrs_state<>0) AS seen,SUM(mastered) AS mastered,
              SUM(weak) AS weak,SUM(ready) AS due,SUM(ready AND fsrs_state=0) AS new_due
            FROM available GROUP BY deck_id
         ), reviews AS (
            SELECT c.deck_id,COUNT(*) AS n FROM actual_reviews r JOIN cards c ON c.id=r.card_id
              WHERE reviewed_at>=?2 AND reviewed_at<?3 GROUP BY c.deck_id
         )
         SELECT d.id,IFNULL(total,0),IFNULL(seen,0),IFNULL(mastered,0),IFNULL(weak,0),
            IFNULL(due,0),IFNULL(new_due,0),IFNULL(revision,0),IFNULL(n,0)
         FROM decks d LEFT JOIN counts a ON a.deck_id=d.id
         LEFT JOIN reviews r ON r.deck_id=d.id LEFT JOIN goal_revisions v ON v.deck_id=d.id
         WHERE COALESCE(d.deck_kind,'review')='review'",
    )?;
    let mut rows = stmt.query(params![Utc::now().to_rfc3339(), start, end])?;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let m = Metrics {
            total: r.get(1)?,
            seen: r.get(2)?,
            mastered: r.get(3)?,
            weak: r.get(4)?,
            due: r.get(5)?,
            new_due: r.get(6)?,
            revision: r.get(7)?,
            reviews: r.get(8)?,
        };
        all.total += m.total;
        all.seen += m.seen;
        all.mastered += m.mastered;
        all.weak += m.weak;
        all.due += m.due;
        all.new_due += m.new_due;
        all.reviews += m.reviews;
        scopes.insert(scope(Some(&id)), m);
    }
    all.revision = conn.query_row(
        "SELECT IFNULL(SUM(revision),0) FROM goal_revisions",
        [],
        |r| r.get(0),
    )?;
    scopes.insert(scope(None), all);
    let mut save = conn.prepare(
        "INSERT INTO daily_snapshots VALUES(?1,?2,1,?3,?4,?5,?6,?7,?8)
        ON CONFLICT(scope,version,day) DO UPDATE SET total=excluded.total,seen=excluded.seen,
        mastered=excluded.mastered,weak=excluded.weak,due=excluded.due,revision=excluded.revision
        WHERE (total,seen,mastered,weak,due,revision) IS NOT (?3,?4,?5,?6,?7,?8)",
    )?;
    for (key, m) in &scopes {
        save.execute(params![
            day.to_string(),
            key,
            m.total,
            m.seen,
            m.mastered,
            m.weak,
            m.due,
            m.revision
        ])?;
    }
    Ok(scopes)
}

fn list(conn: &Connection) -> rusqlite::Result<Vec<Goal>> {
    let mut statement = conn.prepare(
        "SELECT id,title,goal_type,deck_id,target_value,deadline_date
        FROM study_goals ORDER BY created_at,id",
    )?;
    let rows = statement.query_map([], |r| {
        let kind = match r.get::<_, String>(2)?.as_str() {
            "daily_attempts" => Kind::DailyAttempts,
            "daily_study_minutes" => Kind::DailyStudyMinutes,
            "daily_reviews" => Kind::DailyReviews,
            "daily_focus_minutes" => Kind::DailyFocusMinutes,
            "deck_mastery" => Kind::DeckMastery,
            "weakness_clearance" => Kind::WeaknessClearance,
            _ => return Err(rusqlite::Error::InvalidQuery),
        };
        Ok(Goal {
            id: r.get(0)?,
            title: r.get(1)?,
            goal_type: kind,
            deck_id: r.get(3)?,
            target_value: r.get(4)?,
            deadline_date: r.get::<_, Option<String>>(5)?.and_then(|s| s.parse().ok()),
        })
    })?;
    rows.collect()
}

fn save(conn: &Connection, goal: Goal) -> Result<String, String> {
    let kind = match goal.goal_type {
        Kind::DailyAttempts => "daily_attempts",
        Kind::DailyStudyMinutes => "daily_study_minutes",
        Kind::DailyReviews => "daily_reviews",
        Kind::DailyFocusMinutes => "daily_focus_minutes",
        Kind::DeckMastery => "deck_mastery",
        Kind::WeaknessClearance => "weakness_clearance",
    };
    if goal.title.trim().is_empty()
        || goal.title.chars().count() > 80
        || !(1..=1000000).contains(&goal.target_value)
        || (matches!(
            goal.goal_type,
            Kind::DailyFocusMinutes | Kind::DailyAttempts | Kind::DailyStudyMinutes
        ) && goal.deck_id.is_some())
        || (goal.goal_type == Kind::DeckMastery && goal.target_value > 100)
        || (matches!(
            goal.goal_type,
            Kind::DailyReviews
                | Kind::DailyFocusMinutes
                | Kind::DailyAttempts
                | Kind::DailyStudyMinutes
        ) && goal.deadline_date.is_some())
    {
        return Err("invalid_goal".into());
    }
    let tx = conn.unchecked_transaction().map_err(err)?;
    let goals = list(&tx).map_err(err)?;
    let old = goals.iter().find(|g| g.id == goal.id);
    if goal.id.is_some() && old.is_none() {
        return Err("missing_goal".into());
    }
    if let Some(deck) = &goal.deck_id {
        if !tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM decks WHERE id=?1 AND deck_kind='review')",
                [deck],
                |r| r.get::<_, bool>(0),
            )
            .map_err(err)?
        {
            return Err("invalid_deck".into());
        }
    }
    let id = goal.id.clone().unwrap_or_else(|| generate_id("goal"));
    let reset = old.is_none_or(|o| o.goal_type != goal.goal_type || o.deck_id != goal.deck_id);
    tx.execute("INSERT INTO study_goals VALUES(?1,?2,?3,?4,?5,?6,?7)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,goal_type=excluded.goal_type,
        deck_id=excluded.deck_id,target_value=excluded.target_value,deadline_date=excluded.deadline_date",
        params![id,goal.title.trim(),kind,goal.deck_id,goal.target_value,goal.deadline_date.map(|d|d.to_string()),Utc::now().to_rfc3339()]).map_err(err)?;
    if reset {
        tx.execute("DELETE FROM goal_weak_cards WHERE goal_id=?1", [&id])
            .map_err(err)?;
        tx.execute("DELETE FROM goal_days WHERE goal_id=?1", [&id])
            .map_err(err)?;
        if goal.goal_type == Kind::WeaknessClearance {
            tx.execute("INSERT INTO goal_weak_cards SELECT ?1,id FROM goal_cards WHERE weak AND (?2 IS NULL OR deck_id=?2)",params![id,goal.deck_id]).map_err(err)?;
        }
    }
    if goal.goal_type == Kind::WeaknessClearance {
        let available: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM goal_weak_cards WHERE goal_id=?1",
                [&id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if goal.target_value > available {
            return Err(format!("weak_limit:{available}"));
        }
    }
    evaluate(&tx, Local::now().date_naive()).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(id)
}

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

fn evaluate(conn: &Connection, today: NaiveDate) -> rusqlite::Result<Dashboard> {
    let metrics = snapshots(conn, today)?;
    let mut goals = Vec::new();
    let day = today.to_string();
    let since = (today - Duration::days(7)).to_string();
    let mut totals = None;
    for goal in list(conn)? {
        let key = scope(goal.deck_id.as_deref());
        let Some(m) = metrics.get(&key) else { continue };
        let (current, target, excluded) = match goal.goal_type {
            Kind::DailyAttempts | Kind::DailyStudyMinutes => {
                if totals.is_none() {
                    totals = Some(super::stats::daily(conn, today)?)
                }
                let (n, min) = totals.unwrap();
                (
                    if goal.goal_type == Kind::DailyAttempts {
                        n
                    } else {
                        min
                    },
                    goal.target_value,
                    0,
                )
            }
            Kind::DailyReviews => (m.reviews, goal.target_value, 0),
            Kind::DailyFocusMinutes => (
                conn.query_row(
                    "SELECT COALESCE((SELECT seconds/60 FROM focus_days WHERE day=?1),0)",
                    [&day],
                    |r| r.get(0),
                )?,
                goal.target_value,
                0,
            ),
            Kind::DeckMastery => (m.mastered, (goal.target_value * m.total + 99) / 100, 0),
            Kind::WeaknessClearance => {
                let (cleared,excluded):(i64,i64)=conn.query_row(
                    "SELECT COUNT(CASE WHEN c.weak=0 THEN 1 END),COUNT(*)-COUNT(c.id)
                     FROM goal_weak_cards w LEFT JOIN goal_cards c ON c.id=w.card_id AND (?2 IS NULL OR c.deck_id=?2)
                     WHERE w.goal_id=?1",params![goal.id,goal.deck_id],|r|Ok((r.get(0)?,r.get(1)?)))?;
                (cleared, goal.target_value, excluded)
            }
        };
        // Keep the first measurement of each learning day, including on undo.
        conn.execute("INSERT INTO goal_days VALUES(?1,?2,?3,?3,?4,?5)
            ON CONFLICT(goal_id,day) DO UPDATE SET current_value=excluded.current_value,
            target=excluded.target,revision=excluded.revision,
            start_value=CASE WHEN revision<>excluded.revision THEN excluded.start_value ELSE start_value END
            WHERE (current_value,target,revision) IS NOT (?3,?4,?5)",
            params![goal.id,day,current,target,m.revision])?;
        let completed = target > 0 && current >= target;
        let event_id = if matches!(
            goal.goal_type,
            Kind::DailyReviews
                | Kind::DailyFocusMinutes
                | Kind::DailyAttempts
                | Kind::DailyStudyMinutes
        ) {
            format!("{}:{day}", goal.id.as_deref().unwrap())
        } else {
            goal.id.clone().unwrap()
        };
        if completed {
            conn.execute(
                "INSERT OR IGNORE INTO study_events VALUES('goal',?1,?2,?3)",
                params![event_id, key, Utc::now().to_rfc3339()],
            )?;
        } else {
            conn.execute(
                "DELETE FROM study_events WHERE kind='goal' AND source_id=?1",
                [event_id],
            )?;
        }
        let mut result = Evaluation {
            current,
            target,
            excluded,
            total: m.total,
            completed,
            gap_today: (matches!(
                goal.goal_type,
                Kind::DailyReviews
                    | Kind::DailyFocusMinutes
                    | Kind::DailyAttempts
                    | Kind::DailyStudyMinutes
            ))
            .then_some((target - current).max(0)),
            recommended_daily_pace: None,
            projected_completion_date: None,
            risk_level: None,
            goal,
        };
        if let Some(deadline) = result.goal.deadline_date {
            let days = (deadline - today).num_days() + 1;
            let start: i64 = conn.query_row(
                "SELECT start_value FROM goal_days WHERE goal_id=?1 AND day=?2",
                params![result.goal.id, day],
                |r| r.get(0),
            )?;
            if days > 0 && target > 0 {
                let pace = ((target - start).max(0) + days - 1) / days;
                result.recommended_daily_pace = Some(pace);
                result.gap_today =
                    Some((start + pace - current).clamp(0, (target - current).max(0)));
            }
            let history: Option<(String, i64)> = conn
                .query_row(
                    "SELECT day,current_value FROM goal_days WHERE goal_id=?1 AND day>=?2
                 AND day<=?3 AND revision=?4 ORDER BY day LIMIT 1",
                    params![
                        result.goal.id,
                        since,
                        (today - Duration::days(2)).to_string(),
                        m.revision
                    ],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            result.risk_level = Some(if completed {
                "completed"
            } else if days <= 0 {
                "overdue"
            } else if let Some((date, old)) =
                history.filter(|(_, old)| current > *old && target > 0)
            {
                let span = (today - date.parse::<NaiveDate>().unwrap_or(today)).num_days();
                let remaining = ((target - current) * span + current - old - 1) / (current - old);
                let predicted = today.checked_add_signed(Duration::days(remaining));
                result.projected_completion_date = predicted;
                match predicted {
                    Some(d) if d <= deadline => "on_track",
                    Some(d) if (d - deadline).num_days() <= 2 => "behind",
                    Some(_) => "at_risk",
                    None => "insufficient_data",
                }
            } else {
                "insufficient_data"
            });
        }
        goals.push(result);
    }
    let overview = metrics.into_iter().find(|(k, _)| k == "global").unwrap().1;
    let mastery_delta = conn
        .query_row(
            "SELECT ?1-mastered FROM daily_snapshots
        WHERE scope='global' AND version=1 AND day>=?2 AND day<?3 AND total=?4 AND revision=?5
        ORDER BY day LIMIT 1",
            params![
                overview.mastered,
                since,
                day,
                overview.total,
                overview.revision
            ],
            |r| r.get(0),
        )
        .optional()?;
    Ok(Dashboard {
        today,
        overview,
        goals,
        mastery_delta,
    })
}

pub(super) fn begin_day(conn: &Connection) -> rusqlite::Result<()> {
    let today = Local::now().date_naive();
    let pending: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_goals g WHERE NOT EXISTS
         (SELECT 1 FROM goal_days WHERE goal_id=g.id AND day=?1))",
        [today.to_string()],
        |r| r.get(0),
    )?;
    if pending {
        evaluate(conn, today)?;
    }
    Ok(())
}

// A late heartbeat, exam submission or undo may change yesterday after midnight.
// Re-evaluate only daily goals that existed on that day, preserving their original targets.
pub(crate) fn reconcile_previous(conn: &Connection, earliest: i64) -> rusqlite::Result<()> {
    let today = Local::now().date_naive();
    if earliest >= super::stats::bounds(today).0 {
        return Ok(());
    }
    let day = today.pred_opt().unwrap();
    let date = day.to_string();
    let (start, end) = local_day_bounds_utc(day);
    let mut stmt = conn.prepare(
        "SELECT g.id,g.goal_type,g.deck_id,d.target FROM study_goals g
        JOIN goal_days d ON d.goal_id=g.id WHERE d.day=?1 AND g.goal_type LIKE 'daily_%'",
    )?;
    let rows = stmt
        .query_map([&date], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if rows.is_empty() {
        return Ok(());
    }
    let (count, minutes) = super::stats::daily(conn, day)?;
    for (id, kind, deck, target) in rows {
        let current:i64=match kind.as_str(){
            "daily_attempts"=>count,
            "daily_study_minutes"=>minutes,
            "daily_focus_minutes"=>conn.query_row("SELECT COALESCE((SELECT seconds/60 FROM focus_days WHERE day=?1),0)",[&date],|r|r.get(0))?,
            "daily_reviews"=>conn.query_row("SELECT count(*) FROM actual_reviews r JOIN cards c ON c.id=r.card_id JOIN decks d ON d.id=c.deck_id WHERE COALESCE(d.deck_kind,'review')='review' AND (?1 IS NULL OR c.deck_id=?1) AND reviewed_at>=?2 AND reviewed_at<?3",params![deck,start,end],|r|r.get(0))?,
            _=>continue
        };
        if conn.execute("UPDATE goal_days SET current_value=?3 WHERE goal_id=?1 AND day=?2 AND current_value!=?3",params![id,date,current])?==0{continue}
        let source = format!("{id}:{date}");
        if current >= target {
            conn.execute(
                "INSERT OR IGNORE INTO study_events VALUES('goal',?1,?2,?3)",
                params![source, scope(deck.as_deref()), Utc::now().to_rfc3339()],
            )?;
        } else {
            conn.execute(
                "DELETE FROM study_events WHERE kind='goal' AND source_id=?1",
                [source],
            )?;
        }
    }
    Ok(())
}

pub(crate) fn record_change(conn: &Connection, undo: Option<&str>) -> Result<(), String> {
    if let Some(id) = undo {
        conn.execute(
            "INSERT OR IGNORE INTO study_events SELECT 'undo',source_id,scope,?2
            FROM study_events WHERE kind='review' AND source_id=?1",
            params![id, Utc::now().to_rfc3339()],
        )
        .map_err(err)?;
    }
    evaluate(conn, Local::now().date_naive()).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn get_goals_evaluation(db: State<'_, DbState>) -> Result<Dashboard, String> {
    let conn = db.0.lock().map_err(err_lock)?;
    let tx = conn.unchecked_transaction().map_err(err)?;
    let output = evaluate(&tx, Local::now().date_naive()).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(output)
}

fn err_lock<T>(e: std::sync::PoisonError<T>) -> String {
    e.to_string()
}

#[tauri::command]
pub fn list_study_goals(db: State<'_, DbState>) -> Result<Vec<Goal>, String> {
    let conn = db.0.lock().map_err(err_lock)?;
    list(&conn).map_err(err)
}

#[tauri::command]
pub fn upsert_study_goal(
    app: AppHandle,
    db: State<'_, DbState>,
    goal: Goal,
) -> Result<String, String> {
    let id = save(&*db.0.lock().map_err(err_lock)?, goal)?;
    emit_data_changed(&app);
    Ok(id)
}

#[tauri::command]
pub fn delete_study_goal(app: AppHandle, db: State<'_, DbState>, id: String) -> Result<(), String> {
    db.0.lock()
        .map_err(err_lock)?
        .execute("DELETE FROM study_goals WHERE id=?1", [id])
        .map_err(err)?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn get_goal_memory_samples(
    db: State<'_, DbState>,
    id: String,
) -> Result<Vec<(f64, String)>, String> {
    let conn = db.0.lock().map_err(err_lock)?;
    let mut stmt = conn
        .prepare(
            "SELECT c.stability,c.last_review FROM goal_cards c
        JOIN study_goals g ON (g.deck_id IS NULL OR g.deck_id=c.deck_id)
        WHERE g.id=?1 AND g.deadline_date IS NOT NULL AND c.last_review IS NOT NULL
        AND c.fsrs_state<>0 AND c.stability>0",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}
