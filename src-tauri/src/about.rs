//! What the About dialog shows: the version, from the one place it is kept
//! (the workspace's `Cargo.toml`, which Tauri reads), and the third-party
//! notices, read from the program's resources.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// The notices' file name, in the resources and in the repository's `notices/`.
const NOTICES: &str = "THIRD-PARTY-NOTICES.txt";

/// Where the notices are: beside the program's other resources, or, in a
/// development build that has none there, in the repository.
pub fn notices_path(resource_dir: Option<&Path>) -> PathBuf {
    let bundled = resource_dir.map(|d| d.join(NOTICES));
    match bundled {
        Some(file) if file.is_file() => file,
        // Only a development build may look in the repository.
        #[cfg(debug_assertions)]
        _ => Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../notices")
            .join(NOTICES),
        #[cfg(not(debug_assertions))]
        Some(file) => file,
        #[cfg(not(debug_assertions))]
        None => PathBuf::from(NOTICES),
    }
}

/// Tidings' version, such as `0.1.0`.
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// The text of the third-party notices.
#[tauri::command]
pub async fn notices_text(app: AppHandle) -> Result<String, String> {
    let file = notices_path(app.path().resource_dir().ok().as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read_to_string(&file)
            .map_err(|e| format!("Tidings could not read its notices ({e})."))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_notices_are_found_in_the_resources_first() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(NOTICES), "bundled").unwrap();
        assert_eq!(notices_path(Some(dir.path())), dir.path().join(NOTICES));
    }

    #[test]
    fn a_development_build_without_them_reads_the_repository_copy() {
        let empty = tempfile::tempdir().unwrap();
        for dir in [None, Some(empty.path())] {
            let text = std::fs::read_to_string(notices_path(dir)).unwrap();
            assert!(text.starts_with("====="), "{text:.40}");
            assert!(text.contains("Owlbum"));
        }
    }
}
