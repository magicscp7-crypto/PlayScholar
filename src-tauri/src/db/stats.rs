#[cfg(test)]
mod tests;
use super::{generate_id, local_day_bounds_utc, DbState};
use chrono::{Local, NaiveDate, Utc};
use rusqlite::{params, Connection, Result as Sql};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
type Span = (i64, i64);
fn now() -> i64 {
    Utc::now().timestamp_millis()
}
fn err(e: rusqlite::Error) -> String {
    e.to_string()
}
pub(crate) fn bounds(d: NaiveDate) -> Span {
    let (a, b) = local_day_bounds_utc(d);
    let parse = |x: String| {
        chrono::DateTime::parse_from_rfc3339(&(x + "Z"))
            .unwrap()
            .timestamp_millis()
    };
    (parse(a), parse(b))
}

pub(super) fn init(db: &Connection) -> Sql<()> {
    let t = db.unchecked_transaction()?;
    t.execute_batch(include_str!("stats.sql"))?;
    if t.execute("INSERT OR IGNORE INTO study_epoch VALUES(1,?1)", [now()])? != 0 {
        t.execute_batch("INSERT OR IGNORE INTO study_attempts(id,source,question,deck,kp,kind,surface,at,rating,fresh,estimated,card)
 SELECT r.id,r.id,c.id,c.deck_id,c.knowledge_point_id,CASE WHEN d.deck_kind='learn' THEN 'learn' WHEN d.learning_mode='vocab' THEN 'vocab' ELSE 'review' END,'unknown',CAST(unixepoch(r.reviewed_at,'subsec')*1000 AS INTEGER),r.rating,r.was_new,MAX(0,r.elapsed_ms),c.id FROM review_logs r JOIN cards c ON c.id=r.card_id JOIN decks d ON d.id=c.deck_id;
 INSERT OR IGNORE INTO study_attempts(id,source,question,deck,kp,kind,surface,at,rating,correct,estimated)
 SELECT id,id,'dynamic:'||id,deck_id,kp_id,'dynamic',surface,CAST(unixepoch(answered_at,'subsec')*1000 AS INTEGER),rating,CASE WHEN user_choice IS NOT NULL THEN is_correct END,MAX(0,elapsed_ms) FROM dynamic_attempt_logs;")?;
    }
    t.execute("UPDATE study_sessions SET closed=1 WHERE closed=0", [])?;
    t.commit()
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Trace {
    pub id: String,
    pub kind: String,
    pub surface: String,
    pub question: String,
    pub deck: Option<String>,
    pub correct: Option<bool>,
    pub rating: Option<i64>,
    pub spans: Vec<Span>,
    pub at: i64,
    pub exam: Option<String>,
    pub card: Option<String>,
}
impl Trace {
    pub fn repeated(&self, db: &Connection) -> Sql<bool> {
        if self.id.is_empty() {
            return Ok(false);
        }
        db.query_row(
            "SELECT EXISTS(SELECT 1 FROM study_attempts WHERE id=?1)",
            [&self.id],
            |r| r.get(0),
        )
    }
    fn ranges(&self, until: i64) -> Vec<Span> {
        let mut spans = self.spans.clone();
        spans.sort_unstable();
        let mut remaining = if self.kind == "exam" {
            86400000
        } else {
            120000
        };
        let mut last = 0;
        let mut out = Vec::new();
        for (a, b) in spans {
            let start = a.max(last).max(until - 86400000);
            let end = b.min(until).min(start.saturating_add(remaining));
            if end > start {
                out.push((start, end));
                remaining -= end - start;
                last = end;
            }
        }
        out
    }
    pub fn elapsed(&self, fallback: i64) -> i64 {
        if self.id.is_empty() {
            fallback
        } else {
            self.ranges(now()).iter().map(|(a, b)| b - a).sum()
        }
    }
    pub fn insert(
        &self,
        db: &Connection,
        source: Option<&str>,
        kp: Option<&str>,
        gain: (bool, bool, bool),
    ) -> Sql<()> {
        let at = now();
        let id = if self.id.is_empty() {
            generate_id("attempt")
        } else {
            self.id.clone()
        };
        let timestamp = if self.at > 0 {
            self.at.clamp(at - 86400000, at)
        } else {
            at
        };
        let inserted=db.execute("INSERT INTO study_attempts(id,source,question,deck,kp,kind,surface,at,correct,rating,mastered,improved,fresh,exam,card)
 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15) ON CONFLICT(id) DO NOTHING",
 params![id,source,self.question,self.deck,kp,self.kind,self.surface,timestamp,self.correct,self.rating,gain.0,gain.1,gain.2,self.exam,self.card])?;
        if inserted > 0 {
            if let Some(log) = source {
                db.execute(
                    "UPDATE study_awards SET at=?1 WHERE kind IN ('review','mastered','weak') AND source=?2",
                    params![timestamp, log],
                )?;
            }
            let spans = self.ranges(at);
            let earliest = timestamp.min(spans.first().map_or(at, |x| x.0));
            for (i, (a, b)) in spans.into_iter().enumerate() {
                db.execute(
                    "INSERT INTO study_intervals VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                    params![
                        format!("{id}/{i}"),
                        a,
                        b,
                        self.kind,
                        self.surface,
                        self.deck,
                        id,
                        self.exam
                    ],
                )?;
            }
            if self.exam.is_none() {
                super::goals::reconcile_previous(db, earliest)?;
            }
        }
        Ok(())
    }
}
pub fn session(
    db: &Connection,
    id: &str,
    kind: &str,
    a: i64,
    b: i64,
    closed: bool,
    label: Option<&str>,
) -> Sql<()> {
    db.execute("INSERT INTO study_sessions VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET finish=max(finish,excluded.finish),closed=excluded.closed",params![id,kind,a,b,closed,label])?;
    Ok(())
}
pub fn focus(db: &Connection, id: &str, kind: &str, start: i64, end: i64, closed: bool) -> Sql<()> {
    if !matches!(kind, "focus" | "free") {
        return Ok(());
    }
    session(db, id, kind, start, end, closed, None)?;
    if end > start {
        if db.execute(
            "UPDATE study_intervals SET finish=?1 WHERE session=?2 AND finish=?3 AND kind='focus' AND ?1-start<=86400000",
            params![end, id, start],
        )? == 0
        {
            db.execute(
                "INSERT INTO study_intervals VALUES(?1,?2,?3,'focus','timer',NULL,NULL,?4)",
                params![generate_id("span"), start, end, id],
            )?;
        }
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct Activity {
    op: String,
    surface: Option<String>,
    id: String,
    start: i64,
    end: i64,
    deck: Option<String>,
    items: Option<Vec<Trace>>,
}
fn record(db: &Connection, a: Activity) -> Sql<()> {
    let tx = db.unchecked_transaction()?;
    let end = a.end.min(now());
    let start = a.start.clamp(end.saturating_sub(86400000), end);
    match a.op.as_str() {
        "read" => {
            if end > start && end - start <= 120000 {
                tx.execute("INSERT INTO study_intervals VALUES(?1,?2,?3,'read',?5,?4,NULL,NULL) ON CONFLICT(id) DO UPDATE SET finish=max(finish,excluded.finish)",params![a.id,start,end,a.deck,a.surface.as_deref().unwrap_or("main")])?;
            }
        }
        "undo" => {
            tx.execute(
                "DELETE FROM study_attempts WHERE id=?1 AND source IS NULL AND kind='vocab'",
                [&a.id],
            )?;
        }
        "exam" | "learn" | "vocab" => {
            let exam = a.op == "exam";
            if exam {
                if tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM study_sessions WHERE id=?1)",
                    [&a.id],
                    |r| r.get::<_, bool>(0),
                )? {
                    return Ok(());
                }
                session(&tx, &a.id, "exam", start, end, true, None)?;
            }
            for mut item in a.items.unwrap_or_default() {
                item.kind = a.op.clone();
                item.exam = exam.then_some(a.id.clone());
                if exam {
                    item.id = format!("{}/{}", a.id, item.question);
                }
                item.insert(&tx, None, None, (false, false, false))?;
            }
        }
        _ => return Err(rusqlite::Error::InvalidQuery),
    }
    if a.op == "read" || a.op == "exam" {
        super::goals::reconcile_previous(&tx, start)?;
    }
    if a.op == "undo" {
        super::goals::reconcile_previous(&tx, 0)?;
    }
    super::goals::record_change(&tx, None).map_err(|_| rusqlite::Error::InvalidQuery)?;
    tx.commit()
}
#[tauri::command]
pub fn record_study_activity(
    db: State<'_, DbState>,
    app: AppHandle,
    activity: Activity,
) -> Result<(), String> {
    let reading = activity.op == "read";
    record(&db.0.lock().unwrap(), activity).map_err(err)?;
    if !reading {
        super::emit_data_changed(&app)
    } else {
        let _ = app.emit("playscholar://gamification-event", ());
    }
    let _ = app.emit("playscholar://study-stats", ());
    Ok(())
}

#[derive(Default, Deserialize, Clone)]
#[serde(default, rename_all = "camelCase")]
pub struct Filter {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    deck: Option<String>,
    course: Option<String>,
    kind: Option<String>,
    surface: Option<String>,
}
impl Filter {
    fn days(&self) -> (NaiveDate, NaiveDate) {
        let d = self.from.unwrap_or_else(|| Local::now().date_naive());
        (d, self.to.unwrap_or(d).max(d))
    }
    fn range(&self) -> Span {
        let (a, b) = self.days();
        (bounds(a).0, bounds(b).1)
    }
    fn global(&self) -> bool {
        self.deck.is_none()
            && self.course.is_none()
            && self.kind.is_none()
            && self.surface.is_none()
    }
}
fn merge(mut v: Vec<Span>) -> Vec<Span> {
    v.sort_unstable();
    let mut out: Vec<Span> = Vec::new();
    for (a, b) in v {
        if a >= b {
            continue;
        }
        if let Some(prev) = out.last_mut() {
            if a <= prev.1 {
                prev.1 = prev.1.max(b);
                continue;
            }
        }
        out.push((a, b))
    }
    out
}
fn duration(v: Vec<Span>) -> i64 {
    merge(v).iter().map(|(a, b)| b - a).sum()
}
fn clip(v: &[Span], a: i64, b: i64) -> impl Iterator<Item = Span> + '_ {
    v.iter()
        .skip(v.partition_point(|s| s.1 <= a))
        .take_while(move |s| s.0 < b)
        .map(move |s| (s.0.max(a), s.1.min(b)))
        .filter(|s| s.0 < s.1)
}
pub fn daily(db: &Connection, day: NaiveDate) -> Sql<(i64, i64)> {
    let (a, b) = bounds(day);
    let n = db.query_row(
        "SELECT count(*) FROM study_attempts WHERE at>=?1 AND at<?2",
        params![a, b],
        |r| r.get(0),
    )?;
    let mut stmt = db.prepare(
        "SELECT max(start,?1),min(finish,?2) FROM study_intervals WHERE start>=?1-86400000 AND finish>?1 AND start<?2",
    )?;
    let spans = stmt
        .query_map(params![a, b], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Sql<Vec<Span>>>()?;
    Ok((n, duration(spans) / 60000))
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    day: String,
    since: i64,
    pub total: Option<i64>,
    focus: i64,
    read: i64,
    answer: i64,
    estimated: i64,
    pub attempts: i64,
    unique: i64,
    pub correct: i64,
    pub objective: i64,
    remembered: i64,
    assessed: i64,
    passed: i64,
    reviews: i64,
    earned: i64,
    fresh: i64,
    pub mastered: i64,
    pub improved: i64,
    counts: std::collections::BTreeMap<String, i64>,
    times: std::collections::BTreeMap<String, i64>,
    xp: i64,
    dust: i64,
    pub elapsed: i64,
}
#[derive(Serialize)]
struct Segment {
    start: i64,
    end: i64,
    kind: String,
    surface: String,
}
fn load_spans(db: &Connection, sql: &str, id: &str) -> Sql<Vec<Span>> {
    let mut q = db.prepare(sql)?;
    let rows = q
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Sql<Vec<_>>>()?;
    Ok(merge(rows))
}
fn inside(ranges: &[Span], t: i64) -> bool {
    ranges
        .get(ranges.partition_point(|p| p.1 <= t))
        .is_some_and(|p| p.0 <= t)
}
fn calculate(
    db: &Connection,
    f: &Filter,
    id: Option<&str>,
    timeline: bool,
) -> Sql<(Summary, Vec<Segment>)> {
    let (mut a, mut b) = f.range();
    let mut windows = vec![(a, b)];
    let mut scope = String::new();
    let mut s = Summary {
        day: f.days().0.to_string(),
        since: db.query_row("SELECT since FROM study_epoch", [], |r| r.get(0))?,
        ..Default::default()
    };
    if let Some(key) = id {
        let (start, end, kind, closed): (i64, i64, String, bool) = db.query_row(
            "SELECT start,finish,kind,closed FROM study_sessions WHERE id=?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        a = start;
        b = if closed { end } else { now() };
        s.elapsed = (b - a).max(0);
        scope = kind;
        windows = if matches!(scope.as_str(), "focus" | "free") {
            let mut w = load_spans(
                db,
                "SELECT start,finish FROM study_intervals WHERE session=?1 AND kind='focus'",
                key,
            )?;
            if !closed&&db.query_row("SELECT EXISTS(SELECT 1 FROM app_settings WHERE key='focus_state' AND json_extract(value_json,'$.running')=1 AND json_extract(value_json,'$.id')=?1)",[key],|r|r.get::<_,bool>(0))?{
 let last=w.last().map(|v|v.1).unwrap_or(a);
 if b>last && b-last<2000{w.push((last,b))}
 }
            w
        } else {
            vec![(a, b)]
        };
    }
    let game = f.surface.as_deref() == Some("game");
    let games = if game || f.surface.as_deref() == Some("overlay") {
        load_spans(db,"SELECT start,CASE WHEN closed THEN finish ELSE CAST(unixepoch('subsec')*1000 AS INTEGER) END FROM study_sessions WHERE kind=?1","game")?
    } else {
        vec![]
    };
    if game {
        windows = games
            .iter()
            .flat_map(|(x, y)| clip(&windows, *x, *y))
            .collect()
    }
    let surface = if game || scope == "game" {
        Some("overlay")
    } else {
        f.surface.as_deref()
    };
    let mut segments = Vec::new();
    let mut intervals = Vec::new();
    let mut by_kind = std::collections::BTreeMap::<String, Vec<Span>>::new();
    let mut answers = Vec::new();
    let mut stmt=db.prepare_cached("SELECT start,finish,kind,surface,session FROM study_intervals
 WHERE start>=?1-86400000 AND finish>?1 AND start<?2 AND (?3 IS NULL OR deck=?3) AND (?4 IS NULL OR deck IN(SELECT id FROM decks WHERE course_id=?4))
 AND (?5 IS NULL OR kind=?5) AND (?6 IS NULL OR surface=?6)")?;
    let mut rows = stmt.query(params![a, b, f.deck, f.course, f.kind, surface])?;
    while let Some(r) = rows.next()? {
        if scope == "exam" && r.get::<_, Option<String>>(4)?.as_deref() != id {
            continue;
        }
        let kind: String = r.get(2)?;
        for (x, y) in clip(&windows, r.get(0)?, r.get(1)?) {
            let mut parts = vec![(x, y)];
            if !game && surface == Some("overlay") {
                parts.clear();
                let mut cursor = x;
                for (lo, hi) in clip(&games, x, y) {
                    if cursor < lo {
                        parts.push((cursor, lo))
                    }
                    cursor = hi;
                }
                if cursor < y {
                    parts.push((cursor, y))
                }
            }
            for (start, end) in parts {
                intervals.push((start, end));
                by_kind.entry(kind.clone()).or_default().push((start, end));
                if kind != "focus" && kind != "read" {
                    answers.push((start, end))
                }
                if timeline {
                    segments.push(Segment {
                        start,
                        end,
                        kind: kind.clone(),
                        surface: r.get(3)?,
                    })
                }
            }
        }
    }
    s.times = by_kind.into_iter().map(|(k, v)| (k, duration(v))).collect();
    s.total = (b > s.since || id.is_some()).then(|| duration(intervals));
    s.read = *s.times.get("read").unwrap_or(&0);
    s.focus = *s.times.get("focus").unwrap_or(&0);
    s.answer = duration(answers);
    if id.is_none() && f.global() {
        let (from, to) = f.days();
        s.focus = db.query_row(
            "SELECT COALESCE(sum(ms),0) FROM focus_millis WHERE day BETWEEN ?1 AND ?2",
            params![from.to_string(), to.to_string()],
            |r| r.get(0),
        )?;
    }
    if timeline {
        segments.sort_unstable_by_key(|v| v.start);
        return Ok((s, segments));
    }
    let mut stmt=db.prepare_cached("SELECT question,kind,at,correct,rating,mastered,improved,fresh,estimated,exam,
 EXISTS(SELECT 1 FROM reward_ledger WHERE kind='review' AND source=t.source),source
 FROM study_attempts t WHERE at>=?1 AND at<?2 AND (?3 IS NULL OR deck=?3) AND (?4 IS NULL OR deck IN(SELECT id FROM decks WHERE course_id=?4))
 AND (?5 IS NULL OR kind=?5) AND (?6 IS NULL OR surface=?6)")?;
    // An answer confirmed on the exact millisecond of hand-in belongs to this exam.
    if scope == "exam" {
        b += 1;
        windows = vec![(a, b)];
    }
    let mut rows = stmt.query(params![a, b, f.deck, f.course, f.kind, surface])?;
    use std::collections::HashSet;
    let (mut unique, mut mastered, mut improved, mut fresh) = (
        HashSet::new(),
        HashSet::new(),
        HashSet::new(),
        HashSet::new(),
    );
    while let Some(r) = rows.next()? {
        let at = r.get(2)?;
        if !inside(&windows, at)
            || (!game && surface == Some("overlay") && inside(&games, at))
            || scope == "exam" && r.get::<_, Option<String>>(9)?.as_deref() != id
        {
            continue;
        }
        let key: String = r.get(0)?;
        let kind: String = r.get(1)?;
        s.attempts += 1;
        unique.insert(key.clone());
        if let Some(ok) = r.get::<_, Option<bool>>(3)? {
            s.objective += 1;
            s.correct += ok as i64
        } else if r.get::<_, Option<i64>>(8)?.is_none() || kind == "dynamic" {
            if let Some(g) = r.get::<_, Option<i64>>(4)? {
                s.assessed += 1;
                s.remembered += (g >= 3) as i64
            }
        }
        if r.get::<_, Option<String>>(11)?.is_some() && kind != "dynamic" {
            s.reviews += 1;
            s.passed += (r.get::<_, i64>(4)? >= 3) as i64;
        }
        if r.get::<_, bool>(5)? {
            mastered.insert(key.clone());
        }
        if r.get::<_, bool>(6)? {
            improved.insert(key.clone());
        }
        if r.get::<_, bool>(7)? {
            fresh.insert(key);
        }
        s.estimated += r.get::<_, Option<i64>>(8)?.unwrap_or(0);
        s.earned += r.get::<_, i64>(10)?;
        *s.counts.entry(kind).or_default() += 1;
    }
    s.unique = unique.len() as i64;
    s.mastered = mastered.len() as i64;
    s.improved = improved.len() as i64;
    s.fresh = fresh.len() as i64;
    if let Some(key) = id {
        let mut q=db.prepare("SELECT a.at,r.xp,r.dust,r.kind,r.source FROM study_awards a JOIN reward_ledger r USING(kind,source,reason)
            WHERE (a.at>=?1 AND a.at<?2) OR (r.kind='pomodoro' AND r.source=?3)")?;
        let mut rows = q.query(params![a, b + 1, key])?;
        while let Some(r) = rows.next()? {
            let k: String = r.get(3)?;
            if scope == "exam" && k != "goal" {
                continue;
            }
            if scope=="game" && matches!(k.as_str(),"review"|"mastered"|"weak") && !db.query_row("SELECT EXISTS(SELECT 1 FROM study_attempts WHERE source=?1 AND surface='overlay')",[r.get::<_,String>(4)?],|r|r.get::<_,bool>(0))? {continue;}
            if k != "shop"
                && ((k == "pomodoro" && r.get::<_, String>(4)? == key)
                    || inside(&windows, r.get(0)?))
            {
                s.xp += r.get::<_, i64>(1)?;
                s.dust += r.get::<_, i64>(2)?;
            }
        }
    }
    Ok((s, segments))
}

pub fn summary(db: &Connection, deck: Option<&str>) -> Sql<Summary> {
    calculate(
        db,
        &Filter {
            deck: deck.map(str::to_owned),
            ..Default::default()
        },
        None,
        false,
    )
    .map(|p| p.0)
}
async fn query_stats<T: Send + 'static>(
    app: AppHandle,
    job: impl FnOnce(&DbState) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || job(&app.state::<DbState>()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn get_study_summary(app: AppHandle, filter: Filter) -> Result<Summary, String> {
    query_stats(app, move |db| {
        calculate(&db.0.lock().unwrap(), &filter, None, false)
            .map(|p| p.0)
            .map_err(err)
    })
    .await
}
#[tauri::command]
pub async fn get_study_timeline(
    app: AppHandle,
    filter: Filter,
    limit: Option<usize>,
) -> Result<Value, String> {
    query_stats(app, move |db| {
        let mut rows = calculate(&db.0.lock().unwrap(), &filter, None, true)
            .map_err(err)?
            .1;
        if let Some(limit) = limit {
            rows.truncate(limit)
        }
        Ok(json!(rows))
    })
    .await
}
#[tauri::command]
pub async fn get_study_trends(app: AppHandle, mut filter: Filter) -> Result<Vec<Summary>, String> {
    query_stats(app, move |db| {
        let (mut d, last) = filter.days();
        let mut out = vec![];
        if (last - d).num_days() > 3660 {
            return Err("range".into());
        }
        loop {
            filter.from = Some(d);
            filter.to = Some(d);
            out.push(
                calculate(&db.0.lock().unwrap(), &filter, None, false)
                    .map_err(err)?
                    .0,
            );
            if d == last {
                break;
            }
            d = d.succ_opt().ok_or("date")?;
        }
        Ok(out)
    })
    .await
}
#[tauri::command]
pub fn list_study_sessions(
    db: State<'_, DbState>,
    day: Option<NaiveDate>,
) -> Result<Vec<Value>, String> {
    let db = db.0.lock().unwrap();
    let (a, b) = day.map(bounds).unwrap_or((0, i64::MAX));
    let mut stmt=db.prepare("SELECT id,kind,start,finish,label FROM study_sessions WHERE closed=1 AND finish>=?1 AND start<?2 ORDER BY start DESC LIMIT ?3").map_err(err)?;
    let rows=stmt.query_map(params![a,b,if day.is_some(){-1}else{50}],|r|Ok(json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"start":r.get::<_,i64>(2)?,"end":r.get::<_,i64>(3)?,"label":r.get::<_,Option<String>>(4)?}))).map_err(err)?;
    rows.collect::<Sql<Vec<_>>>().map_err(err)
}
#[tauri::command]
pub async fn get_study_session_report(app: AppHandle, id: String) -> Result<Summary, String> {
    query_stats(app, move |db| {
        report(&db.0.lock().unwrap(), &id).map_err(err)
    })
    .await
}
pub fn report(db: &Connection, id: &str) -> Sql<Summary> {
    calculate(db, &Filter::default(), Some(id), false).map(|p| p.0)
}
