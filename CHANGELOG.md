# Changelog

## Unreleased

- Releases publish themselves: a pushed version tag builds the installers and publishes the release once every file and `latest.json` entry is checked.

## 0.1.0 (2026-12-07)

The first version, 0.1.0: make a printed photo book from your photos, with an automatic first draft, a spread editor, a cover and print checks, and export it as PDFs Blurb accepts. It installs on Windows and Linux and can update itself once releases are published.

- The book file (.tidings), photos in by drag and drop or from a folder, an automatic first draft, the spread editor, the cover, print checks and Preview.
- Write the Blurb test book: a button on the start screen that writes a 20-page book and its cover as PDF/X-3 files, with a progress bar and Cancel. It asks for Blurb's colour profile, which Tidings cannot ship.
- Export: Blurb's pages PDF and cover PDF (PDF/X-3, with Blurb's colour profile, asked for once and remembered) or a plain sRGB PDF with optional bleed and trim marks, from the top bar, with progress, Cancel, Show in folder and Open Blurb's uploader.
- Settings (the gear in the top bar): theme, the side panel's hidden sections and layout, Blurb's colour profile, Check for updates and the recent books list.
- Book settings (in the top bar): the title, paper, spacing, border and text styles, set up once; the side panel shows a short summary of the book when nothing is selected.
- The side panel is in sections: fold them, drag them by their heading or move them from their menu, and hide the ones you don't use. The layout is remembered.
- Photos show quickly: thumbnails are made in the background as soon as a book opens, and large photos are decoded already scaled down for the screen.
- A gold magpie icon.
- About Tidings and Check for updates in the "…" menus. About shows the version and the licences of the software and fonts in Tidings.
- Updates: Tidings checks for a new version when it starts and from the menu, and offers it in a banner with Restart and update and Later. Only installed copies of a published release check; nothing else in Tidings uses the network.
- Installers: a per-user Windows installer, and a `.deb` and an AppImage for Linux. Opening a `.tidings` file opens it in Tidings.
- Releases: GitHub Actions runs the checks on Windows and Linux for every push to main and every pull request, and a pushed version tag builds the signed installers and `latest.json` into a draft release. `scripts/release.sh` sets the version, dates the changelog, commits and tags (docs/releasing.md).
