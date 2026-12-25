export const CONTRACT_PATH = ".loomr/contract.json";

export const DOCS = [/^[^/]+\.md$/, /^docs\//, /^preview\.png$/];
export const CRITICAL = [CONTRACT_PATH, "cli/contract.js", "core/contract.js", "cli/policy.js", "core/policy.js", "cli/confine.js", "scripts/harness.sh", "install.sh"];
export const approvedBy = (threads, head) => (head && threads.find((t) => !t.retired && t.evidence_head === head && t.approval?.head === head)) || null;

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
const caseless = (p) => unDot(p).toLowerCase().toUpperCase().toLowerCase().normalize("NFC");
const reaches = (p, f) => coversPath(p, f) || (p !== "" && (p.startsWith(f + "/") || (!WILD.test(p) && !p.endsWith("/") && f.startsWith(p + "/"))));
export const matchesCritical = (filePath, patterns = CRITICAL) => patterns.some((p) => reaches(unDot(p), unDot(filePath)) || reaches(caseless(p), caseless(filePath)));
export function parseOwns(thread) {
  if (Array.isArray(thread?.owns)) return thread.owns.map(unDot).filter(Boolean);
  const lines = String(thread?.body ?? "").split(/\r?\n/), at = lines.findIndex((l) => /^[\s#*_]*owns[*_]*\s*(\([^)]*\))?\s*:[\s*_]*$/i.test(l));
  if (at < 0) return null;
  const out = [];
  for (const l of lines.slice(at + 1)) {
    const item = /^\s*[-*\u2022]\s+(.*)$/.exec(l)?.[1];
    if (item !== undefined) out.push(...item.split(/,\s*/).map((s) => unDot(/^`([^`]+)`/.exec(s.trim())?.[1] ?? s.trim().split(/\s/)[0])));
    else if (l.trim() || out.length) break;
  }
  const paths = out.filter(Boolean);
  return paths.length ? paths : null;
}
function meets(a, b) {
  const x = a.split("/"), y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i].includes("**") || y[i].includes("**") || (WILD.test(x[i]) && WILD.test(y[i]))) return true;
    if (!coversPath(x[i], y[i]) && !coversPath(y[i], x[i])) return false;
  }
  return true;
}
const vague = (p) => p.split("/").some((s) => s === "" || s === "." || s === "..");
export function criticalOwned(owns, critical) {
  const bare = (p) => caseless(p).replace(/\/+$/, "");
  return critical.find((c) => owns.some((o) => vague(bare(o)) || meets(bare(o), bare(c)))) ?? null;
}
export const WORKSPACES = ["direct", "worktree"];
const KEYS = ["version", "workspace", "critical", "check", "deliver", "probe", "observe", "require_setpoint", "observe_fanin", "observe_paths", "lead_scripts"];
const isText = (v) => typeof v === "string" && v.trim().length > 0;

function repoPaths(key, list) {
  if (!Array.isArray(list) || !list.every(isText)) return { error: key + " must be an array of paths" };
  const paths = list.map(unDot), lost = paths.find((p) => !p || p.startsWith("/") || p.split("/").includes(".."));
  return lost === undefined ? { paths: [...new Set(paths)] } : { error: key + " entries are relative to the repo root: " + JSON.stringify(lost) };
}

const NOT_EXACT = /[\s*?[\]{};|&<>()$\\`'"]/;
function repoFiles(key, list) {
  const read = repoPaths(key, list);
  if (read.error) return read;
  const bad = list.find((p) => NOT_EXACT.test(p) || unDot(p).split("/").some((s) => s === "" || s === "."));
  return bad === undefined ? read : { error: key + " entries are exact file paths, with no wildcard, folder, space or shell character: " + JSON.stringify(bad) };
}

export function setpointTrigger(contract, { needs = [], owns = null } = {}) {
  if (contract?.require_setpoint === true) return "require_setpoint: true covers every thread";
  if (contract?.observe_fanin === true && needs.length >= 2) return "observe_fanin: true covers a thread that needs " + needs.length + " others (" + needs.join(", ") + ")";
  const hit = contract?.observe_paths?.length && Array.isArray(owns) ? owns.find((p) => matchesCritical(p, contract.observe_paths)) : undefined;
  return hit === undefined ? null : "observe_paths covers " + hit + ", which it owns";
}

export function parseContract(value) {
  const no = (why) => ({ ok: false, missing: false, error: CONTRACT_PATH + " is invalid: " + why });
  let c = value;
  if (typeof value === "string") try { c = JSON.parse(value); } catch (e) { return no("not JSON (" + e.message + ")"); }
  if (c === null || typeof c !== "object" || Array.isArray(c)) return no("it must be an object");
  const extra = Object.keys(c).filter((k) => !KEYS.includes(k));
  if (extra.length) return no("unknown key " + extra.join(", "));
  if (c.version !== 1) return no("version must be 1");
  if (c.workspace !== undefined && !WORKSPACES.includes(c.workspace)) return no("workspace must be " + WORKSPACES.join(" or "));
  const critical = repoPaths("critical", c.critical), observed = repoPaths("observe_paths", c.observe_paths === undefined ? [] : c.observe_paths), scripts = repoFiles("lead_scripts", c.lead_scripts === undefined ? [] : c.lead_scripts);
  for (const { error } of [critical, observed, scripts]) if (error) return no(error);
  for (const k of ["check", "deliver"]) if (!isText(c[k])) return no(k + " must be a shell command");
  for (const k of ["probe", "observe"]) if (c[k] != null && typeof c[k] !== "string") return no(k + " must be a shell command or null");
  for (const k of ["require_setpoint", "observe_fanin"]) if (c[k] !== undefined && typeof c[k] !== "boolean") return no(k + " must be true or false");
  return { ok: true, contract: { version: 1, workspace: c.workspace, critical: [...new Set([...critical.paths, CONTRACT_PATH])], check: c.check, deliver: c.deliver, probe: isText(c.probe) ? c.probe : null, observe: isText(c.observe) ? c.observe : null, require_setpoint: Boolean(c.require_setpoint), observe_fanin: Boolean(c.observe_fanin), observe_paths: observed.paths, lead_scripts: scripts.paths } };
}
