# Instructions for agents

Tidings is a desktop photo book maker (Tauri 2, Rust, React and TypeScript), the sister of Owlbum. The design is in `docs/design.md`; read it before changing anything.

## Gate

`bash scripts/check.sh` is the single gate and must exit 0 before a commit. It runs the page build, `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, the Rust tests, `tsc --noEmit`, ESLint with `--max-warnings 0`, the third-party notices check, the installer script tests, and the page tests.

Write the failing test first, see it fail, then make it pass.

## Constraints

- Every commit is made with `git -c user.name="SWS-Chipkin" -c user.email="sws-dev@chipkin.com" commit ...` and its message ends with a `Co-Authored-By: Claude ...` trailer. Never commit as a person. Hard-wrap commit message bodies at about 72 characters.
- Do not push, tag or publish unless the owner asks. No secrets in commits.
- Never change the Owlbum repository. Do not read or copy anything from the funvill/photo-tool repository.
- Never change, move or delete an original photo, and never write beside one.
- Nothing uses the network at runtime, except the update check.
- No coloured bar down one side of any interface element. Show tone with an even border or tinted background, plus an icon and words.
- Rust: `cargo fmt` and clippy with `-D warnings`. TypeScript: ESLint with `--max-warnings 0` and `tsc --noEmit`.
- Only `ui/src/api/tauri.ts` imports from `@tauri-apps`.
