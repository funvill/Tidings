# Book File and Photos In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can make a new book file, open it again, and fill its library with photos from Owlbum, Explorer, the clipboard and a file picker, with Owlbum's info read from XMP.

**Architecture:** The book lives in the window as a plain TypeScript model (`ui/src/book/`) held in a zustand store with undo and autosave. Rust (`tidings-core`) owns the `.tidings` SQLite file, reads each photo's facts and XMP, and makes thumbnails served over a `tidings://` protocol. The window talks to Rust only through `ui/src/api/tauri.ts`, which has a fake for tests.

**Tech Stack:** As the first plan, plus `rusqlite` (bundled SQLite), `quick-xml` (for the XMP reader copied from Owlbum), `arboard` and `clipboard-win` (clipboard), `tauri-plugin-dialog`, `tauri-plugin-single-instance`, all at Owlbum's versions.

**Spec:** [docs/design.md](../design.md), sections 5, 6 ("The book file", "Missing photos"), 7, 8 ("The library") and 17. Facts: [docs/print-facts.md](../print-facts.md) (the drag findings).

## Global Constraints

- All of the first plan's Global Constraints apply (commit identity, no push, Owlbum read-only, no photo-tool code, tokens only, text in `ui/src/text/`, points, the gate `scripts/check.sh`).
- Originals are never changed, moved or deleted, and nothing is ever written beside a photo.
- Tidings never writes XMP.
- Built and tested for 1,000 photos and 240 pages.
- File types accepted: `.jpg .jpeg .png .webp .tif .tiff` everywhere; `.heic .heif .avif` only when the system can decode them (Windows codecs), otherwise reported as unreadable. RAW and video extensions are refused with the reason "Tidings can't use RAW files or videos".
- Only `ui/src/api/tauri.ts` imports from `@tauri-apps/*`.
- Rust types that reach the window are exported with ts-rs; `bash scripts/bindings.sh` regenerates them and a test fails when they are stale.
- Words: "photo", "book", "page", "favourite". Buttons are verbs. Errors say what failed and why.

## Review Focus

1. **Adding a photo that is already in the library** (same path, any letter case on Windows): nothing is added; the existing tile is selected. Task 3 and Task 6.
2. **A book whose photos have moved** (opened on another computer): the book opens, tiles show Missing, nothing is dropped. Task 7.
3. **A broken or foreign file opened as a book** (a text file renamed `.tidings`, or a book made by a newer Tidings): a plain message, no crash, the file is not modified. Task 2.
4. **A sidecar with a rating of 3, or malformed XML:** not a favourite; a bad sidecar is ignored and the photo still imports. Task 3.
5. **Pasting when the clipboard holds nothing usable** (plain prose, an empty clipboard): a toast "Nothing to paste: copy photos in Owlbum first", no error. Task 5.

## File Structure

```
crates/tidings-core/src/
  appdata.rs          data folder, settings.json (theme, recent books, last folder, window)
  bookfile.rs         the .tidings SQLite file
  xmp.rs              copied from Owlbum (reader only)
  import.rs           PhotoRecord from a file; folder expansion; type rules
  thumbs.rs           thumbnail cache
src-tauri/src/
  commands.rs         (extend) book_*, photos_*, settings_*
  protocol.rs         tidings://thumb/<id>, tidings://preview/<id>
  clipboard.rs        what the clipboard holds
ui/src/
  book/model.ts       Book, Page, Frame, TextBox, LibraryPhoto, newBook
  book/store.ts       zustand store: book, library, selection, undo/redo, autosave
  api/tauri.ts, api/fake.ts
  text/library.ts, text/book.ts
  app/BookWindow.tsx  the three-column shell
  library/Library.tsx, PhotoTile.tsx, PhotoDetails.tsx
  app/NewBookDialog.tsx, StartScreen.tsx (extend)
```

---

### Task 1: The book model and store (TypeScript)

**Files:** Create `ui/src/book/model.ts`, `ui/src/book/model.test.ts`, `ui/src/book/store.ts`, `ui/src/book/store.test.ts`.

**Interfaces — Produces:**
```ts
// model.ts — plain data, JSON-serialisable, lengths in points
export const BOOK_FORMAT = 1;
export type Color = { kind: 'srgb'; r: number; g: number; b: number } | { kind: 'black' } | { kind: 'white' };
export interface Rect { x: number; y: number; w: number; h: number }
export interface Crop { x: number; y: number; w: number; h: number }      // fractions 0..1 of the upright photo
export interface TextStyle { family: 'Inter' | 'Source Serif 4' | 'Caveat'; bold: boolean; size: number; color: Color; align: 'left' | 'centre' | 'right' }
export interface Frame { id: string; rect: Rect; photoId: string | null; crop: Crop | null; caption: string; border: boolean | null }  // border null = follow the book
export interface TextBox { id: string; rect: Rect; text: string; style: TextStyle; role: 'free' | 'footer' | 'heading' | 'column' }
export interface Spread { id: string; frames: Frame[]; texts: TextBox[]; layoutId: string | null; editedByHand: boolean; locked: boolean;
                          paper: { left: Color | null; right: Color | null } }   // null = the book's colour
export interface BookSettings { paper: Paper; paperColor: Color; margin: number; gap: number;
                                border: { on: boolean; width: number; color: Color }; captionStyle: TextStyle; textStyle: TextStyle; spineOverride: number | null }
export interface Book { format: number; id: string; title: string; subtitle: string; settings: BookSettings; spreads: Spread[]; cover: Spread; draft: { seed: number; density: number; groupBy: 'day' | 'month' | 'none' } | null }
export function newBook(title: string, paper: Paper): Book;
export function pageCount(book: Book): number;                 // 2 * spreads.length - 2
export function spreadPages(book: Book, index: number): { left: number | null; right: number | null };
export function usedPhotoIds(book: Book): Map<string, number>; // photo id → times placed (cover included)
```
- Spread coordinates: the origin is the top-left of the **left page's trim**; the fold is at x = 846; the right page's trim ends at x = 1692; y runs 0 to 846. Bleed is outside those bounds. The first spread has only a right page and the last only a left page.
- `newBook`: 11 spreads (20 pages), white paper, `margin: 36`, `gap: 9`, border on, 1 pt, white; `captionStyle` Inter regular 9 pt; `textStyle` Inter regular 11 pt; text colour `{kind:'black'}`.

```ts
// store.ts
export interface LibraryPhoto { /* the generated PhotoRecord binding from Rust, Task 3 */ }
export interface BookState {
  path: string | null; book: Book | null; library: LibraryPhoto[]; selection: { photos: string[] };
  canUndo: boolean; canRedo: boolean; saveState: 'saved' | 'waiting' | 'saving' | 'failed';
  open(path: string, book: Book, library: LibraryPhoto[]): void; close(): void;
  change(label: string, fn: (draft: Book) => void): void;   // one undo step
  undo(): void; redo(): void;
  setLibrary(photos: LibraryPhoto[]): void;
}
export const useBook: UseBoundStore<StoreApi<BookState>>;
export function startAutosave(save: (bookJson: string) => Promise<void>, delayMs?: number): () => void;  // default 1000
```
`change` clones structurally (use `immer`, same major as is current), pushes the previous book on the undo stack (limit 200), clears redo. Library changes are not undo steps.

- [ ] **Step 1: Failing tests** — `model.test.ts`: `newBook('A','premium-matte')` has `format 1`, 11 spreads, `pageCount` 20; `spreadPages(book,0)` is `{left:null,right:1}`, `spreadPages(book,1)` is `{left:2,right:3}`, last is `{left:20,right:null}`; `usedPhotoIds` counts a photo placed twice as 2; `JSON.parse(JSON.stringify(book))` deep-equals `book`. `store.test.ts`: `change` then `undo` restores the earlier title and `canRedo` is true; a new `change` clears redo; 201 changes keep only 200 undo steps; `startAutosave` with fake timers calls `save` once, 1000 ms after the last of three quick changes, with the latest JSON; a rejecting `save` sets `saveState` to `'failed'` and the next change retries.
- [ ] **Step 2: Run and see them fail.** `npm --prefix ui test -- book/`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.** `bash scripts/check.sh`
- [ ] **Step 5: Commit**

---

### Task 2: The book file and the data folder (Rust)

**Files:** Create `crates/tidings-core/src/bookfile.rs`, `appdata.rs`; extend `error.rs`.

**Interfaces — Produces:**
```rust
pub enum BookError { NotABook { path: String }, NewerFormat { path: String, found: u32, supported: u32 }, Io { path: String, reason: String }, Busy { path: String } }
pub const BOOK_FORMAT: u32 = 1;
pub struct BookFile { /* private; holds the connection */ }
impl BookFile {
    pub fn create(path: &Path, doc_json: &str) -> Result<BookFile, BookError>;   // refuses to overwrite an existing file
    pub fn open(path: &Path) -> Result<BookFile, BookError>;
    pub fn doc(&self) -> Result<String, BookError>;
    pub fn save_doc(&mut self, doc_json: &str) -> Result<(), BookError>;          // one transaction
    pub fn photos(&self) -> Result<Vec<PhotoRecord>, BookError>;                  // in the order added
    pub fn add_photos(&mut self, photos: &[PhotoRecord]) -> Result<(), BookError>;
    pub fn update_photo(&mut self, photo: &PhotoRecord) -> Result<(), BookError>;
    pub fn remove_photos(&mut self, ids: &[String]) -> Result<(), BookError>;
    pub fn add_pasted(&mut self, png: &[u8]) -> Result<String, BookError>;        // returns the pasted picture's id
    pub fn pasted(&self, id: &str) -> Result<Vec<u8>, BookError>;
    pub fn save_copy(&self, to: &Path) -> Result<(), BookError>;
}
// appdata.rs
pub fn data_dir() -> PathBuf;   // %LOCALAPPDATA%\TidingsData, ~/.local/share/tidings; TIDINGS_DATA_DIR overrides (tests)
pub struct Settings { pub theme: String, pub recent_books: Vec<String>, pub last_folder: Option<String> }   // serde + TS
pub fn load_settings() -> Settings;                 // defaults when missing or unreadable
pub fn save_settings(s: &Settings) -> std::io::Result<()>;   // write settings.json.part then rename
pub fn note_recent(path: &str);                     // moves to the front, keeps 12
```
`PhotoRecord` is defined in Task 3; for this task define it in `import.rs` as the struct below and store it as one JSON column plus `id` and `path` columns. Tables: `meta(key, value)` with `format` and `app`; `doc(id=1, json)`; `photos(id, path, ord, json)`; `pasted(id, png)`. A file that is not SQLite, or lacks `meta.app = 'tidings'`, is `NotABook`. `format > BOOK_FORMAT` is `NewerFormat` and the file is not written to.

- [ ] **Step 1: Failing tests** — create then open returns the same doc; `create` on an existing path is `Io`; a text file named `x.tidings` is `NotABook` and its bytes are unchanged afterwards (Review Focus 3); a file with `format = 2` is `NewerFormat { found: 2, supported: 1 }` and unchanged; `add_photos` then `photos` keeps order; `remove_photos` removes only those ids; `add_pasted` round-trips the bytes; `save_copy` makes a file that opens with the same doc and photos; settings: missing file gives defaults (`theme = "system"`), `note_recent` twice with the same path keeps one entry at the front, 13 paths keep 12; a corrupt `settings.json` gives defaults and is not deleted.
- [ ] **Step 2: Run and see them fail.** `cargo test -p tidings-core bookfile appdata`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 3: Reading a photo (Rust)

**Files:** Create `crates/tidings-core/src/xmp.rs` (copied from `C:\Users\funvill\Documents\git\Owlbum\crates\owlbum-core\src\xmp.rs`, reader parts only), `import.rs`; extend `fixtures.rs`; add "Owlbum" to `notices/owlbum.txt` if not already covering it.

**Interfaces — Produces:**
```rust
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PhotoInfo { pub title: String, pub notes: String, pub keywords: Vec<String>, pub people: Vec<String>, pub place: String, pub alt_text: String, pub rating: Option<u8> }
#[derive(Serialize, Deserialize, TS, Clone, Debug, PartialEq)]
pub struct PhotoRecord {
    pub id: String,                 // a new UUID
    pub source: PhotoSource,        // File { path } | Pasted { id }
    pub file_name: String, pub bytes: u64, pub modified: i64,          // unix seconds
    pub width: u32, pub height: u32,                                   // upright, in pixels
    pub taken: Option<String>,      // ISO 8601 local time from EXIF DateTimeOriginal, no zone
    pub info: PhotoInfo, pub favourite: bool,
}
pub enum Refused { Raw, Video, NotAPicture, Unreadable(String) }
pub fn classify(path: &Path) -> Result<(), Refused>;                    // by extension
pub fn expand(paths: &[PathBuf]) -> Vec<PathBuf>;                       // folders become the pictures inside them and their subfolders, sorted by path
pub fn read_photo(path: &Path) -> Result<PhotoRecord, Refused>;
pub fn read_info(path: &Path) -> PhotoInfo;                             // sidecar "<file name>.xmp" first, else XMP inside the file, else empty
pub fn same_file(a: &str, b: &str) -> bool;                             // path equality; case-insensitive on Windows
```
`favourite` starts as `info.rating >= Some(4)`. Take Owlbum's EXIF date and orientation reading and its header-only dimension reading where they fit (read-only copy).

- [ ] **Step 1: Failing tests** — a generated JPEG with EXIF orientation 6 and `DateTimeOriginal 2026:04:14 09:30:00` gives upright `width < height` and `taken == Some("2026-04-14T09:30:00")`; a sidecar `IMG.jpg.xmp` with `dc:title` "Kiyomizu", `dc:description`, `xmp:Rating` 5, two `dc:subject`, one `Iptc4xmpExt:PersonInImage`, `Iptc4xmpCore:Location` "Kyoto" fills every field and `favourite` is true; rating 3 is not a favourite; rating 4 is; malformed sidecar XML gives empty info and the photo still reads (Review Focus 4); `IMG.xmp` (Lightroom's name) is ignored; XMP inside the JPEG is read when there is no sidecar, and the sidecar wins when both exist; `classify("a.CR2")` is `Raw`, `"a.mp4"` is `Video`, `"a.txt"` is `NotAPicture`; a text file named `.jpg` is `Unreadable`; `expand` of a folder with a subfolder returns pictures from both, sorted, and skips `.xmp` and `.txt`; `same_file("C:\\a\\B.jpg","c:\\A\\b.JPG")` is true on Windows.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Run `bash scripts/bindings.sh`.
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 4: Thumbnails, the protocol and the settings move (Rust and shell)

**Files:** Create `crates/tidings-core/src/thumbs.rs`, `src-tauri/src/protocol.rs`; modify `src-tauri/src/lib.rs`, `src-tauri/src/theme.rs`, `src-tauri/tauri.conf.json` (CSP allows `tidings:` and `http://tidings.localhost` for images), `ui/src/app/theme.ts`.

**Interfaces — Produces:**
```rust
pub enum ThumbSize { Small /* 512 px long edge */, Preview /* 2048 px */ }
pub fn thumb(data_dir: &Path, source: &Path, bytes: u64, modified: i64, size: ThumbSize) -> Result<PathBuf, Refused>;   // makes it if missing; JPEG; upright; sRGB
pub fn thumb_from_png(data_dir: &Path, key: &str, png: &[u8], size: ThumbSize) -> Result<PathBuf, Refused>;
```
Cache files live in `<data>/thumbs/<first two hex>/<key>_<s|p>.jpg` where the key is a hash of path, size and modified time. Protocol: `tidings://thumb/<photo id>` and `tidings://preview/<photo id>` look the id up in the open book, return the JPEG with a long cache header, and return 404 for an unknown id or a missing source file. Commands `settings_get() -> Settings` and `settings_set(settings)`. The theme setting moves from `localStorage` to `Settings.theme`; at startup Rust reads it and sets the window theme and background before the page draws; `settings_set` with a new theme updates the native window theme at once (this closes the gap parked from the first plan).

- [ ] **Step 1: Failing tests** — `thumb` of a 3000 × 2000 fixture is 512 × 341 (±1); a second call returns the same path without rewriting (compare modified times); a changed `modified` makes a new file; an orientation-6 source gives an upright thumbnail; a vanished source is `Refused::Unreadable`; a protocol unit test (handler function called directly) returns 404 for an unknown id. UI: `theme.test.ts` updated so `applyTheme` reads and writes through `api.settings`.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 5: Commands, the clipboard, drops and the API layer

**Files:** Modify `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, capabilities; create `src-tauri/src/clipboard.rs`, `ui/src/api/tauri.ts` (extend), `ui/src/api/fake.ts`, `ui/src/api/index.ts`.

**Interfaces — Produces:**
```rust
#[tauri::command] book_new(path: String, doc_json: String) -> Result<(), Problem>
#[tauri::command] book_open(path: String) -> Result<OpenedBook, Problem>          // { doc_json, photos: Vec<PhotoRecord>, missing: Vec<String> /* ids */ }
#[tauri::command] book_close()
#[tauri::command] book_save_doc(doc_json: String) -> Result<(), Problem>
#[tauri::command] book_save_copy(to: String) -> Result<(), Problem>
#[tauri::command] photos_add(paths: Vec<String>) -> Result<AddResult, Problem>     // { added: Vec<PhotoRecord>, already: Vec<String> /* ids */, refused: Vec<RefusedFile> /* { name, reason } */ }
#[tauri::command] photos_paste() -> Result<AddResult, Problem>
#[tauri::command] photos_remove(ids: Vec<String>) -> Result<(), Problem>
#[tauri::command] photos_set_favourite(id: String, favourite: bool) -> Result<(), Problem>
#[tauri::command] photos_read_info_again(ids: Vec<String>) -> Result<Vec<PhotoRecord>, Problem>
#[tauri::command] pick_photos() -> Vec<String>;  pick_book() -> Option<String>;  pick_new_book(suggested_name: String) -> Option<String>
pub struct Problem { pub kind: String, pub detail: String }
// events: "files-dropped" { paths: Vec<String>, x: f64, y: f64 }  (window coordinates, CSS pixels)
//         "open-request"  { books: Vec<String>, photos: Vec<String> }   (command line and second launches)
```
- The open book is one `Mutex<Option<BookFile>>` in Tauri state.
- `photos_paste` (in `clipboard.rs`): a file list on the clipboard → those files; else a picture → encode as PNG, `add_pasted`, make a `PhotoRecord` with `source: Pasted`, `file_name: "Pasted picture.png"`, no date; else text → each line that is the path of an existing picture; else `Problem { kind: "NothingToPaste" }` (Review Focus 5). Use `arboard` for pictures and text, `clipboard-win` for the Windows file list, and the GTK formats Owlbum uses on Linux (`x-special/gnome-copied-files`, `text/uri-list`).
- Drops: follow the approach `docs/print-facts.md` recommends (its "Drags in Tauri 2" section) so that outside file drops report a position while drags inside the window keep working.
- Command line: paths ending `.tidings` are books, others are photos; `tauri-plugin-single-instance` forwards a second launch's arguments as `open-request`. Default save folder suggested by `pick_new_book` is `Settings.last_folder` or `Documents\Tidings` (created on first use).
- `ui/src/api/index.ts` exports `api`, typed with the generated bindings; under Vitest it is `fake.ts`, an in-memory implementation good enough for the UI tests (it keeps a book, a library, settings, and lets a test queue what `photos_paste` and the pickers return and emit `files-dropped`).

- [ ] **Step 1: Failing tests** — Rust (functions behind the commands, with a temp data dir): `photos_add` of two pictures, a `.cr2` and a `.txt` returns 2 added and 2 refused with reasons; adding the same path again returns it under `already` and adds nothing (Review Focus 1); `book_open` of a book whose photo file was deleted lists its id in `missing`; a clipboard classifier unit test: file list wins over picture wins over text; text `"hello"` is `NothingToPaste`; text of two lines where one is an existing picture adds one; argument parsing splits books from photos. TypeScript: the fake satisfies the same interface (`satisfies Api`) and a round trip `book_new → photos_add → book_open` works in it.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.** Regenerate bindings.
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**

---

### Task 6: Start screen, New book, the book window and the library

**Files:** Modify `ui/src/app/App.tsx`, `StartScreen.tsx`; create `NewBookDialog.tsx`, `BookWindow.tsx`, `ui/src/library/Library.tsx`, `PhotoTile.tsx`, `PhotoDetails.tsx`, `ui/src/text/library.ts`, `ui/src/text/book.ts`, tests beside each, and their CSS.

**What it does:**
- **Start screen:** recent books (name, folder with a middle ellipsis, missing ones marked "Not found" with **Remove from list**), primary **New book**, **Open…**. The **Write the Blurb test book…** button moves into a "…" menu.
- **New book dialog:** name (required), paper (`Select`, Premium Matte preselected), **Choose where to save…** showing the chosen path; **Create book** is the primary button. A taken file name is refused by the picker.
- **Book window:** top bar (book title, save state "Saved" / "Saving…" / "Couldn't save: <reason>" with **Try again**, Undo, Redo, "…" menu with **Save a copy…**, **Rename…**, **Close book**, theme); three columns with Owlbum's 6 px splitters: library (min 220), stage placeholder ("Pages come next") and side panel placeholder; widths remembered in settings.
- **Library:** `Segmented` **All / Not placed / Favourites** with counts; a virtualised grid of square tiles on `--stage` (only visible rows are in the DOM; it must stay smooth with 1,000 photos); each tile shows `tidings://thumb/<id>`, a gold star badge bottom right for favourites, a count badge top right when used more than once, and a **Missing** badge with an icon when the file is gone. Click selects (blue `--select` outline inside the tile), Ctrl-click and Shift-click extend, Ctrl+A selects all, arrow keys move. **Add photos…** button; Ctrl+V pastes; dropping files anywhere on the library adds them. After any add: a toast "Added 12 photos" (plus "3 were already in the book" when so), and when files were refused a toast with **Show** opening a dialog that lists each name and reason in selectable text. `NothingToPaste` shows the toast "Nothing to paste: copy photos in Owlbum first".
- **Details** (below the grid when one photo is selected): file name (middle ellipsis), date, pixel size, title, notes, keywords, people, place, alt text, "Used on pages 4, 12" or "Not placed"; a **Favourite** toggle (S), **Remove from book** (Delete; a confirming dialog when the photo is placed: "Remove 3 photos from the book? 2 are on pages and will leave empty frames." with **Remove from book** and **Keep**), **Read info again**.
- `Ctrl+Z` / `Ctrl+Y` undo and redo; `F6` moves between regions.

**Interfaces — Consumes:** `useBook`, `startAutosave`, `api`, `usedPhotoIds`. **Produces:** `<BookWindow />`, `<Library />`, and in the store `selection.photos`.

- [ ] **Step 1: Failing tests** (Testing Library, the fake api, axe on each screen): New book with a name and a chosen path calls `book_new` and shows the book window with the title; an empty name keeps **Create book** disabled with a tooltip saying why; the library shows a tile per photo and the three counts; choosing **Favourites** shows only favourites; pressing S on a selected tile toggles the star and calls `photos_set_favourite`; Ctrl+V with two queued photos adds two tiles and shows "Added 2 photos"; adding a duplicate shows "1 was already in the book" and selects it (Review Focus 1); a refused file shows the toast with **Show** and the dialog lists its reason; `NothingToPaste` shows its toast (Review Focus 5); a `files-dropped` event adds tiles; with 1,000 photos fewer than 200 tiles are in the DOM; Delete on a placed photo shows the confirming dialog and **Keep** changes nothing; a change to the book shows "Saving…" then "Saved"; a failing save shows "Couldn't save" with **Try again**; no serious axe findings on the start screen, dialog and book window.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Run the app** (`npm --prefix ui run app:dev`): make a book, add the fixture photos by picker, close and reopen it. Report exactly what was and wasn't verified.
- [ ] **Step 6: Commit**

---

### Task 7: Missing photos and Find photos…

**Files:** Create `crates/tidings-core/src/relink.rs`; modify `commands.rs`, `api`, `Library.tsx`, `text/library.ts`; tests.

**Interfaces — Produces:**
```rust
pub struct Relinked { pub id: String, pub new_path: String }
/// For each missing photo, looks under `folder` (and its subfolders) for a file with the same name; with several, prefers the same size in bytes.
pub fn find_photos(missing: &[PhotoRecord], folder: &Path) -> Vec<Relinked>;
#[tauri::command] photos_find(folder: String) -> Result<FindResult, Problem>   // { relinked: Vec<PhotoRecord>, still_missing: usize }
#[tauri::command] photos_check_missing() -> Result<Vec<String>, Problem>      // ids missing now
```
The library shows a banner (Owlbum's `Banner`, warning tone, even border, icon and words) when any photo is missing: "12 photos can't be found. They may have moved." with **Find photos…** (a folder picker). After it runs: a toast "Found 10 photos. 2 are still missing." Missing photos stay in the library and in their frames. Missing state is checked on open and when the window regains focus.

- [ ] **Step 1: Failing tests** — Rust: three missing photos, a folder holding two of them in a subfolder → two relinked with new paths; two candidates with the same name → the one with the matching size wins; no match leaves it missing; relinked records are saved in the book file. UI: the banner shows the count and disappears when nothing is missing; the toast text matches; a missing tile keeps its place and shows the **Missing** badge (Review Focus 2).
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the gate.**
- [ ] **Step 5: Commit**
