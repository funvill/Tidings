//! What the window and the shell say to each other about books and photos:
//! the failure the page receives, and the results and events it is sent.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::BookError;
use crate::import::{PhotoRecord, Refused};

/// A failure as the page receives it: the error's variant name and its fields
/// as a JSON object (or plain text), in the style of `ExportProblem`.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, thiserror::Error)]
#[error("{kind}: {detail}")]
pub struct Problem {
    /// The variant's name, such as `NotABook` or `NoBookOpen`.
    pub kind: String,
    /// The variant's fields as a JSON object, or plain text.
    pub detail: String,
}

impl Problem {
    /// A problem with `fields` as its JSON detail.
    pub fn new(kind: &str, fields: serde_json::Value) -> Problem {
        Problem {
            kind: kind.to_string(),
            detail: fields.to_string(),
        }
    }

    /// Something was asked of the open book while none is open.
    pub fn no_book() -> Problem {
        Problem::new("NoBookOpen", serde_json::json!({}))
    }

    /// Nothing on the clipboard can be added as a photo.
    pub fn nothing_to_paste() -> Problem {
        Problem::new("NothingToPaste", serde_json::json!({}))
    }

    /// A failure with no file to name.
    pub fn other(reason: impl std::fmt::Display) -> Problem {
        Problem::new("Other", serde_json::json!({ "reason": reason.to_string() }))
    }
}

impl From<&BookError> for Problem {
    fn from(e: &BookError) -> Self {
        use serde_json::json;
        match e {
            BookError::NotABook { path } => Problem::new("NotABook", json!({ "path": path })),
            BookError::NewerFormat {
                path,
                found,
                supported,
            } => Problem::new(
                "NewerFormat",
                json!({ "path": path, "found": found, "supported": supported }),
            ),
            BookError::Io { path, reason } => {
                Problem::new("Io", json!({ "path": path, "reason": reason }))
            }
            BookError::Busy { path } => Problem::new("Busy", json!({ "path": path })),
        }
    }
}

impl From<BookError> for Problem {
    fn from(e: BookError) -> Self {
        (&e).into()
    }
}

/// A book as it is handed to the page when opened.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct OpenedBook {
    /// The book's JSON document.
    pub doc_json: String,
    /// The library, in the order the photos were added.
    pub photos: Vec<PhotoRecord>,
    /// Ids of photos whose file is no longer where it was.
    pub missing: Vec<String>,
}

/// A file that was not added, and why, in words for the person.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct RefusedFile {
    pub name: String,
    pub reason: String,
}

/// What adding photos did.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, Default)]
pub struct AddResult {
    /// The photos newly in the library.
    pub added: Vec<PhotoRecord>,
    /// Ids of photos that were already there, one for each file named again.
    pub already: Vec<String>,
    pub refused: Vec<RefusedFile>,
}

/// What looking for missing photos in a folder did.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, Default)]
pub struct FindResult {
    /// The photos found again, with their new place.
    pub relinked: Vec<PhotoRecord>,
    /// How many are still missing afterwards.
    pub still_missing: usize,
}

/// The `files-dropped` event: files dropped on the window.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct FilesDropped {
    pub paths: Vec<String>,
    /// Where they landed, in the page's CSS pixels from the window's corner.
    pub x: f64,
    pub y: f64,
}

/// The `open-request` event: what a launch asked to open, whether the first
/// launch (the command line) or a second one handed to this window.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, Default)]
pub struct OpenRequest {
    /// Paths of `.tidings` books.
    pub books: Vec<String>,
    /// Paths of anything else, to be added as photos.
    pub photos: Vec<String>,
}

impl Refused {
    /// The reason in words for the person.
    pub fn reason(&self) -> String {
        match self {
            Refused::Raw | Refused::Video => "Tidings can't use RAW files or videos".into(),
            Refused::NotAPicture => "This is not a picture".into(),
            Refused::Unreadable(why) => why.clone(),
        }
    }
}

impl From<Refused> for Problem {
    fn from(why: Refused) -> Self {
        Problem::new("Refused", serde_json::json!({ "reason": why.reason() }))
    }
}

/// Splits command-line arguments (without the program name) into books, the
/// paths ending in `.tidings` in any case, and photos, everything else.
/// Flags (a leading `-`) and empty arguments are ignored.
pub fn split_args<S: AsRef<str>>(args: &[S]) -> OpenRequest {
    let mut out = OpenRequest::default();
    for arg in args.iter().map(AsRef::as_ref) {
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        if arg.to_lowercase().ends_with(".tidings") {
            out.books.push(arg.to_string());
        } else {
            out.photos.push(arg.to_string());
        }
    }
    out
}

/// What an update check found (src-tauri/src/update.rs, docs/releasing.md).
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UpdateCheck {
    /// This copy cannot update itself: a development build, or one made
    /// without the updater's public key. It never asks the network.
    Off,
    /// No newer version is published.
    UpToDate,
    /// The feed did not answer with a release: none is published yet, or
    /// the feed is broken. The plugin cannot tell the two apart.
    NotPublished,
    /// A newer version is published and can be installed.
    Found {
        /// Its version, such as `0.2.0`.
        version: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_and_video_share_one_reason() {
        assert_eq!(
            Refused::Raw.reason(),
            "Tidings can't use RAW files or videos"
        );
        assert_eq!(Refused::Video.reason(), Refused::Raw.reason());
        assert_eq!(Refused::NotAPicture.reason(), "This is not a picture");
        assert_eq!(Refused::Unreadable("Bad.".into()).reason(), "Bad.");
    }

    #[test]
    fn a_book_error_names_its_variant() {
        let p: Problem = BookError::Busy { path: "a".into() }.into();
        assert_eq!(
            (p.kind.as_str(), p.detail.as_str()),
            ("Busy", r#"{"path":"a"}"#)
        );
    }

    #[test]
    fn arguments_split_into_books_and_photos() {
        let r = split_args(&["a.tidings", "B.TIDINGS", "c.jpg", "--flag", "", "D:/x"]);
        assert_eq!(r.books, ["a.tidings", "B.TIDINGS"]);
        assert_eq!(r.photos, ["c.jpg", "D:/x"]);
    }
}
