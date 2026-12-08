#!/usr/bin/env bash
# Prepares a release of Tidings (docs/releasing.md, "Each release"): sets the
# version, dates the changelog, commits and tags. It pushes nothing; it
# prints the two push commands, and pushing the tag starts the release
# workflow (.github/workflows/release.yml), which builds and publishes the release.
#
#   bash scripts/release.sh 0.2.0            # bump, commit "Release 0.2.0", tag v0.2.0
#   bash scripts/release.sh 0.2.0 --dry-run  # show what would change, write nothing
#
# It refuses, before writing anything: a version that is not MAJOR.MINOR.PATCH
# or lower than the current one, a branch other than main, uncommitted
# changes to tracked files, a main that differs from origin's (it fetches
# origin main to compare), an existing tag, and an empty "## Unreleased" in CHANGELOG.md.
# The current version itself is accepted while it has no tag (the first
# release, 0.1.0): then only the changelog changes.
#
# For scripts/release.test.mjs: RELEASE_SKIP_CARGO=1 skips the Cargo.lock
# update and RELEASE_DATE sets the changelog's date.
set -euo pipefail
source "$(dirname "$0")/env.sh"

NAME="SWS-Chipkin"
EMAIL="sws-dev@chipkin.com"

fail() {
  echo "release: $*" >&2
  exit 1
}

version=""
dry_run=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    -*)
      echo "release: unknown option $arg" >&2
      exit 2
      ;;
    *)
      [ -z "$version" ] || fail "only one version, please."
      version=$arg
      ;;
  esac
done
if [ -z "$version" ]; then
  echo "release: usage: bash scripts/release.sh <MAJOR.MINOR.PATCH> [--dry-run]" >&2
  exit 2
fi

semver='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
[[ "$version" =~ $semver ]] || fail "\"$version\" is not a version: give MAJOR.MINOR.PATCH, such as 0.2.0, without a v."

# The version under [workspace.package] in Cargo.toml, the one source of it.
current=$(awk '
  { line = $0; sub(/\r$/, "", line) }
  line ~ /^\[/ { section = line }
  section == "[workspace.package]" && line ~ /^version[ \t]*=/ {
    sub(/^version[ \t]*=[ \t]*"/, "", line); sub(/".*$/, "", line); print line; exit
  }' Cargo.toml)
[[ "$current" =~ $semver ]] || fail "could not read the version under [workspace.package] in Cargo.toml (found \"$current\")."

# Whether $1 is greater than $2, comparing each part as a number.
greater() {
  local -a a b
  IFS=. read -r -a a <<<"$1"
  IFS=. read -r -a b <<<"$2"
  for i in 0 1 2; do
    if ((10#${a[i]} > 10#${b[i]})); then return 0; fi
    if ((10#${a[i]} < 10#${b[i]})); then return 1; fi
  done
  return 1
}
tag="v$version"
# The current version may be released as it is while it has no tag: that
# is how the first release (0.1.0) is made. An existing tag is refused below.
bump=1
if [ "$version" = "$current" ]; then
  bump=0
else
  greater "$version" "$current" || fail "$version is not greater than the current version $current."
fi

branch=$(git symbolic-ref -q --short HEAD || echo "(no branch)")
[ "$branch" = main ] || fail "on the branch $branch, not main. A release is made from main."

# Untracked files are left alone: only the release's own files are committed.
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "there are uncommitted changes. Commit or put them aside first."

# The release commit goes on top of what GitHub has, and nothing else: a
# local commit that is not pushed, or one that was pushed from elsewhere
# and not pulled, is refused.
git fetch -q origin main || fail "could not fetch main from origin. A release needs origin's main to compare with."
local_head=$(git rev-parse HEAD)
remote_head=$(git rev-parse FETCH_HEAD)
[ "$local_head" = "$remote_head" ] ||
  fail "main is not the same as origin/main (here ${local_head:0:12}, origin ${remote_head:0:12}). Push or pull first."

if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  fail "the tag $tag already exists."
fi

# "## Unreleased" must exist and hold something before the next heading.
set +e
awk '
  { line = $0; sub(/\r$/, "", line) }
  line == "## Unreleased" { found = 1; inside = 1; next }
  inside && line ~ /^## / { inside = 0 }
  inside && line ~ /[^ \t]/ { content = 1 }
  END { if (!found) exit 3; if (!content) exit 4 }' CHANGELOG.md
state=$?
set -e
case "$state" in
  0) ;;
  3) fail "CHANGELOG.md has no \"## Unreleased\" section. Write what changed there first." ;;
  4) fail "the \"## Unreleased\" section of CHANGELOG.md is empty. Write what changed there first." ;;
  *) fail "could not read CHANGELOG.md." ;;
esac

date=${RELEASE_DATE:-$(date +%Y-%m-%d)}

# The new files, written beside the old ones only when this is not a dry run.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

awk -v new="$version" '
  { line = $0; sub(/\r$/, "", line) }
  line ~ /^\[/ { section = line }
  !done && section == "[workspace.package]" && line ~ /^version[ \t]*=/ {
    print "version = \"" new "\""; done = 1; next
  }
  { print }' Cargo.toml >"$work/Cargo.toml"

awk -v heading="## $version ($date)" '
  { line = $0; sub(/\r$/, "", line) }
  !done && line == "## Unreleased" { print "## Unreleased"; print ""; print heading; done = 1; next }
  { print }' CHANGELOG.md >"$work/CHANGELOG.md"

if [ "$bump" = 1 ]; then
  echo "Tidings $current -> $version ($date)"
else
  echo "Tidings $version ($date), the version Cargo.toml already has; it has no tag yet."
fi
if [ "$dry_run" = 1 ]; then
  if [ "$bump" = 1 ]; then
    diff -u --label a/Cargo.toml --label b/Cargo.toml Cargo.toml "$work/Cargo.toml" || true
  fi
  diff -u --label a/CHANGELOG.md --label b/CHANGELOG.md CHANGELOG.md "$work/CHANGELOG.md" || true
  echo
  if [ "$bump" = 1 ]; then
    echo "Dry run: Cargo.lock would follow (cargo update --workspace), then a commit \"Release $version\" and the tag $tag. Nothing was written."
  else
    echo "Dry run: a commit \"Release $version\" and the tag $tag would follow. Nothing was written."
  fi
  exit 0
fi

files=(CHANGELOG.md)
if [ "$bump" = 1 ]; then
  files+=(Cargo.toml)
  [ -f Cargo.lock ] && files+=(Cargo.lock)
fi

# Put the files back if a later step fails, so a failed run leaves nothing:
# from HEAD, as the index may already hold the new content.
rollback() {
  git checkout -q HEAD -- "${files[@]}" || true
  fail "$1 Nothing was committed."
}

cp "$work/CHANGELOG.md" CHANGELOG.md
if [ "$bump" = 1 ]; then
  cp "$work/Cargo.toml" Cargo.toml
fi

if [ "$bump" = 1 ] && [ "${RELEASE_SKIP_CARGO:-}" != 1 ]; then
  # Only the workspace's own packages change; offline first, as nothing
  # needs fetching for that.
  cargo update --workspace --offline || cargo update --workspace || rollback "cargo update --workspace failed."
fi

git add -- "${files[@]}" || rollback "git add failed."
git -c user.name="$NAME" -c user.email="$EMAIL" commit -q -m "Release $version" || rollback "the commit failed."
git -c user.name="$NAME" -c user.email="$EMAIL" tag -a "$tag" -m "Tidings $version" ||
  fail "the commit \"Release $version\" was made but the tag $tag was not. Fix the cause and run: git tag -a $tag -m \"Tidings $version\""

cat <<EOF

Committed "Release $version" and tagged $tag. Nothing is pushed yet.
Run the gate (bash scripts/check.sh), then push the commit and the tag:

  git push origin main
  git push origin $tag

The tag starts the release workflow, which builds the installers and
publishes the release once every file is checked (docs/releasing.md).
EOF
