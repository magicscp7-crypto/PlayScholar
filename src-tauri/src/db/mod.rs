pub mod backup;
pub mod curriculum;
pub mod documents;
pub mod dynamic;
pub mod goals;
pub mod stats;
pub mod gamification;
pub mod todos;
pub mod sources;
pub mod profiles;

use chrono::{Duration, Local, NaiveDate, TimeZone, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::Mutex;
use std::time::{Duration as StdDuration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

pub const DATA_CHANGED_EVENT: &str = "playscholar://data-changed";
pub const UNDO_MAX_AGE_SECS: u64 = 10;

pub struct DbState(pub Mutex<Connection>);

#[derive(Debug, Clone)]
pub struct PreviousCardFsrsState {
    pub fsrs_state: i64,
    pub due_at: String,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: i64,
    pub scheduled_days: i64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: Option<String>,
    pub learning_steps: i64,
    pub flagged_for_review: bool,
    pub buried_until: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReviewUndoSnapshot {
    pub card_id: String,
    pub previous_card_state: PreviousCardFsrsState,
    pub previous_siblings: Vec<(String, Option<String>)>,
    pub log_id: String,
    pub created_at: Instant,
}

#[derive(Default)]
pub struct UndoStore(pub Mutex<Option<ReviewUndoSnapshot>>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckRecord {
    pub id: String,
    pub course_id: String,
    pub deck_kind: String,
    pub name: String,
    pub description: String,
    pub exam_date: Option<String>,
    pub crunch_mode: bool,
    pub card_count: i64,
    pub due_count: i64,
    pub mastered_count: i64,
    pub created_at: String,
    pub learning_mode: String,
    pub curriculum_meta_json: String,
    pub vocab_config_json: String,
    pub unlocked_card_count: i64,
    pub lesson_count: i64,
    pub completed_lesson_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CourseRecord {
    pub id: String,
    pub name: String,
    pub description: String,
    pub exam_date: Option<String>,
    pub crunch_mode: bool,
    pub created_at: String,
    pub review_deck_id: Option<String>,
    pub learn_deck_id: Option<String>,
    pub document_count: i64,
    pub review_card_count: i64,
    pub review_due_count: i64,
    pub review_mastered_count: i64,
    pub lesson_count: i64,
    pub completed_lesson_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardRecord {
    pub id: String,
    pub knowledge_point_id: String,
    pub deck_id: String,
    pub document_id: Option<String>,
    pub card_type: String,
    pub page_number: i64,
    pub source_title: String,
    pub question: String,
    pub cloze_answer: Option<String>,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub explanation: String,
    pub speech_question: String,
    pub speech_answer: String,
    pub fsrs_state: i64,
    pub due_at: String,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: i64,
    pub scheduled_days: i64,
    pub learning_steps: i64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: Option<String>,
    pub suspended: bool,
    pub flagged_for_review: bool,
    pub buried_until: Option<String>,
    pub created_at: String,
    pub importance: i64,
    pub lesson_id: Option<String>,
    pub cognitive_tier: String,
    pub curriculum_locked: bool,
    pub curriculum_retired: bool,
    pub step_order: i64,
    pub vocab_meta_json: String,
    pub blitz_json: String,
    pub blitz_half_cleared: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCardInput {
    pub id: Option<String>,
    pub knowledge_point_id: Option<String>,
    pub deck_id: String,
    pub document_id: Option<String>,
    pub card_type: String,
    pub page_number: Option<i64>,
    pub source_title: Option<String>,
    pub question: String,
    pub cloze_answer: Option<String>,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub explanation: Option<String>,
    pub speech_question: Option<String>,
    pub speech_answer: Option<String>,
    pub importance: Option<i64>,
    #[serde(default)]
    pub lesson_id: Option<String>,
    #[serde(default)]
    pub cognitive_tier: Option<String>,
    #[serde(default)]
    pub curriculum_locked: Option<bool>,
    #[serde(default)]
    pub curriculum_retired: Option<bool>,
    #[serde(default)]
    pub step_order: Option<i64>,
    #[serde(default)]
    pub vocab_meta_json: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitReviewInput {
    #[serde(default)]
    pub trace: stats::Trace,
    pub card_id: String,
    pub rating: i64,
    pub fsrs_state: i64,
    pub due_at: String,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: i64,
    pub scheduled_days: i64,
    #[serde(default)]
    pub learning_steps: i64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: String,
    pub elapsed_ms: i64,
    pub mode: String,
    pub profile_id: String,
    pub flag_for_review: bool,
    pub bury_siblings: bool,
    #[serde(default)]
    pub blitz_half_cleared: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardBlitzPatch {
    pub card_id: String,
    pub blitz_json: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayStats {
    pub reviewed_today: i64,
    pub due_count: i64,
    pub flagged_count: i64,
    pub total_cards: i64,
    pub new_cards: i64,
    pub learning_cards: i64,
    pub mastered_cards: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyReviewPoint {
    pub date: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerReviewLog {
    pub card_id: String,
    pub rating: i32,
    pub reviewed_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyProgressSummary {
    pub total_cards: i64,
    pub new_cards: i64,
    pub learning_cards: i64,
    pub mastered_cards: i64,
    pub due_count: i64,
    pub flagged_count: i64,
    pub reviewed_today: i64,
    pub total_reviews: i64,
    pub accuracy_pct: i64,
    pub streak_days: i64,
    pub streak_freezes: i64,
    pub daily_history: Vec<DailyReviewPoint>,
}

pub(crate) fn emit_data_changed(app: &AppHandle) {
    let _ = app.emit(DATA_CHANGED_EVENT, ());
}

static NEXT_ID_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) fn generate_id(prefix: &str) -> String {
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let seq = NEXT_ID_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{prefix}_{ts:x}_{seq:x}")
}

/// Converts a local calendar date into `[start_utc, end_utc)` 19-char UTC ISO prefixes
/// (`"%Y-%m-%dT%H:%M:%S"`) so SQLite string comparisons accurately bound RFC3339 timestamps.
pub fn local_day_bounds_utc(local_date: NaiveDate) -> (String, String) {
    let next_date = local_date.succ_opt().unwrap_or(local_date);
    let to_utc_str = |d: NaiveDate| -> String {
        let naive_dt = d.and_hms_opt(0, 0, 0).expect("valid midnight");
        let local_dt = Local
            .from_local_datetime(&naive_dt)
            .earliest()
            .or_else(|| Local.from_local_datetime(&naive_dt).latest())
            .unwrap_or_else(|| Local.from_utc_datetime(&naive_dt));
        local_dt.with_timezone(&Utc).format("%Y-%m-%dT%H:%M:%S").to_string()
    };
    (to_utc_str(local_date), to_utc_str(next_date))
}

pub fn init_db(app: &AppHandle) -> Result<Connection, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    fs::create_dir_all(&app_dir).map_err(|e| format!("Failed to create app_data_dir: {e}"))?;

    let db_path = app_dir.join("playscholar.db");
    let conn = Connection::open(&db_path).map_err(|e| format!("SQLite open failed: {e}"))?;
    backup_before_stats(&conn, &db_path)?;
    init_schema(&conn)?;
    Ok(conn)
}

/// The desktop app and MCP can both be the first client to open a 1.x database.
/// Snapshot committed data (including WAL) before making any schema changes.
pub fn backup_before_stats(conn: &Connection, path: &std::path::Path) -> Result<(), String> {
    let legacy: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='cards')
         AND NOT EXISTS(SELECT 1 FROM sqlite_master WHERE name='study_epoch')",
        [], |r| r.get(0),
    ).map_err(|e| e.to_string())?;
    if legacy {
        let backup = path.with_file_name(format!("before-stats-{}.db", Utc::now().timestamp_millis()));
        conn.execute("VACUUM INTO ?1", [backup.to_string_lossy().as_ref()])
            .map_err(|e| format!("Pre-upgrade backup failed: {e}"))?;
    }
    Ok(())
}

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS decks (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            exam_date TEXT,
            crunch_mode INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cards (
            id TEXT PRIMARY KEY,
            knowledge_point_id TEXT NOT NULL,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            card_type TEXT NOT NULL CHECK(card_type IN ('cloze', 'mcq')),
            page_number INTEGER NOT NULL DEFAULT 1,
            source_title TEXT NOT NULL DEFAULT '',
            question TEXT NOT NULL,
            cloze_answer TEXT,
            options_json TEXT,
            correct_option_index INTEGER,
            explanation TEXT NOT NULL DEFAULT '',
            speech_question TEXT NOT NULL DEFAULT '',
            speech_answer TEXT NOT NULL DEFAULT '',
            fsrs_state INTEGER NOT NULL DEFAULT 0,
            due_at TEXT NOT NULL,
            stability REAL NOT NULL DEFAULT 0.0,
            difficulty REAL NOT NULL DEFAULT 0.0,
            elapsed_days INTEGER NOT NULL DEFAULT 0,
            scheduled_days INTEGER NOT NULL DEFAULT 0,
            learning_steps INTEGER NOT NULL DEFAULT 0,
            reps INTEGER NOT NULL DEFAULT 0,
            lapses INTEGER NOT NULL DEFAULT 0,
            last_review TEXT,
            suspended INTEGER NOT NULL DEFAULT 0,
            flagged_for_review INTEGER NOT NULL DEFAULT 0,
            buried_until TEXT,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_cards_deck_due ON cards(deck_id, suspended, due_at);
        CREATE INDEX IF NOT EXISTS idx_cards_kp ON cards(knowledge_point_id);
        CREATE INDEX IF NOT EXISTS idx_cards_flagged ON cards(flagged_for_review);

        CREATE TABLE IF NOT EXISTS review_logs (
            id TEXT PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            rating INTEGER NOT NULL,
            state INTEGER NOT NULL,
            elapsed_ms INTEGER NOT NULL DEFAULT 0,
            mode TEXT NOT NULL DEFAULT 'visual',
            profile_id TEXT NOT NULL DEFAULT 'turn_based',
            reviewed_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_review_logs_date ON review_logs(reviewed_at);

        CREATE TABLE IF NOT EXISTS streak_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            freezes INTEGER NOT NULL DEFAULT 0,
            last_checked_day TEXT,
            last_reward_day TEXT,
            frozen_days_json TEXT NOT NULL DEFAULT '[]'
        );
        ",
    )
    .map_err(|e| format!("SQLite migration failed: {e}"))?;

    // Idempotent additive migration for pre-existing databases lacking learning_steps
    let has_learning_steps: bool = conn
        .prepare("PRAGMA table_info(cards)")
        .and_then(|mut stmt| {
            let cols: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .filter_map(|r| r.ok())
                .collect();
            Ok(cols.iter().any(|c| c == "learning_steps"))
        })
        .unwrap_or(false);
    if !has_learning_steps {
        conn.execute(
            "ALTER TABLE cards ADD COLUMN learning_steps INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| format!("Failed adding learning_steps to cards: {e}"))?;
    }

    // Idempotent additive migrations for Vocab Mode (decks.vocab_config_json, cards.vocab_meta_json, review_logs.was_new)
    let table_has_col = |table: &str, col: &str| -> bool {
        conn.prepare(&format!("PRAGMA table_info({table})"))
            .and_then(|mut stmt| {
                let cols: Vec<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                Ok(cols.iter().any(|c| c == col))
            })
            .unwrap_or(false)
    };
    if !table_has_col("decks", "vocab_config_json") {
        conn.execute(
            "ALTER TABLE decks ADD COLUMN vocab_config_json TEXT NOT NULL DEFAULT '{}'",
            [],
        )
        .map_err(|e| format!("Failed adding vocab_config_json to decks: {e}"))?;
    }
    if !table_has_col("cards", "vocab_meta_json") {
        conn.execute(
            "ALTER TABLE cards ADD COLUMN vocab_meta_json TEXT NOT NULL DEFAULT ''",
            [],
        )
        .map_err(|e| format!("Failed adding vocab_meta_json to cards: {e}"))?;
    }
    if !table_has_col("cards", "blitz_json") {
        conn.execute(
            "ALTER TABLE cards ADD COLUMN blitz_json TEXT NOT NULL DEFAULT ''",
            [],
        )
        .map_err(|e| format!("Failed adding blitz_json to cards: {e}"))?;
    }
    if !table_has_col("cards", "blitz_half_cleared") {
        conn.execute(
            "ALTER TABLE cards ADD COLUMN blitz_half_cleared INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| format!("Failed adding blitz_half_cleared to cards: {e}"))?;
    }
    if !table_has_col("review_logs", "was_new") {
        conn.execute(
            "ALTER TABLE review_logs ADD COLUMN was_new INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| format!("Failed adding was_new to review_logs: {e}"))?;
    }

    profiles::init_profiles_table(conn)?;
    documents::init_documents_tables(conn)?;
    sources::init(conn).map_err(|e|e.to_string())?;
    dynamic::init_dynamic_tables(conn)?;
    curriculum::init_curriculum_tables(conn)?;
    seed_starter_deck_if_empty(conn)?;
    crate::pomodoro::init(conn).map_err(|e|e.to_string())?;
    todos::init(conn).map_err(|e|e.to_string())?;
    goals::init(conn).map_err(|e| format!("Study goals migration failed: {e}"))?;
    conn.execute_batch(include_str!("rewards.sql")).map_err(|e|e.to_string())?;
    stats::init(conn).map_err(|e|format!("Statistics migration: {e}"))?;
    goals::baseline(conn).map_err(|e|e.to_string())?;
    let _ = conn.execute_batch("PRAGMA user_version = 1;");
    Ok(())
}

fn seed_starter_deck_if_empty(conn: &Connection) -> Result<(), String> {
    // Respect user choice if they deliberately deleted the starter deck after first boot
    let already_seeded: Option<String> = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = 'starter_deck_seeded'",
            [],
            |row| row.get(0),
        )
        .optional()
        .unwrap_or(None);
    if already_seeded.is_some() {
        return Ok(());
    }

    let deck_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM decks", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if deck_count > 0 {
        let _ = conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('starter_deck_seeded', '1')",
            [],
        );
        return Ok(());
    }

    let now = Utc::now().to_rfc3339();
    let deck_id = "starter_deck";
    let course_id = "course_starter_deck";
    conn.execute(
        "INSERT OR IGNORE INTO courses (id, name, description, exam_date, crunch_mode, created_at)
         VALUES (?1, ?2, ?3, NULL, 0, ?4)",
        params![
            course_id,
            "PlayScholar 体验卡组 / Starter Deck",
            "内置双轨体验卡（含姊妹卡避让与 KaTeX 公式示例），免 API Key 即开即玩",
            &now
        ],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at, course_id, deck_kind, learning_mode)
         VALUES (?1, ?2, ?3, NULL, 0, ?4, ?5, 'review', 'review')",
        params![
            deck_id,
            "PlayScholar 体验卡组 / Starter Deck",
            "内置双轨体验卡（含姊妹卡避让与 KaTeX 公式示例），免 API Key 即开即玩",
            &now,
            course_id
        ],
    )
    .map_err(|e| e.to_string())?;

    let seed_cards: Vec<(&str, &str, &str, i64, &str, &str, Option<&str>, Option<&str>, Option<i64>, &str, &str, &str)> = vec![
        (
            "seed_1",
            "kp_anticheat",
            "mcq",
            1,
            "PlayScholar Quickstart.pdf",
            "在 PlayScholar 的「实时动作/竞技」预设中，防反作弊安全的核心实现原则是什么？",
            None,
            Some(r#"["仅使用外部系统级透明置顶窗口，零 DLL 注入与零内存读取","通过 DirectX Hook 直接绘制到游戏渲染管线","注入 DLL 监听游戏内部战斗状态变量","接管显卡驱动帧缓冲层叠 UI"]"#),
            Some(0),
            "外部置顶透明窗结合 Win32 WS_EX_NOACTIVATE 既不抢占焦点也不注入或读写游戏进程，遵循最小侵入外部窗口原则（仍建议在网游中关闭一切自动化联动）。",
            "在 PlayScholar 的实时动作预设中，防反作弊安全的核心实现原则是什么？",
            "仅使用外部系统级透明置顶窗口，零 DLL 注入与零内存读取。",
        ),
        (
            "seed_2",
            "kp_tcp_congestion",
            "cloze",
            12,
            "Computer Networks Ch.4.pdf",
            "TCP 拥塞控制中，慢启动阶段每经过一个 RTT，拥塞窗口 $cwnd$ 呈 {{c1::指数（翻倍）}} 增长；达到门限 $ssthresh$ 后进入拥塞避免阶段，改为 {{c2::线性（加性）}} 增长。",
            Some("指数（翻倍） / 线性（加性）"),
            None,
            None,
            "口诀：慢启动指数涨，过门限线性涨，遇超时门限折半、窗口归 1。",
            "TCP 拥塞控制中，慢启动和拥塞避免阶段的拥塞窗口分别如何增长？",
            "慢启动每 RTT 指数翻倍增长，达到门限后改为线性加性增长。",
        ),
        (
            "seed_3",
            "kp_tcp_congestion",
            "mcq",
            12,
            "Computer Networks Ch.4.pdf",
            "当 TCP 连接发生超时重传时，门限 $ssthresh$ 与拥塞窗口 $cwnd$ 的经典调整策略是？（与上一张挖空卡互为姊妹卡）",
            None,
            Some(r#"[ "ssthresh 设为当前 cwnd 的一半，cwnd 重置为 1 MSS", "ssthresh 不变，cwnd 减半", "ssthresh 翻倍，cwnd 归零", "两者同时保持不变" ]"#),
            Some(0),
            "超时表明网络拥塞较严重：新 ssthresh = max(cwnd / 2, 2)，同时 cwnd 重置为 1 MSS 重新慢启动。",
            "当 TCP 发生超时重传时，门限和拥塞窗口如何调整？",
            "门限设为当前窗口的一半，拥塞窗口重置为 1 个最大报文段。",
        ),
        (
            "seed_4",
            "kp_master_theorem",
            "cloze",
            19,
            "Algorithms & Complexity.pdf",
            "归并排序的递推式为 $T(n) = 2T(n/2) + O(n)$，由主定理（Master Theorem）可得其时间复杂度为 {{c1::$O(n \\log n)$}}。",
            Some("$O(n \\log n)$"),
            None,
            None,
            "满足主定理情形 2：$a=2, b=2, \\log_b a = 1$，与 $f(n)=O(n)$ 同阶，故 $T(n)=\\Theta(n \\log n)$。",
            "归并排序的递推式 T of n 等于 2 T of n 除以 2 加 O of n，时间复杂度是多少？",
            "由主定理情形二可得时间复杂度为 O n log n。",
        ),
        (
            "seed_5",
            "kp_deadlock",
            "mcq",
            27,
            "Operating Systems Ch.3.pdf",
            "下列哪项不属于产生死锁（Deadlock）的四个必要条件？",
            None,
            Some(r#"["互斥条件（Mutual Exclusion）","请求与保持（Hold and Wait）","时间片轮转（Round-Robin）","循环等待（Circular Wait）"]"#),
            Some(2),
            "死锁四必要条件为：互斥、占有且等待、不可剥夺（No Preemption）、循环等待。时间片轮转属于 CPU 调度算法。",
            "互斥、请求与保持、时间片轮转、循环等待，哪项不属于死锁必要条件？",
            "时间片轮转不属于，第四个必要条件是不可剥夺。",
        ),
    ];

    for (
        id,
        kp_id,
        card_type,
        page_num,
        source_title,
        question,
        cloze_answer,
        options_json,
        correct_idx,
        explanation,
        speech_q,
        speech_a,
    ) in seed_cards
    {
        conn.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0, ?14, ?14)",
            params![
                id,
                kp_id,
                deck_id,
                card_type,
                page_num,
                source_title,
                question,
                cloze_answer,
                options_json,
                correct_idx,
                explanation,
                speech_q,
                speech_a,
                &now
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    let _ = conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('starter_deck_seeded', '1')",
        [],
    );
    Ok(())
}

pub(crate) fn row_to_card(row: &rusqlite::Row<'_>) -> rusqlite::Result<CardRecord> {
    let options_json: Option<String> = row.get(8)?;
    let options = options_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok());
    Ok(CardRecord {
        id: row.get(0)?,
        knowledge_point_id: row.get(1)?,
        deck_id: row.get(2)?,
        card_type: row.get(3)?,
        page_number: row.get(4)?,
        source_title: row.get(5)?,
        question: row.get(6)?,
        cloze_answer: row.get(7)?,
        options,
        correct_option_index: row.get(9)?,
        explanation: row.get(10)?,
        speech_question: row.get(11)?,
        speech_answer: row.get(12)?,
        fsrs_state: row.get(13)?,
        due_at: row.get(14)?,
        stability: row.get(15)?,
        difficulty: row.get(16)?,
        elapsed_days: row.get(17)?,
        scheduled_days: row.get(18)?,
        reps: row.get(19)?,
        lapses: row.get(20)?,
        last_review: row.get(21)?,
        suspended: row.get::<_, i64>(22)? != 0,
        flagged_for_review: row.get::<_, i64>(23)? != 0,
        buried_until: row.get(24)?,
        created_at: row.get(25)?,
        document_id: row.get(26)?,
        importance: row.get::<_, Option<i64>>(27)?.unwrap_or(1),
        learning_steps: row.get::<_, Option<i64>>(28)?.unwrap_or(0),
        lesson_id: row.get::<_, Option<String>>(29)?,
        cognitive_tier: row
            .get::<_, Option<String>>(30)?
            .unwrap_or_else(|| "C3".to_string()),
        curriculum_locked: row.get::<_, Option<i64>>(31)?.unwrap_or(0) != 0,
        curriculum_retired: row.get::<_, Option<i64>>(32)?.unwrap_or(0) != 0,
        step_order: row.get::<_, Option<i64>>(33)?.unwrap_or(0),
        vocab_meta_json: row.get::<_, Option<String>>(34)?.unwrap_or_default(),
        blitz_json: row.get::<_, Option<String>>(35)?.unwrap_or_default(),
        blitz_half_cleared: row.get::<_, Option<i64>>(36)?.unwrap_or(0) != 0,
    })
}

pub(crate) const CARD_SELECT_COLS: &str = "
    id, knowledge_point_id, deck_id, card_type, page_number, source_title,
    question, cloze_answer, options_json, correct_option_index,
    explanation, speech_question, speech_answer,
    fsrs_state, due_at, stability, difficulty, elapsed_days, scheduled_days,
    reps, lapses, last_review, suspended, flagged_for_review, buried_until, created_at, document_id,
    importance, learning_steps, lesson_id, cognitive_tier, curriculum_locked, curriculum_retired, step_order,
    COALESCE(vocab_meta_json, ''), COALESCE(blitz_json, ''), COALESCE(blitz_half_cleared, 0)
";

const DECK_SELECT_EXPR: &str = "
    SELECT
        d.id, d.name, d.description, d.exam_date, d.crunch_mode, d.created_at,
        (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0) AS card_count,
        (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0
            AND c.curriculum_locked = 0 AND c.curriculum_retired = 0
            AND c.due_at <= ?1 AND (c.buried_until IS NULL OR c.buried_until <= ?1)) AS due_count,
        (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0
            AND c.curriculum_locked = 0 AND c.curriculum_retired = 0
            AND c.fsrs_state = 2 AND c.stability >= 7.0) AS mastered_count,
        COALESCE(d.learning_mode, 'review') AS learning_mode,
        COALESCE(d.curriculum_meta_json, '{}') AS curriculum_meta_json,
        (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0
            AND c.curriculum_locked = 0 AND c.curriculum_retired = 0) AS unlocked_card_count,
        (SELECT COUNT(*) FROM curriculum_lessons l WHERE l.deck_id = d.id) AS lesson_count,
        (SELECT COUNT(*) FROM curriculum_lessons l WHERE l.deck_id = d.id AND l.status = 'completed') AS completed_lesson_count,
        COALESCE(d.course_id, '') AS course_id,
        COALESCE(d.deck_kind, 'review') AS deck_kind,
        COALESCE(d.vocab_config_json, '{}') AS vocab_config_json
     FROM decks d
";

fn row_to_deck(row: &rusqlite::Row<'_>) -> rusqlite::Result<DeckRecord> {
    Ok(DeckRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        exam_date: row.get(3)?,
        crunch_mode: row.get::<_, i64>(4)? != 0,
        created_at: row.get(5)?,
        card_count: row.get(6)?,
        due_count: row.get(7)?,
        mastered_count: row.get(8)?,
        learning_mode: row.get(9)?,
        curriculum_meta_json: row.get(10)?,
        unlocked_card_count: row.get(11)?,
        lesson_count: row.get(12)?,
        completed_lesson_count: row.get(13)?,
        course_id: row.get(14)?,
        deck_kind: row.get(15)?,
        vocab_config_json: row.get::<_, Option<String>>(16)?.unwrap_or_else(|| "{}".to_string()),
    })
}

fn load_deck_record(conn: &Connection, deck_id: &str) -> Result<DeckRecord, String> {
    let now = Utc::now().to_rfc3339();
    conn.query_row(
        &format!("{DECK_SELECT_EXPR} WHERE d.id = ?2"),
        params![&now, deck_id],
        row_to_deck,
    )
    .map_err(|e| format!("Deck not found ({deck_id}): {e}"))
}

pub fn list_courses_inner(conn: &Connection) -> Result<Vec<CourseRecord>, String> {
    let now = Utc::now().to_rfc3339();
    let mut stmt = conn
        .prepare(
            "SELECT
                c.id, c.name, c.description, c.exam_date, c.crunch_mode, c.created_at,
                (SELECT d.id FROM decks d WHERE d.course_id = c.id AND COALESCE(d.deck_kind, 'review') = 'review' ORDER BY d.created_at ASC LIMIT 1) AS review_deck_id,
                (SELECT d.id FROM decks d WHERE d.course_id = c.id AND d.deck_kind = 'learn' ORDER BY d.created_at ASC LIMIT 1) AS learn_deck_id,
                (SELECT COUNT(*) FROM documents doc WHERE doc.course_id = c.id OR doc.deck_id IN (SELECT d.id FROM decks d WHERE d.course_id = c.id)) AS document_count,
                (SELECT COUNT(*) FROM cards card JOIN decks d ON d.id = card.deck_id
                 WHERE d.course_id = c.id AND COALESCE(d.deck_kind, 'review') = 'review' AND card.suspended = 0) AS review_card_count,
                (SELECT COUNT(*) FROM cards card JOIN decks d ON d.id = card.deck_id
                 WHERE d.course_id = c.id AND COALESCE(d.deck_kind, 'review') = 'review' AND card.suspended = 0
                   AND card.curriculum_locked = 0 AND card.curriculum_retired = 0
                   AND card.due_at <= ?1 AND (card.buried_until IS NULL OR card.buried_until <= ?1)) AS review_due_count,
                (SELECT COUNT(*) FROM cards card JOIN decks d ON d.id = card.deck_id
                 WHERE d.course_id = c.id AND COALESCE(d.deck_kind, 'review') = 'review' AND card.suspended = 0
                   AND card.curriculum_locked = 0 AND card.curriculum_retired = 0
                   AND card.fsrs_state = 2 AND card.stability >= 7.0) AS review_mastered_count,
                (SELECT COUNT(*) FROM curriculum_lessons l JOIN decks d ON d.id = l.deck_id
                 WHERE d.course_id = c.id AND d.deck_kind = 'learn') AS lesson_count,
                (SELECT COUNT(*) FROM curriculum_lessons l JOIN decks d ON d.id = l.deck_id
                 WHERE d.course_id = c.id AND d.deck_kind = 'learn' AND l.status = 'completed') AS completed_lesson_count
             FROM courses c
             ORDER BY c.created_at ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![&now], |row| {
            Ok(CourseRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                exam_date: row.get(3)?,
                crunch_mode: row.get::<_, i64>(4)? != 0,
                created_at: row.get(5)?,
                review_deck_id: row.get(6)?,
                learn_deck_id: row.get(7)?,
                document_count: row.get(8)?,
                review_card_count: row.get(9)?,
                review_due_count: row.get(10)?,
                review_mastered_count: row.get(11)?,
                lesson_count: row.get(12)?,
                completed_lesson_count: row.get(13)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut result = Vec::new();
    for item in rows {
        result.push(item.map_err(|e| e.to_string())?);
    }
    Ok(result)
}

#[tauri::command]
pub fn list_courses(db: State<'_, DbState>) -> Result<Vec<CourseRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    list_courses_inner(&conn)
}

#[tauri::command]
pub fn create_course(
    app: AppHandle,
    db: State<'_, DbState>,
    name: String,
    description: Option<String>,
    exam_date: Option<String>,
    crunch_mode: Option<bool>,
) -> Result<CourseRecord, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let course_id = generate_id("course");
    let review_deck_id = generate_id("deck");
    let now = Utc::now().to_rfc3339();
    let desc = description.unwrap_or_default();
    let crunch = crunch_mode.unwrap_or(false);
    let crunch_int = if crunch { 1 } else { 0 };

    conn.execute(
        "INSERT INTO courses (id, name, description, exam_date, crunch_mode, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![&course_id, &name, &desc, &exam_date, crunch_int, &now],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at, course_id, deck_kind, learning_mode)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'review', 'review')",
        params![&review_deck_id, &name, &desc, &exam_date, crunch_int, &now, &course_id],
    )
    .map_err(|e| e.to_string())?;

    emit_data_changed(&app);
    Ok(CourseRecord {
        id: course_id,
        name,
        description: desc,
        exam_date,
        crunch_mode: crunch,
        created_at: now,
        review_deck_id: Some(review_deck_id),
        learn_deck_id: None,
        document_count: 0,
        review_card_count: 0,
        review_due_count: 0,
        review_mastered_count: 0,
        lesson_count: 0,
        completed_lesson_count: 0,
    })
}

#[tauri::command]
pub fn ensure_course_learn_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    course_or_deck_id: String,
) -> Result<DeckRecord, String> {
    let deck = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let learn_deck_id =
            curriculum::ensure_course_learn_deck_inner(&conn, &course_or_deck_id)?;
        load_deck_record(&conn, &learn_deck_id)?
    };
    emit_data_changed(&app);
    Ok(deck)
}

pub fn delete_course_inner(conn: &mut Connection, course_id: &str) -> Result<Vec<String>, String> {
    let mut doc_ids = Vec::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id FROM documents
         WHERE course_id = ?1 OR deck_id IN (SELECT id FROM decks WHERE course_id = ?1)",
    ) {
        if let Ok(rows) = stmt.query_map(params![course_id], |r| r.get::<_, String>(0)) {
            for id in rows.flatten() {
                doc_ids.push(id);
            }
        }
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM documents
         WHERE course_id = ?1 OR deck_id IN (SELECT id FROM decks WHERE course_id = ?1)",
        params![course_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM decks WHERE course_id = ?1", params![course_id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM courses WHERE id = ?1", params![course_id])
        .map_err(|e| e.to_string())?;
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(doc_ids)
}

#[tauri::command]
pub fn delete_course(
    app: AppHandle,
    db: State<'_, DbState>,
    course_id: String,
) -> Result<(), String> {
    let doc_ids = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        delete_course_inner(&mut conn, &course_id)?
    };

    if let Ok(app_dir) = app.path().app_data_dir() {
        for doc_id in doc_ids {
            let dir = app_dir.join("pages").join(&doc_id);
            if dir.exists() {
                let _ = fs::remove_dir_all(dir);
            }
        }
    }

    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn list_decks(db: State<'_, DbState>) -> Result<Vec<DeckRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let now = Utc::now().to_rfc3339();
    let mut stmt = conn
        .prepare(&format!("{DECK_SELECT_EXPR} ORDER BY d.created_at ASC"))
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![&now], row_to_deck)
        .map_err(|e| e.to_string())?;

    let mut result = Vec::new();
    for item in rows {
        result.push(item.map_err(|e| e.to_string())?);
    }
    Ok(result)
}

#[tauri::command]
pub fn create_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    name: String,
    description: Option<String>,
    exam_date: Option<String>,
    crunch_mode: Option<bool>,
) -> Result<DeckRecord, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let id = generate_id("deck");
    let course_id = curriculum::unique_course_id(&conn, &id)?;
    let now = Utc::now().to_rfc3339();
    let desc = description.unwrap_or_default();
    let crunch = crunch_mode.unwrap_or(false);
    let crunch_int = if crunch { 1 } else { 0 };

    conn.execute(
        "INSERT INTO courses (id, name, description, exam_date, crunch_mode, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![&course_id, &name, &desc, &exam_date, crunch_int, &now],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at, course_id, deck_kind, learning_mode)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'review', 'review')",
        params![&id, &name, &desc, &exam_date, crunch_int, &now, &course_id],
    )
    .map_err(|e| e.to_string())?;

    emit_data_changed(&app);
    Ok(DeckRecord {
        id,
        course_id,
        deck_kind: "review".to_string(),
        name,
        description: desc,
        exam_date,
        crunch_mode: crunch,
        card_count: 0,
        due_count: 0,
        mastered_count: 0,
        created_at: now,
        learning_mode: "review".to_string(),
        curriculum_meta_json: "{}".to_string(),
        vocab_config_json: "{}".to_string(),
        unlocked_card_count: 0,
        lesson_count: 0,
        completed_lesson_count: 0,
    })
}

#[tauri::command]
pub fn create_vocab_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    name: String,
    description: Option<String>,
    vocab_config_json: Option<String>,
) -> Result<DeckRecord, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let id = generate_id("vdeck");
    let course_id = curriculum::unique_course_id(&conn, &id)?;
    let now = Utc::now().to_rfc3339();
    let desc = description.unwrap_or_default();
    let cfg_json = vocab_config_json
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "{}".to_string());

    conn.execute(
        "INSERT INTO courses (id, name, description, exam_date, crunch_mode, created_at)
         VALUES (?1, ?2, ?3, NULL, 0, ?4)",
        params![&course_id, &name, &desc, &now],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at, course_id, deck_kind, learning_mode, vocab_config_json)
         VALUES (?1, ?2, ?3, NULL, 0, ?4, ?5, 'review', 'vocab', ?6)",
        params![&id, &name, &desc, &now, &course_id, &cfg_json],
    )
    .map_err(|e| e.to_string())?;

    emit_data_changed(&app);
    Ok(DeckRecord {
        id,
        course_id,
        deck_kind: "review".to_string(),
        name,
        description: desc,
        exam_date: None,
        crunch_mode: false,
        card_count: 0,
        due_count: 0,
        mastered_count: 0,
        created_at: now,
        learning_mode: "vocab".to_string(),
        curriculum_meta_json: "{}".to_string(),
        vocab_config_json: cfg_json,
        unlocked_card_count: 0,
        lesson_count: 0,
        completed_lesson_count: 0,
    })
}

#[tauri::command]
pub fn update_vocab_deck_config(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    vocab_config_json: String,
) -> Result<DeckRecord, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "UPDATE decks SET vocab_config_json = ?1 WHERE id = ?2",
        params![&vocab_config_json, &deck_id],
    )
    .map_err(|e| e.to_string())?;
    let deck = load_deck_record(&conn, &deck_id)?;
    emit_data_changed(&app);
    Ok(deck)
}

#[tauri::command]
pub fn get_vocab_daily_new_counts(
    db: State<'_, DbState>,
) -> Result<std::collections::HashMap<String, i64>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let (start_utc, end_utc) = local_day_bounds_utc(Local::now().date_naive());
    let mut stmt = conn
        .prepare(
            "SELECT c.deck_id, COUNT(DISTINCT r.card_id)
             FROM actual_reviews r
             INNER JOIN cards c ON c.id = r.card_id
             WHERE r.was_new = 1 AND r.reviewed_at >= ?1 AND r.reviewed_at < ?2
             GROUP BY c.deck_id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![&start_utc, &end_utc], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut map = std::collections::HashMap::new();
    for item in rows {
        let (deck_id, count) = item.map_err(|e| e.to_string())?;
        map.insert(deck_id, count);
    }
    Ok(map)
}

#[tauri::command]
pub fn read_vocab_audio_base64(
    app: AppHandle,
    deck_id: String,
    filename: String,
) -> Result<String, String> {
    use base64::Engine;
    let safe_deck = deck_id.trim();
    let safe_name = filename.trim();
    if safe_deck.is_empty()
        || safe_name.is_empty()
        || safe_deck.contains("..")
        || safe_deck.contains('/')
        || safe_deck.contains('\\')
        || safe_name.contains("..")
        || safe_name.contains('/')
        || safe_name.contains('\\')
    {
        return Err("Invalid vocab audio path".to_string());
    }
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    let audio_path = app_dir.join("vocab_audio").join(safe_deck).join(safe_name);
    if !audio_path.is_file() {
        return Err("Vocab audio file not found".to_string());
    }
    let bytes = fs::read(&audio_path).map_err(|e| format!("Failed reading vocab audio: {e}"))?;
    let lower = safe_name.to_lowercase();
    let mime = if lower.ends_with(".ogg") || lower.ends_with(".oga") {
        "audio/ogg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".m4a") || lower.ends_with(".mp4") {
        "audio/mp4"
    } else if lower.ends_with(".webm") {
        "audio/webm"
    } else {
        "audio/mpeg"
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

#[tauri::command]
pub fn rename_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    name: String,
) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Deck name cannot be empty".to_string());
    }
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let course_id: String = conn
        .query_row(
            "SELECT COALESCE(course_id, '') FROM decks WHERE id = ?1",
            params![&deck_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    if !course_id.is_empty() {
        conn.execute(
            "UPDATE courses SET name = ?1 WHERE id = ?2",
            params![trimmed, &course_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE decks SET name = ?1 WHERE course_id = ?2",
            params![trimmed, &course_id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "UPDATE decks SET name = ?1 WHERE id = ?2",
            params![trimmed, &deck_id],
        )
        .map_err(|e| e.to_string())?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn update_deck_exam(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    exam_date: Option<String>,
    crunch_mode: bool,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let crunch_int = if crunch_mode { 1 } else { 0 };
    let course_id: String = conn
        .query_row(
            "SELECT COALESCE(course_id, '') FROM decks WHERE id = ?1",
            params![&deck_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    if !course_id.is_empty() {
        conn.execute(
            "UPDATE courses SET exam_date = ?1, crunch_mode = ?2 WHERE id = ?3",
            params![&exam_date, crunch_int, &course_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE decks SET exam_date = ?1, crunch_mode = ?2 WHERE course_id = ?3",
            params![&exam_date, crunch_int, &course_id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "UPDATE decks SET exam_date = ?1, crunch_mode = ?2 WHERE id = ?3",
            params![&exam_date, crunch_int, &deck_id],
        )
        .map_err(|e| e.to_string())?;
    }
    emit_data_changed(&app);
    Ok(())
}

pub fn delete_deck_inner(conn: &mut Connection, deck_id: &str) -> Result<Vec<String>, String> {
    let info: Option<(String, String)> = conn
        .query_row(
            "SELECT COALESCE(deck_kind, 'review'), COALESCE(course_id, '') FROM decks WHERE id = ?1",
            params![deck_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let Some((deck_kind, course_id)) = info else {
        return Ok(Vec::new());
    };

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let mut doc_ids_to_cleanup = Vec::new();

    if deck_kind == "learn" {
        // Never delete documents when deleting a 'learn' deck: if any document/KP points to it, move to sibling 'review' deck.
        if !course_id.is_empty() {
            if let Some(sibling_review_id) = tx
                .query_row(
                    "SELECT id FROM decks WHERE course_id = ?1 AND COALESCE(deck_kind, 'review') = 'review' AND id != ?2 LIMIT 1",
                    params![&course_id, deck_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
            {
                tx.execute(
                    "UPDATE documents SET deck_id = ?1 WHERE deck_id = ?2",
                    params![&sibling_review_id, deck_id],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "UPDATE knowledge_points SET deck_id = ?1 WHERE deck_id = ?2",
                    params![&sibling_review_id, deck_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        tx.execute("DELETE FROM decks WHERE id = ?1", params![deck_id])
            .map_err(|e| e.to_string())?;
    } else {
        let sibling_learn_id: Option<String> = if !course_id.is_empty() {
            tx.query_row(
                "SELECT id FROM decks WHERE course_id = ?1 AND deck_kind = 'learn' AND id != ?2 LIMIT 1",
                params![&course_id, deck_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
        } else {
            None
        };

        if let Some(learn_id) = sibling_learn_id {
            tx.execute(
                "UPDATE documents SET deck_id = ?1 WHERE deck_id = ?2",
                params![&learn_id, deck_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "UPDATE knowledge_points SET deck_id = ?1 WHERE deck_id = ?2",
                params![&learn_id, deck_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM decks WHERE id = ?1", params![deck_id])
                .map_err(|e| e.to_string())?;
        } else {
            if let Ok(mut stmt) = tx.prepare(
                "SELECT id FROM documents WHERE deck_id = ?1 OR (?2 != '' AND course_id = ?2)",
            ) {
                if let Ok(rows) =
                    stmt.query_map(params![deck_id, &course_id], |r| r.get::<_, String>(0))
                {
                    for id in rows.flatten() {
                        doc_ids_to_cleanup.push(id);
                    }
                }
            }
            if !course_id.is_empty() {
                tx.execute(
                    "DELETE FROM documents WHERE course_id = ?1 OR deck_id = ?2",
                    params![&course_id, deck_id],
                )
                .map_err(|e| e.to_string())?;
            }
            tx.execute("DELETE FROM decks WHERE id = ?1", params![deck_id])
                .map_err(|e| e.to_string())?;
            if !course_id.is_empty() {
                tx.execute("DELETE FROM courses WHERE id = ?1", params![&course_id])
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(doc_ids_to_cleanup)
}

#[tauri::command]
pub fn delete_deck(app: AppHandle, db: State<'_, DbState>, deck_id: String) -> Result<(), String> {
    let doc_ids = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        delete_deck_inner(&mut conn, &deck_id)?
    };

    if let Ok(app_dir) = app.path().app_data_dir() {
        for doc_id in doc_ids {
            let dir = app_dir.join("pages").join(&doc_id);
            if dir.exists() {
                let _ = fs::remove_dir_all(dir);
            }
        }
    }

    emit_data_changed(&app);
    Ok(())
}

pub fn list_cards_inner(
    conn: &Connection,
    deck_id: Option<&str>,
    only_due: bool,
    only_flagged: bool,
    card_filter: Option<&str>,
) -> Result<Vec<CardRecord>, String> {
    let now = Utc::now().to_rfc3339();
    let mut sql = format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE 1=1");
    let mut bind_values: Vec<String> = Vec::new();

    let scoped_deck = deck_id.map(str::trim).filter(|s| !s.is_empty() && *s != "all");
    if let Some(d_id) = scoped_deck {
        bind_values.push(d_id.to_string());
        sql.push_str(&format!(" AND deck_id = ?{}", bind_values.len()));
    } else {
        sql.push_str(
            " AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
        );
    }

    if only_flagged {
        sql.push_str(" AND flagged_for_review = 1");
    }

    if only_due {
        bind_values.push(now.clone());
        let p_now = bind_values.len();
        sql.push_str(&format!(
            " AND suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND due_at <= ?{p_now} AND (buried_until IS NULL OR buried_until <= ?{p_now})"
        ));
    }

    if let Some(filter) = card_filter {
        if filter == "mcq" || filter == "cloze" {
            bind_values.push(filter.to_string());
            sql.push_str(&format!(" AND card_type = ?{}", bind_values.len()));
        }
    }

    if only_due {
        // Prioritize lapses & higher difficulty first, then earliest due
        sql.push_str(" ORDER BY lapses DESC, difficulty DESC, due_at ASC");
    } else {
        sql.push_str(" ORDER BY created_at DESC");
    }

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let params_refs: Vec<&dyn rusqlite::ToSql> =
        bind_values.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(params_refs.as_slice(), row_to_card)
        .map_err(|e| e.to_string())?;

    let mut cards = Vec::new();
    for item in rows {
        cards.push(item.map_err(|e| e.to_string())?);
    }
    Ok(cards)
}

#[tauri::command]
pub fn list_cards(
    db: State<'_, DbState>,
    deck_id: Option<String>,
    only_due: Option<bool>,
    only_flagged: Option<bool>,
    card_filter: Option<String>,
) -> Result<Vec<CardRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    list_cards_inner(
        &conn,
        deck_id.as_deref(),
        only_due.unwrap_or(false),
        only_flagged.unwrap_or(false),
        card_filter.as_deref(),
    )
}

#[tauri::command]
pub fn upsert_card(
    app: AppHandle,
    db: State<'_, DbState>,
    input: UpsertCardInput,
) -> Result<CardRecord, String> {
    let guard = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let conn = guard.unchecked_transaction().map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let id = input.id.unwrap_or_else(|| generate_id("card"));
    let kp_id = input
        .knowledge_point_id
        .unwrap_or_else(|| generate_id("kp"));
    let options_json = input
        .options
        .as_ref()
        .map(|opts| serde_json::to_string(opts).unwrap_or_default());
    let explanation = input.explanation.unwrap_or_default();
    let page_num = input.page_number.unwrap_or(1);
    let source_title = input.source_title.unwrap_or_else(|| "Manual".to_string());
    let importance = input.importance.map(|v| v.clamp(1, 3));

    let exists: Option<(String, String)> = conn
        .query_row(
            "SELECT speech_question, speech_answer FROM cards WHERE id = ?1",
            params![&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some((prev_sq, prev_sa)) = exists {
        let speech_q = input
            .speech_question
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(prev_sq);
        let speech_a = input.speech_answer.unwrap_or(prev_sa);

        conn.execute(
            "UPDATE cards SET
                deck_id = ?1,
                document_id = COALESCE(?2, document_id),
                card_type = ?3,
                page_number = ?4,
                source_title = ?5,
                question = ?6,
                cloze_answer = ?7,
                options_json = ?8,
                correct_option_index = ?9,
                explanation = ?10,
                speech_question = ?11,
                speech_answer = ?12,
                importance = COALESCE(?13, importance),
                vocab_meta_json = COALESCE(?14, vocab_meta_json)
             WHERE id = ?15",
            params![
                &input.deck_id,
                &input.document_id,
                &input.card_type,
                page_num,
                &source_title,
                &input.question,
                &input.cloze_answer,
                &options_json,
                &input.correct_option_index,
                &explanation,
                &speech_q,
                &speech_a,
                importance,
                &input.vocab_meta_json,
                &id
            ],
        )
        .map_err(|e| e.to_string())?;
    } else {
        let speech_q = input
            .speech_question
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| input.question.clone());
        let speech_a = input.speech_answer.unwrap_or_default();
        let imp = importance.unwrap_or(1);
        let vocab_meta = input.vocab_meta_json.unwrap_or_default();

        conn.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, document_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at, importance, vocab_meta_json
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?15, ?16, ?17)",
            params![
                &id,
                &kp_id,
                &input.deck_id,
                &input.document_id,
                &input.card_type,
                page_num,
                &source_title,
                &input.question,
                &input.cloze_answer,
                &options_json,
                &input.correct_option_index,
                &explanation,
                &speech_q,
                &speech_a,
                &now,
                imp,
                &vocab_meta
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    let card = conn
        .query_row(
            &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = ?1"),
            params![&id],
            row_to_card,
        )
        .map_err(|e| e.to_string())?;

    goals::record_change(&conn, None)?;
    conn.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(card)
}

#[tauri::command]
pub fn import_cards_batch(
    app: AppHandle,
    db: State<'_, DbState>,
    cards: Vec<UpsertCardInput>,
) -> Result<usize, String> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let mut inserted = 0usize;

    for (idx, item) in cards.into_iter().enumerate() {
        let has_explicit_kp = item
            .knowledge_point_id
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let kp_id = item
            .knowledge_point_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{}_{idx}", generate_id("kp")));
        let options_json = item
            .options
            .as_ref()
            .map(|opts| serde_json::to_string(opts).unwrap_or_default());
        let explanation = item.explanation.unwrap_or_default();
        let speech_q = item
            .speech_question
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| item.question.clone());
        let speech_a = item.speech_answer.unwrap_or_default();
        let page_num = item.page_number.unwrap_or(1);
        let source_title = item.source_title.unwrap_or_else(|| "Imported".to_string());
        let importance = item.importance.unwrap_or(1).clamp(1, 3);
        let cognitive_tier = item
            .cognitive_tier
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "C3".to_string());
        let curriculum_locked = if item.curriculum_locked.unwrap_or(false) { 1 } else { 0 };
        let curriculum_retired = if item.curriculum_retired.unwrap_or(false) { 1 } else { 0 };
        let step_order = item.step_order.unwrap_or(0);
        let vocab_meta = item.vocab_meta_json.unwrap_or_default();

        // AnkiForge-style FSRS-preserving upsert: if a card already exists for the same
        // (deck_id, knowledge_point_id, card_type), update its content while keeping FSRS history!
        let existing_id: Option<String> = if has_explicit_kp {
            tx.query_row(
                "SELECT id FROM cards WHERE deck_id = ?1 AND knowledge_point_id = ?2 AND card_type = ?3 LIMIT 1",
                params![&item.deck_id, &kp_id, &item.card_type],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
        } else {
            None
        };

        if let Some(ex_id) = existing_id {
            tx.execute(
                "UPDATE cards SET
                    document_id = COALESCE(?1, document_id),
                    page_number = ?2,
                    source_title = ?3,
                    question = ?4,
                    cloze_answer = ?5,
                    options_json = ?6,
                    correct_option_index = ?7,
                    explanation = ?8,
                    speech_question = ?9,
                    speech_answer = ?10,
                    importance = ?11,
                    vocab_meta_json = CASE WHEN ?12 != '' THEN ?12 ELSE vocab_meta_json END
                 WHERE id = ?13",
                params![
                    &item.document_id,
                    page_num,
                    &source_title,
                    &item.question,
                    &item.cloze_answer,
                    &options_json,
                    &item.correct_option_index,
                    &explanation,
                    &speech_q,
                    &speech_a,
                    importance,
                    &vocab_meta,
                    &ex_id
                ],
            )
            .map_err(|e| e.to_string())?;
        } else {
            let id = item
                .id
                .unwrap_or_else(|| format!("{}_{idx}", generate_id("imp")));
            tx.execute(
                "INSERT INTO cards (
                    id, knowledge_point_id, deck_id, document_id, card_type, page_number, source_title,
                    question, cloze_answer, options_json, correct_option_index,
                    explanation, speech_question, speech_answer,
                    fsrs_state, due_at, created_at, importance,
                    lesson_id, cognitive_tier, curriculum_locked, curriculum_retired, step_order, vocab_meta_json
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
                params![
                    &id,
                    &kp_id,
                    &item.deck_id,
                    &item.document_id,
                    &item.card_type,
                    page_num,
                    &source_title,
                    &item.question,
                    &item.cloze_answer,
                    &options_json,
                    &item.correct_option_index,
                    &explanation,
                    &speech_q,
                    &speech_a,
                    &now,
                    importance,
                    &item.lesson_id,
                    &cognitive_tier,
                    curriculum_locked,
                    curriculum_retired,
                    step_order,
                    &vocab_meta
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        inserted += 1;
    }

    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(inserted)
}

#[tauri::command]
pub fn delete_card(app: AppHandle, db: State<'_, DbState>, card_id: String) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM cards WHERE id = ?1", params![&card_id])
        .map_err(|e| e.to_string())?;
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn toggle_card_flag(
    app: AppHandle,
    db: State<'_, DbState>,
    card_id: String,
    flagged: bool,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE cards SET flagged_for_review = ?1 WHERE id = ?2",
        params![if flagged { 1 } else { 0 }, &card_id],
    )
    .map_err(|e| e.to_string())?;
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn set_card_importance(
    app: AppHandle,
    db: State<'_, DbState>,
    card_id: String,
    importance: i64,
) -> Result<(), String> {
    let clamped = importance.clamp(1, 3);
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "UPDATE cards SET importance = ?1 WHERE id = ?2",
        params![clamped, &card_id],
    )
    .map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn toggle_card_suspended(
    app: AppHandle,
    db: State<'_, DbState>,
    card_id: String,
    suspended: bool,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE cards SET suspended = ?1 WHERE id = ?2",
        params![if suspended { 1 } else { 0 }, &card_id],
    )
    .map_err(|e| e.to_string())?;
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn batch_delete_cards(
    app: AppHandle,
    db: State<'_, DbState>,
    card_ids: Vec<String>,
) -> Result<usize, String> {
    if card_ids.is_empty() {
        return Ok(0);
    }
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let mut deleted = 0usize;
    for id in &card_ids {
        deleted += tx
            .execute("DELETE FROM cards WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
    }
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(deleted)
}

#[tauri::command]
pub fn batch_move_cards(
    app: AppHandle,
    db: State<'_, DbState>,
    card_ids: Vec<String>,
    target_deck_id: String,
) -> Result<usize, String> {
    if card_ids.is_empty() {
        return Ok(0);
    }
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let mut moved = 0usize;
    for id in &card_ids {
        moved += tx
            .execute(
                "UPDATE cards SET deck_id = ?1 WHERE id = ?2",
                params![&target_deck_id, id],
            )
            .map_err(|e| e.to_string())?;
    }
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(moved)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyAnalyticsPayload {
    pub heatmap: Vec<DailyReviewPoint>,
    pub due_forecast: Vec<DailyReviewPoint>,
}

/// Returns a 180-day daily review activity heatmap and a 14-day upcoming due-load forecast.
#[tauri::command]
pub fn get_study_analytics(
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<StudyAnalyticsPayload, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let today_local = Local::now().date_naive();
    let scoped = deck_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");

    let mut counts_by_day: std::collections::HashMap<NaiveDate, i64> =
        std::collections::HashMap::new();
    {
        let sql = if scoped.is_some() {
            "SELECT date(r.reviewed_at, 'localtime') AS d, COUNT(*)
             FROM actual_reviews r JOIN cards c ON c.id = r.card_id
             WHERE c.deck_id = ?1 GROUP BY d"
        } else {
            "SELECT date(r.reviewed_at, 'localtime') AS d, COUNT(*)
             FROM actual_reviews r
             JOIN cards c ON c.id = r.card_id
             JOIN decks d ON d.id = c.deck_id
             WHERE COALESCE(d.deck_kind, 'review') = 'review'
             GROUP BY d"
        };
        if let Ok(mut stmt) = conn.prepare(sql) {
            let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, i64)> {
                Ok((r.get(0)?, r.get(1)?))
            };
            let rows = if let Some(d_id) = scoped {
                stmt.query_map(params![d_id], mapper)
            } else {
                stmt.query_map([], mapper)
            };
            if let Ok(iter) = rows {
                for (d_str, cnt) in iter.flatten() {
                    if let Ok(day) = NaiveDate::parse_from_str(&d_str, "%Y-%m-%d") {
                        counts_by_day.insert(day, cnt);
                    }
                }
            }
        }
    }

    let mut heatmap = Vec::with_capacity(180);
    for days_ago in (0..180).rev() {
        let day = today_local - Duration::days(days_ago);
        heatmap.push(DailyReviewPoint {
            date: day.format("%Y-%m-%d").to_string(),
            count: counts_by_day.get(&day).copied().unwrap_or(0),
        });
    }

    // 14-day upcoming due forecast
    let mut due_by_day: std::collections::HashMap<NaiveDate, i64> =
        std::collections::HashMap::new();
    {
        let sql = if scoped.is_some() {
            "SELECT date(due_at, 'localtime') AS d, COUNT(*)
             FROM cards WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND deck_id = ?1 GROUP BY d"
        } else {
            "SELECT date(due_at, 'localtime') AS d, COUNT(*)
             FROM cards
             WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')
             GROUP BY d"
        };
        if let Ok(mut stmt) = conn.prepare(sql) {
            let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, i64)> {
                Ok((r.get(0)?, r.get(1)?))
            };
            let rows = if let Some(d_id) = scoped {
                stmt.query_map(params![d_id], mapper)
            } else {
                stmt.query_map([], mapper)
            };
            if let Ok(iter) = rows {
                for (d_str, cnt) in iter.flatten() {
                    if let Ok(day) = NaiveDate::parse_from_str(&d_str, "%Y-%m-%d") {
                        let bucket = if day < today_local { today_local } else { day };
                        *due_by_day.entry(bucket).or_insert(0) += cnt;
                    }
                }
            }
        }
    }

    let mut due_forecast = Vec::with_capacity(14);
    for offset in 0..14 {
        let day = today_local + Duration::days(offset);
        due_forecast.push(DailyReviewPoint {
            date: day.format("%m-%d").to_string(),
            count: due_by_day.get(&day).copied().unwrap_or(0),
        });
    }

    Ok(StudyAnalyticsPayload {
        heatmap,
        due_forecast,
    })
}

fn submit_card_review_inner(
    conn: &mut Connection,
    undo_slot: &Mutex<Option<ReviewUndoSnapshot>>,
    input: &SubmitReviewInput,
    now: Instant,
) -> Result<CardRecord, String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let adjust=input.trace.kind=="adjust";
    if input.trace.repeated(&tx).map_err(|e|e.to_string())? || (adjust && tx.query_row("SELECT EXISTS(SELECT 1 FROM study_adjustments WHERE exam=?1 AND card=?2)",params![input.trace.exam,input.card_id],|r|r.get::<_,bool>(0)).map_err(|e|e.to_string())?) {
        return tx.query_row(&format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id=?1"),[&input.card_id],row_to_card).map_err(|e|e.to_string());
    }
    goals::begin_day(&tx).map_err(|e|e.to_string())?;
    let (kp_id, prev_state): (String, PreviousCardFsrsState) = tx
        .query_row(
            "SELECT knowledge_point_id,
                    fsrs_state, due_at, stability, difficulty, elapsed_days, scheduled_days,
                    reps, lapses, last_review, learning_steps, flagged_for_review, buried_until
             FROM cards WHERE id = ?1",
            params![&input.card_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    PreviousCardFsrsState {
                        fsrs_state: r.get(1)?,
                        due_at: r.get(2)?,
                        stability: r.get(3)?,
                        difficulty: r.get(4)?,
                        elapsed_days: r.get(5)?,
                        scheduled_days: r.get(6)?,
                        reps: r.get(7)?,
                        lapses: r.get(8)?,
                        last_review: r.get(9)?,
                        learning_steps: r.get::<_, Option<i64>>(10)?.unwrap_or(0),
                        flagged_for_review: r.get::<_, i64>(11)? != 0,
                        buried_until: r.get(12)?,
                    },
                ))
            },
        )
        .map_err(|e| e.to_string())?;

    let previous_siblings: Vec<(String, Option<String>)> = if input.bury_siblings {
        let mut stmt = tx
            .prepare(
                "SELECT id, buried_until FROM cards
                 WHERE knowledge_point_id = ?1 AND id != ?2",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![&kp_id, &input.card_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| e.to_string())?;
        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| e.to_string())?);
        }
        list
    } else {
        Vec::new()
    };

    tx.execute(
        "UPDATE cards SET
            fsrs_state = ?1,
            due_at = ?2,
            stability = ?3,
            difficulty = ?4,
            elapsed_days = ?5,
            scheduled_days = ?6,
            reps = ?7,
            lapses = ?8,
            last_review = ?9,
            learning_steps = ?10,
            flagged_for_review = CASE WHEN ?11 = 1 THEN 1 ELSE flagged_for_review END,
            blitz_half_cleared = COALESCE(?12, blitz_half_cleared)
         WHERE id = ?13",
        params![
            input.fsrs_state,
            &input.due_at,
            input.stability,
            input.difficulty,
            input.elapsed_days,
            input.scheduled_days,
            input.reps,
            input.lapses,
            &input.last_review,
            input.learning_steps,
            if input.flag_for_review { 1 } else { 0 },
            input.blitz_half_cleared.map(|b| if b { 1i64 } else { 0i64 }),
            &input.card_id
        ],
    )
    .map_err(|e| e.to_string())?;

    // Sibling Burying: postpone sibling cards sharing the same knowledge_point_id until tomorrow
    if input.bury_siblings {
        let tomorrow = (Utc::now() + Duration::hours(18)).to_rfc3339();
        tx.execute(
            "UPDATE cards SET buried_until = ?1
             WHERE knowledge_point_id = ?2 AND id != ?3",
            params![&tomorrow, &kp_id, &input.card_id],
        )
        .map_err(|e| e.to_string())?;
    }

    let log_id = generate_id("rev");
    if adjust{
        tx.execute("INSERT INTO study_adjustments VALUES(?1,?2,?3)",params![log_id,input.trace.exam,input.card_id]).map_err(|e|e.to_string())?;
    }
    let elapsed=input.trace.elapsed(input.elapsed_ms);
    let was_new = if prev_state.reps == 0 { 1 } else { 0 };
    tx.execute(
        "INSERT INTO review_logs (id, card_id, rating, state, elapsed_ms, mode, profile_id, reviewed_at, was_new)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            &log_id,
            &input.card_id,
            input.rating,
            input.fsrs_state,
            elapsed,
            &input.mode,
            &input.profile_id,
            &input.last_review,
            was_new
        ],
    )
    .map_err(|e| e.to_string())?;

    if !adjust && elapsed>=400 && input.fsrs_state==2 && input.stability>=7.0 && !(prev_state.fsrs_state==2 && prev_state.stability>=7.0){
      for (kind,xp) in [("mastered",10),("weak",15)]{
       if kind=="weak" && !prev_state.flagged_for_review && prev_state.fsrs_state!=3{continue}
       tx.execute("INSERT INTO reward_ledger(kind,source,reason,xp,dust) SELECT ?1,?2,?3,?4,?4 WHERE NOT EXISTS(SELECT 1 FROM reward_ledger WHERE kind=?1 AND reason=?3)",params![kind,log_id,input.card_id,xp]).map_err(|e|e.to_string())?;
      }
    }
    let updated = tx
        .query_row(
            &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = ?1"),
            params![&input.card_id],
            row_to_card,
        )
        .map_err(|e| e.to_string())?;

    if !adjust {
        let mut event=input.trace.clone();
        event.card=Some(input.card_id.clone());
        event.deck=Some(updated.deck_id.clone());
        event.question=input.card_id.clone();
        event.rating=Some(input.rating);
        if event.kind.is_empty(){event.kind="review".into()}
        if event.surface.is_empty(){event.surface="main".into()}
        let mastered=input.fsrs_state==2 && input.stability>=7.0 && !(prev_state.fsrs_state==2 && prev_state.stability>=7.0);
        let improved=(prev_state.flagged_for_review || prev_state.fsrs_state==3)&&!updated.flagged_for_review&&input.fsrs_state!=3;
        event.insert(&tx,Some(&log_id),Some(&kp_id),(mastered,improved,was_new==1)).map_err(|e|e.to_string())?;
    }
    goals::record_change(&tx, None)?;
    tx.commit().map_err(|e| e.to_string())?;
    if adjust{return Ok(updated)}

    let mut guard = undo_slot.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(ReviewUndoSnapshot {
        card_id: input.card_id.clone(),
        previous_card_state: prev_state,
        previous_siblings,
        log_id,
        created_at: now,
    });

    Ok(updated)
}

fn undo_last_review_inner(
    conn: &mut Connection,
    undo_slot: &Mutex<Option<ReviewUndoSnapshot>>,
    card_id: &str,
    now: Instant,
    max_age: StdDuration,
) -> Result<CardRecord, String> {
    let snapshot = {
        let mut guard = undo_slot.lock().unwrap_or_else(|e| e.into_inner());
        let Some(existing) = guard.as_ref() else {
            return Err("No recent review available to undo".to_string());
        };
        if existing.card_id != card_id {
            return Err(format!(
                "Undo snapshot mismatch: expected card '{}', latest reviewed was '{}'",
                card_id, existing.card_id
            ));
        }
        if now.saturating_duration_since(existing.created_at) > max_age {
            *guard = None;
            return Err("Undo window has expired".to_string());
        }
        existing.clone()
    };

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let prev = &snapshot.previous_card_state;
    tx.execute(
        "UPDATE cards SET
            fsrs_state = ?1,
            due_at = ?2,
            stability = ?3,
            difficulty = ?4,
            elapsed_days = ?5,
            scheduled_days = ?6,
            reps = ?7,
            lapses = ?8,
            last_review = ?9,
            learning_steps = ?10,
            flagged_for_review = ?11,
            buried_until = ?12
         WHERE id = ?13",
        params![
            prev.fsrs_state,
            &prev.due_at,
            prev.stability,
            prev.difficulty,
            prev.elapsed_days,
            prev.scheduled_days,
            prev.reps,
            prev.lapses,
            &prev.last_review,
            prev.learning_steps,
            if prev.flagged_for_review { 1 } else { 0 },
            &prev.buried_until,
            &snapshot.card_id,
        ],
    )
    .map_err(|e| e.to_string())?;

    for (sib_id, sib_buried_until) in &snapshot.previous_siblings {
        tx.execute(
            "UPDATE cards SET buried_until = ?1 WHERE id = ?2",
            params![sib_buried_until, sib_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "DELETE FROM review_logs WHERE id = ?1",
        params![&snapshot.log_id],
    )
    .map_err(|e| e.to_string())?;

    let restored = tx
        .query_row(
            &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = ?1"),
            params![&snapshot.card_id],
            row_to_card,
        )
        .map_err(|e| e.to_string())?;

    goals::reconcile_previous(&tx,0).map_err(|e|e.to_string())?;
    goals::record_change(&tx, Some(&snapshot.log_id))?;
    tx.commit().map_err(|e| e.to_string())?;

    let mut guard = undo_slot.lock().unwrap_or_else(|e| e.into_inner());
    if guard.as_ref().is_some_and(|s| s.log_id == snapshot.log_id) {
        *guard = None;
    }

    Ok(restored)
}

#[tauri::command]
pub fn submit_card_review(
    app: AppHandle,
    db: State<'_, DbState>,
    undo_store: State<'_, UndoStore>,
    input: SubmitReviewInput,
) -> Result<CardRecord, String> {
    let updated = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        submit_card_review_inner(&mut conn, &undo_store.0, &input, Instant::now())?
    };
    emit_data_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub fn undo_last_review(
    app: AppHandle,
    db: State<'_, DbState>,
    undo_store: State<'_, UndoStore>,
    card_id: String,
) -> Result<CardRecord, String> {
    let restored = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        undo_last_review_inner(
            &mut conn,
            &undo_store.0,
            &card_id,
            Instant::now(),
            StdDuration::from_secs(UNDO_MAX_AGE_SECS),
        )?
    };
    emit_data_changed(&app);
    Ok(restored)
}

pub fn get_today_stats_inner(conn: &Connection) -> Result<TodayStats, String> {
    let now_iso = Utc::now().to_rfc3339();
    let today_local = Local::now().date_naive();
    let (today_start, _) = local_day_bounds_utc(today_local);

    let reviewed_today: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM actual_reviews r
             JOIN cards c ON c.id = r.card_id
             JOIN decks d ON d.id = c.deck_id
             WHERE COALESCE(d.deck_kind, 'review') = 'review' AND r.reviewed_at >= ?1",
            params![&today_start],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let due_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cards
             WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')
               AND due_at <= ?1 AND (buried_until IS NULL OR buried_until <= ?1)",
            params![&now_iso],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let flagged_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cards
             WHERE flagged_for_review = 1
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let total_cards: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cards
             WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let new_cards: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cards
             WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 0
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let mastered_cards: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM cards
             WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 2 AND stability >= 7.0
               AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    let learning_cards = (total_cards - new_cards - mastered_cards).max(0);

    Ok(TodayStats {
        reviewed_today,
        due_count,
        flagged_count,
        total_cards,
        new_cards,
        learning_cards,
        mastered_cards,
    })
}

#[tauri::command]
pub fn get_today_stats(db: State<'_, DbState>) -> Result<TodayStats, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_today_stats_inner(&conn)
}

pub fn get_study_progress_inner(
    conn: &Connection,
    deck_id: Option<&str>,
) -> Result<StudyProgressSummary, String> {
    let now_iso = Utc::now().to_rfc3339();
    let today_local = Local::now().date_naive();
    let (today_start, _) = local_day_bounds_utc(today_local);

    let scoped_deck = deck_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "all");

    let (total_cards, new_cards, mastered_cards, due_count, flagged_count) =
        if let Some(d_id) = scoped_deck {
            let total: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND deck_id = ?1",
                    params![d_id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let new_c: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 0 AND deck_id = ?1",
                    params![d_id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let mastered: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 2 AND stability >= 7.0 AND deck_id = ?1",
                    params![d_id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let due: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
                       AND deck_id = ?1 AND due_at <= ?2
                       AND (buried_until IS NULL OR buried_until <= ?2)",
                    params![d_id, &now_iso],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let flagged: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards WHERE flagged_for_review = 1 AND deck_id = ?1",
                    params![d_id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            (total, new_c, mastered, due, flagged)
        } else {
            let total: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
                       AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let new_c: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 0
                       AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let mastered: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 AND fsrs_state = 2 AND stability >= 7.0
                       AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let due: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
                       AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')
                       AND due_at <= ?1
                       AND (buried_until IS NULL OR buried_until <= ?1)",
                    params![&now_iso],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let flagged: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM cards
                     WHERE flagged_for_review = 1
                       AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                    [],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            (total, new_c, mastered, due, flagged)
        };

    let learning_cards = (total_cards - new_cards - mastered_cards).max(0);

    let (reviewed_today, total_reviews, passed_reviews): (i64, i64, i64) =
        if let Some(d_id) = scoped_deck {
            let today: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     WHERE c.deck_id = ?1 AND r.reviewed_at >= ?2",
                    params![d_id, &today_start],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let total_r: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     WHERE c.deck_id = ?1",
                    params![d_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let passed: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     WHERE c.deck_id = ?1 AND r.rating >= 3",
                    params![d_id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            (today, total_r, passed)
        } else {
            let today: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     JOIN decks d ON d.id = c.deck_id
                     WHERE COALESCE(d.deck_kind, 'review') = 'review' AND r.reviewed_at >= ?1",
                    params![&today_start],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let total_r: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     JOIN decks d ON d.id = c.deck_id
                     WHERE COALESCE(d.deck_kind, 'review') = 'review'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let passed: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM actual_reviews r
                     JOIN cards c ON c.id = r.card_id
                     JOIN decks d ON d.id = c.deck_id
                     WHERE COALESCE(d.deck_kind, 'review') = 'review' AND r.rating >= 3",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            (today, total_r, passed)
        };

    let accuracy_pct = if total_reviews > 0 {
        ((passed_reviews as f64 / total_reviews as f64) * 100.0).round() as i64
    } else {
        0
    };

    // Single grouped query for all historical local review dates (fixes N+1 & 14-day streak cap)
    let mut counts_by_day: std::collections::HashMap<chrono::NaiveDate, i64> =
        std::collections::HashMap::new();
    {
        let mut collect_rows = |sql: &str, deck_param: Option<&str>| {
            if let Ok(mut stmt) = conn.prepare(sql) {
                let mapper = |r: &rusqlite::Row<'_>| -> rusqlite::Result<(String, i64)> {
                    Ok((r.get(0)?, r.get(1)?))
                };
                let rows = if let Some(d_id) = deck_param {
                    stmt.query_map(params![d_id], mapper)
                } else {
                    stmt.query_map([], mapper)
                };
                if let Ok(iter) = rows {
                    for item in iter.flatten() {
                        if let Ok(day) = chrono::NaiveDate::parse_from_str(&item.0, "%Y-%m-%d") {
                            counts_by_day.insert(day, item.1);
                        }
                    }
                }
            }
        };

        if let Some(d_id) = scoped_deck {
            collect_rows(
                "SELECT date(r.reviewed_at, 'localtime') AS d, COUNT(*)
                 FROM actual_reviews r
                 JOIN cards c ON c.id = r.card_id
                 WHERE c.deck_id = ?1
                 GROUP BY d",
                Some(d_id),
            );
        } else {
            collect_rows(
                "SELECT date(r.reviewed_at, 'localtime') AS d, COUNT(*)
                 FROM actual_reviews r
                 JOIN cards c ON c.id = r.card_id
                 JOIN decks d ON d.id = c.deck_id
                 WHERE COALESCE(d.deck_kind, 'review') = 'review'
                 GROUP BY d",
                None,
            );
        }
    }

    let mut daily_history = Vec::with_capacity(14);
    for days_ago in (0..14).rev() {
        let day = today_local - Duration::days(days_ago);
        let count = counts_by_day.get(&day).copied().unwrap_or(0);
        daily_history.push(DailyReviewPoint {
            date: day.format("%m-%d").to_string(),
            count,
        });
    }

    // Compute streak and reconcile automatic streak freezes (global only; deck-scoped is read-only)
    let (streak_days, streak_freezes) = if scoped_deck.is_some() {
        let (freezes, _, _, frozen_days) = load_streak_state(conn)?;
        (compute_streak_days(&counts_by_day, &frozen_days, today_local), freezes)
    } else {
        reconcile_streak_and_freezes(conn, &counts_by_day, today_local)?
    };

    Ok(StudyProgressSummary {
        total_cards,
        new_cards,
        learning_cards,
        mastered_cards,
        due_count,
        flagged_count,
        reviewed_today,
        total_reviews,
        accuracy_pct,
        streak_days,
        streak_freezes,
        daily_history,
    })
}

#[tauri::command]
pub fn get_study_progress(
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<StudyProgressSummary, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_study_progress_inner(&conn, deck_id.as_deref())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayScopeProgress {
    pub total_cards: i64,
    pub due_cards: i64,
    pub completed_cards: i64,
    pub half_cleared_cards: i64,
    pub mastered_cards: i64,
    pub reviewed_distinct_today: i64,
    pub review_attempts_today: i64,
}

pub fn get_overlay_scope_progress_inner(
    conn: &Connection,
    deck_ids: &[String],
    card_filter: Option<&str>,
) -> Result<OverlayScopeProgress, String> {
    let now_iso = Utc::now().to_rfc3339();
    let today_local = Local::now().date_naive();
    let (today_start, _) = local_day_bounds_utc(today_local);

    let normalized_decks: Vec<String> = deck_ids
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "all")
        .collect();

    let card_type_filter = match card_filter.map(|s| s.trim()) {
        Some("mcq") => Some("mcq"),
        Some("cloze") => Some("cloze"),
        _ => None,
    };

    let mut base_clauses = vec![
        "c.suspended = 0".to_string(),
        "c.curriculum_locked = 0".to_string(),
        "c.curriculum_retired = 0".to_string(),
    ];
    let mut filter_params: Vec<String> = Vec::new();

    if !normalized_decks.is_empty() {
        let placeholders: Vec<String> = normalized_decks
            .iter()
            .enumerate()
            .map(|(i, _)| format!("?{}", i + 1))
            .collect();
        base_clauses.push(format!("c.deck_id IN ({})", placeholders.join(", ")));
        filter_params.extend(normalized_decks);
    } else {
        base_clauses.push(
            "c.deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')"
                .to_string(),
        );
    }

    if let Some(ct) = card_type_filter {
        let idx = filter_params.len() + 1;
        base_clauses.push(format!("c.card_type = ?{idx}"));
        filter_params.push(ct.to_string());
    }

    let where_sql = base_clauses.join(" AND ");
    let now_idx = filter_params.len() + 1;
    let card_sql = format!(
        "SELECT
            COUNT(*) AS total_cards,
            COALESCE(SUM(CASE WHEN c.due_at <= ?{now_idx} AND (c.buried_until IS NULL OR c.buried_until <= ?{now_idx}) THEN 1 ELSE 0 END), 0) AS due_cards,
            COALESCE(SUM(CASE WHEN c.fsrs_state = 2 AND c.stability >= 7.0 THEN 1 ELSE 0 END), 0) AS mastered_cards,
            COALESCE(SUM(CASE WHEN COALESCE(c.blitz_half_cleared, 0) = 1 THEN 1 ELSE 0 END), 0) AS half_cleared_cards
         FROM cards c
         WHERE {where_sql}"
    );
    let mut card_params = filter_params.clone();
    card_params.push(now_iso);
    let (total_cards, due_cards, mastered_cards, half_cleared_cards): (i64, i64, i64, i64) = conn
        .query_row(
            &card_sql,
            rusqlite::params_from_iter(card_params.iter()),
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| format!("Failed querying overlay scope card progress: {e}"))?;

    let today_idx = filter_params.len() + 1;
    let log_sql = format!(
        "SELECT
            COUNT(DISTINCT r.card_id) AS reviewed_distinct_today,
            COUNT(*) AS review_attempts_today
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         WHERE {where_sql} AND r.reviewed_at >= ?{today_idx}"
    );
    let mut log_params = filter_params;
    log_params.push(today_start);
    let (reviewed_distinct_today, review_attempts_today): (i64, i64) = conn
        .query_row(
            &log_sql,
            rusqlite::params_from_iter(log_params.iter()),
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));

    let completed_cards = (total_cards - due_cards).max(0);
    Ok(OverlayScopeProgress {
        total_cards,
        due_cards,
        completed_cards,
        half_cleared_cards,
        mastered_cards,
        reviewed_distinct_today,
        review_attempts_today,
    })
}

pub fn save_card_blitz_batch_inner(
    conn: &mut Connection,
    items: &[CardBlitzPatch],
) -> Result<usize, String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let mut updated = 0usize;
    {
        let mut stmt = tx
            .prepare("UPDATE cards SET blitz_json = ?1 WHERE id = ?2")
            .map_err(|e| e.to_string())?;
        for item in items {
            let changed = stmt
                .execute(params![&item.blitz_json, &item.card_id])
                .map_err(|e| e.to_string())?;
            updated += changed;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

#[tauri::command]
pub fn save_card_blitz_batch(
    app: AppHandle,
    db: State<'_, DbState>,
    items: Vec<CardBlitzPatch>,
) -> Result<usize, String> {
    let count = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        save_card_blitz_batch_inner(&mut conn, &items)?
    };
    emit_data_changed(&app);
    Ok(count)
}

#[tauri::command]
pub fn get_overlay_scope_progress(
    db: State<'_, DbState>,
    deck_ids: Vec<String>,
    card_filter: Option<String>,
) -> Result<OverlayScopeProgress, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_overlay_scope_progress_inner(&conn, &deck_ids, card_filter.as_deref())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HourlyReviewPoint {
    pub hour: i64,
    pub attempts: i64,
    pub passed: i64,
    pub accuracy_pct: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyTrendPoint {
    pub date: String,
    pub distinct_cards: i64,
    pub attempts: i64,
    pub accuracy_pct: i64,
    pub study_minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckTodayBreakdown {
    pub deck_id: String,
    pub deck_name: String,
    pub distinct_cards: i64,
    pub attempts: i64,
    pub accuracy_pct: i64,
    pub due_remaining: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToughestCardItem {
    pub card_id: String,
    pub deck_id: String,
    pub deck_name: String,
    pub card_type: String,
    pub question_preview: String,
    pub again_count_today: i64,
    pub total_attempts_today: i64,
    pub flagged_for_review: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyStudySummary {
    pub today_distinct_cards: i64,
    pub today_attempts: i64,
    pub today_new_cards: i64,
    pub today_lessons_completed: i64,
    pub today_study_seconds: i64,
    pub avg_response_ms: i64,
    pub today_accuracy_pct: i64,
    pub yesterday_attempts: i64,
    pub yesterday_accuracy_pct: i64,
    pub yesterday_study_seconds: i64,
    pub rating_again: i64,
    pub rating_hard: i64,
    pub rating_good: i64,
    pub rating_easy: i64,
    pub mcq_attempts_today: i64,
    pub mcq_accuracy_pct: i64,
    pub mcq_avg_ms: i64,
    pub cloze_attempts_today: i64,
    pub cloze_accuracy_pct: i64,
    pub cloze_avg_ms: i64,
    pub hourly_counts: Vec<HourlyReviewPoint>,
    pub daily_trend: Vec<DailyTrendPoint>,
    pub upcoming_due: Vec<DailyReviewPoint>,
    pub today_by_deck: Vec<DeckTodayBreakdown>,
    pub toughest_cards_today: Vec<ToughestCardItem>,
}

pub fn get_daily_study_summary_inner(
    conn: &Connection,
    deck_id: Option<&str>,
) -> Result<DailyStudySummary, String> {
    let now_utc = Utc::now();
    let now_iso = now_utc.to_rfc3339();
    let today_local = Local::now().date_naive();
    let (today_start, today_end) = local_day_bounds_utc(today_local);
    let yesterday_local = today_local - chrono::Duration::days(1);
    let (yest_start, yest_end) = local_day_bounds_utc(yesterday_local);
    let trend_start_day = today_local - chrono::Duration::days(13);
    let (trend_start, _) = local_day_bounds_utc(trend_start_day);

    let scoped_deck = deck_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "all");

    let deck_clause = if scoped_deck.is_some() {
        "c.deck_id = ?1"
    } else {
        "1 = 1"
    };

    // 1. Today's core summary + rating breakdown + card-type split
    let today_sql = format!(
        "SELECT
            COUNT(DISTINCT r.card_id),
            COUNT(*),
            COALESCE(SUM(CASE WHEN COALESCE(r.was_new, 0) = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(MIN(MAX(r.elapsed_ms, 0), 120000)), 0),
            COALESCE(SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN r.rating = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN r.rating = 2 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN r.rating = 3 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN r.rating = 4 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'mcq' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'mcq' AND r.rating >= 3 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'mcq' THEN MIN(MAX(r.elapsed_ms, 0), 120000) ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'cloze' THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'cloze' AND r.rating >= 3 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN c.card_type = 'cloze' THEN MIN(MAX(r.elapsed_ms, 0), 120000) ELSE 0 END), 0)
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3"
    );
    let deck_param = scoped_deck.unwrap_or("").to_string();
    let (
        today_distinct_cards,
        today_attempts,
        today_new_cards,
        today_elapsed_ms_sum,
        today_passed,
        rating_again,
        rating_hard,
        rating_good,
        rating_easy,
        mcq_attempts_today,
        mcq_passed,
        mcq_ms_sum,
        cloze_attempts_today,
        cloze_passed,
        cloze_ms_sum,
    ): (i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64) = conn
        .query_row(
            &today_sql,
            params![&deck_param, &today_start, &today_end],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                    r.get(14)?,
                ))
            },
        )
        .unwrap_or((0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));

    let today_study_seconds = (today_elapsed_ms_sum + 500) / 1000;
    let avg_response_ms = if today_attempts > 0 {
        today_elapsed_ms_sum / today_attempts
    } else {
        0
    };
    let today_accuracy_pct = if today_attempts > 0 {
        ((today_passed as f64 / today_attempts as f64) * 100.0).round() as i64
    } else {
        0
    };
    let mcq_accuracy_pct = if mcq_attempts_today > 0 {
        ((mcq_passed as f64 / mcq_attempts_today as f64) * 100.0).round() as i64
    } else {
        0
    };
    let mcq_avg_ms = if mcq_attempts_today > 0 {
        mcq_ms_sum / mcq_attempts_today
    } else {
        0
    };
    let cloze_accuracy_pct = if cloze_attempts_today > 0 {
        ((cloze_passed as f64 / cloze_attempts_today as f64) * 100.0).round() as i64
    } else {
        0
    };
    let cloze_avg_ms = if cloze_attempts_today > 0 {
        cloze_ms_sum / cloze_attempts_today
    } else {
        0
    };

    // 2. Today completed micro-lessons
    let today_lessons_completed: i64 = if let Some(d_id) = scoped_deck {
        conn.query_row(
            "SELECT COUNT(*) FROM curriculum_lessons
             WHERE deck_id = ?1 AND status = 'completed' AND completed_at >= ?2 AND completed_at < ?3",
            params![d_id, &today_start, &today_end],
            |r| r.get(0),
        )
        .unwrap_or(0)
    } else {
        conn.query_row(
            "SELECT COUNT(*) FROM curriculum_lessons
             WHERE status = 'completed' AND completed_at >= ?1 AND completed_at < ?2",
            params![&today_start, &today_end],
            |r| r.get(0),
        )
        .unwrap_or(0)
    };

    // 3. Yesterday comparison
    let yest_sql = format!(
        "SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(MIN(MAX(r.elapsed_ms, 0), 120000)), 0)
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3"
    );
    let (yesterday_attempts, yest_passed, yest_ms): (i64, i64, i64) = conn
        .query_row(
            &yest_sql,
            params![&deck_param, &yest_start, &yest_end],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap_or((0, 0, 0));
    let yesterday_accuracy_pct = if yesterday_attempts > 0 {
        ((yest_passed as f64 / yesterday_attempts as f64) * 100.0).round() as i64
    } else {
        0
    };
    let yesterday_study_seconds = (yest_ms + 500) / 1000;

    // 4. Hourly distribution for today (local hours 0..23)
    let mut hourly_attempts = [0i64; 24];
    let mut hourly_passed = [0i64; 24];
    let hourly_sql = format!(
        "SELECT r.reviewed_at, r.rating
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3"
    );
    if let Ok(mut stmt) = conn.prepare(&hourly_sql) {
        if let Ok(rows) = stmt.query_map(params![&deck_param, &today_start, &today_end], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        }) {
            for row in rows.flatten() {
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&row.0) {
                    let h = dt.with_timezone(&Local).format("%H").to_string().parse::<usize>().unwrap_or(0);
                    if h < 24 {
                        hourly_attempts[h] += 1;
                        if row.1 >= 3 {
                            hourly_passed[h] += 1;
                        }
                    }
                }
            }
        }
    }
    let hourly_counts: Vec<HourlyReviewPoint> = (0..24)
        .map(|h| {
            let att = hourly_attempts[h];
            let pas = hourly_passed[h];
            let acc = if att > 0 {
                ((pas as f64 / att as f64) * 100.0).round() as i64
            } else {
                0
            };
            HourlyReviewPoint {
                hour: h as i64,
                attempts: att,
                passed: pas,
                accuracy_pct: acc,
            }
        })
        .collect();

    // 5. 14-day trend (distinct cards, attempts, accuracy, study minutes)
    let mut day_buckets: std::collections::HashMap<
        NaiveDate,
        (std::collections::HashSet<String>, i64, i64, i64),
    > = std::collections::HashMap::new();
    let trend_sql = format!(
        "SELECT r.card_id, r.reviewed_at, r.rating, r.elapsed_ms
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3"
    );
    if let Ok(mut stmt) = conn.prepare(&trend_sql) {
        if let Ok(rows) = stmt.query_map(params![&deck_param, &trend_start, &today_end], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
            ))
        }) {
            for (cid, ts, rating, ms) in rows.flatten() {
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&ts) {
                    let d = dt.with_timezone(&Local).date_naive();
                    let entry = day_buckets.entry(d).or_insert_with(|| {
                        (std::collections::HashSet::new(), 0, 0, 0)
                    });
                    entry.0.insert(cid);
                    entry.1 += 1;
                    if rating >= 3 {
                        entry.2 += 1;
                    }
                    entry.3 += ms.clamp(0, 120_000);
                }
            }
        }
    }
    let daily_trend: Vec<DailyTrendPoint> = (0..14)
        .map(|offset| {
            let d = trend_start_day + chrono::Duration::days(offset);
            if let Some((set, att, pas, ms)) = day_buckets.get(&d) {
                let acc = if *att > 0 {
                    ((*pas as f64 / *att as f64) * 100.0).round() as i64
                } else {
                    0
                };
                DailyTrendPoint {
                    date: d.format("%m-%d").to_string(),
                    distinct_cards: set.len() as i64,
                    attempts: *att,
                    accuracy_pct: acc,
                    study_minutes: (*ms + 30_000) / 60_000,
                }
            } else {
                DailyTrendPoint {
                    date: d.format("%m-%d").to_string(),
                    distinct_cards: 0,
                    attempts: 0,
                    accuracy_pct: 0,
                    study_minutes: 0,
                }
            }
        })
        .collect();

    // 6. Upcoming 7-day due forecast (Day 0 = overdue + due today, Day 1..6 = future days)
    let mut upcoming_due = Vec::with_capacity(7);
    for offset in 0..7i64 {
        let target_day = today_local + chrono::Duration::days(offset);
        let (day_start, day_end) = local_day_bounds_utc(target_day);
        let cnt: i64 = if offset == 0 {
            let sql = format!(
                "SELECT COUNT(*) FROM cards c
                 WHERE {deck_clause} AND c.suspended = 0 AND c.curriculum_locked = 0 AND c.curriculum_retired = 0
                   AND c.due_at < ?2"
            );
            conn.query_row(&sql, params![&deck_param, &day_end], |r| r.get(0))
                .unwrap_or(0)
        } else {
            let sql = format!(
                "SELECT COUNT(*) FROM cards c
                 WHERE {deck_clause} AND c.suspended = 0 AND c.curriculum_locked = 0 AND c.curriculum_retired = 0
                   AND c.due_at >= ?2 AND c.due_at < ?3"
            );
            conn.query_row(&sql, params![&deck_param, &day_start, &day_end], |r| r.get(0))
                .unwrap_or(0)
        };
        upcoming_due.push(DailyReviewPoint {
            date: target_day.format("%m-%d").to_string(),
            count: cnt,
        });
    }

    // 7. Today by deck breakdown
    let mut today_by_deck = Vec::new();
    let deck_sql = format!(
        "SELECT
            d.id,
            d.name,
            COUNT(DISTINCT r.card_id),
            COUNT(*),
            COALESCE(SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END), 0),
            (SELECT COUNT(*) FROM cards c2
             WHERE c2.deck_id = d.id AND c2.suspended = 0 AND c2.curriculum_locked = 0 AND c2.curriculum_retired = 0
               AND c2.due_at <= ?4)
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         JOIN decks d ON d.id = c.deck_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3
         GROUP BY d.id, d.name
         ORDER BY COUNT(*) DESC
         LIMIT 6"
    );
    if let Ok(mut stmt) = conn.prepare(&deck_sql) {
        if let Ok(rows) = stmt.query_map(params![&deck_param, &today_start, &today_end, &now_iso], |r| {
            let att: i64 = r.get(3)?;
            let pas: i64 = r.get(4)?;
            let acc = if att > 0 {
                ((pas as f64 / att as f64) * 100.0).round() as i64
            } else {
                0
            };
            Ok(DeckTodayBreakdown {
                deck_id: r.get(0)?,
                deck_name: r.get(1)?,
                distinct_cards: r.get(2)?,
                attempts: att,
                accuracy_pct: acc,
                due_remaining: r.get(5)?,
            })
        }) {
            today_by_deck = rows.flatten().collect();
        }
    }

    // 8. Today's toughest cards (TOP 5 by Again count today)
    let mut toughest_cards_today = Vec::new();
    let tough_sql = format!(
        "SELECT
            c.id,
            c.deck_id,
            d.name,
            c.card_type,
            c.question,
            SUM(CASE WHEN r.rating = 1 THEN 1 ELSE 0 END) AS again_cnt,
            COUNT(*) AS total_cnt,
            c.flagged_for_review
         FROM actual_reviews r
         JOIN cards c ON c.id = r.card_id
         JOIN decks d ON d.id = c.deck_id
         WHERE {deck_clause} AND r.reviewed_at >= ?2 AND r.reviewed_at < ?3
         GROUP BY c.id
         HAVING again_cnt > 0
         ORDER BY again_cnt DESC, total_cnt DESC
         LIMIT 5"
    );
    if let Ok(mut stmt) = conn.prepare(&tough_sql) {
        if let Ok(rows) = stmt.query_map(params![&deck_param, &today_start, &today_end], |r| {
            let q: String = r.get(4)?;
            let preview: String = q.chars().take(110).collect();
            Ok(ToughestCardItem {
                card_id: r.get(0)?,
                deck_id: r.get(1)?,
                deck_name: r.get(2)?,
                card_type: r.get(3)?,
                question_preview: preview,
                again_count_today: r.get(5)?,
                total_attempts_today: r.get(6)?,
                flagged_for_review: r.get::<_, i64>(7)? != 0,
            })
        }) {
            toughest_cards_today = rows.flatten().collect();
        }
    }

    Ok(DailyStudySummary {
        today_distinct_cards,
        today_attempts,
        today_new_cards,
        today_lessons_completed,
        today_study_seconds,
        avg_response_ms,
        today_accuracy_pct,
        yesterday_attempts,
        yesterday_accuracy_pct,
        yesterday_study_seconds,
        rating_again,
        rating_hard,
        rating_good,
        rating_easy,
        mcq_attempts_today,
        mcq_accuracy_pct,
        mcq_avg_ms,
        cloze_attempts_today,
        cloze_accuracy_pct,
        cloze_avg_ms,
        hourly_counts,
        daily_trend,
        upcoming_due,
        today_by_deck,
        toughest_cards_today,
    })
}

#[tauri::command]
pub fn get_daily_study_summary(
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<DailyStudySummary, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_daily_study_summary_inner(&conn, deck_id.as_deref())
}

const MAX_STREAK_FREEZES: i64 = 2;

fn parse_optional_day(raw: Option<String>) -> Option<NaiveDate> {
    raw.and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
}

fn parse_frozen_days(raw_json: &str) -> std::collections::BTreeSet<NaiveDate> {
    serde_json::from_str::<Vec<String>>(raw_json)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
        .collect()
}

fn serialize_frozen_days(days: &std::collections::BTreeSet<NaiveDate>) -> Result<String, String> {
    let list: Vec<String> = days.iter().map(|d| d.format("%Y-%m-%d").to_string()).collect();
    serde_json::to_string(&list).map_err(|e| format!("Failed to serialize frozen_days_json: {e}"))
}

fn compute_active_run_at(
    counts_by_day: &std::collections::HashMap<NaiveDate, i64>,
    frozen_days: &std::collections::BTreeSet<NaiveDate>,
    end_day: NaiveDate,
) -> i64 {
    let mut run: i64 = 0;
    let mut cursor = end_day;
    loop {
        if counts_by_day.get(&cursor).copied().unwrap_or(0) > 0 {
            run += 1;
        } else if frozen_days.contains(&cursor) {
            // Frozen day bridges the streak without inflating the reviewed-day count
        } else {
            break;
        }
        match cursor.pred_opt() {
            Some(prev) => cursor = prev,
            None => break,
        }
    }
    run
}

fn compute_streak_days(
    counts_by_day: &std::collections::HashMap<NaiveDate, i64>,
    frozen_days: &std::collections::BTreeSet<NaiveDate>,
    today_local: NaiveDate,
) -> i64 {
    let end_day = if counts_by_day.get(&today_local).copied().unwrap_or(0) > 0 {
        today_local
    } else {
        match today_local.pred_opt() {
            Some(prev) => prev,
            None => return 0,
        }
    };
    compute_active_run_at(counts_by_day, frozen_days, end_day)
}

fn load_streak_state(
    conn: &Connection,
) -> Result<(i64, Option<NaiveDate>, Option<NaiveDate>, std::collections::BTreeSet<NaiveDate>), String>
{
    let row: Option<(i64, Option<String>, Option<String>, String)> = conn
        .query_row(
            "SELECT freezes, last_checked_day, last_reward_day, frozen_days_json
             FROM streak_state WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(|e| format!("Failed reading streak_state: {e}"))?;

    match row {
        Some((freezes, checked, reward, frozen_json)) => Ok((
            freezes.clamp(0, MAX_STREAK_FREEZES),
            parse_optional_day(checked),
            parse_optional_day(reward),
            parse_frozen_days(&frozen_json),
        )),
        None => Ok((0, None, None, std::collections::BTreeSet::new())),
    }
}

pub fn reconcile_streak_and_freezes(
    conn: &Connection,
    counts_by_day: &std::collections::HashMap<NaiveDate, i64>,
    today_local: NaiveDate,
) -> Result<(i64, i64), String> {
    let (mut freezes, mut last_checked_day, mut last_reward_day, mut frozen_days) =
        load_streak_state(conn)?;

    let earliest_reviewed_day = counts_by_day
        .iter()
        .filter_map(|(day, count)| if *count > 0 { Some(*day) } else { None })
        .min();

    let yesterday = today_local.pred_opt();

    let (start_day, mut active_run): (Option<NaiveDate>, i64) = match last_checked_day {
        Some(checked) => (
            checked.succ_opt(),
            compute_active_run_at(counts_by_day, &frozen_days, checked),
        ),
        None => (earliest_reviewed_day, 0),
    };

    if let (Some(start), Some(end)) = (start_day, yesterday) {
        let mut day = start;
        while day <= end {
            let count = counts_by_day.get(&day).copied().unwrap_or(0);
            if count > 0 {
                active_run += 1;
                if active_run % 7 == 0 && last_reward_day != Some(day) {
                    freezes = (freezes + 1).min(MAX_STREAK_FREEZES);
                    last_reward_day = Some(day);
                }
            } else if active_run > 0 {
                if freezes > 0 {
                    freezes -= 1;
                    frozen_days.insert(day);
                } else {
                    active_run = 0;
                }
            }
            last_checked_day = Some(day);
            match day.succ_opt() {
                Some(next) => day = next,
                None => break,
            }
        }
    }

    if counts_by_day.get(&today_local).copied().unwrap_or(0) > 0 {
        let today_run = compute_streak_days(counts_by_day, &frozen_days, today_local);
        if today_run > 0 && today_run % 7 == 0 && last_reward_day != Some(today_local) {
            freezes = (freezes + 1).min(MAX_STREAK_FREEZES);
            last_reward_day = Some(today_local);
        }
    }

    let streak_days = compute_streak_days(counts_by_day, &frozen_days, today_local);

    let checked_str = last_checked_day.map(|d| d.format("%Y-%m-%d").to_string());
    let reward_str = last_reward_day.map(|d| d.format("%Y-%m-%d").to_string());
    let frozen_json = serialize_frozen_days(&frozen_days)?;

    conn.execute(
        "INSERT INTO streak_state (id, freezes, last_checked_day, last_reward_day, frozen_days_json)
         VALUES (1, ?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET
           freezes = excluded.freezes,
           last_checked_day = excluded.last_checked_day,
           last_reward_day = excluded.last_reward_day,
           frozen_days_json = excluded.frozen_days_json",
        params![freezes, checked_str, reward_str, frozen_json],
    )
    .map_err(|e| format!("Failed persisting streak_state: {e}"))?;

    Ok((streak_days, freezes))
}

pub fn reset_deck_curriculum_state(
    conn: &Connection,
    scoped_deck: Option<&str>,
) -> Result<(), String> {
    if let Some(d_id) = scoped_deck {
        let is_curr: String = conn
            .query_row(
                "SELECT COALESCE(learning_mode, 'review') FROM decks WHERE id = ?1",
                params![d_id],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| "review".to_string());
        if is_curr == "curriculum" {
            conn.execute(
                "UPDATE curriculum_steps SET completed = 0, completed_at = NULL WHERE deck_id = ?1",
                params![d_id],
            )
            .map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE curriculum_lessons
                 SET status = CASE WHEN prerequisite_lesson_id IS NULL THEN 'available' ELSE 'locked' END,
                     completed_at = NULL
                 WHERE deck_id = ?1",
                params![d_id],
            )
            .map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE cards
                 SET curriculum_locked = 1, curriculum_retired = 0
                 WHERE deck_id = ?1 AND lesson_id IS NOT NULL",
                params![d_id],
            )
            .map_err(|e| e.to_string())?;
        }
    } else {
        conn.execute(
            "UPDATE curriculum_steps SET completed = 0, completed_at = NULL
             WHERE deck_id IN (SELECT id FROM decks WHERE learning_mode = 'curriculum')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE curriculum_lessons
             SET status = CASE WHEN prerequisite_lesson_id IS NULL THEN 'available' ELSE 'locked' END,
                 completed_at = NULL
             WHERE deck_id IN (SELECT id FROM decks WHERE learning_mode = 'curriculum')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE cards
             SET curriculum_locked = 1, curriculum_retired = 0
             WHERE lesson_id IS NOT NULL
               AND deck_id IN (SELECT id FROM decks WHERE learning_mode = 'curriculum')",
            [],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Resets FSRS learning progress (and clears review_logs) for a specific deck or all decks.
#[tauri::command]
pub fn reset_study_progress(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<usize, String> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();

    let scoped_deck = deck_id
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "all");

    let affected = if let Some(d_id) = scoped_deck {
        tx.execute(
            "DELETE FROM review_logs WHERE card_id IN (SELECT id FROM cards WHERE deck_id = ?1)",
            params![d_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE cards SET
                fsrs_state = 0, due_at = ?1, stability = 0.0, difficulty = 0.0,
                elapsed_days = 0, scheduled_days = 0, learning_steps = 0, reps = 0, lapses = 0,
                last_review = NULL, flagged_for_review = 0, buried_until = NULL
             WHERE deck_id = ?2",
            params![&now, d_id],
        )
        .map_err(|e| e.to_string())?
    } else {
        tx.execute("DELETE FROM review_logs", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM streak_state", [])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE cards SET
                fsrs_state = 0, due_at = ?1, stability = 0.0, difficulty = 0.0,
                elapsed_days = 0, scheduled_days = 0, learning_steps = 0, reps = 0, lapses = 0,
                last_review = NULL, flagged_for_review = 0, buried_until = NULL",
            params![&now],
        )
        .map_err(|e| e.to_string())?
    };

    tx.execute("DELETE FROM study_attempts WHERE (?1 IS NULL OR deck=?1) AND kind!='dynamic'",[scoped_deck]).map_err(|e|e.to_string())?;
    tx.execute("DELETE FROM study_intervals WHERE kind='read' AND (?1 IS NULL OR deck=?1)",[scoped_deck]).map_err(|e|e.to_string())?;
    tx.execute("DELETE FROM study_sessions WHERE kind='exam' AND NOT EXISTS(SELECT 1 FROM study_attempts WHERE exam=study_sessions.id)",[]).map_err(|e|e.to_string())?;
    reset_deck_curriculum_state(&tx, scoped_deck)?;
    goals::record_change(&tx, None)?;

    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(affected)
}

pub fn list_review_logs_for_optimizer_inner(
    conn: &Connection,
    deck_id: Option<&str>,
) -> Result<Vec<OptimizerReviewLog>, String> {
    let scoped_deck = deck_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "all");

    let mut logs = Vec::new();
    if let Some(d_id) = scoped_deck {
        let mut stmt = conn
            .prepare(
                "SELECT rl.card_id, rl.rating, rl.reviewed_at
                 FROM actual_reviews rl
                 INNER JOIN cards c ON c.id = rl.card_id
                 WHERE c.deck_id = ?1 AND c.curriculum_retired = 0
                 ORDER BY rl.card_id ASC, rl.reviewed_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![d_id], |row| {
                Ok(OptimizerReviewLog {
                    card_id: row.get(0)?,
                    rating: row.get(1)?,
                    reviewed_at: row.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows {
            logs.push(item.map_err(|e| e.to_string())?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT rl.card_id, rl.rating, rl.reviewed_at
                 FROM actual_reviews rl
                 INNER JOIN cards c ON c.id = rl.card_id
                 INNER JOIN decks d ON d.id = c.deck_id
                 WHERE c.curriculum_retired = 0 AND COALESCE(d.deck_kind, 'review') = 'review'
                 ORDER BY rl.card_id ASC, rl.reviewed_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(OptimizerReviewLog {
                    card_id: row.get(0)?,
                    rating: row.get(1)?,
                    reviewed_at: row.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows {
            logs.push(item.map_err(|e| e.to_string())?);
        }
    }

    Ok(logs)
}

#[tauri::command]
pub fn list_review_logs_for_optimizer(
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<Vec<OptimizerReviewLog>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    list_review_logs_for_optimizer_inner(&conn, deck_id.as_deref())
}

#[tauri::command]
pub fn get_voice_settings_json(db: State<'_, DbState>) -> Result<Option<String>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let res = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = 'voice_settings_v1'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| format!("Failed to load voice settings: {e}"))?;
    Ok(res)
}

#[tauri::command]
pub fn save_voice_settings_json(
    db: State<'_, DbState>,
    value_json: String,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "INSERT INTO app_settings (key, value_json) VALUES ('voice_settings_v1', ?1)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![value_json],
    )
    .map_err(|e| format!("Failed to save voice settings: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::DateTime;

    #[test]
    fn test_init_schema_learning_steps_roundtrip_and_reset() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        // Verify starter card seed_1 exists and defaults learning_steps to 0
        let initial_steps: i64 = conn
            .query_row(
                "SELECT learning_steps FROM cards WHERE id = 'seed_1'",
                [],
                |r| r.get(0),
            )
            .expect("seed_1 present");
        assert_eq!(initial_steps, 0);

        // Update learning_steps and read back via row_to_card
        conn.execute(
            "UPDATE cards SET learning_steps = 2, fsrs_state = 1, reps = 1 WHERE id = 'seed_1'",
            [],
        )
        .expect("update learning_steps");

        let card = conn
            .query_row(
                &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = 'seed_1'"),
                [],
                row_to_card,
            )
            .expect("row_to_card succeeds");
        assert_eq!(card.learning_steps, 2);

        // Simulate reset_study_progress reset query
        conn.execute(
            "UPDATE cards SET
                fsrs_state = 0, stability = 0.0, difficulty = 0.0,
                elapsed_days = 0, scheduled_days = 0, learning_steps = 0, reps = 0, lapses = 0,
                last_review = NULL, flagged_for_review = 0, buried_until = NULL",
            [],
        )
        .expect("reset cards");

        let reset_steps: i64 = conn
            .query_row(
                "SELECT learning_steps FROM cards WHERE id = 'seed_1'",
                [],
                |r| r.get(0),
            )
            .expect("seed_1 after reset");
        assert_eq!(reset_steps, 0);
    }

    #[test]
    fn test_local_day_bounds_utc_bounds_window() {
        let date = NaiveDate::from_ymd_opt(2026, 6, 15).expect("valid date");
        let (start, end) = local_day_bounds_utc(date);

        let start_dt = DateTime::parse_from_rfc3339(&format!("{start}Z"))
            .expect("start parses as UTC");
        let end_dt = DateTime::parse_from_rfc3339(&format!("{end}Z"))
            .expect("end parses as UTC");
        let hours = (end_dt - start_dt).num_hours();
        assert!(
            (23..=25).contains(&hours),
            "expected 23..=25 hours for a local day, got {hours}"
        );
        assert!(start < end);

        // A timestamp 1 second after start falls inside [start, end)
        let inside = (start_dt + Duration::seconds(1))
            .with_timezone(&Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        assert!(inside >= start && inside < end);

        // End itself is excluded
        let at_end = end_dt
            .with_timezone(&Utc)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        assert!(!(at_end < end));
    }

    #[test]
    fn test_submit_and_undo_last_review_restores_fields_siblings_and_rejects_invalid() {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        let before = conn
            .query_row(
                &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = 'seed_2'"),
                [],
                row_to_card,
            )
            .expect("seed_2 exists");
        let sibling_before = conn
            .query_row(
                &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = 'seed_3'"),
                [],
                row_to_card,
            )
            .expect("seed_3 sibling exists");
        assert_eq!(sibling_before.buried_until, None);

        let undo_slot = Mutex::new(None);
        let t0 = Instant::now();
        let input = SubmitReviewInput {
            trace: Default::default(),
            card_id: "seed_2".to_string(),
            rating: 1,
            fsrs_state: 1,
            due_at: "2026-12-10T00:00:00Z".to_string(),
            stability: 2.5,
            difficulty: 6.2,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 1,
            reps: 1,
            lapses: 1,
            last_review: "2026-12-04T03:00:00Z".to_string(),
            elapsed_ms: 1450,
            mode: "visual".to_string(),
            profile_id: "turn_based".to_string(),
            flag_for_review: true,
            bury_siblings: true,
            blitz_half_cleared: None,
        };

        let updated =
            submit_card_review_inner(&mut conn, &undo_slot, &input, t0).expect("submit succeeds");
        assert_eq!(updated.fsrs_state, 1);
        assert_eq!(updated.due_at, "2026-12-10T00:00:00Z");
        assert!((updated.stability - 2.5).abs() < 1e-9);
        assert!((updated.difficulty - 6.2).abs() < 1e-9);
        assert_eq!(updated.learning_steps, 1);
        assert_eq!(updated.reps, 1);
        assert_eq!(updated.lapses, 1);
        assert_eq!(updated.last_review.as_deref(), Some("2026-12-04T03:00:00Z"));
        assert!(updated.flagged_for_review);

        let sibling_buried: Option<String> = conn
            .query_row(
                "SELECT buried_until FROM cards WHERE id = 'seed_3'",
                [],
                |r| r.get(0),
            )
            .expect("seed_3 query");
        assert!(sibling_buried.is_some(), "sibling should be buried");

        let log_count_after_submit: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM review_logs WHERE card_id = 'seed_2'",
                [],
                |r| r.get(0),
            )
            .expect("count review_logs");
        assert_eq!(log_count_after_submit, 1);

        // Mismatched card_id must be rejected without consuming snapshot
        let mismatch_err = undo_last_review_inner(
            &mut conn,
            &undo_slot,
            "seed_1",
            t0 + StdDuration::from_secs(2),
            StdDuration::from_secs(10),
        )
        .expect_err("mismatched card_id should fail");
        assert!(mismatch_err.contains("mismatch"));

        // Valid undo within 10s restores card, unburies sibling, and deletes review_logs row
        let restored = undo_last_review_inner(
            &mut conn,
            &undo_slot,
            "seed_2",
            t0 + StdDuration::from_secs(4),
            StdDuration::from_secs(10),
        )
        .expect("undo succeeds");

        assert_eq!(restored.fsrs_state, before.fsrs_state);
        let event_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM study_events r JOIN study_events u ON r.source_id=u.source_id
             WHERE r.kind='review' AND u.kind='undo'", [], |r| r.get(0)
        ).unwrap();
        assert_eq!(event_count, 1);
        assert_eq!(restored.due_at, before.due_at);
        assert!((restored.stability - before.stability).abs() < 1e-9);
        assert!((restored.difficulty - before.difficulty).abs() < 1e-9);
        assert_eq!(restored.elapsed_days, before.elapsed_days);
        assert_eq!(restored.scheduled_days, before.scheduled_days);
        assert_eq!(restored.learning_steps, before.learning_steps);
        assert_eq!(restored.reps, before.reps);
        assert_eq!(restored.lapses, before.lapses);
        assert_eq!(restored.last_review, before.last_review);
        assert_eq!(restored.flagged_for_review, before.flagged_for_review);
        assert_eq!(restored.buried_until, before.buried_until);

        let sibling_after: Option<String> = conn
            .query_row(
                "SELECT buried_until FROM cards WHERE id = 'seed_3'",
                [],
                |r| r.get(0),
            )
            .expect("seed_3 query after undo");
        assert_eq!(sibling_after, None);

        let log_count_after_undo: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM review_logs WHERE card_id = 'seed_2'",
                [],
                |r| r.get(0),
            )
            .expect("count review_logs after undo");
        assert_eq!(log_count_after_undo, 0);

        // Second undo must fail because snapshot was consumed
        let second_err = undo_last_review_inner(
            &mut conn,
            &undo_slot,
            "seed_2",
            t0 + StdDuration::from_secs(5),
            StdDuration::from_secs(10),
        )
        .expect_err("consumed snapshot should fail");
        assert!(second_err.contains("No recent review"));

        // Submit again and test expired (>10s) rejection
        submit_card_review_inner(&mut conn, &undo_slot, &input, t0).expect("resubmit succeeds");
        let expired_err = undo_last_review_inner(
            &mut conn,
            &undo_slot,
            "seed_2",
            t0 + StdDuration::from_secs(11),
            StdDuration::from_secs(10),
        )
        .expect_err("expired undo should fail");
        assert!(expired_err.contains("expired"));
    }

    #[test]
    fn test_streak_freeze_earns_at_7_days_and_caps_at_2() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        let day1 = NaiveDate::from_ymd_opt(2026, 11, 1).expect("valid date");
        let mut counts = std::collections::HashMap::new();
        for i in 0..7 {
            counts.insert(day1 + Duration::days(i), 3);
        }

        // Day 7 with today_local == day1 + 6 earns 1 freeze
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(6))
                .expect("reconcile day 7");
        assert_eq!(streak, 7);
        assert_eq!(freezes, 1);

        // Extend to 14 consecutive days -> earns 2nd freeze
        for i in 7..14 {
            counts.insert(day1 + Duration::days(i), 2);
        }
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(13))
                .expect("reconcile day 14");
        assert_eq!(streak, 14);
        assert_eq!(freezes, 2);

        // Extend to 21 consecutive days -> capped at max 2 freezes
        for i in 14..21 {
            counts.insert(day1 + Duration::days(i), 1);
        }
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(20))
                .expect("reconcile day 21");
        assert_eq!(streak, 21);
        assert_eq!(freezes, 2);
    }

    #[test]
    fn test_streak_freeze_consumes_on_missed_day_and_breaks_when_empty() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        let day1 = NaiveDate::from_ymd_opt(2026, 11, 1).expect("valid date");
        let mut counts = std::collections::HashMap::new();
        for i in 0..7 {
            counts.insert(day1 + Duration::days(i), 4);
        }

        // Day 7 completed, checked on Day 8 before reviewing -> 1 freeze earned
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(7))
                .expect("reconcile day 8");
        assert_eq!(streak, 7);
        assert_eq!(freezes, 1);

        // Miss Day 8, check on Day 9 -> consumes 1 freeze, preserves streak = 7 (not inflated to 8)
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(8))
                .expect("reconcile day 9");
        assert_eq!(streak, 7);
        assert_eq!(freezes, 0);

        // Review on Day 9 -> streak becomes 8
        counts.insert(day1 + Duration::days(8), 2);
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(8))
                .expect("reconcile day 9 after review");
        assert_eq!(streak, 8);
        assert_eq!(freezes, 0);

        // Miss Day 10 with freezes == 0, check on Day 11 -> streak breaks to 0
        let (streak, freezes) =
            reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(10))
                .expect("reconcile day 11 after unbridged miss");
        assert_eq!(streak, 0);
        assert_eq!(freezes, 0);
    }

    #[test]
    fn test_streak_freeze_idempotent_on_repeated_calls() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        let day1 = NaiveDate::from_ymd_opt(2026, 11, 1).expect("valid date");
        let mut counts = std::collections::HashMap::new();
        for i in 0..7 {
            counts.insert(day1 + Duration::days(i), 5);
        }

        // Repeated calls on Day 7 (reward day) stay at (7, 1)
        let r1 = reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(6))
            .expect("first call on day 7");
        let r2 = reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(6))
            .expect("second call on day 7");
        assert_eq!(r1, (7, 1));
        assert_eq!(r2, (7, 1));

        // Calling on Day 8 (now Day 7 is completed) must not double-reward Day 7
        let r3 = reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(7))
            .expect("call on day 8");
        assert_eq!(r3, (7, 1));

        // Miss Day 8 -> consume freeze on first call on Day 9, second call on Day 9 is identical
        let r4 = reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(8))
            .expect("first call on day 9");
        let r5 = reconcile_streak_and_freezes(&conn, &counts, day1 + Duration::days(8))
            .expect("second call on day 9");
        assert_eq!(r4, (7, 0));
        assert_eq!(r5, (7, 0));
    }

    #[test]
    fn test_list_review_logs_for_optimizer_ordering_and_deck_filter() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");

        // Create a second deck and card
        conn.execute(
            "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at)
             VALUES ('deck_b', 'Deck B', '', NULL, 0, '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("insert deck_b");
        conn.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                question, explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at
             ) VALUES (
                'card_b1', 'kp_b1', 'deck_b', 'cloze', 1, 'Src',
                'Q?', 'E', 'Q', 'A', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
             )",
            [],
        )
        .expect("insert card_b1");

        // Insert review logs deliberately out of chronological and card_id order
        let inserts = [
            ("log_1", "seed_2", 3, "2026-02-03T10:00:00Z"),
            ("log_2", "seed_1", 1, "2026-02-05T10:00:00Z"),
            ("log_3", "card_b1", 4, "2026-02-02T10:00:00Z"),
            ("log_4", "seed_1", 3, "2026-02-01T10:00:00Z"),
            ("log_5", "seed_2", 2, "2026-02-01T08:00:00Z"),
            ("log_6", "card_b1", 3, "2026-02-01T09:00:00Z"),
        ];
        for (id, card_id, rating, reviewed_at) in inserts {
            conn.execute(
                "INSERT INTO review_logs (id, card_id, rating, state, elapsed_ms, mode, profile_id, reviewed_at)
                 VALUES (?1, ?2, ?3, 2, 1000, 'visual', 'turn_based', ?4)",
                params![id, card_id, rating, reviewed_at],
            )
            .expect("insert review_log");
        }

        // Unfiltered: ordered by card_id ASC, reviewed_at ASC
        let all = list_review_logs_for_optimizer_inner(&conn, None).expect("query all");
        assert_eq!(all.len(), 6);
        assert_eq!(
            all.iter()
                .map(|r| (r.card_id.as_str(), r.rating, r.reviewed_at.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("card_b1", 3, "2026-02-01T09:00:00Z"),
                ("card_b1", 4, "2026-02-02T10:00:00Z"),
                ("seed_1", 3, "2026-02-01T10:00:00Z"),
                ("seed_1", 1, "2026-02-05T10:00:00Z"),
                ("seed_2", 2, "2026-02-01T08:00:00Z"),
                ("seed_2", 3, "2026-02-03T10:00:00Z"),
            ]
        );

        // Filtered by starter_deck
        let starter = list_review_logs_for_optimizer_inner(&conn, Some("starter_deck"))
            .expect("query starter_deck");
        assert_eq!(starter.len(), 4);
        assert!(starter.iter().all(|r| r.card_id.starts_with("seed_")));
        assert_eq!(starter[0].card_id, "seed_1");
        assert_eq!(starter[0].reviewed_at, "2026-02-01T10:00:00Z");
        assert_eq!(starter[1].reviewed_at, "2026-02-05T10:00:00Z");

        // Filtered by deck_b
        let deck_b = list_review_logs_for_optimizer_inner(&conn, Some("deck_b"))
            .expect("query deck_b");
        assert_eq!(deck_b.len(), 2);
        assert!(deck_b.iter().all(|r| r.card_id == "card_b1"));
        assert_eq!(deck_b[0].reviewed_at, "2026-02-01T09:00:00Z");
        assert_eq!(deck_b[1].reviewed_at, "2026-02-02T10:00:00Z");
    }

    #[test]
    fn overlay_scope_progress_scoped_counts() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");
        let now_iso = Utc::now().to_rfc3339();
        let future_iso = (Utc::now() + chrono::Duration::days(3)).to_rfc3339();

        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('deck_scope', 'Scope Deck', '', ?1)",
            params![&now_iso],
        )
        .unwrap();

        // 2 due MCQs, 1 cleared (future) MCQ (mastered), 1 due Cloze, 1 suspended MCQ
        let rows = [
            ("sc_1", "mcq", 0, 0.0, &now_iso, 0),
            ("sc_2", "mcq", 1, 1.0, &now_iso, 0),
            ("sc_3", "mcq", 2, 10.0, &future_iso, 0),
            ("sc_4", "cloze", 0, 0.0, &now_iso, 0),
            ("sc_5", "mcq", 0, 0.0, &now_iso, 1),
        ];
        for (id, ctype, state, stab, due, susp) in rows {
            conn.execute(
                "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, fsrs_state, stability, due_at, suspended, created_at)
                 VALUES (?1, ?1, 'deck_scope', ?2, 'Q', ?3, ?4, ?5, ?6, ?7)",
                params![id, ctype, state, stab, due, susp, &now_iso],
            )
            .unwrap();
        }
        // Multiple retries on sc_2 today should count as 1 distinct card, 3 attempts
        for i in 0..3 {
            conn.execute(
                "INSERT INTO review_logs (id, card_id, rating, state, elapsed_ms, mode, profile_id, reviewed_at)
                 VALUES (?1, 'sc_2', 1, 1, 500, 'visual', 'turn_based', ?2)",
                params![format!("rl_{i}"), &now_iso],
            )
            .unwrap();
        }

        let mcq_prog = get_overlay_scope_progress_inner(
            &conn,
            &["deck_scope".to_string()],
            Some("mcq"),
        )
        .unwrap();
        assert_eq!(mcq_prog.total_cards, 3);
        assert_eq!(mcq_prog.due_cards, 2);
        assert_eq!(mcq_prog.completed_cards, 1);
        assert_eq!(mcq_prog.mastered_cards, 1);
        assert_eq!(mcq_prog.reviewed_distinct_today, 1);
        assert_eq!(mcq_prog.review_attempts_today, 3);

        let all_prog = get_overlay_scope_progress_inner(
            &conn,
            &["deck_scope".to_string()],
            Some("all"),
        )
        .unwrap();
        assert_eq!(all_prog.total_cards, 4);
        assert_eq!(all_prog.due_cards, 3);
        assert_eq!(all_prog.completed_cards, 1);
    }

    #[test]
    fn daily_study_summary_metrics() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");
        let now = Utc::now();
        let now_iso = now.to_rfc3339();
        let yest_iso = (now - chrono::Duration::days(1)).to_rfc3339();

        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('d_sum', 'Summary Deck', '', ?1)",
            params![&now_iso],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, fsrs_state, stability, due_at, created_at)
             VALUES ('c_mcq', 'kp1', 'd_sum', 'mcq', 'Hard MCQ question', 1, 1.0, ?1, ?1)",
            params![&now_iso],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, fsrs_state, stability, due_at, created_at)
             VALUES ('c_cloze', 'kp2', 'd_sum', 'cloze', 'Cloze question', 2, 8.0, ?1, ?1)",
            params![&now_iso],
        )
        .unwrap();

        // Today: c_mcq gets 2 Again (10s each) + 1 Good (20s), c_cloze gets 1 Easy (5s) -> 4 attempts, 2 distinct, 50% acc, 45s
        let logs = [
            ("l1", "c_mcq", 1, 10_000, &now_iso, 1),
            ("l2", "c_mcq", 1, 10_000, &now_iso, 0),
            ("l3", "c_mcq", 3, 20_000, &now_iso, 0),
            ("l4", "c_cloze", 4, 5_000, &now_iso, 1),
            // Yesterday: 1 Good (15s)
            ("l5", "c_cloze", 3, 15_000, &yest_iso, 0),
        ];
        for (id, cid, rating, ms, ts, was_new) in logs {
            conn.execute(
                "INSERT INTO review_logs (id, card_id, rating, state, elapsed_ms, mode, profile_id, reviewed_at, was_new)
                 VALUES (?1, ?2, ?3, 1, ?4, 'visual', 'turn_based', ?5, ?6)",
                params![id, cid, rating, ms, ts, was_new],
            )
            .unwrap();
        }

        let summary = get_daily_study_summary_inner(&conn, Some("d_sum")).unwrap();
        assert_eq!(summary.today_distinct_cards, 2);
        assert_eq!(summary.today_attempts, 4);
        assert_eq!(summary.today_new_cards, 2);
        assert_eq!(summary.today_study_seconds, 45);
        assert_eq!(summary.today_accuracy_pct, 50);
        assert_eq!(summary.rating_again, 2);
        assert_eq!(summary.rating_good, 1);
        assert_eq!(summary.rating_easy, 1);
        assert_eq!(summary.mcq_attempts_today, 3);
        assert_eq!(summary.cloze_attempts_today, 1);
        assert_eq!(summary.cloze_accuracy_pct, 100);
        assert_eq!(summary.yesterday_attempts, 1);
        assert_eq!(summary.yesterday_accuracy_pct, 100);
        assert_eq!(summary.toughest_cards_today.len(), 1);
        assert_eq!(summary.toughest_cards_today[0].card_id, "c_mcq");
        assert_eq!(summary.toughest_cards_today[0].again_count_today, 2);
        assert_eq!(summary.daily_trend.len(), 14);
        assert_eq!(summary.upcoming_due.len(), 7);
        assert_eq!(summary.hourly_counts.len(), 24);
    }

    #[test]
    fn blitz_json_and_half_progress_roundtrip() {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");
        let now_iso = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('d_bl', 'Blitz Deck', '', ?1)",
            params![&now_iso],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, due_at, created_at)
             VALUES ('c_bl1', 'kp1', 'd_bl', 'mcq', 'Long scenario question', ?1, ?1)",
            params![&now_iso],
        )
        .unwrap();

        let patch = CardBlitzPatch {
            card_id: "c_bl1".to_string(),
            blitz_json: r#"{"prompt":"CASA applies to simple UIs?","zhHint":"简单界面","options":["Yes","No"],"correctIndex":0}"#.to_string(),
        };
        let n = save_card_blitz_batch_inner(&mut conn, &[patch]).unwrap();
        assert_eq!(n, 1);

        let cards = list_cards_inner(&conn, Some("d_bl"), false, false, None).unwrap();
        assert_eq!(cards.len(), 1);
        assert!(cards[0].blitz_json.contains("CASA applies"));
        assert!(!cards[0].blitz_half_cleared);

        let undo_slot = Mutex::new(None);
        let future_iso = (Utc::now() + chrono::Duration::hours(12)).to_rfc3339();
        let updated = submit_card_review_inner(
            &mut conn,
            &undo_slot,
            &SubmitReviewInput {
                trace: Default::default(),
                card_id: "c_bl1".to_string(),
                rating: 3,
                fsrs_state: 2,
                due_at: future_iso,
                stability: 1.5,
                difficulty: 5.0,
                elapsed_days: 0,
                scheduled_days: 1,
                learning_steps: 0,
                reps: 1,
                lapses: 0,
                last_review: now_iso,
                elapsed_ms: 3000,
                mode: "visual".to_string(),
                profile_id: "realtime".to_string(),
                flag_for_review: false,
                bury_siblings: false,
                blitz_half_cleared: Some(true),
            },
            Instant::now(),
        )
        .unwrap();
        assert!(updated.blitz_half_cleared);

        let prog = get_overlay_scope_progress_inner(&conn, &["d_bl".to_string()], Some("all")).unwrap();
        assert_eq!(prog.half_cleared_cards, 1);
    }
}
