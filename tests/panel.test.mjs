import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { cpSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stageMod } from "./stage-mod.mjs";
import {
  loadFeed, viewedThreads, pendingOf, streamOf, streamCards, taskStatus, eventBodyText, evidenceUrl, isNoiseEvent, latestEventOf, historySlice, HISTORY_PAGE, HISTORY_STEP,
  deliverableGroups, GROUP_ROWS, FRESH_WINDOW_MS, freshCount, STATES, threadState, isWorking, isVerified, SNOOZE_1D_MS, SNOOZE_3D_MS, QUOTE_SHARED_KEY,
  feedBin, stateDir, snoozeFile, parseSnooze, pruneSnooze, setSnoozeEntry, nextSnoozeExpiry, snoozeLeft, quoteTextFor, sliceGroup,
  plain, calmText, summaryOf, fullPostText, SUMMARY_CHARS, postsOf, handleOf, postByline, evidenceLine, foldHint, matches, deliverReply, approvalNote, focusCommand,
  ROLE_NAME, ROLE_TAG, scopeRepo, shownRepo, inScope, offScopeBlocked, choicesOf,
  pinArtifacts, hrefOf, openTarget,
  threadRepos, defaultScope, scopeChips, RECEIPT_MS, receiptOf, liveReceipt, blockedTag,
  cardStatus, isCompactGroup, compactRow, COMPACT_GROUPS, terminalBlocked, terminalAlert, rowTerminal, pastWorker,
  LED_COLOR, TERMINAL_STATES, terminalState, leadState, lru, compactThread, withLive, isPending, isSettled,
} from "../core/view.js";
import { SKINS, inkOf, nativeTheme } from "../mods/spec01-kit/skins.js";
import { OUTLINE_BASE } from "../mods/spec01-panel/outline.js";
import { fake, reset } from "./loomr/stub/herdr.mjs";
import { byId, textOf } from "./loomr/stub/ui.mjs";
import { fakeCx } from "./loomr/fake-cx.mjs";
import { run } from "../cli/main.js";
import { NOWHERE, panelServe, realExec } from "./panel-serve.mjs";

const snap = (thread, status, extra = {}) => ({ thread, status, repo: "r", title: thread + " title", updated: "2026-12-07T00:00:00Z", events: 1, terminal: null, needs: [], needs_open: [], verified: String(status).startsWith("VERIFIED"), ...extra });
const ev = (id, role, kind, extra = {}) => ({ id, ts: "2026-12-07T00:00:00Z", role, kind, terminal: null, body: id + " body", evidence: null, assignee: null, ...extra });

test("待决 holds exactly the BLOCKED threads, 动态 lists newest first", () => {
  const threads = [snap("a", "OPEN"), snap("b", "BLOCKED:needs_input", { updated: "2026-12-07T02:00:00Z" }), snap("c", "BLOCKED:awaiting_approval"), snap("d", "LIVE:t1", { updated: "2026-12-07T01:00:00Z" })];
  assert.deepEqual(pendingOf(threads).map((t) => t.thread), ["b", "c"]);
  assert.deepEqual(streamOf(threads).map((t) => t.thread), ["b", "d", "a", "c"]);
  assert.deepEqual(["BLOCKED:x", "LIVE:t1", "VERIFIED:abc", "STALE", "OPEN"].map((s) => taskStatus(snap("x", s, { terminal_status: s === "LIVE:t1" ? "working" : null })).tone), ["blocked", "working", "done", "unverified", "unverified"]);
});

test("card text drops markdown syntax: headings, emphasis, code ticks, quotes, list marks, links", () => {
  const body = "## What to build\n先将 **`/Users/v/herdr`** 克隆到 __独立__ 目录\n\n### 验收\n- 跑 `bun test`\n> 引用 [文档](http://x)\n```sh\nls\n```";
  assert.equal(plain(body), "先将 /Users/v/herdr 克隆到 独立 目录 跑 bun test 引用 文档 ls");
  assert.equal(plain(null), "");
});

test("动态 is one timeline of posts across threads, newest first, each reply quoting its intent", () => {
  const at = (m) => `2026-12-07T00:0${m}:00Z`;
  const a = snap("A", "LIVE:t2", { title: "**做** A" });
  const b = snap("B", "OPEN", { title: "做 B" });
  const events = new Map([
    ["A", { events: [
      ev("a1", "orchestrator", "intent", { ts: at(0), title: "做 A", body: "## What to build\n细节" }),
      ev("a2", "orchestrator", "dispatch", { ts: at(1), terminal: "t1", body: "照票验收", assignee: { worker: "w", terminal: "t2" } }),
      ev("a3", "system", "progress", { ts: at(2), body: "retire: 收了 t2" }),
      ev("a4", "worker", "evidence", { ts: at(3), terminal: "t2", body: "", evidence: { cmd: "bun test", exit: 0, head: "abcdef123", summary: "**9 pass**" } }),
      ev("a5", "worker", "decision", { ts: at(4), terminal: "t2", body: "完成" }),
      ev("a6", "worker", "decision", { ts: at(5), terminal: "t2", body: "**完成**" }),
      ev("a7", "worker", "progress", { ts: at(6), body: "" }),
    ] }],
    ["B", { events: [ev("b1", "human", "reply", { ts: "2026-12-07T00:03:30Z", author: "local:user:victor", body: "选 B" })] }],
  ]);
  const posts = postsOf([a, b], events);
  assert.deepEqual(posts.map((p) => p.event.id), ["a5", "b1", "a4", "a2", "a1"]);
  assert.deepEqual(posts.map((p) => p.text), ["完成", "选 B", "", "→ w · 照票验收", "做 A · 细节"]);
  assert.deepEqual(posts.map((p) => p.quote?.title ?? null), ["做 A", "做 B", "做 A", "做 A", null]);
  assert.equal(posts[1].quote.thread, "B");
  assert.deepEqual(posts.map((p) => handleOf(p.event)), ["t2", "victor", "t2", "t1", "?"]);
  assert.equal(evidenceLine(posts[2].event.evidence), "⊢ $ bun test · exit 0 · @abcdef1 · 9 pass");
  assert.deepEqual(postsOf([a, b], events, 2).map((p) => p.event.id), ["a5", "b1"]);
  assert.deepEqual(postsOf([snap("C", "OPEN")], events), []);
});

test("foldHint points at the full body of a long event", () => {
  assert.equal(foldHint(ev("l", "worker", "evidence", { body_ref: { sha256: "s", bytes: 4096 } })), "⋯ +4096B · feed body l");
  assert.equal(foldHint(ev("s", "worker", "reply")), null);
});

test("search matches every word across title, body, terminal and evidence", () => {
  const t = snap("SPEC-1", "OPEN", { title: "Feed engine", terminal: "t23q" });
  const events = [ev("e", "worker", "evidence", { evidence: { cmd: "bun test", exit: 0, head: "abc1234", summary: "42 pass" } })];
  assert.equal(matches(t, events, ""), true);
  assert.equal(matches(t, events, "feed T23Q"), true);
  assert.equal(matches(t, events, "42 pass"), true);
  assert.equal(matches(t, events, "feed nope"), false);
});

test("a reply is one post that names the card on screen and its commit; it is told as sent to whoever the page told, else to the thread", async () => {
  const posts = [], post = (json) => async (body) => { posts.push(body); return { ok: true, json: { ok: true, ...json } }; };
  const card = snap("b", "BLOCKED:awaiting_approval", { terminal: "t9", blocked_event_id: "q1", blocked_head: "abc1234" });
  assert.deepEqual(await deliverReply(post({ sent: "t1", approved: false }), card, "  pick A  "), { ok: true, target: "t1", approved: false });
  assert.deepEqual(posts, [{ thread: "b", text: "pick A", expected_event_id: "q1", expected_head: "abc1234" }]);
  assert.deepEqual(await deliverReply(post({ sent: null }), card, "ok"), { ok: true, target: "b", approved: undefined }, "nobody was told: the worker's terminal is not claimed");
  assert.equal(await deliverReply(post({}), card, "   "), null);
  assert.equal(posts.length, 2);
  assert.deepEqual(await deliverReply(async () => ({ ok: false, stale: true, error: "approval stale: b asks nothing now, not q1" }), card, "go"),
    { ok: false, target: "t9", stale: true, note: "approval stale: b asks nothing now, not q1" });
  assert.deepEqual([{}, { approved: true }, { approved: false }].map(approvalNote), ["", " · approved", " · not an approval"]);
});

test("loadFeed is one view call a refresh, and keeps a thread's cached entry while its update stamp holds", async () => {
  const calls = [];
  let threads = [snap("a", "OPEN"), snap("b", "OPEN")];
  const feed = async (args) => {
    calls.push(args.join(" "));
    return { code: 0, stdout: JSON.stringify({ threads, events: Object.fromEntries(threads.map((t) => [t.thread, [ev(t.thread + calls.length, "worker", "progress")]])) }), stderr: "" };
  };
  const first = await loadFeed(feed);
  threads = [snap("a", "OPEN"), snap("b", "OPEN", { events: 2 })];
  calls.length = 0;
  const second = await loadFeed(feed, first.events, ["x", "y"]);
  assert.deepEqual(calls, ["view --json --threads x,y"]);
  assert.equal(second.events.get("a"), first.events.get("a"));
  assert.notEqual(second.events.get("b"), first.events.get("b"));
  assert.equal(second.events.get("b").stamp, "2026-12-07T00:00:00Z|2");
  await assert.rejects(loadFeed(async () => ({ code: 2, stdout: "", stderr: "feed: boom\n" })), /feed: boom/);
});

test("against the real feed CLI, loadFeed reads 20 pending threads and the expanded ones in one feed process, as ls plus a show each did", { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "spec01-view-"));
  const env = { FEED_FILE: join(dir, "feed.db"), FEED_LIVE: "", FEED_AUTHOR: "test", FEED_TERMINAL: "", LOOM_NO_NOTIFY: "1" };
  let clock = Date.now() - 3600e3;
  const feed = async (args) => {
    try { const r = await run(args, { env, stdin: () => "", now: (clock += 1000) }); return { code: r.code, stdout: r.out, stderr: "" }; }
    catch (e) { return { code: e.exit ?? 2, stdout: "", stderr: e.message }; }
  };
  let calls = 0;
  const counted = (args) => { calls++; return feed(args); };
  try {
    for (let i = 0; i < 46; i++) assert.equal((await feed(["post", "--repo", "r", "--title", "T" + i, "--thread", "T" + i])).code, 0);
    for (let i = 26; i < 46; i++) assert.equal((await feed(["reply", "T" + i, "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "q" + i])).code, 0);
    assert.equal((await feed(["withdraw", "T1"])).code, 0);
    const expanded = ["T0", "T2", "T1", "NOPE"];
    const got = await loadFeed(counted, new Map(), expanded);
    assert.equal(calls, 1);
    const ls = JSON.parse((await feed(["ls", "--json"])).stdout), want = streamOf(ls), seen = new Set(want.map((t) => t.thread));
    for (const t of ls) if (!t.retired && expanded.includes(t.thread) && !seen.has(t.thread)) want.push(t);
    const shows = [];
    for (const t of want) shows.push([t.thread, JSON.parse((await feed(["show", t.thread, "--json"])).stdout).events]);
    assert.deepEqual(got.threads, ls);
    assert.deepEqual([...got.events].map(([id, e]) => [id, e.events]), shows);
    assert.equal(pendingOf(got.threads).length, 20);
    assert.deepEqual(["T0", "T2", "T1", "NOPE"].map((id) => got.events.has(id)), [true, true, false, false]);
    assert.equal(got.events.size, 42);
    calls = 0;
    const warm = await loadFeed(counted, got.events, expanded);
    assert.equal(calls, 1);
    for (const [id, e] of warm.events) assert.equal(e, got.events.get(id));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("badge click focuses the pane showing the terminal, else the agent, else peeks", () => {
  const ctx = { agents: [{ address: "t2" }], panes: [{ terminal: "t1" }] };
  assert.deepEqual(["t1", "t2", "t3"].map((t) => focusCommand(t, ctx)), [
    ["pane.focus", { terminal: "t1" }], ["agent.focus", { terminal: "t2" }], ["terminal.peek", { terminal: "t3" }],
  ]);
});

test("project scope maps the active space to its repo: name, folder basename, or the only <space>-… repo", () => {
  const repos = ["nawaban", "nawaban-rex", "roubao", "herdr-spec01"];
  assert.equal(scopeRepo({ name: "roubao", folder: "/x/y" }, repos), "roubao");
  assert.equal(scopeRepo({ name: "~", folder: "/Users/victor/herdr-spec01" }, repos), "herdr-spec01");
  assert.equal(scopeRepo({ name: "Nawaban", folder: "" }, repos), "nawaban");
  assert.equal(scopeRepo({ name: "nawaban", folder: "" }, ["nawaban-rex"]), "nawaban-rex");
  assert.equal(scopeRepo({ name: "nawaban", folder: "" }, ["nawaban-rex", "nawaban-api"]), null);
  assert.equal(scopeRepo({ name: "~", folder: "/Users/victor" }, repos), null);
  assert.equal(scopeRepo({ name: "api", folder: "/a/api" }, repos), null);
  assert.equal(scopeRepo(undefined, repos), null);
  assert.equal(shownRepo("project", { name: "roubao", folder: "" }, repos), "roubao");
  assert.equal(shownRepo("project", { name: "~", folder: "" }, repos), null);
  assert.equal(shownRepo("all", { name: "roubao", folder: "" }, repos), null);
});

test("switching the active space re-scopes 待决 and 动态; 全部 shows every repo and counts blocked threads elsewhere", () => {
  const threads = [
    snap("n1", "BLOCKED:needs_input", { repo: "nawaban" }),
    snap("r1", "BLOCKED:awaiting_approval", { repo: "roubao" }),
    snap("r2", "LIVE:t5", { repo: "roubao", updated: "2026-12-07T03:00:00Z" }),
  ];
  const repos = [...new Set(threads.map((t) => t.repo))];
  const nawaban = shownRepo("project", { name: "nawaban", folder: "" }, repos);
  const roubao = shownRepo("project", { name: "roubao", folder: "" }, repos);
  assert.deepEqual(pendingOf(inScope(threads, nawaban)).map((t) => t.thread), ["n1"]);
  assert.deepEqual(pendingOf(inScope(threads, roubao)).map((t) => t.thread), ["r1"]);
  assert.deepEqual(streamOf(inScope(threads, roubao)).map((t) => t.thread), ["r2", "r1"]);
  assert.equal(offScopeBlocked(threads, roubao), 1);
  assert.equal(offScopeBlocked(threads, nawaban), 1);
  assert.equal(offScopeBlocked(threads, null), 0);
  assert.deepEqual(pendingOf(inScope(threads, null)).map((t) => t.thread), ["n1", "r1"]);
  assert.equal(inScope(threads, null).length, 3);
});

test("a blocked card's options are its answers, the recommended one marked", () => {
  const options = [{ label: "A", recommended: false }, { label: "B", recommended: true }], card = snap("b", "BLOCKED:needs_input", { blocked_options: options });
  assert.deepEqual(choicesOf(card), options);
  assert.deepEqual(choicesOf(snap("l", "BLOCKED:needs_input")), []);
  assert.deepEqual(choicesOf({ ...card, blocked_options: null }), []);
});

const H1 = "1".repeat(40), H2 = "2".repeat(40);
async function panelDesk(use) {
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-answer-")), file = join(dir, "loomr.db");
  const env = { FEED_FILE: file, FEED_LIVE: "", FEED_AUTHOR: "lead", FEED_TERMINAL: "", LOOM_NO_NOTIFY: "1" };
  const feed = async (args) => {
    try { const r = await run(args, { env, stdin: () => "" }); return { code: r.code, stdout: r.out, stderr: "" }; }
    catch (e) { return { code: e.exit ?? 2, stdout: "", stderr: e.message }; }
  };
  const ok = async (...args) => { const r = await feed(args); assert.equal(r.code, 0, r.stderr); };
  const ask = (id, head) => ok("reply", id, "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--head", head, "--option", "Approve", "--option", "Hold", "--recommend", "Approve", "Ship " + head.slice(0, 7) + "?");
  const said = async (id) => JSON.parse((await feed(["show", id, "--json"])).stdout).events.filter((e) => e.role === "human").map((e) => [e.kind, e.author, e.body]);
  const web = panelServe(file), wire = { base: NOWHERE, held: null };
  try {
    const { default: Panel } = await import(join(stageMod(new URL("../", import.meta.url).pathname, "spec01-panel", join(dir, "mod")), "main.js"));
    for (const id of ["ASK", "SHIP"]) await ok("post", "--repo", "r", "--title", id, "--thread", id);
    await ok("reply", "ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "A or B?");
    await ok("reply", "SHIP", "--kind", "evidence", "--cmd", "check", "--exit", "0", "--head", H1, "green");
    await ask("SHIP", H1);
    reset();
    fake.exec = async (cmd, args) => { if (cmd !== "curl") return feed(args); await wire.held; return realExec(cmd, args.map((a) => a.replace(OUTLINE_BASE, wire.base))); };
    const cx = { ...fakeCx(), stop_propagation() {} }, panel = new Panel(), last = () => cx.tasks.at(-1);
    panel.init({}, cx);
    const load = async () => { panel.dirty = true; panel.loading = false; panel.tick(cx); await last(); assert.equal(panel.error, null); };
    const card = (id) => panel.pendingCard(panel.threads.find((t) => t.thread === id), Date.now()), at = (id, part) => byId(card(id), part);
    const box = (id) => panel.inputs.get(id), type = (id, text) => { box(id).set_value(text); box(id)._h.change({}, cx); };
    const enter = async (id) => { box(id)._h.submit({}, cx); await last(); return box(id)?.value() ?? null; };
    const receipt = () => [panel.receipt.ok, panel.receipt.text], listed = () => { panel.tab = "pending"; return ["ASK", "SHIP"].filter((id) => byId(panel.body(Date.now(), panel.threads), "pending-" + id)); };
    await load();
    await use({ web, wire, ok, ask, said, cx, panel, last, load, card, at, box, type, enter, receipt, listed });
  } finally {
    web.stop();
    await rm(dir, { recursive: true, force: true });
  }
}

test("the panel reads by CLI and answers through loomr serve: once, as the human, about the card on screen; what did not land comes back with the reason", () => panelDesk(async ({ web, wire, ok, ask, said, cx, panel, last, load, card, at, box, type, receipt }) => {
  const send = async (id, text, meanwhile) => { type(id, text); box(id)._h.submit({}, cx); assert.equal(box(id).value(), ""); if (meanwhile) type(id, meanwhile); await last(); return box(id).value(); };
  const pick = (n) => at("SHIP", "opt-SHIP-" + n)._h.on_click({}, cx), confirm = async () => { at("SHIP", "confirm-SHIP")._h.on_click({}, cx); assert.equal(at("SHIP", "confirm-SHIP")._h.on_click, undefined); await last(); };
  assert.deepEqual(pendingOf(panel.threads).map((t) => t.thread).sort(), ["ASK", "SHIP"]);

  const down = "loomr serve is not reachable";
  assert.equal(await send("ASK", "B"), "B", "serve is down: the words are back in the box");
  assert.deepEqual(receipt(), [false, "Send failed → ASK · " + down]);
  assert.equal(await send("ASK", "B", "or C"), "or C", "never over what was typed since");
  pick(0);
  await confirm();
  assert.deepEqual([receipt(), at("SHIP", "opt-SHIP-0")._a.aria_selected], [[false, "Send failed → SHIP · " + down], true]);
  assert.deepEqual([await said("ASK"), await said("SHIP")], [[], []]);

  wire.base = web.base;
  assert.equal(await send("ASK", "B"), "");
  assert.deepEqual([receipt(), await said("ASK")], [[true, "Sent → ASK"], [["reply", "victor", "B"]]]);

  await ok("reply", "SHIP", "--kind", "evidence", "--cmd", "check", "--exit", "0", "--head", H2, "green again");
  await ask("SHIP", H2);
  await confirm();
  assert.match(panel.receipt.text, /^Send failed → SHIP · approval stale: SHIP now asks e\w+, not e\w+$/);
  assert.deepEqual(await said("SHIP"), [], "an answer to the question that was on screen is not an answer to the next one");
  await load();
  assert.match(textOf(card("SHIP")), /Ship 2222222\?/);
  assert.equal(at("SHIP", "opt-SHIP-0")._a.aria_selected, false, "the pick was for the old question");
  pick(0);
  await confirm();
  assert.deepEqual([receipt(), await said("SHIP")], [[true, "Sent → SHIP · approved"], [["reply", "victor", "Approve"]]]);
  await load();
  assert.deepEqual(pendingOf(panel.threads), []);
  assert.equal(panel.threads.find((t) => t.thread === "SHIP").approval.head, H2);

  await ask("SHIP", H1);
  await load();
  assert.equal(await send("SHIP", "Approve, once the docs are in"), "");
  assert.deepEqual(receipt(), [true, "Sent → SHIP · not an approval"], "the card is gone either way, so the receipt says which it was");
  await load();
  assert.deepEqual([pendingOf(panel.threads), panel.threads.find((t) => t.thread === "SHIP").approval], [[], null]);
}));

for (const echo of [false, true]) test("words typed under one question never answer the next: they stay, the reason is told, and Enter again answers the question then on screen; " + (echo ? "also" : "not only") + " when setting a box reports a change", () => panelDesk(async ({ web, wire, ask, said, cx, panel, load, box, type, enter, receipt }) => {
  wire.base = web.base;
  const set = box("SHIP").set_value, swapped = [false, "Not sent → SHIP · the question changed while you typed"];
  if (echo) box("SHIP").set_value = (v) => { set(v); box("SHIP")._h.change({}, cx); };
  const approval = () => panel.threads.find((t) => t.thread === "SHIP").approval?.head ?? null;
  type("SHIP", "App"); await ask("SHIP", H2); await load(); type("SHIP", "Approve");
  assert.deepEqual([await enter("SHIP"), receipt(), await said("SHIP")], ["Approve", swapped, []], "the panel has shown the new question already");
  assert.equal(await enter("SHIP"), "");
  await load();
  assert.deepEqual([(await said("SHIP")).length, approval()], [1, H2]);

  await ask("SHIP", H1); await load(); type("SHIP", "Approve"); await ask("SHIP", H2);
  assert.equal(await enter("SHIP"), "Approve", "only the server has seen the new question");
  assert.match(panel.receipt.text, /^Send failed → SHIP · approval stale: /);
  await load();
  assert.deepEqual([await enter("SHIP"), (await said("SHIP")).length], ["", 2], "told once is enough");

  await ask("SHIP", H1); await load(); type("SHIP", "Approve"); wire.base = NOWHERE;
  assert.equal(await enter("SHIP"), "Approve");
  await ask("SHIP", H2); wire.base = web.base; await load();
  assert.deepEqual([await enter("SHIP"), receipt(), (await said("SHIP")).length], ["Approve", swapped, 2], "words a dead serve gave back are still about the question they were sent for");
  type("SHIP", ""); type("SHIP", "Hold");
  assert.deepEqual([await enter("SHIP"), (await said("SHIP")).length], ["", 3], "an emptied box starts over");
}));

test("unsent words outlive their question: the thread stays in the Inbox, asking nothing, until they are sent or cleared", () => panelDesk(async ({ web, wire, ok, said, panel, last, load, card, box, type, enter, receipt, listed, cx }) => {
  wire.base = web.base;
  const close = () => ok("reply", "ASK", "--kind", "decision", "--role", "lead", "A");
  type("ASK", "B, because it is smaller");
  await close(); await load();
  assert.deepEqual([pendingOf(panel.threads).map((t) => t.thread), listed(), box("ASK").value()], [["SHIP"], ["ASK", "SHIP"], "B, because it is smaller"]);
  assert.match(textOf(card("ASK")), /No longer asking/);
  assert.deepEqual([byId(card("ASK"), "snz1-ASK"), Boolean(byId(card("SHIP"), "snz1-SHIP"))], [null, true]);
  assert.deepEqual([await enter("ASK"), receipt(), await said("ASK")], ["B, because it is smaller", [false, "Not sent → ASK · the question closed while you typed"], []]);
  assert.deepEqual([await enter("ASK"), receipt(), await said("ASK")], ["", [true, "Sent → ASK"], [["reply", "victor", "B, because it is smaller"]]]);
  await load();
  assert.deepEqual([listed(), panel.inputs.has("ASK")], [["SHIP"], false]);

  await ok("reply", "ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "And now?"); await load();
  let letGo;
  wire.held = new Promise((r) => (letGo = r));
  type("ASK", "still B"); box("ASK")._h.submit({}, cx);
  const sending = last();
  await close(); await load();
  assert.equal(panel.inputs.has("ASK"), false);
  letGo(); await sending;
  assert.deepEqual([box("ASK").value(), listed(), panel.receipt.ok], ["still B", ["ASK", "SHIP"], false], "refused after its box was gone");
  type("ASK", "");
  assert.deepEqual(listed(), ["SHIP"]);
  await load();
  assert.equal(panel.inputs.has("ASK"), false);
}));

test("words left from a closed question never answer one the panel has not read: loomr refuses them, they come back, and Enter answers it once it is on screen; a retired thread lets go of its box", () => panelDesk(async ({ web, wire, ok, said, panel, load, card, type, enter, receipt }) => {
  wire.base = web.base;
  type("ASK", "B, because it is smaller");
  await ok("reply", "ASK", "--kind", "decision", "--role", "lead", "A"); await load();
  assert.deepEqual([await enter("ASK"), receipt()], ["B, because it is smaller", [false, "Not sent → ASK · the question closed while you typed"]]);
  await ok("reply", "ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "And now?");
  assert.equal(await enter("ASK"), "B, because it is smaller");
  assert.match(panel.receipt.text, /^Send failed → ASK · reply stale: ASK now asks e\w+, and this was sent as if it asked nothing$/);
  assert.deepEqual([await said("ASK"), panel.dirty], [[], true]);
  await load();
  assert.match(textOf(card("ASK")), /And now\?/);
  assert.deepEqual([await enter("ASK"), receipt(), await said("ASK")], ["", [true, "Sent → ASK"], [["reply", "victor", "B, because it is smaller"]]]);

  type("SHIP", "Approve");
  await ok("withdraw", "SHIP", "obsolete"); await load();
  assert.deepEqual([panel.inputs.has("SHIP"), panel.about.has("SHIP")], [false, false]);
}));

test("pins: explicit beats inferred, newest first, one per url, at most 2", () => {
  const pin = (url, ts, explicit, thread = "k") => ({ url, label: url + " label", thread, ts, explicit });
  const list = [pin("http://a", "2026-12-07T03:00:00Z", false), pin("http://b", "2026-12-07T01:00:00Z", true), pin("http://c", "2026-12-07T02:00:00Z", true), pin("http://c", "2026-12-07T00:00:00Z", true, "old")];
  assert.deepEqual(pinArtifacts(list).map((a) => a.url), ["http://c", "http://b"]);
  assert.equal(pinArtifacts(list)[0].thread, "k");
  assert.deepEqual(pinArtifacts(list, 5).map((a) => a.url), ["http://c", "http://b", "http://a"]);
  assert.deepEqual(pinArtifacts([]), []);
});

test("hrefOf lets only http(s) through; openTarget opens http(s), absolute and ~/ paths and nothing else", () => {
  for (const ok of ["http://100.110.54.23:8765/", "HTTPS://example.com/a?b=1#c"]) assert.equal(hrefOf(ok), ok);
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<script>", "vbscript:x", "//evil.example", "~/a.html", "/tmp/a.html", "http://a b", "", null, undefined]) assert.equal(hrefOf(bad), null, String(bad));
  assert.equal(openTarget("https://x.example/", "/Users/v"), "https://x.example/");
  assert.equal(openTarget("~/商务中心/play-ui/index.html", "/Users/v"), "/Users/v/商务中心/play-ui/index.html");
  assert.equal(openTarget("/tmp/a.html", "/Users/v"), "/tmp/a.html");
  for (const bad of ["javascript:alert(1)", "relative/a.html", "-a", "~user/x", ""]) assert.equal(openTarget(bad, "/Users/v"), null, bad);
});

test("smart scope: a space opens on its project whatever state its threads are in, else All (null)", () => {
  const threads = [
    snap("R1", "LIVE:t1", { repo: "roubao" }), snap("R2", "BLOCKED:needs_input", { repo: "roubao" }),
    snap("L1", "OPEN", { repo: "loomr" }), snap("L2", "BLOCKED:awaiting_approval", { repo: "loomr" }),
    snap("N1", "VERIFIED:abc", { repo: "nawaban" }), snap("N2", "OPEN", { repo: "nawaban", retired: { event: "e", ts: "t", successor: null } }),
  ];
  assert.deepEqual(threadRepos(threads), ["loomr", "nawaban", "roubao"]);
  assert.equal(defaultScope({ name: "roubao", folder: "/x/roubao" }, threads), "roubao");
  assert.equal(defaultScope({ name: "nawaban", folder: "/Users/v/nawaban" }, threads), "nawaban", "only verified and retired threads: still its own project");
  assert.equal(defaultScope({ name: "~", folder: "/Users/v" }, threads), null);
  assert.equal(defaultScope(undefined, threads), null);
  assert.equal(defaultScope({ name: "roubao" }, []), null, "nothing loaded → 全部");
  assert.equal(defaultScope({ name: "nawaban" }, [snap("X", "OPEN", { repo: "nawaban-rex" })]), "nawaban-rex");
  assert.deepEqual(scopeChips(threads), [
    { repo: null, label: "All", blocked: 2 }, { repo: "loomr", label: "loomr", blocked: 1 }, { repo: "nawaban", label: "nawaban", blocked: 0 }, { repo: "roubao", label: "roubao", blocked: 1 }]);
  assert.deepEqual(scopeChips(threads, "nawaban").map((c) => c.label), ["All", "loomr", "nawaban", "roubao"], "listed once, in its place");
  assert.deepEqual(scopeChips(threads, "gone").map((c) => c.label), ["All", "gone", "loomr", "nawaban", "roubao"]);
  assert.deepEqual(scopeChips([]), [{ repo: null, label: "All", blocked: 0 }]);
});

test("a status line is a 3 s toast: shown before it expires, gone after, never stuck", () => {
  assert.equal(RECEIPT_MS, 3000);
  const r = receiptOf(true, "Sent → ROUBAO-EMBED-GPU", 1000);
  assert.deepEqual(r, { ok: true, text: "Sent → ROUBAO-EMBED-GPU", until: 4000 });
  assert.equal(liveReceipt(r, 1000), r);
  assert.equal(liveReceipt(r, 3999), r);
  assert.equal(liveReceipt(r, 4000), null);
  assert.equal(liveReceipt(r, 60_000), null);
  assert.equal(liveReceipt(null, 0), null);
  assert.ok(receiptOf(false, "x", Date.now()).until - Date.now() <= RECEIPT_MS);
});

test("panel copy is plain English: sentence case, no shouting tags, no Chinese UI strings left", () => {
  assert.deepEqual([blockedTag("awaiting_approval"), blockedTag("needs_input"), blockedTag(null)], ["Approval", "Needs input", "Needs input"]);
  const main = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const pure = readFileSync(new URL("../core/view.js", import.meta.url), "utf8");
  for (const s of ["NO POSTS MATCH", "NO PENDING DECISIONS", "THR ·", "SENT →", "LOADING FEED", "toUpperCase"]) assert.ok(!main.includes(s), s);
  for (const [f, src] of [["main.js", main], ["panel.js", pure]]) assert.doesNotMatch(src, /[\u4e00-\u9fff]/, f + " has no Chinese copy");
});

test("on Flockbook's themes the clean skin takes the theme's own colors; our own layouts keep their fixed skins", () => {
  const flock = { theme: { light: "flockbook-light", dark: "flockbook" } };
  const light = { background: "#ffffff", canvas: "#fafafa", chrome: "#ffffff", raised: "#f4f4f4", hover: "#efefef", selected: "#e9e9e9",
    border: "#d6d6d6", foreground: "#111111", muted: "#6b6b6b", dim: "#a3a3a3", accent: "#111111", working: "#6b6b6b", done: "#111111", blocked: "#111111" };
  const dark = { ...light, background: "#202020", chrome: "#1c1c1c", foreground: "#ededed", accent: "#ededed", border: "#363636" };
  assert.equal(nativeTheme(flock), true);
  for (const tree of [{ theme: "spec01" }, { theme: "glass" }, { theme: { light: "linear-light", dark: "linear-dark" } }, null, {}]) assert.equal(nativeTheme(tree), false);
  const L = inkOf(flock, "linear-light", light);
  assert.deepEqual(Object.keys(L).sort(), Object.keys(SKINS.spec01).sort(), "same token names as every skin");
  assert.deepEqual([L.surface, L.chrome, L.hair, L.hover, L.well, L.foreground, L.muted, L.accent, L.blocked, L.clean],
    ["#ffffff", "#ffffff", "#d6d6d6", "#efefef", "#e9e9e9", "#111111", "#6b6b6b", "#111111", "#111111", true]);
  assert.equal(L.accentForeground, "#ffffff", "no accent_foreground → paper on ink");
  const D = inkOf(flock, "linear-light", dark);
  assert.deepEqual([D.surface, D.foreground, D.hair, D.accentForeground, D.radius], ["#202020", "#ededed", "#363636", "#202020", 6]);
  assert.equal(inkOf({ theme: { light: "linear-light", dark: "linear-dark" } }, "linear-light", light), SKINS["linear-light"]);
  assert.equal(inkOf({ theme: "spec01" }, "spec01", dark), SKINS.spec01);
  assert.equal(inkOf({ theme: "glass" }, undefined, light), SKINS.glass);
  assert.equal(inkOf(flock, "linear-light", null), SKINS["linear-light"]);
});

test("Spec01Panel: fields assigned on this never shadow a class method (this.tab vs tab() regression)", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const methods = new Set([...src.matchAll(/^  (?:async |static )?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)].map((m) => m[1]));
  const init = src.match(/^  init\s*\([^)]*\)\s*\{([\s\S]*?)^  \}/m)?.[1] ?? "";
  const fields = [...init.matchAll(/this\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map((m) => m[1]);
  assert.ok(fields.length > 0 && methods.has("init"), "parser found init fields and methods");
  assert.deepEqual(fields.filter((x) => methods.has(x)), []);
});

test("the scope button is a menu button: every click opens or closes the drawer, and only a chip changes the scope", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const toggle = new Function("cx", /^  toggleScope\(cx\) \{(.*)\}$/m.exec(src)[1]);
  for (const repo of [null, "roubao"]) {
    const view = { repo, scopeOpen: false }; let drawn = 0;
    const cx = { notify() { drawn++; } };
    toggle.call(view, cx); assert.deepEqual([view.repo, view.scopeOpen, drawn], [repo, true, 1]);
    toggle.call(view, cx); assert.deepEqual([view.repo, view.scopeOpen, drawn], [repo, false, 2]);
  }
  const control = src.match(/^  scopeControl\(\) \{([\s\S]*?)^  \}/m)[1];
  assert.equal(control.match(/on_click/g).length, 1, "one button, arrow included");
  assert.match(control, /id\("scope-toggle"\).*[\s\S]*on_click\(\(_e, cx\) => this\.toggleScope\(cx\)\)/);
  assert.doesNotMatch(src, /nextScope|lastRepo|switchScope/);
});

test("the Lead is called Lead: bylines, names and tags, with no ORCH left in the panel MOD or the kernel it shares", () => {
  assert.equal(postByline(ev("1", "worker", "progress", { terminal: "t2ky" })), "t2ky");
  assert.equal(postByline(ev("2", "orchestrator", "reply", { terminal: "t1fh" })), "Lead t1fh");
  assert.equal(postByline(ev("3", "orchestrator", "intent")), "Lead");
  assert.equal(postByline(ev("4", "human", "reply", { author: "local:user:victor" })), "You");
  assert.equal(postByline(ev("5", "system", "progress")), "System");
  assert.deepEqual([ROLE_NAME.orchestrator, ROLE_TAG.orchestrator], ["Lead", "LEAD"]);
  for (const dir of ["mods/spec01-panel", "core"]) for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((x) => x.endsWith(".js"))) {
    const src = readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /["'`> ]ORCH\b|["'`]Orch\b|\bOrch mode\b/, `${dir}/${f}`);
  }
});

test("minimal clean panel regressions: no half-line body clip, no avatar/quote box, self-sizing choices, open+copy artifacts", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const block = (name) => src.match(new RegExp(`^  ${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)^  \\}`, "m"))?.[1] ?? "";
  assert.doesNotMatch(src, /\.max_h\([^)]*\)\.overflow_hidden\(\)/);
  const cleanTaskCard = block("cleanTaskCard");
  assert.ok(cleanTaskCard.length > 0, "cleanTaskCard method exists");
  assert.ok(!cleanTaskCard.includes("this.avatar("), "cleanTaskCard has no avatar");
  assert.ok(!cleanTaskCard.includes("this.quote("), "cleanTaskCard has no nested quote box");
  const cleanTab = block("cleanTab");
  assert.ok(cleanTab.length > 0, "cleanTab method exists");
  assert.ok(!cleanTab.includes("rounded_full()"), "cleanTab has no alert dot");
  assert.doesNotMatch(src, /cleanTab\("pending",\s*`待决 \(/);
  const choices = block("choices");
  assert.ok(choices.includes("min_h(") && choices.includes("whitespace_normal()"));
  assert.ok(!choices.includes(".h(clean ? 30") && !choices.includes(".truncate()"));
  assert.doesNotMatch(src, /okr/i);
});

test("Flockbook-native calmText, summaryOf and fullPostText: quiet summaries with zero path noise and clean boundaries", () => {
  assert.equal(SUMMARY_CHARS, 130);
  const sample = "设计稿 ?skin=plum：播放页二改（#2771 已合）、标签统一成一种小标签 kit.tag（16 处，#2778 合并中）、全 App 墨紫夜底 + 玫红 #ff3d8e 主色 + 错误色改 #FF7A45（对比度全过 4.5:1）。截图：/private/tmp/claude-501/s/040143925104/scratchpad/shots/{tags-combo,tag-pages,skin-6pages}.png。定了以后 apps/web 跟进，跟上后设计稿默认切新外观。";
  assert.ok(!calmText(sample).includes("/private/tmp/claude-501"));
  assert.ok(calmText(sample).includes("{tags-combo,tag-pages,skin-6pages}.png"));
  assert.ok(calmText(sample).includes("apps/web"));
  assert.equal(calmText("按 deploy/docs/official-site.md 发布到 https://roubao.ai/v2/preview/index.html，选 A/B/C，墨紫夜/玫红，2/3，10/12/2026，看 ~/商务中心/play-ui/v2/index.html。"),
    "按 official-site.md 发布到 https://roubao.ai/v2/preview/index.html，选 A/B/C，墨紫夜/玫红，2/3，10/12/2026，看 index.html。");
  assert.equal(calmText("见 /Users/victor/repo/mods/main.js."), "见 main.js.");
  assert.equal(calmText("目录 /Users/victor/repo/docs/"), "目录 docs/");
  assert.equal(calmText("file:///Users/victor/a/b/c.png"), "file:///Users/victor/a/b/c.png");
  assert.equal(calmText(null), "");

  const sum = summaryOf(sample);
  assert.equal(sum.clipped, true);
  assert.ok([...sum.text].length <= SUMMARY_CHARS, `summary length ${[...sum.text].length}`);
  assert.ok(sum.text.endsWith("（对比度全过 4.5:1）。"), sum.text);
  assert.equal(sum.full, plain(sample));

  const short = summaryOf("请确认今天是否上线 roubao.ai 官网。");
  assert.deepEqual(short, { text: "请确认今天是否上线 roubao.ai 官网。", full: "请确认今天是否上线 roubao.ai 官网。", clipped: false });

  const withPath = summaryOf("看 /private/tmp/claude-501/s/out/shot.png");
  assert.equal(withPath.text, "看 shot.png");
  assert.equal(withPath.full, "看 /private/tmp/claude-501/s/out/shot.png");
  assert.equal(withPath.clipped, true);

  const longBody = "这是一段很长的进展说明。".repeat(30);
  const full = fullPostText(ev("e", "worker", "progress", { body: longBody }));
  assert.equal(full.length, longBody.length);
  assert.ok(summaryOf(full).clipped && [...summaryOf(full).text].length <= SUMMARY_CHARS);
});

test("Flockbook-native geometry regressions: 56px borderless bar, capsule tabs, borderless rounded choices/inputs, INK.chrome symmetry", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const block = (name) => src.match(new RegExp(`^  ${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)^  \\}`, "m"))?.[1] ?? "";
  assert.match(src, /const BAR_H = 56;/);
  const render = block("render");
  const cleanHead = render.match(/const head = clean\s*\?([\s\S]*?):\s*h_flex/)?.[1] ?? "";
  assert.ok(cleanHead.includes(".h(BAR_H)") && cleanHead.includes(".bg(INK.chrome)"), "clean head uses 56px + INK.chrome");
  assert.ok(!cleanHead.includes(".border_b("), "clean head has no bottom border");
  const cleanTab = block("cleanTab");
  assert.ok(cleanTab.includes(".rounded(14)") && cleanTab.includes(".bg(INK.well)") && cleanTab.includes(".bg(INK.hover)"));
  assert.ok(!cleanTab.includes(".border_b("), "cleanTab has no 2px bottom underline");
  const choices = block("choices");
  const cleanChoices = choices.slice(choices.indexOf("const fill = softFill()"));
  assert.ok(cleanChoices.includes(".rounded(12)") && cleanChoices.includes("INK.well") && cleanChoices.includes("INK.hover"));
  assert.ok(!cleanChoices.includes("border_color(rec ?"), "clean choices drop solid dark borders");
  const replyBox = block("cleanReplyBox");
  assert.ok(replyBox.includes(".rounded(14)") && replyBox.includes(".bg(softFill())"));
  const body = block("body");
  assert.ok(body.includes(".h(34).pl(14).pr(7).gap(8).items_center().rounded(17).bg(softFill())"), "clean search box is a 34px pill on softFill");
  assert.ok(body.includes('.id("search-clear").size(20).rounded(10)'), "its round × keeps 7px to the cap on every side");
  const bodyText = block("cleanBodyText");
  assert.ok(bodyText.includes("summaryOf(") && bodyText.includes('"Show more"') && bodyText.includes('"Show less"'));
  assert.ok(block("pendingCard").includes("this.cleanBodyText("));
  assert.ok(block("cleanTaskCard").includes("this.cleanBodyText("));
  assert.ok(render.includes(".bg(INK.chrome)"), "root uses INK.chrome");
  assert.ok(body.includes(".bg(INK.chrome)"), "pending/stream body uses INK.chrome");
  assert.ok(block("scopeDrawer").includes(".bg(INK.chrome)"), "scopeDrawer uses INK.chrome");
});

test("a decision is two steps on every skin: nothing picked at first, a pick sends nothing, Confirm sends the last pick", async () => {
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-pick-"));
  try {
    const root = new URL("../", import.meta.url).pathname;
    stageMod(root, "spec01-panel", dir);
    const { default: Panel } = await import(join(dir, "main.js"));
    const { INK } = await import(join(dir, "kit/tokens.js"));
    for (const name of Object.keys(SKINS)) {
      reset();
      const sent = [];
      fake.exec = (cmd, args) => {
        if (cmd !== "curl") return { code: 0, stdout: args[0] === "ls" ? "[]" : "", stderr: "" };
        sent.push(JSON.parse(args[args.indexOf("--data-binary") + 1]).text);
        return { code: 0, stdout: '{"ok":true,"thread":"T","sent":null}\n200', stderr: "" };
      };
      Object.assign(INK, SKINS[name]);
      const cx = { ...fakeCx(), stop_propagation() {} }, panel = new Panel();
      panel.init({}, cx);
      await cx.settle();
      const t = snap("T", "BLOCKED:awaiting_approval", { blocked_kind: "awaiting_approval", blocked_at: "1", blocked_options: [{ label: "A", recommended: false }, { label: "B", recommended: true }] });
      panel.threads = [t]; panel.syncInputs();
      const at = (id) => byId(panel.pendingCard(t, Date.now()), id), click = (id) => at(id)._h.on_click({}, cx);
      const state = () => [at("opt-T-0")._a.aria_selected, at("opt-T-1")._a.aria_selected, Boolean(at("confirm-T")._h.on_click)];
      assert.equal(at("choices-T")._a.role, "radio_group");
      assert.equal(at("opt-T-1")._a.role, "radio_button");
      assert.match(textOf(at("opt-T-1")), /B.*Recommended/);
      assert.equal(textOf(at("confirm-T")), "Confirm");
      assert.deepEqual(state(), [false, false, false], name + ": the recommended option is not picked for the reader");
      const muted = at("confirm-T")._a.bg;
      click("opt-T-1");
      assert.deepEqual(state(), [false, true, true]);
      assert.notEqual(at("confirm-T")._a.bg, muted, name + ": Confirm looks different once it is open");
      assert.notEqual(at("confirm-T")._a.bg, at("confirm-T")._a.text_color);
      click("opt-T-1");
      assert.deepEqual(state(), [false, true, true], "a second click keeps the pick");
      click("opt-T-0");
      assert.deepEqual(state(), [true, false, true], "another option takes the pick");
      await cx.settle();
      assert.deepEqual(sent, [], name + ": a pick alone sends nothing");
      click("confirm-T");
      assert.deepEqual(state(), [false, false, false], "Confirm clears the pick");
      await cx.settle();
      assert.deepEqual(sent, ["A"]);
      panel.threads = [t];
      click("opt-T-1");
      t.blocked_at = "2";
      assert.deepEqual(state(), [false, false, false], "a new question starts unpicked");
      click("opt-T-1");
      panel.threads = []; panel.syncInputs();
      assert.equal(panel.picks.size, 0);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const herdrApp = Bun.which("herdr-app");
async function appChecks(dirs) {
  const results = [], left = dirs.entries();
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (const [i, dir] of left) {
      const p = Bun.spawn([herdrApp, "check", dir], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const [out, err, exitCode] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      results[i] = { exitCode, text: out + err };
    }
  }));
  return results;
}
test("herdr-app check materializes spec01-panel across clean/dark/light/spec01 skins and pending, stream tabs", { skip: !herdrApp && "no herdr-app", timeout: 60_000 }, async () => {
  const root = new URL("../", import.meta.url).pathname;
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-check-"));
  try {
    const panelDir = join(dir, "spec01-panel");
    stageMod(root, "spec01-panel", panelDir);
    const harnessDir = join(dir, "harness");
    cpSync(panelDir, join(harnessDir, "panel"), { recursive: true });
    writeFileSync(join(harnessDir, "main.js"), `
import { View } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import Spec01Panel from "./panel/main.js";
import { INK } from "./panel/kit/tokens.js";
import { SKINS, inkOf } from "./panel/kit/skins.js";
import { skin, view } from "./skin.js";
const flock = { theme: { light: "flockbook-light", dark: "flockbook" } };
const fbLight = { background: "#ffffff", canvas: "#fafafa", chrome: "#ffffff", raised: "#f4f4f4", hover: "#efefef", selected: "#e9e9e9", border: "#d6d6d6", foreground: "#111111", muted: "#6b6b6b", dim: "#a3a3a3", accent: "#111111", working: "#6b6b6b", done: "#111111", blocked: "#111111" };
const fbDark = { background: "#202020", canvas: "#202020", chrome: "#1c1c1c", raised: "#262626", hover: "#2e2e2e", selected: "#383838", border: "#363636", foreground: "#ededed", muted: "#9a9a9a", dim: "#707070", accent: "#ededed", working: "#9a9a9a", done: "#ededed", blocked: "#ededed" };
const nowMs = Date.now(), now = new Date(nowMs).toISOString();
const ago = (h) => new Date(nowMs - h * 3600e3).toISOString();
const longReason = "设计稿 ?skin=plum：播放页二改（#2771 已合）、标签统一成一种小标签 kit.tag（16 处，#2778 合并中）、全 App 墨紫夜底 + 玫红 #ff3d8e 主色 + 错误色改 #FF7A45（对比度全过 4.5:1）。截图：/private/tmp/claude-501/s/040143925104/scratchpad/shots/{tags-combo,tag-pages,skin-6pages}.png。定了以后 apps/web 跟进，跟上后设计稿默认切新外观。";
const threads = [
  { thread: "P1", status: "BLOCKED:awaiting_approval", repo: "roubao", title: "待决长标题测试", updated: now, events: 2, terminal: "t2j7", worker: "w", blocked_kind: "awaiting_approval", blocked_reason: longReason, blocked_options: [{ label: "选项一长文案自动换行验证", recommended: true }, { label: "选项二", recommended: false }], needs: [], needs_open: [], children: [], parent_thread: "O1", verified: false, retired: null, artifacts: [] },
  { thread: "P2", status: "BLOCKED:needs_input", repo: "roubao", title: "第二张待决卡验证分隔线与展开态", updated: now, events: 2, terminal: "t2jq", worker: "w2", blocked_kind: "needs_input", blocked_reason: longReason, blocked_options: [{ label: "确认", recommended: true }], needs: [], needs_open: [], children: [], parent_thread: "O1", verified: false, retired: null, artifacts: [] },
  { thread: "P3", status: "BLOCKED:needs_input", repo: "roubao", title: "已延后项验证", updated: now, events: 1, terminal: "t2jz", worker: "w3", blocked_kind: "needs_input", blocked_reason: "明天再看", blocked_options: [], needs: [], needs_open: [], children: [], parent_thread: null, verified: false, retired: null, artifacts: [] },
  { thread: "O1", status: "OPEN", repo: "roubao", title: "官网上线", updated: now, events: 2, terminal: null, needs: [], needs_open: [], children: ["K2"], parent_thread: null, verified: false, retired: null, artifacts: [{ url: "https://roubao.ai/preview", label: "原型", thread: "O1", ts: now, explicit: true }] },
  { thread: "O2", status: "OPEN", repo: "roubao", title: "播放页优化", updated: ago(36), events: 2, terminal: null, needs: [], needs_open: [], children: [], parent_thread: null, verified: false, retired: null, artifacts: [] },
  { thread: "K2", status: "LIVE:t2ky", repo: "roubao", title: "向量优化", updated: now, events: 3, terminal: "t2ky", terminal_status: "working", needs: [], needs_open: [], children: [], parent_thread: "O1", verified: false, retired: null, artifacts: [] },
  { thread: "K3", status: "LIVE:t2kz", repo: "roubao", title: "卡在终端权限确认框的 worker", updated: now, events: 1, terminal: "t2kz", terminal_status: "blocked", needs: [], needs_open: [], children: [], parent_thread: "O1", verified: false, retired: null, artifacts: [] },
  { thread: "LONG", status: "VERIFIED:abcdef1", repo: "roubao", title: "130 条历史分批展开验证", updated: now, events: 130, terminal: "t21y", needs: [], needs_open: [], children: [], parent_thread: null, verified: true, retired: null, artifacts: [] },
  { thread: "OLDV", status: "VERIFIED:1122334", repo: "roubao", title: "三天前更早成果验证", updated: ago(72), events: 1, terminal: null, needs: [], needs_open: [], children: [], parent_thread: null, verified: true, retired: null, artifacts: [] },
];
const longEvents = Array.from({ length: 130 }, (_, i) => ({
  id: "le" + i, ts: now, role: i === 0 ? "orchestrator" : "worker", kind: i === 0 ? "intent" : i === 129 ? "evidence" : "progress", terminal: "t21y",
  body: i === 2 ? "历史关键词 Safari 黑屏修复" : "阶段进展 " + i,
  evidence: i === 129 ? { cmd: "bun test", exit: 0, head: "abcdef12", summary: "188 pass", url: "https://roubao.ai/preview/star" } : null,
}));
const events = new Map([
  ["K2", { stamp: "s", events: [
    { id: "e1", ts: now, role: "worker", kind: "progress", terminal: "t2ky", body: longReason },
    { id: "e2", ts: now, role: "worker", kind: "evidence", terminal: "t2ky", body: "证据", evidence: { cmd: "bun test", exit: 0, head: "abcdef12", summary: "183 pass", url: "https://roubao.ai/check" } },
    { id: "e3", ts: now, role: "orchestrator", kind: "reply", terminal: "t1fh", body: "继续" },
  ] }],
  ["O2", { stamp: "o2", events: [
    { id: "o2a", ts: ago(40), role: "orchestrator", kind: "intent", title: "播放页优化", body: "优化首屏播放体验" },
    { id: "o2b", ts: ago(36), role: "worker", kind: "progress", terminal: "t9", body: "等设计稿终版" },
  ] }],
  ["LONG", { stamp: "l", events: longEvents }],
]);
export default class Harness extends View {
  init(props, cx) {
    this.panel = new Spec01Panel();
    this.panel.init(props, cx);
    this.panel.loaded = true;
    this.panel.threads = threads;
    this.panel.events = events;
    this.panel.repo = "roubao";
    this.panel.snoozed = { P3: nowMs + 86400e3 };
    this.panel.openSections.add("stalled");
    this.panel.openSections.add("snoozed");
    this.panel.openSections.add("archived");
    this.panel.confirmWithdraw = "O2";
    this.panel.expanded.add("K2");
    this.panel.expanded.add("LONG");
    this.panel.unfolded.add("LONG");
    this.panel.unfolded.add("O2");
    this.panel.fullBodies.add("p:P2");
    this.panel.fullBodies.add("s:K2:e3");
    this.panel.reply = "K2";
    this.panel.syncInputs();
    this.panel.input("O2").set_value("Words that were not sent before the question closed");
    this.panel.picks.set("P1", { at: undefined, label: threads[0].blocked_options[0].label });
  }
  render() {
    const out = v_flex();
    const chips = [{ repo: null, label: "All", blocked: 2 }, { repo: "roubao", label: "roubao", blocked: 2 }, { repo: "loomr", label: "loomr", blocked: 0 }];
    for (const s of [inkOf(flock, "linear-light", fbLight), inkOf(flock, "linear-light", fbDark), SKINS["linear-light"], SKINS["linear-dark"], SKINS.spec01].slice(skin, skin + 1)) {
      Object.assign(INK, s);
      if (INK.clean) out.child(h_flex().h(56).bg(INK.chrome).child(this.panel.cleanTab("pending", "待决", 2, true)).child(this.panel.cleanTab("stream", "交付物")).child(this.panel.scopeControl("roubao", chips))).child(this.panel.scopeDrawer(chips));
      this.panel.tab = view === 0 ? "pending" : "stream";
      if (view === 2) this.panel.search.set_value("Safari 黑屏");
      out.child(this.panel.body(nowMs, threads));
      this.panel.search.set_value("");
    }
    return out;
  }
}
`);
    const looks = [0, 1, 2, 3, 4].flatMap((skin) => [0, 1, 2].map((view) => ({ skin, view, at: join(dir, "skin" + skin + "-view" + view) })));
    for (const { skin, view, at } of looks) {
      cpSync(harnessDir, at, { recursive: true });
      writeFileSync(join(at, "skin.js"), "export const skin = " + skin + ";\nexport const view = " + view + ";\n");
    }
    const [direct, ...full] = await appChecks([panelDir, ...looks.map((l) => l.at)]);
    assert.equal(direct.exitCode, 0, direct.text);
    assert.equal(full.length, 15);
    for (const [i, { skin, view }] of looks.entries()) assert.equal(full[i].exitCode, 0, "skin " + skin + " view " + view + ": " + full[i].text);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("动态 perf: 1500 events cached + paged at 25; init() fields never shadow class methods", () => {
  const threads = Array.from({ length: 100 }, (_, i) => snap("t" + i, "OPEN", { events: 15 }));
  const events = new Map(threads.map((t) => [t.thread, { events: Array.from({ length: 15 }, (_, j) => ev(t.thread + "e" + j, "worker", "progress")) }]));
  const cards = streamCards(threads, events);
  assert.equal(cards.length, 100);
  assert.equal(cards.slice(0, 25).length, 25);
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const init = src.slice(src.indexOf("  init("), src.indexOf("\n  }\n", src.indexOf("  init(")));
  const fields = [...init.matchAll(/this\.(\w+) =/g)].map((m) => m[1]);
  const methods = [...src.matchAll(/^  (\w+)\(.*\) \{$/gm)].map((m) => m[1]);
  assert.deepEqual(fields.filter((x) => methods.includes(x)), []);
  assert.ok(fields.includes("dataRev") && fields.includes("streamCache") && fields.includes("streamLimit") && fields.includes("historyLimits"));
});

test("动态 one-task-one-card: active threads newest-first, no retired, latest non-noise event, works for Map and Object", () => {
  const at = (m) => `2026-12-07T00:${String(m).padStart(2, "0")}:00Z`;
  const noisy = snap("T-NOISY", "LIVE:t21y", { title: "前十明星候选页", updated: at(5), events: 126, terminal: "t21y" });
  const fresh = snap("T-FRESH", "BLOCKED:awaiting_approval", { title: "最新待决任务", updated: at(10), events: 2, terminal: "t22a", blocked_reason: "请拍板" });
  const done = snap("T-DONE", "VERIFIED:abc1234", { title: "已完成任务", updated: at(3), events: 1 });
  const retired = snap("T-GONE", "WITHDRAWN", { title: "已撤回", updated: at(59), retired: { event: "w", ts: at(59), successor: null } });
  const noisyEvents = [
    ev("n0", "orchestrator", "intent", { ts: at(0), title: "前十明星候选页", body: "需求说明" }),
    ...Array.from({ length: 122 }, (_, i) => ev("np" + i, "worker", "progress", { ts: at(1), terminal: "t21y", body: "中间步骤 " + i })),
    ev("n-ev", "worker", "evidence", { ts: at(4), terminal: "t21y", body: "前十明星候选页做完了", evidence: { cmd: "bun test", exit: 0, head: "abcdef12", summary: "全绿", url: "https://roubao.ai/stars" } }),
    ev("n-sys", "system", "progress", { ts: at(5), body: "retire: 收了 t21y" }),
    ev("n-empty", "worker", "progress", { ts: at(5), body: "   " }),
  ];
  const mapEvents = new Map([
    ["T-NOISY", { events: noisyEvents }],
    ["T-FRESH", { events: [ev("f0", "orchestrator", "intent", { ts: at(8), title: "最新待决任务", body: "" }), ev("f1", "worker", "blocked", { ts: at(10), terminal: "t22a", body: "请拍板" })] }],
    ["T-DONE", { events: [ev("d0", "orchestrator", "intent", { ts: at(3), title: "已完成任务", body: "" })] }],
  ]);
  const objEvents = Object.fromEntries([...mapEvents.entries()].map(([k, v]) => [k, v.events]));

  const fromMap = streamCards([noisy, fresh, done, retired], mapEvents);
  const fromObj = streamCards([noisy, fresh, done, retired], objEvents);
  assert.deepEqual(fromMap.map((c) => c.thread.thread), ["T-FRESH", "T-NOISY", "T-DONE"]);
  assert.deepEqual(fromObj.map((c) => c.thread.thread), ["T-FRESH", "T-NOISY", "T-DONE"]);
  assert.equal(fromMap[1].event.id, "n-ev");
  assert.equal(fromMap[1].count, 126);
  assert.equal(fromMap[1].matchedHistory, false);
  assert.equal(fromMap[2].event.id, "d0");
  assert.equal(eventBodyText(fromMap[2].event), "");
  assert.equal(isNoiseEvent(noisyEvents.at(-1)), true);
  assert.equal(isNoiseEvent(noisyEvents.at(-2)), true);
  assert.equal(latestEventOf(noisyEvents).id, "n-ev");
  assert.deepEqual(["LIVE:t1", "BLOCKED:needs_input", "VERIFIED:abc", "STALE", "OPEN"].map((s) => taskStatus(snap("x", s)).label), ["Unverified", "Blocked", "Verified", "Unverified", "Unverified"]);
  assert.equal(taskStatus(snap("x", "LIVE:t1", { terminal_status: "working" })).label, "Live");
  assert.equal(evidenceUrl({ url: "https://a.example/1", summary: "see https://b.example" }), "https://a.example/1");
  assert.equal(evidenceUrl({ summary: "预览 https://b.example/x." }), "https://b.example/x");
  assert.equal(evidenceUrl({ cmd: "curl https://c.example/ok", summary: "ok" }), "https://c.example/ok");
  assert.equal(evidenceUrl({ cmd: "bun test", summary: "ok" }), null);
});

test("动态 search across full history surfaces the matching historical event on the task card", () => {
  const at = (m) => `2026-12-07T00:${String(m).padStart(2, "0")}:00Z`;
  const t1 = snap("T1", "LIVE:t21y", { title: "明星候选页优化", updated: at(20), events: 4, terminal: "t21y" });
  const t2 = snap("T2", "OPEN", { title: "首页视觉升级", updated: at(10), events: 2 });
  const events = {
    T1: [
      ev("e1", "orchestrator", "intent", { ts: at(1), title: "明星候选页优化", body: "初始目标" }),
      ev("e2", "worker", "progress", { ts: at(5), terminal: "t21y", body: "修复 Safari 封面黑屏问题" }),
      ev("e3", "worker", "evidence", { ts: at(15), terminal: "t21y", body: "回归通过", evidence: { cmd: "bun run smoke", exit: 0, head: "1234567", summary: "199 pass", url: "https://roubao.ai/preview/v2" } }),
      ev("e4", "worker", "progress", { ts: at(20), terminal: "t21y", body: "收尾打磨中" }),
    ],
    T2: [
      ev("e5", "orchestrator", "intent", { ts: at(2), title: "首页视觉升级", body: "字体调整" }),
      ev("e6", "worker", "progress", { ts: at(10), body: "调完留白" }),
    ],
  };

  const hitOld = streamCards([t1, t2], events, "Safari 黑屏");
  assert.deepEqual(hitOld.map((c) => [c.thread.thread, c.event.id, c.matchedHistory]), [["T1", "e2", true]]);

  const hitCombo = streamCards([t1, t2], events, "明星 Safari");
  assert.deepEqual(hitCombo.map((c) => [c.thread.thread, c.event.id, c.matchedHistory]), [["T1", "e2", true]]);

  const hitEv = streamCards([t1, t2], events, "preview/v2");
  assert.deepEqual(hitEv.map((c) => [c.thread.thread, c.event.id, c.matchedHistory]), [["T1", "e3", true]]);

  const hitTitle = streamCards([t1, t2], events, "明星候选页");
  assert.deepEqual(hitTitle.map((c) => [c.thread.thread, c.event.id, c.matchedHistory]), [["T1", "e4", false]]);

  const hitSplit = streamCards([t1, t2], events, "Safari 199");
  assert.deepEqual(hitSplit.map((c) => [c.thread.thread, c.event.id, c.matchedHistory]), [["T1", "e3", true]]);

  assert.deepEqual(streamCards([t1, t2], events, "根本不存在的词"), []);
});

test("historySlice batches expanded timeline to newest 10 first with 更早 pagination, and loadFeed keeps expanded threads beyond STREAM_LIMIT", async () => {
  const list = Array.from({ length: 126 }, (_, i) => ev("e" + i, "worker", "progress"));
  assert.equal(HISTORY_PAGE, 10);
  const first = historySlice(list);
  assert.equal(first.items.length, 10);
  assert.equal(first.items[0].id, "e125");
  assert.equal(first.items[9].id, "e116");
  assert.equal(first.rest, 116);
  assert.equal(first.total, 126);

  const next = historySlice(list, HISTORY_PAGE + HISTORY_STEP);
  assert.equal(next.items.length, 10 + HISTORY_STEP);
  assert.equal(next.rest, 126 - (10 + HISTORY_STEP));

  const all = historySlice(list, 200);
  assert.equal(all.items.length, 126);
  assert.equal(all.rest, 0);
  assert.deepEqual(historySlice([]), { items: [], rest: 0, total: 0 });

  const many = Array.from({ length: 45 }, (_, i) => snap("T" + i, "OPEN", { updated: `2026-12-07T00:${String(i).padStart(2, "0")}:00Z` }));
  const viewed = viewedThreads(many, ["T0"]).map((t) => t.thread);
  assert.equal(viewed.includes("T0"), true, "oldest thread T0 viewed because it is expanded");
  assert.equal(viewed.length, 41);
  assert.deepEqual(viewedThreads(many).map((t) => t.thread), streamOf(many).map((t) => t.thread));
});

test("deliverableGroups: Inbox, Snoozed and one group per state; Unverified and Verified newest activity first; search reaches every group", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n) => new Date(now - n * 3600e3).toISOString();
  const threads = [
    snap("BLK-1", "BLOCKED:awaiting_approval", { title: "上线确认", updated: h(1), terminal: "t1", blocked_reason: "请拍板" }),
    snap("BLK-SNZ", "BLOCKED:needs_input", { title: "延后项", updated: h(2), terminal: "t2", blocked_reason: "改天定" }),
    snap("LIVE-1", "LIVE:t3", { title: "官网重构", updated: h(1), terminal: "t3", terminal_status: "working" }),
    snap("LIVE-2", "LIVE:t4", { title: "搜索提速", updated: h(3), terminal: "t4", terminal_status: "working" }),
    snap("VER-RECENT", "VERIFIED:abc1234", { title: "昨晚刚验收", updated: h(10), verify: { exit: 0, ts: h(10) } }),
    snap("VER-BY-VERIFY-TS", "VERIFIED:def5678", { title: "旧代码今晨刚过验", updated: h(72), verify: { exit: 0, ts: h(6) } }),
    snap("DELIVERED", "LIVE:t5", { title: "交了证据在等验收", updated: h(5), terminal: "t5", terminal_status: "done", delivered_at: h(5) }),
    snap("QUIET-30H", "OPEN", { title: "30h 没动的任务", updated: h(30) }),
    snap("OLD-STALE", "STALE", { title: "60h 前停下", updated: h(60) }),
    snap("ARCH-1", "VERIFIED:9999999", { title: "三天前已验证", updated: h(72), verify: { exit: 0, ts: h(72) } }),
    snap("NEW-OPEN", "OPEN", { title: "刚新建未派单", updated: h(2) }),
    snap("RET-1", "WITHDRAWN", { title: "已作废", updated: h(0), retired: { event: "w", ts: h(0), successor: null } }),
  ];
  const events = new Map([
    ["LIVE-1", { events: [
      ev("l1", "orchestrator", "intent", { ts: h(4), title: "官网重构", body: "重做官网" }),
      ev("l2", "worker", "evidence", { ts: h(2), terminal: "t3", body: "预演页", evidence: { cmd: "bun build", exit: 0, head: "1234567", summary: "预览就绪", url: "https://roubao.ai/live-preview" } }),
      ev("l3", "worker", "progress", { ts: h(1), terminal: "t3", body: "调移动端间距" }),
    ] }],
    ["ARCH-1", { events: [
      ev("a1", "orchestrator", "intent", { ts: h(80), title: "三天前已验证", body: "老需求说明" }),
      ev("a2", "worker", "progress", { ts: h(75), body: "排查完特殊关键词 独一无二锚点" }),
      ev("a3", "worker", "evidence", { ts: h(72), body: "全绿", evidence: { cmd: "bun test", exit: 0, head: "9999999", summary: "通过" } }),
    ] }],
  ]);
  const g = deliverableGroups(threads, events, { now, snoozed: { "BLK-SNZ": now + SNOOZE_1D_MS } });
  assert.deepEqual(Object.keys(g).sort(), ["live", "needsYou", "query", "snoozed", "total", "unverified", "verified"]);
  assert.deepEqual(g.needsYou.map((c) => c.thread.thread), ["BLK-1"]);
  assert.deepEqual(g.snoozed.map((c) => c.thread.thread), ["BLK-SNZ"]);
  assert.deepEqual(g.live.map((c) => c.thread.thread), ["LIVE-1", "LIVE-2"]);
  assert.equal(g.live[0].artifacts[0].url, "https://roubao.ai/live-preview");
  assert.deepEqual(g.unverified.map((c) => c.thread.thread), ["NEW-OPEN", "DELIVERED", "QUIET-30H", "OLD-STALE"]);
  assert.deepEqual(g.verified.map((c) => c.thread.thread), ["VER-BY-VERIFY-TS", "VER-RECENT", "ARCH-1"], "a verify counts as activity");
  assert.equal(g.total, 11, "retired stays hidden");

  const hitArch = deliverableGroups(threads, events, { now, query: "独一无二锚点" });
  assert.equal(hitArch.total, 1);
  assert.equal(hitArch.verified[0].thread.thread, "ARCH-1");
  assert.equal(hitArch.verified[0].event.id, "a2");
  assert.equal(hitArch.verified[0].matchedHistory, true);

  assert.equal(GROUP_ROWS, 5);
  const ten = Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual(sliceGroup(ten), { shown: [0, 1, 2, 3, 4], rest: 5 });
  assert.deepEqual(sliceGroup(ten, 8), { shown: [0, 1, 2, 3, 4, 5, 6, 7], rest: 2 });
  assert.deepEqual(sliceGroup(ten, true), { shown: ten, rest: 0 });
});

test("freshCount: Unverified shows every row active in the last 48h and at least 5; the rest wait behind +N older", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), at = (hrs) => ({ actMs: now - hrs * 3600e3 });
  assert.equal(FRESH_WINDOW_MS, 48 * 3600e3);
  assert.equal(freshCount([], now), 0);
  assert.equal(freshCount([at(100), at(200)], now), 2, "fewer than 5: all of them");
  assert.equal(freshCount([1, 2, 3, 4, 5, 6, 7].map((n) => at(n * 100)), now), 5, "all old: the newest 5");
  assert.equal(freshCount([1, 2, 3, 4, 5, 6, 7, 47, 48, 49].map(at), now), 9, "every fresh one, the 48h edge included");
  assert.equal(freshCount([1, 2, 60, 70, 80, 90, 100].map(at), now), 5, "2 fresh, topped up to 5");
});

test("Snooze 持久化辅助、到期自动回弹进 needsYou、非 BLOCKED 忽略延后与引用文案", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const blk1 = snap("B1", "BLOCKED:awaiting_approval", { title: "决定 A", terminal: "t21" });
  const blk2 = snap("B2", "BLOCKED:needs_input", { title: "决定 B", terminal: "t22" });
  const live = snap("L1", "LIVE:t9", { terminal_status: "working", title: "恢复运行的任务", terminal: "t9" });

  let map = setSnoozeEntry({}, "B2", now + SNOOZE_3D_MS);
  map = setSnoozeEntry(map, "B1", now + SNOOZE_1D_MS);
  map = setSnoozeEntry(map, "L1", now + SNOOZE_1D_MS);
  assert.equal(nextSnoozeExpiry(map, now), now + SNOOZE_1D_MS);

  const before = deliverableGroups([blk1, blk2, live], new Map(), { now: now + SNOOZE_1D_MS - 1, snoozed: map });
  assert.deepEqual(before.needsYou.map((c) => c.thread.thread), []);
  assert.deepEqual(before.snoozed.map((c) => c.thread.thread), ["B1", "B2"]);
  assert.deepEqual(before.live.map((c) => c.thread.thread), ["L1"]);

  const atExpiry = deliverableGroups([blk1, blk2, live], new Map(), { now: now + SNOOZE_1D_MS, snoozed: map });
  assert.deepEqual(atExpiry.needsYou.map((c) => c.thread.thread), ["B1"]);
  assert.deepEqual(atExpiry.snoozed.map((c) => c.thread.thread), ["B2"]);
  assert.deepEqual(pruneSnooze(map, now + SNOOZE_1D_MS), { B2: now + SNOOZE_3D_MS });

  const unsnoozed = setSnoozeEntry(map, "B2", 0);
  assert.equal(unsnoozed.B2, undefined);

  assert.deepEqual(parseSnooze("not-json"), {});
  assert.deepEqual(parseSnooze('{"A": 123, "B": -5, "C": "bad"}'), { A: 123 });
  assert.equal(snoozeFile("/Users/v"), "/Users/v/loomr/.state/snooze.json");
  assert.equal(stateDir("/h"), "/h/loomr/.state");
  assert.equal(feedBin("/h"), "/h/.local/bin/loomr");
  assert.equal(snoozeLeft(now + 30_000, now), "due now");
  assert.equal(snoozeLeft(now + 25 * 60_000, now), "in 25m");
  assert.equal(snoozeLeft(now + 5 * 3600_000, now), "in 5h");
  assert.equal(snoozeLeft(now + SNOOZE_1D_MS, now), "in 1d");
  assert.equal(snoozeLeft(now + 54 * 3600_000, now), "in 2d 6h");

  assert.equal(QUOTE_SHARED_KEY, "loomr.composer.quote");
  assert.equal(quoteTextFor(blk1), 'Re: "决定 A" (@t21): ');
  assert.equal(quoteTextFor(snap("NO-TERM", "OPEN", { title: "无终端任务" })), 'Re: "无终端任务" (NO-TERM): ');
});

test("property: deliverableGroups partitions every non-retired thread by flag, then state, across 500 random boards", () => {
  let seed = 42;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
  const now = Date.parse("2026-12-09T12:00:00Z");
  const statuses = ["LIVE:t1", "BLOCKED:needs_input", "BLOCKED:awaiting_approval", "VERIFIED:abc1234", "STALE", "OPEN", "WITHDRAWN"];
  const runtime = [undefined, null, "working", "idle", "done", "blocked", "error"];
  for (let run = 0; run < 500; run++) {
    const n = rnd(20), threads = [], snoozed = {};
    for (let i = 0; i < n; i++) {
      const st = statuses[rnd(statuses.length)], ts = new Date(now - rnd(100) * 3600e3).toISOString();
      const t = snap("T" + i, st, {
        updated: ts, retired: st === "WITHDRAWN" ? { event: "w", ts, successor: null } : null,
        verified: st.startsWith("VERIFIED") || (st.startsWith("LIVE") && rnd(3) === 0),
        terminal_status: st.startsWith("LIVE") || st.startsWith("BLOCKED") ? runtime[rnd(runtime.length)] : null,
        delivered_at: rnd(2) ? ts : null,
      });
      threads.push(t);
      if (rnd(3) === 0) snoozed[t.thread] = now + (rnd(2) === 0 ? 3600e3 : -3600e3);
    }
    const g = deliverableGroups(threads, new Map(), { now, snoozed });
    const allIds = [g.needsYou, g.snoozed, g.live, g.unverified, g.verified].flatMap((b) => b.map((c) => c.thread.thread));
    const nonRetired = threads.filter((t) => !t.retired).map((t) => t.thread);
    assert.equal(allIds.length, new Set(allIds).size, "no duplicate cards across groups");
    assert.deepEqual([...allIds].sort(), [...nonRetired].sort(), "exact partition of non-retired threads");
    assert.equal(g.total, nonRetired.length);
    for (const c of g.needsYou) assert.ok(c.thread.status.startsWith("BLOCKED") && !(snoozed[c.thread.thread] > now));
    for (const c of g.snoozed) assert.ok(c.thread.status.startsWith("BLOCKED") && c.snoozedUntil > now);
    for (const c of g.live) assert.ok(isWorking(c.thread), "Live: working now");
    for (const c of g.verified) assert.ok(!isWorking(c.thread) && c.thread.verified === true, "Verified: attested, not working");
    for (const c of g.unverified) assert.ok(!isWorking(c.thread) && c.thread.verified !== true, "Unverified: neither");
  }
});

test("Spec01Panel UI 回归：顶栏精简为 Inbox + Threads 两 Tab，支持 Snooze 1d/3d/Unsnooze、一键 Quote 与 Unverified Withdraw", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const render = src.match(/^  render\s*\([^)]*\)\s*\{([\s\S]*?)^  \}/m)?.[1] ?? "";
  const cleanHead = render.match(/const head = clean\s*\?([\s\S]*?):\s*h_flex/)?.[1] ?? "";
  assert.ok(cleanHead.includes('cleanTab("pending", "Inbox"'), "clean head has Inbox tab");
  assert.ok(cleanHead.includes('cleanTab("stream", "Threads")'), "clean head has Threads tab");
  assert.ok(!cleanHead.includes('cleanTab("okr"'), "clean head trims OKR tab to 2 core tabs");
  assert.ok(src.includes("Search threads…"));
  assert.ok(src.includes('"1d"') && src.includes('"3d"') && src.includes('"Unsnooze"'));
  for (const g of ['["needsYou", "Inbox"]', '["live", "Live"]', '["unverified", "Unverified"]', '["verified", "Verified"]', '["snoozed", "Snoozed"]']) assert.ok(src.includes(g), g);
  for (const old of ["Stalled", "Recent", '"Older"', "Queued", '"Active"', '"Done"', "inProgress"]) assert.ok(!src.includes(old), "no " + old);
  assert.ok(src.includes('"Quote"') && src.includes('"Reply · Enter to send"') && src.includes('"Recommended"') && src.includes('"Send"'));
  assert.ok(src.includes('"No pending decisions"') && src.includes('"No threads yet"'));
  assert.ok(src.includes('"Withdraw"') && src.includes('"withdraw"') && !src.includes('"Resume"'));
  const blk = (name) => src.match(new RegExp(`^  ${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)^  \\}`, "m"))?.[1] ?? "";
  for (const card of ["cleanTaskCard", "taskCard"]) {
    const b = blk(card);
    assert.ok(b.length > 0 && b.includes('"Quote"'), card + " has Quote");
    assert.ok(!b.includes('"Reply"') && !b.includes("toggleReply") && !b.includes("ReplyBox") && !b.includes('"Send'), card + " has no Reply");
    assert.equal(b.split('"Quote"').length - 1, 1, card + " has exactly one Quote");
  }
  assert.ok(!blk("linkPill").includes("copyArtifact") && blk("linkPill").includes("openArtifact"), "pins open, no Copy");
  assert.ok(src.includes("setShared(QUOTE_SHARED_KEY"));
});

test("Liveness: Live is an explicit working and nothing else; a live terminal with no status is Unverified, evidence or not", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n) => new Date(now - n * 3600e3).toISOString();
  const threads = [
    snap("WORKING", "LIVE:t3", { terminal: "t3", updated: h(9), delivered_at: h(9), terminal_status: "working" }),
    snap("NO-META", "LIVE:t4", { terminal: "t4", updated: h(8) }),
    snap("NO-META-DELIVERED", "LIVE:t7", { terminal: "t7", updated: h(7), delivered_at: h(7) }),
    snap("IDLE-NO-EVIDENCE", "LIVE:t5", { terminal: "t5", updated: h(1), terminal_status: "idle" }),
    snap("IDLE-DELIVERED", "LIVE:t1", { terminal: "t1", updated: h(9), delivered_at: h(9), terminal_status: "idle" }),
    snap("DONE-ST", "LIVE:t2", { terminal: "t2", updated: h(3), delivered_at: h(3), terminal_status: "done" }),
    snap("ERROR", "LIVE:t6", { terminal: "t6", updated: h(2), terminal_status: "error" }),
    snap("IDLE-VERIFIED", "LIVE:t8", { terminal: "t8", updated: h(4), delivered_at: h(4), terminal_status: "idle", verified: true }),
    snap("GONE", "STALE", { terminal: "t9", updated: h(5) }),
  ];
  const g = deliverableGroups(threads, new Map(), { now });
  assert.deepEqual(g.live.map((c) => c.thread.thread), ["WORKING"]);
  assert.deepEqual(g.unverified.map((c) => c.thread.thread), ["IDLE-NO-EVIDENCE", "ERROR", "DONE-ST", "GONE", "NO-META-DELIVERED", "NO-META", "IDLE-DELIVERED"]);
  assert.deepEqual(g.verified.map((c) => c.thread.thread), ["IDLE-VERIFIED"], "a live idle terminal no longer hides a verified thread");
});

test("Threads compact rows: Unverified, Verified and Snoozed fold to one line (title, status dot or ✓, time); Live and Inbox stay full", () => {
  const now = Date.parse("2026-12-09T12:00:00Z"), h = (n) => new Date(now - n * 3600e3).toISOString();
  assert.deepEqual([...COMPACT_GROUPS].sort(), ["snoozed", "unverified", "verified"]);
  for (const g of ["live", "needsYou", null, undefined]) assert.equal(isCompactGroup(g), false, String(g));
  for (const g of COMPACT_GROUPS) assert.equal(isCompactGroup(g), true, g);
  const delivered = { thread: snap("D", "LIVE:t1", { title: "Ship the page", updated: h(3), terminal: "t1", terminal_status: "idle", delivered_at: h(3) }) };
  assert.deepEqual(compactRow(delivered, "unverified", now), { title: "Ship the page", label: "Unverified", tone: "unverified", time: "3h", mark: null });
  const parked = { thread: snap("S", "BLOCKED:needs_input", { title: null, updated: h(1) }), snoozedUntil: now + 26 * 3600e3 };
  assert.deepEqual(compactRow(parked, "snoozed", now), { title: "S", label: "in 1d 2h", tone: "offline", time: "in 1d 2h", mark: null });
  assert.deepEqual(compactRow({ thread: snap("O", "STALE", { updated: h(30) }) }, "unverified", now), { title: "O title", label: "Unverified", tone: "unverified", time: "1d", mark: null });
  assert.deepEqual(compactRow({ thread: snap("V", "VERIFIED:abc", { updated: h(80) }) }, "verified", now), { title: "V title", label: "Verified", tone: "done", time: "3d", mark: "✓" });
});

test("left == right: a terminal and the thread it runs wear the same LED for every status; a verified one swaps its amber for the ✓", () => {
  const color = { working: "green", blocked: "red", error: "red" };
  for (const s of ["working", "done", "idle", null, undefined, "unauthenticated", "starting", "blocked", "error"])
    for (const status of ["LIVE:t9", "BLOCKED:needs_input", "BLOCKED:awaiting_approval"]) for (const delivered_at of [null, "2026-12-07T00:00:00Z"]) for (const verified of [false, true]) {
      const t = snap("P", status, { terminal: "t9", terminal_status: s, delivered_at, verified }), name = JSON.stringify({ s, status, delivered_at, verified });
      const want = status.startsWith("BLOCKED") ? "red" : color[s] ?? "amber", left = LED_COLOR[terminalState({ address: "t9", status: s }, t).tone], right = taskStatus(t);
      assert.equal(left, want, name + " left");
      if (verified && want === "amber") assert.deepEqual([right.tone, right.mark, LED_COLOR[right.tone]], ["done", "✓", undefined], name + " right");
      else assert.equal(LED_COLOR[right.tone], want, name + " right");
      assert.equal(right.tone === "working", terminalState({ status: s }, t).tone === "working", name + " green together");
    }
  for (const [tone, st] of Object.entries(TERMINAL_STATES)) assert.ok(st.tone === tone && Object.hasOwn(LED_COLOR, tone), tone);
  for (const gone of [null, undefined]) assert.equal(terminalState(gone, snap("P", "BLOCKED:needs_input")), TERMINAL_STATES.offline);
  for (const none of [null, undefined, {}]) assert.equal(isWorking(none), false);
  assert.equal(leadState({ mode: "herdr", status: "working" }), TERMINAL_STATES.working);
});

test("terminal_status blocked: a worker stuck on a terminal prompt badges as a loud Blocked over its state, never a calm Live", () => {
  const stuck = snap("K", "LIVE:t9", { terminal: "t9", terminal_status: "blocked" });
  assert.deepEqual(taskStatus(stuck), { label: "Blocked", tone: "blocked", terminal: true });
  assert.deepEqual(taskStatus({ ...stuck, terminal_status: "error" }), taskStatus(stuck), "an errored terminal is as loud");
  assert.deepEqual([stuck, { ...stuck, terminal_status: "error" }].map(terminalAlert), ["Terminal blocked: @t9 waits on a prompt", "Terminal error: @t9"]);
  assert.deepEqual(taskStatus({ ...stuck, terminal_status: "working" }), STATES.live);
  for (const s of [null, undefined, "idle", "done", "unauthenticated"]) assert.deepEqual(taskStatus({ ...stuck, terminal_status: s }), STATES.unverified, String(s));
  assert.deepEqual(taskStatus(snap("Q", "BLOCKED:needs_input", { terminal_status: "blocked" })), { label: "Blocked", tone: "blocked" }, "a thread-level ask stays the Inbox kind");
  assert.equal(terminalBlocked(stuck), true);
  assert.equal(terminalBlocked({ ...stuck, terminal_status: "working" }), false);
  assert.deepEqual(cardStatus({ thread: stuck }, "unverified"), { label: "Blocked", tone: "blocked", terminal: true });
  const g = deliverableGroups([{ ...stuck, delivered_at: "2026-12-07T00:00:00Z" }], new Map(), { now: Date.parse("2026-12-07T01:00:00Z") });
  assert.deepEqual(g.unverified.map((c) => c.thread.thread), ["K"]);
});

test("Spec01Panel source: non-Live cards render foldedRow until unfolded, a click toggles in place; statusBadge flags a blocked terminal", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const blk = (name) => src.match(new RegExp(`^  ${name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)^  \\}`, "m"))?.[1] ?? "";
  for (const card of ["cleanTaskCard", "taskCard"]) {
    const b = blk(card);
    assert.match(b, /if \(compact && !this\.unfolded\.has\(t\.thread\)\) return this\.foldedRow\(/, card + " folds non-Live groups");
    assert.ok(b.includes("compact ? this.toggleUnfold(t.thread, cx) : this.toggleExpand(t.thread, cx)"), card + " folds back on a second click");
    assert.ok(b.includes("cardStatus(c, grp, now)"), card + " uses the shared badge");
  }
  const row = blk("foldedRow");
  assert.ok(row.includes(".truncate()") && row.includes("compactRow(c, group, now)") && row.includes("this.toggleUnfold("), "one truncated line, click unfolds");
  for (const s of ['"Quote"', "evidenceBar", "artifactLinks", "cleanBodyText", '"Unsnooze"', '"Withdraw"']) assert.ok(!row.includes(s), "row has no " + s);
  assert.ok(blk("toggleUnfold").includes("this.unfolded.delete(") && blk("toggleUnfold").includes("this.unfolded.add("));
  const badge = blk("statusBadge");
  assert.ok(badge.includes("taskStatus(t)") && badge.includes("TERM_ALERT") && badge.includes("terminalAlert(t)"));
  assert.match(src, /const TERM_ALERT = "#[0-9a-f]{6}";/);
});

test("statusBadge: Live is a green dot pill on monochrome clean skins, in the web's green; Unverified an amber one; blocked keeps its own ink", async () => {
  const root = new URL("../", import.meta.url).pathname;
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-badge-"));
  try {
    stageMod(root, "spec01-panel", dir);
    const { default: Panel } = await import(join(dir, "main.js"));
    const { INK } = await import(join(dir, "kit/tokens.js"));
    const badge = (status, extra) => Panel.prototype.statusBadge.call(Panel.prototype, snap("B", status, extra));
    const css = readFileSync(join(root, "web/src/index.css"), "utf8");
    const [light, dark] = [...css.matchAll(/--green: (#[0-9a-f]{6});/g)].map((m) => m[1]);
    const mono = (foreground, muted, base) => ({ ...SKINS[base], foreground, blocked: foreground, working: muted, muted });
    const skins = [
      ["mono light", mono("#111111", "#6b6b6b", "linear-light"), light], ["mono dark", mono("#ededed", "#9a9a9a", "linear-dark"), dark],
      ["linear-light", SKINS["linear-light"], light], ["linear-dark", SKINS["linear-dark"], dark],
    ];
    for (const [name, ink, green] of skins) {
      Object.assign(INK, ink);
      const live = badge("LIVE:t1", { terminal_status: "working" }), [led, label] = live.kids;
      assert.deepEqual([live._a.h, live._a.px, live._a.gap, live._a.rounded, live._a.bg], [20, 7, 5, 10, green + "16"], name + " pill");
      assert.deepEqual([led._a.size, "rounded_full" in led._a, led._a.bg], [6, true, green], name + " dot");
      assert.deepEqual([label._a.text_color, "font_medium" in label._a, label.kids[0]], [green, true, "Live"], name + " text");
      assert.notEqual(label._a.text_color, INK.muted, name + " is not grey");
      const unv = badge("STALE"), blocked = badge("BLOCKED:needs_input"), [udot, ulabel] = unv.kids;
      assert.deepEqual([udot._a.bg, ulabel._a.text_color, ulabel.kids[0]], [INK.unverified, INK.unverified, "Unverified"], name + " unverified is an amber dot pill");
      assert.deepEqual([blocked._a.text_color, blocked.kids], [INK.blocked, ["Blocked"]], name + " blocked");
      assert.equal(badge("LIVE:t1", { terminal: "t1", terminal_status: "blocked" }).kids[0]._a.bg, "#e5484d", name + " stuck terminal stays red");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("verified/retired rows drop their dead @terminal link (row meta and Quote); live, blocked and open rows keep theirs", () => {
  const worker = ev("w1", "worker", "evidence", { terminal: "t2db" });
  const verified = snap("V", "VERIFIED:abc1234", { title: "交付页", terminal: "t2db" });
  assert.equal(rowTerminal(verified, worker), null);
  assert.equal(rowTerminal(snap("V2", "VERIFIED:children"), worker), null, "a worker event's terminal is dead too");
  for (const s of ["WITHDRAWN", "SUPERSEDED:N"]) assert.equal(rowTerminal(snap("R", s, { terminal: "t2db" })), null, s);
  assert.equal(rowTerminal(snap("R", "WITHDRAWN", { terminal: "t2db", terminal_status: "idle" })), "t2db", "a runtime status proves it is still live");
  for (const s of ["LIVE:t2db", "BLOCKED:needs_input", "OPEN", "STALE"]) assert.equal(rowTerminal(snap("L", s, { terminal: "t2db" })), "t2db", s);
  assert.equal(rowTerminal(snap("L", "OPEN"), worker), "t2db");
  assert.equal(rowTerminal(snap("L", "OPEN"), ev("o", "orchestrator", "decision", { terminal: "t1" })), null);
  assert.equal(quoteTextFor(verified), 'Re: "交付页" (V): ');
  assert.ok(!quoteTextFor(verified).includes("@"));
  assert.equal(quoteTextFor(snap("L", "LIVE:t2db", { title: "进行中", terminal: "t2db" })), 'Re: "进行中" (@t2db): ');
  assert.deepEqual(["VERIFIED:abc", "VERIFIED:children", "LIVE:t1", "WITHDRAWN", "OPEN"].map((s) => compactRow({ thread: snap("x", s) }, "verified").mark), ["✓", "✓", null, null, null]);
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(compactRow({ thread: { ...verified, updated: new Date(now - 3600e3).toISOString() } }, "verified", now).mark, "✓");
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  assert.equal(src.split("terminal = rowTerminal(t, e), past = terminal ? null : pastWorker(t, e, events)").length - 1, 2);
  assert.ok(!src.includes("verifiedMark"), "no card draws its own ✓");
  assert.ok(!/terminal = t\.terminal \|\| \(e\?\.role === "worker"/.test(src), "no card reads the raw terminal");
  const web = readFileSync(new URL("../web/src/work.jsx", import.meta.url), "utf8");
  assert.ok(web.includes("term = rowTerminal(t, e)") && web.includes("pastWorker(t, e, props.events)") && !web.includes("} verified<"));
});

test("pastWorker: the dead terminal, else the worker's name, never the Lead's or the human's terminal", () => {
  const verified = (extra) => snap("V", "VERIFIED:abc1234", extra), mine = ev("w1", "worker", "evidence", { terminal: "t2db", author: "worker:t2db" });
  const lead = ev("o1", "orchestrator", "decision", { terminal: "t1", author: "lead" });
  assert.equal(pastWorker(verified({ terminal: "t9", worker: "claude-v" }), mine), "@t9");
  assert.equal(pastWorker(verified(), mine), "@t2db");
  assert.equal(pastWorker(verified(), lead, [mine, lead]), "@t2db", "the latest event is the Lead's: look back for the worker's");
  assert.equal(pastWorker(verified({ worker: "claude-v" }), lead, [lead]), "claude-v");
  assert.equal(pastWorker(verified(), ev("w2", "worker", "progress", { author: "agent:codex-v" })), "codex-v");
  assert.equal(pastWorker(verified(), lead, [lead]), null);
  assert.equal(pastWorker(verified()), null);
});

test("an unfolded verified card on every skin: the footer names the past worker in plain text, no ✓, and ▴ folds it back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-fold-"));
  try {
    const root = new URL("../", import.meta.url).pathname;
    stageMod(root, "spec01-panel", dir);
    const { default: Panel } = await import(join(dir, "main.js"));
    const { INK } = await import(join(dir, "kit/tokens.js"));
    for (const name of Object.keys(SKINS)) {
      reset();
      fake.exec = () => ({ code: 0, stdout: "[]", stderr: "" });
      Object.assign(INK, SKINS[name]);
      let stopped = 0;
      const cx = { ...fakeCx(), stop_propagation() { stopped++; } }, panel = new Panel();
      panel.init({}, cx);
      await cx.settle();
      const now = Date.parse("2026-12-07T01:00:00Z");
      const card = (status, group, extra) => panel.taskCard({ thread: snap("V", status, { terminal: "t2db", ...extra }), event: null, count: 0 }, now, false, group);
      assert.match(textOf(card("VERIFIED:abc1234", "verified")), /✓/, name + ": the one-line row keeps its ✓");
      assert.equal(byId(card("VERIFIED:abc1234", "verified"), "collapse-V"), null);
      panel.toggleUnfold("V", cx);
      const open = card("VERIFIED:abc1234", "verified"), past = byId(open, "past-V"), up = byId(open, "collapse-V");
      assert.equal(textOf(past), "@t2db", name);
      assert.equal(past._h.on_click, undefined, name + ": nothing to click on a dead terminal");
      assert.equal(byId(open, "at-V"), null);
      assert.doesNotMatch(textOf(open), /✓/, name);
      assert.equal(textOf(open).match(/Verified/g).length, 1, name + ": Verified is said once");
      assert.deepEqual([textOf(up), up._a.tooltip, up._a.accessibility_label], ["▴", "Collapse", "Collapse"], name);
      up._h.on_click({}, cx);
      assert.equal(stopped, 1, name + ": the card under it must not toggle it open again");
      assert.ok(byId(card("VERIFIED:abc1234", "verified"), "row-V"), name + ": back to one line");
      const live = card("LIVE:t2db", "live");
      assert.ok(byId(live, "at-V")._h.on_click, name + ": a live terminal stays clickable");
      assert.deepEqual([byId(live, "past-V"), byId(live, "collapse-V")], [null, null], name + ": Live has nothing to collapse to");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("exhaustive truth table from real events: three states, MECE, no Done; only a passing verify naming the evidence head is Verified", async () => {
  const { foldThreads, withStatus } = await import("../core/ledger.js");
  const now = Date.parse("2026-12-09T12:00:00Z"), at = (m) => new Date(now - 3600e3 + m * 60e3).toISOString();
  const HEAD = "abc1234def5678";
  const OLD_WORDS = /^(Done|Stalled|Queued|Recent|Older|Active|Retired|Idle|Open)$/;
  let rows = 0;
  for (const alive of [false, true]) for (const rt of alive ? [null, "working", "idle", "done", "blocked", "error"] : [null])
  for (const evidence of [false, true]) for (const verify of ["none", "fail", "pass", "other-head"]) for (const blocked of [null, "before", "after"]) for (const by of blocked ? ["orchestrator", "worker"] : [null]) for (const retired of [false, true]) {
    const e = (n, kind, extra = {}) => ({ id: "e" + n, ts: at(n), thread: "X", repo: "r", role: "worker", author: "w", terminal: "t1", body: kind, evidence: null, ...extra, kind });
    const events = [
      e(1, "intent", { role: "orchestrator", title: "x", needs: [], parent_thread: null }),
      e(2, "dispatch", { role: "orchestrator", assignee: { worker: "w", terminal: "t1", runtime: "hc" } }),
      ...(evidence ? [e(3, "evidence", { evidence: { cmd: "check", exit: 0, head: HEAD } })] : []),
      ...(blocked === "before" ? [{ ...e(3, "blocked", { role: by, blocked_kind: "awaiting_approval", options: null }), id: "b3", ts: at(3.5) }] : []),
      ...(verify === "none" ? [] : [{ id: "v4", ts: at(4), kind: "verify", repo: "r", role: "system", evidence: { cmd: "check", exit: verify === "fail" ? 1 : 0, head: verify === "other-head" ? "fff9999aaa" : HEAD } }]),
      ...(blocked === "after" ? [e(5, "blocked", { role: by, blocked_kind: "awaiting_approval", options: null })] : []),
      ...(retired ? [e(6, "withdraw", { role: "orchestrator", successor: null })] : []),
    ];
    const [t] = withStatus(foldThreads(events), alive ? new Map([["t1", rt]]) : new Map());
    const g = deliverableGroups([t], new Map(), { now }), where = ["needsYou", "snoozed", "live", "unverified", "verified"].filter((k) => g[k].length);
    const name = JSON.stringify({ alive, rt, evidence, verify, blocked, by, retired });
    rows++;
    if (retired) { assert.deepEqual(where, [], name + " retired stays hidden"); continue; }
    const state = threadState(t), badge = taskStatus(t);
    assert.ok(Object.hasOwn(STATES, state), name);
    assert.ok(!OLD_WORDS.test(badge.label) && !OLD_WORDS.test(STATES[state].label), name + " " + badge.label);
    const attested = evidence && verify === "pass", working = rt === "working", open = blocked === "after" || (blocked === "before" && !attested), asks = open && by === "orchestrator";
    assert.equal(isVerified(t), attested, name + " only a passing verify naming the evidence head attests it");
    assert.equal(state, working ? "live" : attested ? "verified" : "unverified", name + " Live is working now, then Verified, else Unverified");
    assert.deepEqual(where, [asks ? "needsYou" : state], name + " one group: the Inbox flag (not for an ask the verify outdated, nor for one the Lead settles), else the state");
    assert.equal(isSettled(t), attested && !open, name + " an open ask of either role is not settled");
    assert.equal(badge.label, asks || rt === "blocked" || rt === "error" ? "Blocked" : open ? "Lead handling" : STATES[state].label, name);
  }
  assert.equal(rows, 7 * 2 * 4 * 5 * 2);
});

test("a question raised after the passing verify asks again: Inbox, counts, badge and the page row, even once verified", async () => {
  const { foldThreads, withStatus } = await import("../core/ledger.js");
  const now = Date.parse("2026-12-09T12:00:00Z"), at = (m) => new Date(now - 3600e3 + m * 60e3).toISOString(), HEAD = "abc1234def5678";
  const e = (id, n, kind, extra = {}) => ({ id, ts: at(n), thread: "V", repo: "r", role: "worker", author: "w", terminal: null, body: kind, evidence: null, ...extra, kind });
  for (const blocked_kind of ["awaiting_approval", "needs_input"]) {
    const events = [
      e("v1", 1, "intent", { role: "orchestrator", title: "V", needs: [], parent_thread: null }),
      e("v2", 2, "evidence", { evidence: { cmd: "check", exit: 0, head: HEAD } }),
      { id: "v3", ts: at(3), kind: "verify", repo: "r", role: "system", evidence: { cmd: "check", exit: 0, head: HEAD } },
      e("v4", 4, "blocked", { role: "orchestrator", blocked_kind, options: null }),
    ];
    const [v] = withStatus(foldThreads(events), new Map());
    assert.deepEqual([v.verified, v.status], [true, "BLOCKED:" + blocked_kind]);
    assert.deepEqual([isPending(v), isSettled(v), taskStatus(v).label], [true, false, "Blocked"]);
    assert.deepEqual(pendingOf([v]), [v]);
    const g = deliverableGroups([v], new Map(), { now, snoozed: {} });
    assert.deepEqual([g.needsYou.map((c) => c.thread.thread), g.verified], [["V"], []]);
    assert.deepEqual(scopeChips([v]).map((c) => c.blocked), [1, 1]);
    const row = compactThread(v, events.filter((x) => x.thread === "V"));
    assert.deepEqual([row.ask.id, isPending(row)], ["v4", true], "the page's compact row agrees");
  }
});

test("a passing verify clears earlier questions in the ledger: awaiting_approval unblocks cleanly (preserving approval_asked) and leaves pendingOf, Inbox, counts and badge", async () => {
  const { foldThreads, withStatus } = await import("../core/ledger.js");
  const now = Date.parse("2026-12-09T12:00:00Z"), at = (m) => new Date(now - 3600e3 + m * 60e3).toISOString(), HEAD = "abc1234def5678";
  const e = (thread, n, kind, extra = {}) => ({ id: thread + n, ts: at(n), thread, repo: "r", role: "worker", author: "w", terminal: null, body: kind, evidence: null, ...extra, kind });
  const asks = (thread) => [
    e(thread, 1, "intent", { role: "orchestrator", title: thread, needs: [], parent_thread: null }),
    e(thread, 2, "evidence", { evidence: { cmd: "check", exit: 0, head: HEAD } }),
    e(thread, 3, "blocked", { role: "orchestrator", blocked_kind: "awaiting_approval", blocked_head: HEAD, options: null }),
  ];
  const events = [...asks("V"), { id: "v4", ts: at(4), kind: "verify", repo: "r", role: "system", evidence: { cmd: "check", exit: 0, head: HEAD } }, ...asks("Q").map((x) => ({ ...x, repo: "q" }))];
  const threads = withStatus(foldThreads(events), new Map()), v = threads.find((t) => t.thread === "V"), q = threads.find((t) => t.thread === "Q");
  assert.deepEqual([v.status, v.verified, v.blocked_kind, v.approval, v.approval_asked], ["VERIFIED:abc1234", true, null, null, true]);
  assert.deepEqual([q.status, q.verified], ["BLOCKED:awaiting_approval", false]);
  assert.deepEqual(pendingOf(threads).map((t) => t.thread), ["Q"]);
  const g = deliverableGroups(threads, new Map(), { now, snoozed: {} });
  assert.deepEqual([g.needsYou.map((c) => c.thread.thread), g.verified.map((c) => c.thread.thread)], [["Q"], ["V"]]);
  assert.deepEqual(scopeChips(threads).map((c) => [c.label, c.blocked]), [["All", 1], ["q", 1], ["r", 0]]);
  assert.equal(offScopeBlocked(threads, "q"), 0);
  assert.deepEqual([taskStatus(v).label, taskStatus(q).label], ["Verified", "Blocked"]);
  assert.equal(compactThread(v, events.filter((x) => x.thread === "V")).ask, undefined, "the page gets no ask to draw a card from");
  assert.equal(withLive([v], { t1: "idle" })[0], v, "no live terminal: the row is the same object");
  assert.equal(withLive([{ ...v, terminal: "t1" }], { t1: "idle" })[0].status, "LIVE:t1", "a live verified thread reads Live, not Blocked");
});

test("Unverified colours: an amber dot on every Herdr skin and the web, set apart from red / green / grey; ✓ stays grey", async () => {
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const hue = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360; };
  for (const [name, s] of Object.entries(SKINS)) {
    assert.match(s.unverified ?? "", /^#[0-9a-f]{6}$/i, name);
    const hu = hue(hex(s.unverified));
    assert.ok(hu >= 25 && hu <= 45, name + " amber hue " + hu);
    for (const k of ["working", "blocked", "done", "idle", "dim"]) assert.notEqual(s.unverified, s[k], name + " " + k);
  }
  const css = readFileSync(new URL("../web/src/index.css", import.meta.url), "utf8");
  const ambers = [...css.matchAll(/--amber: (#[0-9a-f]{6});/gi)].map((m) => m[1]);
  assert.equal(ambers.length, 2, "light and dark each define --amber");
  for (const a of ambers) { const hu = hue(hex(a)); assert.ok(hu >= 25 && hu <= 45, "web amber hue " + hu); }
  assert.ok(css.includes(".dot.amber { background: var(--amber); }"));
  const web = readFileSync(new URL("../web/src/work.jsx", import.meta.url), "utf8");
  assert.equal(LED_COLOR.unverified, "amber");
  assert.ok(web.includes("LED_COLOR[r().tone]") && web.includes("LED_COLOR[st().tone]"), "web draws a thread's dot from the canonical map");
  assert.ok(web.includes("mark={st().mark}"), "the card head takes the shared ✓");
  assert.ok(!/isVerified|startsWith\("VERIFIED"\)/.test(web), "web does not judge verified itself");
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-amber-"));
  try {
    const root = new URL("../", import.meta.url).pathname;
    stageMod(root, "spec01-panel", dir);
    const { default: Panel } = await import(join(dir, "main.js"));
    const { INK } = await import(join(dir, "kit/tokens.js"));
    const src = readFileSync(join(dir, "main.js"), "utf8");
    assert.ok(!/isVerified|startsWith\("VERIFIED"\)/.test(src.match(/^  foldedRow\s*\([^)]*\)\s*\{([\s\S]*?)^  \}/m)?.[1] ?? "x"), "foldedRow does not judge verified itself");
    const bgs = (n, out = []) => { if (n && typeof n === "object") { if (n._a?.bg) out.push(n._a.bg); for (const k of n.kids ?? []) bgs(k, out); } return out; };
    for (const name of Object.keys(SKINS)) {
      reset();
      fake.exec = () => ({ code: 0, stdout: "[]", stderr: "" });
      Object.assign(INK, SKINS[name]);
      const cx = fakeCx(), panel = new Panel();
      panel.init({}, cx);
      await cx.settle();
      const now = Date.parse("2026-12-07T01:00:00Z");
      const row = (status, extra = {}, group = "unverified") => panel.foldedRow({ thread: snap("V", status, { terminal: "t2db", ...extra }), event: null, count: 0 }, now, false, group);
      const done = row("LIVE:t2db", { terminal_status: "idle", delivered_at: "2026-12-07T00:30:00Z" }), ok = row("VERIFIED:abc1234", {}, "verified");
      assert.ok(bgs(done).includes(INK.unverified), name + ": unverified row draws the amber dot");
      assert.doesNotMatch(textOf(done), /✓/, name);
      assert.equal(textOf(byId(ok, "rowmark-V")), "✓", name);
      assert.equal(byId(ok, "rowmark-V")._a.text_color, INK.dim, name + ": ✓ stays grey");
      assert.ok(!bgs(ok).includes(INK.unverified), name + ": no amber on settled work");
      const parked = panel.foldedRow({ thread: snap("V", "BLOCKED:needs_input"), event: null, count: 0, snoozedUntil: now + SNOOZE_1D_MS }, now, false, "snoozed");
      assert.ok([INK.ledOff, INK.dim].includes(bgs(parked).find((c) => [INK.ledOff, INK.dim, INK.blocked, "offline"].includes(c))), name + ": a snoozed row's dot is off");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a worker's block on a snoozed thread takes nothing off the scope chips: they count what waits on the human and is not snoozed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "spec01-panel-chips-"));
  try {
    const { default: Panel } = await import(join(stageMod(new URL("../", import.meta.url).pathname, "spec01-panel", dir), "main.js"));
    reset();
    fake.exec = () => ({ code: 0, stdout: "[]", stderr: "" });
    const cx = fakeCx(), panel = new Panel(), later = Date.now() + SNOOZE_1D_MS;
    panel.init({}, cx);
    await cx.settle();
    panel.threads = [snap("ASK", "BLOCKED:needs_input", { blocked_role: "orchestrator" }), snap("PARKED", "BLOCKED:needs_input", { blocked_role: "orchestrator" }), snap("OWN", "BLOCKED:needs_input", { blocked_role: "worker" })];
    panel.snoozed = { PARKED: later, OWN: later };
    panel.dataRev++;
    panel.render(cx);
    assert.deepEqual([panel.viewCache.chips.map((c) => [c.label, c.blocked]), panel.viewCache.pending], [[["All", 1], ["r", 1]], 1]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Threads: Live and Unverified open, Unverified behind +N older; Verified and Snoozed fold to one header row (panel and web)", () => {
  const src = readFileSync(new URL("../mods/spec01-panel/main.js", import.meta.url), "utf8");
  const body = src.match(/^  body\s*\([^)]*\)\s*\{([\s\S]*?)^  \}/m)?.[1] ?? "";
  const folded = body.match(/const foldedOrder = (\[[^\n]*\]);/)?.[1];
  assert.ok(folded, "foldedOrder found");
  assert.deepEqual(JSON.parse(folded).map(([k]) => k), ["verified", "snoozed"]);
  assert.ok(body.includes('this.deliverableSection("live", "Live", groups.live, now'));
  assert.ok(body.includes('this.deliverableSection("unverified", "Unverified", groups.unverified, now, { first: !live, fresh: freshCount(groups.unverified, now) })'));
  assert.ok(src.includes("+${rest} older"), "Herdr: one +N older row");
  const web = readFileSync(new URL("../web/src/work.jsx", import.meta.url), "utf8");
  const FOLDED = web.match(/^const FOLDED = (\[[^\n]*\]);/m)?.[1];
  assert.deepEqual(JSON.parse(FOLDED).map(([k]) => k), ["verified", "snoozed"]);
  assert.ok(web.includes('{section("unverified", "Unverified", false, freshCount(groups().unverified, props.act.now))}') && web.includes("+${slice().rest} older"), "web: Unverified open up to its fresh rows");
  for (const old of ["Stalled", "Recent", '"Older"', "Queued", '"Active"', '"Done"', "inProgress", "goalText"]) assert.ok(!web.includes(old), "web has no " + old);
});

test("lru holds its entry and byte budgets, drops what was used longest ago, and refuses what is larger than the whole budget", () => {
  const dropped = [], c = lru({ entries: 3, bytes: 10, weigh: (k, v) => v.length, onDrop: (k) => dropped.push(k) });
  for (const k of ["a", "b", "c"]) c.set(k, "xx");
  c.get("a"); c.set("d", "xx");
  assert.deepEqual([[...c.all()].map(([k]) => k), dropped, c.bytes], [["c", "a", "d"], ["b"], 6]);
  c.set("e", "x".repeat(8));
  assert.deepEqual([[...c.all()].map(([k]) => k), dropped, c.bytes], [["d", "e"], ["b", "c", "a"], 10]);
  c.set("huge", "x".repeat(11)); c.set("d", "x");
  assert.deepEqual([c.get("huge"), c.size, c.bytes], [undefined, 2, 9]);
  c.delete("e"); c.delete("e");
  assert.deepEqual([c.size, c.bytes], [1, 1]);
});

test("a compact row draws the card its events would: same group, summary event, count, artifacts and past worker, live or not", () => {
  const url = "https://x.example/pull/1";
  const list = [ev("e1", "orchestrator", "dispatch", { assignee: { worker: "w", terminal: "t9" } }), ev("e2", "worker", "evidence", { terminal: "t9", body: "Done", evidence: { cmd: "bun test " + "x".repeat(300), exit: 0, head: "abc1234def", summary: "PR " + url } })];
  const full = snap("a", "OPEN", { terminal: "t9", events: 2, artifacts: [{ url, label: "PR", ts: "2026-12-07T00:00:00Z" }, { url: "https://x.example/preview", label: "preview", ts: "2026-12-06T00:00:00Z" }] });
  const row = compactThread(full, list), cardOf = (t, events) => { const g = deliverableGroups([t], events, { now: Date.now() }); return [["live", "unverified", "verified"].find((k) => g[k].length), ...["live", "unverified", "verified"].flatMap((k) => g[k]).map((c) => [c.event.id, c.count, c.artifacts.map((a) => a.url)])]; };
  assert.deepEqual(cardOf(row, {}), cardOf(full, { a: list }));
  assert.equal(row.latest.evidence.cut, true);
  assert.equal(evidenceUrl(row.latest.evidence), url);
  assert.equal("needs" in row, false);
  const [live] = withLive([row], { t9: "working" });
  assert.deepEqual([live.status, live.terminal_status, threadState(live)], ["LIVE:t9", "working", "live"]);
  assert.equal(withLive([row], { t1: "working" })[0], row);
  assert.equal(withLive([{ ...row, status: "BLOCKED:needs_input", blocked_kind: "needs_input" }], { t9: "idle" })[0].status, "BLOCKED:needs_input");
});
