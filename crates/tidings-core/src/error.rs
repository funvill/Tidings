//! What can go wrong turning a print list into a PDF.

/// A print failure. Each variant names what the user can fix.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum PrintError {
    /// A placed photo's file is not there.
    #[error("the photo {path} is missing")]
    PhotoMissing { path: String },
    /// A placed photo's file cannot be decoded.
    #[error("the photo {path} cannot be read: {reason}")]
    PhotoUnreadable { path: String, reason: String },
    /// No font file for a family and weight.
    #[error("no font for {family} (bold: {bold})")]
    FontMissing { family: String, bold: bool },
    /// A character the font has no glyph for.
    #[error("{family} has no glyph for {ch:?} on page {page}")]
    MissingGlyph {
        ch: char,
        family: String,
        page: usize,
    },
    /// The printer's colour profile cannot be used for this book.
    #[error("the colour profile cannot be used: {reason}")]
    ProfileUnusable { reason: String },
    /// The PDF could not be written.
    #[error("cannot write {path}: {reason}")]
    Write { path: String, reason: String },
    /// The user cancelled the export.
    #[error("the export was cancelled")]
    Cancelled,
    /// The finished PDF failed its checks.
    #[error("the PDF failed its checks: {reason}")]
    Verify { reason: String },
}

/// What can go wrong opening or saving a `.tidings` book file.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum BookError {
    /// The file is not a Tidings book.
    #[error("{path} is not a Tidings book")]
    NotABook { path: String },
    /// The book was saved by a newer Tidings than this one.
    #[error(
        "{path} was saved by a newer Tidings (format {found}; this one reads up to {supported})"
    )]
    NewerFormat {
        path: String,
        found: u32,
        supported: u32,
    },
    /// The file cannot be read or written.
    #[error("cannot use {path}: {reason}")]
    Io { path: String, reason: String },
    /// Another program has the file locked.
    #[error("{path} is in use by another program")]
    Busy { path: String },
}

/// A print failure as the window receives it: the variant's name and its
/// fields as a JSON string, so the page can write a sentence about it.
#[derive(
    serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Debug, PartialEq, thiserror::Error,
)]
#[error("{kind}: {detail}")]
pub struct ExportProblem {
    /// The `PrintError` variant's name, such as `PhotoMissing`.
    pub kind: String,
    /// The variant's fields as a JSON object, such as `{"path":"a.jpg"}`.
    pub detail: String,
}

/// What the page is told after each finished page of a PDF.
#[derive(serde::Serialize, serde::Deserialize, ts_rs::TS, Clone, Debug, PartialEq)]
pub struct ExportProgress {
    /// Pages written so far.
    pub done: usize,
    /// Pages in the book.
    pub total: usize,
}

impl From<&PrintError> for ExportProblem {
    fn from(e: &PrintError) -> Self {
        use serde_json::json;
        let (kind, detail) = match e {
            PrintError::PhotoMissing { path } => ("PhotoMissing", json!({ "path": path })),
            PrintError::PhotoUnreadable { path, reason } => {
                ("PhotoUnreadable", json!({ "path": path, "reason": reason }))
            }
            PrintError::FontMissing { family, bold } => {
                ("FontMissing", json!({ "family": family, "bold": bold }))
            }
            PrintError::MissingGlyph { ch, family, page } => (
                "MissingGlyph",
                json!({ "ch": ch.to_string(), "family": family, "page": page }),
            ),
            PrintError::ProfileUnusable { reason } => {
                ("ProfileUnusable", json!({ "reason": reason }))
            }
            PrintError::Write { path, reason } => {
                ("Write", json!({ "path": path, "reason": reason }))
            }
            PrintError::Cancelled => ("Cancelled", json!({})),
            PrintError::Verify { reason } => ("Verify", json!({ "reason": reason })),
        };
        ExportProblem {
            kind: kind.to_string(),
            detail: detail.to_string(),
        }
    }
}

impl From<PrintError> for ExportProblem {
    fn from(e: PrintError) -> Self {
        (&e).into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_glyph_names_its_character_as_text() {
        let p: ExportProblem = PrintError::MissingGlyph {
            ch: '😀',
            family: "Inter".into(),
            page: 3,
        }
        .into();
        assert_eq!(p.kind, "MissingGlyph");
        let d: serde_json::Value = serde_json::from_str(&p.detail).unwrap();
        assert_eq!(
            d,
            serde_json::json!({ "ch": "😀", "family": "Inter", "page": 3 })
        );
    }

    #[test]
    fn every_problem_carries_its_variant_name() {
        let p: ExportProblem = PrintError::Cancelled.into();
        assert_eq!((p.kind.as_str(), p.detail.as_str()), ("Cancelled", "{}"));
    }
}
