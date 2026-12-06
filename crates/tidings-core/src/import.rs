//! Photos as the book remembers them, and reading one from its file: what
//! kind of file it is, its size upright, when it was taken and the XMP info
//! that came with it. Nothing here changes, moves or writes beside a photo.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What the owner knows about a photo, read from its XMP.
#[derive(Serialize, Deserialize, TS, Clone, Debug, Default, PartialEq)]
pub struct PhotoInfo {
    pub title: String,
    pub notes: String,
    pub keywords: Vec<String>,
    pub people: Vec<String>,
    pub place: String,
    pub alt_text: String,
    pub rating: Option<u8>,
}

/// Where a photo's pixels come from.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
#[serde(tag = "kind")]
pub enum PhotoSource {
    /// A file on disk, never changed by Tidings.
    File { path: String },
    /// A picture pasted from the clipboard, stored inside the book file.
    Pasted { id: String },
}

/// One photo in a book's library.
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PhotoRecord {
    /// A new UUID.
    pub id: String,
    pub source: PhotoSource,
    pub file_name: String,
    pub bytes: u64,
    /// Unix seconds.
    pub modified: i64,
    /// Upright, in pixels.
    pub width: u32,
    pub height: u32,
    /// ISO 8601 local time from the EXIF date, no zone.
    pub taken: Option<String>,
    pub info: PhotoInfo,
    pub favourite: bool,
}

impl PhotoRecord {
    /// The path stored beside the record: the file's, or empty when pasted.
    pub fn path(&self) -> &str {
        match &self.source {
            PhotoSource::File { path } => path,
            PhotoSource::Pasted { .. } => "",
        }
    }
}

/// Why a file is not added as a photo.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// A camera RAW file, which Tidings does not decode.
    Raw,
    /// A video.
    Video,
    /// Not a picture at all.
    NotAPicture,
    /// A picture that cannot be read, with a plain reason.
    Unreadable(String),
}

const PICTURES: &[&str] = &[
    "jpg", "jpeg", "jpe", "png", "gif", "bmp", "tif", "tiff", "webp", "heic", "heif", "avif",
];
const RAW: &[&str] = &[
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "dng", "orf", "rw2", "raf", "pef",
    "srw", "x3f", "3fr", "erf", "kdc", "mrw", "dcr", "raw", "rwl", "iiq", "mef", "mos",
];
const VIDEOS: &[&str] = &[
    "mp4", "mov", "m4v", "avi", "mkv", "wmv", "webm", "mpg", "mpeg", "3gp", "mts", "m2ts", "flv",
];
/// How much of a file's start is read for its EXIF and XMP.
const HEAD: u64 = 8 * 1024 * 1024;

fn extension(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// Whether `path` may be added as a photo, judged by its extension alone.
pub fn classify(path: &Path) -> Result<(), Refused> {
    let ext = extension(path);
    let ext = ext.as_str();
    if PICTURES.contains(&ext) {
        Ok(())
    } else if RAW.contains(&ext) {
        Err(Refused::Raw)
    } else if VIDEOS.contains(&ext) {
        Err(Refused::Video)
    } else {
        Err(Refused::NotAPicture)
    }
}

/// Folders become the pictures inside them and their subfolders; a file that
/// is named directly stays, so it can be refused by name. Sorted by path,
/// each path once.
pub fn expand(paths: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for path in paths {
        if path.is_dir() {
            walk(path, &mut out);
        } else {
            out.push(path.clone());
        }
    }
    out.sort();
    out.dedup();
    out
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            walk(&path, out);
        } else if kind.is_file() && classify(&path).is_ok() {
            out.push(path);
        }
    }
}

/// Reads a photo's file: size upright, date taken and XMP info. Nothing is
/// written.
pub fn read_photo(path: &Path) -> Result<PhotoRecord, Refused> {
    classify(path)?;
    let unreadable = |why: &str| Refused::Unreadable(why.to_string());
    let meta = std::fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => unreadable("The file is not there any more."),
        _ => Refused::Unreadable(format!("The file cannot be opened ({e}).")),
    })?;
    let reader = image::ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| Refused::Unreadable(format!("The file cannot be opened ({e}).")))?;
    let mut decoder = match reader.into_decoder() {
        Ok(d) => d,
        Err(_) if matches!(extension(path).as_str(), "heic" | "heif" | "avif") => {
            return Err(unreadable(
                "Tidings cannot open this kind of picture (HEIC, HEIF or AVIF) yet.",
            ));
        }
        Err(_) => return Err(unreadable("This is not a picture Tidings can read.")),
    };
    let (mut width, mut height) = image::ImageDecoder::dimensions(&decoder);
    if let Ok(o) = image::ImageDecoder::orientation(&mut decoder)
        && matches!(
            o,
            image::metadata::Orientation::Rotate90
                | image::metadata::Orientation::Rotate270
                | image::metadata::Orientation::Rotate90FlipH
                | image::metadata::Orientation::Rotate270FlipH
        )
    {
        std::mem::swap(&mut width, &mut height);
    }
    if width == 0 || height == 0 {
        return Err(unreadable("The picture has no size."));
    }
    let head = read_head(path);
    let info = info_of(path, &head);
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(0));
    Ok(PhotoRecord {
        id: uuid::Uuid::new_v4().to_string(),
        source: PhotoSource::File {
            path: path.to_string_lossy().into_owned(),
        },
        file_name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        bytes: meta.len(),
        modified,
        width,
        height,
        taken: taken_of(&head),
        favourite: info.rating >= Some(4),
        info,
    })
}

/// What the owner knows about a photo: the sidecar `<file name>.xmp` if there
/// is one, else the XMP inside the file, else nothing. A packet that cannot
/// be read gives nothing.
pub fn read_info(path: &Path) -> PhotoInfo {
    let sidecar = sidecar_of(path);
    if sidecar.is_file() {
        return info_from(&std::fs::read(&sidecar).unwrap_or_default());
    }
    info_of(path, &read_head(path))
}

fn sidecar_of(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".xmp");
    path.with_file_name(name)
}

fn info_of(path: &Path, head: &[u8]) -> PhotoInfo {
    let sidecar = sidecar_of(path);
    if sidecar.is_file() {
        return info_from(&std::fs::read(&sidecar).unwrap_or_default());
    }
    xmp_packet(head).map_or_else(PhotoInfo::default, info_from)
}

fn info_from(packet: &[u8]) -> PhotoInfo {
    use crate::xmp::{Prop, read};
    let x = read(packet);
    let text = |p| x.text(p).unwrap_or_default().to_string();
    let place = match x.text(Prop::Location) {
        Some(l) => l.to_string(),
        None => [Prop::City, Prop::State, Prop::Country]
            .iter()
            .filter_map(|&p| x.text(p))
            .collect::<Vec<_>>()
            .join(", "),
    };
    PhotoInfo {
        title: text(Prop::Title),
        notes: text(Prop::Description),
        keywords: x.list(Prop::Subject).to_vec(),
        people: x.list(Prop::People).to_vec(),
        place,
        alt_text: text(Prop::AltText),
        rating: x
            .text(Prop::Rating)
            .and_then(|r| r.parse::<f64>().ok())
            .filter(|r| (0.0..=5.0).contains(r))
            .map(|r| r.round() as u8),
    }
}

/// The start of the file, where EXIF and XMP sit.
fn read_head(path: &Path) -> Vec<u8> {
    use std::io::Read;
    let mut bytes = Vec::new();
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.take(HEAD).read_to_end(&mut bytes);
    }
    bytes
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    hay.get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|i| i + from)
}

/// The XMP packet in `head`: the text from `<x:xmpmeta` to `</x:xmpmeta>`.
fn xmp_packet(head: &[u8]) -> Option<&[u8]> {
    const END: &[u8] = b"</x:xmpmeta>";
    let start = find(head, b"<x:xmpmeta", 0)?;
    let end = find(head, END, start)? + END.len();
    Some(&head[start..end])
}

/// `DateTimeOriginal` from a JPEG's EXIF block, as local ISO 8601.
fn taken_of(head: &[u8]) -> Option<String> {
    if head.get(..2)? != [0xFF, 0xD8] {
        return None;
    }
    let mut at = 2;
    while head.get(at)? == &0xFF {
        let marker = *head.get(at + 1)?;
        if marker == 0xFF {
            at += 1;
            continue;
        }
        if marker == 0xDA || marker == 0xD9 {
            return None;
        }
        let len = usize::from(u16::from_be_bytes([*head.get(at + 2)?, *head.get(at + 3)?]));
        let body = head.get(at + 4..at + 2 + len)?;
        if marker == 0xE1
            && let Some(tiff) = body.strip_prefix(b"Exif\0\0")
        {
            return date_original(tiff);
        }
        at += 2 + len;
    }
    None
}

fn date_original(tiff: &[u8]) -> Option<String> {
    let big = match tiff.get(..2)? {
        b"MM" => true,
        b"II" => false,
        _ => return None,
    };
    let u16_at = |at: usize| -> Option<u16> {
        let b: [u8; 2] = tiff.get(at..at + 2)?.try_into().ok()?;
        Some(if big {
            u16::from_be_bytes(b)
        } else {
            u16::from_le_bytes(b)
        })
    };
    let u32_at = |at: usize| -> Option<u32> {
        let b: [u8; 4] = tiff.get(at..at + 4)?.try_into().ok()?;
        Some(if big {
            u32::from_be_bytes(b)
        } else {
            u32::from_le_bytes(b)
        })
    };
    let entry = |ifd: usize, tag: u16| -> Option<usize> {
        let count = usize::from(u16_at(ifd)?);
        (0..count.min(1024))
            .map(|i| ifd + 2 + i * 12)
            .find(|&e| u16_at(e) == Some(tag))
    };
    let ifd0 = usize::try_from(u32_at(4)?).ok()?;
    let pointer = entry(ifd0, 0x8769)?;
    let exif_ifd = usize::try_from(u32_at(pointer + 8)?).ok()?;
    let e = entry(exif_ifd, 0x9003)?;
    let len = usize::try_from(u32_at(e + 4)?).ok()?;
    let text = if len <= 4 {
        tiff.get(e + 8..e + 8 + len)?
    } else {
        let at = usize::try_from(u32_at(e + 8)?).ok()?;
        tiff.get(at..at.checked_add(len)?)?
    };
    let text = std::str::from_utf8(text)
        .ok()?
        .trim_end_matches('\0')
        .trim();
    iso_date(text)
}

/// `2026:04:14 09:30:00` as `2026-04-14T09:30:00`.
fn iso_date(text: &str) -> Option<String> {
    let b = text.as_bytes();
    let shape = b"dddd:dd:dd dd:dd:dd";
    if b.len() != shape.len()
        || !b.iter().zip(shape).all(|(c, s)| match s {
            b'd' => c.is_ascii_digit(),
            _ => c == s,
        })
    {
        return None;
    }
    let date = text[..10].replace(':', "-");
    Some(format!("{date}T{}", &text[11..]))
}

/// Whether two stored paths name the same file: equal, ignoring case and the
/// direction of slashes on Windows.
pub fn same_file(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        let norm = |s: &str| s.replace('/', "\\").to_lowercase();
        norm(a) == norm(b)
    } else {
        a == b
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures::{exif_block, write_jpeg_with, write_test_photos};

    const SIDECAR: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
 <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
   xmlns:Iptc4xmpCore="http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/"
   xmp:Rating="RATING">
  <dc:title><rdf:Alt><rdf:li xml:lang="x-default">TITLE</rdf:li></rdf:Alt></dc:title>
  <dc:description><rdf:Alt><rdf:li xml:lang="x-default">The temple at dusk</rdf:li></rdf:Alt></dc:description>
  <dc:subject><rdf:Bag><rdf:li>temple</rdf:li><rdf:li>travel</rdf:li></rdf:Bag></dc:subject>
  <Iptc4xmpExt:PersonInImage><rdf:Bag><rdf:li>Aiko</rdf:li></rdf:Bag></Iptc4xmpExt:PersonInImage>
  <Iptc4xmpCore:Location>Kyoto</Iptc4xmpCore:Location>
  <Iptc4xmpCore:AltTextAccessibility><rdf:Alt><rdf:li xml:lang="x-default">A red gate</rdf:li></rdf:Alt></Iptc4xmpCore:AltTextAccessibility>
 </rdf:Description>
</rdf:RDF></x:xmpmeta>"#;

    fn sidecar(title: &str, rating: u8) -> String {
        SIDECAR
            .replace("TITLE", title)
            .replace("RATING", &rating.to_string())
    }

    fn jpeg(dir: &Path, name: &str, xmp: Option<&str>) -> PathBuf {
        let path = dir.join(name);
        write_jpeg_with(&path, 90, 60, None, xmp.map(str::as_bytes)).unwrap();
        path
    }

    #[test]
    fn exif_orientation_makes_the_size_upright_and_the_date_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("IMG.jpg");
        let exif = exif_block(6, "2026:04:14 09:30:00");
        write_jpeg_with(&path, 90, 60, Some(&exif), None).unwrap();
        let record = read_photo(&path).unwrap();
        assert!(record.width < record.height);
        assert_eq!((record.width, record.height), (60, 90));
        assert_eq!(record.taken.as_deref(), Some("2026-04-14T09:30:00"));
        assert_eq!(record.file_name, "IMG.jpg");
        assert_eq!(record.bytes, std::fs::metadata(&path).unwrap().len());
        assert!(record.modified > 0);
        assert_eq!(record.path(), path.to_string_lossy());
        assert!(uuid::Uuid::parse_str(&record.id).is_ok());
    }

    #[test]
    fn a_photo_without_exif_has_no_date_and_keeps_its_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = jpeg(dir.path(), "a.jpg", None);
        let record = read_photo(&path).unwrap();
        assert_eq!((record.width, record.height), (90, 60));
        assert_eq!(record.taken, None);
        assert_eq!(record.info, PhotoInfo::default());
        assert!(!record.favourite);
    }

    #[test]
    fn a_sidecar_fills_every_field() {
        let dir = tempfile::tempdir().unwrap();
        let path = jpeg(dir.path(), "IMG.jpg", None);
        std::fs::write(dir.path().join("IMG.jpg.xmp"), sidecar("Kiyomizu", 5)).unwrap();
        let record = read_photo(&path).unwrap();
        assert_eq!(
            record.info,
            PhotoInfo {
                title: "Kiyomizu".into(),
                notes: "The temple at dusk".into(),
                keywords: vec!["temple".into(), "travel".into()],
                people: vec!["Aiko".into()],
                place: "Kyoto".into(),
                alt_text: "A red gate".into(),
                rating: Some(5),
            }
        );
        assert!(record.favourite);
    }

    #[test]
    fn rating_four_is_a_favourite_and_three_is_not() {
        let dir = tempfile::tempdir().unwrap();
        for (rating, favourite) in [(3, false), (4, true)] {
            let path = jpeg(dir.path(), &format!("r{rating}.jpg"), None);
            std::fs::write(
                dir.path().join(format!("r{rating}.jpg.xmp")),
                sidecar("t", rating),
            )
            .unwrap();
            let record = read_photo(&path).unwrap();
            assert_eq!(record.info.rating, Some(rating));
            assert_eq!(record.favourite, favourite);
        }
    }

    #[test]
    fn a_malformed_sidecar_gives_empty_info_and_the_photo_still_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = jpeg(dir.path(), "IMG.jpg", None);
        std::fs::write(dir.path().join("IMG.jpg.xmp"), "<x:xmpmeta><oops").unwrap();
        let record = read_photo(&path).unwrap();
        assert_eq!(record.info, PhotoInfo::default());
        assert_eq!((record.width, record.height), (90, 60));
    }

    #[test]
    fn lightrooms_sidecar_name_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = jpeg(dir.path(), "IMG.jpg", None);
        std::fs::write(dir.path().join("IMG.xmp"), sidecar("Wrong", 5)).unwrap();
        assert_eq!(read_info(&path), PhotoInfo::default());
    }

    #[test]
    fn xmp_inside_the_file_is_read_and_the_sidecar_wins() {
        let dir = tempfile::tempdir().unwrap();
        let path = jpeg(dir.path(), "IMG.jpg", Some(&sidecar("Inside", 2)));
        assert_eq!(read_info(&path).title, "Inside");
        assert_eq!(read_info(&path).rating, Some(2));
        std::fs::write(dir.path().join("IMG.jpg.xmp"), sidecar("Beside", 5)).unwrap();
        assert_eq!(read_info(&path).title, "Beside");
        assert_eq!(read_info(&path).rating, Some(5));
    }

    #[test]
    fn extensions_decide_what_is_refused() {
        assert_eq!(classify(Path::new("a.CR2")), Err(Refused::Raw));
        assert_eq!(classify(Path::new("a.mp4")), Err(Refused::Video));
        assert_eq!(classify(Path::new("a.txt")), Err(Refused::NotAPicture));
        assert_eq!(classify(Path::new("a")), Err(Refused::NotAPicture));
        for ok in [
            "a.JPG", "a.jpeg", "a.png", "a.heic", "a.avif", "a.webp", "a.tif",
        ] {
            assert_eq!(classify(Path::new(ok)), Ok(()), "{ok}");
        }
    }

    #[test]
    fn a_text_file_named_jpg_is_unreadable() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fake.jpg");
        std::fs::write(&path, "not a picture").unwrap();
        assert!(matches!(read_photo(&path), Err(Refused::Unreadable(_))));
        assert!(matches!(
            read_photo(&dir.path().join("missing.jpg")),
            Err(Refused::Unreadable(_))
        ));
    }

    #[test]
    fn a_raw_file_is_refused_before_it_is_opened() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.nef");
        std::fs::write(&path, "x").unwrap();
        assert_eq!(read_photo(&path).unwrap_err(), Refused::Raw);
    }

    #[test]
    fn expand_walks_folders_in_path_order_and_skips_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write_test_photos(root, 2).unwrap();
        write_test_photos(&root.join("sub"), 1).unwrap();
        std::fs::write(root.join("photo-01.jpg.xmp"), "x").unwrap();
        std::fs::write(root.join("notes.txt"), "x").unwrap();
        let alone = root.join("photo-02.jpg");
        let got = expand(&[root.to_path_buf(), alone.clone()]);
        let want = vec![
            root.join("photo-01.jpg"),
            alone,
            root.join("sub").join("photo-01.jpg"),
        ];
        assert_eq!(got, want);
    }

    #[test]
    fn expand_keeps_a_file_it_is_given_so_it_can_be_refused_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let txt = dir.path().join("notes.txt");
        std::fs::write(&txt, "x").unwrap();
        assert_eq!(expand(std::slice::from_ref(&txt)), vec![txt]);
    }

    #[test]
    fn the_same_file_ignores_case_on_windows_only() {
        assert!(same_file("/a/b.jpg", "/a/b.jpg"));
        assert!(!same_file("/a/b.jpg", "/a/c.jpg"));
        if cfg!(windows) {
            assert!(same_file("C:\\a\\B.jpg", "c:\\A\\b.JPG"));
            assert!(same_file("C:/a/b.jpg", "C:\\a\\b.jpg"));
        } else {
            assert!(!same_file("/a/B.jpg", "/a/b.jpg"));
        }
    }
}
