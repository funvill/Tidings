//! The book and photo commands without a window: each takes the shell's
//! state (and the data folder where it writes settings), so tests run them on
//! a temporary folder. Slow work, such as reading a thousand photos, is done
//! before the book is locked; the lock is held only to look up or to store.

use std::path::{Path, PathBuf};

use tidings_core::api::{AddResult, OpenedBook, Problem, RefusedFile};
use tidings_core::appdata::note_recent_in;
use tidings_core::bookfile::BookFile;
use tidings_core::error::BookError;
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

/// Whether `path` is the file of the book that is open.
fn is_open_book(state: &AppState, path: &Path) -> bool {
    let wanted = normalised(path);
    state
        .lock()
        .as_ref()
        .is_some_and(|b| same_file(&b.path.to_string_lossy(), &wanted.to_string_lossy()))
}

/// Makes the book at `path`, replacing a file that is there (the person has
/// been asked): it is built beside the name and renamed over it.
fn create_replacing(path: &Path, doc_json: &str) -> Result<BookFile, Problem> {
    if !path.exists() {
        return Ok(BookFile::create(path, doc_json)?);
    }
    let mut name = path.as_os_str().to_owned();
    name.push(".new");
    let temp = PathBuf::from(name);
    let _ = std::fs::remove_file(&temp);
    // Built and closed first: an open file cannot be renamed on Windows.
    drop(BookFile::create(&temp, doc_json)?);
    if let Err(e) = std::fs::rename(&temp, path) {
        let _ = std::fs::remove_file(&temp);
        return Err(Problem::from(BookError::Io {
            path: path.display().to_string(),
            reason: format!("The existing file cannot be replaced ({e})."),
        }));
    }
    Ok(BookFile::open(path)?)
}

/// Makes a new book holding `doc_json` and opens it. The open book is closed
/// only once the new one is made, so a failure leaves it open. A file already
/// at `path` is replaced, unless it is the book that is open.
pub fn new_book(
    state: &AppState,
    data_dir: &Path,
    path: &Path,
    doc_json: &str,
) -> Result<(), Problem> {
    if is_open_book(state, path) {
        return Err(Problem::from(BookError::Io {
            path: path.display().to_string(),
            reason: "That book is open, so it cannot be replaced. Close it first or choose another name.".into(),
        }));
    }
    let file = create_replacing(path, doc_json)?;
    let path = normalised(path);
    note_recent_in(data_dir, &path.to_string_lossy());
    *state.lock() = Some(OpenBook {
        file,
        path,
        photos: Default::default(),
    });
    Ok(())
}

/// Opens a book. The open book stays open if this one cannot be opened; only
/// when it is the same file is it closed first (it would be busy otherwise).
/// Photos whose file is gone are listed in `missing`.
pub fn open_book(state: &AppState, data_dir: &Path, path: &Path) -> Result<OpenedBook, Problem> {
    if is_open_book(state, path) {
        drop(state.lock().take());
    }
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
    let old = state.lock().replace(OpenBook {
        file,
        path,
        photos: records_by_id(photos.clone()),
    });
    drop(old);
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

/// `add_photos`, calling `between` after the files are read and before the
/// book is written, so a test can run a second add in that gap.
pub fn add_photos_with(
    state: &AppState,
    paths: &[PathBuf],
    between: &dyn Fn(),
) -> Result<AddResult, Problem> {
    // What is there already, taken under a short lock.
    let (book_path, existing): (PathBuf, Vec<(String, String)>) = {
        let guard = state.lock();
        let book = guard.as_ref().ok_or_else(Problem::no_book)?;
        (book.path.clone(), file_paths(book))
    };

    // The slow part, with the book unlocked.
    let mut result = AddResult::default();
    let mut read = Vec::new();
    for path in expand(paths) {
        let text = path.to_string_lossy();
        if let Some((id, _)) = existing.iter().find(|(_, p)| same_file(p, &text)) {
            result.already.push(id.clone());
            continue;
        }
        match read_photo(&path) {
            Ok(record) => read.push(record),
            Err(why) => result.refused.push(RefusedFile {
                name: path
                    .file_name()
                    .map_or_else(|| text.to_string(), |n| n.to_string_lossy().into_owned()),
                reason: why.reason(),
            }),
        }
    }
    between();

    // The write, with the book checked again: another add may have stored
    // the same file while this one was reading.
    let mut guard = state.lock();
    let book = guard
        .as_mut()
        .filter(|b| b.path == book_path)
        .ok_or_else(Problem::no_book)?;
    let mut have = file_paths(book);
    let mut fresh = Vec::new();
    for record in read {
        match have.iter().find(|(_, p)| same_file(p, record.path())) {
            Some((id, _)) => result.already.push(id.clone()),
            None => {
                have.push((record.id.clone(), record.path().to_string()));
                fresh.push(record);
            }
        }
    }
    if !fresh.is_empty() {
        book.file.add_photos(&fresh)?;
        for p in &fresh {
            book.photos.insert(p.id.clone(), p.clone());
        }
    }
    result.added = fresh;
    Ok(result)
}

/// The id and file path of each photo in the book that is a file.
fn file_paths(book: &OpenBook) -> Vec<(String, String)> {
    book.photos
        .values()
        .filter_map(|p| match &p.source {
            PhotoSource::File { path } => Some((p.id.clone(), path.clone())),
            PhotoSource::Pasted { .. } => None,
        })
        .collect()
}

/// Adds the photos at `paths` (folders are expanded). A file already in the
/// library is reported under `already` with its id; a file that cannot be
/// used is reported under `refused`. Nothing is written beside a photo.
pub fn add_photos(state: &AppState, paths: &[PathBuf]) -> Result<AddResult, Problem> {
    add_photos_with(state, paths, &|| {})
}

/// Stores a pasted picture, already PNG, in the book and the library.
pub fn add_pasted_png(state: &AppState, png: &[u8]) -> Result<PhotoRecord, Problem> {
    let (width, height) = image::ImageReader::new(std::io::Cursor::new(png))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .ok_or_else(|| Problem::from(Refused::Unreadable("This is not a picture".into())))?;
    let record = PhotoRecord {
        id: uuid::Uuid::new_v4().to_string(),
        source: PhotoSource::Pasted {
            id: uuid::Uuid::new_v4().to_string(),
        },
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
    // One lock, one transaction: the picture and its photo are both there or
    // neither is.
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    book.file.add_pasted_photo(png, &record)?;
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

/// Reads each photo's XMP info again and returns the records asked for, new
/// info where it was read. A photo whose file is gone is left as it was, so
/// its info is not lost. All the changes are saved together or not at all.
pub fn read_info_again(state: &AppState, ids: &[String]) -> Result<Vec<PhotoRecord>, Problem> {
    let wanted: Vec<(String, Option<String>)> = {
        let guard = state.lock();
        let book = guard.as_ref().ok_or_else(Problem::no_book)?;
        ids.iter()
            .filter_map(|id| book.photos.get(id))
            .map(|p| {
                let file =
                    matches!(p.source, PhotoSource::File { .. }).then(|| p.path().to_string());
                (p.id.clone(), file.filter(|f| Path::new(f).is_file()))
            })
            .collect()
    };
    // Reading files, with the book unlocked.
    let fresh: Vec<(String, Option<PhotoInfo>)> = wanted
        .into_iter()
        .map(|(id, file)| (id, file.map(|f| read_info(Path::new(&f)))))
        .collect();
    let mut guard = state.lock();
    let book = guard.as_mut().ok_or_else(Problem::no_book)?;
    let mut out = Vec::new();
    let mut changed = Vec::new();
    for (id, info) in fresh {
        let Some(mut record) = book.photos.get(&id).cloned() else {
            continue; // removed meanwhile
        };
        if let Some(info) = info {
            record.info = info;
            changed.push(record.clone());
        }
        out.push(record);
    }
    book.file.update_photos(&changed)?;
    for record in changed {
        book.photos.insert(record.id.clone(), record);
    }
    Ok(out)
}
