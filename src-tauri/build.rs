//! Refuses a release build while the updater's public key is the
//! placeholder (src/release_check.rs, docs/releasing.md), then runs Tauri's
//! build steps. Tauri's command line hands its `--config` files to the
//! build as `TAURI_CONFIG`.

#[allow(dead_code)]
#[path = "src/release_check.rs"]
mod release_check;

fn main() {
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    println!("cargo:rerun-if-changed=src/release_check.rs");
    if let Err(e) = release_check::check_build(std::env::var("TAURI_CONFIG").ok().as_deref()) {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
    tauri_build::build();
}
