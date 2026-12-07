# Spread Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can lay out a book spread by spread (layouts, drag and drop, crop, text, paper colour, borders) and export it as Blurb PDFs or a plain PDF.

**Architecture:** Everything about the book is pure TypeScript in `ui/src/book/` (layouts, edit operations, snapping, text line breaking, the print list builder), tested without a DOM. React components in `ui/src/editor/` draw a spread from the model with absolutely positioned elements scaled by one zoom factor, and turn pointer and key events into edit operations on the store. Text is broken into lines once, by `textLayout.ts`, and both the screen and the print list use those same lines.

**Tech Stack:** As before. New: the book fonts Source Serif 4 and Caveat as static TTFs, `tauri-plugin-opener` (Owlbum's version).

**Spec:** [docs/design.md](../design.md) sections 6, 9, 10 and 17 (section 17 wins). Facts: [docs/print-facts.md](../print-facts.md).

## Global Constraints

- All earlier Global Constraints apply (commit identity, no push, Owlbum read-only, no photo-tool code, tokens only, text in `ui/src/text/`, the gate `scripts/check.sh`, only `ui/src/api/` imports Tauri).
- `ui/src/book/` has no React, DOM or Tauri imports.
- Spread space: points; origin at the top-left of the left page's trim; the fold at x = 846; the right page's trim ends at x = 1692; y from 0 to 846; bleed is 9 pt beyond the top, bottom and the two outside edges. The first spread has only a right page (x from 846), the last only a left page.
- Every edit is one `useBook.change(label, fn)` call, so it is one undo step; a drag commits once, on release.
- Any change a person makes on a page sets that spread's `editedByHand`.
- No rotation of frames. Text boxes are plain text with one style for the whole box.
- New tokens (both themes, contrast-tested, none reusing amber or blue for a new meaning): `--paper-edge`, `--guide-trim`, `--guide-safe`, `--guide-fold`, `--guide-bleed-shade`, `--guide-snap` (a pink), `--drop-target`.
- Page states carry words or an icon as well as colour: **Missing**, **Low resolution**, **Locked**, **Empty**.
- Built for 1,000 photos and 240 pages: only the spread on screen and its two neighbours are drawn at full detail.

## Review Focus

1. **A frame dragged or resized off the page or to nothing:** it is kept at least 18 pt in each direction and at least 18 pt of it stays on the spread. Task 2.
2. **Applying a layout with fewer frames than the page has photos:** the extra photos go to Not placed, with a toast saying how many; nothing is lost and undo brings them back. Task 1 and Task 7.
3. **A photo placed in a frame it is too small for:** the frame shows **Low resolution** with its printed DPI, and it still places. Task 5 and Task 7.
4. **Typing a character the font lacks** (an emoji): the text box is marked with a warning naming the character, as it is typed. Task 3 and Task 6.
5. **Exporting when Blurb's colour profile hasn't been chosen, or the file moved:** the export dialog asks for it and explains where to get it; nothing is written until it is given. Task 8.

## File Structure

```
ui/src/book/layouts.ts      built-in gallery, applyLayout, shuffleLayout, layoutFromPage
ui/src/book/edit.ts         every edit operation on a Book draft
ui/src/book/snap.ts         snapping while moving and resizing
ui/src/book/textLayout.ts   line breaking and line placement
ui/src/book/printList.ts    Book → PrintJob (pages, cover, plain)
ui/src/book/dpi.ts          printed resolution of a frame
ui/src/editor/SpreadView.tsx, FrameView.tsx, TextView.tsx, Guides.tsx, PageStrip.tsx, Stage.tsx
ui/src/editor/pointer.ts    drag state machine
ui/src/editor/SidePanel.tsx, BookPanel.tsx, PagePanel.tsx, PhotoPanel.tsx, TextPanel.tsx, LayoutGallery.tsx
ui/src/editor/ExportDialog.tsx
ui/src/text/editor.ts, export.ts (extend)
crates/tidings-core/src/layouts_store.rs   saved layouts in the data folder
resources/fonts/SourceSerif4-*.ttf, Caveat-*.ttf
```

---

### Task 1: Layouts

**Files:** Create `ui/src/book/layouts.ts`, `layouts.test.ts`; modify `ui/src/book/model.ts` (add `captionSpace: number` to `Frame`, default 0); create `crates/tidings-core/src/layouts_store.rs` and commands `layouts_list() -> Vec<String /* json */>`, `layouts_save(id, json)`, `layouts_delete(id)` (files `<data>/layouts/<id>.json`), with the api and fake extended.

**Interfaces — Produces:**
```ts
export interface FracRect { x: number; y: number; w: number; h: number }   // fractions of the layout's box
export interface LayoutText { rect: FracRect; role: 'footer' | 'heading' | 'column' }
export interface LayoutDef { id: string; name: string; scope: 'page' | 'spread'; bleed: boolean;   // bleed: the box is the page out to the bleed edge; otherwise the trim inset by the book's margin
                             frames: FracRect[]; captions: boolean; texts: LayoutText[]; builtIn: boolean }
export const BUILT_IN_LAYOUTS: LayoutDef[];
export function layoutBox(side: 'left' | 'right' | 'spread', def: LayoutDef, settings: BookSettings, onlyPage: 'left' | 'right' | null): Rect;
export function applyLayout(spread: Spread, side: 'left' | 'right' | 'spread', def: LayoutDef, settings: BookSettings): { unplaced: string[] };   // mutates the draft spread
export function layoutsFor(count: number, scope: 'page' | 'spread', all: LayoutDef[]): LayoutDef[];   // those with exactly `count` frames
export function shuffleLayout(spread: Spread, side, all: LayoutDef[], settings: BookSettings): LayoutDef | null;   // next layout with the same frame count, cycling
export function layoutFromPage(spread: Spread, side, name: string, settings: BookSettings): LayoutDef;   // the inverse of applyLayout
```
- A grid helper builds most layouts: `cols × rows` equal cells separated by the book's `gap` (so the gap is applied when the layout is turned into frames, not baked into the fractions), with an optional footer strip (one line, `captionStyle.size × 1.6` tall) and optional per-frame caption space.
- **The gallery** (ids are fixed; these recreate the owner's saved layouts, section 17):

| id | Frames | Notes |
|---|---|---|
| `large` | 1 | one photo filling the box |
| `full-page` | 1 | bleed |
| `side-by-side` | 2 | two tall columns |
| `three` | 3 | one wide on top, two below |
| `grid-2x2` | 4 | |
| `mixed-2x2-text` | 4 | row 1: two-thirds + one-third; row 2: one-third + two-thirds; footer |
| `five` | 5 | two on top, three below |
| `grid-2x3` | 6 | 2 columns × 3 rows |
| `grid-3x2-text` | 6 | 3 columns × 2 rows; footer |
| `seven` | 7 | three on top, four below |
| `eight` | 8 | 2 columns × 4 rows |
| `grid-5x5-text` | 25 | footer |
| `captions-5x4` | 20 | 5 columns × 4 rows, caption space under each photo, footer |
| `grid-9x9-text` | 81 | footer |
| `text-two-columns` | 0 | a heading across the top and two text columns |
| `spread-full` | 1 | spread, bleed |
| `spread-4x4` | 32 | spread: a 4 × 4 grid on each page |
| `spread-full-with-four` | 5 | spread, bleed: one photo across the spread, a 2 × 2 grid on the left page on top of it |

- `applyLayout` on a page side replaces that side's frames and layout texts: the photos that were on that side (frames whose centre is on that side), in reading order (top to bottom, then left to right), fill the new frames in order with crops reset to cover-fit; captions travel with their photos; `footer`/`heading`/`column` text boxes keep their text when the new layout has the same role; frames left over stay empty; photos left over are returned in `unplaced`. It sets `layoutId` and leaves `editedByHand` to the caller.

- [ ] **Step 1: Failing tests** — every built-in layout: frames lie inside 0..1, none overlap (except `spread-full-with-four`'s background), ids are unique, the frame count matches the table; `applyLayout` of `grid-2x2` on a right page with margin 36 and gap 9 yields four frames each `(846 − 72 − 9) / 2 = 382.5` wide, the first at x = 846 + 36; applying a 4-frame layout to a page holding 6 photos returns 2 `unplaced` and keeps the first 4 in reading order (Review Focus 2); applying to a page with 2 photos leaves 2 empty frames; a caption follows its photo into the new frame; `full-page` on a left page spans x from −9 to 846 and y from −9 to 855; `spread-full` spans −9 to 1701; `shuffleLayout` from `grid-2x3` gives `grid-3x2-text` and cycles back; `layoutFromPage(applyLayout(def))` gives the same fractions as `def` within 1e-6; Rust: save, list and delete a layout file round-trips and ignores a non-JSON file in the folder.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 2: Edit operations and snapping

**Files:** Create `ui/src/book/edit.ts`, `edit.test.ts`, `snap.ts`, `snap.test.ts`, `dpi.ts`, `dpi.test.ts`.

**Interfaces — Produces** (each mutates a `Book` draft and sets `editedByHand` on the spreads it touches unless noted):
```ts
export function coverCrop(photoW: number, photoH: number, frameW: number, frameH: number): Crop;   // centred, fills the frame
export function placePhoto(book, frameId, photo: { id; width; height }): void;
export function swapPhotos(book, frameA, frameB): void;                                // crops reset to cover-fit; captions travel
export function insertPhoto(book, spreadId, side, index, photo): { pushedOut: string | null };   // shifts later photos along; the last one falls out when every frame is full
export function clearFrame(book, frameId): void;                                        // photo leaves, frame stays
export function removePhotoEverywhere(book, photoId): void;
export function addFrame(book, spreadId, rect: Rect, photo | null): string;
export function addTextBox(book, spreadId, rect: Rect): string;
export function moveItems(book, ids: string[], dx: number, dy: number): void;
export function resizeItem(book, id, handle: 'n'|'s'|'e'|'w'|'ne'|'nw'|'se'|'sw', dx, dy): void;   // min 18 × 18; the crop is re-fitted to cover
export function deleteItems(book, ids: string[]): void;
export function setCrop(book, frameId, crop: Crop): void;                               // clamped so the photo always covers the frame
export function panZoomCrop(crop: Crop, photoAspect: number, frameAspect: number, pan: { dx: number; dy: number }, zoomBy: number): Crop;
export function setCaption(book, frameId, text): void;   setText(book, textId, text): void;   setTextStyle(book, textId, patch): void;
export function setPagePaper(book, spreadId, side, color: Color | null): void;
export function setFrameBorder(book, frameId, on: boolean | null): void;
export function setLocked(book, spreadId, locked: boolean): void;                       // does not set editedByHand
export function addSpread(book, afterIndex): string;   duplicateSpread(book, index): string;   deleteSpread(book, index): { freed: string[] };   moveSpread(book, from, to): void;
export function tidyPage(book, spreadId, side, all: LayoutDef[]): void;                 // picks the first layout whose frame count equals the photos on that side
export function keepOnSpread(rect: Rect, spreadBounds: Rect): Rect;                     // at least 18 pt stays inside
// snap.ts
export interface SnapLine { axis: 'x' | 'y'; at: number; from: number; to: number }
export function snapMove(moving: Rect, others: Rect[], guides: { xs: number[]; ys: number[] }, tolerance: number): { dx: number; dy: number; lines: SnapLine[] };
export function snapResize(rect: Rect, handle, others: Rect[], guides, tolerance: number): { rect: Rect; lines: SnapLine[] };
export function pageGuides(spreadIndex: number, book: Book): { xs: number[]; ys: number[] };   // trim edges, margins, page centres, the fold
// dpi.ts
export function printedDpi(photo: { width; height }, crop: Crop, frame: Rect): number;   // the lower of the two axes
export const LOW_DPI_WARN = 150; export const LOW_DPI_ERROR = 100;
```
The first and last spreads cannot be deleted or moved, and spreads cannot move before the first or after the last. `deleteSpread` refuses when the book would drop below 20 pages.

- [ ] **Step 1: Failing tests** — `coverCrop(4000,3000,100,100)` is `{x:0.125,y:0,w:0.75,h:1}`; `setCrop` with a crop wider than the photo is clamped inside 0..1 and keeps the frame's aspect; `swapPhotos` exchanges photos and captions and resets crops; `insertPhoto` at index 1 of a full 4-frame page shifts photos and returns the fourth as `pushedOut`, and with an empty frame later nothing falls out; `resizeItem` never goes below 18 × 18 and dragging the `w` handle moves x and w together; `keepOnSpread` pulls a rect dragged far off back so 18 pt overlaps (Review Focus 1); every editing function sets `editedByHand`, `setLocked` does not; `deleteSpread` on a 20-page book throws; `deleteSpread` returns the freed photo ids; `moveSpread(0, 3)` throws; `tidyPage` on a side with 3 photos in a 6-frame layout applies `three`; `snapMove` within tolerance of another frame's left edge returns the dx that aligns it and one line; outside tolerance returns 0 and no lines; centre-to-fold snapping works; `printedDpi` of a 3000 px wide photo filling a 720 pt wide frame is 300.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 3: Text layout and the book fonts

**Files:** Add `resources/fonts/SourceSerif4-Regular.ttf`, `SourceSerif4-Bold.ttf`, `Caveat-Regular.ttf`, `Caveat-Bold.ttf` and their OFL text to `notices/fonts-ofl.txt`; create `ui/src/book/textLayout.ts`, `textLayout.test.ts`, `ui/src/editor/fonts.ts` (loads the six TTFs with `@font-face` under the family names `Tidings Inter`, `Tidings Source Serif 4`, `Tidings Caveat`, served by Vite from `resources/fonts` in development and bundled in a build), `ui/src/editor/measure.ts` (canvas `measureText`); a Rust command `font_coverage() -> Vec<FontCoverage /* { family, ranges: Vec<(u32, u32)> } */>` built from the fonts' character maps.

The two font families come from their official sources (Source Serif from `adobe-fonts/source-serif` releases, Caveat from the `google/fonts` repository, both OFL). The owner approved bundling these three families and told the build to proceed unattended; download into a new empty scratch folder, copy only the four TTFs and the licence texts, and record versions and sizes in the report.

**Interfaces — Produces:**
```ts
export type Measure = (text: string, style: { family: string; bold: boolean; size: number }) => number;   // width in points
export function breakLines(text: string, maxWidth: number, style, measure: Measure): string[];   // breaks at spaces and after hyphens; a hard newline always breaks; a single word wider than the box is broken by character
export interface PlacedLine { text: string; x: number; baseline: number; align: 'left' | 'centre' | 'right' }   // x is the anchor for the alignment
export function layoutText(rect: Rect, text: string, style: TextStyle, measure: Measure): { lines: PlacedLine[]; overflows: boolean };
export const LINE_HEIGHT = 1.3;                 // × size
export const ASCENT: Record<TextStyle['family'], number>;   // baseline offset from the line top, as a fraction of size, taken from each font's metrics
export function unsupportedChars(text: string, coverage: Array<[number, number]>): string[];   // distinct, in order of appearance; spaces, tabs and newlines are always supported
```
Line `i`'s baseline is `rect.y + i × size × LINE_HEIGHT + size × ASCENT[family]`. The anchor `x` is `rect.x`, `rect.x + rect.w / 2` or `rect.x + rect.w` for left, centre, right. `overflows` is true when the lines need more height than the box has.

- [ ] **Step 1: Failing tests** (a fake measure of 5 pt per character) — `breakLines('aaa bbb ccc', 35, …)` is `['aaa bbb','ccc']`; a newline forces a break and an empty line is kept; a 20-character word in a 50 pt box is split into 10-character lines; trailing spaces do not count toward the width; `layoutText` centre-aligned in a box at x = 100, w = 200 gives anchors of 200; the third line's baseline is `y + 2 × size × 1.3 + size × ASCENT`; three lines of 10 pt text overflow a 30 pt box and do not overflow a 40 pt box; `unsupportedChars('Hi 😀 你', latinRanges)` is `['😀','你']` (Review Focus 4); Rust: `font_coverage` for Inter includes U+0041 and U+00E9 and excludes U+1F600.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 4: The print list builder

**Files:** Create `ui/src/book/printList.ts`, `printList.test.ts`; modify `src-tauri/src/commands.rs` so `export_pdf` resolves photo ids (below); delete `ui/src/book/testBook.ts`'s duplication only if it now can be expressed through the builder (keep the test-book button working).

**Interfaces — Produces:**
```ts
export interface PrintContext { photos: Map<string, { id: string; width: number; height: number }>; measure: Measure }
export function blurbPagesJob(book: Book, ctx: PrintContext): PrintJob;          // one 855 × 864 page per book page
export function plainJob(book: Book, ctx: PrintContext, opts: { bleed: boolean; marks: boolean; covers: boolean }): PrintJob;
export function pageItems(book: Book, spreadIndex: number, side: 'left' | 'right', ctx: PrintContext, origin: { x: number; y: number }): PrintItem[];
```
- In a print item, a photo's `path` is `photo:<photo id>`; `export_pdf` replaces it with the file's path, or for a pasted picture writes its PNG to a temporary file first and removes it afterwards. An id that is not in the library is `PhotoMissing`.
- Item order for a page: the paper fill (to the bleed), then for each frame in order a border fill (when the border applies) with the photo inset by the border width, or the photo alone; then captions; then text boxes.
- A frame's edge that lies on or beyond a trim edge with bleed (top, bottom, outside) is extended to the bleed edge, and its crop is widened to match so the picture does not shift. Edges at the fold are not extended.
- Page mapping for Blurb: a right page's content is shifted so the fold lands at x = 0 of the PDF page and the trim top at y = 9; a left page so the fold lands at x = 855 and the outer trim at x = 9. Items that fall wholly on the other page are left out; a frame that crosses the fold appears on both pages with its full rectangle (Rust keeps the visible part).
- Captions: the bottom `captionSpace` of a frame (or one line, when `captionSpace` is 0 and the caption is not empty) is the caption strip; the photo takes the rest. Caption and text lines come from `layoutText`.
- Colours: `black` text → `BlackInk`; `black` paper → `RichBlack`; `white` → `Srgb 255,255,255`; others → `Srgb`.
- Plain PDF: pages at 846 × 846 (or 864 × 864 with bleed on all four sides, the trim box inset 9); trim marks are thin `BlackInk` fills in the bleed margin corners (only when `bleed` is on); `covers` adds the front panel as the first page and the back panel as the last.

- [ ] **Step 1: Failing tests** — a new 20-page book gives 20 pages of 855 × 864 with alternating trim boxes; a white page's first item is a white fill covering the whole PDF page; a full-page layout on a right page gives a photo rect of exactly `{x:0,y:0,w:855,h:864}`; a frame inside the margin with the default border gives a white fill at the frame rect then a photo inset by 1 pt; border off gives the photo alone; a frame across the fold appears on both pages and the two x positions differ by the page geometry so the picture is continuous (the right page's rect starts at a negative x); a black page gives a `RichBlack` fill; a caption gives a `TextLine` below its photo in the caption style; `plainJob` without bleed gives 846 × 846 pages with trim equal to the page; with bleed 864 × 864 and trim inset 9; photo paths are `photo:<id>`; an empty frame produces no photo item. Rust: `export_pdf` with a `photo:` id not in the library returns `PhotoMissing`; a pasted source is exported and its temporary file is gone afterwards.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 5: Drawing the spread, the page strip and moving around

**Files:** Create `ui/src/editor/Stage.tsx`, `SpreadView.tsx`, `FrameView.tsx`, `TextView.tsx`, `Guides.tsx`, `PageStrip.tsx`, their CSS and tests; add the new tokens to `tokens.css` and the token test's table; modify `BookWindow.tsx`; extend the store with `view: { spreadIndex: number; zoom: 'fit' | number; guides: boolean }` and `selection.items: string[]`.

**What it does:**
- `Stage` shows the current spread centred on `--stage`, fitted to the space by default, with zoom (Ctrl+scroll, Ctrl+0 fit, Ctrl+plus and minus) and a caption below it ("Pages 12–13 of 60"), previous and next buttons, PageUp and PageDown.
- `SpreadView` draws both pages in their paper colours with a `--paper-edge` hairline, the inside-cover panel on the first and last spread labelled "Inside cover (not printed)", frames (`tidings://preview/<id>` positioned by the crop; empty frames as a `--panel-2` box with an icon and the word **Empty**; missing as **Missing** with the file name; **Low resolution** badge with the DPI when below 150), borders, captions and text drawn line by line from `layoutText` in the book fonts, and a **Locked** badge on a locked spread.
- `Guides`: the trim edge, the bleed shade outside it, the safe line 18 pt inside (dashed) and the fold with its 36 pt inset (dotted; 36 pt since the Task 5 review of plan 4, Blurb's table figure and the default margin, was 45 pt); hidden when `view.guides` is off (a toggle in the top bar, G).
- `PageStrip` along the bottom: the cover first (a placeholder tile until the cover plan), then one small tile per spread drawn from small thumbnails, the current one marked by a `--panel-3` fill and weight (not a side stripe), virtualised horizontally; click to go; the strip's "…" menu and context menu offer **Add pages after**, **Duplicate**, **Delete pages**, **Lock pages**; tiles can be dragged to reorder (not the first or last).

- [ ] **Step 1: Failing tests** — a spread with two frames renders two images with the expected `left/top/width/height` at zoom 1; an empty frame shows the word Empty; a photo at 90 DPI shows "Low resolution" and "90 DPI" (Review Focus 3); the first spread shows the inside-cover label on the left; guides disappear when toggled off; PageDown moves to the next spread and the caption updates; the strip shows a tile per spread and marks the current; with 121 spreads fewer than 40 strip tiles are in the DOM; **Delete pages** on a 20-page book is disabled with a tooltip saying why; token tests pass with the new tokens; no serious axe findings.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate, then look at it** in the browser pane or the app with a book of fixture photos; report what was verified.
- [ ] **Step 5: Commit**

---

### Task 6: Editing with the pointer and the keyboard

**Files:** Create `ui/src/editor/pointer.ts`, `pointer.test.ts`, `Handles.tsx`, `CropMode.tsx`, `ContextMenu.tsx`, tests; modify `SpreadView.tsx`, `FrameView.tsx`, `TextView.tsx`, `Library.tsx` (tiles become draggable), `Stage.tsx`.

**What it does** (each ends in one `change`):
- Click selects an item (a 2 px `--select` outline inside it); Shift-click adds or removes; clicking empty paper clears; a drag from empty paper draws a box that selects what it touches; Ctrl+A selects everything on the spread; Escape clears.
- Dragging selected items moves them with `snapMove` (tolerance 6 screen pixels converted to points; Alt turns snapping off) and shows `--guide-snap` lines; the eight handles on a single selected item resize with `snapResize`; arrow keys nudge 1 pt, Shift+arrow 9 pt; Delete removes frames and text boxes (a frame holding a photo is cleared first, a second Delete removes the frame).
- Dragging a photo by a small handle in the frame's corner onto another frame swaps them; dropping it on empty paper moves the photo into a new frame there.
- Library tiles drag onto: a frame (fill or replace), the gap between two frames of a layout page (`insertPhoto`; a `pushedOut` photo is reported in a toast "1 photo moved to Not placed"), or empty paper (a new frame of a sensible size at that point). The frame or gap under the pointer shows `--drop-target`. Several tiles dropped on a frame fill it and the following empty frames.
- `files-dropped` events from outside do the same using the position they carry, after adding the files to the library.
- Double-click a photo for crop mode: the whole photo is shown dimmed beyond the frame, dragging pans, the wheel zooms about the pointer, a small bar has a zoom slider, **Fill**, **Reset**, the live DPI and **Done**; Enter or Escape finishes (Escape discards).
- Double-click text (or Enter on a selected box) edits it in place in a `textarea` matching the box; Escape or clicking away commits; unsupported characters mark the box with a warning icon and tooltip naming them.
- T adds a text box at the centre of the page under the pointer; L locks the spread.
- Right-click opens a menu for what is under it: **Crop**, **Remove photo**, **Delete frame**, **Add caption**, **Turn border off/on**, **Bring to front**, **Send to back** for a frame; **Edit text**, **Delete** for text; **Add text**, **Paste** for paper. Shift+F10 opens the same menu.

`pointer.ts` is a pure state machine (`idle → pressed → dragging-move | dragging-resize | dragging-box | dragging-photo`) with a 4-pixel start threshold, so its logic is tested without a DOM.

- [ ] **Step 1: Failing tests** — `pointer.ts`: a press and release without moving 4 px is a click, not a drag; a move drag emits one commit with the total dx, dy; Alt disables snapping; Escape during a drag cancels with no commit. Components (Testing Library with pointer events): clicking a frame selects it and Shift-click adds a second; arrow key moves the frame 1 pt and Shift+arrow 9; Delete clears then deletes; dropping a library photo (through the store's drag payload) on a frame places it, on a full page's gap inserts and shows the toast; Enter in crop mode commits and Escape discards; typing an emoji into a text box shows the warning naming it (Review Focus 4); a drag that would take a frame off the spread leaves 18 pt on it (Review Focus 1); undo after a drag restores the position in one step; the context menu lists the frame commands and Shift+F10 opens it.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate, then try it** in the app: move, resize, swap, insert, crop, type. Report what was verified.
- [ ] **Step 5: Commit**

---

### Task 7: The side panel

**Files:** Create `ui/src/editor/SidePanel.tsx`, `BookPanel.tsx`, `PagePanel.tsx`, `PhotoPanel.tsx`, `TextPanel.tsx`, `LayoutGallery.tsx`, tests, CSS; extend `ui/src/text/editor.ts`.

**What it does** — the panel is named for what is selected:
- **Book** (nothing selected): title, subtitle; paper (the Blurb paper `Select`, with the page limit shown); paper colour (White, Black, or a colour field); **Margin** and **Space between photos** sliders with numbers (in inches to two decimals, stored in points); photo border (on/off, width, colour); caption and text styles (font `Select` of the three families, size, bold, colour, alignment). Changing margin or gap re-applies the layout on every spread that still has a `layoutId` and is not edited by hand or locked.
- **Page** (a click on paper selects the page): the layout gallery (`LayoutGallery`: small drawn previews grouped by photo count, built-in then saved; the current one marked; choosing one calls `applyLayout` and reports unplaced photos in a toast "2 photos moved to Not placed", Review Focus 2); **Shuffle layout**; **Tidy page**; paper colour for this page (Same as the book, White, Black, Custom); **Edge to edge** (re-applies the layout with margin 0 and bleed); **Lock pages**; **Save as layout…** (asks a name; saved layouts get a **Delete layout** item).
- **Photo** (a frame): **Crop**, **Fill frame**, the printed DPI with a **Low resolution** warning under 150; **Caption** field with suggestions from the photo's info as chips: title, notes, date ("14 April 2026"), place; border for this photo (Same as the book, On, Off); **Remove photo**; position and size numbers.
- **Text**: the text, font, size, bold, colour, alignment; a warning listing unsupported characters; "Text doesn't fit its box" when it overflows.

- [ ] **Step 1: Failing tests** — with nothing selected the Book panel shows and changing the title updates the top bar; moving the margin slider re-lays a layout page but leaves an edited-by-hand page alone; choosing a layout with fewer frames shows the toast with the count and the photos appear under Not placed, and undo puts them back (Review Focus 2); the caption chips insert the title and the formatted date; a 90 DPI frame shows the warning (Review Focus 3); Save as layout adds an entry to the gallery and calls `layouts_save`; the Text panel lists unsupported characters; no serious axe findings in each panel.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 8: Exporting the real book

**Files:** Create `ui/src/editor/ExportDialog.tsx`, tests; extend `ui/src/text/export.ts`, settings (`blurb_profile: Option<String>`), commands (`show_in_folder(path)`, `open_url(url)` limited to `https://www.blurb.com/` URLs, through `tauri-plugin-opener`), the api and fake.

**What it does:**
- **Export** in the top bar opens a dialog with a `Segmented` choice **Blurb** / **PDF**.
- **Blurb:** shows the book's facts ("60 pages, Premium Matte, spine 41 pt"); the colour profile row: when none is remembered or the file is gone, a warning banner "Blurb's colour profile is needed once. Download Blurb_ICC_Profile.icc from Blurb's website, then choose it here." with **Choose profile…** and **Open Blurb's download page** (opens `https://www.blurb.com/downloads/Blurb_ICC_Profile.icc`'s parent help page in the browser); **Export PDFs** stays disabled until a profile is chosen (Review Focus 5); a folder chooser; writes `<title> pages.pdf` (and, once the cover plan lands, `<title> cover.pdf`; until then the dialog says "The cover comes in a later version").
- **PDF:** options **Add bleed**, **Add trim marks** (only with bleed), **Include the cover**; one file `<title>.pdf`; uses a built-in sRGB output intent.
- Progress with **Cancel**; on success a toast "Wrote 1 file to <folder>" with **Show in folder**, and for Blurb also **Open Blurb's uploader** (`https://www.blurb.com/pdf_uploader_frontend/index.html`); errors as the banner sentences from the first plan. A photo missing from disk blocks the export with "Find the missing photos first (3 are missing)".

- [ ] **Step 1: Failing tests** — with no profile **Export PDFs** is disabled and the banner shows; choosing a profile enables it and remembers it in settings; a remembered profile whose file is gone shows the banner again (Review Focus 5); the Blurb export calls `export_pdf` with a job of `pageCount` pages; the PDF tab passes its options to `plainJob`; trim marks are disabled without bleed, with a tooltip; a missing photo disables export with the sentence above; success shows the toast with both actions for Blurb and one for PDF; `open_url` refuses a non-Blurb URL (Rust test).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate, then export** a small fixture book both ways from the app (use any CMYK profile on the machine, such as Windows' `RSWOP.icm`, to exercise the Blurb path) and check the files with `verify_pdf`'s result. Report what was verified.
- [ ] **Step 5: Commit**
