// The Outline tab's pure side: one outline per workspace (repo), each one flat list of nodes in document order, the shape
// cli/outline.js stores in <feed dir>/outlines/<repo>.md and /api/outline?repo= serves: { id, text, depth, collapsed, queued: null|{repo, queuedAt, includeAncestors},
// promoted: null|{repo, terminal, sentAt, mode} }. A node's children are the nodes right after it that sit deeper.
// promoted is the server's strikethrough (a tombstone): no edit here changes its text, moves it or indents it; it can still
// fold and be deleted. queued and promoted are the server's marks: a save never sends them, a read lends them back.
// Every edit takes nodes and returns { nodes, focus } or null when it changes nothing. The I/O helpers take the host's exec, so a
// test hands in a fake one; the panel never writes an outline file itself, only through loomr serve (its lock, its WORM rules).
import { stateDir, firstLine, taskStatus } from "./panel.js";

export const OUTLINE_BASE = "http://127.0.0.1:4200";
// A read or a write that takes longer stops counting: the next one may start, and the late answer is dropped.
export const OUTLINE_READ_MS = 8000, OUTLINE_REFRESH_MS = 15_000, OUTLINE_RETRY_MS = 3000;
// The save body rides on curl's argv; past this, the panel asks for the web page instead of failing in the kernel.
export const SAVE_ARG_MAX = 256 * 1024;
export const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const outlinesDir = (h) => stateDir(h) + "/outlines";

// What a watchFolder batch on the state dir touched: an outline (the outlines dir itself, or anything in it: a repo's file,
// its temp file, the lock), the snooze map, or anything else (the feed).
export function stateChange(paths) {
  const out = { outline: false, snooze: false, feed: false };
  for (const p of paths ?? []) {
    const s = String(p), name = s.split("/").pop();
    if (/(^|\/)outlines(\/|$)/.test(s)) out.outline = true;
    else if (name === "snooze.json") out.snooze = true;
    else out.feed = true;
  }
  return out;
}

// ── Shape ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const newId = (rand = Math.random, now = Date.now()) => "n" + now.toString(36) + Math.floor(rand() * 36 ** 5).toString(36).padStart(5, "0");
export const blank = (id, depth = 0, more = {}) => ({ id, text: "", depth, collapsed: false, queued: null, promoted: null, ...more });
export const indexOf = (nodes, id) => nodes.findIndex((n) => n.id === id);
export const subtreeEnd = (nodes, i) => { let e = i + 1; while (e < nodes.length && nodes[e].depth > nodes[i].depth) e++; return e; };
export const hasChildren = (nodes, i) => i + 1 < nodes.length && nodes[i + 1].depth > nodes[i].depth;
export function parentIndex(nodes, i) { for (let j = i - 1; j >= 0; j--) if (nodes[j].depth < nodes[i].depth) return j; return -1; }
export function prevSibling(nodes, i) {
  const d = nodes[i].depth;
  for (let j = i - 1; j >= 0; j--) { if (nodes[j].depth === d) return j; if (nodes[j].depth < d) return -1; }
  return -1;
}
// The indexes of a node's ancestors, outermost first.
export function ancestors(nodes, i) {
  const out = [];
  for (let j = i - 1, d = nodes[i].depth; j >= 0 && d > 0; j--) if (nodes[j].depth < d) { out.unshift(j); d = nodes[j].depth; }
  return out;
}
// A sent node is read-only: its text, its place and its depth are the server's record of the handoff.
export const isSent = (n) => Boolean(n?.promoted);
export const editable = (n) => Boolean(n) && !n.promoted;

// The rows on screen: every node not inside a collapsed one; under a hoisted root, only its descendants, their depth counted
// from 0. { node, index, depth, kids }.
export function visibleRows(nodes, rootId = null) {
  let start = 0, end = nodes.length, base = 0;
  if (rootId !== null) {
    const r = indexOf(nodes, rootId);
    if (r < 0) return [];
    start = r + 1; end = subtreeEnd(nodes, r); base = nodes[r].depth + 1;
  }
  const rows = [];
  for (let i = start; i < end;) {
    const kids = hasChildren(nodes, i);
    rows.push({ node: nodes[i], index: i, depth: nodes[i].depth - base, kids });
    i = kids && nodes[i].collapsed ? subtreeEnd(nodes, i) : i + 1;
  }
  return rows;
}
// The lowest depth an edit may take a node to: 0, or the first level under a hoisted root.
export const floorOf = (nodes, rootId) => { const r = rootId === null ? -1 : indexOf(nodes, rootId); return r < 0 ? 0 : nodes[r].depth + 1; };

// ── Hoist ───────────────────────────────────────────────────────────────────────────────────────────────────────
// The root still standing (a hoisted node another tab deleted drops the hoist).
export const liveRoot = (nodes, rootId) => (rootId !== null && indexOf(nodes ?? [], rootId) >= 0 ? rootId : null);
// The breadcrumb bar of a hoisted view: Outline, then every ancestor, then the root itself; each { id, label }, id null for
// the top. No root: no bar.
export function breadcrumbs(nodes, rootId, { max = 28 } = {}) {
  const i = rootId === null ? -1 : indexOf(nodes, rootId);
  if (i < 0) return [];
  const label = (n) => { const t = firstLine(n.text) || "Untitled"; return t.length > max ? t.slice(0, max - 1) + "…" : t; };
  return [{ id: null, label: "Outline" }, ...[...ancestors(nodes, i), i].map((k) => ({ id: nodes[k].id, label: label(nodes[k]) }))];
}

// ── Edits ───────────────────────────────────────────────────────────────────────────────────────────────────────
// The same outliner semantics as web/src/outline-model.js. Every edit returns { nodes, focus: { id, caret } } (caret: a
// UTF-16 offset, "end", or null for where it already is) or null when it changes nothing, so an undo step is a real change.
const put = (nodes, i, patch) => nodes.map((n, k) => (k === i ? { ...n, ...patch } : n));
const shift = (block, by) => block.map((n) => ({ ...n, depth: n.depth + by }));
export function nextSibling(nodes, i) { const e = subtreeEnd(nodes, i); return e < nodes.length && nodes[e].depth === nodes[i].depth ? e : -1; }

// A line holds one line: a pasted break becomes a space. Nothing is trimmed, so a space typed at the end stays.
export function setText(nodes, id, text) {
  const i = indexOf(nodes, id), t = String(text ?? "").replace(/[\r\n]+/g, " ");
  if (i < 0 || nodes[i].promoted || nodes[i].text === t) return null;
  return { nodes: put(nodes, i, { text: t }), focus: null };
}

// Enter. An empty last child steps out one level; at the very start of a non-empty node a blank line opens above it; else
// the text after the caret moves to a new node: the first child when the node shows children, else the next sibling (after
// its folded subtree). On a sent node nothing is split: a blank line opens after it (and its subtree) instead.
export function split(nodes, id, caret, freshId, { floor = 0 } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0) return null;
  const n = nodes[i];
  if (n.promoted) return insertAfter(nodes, id, freshId, { floor });
  const at = Math.max(0, Math.min(caret ?? n.text.length, n.text.length));
  if (!n.text && n.depth > floor && nextSibling(nodes, i) < 0 && !hasChildren(nodes, i)) return outdent(nodes, id, { floor });
  if (at === 0 && n.text) {
    const out = [...nodes];
    out.splice(i, 0, blank(freshId, n.depth));
    return { nodes: out, focus: { id, caret: 0 } };
  }
  const head = n.text.slice(0, at), tail = n.text.slice(at), kids = hasChildren(nodes, i) && !n.collapsed;
  const out = put(nodes, i, { text: head });
  out.splice(kids ? i + 1 : subtreeEnd(nodes, i), 0, blank(freshId, kids ? n.depth + 1 : n.depth, { text: tail }));
  return { nodes: out, focus: { id: freshId, caret: 0 } };
}

// Tab: the node and its subtree go under the sibling above (which opens if folded). A sent node stays where it is.
export function indent(nodes, id) {
  const i = indexOf(nodes, id), p = i < 0 || nodes[i].promoted ? -1 : prevSibling(nodes, i);
  if (p < 0) return null;
  const end = subtreeEnd(nodes, i);
  const out = [...nodes.slice(0, i), ...shift(nodes.slice(i, end), 1), ...nodes.slice(end)];
  if (out[p].collapsed) out[p] = { ...out[p], collapsed: false };
  return { nodes: out, focus: { id, caret: null } };
}

// Shift+Tab: the node and its subtree step out to follow their parent's subtree; the siblings after it stay with the parent.
// Never above the floor (the hoisted root's first level).
export function outdent(nodes, id, { floor = 0 } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0 || nodes[i].promoted || nodes[i].depth <= floor) return null;
  const par = parentIndex(nodes, i), end = subtreeEnd(nodes, i);
  const block = shift(nodes.slice(i, end), -1), rest = [...nodes.slice(0, i), ...nodes.slice(end)];
  const at = subtreeEnd(rest, par);
  return { nodes: [...rest.slice(0, at), ...block, ...rest.slice(at)], focus: { id, caret: null } };
}

// Alt+Up / Down: the node and its subtree trade places with the sibling before / after. A sent node stays put.
export function move(nodes, id, dir) {
  const i = indexOf(nodes, id);
  if (i < 0 || nodes[i].promoted) return null;
  const end = subtreeEnd(nodes, i);
  if (dir < 0) {
    const s = prevSibling(nodes, i);
    if (s < 0) return null;
    return { nodes: [...nodes.slice(0, s), ...nodes.slice(i, end), ...nodes.slice(s, i), ...nodes.slice(end)], focus: { id, caret: null } };
  }
  const s = nextSibling(nodes, i);
  if (s < 0) return null;
  const sEnd = subtreeEnd(nodes, s);
  return { nodes: [...nodes.slice(0, i), ...nodes.slice(s, sEnd), ...nodes.slice(i, end), ...nodes.slice(sEnd)], focus: { id, caret: null } };
}

// The line the keyboard goes to from a node on Up (dir -1) or Down (+1): the visible rows' next one that is not sent.
export function neighbor(nodes, rootId, id, dir) {
  const rows = visibleRows(nodes, rootId).filter((r) => editable(r.node) || r.node.id === id);
  const pos = rows.findIndex((r) => r.node.id === id);
  return pos < 0 ? null : rows[pos + dir]?.node.id ?? null;
}

// Backspace on an empty line: it goes, and the keyboard lands at the end of the line above that is not sent (or the start
// of the one below, for the first). A line with children never goes this way.
export function dropEmpty(nodes, id, { rootId = null } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0 || nodes[i].promoted || nodes[i].text || hasChildren(nodes, i)) return null;
  const up = neighbor(nodes, rootId, id, -1), down = up ? null : neighbor(nodes, rootId, id, 1);
  return { nodes: [...nodes.slice(0, i), ...nodes.slice(i + 1)], focus: up ? { id: up, caret: "end" } : down ? { id: down, caret: 0 } : null };
}

// A new blank child of a node (it opens if folded): the first one, or after its last descendant.
export function addChild(nodes, id, freshId, { last = false } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0) return null;
  const out = put(nodes, i, { collapsed: false });
  out.splice(last ? subtreeEnd(nodes, i) : i + 1, 0, blank(freshId, nodes[i].depth + 1));
  return { nodes: out, focus: { id: freshId, caret: 0 } };
}
// A blank line to write on right after a node and its subtree, at its depth (never above the floor): the only way to add a
// line below a sent node, which is never touched. A blank editable line already there is reused (same: true).
export function insertAfter(nodes, id, freshId, { floor = 0 } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0) return null;
  const depth = Math.max(floor, nodes[i].depth), end = subtreeEnd(nodes, i), next = nodes[end];
  if (next && next.depth === depth && editable(next) && next.text === "") return { nodes, focus: { id: next.id, caret: 0 }, same: true };
  const out = [...nodes];
  out.splice(end, 0, blank(freshId, depth));
  return { nodes: out, focus: { id: freshId, caret: 0 } };
}

// The visible row a list already ends on to write in: a blank editable line with nothing folded under it, else null.
export function blankEnd(rows) {
  const last = rows.at(-1);
  return last && editable(last.node) && !last.node.text && !last.kids ? last : null;
}
// The blank line at the end of the outline (or of a hoisted root): the one the list already ends on (same: true, nothing
// changes), so clicks on the empty end never stack blank lines.
export function appendNode(nodes, rootId, freshId) {
  const end = blankEnd(visibleRows(nodes, rootId));
  if (end) return { nodes, focus: { id: end.node.id, caret: 0 }, same: true };
  if (rootId !== null) return addChild(nodes, rootId, freshId, { last: true });
  return { nodes: [...nodes, blank(freshId, 0)], focus: { id: freshId, caret: 0 } };
}

// Folding means something only for a node with children (a sent one too: unfold it to read what went out).
export function setCollapsed(nodes, id, collapsed) {
  const i = indexOf(nodes, id);
  if (i < 0 || !hasChildren(nodes, i) || nodes[i].collapsed === collapsed) return null;
  return { nodes: put(nodes, i, { collapsed }), focus: { id, caret: null } };
}

// The node and its subtree go (a sent one too: tidying up). A deeper node right after is lifted so depth still steps up by
// at most one. The focus is the visible node above (or below, for the first).
export function remove(nodes, id, { rootId = null } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0) return null;
  const rows = visibleRows(nodes, rootId), pos = rows.findIndex((r) => r.node.id === id);
  const near = pos < 0 ? null : rows[pos - 1] ?? rows[pos + 1] ?? null;
  const out = [...nodes.slice(0, i), ...nodes.slice(subtreeEnd(nodes, i))];
  const at = i < out.length && i > 0 ? Math.min(out[i].depth, out[i - 1].depth + 1) : 0;
  if (i < out.length && out[i].depth > at) { const e = subtreeEnd(out, i); out.splice(i, e - i, ...shift(out.slice(i, e), at - out[i].depth)); }
  return { nodes: out, focus: near ? { id: near.node.id, caret: "end" } : null };
}

// ── Undo ────────────────────────────────────────────────────────────────────────────────────────────────────────
// One stack pair per outline. A step holds the nodes and the caret from before an edit; typing in one node within
// COALESCE_MS of the last keystroke extends the same step, so Cmd+Z takes back a burst of typing, not a letter.
export const COALESCE_MS = 1200, HISTORY_MAX = 300;
export const createHistory = () => ({ past: [], future: [] });
export function record(h, before, { key = null, at = Date.now() } = {}) {
  const last = h.past.at(-1);
  if (key !== null && last && last.key === key && at - last.at < COALESCE_MS && !h.future.length) return { past: [...h.past.slice(0, -1), { ...last, at }], future: [] };
  return { past: [...h.past, { nodes: before.nodes, focus: before.focus ?? null, key, at }].slice(-HISTORY_MAX), future: [] };
}
// The queue and sent marks (and a sent node's text) are the server's record of a handoff, not an edit: a step back keeps
// the current ones; a node the step brings back shows unqueued until the server answers.
const keepMarks = (nodes, current) => {
  const now = new Map(current.map((n) => [n.id, n]));
  return nodes.map((n) => {
    const c = now.get(n.id);
    if (!c) return { ...n, queued: null };
    return { ...n, queued: c.queued, promoted: c.promoted, ...(c.promoted ? { text: c.text } : {}) };
  });
};
export function undo(h, current) {
  const step = h.past.at(-1);
  if (!step) return null;
  return { history: { past: h.past.slice(0, -1), future: [...h.future, { nodes: current.nodes, focus: current.focus ?? null, key: null, at: 0 }] }, nodes: keepMarks(step.nodes, current.nodes), focus: step.focus };
}
export function redo(h, current) {
  const step = h.future.at(-1);
  if (!step) return null;
  return { history: { past: [...h.past, { nodes: current.nodes, focus: current.focus ?? null, key: null, at: 0 }], future: h.future.slice(0, -1) }, nodes: keepMarks(step.nodes, current.nodes), focus: step.focus };
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const queuedCount = (nodes) => (nodes ?? []).filter((n) => n.queued && !n.promoted).length;

// Inline thread references, #tmx..., each once, in order.
const REF_RE = /(^|[^\w#])#(tmx[a-z0-9]{3,40})(?![\w-])/gi;
export const threadRefs = (text) => [...new Set([...String(text ?? "").matchAll(REF_RE)].map((m) => m[2]))];

// A reference's live chip: the state the thread's own card shows (taskStatus). A thread the feed does not hold is "missing".
export function refChip(id, threads) {
  const t = (threads ?? []).find((x) => x.thread === id);
  const { tone, label } = t ? taskStatus(t) : { tone: "missing", label: "Not found" };
  return { thread: id, tone, label, repo: t?.repo ?? null };
}
export const refChips = (text, threads) => threadRefs(text).map((id) => refChip(id, threads));

// What a handoff carries: "1 node + 3 sub-items".
export function contextCount(nodes, id) {
  const i = indexOf(nodes, id);
  if (i < 0) return "";
  const sub = nodes.slice(i + 1, subtreeEnd(nodes, i)).filter((n) => n.text.trim()).length;
  return "1 node" + (sub ? " + " + sub + " sub-item" + (sub === 1 ? "" : "s") : "");
}

// The outline the tab shows (and where Send points first): the panel's scope, else the active workspace's repo, else the
// first repo the feed holds.
export const outlineRepo = ({ scope = null, workspace = null, repos = [] } = {}) => scope || workspace || repos[0] || null;

// What a failed handoff says.
export function promoteError(message, repo) {
  const m = String(message ?? "");
  if (/no live lead/i.test(m)) return "No live Lead for " + repo;
  if (/not a live lead/i.test(m)) return "That Lead is no longer live for " + repo;
  return m || "Send failed";
}

// ── Sync ────────────────────────────────────────────────────────────────────────────────────────────────────────
// A save sends structure, text and folds; the marks are the server's.
export const toSave = (nodes) => nodes.map(({ id, text, depth, collapsed }) => ({ id, text, depth, collapsed }));
export const fromServer = (nodes) => (nodes ?? []).map((n) => ({ ...blank(n.id, n.depth), ...n, collapsed: Boolean(n.collapsed), queued: n.queued ?? null, promoted: n.promoted ?? null }));

const sameMark = (a, b) => a === b || (Boolean(a) && Boolean(b) && JSON.stringify(a) === JSON.stringify(b));
// The server owns the queued and promoted marks and a sent node's text (a background pull or the web page may have sent a
// node): for every node both sides hold, the server's win, and a node that just went out folds the way the server folded
// it. Everything else (text of active nodes, structure) stays local. Same array back when nothing changes.
export function adoptMarks(local, server) {
  const held = new Map((server ?? []).map((n) => [n.id, n]));
  let changed = false;
  const out = local.map((n) => {
    const s = held.get(n.id);
    if (!s) return n;
    const queued = s.queued ?? null, promoted = s.promoted ?? null;
    const text = promoted ? s.text ?? n.text : n.text, collapsed = promoted && !n.promoted ? Boolean(s.collapsed) : n.collapsed;
    if (sameMark(queued, n.queued) && sameMark(promoted, n.promoted) && text === n.text && collapsed === n.collapsed) return n;
    changed = true;
    return { ...n, queued, promoted, text, collapsed };
  });
  return changed ? out : local;
}

// ── Transport ───────────────────────────────────────────────────────────────────────────────────────────────────
// Herdr's script host has no fetch: curl does the HTTP, its last output line the status code.
export function curlArgs(path, body = null, { base = OUTLINE_BASE, seconds = Math.floor(OUTLINE_READ_MS / 1000) - 1 } = {}) {
  return ["-sS", "--max-time", String(seconds), "-w", "\n%{http_code}",
    ...(body === null ? [] : ["-H", "content-type: application/json", "--data-binary", JSON.stringify(body)]), base + path];
}
// { ok, json } or { ok: false, down, error }: down when curl reached no server (start loomr serve).
export function readCurl(r) {
  if (!r || r.code !== 0) {
    const down = r?.code === 7 || r?.code === 28 || r?.code == null;
    return { ok: false, down, error: down ? "loomr serve is not reachable" : firstLine(r.stderr || r.stdout) || "curl exit " + r.code };
  }
  const out = String(r.stdout ?? ""), cut = out.lastIndexOf("\n"), status = Number(out.slice(cut + 1)), text = cut < 0 ? "" : out.slice(0, cut);
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (status >= 200 && status < 300 && json?.ok !== false && json) return { ok: true, json };
  return { ok: false, down: false, error: json?.error ?? "HTTP " + (status || "?") };
}
const runCurl = async (exec, path, body, base = OUTLINE_BASE) => {
  try { return readCurl(await exec("curl", curlArgs(path, body, { base }), { timeout: OUTLINE_READ_MS })); }
  catch (e) { return { ok: false, down: true, error: firstLine(e?.message ?? e) || "curl failed" }; }
};

// A repo's outline, from loomr serve; when serve is down, from the CLI (read-only: writes need serve's lock and marks).
// { ok, nodes, rev, via: "serve"|"cli" } or { ok: false, error }.
export async function readOutlineVia(exec, bin, repo, { base } = {}) {
  const r = await runCurl(exec, "/api/outline?repo=" + encodeURIComponent(repo), null, base);
  if (r.ok) return { ok: true, nodes: fromServer(r.json.nodes), rev: r.json.rev ?? null, via: "serve" };
  if (!r.down) return { ok: false, error: r.error };
  try {
    const c = await exec(bin, ["outline", "read", "--repo", repo, "--json"], { timeout: OUTLINE_READ_MS });
    if (c?.code !== 0) return { ok: false, error: firstLine(c?.stderr || c?.stdout) || "loomr outline exit " + c?.code };
    const j = JSON.parse(c.stdout);
    return { ok: true, nodes: fromServer(j.nodes), rev: j.rev ?? null, via: "cli" };
  } catch (e) { return { ok: false, error: firstLine(e?.message ?? e) || "loomr outline failed" }; }
}

// POST /api/outline/save { repo, nodes }. { ok, nodes } (the server's, marks included) or { ok: false, error }.
export async function saveOutlineVia(exec, repo, nodes, { base } = {}) {
  const body = { repo, nodes: toSave(nodes) };
  if (JSON.stringify(body).length > SAVE_ARG_MAX) return { ok: false, error: "outline too large to save from the panel; edit it on the web page" };
  const r = await runCurl(exec, "/api/outline/save", body, base);
  return r.ok ? { ok: true, nodes: fromServer(r.json.nodes), rev: r.json.rev ?? null } : r;
}

// POST /api/outline/promote { repo (the outline), nodeId, targetRepo (whose Lead; null: the outline's own), includeAncestors,
// mode: now|queue|cancel_queue }.
export async function promoteVia(exec, { repo, nodeId, targetRepo = null, includeAncestors = true, mode = "now" }, { base } = {}) {
  const r = await runCurl(exec, "/api/outline/promote", { repo, nodeId, targetRepo, includeAncestors, mode }, base);
  return r.ok ? { ok: true, nodes: fromServer(r.json.nodes), node: r.json.node ?? null, delivered: r.json.delivered ?? null, alreadyPromoted: Boolean(r.json.alreadyPromoted) } : r;
}
