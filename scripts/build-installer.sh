#!/usr/bin/env bash
# Builds Tidings' installers on this computer (docs/releasing.md): the NSIS
# installer on Windows, the .deb and the AppImage on Linux. They land in
# <target>/release/bundle/. Nothing is signed.
#
#   bash scripts/build-installer.sh            # an installer with no updater
#   bash scripts/build-installer.sh --release  # a release: updater artefacts
#
# --release merges src-tauri/tauri.release.conf.json. The build refuses it
# while that file holds the placeholder public key, and Tauri needs the
# signing key in TAURI_SIGNING_PRIVATE_KEY (and its password in
# TAURI_SIGNING_PRIVATE_KEY_PASSWORD) to sign the updater artefacts.
set -euo pipefail
source "$(dirname "$0")/env.sh"

configs=(--config src-tauri/tauri.bundle.conf.json)
if [ "${1:-}" = "--release" ]; then
  configs+=(--config src-tauri/tauri.release.conf.json)
  # Before the long build: the key must be there. Only its presence is
  # checked; it is never printed.
  if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
    echo "build-installer: TAURI_SIGNING_PRIVATE_KEY is not set. A release needs the updater's signing key (docs/releasing.md, \"The signing key\")." >&2
    exit 1
  fi
fi
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) bundles=nsis ;;
  *) bundles=deb,appimage ;;
esac

# The installers ship the notices: they must match what is built.
node scripts/notices.mjs --check
npm --prefix ui run tauri -- build --bundles "$bundles" "${configs[@]}"
