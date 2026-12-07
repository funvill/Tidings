//! What the About dialog shows: the version, from the one place it is kept
//! (the workspace's `Cargo.toml`, which Tauri reads), and the third-party
//! notices, read from the program's resources.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// The notices' file name, in the resources and in the repository's `notices/`.
const NOTICES: &str = "THIRD-PARTY-NOTICES.txt";

/// Where the notices are: beside the program's other resources, or, when
/// `repository` allows it (a development build), in the repository. An
/// installed copy without them says so plainly.
pub fn find_notices(resource_dir: Option<&Path>, repository: bool) -> Result<PathBuf, String> {
    if let Some(file) = resource_dir.map(|d| d.join(NOTICES))
        && file.is_file()
    {
        return Ok(file);
    }
    if repository {
        return Ok(Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../notices")
            .join(NOTICES));
    }
    Err(format!(
        "{NOTICES} is missing from Tidings' program folder. Installing Tidings again puts it back."
    ))
}

/// Tidings' version, such as `0.1.0`: the workspace's, which Tauri also
/// reads, as `tauri.conf.json` names none.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Tidings' version, for the About dialog.
#[tauri::command]
pub fn app_version() -> String {
    version().to_owned()
}

/// The text of the third-party notices.
#[tauri::command]
pub async fn notices_text(app: AppHandle) -> Result<String, String> {
    // Only a development build may look in the repository.
    let file = find_notices(
        app.path().resource_dir().ok().as_deref(),
        cfg!(debug_assertions),
    )?;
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
        assert_eq!(
            find_notices(Some(dir.path()), false),
            Ok(dir.path().join(NOTICES))
        );
    }

    #[test]
    fn the_version_is_the_workspace_version_tauri_also_reads() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let toml = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
        let workspace = toml.split("[workspace.package]").nth(1).unwrap();
        let line = workspace
            .lines()
            .find(|l| l.starts_with("version = "))
            .unwrap();
        assert_eq!(format!("version = \"{}\"", version()), line);
        // No version of its own in tauri.conf.json, so Tauri and the
        // installers' names take the same one.
        let conf = std::fs::read_to_string(root.join("src-tauri/tauri.conf.json")).unwrap();
        let conf: serde_json::Value = serde_json::from_str(&conf).unwrap();
        assert!(conf.get("version").is_none());
    }

    #[test]
    fn missing_notices_are_a_clear_error_in_an_installed_copy() {
        let empty = tempfile::tempdir().unwrap();
        for dir in [None, Some(empty.path())] {
            let error = find_notices(dir, false).unwrap_err();
            assert!(error.contains(NOTICES), "{error}");
        }
    }

    #[test]
    fn a_development_build_without_them_reads_the_repository_copy() {
        let empty = tempfile::tempdir().unwrap();
        for dir in [None, Some(empty.path())] {
            let text = std::fs::read_to_string(find_notices(dir, true).unwrap()).unwrap();
            assert!(text.starts_with("====="), "{text:.40}");
            assert!(text.contains("Owlbum"));
        }
    }
}
