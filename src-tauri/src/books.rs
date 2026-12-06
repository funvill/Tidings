//! The book and photo commands without a window: each takes the shell's
//! state (and the data folder where it writes settings), so tests run them on
//! a temporary folder. Slow work, such as reading a thousand photos, is done
//! before the book is locked; the lock is held only to look up or to store.

use std::path::{Path, PathBuf};

use tidings_core::api::{AddResult, OpenedBook, Problem, RefusedFile};
use tidings_core::appdata::note_recent_in;
use tidings_core::bookfile::BookFile;
use tidings_core::import::{
    PhotoInfo, PhotoRecord, PhotoSource, Refused, expand, read_info, read_photo, same_file,
};

use crate::state::{AppState, OpenBook};

/// The name a pasted picture is given.
pub const PASTED_NAME: &str = "Pasted picture.png";

/// The path as the disk spells it, so the same book in another letter case is
/// one recent entry. A path that cannot be resolved is kept as it was.
fn normalised(path: &Path) -> PathBuf {
    let Ok(resolved) = std::fs::canonicalize(path) else {
        return path.to_path_buf();
    };
    // Windows gives the extended form; the page and the recent list use the
    // ordinary one.
    let text = resolved.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(plain) if !plain.starts_with("UNC\\") => PathBuf::from(plain),
        _ => resolved,
    }
}

fn records_by_id(photos: Vec<PhotoRecord>) -> std::collections::HashMap<String, PhotoRecord> {
    photos.into_iter().map(|p| (p.id.clone(), p)).collect()
}

/// Makes a new book holding `doc_json` and opens it, closing any book that
/// is open.
pub fn new_book(
    state: &AppState,
    data_dir: &Path,
    path: &Path,
    doc_json: &str,
) -> Result<(), Problem> {
    drop(state.lock().take());
    let file = BookFile::create(path, doc_json)?;
    let path = normalised(path);
    note_recent_in(data_dir, &path.to_string_lossy());
    *state.lock() = Some(OpenBook {
        file,
        path,
        photos: Default::default(),
    });
    Ok(())
}

/// Opens a book, closing any book that is open first (the same file would
/// otherwise be busy). Photos whose file is gone are listed in `missing`.
pub fn open_book(state: &AppState, data_dir: &Path, path: &Path) -> Result<OpenedBook, Problem> {
    drop(state.lock().take());
    let file = BookFile::open(path)?;
    let doc_json = file.doc()?;
    let photos = file.photos()?;
    let path = normalised(path);
    note_recent_in(data_dir, &path.to_string_lossy());
    let missing = photos
        .iter()
        .filter(|p| matches!(&p.source, PhotoSource::File { path } if !Path::new(path).is_file()))
        .map(|p| p.id.clone())
        .collect();
    *state.lock() = Some(OpenBook {
        file,
        path,
        photos: records_by_id(photos.clone()),
    });
    Ok(OpenedBook {
        doc_json,
        photos,
        missing,
    })
}

/// Closes the open book, if any.
pub fn close_book(state: &AppState) {
    drop(state.lock().take());
}

/// Saves the book's document.
pub fn save_doc(state: &AppState, doc_json: &str) -> Result<(), Problem> {
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    Ok(book.file.save_doc(doc_json)?)
}

/// Writes a copy of the open book to `to`.
pub fn save_copy(state: &AppState, to: &Path) -> Result<(), Problem> {
    let guard = state.lock();
    let book = guard.as_ref().ok_or_else(Problem::no_book)?;
    Ok(book.file.save_copy(to)?)
}

/// Adds the photos at `paths` (folders are expanded). A file already in the
/// library is reported under `already` with its id; a file that cannot be
/// used is reported under `refused`. Nothing is written beside a photo.
pub fn add_photos(state: &AppState, paths: &[PathBuf]) -> Result<AddResult, Problem> {
    // What is there already, taken under a short lock.
    let (book_path, existing): (PathBuf, Vec<(String, String)>) = {
        let guard = state.lock();
        let book = guard.as_ref().ok_or_else(Problem::no_book)?;
        let existing = book
            .photos
            .values()
            .filter_map(|p| match &p.source {
                PhotoSource::File { path } => Some((p.id.clone(), path.clone())),
                PhotoSource::Pasted { .. } => None,
            })
            .collect();
        (book.path.clone(), existing)
    };

    // The slow part, with the book unlocked.
    let mut result = AddResult::default();
    for path in expand(paths) {
        let text = path.to_string_lossy();
        let known = existing
            .iter()
            .find(|(_, p)| same_file(p, &text))
            .map(|(id, _)| id.clone())
            .or_else(|| {
                result
                    .added
                    .iter()
                    .find(|p| same_file(p.path(), &text))
                    .map(|p| p.id.clone())
            });
        if let Some(id) = known {
            result.already.push(id);
            continue;
        }
        match read_photo(&path) {
            Ok(record) => result.added.push(record),
            Err(why) => result.refused.push(RefusedFile {
                name: path
                    .file_name()
                    .map_or_else(|| text.to_string(), |n| n.to_string_lossy().into_owned()),
                reason: why.reason(),
            }),
        }
    }

    store(state, &book_path, &result.added)?;
    Ok(result)
}

/// Writes `added` into the book at `book_path` and its in-memory index. The
/// book must still be that one.
fn store(state: &AppState, book_path: &Path, added: &[PhotoRecord]) -> Result<(), Problem> {
    if added.is_empty() {
        return Ok(());
    }
    let mut guard = state.lock();
    let book = guard
        .as_mut()
        .filter(|b| b.path == book_path)
        .ok_or_else(Problem::no_book)?;
    book.file.add_photos(added)?;
    for p in added {
        book.photos.insert(p.id.clone(), p.clone());
    }
    Ok(())
}

/// Stores a pasted picture, already PNG, in the book and the library.
pub fn add_pasted_png(state: &AppState, png: &[u8]) -> Result<PhotoRecord, Problem> {
    let (width, height) = image::ImageReader::new(std::io::Cursor::new(png))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .ok_or_else(|| Problem::from(Refused::Unreadable("This is not a picture".into())))?;
    let book_path = {
        let guard = state.lock();
        guard.as_ref().ok_or_else(Problem::no_book)?.path.clone()
    };
    let mut guard = state.lock();
    let book = guard
        .as_mut()
        .filter(|b| b.path == book_path)
        .ok_or_else(Problem::no_book)?;
    let blob = book.file.add_pasted(png)?;
    let record = PhotoRecord {
        id: uuid::Uuid::new_v4().to_string(),
        source: PhotoSource::Pasted { id: blob },
        file_name: PASTED_NAME.into(),
        bytes: png.len() as u64,
        modified: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0)),
        width,
        height,
        taken: None,
        info: PhotoInfo::default(),
        favourite: false,
    };
    book.file.add_photos(std::slice::from_ref(&record))?;
    book.photos.insert(record.id.clone(), record.clone());
    Ok(record)
}

/// Removes photos from the library. Pasted pictures stay in the file.
pub fn remove_photos(state: &AppState, ids: &[String]) -> Result<(), Problem> {
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    book.file.remove_photos(ids)?;
    for id in ids {
        book.photos.remove(id);
    }
    Ok(())
}

/// Stars or un-stars a photo.
pub fn set_favourite(state: &AppState, id: &str, favourite: bool) -> Result<(), Problem> {
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    let mut record = book
        .photos
        .get(id)
        .cloned()
        .ok_or_else(|| Problem::new("NoSuchPhoto", serde_json::json!({ "id": id })))?;
    record.favourite = favourite;
    book.file.update_photo(&record)?;
    book.photos.insert(record.id.clone(), record);
    Ok(())
}

/// Reads each photo's XMP info again and returns the records that changed
/// (every one asked for that is a file in the library).
pub fn read_info_again(state: &AppState, ids: &[String]) -> Result<Vec<PhotoRecord>, Problem> {
    let wanted: Vec<(String, String)> = {
        let guard = state.lock();
        let book = guard.as_ref().ok_or_else(Problem::no_book)?;
        ids.iter()
            .filter_map(|id| book.photos.get(id))
            .filter(|p| matches!(p.source, PhotoSource::File { .. }))
            .map(|p| (p.id.clone(), p.path().to_string()))
            .collect()
    };
    // Reading files, with the book unlocked.
    let fresh: Vec<(String, PhotoInfo)> = wanted
        .into_iter()
        .map(|(id, path)| (id, read_info(Path::new(&path))))
        .collect();
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    let mut out = Vec::new();
    for (id, info) in fresh {
        let Some(mut record) = book.photos.get(&id).cloned() else {
            continue; // removed meanwhile
        };
        record.info = info;
        book.file.update_photo(&record)?;
        book.photos.insert(id, record.clone());
        out.push(record);
    }
    Ok(out)
}
