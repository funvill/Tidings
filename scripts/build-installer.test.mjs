// scripts/build-installer.sh checks for the signing key without ever
// writing it out, even when traced with `bash -x`. Run by scripts/check.sh
// with `node --test`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "build-installer.sh");
const DUMMY = "DUMMY-KEY-must-never-be-printed-7f3a";

function run(key) {
  const env = { ...process.env };
  delete env.TAURI_SIGNING_PRIVATE_KEY;
  if (key !== undefined) env.TAURI_SIGNING_PRIVATE_KEY = key;
  return spawnSync("bash", ["-x", script, "--check-key-only"], { env, encoding: "utf8" });
}

test("a set key passes and is never printed, even traced", () => {
  const r = run(DUMMY);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stderr.includes(DUMMY), "the key appeared in the trace");
  assert.ok(!r.stdout.includes(DUMMY), "the key appeared in the output");
});

test("a missing or empty key stops with a message", () => {
  for (const key of [undefined, ""]) {
    const r = run(key);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /TAURI_SIGNING_PRIVATE_KEY is not set/);
  }
});
