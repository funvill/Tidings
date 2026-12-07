# Tidings

Tidings makes a printed photo book from photos chosen in [Owlbum](https://github.com/funvill/Owlbum). It is a desktop program built with Tauri 2, Rust and React. See [docs/design.md](docs/design.md).

## Develop

You need Rust (the version in `rust-toolchain.toml`), Node 24 and npm.

```
npm --prefix ui ci
npm --prefix ui run app:dev   # open the program with live reload
bash scripts/check.sh         # the gate: format, lint, tests, build
```

## Try the Blurb export

The start screen has a **Write the Blurb test book…** button. It writes two PDFs to a folder you choose: a 20-page Large Square book and its ImageWrap cover, built from generated test photos. Blurb's colour profile cannot ship with Tidings, so the dialog asks you to choose `Blurb_ICC_Profile.icc` (download it from Blurb's website). Upload both files at Blurb's PDF uploader to see whether Blurb accepts them. Facts about Blurb's rules are in [docs/print-facts.md](docs/print-facts.md).

After changing a Rust type the page uses, run `bash scripts/bindings.sh` and commit the result; `cargo test` fails while the generated TypeScript is stale. After adding, removing or updating a dependency, run `bash scripts/notices.sh` and commit `notices/THIRD-PARTY-NOTICES.txt`; the gate fails while it is stale.

## Build an installer and release

`bash scripts/build-installer.sh` builds the Windows installer (or on Linux the `.deb` and AppImage) into `target/release/bundle/`. It is not signed and has the updater off. Making the updater's signing key, building a release and publishing it are steps the owner takes by hand: see [docs/releasing.md](docs/releasing.md).

## Licence

MIT. See [LICENSE](LICENSE).
