//! Tidings' program logic, with no window and no Tauri.

pub mod api;
pub mod appdata;
pub mod bindings;
pub mod bookfile;
pub mod error;
pub mod fixtures;
pub mod import;
pub mod layouts_store;
pub mod print;
pub mod relink;
pub mod thumbs;
pub mod xmp;

pub use error::{BookError, ExportProblem, ExportProgress, PrintError};

/// The program's version, from the workspace package.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    #[test]
    fn version_matches_the_package() {
        assert_eq!(super::VERSION, env!("CARGO_PKG_VERSION"));
    }
}
