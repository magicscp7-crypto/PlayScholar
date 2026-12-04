use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use msedge_tts::tts::client::connect;
use msedge_tts::tts::SpeechConfig;
use serde::Deserialize;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};

const MAX_SESSION_TTS_CACHE_ENTRIES: usize = 600;

struct SessionTtsCache {
    map: HashMap<String, String>,
    order: VecDeque<String>,
}

impl SessionTtsCache {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn get(&self, key: &str) -> Option<String> {
        self.map.get(key).cloned()
    }

    fn insert(&mut self, key: String, data_url: String) {
        if self.map.contains_key(&key) {
            self.map.insert(key, data_url);
            return;
        }
        while self.map.len() >= MAX_SESSION_TTS_CACHE_ENTRIES {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, data_url);
    }

    fn clear(&mut self) {
        self.map.clear();
        self.order.clear();
    }
}

static TTS_CACHE: OnceLock<Mutex<SessionTtsCache>> = OnceLock::new();
static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn cache_store() -> &'static Mutex<SessionTtsCache> {
    TTS_CACHE.get_or_init(|| Mutex::new(SessionTtsCache::new()))
}

pub fn clear_session_tts_cache() {
    if let Some(cache) = TTS_CACHE.get() {
        if let Ok(mut guard) = cache.lock() {
            guard.clear();
        }
    }
}

fn http_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(35))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn put_cache(key: String, data_url: String) {
    let mut store = cache_store().lock().unwrap_or_else(|e| e.into_inner());
    store.insert(key, data_url);
}

/// Escapes XML special characters so math/code expressions (`x < y`, `vector<int>`, `A & B`)
/// do not break msedge-tts SSML synthesis.
pub(crate) fn escape_ssml_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            other => out.push(other),
        }
    }
    out
}

/// Checks that `target` resolves strictly inside `voices_dir` after canonicalization,
/// blocking `..` path traversal attempts.
pub(crate) fn is_path_strictly_inside(
    voices_dir: &std::path::Path,
    target: &std::path::Path,
) -> bool {
    let Ok(canon_dir) = fs::canonicalize(voices_dir) else {
        return false;
    };
    let Ok(canon_target) = fs::canonicalize(target) else {
        return false;
    };
    canon_target.starts_with(&canon_dir) && canon_target != canon_dir
}

/// Synthesizes text to an MP3 base64 data URL using Microsoft Edge Neural TTS
/// with an in-memory session cache.
#[tauri::command]
pub async fn synthesize_edge_tts(
    text: String,
    voice: Option<String>,
    rate: Option<i32>,
) -> Result<String, String> {
    let trimmed = text.trim().to_string();
    if trimmed.is_empty() {
        return Err("Empty TTS text".to_string());
    }

    let voice_name = voice
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "zh-CN-XiaoxiaoMultilingualNeural".to_string());
    let rate_val = rate.unwrap_or(0).clamp(-50, 100);
    let cache_key = format!("edge|{voice_name}|{rate_val}|{trimmed}");

    if let Some(hit) = cache_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&cache_key)
    {
        return Ok(hit);
    }

    let synthesis_key = cache_key.clone();
    let escaped_text = escape_ssml_text(&trimmed);
    let audio_bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let res = (|| -> Result<Vec<u8>, String> {
                let mut client =
                    connect().map_err(|e| format!("Edge-TTS connect failed: {e}"))?;
                let config = SpeechConfig {
                    voice_name,
                    audio_format: "audio-24khz-48kbitrate-mono-mp3".to_string(),
                    pitch: 0,
                    rate: rate_val,
                    volume: 0,
                };
                let audio = client
                    .synthesize(&escaped_text, &config)
                    .map_err(|e| format!("Edge-TTS synthesize failed: {e}"))?;
                Ok(audio.audio_bytes)
            })();
            let _ = tx.send(res);
        });
        rx.recv_timeout(std::time::Duration::from_secs(12))
            .map_err(|_| "Edge-TTS synthesis timed out (12s)".to_string())?
    })
    .await
    .map_err(|e| format!("TTS worker join error: {e}"))??;

    let result = format!("data:audio/mpeg;base64,{}", BASE64.encode(&audio_bytes));
    put_cache(synthesis_key, result.clone());
    Ok(result)
}

/// Saves a user-imported voice reference audio clip (.wav/.mp3/.flac/.ogg)
/// inside app data dir so local voice-cloning engines (GPT-SoVITS / CosyVoice / F5-TTS)
/// can reference it directly by file path.
#[tauri::command]
pub fn save_voice_reference_audio(
    app: AppHandle,
    voice_id: String,
    ext: String,
    base64_data: String,
) -> Result<String, String> {
    let clean_ext = ext
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_lowercase();
    let final_ext = if clean_ext.is_empty() {
        "wav".to_string()
    } else {
        clean_ext
    };

    let safe_id = voice_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect::<String>();
    if safe_id.is_empty() {
        return Err("Invalid voice_id".to_string());
    }

    let mut dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    dir.push("voices");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating voices dir: {e}"))?;

    let bytes = BASE64
        .decode(base64_data.trim())
        .map_err(|e| format!("Invalid audio base64: {e}"))?;
    let file_path = dir.join(format!("{safe_id}.{final_ext}"));
    fs::write(&file_path, bytes).map_err(|e| format!("Failed writing voice audio: {e}"))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn delete_voice_reference_audio(app: AppHandle, file_path: String) -> Result<(), String> {
    let target = PathBuf::from(&file_path);
    let mut voices_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    voices_dir.push("voices");

    if is_path_strictly_inside(&voices_dir, &target) {
        let _ = fs::remove_file(target);
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomTtsRequest {
    /// "openai" | "fish_audio" | "gpt_sovits" | "siliconflow"
    pub protocol: String,
    pub base_url: String,
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub voice: Option<String>,
    pub text: String,
    pub speed: Option<f64>,
    pub ref_audio_path: Option<String>,
    pub ref_text: Option<String>,
    pub ref_lang: Option<String>,
}

/// CORS-free Rust HTTP TTS synthesizer supporting:
/// - OpenAI-compatible `/audio/speech` (OpenAI, SiliconFlow CosyVoice2/FishSpeech, Kokoro, MiniMax)
/// - Fish Audio `/v1/tts` (cloud Japanese seiyuu & cross-lingual voice cloning)
/// - Local GPT-SoVITS v2/v3/v4 `/tts` (local GPU zero-shot seiyuu cloning using imported `.wav`/`.mp3`)
#[tauri::command]
pub async fn synthesize_custom_tts(req: CustomTtsRequest) -> Result<String, String> {
    let text = req.text.trim().to_string();
    if text.is_empty() {
        return Err("Empty TTS text".to_string());
    }
    let base = req.base_url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Err("TTS Base URL is empty".to_string());
    }

    let speed = req.speed.unwrap_or(1.0).clamp(0.5, 2.0);
    let voice_id = req.voice.clone().unwrap_or_default();
    let model_id = req.model.clone().unwrap_or_default();
    let ref_path = req.ref_audio_path.clone().unwrap_or_default();
    let cache_key = format!(
        "custom|{}|{}|{}|{}|{}|{:.2}|{}",
        req.protocol, base, model_id, voice_id, ref_path, speed, text
    );
    if let Some(hit) = cache_store()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&cache_key)
    {
        return Ok(hit);
    }

    let client = http_client();
    let mut mime = "audio/mpeg".to_string();

    let resp = match req.protocol.as_str() {
        "gpt_sovits" => {
            // GPT-SoVITS v2/v3/v4 api_v2.py: POST {base}/tts
            let url = if base.ends_with("/tts") {
                base.clone()
            } else {
                format!("{base}/tts")
            };
            if ref_path.trim().is_empty() {
                return Err(
                    "GPT-SoVITS 需要先导入一条声优参考音频（.wav/.mp3）并选中该音色".to_string(),
                );
            }
            mime = "audio/wav".to_string();
            let prompt_lang = req
                .ref_lang
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "ja".to_string());
            let body = serde_json::json!({
                "text": text,
                "text_lang": "auto",
                "ref_audio_path": ref_path,
                "prompt_text": req.ref_text.clone().unwrap_or_default(),
                "prompt_lang": prompt_lang,
                "speed_factor": speed,
                "media_type": "wav",
                "streaming_mode": false,
            });
            client
                .post(&url)
                .json(&body)
                .send()
                .await
                .map_err(|e| format!("GPT-SoVITS 请求失败 ({url}): {e}"))?
        }
        "fish_audio" => {
            // Fish Audio REST API: POST https://api.fish.audio/v1/tts
            let url = if base.ends_with("/tts") {
                base.clone()
            } else {
                format!("{base}/v1/tts")
            };
            let mut body = serde_json::json!({
                "text": text,
                "format": "mp3",
                "mp3_bitrate": 128,
                "latency": "normal",
                "prosody": {
                    "speed": speed,
                    "volume": 0
                }
            });
            if !voice_id.trim().is_empty() {
                body["reference_id"] = serde_json::Value::String(voice_id.trim().to_string());
            }
            let mut builder = client
                .post(&url)
                .header("model", req.model.clone().unwrap_or_else(|| "s1".to_string()))
                .json(&body);
            if let Some(key) = req.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                builder = builder.bearer_auth(key);
            }
            builder
                .send()
                .await
                .map_err(|e| format!("Fish Audio 请求失败: {e}"))?
        }
        _ => {
            // OpenAI-compatible `/audio/speech` (SiliconFlow CosyVoice2/FishSpeech, OpenAI, Kokoro, MiniMax)
            let url = if base.ends_with("/audio/speech") {
                base.clone()
            } else {
                format!("{base}/audio/speech")
            };
            let body = serde_json::json!({
                "model": req.model.clone().filter(|m| !m.trim().is_empty()).unwrap_or_else(|| "tts-1".to_string()),
                "voice": if voice_id.trim().is_empty() { "alloy" } else { voice_id.trim() },
                "input": text,
                "response_format": "mp3",
                "speed": speed,
            });
            let mut builder = client.post(&url).json(&body);
            if let Some(key) = req.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
                builder = builder.bearer_auth(key);
            }
            builder
                .send()
                .await
                .map_err(|e| format!("自定义 TTS 请求失败 ({url}): {e}"))?
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        let snippet: String = err_body.chars().take(240).collect();
        return Err(format!("TTS HTTP {status}: {snippet}"));
    }

    if let Some(ct) = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        if ct.contains("wav") {
            mime = "audio/wav".to_string();
        } else if ct.contains("ogg") {
            mime = "audio/ogg".to_string();
        } else if ct.contains("mpeg") || ct.contains("mp3") {
            mime = "audio/mpeg".to_string();
        }
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading TTS audio stream: {e}"))?;
    if bytes.is_empty() {
        return Err("TTS server returned empty audio".to_string());
    }

    let data_url = format!("data:{mime};base64,{}", BASE64.encode(&bytes));
    put_cache(cache_key, data_url.clone());
    Ok(data_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_xml_chars_for_ssml() {
        assert_eq!(
            escape_ssml_text("vector<int> & x < y && \"ok\" 'a'"),
            "vector&lt;int&gt; &amp; x &lt; y &amp;&amp; &quot;ok&quot; &apos;a&apos;"
        );
    }

    #[test]
    fn blocks_dotdot_path_traversal_on_voice_delete() {
        let base = std::env::temp_dir().join("playscholar_voice_sec_test");
        let voices = base.join("voices");
        let _ = fs::create_dir_all(&voices);
        let inside = voices.join("sample.wav");
        let outside = base.join("playscholar.db");
        let _ = fs::write(&inside, b"ok");
        let _ = fs::write(&outside, b"secret");

        assert!(is_path_strictly_inside(&voices, &inside));
        let traversal = voices.join("..").join("playscholar.db");
        assert!(!is_path_strictly_inside(&voices, &traversal));
        assert!(!is_path_strictly_inside(&voices, &voices));

        let _ = fs::remove_dir_all(&base);
    }
}
