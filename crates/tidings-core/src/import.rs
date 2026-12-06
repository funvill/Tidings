//! Photos as the book remembers them. Reading a photo from its file arrives
//! with the import; for now this holds the record the book file stores.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the owner knows about a photo, read from its XMP.
#[derive(Serialize, Deserialize, TS, Clone, Debug, Default, PartialEq)]
pub struct PhotoInfo {
    pub title: String,
    pub notes: String,
    pub keywords: Vec<String>,
    pub people: Vec<String>,
    pub place: String,
    pub alt_text: String,
    pub rating: Option<u8>,
}

/// Where a photo's pixels come from.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
#[serde(tag = "kind")]
pub enum PhotoSource {
    /// A file on disk, never changed by Tidings.
    File { path: String },
    /// A picture pasted from the clipboard, stored inside the book file.
    Pasted { id: String },
}

/// One photo in a book's library.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PhotoRecord {
    /// A new UUID.
    pub id: String,
    pub source: PhotoSource,
    pub file_name: String,
    pub bytes: u64,
    /// Unix seconds.
    pub modified: i64,
    /// Upright, in pixels.
    pub width: u32,
    pub height: u32,
    /// ISO 8601 local time from the EXIF date, no zone.
    pub taken: Option<String>,
    pub info: PhotoInfo,
    pub favourite: bool,
}

impl PhotoRecord {
    /// The path stored beside the record: the file's, or empty when pasted.
    pub fn path(&self) -> &str {
        match &self.source {
            PhotoSource::File { path } => path,
            PhotoSource::Pasted { .. } => "",
        }
    }
}
