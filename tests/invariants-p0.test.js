import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readEvents, readThreads } from "../cli/ledger.js";
import { foldThreads, sameHead } from "../core/ledger.js";
import { run } from "../cli/feed.js";
import { drainOutboxes } from "../cli/commands.js";
import { drainOutbox, outboxRoot, prepareOutbox, writeOutboxDraft } from "../cli/confine.js";
import { startLoops } from "../cli/serve-loop.js";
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
  const ask = (t, question = "approve?") => worker(t, "--kind", "blocked", "--blocked-kind", "awaiting_approval", question);
  const human = (t, ...words) => cli(["reply", t, "--kind", "reply", "--role", "human", ...words], { FEED_AUTHOR: "victor" });
  const thread = (t) => foldThreads(readEvents(file)).find((x) => x.thread === t), bodies = () => readEvents(file).map((e) => e.body);
  return { file, env, boxes, cli, worker, evidence, ask, human, thread, bodies };
}

test("R-d: a worker's own reply under its approval question, and a Lead's, leave it open: only a human approves, and for the head it asks about", async () => {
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

test("F-b: a verify clears an earlier approval question (preserving approval_asked), a post-verify approval stays in Inbox, and an unpinned refusal records no approval", async () => {
  const d = await desk("G");
  await d.evidence("G", H1); await d.ask("G");
  await d.cli(["verify", "--thread", "G", "--", "true"]);
  expect(d.thread("G")).toMatchObject({ verified: true, status: "VERIFIED:" + H1.slice(0, 7), blocked_kind: null, approval_asked: true, approval: null });
  await d.cli(["reply", "G", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "post-verify approve?"]);
  expect(d.thread("G")).toMatchObject({ verified: true, status: "BLOCKED:awaiting_approval", blocked_head: H1 });
  await d.human("G", "do NOT merge this yet");
  const last = readEvents(d.file).at(-1);
  expect([last.approval_of, last.approved_head]).toEqual([undefined, undefined]);
  expect(d.thread("G")).toMatchObject({ blocked_kind: null, approval: null });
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

const META = { thread: "T1", attempt: "a1", author: "claude-T1", repo: "proj", role: "worker" };
test("C-a.5: a directory, or a dir nobody may read, in a worker's outbox is refused and removed, and the drafts beside it still post", async () => {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), "p0-outbox-"))), "outbox"), box = prepareOutbox(root, "a1", META), posted = [];
  mkdirSync(join(box, "aaa.json", "deep"), { recursive: true }); writeFileSync(join(box, "aaa.json", "deep", "x"), "x");
  mkdirSync(join(box, "bbb.json")); chmodSync(join(box, "bbb.json"), 0o000);
  writeOutboxDraft(box, { kind: "progress", body: "still here" });
  const out = await drainOutbox(root, { append: async (f) => { posted.push(f.body); return f; } });
  expect(posted).toEqual(["still here"]);
  expect(out.refused.map((x) => [x.file.slice(box.length + 1), x.why])).toEqual([["aaa.json", "not a regular file"], ["bbb.json", "not a regular file"]]);
  expect(readdirSync(box)).toEqual([]);
});

test("C-a.5e: a worker's mkdir in its outbox stops no drain, of its thread or another; a drain that fails stops no tick and drops no draft", async () => {
  const d = await desk("G", "X"), root = outboxRoot(d.file);
  mkdirSync(join(d.boxes.G, "zzz.json"));
  writeOutboxDraft(d.boxes.X, { kind: "progress", body: "in the next box" });
  expect((await d.worker("G", "--kind", "progress", "beside the dir")).refused.map((x) => x.why)).toEqual(["not a regular file"]);
  expect([existsSync(join(d.boxes.G, "zzz.json")), d.bodies().slice(-2)]).toEqual([false, ["beside the dir", "in the next box"]]);
  writeOutboxDraft(d.boxes.X, { kind: "progress", body: "kept" });
  chmodSync(root, 0o000);
  let ticks = 0;
  const loops = startLoops({ file: d.file, env: d.env, exec: quietExec, chat: { watch() {} }, nudgeEveryMs: 0, notifyFlushMs: 5, flush: async () => { ticks++; }, outlineFlushMs: 0, observeMs: 0, updateMs: 0 });
  const until = async (done) => { for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(5); expect(done()).toBe(true); };
  try {
    await expect(drainOutboxes(d.file)).rejects.toThrow(/EACCES|permission denied/i);
    await until(() => ticks > 1);
    expect(d.bodies()).not.toContain("kept");
    chmodSync(root, 0o700);
    await until(() => d.bodies().includes("kept"));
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
