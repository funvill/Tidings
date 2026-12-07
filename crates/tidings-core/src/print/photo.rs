//! Photos made ready for print.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;

use fast_image_resize::images::Image;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage, RgbaImage};
use jpeg_encoder::{ColorType, Encoder, SamplingFactor};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};

use crate::error::PrintError;
use crate::print::model::CropFrac;

/// The most pixels per printed inch a photo keeps.
const PRINT_PPI: f64 = 300.0;
/// The JPEG quality of a prepared photo.
const QUALITY: u8 = 92;
/// Pixels converted per call into the colour library.
const STRIP: usize = 16 * 1024;

/// A photo cut, converted and resampled for the page.
pub struct PreparedPhoto {
    pub jpeg: Vec<u8>,
    pub width_px: u32,
    pub height_px: u32,
}

/// Prepares the photo at `path` for a printed size: upright, 8-bit RGB in
/// sRGB, cut to `crop`, resampled down (never up) to at most 300 pixels per printed inch,
/// flattened on white, and encoded as a quality 92, 4:4:4 JPEG.
///
/// A grey photo becomes RGB. The JPEG decoder turns a CMYK or YCCK photo into
/// RGB itself, reading the samples the way Photoshop writes them (inverted),
/// so the photo's embedded CMYK profile cannot be used and is ignored; only
/// an RGB profile is applied. A profile that is bad or not RGB leaves the
/// pixels as they are, which is the same as treating them as sRGB.
///
/// Known limit: a 4-component JPEG without an Adobe marker stores plain (not
/// inverted) ink amounts, but the decoder assumes the inverted kind, so such a
/// photo comes out inverted.
pub fn prepare_photo(
    path: &Path,
    crop: &CropFrac,
    printed_w_pt: f64,
    printed_h_pt: f64,
) -> Result<PreparedPhoto, PrintError> {
    let shown = path.display().to_string();
    let unreadable = |reason: String| PrintError::PhotoUnreadable {
        path: shown.clone(),
        reason,
    };
    let reader = ImageReader::open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            PrintError::PhotoMissing {
                path: shown.clone(),
            }
        } else {
            unreadable(e.to_string())
        }
    })?;
    let mut decoder = reader
        .with_guessed_format()
        .map_err(|e| unreadable(e.to_string()))?
        .into_decoder()
        .map_err(|e| unreadable(e.to_string()))?;
    let orientation = decoder.orientation().ok();
    let icc = decoder.icc_profile().ok().flatten();
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| unreadable(e.to_string()))?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }

    let (iw, ih) = (img.width(), img.height());
    let (x, y, w, h) = crop_pixels(crop, iw, ih);
    let mut rgba = img.crop_imm(x, y, w, h).into_rgba8();
    drop(img);
    if let Some(icc) = icc.as_deref() {
        to_srgb(&mut rgba, icc);
    }
    let rgb = flatten_on_white(&rgba);
    drop(rgba);

    let target_w = points_to_pixels(printed_w_pt);
    let target_h = points_to_pixels(printed_h_pt);
    let rgb = shrink_to(rgb, target_w, target_h).map_err(&unreadable)?;

    let (width_px, height_px) = rgb.dimensions();
    let (Ok(w16), Ok(h16)) = (u16::try_from(width_px), u16::try_from(height_px)) else {
        return Err(unreadable("the photo is too large to encode".into()));
    };
    let mut jpeg = Vec::new();
    let mut encoder = Encoder::new(&mut jpeg, QUALITY);
    encoder.set_sampling_factor(SamplingFactor::F_1_1);
    encoder
        .encode(rgb.as_raw(), w16, h16, ColorType::Rgb)
        .map_err(|e| unreadable(e.to_string()))?;
    Ok(PreparedPhoto {
        jpeg,
        width_px,
        height_px,
    })
}

/// `ceil(pt / 72 * 300)`, at least 1.
fn points_to_pixels(pt: f64) -> u32 {
    let px = (pt / 72.0 * PRINT_PPI).ceil();
    if px.is_finite() && px >= 1.0 {
        px.min(f64::from(u32::MAX)) as u32
    } else {
        1
    }
}

/// The crop as a pixel rectangle (x, y, w, h) inside a `iw` x `ih` photo, at
/// least 1 x 1. A crop that is not a finite number, or whose far edge
/// overflows, is the whole picture; any other crop is clamped to the picture.
fn crop_pixels(crop: &CropFrac, iw: u32, ih: u32) -> (u32, u32, u32, u32) {
    let (right, bottom) = (crop.x + crop.w, crop.y + crop.h);
    let finite = [crop.x, crop.y, crop.w, crop.h, right, bottom]
        .iter()
        .all(|v| v.is_finite());
    if !finite {
        return (0, 0, iw.max(1), ih.max(1));
    }
    let edge = |frac: f64, size: u32| (frac.clamp(0.0, 1.0) * f64::from(size)).round() as u32;
    let x0 = edge(crop.x, iw).min(iw.saturating_sub(1));
    let y0 = edge(crop.y, ih).min(ih.saturating_sub(1));
    let x1 = edge(right, iw).clamp(x0 + 1, iw.max(x0 + 1));
    let y1 = edge(bottom, ih).clamp(y0 + 1, ih.max(y0 + 1));
    (x0, y0, x1 - x0, y1 - y0)
}

/// Lays transparency over white.
pub(crate) fn flatten_on_white(rgba: &RgbaImage) -> RgbImage {
    let mut out = Vec::with_capacity(rgba.width() as usize * rgba.height() as usize * 3);
    for p in rgba.as_raw().as_chunks::<4>().0 {
        let a = u32::from(p[3]);
        for &c in &p[..3] {
            let v = (u32::from(c) * a + 255 * (255 - a) + 127) / 255;
            out.push(u8::try_from(v).unwrap_or(u8::MAX));
        }
    }
    RgbImage::from_raw(rgba.width(), rgba.height(), out).unwrap_or_else(|| RgbImage::new(1, 1))
}

/// Resizes with Lanczos3 so neither side exceeds its target. Never enlarges.
fn shrink_to(img: RgbImage, target_w: u32, target_h: u32) -> Result<RgbImage, String> {
    let (w, h) = img.dimensions();
    if w <= target_w && h <= target_h {
        return Ok(img);
    }
    let scale = (f64::from(target_w) / f64::from(w)).min(f64::from(target_h) / f64::from(h));
    let nw = ((f64::from(w) * scale).round() as u32).clamp(1, target_w.min(w));
    let nh = ((f64::from(h) * scale).round() as u32).clamp(1, target_h.min(h));
    let src =
        Image::from_vec_u8(w, h, img.into_raw(), PixelType::U8x3).map_err(|e| e.to_string())?;
    let mut dst = Image::new(nw, nh, PixelType::U8x3);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
    Resizer::new()
        .resize(&src, &mut dst, &options)
        .map_err(|e| e.to_string())?;
    RgbImage::from_raw(nw, nh, dst.into_vec()).ok_or_else(|| "resize gave a wrong size".into())
}

/// Converts RGBA pixels described by `icc` to sRGB in place. A profile that
/// is not RGB, cannot be used, or fails leaves the pixels as they are: a
/// damaged profile must not cost the user the photo.
pub(crate) fn to_srgb(rgba: &mut RgbaImage, icc: &[u8]) {
    // The bytes come from the user's files; a library panic is a refusal.
    let built = catch_unwind(AssertUnwindSafe(|| {
        let profile = ColorProfile::new_from_slice(icc).ok()?;
        if profile.color_space != DataColorSpace::Rgb {
            return None;
        }
        profile
            .create_transform_8bit(
                Layout::Rgba,
                &ColorProfile::new_srgb(),
                Layout::Rgba,
                TransformOptions::default(),
            )
            .ok()
    }));
    let Ok(Some(transform)) = built else { return };
    let mut scratch = Vec::with_capacity(STRIP * 4);
    for strip in rgba.as_mut().chunks_mut(STRIP * 4) {
        scratch.clear();
        scratch.extend_from_slice(strip);
        let done = catch_unwind(AssertUnwindSafe(|| transform.transform(&scratch, strip)));
        if !matches!(done, Ok(Ok(()))) {
            strip.copy_from_slice(&scratch);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures::write_test_photos;
    use image::{ImageDecoder, ImageReader};
    use jpeg_encoder::{ColorType, Encoder};
    use std::io::Cursor;

    const WHOLE: CropFrac = CropFrac {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };

    fn jpeg(w: u16, h: u16, rgb: [u8; 3], icc: Option<&[u8]>, orientation: Option<u16>) -> Vec<u8> {
        let data: Vec<u8> = (0..w as usize * h as usize).flat_map(|_| rgb).collect();
        let mut out = Vec::new();
        let mut enc = Encoder::new(&mut out, 100);
        if let Some(icc) = icc {
            enc.add_icc_profile(icc).unwrap();
        }
        enc.encode(&data, w, h, ColorType::Rgb).unwrap();
        if let Some(o) = orientation {
            // APP1 Exif segment with one IFD0 entry: Orientation (0x0112).
            let mut tiff = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
            tiff.extend_from_slice(&o.to_le_bytes());
            tiff.extend_from_slice(&[0, 0, 0, 0, 0, 0]);
            let mut seg = b"Exif\0\0".to_vec();
            seg.extend_from_slice(&tiff);
            let len = (seg.len() + 2) as u16;
            let mut spliced = vec![0xFF, 0xD8, 0xFF, 0xE1];
            spliced.extend_from_slice(&len.to_be_bytes());
            spliced.extend_from_slice(&seg);
            spliced.extend_from_slice(&out[2..]);
            out = spliced;
        }
        out
    }

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn resamples_down_to_300_dpi() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(3000, 3000, [10, 200, 30], None, None),
        );
        let out = prepare_photo(&p, &WHOLE, 144.0, 144.0).unwrap();
        assert_eq!((out.width_px, out.height_px), (600, 600));
    }

    #[test]
    fn never_enlarges() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(300, 300, [10, 200, 30], None, None),
        );
        let out = prepare_photo(&p, &WHOLE, 144.0, 144.0).unwrap();
        assert_eq!((out.width_px, out.height_px), (300, 300));
    }

    #[test]
    fn the_crop_is_cut_before_resampling() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(400, 200, [10, 200, 30], None, None),
        );
        let crop = CropFrac {
            x: 0.5,
            y: 0.0,
            w: 0.5,
            h: 1.0,
        };
        let out = prepare_photo(&p, &crop, 1000.0, 1000.0).unwrap();
        assert_eq!((out.width_px, out.height_px), (200, 200));
    }

    #[test]
    fn applies_exif_orientation() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(400, 200, [10, 200, 30], None, Some(6)),
        );
        let out = prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap();
        assert!(
            out.height_px > out.width_px,
            "{}x{}",
            out.width_px,
            out.height_px
        );
    }

    #[test]
    fn converts_display_p3_to_srgb() {
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let raw = [230u8, 40, 40];
        let p = write(dir.path(), "p3.jpg", &jpeg(64, 64, raw, Some(&p3), None));
        let out = prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap();
        let img = image::load_from_memory(&out.jpeg).unwrap().to_rgb8();
        let px = img.get_pixel(32, 32).0;
        let diff: i32 = px
            .iter()
            .zip(raw)
            .map(|(a, b)| (i32::from(*a) - i32::from(b)).abs())
            .sum();
        assert!(diff > 20, "P3 {raw:?} came out as {px:?}, unconverted");
        let mut decoder = ImageReader::new(Cursor::new(&out.jpeg))
            .with_guessed_format()
            .unwrap()
            .into_decoder()
            .unwrap();
        assert!(decoder.icc_profile().unwrap().is_none());
    }

    #[test]
    fn output_is_a_444_quality_92_jpeg() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(64, 64, [200, 10, 10], None, None),
        );
        let out = prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap();
        // The SOF0 component table: 3 components, the first with sampling 0x11.
        let sof = out.jpeg.windows(2).position(|w| w == [0xFF, 0xC0]).unwrap();
        assert_eq!(out.jpeg[sof + 9], 3);
        assert_eq!(out.jpeg[sof + 11], 0x11);
    }

    #[test]
    fn transparent_pixels_become_white() {
        let dir = tempfile::tempdir().unwrap();
        let mut img = image::RgbaImage::new(32, 32);
        for p in img.pixels_mut() {
            *p = image::Rgba([0, 0, 0, 0]);
        }
        let path = dir.path().join("t.png");
        img.save(&path).unwrap();
        let out = prepare_photo(&path, &WHOLE, 1000.0, 1000.0).unwrap();
        let px = image::load_from_memory(&out.jpeg)
            .unwrap()
            .to_rgb8()
            .get_pixel(16, 16)
            .0;
        assert!(px.iter().all(|&c| c >= 250), "{px:?}");
    }

    /// A JPEG from raw samples of any colour type.
    fn jpeg_of(w: u16, h: u16, color: ColorType, sample: &[u8], icc: Option<&[u8]>) -> Vec<u8> {
        let data: Vec<u8> = (0..w as usize * h as usize)
            .flat_map(|_| sample.iter().copied())
            .collect();
        let mut out = Vec::new();
        let mut enc = Encoder::new(&mut out, 100);
        if let Some(icc) = icc {
            enc.add_icc_profile(icc).unwrap();
        }
        enc.encode(&data, w, h, color).unwrap();
        out
    }

    /// The pixel at the middle of what `prepare_photo` made.
    fn middle(out: &PreparedPhoto) -> [u8; 3] {
        let img = image::load_from_memory(&out.jpeg).unwrap();
        assert!(matches!(img, DynamicImage::ImageRgb8(_)), "not 8-bit RGB");
        img.to_rgb8()
            .get_pixel(out.width_px / 2, out.height_px / 2)
            .0
    }

    fn near(a: [u8; 3], b: [u8; 3], by: i32) -> bool {
        a.iter()
            .zip(b)
            .all(|(x, y)| (i32::from(*x) - i32::from(y)).abs() <= by)
    }

    /// The system's coated CMYK profile, when this machine has one.
    fn cmyk_profile() -> Option<Vec<u8>> {
        let path = Path::new(r"C:\Windows\System32\spool\drivers\color\RSWOP.icm");
        let bytes = std::fs::read(path).ok();
        if bytes.is_none() {
            eprintln!("note: RSWOP.icm not found, the CMYK profile case is skipped");
        }
        bytes
    }

    #[test]
    fn a_grey_jpeg_becomes_rgb_with_equal_channels() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "g.jpg",
            &jpeg_of(32, 32, ColorType::Luma, &[128], None),
        );
        let out = prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap();
        let px = middle(&out);
        assert!(near(px, [128, 128, 128], 3), "{px:?}");
    }

    #[test]
    fn a_cmyk_jpeg_is_not_inverted() {
        // Samples here are ink amounts (the encoder writes them inverted, as
        // Photoshop does). 100% magenta and yellow, no cyan or black, is red.
        let dir = tempfile::tempdir().unwrap();
        let red = write(
            dir.path(),
            "red.jpg",
            &jpeg_of(32, 32, ColorType::Cmyk, &[0, 255, 255, 0], None),
        );
        let px = middle(&prepare_photo(&red, &WHOLE, 1000.0, 1000.0).unwrap());
        assert!(near(px, [255, 0, 0], 40), "{px:?}");
        let paper = write(
            dir.path(),
            "paper.jpg",
            &jpeg_of(32, 32, ColorType::Cmyk, &[0, 0, 0, 0], None),
        );
        let px = middle(&prepare_photo(&paper, &WHOLE, 1000.0, 1000.0).unwrap());
        assert!(near(px, [255, 255, 255], 8), "{px:?}");
        let black = write(
            dir.path(),
            "black.jpg",
            &jpeg_of(32, 32, ColorType::Cmyk, &[0, 0, 0, 255], None),
        );
        let px = middle(&prepare_photo(&black, &WHOLE, 1000.0, 1000.0).unwrap());
        assert!(near(px, [0, 0, 0], 8), "{px:?}");
    }

    #[test]
    fn a_ycck_jpeg_is_converted_the_same_way() {
        // Adobe transform 2: the encoder writes YCbCr-style channels plus K.
        let dir = tempfile::tempdir().unwrap();
        let red = write(
            dir.path(),
            "ycck.jpg",
            &jpeg_of(32, 32, ColorType::CmykAsYcck, &[0, 255, 255, 0], None),
        );
        let px = middle(&prepare_photo(&red, &WHOLE, 1000.0, 1000.0).unwrap());
        assert!(near(px, [255, 0, 0], 40), "{px:?}");
        let paper = write(
            dir.path(),
            "ycck-paper.jpg",
            &jpeg_of(32, 32, ColorType::CmykAsYcck, &[0, 0, 0, 0], None),
        );
        let px = middle(&prepare_photo(&paper, &WHOLE, 1000.0, 1000.0).unwrap());
        assert!(near(px, [255, 255, 255], 12), "{px:?}");
    }

    #[test]
    fn a_cmyk_jpeg_with_a_cmyk_profile_still_comes_out_as_srgb_rgb() {
        let Some(icc) = cmyk_profile() else { return };
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "red.jpg",
            &jpeg_of(32, 32, ColorType::Cmyk, &[0, 255, 255, 0], Some(&icc)),
        );
        let out = prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap();
        let px = middle(&out);
        assert!(px[0] > 180 && px[1] < 90 && px[2] < 90, "{px:?}");
    }

    #[test]
    fn a_bad_embedded_profile_is_treated_as_srgb() {
        let dir = tempfile::tempdir().unwrap();
        let raw = [10u8, 200, 30];
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        for (name, bad) in [
            ("garbage", b"this is not a profile".to_vec()),
            ("cut", p3[..p3.len() / 2].to_vec()),
            ("header", p3[..64].to_vec()),
        ] {
            let p = write(
                dir.path(),
                &format!("{name}.jpg"),
                &jpeg(32, 32, raw, Some(&bad), None),
            );
            let out =
                prepare_photo(&p, &WHOLE, 1000.0, 1000.0).unwrap_or_else(|e| panic!("{name}: {e}"));
            let px = middle(&out);
            assert!(near(px, raw, 6), "{name}: {px:?}");
        }
    }

    #[test]
    fn crop_pixels_clamps_to_the_picture() {
        let c = |x, y, w, h| crop_pixels(&CropFrac { x, y, w, h }, 100, 50);
        assert_eq!(c(0.0, 0.0, 1.0, 1.0), (0, 0, 100, 50));
        assert_eq!(c(-0.5, -0.5, 1.0, 1.0), (0, 0, 50, 25));
        assert_eq!(c(0.5, 0.5, 5.0, 5.0), (50, 25, 50, 25));
        let (x, y, w, h) = c(3.0, 3.0, 1.0, 1.0);
        assert!(w >= 1 && h >= 1 && x + w <= 100 && y + h <= 50);
        let (_, _, w, h) = c(0.2, 0.2, 0.0, -1.0);
        assert!(w >= 1 && h >= 1);
    }

    #[test]
    fn a_crop_that_is_not_a_number_is_the_whole_picture() {
        let whole = (0, 0, 100, 50);
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            for which in 0..4 {
                let mut v = [0.0, 0.0, 1.0, 1.0];
                v[which] = bad;
                let crop = CropFrac {
                    x: v[0],
                    y: v[1],
                    w: v[2],
                    h: v[3],
                };
                assert_eq!(crop_pixels(&crop, 100, 50), whole, "{v:?}");
            }
        }
        let huge = CropFrac {
            x: f64::MAX,
            y: 0.0,
            w: f64::MAX,
            h: 1.0,
        };
        let (_, _, w, h) = crop_pixels(&huge, 100, 50);
        assert!(w >= 1 && h >= 1);
    }

    #[test]
    fn odd_crops_never_panic_or_give_an_empty_image() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(
            dir.path(),
            "a.jpg",
            &jpeg(40, 20, [10, 200, 30], None, None),
        );
        for (x, y, w, h) in [
            (f64::NAN, 0.0, 1.0, 1.0),
            (0.0, 0.0, f64::NAN, f64::NAN),
            (-1.0, -1.0, 0.5, 0.5),
            (0.0, 0.0, 0.0, 0.0),
            (0.0, 0.0, -0.5, -0.5),
            (5.0, 5.0, 1.0, 1.0),
            (0.5, 0.5, 100.0, 100.0),
        ] {
            let crop = CropFrac { x, y, w, h };
            let out = prepare_photo(&p, &crop, 1000.0, 1000.0).unwrap();
            assert!(out.width_px >= 1 && out.height_px >= 1, "{crop:?}");
        }
    }

    #[test]
    fn a_missing_file_is_photo_missing() {
        let dir = tempfile::tempdir().unwrap();
        let r = prepare_photo(&dir.path().join("nope.jpg"), &WHOLE, 100.0, 100.0);
        assert!(matches!(r, Err(PrintError::PhotoMissing { .. })));
    }

    #[test]
    fn a_text_file_named_jpg_is_photo_unreadable() {
        let dir = tempfile::tempdir().unwrap();
        let p = write(dir.path(), "a.jpg", b"this is not a picture");
        let r = prepare_photo(&p, &WHOLE, 100.0, 100.0);
        assert!(matches!(r, Err(PrintError::PhotoUnreadable { .. })));
    }

    #[test]
    fn fixtures_include_a_panorama() {
        let dir = tempfile::tempdir().unwrap();
        let files = write_test_photos(dir.path(), 24).unwrap();
        assert_eq!(files.len(), 24);
        let wide = files
            .iter()
            .filter(|f| {
                let (w, h) = image::image_dimensions(f).unwrap();
                w >= 3 * h
            })
            .count();
        assert_eq!(wide, 1);
        let portrait = files
            .iter()
            .filter(|f| {
                let (w, h) = image::image_dimensions(f).unwrap();
                h > w
            })
            .count();
        assert!(portrait > 0);
    }
}
