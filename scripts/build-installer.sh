#!/usr/bin/env bash
# Builds Tidings' installers on this computer (docs/releasing.md): the NSIS
# installer on Windows, the .deb and the AppImage on Linux. They land in
# <target>/release/bundle/. Nothing is signed.
#
#   bash scripts/build-installer.sh            # an installer with no updater
#   bash scripts/build-installer.sh --release  # a release: updater artefacts
#   bash scripts/build-installer.sh --check-key-only  # only check the key is set
#
# --release merges src-tauri/tauri.release.conf.json. The build refuses it
# while that file holds the placeholder public key, and Tauri needs the
# signing key in TAURI_SIGNING_PRIVATE_KEY (and its password in
# TAURI_SIGNING_PRIVATE_KEY_PASSWORD) to sign the updater artefacts.
set -euo pipefail
source "$(dirname "$0")/env.sh"

# Whether TAURI_SIGNING_PRIVATE_KEY is set and not empty, without ever
# expanding the key itself: `${VAR:+set}` gives the word "set" or nothing,
# so even under `bash -x` the trace shows only that word. Tracing is also
# turned off for the check and put back after it, so no later edit here
# can print the key by accident.
key_is_set() {
  local traced=0 answer
  case $- in *x*) traced=1 ;; esac
  { set +x; } 2>/dev/null
  answer=${TAURI_SIGNING_PRIVATE_KEY:+set}
  if [ "$traced" = 1 ]; then set -x; fi
  [ "$answer" = set ]
}

release=0
check_key_only=0
for arg in "$@"; do
  case "$arg" in
    --release) release=1 ;;
    # Only the key check, then stop: for scripts/build-installer.test.mjs.
    --check-key-only) check_key_only=1 ;;
    *)
      echo "build-installer: unknown option $arg" >&2
      exit 2
      ;;
  esac
done

configs=(--config src-tauri/tauri.bundle.conf.json)
if [ "$release" = 1 ] || [ "$check_key_only" = 1 ]; then
  # Before the long build: the key must be there. Only its presence is
  # checked; it is never printed.
  if ! key_is_set; then
    echo "build-installer: TAURI_SIGNING_PRIVATE_KEY is not set. A release needs the updater's signing key (docs/releasing.md, \"The signing key\")." >&2
    exit 1
  fi
  if [ "$check_key_only" = 1 ]; then
    echo "build-installer: the signing key is set."
    exit 0
  fi
  configs+=(--config src-tauri/tauri.release.conf.json)
fi
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) bundles=nsis ;;
  *) bundles=deb,appimage ;;
esac

# The installers ship the notices: they must match what is built.
node scripts/notices.mjs --check
npm --prefix ui run tauri -- build --bundles "$bundles" "${configs[@]}"
