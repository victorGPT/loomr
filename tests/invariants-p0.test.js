import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readEvents, readThread, readThreads } from "../cli/ledger.js";
import { approvedBy } from "../core/contract.js";
import { foldThreads, sameHead } from "../core/ledger.js";
import { run } from "../cli/feed.js";
import { drainOutboxes } from "../cli/commands.js";
import { drainOutbox, outboxRoot, prepareOutbox, writeOutboxDraft } from "../cli/confine.js";
import { startLoops } from "../cli/serve-loop.js";
import { human, postReply } from "./human.js";
import { seed } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

const H1 = "1a".repeat(20), H2 = "2b".repeat(20), quietExec = async () => ({ code: 1, stdout: "", stderr: "" });
async function desk(...threads) {
  const file = join(realpathSync(mkdtempSync(join(tmpdir(), "p0-"))), "state/loomr.db"), boxes = {};
  const env = { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_LIVE: "", LOOM_NO_NOTIFY: "1" };
  const cli = (args, more = {}) => run(args, { env: { ...env, ...more }, ...stand(args, quietExec), stdin: () => "" });
  for (const t of threads) {
    await cli(["post", "--repo", "app", "--title", "Goal " + t, "--thread", t]);
    await cli(["dispatch", t, "--worker", "w-" + t, "--terminal", "t-" + t, "--accept", "go"]);
    boxes[t] = prepareOutbox(outboxRoot(file), t.toLowerCase() + "-launch", { thread: t, attempt: "launch", author: "w-" + t, repo: "app" });
  }
  const worker = async (t, ...args) => { await cli(["reply", t, ...args], { LOOMR_OUTBOX: boxes[t], FEED_THREAD: t, FEED_AUTHOR: "w-" + t, FEED_TERMINAL: "t-" + t }); return drainOutboxes(file); };
  const evidence = (t, head) => worker(t, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "done");
  const card = (question, options) => ["--kind", "blocked", "--blocked-kind", "awaiting_approval", ...options.flatMap((o) => ["--option", o]), question];
  const ask = (t, question = "approve?", ...options) => cli(["reply", t, "--role", "lead", ...card(question, options)]);
  const workerAsk = (t, question = "approve?") => seed(file, makeEvent({ kind: "blocked", blocked_kind: "awaiting_approval", blocked_head: thread(t).evidence_head, role: "worker", author: "w-" + t, repo: "app", thread: t, body: question }));
  const thread = (t) => foldThreads(readEvents(file)).find((x) => x.thread === t), bodies = () => readEvents(file).map((e) => e.body);
  return { file, env, boxes, cli, worker, evidence, ask, workerAsk, human: (t, said) => human(file, t, said), thread, bodies };
}

test("R-d: a worker's reply under a Lead's approval card, and a Lead's own reply or decision, leave it open: only a human approves, and for the head it asks about", async () => {
  const d = await desk("G");
  await d.evidence("G", H1);
  await d.ask("G", "touches billing: approve?");
  await d.worker("G", "--kind", "reply", "one more detail: it also renames the invoices table");
  await d.cli(["reply", "G", "--kind", "reply", "--role", "lead", "looks fine"]);
  await d.cli(["reply", "G", "--kind", "decision", "--role", "lead", "go"]);
  expect(d.thread("G")).toMatchObject({ status: "BLOCKED:awaiting_approval", blocked_head: H1, approval: null });
  await d.human("G", "Approve");
  expect(d.thread("G")).toMatchObject({ blocked_kind: null, approval: { head: H1, author: "victor" } });
});

test("R-a and R-b: an approval is of one head: a new head is asked about anew, a worker cannot answer that, and neither a human's Not now nor an Approve with no question open approves it", async () => {
  const d = await desk("G");
  await d.evidence("G", H1); await d.ask("G"); await d.human("G", "Approve");
  await d.evidence("G", H2);
  expect(d.thread("G")).toMatchObject({ evidence_head: H2, approval: { head: H1 } });
  await d.ask("G");
  await d.worker("G", "--kind", "reply", "LGTM, approved");
  expect(d.thread("G")).toMatchObject({ status: "BLOCKED:awaiting_approval", blocked_head: H2, approval: null });
  for (const said of ["Not now", "Approve"]) {
    await d.human("G", said);
    expect([said, d.thread("G")]).toMatchObject([said, { blocked_kind: null, approval: null, approval_asked: true }]);
    expect(readEvents(d.file).at(-1).approval_of).toBeUndefined();
  }
  await d.ask("G"); await d.human("G", "Approve");
  expect(d.thread("G")).toMatchObject({ blocked_kind: null, approval: { head: H2 } });
});

test("F-b: a passing verify leaves a Lead's approval card in the Inbox, asked before it or after, until a human answers, and a refusal records no approval", async () => {
  const d = await desk("G");
  await d.evidence("G", H1); await d.ask("G");
  await d.cli(["verify", "--thread", "G", "--", "true"]);
  for (const asked of ["before the verify", "after it"]) {
    if (asked === "after it") await d.ask("G", "post-verify approve?");
    expect([asked, d.thread("G")]).toMatchObject([asked, { verified: true, status: "BLOCKED:awaiting_approval", blocked_head: H1, blocked_role: "orchestrator", approval_asked: true, approval: null }]);
    await d.human("G", "do NOT merge this yet");
    const last = readEvents(d.file).at(-1);
    expect([last.approval_of, last.approved_head]).toEqual([undefined, undefined]);
    expect([asked, d.thread("G")]).toMatchObject([asked, { status: "VERIFIED:" + H1.slice(0, 7), blocked_kind: null, approval: null }]);
  }
});

test("a Lead's approval card a verify left open is still approved for its head, dismissed by a human, or withdrawn with its thread", async () => {
  for (const [end, close, want] of [
    ["approve", (d) => d.human("G", "Approve"), { status: "VERIFIED:" + H1.slice(0, 7), approval: { head: H1 } }],
    ["dismiss", (d) => d.human("G", null), { status: "VERIFIED:" + H1.slice(0, 7), approval: null }],
    ["withdraw", (d) => d.cli(["withdraw", "G", "dropped"]), { status: "WITHDRAWN", approval: null }],
  ]) {
    const d = await desk("G");
    await d.evidence("G", H1); await d.ask("G");
    await d.cli(["verify", "--thread", "G", "--", "true"]);
    await d.cli(["reply", "G", "--kind", "decision", "--role", "lead", "go"]);
    expect([end, d.thread("G")]).toMatchObject([end, { verified: true, status: "BLOCKED:awaiting_approval" }]);
    await close(d);
    expect([end, d.thread("G")]).toMatchObject([end, { blocked_kind: null, blocked_role: null, ...want }]);
  }
});

test("a worker's awaiting_approval already in the log is the Lead's to settle: a Lead's decision or reply closes it, a passing verify clears it, and none of them approves", async () => {
  for (const [way, settle] of [
    ["decision", (d) => d.cli(["reply", "G", "--kind", "decision", "--role", "lead", "Approve"])],
    ["reply", (d) => d.cli(["reply", "G", "--kind", "reply", "--role", "lead", "Approve"])],
    ["verify", (d) => d.cli(["verify", "--thread", "G", "--", "true"])],
  ]) {
    const d = await desk("G");
    await d.evidence("G", H1); d.workerAsk("G");
    expect([way, d.thread("G")]).toMatchObject([way, { status: "BLOCKED:awaiting_approval", blocked_role: "worker" }]);
    await settle(d);
    expect([way, d.thread("G")]).toMatchObject([way, { verified: way === "verify", blocked_kind: null, blocked_event_id: null, blocked_role: null, approval_asked: true, approval: null }]);
  }
});

test("a worker's blocked never replaces a Lead's approval card: the event is logged, the card still asks, and only a Lead's newer card takes its place", async () => {
  const d = await desk("G");
  await d.evidence("G", H1); await d.ask("G", "ship it?", "Approve", "Hold");
  const card = d.thread("G");
  for (const kind of ["needs_input", "awaiting_approval"]) {
    if (kind === "needs_input") await d.worker("G", "--kind", "blocked", "--blocked-kind", kind, "--dead-end", "tried it; failed because of X", "which way?");
    else d.workerAsk("G");
    expect([kind, readEvents(d.file).at(-1)]).toMatchObject([kind, { kind: "blocked", role: "worker", blocked_kind: kind }]);
    const t = d.thread("G");
    for (const field of Object.keys(card).filter((f) => f.startsWith("blocked_"))) expect([kind, field, t[field]]).toEqual([kind, field, card[field]]);
    expect(t.dead_ends.map((x) => x.text)).toEqual(["tried it; failed because of X"]);
  }
  await d.ask("G", "ship it now?");
  const newer = d.thread("G");
  expect([newer.blocked_event_id === card.blocked_event_id, newer.blocked_reason]).toEqual([false, "ship it now?"]);
  await d.human("G", "Approve");
  expect(d.thread("G")).toMatchObject({ blocked_kind: null, approval: { event_id: newer.blocked_event_id, head: H1 } });
  d.workerAsk("G");
  expect(d.thread("G")).toMatchObject({ blocked_kind: "awaiting_approval", blocked_role: "worker" });
});

test("a snapshot whose question names no role is a human's card: neither a Lead's decision nor a verify closes it", () => {
  const e = (n, kind, extra) => ({ id: "e" + n, ts: new Date(1_700_000_000_000 + n * 1000).toISOString(), thread: "G", repo: "app", role: "orchestrator", author: "a", terminal: null, body: kind, needs: [], parent_thread: null, evidence: null, options: null, ...extra, kind });
  const [t] = foldThreads([e(1, "intent", { title: "G" }), e(2, "evidence", { role: "worker", evidence: { cmd: "check", exit: 0, head: H1 } }), e(3, "blocked", { role: undefined, blocked_kind: "awaiting_approval" }),
    e(4, "decision", {}), e(5, "verify", { thread: null, role: "system", evidence: { cmd: "check", exit: 0, head: H1 } })]);
  expect(t).toMatchObject({ verified: true, status: "BLOCKED:awaiting_approval", blocked_role: null });
});

test("a worker's awaiting_approval, by the CLI or a hand-written draft, is a question to the Lead: a human's Approve on it approves no commit", async () => {
  for (const send of [(d) => d.worker("G", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--head", H1, "ship it?"),
    (d) => { writeOutboxDraft(d.boxes.G, { kind: "blocked", blocked_kind: "awaiting_approval", blocked_head: H1, body: "ship it?" }); return drainOutboxes(d.file); }]) {
    const d = await desk("G");
    await d.evidence("G", H1); await send(d);
    expect(d.thread("G")).toMatchObject({ status: "BLOCKED:needs_input", approval_asked: false, approval: null });
    await d.human("G", "Approve");
    expect([d.thread("G").approval, approvedBy([d.thread("G")], H1)]).toEqual([null, null]);
  }
});

test("a hand-written approval_of that names another question, or another head, or says no, approves nothing", async () => {
  for (const [wrong, approval] of [[{ approval_of: "e-not-the-question" }, null], [{ approved_head: H2 }, null], [{ body: "Not now" }, null], [{}, { head: H1 }]]) {
    const d = await desk("G");
    await d.evidence("G", H1); await d.ask("G");
    const asked = readEvents(d.file).findLast((e) => e.kind === "blocked");
    seed(d.file, makeEvent({ kind: "reply", role: "human", author: "v", repo: "app", thread: "G", body: "Approve", approval_of: asked.id, approved_head: asked.blocked_head, ...wrong }));
    expect([wrong, d.thread("G")]).toMatchObject([wrong, { blocked_kind: null, approval }]);
  }
});

test("an answer approves only as the card's one option that starts with Approve (or 批准), or as that word alone; every other answer closes the card and approves nothing, in the event and in the fold", async () => {
  const d = await desk("G");
  await d.evidence("G", H1);
  for (const [said, yes, ...options] of [
    ["Approve", true], ["approved.", true], ["  APPROVE! ", true], ["批准", true], ["批准。", true], ["Approve", true, "Approve", "Hold"],
    ["Approve and ship today", true, "Approve and ship today", "Hold"], ["批准合入 #3234", true, "批准合入 #3234", "打回修改"],
    ["打回修改", false, "批准合入 #3234", "打回修改"], ["Hold", false, "Approve", "Hold"], ["2. Redraw the ring", false, "2. Redraw the ring", "3. Ship it as it is"],
    ["Approve, but fix the title first", false, "Approve", "Hold"], ["Approve and ship today", false], ["Approve?", false], ["Approver", false], ["批准前先改标题", false], ["不批准", false],
    ["Do not approve", false], ["ok", false], ["yes", false], ["Ship", false, "Ship", "Wait"],
    ["批准", true, "批准", "批准前先补测试"], ["批准前先补测试", false, "批准", "批准前先补测试"], ["批准前先补测试", false, "批准前先补测试", "打回修改"], ["批准之前先看截图", false, "批准之前先看截图", "打回修改"],
    ["Approve", true, "Approve", "Approve once the docs are in"], ["Approve once the docs are in", false, "Approve", "Approve once the docs are in"], ["Approve plan A", false, "Approve plan A", "Approve plan B"],
  ]) {
    await d.ask("G", "ship it?", ...options);
    const card = d.thread("G").blocked_event_id;
    await d.human("G", said);
    const last = readEvents(d.file).at(-1), t = d.thread("G");
    expect([said, options, last.approval_of, last.approved_head, t.blocked_kind, t.approval?.head]).toEqual([said, options, ...(yes ? [card, H1, null, H1] : [undefined, undefined, null, undefined])]);
  }
});

test("a card that abbreviates its thread's own commit asks about the whole of it, so its approval is of that commit; a --head too short to name one is refused: no card is written, and a draft's thread is told", async () => {
  const d = await desk("G");
  await d.evidence("G", H1);
  const card = ["--kind", "blocked", "--blocked-kind", "awaiting_approval", "--head"], lead = (head) => d.cli(["reply", "G", ...card, head, "--role", "lead", "ship it?"]);
  for (const head of [H1.slice(0, 7), H1.slice(0, 12), H1]) {
    await lead(head);
    expect([head, d.thread("G").blocked_head]).toEqual([head, H1]);
    await d.human("G", "Approve");
    expect([head, approvedBy([d.thread("G")], H1)?.thread]).toEqual([head, "G"]);
  }
  await lead(H2.slice(0, 7));
  expect(d.thread("G").blocked_head).toBe(H2.slice(0, 7));
  await d.human("G", "Approve");
  expect([approvedBy([d.thread("G")], H1), approvedBy([d.thread("G")], H2)]).toEqual([null, null]);
  const before = d.bodies();
  for (const head of [H1.slice(0, 6), "HEAD", "main-branch"]) for (const ask of [() => lead(head), () => d.worker("G", ...card, head, "ship it?")]) await expect(ask()).rejects.toThrow("--head");
  for (const head of [H1.slice(0, 6), "HEAD"]) {
    writeOutboxDraft(d.boxes.G, { kind: "blocked", blocked_kind: "awaiting_approval", blocked_head: head, body: "a draft no loomr wrote" });
    expect((await drainOutboxes(d.file)).refused.map((x) => x.why)).toEqual([expect.stringContaining("--head")]);
  }
  const now = d.bodies(), told = "refused and deleted an outbox draft of w-G: a card's --head is the sha it asks about";
  expect([now.slice(0, before.length), now.slice(before.length), readdirSync(d.boxes.G)]).toEqual([before, Array(2).fill(expect.stringContaining(told)), []]);
  expect(d.thread("G")).toMatchObject({ blocked_kind: null, approval: { head: H2.slice(0, 7) } });
});

test("I3: in every one of the 720 orders of evidence, verify and card at H1, its approval, then evidence and verify at H2, no H1 approval ever approves H2, and H1 is approved exactly while the answered card's commit is the evidence", async () => {
  const file = join(realpathSync(mkdtempSync(join(tmpdir(), "p0-orders-"))), "loomr.db"), env = { FEED_FILE: file, FEED_AUTHOR: "w", FEED_LIVE: "", LOOM_NO_NOTIFY: "1" };
  const cli = (...args) => run(args, { env, exec: quietExec, stdin: () => "" });
  const orders = (left) => (left.length ? left.flatMap((x) => orders(left.filter((y) => y !== x)).map((rest) => [x, ...rest])) : [[]]);
  const all = orders(["evidence1", "verify1", "card1", "approve1", "evidence2", "verify2"]);
  expect([all.length, new Set(all.map(String)).size]).toEqual([720, 720]);
  seed(file, all.map((_, i) => makeEvent({ kind: "intent", role: "orchestrator", author: "lead", repo: "r" + i, thread: "T" + i, title: "t" })));
  const seen = { answered: 0, stale: 0, h1: 0, moved: 0 };
  for (const [i, order] of all.entries()) {
    const T = "T" + i, at = (step) => order.indexOf(step), cardOpen = (now) => {
      const head = at("evidence1") < now && !(at("evidence2") < now && at("evidence2") > at("evidence1")) ? "1" : at("evidence2") < now ? "2" : null, checked = head ? at("verify" + head) : -1;
      return at("card1") < now && !(checked < now && checked > at("evidence" + head) && checked > at("card1"));
    };
    let card = "e-no-card-yet", answered = false;
    for (const [now, step] of order.entries()) {
      const head = step.endsWith("1") ? H1 : H2;
      if (step.startsWith("evidence")) await cli("reply", T, "--kind", "evidence", "--cmd", "check", "--exit", "0", "--head", head, "done");
      else if (step.startsWith("verify")) seed(file, makeEvent({ kind: "verify", role: "system", author: "ci", repo: "r" + i, thread: null, evidence: { cmd: "check", exit: 0, head, summary: null } }));
      else if (step === "card1") card = (await cli("reply", T, "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--head", H1, "--option", "Approve", "--option", "Hold", "ship H1?")).event.id;
      else {
        answered = cardOpen(now);
        const r = await postReply(file, { thread: T, text: "Approve", expected_event_id: card, expected_head: H1 }, { env: { LOOM_NO_NOTIFY: "1" } });
        expect([order, r.status]).toEqual([order, answered ? 200 : 409]);
        seen[answered ? "answered" : "stale"]++;
      }
      const t = readThread(file, T), h1 = answered && now >= at("approve1") && t.evidence_head === H1;
      expect([order, now, approvedBy([t], H2), approvedBy([t], H1)?.thread]).toEqual([order, now, null, h1 ? T : undefined]);
      if (now === 5) { if (h1) seen.h1++; if (answered && t.evidence_head === H2) seen.moved++; }
    }
  }
  expect(seen.answered + seen.stale).toBe(720);
  expect(Math.min(seen.answered, seen.stale, seen.h1, seen.moved)).toBeGreaterThan(0);
  expect((await cli("approved", "--head", H2)).code).toBe(2);
  expect((await cli("approved", "--head", H1)).code).toBe(0);
  expect(readThreads(file).filter((t) => t.evidence_head === H2 && t.approval?.head === H2)).toEqual([]);
}, 60_000);

test("approved(H) is any open thread's: one of two threads on the same commit is enough, a retired one and a thread that moved on are not", async () => {
  const d = await desk("A", "B"), approved = (h) => approvedBy(readThreads(d.file), h)?.thread ?? null;
  for (const t of ["A", "B"]) await d.evidence(t, H1);
  await d.ask("B"); await d.human("B", "Approve");
  expect([approved(H1), approved(H2), approved(H1.slice(0, 7)), approved(""), approved(null)]).toEqual(["B", null, null, null, null]);
  await d.evidence("B", H2);
  expect([approved(H1), approved(H2)]).toEqual([null, null]);
  await d.evidence("B", H1);
  expect(approved(H1)).toBe("B");
  await d.cli(["withdraw", "B"]);
  expect(approved(H1)).toBeNull();
  await d.ask("A"); await d.human("A", "Approve");
  expect(approved(H1)).toBe("A");
});

const META = { thread: "T1", attempt: "a1", author: "claude-T1", repo: "proj", role: "worker" };
test("C-a.5: a directory, or a dir nobody may read, in a worker's outbox is refused and removed, and the drafts beside it still post", async () => {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), "p0-outbox-"))), "outbox"), box = prepareOutbox(root, "a1", META), posted = [];
  mkdirSync(join(box, "aaa.json", "deep"), { recursive: true }); writeFileSync(join(box, "aaa.json", "deep", "x"), "x");
  mkdirSync(join(box, "bbb.json")); chmodSync(join(box, "bbb.json"), 0o000);
  writeOutboxDraft(box, { kind: "progress", body: "still here" });
  const out = await drainOutbox(root, { check: () => {}, append: async (f) => { posted.push([f.role, f.body]); return f; } });
  expect(posted).toEqual([["worker", "still here"], ...["aaa.json", "bbb.json"].map((f) => ["system", `refused and deleted an outbox draft of claude-T1: not a regular file ("${f}")`])]);
  expect(out.refused.map((x) => [x.file.slice(box.length + 1), x.why])).toEqual([["aaa.json", "not a regular file"], ["bbb.json", "not a regular file"]]);
  expect(readdirSync(box)).toEqual([]);
});

test("C-a.5e: a worker's mkdir in its outbox stops no drain, of its thread or another; a drain that fails stops no tick and drops no draft", async () => {
  const d = await desk("G", "X"), root = outboxRoot(d.file);
  mkdirSync(join(d.boxes.G, "zzz.json"));
  writeOutboxDraft(d.boxes.X, { kind: "progress", body: "in the next box" });
  expect((await d.worker("G", "--kind", "progress", "beside the dir")).refused.map((x) => x.why)).toEqual(["not a regular file"]);
  expect([existsSync(join(d.boxes.G, "zzz.json")), d.bodies().slice(-3)]).toEqual([false, ["beside the dir", 'refused and deleted an outbox draft of w-G: not a regular file ("zzz.json")', "in the next box"]]);
  writeOutboxDraft(d.boxes.X, { kind: "progress", body: "kept" });
  chmodSync(root, 0o000);
  let ticks = 0;
  const loops = startLoops({ file: d.file, env: d.env, exec: quietExec, chat: { watch() {} }, nudgeEveryMs: 0, notifyFlushMs: 5, flush: async () => { ticks++; }, outlineFlushMs: 0, observeMs: 0, updateMs: 0 });
  const until = async (done) => { for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(5); expect(done()).toBe(true); };
  try {
    await expect(drainOutboxes(d.file)).rejects.toThrow(/EACCES|permission denied/i);
    await until(() => ticks > 1);
    await until(() => !loops.health().outbox.ok);
    expect(loops.health().outbox).toMatchObject({ last_ok: null, last_error: { message: expect.stringMatching(/EACCES|permission denied/i) } });
    expect(d.bodies()).not.toContain("kept");
    chmodSync(root, 0o700);
    await until(() => d.bodies().includes("kept"));
    await until(() => loops.health().outbox.ok);
  } finally { chmodSync(root, 0o700); loops.stop(); }
});

const A1 = "abcdefa111" + "1".repeat(30), A2 = "abcdefa222" + "2".repeat(30);
async function feedLog() {
  const file = join(mkdtempSync(join(tmpdir(), "p0-feed-")), "loomr.db"), env = { FEED_FILE: file, FEED_AUTHOR: "lead", LOOM_NO_NOTIFY: "1", FEED_LIVE: "" };
  const cli = async (...args) => { try { return await run(args, { env, ...stand(args, async () => ({ code: 1, stdout: "", stderr: "" })), stdin: () => "" }); } catch (e) { return { code: e.exit ?? 1, err: e.message }; } };
  const evidence = (t, head) => cli("reply", t, "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done");
  const threads = async () => Object.fromEntries(foldThreads(await readEvents(file)).map((t) => [t.thread, t]));
  for (const t of ["T1", "T2"]) await cli("post", "--repo", "proj", "--title", t, "--thread", t);
  return { file, cli, evidence, threads };
}

test("F-d: an abbreviation of two commits verifies neither, and verify refuses to write one", async () => {
  const f = await feedLog();
  await f.evidence("T1", A1); await f.evidence("T2", A2);
  expect(await f.cli("verify", "--repo", "proj", "--head", "abcdefa", "--", "true")).toMatchObject({ code: 2, err: expect.stringContaining("ambiguous") });
  seed(f.file, makeEvent({ kind: "verify", role: "system", author: "ci", repo: "proj", thread: null, evidence: { cmd: "check", exit: 0, head: "abcdefa", summary: null } }));
  let t = await f.threads();
  expect([t.T1.verified, t.T2.verified]).toEqual([false, false]);
  expect((await f.cli("verify", "--repo", "proj", "--head", "abcdefa111", "--", "true")).code).toBe(0);
  expect((await readEvents(f.file)).at(-1).evidence.head).toBe(A1);
  t = await f.threads();
  expect([t.T1.verified, t.T2.verified]).toEqual([true, false]);
});

test("F-h: a verify vouches only for the evidence written before it, on its own thread's commit", async () => {
  const f = await feedLog();
  await f.evidence("T1", A1);
  await f.cli("verify", "--thread", "T1", "--", "true");
  expect((await f.threads()).T1).toMatchObject({ verified: true, status: "VERIFIED:abcdefa" });
  await f.evidence("T2", A1.slice(0, 7));
  expect((await f.threads()).T2).toMatchObject({ verified: false, status: "STALE" });
  await f.evidence("T2", A1);
  expect((await f.threads()).T2.verified).toBe(false);
  await f.evidence("T1", A1);
  expect((await f.threads()).T1.verified).toBe(false);
  await f.cli("verify", "--thread", "T1", "--", "true");
  expect((await f.threads()).T1.verified).toBe(true);
});

const verified = async (f, id) => [(await f.threads())[id].verified, readThreads(f.file).find((t) => t.thread === id).verified];
test("I3: a thread is verified while the latest verify of its head passed and came after its evidence: pass, fail, pass, then new evidence", async () => {
  const f = await feedLog();
  await f.evidence("T1", A1);
  expect(await verified(f, "T1")).toEqual([false, false]);
  for (const [cmd, code, holds] of [["true", 0, true], ["false", 1, false], ["true", 0, true]]) {
    expect([cmd, (await f.cli("verify", "--thread", "T1", "--", cmd)).code, await verified(f, "T1")]).toEqual([cmd, code, [holds, holds]]);
  }
  await f.evidence("T1", A1);
  expect(await verified(f, "T1")).toEqual([false, false]);
  expect((await f.cli("verify", "--thread", "T1", "--", "true")).code).toBe(0);
  expect(await verified(f, "T1")).toEqual([true, true]);
});

test("I3 property: over random ledgers, verified ⇔ the latest verify of the thread's head has exit 0 and stands after its evidence, in the fold and in the store", async () => {
  let at = 11;
  const rnd = (n) => ((at = (at * 1103515245 + 12345) % 2147483648), (at >> 8) % n), seen = { true: 0, false: 0 };
  for (let trial = 0; trial < 12; trial++) {
    const f = await feedLog();
    for (let i = 0; i < 9; i++) {
      const id = ["T1", "T2"][rnd(2)], head = [A1, A2][rnd(2)], cmd = ["true", "true", "false"][rnd(3)];
      await [() => f.evidence(id, head), () => f.cli("verify", "--thread", id, "--", cmd), () => f.cli("verify", "--repo", "proj", "--head", head, "--", cmd)][i ? rnd(3) : 0]();
      const events = await readEvents(f.file);
      for (const t of ["T1", "T2"]) {
        const given = events.findLastIndex((e) => e.thread === t && e.kind === "evidence"), sha = events[given]?.evidence.head;
        const last = events.findLastIndex((e) => e.kind === "verify" && (e.thread === null || e.thread === t) && sameHead(e.evidence.head, sha)), holds = last > given && events[last].evidence.exit === 0;
        expect([trial, i, t, await verified(f, t)]).toEqual([trial, i, t, [holds, holds]]);
        seen[holds]++;
      }
    }
  }
  expect([seen.true > 20, seen.false > 20]).toEqual([true, true]);
}, 60_000);
