// The Lead registry: one marker file per Lead terminal in <feed dir>/orchestrators/, written by `loomr lead`, `loomr guard on`
// and a rename. The guard, the Lead list and the notice router all read it here.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const markerOf = (feedFile, session) => dirname(feedFile) + "/orchestrators/" + session;
export const validSession = (s) => typeof s === "string" && /^[\w:-]{1,128}$/.test(s);
export const bare = (t) => String(t ?? "").replace(/^hc:/, "");
// `loomr lead` becomes its agent, so nobody is left to remove its marker: the marker carries that process's `pid` and ends with it.
const ended = (m) => { if (!(Number.isInteger(m.pid) && m.pid > 0)) return false; try { process.kill(m.pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
// A marker's fields; one that exists but does not parse is {} (it still arms the guard), a missing or an ended one is null.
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
// Every marker in force; the files of ended ones go, as Herdr reads the folder itself and knows no pid.
function markers(feedFile) {
  const dir = dirname(markerOf(feedFile, "x"));
  return (existsSync(dir) ? readdirSync(dir) : []).map((key) => ({ key, path: dir + "/" + key, m: readMarker(dir + "/" + key, { sweep: true }) })).filter((x) => x.m);
}
// A marker file arms the guard, whatever it holds, except a name-only one: {guard: false, name}, the custom name of a
// lead nobody guards. It carries no `terminal` (its file name is the terminal), so no marker reader counts it as guarded.
export const isOrchestrator = (feedFile, session) => { const m = validSession(session) ? readMarker(markerOf(feedFile, session)) : null; return Boolean(m) && m.guard !== false; };
// Every readable marker that names its terminal; one without (claude outside a terminal) has no liveness to ask about.
export const terminalMarkers = (feedFile) => markers(feedFile).map((x) => x.m).filter((m) => typeof m.terminal === "string" && m.terminal);

// A custom name as it is stored: one line, trimmed, "" for none. Throws on anything but a string of at most NAME_MAX characters.
export const NAME_MAX = 32;
export function cleanName(value) {
  if (typeof value !== "string") throw new Error("name must be a string");
  const name = value.replace(/[\s\p{Cc}]+/gu, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  if ([...name].length > NAME_MAX) throw new Error("name must be at most " + NAME_MAX + " characters");
  return /[^\s\p{C}]/u.test(name) ? name : "";
}
// Map(terminal → custom name), from the markers: there is no other store.
export const customNames = (feedFile) => new Map(markers(feedFile).filter((x) => typeof x.m.name === "string" && x.m.name).map((x) => [bare(x.m.terminal || x.key), x.m.name]));
// Names a terminal's lead on every marker it has, or on a name-only one when it has none; "" clears it again.
// False when the terminal has no marker and cannot key one.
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
export const guardedTerminals = (feedFile) => new Set(terminalMarkers(feedFile).map((m) => m.terminal));
