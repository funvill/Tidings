//! Re-opening a finished PDF and checking it against the job it was made from.

use std::path::Path;

use lopdf::{Document, LoadOptions, Object, ObjectId};

use super::model::PrintJob;
use crate::error::PrintError;

/// How far a box edge may be from the job, in points.
const TOLERANCE: f64 = 0.05;

/// What a finished file must say it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Conformance {
    /// Blurb's file: `GTS_PDFXVersion` `PDF/X-3:2002` and a `GTS_PDFX`
    /// output intent with its profile.
    PdfX3,
    /// The plain PDF: an output intent with its (sRGB) profile, and no
    /// `GTS_PDFXVersion`, so it claims no PDF/X conformance.
    Plain,
}

/// Re-opens `path` and checks it against the job: what it claims to be
/// (`conformance`), page count, each page's size and trim box (to 0.05 pt).
///
/// Memory: lopdf reads the whole file into one buffer before it parses
/// (every `load*` function ends in `read_to_end`; it has no way to read a
/// file in pieces), so this holds the file's size once, up to the 2 GB Blurb
/// allows for a pages file. The stream filter below only stops the photos
/// and fonts being kept a second time as parsed objects.
pub fn verify_pdf(path: &Path, job: &PrintJob, conformance: Conformance) -> Result<(), PrintError> {
    let doc = Document::load_with_options(path, LoadOptions::with_filter(without_streams))
        .map_err(|e| failed(format!("cannot open {}: {e}", path.display())))?;
    check_claim(&doc, conformance)?;
    let pages = doc.get_pages();
    if pages.len() != job.pages.len() {
        return Err(failed(format!(
            "it has {} pages, the book has {}",
            pages.len(),
            job.pages.len()
        )));
    }
    for (number, (expected, &id)) in (1..).zip(job.pages.iter().zip(pages.values())) {
        let h = expected.height;
        let t = &expected.trim;
        let want_media = [0.0, 0.0, expected.width, h];
        let want_trim = [t.x, h - t.y - t.h, t.x + t.w, h - t.y];
        check_box(&doc, id, number, "MediaBox", want_media)?;
        check_box(&doc, id, number, "TrimBox", want_trim)?;
    }
    Ok(())
}

/// Checks the Info dictionary's PDF/X version and the catalog's output
/// intent against `conformance`.
fn check_claim(doc: &Document, conformance: Conformance) -> Result<(), PrintError> {
    let info = doc
        .trailer
        .get(b"Info")
        .ok()
        .and_then(|i| doc.dereference(i).ok())
        .and_then(|(_, i)| i.as_dict().ok());
    let version = info
        .and_then(|d| d.get(b"GTS_PDFXVersion").ok())
        .map(|v| v.as_str().map(<[u8]>::to_vec).unwrap_or_default());
    match (conformance, version.as_deref()) {
        (Conformance::PdfX3, Some(b"PDF/X-3:2002")) | (Conformance::Plain, None) => {}
        (Conformance::PdfX3, _) => {
            return Err(failed("it does not say it is PDF/X-3:2002".into()));
        }
        (Conformance::Plain, Some(_)) => {
            return Err(failed("the plain PDF says it is PDF/X".into()));
        }
    }
    let intent = doc
        .catalog()
        .ok()
        .and_then(|c| c.get(b"OutputIntents").ok())
        .and_then(|o| doc.dereference(o).ok())
        .and_then(|(_, o)| o.as_array().ok())
        .and_then(|a| a.first())
        .and_then(|o| doc.dereference(o).ok())
        .and_then(|(_, o)| o.as_dict().ok())
        .ok_or_else(|| failed("it has no output intent".into()))?;
    let pdfx = intent.get(b"S").and_then(Object::as_name).ok() == Some(&b"GTS_PDFX"[..]);
    if !pdfx || intent.get(b"DestOutputProfile").is_err() {
        return Err(failed(
            "its output intent is not a GTS_PDFX one with a profile".into(),
        ));
    }
    Ok(())
}

/// Keeps every object but streams: the checks need only the page tree, and
/// dropping the photos and fonts as they are parsed saves holding them twice.
fn without_streams(id: ObjectId, obj: &mut Object) -> Option<(ObjectId, Object)> {
    // lopdf keeps `obj` itself when this returns Some, so leave it as it is.
    match obj {
        Object::Stream(_) => None,
        _ => Some((id, obj.clone())),
    }
}

fn failed(reason: String) -> PrintError {
    PrintError::Verify { reason }
}

/// Checks one box of one page against `want` (left, bottom, right, top).
fn check_box(
    doc: &Document,
    page: ObjectId,
    number: usize,
    key: &str,
    want: [f64; 4],
) -> Result<(), PrintError> {
    let found = page_box(doc, page, key.as_bytes())
        .ok_or_else(|| failed(format!("page {number} has no readable {key}")))?;
    // Normalise the corners: a box may be written with either pair first.
    let found = [
        found[0].min(found[2]),
        found[1].min(found[3]),
        found[0].max(found[2]),
        found[1].max(found[3]),
    ];
    if found
        .iter()
        .zip(&want)
        .any(|(f, w)| (f - w).abs() > TOLERANCE)
    {
        return Err(failed(format!(
            "page {number}'s {key} is {found:?}, the book wants {want:?}"
        )));
    }
    Ok(())
}

/// A page's box. `MediaBox` may be inherited from the page's parents; the
/// other boxes may not.
fn page_box(doc: &Document, page: ObjectId, key: &[u8]) -> Option<[f64; 4]> {
    let mut id = page;
    // A page tree deeper than this is broken.
    for _ in 0..64 {
        let dict = doc.get_dictionary(id).ok()?;
        if let Ok(value) = dict.get(key) {
            let (_, value) = doc.dereference(value).ok()?;
            let numbers: Vec<f64> = value
                .as_array()
                .ok()?
                .iter()
                .map(|n| doc.dereference(n).ok()?.1.as_float_f64().ok())
                .collect::<Option<_>>()?;
            return numbers.try_into().ok();
        }
        if key != b"MediaBox" {
            return None;
        }
        id = match dict.get(b"Parent").ok()? {
            Object::Reference(parent) => *parent,
            _ => return None,
        };
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::print::pdf::tests::{fonts, two_page_job, write_job};
    use crate::print::{Color, Flow, PrintItem, write_pdf};

    fn written() -> (tempfile::TempDir, PrintJob, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        (dir, job, out)
    }

    #[test]
    fn verify_accepts_what_write_made() {
        let (_dir, job, out) = written();
        assert_eq!(verify_pdf(&out, &job, Conformance::PdfX3), Ok(()));
    }

    #[test]
    fn verify_rejects_a_wrong_trim() {
        let (_dir, mut job, out) = written();
        job.pages[0].trim.x = 5.0;
        assert!(matches!(
            verify_pdf(&out, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
    }

    #[test]
    fn verify_allows_a_rounding_difference_under_the_tolerance() {
        let (_dir, mut job, out) = written();
        job.pages[1].trim.y += 0.04;
        assert_eq!(verify_pdf(&out, &job, Conformance::PdfX3), Ok(()));
        job.pages[1].trim.y += 0.02;
        assert!(matches!(
            verify_pdf(&out, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
    }

    #[test]
    fn verify_rejects_a_wrong_page_size() {
        let (_dir, mut job, out) = written();
        job.pages[1].height = 846.0;
        assert!(matches!(
            verify_pdf(&out, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
    }

    #[test]
    fn verify_rejects_a_wrong_page_count() {
        let (_dir, mut job, out) = written();
        job.pages.push(job.pages[0].clone());
        assert!(matches!(
            verify_pdf(&out, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
    }

    #[test]
    fn verify_rejects_a_file_that_is_not_a_pdf() {
        let (dir, job, _out) = written();
        let junk = dir.path().join("junk.pdf");
        std::fs::write(&junk, "not a pdf").unwrap();
        assert!(matches!(
            verify_pdf(&junk, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
        let gone = dir.path().join("gone.pdf");
        assert!(matches!(
            verify_pdf(&gone, &job, Conformance::PdfX3),
            Err(PrintError::Verify { .. })
        ));
    }

    /// The two page job without its ink black, written as the plain PDF.
    fn written_plain() -> (tempfile::TempDir, PrintJob, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        for page in &mut job.pages {
            page.items.retain(|i| {
                !matches!(
                    i,
                    PrintItem::Fill {
                        color: Color::BlackInk | Color::RichBlack,
                        ..
                    } | PrintItem::TextLine {
                        color: Color::BlackInk | Color::RichBlack,
                        ..
                    }
                )
            });
        }
        let out = dir.path().join("plain.pdf");
        write_pdf(&job, &fonts(), None, &out, &mut |_, _| Flow::Continue).unwrap();
        (dir, job, out)
    }

    #[test]
    fn verify_checks_the_file_claims_what_it_should() {
        let (_dir, job, out) = written();
        assert_eq!(verify_pdf(&out, &job, Conformance::PdfX3), Ok(()));
        let r = verify_pdf(&out, &job, Conformance::Plain);
        assert!(
            matches!(&r, Err(PrintError::Verify { reason }) if reason.contains("PDF/X")),
            "{r:?}"
        );
        let (_dir, job, plain) = written_plain();
        assert_eq!(verify_pdf(&plain, &job, Conformance::Plain), Ok(()));
        let r = verify_pdf(&plain, &job, Conformance::PdfX3);
        assert!(
            matches!(&r, Err(PrintError::Verify { reason }) if reason.contains("PDF/X")),
            "{r:?}"
        );
    }
}
