use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;

const PROTOCOL_VERSION: &str = "2024-11-05";
const SERVER_NAME: &str = "playscholar-mcp";
const SERVER_VERSION: &str = "0.1.0";

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, Serialize)]
struct DeckSummary {
    id: String,
    course_id: String,
    deck_kind: String,
    name: String,
    description: String,
    exam_date: Option<String>,
    crunch_mode: bool,
    card_count: i64,
    due_count: i64,
}

#[derive(Debug, Serialize)]
struct DocumentSummary {
    id: String,
    deck_id: String,
    filename: String,
    file_type: String,
    total_pages: i64,
    parse_status: String,
}

#[derive(Debug, Serialize)]
struct DocumentPageSummary {
    page_number: i64,
    raw_text: String,
    page_role: String,
    needs_vision: bool,
    audited: bool,
    kp_count: i64,
}

#[derive(Debug, Serialize)]
struct KnowledgePointSummary {
    id: String,
    deck_id: String,
    document_id: String,
    page_number: i64,
    category: String,
    title: String,
    summary: String,
    source_excerpt: String,
    status: String,
    grounding_status: String,
    grounding_score: f64,
    importance: i64,
    card_count: i64,
    priority_tier: String,
    priority_reason: String,
    exam_evidence: String,
}

#[derive(Debug, Deserialize)]
struct PageAuditUpdate {
    page_number: i64,
    page_role: String,
    audited: bool,
}

#[derive(Debug, Deserialize)]
struct SaveKnowledgePoint {
    page_number: i64,
    #[serde(default = "default_category")]
    category: String,
    title: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    source_excerpt: String,
    grounding_status: Option<String>,
    grounding_score: Option<f64>,
}

fn default_category() -> String {
    "concept".to_string()
}

#[derive(Debug, Deserialize)]
struct SavePageAuditArgs {
    deck_id: String,
    document_id: String,
    #[serde(default)]
    page_updates: Vec<PageAuditUpdate>,
    #[serde(default)]
    knowledge_points: Vec<SaveKnowledgePoint>,
    #[serde(default)]
    replace_pages: Vec<i64>,
}

#[derive(Debug, Deserialize)]
struct ImportCardItem {
    knowledge_point_id: Option<String>,
    card_type: String,
    page_number: Option<i64>,
    source_title: Option<String>,
    question: String,
    cloze_answer: Option<String>,
    options: Option<Vec<String>>,
    correct_option_index: Option<i64>,
    explanation: Option<String>,
    speech_question: Option<String>,
    speech_answer: Option<String>,
    importance: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct ImportCardsArgs {
    deck_id: String,
    document_id: Option<String>,
    cards: Vec<ImportCardItem>,
}

#[derive(Debug, Serialize)]
struct StudyStats {
    total_cards: i64,
    due_count: i64,
    flagged_count: i64,
    total_reviews: i64,
}

fn app_identifier() -> String {
    option_env!("TAURI_CONFIG")
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .and_then(|v| v["identifier"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "com.playscholar.app".to_owned())
}

fn resolve_db_path() -> Result<PathBuf, String> {
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--db" {
            let val = args
                .next()
                .ok_or_else(|| "Missing path after --db".to_string())?;
            return Ok(PathBuf::from(val));
        }
        if let Some(val) = arg.strip_prefix("--db=") {
            if val.is_empty() {
                return Err("Empty path in --db=".to_string());
            }
            return Ok(PathBuf::from(val));
        }
    }

    if let Ok(env_path) = env::var("PLAYSCHOLAR_DB_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }

    #[cfg(windows)]
    {
        let appdata = env::var("APPDATA")
            .map_err(|_| "APPDATA environment variable is not set".to_string())?;
        Ok(PathBuf::from(appdata)
            .join(app_identifier())
            .join("playscholar.db"))
    }

    #[cfg(not(windows))]
    {
        let home = env::var("HOME")
            .map_err(|_| "HOME environment variable is not set".to_string())?;
        Ok(PathBuf::from(home)
            .join(".local")
            .join("share")
            .join(app_identifier())
            .join("playscholar.db"))
    }
}

fn jsonrpc_result(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn jsonrpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        },
    })
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "list_decks",
            "description": "List all PlayScholar decks with card counts and due counts.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "list_documents",
            "description": "List uploaded PDF/PPTX documents, optionally filtered by deck_id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": {
                        "type": "string",
                        "description": "Optional deck ID to filter documents."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "get_document_pages",
            "description": "Get extracted page text and audit metadata for a document (defaults to pages 1..=20).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "document_id": {
                        "type": "string",
                        "description": "Document ID."
                    },
                    "start_page": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "First page number to return (default 1)."
                    },
                    "end_page": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Last page number to return (default 20)."
                    }
                },
                "required": ["document_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "list_knowledge_points",
            "description": "List all knowledge points recorded for a document.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "document_id": {
                        "type": "string",
                        "description": "Document ID."
                    }
                },
                "required": ["document_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "save_page_audit",
            "description": "Save page role/audit status updates and extracted knowledge points into knowledge_points and document_pages.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": { "type": "string" },
                    "document_id": { "type": "string" },
                    "page_updates": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "page_number": { "type": "integer" },
                                "page_role": { "type": "string" },
                                "audited": { "type": "boolean" }
                            },
                            "required": ["page_number", "page_role", "audited"]
                        }
                    },
                    "knowledge_points": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "page_number": { "type": "integer" },
                                "category": { "type": "string" },
                                "title": { "type": "string" },
                                "summary": { "type": "string" },
                                "source_excerpt": { "type": "string" },
                                "grounding_status": { "type": "string" },
                                "grounding_score": { "type": "number" }
                            },
                            "required": ["page_number", "category", "title", "summary", "source_excerpt"]
                        }
                    },
                    "replace_pages": {
                        "type": "array",
                        "items": { "type": "integer" }
                    }
                },
                "required": ["deck_id", "document_id", "page_updates", "knowledge_points", "replace_pages"],
                "additionalProperties": false
            }
        },
        {
            "name": "import_cards",
            "description": "Import or upsert cloze/mcq cards into a deck while preserving FSRS review history when (deck_id, knowledge_point_id, card_type) matches.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": { "type": "string" },
                    "document_id": { "type": "string" },
                    "cards": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "knowledge_point_id": { "type": "string" },
                                "card_type": { "type": "string", "enum": ["cloze", "mcq"] },
                                "page_number": { "type": "integer" },
                                "source_title": { "type": "string" },
                                "question": { "type": "string" },
                                "cloze_answer": { "type": "string" },
                                "options": {
                                    "type": "array",
                                    "items": { "type": "string" }
                                },
                                "correct_option_index": { "type": "integer" },
                                "explanation": { "type": "string" },
                                "speech_question": { "type": "string" },
                                "speech_answer": { "type": "string" },
                                "importance": { "type": "integer", "minimum": 1, "maximum": 3 }
                            },
                            "required": ["card_type", "question"]
                        }
                    }
                },
                "required": ["deck_id", "cards"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_study_stats",
            "description": "Get overall study statistics (total_cards, due_count, flagged_count, total_reviews).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": {
                        "type": "string",
                        "description": "Optional deck ID to scope stats."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "get_curriculum_overview",
            "description": "Get the progressive curriculum modules, lessons, and unlock status for a deck.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": {
                        "type": "string",
                        "description": "Deck ID."
                    }
                },
                "required": ["deck_id"],
                "additionalProperties": false
            }
        },
        {
            "name": "save_curriculum_tree",
            "description": "Import or replace a full progressive curriculum tree (modules -> lessons -> 2-beat teach steps & C1..C5 check/boss cards) for a deck.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deck_id": { "type": "string" },
                    "tree": {
                        "type": "object",
                        "properties": {
                            "metaJson": { "type": "string" },
                            "modules": { "type": "array" }
                        },
                        "required": ["modules"]
                    }
                },
                "required": ["deck_id", "tree"],
                "additionalProperties": false
            }
        }
    ])
}

fn tool_list_decks(conn: &Connection) -> Result<Value, String> {
    let now = Utc::now().to_rfc3339();
    let mut stmt = conn
        .prepare(
            "SELECT
                d.id, COALESCE(d.course_id, ''), COALESCE(d.deck_kind, 'review'),
                d.name, d.description, d.exam_date, d.crunch_mode,
                (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0) AS card_count,
                (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id AND c.suspended = 0
                    AND c.curriculum_locked = 0 AND c.curriculum_retired = 0
                    AND c.due_at <= ?1 AND (c.buried_until IS NULL OR c.buried_until <= ?1)) AS due_count
             FROM decks d
             ORDER BY d.created_at ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![&now], |r| {
            Ok(DeckSummary {
                id: r.get(0)?,
                course_id: r.get(1)?,
                deck_kind: r.get(2)?,
                name: r.get(3)?,
                description: r.get(4)?,
                exam_date: r.get(5)?,
                crunch_mode: r.get::<_, i64>(6)? != 0,
                card_count: r.get(7)?,
                due_count: r.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut decks = Vec::new();
    for item in rows {
        decks.push(item.map_err(|e| e.to_string())?);
    }
    serde_json::to_value(decks).map_err(|e| e.to_string())
}

fn tool_list_documents(conn: &Connection, args: &Value) -> Result<Value, String> {
    let deck_id = args
        .get("deck_id")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());

    let mut docs = Vec::new();
    if let Some(d_id) = deck_id {
        let mut stmt = conn
            .prepare(
                "SELECT id, deck_id, filename, file_type, total_pages, parse_status
                 FROM documents WHERE deck_id = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![d_id], |r| {
                Ok(DocumentSummary {
                    id: r.get(0)?,
                    deck_id: r.get(1)?,
                    filename: r.get(2)?,
                    file_type: r.get(3)?,
                    total_pages: r.get(4)?,
                    parse_status: r.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows {
            docs.push(item.map_err(|e| e.to_string())?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, deck_id, filename, file_type, total_pages, parse_status
                 FROM documents ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(DocumentSummary {
                    id: r.get(0)?,
                    deck_id: r.get(1)?,
                    filename: r.get(2)?,
                    file_type: r.get(3)?,
                    total_pages: r.get(4)?,
                    parse_status: r.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows {
            docs.push(item.map_err(|e| e.to_string())?);
        }
    }

    serde_json::to_value(docs).map_err(|e| e.to_string())
}

fn tool_get_document_pages(conn: &Connection, args: &Value) -> Result<Value, String> {
    let document_id = args
        .get("document_id")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing required parameter: document_id".to_string())?;

    let start_page = args
        .get("start_page")
        .and_then(|v| v.as_i64())
        .unwrap_or(1)
        .max(1);
    let end_page = args
        .get("end_page")
        .and_then(|v| v.as_i64())
        .unwrap_or(20)
        .max(start_page);

    let mut stmt = conn
        .prepare(
            "SELECT page_number, raw_text, page_role, needs_vision, audited, kp_count
             FROM document_pages
             WHERE document_id = ?1 AND page_number >= ?2 AND page_number <= ?3
             ORDER BY page_number ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![document_id, start_page, end_page], |r| {
            Ok(DocumentPageSummary {
                page_number: r.get(0)?,
                raw_text: r.get(1)?,
                page_role: r.get(2)?,
                needs_vision: r.get::<_, i64>(3)? != 0,
                audited: r.get::<_, i64>(4)? != 0,
                kp_count: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut pages = Vec::new();
    for item in rows {
        pages.push(item.map_err(|e| e.to_string())?);
    }

    serde_json::to_value(pages).map_err(|e| e.to_string())
}

fn tool_list_knowledge_points(conn: &Connection, args: &Value) -> Result<Value, String> {
    let document_id = args
        .get("document_id")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing required parameter: document_id".to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT
                kp.id, kp.deck_id, kp.document_id, kp.page_number, kp.category,
                kp.title, kp.summary, kp.source_excerpt, kp.status,
                kp.grounding_status, kp.grounding_score, kp.importance,
                (SELECT COUNT(*) FROM cards c WHERE c.knowledge_point_id = kp.id) AS card_count,
                kp.priority_tier, kp.priority_reason, kp.exam_evidence
             FROM knowledge_points kp
             WHERE kp.document_id = ?1
             ORDER BY kp.page_number ASC, kp.id ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![document_id], |r| {
            Ok(KnowledgePointSummary {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                document_id: r.get(2)?,
                page_number: r.get(3)?,
                category: r.get(4)?,
                title: r.get(5)?,
                summary: r.get(6)?,
                source_excerpt: r.get(7)?,
                status: r.get(8)?,
                grounding_status: r.get(9)?,
                grounding_score: r.get(10)?,
                importance: r.get(11)?,
                card_count: r.get(12)?,
                priority_tier: r
                    .get::<_, Option<String>>(13)?
                    .unwrap_or_else(|| "B".to_string()),
                priority_reason: r.get::<_, Option<String>>(14)?.unwrap_or_default(),
                exam_evidence: r
                    .get::<_, Option<String>>(15)?
                    .unwrap_or_else(|| "courseware".to_string()),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut kps = Vec::new();
    for item in rows {
        kps.push(item.map_err(|e| e.to_string())?);
    }

    serde_json::to_value(kps).map_err(|e| e.to_string())
}

fn tool_save_page_audit(conn: &mut Connection, args: &Value) -> Result<Value, String> {
    let input: SavePageAuditArgs =
        serde_json::from_value(args.clone()).map_err(|e| format!("Invalid arguments: {e}"))?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;

    let mut existing_by_key: HashMap<(i64, String), String> = HashMap::new();
    for page_num in &input.replace_pages {
        let mut stmt = tx
            .prepare(
                "SELECT id, title FROM knowledge_points
                 WHERE document_id = ?1 AND page_number = ?2",
            )
            .map_err(|e| e.to_string())?;
        let found: Vec<(String, String)> = stmt
            .query_map(params![&input.document_id, page_num], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        for (id, title) in found {
            existing_by_key.insert((*page_num, title.trim().to_lowercase()), id);
        }
    }

    let mut kept_ids: HashSet<String> = HashSet::new();
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let mut saved_kp_ids: Vec<String> = Vec::with_capacity(input.knowledge_points.len());

    for (idx, kp) in input.knowledge_points.iter().enumerate() {
        let key = (kp.page_number, kp.title.trim().to_lowercase());
        let g_status = kp.grounding_status.as_deref().unwrap_or("unverified");
        let g_score = kp.grounding_score.unwrap_or(0.0);

        if let Some(existing_id) = existing_by_key.get(&key) {
            kept_ids.insert(existing_id.clone());
            saved_kp_ids.push(existing_id.clone());
            tx.execute(
                "UPDATE knowledge_points
                 SET category = ?1, title = ?2, summary = ?3, source_excerpt = ?4,
                     grounding_status = ?5, grounding_score = ?6
                 WHERE id = ?7",
                params![
                    &kp.category,
                    &kp.title,
                    &kp.summary,
                    &kp.source_excerpt,
                    g_status,
                    g_score,
                    existing_id
                ],
            )
            .map_err(|e| e.to_string())?;
        } else {
            let id = format!("kp_{ts:x}_{idx}");
            kept_ids.insert(id.clone());
            saved_kp_ids.push(id.clone());
            tx.execute(
                "INSERT INTO knowledge_points (
                    id, deck_id, document_id, page_number, category, title, summary,
                    source_excerpt, status, grounding_status, grounding_score, importance
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?10, 1)",
                params![
                    &id,
                    &input.deck_id,
                    &input.document_id,
                    kp.page_number,
                    &kp.category,
                    &kp.title,
                    &kp.summary,
                    &kp.source_excerpt,
                    g_status,
                    g_score
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    for (_, old_id) in existing_by_key {
        if kept_ids.contains(&old_id) {
            continue;
        }
        let card_cnt: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE knowledge_point_id = ?1",
                params![&old_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if card_cnt == 0 {
            let _ = tx.execute(
                "DELETE FROM knowledge_points WHERE id = ?1",
                params![&old_id],
            );
        } else {
            let _ = tx.execute(
                "UPDATE knowledge_points SET status = 'ignored' WHERE id = ?1",
                params![&old_id],
            );
        }
    }

    let mut updated_pages = 0usize;
    for upd in &input.page_updates {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM knowledge_points WHERE document_id = ?1 AND page_number = ?2 AND status = 'active'",
                params![&input.document_id, upd.page_number],
                |r| r.get(0),
            )
            .unwrap_or(0);

        let affected = tx
            .execute(
                "UPDATE document_pages SET page_role = ?1, audited = ?2, kp_count = ?3
                 WHERE document_id = ?4 AND page_number = ?5",
                params![
                    &upd.page_role,
                    if upd.audited { 1 } else { 0 },
                    count,
                    &input.document_id,
                    upd.page_number
                ],
            )
            .map_err(|e| e.to_string())?;
        updated_pages += affected;
    }

    tx.commit().map_err(|e| e.to_string())?;

    Ok(json!({
        "ok": true,
        "saved_knowledge_points": saved_kp_ids.len(),
        "knowledge_point_ids": saved_kp_ids,
        "updated_pages": updated_pages,
    }))
}

fn tool_import_cards(conn: &mut Connection, args: &Value) -> Result<Value, String> {
    let input: ImportCardsArgs =
        serde_json::from_value(args.clone()).map_err(|e| format!("Invalid arguments: {e}"))?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let mut updated = 0usize;
    let mut inserted = 0usize;

    for (idx, item) in input.cards.into_iter().enumerate() {
        if item.card_type != "cloze" && item.card_type != "mcq" {
            return Err(format!(
                "Invalid card_type '{}' at index {idx}: expected 'cloze' or 'mcq'",
                item.card_type
            ));
        }

        let has_explicit_kp = item
            .knowledge_point_id
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let kp_id = item
            .knowledge_point_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("kp_{ts:x}_{idx}"));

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

        let existing_id: Option<String> = if has_explicit_kp {
            tx.query_row(
                "SELECT id FROM cards WHERE deck_id = ?1 AND knowledge_point_id = ?2 AND card_type = ?3 LIMIT 1",
                params![&input.deck_id, &kp_id, &item.card_type],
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
                    importance = ?11
                 WHERE id = ?12",
                params![
                    &input.document_id,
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
                    &ex_id
                ],
            )
            .map_err(|e| e.to_string())?;
            updated += 1;
        } else {
            let id = format!("imp_{ts:x}_{idx}");
            tx.execute(
                "INSERT INTO cards (
                    id, knowledge_point_id, deck_id, document_id, card_type, page_number, source_title,
                    question, cloze_answer, options_json, correct_option_index,
                    explanation, speech_question, speech_answer,
                    fsrs_state, due_at, created_at, importance
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, ?15, ?15, ?16)",
                params![
                    &id,
                    &kp_id,
                    &input.deck_id,
                    &input.document_id,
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
                    importance
                ],
            )
            .map_err(|e| e.to_string())?;
            inserted += 1;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;

    Ok(json!({
        "ok": true,
        "imported_count": inserted + updated,
        "inserted": inserted,
        "updated": updated,
    }))
}

fn tool_get_study_stats(conn: &Connection, args: &Value) -> Result<Value, String> {
    let now_iso = Utc::now().to_rfc3339();
    let scoped_deck = args
        .get("deck_id")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "all");

    let stats = if let Some(d_id) = scoped_deck {
        let total_cards: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE suspended = 0 AND deck_id = ?1",
                params![d_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let due_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards
                 WHERE suspended = 0 AND curriculum_locked = 0 AND curriculum_retired = 0
                   AND deck_id = ?1 AND due_at <= ?2
                   AND (buried_until IS NULL OR buried_until <= ?2)",
                params![d_id, &now_iso],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let flagged_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE flagged_for_review = 1 AND deck_id = ?1",
                params![d_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let total_reviews: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM review_logs r
                 JOIN cards c ON c.id = r.card_id
                 WHERE c.deck_id = ?1",
                params![d_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        StudyStats {
            total_cards,
            due_count,
            flagged_count,
            total_reviews,
        }
    } else {
        let total_cards: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards
                 WHERE suspended = 0
                   AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let due_count: i64 = conn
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
        let flagged_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards
                 WHERE flagged_for_review = 1
                   AND deck_id IN (SELECT id FROM decks WHERE COALESCE(deck_kind, 'review') = 'review')",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let total_reviews: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM review_logs r
                 JOIN cards c ON c.id = r.card_id
                 JOIN decks d ON d.id = c.deck_id
                 WHERE COALESCE(d.deck_kind, 'review') = 'review'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        StudyStats {
            total_cards,
            due_count,
            flagged_count,
            total_reviews,
        }
    };

    let mut out=serde_json::to_value(stats).map_err(|e|e.to_string())?;
    if let Ok(today)=playscholar_lib::db::stats::summary(conn,scoped_deck){
        out["today"]=serde_json::to_value(today).map_err(|e|e.to_string())?;
        if let Ok(n)=conn.query_row("SELECT count(*) FROM actual_reviews r JOIN cards c ON c.id=r.card_id JOIN decks d ON d.id=c.deck_id WHERE (?1 IS NULL AND d.deck_kind='review') OR d.id=?1",[scoped_deck],|r|r.get::<_,i64>(0)){out["total_reviews"]=serde_json::json!(n);}
    }
    Ok(out)
}

fn tool_get_curriculum_overview(conn: &Connection, args: &Value) -> Result<Value, String> {
    let deck_id = args
        .get("deck_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing required parameter: deck_id".to_string())?;
    let ov = playscholar_lib::db::curriculum::get_curriculum_overview_inner(conn, deck_id)?;
    serde_json::to_value(ov).map_err(|e| e.to_string())
}

fn tool_save_curriculum_tree(conn: &mut Connection, args: &Value) -> Result<Value, String> {
    let deck_id = args
        .get("deck_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Missing required parameter: deck_id".to_string())?;
    let tree_val = args
        .get("tree")
        .cloned()
        .ok_or_else(|| "Missing required parameter: tree".to_string())?;
    let tree: playscholar_lib::db::curriculum::ImportCurriculumTreeInput =
        serde_json::from_value(tree_val).map_err(|e| format!("Invalid curriculum tree: {e}"))?;
    let learn_deck_id =
        playscholar_lib::db::curriculum::ensure_course_learn_deck_inner(conn, deck_id)?;
    let ov =
        playscholar_lib::db::curriculum::import_curriculum_tree_inner(conn, &learn_deck_id, &tree)?;
    serde_json::to_value(ov).map_err(|e| e.to_string())
}

fn call_tool(conn: &mut Connection, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_decks" => tool_list_decks(conn),
        "list_documents" => tool_list_documents(conn, args),
        "get_document_pages" => tool_get_document_pages(conn, args),
        "list_knowledge_points" => tool_list_knowledge_points(conn, args),
        "save_page_audit" => tool_save_page_audit(conn, args),
        "import_cards" => tool_import_cards(conn, args),
        "get_study_stats" => tool_get_study_stats(conn, args),
        "get_curriculum_overview" => tool_get_curriculum_overview(conn, args),
        "save_curriculum_tree" => tool_save_curriculum_tree(conn, args),
        _ => Err(format!("Unknown tool: {name}")),
    }
}

fn handle_rpc(conn: &mut Connection, line: &str) -> Option<Value> {
    let req: JsonRpcRequest = match serde_json::from_str(line) {
        Ok(r) => r,
        Err(e) => return Some(jsonrpc_error(Value::Null, -32700, format!("Parse error: {e}"))),
    };

    // Notifications (no id) must not produce a response.
    let id = req.id?;

    let resp = match req.method.as_str() {
        "initialize" => jsonrpc_result(
            id,
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {
                    "tools": {}
                },
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": SERVER_VERSION,
                }
            }),
        ),
        "ping" => jsonrpc_result(id, json!({})),
        "tools/list" => jsonrpc_result(
            id,
            json!({
                "tools": tool_definitions()
            }),
        ),
        "tools/call" => {
            let tool_name = match req.params.get("name").and_then(|v| v.as_str()) {
                Some(n) => n,
                None => {
                    return Some(jsonrpc_error(
                        id,
                        -32602,
                        "Missing required parameter: params.name",
                    ));
                }
            };
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            match call_tool(conn, tool_name, &args) {
                Ok(data) => {
                    let pretty = serde_json::to_string_pretty(&data)
                        .unwrap_or_else(|_| data.to_string());
                    jsonrpc_result(
                        id,
                        json!({
                            "content": [
                                {
                                    "type": "text",
                                    "text": pretty
                                }
                            ]
                        }),
                    )
                }
                Err(err_msg) => jsonrpc_result(
                    id,
                    json!({
                        "content": [
                            {
                                "type": "text",
                                "text": err_msg
                            }
                        ],
                        "isError": true
                    }),
                ),
            }
        }
        other => jsonrpc_error(id, -32601, format!("Method not found: {other}")),
    };

    Some(resp)
}

// Opening another client must not run desktop crash recovery on active sessions.
fn prepare_database(conn: &Connection, path: &std::path::Path) -> Result<(), String> {
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;").map_err(|e| e.to_string())?;
    let migrated:bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='study_epoch')",[], |r|r.get(0)).map_err(|e|e.to_string())?;
    if migrated { return Ok(()); }
    if app_identifier()=="com.playscholar.preview2" && conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='cards')",[],|r|r.get::<_,bool>(0)).map_err(|e|e.to_string())? {
        let backup=path.with_file_name(format!("before-stats-{}.db",Utc::now().timestamp_millis()));
        conn.execute("VACUUM INTO ?1",[backup.to_string_lossy().as_ref()]).map_err(|e|e.to_string())?;
    }
    playscholar_lib::db::init_schema(conn)
}

fn main() {
    let db_path = match resolve_db_path() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("[playscholar-mcp] Failed to resolve DB path: {e}");
            std::process::exit(1);
        }
    };

    if let Some(parent) = db_path.parent() {
        if !parent.as_os_str().is_empty() {
            if let Err(e) = fs::create_dir_all(parent) {
                eprintln!("[playscholar-mcp] Failed to create DB directory: {e}");
                std::process::exit(1);
            }
        }
    }

    let mut conn = match Connection::open(&db_path) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[playscholar-mcp] Failed to open SQLite DB: {e}");
            std::process::exit(1);
        }
    };

    if let Err(e) = prepare_database(&conn,&db_path) {
        eprintln!("[playscholar-mcp] Failed to initialize schema: {e}");
        std::process::exit(1);
    }

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(e) => {
                eprintln!("[playscholar-mcp] stdin read error: {e}");
                break;
            }
        };

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(resp) = handle_rpc(&mut conn, trimmed) {
            if let Ok(serialized) = serde_json::to_string(&resp) {
                if let Err(e) = writeln!(out, "{serialized}").and_then(|_| out.flush()) {
                    eprintln!("[playscholar-mcp] stdout write error: {e}");
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup_mem_db() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        playscholar_lib::db::init_schema(&conn).expect("init_schema");
        conn
    }

    #[test]
    fn stats_client_does_not_end_active_timer() {
        let db=Connection::open_in_memory().unwrap();
        let path=std::path::Path::new(":memory:");
        prepare_database(&db,path).unwrap();
        playscholar_lib::db::stats::focus(&db,"timer","free",100,500,false).unwrap();
        prepare_database(&db,path).unwrap();
        assert!(!db.query_row("SELECT closed FROM study_sessions WHERE id='timer'",[],|r|r.get::<_,bool>(0)).unwrap());
        let stats=tool_get_study_stats(&db,&json!({})).unwrap();
        assert_eq!(stats["today"]["attempts"],0);
    }

    #[test]
    fn test_initialize_notification_and_tools_list() {
        let mut conn = setup_mem_db();

        let init_req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "1.0" }
            }
        })
        .to_string();

        let init_resp = handle_rpc(&mut conn, &init_req).expect("initialize response");
        assert_eq!(init_resp["id"], 1);
        assert_eq!(init_resp["result"]["protocolVersion"], "2024-11-05");
        assert_eq!(init_resp["result"]["serverInfo"]["name"], "playscholar-mcp");

        let notif = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        })
        .to_string();
        assert!(handle_rpc(&mut conn, &notif).is_none());

        let list_req = json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list",
            "params": {}
        })
        .to_string();
        let list_resp = handle_rpc(&mut conn, &list_req).expect("tools/list response");
        let tools = list_resp["result"]["tools"].as_array().expect("tools array");
        assert_eq!(tools.len(), 9);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(names.contains(&"list_decks"));
        assert!(names.contains(&"list_documents"));
        assert!(names.contains(&"get_document_pages"));
        assert!(names.contains(&"list_knowledge_points"));
        assert!(names.contains(&"save_page_audit"));
        assert!(names.contains(&"import_cards"));
        assert!(names.contains(&"get_study_stats"));
        assert!(names.contains(&"get_curriculum_overview"));
        assert!(names.contains(&"save_curriculum_tree"));
    }

    #[test]
    fn test_list_decks_and_import_cards_preserves_fsrs() {
        let mut conn = setup_mem_db();

        let decks_req = json!({
            "jsonrpc": "2.0",
            "id": 10,
            "method": "tools/call",
            "params": {
                "name": "list_decks",
                "arguments": {}
            }
        })
        .to_string();
        let decks_resp = handle_rpc(&mut conn, &decks_req).expect("list_decks response");
        assert!(decks_resp["result"]["isError"].is_null());
        let decks_text = decks_resp["result"]["content"][0]["text"]
            .as_str()
            .expect("decks text");
        let decks: Vec<Value> = serde_json::from_str(decks_text).expect("parse decks json");
        assert!(!decks.is_empty());
        let deck_id = decks[0]["id"].as_str().expect("deck_id").to_string();

        // Import initial card
        let import_req1 = json!({
            "jsonrpc": "2.0",
            "id": 11,
            "method": "tools/call",
            "params": {
                "name": "import_cards",
                "arguments": {
                    "deck_id": deck_id,
                    "cards": [
                        {
                            "knowledge_point_id": "kp_test_1",
                            "card_type": "cloze",
                            "page_number": 3,
                            "source_title": "Lecture 1",
                            "question": "OS stands for {{c1::Operating System}}.",
                            "cloze_answer": "Operating System",
                            "explanation": "Basic definition.",
                            "importance": 2
                        }
                    ]
                }
            }
        })
        .to_string();
        let imp_resp1 = handle_rpc(&mut conn, &import_req1).expect("import_cards 1");
        assert!(imp_resp1["result"]["isError"].is_null());

        // Simulate FSRS progress on the imported card
        conn.execute(
            "UPDATE cards SET fsrs_state = 2, reps = 5, stability = 12.5 WHERE knowledge_point_id = 'kp_test_1'",
            [],
        )
        .expect("simulate fsrs update");

        // Re-import with updated question text; FSRS state must be preserved
        let import_req2 = json!({
            "jsonrpc": "2.0",
            "id": 12,
            "method": "tools/call",
            "params": {
                "name": "import_cards",
                "arguments": {
                    "deck_id": deck_id,
                    "cards": [
                        {
                            "knowledge_point_id": "kp_test_1",
                            "card_type": "cloze",
                            "page_number": 3,
                            "source_title": "Lecture 1",
                            "question": "An OS is an {{c1::Operating System}}.",
                            "cloze_answer": "Operating System",
                            "explanation": "Updated explanation.",
                            "importance": 3
                        }
                    ]
                }
            }
        })
        .to_string();
        let imp_resp2 = handle_rpc(&mut conn, &import_req2).expect("import_cards 2");
        let imp2_text = imp_resp2["result"]["content"][0]["text"]
            .as_str()
            .expect("imp2 text");
        let imp2_val: Value = serde_json::from_str(imp2_text).expect("parse imp2");
        assert_eq!(imp2_val["updated"], 1);
        assert_eq!(imp2_val["inserted"], 0);

        let (question, reps, stability): (String, i64, f64) = conn
            .query_row(
                "SELECT question, reps, stability FROM cards WHERE knowledge_point_id = 'kp_test_1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .expect("query updated card");
        assert_eq!(question, "An OS is an {{c1::Operating System}}.");
        assert_eq!(reps, 5);
        assert!((stability - 12.5).abs() < 1e-6);
    }
}
