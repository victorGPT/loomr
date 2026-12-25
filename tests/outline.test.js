import { test, expect, afterAll, spyOn } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";
import { setRole } from "../cli/guard.js";
import { serve } from "../cli/serve.js";
import { threadRefs } from "../core/outline.js";
import { parseOutline, formatOutline, readOutline, writeOutline, saveOutline, addOutline, packOutlineContext, promoteOutlineNode, flushOutlineQueue, queuedNodes, outlinePath, outlinesDir, outlineRepos, cwdRepo, strike } from "../cli/outline.js";

const ISO = "2026-12-16T09:00:00.000Z";
const tmpFeed = () => join(mkdtempSync(join(tmpdir(), "outline-")), "loomr.db");

function fakeHc(terms) {
  const box = { terms, sends: [], sendCode: 0 };
  box.exec = async (cmd) => {
    if (cmd[0] === "hc" && cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: box.terms }), stderr: "" };
    if (cmd[0] === "hc" && cmd[1] === "send") {
      if (box.sendCode) return { code: box.sendCode, stdout: "", stderr: "hc: send failed" };
      box.sends.push({ terminal: cmd[2], text: cmd[3] });
      return { code: 0, stdout: "", stderr: "" };
    }
    return { code: 127, stdout: "", stderr: "unexpected " + cmd.join(" ") };
  };
  return box;
}
const lead = (status = "idle", address = "t10", cwd = "/w/alpha") => ({ address, agent: "claude-code", cwd, where: "alpha / 1", state: "live", status, turn: 10 });
const worker = (status) => ({ address: "t9", agent: "claude-code", cwd: "/w/alpha-wt", where: "alpha / wt", parent: "t10", state: "live", status, turn: 3 });
const node = (text, depth = 0, more = {}) => ({ text, depth, ...more });
const full = (n) => ({ collapsed: false, queued: null, promoted: null, ...n });
const byId = (file, id, repo = "alpha") => readOutline(file, repo).nodes.find((n) => n.id === id);
const struck = (file, repo = "alpha") => readOutline(file, repo).nodes.filter((n) => n.promoted).map((n) => n.id);

const OUTLINE = [
  node("Work", 0, { id: "nW" }),
  node("Loomr", 1, { id: "nL" }),
  node("Ship the outline", 2, { id: "nT" }),
  node("storage first", 3, { id: "nT1" }),
  node("then the API", 4, { id: "nT2" }),
  node("Unrelated sibling", 2, { id: "nS" }),
  node("Personal", 0, { id: "nP" }),
  node("call the bank", 1, { id: "nX" }),
];
const seed = (file, patch = {}, repo = "alpha") => writeOutline(file, repo, parseOutline(formatOutline(OUTLINE.map((n) => full({ ...n, ...(patch[n.id] ?? {}) })))));

test("outline: outlines/<repo>.md beside the feed round-trips folds, queued and promoted marks", () => {
  const nodes = [
    { id: "na", text: "Plan", depth: 0, collapsed: true, queued: null, promoted: null },
    { id: "nb", text: "write <!-- loomr:{} --> tests & --> stuff", depth: 1, collapsed: false, queued: { repo: "alpha", queuedAt: ISO, includeAncestors: false }, promoted: null },
    { id: "nc", text: "[ ] a box is only text now", depth: 2, collapsed: false, queued: null, promoted: null },
    { id: "nd", text: "sent thing", depth: 1, collapsed: false, queued: null, promoted: { repo: "alpha", terminal: "t10", sentAt: ISO, mode: "now" } },
    { id: "ne", text: "", depth: 0, collapsed: false, queued: null, promoted: null },
    { id: "nf", text: "via chat", depth: 0, collapsed: false, queued: null, promoted: { repo: "beta", terminal: null, sentAt: ISO, mode: "idle" } },
  ];
  const md = formatOutline(nodes);
  expect(md.split("\n")[0]).toBe('- Plan <!-- loomr:{"id":"na","collapsed":true} -->');
  expect(md).toContain("    - [ ] a box is only text now <!-- loomr:");
  expect(md.match(/-->/g).length).toBe(nodes.length + 2);
  expect(parseOutline(md)).toEqual(nodes);
  const file = tmpFeed();
  expect(outlinesDir(file)).toBe(join(file, "..", "outlines"));
  expect(outlinePath(file, "alpha")).toBe(join(file, "..", "outlines", "alpha.md"));
  const out = writeOutline(file, "alpha", nodes);
  expect(readFileSync(outlinePath(file, "alpha"), "utf8")).toBe(md);
  expect(readOutline(file, "alpha")).toEqual({ nodes, rev: out.rev });
  expect(readOutline(tmpFeed(), "alpha")).toEqual({ nodes: [], rev: "0" });
});

test("outline: every repo has its own outline file; a repo name is checked before it becomes a path", async () => {
  const file = tmpFeed();
  writeOutline(file, "alpha", [full(node("alpha only", 0, { id: "na" }))]);
  writeOutline(file, "beta", [full(node("beta only", 0, { id: "nb" }))]);
  expect(readOutline(file, "alpha").nodes.map((n) => n.text)).toEqual(["alpha only"]);
  expect(readOutline(file, "beta").nodes.map((n) => n.text)).toEqual(["beta only"]);
  expect(readOutline(file, "gamma")).toEqual({ nodes: [], rev: "0" });
  expect((await saveOutline({ file, repo: "alpha", nodes: [node("alpha, edited", 0, { id: "na" })] })).repo).toBe("alpha");
  expect(readOutline(file, "beta").nodes.map((n) => n.text)).toEqual(["beta only"]);
  writeFileSync(join(outlinesDir(file), "notes.txt"), "x");
  writeFileSync(join(outlinesDir(file), ".hidden.md"), "- x\n");
  writeFileSync(join(outlinesDir(file), "alpha.md.1.x.tmp"), "- x\n");
  expect(outlineRepos(file)).toEqual(["alpha", "beta"]);
  expect(outlineRepos(tmpFeed())).toEqual([]);
  writeFileSync(join(file, "..", "outline.md"), "- legacy\n");
  expect(outlineRepos(file)).toEqual(["alpha", "beta"]);
  for (const bad of ["../etc", "a/b", ".hidden", "", "x".repeat(65), null, 5]) {
    expect(() => outlinePath(file, bad)).toThrow(/repo must match/);
    expect(await saveOutline({ file, repo: bad, nodes: [] })).toMatchObject({ ok: false, code: 400 });
    expect(await addOutline({ file, repo: bad, text: "x" })).toMatchObject({ ok: false, code: 400 });
    expect(await promoteOutlineNode({ file, repo: bad, nodeId: "na", mode: "queue" })).toMatchObject({ ok: false, code: 400 });
  }
  expect(await promoteOutlineNode({ file, repo: "alpha", nodeId: "na", targetRepo: "../x", mode: "queue" })).toMatchObject({ ok: false, code: 400, error: expect.stringMatching(/^targetRepo must match/) });
  expect(existsSync(join(file, "..", "etc.md"))).toBe(false);
});

test("threadRefs: #tm… names a thread whatever its third letter is; a short tag, a longer word, a double # and a repeat do not count", () => {
  expect(threadRefs("see #tmx123abc, (#tmy2xszc35f) and #tmz0aaaa; again #tmy2xszc35f")).toEqual(["tmx123abc", "tmy2xszc35f", "tmz0aaaa"]);
  expect(threadRefs("#tmux #tm123 ##tmy2xszc35f a#tmy2xszc35f #tmy2xszc35f-x #team1234 tmy2xszc35f")).toEqual([]);
  expect(threadRefs(null)).toEqual([]);
});

test("outline: a hand-written Markdown outline imports with nesting and stable ids; a blank outline leaves no file", async () => {
  const md = "# Notes\n- alpha\n    - nested by four\n        - deeper\n    - [X] sibling\n\t* tab child\n+ plus item\n\nplain paragraph\n-\n";
  const a = parseOutline(md), b = parseOutline(md);
  expect(a.map((n) => [n.text, n.depth])).toEqual([
    ["# Notes", 0], ["alpha", 0], ["nested by four", 1], ["deeper", 2], ["[X] sibling", 1], ["tab child", 1], ["plus item", 0], ["plain paragraph", 0], ["", 0],
  ]);
  expect(a.map((n) => n.id)).toEqual(b.map((n) => n.id));
  expect(new Set(a.map((n) => n.id)).size).toBe(a.length);
  for (const n of a) expect(Object.keys(n).sort()).toEqual(["collapsed", "depth", "id", "promoted", "queued", "text"]);
  const bad = parseOutline('- kept <!-- loomr:{"id":"nk","collapsed":"yes","queued":{"repo":"../x"}} -->\n- also <!-- loomr:{oops} -->\n');
  expect(bad[0]).toMatchObject({ id: "nk", text: "kept", collapsed: false, queued: null });
  expect(bad[1].text).toBe("also <!-- loomr:{oops} -->");

  const file = tmpFeed(), path = outlinePath(file, "alpha");
  mkdirSync(outlinesDir(file), { recursive: true });
  writeFileSync(path, md);
  const saved = await saveOutline({ file, repo: "alpha", nodes: readOutline(file, "alpha").nodes });
  expect(saved.ok).toBe(true);
  expect(saved.nodes.map((n) => n.id)).toEqual(a.map((n) => n.id));
  expect(readFileSync(path, "utf8")).toContain('- alpha <!-- loomr:{"id":"' + a[1].id + '"} -->');
  expect(existsSync(join(file, "..", "today"))).toBe(false);

  expect(await saveOutline({ file, repo: "alpha", nodes: [node(""), node("   ", 1)] })).toMatchObject({ ok: true, repo: "alpha", nodes: [], rev: "0" });
  expect(existsSync(path)).toBe(false);
  expect(readOutline(file, "alpha")).toEqual({ nodes: [], rev: "0" });
  expect(existsSync(path)).toBe(false);
  expect((await saveOutline({ file, repo: "alpha", nodes: [{ text: "x", depth: -1 }] })).code).toBe(400);
  expect((await saveOutline({ file, repo: "alpha", nodes: "nope" })).code).toBe(400);
  expect((await saveOutline({ file, repo: "alpha", nodes: [{ text: 5 }] })).code).toBe(400);
  const fixed = await saveOutline({ file, repo: "alpha", nodes: [node("a", 3, { id: "nA" }), node("b", 5, { id: "nA" })] });
  expect(fixed.nodes.map((n) => n.depth)).toEqual([0, 1]);
  expect(fixed.nodes[0].id).toBe("nA");
  expect(fixed.nodes[1].id).not.toBe("nA");
});

test("outline: the strike marks the item and its whole subtree, folds the item, and leaves parents and siblings active", () => {
  const nodes = parseOutline(formatOutline(OUTLINE.map(full)));
  const mark = { repo: "alpha", terminal: "t10", sentAt: ISO, mode: "now" };
  const parent = strike(nodes, "nL", mark);
  expect(parent.filter((n) => n.promoted).map((n) => n.id)).toEqual(["nL", "nT", "nT1", "nT2", "nS"]);
  expect(parent.filter((n) => n.collapsed).map((n) => n.id)).toEqual(["nL"]);
  const child = strike(nodes, "nT1", mark);
  expect(child.filter((n) => n.promoted).map((n) => n.id)).toEqual(["nT1", "nT2"]);
  for (const id of ["nW", "nL", "nT", "nS"]) expect(child.find((n) => n.id === id).promoted).toBeNull();
  const earlier = { ...mark, sentAt: "2026-12-15T09:00:00.000Z" };
  const again = strike(child.map((n) => (n.promoted ? { ...n, promoted: earlier } : n)), "nT", mark);
  expect(again.find((n) => n.id === "nT").promoted).toEqual(mark);
  expect(again.find((n) => n.id === "nT1").promoted).toEqual(earlier);
  expect(strike(nodes, "nope", mark)).toBe(nodes);
});

test("outline: packOutlineContext sends the item, all of its subtree (folded too) and its parents, never its siblings", () => {
  const nodes = parseOutline(formatOutline(OUTLINE.map(full)));
  const text = packOutlineContext(nodes, "nT");
  expect(text.startsWith("<loomr> OUTLINE:")).toBe(true);
  expect(text).toContain("(nT)");
  for (const s of ["Inspect the repo's current state", "Restate the intent in your own words", "Chat or the Inbox", "Wait for the human's confirmation"]) expect(text).toContain(s);
  expect(text).toContain("Under: Work > Loomr\nItem:\n- Ship the outline\n  - storage first\n    - then the API");
  for (const s of ["Unrelated sibling", "Personal", "call the bank"]) expect(text).not.toContain(s);
  const bare = packOutlineContext(nodes, "nT", { includeAncestors: false });
  expect(bare).not.toContain("Under:");
  expect(bare).not.toContain("Work");
  expect(packOutlineContext(nodes, "nX")).toContain("Under: Personal\nItem:\n- call the bank");
  const sentChild = strike(nodes, "nT1", { repo: "alpha", terminal: "t10", sentAt: ISO, mode: "now" });
  expect(packOutlineContext(sentChild, "nT")).toContain("  - storage first   [sent before]");
  expect(packOutlineContext(nodes, "nope")).toBeNull();
});

const servers = [];
afterAll(() => { for (const s of servers) s.stop(true); });
async function server(terms = [lead()]) {
  const file = tmpFeed(), hc = fakeHc(terms), chatSends = [];
  const chat = { watch() {}, async send(repo, text) { chatSends.push({ repo, text }); }, async close() {} };
  const s = serve({ port: 0, env: { FEED_FILE: file, FEED_AUTHOR: "t", LOOM_NO_NOTIFY: "1" }, exec: hc.exec, chat, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0 });
  servers.push(s);
  const base = "http://127.0.0.1:" + s.port;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  seed(file);
  return { file, hc, chatSends, base, post };
}

test("outline: GET /api/outline?repo= reads that repo's outline, checked against REPO_RE; the old /api/today routes are gone", async () => {
  const { base, post, file } = await server();
  const r = await (await fetch(base + "/api/outline?repo=alpha")).json();
  expect(Object.keys(r).sort()).toEqual(["nodes", "ok", "repo", "rev"]);
  expect(r.repo).toBe("alpha");
  expect(r.nodes.map((n) => n.id)).toEqual(OUTLINE.map((n) => n.id));
  expect(await (await fetch(base + "/api/outline?repo=beta")).json()).toEqual({ ok: true, repo: "beta", nodes: [], rev: "0" });
  for (const q of ["", "?repo=", "?repo=..%2Fetc", "?repo=a%2Fb", "?repo=.git"]) {
    const bad = await fetch(base + "/api/outline" + q);
    expect([q, bad.status]).toEqual([q, 400]);
    expect((await bad.json()).error).toMatch(/^repo must match/);
  }
  expect((await post("/api/outline/save", { nodes: [{ text: "x" }] })).status).toBe(400);
  expect((await post("/api/outline/save", { repo: "../x", nodes: [{ text: "x" }] })).status).toBe(400);
  const beta = await post("/api/outline/save", { repo: "beta", nodes: [{ id: "nb", text: "beta thought" }] });
  expect(beta.body).toMatchObject({ ok: true, repo: "beta", nodes: [{ id: "nb", text: "beta thought" }] });
  expect(readOutline(file, "beta").nodes.map((n) => n.text)).toEqual(["beta thought"]);
  expect(readOutline(file, "alpha").nodes.map((n) => n.id)).toEqual(OUTLINE.map((n) => n.id));
  expect((await post("/api/outline/promote", { repo: "beta", nodeId: "nT", mode: "queue" })).status).toBe(404);
  for (const path of ["/api/today", "/api/today/save", "/api/today/promote"]) {
    expect((await fetch(base + path)).status).toBe(404);
    expect((await post(path, {})).status).toBe(404);
  }
});

test("outline: promote now hands the packed item to the live lead once and strikes it and its subtree through", async () => {
  const { file, hc, post } = await server();
  const r = await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now" });
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ ok: true, repo: "alpha", delivered: { repo: "alpha", terminal: "t10", via: "lead" } });
  expect(r.body.node).toMatchObject({ id: "nT", collapsed: true, queued: null, promoted: { repo: "alpha", terminal: "t10", mode: "now" } });
  expect(hc.sends.length).toBe(1);
  expect(hc.sends[0].terminal).toBe("t10");
  expect(hc.sends[0].text).toBe(packOutlineContext(parseOutline(formatOutline(OUTLINE.map(full))), "nT"));
  expect(struck(file)).toEqual(["nT", "nT1", "nT2"]);
  const mark = byId(file, "nT").promoted;
  for (const id of ["nT1", "nT2"]) expect(byId(file, id).promoted).toEqual(mark);
  for (const id of ["nW", "nL", "nS", "nP", "nX"]) expect(byId(file, id).promoted).toBeNull();
  expect(readOutline(file, "alpha").nodes.map((n) => n.id)).toEqual(OUTLINE.map((n) => n.id));

  const { file: f2, post: post2 } = await server();
  expect((await post2("/api/outline/promote", { nodeId: "nT1", repo: "alpha" })).body.delivered.terminal).toBe("t10");
  expect(struck(f2)).toEqual(["nT1", "nT2"]);
  expect(byId(f2, "nT")).toMatchObject({ promoted: null, collapsed: false });

  const again = await Promise.all([1, 2, 3].map(() => post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now" })));
  for (const a of again) expect(a.body).toMatchObject({ ok: true, alreadyPromoted: true, node: { id: "nT" } });
  expect((await post("/api/outline/promote", { nodeId: "nT2", repo: "alpha" })).body.alreadyPromoted).toBe(true);
  expect((await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now", force: true })).body.alreadyPromoted).toBe(true);
  expect(hc.sends.length).toBe(1);
  const race = await Promise.all([1, 2, 3].map(() => post("/api/outline/promote", { nodeId: "nX", repo: "alpha", mode: "now" })));
  expect(race.filter((x) => x.body.delivered).length).toBe(1);
  expect(hc.sends.length).toBe(2);
  expect((await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "queue" })).body.alreadyPromoted).toBe(true);
  expect(byId(file, "nT").queued).toBeNull();
});

test("outline: promote checks its input, falls back to the web Chat, and a failed send writes no strikethrough", async () => {
  const { file, hc, chatSends, post } = await server();
  for (const body of [{ nodeId: "nT" }, { nodeId: "nT", repo: "../etc" }, { nodeId: "nT", repo: "alpha", targetRepo: "../etc" }, { nodeId: "nT", repo: "alpha", targetRepo: 5 }, { nodeId: "nT", repo: "alpha", mode: "later" }, { nodeId: "bad id", repo: "alpha" }, { nodeId: "nT", repo: "alpha", terminal: "t 1" }, { nodeId: "nT", repo: "alpha", includeAncestors: "yes" }])
    expect((await post("/api/outline/promote", body)).status).toBe(400);
  expect((await post("/api/outline/promote", { nodeId: "nZ", repo: "alpha" })).status).toBe(404);
  expect((await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", terminal: "t77" })).status).toBe(409);
  const viaChat = await post("/api/outline/promote", { nodeId: "nP", repo: "alpha", targetRepo: "gamma" });
  expect(viaChat.body).toMatchObject({ ok: true, repo: "alpha", node: { id: "nP", promoted: { repo: "gamma", terminal: null, mode: "now" } }, delivered: { repo: "gamma", terminal: null, via: "chat" } });
  expect(readOutline(file, "gamma")).toEqual({ nodes: [], rev: "0" });
  expect(chatSends.length).toBe(1);
  expect(chatSends[0].text).toContain("call the bank");
  expect(struck(file)).toEqual(["nP", "nX"]);
  const direct = await promoteOutlineNode({ file, nodeId: "nW", repo: "alpha", targetRepo: "gamma", env: {}, exec: hc.exec });
  expect(direct).toMatchObject({ ok: false, code: 409, error: "no live lead for repo gamma" });
  expect(byId(file, "nW").promoted).toBeNull();
  await post("/api/outline/promote", { nodeId: "nT1", repo: "alpha", mode: "queue" });
  hc.sendCode = 1;
  const failed = await post("/api/outline/promote", { nodeId: "nT", repo: "alpha" });
  expect(failed.status).toBe(502);
  for (const id of ["nT", "nT1", "nT2"]) expect(byId(file, id).promoted).toBeNull();
  expect(byId(file, "nT")).toMatchObject({ collapsed: false });
  expect(byId(file, "nT1").queued).toMatchObject({ repo: "alpha" });
  hc.sendCode = 0;
  expect((await post("/api/outline/promote", { nodeId: "nT", repo: "alpha" })).body.delivered.terminal).toBe("t10");
  expect(struck(file)).toEqual(["nT", "nT1", "nT2", "nP", "nX"]);
  expect(byId(file, "nT1").queued).toBeNull();
});

test("T6 outline: send now goes to the Lead the page names, not the default one; if that Lead is gone, before or during the send, it answers 409 and strikes nothing", async () => {
  const { file, hc, post } = await server([lead(), lead("working", "t11")]);
  for (const t of ["t10", "t11"]) setRole(file, t, true, { terminal: t, repo: "alpha" });
  const now = (nodeId, terminal) => post("/api/outline/promote", { nodeId, repo: "alpha", mode: "now", ...(terminal ? { terminal } : {}) });
  const names = [];
  for (const t of ["t10", "t11"]) names.push((await now(t === "t10" ? "nP" : "nS", t)).body.delivered.terminal);
  expect([names, hc.sends.map((s) => s.terminal)]).toEqual([["t10", "t11"], ["t10", "t11"]]);
  const before = struck(file), exec = hc.exec, solo = await server();
  for (const t of ["t10", "t11"]) setRole(solo.file, t, true, { terminal: t, repo: "alpha" });
  const gone = await solo.post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now", terminal: "t11" });
  expect([gone.status, gone.body.error, struck(solo.file), solo.hc.sends]).toEqual([409, "terminal t11 is not a live lead for repo alpha", [], []]);
  const midway = await promoteOutlineNode({ file, nodeId: "nT", repo: "alpha", terminal: "t10", env: {}, exec: (cmd) => (cmd[1] === "send" ? { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "not_found", message: "no terminal t10" } }) } : exec(cmd)) });
  expect(midway).toMatchObject({ ok: false, code: 409, kind: "not_found" });
  expect([struck(file), hc.sends.length]).toEqual([before, 2]);
  expect((await now("nT")).body.delivered.terminal).toBe("t11");
});

test("outline: POST /api/outline/save is write-once for the server's marks: no forging, clearing or rewriting a struck node, deleting is fine", async () => {
  const { file, hc, post } = await server();
  const q = await post("/api/outline/promote", { nodeId: "nX", repo: "alpha", mode: "queue", includeAncestors: false });
  expect(q.body.node.queued).toMatchObject({ repo: "alpha", includeAncestors: false });
  expect(hc.sends.length).toBe(0);
  const stale = readOutline(file, "alpha").nodes;
  await post("/api/outline/promote", { nodeId: "nT", repo: "alpha" });
  const disk = readOutline(file, "alpha").nodes, mark = byId(file, "nT").promoted;
  const forged = { repo: "beta", terminal: "t1", sentAt: ISO, mode: "now" };
  const edited = stale.map((n) => {
    if (n.id === "nT") return { ...n, text: "Ship the outline (rewritten)", promoted: null, queued: { repo: "alpha", queuedAt: ISO, includeAncestors: true } };
    if (n.id === "nT1") return { ...n, text: "storage, edited", promoted: forged };
    if (n.id === "nW") return { ...n, text: "Work!", promoted: forged };
    if (n.id === "nX") return { ...n, queued: null };
    if (n.id === "nS") return { ...n, depth: 3 };
    return n;
  });
  const saved = await post("/api/outline/save", { repo: "alpha", nodes: [...edited, { text: "new line", depth: 0, promoted: forged, queued: { repo: "alpha", queuedAt: ISO } }] });
  expect(saved.status).toBe(200);
  const got = (id) => saved.body.nodes.find((n) => n.id === id);
  expect(got("nT")).toMatchObject({ text: "Ship the outline", promoted: mark, queued: null });
  expect(got("nT1")).toMatchObject({ text: "storage first", promoted: mark });
  expect(got("nW")).toMatchObject({ text: "Work!", promoted: null });
  expect(got("nX").queued).toMatchObject({ repo: "alpha" });
  expect(got("nS").depth).toBe(3);
  expect(saved.body.nodes.at(-1)).toMatchObject({ text: "new line", depth: 0, promoted: null, queued: null });
  expect(saved.body.nodes.at(-1).id).toMatch(/^n[0-9a-z]+$/);
  expect(saved.body.rev).toBe(readOutline(file, "alpha").rev);
  expect(readOutline(file, "alpha").nodes.filter((n) => n.promoted).map((n) => [n.id, n.text])).toEqual(disk.filter((n) => n.promoted).map((n) => [n.id, n.text]));
  const tidy = await post("/api/outline/save", { repo: "alpha", nodes: readOutline(file, "alpha").nodes.filter((n) => !["nT", "nT1", "nT2"].includes(n.id)) });
  expect(tidy.status).toBe(200);
  expect(struck(file)).toEqual([]);
  expect(readOutline(file, "alpha").nodes.map((n) => n.id)).not.toContain("nT");
  expect((await post("/api/outline/save", { repo: "alpha", nodes: stale.map((n) => (n.id === "nT" ? { ...n, promoted: mark } : n)) })).body.nodes.find((n) => n.id === "nT").promoted).toBeNull();
  const { base } = await server();
  expect((await fetch(base + "/api/outline/save", { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example" }, body: "{}" })).status).toBe(403);
  expect((await post("/api/outline/promote", { repo: "alpha", nodeId: "nX", mode: "cancel_queue" })).body.node.queued).toBeNull();
});

test("outline: unpromote clears the target's own strike and nothing else, is idempotent, and leaves the node writable and sendable again", async () => {
  const { file, hc, post } = await server();
  await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now" });
  const mark = byId(file, "nT").promoted;
  expect(struck(file)).toEqual(["nT", "nT1", "nT2"]);
  const un = await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "unpromote" });
  expect(un.status).toBe(200);
  expect(un.body).toMatchObject({ ok: true, repo: "alpha", node: { id: "nT", text: "Ship the outline", promoted: null, queued: null } });
  expect(un.body.alreadyPromoted).toBeUndefined();
  expect(un.body.delivered).toBeUndefined();
  expect(struck(file)).toEqual(["nT1", "nT2"]);
  for (const id of ["nT1", "nT2"]) expect(byId(file, id).promoted).toEqual(mark);
  expect(un.body.rev).toBe(readOutline(file, "alpha").rev);
  expect(hc.sends.length).toBe(1);
  const rev = readOutline(file, "alpha").rev;
  for (const id of ["nT", "nW"]) {
    const again = await post("/api/outline/promote", { nodeId: id, repo: "alpha", mode: "unpromote" });
    expect(again.body).toMatchObject({ ok: true, node: { id, promoted: null } });
  }
  expect(readOutline(file, "alpha").rev).toBe(rev);
  expect((await post("/api/outline/promote", { nodeId: "nZ", repo: "alpha", mode: "unpromote" })).status).toBe(404);
  const saved = await post("/api/outline/save", { repo: "alpha", nodes: readOutline(file, "alpha").nodes.map((n) => (n.id === "nT" || n.id === "nT1" ? { ...n, text: n.text + ", again" } : n)) });
  expect(saved.body.nodes.find((n) => n.id === "nT")).toMatchObject({ text: "Ship the outline, again", promoted: null });
  expect(saved.body.nodes.find((n) => n.id === "nT1")).toMatchObject({ text: "storage first", promoted: mark });
  const resent = await post("/api/outline/promote", { nodeId: "nT", repo: "alpha", mode: "now" });
  expect(resent.body.delivered.terminal).toBe("t10");
  expect(hc.sends.length).toBe(2);
  expect(hc.sends[1].text).toContain("- Ship the outline, again\n  - storage first   [sent before]\n    - then the API   [sent before]");
  expect(byId(file, "nT").promoted).toMatchObject({ repo: "alpha", terminal: "t10", mode: "now" });
  for (const id of ["nT1", "nT2"]) expect(byId(file, id).promoted).toEqual(mark);
  const kid = await promoteOutlineNode({ file, repo: "alpha", nodeId: "nT1", mode: "unpromote" });
  expect(kid).toMatchObject({ ok: true, node: { id: "nT1", promoted: null } });
  expect(struck(file)).toEqual(["nT", "nT2"]);
});

async function pullScene({ blocked = false, leadStatus = "idle", workerStatus = "idle", noLead = false } = {}) {
  const file = tmpFeed(), hc = fakeHc([...(noLead ? [] : [lead(leadStatus)]), worker(workerStatus)]);
  const env = { FEED_FILE: file, FEED_AUTHOR: "lead", LOOM_NO_NOTIFY: "1" };
  const feed = (args) => run(args, { env, exec: hc.exec, stdin: async () => "" });
  await feed(["post", "--repo", "alpha", "--title", "Work in flight", "--thread", "A1"]);
  await feed(["dispatch", "A1", "--worker", "w1", "--terminal", "t9", "--accept", "go"]);
  if (blocked) await feed(["reply", "A1", "--kind", "blocked", "--blocked-kind", "needs_input", "which one?"]);
  seed(file, {
    nX: { queued: { repo: "alpha", queuedAt: "2026-12-16T08:00:00.000Z", includeAncestors: true } },
    nT: { queued: { repo: "alpha", queuedAt: "2026-12-16T08:30:00.000Z", includeAncestors: false } },
  });
  const flush = (opts = {}) => flushOutlineQueue({ file, env, exec: hc.exec, settleMs: 0, ...opts });
  return { file, hc, flush };
}

test("outline: the WIP limit holds the queue while the repo is blocked, its lead is busy or a worker is working", async () => {
  const cases = [
    [{ blocked: true }, /^blocked: 1 BLOCKED thread/],
    [{ leadStatus: "working" }, /^lead t10 is working/],
    [{ leadStatus: "blocked" }, /^lead t10 is blocked/],
    [{ workerStatus: "working" }, /^busy: 1 working worker/],
    [{ noLead: true }, /^no live lead/],
  ];
  for (const [scene, reason] of cases) {
    const { file, hc, flush } = await pullScene(scene);
    const r = await flush();
    expect([scene, r.pulled]).toEqual([scene, []]);
    expect(r.waiting.length).toBe(1);
    expect(r.waiting[0].repo).toBe("alpha");
    expect(r.waiting[0].reason).toMatch(reason);
    expect(hc.sends).toEqual([]);
    expect(readOutline(file, "alpha").nodes.filter((n) => n.queued).length).toBe(2);
    expect(struck(file)).toEqual([]);
  }
});

test("outline: an idle, clear repo pulls exactly one queued node per tick, oldest first, strikes it, and never pulls a plain note", async () => {
  const { file, hc, flush } = await pullScene();
  const first = await flush();
  expect(first.pulled).toEqual([{ repo: "alpha", outline: "alpha", nodeId: "nX", terminal: "t10", ok: true }]);
  expect(hc.sends.length).toBe(1);
  expect(hc.sends[0]).toMatchObject({ terminal: "t10" });
  expect(hc.sends[0].text).toContain("Under: Personal\nItem:\n- call the bank");
  expect(byId(file, "nX")).toMatchObject({ queued: null, collapsed: true, promoted: { repo: "alpha", terminal: "t10", mode: "idle" } });
  expect(byId(file, "nT").queued).not.toBeNull();
  const settling = await flush({ settleMs: 60_000 });
  expect(settling.pulled).toEqual([]);
  expect(settling.waiting[0].reason).toMatch(/^settling/);
  expect((await flush({ settleMs: 60_000, exec: async (cmd) => { throw new Error("asked " + cmd.join(" ")); } })).waiting[0].reason).toMatch(/^settling/);
  expect(hc.sends.length).toBe(1);
  const second = await flush();
  expect(second.pulled.map((p) => p.nodeId)).toEqual(["nT"]);
  expect(hc.sends[1].text).not.toContain("Under:");
  expect(hc.sends[1].text).toContain("Item:\n- Ship the outline\n  - storage first");
  expect(struck(file)).toEqual(["nT", "nT1", "nT2", "nX"]);
  const third = await flush();
  expect(third).toEqual({ pulled: [], waiting: [] });
  expect(hc.sends.length).toBe(2);
  const race = await pullScene();
  const both = await Promise.all([race.flush(), race.flush()]);
  expect(both.flatMap((r) => r.pulled).filter((p) => p.ok).length).toBe(1);
  expect(race.hc.sends.length).toBe(1);
  const again = await pullScene();
  again.hc.sendCode = 1;
  expect((await again.flush()).pulled[0]).toMatchObject({ nodeId: "nX", ok: false });
  expect(byId(again.file, "nX")).toMatchObject({ promoted: null, queued: { repo: "alpha" }, collapsed: false });
  expect(struck(again.file)).toEqual([]);
});

test("outline: one tick pulls across every repo's outline, at most one per target repo, FIFO over all the outlines", async () => {
  const file = tmpFeed();
  const betaLead = { ...lead("idle", "t20", "/w/beta"), where: "beta / 1" };
  const hc = fakeHc([lead(), betaLead]);
  const env = { FEED_FILE: file, FEED_AUTHOR: "lead", LOOM_NO_NOTIFY: "1" };
  const q = (repo, at) => ({ queued: { repo, queuedAt: "2026-12-16T08:" + at + ":00.000Z", includeAncestors: false } });
  writeOutline(file, "alpha", [full(node("alpha's own", 0, { id: "a1", ...q("alpha", "20") }))]);
  writeOutline(file, "beta", [full(node("beta asks alpha", 0, { id: "b1", ...q("alpha", "10") })), full(node("beta's own", 0, { id: "b2", ...q("beta", "30") }))]);
  const flush = () => flushOutlineQueue({ file, env, exec: hc.exec, settleMs: 0 });
  const first = await flush();
  expect(first.pulled).toEqual([
    { repo: "alpha", outline: "beta", nodeId: "b1", terminal: "t10", ok: true },
    { repo: "beta", outline: "beta", nodeId: "b2", terminal: "t20", ok: true },
  ]);
  expect(hc.sends.map((s) => [s.terminal, s.text.split("\n").at(-1)])).toEqual([["t10", "- beta asks alpha"], ["t20", "- beta's own"]]);
  expect(byId(file, "b1", "beta").promoted).toMatchObject({ repo: "alpha", terminal: "t10", mode: "idle" });
  expect(byId(file, "a1", "alpha")).toMatchObject({ promoted: null, queued: { repo: "alpha" } });
  const second = await flush();
  expect(second.pulled).toEqual([{ repo: "alpha", outline: "alpha", nodeId: "a1", terminal: "t10", ok: true }]);
  expect(await flush()).toEqual({ pulled: [], waiting: [] });
  const f2 = tmpFeed(), env2 = { ...env, FEED_FILE: f2 }, hc2 = fakeHc([lead(), betaLead]);
  await run(["post", "--repo", "beta", "--title", "Stuck", "--thread", "B1"], { env: env2, exec: hc2.exec, stdin: async () => "" });
  await run(["reply", "B1", "--kind", "blocked", "--blocked-kind", "needs_input", "which?"], { env: env2, exec: hc2.exec, stdin: async () => "" });
  writeOutline(f2, "alpha", [full(node("for alpha", 0, { id: "a1", ...q("alpha", "20") })), full(node("for beta", 0, { id: "a2", ...q("beta", "10") }))]);
  const held = await flushOutlineQueue({ file: f2, env: env2, exec: hc2.exec, settleMs: 0 });
  expect(held.pulled.map((p) => [p.repo, p.nodeId, p.ok])).toEqual([["alpha", "a1", true]]);
  expect(held.waiting).toEqual([{ repo: "beta", reason: "blocked: 1 BLOCKED thread" }]);
  expect(hc2.sends.map((s) => s.terminal)).toEqual(["t10"]);
});

test("outline: serve runs the idle pull on its own timer", async () => {
  const { file, hc } = await pullScene();
  const s = serve({ port: 0, env: { FEED_FILE: file, LOOM_NO_NOTIFY: "1" }, exec: hc.exec, chat: { watch() {}, async close() {} }, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 20 });
  servers.push(s);
  for (let i = 0; i < 100 && !hc.sends.length; i++) await Bun.sleep(10);
  expect(hc.sends.length).toBe(1);
  expect(byId(file, "nX").promoted.mode).toBe("idle");
});

test("outline: loomr outline --repo <r> add and read work end to end, one outline per repo, and offer no way to strike or unstrike", async () => {
  const file = tmpFeed(), env = { FEED_FILE: file };
  const loomr = (...args) => run(args, { env, stdin: async () => "from stdin\n" });
  expect((await loomr("outline", "--repo", "alpha")).out).toBe("(the alpha outline is empty)\n");
  expect(existsSync(outlinePath(file, "alpha"))).toBe(false);
  expect((await loomr("outline", "add", "write the spec", "--repo", "alpha")).out).toMatch(/^ok n[0-9a-z]+ alpha\n$/);
  expect((await loomr("outline", "add", "ship it", "--repo", "alpha", "--queue")).out).toMatch(/ alpha queued\n$/);
  expect((await loomr("outline", "add", "-", "--repo", "alpha")).out).toMatch(/^ok /);
  expect((await loomr("outline", "add", "a beta idea", "--repo", "beta")).out).toMatch(/ beta\n$/);
  expect((await loomr("outline", "read", "--repo", "alpha")).out).toBe("- write the spec\n- ship it   [queued alpha]\n- from stdin\n");
  expect((await loomr("outline", "--repo", "beta")).out).toBe("- a beta idea\n");
  const json = JSON.parse((await loomr("outline", "read", "--repo", "alpha", "--json")).out);
  expect(json.repo).toBe("alpha");
  expect(json.nodes.map((n) => [n.text, n.queued?.repo ?? null, n.promoted])).toEqual([["write the spec", null, null], ["ship it", "alpha", null], ["from stdin", null, null]]);
  expect(readFileSync(outlinePath(file, "alpha"), "utf8")).toMatch(/^- write the spec <!-- loomr:\{"id":"n[0-9a-z]+"\} -->\n- ship it <!-- loomr:/);
  expect(outlineRepos(file)).toEqual(["alpha", "beta"]);
  writeOutline(file, "alpha", readOutline(file, "alpha").nodes.map((n, i) => (i === 0 ? { ...n, promoted: { repo: "alpha", terminal: "t10", sentAt: ISO, mode: "now" } } : n)));
  expect((await loomr("outline", "read", "--repo", "alpha")).out.split("\n")[0]).toBe("- ~~write the spec~~   [sent to alpha t10 (now)]");
  for (const bad of [["outline", "add", "--repo", "alpha"], ["outline", "nope", "--repo", "alpha"], ["outline", "list", "--repo", "alpha"], ["outline", "--repo", "../x"], ["outline", "add", "x", "--repo", "a/b"],
    ["outline", "add", "x", "--queue", "alpha", "--repo", "alpha"], ["outline", "add", "x", "--queue=alpha", "--repo", "alpha"], ["outline", "read", "--queue", "--repo", "alpha"],
    ["outline", "add", "x", "--promoted", "alpha"], ["outline", "add", "x", "--todo"], ["outline", "read", "--date", "2026-12-16"], ["today"]]) {
    const err = await loomr(...bad).then(() => null, (e) => e);
    expect([bad, err?.exit]).toEqual([bad, 2]);
  }
  const help = (await run(["--help"], { env: {} })).out;
  expect(help).toContain("loomr outline [read] [--repo <r>] [--json] | outline add <text>|- [--repo <r>] [--queue] [--json]");
  expect(help).toContain("<feed dir>/outlines/<repo>.md");
  expect(help).not.toMatch(/\btoday\b|--todo|--date/);
});

test("outline: without --repo the CLI takes the current git repo (a worktree counts as its repo), else the cwd's name", async () => {
  const root = mkdtempSync(join(tmpdir(), "outline-cwd-")), repo = join(root, "myrepo"), wt = join(root, "myrepo-wt1");
  const git = (...a) => { const r = Bun.spawnSync(["git", ...a], { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }); if (r.exitCode) throw new Error(r.stderr.toString()); };
  mkdirSync(join(repo, "src"), { recursive: true });
  git("-C", repo, "init", "-q");
  git("-C", repo, "commit", "-q", "--allow-empty", "-m", "init");
  git("-C", repo, "worktree", "add", "-q", "-b", "wt/1", wt);
  mkdirSync(join(root, "plain dir"), { recursive: true });
  mkdirSync(join(root, "plain"), { recursive: true });
  expect(await cwdRepo(join(repo, "src"))).toBe("myrepo");
  expect(await cwdRepo(wt)).toBe("myrepo");
  expect(await cwdRepo(join(root, "plain"))).toBe("plain");
  expect(await cwdRepo(join(root, "plain dir"))).toBeNull();
  const file = tmpFeed(), env = { FEED_FILE: file };
  const at = (cwd, ...args) => run(args, { env, cwd, stdin: async () => "" });
  expect((await at(wt, "outline", "add", "from the worktree")).out).toMatch(/ myrepo\n$/);
  expect((await at(join(repo, "src"), "outline")).out).toBe("- from the worktree\n");
  expect((await at(join(root, "plain"), "outline")).out).toBe("(the plain outline is empty)\n");
  expect((await at(wt, "outline", "--repo", "other")).out).toBe("(the other outline is empty)\n");
  const err = await at(join(root, "plain dir"), "outline").then(() => null, (e) => e);
  expect([err?.exit, err?.message]).toEqual([2, expect.stringMatching(/^outline needs --repo/)]);
});

test("outline: queuedNodes parses an outline once until its file changes, and sees an edit, a new outline and a deleted one", () => {
  const f = tmpFeed(), q = (id) => full(node("item " + id, 0, { id, queued: { repo: "alpha", queuedAt: ISO, includeAncestors: false } }));
  const age = (repo) => { const past = new Date(Date.now() - 60_000); utimesSync(outlinePath(f, repo), past, past); };
  const ids = () => queuedNodes(f).queue.map((x) => x.node.id);
  writeOutline(f, "alpha", [q("probe1")]); age("alpha");
  const parse = spyOn(JSON, "parse"), reads = () => parse.mock.calls.filter(([text]) => String(text).includes('"probe')).length;
  try {
    expect([ids(), reads()]).toEqual([["probe1"], 1]);
    expect([ids(), ids(), reads()]).toEqual([["probe1"], ["probe1"], 1]);
    writeOutline(f, "alpha", [q("probe2")]); age("alpha");
    expect([ids(), reads()]).toEqual([["probe2"], 2]);
    writeOutline(f, "beta", [q("probe3")]); age("beta");
    expect([ids(), reads()]).toEqual([["probe2", "probe3"], 3]);
    unlinkSync(outlinePath(f, "alpha"));
    expect([ids(), reads()]).toEqual([["probe3"], 3]);
  } finally { parse.mockRestore(); }
});
