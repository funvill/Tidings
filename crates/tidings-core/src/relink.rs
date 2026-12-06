//! Finding photos again after they moved: matching the missing ones to
//! files under a folder by name, then by size. Nothing here changes, moves
//! or writes beside a photo.

use std::path::Path;

use crate::import::{PhotoRecord, PhotoSource, expand};

/// A missing photo and where it was found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Relinked {
    pub id: String,
    pub new_path: String,
}

/// Whether two file names are the same, in the letter case the platform's
/// file system uses.
fn same_name(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.to_lowercase() == b.to_lowercase()
    } else {
        a == b
    }
}

/// For each missing photo, looks under `folder` (and its subfolders) for a
/// file with the same name; with several, prefers the same size in bytes,
/// then the first by path. Pasted pictures are never looked for. A photo with
/// no match is left out.
pub fn find_photos(missing: &[PhotoRecord], folder: &Path) -> Vec<Relinked> {
    let wanted = || {
        missing
            .iter()
            .filter(|p| matches!(p.source, PhotoSource::File { .. }))
    };
    if wanted().next().is_none() {
        return Vec::new();
    }
    // Every picture under the folder, with its size, read once.
    let found: Vec<(String, String, Option<u64>)> = expand(&[folder.to_path_buf()])
        .into_iter()
        .filter_map(|path| {
            let name = path.file_name()?.to_string_lossy().into_owned();
            let bytes = std::fs::metadata(&path).ok().map(|m| m.len());
            Some((name, path.to_string_lossy().into_owned(), bytes))
        })
        .collect();
    wanted()
        .filter_map(|photo| {
            let mut named = found
                .iter()
                .filter(|(name, _, _)| same_name(name, &photo.file_name));
            let first = named.clone().next()?;
            let best = named
                .find(|(_, _, bytes)| *bytes == Some(photo.bytes))
                .unwrap_or(first);
            Some(Relinked {
                id: photo.id.clone(),
                new_path: best.1.clone(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::PhotoInfo;
    use std::fs;

    fn record(id: &str, name: &str, bytes: u64) -> PhotoRecord {
        PhotoRecord {
            id: id.into(),
            source: PhotoSource::File {
                path: format!("/gone/{name}"),
            },
            file_name: name.into(),
            bytes,
            modified: 0,
            width: 10,
            height: 10,
            taken: None,
            info: PhotoInfo::default(),
            favourite: false,
        }
    }

    fn put(dir: &Path, rel: &str, content: &[u8]) -> String {
        let path = rel
            .split('/')
            .fold(dir.to_path_buf(), |p, part| p.join(part));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn two_of_three_are_found_in_a_subfolder() {
        let d = tempfile::tempdir().unwrap();
        let a = put(d.path(), "trip/day1/a.jpg", b"aa");
        let b = put(d.path(), "trip/b.jpg", b"bbb");
        let missing = [
            record("a", "a.jpg", 2),
            record("b", "b.jpg", 3),
            record("c", "c.jpg", 4),
        ];
        let found = find_photos(&missing, d.path());
        assert_eq!(
            found,
            [
                Relinked {
                    id: "a".into(),
                    new_path: a
                },
                Relinked {
                    id: "b".into(),
                    new_path: b
                },
            ]
        );
    }

    #[test]
    fn with_two_candidates_the_same_size_wins() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "a/x.jpg", b"short");
        let right = put(d.path(), "z/x.jpg", b"exactly this");
        let found = find_photos(&[record("x", "x.jpg", 12)], d.path());
        assert_eq!(found[0].new_path, right);
    }

    #[test]
    fn with_no_size_match_the_first_by_path_is_used() {
        let d = tempfile::tempdir().unwrap();
        let first = put(d.path(), "a/x.jpg", b"one");
        put(d.path(), "b/x.jpg", b"two!");
        let found = find_photos(&[record("x", "x.jpg", 99)], d.path());
        assert_eq!(found[0].new_path, first);
    }

    #[test]
    fn no_match_leaves_the_photo_out() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "other.jpg", b"x");
        assert!(find_photos(&[record("x", "x.jpg", 1)], d.path()).is_empty());
    }

    #[test]
    fn pasted_pictures_are_skipped() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "Pasted picture.png", b"x");
        let mut p = record("p", "Pasted picture.png", 1);
        p.source = PhotoSource::Pasted { id: "q".into() };
        assert!(find_photos(&[p], d.path()).is_empty());
    }
}
