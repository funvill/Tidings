# The acceptance run

The owner's acceptance test is to make a whole book from the photos of one
of their old photo books and export it print-ready. The window cannot be
driven by a script, so this run does it headlessly with the app's real code:
the real import (`books::add_photos`, as `photos_add` calls it), the real
book file, the Draft panel's "Make the draft" (`startAgain` with
`DEFAULT_DRAFT` and the built-in layouts), the real print list builders
(`blurbPagesJob`, `blurbCoverJob`, `plainJob`), and the export command's own core
(`commands::export_book`: photo ids resolved, the PDF written, checked by
`verify_pdf`, moved into place).

It has three steps. Each does nothing, and says so, unless its environment
variables are set, so the gate never runs it. Nothing about any machine is
written into the code.

| Variable | Meaning |
| --- | --- |
| `TIDINGS_ACCEPT_PHOTOS` | The folder of photos. Only ever read: never changed, and nothing is written in it or beside a photo. |
| `TIDINGS_ACCEPT_OUT` | Where everything is written. Must not be inside the photo folder. |
| `TIDINGS_ACCEPT_ICC` | A CMYK printer profile for the Blurb PDF (step 3): Blurb's own, or a stand-in such as Windows' `RSWOP.icm`. |

Keep the outputs out of the repository: they are made from real photos.

## Running it

From the repository root, in Git Bash (paths are placeholders):

```bash
source scripts/env.sh
export TIDINGS_ACCEPT_PHOTOS="/path/to/photos"
export TIDINGS_ACCEPT_OUT="/path/to/acceptance-out"
export TIDINGS_ACCEPT_ICC="/path/to/printer-profile.icc"

# 1. Make OUT/acceptance.tidings, add every photo, write OUT/photos.json.
cargo test --release -p tidings --test acceptance -- --ignored --nocapture step1

# 2. Draft the book; write OUT/book.json, OUT/pages-job.json, OUT/cover-job.json,
#    OUT/plain-job.json and OUT/step2-summary.txt.
(cd ui && npx vitest run src/acceptance)

# 3. Save the book into the book file; write and check the three PDFs in OUT.
cargo test --release -p tidings --test acceptance -- --ignored --nocapture step3
```

Use `--release`: a debug build decodes photos far too slowly for timings to
mean anything. Step 1 gives every photo a new id, so after running it again,
run steps 2 and 3 again too (step 3 refuses jobs naming photos the book does
not have).

## What each step reports

1. Photos added, refused (with the reason), dated, favourites, with XMP
   titles and places, shapes, sizes, the time taken, and a check that the
   photo folder is unchanged (names, sizes and times).
2. Pages and spreads, whether the page count is valid for the paper, photos
   placed, not placed and on the pages twice, photos per page, feature
   pages, the print resolution of every frame (as the Photo panel works it
   out) with the count under 150 and under 100 DPI, and any photo drawn out
   of shape. The draft leaves the cover alone, so after it the run makes
   the cover with the app's own cover edits (`ui/src/acceptance/coverStep.ts`):
   titled "2023", the wrap-photo design with the book's best landscape
   photo in it (a favourite first, then the one that prints at the most
   DPI over the whole cover, then by id), and the title down the spine
   when the spine is wide enough for it (36 pt and the line's depth). It
   reports which photo, whether the spine title went on (or why not), and
   the cover job's photo items and turned spine lines, and fails if the
   cover has no photo or a spine title that does not print. The cover
   photo is usually also on a page: design section 8 allows a photo used
   more than once (the library's count badge), so only photos on the
   pages twice count as placed twice. The cover is built with
   `blurbCoverJob`, and the plain job includes the front and back cover
   pages (`covers: true`), as the app does when asked.
   Text is measured with the book fonts' advance widths read from
   `resources/fonts` (no kerning), since Node has no canvas.
3. For each PDF (Blurb's cover, Blurb's pages and the plain one): pages,
   page size and trim, file size, time to write and check, and the
   conformance checked (PDF/X-3 for both Blurb PDFs, plain for the other),
   then the photo folder check again. For the cover, the page size
   ((1760 + spine) × 918 pt), the trim inset (22 pt), the spine width, and
   that the cover carries its one photo and how many spine lines it turns.

The cover is part of the run: `OUT/cover-job.json` and the PDF
`2023 Blurb cover.pdf`.
