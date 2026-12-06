//! Tidings' data folder and the settings kept in it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the program remembers between runs.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct Settings {
    pub theme: String,
    pub recent_books: Vec<String>,
    pub last_folder: Option<String>,
}

/// How many recent books are kept.
const RECENT_KEPT: usize = 12;

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: "system".into(),
            recent_books: Vec::new(),
            last_folder: None,
        }
    }
}

/// The data folder: `%LOCALAPPDATA%\TidingsData` on Windows,
/// `~/.local/share/tidings` elsewhere. `TIDINGS_DATA_DIR` overrides it.
pub fn data_dir() -> PathBuf {
    data_dir_from(
        std::env::var_os("TIDINGS_DATA_DIR"),
        std::env::var_os("LOCALAPPDATA"),
        std::env::var_os("HOME"),
    )
}

fn data_dir_from(
    over: Option<std::ffi::OsString>,
    local_app_data: Option<std::ffi::OsString>,
    home: Option<std::ffi::OsString>,
) -> PathBuf {
    let set = |v: Option<std::ffi::OsString>| v.filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(p) = set(over) {
        return p;
    }
    if cfg!(windows)
        && let Some(p) = set(local_app_data)
    {
        return p.join("TidingsData");
    }
    match set(home) {
        Some(h) => h.join(".local").join("share").join("tidings"),
        None => PathBuf::from("TidingsData"),
    }
}

fn settings_file(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

fn load_settings_in(dir: &Path) -> Settings {
    std::fs::read_to_string(settings_file(dir))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_settings_in(dir: &Path, s: &Settings) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let part = dir.join("settings.json.part");
    let text = serde_json::to_string_pretty(s).map_err(std::io::Error::other)?;
    std::fs::write(&part, text)?;
    std::fs::rename(&part, settings_file(dir)).inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
}

fn note_recent_in(dir: &Path, path: &str) {
    let mut s = load_settings_in(dir);
    s.recent_books.retain(|p| p != path);
    s.recent_books.insert(0, path.to_string());
    s.recent_books.truncate(RECENT_KEPT);
    // A failed write only loses the recent list; the book is unaffected.
    let _ = save_settings_in(dir, &s);
}

/// The saved settings, or the defaults when missing or unreadable. A corrupt
/// file is left where it is.
pub fn load_settings() -> Settings {
    load_settings_in(&data_dir())
}

/// Writes `settings.json.part` then renames it over `settings.json`.
pub fn save_settings(s: &Settings) -> std::io::Result<()> {
    save_settings_in(&data_dir(), s)
}

/// Moves a book to the front of the recent list, keeping the newest 12.
pub fn note_recent(path: &str) {
    note_recent_in(&data_dir(), path);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn missing_settings_give_defaults() {
        let d = tempfile::tempdir().unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(s.theme, "system");
        assert!(s.recent_books.is_empty());
        assert_eq!(s.last_folder, None);
    }

    #[test]
    fn settings_round_trip_and_leave_no_part_file() {
        let d = tempfile::tempdir().unwrap();
        let sub = d.path().join("not-yet-made");
        let s = Settings {
            theme: "dark".into(),
            recent_books: vec!["a".into()],
            last_folder: Some("f".into()),
        };
        save_settings_in(&sub, &s).unwrap();
        assert_eq!(load_settings_in(&sub), s);
        assert!(!sub.join("settings.json.part").exists());
    }

    #[test]
    fn noting_the_same_path_twice_keeps_one_at_the_front() {
        let d = tempfile::tempdir().unwrap();
        note_recent_in(d.path(), "a");
        note_recent_in(d.path(), "b");
        note_recent_in(d.path(), "a");
        assert_eq!(load_settings_in(d.path()).recent_books, ["a", "b"]);
    }

    #[test]
    fn thirteen_recent_books_keep_twelve() {
        let d = tempfile::tempdir().unwrap();
        for i in 0..13 {
            note_recent_in(d.path(), &format!("book{i}"));
        }
        let r = load_settings_in(d.path()).recent_books;
        assert_eq!(r.len(), 12);
        assert_eq!(r[0], "book12");
        assert_eq!(r[11], "book1");
    }

    #[test]
    fn corrupt_settings_give_defaults_and_stay_on_disk() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("settings.json");
        fs::write(&f, "{ not json").unwrap();
        assert_eq!(load_settings_in(d.path()).theme, "system");
        assert_eq!(fs::read_to_string(&f).unwrap(), "{ not json");
    }

    #[test]
    fn the_data_dir_override_is_honoured() {
        assert_eq!(
            data_dir_from(Some("X:/override".into()), None, None),
            PathBuf::from("X:/override")
        );
    }
}
