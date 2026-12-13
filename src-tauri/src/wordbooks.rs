use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, State};

use crate::db::{create_vocab_deck, emit_data_changed, DbState};

pub const MAX_WORDBOOK_DOWNLOAD_BYTES: usize = 20 * 1024 * 1024;

const ALLOWED_WORDBOOK_HOSTS: &[&str] = &[
    "cdn.jsdelivr.net",
    "raw.githubusercontent.com",
    "github.com",
];

#[derive(Debug, Clone, Copy)]
pub struct PinnedWordbook {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub target_lang: &'static str,
    pub word_count: usize,
    pub description: &'static str,
    pub license: &'static str,
    pub dict_file: &'static str,
}

pub const WORDBOOK_CATALOG: &[PinnedWordbook] = &[
    PinnedWordbook {
        id: "cet4",
        name: "大学英语四级 (CET-4)",
        category: "英语考试",
        target_lang: "en",
        word_count: 2607,
        description: "大学英语四级核心高频词库（含音标与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "CET4_T.json",
    },
    PinnedWordbook {
        id: "cet6",
        name: "大学英语六级 (CET-6)",
        category: "英语考试",
        target_lang: "en",
        word_count: 2345,
        description: "大学英语六级核心高频词库（含音标与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "CET6_T.json",
    },
    PinnedWordbook {
        id: "kaoyan",
        name: "考研英语核心词汇",
        category: "英语考试",
        target_lang: "en",
        word_count: 3728,
        description: "考研英语大纲核心词汇（含音标与多义项释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "KaoYan_3_T.json",
    },
    PinnedWordbook {
        id: "ielts",
        name: "雅思核心词汇 (IELTS)",
        category: "出国留学",
        target_lang: "en",
        word_count: 3427,
        description: "雅思高频阅读与听力核心词汇",
        license: "MIT (qwerty-learner)",
        dict_file: "IELTS_3_T.json",
    },
    PinnedWordbook {
        id: "toefl",
        name: "托福核心词汇 (TOEFL)",
        category: "出国留学",
        target_lang: "en",
        word_count: 4264,
        description: "托福核心学术与考试词汇",
        license: "MIT (qwerty-learner)",
        dict_file: "TOEFL_3_T.json",
    },
    PinnedWordbook {
        id: "gre",
        name: "GRE 核心词汇",
        category: "出国留学",
        target_lang: "en",
        word_count: 6515,
        description: "GRE 高阶学术与核心词汇",
        license: "MIT (qwerty-learner)",
        dict_file: "GRE_3_T.json",
    },
    PinnedWordbook {
        id: "jlpt-n5",
        name: "日语 JLPT N5（中文释义）",
        category: "日语能力考",
        target_lang: "ja",
        word_count: 670,
        description: "JLPT N5 入门词汇（含汉字、假名注音与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "JapVocabList.N5_zh.json",
    },
    PinnedWordbook {
        id: "jlpt-n4",
        name: "日语 JLPT N4（中文释义）",
        category: "日语能力考",
        target_lang: "ja",
        word_count: 635,
        description: "JLPT N4 基础词汇（含汉字、假名注音与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "JapVocabList.N4_zh.json",
    },
    PinnedWordbook {
        id: "jlpt-n3",
        name: "日语 JLPT N3（中文释义）",
        category: "日语能力考",
        target_lang: "ja",
        word_count: 1830,
        description: "JLPT N3 中级核心词汇（含汉字、假名注音与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "JapVocabList.N3_zh.json",
    },
    PinnedWordbook {
        id: "jlpt-n2",
        name: "日语 JLPT N2（中文释义）",
        category: "日语能力考",
        target_lang: "ja",
        word_count: 1836,
        description: "JLPT N2 中高级核心词汇（含汉字、假名注音与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "JapVocabList.N2_zh.json",
    },
    PinnedWordbook {
        id: "jlpt-n1",
        name: "日语 JLPT N1（中文释义）",
        category: "日语能力考",
        target_lang: "ja",
        word_count: 3477,
        description: "JLPT N1 高级核心词汇（含汉字、假名注音与中文释义）",
        license: "MIT (qwerty-learner)",
        dict_file: "JapVocabList.N1_zh.json",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineWordbookInfo {
    pub id: String,
    pub name: String,
    pub category: String,
    pub target_lang: String,
    pub word_count: usize,
    pub description: String,
    pub license: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadWordbookResult {
    pub deck_id: String,
    pub deck_name: String,
    pub imported_count: usize,
    pub skipped_count: usize,
}

#[derive(Debug, Deserialize)]
struct RawQwertyWord {
    #[serde(default)]
    name: String,
    #[serde(default)]
    trans: Vec<String>,
    #[serde(default)]
    usphone: Option<String>,
    #[serde(default)]
    ukphone: Option<String>,
    #[serde(default)]
    notation: Option<String>,
}

fn is_allowed_host(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    ALLOWED_WORDBOOK_HOSTS.contains(&host.to_ascii_lowercase().as_str())
}

/// Strips inline furigana parentheses from Japanese notation: e.g. "手前(てまえ)" -> "手前"
fn strip_inline_furigana(notation: &str) -> String {
    let mut out = String::with_capacity(notation.len());
    let mut depth = 0usize;
    for ch in notation.chars() {
        match ch {
            '(' | '（' => depth += 1,
            ')' | '）' => {
                if depth > 0 {
                    depth -= 1;
                }
            }
            _ => {
                if depth == 0 {
                    out.push(ch);
                }
            }
        }
    }
    out.trim().to_string()
}

/// Splits a leading English POS prefix like "adj. 无处不在的" -> (Some("adj."), "无处不在的")
fn split_leading_pos(raw: &str) -> (Option<String>, String) {
    let trimmed = raw.trim();
    if let Some((prefix, rest)) = trimmed.split_once('.') {
        let p = prefix.trim();
        if !p.is_empty()
            && p.len() <= 6
            && p.chars().all(|c| c.is_ascii_alphabetic() || c == '/')
        {
            let rest_clean = rest.trim();
            if !rest_clean.is_empty() {
                return (Some(format!("{p}.")), rest_clean.to_string());
            }
        }
    }
    (None, trimmed.to_string())
}

async fn fetch_wordbook_json(dict_file: &str) -> Result<Vec<u8>, String> {
    let urls = [
        format!("https://cdn.jsdelivr.net/gh/RealKai42/qwerty-learner@master/public/dicts/{dict_file}"),
        format!("https://raw.githubusercontent.com/RealKai42/qwerty-learner/master/public/dicts/{dict_file}"),
    ];

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent("PlayScholar/1.2")
        .build()
        .map_err(|e| format!("HTTP client init failed: {e}"))?;

    let mut last_err = String::new();
    for url_str in urls {
        let Ok(url) = reqwest::Url::parse(&url_str) else {
            continue;
        };
        if !is_allowed_host(&url) {
            continue;
        }
        match client.get(url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let bytes = resp
                    .bytes()
                    .await
                    .map_err(|e| format!("Failed reading wordbook response: {e}"))?;
                if bytes.len() > MAX_WORDBOOK_DOWNLOAD_BYTES {
                    return Err("Wordbook file exceeds 20 MB safety limit".to_string());
                }
                return Ok(bytes.to_vec());
            }
            Ok(resp) => {
                last_err = format!("HTTP {} from {url_str}", resp.status());
            }
            Err(e) => {
                last_err = format!("{e}");
            }
        }
    }

    Err(format!("下载词书失败（请检查网络连接）：{last_err}"))
}

#[tauri::command]
pub fn list_online_wordbooks() -> Vec<OnlineWordbookInfo> {
    WORDBOOK_CATALOG
        .iter()
        .map(|w| OnlineWordbookInfo {
            id: w.id.to_string(),
            name: w.name.to_string(),
            category: w.category.to_string(),
            target_lang: w.target_lang.to_string(),
            word_count: w.word_count,
            description: w.description.to_string(),
            license: w.license.to_string(),
        })
        .collect()
}

#[tauri::command]
pub async fn download_online_wordbook(
    app: AppHandle,
    db: State<'_, DbState>,
    pack_id: String,
    target_deck_id: Option<String>,
) -> Result<DownloadWordbookResult, String> {
    let pack = WORDBOOK_CATALOG
        .iter()
        .find(|w| w.id == pack_id.trim())
        .ok_or_else(|| format!("Unknown wordbook id: {pack_id}"))?;

    let bytes = fetch_wordbook_json(pack.dict_file).await?;
    let entries: Vec<RawQwertyWord> = serde_json::from_slice(&bytes)
        .map_err(|e| format!("词书 JSON 解析失败: {e}"))?;

    let (deck_id, deck_name) = if let Some(existing_id) = target_deck_id.filter(|s| !s.trim().is_empty()) {
        (existing_id, pack.name.to_string())
    } else {
        let cfg = serde_json::json!({
            "targetLang": pack.target_lang,
            "supportLang": "zh",
            "dailyNewLimit": 20,
            "queueOrder": "interleaved",
            "defaultDrillMode": "mcq",
            "autoSpeakExampleOnReveal": false,
        })
        .to_string();
        let created = create_vocab_deck(
            app.clone(),
            db.clone(),
            pack.name.to_string(),
            Some(pack.description.to_string()),
            Some(cfg),
        )?;
        (created.id, created.name)
    };

    let mut conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    let now = Utc::now().to_rfc3339();
    let ts_ms = Utc::now().timestamp_millis();
    let mut imported_count = 0usize;
    let mut skipped_count = 0usize;

    for (idx, item) in entries.into_iter().enumerate() {
        let joined_trans = item
            .trans
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("；");
        if joined_trans.is_empty() {
            skipped_count += 1;
            continue;
        }

        let (word, reading, phonetic, pos, meaning) = if pack.target_lang == "ja" {
            let notation = item.notation.as_deref().unwrap_or("").trim();
            let headword = if !notation.is_empty() {
                strip_inline_furigana(notation)
            } else {
                item.name.trim().to_string()
            };
            if headword.is_empty() {
                skipped_count += 1;
                continue;
            }
            let reading_opt = if !notation.is_empty() && notation != headword {
                Some(notation.to_string())
            } else {
                None
            };
            let romaji_opt = if !item.name.trim().is_empty() && item.name.trim() != headword {
                Some(item.name.trim().to_string())
            } else {
                None
            };
            let short_meaning = item.trans.first().cloned().unwrap_or_else(|| joined_trans.clone());
            (headword, reading_opt, romaji_opt, None, short_meaning)
        } else {
            let headword = item.name.trim().to_string();
            if headword.is_empty() {
                skipped_count += 1;
                continue;
            }
            let raw_phone = item
                .usphone
                .as_deref()
                .or(item.ukphone.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let phone_opt = raw_phone.map(|p| {
                if p.starts_with('/') && p.ends_with('/') {
                    p.to_string()
                } else {
                    format!("/{p}/")
                }
            });
            let first_line = item.trans.first().map(String::as_str).unwrap_or("");
            let (pos_opt, short_meaning) = split_leading_pos(first_line);
            (
                headword,
                None,
                phone_opt,
                pos_opt,
                if short_meaning.is_empty() {
                    joined_trans.clone()
                } else {
                    short_meaning
                },
            )
        };

        let detailed = if joined_trans != meaning {
            Some(joined_trans.clone())
        } else {
            None
        };

        let meta_val = serde_json::json!({
            "word": word,
            "reading": reading,
            "phonetic": phonetic,
            "pos": pos,
            "meaning": meaning,
            "detailedMeaning": detailed,
            "frequencyRank": idx + 1,
        });
        let vocab_meta_json = serde_json::to_string(&meta_val).unwrap_or_default();
        let question = format!("{word}\n{{{{c1::{meaning}}}}}");
        let id = format!("wb_{}_{ts_ms}_{idx}", pack.id);
        let kp_id = format!("kp_wb_{}_{idx}", pack.id);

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
                pack.name,
                &question,
                &meaning,
                &joined_trans,
                &word,
                &meaning,
                &now,
                &vocab_meta_json
            ],
        )
        .map_err(|e| e.to_string())?;
        imported_count += 1;
    }

    tx.commit().map_err(|e| e.to_string())?;
    emit_data_changed(&app);

    Ok(DownloadWordbookResult {
        deck_id,
        deck_name,
        imported_count,
        skipped_count,
    })
}
