// scripts/release.sh bumps the version, dates the changelog, commits and
// tags, and refuses anything that would make a bad release. Each test runs
// a copy of the script inside a throwaway git repository with a small
// Cargo.toml and CHANGELOG.md, never this repository: the script works on
// the repository it sits in. Run by scripts/check.sh with `node --test`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATE = "2027-01-15";

const CARGO = `[workspace]
members = ["app"]

[workspace.package]
# The one source of the program's version.
version = "0.1.0"
edition = "2024"

[workspace.dependencies]
serde = { version = "1", features = ["derive"] }
other = "0.1.0"
`;

const CHANGELOG = `# Changelog

## Unreleased

- A new thing.

## 0.1.0 (2026-12-01)

- The first version.
`;

// git with no configuration but the repository's own, so the owner's
// global settings (autocrlf, signing, hooks) and a runner with no identity
// give the same results. GIT_* variables that would point git elsewhere
// are dropped.
function cleanEnv(root, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith("GIT_")) env[k] = v;
  }
  const empty = path.join(root, "empty.gitconfig");
  fs.writeFileSync(empty, "");
  env.GIT_CONFIG_GLOBAL = empty;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.RELEASE_SKIP_CARGO = "1";
  env.RELEASE_DATE = DATE;
  return { ...env, ...extra };
}

function git(repo, env, ...args) {
  const r = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], {
    cwd: repo,
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

// A repository on main with one commit, holding a copy of the script, and
// a bare repository beside it as its origin, already holding main.
function fixture({ changelog = CHANGELOG } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tidings-release-"));
  const repo = path.join(root, "repo");
  fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
  const env = cleanEnv(root);
  for (const f of ["release.sh", "env.sh"]) {
    fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", f));
  }
  fs.writeFileSync(path.join(repo, "Cargo.toml"), CARGO);
  fs.writeFileSync(path.join(repo, "CHANGELOG.md"), changelog);
  git(repo, env, "init", "-q", "-b", "main");
  git(repo, env, "add", ".");
  git(repo, env, "commit", "-q", "-m", "Start");
  const origin = path.join(root, "origin.git");
  git(root, env, "init", "-q", "--bare", "-b", "main", origin);
  git(repo, env, "remote", "add", "origin", origin);
  git(repo, env, "push", "-q", "origin", "main");
  return { root, repo, env, origin };
}

function release(fx, ...args) {
  return spawnSync("bash", [path.join(fx.repo, "scripts", "release.sh"), ...args], {
    cwd: fx.repo,
    env: fx.env,
    encoding: "utf8",
  });
}

function read(fx, f) {
  return fs.readFileSync(path.join(fx.repo, f), "utf8");
}

function refused(fx, r, pattern) {
  assert.notEqual(r.status, 0, `expected a refusal:\n${r.stdout}`);
  assert.match(r.stderr, pattern);
  // Nothing written, nothing committed, nothing tagged.
  assert.equal(read(fx, "Cargo.toml"), CARGO);
  assert.equal(git(fx.repo, fx.env, "tag", "--list"), "");
  assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
}

function cleanup(fx) {
  fs.rmSync(fx.root, { recursive: true, force: true });
}

test("the happy path bumps, dates, commits and tags", () => {
  const fx = fixture();
  try {
    const r = release(fx, "0.2.0");
    assert.equal(r.status, 0, r.stderr);

    const cargo = read(fx, "Cargo.toml");
    assert.match(cargo, /\[workspace\.package\]\n# The one source of the program's version\.\nversion = "0\.2\.0"\n/);
    // Other `version =` lines and dependencies are left alone.
    assert.match(cargo, /serde = \{ version = "1", features = \["derive"\] \}/);
    assert.match(cargo, /other = "0\.1\.0"/);

    assert.equal(
      read(fx, "CHANGELOG.md"),
      `# Changelog

## Unreleased

## 0.2.0 (${DATE})

- A new thing.

## 0.1.0 (2026-12-01)

- The first version.
`,
    );

    assert.equal(git(fx.repo, fx.env, "status", "--porcelain"), "");
    assert.equal(git(fx.repo, fx.env, "log", "-1", "--format=%s"), "Release 0.2.0");
    assert.equal(git(fx.repo, fx.env, "log", "-1", "--format=%an <%ae>|%cn <%ce>"), "SWS-Chipkin <sws-dev@chipkin.com>|SWS-Chipkin <sws-dev@chipkin.com>");
    assert.deepEqual(git(fx.repo, fx.env, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["CHANGELOG.md", "Cargo.toml"]);

    // An annotated tag on the release commit, made by the same identity.
    assert.equal(git(fx.repo, fx.env, "cat-file", "-t", "v0.2.0"), "tag");
    assert.equal(git(fx.repo, fx.env, "rev-parse", "v0.2.0^{commit}"), git(fx.repo, fx.env, "rev-parse", "HEAD"));
    assert.match(git(fx.repo, fx.env, "cat-file", "tag", "v0.2.0"), /^tagger SWS-Chipkin <sws-dev@chipkin\.com>/m);

    // It prints the push commands and runs neither.
    assert.match(r.stdout, /git push origin main/);
    assert.match(r.stdout, /git push origin v0\.2\.0/);
  } finally {
    cleanup(fx);
  }
});

test("--dry-run shows the change and writes nothing", () => {
  const fx = fixture();
  try {
    const r = release(fx, "0.2.0", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /0\.1\.0 -> 0\.2\.0/);
    assert.match(r.stdout, /\+version = "0\.2\.0"/);
    assert.match(r.stdout, new RegExp(`\\+## 0\\.2\\.0 \\(${DATE}\\)`));
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(read(fx, "CHANGELOG.md"), CHANGELOG);
    assert.equal(git(fx.repo, fx.env, "status", "--porcelain"), "");
    assert.equal(git(fx.repo, fx.env, "tag", "--list"), "");
    assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
  } finally {
    cleanup(fx);
  }
});

test("a version that is not MAJOR.MINOR.PATCH is refused", () => {
  const fx = fixture();
  try {
    for (const v of ["0.2", "v0.2.0", "0.2.0-beta.1", "01.2.0", "0.2.0.1", "abc"]) {
      refused(fx, release(fx, v), /not a version/);
    }
    refused(fx, release(fx), /usage/i);
  } finally {
    cleanup(fx);
  }
});

test("a version that is not greater than the current one is refused", () => {
  const fx = fixture();
  try {
    for (const v of ["0.0.9", "0.0.10"]) {
      refused(fx, release(fx, v), /not greater than the current version 0\.1\.0/);
    }
  } finally {
    cleanup(fx);
  }
});

test("the current version is released as it is while it has no tag", () => {
  const fx = fixture();
  try {
    const r = release(fx, "0.1.0");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.match(read(fx, "CHANGELOG.md"), new RegExp(`## Unreleased\\n\\n## 0\\.1\\.0 \\(${DATE}\\)\\n\\n- A new thing\\.\\n`));
    assert.equal(git(fx.repo, fx.env, "status", "--porcelain"), "");
    assert.equal(git(fx.repo, fx.env, "log", "-1", "--format=%s"), "Release 0.1.0");
    assert.equal(git(fx.repo, fx.env, "show", "--name-only", "--format=", "HEAD"), "CHANGELOG.md");
    assert.equal(git(fx.repo, fx.env, "cat-file", "-t", "v0.1.0"), "tag");
    assert.match(r.stdout, /git push origin v0\.1\.0/);
  } finally {
    cleanup(fx);
  }
});

test("the current version is refused once it has a tag", () => {
  const fx = fixture();
  try {
    git(fx.repo, fx.env, "tag", "-a", "v0.1.0", "-m", "Tidings 0.1.0");
    const r = release(fx, "0.1.0");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tag v0\.1\.0 already exists/);
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(read(fx, "CHANGELOG.md"), CHANGELOG);
    assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
  } finally {
    cleanup(fx);
  }
});

test("versions compare as numbers, not text", () => {
  const fx = fixture();
  try {
    const r = release(fx, "0.10.0", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
  } finally {
    cleanup(fx);
  }
});

test("a changed tracked file is refused", () => {
  const fx = fixture();
  try {
    fs.appendFileSync(path.join(fx.repo, "CHANGELOG.md"), "- A stray edit.\n");
    const r = release(fx, "0.2.0");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /uncommitted changes/);
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(git(fx.repo, fx.env, "tag", "--list"), "");
    assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
  } finally {
    cleanup(fx);
  }
});

test("untracked files are ignored and left out of the commit", () => {
  const fx = fixture();
  try {
    fs.writeFileSync(path.join(fx.repo, "stray.txt"), "x");
    const r = release(fx, "0.2.0");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(git(fx.repo, fx.env, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["CHANGELOG.md", "Cargo.toml"]);
    assert.equal(git(fx.repo, fx.env, "status", "--porcelain"), "?? stray.txt");
  } finally {
    cleanup(fx);
  }
});

test("main ahead of origin/main is refused", () => {
  const fx = fixture();
  try {
    git(fx.repo, fx.env, "commit", "-q", "--allow-empty", "-m", "Not pushed");
    const r = release(fx, "0.2.0");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /not the same as origin\/main/);
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(git(fx.repo, fx.env, "tag", "--list"), "");
  } finally {
    cleanup(fx);
  }
});

test("main behind origin/main is refused, after fetching it", () => {
  const fx = fixture();
  try {
    // Someone else pushes to main; this clone has not fetched it.
    const other = path.join(fx.root, "other");
    git(fx.root, fx.env, "clone", "-q", fx.origin, other);
    git(other, fx.env, "commit", "-q", "--allow-empty", "-m", "Elsewhere");
    git(other, fx.env, "push", "-q", "origin", "main");
    refused(fx, release(fx, "0.2.0"), /not the same as origin\/main/);
  } finally {
    cleanup(fx);
  }
});

test("a repository whose origin cannot be fetched is refused", () => {
  const fx = fixture();
  try {
    git(fx.repo, fx.env, "remote", "set-url", "origin", path.join(fx.root, "missing.git"));
    refused(fx, release(fx, "0.2.0"), /could not fetch main from origin/);
  } finally {
    cleanup(fx);
  }
});

test("a branch other than main is refused", () => {
  const fx = fixture();
  try {
    git(fx.repo, fx.env, "checkout", "-q", "-b", "feature");
    refused(fx, release(fx, "0.2.0"), /on the branch feature, not main/);
  } finally {
    cleanup(fx);
  }
});

test("an existing tag is refused", () => {
  const fx = fixture();
  try {
    git(fx.repo, fx.env, "tag", "v0.2.0");
    const r = release(fx, "0.2.0");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tag v0\.2\.0 already exists/);
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
  } finally {
    cleanup(fx);
  }
});

test("a failed commit leaves the tree as it was", () => {
  const fx = fixture();
  try {
    // A pre-commit hook that refuses, as a signing or lint hook might.
    fs.writeFileSync(path.join(fx.repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const r = release(fx, "0.2.0");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Nothing was committed/);
    assert.equal(git(fx.repo, fx.env, "status", "--porcelain"), "");
    assert.equal(read(fx, "Cargo.toml"), CARGO);
    assert.equal(read(fx, "CHANGELOG.md"), CHANGELOG);
    assert.equal(git(fx.repo, fx.env, "tag", "--list"), "");
    assert.equal(git(fx.repo, fx.env, "rev-list", "--count", "HEAD"), "1");
  } finally {
    cleanup(fx);
  }
});

test("an empty or missing Unreleased section is refused", () => {
  for (const changelog of [
    "# Changelog\n\n## Unreleased\n\n## 0.1.0 (2026-12-01)\n\n- The first version.\n",
    "# Changelog\n\n## Unreleased\n   \n",
    "# Changelog\n\n## 0.1.0 (2026-12-01)\n\n- The first version.\n",
  ]) {
    const fx = fixture({ changelog });
    try {
      refused(fx, release(fx, "0.2.0"), /Unreleased/);
      assert.equal(read(fx, "CHANGELOG.md"), changelog);
    } finally {
      cleanup(fx);
    }
  }
});
