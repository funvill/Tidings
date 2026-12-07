//! The function behind the `export_pdf` command, without a window.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use tidings_core::PrintError;
use tidings_core::fixtures::{stand_in_profile, write_test_photos};
use tidings_core::print::{
    Align, Color, Conformance, CropFrac, FontKey, PrintItem, PrintJob, PrintPage, RectPt, Rotation,
    verify_pdf,
};
use tidings_lib::commands::{remember_blurb_profile, run_export, run_export_checked};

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
                rotate: Rotation::None,
            },
        ],
    }
}

/// A CMYK printer profile, because the pages print black as CMYK ink: the
/// Windows `RSWOP.icm` when it is there (never copied into the repository),
/// otherwise the core's stand-in.
fn profile(dir: &Path) -> PathBuf {
    let rswop = Path::new(r"C:\Windows\System32\spool\drivers\color\RSWOP.icm");
    let bytes = std::fs::read(rswop).unwrap_or_else(|_| stand_in_profile(2, b"CMYK"));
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
        Some(&profile(dir.path())),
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
        Some(&profile(dir.path())),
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
        Some(&profile(dir.path())),
        &out,
        &cancel,
        &mut |_, _| cancel.store(true, Ordering::SeqCst),
    )
    .unwrap_err();
    assert_eq!(problem.kind, "Cancelled");
    assert!(!out.exists());
}

#[test]
fn a_file_that_is_not_a_profile_is_refused_before_writing() {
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
        Some(&not_icc),
        &dir.path().join("book.pdf"),
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "ProfileUnusable");
    assert!(!dir.path().join("book.pdf").exists());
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
        Some(&dir.path().join("missing.icc")),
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
        Some(&profile(dir.path())),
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

#[test]
fn a_cancel_after_the_last_page_still_stops_before_the_file_is_named() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "One page".into(),
        pages: vec![page(&photos[0])],
    };
    let out = dir.path().join("book.pdf");
    let cancel = AtomicBool::new(false);
    // The cancel comes while the finished file is checked, after every page.
    let problem = run_export_checked(
        &job,
        &fonts_dir(),
        Some(&profile(dir.path())),
        &out,
        &cancel,
        &mut |_, _| {},
        &|_| {
            cancel.store(true, Ordering::SeqCst);
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(problem.kind, "Cancelled");
    assert!(!out.exists());
    let names: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.iter().all(|n| !n.contains(".new")), "{names:?}");
}

#[test]
fn an_export_clears_its_own_leftovers_from_a_run_that_was_cut_off() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("book.pdf");
    // What a run killed mid-write leaves, and a file of the person's own.
    std::fs::write(dir.path().join("book.pdf.new"), b"half").unwrap();
    std::fs::write(dir.path().join("book.pdf.new.part"), b"half").unwrap();
    std::fs::write(dir.path().join("other.pdf.new"), b"not ours").unwrap();
    let job = PrintJob {
        title: "Empty".into(),
        pages: vec![],
    };
    // Even a run that stops before writing (no fonts) clears them.
    let _ = run_export(
        &job,
        &dir.path().join("no-fonts"),
        None,
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    );
    assert!(!dir.path().join("book.pdf.new").exists());
    assert!(!dir.path().join("book.pdf.new.part").exists());
    assert!(dir.path().join("other.pdf.new").exists());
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
            Some(&icc),
            &dir.join(format!("tidings-test-book-{name}.pdf")),
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
    }
}

/// One page in sRGB only, as the plain PDF's print list makes it.
fn plain_page(photo: &Path) -> PrintPage {
    let mut p = page(photo);
    p.width = 846.0;
    p.height = 846.0;
    p.trim.y = 0.0;
    if let PrintItem::TextLine { color, .. } = &mut p.items[1] {
        *color = Color::Srgb { r: 0, g: 0, b: 0 };
    }
    p
}

#[test]
fn writes_and_checks_the_plain_pdf_with_no_profile() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 2).unwrap();
    let job = PrintJob {
        title: "Plain".into(),
        pages: vec![plain_page(&photos[0]), plain_page(&photos[1])],
    };
    let out = dir.path().join("plain.pdf");
    run_export(
        &job,
        &fonts_dir(),
        None,
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap();
    verify_pdf(&out, &job, Conformance::Plain).unwrap();
    assert!(verify_pdf(&out, &job, Conformance::PdfX3).is_err());
}

#[test]
fn the_plain_pdf_refuses_black_ink_and_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "Ink".into(),
        pages: vec![page(&photos[0])],
    };
    let out = dir.path().join("plain.pdf");
    let problem = run_export(
        &job,
        &fonts_dir(),
        None,
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "ProfileUnusable");
    assert!(!out.exists());
}

#[test]
fn a_cmyk_profile_is_remembered_and_others_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let cmyk = profile(dir.path());
    remember_blurb_profile(&data, &cmyk).unwrap();
    let saved = || tidings_core::appdata::load_settings_in(&data).blurb_profile;
    assert_eq!(saved(), Some(cmyk.display().to_string()));

    let rgb = dir.path().join("sRGB.icc");
    std::fs::write(&rgb, tidings_core::print::pdf::srgb_profile()).unwrap();
    let problem = remember_blurb_profile(&data, &rgb).unwrap_err();
    assert_eq!(problem.kind, "ProfileUnusable");
    assert!(problem.detail.contains("RGB"), "{}", problem.detail);
    let gone = remember_blurb_profile(&data, &dir.path().join("gone.icc")).unwrap_err();
    assert_eq!(gone.kind, "ProfileUnreadable");
    let junk = dir.path().join("junk.icc");
    std::fs::write(&junk, b"not a profile").unwrap();
    assert_eq!(
        remember_blurb_profile(&data, &junk).unwrap_err().kind,
        "ProfileUnusable"
    );
    // The refusals left the remembered profile as it was.
    assert_eq!(saved(), Some(cmyk.display().to_string()));
}

#[test]
fn an_output_that_is_not_a_pdf_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "One".into(),
        pages: vec![plain_page(&photos[0])],
    };
    for name in ["book.txt", "book", "book.pdf.exe", "book.pdf "] {
        let out = dir.path().join(name);
        let problem = run_export(
            &job,
            &fonts_dir(),
            None,
            &out,
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap_err();
        assert_eq!(problem.kind, "Write", "{name}");
        assert!(problem.detail.contains(".pdf"), "{}", problem.detail);
        assert!(!out.exists());
    }
    let upper = dir.path().join("BOOK.PDF");
    run_export(
        &job,
        &fonts_dir(),
        None,
        &upper,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap();
}

#[test]
fn a_profile_given_must_be_cmyk_even_when_no_black_is_printed() {
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "sRGB only".into(),
        pages: vec![plain_page(&photos[0])],
    };
    let rgb = dir.path().join("sRGB.icc");
    std::fs::write(&rgb, tidings_core::print::pdf::srgb_profile()).unwrap();
    let out = dir.path().join("book.pdf");
    let problem = run_export(
        &job,
        &fonts_dir(),
        Some(&rgb),
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    assert_eq!(problem.kind, "ProfileUnusable");
    assert!(problem.detail.contains("RGB"), "{}", problem.detail);
    assert!(!out.exists());
}

/// A target another program holds open (as a PDF reader does on Windows)
/// says so in words, and is left as it was.
#[cfg(windows)]
#[test]
fn a_target_open_in_another_program_says_so() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 1).unwrap();
    let job = PrintJob {
        title: "Locked".into(),
        pages: vec![plain_page(&photos[0])],
    };
    let out = dir.path().join("book.pdf");
    std::fs::write(&out, b"the earlier file").unwrap();
    let held = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(1) // FILE_SHARE_READ only: no delete, no rename over it
        .open(&out)
        .unwrap();
    let problem = run_export(
        &job,
        &fonts_dir(),
        None,
        &out,
        &AtomicBool::new(false),
        &mut |_, _| {},
    )
    .unwrap_err();
    drop(held);
    assert_eq!(problem.kind, "Write");
    assert!(
        problem
            .detail
            .contains("it is open in another program. Close it and export again"),
        "{}",
        problem.detail
    );
    assert_eq!(std::fs::read(&out).unwrap(), b"the earlier file");
    let names: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.iter().all(|n| !n.contains(".new")), "{names:?}");
}

// ---------------------------------------------------------- photo ids

mod by_id {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};

    use tidings_core::fixtures::write_test_photos;
    use tidings_core::import::PhotoSource;
    use tidings_core::print::{PrintItem, PrintJob};
    use tidings_lib::books::{add_pasted_png, add_photos, new_book};
    use tidings_lib::commands::export_book;
    use tidings_lib::print_photos::resolve_photos;
    use tidings_lib::state::AppState;

    use super::{Conformance, fonts_dir, page, profile};

    struct Rig {
        dir: tempfile::TempDir,
        state: AppState,
    }

    impl Rig {
        fn new() -> Rig {
            Rig {
                dir: tempfile::tempdir().unwrap(),
                state: AppState::default(),
            }
        }
        fn data(&self) -> PathBuf {
            self.dir.path().join("data")
        }
        fn out(&self) -> PathBuf {
            self.dir.path().join("out").join("book.pdf")
        }
        fn open(&self) {
            std::fs::create_dir_all(self.dir.path().join("out")).unwrap();
            new_book(
                &self.state,
                &self.data(),
                &self.dir.path().join("b.tidings"),
                "{}",
                true,
            )
            .unwrap();
        }
        fn paste(&self) -> String {
            let mut png = Vec::new();
            image::RgbImage::from_pixel(60, 40, image::Rgb([200, 30, 30]))
                .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
                .unwrap();
            add_pasted_png(&self.state, &png).unwrap().id
        }
        /// What is left in the data folder's temporary area.
        fn temp_left(&self) -> Vec<PathBuf> {
            let temp = self.data().join("temp");
            let mut left = Vec::new();
            let mut stack = vec![temp];
            while let Some(dir) = stack.pop() {
                let Ok(entries) = std::fs::read_dir(&dir) else {
                    continue;
                };
                for e in entries {
                    let p = e.unwrap().path();
                    if p.is_dir() {
                        stack.push(p.clone());
                    }
                    left.push(p);
                }
            }
            left
        }
        fn export(
            &self,
            job: PrintJob,
            cancel: &AtomicBool,
            on_progress: &mut dyn FnMut(usize, usize),
        ) -> Result<(), tidings_core::ExportProblem> {
            export_book(
                &self.state,
                &self.data(),
                job,
                &fonts_dir(),
                Some(&profile(self.dir.path())),
                &self.out(),
                cancel,
                on_progress,
            )
        }
    }

    /// A one-page job whose photo is at `path`.
    fn job_at(path: &str) -> PrintJob {
        let mut p = page(Path::new(path));
        if let PrintItem::Photo { path: at, .. } = &mut p.items[0] {
            *at = path.to_string();
        }
        PrintJob {
            title: "By id".into(),
            pages: vec![p],
        }
    }

    fn paths(job: &PrintJob) -> Vec<String> {
        job.pages
            .iter()
            .flat_map(|p| &p.items)
            .filter_map(|it| match it {
                PrintItem::Photo { path, .. } => Some(path.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn an_id_not_in_the_library_is_photo_missing() {
        let rig = Rig::new();
        rig.open();
        let problem = rig
            .export(
                job_at("photo:nope"),
                &AtomicBool::new(false),
                &mut |_, _| {},
            )
            .unwrap_err();
        assert_eq!(problem.kind, "PhotoMissing");
        assert!(problem.detail.contains("nope"), "{}", problem.detail);
        assert!(!rig.out().exists());
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    #[test]
    fn an_id_with_no_book_open_is_photo_missing() {
        let rig = Rig::new();
        std::fs::create_dir_all(rig.dir.path().join("out")).unwrap();
        let problem = rig
            .export(
                job_at("photo:nope"),
                &AtomicBool::new(false),
                &mut |_, _| {},
            )
            .unwrap_err();
        assert_eq!(problem.kind, "PhotoMissing");
    }

    #[test]
    fn a_pasted_picture_is_exported_and_its_temporary_file_is_gone_afterwards() {
        let rig = Rig::new();
        rig.open();
        let id = rig.paste();
        let mut seen_temp = Vec::new();
        let mut book_free = true;
        rig.export(
            job_at(&format!("photo:{id}")),
            &AtomicBool::new(false),
            &mut |_, _| {
                seen_temp = rig.temp_left();
                // the book is not held while the PDF is written
                book_free &= rig.state.book.try_lock().is_ok();
            },
        )
        .unwrap();
        assert!(rig.out().exists());
        assert!(
            seen_temp
                .iter()
                .any(|p| p.extension().is_some_and(|e| e == "png")),
            "{seen_temp:?}"
        );
        assert!(book_free);
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    #[test]
    fn a_photo_file_is_exported_from_its_own_path() {
        let rig = Rig::new();
        rig.open();
        let files = write_test_photos(&rig.dir.path().join("photos"), 1).unwrap();
        let added = add_photos(&rig.state, &files).unwrap();
        let id = added.added[0].id.clone();
        rig.export(
            job_at(&format!("photo:{id}")),
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
        assert!(rig.out().exists());
        assert!(rig.temp_left().is_empty());
    }

    #[test]
    fn a_cancel_removes_the_temporary_files() {
        let rig = Rig::new();
        rig.open();
        let id = rig.paste();
        let mut job = job_at(&format!("photo:{id}"));
        job.pages.push(job.pages[0].clone());
        let cancel = AtomicBool::new(false);
        let problem = rig
            .export(job, &cancel, &mut |_, _| {
                cancel.store(true, Ordering::SeqCst)
            })
            .unwrap_err();
        assert_eq!(problem.kind, "Cancelled");
        assert!(!rig.out().exists());
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    #[test]
    fn a_failure_while_writing_removes_the_temporary_files() {
        let rig = Rig::new();
        rig.open();
        let id = rig.paste();
        let mut job = job_at(&format!("photo:{id}"));
        let gone = rig.dir.path().join("gone.jpg");
        job.pages
            .push(job_at(&gone.display().to_string()).pages.remove(0));
        let problem = rig
            .export(job, &AtomicBool::new(false), &mut |_, _| {})
            .unwrap_err();
        assert_eq!(problem.kind, "PhotoMissing");
        assert!(problem.detail.contains("gone.jpg"));
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    #[test]
    fn a_failure_while_resolving_removes_the_temporary_files() {
        let rig = Rig::new();
        rig.open();
        let id = rig.paste();
        let mut job = job_at(&format!("photo:{id}"));
        job.pages.push(job_at("photo:nope").pages.remove(0));
        let problem = rig
            .export(job, &AtomicBool::new(false), &mut |_, _| {})
            .unwrap_err();
        assert_eq!(problem.kind, "PhotoMissing");
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    #[test]
    fn plain_paths_pass_through_with_no_book_open() {
        let rig = Rig::new();
        std::fs::create_dir_all(rig.dir.path().join("out")).unwrap();
        let files = write_test_photos(&rig.dir.path().join("photos"), 1).unwrap();
        rig.export(
            job_at(&files[0].display().to_string()),
            &AtomicBool::new(false),
            &mut |_, _| {},
        )
        .unwrap();
        assert!(rig.out().exists());
    }

    #[test]
    fn resolving_rewrites_ids_writes_each_pasted_picture_once_and_releases_the_book() {
        let rig = Rig::new();
        rig.open();
        let pasted = rig.paste();
        let files = write_test_photos(&rig.dir.path().join("photos"), 1).unwrap();
        let file_id = add_photos(&rig.state, &files).unwrap().added[0].id.clone();
        let plain = rig.dir.path().join("elsewhere.jpg").display().to_string();
        let mut job = job_at(&format!("photo:{pasted}"));
        for path in [
            format!("photo:{pasted}"),
            format!("photo:{file_id}"),
            plain.clone(),
        ] {
            job.pages.push(job_at(&path).pages.remove(0));
        }
        let temp = resolve_photos(&rig.state, &rig.data(), &mut job).unwrap();
        assert!(rig.state.book.try_lock().is_ok());
        let got = paths(&job);
        assert_eq!(got[0], got[1]);
        assert!(got[0].ends_with(".png"));
        assert!(Path::new(&got[0]).starts_with(rig.data().join("temp")));
        assert!(Path::new(&got[0]).is_file());
        let record = rig.state.lock().as_ref().unwrap().photos[&file_id].clone();
        let PhotoSource::File { path } = record.source else {
            panic!("not a file")
        };
        assert_eq!(got[2], path);
        assert_eq!(got[3], plain);
        let pngs = rig
            .temp_left()
            .into_iter()
            .filter(|p| p.extension().is_some_and(|e| e == "png"))
            .count();
        assert_eq!(pngs, 1);
        drop(temp);
        assert!(rig.temp_left().is_empty(), "{:?}", rig.temp_left());
    }

    /// The fixture book's jobs from the page's real print list builders,
    /// committed in `tests/fixtures/export` (`ui/src/book/exportFixture.test.ts`
    /// fails when they are stale), written both ways through the command's
    /// core: Blurb's with a CMYK printer profile (the Windows one, or the
    /// stand-in when it is not there) and the plain PDF, each checked by
    /// `verify_pdf`; the Blurb cover too. The photos are generated, never
    /// real ones.
    #[test]
    fn exports_the_fixture_book_both_ways() {
        let jobs = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/export");
        let rig = Rig::new();
        rig.open();
        let files = write_test_photos(&rig.dir.path().join("photos"), 4).unwrap();
        let added = add_photos(&rig.state, &files).unwrap().added;
        let load = |name: &str| -> PrintJob {
            let mut json = std::fs::read_to_string(jobs.join(format!("{name}.json"))).unwrap();
            for (n, record) in added.iter().enumerate() {
                let placeholder = format!("\"photo:p{}\"", n + 1);
                json = json.replace(&placeholder, &format!("\"photo:{}\"", record.id));
            }
            serde_json::from_str(&json).unwrap()
        };
        let icc = profile(rig.dir.path());
        let ways: [(&str, Option<&Path>, Conformance); 3] = [
            ("plain", None, Conformance::Plain),
            ("blurb", Some(&icc), Conformance::PdfX3),
            ("cover", Some(&icc), Conformance::PdfX3),
        ];
        for (name, icc, conformance) in ways {
            let job = load(name);
            assert!(!job.pages.is_empty(), "{name}");
            assert!(paths(&job).iter().all(|p| !p.contains("photo:p")), "{name}");
            let out = rig.dir.path().join(format!("fixture {name}.pdf"));
            export_book(
                &rig.state,
                &rig.data(),
                job.clone(),
                &fonts_dir(),
                icc,
                &out,
                &AtomicBool::new(false),
                &mut |_, _| {},
            )
            .unwrap_or_else(|e| panic!("{name}: {e:?}"));
            tidings_core::print::verify_pdf(&out, &job, conformance)
                .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        }
    }
}
