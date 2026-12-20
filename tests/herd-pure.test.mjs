import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { visibleRows, foldLabel, shownIndexOf, pureFor, FOLD, orchestrators, guardedTerminals, realName, engineOf, agentTitle, tabTitle, linkedKids } from "../core/herd.js";

const root = new URL("../", import.meta.url).pathname;
const me = (id, text) => ({ id, k: "user", text });
const note = (id, from = "t2 docs-worker") => ({ id, k: "user", from, text: "<hc from> 协作 " + id });
const tools = (id, calls = 1) => ({ id, k: "tools", chips: [{ text: "Bash", calls: Array.from({ length: calls }, (_, i) => ({ name: "Bash", done: true, i })) }] });
const tool = (id) => ({ id, k: "tool", text: "Read" });
const say = (id, text = "汇报 " + id) => ({ id, k: "assistant", text });
const freeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === "object") freeze(v); return Object.freeze(o); };
const ids = (rows) => rows.map((r) => r.id);
const real = (rows) => rows.filter((r) => r.k !== "fold");

test("orchestrator: <hc> notes and tool calls fold into one row; every owner message and assistant report stays", () => {
  const rows = freeze([me("q1"), note("n1"), tools("t1", 3), note("n2"), tool("t2"), tools("t3", 1), say("a1"), me("q2"), say("a2")]);
  const out = visibleRows(rows, { pure: true });
  assert.deepEqual(ids(out), ["q1", FOLD + "n1", "a1", "q2", "a2"]);
  const f = out[1];
  assert.deepEqual([f.k, f.count, f.notes, f.tools, ids(f.items)], ["fold", 5, 2, 5, ["n1", "t1", "n2", "t2", "t3"]]);
  assert.equal(foldLabel(f), "2 quiet worker notes · 5 tool calls ▾");
  assert.equal(foldLabel(f, true), "2 quiet worker notes · 5 tool calls ▴");
  assert.equal(foldLabel({ notes: 0, tools: 4 }), "4 quiet tool calls ▾");
});

test("interleaved: owner asks, an <hc> lands mid-answer, the answer still shows, in order", () => {
  const rows = freeze([me("q1"), say("a1-start"), note("n1"), tools("t1"), say("a1-end"), note("n2"), me("q2"), tools("t2"), note("n3"), say("a2")]);
  const out = visibleRows(rows, { pure: true });
  assert.deepEqual(ids(real(out)), ["q1", "a1-start", "a1-end", "q2", "a2"]);
  assert.deepEqual(ids(out), ["q1", "a1-start", FOLD + "n1", "a1-end", FOLD + "n2", "q2", FOLD + "t2", "a2"]);
});

test("only blank assistant placeholders go; their neighbours' noise is one fold", () => {
  const rows = freeze([me("q"), tools("t1"), say("blank", "  \n "), note("n1"), say("a")]);
  assert.deepEqual(ids(visibleRows(rows, { pure: true })), ["q", FOLD + "t1", "a"]);
  assert.equal(visibleRows(rows, { pure: true })[1].count, 2);
});

// The machine as hc ls --json had it (2026-12-09): nawaban has three top-level agy terminals, t237 started the two workers.
const TERMS = [
  { address: "t237", agent: "antigravity", cwd: "/Users/victor/nawaban", state: "live" },
  { address: "t22r", agent: "antigravity", cwd: "/Users/victor/nawaban", name: "nawaban-100x-agy", state: "live" },
  { address: "t2df", agent: "antigravity", cwd: "/Users/victor/nawaban", state: "live" },
  { address: "t2kq", agent: "claude-code", cwd: "/Users/victor/loomr-loomr-flockbook-orch-id", name: "loomr-flockbook-orch-id", parent: "t237", state: "live" },
  { address: "t1fh", agent: "claude-code", cwd: "/Users/victor/商务中心/roubao", state: "live" },
  { address: "t21y", agent: "claude-code", cwd: "/Users/victor/商务中心/roubao-roubao-site-v2", name: "roubao-site-v2", parent: "t1fh", state: "live" },
  { address: "t3aa", agent: "claude-code", cwd: "/Users/victor/solo", state: "live" },
];
const AGY = { key: "antigravity", name: "Antigravity" }, CC = { key: "claude", name: "Claude Code" };
const agent = (address, space, program, tab_name = "1", extra = {}) => ({ address, space, space_name: space, program, app: null, tab: space + "/" + tab_name, tab_name, pane_name: null, ...extra });
const AGENTS = [agent("hc:t237", "nawaban", AGY, "5"), agent("hc:t22r", "nawaban", AGY, "3"), agent("hc:t2df", "nawaban", AGY, "4"),
  agent("hc:t2kq", "nawaban", CC, "5"), agent("hc:t1fh", "roubao", CC, "1"), agent("hc:t21y", "roubao", CC, "roubao-site-v2"), agent("hc:t3aa", "solo", CC, "1")];
const term = (a) => TERMS.find((k) => "hc:" + k.address === a.address);

test("orchestrator: top level and (started a live worker or loomr guard on); a space's lone top-level agent is not one by itself", () => {
  assert.deepEqual([...orchestrators(AGENTS, TERMS)].sort(), ["t1fh", "t237"]);
  // A guard marker makes a top-level agent one; never a worker. A finished worker does not count.
  assert.ok(orchestrators(AGENTS, TERMS, new Set(["t22r"])).has("t22r"));
  assert.ok(!orchestrators(AGENTS, TERMS, new Set(["t2kq"])).has("t2kq"));
  const dead = TERMS.map((k) => (k.parent === "t1fh" ? { ...k, state: "exited" } : k));
  assert.ok(!orchestrators([...AGENTS, agent("hc:t9", "roubao", CC)], dead).has("t1fh"));
  assert.deepEqual(guardedTerminals('{"ts":"x","terminal":"t1fh","cwd":"/r"}\n{"terminal":"hc:t22r"}\nnot json\n{}\n'), new Set(["t1fh", "t22r"]));
});

test("Lead mode: on by default for an orchestrator, off in settings turns it off, a worker never folds", () => {
  const orch = orchestrators(AGENTS, TERMS);
  assert.equal(pureFor(orch.has("t237")), true);
  assert.equal(pureFor(orch.has("t237"), true), true);
  assert.equal(pureFor(orch.has("t237"), false), false);
  assert.equal(pureFor(orch.has("t2kq"), true), false);
  // A worker's window is mostly <hc> notes: not pure, so not empty. Same array back, nothing copied.
  const rows = freeze([note("n1"), tools("t1"), say("w1")]);
  assert.equal(visibleRows(rows, { pure: pureFor(orch.has("t2kq")) }), rows);
});

test("names: the terminal's own name beats the program's; an unnamed Lead is LEAD · agy, never Antigravity", () => {
  const orch = orchestrators(AGENTS, TERMS);
  const title = (a) => agentTitle(a, term(a), { orchestrator: orch.has(a.address.slice(3)) });
  assert.deepEqual(AGENTS.map(title), ["LEAD", "nawaban-100x-agy", "Antigravity", "loomr-flockbook-orch-id", "LEAD", "roubao-site-v2", "Claude Code"]);
  // A folder that says more than the space's name is the name; a pane name someone set beats it.
  assert.equal(agentTitle(agent("hc:x", "nawaban", CC), { cwd: "/w/nawaban-hotfix" }, { orchestrator: true }), "nawaban-hotfix");
  assert.equal(agentTitle(agent("hc:x", "nawaban", CC, "1", { pane_name: "审稿" }), { cwd: "/w/nawaban-hotfix" }), "审稿");
  assert.deepEqual(["5", "tb3", "Antigravity", "Claude Code", "claude", "agy", " ", null].map((s) => realName(s)), Array(8).fill(null));
  assert.equal(realName("nawaban", ["nawaban"]), null);
  assert.equal(realName("roubao-site-v2"), "roubao-site-v2");
  assert.deepEqual([engineOf(null, TERMS[0]), engineOf(null, TERMS[3]), engineOf({ app: "codex" }, null)], ["agy", "claude", "codex"]);
  // A tab someone named keeps its name; a numbered one takes its agent's; an empty one its number.
  const t5 = { id: "nawaban/5", name: "5", named: false }, mine = { id: "x", name: "发版", named: true };
  assert.equal(tabTitle(t5, AGENTS[0], TERMS[0], { orchestrator: true }), "LEAD");
  assert.equal(tabTitle(mine, AGENTS[0], TERMS[0], { orchestrator: true }), "发版");
  assert.equal(tabTitle({ id: "y", name: "Antigravity", named: true }, AGENTS[1], TERMS[1]), "nawaban-100x-agy");
  assert.equal(tabTitle({ id: "z", name: "7", named: false }, null, null), "7");
});

test("one fold opens in place; pure off gives the rows back; the feed's rows are never touched", () => {
  const rows = freeze([me("q1"), note("n1"), tools("t1"), say("a1"), note("n2"), say("a2")]);
  const before = JSON.stringify(rows);
  const closed = visibleRows(rows, { pure: true });
  const open = visibleRows(rows, { pure: true, expandedFolds: new Set([FOLD + "n1"]) });
  assert.deepEqual(ids(open), ["q1", FOLD + "n1", "n1", "t1", "a1", FOLD + "n2", "a2"]);
  assert.equal(open[2], rows[1]);   // the rows themselves, not copies: heights cached per row still hit
  assert.equal(shownIndexOf(closed, "t1"), 1);
  assert.equal(shownIndexOf(open, "t1"), 3);
  assert.equal(shownIndexOf(closed, "nope"), -1);
  assert.equal(visibleRows(rows, { pure: false }), rows);
  assert.equal(JSON.stringify(rows), before);
});

// Property: for any rows, pure keeps every non-noise, non-blank row in order; the folds hold exactly the noise, in
// order; all folds open gives every non-blank row back in order; pure off is the identity.
test("property: random feeds (2000 runs)", () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
  const kinds = [(i) => me("u" + i), (i) => note("n" + i), (i) => tools("t" + i, 1 + rnd(4)), (i) => tool("x" + i), (i) => say("a" + i),
    (i) => say("b" + i, ""), (i) => ({ id: "s" + i, k: "sep", text: "—" }), (i) => ({ id: "p" + i, k: "perm", perm: { state: "pending" } })];
  for (let run = 0; run < 2000; run++) {
    const rows = freeze(Array.from({ length: rnd(30) }, (_, i) => kinds[rnd(kinds.length)](i)));
    const noise = (r) => (r.k === "user" && r.from != null) || r.k === "tools" || r.k === "tool";
    const blank = (r) => r.k === "assistant" && !r.text.trim();
    const out = visibleRows(rows, { pure: true });
    assert.deepEqual(ids(real(out)), ids(rows.filter((r) => !noise(r) && !blank(r))));
    assert.deepEqual(out.filter((r) => r.k === "fold").flatMap((f) => ids(f.items)), ids(rows.filter(noise)));
    for (let i = 1; i < out.length; i++) assert.ok(!(out[i].k === "fold" && out[i - 1].k === "fold"), "two folds touch");
    const all = new Set(out.filter((r) => r.k === "fold").map((r) => r.id));
    assert.deepEqual(ids(real(visibleRows(rows, { pure: true, expandedFolds: all }))), ids(rows.filter((r) => !blank(r))));
    assert.equal(visibleRows(rows, { pure: false }), rows);
  }
});

test("layouts/loomr.json: left/middle on the standalone loomr mod · no top bar · spec01-panel on the right", () => {
  const layout = JSON.parse(readFileSync(join(root, "layouts/loomr.json"), "utf8"));
  const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
  const byId = Object.fromEntries(nodes(layout).map((n) => [n.id, n]));
  assert.deepEqual(layout.children.map((n) => n.id), ["sidebar", "work", "panel"]);
  assert.deepEqual(layout.theme, { light: "flockbook-light", dark: "flockbook" });
  for (const [id, view] of [["side", "side"], ["chat", "chat"]]) assert.deepEqual(byId[id].content, { mod: "loomr", props: { view } });
  // mods/loomr has no needs or overview view: a block naming one would only render "unknown view".
  assert.equal(byId.needs, undefined);
  assert.equal(byId.overview, undefined);
  assert.equal(byId.top, undefined);
  assert.ok(nodes(layout).every((n) => n.content?.props?.view !== "top"), "a top view is left");
  assert.ok(nodes(layout).every((n) => !/flockbook/.test(n.content?.mod ?? "")), "names a flockbook mod");
  assert.deepEqual(byId.panel.content, { mod: "spec01-panel", props: { skin: "linear-light" } });
});

// herdr.dev/layouts: one folder, one layout, and the mods it needs. A second layout or a theme file here would be listed too.
test("layouts/ holds loomr.json alone, and the repo ships no theme of its own", () => {
  assert.deepEqual(readdirSync(join(root, "layouts")), ["loomr.json"]);
  assert.throws(() => readdirSync(join(root, "themes")), { code: "ENOENT" });
});

test("linkedKids: a live worktree worker of a gone parent joins the Lead of that checkout; only when leadCwds is given", () => {
  const terms = [
    { address: "kid", parent: "w", cwd: "/x" },
    { address: "w", parent: "t38w", cwd: "/r/roubao-tm1" },
    { address: "main", parent: "t38w", cwd: "/r/roubao" },
    { address: "web", parent: "t38w", cwd: "/r/roubao-web-tm2" },
    { address: "solo", parent: null, cwd: "/r/roubao" },
    { address: "other", parent: "t38w", cwd: "/r/roubaox" },
    { address: "hidden", parent: "shell", cwd: "/r/roubao" },
    { address: "gone", parent: "t38w", cwd: "/r/roubao", state: "exited" },
  ];
  const cwds = new Map([["t3b2", "/r/roubao"], ["web-lead", "/r/roubao-web"]]);
  const out = linkedKids(["t3b2", "web-lead"], terms, cwds, new Set(["t3b2", "web-lead", "shell", "kid", "w"]));
  assert.deepEqual(out.map((k) => [k.key, k.parent]), [["w", "t3b2"], ["main", "t3b2"], ["web", "web-lead"], ["kid", "w"]]);
  assert.deepEqual(linkedKids(["t3b2"], terms), []);
});
