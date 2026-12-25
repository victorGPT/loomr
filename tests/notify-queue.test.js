import { test, expect, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { serve } from "../cli/serve.js";
import { HC_TTL_MS, shareHc } from "../cli/serve-loop.js";
import { IDLE_BATCH_MS, buildDeltaDigest, commitLeadCursor, leadKey, takeDelta, enqueueNotification, flushNotifyQueue, holds, formatMergedNotification, pidPath, readLeadCursor, serveAlive, feedThreads, waitLimit } from "../cli/notify-queue.js";
import { closeDb } from "../cli/db.js";
import { markerOf, nameTerminal, writeMarker } from "../cli/registry.js";
import { human, postReply } from "./human.js";
import { change, claimAs, claimedBy, queued, rows } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

function fakeHc(status = {}) {
  const calls = [];
  const exec = async (cmd) => {
    calls.push(cmd.slice(1));
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: Object.entries(status).map(([address, s]) => ({ address, state: "live", status: s })) }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { status, calls, exec, sends: () => calls.filter((c) => c[0] === "send") };
}
const tempFile = () => join(mkdtempSync(join(tmpdir(), "notify-")), "loomr.db");
const markServe = (file, pid = process.pid) => writeFileSync(pidPath(file), String(pid));
const DEAD_PID = 2 ** 22 - 3;
const flushNow = (job) => flushNotifyQueue({ idleBatchMs: 0, ...job });

async function setup(threads = ["T"], status = { t1: "working", w1: "working" }) {
  const file = tempFile(), hc = fakeHc(status);
  const orch = (args) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "orch", FEED_TERMINAL: "t1" }, ...stand(args, hc.exec), stdin: () => "" });
  for (const t of threads) {
    await orch(["post", "--repo", "app", "--title", t, "--thread", t]);
    await orch(["dispatch", t, "--worker", "w", "--terminal", "w1", "--runtime", "hc", "--accept", "go"]);
  }
  hc.calls.length = 0;
  const evidence = (t, summary) => run(["reply", t, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "abc1234", "--summary", summary, "done"],
    { env: { FEED_FILE: file, FEED_AUTHOR: "w", FEED_TERMINAL: "w1" }, exec: hc.exec, stdin: () => "" });
  return { file, hc, orch, evidence };
}

test("evidence for a working lead is queued, not sent, while serve is alive", async () => {
  const { file, hc, evidence } = await setup();
  markServe(file);
  const r = await evidence("T", "all green");
  expect(r.code).toBe(0);
  expect(r.out).toContain("queued t1 (working)");
  expect(r.out).not.toContain("notified");
  expect(hc.sends()).toEqual([]);
  expect(queued(file)).toEqual([expect.objectContaining({ to: "t1", runtime: "hc", thread: "T", summary: "all green", msg: "<loomr> T evidence ready (all green) · loomr show T" })]);
});

test("C-NOTIFY-BATCH evidence for an idle/done lead is queued while serve runs, and one flush after the window wakes the lead once for all of it", async () => {
  for (const s of ["idle", "done"]) {
    const { file, hc, evidence } = await setup(["A", "B", "C"], { t1: s, w1: "working" });
    markServe(file);
    for (const t of ["A", "B", "C"]) expect((await evidence(t, "green")).out).toContain("queued t1 (batching)");
    expect(hc.sends()).toEqual([]);
    expect(await flushNotifyQueue({ file, exec: hc.exec, now: Date.now() + IDLE_BATCH_MS })).toEqual({ sent: 3, dropped: 0, pending: 0 });
    expect(hc.sends()).toEqual([["send", "t1", "<loomr> 3 threads evidence ready: A (green) · B (green) · C (green) · loomr show <T>"]]);
  }
});

test("evidence goes out at once when no serve is running, whatever the lead is doing", async () => {
  for (const s of ["idle", "done"]) {
    const { file, hc, evidence } = await setup(["T"], { t1: s, w1: "working" });
    expect((await evidence("T", "green " + s)).out).toContain("notified t1");
    expect(hc.sends()).toEqual([["send", "t1", "<loomr> T evidence ready (green " + s + ") · loomr show T"]]);
    expect(queued(file)).toEqual([]);
  }
  const noServe = await setup();
  expect((await noServe.evidence("T", "x")).out).toContain("notified t1");
  expect(noServe.hc.sends().length).toBe(1);
  const deadServe = await setup();
  markServe(deadServe.file, DEAD_PID);
  expect(serveAlive(deadServe.file)).toBe(false);
  expect((await deadServe.evidence("T", "x")).out).toContain("notified t1");
  expect(queued(deadServe.file)).toEqual([]);
});

test("decision to a working worker is never queued", async () => {
  const { file, hc, orch } = await setup();
  markServe(file);
  const r = await orch(["reply", "T", "--kind", "decision", "--role", "orchestrator", "use B"]);
  expect(r.out).toContain("notified w1");
  expect(hc.sends()[0][1]).toBe("w1");
  expect(queued(file)).toEqual([]);
});

test("formatMergedNotification: one thread keeps the plain line, ×N on repeats; many threads merge into one line", () => {
  const it = (thread, summary) => ({ to: "t1", runtime: "hc", thread, summary });
  expect(formatMergedNotification([it("A", "s1")])).toBe("<loomr> A evidence ready (s1) · loomr show A");
  expect(formatMergedNotification([it("A", "s1"), it("A", "s2"), it("A", "s3")])).toBe("<loomr> A evidence ready (s3) ×3 · loomr show A");
  expect(formatMergedNotification([it("A", "a1"), it("B", "b1"), it("A", "a2")])).toBe("<loomr> 2 threads evidence ready: A (a2) ×2 · B (b1) · loomr show <T>");
});

test("flushNotifyQueue: empty is free; waits while working; merges once idle; workingWaitMs fallback; offline target dropped", async () => {
  const { file, hc, evidence } = await setup(["A", "B"]);
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 0, pending: 0 });
  expect(hc.calls).toEqual([]);
  markServe(file);
  for (const s of ["a1", "a2", "a3"]) expect((await evidence("A", s)).out).toContain("queued t1 (working)");
  hc.calls.length = 0;
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 2, pending: 1 });
  expect(hc.sends()).toEqual([]);
  expect(queued(file).map((i) => i.summary)).toEqual(["a3"]);
  hc.status.t1 = "idle";
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (a3) · loomr show A"]]);
  expect(rows(file, "SELECT id FROM notify_queue")).toEqual([]);
  hc.status.t1 = "working";
  await evidence("A", "a4"); await evidence("B", "b1");
  hc.calls.length = 0; hc.status.t1 = "done";
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 2, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> 2 threads evidence ready: A (a4) · B (b1) · loomr show <T>"]]);
  hc.status.t1 = "working";
  await evidence("B", "b2");
  hc.calls.length = 0;
  expect((await flushNow({ file, exec: hc.exec, now: Date.now(), workingWaitMs: 60_000 })).sent).toBe(0);
  expect(await flushNow({ file, exec: hc.exec, now: Date.now() + 61_000, workingWaitMs: 60_000 })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> B evidence ready (b2) · loomr show B"]]);
  await evidence("A", "a5");
  hc.calls.length = 0; delete hc.status.t1;
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 1, pending: 0 });
  expect(hc.sends()).toEqual([]);
  expect(queued(file)).toEqual([]);
});

test("flushNotifyQueue: a lead asking a question or a permission (blocked) is held like working, then gets one merged line", async () => {
  const { file, hc, evidence } = await setup(["A", "B"]);
  markServe(file);
  await evidence("A", "a1"); await evidence("B", "b1");
  hc.status.t1 = "blocked"; hc.calls.length = 0;
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 0, pending: 2 });
  expect(hc.sends()).toEqual([]);
  expect(queued(file).map((i) => i.thread)).toEqual(["A", "B"]);
  for (const s of ["idle", "done"]) {
    if (s === "done") { hc.status.t1 = "working"; await evidence("A", "a2"); hc.status.t1 = "blocked"; expect((await flushNow({ file, exec: hc.exec })).sent).toBe(0); }
    hc.status.t1 = s; hc.calls.length = 0;
    const r = await flushNow({ file, exec: hc.exec });
    expect(r).toEqual({ sent: s === "idle" ? 2 : 1, dropped: 0, pending: 0 });
    expect(hc.sends()).toEqual([["send", "t1", s === "idle" ? "<loomr> 2 threads evidence ready: A (a1) · B (b1) · loomr show <T>" : "<loomr> A evidence ready (a2) · loomr show A"]]);
    expect(queued(file)).toEqual([]);
  }
  hc.status.t1 = "working"; await evidence("B", "b2"); hc.status.t1 = "blocked"; hc.calls.length = 0;
  expect((await flushNow({ file, exec: hc.exec, now: Date.now(), blockedWaitMs: 60_000 })).pending).toBe(1);
  expect(await flushNow({ file, exec: hc.exec, now: Date.now() + 61_000, blockedWaitMs: 60_000 })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> B evidence ready (b2) · loomr show B"]]);
});

test("holds: working and blocked wait; idle, done and unknown statuses take the notice", () => {
  expect(["working", "blocked", "idle", "done", null, undefined, "live"].map(holds)).toEqual([true, true, false, false, false, false, false]);
});

test("C-NOTIFY-HOLD waitLimit: 2m for working, 5m for blocked, none otherwise; each limit is set alone", () => {
  expect(["working", "blocked", "idle", "done", null, undefined].map((s) => waitLimit(s))).toEqual([120_000, 300_000, 0, 0, 0, 0]);
  expect(["working", "blocked", "idle"].map((s) => waitLimit(s, { workingWaitMs: 1 }))).toEqual([1, 300_000, 0]);
  expect(["working", "blocked", "idle"].map((s) => waitLimit(s, { blockedWaitMs: 2 }))).toEqual([120_000, 2, 0]);
});

const heldFor = (status) => {
  const file = tempFile(), hc = fakeHc({ t1: status }), t0 = Date.parse("2026-12-10T10:00:00.000Z");
  const add = (thread, at = 0, more = {}) => enqueueNotification(file, { to: "t1", runtime: "hc", thread, summary: "s", msg: "m", ts: new Date(t0 + at).toISOString(), ...more });
  add("A");
  return { file, hc, add, at: (ms, exec = hc.exec) => flushNotifyQueue({ file, exec, now: t0 + ms }) };
};
const HELD = { sent: 0, dropped: 0, pending: 1 }, SENT = { sent: 1, dropped: 0, pending: 0 };

test("C-NOTIFY-HOLD I5: a working lead's notice is held at 15s and goes out at 2m, merged with what came meanwhile", async () => {
  const q = heldFor("working");
  for (const ms of [0, 15_000, 119_999]) expect([ms, await q.at(ms)]).toEqual([ms, HELD]);
  expect(q.hc.sends()).toEqual([]);
  q.add("B", 100_000);
  expect(await q.at(120_000)).toEqual({ sent: 2, dropped: 0, pending: 0 });
  expect(q.hc.sends()).toEqual([["send", "t1", "<loomr> 2 threads evidence ready: A (s) · B (s) · loomr show <T>"]]);
});

test("C-NOTIFY-BATCH an idle or done lead's evidence waits 15s from the oldest, then goes out as one line with what came meanwhile", async () => {
  for (const status of ["idle", "done"]) {
    const q = heldFor(status);
    for (const ms of [0, 5_000, 14_999]) expect([ms, await q.at(ms)]).toEqual([ms, HELD]);
    q.add("B", 14_000);
    expect(q.hc.sends()).toEqual([]);
    expect(await q.at(15_000)).toEqual({ sent: 2, dropped: 0, pending: 0 });
    expect(q.hc.sends()).toEqual([["send", "t1", "<loomr> 2 threads evidence ready: A (s) · B (s) · loomr show <T>"]]);
  }
});

test("C-NOTIFY-BATCH evidence posted again on one thread replaces the older notice but never restarts the wait, also across flushes", async () => {
  for (const [status, limit] of [["idle", 15_000], ["working", 120_000]]) {
    const q = heldFor(status);
    q.add("A", limit - 1_000, { summary: "again" });
    expect([status, await q.at(limit - 900)]).toEqual([status, { sent: 0, dropped: 1, pending: 1 }]);
    q.add("A", limit - 100, { summary: "last" });
    expect([status, await q.at(limit)]).toEqual([status, { sent: 1, dropped: 1, pending: 0 }]);
    expect(q.hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (last) · loomr show A"]]);
  }
});

test("C-NOTIFY-BATCH a blocked, a human's answer or a watchdog hold in the batch goes to an idle lead at once and takes the waiting evidence with it", async () => {
  for (const kind of ["blocked", "reply", "hold"]) {
    const q = heldFor("idle");
    q.add("B", 0, { kind, text: "says " + kind });
    expect([kind, await q.at(0)]).toEqual([kind, { sent: 2, dropped: 0, pending: 0 }]);
    expect(q.hc.sends()).toEqual([["send", "t1", "<loomr> 2 notices: A evidence ready (s) | B says " + kind + " · loomr show <T>"]]);
  }
});

test("C-NOTIFY-HOLD I6: a blocked lead's notice is still held at 60s and goes out at 5m", async () => {
  const q = heldFor("blocked");
  for (const ms of [15_000, 60_000, 299_999]) expect([ms, await q.at(ms)]).toEqual([ms, HELD]);
  expect(q.hc.sends()).toEqual([]);
  expect(await q.at(300_000)).toEqual(SENT);
  expect(q.hc.sends().length).toBe(1);
});

test("C-NOTIFY-HOLD I7: a send at 2m that meets text in the input box keeps the notice, with no fault, and the next flush delivers it once", async () => {
  const q = heldFor("working");
  let tries = 0;
  const full = async (cmd) => (cmd[1] === "send" ? (tries++, { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "box_not_empty", message: "no" } }) }) : q.hc.exec(cmd));
  for (const ms of [120_000, 122_000]) expect([ms, await q.at(ms, full)]).toEqual([ms, HELD]);
  expect(tries).toBe(2);
  expect(queued(q.file).map((i) => i.thread)).toEqual(["A"]);
  expect(await q.at(124_000)).toEqual(SENT);
  expect(await q.at(126_000)).toEqual({ sent: 0, dropped: 0, pending: 0 });
  expect(q.hc.sends().length).toBe(1);
});

test("a failed send keeps the items for the next flush", async () => {
  const file = tempFile(), hc = fakeHc({ t1: "idle" });
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "s", msg: "m" });
  const failing = async (cmd) => (cmd[1] === "send" ? { code: 1, stdout: "", stderr: "boom" } : hc.exec(cmd));
  expect(await flushNow({ file, exec: failing })).toEqual({ sent: 0, dropped: 0, pending: 1, faults: ["not delivered to t1: boom"] });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
});

async function settledSetup(threads) {
  const { file, hc, orch } = await setup(threads, { t1: "working", w1: "working" });
  markServe(file);
  const ev = (t, head) => run(["reply", t, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "--summary", t + " green", "done"],
    { env: { FEED_FILE: file, FEED_AUTHOR: "w", FEED_TERMINAL: "w1" }, exec: hc.exec, stdin: () => "" });
  for (const [i, t] of threads.entries()) expect((await ev(t, "bead" + i + "aaaaaa")).out).toContain("queued t1 (working)");
  const verify = (i) => orch(["verify", "--repo", "app", "--head", "bead" + i + "aaaaaa", "--", "true"]);
  hc.calls.length = 0; hc.status.t1 = "idle";
  return { file, hc, orch, verify };
}

for (const [name, settle] of [
  ["verified", ({ verify }) => verify(0)],
  ["withdrawn", ({ orch }) => orch(["withdraw", "A", "no longer needed"])],
  ["superseded", ({ orch }) => orch(["supersede", "A", "--by", "Z", "handed over"])],
]) {
  test(`flushNotifyQueue drops a ${name} thread's notices before sending`, async () => {
    const s = await settledSetup(["A", "Z"]);
    expect((await settle(s)).code).toBe(0);
    s.hc.calls.length = 0;
    enqueueNotification(s.file, { to: "t1", runtime: "hc", thread: "A", summary: "again", msg: "m" });
    const r = await flushNow({ file: s.file, exec: s.hc.exec });
    expect(r).toEqual({ sent: 1, dropped: 2, pending: 0 });
    expect(s.hc.sends()).toEqual([["send", "t1", "<loomr> Z evidence ready (Z green) · loomr show Z"]]);
    expect(queued(s.file)).toEqual([]);
  });
}

test("a send hc turns down for what the terminal is doing keeps the notice and is no fault of the loop: text in the input box, an open question, a terminal just closed", async () => {
  const file = tempFile(), hc = fakeHc({ t1: "idle" });
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "s", msg: "m" });
  for (const kind of ["box_not_empty", "blocked", "not_found"]) {
    const no = async (cmd) => (cmd[1] === "send" ? { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind, message: "no" } }) } : hc.exec(cmd));
    expect([kind, await flushNow({ file, exec: no })]).toEqual([kind, { sent: 0, dropped: 0, pending: 1 }]);
  }
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
});

test("flushNotifyQueue: an hc that does not answer drops nothing; the batch waits and goes out once hc is back", async () => {
  const { file, hc, evidence } = await setup(["A"]);
  markServe(file);
  expect((await evidence("A", "a1")).out).toContain("queued t1 (working)");
  hc.status.t1 = "idle"; hc.calls.length = 0;
  const silences = [["herdr-core is not running", async () => ({ code: 1, stdout: "", stderr: "herdr-core is not running" })], ["spawn hc ENOENT", async () => { throw new Error("spawn hc ENOENT"); }], ["ls --json printed no list of terminals", async () => ({ code: 0, stdout: "<html>", stderr: "" })]];
  for (const [why, down] of silences) expect(await flushNow({ file, exec: down })).toEqual({ sent: 0, dropped: 0, pending: 1, faults: ["hc did not answer: " + why] });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (a1) \u00b7 loomr show A"]]);
});

test("flushNotifyQueue: a runtime that does not answer holds only the notices that may live there; a terminal gone from one that answers is dropped", async () => {
  const mute = { code: 1, stdout: "", stderr: "not running" }, none = { code: 0, stdout: JSON.stringify({ terminals: [], blocks: [] }), stderr: "" };
  for (const [down, left] of [["rex", ["rex worker", "rex lead"]], ["hc", ["hc worker", "rex lead", "hc lead"]]]) {
    const file = tempFile(), exec = async (cmd) => ((cmd[1] === "block" ? "rex" : "hc") === down ? mute : none);
    for (const [runtime, role] of [["rex", "worker"], ["hc", "worker"], ["rex", "lead"], ["hc", "lead"]])
      enqueueNotification(file, { to: runtime === "rex" ? "block:gone" : "gone", runtime, thread: runtime + " " + role, repo: "app", role, summary: "s", msg: "m" });
    expect([down, await flushNow({ file, exec })]).toEqual([down, { sent: 0, dropped: 4 - left.length, pending: left.length, faults: [down + " did not answer: not running"] }]);
    expect([down, queued(file).map((i) => i.thread)]).toEqual([down, left]);
  }
});

test("flushNotifyQueue: an all-settled batch sends nothing and never queries the runtime", async () => {
  const s = await settledSetup(["A"]);
  await s.verify(0);
  s.hc.calls.length = 0;
  expect(await flushNow({ file: s.file, exec: s.hc.exec })).toEqual({ sent: 0, dropped: 1, pending: 0 });
  expect(s.hc.calls).toEqual([]);
  expect(queued(s.file)).toEqual([]);
});

test("flushNotifyQueue: mixed batch sends only the open thread; verified one dropped", async () => {
  const s = await settledSetup(["A", "B"]);
  await s.verify(0);
  s.hc.calls.length = 0;
  expect(await flushNow({ file: s.file, exec: s.hc.exec })).toEqual({ sent: 1, dropped: 1, pending: 0 });
  expect(s.hc.sends()).toEqual([["send", "t1", "<loomr> B evidence ready (B green) · loomr show B"]]);
});

test("flushNotifyQueue: settled threads still pending while the lead works are dropped, open ones kept", async () => {
  const s = await settledSetup(["A", "B"]);
  await s.verify(0);
  s.hc.status.t1 = "working"; s.hc.calls.length = 0;
  expect(await flushNow({ file: s.file, exec: s.hc.exec })).toEqual({ sent: 0, dropped: 1, pending: 1 });
  expect(queued(s.file).map((i) => i.thread)).toEqual(["B"]);
});

test("flushNotifyQueue: an empty store, or threads that cannot be read, fail open and still deliver", async () => {
  const file = tempFile(), hc = fakeHc({ t1: "idle" });
  expect(existsSync(file)).toBe(false);
  expect(await feedThreads(file)).toEqual(new Map());
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "s", msg: "m" });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (s) · loomr show A"]]);
  const torn = (await setup(["A"])).file;
  expect([feedThreads(torn).size, change(torn, "UPDATE threads SET snapshot = '{torn'")]).toEqual([1, 1]);
  closeDb(torn);
  enqueueNotification(torn, { to: "t1", runtime: "hc", thread: "A", summary: "s", msg: "m" });
  expect(feedThreads(torn)).toEqual(new Map());
  expect(await flushNow({ file: torn, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
});

const servers = [];
afterEach(() => { for (const s of servers.splice(0)) s.stop(true); });
const quietChat = { watch: () => {}, close: async () => {} };

test("serve lifecycle: writes serve.pid, flushes on its interval, stop() clears the timer and its pid", async () => {
  const file = tempFile(), hc = fakeHc({ t1: "idle" });
  let flushes = 0;
  const flush = async (o) => { flushes++; expect(o.file).toBe(file); return flushNotifyQueue(o); };
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "s", msg: "m", ts: new Date(Date.now() - IDLE_BATCH_MS).toISOString() });
  const server = serve({ port: 0, env: { FEED_FILE: file }, exec: hc.exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 20, flush });
  servers.push(server);
  expect(readFileSync(pidPath(file), "utf8")).toBe(String(process.pid));
  expect(serveAlive(file)).toBe(true);
  for (let i = 0; i < 50 && !hc.sends().length; i++) await Bun.sleep(10);
  expect(flushes).toBeGreaterThan(0);
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (s) · loomr show A"]]);
  servers.pop().stop(true);
  expect(existsSync(pidPath(file))).toBe(false);
  expect(serveAlive(file)).toBe(false);
  const after = flushes;
  await Bun.sleep(80);
  expect(flushes).toBe(after);
});

test("serve stop() leaves a serve.pid that belongs to another process; notifyFlushMs 0 disables flushing", async () => {
  const file = tempFile();
  let flushes = 0;
  const server = serve({ port: 0, env: { FEED_FILE: file }, exec: fakeHc().exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 0, flush: async () => { flushes++; } });
  markServe(file, 1);
  server.stop(true);
  expect(readFileSync(pidPath(file), "utf8")).toBe("1");
  expect(flushes).toBe(0);
});

const toOrch = (hc) => hc.sends().filter((c) => c[1] === "t1").map((c) => c[2]);
const as = (ctx, terminal, extra = {}) => (args) =>
  run(args, { env: { FEED_FILE: ctx.file, FEED_AUTHOR: "x", FEED_TERMINAL: terminal, ...extra }, exec: ctx.hc.exec, stdin: () => "" });
const answer = (ctx, t, text) => human(ctx.file, t, text, { exec: ctx.hc.exec });
const block = (t, text, kind = "needs_input") => ["reply", t, "--kind", "blocked", "--blocked-kind", kind, text];
async function api(ctx, env = {}) {
  const server = serve({ port: 0, env: { FEED_FILE: ctx.file, ...env }, exec: ctx.hc.exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 0 });
  servers.push(server);
  return (thread, text) => fetch("http://127.0.0.1:" + server.port + "/api/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ thread, text }) });
}

const noticeOf = async (ctx, text) => { const e = (await readEvents(ctx.file)).at(-1); return `<loomr> ${e.thread} ${e.role === "orchestrator" ? "lead" : e.role} ${e.kind} (${text}) · loomr body ${e.id}`; };

test("human answer: a live worker gets one notice naming the event, and the Lead is not interrupted; a raw send is just that", async () => {
  const ctx = await setup(["T"], { t1: "idle", w1: "working" });
  markServe(ctx.file);
  expect((await answer(ctx, "T", "pick B")).sent).toBe("w1");
  expect(ctx.hc.sends()).toEqual([["send", "w1", await noticeOf(ctx, "pick B")]]);
  expect(queued(ctx.file)).toEqual([]);
  ctx.hc.calls.length = 0;
  expect((await as(ctx, "")(["send", "--raw", "w1", "pick C"])).out).toBe("sent hc w1\n");
  expect(ctx.hc.sends()).toEqual([["send", "w1", "pick C"]]);
  expect(existsSync(join(dirname(ctx.file), "raw-sent.jsonl"))).toBe(false);
  ctx.hc.calls.length = 0; delete ctx.hc.status.w1;
  expect((await answer(ctx, "T", "pick D")).sent).toBeNull();
  expect(ctx.hc.sends()).toEqual([["send", "t1", "<loomr> T human answered (pick D) · worker w1 is offline · loomr show T"]]);
  expect(queued(ctx.file)).toEqual([]);
});

test("human answer no worker takes: a working lead gets it queued, never sent mid-turn", async () => {
  const ctx = await setup(["T"], { t1: "working" });
  markServe(ctx.file);
  expect((await answer(ctx, "T", "pick B")).sent).toBeNull();
  expect(ctx.hc.sends()).toEqual([]);
  expect(queued(ctx.file)).toEqual([expect.objectContaining({ to: "t1", thread: "T", kind: "reply", summary: "pick B" })]);
  ctx.hc.status.t1 = "done";
  expect(await flushNow({ file: ctx.file, exec: ctx.hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(toOrch(ctx.hc)).toEqual(["<loomr> T human answered (pick B) · worker w1 is offline · loomr show T"]);
});

test("POST /api/reply: one notice to the live worker, the lead left alone whether idle or working", async () => {
  for (const s of ["idle", "working"]) {
    const ctx = await setup(["T"], { t1: s, w1: "working" });
    expect(await (await (await api(ctx))("T", "ship it")).json()).toEqual({ ok: true, thread: "T", sent: "w1" });
    expect(ctx.hc.sends()).toEqual([["send", "w1", await noticeOf(ctx, "ship it")]]);
    expect(queued(ctx.file)).toEqual([]);
    expect(existsSync(join(dirname(ctx.file), "raw-sent.jsonl"))).toBe(false);
  }
});

test("POST /api/reply: a worker that is gone is not claimed as reached; serve started from the orchestrator's terminal still tells it", async () => {
  const ctx = await setup(["T"], { t1: "idle" });
  expect(await (await (await api(ctx, { FEED_TERMINAL: "t1" }))("T", "note")).json()).toEqual({ ok: true, thread: "T", sent: null });
  expect(ctx.hc.sends()).toEqual([["send", "t1", "<loomr> T human answered (note) · worker w1 is offline · loomr show T"]]);
  expect((await readEvents(ctx.file)).at(-1)).toMatchObject({ kind: "reply", role: "human", terminal: null });
});

test("POST /api/reply: a send the worker refuses still records the answer, and the Lead takes it (queued while it works)", async () => {
  for (const s of ["idle", "working"]) {
    const ctx = await setup(["T"], { t1: s, w1: "idle" }), real = ctx.hc.exec;
    ctx.hc.exec = async (cmd) => { const r = await real(cmd); return cmd[1] === "send" && cmd[2] === "w1" ? { code: 1, stdout: "", stderr: "boom" } : r; };
    const r = await (await api(ctx))("T", "ship it");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, thread: "T", sent: null });
    expect((await readEvents(ctx.file)).at(-1)).toMatchObject({ kind: "reply", role: "human", body: "ship it" });
    const line = "<loomr> T human answered (ship it) · not delivered to w1: boom · loomr show T";
    if (s === "idle") expect(toOrch(ctx.hc)).toEqual([line]);
    else expect(queued(ctx.file)).toEqual([expect.objectContaining({ to: "t1", kind: "reply", msg: line })]);
  }
});

test("an orchestrator's own question: the human's answer reaches its terminal once, as the notice", async () => {
  const ctx = await setup([], { t1: "idle" });
  await ctx.orch(["post", "--repo", "app", "--title", "Q", "--thread", "Q"]);
  await ctx.orch(["dispatch", "Q", "--worker", "orch", "--terminal", "t1", "--runtime", "hc", "--accept", "go"]);
  await ctx.orch([...block("Q", "A or B?"), "--role", "orchestrator"]);
  expect(ctx.hc.sends()).toEqual([]);
  expect((await (await api(ctx))("Q", "A")).status).toBe(200);
  expect(ctx.hc.sends()).toEqual([["send", "t1", "<loomr> Q human answered (A) · loomr show Q"]]);
});

test("worker blocked: told at once when the lead is idle, queued while it works", async () => {
  const line = "<loomr> T BLOCKED:awaiting_approval (drop the table?) · loomr show T";
  for (const s of ["idle", "done"]) {
    const ctx = await setup(["T"], { t1: s, w1: "working" });
    markServe(ctx.file);
    expect((await as(ctx, "w1")(block("T", "drop the table?", "awaiting_approval"))).out).toContain("notified t1");
    expect(ctx.hc.sends()).toEqual([["send", "t1", line]]);
  }
  const ctx = await setup();
  markServe(ctx.file);
  expect((await as(ctx, "w1")(block("T", "drop the table?", "awaiting_approval"))).out).toContain("queued t1 (working)");
  expect(ctx.hc.sends()).toEqual([]);
  ctx.hc.status.t1 = "idle";
  expect((await flushNow({ file: ctx.file, exec: ctx.hc.exec })).sent).toBe(1);
  expect(ctx.hc.sends()).toEqual([["send", "t1", line]]);
});

test("an orchestrator's blocked is not copied to itself, by role or by terminal", async () => {
  const ctx = await setup(["T"], { t1: "idle", w1: "working" });
  await as(ctx, "")([...block("T", "which?"), "--role", "orchestrator"]);
  await as(ctx, "t1")(block("T", "which?"));
  expect(ctx.hc.sends()).toEqual([]);
});

test("LOOM_NO_NOTIFY=1 and a duplicate event neither send nor queue a copy", async () => {
  const asks = async (ctx, env, key) => (await as(ctx, "w1", env)([...block("T", "B?"), ...(key ? ["--idempotency-key", key] : [])])).out.startsWith("dup ");
  const answers = async (ctx, env, key) => {
    const r = await postReply(ctx.file, { thread: "T", text: "B", ...(key ? { idempotency_key: key } : {}) }, { env, exec: ctx.hc.exec });
    expect(r.status).toBe(200);
    return Boolean(r.duplicate);
  };
  for (const s of ["idle", "working"]) for (const say of [asks, answers]) {
    const ctx = await setup(["T"], { t1: s, w1: "working" }), count = () => ctx.hc.sends().length + queued(ctx.file).length;
    markServe(ctx.file);
    expect([await say(ctx, { LOOM_NO_NOTIFY: "1" }), count()]).toEqual([false, 0]);
    expect([await say(ctx, {}, "key-0001"), count()]).toEqual([false, 1]);
    expect([await say(ctx, {}, "key-0001"), count()]).toEqual([true, 1]);
  }
});

test("flush: an answered blocked is dropped, an open one survives its thread's verify, a human answer outlives it too", async () => {
  const ctx = await setup(["A", "B"]), worker = as(ctx, "w1");
  markServe(ctx.file);
  await worker(block("A", "A?"));
  delete ctx.hc.status.w1;
  await answer(ctx, "A", "yes");
  ctx.hc.status.w1 = "working";
  await ctx.evidence("B", "green");
  await ctx.orch(["verify", "--repo", "app", "--head", "abc1234", "--", "true"]);
  await worker(block("B", "merge?"));
  ctx.hc.calls.length = 0; ctx.hc.status.t1 = "idle";
  expect(await flushNow({ file: ctx.file, exec: ctx.hc.exec })).toEqual({ sent: 2, dropped: 2, pending: 0 });
  expect(toOrch(ctx.hc)).toEqual(["<loomr> 2 notices: A human answered (yes) · worker w1 is offline | B BLOCKED:needs_input (merge?) · loomr show <T>"]);
});

test("flush: a question a worker asked while a Lead's approval card hung still reaches the Lead once the human settled the card, until the Lead answers it or verifies", async () => {
  const card = ["reply", "T", "--role", "lead", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "Approve", "--option", "Hold", "ship?"];
  const asked = async (said) => {
    const ctx = await setup(["T"]);
    markServe(ctx.file);
    await ctx.evidence("T", "green");
    await ctx.orch(card);
    await as(ctx, "w1")(block("T", "A or B?"));
    await answer(ctx, "T", said);
    expect(feedThreads(ctx.file).get("T").blocked_kind).toBeNull();
    return ctx;
  };
  const heard = async (ctx) => {
    ctx.hc.calls.length = 0; ctx.hc.status.t1 = "idle";
    await flushNow({ file: ctx.file, exec: ctx.hc.exec });
    return toOrch(ctx.hc).join().includes("T BLOCKED:needs_input (A or B?)");
  };
  for (const said of ["Approve", "Hold", null]) expect([said, await heard(await asked(said))]).toEqual([said, true]);
  const told = await asked("Approve");
  await told.orch(["reply", "T", "--role", "lead", "--kind", "decision", "take B"]);
  expect(await heard(told)).toBe(false);
  const judged = await asked("Approve");
  await judged.orch(["verify", "--repo", "app", "--head", "abc1234", "--", "true"]);
  expect(await heard(judged)).toBe(false);
});

test("formatMergedNotification: mixed kinds list every distinct answer and only the latest question", () => {
  const n = (thread, kind, text) => ({ thread, kind, text, summary: "s" });
  expect(formatMergedNotification([n("A", "blocked", "BLOCKED:needs_input (1?)"), n("A", "blocked", "BLOCKED:needs_input (2?)")])).toBe("<loomr> A BLOCKED:needs_input (2?) ×2 · loomr show A");
  expect(formatMergedNotification([n("A", "reply", "human answered (x)"), n("A", "reply", "human answered (y)"), { thread: "A", summary: "old item" }]))
    .toBe("<loomr> 3 notices: A human answered (x) | A human answered (y) | A evidence ready (old item) · loomr show A");
});

const markLead = (file, terminal, msAgo = 0, repo = "app") => {
  mkdirSync(join(dirname(file), "orchestrators"), { recursive: true });
  writeFileSync(join(dirname(file), "orchestrators", terminal), JSON.stringify({ terminal, repo, agent: "claude", ts: new Date(Date.now() - msAgo).toISOString() }) + "\n");
};

test("flushNotifyQueue: a batch queued for t1 goes to the new live Lead t2 once t1 exited, held while t2 works", async () => {
  const { file, hc, evidence } = await setup(["A", "B"]);
  markServe(file);
  await evidence("A", "a1"); await evidence("B", "b1");
  expect(queued(file).map((i) => [i.to, i.repo, i.role])).toEqual([["t1", "app", "lead"], ["t1", "app", "lead"]]);
  delete hc.status.t1; hc.status.t2 = "working"; markLead(file, "t2");
  hc.calls.length = 0;
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 0, pending: 2 });
  expect(queued(file).map((i) => i.to)).toEqual(["t2", "t2"]);
  hc.status.t2 = "idle";
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 2, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t2", "<loomr> 2 threads evidence ready: A (a1) · B (b1) · loomr show <T>"]]);
});

test("flushNotifyQueue: T2 t1 still runs when loomr lead --force starts its peer t2: t1's batch stays with t1", async () => {
  const { file, hc, evidence } = await setup(["A"]);
  markLead(file, "t1", 60_000);
  markServe(file);
  expect((await evidence("A", "a1")).out).toContain("queued t1 (working)");
  markLead(file, "t2"); hc.status.t2 = "idle"; hc.status.t1 = "idle";
  hc.calls.length = 0;
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (a1) · loomr show A"]]);
});

test("flushNotifyQueue: T2 a notice goes by the thread's sender at delivery, whatever terminal it was queued under: back to the sender while that runs, else to the newest Lead", async () => {
  const { file, hc } = await setup(["A"], { t1: "idle", t2: "idle", w1: "working" });
  markLead(file, "t1", 60_000); markLead(file, "t2");
  enqueueNotification(file, { to: "t2", runtime: "hc", thread: "A", summary: "a1", msg: "m" });
  await flushNow({ file, exec: hc.exec });
  delete hc.status.t1;
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "a2", msg: "m" });
  await flushNow({ file, exec: hc.exec });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> A evidence ready (a1) · loomr show A"], ["send", "t2", "<loomr> A evidence ready (a2) · loomr show A"]]);
});

test("flushNotifyQueue: notices queued under t1 and under t2 merge into one line for t2; the repo comes from the thread when the item has none", async () => {
  const { file, hc } = await setup(["A", "B"], { t2: "idle", w1: "working" });
  markLead(file, "t2");
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "a1", msg: "m" });
  enqueueNotification(file, { to: "t2", runtime: "hc", thread: "B", repo: "app", summary: "b1", msg: "m" });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 2, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t2", "<loomr> 2 threads evidence ready: A (a1) · B (b1) · loomr show <T>"]]);
});

test("flushNotifyQueue: dropped only when the repo has no live Lead; a Lead of another repo never takes it; a non-lead item is not rerouted", async () => {
  const { file, hc } = await setup(["A"], { t2: "idle", w1: "working" });
  markLead(file, "t2", 0, "other");
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", summary: "a1", msg: "m" });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 1, pending: 0 });
  markLead(file, "t2");
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "A", role: "worker", summary: "a1", msg: "m" });
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 1, pending: 0 });
  expect(hc.sends()).toEqual([]);
  expect(queued(file)).toEqual([]);
});


const NQ = JSON.stringify(join(import.meta.dir, "../cli/notify-queue.js"));
const deadPid = () => { const p = Bun.spawnSync(["true"]); return p.pid; };

test("N-b: a claim left by a dead flusher, also one whose pid a younger process has now, is adopted by the next flush and its notices go out; a live one's is left alone", async () => {
  const { file, hc, evidence } = await setup(["T", "U", "V"]);
  markServe(file);
  await evidence("T", "from the dead flush");
  const live = Bun.spawn(["sleep", "30"]);
  expect(claimAs(file, deadPid())).toBe(1);
  await evidence("V", "from a pid used again");
  expect(claimAs(file, live.pid, Date.now() - 120_000)).toBe(1);
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "T", repo: "app", summary: "in flight elsewhere", msg: "m" });
  expect(claimAs(file, live.pid)).toBe(1);
  await evidence("U", "queued after");
  try {
    hc.status.t1 = "idle";
    expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 3, dropped: 0, pending: 0 });
    expect(hc.sends()).toEqual([["send", "t1", "<loomr> 3 threads evidence ready: T (from the dead flush) · V (from a pid used again) · U (queued after) · loomr show <T>"]]);
    expect([queued(file), claimedBy(file)]).toEqual([[], [live.pid]]);
  } finally { live.kill(); }
});

test("N-b: a flusher SIGKILLed inside its send loses nothing: the restarted flush delivers the claimed notices", async () => {
  const { file, hc, evidence } = await setup();
  markServe(file);
  await evidence("T", "survives the kill");
  expect(queued(file).length).toBe(1);
  const script = join(dirname(file), "flush.mjs");
  writeFileSync(script, `import { flushNotifyQueue } from ${NQ};
const exec = async (cmd) => {
  if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: [{ address: "t1", state: "live", status: "idle" }] }), stderr: "" };
  if (cmd[1] === "send") { console.log("SENDING"); return new Promise(() => {}); }
  return { code: 0, stdout: "", stderr: "" };
};
await flushNotifyQueue({ file: process.argv[2], exec, idleBatchMs: 0 });`);
  const child = Bun.spawn([process.execPath, script, file], { stdout: "pipe", stderr: "inherit" });
  const reader = child.stdout.getReader();
  let said = "";
  while (!said.includes("SENDING")) { const { value, done } = await reader.read(); if (done) break; said += new TextDecoder().decode(value); }
  expect(said).toContain("SENDING");
  child.kill("SIGKILL");
  await child.exited;
  expect([queued(file), claimedBy(file)]).toEqual([[], [child.pid]]);
  hc.status.t1 = "idle";
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(hc.sends()).toEqual([["send", "t1", "<loomr> T evidence ready (survives the kill) · loomr show T"]]);
  expect([queued(file), claimedBy(file)]).toEqual([[], []]);
}, 30_000);

test("N-b: what a flush cannot send goes back to the queue in the transaction that drops its claim, so no notice is lost or repeated", async () => {
  const { file, hc, evidence } = await setup();
  markServe(file);
  await evidence("T", "held");
  expect(await flushNow({ file, exec: hc.exec })).toEqual({ sent: 0, dropped: 0, pending: 1 });
  expect([queued(file).length, claimedBy(file)]).toEqual([1, []]);
});

const cursorStress = (key) => `import { commitLeadCursor, readLeadCursor } from ${NQ};
const [file, me, rounds] = process.argv.slice(2);
let rollbacks = 0, mine = 0;
for (let n = 1; n <= Number(rounds); n++) {
  const key = ${key};
  if (commitLeadCursor(file, key, { id: me + ":" + n, n })) mine = n;
  if ((readLeadCursor(file, key)?.n ?? 0) < n) rollbacks++;
}
console.log(JSON.stringify({ rollbacks, mine }));`;
async function stress(src, N, rounds) {
  const file = tempFile(), script = join(dirname(file), "cursor.mjs");
  writeFileSync(script, src);
  const procs = Array.from({ length: N }, (_, k) => Bun.spawn([process.execPath, script, file, String(k), String(rounds)], { stdout: "pipe", stderr: "inherit" }));
  return { file, outs: await Promise.all(procs.map(async (p) => { await p.exited; return JSON.parse(await new Response(p.stdout).text()); })) };
}

test("N-c: 8 processes committing their own Lead cursors at once never roll one back (one row per key)", async () => {
  const N = 8, ROUNDS = 40, { file, outs } = await stress(cursorStress('"app@t" + me'), N, ROUNDS);
  expect(outs).toEqual(Array(N).fill({ rollbacks: 0, mine: ROUNDS }));
  for (let k = 0; k < N; k++) expect(readLeadCursor(file, "app@t" + k)).toEqual({ id: k + ":" + ROUNDS, n: ROUNDS });
  expect(rows(file, "SELECT key, version FROM kv WHERE ns = 'lead_cursor' ORDER BY key")).toEqual(Array.from({ length: N }, (_, k) => ({ key: "app@t" + k, version: ROUNDS })));
}, 60_000);

test("commitLeadCursor stays monotonic when 8 processes race on one key: the stored cursor is the largest any of them committed", async () => {
  const N = 8, ROUNDS = 30, { file, outs } = await stress(cursorStress('"app@shared"'), N, ROUNDS);
  expect(outs.map((o) => o.rollbacks)).toEqual(Array(N).fill(0));
  expect(readLeadCursor(file, "app@shared").n).toBe(ROUNDS);
  expect(commitLeadCursor(file, "app@shared", { id: "x", n: ROUNDS })).toBe(false);
}, 60_000);

test("a batch waiting for its window claims nothing and asks hc nothing until it is due, and a new row or a fresh serve looks again", async () => {
  const { file, hc, evidence } = await setup(["A", "B"], { t1: "idle", w1: "working" });
  markServe(file);
  await evidence("A", "green");
  const held = {}, dues = [], start = Date.now(), looks = () => hc.calls.filter((c) => c[0] === "ls").length;
  const flush = (now, more = {}) => flushNotifyQueue({ file, exec: hc.exec, now, held, rest: (due) => dues.push(due), ...more });
  hc.calls.length = 0;
  expect(await flush(start)).toEqual({ sent: 0, dropped: 0, pending: 1 });
  const first = looks(), before = rows(file, "SELECT * FROM notify_queue ORDER BY id");
  expect(first).toBeGreaterThan(0);
  expect(await flush(start + 1000)).toEqual({ sent: 0, dropped: 0, pending: 1 });
  expect([looks(), dues.length]).toEqual([first, 1]);
  expect(dues[0]).toBeLessThanOrEqual(Date.now() + IDLE_BATCH_MS);
  expect(rows(file, "SELECT * FROM notify_queue ORDER BY id")).toEqual(before);
  await flush(start + 1000, { held: {} });
  expect(looks()).toBeGreaterThan(first);
  const again = looks();
  await evidence("B", "green");
  hc.calls.length = 0;
  await flush(start + 1100);
  expect([again > first, looks() > 0]).toEqual([true, true]);
  expect(await flush(Date.now() + IDLE_BATCH_MS)).toEqual({ sent: 2, dropped: 0, pending: 0 });
  expect(hc.sends().length).toBe(1);
});

test("a notice held for a busy lead looks at the lead on every flush, so the lead hears it on the first beat it is free", async () => {
  const { file, hc, evidence } = await setup();
  markServe(file);
  await evidence("T", "green");
  const held = {}, at = Date.now() + IDLE_BATCH_MS, flush = (now) => flushNotifyQueue({ file, exec: hc.exec, now, held });
  expect(await flush(at)).toMatchObject({ sent: 0, pending: 1 });
  hc.status.t1 = "idle";
  expect(await flush(at + 1)).toMatchObject({ sent: 1, pending: 0 });
});

test("shareHc: callers at once share one hc ls, a send drops the snapshot, and a read begun before the drop answers nobody after it", async () => {
  const gates = [];
  let status = "idle", n = 0;
  const hc = shareHc(async (cmd) => {
    if (cmd[1] !== "ls") return { code: 0, stdout: "", stderr: "" };
    n++;
    const stdout = JSON.stringify({ terminals: [{ address: "t1", state: "live", status }] });
    if (gates.length) await gates.shift();
    return { code: 0, stdout, stderr: "" };
  });
  const ls = async () => JSON.parse((await hc(["hc", "ls", "--json"])).stdout).terminals[0].status;
  expect(await Promise.all([ls(), ls(), hc.now().then((e) => e.got.list[0].status), hc.glance().then((e) => e.got.list[0].status)])).toEqual(Array(4).fill("idle"));
  expect(n).toBe(1);
  await hc(["hc", "read", "t1"]);
  await ls();
  expect(n).toBe(1);
  await hc(["hc", "send", "t1", "go"]);
  let open;
  gates.push(new Promise((done) => { open = done; }));
  const old = ls();
  await Bun.sleep(1);
  status = "working";
  hc.drop();
  expect(await ls()).toBe("working");
  open();
  expect(await old).toBe("idle");
  expect(await ls()).toBe("working");
  expect(n).toBe(3);
  expect(HC_TTL_MS).toBeLessThanOrEqual(1500);
});

const sit = (file, terminal, name, pid = process.pid) => { writeMarker(markerOf(file, terminal), { terminal, repo: "app", agent: "claude", ts: new Date().toISOString(), pid }); nameTerminal(file, terminal, name); };
const seenBy = (file, terminal) => { commitLeadCursor(file, leadKey("app", terminal), { id: readEvents(file).at(-1).id, n: readEvents(file).length }); };
const deltaOf = (file, terminal, more = {}) => buildDeltaDigest(file, { repo: "app", terminal, maxBytes: 900, ...more });

test("the delta names the owning Lead, the action and the short title of each key transition another made, and is empty with no change", async () => {
  const { file, orch, evidence } = await setup(["A", "B", "C"]);
  sit(file, "t1", "Atlas"); sit(file, "t2", "Search");
  for (const t of ["t1", "t2"]) seenBy(file, t);
  expect(deltaOf(file, "t2")).toMatchObject({ text: "", items: [] });
  await evidence("A", "all green");
  await run(["reply", "B", "--kind", "blocked", "--blocked-kind", "needs_input", "still wanted?"], { env: { FEED_FILE: file, FEED_AUTHOR: "w", FEED_TERMINAL: "w1", LOOM_NO_NOTIFY: "1" }, stdin: () => "" });
  await human(file, "B", null, { env: { LOOM_NO_NOTIFY: "1" } });
  await run(["reply", "C", "--kind", "blocked", "--blocked-kind", "needs_input", "which way?"], { env: { FEED_FILE: file, FEED_AUTHOR: "w", FEED_TERMINAL: "w1", LOOM_NO_NOTIFY: "1" }, stdin: () => "" });
  await orch(["post", "--repo", "app", "--title", "A new goal with a title far too long to show", "--thread", "D"]);
  expect(deltaOf(file, "t2").text).toBe('[since last turn: [Atlas] B human decision (dismissed: obsolete) "B" · [Atlas] C BLOCKED:needs_input (which way?) "C" · [Atlas] A evidence ready abc1234 (all green) "A" · [Atlas] D opened "A new goal with a title far…"]');
  expect(deltaOf(file, "t1").items.map((i) => i.thread)).toEqual(["B", "C"]);
  expect(Buffer.byteLength(deltaOf(file, "t2", { maxBytes: 120 }).text)).toBeLessThanOrEqual(120);
  seenBy(file, "t2");
  expect(deltaOf(file, "t2").text).toBe("");
});

test("beside a sent message the digest carries another live Lead's evidence, but not the receiver's own or a dead Lead's: their notice brings it", async () => {
  const { file, evidence } = await setup(["A"]);
  sit(file, "t1", "Atlas"); sit(file, "t2", "Search");
  for (const t of ["t1", "t2"]) seenBy(file, t);
  await evidence("A", "all green");
  const beside = (t) => deltaOf(file, t, { beside: "hello", notices: false }).items.map((i) => i.thread);
  expect([beside("t1"), beside("t2")]).toEqual([[], ["A"]]);
  sit(file, "t1", "Atlas", DEAD_PID);
  expect(beside("t2")).toEqual([]);
});

test("a delta shown before a turn takes the queued notice it already told off the queue, and leaves the rest", async () => {
  const { file, evidence } = await setup(["A", "B"]);
  sit(file, "t1", "Atlas");
  seenBy(file, "t1");
  markServe(file);
  await evidence("A", "all green");
  enqueueNotification(file, { to: "t1", runtime: "hc", thread: "B", repo: "app", kind: "hold", summary: "stopped", text: "worker stopped" });
  expect(queued(file).map((i) => i.thread)).toEqual(["A", "B"]);
  expect(takeDelta(file, { repo: "app", terminal: "t1", maxBytes: 900, beside: "" })).toContain("A evidence ready abc1234 (all green)");
  expect(queued(file).map((i) => i.thread)).toEqual(["B"]);
  expect(takeDelta(file, { repo: "app", terminal: "t1", maxBytes: 900, beside: "" })).toBe("");
});
