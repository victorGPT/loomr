import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../cli/feed.js";
import { orchPlan, startOrch } from "../cli/orch.js";
import { flushNotifyQueue, liveSnapshot, pidPath } from "../cli/notify-queue.js";
import { readEvents, readThread } from "../cli/ledger.js";
import { evidenceReason, stopVerdict } from "../cli/guard.js";
import { eventBodyText, postByline } from "../core/view.js";
import { spacesOf } from "../web/src/rail.js";
import { human } from "./human.js";
import { queued } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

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

test("handoff: the worker's evidence and questions reach the new Lead only, the Stop Hook moves with the thread, and nothing else on it changes", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  for (const [t, at] of [["t1", FUTURE], ["t2", PAST]]) {
    mark(s.file, t, iso(at));
    writeFileSync(join(dirname(s.file), "orchestrators", t), JSON.stringify({ terminal: t, repo: "app", agent: "claude", ts: iso(at), pid: process.pid }) + "\n");
  }
  const held = async (terminal) => (await stopVerdict(JSON.stringify({ session_id: terminal, cwd: "/x/app", last_assistant_message: "ok" }), s.file, { FEED_FILE: s.file, FEED_TERMINAL: terminal }, Date.now()))?.reason ?? null;
  const owed = evidenceReason(["T"]), kept = ({ dispatcher_terminal: _, updated: _u, events: _e, ...rest }) => rest;
  await s.evidence("e1");
  expect([await held("t1"), await held("t2")]).toEqual([owed, null]);
  const before = readThread(s.file, "T");
  expect(before.delivered_at).toBeString();
  s.hc.calls.length = 0;
  expect((await s.as("t1")(["handoff", "T", "--to", "t2"])).out).toContain("notified t2");
  const after = readThread(s.file, "T");
  expect([after.dispatcher_terminal, kept(after)]).toEqual(["t2", kept(before)]);
  expect(to(s.hc)).toEqual(["t2"]);
  expect([await held("t1"), await held("t2")]).toEqual([null, owed]);
  s.hc.calls.length = 0;
  await s.evidence("e2");
  await s.blocked();
  expect(to(s.hc)).toEqual(["t2", "t2"]);
  const asked = readThread(s.file, "T");
  await s.as("t2")(["handoff", "T", "--to", "t1"]);
  expect(kept(readThread(s.file, "T"))).toEqual(kept(asked));
  expect(asked.blocked_kind).toBe("awaiting_approval");
});

test("handoff: an approval outlives it, a Lead that takes a thread itself is not told, and a repeated key counts once", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  for (const t of ["t1", "t2"]) mark(s.file, t, iso(PAST));
  await s.evidence();
  await s.as("w1")(["reply", "T", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "Approve", "--option", "Hold", "ship?"]);
  await s.answer("Approve");
  const { approval } = readThread(s.file, "T");
  expect(approval).toMatchObject({ head: "abc1234" });
  s.hc.calls.length = 0;
  for (let i = 0; i < 2; i++) expect((await s.as("t2")(["handoff", "T", "--to", "t2", "--idempotency-key", "take-over"])).code).toBe(0);
  expect(readThread(s.file, "T")).toMatchObject({ approval, dispatcher_terminal: "t2", worker: "w", terminal: "w1" });
  expect(readEvents(s.file).filter((e) => e.kind === "handoff")).toHaveLength(1);
  expect(s.hc.sends()).toEqual([]);
});

test("handoff --body: the note is kept like a positional one, two notes are refused, and the views name the sender, not the Lead it goes to", async () => {
  const s = await setup({ t1: "idle", t2: "idle", w1: "working" });
  for (const t of ["t1", "t2"]) mark(s.file, t, iso(PAST));
  const before = readEvents(s.file).length;
  await expect(s.as("t1")(["handoff", "T", "--to", "t2", "--body", "a", "b"])).rejects.toMatchObject({ exit: 2, message: expect.stringMatching(/one note/) });
  expect(readEvents(s.file)).toHaveLength(before);
  await s.as("t1")(["handoff", "T", "--to", "t2", "--body", "yours now"]);
  const e = readEvents(s.file).at(-1), who = String(e.author).split(":").at(-1);
  expect(e).toMatchObject({ kind: "handoff", terminal: "t2", body: "yours now" });
  expect([postByline(e), eventBodyText(e)]).toEqual(["Lead " + who, "→ Lead t2 · yours now"]);
});

test("spacesOf: a worker sits under its live dispatcher; once that Lead or its parent closes, the first Lead left takes it", () => {
  const list = ["t1", "t2"].map((terminal) => ({ terminal, repo: "app", agent: "claude", guarded: true }));
  const under = (worker, extra = []) => {
    const terms = [...list.map((l) => ({ address: l.terminal, agent: l.agent, repo: "app" })), ...extra, { address: "w1", agent: "claude", repo: "app", thread: "T", ...worker }];
    return spacesOf(terms, list).get("app").orchs.find((o) => o.workers.some((x) => x.t.address === "w1"))?.id ?? null;
  };
  expect(under({ parent: "t1", dispatcher: "t2" })).toBe("t2");
  expect(under({ parent: null, dispatcher: "gone" })).toBe("t1");
  expect(under({ parent: "t2", dispatcher: "gone" })).toBe("t1");
  expect(under({ parent: "gone", dispatcher: "x" }, [{ address: "x", agent: "claude", repo: "app" }])).toBe("t1");
  expect(under({ parent: "t2" })).toBe("t2");
  expect(under({ parent: null })).toBe(null);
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

test("an owner marked with no pid (loomr guard on) whose terminal is back to a bare shell gets nothing: the live Lead does, and a shell never inherits, even as the main one", async () => {
  const s = await setup({ t1: { status: "idle", agent: "zsh" }, t2: { status: "idle", agent: "claude-code" }, t3: { status: "idle", agent: "zsh" }, w1: "working" });
  mark(s.file, "t1", iso(FUTURE)); mark(s.file, "t2", iso(PAST));
  writeFileSync(join(dirname(s.file), "orchestrators", "t3"), JSON.stringify({ terminal: "t3", repo: "app", agent: "claude", ts: iso(FUTURE), primary: true }) + "\n");
  expect((await s.evidence()).out).toContain("notified t2");
  expect((await s.blocked()).out).toContain("notified t2");
  s.hc.terms.t1.agent = "claude-code";
  expect((await s.evidence()).out).toContain("notified t1");
  s.hc.terms.t1.agent = s.hc.terms.t2.agent = "zsh";
  expect((await s.evidence()).out).not.toContain("notified");
  expect(to(s.hc)).toEqual(["t2", "t2", "t1"]);
});

test("a marker whose Lead process still runs keeps its notices, whatever program hc names in its terminal", async () => {
  const s = await setup({ t1: { status: "idle", agent: null }, t2: { status: "idle", agent: "claude-code" }, w1: "working" });
  mark(s.file, "t2", iso(FUTURE));
  writeFileSync(join(dirname(s.file), "orchestrators", "t1"), JSON.stringify({ terminal: "t1", repo: "app", agent: "claude", ts: iso(PAST), pid: process.pid }) + "\n");
  expect((await s.evidence()).out).toContain("notified t1");
});

test("a queued evidence notice is dropped once the Lead answered that evidence, and only then: not for a worker's note, nor for evidence posted after the answer", async () => {
  const lead = (s, ...args) => run(args, { env: { FEED_FILE: s.file, FEED_AUTHOR: "x", FEED_TERMINAL: "t1" }, ...stand(args, s.hc.exec), stdin: () => "" });
  const reply = (kind) => (s) => lead(s, "reply", "T", "--kind", kind, "--role", "lead", "seen");
  const acts = {
    reply: reply("reply"), decision: reply("decision"),
    dispatch: (s) => lead(s, "dispatch", "T", "--worker", "w", "--terminal", "w1", "--runtime", "hc", "--accept", "again", "--force"),
    "failed verify": (s) => lead(s, "verify", "--thread", "T", "--", "false"),
  };
  for (const [name, act] of Object.entries(acts)) {
    const s = await setup({ t1: "working", w1: "working" }), flush = () => flushNotifyQueue({ file: s.file, exec: s.hc.exec, idleBatchMs: 0 });
    writeFileSync(pidPath(s.file), String(process.pid));
    expect((await s.evidence("e1")).out).toContain("queued t1");
    await s.as("w1")(["reply", "T", "--kind", "progress", "still here"]);
    expect([name, await flush()]).toEqual([name, { sent: 0, dropped: 0, pending: 1 }]);
    await act(s);
    s.hc.terms.t1 = "idle"; s.hc.calls.length = 0;
    expect([name, await flush(), queued(s.file)]).toEqual([name, { sent: 0, dropped: 1, pending: 0 }, []]);
    await s.evidence("e2");
    expect([name, await flush()]).toEqual([name, { sent: 1, dropped: 0, pending: 0 }]);
    expect(s.hc.sends()).toEqual([["send", "t1", expect.stringContaining("T evidence ready (e2)")]]);
  }
});

test("a failed verify answers only the evidence before it, on its own thread: later evidence with no head is told, and so is another thread's evidence on the same head; one bound to no thread answers both", async () => {
  const rig = async () => {
    const s = await setup({ t1: "working", w1: "working" });
    writeFileSync(pidPath(s.file), String(process.pid));
    const verify = (...at) => { const args = ["verify", ...at, "--", "false"]; return run(args, { env: { FEED_FILE: s.file, FEED_AUTHOR: "x", FEED_TERMINAL: "t1" }, ...stand(args, s.hc.exec), stdin: () => "" }); };
    const flush = async () => { s.hc.terms.t1 = "idle"; s.hc.calls.length = 0; return [await flushNotifyQueue({ file: s.file, exec: s.hc.exec, idleBatchMs: 0 }), s.hc.sends().map((c) => c[2])]; };
    return { ...s, verify, flush };
  };
  const a = await rig();
  await a.evidence("e1");
  expect((await a.verify("--thread", "T")).code).toBe(1);
  await a.as("w1")(["reply", "T", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--summary", "e2", "done"]);
  expect(await a.flush()).toEqual([{ sent: 1, dropped: 1, pending: 0 }, [expect.stringContaining("T evidence ready (e2)")]]);
  for (const [at, out] of [[["--thread", "OTHER"], [{ sent: 1, dropped: 1, pending: 0 }, [expect.stringContaining("T evidence ready (mine)")]]], [["--repo", "app", "--head", "abc1234"], [{ sent: 0, dropped: 2, pending: 0 }, []]]]) {
    const b = await rig();
    await b.as("t1")(["post", "--repo", "app", "--title", "O", "--thread", "OTHER"]);
    expect((await b.as("t1")(["dispatch", "OTHER", "--worker", "v", "--terminal", "w2", "--runtime", "hc", "--accept", "go"])).code).toBe(0);
    await b.evidence("mine");
    await b.as("w2")(["reply", "OTHER", "--kind", "evidence", "--role", "worker", "--cmd", "x", "--exit", "0", "--head", "abc1234", "--summary", "theirs", "done"]);
    expect((await b.verify(...at)).code).toBe(1);
    expect([at, await b.flush()]).toEqual([at, out]);
  }
});
