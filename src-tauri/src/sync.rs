use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::net::IpAddr;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::backup::{export_backup_zip_bytes, restore_backup_zip_bytes};
use crate::db::documents::{protect_secret, unprotect_secret};
use crate::db::{DbState, DATA_CHANGED_EVENT};

const SYNC_SETTINGS_KEY: &str = "sync_config_v1";
const AI_SETTINGS_KEY: &str = "ai_settings";
const MAX_WEBDAV_DOWNLOAD_BYTES: usize = 100 * 1024 * 1024; // 100 MB

fn default_remote_filename() -> String {
    "playscholar-sync.zip".to_string()
}

fn default_ankiconnect_url() -> String {
    "http://127.0.0.1:8765".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct WebDavConfig {
    pub enabled: bool,
    pub endpoint_url: String,
    pub username: String,
    pub password: String,
    #[serde(default = "default_remote_filename")]
    pub remote_filename: String,
    pub auto_pull_on_start: bool,
    pub auto_push_on_exit: bool,
    pub last_synced_at: Option<String>,
}

impl Default for WebDavConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            endpoint_url: String::new(),
            username: String::new(),
            password: String::new(),
            remote_filename: default_remote_filename(),
            auto_pull_on_start: false,
            auto_push_on_exit: false,
            last_synced_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct AnkiConnectConfig {
    #[serde(default = "default_ankiconnect_url")]
    pub url: String,
    pub api_key: String,
    pub last_anki_deck: String,
}

impl Default for AnkiConnectConfig {
    fn default() -> Self {
        Self {
            url: default_ankiconnect_url(),
            api_key: String::new(),
            last_anki_deck: String::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct SyncSettings {
    pub webdav: WebDavConfig,
    pub anki_connect: AnkiConnectConfig,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavTestResult {
    pub ok: bool,
    pub status: u16,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavPushResult {
    pub ok: bool,
    pub bytes_uploaded: usize,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavPullResult {
    pub ok: bool,
    pub bytes_downloaded: usize,
    pub safety_backup_path: String,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiConnectPingResult {
    pub ok: bool,
    pub version: Option<u64>,
    pub decks: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiConnectPullResult {
    pub imported: usize,
    pub updated: usize,
    pub skipped: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnkiConnectPushResult {
    pub added: usize,
    pub skipped: usize,
    pub failed: usize,
}

fn normalize_host(host: &str) -> String {
    host.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase()
}

/// Validates a WebDAV endpoint URL: requires `http` or `https` and rejects
/// link-local (`169.254.0.0/16`, `fe80::/10`), unspecified (`0.0.0.0/8`, `::`),
/// multicast, and broadcast addresses.
pub(crate) fn validate_webdav_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("WebDAV endpoint URL is required".to_string());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid WebDAV URL: {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!("Unsupported WebDAV URL scheme: {scheme}"));
    }
    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "WebDAV URL missing host".to_string())?;
    let host = normalize_host(raw_host);
    if host.is_empty() {
        return Err("WebDAV URL missing host".to_string());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        match ip {
            IpAddr::V4(v4) => {
                let octets = v4.octets();
                if v4.is_unspecified()
                    || octets[0] == 0
                    || v4.is_link_local()
                    || v4.is_multicast()
                    || v4.is_broadcast()
                {
                    return Err(format!("Blocked WebDAV IP address: {v4}"));
                }
            }
            IpAddr::V6(v6) => {
                if let Some(v4) = v6.to_ipv4_mapped() {
                    let octets = v4.octets();
                    if v4.is_unspecified()
                        || octets[0] == 0
                        || v4.is_link_local()
                        || v4.is_multicast()
                        || v4.is_broadcast()
                    {
                        return Err(format!("Blocked WebDAV IPv4-mapped address: {v6}"));
                    }
                }
                let segs = v6.segments();
                if v6.is_unspecified() || v6.is_multicast() || (segs[0] & 0xffc0) == 0xfe80 {
                    return Err(format!("Blocked WebDAV IPv6 address: {v6}"));
                }
            }
        }
    }
    Ok(parsed)
}

/// Normalizes trailing slashes and appends a sanitized single-segment filename,
/// rejecting path traversal (`..`, `/`, `\`, null bytes).
pub(crate) fn build_webdav_target_url(
    endpoint_url: &str,
    remote_filename: &str,
) -> Result<reqwest::Url, String> {
    let base = validate_webdav_url(endpoint_url)?;
    let filename = {
        let trimmed = remote_filename.trim();
        if trimmed.is_empty() {
            default_remote_filename()
        } else {
            trimmed.to_string()
        }
    };
    if filename == "."
        || filename == ".."
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains('\0')
    {
        return Err(format!("Invalid remote filename: {filename}"));
    }
    let mut base_str = base.as_str().to_string();
    if !base_str.ends_with('/') {
        base_str.push('/');
    }
    base_str.push_str(&filename);
    validate_webdav_url(&base_str)
}

/// Strictly validates AnkiConnect URL: allows ONLY loopback `http://127.0.0.1:...`,
/// `http://localhost:...`, or `http://[::1]:...`.
pub(crate) fn validate_ankiconnect_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AnkiConnect URL is required".to_string());
    }
    let parsed =
        reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid AnkiConnect URL: {e}"))?;
    if parsed.scheme() != "http" {
        return Err(format!(
            "AnkiConnect only allows http:// loopback URLs, got: {}",
            parsed.scheme()
        ));
    }
    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "AnkiConnect URL missing host".to_string())?;
    let host = normalize_host(raw_host);
    if host != "127.0.0.1" && host != "localhost" && host != "::1" {
        return Err(format!(
            "AnkiConnect only allows loopback hosts (127.0.0.1, localhost, [::1]), rejected: {host}"
        ));
    }
    Ok(parsed)
}

fn load_sync_settings_from_conn(conn: &Connection) -> SyncSettings {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = ?1",
            params![SYNC_SETTINGS_KEY],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let mut settings: SyncSettings = raw
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();
    if settings.webdav.remote_filename.trim().is_empty() {
        settings.webdav.remote_filename = default_remote_filename();
    }
    if settings.anki_connect.url.trim().is_empty() {
        settings.anki_connect.url = default_ankiconnect_url();
    }
    settings.webdav.password = unprotect_secret(&settings.webdav.password);
    settings.anki_connect.api_key = unprotect_secret(&settings.anki_connect.api_key);
    settings
}

fn save_sync_settings_to_conn(
    conn: &Connection,
    mut settings: SyncSettings,
) -> Result<SyncSettings, String> {
    if settings.webdav.remote_filename.trim().is_empty() {
        settings.webdav.remote_filename = default_remote_filename();
    }
    if settings.anki_connect.url.trim().is_empty() {
        settings.anki_connect.url = default_ankiconnect_url();
    }
    let mut to_store = settings.clone();
    to_store.webdav.password = protect_secret(&to_store.webdav.password);
    to_store.anki_connect.api_key = protect_secret(&to_store.anki_connect.api_key);
    let json_str = serde_json::to_string(&to_store).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
        params![SYNC_SETTINGS_KEY, &json_str],
    )
    .map_err(|e| e.to_string())?;
    Ok(settings)
}

fn update_last_synced_at(db: &DbState, synced_at: &str) {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let mut current = load_sync_settings_from_conn(&conn);
    current.webdav.last_synced_at = Some(synced_at.to_string());
    let _ = save_sync_settings_to_conn(&conn, current);
}

#[tauri::command]
pub fn get_sync_settings(db: State<'_, DbState>) -> Result<SyncSettings, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    Ok(load_sync_settings_from_conn(&conn))
}

#[tauri::command]
pub fn save_sync_settings(
    db: State<'_, DbState>,
    settings: SyncSettings,
) -> Result<SyncSettings, String> {
    let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    save_sync_settings_to_conn(&conn, settings)
}

fn apply_basic_auth(
    builder: reqwest::RequestBuilder,
    username: &str,
    password: &str,
) -> reqwest::RequestBuilder {
    if username.trim().is_empty() && password.is_empty() {
        builder
    } else {
        builder.basic_auth(username.trim(), Some(password))
    }
}

#[tauri::command]
pub async fn test_webdav_connection(config: WebDavConfig) -> Result<WebDavTestResult, String> {
    let url = validate_webdav_url(&config.endpoint_url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let propfind = reqwest::Method::from_bytes(b"PROPFIND")
        .map_err(|e| format!("Invalid PROPFIND method: {e}"))?;
    let req = apply_basic_auth(
        client.request(propfind, url.clone()).header("Depth", "0"),
        &config.username,
        &config.password,
    );
    let mut resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return Ok(WebDavTestResult {
                ok: false,
                status: 0,
                message: format!("Connection failed: {e}"),
            });
        }
    };

    if resp.status().as_u16() == 405 || resp.status().as_u16() == 501 {
        let opt_req = apply_basic_auth(
            client.request(reqwest::Method::OPTIONS, url),
            &config.username,
            &config.password,
        );
        resp = match opt_req.send().await {
            Ok(r) => r,
            Err(e) => {
                return Ok(WebDavTestResult {
                    ok: false,
                    status: 0,
                    message: format!("OPTIONS fallback failed: {e}"),
                });
            }
        };
    }

    let status = resp.status();
    let code = status.as_u16();
    let ok = status.is_success();
    let message = if ok {
        format!("Connected (HTTP {code})")
    } else {
        format!(
            "HTTP {code} {}",
            status.canonical_reason().unwrap_or("Error")
        )
    };
    Ok(WebDavTestResult {
        ok,
        status: code,
        message,
    })
}

#[tauri::command]
pub async fn webdav_push_backup(
    app: AppHandle,
    db: State<'_, DbState>,
    config: WebDavConfig,
) -> Result<WebDavPushResult, String> {
    let target_url = build_webdav_target_url(&config.endpoint_url, &config.remote_filename)?;
    let zip_bytes = export_backup_zip_bytes(&app, &db)?;
    let bytes_uploaded = zip_bytes.len();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let req = apply_basic_auth(
        client
            .put(target_url)
            .header("Content-Type", "application/zip")
            .body(zip_bytes),
        &config.username,
        &config.password,
    );

    let resp = req
        .send()
        .await
        .map_err(|e| format!("WebDAV upload failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let snippet = resp.text().await.unwrap_or_default();
        let trimmed: String = snippet.chars().take(180).collect();
        return Err(format!("WebDAV PUT failed (HTTP {status}): {trimmed}"));
    }

    let synced_at = Utc::now().to_rfc3339();
    update_last_synced_at(&db, &synced_at);

    Ok(WebDavPushResult {
        ok: true,
        bytes_uploaded,
        synced_at,
    })
}

fn read_raw_app_setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value_json FROM app_settings WHERE key = ?1",
        params![key],
        |r| r.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
}

fn ai_settings_has_scrubbed_keys(raw_json: &str) -> bool {
    let Ok(val) = serde_json::from_str::<Value>(raw_json) else {
        return true;
    };
    let text_empty = val
        .get("textApiKey")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().is_empty())
        .unwrap_or(true);
    let vision_empty = val
        .get("visionApiKey")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().is_empty())
        .unwrap_or(true);
    text_empty && vision_empty
}

#[tauri::command]
pub async fn webdav_pull_backup(
    app: AppHandle,
    db: State<'_, DbState>,
    config: WebDavConfig,
) -> Result<WebDavPullResult, String> {
    let target_url = build_webdav_target_url(&config.endpoint_url, &config.remote_filename)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let req = apply_basic_auth(client.get(target_url), &config.username, &config.password);
    let resp = req
        .send()
        .await
        .map_err(|e| format!("WebDAV download failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("WebDAV GET failed (HTTP {status})"));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_WEBDAV_DOWNLOAD_BYTES {
            return Err(format!(
                "Remote backup exceeds 100 MB limit ({} bytes)",
                len
            ));
        }
    }

    let remote_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading remote backup body: {e}"))?;
    if remote_bytes.len() > MAX_WEBDAV_DOWNLOAD_BYTES {
        return Err(format!(
            "Remote backup exceeds 100 MB limit ({} bytes)",
            remote_bytes.len()
        ));
    }
    let bytes_downloaded = remote_bytes.len();

    // Preserve local secret-bearing settings before overwriting DB
    let (prev_sync_raw, prev_ai_raw) = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        (
            read_raw_app_setting(&conn, SYNC_SETTINGS_KEY),
            read_raw_app_setting(&conn, AI_SETTINGS_KEY),
        )
    };

    // Create local safety snapshot BEFORE restoring remote backup
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    let safety_dir = app_dir.join("sync_backups");
    fs::create_dir_all(&safety_dir)
        .map_err(|e| format!("Failed creating sync_backups dir: {e}"))?;
    let stamp = Utc::now().format("%Y%m%d-%H%M%S");
    let safety_path = safety_dir.join(format!("pre-pull-{stamp}.playscholar.zip"));
    let local_snapshot = export_backup_zip_bytes(&app, &db)?;
    fs::write(&safety_path, &local_snapshot)
        .map_err(|e| format!("Failed writing safety backup: {e}"))?;

    // Restore remote backup
    restore_backup_zip_bytes(&app, &db, &remote_bytes)?;

    let synced_at = Utc::now().to_rfc3339();
    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(sync_raw) = prev_sync_raw {
            let _ = conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
                params![SYNC_SETTINGS_KEY, &sync_raw],
            );
        }
        if let Some(ai_raw) = prev_ai_raw {
            let restored_ai = read_raw_app_setting(&conn, AI_SETTINGS_KEY);
            let should_restore_ai = restored_ai
                .as_deref()
                .map(ai_settings_has_scrubbed_keys)
                .unwrap_or(true);
            if should_restore_ai && !ai_settings_has_scrubbed_keys(&ai_raw) {
                let _ = conn.execute(
                    "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
                    params![AI_SETTINGS_KEY, &ai_raw],
                );
            }
        }
        let mut current = load_sync_settings_from_conn(&conn);
        current.webdav.last_synced_at = Some(synced_at.clone());
        let _ = save_sync_settings_to_conn(&conn, current);
    }

    let _ = app.emit(DATA_CHANGED_EVENT, ());

    Ok(WebDavPullResult {
        ok: true,
        bytes_downloaded,
        safety_backup_path: safety_path.to_string_lossy().to_string(),
        synced_at,
    })
}

async fn ankiconnect_call(
    client: &reqwest::Client,
    url: &reqwest::Url,
    api_key: &str,
    action: &str,
    params_val: Option<Value>,
) -> Result<Value, String> {
    let mut payload = serde_json::Map::new();
    payload.insert("action".to_string(), json!(action));
    payload.insert("version".to_string(), json!(6));
    if !api_key.trim().is_empty() {
        payload.insert("key".to_string(), json!(api_key.trim()));
    }
    if let Some(p) = params_val {
        payload.insert("params".to_string(), p);
    }

    let resp = client
        .post(url.clone())
        .json(&Value::Object(payload))
        .send()
        .await
        .map_err(|e| format!("AnkiConnect request failed: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("AnkiConnect HTTP {status}"));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid AnkiConnect JSON response: {e}"))?;
    if let Some(err) = body.get("error").and_then(|v| v.as_str()) {
        if !err.is_empty() {
            return Err(format!("AnkiConnect error: {err}"));
        }
    }
    Ok(body.get("result").cloned().unwrap_or(Value::Null))
}

#[tauri::command]
pub async fn ankiconnect_ping(
    url: String,
    api_key: String,
) -> Result<AnkiConnectPingResult, String> {
    let parsed = validate_ankiconnect_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let version = match ankiconnect_call(&client, &parsed, &api_key, "version", None).await {
        Ok(v) => v.as_u64(),
        Err(e) => {
            return Ok(AnkiConnectPingResult {
                ok: false,
                version: None,
                decks: Vec::new(),
                error: Some(e),
            });
        }
    };

    let decks = match ankiconnect_call(&client, &parsed, &api_key, "deckNames", None).await {
        Ok(Value::Array(arr)) => arr
            .into_iter()
            .filter_map(|v| v.as_str().map(String::from))
            .collect(),
        Ok(_) => Vec::new(),
        Err(e) => {
            return Ok(AnkiConnectPingResult {
                ok: false,
                version,
                decks: Vec::new(),
                error: Some(e),
            });
        }
    };

    Ok(AnkiConnectPingResult {
        ok: true,
        version,
        decks,
        error: None,
    })
}

pub(crate) fn strip_html_for_anki(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    let normalized = input
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("<BR>", "\n")
        .replace("</div>", "\n")
        .replace("</p>", "\n")
        .replace("</li>", "\n");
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

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct AnkiNoteField {
    pub value: String,
    #[serde(default)]
    pub order: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiNoteInfo {
    pub note_id: i64,
    #[serde(default)]
    pub fields: HashMap<String, AnkiNoteField>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ConvertedAnkiCard {
    pub note_id: i64,
    pub question: String,
    pub cloze_answer: Option<String>,
    pub explanation: String,
}

fn extract_first_cloze_answer(text: &str) -> Option<String> {
    let start = text.find("{{c")?;
    let after_c = &text[start + 3..];
    let sep = after_c.find("::")?;
    let body = &after_c[sep + 2..];
    let end = body.find("}}")?;
    let inner = &body[..end];
    let answer = inner.split("::").next().unwrap_or(inner).trim();
    if answer.is_empty() {
        None
    } else {
        Some(answer.to_string())
    }
}

pub(crate) fn convert_ankiconnect_note(note: &AnkiNoteInfo) -> Option<ConvertedAnkiCard> {
    let mut ordered: Vec<(usize, String, String)> = note
        .fields
        .iter()
        .map(|(name, field)| (field.order, name.clone(), strip_html_for_anki(&field.value)))
        .filter(|(_, _, val)| !val.is_empty())
        .collect();
    ordered.sort_by_key(|(ord, _, _)| *ord);
    if ordered.is_empty() {
        return None;
    }

    let first = &ordered[0].2;
    let second = ordered.get(1).map(|x| x.2.clone()).unwrap_or_default();
    let rest = if ordered.len() > 2 {
        ordered[2..]
            .iter()
            .map(|x| x.2.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        String::new()
    };

    if first.contains("{{c") && first.contains("::") {
        let explanation = [second, rest]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        return Some(ConvertedAnkiCard {
            note_id: note.note_id,
            question: first.clone(),
            cloze_answer: extract_first_cloze_answer(first),
            explanation,
        });
    }

    if second.is_empty() {
        return None;
    }

    let question = format!("{first}\n{{{{c1::{second}}}}}");
    Some(ConvertedAnkiCard {
        note_id: note.note_id,
        question,
        cloze_answer: Some(second),
        explanation: rest,
    })
}

pub(crate) fn upsert_ankiconnect_cards(
    conn: &mut Connection,
    target_deck_name: &str,
    source_title: &str,
    cards: &[ConvertedAnkiCard],
) -> Result<AnkiConnectPullResult, String> {
    let deck_name = target_deck_name.trim();
    if deck_name.is_empty() {
        return Err("Target deck name is required".to_string());
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let ts = Utc::now().timestamp_millis();

    let deck_id: String = match tx
        .query_row(
            "SELECT id FROM decks WHERE name = ?1 LIMIT 1",
            params![deck_name],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
    {
        Some(existing) => existing,
        None => {
            let new_id = format!("deck_anki_{ts}");
            tx.execute(
                "INSERT INTO decks (id, name, description, exam_date, crunch_mode, created_at)
                 VALUES (?1, ?2, ?3, NULL, 0, ?4)",
                params![&new_id, deck_name, "Imported from AnkiConnect", &now],
            )
            .map_err(|e| e.to_string())?;
            new_id
        }
    };

    let mut imported = 0usize;
    let mut updated = 0usize;
    let mut skipped = 0usize;

    for card in cards {
        if card.question.trim().is_empty() {
            skipped += 1;
            continue;
        }
        let kp_id = format!("ankiconnect:{}", card.note_id);
        let speech_a = card
            .cloze_answer
            .clone()
            .unwrap_or_else(|| card.explanation.clone());

        let existing_id: Option<String> = tx
            .query_row(
                "SELECT id FROM cards WHERE knowledge_point_id = ?1 LIMIT 1",
                params![&kp_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(card_id) = existing_id {
            tx.execute(
                "UPDATE cards
                 SET deck_id = ?1, source_title = ?2, question = ?3, cloze_answer = ?4,
                     explanation = ?5, speech_question = ?6, speech_answer = ?7
                 WHERE id = ?8",
                params![
                    &deck_id,
                    source_title,
                    &card.question,
                    &card.cloze_answer,
                    &card.explanation,
                    &card.question,
                    &speech_a,
                    &card_id
                ],
            )
            .map_err(|e| e.to_string())?;
            updated += 1;
        } else {
            let card_id = format!("anki_{}_{}", ts, card.note_id);
            tx.execute(
                "INSERT INTO cards (
                    id, knowledge_point_id, deck_id, card_type, page_number, source_title,
                    question, cloze_answer, options_json, correct_option_index,
                    explanation, speech_question, speech_answer,
                    fsrs_state, due_at, created_at, importance
                ) VALUES (?1, ?2, ?3, 'cloze', 1, ?4, ?5, ?6, NULL, NULL, ?7, ?8, ?9, 0, ?10, ?10, 1)",
                params![
                    &card_id,
                    &kp_id,
                    &deck_id,
                    source_title,
                    &card.question,
                    &card.cloze_answer,
                    &card.explanation,
                    &card.question,
                    &speech_a,
                    &now
                ],
            )
            .map_err(|e| e.to_string())?;
            imported += 1;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(AnkiConnectPullResult {
        imported,
        updated,
        skipped,
    })
}

#[tauri::command]
pub async fn ankiconnect_pull_deck(
    app: AppHandle,
    db: State<'_, DbState>,
    url: String,
    api_key: String,
    anki_deck_name: String,
    target_deck_name: String,
) -> Result<AnkiConnectPullResult, String> {
    let parsed = validate_ankiconnect_url(&url)?;
    let anki_deck = anki_deck_name.trim();
    if anki_deck.is_empty() {
        return Err("Anki deck name is required".to_string());
    }
    let target_name = if target_deck_name.trim().is_empty() {
        anki_deck.to_string()
    } else {
        target_deck_name.trim().to_string()
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let escaped = anki_deck.replace('\\', "\\\\").replace('"', "\\\"");
    let query = format!("deck:\"{escaped}\"");
    let ids_val = ankiconnect_call(
        &client,
        &parsed,
        &api_key,
        "findNotes",
        Some(json!({ "query": query })),
    )
    .await?;

    let note_ids: Vec<i64> = serde_json::from_value(ids_val)
        .map_err(|e| format!("Invalid findNotes result: {e}"))?;
    if note_ids.is_empty() {
        return Ok(AnkiConnectPullResult {
            imported: 0,
            updated: 0,
            skipped: 0,
        });
    }

    let info_val = ankiconnect_call(
        &client,
        &parsed,
        &api_key,
        "notesInfo",
        Some(json!({ "notes": note_ids })),
    )
    .await?;
    let notes: Vec<AnkiNoteInfo> = serde_json::from_value(info_val)
        .map_err(|e| format!("Invalid notesInfo result: {e}"))?;

    let mut converted = Vec::with_capacity(notes.len());
    let mut pre_skipped = 0usize;
    for note in &notes {
        if let Some(card) = convert_ankiconnect_note(note) {
            converted.push(card);
        } else {
            pre_skipped += 1;
        }
    }

    let mut result = {
        let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        upsert_ankiconnect_cards(&mut conn, &target_name, anki_deck, &converted)?
    };
    result.skipped += pre_skipped;

    let _ = app.emit(DATA_CHANGED_EVENT, ());
    Ok(result)
}

struct ExportCardRow {
    card_type: String,
    question: String,
    cloze_answer: Option<String>,
    options_json: Option<String>,
    correct_option_index: Option<i64>,
    explanation: String,
}

fn build_anki_note_payload(card: &ExportCardRow, anki_deck_name: &str, use_cloze: bool) -> Value {
    if use_cloze && card.card_type == "cloze" && card.question.contains("{{c") && card.question.contains("::") {
        return json!({
            "deckName": anki_deck_name,
            "modelName": "Cloze",
            "fields": {
                "Text": card.question,
                "Back Extra": card.explanation,
            },
            "options": {
                "allowDuplicate": false
            },
            "tags": ["playscholar"]
        });
    }

    let mut front = card.question.clone();
    let mut back_parts: Vec<String> = Vec::new();

    if card.card_type == "mcq" {
        if let Some(opts_raw) = card.options_json.as_deref() {
            if let Ok(opts) = serde_json::from_str::<Vec<String>>(opts_raw) {
                if !opts.is_empty() {
                    let labels = ["A", "B", "C", "D", "E", "F"];
                    let formatted: Vec<String> = opts
                        .iter()
                        .enumerate()
                        .map(|(i, o)| format!("{}. {}", labels.get(i).copied().unwrap_or("?"), o))
                        .collect();
                    front = format!("{}\n\n{}", front, formatted.join("\n"));
                    if let Some(idx) = card.correct_option_index {
                        if let Some(ans) = opts.get(idx as usize) {
                            let lbl = labels.get(idx as usize).copied().unwrap_or("?");
                            back_parts.push(format!("{lbl}. {ans}"));
                        }
                    }
                }
            }
        }
    } else if let Some(ans) = card.cloze_answer.as_deref() {
        if !ans.trim().is_empty() {
            back_parts.push(ans.trim().to_string());
        }
    }

    if !card.explanation.trim().is_empty() {
        back_parts.push(card.explanation.trim().to_string());
    }
    let back = if back_parts.is_empty() {
        "(No explanation)".to_string()
    } else {
        back_parts.join("\n\n")
    };

    json!({
        "deckName": anki_deck_name,
        "modelName": "Basic",
        "fields": {
            "Front": front,
            "Back": back,
        },
        "options": {
            "allowDuplicate": false
        },
        "tags": ["playscholar"]
    })
}

#[tauri::command]
pub async fn ankiconnect_push_deck(
    db: State<'_, DbState>,
    url: String,
    api_key: String,
    deck_id: String,
    anki_deck_name: String,
) -> Result<AnkiConnectPushResult, String> {
    let parsed = validate_ankiconnect_url(&url)?;
    let target_anki_deck = anki_deck_name.trim();
    if target_anki_deck.is_empty() {
        return Err("Anki deck name is required".to_string());
    }

    let cards: Vec<ExportCardRow> = {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        let mut stmt = conn
            .prepare(
                "SELECT card_type, question, cloze_answer, options_json, correct_option_index, explanation
                 FROM cards WHERE deck_id = ?1 ORDER BY created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![&deck_id], |r| {
                Ok(ExportCardRow {
                    card_type: r.get(0)?,
                    question: r.get(1)?,
                    cloze_answer: r.get(2)?,
                    options_json: r.get(3)?,
                    correct_option_index: r.get(4)?,
                    explanation: r.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    if cards.is_empty() {
        return Ok(AnkiConnectPushResult {
            added: 0,
            skipped: 0,
            failed: 0,
        });
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let _ = ankiconnect_call(
        &client,
        &parsed,
        &api_key,
        "createDeck",
        Some(json!({ "deck": target_anki_deck })),
    )
    .await?;

    let has_cloze_model = ankiconnect_call(&client, &parsed, &api_key, "modelNames", None)
        .await
        .ok()
        .and_then(|v| v.as_array().cloned())
        .map(|arr| arr.iter().any(|m| m.as_str() == Some("Cloze")))
        .unwrap_or(false);

    let notes: Vec<Value> = cards
        .iter()
        .map(|c| build_anki_note_payload(c, target_anki_deck, has_cloze_model))
        .collect();

    let res = match ankiconnect_call(
        &client,
        &parsed,
        &api_key,
        "addNotes",
        Some(json!({ "notes": notes })),
    )
    .await
    {
        Ok(v) => v,
        Err(_) if has_cloze_model => {
            // Fall back cleanly to Basic model if localized Cloze field names differ
            let basic_notes: Vec<Value> = cards
                .iter()
                .map(|c| build_anki_note_payload(c, target_anki_deck, false))
                .collect();
            ankiconnect_call(
                &client,
                &parsed,
                &api_key,
                "addNotes",
                Some(json!({ "notes": basic_notes })),
            )
            .await?
        }
        Err(e) => return Err(e),
    };

    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;

    if let Value::Array(items) = res {
        for item in items {
            if item.is_i64() || item.is_u64() {
                added += 1;
            } else if item.is_null() {
                skipped += 1;
            } else {
                failed += 1;
            }
        }
    } else {
        failed = cards.len();
    }

    Ok(AnkiConnectPushResult {
        added,
        skipped,
        failed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;

    #[test]
    fn validate_ankiconnect_url_allows_loopback_and_rejects_remote() {
        assert!(validate_ankiconnect_url("http://127.0.0.1:8765").is_ok());
        assert!(validate_ankiconnect_url("http://localhost:8765").is_ok());
        assert!(validate_ankiconnect_url("http://[::1]:8765").is_ok());

        assert!(validate_ankiconnect_url("https://127.0.0.1:8765").is_err());
        assert!(validate_ankiconnect_url("http://169.254.169.254:8765").is_err());
        assert!(validate_ankiconnect_url("http://192.168.1.5:8765").is_err());
        assert!(validate_ankiconnect_url("http://example.com:8765").is_err());
        assert!(validate_ankiconnect_url("ftp://127.0.0.1:8765").is_err());
    }

    #[test]
    fn validate_webdav_url_rejects_link_local_and_unspecified() {
        assert!(validate_webdav_url("https://dav.jianguoyun.com/dav/PlayScholar").is_ok());
        assert!(validate_webdav_url("http://192.168.1.10:5244/dav").is_ok());
        assert!(validate_webdav_url("http://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_webdav_url("http://0.0.0.0:8080/dav").is_err());
        assert!(validate_webdav_url("ftp://dav.example.com/dav").is_err());
    }

    #[test]
    fn build_webdav_target_url_normalizes_and_blocks_traversal() {
        let u1 = build_webdav_target_url("https://dav.example.com/dav", "playscholar-sync.zip")
            .unwrap();
        assert_eq!(u1.as_str(), "https://dav.example.com/dav/playscholar-sync.zip");

        let u2 = build_webdav_target_url("https://dav.example.com/dav/", "custom.zip").unwrap();
        assert_eq!(u2.as_str(), "https://dav.example.com/dav/custom.zip");

        let u3 = build_webdav_target_url("https://dav.example.com/dav/", "").unwrap();
        assert_eq!(u3.as_str(), "https://dav.example.com/dav/playscholar-sync.zip");

        assert!(build_webdav_target_url("https://dav.example.com/dav", "../escape.zip").is_err());
        assert!(build_webdav_target_url("https://dav.example.com/dav", "sub/file.zip").is_err());
        assert!(build_webdav_target_url("https://dav.example.com/dav", "sub\\file.zip").is_err());
    }

    #[test]
    fn converts_ankiconnect_html_basic_and_cloze_notes() {
        let mut basic_fields = HashMap::new();
        basic_fields.insert(
            "Front".to_string(),
            AnkiNoteField {
                value: "What is <b>QUIC</b>?<br/>Protocol".to_string(),
                order: 0,
            },
        );
        basic_fields.insert(
            "Back".to_string(),
            AnkiNoteField {
                value: "UDP-based &amp; multiplexed".to_string(),
                order: 1,
            },
        );
        let basic_note = AnkiNoteInfo {
            note_id: 101,
            fields: basic_fields,
        };
        let converted_basic = convert_ankiconnect_note(&basic_note).unwrap();
        assert_eq!(
            converted_basic.question,
            "What is QUIC?\nProtocol\n{{c1::UDP-based & multiplexed}}"
        );
        assert_eq!(
            converted_basic.cloze_answer.as_deref(),
            Some("UDP-based & multiplexed")
        );

        let mut cloze_fields = HashMap::new();
        cloze_fields.insert(
            "Text".to_string(),
            AnkiNoteField {
                value: "<div>HTTP/3 runs over {{c1::QUIC::transport}}.</div>".to_string(),
                order: 0,
            },
        );
        cloze_fields.insert(
            "Back Extra".to_string(),
            AnkiNoteField {
                value: "<p>RFC 9114</p>".to_string(),
                order: 1,
            },
        );
        let cloze_note = AnkiNoteInfo {
            note_id: 202,
            fields: cloze_fields,
        };
        let converted_cloze = convert_ankiconnect_note(&cloze_note).unwrap();
        assert_eq!(
            converted_cloze.question,
            "HTTP/3 runs over {{c1::QUIC::transport}}."
        );
        assert_eq!(converted_cloze.cloze_answer.as_deref(), Some("QUIC"));
        assert_eq!(converted_cloze.explanation, "RFC 9114");
    }

    #[test]
    fn repull_deduplicates_ankiconnect_notes_without_duplicates() {
        let mut conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let first_batch = vec![
            ConvertedAnkiCard {
                note_id: 5001,
                question: "TCP is {{c1::reliable}}.".to_string(),
                cloze_answer: Some("reliable".to_string()),
                explanation: "v1".to_string(),
            },
            ConvertedAnkiCard {
                note_id: 5002,
                question: "UDP is {{c1::connectionless}}.".to_string(),
                cloze_answer: Some("connectionless".to_string()),
                explanation: "v1".to_string(),
            },
        ];

        let r1 = upsert_ankiconnect_cards(&mut conn, "Anki Net", "Anki::Net", &first_batch).unwrap();
        assert_eq!(r1.imported, 2);
        assert_eq!(r1.updated, 0);

        // Re-pull with one updated note and one brand new note
        let second_batch = vec![
            ConvertedAnkiCard {
                note_id: 5001,
                question: "TCP is {{c1::reliable and ordered}}.".to_string(),
                cloze_answer: Some("reliable and ordered".to_string()),
                explanation: "v2".to_string(),
            },
            ConvertedAnkiCard {
                note_id: 5003,
                question: "DNS uses {{c1::port 53}}.".to_string(),
                cloze_answer: Some("port 53".to_string()),
                explanation: "v1".to_string(),
            },
        ];

        let r2 =
            upsert_ankiconnect_cards(&mut conn, "Anki Net", "Anki::Net", &second_batch).unwrap();
        assert_eq!(r2.imported, 1);
        assert_eq!(r2.updated, 1);

        let total_anki_cards: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE knowledge_point_id LIKE 'ankiconnect:%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(total_anki_cards, 3);

        let updated_q: String = conn
            .query_row(
                "SELECT question FROM cards WHERE knowledge_point_id = 'ankiconnect:5001'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(updated_q, "TCP is {{c1::reliable and ordered}}.");
    }
}
