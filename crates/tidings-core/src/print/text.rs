//! Fonts and single text lines: load the book's font files and shape a line
//! into positioned glyphs, in points, for the PDF writer.

use std::collections::HashMap;
use std::path::Path;

use super::model::{Align, FontKey};
use crate::error::PrintError;

/// The book's fonts, read from static `.ttf` files.
///
/// Files are named `<Family>-Regular.ttf` and `<Family>-Bold.ttf`, with any
/// spaces taken out of the family name ("Source Serif 4" is
/// `SourceSerif4-Regular.ttf`).
pub struct FontSet {
    /// Raw font bytes by (family without spaces, bold).
    fonts: HashMap<(String, bool), Vec<u8>>,
}

/// One shaped glyph. All distances are in points. `y_offset` is up, as the
/// font draws it.
#[derive(Debug, Clone, PartialEq)]
pub struct ShapedGlyph {
    pub id: u16,
    pub advance: f64,
    pub x_offset: f64,
    pub y_offset: f64,
}

/// A shaped line: its glyphs and its total advance width, in points.
#[derive(Debug, Clone, PartialEq)]
pub struct ShapedLine {
    pub glyphs: Vec<ShapedGlyph>,
    pub width: f64,
}

fn key(font: &FontKey) -> (String, bool) {
    (font.family.replace(' ', ""), font.bold)
}

fn missing(font: &FontKey) -> PrintError {
    PrintError::FontMissing {
        family: font.family.clone(),
        bold: font.bold,
    }
}

impl FontSet {
    /// Read every family in `dir` that has both a `-Regular.ttf` and a
    /// `-Bold.ttf`. A family with only one of them is an error.
    pub fn load(dir: &Path) -> Result<FontSet, PrintError> {
        let entries = std::fs::read_dir(dir).map_err(|_| PrintError::FontMissing {
            family: dir.display().to_string(),
            bold: false,
        })?;
        let mut fonts = HashMap::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(family) = name.strip_suffix("-Regular.ttf") else {
                continue;
            };
            for (suffix, bold) in [("Regular", false), ("Bold", true)] {
                let bytes =
                    std::fs::read(dir.join(format!("{family}-{suffix}.ttf"))).map_err(|_| {
                        PrintError::FontMissing {
                            family: family.to_string(),
                            bold,
                        }
                    })?;
                if rustybuzz::Face::from_slice(&bytes, 0).is_none() {
                    return Err(PrintError::FontMissing {
                        family: family.to_string(),
                        bold,
                    });
                }
                fonts.insert((family.to_string(), bold), bytes);
            }
        }
        Ok(FontSet { fonts })
    }

    /// The raw font file, for embedding in the PDF.
    pub fn font_data(&self, font: &FontKey) -> Result<&[u8], PrintError> {
        self.fonts
            .get(&key(font))
            .map(Vec::as_slice)
            .ok_or_else(|| missing(font))
    }

    /// Shape one line with kerning and ligatures on. A character the font has
    /// no glyph for is `MissingGlyph` (page 0; the writer fills in the page).
    pub fn shape_line(
        &self,
        font: &FontKey,
        text: &str,
        size: f64,
    ) -> Result<ShapedLine, PrintError> {
        let data = self.font_data(font)?;
        let face = rustybuzz::Face::from_slice(data, 0).ok_or_else(|| missing(font))?;
        if let Some(ch) = text
            .chars()
            .find(|c| !c.is_control() && face.glyph_index(*c).is_none())
        {
            return Err(PrintError::MissingGlyph {
                ch,
                family: font.family.clone(),
                page: 0,
            });
        }
        let scale = size / f64::from(face.units_per_em());
        let mut buffer = rustybuzz::UnicodeBuffer::new();
        buffer.push_str(text);
        let shaped = rustybuzz::shape(&face, &[], buffer);
        let glyphs: Vec<ShapedGlyph> = shaped
            .glyph_infos()
            .iter()
            .zip(shaped.glyph_positions())
            .map(|(info, pos)| ShapedGlyph {
                id: u16::try_from(info.glyph_id).unwrap_or(0),
                advance: f64::from(pos.x_advance) * scale,
                x_offset: f64::from(pos.x_offset) * scale,
                y_offset: f64::from(pos.y_offset) * scale,
            })
            .collect();
        let width = glyphs.iter().map(|g| g.advance).sum();
        Ok(ShapedLine { glyphs, width })
    }
}

/// Where the line starts, given the anchor the window sent.
pub fn line_start_x(anchor_x: f64, width: f64, align: &Align) -> f64 {
    match align {
        Align::Left => anchor_x,
        Align::Centre => anchor_x - width / 2.0,
        Align::Right => anchor_x - width,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fonts_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/fonts")
    }

    fn inter(bold: bool) -> FontKey {
        FontKey {
            family: "Inter".into(),
            bold,
        }
    }

    fn fonts() -> FontSet {
        FontSet::load(&fonts_dir()).unwrap()
    }

    #[test]
    fn shapes_a_word() {
        let l = fonts().shape_line(&inter(false), "Japan", 24.0).unwrap();
        assert_eq!(l.glyphs.len(), 5);
        assert!(l.width > 40.0 && l.width < 90.0);
    }

    #[test]
    fn bold_is_wider_than_regular() {
        let f = fonts();
        let r = f.shape_line(&inter(false), "Japan", 24.0).unwrap();
        let b = f.shape_line(&inter(true), "Japan", 24.0).unwrap();
        assert!(b.width > r.width);
    }

    #[test]
    fn kerning_is_applied() {
        let f = fonts();
        let w = |t: &str| f.shape_line(&inter(false), t, 24.0).unwrap().width;
        assert!(w("AV") < w("A") + w("V"));
    }

    #[test]
    fn an_emoji_is_a_missing_glyph() {
        let e = fonts()
            .shape_line(&inter(false), "Hi 😀", 12.0)
            .unwrap_err();
        assert!(matches!(
            e,
            PrintError::MissingGlyph {
                ch: '😀',
                page: 0,
                ..
            }
        ));
    }

    #[test]
    fn an_unknown_family_is_font_missing() {
        let nope = FontKey {
            family: "Nope".into(),
            bold: false,
        };
        let f = fonts();
        assert!(matches!(
            f.shape_line(&nope, "x", 12.0),
            Err(PrintError::FontMissing { .. })
        ));
        assert!(matches!(
            f.font_data(&nope),
            Err(PrintError::FontMissing { .. })
        ));
    }

    #[test]
    fn a_missing_directory_is_font_missing() {
        assert!(matches!(
            FontSet::load(&fonts_dir().join("nowhere")),
            Err(PrintError::FontMissing { .. })
        ));
    }

    #[test]
    fn the_raw_font_is_reachable() {
        let d = fonts();
        let bytes = d.font_data(&inter(true)).unwrap();
        assert!(bytes.len() > 100_000);
    }

    #[test]
    fn alignment_moves_the_start() {
        assert_eq!(line_start_x(100.0, 40.0, &Align::Left), 100.0);
        assert_eq!(line_start_x(100.0, 40.0, &Align::Centre), 80.0);
        assert_eq!(line_start_x(100.0, 40.0, &Align::Right), 60.0);
    }
}
