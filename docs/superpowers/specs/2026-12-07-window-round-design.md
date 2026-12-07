# Window round: faster photos, icon, side panel sections, Settings and Book settings

Asked by the owner on 2026-12-07, after the first real-window check:

> - The images load slowly. look into ways to optimize
> - Needs a app icon
> - The right side bar needs to be split into categories that can be moved around or hidden,
> - Add a settings button - A place for the whole program settings, such as theme
> - Add a project settings button - This settings page are for the settings for this specific book. This allows us to hide elements from the side bar that users will only use once when setting up the book

The owner asked not to be asked questions, so every call below is mine and is marked as such in `docs/design.md` §17.

## 1. Photos load faster (my calls)

- Measure first. Time a cold thumbnail and a cold preview of a real 12 MP JPEG (the 2023 photos), and time a warm one, before changing anything; report before and after.
- Likely wins, in the order to try them:
  1. Decode a JPEG already scaled down: DCT scaling to 1/2, 1/4 or 1/8 while decoding, so a thumbnail never decodes all 12 MP.
  2. Use a fast resize filter for screen sizes; print quality stays for the PDFs.
  3. Make the library's thumbnails in the background as soon as a book opens or photos are added, nearest-first, so scrolling finds them made.
  4. Let as many decodes run at once as the machine has cores, less one.
  5. The page asks only for what is on screen (`loading="lazy"`, `decoding="async"`), and the stage shows the small thumbnail at once and swaps in the preview when it is ready.
- The thumbnail cache key carries a pipeline version; bump it if the pictures change, so old cached ones are not served.
- Printing is not touched: PDFs keep the full-quality path.

## 2. The app icon (my call)

Design §11 says the owner would supply a magpie picture. The owner has now asked for an icon outright, so Tidings gets a drawn one: **a magpie in Owlbum's style** — gold (#D4A537-ish, matched to Owlbum's icon), flat shapes with dark outlines, on Owlbum's dark rounded tile with a gold rim. The source is an SVG kept in the repo (`src-tauri/icons/source.svg`), and every icon size is made from it with `tauri icon`. If the owner later supplies a picture, it replaces the SVG.

## 3. The side panel in sections (my calls)

- Each panel (Book, Page, Photo, Text, Cover, Draft) is made of **sections**, each with a heading. Today's `Group`s become sections; loose controls at the top of a panel go in a first section named for the panel (such as "Photo").
- A section's heading:
  - folds and unfolds it (click, or Enter/Space; a chevron shows which);
  - has a menu (a "⋯" button, also right-click) with **Move up**, **Move down** and **Hide section**.
  - Sections can also be dragged by their heading to a new place, with pointer events (not HTML5 drag and drop), as the rest of the window does.
- Hidden sections are listed at the foot of the panel as "N hidden — Show", and in Settings (§4) with a **Show all sections again** button.
- Order, folded and hidden are remembered per panel kind for the whole program (not per book), in the program's settings file.
- No coloured bar down one side of a section or heading.

## 4. Settings (my calls)

- A **Settings** button (a gear icon with the word "Settings" as its accessible name and tooltip) at the right of the top bar, before the "⋯" menu. It is also on the start screen, and in the "⋯" menu.
- It opens a dialog with the program's settings, applied at once:
  - **Theme**: System, Light, Dark (moved here from wherever it is today; keep any old way in too).
  - **Side panel**: the hidden-sections list and Show all sections again; Reset panel layout.
  - **Printing**: Blurb's colour profile (choose, show which).
  - **Updates**: Check for updates (the existing check).
  - **Recent books**: Forget the list.
- Escape and a Close button shut it. It follows the existing dialog pattern in `ui/src/app`.

## 5. Book settings (my calls)

- A **Book settings** button at the left of the top bar's commands (before Draft), and in the "⋯" menu.
- It opens a dialog holding the book-wide settings that are set up once: **Title, Subtitle, Paper, Paper colour, Margin, Space between photos, Photo border, Captions, Text**. Changes apply live and are undoable as today.
- With nothing selected, the side panel no longer shows all of these. It shows the **Book** panel as a short summary — pages and paper, photos placed of photos in the library — and a **Book settings…** button. The paper colour and margin are not repeated there.
- **New book** still asks for name, place and paper; the new book then opens Book settings once, so the rest can be set up.

## What stays the same

- Everything the Book panel did is still reachable, now in Book settings; undo and the live-edit behaviour are unchanged.
- The text lives in `ui/src/text/`. Only `ui/src/api/tauri.ts` imports `@tauri-apps`.
