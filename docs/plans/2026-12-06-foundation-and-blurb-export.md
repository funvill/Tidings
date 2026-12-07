# Foundation and Blurb Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Tidings window that looks like Owlbum's sister and can write a 20-page Blurb 12 × 12 test book (pages PDF and cover PDF) for the owner to upload to Blurb's checker.

**Architecture:** A Cargo workspace like Owlbum's: `crates/tidings-core` (Rust logic, no Tauri), `src-tauri` (thin shell), `ui` (React and TypeScript). The window builds a **print list** (placed photos, text lines and fills, in points) and Rust turns it into a PDF: it crops and resamples photos, shapes and subsets fonts, writes PDF/X-3, then re-opens the file to check it.

**Tech Stack:** Tauri 2, Rust (edition 2024, toolchain pinned as Owlbum's), React 19, TypeScript, Vite, Vitest, zustand. Rust crates: `image`, `fast_image_resize`, `jpeg-encoder`, `moxcms` (as Owlbum uses them), `pdf-writer`, `subsetter`, `rustybuzz`, `lopdf` (tests and the re-open check), `ts-rs`, `serde`, `thiserror`.

**Spec:** [docs/design.md](../design.md). Read it first. This plan covers its section 15, stages 1 and 2. Stages 3 to 8 get their own plans after the owner's Blurb upload passes.

## Global Constraints

- Every commit: `git -c user.name="SWS-Chipkin" -c user.email="sws-dev@chipkin.com" commit ...`, message ending with the `Co-Authored-By: Claude ...` trailer. Never commit as a person.
- Work on the branch `foundation-and-blurb-export`. Do not push, tag, publish a release or enable Pages unless the owner asks.
- Do not change anything in the Owlbum repository. Copy from it; never write to it.
- No code from the `funvill/photo-tool` repository, and do not read it.
- No secrets in commits.
- No coloured bar down one side of anything in the interface.
- No colour, z-index or duration outside `ui/src/styles/tokens.css` (a test enforces it).
- All interface text lives in `ui/src/text/`.
- Positions and sizes are in points (1/72 in). In the print list the origin is the page's top-left corner and y grows downward.
- Windows 10 and 11 first, Linux second. Nothing uses the network.
- Rust: `cargo fmt`, clippy with `-D warnings`. TypeScript: ESLint `--max-warnings 0`, `tsc --noEmit`. The one gate is `scripts/check.sh`.
- Use the same versions as Owlbum's `Cargo.toml` and `ui/package.json` for every dependency both projects share; for new crates use the latest release and pin it in the workspace.

## Review Focus

Inputs the spec implies but that are easy to miss. Each has a test in the task named.

1. **A sideways or non-sRGB photo** (EXIF orientation 6, Display P3): it must print upright and in sRGB. Task 5.
2. **A photo smaller than its frame:** it is never enlarged; it is embedded at its own pixel size. Task 5.
3. **Text with a character the font lacks** (an emoji, Chinese): the export stops with a message naming the character and the page, and writes no file. Task 6.
4. **The output file can't be written** (open in a PDF viewer, folder read-only) or the export is cancelled: no partial file is left under the final name, and the message says why. Task 7.
5. **A photo file that vanished** between building the print list and writing: the export stops with the file's name, and writes no file. Task 7.

## File Structure

```
Cargo.toml, rust-toolchain.toml, .gitignore, LICENSE, README.md, AGENTS.md, CHANGELOG.md
scripts/check.sh              the gate
scripts/bindings.sh           regenerates ui/src/api/bindings
notices/owlbum.txt, lucide.txt, fonts-ofl.txt
resources/fonts/              Inter-Regular.ttf, Inter-Bold.ttf (book text; static files)
docs/design.md, docs/print-facts.md, docs/plans/
crates/tidings-core/src/
  lib.rs
  error.rs                    PrintError
  print/mod.rs
  print/model.rs              the print list types and visible_part
  print/photo.rs              prepare_photo
  print/text.rs               FontSet, shape_line
  print/pdf.rs                write_pdf
  print/verify.rs             verify_pdf
  fixtures.rs                 synthetic test photos
src-tauri/                    tauri.conf.json, src/main.rs, src/lib.rs, src/commands.rs, src/theme.rs
ui/src/
  styles/tokens.css, base.css, literals.test.ts, tokens.test.ts
  controls/, icons/, text/, test/axe.ts          copied from Owlbum
  api/bindings/               generated from Rust, committed
  api/tauri.ts                typed invoke wrappers
  app/App.tsx, StartScreen.tsx, theme.ts
  book/blurb.ts               Blurb 12 × 12 geometry
  book/blurbSpine.ts          the spine table
  book/testBook.ts            builds the test book's print lists
```

---

### Task 1: The repository and an empty window

**Files:**
- Create: `Cargo.toml`, `rust-toolchain.toml`, `.gitignore`, `LICENSE` (MIT, "Copyright (c) 2026 Tidings contributors"), `README.md`, `AGENTS.md`, `CHANGELOG.md`, `scripts/check.sh`
- Create: `crates/tidings-core/Cargo.toml`, `crates/tidings-core/src/lib.rs`
- Create: `src-tauri/` (`Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs`, `src/lib.rs`)
- Create: `ui/` (`package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `index.html`, `src/main.tsx`, `src/app/App.tsx`, `src/app/App.test.tsx`)

**Interfaces:**
- Produces: `tidings_core::VERSION: &str`; the `ui` scripts `dev`, `build`, `typecheck`, `lint`, `test`, `app:dev`; `scripts/check.sh` exiting 0 when everything passes.

- [ ] **Step 1: Create the branch before any commit**

Run: `git switch -c foundation-and-blurb-export`

- [ ] **Step 2: Write the failing tests**

`crates/tidings-core/src/lib.rs`:
```rust
#[cfg(test)]
mod tests {
    #[test]
    fn version_matches_the_package() {
        assert_eq!(super::VERSION, env!("CARGO_PKG_VERSION"));
    }
}
```
`ui/src/app/App.test.tsx`:
```tsx
it('shows the program name', () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Tidings' })).toBeInTheDocument();
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `cargo test -p tidings-core` and `npm --prefix ui test`
Expected: both fail (nothing exists yet).

- [ ] **Step 4: Build the skeleton**

Mirror Owlbum's layout: copy the shape (not the content) of its `Cargo.toml` workspace (lints, `edition`, `rust-version`, `[workspace.dependencies]`), `rust-toolchain.toml`, `ui/package.json` scripts, `vite.config.ts`, `tsconfig.json`, `eslint.config.js` and `scripts/check.sh`. Product name `Tidings`, identifier `com.funvill.tidings`, window 1440 × 900, minimum 960 × 600. `App` renders an `<h1>Tidings</h1>` for now. `AGENTS.md` states the Global Constraints above and points at `docs/design.md`.

- [ ] **Step 5: Run the gate**

Run: `bash scripts/check.sh`
Expected: exit 0. Then `npm --prefix ui run app:dev` opens a window titled Tidings.

- [ ] **Step 6: Commit** (include `docs/design.md` and this plan in this first commit)

---

### Task 2: Owlbum's look

**Files:**
- Create by copying from the Owlbum repository: `ui/src/styles/tokens.css`, `ui/src/styles/base.css`, `ui/src/styles/literals.test.ts`, `ui/src/styles/tokens.test.ts`, `ui/src/controls/` (all but `OwlMark.tsx`), `ui/src/icons/`, `ui/scripts/icons.cjs`, `ui/src/text/controls.ts`, `ui/src/test/axe.ts`, `ui/src/features/app/theme.ts` → `ui/src/app/theme.ts`, `src-tauri/src/theme.rs`, `notices/lucide.txt`
- Create: `notices/owlbum.txt` (Owlbum's MIT licence text with "Copyright (c) 2026 Owlbum contributors"), `ui/src/text/app.ts`, `ui/src/app/StartScreen.tsx`, `ui/src/app/StartScreen.test.tsx`, `ui/src/app/theme.test.ts`
- Modify: `ui/src/app/App.tsx`, `ui/src/main.tsx`, `src-tauri/src/lib.rs`

**Interfaces:**
- Produces: the controls barrel `ui/src/controls/index.ts` as Owlbum exports it; `applyTheme(setting: 'system' | 'dark' | 'light'): void` and `readThemeSetting(): 'system' | 'dark' | 'light'` in `ui/src/app/theme.ts`; text in `ui/src/text/app.ts` as `appText.startHeading = 'Make a photo book'`, `appText.startHint = 'Books you make will be listed here.'`, `appText.themeLabel = 'Theme'`, `appText.themeSystem = 'Same as Windows'`, `appText.themeDark = 'Dark'`, `appText.themeLight = 'Light'`.

- [ ] **Step 1: Copy the files, then change only this**

- In `tokens.css` remove the Owlbum-only tokens: `--edit-bar`, `--minimap-line`, the whole "Edits, score and histogram" group in both themes, `--size-edit-dot`, `--size-mark`, `--motion-mark`, `--motion-score-toast`, `--mark-grow`, `--flag-mark-share`, `--mark-fade`. Keep `--star`, `--crop-line`, `--crop-shade`, `--seg-bg`, `--seg-line`.
- In `base.css` rename the `ow-` class prefix to `td-`, and update every use in the copied controls.
- `tokens.test.ts` in Owlbum checks values against Owlbum's design document. Rewrite its expectations as a table inside the test file itself, keeping every contrast check (4.5:1 text, 3:1 icons, edges and focus).
- Theme setting: store it in `localStorage` under `tidings.theme` for now (the book-file plan moves settings to the data folder).

- [ ] **Step 2: Write the failing tests**

`StartScreen.test.tsx`:
```tsx
it('is an empty state with a heading and no accessibility failures', async () => {
  const { container } = render(<StartScreen />);
  expect(screen.getByRole('heading', { name: 'Make a photo book' })).toBeInTheDocument();
  await expectNoSeriousAxeFindings(container);   // from ui/src/test/axe.ts
});
```
`theme.test.ts`:
```ts
it('sets data-theme for dark and light, and follows the system for system', () => {
  applyTheme('light');  expect(document.documentElement.dataset.theme).toBe('light');
  applyTheme('dark');   expect(document.documentElement.dataset.theme).toBe('dark');
  mockPrefersColorScheme('light'); applyTheme('system');
  expect(document.documentElement.dataset.theme).toBe('light');
});
```

- [ ] **Step 3: Run and see them fail.** Run: `npm --prefix ui test`

- [ ] **Step 4: Build `StartScreen` and wire the theme**

`StartScreen` is Owlbum's `EmptyState` (heading `appText.startHeading`, sentence `appText.startHint`) on `--bg`, plus a `Segmented` control for the theme in the top bar. `App` renders `StartScreen`. `src-tauri` uses `theme.rs` to set the window theme and background before the page draws.

- [ ] **Step 5: Run the gate.** Run: `bash scripts/check.sh`. Expected: exit 0, including the copied control tests, `literals.test.ts` and `tokens.test.ts`.

- [ ] **Step 6: Look at it.** Run the app; compare the start screen side by side with Owlbum's empty state in dark, light and Same as Windows.

- [ ] **Step 7: Commit**

---

### Task 3: The print facts

Research, written down with sources. No code. Later tasks take their numbers from this file.

**Files:**
- Create: `docs/print-facts.md`

**Interfaces:**
- Produces: `docs/print-facts.md` with the sections below. Tasks 4, 7 and 8 read it.

- [ ] **Step 1: Re-check Blurb's numbers for Large Square 12 × 12** against Blurb's size calculator (`https://www.blurb.com/make/pdf_to_book/booksize_calculator`) and its PDF to Book specification page. Record, each with URL and today's date: the PDF page size, trim, bleed edges, safe inset, both fold-inset figures, minimum and maximum pages per paper, and for ImageWrap the cover PDF size, trim and wrap at spines 33 pt and 41 pt. The design's section 10 has the values to confirm; write down any that differ.

- [ ] **Step 2: Find the exact spine steps.** For each paper group (Standard; Premium Lustre and Premium Matte; Mohawk Eggshell and proPhoto Pearl) find, by bisection on even page counts through the calculator, every page count where the ImageWrap spine width changes, from 20 pages to the paper's maximum. About 100 lookups; wait a second between them. Record a table: paper group, first page count, last page count, spine in points. If the two papers in a group ever differ, split the group.

- [ ] **Step 3: PDF/X-3:2002.** From the standard's published summaries (ISO 15930-3; cite the sources used), list what a conforming file must and must not contain: PDF version, encryption, transparency, the output intent entries, which page boxes are required and how they must nest, the `Trapped` and title entries, the file identifier, font embedding, allowed colour spaces. Mark each line "confirmed" or "from one source".

- [ ] **Step 4: Blurb's ICC profile.** Find the licence or terms for `https://www.blurb.com/downloads/Blurb_ICC_Profile.icc`. Write one line: "may be shipped inside Tidings" or "the person must download it", with the source. Do not commit the profile file in this task.

- [ ] **Step 5: Drags in Tauri 2.** Read how Owlbum sets `dragDropEnabled` in `src-tauri/tauri.conf.json` and how its tile drags and its folder drop are built, and Tauri 2's documentation for the drag-drop event. Write down whether a file drop from outside can report the position it was dropped at while HTML drags inside the window still work, on Windows and on Linux, and which approach the editor plan should use. This is not built in this plan.

- [ ] **Step 6: Commit**

If steps 1 or 3 contradict the design in a way that changes the export (a different page size, or sRGB photos not allowed in PDF/X-3), stop and tell the owner before going on.

---

### Task 4: Blurb geometry

**Files:**
- Create: `ui/src/book/blurb.ts`, `ui/src/book/blurbSpine.ts`, `ui/src/book/blurb.test.ts`

**Interfaces:**
- Consumes: the numbers in `docs/print-facts.md`.
- Produces (all lengths in points):

```ts
export type Paper = 'standard' | 'premium-lustre' | 'premium-matte' | 'mohawk-eggshell' | 'prophoto-pearl';
export interface Rect { x: number; y: number; w: number; h: number }
export const BLURB_12: { trim: 846; pageW: 855; pageH: 864; bleed: 9; safe: 18; fold: 36 /* was 45; see docs/print-facts.md */;
                         minPages: 20; coverWrap: 22; coverBoardW: 858; coverTrimH: 874 };
export function maxPages(paper: Paper): number;            // 440 standard, 240 the others
export function pageSide(pageNumber: number): 'left' | 'right';   // page 1 is right
export function pageTrimBox(pageNumber: number): Rect;     // inside the 855 × 864 PDF page
export function pageCountProblem(paper: Paper, pages: number): 'odd' | 'too-few' | 'too-many' | null;
export function spinePt(paper: Paper, pages: number): number;     // from blurbSpine.ts
export const SPINE_TABLE_DATE: string;                     // ISO date the table was taken
export function coverSize(spine: number): { w: number; h: number };
export function coverPanels(spine: number): { back: Rect; spine: Rect; front: Rect };  // trim areas
```

- [ ] **Step 1: Write the failing tests**

```ts
it('puts the trim against the binding edge', () => {
  expect(pageSide(1)).toBe('right');
  expect(pageTrimBox(1)).toEqual({ x: 0, y: 9, w: 846, h: 846 });   // binding on the left
  expect(pageTrimBox(2)).toEqual({ x: 9, y: 9, w: 846, h: 846 });   // binding on the right
});
it('knows the page limits', () => {
  expect(pageCountProblem('standard', 21)).toBe('odd');
  expect(pageCountProblem('standard', 18)).toBe('too-few');
  expect(pageCountProblem('standard', 440)).toBeNull();
  expect(pageCountProblem('premium-lustre', 242)).toBe('too-many');
});
it('sizes the ImageWrap cover around the spine', () => {
  expect(coverSize(33)).toEqual({ w: 1793, h: 918 });
  const p = coverPanels(33);
  expect(p.back).toEqual({ x: 22, y: 22, w: 858, h: 874 });
  expect(p.spine).toEqual({ x: 880, y: 22, w: 33, h: 874 });
  expect(p.front).toEqual({ x: 913, y: 22, w: 858, h: 874 });
});
it('reads the spine from the table', () => {
  expect(spinePt('standard', 20)).toBe(33);
  expect(spinePt('standard', 100)).toBe(41);
  // add one assertion on each side of every step recorded in docs/print-facts.md
});
```
If Task 3 found different numbers, use Task 3's numbers here and in `BLURB_12`.

- [ ] **Step 2: Run and see them fail.** Run: `npm --prefix ui test -- blurb`
- [ ] **Step 3: Implement the functions above.** `blurbSpine.ts` holds the table from Task 3 as data and `SPINE_TABLE_DATE`.
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit**

---

### Task 5: The print list and photo preparation (Rust)

**Files:**
- Create: `crates/tidings-core/src/error.rs`, `print/mod.rs`, `print/model.rs`, `print/photo.rs`, `fixtures.rs`
- Create: `scripts/bindings.sh`, `ui/src/api/bindings/` (generated), a Rust test that fails when the bindings are stale (as Owlbum's does)

**Interfaces:**
- Produces:

```rust
// print/model.rs — all derive Serialize, Deserialize, TS, Clone, Debug, PartialEq
pub struct RectPt { pub x: f64, pub y: f64, pub w: f64, pub h: f64 }
pub struct CropFrac { pub x: f64, pub y: f64, pub w: f64, pub h: f64 }   // fractions 0..1 of the upright photo
pub enum Color { Srgb { r: u8, g: u8, b: u8 }, BlackInk, RichBlack }
pub enum Align { Left, Centre, Right }
pub struct FontKey { pub family: String, pub bold: bool }
pub enum PrintItem {
    Fill { rect: RectPt, color: Color },
    Photo { path: String, crop: CropFrac, rect: RectPt },
    TextLine { text: String, font: FontKey, size: f64, color: Color, x: f64, baseline: f64, align: Align },
}
pub struct PrintPage { pub width: f64, pub height: f64, pub trim: RectPt, pub items: Vec<PrintItem> }
pub struct PrintJob { pub title: String, pub pages: Vec<PrintPage> }

/// The part of a placed photo that falls on the page, with the crop narrowed to match.
/// None when the photo is entirely off the page.
pub fn visible_part(rect: &RectPt, crop: &CropFrac, page_w: f64, page_h: f64) -> Option<(RectPt, CropFrac)>;

// print/photo.rs
pub struct PreparedPhoto { pub jpeg: Vec<u8>, pub width_px: u32, pub height_px: u32 }
pub fn prepare_photo(path: &Path, crop: &CropFrac, printed_w_pt: f64, printed_h_pt: f64) -> Result<PreparedPhoto, PrintError>;

// error.rs
pub enum PrintError {
    PhotoMissing { path: String },
    PhotoUnreadable { path: String, reason: String },
    FontMissing { family: String, bold: bool },
    MissingGlyph { ch: char, family: String, page: usize },
    Write { path: String, reason: String },
    Cancelled,
    Verify { reason: String },
}

// fixtures.rs
/// Writes `count` JPEGs (mixed landscape, portrait and one 3:1 panorama, each with its number drawn large) into `dir`.
pub fn write_test_photos(dir: &Path, count: usize) -> std::io::Result<Vec<PathBuf>>;
```

`prepare_photo` rules: open the file; apply the EXIF orientation; convert to sRGB when the file carries another profile; cut the crop; resample **down** so the result is at most 300 pixels per printed inch (`ceil(pt / 72 * 300)` each way), never up; flatten transparency onto white; encode a JPEG at quality 92 with 4:4:4 chroma. Take the decode, orientation and colour-conversion code from Owlbum's `crates/owlbum-core` where it fits, leaving out RAW.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn a_photo_inside_the_page_is_unchanged() {
    let r = RectPt { x: 10.0, y: 10.0, w: 100.0, h: 50.0 };
    let c = CropFrac { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
    assert_eq!(visible_part(&r, &c, 855.0, 864.0), Some((r.clone(), c.clone())));
}
#[test] fn a_photo_crossing_the_right_edge_keeps_its_left_part() {
    // 200 pt wide, half of it past the right edge of an 855 pt page
    let r = RectPt { x: 755.0, y: 0.0, w: 200.0, h: 100.0 };
    let c = CropFrac { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
    let (vr, vc) = visible_part(&r, &c, 855.0, 864.0).unwrap();
    assert_eq!(vr, RectPt { x: 755.0, y: 0.0, w: 100.0, h: 100.0 });
    assert_eq!(vc, CropFrac { x: 0.0, y: 0.0, w: 0.5, h: 1.0 });
}
#[test] fn a_photo_off_the_page_is_none() { /* x = 900 → None */ }

#[test] fn resamples_down_to_300_dpi() {
    // 3000 × 3000 px source printed at 144 × 144 pt (2 in) → 600 × 600 px
}
#[test] fn never_enlarges() {
    // 300 × 300 px source printed at 144 × 144 pt → stays 300 × 300 px   (Review Focus 2)
}
#[test] fn applies_exif_orientation() {
    // a 400 × 200 px JPEG tagged orientation 6 → prepared image is taller than wide   (Review Focus 1)
}
#[test] fn converts_display_p3_to_srgb() {
    // a JPEG with a Display P3 profile and a pure P3 red patch → the output pixel is not (255,0,0)-identical
    // to the raw value, and the output carries no P3 profile                          (Review Focus 1)
}
#[test] fn a_missing_file_is_photo_missing() { /* Err(PrintError::PhotoMissing { .. }) */ }
#[test] fn a_text_file_named_jpg_is_photo_unreadable() { /* Err(PrintError::PhotoUnreadable { .. }) */ }
#[test] fn fixtures_include_a_panorama() { /* write_test_photos(dir, 24): 24 files, one with width ≥ 3 × height */ }
```

- [ ] **Step 2: Run and see them fail.** Run: `cargo test -p tidings-core print::`
- [ ] **Step 3: Implement** the types, `visible_part`, `prepare_photo`, `write_test_photos`, and `scripts/bindings.sh` (ts-rs export into `ui/src/api/bindings/`).
- [ ] **Step 4: Run and see them pass**, then run `bash scripts/bindings.sh` and commit the generated files.
- [ ] **Step 5: Commit**

---

### Task 6: Fonts and text lines (Rust)

**Files:**
- Create: `resources/fonts/Inter-Regular.ttf`, `resources/fonts/Inter-Bold.ttf`, `notices/fonts-ofl.txt`
- Create: `crates/tidings-core/src/print/text.rs`

The book's text uses static font files, the same files for the window and for Rust, so the PDF matches the screen. (The interface keeps Owlbum's variable Inter.) Take the two files from Inter's official release (`https://github.com/rsms/inter/releases`); **ask the owner before downloading**, naming the file, source and size. Source Serif 4 and Caveat are added by the editor plan.

**Interfaces:**
- Consumes: `FontKey`, `Align`, `PrintError` from Task 5.
- Produces:

```rust
pub struct FontSet { /* private */ }
impl FontSet {
    pub fn load(dir: &Path) -> Result<FontSet, PrintError>;          // reads <Family>-Regular.ttf and <Family>-Bold.ttf
    pub fn shape_line(&self, font: &FontKey, text: &str, size: f64) -> Result<ShapedLine, PrintError>;
}
pub struct ShapedGlyph { pub id: u16, pub advance: f64, pub x_offset: f64, pub y_offset: f64 }  // points
pub struct ShapedLine { pub glyphs: Vec<ShapedGlyph>, pub width: f64 }
/// Where the line starts, given the anchor the window sent.
pub fn line_start_x(anchor_x: f64, width: f64, align: &Align) -> f64;
```

Shape with `rustybuzz` (kerning and ligatures on, as a browser does by default). A character with no glyph in the font is an error, not a blank box; `shape_line` reports it with page 0 and `write_pdf` fills in the page.

- [ ] **Step 1: Write the failing tests**

```rust
#[test] fn shapes_a_word() {
    let f = FontSet::load(fonts_dir()).unwrap();
    let l = f.shape_line(&inter(false), "Japan", 24.0).unwrap();
    assert_eq!(l.glyphs.len(), 5);
    assert!(l.width > 40.0 && l.width < 90.0);
}
#[test] fn bold_is_wider_than_regular() { /* same text, bold width > regular width */ }
#[test] fn kerning_is_applied() { /* width("AV") < width("A") + width("V") */ }
#[test] fn an_emoji_is_a_missing_glyph() {                       // Review Focus 3
    let e = FontSet::load(fonts_dir()).unwrap().shape_line(&inter(false), "Hi 😀", 12.0).unwrap_err();
    assert!(matches!(e, PrintError::MissingGlyph { ch: '😀', .. }));
}
#[test] fn an_unknown_family_is_font_missing() { /* family "Nope" → PrintError::FontMissing */ }
#[test] fn alignment_moves_the_start() {
    assert_eq!(line_start_x(100.0, 40.0, &Align::Left), 100.0);
    assert_eq!(line_start_x(100.0, 40.0, &Align::Centre), 80.0);
    assert_eq!(line_start_x(100.0, 40.0, &Align::Right), 60.0);
}
```

- [ ] **Step 2: Run and see them fail.** Run: `cargo test -p tidings-core print::text`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Commit** (fonts, notice and code)

---

### Task 7: Writing and checking the PDF (Rust)

**Files:**
- Create: `crates/tidings-core/src/print/pdf.rs`, `crates/tidings-core/src/print/verify.rs`

**Interfaces:**
- Consumes: everything from Tasks 5 and 6; the PDF/X-3 list in `docs/print-facts.md`.
- Produces:

```rust
pub struct OutputIntent { pub icc: Vec<u8>, pub condition: String }   // the printer's profile and its name
pub enum Flow { Continue, Cancel }
/// Writes the job to `out`. Calls `progress(pages_done, pages_total)` after each page.
pub fn write_pdf(job: &PrintJob, fonts: &FontSet, intent: &OutputIntent, out: &Path,
                 progress: &mut dyn FnMut(usize, usize) -> Flow) -> Result<(), PrintError>;
/// Re-opens `path` and checks it against the job: page count, each page's size and trim box (to 0.05 pt).
pub fn verify_pdf(path: &Path, job: &PrintJob) -> Result<(), PrintError>;
```

Rules for `write_pdf`:
- Write with `pdf-writer`, following every "must" and "must not" in `docs/print-facts.md`. As the design expects: one PDF page per `PrintPage`; `MediaBox` = the page size; `TrimBox` = `page.trim` (converted to PDF's bottom-left origin); `BleedBox` = `MediaBox`; the output intent with the ICC profile; a title; `Trapped`; a file identifier; no transparency; no encryption.
- Photos: `visible_part` first, then `prepare_photo` for what is left, embedded as a JPEG in an ICC-based sRGB colour space. A photo used on two pages is prepared for each page separately.
- Text: shape each line, place it at `line_start_x`, embed each font once as a subset of the glyphs used (`subsetter`), with a `ToUnicode` map so text can be searched.
- Colours: `Srgb` in the ICC-based sRGB space; `BlackInk` as CMYK 0, 0, 0, 1; `RichBlack` as CMYK 0.6, 0.5, 0.5, 1.
- Items are drawn in list order, later on top.
- Write to `<out>.part`, then rename over `out`. On any error or `Flow::Cancel`, delete the `.part` file and leave an existing `out` untouched.
- `MissingGlyph` errors carry the 1-based page number.

- [ ] **Step 1: Write the failing tests** (read the output back with `lopdf`)

```rust
fn two_page_job(dir: &Path) -> PrintJob { /* page 1: 855 × 864, trim (0,9,846,846), a Fill, a Photo from
    write_test_photos, a TextLine "Page one"; page 2: trim (9,9,846,846), the same photo crossing the left edge */ }

#[test] fn writes_one_pdf_page_per_print_page() { /* 2 pages */ }
#[test] fn media_and_trim_boxes_match_the_job() {
    // page 1: MediaBox [0 0 855 864], TrimBox [0 9 846 855]; page 2: TrimBox [9 9 855 855]
}
#[test] fn has_the_output_intent_and_pdfx_marks() { /* OutputIntents with the ICC stream; the PDF/X version key */ }
#[test] fn embeds_the_font_as_a_subset() { /* one font, a font file stream, smaller than Inter-Regular.ttf */ }
#[test] fn embeds_photos_as_jpeg() { /* image XObjects with the DCTDecode filter */ }
#[test] fn has_no_transparency_and_no_encryption() { /* no SMask, no ExtGState CA/ca below 1, no Encrypt */ }
#[test] fn verify_accepts_what_write_made() { /* verify_pdf(out, &job) is Ok */ }
#[test] fn verify_rejects_a_wrong_trim() { /* change job.pages[0].trim.x to 5 → Err(PrintError::Verify { .. }) */ }
#[test] fn reports_progress_for_each_page() { /* calls: (1,2), (2,2) */ }
#[test] fn cancel_leaves_no_file() {                                   // Review Focus 4
    // progress returns Cancel after page 1 → Err(Cancelled); neither out nor out.part exists
}
#[test] fn cancel_keeps_an_existing_file() { /* out existed with bytes "old" → still "old" */ }
#[test] fn an_unwritable_folder_is_a_write_error() {                   // Review Focus 4
    // out in a folder that does not exist → Err(PrintError::Write { .. })
}
#[test] fn a_vanished_photo_stops_the_export() {                       // Review Focus 5
    // delete the photo before writing → Err(PhotoMissing { path }); no out, no out.part
}
#[test] fn a_missing_glyph_names_the_page() {                          // Review Focus 3
    // an emoji on page 2 → Err(MissingGlyph { page: 2, .. }); no out
}
```
Use a small test ICC profile generated in the test (or sRGB's) as the output intent; the tests don't need Blurb's.

- [ ] **Step 2: Run and see them fail.** Run: `cargo test -p tidings-core print::pdf print::verify`
- [ ] **Step 3: Implement `write_pdf` and `verify_pdf`.**
- [ ] **Step 4: Run and see them pass.**
- [ ] **Step 5: Open one output by eye** in a PDF viewer: the photo is sharp, the text is in Inter, the second page shows the half photo against its left edge.
- [ ] **Step 6: Commit**

---

### Task 8: The export command and the test book

**Files:**
- Create: `src-tauri/src/commands.rs`, `ui/src/api/tauri.ts`, `ui/src/book/testBook.ts`, `ui/src/book/testBook.test.ts`, `ui/src/app/TestBookDialog.tsx`, `ui/src/app/TestBookDialog.test.tsx`, `ui/src/text/export.ts`
- Modify: `src-tauri/src/lib.rs`, `ui/src/app/StartScreen.tsx`, `README.md`, `CHANGELOG.md`

**Interfaces:**
- Consumes: `write_pdf`, `verify_pdf`, `write_test_photos`, `FontSet`, `OutputIntent`; `BLURB_12`, `pageTrimBox`, `coverSize`, `coverPanels`, `spinePt`; the generated `PrintJob` type.
- Produces:

```rust
// src-tauri commands
#[tauri::command] async fn export_pdf(app: AppHandle, job: PrintJob, out_path: String, icc_path: String) -> Result<(), ExportProblem>;
#[tauri::command] fn export_cancel();
#[tauri::command] async fn make_test_photos(count: usize) -> Result<Vec<String>, ExportProblem>;  // into the data folder
// event "export-progress": { done: usize, total: usize }
pub struct ExportProblem { pub kind: String, pub detail: String }   // kind mirrors PrintError's variant name
```
```ts
// ui/src/book/testBook.ts
export function testBookPages(photos: string[]): PrintJob;   // 20 pages
export function testBookCover(photos: string[]): PrintJob;   // 1 page
// ui/src/text/export.ts
export function exportProblemSentence(p: ExportProblem): string;
```

The test book, so that it exercises what Blurb checks:
- **Pages 1 to 20**, each 855 × 864 with `pageTrimBox(n)`. Page 1: white paper, the title "Tidings test book" in Inter Bold 36 centred, and "Page 1" in Inter Regular 10 inside the safe line. Pages 2 and 3: one panorama across the fold, edge to edge with bleed (each page carries its half; the photo's rectangle is given in full on both pages and Rust keeps the visible part). Pages 4 to 19 alternate: a full-bleed photo; four photos in a 2 × 2 grid inside the safe line with a caption line under each; a black page (`RichBlack` fill to the bleed) with one centred photo. Page 20: a `BlackInk` line of text on white. Every page has its number in Inter Regular 10, 18 pt inside the trim.
- **Cover:** `coverSize(spinePt('standard', 20))`, trim from `coverPanels`. One photo across the whole sheet, out to the wrap edge. On the front panel, a white band (a `Fill`) with the title "Tidings test book" in Inter Bold 36, `BlackInk`, centred, inside the cover's 18 pt safe inset. No spine text (33 pt is too narrow). On the back panel, one line of white text, "Made with Tidings", in Inter Regular 12.
- The dialog (opened from a **Write the Blurb test book…** button on the start screen) asks for a folder and for Blurb's profile file if Task 3 found it can't be shipped (otherwise it uses the bundled one), shows Owlbum's `ProgressBar` ("Writing page 12 of 20") with **Cancel**, and ends with a success toast ("Wrote 2 files to <folder>") or an error banner with `exportProblemSentence`.

Sentences (`ui/src/text/export.ts`), exact:
- `PhotoMissing`: "Couldn't write the PDF: the photo <name> is not there any more."
- `PhotoUnreadable`: "Couldn't write the PDF: the photo <name> can't be read (<reason>)."
- `MissingGlyph`: "Couldn't write the PDF: the font <family> has no character “<ch>”, used on page <page>."
- `FontMissing`: "Couldn't write the PDF: the font <family> is not installed with Tidings."
- `Write`: "Couldn't write <name>: <reason>."
- `Verify`: "The PDF was written but didn't pass Tidings' own check: <reason>."
- `Cancelled`: no banner; a toast "Export cancelled".

- [ ] **Step 1: Write the failing tests**

```ts
it('makes 20 pages of the right size with the trim on the binding side', () => {
  const job = testBookPages(photos(24));
  expect(job.pages).toHaveLength(20);
  expect(job.pages.every(p => p.width === 855 && p.height === 864)).toBe(true);
  expect(job.pages[0].trim).toEqual({ x: 0, y: 9, w: 846, h: 846 });
  expect(job.pages[1].trim).toEqual({ x: 9, y: 9, w: 846, h: 846 });
});
it('runs the panorama across pages 2 and 3', () => {
  const [p2, p3] = [testBookPages(photos(24)).pages[1], testBookPages(photos(24)).pages[2]];
  const a = p2.items.find(isPhoto)!, b = p3.items.find(isPhoto)!;
  expect(a.path).toBe(b.path);
  expect(a.rect.x + a.rect.w).toBeGreaterThan(855);   // runs off page 2's binding edge
  expect(b.rect.x).toBeLessThan(0);                   // and onto page 3 from its binding edge
});
it('sizes the cover from the spine', () => {
  const c = testBookCover(photos(24)).pages[0];
  expect([c.width, c.height]).toEqual([1793, 918]);
  expect(c.trim).toEqual({ x: 22, y: 22, w: 1749, h: 874 });
});
it('says what went wrong in a sentence', () => {
  expect(exportProblemSentence({ kind: 'MissingGlyph', detail: JSON.stringify({ ch: '😀', family: 'Inter', page: 3 }) }))
    .toBe('Couldn\'t write the PDF: the font Inter has no character “😀”, used on page 3.');
});
```
`TestBookDialog.test.tsx` (against a fake `api/tauri`): shows "Writing page 12 of 20" when a progress event arrives; **Cancel** calls `export_cancel`; a `Write` problem shows the banner sentence; no serious axe findings.

A Rust test in `src-tauri/tests/export.rs`, calling the function behind `export_pdf`: given a two-page job and a temp folder, the file exists and `verify_pdf` passes; given a job whose photo was deleted, the result is `ExportProblem { kind: "PhotoMissing", .. }` and no file exists.

- [ ] **Step 2: Run and see them fail.** Run: `npm --prefix ui test` and `cargo test -p tidings`
- [ ] **Step 3: Implement** the commands, `testBook.ts`, the dialog and the sentences. `export_pdf` runs on a blocking thread, emits `export-progress`, calls `verify_pdf` after `write_pdf`, and loads fonts from the app's resource folder.
- [ ] **Step 4: Run the gate.** Run: `bash scripts/check.sh`. Expected: exit 0.
- [ ] **Step 5: Make the real files.** Run the app, click **Write the Blurb test book…**, and write the two PDFs. Open both. Check by eye: page sizes in the viewer's document properties (11.875 × 12 in; cover 24.9 × 12.75 in), fonts listed as embedded subsets, the panorama meets at the fold.
- [ ] **Step 6: Update `README.md`** (what Tidings is, how to run and check it) **and `CHANGELOG.md`**. Commit.
- [ ] **Step 7: Hand over to the owner.** Tell the owner where the two PDFs are and ask them to upload both at Blurb's PDF uploader (`https://www.blurb.com/pdf_uploader_frontend/index.html`), choosing Large Square, ImageWrap and Standard paper, and to report exactly what Blurb's check says. Record the outcome in `docs/print-facts.md`. **This plan is done only when Blurb accepts the files**; anything Blurb rejects is fixed here before the next plan starts.

---

## What comes next

Separate plans, written after the Blurb upload passes, in the design's order: the book file and photos in; the spread editor; the draft; the cover; checks and Preview; installers and the updater.
