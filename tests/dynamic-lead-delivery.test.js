import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../cli/feed.js";
import { orchPlan, startOrch } from "../cli/orch.js";
import { liveSnapshot } from "../cli/notify-queue.js";
import { readEvents } from "../cli/ledger.js";
import { human } from "./human.js";

function fakeHc(terms = {}) {
  const calls = [];
  const exec = async (cmd) => {
    calls.push(cmd.slice(1));
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: Object.entries(terms).map(([address, s]) => ({ address, state: "live", ...(typeof s === "string" ? { status: s } : s) })) }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { terms, calls, exec, sends: () => calls.filter((c) => c[0] === "send") };
}
const tempFile = () => join(mkdtempSync(join(tmpdir(), "lead-delivery-")), "loomr.db");
const mark = (file, terminal, ts, repo = "app") => {
  mkdirSync(join(dirname(file), "orchestrators"), { recursive: true });
  writeFileSync(join(dirname(file), "orchestrators", terminal), JSON.stringify({ terminal, repo, agent: "claude", ts }) + "\n");
};
const iso = (ms) => new Date(ms).toISOString();
const PAST = Date.now() - 3_600_000, FUTURE = Date.now() + 3_600_000;

async function setup(terms, from = "t1") {
  const file = tempFile(), hc = fakeHc(terms);
  const as = (terminal, extra = {}) => (args) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "x", ...(terminal ? { FEED_TERMINAL: terminal } : {}), ...extra }, exec: hc.exec, stdin: () => "" });
  await as(from)(["post", "--repo", "app", "--title", "T", "--thread", "T"]);
  await as(from)(["dispatch", "T", "--worker", "w", "--terminal", "w1", "--runtime", "hc", "--accept", "go"]);
  hc.calls.length = 0;
  const worker = as("w1");
  return {
    file, hc, as,
    evidence: (summary = "green") => worker(["reply", "T", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "abc1234", "--summary", summary, "done"]),
    blocked: (text = "drop it?") => worker(["reply", "T", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "A", "--option", "B", "--recommend", "A", text]),
    answer: (text = "pick A", thread = "T") => human(file, thread, text, { exec: hc.exec }),
    decision: (text = "use B") => as("t2")(["reply", "T", "--kind", "decision", "--role", "lead", text]),
  };
}
const to = (hc) => hc.sends().map((c) => c[1]);

test("(a) the dispatcher exited: evidence, blocked and a human's answer reach the repo's new live Lead", async () => {
  const s = await setup({ t1: "idle", w1: "working" });
  delete s.hc.terms.t1;
  s.hc.terms.t2 = "idle";
  mark(s.file, "t1", iso(PAST));
  mark(s.file, "t2", iso(FUTURE));
  expect((await s.evidence("e1")).out).toContain("notified t2");
  expect((await s.blocked("drop it?")).out).toContain("notified t2");
  delete s.hc.terms.w1;
  expect((await s.answer("pick A")).sent).toBeNull();
  expect(s.hc.sends()).toEqual([
    ["send", "t2", "<loomr> T evidence ready (e1) · loomr show T"],
    ["send", "t2", "<loomr> T BLOCKED:awaiting_approval (drop it?) · loomr show T"],
    ["send", "t2", "<loomr> T human answered (pick A) · worker w1 is offline · loomr show T"],
  ]);
});

test("(a) only a guarded Lead takes over: an unmarked agent in the repo's checkout may be a person's own session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lead-repo-")), repo = join(dir, "app");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const s = await setup({ t1: "idle", w1: "working" });
  delete s.hc.terms.t1;
  s.hc.terms.t2 = { status: "idle", agent: "claude-code", cwd: repo };
  expect((await s.evidence()).out).not.toContain("notified");
  expect(s.hc.sends()).toEqual([]);
  mark(s.file, "t3", iso(PAST)); s.hc.terms.t3 = { status: "idle", agent: "claude-code", cwd: repo };
  expect((await s.evidence()).out).toContain("notified t3");
  expect(to(s.hc)).toEqual(["t3"]);
});

test("(b) loomr lead --force adds a peer: the Lead that sent the thread keeps its notices while the newer one runs", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  const cwd = mkdtempSync(join(tmpdir(), "lead-cwd-")), env = { FEED_FILE: s.file };
  const lead = (terminal, now, spawn) => startOrch(orchPlan({ agent: "claude", repo: "app", cwd, brief: "", guard: { session: terminal, terminal, own: false } }), { file: s.file, env, now, spawn });
  const outs = [];
  await lead("t1", PAST, async () => {
    outs.push((await s.evidence("before t2")).out);
    await lead("t2", PAST + 60_000, async () => {
      outs.push((await s.evidence("after t2")).out, (await s.blocked("ok?")).out);
      expect((await s.answer("go")).sent).toBe("w1");
    });
    outs.push((await s.evidence("t2 gone")).out);
  });
  expect(outs.map((o) => o.split("\n").find((l) => l.startsWith("notified")))).toEqual(Array(4).fill("notified t1"));
});

test("T1/T3 peer Leads: each is told of the threads it sent, dispatched or only posted, whoever started last; once one exits its threads go to the other", async () => {
  for (const newer of ["t1", "t2"]) {
    const s = await setup({ t1: "idle", t2: "idle", w1: "working", w2: "working" });
    for (const t of ["t1", "t2"]) mark(s.file, t, iso(t === newer ? FUTURE : PAST));
    await s.as("t2")(["post", "--repo", "app", "--title", "U", "--thread", "U"]);
    await s.as("t2")(["dispatch", "U", "--worker", "w", "--terminal", "w2", "--runtime", "hc", "--accept", "go"]);
    for (const t of ["t1", "t2"]) await s.as(t)(["post", "--repo", "app", "--title", "P" + t, "--thread", "P" + t]);
    const say = async (thread, terminal) => (await s.as(terminal)(["reply", thread, "--kind", "evidence", "--role", "worker", "--cmd", "x", "--exit", "0", "--head", "abc1234", "done"])).out.split("\n").find((l) => l.startsWith("notified"));
    const all = async () => [await say("T", "w1"), await say("U", "w2"), await say("Pt1", "w1"), await say("Pt2", "w2")];
    expect([newer, await all()]).toEqual([newer, ["notified t1", "notified t2", "notified t1", "notified t2"]]);
    delete s.hc.terms.t1;
    expect([newer, await all()]).toEqual([newer, Array(4).fill("notified t2")]);
  }
});

test("T3: with the sender gone, its thread goes to the Lead that started last", async () => {
  const s = await setup({ t1: "idle", t2: "idle", t3: "idle", w1: "working" });
  mark(s.file, "t1", iso(FUTURE)); mark(s.file, "t2", iso(PAST + 1000)); mark(s.file, "t3", iso(PAST));
  delete s.hc.terms.t1;
  expect((await s.evidence()).out).toContain("notified t2");
});

test("(b) a guarded Lead that started before the dispatch does not take the dispatcher's notices", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  mark(s.file, "t2", iso(PAST));
  expect((await s.evidence()).out).toContain("notified t1");
  mark(s.file, "t2", iso(FUTURE));
  expect((await s.evidence()).out).toContain("notified t2");
  expect(to(s.hc)).toEqual(["t1", "t2"]);
});

test("(b) of two live guarded Leads, the dispatcher keeps the thread when it is the newer one", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  mark(s.file, "t1", iso(FUTURE));
  mark(s.file, "t2", iso(PAST));
  expect((await s.evidence()).out).toContain("notified t1");
  expect(to(s.hc)).toEqual(["t1"]);
});

test("(c) a thread dispatched from no terminal still reaches the repo's live Lead", async () => {
  const s = await setup({ t2: "idle", w1: "working" }, null);
  mark(s.file, "t2", iso(PAST));
  expect((await s.evidence("e")).out).toContain("notified t2");
  expect((await s.blocked("b?")).out).toContain("notified t2");
  delete s.hc.terms.w1;
  expect((await s.answer("a")).sent).toBeNull();
  expect(to(s.hc)).toEqual(["t2", "t2", "t2"]);
});

test("(c) a Lead of another repo is never told", async () => {
  const s = await setup({ t2: "idle", w1: "working" }, null);
  mark(s.file, "t2", iso(PAST), "other");
  const r = await s.evidence();
  expect(r.code).toBe(0);
  expect(r.out).not.toContain("notified");
  expect(s.hc.sends()).toEqual([]);
});

test("no live Lead for the repo and a dead dispatcher: the reply is recorded, nothing is sent, nothing throws", async () => {
  const s = await setup({ t1: "idle", w1: "working" });
  delete s.hc.terms.t1; delete s.hc.terms.w1;
  mark(s.file, "t1", iso(PAST));
  for (const r of [await s.evidence(), await s.blocked()]) {
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("notified");
  }
  expect((await s.answer()).sent).toBeNull();
  expect(s.hc.sends()).toEqual([]);
});

test("a Lead is never told of its own reply, and a Lead that is the thread's own terminal gets the answer once, as its worker", async () => {
  const s = await setup({ t2: "idle", w1: "working" });
  mark(s.file, "t2", iso(FUTURE));
  await s.as("t2")(["reply", "T", "--kind", "evidence", "--cmd", "x", "--exit", "0", "--head", "abc1234", "done"]);
  expect(s.hc.sends()).toEqual([]);
  await s.as("t2")(["post", "--repo", "app", "--title", "Q", "--thread", "Q"]);
  await s.as("t2")(["dispatch", "Q", "--worker", "lead", "--terminal", "t2", "--runtime", "hc", "--accept", "go"]);
  s.hc.calls.length = 0;
  expect((await s.answer("A", "Q")).sent).toBe("t2");
  expect(s.hc.sends()).toEqual([["send", "t2", "<loomr> Q human reply (A) · loomr body " + readEvents(s.file).at(-1).id]]);
});

test("(e) a decision goes to the worker, never to a Lead, even when the worker is gone", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  mark(s.file, "t2", iso(FUTURE));
  const d = await s.decision("use B");
  expect(d.out).toContain("notified w1");
  expect(s.hc.sends()).toEqual([["send", "w1", "<loomr> T lead decision (use B) · loomr body " + d.out.split(" ")[1]]]);
  delete s.hc.terms.w1; s.hc.calls.length = 0;
  const r = await s.decision("use C");
  expect(r.code).toBe(0);
  expect(r.out).not.toContain("notified");
  expect(r.out).toContain("recorded only, worker w1 is offline");
  expect(s.hc.sends()).toEqual([]);
});

test("liveSnapshot.lead: one hc ls per snapshot; preferred kept, superseded, or replaced; null with nobody live", async () => {
  const file = tempFile(), hc = fakeHc({ t1: "working", t2: "idle", t3: "idle", t4: { status: "working", agent: "claude-code", cwd: "/x/app" } });
  mark(file, "t2", iso(PAST + 1000));
  mark(file, "t3", iso(PAST + 2000));
  const snap = liveSnapshot({ file, exec: hc.exec });
  expect(await snap.lead({ repo: "app", preferred: "t1", since: iso(PAST) })).toEqual({ to: "t3", runtime: "hc", status: "idle" });
  expect(await snap.lead({ repo: "app", preferred: "t1", since: iso(FUTURE) })).toEqual({ to: "t1", runtime: "hc", status: "working" });
  expect(await snap.lead({ repo: "app", preferred: "t1" })).toEqual({ to: "t1", runtime: "hc", status: "working" });
  expect(await snap.lead({ repo: "app", preferred: "t2" })).toEqual({ to: "t2", runtime: "hc", status: "idle" });
  expect(await snap.lead({ repo: "app", preferred: "t3" })).toEqual({ to: "t3", runtime: "hc", status: "idle" });
  expect(await snap.lead({ repo: "app", preferred: "gone" })).toEqual({ to: "t3", runtime: "hc", status: "idle" });
  expect(await snap.lead({ repo: "app" })).toEqual({ to: "t3", runtime: "hc", status: "idle" });
  expect(await snap.lead({ repo: "none", preferred: "gone" })).toBeNull();
  expect(await snap.lead({ repo: null, preferred: "t1" })).toEqual({ to: "t1", runtime: "hc", status: "working" });
  expect(hc.calls.filter((c) => c[0] === "ls").length).toBe(1);
});
