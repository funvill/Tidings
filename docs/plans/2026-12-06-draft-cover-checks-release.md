# Draft, Cover, Checks, Preview and Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the first version: the automatic draft, the cover with its PDF, the print checks, Preview, About and notices, the installers and the updater.

**Architecture:** The draft, the cover geometry and the checks are pure TypeScript in `ui/src/book/`, each a function of the book and the library. The cover is a `Spread` in its own coordinate space and reuses the editor. The release work mirrors Owlbum's bundle and updater configuration.

**Tech Stack:** As before, plus `tauri-plugin-updater` and `cargo-about` (or Owlbum's notices script) at Owlbum's versions.

**Spec:** [docs/design.md](../design.md) sections 6 ("The cover"), 8, 10, 12, 14 and 17 (section 17 wins). Facts: [docs/print-facts.md](../print-facts.md).

## Global Constraints

- All earlier Global Constraints apply.
- The draft uses every photo; it never judges sharpness and never drops a photo. The same seed and the same photos give the same book.
- Locked spreads and spreads edited by hand are never changed by **Another variation** or **Update draft**.
- Cover space: points; origin at the top-left of the cover's trim; the back panel is x from 0 to 858, the spine from 858 to 858 + spine, the front from 858 + spine to 1716 + spine; y from 0 to 874; the wrap is 22 pt beyond every edge.
- Errors block the Blurb export; warnings and notes do not.
- No release is published, no tag pushed and no signing key created or committed by this plan. The updater is configured to read its public key and endpoint from configuration that is filled in when the owner makes the first release.

## Review Focus

1. **A draft of 0 or 1 photos, or of 1,000:** it still makes a valid book (20 pages minimum, even, within the paper's maximum; leftovers stay in Not placed with a message). Task 1.
2. **Photos with no date, or all with the same date:** they keep the order they were added in; no crash, no NaN sort. Task 1.
3. **Update draft after the person edited pages:** edited and locked pages are byte-for-byte unchanged. Task 2.
4. **A page count change that changes the spine:** the front cover's items move with the front panel and the back stays put; an overridden spine is not recalculated. Task 3.
5. **Text on a spine too narrow for it:** it is not exported onto the spine; the checks say why. Task 3 and Task 5.

---

### Task 1: The draft

**Files:** Create `ui/src/book/draft.ts`, `draft.test.ts`, `random.ts`.

**Interfaces — Produces:**
```ts
export interface DraftOptions { seed: number; density: number /* photos per page aimed for: 2.5 roomy … 6 default … 12 dense */; groupBy: 'day' | 'month' | 'none' | 'auto';
                                targetPages: number | null; titlePage: boolean; captionsFromTitles: boolean; footerFromPhotos: boolean }
export const DEFAULT_DRAFT: DraftOptions;        // seed 1, density 6, groupBy 'auto', targetPages null, titlePage true, the two caption options false
export interface DraftPhoto { id: string; width: number; height: number; taken: string | null; favourite: boolean; title: string; place: string }
export interface DraftResult { spreads: Spread[]; notPlaced: string[]; pageCount: number }
export function suggestPages(photoCount: number, density: number, paper: Paper): number;   // even, 20 … maxPages(paper)
export function makeDraft(photos: DraftPhoto[], settings: BookSettings, layouts: LayoutDef[], options: DraftOptions, title: { title: string; subtitle: string }): DraftResult;
export function footerFor(photos: DraftPhoto[]): string;    // "14 April 2026 · Kyoto", "14 to 16 April 2026 · Kyoto", "April 2026"; the place only when every photo shares it
export function mulberry32(seed: number): () => number;     // random.ts
```
How it works:
1. **Order:** dated photos by `taken`, then undated ones in the order given. The sort is stable.
2. **Groups:** `'auto'` is `'day'` when the dated photos span 62 days or fewer, else `'month'`. A group never shares a page with another group. With `'none'` there is one group.
3. **Pages:** `targetPages` or `suggestPages`. Page 1 is the title page when `titlePage` (a heading text box with the title, the subtitle below it, no photo). Photos are dealt to the remaining pages group by group, each group getting pages in proportion to its size (at least one); within a group, photos per page stay as even as they can.
4. **Features:** a favourite, or a photo at least twice as wide as tall, takes a page to itself (`large`; a panorama at least 2.5 times as wide takes a whole spread with `spread-full` when the next spread boundary allows, otherwise `full-page`). The number of feature pages is capped at a quarter of the book so the rest still fits; favourites beyond the cap are placed first in their page's largest frame.
5. **Layout choice:** for a page of n photos, a layout with exactly n frames; when several fit, prefer the one whose frame shapes best match the photos (sum of aspect differences), break ties with the seeded random, and avoid the layout used on the facing page when another fits. When no layout has exactly n frames, use the next larger one and leave frames empty only on the last page of a group; otherwise move a photo to the next page.
6. **Too many photos:** when the photos need more pages than `maxPages(paper)` at the densest layouts, the rest are returned in `notPlaced`.
7. **Too few:** pages left without photos at the end stay as empty `large` pages so the book has at least 20 pages and an even count.
8. Crops are cover-fit. `captionsFromTitles` fills each frame's caption from the photo's title. `footerFromPhotos` fills a layout's footer text with `footerFor` of that page's photos. `layoutId` is set and `editedByHand` is false on every drafted spread.

- [ ] **Step 1: Failing tests** — 0 photos gives 20 pages, a title page and empty pages (Review Focus 1); 1 photo gives 20 pages with the photo on page 2; 120 photos at density 6 give an even page count near 22 and every photo is placed exactly once; 1,000 photos on `premium-matte` place all of them within 240 pages or return the rest in `notPlaced`, and the function returns in under 2 seconds; the same seed twice gives deep-equal results and a different seed differs; undated photos keep their given order and a set with identical dates keeps input order (Review Focus 2); with `groupBy: 'day'` no page holds photos of two days; `'auto'` picks month for a year of photos; a favourite gets a `large` page; a 3:1 panorama gets `spread-full`; consecutive facing pages do not share a layout when an alternative exists; `suggestPages(3, 6, 'standard')` is 20 and `suggestPages(5000, 6, 'premium-matte')` is 240; `footerFor` gives the three formats above; `captionsFromTitles` fills captions.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 2: Update draft and the Draft panel

**Files:** Create `ui/src/book/draftUpdate.ts`, `draftUpdate.test.ts`, `ui/src/editor/DraftPanel.tsx`, tests; extend `ui/src/text/editor.ts`; add a **Draft** button to the top bar that opens the panel in the side panel.

**Interfaces — Produces:**
```ts
export interface UpdateSummary { added: number; pagesAdded: number; pagesChanged: number[]; notPlaced: number }
export function anotherVariation(book: Book, photos: DraftPhoto[], layouts: LayoutDef[]): { book: Book; summary: UpdateSummary };   // new seed; keeps locked and edited-by-hand spreads in place
export function updateDraft(book: Book, photos: DraftPhoto[], layouts: LayoutDef[]): { book: Book; summary: UpdateSummary };       // places photos that are on no page
export function startAgain(book: Book, photos: DraftPhoto[], layouts: LayoutDef[], options: DraftOptions): Book;                    // every spread that is not locked
```
- `updateDraft`: photos on no page are sorted with the rest by date; each goes into an empty frame on a free (not locked, not edited by hand) page of its group when there is one, otherwise free pages of that group are laid out again with the larger count, otherwise new spreads are added after the group's last page. Locked and edited spreads are returned as the same objects (Review Focus 3).
- `anotherVariation`: runs `makeDraft` over the photos that are not on locked or edited spreads and fits the result around those spreads, which keep their positions.
- **Draft panel:** the photo count; **Photos per page** slider (roomy … dense) with the number; **Pages** (the suggestion, editable, kept even and in range, with the paper's limit shown); **Group by** (`Select`: Automatic, Day, Month, Don't group); checkboxes **Start with a title page**, **Caption photos from their titles**, **Fill the caption line with dates and places**; primary **Make the draft** when the book has no photos placed, otherwise **Update draft**, **Another variation** and **Start the draft again** (a confirming dialog: "Start again? Every page that isn't locked will be replaced." **Start again** / **Keep my pages**). After each, a toast or summary: "Placed 118 photos on 22 pages", "Added 12 photos to pages 14, 15 and 2 new pages", "8 photos didn't fit and are in Not placed".

- [ ] **Step 1: Failing tests** — `updateDraft` with 5 new photos places all 5 and leaves an edited spread and a locked spread identical by reference (Review Focus 3); when nothing is unplaced it returns the same book and a zero summary; `anotherVariation` changes free spreads and keeps the edited one at the same index; `startAgain` replaces an edited spread but not a locked one; the page count stays even and within limits after each. Panel: **Make the draft** shows when nothing is placed; the confirming dialog's **Keep my pages** changes nothing; each action is one undo step; the summary toast texts match; no serious axe findings.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 3: The cover

**Files:** Create `ui/src/book/cover.ts`, `cover.test.ts`; modify `ui/src/book/model.ts` (`newBook` makes a starting cover), `printList.ts` (add `blurbCoverJob`), `ui/src/editor/SpreadView.tsx` and `Stage.tsx` (a cover mode), `PageStrip.tsx` (the cover tile), `SidePanel.tsx` (`CoverPanel.tsx`), `ExportDialog.tsx` (writes `<title> cover.pdf`); Rust: add `rotate: Rotation /* None | Clockwise90 */` to `PrintItem::TextLine` (rotation about the line's anchor point), with `write_pdf` drawing it and bindings regenerated.

**Interfaces — Produces:**
```ts
export function bookSpine(book: Book): { pt: number; overridden: boolean };          // settings.spineOverride or spinePt(paper, pageCount)
export function coverGeometry(spine: number): { back: Rect; spine: Rect; front: Rect; trim: Rect; wrap: number; safe: number };
export function reflowCover(cover: Spread, oldSpine: number, newSpine: number): void;   // items whose centre is on the front panel shift by the difference; spine items re-centre; back items stay
export function coverDesign(kind: 'wrap-photo' | 'front-photo-band', book: Book): Spread;
export function spineTextFits(spine: number, style: TextStyle): boolean;                 // needs spine − 2 × 9 ≥ size × 1.2 and spine ≥ the least Blurb allows text on (print-facts.md), else false
export function blurbCoverJob(book: Book, ctx: PrintContext): PrintJob;                  // one page, (1760 + spine) × 918, trim inset 22
```
- The cover is edited in the same `SpreadView`, drawn with three panels, guides for the trim, wrap, safe line and the two spine folds, labels "Back", "Spine", "Front" above it.
- Spine text is a text box with `role: 'heading'` on the spine panel, drawn rotated a quarter turn clockwise (reading top to bottom) on screen and in the PDF; it is created by **Add the title to the spine**, which is disabled with a tooltip saying why when `spineTextFits` is false; when the spine later becomes too narrow the box is kept in the book but left out of the export and flagged by the checks (Review Focus 5).
- **Cover panel:** the two starting designs (choosing one replaces the cover after a confirming dialog when it has been edited); the layout gallery for the front or back panel; title and subtitle; **Add the title to the spine**; **Add text to the back**; the spine width in use with **Use Blurb's number** (a number field that sets `spineOverride`, and **Use the built-in table** to clear it), showing "From Tidings' table of 2026-12-06".
- Whenever the page count or paper changes, `reflowCover` runs with the new spine unless overridden (Review Focus 4).

- [ ] **Step 1: Failing tests** — `coverGeometry(41)` puts the front at x = 899 and the trim at 1757 × 874; `reflowCover` from 33 to 41 moves a front item by 8 and leaves a back item (Review Focus 4); with an override `bookSpine` returns it and `overridden` is true; `blurbCoverJob` for a 20-page standard book is one page of 1793 × 918 with trim `{x:22,y:22,w:1749,h:874}`; a wrap photo's rect is the whole page; spine text is exported with `Clockwise90` when it fits and omitted when it doesn't (Review Focus 5); Rust: a rotated text line's glyphs are placed along the y axis (check the text matrix) and `verify_pdf` still passes. UI: the cover tile opens the cover; **Add the title to the spine** is disabled with the tooltip on a 33 pt spine; the override field changes the cover width shown.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate, then export** a fixture book's cover and check its size and that the spine text reads top to bottom. Report what was verified.
- [ ] **Step 5: Commit**

---

### Task 4: Preview

**Files:** Create `ui/src/editor/Preview.tsx`, test; a **Preview** button in the top bar (P).

Full-window, on `--viewer-bg`: the front cover alone first, then each spread as trimmed (no guides, handles, bleed or badges), then the back cover. Left and right arrows, Home and End, a slider with "Pages 12–13 of 60", click the right or left half to move, Escape closes and returns focus to the button. Fades in over `--motion-slow`; no page-turn animation.

- [ ] **Step 1: Failing tests** — opens on the front cover; Right goes to pages 1, then 2–3; End shows the back cover; the slider's label matches; Escape closes and focus returns; no guides or handles are in the DOM; no serious axe findings.
- [ ] **Step 2–5:** fail, implement, gate, commit.

---

### Task 5: Print checks

**Files:** Create `ui/src/book/checks.ts`, `checks.test.ts`, `ui/src/editor/ChecksPanel.tsx`, test; a **Checks** button in the top bar showing the count of errors and warnings; `ExportDialog.tsx` uses the result.

**Interfaces — Produces:**
```ts
export type CheckLevel = 'error' | 'warning' | 'note';
export interface Check { level: CheckLevel; code: string; spreadIndex: number | 'cover' | null; itemId: string | null; text: string }
export function checkBook(book: Book, library: { id; width; height; missing: boolean }[], measure: Measure, coverage: Record<string, Array<[number, number]>>): Check[];
```
| Code | Level | Sentence |
|---|---|---|
| `missing-photo` | error | "A photo on page 12 can't be found: IMG_1234.jpg" |
| `page-count-odd` / `too-few` / `too-many` | error | "The book has 242 pages; Premium Matte allows up to 240." |
| `very-low-dpi` | error | "A photo on page 12 would print at 80 DPI. Make its frame smaller or use a larger photo." (below 100) |
| `low-dpi` | warning | "A photo on page 12 would print at 130 DPI." (below 150) |
| `bleed-gap` | warning | "A photo on page 12 stops between the trim and the bleed edge; a sliver of paper may show." |
| `text-near-edge` | warning | "Text on page 12 is outside the safe area." (outside the 18 pt safe line or inside the 36 pt fold inset: Blurb's table figure and the default margin, ruled in the Task 5 review; was 45 pt) |
| `text-overflow` | warning | "Text on page 12 doesn't fit its box." |
| `unsupported-character` | error | "Text on page 12 uses “😀”, which the font Inter doesn't have." |
| `empty-frame` | warning | "Page 12 has an empty frame." |
| `across-fold` | note | "A photo runs across the fold on pages 12–13; a little of it is lost in the binding." |
| `spine-text` | warning | "The spine is too narrow for text; the spine text won't be printed." |
| `spine-override` / `spine-table-old` | note | "The spine width was typed in by hand (41 pt)." / "Tidings' spine table is from 2026-12-06. Check the width with Blurb's calculator." (older than a year) |
| `not-placed` | note | "14 photos are in the book's library but on no page." |
| `cover-empty` | warning | "The cover has no photo or title." |

The panel groups by level with an icon and a count for each, each row a button that goes to the spread and selects the item. Checks are recomputed after each committed change at low priority (not during a drag). The export dialog lists warnings once with **Export anyway** and **Review**; errors disable the Blurb export with the first error's sentence; the plain PDF is blocked only by `missing-photo` and `unsupported-character`.

- [ ] **Step 1: Failing tests** — one test per code producing exactly that check with the sentence above; a clean drafted book of fixtures has no errors; clicking a row moves `view.spreadIndex` and selects the item; the export dialog disables Blurb on an error and shows **Export anyway** on warnings only.
- [ ] **Step 2–5:** fail, implement, gate, commit.

---

### Task 6: About, notices, installers and the updater

**Files:** Create `ui/src/app/AboutDialog.tsx`, test; `scripts/notices.sh` (generates `notices/THIRD-PARTY-NOTICES.txt` from the Rust and npm dependency licences the way Owlbum's does, plus the hand-kept files in `notices/`); modify `src-tauri/tauri.conf.json` and add `tauri.bundle.conf.json` (NSIS per-user on Windows; `.deb` and AppImage on Linux; the fonts and notices as resources; file association for `.tidings`), `src-tauri/Cargo.toml` (`tauri-plugin-updater`), `src-tauri/src/lib.rs`, `ui/src/app/UpdateBanner.tsx`, test; create `docs/releasing.md`; update `README.md`, `CHANGELOG.md`.

- **About** (from the "…" menu): the name, version, "A photo book maker, and the companion to Owlbum", the licence, and **Licences of the software and fonts in Tidings** opening the notices text in a selectable, scrollable dialog.
- **Updater:** mirrors Owlbum's setup (`C:\Users\funvill\Documents\git\Owlbum\docs\08-desktop-and-release.md`, its `tauri.release.conf.json` and updater code): checks once at startup and from **Check for updates** in the menu; when one is found, a banner "Tidings 0.2.0 is ready" with **Restart and update** and **Later**; failures are silent at startup and a toast from the menu. The endpoint is `https://github.com/funvill/Tidings/releases/latest/download/latest.json`. The public key is read from `tauri.release.conf.json`, which holds the placeholder `REPLACE_WITH_UPDATER_PUBLIC_KEY`; the build refuses to make a release bundle while the placeholder is there, and a normal build simply has the updater off.
- `docs/releasing.md`: how the owner creates the signing key (never in the repository), where the secrets go, how to bump the version, build the installers, write `latest.json` and publish; and what stays manual. Nothing in this task creates a key, a tag or a release.
- Build the Windows installer locally (`npm --prefix ui run tauri -- build` with the bundle config) to prove the bundle works; report its path and size. Do not sign it.

- [ ] **Step 1: Failing tests** — About shows the version from the package and opens the notices; the notices file names Owlbum, Lucide, Inter, Source Serif 4, Caveat and at least `tauri` and `react`; the update banner shows the version and **Later** hides it for the session; a Rust test that the release config with the placeholder key is rejected by the release check script; `.tidings` is registered in the bundle config.
- [ ] **Step 2–3:** fail, implement.
- [ ] **Step 4: Run the gate and build the installer.** Report what was verified (the installer was built; whether it was installed and run).
- [ ] **Step 5: Commit**
