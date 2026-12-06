//! Thumbnails: small and preview-sized JPEGs of photos, kept in the data
//! folder and made the first time they are asked for. Nothing is ever
//! written beside a photo.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use crate::import::Refused;
use crate::print::{CropFrac, prepare_photo};

/// How big a thumbnail is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThumbSize {
    /// 512 pixels on the long edge, for grids and strips.
    Small,
    /// 2048 pixels on the long edge, for the large view.
    Preview,
}

impl ThumbSize {
    /// The long edge in pixels.
    pub fn pixels(self) -> u32 {
        match self {
            ThumbSize::Small => 512,
            ThumbSize::Preview => 2048,
        }
    }

    fn letter(self) -> char {
        match self {
            ThumbSize::Small => 's',
            ThumbSize::Preview => 'p',
        }
    }
}

/// A hash of the parts, as 32 hex digits; the same on every run.
fn hash_hex(parts: &[&[u8]]) -> String {
    // Two FNV-1a 64-bit runs with different starting values.
    let mut a: u64 = 0xcbf2_9ce4_8422_2325;
    let mut b: u64 = 0x8422_2325_cbf2_9ce4;
    for part in parts {
        for &byte in *part {
            a = (a ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
            b = (b ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
        }
        // A separator, so ("ab", "c") and ("a", "bc") differ.
        a = (a ^ 0xff).wrapping_mul(0x0000_0100_0000_01b3);
        b = (b ^ 0xff).wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{a:016x}{b:016x}")
}

/// Changes whenever the way a thumbnail is made does, so old ones are not
/// served after the pipeline improves.
const PIPELINE_VERSION: u32 = 1;

fn thumb_key_with(version: u32, path: &str, bytes: u64, modified: i64) -> String {
    hash_hex(&[
        version.to_string().as_bytes(),
        path.as_bytes(),
        bytes.to_string().as_bytes(),
        modified.to_string().as_bytes(),
    ])
}

/// A counting semaphore: at most `size` holders at once.
struct Limiter {
    free: Mutex<usize>,
    freed: Condvar,
}

struct Permit<'a>(&'a Limiter);

impl Limiter {
    fn new(size: usize) -> Limiter {
        Limiter {
            free: Mutex::new(size.max(1)),
            freed: Condvar::new(),
        }
    }

    fn acquire(&self) -> Permit<'_> {
        let mut free = self.free.lock().unwrap_or_else(|e| e.into_inner());
        while *free == 0 {
            free = self.freed.wait(free).unwrap_or_else(|e| e.into_inner());
        }
        *free -= 1;
        Permit(self)
    }
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        *self.0.free.lock().unwrap_or_else(|e| e.into_inner()) += 1;
        self.0.freed.notify_one();
    }
}

/// How many thumbnails are made at once: the CPU count, at least 2.
fn decode_limit() -> usize {
    std::thread::available_parallelism().map_or(2, |n| n.get().max(2))
}

fn decoding() -> &'static Limiter {
    static LIMITER: OnceLock<Limiter> = OnceLock::new();
    LIMITER.get_or_init(|| Limiter::new(decode_limit()))
}

/// One lock per thumbnail being made, so a second request for it waits for
/// the first instead of decoding the photo again.
fn in_flight() -> &'static Mutex<HashMap<PathBuf, Arc<Mutex<()>>>> {
    static MAP: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    MAP.get_or_init(Default::default)
}

#[cfg(test)]
fn made_log() -> &'static Mutex<HashMap<PathBuf, usize>> {
    static LOG: OnceLock<Mutex<HashMap<PathBuf, usize>>> = OnceLock::new();
    LOG.get_or_init(Default::default)
}

#[cfg(test)]
fn made_count(dest: &Path) -> usize {
    made_log()
        .lock()
        .unwrap()
        .get(dest)
        .copied()
        .unwrap_or_default()
}

/// Makes the thumbnail at `dest` unless it is there, one at a time per
/// thumbnail and a few at a time overall.
fn ensure(dest: &Path, make_it: impl FnOnce() -> Result<(), Refused>) -> Result<(), Refused> {
    let lock = in_flight()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .entry(dest.to_path_buf())
        .or_default()
        .clone();
    let result = {
        let _mine = lock.lock().unwrap_or_else(|e| e.into_inner());
        if dest.is_file() {
            Ok(())
        } else {
            let _permit = decoding().acquire();
            #[cfg(test)]
            {
                *made_log()
                    .lock()
                    .unwrap()
                    .entry(dest.to_path_buf())
                    .or_default() += 1;
            }
            make_it()
        }
    };
    let mut map = in_flight().lock().unwrap_or_else(|e| e.into_inner());
    // Only the map and this call hold it: nobody else is waiting.
    if Arc::strong_count(&lock) == 2 {
        map.remove(dest);
    }
    result
}

/// Removes temporary files a crash left in the thumbs folder. Call once at
/// startup, before any thumbnail is made.
pub fn sweep_stale(data_dir: &Path) {
    let Ok(prefixes) = std::fs::read_dir(data_dir.join("thumbs")) else {
        return;
    };
    for prefix in prefixes.flatten() {
        let Ok(files) = std::fs::read_dir(prefix.path()) else {
            continue;
        };
        for file in files.flatten() {
            let path = file.path();
            let finished = path.extension().is_some_and(|e| e == "jpg");
            if path.is_file() && !finished {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// Where a thumbnail with `key` lives: `<data>/thumbs/<first two hex>/<key>_<s|p>.jpg`.
fn cache_path(data_dir: &Path, key: &str, size: ThumbSize) -> PathBuf {
    let prefix: String = key.chars().take(2).collect();
    data_dir
        .join("thumbs")
        .join(prefix)
        .join(format!("{key}_{}.jpg", size.letter()))
}

static TEMP: AtomicU64 = AtomicU64::new(0);

/// A name beside `dest` that no other call is using.
fn temp_beside(dest: &Path, ext: &str) -> PathBuf {
    let n = TEMP.fetch_add(1, Ordering::Relaxed);
    let name = dest.file_name().map(|n| n.to_string_lossy().into_owned());
    dest.with_file_name(format!(
        "{}.{}-{n}.{ext}",
        name.unwrap_or_default(),
        std::process::id()
    ))
}

fn unreadable(why: impl std::fmt::Display) -> Refused {
    Refused::Unreadable(format!("The thumbnail could not be made ({why})."))
}

/// Makes the JPEG of `source` at `dest`, writing to a temporary name first
/// so a half-written file is never seen.
fn make(source: &Path, dest: &Path, size: ThumbSize) -> Result<(), Refused> {
    let whole = CropFrac {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };
    // The printed size that asks `prepare_photo` for `pixels` at 300 ppi;
    // half a pixel under, so rounding up lands on `pixels`.
    let pt = (f64::from(size.pixels()) - 0.5) * 72.0 / 300.0;
    let prepared = prepare_photo(source, &whole, pt, pt).map_err(|e| match e {
        crate::PrintError::PhotoMissing { .. } => {
            Refused::Unreadable("The file is not there any more.".into())
        }
        other => unreadable(other),
    })?;
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(unreadable)?;
    }
    let part = temp_beside(dest, "part");
    let written = std::fs::write(&part, &prepared.jpeg).and_then(|()| std::fs::rename(&part, dest));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&part);
        return Err(unreadable(e));
    }
    Ok(())
}

/// The thumbnail of the photo file `source`, made if it is not there yet.
/// `bytes` and `modified` (Unix seconds) are the file's size and time as
/// the book remembers them: a changed photo gets a new thumbnail. The JPEG
/// is upright and in sRGB.
pub fn thumb(
    data_dir: &Path,
    source: &Path,
    bytes: u64,
    modified: i64,
    size: ThumbSize,
) -> Result<PathBuf, Refused> {
    let key = thumb_key_with(PIPELINE_VERSION, &source.to_string_lossy(), bytes, modified);
    let dest = cache_path(data_dir, &key, size);
    if dest.is_file() {
        return Ok(dest);
    }
    ensure(&dest, || make(source, &dest, size))?;
    Ok(dest)
}

/// The thumbnail of a pasted picture, whose PNG is held by the book. `key`
/// names the picture (its id).
pub fn thumb_from_png(
    data_dir: &Path,
    key: &str,
    png: &[u8],
    size: ThumbSize,
) -> Result<PathBuf, Refused> {
    let key = hash_hex(&[
        PIPELINE_VERSION.to_string().as_bytes(),
        b"pasted",
        key.as_bytes(),
    ]);
    let dest = cache_path(data_dir, &key, size);
    if dest.is_file() {
        return Ok(dest);
    }
    ensure(&dest, || {
        if let Some(dir) = dest.parent() {
            std::fs::create_dir_all(dir).map_err(unreadable)?;
        }
        // The picture is decoded from a file, like any other; this one lives
        // only for the call, in the data folder.
        let source = temp_beside(&dest, "png");
        std::fs::write(&source, png).map_err(unreadable)?;
        let made = make(&source, &dest, size);
        let _ = std::fs::remove_file(&source);
        made
    })?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures::{exif_block, write_jpeg_with};

    fn dims(path: &Path) -> (u32, u32) {
        image::ImageReader::open(path)
            .unwrap()
            .with_guessed_format()
            .unwrap()
            .into_dimensions()
            .unwrap()
    }

    fn near(got: (u32, u32), want: (u32, u32)) {
        assert!(
            got.0.abs_diff(want.0) <= 1 && got.1.abs_diff(want.1) <= 1,
            "got {got:?}, wanted {want:?}"
        );
    }

    #[test]
    fn a_small_thumb_is_512_on_the_long_edge_and_lives_under_the_data_folder() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        let src = d.path().join("big.jpg");
        write_jpeg_with(&src, 3000, 2000, None, None).unwrap();
        let t = thumb(&data, &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 341));
        assert!(t.starts_with(data.join("thumbs")));
        let name = t.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.ends_with("_s.jpg"));
        assert_eq!(t.parent().unwrap().file_name().unwrap(), &name[..2]);
        // Nothing was written beside the photo.
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 2);
        let p = thumb(&data, &src, 1, 1, ThumbSize::Preview).unwrap();
        near(dims(&p), (2048, 1365));
        assert!(p.to_string_lossy().ends_with("_p.jpg"));
    }

    #[test]
    fn a_second_call_returns_the_same_file_without_writing_it_again() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.jpg");
        write_jpeg_with(&src, 900, 600, None, None).unwrap();
        let first = thumb(d.path(), &src, 5, 7, ThumbSize::Small).unwrap();
        let stamp = std::fs::metadata(&first).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        let second = thumb(d.path(), &src, 5, 7, ThumbSize::Small).unwrap();
        assert_eq!(first, second);
        assert_eq!(
            std::fs::metadata(&second).unwrap().modified().unwrap(),
            stamp
        );
    }

    #[test]
    fn a_changed_modified_time_makes_a_new_file() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.jpg");
        write_jpeg_with(&src, 900, 600, None, None).unwrap();
        let first = thumb(d.path(), &src, 5, 7, ThumbSize::Small).unwrap();
        let second = thumb(d.path(), &src, 5, 8, ThumbSize::Small).unwrap();
        assert_ne!(first, second);
        assert!(first.is_file() && second.is_file());
    }

    #[test]
    fn an_orientation_6_photo_gives_an_upright_thumb() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("turned.jpg");
        let exif = exif_block(6, "2026:04:14 09:30:00");
        write_jpeg_with(&src, 900, 600, Some(&exif), None).unwrap();
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (341, 512));
    }

    #[test]
    fn a_vanished_source_is_unreadable_and_leaves_no_file() {
        let d = tempfile::tempdir().unwrap();
        let gone = d.path().join("gone.jpg");
        let r = thumb(d.path(), &gone, 1, 1, ThumbSize::Small);
        assert!(matches!(r, Err(Refused::Unreadable(_))), "{r:?}");
        assert!(!d.path().join("thumbs").exists() || !any_file(&d.path().join("thumbs")));
    }

    fn any_file(dir: &Path) -> bool {
        std::fs::read_dir(dir).unwrap().flatten().any(|e| {
            let p = e.path();
            p.is_file() || (p.is_dir() && any_file(&p))
        })
    }

    #[test]
    fn a_pasted_png_gets_a_thumb_and_leaves_no_temporary_file() {
        let d = tempfile::tempdir().unwrap();
        let mut png = Vec::new();
        image::RgbImage::new(1200, 800)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let t = thumb_from_png(d.path(), "abc", &png, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 341));
        assert_eq!(
            thumb_from_png(d.path(), "abc", &png, ThumbSize::Small).unwrap(),
            t
        );
        let files: Vec<_> = std::fs::read_dir(t.parent().unwrap()).unwrap().collect();
        assert_eq!(files.len(), 1);
    }

    #[test]
    fn a_bad_png_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let r = thumb_from_png(d.path(), "x", b"not a png", ThumbSize::Small);
        assert!(matches!(r, Err(Refused::Unreadable(_))));
    }

    #[test]
    fn the_key_is_stable() {
        assert_eq!(hash_hex(&[b"a"]), hash_hex(&[b"a"]));
        assert_ne!(hash_hex(&[b"ab", b"c"]), hash_hex(&[b"a", b"bc"]));
        assert_eq!(hash_hex(&[b"a"]).len(), 32);
    }

    #[test]
    fn the_limiter_never_lets_more_than_its_size_run_at_once() {
        let limiter = std::sync::Arc::new(Limiter::new(2));
        let now = std::sync::Arc::new(AtomicU64::new(0));
        let most = std::sync::Arc::new(AtomicU64::new(0));
        let threads: Vec<_> = (0..8)
            .map(|_| {
                let (limiter, now, most) = (limiter.clone(), now.clone(), most.clone());
                std::thread::spawn(move || {
                    let _permit = limiter.acquire();
                    let n = now.fetch_add(1, Ordering::SeqCst) + 1;
                    most.fetch_max(n, Ordering::SeqCst);
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    now.fetch_sub(1, Ordering::SeqCst);
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(most.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn the_limit_is_the_cpu_count_but_at_least_two() {
        assert!(decode_limit() >= 2);
    }

    #[test]
    fn two_requests_for_the_same_missing_thumb_decode_once() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.jpg");
        write_jpeg_with(&src, 1500, 1000, None, None).unwrap();
        let data = d.path().to_path_buf();
        let threads: Vec<_> = (0..4)
            .map(|_| {
                let (data, src) = (data.clone(), src.clone());
                std::thread::spawn(move || thumb(&data, &src, 9, 9, ThumbSize::Small).unwrap())
            })
            .collect();
        let paths: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
        assert!(paths.iter().all(|p| p == &paths[0]));
        assert_eq!(made_count(&paths[0]), 1);
    }

    #[test]
    fn the_cache_key_includes_the_pipeline_version() {
        let a = thumb_key_with(0, "p", 1, 1);
        let b = thumb_key_with(1, "p", 1, 1);
        assert_ne!(a, b);
        assert_eq!(a, thumb_key_with(0, "p", 1, 1));
    }

    #[test]
    fn sweeping_removes_stale_temporary_files_and_keeps_thumbnails() {
        let d = tempfile::tempdir().unwrap();
        let t = thumb_from_png(
            d.path(),
            "k",
            &{
                let mut png = Vec::new();
                image::RgbImage::new(20, 10)
                    .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
                    .unwrap();
                png
            },
            ThumbSize::Small,
        )
        .unwrap();
        let dir = t.parent().unwrap();
        std::fs::write(dir.join("x_s.jpg.12-3.part"), b"half").unwrap();
        std::fs::write(dir.join("x_s.jpg.12-4.png"), b"png").unwrap();
        sweep_stale(d.path());
        assert!(t.is_file());
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 1);
        sweep_stale(&d.path().join("nothing-here"));
    }
}
