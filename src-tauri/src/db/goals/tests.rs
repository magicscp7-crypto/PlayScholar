use super::*;

// Run the real migration twice on an isolated SQLite copy. Keep the source read-only.
#[test]
fn migrate_legacy_database() {
    let Some(path) = std::env::var_os("PLAY_SCHOLAR_LEGACY_FIXTURE") else {
        return;
    };
    let source =
        Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let tmp = std::env::temp_dir().join(format!("{}.db", crate::db::generate_id("goal_migration")));
    source
        .execute("VACUUM INTO ?1", [tmp.to_str().unwrap()])
        .unwrap();
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _cleanup = Cleanup(tmp.clone());
    let conn = Connection::open(&tmp).unwrap();
    let counts = || {
        ["cards", "review_logs", "decks", "app_settings"].map(|t| {
            conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        })
    };
    let before = counts();
    for _ in 0..2 {
        crate::db::init_schema(&conn).unwrap();
        assert_eq!(before, counts());
        let stats = crate::db::get_today_stats_inner(&conn).unwrap();
        let data = evaluate(&conn, Local::now().date_naive()).unwrap();
        assert_eq!(stats.total_cards, data.overview.total);
        assert_eq!(stats.mastered_cards, data.overview.mastered);
    }
    assert_eq!(
        conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "ok"
    );
}

fn setup() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    crate::db::init_schema(&db).unwrap();
    db.execute_batch(
        "DELETE FROM cards;
        INSERT INTO decks (id,name,created_at) VALUES ('books','Reading','now');
        INSERT INTO cards (id,deck_id,knowledge_point_id,card_type,question,due_at,created_at)
        VALUES ('a','books','1','mcq','A','2020','now'),('b','books','2','mcq','B','2020','now'),
        ('c','books','3','mcq','C','2020','now'),('d','books','4','mcq','D','2020','now');
        UPDATE cards SET fsrs_state=2,stability=7 WHERE id='a';
        UPDATE cards SET flagged_for_review=1 WHERE id='b';",
    )
    .unwrap();
    db
}

fn goal(kind: Kind, target: i64) -> Goal {
    Goal {
        id: None,
        title: "Reading".into(),
        goal_type: kind,
        deck_id: Some("books".into()),
        target_value: target,
        deadline_date: None,
    }
}

#[test]
fn ongoing_to_dated_and_back_keeps_history() {
    let db = setup();
    let today = Local::now().date_naive();
    let id = save(&db, goal(Kind::DeckMastery, 75)).unwrap();
    crate::db::init_schema(&db).unwrap();
    let initial = evaluate(&db, today).unwrap();
    assert_eq!(initial.overview.mastered, 1);
    assert_eq!(initial.goals[0].risk_level, None);
    assert_eq!(initial.goals[0].gap_today, None);
    let mut dated = goal(Kind::DeckMastery, 75);
    dated.id = Some(id.clone());
    dated.deadline_date = Some(today + Duration::days(1));
    save(&db, dated).unwrap();
    let stats = evaluate(&db, today).unwrap();
    assert_eq!(stats.goals[0].gap_today, Some(1));
    assert_eq!(stats.goals[0].risk_level, Some("insufficient_data"));
    db.execute("UPDATE cards SET fsrs_state=2,stability=7 WHERE id='b'", [])
        .unwrap();
    let stats = evaluate(&db, today).unwrap();
    assert_eq!(stats.goals[0].gap_today, Some(0));
    assert!(!stats.goals[0].completed);
    assert_eq!(
        evaluate(&db, today + Duration::days(2)).unwrap().goals[0].risk_level,
        Some("overdue")
    );
    let mut ongoing = goal(Kind::DeckMastery, 75);
    ongoing.id = Some(id);
    save(&db, ongoing).unwrap();
    let after = evaluate(&db, today).unwrap();
    assert_eq!(after.goals[0].current, 2);
    assert_eq!(after.goals[0].risk_level, None);
    assert_eq!(after.goals[0].projected_completion_date, None);
    assert_eq!(after.goals[0].recommended_daily_pace, None);
}

#[test]
fn repeated_reviews_are_not_mastery_and_reset_at_local_midnight() {
    let db = setup();
    let day = Local::now().date_naive();
    save(&db, goal(Kind::DailyReviews, 2)).unwrap();
    let (start, end) = local_day_bounds_utc(day);
    db.execute(
        "INSERT INTO review_logs(id,card_id,rating,state,reviewed_at)
        VALUES('r1','b',3,1,?1),('r2','b',3,1,?1),('r3','b',3,1,?2)",
        params![start, end],
    )
    .unwrap();
    for _ in 0..2 {
        let data = evaluate(&db, day).unwrap();
        assert_eq!(data.goals[0].current, 2);
        assert!(data.goals[0].completed);
        assert_eq!(data.overview.mastered, 1);
    }
    let n: i64 = db
        .query_row(
            "SELECT count(*) FROM study_events WHERE kind='goal'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1);
    let next = evaluate(&db, day.succ_opt().unwrap()).unwrap();
    assert_eq!(next.goals[0].gap_today, Some(1));
    assert_eq!(next.goals[0].risk_level, None);
}

#[test]
fn weak_goal_freezes_cohort_and_invalid_creation_rolls_back() {
    let db = setup();
    let today = Local::now().date_naive();
    assert!(save(&db, goal(Kind::WeaknessClearance, 2)).is_err());
    assert!(list(&db).unwrap().is_empty());
    save(&db, goal(Kind::WeaknessClearance, 1)).unwrap();
    db.execute("UPDATE cards SET suspended=1 WHERE id='b'", [])
        .unwrap();
    let data = evaluate(&db, today).unwrap();
    assert_eq!(data.goals[0].excluded, 1);
    assert!(!data.goals[0].completed);
    db.execute_batch(
        "UPDATE cards SET suspended=0,flagged_for_review=0 WHERE id='b';
        UPDATE cards SET fsrs_state=3 WHERE id='c'",
    )
    .unwrap();
    assert!(evaluate(&db, today).unwrap().goals[0].completed);
}

#[test]
fn projections_reject_replaced_cards_and_zero_growth() {
    let db = setup();
    let today = Local::now().date_naive();
    let mut g = goal(Kind::DeckMastery, 100);
    g.deadline_date = Some(today + Duration::days(3));
    save(&db, g).unwrap();
    let future = today + Duration::days(2);
    assert_eq!(
        evaluate(&db, future).unwrap().goals[0].projected_completion_date,
        None
    );
    db.execute("UPDATE cards SET fsrs_state=2,stability=9 WHERE id='b'", [])
        .unwrap();
    let data = evaluate(&db, future).unwrap();
    assert_eq!(
        data.goals[0].projected_completion_date,
        Some(future + Duration::days(4))
    );
    assert_eq!(data.goals[0].risk_level, Some("at_risk"));
    db.execute_batch(
        "UPDATE cards SET suspended=1 WHERE id='c'; UPDATE cards SET suspended=0 WHERE id='c'",
    )
    .unwrap();
    assert_eq!(
        evaluate(&db, future).unwrap().goals[0].projected_completion_date,
        None
    );
}
