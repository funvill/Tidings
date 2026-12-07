//! How long thumbnails take on real photos. Not part of the gate: run it by
//! hand, in release, with the photos and a scratch folder in the environment:
//!
//! ```text
//! TIDINGS_BENCH_PHOTOS=/path/to/jpegs TIDINGS_BENCH_DATA=/path/to/scratch \
//!   cargo test --release -p tidings-core --test thumb_bench -- --ignored --nocapture
//! ```
//!
//! The photos are only ever read. Thumbnails are written under
//! `TIDINGS_BENCH_DATA`, whose `thumbs` folder is emptied first, so put it somewhere of its
//! own, never in or beside the photos. `TIDINGS_BENCH_COUNT` (default 8) is
//! how many photos are timed. It also hashes what the print path makes, so a
//! run before and after a change shows whether printing changed.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use tidings_core::print::{CropFrac, prepare_photo};
use tidings_core::thumbs::{ThumbSize, thumb};

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}

fn jpegs(dir: &Path, count: usize) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("jpg") || e.eq_ignore_ascii_case("jpeg"))
        })
        .collect();
    all.sort();
    all.truncate(count);
    all
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn report(what: &str, times: &[Duration]) {
    let mut sorted: Vec<f64> = times.iter().copied().map(ms).collect();
    sorted.sort_by(f64::total_cmp);
    let mean = sorted.iter().sum::<f64>() / sorted.len() as f64;
    println!(
        "{what:<28} mean {mean:8.1} ms   median {:8.1} ms   max {:8.1} ms",
        sorted[sorted.len() / 2],
        sorted[sorted.len() - 1]
    );
}

fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, &b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

#[test]
#[ignore = "run by hand on real photos; see the top of this file"]
fn thumbnail_timings_on_real_photos() {
    let (Some(photos), Some(data)) = (
        env_dir("TIDINGS_BENCH_PHOTOS"),
        env_dir("TIDINGS_BENCH_DATA"),
    ) else {
        println!("TIDINGS_BENCH_PHOTOS and TIDINGS_BENCH_DATA are not set; nothing timed");
        return;
    };
    std::fs::create_dir_all(&data).unwrap();
    let (p, d) = (photos.canonicalize().unwrap(), data.canonicalize().unwrap());
    assert!(
        !d.starts_with(&p) && !p.starts_with(&d),
        "the scratch folder and the photos folder must not hold each other"
    );
    // Only the thumbnails this run made are ever removed.
    let made = data.join("thumbs");
    let count = std::env::var("TIDINGS_BENCH_COUNT")
        .ok()
        .and_then(|c| c.parse().ok())
        .unwrap_or(8);
    let _ = std::fs::remove_dir_all(&made);
    let files = jpegs(&photos, count);
    assert!(!files.is_empty(), "no JPEGs in TIDINGS_BENCH_PHOTOS");

    let (mut small, mut preview, mut warm, mut print) = (vec![], vec![], vec![], vec![]);
    let mut print_hash = 0u64;
    for (i, f) in files.iter().enumerate() {
        let key = i as i64;
        let t = Instant::now();
        thumb(&data, f, 1, key, ThumbSize::Small).unwrap();
        small.push(t.elapsed());
        let t = Instant::now();
        thumb(&data, f, 1, key, ThumbSize::Preview).unwrap();
        preview.push(t.elapsed());
        let t = Instant::now();
        let p = thumb(&data, f, 1, key, ThumbSize::Small).unwrap();
        std::fs::read(p).unwrap();
        warm.push(t.elapsed());
        // A 6 x 4 inch print of the whole photo.
        let whole = CropFrac {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        };
        let t = Instant::now();
        let out = prepare_photo(f, &whole, 432.0, 288.0).unwrap();
        print.push(t.elapsed());
        print_hash ^= fnv(&out.jpeg).rotate_left(i as u32);
    }
    println!("{} photos", files.len());
    report("cold thumb (512)", &small);
    report("cold preview (1920)", &preview);
    report("warm thumb (read)", &warm);
    report("print 6x4in (unchanged path)", &print);
    println!("print output hash {print_hash:016x}");

    // Many at once, as the library asks when a book opens.
    let _ = std::fs::remove_dir_all(&made);
    let t = Instant::now();
    std::thread::scope(|s| {
        for (i, f) in files.iter().enumerate() {
            let data = &data;
            s.spawn(move || thumb(data, f, 2, i as i64, ThumbSize::Small).unwrap());
        }
    });
    println!(
        "{} cold thumbs asked at once: {:.1} ms in all",
        files.len(),
        ms(t.elapsed())
    );
}
