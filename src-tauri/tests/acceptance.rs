//! The owner's acceptance test, run headlessly with the app's real code: a
//! whole book made from a folder of real photos and exported print-ready.
//! See `docs/acceptance.md`. Three steps; this file holds steps 1 and 3,
//! `ui/src/acceptance/acceptance.test.ts` holds step 2.
//!
//! Both tests are ignored by default and, when run, do nothing (and say so)
//! unless their environment variables are set, so the gate never touches a
//! real photo:
//!
//! - `TIDINGS_ACCEPT_PHOTOS`: the folder of photos. Only ever read.
//! - `TIDINGS_ACCEPT_OUT`: where everything is written.
//! - `TIDINGS_ACCEPT_ICC`: a CMYK printer profile for the Blurb PDF (step 3).
//!
//! Run them in release (debug decodes photos far too slowly):
//! `cargo test --release -p tidings --test acceptance -- --ignored --nocapture step1`

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Instant, SystemTime};

use tidings_core::import::PhotoRecord;
use tidings_core::print::{Conformance, PrintItem, PrintJob, Rotation, verify_pdf};
use tidings_lib::books::{add_photos, new_book, open_book, save_doc};
use tidings_lib::commands::export_book;
use tidings_lib::state::AppState;

/// The book file the steps share, in the output folder.
const BOOK_FILE: &str = "acceptance.tidings";
/// The data folder the app would use, kept inside the output folder so the
/// owner's own settings and recent list are not touched.
const DATA_DIR: &str = "data";

/// Writes straight to stdout, past the test harness's capture, so a skip is
/// seen even without `--nocapture`.
fn say(text: &str) {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{text}");
    let _ = out.flush();
}

/// The folders from the environment, or `None` after saying loudly why the
/// step is skipped.
fn env_dir(step: &str, names: &[&str]) -> Option<Vec<PathBuf>> {
    let mut dirs = Vec::new();
    for name in names {
        match std::env::var_os(name) {
            Some(v) if !v.is_empty() => dirs.push(PathBuf::from(v)),
            _ => {
                say(&format!(
                    "\n*** ACCEPTANCE {step} SKIPPED: {name} is not set. See docs/acceptance.md. ***\n"
                ));
                return None;
            }
        }
    }
    Some(dirs)
}

/// Each file in the photo folder (and below) with its size and time, to show
/// afterwards that nothing in it changed.
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, (u64, Option<SystemTime>)> {
    let mut seen = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in entries.flatten() {
            let p = e.path();
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                stack.push(p.clone());
            }
            seen.insert(p, (meta.len(), meta.modified().ok()));
        }
    }
    seen
}

fn fonts_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../resources/fonts")
}

fn mib(bytes: u64) -> String {
    format!("{:.1} MiB", bytes as f64 / 1024.0 / 1024.0)
}

/// Step 1: a real book file in OUT, every photo in the folder added through
/// the function the `photos_add` command calls, and `OUT/photos.json`
/// holding the records as the page receives them.
#[test]
#[ignore]
fn step1_import_the_photos() {
    let Some(dirs) = env_dir("STEP 1", &["TIDINGS_ACCEPT_PHOTOS", "TIDINGS_ACCEPT_OUT"]) else {
        return;
    };
    let (photos_dir, out) = (&dirs[0], &dirs[1]);
    assert!(
        photos_dir.is_dir(),
        "{} is not a folder",
        photos_dir.display()
    );
    assert!(
        !out.starts_with(photos_dir),
        "the output folder must not be inside the photo folder"
    );
    std::fs::create_dir_all(out.join(DATA_DIR)).unwrap();
    let before = snapshot(photos_dir);

    let state = AppState::default();
    new_book(
        &state,
        &out.join(DATA_DIR),
        &out.join(BOOK_FILE),
        "{}",
        true,
    )
    .unwrap();
    let started = Instant::now();
    let result = add_photos(&state, std::slice::from_ref(photos_dir)).unwrap();
    let took = started.elapsed();

    let json = serde_json::to_string_pretty(&result.added).unwrap();
    std::fs::write(out.join("photos.json"), json).unwrap();

    let added = &result.added;
    let dated = added.iter().filter(|p| p.taken.is_some()).count();
    let favourites = added.iter().filter(|p| p.favourite).count();
    let titled = added.iter().filter(|p| !p.info.title.is_empty()).count();
    let placed = added.iter().filter(|p| !p.info.place.is_empty()).count();
    let rated = added.iter().filter(|p| p.info.rating.is_some()).count();
    let portrait = added.iter().filter(|p| p.height > p.width).count();
    let square = added.iter().filter(|p| p.height == p.width).count();
    let wide = added
        .iter()
        .filter(|p| f64::from(p.width) >= 2.0 * f64::from(p.height))
        .count();
    let pixels = |p: &PhotoRecord| u64::from(p.width) * u64::from(p.height);
    let smallest = added.iter().min_by_key(|p| pixels(p));
    let largest = added.iter().max_by_key(|p| pixels(p));
    let mut dates: Vec<&str> = added.iter().filter_map(|p| p.taken.as_deref()).collect();
    dates.sort_unstable();
    let bytes: u64 = added.iter().map(|p| p.bytes).sum();

    say("\n=== ACCEPTANCE STEP 1: import ===");
    say(&format!(
        "files found and read: {}",
        added.len() + result.refused.len()
    ));
    say(&format!("added: {}", added.len()));
    say(&format!("already in the library: {}", result.already.len()));
    say(&format!("refused (unreadable): {}", result.refused.len()));
    for r in &result.refused {
        say(&format!("  refused {}: {}", r.name, r.reason));
    }
    say(&format!("with a date taken: {dated}"));
    say(&format!(
        "date range: {} to {}",
        dates.first().unwrap_or(&"-"),
        dates.last().unwrap_or(&"-")
    ));
    say(&format!("favourites (XMP rating 4 or 5): {favourites}"));
    say(&format!(
        "with any XMP rating: {rated}, title: {titled}, place: {placed}"
    ));
    say(&format!(
        "portrait: {portrait}, square: {square}, at least 2:1 wide: {wide}"
    ));
    if let (Some(s), Some(l)) = (smallest, largest) {
        say(&format!(
            "smallest: {} x {}, largest: {} x {}",
            s.width, s.height, l.width, l.height
        ));
    }
    say(&format!("total size of the photos: {}", mib(bytes)));
    say(&format!("time to add: {:.2} s", took.as_secs_f64()));
    say(&format!(
        "book file: {}",
        mib(std::fs::metadata(out.join(BOOK_FILE)).unwrap().len())
    ));

    let after = snapshot(photos_dir);
    assert_eq!(before, after, "the photo folder changed");
    say(&format!(
        "photo folder unchanged: {} entries, same names, sizes and times",
        after.len()
    ));
}

/// Every `photo:<id>` a job names.
fn photo_ids(job: &PrintJob) -> Vec<String> {
    job.pages
        .iter()
        .flat_map(|p| &p.items)
        .filter_map(|it| match it {
            PrintItem::Photo { path, .. } => path.strip_prefix("photo:").map(str::to_string),
            _ => None,
        })
        .collect()
}

/// Text lines turned a quarter turn to read down the spine.
fn turned_lines(job: &PrintJob) -> usize {
    job.pages
        .iter()
        .flat_map(|p| &p.items)
        .filter(|it| {
            matches!(
                it,
                PrintItem::TextLine {
                    rotate: Rotation::Clockwise90,
                    ..
                }
            )
        })
        .count()
}

/// Step 3: the book saved into the real book file and both PDFs written
/// through the export command's own core (`export_book`: ids resolved, the
/// PDF written, checked by `verify_pdf`, then moved into place), then each
/// checked once more.
#[test]
#[ignore]
fn step3_export_both_pdfs() {
    let Some(dirs) = env_dir(
        "STEP 3",
        &[
            "TIDINGS_ACCEPT_PHOTOS",
            "TIDINGS_ACCEPT_OUT",
            "TIDINGS_ACCEPT_ICC",
        ],
    ) else {
        return;
    };
    let (photos_dir, out, icc) = (&dirs[0], &dirs[1], &dirs[2]);
    let before = snapshot(photos_dir);
    let data = out.join(DATA_DIR);

    let state = AppState::default();
    let opened = open_book(&state, &data, &out.join(BOOK_FILE)).unwrap();
    assert!(
        opened.missing.is_empty(),
        "missing photos: {:?}",
        opened.missing
    );
    let known: std::collections::HashSet<&str> =
        opened.photos.iter().map(|p| p.id.as_str()).collect();

    let read = |name: &str| std::fs::read_to_string(out.join(name)).unwrap();
    let book_json = read("book.json");
    save_doc(&state, &book_json).unwrap();

    say("\n=== ACCEPTANCE STEP 3: export ===");
    say(&format!("library: {} photos", opened.photos.len()));
    let ways: [(&str, &str, Option<&Path>, Conformance); 3] = [
        (
            "cover-job.json",
            "2023 Blurb cover.pdf",
            Some(icc),
            Conformance::PdfX3,
        ),
        (
            "pages-job.json",
            "2023 Blurb pages.pdf",
            Some(icc),
            Conformance::PdfX3,
        ),
        ("plain-job.json", "2023 plain.pdf", None, Conformance::Plain),
    ];
    for (job_name, pdf_name, profile, conformance) in ways {
        let job: PrintJob = serde_json::from_str(&read(job_name)).unwrap();
        let ids = photo_ids(&job);
        let unknown: Vec<&String> = ids
            .iter()
            .filter(|id| !known.contains(id.as_str()))
            .collect();
        assert!(
            unknown.is_empty(),
            "{job_name} names photos the book does not have (was step 1 run again after step 2?): {unknown:?}"
        );
        let pdf = out.join(pdf_name);
        let started = Instant::now();
        let mut last = Instant::now();
        export_book(
            &state,
            &data,
            job.clone(),
            &fonts_dir(),
            profile,
            &pdf,
            &AtomicBool::new(false),
            &mut |done, total| {
                if done == total || last.elapsed().as_secs() >= 15 {
                    last = Instant::now();
                    say(&format!(
                        "  {pdf_name}: page {done} of {total} after {:.0} s",
                        started.elapsed().as_secs_f64()
                    ));
                }
            },
        )
        .unwrap_or_else(|e| panic!("{pdf_name}: {e:?}"));
        let took = started.elapsed();
        let check = Instant::now();
        verify_pdf(&pdf, &job, conformance).unwrap_or_else(|e| panic!("{pdf_name}: {e:?}"));
        let first = &job.pages[0];
        say(&format!("{pdf_name}:"));
        say(&format!("  pages: {}", job.pages.len()));
        say(&format!(
            "  page size: {} x {} pt, trim {} x {} pt at ({}, {})",
            first.width, first.height, first.trim.w, first.trim.h, first.trim.x, first.trim.y
        ));
        if job_name == "cover-job.json" {
            let g = cover_geometry(&job).expect("the cover job has a page");
            assert_eq!(g.height, 918.0, "the cover is 918 pt high");
            assert_eq!(g.trim_inset, 22.0, "the cover's trim is inset 22 pt");
            say(&format!(
                "  cover: page {} x {} pt = (1760 + spine {}) x 918, trim inset {} pt, spine {} pt",
                g.width, g.height, g.spine, g.trim_inset, g.spine
            ));
            // Step 2 gives the cover the wrap-photo design with a photo, and
            // the title down the spine when the spine is wide enough.
            assert_eq!(ids.len(), 1, "the cover carries one photo");
            say(&format!(
                "  cover: {} photo, {} turned (spine) text line(s)",
                ids.len(),
                turned_lines(&job)
            ));
        }
        if let Some(second) = job.pages.get(1).filter(|_| job_name == "plain-job.json") {
            say(&format!(
                "  (page 1 is the front cover; book pages are {} x {} pt)",
                second.width, second.height
            ));
        }
        say(&format!("  photo items: {}", ids.len()));
        say(&format!(
            "  file size: {} ({} bytes)",
            mib(std::fs::metadata(&pdf).unwrap().len()),
            std::fs::metadata(&pdf).unwrap().len()
        ));
        say(&format!(
            "  write and check: {:.1} s; verify_pdf again: {:.1} s",
            took.as_secs_f64(),
            check.elapsed().as_secs_f64()
        ));
        say(&format!("  conformance checked: {conformance:?}"));
    }

    let after = snapshot(photos_dir);
    assert_eq!(before, after, "the photo folder changed");
    say(&format!("photo folder unchanged: {} entries", after.len()));
}

/// The cover page's size, trim and spine, as Blurb's cover template has them:
/// (1760 + spine) x 918 pt, the trim inset by the 22 pt wrap.
#[derive(Debug, PartialEq)]
struct CoverGeometry {
    width: f64,
    height: f64,
    trim_inset: f64,
    spine: f64,
}

/// The first page of a cover job read as a Blurb cover.
fn cover_geometry(job: &PrintJob) -> Option<CoverGeometry> {
    let page = job.pages.first()?;
    Some(CoverGeometry {
        width: page.width,
        height: page.height,
        trim_inset: page.trim.x,
        spine: page.width - 1760.0,
    })
}

#[cfg(test)]
mod cover_geometry_tests {
    use super::*;

    fn job(width: f64, trim_x: f64) -> PrintJob {
        serde_json::from_value(serde_json::json!({
            "title": "t",
            "pages": [{
                "width": width, "height": 918.0,
                "trim": { "x": trim_x, "y": 22.0, "w": width - 44.0, "h": 874.0 },
                "items": []
            }]
        }))
        .unwrap()
    }

    #[test]
    fn the_spine_is_what_the_page_has_over_1760() {
        assert_eq!(
            cover_geometry(&job(1760.0 + 37.5, 22.0)),
            Some(CoverGeometry {
                width: 1797.5,
                height: 918.0,
                trim_inset: 22.0,
                spine: 37.5
            })
        );
    }

    #[test]
    fn a_job_with_no_pages_has_no_geometry() {
        let empty: PrintJob = serde_json::from_str(r#"{"title":"t","pages":[]}"#).unwrap();
        assert_eq!(cover_geometry(&empty), None);
    }
}
