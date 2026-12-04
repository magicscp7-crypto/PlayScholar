use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use zip::ZipArchive;

pub const MAX_DOWNLOAD_BYTES: usize = 60 * 1024 * 1024;
pub const MAX_CUSTOM_FONT_BYTES: usize = 40 * 1024 * 1024;
pub const MAX_ZIP_FILE_BYTES: u64 = 40 * 1024 * 1024;
pub const MAX_ZIP_EXTRACTED_BYTES: u64 = 120 * 1024 * 1024;
pub const MAX_ZIP_FONT_FILES: usize = 64;

const ALLOWED_DOWNLOAD_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

static TEMP_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy)]
pub struct PinnedFontPack {
    pub id: &'static str,
    pub name: &'static str,
    pub role: &'static str,
    pub family: &'static str,
    pub license: &'static str,
    pub size_bytes: u64,
    pub url: &'static str,
}

pub const PACK_CATALOG: &[PinnedFontPack] = &[
    PinnedFontPack {
        id: "ibm-plex-sans",
        name: "IBM Plex Sans",
        role: "sans",
        family: "PS IBM Plex Sans",
        license: "OFL-1.1",
        size_bytes: 10_159_915,
        url: "https://github.com/IBM/plex/releases/download/%40ibm/plex-sans%401.3.6/ibm-plex-sans.zip",
    },
    PinnedFontPack {
        id: "jetbrains-mono",
        name: "JetBrains Mono",
        role: "mono",
        family: "PS JetBrains Mono",
        license: "OFL-1.1",
        size_bytes: 5_622_857,
        url: "https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip",
    },
    PinnedFontPack {
        id: "inter",
        name: "Inter",
        role: "sans",
        family: "PS Inter",
        license: "OFL-1.1",
        size_bytes: 33_707_794,
        url: "https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip",
    },
    PinnedFontPack {
        id: "lxgw-wenkai",
        name: "LXGW WenKai (霞鹜文楷)",
        role: "cjk",
        family: "PS LXGW WenKai",
        license: "OFL-1.1",
        size_bytes: 25_928_940,
        url: "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Regular.ttf",
    },
    PinnedFontPack {
        id: "source-han-sans-cn",
        name: "Source Han Sans CN (思源黑体)",
        role: "cjk",
        family: "PS Source Han Sans CN",
        license: "OFL-1.1",
        size_bytes: 50_700_226,
        url: "https://github.com/adobe-fonts/source-han-sans/releases/download/2.005R/19_SourceHanSansCN.zip",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontPackInfo {
    pub id: String,
    pub name: String,
    pub role: String,
    pub family: String,
    pub license: String,
    pub size_bytes: u64,
    pub url: String,
    pub installed: bool,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomFontFile {
    pub file: String,
    pub family: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontPackCatalog {
    pub packs: Vec<FontPackInfo>,
    pub custom_files: Vec<CustomFontFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFontResult {
    pub file: String,
    pub family: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FontDownloadProgress {
    id: String,
    received: u64,
    total: u64,
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if self.0.exists() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

fn find_catalog_pack(id: &str) -> Option<&'static PinnedFontPack> {
    PACK_CATALOG.iter().find(|p| p.id == id)
}

pub(crate) fn is_allowed_download_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if let Some(port) = url.port() {
        if port != 443 {
            return false;
        }
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let lower = host.trim().to_ascii_lowercase();
    ALLOWED_DOWNLOAD_HOSTS.contains(&lower.as_str())
}

fn has_allowed_font_ext(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".woff2") || lower.ends_with(".ttf") || lower.ends_with(".otf")
}

fn ext_priority(name: &str) -> u8 {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".woff2") {
        3
    } else if lower.ends_with(".ttf") {
        2
    } else if lower.ends_with(".otf") {
        1
    } else {
        0
    }
}

pub(crate) fn is_safe_single_segment(segment: &str) -> bool {
    if segment.is_empty() || segment.len() > 180 {
        return false;
    }
    if segment == "." || segment == ".." {
        return false;
    }
    !segment.contains('/')
        && !segment.contains('\\')
        && !segment.contains("..")
        && !segment.contains('\0')
        && !segment.contains(':')
}

pub(crate) fn sanitize_font_basename(raw: &str) -> Result<String, String> {
    if !is_safe_single_segment(raw) {
        return Err("Invalid font filename".to_string());
    }
    if !has_allowed_font_ext(raw) {
        return Err("Only .ttf, .otf, and .woff2 font files are supported".to_string());
    }
    let Some((stem_raw, ext_raw)) = raw.rsplit_once('.') else {
        return Err("Font filename is missing an extension".to_string());
    };
    let mut clean_stem = String::with_capacity(stem_raw.len());
    for ch in stem_raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
            clean_stem.push(ch);
        } else if ch.is_whitespace() {
            clean_stem.push('_');
        }
    }
    let clean_stem = clean_stem.trim_matches('.').trim_matches('_').to_string();
    let final_stem = if clean_stem.is_empty() || clean_stem == ".." {
        format!(
            "custom_font_{}",
            TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
        )
    } else {
        clean_stem
    };
    let clean_ext = ext_raw.to_ascii_lowercase();
    let sanitized = format!("{final_stem}.{clean_ext}");
    if !is_safe_single_segment(&sanitized) {
        return Err("Sanitized font filename is invalid".to_string());
    }
    Ok(sanitized)
}

pub(crate) fn custom_family_name(file: &str) -> String {
    let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file);
    let readable = stem.replace(['_', '-'], " ").trim().to_string();
    if readable.is_empty() {
        "PS Custom Font".to_string()
    } else {
        format!("PS Custom {readable}")
    }
}

pub(crate) fn is_path_strictly_inside(base_dir: &Path, target: &Path) -> bool {
    let Ok(canon_base) = fs::canonicalize(base_dir) else {
        return false;
    };
    let Ok(canon_target) = fs::canonicalize(target) else {
        return false;
    };
    canon_target.starts_with(&canon_base) && canon_target != canon_base
}

fn fonts_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to locate app data dir: {e}"))?;
    dir.push("fonts");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create fonts directory: {e}"))?;
    Ok(dir)
}

fn list_installed_font_files(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if is_safe_single_segment(&name) && has_allowed_font_ext(&name) {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    files.sort();
    files
}

fn validate_font_bucket_id(id: &str) -> Result<(), String> {
    if !is_safe_single_segment(id) {
        return Err("Invalid font pack id".to_string());
    }
    if id != "custom" && find_catalog_pack(id).is_none() {
        return Err(format!("Unknown font pack id: {id}"));
    }
    Ok(())
}

/// Validates `id` and `file` and resolves the existing font file path inside `fonts_root/<id>/`.
pub(crate) fn resolve_font_file_path(
    fonts_root: &Path,
    id: &str,
    file: &str,
) -> Result<PathBuf, String> {
    validate_font_bucket_id(id)?;
    if !is_safe_single_segment(file) || !has_allowed_font_ext(file) {
        return Err("Invalid font file name".to_string());
    }
    let bucket_dir = fonts_root.join(id);
    let target = bucket_dir.join(file);
    if !is_path_strictly_inside(&bucket_dir, &target) {
        return Err("Blocked font file access outside fonts directory".to_string());
    }
    if !target.is_file() {
        return Err(format!("Font file not found: {id}/{file}"));
    }
    Ok(target)
}

#[derive(Debug, Clone)]
struct ZipCandidate {
    archive_index: usize,
    clean_name: String,
    ext_rank: u8,
    prefer_score: u8,
}

pub(crate) fn extract_font_zip_to_dir(
    zip_bytes: &[u8],
    dest_dir: &Path,
) -> Result<Vec<String>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(zip_bytes)).map_err(|e| format!("Invalid font zip: {e}"))?;

    let mut chosen_by_stem: HashMap<String, ZipCandidate> = HashMap::new();

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed reading zip entry {i}: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let normalized_path = entry.name().replace('\\', "/");
        let lower_path = normalized_path.to_ascii_lowercase();
        if lower_path.starts_with("__macosx/") || lower_path.contains("/__macosx/") {
            continue;
        }
        // Skip per-unicode-range split subsets (e.g. IBM Plex `split/` directory)
        if lower_path.contains("/split/") {
            continue;
        }
        let raw_base = normalized_path.rsplit('/').next().unwrap_or("");
        if raw_base.is_empty() || raw_base.starts_with("._") || raw_base.starts_with('.') {
            continue;
        }
        if !has_allowed_font_ext(raw_base) {
            continue;
        }
        let Ok(clean_name) = sanitize_font_basename(raw_base) else {
            continue;
        };
        let rank = ext_priority(&clean_name);
        let stem_lower = clean_name
            .rsplit_once('.')
            .map(|(s, _)| s.to_ascii_lowercase())
            .unwrap_or_else(|| clean_name.to_ascii_lowercase());

        // Prefer unhinted/web/complete over hinted/extras when extension rank ties
        let mut prefer_score: u8 = 0;
        if !lower_path.contains("/hinted/") {
            prefer_score += 2;
        }
        if lower_path.contains("/web") || lower_path.contains("/complete/") {
            prefer_score += 1;
        }

        let candidate = ZipCandidate {
            archive_index: i,
            clean_name,
            ext_rank: rank,
            prefer_score,
        };

        match chosen_by_stem.get(&stem_lower) {
            Some(existing)
                if (existing.ext_rank, existing.prefer_score)
                    >= (candidate.ext_rank, candidate.prefer_score) => {}
            _ => {
                chosen_by_stem.insert(stem_lower, candidate);
            }
        }
    }

    let mut selected: Vec<ZipCandidate> = chosen_by_stem.into_values().collect();
    selected.sort_by(|a, b| a.clean_name.cmp(&b.clean_name));
    if selected.is_empty() {
        return Err("Font archive contained no usable .woff2, .ttf, or .otf files".to_string());
    }
    if selected.len() > MAX_ZIP_FONT_FILES {
        selected.truncate(MAX_ZIP_FONT_FILES);
    }

    let mut total_extracted: u64 = 0;
    let mut written_files: Vec<String> = Vec::with_capacity(selected.len());

    for cand in selected {
        let mut entry = archive
            .by_index(cand.archive_index)
            .map_err(|e| format!("Failed reopening zip entry: {e}"))?;
        if entry.size() > MAX_ZIP_FILE_BYTES {
            return Err(format!(
                "Font entry '{}' exceeds 40 MB limit",
                cand.clean_name
            ));
        }

        let mut buf = Vec::new();
        let mut limited = (&mut entry).take(MAX_ZIP_FILE_BYTES + 1);
        limited
            .read_to_end(&mut buf)
            .map_err(|e| format!("Failed extracting '{}': {e}", cand.clean_name))?;
        if buf.len() as u64 > MAX_ZIP_FILE_BYTES {
            return Err(format!(
                "Font entry '{}' exceeds 40 MB extracted limit",
                cand.clean_name
            ));
        }
        total_extracted = total_extracted.saturating_add(buf.len() as u64);
        if total_extracted > MAX_ZIP_EXTRACTED_BYTES {
            return Err("Extracted font pack exceeds 120 MB safety limit".to_string());
        }

        let out_path = dest_dir.join(&cand.clean_name);
        fs::write(&out_path, &buf)
            .map_err(|e| format!("Failed writing extracted font '{}': {e}", cand.clean_name))?;
        written_files.push(cand.clean_name);
    }

    written_files.sort();
    Ok(written_files)
}

fn atomic_install_dir(fonts_root: &Path, pack_id: &str, temp_dir: &Path) -> Result<(), String> {
    let target_dir = fonts_root.join(pack_id);
    let backup_dir = fonts_root.join(format!(
        ".old_{pack_id}_{}",
        TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));

    if target_dir.exists() {
        fs::rename(&target_dir, &backup_dir)
            .map_err(|e| format!("Failed preparing font directory swap: {e}"))?;
    }

    if let Err(e) = fs::rename(temp_dir, &target_dir) {
        if backup_dir.exists() {
            let _ = fs::rename(&backup_dir, &target_dir);
        }
        return Err(format!("Failed installing font directory: {e}"));
    }

    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    Ok(())
}

#[tauri::command]
pub fn list_font_packs(app: AppHandle) -> Result<FontPackCatalog, String> {
    let fonts_root = fonts_root_dir(&app)?;

    let packs = PACK_CATALOG
        .iter()
        .map(|pack| {
            let pack_dir = fonts_root.join(pack.id);
            let files = if pack_dir.is_dir() {
                list_installed_font_files(&pack_dir)
            } else {
                Vec::new()
            };
            FontPackInfo {
                id: pack.id.to_string(),
                name: pack.name.to_string(),
                role: pack.role.to_string(),
                family: pack.family.to_string(),
                license: pack.license.to_string(),
                size_bytes: pack.size_bytes,
                url: pack.url.to_string(),
                installed: !files.is_empty(),
                files,
            }
        })
        .collect();

    let custom_dir = fonts_root.join("custom");
    let mut custom_files = Vec::new();
    if custom_dir.is_dir() {
        for file in list_installed_font_files(&custom_dir) {
            let path = custom_dir.join(&file);
            let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            custom_files.push(CustomFontFile {
                family: custom_family_name(&file),
                file,
                size_bytes,
            });
        }
    }

    Ok(FontPackCatalog {
        packs,
        custom_files,
    })
}

#[tauri::command]
pub async fn download_font_pack(app: AppHandle, id: String) -> Result<FontPackInfo, String> {
    let pack = find_catalog_pack(id.trim())
        .ok_or_else(|| format!("Font pack '{id}' is not in the pinned catalog"))?;

    let parsed_url =
        reqwest::Url::parse(pack.url).map_err(|e| format!("Invalid pinned font URL: {e}"))?;
    if !is_allowed_download_url(&parsed_url) {
        return Err("Pinned font URL failed host allowlist validation".to_string());
    }

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("Too many redirects while downloading font pack");
            }
            if !is_allowed_download_url(attempt.url()) {
                let msg = format!("Blocked redirect to disallowed host: {}", attempt.url());
                return attempt.error(msg);
            }
            attempt.follow()
        }))
        .timeout(Duration::from_secs(180))
        .user_agent("PlayScholar-FontDownloader/1.0")
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

    let mut resp = client
        .get(parsed_url)
        .send()
        .await
        .map_err(|e| format!("Font pack download failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Font pack download returned HTTP {}",
            resp.status()
        ));
    }

    if let Some(cl) = resp.content_length() {
        if cl > MAX_DOWNLOAD_BYTES as u64 {
            return Err(format!(
                "Font pack exceeds maximum download size ({} MB)",
                MAX_DOWNLOAD_BYTES / (1024 * 1024)
            ));
        }
    }

    let total = resp.content_length().unwrap_or(pack.size_bytes);
    let mut bytes = Vec::with_capacity((total as usize).min(MAX_DOWNLOAD_BYTES));
    let mut last_emitted: u64 = 0;

    let _ = app.emit(
        "font-download-progress",
        FontDownloadProgress {
            id: pack.id.to_string(),
            received: 0,
            total,
        },
    );

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed reading font download stream: {e}"))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_DOWNLOAD_BYTES {
            return Err("Font pack download exceeded 60 MB safety limit".to_string());
        }
        bytes.extend_from_slice(&chunk);
        let received = bytes.len() as u64;
        if received.saturating_sub(last_emitted) >= 128 * 1024 {
            last_emitted = received;
            let _ = app.emit(
                "font-download-progress",
                FontDownloadProgress {
                    id: pack.id.to_string(),
                    received,
                    total: total.max(received),
                },
            );
        }
    }

    let final_received = bytes.len() as u64;
    let _ = app.emit(
        "font-download-progress",
        FontDownloadProgress {
            id: pack.id.to_string(),
            received: final_received,
            total: total.max(final_received),
        },
    );

    let fonts_root = fonts_root_dir(&app)?;
    let pack_id = pack.id.to_string();
    let pack_url = pack.url.to_string();

    let installed_files =
        tauri::async_runtime::spawn_blocking(move || -> Result<Vec<String>, String> {
            let temp_dir = fonts_root.join(format!(
                ".tmp_{pack_id}_{}",
                TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&temp_dir)
                .map_err(|e| format!("Failed creating temporary font dir: {e}"))?;
            let _guard = TempDirGuard(temp_dir.clone());

            let files = if pack_url.to_ascii_lowercase().ends_with(".zip") {
                extract_font_zip_to_dir(&bytes, &temp_dir)?
            } else {
                let raw_name = pack_url.rsplit('/').next().unwrap_or("font.ttf");
                let clean_name = sanitize_font_basename(raw_name)?;
                if bytes.len() as u64 > MAX_ZIP_FILE_BYTES {
                    return Err("Font file exceeds 40 MB limit".to_string());
                }
                fs::write(temp_dir.join(&clean_name), &bytes)
                    .map_err(|e| format!("Failed writing font file: {e}"))?;
                vec![clean_name]
            };

            atomic_install_dir(&fonts_root, &pack_id, &temp_dir)?;
            Ok(files)
        })
        .await
        .map_err(|e| format!("Font extraction task failed: {e}"))??;

    Ok(FontPackInfo {
        id: pack.id.to_string(),
        name: pack.name.to_string(),
        role: pack.role.to_string(),
        family: pack.family.to_string(),
        license: pack.license.to_string(),
        size_bytes: pack.size_bytes,
        url: pack.url.to_string(),
        installed: !installed_files.is_empty(),
        files: installed_files,
    })
}

#[tauri::command]
pub fn import_font_bytes(
    app: AppHandle,
    name: String,
    b64: String,
) -> Result<ImportFontResult, String> {
    let clean_name = sanitize_font_basename(name.trim())?;
    let trimmed_b64 = b64.trim();
    let raw_b64 = trimmed_b64
        .split_once(";base64,")
        .map(|(_, payload)| payload)
        .unwrap_or(trimmed_b64);

    let bytes = BASE64
        .decode(raw_b64.trim())
        .map_err(|e| format!("Invalid base64 font payload: {e}"))?;
    if bytes.is_empty() {
        return Err("Font file is empty".to_string());
    }
    if bytes.len() > MAX_CUSTOM_FONT_BYTES {
        return Err(format!(
            "Custom font file exceeds {} MB limit",
            MAX_CUSTOM_FONT_BYTES / (1024 * 1024)
        ));
    }

    let fonts_root = fonts_root_dir(&app)?;
    let custom_dir = fonts_root.join("custom");
    fs::create_dir_all(&custom_dir).map_err(|e| format!("Failed creating custom font dir: {e}"))?;

    let target = custom_dir.join(&clean_name);
    fs::write(&target, &bytes).map_err(|e| format!("Failed writing custom font file: {e}"))?;

    if !is_path_strictly_inside(&custom_dir, &target) {
        let _ = fs::remove_file(&target);
        return Err("Blocked invalid custom font destination".to_string());
    }

    Ok(ImportFontResult {
        family: custom_family_name(&clean_name),
        file: clean_name,
    })
}

#[tauri::command]
pub fn read_font_file(app: AppHandle, id: String, file: String) -> Result<String, String> {
    let fonts_root = fonts_root_dir(&app)?;
    let target = resolve_font_file_path(&fonts_root, id.trim(), file.trim())?;
    let bytes = fs::read(&target).map_err(|e| format!("Failed reading font file: {e}"))?;
    Ok(BASE64.encode(&bytes))
}

#[tauri::command]
pub fn delete_font_pack(app: AppHandle, id: String) -> Result<(), String> {
    let pack = find_catalog_pack(id.trim())
        .ok_or_else(|| format!("Font pack '{id}' is not in the pinned catalog"))?;
    let fonts_root = fonts_root_dir(&app)?;
    let pack_dir = fonts_root.join(pack.id);
    if pack_dir.exists() && is_path_strictly_inside(&fonts_root, &pack_dir) {
        fs::remove_dir_all(&pack_dir)
            .map_err(|e| format!("Failed deleting font pack '{}': {e}", pack.id))?;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_custom_font(app: AppHandle, file: String) -> Result<(), String> {
    let fonts_root = fonts_root_dir(&app)?;
    let custom_dir = fonts_root.join("custom");
    if !custom_dir.exists() {
        return Ok(());
    }
    let trimmed = file.trim();
    if !is_safe_single_segment(trimmed) || !has_allowed_font_ext(trimmed) {
        return Err("Invalid custom font filename".to_string());
    }
    let target = custom_dir.join(trimmed);
    if target.exists() && is_path_strictly_inside(&custom_dir, &target) {
        fs::remove_file(&target).map_err(|e| format!("Failed deleting custom font: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    #[test]
    fn allows_only_pinned_https_github_hosts() {
        let valid = [
            "https://github.com/IBM/plex/releases/download/%40ibm/plex-sans%401.3.6/ibm-plex-sans.zip",
            "https://objects.githubusercontent.com/github-production-release-asset/12345",
            "https://release-assets.githubusercontent.com/github-production-release-asset/67890",
        ];
        for raw in valid {
            let url = reqwest::Url::parse(raw).unwrap();
            assert!(is_allowed_download_url(&url), "expected allowed: {raw}");
        }

        let blocked = [
            "http://github.com/IBM/plex/ibm-plex-sans.zip",
            "https://evil.com/font.zip",
            "https://github.com.evil.com/font.zip",
            "https://raw.githubusercontent.com/user/repo/font.ttf",
            "https://127.0.0.1/font.zip",
            "https://github.com@evil.com/font.zip",
            "https://github.com:8443/font.zip",
            "file:///C:/Windows/Fonts/arial.ttf",
        ];
        for raw in blocked {
            let url = reqwest::Url::parse(raw).unwrap();
            assert!(!is_allowed_download_url(&url), "expected blocked: {raw}");
        }
    }

    #[test]
    fn all_pinned_catalog_urls_pass_allowlist() {
        for pack in PACK_CATALOG {
            let url = reqwest::Url::parse(pack.url).expect("valid catalog url");
            assert!(
                is_allowed_download_url(&url),
                "catalog pack {} URL should be allowlisted",
                pack.id
            );
        }
    }

    #[test]
    fn blocks_path_traversal_on_font_file_resolution() {
        let base = std::env::temp_dir().join(format!(
            "playscholar_font_sec_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        let custom_dir = base.join("custom");
        let pack_dir = base.join("inter");
        fs::create_dir_all(&custom_dir).unwrap();
        fs::create_dir_all(&pack_dir).unwrap();

        let valid_file = custom_dir.join("MyFont.ttf");
        let outside_secret = base.join("secret.ttf");
        fs::write(&valid_file, b"ttf-bytes").unwrap();
        fs::write(&outside_secret, b"secret-bytes").unwrap();

        assert!(resolve_font_file_path(&base, "custom", "MyFont.ttf").is_ok());

        // Reject traversal segments, subdirectories, unknown pack IDs, and bad extensions
        assert!(resolve_font_file_path(&base, "custom", "../secret.ttf").is_err());
        assert!(resolve_font_file_path(&base, "custom", "..\\secret.ttf").is_err());
        assert!(resolve_font_file_path(&base, "custom", "sub/MyFont.ttf").is_err());
        assert!(resolve_font_file_path(&base, "..", "secret.ttf").is_err());
        assert!(resolve_font_file_path(&base, "unknown-pack", "MyFont.ttf").is_err());
        assert!(resolve_font_file_path(&base, "custom", "evil.exe").is_err());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn zip_extraction_skips_macosx_and_prefers_woff2() {
        let base = std::env::temp_dir().join(format!(
            "playscholar_font_zip_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();

        let mut buf = Vec::new();
        {
            let mut writer = ZipWriter::new(Cursor::new(&mut buf));
            let opts = SimpleFileOptions::default();

            writer.start_file("__MACOSX/._Foo-Regular.ttf", opts).unwrap();
            std::io::Write::write_all(&mut writer, b"appledouble").unwrap();

            writer
                .start_file("pkg/split/Foo-Regular-Latin1.woff2", opts)
                .unwrap();
            std::io::Write::write_all(&mut writer, b"split-subset").unwrap();

            writer.start_file("pkg/ttf/Foo-Regular.ttf", opts).unwrap();
            std::io::Write::write_all(&mut writer, b"ttf-data").unwrap();

            writer
                .start_file("pkg/woff2/Foo-Regular.woff2", opts)
                .unwrap();
            std::io::Write::write_all(&mut writer, b"woff2-data").unwrap();

            writer.start_file("pkg/otf/Bar-Bold.otf", opts).unwrap();
            std::io::Write::write_all(&mut writer, b"otf-data").unwrap();

            writer.start_file("pkg/README.txt", opts).unwrap();
            std::io::Write::write_all(&mut writer, b"readme").unwrap();

            writer.finish().unwrap();
        }

        let files = extract_font_zip_to_dir(&buf, &base).unwrap();
        assert_eq!(files, vec!["Bar-Bold.otf", "Foo-Regular.woff2"]);
        assert_eq!(fs::read(base.join("Foo-Regular.woff2")).unwrap(), b"woff2-data");
        assert!(!base.join("Foo-Regular.ttf").exists());
        assert!(!base.join("._Foo-Regular.ttf").exists());

        let _ = fs::remove_dir_all(&base);
    }
}
