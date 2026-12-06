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
