use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, State};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use super::{emit_data_changed, init_schema, DbState};

static BACKUP_TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn is_secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.contains("api_key")
        || lower.contains("apikey")
        || lower.contains("token")
        || lower.contains("secret")
        || lower.contains("password")
}

fn scrub_json_value(val: &mut serde_json::Value) -> bool {
    match val {
        serde_json::Value::Object(map) => {
            let mut changed = false;
            for (k, v) in map.iter_mut() {
                if is_secret_key(k) {
                    match v {
                        serde_json::Value::String(s) => {
                            if !s.is_empty() {
                                *s = String::new();
                                changed = true;
                            }
                        }
                        serde_json::Value::Object(_) | serde_json::Value::Array(_) => {
                            changed |= scrub_json_value(v);
                        }
                        _ => {}
                    }
                } else {
                    changed |= scrub_json_value(v);
                }
            }
            changed
        }
        serde_json::Value::Array(arr) => {
            let mut changed = false;
            for item in arr.iter_mut() {
                changed |= scrub_json_value(item);
            }
            changed
        }
        serde_json::Value::String(s) => {
            if s.starts_with("dpapi:") {
                *s = String::new();
                true
            } else {
                false
            }
        }
        _ => false,
    }
}

fn scrub_snapshot_secrets(snap_path: &Path) -> Result<(), String> {
    let conn =
        Connection::open(snap_path).map_err(|e| format!("Open snapshot for scrubbing failed: {e}"))?;
    let rows: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare("SELECT key, value_json FROM app_settings")
            .map_err(|e| format!("Query app_settings in snapshot failed: {e}"))?;
        let mapped = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("Read app_settings in snapshot failed: {e}"))?;
        mapped.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };

    for (key, value_json) in rows {
        if is_secret_key(&key) || value_json.starts_with("dpapi:") {
            conn.execute(
                "UPDATE app_settings SET value_json = '' WHERE key = ?1",
                params![&key],
            )
            .map_err(|e| format!("Scrub app_settings key '{key}' failed: {e}"))?;
        } else if let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(&value_json) {
            if scrub_json_value(&mut parsed) {
                let scrubbed_json =
                    serde_json::to_string(&parsed).map_err(|e| format!("Serialize scrubbed '{key}' failed: {e}"))?;
                conn.execute(
                    "UPDATE app_settings SET value_json = ?1 WHERE key = ?2",
                    params![&scrubbed_json, &key],
                )
                .map_err(|e| format!("Update scrubbed '{key}' failed: {e}"))?;
            }
        }
    }
    Ok(())
}

pub(crate) fn export_backup_zip_bytes_with<F>(
    vacuum_fn: F,
    pages_dir: Option<&Path>,
) -> Result<Vec<u8>, String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
    let seq = BACKUP_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let snap_path = std::env::temp_dir().join(format!(
        "playscholar_snap_{}_{ts:x}_{seq}.db",
        std::process::id()
    ));
    let guard = TempFileGuard(snap_path);

    vacuum_fn(&guard.0)?;
    scrub_snapshot_secrets(&guard.0)?;

    let db_bytes = fs::read(&guard.0).map_err(|e| format!("Read snapshot failed: {e}"))?;
    drop(guard);

    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("playscholar.db", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(&db_bytes).map_err(|e| e.to_string())?;

    if let Some(dir) = pages_dir {
        add_dir_to_zip(&mut zip, dir, "pages", options)?;
    }

    let finished = zip.finish().map_err(|e| e.to_string())?;
    Ok(finished.into_inner())
}

#[cfg(test)]
pub(crate) fn export_backup_archive_with<F>(
    vacuum_fn: F,
    pages_dir: Option<&Path>,
) -> Result<String, String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let bytes = export_backup_zip_bytes_with(vacuum_fn, pages_dir)?;
    Ok(BASE64.encode(bytes))
}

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApkgPreviewResult {
    pub field_names: Vec<String>,
    pub sample_rows: Vec<Vec<String>>,
    pub total_notes: usize,
    pub has_media: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VocabFieldMapping {
    pub word_col: usize,
    pub meaning_col: usize,
    pub reading_col: Option<usize>,
    pub phonetic_col: Option<usize>,
    pub pos_col: Option<usize>,
    pub example_col: Option<usize>,
    pub example_translation_col: Option<usize>,
    pub confusables_col: Option<usize>,
}

fn extract_sound_filenames(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = raw;
    while let Some(start) = rest.find("[sound:") {
        let after = &rest[start + 7..];
        if let Some(end) = after.find(']') {
            let fname = after[..end].trim();
            if !fname.is_empty() {
                out.push(fname.to_string());
            }
            rest = &after[end + 1..];
        } else {
            break;
        }
    }
    out
}

fn strip_sound_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("[sound:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 7..];
        if let Some(end) = after.find(']') {
            rest = &after[end + 1..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn sanitize_audio_basename(raw: &str) -> Option<String> {
    let base = Path::new(raw).file_name()?.to_str()?.trim();
    if base.is_empty() || base.contains("..") || base.contains('/') || base.contains('\\') {
        return None;
    }
    Some(base.to_string())
}

fn extract_apkg_field_names(anki_conn: &Connection) -> Vec<String> {
    let models_json: Option<String> = anki_conn
        .query_row("SELECT models FROM col LIMIT 1", [], |r| r.get(0))
        .ok();
    if let Some(raw) = models_json {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(obj) = val.as_object() {
                // Pick the model with the most fields (typical primary note type in a vocab deck)
                let mut best: Vec<String> = Vec::new();
                for (_k, model) in obj {
                    if let Some(flds) = model.get("flds").and_then(|v| v.as_array()) {
                        let names: Vec<String> = flds
                            .iter()
                            .filter_map(|f| f.get("name").and_then(|n| n.as_str()).map(String::from))
                            .collect();
                        if names.len() > best.len() {
                            best = names;
                        }
                    }
                }
                if !best.is_empty() {
                    return best;
                }
            }
        }
    }
    Vec::new()
}

#[tauri::command]
pub fn preview_apkg_fields(apkg_base64: String) -> Result<ApkgPreviewResult, String> {
    let clean = apkg_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(apkg_base64.as_str());
    let bytes = BASE64
        .decode(clean.trim())
        .map_err(|e| format!("Invalid .apkg base64: {e}"))?;

    let reader = Cursor::new(&bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("Invalid .apkg zip: {e}"))?;
    let has_media = archive.by_name("media").is_ok();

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
    let temp_db = std::env::temp_dir().join(format!("playscholar_apkg_prev_{ts:x}.sqlite"));
    fs::write(&temp_db, &db_bytes).map_err(|e| format!("Failed writing temp Anki DB: {e}"))?;

    let result = (|| -> Result<ApkgPreviewResult, String> {
        let anki_conn = Connection::open(&temp_db)
            .map_err(|e| format!("Failed opening Anki SQLite DB: {e}"))?;
        let mut field_names = extract_apkg_field_names(&anki_conn);
        let total_notes: usize = anki_conn
            .query_row("SELECT COUNT(*) FROM notes", [], |r| r.get::<_, i64>(0))
            .unwrap_or(0) as usize;

        let mut stmt = anki_conn
            .prepare("SELECT flds FROM notes LIMIT 5")
            .map_err(|e| format!("Invalid Anki notes table: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;

        let mut sample_rows: Vec<Vec<String>> = Vec::new();
        let mut max_cols = field_names.len();
        for flds in rows.flatten() {
            let cols: Vec<String> = flds
                .split('\x1f')
                .map(|raw| strip_sound_tags(&strip_html_tags(raw)))
                .collect();
            if cols.len() > max_cols {
                max_cols = cols.len();
            }
            sample_rows.push(cols);
        }
        while field_names.len() < max_cols {
            field_names.push(format!("Field {}", field_names.len() + 1));
        }

        Ok(ApkgPreviewResult {
            field_names,
            sample_rows,
            total_notes,
            has_media,
        })
    })();

    let _ = fs::remove_file(&temp_db);
    result
}

#[tauri::command]
pub fn import_apkg_vocab_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    deck_id: String,
    source_title: String,
    apkg_base64: String,
    mapping: VocabFieldMapping,
) -> Result<ApkgImportResult, String> {
    let clean = apkg_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(apkg_base64.as_str());
    let bytes = BASE64
        .decode(clean.trim())
        .map_err(|e| format!("Invalid .apkg base64: {e}"))?;

    let reader = Cursor::new(&bytes);
    let mut archive = ZipArchive::new(reader).map_err(|e| format!("Invalid .apkg zip: {e}"))?;

    // Parse media map: zip_key ("0") -> original filename ("foo.mp3")
    let mut filename_to_zip_key: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    if let Ok(mut media_entry) = archive.by_name("media") {
        let mut media_str = String::new();
        if media_entry.read_to_string(&mut media_str).is_ok() {
            if let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&media_str) {
                for (zip_key, fname) in map {
                    filename_to_zip_key.insert(fname, zip_key);
                }
            }
        }
    }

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
    let temp_db = std::env::temp_dir().join(format!("playscholar_apkg_vocab_{ts:x}.sqlite"));
    fs::write(&temp_db, &db_bytes).map_err(|e| format!("Failed writing temp Anki DB: {e}"))?;

    let raw_rows: Result<Vec<Vec<String>>, String> = (|| -> Result<Vec<Vec<String>>, String> {
        let anki_conn = Connection::open(&temp_db)
            .map_err(|e| format!("Failed opening Anki SQLite DB: {e}"))?;
        let mut stmt = anki_conn
            .prepare("SELECT flds FROM notes")
            .map_err(|e| format!("Invalid Anki notes table: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        Ok(rows
            .flatten()
            .map(|flds| flds.split('\x1f').map(String::from).collect())
            .collect())
    })();
    let _ = fs::remove_file(&temp_db);
    let raw_rows = raw_rows?;

    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
    let audio_dir = app_dir.join("vocab_audio").join(&deck_id);
    let mut audio_dir_created = false;

    let mut extract_audio = |fname: &str| -> Option<String> {
        let zip_key = filename_to_zip_key.get(fname)?;
        let safe_name = sanitize_audio_basename(fname)?;
        if !audio_dir_created {
            let _ = fs::create_dir_all(&audio_dir);
            audio_dir_created = true;
        }
        let dest = audio_dir.join(&safe_name);
        if !dest.exists() {
            if let Ok(mut zentry) = archive.by_name(zip_key) {
                let mut buf = Vec::new();
                if zentry.read_to_end(&mut buf).is_ok() {
                    let _ = fs::write(&dest, &buf);
                } else {
                    return None;
                }
            } else {
                return None;
            }
        }
        Some(safe_name)
    };

    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let ts_ms = Utc::now().timestamp_millis();
    let mut imported_count = 0usize;
    let mut skipped_count = 0usize;

    let get_clean = |cols: &[String], idx: Option<usize>| -> Option<String> {
        let raw = cols.get(idx?)?;
        let cleaned = strip_sound_tags(&strip_html_tags(raw));
        if cleaned.is_empty() { None } else { Some(cleaned) }
    };

    for (idx, cols) in raw_rows.iter().enumerate() {
        let Some(word) = get_clean(cols, Some(mapping.word_col)) else {
            skipped_count += 1;
            continue;
        };
        let Some(meaning) = get_clean(cols, Some(mapping.meaning_col)) else {
            skipped_count += 1;
            continue;
        };
        let reading = get_clean(cols, mapping.reading_col);
        let phonetic = get_clean(cols, mapping.phonetic_col);
        let pos = get_clean(cols, mapping.pos_col);
        let example = get_clean(cols, mapping.example_col);
        let example_translation = get_clean(cols, mapping.example_translation_col);
        let confusables = get_clean(cols, mapping.confusables_col);

        // Scan all columns for [sound:...] references; first sound -> word audio, second -> example audio
        let mut all_sounds: Vec<String> = Vec::new();
        for c in cols {
            for s in extract_sound_filenames(c) {
                if !all_sounds.contains(&s) {
                    all_sounds.push(s);
                }
            }
        }
        let audio_file = all_sounds.first().and_then(|s| extract_audio(s));
        let example_audio_file = all_sounds.get(1).and_then(|s| extract_audio(s));

        let meta_val = serde_json::json!({
            "word": word,
            "reading": reading,
            "phonetic": phonetic,
            "pos": pos,
            "meaning": meaning,
            "example": example,
            "exampleTranslation": example_translation,
            "confusables": confusables,
            "audioFile": audio_file,
            "exampleAudioFile": example_audio_file,
            "frequencyRank": idx + 1,
        });
        let vocab_meta_json = serde_json::to_string(&meta_val).unwrap_or_default();

        let question = format!("{word}\n{{{{c1::{meaning}}}}}");
        let explanation = [
            example.clone().unwrap_or_default(),
            example_translation.clone().unwrap_or_default(),
            confusables.clone().unwrap_or_default(),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
        let speech_a = example.unwrap_or_else(|| meaning.clone());

        let id = format!("apkgv_{ts_ms}_{idx}");
        let kp_id = format!("kp_apkgv_{ts_ms}_{idx}");
        tx.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer,
                fsrs_state, due_at, created_at, importance, vocab_meta_json
            ) VALUES (?1, ?2, ?3, 'cloze', ?4, ?5, ?6, ?7, NULL, NULL, ?8, ?9, ?10, 0, ?11, ?11, 1, ?12)",
            params![
                &id,
                &kp_id,
                &deck_id,
                (idx + 1) as i64,
                &source_title,
                &question,
                &meaning,
                &explanation,
                &word,
                &speech_a,
                &now,
                &vocab_meta_json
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

pub(crate) fn export_backup_zip_bytes(
    app: &AppHandle,
    db: &DbState,
) -> Result<Vec<u8>, String> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    let pages_dir = app_dir.join("pages");

    export_backup_zip_bytes_with(
        |snap_path| {
            let snap_sql = snap_path.to_string_lossy().replace('\'', "''");
            let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
            conn.execute(&format!("VACUUM INTO '{snap_sql}'"), [])
                .map_err(|e| format!("SQLite snapshot failed: {e}"))?;
            Ok(())
        },
        Some(&pages_dir),
    )
}

/// Creates a WAL-consistent full offline backup archive (`.playscholar.zip`) containing
/// `playscholar.db` (via `VACUUM INTO`) and cached courseware slide images (`pages/**`),
/// returned as base64 so the frontend can trigger a standard Save/Download.
#[tauri::command]
pub fn export_full_backup_base64(
    app: AppHandle,
    db: State<'_, DbState>,
) -> Result<String, String> {
    let bytes = export_backup_zip_bytes(&app, &db)?;
    Ok(BASE64.encode(bytes))
}

pub(crate) fn restore_backup_zip_bytes(
    app: &AppHandle,
    db: &DbState,
    bytes: &[u8],
) -> Result<usize, String> {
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

    crate::pomodoro::restore(app);
    if let Some(store)=app.try_state::<super::UndoStore>(){*store.0.lock().unwrap()=None;}
    if let Some(store)=app.try_state::<crate::session_feedback::FeedbackStore>(){*store.tracker.lock().unwrap()=Default::default();}
    emit_data_changed(app);
    Ok(restored_files)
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
    restore_backup_zip_bytes(&app, &db, &bytes)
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

    #[test]
    fn export_backup_scrubs_secrets_and_preserves_cards_and_decks() {
        use crate::db::documents::AiSettings;

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at)
             VALUES ('deck_sec', 'Security Test Deck', 'desc', NULL, 0, ?1)",
            params![&now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (
                id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                question, cloze_answer, options_json, correct_option_index,
                explanation, speech_question, speech_answer, due_at, created_at
             ) VALUES (
                'card_sec_1', 'kp_1', 'deck_sec', 'cloze', 1, 'Slide 1',
                'What is {{c1::TLS}}?', 'TLS', NULL, NULL,
                'Transport Layer Security', '', '', ?1, ?1
             )",
            params![&now],
        )
        .unwrap();

        let ai_json = serde_json::json!({
            "providerPreset": "custom",
            "textBaseUrl": "http://127.0.0.1:11434/v1",
            "textApiKey": "dpapi:AQAAANCMnd8BFdERjHoAwE_secret1",
            "textModel": "qwen2.5",
            "textReasoningEffort": "default",
            "visionSameAsText": false,
            "visionBaseUrl": "https://dashscope.aliyuncs.com/compatible-mode/v1",
            "visionApiKey": "sk-plaintext-vision-key",
            "visionModel": "qwen-vl-plus",
            "chunkSize": 15,
            "externalParserUrl": "http://localhost:5001",
            "externalParserApiKey": "dpapi:AQAAANCMnd8_parser",
            "activeProfileId": "p1",
            "savedProfiles": [
                {
                    "id": "p1",
                    "name": "Local Ollama",
                    "textBaseUrl": "http://127.0.0.1:11434/v1",
                    "textApiKey": "dpapi:AQAAANCMnd8_prof_text",
                    "textModel": "qwen2.5",
                    "textReasoningEffort": "default",
                    "visionSameAsText": false,
                    "visionBaseUrl": "https://api.openai.com/v1",
                    "visionApiKey": "sk-prof-vision",
                    "visionModel": "gpt-4o"
                }
            ]
        })
        .to_string();

        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('ai_settings', ?1)",
            params![&ai_json],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('custom_api_token', 'tok-123')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES ('raw_dpapi_entry', 'dpapi:deadbeef')",
            [],
        )
        .unwrap();

        conn.execute("INSERT INTO study_goals VALUES ('goal1','Reading','deck_mastery','deck_sec',80,NULL,'today')", []).unwrap();
        let b64 = export_backup_archive_with(
            |snap_path| {
                let snap_sql = snap_path.to_string_lossy().replace('\'', "''");
                conn.execute(&format!("VACUUM INTO '{snap_sql}'"), [])
                    .map_err(|e| e.to_string())?;
                Ok(())
            },
            None,
        )
        .unwrap();

        // Ensure original in-memory DB was NOT scrubbed
        let orig_ai: String = conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'ai_settings'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(orig_ai.contains("dpapi:AQAAANCMnd8BFdERjHoAwE_secret1"));

        // Unzip exported backup and open restored DB
        let zip_bytes = BASE64.decode(b64).unwrap();
        let mut archive = ZipArchive::new(Cursor::new(zip_bytes)).unwrap();
        let mut restored_bytes = Vec::new();
        archive
            .by_name("playscholar.db")
            .unwrap()
            .read_to_end(&mut restored_bytes)
            .unwrap();

        let restored_path = std::env::temp_dir().join(format!(
            "playscholar_restore_test_{}.db",
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let _restore_guard = TempFileGuard(restored_path.clone());
        fs::write(&restored_path, &restored_bytes).unwrap();

        let restored_conn = Connection::open(&restored_path).unwrap();
        init_schema(&restored_conn).unwrap();
        let target:i64 = restored_conn.query_row(
            "SELECT target_value FROM study_goals WHERE id='goal1' AND deadline_date IS NULL", [], |r| r.get(0)
        ).unwrap();
        assert_eq!(target,80);

        let deck_name: String = restored_conn
            .query_row("SELECT name FROM decks WHERE id = 'deck_sec'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(deck_name, "Security Test Deck");

        let card_q: String = restored_conn
            .query_row(
                "SELECT question FROM cards WHERE id = 'card_sec_1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(card_q, "What is {{c1::TLS}}?");

        let scrubbed_ai_raw: String = restored_conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'ai_settings'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let scrubbed_ai: AiSettings = serde_json::from_str(&scrubbed_ai_raw).unwrap();
        assert_eq!(scrubbed_ai.text_base_url, "http://127.0.0.1:11434/v1");
        assert_eq!(scrubbed_ai.external_parser_url, "http://localhost:5001");
        assert_eq!(scrubbed_ai.text_api_key, "");
        assert_eq!(scrubbed_ai.vision_api_key, "");
        assert_eq!(scrubbed_ai.external_parser_api_key, "");
        assert_eq!(scrubbed_ai.saved_profiles.len(), 1);
        assert_eq!(scrubbed_ai.saved_profiles[0].text_api_key, "");
        assert_eq!(scrubbed_ai.saved_profiles[0].vision_api_key, "");
        assert_eq!(scrubbed_ai.saved_profiles[0].name, "Local Ollama");

        let scrubbed_token: String = restored_conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'custom_api_token'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(scrubbed_token, "");

        let scrubbed_dpapi: String = restored_conn
            .query_row(
                "SELECT value_json FROM app_settings WHERE key = 'raw_dpapi_entry'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(scrubbed_dpapi, "");
    }
}
