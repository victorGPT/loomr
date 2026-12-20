// The Outline tab's pure side: one outline per workspace (repo), each one flat list of nodes in document order, the shape
// cli/outline.js stores in <feed dir>/outlines/<repo>.md and /api/outline?repo= serves: { id, text, depth, collapsed, queued: null|{repo, queuedAt, includeAncestors},
// promoted: null|{repo, terminal, sentAt, mode} }. A node's children are the nodes right after it that sit deeper.
// promoted is the server's strikethrough (a tombstone): no edit here changes its text, moves it or indents it; it can still
// fold and be deleted. queued and promoted are the server's marks: a save never sends them, a read lends them back.
// Every edit takes nodes and returns { nodes, focus } or null when it changes nothing. The I/O helpers take the host's exec, so a
// test hands in a fake one; the panel never writes an outline file itself, only through loomr serve (its lock, its WORM rules).
// The tree primitives it shares with the web page and the server are core/outline.js; here is what only the panel does.
import { stateDir, firstLine, taskStatus } from "./core/view.js";
import { addChild, ancestors, blank, hasChildren, indexOf, nextSibling, outdent, put, shift, subtreeEnd, threadRefs, toSave, visibleRows } from "./core/outline.js";

export const OUTLINE_BASE = "http://127.0.0.1:4200";
// A read or a write that takes longer stops counting: the next one may start, and the late answer is dropped.
export const OUTLINE_READ_MS = 8000, OUTLINE_REFRESH_MS = 15_000, OUTLINE_RETRY_MS = 3000;
// The save body rides on curl's argv; past this, the panel asks for the web page instead of failing in the kernel.
export const SAVE_ARG_MAX = 256 * 1024;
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
// A sent node is read-only: its text, its place and its depth are the server's record of the handoff.
export const isSent = (n) => Boolean(n?.promoted);
export const editable = (n) => Boolean(n) && !n.promoted;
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
// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const queuedCount = (nodes) => (nodes ?? []).filter((n) => n.queued && !n.promoted).length;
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
// ── Sync ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const fromServer = (nodes) => (nodes ?? []).map((n) => ({ ...blank(n.id, n.depth), ...n, collapsed: Boolean(n.collapsed), queued: n.queued ?? null, promoted: n.promoted ?? null }));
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
