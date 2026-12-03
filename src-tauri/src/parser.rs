use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const CONVERT_TIMEOUT: Duration = Duration::from_secs(45);

fn run_command_with_timeout(cmd: &mut Command, timeout: Duration) -> bool {
    cmd.stdout(Stdio::null()).stderr(Stdio::null());
    let Ok(mut child) = cmd.spawn() else {
        return false;
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    log::warn!("PPTX conversion subprocess timed out after {:?}", timeout);
                    return false;
                }
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

fn find_libreoffice_binary() -> Option<PathBuf> {
    let candidates = [
        "soffice",
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    ];
    for cand in candidates {
        let p = PathBuf::from(cand);
        if cand == "soffice" || p.exists() {
            let mut cmd = Command::new(&p);
            cmd.arg("--version");
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if run_command_with_timeout(&mut cmd, Duration::from_secs(6)) {
                return Some(p);
            }
        }
    }
    None
}

fn try_libreoffice_convert(pptx_path: &Path, out_dir: &Path) -> Option<PathBuf> {
    let soffice = find_libreoffice_binary()?;
    let mut cmd = Command::new(soffice);
    cmd.args([
        "--headless",
        "--norestore",
        "--convert-to",
        "pdf",
        "--outdir",
    ])
    .arg(out_dir)
    .arg(pptx_path);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let ok = run_command_with_timeout(&mut cmd, CONVERT_TIMEOUT);
    if !ok {
        return None;
    }
    let stem = pptx_path.file_stem()?.to_string_lossy();
    let pdf_path = out_dir.join(format!("{stem}.pdf"));
    if pdf_path.exists() {
        Some(pdf_path)
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn try_office_com_convert(pptx_path: &Path, pdf_path: &Path, prog_id: &str) -> Option<PathBuf> {
    let src = pptx_path.to_string_lossy().replace('\'', "''");
    let dst = pdf_path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "$ErrorActionPreference = 'Stop'; \
         $pp = New-Object -ComObject {prog_id}; \
         try {{ \
           $pres = $pp.Presentations.Open('{src}', $true, $false, $false); \
           $pres.SaveAs('{dst}', 32); \
           $pres.Close(); \
         }} finally {{ \
           $pp.Quit(); \
         }}"
    );

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    cmd.creation_flags(CREATE_NO_WINDOW);

    let ok = run_command_with_timeout(&mut cmd, CONVERT_TIMEOUT);
    if ok && pdf_path.exists() {
        Some(pdf_path.to_path_buf())
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn try_powerpoint_com_convert(pptx_path: &Path, pdf_path: &Path) -> Option<PathBuf> {
    try_office_com_convert(pptx_path, pdf_path, "PowerPoint.Application")
        .or_else(|| try_office_com_convert(pptx_path, pdf_path, "KWPP.Application"))
}

/// Attempts silent native PPTX -> PDF conversion using LibreOffice or Windows PowerPoint COM.
/// Returns `Ok(Some(pdf_base64))` if conversion succeeded, or `Ok(None)` so the frontend can
/// gracefully fall back to pure JSZip XML parsing.
#[tauri::command]
pub async fn convert_pptx_to_pdf_native(
    pptx_base64: String,
    filename: String,
) -> Result<Option<String>, String> {
    let clean = pptx_base64
        .split_once(',')
        .map(|(_, rest)| rest)
        .unwrap_or(pptx_base64.as_str())
        .to_string();
    let bytes = BASE64
        .decode(clean)
        .map_err(|e| format!("Invalid PPTX base64: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        let ts = Utc::now().timestamp_nanos_opt().unwrap_or_default();
        let temp_dir = std::env::temp_dir().join(format!("playscholar_pptx_{ts:x}"));
        fs::create_dir_all(&temp_dir).map_err(|e| format!("Temp dir error: {e}"))?;

        let safe_stem = Path::new(&filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("slides")
            .chars()
            .map(|c| if c.is_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
            .collect::<String>();
        let pptx_path = temp_dir.join(format!("{safe_stem}.pptx"));
        let pdf_target = temp_dir.join(format!("{safe_stem}.pdf"));

        fs::write(&pptx_path, &bytes).map_err(|e| format!("Write temp PPTX failed: {e}"))?;

        let converted = try_libreoffice_convert(&pptx_path, &temp_dir).or_else(|| {
            #[cfg(target_os = "windows")]
            {
                try_powerpoint_com_convert(&pptx_path, &pdf_target)
            }
            #[cfg(not(target_os = "windows"))]
            {
                None
            }
        });

        let result = if let Some(pdf_path) = converted {
            fs::read(&pdf_path).ok().map(|pdf_bytes| BASE64.encode(pdf_bytes))
        } else {
            None
        };

        let _ = fs::remove_dir_all(&temp_dir);
        Ok(result)
    })
    .await
    .map_err(|e| format!("PPTX conversion task failed: {e}"))?
}
