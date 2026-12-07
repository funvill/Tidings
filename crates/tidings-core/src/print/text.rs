//! Fonts and single text lines: load the book's font files and shape a line
//! into positioned glyphs, in points, for the PDF writer.

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::model::{Align, FontKey};
use crate::error::PrintError;

/// The characters one font family can draw, as inclusive code point ranges,
/// so the page can warn about text the book cannot print.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct FontCoverage {
    /// The family as the print list names it, such as `Source Serif 4`.
    pub family: String,
    /// Sorted, non-overlapping `(first, last)` code points, both included.
    pub ranges: Vec<(u32, u32)>,
}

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
    /// The byte offset in `ShapedLine::text` of the first character this
    /// glyph stands for (a ligature stands for several characters).
    pub cluster: usize,
    /// The text for the PDF's `ToUnicode` map. A glyph some character of its
    /// cluster maps to gets that character; a glyph none maps to (a ligature)
    /// gets the cluster's whole text; any further such glyph gets none.
    pub text: Option<String>,
    pub advance: f64,
    pub x_offset: f64,
    pub y_offset: f64,
}

/// A shaped line: its glyphs and its total advance width, in points.
#[derive(Debug, Clone, PartialEq)]
pub struct ShapedLine {
    pub glyphs: Vec<ShapedGlyph>,
    pub width: f64,
    /// The text that was shaped: the line with control characters taken out
    /// (a tab is one space). Each glyph's `cluster` indexes into it.
    pub text: String,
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

    /// The characters each family can draw, by the family name inside the
    /// font file, in name order. The Regular file is read; Bold covers the
    /// same characters.
    pub fn coverage(&self) -> Vec<FontCoverage> {
        let mut out: Vec<FontCoverage> = self
            .fonts
            .iter()
            .filter(|((_, bold), _)| !bold)
            .filter_map(|((stem, _), data)| {
                let face = rustybuzz::ttf_parser::Face::parse(data, 0).ok()?;
                let family = family_name(&face).unwrap_or_else(|| stem.clone());
                Some(FontCoverage {
                    family,
                    ranges: code_point_ranges(&face),
                })
            })
            .collect();
        out.sort_by(|a, b| a.family.cmp(&b.family));
        out
    }

    /// The raw font file, for embedding in the PDF.
    pub fn font_data(&self, font: &FontKey) -> Result<&[u8], PrintError> {
        self.fonts
            .get(&key(font))
            .map(Vec::as_slice)
            .ok_or_else(|| missing(font))
    }

    /// Shape one line with kerning and ligatures on. Control and invisible
    /// characters are taken out first (a tab or a line break becoming one
    /// space), because a font draws them as an empty box or not at all.
    /// A character the font has no glyph for is `MissingGlyph` (page 0; the
    /// writer fills in the page), whether the font's character map lacks it
    /// or the shaper still ends on glyph 0.
    pub fn shape_line(
        &self,
        font: &FontKey,
        text: &str,
        size: f64,
    ) -> Result<ShapedLine, PrintError> {
        let data = self.font_data(font)?;
        let face = rustybuzz::Face::from_slice(data, 0).ok_or_else(|| missing(font))?;
        let text = strip_controls(text);
        let missing_glyph = |ch: char| PrintError::MissingGlyph {
            ch,
            family: font.family.clone(),
            page: 0,
        };
        if let Some(ch) = text.chars().find(|c| face.glyph_index(*c).is_none()) {
            return Err(missing_glyph(ch));
        }
        let scale = size / f64::from(face.units_per_em());
        let mut buffer = rustybuzz::UnicodeBuffer::new();
        buffer.push_str(&text);
        let shaped = rustybuzz::shape(&face, &[], buffer);
        let mut glyphs = Vec::with_capacity(shaped.len());
        let mut keys = Vec::with_capacity(shaped.len());
        for (info, pos) in shaped.glyph_infos().iter().zip(shaped.glyph_positions()) {
            let cluster = info.cluster as usize;
            let id = u16::try_from(info.glyph_id).map_err(|_| PrintError::Write {
                path: font.family.clone(),
                reason: format!("glyph {} does not fit a PDF font", info.glyph_id),
            })?;
            if id == 0 {
                let ch = text
                    .get(cluster..)
                    .and_then(|rest| rest.chars().next())
                    .unwrap_or(char::REPLACEMENT_CHARACTER);
                return Err(missing_glyph(ch));
            }
            keys.push((id, cluster));
            glyphs.push(ShapedGlyph {
                id,
                cluster,
                text: None,
                advance: f64::from(pos.x_advance) * scale,
                x_offset: f64::from(pos.x_offset) * scale,
                y_offset: f64::from(pos.y_offset) * scale,
            });
        }
        let cmap = |c: char| face.glyph_index(c).map(|g| g.0);
        for (g, t) in glyphs.iter_mut().zip(glyph_texts(&text, &keys, &cmap)) {
            g.text = t;
        }
        let width = glyphs.iter().map(|g| g.advance).sum();
        Ok(ShapedLine {
            glyphs,
            width,
            text,
        })
    }
}

/// The family name inside the font file (typographic family, else family).
fn family_name(face: &rustybuzz::ttf_parser::Face) -> Option<String> {
    use rustybuzz::ttf_parser::name_id;
    [name_id::TYPOGRAPHIC_FAMILY, name_id::FAMILY]
        .into_iter()
        .find_map(|id| {
            face.names()
                .into_iter()
                .filter(|n| n.name_id == id)
                .find_map(|n| n.to_string())
        })
}

/// Every code point the font's Unicode character maps cover, as sorted,
/// merged inclusive ranges.
fn code_point_ranges(face: &rustybuzz::ttf_parser::Face) -> Vec<(u32, u32)> {
    let mut points = std::collections::BTreeSet::new();
    if let Some(cmap) = face.tables().cmap {
        for sub in cmap.subtables.into_iter().filter(|s| s.is_unicode()) {
            sub.codepoints(|cp| {
                if sub.glyph_index(cp).is_some() {
                    points.insert(cp);
                }
            });
        }
    }
    let mut ranges: Vec<(u32, u32)> = Vec::new();
    for cp in points {
        match ranges.last_mut() {
            Some(last) if last.1 + 1 == cp => last.1 = cp,
            _ => ranges.push((cp, cp)),
        }
    }
    ranges
}

/// The text each glyph stands for, for `ToUnicode`. `glyphs` is each glyph's
/// id and cluster, in order; `glyph_of` is the font's character map.
fn glyph_texts(
    text: &str,
    glyphs: &[(u16, usize)],
    glyph_of: &dyn Fn(char) -> Option<u16>,
) -> Vec<Option<String>> {
    let starts: std::collections::BTreeSet<usize> = glyphs.iter().map(|g| g.1).collect();
    let mut whole_given = std::collections::BTreeSet::new();
    glyphs
        .iter()
        .map(|&(id, cluster)| {
            let end = starts
                .range(cluster + 1..)
                .next()
                .copied()
                .unwrap_or(text.len());
            let span = text.get(cluster..end)?;
            let in_cluster = glyphs.iter().filter(|g| g.1 == cluster).count();
            if in_cluster == 1 {
                return Some(span.to_string());
            }
            if let Some(c) = span.chars().find(|&c| glyph_of(c) == Some(id)) {
                return Some(c.to_string());
            }
            // Nothing maps to this glyph (a ligature): it takes the cluster.
            whole_given.insert(cluster).then(|| span.to_string())
        })
        .collect()
}

/// A character that is drawn as nothing, or that the font would draw as an
/// empty box, and so is taken out: the default-ignorable code points.
fn is_invisible(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}'
        | '\u{2060}'..='\u{2064}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}')
}

/// The text ready to shape: a tab, a line break (`\r\n` as one) and the line
/// and paragraph separators become one space; the other control and invisible
/// characters are taken out.
fn strip_controls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push(' ');
            }
            '\t' | '\n' | '\u{2028}' | '\u{2029}' => out.push(' '),
            c if c.is_control() || is_invisible(c) => {}
            c => out.push(c),
        }
    }
    out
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

    fn serif(bold: bool) -> FontKey {
        FontKey {
            family: "Source Serif 4".into(),
            bold,
        }
    }

    fn caveat(bold: bool) -> FontKey {
        FontKey {
            family: "Caveat".into(),
            bold,
        }
    }

    #[test]
    fn every_book_family_and_weight_shapes_a_line() {
        let f = fonts();
        for (name, make) in [
            ("Inter", inter as fn(bool) -> FontKey),
            ("Source Serif 4", serif),
            ("Caveat", caveat),
        ] {
            let r = f
                .shape_line(&make(false), "Hamburgefonstiv 1999", 24.0)
                .unwrap();
            let b = f
                .shape_line(&make(true), "Hamburgefonstiv 1999", 24.0)
                .unwrap();
            assert!(
                r.glyphs.len() >= 18 && r.glyphs.iter().all(|g| g.id != 0),
                "{name}"
            );
            assert!(r.width > 100.0 && r.width < 400.0, "{name} {}", r.width);
            assert!(b.glyphs.iter().all(|g| g.id != 0), "{name} bold");
            assert!(
                b.width > r.width,
                "{name}: bold {} regular {}",
                b.width,
                r.width
            );
            // Different fonts, not one file loaded twice.
            assert!(f.font_data(&make(false)).unwrap() != f.font_data(&make(true)).unwrap());
        }
        let w = |k: &FontKey| f.shape_line(k, "Japan", 24.0).unwrap().width;
        assert!(w(&inter(false)) != w(&serif(false)) && w(&serif(false)) != w(&caveat(false)));
    }

    #[test]
    fn the_family_names_are_the_ones_in_the_print_list() {
        // The family string is matched with its spaces taken out, so the
        // page's "Source Serif 4" finds SourceSerif4-Regular.ttf.
        let f = fonts();
        assert!(f.font_data(&serif(false)).is_ok());
        let squeezed = FontKey {
            family: "SourceSerif4".into(),
            bold: true,
        };
        assert!(f.font_data(&squeezed).is_ok());
    }

    #[test]
    fn coverage_lists_each_family_by_its_name() {
        let c = fonts().coverage();
        let names: Vec<&str> = c.iter().map(|c| c.family.as_str()).collect();
        assert_eq!(names, ["Caveat", "Inter", "Source Serif 4"]);
    }

    fn covers(c: &FontCoverage, ch: char) -> bool {
        c.ranges
            .iter()
            .any(|&(a, b)| a <= ch as u32 && ch as u32 <= b)
    }

    #[test]
    fn coverage_has_latin_and_not_emoji() {
        for c in fonts().coverage() {
            for ch in ['A', 'z', '0', '\u{e9}', '\u{fc}', '\u{2019}'] {
                assert!(covers(&c, ch), "{} lacks {ch:?}", c.family);
            }
            for ch in ['\u{1f600}', '\u{4f60}'] {
                assert!(!covers(&c, ch), "{} has {ch:?}", c.family);
            }
            assert!(
                c.ranges.windows(2).all(|w| w[0].1 + 1 < w[1].0),
                "{}",
                c.family
            );
            assert!(c.ranges.iter().all(|&(a, b)| a <= b));
        }
    }

    #[test]
    fn what_coverage_says_is_what_shaping_does() {
        let f = fonts();
        for c in f.coverage() {
            let key = FontKey {
                family: c.family.clone(),
                bold: false,
            };
            for ch in ['e', '\u{e9}', '\u{1f600}', '\u{4f60}', '\u{20ac}'] {
                let shapes = f.shape_line(&key, &ch.to_string(), 12.0).is_ok();
                assert_eq!(covers(&c, ch), shapes, "{} {ch:?}", c.family);
            }
        }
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

    #[test]
    fn a_tab_is_one_space_and_other_controls_vanish() {
        let f = fonts();
        let shape = |t: &str| f.shape_line(&inter(false), t, 24.0).unwrap();
        assert_eq!(shape("a\tb"), shape("a b"));
        assert_eq!(shape("ab\u{0}\u{7f}\u{85}"), shape("ab"));
        assert!(shape("a\tb").glyphs.iter().all(|g| g.id != 0));
        assert!(shape("\u{0}").glyphs.is_empty());
    }

    #[test]
    fn line_breaks_become_one_space() {
        let f = fonts();
        let shape = |t: &str| f.shape_line(&inter(false), t, 24.0).unwrap();
        for brk in ["\n", "\r\n", "\r", "\u{2028}", "\u{2029}"] {
            assert_eq!(shape(&format!("a{brk}b")), shape("a b"), "{brk:?}");
        }
    }

    #[test]
    fn invisible_characters_are_dropped_not_refused() {
        let f = fonts();
        let shape = |t: &str| f.shape_line(&inter(false), t, 24.0).unwrap();
        assert_eq!(shape("co\u{ad}op"), shape("coop"));
        for ch in [
            '\u{34f}', '\u{200b}', '\u{200c}', '\u{200d}', '\u{200e}', '\u{200f}', '\u{202a}',
            '\u{202e}', '\u{2060}', '\u{2064}', '\u{fe00}', '\u{fe0e}', '\u{fe0f}', '\u{feff}',
        ] {
            assert_eq!(shape(&format!("a{ch}b")), shape("ab"), "{:x}", ch as u32);
        }
    }

    #[test]
    fn a_base_letter_and_its_mark_each_keep_their_own_character() {
        let l = fonts().shape_line(&inter(false), "x\u{301}", 24.0).unwrap();
        let texts: Vec<Option<&str>> = l.glyphs.iter().map(|g| g.text.as_deref()).collect();
        assert_eq!(texts, [Some("x"), Some("\u{301}")], "{l:?}");
    }

    #[test]
    fn a_glyph_no_character_maps_to_gets_the_whole_cluster() {
        // The glyph of "é" is reached from U+00E9, not from "e" or U+0301.
        let l = fonts().shape_line(&inter(false), "e\u{301}", 24.0).unwrap();
        let all: String = l.glyphs.iter().filter_map(|g| g.text.as_deref()).collect();
        assert_eq!(all, "e\u{301}");
    }

    #[test]
    fn fi_is_shaped_with_clusters_that_cover_both_letters() {
        // Inter's static fonts do not ligate "fi", so there are two glyphs,
        // one per letter; a font that does ligate gives one glyph at 0.
        let l = fonts().shape_line(&inter(false), "fi", 24.0).unwrap();
        assert_eq!(l.text, "fi");
        let clusters: Vec<usize> = l.glyphs.iter().map(|g| g.cluster).collect();
        assert!(
            clusters == [0] || clusters == [0, 1],
            "unexpected clusters {clusters:?}"
        );
        assert!(l.glyphs.iter().all(|g| g.id != 0));
    }

    #[test]
    fn a_combining_mark_stays_in_its_base_letters_cluster() {
        let l = fonts()
            .shape_line(&inter(false), "e\u{301}x", 24.0)
            .unwrap();
        assert!(l.glyphs.iter().all(|g| g.id != 0));
        let (last, before) = l.glyphs.split_last().unwrap();
        assert_eq!(last.cluster, "e\u{301}".len());
        assert!(before.iter().all(|g| g.cluster == 0));
        assert!(l.width > 0.0);
    }

    #[test]
    fn a_ligature_takes_the_whole_cluster_and_a_mark_its_own_character() {
        // Glyph 10 stands for "fi" (no character maps to it); glyph 11 is "x"
        // and 12 the mark after it, both in x's cluster.
        let cmap = |c: char| match c {
            'x' => Some(11),
            '\u{301}' => Some(12),
            _ => None,
        };
        let texts = glyph_texts("fix\u{301}", &[(10, 0), (11, 2), (12, 2)], &cmap);
        assert_eq!(
            texts,
            [
                Some("fi".to_string()),
                Some("x".into()),
                Some("\u{301}".into())
            ]
        );
        // Two glyphs in one cluster and neither mapped: only the first gets it.
        let texts = glyph_texts("fi", &[(10, 0), (13, 0)], &|_| None);
        assert_eq!(texts, [Some("fi".to_string()), None]);
    }

    #[test]
    fn a_space_has_a_glyph_and_an_advance() {
        let l = fonts().shape_line(&inter(false), " ", 24.0).unwrap();
        assert_eq!(l.glyphs.len(), 1);
        assert_ne!(l.glyphs[0].id, 0);
        assert!(l.glyphs[0].advance > 0.0);
    }
}
