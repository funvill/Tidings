#!/usr/bin/env bash
# Writes notices/THIRD-PARTY-NOTICES.txt (scripts/notices.mjs says how).
# Run it after adding, removing or updating a Rust crate or an npm package
# the program ships, and commit the result. With --check it writes nothing
# and fails while the committed file is stale; scripts/check.sh does that.
set -euo pipefail
source "$(dirname "$0")/env.sh"

node scripts/notices.mjs "$@"
