# Tidings

Tidings makes a printed photo book from photos chosen in [Owlbum](https://github.com/funvill/Owlbum). It is a desktop program built with Tauri 2, Rust and React. See [docs/design.md](docs/design.md).

## Develop

You need Rust (the version in `rust-toolchain.toml`), Node 24 and npm.

```
npm --prefix ui ci
npm --prefix ui run app:dev   # open the program with live reload
bash scripts/check.sh         # the gate: format, lint, tests, build
```

## Licence

MIT. See [LICENSE](LICENSE).
