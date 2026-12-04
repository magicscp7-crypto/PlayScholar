use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::DbState;

pub const AUDIO_DUCK_EVENT: &str = "playscholar://audio-duck";
const CONFIG_KEY: &str = "audio_ducking_config_v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct AudioDuckingConfig {
    pub enabled: bool,
    pub threshold: f32,
    pub ducked_volume: f32,
    pub restore_delay_ms: u64,
}

impl Default for AudioDuckingConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            threshold: 0.15,
            ducked_volume: 0.20,
            restore_delay_ms: 1600,
        }
    }
}

impl AudioDuckingConfig {
    pub fn clamped(&self) -> Self {
        let def = Self::default();
        let threshold = if self.threshold.is_finite() {
            self.threshold.clamp(0.02, 0.80)
        } else {
            def.threshold
        };
        let ducked_volume = if self.ducked_volume.is_finite() {
            self.ducked_volume.clamp(0.0, 0.80)
        } else {
            def.ducked_volume
        };
        let restore_delay_ms = self.restore_delay_ms.clamp(400, 5000);
        Self {
            enabled: self.enabled,
            threshold,
            ducked_volume,
            restore_delay_ms,
        }
    }
}

pub struct AudioDuckingStore(pub Mutex<AudioDuckingConfig>);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioDuckPayload {
    pub ducked: bool,
    pub volume: f32,
    pub peak: f32,
}

#[derive(Debug, Clone)]
pub struct DuckingStateMachine {
    ducked: bool,
    last_emitted_volume: f32,
    quiet_since: Option<Instant>,
}

impl Default for DuckingStateMachine {
    fn default() -> Self {
        Self::new()
    }
}

impl DuckingStateMachine {
    pub fn new() -> Self {
        Self {
            ducked: false,
            last_emitted_volume: 1.0,
            quiet_since: None,
        }
    }

    pub fn update(
        &mut self,
        peak: f32,
        cfg: &AudioDuckingConfig,
        now: Instant,
    ) -> Option<AudioDuckPayload> {
        let cfg = cfg.clamped();
        let peak = if peak.is_finite() {
            peak.clamp(0.0, 1.0)
        } else {
            0.0
        };

        if !cfg.enabled {
            self.quiet_since = None;
            if self.ducked {
                self.ducked = false;
                self.last_emitted_volume = 1.0;
                return Some(AudioDuckPayload {
                    ducked: false,
                    volume: 1.0,
                    peak: 0.0,
                });
            }
            return None;
        }

        if peak >= cfg.threshold {
            self.quiet_since = None;
            if !self.ducked || (self.last_emitted_volume - cfg.ducked_volume).abs() > 1e-4 {
                self.ducked = true;
                self.last_emitted_volume = cfg.ducked_volume;
                return Some(AudioDuckPayload {
                    ducked: true,
                    volume: cfg.ducked_volume,
                    peak,
                });
            }
            return None;
        }

        if self.ducked {
            let quiet_since = *self.quiet_since.get_or_insert(now);
            if now.duration_since(quiet_since) >= Duration::from_millis(cfg.restore_delay_ms) {
                self.ducked = false;
                self.quiet_since = None;
                self.last_emitted_volume = 1.0;
                return Some(AudioDuckPayload {
                    ducked: false,
                    volume: 1.0,
                    peak,
                });
            }
            if (self.last_emitted_volume - cfg.ducked_volume).abs() > 1e-4 {
                self.last_emitted_volume = cfg.ducked_volume;
                return Some(AudioDuckPayload {
                    ducked: true,
                    volume: cfg.ducked_volume,
                    peak,
                });
            }
        }

        None
    }
}

pub fn load_persisted_config(conn: &rusqlite::Connection) -> AudioDuckingConfig {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM app_settings WHERE key = ?1",
            rusqlite::params![CONFIG_KEY],
            |row| row.get(0),
        )
        .ok();
    raw.and_then(|s| serde_json::from_str::<AudioDuckingConfig>(&s).ok())
        .map(|cfg| cfg.clamped())
        .unwrap_or_default()
}

fn persist_config(conn: &rusqlite::Connection, cfg: &AudioDuckingConfig) -> Result<(), String> {
    let json = serde_json::to_string(cfg).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?1, ?2)",
        rusqlite::params![CONFIG_KEY, json],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_audio_ducking_config(store: State<'_, AudioDuckingStore>) -> AudioDuckingConfig {
    store.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[tauri::command]
pub fn save_audio_ducking_config(
    db: State<'_, DbState>,
    store: State<'_, AudioDuckingStore>,
    config: AudioDuckingConfig,
) -> Result<AudioDuckingConfig, String> {
    let clamped = config.clamped();
    {
        let conn = db.0.lock().unwrap_or_else(|e| e.into_inner());
        persist_config(&conn, &clamped)?;
    }
    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
    *guard = clamped.clone();
    Ok(clamped)
}

/// Read-only WASAPI peak meter for the current foreground application (Windows only).
/// Never modifies or injects into any game audio session.
#[cfg(target_os = "windows")]
fn read_foreground_game_audio_peak() -> Option<f32> {
    use windows::core::Interface;
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
        MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut fg_pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut fg_pid));
        if fg_pid == 0 || fg_pid == std::process::id() {
            return None;
        }

        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .ok()?;
        let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None).ok()?;
        let session_enum = manager.GetSessionEnumerator().ok()?;
        let count = session_enum.GetCount().ok()?;

        let mut max_peak: Option<f32> = None;
        for i in 0..count {
            let Ok(session) = session_enum.GetSession(i) else {
                continue;
            };
            let Ok(session2) = session.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let Ok(pid) = session2.GetProcessId() else {
                continue;
            };
            if pid != fg_pid {
                continue;
            }
            let Ok(meter) = session.cast::<IAudioMeterInformation>() else {
                continue;
            };
            if let Ok(peak) = meter.GetPeakValue() {
                if peak.is_finite() {
                    let clamped = peak.clamp(0.0, 1.0);
                    max_peak = Some(max_peak.map_or(clamped, |prev| prev.max(clamped)));
                }
            }
        }
        max_peak
    }
}

#[cfg(not(target_os = "windows"))]
fn read_foreground_game_audio_peak() -> Option<f32> {
    None
}

pub fn spawn_audio_ducking_monitor(app: AppHandle) {
    std::thread::spawn(move || {
        let mut sm = DuckingStateMachine::new();
        #[cfg(target_os = "windows")]
        let mut com_initialized = false;

        loop {
            let cfg = {
                let store = app.state::<AudioDuckingStore>();
                let cfg = store.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
                cfg
            };

            if !cfg.enabled {
                if let Some(payload) = sm.update(0.0, &cfg, Instant::now()) {
                    let _ = app.emit(AUDIO_DUCK_EVENT, payload);
                }
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }

            #[cfg(target_os = "windows")]
            if !com_initialized {
                unsafe {
                    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                com_initialized = true;
            }

            let peak = read_foreground_game_audio_peak().unwrap_or(0.0);
            if let Some(payload) = sm.update(peak, &cfg, Instant::now()) {
                let _ = app.emit(AUDIO_DUCK_EVENT, payload);
            }

            std::thread::sleep(Duration::from_millis(120));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ducks_immediately_on_peak_at_or_above_threshold() {
        let mut sm = DuckingStateMachine::new();
        let cfg = AudioDuckingConfig {
            enabled: true,
            threshold: 0.15,
            ducked_volume: 0.20,
            restore_delay_ms: 1600,
        };
        let t0 = Instant::now();

        // Below threshold while not ducked -> no event
        assert_eq!(sm.update(0.10, &cfg, t0), None);

        // At threshold -> duck immediately
        let ev = sm.update(0.15, &cfg, t0 + Duration::from_millis(120));
        assert_eq!(
            ev,
            Some(AudioDuckPayload {
                ducked: true,
                volume: 0.20,
                peak: 0.15,
            })
        );

        // Sustained peak -> no duplicate event
        assert_eq!(sm.update(0.42, &cfg, t0 + Duration::from_millis(240)), None);
    }

    #[test]
    fn holds_duck_across_brief_dips_below_restore_delay() {
        let mut sm = DuckingStateMachine::new();
        let cfg = AudioDuckingConfig {
            enabled: true,
            threshold: 0.15,
            ducked_volume: 0.25,
            restore_delay_ms: 1600,
        };
        let t0 = Instant::now();

        assert!(sm.update(0.30, &cfg, t0).is_some());

        // Quiet for 1000ms (< 1600ms) -> stays ducked
        assert_eq!(sm.update(0.02, &cfg, t0 + Duration::from_millis(100)), None);
        assert_eq!(sm.update(0.01, &cfg, t0 + Duration::from_millis(1100)), None);

        // Another loud spike resets quiet timer
        assert_eq!(sm.update(0.25, &cfg, t0 + Duration::from_millis(1200)), None);

        // Quiet again for 1500ms after the spike -> still ducked
        assert_eq!(sm.update(0.01, &cfg, t0 + Duration::from_millis(1300)), None);
        assert_eq!(sm.update(0.01, &cfg, t0 + Duration::from_millis(2800)), None);
    }

    #[test]
    fn restores_after_restore_delay_elapses() {
        let mut sm = DuckingStateMachine::new();
        let cfg = AudioDuckingConfig {
            enabled: true,
            threshold: 0.15,
            ducked_volume: 0.20,
            restore_delay_ms: 1600,
        };
        let t0 = Instant::now();

        assert!(sm.update(0.40, &cfg, t0).is_some());

        // First quiet sample at t0 + 100ms starts the restore countdown
        assert_eq!(sm.update(0.05, &cfg, t0 + Duration::from_millis(100)), None);
        assert_eq!(sm.update(0.03, &cfg, t0 + Duration::from_millis(1699)), None);

        // At t0 + 1700ms (1600ms quiet) -> restores to 1.0
        let ev = sm.update(0.02, &cfg, t0 + Duration::from_millis(1700));
        assert_eq!(
            ev,
            Some(AudioDuckPayload {
                ducked: false,
                volume: 1.0,
                peak: 0.02,
            })
        );

        // Further quiet samples emit nothing
        assert_eq!(sm.update(0.01, &cfg, t0 + Duration::from_millis(2000)), None);
    }

    #[test]
    fn disabling_restores_volume_to_one_once() {
        let mut sm = DuckingStateMachine::new();
        let mut cfg = AudioDuckingConfig {
            enabled: true,
            threshold: 0.15,
            ducked_volume: 0.20,
            restore_delay_ms: 1600,
        };
        let t0 = Instant::now();

        assert!(sm.update(0.50, &cfg, t0).is_some());

        // Disable while ducked -> immediately restores to 1.0 once
        cfg.enabled = false;
        let ev = sm.update(0.50, &cfg, t0 + Duration::from_millis(100));
        assert_eq!(
            ev,
            Some(AudioDuckPayload {
                ducked: false,
                volume: 1.0,
                peak: 0.0,
            })
        );

        // Subsequent updates while disabled emit nothing
        assert_eq!(sm.update(0.50, &cfg, t0 + Duration::from_millis(600)), None);
    }

    #[test]
    fn config_clamping_bounds_and_defaults() {
        let def = AudioDuckingConfig::default();
        assert!(!def.enabled);
        assert!((def.threshold - 0.15).abs() < 1e-6);
        assert!((def.ducked_volume - 0.20).abs() < 1e-6);
        assert_eq!(def.restore_delay_ms, 1600);

        let too_low = AudioDuckingConfig {
            enabled: true,
            threshold: -1.0,
            ducked_volume: -0.5,
            restore_delay_ms: 50,
        }
        .clamped();
        assert!((too_low.threshold - 0.02).abs() < 1e-6);
        assert!((too_low.ducked_volume - 0.0).abs() < 1e-6);
        assert_eq!(too_low.restore_delay_ms, 400);

        let too_high = AudioDuckingConfig {
            enabled: true,
            threshold: 5.0,
            ducked_volume: 1.5,
            restore_delay_ms: 99_999,
        }
        .clamped();
        assert!((too_high.threshold - 0.80).abs() < 1e-6);
        assert!((too_high.ducked_volume - 0.80).abs() < 1e-6);
        assert_eq!(too_high.restore_delay_ms, 5000);

        let nan_cfg = AudioDuckingConfig {
            enabled: true,
            threshold: f32::NAN,
            ducked_volume: f32::INFINITY,
            restore_delay_ms: 1600,
        }
        .clamped();
        assert!((nan_cfg.threshold - 0.15).abs() < 1e-6);
        assert!((nan_cfg.ducked_volume - 0.20).abs() < 1e-6);
    }
}
