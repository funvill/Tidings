//! Tidings' data folder and the settings kept in it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the program remembers between runs.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub theme: String,
    pub recent_books: Vec<String>,
    pub last_folder: Option<String>,
    /// The book window's library column, in CSS pixels; unset until moved.
    pub library_width: Option<u32>,
    /// The book window's side panel, in CSS pixels; unset until moved.
    pub side_width: Option<u32>,
    /// Blurb's colour profile, once chosen and found to be a CMYK profile.
    pub blurb_profile: Option<String>,
    /// The side panel's sections, per panel: their order and which are
    /// folded or hidden. JSON text the page reads, so a layout it cannot
    /// read loses only itself; empty until a section is moved.
    pub panels: String,
}

/// How many recent books are kept.
const RECENT_KEPT: usize = 12;

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: "system".into(),
            recent_books: Vec::new(),
            last_folder: None,
            library_width: None,
            side_width: None,
            blurb_profile: None,
            panels: String::new(),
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
        // Never a folder relative to wherever the program was started.
        None => std::env::temp_dir().join("TidingsData"),
    }
}

fn settings_file(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

/// `load_settings` for a given data folder.
pub fn load_settings_in(dir: &Path) -> Settings {
    std::fs::read(settings_file(dir))
        .ok()
        .and_then(|t| serde_json::from_slice(&t).ok())
        .unwrap_or_default()
}

/// `save_settings` for a given data folder.
pub fn save_settings_in(dir: &Path, s: &Settings) -> std::io::Result<()> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    let file = settings_file(dir);
    // A file that exists but cannot be read as settings is kept as
    // settings.json.bad before it is replaced.
    if let Ok(bytes) = std::fs::read(&file)
        && serde_json::from_slice::<Settings>(&bytes).is_err()
    {
        std::fs::write(dir.join("settings.json.bad"), bytes)?;
    }
    let part = dir.join("settings.json.part");
    let text = serde_json::to_string_pretty(s).map_err(std::io::Error::other)?;
    let written = (|| {
        let mut f = std::fs::File::create(&part)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        std::fs::rename(&part, &file)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    written
}

/// One read-modify-write of the settings at a time.
static SETTINGS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// `note_recent` for a given data folder.
pub fn note_recent_in(dir: &Path, path: &str) {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.recent_books.retain(|p| p != path);
    s.recent_books.insert(0, path.to_string());
    s.recent_books.truncate(RECENT_KEPT);
    // A failed write only loses the recent list; the book is unaffected.
    let _ = save_settings_in(dir, &s);
}

/// `set_theme` for a given data folder.
pub fn set_theme_in(dir: &Path, theme: &str) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.theme = theme.to_string();
    save_settings_in(dir, &s)
}

/// Changes only the theme, reading and writing under the settings lock so a
/// recent-books update at the same moment is not lost.
pub fn set_theme(theme: &str) -> std::io::Result<()> {
    set_theme_in(&data_dir(), theme)
}

/// `set_last_folder` for a given data folder.
pub fn set_last_folder_in(dir: &Path, folder: &str) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.last_folder = Some(folder.to_string());
    save_settings_in(dir, &s)
}

/// Remembers the folder the last pick was made in, changing only that
/// setting, under the settings lock.
pub fn set_last_folder(folder: &str) -> std::io::Result<()> {
    set_last_folder_in(&data_dir(), folder)
}

/// `set_columns` for a given data folder.
pub fn set_columns_in(dir: &Path, library: u32, side: u32) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.library_width = Some(library);
    s.side_width = Some(side);
    save_settings_in(dir, &s)
}

/// Remembers the book window's column widths, changing nothing else, under
/// the settings lock.
pub fn set_columns(library: u32, side: u32) -> std::io::Result<()> {
    set_columns_in(&data_dir(), library, side)
}

/// `set_blurb_profile` for a given data folder.
pub fn set_blurb_profile_in(dir: &Path, path: Option<&str>) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.blurb_profile = path.map(str::to_string);
    save_settings_in(dir, &s)
}

/// Remembers Blurb's colour profile (or forgets it), changing nothing else,
/// under the settings lock.
pub fn set_blurb_profile(path: Option<&str>) -> std::io::Result<()> {
    set_blurb_profile_in(&data_dir(), path)
}

/// The largest side panel layout kept, in bytes: far more than every
/// panel's sections need, and small enough to keep the settings file small.
pub const PANELS_MAX: usize = 64 * 1024;

/// `set_panels` for a given data folder.
pub fn set_panels_in(dir: &Path, json: &str) -> std::io::Result<()> {
    if json.len() > PANELS_MAX {
        return Err(std::io::Error::other(format!(
            "the side panel layout is {} bytes, more than the {PANELS_MAX} kept",
            json.len()
        )));
    }
    serde_json::from_str::<serde_json::Value>(json).map_err(std::io::Error::other)?;
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.panels = json.to_string();
    save_settings_in(dir, &s)
}

/// Remembers the side panel's layout (JSON text, refused unless it is
/// JSON), changing nothing else, under the settings lock.
pub fn set_panels(json: &str) -> std::io::Result<()> {
    set_panels_in(&data_dir(), json)
}

/// `forget_recent` for a given data folder.
pub fn forget_recent_in(dir: &Path, path: &str) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load_settings_in(dir);
    s.recent_books.retain(|p| p != path);
    save_settings_in(dir, &s)
}

/// Takes one book off the recent list, changing nothing else, under the
/// settings lock.
pub fn forget_recent(path: &str) -> std::io::Result<()> {
    forget_recent_in(&data_dir(), path)
}

/// The saved settings, or the defaults when missing or unreadable. A corrupt
/// file is left where it is.
pub fn load_settings() -> Settings {
    load_settings_in(&data_dir())
}

/// Writes `settings.json.part` then renames it over `settings.json`.
pub fn save_settings(s: &Settings) -> std::io::Result<()> {
    let _guard = SETTINGS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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
            library_width: Some(300),
            side_width: None,
            blurb_profile: Some("C:/p/Blurb_ICC_Profile.icc".into()),
            panels: r#"{"book":{"order":[],"folded":[],"hidden":[]}}"#.into(),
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

    #[test]
    fn a_corrupt_file_is_kept_as_bad_before_it_is_overwritten() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("settings.json"), "{ not json").unwrap();
        note_recent_in(d.path(), "a");
        assert_eq!(
            fs::read_to_string(d.path().join("settings.json.bad")).unwrap(),
            "{ not json"
        );
        assert_eq!(load_settings_in(d.path()).recent_books, ["a"]);
    }

    #[test]
    fn a_good_file_makes_no_bad_copy() {
        let d = tempfile::tempdir().unwrap();
        note_recent_in(d.path(), "a");
        note_recent_in(d.path(), "b");
        assert!(!d.path().join("settings.json.bad").exists());
    }

    #[test]
    fn a_file_missing_later_fields_still_loads() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("settings.json"), r#"{"theme":"dark"}"#).unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(s.theme, "dark");
        assert!(s.recent_books.is_empty());
    }

    #[test]
    fn with_no_known_folder_the_temp_dir_is_used_not_a_relative_one() {
        let p = data_dir_from(None, None, None);
        assert!(p.is_absolute(), "{p:?}");
    }

    #[test]
    fn a_settings_file_that_is_not_utf8_is_backed_up_too() {
        let d = tempfile::tempdir().unwrap();
        let bytes = [0xff, 0xfe, 0x00, 0x7b, 0x80];
        fs::write(d.path().join("settings.json"), bytes).unwrap();
        note_recent_in(d.path(), "a");
        assert_eq!(fs::read(d.path().join("settings.json.bad")).unwrap(), bytes);
        assert_eq!(load_settings_in(d.path()).recent_books, ["a"]);
    }

    #[test]
    fn set_last_folder_changes_only_the_folder() {
        let d = tempfile::tempdir().unwrap();
        set_theme_in(d.path(), "dark").unwrap();
        note_recent_in(d.path(), "a.tidings");
        set_last_folder_in(d.path(), "C:/pics").unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(s.last_folder.as_deref(), Some("C:/pics"));
        assert_eq!((s.theme.as_str(), s.recent_books.len()), ("dark", 1));
    }

    #[test]
    fn set_theme_changes_only_the_theme() {
        let d = tempfile::tempdir().unwrap();
        note_recent_in(d.path(), "a.tidings");
        set_theme_in(d.path(), "light").unwrap();
        note_recent_in(d.path(), "b.tidings");
        let s = load_settings_in(d.path());
        assert_eq!(s.theme, "light");
        assert_eq!(s.recent_books, vec!["b.tidings", "a.tidings"]);
    }

    #[test]
    fn column_widths_start_unset_and_set_columns_changes_only_them() {
        let d = tempfile::tempdir().unwrap();
        let s = load_settings_in(d.path());
        assert_eq!((s.library_width, s.side_width), (None, None));
        set_theme_in(d.path(), "dark").unwrap();
        note_recent_in(d.path(), "a.tidings");
        set_columns_in(d.path(), 320, 280).unwrap();
        let s = load_settings_in(d.path());
        assert_eq!((s.library_width, s.side_width), (Some(320), Some(280)));
        assert_eq!((s.theme.as_str(), s.recent_books.len()), ("dark", 1));
    }

    #[test]
    fn forget_recent_removes_only_that_book() {
        let d = tempfile::tempdir().unwrap();
        set_theme_in(d.path(), "light").unwrap();
        note_recent_in(d.path(), "a.tidings");
        note_recent_in(d.path(), "b.tidings");
        forget_recent_in(d.path(), "a.tidings").unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(s.recent_books, vec!["b.tidings"]);
        assert_eq!(s.theme, "light");
    }

    #[test]
    fn the_blurb_profile_starts_unset_and_set_blurb_profile_changes_only_it() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(load_settings_in(d.path()).blurb_profile, None);
        set_theme_in(d.path(), "dark").unwrap();
        note_recent_in(d.path(), "a.tidings");
        set_blurb_profile_in(d.path(), Some("C:/p/Blurb_ICC_Profile.icc")).unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(
            s.blurb_profile.as_deref(),
            Some("C:/p/Blurb_ICC_Profile.icc")
        );
        assert_eq!((s.theme.as_str(), s.recent_books.len()), ("dark", 1));
        set_blurb_profile_in(d.path(), None).unwrap();
        assert_eq!(load_settings_in(d.path()).blurb_profile, None);
    }

    #[test]
    fn the_panel_layout_starts_empty_and_set_panels_changes_only_it() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(load_settings_in(d.path()).panels, "");
        set_theme_in(d.path(), "dark").unwrap();
        note_recent_in(d.path(), "a.tidings");
        let json = r#"{"photo":{"order":["place","photo"],"folded":[],"hidden":["place"]}}"#;
        set_panels_in(d.path(), json).unwrap();
        let s = load_settings_in(d.path());
        assert_eq!(s.panels, json);
        assert_eq!((s.theme.as_str(), s.recent_books.len()), ("dark", 1));
    }

    #[test]
    fn set_panels_refuses_text_that_is_not_json_and_keeps_what_was_there() {
        let d = tempfile::tempdir().unwrap();
        set_panels_in(d.path(), r#"{"book":{}}"#).unwrap();
        assert!(set_panels_in(d.path(), "{ not json").is_err());
        assert_eq!(load_settings_in(d.path()).panels, r#"{"book":{}}"#);
    }

    #[test]
    fn set_panels_refuses_a_layout_over_64_kb() {
        let d = tempfile::tempdir().unwrap();
        let big = format!(r#"{{"x":"{}"}}"#, "a".repeat(64 * 1024));
        assert!(set_panels_in(d.path(), &big).is_err());
        assert_eq!(load_settings_in(d.path()).panels, "");
        let fits = format!(r#"{{"x":"{}"}}"#, "a".repeat(60 * 1024));
        set_panels_in(d.path(), &fits).unwrap();
    }
}
