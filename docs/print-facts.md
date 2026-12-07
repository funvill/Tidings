# Tidings: print facts

Research for the Blurb export (design section 10), taken on **2026-12-06** for **Large Square 12 × 12, ImageWrap hardcover, PDF to Book**. Tasks 4, 7 and 8 take their numbers from this file. Every fact has a source and a mark: **confirmed** (two independent sources, or a value read straight from Blurb's calculator and repeated) or **from one source**.

## Differences from the design

None that change the export. Every value in design section 10 that was checked matches the calculator. Things the design should know:

- **Premium Lustre and Premium Matte are one calculator option** ("Premium (lustre or matte finish)"), so the calculator gives one spine table for both. The owner's Premium Lustre book at 160 pages has a 66 pt spine (cover 1826 pt wide) but the calculator gives **54 pt** for 160 pages; 66 pt starts at 162 pages. The other five past books agree with the calculator. Treat the built-in table as a good default and keep the "type Blurb's number over it" override (design section 10 already has it).
- **Mohawk Eggshell and proPhoto Pearl have their own spine steps**, different from Premium (table in step 2). The two Mohawk papers are identical to each other, so they stay one group.
- **Blurb's spec page does not say "requires PDF/X-3:2002".** The PDF to Book checklist (updated 2026-11-25) says "Use CMYK (recommended) or sRGB color throughout" and never mentions PDF/X. Nothing was found on Blurb's help centre that demands PDF/X-3. The design's PDF/X-3 output intent stays a good choice (see step 3 and 4), but Blurb will probably accept a plain PDF too. The owner's first upload test will say.
- **PDF/X-3:2002 is PDF 1.3.** No transparency, no object or cross-reference streams, no JPEG 2000. The PDF library chosen in the plan must be able to write a 1.3 file (classic cross-reference table). Design section 10 says "Nothing in the first version is transparent", which fits.
- The binding-edge safe inset is 36 pt in the calculator's table and 45 pt in its own paragraph below the table. **Tidings uses 36 pt** (`BLURB_12.fold`, decided 2026-12-06 in the Task 5 review; it was 45 pt): it is the calculator table's figure and the book's default margin, so the stage's fold guide and the print checks agree and a caption at the default margin is not flagged. The 18 pt safe line at the top, bottom and outside edges is unchanged.

## Step 1. Blurb's numbers for Large Square

Source for all rows unless stated: Blurb's size calculator, `https://www.blurb.com/make/pdf_to_book/booksize_calculator`, submitted for book size `large_square`, cover `lithowrap` (Hardcover, ImageWrap), unit points, read 2026-12-06. How: the page's form posts `authenticity_token`, `book_type`, `cover_type`, `page_count`, `paper_type`, `unit_measurement` back to the same URL; the answer is in the returned page under "Your Book Specifications". Values were identical on every lookup (about 135 across all papers), so each is **confirmed** as far as the calculator goes.

| Item | Value | Mark |
|---|---|---|
| Page PDF size | 855 × 864 pt | confirmed |
| Page trim | 846 × 846 pt | confirmed |
| Page bleed | 9 pt on top, bottom and outside edges (none at the binding edge) | confirmed |
| Safe inset, top, bottom, outside | 18 pt | confirmed |
| Safe inset, binding edge | **36 pt** in the table; **45 pt** (0.625 in) in the paragraph under it: "The safe text area is inset from the trim line by 18 pts ... on all outside edges and 45 pts ... for the gutter." Both on the calculator page. | confirmed (both figures are on the page; they disagree) |
| Cover PDF, spine 33 pt | 1793 × 918 pt | confirmed |
| Cover trim, spine 33 pt | 1749 × 874 pt | confirmed |
| Cover PDF, spine 41 pt | 1801 × 918 pt | confirmed |
| Cover trim, spine 41 pt | 1757 × 874 pt | confirmed |
| Cover wrap ("Bleed, all edges") | 22 pt | confirmed |
| Cover safe inset | 18 pt from the trim edge | confirmed |
| Flaps | none | confirmed |
| Formulas | cover PDF = 1760 + spine; cover trim = 1716 + spine; height 918 = 874 + 2 × 22 | confirmed (checked at spines 33, 41, 54, 66, 79, 89: PDF widths 1793, 1801, 1814, 1826, 1839, 1849) |

For contrast, the same calculator for "Hardcover, Dust Jacket" at 60 pages gives a cover of 2377 × 882 pt with 9 pt bleed and 280 pt flaps; it is not used by Tidings.

Page counts, from Blurb's help article "How many pages can my book have?", `https://support.blurb.com/hc/en-us/articles/7607055286541-How-many-pages-can-my-book-have` (updated 2026-11-01, read 2026-12-06 through `https://support.blurb.com/api/v2/help_center/en-us/articles/7607055286541.json`):

| Paper | Minimum | Maximum | Mark |
|---|---|---|---|
| Standard | 20 | 440 | confirmed (the calculator page's own message: "Papers not available over 440 pages") |
| Premium Lustre or Matte | 20 | 240 | confirmed (calculator: "Premium and Proline Papers not available over 240 pages") |
| Mohawk proPhoto Pearl or Superfine Eggshell | 20 | 240 | confirmed (same calculator message) |

Other rules, from "PDF to Book specifications and checklist", `https://support.blurb.com/hc/en-us/articles/207792946-PDF-to-Book-specifications-and-checklist` (updated 2026-11-25, read 2026-12-06 via the API with id 207792946), **from one source** each unless marked:

- Even page count. Individual pages, not spreads. "Page 1 is a right-hand single page." The final page is a left-hand single page.
- No printer marks (crop or registration) in the file.
- "Use CMYK (recommended) or sRGB color throughout." No spot or registration colour.
- "Use 100% black (0C, 0M, 0Y, 100K) for all body text and line art." Rich black for large areas: 60C 50M 50Y 100K. Also in `https://support.blurb.com/hc/en-us/articles/207792816-CMYK-black-values` (updated 2026-11-28). **Confirmed** (two pages). That page also says registration black (100% of all inks) triggers a preflight error.
- Pages file up to 2 GB; cover file up to 90 MB. Images "a maximum of 300 PPI". Complex vector art should be rasterized.
- "Don't calculate bleed yourself from the trim size — use the spec tool value."
- Fonts must be embedded: from the preflight article `https://support.blurb.com/hc/en-us/articles/207792976-PDF-uploader-preflight-errors` (updated 2026-12-04), which lists "fonts not embedded" as a preflight error.
- The design's "no password" and "Blurb adds its own logo page" were not found again on these pages; they remain **from the earlier reader only**.

## Step 2. Spine steps

Method: for each paper the calculator was queried every 40 pages from 20 to the paper's maximum, then every interval where the spine changed was bisected on even page counts until two neighbouring even counts (n, n + 2) differed. About 135 submissions in all (the owner approved about 100; the extra ones were the second Mohawk paper and bisection overlap), at least 1.1 s apart, one generic User-Agent, no personal data. The server reset the connection now and then; each reset was retried once after 30 s and every retry worked. It never refused. Odd page counts were not queried (a book has an even count).

The two Mohawk papers (`pro-uncoated-paper` Eggshell and `pro-medium-gloss-paper` Pearl) gave identical results at all 32 page counts each, so they are one group. Premium Lustre and Premium Matte cannot be told apart: the calculator has one option for both (`premium-matte`; `premium-lustre` is not a value it knows).

Spine in points for an ImageWrap cover. Source: the calculator URL in step 1, 2026-12-06. Mark: **confirmed** (each boundary is a pair of neighbouring even counts that differ, and each range was sampled inside).

| Paper group | First page count | Last page count | Spine (pt) |
|---|---|---|---|
| Standard | 20 | 72 | 33 |
| Standard | 74 | 146 | 41 |
| Standard | 148 | 220 | 54 |
| Standard | 222 | 294 | 66 |
| Standard | 296 | 368 | 79 |
| Standard | 370 | 440 | 89 |
| Premium Lustre and Premium Matte | 20 | 50 | 33 |
| Premium Lustre and Premium Matte | 52 | 100 | 41 |
| Premium Lustre and Premium Matte | 102 | 160 | 54 |
| Premium Lustre and Premium Matte | 162 | 200 | 66 |
| Premium Lustre and Premium Matte | 202 | 240 | 79 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 20 | 40 | 33 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 42 | 80 | 41 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 82 | 120 | 54 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 122 | 160 | 66 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 162 | 200 | 79 |
| Mohawk Eggshell and Mohawk proPhoto Pearl | 202 | 240 | 89 |

Cover PDF width is 1760 + spine (1793, 1801, 1814, 1826, 1839, 1849). Standard steps are every 74 pages; the others are not evenly spaced.

Cross-check against the owner's past books (ImageWrap; cover width 1760 + spine), from the design's brief:

| Book | Pages | Their spine | Calculator | Agrees |
|---|---|---|---|---|
| Premium Matte | 41 | 33 (cover 1793) | 33 (odd count; falls in 20–50) | yes |
| Premium Matte | 87 | 41 (1801) | 41 (falls in 52–100) | yes |
| Premium Matte | 111 | 54 (1814) | 54 (falls in 102–160) | yes |
| Premium Lustre | 86 | 41 | 41 | yes |
| Premium Lustre | 132 | 54 | 54 | yes |
| Premium Lustre | 160 | **66 (1826)** | **54 (1814)** | **no** |

The 160-page Lustre book disagrees with the calculator: the real spine was 66 pt, but the calculator says 66 pt only from 162 pages. Possible reasons: Lustre is thicker than Matte and the calculator has one option for both; or the book was made with an older calculator. Not resolved; **from one source** (one book). The built-in table needs the override the design already specifies. A cautious option for the builder: treat 160 pages on Lustre as "check with Blurb" in a Note.

## Step 3. PDF/X-3:2002 (ISO 15930-3:2002)

The standard itself is paid. These are published summaries, read 2026-12-06:

- **A.** PDF/X Application Notes v4 (NPES / CGATS, Sep 2006): `https://printtechnologies.org/standards/files/pdf-x-application-notes_v4-sep06.pdf`. Written by the standards group; it covers the 2003 revisions and the 2002 ones.
- **B.** PDF/X Frequently Asked Questions (Global Graphics, Nov 2005): `https://eci.org/lib/exe/pdfx_faq_english_nov05.pdf`.
- **C.** Wikipedia, PDF/X: `https://en.wikipedia.org/wiki/PDF/X` (secondary).
- **D.** Ghostscript documentation, "Vector devices", PDF/X: `https://ghostscript.readthedocs.io/en/latest/VectorDevices.html`.
- **E.** Matthias Valvekens, iText PDF/X notes: `https://mvalvekens.be/blog/2023/itext-pdfx.html`.

| Requirement | Detail | Source | Mark |
|---|---|---|---|
| PDF version | Based on PDF 1.3. The 2003 revision (ISO 15930-6) is based on 1.4. The header version number is "not relevant for determining PDF/X compliance"; what matters is that nothing newer than 1.3 is used. | A, B, C, E | confirmed |
| Identification | Info dictionary key `GTS_PDFXVersion` with a string value of exactly `(PDF/X-3:2002)`. | A (for the 2003 value), D, a pdfTeX thread (`https://tug.org/pipermail/pdftex/2008-March/007565.html`) | confirmed |
| Encryption | Not allowed ("None of the PDF/X standards ... permit the use of PDF-based encryption"). | A, B | confirmed |
| Transparency | Not allowed. Must be flattened first. No soft masks, `CA`/`ca` other than 1, blend mode only Normal. Live transparency arrived with PDF/X-4. | B, E, and the PDF Oxide validator notes (`https://pdf.oxide.fyi/rust/docs/compliance/pdf-x`) | confirmed |
| Output intent | At least one `OutputIntents` entry in the catalog with `/S /GTS_PDFX`, with `OutputConditionIdentifier`. A `DestOutputProfile` (embedded ICC profile) is **required** unless the condition is a registered ICC characterisation and the file holds only CMYK and spot data. Blurb's own condition is not registered, so embed the profile. The application notes advise also filling `Info` and `OutputCondition` ("safest"). PDF/X-3 allows monochrome, CMYK or RGB printing conditions. | A (section 2.16, 5.1), B | confirmed |
| Page boxes | `MediaBox` required. Each page needs **either** `TrimBox` **or** `ArtBox`, **not both**. `BleedBox` optional. Trim (or Art) box may not extend beyond the `BleedBox`, nor beyond `CropBox` if one is present. A validator also checks BleedBox within MediaBox. The notes say `TrimBox` is preferred over `ArtBox`. Nesting: TrimBox ⊆ BleedBox ⊆ MediaBox. | A (section 2.10), C, E, PDF Oxide notes | confirmed |
| `Trapped` | Required in the Info dictionary. Value must be the name `/True` or `/False` (not a boolean, not `/Unknown`). With device-independent colour, A recommends `/False`. | A (section 2.17 and the PDF/X-3 notes) | confirmed (A; E and the validator notes agree it is needed in X-4) |
| Title | Not found stated as required in anything read. Practice and the standard's text (from memory) ask for it; write one anyway (the book's name). | A recommends titles for file identification | from one source (A, as a recommendation) |
| `CreationDate`, `ModDate` | Ghostscript says they "are required when producing PDF/X output". Write both. | D | from one source |
| File identifier (trailer `/ID`) | Application notes call the trailer ID the unique identifier of a PDF/X file and strongly encourage a unique one; write one. Not stated there as a hard "must". | A (section 2.22) | from one source |
| Fonts | All fonts embedded; a conforming reader must use the embedded ones. Subsets are fine. | A (section 2.18), B | confirmed |
| Annotations, marks | No annotations inside the page that print; no `HalftoneName`; no threshold screens; no JavaScript or active content (forms, sound, movies). | B, C, PDF Oxide notes | confirmed |
| Allowed colour spaces | See the next paragraph. | A (section 5.1), B | confirmed |

**Is ICC-based RGB data allowed with a CMYK output intent? Yes.** The application notes (A, section 5.1) say: "In PDF/X-3 any device independent color may be used alongside spot colors and device dependent process colors that match the process colors of the intended printing condition. This means that if the OutputIntent reflects a CMYK printing process, DeviceGray and DeviceCMYK colors may be used, whereas **DeviceRGB colors are not allowed**. Any DeviceRGB data must be mapped via a DefaultRGB color space, probably defined as CalRGB or ICCBased." The FAQ (B) agrees: a PDF/X-3 file "may contain data in color-managed color spaces (such as Lab, CalRGB or using an embedded ICC profile), and other data in grayscale, CMYK and spot colors", with images in a defined RGB space "while solid black text can be guaranteed to print in solid black". That is exactly the design: sRGB photos as `ICCBased` (the sRGB profile embedded) with Blurb's CMYK profile as the output intent, and black text as `DeviceCMYK` 0 0 0 1 `k`. Mark: **confirmed** (A and B, independent of the iText blog).

What this means for the build:

- Photos must be tagged `ICCBased` (sRGB profile embedded in the PDF), never bare `DeviceRGB`. Coloured text and picked paper colours must also be `ICCBased` sRGB (or converted to CMYK), not `1 0 0 rg`.
- Black text uses `0 0 0 1 k`; DeviceGray is also allowed. Do not use `rg` anywhere.
- A secondary source (E) says "you can't use RGB colours if the PDF/X output intent is a CMYK one". Read with A, that means DeviceRGB; it is consistent, not a contradiction. Some third-party validators may still flag ICC RGB as unusual; Acrobat's Preflight "PDF/X-3" profile does accept it (not tested here).
- The sRGB profile embedded in the PDF should be a small ICC v2 profile (PDF 1.3 era readers know v2). Choosing and licensing it is a task for the plan; it is not Blurb's profile.
- Not tested: opening a Tidings-made file in Acrobat Preflight. The owner's Blurb upload (the first milestone) is the real test.

## Step 4. Blurb's ICC profile

URL: `https://www.blurb.com/downloads/Blurb_ICC_Profile.icc`. Headers only were read (HTTP 200, `application/vnd.iccprofile`, 3,472,244 bytes, last modified 2019-04-12). The file was **not downloaded** and is not in this repository.

Sources looked at, 2026-12-06:

- Blurb's help article "Set Up a Blurb Color-Managed Workflow", `https://support.blurb.com/hc/en-us/articles/360027273171--Set-Up-a-Blurb-Color-Managed-Workflow` (2024-08-22): tells people to "Download the Blurb ICC profile" and install it. It says "Rods and Cones created the Blurb ICC Profile". No licence, no permission to redistribute.
- Blurb's Terms of Service, `https://www.blurb.com/terms`: no mention of the ICC profile or of redistribution of downloads.
- A community post (`https://community.adobe.com/t5/photoshop-ecosystem-discussions/is-it-possible-to-change-gcr-ucr-in-a-third-party-icc-profile/m-p/12363920`) reports the profile is based on GRACol 2006 with a 337% total ink limit. **From one source.**

**Verdict: the person must download it.** No licence or permission to bundle it was found, and the profile was made by a third party for Blurb's customers to download, so Tidings must not ship it. Tidings asks once, remembers the path, and may link to Blurb's article. Mark: **from one source** (absence of a licence on Blurb's own pages; no email to Blurb was sent). If the file is missing, a fallback to export without an output intent is not allowed by PDF/X; the plan should block the Blurb export, or offer a plain CMYK condition, until the person points at the profile.

## Step 5. Drags in Tauri 2

What Owlbum does (read only, the Owlbum repository, checked out beside this one):

- `src-tauri/tauri.conf.json` does **not** set `dragDropEnabled`, so it is the default, **true**. The window is created in Rust (`"create": false`).
- Files dropped from outside: `src-tauri/src/lib.rs` handles `WindowEvent::DragDrop` (`Enter`, `Leave`, `Drop { paths, .. }`). It emits a `folder_drop` event (`over`, `left`, `refused`) to the page, which draws a drop outline, and opens the first folder (or the folder of the first file). Owlbum ignores the position in the event. See `docs/04-browsing.md` ("Opening a folder").
- Tile drags inside the window: none are HTML5 drags. Tiles and images are `draggable={false}` (`ui/src/features/grid/Tile.tsx` and others). Drag **out** to other programs (`docs/06-editing-and-file-actions.md`, "Dragging photos out") starts on pointer-down with `file_prepare_drag` and, after 5 px of movement, `file_start_drag`, which uses the `drag` crate (the library under `tauri-plugin-drag`) on the main thread. It ships on Windows only; on Linux it is off because a drag from WSLg did not land (#240). Owlbum has no drags between tiles inside the window.

What Tauri 2 documents:

- `dragDropEnabled` (window config), `https://v2.tauri.app/reference/config/`: "Whether the drag and drop handlers used internally to generate DragDropEvents are enabled on the webview. By default it is enabled." and "Disabling it is required to use HTML5 drag and drop on the frontend on Windows" "since we replace the drag drop handler of WebView2." Mark: **confirmed** (config reference and Tauri issue #6695 comments).
- `DragDropEvent` (`https://docs.rs/tauri/latest/tauri/enum.DragDropEvent.html`): `Enter { paths, position }`, `Over { position }`, `Drop { paths, position }`, `Leave`. `position` is a `PhysicalPosition<f64>` (device pixels). The JavaScript `onDragDropEvent` gives `over` with `position` and `drop` with `paths` (and position; the JS page excerpt shows `position` on `over`). Mark: **confirmed** for the Rust type; the JS payload shape is **from one source** (not fully read).
- Linux: HTML5 drag and drop inside the WebKitGTK webview has an upstream bug (Tauri issue #6695, label "status: upstream"; WebKit bug 265857). A commenter reports setting `dataTransfer` data in `dragstart` helps. Mark: **from one source**; not tested here.
- The debugger panel makes the reported position inaccurate (Tauri JS docs).

**Can a file drop from outside report the position it was dropped at, while HTML drags inside the window still work?**

- **Windows:** the position is reported while `dragDropEnabled` is true, but then HTML5 drags inside the window **do not work** (the handler replaces WebView2's). With it false, HTML5 drags work but there is **no** `DragDropEvent`, so no drop position or paths from outside. So the two cannot be had together through HTML5.
- **Linux:** the drop event and its position are produced by Tauri's GTK handler and should work with the setting on; HTML5 drags inside work in principle but are shaky in WebKitGTK (upstream bug). Not verified.
- Mark: Windows **confirmed**; Linux **from one source**.

**Approach for the editor plan:** keep `dragDropEnabled` at its default (true) so photo files and folders dropped from outside report their `paths` and `position`; convert the physical position to the page's pixels (divide by the window's scale factor and subtract the webview's offset) and hit-test it against the frames. Build every drag **inside** the window (library tile to a frame, frame to frame, spread items) with pointer events, not HTML5 drag and drop, as Owlbum does for its own tiles. That works the same on Windows and Linux and needs no config switch. Dragging photos out of Tidings is not needed in the first version. This is not built in this plan.


**Drop position on Linux (unverified):** wry passes GTK's logical pixels on Linux and physical pixels on Windows, so the shell divides by the scale factor only on Windows (`launch::drop_scale`). This has not been checked on a HiDPI Linux machine.