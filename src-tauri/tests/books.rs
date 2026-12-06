//! The book and photo functions behind the commands, on a temporary folder.

use std::fs;
use std::path::{Path, PathBuf};

use tidings_core::appdata::load_settings_in;
use tidings_core::fixtures::write_test_photos;
use tidings_lib::books::{add_pasted_png, add_photos, close_book, new_book, open_book};
use tidings_lib::state::AppState;

struct Rig {
    dir: tempfile::TempDir,
    state: AppState,
}

impl Rig {
    fn new() -> Rig {
        Rig {
            dir: tempfile::tempdir().unwrap(),
            state: AppState::default(),
        }
    }
    fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }
    fn book(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }
    fn photos(&self, n: usize) -> Vec<PathBuf> {
        write_test_photos(&self.dir.path().join("photos"), n).unwrap()
    }
    fn start(&self) {
        new_book(&self.state, &self.data(), &self.book("b.tidings"), "{}").unwrap();
    }
}

#[test]
fn adding_two_pictures_a_raw_and_a_text_file_adds_two_and_refuses_two() {
    let rig = Rig::new();
    rig.start();
    let mut paths = rig.photos(2);
    let raw = rig.dir.path().join("photos").join("IMG_1.cr2");
    let txt = rig.dir.path().join("photos").join("notes.txt");
    fs::write(&raw, b"raw").unwrap();
    fs::write(&txt, b"hello").unwrap();
    paths.push(raw);
    paths.push(txt);

    let result = add_photos(&rig.state, &paths).unwrap();
    assert_eq!(result.added.len(), 2);
    assert!(result.already.is_empty());
    let refused: Vec<(&str, &str)> = result
        .refused
        .iter()
        .map(|r| (r.name.as_str(), r.reason.as_str()))
        .collect();
    assert_eq!(
        refused,
        [
            ("IMG_1.cr2", "Tidings can't use RAW files or videos"),
            ("notes.txt", "This is not a picture"),
        ]
    );
}

#[test]
fn adding_the_same_path_again_reports_it_as_already_there() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    let first = add_photos(&rig.state, &paths).unwrap();
    let again = add_photos(&rig.state, &paths).unwrap();
    assert!(again.added.is_empty());
    assert_eq!(again.already, [first.added[0].id.clone()]);
    let opened = {
        close_book(&rig.state);
        open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap()
    };
    assert_eq!(opened.photos.len(), 1);
}

#[test]
fn the_same_picture_twice_in_one_drop_is_added_once() {
    let rig = Rig::new();
    rig.start();
    let p = rig.photos(1).remove(0);
    let result = add_photos(&rig.state, &[p.clone(), p]).unwrap();
    assert_eq!(result.added.len(), 1);
    assert!(result.already.is_empty());
}

#[test]
fn a_folder_is_expanded_to_its_pictures() {
    let rig = Rig::new();
    rig.start();
    rig.photos(3);
    let folder = rig.dir.path().join("photos");
    let result = add_photos(&rig.state, &[folder]).unwrap();
    assert_eq!(result.added.len(), 3);
}

#[test]
fn adding_with_no_book_open_is_a_problem_not_a_panic() {
    let rig = Rig::new();
    let paths = rig.photos(1);
    let problem = add_photos(&rig.state, &paths).unwrap_err();
    assert_eq!(problem.kind, "NoBookOpen");
}

#[test]
fn opening_a_book_whose_photo_was_deleted_lists_it_as_missing() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(2);
    let added = add_photos(&rig.state, &paths).unwrap().added;
    close_book(&rig.state);
    fs::remove_file(&paths[1]).unwrap();

    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(opened.photos.len(), 2);
    assert_eq!(opened.missing, [added[1].id.clone()]);
    assert_eq!(opened.doc_json, "{}");
}

#[test]
fn opening_a_second_book_closes_the_first() {
    let rig = Rig::new();
    rig.start();
    // The first is still open, so a book of the same path would be Busy
    // unless it was closed first.
    let again = open_book(&rig.state, &rig.data(), &rig.book("b.tidings"));
    assert!(again.is_ok());
}

#[test]
fn opening_and_making_books_notes_them_as_recent() {
    let rig = Rig::new();
    rig.start();
    open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    let recent = load_settings_in(&rig.data()).recent_books;
    assert_eq!(recent.len(), 1);
}

#[cfg(windows)]
#[test]
fn the_same_book_in_another_letter_case_is_one_recent_entry() {
    let rig = Rig::new();
    rig.start();
    open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    open_book(&rig.state, &rig.data(), &rig.book("B.TIDINGS")).unwrap();
    assert_eq!(load_settings_in(&rig.data()).recent_books.len(), 1);
}

#[test]
fn a_pasted_picture_is_kept_in_the_book_and_survives_a_reopen() {
    let rig = Rig::new();
    rig.start();
    let mut png = Vec::new();
    image::DynamicImage::new_rgb8(4, 3)
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .unwrap();
    let record = add_pasted_png(&rig.state, &png).unwrap();
    assert_eq!(record.file_name, "Pasted picture.png");
    assert_eq!((record.width, record.height), (4, 3));
    assert_eq!(record.taken, None);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(opened.photos, [record]);
    assert!(opened.missing.is_empty());
}

#[allow(dead_code)]
fn unused(_: &Path) {}
