//! Finding photos again after they moved: matching the missing ones to
//! files under a folder by name, then by size. Nothing here changes, moves
//! or writes beside a photo.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::import::{PhotoRecord, PhotoSource, expand};

/// A missing photo and where it was found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Relinked {
    pub id: String,
    pub new_path: String,
}

/// A file name as the file system compares it: case-folded on Windows and
/// macOS, which are case-insensitive by default, exact elsewhere.
fn fold_name(name: &str) -> String {
    if cfg!(any(windows, target_os = "macos")) {
        name.to_lowercase()
    } else {
        name.to_string()
    }
}

/// A path as the book compares paths (see `same_file`).
fn path_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_lowercase()
    } else {
        path.to_string()
    }
}

/// For each missing photo, looks under `folder` (and its subfolders) for a
/// file with the same name. A file is used for at most one photo, and never
/// when it is one of `in_use` (the paths other photos in the library hold).
///
/// Two passes, so an exact match is never lost to a guess: first a file with
/// the same size in bytes (the first by path); then, for what is left, a file
/// of another size, but only when it is the one file left under that name,
/// since with several there is no telling which is the photo. Pasted pictures
/// are never looked for. A photo with no match is left out; the rest come
/// back in the order given.
pub fn find_photos(missing: &[PhotoRecord], folder: &Path, in_use: &[&str]) -> Vec<Relinked> {
    let wanted: Vec<&PhotoRecord> = missing
        .iter()
        .filter(|p| matches!(p.source, PhotoSource::File { .. }))
        .collect();
    if wanted.is_empty() {
        return Vec::new();
    }
    // Every picture under the folder, by name; sizes are read only for the
    // names that are looked for.
    let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
    for path in expand(&[folder.to_path_buf()]) {
        if let Some(name) = path.file_name() {
            by_name
                .entry(fold_name(&name.to_string_lossy()))
                .or_default()
                .push(path.to_string_lossy().into_owned());
        }
    }
    let mut claimed: HashSet<String> = in_use.iter().map(|p| path_key(p)).collect();
    let mut chosen: HashMap<&str, String> = HashMap::new();

    // Pass one: the same size.
    for photo in &wanted {
        let Some(candidates) = by_name.get(&fold_name(&photo.file_name)) else {
            continue;
        };
        let hit = candidates.iter().find(|c| {
            !claimed.contains(&path_key(c))
                && std::fs::metadata(c).is_ok_and(|m| m.len() == photo.bytes)
        });
        if let Some(hit) = hit {
            claimed.insert(path_key(hit));
            chosen.insert(photo.id.as_str(), hit.clone());
        }
    }
    // Pass two: the name alone, when there is no doubt.
    for photo in &wanted {
        if chosen.contains_key(photo.id.as_str()) {
            continue;
        }
        let Some(candidates) = by_name.get(&fold_name(&photo.file_name)) else {
            continue;
        };
        let mut free = candidates
            .iter()
            .filter(|c| !claimed.contains(&path_key(c)));
        if let (Some(only), None) = (free.next(), free.next()) {
            claimed.insert(path_key(only));
            chosen.insert(photo.id.as_str(), only.clone());
        }
    }
    wanted
        .iter()
        .filter_map(|p| {
            chosen.remove(p.id.as_str()).map(|new_path| Relinked {
                id: p.id.clone(),
                new_path,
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
        let found = find_photos(&missing, d.path(), &[]);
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
        let found = find_photos(&[record("x", "x.jpg", 12)], d.path(), &[]);
        assert_eq!(found[0].new_path, right);
    }

    #[test]
    fn a_single_candidate_of_another_size_is_taken() {
        let d = tempfile::tempdir().unwrap();
        let only = put(d.path(), "a/x.jpg", b"one");
        let found = find_photos(&[record("x", "x.jpg", 99)], d.path(), &[]);
        assert_eq!(found[0].new_path, only);
    }

    #[test]
    fn several_candidates_none_of_the_size_leave_the_photo_missing() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "a/x.jpg", b"one");
        put(d.path(), "b/x.jpg", b"two!");
        assert!(find_photos(&[record("x", "x.jpg", 99)], d.path(), &[]).is_empty());
    }

    #[test]
    fn two_missing_photos_with_one_file_relink_only_one() {
        let d = tempfile::tempdir().unwrap();
        let file = put(d.path(), "x.jpg", b"abc");
        let missing = [record("first", "x.jpg", 3), record("second", "x.jpg", 3)];
        let found = find_photos(&missing, d.path(), &[]);
        assert_eq!(
            found,
            [Relinked {
                id: "first".into(),
                new_path: file
            }]
        );
    }

    #[test]
    fn a_same_size_match_beats_a_name_only_claim_on_the_same_file() {
        let d = tempfile::tempdir().unwrap();
        let file = put(d.path(), "x.jpg", b"abc");
        // The first photo would take the file by name alone; the second is the exact match.
        let missing = [record("wrong", "x.jpg", 99), record("right", "x.jpg", 3)];
        let found = find_photos(&missing, d.path(), &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(
            (found[0].id.as_str(), found[0].new_path.as_str()),
            ("right", file.as_str())
        );
    }

    #[test]
    fn a_file_another_photo_already_uses_is_not_taken() {
        let d = tempfile::tempdir().unwrap();
        let used = put(d.path(), "x.jpg", b"abc");
        assert!(find_photos(&[record("x", "x.jpg", 3)], d.path(), &[used.as_str()]).is_empty());
    }

    #[test]
    fn a_used_file_is_skipped_for_the_next_candidate() {
        let d = tempfile::tempdir().unwrap();
        let used = put(d.path(), "a/x.jpg", b"abc");
        let free = put(d.path(), "b/x.jpg", b"abc");
        let found = find_photos(&[record("x", "x.jpg", 3)], d.path(), &[used.as_str()]);
        assert_eq!(found[0].new_path, free);
    }

    #[test]
    fn no_match_leaves_the_photo_out() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "other.jpg", b"x");
        assert!(find_photos(&[record("x", "x.jpg", 1)], d.path(), &[]).is_empty());
    }

    #[test]
    fn pasted_pictures_are_skipped() {
        let d = tempfile::tempdir().unwrap();
        put(d.path(), "Pasted picture.png", b"x");
        let mut p = record("p", "Pasted picture.png", 1);
        p.source = PhotoSource::Pasted { id: "q".into() };
        assert!(find_photos(&[p], d.path(), &[]).is_empty());
    }
}
