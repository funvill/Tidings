//! The function behind the `export_pdf` command, without a window.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tidings_core::PrintError;
use tidings_core::fixtures::write_test_photos;
use tidings_core::print::{
    Align, Color, CropFrac, FontKey, PrintItem, PrintJob, PrintPage, RectPt,
};
use tidings_lib::commands::{run_export, run_export_checked};

fn fonts_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/fonts")
}

fn page(photo: &Path) -> PrintPage {
    PrintPage {
        width: 855.0,
        height: 864.0,
        trim: RectPt {
            x: 0.0,
            y: 9.0,
            w: 846.0,
            h: 846.0,
        },
        items: vec![
            PrintItem::Photo {
                path: photo.display().to_string(),
                crop: CropFrac {
                    x: 0.0,
                    y: 0.0,
                    w: 1.0,
                    h: 1.0,
                },
                rect: RectPt {
                    x: 100.0,
                    y: 100.0,
                    w: 300.0,
                    h: 200.0,
                },
            },
            PrintItem::TextLine {
                text: "Page".into(),
                font: FontKey {
                    family: "Inter".into(),
                    bold: false,
                },
                size: 10.0,
                color: Color::BlackInk,
                x: 427.0,
                baseline: 800.0,
                align: Align::Centre,
            },
        ],
    }
}

/// A CMYK printer profile, because the pages print black as CMYK ink: the
/// Windows `RSWOP.icm` when it is there (never copied into the repository),
/// otherwise a header-only stand-in, which is all the writer reads.
fn profile(dir: &Path) -> PathBuf {
    let rswop = Path::new(r"C:\Windows\System32\spool\drivers\color\RSWOP.icm");
    let bytes = std::fs::read(rswop).unwrap_or_else(|_| {
        let mut p = vec![0u8; 132];
        p[0..4].copy_from_slice(&132u32.to_be_bytes());
        p[8] = 2;
        p[12..16].copy_from_slice(b"prtr");
        p[16..20].copy_from_slice(b"CMYK");
        p[20..24].copy_from_slice(b"Lab ");
        p[36..40].copy_from_slice(b"acsp");
        p
    });
    let path = dir.join("profile.icc");
    std::fs::write(&path, bytes).unwrap();
    path
}

#[test]
fn writes_and_checks_a_two_page_book() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 2).unwrap();
    let job = PrintJob {
        title: "Two pages".into(),
        pages: vec![page(&photos[0]), page(&photos[1])],
    };
    let out = dir.path().join("book.pdf");
    let mut seen = Vec::new();
    run_export(
        &job,
        &fonts_dir(),
        &profile(dir.path()),
        &out,
        &AtomicBool::new(false),
        &mut |done, total| seen.push((done, total)),
    )
    .unwrap();
    assert!(out.exists());
    assert_eq!(seen, vec![(1, 2), (2, 2)]);
}

#[test]
fn a_deleted_photo_is_a_photo_missing_problem_and_leaves_no_file() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "One page".into(),
        pages: vec![page(&photos[0])],
    };
    std::fs::remove_file(&photos[0]).unwrap();
    let out = dir.path().join("book.pdf");
    let problem = run_export(
        &job,
        &fonts_dir(),
        &profile(dir.path()),
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "PhotoMissing");
    assert!(problem.detail.contains("photo-01.jpg"));
    assert!(!out.exists());
    assert!(!dir.path().join("book.pdf.part").exists());
}

#[test]
fn a_cancel_stops_the_export_and_leaves_no_file() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 2).unwrap();
    let job = PrintJob {
        title: "Two pages".into(),
        pages: vec![page(&photos[0]), page(&photos[1])],
    };
    let out = dir.path().join("book.pdf");
    let cancel = AtomicBool::new(false);
    let problem = run_export(
        &job,
        &fonts_dir(),
        &profile(dir.path()),
        &out,
        &cancel,
        &mut |_, _| cancel.store(true, Ordering::SeqCst),
    )
    .unwrap_err();
    assert_eq!(problem.kind, "Cancelled");
    assert!(!out.exists());
}

#[test]
fn a_file_that_is_not_a_profile_is_a_write_problem() {
    let dir = tempfile::tempdir().unwrap();
    let not_icc = dir.path().join("nope.icc");
    std::fs::write(&not_icc, b"not a profile").unwrap();
    let job = PrintJob {
        title: "Empty".into(),
        pages: vec![],
    };
    let problem = run_export(
        &job,
        &fonts_dir(),
        &not_icc,
        &dir.path().join("book.pdf"),
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "Write");
}

#[test]
fn a_profile_that_cannot_be_read_is_its_own_problem() {
    let dir = tempfile::tempdir().unwrap();
    let job = PrintJob {
        title: "Empty".into(),
        pages: vec![],
    };
    let problem = run_export(
        &job,
        &fonts_dir(),
        &dir.path().join("missing.icc"),
        &dir.path().join("book.pdf"),
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "ProfileUnreadable");
    assert!(problem.detail.contains("missing.icc"));
}

#[test]
fn a_failed_check_leaves_an_earlier_file_untouched_and_no_temporary() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "One page".into(),
        pages: vec![page(&photos[0])],
    };
    let out = dir.path().join("book.pdf");
    std::fs::write(&out, b"the earlier file").unwrap();
    let problem = run_export_checked(
        &job,
        &fonts_dir(),
        &profile(dir.path()),
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
        &|_| {
            Err(PrintError::Verify {
                reason: "no".into(),
            })
        },
    )
    .unwrap_err();
    assert_eq!(problem.kind, "Verify");
    assert_eq!(std::fs::read(&out).unwrap(), b"the earlier file");
    let names: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.iter().all(|n| !n.contains(".new")), "{names:?}");
}

/// Writes the two test-book PDFs from the jobs the page's own code made
/// (`TIDINGS_TEST_BOOK_DIR` holds `pages.json` and `cover.json`), using the
/// Windows CMYK profile as a stand-in for Blurb's. Run with `--ignored`.
#[test]
#[ignore]
fn write_the_test_book_to_look_at() {
    let dir = PathBuf::from(std::env::var("TIDINGS_TEST_BOOK_DIR").unwrap());
    write_test_photos(&dir.join("photos"), 24).unwrap();
    let icc = PathBuf::from(r"C:\Windows\System32\spool\drivers\color\RSWOP.icm");
    for name in ["pages", "cover"] {
        let json = std::fs::read_to_string(dir.join(format!("{name}.json"))).unwrap();
        let job: PrintJob = serde_json::from_str(&json).unwrap();
        run_export(
            &job,
            &fonts_dir(),
            &icc,
            &dir.join(format!("tidings-test-book-{name}.pdf")),
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
    }
}
