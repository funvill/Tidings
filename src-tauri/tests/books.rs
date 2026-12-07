//! The book and photo functions behind the commands, on a temporary folder.

use std::fs;
use std::path::PathBuf;

use tidings_core::appdata::load_settings_in;
use tidings_core::bookfile::BookFile;
use tidings_core::fixtures::write_test_photos;
use tidings_core::import::{PhotoSource, read_photo};
use tidings_lib::books::{
    add_pasted_png, add_photos, add_photos_with, book_current, check_missing, close_book,
    find_photos, find_photos_with, new_book, open_book, read_info_again, set_favourite_many,
};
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
        new_book(
            &self.state,
            &self.data(),
            &self.book("b.tidings"),
            "{}",
            true,
        )
        .unwrap();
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

#[test]
fn two_adds_of_the_same_photo_that_overlap_leave_it_in_the_library_once() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    let inner = std::cell::RefCell::new(None);
    let outer = add_photos_with(&rig.state, &paths, &|| {
        *inner.borrow_mut() = Some(add_photos(&rig.state, &paths).unwrap());
    })
    .unwrap();
    let inner = inner.into_inner().unwrap();
    assert_eq!(inner.added.len(), 1);
    assert!(outer.added.is_empty());
    assert_eq!(outer.already, [inner.added[0].id.clone()]);
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(opened.photos.len(), 1);
}

#[test]
fn a_failed_open_leaves_the_open_book_open() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    let bad = open_book(&rig.state, &rig.data(), &rig.book("nothing.tidings"));
    assert!(bad.is_err());
    let not_a_book = rig.book("text.tidings");
    fs::write(&not_a_book, b"not a book at all").unwrap();
    assert!(open_book(&rig.state, &rig.data(), &not_a_book).is_err());
    assert_eq!(add_photos(&rig.state, &paths).unwrap().added.len(), 1);
}

#[test]
fn a_failed_new_book_leaves_the_open_book_open() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    let nowhere = rig.dir.path().join("no-such-folder").join("x.tidings");
    assert!(new_book(&rig.state, &rig.data(), &nowhere, "{}", true).is_err());
    assert_eq!(add_photos(&rig.state, &paths).unwrap().added.len(), 1);
}

#[test]
fn opening_a_different_book_swaps_it_in() {
    let rig = Rig::new();
    rig.start();
    new_book(
        &rig.state,
        &rig.data(),
        &rig.book("second.tidings"),
        r#"{"n":2}"#,
        true,
    )
    .unwrap();
    // The first was closed by the swap, so it can be opened again.
    let first = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(first.doc_json, "{}");
}

#[test]
fn a_new_book_replaces_an_existing_file_that_is_not_open() {
    let rig = Rig::new();
    let old = rig.book("old.tidings");
    new_book(&rig.state, &rig.data(), &old, r#"{"old":true}"#, true).unwrap();
    close_book(&rig.state);
    rig.start();
    new_book(&rig.state, &rig.data(), &old, r#"{"new":true}"#, true).unwrap();
    close_book(&rig.state);
    let again = open_book(&rig.state, &rig.data(), &old).unwrap();
    assert_eq!(again.doc_json, r#"{"new":true}"#);
    assert!(!rig.dir.path().join("old.tidings.new").exists());
}

#[test]
fn a_new_book_cannot_replace_the_book_that_is_open() {
    let rig = Rig::new();
    rig.start();
    let problem =
        new_book(&rig.state, &rig.data(), &rig.book("b.tidings"), "{}", true).unwrap_err();
    assert_eq!(problem.kind, "Io");
    assert!(problem.detail.contains("is open"), "{}", problem.detail);
    assert_eq!(
        add_photos(&rig.state, &rig.photos(1)).unwrap().added.len(),
        1
    );
}

#[test]
fn reading_info_again_leaves_a_missing_photo_as_it_was() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(2);
    let sidecar = paths[0].with_file_name("photo-01.jpg.xmp");
    fs::write(
        &sidecar,
        r#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Kept</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>"#,
    )
    .unwrap();
    let mut added = add_photos(&rig.state, &paths).unwrap().added;
    let kept = added.remove(0);
    assert_eq!(kept.info.title, "Kept");
    // The photo and its sidecar are both gone: there is nothing to read.
    fs::remove_file(&paths[0]).unwrap();
    fs::remove_file(&sidecar).unwrap();
    let again = read_info_again(&rig.state, &[kept.id.clone(), added[0].id.clone()]).unwrap();
    assert_eq!(again.len(), 2);
    assert_eq!(again[0], kept);
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(opened.photos[0], kept);
}

#[test]
fn a_book_file_updates_several_photos_all_or_none() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("f.tidings");
    let photos = write_test_photos(dir.path(), 2).unwrap();
    let mut file = BookFile::create(&path, "{}").unwrap();
    let mut records: Vec<_> = photos.iter().map(|p| read_photo(p).unwrap()).collect();
    file.add_photos(&records).unwrap();
    for r in &mut records {
        r.info.title = "T".into();
    }
    file.update_photos(&records).unwrap();
    assert!(file.photos().unwrap().iter().all(|p| p.info.title == "T"));
    // One unknown id fails the whole batch.
    records[1].id = "nope".into();
    records[0].info.title = "U".into();
    assert!(file.update_photos(&records).is_err());
    assert_eq!(file.photos().unwrap()[0].info.title, "T");
}

#[test]
fn a_pasted_picture_and_its_photo_are_written_together_or_not_at_all() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("f.tidings");
    let mut file = BookFile::create(&path, "{}").unwrap();
    let mut record = read_photo(&write_test_photos(dir.path(), 1).unwrap()[0]).unwrap();
    record.source = PhotoSource::Pasted {
        id: "blob-1".into(),
    };
    file.add_pasted_photo(b"png", &record).unwrap();
    assert_eq!(file.pasted("blob-1").unwrap(), b"png");
    assert_eq!(file.photos().unwrap().len(), 1);
    // The same photo id twice fails, and the second blob is not kept.
    record.source = PhotoSource::Pasted {
        id: "blob-2".into(),
    };
    assert!(file.add_pasted_photo(b"png2", &record).is_err());
    assert!(file.pasted("blob-2").is_err());
}

#[test]
fn a_replaced_books_stale_journal_is_removed_with_it() {
    let rig = Rig::new();
    let old = rig.book("old.tidings");
    new_book(&rig.state, &rig.data(), &old, "{}", true).unwrap();
    close_book(&rig.state);
    let journal = rig.dir.path().join("old.tidings-journal");
    fs::write(&journal, b"left by a crash").unwrap();
    new_book(&rig.state, &rig.data(), &old, r#"{"new":true}"#, true).unwrap();
    assert!(!journal.exists());
    close_book(&rig.state);
    assert_eq!(
        open_book(&rig.state, &rig.data(), &old).unwrap().doc_json,
        r#"{"new":true}"#
    );
}

#[test]
fn replacing_a_book_never_touches_a_file_the_person_named_dot_new() {
    let rig = Rig::new();
    let old = rig.book("old.tidings");
    new_book(&rig.state, &rig.data(), &old, "{}", true).unwrap();
    close_book(&rig.state);
    let theirs = rig.dir.path().join("old.tidings.new");
    fs::write(&theirs, b"my own notes").unwrap();
    new_book(&rig.state, &rig.data(), &old, "{}", true).unwrap();
    assert_eq!(fs::read(&theirs).unwrap(), b"my own notes");
}

#[test]
fn the_current_book_is_known_after_a_failed_open_of_another() {
    let rig = Rig::new();
    assert_eq!(book_current(&rig.state), None);
    rig.start();
    let here = book_current(&rig.state).unwrap();
    assert!(here.to_lowercase().ends_with("b.tidings"));
    assert!(open_book(&rig.state, &rig.data(), &rig.book("nothing.tidings")).is_err());
    assert_eq!(book_current(&rig.state), Some(here));
    close_book(&rig.state);
    assert_eq!(book_current(&rig.state), None);
}

#[test]
fn a_file_that_cannot_be_read_gives_no_info_rather_than_empty_info() {
    let rig = Rig::new();
    let gone = rig.dir.path().join("gone.jpg");
    assert!(tidings_core::import::try_read_info(&gone).is_none());
    let there = rig.photos(1).remove(0);
    assert!(tidings_core::import::try_read_info(&there).is_some());
}

#[test]
fn a_new_book_without_overwrite_refuses_an_existing_file_and_leaves_it() {
    let rig = Rig::new();
    let old = rig.book("old.tidings");
    new_book(&rig.state, &rig.data(), &old, r#"{"old":true}"#, false).unwrap();
    close_book(&rig.state);
    let problem = new_book(&rig.state, &rig.data(), &old, r#"{"new":true}"#, false).unwrap_err();
    assert_eq!(problem.kind, "Io");
    assert!(problem.detail.contains("already"), "{}", problem.detail);
    assert_eq!(book_current(&rig.state), None);
    let again = open_book(&rig.state, &rig.data(), &old).unwrap();
    assert_eq!(again.doc_json, r#"{"old":true}"#);
}

#[test]
fn set_favourite_many_stars_every_photo_named_and_keeps_it() {
    let rig = Rig::new();
    rig.start();
    let added = add_photos(&rig.state, &rig.photos(3)).unwrap().added;
    let ids: Vec<String> = added.iter().take(2).map(|p| p.id.clone()).collect();
    set_favourite_many(&rig.state, &ids, true).unwrap();
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    let starred: Vec<bool> = added
        .iter()
        .map(|a| {
            opened
                .photos
                .iter()
                .find(|p| p.id == a.id)
                .unwrap()
                .favourite
        })
        .collect();
    assert_eq!(starred, [true, true, false]);
}

#[test]
fn set_favourite_many_with_an_unknown_id_changes_nothing() {
    let rig = Rig::new();
    rig.start();
    let added = add_photos(&rig.state, &rig.photos(1)).unwrap().added;
    let ids = vec![added[0].id.clone(), "nope".to_string()];
    let problem = set_favourite_many(&rig.state, &ids, true).unwrap_err();
    assert_eq!(problem.kind, "NoSuchPhoto");
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert!(!opened.photos[0].favourite);
}

/// Moves `paths` into a subfolder of the rig and returns their new places.
fn move_into(rig: &Rig, sub: &str, paths: &[PathBuf]) -> Vec<PathBuf> {
    let folder = rig.dir.path().join("moved").join(sub);
    fs::create_dir_all(&folder).unwrap();
    paths
        .iter()
        .map(|p| {
            let to = folder.join(p.file_name().unwrap());
            fs::rename(p, &to).unwrap();
            to
        })
        .collect()
}

#[test]
fn check_missing_lists_the_photos_whose_file_is_gone() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(3);
    let added = add_photos(&rig.state, &paths).unwrap().added;
    assert!(check_missing(&rig.state).unwrap().is_empty());
    fs::remove_file(&paths[1]).unwrap();
    assert_eq!(check_missing(&rig.state).unwrap(), [added[1].id.clone()]);
}

#[test]
fn a_pasted_picture_is_never_missing() {
    let rig = Rig::new();
    rig.start();
    let png = {
        let mut out = Vec::new();
        image::DynamicImage::new_rgb8(4, 4)
            .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    };
    add_pasted_png(&rig.state, &png).unwrap();
    assert!(check_missing(&rig.state).unwrap().is_empty());
    let found = find_photos(&rig.state, rig.dir.path()).unwrap();
    assert_eq!((found.relinked.len(), found.still_missing), (0, 0));
}

#[test]
fn finding_relinks_what_is_in_the_folder_and_saves_it() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(3);
    let added = add_photos(&rig.state, &paths).unwrap().added;
    set_favourite_many(&rig.state, &[added[0].id.clone()], true).unwrap();
    let moved = move_into(&rig, "deep", &paths[..2]);
    fs::remove_file(&paths[2]).unwrap();

    let found = find_photos(&rig.state, &rig.dir.path().join("moved")).unwrap();
    assert_eq!(found.still_missing, 1);
    let mut relinked = found.relinked.clone();
    relinked.sort_by_key(|p| p.file_name.clone());
    let ids: Vec<&str> = relinked.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, [added[0].id.as_str(), added[1].id.as_str()]);
    assert_eq!(relinked[0].path(), moved[0].to_string_lossy());
    // Kept: the id, the star and the size; new: the path.
    assert!(relinked[0].favourite);
    assert_eq!(relinked[0].bytes, added[0].bytes);
    assert_eq!(check_missing(&rig.state).unwrap(), [added[2].id.clone()]);

    // Saved in the book file.
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert_eq!(opened.missing, [added[2].id.clone()]);
    assert_eq!(opened.photos[1].path(), moved[1].to_string_lossy());
    assert!(opened.photos[0].favourite);
}

#[test]
fn a_changed_file_is_read_again_for_its_size() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(2);
    let added = add_photos(&rig.state, &paths).unwrap().added;
    // Photo 2 is 600 by 900; the file that turns up under its name is 900 by 600.
    fs::remove_file(&paths[1]).unwrap();
    let other = write_test_photos(&rig.dir.path().join("other"), 1).unwrap();
    let folder = rig.dir.path().join("moved");
    fs::create_dir_all(&folder).unwrap();
    fs::copy(&other[0], folder.join("photo-02.jpg")).unwrap();

    let found = find_photos(&rig.state, &folder).unwrap();
    let r = &found.relinked[0];
    assert_eq!(r.id, added[1].id);
    assert_eq!((r.width, r.height), (900, 600));
    assert_ne!(r.bytes, added[1].bytes);
}

#[test]
fn finding_with_nothing_there_changes_nothing() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    add_photos(&rig.state, &paths).unwrap();
    fs::remove_file(&paths[0]).unwrap();
    let empty = rig.dir.path().join("empty");
    fs::create_dir_all(&empty).unwrap();
    let found = find_photos(&rig.state, &empty).unwrap();
    assert_eq!((found.relinked.len(), found.still_missing), (0, 1));
}

#[test]
fn finding_with_no_book_open_is_a_problem() {
    let rig = Rig::new();
    assert_eq!(
        find_photos(&rig.state, rig.dir.path()).unwrap_err().kind,
        "NoBookOpen"
    );
    assert_eq!(check_missing(&rig.state).unwrap_err().kind, "NoBookOpen");
}

#[test]
fn a_file_another_photo_of_the_library_uses_is_not_taken() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(2);
    add_photos(&rig.state, &paths[1..]).unwrap();
    // A different picture under the same name, in the library already.
    let other = write_test_photos(&rig.dir.path().join("other"), 2).unwrap();
    add_photos(&rig.state, &other[1..]).unwrap();
    fs::remove_file(&paths[1]).unwrap();

    let found = find_photos(&rig.state, &rig.dir.path().join("other")).unwrap();
    assert_eq!((found.relinked.len(), found.still_missing), (0, 1));
}

#[test]
fn two_missing_photos_with_one_file_relink_one() {
    let rig = Rig::new();
    rig.start();
    let a = rig.photos(1);
    // The same name and size in another place: two photos, both then lost.
    let copy_dir = rig.dir.path().join("copy");
    fs::create_dir_all(&copy_dir).unwrap();
    let copy = copy_dir.join("photo-01.jpg");
    fs::copy(&a[0], &copy).unwrap();
    add_photos(&rig.state, &[a[0].clone(), copy.clone()]).unwrap();
    fs::remove_file(&a[0]).unwrap();
    fs::remove_file(&copy).unwrap();
    let folder = rig.dir.path().join("moved");
    fs::create_dir_all(&folder).unwrap();
    write_test_photos(&folder, 1).unwrap();

    let found = find_photos(&rig.state, &folder).unwrap();
    assert_eq!((found.relinked.len(), found.still_missing), (1, 1));
}

#[test]
fn a_star_given_while_the_folder_was_read_survives_the_relink() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(1);
    let added = add_photos(&rig.state, &paths).unwrap().added;
    set_favourite_many(&rig.state, &[added[0].id.clone()], true).unwrap();
    move_into(&rig, "m", &paths);
    let id = added[0].id.clone();

    // While the walk is over, the person un-stars the photo.
    let found = find_photos_with(&rig.state, &rig.dir.path().join("moved").join("m"), &|| {
        set_favourite_many(&rig.state, std::slice::from_ref(&id), false).unwrap();
    })
    .unwrap();
    assert_eq!(found.relinked.len(), 1);
    assert!(!found.relinked[0].favourite);
    close_book(&rig.state);
    let opened = open_book(&rig.state, &rig.data(), &rig.book("b.tidings")).unwrap();
    assert!(!opened.photos[0].favourite);
    assert!(opened.missing.is_empty());
}

#[test]
fn what_is_found_comes_back_in_a_fixed_order() {
    let rig = Rig::new();
    rig.start();
    let paths = rig.photos(5);
    add_photos(&rig.state, &paths).unwrap();
    let moved = move_into(&rig, "m", &paths);
    assert_eq!(moved.len(), 5);
    let found = find_photos(&rig.state, &rig.dir.path().join("moved").join("m")).unwrap();
    let names: Vec<&str> = found
        .relinked
        .iter()
        .map(|p| p.file_name.as_str())
        .collect();
    assert_eq!(
        names,
        [
            "photo-01.jpg",
            "photo-02.jpg",
            "photo-03.jpg",
            "photo-04.jpg",
            "photo-05.jpg"
        ]
    );
}
