import { test, expect, describe } from "bun:test";
import {
  appendNode, setText, split, merge, remove, isSent, parsePaste, isMultiPaste, insertPaste, contextCount, queuedCount, fromServer,
} from "../web/src/outline-model.js";
import {
  NODE_ID_RE, newId, blank, addChild, visibleRows, ancestors, floorOf, indent, outdent, move, setCollapsed, threadRefs, promoteError, toSave, adoptMarks, createHistory, record, undo, redo, COALESCE_MS,
} from "../core/outline.js";
import * as model from "../web/src/outline-model.js";

const SENT = { repo: "alpha", terminal: "t10", sentAt: "2026-12-16T01:00:00.000Z", mode: "now" };
// An outline from "id:text" lines, two spaces per level; "+" after the id for a folded node, "!" for one sent to a Lead.
const outline = (src) => src.trim().split("\n").map((line) => {
  const depth = /^ */.exec(line)[0].length / 2, [, id, marks, text] = /^ *(\w+)([+!]*):(.*)$/.exec(line);
  return blank(id, depth, { text, collapsed: marks.includes("+"), promoted: marks.includes("!") ? SENT : null });
});
// The same notation back, to compare whole outlines at a glance.
const show = (nodes) => nodes.map((n) => "  ".repeat(n.depth) + n.id + (n.collapsed ? "+" : "") + (n.promoted ? "!" : "") + ":" + n.text).join("\n");
const ids = (rows) => rows.map((r) => r.node.id + "@" + r.depth).join(" ");

const TREE = outline(`
a:Plan the week
  b:Ship the outline
    c:Model
    d:UI
  e:Review
f:Groceries
`);
// b went out with its subtree; e is still active.
const SENT_TREE = outline(`
a:Plan the week
  b+!:Ship the outline
    c!:Model
    d!:UI
  e:Review
f:Groceries
`);

describe("shape", () => {
  test("new ids match the server's id rule and differ", () => {
    const xs = Array.from({ length: 50 }, () => newId(Math.random, Date.now()));
    for (const x of xs) expect(NODE_ID_RE.test(x)).toBe(true);
    expect(new Set(xs).size).toBe(50);
  });
  test("a node is { id, text, depth, collapsed, queued, promoted }: no todo anywhere", () => {
    expect(Object.keys(blank("a")).sort()).toEqual(["collapsed", "depth", "id", "promoted", "queued", "text"]);
    for (const k of ["cycleTodo", "setTodo", "dayLabel"]) expect(model[k]).toBeUndefined();
  });
  test("visible rows skip a folded subtree; a hoisted root shows only its descendants, from depth 0", () => {
    expect(ids(visibleRows(TREE))).toBe("a@0 b@1 c@2 d@2 e@1 f@0");
    const folded = setCollapsed(TREE, "b", true).nodes;
    expect(ids(visibleRows(folded))).toBe("a@0 b@1 e@1 f@0");
    expect(ids(visibleRows(TREE, "b"))).toBe("c@0 d@0");
    expect(ids(visibleRows(TREE, "a"))).toBe("b@0 c@1 d@1 e@0");
    expect(visibleRows(TREE, "gone")).toEqual([]);
    expect(ancestors(TREE, 3).map((i) => TREE[i].id)).toEqual(["a", "b"]);
    expect(floorOf(TREE, "b")).toBe(2);
    expect(floorOf(TREE, null)).toBe(0);
    expect(isSent(SENT_TREE, "c")).toBe(true);
    expect(isSent(SENT_TREE, "e")).toBe(false);
  });
});

describe("split (Enter)", () => {
  test("splits the text at the caret into the next sibling, after the node's subtree", () => {
    const r = split(TREE, "f", 4, "x");
    expect(show(r.nodes).split("\n").slice(-2)).toEqual(["f:Groc", "x:eries"]);
    expect(r.focus).toEqual({ id: "x", caret: 0 });
  });
  test("a node that shows children gets the new node as its first child", () => {
    const r = split(TREE, "b", 4, "x");
    expect(show(r.nodes)).toBe(show(outline(`
a:Plan the week
  b:Ship
    x: the outline
    c:Model
    d:UI
  e:Review
f:Groceries`)));
  });
  test("a folded node keeps its hidden children; the new node follows its subtree", () => {
    const r = split(setCollapsed(TREE, "b", true).nodes, "b", 16, "x");
    expect(r.nodes.map((n) => n.id + n.depth).join(" ")).toBe("a0 b1 c2 d2 x1 e1 f0");
  });
  test("at the start of a non-empty node a blank line opens above and the caret stays", () => {
    const r = split(TREE, "e", 0, "x");
    expect(r.nodes.map((n) => n.id + ":" + n.text).slice(4, 6)).toEqual(["x:", "e:Review"]);
    expect(r.focus).toEqual({ id: "e", caret: 0 });
  });
  test("an empty last child steps out one level instead of adding a line", () => {
    const r = split(outline("a:A\n  b:B\n  c:"), "c", 0, "x");
    expect(show(r.nodes)).toBe("a:A\n  b:B\nc:");
    expect(r.focus.id).toBe("c");
  });
  test("an empty child with a sibling after it, or at the hoist floor, splits as usual", () => {
    expect(split(outline("a:A\n  b:\n  c:C"), "b", 0, "x").nodes.length).toBe(4);
    expect(split(outline("a:A\n  b:"), "b", 0, "x", { floor: 1 }).nodes.map((n) => n.id + n.depth).join(" ")).toBe("a0 b1 x1");
  });
  test("a sent node never splits: Enter opens a blank active line after its subtree, its text whole", () => {
    for (const caret of [0, 4, 16]) {
      const r = split(SENT_TREE, "b", caret, "x");
      expect(show(r.nodes)).toBe(show(outline(`
a:Plan the week
  b+!:Ship the outline
    c!:Model
    d!:UI
  x:
  e:Review
f:Groceries`)));
      expect(r.focus).toEqual({ id: "x", caret: 0 });
    }
  });
});

describe("indent and outdent", () => {
  test("Tab takes the whole subtree under the previous sibling", () => {
    const r = indent(TREE, "e");
    expect(show(r.nodes)).toBe(show(outline(`
a:Plan the week
  b:Ship the outline
    c:Model
    d:UI
    e:Review
f:Groceries`)));
    expect(indent(TREE, "f").nodes.map((n) => n.depth)).toEqual([0, 1, 2, 2, 1, 1]);
  });
  test("Tab under a folded sibling opens it; with no sibling above it does nothing", () => {
    const r = indent(setCollapsed(TREE, "b", true).nodes, "e");
    expect(r.nodes.find((n) => n.id === "b").collapsed).toBe(false);
    expect(indent(TREE, "a")).toBeNull();
    expect(indent(TREE, "c")).toBeNull();
  });
  test("Shift+Tab moves the subtree after its parent and leaves the later siblings with the parent", () => {
    expect(show(outdent(TREE, "c").nodes)).toBe(show(outline(`
a:Plan the week
  b:Ship the outline
    d:UI
  c:Model
  e:Review
f:Groceries`)));
    expect(show(outdent(TREE, "b").nodes)).toBe(show(outline(`
a:Plan the week
  e:Review
b:Ship the outline
  c:Model
  d:UI
f:Groceries`)));
  });
  test("Shift+Tab stops at depth 0 and at a hoisted root's first level", () => {
    expect(outdent(TREE, "a")).toBeNull();
    expect(outdent(TREE, "c", { floor: 2 })).toBeNull();
  });
  test("a sent node keeps its place: no Tab, no Shift+Tab; an active one may still go under it", () => {
    expect(indent(SENT_TREE, "b")).toBeNull();
    expect(indent(SENT_TREE, "d")).toBeNull();
    expect(outdent(SENT_TREE, "b")).toBeNull();
    expect(outdent(SENT_TREE, "c")).toBeNull();
    const under = indent(SENT_TREE, "e");
    expect(under.nodes.map((n) => n.id + n.depth).join(" ")).toBe("a0 b1 c2 d2 e2 f0");
    expect(under.nodes[1].collapsed).toBe(false);
  });
});

describe("merge (Backspace at the start)", () => {
  test("joins the visible node above, caret at the seam, children kept", () => {
    const r = merge(outline("a:Alpha\nb:Beta\n  c:Child"), "b");
    expect(show(r.nodes)).toBe("a:AlphaBeta\n  c:Child");
    expect(r.focus).toEqual({ id: "a", caret: 5 });
  });
  test("into its parent: the children step up so none floats two levels deep", () => {
    expect(show(merge(outline("a:A\n  b:B\n    c:C\n  d:D"), "b").nodes)).toBe("a:AB\n  c:C\n  d:D");
  });
  test("skips the hidden children of a folded node above", () => {
    const r = merge(outline("a+:A\n  h:hidden\nb:B"), "b");
    expect(r.nodes.map((n) => n.id + ":" + n.text)).toEqual(["a:AB", "h:hidden"]);
  });
  test("the first row, or the first under a hoist, has nothing to join", () => {
    expect(merge(TREE, "a")).toBeNull();
    expect(merge(TREE, "c", { rootId: "b" })).toBeNull();
  });
  test("a sent node neither joins the line above nor takes the line below's text", () => {
    expect(merge(SENT_TREE, "b")).toBeNull();
    expect(merge(SENT_TREE, "c", { rootId: null })).toBeNull();
    expect(merge(SENT_TREE, "e")).toBeNull(); // e's visible row above is the folded, sent b
    expect(merge(outline("a!:Sent\nb:typed"), "b")).toBeNull();
    // An empty leaf right under a sent line just goes; the caret lands at the end of the sent line.
    const r = merge(outline("a!:Sent\nb:"), "b");
    expect(show(r.nodes)).toBe("a!:Sent");
    expect(r.focus).toEqual({ id: "a", caret: "end" });
    expect(merge(outline("a!:Sent\nb:\n  k:kid"), "b")).toBeNull();
  });
});

describe("move, fold, remove, text", () => {
  test("Cmd+Shift+Up / Down swap whole subtrees among siblings only", () => {
    expect(move(TREE, "e", -1).nodes.map((n) => n.id).join("")).toBe("aebcdf");
    expect(move(TREE, "a", 1).nodes.map((n) => n.id).join("")).toBe("fabcde");
    expect(move(TREE, "a", -1)).toBeNull();
    expect(move(TREE, "d", 1)).toBeNull();
  });
  test("a sent node stays put; an active sibling may move past it", () => {
    expect(move(SENT_TREE, "b", 1)).toBeNull();
    expect(move(SENT_TREE, "c", 1)).toBeNull();
    expect(move(SENT_TREE, "e", -1).nodes.map((n) => n.id).join("")).toBe("aebcdf");
  });
  test("folding needs children; a no-op returns null; a sent node folds and unfolds", () => {
    expect(setCollapsed(TREE, "c", true)).toBeNull();
    expect(setCollapsed(TREE, "a", false)).toBeNull();
    expect(setCollapsed(TREE, "a", true).nodes[0].collapsed).toBe(true);
    const open = setCollapsed(SENT_TREE, "b", false);
    expect(open.nodes[1]).toMatchObject({ collapsed: false, promoted: SENT });
    expect(ids(visibleRows(open.nodes))).toBe("a@0 b@1 c@2 d@2 e@1 f@0");
  });
  test("remove drops the subtree and keeps the outline valid; sent nodes can be deleted too", () => {
    const r = remove(TREE, "b");
    expect(r.nodes.map((n) => n.id + n.depth).join(" ")).toBe("a0 e1 f0");
    expect(r.focus).toEqual({ id: "a", caret: "end" });
    expect(remove(outline("a:A\n  b:B\n    c:C"), "a").nodes.map((n) => n.id + n.depth).join(" ")).toBe("");
    expect(show(remove(SENT_TREE, "b").nodes)).toBe("a:Plan the week\n  e:Review\nf:Groceries");
    expect(show(remove(setCollapsed(SENT_TREE, "b", false).nodes, "c").nodes)).toBe("a:Plan the week\n  b!:Ship the outline\n    d!:UI\n  e:Review\nf:Groceries");
  });
  test("setText changes one active node, and nothing for the same text; a sent node's text is read-only", () => {
    expect(setText(TREE, "c", "Model!").nodes[2].text).toBe("Model!");
    expect(setText(TREE, "c", "Model")).toBeNull();
    expect(setText(SENT_TREE, "b", "rewritten")).toBeNull();
    expect(setText(SENT_TREE, "c", "")).toBeNull();
  });
});

describe("add", () => {
  test("a hoisted title's Enter adds a first child; the blank area adds a last one, opening a folded root", () => {
    const first = addChild(setCollapsed(TREE, "b", true).nodes, "b", "x");
    expect(first.nodes.map((n) => n.id + n.depth).join(" ")).toBe("a0 b1 x2 c2 d2 e1 f0");
    expect(first.nodes[1].collapsed).toBe(false);
    expect(appendNode(TREE, "b", "y").nodes.map((n) => n.id).join("")).toBe("abcdyef");
  });
  test("a new note under a sent node is an active line: notes after the handoff", () => {
    const r = addChild(SENT_TREE, "b", "x", { last: true });
    expect(r.nodes.find((n) => n.id === "x")).toMatchObject({ depth: 2, promoted: null, queued: null });
    expect(r.nodes[1].collapsed).toBe(false);
  });
  test("the blank area at the end adds a root node, or reuses a trailing blank one", () => {
    const r = appendNode(TREE, null, "z");
    expect(r.nodes.at(-1)).toMatchObject({ id: "z", depth: 0, text: "" });
    const again = appendNode(r.nodes, null, "w");
    expect(again.same).toBe(true);
    expect(again.focus).toEqual({ id: "z", caret: 0 });
  });
  test("the blank area under a hoisted root reuses its trailing blank child too", () => {
    const r = appendNode(TREE, "b", "y");
    const again = appendNode(r.nodes, "b", "w");
    expect(again.same).toBe(true);
    expect(again.focus).toEqual({ id: "y", caret: 0 });
  });
});

describe("paste", () => {
  test("lines become items; indentation nests, list markers go, a box is only text", () => {
    expect(parsePaste("- one\n  - [ ] two\n\t\t* three\n\n4. four")).toEqual([
      { text: "one", depth: 0 }, { text: "[ ] two", depth: 1 }, { text: "three", depth: 2 }, { text: "four", depth: 0 },
    ]);
  });
  test("a fenced code block stays one item, its lines whole", () => {
    const items = parsePaste("Fix it:\n\x60\x60\x60js\nconst a = 1;\n\n  if (a) go();\n\x60\x60\x60\nthen ship");
    expect(items.map((i) => i.text)).toEqual(["Fix it:", "\x60\x60\x60js\nconst a = 1;\n\n  if (a) go();\n\x60\x60\x60", "then ship"]);
    expect(isMultiPaste(parsePaste("\x60\x60\x60\nx\n\x60\x60\x60"))).toBe(true);
    expect(isMultiPaste(parsePaste("one line"))).toBe(false);
  });
  test("depth never jumps: an over-indented first line reads as depth 0", () => {
    expect(parsePaste("      deep\n  less").map((i) => i.depth)).toEqual([0, 0]);
  });
  test("the first item joins the node at the caret, the rest follow at their depth, the tail ends the last", () => {
    let n = 0;
    const r = insertPaste(outline("a:Hello world\n  k:kid\nz:Z"), "a", 6, 11, parsePaste("big\n  - inner\n- outer"), () => "p" + n++);
    expect(show(r.nodes)).toBe("a:Hello big\n  k:kid\n  p0:inner\np1:outer\nz:Z");
    expect(r.focus).toEqual({ id: "p1", caret: 5 });
    expect(show(insertPaste(outline("a:AB"), "a", 1, 1, parsePaste("x\ny"), () => "q").nodes)).toBe("a:Ax\nq:yB");
  });
  test("nothing pastes into a sent node", () => {
    expect(insertPaste(SENT_TREE, "b", 0, 0, parsePaste("x\ny"), () => "q")).toBeNull();
    expect(insertPaste(SENT_TREE, "c", 2, 2, parsePaste("one"), () => "q")).toBeNull();
  });
});

describe("reading", () => {
  test("thread refs: #tmx ids only, each once, not inside a word or a double hash", () => {
    expect(threadRefs("see #tmxq4cabkef and (#tmxabc12), again #tmxq4cabkef")).toEqual(["tmxq4cabkef", "tmxabc12"]);
    expect(threadRefs("x#tmxabc12 ##tmxabc34 #tmx1 #WEB-UI #tmxabc12-b")).toEqual([]);
  });
  test("context count names the node and its sub-items with text", () => {
    const t = outline("a:A\n  b:B\n  c:\n    d:D\ne:E");
    expect(contextCount(t, "a").label).toBe("1 node + 2 sub-items");
    expect(contextCount(t, "b").label).toBe("1 node");
    expect(contextCount(outline("a:A\n  b:B"), "a").label).toBe("1 node + 1 sub-item");
  });
  test("queued count is over the one tree and leaves out sent nodes", () => {
    const q = { repo: "alpha", queuedAt: "2026-12-16T00:00:00.000Z", includeAncestors: true };
    expect(queuedCount([blank("a", 0, { queued: q }), blank("b", 0, { queued: q, promoted: SENT }), blank("c", 1, { queued: q }), blank("d")])).toBe(2);
  });
  test("promote errors in the page's words", () => {
    expect(promoteError("no live lead for repo alpha", "alpha")).toBe("No live Lead for alpha");
    expect(promoteError("", "alpha")).toBe("Send failed");
  });
});

describe("sync", () => {
  test("the server's promoted mark wins with its text, clears the queue and folds as the server folded", () => {
    const q = { repo: "alpha", queuedAt: "2026-12-16T00:00:00.000Z", includeAncestors: true };
    const local = [blank("a", 0, { text: "typed since", queued: q }), blank("b", 1, { text: "kid" }), blank("c", 0, { text: "mine" })];
    const out = adoptMarks(local, [{ id: "a", text: "what was sent", depth: 0, collapsed: true, promoted: SENT }, { id: "b", text: "kid", depth: 1, promoted: SENT }, { id: "c", text: "server", depth: 0 }]);
    expect(out[0]).toMatchObject({ text: "what was sent", promoted: SENT, queued: null, collapsed: true });
    expect(out[1]).toMatchObject({ text: "kid", promoted: SENT, collapsed: false });
    expect(out[2]).toMatchObject({ text: "mine", promoted: null }); // an active node's text stays this tab's
    expect(adoptMarks(out, [{ id: "a", text: "what was sent", promoted: SENT, collapsed: false }])).toBe(out); // folding a sent node later is the page's
    expect(adoptMarks(local, [{ id: "c", promoted: null }])).toBe(local);
  });
  test("server nodes get every field; a save sends structure and text, never the server's marks", () => {
    const n = fromServer([{ id: "a", text: "x", depth: 0 }])[0];
    expect(n).toEqual({ id: "a", text: "x", depth: 0, collapsed: false, queued: null, promoted: null });
    expect(Object.keys(toSave([{ ...n, promoted: SENT, queued: {}, extra: 1 }])[0]).sort()).toEqual(["collapsed", "depth", "id", "text"]);
  });
});

describe("undo and redo", () => {
  const at0 = 1_000_000;
  test("each structural edit is one step; undo and redo walk them with the caret", () => {
    let h = createHistory(), cur = { nodes: TREE, focus: { id: "e", caret: 0 } };
    const apply = (r, key = null, at = at0) => { h = record(h, cur, { key, at }); cur = { nodes: r.nodes, focus: r.focus }; };
    apply(indent(cur.nodes, "e"));
    apply(setText(cur.nodes, "e", "Review it"));
    apply(split(cur.nodes, "e", 3, "x"));
    expect(cur.nodes.length).toBe(7);
    let u = undo(h, cur); h = u.history; cur = { nodes: u.nodes, focus: u.focus };
    expect(cur.nodes.length).toBe(6);
    u = undo(h, cur); h = u.history; cur = { nodes: u.nodes, focus: u.focus };
    expect(cur.nodes.find((n) => n.id === "e").text).toBe("Review");
    expect(cur.focus).toEqual({ id: "e", caret: null });
    u = undo(h, cur); h = u.history; cur = { nodes: u.nodes, focus: u.focus };
    expect(show(cur.nodes)).toBe(show(TREE));
    expect(undo(h, cur)).toBeNull();
    const r = redo(h, cur); h = r.history; cur = { nodes: r.nodes, focus: r.focus };
    expect(cur.nodes.find((n) => n.id === "e").depth).toBe(2);
    expect(h.future.length).toBe(2);
    h = record(h, cur, { at: at0 });
    expect(h.future.length).toBe(0);
  });
  test("a burst of typing in one node is one step; a pause or another node starts a new one", () => {
    let h = createHistory(), nodes = TREE;
    const type = (id, text, at) => { h = record(h, { nodes, focus: { id, caret: 0 } }, { key: "text:" + id, at }); nodes = setText(nodes, id, text).nodes; };
    type("f", "G", at0); type("f", "Gr", at0 + 300); type("f", "Gro", at0 + 600);
    expect(h.past.length).toBe(1);
    type("f", "Grow", at0 + 600 + COALESCE_MS + 1);
    type("e", "R", at0 + 600 + COALESCE_MS + 2);
    expect(h.past.length).toBe(3);
    const u = undo(h, { nodes, focus: null });
    expect(u.nodes.find((n) => n.id === "e").text).toBe("Review");
    const back = undo(u.history, { nodes: u.nodes, focus: null }), first = undo(back.history, { nodes: back.nodes, focus: null });
    expect(first.nodes.find((n) => n.id === "f").text).toBe("Groceries");
  });
  test("a step back keeps the queue and sent marks, and a sent node's text, the server holds", () => {
    let h = createHistory();
    h = record(h, { nodes: TREE, focus: null }, { at: 0 });
    // Since the step: f was typed into and then sent (by the idle pull, say).
    const after = TREE.map((n) => (n.id === "f" ? { ...n, text: "Shop", promoted: SENT } : n));
    const u = undo(h, { nodes: after, focus: null });
    expect(u.nodes[5]).toMatchObject({ text: "Shop", promoted: SENT });
    const r = redo(u.history, { nodes: u.nodes, focus: null });
    expect(r.nodes[5]).toMatchObject({ text: "Shop", promoted: SENT });
  });
});
