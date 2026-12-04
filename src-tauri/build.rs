use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    if let Ok(target) = env::var("TARGET") {
        let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
        let is_windows = target.contains("windows");
        let ext = if is_windows { ".exe" } else { "" };
        let sidecar_name = format!("playscholar-mcp-{target}{ext}");
        let binaries_dir = manifest_dir.join("binaries");
        let sidecar_path = binaries_dir.join(&sidecar_name);

        println!("cargo:rerun-if-changed=binaries/{sidecar_name}");

        if !sidecar_path.exists() {
            let _ = fs::create_dir_all(&binaries_dir);
            let profile = env::var("PROFILE").unwrap_or_else(|_| "debug".to_string());
            let built_bin = manifest_dir
                .join("target")
                .join(&profile)
                .join(format!("playscholar-mcp{ext}"));

            if built_bin.exists() {
                let _ = fs::copy(&built_bin, &sidecar_path);
            } else {
                // Allow initial `cargo check` or `cargo build --bin playscholar-mcp` to proceed
                // before the sidecar binary has been copied into `binaries/`.
                println!(
                    "cargo:warning=Sidecar {} not found yet; creating temporary placeholder for build",
                    sidecar_path.display()
                );
                let _ = fs::write(&sidecar_path, b"");
            }
        }
    }

    tauri_build::build()
}
