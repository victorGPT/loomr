// loomr outline: one outline per workspace, a Markdown file at <feed dir>/outlines/<repo>.md, and the pull queue that hands
// an item to a repo's Lead. A plain note is never sent: only an explicit promote (now) or an item the human queued, pulled by
// serve when the target repo has room (no BLOCKED thread, no working worker, an idle Lead). An item goes to its own
// workspace's Lead unless the human names another repo; the outline it came from keeps the strikethrough.
// Each outline line is a Markdown list item; what Markdown cannot say (id, collapsed, queued, promoted) rides in a trailing
// <!-- loomr:{...} --> comment, so the file stays clean in any editor and a hand-written line still parses.
// The strikethrough is code-owned: only a delivery here (promoteOutlineNode, flushOutlineQueue) sets promoted, on the item and
// every node under it, and a save from the page can never forge, clear or rewrite it (a sent node is a read-only tombstone).
// Nothing here throws to a caller: every failure comes back as { ok: false, code, error }.
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { readEvents, foldThreads, withStatus, liveCandidates, lockExclusive, DEFAULT_FILE } from "./ledger.js";
import { REPO_RE } from "./chat.js";
import { sendToOrch, ORCH_TERMINAL_RE } from "./orch-bridge.js";
import { hcTerminals, listLiveOrchestrators } from "./terminals.js";
import { makeRuntime, spawnExec } from "./runtime.js";

export const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const PROMOTE_MODES = ["now", "queue", "cancel_queue"], SENT_MODES = ["now", "idle"];
export const NODES_MAX = 5000, TEXT_MAX = 20_000, DEPTH_MAX = 32;
export const OUTLINE_FLUSH_MS = 5000, OUTLINE_SETTLE_MS = 30_000;
const META = "<!-- loomr:", META_END = " -->";
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const BUSY = new Set(["working", "blocked"]);

class OutlineError extends Error { constructor(code, message) { super(message); this.code = code; } }
const no = (code, error) => { throw new OutlineError(code, error); };
const failed = (e) => ({ ok: false, code: e instanceof OutlineError ? e.code : 500, error: String(e?.message ?? e) });
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isIso = (v) => typeof v === "string" && ISO_RE.test(v) && !Number.isNaN(Date.parse(v));
const bare = (a) => String(a ?? "").replace(/^hc:/, "");

// ── File and lock ─────────────────────────────────────────────────────────────────────────────────────────────────
// A repo name is the file's stem, so REPO_RE (no slash, no leading dot) is the whole path-traversal guard.
const checkRepo = (repo, what = "repo") => (typeof repo === "string" && REPO_RE.test(repo) ? repo : no(400, what + " must match " + REPO_RE.source));
export const outlinesDir = (file = DEFAULT_FILE) => dirname(file) + "/outlines";
export const outlinePath = (file, repo) => outlinesDir(file) + "/" + checkRepo(repo) + ".md";
const lockPath = (file) => outlinesDir(file) + "/.lock";
// The repos with an outline on disk: every outlines/<repo>.md whose stem is a repo name, sorted.
export function outlineRepos(file = DEFAULT_FILE) {
  let names;
  try { names = readdirSync(outlinesDir(file)); } catch (e) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return []; throw e; }
  return names.filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3)).filter((r) => REPO_RE.test(r)).sort();
}
// The workspace a command run in cwd works on: a git checkout's main repo (a worktree counts as the repo it was cut from),
// else the directory's own name; null when that is no repo name.
export async function cwdRepo(cwd, exec = spawnExec) {
  const r = await Promise.resolve().then(() => exec(["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"])).catch(() => null);
  const [common = "", top = ""] = r?.code === 0 ? String(r.stdout).trim().split("\n").map((s) => s.trim()) : [];
  const name = common.endsWith("/.git") ? basename(dirname(common)) : top ? basename(top) : basename(cwd);
  return REPO_RE.test(name) ? name : null;
}
const revOf = (text) => (text === null ? "0" : Bun.hash(text).toString(36));
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch (e) { if (e?.code === "ENOENT") return null; throw e; } };

// Every write to an outline holds this lock, one for the outlines folder: one chain per process (flock is per open file, so a
// second fd in the same process would wait on itself), and flock on outlines/.lock across processes (serve, the CLI).
const CHAINS = new Map();
export async function withOutlineLock(file, fn) {
  const path = lockPath(file), prev = CHAINS.get(path) ?? Promise.resolve();
  let release;
  const mine = prev.then(() => new Promise((r) => { release = r; }));
  CHAINS.set(path, mine);
  await prev;
  let fd = null;
  try {
    mkdirSync(dirname(path), { recursive: true });
    fd = openSync(path, "a");
    await lockExclusive(fd);
    return await fn();
  } finally {
    if (fd !== null) closeSync(fd);
    release();
    if (CHAINS.get(path) === mine) CHAINS.delete(path);
  }
}

// ── Nodes ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// A node: { id, text, depth, collapsed, queued: null|{repo, queuedAt, includeAncestors},
// promoted: null|{repo, terminal, sentAt, mode: "now"|"idle"} }.
const randomId = () => "n" + Date.now().toString(36) + [...crypto.getRandomValues(new Uint8Array(3))].map((b) => (b % 36).toString(36)).join("");
const derivedId = (i, text) => "n" + Bun.hash(i + "\0" + text).toString(36).slice(-10);

function cleanQueued(q, at) {
  if (q === null || q === undefined) return null;
  if (!isObj(q) || !REPO_RE.test(String(q.repo ?? "")) || !isIso(q.queuedAt) || (q.includeAncestors !== undefined && typeof q.includeAncestors !== "boolean")) no(400, at + ".queued must be null or {repo, queuedAt, includeAncestors}");
  return { repo: q.repo, queuedAt: q.queuedAt, includeAncestors: q.includeAncestors ?? true };
}
function cleanPromoted(p, at) {
  if (p === null || p === undefined) return null;
  if (!isObj(p) || !REPO_RE.test(String(p.repo ?? "")) || !(p.terminal === null || p.terminal === undefined || ORCH_TERMINAL_RE.test(String(p.terminal))) || !isIso(p.sentAt) || !SENT_MODES.includes(p.mode)) no(400, at + ".promoted must be null or {repo, terminal, sentAt, mode: now|idle}");
  return { repo: p.repo, terminal: p.terminal ?? null, sentAt: p.sentAt, mode: p.mode };
}
const oneLineText = (t) => String(t).replace(/\s*[\r\n]+\s*/g, " ").trim();

// A node from the file's comment, where a field that does not check is dropped (a hand edit never loses the line), or from
// the page or the CLI, checked whole. The page's queued and promoted are never read: those marks are the server's.
function cleanNode(raw, at, { lenient = false, marks = lenient } = {}) {
  if (!isObj(raw)) no(400, at + " must be an object");
  const field = (fn, fb) => { try { return fn(); } catch (e) { if (lenient) return fb; throw e; } };
  const text = field(() => { if (raw.text !== undefined && typeof raw.text !== "string") no(400, at + ".text must be a string"); const t = oneLineText(raw.text ?? ""); if (t.length > TEXT_MAX) no(400, at + ".text over " + TEXT_MAX + " characters"); return t; }, "");
  const depth = field(() => { const d = raw.depth ?? 0; if (!Number.isInteger(d) || d < 0) no(400, at + ".depth must be a non-negative integer"); return Math.min(d, DEPTH_MAX); }, 0);
  const collapsed = field(() => { if (raw.collapsed !== undefined && typeof raw.collapsed !== "boolean") no(400, at + ".collapsed must be a boolean"); return raw.collapsed ?? false; }, false);
  const id = field(() => { if (raw.id !== undefined && raw.id !== null && !NODE_ID_RE.test(String(raw.id))) no(400, at + ".id must match " + NODE_ID_RE.source); return raw.id ?? null; }, null);
  const promoted = marks ? field(() => cleanPromoted(raw.promoted, at), null) : null;
  const queued = marks && !promoted ? field(() => cleanQueued(raw.queued, at), null) : null;
  return { id, text, depth, collapsed, queued, promoted };
}

// The outline's invariants: depth steps down by any amount but up by at most one (the first node sits at 0), and every
// node has an id no other node has (a missing or repeated one gets a fresh one).
function settle(nodes, idOf) {
  const seen = new Set();
  let prev = -1;
  return nodes.map((n, i) => {
    let id = n.id && !seen.has(n.id) ? n.id : idOf(n, i);
    for (let k = 1; seen.has(id); k++) id = idOf(n, i + "." + k);
    seen.add(id);
    const depth = Math.min(n.depth, prev + 1);
    prev = depth;
    return { ...n, id, depth };
  });
}

// The page's nodes, checked: structure, text and folds only (queued and promoted come back null, for the server to fill).
export function normalizeNodes(input) {
  if (!Array.isArray(input)) no(400, "nodes must be an array");
  if (input.length > NODES_MAX) no(400, "at most " + NODES_MAX + " nodes");
  return settle(input.map((raw, i) => cleanNode(raw, "nodes[" + i + "]")), () => randomId());
}
const blankOutline = (nodes) => nodes.every((n) => !n.text);
export const subtreeEnd = (nodes, i) => { let e = i + 1; while (e < nodes.length && nodes[e].depth > nodes[i].depth) e++; return e; };

// ── Markdown ──────────────────────────────────────────────────────────────────────────────────────────────────────
const metaOf = (n) => {
  const m = { id: n.id };
  if (n.collapsed) m.collapsed = true;
  if (n.queued) m.queued = n.queued;
  if (n.promoted) m.promoted = n.promoted;
  return META + JSON.stringify(m).replace(/</g, "\\u003c").replace(/>/g, "\\u003e") + META_END;
};

export function formatOutline(nodes) {
  if (!nodes.length) return "";
  return nodes.map((n) => "  ".repeat(n.depth) + "- " + n.text + (n.text ? " " : "") + metaOf(n)).join("\n") + "\n";
}

// Our own lines and hand-written Markdown alike: "-", "*" or "+" items (a tab counts as 2 spaces); any other non-blank line
// is a plain item too, so nothing typed is lost. Nesting follows the indentation. A line without our comment gets an id
// from its place and text: the same file reads back with the same ids.
export function parseOutline(text) {
  const raw = [], stack = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const lead = /^[ \t]*/.exec(line)[0], indent = lead.replace(/\t/g, "  ").length;
    while (stack.length && stack.at(-1) >= indent) stack.pop();
    const depth = stack.length;
    stack.push(indent);
    let rest = line.slice(lead.length).trimEnd();
    const bullet = /^[-*+](?:\s+|$)/.exec(rest);
    if (bullet) rest = rest.slice(bullet[0].length);
    let meta = {};
    const at = rest.lastIndexOf(META);
    if (at >= 0 && rest.endsWith(META_END)) {
      try { const m = JSON.parse(rest.slice(at + META.length, rest.length - META_END.length)); if (isObj(m)) { meta = m; rest = rest.slice(0, at); } } catch {}
    }
    raw.push({ ...meta, text: rest.trim(), depth });
  }
  return settle(raw.map((r, i) => cleanNode(r, "line " + (i + 1), { lenient: true })), (n, i) => derivedId(i, n.text));
}

// ── Read and write ────────────────────────────────────────────────────────────────────────────────────────────────
// A repo's outline, { nodes, rev }: no file reads as an empty outline (rev "0"), and reading never creates one.
export function readOutline(file, repo) {
  const text = readText(outlinePath(file, repo));
  return { nodes: text === null ? [] : parseOutline(text), rev: revOf(text) };
}
// Writes a repo's outline atomically (temp file, then rename); an outline with no text in any node is no file at all.
export function writeOutline(file, repo, nodes) {
  const path = outlinePath(file, repo);
  if (blankOutline(nodes)) { try { unlinkSync(path); } catch (e) { if (e?.code !== "ENOENT") throw e; } return { nodes: [], rev: "0" }; }
  const text = formatOutline(nodes), tmp = path + "." + process.pid + "." + Date.now().toString(36) + ".tmp";
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(tmp, text);
  try { renameSync(tmp, path); } catch (e) { try { unlinkSync(tmp); } catch {} throw e; }
  return { nodes, rev: revOf(text) };
}

// GET /api/outline?repo=: { ok, repo, nodes, rev }.
export function outlineView(file, repo) {
  try { return { ok: true, repo: checkRepo(repo), ...readOutline(file, repo) }; } catch (e) { return failed(e); }
}

// POST /api/outline/save. Write once, read many for the server's marks: the page edits, reorders, indents and deletes, but
// for every node the disk holds under the same id the server puts back its queued and promoted marks, and a promoted
// node's text, whatever the page sent. A node the page made new carries neither mark. So a stale tab can neither undo a
// background pull nor forge or rewrite a sent item; it can still delete any row, a sent one too.
export async function saveOutline({ file = DEFAULT_FILE, repo, nodes } = {}) {
  try {
    checkRepo(repo);
    const incoming = normalizeNodes(nodes);
    return await withOutlineLock(file, () => {
      const held = new Map(readOutline(file, repo).nodes.map((n) => [n.id, n]));
      const merged = incoming.map((n) => {
        const h = held.get(n.id);
        if (!h) return n;
        return h.promoted ? { ...n, text: h.text, queued: null, promoted: h.promoted } : { ...n, queued: h.queued };
      });
      return { ok: true, repo, ...writeOutline(file, repo, merged) };
    });
  } catch (e) { return failed(e); }
}

// Appends one root node to a repo's outline (the CLI's outline add), queued for that repo's Lead when asked. Never a
// promoted mark.
export async function addOutline({ file = DEFAULT_FILE, repo, text, queue = false, now = Date.now() } = {}) {
  try {
    checkRepo(repo);
    const t = oneLineText(text ?? "");
    if (!t) no(400, "outline add needs a non-empty text");
    if (t.length > TEXT_MAX) no(400, "text over " + TEXT_MAX + " characters");
    return await withOutlineLock(file, () => {
      const cur = readOutline(file, repo);
      if (cur.nodes.length >= NODES_MAX) no(400, "at most " + NODES_MAX + " nodes");
      const queued = queue ? { repo, queuedAt: new Date(now).toISOString(), includeAncestors: true } : null;
      const out = writeOutline(file, repo, settle([...cur.nodes, { id: null, text: t, depth: 0, collapsed: false, queued, promoted: null }], () => randomId()));
      return { ok: true, repo, ...out, node: out.nodes.at(-1) };
    });
  } catch (e) { return failed(e); }
}

// ── Context packing ───────────────────────────────────────────────────────────────────────────────────────────────
// The item, every node under it (folded ones too) and, with includeAncestors, the path of parents above it, never its
// siblings or the rest of the outline; framed so the Lead clarifies lazily before any work is dispatched. A node under it
// that went out before says so. null: no such node, or nothing in it to send.
export const CLARIFY = [
  "It is a raw intent, not a spec. Clarify lazily before any work starts:",
  "1. Inspect the repo's current state (code, open threads, recent commits) to ground the item.",
  "2. Restate the intent in your own words: the goal, the scope, and what done looks like.",
  "3. Surface any product or irreversible decision in Chat or the Inbox (loomr reply --kind blocked), with options and your recommendation.",
  "4. Wait for the human's confirmation before you post threads or dispatch workers.",
];
const itemLine = (n, depth) => "  ".repeat(depth) + "- " + n.text + (n.promoted ? "   [sent before]" : "");

export function packOutlineContext(nodes, nodeId, { includeAncestors = true } = {}) {
  const i = nodes.findIndex((n) => n.id === nodeId);
  if (i < 0) return null;
  const target = nodes[i], path = [];
  if (includeAncestors) for (let d = target.depth, j = i - 1; j >= 0 && d > 0; j--) if (nodes[j].depth < d) { path.unshift(nodes[j]); d = nodes[j].depth; }
  const item = nodes.slice(i, subtreeEnd(nodes, i));
  if (item.every((n) => !n.text)) return null;
  return [
    "<loomr> OUTLINE: the human handed you an item from their outline (" + target.id + ").",
    ...CLARIFY,
    "",
    ...(path.length ? ["Under: " + path.map((n) => n.text || "(blank)").join(" > ")] : []),
    "Item:",
    ...item.map((n) => itemLine(n, n.depth - target.depth)),
  ].join("\n");
}

// ── Handoff ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Where a promote goes: the named terminal when it is a live Lead of the repo, else the repo's first Lead (guarded first),
// else the web Chat when serve has one, else a 409.
async function pickLead({ file, env, exec, repo, terminal, terminals, chat }) {
  const leads = await listLiveOrchestrators({ file, env, exec, repo, terminals });
  if (terminal) return leads.find((o) => o.terminal === bare(terminal)) ?? no(409, "terminal " + bare(terminal) + " is not a live lead for repo " + repo);
  return leads[0] ?? (chat?.send ? { chat: true } : no(409, "no live lead for repo " + repo));
}
async function deliver({ target, repo, text, env, exec, terminals, chat }) {
  if (target.chat) {
    try { await chat.send(repo, text); return { ok: true, via: "chat", terminal: null }; } catch (e) { return { ok: false, code: 502, error: String(e?.message ?? e) }; }
  }
  const r = await sendToOrch({ terminal: target.terminal, text, env, exec, terminals });
  if (r.ok) return { ok: true, via: "lead", terminal: target.terminal };
  // The text reached the terminal but the agent did not start on it: a resend would give it twice, so the claim stands.
  if (r.kind === "not_started") return { ok: true, via: "lead", terminal: target.terminal, note: r.error };
  return { ok: false, code: r.code ?? 502, error: r.error, ...(r.kind ? { kind: r.kind } : {}) };
}

// The strikethrough a delivery writes: promoted on the item and every node under it that does not carry one yet (a node sent
// before keeps its own), queued cleared on all of them, the item folded. Parents and siblings are left as they are.
export function strike(nodes, nodeId, mark) {
  const i = nodes.findIndex((n) => n.id === nodeId);
  if (i < 0) return nodes;
  const end = subtreeEnd(nodes, i);
  return nodes.map((n, k) => (k < i || k >= end ? n : { ...n, queued: null, promoted: n.promoted ?? mark, ...(k === i ? { collapsed: true } : {}) }));
}

// At most once: the claim (the strike) is written under the lock before anything is sent, and only a send that surely did not
// happen takes it back, so no strikethrough stands for a failed send. A second promote, a tick or a restart sees the claim
// and sends nothing. repo: the outline the item is in; to: the repo whose Lead it goes to.
async function claimAndSend({ file, repo, to, nodeId, check, mark, pack, target, env, exec, terminals, chat }) {
  const got = await withOutlineLock(file, () => {
    const cur = readOutline(file, repo), n = cur.nodes.find((x) => x.id === nodeId);
    const stop = check(n, cur);
    if (stop) return { stop };
    const text = packOutlineContext(cur.nodes, nodeId, { includeAncestors: pack });
    if (!text) no(400, "node " + nodeId + " has no text to hand off");
    const struck = strike(cur.nodes, nodeId, mark);
    const before = new Map(cur.nodes.filter((x, k) => struck[k] !== x).map((x) => [x.id, { promoted: x.promoted, queued: x.queued, collapsed: x.collapsed }]));
    writeOutline(file, repo, struck);
    return { text, before };
  });
  if (got.stop) return got.stop;
  const sent = await deliver({ target, repo: to, text: got.text, env, exec, terminals, chat });
  if (!sent.ok) {
    await withOutlineLock(file, () => {
      const cur = readOutline(file, repo), ours = (x) => x.promoted?.sentAt === mark.sentAt && x.promoted.terminal === mark.terminal && x.promoted.repo === mark.repo;
      if (!cur.nodes.some((x) => got.before.has(x.id) && ours(x))) return;
      writeOutline(file, repo, cur.nodes.map((x) => (got.before.has(x.id) && ours(x) ? { ...x, ...got.before.get(x.id) } : x)));
    });
    return sent;
  }
  const cur = readOutline(file, repo);
  return { ok: true, repo, node: cur.nodes.find((x) => x.id === nodeId) ?? null, nodes: cur.nodes, rev: cur.rev, delivered: { repo: to, terminal: sent.terminal, via: sent.via, ...(sent.note ? { note: sent.note } : {}) } };
}

// POST /api/outline/promote. repo names the outline the node is in; the item goes to targetRepo's Lead, by default that same
// repo's. mode now: hand it over at once (strictly idempotent: a sent node is never sent again); queue: mark it for the idle
// pull; cancel_queue: unmark it.
export async function promoteOutlineNode({ file = DEFAULT_FILE, repo, nodeId, targetRepo = null, terminal = null, includeAncestors = true, mode = "now", env = process.env, exec = spawnExec, terminals = null, chat = null, now = () => Date.now() } = {}) {
  try {
    checkRepo(repo);
    if (typeof nodeId !== "string" || !NODE_ID_RE.test(nodeId)) no(400, "nodeId must match " + NODE_ID_RE.source);
    if (!PROMOTE_MODES.includes(mode)) no(400, "mode must be " + PROMOTE_MODES.join("|"));
    const to = targetRepo === null || targetRepo === undefined ? repo : checkRepo(targetRepo, "targetRepo");
    if (terminal !== null && terminal !== undefined && (typeof terminal !== "string" || !ORCH_TERMINAL_RE.test(bare(terminal)))) no(400, "terminal must match " + ORCH_TERMINAL_RE.source);
    if (typeof includeAncestors !== "boolean") no(400, "includeAncestors must be true or false");
    const done = (cur, node, extra = {}) => ({ ok: true, repo, node, nodes: cur.nodes, rev: cur.rev, ...extra });
    const missing = () => no(404, "no node " + nodeId + " in the " + repo + " outline");
    if (mode !== "now") {
      return await withOutlineLock(file, () => {
        const cur = readOutline(file, repo), n = cur.nodes.find((x) => x.id === nodeId) ?? missing();
        if (n.promoted) return done(cur, n, { alreadyPromoted: true });
        const queued = mode === "queue" ? { repo: to, queuedAt: n.queued?.repo === to ? n.queued.queuedAt : new Date(now()).toISOString(), includeAncestors } : null;
        const out = writeOutline(file, repo, cur.nodes.map((x) => (x.id === nodeId ? { ...x, queued } : x)));
        return done(out, out.nodes.find((x) => x.id === nodeId) ?? null);
      });
    }
    const early = readOutline(file, repo), seen = early.nodes.find((x) => x.id === nodeId) ?? missing();
    if (seen.promoted) return done(early, seen, { alreadyPromoted: true });
    const list = terminals ?? (await hcTerminals(exec)), target = await pickLead({ file, env, exec, repo: to, terminal, terminals: list, chat });
    return await claimAndSend({
      file, repo, to, nodeId, pack: includeAncestors, target, env, exec, terminals: list, chat,
      mark: { repo: to, terminal: target.terminal ?? null, sentAt: new Date(now()).toISOString(), mode: "now" },
      check: (n, cur) => (!n ? missing() : n.promoted ? done(cur, n, { alreadyPromoted: true }) : null),
    });
  } catch (e) { return failed(e); }
}

// ── Idle pull ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Every queued, unpromoted node across every repo's outline, oldest queuedAt first ({ repo: its outline, index, node }; the
// node's queued.repo is where it goes); and, per target repo, when the last idle pull to it went.
export function queuedNodes(file) {
  const queue = [], lastIdle = new Map();
  for (const repo of outlineRepos(file)) {
    readOutline(file, repo).nodes.forEach((n, i) => {
      if (n.queued && !n.promoted) queue.push({ repo, index: i, node: n });
      if (n.promoted?.mode === "idle") { const t = Date.parse(n.promoted.sentAt); if (!(lastIdle.get(n.promoted.repo) >= t)) lastIdle.set(n.promoted.repo, t); }
    });
  }
  queue.sort((a, b) => a.node.queued.queuedAt.localeCompare(b.node.queued.queuedAt) || a.repo.localeCompare(b.repo) || a.index - b.index);
  return { queue, lastIdle };
}

// Why a repo cannot take a pulled item now (the WIP limit), or null when it can: no BLOCKED thread (the human's decisions
// are the bottleneck), no LIVE worker that is working, and a live Lead that is neither working nor blocked. For settleMs
// after an idle pull the repo waits, so a Lead whose status has not turned to working yet is not handed a second item.
export function wipGate({ repo, threads, leads, lastIdle = null, now = Date.now(), settleMs = OUTLINE_SETTLE_MS }) {
  const mine = threads.filter((t) => t.repo === repo && !t.retired);
  const blocked = mine.filter((t) => t.status.startsWith("BLOCKED")).length;
  if (blocked) return "blocked: " + blocked + " BLOCKED thread" + (blocked === 1 ? "" : "s");
  const working = mine.filter((t) => t.status.startsWith("LIVE") && t.terminal_status === "working").length;
  if (working) return "busy: " + working + " working worker" + (working === 1 ? "" : "s");
  const lead = leads[0];
  if (!lead) return "no live lead";
  if (BUSY.has(lead.status)) return "lead " + lead.terminal + " is " + lead.status;
  if (lastIdle !== null && now - lastIdle < settleMs) return "settling: pulled " + Math.round((now - lastIdle) / 1000) + "s ago";
  return null;
}

// One tick of the idle pull over every repo's outline: per target repo with queued nodes, at most one (FIFO across all the
// outlines) goes to its Lead when wipGate lets it. { pulled: [{repo, outline, nodeId, terminal, ok, error?}],
// waiting: [{repo, reason}] }, repo the target. Never throws.
export async function flushOutlineQueue({ file = DEFAULT_FILE, env = process.env, exec = spawnExec, now = Date.now(), terminals = null, settleMs = OUTLINE_SETTLE_MS } = {}) {
  const pulled = [], waiting = [];
  try {
    const { queue, lastIdle } = queuedNodes(file);
    if (!queue.length) return { pulled, waiting };
    const list = terminals ?? (await hcTerminals(exec)), snaps = foldThreads(await readEvents(file));
    const live = new Map(list.filter((t) => t?.state === "live").flatMap((t) => [t.address, t.name].filter(Boolean).map((id) => [id, t.status ?? null])));
    if (liveCandidates(snaps).some((t) => t.runtime === "rex")) for (const [id, s] of await makeRuntime("rex", { env, exec }).liveStatus()) live.set(id, s);
    withStatus(snaps, live);
    const firsts = new Map();
    for (const q of queue) if (!firsts.has(q.node.queued.repo)) firsts.set(q.node.queued.repo, q);
    for (const [to, q] of firsts) {
      const leads = await listLiveOrchestrators({ file, env, exec, repo: to, terminals: list });
      const reason = wipGate({ repo: to, threads: snaps, leads, lastIdle: lastIdle.get(to) ?? null, now, settleMs });
      if (reason) { waiting.push({ repo: to, reason }); continue; }
      const target = leads[0], nodeId = q.node.id;
      const r = await claimAndSend({
        file, repo: q.repo, to, nodeId, pack: q.node.queued.includeAncestors, target, env, exec, terminals: list,
        mark: { repo: to, terminal: target.terminal, sentAt: new Date(now).toISOString(), mode: "idle" },
        check: (n) => (!n || !n.queued || n.promoted || n.queued.repo !== to ? { ok: false, code: 409, error: "no longer queued" } : null),
      }).catch(failed);
      pulled.push({ repo: to, outline: q.repo, nodeId, terminal: target.terminal, ok: r.ok, ...(r.ok ? {} : { error: r.error }) });
    }
  } catch (e) { waiting.push({ repo: null, reason: String(e?.message ?? e) }); }
  return { pulled, waiting };
}
