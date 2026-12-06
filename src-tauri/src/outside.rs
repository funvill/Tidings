//! What the page may hand to other programs: a Blurb web page to the
//! browser, and a PDF the export just wrote to the file manager. Tidings
//! itself makes no request; the browser opens the page on a click.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The only pages `open_url` opens: Blurb's own site, over HTTPS.
const BLURB: &str = "https://www.blurb.com/";

/// The URL to open when `raw` is exactly a `https://www.blurb.com/` page:
/// that scheme and host, no user name or password, no port. Anything else,
/// leading or trailing spaces included, is refused (None).
pub fn blurb_url(raw: &str) -> Option<String> {
    // The prefix is checked on the text as given, before the parser has a
    // chance to tidy it (it drops spaces, tabs and a default port).
    if !raw.starts_with(BLURB) || raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let url = tauri::Url::parse(raw).ok()?;
    let plain = url.scheme() == "https"
        && url.host_str() == Some("www.blurb.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none();
    plain.then(|| url.to_string())
}

/// The files the export has written while the program runs, so the page can
/// ask to show those, and only those, in their folder.
#[derive(Default)]
pub struct Written(Mutex<Vec<PathBuf>>);

impl Written {
    /// Remembers a file the export renamed into place.
    pub fn note(&self, path: &Path) {
        let mut list = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if !list.iter().any(|p| p == path) {
            list.push(path.to_path_buf());
        }
    }

    /// Whether the export wrote exactly this path.
    pub fn wrote(&self, path: &Path) -> bool {
        let list = self.0.lock().unwrap_or_else(|e| e.into_inner());
        list.iter().any(|p| p == path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blurb_pages_are_opened() {
        for ok in [
            "https://www.blurb.com/",
            "https://www.blurb.com/pdf_uploader_frontend/index.html",
            "https://www.blurb.com/downloads/Blurb_ICC_Profile.icc",
            "https://www.blurb.com/make?a=1#b",
        ] {
            assert_eq!(blurb_url(ok).as_deref(), Some(ok), "{ok}");
        }
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in [
            "",
            "https://www.blurb.com",
            "http://www.blurb.com/",
            "HTTPS://www.blurb.com/x",
            "https://blurb.com/",
            "https://support.blurb.com/hc/en-us",
            "https://www.blurb.com.evil.example/",
            "https://www.blurb.com@evil.example/",
            "https://www.blurb.com\\@evil.example/",
            "https://user:pw@www.blurb.com/",
            "https://www.blurb.com:443/",
            "https://www.blurb.com:8443/",
            " https://www.blurb.com/",
            "https://www.blurb.com/ ",
            "https://www.blurb.com/\nx",
            "https://www.blurb.com/\tx",
            "file:///C:/Windows/notepad.exe",
            "javascript:alert(1)",
            "C:\\Windows\\notepad.exe",
        ] {
            assert_eq!(blurb_url(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn only_a_written_file_can_be_shown() {
        let written = Written::default();
        let file = Path::new(r"C:\out\Holiday pages.pdf");
        assert!(!written.wrote(file));
        written.note(file);
        written.note(file);
        assert!(written.wrote(file));
        assert!(!written.wrote(Path::new(r"C:\out")));
        assert!(!written.wrote(Path::new(r"C:\out\other.pdf")));
        assert!(!written.wrote(Path::new(r"C:\Windows\notepad.exe")));
    }
}
