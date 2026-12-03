use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use super::{emit_data_changed, init_schema, DbState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApkgImportResult {
    pub deck_id: String,
    pub imported_count: usize,
    pub skipped_count: usize,
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    let normalized = input
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</div>", "\n")
        .replace("</p>", "\n");
    for ch in normalized.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Parses an Anki `.apkg` zip archive (reading `collection.anki21` or `collection.anki2`)
/// and returns `(question, cloze_answer, explanation)` tuples.
pub(crate) fn parse_apkg_notes(apkg_bytes: &[u8]) -> Result<Vec<(String, Option<String>, String)>, String> {
    let reader = Cursor::new(apkg_bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("Invalid .apkg zip: {e}"))?;

    let db_entry_name = if archive.by_name("collection.anki21").is_ok() {
        "collection.anki21"
    } else if archive.by_name("collection.anki2").is_ok() {
        "collection.anki2"
    } else {
        return Err("No collection.anki21 or collection.anki2 found in .apkg".to_string());
    };

    let mut db_bytes = Vec::new();
    {
        let mut entry = archive
            .by_name(db_entry_name)
            .map_err(|e| format!("Failed reading {db_entry_name}: {e}"))?;
        entry
            .read_to_end(&mut db_bytes)
            .map_err(|e| format!("Failed extracting Anki DB: {e}"))?;
    }

    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let temp_db = std::env::temp_dir().join(format!("playscholar_apkg_{ts:x}.sqlite"));
    fs::write(&temp_db, &db_bytes).map_err(|e| format!("Failed writing temp Anki DB: {e}"))?;

    let parse_res = (|| -> Result<Vec<(String, Option<String>, String)>, String> {
        let anki_conn = Connection::open(&temp_db)
            .map_err(|e| format!("Failed opening Anki SQLite DB: {e}"))?;
        let mut stmt = anki_conn
            .prepare("SELECT flds FROM notes")
            .map_err(|e| format!("Invalid Anki notes table: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;

        let mut results = Vec::new();
        for flds in rows.flatten() {
            let fields: Vec<String> = flds
                .split('\x1f')
                .map(strip_html_tags)
                .filter(|s| !s.is_empty())
                .collect();
            if fields.is_empty() {
                continue;
            }
            let front = &fields[0];
            let back = fields.get(1).cloned().unwrap_or_default();
            let extra = if fields.len() > 2 {
                fields[2..].join("\n")
            } else {
                String::new()
            };

            if front.contains("{{c") && front.contains("::") {
                // Native Anki cloze note
                let explanation = [back, extra]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                results.push((front.clone(), None, explanation));
            } else if !back.is_empty() {
                // Basic Front/Back note -> PlayScholar Cloze card
                let question = format!("{front}\n{{{{c1::{back}}}}}");
                results.push((question, Some(back), extra));
            }
        }
        Ok(results)
    })();

    let _ = fs::remove_file(&temp_db);
    parse_res
}

/// Imports a binary Anki `.apkg` package directly into `deck_id`.
#[tauri::command]
pub fn import_apkg_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    source_title: String,
    apkg_base64: String,
) -> Result<ApkgImportResult, String> {
    let clean = apkg_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(apkg_base64.as_str());
    let bytes = BASE64
        .decode(clean.trim())
        .map_err(|e| format!("Invalid .apkg base64: {e}"))?;

    let notes = parse_apkg_notes(&bytes)?;
    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let ts = Utc::now().timestamp_millis();

    let mut imported_count = 0usize;
    let mut skipped_count = 0usize;

    for (idx, (question, cloze_answer, explanation)) in notes.into_iter().enumerate() {
        if question.trim().is_empty() {
            skipped_count += 1;
            continue;
        }
        let id = format!("apkg_{ts}_{idx}");
        let kp_id = format!("kp_apkg_{ts}_{idx}");
        let speech_a = cloze_answer.clone().unwrap_or_else(|| explanation.clone());
        tx.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at, importance
            ) VALUES (?1, ?2, ?3, 'cloze', 1, ?4, ?5, ?6, NULL, NULL, ?7, ?8, ?9, 0, ?10, ?10, 1)",
            params![
                &id,
                &kp_id,
                &deck_id,
                &source_title,
                &question,
                &cloze_answer,
                &explanation,
                &question,
                &speech_a,
                &now
            ],
        )
        .map_err(|e| e.to_string())?;
        imported_count += 1;
    }

    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);

    Ok(ApkgImportResult {
        deck_id,
        imported_count,
        skipped_count,
    })
}

fn add_dir_to_zip(
    zip: &mut ZipWriter<Cursor<Vec<u8>>>,
    root_dir: &Path,
    prefix: &str,
    options: SimpleFileOptions,
) -> Result<(), String> {
    if !root_dir.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(root_dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let zip_path = format!("{prefix}/{name}");
        if path.is_dir() {
            add_dir_to_zip(zip, &path, &zip_path, options)?;
        } else if path.is_file() {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            zip.start_file(&zip_path, options).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Creates a WAL-consistent full offline backup archive (`.playscholar.zip`) containing
/// `playscholar.db` (via `VACUUM INTO`) and cached courseware slide images (`pages/**`),
/// returned as base64 so the frontend can trigger a standard Save/Download.
#[tauri::command]
pub fn export_full_backup_base64(
    app: AppHandle,
    db: State<'_, DbState>,
) -> Result<String, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let snap_path = std::env::temp_dir().join(format!("playscholar_snap_{ts:x}.db"));
    let snap_sql = snap_path.to_string_lossy().replace('\'', "''");

    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        conn.execute(&format!("VACUUM INTO '{snap_sql}'"), [])
            .map_err(|e| format!("SQLite snapshot failed: {e}"))?;
    }

    let db_bytes = fs::read(&snap_path).map_err(|e| format!("Read snapshot failed: {e}"))?;
    let _ = fs::remove_file(&snap_path);

    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("playscholar.db", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(&db_bytes).map_err(|e| e.to_string())?;

    let pages_dir = app_dir.join("pages");
    add_dir_to_zip(&mut zip, &pages_dir, "pages", options)?;

    let finished = zip.finish().map_err(|e| e.to_string())?;
    Ok(BASE64.encode(finished.into_inner()))
}

/// Restores a full `.playscholar.zip` backup into app_data_dir and reloads the SQLite connection.
#[tauri::command]
pub fn import_full_backup_base64(
    app: AppHandle,
    db: State<'_, DbState>,
    zip_base64: String,
) -> Result<usize, String> {
    let clean = zip_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(zip_base64.as_str());
    let bytes = BASE64
        .decode(clean.trim())
        .map_err(|e| format!("Invalid backup base64: {e}"))?;

    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("Invalid backup zip: {e}"))?;

    let mut db_bytes = Vec::new();
    {
        let mut db_entry = archive
            .by_name("playscholar.db")
            .map_err(|_| "Backup archive missing playscholar.db".to_string())?;
        db_entry
            .read_to_end(&mut db_bytes)
            .map_err(|e| format!("Failed reading playscholar.db: {e}"))?;
    }

    if !db_bytes.starts_with(b"SQLite format 3\0") {
        return Err("playscholar.db inside archive is not a valid SQLite 3 database".to_string());
    }

    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;

    // Extract pages/* safely (strictly rejecting path traversal)
    let mut restored_files = 1usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        if !name.starts_with("pages/") || entry.is_dir() {
            continue;
        }
        let Some(enclosed) = entry.enclosed_name().map(PathBuf::from) else {
            continue;
        };
        let target = app_dir.join(enclosed);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out_file = File::create(&target).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
        restored_files += 1;
    }

    // Swap SQLite connection atomically under Mutex
    let db_path = app_dir.join("playscholar.db");
    {
        let mut conn_guard = db.0.lock().unwrap_or_else(|e| e.into_inner());
        // Replace with in-memory temp connection first so Windows releases file handles on playscholar.db
        if let Ok(temp_mem) = Connection::open_in_memory() {
            *conn_guard = temp_mem;
        }
        let _ = fs::remove_file(app_dir.join("playscholar.db-wal"));
        let _ = fs::remove_file(app_dir.join("playscholar.db-shm"));
        fs::write(&db_path, &db_bytes).map_err(|e| format!("Failed writing restored DB: {e}"))?;
        let new_conn = Connection::open(&db_path).map_err(|e| format!("Reopen DB failed: {e}"))?;
        init_schema(&new_conn)?;
        *conn_guard = new_conn;
    }

    emit_data_changed(&app);
    Ok(restored_files)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_apkg_cloze_and_basic_notes() {
        let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
        let tmp_db = std::env::temp_dir().join(format!("test_anki_{ts:x}.sqlite"));
        {
            let conn = Connection::open(&tmp_db).unwrap();
            conn.execute_batch(
                "CREATE TABLE notes (id INTEGER PRIMARY KEY, flds TEXT NOT NULL);
                 INSERT INTO notes VALUES (1, 'What is <b>TCP</b>?\x1fTransmission Control Protocol\x1fLayer 4');
                 INSERT INTO notes VALUES (2, 'Merge sort is {{c1::O(n log n)}}.\x1fMaster Theorem');",
            )
            .unwrap();
        }
        let db_bytes = fs::read(&tmp_db).unwrap();
        let _ = fs::remove_file(&tmp_db);

        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file("collection.anki21", opts).unwrap();
        zip.write_all(&db_bytes).unwrap();
        let apkg_bytes = zip.finish().unwrap().into_inner();

        let notes = parse_apkg_notes(&apkg_bytes).unwrap();
        assert_eq!(notes.len(), 2);
        assert!(notes[0].0.contains("What is TCP?"));
        assert_eq!(notes[0].1.as_deref(), Some("Transmission Control Protocol"));
        assert_eq!(notes[0].2, "Layer 4");
        assert!(notes[1].0.contains("{{c1::O(n log n)}}"));
        assert_eq!(notes[1].2, "Master Theorem");
    }
}
