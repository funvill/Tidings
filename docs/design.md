# Tidings: design for the first version

Status: approved 2026-12-06 and built; the first version is on the branch `foundation-and-blurb-export`. Section 17 records what changed after approval.

Tidings is a desktop program that makes a printed photo book from photos chosen in [Owlbum](https://github.com/funvill/Owlbum). A "tiding" is a group of magpies, and a magpie gathers the shiny things: Tidings gathers the best photos into a book.

Each decision below is marked **(decided)** when the owner made it, or **(my call)** when the designer chose it and the owner can overrule it. Facts that still need checking are marked **(to verify)**.

## 1. Intent

Owlbum is where photos are sorted, searched, starred and found. Tidings takes the photos chosen there and makes the book: an automatic first draft, page-by-page editing, and print-ready PDFs. It replaces the older Photobook Editor, which was never used, so there is nothing to migrate.

The first version is the straight path to **one printed 12 × 12 inch Blurb hardcover**. Success is: the owner drags photos from Owlbum, gets a draft, adjusts it, exports two PDFs, and Blurb's uploader accepts them without complaint.

## 2. Goals, non-goals and anti-goals

### In the first version (decided)

- New book: Blurb 12 × 12 ImageWrap hardcover, with a choice of paper.
- Receive photos from Owlbum (drag, paste, pasted paths), from Explorer, and from an **Add photos…** picker.
- Read the info Owlbum writes (title, notes, star, keywords, people, place, alt text) from `.xmp` files beside photos and from XMP inside files.
- An automatic first draft that uses every photo, with **Another variation** and **Update draft**.
- Editing by spread: layouts of frames, swap, replace, crop inside a frame, move and resize frames with snapping, captions and free text.
- The cover: back, spine and front as one sheet.
- Print checks.
- Exports: Blurb (pages PDF plus cover PDF) and a plain PDF.
- A plain **Preview** without guides.
- Undo and redo, autosave.
- Dark and light themes and **Same as Windows**, looking like Owlbum's sister.
- Installers for Windows and Linux, and the automatic updater.

### Waiting for a later version

- **(decided)** Other printers (Lulu and so on), other Blurb sizes, dust jacket and Layflat covers.
- **(decided)** Text effects, colour grades, whole-book templates, a clean-up tool for near-duplicates, version history, the page-turn animation.
- **(decided)** Free rotation of frames.
- **(my call)** Chapters, automatic page numbers, a contents page, align and distribute commands, per-photo adjustments (brightness and so on), RAW files and video.

### Never (decided)

Posters and collages, a web flipbook, a shared "Shelf" and linked folders, maps, calendars, shapes and banners, cut-outs.

### Anti-goals

- Tidings never browses, searches or sorts folders of photos. Finding photos stays in Owlbum.
- Tidings never changes, moves or deletes an original photo, and never writes beside one.
- Nothing leaves the computer. There is no account. The only network use is the update check.
- Tidings contains no code copied from the Photobook Editor repository **(decided)**. It is designed from the features that repository's README describes and written new.
- No coloured bar down one side of anything in the interface.

## 3. Constraints

- **Platforms:** Windows 10 and 11 first, Linux second **(decided)**.
- **Stack:** Tauri 2, Rust, React and TypeScript, the same as Owlbum **(decided)**.
- **Licences:** open-source libraries are allowed, with their licences listed in a `notices/` folder and in **About** **(decided)**. See section 14.
- **Git:** every commit is made as `SWS-Chipkin <sws-dev@chipkin.com>` with the `Co-Authored-By: Claude ...` trailer. No secrets in commits. No releases, tags or Pages unless the owner asks.
- **Owlbum is not changed** from this project. Things Tidings would like from Owlbum are listed in section 13.

## 4. Approaches considered

| Question | Options put to the owner | Chosen |
|---|---|---|
| Stack | Electron and Node, as the Photobook Editor used; or Tauri 2, Rust and React, as Owlbum uses. | Owlbum's stack **(decided)**. Owlbum's controls, tokens and icons copy across with little change. |
| Starting point | Port the old editor's TypeScript core (allowed by its MIT licence, but it carries another person's copyright notice); or write everything new. | Write new **(decided)**, so Tidings carries no notice from that repository. |
| Who writes the PDF | A JavaScript library inside the window; or Rust, from a list of placed items the window works out. | Rust **(decided)**. Line breaks are decided once, in the window, and full-size photos never pass through the window. |
| Where a book lives | One file per book that the owner saves anywhere; or a hidden library in the program's data folder. | One `.tidings` file per book **(decided)**. |
| What picks the photos | Stars read from files; or whatever the owner sends. | The photos sent are the selection **(decided)**. A star only marks a favourite. |
| How pages are edited | Free-form only; or layouts of frames with free move and resize on top. | Layouts with free move and resize, no rotation **(decided)**. |

## 5. How the program is put together

**(my call)** for everything in this section unless marked.

The repository mirrors Owlbum's shape:

```
Cargo.toml            workspace
crates/tidings-core/  Rust logic, no Tauri dependency
src-tauri/            the desktop shell: commands, protocol, plugins
ui/                   React and TypeScript
docs/                 this design, later split into numbered documents as Owlbum's are
notices/              third-party licences
scripts/check.sh      the one gate: fmt, clippy, eslint, tsc, tests
CHANGELOG.md, AGENTS.md, README.md, LICENSE (MIT)
```

**The window (TypeScript) owns the book.** The book model, layouts, the draft, snapping, the print checks and undo are plain TypeScript in `ui/src/book/`, with no React imports, tested with Vitest. The interface on top is React, with `zustand` for state as in Owlbum.

**Rust owns files and pixels.** `tidings-core` reads and writes the book file, imports photos (size, date, orientation, XMP and EXIF), makes and caches thumbnails, crops and resamples photos for print, and writes the PDFs. The window gets thumbnails and previews through a custom protocol (`tidings://`), as Owlbum does with `owlbum://`.

**Types cross once.** Rust types that reach the window are exported to TypeScript with `ts-rs` into a committed bindings folder, with a test that fails when they are stale, as in Owlbum.

**Code copied from Owlbum** (Owlbum is MIT, "Owlbum contributors"): `tokens.css`, `base.css`, `ui/src/controls/`, `ui/src/icons/` with its script, `ui/src/text/controls.ts`, `ui/src/test/axe.ts`, the `literals` and `tokens` style tests, the theme code (`theme.ts`, `theme.rs`), and from the Rust core the XMP reader `xmp.rs` and the thumbnail and decode code where it fits. `xmp.rs` imports only the standard library and `quick-xml` (it builds alone). Owlbum's decode code converts photos in other colour profiles (Display P3, Adobe RGB) to sRGB, and the print pipeline does the same. Copies are taken once and then belong to Tidings; they are not kept in step automatically.

**File types accepted:** JPEG, PNG, WebP and TIFF everywhere; HEIC and AVIF are not read yet: they are refused with a clear message (a later version may read them where the system has the codec). A file Tidings can't read is listed by name with the reason, and the owner converts it (for example with Owlbum's **Save as…**) **(decided)**. RAW and video are refused with a clear message; Owlbum's RAW reader is LGPL and is not copied.

## 6. The book

### Units and pages

All positions and sizes are stored in **points** (1/72 inch), the unit Blurb's numbers and the PDF use, so nothing is rounded twice.

A book is a list of **pages**. Page 1 is a right-hand page on its own; the last page is a left-hand page on its own; the pages between pair up into **spreads**. The editor shows the first and last page beside a blank panel marked "Inside cover (not printed)".

The page count is always even. Adding or deleting works in whole spreads (two pages), so it stays even.

### What is on a page

- **Frames.** A frame is a rectangle that holds one photo, or is empty. It has a position and size, the photo's crop (which part of the photo shows; the photo always covers the frame), and an optional **caption**. Frame positions are stored per spread, so a frame may run across the fold.
- **Text boxes.** Free text anywhere on a page: a title, a paragraph, a date.
- **Paper colour.** White (the default), black, or a picked colour. The book has a default and any page can have its own (section 17).

A frame that crosses the fold is split at the fold when exported: half on each PDF page. Blurb's pages have no bleed at the binding edge, so the picture simply meets itself at the fold. The print checks note it, because a little of the picture is lost in the binding.

### Layouts

A **layout** is a named arrangement of photo frames and text places for one page, or for a whole spread. It may hold one frame or a dense grid (the owner's own layouts go up to 81 frames). Layouts are data: fractions of the area inside the margin, so one set serves any page size. The first version's gallery is the owner's own saved layouts, recreated (section 17), plus a few more for 3, 5, 7 and 8 photos.

Two book-wide settings shape every layout: the **gap** between photos and the **margin** around the page. Any page can be switched to edge to edge.

Applying a layout keeps the page's photos, in order, and puts extra photos back in the library's "not placed" list. **Shuffle** picks another layout that fits the same number of photos. Moving or resizing a frame by hand detaches the page from its layout.

A page is **edited by hand** once the person changes anything on it themselves: moving, resizing, adding or deleting a frame, swapping or replacing a photo, cropping, choosing or shuffling its layout, or adding or editing a caption or text box. The draft treats such a page as the person's own work (section 8).

### Text

- **Captions** belong to a frame. A caption sits below its photo, inside the frame's area, and moves, swaps and resizes with it. When a photo arrived with a title or notes from Owlbum, the caption field offers them.
- **Text boxes** are free.
- Both have font, size, weight, colour and alignment. No effects.
- **Fonts for the book:** Inter, Source Serif 4 and Caveat, all under the SIL Open Font Licence **(my call on the serif and handwriting choices; the owner left them to the designer)**. The interface itself is Inter only.
- The window and Rust must use the same font files, or the PDF won't match the screen. Owlbum bundles Inter as a variable font; the PDF side uses static weight files (the fonts in `resources/fonts/`), which the window loads too (settled in the first milestone).

### The cover

The cover is one wide sheet: back, spine, front, with Blurb's wrap around it. It is edited with the same frames and text boxes as a page.

- Two starting layouts: one photo wrapping the whole cover, or a front photo with the title on a plain band.
- A title and optional subtitle on the front, optional text on the back.
- The title on the spine when the spine is wide enough for it; otherwise the spine is plain and the checks say why.
- The spine width follows the page count and paper (section 10). When it changes, the back stays against the left of the spine and the front against the right.

### The book file

**(decided)** One file per book, for example `Japan 2026.tidings`, saved wherever the owner likes. **(my call)** It is a SQLite database holding:

- the book (settings, pages, cover) as one versioned JSON document;
- the library: for each photo its absolute path, file size and modified time, pixel size, date taken, orientation, the info read from XMP, and the favourite flag;
- pictures pasted from the clipboard, stored whole inside the file as PNG.

Thumbnails are not in the file. They live in Tidings' data folder (`%LOCALAPPDATA%\TidingsData`, `~/.local/share/tidings`), keyed by the photo's path, size and time, and are rebuilt when missing. Settings (theme, recent books, the library and side-panel column widths) live there too.

The file records which version of the format it uses, and what happens when an older Tidings meets a newer file is the builder's to decide, as long as the book is never damaged.

**Autosave** writes about a second after each change. There is no Save button; **Save a copy…** and **Rename…** are in the menu. **Undo and redo** cover the whole session and are kept in memory only.

**One book, one window (decided).** Opening another book closes the current one. A second launch of Tidings hands its arguments to the running window.

### Missing photos

A book stores paths, so a moved photo or a book opened on another computer shows frames marked **Missing**, with the file name. **Find photos…** lets the owner point at a folder; Tidings matches by file name, then size, and relinks every match it finds there and in its subfolders. Missing photos are never dropped from the book. Export is blocked while a placed photo is missing.

## 7. Photos in

### Ways in (decided)

| What the person does | What Tidings does |
|---|---|
| Drags tiles from Owlbum, or files from Explorer, onto the library | Adds them to the library. |
| Drops onto a frame | Adds to the library and fills or replaces that frame. |
| Drops onto empty space on a page | Adds to the library and adds a frame there. |
| Ctrl+C on several photos in Owlbum, then Ctrl+V | Reads the file list from the clipboard and adds the files. |
| Ctrl+C on one photo in Owlbum, then Ctrl+V | The clipboard holds only a picture. Tidings stores it inside the book file as a PNG and adds it. It has no date, title or star. |
| **Copy path** in Owlbum, then Ctrl+V | Each line that is the path of an existing picture is added. |
| **Add photos…** | A file picker. |
| Photo paths on the command line | Added to the open book, or to a new one. |

A dropped folder adds the pictures directly inside it and its subfolders. Adding a photo that is already in the library (same path) does nothing but select it.

Limits to tell the person about, in the interface or the help: Owlbum sends at most 500 photos per drag or copy; Owlbum's drag does not work on Linux yet (its issue 240), so on Linux use copy and paste; and a drag or multi-photo copy sends the **original files**, so crops and edits made in Owlbum do not arrive. To bring an edited photo, use Owlbum's **Save as…** and add the copy, or copy that one photo as a picture.

### Info from Owlbum (decided)

For each added file Tidings looks for `<whole file name>.xmp` beside it (`IMG_1234.jpg.xmp`), then for XMP inside the file, and reads:

| Value | XMP property | Used for |
|---|---|---|
| Title | `dc:title` | Offered as a caption. |
| Notes | `dc:description` | Offered as a caption. |
| Star | `xmp:Rating` | Favourite. |
| Keywords | `dc:subject` | Shown in the photo's details. |
| People | `Iptc4xmpExt:PersonInImage` | Shown in the photo's details. |
| Place | `Iptc4xmpCore:Location` | Shown in the photo's details. |
| Alt text | `Iptc4xmpCore:AltTextAccessibility` | Shown in the photo's details. |

The sidecar wins over XMP inside the file when both exist **(my call)**. Info is read once, when the photo is added; **Read info again** in the library menu refreshes it. Tidings never writes XMP.

### Stars (decided)

Owlbum writes a star only as `xmp:Rating` = 5, and only into `.xmp` files beside the photos (a setting that is per album and **off by default**) or into copies made with **Save as…**. Most photos will therefore arrive with no star at all. So:

- The photos sent to Tidings **are** the selection. Nothing is left out for lacking a star.
- A rating of 4 or more marks the photo as a **favourite** when it is added, the same threshold Owlbum uses when reading **(my call)**.
- Tidings has its own favourite toggle, saved in the book file only.
- The draft always keeps favourites and gives them larger frames.
- The old idea of "Update from stars" becomes **Update draft**.

## 8. The library and the draft

### The library

The left column lists the book's photos as Owlbum-style square tiles, with a gold star badge on favourites and a count badge on photos used more than once. A segmented control filters **All**, **Not placed** and **Favourites**. Selecting a tile shows its details (name, date, size, info from Owlbum) and where it is used. **Remove from book** takes a photo out of the library and empties its frames; the original file is untouched.

### The draft (decided in outline; details my call)

The draft uses **every** photo in the library and decides only how to arrange them. It does not judge sharpness and does not drop near-duplicates; choosing is Owlbum's job.

- **Order:** by date taken. Photos with no date keep the order they arrived in, after the dated ones.
- **Page count:** the person sets a target; the draft suggests one from the number of photos (about 5 to 6 photos per page by default; see section 17), within the paper's limits and always even.
- **Grouping:** photos are dealt onto pages in order. A change of day is a preferred place to start a new page.
- **Size:** favourites, and photos much wider than tall, get the large frames: a full page, or a spread for a true panorama. Photos too small to print well at a large size get the small frames.
- **Layout choice:** for each page, a layout whose frame shapes suit the photos' shapes, with enough variety that the book doesn't look stamped out.
- **Resolution:** a photo gets a frame of its own only where it prints at 150 DPI or more; 100 DPI is the floor the export allows. The draft prefers layouts that print every photo at 100 DPI or more, and when no layout does, it shrinks that photo's frame about its centre until it does.
- **Captions:** an option, off by default, captions each photo from its Owlbum title **(decided)**.
- **Too many photos:** when the photos don't fit the target, the page count grows, up to the paper's maximum. Any photos still left over stay in **Not placed**, and a message says how many.
- **Another variation** arranges again with a different random seed. It leaves locked pages and pages edited by hand as they are, so no hand work is lost; **Start the draft again** redoes every page that is not locked, after asking. The same seed and the same photos always give the same book, so it can be tested.
- **Update draft** fits photos added since the last draft into the book. Pages edited by hand and pages the person locked are never changed; other pages may be laid out again. A summary says what was added and where.
- **What stays:** Update draft and Start the draft again carry a picked page colour over by page number, and a photo's border choice (and caption) by photo, so a photo laid out again keeps them.
- Each of these is one undo step.

Kept pages (locked, or edited by hand where the action keeps those) keep their order, but not their page numbers: the new pages flow round them by date. Each kept page goes after the new pages of photos taken before its earliest dated photo, and a kept page with no dated photo stays after the kept page before it. Padding to the book's fewest pages goes at the end, before the last page, never between pages, and **Update draft** does not leave a new blank page facing one with photos where a free page of photos beside it can share its photos.

## 9. Editing

### The window (my call)

```
+--------------------------------------------------------------------------+
| Tidings   Japan 2026        Draft  Preview  Checks (2)  Export     ...   |  top bar
+------------+-----------------------------------------------+-------------+
| Library    |                                               | Side panel  |
| [All|Not   |        +-----------------+-----------------+  | (named for |
|  placed|   |        |                 |                 |  |  what is    |
|  Favs]     |        |    left page    |   right page    |  |  selected:  |
| +--+ +--+  |        |                 |                 |  |  Book,      |
| |  | |  |  |        +-----------------+-----------------+  |  Page,      |
| +--+ +--+  |              < 12-13 of 60 >     zoom         |  Photo,     |
| +--+ +--+  |                                               |  Text,      |
| |  | |  |  +-----------------------------------------------+  Cover)     |
| +--+ +--+  | [Cover] [1] [2-3] [4-5] [6-7] ...   [+]       |             |
+------------+-----------------------------------------------+-------------+
                page strip
```

- Columns are parted by Owlbum's 6 px splitters; the library and side panel can be hidden. The spread sits on `--stage`.
- The **page strip** shows the cover first, then each spread. Drag to reorder spreads; add, duplicate and delete from its menu.
- The **start screen** (no book open) is an Owlbum empty state: recent books, **New book** as the one primary button, **Open…**.
- **New book** asks for a name, where to save it, and the paper.
- The window is at least 960 × 600 and works at 100%, 125%, 150% and 200% scaling.

### On the spread (decided in outline)

- Click selects (blue `--select` outline, as Owlbum's tiles). Shift-click adds to the selection; several selected items move and delete together.
- Drag a photo from one frame to another to **swap** them. Drag from the library onto a frame to **fill or replace** it, or onto empty space to **add** a frame.
- Double-click a photo to **crop**: drag to move the photo inside the frame, scroll to zoom, Enter or Escape to finish. The side panel shows the printed resolution while cropping.
- Drag a frame to **move** it and its handles to **resize** it, with snapping to the margin, the page centre, the fold, and the edges and centres of other frames. Alt turns snapping off. Arrow keys nudge.
- Double-click text to edit it.
- **Lock page** keeps a page as it is through **Update draft** and **Another variation**.
- Right-click opens an Owlbum menu with the same commands. Everything the mouse does has a keyboard way.
- **Guides** on the spread: the trim edge, the bleed area beyond it, the safe line inside it, and the fold. They can be hidden.

### Preview (decided)

**Preview** shows the book spread by spread as it will be trimmed: no guides, no handles, no bleed. Arrow keys and a slider move through it; Escape closes it. **F5** opens it (the window would otherwise reload). No page-turn animation.

## 10. Blurb and the PDFs

### Blurb's numbers

These were read from Blurb's own size calculator and help pages on 2026-12-06 for **Large Square 12 × 12**. They are **(to verify)** again as a task in the plan before the export is built, because one reader collected them and Blurb's pages disagree with each other in places.

| Item | Value | Source and confidence |
|---|---|---|
| Trimmed page | 846 × 846 pt (11.75 × 11.75 in) | Calculator. |
| PDF page | 855 × 864 pt | Calculator. |
| Bleed | 9 pt on the top, bottom and outside edge; none at the binding edge | Calculator. Another Blurb page says "all sides"; the calculator is trusted. |
| Safe inset | 18 pt from the trim on top, bottom and outside | Calculator. |
| Fold inset | 36 pt | Blurb gives both 36 pt (its calculator table) and 45 pt (a paragraph below it). 36 pt is used, the table's figure and the default margin, so the stage's guide and the print checks agree and a caption at the margin is not flagged (decided 2026-12-06, Task 5 review; was 45 pt). |
| Pages | One PDF page per book page, never spreads. Page 1 is right-hand. Even count. Minimum 20. | Help pages. |
| Maximum pages | Standard paper 440; Premium Lustre, Premium Matte, Mohawk Eggshell and proPhoto Pearl 240 | Help pages. |
| ImageWrap cover PDF | (1760 + spine) × 918 pt, one page | Fitted by the reader to sampled calculator values, not published. |
| ImageWrap cover trim | (1716 + spine) × 874 pt, with 22 pt of wrap on every edge | As above. |
| Cover safe inset | 18 pt from the trim; Blurb also advises keeping important content 1 in from the edges | Calculator and help pages. |
| Spine width | A step function of page count and paper, from the calculator only. Sampled: Standard paper 33 pt for 20 to 60 pages, 41 pt for 80 to 120, 54 pt for 160 to 200, and so on up to 89 pt. | Sampled every 20 to 40 pages; the exact steps are not yet known. |
| Colour | "CMYK (recommended) or sRGB" in the checklist; "requires PDF/X-3:2002" on another page | Blurb disagrees with itself. |
| Other rules | Fonts embedded; no crop or registration marks; no password; photos at 300 DPI, no more; pages PDF up to 2 GB; cover PDF up to 90 MB | Help pages. |
| Logo page | Blurb adds its own at the end. Nothing to design. | Help pages. |

**The spine table (decided).** Before the cover export is built, the calculator is queried to find the exact page counts where the spine steps for each paper (about 100 lookups). The table is built into Tidings with the date it was taken. The cover panel shows the spine width in use and lets the person type Blurb's own number over it; the checks note when an override is in use.

### The Blurb export

**Export → Blurb** writes two files into a folder the person chooses: `<book> pages.pdf` and `<book> cover.pdf`.

- **Pages:** one PDF page per book page at 855 × 864 pt. The trim box sits against the binding edge, which is the left edge on right-hand (odd) pages and the right edge on left-hand (even) pages, with 9 pt of bleed on the other three sides.
- **Cover:** one page: back, spine, front and wrap.
- No crop marks.

### The plain PDF (decided)

**Export → PDF** writes the same book without Blurb's rules: one PDF page per book page at the trimmed size, with options for bleed on all four sides and trim marks, and no separate cover file. An option adds the front and back cover as the first and last pages **(my call)**.

### How the PDF is made (decided)

1. The window lays out every page and produces a **print list**: for each page, the placed items in points. A photo item has its file, crop and target rectangle. A text item has each line already broken, with its position, font, size and colour. A fill has its rectangle and colour.
2. Rust takes the print list. For each photo it opens the original, applies the camera orientation, crops, and resamples down to 300 DPI at the printed size. It never enlarges. It embeds the result as a JPEG.
3. Rust embeds only the used characters of each font and writes the file with a progress bar ("Writing page 12 of 60") that can be cancelled. The file is written under a temporary name and renamed when finished.
4. Rust re-opens the finished file and checks the page count, every page size and every trim box before telling the person it is done.

### Colour (decided, with rules for the rest my call)

- Photos stay in **sRGB**, tagged with the sRGB profile. Tidings does not convert photos to CMYK; Blurb converts with its own profile.
- The file states Blurb's printing condition by embedding **Blurb's ICC profile** as its output intent, which is what PDF/X-3 asks for. It is not shipped inside Tidings: the person downloads it from Blurb once and Tidings remembers where it is.
- Black text is written as black ink only. Coloured text and a picked paper colour are written as sRGB. Black paper is written as Blurb's rich black (60/50/50/100) **(my call)**.
- Nothing in the first version is transparent. A PNG with transparency is flattened onto the paper colour.
- The exact demands of PDF/X-3:2002 (PDF version, the boxes, the required entries) are read from the standard, not from memory, as a task in the plan. The Rust PDF library is chosen in the plan against those demands, font subsetting and ICC embedding.

### Proving it (decided)

The export is the **first working milestone**. An early build writes a small test book (20 pages and a cover) and the owner uploads it to Blurb's PDF uploader and reports what its check says. The rest of the editor is built after that passes.

### Print checks

The **Checks** panel lists problems, each with a link to its page. Errors block the Blurb export; warnings do not.

| Check | Level |
|---|---|
| A placed photo's file is missing | Error |
| The page count is odd, below 20, or above the paper's maximum | Error |
| A photo prints below 150 DPI | Warning |
| A photo prints below 100 DPI | Error **(my call; the builder may tune both numbers)** |
| A frame stops short of the bleed edge but past the trim, so a sliver of paper may show | Warning |
| Text is outside the safe line or inside the fold inset | Warning |
| A frame crosses the fold | Note |
| An empty frame | Warning |
| Text does not fit its box | Warning |
| Spine text on a spine too narrow for it | Warning |
| A character the font cannot draw (`unsupported-character`) | Error |
| A cover with nothing on it (`cover-empty`) | Warning |
| The spine width is typed in by hand, or the built-in table is older than a year | Note |
| Photos in the library that are on no page | Note |

## 11. Look and feel

Tidings copies Owlbum's tokens, base rules, controls and icons (section 5) and follows `docs/visual-language.md` and `docs/09-visual-design.md` in the Owlbum repository. It keeps **Owlbum's amber accent (decided)**.

- The two style tests come too: no colour, layer or duration outside `tokens.css`, and every colour pair checked for contrast.
- Owlbum-only tokens (histogram, score, crop minimap, edit markers) are removed. The `ow-` class prefix becomes `td-`.
- **New tokens for Tidings (my call)**, in the same style and in both themes. None of them reuses amber (on, primary, progress) or blue (selected) for a new meaning:
  - `--paper-edge`: the hairline round a page on the stage.
  - `--guide-trim`, `--guide-safe`, `--guide-fold`: neutral lines, solid, dashed and dotted, so they are told apart by shape and not colour.
  - `--guide-bleed-shade`: the dimmed area outside the trim.
  - `--guide-snap`: the line shown while an edge snaps. One new hue, a pink, checked for 3:1 against white, black and mid-grey paper.
  - `--drop-target`: a dashed `--text` outline with a `--panel-3` tint on a frame that will take the drop.
- Every page-level state has words or an icon as well as a colour: **Missing**, **Low resolution**, **Locked**, **Empty**.
- Words follow Owlbum: "photo", "page", "book", "favourite"; buttons are verbs ("Export PDFs", "Find photos…", "Remove from book"); errors say what failed and why.
- All interface text lives in `ui/src/text/` as in Owlbum, English only for now, so it can be translated later.

### The icon (decided)

Tidings' icon is a magpie drawn the way Owlbum's owl is: gold, on the same dark rounded tile with a gold rim, with the gold and tile colours taken from Owlbum's icon. It is perched in profile, with its long tail and its pale belly and shoulder patch, so it still reads at 32 px. The drawing is hand-written SVG in `src-tauri/icons/source.svg`; every icon size is made from a 1024 px render of it with `tauri icon`, keeping only the files `tauri.conf.json` lists. If the owner later supplies a magpie picture, it replaces the drawing.

## 12. Installing and updating (decided)

- Installers as Owlbum's: a per-user NSIS installer on Windows, and `.deb` and AppImage on Linux.
- The **automatic updater is in the first version**, built as Owlbum's is (`tauri-plugin-updater`, signed updates, a `latest.json` feed on GitHub). It is a requirement for publishing.
- Creating the signing key, and publishing the first release, are steps the owner triggers. The private key never goes in the repository.
- Tidings accepts `.tidings` files and photo paths on its command line and is single-instance, so a second launch passes its arguments to the open window.

## 13. Wishes from Owlbum

None of these blocks the first version. They are changes in the Owlbum repository, for the owner to decide.

1. **Send to Tidings:** a command that launches Tidings with the selected photos' paths. Tidings' side (command-line paths, single instance) is ready for it.
2. **Drag on Linux** (Owlbum issue 240).
3. **Edits that travel:** a way to drag or copy several photos with their Owlbum edits applied, since today only **Save as…** and the single-photo copy carry them.
4. **Stars without sidecars:** stars reach Tidings only when the album keeps `.xmp` files, which is off by default. Tidings works without them; a star that travelled with a drag would let favourites follow automatically.

## 14. Third-party notices

The owner decided: no code from the Photobook Editor repository, and open-source libraries are fine with their notices. Following from that **(my call, for the owner to confirm)**:

- Code copied from Owlbum is MIT, "Copyright (c) 2026 Owlbum contributors". Tidings keeps that line in `notices/owlbum.txt`.
- The Lucide icons need `notices/lucide.txt` (ISC), as in Owlbum.
- The three book fonts need their Open Font Licence texts.
- Rust crates and npm packages are listed by a generated notices file shown in **About**, as Owlbum does.

## 15. Order of work

A plan will break this down. The intended order **(my call)**:

1. The repository, the shell, Owlbum's look, the check script, and the facts to verify: Blurb's numbers, the spine table, PDF/X-3, the font question, the ICC profile, and how drags are built. The design needs files dropped from outside onto a particular frame as well as drags inside the window (library to frame, frame to frame, the page strip); in Tauri 2 on Windows these two kinds may not both work through the browser's own drag and drop, so check how Owlbum builds its drags and what Tauri's drag-drop setting allows.
2. The PDF export from a generated test book, and the owner's test upload to Blurb.
3. The book file and photos in (all the ways in section 7, XMP, thumbnails).
4. The spread editor.
5. The draft.
6. The cover.
7. Checks and Preview.
8. Installers and the updater.

## 16. Left to the builder

- The exact shapes of the added layouts for 3, 5, 7 and 8 photos.
- The draft's thresholds (what counts as a panorama, how many photos per page, the DPI below which a photo gets a small frame).
- The Rust PDF, image and font libraries, chosen against the constraints in section 10.
- The book file's table layout and the JSON document's field names.
- Keyboard shortcuts, following Owlbum's where the same action exists.

## 17. Decisions made after the design was approved

The owner answered three more rounds of questions on 2026-12-06 and pointed at their past Blurb books. Where this section and an earlier one disagree, this section is right.

### What the owner's past books show

Eight BookWright books and a folder of saved layouts were read (read-only) in the owner's NAS archive of old books.

- Books run 80 to 160 pages and hold 400 to 940 photos.
- A page usually has 4 to 7 photos. Six is the most common. Some pages have 16 to 25.
- The saved layouts are grids: 2 × 2, 2 × 3, 3 × 2, 5 × 5, 9 × 9, a 4 × 4 across a spread, a single large photo, two side by side, a full spread, a grid with a caption under each photo, and a page of a heading over two columns of text.
- Most pages are white. About 20 pages in each book are black, and one book is black throughout.
- Most layouts draw a 1 pt white line round each photo.
- Text is Arial: a caption line at the foot of the page, and captions under photos.
- Covers are ImageWrap on Premium Matte or Premium Lustre paper (one older book has a dust jacket).
- The cover widths in the files (1793, 1801, 1814 and 1826 pt) match "1760 plus the spine" from section 10, and every page is 855 × 864 pt.

### Decided by the owner

- **Size:** Tidings is built and tested for 1,000 photos and 240 pages.
- **The gallery** is the owner's saved layouts, recreated from the `MyLayouts` files (JSON, in points, for this page size): large single, side by side, 2 × 2, 2 × 3, 3 × 2, the mixed 2 × 2 with text, 5 × 5, the grid with a caption under each photo, 9 × 9, 4 × 4 across a spread, full spread, and the two-column text page. Layouts for 3, 5, 7 and 8 photos are added. Plain grids with no caption line are added too, so the dense end of the density setting is not stopped at 8 a page: `grid-3x3` (9), `ten`, `eleven`, `grid-3x4` and `grid-4x3` (12 both ways) and `grid-4x4` (16).
- **Layouts can hold text places** as well as photo frames: a caption line at the foot of the page, a caption under each photo, a heading and columns.
- **Saving layouts:** the page being edited can be saved as a layout and used in any book. Saved layouts are small files in Tidings' data folder.
- **Draft density:** about 5 or 6 photos a page by default, with a setting from roomy (2 to 3) to dense (9 or more).
- **Title page:** the draft makes page 1 a title page (the book's name, an optional subtitle, optionally one photo). Photos start on page 2.
- **Default look:** white paper, a margin of half an inch, an eighth of an inch between photos. Full-bleed pages are for favourites and panoramas.
- **Paper colour per page**, with the book's colour as the default.
- **Photo border:** a book setting, none or a thin line in a chosen colour, 1 pt white by default. Any page or photo can turn it off. This is in the first version.
- **Page text is Latin-alphabet only.** The editor marks a character the font lacks as it is typed, well before export.
- **Caption suggestions** also offer the photo's date and place name.
- **Exporting with warnings:** the list is shown once with **Export anyway** and **Review**. Errors still block the Blurb export.
- **New book** suggests `Documents\Tidings` the first time, then the folder used last, and preselects Premium Matte paper.
- **Inter** is the default font for page text.
- **Old `.blurb` books are not imported.**
- **Inter's static font files** may be downloaded from Inter's official release for the build.

### My calls, not yet confirmed by the owner

The owner closed the questions before answering these, so each stands as the designer's choice and can be overruled.

- **Group by:** the draft starts a new page when the day changes, or the month for a book spanning more than about two months; the setting is day, month or none.
- **Footer line:** when a layout has a caption line at the foot of the page, the draft can fill it with the page's dates and place ("14 to 16 April 2026 · Kyoto"). Off by default.
- **Dropping into a grid:** dropping onto a photo swaps or replaces it. Dropping between two photos inserts it and moves the following photos along; the last moves to **Not placed** when the page is full.
- **Removing a photo** leaves its frame empty. **Tidy page** picks a layout for the photos that remain.
- **The cover's front and back** can use the layout gallery, as well as the two starting designs.
- **Text boxes are plain text:** paragraphs, with one font, size and colour for the whole box.
- **After a Blurb export:** **Show in folder** and **Open Blurb's uploader**, which opens Blurb's page in the browser only when clicked.
- **Printed page numbers** keep waiting for a later version.
- **Spine text floor:** text goes on the spine only when it is at least 36 pt wide (Tidings' own figure, not Blurb's; one constant in `ui/src/book/cover.ts`).
- **Photos per page within a day:** at most the density setting (the draft's "aim"); allowing one more is an option for the owner.
- **Plain-PDF cover pages** differ in size from the inner pages, by design.
- **Still to confirm:** points for border width and text size, the layout gallery at the bottom, and paper as a drop-down.
- **Side panel sections, Settings and Book settings** (2026-12-07): the side panel's sections fold, move (menu or drag) and hide, remembered for the whole program; a Settings dialog holds the program's settings; a Book settings dialog holds the book-wide settings made once, and the Book panel becomes a summary. The calls are in `docs/superpowers/specs/2026-12-07-window-round-design.md`, sections 3 to 5. Built as written, with these details of mine: a panel's loose controls sit in a first section named for it, the Draft panel's Back, photo count and actions stay outside its sections so folding never hides Make the draft, "N hidden" at a panel's foot opens a menu of those sections and Show all, both dialogs close with Done as well as Escape and their close button, and Ctrl+Z and Ctrl+Y work inside Book settings.

