// The licence rules of scripts/notices.mjs. Run by scripts/check.sh with
// `node --test`.

import assert from "node:assert/strict";
import { test } from "node:test";
import { licenceAllowed } from "./notices.mjs";

const allowed = (expression) => licenceAllowed(expression).allowed;

test("accepts the permissive licences, alone and as alternatives", () => {
  assert.equal(allowed("MIT"), true);
  assert.equal(allowed("MIT OR Apache-2.0"), true);
  assert.equal(allowed("Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT"), true);
  assert.equal(allowed("(MIT OR Apache-2.0) AND Unicode-3.0"), true);
  assert.equal(allowed("MIT/Apache-2.0"), true);
  assert.equal(allowed("Unlicense OR MIT"), true);
  assert.equal(allowed("OFL-1.1"), true);
});

test("refuses GPL and LGPL unless an accepted licence is offered beside them", () => {
  assert.equal(allowed("GPL-3.0-only"), false);
  assert.equal(allowed("LGPL-2.1-or-later"), false);
  assert.equal(allowed("MIT AND LGPL-2.1"), false);
  assert.equal(allowed("MIT OR LGPL-2.1-or-later"), true);
});

test("fails on a licence it does not know, even beside an accepted one", () => {
  assert.deepEqual(licenceAllowed("Made-Up-1.0").unknown, ["Made-Up-1.0"]);
  assert.equal(allowed("MIT OR Made-Up-1.0"), false);
});

test("fails on an expression it cannot read", () => {
  assert.throws(() => licenceAllowed("(MIT OR Apache-2.0"));
  assert.throws(() => licenceAllowed("MIT OR"));
});
