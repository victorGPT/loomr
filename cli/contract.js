// The delivery contract of a repo, .loomr/contract.json: the one place that says which paths need a human, how a branch is
// checked, how it is delivered and how the result is probed. Nothing here guesses: a repo without the file is not delivered.
// The contract that counts is the one on main. A branch can edit its own copy, and that copy is never read.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnExec } from "./runtime.js";

export const CONTRACT_PATH = ".loomr/contract.json";

// --- Paths: loomr's own hard sets and the one pattern matcher --------------------------------------------------------------
// The single source of both sets and of path matching: cli/policy.js, cli/kernel.js and cli/ratchet.js import them from here,
// since policy.js has a top-level await that the --bytecode binary cannot bundle and this file has none.
// DOCS: prose and the preview image, the paths a docs-only change may touch.
export const DOCS = [/^[^/]+\.md$/, /^docs\//, /^preview\.png$/];
// CRITICAL: the guard with its Lead registry, the gates, the merge judge with its contract, manifold and cache, the worker
// sandbox, the installer, and the tests that hold the architecture (no import cycle, a pure core, closed cache closures, the
// deterministic simulation of the autonomous loop).
export const CRITICAL = ["cli/guard.js", "cli/registry.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/cache.test.js", "tests/dst.test.js", CONTRACT_PATH];

const unDot = (p) => String(p).trim().replace(/^(\.\/)+/, "");
const WILD = /[*?]/;
const globCache = new Map();
// "**/" spans zero or more whole segments, so a/**/b.js is a/b.js too; a bare ** spans anything; * and ? stay in one segment.
function globRe(g) {
  let re = globCache.get(g);
  if (!re) {
    const body = g.split(/(\*\*\/|\*\*|\*|\?)/).map((s) => (s === "**/" ? "(?:.*/)?" : s === "**" ? ".*" : s === "*" ? "[^/]*" : s === "?" ? "[^/]" : s.replace(/[.+^$\x7b}()|[\]\\]/g, "\\$&"))).join("");
    globCache.set(g, (re = new RegExp("^" + body + "$", "s")));
  }
  return re;
}
// Whether pattern covers filePath: an exact path; "dir/" everything under it; "*" alone everything; else a glob (a trailing
// slash adds **). A leading "./" on either side is dropped. A literal prefix never matches past a segment's end, so
// migrations/** does not cover migrations-doc/a.md.
export function coversPath(pattern, filePath) {
  const p = unDot(pattern), f = unDot(filePath);
  if (!p) return false;
  if (p === "*" || p === f) return true;
  if (!WILD.test(p)) return p.endsWith("/") && f.startsWith(p);
  return globRe(p.endsWith("/") ? p + "**" : p).test(f);
}
// coversPath, and a literal folder listed without its slash covers everything under it: a pattern that guards nothing is worse.
export const matchesCritical = (filePath, patterns = CRITICAL) =>
  patterns.some((p) => coversPath(p, filePath) || (!WILD.test(p) && !unDot(p).endsWith("/") && unDot(p) !== "" && unDot(filePath).startsWith(unDot(p) + "/")));
const KEYS = ["version", "critical", "check", "deliver", "probe"];
const isText = (v) => typeof v === "string" && v.trim().length > 0;

// --- Schema --------------------------------------------------------------------------------------------------------------
// {ok: true, contract} or {ok: false, missing: false, error}. Strict on purpose: a misspelled "probe" that was skipped in
// silence would read as "no probe". The contract's own path is critical whether or not the file lists it.
export function parseContract(value) {
  const no = (why) => ({ ok: false, missing: false, error: CONTRACT_PATH + " is invalid: " + why });
  let c = value;
  if (typeof value === "string") try { c = JSON.parse(value); } catch (e) { return no("not JSON (" + e.message + ")"); }
  if (c === null || typeof c !== "object" || Array.isArray(c)) return no("it must be an object");
  const extra = Object.keys(c).filter((k) => !KEYS.includes(k));
  if (extra.length) return no("unknown key " + extra.join(", "));
  if (c.version !== 1) return no("version must be 1");
  if (!Array.isArray(c.critical) || !c.critical.every(isText)) return no("critical must be an array of paths");
  const critical = c.critical.map((p) => p.trim().replace(/^(\.\/)+/, ""));
  const lost = critical.find((p) => !p || p.startsWith("/") || p.split("/").includes(".."));
  if (lost !== undefined) return no("critical paths are relative to the repo root: " + JSON.stringify(lost));
  for (const k of ["check", "deliver"]) if (!isText(c[k])) return no(k + " must be a shell command");
  if (c.probe != null && typeof c.probe !== "string") return no("probe must be a shell command or null");
  return { ok: true, contract: { version: 1, critical: [...new Set([...critical, CONTRACT_PATH])], check: c.check, deliver: c.deliver, probe: isText(c.probe) ? c.probe : null } };
}

// --- Trusted read ----------------------------------------------------------------------------------------------------------
// The contract as ref has it, whatever is checked out. The working tree counts only in a repo without a single commit, where
// there is no branch to trust yet. Never throws.
export async function loadContract(repoDir, { ref = "main", exec = spawnExec } = {}) {
  const no = (error, missing = false) => ({ ok: false, missing, error }), absent = () => no("missing " + CONTRACT_PATH + " \u2014 run loomr init", true);
  const git = (...args) => exec(["git", "-C", repoDir, ...args]);
  const find = async (rev) => { const r = await git("rev-parse", "--verify", "--quiet", "--end-of-options", rev); return r.code === 0 ? String(r.stdout).trim() : null; };
  try {
    const commit = (await find("refs/heads/" + ref + "^{commit}")) ?? (await find(ref + "^{commit}"));
    if (commit) {
      const blob = await find(commit + ":" + CONTRACT_PATH);
      if (!blob) return absent();
      const r = await git("cat-file", "blob", blob);
      return r.code === 0 ? parseContract(String(r.stdout)) : no("cannot read " + CONTRACT_PATH + " on " + ref);
    }
    const any = await git("rev-list", "--all", "-n", "1");
    if (any.code !== 0) return no("not a git repo: " + repoDir);
    if (String(any.stdout).trim()) return no("no branch " + ref + " in " + repoDir + " to read " + CONTRACT_PATH + " from");
    const path = join(repoDir, CONTRACT_PATH);
    return existsSync(path) ? parseContract(readFileSync(path, "utf8")) : absent();
  } catch (e) { return no("cannot read " + CONTRACT_PATH + ": " + String(e?.message ?? e)); }
}

// --- Running its commands ------------------------------------------------------------------------------------------------------
// argv of one contract command, run in dir. A var set to null is removed from the environment.
export function contractCommand(dir, command, vars = {}) {
  const all = Object.entries(vars);
  return ["env", ...all.filter(([, v]) => v === null).flatMap(([k]) => ["-u", k]), ...all.filter(([, v]) => v !== null).map(([k, v]) => k + "=" + v), "sh", "-c", 'cd "$0" || exit 1; eval "$1"', dir, command];
}
// {ok, note}: note is what a failed command said, its start and its end.
export async function runContract(dir, command, vars, exec = spawnExec) {
  const r = await Promise.resolve().then(() => exec(contractCommand(dir, command, vars))).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
  if (r.code === 0) return { ok: true, note: null };
  const said = (String(r.stderr ?? "").trim() || String(r.stdout ?? "").trim()).replace(/\s+/g, " ");
  return { ok: false, note: said.length > 400 ? said.slice(0, 200) + " \u2026 " + said.slice(-200) : said || "exited " + r.code };
}

// --- loomr init ----------------------------------------------------------------------------------------------------------------
// By default a merge of the proven commit into a checked-out main, undone on a conflict. It never pushes, and a second run
// is a no-op, as every deliver command must be: after a crash the reconciler runs it again.
// Every git call runs with hooks and fsmonitor off: a branch that wrote either into a shared .git must not run code in main.
const MERGE = `git() { command git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"; }; [ "$(git symbolic-ref --short HEAD)" = main ] || { echo 'main is not checked out' >&2; exit 1; }; git merge --no-edit "$LOOMR_HEAD" || { git merge --abort; exit 1; }`;
const NO_CHECK = "echo 'set the check command in " + CONTRACT_PATH + "' >&2; exit 1";
// What a check is defined by: a branch that may edit one of these can make its own check pass.
const GATES = ["scripts/harness.sh", "install.sh", "Makefile", "package.json", "bunfig.toml", "pyproject.toml", "pytest.ini", "setup.cfg", "tox.ini", "Cargo.toml", "go.mod", ".gitlab-ci.yml", ".github/workflows/", ".circleci/"];

function jsChecks(has, read) {
  let scripts = {};
  try { scripts = JSON.parse(read("package.json")).scripts ?? {}; } catch {}
  const [pm, install] = has("bun.lock") || has("bun.lockb") ? ["bun", "bun install --frozen-lockfile"] : has("pnpm-lock.yaml") ? ["pnpm", "pnpm install --frozen-lockfile"]
    : has("yarn.lock") ? ["yarn", "yarn install --frozen-lockfile"] : ["npm", has("package-lock.json") ? "npm ci" : null];
  const steps = ["check", "typecheck", "lint", "test"].filter((n) => scripts[n] && !/no test specified/.test(scripts[n])).map((n) => pm + " run " + n);
  if (!steps.length && pm === "bun") steps.push("bun test");
  return steps.length ? [install, ...steps].filter(Boolean) : [];
}

// A contract for the stack found in repoDir. With no check to be found, the check it writes fails until a person sets one.
export function detectContract(repoDir) {
  const has = (p) => existsSync(join(repoDir, p)), read = (p) => { try { return readFileSync(join(repoDir, p), "utf8"); } catch { return ""; } };
  const critical = [...GATES.filter(has), CONTRACT_PATH], harness = read("scripts/harness.sh"), checks = [];
  const entry = harness && (statSync(join(repoDir, "scripts/harness.sh")).mode & 0o111 ? "./" : "bash ") + "scripts/harness.sh";
  if (/\bcheck\b/.test(harness)) checks.push(entry + " check");
  else {
    if (has("package.json")) checks.push(...jsChecks(has, read));
    if (["pyproject.toml", "pytest.ini", "setup.py", "setup.cfg", "tox.ini"].some(has)) checks.push(has("uv.lock") ? "uv run pytest" : has("poetry.lock") ? "poetry run pytest" : "python3 -m pytest");
    if (has("Cargo.toml")) checks.push("cargo test");
    if (has("go.mod")) checks.push("go vet ./...", "go test ./...");
    const target = /^(check|test)\s*:/m.exec(read("Makefile"))?.[1];
    if (!checks.length && target) checks.push("make " + target);
  }
  const ships = /\bship\b/.test(harness) && /--merge\b/.test(harness);
  return { version: 1, critical, check: checks.join(" && ") || NO_CHECK, deliver: ships ? entry + ' ship --merge "$LOOMR_BRANCH"' + (/--retire\b/.test(harness) ? " --retire" : "") : MERGE, probe: null };
}

// {ok: true, path, contract, unchecked} or {ok: false, error}. unchecked: no check command was found.
export function initContract(repoDir, { force = false } = {}) {
  const path = join(resolve(repoDir), CONTRACT_PATH);
  if (existsSync(path) && !force) return { ok: false, error: path + " exists; --force overwrites it" };
  const contract = detectContract(repoDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(contract, null, 2) + "\n");
  return { ok: true, path, contract, unchecked: contract.check === NO_CHECK };
}
