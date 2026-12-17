use super::*;
fn setup() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    crate::db::init_schema(&db).unwrap();
    db.execute("UPDATE study_epoch SET since=0", []).unwrap();
    db
}
fn add(db: &Connection, id: &str, a: i64, b: i64, kind: &str) {
    db.execute(
        "INSERT INTO study_intervals VALUES(?1,?2,?3,?4,'main',NULL,NULL,NULL)",
        params![id, a, b, kind],
    )
    .unwrap();
}
#[test]
fn overlap_sources_and_rates() {
    let db = setup();
    let day = Local::now().date_naive();
    let (a, _) = bounds(day);
    let m = 60000;
    focus(&db, "p", "focus", a, a + 25 * m, true).unwrap();
    add(&db, "r", a, a + 10 * m, "read");
    add(&db, "q", a + 10 * m, a + 25 * m, "review");
    add(&db, "extra", a + 30 * m, a + 35 * m, "review");
    for i in 0..40 {
        db.execute("INSERT INTO study_attempts(id,question,kind,surface,at,correct,rating) VALUES(?1,?2,'learn','main',?3,?4,?5)",params![i,i%35,a+i,(i<20).then_some(i<17),(20..30).contains(&i).then_some(3)]).unwrap();
    }
    let s = summary(&db, None).unwrap();
    assert_eq!((s.total, s.answer, s.read), (Some(30 * m), 20 * m, 10 * m));
    assert_eq!(
        (
            s.unique,
            s.attempts,
            s.objective,
            s.correct,
            s.assessed,
            s.remembered
        ),
        (35, 40, 20, 17, 10, 10)
    );
    assert_eq!(daily(&db, day).unwrap(), (40, 30));
    let p = report(&db, "p").unwrap();
    assert_eq!((p.focus, p.answer, p.attempts), (25 * m, 15 * m, 40));
}
#[test]
fn pause_boundaries_and_midnight() {
    let db = setup();
    let day = Local::now().date_naive();
    let (a, _) = bounds(day);
    focus(&db, "p", "free", a - 1000, a + 1000, false).unwrap();
    focus(&db, "p", "free", a + 3000, a + 4000, true).unwrap();
    add(&db, "r", a, a + 5000, "read");
    for i in [999, 1000, 2999, 3000, 4000] {
        db.execute("INSERT INTO study_attempts(id,question,kind,surface,at) VALUES(?1,'q','review','main',?2)",params![i,a+i]).unwrap();
    }
    let p = report(&db, "p").unwrap();
    assert_eq!((p.focus, p.read, p.attempts), (3000, 2000, 2));
    let s = summary(&db, None).unwrap();
    assert_eq!((s.total, s.attempts), (Some(5000), 5));
    let f = Filter {
        from: day.pred_opt(),
        ..Default::default()
    };
    assert_eq!(calculate(&db, &f, None, false).unwrap().0.total, Some(1000));
}
#[test]
fn exam_retry_and_adjustment() {
    let db = setup();
    let t = now();
    for _ in 0..2 {
        record(
            &db,
            Activity {
                op: "exam".into(),
                id: "e".into(),
                start: t - 4000,
                end: t,
                deck: None,
                surface: None,
                items: Some(vec![Trace {
                    question: "seed_2".into(),
                    at: t,
                    correct: Some(false),
                    spans: vec![(t - 3000, t - 2000), (t - 1500, t)],
                    ..Default::default()
                }]),
            },
        )
        .unwrap();
    }
    db.execute_batch("INSERT INTO study_adjustments VALUES('adjust','e','seed_2');
 INSERT INTO review_logs(id,card_id,rating,state,elapsed_ms,reviewed_at) VALUES('adjust','seed_2',1,1,2000,datetime('now'));").unwrap();
    let p = report(&db, "e").unwrap();
    assert_eq!((p.attempts, p.answer, p.earned, p.xp), (1, 2500, 0, 0));
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM actual_reviews", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}
#[test]
fn legacy_and_backup() {
    let db = setup();
    db.execute_batch("DELETE FROM study_epoch;
 INSERT INTO review_logs(id,card_id,rating,state,elapsed_ms,reviewed_at) VALUES('old','seed_2',3,1,1200,'2020-03-01T12:00:00Z');
 DELETE FROM reward_ledger;
 INSERT INTO focus_days VALUES('2020-03-01',125);").unwrap();
    for _ in 0..2 {
        crate::db::init_schema(&db).unwrap()
    }
    let f = Filter {
        from: Some(NaiveDate::from_ymd_opt(2020, 3, 1).unwrap()),
        ..Default::default()
    };
    let p = calculate(&db, &f, None, false).unwrap().0;
    assert_eq!(
        (p.total, p.estimated, p.attempts, p.focus, p.earned),
        (None, 1200, 1, 125000, 0)
    );
    assert_eq!((p.assessed, p.objective, p.reviews), (0, 0, 1));
    db.execute("DELETE FROM cards WHERE id='seed_2'", [])
        .unwrap();
    assert_eq!(calculate(&db, &f, None, false).unwrap().0.attempts, 0);
}
#[test]
fn interrupted_session_and_context() {
    let db = setup();
    let a = bounds(Local::now().date_naive()).0;
    focus(&db, "timer", "free", a, a + 1500, false).unwrap();
    session(&db, "match", "game", a, a + 2000, false, Some("Game")).unwrap();
    for (id, k, offset) in [
        ("q", "overlay", 1250),
        ("m", "main", 1600),
        ("q2", "overlay", 3000),
    ] {
        db.execute("INSERT INTO study_attempts(id,question,kind,surface,at,correct) VALUES(?1,'q','review',?2,?3,1)",params![id,k,a+offset]).unwrap();
        db.execute(
            "INSERT INTO study_intervals VALUES(?1,?2,?3,'review',?4,NULL,?1,NULL)",
            params![id, a + offset - 1000, a + offset, k],
        )
        .unwrap();
    }
    init(&db).unwrap();
    let p = report(&db, "timer").unwrap();
    assert_eq!((p.elapsed, p.focus, p.attempts), (1500, 1500, 1));
    let m = report(&db, "match").unwrap();
    assert_eq!(
        (m.total, m.elapsed, m.correct, m.attempts),
        (Some(1000), 2000, 1, 1)
    );
    for k in ["main", "game", "overlay"] {
        let f = Filter {
            surface: Some(k.to_string()),
            ..Default::default()
        };
        assert_eq!(calculate(&db, &f, None, false).unwrap().0.attempts, 1);
    }
    focus(&db, "timer", "free", a + 4000, a + 4250, true).unwrap();
    assert_eq!(report(&db, "timer").unwrap().focus, 1750);
}
#[test]
fn late_activity_and_undo_reconcile_previous_day() {
    let db = setup();
    let today = Local::now().date_naive();
    let a = bounds(today).0;
    db.execute(
        "INSERT INTO study_goals VALUES('g','Time','daily_study_minutes',NULL,1,NULL,'')",
        [],
    )
    .unwrap();
    db.execute(
        "INSERT INTO goal_days VALUES('g',?1,0,0,1,0)",
        [today.pred_opt().unwrap().to_string()],
    )
    .unwrap();
    add(&db, "read", a - 60500, a + 1200, "read");
    for _ in 0..2 {
        crate::db::goals::reconcile_previous(&db, a - 60500).unwrap();
    }
    let earned = || {
        db.query_row(
            "SELECT count(*) FROM reward_ledger WHERE kind='goal'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    };
    assert_eq!(earned(), 1);
    db.execute("DELETE FROM study_intervals WHERE id='read'", [])
        .unwrap();
    crate::db::goals::reconcile_previous(&db, 0).unwrap();
    assert_eq!(earned(), 0);
}
#[test]
fn hundred_thousand() {
    let db = setup();
    let day = Local::now().date_naive();
    let (a, _) = bounds(day);
    db.execute("WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<99999)
 INSERT INTO study_attempts(id,question,kind,surface,at,rating) SELECT i,i%10000,'review','main',?1-i*25000,3 FROM n",[a+1800000]).unwrap();
    db.execute("INSERT INTO study_intervals SELECT id,at-15000,at,kind,surface,NULL,id,NULL FROM study_attempts",[]).unwrap();
    let f = Filter {
        from: Some(day - chrono::Duration::days(30)),
        to: Some(day),
        ..Default::default()
    };
    let start = std::time::Instant::now();
    let s = calculate(&db, &f, None, false).unwrap().0;
    assert_eq!((s.attempts, s.unique), (100000, 10000));
    let full = start.elapsed();
    let start = std::time::Instant::now();
    for _ in 0..10 {
        assert_eq!(summary(&db, None).unwrap().attempts, 73);
    }
    eprintln!(
        "100k history {:?}, daily refresh {:?} average",
        full,
        start.elapsed() / 10
    );
}
