import { test, expect, afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { spawnExec } from "../cli/runtime.js";
import { serve } from "../cli/serve.js";
import { outboxRoot, prepareOutbox } from "../cli/confine.js";
import { startLoops } from "../cli/serve-loop.js";
import { buildDeltaDigest, commitLeadCursor, enqueueNotification, flushNotifyQueue, formatDigest, leadKey, pidPath, readLeadCursor } from "../cli/notify-queue.js";
import { rows } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

const servers = [];
afterEach(() => { for (const s of servers.splice(0)) s.stop(true); });
const quietChat = { watch: () => {}, close: async () => {} };
const DIGEST = /^\[since last turn: [^\n]*\]$/;
const cursorRow = (file, key) => rows(file, "SELECT value, version, updated_at FROM kv WHERE ns = 'lead_cursor' AND key = ?", key)[0];

const markLead = (file, terminal, repo) => {
  mkdirSync(join(dirname(file), "orchestrators"), { recursive: true });
  writeFileSync(join(dirname(file), "orchestrators", terminal), JSON.stringify({ terminal, repo, agent: "claude", ts: new Date().toISOString() }) + "\n");
};

function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "piggyback-"))), dir = join(root, "app"), file = join(root, "state/loomr.db");
  Bun.spawnSync(["git", "init", "-q", "-b", "main", dir]);
  const env = { HOME: root, FEED_FILE: file, FEED_AUTHOR: "lead", LOOMR_CONFIG: join(root, "config.json"), LOOM_NO_NOTIFY: "0", LOOMR_NO_SANDBOX: "1" };
  const hc = { live: new Map([["lead1", { cwd: dir, agent: "claude", status: "idle" }]]), sent: [], fail: false };
  const exec = async (cmd) => {
    if (cmd[0] === "git") return spawnExec(cmd);
    const ok = (o) => ({ code: 0, stdout: JSON.stringify(o ?? {}), stderr: "" });
    if (cmd[1] === "ls") return ok({ terminals: [...hc.live].map(([address, t]) => ({ address, state: "live", status: "idle", ...t })) });
    if (cmd[1] === "send") { if (hc.fail) return { code: 1, stdout: "", stderr: "hc: transport down" }; hc.sent.push(cmd.slice(2)); return ok({ started: true }); }
    return ok();
  };
  mkdirSync(dirname(file), { recursive: true });
  markLead(file, "lead1", "app");
  const cli = async (args, more = {}) => (await run(args, { env: { ...env, ...more }, stdin: () => "", cwd: dir, ...stand(args, exec) })).out;
  const verified = async (t, head) => {
    await cli(["post", "--repo", "app", "--title", "Goal " + t, "--thread", t]);
    await cli(["reply", t, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "--summary", "green", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w9", LOOM_NO_NOTIFY: "1" });
    await cli(["verify", "--repo", "app", "--head", head, "--", "true"], { FEED_TERMINAL: "ci" });
  };
  const toLead = () => hc.sent.filter(([to]) => to === "lead1");
  const api = () => {
    const server = serve({ port: 0, env, exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0 });
    servers.push(server);
    return async (text) => { const r = await fetch("http://127.0.0.1:" + server.port + "/api/orch/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ terminal: "lead1", text }) }); return { status: r.status, body: await r.json() }; };
  };
  return { dir, file, hc, exec, cli, verified, toLead, api };
}
const promptOf = (plan) => { const i = plan.args.indexOf("--append-system-prompt"); return i >= 0 ? plan.args[i + 1] : null; };
const staticPart = (prompt) => prompt.split("\n\nL0 brief")[0];

test("a fresh outbox post and a queued notice that fall due together carry the digest once: serve tells the lead one thing at a time", async () => {
  const r = rig(), worker = { FEED_AUTHOR: "w", FEED_TERMINAL: "w9", LOOM_NO_NOTIFY: "1" };
  await r.api()("start");
  await r.verified("V1", "1234567");
  for (const id of ["F1", "Q1"]) await r.cli(["post", "--repo", "app", "--title", "Goal " + id, "--thread", id]);
  await r.cli(["reply", "Q1", "--kind", "blocked", "--blocked-kind", "needs_input", "A or B?"], worker);
  enqueueNotification(r.file, { to: "lead1", runtime: "hc", thread: "Q1", repo: "app", kind: "blocked", summary: "A or B?", text: "BLOCKED:needs_input (A or B?)", msg: "" });
  await r.cli(["reply", "F1", "--kind", "blocked", "--blocked-kind", "needs_input", "C or D?"], { ...worker, LOOMR_OUTBOX: prepareOutbox(outboxRoot(r.file), "f1-launch", { thread: "F1", attempt: "launch", author: "w", repo: "app" }) });
  r.hc.sent.length = 0;
  const slow = async (...call) => { await Bun.sleep(5); return r.exec(...call); };
  const loops = startLoops({ file: r.file, env: { FEED_FILE: r.file }, exec: slow, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 20, outlineFlushMs: 0, observeMs: 0, updateMs: 0 });
  try { for (let n = 0; n < 200 && r.toLead().length < 2; n++) await Bun.sleep(10); } finally { loops.stop(); }
  expect(r.toLead().map(([, text]) => text)).toEqual([
    "[since last turn: V1 verified 1234567 \"Goal V1\"]\n<loomr> F1 BLOCKED:needs_input (C or D?) · loomr show F1",
    "<loomr> Q1 BLOCKED:needs_input (A or B?) · loomr show Q1",
  ]);
});

test("B1..B3 routine verifies send nothing to the Lead; the next human send carries them as one <= 400 B digest line, once", async () => {
  const r = rig(), send = r.api();
  const lead = async () => JSON.parse(await r.cli(["lead", "--agent", "claude", "--repo", "app", "--dir", r.dir, "--print-cmd"]));
  const before = await lead();
  expect(await send("start")).toEqual({ status: 200, body: { ok: true, terminal: "lead1", synced: [] } });
  expect(r.toLead()).toEqual([["lead1", "start"]]);
  r.hc.sent.length = 0;
  const heads = { B1: "b1b1b1b1b1", B2: "b2b2b2b2b2", B3: "b3b3b3b3b3" };
  for (const [id, head] of Object.entries(heads)) await r.verified(id, head);
  expect(r.hc.sent).toEqual([]);
  expect(rows(r.file, "SELECT id FROM notify_queue")).toEqual([]);
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 0, dropped: 0, pending: 0 });
  expect(r.hc.sent).toEqual([]);
  const undelivered = await lead();
  const res = await send("status?");
  expect(res.status).toBe(200);
  expect(res.body.synced.map((i) => [i.thread, i.kind, i.sha])).toEqual(["B1", "B2", "B3"].map((id) => [id, "verified", heads[id].slice(0, 7)]));
  expect(r.toLead().length).toBe(1);
  const [line, ...rest] = r.toLead()[0][1].split("\n");
  expect(line).toMatch(DIGEST);
  expect(line).toBe("[since last turn: " + ["B1", "B2", "B3"].map((id) => id + " verified " + heads[id].slice(0, 7) + ' "Goal ' + id + '"').join(" \u00b7 ") + "]");
  expect(Buffer.byteLength(line)).toBeLessThanOrEqual(400);
  expect(rest).toEqual(["status?"]);
  expect(await send("thanks")).toEqual({ status: 200, body: { ok: true, terminal: "lead1", synced: [] } });
  expect(r.toLead().at(-1)).toEqual(["lead1", "thanks"]);
  const after = await lead();
  expect(promptOf(before)).toEqual(expect.stringContaining("You are the Loomr lead"));
  expect(promptOf(after)).toBe(promptOf(undelivered));
  expect(staticPart(promptOf(after))).toBe(staticPart(promptOf(before)));
  for (const p of [before, undelivered, after]) expect(JSON.stringify(p)).not.toContain("since last turn");
}, 60_000);

test("a failed send leaves the lead's cursor row untouched; the retry delivers the digest once, the turn after has none", async () => {
  const r = rig(), send = r.api();
  await send("start");
  const key = leadKey("app", "lead1"), committed = cursorRow(r.file, key);
  await r.verified("M1", "abcdef1234");
  r.hc.sent.length = 0; r.hc.fail = true;
  const failed = await send("are we done?");
  expect(failed.status).toBe(502);
  expect(failed.body.synced).toBeUndefined();
  await Bun.sleep(5);
  expect(cursorRow(r.file, key)).toEqual(committed);
  r.hc.fail = false;
  const ok = await send("are we done?");
  expect(ok.body.synced).toEqual([{ thread: "M1", kind: "verified", summary: "true", sha: "abcdef1", lead: null, title: "Goal M1" }]);
  expect(r.toLead()).toEqual([["lead1", "[since last turn: M1 verified abcdef1 \"Goal M1\"]\nare we done?"]]);
  expect(cursorRow(r.file, key).version).toBeGreaterThan(committed.version);
  expect(readLeadCursor(r.file, leadKey("app", "lead1")).n).toBe((await readEvents(r.file)).length);
  expect((await send("and now?")).body.synced).toEqual([]);
  expect(r.toLead().at(-1)).toEqual(["lead1", "and now?"]);
}, 30_000);

test("a failed interrupt keeps the cursor too: the queued notice and its digest both go out on the next flush", async () => {
  const r = rig(), send = r.api();
  await send("start");
  writeFileSync(pidPath(r.file), String(process.pid));
  r.hc.live.get("lead1").status = "working";
  await r.verified("D1", "d1d1d1d1d1");
  await r.cli(["post", "--repo", "app", "--title", "ask", "--thread", "Q1"]);
  expect(await r.cli(["reply", "Q1", "--kind", "blocked", "--blocked-kind", "needs_input", "A or B?"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w7" })).toContain("queued lead1");
  const before = cursorRow(r.file, leadKey("app", "lead1"));
  r.hc.live.get("lead1").status = "idle"; r.hc.sent.length = 0; r.hc.fail = true;
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 0, dropped: 0, pending: 1, faults: ["not delivered to lead1: hc: transport down"] });
  expect(cursorRow(r.file, leadKey("app", "lead1"))).toEqual(before);
  r.hc.fail = false;
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(r.toLead()).toEqual([["lead1", "[since last turn: D1 verified d1d1d1d \"Goal D1\"]\n<loomr> Q1 BLOCKED:needs_input (A or B?) · loomr show Q1"]]);
  expect((await send("ok")).body.synced).toEqual([]);
}, 30_000);

test("high-entropy blocked interrupts an idle Lead at once and piggybacks the completions it has not seen", async () => {
  const r = rig(), send = r.api();
  await send("start");
  await r.verified("V1", "1234567abc");
  await r.cli(["post", "--repo", "app", "--title", "risky", "--thread", "H1"]);
  r.hc.sent.length = 0;
  expect(await r.cli(["reply", "H1", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "drop the table?"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w7" })).toContain("notified lead1");
  expect(r.toLead()).toEqual([["lead1", "[since last turn: V1 verified 1234567 \"Goal V1\"]\n<loomr> H1 BLOCKED:awaiting_approval (drop the table?) · loomr show H1"]]);
}, 30_000);

test("multi-AC evidence on one thread collapses to one notice: the latest, with the digest in front", async () => {
  const r = rig(), send = r.api();
  await send("start");
  writeFileSync(pidPath(r.file), String(process.pid));
  r.hc.live.get("lead1").status = "working";
  await r.cli(["post", "--repo", "app", "--title", "manual", "--thread", "T"]);
  for (const ac of ["ac1", "ac2", "ac3"]) expect(await r.cli(["reply", "T", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "7777777aaa", "--summary", ac, "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w5" })).toContain("queued lead1");
  await r.verified("U", "8888888bbb");
  expect(r.hc.sent.filter(([to]) => to === "lead1").length).toBe(1);
  r.hc.sent.length = 0; r.hc.live.get("lead1").status = "idle";
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec, idleBatchMs: 0 })).toEqual({ sent: 1, dropped: 2, pending: 0 });
  expect(r.toLead()).toEqual([["lead1", "[since last turn: U verified 8888888 \"Goal U\"]\n<loomr> T evidence ready (ac3) · loomr show T"]]);
}, 30_000);

test("formatDigest: empty is \"\"; past maxBytes as many as fit stay and the rest is counted; never over maxBytes", () => {
  expect(formatDigest([])).toBe("");
  const items = Array.from({ length: 30 }, (_, i) => ({ thread: "thread-" + String(i).padStart(2, "0"), kind: "verified", sha: "abcdef" + (i % 10) }));
  const line = formatDigest(items);
  expect(Buffer.byteLength(line)).toBeLessThanOrEqual(400);
  const parts = items.map((i) => i.thread + " verified " + i.sha), cut = (k) => "[since last turn: " + [...parts.slice(0, k), "+" + (30 - k) + " more (loomr ls)"].join(" \u00b7 ") + "]", kept = line.split(" verified ").length - 1;
  expect(kept).toBeGreaterThan(3);
  expect(line).toBe(cut(kept));
  expect(Buffer.byteLength(cut(kept + 1))).toBeGreaterThan(400);
  const huge = [{ thread: "x".repeat(500), kind: "verified", sha: null }, { thread: "y", kind: "retired", sha: null }];
  expect(formatDigest(huge)).toBe("[since last turn: +2 more (loomr ls)]");
  for (const n of [10, 40, 400]) expect(Buffer.byteLength(formatDigest(items, n))).toBeLessThanOrEqual(n);
});

test("lead cursors: one row per (repo, terminal), monotonic, its version the event count, first digest starts at the tail", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cursor-")), file = join(dir, "loomr.db");
  await run(["post", "--repo", "app", "--title", "x", "--thread", "X"], { env: { FEED_FILE: file, FEED_AUTHOR: "l" }, stdin: () => "" });
  const verify = ["verify", "--repo", "app", "--head", "9999999aaa", "--", "true"];
  await run(verify, { env: { FEED_FILE: file, FEED_AUTHOR: "l" }, ...stand(verify), stdin: () => "" });
  expect(readLeadCursor(file, leadKey("app", "hc:t1"))).toBeNull();
  const first = await buildDeltaDigest(file, { repo: "app", terminal: "hc:t1" });
  expect(first).toEqual({ text: "", items: [], nextCursor: { id: (await readEvents(file)).at(-1).id, n: 2 } });
  expect(readLeadCursor(file, leadKey("app", "t1"))).toEqual(first.nextCursor);
  expect(commitLeadCursor(file, leadKey("app", "t1"), { id: "older", n: 1 })).toBe(false);
  expect(commitLeadCursor(file, leadKey("app", "t1"), { id: "e-new", n: 3 })).toBe(true);
  expect(commitLeadCursor(file, leadKey("other", "t1"), { id: "o", n: 1 })).toBe(true);
  expect(rows(file, "SELECT key, version FROM kv WHERE ns = 'lead_cursor' ORDER BY key")).toEqual([{ key: "app@t1", version: 3 }, { key: "other@t1", version: 1 }]);
  expect([readLeadCursor(file, "app@t1"), readLeadCursor(file, "other@t1")]).toEqual([{ id: "e-new", n: 3 }, { id: "o", n: 1 }]);
  expect(readdirSync(dir).filter((f) => !f.startsWith("loomr.db"))).toEqual([]);
});

test("T6 what the human said to a worker wakes no Lead and rides the Lead's next message once, beside the same thread's verified and ahead of routine news", async () => {
  const r = rig(), send = r.api(), say = async (id, text) => (await fetch(servers.at(-1).url + "api/terminal/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, text }) })).status;
  await send("start");
  await r.verified("A1", "a1a1a1a1a1");
  for (const [id, term] of [["T1", "w1"], ["T2", "w2"]]) { await r.cli(["post", "--repo", "app", "--title", "Goal " + id, "--thread", id]); await r.cli(["dispatch", id, "--worker", term, "--terminal", term, "--accept", "go"], { LOOM_NO_NOTIFY: "1" }); }
  r.hc.sent.length = 0;
  expect(await say("w1", "use the old\nschema · for now")).toBe(200);
  r.hc.fail = true;
  expect(await say("w2", "stop")).toBe(502);
  r.hc.fail = false;
  await r.cli(["reply", "T1", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "1212121212", "--summary", "green", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w1", LOOM_NO_NOTIFY: "1" });
  await r.cli(["verify", "--repo", "app", "--head", "1212121212", "--", "true"], { FEED_TERMINAL: "ci" });
  expect(rows(r.file, "SELECT id FROM notify_queue")).toEqual([]);
  await flushNotifyQueue({ file: r.file, exec: r.exec });
  expect(r.toLead()).toEqual([]);
  const { body } = await send("status?");
  expect(body.synced.map((i) => [i.thread, i.kind])).toEqual([["T1", "human said"], ["T2", "human said, undelivered"], ["A1", "verified"], ["T1", "verified"], ["T2", "opened"]]);
  expect(r.toLead()).toEqual([["lead1", '[since last turn: T1 human said (use the old schema for now) "Goal T1" · T2 human said, undelivered (stop) "Goal T2" · A1 verified a1a1a1a "Goal A1" · T1 verified 1212121 "Goal T1" · T2 opened "Goal T2"]\nstatus?']]);
  expect((await send("ok")).body.synced).toEqual([]);
}, 60_000);
