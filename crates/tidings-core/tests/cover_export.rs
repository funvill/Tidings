//! The fixture book's Blurb cover, from the page's real print list builder
//! (`blurbCoverJob`, committed as `src-tauri/tests/fixtures/export/cover.json`
//! by `ui/src/book/exportFixture.test.ts`), written through the real writer,
//! re-opened by `verify_pdf`, then read back: the page is (1760 + 41) × 918
//! with the trim inset 22, and the spine title is drawn a quarter turn
//! clockwise, reading top to bottom, on the spine.

use std::path::Path;

use lopdf::{Document, Object, content::Content};
use tidings_core::fixtures::{stand_in_profile, write_test_photos};
use tidings_core::print::{
    Conformance, Flow, FontSet, OutputIntent, PrintItem, PrintJob, Rotation, verify_pdf, write_pdf,
};

const RSWOP: &str = r"C:\Windows\System32\spool\drivers\color\RSWOP.icm";

fn number(o: &Object) -> f64 {
    o.as_float_f64()
        .unwrap_or_else(|_| o.as_i64().unwrap() as f64)
}

#[test]
fn the_fixture_cover_is_blurbs_size_and_its_spine_reads_top_to_bottom() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir = tempfile::tempdir().unwrap();
    let photos = write_test_photos(&dir.path().join("photos"), 4).unwrap();
    let mut json =
        std::fs::read_to_string(root.join("src-tauri/tests/fixtures/export/cover.json")).unwrap();
    for (n, path) in photos.iter().enumerate() {
        let quoted = serde_json::to_string(&path.display().to_string()).unwrap();
        json = json.replace(&format!("\"photo:p{}\"", n + 1), &quoted);
    }
    let job: PrintJob = serde_json::from_str(&json).unwrap();
    assert_eq!(job.pages.len(), 1);

    let fonts = FontSet::load(&root.join("resources/fonts")).unwrap();
    let icc = std::fs::read(RSWOP).unwrap_or_else(|_| stand_in_profile(2, b"CMYK"));
    let intent = OutputIntent {
        icc,
        condition: "CMYK test condition".into(),
    };
    let out = dir.path().join("cover.pdf");
    write_pdf(&job, &fonts, Some(&intent), &out, &mut |_, _| {
        Flow::Continue
    })
    .unwrap();
    verify_pdf(&out, &job, Conformance::PdfX3).unwrap();
    // To look at it: TIDINGS_KEEP_COVER=<path> keeps a copy there.
    if let Some(keep) = std::env::var_os("TIDINGS_KEEP_COVER") {
        std::fs::copy(&out, keep).unwrap();
    }

    let doc = Document::load(&out).unwrap();
    let page = *doc.get_pages().values().next().unwrap();
    let dict = doc.get_dictionary(page).unwrap();
    let boxed = |key: &[u8]| -> Vec<f64> {
        dict.get(key)
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(number)
            .collect()
    };
    assert_eq!(boxed(b"MediaBox"), vec![0.0, 0.0, 1801.0, 918.0]);
    assert_eq!(boxed(b"TrimBox"), vec![22.0, 22.0, 1779.0, 896.0]);

    // The spine line in the job: turned, anchored on the spine.
    let (sx, sbase) = job.pages[0]
        .items
        .iter()
        .find_map(|i| match i {
            PrintItem::TextLine {
                x,
                baseline,
                rotate: Rotation::Clockwise90,
                ..
            } => Some((*x, *baseline)),
            _ => None,
        })
        .expect("the fixture cover has a turned spine line");
    assert!(sx > 22.0 + 858.0 && sx < 22.0 + 858.0 + 41.0, "{sx}");

    // In the file: every turned text matrix advances along -y (down the page)
    // with the glyph tops toward +x, and each sits on the spine.
    let content = Content::decode(&doc.get_page_content(page)).unwrap();
    let matrices: Vec<Vec<f64>> = content
        .operations
        .iter()
        .filter(|op| op.operator == "Tm")
        .map(|op| op.operands.iter().map(number).collect())
        .collect();
    let turned: Vec<&Vec<f64>> = matrices
        .iter()
        .filter(|m| m[..4] == [0.0, -1.0, 1.0, 0.0])
        .collect();
    assert!(!turned.is_empty(), "no turned text matrix in {matrices:?}");
    for m in &turned {
        assert!((m[4] - sx).abs() < 0.01, "{m:?}");
        assert!(m[5] > 22.0 && m[5] < 896.0, "{m:?}");
    }
    // The line is centred on the anchor, so it starts above it (higher y in
    // the PDF) and runs down past it.
    let pdf_anchor_y = 918.0 - sbase;
    assert!(
        turned[0][5] > pdf_anchor_y,
        "{:?} vs {pdf_anchor_y}",
        turned[0]
    );
    // The other text on the cover is upright.
    assert!(matrices.iter().any(|m| m[..4] == [1.0, 0.0, 0.0, 1.0]));
}
