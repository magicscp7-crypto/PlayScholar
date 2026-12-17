use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};

use super::{DbState, DATA_CHANGED_EVENT};

fn default_reasoning_effort() -> String {
    "default".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAiProfile {
    pub id: String,
    pub name: String,
    pub text_base_url: String,
    pub text_api_key: String,
    pub text_model: String,
    #[serde(default = "default_reasoning_effort")]
    pub text_reasoning_effort: String,
    #[serde(default)]
    pub vision_same_as_text: bool,
    #[serde(default)]
    pub vision_base_url: String,
    #[serde(default)]
    pub vision_api_key: String,
    #[serde(default)]
    pub vision_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    pub provider_preset: String,
    pub text_base_url: String,
    pub text_api_key: String,
    pub text_model: String,
    #[serde(default = "default_reasoning_effort")]
    pub text_reasoning_effort: String,
    pub vision_same_as_text: bool,
    pub vision_base_url: String,
    pub vision_api_key: String,
    pub vision_model: String,
    pub chunk_size: u32,
    #[serde(default)]
    pub external_parser_url: String,
    #[serde(default)]
    pub external_parser_kind: String,
    #[serde(default)]
    pub external_parser_api_key: String,
    #[serde(default)]
    pub active_profile_id: String,
    #[serde(default)]
    pub saved_profiles: Vec<SavedAiProfile>,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            provider_preset: "custom".to_string(),
            text_base_url: "https://api.deepseek.com/v1".to_string(),
            text_api_key: String::new(),
            text_model: "deepseek-chat".to_string(),
            text_reasoning_effort: default_reasoning_effort(),
            vision_same_as_text: false,
            vision_base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1".to_string(),
            vision_api_key: String::new(),
            vision_model: "qwen-vl-plus".to_string(),
            chunk_size: 15,
            external_parser_kind: String::new(),
            external_parser_url: String::new(),
            external_parser_api_key: String::new(),
            active_profile_id: String::new(),
            saved_profiles: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentRecord {
    pub id: String,
    pub deck_id: String,
    pub course_id: String,
    pub filename: String,
    pub file_type: String,
    pub total_pages: i64,
    pub parse_status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPageRecord {
    pub id: String,
    pub document_id: String,
    pub page_number: i64,
    pub raw_text: String,
    pub image_path: Option<String>,
    pub page_role: String,
    pub needs_vision: bool,
    pub audited: bool,
    pub kp_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgePointRecord {
    pub id: String,
    pub deck_id: String,
    pub document_id: String,
    pub page_number: i64,
    pub category: String,
    pub title: String,
    pub summary: String,
    pub source_pages: Vec<(i64,String)>,
    pub source_excerpt: String,
    pub status: String,
    pub grounding_status: String,
    pub grounding_score: f64,
    pub importance: i64,
    pub card_count: i64,
    pub priority_tier: String,
    pub priority_reason: String,
    pub exam_evidence: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckExamContext {
    pub deck_id: String,
    pub teacher_notes: String,
    pub past_exams: String,
    pub study_depth: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KpPriorityUpdateInput {
    pub id: String,
    pub priority_tier: String,
    pub priority_reason: String,
    pub exam_evidence: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageUploadInput {
    pub page_number: i64,
    pub raw_text: String,
    pub image_base64: Option<String>,
    pub needs_vision: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveKnowledgePointInput {
    pub page_number: i64,
    pub category: String,
    pub title: String,
    pub summary: String,
    pub source_excerpt: String,
    #[serde(default)]
    pub grounding_status: Option<String>,
    #[serde(default)]
    pub grounding_score: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageAuditUpdateInput {
    pub page_number: i64,
    pub page_role: String,
    pub audited: bool,
}

fn pages_dir_for_doc(app: &AppHandle, doc_id: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("pages")
        .join(doc_id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn init_documents_tables(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            filename TEXT NOT NULL,
            file_type TEXT NOT NULL,
            total_pages INTEGER NOT NULL DEFAULT 0,
            parse_status TEXT NOT NULL DEFAULT 'parsed',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS document_pages (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            page_number INTEGER NOT NULL,
            raw_text TEXT NOT NULL DEFAULT '',
            image_path TEXT,
            page_role TEXT NOT NULL DEFAULT 'content',
            needs_vision INTEGER NOT NULL DEFAULT 0,
            audited INTEGER NOT NULL DEFAULT 0,
            kp_count INTEGER NOT NULL DEFAULT 0,
            UNIQUE(document_id, page_number)
        );

        CREATE TABLE IF NOT EXISTS knowledge_points (
            id TEXT PRIMARY KEY,
            deck_id TEXT NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            page_number INTEGER NOT NULL,
            category TEXT NOT NULL DEFAULT 'concept',
            title TEXT NOT NULL,
            summary TEXT NOT NULL DEFAULT '',
            source_excerpt TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active'
        );

        CREATE INDEX IF NOT EXISTS idx_kp_doc_page ON knowledge_points(document_id, page_number);
        ",
    )
    .map_err(|e| format!("documents migration failed: {e}"))?;

    // Safe additive column migrations for cards & knowledge_points
    fn ensure_col(conn: &Connection, table: &str, col: &str, def: &str) -> Result<(), String> {
        let has_col: bool = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .and_then(|mut stmt| {
                let cols: Vec<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))?
                    .filter_map(|r| r.ok())
                    .collect();
                Ok(cols.iter().any(|c| c == col))
            })
            .unwrap_or(false);
        if !has_col {
            conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}"), [])
                .map_err(|e| format!("Failed adding {col} to {table}: {e}"))?;
        }
        Ok(())
    }

    ensure_col(conn, "cards", "document_id", "TEXT")?;
    ensure_col(conn, "cards", "importance", "INTEGER NOT NULL DEFAULT 1")?;
    ensure_col(
        conn,
        "knowledge_points",
        "grounding_status",
        "TEXT NOT NULL DEFAULT 'unverified'",
    )?;
    ensure_col(
        conn,
        "knowledge_points",
        "grounding_score",
        "REAL NOT NULL DEFAULT 0.0",
    )?;
    ensure_col(
        conn,
        "knowledge_points",
        "importance",
        "INTEGER NOT NULL DEFAULT 1",
    )?;
    ensure_col(
        conn,
        "knowledge_points",
        "priority_tier",
        "TEXT NOT NULL DEFAULT 'B'",
    )?;
    ensure_col(
        conn,
        "knowledge_points",
        "priority_reason",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_col(
        conn,
        "knowledge_points",
        "exam_evidence",
        "TEXT NOT NULL DEFAULT 'courseware'",
    )?;

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS deck_exam_contexts (
            deck_id TEXT PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
            teacher_notes TEXT NOT NULL DEFAULT '',
            past_exams TEXT NOT NULL DEFAULT '',
            study_depth TEXT NOT NULL DEFAULT 'full',
            updated_at TEXT NOT NULL
        );
        ",
    )
    .map_err(|e| format!("deck_exam_contexts migration failed: {e}"))?;

    Ok(())
}

#[cfg(target_os = "windows")]
pub(crate) fn protect_secret(plain: &str) -> String {
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    if plain.trim().is_empty() || plain.starts_with("dpapi:") {
        return plain.to_string();
    }
    let mut input = plain.as_bytes().to_vec();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .is_ok()
    };
    if !ok || out_blob.pbData.is_null() {
        return plain.to_string();
    }
    let encrypted =
        unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }.to_vec();
    unsafe {
        let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
    }
    format!("dpapi:{}", BASE64.encode(encrypted))
}

#[cfg(target_os = "windows")]
pub(crate) fn unprotect_secret(stored: &str) -> String {
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let Some(b64) = stored.strip_prefix("dpapi:") else {
        return stored.to_string();
    };
    let Ok(mut encrypted) = BASE64.decode(b64) else {
        return String::new();
    };
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: encrypted.len() as u32,
        pbData: encrypted.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .is_ok()
    };
    if !ok || out_blob.pbData.is_null() {
        return String::new();
    }
    let plain =
        unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }.to_vec();
    unsafe {
        let _ = LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as _));
    }
    String::from_utf8(plain).unwrap_or_default()
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn protect_secret(plain: &str) -> String {
    plain.to_string()
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn unprotect_secret(stored: &str) -> String {
    stored.to_string()
}

#[tauri::command]
pub fn get_ai_settings(db: State<'_, DbState>) -> Result<AiSettings, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let json: Option<String> = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = 'ai_settings'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let mut settings = json
        .and_then(|s| serde_json::from_str::<AiSettings>(&s).ok())
        .unwrap_or_default();
    settings.text_api_key = unprotect_secret(&settings.text_api_key);
    settings.vision_api_key = unprotect_secret(&settings.vision_api_key);
    settings.external_parser_api_key = unprotect_secret(&settings.external_parser_api_key);
    for p in &mut settings.saved_profiles {
        p.text_api_key = unprotect_secret(&p.text_api_key);
        p.vision_api_key = unprotect_secret(&p.vision_api_key);
    }
    Ok(settings)
}

#[tauri::command]
pub fn save_ai_settings(db: State<'_, DbState>, settings: AiSettings) -> Result<AiSettings, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut to_store = settings.clone();
    to_store.text_api_key = protect_secret(&settings.text_api_key);
    to_store.vision_api_key = protect_secret(&settings.vision_api_key);
    to_store.external_parser_api_key = protect_secret(&settings.external_parser_api_key);
    for p in &mut to_store.saved_profiles {
        p.text_api_key = protect_secret(&p.text_api_key);
        p.vision_api_key = protect_secret(&p.vision_api_key);
    }

    let json = serde_json::to_string(&to_store).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO app_settings (key, value_json) VALUES ('ai_settings', ?1)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![&json],
    )
    .map_err(|e| e.to_string())?;
    Ok(settings)
}

#[tauri::command]
pub fn create_document_with_pages(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    filename: String,
    file_type: String,
    pages: Vec<PageUploadInput>,
    replace_id: Option<String>,
) -> Result<DocumentRecord, String> {
    let doc_id=replace_id.clone().unwrap_or_else(||super::generate_id("doc"));
    if !doc_id.chars().all(|c|c.is_ascii_alphanumeric()||c=='_') || pages.is_empty(){return Err("Invalid document".into())}
    let now = Utc::now().to_rfc3339();
    let total_pages = pages.len() as i64;
    let img_dir = pages_dir_for_doc(&app, &doc_id)?;

    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let course_id: String = conn
        .query_row(
            "SELECT COALESCE(course_id, '') FROM decks WHERE id = ?1",
            params![&deck_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    if replace_id.is_some(){
        let n=tx.execute("UPDATE documents SET total_pages=?1 WHERE id=?2 AND deck_id=?3 AND filename=?4",params![total_pages,doc_id,deck_id,filename]).map_err(|e|e.to_string())?;
        if n!=1{return Err("Document mismatch".into())}
    } else {
    tx.execute(
        "INSERT INTO documents (id, deck_id, course_id, filename, file_type, total_pages, parse_status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'parsed', ?7)",
        params![&doc_id, &deck_id, &course_id, &filename, &file_type, total_pages, &now],
    )
    .map_err(|e| e.to_string())?;

    }
    let keep=super::sources::revise(&tx,&doc_id,&pages).map_err(|e|e.to_string())?;
    for page in pages {
        if keep.contains(&page.page_number){continue}
        let mut image_path_str: Option<String> = None;
        if let Some(b64) = page.image_base64 {
            let clean = b64
                .split_once(',')
                .map(|(_, rest)| rest)
                .unwrap_or(b64.as_str());
            if let Ok(bytes) = BASE64.decode(clean) {
                let target = img_dir.join(format!("{}_{}.jpg",super::generate_id("img"), page.page_number));
                if fs::write(&target, bytes).is_ok() {
                    image_path_str = Some(target.to_string_lossy().into_owned());
                }
            }
        }

        let page_id=super::generate_id("page");
        tx.execute(
            "INSERT INTO document_pages (
                id, document_id, page_number, raw_text, image_path, page_role, needs_vision, audited, kp_count
             ) VALUES (?1, ?2, ?3, ?4, ?5, 'content', ?6, 0, 0)",
            params![
                &page_id,
                &doc_id,
                page.page_number,
                &page.raw_text,
                &image_path_str,
                if page.needs_vision { 1 } else { 0 }
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    let _ = app.emit(DATA_CHANGED_EVENT, ());

    Ok(DocumentRecord {
        id: doc_id,
        deck_id,
        course_id,
        filename,
        file_type,
        total_pages,
        parse_status: "parsed".to_string(),
        created_at: now,
    })
}

#[tauri::command]
pub fn list_documents(
    db: State<'_, DbState>,
    course_id: Option<String>,
    deck_id: Option<String>,
) -> Result<Vec<DocumentRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let scoped_course = course_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");
    let scoped_deck = deck_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");

    let mut sql = String::from(
        "SELECT id, deck_id, COALESCE(course_id, ''), filename, file_type, total_pages, parse_status, created_at
         FROM documents WHERE 1=1",
    );
    let mut bind_values: Vec<String> = Vec::new();
    if let Some(cid) = scoped_course {
        bind_values.push(cid.to_string());
        let p = bind_values.len();
        sql.push_str(&format!(
            " AND (course_id = ?{p} OR deck_id IN (SELECT id FROM decks WHERE course_id = ?{p}))"
        ));
    }
    if let Some(did) = scoped_deck {
        bind_values.push(did.to_string());
        sql.push_str(&format!(" AND deck_id = ?{}", bind_values.len()));
    }
    sql.push_str(" ORDER BY created_at DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let params_refs: Vec<&dyn rusqlite::ToSql> =
        bind_values.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    let rows = stmt
        .query_map(params_refs.as_slice(), |r| {
            Ok(DocumentRecord {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                course_id: r.get(2)?,
                filename: r.get(3)?,
                file_type: r.get(4)?,
                total_pages: r.get(5)?,
                parse_status: r.get(6)?,
                created_at: r.get(7)?,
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
pub fn reassign_document_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    document_id: String,
    deck_id: String,
) -> Result<(), String> {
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
    conn.execute(
        "UPDATE documents SET deck_id = ?1, course_id = ?2 WHERE id = ?3",
        params![&deck_id, &course_id, &document_id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE knowledge_points SET deck_id = ?1 WHERE document_id = ?2",
        params![&deck_id, &document_id],
    )
    .map_err(|e| e.to_string())?;
    let _ = app.emit(crate::db::DATA_CHANGED_EVENT, ());
    Ok(())
}

#[tauri::command]
pub fn delete_document(
    app: AppHandle,
    db: State<'_, DbState>,
    document_id: String,
    delete_cards: Option<bool>,
) -> Result<(), String> {
    {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if delete_cards.unwrap_or(false) {
            tx.execute(
                "DELETE FROM cards WHERE document_id = ?1",
                params![&document_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "UPDATE cards SET document_id = NULL WHERE document_id = ?1",
                params![&document_id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute("DELETE FROM documents WHERE id = ?1", params![&document_id])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }

    if let Ok(app_dir) = app.path().app_data_dir() {
        let doc_pages_dir = app_dir.join("pages").join(&document_id);
        if doc_pages_dir.exists() {
            let _ = fs::remove_dir_all(doc_pages_dir);
        }
    }

    let _ = app.emit(DATA_CHANGED_EVENT, ());
    Ok(())
}

#[tauri::command]
pub fn list_document_pages(
    db: State<'_, DbState>,
    document_id: String,
) -> Result<Vec<DocumentPageRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut stmt = conn
        .prepare(
            "SELECT id, document_id, page_number, raw_text, image_path, page_role, needs_vision, audited, kp_count
             FROM document_pages WHERE document_id = ?1 ORDER BY page_number ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![&document_id], |r| {
            Ok(DocumentPageRecord {
                id: r.get(0)?,
                document_id: r.get(1)?,
                page_number: r.get(2)?,
                raw_text: r.get(3)?,
                image_path: r.get(4)?,
                page_role: r.get(5)?,
                needs_vision: r.get::<_, i64>(6)? != 0,
                audited: r.get::<_, i64>(7)? != 0,
                kp_count: r.get(8)?,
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
pub fn list_knowledge_points(
    db: State<'_, DbState>,
    document_id: String,
    target_deck_id: Option<String>,
) -> Result<Vec<KnowledgePointRecord>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let scoped_deck = target_deck_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(str::to_string);
    let mut stmt = conn
        .prepare(
            "SELECT
                kp.id, kp.deck_id, kp.document_id, kp.page_number, kp.category,
                kp.title, kp.summary, kp.source_excerpt, kp.status,
                kp.grounding_status, kp.grounding_score, kp.importance,
                (SELECT COUNT(*) FROM cards c
                  WHERE c.knowledge_point_id = kp.id
                    AND c.deck_id = COALESCE(?2, kp.deck_id)) AS card_count,
                kp.priority_tier, kp.priority_reason, kp.exam_evidence
             FROM knowledge_points kp
             WHERE kp.document_id = ?1
             ORDER BY kp.page_number ASC, kp.id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![&document_id, &scoped_deck], |r| {
            Ok(KnowledgePointRecord {
                id: r.get(0)?,
                deck_id: r.get(1)?,
                document_id: r.get(2)?,
                page_number: r.get(3)?,
                category: r.get(4)?,
                title: r.get(5)?,
                summary: r.get(6)?,
                source_pages:conn.prepare("SELECT page_number,excerpt FROM knowledge_point_sources WHERE kp_id=?1 ORDER BY page_number")?.query_map([r.get::<_,String>(0)?],|s|Ok((s.get(0)?,s.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?,
                source_excerpt: r.get(7)?,
                status: r.get(8)?,
                grounding_status: r.get(9)?,
                grounding_score: r.get(10)?,
                importance: r.get(11)?,
                card_count: r.get(12)?,
                priority_tier: r.get::<_, Option<String>>(13)?.unwrap_or_else(|| "B".to_string()),
                priority_reason: r.get::<_, Option<String>>(14)?.unwrap_or_default(),
                exam_evidence: r
                    .get::<_, Option<String>>(15)?
                    .unwrap_or_else(|| "courseware".to_string()),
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
pub fn save_chunk_audit_result(
    db: State<'_, DbState>,
    deck_id: String,
    document_id: String,
    page_updates: Vec<PageAuditUpdateInput>,
    knowledge_points: Vec<SaveKnowledgePointInput>,
    replace_pages: Vec<i64>,
) -> Result<(), String> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // Collect existing KPs on replaced pages so matching titles preserve their stable ID & importance
    let mut existing_by_key: std::collections::HashMap<(i64, String), (String, i64, String)> =
        std::collections::HashMap::new();
    for page_num in &replace_pages {
        super::sources::detach(&tx,&document_id,*page_num).map_err(|e|e.to_string())?;
        let mut stmt = tx
            .prepare(
                "SELECT id, title, importance, status FROM knowledge_points
                 WHERE document_id = ?1 AND page_number = ?2",
            )
            .map_err(|e| e.to_string())?;
        let found: Vec<(String, String, i64, String)> = stmt
            .query_map(params![&document_id, page_num], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        for (id, title, imp, status) in found {
            existing_by_key.insert((*page_num, title.trim().to_lowercase()), (id, imp, status));
        }
    }

    let mut kept_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();

    for (idx, kp) in knowledge_points.iter().enumerate() {
        let key = (kp.page_number, kp.title.trim().to_lowercase());
        let g_status = kp
            .grounding_status
            .as_deref()
            .unwrap_or("unverified");
        let g_score = kp.grounding_score.unwrap_or(0.0);

        if let Some((existing_id, _imp, _status)) = existing_by_key.get(&key) {
            kept_ids.insert(existing_id.clone());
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
            tx.execute(
                "INSERT INTO knowledge_points (
                    id, deck_id, document_id, page_number, category, title, summary,
                    source_excerpt, status, grounding_status, grounding_score, importance
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?10, 1)",
                params![
                    &id,
                    &deck_id,
                    &document_id,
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

    // Remove obsolete KPs on replaced pages only if they have no generated cards yet;
    // otherwise keep them as 'ignored' so existing FSRS cards stay linked.
    for (_, (old_id, _, _)) in existing_by_key {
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

    for upd in page_updates {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM knowledge_points WHERE document_id = ?1 AND page_number = ?2 AND status = 'active'",
                params![&document_id, upd.page_number],
                |r| r.get(0),
            )
            .unwrap_or(0);

        tx.execute(
            "UPDATE document_pages SET page_role = ?1, audited = ?2, kp_count = ?3
             WHERE document_id = ?4 AND page_number = ?5",
            params![
                &upd.page_role,
                if upd.audited { 1 } else { 0 },
                count,
                &document_id,
                upd.page_number
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    super::sources::merge(&tx,&document_id).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn set_kp_importance(
    app: AppHandle,
    db: State<'_, DbState>,
    kp_id: String,
    importance: i64,
) -> Result<(), String> {
    let clamped = importance.clamp(1, 3);
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    conn.execute(
        "UPDATE knowledge_points SET importance = ?1 WHERE id = ?2",
        params![clamped, &kp_id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE cards SET importance = ?1 WHERE knowledge_point_id = ?2",
        params![clamped, &kp_id],
    )
    .map_err(|e| e.to_string())?;
    let _ = app.emit(DATA_CHANGED_EVENT, ());
    Ok(())
}

#[tauri::command]
pub fn get_deck_exam_context(
    db: State<'_, DbState>,
    deck_id: String,
) -> Result<DeckExamContext, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let row = conn
        .query_row(
            "SELECT deck_id, teacher_notes, past_exams, study_depth
             FROM deck_exam_contexts WHERE deck_id = ?1",
            params![&deck_id],
            |r| {
                Ok(DeckExamContext {
                    deck_id: r.get(0)?,
                    teacher_notes: r.get(1)?,
                    past_exams: r.get(2)?,
                    study_depth: r.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;

    Ok(row.unwrap_or(DeckExamContext {
        deck_id,
        teacher_notes: String::new(),
        past_exams: String::new(),
        study_depth: "full".to_string(),
    }))
}

#[tauri::command]
pub fn save_deck_exam_context(
    db: State<'_, DbState>,
    context: DeckExamContext,
) -> Result<DeckExamContext, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO deck_exam_contexts (deck_id, teacher_notes, past_exams, study_depth, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(deck_id) DO UPDATE SET
           teacher_notes = excluded.teacher_notes,
           past_exams = excluded.past_exams,
           study_depth = excluded.study_depth,
           updated_at = excluded.updated_at",
        params![
            &context.deck_id,
            &context.teacher_notes,
            &context.past_exams,
            &context.study_depth,
            &now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(context)
}

#[tauri::command]
pub fn update_kp_priorities(
    app: AppHandle,
    db: State<'_, DbState>,
    updates: Vec<KpPriorityUpdateInput>,
) -> Result<usize, String> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut updated = 0usize;

    for u in updates {
        let tier = match u.priority_tier.trim().to_uppercase().as_str() {
            "S" => "S",
            "A" => "A",
            "B" => "B",
            "C" => "C",
            "D" => "D",
            _ => "B",
        };
        let imp: i64 = match tier {
            "S" | "A" => 3,
            "B" => 2,
            _ => 1,
        };
        tx.execute(
            "UPDATE knowledge_points
             SET priority_tier = ?1, priority_reason = ?2, exam_evidence = ?3, importance = ?4
             WHERE id = ?5",
            params![tier, &u.priority_reason, &u.exam_evidence, imp, &u.id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE cards SET importance = ?1 WHERE knowledge_point_id = ?2",
            params![imp, &u.id],
        )
        .map_err(|e| e.to_string())?;
        updated += 1;
    }

    tx.commit().map_err(|e| e.to_string())?;
    let _ = app.emit(DATA_CHANGED_EVENT, ());
    Ok(updated)
}

/// Appends newly discovered missing KPs from Independent Reverse Audit without removing existing KPs.
#[tauri::command]
pub fn append_missing_knowledge_points(
    db: State<'_, DbState>,
    deck_id: String,
    document_id: String,
    knowledge_points: Vec<SaveKnowledgePointInput>,
) -> Result<usize, String> {
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let mut added = 0usize;
    let mut touched_pages = std::collections::HashSet::<i64>::new();

    for (idx, kp) in knowledge_points.iter().enumerate() {
        let dup: Option<String> = tx
            .query_row(
                "SELECT id FROM knowledge_points
                 WHERE document_id = ?1 AND page_number = ?2 AND lower(trim(title)) = lower(trim(?3))
                 LIMIT 1",
                params![&document_id, kp.page_number, &kp.title],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if dup.is_some() {
            continue;
        }
        let id = format!("kp_rev_{ts:x}_{idx}");
        let g_status = kp.grounding_status.as_deref().unwrap_or("unverified");
        let g_score = kp.grounding_score.unwrap_or(0.0);
        tx.execute(
            "INSERT INTO knowledge_points (
                id, deck_id, document_id, page_number, category, title, summary,
                source_excerpt, status, grounding_status, grounding_score, importance,
                priority_tier, priority_reason, exam_evidence
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?10, 2, 'C', '反向审计补漏', 'courseware')",
            params![
                &id,
                &deck_id,
                &document_id,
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
        touched_pages.insert(kp.page_number);
        added += 1;
    }

    for page_num in touched_pages {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM knowledge_points
                 WHERE document_id = ?1 AND page_number = ?2 AND status = 'active'",
                params![&document_id, page_num],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let _ = tx.execute(
            "UPDATE document_pages SET kp_count = ?1 WHERE document_id = ?2 AND page_number = ?3",
            params![count, &document_id, page_num],
        );
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(added)
}

#[tauri::command]
pub fn toggle_knowledge_point_status(
    app: AppHandle,
    db: State<'_, DbState>,
    kp_id: String,
    status: String,
) -> Result<(), String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let target: Option<(String, i64)> = conn
        .query_row(
            "SELECT document_id, page_number FROM knowledge_points WHERE id = ?1",
            params![&kp_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE knowledge_points SET status = ?1 WHERE id = ?2",
        params![&status, &kp_id],
    )
    .map_err(|e| e.to_string())?;

    if let Some((doc_id, page_num)) = target {
        let active_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM knowledge_points WHERE document_id = ?1 AND page_number = ?2 AND status = 'active'",
                params![&doc_id, page_num],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let _ = conn.execute(
            "UPDATE document_pages SET kp_count = ?1 WHERE document_id = ?2 AND page_number = ?3",
            params![active_count, &doc_id, page_num],
        );
    }

    let _ = app.emit(crate::db::DATA_CHANGED_EVENT, ());
    Ok(())
}

#[tauri::command]
pub fn get_page_image_data_url(
    db: State<'_, DbState>,
    document_id: String,
    page_number: i64,
) -> Result<Option<String>, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let path_str: Option<String> = conn
        .query_row(
            "SELECT image_path FROM document_pages WHERE document_id = ?1 AND page_number = ?2",
            params![&document_id, page_number],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .flatten();

    let Some(path) = path_str else {
        return Ok(None);
    };

    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(_) => return Ok(None),
    };
    Ok(Some(format!("data:image/jpeg;base64,{}", BASE64.encode(bytes))))
}
