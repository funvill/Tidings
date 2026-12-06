//! What the shell keeps while it runs: the book that is open.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use tidings_core::api::OpenRequest;
use tidings_core::bookfile::BookFile;
use tidings_core::import::PhotoRecord;

/// The book that is open, its file and its photos by id.
pub struct OpenBook {
    pub file: BookFile,
    pub path: PathBuf,
    pub photos: HashMap<String, PhotoRecord>,
}

/// Shared by every command and by the `tidings://` protocol.
#[derive(Default)]
pub struct AppState {
    pub book: Mutex<Option<OpenBook>>,
    /// What the first launch's command line asked to open, until the page
    /// takes it (it may not be listening yet when the program starts).
    pub pending_open: Mutex<OpenRequest>,
    /// Whether the window may close yet: the page saves first.
    pub close: crate::closing::CloseGate,
    /// The PDFs the export has written, which `show_in_folder` may show.
    pub written: crate::outside::Written,
    /// Held by the export that is running, so a second one is refused.
    pub exporting: crate::outside::ExportSlot,
}

impl AppState {
    /// The open book, if any. A panic elsewhere does not shut it out.
    pub fn lock(&self) -> MutexGuard<'_, Option<OpenBook>> {
        self.book.lock().unwrap_or_else(|e| e.into_inner())
    }
}
