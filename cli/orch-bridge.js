// loomr orch bridge: lets `loomr serve` (:4200) talk to the orchestrator already live in Herdr instead of starting a second one.
// list: hc ls --json → top-level non-shell agents (guarded first); feed: flockbook-modfeed's structured rows, folded like
// the Flockbook Orch mode; send: hc send. Nothing here throws: every failure comes back as { ok: false, error }.
import { basename } from "node:path";
import { homedir } from "node:os";
import { spawnExec, makeRuntime } from "./runtime.js";
import { guardedTerminals } from "./guard.js";
import { readEvents, foldThreads, DEFAULT_FILE } from "./feed.js";

export const ORCH_TERMINAL_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const SHELLS = new Set(["zsh", "bash", "fish", "sh", "shell", "nu", "pwsh", "tmux"]);
export const FEED_LIMIT = 80, FEED_MAX = 500, MODFEED_TIMEOUT_MS = 15000;
const bare = (a) => String(a ?? "").replace(/^hc:/, "");
const errOf = (e) => String(e?.message ?? e);

const homeOf = (env) => env.HOME || homedir();
export const modfeedBin = (env = process.env) => env.FLOCKBOOK_MODFEED || homeOf(env) + "/.config/herdr-app/flockbook/bin/flockbook-modfeed";
export const herdrHome = (env = process.env) => env.HERDR_HOME || homeOf(env) + "/.config/herdr-app";

// hc ls --json → its terminal list; a missing or failing hc reads as no terminals.
export async function hcTerminals(exec = spawnExec) {
  const r = await exec(["hc", "ls", "--json"]).catch(() => null);
  if (r?.code !== 0) return [];
  try { const l = JSON.parse(r.stdout).terminals; return Array.isArray(l) ? l : []; } catch { return []; }
}

const repoOf = (t) => String(t.where ?? "").split(" / ")[0].trim() || (t.cwd ? basename(t.cwd) : null) || null;

// Live Herdr orchestrators: live, top-level (no parent), a real agent (not a shell), not a dispatched worker's terminal.
// A guarded terminal (.state/orchestrators/* marker) always counts and sorts first; then working before idle, then busiest.
export async function listLiveOrchestrators({ file = DEFAULT_FILE, env = process.env, exec = spawnExec, repo = null, terminals = null } = {}) {
  try {
    const list = terminals ?? (await hcTerminals(exec));
    const guarded = new Set([...(file ? guardedTerminals(file) : [])].map(bare));
    let workers = new Set();
    if (file) {
      try { workers = new Set(foldThreads(await readEvents(file)).filter((t) => !t.retired && t.terminal).map((t) => bare(t.terminal))); } catch {}
    }
    const out = [];
    for (const t of list) {
      if (t?.state !== "live" || !t.address || t.parent) continue;
      const id = bare(t.address), agent = t.agent ? String(t.agent) : null, g = guarded.has(id) || (t.name != null && guarded.has(bare(t.name)));
      if (!g && (!agent || SHELLS.has(agent.toLowerCase()) || workers.has(id))) continue;
      const r = repoOf(t);
      if (repo && r !== repo) continue;
      out.push({ terminal: id, repo: r, cwd: t.cwd ?? null, agent, name: t.name ?? null, status: t.status ?? null, guarded: g, turn: Number.isFinite(t.turn) ? t.turn : null });
    }
    const busy = (o) => (o.status === "working" ? 1 : 0);
    return out.sort((a, b) => Number(b.guarded) - Number(a.guarded) || busy(b) - busy(a) || (b.turn ?? 0) - (a.turn ?? 0) || a.terminal.localeCompare(b.terminal));
  } catch { return []; }
}

// modfeed JSONL → its rows in order (a splice at N cuts the rows back to N before the next ones arrive).
export function parseModfeed(text) {
  let rows = [], error = null;
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.type === "splice" && Number.isInteger(o.at) && o.at < rows.length) rows = rows.slice(0, Math.max(0, o.at));
    else if (o?.type === "row" && o.k) { const { type, ...row } = o; rows.push(row); }
    else if (o?.type === "error") error = o.message || o.code || "modfeed error";
  }
  return { rows, error };
}

// Orch mode: loomr/hc collaboration notes and tool rows collapse into one quiet chip per run; blank assistant rows drop.
const NOTE_RE = /^\s*<(loomr|hc)>/;
export const isNote = (r) => r?.k === "user" && (r.from != null || NOTE_RE.test(String(r.text ?? "")));
export const isTool = (r) => r?.k === "tools" || r?.k === "tool" || r?.k === "tool_group";
const blank = (r) => r?.k === "assistant" && !String(r.text ?? "").trim() && !r.pics?.length && !r.images;
const calls = (r) => (r.chips?.length ? r.chips.reduce((n, c) => n + Math.max(1, c.calls?.length ?? 0), 0) : Math.max(1, r.calls?.length ?? 0));
export const quietLabel = (q) => "已静默处理 " + [q.notes && q.notes + " 条协作", q.tools && q.tools + " 次工具调用"].filter(Boolean).join(" · ");

export function foldOrch(rows) {
  const out = [];
  let run = null;
  const end = () => {
    if (!run) return;
    const q = { id: "quiet-" + run[0].id, k: "quiet", count: run.length, notes: 0, tools: 0, ts: run.at(-1).ts ?? null, label: "" };
    for (const r of run) isNote(r) ? q.notes++ : (q.tools += calls(r));
    q.label = quietLabel(q);
    out.push(q);
    run = null;
  };
  for (const r of rows) {
    if (blank(r)) continue;
    if (isNote(r) || isTool(r)) (run ??= []).push(r);
    else { end(); out.push(r); }
  }
  end();
  return out;
}

const withTimeout = (p, ms) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error("flockbook-modfeed timed out after " + ms + "ms")), ms);
  p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
});

// The orchestrator's structured conversation: modfeed rows, Orch-folded, newest `limit`. Degrades to { ok: false, rows: [] }.
export async function readOrchFeed({ terminal, limit = FEED_LIMIT, env = process.env, exec = spawnExec, terminals = null, timeoutMs = MODFEED_TIMEOUT_MS } = {}) {
  const id = bare(terminal);
  if (!ORCH_TERMINAL_RE.test(id)) return { ok: false, terminal: id, error: "terminal must match " + ORCH_TERMINAL_RE.source, rows: [] };
  const n = Math.min(FEED_MAX, Math.max(1, Number.parseInt(limit, 10) || FEED_LIMIT));
  try {
    const [r, list] = await Promise.all([
      withTimeout(Promise.resolve().then(() => exec([modfeedBin(env), "feed", "--terminal", id, "--home", herdrHome(env)])), timeoutMs),
      terminals ? Promise.resolve(terminals) : hcTerminals(exec),
    ]);
    const live = list.find((t) => t?.state === "live" && (bare(t.address) === id || t.name === id));
    const { rows, error } = parseModfeed(r?.stdout);
    if (error || (r?.code !== 0 && !rows.length)) return { ok: false, terminal: id, error: error || String(r?.stderr ?? "").trim().split("\n")[0] || "flockbook-modfeed exited " + r?.code, rows: [] };
    const shown = foldOrch(rows);
    return { ok: true, terminal: id, status: live?.status ?? null, rows: shown.slice(-n), total: shown.length };
  } catch (e) { return { ok: false, terminal: id, error: errOf(e), rows: [] }; }
}

// hc send to a live orchestrator. code: 400 bad input, 404 not live, 502 hc send failed.
export async function sendToOrch({ terminal, text, env = process.env, exec = spawnExec, terminals = null } = {}) {
  const id = typeof terminal === "string" ? bare(terminal) : "";
  if (!ORCH_TERMINAL_RE.test(id)) return { ok: false, code: 400, terminal: id, error: "terminal must match " + ORCH_TERMINAL_RE.source };
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) return { ok: false, code: 400, terminal: id, error: "send needs a non-empty text" };
  try {
    const list = terminals ?? (await hcTerminals(exec));
    if (!list.some((t) => t?.state === "live" && (bare(t.address) === id || t.name === id))) return { ok: false, code: 404, terminal: id, error: "terminal not live in hc: " + id };
    const r = await makeRuntime("hc", { env, exec }).send(id, body);
    return r.ok ? { ok: true, terminal: id } : { ok: false, code: 502, terminal: id, error: r.note };
  } catch (e) { return { ok: false, code: 502, terminal: id, error: errOf(e) }; }
}
