import { expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";
import { readEvents, readThread } from "../cli/ledger.js";
import { armWatchdog, enqueueNotification, flushNotifyQueue, readArms, tickWorkerWatchdog } from "../cli/notify-queue.js";
import { answerLimit, bounded, makeRuntime, NoAnswer, spawnExec } from "../cli/runtime.js";
import { handler } from "../cli/serve.js";
import { hcTerminals, queryHc } from "../cli/terminals.js";
import { queued } from "./store-fixture.js";

const DOWN = '{"error":{"kind":"unavailable","message":"cannot open core start lock"}}';
const NO_LIST = { hc: "ls --json printed no list of terminals", rex: "block ls --json printed no list of blocks" };
const SILENCES = [
  ["exit 1", "core is not running", async () => ({ code: 1, stdout: "", stderr: "core is not running\nmore" })],
  ["an error object", "cannot open core start lock", async () => ({ code: 5, stdout: DOWN, stderr: "" })],
  ["a spawn that fails", "ENOENT: hc", async () => { throw new Error("ENOENT: hc"); }],
  ["garbage", null, async () => ({ code: 0, stdout: "<html>", stderr: "" })],
  ["no list", null, async () => ({ code: 0, stdout: "{}", stderr: "" })],
  ["a list that is none", null, async () => ({ code: 0, stdout: '{"terminals":{},"blocks":{}}', stderr: "" })],
  ["a list of no rows", null, async () => ({ code: 0, stdout: '{"terminals":[1],"blocks":[null]}', stderr: "" })],
  ["an error object on stderr", "cannot open core start lock", async () => ({ code: 5, stdout: "", stderr: DOWN + "\n" })],
];
const garbled = SILENCES[3][2], answering = (terminals, calls = []) => async (cmd) => { calls.push(cmd); return { code: 0, stdout: cmd[1] === "ls" ? JSON.stringify({ terminals }) : "", stderr: "" }; };

for (const name of ["hc", "rex"]) test(name + ": no answer, a bad answer and an empty answer are three things, and only the last means no terminals", async () => {
  const empty = makeRuntime(name, { env: {}, exec: async () => ({ code: 0, stdout: '{"terminals":[],"blocks":[]}', stderr: "" }) });
  expect([await empty.query(), await empty.status(), await empty.rows(), await empty.isLive("t1")]).toEqual([{ ok: true, list: [], sig: expect.any(String), why: null }, { ok: true, live: new Map(), why: null }, [], false]);
  for (const [how, why, exec] of SILENCES) {
    const rt = makeRuntime(name, { env: {}, exec }), said = why ?? NO_LIST[name];
    expect([how, await rt.query(), await rt.status()]).toEqual([how, { ok: false, list: [], sig: "unknown", why: said }, { ok: false, live: new Map(), why: said }]);
    for (const ask of [rt.rows, rt.liveStatus, rt.liveTerminals, () => rt.isLive("t1")]) {
      const e = await ask().catch((x) => x);
      expect([how, e instanceof NoAnswer, e.message]).toEqual([how, true, name + " did not answer: " + said]);
    }
  }
  await expect(hcTerminals(garbled)).rejects.toThrow("hc did not answer: ls --json printed no list of terminals");
  expect(await queryHc(garbled)).toMatchObject({ ok: false, list: [] });
});

async function impatient(act) {
  const asked = [], spy = spyOn(globalThis, "setTimeout").mockImplementation((fire, ms) => { asked.push(ms); queueMicrotask(fire); return 0; });
  try { return [await act(), asked]; } finally { spy.mockRestore(); }
}
test("every hc and rex call has a bound: one that never returns ends as exit 124, says so, and is told to stop", async () => {
  const signals = [], never = (_, { signal }) => { signals.push(signal); return new Promise(() => {}); };
  const hc = makeRuntime("hc", { env: {}, exec: never }), rex = makeRuntime("rex", { env: { REX_BIN: "/x/rex" }, exec: never }), job = { cwd: "/w", argv: ["claude"], label: "T1" };
  const [out, asked] = await impatient(async () => [await hc.status(), await rex.status(), await hc.send("t1", "x"), await hc.close("t1"), await hc.launch(job), await bounded(never)(["hc", "interrupt", "--json", "--timeout", "20", "t1"])]);
  expect(out).toEqual([
    { ok: false, live: new Map(), why: "hc ls timed out after 15s" }, { ok: false, live: new Map(), why: "rex block timed out after 15s" },
    { ok: false, note: "hc send timed out after 75s" }, { ok: false, note: "hc kill timed out after 30s" }, { ok: false, id: null, note: "hc run timed out after 30s" },
    { code: 124, stdout: "", stderr: "hc interrupt timed out after 35s" },
  ]);
  expect(asked).toEqual([15_000, 15_000, 75_000, 30_000, 30_000, 35_000]);
  expect(signals.map((s) => s.aborted)).toEqual(Array(6).fill(true));
  expect(["read", "keys", "ls"].map((verb) => answerLimit(["hc", verb]))).toEqual([15_000, 15_000, 15_000]);
});

const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
const until = async (done) => { for (let i = 0; i < 1000 && !done(); i++) await Bun.sleep(5); expect(done()).toBe(true); };
test("a hung hc is killed with everything it started, whatever signals it ignores; a call with no bound gets no group of its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hung-")), pids = join(dir, "pids"), hc = join(dir, "hc");
  writeFileSync(hc, "#!/bin/sh\ntrap '' HUP INT TERM\nsleep 300 &\necho \"$$ $!\" > " + pids + "\nwait\n", { mode: 0o755 });
  let fire = null;
  const spy = spyOn(globalThis, "setTimeout").mockImplementation((fn) => { fire = fn; return 0; }), call = bounded(spawnExec)([hc, "ls", "--json"]);
  spy.mockRestore();
  await until(() => existsSync(pids) && readFileSync(pids, "utf8").trim().split(" ").length === 2);
  const [parent, child] = readFileSync(pids, "utf8").trim().split(" ").map(Number);
  expect([gone(parent), gone(child)]).toEqual([false, false]);
  fire();
  expect(await call).toEqual({ code: 124, stdout: "", stderr: "hc ls timed out after 15s" });
  await until(() => gone(parent) && gone(child));
  const group = ["sh", "-c", "ps -o pgid= -p $$"], pgid = async (options) => Number((await spawnExec(group, options)).stdout), mine = Number(Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(process.pid)]).stdout.toString());
  expect(await pgid()).toBe(mine);
  expect(await pgid({ signal: new AbortController().signal })).not.toBe(mine);
  expect(["SIGHUP", "SIGINT", "SIGTERM"].flatMap((s) => process.listeners(s)).filter((f) => f.name === "stopGroups")).toEqual([]);
});

const W = [{ address: "t9", state: "live", status: "working" }, { address: "t1", state: "live", status: "idle", agent: "claude", cwd: "/w/app" }];
async function rig() {
  const HOME = mkdtempSync(join(tmpdir(), "silent-")), file = join(HOME, "loomr.db"), env = { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_TERMINAL: "t1", HOME };
  const cli = async (exec, ...args) => { try { const r = await run(args, { env, exec, stdin: () => "", now: Date.now() + (exec.late ?? 0), spawnTty: async () => { throw new Error("a Lead was started"); } }); return [r.code, r.out]; } catch (e) { return [e.exit ?? 1, e.message]; } };
  await cli(answering(W), "post", "--repo", "app", "--title", "Goal", "--thread", "T1");
  await cli(answering(W), "dispatch", "T1", "--worker", "w1", "--terminal", "t9", "--accept", "go");
  return { file, env, cli };
}

test("ls, brief, show and search say the terminals are unknown when hc is silent, and call no worker STALE; a terminal gone from an hc that answers still is", async () => {
  const r = await rig();
  for (const args of [["ls"], ["brief"], ["show", "T1"], ["search", "Goal"]]) {
    for (const [how, why, exec] of SILENCES) {
      const [code, out] = await r.cli(exec, ...args);
      expect([args[0], how, code, out]).toEqual([args[0], how, 0, expect.stringContaining("terminals unknown (hc: " + (why ?? NO_LIST.hc) + ")")]);
      expect(out).not.toMatch(/STALE|stale 1|offline/);
    }
    for (const [list, status] of [[W, /LIVE/], [[], /STALE|stale 1/]]) {
      const [code, out] = await r.cli(answering(list), ...args);
      expect([args[0], code, out]).toEqual([args[0], 0, expect.stringMatching(status)]);
      expect(out).not.toMatch(/unknown/i);
    }
  }
  const [, json] = await r.cli(garbled, "ls", "--json");
  expect(JSON.parse(json).map((t) => t.status)).toEqual(["UNKNOWN:t9"]);
  expect([(await r.cli(garbled, "ls", "--filter", "live"))[1], (await r.cli(garbled, "ls", "--stale"))[1]]).toEqual([expect.stringContaining("T1 UNKNOWN:t9"), expect.stringMatching(/^0 threads .* terminals unknown \(hc: [^\n]*\)\n$/)]);
});

test("what would close, replace or doubt a worker waits for an answer: dispatch, prune, retire and lead refuse or keep, and a reply says it was not delivered, never that the worker is offline", async () => {
  const r = await rig(), before = readEvents(r.file).length;
  expect(await r.cli(garbled, "dispatch", "T1", "--worker", "w2", "--terminal", "t8", "--accept", "go")).toEqual([1, expect.stringMatching(/may still hold T1: hc did not answer: .*--force takes it over/)]);
  const late = (exec) => Object.assign((...a) => exec(...a), { late: 864e5 * 9 });
  expect(await r.cli(late(garbled), "prune")).toEqual([0, expect.stringMatching(/^nothing to prune: .*\nterminals unknown \(hc: .*\): their threads are kept\n$/)]);
  expect(await r.cli(late(answering([])), "prune", "--dry-run")).toEqual([0, expect.stringMatching(/^would prune 1 threads .*\n.*T1/)]);
  mkdirSync(join(r.env.HOME, "orchestrators"));
  writeFileSync(join(r.env.HOME, "orchestrators", "t7"), JSON.stringify({ terminal: "t7", repo: "app", agent: "claude", ts: new Date().toISOString() }) + "\n");
  expect(await r.cli(garbled, "lead", "--repo", "app", "--dir", r.env.HOME)).toEqual([1, expect.stringMatching(/^app may already have a live lead \(t7\), terminals unknown \(hc: .*\); pass --force to start another$/)]);
  expect([readEvents(r.file).length, readThread(r.file, "T1").terminal]).toEqual([before, "t9"]);
  const [code, said] = await r.cli(garbled, "reply", "T1", "--role", "lead", "--kind", "reply", "keep going");
  expect([code, said]).toEqual([0, expect.stringContaining("not delivered to t9: hc did not answer: ls --json printed no list of terminals")]);
  expect(said).not.toContain("offline");
});

test("the watchdog leaves every arm in place while hc is silent, and the queue holds its notices: nobody is told that a worker is offline", async () => {
  const r = await rig(), sent = readEvents(r.file).at(-1).id;
  armWatchdog(r.file, { thread: "T1", repo: "app", terminal: "t9", eventId: sent, sentAt: Date.now() - 864e5 });
  enqueueNotification(r.file, { to: "t1", runtime: "hc", thread: "T1", repo: "app", role: "lead", kind: "evidence", summary: "s", text: "x", msg: "m" });
  const held = [readArms(r.file), queued(r.file)];
  expect(held.map((x) => x.length)).toEqual([1, 1]);
  for (const [how, why, exec] of SILENCES) {
    const calls = [], spied = (...a) => { calls.push(a[0]); return exec(...a); }, faults = ["hc did not answer: " + (why ?? NO_LIST.hc)];
    expect([how, await tickWorkerWatchdog({ file: r.file, env: r.env, exec: spied })]).toEqual([how, { kicked: [], escalated: [], disarmed: [], waiting: ["T1"], faults }]);
    expect([how, await flushNotifyQueue({ file: r.file, env: r.env, exec: spied })]).toMatchObject([how, { sent: 0, dropped: 0, pending: 1, faults }]);
    expect([how, calls.filter((c) => c[1] !== "ls"), readArms(r.file), queued(r.file)]).toEqual([how, [], ...held]);
  }
  expect(await tickWorkerWatchdog({ file: r.file, env: r.env, exec: answering([W[1]]) })).toMatchObject({ escalated: ["T1"] });
});

test("the web page: a silent hc keeps the last list it gave and says it is unknown; before the first one the list is an error, not empty; an action on a terminal is a 502", async () => {
  const r = await rig(), box = { exec: garbled }, get = async (path, init = {}) => { const res = await h(new Request("http://127.0.0.1:4200" + path, { ...init, headers: { host: "127.0.0.1:4200", "content-type": "application/json" } })); return [res.status, await res.json()]; };
  const h = handler({ env: r.env, exec: (...a) => box.exec(...a), chat: { watch() {}, async close() {} } }), post = (path, body) => get(path, { method: "POST", body: JSON.stringify(body) });
  const why = "hc did not answer: ls --json printed no list of terminals", real = Date.now, later = () => { const at = real() + (later.n = (later.n ?? 0) + 5000); Date.now = () => at; };
  try {
    expect(await get("/api/terminals")).toEqual([200, { terminals: [], live: {}, unknown: why }]);
    expect(await get("/api/orch/list")).toEqual([200, { ok: false, repo: null, error: why }]);
    for (const [path, body] of [["/api/orch/send", { terminal: "t1", text: "hi" }], ["/api/orch/interrupt", { terminal: "t1" }], ["/api/orch/keys", { terminal: "t1", keys: ["enter"] }]]) expect([path, await post(path, body)]).toEqual([path, [502, { ok: false, error: why }]]);
    const calls = [], failed = (await get("/api/health"))[1].errors_5xx;
    box.exec = answering(W, calls);
    expect((await post("/api/orch/keys", { terminal: "t1", keys: ["enter"] }))[0]).toBe(200);
    expect(calls.map((c) => c[1])).toEqual(["ls", "keys"]);
    later();
    expect((await get("/api/orch/list"))[1]).toMatchObject({ ok: true, orchestrators: [{ terminal: "t1" }] });
    box.exec = garbled; later();
    await get("/api/orch/list");
    const [status, list] = await get("/api/orch/list"), [, view] = await get("/api/terminals");
    expect([status, list.ok, list.unknown, list.orchestrators.map((o) => o.terminal)]).toEqual([200, true, why, ["t1"]]);
    expect([view.unknown, view.terminals.map((t) => t.address)]).toEqual([why, ["t9", "t1"]]);
    expect((await get("/api/health"))[1].errors_5xx).toBe(failed);
  } finally { Date.now = real; h.close?.(); }
});
