//! The owner's saved page layouts: one JSON file per layout in the data
//! folder's `layouts` folder. The page owns the layout's shape; this only
//! keeps the text safe on disk.

use std::path::{Path, PathBuf};

use crate::api::Problem;

fn layouts_dir(dir: &Path) -> PathBuf {
    dir.join("layouts")
}

/// An id is a file name, so it is letters, digits, dash and underscore only.
fn check_id(id: &str) -> Result<(), Problem> {
    let safe = !id.is_empty()
        && id.len() <= 100
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if safe {
        Ok(())
    } else {
        Err(Problem::other(format!(
            "A layout name may hold only letters, digits, dashes and underscores ({id:?})."
        )))
    }
}

fn io(what: &str, e: std::io::Error) -> Problem {
    Problem::other(format!("{what} ({e})."))
}

/// Every saved layout's JSON, in file-name order. A file that is not a
/// `.json` file, or whose text is not JSON, is left alone and not listed.
pub fn list_in(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(layouts_dir(dir)) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    files
        .iter()
        .filter_map(|p| std::fs::read_to_string(p).ok())
        .filter(|text| serde_json::from_str::<serde_json::Value>(text).is_ok())
        .collect()
}

/// Saves a layout as `<id>.json`: written under a temporary name, then
/// renamed over any earlier one.
pub fn save_in(dir: &Path, id: &str, json: &str) -> Result<(), Problem> {
    check_id(id)?;
    if serde_json::from_str::<serde_json::Value>(json).is_err() {
        return Err(Problem::other("The layout is not valid JSON."));
    }
    let folder = layouts_dir(dir);
    std::fs::create_dir_all(&folder).map_err(|e| io("The layouts folder could not be made", e))?;
    let part = folder.join(format!("{id}.json.part"));
    let written = (|| {
        use std::io::Write;
        let mut f = std::fs::File::create(&part)?;
        f.write_all(json.as_bytes())?;
        f.sync_all()?;
        std::fs::rename(&part, folder.join(format!("{id}.json")))
    })();
    written.map_err(|e| {
        let _ = std::fs::remove_file(&part);
        io("The layout could not be saved", e)
    })
}

/// Deletes a saved layout. A layout that is not there is not an error.
pub fn delete_in(dir: &Path, id: &str) -> Result<(), Problem> {
    check_id(id)?;
    match std::fs::remove_file(layouts_dir(dir).join(format!("{id}.json"))) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io("The layout could not be deleted", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_list_and_delete_round_trip() {
        let d = tempfile::tempdir().unwrap();
        assert!(list_in(d.path()).is_empty());
        save_in(d.path(), "b-two", r#"{"id":"b-two"}"#).unwrap();
        save_in(d.path(), "a_one", r#"{"id":"a_one"}"#).unwrap();
        assert_eq!(
            list_in(d.path()),
            [r#"{"id":"a_one"}"#, r#"{"id":"b-two"}"#]
        );
        save_in(d.path(), "a_one", r#"{"id":"a_one","v":2}"#).unwrap();
        assert_eq!(list_in(d.path())[0], r#"{"id":"a_one","v":2}"#);
        assert!(d.path().join("layouts/a_one.json").is_file());
        delete_in(d.path(), "a_one").unwrap();
        assert_eq!(list_in(d.path()), [r#"{"id":"b-two"}"#]);
        delete_in(d.path(), "a_one").unwrap();
        // No temporary file is left behind.
        let names: Vec<_> = std::fs::read_dir(d.path().join("layouts"))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["b-two.json"]);
    }

    #[test]
    fn a_file_that_is_not_json_is_ignored() {
        let d = tempfile::tempdir().unwrap();
        save_in(d.path(), "ok", r#"{"id":"ok"}"#).unwrap();
        let folder = d.path().join("layouts");
        std::fs::write(folder.join("notes.txt"), "hello").unwrap();
        std::fs::write(folder.join("broken.json"), "{ not json").unwrap();
        std::fs::write(folder.join("half.json.part"), r#"{"id":"half"}"#).unwrap();
        assert_eq!(list_in(d.path()), [r#"{"id":"ok"}"#]);
        assert!(folder.join("notes.txt").is_file());
        assert!(folder.join("broken.json").is_file());
    }

    #[test]
    fn an_unsafe_id_is_refused() {
        let d = tempfile::tempdir().unwrap();
        for id in [
            "", ".", "..", "../x", "a/b", r"a\b", "a.b", "a b", "con:x", "é", "x\0",
        ] {
            let e = save_in(d.path(), id, "{}").unwrap_err();
            assert_eq!(e.kind, "Other", "{id:?}");
            assert!(delete_in(d.path(), id).is_err(), "{id:?}");
        }
        assert!(!d.path().join("layouts").exists() || list_in(d.path()).is_empty());
        assert!(!d.path().join("x.json").exists());
    }

    #[test]
    fn text_that_is_not_json_is_refused() {
        let d = tempfile::tempdir().unwrap();
        assert!(save_in(d.path(), "x", "not json").is_err());
        assert!(list_in(d.path()).is_empty());
    }
}
