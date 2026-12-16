use chrono::{Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tauri::{AppHandle, State};

use super::{
    emit_data_changed, generate_id, row_to_card, CardRecord, DbState, UpsertCardInput,
    CARD_SELECT_COLS,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurriculumLessonRecord {
    pub id: String,
    pub deck_id: String,
    pub module_id: String,
    pub title: String,
    pub subtitle: String,
    pub order_index: i64,
    pub prerequisite_lesson_id: Option<String>,
    pub lesson_kind: String,
    pub generation_status: String,
    pub status: String,
    pub estimated_minutes: i64,
    pub document_id: Option<String>,
    pub page_start: Option<i64>,
    pub page_end: Option<i64>,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub step_count: i64,
    pub completed_step_count: i64,
    pub card_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurriculumModuleRecord {
    pub id: String,
    pub deck_id: String,
    pub title: String,
    pub description: String,
    pub order_index: i64,
    pub created_at: String,
    pub lessons: Vec<CurriculumLessonRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurriculumOverview {
    pub deck_id: String,
    pub learning_mode: String,
    pub curriculum_meta_json: String,
    pub modules: Vec<CurriculumModuleRecord>,
    pub total_lessons: i64,
    pub completed_lessons: i64,
    pub unlocked_cards: i64,
    pub total_curriculum_cards: i64,
    pub retired_cards: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurriculumStepRecord {
    pub id: String,
    pub lesson_id: String,
    pub deck_id: String,
    pub order_index: i64,
    pub step_type: String,
    pub cognitive_tier: String,
    pub grounding_mode: String,
    pub title: String,
    pub hook: String,
    pub analogy: String,
    pub micro_prompt: String,
    pub micro_options: Option<Vec<String>>,
    pub micro_answer_idx: Option<i64>,
    pub micro_bridge: String,
    pub body_markdown: String,
    pub worked_example: String,
    pub key_takeaway: String,
    pub speech_script: String,
    pub card_id: Option<String>,
    pub knowledge_point_id: Option<String>,
    pub document_id: Option<String>,
    pub page_number: Option<i64>,
    pub completed: bool,
    pub completed_at: Option<String>,
    pub card: Option<CardRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtomicLearnBundle {
    pub deck_id: String,
    pub module_id: String,
    pub module_title: String,
    pub lesson_id: String,
    pub lesson_title: String,
    pub lesson_kind: String,
    pub lesson_step_total: i64,
    pub lesson_step_completed: i64,
    pub steps: Vec<CurriculumStepRecord>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineLessonInput {
    pub id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub lesson_kind: Option<String>,
    pub estimated_minutes: Option<i64>,
    pub document_id: Option<String>,
    pub page_start: Option<i64>,
    pub page_end: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineModuleInput {
    pub id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub lessons: Vec<OutlineLessonInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveStepInput {
    pub id: Option<String>,
    pub step_type: String,
    pub cognitive_tier: Option<String>,
    pub grounding_mode: Option<String>,
    pub title: Option<String>,
    pub hook: Option<String>,
    pub analogy: Option<String>,
    pub micro_prompt: Option<String>,
    pub micro_options: Option<Vec<String>>,
    pub micro_answer_idx: Option<i64>,
    pub micro_bridge: Option<String>,
    pub body_markdown: Option<String>,
    pub worked_example: Option<String>,
    pub key_takeaway: Option<String>,
    pub speech_script: Option<String>,
    pub knowledge_point_id: Option<String>,
    pub document_id: Option<String>,
    pub page_number: Option<i64>,
    pub card: Option<UpsertCardInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCurriculumLessonInput {
    pub id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub lesson_kind: Option<String>,
    pub estimated_minutes: Option<i64>,
    pub document_id: Option<String>,
    pub page_start: Option<i64>,
    pub page_end: Option<i64>,
    pub steps: Vec<SaveStepInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCurriculumModuleInput {
    pub id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub lessons: Vec<ImportCurriculumLessonInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCurriculumTreeInput {
    pub meta_json: Option<String>,
    pub modules: Vec<ImportCurriculumModuleInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonCompletionResult {
    pub lesson_id: String,
    pub graduated_count: i64,
    pub retired_count: i64,
    pub unlocked_lesson_id: Option<String>,
    pub unlocked_generation_status: Option<String>,
}

fn table_exists(conn: &Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        params![table],
        |r| r.get::<_, i64>(0),
    )
    .unwrap_or(0)
        != 0
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> bool {
    conn.prepare(&format!("PRAGMA table_info({table})"))
        .and_then(|mut stmt| {
            let cols: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .filter_map(|r| r.ok())
                .collect();
            Ok(cols.iter().any(|c| c == column))
        })
        .unwrap_or(false)
}

fn ensure_col(conn: &Connection, table: &str, column: &str, ddl: &str) -> Result<(), String> {
    if !table_has_column(conn, table, column) {
        conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {ddl}"), [])
            .map_err(|e| format!("Failed adding {column} to {table}: {e}"))?;
    }
    Ok(())
}

pub(crate) fn unique_course_id(conn: &Connection, deck_id: &str) -> Result<String, String> {
    let trimmed = deck_id.trim_start_matches("deck_");
    let base = if trimmed.is_empty() {
        "course_default".to_string()
    } else {
        format!("course_{trimmed}")
    };
    let mut candidate = base.clone();
    let mut suffix = 2usize;
    loop {
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM courses WHERE id = ?1)",
                params![&candidate],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())?
            != 0;
        if !exists {
            return Ok(candidate);
        }
        candidate = format!("{base}_{suffix}");
        suffix += 1;
    }
}

pub fn init_curriculum_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS courses (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            exam_date TEXT,
            crunch_mode INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS curriculum_modules (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            order_index INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_curr_modules_deck ON curriculum_modules(deck_id, order_index);

        CREATE TABLE IF NOT EXISTS curriculum_lessons (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            module_id TEXT NOT NULL REFERENCES curriculum_modules(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            order_index INTEGER NOT NULL DEFAULT 0,
            prerequisite_lesson_id TEXT REFERENCES curriculum_lessons(id) ON DELETE SET NULL,
            lesson_kind TEXT NOT NULL DEFAULT 'standard'
                CHECK(lesson_kind IN ('standard', 'module_synthesis')),
            generation_status TEXT NOT NULL DEFAULT 'ready'
                CHECK(generation_status IN ('outline_only', 'generating', 'ready')),
            status TEXT NOT NULL DEFAULT 'locked'
                CHECK(status IN ('locked', 'available', 'in_progress', 'completed')),
            estimated_minutes INTEGER NOT NULL DEFAULT 5,
            document_id TEXT,
            page_start INTEGER,
            page_end INTEGER,
            completed_at TEXT,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_curr_lessons_deck ON curriculum_lessons(deck_id, order_index);

        CREATE TABLE IF NOT EXISTS curriculum_steps (
            id TEXT PRIMARY KEY,
            lesson_id TEXT NOT NULL REFERENCES curriculum_lessons(id) ON DELETE CASCADE,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            order_index INTEGER NOT NULL DEFAULT 0,
            step_type TEXT NOT NULL CHECK(step_type IN ('teach', 'check_card', 'boss_card', 'rescue_teach')),
            cognitive_tier TEXT NOT NULL DEFAULT 'C1',
            grounding_mode TEXT NOT NULL DEFAULT 'topic',
            title TEXT NOT NULL DEFAULT '',
            hook TEXT NOT NULL DEFAULT '',
            analogy TEXT NOT NULL DEFAULT '',
            micro_prompt TEXT NOT NULL DEFAULT '',
            micro_options_json TEXT,
            micro_answer_idx INTEGER,
            micro_bridge TEXT NOT NULL DEFAULT '',
            body_markdown TEXT NOT NULL DEFAULT '',
            worked_example TEXT NOT NULL DEFAULT '',
            key_takeaway TEXT NOT NULL DEFAULT '',
            speech_script TEXT NOT NULL DEFAULT '',
            card_id TEXT REFERENCES cards(id) ON DELETE CASCADE,
            knowledge_point_id TEXT,
            document_id TEXT,
            page_number INTEGER,
            completed INTEGER NOT NULL DEFAULT 0,
            completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_curr_steps_lesson ON curriculum_steps(lesson_id, order_index);
        ",
    )
    .map_err(|e| format!("Curriculum tables creation failed: {e}"))?;

    ensure_col(
        conn,
        "decks",
        "learning_mode",
        "learning_mode TEXT NOT NULL DEFAULT 'review'",
    )?;
    ensure_col(
        conn,
        "decks",
        "curriculum_meta_json",
        "curriculum_meta_json TEXT NOT NULL DEFAULT '{}'",
    )?;
    ensure_col(conn, "decks", "course_id", "course_id TEXT")?;
    ensure_col(
        conn,
        "decks",
        "deck_kind",
        "deck_kind TEXT NOT NULL DEFAULT 'review'",
    )?;

    if table_exists(conn, "documents") {
        ensure_col(conn, "documents", "course_id", "course_id TEXT")?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_docs_course ON documents(course_id)",
            [],
        )
        .map_err(|e| format!("Failed creating documents course index: {e}"))?;
    }

    ensure_col(conn, "cards", "lesson_id", "lesson_id TEXT")?;
    ensure_col(
        conn,
        "cards",
        "cognitive_tier",
        "cognitive_tier TEXT NOT NULL DEFAULT 'C3'",
    )?;
    ensure_col(
        conn,
        "cards",
        "curriculum_locked",
        "curriculum_locked INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_col(
        conn,
        "cards",
        "curriculum_retired",
        "curriculum_retired INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_col(
        conn,
        "cards",
        "step_order",
        "step_order INTEGER NOT NULL DEFAULT 0",
    )?;

    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_decks_course_kind ON decks(course_id, deck_kind);
         CREATE INDEX IF NOT EXISTS idx_cards_active_review
         ON cards(deck_id, suspended, curriculum_locked, curriculum_retired, due_at);
         CREATE INDEX IF NOT EXISTS idx_cards_lesson ON cards(lesson_id, step_order);",
    )
    .map_err(|e| format!("Failed creating curriculum card indexes: {e}"))?;

    // Step A: Rescue retrofitted review decks (0 teach/rescue_teach steps)
    let retrofitted_ids: Vec<String> = {
        let mut stmt = conn
            .prepare(
                "SELECT d.id FROM decks d
                 WHERE (
                     EXISTS (SELECT 1 FROM curriculum_modules m WHERE m.deck_id = d.id)
                     OR EXISTS (SELECT 1 FROM curriculum_lessons l WHERE l.deck_id = d.id)
                 )
                 AND (SELECT COUNT(*) FROM curriculum_steps s WHERE s.deck_id = d.id AND s.step_type IN ('teach', 'rescue_teach')) = 0
                 AND (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id) > 0",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect()
    };
    for d_id in retrofitted_ids {
        conn.execute(
            "UPDATE cards SET lesson_id = NULL, curriculum_locked = 0, curriculum_retired = 0 WHERE deck_id = ?1",
            params![&d_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM curriculum_steps WHERE deck_id = ?1",
            params![&d_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM curriculum_lessons WHERE deck_id = ?1",
            params![&d_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM curriculum_modules WHERE deck_id = ?1",
            params![&d_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE decks SET learning_mode = 'review', curriculum_meta_json = '{}' WHERE id = ?1",
            params![&d_id],
        )
        .map_err(|e| e.to_string())?;
    }

    // Step B: Backfill courses for decks with course_id IS NULL OR course_id = ''
    let orphan_decks: Vec<(String, String, String, Option<String>, i64, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, description, exam_date, crunch_mode, created_at
                 FROM decks
                 WHERE course_id IS NULL OR course_id = ''
                 ORDER BY created_at ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect()
    };
    for (deck_id, name, description, exam_date, crunch_mode, created_at) in orphan_decks {
        let course_id = unique_course_id(conn, &deck_id)?;
        conn.execute(
            "INSERT OR IGNORE INTO courses (id, name, description, exam_date, crunch_mode, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![&course_id, &name, &description, &exam_date, crunch_mode, &created_at],
        )
        .map_err(|e| e.to_string())?;

        let teach_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM curriculum_steps
                 WHERE deck_id = ?1 AND step_type IN ('teach', 'rescue_teach')",
                params![&deck_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let pure_review_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE deck_id = ?1 AND lesson_id IS NULL",
                params![&deck_id],
                |r| r.get(0),
            )
            .unwrap_or(0);

        if teach_count > 0 && pure_review_count == 0 {
            conn.execute(
                "UPDATE decks SET course_id = ?1, deck_kind = 'learn', learning_mode = 'curriculum' WHERE id = ?2",
                params![&course_id, &deck_id],
            )
            .map_err(|e| e.to_string())?;

            let has_sibling_review: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM decks WHERE course_id = ?1 AND deck_kind = 'review')",
                    params![&course_id],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                != 0;
            if !has_sibling_review {
                let review_deck_id = generate_id("deck");
                conn.execute(
                    "INSERT INTO decks (
                        id, name, description, exam_date, crunch_mode, created_at,
                        course_id, deck_kind, learning_mode, curriculum_meta_json
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'review', 'review', '{}')",
                    params![
                        &review_deck_id,
                        &name,
                        &description,
                        &exam_date,
                        crunch_mode,
                        &created_at,
                        &course_id
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        } else {
            conn.execute(
                "UPDATE decks SET course_id = ?1, deck_kind = 'review', learning_mode = 'review' WHERE id = ?2",
                params![&course_id, &deck_id],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    // Step C: Backfill documents.course_id
    if table_exists(conn, "documents") {
        conn.execute(
            "UPDATE documents
             SET course_id = COALESCE((SELECT d.course_id FROM decks d WHERE d.id = documents.deck_id), '')
             WHERE course_id IS NULL OR course_id = ''",
            [],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

pub fn ensure_course_learn_deck_inner(
    conn: &Connection,
    course_or_deck_id: &str,
) -> Result<String, String> {
    let deck_row: Option<(String, String, String, String, Option<String>, i64, String)> = conn
        .query_row(
            "SELECT COALESCE(deck_kind, 'review'), COALESCE(course_id, ''),
                    name, description, exam_date, crunch_mode, created_at
             FROM decks WHERE id = ?1",
            params![course_or_deck_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let course_id = if let Some((deck_kind, existing_course_id, name, desc, exam_date, crunch, created_at)) =
        deck_row
    {
        if deck_kind == "learn" {
            return Ok(course_or_deck_id.to_string());
        }
        if existing_course_id.trim().is_empty() {
            let cid = unique_course_id(conn, course_or_deck_id)?;
            conn.execute(
                "INSERT OR IGNORE INTO courses (id, name, description, exam_date, crunch_mode, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![&cid, &name, &desc, &exam_date, crunch, &created_at],
            )
            .map_err(|e| e.to_string())?;
            conn.execute(
                "UPDATE decks SET course_id = ?1 WHERE id = ?2",
                params![&cid, course_or_deck_id],
            )
            .map_err(|e| e.to_string())?;
            cid
        } else {
            existing_course_id
        }
    } else {
        let course_exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM courses WHERE id = ?1)",
                params![course_or_deck_id],
                |r| r.get::<_, i64>(0),
            )
            .map_err(|e| e.to_string())?
            != 0;
        if !course_exists {
            return Err(format!("Course or deck not found ({course_or_deck_id})"));
        }
        course_or_deck_id.to_string()
    };

    if let Some(existing_learn_id) = conn
        .query_row(
            "SELECT id FROM decks WHERE course_id = ?1 AND deck_kind = 'learn' ORDER BY created_at ASC LIMIT 1",
            params![&course_id],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        return Ok(existing_learn_id);
    }

    let (name, description, exam_date, crunch_mode): (String, String, Option<String>, i64) = conn
        .query_row(
            "SELECT name, description, exam_date, crunch_mode FROM courses WHERE id = ?1",
            params![&course_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| format!("Course not found ({course_id}): {e}"))?;

    let learn_id = generate_id("deck");
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO decks (
            id, name, description, exam_date, crunch_mode, created_at,
            course_id, deck_kind, learning_mode, curriculum_meta_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'learn', 'curriculum', '{}')",
        params![
            &learn_id,
            &name,
            &description,
            &exam_date,
            crunch_mode,
            &now,
            &course_id
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(learn_id)
}

fn normalize_tier(raw: Option<&str>, step_type: &str) -> String {
    let candidate = raw.unwrap_or("").trim().to_uppercase();
    match candidate.as_str() {
        "C1" | "C2" | "C3" | "C4" | "C5" => candidate,
        _ => match step_type {
            "teach" | "rescue_teach" => "C1".to_string(),
            "boss_card" => "C4".to_string(),
            _ => "C2".to_string(),
        },
    }
}

fn normalize_step_type(raw: &str) -> String {
    match raw.trim() {
        "teach" | "check_card" | "boss_card" | "rescue_teach" => raw.trim().to_string(),
        _ => "teach".to_string(),
    }
}

fn insert_step_with_optional_card(
    tx: &rusqlite::Transaction<'_>,
    deck_id: &str,
    lesson_id: &str,
    order_index: i64,
    step: &SaveStepInput,
    idx_salt: usize,
    now: &str,
    locked: bool,
) -> Result<String, String> {
    let step_type = normalize_step_type(&step.step_type);
    let tier = normalize_tier(step.cognitive_tier.as_deref(), &step_type);
    let step_id = step
        .id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}_{idx_salt}", generate_id("step")));

    let mut card_id_out: Option<String> = None;
    let mut kp_id_out: Option<String> = step
        .knowledge_point_id
        .clone()
        .filter(|s| !s.trim().is_empty());
    let mut doc_id_out: Option<String> = step.document_id.clone().filter(|s| !s.trim().is_empty());
    let mut page_num_out: Option<i64> = step.page_number;

    // Resolve lesson fallback document_id once so steps/cards inherit their lesson's document if omitted
    let lesson_doc_id: Option<String> = tx
        .query_row(
            "SELECT document_id FROM curriculum_lessons WHERE id = ?1",
            params![lesson_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .ok()
        .flatten()
        .filter(|s| !s.trim().is_empty());

    // Authoritative KP lookup helper: if a KP exists in `knowledge_points`, its `document_id`
    // takes precedence over any caller-supplied document_id (preventing cross-document misbinding).
    let lookup_kp_doc_page = |candidate_kp: &str| -> Option<(String, Option<i64>)> {
        tx.query_row(
            "SELECT document_id, page_number FROM knowledge_points WHERE id = ?1",
            params![candidate_kp],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?)),
        )
        .ok()
        .filter(|(d, _)| !d.trim().is_empty())
    };

    if let Some(ref existing_kp) = kp_id_out {
        if let Some((kp_doc, kp_page)) = lookup_kp_doc_page(existing_kp) {
            doc_id_out = Some(kp_doc);
            if page_num_out.is_none() {
                page_num_out = kp_page;
            }
        }
    }
    if doc_id_out.is_none() {
        doc_id_out = lesson_doc_id.clone();
    }

    if let Some(ref card_in) = step.card {
        let card_id = card_in
            .id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{}_{idx_salt}", generate_id("ccard")));
        let candidate_kp_id = card_in
            .knowledge_point_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| kp_id_out.clone());
        let mut doc_id = card_in
            .document_id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| doc_id_out.clone())
            .or_else(|| lesson_doc_id.clone());
        let mut page_num = card_in.page_number.or(page_num_out).unwrap_or(1);

        // 1) If candidate_kp_id exists in knowledge_points, bind authoritative document_id (and fallback page)
        let mut resolved_kp_id: Option<String> = None;
        if let Some(ref cand) = candidate_kp_id {
            if let Some((kp_doc, kp_page)) = lookup_kp_doc_page(cand) {
                resolved_kp_id = Some(cand.clone());
                doc_id = Some(kp_doc);
                if card_in.page_number.is_none() && page_num_out.is_none() {
                    if let Some(p) = kp_page {
                        page_num = p;
                    }
                }
            }
        }
        // 2) If KP is missing or not in knowledge_points, try matching an active KP on (doc_id, page_num)
        if resolved_kp_id.is_none() {
            if let Some(ref d) = doc_id {
                if let Ok(found_kp) = tx.query_row(
                    "SELECT id FROM knowledge_points
                     WHERE document_id = ?1 AND page_number = ?2 AND status != 'ignored'
                     ORDER BY CASE priority_tier WHEN 'S' THEN 0 WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C' THEN 3 ELSE 4 END, id
                     LIMIT 1",
                    params![d, page_num],
                    |r| r.get::<_, String>(0),
                ) {
                    resolved_kp_id = Some(found_kp);
                }
            }
        }
        let kp_id = resolved_kp_id
            .or(candidate_kp_id)
            .unwrap_or_else(|| format!("{}_{idx_salt}", generate_id("kp")));
        let source_title = card_in
            .source_title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Curriculum".to_string());
        let options_json = card_in
            .options
            .as_ref()
            .map(|opts| serde_json::to_string(opts).unwrap_or_default());
        let explanation = card_in.explanation.clone().unwrap_or_default();
        let speech_q = card_in
            .speech_question
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| card_in.question.clone());
        let speech_a = card_in.speech_answer.clone().unwrap_or_default();
        let importance = card_in.importance.unwrap_or(if step_type == "boss_card" { 3 } else { 2 }).clamp(1, 3);
        let card_tier = normalize_tier(
            card_in.cognitive_tier.as_deref().or(Some(&tier)),
            &step_type,
        );
        let locked_int = if locked { 1 } else { 0 };

        tx.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, document_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at, importance,
                lesson_id, cognitive_tier, curriculum_locked, curriculum_retired, step_order
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?15, ?16, ?17, ?18, ?19, 0, ?20)
            ON CONFLICT(id) DO UPDATE SET
                knowledge_point_id = excluded.knowledge_point_id,
                document_id = excluded.document_id,
                page_number = excluded.page_number,
                question = excluded.question,
                cloze_answer = excluded.cloze_answer,
                options_json = excluded.options_json,
                correct_option_index = excluded.correct_option_index,
                explanation = excluded.explanation,
                speech_question = excluded.speech_question,
                speech_answer = excluded.speech_answer,
                lesson_id = excluded.lesson_id,
                cognitive_tier = excluded.cognitive_tier,
                step_order = excluded.step_order",
            params![
                &card_id,
                &kp_id,
                deck_id,
                &doc_id,
                &card_in.card_type,
                page_num,
                &source_title,
                &card_in.question,
                &card_in.cloze_answer,
                &options_json,
                &card_in.correct_option_index,
                &explanation,
                &speech_q,
                &speech_a,
                now,
                importance,
                lesson_id,
                &card_tier,
                locked_int,
                order_index
            ],
        )
        .map_err(|e| format!("Failed inserting curriculum card: {e}"))?;

        card_id_out = Some(card_id);
        kp_id_out = Some(kp_id);
        doc_id_out = doc_id;
        page_num_out = Some(page_num);
    }

    let micro_options_json = step
        .micro_options
        .as_ref()
        .map(|opts| serde_json::to_string(opts).unwrap_or_default());
    let grounding_mode = step
        .grounding_mode
        .as_deref()
        .filter(|s| *s == "courseware_grounded" || *s == "topic")
        .unwrap_or("topic");

    tx.execute(
        "INSERT INTO curriculum_steps (
            id, lesson_id, deck_id, order_index, step_type, cognitive_tier, grounding_mode,
            title, hook, analogy, micro_prompt, micro_options_json, micro_answer_idx, micro_bridge,
            body_markdown, worked_example, key_takeaway, speech_script,
            card_id, knowledge_point_id, document_id, page_number, completed, completed_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 0, NULL)",
        params![
            &step_id,
            lesson_id,
            deck_id,
            order_index,
            &step_type,
            &tier,
            grounding_mode,
            step.title.as_deref().unwrap_or(""),
            step.hook.as_deref().unwrap_or(""),
            step.analogy.as_deref().unwrap_or(""),
            step.micro_prompt.as_deref().unwrap_or(""),
            &micro_options_json,
            &step.micro_answer_idx,
            step.micro_bridge.as_deref().unwrap_or(""),
            step.body_markdown.as_deref().unwrap_or(""),
            step.worked_example.as_deref().unwrap_or(""),
            step.key_takeaway.as_deref().unwrap_or(""),
            step.speech_script.as_deref().unwrap_or(""),
            &card_id_out,
            &kp_id_out,
            &doc_id_out,
            &page_num_out,
        ],
    )
    .map_err(|e| format!("Failed inserting curriculum step: {e}"))?;

    Ok(step_id)
}

fn load_lesson_steps_inner(
    conn: &Connection,
    lesson_id: &str,
) -> Result<Vec<CurriculumStepRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT
                id, lesson_id, deck_id, order_index, step_type, cognitive_tier, grounding_mode,
                title, hook, analogy, micro_prompt, micro_options_json, micro_answer_idx, micro_bridge,
                body_markdown, worked_example, key_takeaway, speech_script,
                card_id, knowledge_point_id, document_id, page_number, completed, completed_at
             FROM curriculum_steps
             WHERE lesson_id = ?1
             ORDER BY order_index ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![lesson_id], |r| {
            let micro_options_json: Option<String> = r.get(11)?;
            let micro_options = micro_options_json
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok());
            Ok(CurriculumStepRecord {
                id: r.get(0)?,
                lesson_id: r.get(1)?,
                deck_id: r.get(2)?,
                order_index: r.get(3)?,
                step_type: r.get(4)?,
                cognitive_tier: r.get(5)?,
                grounding_mode: r.get(6)?,
                title: r.get(7)?,
                hook: r.get(8)?,
                analogy: r.get(9)?,
                micro_prompt: r.get(10)?,
                micro_options,
                micro_answer_idx: r.get(12)?,
                micro_bridge: r.get(13)?,
                body_markdown: r.get(14)?,
                worked_example: r.get(15)?,
                key_takeaway: r.get(16)?,
                speech_script: r.get(17)?,
                card_id: r.get(18)?,
                knowledge_point_id: r.get(19)?,
                document_id: r.get(20)?,
                page_number: r.get(21)?,
                completed: r.get::<_, i64>(22)? != 0,
                completed_at: r.get(23)?,
                card: None,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut steps = Vec::new();
    for item in rows {
        steps.push(item.map_err(|e| e.to_string())?);
    }

    let mut cards_by_id: HashMap<String, CardRecord> = HashMap::new();
    {
        let mut c_stmt = conn
            .prepare(&format!(
                "SELECT {CARD_SELECT_COLS} FROM cards WHERE lesson_id = ?1"
            ))
            .map_err(|e| e.to_string())?;
        let c_rows = c_stmt
            .query_map(params![lesson_id], row_to_card)
            .map_err(|e| e.to_string())?;
        for card_res in c_rows {
            let c = card_res.map_err(|e| e.to_string())?;
            cards_by_id.insert(c.id.clone(), c);
        }
    }

    for step in &mut steps {
        if let Some(ref cid) = step.card_id {
            if let Some(c) = cards_by_id.get(cid) {
                step.card = Some(c.clone());
            } else if let Ok(c) = conn.query_row(
                &format!("SELECT {CARD_SELECT_COLS} FROM cards WHERE id = ?1"),
                params![cid],
                row_to_card,
            ) {
                step.card = Some(c);
            }
        }
    }

    Ok(steps)
}

pub fn get_curriculum_overview_inner(
    conn: &Connection,
    deck_id: &str,
) -> Result<CurriculumOverview, String> {
    let (learning_mode, curriculum_meta_json): (String, String) = conn
        .query_row(
            "SELECT COALESCE(learning_mode, 'review'), COALESCE(curriculum_meta_json, '{}')
             FROM decks WHERE id = ?1",
            params![deck_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!("Deck not found ({deck_id}): {e}"))?;

    let mut mod_stmt = conn
        .prepare(
            "SELECT id, deck_id, title, description, order_index, created_at
             FROM curriculum_modules
             WHERE deck_id = ?1
             ORDER BY order_index ASC",
        )
        .map_err(|e| e.to_string())?;
    let mod_rows = mod_stmt
        .query_map(params![deck_id], |r| {
            Ok(CurriculumModuleRecord {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                title: r.get(2)?,
                description: r.get(3)?,
                order_index: r.get(4)?,
                created_at: r.get(5)?,
                lessons: Vec::new(),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut modules: Vec<CurriculumModuleRecord> = Vec::new();
    let mut mod_idx_by_id: HashMap<String, usize> = HashMap::new();
    for m in mod_rows {
        let rec = m.map_err(|e| e.to_string())?;
        mod_idx_by_id.insert(rec.id.clone(), modules.len());
        modules.push(rec);
    }

    let mut lesson_stmt = conn
        .prepare(
            "SELECT
                l.id, l.deck_id, l.module_id, l.title, l.subtitle, l.order_index,
                l.prerequisite_lesson_id, l.lesson_kind, l.generation_status, l.status,
                l.estimated_minutes, l.document_id, l.page_start, l.page_end,
                l.completed_at, l.created_at,
                (SELECT COUNT(*) FROM curriculum_steps s WHERE s.lesson_id = l.id) AS step_count,
                (SELECT COUNT(*) FROM curriculum_steps s WHERE s.lesson_id = l.id AND s.completed = 1) AS completed_step_count,
                (SELECT COUNT(*) FROM cards c WHERE c.lesson_id = l.id AND c.suspended = 0) AS card_count
             FROM curriculum_lessons l
             WHERE l.deck_id = ?1
             ORDER BY l.order_index ASC",
        )
        .map_err(|e| e.to_string())?;

    let lesson_rows = lesson_stmt
        .query_map(params![deck_id], |r| {
            Ok(CurriculumLessonRecord {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                module_id: r.get(2)?,
                title: r.get(3)?,
                subtitle: r.get(4)?,
                order_index: r.get(5)?,
                prerequisite_lesson_id: r.get(6)?,
                lesson_kind: r.get(7)?,
                generation_status: r.get(8)?,
                status: r.get(9)?,
                estimated_minutes: r.get(10)?,
                document_id: r.get(11)?,
                page_start: r.get(12)?,
                page_end: r.get(13)?,
                completed_at: r.get(14)?,
                created_at: r.get(15)?,
                step_count: r.get(16)?,
                completed_step_count: r.get(17)?,
                card_count: r.get(18)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut total_lessons = 0i64;
    let mut completed_lessons = 0i64;
    for l_res in lesson_rows {
        let lesson = l_res.map_err(|e| e.to_string())?;
        total_lessons += 1;
        if lesson.status == "completed" {
            completed_lessons += 1;
        }
        if let Some(&idx) = mod_idx_by_id.get(&lesson.module_id) {
            modules[idx].lessons.push(lesson);
        }
    }

    let (unlocked_cards, total_curriculum_cards, retired_cards): (i64, i64, i64) = conn
        .query_row(
            "SELECT
                SUM(CASE WHEN suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0 THEN 1 ELSE 0 END),
                SUM(CASE WHEN suspended = 0 AND lesson_id IS NOT NULL THEN 1 ELSE 0 END),
                SUM(CASE WHEN suspended = 0 AND curriculum_retired = 1 THEN 1 ELSE 0 END)
             FROM cards
             WHERE deck_id = ?1",
            params![deck_id],
            |r| {
                Ok((
                    r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                    r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                    r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                ))
            },
        )
        .unwrap_or((0, 0, 0));

    Ok(CurriculumOverview {
        deck_id: deck_id.to_string(),
        learning_mode,
        curriculum_meta_json,
        modules,
        total_lessons,
        completed_lessons,
        unlocked_cards,
        total_curriculum_cards,
        retired_cards,
    })
}

pub fn get_next_overlay_curriculum_bundles_inner(
    conn: &Connection,
    deck_ids: &[String],
    max_bundles: usize,
) -> Result<Vec<AtomicLearnBundle>, String> {
    let mut target_decks: Vec<String> = {
        let cleaned: Vec<String> = deck_ids
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != "all")
            .collect();
        if cleaned.is_empty() {
            let mut stmt = conn
                .prepare(
                    "SELECT id FROM decks
                     WHERE deck_kind = 'learn' OR learning_mode = 'curriculum'
                     ORDER BY created_at ASC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.filter_map(|r| r.ok()).collect()
        } else {
            let mut explicit_learn_ids: Vec<String> = Vec::new();
            for id in &cleaned {
                let is_learn: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM decks WHERE id = ?1 AND deck_kind = 'learn')",
                        params![id],
                        |r| r.get::<_, i64>(0),
                    )
                    .map_err(|e| e.to_string())?
                    != 0;
                if is_learn && !explicit_learn_ids.contains(id) {
                    explicit_learn_ids.push(id.clone());
                }
            }

            if !explicit_learn_ids.is_empty() {
                explicit_learn_ids
            } else {
                // Fallback: resolve review deck IDs or course IDs to sibling learn decks
                let mut course_ids: Vec<String> = Vec::new();
                for id in &cleaned {
                    let row_course: Option<String> = conn
                        .query_row(
                            "SELECT COALESCE(course_id, '') FROM decks WHERE id = ?1",
                            params![id],
                            |r| r.get(0),
                        )
                        .optional()
                        .map_err(|e| e.to_string())?;
                    let resolved_course = match row_course {
                        Some(cid) if !cid.trim().is_empty() => cid,
                        Some(_) => continue,
                        None => id.clone(),
                    };
                    if !course_ids.contains(&resolved_course) {
                        course_ids.push(resolved_course);
                    }
                }

                let mut fallback_learn_ids: Vec<String> = Vec::new();
                if !course_ids.is_empty() {
                    let mut stmt = conn
                        .prepare(
                            "SELECT id FROM decks
                             WHERE course_id = ?1 AND deck_kind = 'learn'
                             ORDER BY created_at ASC",
                        )
                        .map_err(|e| e.to_string())?;
                    for cid in &course_ids {
                        let rows = stmt
                            .query_map(params![cid], |r| r.get::<_, String>(0))
                            .map_err(|e| e.to_string())?;
                        for lid in rows.filter_map(|r| r.ok()) {
                            if !fallback_learn_ids.contains(&lid) {
                                fallback_learn_ids.push(lid);
                            }
                        }
                    }
                }
                fallback_learn_ids
            }
        }
    };
    // Keep deduplicated preserving order
    {
        let mut seen = std::collections::HashSet::new();
        target_decks.retain(|id| seen.insert(id.clone()));
    }

    let limit = max_bundles.clamp(1, 20);
    let mut bundles: Vec<AtomicLearnBundle> = Vec::new();

    for d_id in target_decks {
        if bundles.len() >= limit {
            break;
        }
        // Pick active in_progress lesson first, otherwise first available ready lesson
        let active_lesson: Option<(String, String, String, String, String)> = conn
            .query_row(
                "SELECT l.id, l.title, l.lesson_kind, m.id, m.title
                 FROM curriculum_lessons l
                 JOIN curriculum_modules m ON m.id = l.module_id
                 WHERE l.deck_id = ?1
                   AND l.generation_status = 'ready'
                   AND l.status IN ('in_progress', 'available')
                 ORDER BY
                   CASE WHEN l.status = 'in_progress' THEN 0 ELSE 1 END ASC,
                   m.order_index ASC,
                   l.order_index ASC
                 LIMIT 1",
                params![&d_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((lesson_id, lesson_title, lesson_kind, module_id, module_title)) = active_lesson
        else {
            continue;
        };

        let all_steps = load_lesson_steps_inner(conn, &lesson_id)?;
        let total_steps = all_steps.len() as i64;
        let completed_steps = all_steps.iter().filter(|s| s.completed).count() as i64;
        let remaining: Vec<CurriculumStepRecord> =
            all_steps.into_iter().filter(|s| !s.completed).collect();
        if remaining.is_empty() {
            continue;
        }

        // Partition remaining steps into AtomicLearnBundles:
        // A `teach`/`rescue_teach` starts a new bundle and absorbs subsequent `check_card`/`boss_card` steps
        // until the next `teach`/`rescue_teach`.
        let mut current_group: Vec<CurriculumStepRecord> = Vec::new();
        for step in remaining {
            let is_teach = step.step_type == "teach" || step.step_type == "rescue_teach";
            if is_teach && !current_group.is_empty() {
                bundles.push(AtomicLearnBundle {
                    deck_id: d_id.clone(),
                    module_id: module_id.clone(),
                    module_title: module_title.clone(),
                    lesson_id: lesson_id.clone(),
                    lesson_title: lesson_title.clone(),
                    lesson_kind: lesson_kind.clone(),
                    lesson_step_total: total_steps,
                    lesson_step_completed: completed_steps,
                    steps: std::mem::take(&mut current_group),
                });
                if bundles.len() >= limit {
                    break;
                }
            }
            current_group.push(step);
        }
        if !current_group.is_empty() && bundles.len() < limit {
            bundles.push(AtomicLearnBundle {
                deck_id: d_id.clone(),
                module_id,
                module_title,
                lesson_id,
                lesson_title,
                lesson_kind,
                lesson_step_total: total_steps,
                lesson_step_completed: completed_steps,
                steps: current_group,
            });
        }
    }

    Ok(bundles)
}

fn merge_curriculum_meta_json(existing_raw: &str, incoming_raw: &str) -> String {
    let mut base = serde_json::from_str::<serde_json::Value>(existing_raw)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let incoming = serde_json::from_str::<serde_json::Value>(incoming_raw)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    for (k, v) in incoming {
        if k == "lessonKpMap" {
            if let (Some(existing_map), Some(new_map)) = (
                base.get_mut("lessonKpMap").and_then(|m| m.as_object_mut()),
                v.as_object(),
            ) {
                for (lk, lv) in new_map {
                    existing_map.insert(lk.clone(), lv.clone());
                }
                continue;
            }
        }
        base.insert(k, v);
    }

    serde_json::Value::Object(base).to_string()
}

pub fn save_curriculum_outline_inner(
    conn: &mut Connection,
    deck_id: &str,
    meta_json: &str,
    modules: &[OutlineModuleInput],
    append: bool,
) -> Result<CurriculumOverview, String> {
    let target_deck_id = ensure_course_learn_deck_inner(conn, deck_id)?;
    let deck_id = target_deck_id.as_str();
    let now = Utc::now().to_rfc3339();
    let existing_meta_raw: String = conn
        .query_row(
            "SELECT COALESCE(curriculum_meta_json, '{}') FROM decks WHERE id = ?1",
            params![deck_id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let (start_mod_order, mut global_lesson_order, mut prev_lesson_id, mut prev_lesson_completed) =
        if append {
            let max_mod: Option<i64> = tx
                .query_row(
                    "SELECT MAX(order_index) FROM curriculum_modules WHERE deck_id = ?1",
                    params![deck_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .flatten();
            let max_les: Option<i64> = tx
                .query_row(
                    "SELECT MAX(order_index) FROM curriculum_lessons WHERE deck_id = ?1",
                    params![deck_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .flatten();
            let last_lesson: Option<(String, String)> = tx
                .query_row(
                    "SELECT id, status FROM curriculum_lessons
                     WHERE deck_id = ?1
                     ORDER BY order_index DESC
                     LIMIT 1",
                    params![deck_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            let (prev_id, prev_done) = match last_lesson {
                Some((id, st)) => (Some(id), st == "completed"),
                None => (None, true),
            };
            (
                max_mod.map(|v| v + 1).unwrap_or(0),
                max_les.map(|v| v + 1).unwrap_or(0),
                prev_id,
                prev_done,
            )
        } else {
            // Remove existing curriculum tree & curriculum-only cards for this deck before saving new outline
            tx.execute(
                "DELETE FROM cards WHERE deck_id = ?1 AND lesson_id IS NOT NULL",
                params![deck_id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM curriculum_modules WHERE deck_id = ?1",
                params![deck_id],
            )
            .map_err(|e| e.to_string())?;
            (0, 0, None, true)
        };

    let merged_meta = if append {
        merge_curriculum_meta_json(&existing_meta_raw, meta_json)
    } else {
        meta_json.to_string()
    };

    tx.execute(
        "UPDATE decks SET learning_mode = 'curriculum', curriculum_meta_json = ?1 WHERE id = ?2",
        params![&merged_meta, deck_id],
    )
    .map_err(|e| e.to_string())?;

    let mut lesson_id_remap: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();

    for (m_idx, module_in) in modules.iter().enumerate() {
        let candidate_mod_id = module_in
            .id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{}_{m_idx}", generate_id("mod")));
        let mod_exists: bool = tx
            .query_row(
                "SELECT 1 FROM curriculum_modules WHERE id = ?1",
                params![&candidate_mod_id],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false);
        let mod_id = if mod_exists {
            format!("{}_{m_idx}", generate_id("mod"))
        } else {
            candidate_mod_id
        };
        tx.execute(
            "INSERT INTO curriculum_modules (id, deck_id, title, description, order_index, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &mod_id,
                deck_id,
                &module_in.title,
                module_in.description.as_deref().unwrap_or(""),
                start_mod_order + (m_idx as i64),
                &now
            ],
        )
        .map_err(|e| e.to_string())?;

        for (l_idx, lesson_in) in module_in.lessons.iter().enumerate() {
            let candidate_lesson_id = lesson_in
                .id
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("{}_{m_idx}_{l_idx}", generate_id("lesson")));
            let lesson_exists: bool = tx
                .query_row(
                    "SELECT 1 FROM curriculum_lessons WHERE id = ?1",
                    params![&candidate_lesson_id],
                    |_| Ok(true),
                )
                .optional()
                .unwrap_or(None)
                .unwrap_or(false);
            let lesson_id = if lesson_exists {
                let fresh = format!("{}_{m_idx}_{l_idx}", generate_id("lesson"));
                lesson_id_remap.insert(candidate_lesson_id, fresh.clone());
                fresh
            } else {
                candidate_lesson_id
            };
            let status = if prev_lesson_id.is_none() || prev_lesson_completed {
                "available"
            } else {
                "locked"
            };
            let kind = lesson_in
                .lesson_kind
                .as_deref()
                .filter(|s| *s == "standard" || *s == "module_synthesis")
                .unwrap_or("standard");

            tx.execute(
                "INSERT INTO curriculum_lessons (
                    id, deck_id, module_id, title, subtitle, order_index,
                    prerequisite_lesson_id, lesson_kind, generation_status, status,
                    estimated_minutes, document_id, page_start, page_end, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'outline_only', ?9, ?10, ?11, ?12, ?13, ?14)",
                params![
                    &lesson_id,
                    deck_id,
                    &mod_id,
                    &lesson_in.title,
                    lesson_in.subtitle.as_deref().unwrap_or(""),
                    global_lesson_order,
                    &prev_lesson_id,
                    kind,
                    status,
                    lesson_in.estimated_minutes.unwrap_or(5).max(1),
                    &lesson_in.document_id,
                    &lesson_in.page_start,
                    &lesson_in.page_end,
                    &now
                ],
            )
            .map_err(|e| e.to_string())?;

            prev_lesson_id = Some(lesson_id);
            prev_lesson_completed = false;
            global_lesson_order += 1;
        }
    }

    // If any colliding lesson IDs were remapped, rewrite their keys inside decks.curriculum_meta_json.lessonKpMap
    if !lesson_id_remap.is_empty() {
        if let Ok(mut meta_val) = serde_json::from_str::<serde_json::Value>(&merged_meta) {
            if let Some(kp_map) = meta_val
                .get_mut("lessonKpMap")
                .and_then(|v| v.as_object_mut())
            {
                let mut additions: Vec<(String, serde_json::Value)> = Vec::new();
                for (old_id, new_id) in &lesson_id_remap {
                    if let Some(val) = kp_map.get(old_id).cloned() {
                        additions.push((new_id.clone(), val));
                    }
                }
                for (new_id, val) in additions {
                    kp_map.insert(new_id, val);
                }
                if let Ok(updated_meta) = serde_json::to_string(&meta_val) {
                    let _ = tx.execute(
                        "UPDATE decks SET curriculum_meta_json = ?1 WHERE id = ?2",
                        params![&updated_meta, deck_id],
                    );
                }
            }
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    get_curriculum_overview_inner(conn, deck_id)
}

pub fn delete_curriculum_module_inner(
    conn: &mut Connection,
    module_id: &str,
) -> Result<CurriculumOverview, String> {
    let deck_id: String = conn
        .query_row(
            "SELECT deck_id FROM curriculum_modules WHERE id = ?1",
            params![module_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Module not found ({module_id}): {e}"))?;

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let min_max: Option<(i64, i64)> = tx
        .query_row(
            "SELECT MIN(order_index), MAX(order_index) FROM curriculum_lessons WHERE module_id = ?1",
            params![module_id],
            |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .and_then(|(a, b)| a.zip(b));

    if let Some((min_ord, max_ord)) = min_max {
        let prev_lesson: Option<(String, String)> = tx
            .query_row(
                "SELECT id, status FROM curriculum_lessons
                 WHERE deck_id = ?1 AND order_index < ?2
                 ORDER BY order_index DESC LIMIT 1",
                params![&deck_id, min_ord],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let next_lesson_id: Option<String> = tx
            .query_row(
                "SELECT id FROM curriculum_lessons
                 WHERE deck_id = ?1 AND order_index > ?2
                 ORDER BY order_index ASC LIMIT 1",
                params![&deck_id, max_ord],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(ref next_id) = next_lesson_id {
            let (prev_id, prev_done) = match prev_lesson {
                Some((pid, pst)) => (Some(pid), pst == "completed"),
                None => (None, true),
            };
            tx.execute(
                "UPDATE curriculum_lessons
                 SET prerequisite_lesson_id = ?1,
                     status = CASE WHEN ?2 = 1 AND status = 'locked' THEN 'available' ELSE status END
                 WHERE id = ?3",
                params![&prev_id, if prev_done { 1 } else { 0 }, next_id],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    tx.execute(
        "DELETE FROM cards WHERE lesson_id IN (SELECT id FROM curriculum_lessons WHERE module_id = ?1)",
        params![module_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM curriculum_modules WHERE id = ?1",
        params![module_id],
    )
    .map_err(|e| e.to_string())?;

    let remaining_mods: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM curriculum_modules WHERE deck_id = ?1",
            params![&deck_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if remaining_mods == 0 {
        tx.execute(
            "UPDATE decks SET learning_mode = 'review' WHERE id = ?1",
            params![&deck_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    get_curriculum_overview_inner(conn, &deck_id)
}

pub fn delete_curriculum_course_inner(
    conn: &mut Connection,
    deck_id: &str,
    _keep_graduated_cards: bool,
) -> Result<(), String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let deck_info: Option<(String, String)> = tx
        .query_row(
            "SELECT COALESCE(deck_kind, 'review'), COALESCE(course_id, '') FROM decks WHERE id = ?1",
            params![deck_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let (target_learn_id, course_id): (Option<String>, String) = match deck_info {
        Some((kind, cid)) if kind == "learn" => (Some(deck_id.to_string()), cid),
        Some((_, cid)) => {
            let sibling_learn = if !cid.trim().is_empty() {
                tx.query_row(
                    "SELECT id FROM decks WHERE course_id = ?1 AND deck_kind = 'learn' LIMIT 1",
                    params![&cid],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
            } else {
                None
            };
            (sibling_learn, cid)
        }
        None => {
            let course_exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM courses WHERE id = ?1)",
                    params![deck_id],
                    |r| r.get::<_, i64>(0),
                )
                .map_err(|e| e.to_string())?
                != 0;
            if !course_exists {
                return Err(format!("Deck not found ({deck_id})"));
            }
            let learn_id = tx
                .query_row(
                    "SELECT id FROM decks WHERE course_id = ?1 AND deck_kind = 'learn' LIMIT 1",
                    params![deck_id],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            (learn_id, deck_id.to_string())
        }
    };

    let Some(learn_deck_id) = target_learn_id else {
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(());
    };

    // Preserve documents/KPs if any happened to reference the learn deck by reassigning to sibling review deck
    if !course_id.trim().is_empty() {
        if let Some(sibling_review_id) = tx
            .query_row(
                "SELECT id FROM decks WHERE course_id = ?1 AND COALESCE(deck_kind, 'review') = 'review' LIMIT 1",
                params![&course_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
        {
            if table_exists(&tx, "documents") {
                tx.execute(
                    "UPDATE documents SET deck_id = ?1 WHERE deck_id = ?2",
                    params![&sibling_review_id, &learn_deck_id],
                )
                .map_err(|e| e.to_string())?;
            }
            if table_exists(&tx, "knowledge_points") {
                tx.execute(
                    "UPDATE knowledge_points SET deck_id = ?1 WHERE deck_id = ?2",
                    params![&sibling_review_id, &learn_deck_id],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }

    tx.execute(
        "DELETE FROM curriculum_steps
         WHERE lesson_id IN (SELECT id FROM curriculum_lessons WHERE deck_id = ?1)
            OR deck_id = ?1",
        params![&learn_deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM curriculum_lessons WHERE deck_id = ?1",
        params![&learn_deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM curriculum_modules WHERE deck_id = ?1",
        params![&learn_deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM cards WHERE deck_id = ?1",
        params![&learn_deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM decks WHERE id = ?1",
        params![&learn_deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn save_lesson_generated_content_inner(
    conn: &mut Connection,
    lesson_id: &str,
    steps: &[SaveStepInput],
) -> Result<Vec<CurriculumStepRecord>, String> {
    let now = Utc::now().to_rfc3339();
    let (deck_id, lesson_status): (String, String) = conn
        .query_row(
            "SELECT deck_id, status FROM curriculum_lessons WHERE id = ?1",
            params![lesson_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| format!("Lesson not found ({lesson_id}): {e}"))?;

    let cards_locked = lesson_status != "completed";

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    // Replace existing steps and unreviewed lesson cards for idempotency
    tx.execute(
        "DELETE FROM curriculum_steps WHERE lesson_id = ?1",
        params![lesson_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM cards WHERE lesson_id = ?1 AND reps = 0",
        params![lesson_id],
    )
    .map_err(|e| e.to_string())?;

    for (idx, step) in steps.iter().enumerate() {
        insert_step_with_optional_card(
            &tx,
            &deck_id,
            lesson_id,
            idx as i64,
            step,
            idx,
            &now,
            cards_locked,
        )?;
    }

    tx.execute(
        "UPDATE curriculum_lessons SET generation_status = 'ready' WHERE id = ?1",
        params![lesson_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE decks SET learning_mode = 'curriculum' WHERE id = ?1",
        params![&deck_id],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    load_lesson_steps_inner(conn, lesson_id)
}

pub fn import_curriculum_tree_inner(
    conn: &mut Connection,
    deck_id: &str,
    tree: &ImportCurriculumTreeInput,
) -> Result<CurriculumOverview, String> {
    let target_deck_id = ensure_course_learn_deck_inner(conn, deck_id)?;
    let deck_id = target_deck_id.as_str();
    let now = Utc::now().to_rfc3339();
    let meta_json = tree.meta_json.as_deref().unwrap_or("{}");
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM cards WHERE deck_id = ?1 AND lesson_id IS NOT NULL",
        params![deck_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM curriculum_modules WHERE deck_id = ?1",
        params![deck_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE decks SET learning_mode = 'curriculum', curriculum_meta_json = ?1 WHERE id = ?2",
        params![meta_json, deck_id],
    )
    .map_err(|e| e.to_string())?;

    let mut prev_lesson_id: Option<String> = None;
    let mut global_lesson_order = 0i64;
    let mut salt_counter = 0usize;

    for (m_idx, module_in) in tree.modules.iter().enumerate() {
        let candidate_mod_id = module_in
            .id
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("{}_{m_idx}", generate_id("mod")));
        let mod_exists: bool = tx
            .query_row(
                "SELECT 1 FROM curriculum_modules WHERE id = ?1",
                params![&candidate_mod_id],
                |_| Ok(true),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(false);
        let mod_id = if mod_exists {
            format!("{}_{m_idx}", generate_id("mod"))
        } else {
            candidate_mod_id
        };
        tx.execute(
            "INSERT INTO curriculum_modules (id, deck_id, title, description, order_index, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                &mod_id,
                deck_id,
                &module_in.title,
                module_in.description.as_deref().unwrap_or(""),
                m_idx as i64,
                &now
            ],
        )
        .map_err(|e| e.to_string())?;

        for (l_idx, lesson_in) in module_in.lessons.iter().enumerate() {
            let candidate_lesson_id = lesson_in
                .id
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("{}_{m_idx}_{l_idx}", generate_id("lesson")));
            let lesson_exists: bool = tx
                .query_row(
                    "SELECT 1 FROM curriculum_lessons WHERE id = ?1",
                    params![&candidate_lesson_id],
                    |_| Ok(true),
                )
                .optional()
                .unwrap_or(None)
                .unwrap_or(false);
            let lesson_id = if lesson_exists {
                format!("{}_{m_idx}_{l_idx}", generate_id("lesson"))
            } else {
                candidate_lesson_id
            };
            let status = if prev_lesson_id.is_none() {
                "available"
            } else {
                "locked"
            };
            let kind = lesson_in
                .lesson_kind
                .as_deref()
                .filter(|s| *s == "standard" || *s == "module_synthesis")
                .unwrap_or("standard");
            let gen_status = if lesson_in.steps.is_empty() {
                "outline_only"
            } else {
                "ready"
            };

            tx.execute(
                "INSERT INTO curriculum_lessons (
                    id, deck_id, module_id, title, subtitle, order_index,
                    prerequisite_lesson_id, lesson_kind, generation_status, status,
                    estimated_minutes, document_id, page_start, page_end, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    &lesson_id,
                    deck_id,
                    &mod_id,
                    &lesson_in.title,
                    lesson_in.subtitle.as_deref().unwrap_or(""),
                    global_lesson_order,
                    &prev_lesson_id,
                    kind,
                    gen_status,
                    status,
                    lesson_in.estimated_minutes.unwrap_or(5).max(1),
                    &lesson_in.document_id,
                    &lesson_in.page_start,
                    &lesson_in.page_end,
                    &now
                ],
            )
            .map_err(|e| e.to_string())?;

            for (s_idx, step) in lesson_in.steps.iter().enumerate() {
                salt_counter += 1;
                insert_step_with_optional_card(
                    &tx,
                    deck_id,
                    &lesson_id,
                    s_idx as i64,
                    step,
                    salt_counter,
                    &now,
                    true,
                )?;
            }

            prev_lesson_id = Some(lesson_id);
            global_lesson_order += 1;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    get_curriculum_overview_inner(conn, deck_id)
}

pub fn insert_curriculum_rescue_step_inner(
    conn: &mut Connection,
    lesson_id: &str,
    after_order_index: i64,
    step_input: &SaveStepInput,
) -> Result<Vec<CurriculumStepRecord>, String> {
    let now = Utc::now().to_rfc3339();
    let deck_id: String = conn
        .query_row(
            "SELECT deck_id FROM curriculum_lessons WHERE id = ?1",
            params![lesson_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Lesson not found ({lesson_id}): {e}"))?;

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE curriculum_steps
         SET order_index = order_index + 1
         WHERE lesson_id = ?1 AND order_index > ?2",
        params![lesson_id, after_order_index],
    )
    .map_err(|e| e.to_string())?;

    let mut normalized = step_input.clone();
    normalized.step_type = "rescue_teach".to_string();
    insert_step_with_optional_card(
        &tx,
        &deck_id,
        lesson_id,
        after_order_index + 1,
        &normalized,
        (after_order_index.max(0) as usize) + 1,
        &now,
        true,
    )?;

    tx.commit().map_err(|e| e.to_string())?;
    load_lesson_steps_inner(conn, lesson_id)
}

pub fn complete_curriculum_step_inner(conn: &mut Connection, step_id: &str) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let lesson_id: String = conn
        .query_row(
            "SELECT lesson_id FROM curriculum_steps WHERE id = ?1",
            params![step_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Step not found ({step_id}): {e}"))?;

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE curriculum_steps SET completed = 1, completed_at = COALESCE(completed_at, ?1) WHERE id = ?2",
        params![&now, step_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE curriculum_lessons SET status = 'in_progress'
         WHERE id = ?1 AND status = 'available'",
        params![&lesson_id],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn complete_curriculum_lesson_inner(
    conn: &mut Connection,
    lesson_id: &str,
    retried_card_ids: &[String],
) -> Result<LessonCompletionResult, String> {
    let now_dt = Utc::now();
    let now = now_dt.to_rfc3339();
    let stagger_8h = (now_dt + Duration::hours(8)).to_rfc3339();
    let stagger_4h = (now_dt + Duration::hours(4)).to_rfc3339();
    let retried_set: HashSet<&str> = retried_card_ids.iter().map(|s| s.as_str()).collect();

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE curriculum_steps
         SET completed = 1, completed_at = COALESCE(completed_at, ?1)
         WHERE lesson_id = ?2",
        params![&now, lesson_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE curriculum_lessons
         SET status = 'completed', completed_at = COALESCE(completed_at, ?1)
         WHERE id = ?2",
        params![&now, lesson_id],
    )
    .map_err(|e| e.to_string())?;

    let deck_kind: String = tx
        .query_row(
            "SELECT COALESCE(d.deck_kind, 'review')
             FROM curriculum_lessons l
             JOIN decks d ON d.id = l.deck_id
             WHERE l.id = ?1",
            params![lesson_id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "review".to_string());

    let (retired_count, graduated_count) = if deck_kind == "learn" {
        // Keep 'learn' deck 100% isolated: retire ALL cards in completed lesson so they never enter FSRS due queues
        let retired = tx
            .execute(
                "UPDATE cards
                 SET curriculum_locked = 0, curriculum_retired = 1
                 WHERE lesson_id = ?1",
                params![lesson_id],
            )
            .map_err(|e| e.to_string())? as i64;
        (retired, 0i64)
    } else {
        // 1. Retire C1 foundation checks so they don't clutter daily FSRS due queue or optimizer
        let retired_count = tx
            .execute(
                "UPDATE cards
                 SET curriculum_locked = 0, curriculum_retired = 1
                 WHERE lesson_id = ?1 AND cognitive_tier = 'C1'",
                params![lesson_id],
            )
            .map_err(|e| e.to_string())? as i64;

        // 2. Graduate C2..C5 cards with staggered first due time (8h default, 4h if retried in-lesson)
        let mut grad_rows: Vec<(String, String)> = Vec::new();
        {
            let mut stmt = tx
                .prepare(
                    "SELECT id, due_at FROM cards
                     WHERE lesson_id = ?1 AND cognitive_tier != 'C1'",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![lesson_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for r in rows {
                grad_rows.push(r.map_err(|e| e.to_string())?);
            }
        }

        let mut graduated_count = 0i64;
        for (card_id, current_due) in grad_rows {
            let target_due = if retried_set.contains(card_id.as_str()) {
                if current_due > stagger_4h {
                    current_due
                } else {
                    stagger_4h.clone()
                }
            } else if current_due > stagger_8h {
                current_due
            } else {
                stagger_8h.clone()
            };

            tx.execute(
                "UPDATE cards
                 SET curriculum_locked = 0, curriculum_retired = 0, due_at = ?1
                 WHERE id = ?2",
                params![&target_due, &card_id],
            )
            .map_err(|e| e.to_string())?;
            graduated_count += 1;
        }
        (retired_count, graduated_count)
    };

    // 3. Unlock next dependent lesson
    let next_lesson: Option<(String, String)> = tx
        .query_row(
            "SELECT id, generation_status FROM curriculum_lessons
             WHERE prerequisite_lesson_id = ?1 AND status = 'locked'
             ORDER BY order_index ASC
             LIMIT 1",
            params![lesson_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let (unlocked_lesson_id, unlocked_generation_status) =
        if let Some((next_id, gen_status)) = next_lesson {
            tx.execute(
                "UPDATE curriculum_lessons SET status = 'available' WHERE id = ?1",
                params![&next_id],
            )
            .map_err(|e| e.to_string())?;
            (Some(next_id), Some(gen_status))
        } else {
            (None, None)
        };

    tx.commit().map_err(|e| e.to_string())?;

    Ok(LessonCompletionResult {
        lesson_id: lesson_id.to_string(),
        graduated_count,
        retired_count,
        unlocked_lesson_id,
        unlocked_generation_status,
    })
}

pub fn unlock_curriculum_lesson_inner(
    conn: &mut Connection,
    lesson_id: &str,
    unlock_cards_immediately: bool,
) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    if unlock_cards_immediately {
        let deck_kind: String = tx
            .query_row(
                "SELECT COALESCE(d.deck_kind, 'review')
                 FROM curriculum_lessons l
                 JOIN decks d ON d.id = l.deck_id
                 WHERE l.id = ?1",
                params![lesson_id],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| "review".to_string());
        tx.execute(
            "UPDATE curriculum_lessons
             SET status = 'completed', completed_at = COALESCE(completed_at, ?1)
             WHERE id = ?2",
            params![&now, lesson_id],
        )
        .map_err(|e| e.to_string())?;
        if deck_kind == "learn" {
            tx.execute(
                "UPDATE cards
                 SET curriculum_locked = 0, curriculum_retired = 1
                 WHERE lesson_id = ?1",
                params![lesson_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "UPDATE cards
                 SET curriculum_locked = 0,
                     curriculum_retired = CASE WHEN cognitive_tier = 'C1' THEN 1 ELSE 0 END
                 WHERE lesson_id = ?1",
                params![lesson_id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute(
            "UPDATE curriculum_lessons SET status = 'available'
             WHERE prerequisite_lesson_id = ?1 AND status = 'locked'",
            params![lesson_id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        tx.execute(
            "UPDATE curriculum_lessons SET status = 'available'
             WHERE id = ?1 AND status = 'locked'",
            params![lesson_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn set_deck_learning_mode_inner(
    conn: &mut Connection,
    deck_id: &str,
    learning_mode: &str,
    unlock_all_cards: bool,
) -> Result<(), String> {
    let clean_mode = if learning_mode == "curriculum" {
        "curriculum"
    } else {
        "review"
    };
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE decks SET learning_mode = ?1 WHERE id = ?2",
        params![clean_mode, deck_id],
    )
    .map_err(|e| e.to_string())?;

    if unlock_all_cards {
        tx.execute(
            "UPDATE cards
             SET curriculum_locked = 0, curriculum_retired = 0
             WHERE deck_id = ?1",
            params![deck_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn retrofit_deck_into_curriculum_inner(
    conn: &mut Connection,
    deck_id: &str,
    cards_per_lesson: usize,
) -> Result<CurriculumOverview, String> {
    let batch_size = cards_per_lesson.clamp(3, 8);
    let now = Utc::now().to_rfc3339();

    // Load active deck cards ordered logically by source, page, and creation time
    let mut cards: Vec<CardRecord> = Vec::new();
    {
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {CARD_SELECT_COLS} FROM cards
                 WHERE deck_id = ?1 AND suspended = 0
                 ORDER BY source_title ASC, page_number ASC, importance ASC, created_at ASC, id ASC"
            ))
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![deck_id], row_to_card)
            .map_err(|e| e.to_string())?;
        for r in rows {
            cards.push(r.map_err(|e| e.to_string())?);
        }
    }

    if cards.is_empty() {
        return Err("No active cards in deck to convert into curriculum".to_string());
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM curriculum_modules WHERE deck_id = ?1",
        params![deck_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE decks SET learning_mode = 'curriculum' WHERE id = ?1",
        params![deck_id],
    )
    .map_err(|e| e.to_string())?;

    // Group cards by source_title into modules, then chunk into lessons of `batch_size`
    let mut source_groups: Vec<(String, Vec<CardRecord>)> = Vec::new();
    for card in cards {
        let label = if card.source_title.trim().is_empty() {
            "Core Concepts".to_string()
        } else {
            card.source_title.clone()
        };
        if let Some(last) = source_groups.last_mut() {
            if last.0 == label {
                last.1.push(card);
                continue;
            }
        }
        source_groups.push((label, vec![card]));
    }

    let mut prev_lesson_id: Option<String> = None;
    let mut global_lesson_order = 0i64;
    let mut step_salt = 0usize;

    for (m_idx, (source_name, group_cards)) in source_groups.into_iter().enumerate() {
        let mod_id = format!("{}_{m_idx}", generate_id("mod"));
        tx.execute(
            "INSERT INTO curriculum_modules (id, deck_id, title, description, order_index, created_at)
             VALUES (?1, ?2, ?3, '', ?4, ?5)",
            params![&mod_id, deck_id, &source_name, m_idx as i64, &now],
        )
        .map_err(|e| e.to_string())?;

        for (l_idx, chunk) in group_cards.chunks(batch_size).enumerate() {
            let lesson_id = format!("{}_{m_idx}_{l_idx}", generate_id("lesson"));
            let page_start = chunk.iter().map(|c| c.page_number).min().unwrap_or(1);
            let page_end = chunk.iter().map(|c| c.page_number).max().unwrap_or(page_start);
            let doc_id = chunk.iter().find_map(|c| c.document_id.clone());
            let title = if page_start == page_end {
                format!("{source_name} · P.{page_start} (#{})", l_idx + 1)
            } else {
                format!(
                    "{source_name} · P.{page_start}–{page_end} (#{})",
                    l_idx + 1
                )
            };
            let status = if prev_lesson_id.is_none() {
                "available"
            } else {
                "locked"
            };

            tx.execute(
                "INSERT INTO curriculum_lessons (
                    id, deck_id, module_id, title, subtitle, order_index,
                    prerequisite_lesson_id, lesson_kind, generation_status, status,
                    estimated_minutes, document_id, page_start, page_end, created_at
                ) VALUES (?1, ?2, ?3, ?4, '', ?5, ?6, 'standard', 'ready', ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    &lesson_id,
                    deck_id,
                    &mod_id,
                    &title,
                    global_lesson_order,
                    &prev_lesson_id,
                    status,
                    ((chunk.len() as i64) * 2).clamp(3, 10),
                    &doc_id,
                    page_start,
                    page_end,
                    &now
                ],
            )
            .map_err(|e| e.to_string())?;

            for (s_idx, card) in chunk.iter().enumerate() {
                step_salt += 1;
                let step_id = format!("{}_{step_salt}", generate_id("step"));
                let step_type = if s_idx + 1 == chunk.len() && chunk.len() >= 3 {
                    "boss_card"
                } else {
                    "check_card"
                };
                let tier = if card.cognitive_tier.trim().is_empty() {
                    if step_type == "boss_card" {
                        "C4"
                    } else {
                        "C3"
                    }
                } else {
                    card.cognitive_tier.as_str()
                };

                // Lock cards that haven't been reviewed yet so the learner progresses step-by-step
                let should_lock = if card.reps == 0 { 1 } else { 0 };
                tx.execute(
                    "UPDATE cards
                     SET lesson_id = ?1, step_order = ?2, cognitive_tier = ?3,
                         curriculum_locked = ?4, curriculum_retired = 0
                     WHERE id = ?5",
                    params![&lesson_id, s_idx as i64, tier, should_lock, &card.id],
                )
                .map_err(|e| e.to_string())?;

                tx.execute(
                    "INSERT INTO curriculum_steps (
                        id, lesson_id, deck_id, order_index, step_type, cognitive_tier, grounding_mode,
                        title, card_id, knowledge_point_id, document_id, page_number, completed, completed_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'courseware_grounded', ?7, ?8, ?9, ?10, ?11, 0, NULL)",
                    params![
                        &step_id,
                        &lesson_id,
                        deck_id,
                        s_idx as i64,
                        step_type,
                        tier,
                        format!("{} #{}", source_name, s_idx + 1),
                        &card.id,
                        &card.knowledge_point_id,
                        &card.document_id,
                        card.page_number
                    ],
                )
                .map_err(|e| e.to_string())?;
            }

            prev_lesson_id = Some(lesson_id);
            global_lesson_order += 1;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    get_curriculum_overview_inner(conn, deck_id)
}

#[tauri::command]
pub fn get_curriculum_overview(
    db: State<'_, DbState>,
    deck_id: String,
) -> Result<CurriculumOverview, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_curriculum_overview_inner(&conn, &deck_id)
}

#[tauri::command]
pub fn get_lesson_steps(
    db: State<'_, DbState>,
    lesson_id: String,
) -> Result<Vec<CurriculumStepRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    load_lesson_steps_inner(&conn, &lesson_id)
}

#[tauri::command]
pub fn get_next_overlay_curriculum_bundles(
    db: State<'_, DbState>,
    deck_ids: Vec<String>,
    max_bundles: Option<usize>,
) -> Result<Vec<AtomicLearnBundle>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    get_next_overlay_curriculum_bundles_inner(&conn, &deck_ids, max_bundles.unwrap_or(6))
}

#[tauri::command]
pub fn save_curriculum_outline(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    meta_json: String,
    modules: Vec<OutlineModuleInput>,
    append: Option<bool>,
) -> Result<CurriculumOverview, String> {
    let overview = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        save_curriculum_outline_inner(
            &mut conn,
            &deck_id,
            &meta_json,
            &modules,
            append.unwrap_or(false),
        )?
    };
    emit_data_changed(&app);
    Ok(overview)
}

#[tauri::command]
pub fn delete_curriculum_module(
    app: AppHandle,
    db: State<'_, DbState>,
    module_id: String,
) -> Result<CurriculumOverview, String> {
    let overview = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        delete_curriculum_module_inner(&mut conn, &module_id)?
    };
    emit_data_changed(&app);
    Ok(overview)
}

#[tauri::command]
pub fn delete_curriculum_course(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    keep_graduated_cards: bool,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        delete_curriculum_course_inner(&mut conn, &deck_id, keep_graduated_cards)?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn save_lesson_generated_content(
    app: AppHandle,
    db: State<'_, DbState>,
    lesson_id: String,
    steps: Vec<SaveStepInput>,
) -> Result<Vec<CurriculumStepRecord>, String> {
    let saved = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        save_lesson_generated_content_inner(&mut conn, &lesson_id, &steps)?
    };
    emit_data_changed(&app);
    Ok(saved)
}

#[tauri::command]
pub fn import_curriculum_tree(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    tree: ImportCurriculumTreeInput,
) -> Result<CurriculumOverview, String> {
    let overview = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        import_curriculum_tree_inner(&mut conn, &deck_id, &tree)?
    };
    emit_data_changed(&app);
    Ok(overview)
}

#[tauri::command]
pub fn insert_curriculum_rescue_step(
    app: AppHandle,
    db: State<'_, DbState>,
    lesson_id: String,
    after_order_index: i64,
    step_input: SaveStepInput,
) -> Result<Vec<CurriculumStepRecord>, String> {
    let steps = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        insert_curriculum_rescue_step_inner(&mut conn, &lesson_id, after_order_index, &step_input)?
    };
    emit_data_changed(&app);
    Ok(steps)
}

#[tauri::command]
pub fn complete_curriculum_step(
    app: AppHandle,
    db: State<'_, DbState>,
    step_id: String,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        complete_curriculum_step_inner(&mut conn, &step_id)?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn complete_curriculum_lesson(
    app: AppHandle,
    db: State<'_, DbState>,
    lesson_id: String,
    retried_card_ids: Option<Vec<String>>,
) -> Result<LessonCompletionResult, String> {
    let res = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        complete_curriculum_lesson_inner(
            &mut conn,
            &lesson_id,
            &retried_card_ids.unwrap_or_default(),
        )?
    };
    emit_data_changed(&app);
    Ok(res)
}

#[tauri::command]
pub fn unlock_curriculum_lesson(
    app: AppHandle,
    db: State<'_, DbState>,
    lesson_id: String,
    unlock_cards_immediately: Option<bool>,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        unlock_curriculum_lesson_inner(
            &mut conn,
            &lesson_id,
            unlock_cards_immediately.unwrap_or(false),
        )?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn set_deck_learning_mode(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    learning_mode: String,
    unlock_all_cards: Option<bool>,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        set_deck_learning_mode_inner(
            &mut conn,
            &deck_id,
            &learning_mode,
            unlock_all_cards.unwrap_or(false),
        )?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn retrofit_deck_into_curriculum(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    cards_per_lesson: Option<usize>,
) -> Result<CurriculumOverview, String> {
    let overview = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        retrofit_deck_into_curriculum_inner(&mut conn, &deck_id, cards_per_lesson.unwrap_or(4))?
    };
    emit_data_changed(&app);
    Ok(overview)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        init_schema, list_review_logs_for_optimizer_inner, reset_deck_curriculum_state,
    };

    fn setup_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init_schema succeeds");
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('deck_curr', 'Curr Test', '', '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("insert deck");
        conn
    }

    fn sample_tree() -> ImportCurriculumTreeInput {
        ImportCurriculumTreeInput {
            meta_json: Some(r#"{"track":"intuition","scale":"quick"}"#.to_string()),
            modules: vec![ImportCurriculumModuleInput {
                id: Some("mod_1".to_string()),
                title: "Stage 1".to_string(),
                description: Some("Basics".to_string()),
                lessons: vec![
                    ImportCurriculumLessonInput {
                        id: Some("les_1".to_string()),
                        title: "Lesson 1".to_string(),
                        subtitle: None,
                        lesson_kind: Some("standard".to_string()),
                        estimated_minutes: Some(5),
                        document_id: None,
                        page_start: Some(1),
                        page_end: Some(2),
                        steps: vec![
                            SaveStepInput {
                                id: Some("st_1".to_string()),
                                step_type: "teach".to_string(),
                                cognitive_tier: Some("C1".to_string()),
                                grounding_mode: Some("topic".to_string()),
                                title: Some("Hook".to_string()),
                                hook: Some("Why borrow?".to_string()),
                                analogy: Some("Library book".to_string()),
                                micro_prompt: Some("Two writers?".to_string()),
                                micro_options: Some(vec!["Crash".into(), "Safe".into()]),
                                micro_answer_idx: Some(0),
                                micro_bridge: Some("Yes!".to_string()),
                                body_markdown: Some("Single mut ref rule".to_string()),
                                worked_example: Some("let r = &mut x;".to_string()),
                                key_takeaway: Some("1 mut OR many immut".to_string()),
                                speech_script: Some("Imagine a library book".to_string()),
                                knowledge_point_id: Some("kp_1".to_string()),
                                document_id: None,
                                page_number: Some(1),
                                card: None,
                            },
                            SaveStepInput {
                                id: Some("st_2".to_string()),
                                step_type: "check_card".to_string(),
                                cognitive_tier: Some("C1".to_string()),
                                grounding_mode: Some("topic".to_string()),
                                title: Some("Intuition check".to_string()),
                                hook: None,
                                analogy: None,
                                micro_prompt: None,
                                micro_options: None,
                                micro_answer_idx: None,
                                micro_bridge: None,
                                body_markdown: None,
                                worked_example: None,
                                key_takeaway: None,
                                speech_script: None,
                                knowledge_point_id: Some("kp_1".to_string()),
                                document_id: None,
                                page_number: Some(1),
                                card: Some(UpsertCardInput {
                                    id: Some("card_c1".to_string()),
                                    knowledge_point_id: Some("kp_1".to_string()),
                                    deck_id: "deck_curr".to_string(),
                                    document_id: None,
                                    card_type: "mcq".to_string(),
                                    page_number: Some(1),
                                    source_title: Some("Lesson 1".to_string()),
                                    question: "C1 intuition?".to_string(),
                                    cloze_answer: None,
                                    options: Some(vec!["A".into(), "B".into()]),
                                    correct_option_index: Some(0),
                                    explanation: Some("Exp".to_string()),
                                    speech_question: None,
                                    speech_answer: None,
                                    importance: Some(1),
                                    lesson_id: None,
                                    cognitive_tier: Some("C1".to_string()),
                                    curriculum_locked: None,
                                    curriculum_retired: None,
                                    step_order: None,
                                    vocab_meta_json: None,
                                }),
                            },
                            SaveStepInput {
                                id: Some("st_3".to_string()),
                                step_type: "boss_card".to_string(),
                                cognitive_tier: Some("C3".to_string()),
                                grounding_mode: Some("topic".to_string()),
                                title: Some("Boss check".to_string()),
                                hook: None,
                                analogy: None,
                                micro_prompt: None,
                                micro_options: None,
                                micro_answer_idx: None,
                                micro_bridge: None,
                                body_markdown: None,
                                worked_example: None,
                                key_takeaway: None,
                                speech_script: None,
                                knowledge_point_id: Some("kp_2".to_string()),
                                document_id: None,
                                page_number: Some(2),
                                card: Some(UpsertCardInput {
                                    id: Some("card_c3".to_string()),
                                    knowledge_point_id: Some("kp_2".to_string()),
                                    deck_id: "deck_curr".to_string(),
                                    document_id: None,
                                    card_type: "cloze".to_string(),
                                    page_number: Some(2),
                                    source_title: Some("Lesson 1".to_string()),
                                    question: "Only {{c1::one}} mut ref".to_string(),
                                    cloze_answer: Some("one".to_string()),
                                    options: None,
                                    correct_option_index: None,
                                    explanation: Some("Rule".to_string()),
                                    speech_question: None,
                                    speech_answer: None,
                                    importance: Some(3),
                                    lesson_id: None,
                                    cognitive_tier: Some("C3".to_string()),
                                    curriculum_locked: None,
                                    curriculum_retired: None,
                                    step_order: None,
                                    vocab_meta_json: None,
                                }),
                            },
                        ],
                    },
                    ImportCurriculumLessonInput {
                        id: Some("les_2".to_string()),
                        title: "Synthesis".to_string(),
                        subtitle: None,
                        lesson_kind: Some("module_synthesis".to_string()),
                        estimated_minutes: Some(6),
                        document_id: None,
                        page_start: Some(1),
                        page_end: Some(4),
                        steps: vec![],
                    },
                ],
            }],
        }
    }

    #[test]
    fn test_locked_isolation_graduation_stagger_and_rescue_insert() {
        let mut conn = setup_db();
        // Idempotent re-init
        init_curriculum_tables(&conn).expect("idempotent init");

        let overview =
            import_curriculum_tree_inner(&mut conn, "deck_curr", &sample_tree()).expect("import");
        let learn_deck_id = overview.deck_id.clone();
        assert_ne!(learn_deck_id, "deck_curr");
        assert_eq!(overview.total_lessons, 2);
        assert_eq!(overview.unlocked_cards, 0);
        assert_eq!(overview.total_curriculum_cards, 2);
        assert_eq!(overview.modules[0].lessons[0].status, "available");
        assert_eq!(overview.modules[0].lessons[1].status, "locked");
        assert_eq!(overview.modules[0].lessons[1].lesson_kind, "module_synthesis");

        // Locked cards must not show in active due count
        let due_before: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE deck_id = ?1 AND suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0",
                params![&learn_deck_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(due_before, 0);

        // Overlay bundle packs teach + check_card + boss_card together
        let bundles =
            get_next_overlay_curriculum_bundles_inner(&conn, &[learn_deck_id.clone()], 4).unwrap();
        assert_eq!(bundles.len(), 1);
        assert_eq!(bundles[0].steps.len(), 3);

        // Passing sibling review deck ID falls back to the sibling learn deck
        let fallback_bundles =
            get_next_overlay_curriculum_bundles_inner(&conn, &["deck_curr".to_string()], 4)
                .unwrap();
        assert_eq!(fallback_bundles.len(), 1);
        assert_eq!(fallback_bundles[0].deck_id, learn_deck_id);
        assert_eq!(fallback_bundles[0].steps.len(), 3);

        // Insert rescue step after order_index 0
        let steps_after_rescue = insert_curriculum_rescue_step_inner(
            &mut conn,
            "les_1",
            0,
            &SaveStepInput {
                id: Some("st_rescue".to_string()),
                step_type: "rescue_teach".to_string(),
                cognitive_tier: Some("C1".to_string()),
                grounding_mode: Some("topic".to_string()),
                title: Some("Pre-req".to_string()),
                hook: None,
                analogy: Some("Simple analogy".to_string()),
                micro_prompt: None,
                micro_options: None,
                micro_answer_idx: None,
                micro_bridge: None,
                body_markdown: Some("Memory basics".to_string()),
                worked_example: None,
                key_takeaway: Some("Stack vs Heap".to_string()),
                speech_script: None,
                knowledge_point_id: None,
                document_id: None,
                page_number: None,
                card: None,
            },
        )
        .unwrap();
        assert_eq!(steps_after_rescue.len(), 4);
        assert_eq!(steps_after_rescue[1].id, "st_rescue");
        assert_eq!(steps_after_rescue[2].id, "st_2");
        assert_eq!(steps_after_rescue[2].order_index, 2);

        // Log a review for C1 card before completion, verify optimizer excludes retired cards
        conn.execute(
            "INSERT INTO review_logs (id, card_id, rating, state, reviewed_at) VALUES ('rl_1', 'card_c1', 3, 0, '2026-01-01T00:05:00Z')",
            [],
        )
        .unwrap();

        // Complete lesson 1 on a 'learn' deck: ALL cards in completed lesson retire (curriculum_retired = 1)
        let completion = complete_curriculum_lesson_inner(&mut conn, "les_1", &[]).unwrap();
        assert_eq!(completion.retired_count, 2);
        assert_eq!(completion.graduated_count, 0);
        assert_eq!(completion.unlocked_lesson_id.as_deref(), Some("les_2"));
        assert_eq!(
            completion.unlocked_generation_status.as_deref(),
            Some("outline_only")
        );

        let (c1_locked, c1_retired): (i64, i64) = conn
            .query_row(
                "SELECT curriculum_locked, curriculum_retired FROM cards WHERE id = 'card_c1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((c1_locked, c1_retired), (0, 1));

        let (c3_locked, c3_retired): (i64, i64) = conn
            .query_row(
                "SELECT curriculum_locked, curriculum_retired FROM cards WHERE id = 'card_c3'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((c3_locked, c3_retired), (0, 1));

        // Optimizer must exclude retired C1 review logs
        let opt_logs = list_review_logs_for_optimizer_inner(&conn, Some(&learn_deck_id)).unwrap();
        assert!(opt_logs.is_empty());

        // Reset deck curriculum state rolls back locks & lesson statuses
        reset_deck_curriculum_state(&conn, Some(&learn_deck_id)).unwrap();
        let after_reset = get_curriculum_overview_inner(&conn, &learn_deck_id).unwrap();
        assert_eq!(after_reset.completed_lessons, 0);
        assert_eq!(after_reset.unlocked_cards, 0);
        assert_eq!(after_reset.modules[0].lessons[0].status, "available");
        assert_eq!(after_reset.modules[0].lessons[1].status, "locked");
    }

    #[test]
    fn test_retrofit_deck_into_curriculum() {
        let mut conn = setup_db();
        for i in 1..=7 {
            conn.execute(
                "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at)
                 VALUES (?1, ?2, 'deck_curr', 'cloze', ?3, 'Ch1.pdf', ?4, 'ans', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                params![format!("rc_{i}"), format!("rkp_{i}"), i, format!("Q{i} {{{{c1::ans}}}}")],
            )
            .unwrap();
        }
        let ov = retrofit_deck_into_curriculum_inner(&mut conn, "deck_curr", 3).unwrap();
        assert_eq!(ov.total_lessons, 3);
        assert_eq!(ov.modules[0].lessons[0].status, "available");
        assert_eq!(ov.modules[0].lessons[1].status, "locked");
        assert_eq!(ov.unlocked_cards, 0);
    }

    #[test]
    fn test_append_outline_and_delete_module_preserves_review_cards() {
        let mut conn = setup_db();
        // Existing legacy review card (lesson_id IS NULL) must never be deleted or locked
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at)
             VALUES ('legacy_1', 'legacy_kp', 'deck_curr', 'cloze', 1, 'Legacy', 'Keep {{c1::me}}', 'me', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        let ov1 = save_curriculum_outline_inner(
            &mut conn,
            "deck_curr",
            r#"{"lessonKpMap":{"les_a":["kp1"]}}"#,
            &[OutlineModuleInput {
                id: Some("mod_a".into()),
                title: "Week 1".into(),
                description: None,
                lessons: vec![OutlineLessonInput {
                    id: Some("les_a".into()),
                    title: "Intro".into(),
                    subtitle: None,
                    lesson_kind: None,
                    estimated_minutes: Some(5),
                    document_id: None,
                    page_start: None,
                    page_end: None,
                }],
            }],
            false,
        )
        .unwrap();
        assert_eq!(ov1.modules.len(), 1);
        complete_curriculum_lesson_inner(&mut conn, "les_a", &[]).unwrap();

        // Append Week 2 while keeping Week 1 completed & legacy_1 intact
        let ov2 = save_curriculum_outline_inner(
            &mut conn,
            "deck_curr",
            r#"{"lessonKpMap":{"les_b":["kp2"]}}"#,
            &[OutlineModuleInput {
                id: Some("mod_b".into()),
                title: "Week 2".into(),
                description: None,
                lessons: vec![OutlineLessonInput {
                    id: Some("les_b".into()),
                    title: "Next".into(),
                    subtitle: None,
                    lesson_kind: None,
                    estimated_minutes: Some(5),
                    document_id: None,
                    page_start: None,
                    page_end: None,
                }],
            }],
            true,
        )
        .unwrap();
        assert_eq!(ov2.modules.len(), 2);
        assert_eq!(ov2.modules[0].lessons[0].status, "completed");
        assert_eq!(ov2.modules[1].lessons[0].status, "available");
        assert!(ov2.curriculum_meta_json.contains("les_a"));
        assert!(ov2.curriculum_meta_json.contains("les_b"));

        let legacy_exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM cards WHERE id = 'legacy_1' AND curriculum_locked = 0", [], |r| r.get(0))
            .unwrap();
        assert_eq!(legacy_exists, 1);

        // Delete Week 1 module -> Week 2 remains available and legacy_1 untouched
        let ov3 = delete_curriculum_module_inner(&mut conn, "mod_a").unwrap();
        assert_eq!(ov3.modules.len(), 1);
        assert_eq!(ov3.modules[0].id, "mod_b");
        assert_eq!(ov3.modules[0].lessons[0].status, "available");
    }

    #[test]
    fn test_delete_curriculum_course_preserves_review_cards_and_documents() {
        let mut conn = setup_db();
        // Pure review card (lesson_id IS NULL) on review deck
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at)
             VALUES ('review_1', 'kp_rev', 'deck_curr', 'cloze', 1, 'Review', 'Review {{c1::card}}', 'card', 2, '2026-02-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO documents (id, deck_id, course_id, filename, file_type, total_pages, parse_status, created_at)
             VALUES ('doc_rev', 'deck_curr', '', 'slides.pdf', 'pdf', 5, 'parsed', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        // Import curriculum tree: routes to sibling 'learn' deck
        let ov = import_curriculum_tree_inner(&mut conn, "deck_curr", &sample_tree()).unwrap();
        let learn_id = ov.deck_id.clone();
        assert_ne!(learn_id, "deck_curr");

        complete_curriculum_lesson_inner(&mut conn, "les_1", &[]).unwrap();
        save_lesson_generated_content_inner(
            &mut conn,
            "les_2",
            &[SaveStepInput {
                id: Some("st_locked".to_string()),
                step_type: "check_card".to_string(),
                cognitive_tier: Some("C2".to_string()),
                grounding_mode: Some("topic".to_string()),
                title: Some("Locked check".to_string()),
                hook: None,
                analogy: None,
                micro_prompt: None,
                micro_options: None,
                micro_answer_idx: None,
                micro_bridge: None,
                body_markdown: None,
                worked_example: None,
                key_takeaway: None,
                speech_script: None,
                knowledge_point_id: Some("kp_locked".to_string()),
                document_id: None,
                page_number: Some(3),
                card: Some(UpsertCardInput {
                    id: Some("card_locked".to_string()),
                    knowledge_point_id: Some("kp_locked".to_string()),
                    deck_id: learn_id.clone(),
                    document_id: None,
                    card_type: "cloze".to_string(),
                    page_number: Some(3),
                    source_title: Some("Synthesis".to_string()),
                    question: "Locked {{c1::Q}}".to_string(),
                    cloze_answer: Some("Q".to_string()),
                    options: None,
                    correct_option_index: None,
                    explanation: None,
                    speech_question: None,
                    speech_answer: None,
                    importance: Some(2),
                    lesson_id: None,
                    cognitive_tier: Some("C2".to_string()),
                    curriculum_locked: None,
                    curriculum_retired: None,
                    step_order: None,
                    vocab_meta_json: None,
                }),
            }],
        )
        .unwrap();

        // Delete curriculum via review deck ID: deletes ONLY the sibling 'learn' deck
        delete_curriculum_course_inner(&mut conn, "deck_curr", false).unwrap();

        let review_deck_exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM decks WHERE id = 'deck_curr'", [], |r| r.get(0))
            .unwrap();
        let learn_deck_exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM decks WHERE id = ?1", params![&learn_id], |r| r.get(0))
            .unwrap();
        let review_card_exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM cards WHERE id = 'review_1'", [], |r| r.get(0))
            .unwrap();
        let doc_exists: i64 = conn
            .query_row("SELECT COUNT(*) FROM documents WHERE id = 'doc_rev'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(review_deck_exists, 1);
        assert_eq!(learn_deck_exists, 0);
        assert_eq!(review_card_exists, 1);
        assert_eq!(doc_exists, 1);

        let learn_cards_left: i64 = conn
            .query_row("SELECT COUNT(*) FROM cards WHERE deck_id = ?1", params![&learn_id], |r| r.get(0))
            .unwrap();
        let mod_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM curriculum_modules WHERE deck_id = ?1", params![&learn_id], |r| r.get(0))
            .unwrap();
        let les_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM curriculum_lessons WHERE deck_id = ?1", params![&learn_id], |r| r.get(0))
            .unwrap();
        let step_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM curriculum_steps WHERE deck_id = ?1", params![&learn_id], |r| r.get(0))
            .unwrap();
        assert_eq!((learn_cards_left, mod_count, les_count, step_count), (0, 0, 0, 0));
    }

    #[test]
    fn test_migration_rescues_retrofitted_deck_and_backfills_courses() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        // Create schema without course_id/deck_kind first by running init_schema, then simulate legacy rows
        init_schema(&conn).expect("init_schema succeeds");

        // 1. Simulate a retrofitted review deck (0 teach steps, locked cards, course_id = NULL)
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at, learning_mode, curriculum_meta_json, course_id, deck_kind)
             VALUES ('deck_retro', 'Retro Deck', 'Desc', '2026-01-01T00:00:00Z', 'curriculum', '{\"a\":1}', NULL, 'review')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_modules (id, deck_id, title, description, order_index, created_at)
             VALUES ('mod_r', 'deck_retro', 'Ch1', '', 0, '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_lessons (id, deck_id, module_id, title, subtitle, order_index, lesson_kind, generation_status, status, estimated_minutes, created_at)
             VALUES ('les_r', 'deck_retro', 'mod_r', 'L1', '', 0, 'standard', 'ready', 'locked', 5, '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at, lesson_id, curriculum_locked, curriculum_retired)
             VALUES ('c_retro', 'kp_r', 'deck_retro', 'cloze', 1, 'Ch1', 'Q {{c1::a}}', 'a', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'les_r', 1, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_steps (id, lesson_id, deck_id, order_index, step_type, card_id)
             VALUES ('st_r', 'les_r', 'deck_retro', 0, 'check_card', 'c_retro')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO documents (id, deck_id, course_id, filename, file_type, total_pages, parse_status, created_at)
             VALUES ('doc_retro', 'deck_retro', '', 'ch1.pdf', 'pdf', 10, 'parsed', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        // 2. Simulate a pure curriculum deck (has teach steps, 0 pure review cards, course_id = NULL)
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at, learning_mode, course_id, deck_kind)
             VALUES ('deck_pure_learn', 'Learn Course', 'Zero to Hero', '2026-01-02T00:00:00Z', 'curriculum', NULL, 'review')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_modules (id, deck_id, title, description, order_index, created_at)
             VALUES ('mod_pl', 'deck_pure_learn', 'M1', '', 0, '2026-01-02T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_lessons (id, deck_id, module_id, title, subtitle, order_index, lesson_kind, generation_status, status, estimated_minutes, created_at)
             VALUES ('les_pl', 'deck_pure_learn', 'mod_pl', 'L1', '', 0, 'standard', 'ready', 'available', 5, '2026-01-02T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO curriculum_steps (id, lesson_id, deck_id, order_index, step_type)
             VALUES ('st_pl', 'les_pl', 'deck_pure_learn', 0, 'teach')",
            [],
        )
        .unwrap();

        // Run migration twice to verify idempotency
        init_curriculum_tables(&conn).expect("migration pass 1");
        init_curriculum_tables(&conn).expect("migration pass 2");

        // Verify retrofitted deck was rescued & unlocked 100%
        let (retro_course, retro_kind, retro_mode): (String, String, String) = conn
            .query_row(
                "SELECT course_id, deck_kind, learning_mode FROM decks WHERE id = 'deck_retro'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(retro_course, "course_retro");
        assert_eq!(retro_kind, "review");
        assert_eq!(retro_mode, "review");

        let (c_lesson, c_locked, c_retired): (Option<String>, i64, i64) = conn
            .query_row(
                "SELECT lesson_id, curriculum_locked, curriculum_retired FROM cards WHERE id = 'c_retro'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(c_lesson, None);
        assert_eq!((c_locked, c_retired), (0, 0));

        let retro_mods: i64 = conn
            .query_row("SELECT COUNT(*) FROM curriculum_modules WHERE deck_id = 'deck_retro'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(retro_mods, 0);

        // Verify document course_id backfilled
        let doc_course: String = conn
            .query_row("SELECT course_id FROM documents WHERE id = 'doc_retro'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(doc_course, "course_retro");

        // Verify pure curriculum deck became 'learn' + gained empty sibling 'review' deck
        let (pl_course, pl_kind, pl_mode): (String, String, String) = conn
            .query_row(
                "SELECT course_id, deck_kind, learning_mode FROM decks WHERE id = 'deck_pure_learn'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(pl_course, "course_pure_learn");
        assert_eq!(pl_kind, "learn");
        assert_eq!(pl_mode, "curriculum");

        let sibling_reviews: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM decks WHERE course_id = 'course_pure_learn' AND deck_kind = 'review'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sibling_reviews, 1);
    }

    #[test]
    fn test_ensure_learn_deck_and_outline_leave_review_sibling_untouched() {
        let mut conn = setup_db();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at)
             VALUES ('rev_keep', 'kp_rk', 'deck_curr', 'cloze', 1, 'Review', 'Stay {{c1::pure}}', 'pure', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        let learn_id = ensure_course_learn_deck_inner(&conn, "deck_curr").unwrap();
        assert_ne!(learn_id, "deck_curr");
        // Calling again returns the same learn deck id
        assert_eq!(ensure_course_learn_deck_inner(&conn, "deck_curr").unwrap(), learn_id);
        assert_eq!(ensure_course_learn_deck_inner(&conn, &learn_id).unwrap(), learn_id);

        let ov = save_curriculum_outline_inner(
            &mut conn,
            "deck_curr",
            r#"{"track":"intuition"}"#,
            &[OutlineModuleInput {
                id: Some("mod_isolated".into()),
                title: "Mod 1".into(),
                description: None,
                lessons: vec![OutlineLessonInput {
                    id: Some("les_isolated".into()),
                    title: "Lesson 1".into(),
                    subtitle: None,
                    lesson_kind: None,
                    estimated_minutes: Some(5),
                    document_id: None,
                    page_start: None,
                    page_end: None,
                }],
            }],
            false,
        )
        .unwrap();
        assert_eq!(ov.deck_id, learn_id);

        // Sibling review deck remains deck_kind='review', learning_mode='review', 0 modules, review card untouched
        let (rev_kind, rev_mode): (String, String) = conn
            .query_row(
                "SELECT deck_kind, learning_mode FROM decks WHERE id = 'deck_curr'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((rev_kind, rev_mode), ("review".to_string(), "review".to_string()));

        let rev_mods: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM curriculum_modules WHERE deck_id = 'deck_curr'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let rev_card_ok: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE id = 'rev_keep' AND deck_id = 'deck_curr' AND curriculum_locked = 0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rev_mods, 0);
        assert_eq!(rev_card_ok, 1);
    }

    #[test]
    fn test_learn_deck_cards_isolated_from_list_cards_and_stats() {
        let mut conn = setup_db();
        // Remove starter_deck so global counts reflect only our test course
        conn.execute("DELETE FROM decks WHERE id = 'starter_deck'", []).unwrap();

        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, page_number, source_title, question, cloze_answer, fsrs_state, due_at, created_at, flagged_for_review)
             VALUES ('rev_only', 'kp_ro', 'deck_curr', 'cloze', 1, 'Review', 'Only {{c1::review}}', 'review', 0, '2020-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1)",
            [],
        )
        .unwrap();

        let ov = import_curriculum_tree_inner(&mut conn, "deck_curr", &sample_tree()).unwrap();
        let learn_id = ov.deck_id;

        // Even before completion or after completion, list_cards(None) and stats ignore 'learn' deck cards
        let global_cards = crate::db::list_cards_inner(&conn, None, false, false, None).unwrap();
        assert_eq!(global_cards.len(), 1);
        assert_eq!(global_cards[0].id, "rev_only");

        let global_due = crate::db::list_cards_inner(&conn, None, true, false, None).unwrap();
        assert_eq!(global_due.len(), 1);
        assert_eq!(global_due[0].id, "rev_only");

        // Specific learn deck_id still returns its own cards
        let learn_cards = crate::db::list_cards_inner(&conn, Some(&learn_id), false, false, None).unwrap();
        assert_eq!(learn_cards.len(), 2);

        // Complete lesson -> learn cards stay retired & isolated
        complete_curriculum_lesson_inner(&mut conn, "les_1", &[]).unwrap();
        let global_after = crate::db::list_cards_inner(&conn, None, false, false, None).unwrap();
        assert_eq!(global_after.len(), 1);

        let today = crate::db::get_today_stats_inner(&conn).unwrap();
        assert_eq!(today.total_cards, 1);
        assert_eq!(today.due_count, 1);
        assert_eq!(today.flagged_count, 1);

        let progress = crate::db::get_study_progress_inner(&conn, None).unwrap();
        assert_eq!(progress.total_cards, 1);
        assert_eq!(progress.due_count, 1);
        assert_eq!(progress.flagged_count, 1);
    }

    #[test]
    fn curriculum_outline_remaps_colliding_lesson_ids() {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        crate::db::init_schema(&conn).expect("init_schema succeeds");
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('deck_a', 'Course A', '', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('deck_b', 'Course B', '', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();

        let outline = vec![OutlineModuleInput {
            id: Some("mod_cw_0".to_string()),
            title: "Module 1".to_string(),
            description: Some("Desc".to_string()),
            lessons: vec![OutlineLessonInput {
                id: Some("les_cw_0_0".to_string()),
                title: "Lesson 1".to_string(),
                subtitle: None,
                lesson_kind: Some("standard".to_string()),
                estimated_minutes: Some(5),
                document_id: None,
                page_start: Some(1),
                page_end: Some(3),
            }],
        }];
        let meta = r#"{"lessonKpMap":{"les_cw_0_0":["kp_1","kp_2"]}}"#;

        let ov_a = save_curriculum_outline_inner(&mut conn, "deck_a", meta, &outline, false).unwrap();
        assert_eq!(ov_a.modules[0].lessons[0].id, "les_cw_0_0");

        // Saving the exact same deterministic IDs into deck_b must NOT hit UNIQUE constraint failed
        let ov_b = save_curriculum_outline_inner(&mut conn, "deck_b", meta, &outline, false).unwrap();
        let remapped_id = &ov_b.modules[0].lessons[0].id;
        assert_ne!(remapped_id, "les_cw_0_0");

        // And appending again to deck_a must also succeed without UNIQUE constraint failure
        let ov_a2 = save_curriculum_outline_inner(&mut conn, "deck_a", meta, &outline, true).unwrap();
        assert_eq!(ov_a2.total_lessons, 2);
    }
}
