use chrono::{Local, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tauri::{AppHandle, State};

use super::{emit_data_changed, generate_id, local_day_bounds_utc, DbState};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeUnitRecord {
    pub kp_id: String,
    pub deck_id: String,
    pub source: String, // "kp" | "card_group"
    pub document_id: Option<String>,
    pub page_number: i64,
    pub source_title: String,
    pub category: String,
    pub title: String,
    pub summary: String,
    pub source_excerpt: String,
    pub importance: i64,
    pub priority_tier: String,
    pub priority_reason: String,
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
    pub mastery_level: String,
    pub mastery_score: f64,
    pub dimension_stats_json: String,
    pub recent_scenarios_json: String,
    pub weak_angles_json: String,
    pub misconceptions_json: String,
    pub suspended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferedQuestionRecord {
    pub id: String,
    pub deck_id: String,
    pub kp_id: String,
    pub document_id: Option<String>,
    pub page_number: i64,
    pub source_title: String,
    pub probe_angle: String,
    pub card_type: String,
    pub scenario_tag: String,
    pub stem_fingerprint: String,
    pub question: String,
    pub cloze_answer: Option<String>,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub explanation: String,
    pub trap_analysis: String,
    pub speech_question: String,
    pub speech_answer: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueBufferedQuestionInput {
    pub deck_id: String,
    pub kp_id: String,
    pub document_id: Option<String>,
    pub page_number: Option<i64>,
    pub source_title: Option<String>,
    pub probe_angle: String,
    pub card_type: String,
    pub scenario_tag: String,
    pub stem_fingerprint: String,
    pub question: String,
    pub cloze_answer: Option<String>,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub explanation: String,
    #[serde(default)]
    pub trap_analysis: String,
    #[serde(default)]
    pub speech_question: String,
    #[serde(default)]
    pub speech_answer: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitDynamicAttemptInput {
    #[serde(default)]
    pub trace: super::stats::Trace,
    pub buffer_id: Option<String>,
    pub deck_id: String,
    pub kp_id: String,
    pub probe_angle: String,
    pub scenario_tag: String,
    pub card_type: String,
    pub question: String,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub cloze_answer: Option<String>,
    pub explanation: String,
    pub user_choice: Option<i64>,
    pub is_correct: bool,
    pub confidence: String,
    pub rating: i64,
    #[serde(default)]
    pub diagnosed_gap: String,
    #[serde(default)]
    pub elapsed_ms: i64,
    #[serde(default = "default_surface")]
    pub surface: String,
    // Updated kp_mastery state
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
    pub mastery_level: String,
    pub mastery_score: f64,
    pub dimension_stats_json: String,
    pub recent_scenarios_json: String,
    pub weak_angles_json: String,
    pub misconceptions_json: String,
}

fn default_surface() -> String {
    "main".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicAttemptRecord {
    pub id: String,
    pub deck_id: String,
    pub kp_id: String,
    pub probe_angle: String,
    pub scenario_tag: String,
    pub card_type: String,
    pub question: String,
    pub options: Option<Vec<String>>,
    pub correct_option_index: Option<i64>,
    pub cloze_answer: Option<String>,
    pub explanation: String,
    pub user_choice: Option<i64>,
    pub is_correct: bool,
    pub confidence: String,
    pub rating: i64,
    pub diagnosed_gap: String,
    pub elapsed_ms: i64,
    pub surface: String,
    pub answered_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicStatsSummary {
    pub total_units: i64,
    pub mastered_units: i64,
    pub verified_units: i64,
    pub developing_units: i64,
    pub fragile_units: i64,
    pub unseen_units: i64,
    pub ready_buffer_count: i64,
    pub attempts_today: i64,
}

pub fn init_dynamic_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS kp_mastery (
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            kp_id TEXT NOT NULL,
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
            mastery_level TEXT NOT NULL DEFAULT 'unseen',
            mastery_score REAL NOT NULL DEFAULT 0.0,
            dimension_stats_json TEXT NOT NULL DEFAULT '{}',
            recent_scenarios_json TEXT NOT NULL DEFAULT '[]',
            weak_angles_json TEXT NOT NULL DEFAULT '[]',
            misconceptions_json TEXT NOT NULL DEFAULT '[]',
            suspended INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (deck_id, kp_id)
        );

        CREATE INDEX IF NOT EXISTS idx_kp_mastery_deck_due
            ON kp_mastery(deck_id, suspended, due_at);

        CREATE TABLE IF NOT EXISTS dynamic_question_buffer (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            kp_id TEXT NOT NULL,
            document_id TEXT,
            page_number INTEGER NOT NULL DEFAULT 1,
            source_title TEXT NOT NULL DEFAULT '',
            probe_angle TEXT NOT NULL,
            card_type TEXT NOT NULL CHECK(card_type IN ('cloze', 'mcq')),
            scenario_tag TEXT NOT NULL DEFAULT '',
            stem_fingerprint TEXT NOT NULL DEFAULT '',
            question TEXT NOT NULL,
            cloze_answer TEXT,
            options_json TEXT,
            correct_option_index INTEGER,
            explanation TEXT NOT NULL DEFAULT '',
            trap_analysis TEXT NOT NULL DEFAULT '',
            speech_question TEXT NOT NULL DEFAULT '',
            speech_answer TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready', 'consumed', 'discarded')),
            created_at TEXT NOT NULL,
            consumed_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_dyn_buf_deck_status
            ON dynamic_question_buffer(deck_id, status, created_at);
        CREATE INDEX IF NOT EXISTS idx_dyn_buf_kp_status
            ON dynamic_question_buffer(deck_id, kp_id, status);

        CREATE TABLE IF NOT EXISTS dynamic_attempt_logs (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            kp_id TEXT NOT NULL,
            probe_angle TEXT NOT NULL,
            scenario_tag TEXT NOT NULL DEFAULT '',
            card_type TEXT NOT NULL,
            question TEXT NOT NULL,
            options_json TEXT,
            correct_option_index INTEGER,
            cloze_answer TEXT,
            explanation TEXT NOT NULL DEFAULT '',
            user_choice INTEGER,
            is_correct INTEGER NOT NULL,
            confidence TEXT NOT NULL DEFAULT 'confident',
            rating INTEGER NOT NULL,
            diagnosed_gap TEXT NOT NULL DEFAULT '',
            elapsed_ms INTEGER NOT NULL DEFAULT 0,
            surface TEXT NOT NULL DEFAULT 'main',
            answered_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_dyn_logs_deck_kp
            ON dynamic_attempt_logs(deck_id, kp_id, answered_at);
        CREATE INDEX IF NOT EXISTS idx_dyn_logs_answered_at
            ON dynamic_attempt_logs(answered_at);
        ",
    )
    .map_err(|e| format!("dynamic tables migration failed: {e}"))?;
    Ok(())
}

struct MasteryRow {
    fsrs_state: i64,
    due_at: String,
    stability: f64,
    difficulty: f64,
    elapsed_days: i64,
    scheduled_days: i64,
    learning_steps: i64,
    reps: i64,
    lapses: i64,
    last_review: Option<String>,
    mastery_level: String,
    mastery_score: f64,
    dimension_stats_json: String,
    recent_scenarios_json: String,
    weak_angles_json: String,
    misconceptions_json: String,
    suspended: bool,
}

fn load_mastery_map(
    conn: &Connection,
    deck_filter: Option<&HashSet<String>>,
) -> Result<HashMap<(String, String), MasteryRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT deck_id, kp_id, fsrs_state, due_at, stability, difficulty,
                    elapsed_days, scheduled_days, learning_steps, reps, lapses, last_review,
                    mastery_level, mastery_score, dimension_stats_json, recent_scenarios_json,
                    weak_angles_json, misconceptions_json, suspended
             FROM kp_mastery",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                MasteryRow {
                    fsrs_state: r.get(2)?,
                    due_at: r.get(3)?,
                    stability: r.get(4)?,
                    difficulty: r.get(5)?,
                    elapsed_days: r.get(6)?,
                    scheduled_days: r.get(7)?,
                    learning_steps: r.get(8)?,
                    reps: r.get(9)?,
                    lapses: r.get(10)?,
                    last_review: r.get(11)?,
                    mastery_level: r.get(12)?,
                    mastery_score: r.get(13)?,
                    dimension_stats_json: r.get(14)?,
                    recent_scenarios_json: r.get(15)?,
                    weak_angles_json: r.get(16)?,
                    misconceptions_json: r.get(17)?,
                    suspended: r.get::<_, i64>(18)? != 0,
                },
            ))
        })
        .map_err(|e| e.to_string())?;

    let mut map = HashMap::new();
    for item in rows {
        let (deck_id, kp_id, row) = item.map_err(|e| e.to_string())?;
        if let Some(filter) = deck_filter {
            if !filter.contains(&deck_id) {
                continue;
            }
        }
        map.insert((deck_id, kp_id), row);
    }
    Ok(map)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(max_chars).collect();
    format!("{prefix}…")
}

fn clean_cloze_markup(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if i + 4 < chars.len() && chars[i] == '{' && chars[i + 1] == '{' && chars[i + 2] == 'c' {
            if let Some(colon_pos) = (i + 3..chars.len().saturating_sub(1))
                .find(|&p| chars[p] == ':' && chars[p + 1] == ':')
            {
                if let Some(end_pos) = (colon_pos + 2..chars.len().saturating_sub(1))
                    .find(|&p| chars[p] == '}' && chars[p + 1] == '}')
                {
                    for &c in &chars[colon_pos + 2..end_pos] {
                        out.push(c);
                    }
                    i = end_pos + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

pub fn query_knowledge_units(
    conn: &Connection,
    deck_ids: Option<&[String]>,
) -> Result<Vec<KnowledgeUnitRecord>, String> {
    let deck_filter: Option<HashSet<String>> = deck_ids.and_then(|ids| {
        let cleaned: HashSet<String> = ids
            .iter()
            .filter(|s| !s.trim().is_empty() && s.as_str() != "all")
            .cloned()
            .collect();
        if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        }
    });

    let now_iso = Utc::now().to_rfc3339();
    let mastery_map = load_mastery_map(conn, deck_filter.as_ref())?;
    let mut units: Vec<KnowledgeUnitRecord> = Vec::new();
    let mut covered_keys: HashSet<(String, String)> = HashSet::new();

    // Source A: Structured knowledge_points from courseware audit
    {
        let mut stmt = conn
            .prepare(
                "SELECT kp.id, kp.deck_id, kp.document_id, kp.page_number,
                        COALESCE(d.filename, '') AS source_title,
                        kp.category, kp.title, kp.summary, kp.source_excerpt,
                        kp.importance, kp.priority_tier, kp.priority_reason
                 FROM knowledge_points kp
                 LEFT JOIN documents d ON d.id = kp.document_id
                 LEFT JOIN decks dk ON dk.id = kp.deck_id
                 WHERE kp.status = 'active'
                   AND (
                     COALESCE(dk.learning_mode, 'review') != 'curriculum'
                     OR EXISTS (
                       SELECT 1 FROM cards c
                       WHERE c.deck_id = kp.deck_id
                         AND c.knowledge_point_id = kp.id
                         AND c.suspended = 0
                         AND c.curriculum_locked = 0
                         AND c.curriculum_retired = 0
                     )
                   )
                 ORDER BY kp.deck_id ASC, kp.document_id ASC, kp.page_number ASC, kp.id ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, i64>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, String>(11)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        for item in rows {
            let (
                kp_id,
                deck_id,
                doc_id,
                page_number,
                source_title,
                category,
                title,
                summary,
                source_excerpt,
                importance,
                priority_tier,
                priority_reason,
            ) = item.map_err(|e| e.to_string())?;

            if let Some(ref filter) = deck_filter {
                if !filter.contains(&deck_id) {
                    continue;
                }
            }

            let key = (deck_id.clone(), kp_id.clone());
            covered_keys.insert(key.clone());
            let m = mastery_map.get(&key);

            units.push(KnowledgeUnitRecord {
                kp_id,
                deck_id,
                source: "kp".to_string(),
                document_id: if doc_id.is_empty() { None } else { Some(doc_id) },
                page_number,
                source_title,
                category,
                title,
                summary,
                source_excerpt,
                importance,
                priority_tier,
                priority_reason,
                fsrs_state: m.map(|x| x.fsrs_state).unwrap_or(0),
                due_at: m.map(|x| x.due_at.clone()).unwrap_or_else(|| now_iso.clone()),
                stability: m.map(|x| x.stability).unwrap_or(0.0),
                difficulty: m.map(|x| x.difficulty).unwrap_or(0.0),
                elapsed_days: m.map(|x| x.elapsed_days).unwrap_or(0),
                scheduled_days: m.map(|x| x.scheduled_days).unwrap_or(0),
                learning_steps: m.map(|x| x.learning_steps).unwrap_or(0),
                reps: m.map(|x| x.reps).unwrap_or(0),
                lapses: m.map(|x| x.lapses).unwrap_or(0),
                last_review: m.and_then(|x| x.last_review.clone()),
                mastery_level: m
                    .map(|x| x.mastery_level.clone())
                    .unwrap_or_else(|| "unseen".to_string()),
                mastery_score: m.map(|x| x.mastery_score).unwrap_or(0.0),
                dimension_stats_json: m
                    .map(|x| x.dimension_stats_json.clone())
                    .unwrap_or_else(|| "{}".to_string()),
                recent_scenarios_json: m
                    .map(|x| x.recent_scenarios_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                weak_angles_json: m
                    .map(|x| x.weak_angles_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                misconceptions_json: m
                    .map(|x| x.misconceptions_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                suspended: m.map(|x| x.suspended).unwrap_or(false),
            });
        }
    }

    // Source B: Static-card groups without a knowledge_points row (Markdown/CSV/APKG/Starter)
    struct CardGroupAgg {
        deck_id: String,
        kp_id: String,
        document_id: Option<String>,
        page_number: i64,
        source_title: String,
        importance: i64,
        first_question: String,
        snippets: Vec<String>,
        explanations: Vec<String>,
    }

    let mut group_order: Vec<(String, String)> = Vec::new();
    let mut groups: HashMap<(String, String), CardGroupAgg> = HashMap::new();

    {
        let mut stmt = conn
            .prepare(
                "SELECT deck_id, knowledge_point_id, document_id, page_number, source_title,
                        card_type, question, cloze_answer, options_json, correct_option_index,
                        explanation, importance
                 FROM cards
                 WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
                 ORDER BY deck_id ASC, source_title ASC, page_number ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<i64>>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, i64>(11)?,
                ))
            })
            .map_err(|e| e.to_string())?;

        for item in rows {
            let (
                deck_id,
                kp_id,
                document_id,
                page_number,
                source_title,
                card_type,
                question,
                cloze_answer,
                options_json,
                correct_option_index,
                explanation,
                importance,
            ) = item.map_err(|e| e.to_string())?;

            if let Some(ref filter) = deck_filter {
                if !filter.contains(&deck_id) {
                    continue;
                }
            }

            let key = (deck_id.clone(), kp_id.clone());
            if covered_keys.contains(&key) {
                continue;
            }

            let answer_text = if card_type == "mcq" {
                options_json
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<Vec<String>>(raw).ok())
                    .and_then(|opts| {
                        correct_option_index
                            .and_then(|idx| opts.get(idx as usize).cloned())
                    })
                    .unwrap_or_default()
            } else {
                cloze_answer.unwrap_or_default()
            };

            let clean_q = clean_cloze_markup(&question);
            let snippet = if answer_text.trim().is_empty() {
                clean_q.clone()
            } else {
                format!("Q: {} | A: {}", truncate_chars(&clean_q, 140), truncate_chars(&answer_text, 100))
            };

            if let Some(agg) = groups.get_mut(&key) {
                if importance > agg.importance {
                    agg.importance = importance;
                }
                if agg.document_id.is_none() && document_id.is_some() {
                    agg.document_id = document_id;
                }
                if agg.snippets.len() < 3 {
                    agg.snippets.push(snippet);
                }
                if !explanation.trim().is_empty() && agg.explanations.len() < 2 {
                    agg.explanations.push(explanation.trim().to_string());
                }
            } else {
                group_order.push(key.clone());
                groups.insert(
                    key,
                    CardGroupAgg {
                        deck_id,
                        kp_id,
                        document_id,
                        page_number,
                        source_title,
                        importance,
                        first_question: clean_q,
                        snippets: vec![snippet],
                        explanations: if explanation.trim().is_empty() {
                            Vec::new()
                        } else {
                            vec![explanation.trim().to_string()]
                        },
                    },
                );
            }
        }
    }

    for key in group_order {
        if let Some(agg) = groups.remove(&key) {
            let m = mastery_map.get(&key);
            let first_line = agg
                .first_question
                .lines()
                .next()
                .unwrap_or(&agg.first_question);
            let title = truncate_chars(first_line, 56);
            let summary = if !agg.explanations.is_empty() {
                truncate_chars(&agg.explanations.join("；"), 360)
            } else {
                truncate_chars(&agg.snippets.join(" / "), 360)
            };
            let source_excerpt = truncate_chars(&agg.snippets.join("\n"), 500);
            let priority_tier = match agg.importance {
                3 => "S",
                2 => "A",
                _ => "B",
            }
            .to_string();

            units.push(KnowledgeUnitRecord {
                kp_id: agg.kp_id,
                deck_id: agg.deck_id,
                source: "card_group".to_string(),
                document_id: agg.document_id,
                page_number: agg.page_number,
                source_title: agg.source_title,
                category: "concept".to_string(),
                title,
                summary,
                source_excerpt,
                importance: agg.importance,
                priority_tier,
                priority_reason: String::new(),
                fsrs_state: m.map(|x| x.fsrs_state).unwrap_or(0),
                due_at: m.map(|x| x.due_at.clone()).unwrap_or_else(|| now_iso.clone()),
                stability: m.map(|x| x.stability).unwrap_or(0.0),
                difficulty: m.map(|x| x.difficulty).unwrap_or(0.0),
                elapsed_days: m.map(|x| x.elapsed_days).unwrap_or(0),
                scheduled_days: m.map(|x| x.scheduled_days).unwrap_or(0),
                learning_steps: m.map(|x| x.learning_steps).unwrap_or(0),
                reps: m.map(|x| x.reps).unwrap_or(0),
                lapses: m.map(|x| x.lapses).unwrap_or(0),
                last_review: m.and_then(|x| x.last_review.clone()),
                mastery_level: m
                    .map(|x| x.mastery_level.clone())
                    .unwrap_or_else(|| "unseen".to_string()),
                mastery_score: m.map(|x| x.mastery_score).unwrap_or(0.0),
                dimension_stats_json: m
                    .map(|x| x.dimension_stats_json.clone())
                    .unwrap_or_else(|| "{}".to_string()),
                recent_scenarios_json: m
                    .map(|x| x.recent_scenarios_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                weak_angles_json: m
                    .map(|x| x.weak_angles_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                misconceptions_json: m
                    .map(|x| x.misconceptions_json.clone())
                    .unwrap_or_else(|| "[]".to_string()),
                suspended: m.map(|x| x.suspended).unwrap_or(false),
            });
        }
    }

    Ok(units)
}

fn row_to_buffered(row: &rusqlite::Row<'_>) -> rusqlite::Result<BufferedQuestionRecord> {
    let options_raw: Option<String> = row.get(12)?;
    let options = options_raw
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok());
    Ok(BufferedQuestionRecord {
        id: row.get(0)?,
        deck_id: row.get(1)?,
        kp_id: row.get(2)?,
        document_id: row.get(3)?,
        page_number: row.get(4)?,
        source_title: row.get(5)?,
        probe_angle: row.get(6)?,
        card_type: row.get(7)?,
        scenario_tag: row.get(8)?,
        stem_fingerprint: row.get(9)?,
        question: row.get(10)?,
        cloze_answer: row.get(11)?,
        options,
        correct_option_index: row.get(13)?,
        explanation: row.get(14)?,
        trap_analysis: row.get(15)?,
        speech_question: row.get(16)?,
        speech_answer: row.get(17)?,
        status: row.get(18)?,
        created_at: row.get(19)?,
    })
}

const BUFFER_SELECT_COLS: &str = "id, deck_id, kp_id, document_id, page_number, source_title,
    probe_angle, card_type, scenario_tag, stem_fingerprint, question, cloze_answer,
    options_json, correct_option_index, explanation, trap_analysis, speech_question,
    speech_answer, status, created_at";

#[tauri::command]
pub fn list_knowledge_units(
    db: State<'_, DbState>,
    deck_ids: Option<Vec<String>>,
) -> Result<Vec<KnowledgeUnitRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    query_knowledge_units(&conn, deck_ids.as_deref())
}

#[tauri::command]
pub fn list_buffered_questions(
    db: State<'_, DbState>,
    deck_ids: Option<Vec<String>>,
    card_filter: Option<String>,
) -> Result<Vec<BufferedQuestionRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut sql = format!(
        "SELECT {BUFFER_SELECT_COLS} FROM dynamic_question_buffer WHERE status = 'ready'"
    );
    let mut bind_values: Vec<String> = Vec::new();

    if let Some(ids) = deck_ids {
        let cleaned: Vec<String> = ids
            .into_iter()
            .filter(|s| !s.trim().is_empty() && s != "all")
            .collect();
        if !cleaned.is_empty() {
            let placeholders: Vec<String> = cleaned
                .into_iter()
                .map(|id| {
                    bind_values.push(id);
                    format!("?{}", bind_values.len())
                })
                .collect();
            sql.push_str(&format!(" AND deck_id IN ({})", placeholders.join(", ")));
        }
    }

    if let Some(filter) = card_filter {
        if filter == "mcq" || filter == "cloze" {
            bind_values.push(filter);
            sql.push_str(&format!(" AND card_type = ?{}", bind_values.len()));
        }
    }

    sql.push_str(" ORDER BY created_at ASC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> =
        bind_values.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(refs.as_slice(), row_to_buffered)
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn enqueue_buffered_questions(
    app: AppHandle,
    db: State<'_, DbState>,
    items: Vec<EnqueueBufferedQuestionInput>,
) -> Result<Vec<BufferedQuestionRecord>, String> {
    if items.is_empty() {
        return Ok(Vec::new());
    }
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let mut inserted_ids: Vec<String> = Vec::new();

    for (idx, item) in items.into_iter().enumerate() {
        let id = format!("{}_{idx}", generate_id("dynq"));
        let options_json = item
            .options
            .as_ref()
            .map(|opts| serde_json::to_string(opts).unwrap_or_default());
        let page_num = item.page_number.unwrap_or(1);
        let source_title = item.source_title.unwrap_or_default();

        tx.execute(
            "INSERT INTO dynamic_question_buffer (
                id, deck_id, kp_id, document_id, page_number, source_title,
                probe_angle, card_type, scenario_tag, stem_fingerprint,
                question, cloze_answer, options_json, correct_option_index,
                explanation, trap_analysis, speech_question, speech_answer,
                status, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'ready', ?19)",
            params![
                &id,
                &item.deck_id,
                &item.kp_id,
                &item.document_id,
                page_num,
                &source_title,
                &item.probe_angle,
                &item.card_type,
                &item.scenario_tag,
                &item.stem_fingerprint,
                &item.question,
                &item.cloze_answer,
                &options_json,
                &item.correct_option_index,
                &item.explanation,
                &item.trap_analysis,
                &item.speech_question,
                &item.speech_answer,
                &now
            ],
        )
        .map_err(|e| e.to_string())?;
        inserted_ids.push(id);
    }

    let mut records = Vec::new();
    for id in &inserted_ids {
        let rec = tx
            .query_row(
                &format!("SELECT {BUFFER_SELECT_COLS} FROM dynamic_question_buffer WHERE id = ?1"),
                params![id],
                row_to_buffered,
            )
            .map_err(|e| e.to_string())?;
        records.push(rec);
    }

    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(records)
}

#[tauri::command]
pub fn discard_buffered_question(
    app: AppHandle,
    db: State<'_, DbState>,
    buffer_id: String,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE dynamic_question_buffer SET status = 'discarded', consumed_at = ?1 WHERE id = ?2",
        params![&now, &buffer_id],
    )
    .map_err(|e| e.to_string())?;
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn clear_buffered_questions(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_ids: Option<Vec<String>>,
) -> Result<usize, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let affected = if let Some(ids) = deck_ids {
        let cleaned: Vec<String> = ids
            .into_iter()
            .filter(|s| !s.trim().is_empty() && s != "all")
            .collect();
        if cleaned.is_empty() {
            conn.execute("DELETE FROM dynamic_question_buffer WHERE status = 'ready'", [])
                .map_err(|e| e.to_string())?
        } else {
            let mut count = 0usize;
            for id in cleaned {
                count += conn
                    .execute(
                        "DELETE FROM dynamic_question_buffer WHERE status = 'ready' AND deck_id = ?1",
                        params![id],
                    )
                    .map_err(|e| e.to_string())?;
            }
            count
        }
    } else {
        conn.execute("DELETE FROM dynamic_question_buffer WHERE status = 'ready'", [])
            .map_err(|e| e.to_string())?
    };
    emit_data_changed(&app);
    Ok(affected)
}

pub fn apply_dynamic_attempt_tx(
    conn: &mut Connection,
    input: &SubmitDynamicAttemptInput,
) -> Result<(), String> {
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();

    if input.trace.repeated(&tx).map_err(|e|e.to_string())? {return Ok(())}
    if let Some(ref buf_id) = input.buffer_id {
        tx.execute(
            "UPDATE dynamic_question_buffer SET status = 'consumed', consumed_at = ?1 WHERE id = ?2",
            params![&now, buf_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "INSERT INTO kp_mastery (
            deck_id, kp_id, fsrs_state, due_at, stability, difficulty,
            elapsed_days, scheduled_days, learning_steps, reps, lapses, last_review,
            mastery_level, mastery_score, dimension_stats_json, recent_scenarios_json,
            weak_angles_json, misconceptions_json, suspended, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 0, ?19)
        ON CONFLICT(deck_id, kp_id) DO UPDATE SET
            fsrs_state = excluded.fsrs_state,
            due_at = excluded.due_at,
            stability = excluded.stability,
            difficulty = excluded.difficulty,
            elapsed_days = excluded.elapsed_days,
            scheduled_days = excluded.scheduled_days,
            learning_steps = excluded.learning_steps,
            reps = excluded.reps,
            lapses = excluded.lapses,
            last_review = excluded.last_review,
            mastery_level = excluded.mastery_level,
            mastery_score = excluded.mastery_score,
            dimension_stats_json = excluded.dimension_stats_json,
            recent_scenarios_json = excluded.recent_scenarios_json,
            weak_angles_json = excluded.weak_angles_json,
            misconceptions_json = excluded.misconceptions_json,
            updated_at = excluded.updated_at",
        params![
            &input.deck_id,
            &input.kp_id,
            input.fsrs_state,
            &input.due_at,
            input.stability,
            input.difficulty,
            input.elapsed_days,
            input.scheduled_days,
            input.learning_steps,
            input.reps,
            input.lapses,
            &input.last_review,
            &input.mastery_level,
            input.mastery_score,
            &input.dimension_stats_json,
            &input.recent_scenarios_json,
            &input.weak_angles_json,
            &input.misconceptions_json,
            &now
        ],
    )
    .map_err(|e| e.to_string())?;

    let log_id = generate_id("dynlog");
    let options_json = input
        .options
        .as_ref()
        .map(|opts| serde_json::to_string(opts).unwrap_or_default());

    tx.execute(
        "INSERT INTO dynamic_attempt_logs (
            id, deck_id, kp_id, probe_angle, scenario_tag, card_type,
            question, options_json, correct_option_index, cloze_answer, explanation,
            user_choice, is_correct, confidence, rating, diagnosed_gap,
            elapsed_ms, surface, answered_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
        params![
            &log_id,
            &input.deck_id,
            &input.kp_id,
            &input.probe_angle,
            &input.scenario_tag,
            &input.card_type,
            &input.question,
            &options_json,
            &input.correct_option_index,
            &input.cloze_answer,
            &input.explanation,
            &input.user_choice,
            if input.is_correct { 1 } else { 0 },
            &input.confidence,
            input.rating,
            &input.diagnosed_gap,
            input.trace.elapsed(input.elapsed_ms),
            &input.surface,
            &now
        ],
    )
    .map_err(|e| e.to_string())?;

    let mut event=input.trace.clone();
    event.deck=Some(input.deck_id.clone());
    event.kind="dynamic".into();
    event.surface=input.surface.clone();
    event.question=format!("dynamic:{}",input.buffer_id.as_deref().unwrap_or(&log_id));
    event.correct=input.user_choice.map(|_|input.is_correct);
    event.rating=Some(input.rating);
    event.insert(&tx,Some(&log_id),Some(&input.kp_id),(false,false,false)).map_err(|e|e.to_string())?;
    super::goals::record_change(&tx,None)?;
    // Trim consumed/discarded buffer rows older than the latest 200 to keep DB lean
    let _ = tx.execute(
        "DELETE FROM dynamic_question_buffer
         WHERE status != 'ready'
           AND id NOT IN (
               SELECT id FROM dynamic_question_buffer
               WHERE status != 'ready'
               ORDER BY created_at DESC LIMIT 200
           )",
        [],
    );

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn submit_dynamic_attempt(
    app: AppHandle,
    db: State<'_, DbState>,
    input: SubmitDynamicAttemptInput,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        apply_dynamic_attempt_tx(&mut conn, &input)?;
    }
    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn list_dynamic_attempts(
    db: State<'_, DbState>,
    deck_id: Option<String>,
    kp_id: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<DynamicAttemptRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut sql = String::from(
        "SELECT id, deck_id, kp_id, probe_angle, scenario_tag, card_type,
                question, options_json, correct_option_index, cloze_answer, explanation,
                user_choice, is_correct, confidence, rating, diagnosed_gap,
                elapsed_ms, surface, answered_at
         FROM dynamic_attempt_logs WHERE 1=1",
    );
    let mut bind_values: Vec<String> = Vec::new();

    if let Some(d_id) = deck_id {
        if !d_id.trim().is_empty() && d_id != "all" {
            bind_values.push(d_id);
            sql.push_str(&format!(" AND deck_id = ?{}", bind_values.len()));
        }
    }
    if let Some(k_id) = kp_id {
        if !k_id.trim().is_empty() {
            bind_values.push(k_id);
            sql.push_str(&format!(" AND kp_id = ?{}", bind_values.len()));
        }
    }

    let max_rows = limit.unwrap_or(50).clamp(1, 500);
    sql.push_str(&format!(" ORDER BY answered_at DESC LIMIT {max_rows}"));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> =
        bind_values.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(refs.as_slice(), |r| {
            let opts_raw: Option<String> = r.get(7)?;
            let options = opts_raw
                .as_deref()
                .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok());
            Ok(DynamicAttemptRecord {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                kp_id: r.get(2)?,
                probe_angle: r.get(3)?,
                scenario_tag: r.get(4)?,
                card_type: r.get(5)?,
                question: r.get(6)?,
                options,
                correct_option_index: r.get(8)?,
                cloze_answer: r.get(9)?,
                explanation: r.get(10)?,
                user_choice: r.get(11)?,
                is_correct: r.get::<_, i64>(12)? != 0,
                confidence: r.get(13)?,
                rating: r.get(14)?,
                diagnosed_gap: r.get(15)?,
                elapsed_ms: r.get(16)?,
                surface: r.get(17)?,
                answered_at: r.get(18)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn get_dynamic_stats_summary(
    db: State<'_, DbState>,
    deck_ids: Option<Vec<String>>,
) -> Result<DynamicStatsSummary, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let units = query_knowledge_units(&conn, deck_ids.as_deref())?;

    let mut mastered_units = 0;
    let mut verified_units = 0;
    let mut developing_units = 0;
    let mut fragile_units = 0;
    let mut unseen_units = 0;

    for u in &units {
        if u.suspended {
            continue;
        }
        match u.mastery_level.as_str() {
            "mastered" => mastered_units += 1,
            "verified" => verified_units += 1,
            "developing" => developing_units += 1,
            "fragile" => fragile_units += 1,
            _ => unseen_units += 1,
        }
    }

    let cleaned_decks: Vec<String> = deck_ids
        .unwrap_or_default()
        .into_iter()
        .filter(|s| !s.trim().is_empty() && s != "all")
        .collect();

    let ready_buffer_count: i64 = if cleaned_decks.is_empty() {
        conn.query_row(
            "SELECT COUNT(*) FROM dynamic_question_buffer WHERE status = 'ready'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
    } else {
        let mut total = 0i64;
        for d in &cleaned_decks {
            total += conn
                .query_row(
                    "SELECT COUNT(*) FROM dynamic_question_buffer WHERE status = 'ready' AND deck_id = ?1",
                    params![d],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0);
        }
        total
    };

    let (start_utc, end_utc) = local_day_bounds_utc(Local::now().date_naive());
    let attempts_today: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM dynamic_attempt_logs WHERE answered_at >= ?1 AND answered_at < ?2",
            params![&start_utc, &end_utc],
            |r| r.get(0),
        )
        .unwrap_or(0);

    Ok(DynamicStatsSummary {
        total_units: units.iter().filter(|u| !u.suspended).count() as i64,
        mastered_units,
        verified_units,
        developing_units,
        fragile_units,
        unseen_units,
        ready_buffer_count,
        attempts_today,
    })
}

#[tauri::command]
pub fn toggle_kp_mastery_suspended(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    kp_id: String,
    suspended: bool,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let now = Utc::now().to_rfc3339();
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM kp_mastery WHERE deck_id = ?1 AND kp_id = ?2",
            params![&deck_id, &kp_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if exists.is_some() {
        conn.execute(
            "UPDATE kp_mastery SET suspended = ?1, updated_at = ?2 WHERE deck_id = ?3 AND kp_id = ?4",
            params![if suspended { 1 } else { 0 }, &now, &deck_id, &kp_id],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO kp_mastery (deck_id, kp_id, due_at, suspended, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?3)",
            params![&deck_id, &kp_id, &now, if suspended { 1 } else { 0 }],
        )
        .map_err(|e| e.to_string())?;
    }

    if suspended {
        let _ = conn.execute(
            "UPDATE dynamic_question_buffer SET status = 'discarded', consumed_at = ?1
             WHERE deck_id = ?2 AND kp_id = ?3 AND status = 'ready'",
            params![&now, &deck_id, &kp_id],
        );
    }

    emit_data_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn reset_dynamic_mastery(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: Option<String>,
) -> Result<usize, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let conn=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    let affected = if let Some(d_id) = deck_id.filter(|s| !s.trim().is_empty() && s != "all") {
        let n = conn
            .execute("DELETE FROM kp_mastery WHERE deck_id = ?1", params![&d_id])
            .map_err(|e| e.to_string())?;
        let _ = conn.execute(
            "DELETE FROM dynamic_question_buffer WHERE deck_id = ?1",
            params![&d_id],
        );
        let _ = conn.execute(
            "DELETE FROM dynamic_attempt_logs WHERE deck_id = ?1",
            params![&d_id],
        );
        n
    } else {
        let n = conn
            .execute("DELETE FROM kp_mastery", [])
            .map_err(|e| e.to_string())?;
        let _ = conn.execute("DELETE FROM dynamic_question_buffer", []);
        let _ = conn.execute("DELETE FROM dynamic_attempt_logs", []);
        n
    };
    super::goals::record_change(&conn,None)?;
    conn.commit().map_err(|e|e.to_string())?;
    emit_data_changed(&app);
    Ok(affected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;

    #[test]
    fn unified_knowledge_units_combines_kp_and_card_groups() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init schema");

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('d1', 'Deck 1', '', ?1)",
            params![&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO documents (id, deck_id, filename, file_type, total_pages, created_at)
             VALUES ('doc1', 'd1', 'Net.pdf', 'pdf', 10, ?1)",
            params![&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO knowledge_points (id, deck_id, document_id, page_number, category, title, summary, source_excerpt, status)
             VALUES ('kp_doc', 'd1', 'doc1', 3, 'concept', 'TCP Slow Start', 'cwnd doubles every RTT', 'slow start', 'active')",
            [],
        )
        .unwrap();

        // Card matching kp_doc (should not duplicate) + Card with synthetic kp_card (should synthesize card_group)
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, cloze_answer, explanation, due_at, created_at)
             VALUES ('c1', 'kp_doc', 'd1', 'cloze', 'Slow start {{c1::doubles}}', 'doubles', 'exp1', ?1, ?1)",
            params![&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, knowledge_point_id, deck_id, card_type, question, cloze_answer, explanation, due_at, created_at, importance)
             VALUES ('c2', 'kp_imported', 'd1', 'cloze', 'UDP is {{c1::connectionless}}', 'connectionless', 'UDP has no handshake', ?1, ?1, 2)",
            params![&now],
        )
        .unwrap();

        let units = query_knowledge_units(&conn, Some(&["d1".to_string()])).unwrap();
        assert_eq!(units.len(), 2);
        assert!(units.iter().any(|u| u.kp_id == "kp_doc" && u.source == "kp"));
        let imported = units
            .iter()
            .find(|u| u.kp_id == "kp_imported" && u.source == "card_group")
            .expect("synthesized card_group unit");
        assert_eq!(imported.importance, 2);
        assert!(imported.summary.contains("UDP has no handshake"));
    }

    #[test]
    fn dynamic_attempt_consumes_buffer_and_persists_mastery() {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("init schema");
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO decks (id, name, description, created_at) VALUES ('d1', 'Deck 1', '', ?1)",
            params![&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO dynamic_question_buffer (
                id, deck_id, kp_id, probe_angle, card_type, scenario_tag,
                stem_fingerprint, question, explanation, status, created_at
            ) VALUES ('buf1', 'd1', 'kp1', 'scenario_mcq', 'mcq', 'E-commerce', 'fp1', 'Q?', 'Exp', 'ready', ?1)",
            params![&now],
        )
        .unwrap();

        let attempt = SubmitDynamicAttemptInput {
            trace: Default::default(),
            buffer_id: Some("buf1".to_string()),
            deck_id: "d1".to_string(),
            kp_id: "kp1".to_string(),
            probe_angle: "scenario_mcq".to_string(),
            scenario_tag: "E-commerce".to_string(),
            card_type: "mcq".to_string(),
            question: "Q?".to_string(),
            options: Some(vec!["A".into(), "B".into(), "C".into(), "D".into()]),
            correct_option_index: Some(0),
            cloze_answer: None,
            explanation: "Exp".to_string(),
            user_choice: Some(0),
            is_correct: true,
            confidence: "confident".to_string(),
            rating: 3,
            diagnosed_gap: String::new(),
            elapsed_ms: 2100,
            surface: "overlay".to_string(),
            fsrs_state: 2,
            due_at: now.clone(),
            stability: 3.5,
            difficulty: 5.0,
            elapsed_days: 0,
            scheduled_days: 1,
            learning_steps: 0,
            reps: 1,
            lapses: 0,
            last_review: now,
            mastery_level: "developing".to_string(),
            mastery_score: 45.0,
            dimension_stats_json: r#"{"scenario_mcq":{"attempts":1,"passes":1,"streak":1}}"#.to_string(),
            recent_scenarios_json: r#"[{"scenarioTag":"E-commerce"}]"#.to_string(),
            weak_angles_json: "[]".to_string(),
            misconceptions_json: "[]".to_string(),
        };

        apply_dynamic_attempt_tx(&mut conn, &attempt).expect("apply attempt");

        let buf_status: String = conn
            .query_row(
                "SELECT status FROM dynamic_question_buffer WHERE id = 'buf1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(buf_status, "consumed");

        let mastery_level: String = conn
            .query_row(
                "SELECT mastery_level FROM kp_mastery WHERE deck_id = 'd1' AND kp_id = 'kp1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(mastery_level, "developing");

        let log_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM dynamic_attempt_logs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(log_count, 1);
    }
}
