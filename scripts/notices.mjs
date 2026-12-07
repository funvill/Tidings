// Builds notices/THIRD-PARTY-NOTICES.txt, the notices the installers ship
// and the About dialog shows (docs/releasing.md, "Third-party notices").
// The file is generated and committed; never edit it by hand.
//
// Usage: node scripts/notices.mjs [--check]
//   --check (scripts/check.sh): writes nothing, and fails when the committed
//   file is not what this script would write.
//
// Owlbum's scripts/notices.mjs reads the Rust crates through cargo-about.
// This one needs no tool beyond Cargo and Node: it reads `cargo metadata`
// (offline) and each package's own licence files, from Cargo's registry and
// ui/node_modules, so it runs the same with no network.
//
// Sources, in the order they appear in the file:
//   1. the hand-kept files in notices/ (fonts, icons, code from Owlbum, and
//      anything else that is neither a crate nor an npm package);
//   2. the Rust crates built into the program, for Windows and Linux x64,
//      without development or build dependencies, grouped by licence text;
//   3. the npm packages built into the page: the production dependencies of
//      ui/package.json and everything they depend on.
//
// Every package's licence must be on ACCEPTED below. A licence this script
// does not know, a package with no licence, or one with no licence file
// fails the run: adding a licence is always a decision.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "notices", "THIRD-PARTY-NOTICES.txt");
const TARGETS = ["x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"];

// Owlbum's accepted list (its about.toml) without LGPL-2.1, which only its
// RAW decoder needed, and with OFL-1.1 for the fonts.
const ACCEPTED = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "Zlib",
  "Unicode-3.0",
  "Unicode-DFS-2016",
  "BSL-1.0",
  "CC0-1.0",
  "MPL-2.0",
  "CDLA-Permissive-2.0",
  // jpeg-encoder's code derived from libjpeg, beside MIT OR Apache-2.0.
  "IJG",
  "OFL-1.1",
]);
// Licences this script knows and does not accept. One of these is fine
// only as an alternative (`OR`) to an accepted one.
const DECLINED = new Set(["Unlicense", "0BSD", "WTFPL"]);
const declined = (id) => DECLINED.has(id) || /^(A?GPL|LGPL)-\d/.test(id);

const problems = [];
// Plain code-unit order, the same on every computer and in every locale.
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const problem = (text) => problems.push(text);

// A byte-order mark (code 0xFEFF) at the start is dropped.
const clean = (text) =>
  (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
const read = (file) => clean(fs.readFileSync(file, "utf8"));

/**
 * Whether an SPDX expression is allowed: `OR` needs one accepted side,
 * `AND` needs both, `WITH` names an exception. The old `/` means `OR`.
 * Any identifier not known here fails, even where another side passes.
 */
export function licenceAllowed(expression) {
  const tokens = expression
    .replace(/\//g, " OR ")
    .replace(/([()])/g, " $1 ")
    .split(/\s+/)
    .filter(Boolean);
  let at = 0;
  const unknown = [];
  const peek = () => tokens[at];
  const atom = () => {
    const token = tokens[at++];
    if (token === "(") {
      const value = or();
      if (tokens[at++] !== ")") throw new Error(`unbalanced brackets in "${expression}"`);
      return value;
    }
    if (token === undefined || ["AND", "OR", "WITH", ")"].includes(token)) {
      throw new Error(`cannot read the licence "${expression}"`);
    }
    let id = token.replace(/\+$/, "");
    if (peek() === "WITH") {
      at++;
      id = `${id} WITH ${tokens[at++]}`;
    }
    if (ACCEPTED.has(id)) return true;
    if (!declined(id)) unknown.push(id);
    return false;
  };
  const and = () => {
    let value = atom();
    while (peek() === "AND") {
      at++;
      value = atom() && value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (peek() === "OR") {
      at++;
      value = and() || value;
    }
    return value;
  };
  const value = or();
  if (at !== tokens.length) throw new Error(`cannot read the licence "${expression}"`);
  return { allowed: value && unknown.length === 0, unknown };
}

function judge(what, expression) {
  if (!expression) {
    problem(`${what} names no licence`);
    return;
  }
  try {
    const { allowed, unknown } = licenceAllowed(expression);
    if (unknown.length > 0) problem(`${what} is under ${expression}: unknown licence ${unknown.join(", ")}`);
    else if (!allowed) problem(`${what} is under ${expression}, which is not accepted`);
  } catch (e) {
    problem(`${what}: ${e.message}`);
  }
}

const LICENCE_FILE = /^(licen[cs]e|copying|copyright|notice|unlicense)([-_.].*)?$/i;

/** The licence files in a package's folder, by name, each text cleaned. */
function licenceTexts(dir, extra) {
  const names = fs
    .readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile());
  if (extra && fs.existsSync(path.join(dir, extra)) && !names.includes(path.basename(extra))) names.push(extra);
  return names.sort(byText).map((f) => read(path.join(dir, f)));
}

/**
 * For a crate that ships no licence file, as cargo-about does: the SPDX
 * standard text of the first licence in its expression that
 * notices/standard/ holds, with a best-effort copyright line made from the
 * crate's Cargo authors (names only). The crate's own copyright notice, if
 * it has one elsewhere, is not known here.
 */
function standardText(p) {
  const ids = (p.license ?? "").replace(/[()/]/g, " ").split(/\s+/);
  const id = ids.find((i) => ACCEPTED.has(i) && fs.existsSync(path.join(root, "notices", "standard", `${i}.txt`)));
  if (id === undefined) return [];
  const holders = (p.authors ?? []).map((a) => a.replace(/\s*<[^>]*>/, "").trim()).filter(Boolean);
  const text = read(path.join(root, "notices", "standard", `${id}.txt`)).replace(
    "<copyright holders>",
    holders.length > 0 ? holders.join(", ") : `the authors of ${p.name}`,
  );
  return [
    `(The crate ships no licence file. This is the SPDX standard ${id} text, with a copyright line made from the crate's listed authors.)\n\n${text}`,
  ];
}

// 1. Hand-kept notices.
function handKept() {
  const dir = path.join(root, "notices");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".txt") && f !== path.basename(OUT))
    .sort()
    .map((f) => read(path.join(dir, f)));
}

/**
 * `cargo metadata` for one target. Offline first: once Cargo has every
 * crate (any earlier build or metadata run fetches them), nothing is
 * downloaded. Only when Cargo says a crate is not here offline (a fresh
 * clone that has built for Windows alone) does it run again online; any
 * other failure fails the run.
 */
function cargoMetadata(target) {
  const args = ["metadata", "--format-version", "1", "--locked", "--filter-platform", target];
  const run = (extra) =>
    execFileSync("cargo", [...args, ...extra], {
      cwd: root,
      maxBuffer: 1 << 28,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    return run(["--offline"]);
  } catch (e) {
    const said = String(e.stderr ?? "");
    if (!/--offline was specified|offline mode \(--offline\)|in offline mode/.test(said)) {
      process.stderr.write(said);
      throw e;
    }
    console.error(`notices: some crates for ${target} are not here yet; Cargo fetches them.`);
    return run([]);
  }
}

// 2. Rust crates, from `cargo metadata`.
function crates() {
  const shipped = new Map();
  for (const target of TARGETS) {
    const meta = JSON.parse(cargoMetadata(target));
    const packages = new Map(meta.packages.map((p) => [p.id, p]));
    const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const members = new Set(meta.workspace_members);
    const app = meta.packages.find((p) => p.name === "tidings" && members.has(p.id));
    const todo = [app.id];
    const seen = new Set(todo);
    while (todo.length > 0) {
      const node = nodes.get(todo.pop());
      for (const dep of node.deps) {
        // Only what is linked into the program: no dev or build dependencies.
        if (!dep.dep_kinds.some((k) => k.kind === null)) continue;
        if (seen.has(dep.pkg)) continue;
        seen.add(dep.pkg);
        todo.push(dep.pkg);
      }
    }
    for (const id of seen) {
      if (members.has(id)) continue;
      const p = packages.get(id);
      shipped.set(`${p.name} ${p.version}`, p);
    }
  }

  // One entry per distinct licence text, naming every crate that ships it.
  // Texts that differ only in spacing count as one.
  const groups = new Map();
  for (const [label, p] of [...shipped.entries()].sort((a, b) => byText(a[0], b[0]))) {
    const what = `the crate ${label}`;
    judge(what, p.license);
    const dir = path.dirname(p.manifest_path);
    let texts = licenceTexts(dir, p.license_file);
    if (texts.length === 0) texts = standardText(p);
    if (texts.length === 0) problem(`${what} (${p.license}) has no licence file and no standard text here`);
    for (const text of texts) {
      const key = createHash("sha256").update(text.replace(/\s+/g, " ")).digest("hex");
      if (!groups.has(key)) groups.set(key, { users: [], text });
      groups.get(key).users.push(`${label} (${p.license ?? "no licence"})`);
    }
  }
  return [...groups.values()]
    .sort((a, b) => byText(a.users[0], b.users[0]))
    .map((g) => `${g.users.join("\n")}\n\n${g.text}`);
}

// 3. npm packages that ship in the page.
function npmPackages() {
  const modules = path.join(root, "ui", "node_modules");
  if (!fs.existsSync(modules)) {
    problem("ui/node_modules is missing: run npm --prefix ui ci first.");
    return [];
  }
  // Node's lookup: the nearest node_modules above the package asking.
  const resolve = (name, from) => {
    for (let dir = from; dir.startsWith(modules); dir = path.dirname(dir)) {
      const candidate = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    }
    const top = path.join(modules, name);
    return fs.existsSync(path.join(top, "package.json")) ? top : null;
  };
  const seen = new Map();
  const visit = (name, from, optional) => {
    const dir = resolve(name, from);
    if (!dir) {
      if (!optional) problem(`npm package ${name} is not in ui/node_modules`);
      return;
    }
    if (seen.has(dir)) return;
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    seen.set(dir, pkg);
    for (const dep of Object.keys(pkg.dependencies || {})) visit(dep, dir, false);
    for (const dep of Object.keys(pkg.optionalDependencies || {})) visit(dep, dir, true);
  };
  const ui = JSON.parse(fs.readFileSync(path.join(root, "ui", "package.json"), "utf8"));
  for (const dep of Object.keys(ui.dependencies || {})) visit(dep, modules, false);

  return [...seen.entries()]
    .sort((a, b) => byText(`${a[1].name} ${a[1].version}`, `${b[1].name} ${b[1].version}`))
    .map(([dir, pkg]) => {
      const licence = typeof pkg.license === "string" ? pkg.license : pkg.license?.type;
      const label = `${pkg.name} ${pkg.version}`;
      judge(`the npm package ${label}`, licence);
      const texts = licenceTexts(dir);
      if (texts.length === 0) problem(`the npm package ${label} (${licence}) has no licence file`);
      return `${label} (${licence ?? "no licence"})\n\n${texts.join("\n\n")}`;
    });
}

/** The whole file, or the problems that stop it being written. */
function main() {
  const rule = "=".repeat(78);
  const thin = "-".repeat(78);
  const sections = [
    [
      "Third-party notices for Tidings",
      "Tidings itself is under the MIT License (LICENSE.txt). It includes " +
        "software and fonts from other projects, each under its own licence, " +
        "listed below: first the fonts, icons and code that are not packages, " +
        "then the Rust crates built into the program (each licence text " +
        "once, after the crates that ship it), then the JavaScript packages built " +
        "into its page. The source of every Rust crate, including those under " +
        "the Mozilla Public License 2.0, is published on crates.io " +
        "(https://crates.io) at the version named here.",
    ],
    ["Fonts, icons and other software", ...handKept()],
    ["Rust crates", ...crates()],
    ["JavaScript packages", ...npmPackages()],
  ];

  if (problems.length > 0) {
    for (const p of problems) console.error(`notices: ${p}`);
    console.error(`notices: failed with ${problems.length} problem(s); nothing written.`);
    process.exit(1);
  }

  const text = sections
    .map(([title, ...parts]) => `${rule}\n${title}\n${rule}\n\n${parts.join(`\n\n${thin}\n\n`)}\n`)
    .join("\n");

  if (process.argv.includes("--check")) {
    const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
    if (have !== text) {
      console.error("notices: notices/THIRD-PARTY-NOTICES.txt is stale. Run bash scripts/notices.sh and commit it.");
      process.exit(1);
    }
    console.log("notices: up to date");
  } else {
    fs.writeFileSync(OUT, text);
    console.log(`notices: wrote notices/THIRD-PARTY-NOTICES.txt`);
  }
}

// Run as a script, not when a test imports licenceAllowed.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
