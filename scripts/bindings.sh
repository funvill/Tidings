#!/usr/bin/env bash
# Rewrites the page's TypeScript bindings (ui/src/api/bindings) from the Rust
# types. Run it after changing a type the page uses, and commit the result.
# `cargo test` fails while they are stale.
set -euo pipefail
source "$(dirname "$0")/env.sh"

TIDINGS_WRITE_BINDINGS=1 cargo test -p tidings-core --test bindings
echo "Bindings written to ui/src/api/bindings."
