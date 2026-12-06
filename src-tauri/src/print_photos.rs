//! Turns the print list's `photo:<id>` paths into files the PDF writer can
//! open: a photo's own file, or, for a picture pasted into the book, a PNG
//! written to the data folder's temporary area for the length of the export.
//! Never beside a photo.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use tidings_core::import::PhotoSource;
use tidings_core::print::{PrintItem, PrintJob};
use tidings_core::{ExportProblem, PrintError};

use crate::state::AppState;

/// What the page puts before a photo's id in a print item's path.
pub const PHOTO_PREFIX: &str = "photo:";

/// The temporary files made for one export. They are deleted when this is
/// dropped, whether the export finished, failed, was cancelled or panicked.
#[must_use = "the temporary files are deleted when this is dropped"]
pub struct ExportTemp {
    dir: Option<PathBuf>,
}

impl Drop for ExportTemp {
    fn drop(&mut self) {
        if let Some(dir) = &self.dir {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

/// Where a photo's pixels are, as looked up under the book's lock.
enum Found {
    File(String),
    Png(Vec<u8>),
}

fn missing(path: &str) -> ExportProblem {
    PrintError::PhotoMissing {
        path: path.to_string(),
    }
    .into()
}

fn write_problem(path: &Path, e: impl std::fmt::Display) -> ExportProblem {
    PrintError::Write {
        path: path.display().to_string(),
        reason: e.to_string(),
    }
    .into()
}

/// Replaces every `photo:<id>` path in `job` with a file: the photo's own
/// path, or a PNG of a pasted picture written under `<data_dir>/temp`. Other
/// paths are left as they are. An id the open book does not have, or any id
/// when no book is open, is `PhotoMissing`. The book is locked only to look
/// the photos up and copy pasted pictures out; nothing is written under it.
pub fn resolve_photos(
    state: &AppState,
    data_dir: &Path,
    job: &mut PrintJob,
) -> Result<ExportTemp, ExportProblem> {
    let mut ids: Vec<String> = Vec::new();
    for item in job.pages.iter().flat_map(|p| &p.items) {
        if let PrintItem::Photo { path, .. } = item
            && let Some(id) = path.strip_prefix(PHOTO_PREFIX)
            && !ids.iter().any(|seen| seen == id)
        {
            ids.push(id.to_string());
        }
    }
    let mut temp = ExportTemp { dir: None };
    if ids.is_empty() {
        return Ok(temp);
    }

    let found: Vec<(String, Found)> = {
        let guard = state.lock();
        let book = guard
            .as_ref()
            .ok_or_else(|| missing(&format!("{PHOTO_PREFIX}{}", ids[0])))?;
        let mut found = Vec::with_capacity(ids.len());
        for id in &ids {
            let shown = format!("{PHOTO_PREFIX}{id}");
            let record = book.photos.get(id).ok_or_else(|| missing(&shown))?;
            let where_ = match &record.source {
                PhotoSource::File { path } => Found::File(path.clone()),
                PhotoSource::Pasted { id: blob } => {
                    Found::Png(book.file.pasted(blob).map_err(|e| -> ExportProblem {
                        PrintError::PhotoUnreadable {
                            path: shown.clone(),
                            reason: e.to_string(),
                        }
                        .into()
                    })?)
                }
            };
            found.push((id.clone(), where_));
        }
        found
    };

    let mut paths: HashMap<String, String> = HashMap::with_capacity(found.len());
    for (n, (id, where_)) in found.into_iter().enumerate() {
        let path = match where_ {
            Found::File(path) => path,
            Found::Png(png) => {
                let dir = match &temp.dir {
                    Some(dir) => dir.clone(),
                    None => {
                        let dir = data_dir
                            .join("temp")
                            .join(format!("export-{}", uuid::Uuid::new_v4()));
                        // Owned before it exists, so a half-made folder goes too.
                        temp.dir = Some(dir.clone());
                        std::fs::create_dir_all(&dir).map_err(|e| write_problem(&dir, e))?;
                        dir
                    }
                };
                let file = dir.join(format!("pasted-{n}.png"));
                std::fs::write(&file, png).map_err(|e| write_problem(&file, e))?;
                file.display().to_string()
            }
        };
        paths.insert(id, path);
    }

    for item in job.pages.iter_mut().flat_map(|p| &mut p.items) {
        if let PrintItem::Photo { path, .. } = item
            && let Some(file) = path.strip_prefix(PHOTO_PREFIX).and_then(|id| paths.get(id))
        {
            *path = file.clone();
        }
    }
    Ok(temp)
}

/// How old a leftover export folder must be before the sweep removes it.
const STALE_EXPORT: std::time::Duration = std::time::Duration::from_secs(86_400);

/// Removes the folders `<data_dir>/temp/export-*` that an export left behind
/// (the program was killed mid-export) and that were last changed more than
/// a day before `now`. Nothing else is touched: not files, not other folders,
/// nothing outside `temp`.
pub fn sweep_export_temp(data_dir: &Path, now: std::time::SystemTime) {
    let Ok(entries) = std::fs::read_dir(data_dir.join("temp")) else {
        return;
    };
    for entry in entries.flatten() {
        let named = entry.file_name().to_string_lossy().starts_with("export-");
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let old = meta
            .modified()
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .is_some_and(|age| age > STALE_EXPORT);
        if named && meta.is_dir() && old {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    #[test]
    fn the_sweep_removes_only_export_folders_older_than_a_day() {
        let d = tempfile::tempdir().unwrap();
        let temp = d.path().join("temp");
        let old = temp.join("export-1234");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("pasted-0.png"), b"png").unwrap();
        let other = temp.join("other-folder");
        std::fs::create_dir_all(&other).unwrap();
        let file = temp.join("export-file.txt");
        std::fs::write(&file, b"x").unwrap();
        let outside = d.path().join("export-outside");
        std::fs::create_dir_all(&outside).unwrap();

        // An hour on, nothing is old enough.
        sweep_export_temp(d.path(), SystemTime::now() + Duration::from_secs(3600));
        assert!(old.is_dir());
        // Two days on, only the export folder in temp goes.
        sweep_export_temp(
            d.path(),
            SystemTime::now() + Duration::from_secs(2 * 86_400),
        );
        assert!(!old.exists());
        assert!(other.is_dir() && file.is_file() && outside.is_dir());
        // No temp folder at all is fine.
        sweep_export_temp(&d.path().join("nothing"), SystemTime::now());
    }
}
