use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::DbState;
use crate::overlay::{set_overlay_visible, OverlayStore};
use crate::platform::{self, OcrWordBox};

pub const SMART_TRIGGER_STATUS_EVENT: &str = "playscholar://smart-trigger-status";
pub const SMART_TRIGGER_HUSH_EVENT: &str = "playscholar://smart-trigger-hush";
const SETTINGS_KEY: &str = "smart_trigger_settings_v1";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct NormalizedRect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Default for NormalizedRect {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct VisualFingerprint {
    pub id: String,
    pub name: String,
    pub dhash: u64,
    pub mean_luma: u8,
    pub mean_sat: u8,
    pub roi: Option<NormalizedRect>,
}

impl Default for VisualFingerprint {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            dhash: 0,
            mean_luma: 0,
            mean_sat: 0,
            roi: None,
        }
    }
}

pub fn default_ocr_keywords() -> Vec<String> {
    vec![
        "正在匹配".to_string(),
        "匹配中".to_string(),
        "预计时间".to_string(),
        "寻找对局".to_string(),
        "对手回合".to_string(),
        "等待复活".to_string(),
        "Loading".to_string(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct SmartTriggerProfileConfig {
    pub enabled: bool,
    pub ocr_enabled: bool,
    pub ocr_keywords: Vec<String>,
    pub ocr_exclude_keywords: Vec<String>,
    pub ocr_interval_ms: u32,
    pub ocr_confirm_frames: u32,
    pub ocr_roi: Option<NormalizedRect>,
    pub ocr_follow_enabled: bool,
    pub visual_enabled: bool,
    pub visual_samples: Vec<VisualFingerprint>,
    pub apm_guard_enabled: bool,
    pub apm_threshold: u32,
    pub apm_cooldown_sec: u32,
    pub title_enabled: bool,
    pub title_wake_keywords: Vec<String>,
    pub title_hide_keywords: Vec<String>,
    pub idle_enabled: bool,
    pub idle_seconds: u32,
}

impl Default for SmartTriggerProfileConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            ocr_enabled: true,
            ocr_keywords: default_ocr_keywords(),
            ocr_exclude_keywords: Vec::new(),
            ocr_interval_ms: 1800,
            ocr_confirm_frames: 2,
            ocr_roi: None,
            ocr_follow_enabled: true,
            visual_enabled: false,
            visual_samples: Vec::new(),
            apm_guard_enabled: true,
            apm_threshold: 90,
            apm_cooldown_sec: 6,
            title_enabled: false,
            title_wake_keywords: Vec::new(),
            title_hide_keywords: Vec::new(),
            idle_enabled: false,
            idle_seconds: 4,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct SmartTriggerSettings {
    pub profiles: HashMap<String, SmartTriggerProfileConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SmartTriggerStatus {
    pub enabled: bool,
    pub apm: u32,
    pub hushed_by_apm: bool,
    pub matched_source: Option<String>,
    pub matched_keyword: Option<String>,
    pub last_ocr_snippet: String,
    pub window_title: String,
    pub idle_ms: u64,
    pub auto_shown: bool,
    pub follow_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrTestResult {
    pub engine_available: bool,
    pub full_text: String,
    pub matched_keyword: Option<String>,
    pub matched_rect: Option<NormalizedRect>,
    pub window_title: String,
    pub foreground_exe: Option<String>,
    pub latency_ms: u64,
}

pub struct SmartTriggerStore(pub Mutex<SmartTriggerSettings>);

// ─── Sliding-Window APM Tracker ───────────────────────────────────────────────

static INPUT_EVENTS: OnceLock<Mutex<VecDeque<Instant>>> = OnceLock::new();
const APM_WINDOW: Duration = Duration::from_secs(10);

pub fn record_input_activity() {
    let now = Instant::now();
    let queue = INPUT_EVENTS.get_or_init(|| Mutex::new(VecDeque::with_capacity(256)));
    if let Ok(mut guard) = queue.try_lock() {
        while let Some(&front) = guard.front() {
            if now.duration_since(front) > APM_WINDOW {
                guard.pop_front();
            } else {
                break;
            }
        }
        if guard.len() < 2000 {
            guard.push_back(now);
        }
    }
}

pub fn current_apm() -> u32 {
    let now = Instant::now();
    let queue = INPUT_EVENTS.get_or_init(|| Mutex::new(VecDeque::with_capacity(256)));
    let mut guard = queue.lock().unwrap_or_else(|e| e.into_inner());
    while let Some(&front) = guard.front() {
        if now.duration_since(front) > APM_WINDOW {
            guard.pop_front();
        } else {
            break;
        }
    }
    // 10-second sliding window -> multiply by 6 for Actions Per Minute
    (guard.len() as u32).saturating_mul(6)
}

// ─── Pure Helper Functions ────────────────────────────────────────────────────

/// Black-fills the intersection of PlayScholar's own overlay rectangle inside a captured BGRA
/// buffer so offline OCR never self-triggers on PlayScholar's own text.
pub fn mask_overlay_rect_in_bgra(
    bgra: &mut [u8],
    cap_w: u32,
    cap_h: u32,
    cap_rect: (i32, i32, i32, i32),
    overlay_rect: (i32, i32, i32, i32),
) {
    let (cx0, cy0, cx1, cy1) = cap_rect;
    let (ox0, oy0, ox1, oy1) = overlay_rect;
    let cap_span_x = cx1 - cx0;
    let cap_span_y = cy1 - cy0;
    if cap_w == 0 || cap_h == 0 || cap_span_x <= 0 || cap_span_y <= 0 {
        return;
    }

    let ix0 = cx0.max(ox0);
    let iy0 = cy0.max(oy0);
    let ix1 = cx1.min(ox1);
    let iy1 = cy1.min(oy1);
    if ix1 <= ix0 || iy1 <= iy0 {
        return;
    }

    let px0 = (((ix0 - cx0) as f64 / cap_span_x as f64) * cap_w as f64).floor() as i64;
    let py0 = (((iy0 - cy0) as f64 / cap_span_y as f64) * cap_h as f64).floor() as i64;
    let px1 = (((ix1 - cx0) as f64 / cap_span_x as f64) * cap_w as f64).ceil() as i64;
    let py1 = (((iy1 - cy0) as f64 / cap_span_y as f64) * cap_h as f64).ceil() as i64;

    let x_start = px0.clamp(0, cap_w as i64) as usize;
    let x_end = px1.clamp(0, cap_w as i64) as usize;
    let y_start = py0.clamp(0, cap_h as i64) as usize;
    let y_end = py1.clamp(0, cap_h as i64) as usize;

    let stride = (cap_w as usize) * 4;
    for y in y_start..y_end {
        let row_base = y * stride;
        for x in x_start..x_end {
            let idx = row_base + x * 4;
            if idx + 3 < bgra.len() {
                bgra[idx] = 0;
                bgra[idx + 1] = 0;
                bgra[idx + 2] = 0;
                bgra[idx + 3] = 255;
            }
        }
    }
}

fn normalize_ocr_text(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// CJK-safe case-insensitive keyword matching that ignores whitespace inserted by Windows OCR
/// between CJK characters (e.g. `"正 在 匹 配"` matches `"正在匹配"`), respects `exclude_keywords`,
/// and returns the union bounding box of matched words when available.
pub fn match_ocr_keywords(
    full_text: &str,
    words: &[OcrWordBox],
    keywords: &[String],
    exclude_keywords: &[String],
) -> Option<(String, Option<NormalizedRect>)> {
    let norm_full = normalize_ocr_text(full_text);
    if norm_full.is_empty() {
        return None;
    }

    for ex in exclude_keywords {
        let norm_ex = normalize_ocr_text(ex);
        if !norm_ex.is_empty() && norm_full.contains(&norm_ex) {
            return None;
        }
    }

    for kw in keywords {
        let norm_kw = normalize_ocr_text(kw);
        if norm_kw.is_empty() {
            continue;
        }
        if norm_full.contains(&norm_kw) {
            let hit_rect = locate_keyword_rect_in_words(words, &norm_kw);
            return Some((kw.trim().to_string(), hit_rect));
        }
    }

    None
}

fn locate_keyword_rect_in_words(words: &[OcrWordBox], norm_kw: &str) -> Option<NormalizedRect> {
    if words.is_empty() || norm_kw.is_empty() {
        return None;
    }
    let mut joined = String::new();
    let mut char_word_idx: Vec<usize> = Vec::new();

    for (idx, word) in words.iter().enumerate() {
        let nw = normalize_ocr_text(&word.text);
        for ch in nw.chars() {
            joined.push(ch);
            char_word_idx.push(idx);
        }
    }

    let byte_start = joined.find(norm_kw)?;
    let char_start = joined[..byte_start].chars().count();
    let kw_char_len = norm_kw.chars().count();
    let char_end = (char_start + kw_char_len).min(char_word_idx.len());
    if char_start >= char_end {
        return None;
    }

    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;

    for &w_idx in &char_word_idx[char_start..char_end] {
        let wb = &words[w_idx];
        min_x = min_x.min(wb.x);
        min_y = min_y.min(wb.y);
        max_x = max_x.max(wb.x + wb.w);
        max_y = max_y.max(wb.y + wb.h);
    }

    if min_x <= max_x && min_y <= max_y {
        let x = min_x.clamp(0.0, 1.0);
        let y = min_y.clamp(0.0, 1.0);
        let w = (max_x - min_x).clamp(0.01, 1.0 - x);
        let h = (max_y - min_y).clamp(0.01, 1.0 - y);
        Some(NormalizedRect { x, y, w, h })
    } else {
        None
    }
}

/// Computes an 8×8 perceptual dHash (`u64`), mean luma (`0..=255`), and mean saturation (`0..=255`)
/// from a 32-bit BGRA image buffer.
pub fn compute_visual_fingerprint(bgra: &[u8], w: u32, h: u32) -> (u64, u8, u8) {
    let expected = (w as usize).saturating_mul(h as usize).saturating_mul(4);
    if w == 0 || h == 0 || bgra.len() < expected {
        return (0, 0, 0);
    }

    // 9×8 luma grid for 8×8 horizontal gradient dHash
    let mut grid = [[0f64; 9]; 8];
    for gy in 0..8usize {
        let y0 = (gy * h as usize) / 8;
        let y1 = (((gy + 1) * h as usize) / 8).max(y0 + 1).min(h as usize);
        for gx in 0..9usize {
            let x0 = (gx * w as usize) / 9;
            let x1 = (((gx + 1) * w as usize) / 9).max(x0 + 1).min(w as usize);
            let mut sum = 0u64;
            let mut count = 0u64;
            for y in y0..y1 {
                let row = y * (w as usize) * 4;
                for x in x0..x1 {
                    let idx = row + x * 4;
                    let b = bgra[idx] as u64;
                    let g = bgra[idx + 1] as u64;
                    let r = bgra[idx + 2] as u64;
                    let luma = (299 * r + 587 * g + 114 * b) / 1000;
                    sum += luma;
                    count += 1;
                }
            }
            grid[gy][gx] = if count > 0 {
                sum as f64 / count as f64
            } else {
                0.0
            };
        }
    }

    let mut dhash: u64 = 0;
    for gy in 0..8usize {
        for gx in 0..8usize {
            if grid[gy][gx] > grid[gy][gx + 1] {
                dhash |= 1u64 << (gy * 8 + gx);
            }
        }
    }

    // Subsampled mean luma & mean chroma saturation across the frame
    let step_x = ((w as usize) / 64).max(1);
    let step_y = ((h as usize) / 64).max(1);
    let mut luma_sum: u64 = 0;
    let mut sat_sum: u64 = 0;
    let mut samples: u64 = 0;

    let mut y = 0usize;
    while y < h as usize {
        let row = y * (w as usize) * 4;
        let mut x = 0usize;
        while x < w as usize {
            let idx = row + x * 4;
            let b = bgra[idx];
            let g = bgra[idx + 1];
            let r = bgra[idx + 2];
            let luma = (299u32 * r as u32 + 587u32 * g as u32 + 114u32 * b as u32) / 1000;
            let max_c = r.max(g).max(b);
            let min_c = r.min(g).min(b);
            let sat = (max_c - min_c) as u64;
            luma_sum += luma as u64;
            sat_sum += sat;
            samples += 1;
            x += step_x;
        }
        y += step_y;
    }

    let mean_luma = if samples > 0 {
        (luma_sum / samples).min(255) as u8
    } else {
        0
    };
    let mean_sat = if samples > 0 {
        (sat_sum / samples).min(255) as u8
    } else {
        0
    };

    (dhash, mean_luma, mean_sat)
}

pub fn matches_visual_sample(
    sample: &VisualFingerprint,
    dhash: u64,
    mean_luma: u8,
    mean_sat: u8,
) -> bool {
    let hamming = (sample.dhash ^ dhash).count_ones();
    let luma_diff = (sample.mean_luma as i16 - mean_luma as i16).unsigned_abs();
    let sat_diff = (sample.mean_sat as i16 - mean_sat as i16).unsigned_abs();
    hamming <= 10 && luma_diff <= 20 && sat_diff <= 25
}

/// Expands a matched normalized rect by ±8% on all sides, clamped to `0.0..=1.0`,
/// for lightweight adaptive follow-up OCR scanning (handles draggable match bars).
pub fn compute_followup_rect(hit: NormalizedRect) -> NormalizedRect {
    let pad = 0.08f32;
    let x0 = (hit.x - pad).clamp(0.0, 1.0);
    let y0 = (hit.y - pad).clamp(0.0, 1.0);
    let x1 = (hit.x + hit.w + pad).clamp(0.0, 1.0);
    let y1 = (hit.y + hit.h + pad).clamp(0.0, 1.0);
    let w = (x1 - x0).max(0.05).min(1.0 - x0);
    let h = (y1 - y0).max(0.05).min(1.0 - y0);
    NormalizedRect { x: x0, y: y0, w, h }
}

fn map_subrect_to_screen(
    parent: (i32, i32, i32, i32),
    roi: NormalizedRect,
) -> (i32, i32, i32, i32) {
    let pw = (parent.2 - parent.0).max(1) as f32;
    let ph = (parent.3 - parent.1).max(1) as f32;
    let left = parent.0 + (roi.x.clamp(0.0, 0.99) * pw).round() as i32;
    let top = parent.1 + (roi.y.clamp(0.0, 0.99) * ph).round() as i32;
    let right = (parent.0 + ((roi.x + roi.w).clamp(0.01, 1.0) * pw).round() as i32)
        .max(left + 16)
        .min(parent.2);
    let bottom = (parent.1 + ((roi.y + roi.h).clamp(0.01, 1.0) * ph).round() as i32)
        .max(top + 16)
        .min(parent.3);
    (left, top, right, bottom)
}

fn project_local_rect_to_parent(local: NormalizedRect, parent_roi: NormalizedRect) -> NormalizedRect {
    NormalizedRect {
        x: (parent_roi.x + local.x * parent_roi.w).clamp(0.0, 1.0),
        y: (parent_roi.y + local.y * parent_roi.h).clamp(0.0, 1.0),
        w: (local.w * parent_roi.w).clamp(0.01, 1.0),
        h: (local.h * parent_roi.h).clamp(0.01, 1.0),
    }
}

// ─── State Machine ────────────────────────────────────────────────────────────

#[derive(Debug, Default)]
pub struct SmartTriggerStateMachine {
    pub confirm_hits: u32,
    pub confirm_misses: u32,
    pub triggered: bool,
    pub follow_rect: Option<NormalizedRect>,
    pub hushed_by_apm: bool,
    pub apm_cooldown_until: Option<Instant>,
}

impl SmartTriggerStateMachine {
    pub fn reset(&mut self) {
        self.confirm_hits = 0;
        self.confirm_misses = 0;
        self.triggered = false;
        self.follow_rect = None;
        self.hushed_by_apm = false;
        self.apm_cooldown_until = None;
    }

    /// Updates High-APM Ranked Focus Guard state.
    /// Returns `Some(true)` on transition into hushed mode, `Some(false)` when cooldown finishes.
    pub fn update_apm(
        &mut self,
        now: Instant,
        guard_enabled: bool,
        apm: u32,
        threshold: u32,
        cooldown_sec: u32,
    ) -> Option<bool> {
        if !guard_enabled {
            if self.hushed_by_apm {
                self.hushed_by_apm = false;
                self.apm_cooldown_until = None;
                return Some(false);
            }
            return None;
        }

        let thresh = threshold.max(10);
        let cd = Duration::from_secs(cooldown_sec.max(1) as u64);

        if apm >= thresh {
            self.apm_cooldown_until = Some(now + cd);
            if !self.hushed_by_apm {
                self.hushed_by_apm = true;
                return Some(true);
            }
            return None;
        }

        if self.hushed_by_apm {
            if let Some(until) = self.apm_cooldown_until {
                if now >= until {
                    self.hushed_by_apm = false;
                    self.apm_cooldown_until = None;
                    return Some(false);
                }
            } else {
                self.hushed_by_apm = false;
                return Some(false);
            }
        }
        None
    }

    /// Feeds one scene observation into the debounce & adaptive follow-up state machine.
    /// Returns `Some(true)` when wake is confirmed, `Some(false)` when clear is confirmed.
    pub fn record_scene_observation(
        &mut self,
        matched: bool,
        hit_rect: Option<NormalizedRect>,
        confirm_frames: u32,
        follow_enabled: bool,
    ) -> Option<bool> {
        let required = confirm_frames.max(1);
        if matched {
            self.confirm_hits = self.confirm_hits.saturating_add(1);
            self.confirm_misses = 0;
            if follow_enabled {
                if let Some(rect) = hit_rect {
                    self.follow_rect = Some(compute_followup_rect(rect));
                }
            }
            if !self.triggered && self.confirm_hits >= required {
                self.triggered = true;
                return Some(true);
            }
        } else {
            // Immediately drop follow-up ROI on a miss so the next scan falls back to full window
            if self.follow_rect.is_some() {
                self.follow_rect = None;
            }
            self.confirm_misses = self.confirm_misses.saturating_add(1);
            self.confirm_hits = 0;
            if self.triggered && self.confirm_misses >= required {
                self.triggered = false;
                return Some(false);
            }
        }
        None
    }
}

// ─── Persistence ──────────────────────────────────────────────────────────────

pub fn load_persisted_settings(conn: &rusqlite::Connection) -> SmartTriggerSettings {
    let raw: Result<String, _> = conn.query_row(
        "SELECT value_json FROM app_settings WHERE key = ?1",
        rusqlite::params![SETTINGS_KEY],
        |r| r.get(0),
    );
    match raw {
        Ok(json) => serde_json::from_str::<SmartTriggerSettings>(&json).unwrap_or_default(),
        Err(_) => SmartTriggerSettings::default(),
    }
}

fn persist_settings(
    conn: &rusqlite::Connection,
    settings: &SmartTriggerSettings,
) -> Result<(), String> {
    let json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
        rusqlite::params![SETTINGS_KEY, json],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ─── Tauri Commands ───────────────────────────────────────────────────────────

#[tauri::command]
pub fn get_smart_trigger_settings(store: State<'_, SmartTriggerStore>) -> SmartTriggerSettings {
    store.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[tauri::command]
pub fn save_smart_trigger_settings(
    db: State<'_, DbState>,
    store: State<'_, SmartTriggerStore>,
    settings: SmartTriggerSettings,
) -> Result<SmartTriggerSettings, String> {
    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        persist_settings(&conn, &settings)?;
    }
    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
    *guard = settings.clone();
    Ok(settings)
}

fn is_self_foreground(fg_with_pid: Option<&(String, u32)>) -> bool {
    match fg_with_pid {
        Some((exe, pid)) => {
            *pid == std::process::id() || exe.trim().to_ascii_lowercase().starts_with("playscholar")
        }
        None => false,
    }
}

fn mask_self_windows_in_bgra(
    app: &AppHandle,
    overlay_visible: bool,
    bgra: &mut [u8],
    cap_w: u32,
    cap_h: u32,
    cap_rect: (i32, i32, i32, i32),
) {
    if overlay_visible {
        if let Some(ov_win) = app.get_webview_window("overlay") {
            if let Some(ov_rect) = platform::get_window_rect(&ov_win) {
                mask_overlay_rect_in_bgra(bgra, cap_w, cap_h, cap_rect, ov_rect);
            }
        }
    }
    if let Some(main_win) = app.get_webview_window("main") {
        if main_win.is_visible().unwrap_or(false) {
            if let Some(main_rect) = platform::get_window_rect(&main_win) {
                mask_overlay_rect_in_bgra(bgra, cap_w, cap_h, cap_rect, main_rect);
            }
        }
    }
}

#[tauri::command]
pub fn test_smart_trigger_ocr(
    app: AppHandle,
    store: State<'_, SmartTriggerStore>,
    overlay_store: State<'_, OverlayStore>,
    profile_id: Option<String>,
    config: Option<SmartTriggerProfileConfig>,
) -> Result<OcrTestResult, String> {
    let started = Instant::now();
    let active_pid = profile_id.unwrap_or_else(|| {
        overlay_store
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .active_profile_id
            .clone()
    });
    let cfg = config.unwrap_or_else(|| {
        store
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .profiles
            .get(&active_pid)
            .cloned()
            .unwrap_or_default()
    });

    let fg_with_pid = platform::get_foreground_executable_with_pid();
    if is_self_foreground(fg_with_pid.as_ref()) {
        return Err(
            "当前前台是 PlayScholar 自身窗口，请先切到目标游戏窗口再测试 OCR。".to_string(),
        );
    }
    let fg_exe = fg_with_pid.map(|(exe, _)| exe);
    let window_title = platform::get_foreground_window_title().unwrap_or_default();
    let fg_rect = platform::get_foreground_window_rect()
        .ok_or_else(|| "No foreground window available".to_string())?;

    let cap_rect = if let Some(roi) = cfg.ocr_roi {
        map_subrect_to_screen(fg_rect, roi)
    } else {
        fg_rect
    };

    let (mut bgra, cap_w, cap_h) = platform::capture_screen_region_bgra(
        cap_rect.0,
        cap_rect.1,
        cap_rect.2 - cap_rect.0,
        cap_rect.3 - cap_rect.1,
        1280,
        720,
    )?;

    let overlay_visible = overlay_store
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .visible;
    mask_self_windows_in_bgra(&app, overlay_visible, &mut bgra, cap_w, cap_h, cap_rect);

    let ocr = platform::run_windows_offline_ocr(&bgra, cap_w, cap_h)?;
    let matched = if ocr.engine_available {
        match_ocr_keywords(
            &ocr.full_text,
            &ocr.words,
            &cfg.ocr_keywords,
            &cfg.ocr_exclude_keywords,
        )
    } else {
        None
    };

    Ok(OcrTestResult {
        engine_available: ocr.engine_available,
        full_text: ocr.full_text,
        matched_keyword: matched.as_ref().map(|(kw, _)| kw.clone()),
        matched_rect: matched.and_then(|(_, rect)| rect),
        window_title,
        foreground_exe: fg_exe,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
pub fn capture_visual_fingerprint(
    app: AppHandle,
    overlay_store: State<'_, OverlayStore>,
    name: String,
    roi: Option<NormalizedRect>,
) -> Result<VisualFingerprint, String> {
    let fg_with_pid = platform::get_foreground_executable_with_pid();
    if is_self_foreground(fg_with_pid.as_ref()) {
        return Err(
            "当前前台是 PlayScholar 自身窗口，请先切到目标游戏窗口再采集视觉指纹。".to_string(),
        );
    }
    let fg_rect = platform::get_foreground_window_rect()
        .ok_or_else(|| "No foreground window available".to_string())?;
    let cap_rect = if let Some(r) = roi {
        map_subrect_to_screen(fg_rect, r)
    } else {
        fg_rect
    };

    let (mut bgra, cap_w, cap_h) = platform::capture_screen_region_bgra(
        cap_rect.0,
        cap_rect.1,
        cap_rect.2 - cap_rect.0,
        cap_rect.3 - cap_rect.1,
        640,
        360,
    )?;

    let overlay_visible = overlay_store
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .visible;
    mask_self_windows_in_bgra(&app, overlay_visible, &mut bgra, cap_w, cap_h, cap_rect);

    let (dhash, mean_luma, mean_sat) = compute_visual_fingerprint(&bgra, cap_w, cap_h);
    let ts = chrono::Utc::now().timestamp_millis();
    Ok(VisualFingerprint {
        id: format!("vf_{ts}"),
        name: if name.trim().is_empty() {
            format!("Sample {ts}")
        } else {
            name.trim().to_string()
        },
        dhash,
        mean_luma,
        mean_sat,
        roi,
    })
}

// ─── Background Monitor Thread ────────────────────────────────────────────────

fn match_title_keywords(title: &str, keywords: &[String]) -> Option<String> {
    let norm_title = normalize_ocr_text(title);
    if norm_title.is_empty() {
        return None;
    }
    for kw in keywords {
        let norm_kw = normalize_ocr_text(kw);
        if !norm_kw.is_empty() && norm_title.contains(&norm_kw) {
            return Some(kw.trim().to_string());
        }
    }
    None
}

pub fn spawn_smart_trigger_monitor(app: AppHandle) {
    std::thread::spawn(move || {
        let mut sm = SmartTriggerStateMachine::default();
        let mut match_seen=0u8;let mut match_left=0u8;let mut latched=false;
        let mut last_profile_id = String::new();
        let mut auto_shown = false;
        let mut auto_hushed = false;
        let mut last_heavy_scan = Instant::now() - Duration::from_secs(10);
        let mut last_status_emit = Instant::now() - Duration::from_secs(5);
        let mut last_ocr_snippet = String::new();
        let mut last_heavy_match: Option<(String, String, Option<NormalizedRect>)> = None;

        loop {
            std::thread::sleep(Duration::from_millis(300));
            let now = Instant::now();

            let (active_profile_id, visible, panic_hidden) = {
                let store = app.state::<OverlayStore>();
                let g = store.0.lock().unwrap_or_else(|e| e.into_inner());
                (g.active_profile_id.clone(), g.visible, g.panic_hidden)
            };

            if active_profile_id != last_profile_id {
                match_seen=0;match_left=0;latched=false;
                last_profile_id = active_profile_id.clone();
                sm.reset();
                auto_shown = false;
                auto_hushed = false;
                last_heavy_match = None;
                last_ocr_snippet.clear();
            }

            let cfg = {
                let st_store = app.state::<SmartTriggerStore>();
                let g = st_store.0.lock().unwrap_or_else(|e| e.into_inner());
                g.profiles
                    .get(&active_profile_id)
                    .cloned()
                    .unwrap_or_default()
            };

            if !cfg.enabled {
                if sm.hushed_by_apm {
                    let _ = app.emit(SMART_TRIGGER_HUSH_EVENT, false);
                }
                if sm.triggered || sm.hushed_by_apm || auto_shown || auto_hushed {
                    sm.reset();
                    auto_shown = false;
                    auto_hushed = false;
                    last_heavy_match = None;
                    let _ = app.emit(SMART_TRIGGER_STATUS_EVENT, SmartTriggerStatus::default());
                }
                continue;
            }

            let fg_with_pid = platform::get_foreground_executable_with_pid();
            let is_self_fg = is_self_foreground(fg_with_pid.as_ref());

            let apm = current_apm();
            let idle_ms = platform::get_idle_ms();
            let window_title = platform::get_foreground_window_title().unwrap_or_default();

            if is_self_fg {
                match_seen = 0;
                if now.duration_since(last_status_emit) >= Duration::from_millis(1000) {
                    last_status_emit = now;
                    let _ = app.emit(
                        SMART_TRIGGER_STATUS_EVENT,
                        SmartTriggerStatus {
                            enabled: true,
                            apm,
                            hushed_by_apm: sm.hushed_by_apm,
                            matched_source: None,
                            matched_keyword: None,
                            last_ocr_snippet: last_ocr_snippet.clone(),
                            window_title,
                            idle_ms,
                            auto_shown,
                            follow_active: sm.follow_rect.is_some(),
                        },
                    );
                }
                continue;
            }

            // 1. High-APM Ranked Focus Guard
            if let Some(now_hushed) = sm.update_apm(
                now,
                cfg.apm_guard_enabled,
                apm,
                cfg.apm_threshold,
                cfg.apm_cooldown_sec,
            ) {
                let _ = app.emit(SMART_TRIGGER_HUSH_EVENT, now_hushed);
                if now_hushed {
                    if visible {
                        let store = app.state::<OverlayStore>();
                        let _ = set_overlay_visible(app.clone(), store, false);
                        auto_hushed = true;
                    }
                } else if auto_hushed && !panic_hidden {
                    let store = app.state::<OverlayStore>();
                    let _ = set_overlay_visible(app.clone(), store, true);
                    auto_hushed = false;
                }
            }

            // 2. Heavy Scene Scan (Offline Windows OCR & Visual Fingerprint)
            let interval = Duration::from_millis(cfg.ocr_interval_ms.clamp(1000, 5000) as u64);
            let mut ran_heavy = false;
            if (cfg.ocr_enabled || (cfg.visual_enabled && !cfg.visual_samples.is_empty()))
                && now.duration_since(last_heavy_scan) >= interval
            {
                last_heavy_scan = now;
                ran_heavy = true;
                last_heavy_match = None;

                if let Some(fg_rect) = platform::get_foreground_window_rect() {
                    let (active_roi, follow_used) = if let Some(manual_roi) = cfg.ocr_roi {
                        (Some(manual_roi), false)
                    } else if cfg.ocr_follow_enabled {
                        if let Some(froi) = sm.follow_rect {
                            (Some(froi), true)
                        } else {
                            (None, false)
                        }
                    } else {
                        (None, false)
                    };

                    let cap_rect = if let Some(roi) = active_roi {
                        map_subrect_to_screen(fg_rect, roi)
                    } else {
                        fg_rect
                    };

                    if let Ok((mut bgra, cap_w, cap_h)) = platform::capture_screen_region_bgra(
                        cap_rect.0,
                        cap_rect.1,
                        cap_rect.2 - cap_rect.0,
                        cap_rect.3 - cap_rect.1,
                        1280,
                        720,
                    ) {
                        mask_self_windows_in_bgra(&app, visible, &mut bgra, cap_w, cap_h, cap_rect);

                        let gate_policy=app.state::<OverlayStore>().0.lock().unwrap().policy.clone();
                        let mut match_signal=false;
                        if cfg.ocr_enabled {
                            if let Ok(ocr) = platform::run_windows_offline_ocr(&bgra, cap_w, cap_h)
                            {
                                if ocr.engine_available {
                                    if gate_policy.post>0{
                                      let words=if gate_policy.keywords.is_empty(){"胜利,失败,Victory,Defeat,结算,本局战绩,MVP,再来一局"}else{&gate_policy.keywords};
                                      let positive=words.split([',','，']).map(str::trim).filter(|s|!s.is_empty()).map(str::to_string).collect::<Vec<_>>();
                                      match_signal=match_ocr_keywords(&ocr.full_text,&ocr.words,&positive,&cfg.ocr_exclude_keywords).is_some();
                                    }
                                    let snippet: String =
                                        ocr.full_text.chars().take(120).collect();
                                    last_ocr_snippet = snippet;
                                    if let Some((kw, local_rect)) = match_ocr_keywords(
                                        &ocr.full_text,
                                        &ocr.words,
                                        &cfg.ocr_keywords,
                                        &cfg.ocr_exclude_keywords,
                                    ) {
                                        let global_rect = match (local_rect, active_roi) {
                                            (Some(lr), Some(pr)) => {
                                                Some(project_local_rect_to_parent(lr, pr))
                                            }
                                            (lr, _) => lr,
                                        };
                                        last_heavy_match =
                                            Some(("ocr".to_string(), kw, global_rect));
                                    }
                                }
                            }
                        }

                        if last_heavy_match.is_none()
                            && cfg.visual_enabled
                            && !cfg.visual_samples.is_empty()
                        {
                            // If we used follow-up ROI for OCR, capture full window for visual samples without ROI
                            let mut vis_bgra_full: Option<(Vec<u8>, u32, u32)> = None;
                            for sample in &cfg.visual_samples {
                                let fp = if let Some(s_roi) = sample.roi {
                                    let s_rect = map_subrect_to_screen(fg_rect, s_roi);
                                    platform::capture_screen_region_bgra(
                                        s_rect.0,
                                        s_rect.1,
                                        s_rect.2 - s_rect.0,
                                        s_rect.3 - s_rect.1,
                                        640,
                                        360,
                                    )
                                    .ok()
                                    .map(|(b, w, h)| compute_visual_fingerprint(&b, w, h))
                                } else if !follow_used && cfg.ocr_roi.is_none() {
                                    Some(compute_visual_fingerprint(&bgra, cap_w, cap_h))
                                } else {
                                    if vis_bgra_full.is_none() {
                                        vis_bgra_full = platform::capture_screen_region_bgra(
                                            fg_rect.0,
                                            fg_rect.1,
                                            fg_rect.2 - fg_rect.0,
                                            fg_rect.3 - fg_rect.1,
                                            640,
                                            360,
                                        )
                                        .ok();
                                    }
                                    vis_bgra_full
                                        .as_ref()
                                        .map(|(b, w, h)| compute_visual_fingerprint(b, *w, *h))
                                };

                                if let Some((dhash, luma, sat)) = fp {
                                    if matches_visual_sample(sample, dhash, luma, sat) {
                                        if gate_policy.samples.split([',','，']).any(|v|v.trim()==sample.name&&!v.trim().is_empty()){match_signal=true}
                                        last_heavy_match = Some((
                                            "visual".to_string(),
                                            sample.name.clone(),
                                            sample.roi,
                                        ));
                                        break;
                                    }
                                }
                            }
                        }
                        if gate_policy.post>0{
                           if match_signal{match_left=0;match_seen=match_seen.saturating_add(1);
                             if match_seen>=2&&!latched{latched=true;crate::db::todos::post(&app,false)}
                           }else{match_seen=0;match_left=match_left.saturating_add(1);if match_left>=2{latched=false}}
                        }
                    }
                }
            }

            if app.state::<OverlayStore>().0.lock().unwrap().gate.is_some(){continue}
            // 3. Combine fast signals (Window Title & Idle) with heavy scan result
            let mut matched_source: Option<String> = None;
            let mut matched_keyword: Option<String> = None;
            let mut hit_rect: Option<NormalizedRect> = None;
            let mut force_hide = false;

            if cfg.title_enabled {
                if match_title_keywords(&window_title, &cfg.title_hide_keywords).is_some() {
                    force_hide = true;
                } else if let Some(kw) =
                    match_title_keywords(&window_title, &cfg.title_wake_keywords)
                {
                    matched_source = Some("title".to_string());
                    matched_keyword = Some(kw);
                }
            }

            if !force_hide && matched_source.is_none() {
                if let Some((ref src, ref kw, rect)) = last_heavy_match {
                    matched_source = Some(src.clone());
                    matched_keyword = Some(kw.clone());
                    hit_rect = rect;
                }
            }

            if !force_hide
                && matched_source.is_none()
                && cfg.idle_enabled
                && idle_ms >= (cfg.idle_seconds.max(1) as u64) * 1000
            {
                matched_source = Some("idle".to_string());
                matched_keyword = Some(format!("idle {}s", cfg.idle_seconds));
            }

            // Only advance OCR/visual debounce counters when either a heavy scan ran or fast signals are active
            let should_step = ran_heavy || cfg.title_enabled || cfg.idle_enabled;
            if should_step {
                let is_matched = !force_hide && matched_source.is_some();
                if let Some(confirmed) = sm.record_scene_observation(
                    is_matched,
                    hit_rect,
                    cfg.ocr_confirm_frames,
                    cfg.ocr_follow_enabled && cfg.ocr_roi.is_none(),
                ) {
                    if confirmed {
                        if !visible && !panic_hidden && !sm.hushed_by_apm {
                            let store = app.state::<OverlayStore>();
                            let _ = set_overlay_visible(app.clone(), store, true);
                            auto_shown = true;
                        }
                    } else if auto_shown {
                        let store = app.state::<OverlayStore>();
                        let _ = set_overlay_visible(app.clone(), store, false);
                        auto_shown = false;
                    }
                }
            }

            if ran_heavy || now.duration_since(last_status_emit) >= Duration::from_millis(900) {
                last_status_emit = now;
                let _ = app.emit(
                    SMART_TRIGGER_STATUS_EVENT,
                    SmartTriggerStatus {
                        enabled: true,
                        apm,
                        hushed_by_apm: sm.hushed_by_apm,
                        matched_source,
                        matched_keyword,
                        last_ocr_snippet: last_ocr_snippet.clone(),
                        window_title,
                        idle_ms,
                        auto_shown,
                        follow_active: sm.follow_rect.is_some(),
                    },
                );
            }
        }
    });
}

// ─── Unit Tests ───────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ocr_matches_cjk_with_internal_spaces_and_respects_exclusions() {
        let words = vec![
            OcrWordBox {
                text: "正".into(),
                x: 0.40,
                y: 0.05,
                w: 0.03,
                h: 0.04,
            },
            OcrWordBox {
                text: "在".into(),
                x: 0.43,
                y: 0.05,
                w: 0.03,
                h: 0.04,
            },
            OcrWordBox {
                text: "匹".into(),
                x: 0.46,
                y: 0.05,
                w: 0.03,
                h: 0.04,
            },
            OcrWordBox {
                text: "配".into(),
                x: 0.49,
                y: 0.05,
                w: 0.03,
                h: 0.04,
            },
        ];
        let keywords = vec!["正在匹配".to_string(), "Loading".to_string()];

        let hit = match_ocr_keywords("正 在 匹 配  01:23", &words, &keywords, &[]);
        assert!(hit.is_some());
        let (kw, rect) = hit.unwrap();
        assert_eq!(kw, "正在匹配");
        let rect = rect.expect("bounding rect should be computed");
        assert!((rect.x - 0.40).abs() < 0.001);
        assert!((rect.w - 0.12).abs() < 0.002);

        // Case-insensitive English match
        let en_hit = match_ocr_keywords("lOaDiNg map...", &[], &keywords, &[]);
        assert_eq!(en_hit.unwrap().0, "Loading");

        // Exclusion keyword blocks match
        let excluded = match_ocr_keywords(
            "正 在 匹 配 已取消",
            &words,
            &keywords,
            &["已取消".to_string()],
        );
        assert!(excluded.is_none());
    }

    #[test]
    fn overlay_self_masking_zeros_only_intersection_pixels() {
        // 10×10 BGRA buffer filled with white (255, 255, 255, 255)
        let mut bgra = vec![255u8; 10 * 10 * 4];
        // Capture covers screen (100, 100) -> (200, 200) (10x scale)
        // Overlay covers screen (120, 130) -> (150, 160) -> pixels x: 2..5, y: 3..6
        mask_overlay_rect_in_bgra(&mut bgra, 10, 10, (100, 100, 200, 200), (120, 130, 150, 160));

        // Inside intersection -> black (0, 0, 0, 255)
        let inside = (4 * 10 + 3) * 4;
        assert_eq!(&bgra[inside..inside + 4], &[0, 0, 0, 255]);

        // Outside intersection (pixel 0,0) -> untouched white
        let outside = 0usize;
        assert_eq!(&bgra[outside..outside + 4], &[255, 255, 255, 255]);
    }

    #[test]
    fn visual_fingerprint_dhash_luma_sat_matching() {
        // Horizontal gradient image (bright left -> dark right)
        let w = 36u32;
        let h = 24u32;
        let mut img_a = vec![0u8; (w * h * 4) as usize];
        let mut img_b = vec![0u8; (w * h * 4) as usize];
        let mut img_dark = vec![0u8; (w * h * 4) as usize];

        for y in 0..h {
            for x in 0..w {
                let idx = ((y * w + x) * 4) as usize;
                let v = (240u32.saturating_sub(x * 6)) as u8;
                img_a[idx] = v;
                img_a[idx + 1] = v;
                img_a[idx + 2] = v;
                img_a[idx + 3] = 255;

                // Slight noise (+5) should still match
                let v2 = v.saturating_add(5);
                img_b[idx] = v2;
                img_b[idx + 1] = v2;
                img_b[idx + 2] = v2;
                img_b[idx + 3] = 255;

                // Inverted & much darker should NOT match
                let v3 = (x * 2) as u8;
                img_dark[idx] = v3;
                img_dark[idx + 1] = v3;
                img_dark[idx + 2] = v3;
                img_dark[idx + 3] = 255;
            }
        }

        let (h_a, l_a, s_a) = compute_visual_fingerprint(&img_a, w, h);
        let (h_b, l_b, s_b) = compute_visual_fingerprint(&img_b, w, h);
        let (h_d, l_d, s_d) = compute_visual_fingerprint(&img_dark, w, h);

        let sample = VisualFingerprint {
            id: "s1".into(),
            name: "Queue".into(),
            dhash: h_a,
            mean_luma: l_a,
            mean_sat: s_a,
            roi: None,
        };

        assert!(matches_visual_sample(&sample, h_b, l_b, s_b));
        assert!(!matches_visual_sample(&sample, h_d, l_d, s_d));
    }

    #[test]
    fn debounce_and_followup_fallback_on_miss() {
        let mut sm = SmartTriggerStateMachine::default();
        let hit_box = NormalizedRect {
            x: 0.40,
            y: 0.10,
            w: 0.15,
            h: 0.05,
        };

        // Frame 1 hit: sets follow_rect, not yet confirmed (confirm_frames = 2)
        assert_eq!(sm.record_scene_observation(true, Some(hit_box), 2, true), None);
        assert!(!sm.triggered);
        let follow = sm.follow_rect.expect("follow rect should be active");
        assert!((follow.x - 0.32).abs() < 0.001);
        assert!((follow.y - 0.02).abs() < 0.001);

        // Frame 2 hit: confirms wake
        assert_eq!(sm.record_scene_observation(true, Some(hit_box), 2, true), Some(true));
        assert!(sm.triggered);

        // Frame 3 miss: immediately clears follow_rect to fall back to full window, not yet cleared
        assert_eq!(sm.record_scene_observation(false, None, 2, true), None);
        assert!(sm.follow_rect.is_none());
        assert!(sm.triggered);

        // Frame 4 miss: confirms clear
        assert_eq!(sm.record_scene_observation(false, None, 2, true), Some(false));
        assert!(!sm.triggered);
    }

    #[test]
    fn apm_hush_and_cooldown_transitions() {
        let mut sm = SmartTriggerStateMachine::default();
        let t0 = Instant::now();

        // Below threshold -> no hush
        assert_eq!(sm.update_apm(t0, true, 60, 90, 6), None);
        assert!(!sm.hushed_by_apm);

        // Above threshold -> transitions to hushed
        assert_eq!(sm.update_apm(t0, true, 120, 90, 6), Some(true));
        assert!(sm.hushed_by_apm);

        // Drops below threshold, but still inside 6s cooldown -> stays hushed
        let t_mid = t0 + Duration::from_secs(3);
        assert_eq!(sm.update_apm(t_mid, true, 20, 90, 6), None);
        assert!(sm.hushed_by_apm);

        // Past cooldown -> un-hushes
        let t_end = t0 + Duration::from_secs(7);
        assert_eq!(sm.update_apm(t_end, true, 20, 90, 6), Some(false));
        assert!(!sm.hushed_by_apm);
    }
}
