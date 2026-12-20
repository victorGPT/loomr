// The outline tree, the primitives every end edits it with: the web page (web/src/outline-model.js), the Herdr panel
// (mods/spec01-panel/outline.js) and the server (cli/outline.js). One flat list in document order, the shape cli/outline.js
// stores: { id, text, depth, collapsed, queued: null|{...}, promoted: null|{...} }. A node's children are the nodes right
// after it that sit deeper; depth steps up by at most one from one node to the next. promoted is the server's strikethrough:
// a node handed to a Lead is a read-only tombstone. Every edit takes nodes and returns { nodes, focus: { id, caret } } (caret:
// a number, "end", or null for where it already is) or null when it changes nothing, so an undo step is a real change.
// Pure: the clock and chance come in as arguments.
export const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

// A fresh id the server keeps as it is (NODE_ID_RE): time, then randomness, so ids from two tabs do not meet. rand: a
// Math.random-like source; now: epoch ms.
export const newId = (rand, now) => "n" + now.toString(36) + Math.floor(rand() * 36 ** 5).toString(36).padStart(5, "0");
export const blank = (id, depth = 0, more = {}) => ({ id, text: "", depth, collapsed: false, queued: null, promoted: null, ...more });

// ── Shape ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const indexOf = (nodes, id) => nodes.findIndex((n) => n.id === id);
export const subtreeEnd = (nodes, i) => { let e = i + 1; while (e < nodes.length && nodes[e].depth > nodes[i].depth) e++; return e; };
export const hasChildren = (nodes, i) => i + 1 < nodes.length && nodes[i + 1].depth > nodes[i].depth;
export function parentIndex(nodes, i) { for (let j = i - 1; j >= 0; j--) if (nodes[j].depth < nodes[i].depth) return j; return -1; }
export function prevSibling(nodes, i) {
  const d = nodes[i].depth;
  for (let j = i - 1; j >= 0; j--) { if (nodes[j].depth === d) return j; if (nodes[j].depth < d) return -1; }
  return -1;
}
export function nextSibling(nodes, i) { const e = subtreeEnd(nodes, i); return e < nodes.length && nodes[e].depth === nodes[i].depth ? e : -1; }
// The indexes of a node's ancestors, outermost first.
export function ancestors(nodes, i) {
  const out = [];
  for (let j = i - 1, d = nodes[i].depth; j >= 0 && d > 0; j--) if (nodes[j].depth < d) { out.unshift(j); d = nodes[j].depth; }
  return out;
}
// The rows on screen: every node not inside a collapsed one; under a hoisted root, only its descendants, their depth
// counted from 0. { node, index, depth, kids }.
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

export const put = (nodes, i, patch) => nodes.map((n, k) => (k === i ? { ...n, ...patch } : n));
export const shift = (block, by) => block.map((n) => ({ ...n, depth: n.depth + by }));
// Tab: the node and its subtree go under the sibling above (which opens if it was folded). A sent node stays where it is.
export function indent(nodes, id) {
  const i = indexOf(nodes, id), p = i < 0 || nodes[i].promoted ? -1 : prevSibling(nodes, i);
  if (p < 0) return null;
  const end = subtreeEnd(nodes, i);
  const out = [...nodes.slice(0, i), ...shift(nodes.slice(i, end), 1), ...nodes.slice(end)];
  if (out[p].collapsed) out[p] = { ...out[p], collapsed: false };
  return { nodes: out, focus: { id, caret: null } };
}

// Shift+Tab: the node and its subtree step out to follow their parent; the siblings after it stay with the parent.
export function outdent(nodes, id, { floor = 0 } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0 || nodes[i].promoted || nodes[i].depth <= floor) return null;
  const par = parentIndex(nodes, i), end = subtreeEnd(nodes, i);
  const block = shift(nodes.slice(i, end), -1), rest = [...nodes.slice(0, i), ...nodes.slice(end)];
  const at = subtreeEnd(rest, par);
  return { nodes: [...rest.slice(0, at), ...block, ...rest.slice(at)], focus: { id, caret: null } };
}
// A new blank child of a node (it opens if folded): the first one, or after its last descendant.
export function addChild(nodes, id, freshId, { last = false } = {}) {
  const i = indexOf(nodes, id);
  if (i < 0) return null;
  const out = put(nodes, i, { collapsed: false });
  out.splice(last ? subtreeEnd(nodes, i) : i + 1, 0, blank(freshId, nodes[i].depth + 1));
  return { nodes: out, focus: { id: freshId, caret: 0 } };
}
// Cmd+Shift+Up / Down: the node and its subtree trade places with the sibling before / after. A sent node stays put.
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

// Folding only means something for a node with children (a sent one too: unfold it to read what went out).
export function setCollapsed(nodes, id, collapsed) {
  const i = indexOf(nodes, id);
  if (i < 0 || !hasChildren(nodes, i) || nodes[i].collapsed === collapsed) return null;
  return { nodes: put(nodes, i, { collapsed }), focus: { id, caret: null } };
}
// Inline thread references, #tmx..., each once, in order.
export const REF_RE = /(^|[^\w#])#(tmx[a-z0-9]{3,40})(?![\w-])/gi;
export const threadRefs = (text) => [...new Set([...String(text ?? "").matchAll(REF_RE)].map((m) => m[2]))];
// What a failed handoff says, in the page's words.
export function promoteError(message, repo) {
  const m = String(message ?? "");
  if (/no live lead/i.test(m)) return "No live Lead for " + repo;
  if (/not a live lead/i.test(m)) return "That Lead is no longer live for " + repo;
  return m || "Send failed";
}
// The fields a save sends: structure, text and folds. The queued and promoted marks are the server's; it never reads them
// from a save, so the page does not send them.
export const toSave = (nodes) => nodes.map(({ id, text, depth, collapsed }) => ({ id, text, depth, collapsed }));
export const sameMark = (a, b) => (a === b) || (Boolean(a) && Boolean(b) && JSON.stringify(a) === JSON.stringify(b));
// The server owns the queued and promoted marks and a sent node's text (a background pull or another tab may have sent a
// node): for every node both sides hold, the server's win, and a node that just went out folds the way the server folded
// it. Everything else (text of active nodes, structure) stays this tab's. Same array back when nothing changes.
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

// ── Undo ────────────────────────────────────────────────────────────────────────────────────────────────────────
// One stack pair. A step holds the outline and the caret from before an edit; typing in one node within COALESCE_MS of the
// last keystroke extends the same step, so Cmd+Z takes back a burst of typing, not a letter.
export const COALESCE_MS = 1200, HISTORY_MAX = 300;
export const createHistory = () => ({ past: [], future: [] });
// at: the epoch ms of the edit.
export function record(h, before, { key = null, at }) {
  const last = h.past.at(-1);
  if (key !== null && last && last.key === key && at - last.at < COALESCE_MS && !h.future.length) return { past: [...h.past.slice(0, -1), { ...last, at }], future: [] };
  return { past: [...h.past, { nodes: before.nodes, focus: before.focus ?? null, key, at }].slice(-HISTORY_MAX), future: [] };
}
// The queue and sent marks (and a sent node's text) are the server's record of a handoff, not an edit: a step back keeps
// the current ones.
export const keepMarks = (nodes, current) => {
  const now = new Map(current.map((n) => [n.id, n]));
  return nodes.map((n) => {
    const c = now.get(n.id);
    // A node the step brings back (an undone delete) shows as it was until the server, which owns the marks, answers.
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
