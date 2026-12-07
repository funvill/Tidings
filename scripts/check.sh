#!/usr/bin/env bash
# The one gate every change must pass, on Windows (Git Bash) and on Linux.
# Stops at the first failure.
set -euo pipefail

source "$(dirname "$0")/env.sh"

# The acceptance run (docs/acceptance.md) is never part of the gate.
unset TIDINGS_ACCEPT_PHOTOS TIDINGS_ACCEPT_OUT TIDINGS_ACCEPT_ICC

step() { printf '\n==> %s\n' "$*"; }

step "Page dependencies"
if [ ! -d ui/node_modules ] || [ ui/package-lock.json -nt ui/node_modules/.package-lock.json ]; then
  npm --prefix ui ci
else
  echo "up to date"
fi

step "Page build"
# The Rust shell embeds ui/dist at compile time, so the page is built first.
npm --prefix ui run build

step "Rust format"
cargo fmt --all --check

step "Rust lint"
cargo clippy --workspace --all-targets -- -D warnings

step "Rust tests"
cargo test --workspace

step "Third-party notices"
# The licence rules, then whether notices/THIRD-PARTY-NOTICES.txt still
# matches the crates and packages the program ships (offline once Cargo has
# fetched them). After a dependency changes, run scripts/notices.sh.
# Also that build-installer.sh never prints the signing key, even traced,
# and that release.sh refuses a bad release (in throwaway repositories).
node --test scripts/notices.test.mjs scripts/build-installer.test.mjs scripts/release.test.mjs
node scripts/notices.mjs --check

step "Page types"
npm --prefix ui run typecheck

step "Page lint"
npm --prefix ui run lint

step "Page tests"
npm --prefix ui test

printf '\nAll checks passed.\n'
