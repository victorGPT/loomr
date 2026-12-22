export const CONTRACT_PATH = ".loomr/contract.json";

export const DOCS = [/^[^/]+\.md$/, /^docs\//, /^preview\.png$/];
export const CRITICAL = ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", "core/ledger.js", "core/reconciler.js", CONTRACT_PATH];

const unDot = (p) => String(p).trim().replace(/^(\.\/)+/, "");
const WILD = /[*?]/;
const globCache = new Map();
function globRe(g) {
  let re = globCache.get(g);
  if (!re) {
    const body = g.split(/(\*\*\/|\*\*|\*|\?)/).map((s) => (s === "**/" ? "(?:.*/)?" : s === "**" ? ".*" : s === "*" ? "[^/]*" : s === "?" ? "[^/]" : s.replace(/[.+^$\x7b}()|[\]\\]/g, "\\$&"))).join("");
    globCache.set(g, (re = new RegExp("^" + body + "$", "s")));
  }
  return re;
}
export function coversPath(pattern, filePath) {
  const p = unDot(pattern), f = unDot(filePath);
  if (!p) return false;
  if (p === "*" || p === f) return true;
  if (!WILD.test(p)) return p.endsWith("/") && f.startsWith(p);
  return globRe(p.endsWith("/") ? p + "**" : p).test(f);
}
export const matchesCritical = (filePath, patterns = CRITICAL) =>
  patterns.some((p) => coversPath(p, filePath) || (!WILD.test(p) && !unDot(p).endsWith("/") && unDot(p) !== "" && unDot(filePath).startsWith(unDot(p) + "/")));
const KEYS = ["version", "critical", "check", "deliver", "probe", "observe", "require_setpoint"];
const isText = (v) => typeof v === "string" && v.trim().length > 0;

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
  for (const k of ["probe", "observe"]) if (c[k] != null && typeof c[k] !== "string") return no(k + " must be a shell command or null");
  if (c.require_setpoint !== undefined && typeof c.require_setpoint !== "boolean") return no("require_setpoint must be true or false");
  return { ok: true, contract: { version: 1, critical: [...new Set([...critical, CONTRACT_PATH])], check: c.check, deliver: c.deliver, probe: isText(c.probe) ? c.probe : null, observe: isText(c.observe) ? c.observe : null, require_setpoint: Boolean(c.require_setpoint) } };
}

export function contractCommand(dir, command, vars = {}) {
  const all = Object.entries(vars);
  return ["env", ...all.filter(([, v]) => v === null).flatMap(([k]) => ["-u", k]), ...all.filter(([, v]) => v !== null).map(([k, v]) => k + "=" + v), "sh", "-c", 'cd "$0" || exit 1; eval "$1"', dir, command];
}
