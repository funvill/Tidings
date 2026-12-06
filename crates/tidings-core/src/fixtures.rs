//! Test photos.

use std::path::{Path, PathBuf};

use jpeg_encoder::{ColorType, Encoder};

/// Seven-segment digit shapes: top, top-left, top-right, middle,
/// bottom-left, bottom-right, bottom.
const SEGMENTS: [[bool; 7]; 10] = [
    [true, true, true, false, true, true, true],
    [false, false, true, false, false, true, false],
    [true, false, true, true, true, false, true],
    [true, false, true, true, false, true, true],
    [false, true, true, true, false, true, false],
    [true, true, false, true, false, true, true],
    [true, true, false, true, true, true, true],
    [true, false, true, false, false, true, false],
    [true, true, true, true, true, true, true],
    [true, true, true, true, false, true, true],
];

/// Writes `count` JPEGs (mixed landscape, portrait and one 3:1 panorama, each
/// with its number drawn large) into `dir`.
///
/// Photo `n` (counting from 1) is named `photo-NN.jpg`. The panorama is
/// number 3 (when `count` is at least 3); the others alternate landscape and
/// portrait.
pub fn write_test_photos(dir: &Path, count: usize) -> std::io::Result<Vec<PathBuf>> {
    std::fs::create_dir_all(dir)?;
    let mut paths = Vec::with_capacity(count);
    for n in 1..=count {
        let (w, h) = match n {
            3 => (1800, 600),
            _ if n % 2 == 0 => (600, 900),
            _ => (900, 600),
        };
        let pixels = paint(n, w, h);
        let mut jpeg = Vec::new();
        Encoder::new(&mut jpeg, 85)
            .encode(&pixels, w as u16, h as u16, ColorType::Rgb)
            .map_err(std::io::Error::other)?;
        let path = dir.join(format!("photo-{n:02}.jpg"));
        std::fs::write(&path, jpeg)?;
        paths.push(path);
    }
    Ok(paths)
}

/// A coloured gradient with the number drawn large in white.
fn paint(n: usize, w: usize, h: usize) -> Vec<u8> {
    let hue = (n * 47 % 360) as f64;
    let (r0, g0, b0) = hsv(hue, 0.55, 0.85);
    let (r1, g1, b1) = hsv((hue + 40.0) % 360.0, 0.7, 0.45);
    let mut px = vec![0u8; w * h * 3];
    for y in 0..h {
        let t = y as f64 / h as f64;
        for x in 0..w {
            let i = (y * w + x) * 3;
            px[i] = mix(r0, r1, t);
            px[i + 1] = mix(g0, g1, t);
            px[i + 2] = mix(b0, b1, t);
        }
    }
    let digits: Vec<usize> = n.to_string().bytes().map(|b| (b - b'0') as usize).collect();
    let dh = h / 2;
    let dw = dh / 2;
    let gap = dw / 3;
    let total = digits.len() * dw + (digits.len() - 1) * gap;
    let (x0, y0) = ((w - total) / 2, (h - dh) / 2);
    let thick = (dw / 5).max(2);
    for (k, &d) in digits.iter().enumerate() {
        let left = x0 + k * (dw + gap);
        let rects = [
            (left, y0, dw, thick),
            (left, y0, thick, dh / 2),
            (left + dw - thick, y0, thick, dh / 2),
            (left, y0 + dh / 2 - thick / 2, dw, thick),
            (left, y0 + dh / 2, thick, dh / 2),
            (left + dw - thick, y0 + dh / 2, thick, dh / 2),
            (left, y0 + dh - thick, dw, thick),
        ];
        for (on, &(rx, ry, rw, rh)) in SEGMENTS[d].iter().zip(&rects) {
            if *on {
                for y in ry..(ry + rh).min(h) {
                    for x in rx..(rx + rw).min(w) {
                        let i = (y * w + x) * 3;
                        px[i..i + 3].copy_from_slice(&[255, 255, 255]);
                    }
                }
            }
        }
    }
    px
}

fn mix(a: u8, b: u8, t: f64) -> u8 {
    (f64::from(a) * (1.0 - t) + f64::from(b) * t).round() as u8
}

fn hsv(h: f64, s: f64, v: f64) -> (u8, u8, u8) {
    let c = v * s;
    let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
    let m = v - c;
    let (r, g, b) = match (h / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let byte = |v: f64| ((v + m) * 255.0).round() as u8;
    (byte(r), byte(g), byte(b))
}
