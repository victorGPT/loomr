import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const markerOf = (feedFile, session) => dirname(feedFile) + "/orchestrators/" + session;
export const validSession = (s) => typeof s === "string" && /^[\w:-]{1,128}$/.test(s);
export const bare = (t) => String(t ?? "").replace(/^hc:/, "");
const ended = (m) => { if (!(Number.isInteger(m.pid) && m.pid > 0)) return false; try { process.kill(m.pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
export function readMarker(path, { sweep = false } = {}) {
  let text, m;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  try { m = JSON.parse(text); } catch { return {}; }
  if (!m || typeof m !== "object" || Array.isArray(m)) return {};
  if (!ended(m)) return m;
  if (sweep) rmSync(path, { force: true });
  return null;
}
export const writeMarker = (path, m) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(m) + "\n"); };
function markers(feedFile) {
  const dir = dirname(markerOf(feedFile, "x"));
  return (existsSync(dir) ? readdirSync(dir) : []).map((key) => ({ key, path: dir + "/" + key, m: readMarker(dir + "/" + key, { sweep: true }) })).filter((x) => x.m);
}
export const isOrchestrator = (feedFile, session) => { const m = validSession(session) ? readMarker(markerOf(feedFile, session)) : null; return Boolean(m) && m.guard !== false; };
export const terminalMarkers = (feedFile) => markers(feedFile).map((x) => x.m).filter((m) => typeof m.terminal === "string" && m.terminal);

export const NAME_MAX = 32;
export function cleanName(value) {
  if (typeof value !== "string") throw new Error("name must be a string");
  const name = value.replace(/[\s\p{Cc}]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if ([...name].length > NAME_MAX) throw new Error("name must be at most " + NAME_MAX + " characters");
  return /[^\s\p{C}]/u.test(name) ? name : "";
}
export const SCOPE_MAX = 160;
export function cleanScope(value) {
  if (typeof value !== "string") throw new Error("scope must be a string");
  if (value.includes("\0")) throw new Error("scope must not contain NUL");
  const scope = value.replace(/[\s\p{Cc}]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if ([...scope].length > SCOPE_MAX) throw new Error("scope must be at most " + SCOPE_MAX + " characters");
  return /[^\s\p{C}]/u.test(scope) ? scope : "";
}
export const customNames = (feedFile) => new Map(markers(feedFile).filter((x) => typeof x.m.name === "string" && x.m.name).map((x) => [bare(x.m.terminal || x.key), x.m.name]));
export function nameTerminal(feedFile, terminal, name) {
  const id = bare(terminal), mine = markers(feedFile).filter((x) => bare(x.m.terminal || x.key) === id);
  for (const { path, m } of mine) {
    const { name: old, ...rest } = m;
    if (!name && m.guard === false) rmSync(path, { force: true });
    else if ((old ?? "") !== name) writeMarker(path, name ? { ...rest, name } : rest);
  }
  if (mine.length || !name) return true;
  if (!validSession(id)) return false;
  writeMarker(markerOf(feedFile, id), { guard: false, name });
  return true;
}
const hasPid = (m) => Number.isInteger(m.pid) && m.pid > 0;
const newest = (list) => list.reduce((a, b) => (a && String(a.m.ts ?? "") > String(b.m.ts ?? "") ? a : b), null);
function holders(list) {
  const running = list.filter((x) => hasPid(x.m));
  return running.length ? running : list.length ? [newest(list)] : [];
}
export function scopeTerminal(feedFile, terminal, scope) {
  const id = bare(terminal), mine = markers(feedFile).filter((x) => x.m.guard !== false && bare(x.m.terminal || x.key) === id), held = new Set(holders(mine));
  for (const x of mine) {
    const { scope: old, ...rest } = x.m, next = held.has(x) ? scope : "";
    if ((old ?? "") !== next) writeMarker(x.path, next ? { ...rest, scope: next } : rest);
  }
  return mine.length > 0;
}
export function scopeAfter(old, meta) {
  if (meta.scope !== undefined) return meta.scope;
  const same = !meta.repo || (old?.repo ? old.repo === meta.repo : old?.cwd === meta.cwd);
  return (same && old?.scope) || "";
}
const byAge = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
export function leadMarks(feedFile) {
  const by = new Map();
  for (const m of terminalMarkers(feedFile)) if (m.guard !== false) by.set(bare(m.terminal), [...(by.get(bare(m.terminal)) ?? []), { m }]);
  return new Map([...by].map(([id, list]) => [id, newest(holders(list)).m]));
}
export function leadRoster(feedFile, { repo, self = null }) {
  const names = customNames(feedFile), leads = leadMarks(feedFile), you = bare(self?.terminal);
  if (self?.starting && you) leads.set(you, { repo: self.repo, agent: self.agent, pid: self.starting, scope: scopeAfter(readMarker(markerOf(feedFile, self.session)), self) });
  return [...leads].filter(([, m]) => m.repo === repo && hasPid(m))
    .map(([terminal, m]) => ({ terminal, name: (terminal === you && self.name) || names.get(terminal) || null, agent: m.agent || null, scope: m.scope || null, ...(terminal === you ? { you: true } : {}) }))
    .sort((a, b) => byAge(a.terminal, b.terminal));
}
export const leadRepo = (feedFile, terminal) => leadMarks(feedFile).get(bare(terminal))?.repo ?? null;
export const guardedTerminals = (feedFile) => new Set(terminalMarkers(feedFile).map((m) => m.terminal));
