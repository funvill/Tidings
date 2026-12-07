//! Thumbnails: small and preview-sized JPEGs of photos, kept in the data
//! folder and made the first time they are asked for. Nothing is ever
//! written beside a photo.

use std::collections::HashMap;
use std::io::Cursor;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use fast_image_resize::images::Image;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::metadata::Orientation;
use image::{DynamicImage, GrayImage, ImageDecoder, ImageReader, RgbImage};
use jpeg_encoder::{ColorType, Encoder};

use crate::import::Refused;
use crate::print::photo::{flatten_on_white, to_srgb};

/// How big a thumbnail is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThumbSize {
    /// 512 pixels on the long edge, for grids and strips.
    Small,
    /// 1920 pixels on the long edge, for the large view: small enough that a
    /// 12 MP photo (about 4000 on the long edge) decodes at half scale.
    Preview,
}

impl ThumbSize {
    /// The long edge in pixels.
    pub fn pixels(self) -> u32 {
        match self {
            ThumbSize::Small => 512,
            ThumbSize::Preview => 1920,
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
/// 2: decoded scaled down, a bilinear shrink, quality 85.
/// 3: previews 1920 on the long edge, not 2048.
const PIPELINE_VERSION: u32 = 3;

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

/// How many thumbnails are made at once: one less than the CPU count, so
/// the window always has a core, and at least one.
fn decode_limit() -> usize {
    decode_limit_for(std::thread::available_parallelism().ok().map(|n| n.get()))
}

fn decode_limit_for(cpus: Option<usize>) -> usize {
    cpus.map_or(1, |n| n.saturating_sub(1).max(1))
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

/// The JPEG quality of a thumbnail. Thumbnails are for the screen only;
/// printing reads the photo itself (`print::prepare_photo`).
const QUALITY: u8 = 85;

/// A JPEG decoded at a reduced scale, with what is needed to finish it.
struct ScaledJpeg {
    pixels: RgbImage,
    icc: Option<Vec<u8>>,
    orientation: Option<Orientation>,
}

/// Decodes a JPEG at the smallest of 1/8, 1/4 or 1/2 that is still at least
/// `long_edge` on its long side, so a thumbnail never decodes every pixel
/// of a large photo. `None` when that would be full size, when the JPEG is
/// not 8-bit RGB or grey (CMYK is left to the usual decoder, which reads it
/// the way the print path does), or on any error.
fn decode_scaled_jpeg(bytes: &[u8], long_edge: u32) -> Option<ScaledJpeg> {
    use jpeg_decoder::{Decoder, PixelFormat};
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return None;
    }
    // The bytes come from the user's files; a library panic is a refusal.
    catch_unwind(AssertUnwindSafe(|| {
        let mut decoder = Decoder::new(bytes);
        decoder.read_info().ok()?;
        let info = decoder.info()?;
        if !matches!(info.pixel_format, PixelFormat::RGB24 | PixelFormat::L8) {
            return None;
        }
        let want = u16::try_from(long_edge).unwrap_or(u16::MAX);
        let (w, h) = decoder.scale(want, want).ok()?;
        if (w, h) == (info.width, info.height) {
            return None;
        }
        let data = decoder.decode().ok()?;
        let (w, h) = (u32::from(w), u32::from(h));
        let pixels = match info.pixel_format {
            PixelFormat::RGB24 => RgbImage::from_raw(w, h, data)?,
            _ => DynamicImage::ImageLuma8(GrayImage::from_raw(w, h, data)?).into_rgb8(),
        };
        Some(ScaledJpeg {
            pixels,
            icc: decoder.icc_profile(),
            orientation: decoder.exif_data().and_then(Orientation::from_exif_chunk),
        })
    }))
    .ok()
    .flatten()
}

/// Decodes any picture whole, upright. Transparency is laid on white after
/// the colours are converted, as in print. The profile comes back when it
/// is still to be applied.
fn decode_whole(bytes: &[u8]) -> Result<(RgbImage, Option<Vec<u8>>), Refused> {
    let mut decoder = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(unreadable)?
        .into_decoder()
        .map_err(unreadable)?;
    let orientation = decoder.orientation().ok();
    let icc = decoder.icc_profile().ok().flatten();
    let mut img = DynamicImage::from_decoder(decoder).map_err(unreadable)?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    if !img.color().has_alpha() {
        return Ok((img.into_rgb8(), icc));
    }
    let mut rgba = img.into_rgba8();
    if let Some(icc) = icc.as_deref() {
        to_srgb(&mut rgba, icc);
    }
    Ok((flatten_on_white(&rgba), None))
}

/// Shrinks to fit a `long_edge` square, never enlarging. Bilinear, which
/// for a shrink averages every source pixel under each output pixel: fast,
/// and plenty for the screen.
fn shrink_for_screen(img: RgbImage, long_edge: u32) -> Result<RgbImage, Refused> {
    let (w, h) = img.dimensions();
    if w <= long_edge && h <= long_edge {
        return Ok(img);
    }
    let scale = f64::from(long_edge) / f64::from(w.max(h));
    let nw = ((f64::from(w) * scale).round() as u32).clamp(1, long_edge.min(w));
    let nh = ((f64::from(h) * scale).round() as u32).clamp(1, long_edge.min(h));
    let src = Image::from_vec_u8(w, h, img.into_raw(), PixelType::U8x3).map_err(unreadable)?;
    let mut dst = Image::new(nw, nh, PixelType::U8x3);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Bilinear));
    Resizer::new()
        .resize(&src, &mut dst, &options)
        .map_err(unreadable)?;
    RgbImage::from_raw(nw, nh, dst.into_vec()).ok_or_else(|| unreadable("a wrong size"))
}

/// The thumbnail JPEG of a picture's bytes: upright, in sRGB, no larger
/// than `long_edge`, transparency on white.
fn screen_jpeg(bytes: &[u8], long_edge: u32) -> Result<Vec<u8>, Refused> {
    let (rgb, icc) = match decode_scaled_jpeg(bytes, long_edge) {
        Some(scaled) => {
            let mut img = DynamicImage::ImageRgb8(scaled.pixels);
            if let Some(o) = scaled.orientation {
                img.apply_orientation(o);
            }
            (img.into_rgb8(), scaled.icc)
        }
        None => decode_whole(bytes)?,
    };
    let mut rgb = shrink_for_screen(rgb, long_edge)?;
    // Converted after the shrink: far fewer pixels, and no visible change.
    if let Some(icc) = icc.as_deref() {
        let mut rgba = DynamicImage::ImageRgb8(rgb).into_rgba8();
        to_srgb(&mut rgba, icc);
        rgb = DynamicImage::ImageRgba8(rgba).into_rgb8();
    }
    let (w, h) = rgb.dimensions();
    let (Ok(w16), Ok(h16)) = (u16::try_from(w), u16::try_from(h)) else {
        return Err(unreadable("too large"));
    };
    let mut jpeg = Vec::new();
    Encoder::new(&mut jpeg, QUALITY)
        .encode(rgb.as_raw(), w16, h16, ColorType::Rgb)
        .map_err(unreadable)?;
    Ok(jpeg)
}

/// Writes `jpeg` at `dest`, to a temporary name first so a half-written
/// file is never seen.
fn store(jpeg: &[u8], dest: &Path) -> Result<(), Refused> {
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(unreadable)?;
    }
    let part = temp_beside(dest, "part");
    let written = std::fs::write(&part, jpeg).and_then(|()| std::fs::rename(&part, dest));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&part);
        return Err(unreadable(e));
    }
    Ok(())
}

/// Makes the thumbnail of the photo file `source` at `dest`.
fn make(source: &Path, dest: &Path, size: ThumbSize) -> Result<(), Refused> {
    let bytes = std::fs::read(source).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            Refused::Unreadable("The file is not there any more.".into())
        } else {
            unreadable(e)
        }
    })?;
    store(&screen_jpeg(&bytes, size.pixels())?, dest)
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
    let _asking = Asking::start();
    ensure(&dest, || make(source, &dest, size))?;
    Ok(dest)
}

/// How many thumbnails the window is waiting for right now. Background
/// warming holds back while any are.
static ASKING: AtomicU64 = AtomicU64::new(0);

/// Counts one wait of the window's for a thumbnail, while it lives.
struct Asking;

impl Asking {
    fn start() -> Asking {
        ASKING.fetch_add(1, Ordering::SeqCst);
        Asking
    }
}

impl Drop for Asking {
    fn drop(&mut self) {
        ASKING.fetch_sub(1, Ordering::SeqCst);
    }
}

/// A photo file whose small thumbnail may be made ahead of time.
#[derive(Clone, Debug)]
pub struct WarmJob {
    pub source: PathBuf,
    /// The file's size and time as the book remembers them (see [`thumb`]).
    pub bytes: u64,
    pub modified: i64,
}

#[derive(Default)]
struct WarmQueue {
    jobs: std::collections::VecDeque<(PathBuf, WarmJob)>,
    running: usize,
}

struct WarmShared {
    queue: Mutex<WarmQueue>,
    idle: Condvar,
    workers: usize,
}

/// Makes small thumbnails in the background, in the order given, so the
/// library finds them made when it scrolls. A few threads, fewer than the
/// decode limit, so a thumbnail on screen never waits behind a full set of
/// them; and each holds back while the window is waiting for one.
pub struct Warmer(Arc<WarmShared>);

/// Half the decodes, at least one.
fn warm_workers_for(decode_limit: usize) -> usize {
    (decode_limit / 2).max(1)
}

impl Warmer {
    fn new(workers: usize) -> Warmer {
        Warmer(Arc::new(WarmShared {
            queue: Mutex::default(),
            idle: Condvar::new(),
            workers: workers.max(1),
        }))
    }

    fn queue(&self) -> std::sync::MutexGuard<'_, WarmQueue> {
        self.0.queue.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Queues the small thumbnails of `jobs`, after any already queued.
    pub fn add(&self, data_dir: &Path, jobs: impl IntoIterator<Item = WarmJob>) {
        let mut queue = self.queue();
        queue
            .jobs
            .extend(jobs.into_iter().map(|j| (data_dir.to_path_buf(), j)));
        while queue.running < self.0.workers && queue.running < queue.jobs.len() {
            queue.running += 1;
            let shared = self.0.clone();
            let started = std::thread::Builder::new()
                .name("tidings-thumbs".into())
                .spawn(move || warm_worker(&shared));
            if started.is_err() {
                queue.running -= 1;
                break;
            }
        }
    }

    /// Drops every thumbnail not yet started; done when a book closes or
    /// another opens. One already being made is finished.
    pub fn stop(&self) {
        self.queue().jobs.clear();
    }

    /// Waits until nothing is queued or being made.
    #[cfg(test)]
    fn wait_idle(&self) {
        let mut queue = self.queue();
        while queue.running > 0 {
            queue = self.0.idle.wait(queue).unwrap_or_else(|e| e.into_inner());
        }
    }
}

fn warm_worker(shared: &WarmShared) {
    loop {
        let next = {
            let mut queue = shared.queue.lock().unwrap_or_else(|e| e.into_inner());
            let next = queue.jobs.pop_front();
            if next.is_none() {
                queue.running -= 1;
                shared.idle.notify_all();
            }
            next
        };
        let Some((data_dir, job)) = next else { return };
        while ASKING.load(Ordering::SeqCst) > 0 {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let key = thumb_key_with(
            PIPELINE_VERSION,
            &job.source.to_string_lossy(),
            job.bytes,
            job.modified,
        );
        let dest = cache_path(&data_dir, &key, ThumbSize::Small);
        if !dest.is_file() {
            // A photo that cannot be read is the window's to report.
            let _ = ensure(&dest, || make(&job.source, &dest, ThumbSize::Small));
        }
    }
}

/// What to warm for these library photos, in their order: the photo files
/// (a pasted picture lives in the book and is quick to make).
pub fn warm_jobs(photos: &[crate::import::PhotoRecord]) -> Vec<WarmJob> {
    photos
        .iter()
        .filter_map(|p| match &p.source {
            crate::import::PhotoSource::File { path } => Some(WarmJob {
                source: PathBuf::from(path),
                bytes: p.bytes,
                modified: p.modified,
            }),
            crate::import::PhotoSource::Pasted { .. } => None,
        })
        .collect()
}

/// The one warmer the program uses.
pub fn warmer() -> &'static Warmer {
    static WARMER: OnceLock<Warmer> = OnceLock::new();
    WARMER.get_or_init(|| Warmer::new(warm_workers_for(decode_limit())))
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
    let _asking = Asking::start();
    ensure(&dest, || store(&screen_jpeg(png, size.pixels())?, &dest))?;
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
        near(dims(&p), (1920, 1280));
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
    fn the_limit_is_one_less_than_the_cpu_count_but_at_least_one() {
        assert_eq!(decode_limit_for(Some(12)), 11);
        assert_eq!(decode_limit_for(Some(2)), 1);
        assert_eq!(decode_limit_for(Some(1)), 1);
        assert_eq!(decode_limit_for(None), 1);
    }

    /// A one-colour JPEG of any colour type, with an optional profile.
    fn flat_jpeg(path: &Path, w: u16, h: u16, color: ColorType, sample: &[u8], icc: Option<&[u8]>) {
        let data: Vec<u8> = (0..usize::from(w) * usize::from(h))
            .flat_map(|_| sample.iter().copied())
            .collect();
        let mut out = Vec::new();
        let mut enc = Encoder::new(&mut out, 95);
        if let Some(icc) = icc {
            enc.add_icc_profile(icc).unwrap();
        }
        enc.encode(&data, w, h, color).unwrap();
        std::fs::write(path, out).unwrap();
    }

    fn middle_of(path: &Path) -> [u8; 3] {
        let img = image::open(path).unwrap();
        assert!(
            matches!(img, image::DynamicImage::ImageRgb8(_)),
            "not 8-bit RGB"
        );
        let rgb = img.to_rgb8();
        rgb.get_pixel(rgb.width() / 2, rgb.height() / 2).0
    }

    fn close(a: [u8; 3], b: [u8; 3], by: i32) -> bool {
        a.iter()
            .zip(b)
            .all(|(x, y)| (i32::from(*x) - i32::from(y)).abs() <= by)
    }

    #[test]
    fn a_big_jpeg_is_decoded_already_scaled_down() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("big.jpg");
        write_jpeg_with(&src, 3000, 2000, None, None).unwrap();
        let bytes = std::fs::read(&src).unwrap();
        // 1/4 is the smallest scale still at least 512 on the long edge.
        let small = decode_scaled_jpeg(&bytes, 512).unwrap();
        assert_eq!(small.pixels.dimensions(), (750, 500));
        let preview = decode_scaled_jpeg(&bytes, 1400).unwrap();
        assert_eq!(preview.pixels.dimensions(), (1500, 1000));
        // Nothing to gain at full size: left to the usual decoder.
        assert!(decode_scaled_jpeg(&bytes, 2048).is_none());
    }

    #[test]
    fn a_phone_photo_gives_its_preview_from_a_half_scale_decode() {
        // A 12 MP phone photo, 4000 on the long edge: half is 2000, enough
        // for the preview, so it is never decoded whole for the screen.
        assert_eq!(ThumbSize::Preview.pixels(), 1920);
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("phone.jpg");
        write_jpeg_with(&src, 4000, 3000, None, None).unwrap();
        let bytes = std::fs::read(&src).unwrap();
        let preview = decode_scaled_jpeg(&bytes, ThumbSize::Preview.pixels()).unwrap();
        assert_eq!(preview.pixels.dimensions(), (2000, 1500));
    }

    #[test]
    fn a_turned_big_photo_gives_an_upright_thumb() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("turned.jpg");
        let exif = exif_block(6, "2026:04:14 09:30:00");
        write_jpeg_with(&src, 3000, 2000, Some(&exif), None).unwrap();
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (341, 512));
    }

    #[test]
    fn a_display_p3_photo_gets_an_srgb_thumb() {
        let d = tempfile::tempdir().unwrap();
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let raw = [230u8, 40, 40];
        let src = d.path().join("p3.jpg");
        flat_jpeg(&src, 2000, 2000, ColorType::Rgb, &raw, Some(&p3));
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 512));
        let px = middle_of(&t);
        let diff: i32 = px
            .iter()
            .zip(raw)
            .map(|(a, b)| (i32::from(*a) - i32::from(b)).abs())
            .sum();
        assert!(diff > 20, "P3 {raw:?} came out as {px:?}, unconverted");
    }

    #[test]
    fn a_grey_photo_gets_an_rgb_thumb() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("g.jpg");
        flat_jpeg(&src, 2000, 1000, ColorType::Luma, &[128], None);
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 256));
        assert!(close(middle_of(&t), [128, 128, 128], 3));
    }

    #[test]
    fn a_big_cmyk_photo_gets_a_thumb_that_is_not_inverted() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("red.jpg");
        flat_jpeg(&src, 2000, 2000, ColorType::Cmyk, &[0, 255, 255, 0], None);
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 512));
        let px = middle_of(&t);
        assert!(close(px, [255, 0, 0], 40), "{px:?}");
    }

    #[test]
    fn only_photo_files_are_warmed_in_library_order() {
        let d = tempfile::tempdir().unwrap();
        let mut photos = Vec::new();
        for name in ["b.jpg", "a.jpg"] {
            let p = d.path().join(name);
            write_jpeg_with(&p, 40, 30, None, None).unwrap();
            photos.push(crate::import::read_photo(&p).unwrap());
        }
        let mut pasted = photos[0].clone();
        pasted.source = crate::import::PhotoSource::Pasted { id: "x".into() };
        photos.insert(1, pasted);
        let got = warm_jobs(&photos);
        assert_eq!(got.len(), 2);
        assert!(got[0].source.ends_with("b.jpg"));
        assert!(got[1].source.ends_with("a.jpg"));
        assert_eq!(
            (got[1].bytes, got[1].modified),
            (photos[2].bytes, photos[2].modified)
        );
    }

    fn jobs(dir: &Path, n: usize) -> Vec<WarmJob> {
        (0..n)
            .map(|i| {
                let source = dir.join(format!("{i}.jpg"));
                write_jpeg_with(&source, 600, 400, None, None).unwrap();
                WarmJob {
                    source,
                    bytes: 1,
                    modified: i as i64,
                }
            })
            .collect()
    }

    #[test]
    fn warming_makes_the_small_thumbnails_in_the_background() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        let photos = d.path().join("photos");
        std::fs::create_dir(&photos).unwrap();
        let list = jobs(&photos, 5);
        let warmer = Warmer::new(2);
        warmer.add(&data, list.clone());
        warmer.wait_idle();
        for job in &list {
            let key = thumb_key_with(
                PIPELINE_VERSION,
                &job.source.to_string_lossy(),
                job.bytes,
                job.modified,
            );
            assert!(cache_path(&data, &key, ThumbSize::Small).is_file());
            assert!(!cache_path(&data, &key, ThumbSize::Preview).exists());
        }
        // Nothing was written beside the photos.
        assert_eq!(std::fs::read_dir(&photos).unwrap().count(), 5);
    }

    #[test]
    fn stopping_drops_what_has_not_started() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        let list = jobs(d.path(), 30);
        let warmer = Warmer::new(1);
        warmer.add(&data, list);
        warmer.stop();
        warmer.wait_idle();
        let made = count_files(&data);
        // At most the one the single worker had already taken.
        assert!(made <= 1, "{made} made after the stop");
    }

    #[test]
    fn a_photo_that_cannot_be_read_does_not_stop_the_warming() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        let mut list = vec![WarmJob {
            source: d.path().join("gone.jpg"),
            bytes: 1,
            modified: 1,
        }];
        list.extend(jobs(d.path(), 2));
        let warmer = Warmer::new(1);
        warmer.add(&data, list);
        warmer.wait_idle();
        assert_eq!(count_files(&data), 2);
    }

    fn count_files(dir: &Path) -> usize {
        std::fs::read_dir(dir).map_or(0, |entries| {
            entries
                .flatten()
                .map(|e| {
                    let p = e.path();
                    if p.is_dir() { count_files(&p) } else { 1 }
                })
                .sum()
        })
    }

    #[test]
    fn background_warming_leaves_cores_for_what_is_on_screen() {
        assert_eq!(warm_workers_for(11), 5);
        assert_eq!(warm_workers_for(3), 1);
        assert_eq!(warm_workers_for(1), 1);
    }

    #[test]
    fn a_transparent_png_gets_a_white_thumb() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("t.png");
        image::RgbaImage::new(1200, 800).save(&src).unwrap();
        let t = thumb(d.path(), &src, 1, 1, ThumbSize::Small).unwrap();
        near(dims(&t), (512, 341));
        let px = middle_of(&t);
        assert!(px.iter().all(|&c| c >= 250), "{px:?}");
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
