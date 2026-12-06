//! The `.tidings` book file: one SQLite database per book.

use std::path::Path;

use rusqlite::{Connection, OpenFlags, OptionalExtension};

use crate::error::BookError;
use crate::import::PhotoRecord;

/// The newest book format this Tidings reads and writes.
pub const BOOK_FORMAT: u32 = 1;

/// An open book file.
pub struct BookFile {
    conn: Connection,
    path: String,
}

/// How long to wait for another program to let go of a book.
const LOCK_WAIT: std::time::Duration = std::time::Duration::from_millis(250);

const SCHEMA: &str = "
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE doc(id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE photos(id TEXT PRIMARY KEY, path TEXT NOT NULL, ord INTEGER NOT NULL, json TEXT NOT NULL);
CREATE TABLE pasted(id TEXT PRIMARY KEY, png BLOB NOT NULL);
";

fn name(path: &Path) -> String {
    path.display().to_string()
}

fn map_err(path: &str, e: rusqlite::Error) -> BookError {
    if let rusqlite::Error::SqliteFailure(f, _) = &e {
        use rusqlite::ErrorCode::{DatabaseBusy, DatabaseLocked};
        if matches!(f.code, DatabaseBusy | DatabaseLocked) {
            return BookError::Busy { path: path.into() };
        }
    }
    BookError::Io {
        path: path.into(),
        reason: e.to_string(),
    }
}

/// An error that means "this file is not a Tidings book": not a database at
/// all, or a database without the book's tables.
fn means_not_a_book(e: &rusqlite::Error) -> bool {
    match e {
        rusqlite::Error::SqliteFailure(f, msg) => {
            f.code == rusqlite::ErrorCode::NotADatabase
                || msg.as_deref().is_some_and(|m| {
                    m.starts_with("no such table") || m.starts_with("no such column")
                })
        }
        _ => false,
    }
}

/// `<to>.part`, the file a write is made in before it is renamed into place.
fn part_of(to: &Path) -> std::path::PathBuf {
    let mut s = to.as_os_str().to_owned();
    s.push(".part");
    s.into()
}

fn already_there(to: &Path) -> BookError {
    BookError::Io {
        path: name(to),
        reason: "the file already exists".into(),
    }
}

/// Moves a finished `.part` file to its name. Never replaces an existing file.
fn finish(part: &Path, to: &Path) -> Result<(), BookError> {
    let done = if to.exists() {
        Err(already_there(to))
    } else {
        std::fs::rename(part, to).map_err(|e| BookError::Io {
            path: name(to),
            reason: e.to_string(),
        })
    };
    if done.is_err() {
        let _ = std::fs::remove_file(part);
    }
    done
}

impl BookFile {
    fn err(&self, e: rusqlite::Error) -> BookError {
        map_err(&self.path, e)
    }

    /// Makes a new book file holding `doc_json`. An existing file is never
    /// overwritten. The file is built beside its name and renamed into place,
    /// so a crash leaves no half-made book.
    pub fn create(path: &Path, doc_json: &str) -> Result<BookFile, BookError> {
        if path.exists() {
            return Err(already_there(path));
        }
        let part = part_of(path);
        let _ = std::fs::remove_file(&part);
        let p = name(path);
        let made = (|| {
            let mut conn = Connection::open_with_flags(
                &part,
                OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
            )?;
            let tx = conn.transaction()?;
            tx.execute_batch(SCHEMA)?;
            tx.execute(
                "INSERT INTO meta(key, value) VALUES ('app', 'tidings'), ('format', ?1)",
                [BOOK_FORMAT.to_string()],
            )?;
            tx.execute("INSERT INTO doc(id, json) VALUES (1, ?1)", [doc_json])?;
            tx.commit()
        })();
        if let Err(e) = made {
            let _ = std::fs::remove_file(&part);
            return Err(map_err(&p, e));
        }
        finish(&part, path)?;
        BookFile::open(path)
    }

    /// Opens an existing book. A file that is not a Tidings book, or is from a
    /// newer Tidings, is refused without being written to: it is checked on a
    /// read-only connection (which creates no `-wal` or `-shm` file and
    /// recovers nothing) and only then opened for writing. The open book holds
    /// the file's lock, so a second Tidings gets `Busy`.
    pub fn open(path: &Path) -> Result<BookFile, BookError> {
        let p = name(path);
        if let Err(e) = std::fs::metadata(path) {
            return Err(BookError::Io {
                path: p,
                reason: e.to_string(),
            });
        }
        let not_a_book = || BookError::NotABook { path: p.clone() };
        let probe_err = |e: rusqlite::Error| {
            if means_not_a_book(&e) {
                not_a_book()
            } else {
                map_err(&p, e)
            }
        };
        {
            let probe = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(&probe_err)?;
            let _ = probe.busy_timeout(LOCK_WAIT);
            let meta = |key: &str| -> Result<Option<String>, BookError> {
                probe
                    .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
                    .optional()
                    .map_err(&probe_err)
            };
            if meta("app")?.as_deref() != Some("tidings") {
                return Err(not_a_book());
            }
            let found: u32 = meta("format")?
                .and_then(|v| v.parse().ok())
                .ok_or_else(not_a_book)?;
            if found > BOOK_FORMAT {
                return Err(BookError::NewerFormat {
                    path: p,
                    found,
                    supported: BOOK_FORMAT,
                });
            }
            // The tables must be there; a damaged book is reported, not guessed at.
            for table in ["doc", "photos", "pasted"] {
                probe
                    .prepare(&format!("SELECT 1 FROM {table} LIMIT 1"))
                    .map_err(&probe_err)?;
            }
        }
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|e| map_err(&p, e))?;
        let _ = conn.busy_timeout(LOCK_WAIT);
        if conn.is_readonly(rusqlite::MAIN_DB).unwrap_or(false) {
            return Err(BookError::Io {
                path: p,
                reason: "the file is read-only, so changes could not be saved".into(),
            });
        }
        // Keep the lock once taken, so another Tidings cannot write to it.
        conn.pragma_update(None, "locking_mode", "EXCLUSIVE")
            .and_then(|()| conn.execute_batch("BEGIN EXCLUSIVE; COMMIT;"))
            .map_err(|e| map_err(&p, e))?;
        Ok(BookFile { conn, path: p })
    }

    /// The book's JSON document.
    pub fn doc(&self) -> Result<String, BookError> {
        self.conn
            .query_row("SELECT json FROM doc WHERE id = 1", [], |r| r.get(0))
            .map_err(|e| self.err(e))
    }

    /// Replaces the document in one transaction.
    pub fn save_doc(&mut self, doc_json: &str) -> Result<(), BookError> {
        self.conn
            .execute(
                "INSERT INTO doc(id, json) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                [doc_json],
            )
            .map(|_| ())
            .map_err(|e| self.err(e))
    }

    /// The library, in the order the photos were added.
    pub fn photos(&self) -> Result<Vec<PhotoRecord>, BookError> {
        let mut stmt = self
            .conn
            .prepare("SELECT json FROM photos ORDER BY ord")
            .map_err(|e| self.err(e))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| self.err(e))?;
        let mut out = Vec::new();
        for row in rows {
            let json = row.map_err(|e| self.err(e))?;
            out.push(serde_json::from_str(&json).map_err(|e| BookError::Io {
                path: self.path.clone(),
                reason: format!("a photo record is damaged: {e}"),
            })?);
        }
        Ok(out)
    }

    fn json(&self, photo: &PhotoRecord) -> Result<String, BookError> {
        serde_json::to_string(photo).map_err(|e| BookError::Io {
            path: self.path.clone(),
            reason: e.to_string(),
        })
    }

    /// Appends photos after the ones already there, all or none.
    pub fn add_photos(&mut self, photos: &[PhotoRecord]) -> Result<(), BookError> {
        let rows: Vec<String> = photos
            .iter()
            .map(|p| self.json(p))
            .collect::<Result<_, _>>()?;
        let run = |conn: &mut Connection| -> rusqlite::Result<()> {
            let tx = conn.transaction()?;
            let mut ord: i64 =
                tx.query_row("SELECT COALESCE(MAX(ord), -1) FROM photos", [], |r| {
                    r.get(0)
                })?;
            {
                let mut ins =
                    tx.prepare("INSERT INTO photos(id, path, ord, json) VALUES (?1, ?2, ?3, ?4)")?;
                for (p, json) in photos.iter().zip(&rows) {
                    ord += 1;
                    ins.execute(rusqlite::params![p.id, p.path(), ord, json])?;
                }
            }
            tx.commit()
        };
        run(&mut self.conn).map_err(|e| self.err(e))
    }

    /// Replaces one photo's record, keeping its place in the order.
    pub fn update_photo(&mut self, photo: &PhotoRecord) -> Result<(), BookError> {
        let json = self.json(photo)?;
        let n = self
            .conn
            .execute(
                "UPDATE photos SET path = ?2, json = ?3 WHERE id = ?1",
                rusqlite::params![photo.id, photo.path(), json],
            )
            .map_err(|e| self.err(e))?;
        if n == 0 {
            return Err(BookError::Io {
                path: self.path.clone(),
                reason: format!("the book has no photo {}", photo.id),
            });
        }
        Ok(())
    }

    /// Removes those photos. Pasted pictures stay in the file (and in copies of
    /// it), so an undone removal loses nothing.
    pub fn remove_photos(&mut self, ids: &[String]) -> Result<(), BookError> {
        let run = |conn: &mut Connection| -> rusqlite::Result<()> {
            let tx = conn.transaction()?;
            {
                let mut del = tx.prepare("DELETE FROM photos WHERE id = ?1")?;
                for id in ids {
                    del.execute([id])?;
                }
            }
            tx.commit()
        };
        run(&mut self.conn).map_err(|e| self.err(e))
    }

    /// Stores a pasted PNG whole and returns its id.
    pub fn add_pasted(&mut self, png: &[u8]) -> Result<String, BookError> {
        let id = uuid::Uuid::new_v4().to_string();
        self.conn
            .execute(
                "INSERT INTO pasted(id, png) VALUES (?1, ?2)",
                rusqlite::params![id, png],
            )
            .map_err(|e| self.err(e))?;
        Ok(id)
    }

    /// A pasted picture's PNG bytes.
    pub fn pasted(&self, id: &str) -> Result<Vec<u8>, BookError> {
        self.conn
            .query_row("SELECT png FROM pasted WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .map_err(|e| self.err(e))?
            .ok_or_else(|| BookError::Io {
                path: self.path.clone(),
                reason: format!("the book has no pasted picture {id}"),
            })
    }

    /// Writes a complete copy of the book to a new file. An existing file is
    /// never overwritten, and a failed copy leaves nothing behind.
    pub fn save_copy(&self, to: &Path) -> Result<(), BookError> {
        if to.exists() {
            return Err(already_there(to));
        }
        let part = part_of(to);
        let _ = std::fs::remove_file(&part);
        if let Err(e) = self.conn.execute("VACUUM INTO ?1", [name(&part)]) {
            let _ = std::fs::remove_file(&part);
            return Err(map_err(&name(to), e));
        }
        finish(&part, to)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::{PhotoInfo, PhotoSource};
    use std::fs;

    fn photo(id: &str, path: &str) -> PhotoRecord {
        PhotoRecord {
            id: id.into(),
            source: PhotoSource::File { path: path.into() },
            file_name: "a.jpg".into(),
            bytes: 10,
            modified: 5,
            width: 40,
            height: 30,
            taken: Some("2026-04-14T09:30:00".into()),
            info: PhotoInfo::default(),
            favourite: false,
        }
    }

    fn new_book(dir: &Path) -> (std::path::PathBuf, BookFile) {
        let p = dir.join("x.tidings");
        let b = BookFile::create(&p, r#"{"format":1}"#).unwrap();
        (p, b)
    }

    #[test]
    fn create_then_open_returns_the_same_doc() {
        let d = tempfile::tempdir().unwrap();
        let (p, b) = new_book(d.path());
        drop(b);
        let b = BookFile::open(&p).unwrap();
        assert_eq!(b.doc().unwrap(), r#"{"format":1}"#);
    }

    #[test]
    fn save_doc_replaces_the_doc() {
        let d = tempfile::tempdir().unwrap();
        let (p, mut b) = new_book(d.path());
        b.save_doc(r#"{"format":1,"title":"T"}"#).unwrap();
        drop(b);
        assert_eq!(
            BookFile::open(&p).unwrap().doc().unwrap(),
            r#"{"format":1,"title":"T"}"#
        );
    }

    #[test]
    fn create_refuses_to_overwrite() {
        let d = tempfile::tempdir().unwrap();
        let (p, b) = new_book(d.path());
        drop(b);
        let before = fs::read(&p).unwrap();
        assert!(matches!(
            BookFile::create(&p, "{}"),
            Err(BookError::Io { .. })
        ));
        assert_eq!(fs::read(&p).unwrap(), before);
    }

    #[test]
    fn opening_a_missing_file_is_io() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("none.tidings");
        assert!(matches!(BookFile::open(&p), Err(BookError::Io { .. })));
        assert!(!p.exists());
    }

    #[test]
    fn a_text_file_is_not_a_book_and_is_left_alone() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.tidings");
        fs::write(&p, "hello, I am not a database\n".repeat(200)).unwrap();
        let before = fs::read(&p).unwrap();
        assert!(matches!(
            BookFile::open(&p),
            Err(BookError::NotABook { .. })
        ));
        assert_eq!(fs::read(&p).unwrap(), before);
    }

    #[test]
    fn an_empty_file_is_not_a_book_and_is_left_alone() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.tidings");
        fs::write(&p, b"").unwrap();
        assert!(matches!(
            BookFile::open(&p),
            Err(BookError::NotABook { .. })
        ));
        assert_eq!(fs::read(&p).unwrap().len(), 0);
    }

    #[test]
    fn another_sqlite_database_is_not_a_book() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x.tidings");
        let c = rusqlite::Connection::open(&p).unwrap();
        c.execute_batch("CREATE TABLE meta(key TEXT, value TEXT); INSERT INTO meta VALUES('app','owlbum'),('format','1');")
            .unwrap();
        drop(c);
        let before = fs::read(&p).unwrap();
        assert!(matches!(
            BookFile::open(&p),
            Err(BookError::NotABook { .. })
        ));
        assert_eq!(fs::read(&p).unwrap(), before);
    }

    #[test]
    fn a_newer_format_is_refused_and_left_alone() {
        let d = tempfile::tempdir().unwrap();
        let (p, b) = new_book(d.path());
        drop(b);
        let c = rusqlite::Connection::open(&p).unwrap();
        c.execute("UPDATE meta SET value = '2' WHERE key = 'format'", [])
            .unwrap();
        drop(c);
        let before = fs::read(&p).unwrap();
        match BookFile::open(&p) {
            Err(BookError::NewerFormat {
                found, supported, ..
            }) => assert_eq!((found, supported), (2, 1)),
            Err(e) => panic!("wrong error {e:?}"),
            Ok(_) => panic!("opened a newer book"),
        }
        assert_eq!(fs::read(&p).unwrap(), before);
    }

    #[test]
    fn photos_keep_the_order_they_were_added() {
        let d = tempfile::tempdir().unwrap();
        let (p, mut b) = new_book(d.path());
        b.add_photos(&[photo("c", "/c.jpg"), photo("a", "/a.jpg")])
            .unwrap();
        b.add_photos(&[photo("b", "/b.jpg")]).unwrap();
        drop(b);
        let b = BookFile::open(&p).unwrap();
        let ids: Vec<String> = b.photos().unwrap().into_iter().map(|r| r.id).collect();
        assert_eq!(ids, ["c", "a", "b"]);
        assert_eq!(b.photos().unwrap()[0], photo("c", "/c.jpg"));
    }

    #[test]
    fn remove_photos_removes_only_those_ids() {
        let d = tempfile::tempdir().unwrap();
        let (_p, mut b) = new_book(d.path());
        b.add_photos(&[photo("a", "/a"), photo("b", "/b"), photo("c", "/c")])
            .unwrap();
        b.remove_photos(&["a".into(), "c".into(), "zzz".into()])
            .unwrap();
        let ids: Vec<String> = b.photos().unwrap().into_iter().map(|r| r.id).collect();
        assert_eq!(ids, ["b"]);
    }

    #[test]
    fn update_photo_changes_the_record_in_place() {
        let d = tempfile::tempdir().unwrap();
        let (_p, mut b) = new_book(d.path());
        b.add_photos(&[photo("a", "/a"), photo("b", "/b")]).unwrap();
        let mut a = photo("a", "/moved/a");
        a.favourite = true;
        b.update_photo(&a).unwrap();
        let all = b.photos().unwrap();
        assert_eq!(all[0], a);
        assert_eq!(all[1].id, "b");
    }

    #[test]
    fn a_pasted_picture_round_trips_its_bytes() {
        let d = tempfile::tempdir().unwrap();
        let (p, mut b) = new_book(d.path());
        let png: Vec<u8> = (0..=255u8).cycle().take(5000).collect();
        let id = b.add_pasted(&png).unwrap();
        drop(b);
        let b = BookFile::open(&p).unwrap();
        assert_eq!(b.pasted(&id).unwrap(), png);
        assert!(b.pasted("nope").is_err());
    }

    #[test]
    fn a_saved_copy_opens_with_the_same_doc_and_photos() {
        let d = tempfile::tempdir().unwrap();
        let (_p, mut b) = new_book(d.path());
        b.add_photos(&[photo("a", "/a"), photo("b", "/b")]).unwrap();
        let id = b.add_pasted(&[1, 2, 3]).unwrap();
        let to = d.path().join("copy.tidings");
        b.save_copy(&to).unwrap();
        let c = BookFile::open(&to).unwrap();
        assert_eq!(c.doc().unwrap(), b.doc().unwrap());
        assert_eq!(c.photos().unwrap(), b.photos().unwrap());
        assert_eq!(c.pasted(&id).unwrap(), vec![1, 2, 3]);
    }

    #[test]
    fn a_saved_copy_refuses_to_overwrite() {
        let d = tempfile::tempdir().unwrap();
        let (p, b) = new_book(d.path());
        let to = d.path().join("other.tidings");
        fs::write(&to, "keep me").unwrap();
        assert!(matches!(b.save_copy(&to), Err(BookError::Io { .. })));
        assert_eq!(fs::read(&to).unwrap(), b"keep me");
        assert!(p.exists());
    }

    /// A WAL-mode database left "hot": its rows are only in the -wal file, as
    /// after a crash. Returns the folder's files and their bytes.
    fn foreign_wal_db(p: &Path, app: &str, format: &str) {
        let src = tempfile::tempdir().unwrap();
        let sp = src.path().join("x.tidings");
        let c = rusqlite::Connection::open(&sp).unwrap();
        c.pragma_update(None, "journal_mode", "WAL").unwrap();
        c.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
        c.execute_batch("CREATE TABLE meta(key TEXT, value TEXT);")
            .unwrap();
        c.execute(
            "INSERT INTO meta VALUES('app', ?1), ('format', ?2)",
            [app, format],
        )
        .unwrap();
        // Copy while the connection is still open, so the -wal holds the rows.
        for ext in ["", "-wal", "-shm"] {
            let from = format!("{}{ext}", sp.display());
            let to = format!("{}{ext}", p.display());
            if Path::new(&from).exists() {
                fs::copy(from, to).unwrap();
            }
        }
        drop(c);
    }

    fn files_in(d: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(d)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    #[test]
    fn a_foreign_wal_database_is_left_exactly_alone() {
        for (app, format) in [("owlbum", "1"), ("tidings", "9")] {
            let d = tempfile::tempdir().unwrap();
            let p = d.path().join("x.tidings");
            foreign_wal_db(&p, app, format);
            let listing = files_in(d.path());
            let bytes = |d: &Path| -> Vec<Vec<u8>> {
                // The -shm file is only a shared-memory index that any reader
                // rewrites; the database and its -wal must not change.
                files_in(d)
                    .iter()
                    .filter(|f| !f.ends_with("-shm"))
                    .map(|f| fs::read(d.join(f)).unwrap())
                    .collect()
            };
            let before = bytes(d.path());
            assert!(BookFile::open(&p).is_err());
            assert_eq!(files_in(d.path()), listing, "files changed for {app}");
            assert_eq!(bytes(d.path()), before, "bytes changed for {app}");
        }
    }

    #[test]
    fn a_read_only_book_is_reported_when_opened() {
        let d = tempfile::tempdir().unwrap();
        let (p, b) = new_book(d.path());
        drop(b);
        let mut perm = fs::metadata(&p).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&p, perm.clone()).unwrap();
        let r = BookFile::open(&p);
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        fs::set_permissions(&p, perm).unwrap();
        match r {
            Err(BookError::Io { reason, .. }) => assert!(reason.contains("read-only"), "{reason}"),
            Err(e) => panic!("wrong error {e:?}"),
            Ok(_) => panic!("opened a read-only book"),
        }
    }

    #[test]
    fn a_book_open_in_one_place_is_busy_in_another() {
        let d = tempfile::tempdir().unwrap();
        let (p, first) = new_book(d.path());
        assert!(matches!(BookFile::open(&p), Err(BookError::Busy { .. })));
        drop(first);
        assert!(BookFile::open(&p).is_ok());
    }

    #[test]
    fn unknown_ids_give_plain_errors() {
        let d = tempfile::tempdir().unwrap();
        let (_p, mut b) = new_book(d.path());
        match b.update_photo(&photo("ghost", "/g")) {
            Err(BookError::Io { reason, .. }) => assert!(reason.contains("ghost"), "{reason}"),
            other => panic!("{other:?}"),
        }
        match b.pasted("ghost") {
            Err(BookError::Io { reason, .. }) => {
                assert!(reason.contains("no pasted picture"), "{reason}")
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn create_and_save_copy_leave_no_part_files() {
        let d = tempfile::tempdir().unwrap();
        let (_p, b) = new_book(d.path());
        b.save_copy(&d.path().join("c.tidings")).unwrap();
        assert_eq!(files_in(d.path()), ["c.tidings", "x.tidings"]);
        // A failed copy leaves nothing behind either.
        let bad = d.path().join("no-such-folder").join("c.tidings");
        assert!(b.save_copy(&bad).is_err());
        assert!(!d.path().join("no-such-folder").exists());
        assert_eq!(files_in(d.path()), ["c.tidings", "x.tidings"]);
    }
}
