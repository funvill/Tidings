//! Writing a print job as a PDF/X-3:2002 file for Blurb's PDF to Book, or as
//! the plain PDF.
//!
//! The rules are the "must"s of `docs/print-facts.md`, "Step 3": a PDF 1.3
//! file (classic cross-reference table, no object streams), no transparency,
//! no encryption, an output intent carrying the printer's profile, a
//! `MediaBox`, `BleedBox` and `TrimBox` on every page, photos and coloured
//! fills in an ICC-based sRGB space, black as CMYK, every font embedded.
//!
//! The plain PDF (no printer profile) is written the same way, except that
//! its output intent carries the built-in sRGB profile the photos already
//! use, nothing is written in CMYK (ink black is refused), and it does not
//! name itself PDF/X: no `GTS_PDFXVersion`. Its profile is a display
//! (`mntr`) profile, which PDF/X-3 does not allow as an output intent, and
//! its trim marks sit in the bleed, so a PDF/X claim would be false.
//!
//! Objects go to the file one at a time as each page is finished, so a long
//! book is never held in memory whole. Fonts are written last, each as one
//! subset of every glyph the book used.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs::File;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufWriter, Write as _};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use pdf_writer::types::{
    CidFontType, FontFlags, OutputIntentSubtype, ProcSet, SystemInfo, TrappingStatus, UnicodeCmap,
};
use pdf_writer::writers::{Catalog, ColorSpace, DocumentInfo};
use pdf_writer::{Chunk, Content, Date, Filter, Name, Rect, Ref, Str, TextStr};
use rustybuzz::ttf_parser;
use subsetter::GlyphRemapper;

use super::model::{Color, FontKey, PrintItem, PrintJob, PrintPage, Rotation, visible_part};
use super::photo::prepare_photo;
use super::text::{FontSet, ShapedLine, line_start_x};
use crate::error::PrintError;

/// The printing condition the file is made for: the printer's ICC profile
/// and its name.
pub struct OutputIntent {
    pub icc: Vec<u8>,
    pub condition: String,
}

/// What the progress callback asks the writer to do next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flow {
    Continue,
    Cancel,
}

/// The file header: the version, then four bytes above 127 so file
/// transfers treat the file as binary.
const HEADER: &[u8] = b"%PDF-1.3\n%\xE2\xE3\xCF\xD3\n";
/// The page resource name of the ICC-based sRGB colour space.
const SRGB: Name<'static> = Name(b"CsSRGB");
/// The plain PDF's printing condition: the built-in sRGB profile.
const PLAIN_CONDITION: &str = "sRGB IEC61966-2.1";
/// Blurb's rich black, 60/50/50/100.
const RICH_BLACK: [f32; 4] = [0.6, 0.5, 0.5, 1.0];
/// The character collection of every embedded font: glyph ids as CIDs.
const IDENTITY: SystemInfo<'static> = SystemInfo {
    registry: Str(b"Adobe"),
    ordering: Str(b"Identity"),
    supplement: 0,
};

/// Writes the job to `out`. Calls `progress(pages_done, pages_total)` after
/// each page. With `intent` the file is PDF/X-3:2002 for that printing
/// condition; without, it is the plain PDF (see the module notes).
///
/// The file is written as `<out>.part` and renamed over `out` when it is
/// complete. On an error or a cancel the `.part` file is deleted and an
/// existing `out` is left as it was.
pub fn write_pdf(
    job: &PrintJob,
    fonts: &FontSet,
    intent: Option<&OutputIntent>,
    out: &Path,
    progress: &mut dyn FnMut(usize, usize) -> Flow,
) -> Result<(), PrintError> {
    let shown = out.display().to_string();
    check_job(job).map_err(|reason| write_error(&shown, reason))?;
    let printer = match intent {
        Some(intent) => Some((
            intent,
            check_profile(&intent.icc, job)
                .map_err(|reason| PrintError::ProfileUnusable { reason })?,
        )),
        None => {
            if uses_ink_black(job) {
                return Err(PrintError::ProfileUnusable {
                    reason: "the plain PDF has no CMYK profile, but the book prints its black as CMYK ink"
                        .into(),
                });
            }
            None
        }
    };
    let mut part = PartFile {
        path: part_path(out),
        keep: false,
    };
    let file = File::create(&part.path).map_err(|e| write_error(&shown, e))?;
    write_book(job, fonts, printer, file, &shown, progress)?;
    std::fs::rename(&part.path, out).map_err(|e| write_error(&shown, e))?;
    part.keep = true;
    Ok(())
}

/// `<out>.part`: the whole file name with `.part` added.
fn part_path(out: &Path) -> PathBuf {
    let mut name = out.as_os_str().to_owned();
    name.push(".part");
    PathBuf::from(name)
}

/// Deletes the unfinished file when dropped, unless told to keep it.
struct PartFile {
    path: PathBuf,
    keep: bool,
}

impl Drop for PartFile {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

fn write_error(shown: &str, reason: impl std::fmt::Display) -> PrintError {
    PrintError::Write {
        path: shown.to_string(),
        reason: reason.to_string(),
    }
}

/// How far a trim box may stick out of its page, in points.
const TRIM_TOLERANCE: f64 = 0.01;

/// Refuses a job that cannot make a PDF: no pages, or a page whose trim box
/// is not inside the page. Checked before any file is created.
fn check_job(job: &PrintJob) -> Result<(), String> {
    if job.pages.is_empty() {
        return Err("the book has no pages".into());
    }
    for (number, page) in (1..).zip(&job.pages) {
        let t = &page.trim;
        let inside = [page.width, page.height, t.x, t.y, t.w, t.h]
            .iter()
            .all(|v| v.is_finite())
            && page.width > 0.0
            && page.height > 0.0
            && t.w > 0.0
            && t.h > 0.0
            && t.x >= -TRIM_TOLERANCE
            && t.y >= -TRIM_TOLERANCE
            && t.x + t.w <= page.width + TRIM_TOLERANCE
            && t.y + t.h <= page.height + TRIM_TOLERANCE;
        if !inside {
            return Err(format!(
                "page {number}'s trim box is not inside the page ({} x {} pt)",
                page.width, page.height
            ));
        }
    }
    for (number, page) in (1..).zip(&job.pages) {
        let bad = page.items.iter().any(|item| match item {
            PrintItem::Fill { rect, .. } | PrintItem::Photo { rect, .. } => {
                ![rect.x, rect.y, rect.w, rect.h]
                    .iter()
                    .all(|v| v.is_finite())
            }
            PrintItem::TextLine {
                size, x, baseline, ..
            } => !(size.is_finite() && *size > 0.0 && x.is_finite() && baseline.is_finite()),
        });
        if bad {
            return Err(format!(
                "page {number} has an item with a position or size that is not a usable number"
            ));
        }
    }
    Ok(())
}

/// Checks the printer profile and returns its number of colour components
/// (the `N` of the profile stream). When the job prints black as ink
/// (`BlackInk` or `RichBlack`, written as CMYK), the profile must be a CMYK
/// one.
fn check_profile(icc: &[u8], job: &PrintJob) -> Result<i32, String> {
    let components = profile_components(icc)?;
    if uses_ink_black(job) && components != 4 {
        return Err(
            "the profile is not a CMYK profile, but the book prints its black as CMYK ink".into(),
        );
    }
    Ok(components)
}

/// Whether the job prints any black as ink (`BlackInk` or `RichBlack`,
/// written as CMYK).
fn uses_ink_black(job: &PrintJob) -> bool {
    job.pages.iter().flat_map(|p| &p.items).any(|item| {
        matches!(
            item,
            PrintItem::Fill { color, .. } | PrintItem::TextLine { color, .. }
                if matches!(color, Color::BlackInk | Color::RichBlack)
        )
    })
}

/// Checks a profile chosen as Blurb's, before it is remembered: a whole ICC
/// profile (as `write_pdf` checks it) for CMYK, since the Blurb pages print
/// their black as CMYK ink.
pub fn check_printer_profile(icc: &[u8]) -> Result<(), PrintError> {
    let unusable = |reason: String| PrintError::ProfileUnusable { reason };
    match profile_components(icc).map_err(unusable)? {
        4 => Ok(()),
        3 => Err(unusable("it is an RGB profile, not a CMYK one".into())),
        _ => Err(unusable("it is a grey profile, not a CMYK one".into())),
    }
}

/// Checks that `icc` is a whole profile and returns its number of colour
/// components.
///
/// The profile must be whole: the `acsp` signature, an ICC version 2 or 4, a
/// size field equal to its length, at least one tag, and every tag inside the
/// file.
///
/// PDF/X-3:2002 needs the output intent's profile to be a printer-class
/// (`prtr`) profile; grey, RGB and CMYK conditions are all allowed, and
/// Blurb's is CMYK. Version 4 and other classes are still accepted, because
/// Blurb's real profile has not been inspected yet; the class is not
/// enforced.
fn profile_components(icc: &[u8]) -> Result<i32, String> {
    if icc.len() < 132 || icc.get(36..40) != Some(b"acsp") {
        return Err("the file is not an ICC profile".into());
    }
    let word = |at: usize| {
        icc.get(at..at + 4)
            .and_then(|b| <[u8; 4]>::try_from(b).ok())
            .map(|b| u32::from_be_bytes(b) as usize)
    };
    if word(0) != Some(icc.len()) {
        return Err("the profile is cut off or damaged (its size does not match)".into());
    }
    let tags = word(128).unwrap_or(0);
    if tags == 0 || tags > (icc.len() - 132) / 12 {
        return Err("the profile has no usable tag table".into());
    }
    for i in 0..tags {
        let at = 132 + 12 * i;
        let (offset, size) = (word(at + 4).unwrap_or(usize::MAX), word(at + 8));
        let end = size.and_then(|size| offset.checked_add(size));
        if end.is_none_or(|end| end > icc.len()) {
            return Err("the profile is cut off or damaged (a tag runs past its end)".into());
        }
    }
    let version = icc[8];
    if version != 2 && version != 4 {
        return Err(format!(
            "the profile is ICC version {version}; versions 2 and 4 are accepted"
        ));
    }
    match &icc[16..20] {
        b"CMYK" => Ok(4),
        b"RGB " => Ok(3),
        b"GRAY" => Ok(1),
        _ => Err("the profile is not a grey, RGB or CMYK profile".into()),
    }
}

/// Writes the whole file and closes it. The file is closed when this
/// returns, on success or failure.
fn write_book(
    job: &PrintJob,
    fonts: &FontSet,
    printer: Option<(&OutputIntent, i32)>,
    file: File,
    shown: &str,
    progress: &mut dyn FnMut(usize, usize) -> Flow,
) -> Result<(), PrintError> {
    let mut sink = Sink {
        file: BufWriter::new(file),
        pos: 0,
        offsets: Vec::new(),
        shown: shown.to_string(),
    };
    sink.raw(HEADER)?;
    let pages = sink.alloc();
    let srgb = sink.alloc();
    let mut book = Book {
        sink,
        fonts,
        used: Vec::new(),
        pages,
        srgb,
    };
    let total = job.pages.len();
    let mut page_refs = Vec::with_capacity(total);
    for (i, page) in job.pages.iter().enumerate() {
        page_refs.push(book.page(page, i + 1)?);
        if progress(i + 1, total) == Flow::Cancel {
            return Err(PrintError::Cancelled);
        }
    }

    let Book { mut sink, used, .. } = book;
    for font in &used {
        write_font(&mut sink, font)?;
    }
    let srgb_icc = deflate(&srgb_profile());
    sink.object(|c| {
        c.icc_profile(srgb, &srgb_icc)
            .n(3)
            .filter(Filter::FlateDecode);
    })?;
    // The plain PDF's output intent is the sRGB profile the photos use.
    let (dest, condition) = match printer {
        Some((intent, components)) => {
            let dest = sink.alloc();
            let printer_icc = deflate(&intent.icc);
            sink.object(|c| {
                c.icc_profile(dest, &printer_icc)
                    .n(components)
                    .filter(Filter::FlateDecode);
            })?;
            (dest, intent.condition.as_str())
        }
        None => (srgb, PLAIN_CONDITION),
    };
    sink.object(|c| {
        c.pages(pages)
            .kids(page_refs.iter().copied())
            .count(i32::try_from(total).unwrap_or(i32::MAX));
    })?;
    let catalog = sink.alloc();
    sink.object(|c| {
        let mut cat = c.indirect(catalog).start::<Catalog>();
        cat.pages(pages);
        // `GTS_PDFX` is the subtype print readers honour; with no
        // `GTS_PDFXVersion` in the Info it states the colour, not a claim.
        cat.output_intents()
            .push()
            .subtype(OutputIntentSubtype::PDFX)
            .output_condition_identifier(TextStr(condition))
            .output_condition(TextStr(condition))
            .info(TextStr(condition))
            .dest_output_profile(dest);
    })?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let date = pdf_date(now.as_secs());
    let producer = format!("Tidings {}", crate::VERSION);
    let info = sink.alloc();
    sink.object(|c| {
        let mut d = c.indirect(info).start::<DocumentInfo>();
        d.title(TextStr(&job.title));
        d.creator(TextStr("Tidings"));
        d.producer(TextStr(&producer));
        d.creation_date(date);
        d.modified_date(date);
        d.trapped(TrappingStatus::NotTrapped);
        if printer.is_some() {
            d.pair(Name(b"GTS_PDFXVersion"), Str(b"PDF/X-3:2002"));
        }
    })?;
    let id = file_id(job, shown, now.as_nanos());
    sink.finish(catalog, info, &id)
}

/// Writes objects to the file one at a time and remembers where each one
/// starts, for the cross-reference table.
struct Sink {
    file: BufWriter<File>,
    pos: u64,
    /// The byte offset of object `n` at index `n - 1`, once written.
    offsets: Vec<Option<u64>>,
    shown: String,
}

impl Sink {
    /// A new object number.
    fn alloc(&mut self) -> Ref {
        self.offsets.push(None);
        Ref::new(i32::try_from(self.offsets.len()).unwrap_or(i32::MAX))
    }

    fn raw(&mut self, bytes: &[u8]) -> Result<(), PrintError> {
        self.file
            .write_all(bytes)
            .map_err(|e| write_error(&self.shown, e))?;
        self.pos += bytes.len() as u64;
        Ok(())
    }

    /// Writes the one object `build` puts in a chunk.
    fn object(&mut self, build: impl FnOnce(&mut Chunk)) -> Result<(), PrintError> {
        let mut chunk = Chunk::new();
        build(&mut chunk);
        let refs: Vec<Ref> = chunk.refs().collect();
        let [id] = refs[..] else {
            return Err(write_error(&self.shown, "internal: not one object"));
        };
        let slot = usize::try_from(id.get())
            .ok()
            .and_then(|n| n.checked_sub(1))
            .and_then(|i| self.offsets.get_mut(i));
        match slot {
            Some(slot @ None) => *slot = Some(self.pos),
            _ => return Err(write_error(&self.shown, "internal: bad object number")),
        }
        self.raw(chunk.as_bytes())
    }

    /// Writes the cross-reference table and the trailer, then flushes and
    /// closes the file.
    fn finish(mut self, root: Ref, info: Ref, id: &[u8; 16]) -> Result<(), PrintError> {
        let xref = self.pos;
        let size = self.offsets.len() + 1;
        let mut tail = format!("xref\n0 {size}\n0000000000 65535 f \n");
        for offset in &self.offsets {
            let Some(offset) = offset else {
                return Err(write_error(
                    &self.shown,
                    "internal: an object was not written",
                ));
            };
            // Each entry is exactly 20 bytes: the line ends in a space and LF.
            let _ = writeln!(tail, "{offset:010} 00000 n ");
        }
        let hex: String = id.iter().map(|b| format!("{b:02X}")).collect();
        let _ = write!(
            tail,
            "trailer\n<< /Size {size} /Root {} 0 R /Info {} 0 R /ID [<{hex}> <{hex}>] >>\nstartxref\n{xref}\n%%EOF\n",
            root.get(),
            info.get(),
        );
        self.raw(tail.as_bytes())?;
        let shown = self.shown;
        let file = self
            .file
            .into_inner()
            .map_err(|e| write_error(&shown, e.error()))?;
        file.sync_all().map_err(|e| write_error(&shown, e))
    }
}

/// The state kept while pages are written.
struct Book<'a> {
    sink: Sink,
    fonts: &'a FontSet,
    used: Vec<FontUse<'a>>,
    pages: Ref,
    srgb: Ref,
}

/// A font the book uses, gathered while pages are written.
struct FontUse<'a> {
    key: FontKey,
    data: &'a [u8],
    type0: Ref,
    remapper: GlyphRemapper,
    /// Advance widths in thousandths of the em, by subset glyph id.
    widths: BTreeMap<u16, f32>,
    /// The text each subset glyph stands for.
    text: BTreeMap<u16, String>,
}

/// A run of glyphs drawn from one text position.
struct Run {
    x: f64,
    y: f64,
    pieces: Vec<Piece>,
}

enum Piece {
    /// Two-byte glyph codes.
    Glyphs(Vec<u8>),
    /// A `TJ` adjustment, in thousandths of the font size, positive to the left.
    Adjust(f32),
}

impl Book<'_> {
    /// Writes one page (its photos, content and page object); returns the
    /// page object. `number` counts from 1.
    fn page(&mut self, page: &PrintPage, number: usize) -> Result<Ref, PrintError> {
        let h = page.height;
        let mut content = Content::new();
        let mut images: Vec<Ref> = Vec::new();
        let mut fonts_here: BTreeSet<usize> = BTreeSet::new();
        for item in &page.items {
            match item {
                PrintItem::Fill { rect, color } => {
                    set_fill(&mut content, color);
                    content
                        .rect(pt(rect.x), pt(h - rect.y - rect.h), pt(rect.w), pt(rect.h))
                        .fill_nonzero();
                }
                PrintItem::Photo { path, crop, rect } => {
                    let Some((shown, crop)) = visible_part(rect, crop, page.width, h) else {
                        continue;
                    };
                    let photo = prepare_photo(Path::new(path), &crop, shown.w, shown.h)?;
                    let id = self.sink.alloc();
                    let srgb = self.srgb;
                    self.sink.object(|c| {
                        let mut img = c.image_xobject(id, &photo.jpeg);
                        img.filter(Filter::DctDecode);
                        img.width(px(photo.width_px));
                        img.height(px(photo.height_px));
                        img.color_space().icc_based(srgb);
                        img.bits_per_component(8);
                    })?;
                    let name = format!("Im{}", images.len());
                    images.push(id);
                    content
                        .save_state()
                        .transform([
                            pt(shown.w),
                            0.0,
                            0.0,
                            pt(shown.h),
                            pt(shown.x),
                            pt(h - shown.y - shown.h),
                        ])
                        .x_object(Name(name.as_bytes()))
                        .restore_state();
                }
                PrintItem::TextLine {
                    text,
                    font,
                    size,
                    color,
                    x,
                    baseline,
                    align,
                    rotate,
                } => {
                    let line = self
                        .fonts
                        .shape_line(font, text, *size)
                        .map_err(|e| on_page(e, number))?;
                    if line.glyphs.is_empty() {
                        continue;
                    }
                    let index = self.font_index(font)?;
                    fonts_here.insert(index);
                    let start = line_start_x(*x, line.width, align);
                    let runs = self.used[index].place(&line, *size, start, h - baseline);
                    set_fill(&mut content, color);
                    let name = format!("F{index}");
                    content.begin_text();
                    content.set_font(Name(name.as_bytes()), pt(*size));
                    // A quarter turn clockwise about the anchor (x, baseline):
                    // in the PDF's y-up space a point's offset (dx, dy) from
                    // the anchor becomes (dy, -dx), and the text advances
                    // along -y with the glyphs' tops toward +x.
                    let (ax, ay) = (*x, h - baseline);
                    for run in &runs {
                        let matrix = match rotate {
                            Rotation::None => [1.0, 0.0, 0.0, 1.0, pt(run.x), pt(run.y)],
                            Rotation::Clockwise90 => [
                                0.0,
                                -1.0,
                                1.0,
                                0.0,
                                pt(ax + (run.y - ay)),
                                pt(ay - (run.x - ax)),
                            ],
                        };
                        content.set_text_matrix(matrix);
                        let mut show = content.show_positioned();
                        let mut items = show.items();
                        for piece in &run.pieces {
                            match piece {
                                Piece::Glyphs(codes) => items.show(Str(codes)),
                                Piece::Adjust(by) => items.adjust(*by),
                            };
                        }
                    }
                    content.end_text();
                }
            }
        }

        let stream = deflate(&content.finish());
        let content_id = self.sink.alloc();
        self.sink.object(|c| {
            c.stream(content_id, &stream).filter(Filter::FlateDecode);
        })?;

        let page_id = self.sink.alloc();
        let media = Rect::new(0.0, 0.0, pt(page.width), pt(h));
        // A trim box may stick out by the tolerance `check_job` allows; the
        // file's must not leave the page (the bleed box).
        let t = &page.trim;
        let (left, right) = (t.x.max(0.0), (t.x + t.w).min(page.width));
        let (top, bottom) = (t.y.max(0.0), (t.y + t.h).min(h));
        let trim = Rect::new(pt(left), pt(h - bottom), pt(right), pt(h - top));
        let fonts: Vec<(String, Ref)> = fonts_here
            .iter()
            .map(|&i| (format!("F{i}"), self.used[i].type0))
            .collect();
        let images: Vec<(String, Ref)> = images
            .iter()
            .enumerate()
            .map(|(i, &r)| (format!("Im{i}"), r))
            .collect();
        let (pages, srgb) = (self.pages, self.srgb);
        self.sink.object(|c| {
            let mut p = c.page(page_id);
            p.parent(pages)
                .media_box(media)
                .bleed_box(media)
                .trim_box(trim)
                .contents(content_id);
            let mut res = p.resources();
            res.proc_sets([ProcSet::Pdf, ProcSet::Text, ProcSet::ImageColor]);
            res.color_spaces()
                .insert(SRGB)
                .start::<ColorSpace>()
                .icc_based(srgb);
            if !fonts.is_empty() {
                let mut dict = res.fonts();
                for (name, r) in &fonts {
                    dict.pair(Name(name.as_bytes()), *r);
                }
            }
            if !images.is_empty() {
                let mut dict = res.x_objects();
                for (name, r) in &images {
                    dict.pair(Name(name.as_bytes()), *r);
                }
            }
        })?;
        Ok(page_id)
    }

    /// The index of `key` in `used`, adding it on first use.
    fn font_index(&mut self, key: &FontKey) -> Result<usize, PrintError> {
        if let Some(i) = self.used.iter().position(|u| &u.key == key) {
            return Ok(i);
        }
        let data = self.fonts.font_data(key)?;
        let type0 = self.sink.alloc();
        self.used.push(FontUse {
            key: key.clone(),
            data,
            type0,
            remapper: GlyphRemapper::new(),
            widths: BTreeMap::new(),
            text: BTreeMap::new(),
        });
        Ok(self.used.len() - 1)
    }
}

impl FontUse<'_> {
    /// Adds the line's glyphs to the subset and lays them out as runs, each
    /// glyph exactly where the shaper put it (`TJ` adjustments carry the
    /// kerning). `base_y` is the baseline in PDF coordinates.
    fn place(&mut self, line: &ShapedLine, size: f64, start: f64, base_y: f64) -> Vec<Run> {
        let face = ttf_parser::Face::parse(self.data, 0).ok();
        let upem = face
            .as_ref()
            .map_or(1000.0, |f| f64::from(f.units_per_em()));
        let width_of = |id: u16| {
            face.as_ref()
                .and_then(|f| f.glyph_hor_advance(ttf_parser::GlyphId(id)))
                .map_or(0.0, |a| f64::from(a) * 1000.0 / upem)
        };
        let mut runs: Vec<Run> = Vec::new();
        // Where the text position is after the last glyph shown.
        let mut cur_x = 0.0;
        let mut pen = 0.0;
        for g in &line.glyphs {
            let new = self.remapper.remap(g.id);
            let w = width_of(g.id);
            self.widths.insert(new, w as f32);
            if let Some(meaning) = &g.text {
                self.text.entry(new).or_insert_with(|| meaning.clone());
            }
            let gx = start + pen + g.x_offset;
            let gy = base_y + g.y_offset;
            pen += g.advance;
            let same_line = runs.last().is_some_and(|r| (r.y - gy).abs() < 1e-6);
            if !same_line {
                runs.push(Run {
                    x: gx,
                    y: gy,
                    pieces: Vec::new(),
                });
                cur_x = gx;
            }
            let Some(run) = runs.last_mut() else {
                continue;
            };
            let adjust = (cur_x - gx) * 1000.0 / size;
            if adjust.abs() > 1e-3 {
                run.pieces.push(Piece::Adjust(adjust as f32));
            }
            let code = new.to_be_bytes();
            match run.pieces.last_mut() {
                Some(Piece::Glyphs(codes)) => codes.extend_from_slice(&code),
                _ => run.pieces.push(Piece::Glyphs(code.to_vec())),
            }
            cur_x = gx + w * size / 1000.0;
        }
        runs
    }
}

/// Writes one font: Type 0 with Identity-H, a CIDFontType2 descendant, its
/// descriptor, the subset as `FontFile2`, and the `ToUnicode` map.
fn write_font(sink: &mut Sink, font: &FontUse) -> Result<(), PrintError> {
    let missing = || PrintError::FontMissing {
        family: font.key.family.clone(),
        bold: font.key.bold,
    };
    let face = ttf_parser::Face::parse(font.data, 0).map_err(|_| missing())?;
    let subset = subsetter::subset(font.data, 0, &font.remapper).map_err(|e| {
        write_error(
            &sink.shown,
            format!("cannot embed the font {}: {e}", font.key.family),
        )
    })?;
    let upem = f64::from(face.units_per_em());
    let scale = |v: i16| (f64::from(v) * 1000.0 / upem) as f32;
    let postscript = postscript_name(&face).unwrap_or_else(|| {
        let weight = if font.key.bold { "Bold" } else { "Regular" };
        format!("{}-{weight}", font.key.family.replace(' ', ""))
    });
    let base = format!("{}+{postscript}", subset_tag(&font.remapper));
    let base = Name(base.as_bytes());

    let (cid, descriptor, file, cmap) = (sink.alloc(), sink.alloc(), sink.alloc(), sink.alloc());
    sink.object(|c| {
        c.type0_font(font.type0)
            .base_font(base)
            .encoding_predefined(Name(b"Identity-H"))
            .descendant_font(cid)
            .to_unicode(cmap);
    })?;
    let notdef = face
        .glyph_hor_advance(ttf_parser::GlyphId(0))
        .map_or(0.0, |a| f64::from(a) * 1000.0 / upem) as f32;
    sink.object(|c| {
        let mut f = c.cid_font(cid);
        f.subtype(CidFontType::Type2)
            .base_font(base)
            .system_info(IDENTITY)
            .font_descriptor(descriptor)
            .default_width(notdef)
            .cid_to_gid_map_predefined(Name(b"Identity"));
        let mut widths = f.widths();
        for (first, run) in consecutive(&font.widths) {
            widths.consecutive(first, run);
        }
    })?;
    let bbox = face.global_bounding_box();
    let italic = face.italic_angle();
    let mut flags = FontFlags::NON_SYMBOLIC;
    if italic != 0.0 {
        flags |= FontFlags::ITALIC;
    }
    let weight = f32::from(face.weight().to_number());
    sink.object(|c| {
        c.font_descriptor(descriptor)
            .name(base)
            .flags(flags)
            .bbox(Rect::new(
                scale(bbox.x_min),
                scale(bbox.y_min),
                scale(bbox.x_max),
                scale(bbox.y_max),
            ))
            .italic_angle(italic)
            .ascent(scale(face.ascender()))
            .descent(scale(face.descender()))
            .cap_height(scale(face.capital_height().unwrap_or(face.ascender())))
            .stem_v(10.0 + 0.244 * (weight - 50.0))
            .font_file2(file);
    })?;
    let packed = deflate(&subset);
    let length1 = i32::try_from(subset.len()).unwrap_or(i32::MAX);
    sink.object(|c| {
        c.stream(file, &packed)
            .filter(Filter::FlateDecode)
            .pair(Name(b"Length1"), length1);
    })?;
    let mut map = UnicodeCmap::new(Name(b"Tidings-UTF16"), IDENTITY);
    for (&gid, text) in &font.text {
        map.pair_with_multiple(gid, text.chars());
    }
    let map = deflate(&map.finish());
    sink.object(|c| {
        c.stream(cmap, &map).filter(Filter::FlateDecode);
    })
}

/// The font's PostScript name, kept to the characters a PDF name allows
/// without escapes.
fn postscript_name(face: &ttf_parser::Face) -> Option<String> {
    let name = face
        .names()
        .into_iter()
        .filter(|n| n.name_id == ttf_parser::name_id::POST_SCRIPT_NAME)
        .find_map(|n| n.to_string())?;
    let clean: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    (!clean.is_empty()).then_some(clean)
}

/// Six capital letters naming the subset, from the font's own ids of the
/// glyphs in it (in the order the subset numbers them).
fn subset_tag(remapper: &GlyphRemapper) -> String {
    let mut hasher = DefaultHasher::new();
    for gid in remapper.remapped_gids() {
        gid.hash(&mut hasher);
    }
    let mut n = hasher.finish();
    (0..6)
        .map(|_| {
            let letter = b'A' + (n % 26) as u8;
            n /= 26;
            char::from(letter)
        })
        .collect()
}

/// Runs of consecutive glyph ids with their widths.
fn consecutive(widths: &BTreeMap<u16, f32>) -> Vec<(u16, Vec<f32>)> {
    let mut runs: Vec<(u16, Vec<f32>)> = Vec::new();
    for (&gid, &w) in widths {
        match runs.last_mut() {
            Some((first, ws)) if usize::from(*first) + ws.len() == usize::from(gid) => ws.push(w),
            _ => runs.push((gid, vec![w])),
        }
    }
    runs
}

/// Fills in `MissingGlyph`'s page number (1-based).
fn on_page(e: PrintError, number: usize) -> PrintError {
    match e {
        PrintError::MissingGlyph { ch, family, .. } => PrintError::MissingGlyph {
            ch,
            family,
            page: number,
        },
        other => other,
    }
}

fn set_fill(content: &mut Content, color: &Color) {
    match color {
        Color::Srgb { r, g, b } => {
            content.set_fill_color_space(SRGB);
            content.set_fill_color([r, g, b].map(|v| f32::from(*v) / 255.0));
        }
        Color::BlackInk => {
            content.set_fill_cmyk(0.0, 0.0, 0.0, 1.0);
        }
        Color::RichBlack => {
            let [c, m, y, k] = RICH_BLACK;
            content.set_fill_cmyk(c, m, y, k);
        }
    }
}

fn pt(v: f64) -> f32 {
    v as f32
}

fn px(v: u32) -> i32 {
    i32::try_from(v).unwrap_or(i32::MAX)
}

fn deflate(data: &[u8]) -> Vec<u8> {
    miniz_oxide::deflate::compress_to_vec_zlib(data, 6)
}

/// A PDF date for `secs` after 1970, in UTC.
fn pdf_date(secs: u64) -> Date {
    let (y, m, d) = civil_from_days(i64::try_from(secs / 86_400).unwrap_or(0));
    let rem = secs % 86_400;
    let small = |v: u64| u8::try_from(v).unwrap_or(0);
    Date::new(u16::try_from(y).unwrap_or(1970))
        .month(m)
        .day(d)
        .hour(small(rem / 3600))
        .minute(small(rem / 60 % 60))
        .second(small(rem % 60))
        .utc_offset_hour(0)
        .utc_offset_minute(0)
}

/// Year, month and day of a day count from 1970-01-01 (Howard Hinnant's
/// `civil_from_days`).
fn civil_from_days(days: i64) -> (i64, u8, u8) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (
        y,
        u8::try_from(m).unwrap_or(1),
        u8::try_from(d).unwrap_or(1),
    )
}

/// A file identifier unique to this writing of this book.
fn file_id(job: &PrintJob, shown: &str, nanos: u128) -> [u8; 16] {
    let mut id = [0u8; 16];
    for (half, salt) in id.chunks_mut(8).zip([0u8, 1]) {
        let mut hasher = DefaultHasher::new();
        (salt, &job.title, job.pages.len(), shown, nanos).hash(&mut hasher);
        half.copy_from_slice(&hasher.finish().to_be_bytes());
    }
    id
}

/// A small ICC version 2 sRGB display profile, built here: PDF 1.3 readers
/// know version 2 profiles, and moxcms writes version 4. The colorants and
/// white point are moxcms's own sRGB numbers; the tone curves are the sRGB
/// curve sampled at 1024 points.
pub fn srgb_profile() -> Vec<u8> {
    let reference = moxcms::ColorProfile::new_srgb();
    let white = reference.media_white_point.unwrap_or(reference.white_point);
    let xyz = |v: moxcms::Xyzd| {
        let mut out = b"XYZ \0\0\0\0".to_vec();
        for c in [v.x, v.y, v.z] {
            out.extend_from_slice(&s15f16(c));
        }
        out
    };
    let mut curve = b"curv\0\0\0\0".to_vec();
    curve.extend_from_slice(&1024u32.to_be_bytes());
    for i in 0..1024u32 {
        let v = f64::from(i) / 1023.0;
        let linear = if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        };
        let sample = (linear * 65535.0).round().clamp(0.0, 65535.0) as u16;
        curve.extend_from_slice(&sample.to_be_bytes());
    }
    let tags: Vec<(&[u8; 4], Vec<u8>)> = vec![
        (
            b"desc",
            text_description("sRGB IEC61966-2.1 (Tidings, ICC v2)"),
        ),
        (b"cprt", text_type("No copyright. Use freely.")),
        (b"wtpt", xyz(white)),
        (b"rXYZ", xyz(reference.red_colorant)),
        (b"gXYZ", xyz(reference.green_colorant)),
        (b"bXYZ", xyz(reference.blue_colorant)),
        (b"rTRC", curve.clone()),
        (b"gTRC", curve.clone()),
        (b"bTRC", curve),
    ];

    let table_end = 128 + 4 + 12 * tags.len();
    let mut table = u32_be(tags.len()).to_vec();
    let mut data: Vec<u8> = Vec::new();
    // (offset, index of the tag that first used it)
    let mut placed: Vec<(usize, usize)> = Vec::new();
    for (i, (sig, body)) in tags.iter().enumerate() {
        // Tags with the same body share one copy.
        let offset = match placed.iter().find(|(_, j)| tags[*j].1 == *body) {
            Some((offset, _)) => *offset,
            None => {
                data.resize(data.len().next_multiple_of(4), 0);
                let offset = table_end + data.len();
                data.extend_from_slice(body);
                placed.push((offset, i));
                offset
            }
        };
        table.extend_from_slice(*sig);
        table.extend_from_slice(&u32_be(offset));
        table.extend_from_slice(&u32_be(body.len()));
    }
    data.resize(data.len().next_multiple_of(4), 0);

    let mut out = Vec::with_capacity(table_end + data.len());
    out.extend_from_slice(&u32_be(table_end + data.len()));
    out.extend_from_slice(&[0; 4]); // preferred CMM: none
    out.extend_from_slice(&[2, 0x10, 0, 0]); // version 2.1
    out.extend_from_slice(b"mntrRGB XYZ ");
    for part in [2026u16, 12, 6, 0, 0, 0] {
        out.extend_from_slice(&part.to_be_bytes());
    }
    out.extend_from_slice(b"acsp");
    // Platform, flags, manufacturer, model, attributes, rendering intent.
    out.extend_from_slice(&[0; 4 + 4 + 4 + 4 + 8 + 4]);
    for c in [0.9642, 1.0, 0.8249] {
        out.extend_from_slice(&s15f16(c)); // the PCS illuminant, D50
    }
    out.resize(128, 0);
    out.extend_from_slice(&table);
    out.extend_from_slice(&data);
    out
}

fn u32_be(v: usize) -> [u8; 4] {
    u32::try_from(v).unwrap_or(u32::MAX).to_be_bytes()
}

fn s15f16(v: f64) -> [u8; 4] {
    ((v * 65536.0).round() as i32).to_be_bytes()
}

/// An ICC v2 `textDescriptionType` with ASCII text only.
fn text_description(text: &str) -> Vec<u8> {
    let mut out = b"desc\0\0\0\0".to_vec();
    out.extend_from_slice(&u32_be(text.len() + 1));
    out.extend_from_slice(text.as_bytes());
    out.push(0);
    // No Unicode text, no ScriptCode text.
    out.extend_from_slice(&[0; 4 + 4 + 2 + 1 + 67]);
    out
}

/// An ICC v2 `textType`.
fn text_type(text: &str) -> Vec<u8> {
    let mut out = b"text\0\0\0\0".to_vec();
    out.extend_from_slice(text.as_bytes());
    out.push(0);
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::fixtures::write_test_photos;
    use crate::print::model::{
        Align, Color, CropFrac, FontKey, PrintItem, PrintPage, RectPt, Rotation,
    };
    use lopdf::{Dictionary, Document, Object, ObjectId};
    use std::path::PathBuf;

    pub(crate) fn fonts() -> FontSet {
        FontSet::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/fonts")).unwrap()
    }

    /// The Windows CMYK profile used as the test printer profile.
    const RSWOP: &str = r"C:\Windows\System32\spool\drivers\color\RSWOP.icm";

    /// A CMYK printer profile: the Windows `RSWOP.icm` when it is there (it
    /// is never copied into the repository), otherwise a header-only stand-in
    /// with a printed note.
    pub(crate) fn intent() -> OutputIntent {
        match std::fs::read(RSWOP) {
            Ok(icc) => OutputIntent {
                icc,
                condition: "CMYK test condition".into(),
            },
            Err(_) => {
                eprintln!("note: RSWOP.icm not found, using the stand-in CMYK profile");
                OutputIntent {
                    icc: crate::fixtures::stand_in_profile(2, b"CMYK"),
                    condition: "CMYK test condition".into(),
                }
            }
        }
    }

    fn rect(x: f64, y: f64, w: f64, h: f64) -> RectPt {
        RectPt { x, y, w, h }
    }

    fn full() -> CropFrac {
        CropFrac {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        }
    }

    fn line(text: &str, baseline: f64) -> PrintItem {
        PrintItem::TextLine {
            text: text.into(),
            font: FontKey {
                family: "Inter".into(),
                bold: false,
            },
            size: 24.0,
            color: Color::BlackInk,
            x: 100.0,
            baseline,
            align: Align::Left,
            rotate: Rotation::None,
        }
    }

    /// Page 1: a paper fill, a rich black bar, a photo and "Page one".
    /// Page 2: the same photo crossing the left edge, half of it showing.
    pub(crate) fn two_page_job(dir: &Path) -> PrintJob {
        let photo = write_test_photos(&dir.join("photos"), 1).unwrap()[0]
            .display()
            .to_string();
        PrintJob {
            title: "Test book".into(),
            pages: vec![
                PrintPage {
                    width: 855.0,
                    height: 864.0,
                    trim: rect(0.0, 9.0, 846.0, 846.0),
                    items: vec![
                        PrintItem::Fill {
                            rect: rect(0.0, 0.0, 855.0, 864.0),
                            color: Color::Srgb {
                                r: 250,
                                g: 246,
                                b: 236,
                            },
                        },
                        PrintItem::Fill {
                            rect: rect(100.0, 700.0, 300.0, 40.0),
                            color: Color::RichBlack,
                        },
                        PrintItem::Photo {
                            path: photo.clone(),
                            crop: full(),
                            rect: rect(100.0, 100.0, 600.0, 400.0),
                        },
                        line("Page one", 600.0),
                    ],
                },
                PrintPage {
                    width: 855.0,
                    height: 864.0,
                    trim: rect(9.0, 9.0, 846.0, 846.0),
                    items: vec![PrintItem::Photo {
                        path: photo,
                        crop: full(),
                        rect: rect(-300.0, 100.0, 600.0, 400.0),
                    }],
                },
            ],
        }
    }

    pub(crate) fn write_job(job: &PrintJob, out: &Path) -> Result<(), PrintError> {
        write_pdf(job, &fonts(), Some(&intent()), out, &mut |_, _| {
            Flow::Continue
        })
    }

    /// Writes the two page job into a new folder; returns the folder (kept
    /// alive by the caller), the job and the file.
    fn written() -> (tempfile::TempDir, PrintJob, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        (dir, job, out)
    }

    fn page_ids(doc: &Document) -> Vec<ObjectId> {
        doc.get_pages().values().copied().collect()
    }

    fn numbers(doc: &Document, obj: &Object) -> Vec<f64> {
        let (_, obj) = doc.dereference(obj).unwrap();
        obj.as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_float_f64().unwrap())
            .collect()
    }

    fn page_box(doc: &Document, page: ObjectId, key: &[u8]) -> Vec<f64> {
        numbers(doc, doc.get_dictionary(page).unwrap().get(key).unwrap())
    }

    fn deref<'a>(doc: &'a Document, obj: &'a Object) -> &'a Object {
        doc.dereference(obj).unwrap().1
    }

    fn dict<'a>(doc: &'a Document, obj: &'a Object) -> &'a Dictionary {
        match deref(doc, obj) {
            Object::Stream(s) => &s.dict,
            other => other.as_dict().unwrap(),
        }
    }

    fn name_is(d: &Dictionary, key: &[u8], value: &[u8]) -> bool {
        d.get(key).and_then(Object::as_name).ok() == Some(value)
    }

    /// Every dictionary in the file, stream dictionaries included.
    fn all_dicts(doc: &Document) -> Vec<&Dictionary> {
        doc.objects
            .values()
            .filter_map(|o| match o {
                Object::Dictionary(d) => Some(d),
                Object::Stream(s) => Some(&s.dict),
                _ => None,
            })
            .collect()
    }

    fn images(doc: &Document) -> Vec<&lopdf::Stream> {
        doc.objects
            .values()
            .filter_map(|o| o.as_stream().ok())
            .filter(|s| name_is(&s.dict, b"Subtype", b"Image"))
            .collect()
    }

    /// The image drawn on a page (one per page in the test job).
    fn page_image(doc: &Document, page: ObjectId) -> &lopdf::Stream {
        let res = dict(
            doc,
            doc.get_dictionary(page).unwrap().get(b"Resources").unwrap(),
        );
        let xobjects = dict(doc, res.get(b"XObject").unwrap());
        let (_, first) = xobjects.iter().next().unwrap();
        deref(doc, first).as_stream().unwrap()
    }

    fn operations(doc: &Document, page: ObjectId) -> Vec<lopdf::content::Operation> {
        doc.get_and_decode_page_content(page).unwrap().operations
    }

    fn floats(op: &lopdf::content::Operation) -> Vec<f64> {
        op.operands
            .iter()
            .map(|o| o.as_float_f64().unwrap())
            .collect()
    }

    fn close(a: &[f64], b: &[f64]) -> bool {
        a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1e-3)
    }

    /// The font file of the one Type 0 font, decompressed.
    fn font_file(doc: &Document) -> Vec<u8> {
        let type0: Vec<&Dictionary> = all_dicts(doc)
            .into_iter()
            .filter(|d| name_is(d, b"Type", b"Font") && name_is(d, b"Subtype", b"Type0"))
            .collect();
        assert_eq!(type0.len(), 1);
        let descendants = deref(doc, type0[0].get(b"DescendantFonts").unwrap())
            .as_array()
            .unwrap();
        let cid = dict(doc, &descendants[0]);
        let descriptor = dict(doc, cid.get(b"FontDescriptor").unwrap());
        deref(doc, descriptor.get(b"FontFile2").unwrap())
            .as_stream()
            .unwrap()
            .decompressed_content()
            .unwrap()
    }

    /// The ToUnicode map of the one Type 0 font, as text.
    fn to_unicode(doc: &Document) -> String {
        let type0 = all_dicts(doc)
            .into_iter()
            .find(|d| name_is(d, b"Subtype", b"Type0"))
            .unwrap();
        let stream = deref(doc, type0.get(b"ToUnicode").unwrap())
            .as_stream()
            .unwrap();
        let bytes = stream
            .decompressed_content()
            .unwrap_or_else(|_| stream.content.clone());
        String::from_utf8(bytes).unwrap()
    }

    #[test]
    fn writes_one_pdf_page_per_print_page() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
    }

    #[test]
    fn media_and_trim_boxes_match_the_job() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let pages = page_ids(&doc);
        assert!(close(
            &page_box(&doc, pages[0], b"MediaBox"),
            &[0.0, 0.0, 855.0, 864.0]
        ));
        assert!(close(
            &page_box(&doc, pages[0], b"TrimBox"),
            &[0.0, 9.0, 846.0, 855.0]
        ));
        assert!(close(
            &page_box(&doc, pages[0], b"BleedBox"),
            &[0.0, 0.0, 855.0, 864.0]
        ));
        assert!(close(
            &page_box(&doc, pages[1], b"MediaBox"),
            &[0.0, 0.0, 855.0, 864.0]
        ));
        assert!(close(
            &page_box(&doc, pages[1], b"TrimBox"),
            &[9.0, 9.0, 855.0, 855.0]
        ));
    }

    #[test]
    fn has_no_art_box_crop_box_or_group() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        for page in page_ids(&doc) {
            let d = doc.get_dictionary(page).unwrap();
            for key in [&b"ArtBox"[..], b"CropBox", b"Group"] {
                assert!(d.get(key).is_err(), "{}", String::from_utf8_lossy(key));
            }
        }
    }

    #[test]
    fn has_the_output_intent_and_pdfx_marks() {
        let (_dir, job, out) = written();
        let doc = Document::load(&out).unwrap();
        let catalog = dict(&doc, doc.trailer.get(b"Root").unwrap());
        let intents = deref(&doc, catalog.get(b"OutputIntents").unwrap())
            .as_array()
            .unwrap();
        assert_eq!(intents.len(), 1);
        let oi = dict(&doc, &intents[0]);
        assert!(name_is(oi, b"S", b"GTS_PDFX"));
        assert_eq!(
            oi.get(b"OutputConditionIdentifier")
                .unwrap()
                .as_str()
                .unwrap(),
            b"CMYK test condition"
        );
        let profile = deref(&doc, oi.get(b"DestOutputProfile").unwrap())
            .as_stream()
            .unwrap();
        assert_eq!(profile.decompressed_content().unwrap(), intent().icc);
        assert_eq!(profile.dict.get(b"N").unwrap().as_i64().unwrap(), 4);

        let info = dict(&doc, doc.trailer.get(b"Info").unwrap());
        assert_eq!(
            info.get(b"GTS_PDFXVersion").unwrap().as_str().unwrap(),
            b"PDF/X-3:2002"
        );
        assert!(name_is(info, b"Trapped", b"False"));
        assert_eq!(
            info.get(b"Title").unwrap().as_str().unwrap(),
            job.title.as_bytes()
        );
        assert!(info.get(b"CreationDate").is_ok());
        assert!(info.get(b"ModDate").is_ok());
        let id = doc.trailer.get(b"ID").unwrap().as_array().unwrap();
        assert_eq!(id.len(), 2);
        assert_eq!(id[0].as_str().unwrap().len(), 16);
    }

    #[test]
    fn is_a_pdf_1_3_file_with_a_classic_cross_reference_table() {
        let (_dir, _job, out) = written();
        let bytes = std::fs::read(&out).unwrap();
        assert!(bytes.starts_with(b"%PDF-1.3\n"));
        let has = |needle: &[u8]| bytes.windows(needle.len()).any(|w| w == needle);
        assert!(has(b"\nxref\n0 "));
        assert!(has(b"\ntrailer\n"));
        assert!(!has(b"/ObjStm"));
        assert!(!has(b"/XRef"));
        assert!(bytes.ends_with(b"%%EOF\n"));
        assert_eq!(Document::load(&out).unwrap().version, "1.3");
    }

    #[test]
    fn embeds_the_font_as_a_subset() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let font = font_file(&doc);
        let original = std::fs::metadata(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../resources/fonts/Inter-Regular.ttf"),
        )
        .unwrap()
        .len();
        assert!(!font.is_empty() && (font.len() as u64) < original / 4);
        let type0 = all_dicts(&doc)
            .into_iter()
            .find(|d| name_is(d, b"Subtype", b"Type0"))
            .unwrap();
        assert!(name_is(type0, b"Encoding", b"Identity-H"));
        let base = type0.get(b"BaseFont").unwrap().as_name().unwrap();
        // A subset tag: six capital letters and a plus sign.
        assert_eq!(base[6], b'+');
        assert!(base[..6].iter().all(u8::is_ascii_uppercase));
    }

    #[test]
    fn the_text_can_be_searched() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let cmap = to_unicode(&doc);
        for ch in "Page one".chars().filter(|c| *c != ' ') {
            let code = format!("> <{:04X}>", ch as u32);
            assert!(cmap.contains(&code), "{ch} is not in the ToUnicode map");
        }
    }

    #[test]
    fn an_accented_letter_keeps_its_outline() {
        // Inter draws "é" as a composite glyph; its parts must be in the subset.
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        job.pages[0].items = vec![line("Café", 300.0)];
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        let doc = Document::load(&out).unwrap();
        let cmap = to_unicode(&doc);
        let entry = cmap
            .lines()
            .find(|l| l.ends_with("<00E9>"))
            .expect("é is in the ToUnicode map");
        let gid = u16::from_str_radix(&entry[1..5], 16).unwrap();
        let font = font_file(&doc);
        let face = rustybuzz::ttf_parser::Face::parse(&font, 0).unwrap();
        struct Count(usize);
        impl rustybuzz::ttf_parser::OutlineBuilder for Count {
            fn move_to(&mut self, _: f32, _: f32) {
                self.0 += 1;
            }
            fn line_to(&mut self, _: f32, _: f32) {
                self.0 += 1;
            }
            fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {
                self.0 += 1;
            }
            fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {
                self.0 += 1;
            }
            fn close(&mut self) {}
        }
        let mut count = Count(0);
        face.outline_glyph(rustybuzz::ttf_parser::GlyphId(gid), &mut count)
            .expect("é has an outline");
        assert!(count.0 > 10);
    }

    #[test]
    fn embeds_photos_as_jpeg() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let imgs = images(&doc);
        assert_eq!(imgs.len(), 2);
        for img in imgs {
            assert!(name_is(&img.dict, b"Filter", b"DCTDecode"));
            assert!(img.content.starts_with(&[0xFF, 0xD8]));
        }
    }

    #[test]
    fn photos_are_in_an_icc_based_srgb_space() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        for img in images(&doc) {
            let cs = deref(&doc, img.dict.get(b"ColorSpace").unwrap())
                .as_array()
                .unwrap();
            assert_eq!(cs[0].as_name().unwrap(), b"ICCBased");
            let profile = deref(&doc, &cs[1]).as_stream().unwrap();
            assert_eq!(profile.dict.get(b"N").unwrap().as_i64().unwrap(), 3);
            let icc = profile.decompressed_content().unwrap();
            assert_eq!(icc[8], 2, "the sRGB profile is ICC version 2");
        }
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(10).any(|w| w == b"/DeviceRGB"));
    }

    #[test]
    fn the_half_photo_embeds_a_narrower_image() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let pages = page_ids(&doc);
        let width = |p| {
            page_image(&doc, p)
                .dict
                .get(b"Width")
                .unwrap()
                .as_i64()
                .unwrap()
        };
        let (w1, w2) = (width(pages[0]), width(pages[1]));
        assert!(w2 < w1, "{w2} is not narrower than {w1}");
        assert!((w2 * 2 - w1).abs() <= 2);
        // Page 2 draws it against the left edge, 300 pt wide.
        let cm = operations(&doc, pages[1])
            .into_iter()
            .find(|op| op.operator == "cm")
            .unwrap();
        assert!(close(&floats(&cm), &[300.0, 0.0, 0.0, 400.0, 0.0, 364.0]));
    }

    #[test]
    fn colours_are_written_as_the_rules_say() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let ops = operations(&doc, page_ids(&doc)[0]);
        let k: Vec<Vec<f64>> = ops
            .iter()
            .filter(|op| op.operator == "k")
            .map(floats)
            .collect();
        assert!(
            k.iter().any(|v| close(v, &[0.6, 0.5, 0.5, 1.0])),
            "rich black"
        );
        assert!(
            k.iter().any(|v| close(v, &[0.0, 0.0, 0.0, 1.0])),
            "black ink"
        );
        // `sc` or `scn` (PDF 1.2) into the ICC-based space.
        let sc = ops
            .iter()
            .find(|op| op.operator == "sc" || op.operator == "scn")
            .unwrap();
        assert!(close(
            &floats(sc),
            &[250.0 / 255.0, 246.0 / 255.0, 236.0 / 255.0]
        ));
        let cs = ops.iter().find(|op| op.operator == "cs").unwrap();
        let res = dict(
            &doc,
            doc.get_dictionary(page_ids(&doc)[0])
                .unwrap()
                .get(b"Resources")
                .unwrap(),
        );
        let spaces = dict(&doc, res.get(b"ColorSpace").unwrap());
        let named = deref(&doc, spaces.get(cs.operands[0].as_name().unwrap()).unwrap())
            .as_array()
            .unwrap();
        assert_eq!(named[0].as_name().unwrap(), b"ICCBased");
        // No device RGB or grey shortcuts anywhere.
        for page in page_ids(&doc) {
            for op in operations(&doc, page) {
                assert!(!["rg", "RG", "g", "G"].contains(&op.operator.as_str()));
            }
        }
    }

    #[test]
    fn items_are_drawn_in_list_order() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        let ops: Vec<String> = operations(&doc, page_ids(&doc)[0])
            .into_iter()
            .map(|op| op.operator)
            .filter(|o| ["f", "Do", "TJ"].contains(&o.as_str()))
            .collect();
        assert_eq!(ops, ["f", "f", "Do", "TJ"]);
    }

    #[test]
    fn has_no_transparency_and_no_encryption() {
        let (_dir, _job, out) = written();
        let doc = Document::load(&out).unwrap();
        assert!(doc.trailer.get(b"Encrypt").is_err());
        assert!(!doc.is_encrypted());
        for d in all_dicts(&doc) {
            assert!(d.get(b"SMask").is_err());
            assert!(d.get(b"Group").is_err());
            for key in [&b"CA"[..], b"ca"] {
                if let Ok(v) = d.get(key) {
                    assert!(v.as_float_f64().unwrap() >= 1.0);
                }
            }
            if let Ok(bm) = d.get(b"BM") {
                assert_eq!(bm.as_name().unwrap(), b"Normal");
            }
        }
    }

    #[test]
    fn reports_progress_for_each_page() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let mut calls = Vec::new();
        write_pdf(
            &job,
            &fonts(),
            Some(&intent()),
            &dir.path().join("b.pdf"),
            &mut |d, t| {
                calls.push((d, t));
                Flow::Continue
            },
        )
        .unwrap();
        assert_eq!(calls, [(1, 2), (2, 2)]);
    }

    fn part_of(out: &Path) -> PathBuf {
        let mut name = out.as_os_str().to_owned();
        name.push(".part");
        PathBuf::from(name)
    }

    fn cancel_after_page_1(job: &PrintJob, out: &Path) -> Result<(), PrintError> {
        write_pdf(job, &fonts(), Some(&intent()), out, &mut |done, _| {
            if done == 1 {
                Flow::Cancel
            } else {
                Flow::Continue
            }
        })
    }

    #[test]
    fn cancel_leaves_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        assert_eq!(cancel_after_page_1(&job, &out), Err(PrintError::Cancelled));
        assert!(!out.exists());
        assert!(!part_of(&out).exists());
    }

    #[test]
    fn cancel_keeps_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        std::fs::write(&out, "old").unwrap();
        assert_eq!(cancel_after_page_1(&job, &out), Err(PrintError::Cancelled));
        assert_eq!(std::fs::read_to_string(&out).unwrap(), "old");
        assert!(!part_of(&out).exists());
    }

    #[test]
    fn a_finished_export_replaces_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        std::fs::write(&out, "old").unwrap();
        write_job(&job, &out).unwrap();
        assert!(std::fs::read(&out).unwrap().starts_with(b"%PDF-"));
        assert!(!part_of(&out).exists());
    }

    #[test]
    fn an_unwritable_folder_is_a_write_error() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("no such folder").join("book.pdf");
        assert!(matches!(
            write_job(&job, &out),
            Err(PrintError::Write { .. })
        ));
    }

    #[test]
    fn a_vanished_photo_stops_the_export() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let PrintItem::Photo { path, .. } = &job.pages[1].items[0] else {
            unreachable!()
        };
        std::fs::remove_file(path).unwrap();
        let out = dir.path().join("book.pdf");
        assert_eq!(
            write_job(&job, &out),
            Err(PrintError::PhotoMissing { path: path.clone() })
        );
        assert!(!out.exists());
        assert!(!part_of(&out).exists());
    }

    #[test]
    fn a_missing_glyph_names_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        job.pages[1].items.push(line("Hi 😀", 700.0));
        let out = dir.path().join("book.pdf");
        assert!(matches!(
            write_job(&job, &out),
            Err(PrintError::MissingGlyph {
                page: 2,
                ch: '😀',
                ..
            })
        ));
        assert!(!out.exists());
        assert!(!part_of(&out).exists());
    }

    #[test]
    fn an_output_intent_that_is_not_an_icc_profile_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let job = two_page_job(dir.path());
        let out = dir.path().join("book.pdf");
        let bad = OutputIntent {
            icc: b"not a profile".to_vec(),
            condition: "x".into(),
        };
        let r = write_pdf(&job, &fonts(), Some(&bad), &out, &mut |_, _| Flow::Continue);
        assert!(matches!(r, Err(PrintError::ProfileUnusable { .. })));
        assert!(!out.exists() && !part_of(&out).exists());
    }

    fn refusal_of(job: &PrintJob, intent: &OutputIntent) -> PrintError {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("book.pdf");
        let r = write_pdf(job, &fonts(), Some(intent), &out, &mut |_, _| {
            Flow::Continue
        });
        assert!(!out.exists() && !part_of(&out).exists());
        r.expect_err("the job should have been refused")
    }

    /// The refusal's sentence, with nothing written.
    fn refused_with_nothing_written(job: &PrintJob, intent: &OutputIntent) -> String {
        refusal_of(job, intent).to_string()
    }

    fn profile_refused(job: &PrintJob, icc: Vec<u8>) -> String {
        let bad = OutputIntent {
            icc,
            condition: "x".into(),
        };
        match refusal_of(job, &bad) {
            PrintError::ProfileUnusable { reason } => reason,
            other => panic!("expected ProfileUnusable, got {other:?}"),
        }
    }

    fn job_in(dir: &Path) -> PrintJob {
        two_page_job(dir)
    }

    #[test]
    fn black_ink_needs_a_cmyk_output_profile() {
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        let srgb = OutputIntent {
            icc: srgb_profile(),
            condition: "sRGB".into(),
        };
        let reason = refused_with_nothing_written(&job, &srgb);
        assert!(reason.contains("CMYK"), "{reason}");
        let grey = OutputIntent {
            icc: crate::fixtures::stand_in_profile(2, b"GRAY"),
            condition: "grey".into(),
        };
        refused_with_nothing_written(&job, &grey);
    }

    #[test]
    fn an_srgb_profile_is_fine_when_no_ink_black_is_used() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = job_in(dir.path());
        for page in &mut job.pages {
            page.items.retain(|i| match i {
                PrintItem::Fill { color, .. } | PrintItem::TextLine { color, .. } => {
                    matches!(color, Color::Srgb { .. })
                }
                PrintItem::Photo { .. } => true,
            });
        }
        job.pages[0].items.push(PrintItem::TextLine {
            text: "Colour text".into(),
            font: FontKey {
                family: "Inter".into(),
                bold: false,
            },
            size: 20.0,
            color: Color::Srgb {
                r: 20,
                g: 40,
                b: 60,
            },
            x: 100.0,
            baseline: 650.0,
            align: Align::Left,
            rotate: Rotation::None,
        });
        let srgb = OutputIntent {
            icc: srgb_profile(),
            condition: "sRGB".into(),
        };
        let out = dir.path().join("book.pdf");
        write_pdf(&job, &fonts(), Some(&srgb), &out, &mut |_, _| {
            Flow::Continue
        })
        .unwrap();
        let doc = Document::load(&out).unwrap();
        let catalog = dict(&doc, doc.trailer.get(b"Root").unwrap());
        let intents = deref(&doc, catalog.get(b"OutputIntents").unwrap())
            .as_array()
            .unwrap();
        let oi = dict(&doc, &intents[0]);
        let profile = deref(&doc, oi.get(b"DestOutputProfile").unwrap())
            .as_stream()
            .unwrap();
        assert_eq!(profile.dict.get(b"N").unwrap().as_i64().unwrap(), 3);
    }

    /// The two page job with its ink black taken out (as the plain PDF's
    /// print list has none), plus a line of sRGB black text.
    fn plain_job(dir: &Path) -> PrintJob {
        let mut job = job_in(dir);
        for page in &mut job.pages {
            page.items.retain(|i| match i {
                PrintItem::Fill { color, .. } | PrintItem::TextLine { color, .. } => {
                    matches!(color, Color::Srgb { .. })
                }
                PrintItem::Photo { .. } => true,
            });
        }
        let mut black = line("Plain black", 650.0);
        if let PrintItem::TextLine { color, .. } = &mut black {
            *color = Color::Srgb { r: 0, g: 0, b: 0 };
        }
        job.pages[0].items.push(black);
        job
    }

    fn write_plain(job: &PrintJob, out: &Path) -> Result<(), PrintError> {
        write_pdf(job, &fonts(), None, out, &mut |_, _| Flow::Continue)
    }

    #[test]
    fn the_plain_pdf_claims_no_pdfx_and_states_the_built_in_srgb_intent() {
        let dir = tempfile::tempdir().unwrap();
        let job = plain_job(dir.path());
        let out = dir.path().join("plain.pdf");
        write_plain(&job, &out).unwrap();
        let doc = Document::load(&out).unwrap();
        let info = dict(&doc, doc.trailer.get(b"Info").unwrap());
        assert!(info.get(b"GTS_PDFXVersion").is_err(), "no PDF/X claim");
        assert!(info.get(b"Title").is_ok());
        let catalog = dict(&doc, doc.trailer.get(b"Root").unwrap());
        let intents = deref(&doc, catalog.get(b"OutputIntents").unwrap())
            .as_array()
            .unwrap();
        assert_eq!(intents.len(), 1);
        let oi = dict(&doc, &intents[0]);
        let profile = deref(&doc, oi.get(b"DestOutputProfile").unwrap())
            .as_stream()
            .unwrap();
        assert_eq!(profile.dict.get(b"N").unwrap().as_i64().unwrap(), 3);
        assert_eq!(profile.decompressed_content().unwrap(), srgb_profile());
        // The photos use the same profile object as the output intent.
        let image_profiles: BTreeSet<ObjectId> = images(&doc)
            .iter()
            .map(|img| {
                let cs = deref(&doc, img.dict.get(b"ColorSpace").unwrap())
                    .as_array()
                    .unwrap();
                cs[1].as_reference().unwrap()
            })
            .collect();
        assert_eq!(
            image_profiles.into_iter().collect::<Vec<_>>(),
            [oi.get(b"DestOutputProfile")
                .unwrap()
                .as_reference()
                .unwrap()]
        );
    }

    #[test]
    fn the_plain_pdf_has_nothing_in_cmyk() {
        let dir = tempfile::tempdir().unwrap();
        let job = plain_job(dir.path());
        let out = dir.path().join("plain.pdf");
        write_plain(&job, &out).unwrap();
        let doc = Document::load(&out).unwrap();
        let mut texts = 0;
        for page in page_ids(&doc) {
            for op in operations(&doc, page) {
                assert!(!["k", "K"].contains(&op.operator.as_str()), "{op:?}");
                texts += usize::from(op.operator == "TJ");
            }
        }
        assert!(texts > 0, "the black text was written");
        for d in all_dicts(&doc) {
            if let Ok(n) = d.get(b"N") {
                assert_ne!(n.as_i64().unwrap(), 4, "no CMYK profile");
            }
        }
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(11).any(|w| w == b"/DeviceCMYK"));
        crate::print::verify_pdf(&out, &job, crate::print::Conformance::Plain).unwrap();
    }

    #[test]
    fn the_plain_pdf_refuses_ink_black_before_writing_anything() {
        let dir = tempfile::tempdir().unwrap();
        for black in [Color::BlackInk, Color::RichBlack] {
            let mut job = plain_job(dir.path());
            job.pages[1].items.push(PrintItem::Fill {
                rect: rect(0.0, 0.0, 10.0, 10.0),
                color: black,
            });
            let out = dir.path().join("plain.pdf");
            let r = write_plain(&job, &out);
            assert!(
                matches!(&r, Err(PrintError::ProfileUnusable { reason }) if reason.contains("CMYK")),
                "{r:?}"
            );
            assert!(!out.exists() && !part_of(&out).exists());
        }
    }

    #[test]
    fn a_blurb_profile_must_be_a_whole_cmyk_profile() {
        assert_eq!(
            check_printer_profile(&crate::fixtures::stand_in_profile(2, b"CMYK")),
            Ok(())
        );
        if let Ok(icc) = std::fs::read(RSWOP) {
            assert_eq!(check_printer_profile(&icc), Ok(()));
        }
        let reason = |icc: &[u8]| match check_printer_profile(icc) {
            Err(PrintError::ProfileUnusable { reason }) => reason,
            other => panic!("expected ProfileUnusable, got {other:?}"),
        };
        let rgb = reason(&srgb_profile());
        assert!(rgb.contains("RGB") && rgb.contains("CMYK"), "{rgb}");
        let grey = reason(&crate::fixtures::stand_in_profile(2, b"GRAY"));
        assert!(grey.contains("grey") && grey.contains("CMYK"), "{grey}");
        assert!(reason(b"not a profile").contains("not an ICC profile"));
        let whole = crate::fixtures::stand_in_profile(2, b"CMYK");
        reason(&whole[..whole.len() - 4]);
    }

    #[test]
    fn only_icc_versions_2_and_4_are_accepted() {
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        for version in [0u8, 1, 3, 5] {
            let reason = profile_refused(&job, crate::fixtures::stand_in_profile(version, b"CMYK"));
            assert!(reason.contains("version"), "{version}: {reason}");
        }
        // Version 4 is not refused: Blurb's real profile has not been seen.
        let v4 = OutputIntent {
            icc: crate::fixtures::stand_in_profile(4, b"CMYK"),
            condition: "v4".into(),
        };
        let out = dir.path().join("v4.pdf");
        write_pdf(&job, &fonts(), Some(&v4), &out, &mut |_, _| Flow::Continue).unwrap();
    }

    #[test]
    fn the_windows_cmyk_profile_is_accepted() {
        let Ok(icc) = std::fs::read(RSWOP) else {
            eprintln!("note: RSWOP.icm not found, this test is skipped");
            return;
        };
        assert_eq!(&icc[16..20], b"CMYK");
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        let out = dir.path().join("book.pdf");
        let intent = OutputIntent {
            icc,
            condition: "RSWOP".into(),
        };
        write_pdf(&job, &fonts(), Some(&intent), &out, &mut |_, _| {
            Flow::Continue
        })
        .unwrap();
        crate::print::verify_pdf(&out, &job, crate::print::Conformance::PdfX3).unwrap();
    }

    #[test]
    fn a_job_with_no_pages_is_refused() {
        let job = PrintJob {
            title: "empty".into(),
            pages: Vec::new(),
        };
        let reason = refused_with_nothing_written(&job, &intent());
        assert!(reason.contains("no pages"), "{reason}");
    }

    #[test]
    fn a_trim_box_outside_its_page_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        for tweak in [
            |t: &mut RectPt| t.x = -1.0,
            |t: &mut RectPt| t.y = -1.0,
            |t: &mut RectPt| t.w += 1.0,
            |t: &mut RectPt| t.h += 20.0,
            |t: &mut RectPt| t.w = f64::NAN,
            |t: &mut RectPt| t.w = 0.0,
        ] {
            let mut job = job_in(dir.path());
            tweak(&mut job.pages[1].trim);
            let reason = refused_with_nothing_written(&job, &intent());
            assert!(
                reason.contains("page 2") && reason.contains("trim"),
                "{reason}"
            );
        }
    }

    #[test]
    fn a_trim_box_within_the_tolerance_is_accepted() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = job_in(dir.path());
        job.pages[0].trim.x = -0.009;
        job.pages[0].trim.w = 846.0 + 0.009;
        let out = dir.path().join("book.pdf");
        write_pdf(&job, &fonts(), Some(&intent()), &out, &mut |_, _| {
            Flow::Continue
        })
        .unwrap();
        job.pages[0].trim.x = -0.02;
        refused_with_nothing_written(&job, &intent());
    }

    #[test]
    fn a_cut_off_profile_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        let whole = crate::fixtures::stand_in_profile(2, b"CMYK");
        for cut in [1, 4, whole.len() - 132 + 1] {
            let reason = profile_refused(&job, whole[..whole.len() - cut].to_vec());
            assert!(!reason.is_empty());
        }
        // The size field is wrong, with every byte present.
        let mut wrong = whole.clone();
        wrong[0..4].copy_from_slice(&(whole.len() as u32 + 8).to_be_bytes());
        profile_refused(&job, wrong);
        // No tags at all.
        let mut empty = whole.clone();
        empty.truncate(132);
        empty[0..4].copy_from_slice(&132u32.to_be_bytes());
        empty[128..132].copy_from_slice(&0u32.to_be_bytes());
        profile_refused(&job, empty);
        // A tag that runs past the end.
        let mut long = whole.clone();
        long[140..144].copy_from_slice(&1000u32.to_be_bytes());
        profile_refused(&job, long);
        assert!(refused_ok(&job, whole));
    }

    fn refused_ok(job: &PrintJob, icc: Vec<u8>) -> bool {
        let dir = tempfile::tempdir().unwrap();
        let intent = OutputIntent {
            icc,
            condition: "ok".into(),
        };
        write_pdf(
            job,
            &fonts(),
            Some(&intent),
            &dir.path().join("b.pdf"),
            &mut |_, _| Flow::Continue,
        )
        .is_ok()
    }

    #[test]
    fn a_truncated_windows_profile_is_refused() {
        let Ok(icc) = std::fs::read(RSWOP) else {
            eprintln!("note: RSWOP.icm not found, this test is skipped");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        profile_refused(&job, icc[..icc.len() - 10].to_vec());
        profile_refused(&job, icc[..icc.len() / 2].to_vec());
    }

    #[test]
    fn a_profile_refusal_is_its_own_problem_kind() {
        let dir = tempfile::tempdir().unwrap();
        let job = job_in(dir.path());
        let r = refusal_of(
            &job,
            &OutputIntent {
                icc: b"nope".to_vec(),
                condition: "x".into(),
            },
        );
        let problem: crate::error::ExportProblem = r.into();
        assert_eq!(problem.kind, "ProfileUnusable");
    }

    #[test]
    fn geometry_that_is_not_a_number_is_refused_before_writing() {
        let dir = tempfile::tempdir().unwrap();
        let base = job_in(dir.path());
        let mut cases: Vec<PrintJob> = Vec::new();
        let mut with = |f: &dyn Fn(&mut Vec<PrintItem>)| {
            let mut j = base.clone();
            f(&mut j.pages[0].items);
            cases.push(j);
        };
        with(&|items| {
            if let PrintItem::Fill { rect, .. } = &mut items[0] {
                rect.w = f64::NAN;
            }
        });
        with(&|items| {
            if let PrintItem::Fill { rect, .. } = &mut items[1] {
                rect.y = f64::INFINITY;
            }
        });
        with(&|items| {
            if let PrintItem::Photo { rect, .. } = &mut items[2] {
                rect.h = f64::NAN;
            }
        });
        with(&|items| {
            if let PrintItem::TextLine { x, .. } = &mut items[3] {
                *x = f64::NAN;
            }
        });
        with(&|items| {
            if let PrintItem::TextLine { baseline, .. } = &mut items[3] {
                *baseline = f64::NEG_INFINITY;
            }
        });
        for size in [0.0, -3.0, f64::NAN] {
            with(&|items| {
                if let PrintItem::TextLine { size: s, .. } = &mut items[3] {
                    *s = size;
                }
            });
        }
        for job in &cases {
            let reason = refused_with_nothing_written(job, &intent());
            assert!(reason.contains("page 1"), "{reason}");
        }
    }

    #[test]
    fn the_trim_box_never_leaves_the_bleed_box() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = job_in(dir.path());
        job.pages[0].trim.x = -0.009;
        job.pages[0].trim.y = -0.009;
        job.pages[0].trim.w = 846.0 + 0.018;
        job.pages[0].trim.h = 864.0 + 0.018;
        let out = dir.path().join("book.pdf");
        write_pdf(&job, &fonts(), Some(&intent()), &out, &mut |_, _| {
            Flow::Continue
        })
        .unwrap();
        let doc = Document::load(&out).unwrap();
        let id = page_ids(&doc)[0];
        let (trim, bleed) = (
            page_box(&doc, id, b"TrimBox"),
            page_box(&doc, id, b"BleedBox"),
        );
        assert!(
            trim[0] >= bleed[0] && trim[1] >= bleed[1],
            "{trim:?} {bleed:?}"
        );
        assert!(
            trim[2] <= bleed[2] && trim[3] <= bleed[3],
            "{trim:?} {bleed:?}"
        );
    }

    #[test]
    fn the_srgb_profile_is_version_2_and_reads_as_srgb() {
        use moxcms::{ColorProfile, Layout, TransformOptions};
        let bytes = srgb_profile();
        assert_eq!(&bytes[36..40], b"acsp");
        assert_eq!(bytes[8], 2);
        assert_eq!(&bytes[12..20], b"mntrRGB ");
        assert_eq!(
            u32::from_be_bytes(bytes[0..4].try_into().unwrap()) as usize,
            bytes.len()
        );
        let ours = ColorProfile::new_from_slice(&bytes).unwrap();
        let reference = ColorProfile::new_srgb();
        let t = ours
            .create_transform_8bit(
                Layout::Rgb,
                &reference,
                Layout::Rgb,
                TransformOptions::default(),
            )
            .unwrap();
        let src = [
            0u8, 0, 0, 255, 255, 255, 200, 40, 90, 12, 128, 240, 128, 128, 128,
        ];
        let mut dst = [0u8; 15];
        t.transform(&src, &mut dst).unwrap();
        for (a, b) in src.iter().zip(&dst) {
            assert!(a.abs_diff(*b) <= 2, "{src:?} became {dst:?}");
        }
    }

    #[test]
    fn different_glyphs_make_a_different_subset_tag() {
        let tag = |glyphs: &[u16]| {
            let mut r = GlyphRemapper::new();
            for g in glyphs {
                r.remap(*g);
            }
            subset_tag(&r)
        };
        assert_eq!(tag(&[10, 20, 30]), tag(&[10, 20, 30]));
        assert_ne!(tag(&[10, 20, 30]), tag(&[11, 20, 30]));
    }

    #[test]
    fn text_is_placed_at_its_start_and_baseline_with_kerning() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        let PrintItem::TextLine { text, align, x, .. } = &mut job.pages[0].items[3] else {
            unreachable!()
        };
        *text = "AV".into();
        *align = Align::Right;
        *x = 500.0;
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        let width = fonts()
            .shape_line(
                &FontKey {
                    family: "Inter".into(),
                    bold: false,
                },
                "AV",
                24.0,
            )
            .unwrap()
            .width;
        let doc = Document::load(&out).unwrap();
        let ops = operations(&doc, page_ids(&doc)[0]);
        let tm = ops.iter().find(|op| op.operator == "Tm").unwrap();
        let v = floats(tm);
        assert!(close(&v[..4], &[1.0, 0.0, 0.0, 1.0]));
        assert!((v[4] - (500.0 - width)).abs() < 0.01, "{v:?}");
        assert!((v[5] - (864.0 - 600.0)).abs() < 0.01, "{v:?}");
        // The A-V kern is a number between the two glyphs.
        let tj = ops.iter().find(|op| op.operator == "TJ").unwrap();
        let items = tj.operands[0].as_array().unwrap();
        assert!(
            items
                .iter()
                .any(|o| o.as_float_f64().is_ok_and(|n| n > 0.0))
        );
    }

    #[test]
    fn a_rotated_line_reads_top_to_bottom_about_its_anchor() {
        // A spine line: a quarter turn clockwise about (x, baseline), so its
        // glyphs advance down the page (along -y in the PDF's y-up space)
        // with their tops toward +x.
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        let PrintItem::TextLine {
            text, x, rotate, ..
        } = &mut job.pages[0].items[3]
        else {
            unreachable!()
        };
        *text = "AV".into();
        *x = 400.0;
        *rotate = Rotation::Clockwise90;
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        crate::print::verify_pdf(&out, &job, crate::print::Conformance::PdfX3).unwrap();
        let doc = Document::load(&out).unwrap();
        let ops = operations(&doc, page_ids(&doc)[0]);
        let tms: Vec<Vec<f64>> = ops
            .iter()
            .filter(|op| op.operator == "Tm")
            .map(floats)
            .collect();
        assert!(!tms.is_empty());
        for v in &tms {
            assert!(close(&v[..4], &[0.0, -1.0, 1.0, 0.0]), "{v:?}");
        }
        // The first run starts at the anchor: x 400, baseline 600 from the top.
        assert!((tms[0][4] - 400.0).abs() < 0.01, "{:?}", tms[0]);
        assert!((tms[0][5] - (864.0 - 600.0)).abs() < 0.01, "{:?}", tms[0]);
    }

    #[test]
    fn a_rotated_line_with_a_number_that_is_not_one_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        let PrintItem::TextLine { x, rotate, .. } = &mut job.pages[0].items[3] else {
            unreachable!()
        };
        *x = f64::NAN;
        *rotate = Rotation::Clockwise90;
        let out = dir.path().join("book.pdf");
        assert!(write_job(&job, &out).is_err());
        assert!(!out.exists());
    }

    #[test]
    fn a_text_line_without_rotate_reads_as_unrotated() {
        let json = r#"{"TextLine":{"text":"a","font":{"family":"Inter","bold":false},"size":9,"color":"BlackInk","x":1,"baseline":2,"align":"Left"}}"#;
        let item: PrintItem = serde_json::from_str(json).unwrap();
        let PrintItem::TextLine { rotate, .. } = item else {
            unreachable!()
        };
        assert_eq!(rotate, Rotation::None);
    }

    #[test]
    fn a_font_used_on_two_pages_is_embedded_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut job = two_page_job(dir.path());
        job.pages[1].items.push(line("xyz", 700.0));
        let out = dir.path().join("book.pdf");
        write_job(&job, &out).unwrap();
        let doc = Document::load(&out).unwrap();
        font_file(&doc); // asserts there is exactly one Type 0 font
        let cmap = to_unicode(&doc);
        for ch in ['P', 'x', 'z'] {
            assert!(cmap.contains(&format!("> <{:04X}>", ch as u32)), "{ch}");
        }
        let font_ref = |page| {
            let res = dict(
                &doc,
                doc.get_dictionary(page).unwrap().get(b"Resources").unwrap(),
            );
            let fonts = dict(&doc, res.get(b"Font").unwrap());
            fonts.iter().next().unwrap().1.as_reference().unwrap()
        };
        let pages = page_ids(&doc);
        assert_eq!(font_ref(pages[0]), font_ref(pages[1]));
    }

    #[test]
    fn the_cross_reference_table_points_at_each_object() {
        let (_dir, _job, out) = written();
        let bytes = std::fs::read(&out).unwrap();
        let find_last = |needle: &[u8]| {
            bytes
                .windows(needle.len())
                .rposition(|w| w == needle)
                .unwrap()
        };
        let line_at = |at: usize| {
            let end = at + bytes[at..].iter().position(|&b| b == b'\n').unwrap();
            std::str::from_utf8(&bytes[at..end]).unwrap().to_string()
        };
        let xref: usize = line_at(find_last(b"startxref\n") + 10).parse().unwrap();
        assert!(bytes[xref..].starts_with(b"xref\n0 "));
        let header = line_at(xref + 5);
        let count: usize = header.split(' ').nth(1).unwrap().parse().unwrap();
        let entries = xref + 5 + header.len() + 1;
        assert_eq!(&bytes[entries..entries + 20], b"0000000000 65535 f \n");
        for n in 1..count {
            let entry = &bytes[entries + 20 * n..entries + 20 * (n + 1)];
            assert_eq!(&entry[10..], b" 00000 n \n");
            let offset: usize = std::str::from_utf8(&entry[..10]).unwrap().parse().unwrap();
            assert!(
                bytes[offset..].starts_with(format!("{n} 0 obj").as_bytes()),
                "object {n}"
            );
        }
        assert!(bytes[entries + 20 * count..].starts_with(b"trailer\n"));
    }

    #[test]
    fn day_counts_become_calendar_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(10_957), (2000, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
        assert_eq!(civil_from_days(20_793), (2026, 12, 6));
    }

    /// Writes a sample for checking by eye to the path in
    /// `TIDINGS_SAMPLE_PDF`, with Windows' CMYK profile (RSWOP) as the output
    /// intent when it is there. Run with `--ignored`.
    #[test]
    #[ignore]
    fn write_a_sample_to_look_at() {
        let out = PathBuf::from(std::env::var("TIDINGS_SAMPLE_PDF").unwrap());
        let photos = out.with_extension("photos");
        let mut job = two_page_job(&photos);
        job.pages[0].items.push(line("Café, office, AVATAR", 650.0));
        let rswop = Path::new(r"C:\Windows\System32\spool\drivers\color\RSWOP.icm");
        let intent = match std::fs::read(rswop) {
            Ok(icc) => OutputIntent {
                icc,
                condition: "RSWOP (Windows)".into(),
            },
            Err(_) => intent(),
        };
        write_pdf(&job, &fonts(), Some(&intent), &out, &mut |_, _| {
            Flow::Continue
        })
        .unwrap();
        crate::print::verify_pdf(&out, &job, crate::print::Conformance::PdfX3).unwrap();
    }
}
