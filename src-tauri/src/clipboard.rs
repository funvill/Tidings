//! `photos_paste`: what is on the clipboard becomes photos. A list of files
//! wins over a picture, which wins over text naming picture files.

use std::path::PathBuf;

use tidings_core::api::{AddResult, Problem};
use tidings_core::import::classify;

use crate::books::{add_pasted_png, add_photos};
use crate::state::AppState;

/// A picture from the clipboard: 8-bit RGBA, row after row.
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// What a paste will do.
#[derive(Debug, PartialEq)]
pub enum Plan {
    /// Add these files (they may still be refused one by one).
    Files(Vec<PathBuf>),
    /// Keep the clipboard's picture inside the book.
    Picture,
    /// Nothing usable.
    Nothing,
}

/// Decides from what the clipboard holds. Each reader is asked only if the
/// ones before it found nothing, so a copied file does not also cost a
/// picture decode.
pub fn plan(
    files: impl FnOnce() -> Vec<PathBuf>,
    has_picture: impl FnOnce() -> bool,
    text: impl FnOnce() -> Option<String>,
) -> Plan {
    let listed = files();
    if !listed.is_empty() {
        return Plan::Files(listed);
    }
    if has_picture() {
        return Plan::Picture;
    }
    let named = text().map(|t| paths_in_text(&t)).unwrap_or_default();
    if named.is_empty() {
        Plan::Nothing
    } else {
        Plan::Files(named)
    }
}

/// Text that names picture files, one to a line, as the files that exist.
/// Quotes around a path (as "Copy as path" adds) are dropped.
pub fn paths_in_text(text: &str) -> Vec<PathBuf> {
    text.lines()
        .map(|line| line.trim().trim_matches('"').trim())
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file() && classify(p).is_ok())
        .collect()
}

/// Pictures over this many pixels are refused: a copy in memory is four
/// bytes a pixel, and two or three are alive while it is encoded.
const MAX_PIXELS: u64 = 100_000_000;

/// The picture as PNG. Takes the picture, so its pixels are not copied.
pub fn encode_png(picture: Picture) -> Result<Vec<u8>, Problem> {
    if u64::from(picture.width) * u64::from(picture.height) > MAX_PIXELS {
        return Err(Problem::other(
            "The picture on the clipboard is too large (over 100 megapixels)",
        ));
    }
    let image = image::RgbaImage::from_raw(picture.width, picture.height, picture.rgba)
        .ok_or_else(|| Problem::other("The clipboard's picture is damaged"))?;
    let mut png = Vec::new();
    image
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .map_err(Problem::other)?;
    Ok(png)
}

fn read_files() -> Vec<PathBuf> {
    arboard::Clipboard::new()
        .and_then(|mut c| c.get().file_list())
        .unwrap_or_default()
}

fn read_picture() -> Option<Picture> {
    let image = arboard::Clipboard::new().ok()?.get_image().ok()?;
    Some(Picture {
        width: u32::try_from(image.width).ok()?,
        height: u32::try_from(image.height).ok()?,
        rgba: image.bytes.into_owned(),
    })
}

fn read_text() -> Option<String> {
    arboard::Clipboard::new().ok()?.get_text().ok()
}

/// `paste` from the three readers, so a test can say what is on the clipboard.
pub fn paste_with(
    state: &AppState,
    files: impl FnOnce() -> Vec<PathBuf>,
    picture: impl FnOnce() -> Option<Picture>,
    text: impl FnOnce() -> Option<String>,
) -> Result<AddResult, Problem> {
    let mut held = None;
    let what = plan(
        files,
        || {
            held = picture();
            held.is_some()
        },
        text,
    );
    match what {
        Plan::Files(paths) => add_photos(state, &paths),
        Plan::Picture => {
            let picture = held.ok_or_else(Problem::nothing_to_paste)?;
            let record = add_pasted_png(state, &encode_png(picture)?)?;
            Ok(AddResult {
                added: vec![record],
                ..AddResult::default()
            })
        }
        Plan::Nothing => Err(Problem::nothing_to_paste()),
    }
}

/// Adds what the system clipboard holds: copied files, else a picture (kept
/// inside the book as PNG), else the picture files its text names. Blocks
/// while it reads, so callers run it off the UI thread.
pub fn paste(state: &AppState) -> Result<AddResult, Problem> {
    paste_with(state, read_files, read_picture, read_text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::books::new_book;
    use std::path::Path;
    use tidings_core::fixtures::write_test_photos;

    fn files(list: &[&str]) -> impl FnOnce() -> Vec<PathBuf> {
        let list: Vec<PathBuf> = list.iter().map(PathBuf::from).collect();
        move || list
    }

    #[test]
    fn a_file_list_wins_over_a_picture_and_text() {
        let got = plan(files(&["a.jpg"]), || true, || Some("b.jpg".into()));
        assert_eq!(got, Plan::Files(vec![PathBuf::from("a.jpg")]));
    }

    #[test]
    fn a_picture_wins_over_text() {
        let got = plan(files(&[]), || true, || Some("hello".into()));
        assert_eq!(got, Plan::Picture);
    }

    #[test]
    fn text_that_is_not_a_path_is_nothing_to_paste() {
        assert_eq!(
            plan(files(&[]), || false, || Some("hello".into())),
            Plan::Nothing
        );
        assert_eq!(plan(files(&[]), || false, || None), Plan::Nothing);
    }

    #[test]
    fn the_readers_after_a_hit_are_not_asked() {
        let got = plan(
            files(&["a.jpg"]),
            || panic!("the picture was read"),
            || panic!("the text was read"),
        );
        assert!(matches!(got, Plan::Files(_)));
    }

    #[test]
    fn text_of_two_lines_keeps_only_the_one_that_is_an_existing_picture() {
        let dir = tempfile::tempdir().unwrap();
        let photo = write_test_photos(dir.path(), 1).unwrap().remove(0);
        let text = format!("hello\r\n\"{}\"\r\n", photo.display());
        assert_eq!(paths_in_text(&text), std::slice::from_ref(&photo));
        let got = plan(files(&[]), || false, move || Some(text));
        assert_eq!(got, Plan::Files(vec![photo]));
    }

    #[test]
    fn a_line_naming_a_missing_file_or_a_non_picture_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("note.txt");
        std::fs::write(&note, "x").unwrap();
        let missing = dir.path().join("gone.jpg");
        let text = format!("{}\n{}", note.display(), missing.display());
        assert!(paths_in_text(&text).is_empty());
    }

    #[test]
    fn a_picture_encodes_to_png_of_its_size() {
        let picture = Picture {
            width: 2,
            height: 1,
            rgba: vec![255, 0, 0, 255, 0, 255, 0, 255],
        };
        let png = encode_png(picture).unwrap();
        assert_eq!(&png[..4], b"\x89PNG");
        let back = image::load_from_memory(&png).unwrap();
        assert_eq!((back.width(), back.height()), (2, 1));
    }

    #[test]
    fn a_picture_with_the_wrong_amount_of_pixels_is_a_problem() {
        let picture = Picture {
            width: 2,
            height: 2,
            rgba: vec![0; 3],
        };
        assert!(encode_png(picture).is_err());
    }

    #[test]
    fn a_picture_over_a_hundred_megapixels_is_refused_plainly() {
        let picture = Picture {
            width: 10_001,
            height: 10_001,
            rgba: Vec::new(),
        };
        let problem = encode_png(picture).unwrap_err();
        assert_eq!(problem.kind, "Other");
        assert!(problem.detail.contains("too large"), "{}", problem.detail);
    }

    fn open_book_in(dir: &Path) -> AppState {
        let state = AppState::default();
        new_book(
            &state,
            &dir.join("data"),
            &dir.join("b.tidings"),
            "{}",
            false,
        )
        .unwrap();
        state
    }

    #[test]
    fn pasting_the_text_hello_is_nothing_to_paste() {
        let dir = tempfile::tempdir().unwrap();
        let state = open_book_in(dir.path());
        let problem = paste_with(&state, Vec::new, || None, || Some("hello".into())).unwrap_err();
        assert_eq!(problem.kind, "NothingToPaste");
    }

    #[test]
    fn pasting_two_lines_where_one_is_a_picture_adds_one() {
        let dir = tempfile::tempdir().unwrap();
        let state = open_book_in(dir.path());
        let photo = write_test_photos(&dir.path().join("p"), 1)
            .unwrap()
            .remove(0);
        let text = format!("hello\n{}\n", photo.display());
        let result = paste_with(&state, Vec::new, || None, move || Some(text)).unwrap();
        assert_eq!(result.added.len(), 1);
        assert!(result.refused.is_empty());
    }

    #[test]
    fn pasting_a_picture_stores_it_as_png_in_the_book() {
        let dir = tempfile::tempdir().unwrap();
        let state = open_book_in(dir.path());
        let picture = Picture {
            width: 2,
            height: 1,
            rgba: vec![0; 8],
        };
        let result = paste_with(&state, Vec::new, move || Some(picture), || None).unwrap();
        assert_eq!(result.added[0].file_name, "Pasted picture.png");
    }
}
