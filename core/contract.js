// The delivery contract's pure half: loomr's hard path sets, the one pattern matcher, the schema of .loomr/contract.json and
// the argv of one contract command. cli/contract.js reads the contract from git and runs its commands; cli/policy.js,
// cli/kernel.js, cli/ratchet.js and cli/reconciler.js take the sets and the matcher from here.
export const CONTRACT_PATH = ".loomr/contract.json";

// --- Paths: loomr's own hard sets and the one pattern matcher --------------------------------------------------------------
// The single source of both sets and of path matching.
// DOCS: prose and the preview image, the paths a docs-only change may touch.
export const DOCS = [/^[^/]+\.md$/, /^docs\//, /^preview\.png$/];
// CRITICAL: the guard with its Lead registry, the gates, the merge judge with its contract, manifold and cache, the worker
// sandbox, the installer, and the tests that hold the architecture (no import cycle, a pure core, the layers, closed cache
// closures, the deterministic simulation of the autonomous loop), the bot contract, and the workspace phase that lets a bot ask
// for a new repo (core/workspace.js and its red team), and the outbound webhook's delivery rules (core/bot-spike.js and its
// simulation). A gate's pure half in core/ is as critical as its shell.
export const CRITICAL = ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", CONTRACT_PATH];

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

// --- A command ------------------------------------------------------------------------------------------------------------------
// argv of one contract command, run in dir. A var set to null is removed from the environment.
export function contractCommand(dir, command, vars = {}) {
  const all = Object.entries(vars);
  return ["env", ...all.filter(([, v]) => v === null).flatMap(([k]) => ["-u", k]), ...all.filter(([, v]) => v !== null).map(([k, v]) => k + "=" + v), "sh", "-c", 'cd "$0" || exit 1; eval "$1"', dir, command];
}
