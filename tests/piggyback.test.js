// Delta Digest: routine background completions never wake a Lead. They ride as one "[since last turn: ...]" line in front of the
// next Turn Input that reaches it anyway (a human's chat send, a high-entropy notice), and its cursor moves only after that send
// succeeded. Real reconciler ticks over a real git repo with a fake hc, as tests/reconciler.test.js does it.
import { test, expect, afterEach } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { spawnExec } from "../cli/runtime.js";
import { runReconcileTick, foldAutoState } from "../cli/reconciler.js";
import { serve } from "../cli/serve.js";
import { buildDeltaDigest, classifyInterrupt, commitLeadCursor, cursorPath, flushNotifyQueue, formatDigest, leadKey, pidPath, queuePath, readLeadCursor } from "../cli/notify-queue.js";

const servers = [];
afterEach(() => { for (const s of servers.splice(0)) s.stop(true); });
const quietChat = { watch: () => {}, close: async () => {} };
const DIGEST = /^\[since last turn: [^\n]*\]$/;

const HARNESS = '#!/usr/bin/env bash\ngit -C "$(dirname "$0")/.." -c user.name=t -c user.email=t@t merge -q --no-edit "$3"\n';
const CONTRACT = { version: 1, critical: ["scripts/harness.sh"], check: "test -d src", deliver: './scripts/harness.sh ship --merge "$LOOMR_BRANCH"', probe: null };
const markLead = (file, terminal, repo) => {
  mkdirSync(join(dirname(file), "orchestrators"), { recursive: true });
  writeFileSync(join(dirname(file), "orchestrators", terminal), JSON.stringify({ terminal, repo, agent: "claude", ts: new Date().toISOString() }) + "\n");
};

// The repo "app" with its contract, a guarded Lead "lead1" live in hc, every hc call recorded. LOOM_NO_NOTIFY is off: any
// notice the code would send to a Lead is sent and counted.
function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "piggyback-"))), dir = join(root, "app"), file = join(root, "state/feed-v2.jsonl");
  const git = (at, ...a) => { const r = Bun.spawnSync(["git", "-C", at, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const commit = (at, path, text) => { mkdirSync(dirname(join(at, path)), { recursive: true }); writeFileSync(join(at, path), text); git(at, "add", "-A"); git(at, "commit", "-q", "-m", path); return git(at, "rev-parse", "HEAD"); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", dir]);
  commit(dir, "scripts/harness.sh", HARNESS); Bun.spawnSync(["chmod", "+x", join(dir, "scripts/harness.sh")]);
  commit(dir, "src/a.js", "1\n");
  commit(dir, ".loomr/contract.json", JSON.stringify(CONTRACT));
  const env = { HOME: root, FEED_FILE: file, FEED_AUTHOR: "lead", LOOMR_CONFIG: join(root, "config.json"), LOOM_NO_NOTIFY: "0", LOOMR_NO_SANDBOX: "1" };
  const hc = { live: new Map([["lead1", { cwd: dir, agent: "claude", status: "idle" }]]), sent: [], fail: false };
  const exec = async (cmd) => {
    if (cmd[0] === "git" || cmd[0] === "env") return spawnExec(cmd);
    const ok = (o) => ({ code: 0, stdout: JSON.stringify(o ?? {}), stderr: "" });
    if (cmd[1] === "ls") return ok({ terminals: [...hc.live].map(([address, t]) => ({ address, state: "live", status: "idle", ...t })) });
    if (cmd[1] === "run") { const address = "w" + (hc.live.size); hc.live.set(address, { status: "working", parent: "x" }); return ok({ address }); }
    if (cmd[1] === "kill") { hc.live.delete(cmd[2]); return ok(); }
    if (cmd[1] === "send") { if (hc.fail) return { code: 1, stdout: "", stderr: "hc: transport down" }; hc.sent.push(cmd.slice(2)); return ok({ started: true }); }
    return ok();
  };
  mkdirSync(dirname(file), { recursive: true });
  markLead(file, "lead1", "app");
  const cli = async (args, more = {}) => (await run(args, { env: { ...env, ...more }, exec, stdin: () => "", cwd: dir })).out;
  const tick = () => runReconcileTick({ file, repoDir: dir, env, exec });
  const auto = async (t) => foldAutoState(await readEvents(file)).threads.get(t);
  const deliver = async (t) => {
    const a = (await auto(t)).attempts[0], head = commit(a.worktree, "src/" + t + ".js", t + "\n");
    await cli(["reply", t, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "--summary", "AC green", "done"], { FEED_THREAD: t, FEED_ATTEMPT: a.id, FEED_AUTHOR: a.worker, FEED_TERMINAL: a.terminal });
    return head;
  };
  const toLead = () => hc.sent.filter(([to]) => to === "lead1");
  const api = () => {
    const server = serve({ port: 0, env, exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0, autoTickMs: 0 });
    servers.push(server);
    return async (text) => { const r = await fetch("http://127.0.0.1:" + server.port + "/api/orch/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ terminal: "lead1", text }) }); return { status: r.status, body: await r.json() }; };
  };
  return { root, dir, file, env, hc, exec, cli, tick, auto, deliver, toLead, api };
}
const promptOf = (plan) => { const i = plan.args.indexOf("--append-system-prompt"); return i >= 0 ? plan.args[i + 1] : null; };
const staticPart = (prompt) => prompt.split("\n\nL0 brief")[0]; // the launch-time L0 brief follows it (cli/orch.js)

test("B1..B3 routine ships send nothing to the Lead; the next human send carries them as one <= 400 B digest line, once", async () => {
  const r = rig(), send = r.api();
  const lead = async () => JSON.parse(await r.cli(["lead", "--agent", "claude", "--repo", "app", "--dir", r.dir, "--print-cmd"]));
  const before = await lead();
  // The first human send starts the Lead's cursor at the log's tail: nothing from before is replayed.
  expect(await send("start")).toEqual({ status: 200, body: { ok: true, terminal: "lead1", synced: [] } });
  expect(r.toLead()).toEqual([["lead1", "start"]]);
  r.hc.sent.length = 0;
  const heads = {};
  for (const id of ["B1", "B2", "B3"]) {
    await r.cli(["post", "--repo", "app", "--title", "Goal " + id, "--thread", id, "--owns", "src/", "--auto"]);
    expect(await r.tick()).toMatchObject({ action: "launch", thread: id });
    heads[id] = await r.deliver(id); // a worker's evidence on an L0 goal: routine, the reconciler proves it
    expect(await r.tick()).toMatchObject({ action: "verify_proof", thread: id, ok: true });
    expect(await r.tick()).toMatchObject({ action: "ship", thread: id, ok: true });
  }
  // Zero Lead wakeups: not one hc send, no queued notice, and a flush finds nothing to send.
  expect(r.hc.sent).toEqual([]);
  expect(existsSync(queuePath(r.file))).toBe(false);
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 0, dropped: 0, pending: 0 });
  expect(r.hc.sent).toEqual([]);
  const undelivered = await lead();
  // The next human Turn Input: the digest first, then the human's text, verbatim.
  const res = await send("status?");
  expect(res.status).toBe(200);
  expect(res.body.synced.map((i) => [i.thread, i.kind, i.sha])).toEqual(["B1", "B2", "B3"].map((id) => [id, "shipped", heads[id].slice(0, 7)]));
  expect(r.toLead().length).toBe(1);
  const [line, ...rest] = r.toLead()[0][1].split("\n");
  expect(line).toMatch(DIGEST);
  expect(line).toBe("[since last turn: " + ["B1", "B2", "B3"].map((id) => id + " shipped " + heads[id].slice(0, 7)).join(" \u00b7 ") + "]");
  expect(Buffer.byteLength(line)).toBeLessThanOrEqual(400);
  expect(rest).toEqual(["status?"]);
  // Delivered once: the following turn has no digest.
  expect(await send("thanks")).toEqual({ status: 200, body: { ok: true, terminal: "lead1", synced: [] } });
  expect(r.toLead().at(-1)).toEqual(["lead1", "thanks"]);
  // The digest is Turn Input only: the Lead's --append-system-prompt is byte-identical and never holds it.
  // The digest's state (delivered or not, the cursor moved or not) is no input to it, and its static prefix never changes.
  const after = await lead();
  expect(promptOf(before)).toEqual(expect.stringContaining("You are the Loomr lead"));
  expect(promptOf(after)).toBe(promptOf(undelivered));
  expect(staticPart(promptOf(after))).toBe(staticPart(promptOf(before)));
  for (const p of [before, undelivered, after]) expect(JSON.stringify(p)).not.toContain("since last turn");
}, 60_000);

test("a failed send leaves the lead's cursor file byte-for-byte unchanged; the retry delivers the digest once, the turn after has none", async () => {
  const r = rig(), send = r.api();
  await send("start");
  const path = cursorPath(r.file, leadKey("app", "lead1")), committed = readFileSync(path, "utf8"), mtime = statSync(path).mtimeMs;
  await r.cli(["post", "--repo", "app", "--title", "manual", "--thread", "M1"]);
  await r.cli(["reply", "M1", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "abcdef1234", "--summary", "green", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w9", LOOM_NO_NOTIFY: "1" });
  await r.cli(["verify", "--repo", "app", "--head", "abcdef1234", "--cmd", "bun test", "--exit", "0"], { FEED_TERMINAL: "ci" });
  r.hc.sent.length = 0; r.hc.fail = true;
  const failed = await send("are we done?");
  expect(failed.status).toBe(502);
  expect(failed.body.synced).toBeUndefined();
  await Bun.sleep(5);
  expect([readFileSync(path, "utf8"), statSync(path).mtimeMs]).toEqual([committed, mtime]);
  r.hc.fail = false;
  const ok = await send("are we done?");
  expect(ok.body.synced).toEqual([{ thread: "M1", kind: "verified", summary: "bun test", sha: "abcdef1" }]);
  expect(r.toLead()).toEqual([["lead1", "[since last turn: M1 verified abcdef1]\nare we done?"]]);
  expect(readFileSync(path, "utf8")).not.toBe(committed);
  expect(readLeadCursor(r.file, leadKey("app", "lead1")).n).toBe((await readEvents(r.file)).length);
  expect((await send("and now?")).body.synced).toEqual([]);
  expect(r.toLead().at(-1)).toEqual(["lead1", "and now?"]);
}, 30_000);

test("a failed interrupt keeps the cursor too: the queued notice and its digest both go out on the next flush", async () => {
  const r = rig(), send = r.api();
  await send("start");
  writeFileSync(pidPath(r.file), String(process.pid));
  r.hc.live.get("lead1").status = "working";
  await r.cli(["post", "--repo", "app", "--title", "done one", "--thread", "D1"]);
  await r.cli(["reply", "D1", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "d1d1d1d1d1", "--summary", "green", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w8", LOOM_NO_NOTIFY: "1" });
  await r.cli(["verify", "--repo", "app", "--head", "d1d1d1d1d1", "--cmd", "bun test", "--exit", "0"], { FEED_TERMINAL: "ci" });
  await r.cli(["post", "--repo", "app", "--title", "ask", "--thread", "Q1"]);
  expect(await r.cli(["reply", "Q1", "--kind", "blocked", "--blocked-kind", "needs_input", "A or B?"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w7" })).toContain("queued lead1");
  const before = readFileSync(cursorPath(r.file, leadKey("app", "lead1")), "utf8");
  r.hc.live.get("lead1").status = "idle"; r.hc.sent.length = 0; r.hc.fail = true;
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 0, dropped: 0, pending: 1 });
  expect(readFileSync(cursorPath(r.file, leadKey("app", "lead1")), "utf8")).toBe(before);
  r.hc.fail = false;
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 1, dropped: 0, pending: 0 });
  expect(r.toLead()).toEqual([["lead1", "[since last turn: D1 verified d1d1d1d]\n<loomr> Q1 BLOCKED:needs_input (A or B?) · loomr show Q1"]]);
  expect((await send("ok")).body.synced).toEqual([]);
}, 30_000);

test("high-entropy blocked interrupts an idle Lead at once and piggybacks the completions it has not seen", async () => {
  const r = rig(), send = r.api();
  await send("start");
  await r.cli(["post", "--repo", "app", "--title", "done", "--thread", "V1"]);
  await r.cli(["reply", "V1", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "1234567abc", "--summary", "green", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w8", LOOM_NO_NOTIFY: "1" });
  await r.cli(["verify", "--repo", "app", "--head", "1234567abc", "--cmd", "bun test", "--exit", "0"], { FEED_TERMINAL: "ci" });
  await r.cli(["post", "--repo", "app", "--title", "risky", "--thread", "H1"]);
  r.hc.sent.length = 0;
  expect(await r.cli(["reply", "H1", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "drop the table?"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w7" })).toContain("notified lead1");
  expect(r.toLead()).toEqual([["lead1", "[since last turn: V1 verified 1234567]\n<loomr> H1 BLOCKED:awaiting_approval (drop the table?) · loomr show H1"]]);
  // A hold from the reconciler takes the same road, and the completion is not told twice. (The Lead withdraws H1 itself first:
  // a BLOCKED thread stops the repo, and the Lead's own act is not news to it.)
  await r.cli(["withdraw", "H1", "not needed"], { FEED_TERMINAL: "lead1" });
  await r.cli(["post", "--repo", "app", "--title", "Goal G", "--thread", "G", "--owns", "src/", "--auto"]);
  await r.cli(["dispatch", "G", "--worker", "w", "--terminal", "gone", "--accept", "go"], { FEED_TERMINAL: "x9" });
  r.hc.sent.length = 0;
  expect(await r.tick()).toMatchObject({ action: "reap_dead_attempt", notified: "notified lead1" });
  expect(r.toLead()).toEqual([["lead1", expect.stringMatching(/^<loomr> G held: every attempt failed: .* · loomr show G$/)]]);
}, 30_000);

test("multi-AC evidence on one thread collapses to one notice: the latest, with the digest in front", async () => {
  const r = rig(), send = r.api();
  await send("start");
  writeFileSync(pidPath(r.file), String(process.pid));
  r.hc.live.get("lead1").status = "working";
  await r.cli(["post", "--repo", "app", "--title", "manual", "--thread", "T"]);
  await r.cli(["post", "--repo", "app", "--title", "other", "--thread", "U"]);
  for (const ac of ["ac1", "ac2", "ac3"]) expect(await r.cli(["reply", "T", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "7777777aaa", "--summary", ac, "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w5" })).toContain("queued lead1");
  await r.cli(["reply", "U", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "8888888bbb", "--summary", "u", "done"], { FEED_AUTHOR: "w", FEED_TERMINAL: "w6", LOOM_NO_NOTIFY: "1" });
  await r.cli(["verify", "--repo", "app", "--head", "8888888bbb", "--cmd", "bun test", "--exit", "0"], { FEED_TERMINAL: "ci" });
  expect(r.hc.sent.filter(([to]) => to === "lead1").length).toBe(1); // only "start"
  r.hc.sent.length = 0; r.hc.live.get("lead1").status = "idle";
  expect(await flushNotifyQueue({ file: r.file, exec: r.exec })).toEqual({ sent: 1, dropped: 2, pending: 0 });
  expect(r.toLead()).toEqual([["lead1", "[since last turn: U verified 8888888]\n<loomr> T evidence ready (ac3) · loomr show T"]]);
}, 30_000);

test("classifyInterrupt: questions, holds and failures interrupt; ships, verifies and L0/L1 evidence ride the digest; unknown interrupts", () => {
  for (const kind of ["blocked", "hold", "reply", "critical", "needs_unlocked", "attempt_failed", "evidence", "something_new"]) expect([kind, classifyInterrupt({ kind })]).toEqual([kind, "interrupt"]);
  for (const kind of ["shipped", "verified", "retired"]) expect([kind, classifyInterrupt({ kind })]).toEqual([kind, "piggyback"]);
  expect(classifyInterrupt({ kind: "evidence", auto: true })).toBe("piggyback");
  expect(classifyInterrupt({})).toBe("interrupt");
});

test("formatDigest: empty is \"\"; past maxBytes the first three stay and the rest is counted; never over maxBytes", () => {
  expect(formatDigest([])).toBe("");
  const items = Array.from({ length: 30 }, (_, i) => ({ thread: "thread-" + String(i).padStart(2, "0"), kind: "shipped", sha: "abcdef" + (i % 10) }));
  const line = formatDigest(items);
  expect(Buffer.byteLength(line)).toBeLessThanOrEqual(400);
  expect(line).toBe("[since last turn: thread-00 shipped abcdef0 \u00b7 thread-01 shipped abcdef1 \u00b7 thread-02 shipped abcdef2 \u00b7 +27 more (loomr ls)]");
  const huge = [{ thread: "x".repeat(500), kind: "verified", sha: null }, { thread: "y", kind: "shipped", sha: null }];
  expect(formatDigest(huge)).toBe("[since last turn: +2 more (loomr ls)]");
  for (const n of [10, 40, 400]) expect(Buffer.byteLength(formatDigest(items, n))).toBeLessThanOrEqual(n);
});

test("lead cursors: one file per (repo, terminal), monotonic, written whole (temp + rename), first digest starts at the tail", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cursor-")), file = join(dir, "feed-v2.jsonl");
  await run(["post", "--repo", "app", "--title", "x", "--thread", "X"], { env: { FEED_FILE: file, FEED_AUTHOR: "l" }, stdin: () => "" });
  await run(["verify", "--repo", "app", "--head", "9999999aaa", "--cmd", "c", "--exit", "0"], { env: { FEED_FILE: file, FEED_AUTHOR: "l" }, stdin: () => "" });
  expect(readLeadCursor(file, leadKey("app", "hc:t1"))).toBeNull();
  const first = await buildDeltaDigest(file, { repo: "app", terminal: "hc:t1" });
  expect(first).toEqual({ text: "", items: [], nextCursor: { id: (await readEvents(file)).at(-1).id, n: 2 } });
  expect(readLeadCursor(file, leadKey("app", "t1"))).toEqual(first.nextCursor); // hc:t1 and t1 are one terminal
  expect(commitLeadCursor(file, leadKey("app", "t1"), { id: "older", n: 1 })).toBe(false);
  expect(commitLeadCursor(file, leadKey("app", "t1"), { id: "e-new", n: 3 })).toBe(true);
  expect(commitLeadCursor(file, leadKey("other", "t1"), { id: "o", n: 1 })).toBe(true);
  expect(readdirSync(cursorPath(file)).sort()).toEqual(["app%40t1.json", "other%40t1.json"]);
  expect(JSON.parse(readFileSync(cursorPath(file, "app@t1"), "utf8"))).toMatchObject({ id: "e-new", n: 3 });
  expect(readFileSync(cursorPath(file, "other@t1"), "utf8")).toEndWith("\n");
  expect((await Array.fromAsync(new Bun.Glob("**/*.{tmp,claim}").scan(dir))).length).toBe(0);
});
