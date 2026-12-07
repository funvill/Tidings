//! The `tidings://` image protocol: `tidings://thumb/<photo id>` and
//! `tidings://preview/<photo id>` give the JPEG of a photo in the open book.
//! On Windows the page asks `http://tidings.localhost/thumb/<photo id>`.
//! A query (such as `?v=<modified>`) is ignored, so the page can use it to
//! ask for a fresh copy.

use std::path::Path;

use tidings_core::import::PhotoSource;
use tidings_core::thumbs::{ThumbSize, thumb, thumb_from_png};

use crate::state::AppState;

/// What the protocol answers with.
#[derive(Debug, PartialEq, Eq)]
pub struct Served {
    pub status: u16,
    pub body: Vec<u8>,
}

/// A thumbnail never changes for a given photo file, so the page may keep it.
pub const CACHE_CONTROL: &str = "private, max-age=31536000";

impl Served {
    /// A picture may be kept for long; an answer of "not there" may not,
    /// since the photo can come back or the book can change.
    pub fn cache_control(&self) -> &'static str {
        if self.status == 200 {
            CACHE_CONTROL
        } else {
            "no-store"
        }
    }
}

fn not_found() -> Served {
    Served {
        status: 404,
        body: Vec::new(),
    }
}

/// The part of a request that names the picture, such as `thumb/<id>`.
/// `host` is the request's host; `path` its path, with its leading slash.
/// On Windows the page asks `http://tidings.localhost/thumb/<id>` and wry
/// hands it on as `tidings://localhost/thumb/<id>`, so either host means
/// "no host"; elsewhere `tidings://thumb/<id>` has the kind as its host.
pub fn route(host: Option<&str>, path: &str) -> String {
    let path = path.trim_start_matches('/');
    match host {
        Some(h) if !matches!(h, "" | "localhost" | "tidings.localhost") => format!("{h}/{path}"),
        _ => path.to_string(),
    }
}

/// Answers a request for `thumb/<id>` or `preview/<id>` from the open book,
/// making the thumbnail if it is not made yet. Blocks while it decodes, so
/// callers run it off the UI thread.
pub fn serve(state: &AppState, data_dir: &Path, route: &str) -> Served {
    let route = route.split(['?', '#']).next().unwrap_or("");
    let Some((kind, id)) = route.trim_matches('/').split_once('/') else {
        return not_found();
    };
    let size = match kind {
        "thumb" => ThumbSize::Small,
        "preview" => ThumbSize::Preview,
        _ => return not_found(),
    };
    // Hold the book only long enough to look the photo up.
    let (record, png) = {
        let guard = state.lock();
        let Some(book) = guard.as_ref() else {
            return not_found();
        };
        let Some(record) = book.photos.get(id) else {
            return not_found();
        };
        let png = match &record.source {
            PhotoSource::Pasted { id } => match book.file.pasted(id) {
                Ok(png) => Some(png),
                Err(_) => return not_found(),
            },
            PhotoSource::File { .. } => None,
        };
        (record.clone(), png)
    };
    let made = match (&record.source, png) {
        (PhotoSource::File { path }, _) => {
            let source = Path::new(path);
            if !source.is_file() {
                return not_found();
            }
            thumb(data_dir, source, record.bytes, record.modified, size)
        }
        (PhotoSource::Pasted { id }, Some(png)) => thumb_from_png(data_dir, id, &png, size),
        (PhotoSource::Pasted { .. }, None) => return not_found(),
    };
    match made.and_then(|p| {
        std::fs::read(p).map_err(|e| tidings_core::import::Refused::Unreadable(e.to_string()))
    }) {
        Ok(body) => Served { status: 200, body },
        Err(_) => not_found(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::OpenBook;
    use tidings_core::bookfile::BookFile;
    use tidings_core::fixtures::write_jpeg_with;
    use tidings_core::import::read_photo;

    fn open_book(dir: &Path) -> OpenBook {
        let path = dir.join("b.tidings");
        let file = BookFile::create(&path, "{}").unwrap();
        OpenBook {
            file,
            path,
            photos: Default::default(),
        }
    }

    #[test]
    fn an_unknown_id_or_no_book_is_404() {
        let d = tempfile::tempdir().unwrap();
        let state = AppState::default();
        assert_eq!(serve(&state, d.path(), "thumb/nope").status, 404);
        *state.lock() = Some(open_book(d.path()));
        assert_eq!(serve(&state, d.path(), "thumb/nope").status, 404);
        assert_eq!(serve(&state, d.path(), "other/nope").status, 404);
        assert_eq!(serve(&state, d.path(), "thumb").status, 404);
    }

    #[test]
    fn a_photo_in_the_book_is_served_as_a_jpeg_and_a_vanished_one_is_404() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.jpg");
        write_jpeg_with(&src, 900, 600, None, None).unwrap();
        let rec = read_photo(&src).unwrap();
        let id = rec.id.clone();
        let state = AppState::default();
        let mut book = open_book(d.path());
        book.photos.insert(id.clone(), rec);
        *state.lock() = Some(book);
        let data = d.path().join("data");
        let got = serve(&state, &data, &format!("thumb/{id}?v=1"));
        assert_eq!(got.status, 200);
        assert_eq!(&got.body[..2], &[0xFF, 0xD8]);
        assert_eq!(serve(&state, &data, &format!("preview/{id}")).status, 200);
        std::fs::remove_file(&src).unwrap();
        assert_eq!(serve(&state, &data, &format!("thumb/{id}")).status, 404);
    }

    #[test]
    fn a_pasted_photo_is_served_from_the_book() {
        let d = tempfile::tempdir().unwrap();
        let mut png = Vec::new();
        image::RgbImage::new(40, 30)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let mut book = open_book(d.path());
        let pid = book.file.add_pasted(&png).unwrap();
        let mut rec = read_photo(&{
            let p = d.path().join("x.jpg");
            write_jpeg_with(&p, 40, 30, None, None).unwrap();
            p
        })
        .unwrap();
        rec.source = PhotoSource::Pasted { id: pid };
        let id = rec.id.clone();
        book.photos.insert(id.clone(), rec);
        let state = AppState::default();
        *state.lock() = Some(book);
        let got = serve(&state, &d.path().join("data"), &format!("thumb/{id}"));
        assert_eq!(got.status, 200);
        assert_eq!(&got.body[..2], &[0xFF, 0xD8]);
    }

    #[test]
    fn only_a_found_picture_is_cached_for_long() {
        let ok = Served {
            status: 200,
            body: vec![1],
        };
        let missing = Served {
            status: 404,
            body: vec![],
        };
        assert_eq!(ok.cache_control(), CACHE_CONTROL);
        assert!(CACHE_CONTROL.contains("max-age=31536000"));
        assert_eq!(missing.cache_control(), "no-store");
    }

    #[test]
    fn the_page_may_load_images_from_the_protocol() {
        let conf = include_str!("../tauri.conf.json");
        assert_eq!(
            conf.matches("img-src 'self' data: blob: tidings: http://tidings.localhost;")
                .count(),
            2
        );
    }

    #[test]
    fn routes_read_the_same_on_every_platform() {
        assert_eq!(route(Some("thumb"), "/abc"), "thumb/abc");
        assert_eq!(
            route(Some("tidings.localhost"), "/preview/abc"),
            "preview/abc"
        );
        assert_eq!(route(None, "/thumb/abc"), "thumb/abc");
    }

    #[test]
    fn windows_requests_as_the_webview_hands_them_on_are_routed() {
        // WebView2 asks `http://tidings.localhost/thumb/abc`; wry passes it
        // on as `tidings://localhost/thumb/abc`.
        assert_eq!(route(Some("localhost"), "/thumb/abc"), "thumb/abc");
        assert_eq!(route(Some("localhost"), "/preview/abc"), "preview/abc");
    }
}
