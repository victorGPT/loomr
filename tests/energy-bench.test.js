import { afterAll, beforeAll, expect, setSystemTime, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEvents, makeEvent } from "../cli/ledger.js";
import { outlinesDir, writeOutline } from "../cli/outline.js";
import { markerOf, writeMarker } from "../cli/registry.js";
import { serve } from "../cli/serve.js";

const MINUTE = 60_000, MODFEED = "/bench/flockbook-modfeed", OUTLINES = 6, HEAD = "a1".repeat(20);
const BEFORE = {
  "no client": { readTx: 164, hc: 6, modfeed: 0, outline: 72 },
  "one idle tab": { readTx: 906, hc: 26, modfeed: 0, outline: 72 },
  "one tab on a blocked Lead": { readTx: 923, hc: 36, modfeed: 32, outline: 72 },
};
const turns = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((done) => setImmediate(done)); };

function virtualClock() {
  const real = { setTimeout, clearTimeout, setInterval, clearInterval }, timers = new Map();
  let now = Date.now() + 60 * MINUTE, next = 1;
  const add = (every) => (job, ms = 0, ...args) => {
    const id = next++, wait = Math.max(1, ms || 0);
    timers.set(id, { at: now + wait, every: every ? wait : 0, job: () => job(...args) });
    return { id, ref() { return this; }, unref() { return this; }, [Symbol.toPrimitive]: () => id };
  };
  const drop = (t) => { if (t) timers.delete(Number(t)); };
  Object.assign(globalThis, { setTimeout: add(false), clearTimeout: drop, setInterval: add(true), clearInterval: drop });
  setSystemTime(new Date(now));
  return {
    fired: 0,
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
        if (!due) break;
        const [id, t] = due;
        if (t.at > now) this.fired++;
        now = Math.max(now, t.at);
        if (t.every) t.at = now + t.every; else timers.delete(id);
        setSystemTime(new Date(now));
        t.job();
        await turns();
      }
      now = end;
      setSystemTime(new Date(now));
      await turns();
    },
    restore() { Object.assign(globalThis, real); setSystemTime(); },
  };
}

const LEAD = { address: "t10", name: null, state: "live", status: "blocked", agent: "claude", turn: 4, cwd: "/bench/app", label: null };
const CARD = { type: "card", kind: "question", request: "toolu_q", unread: 0, question: { questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] } };
function bench() {
  const dir = mkdtempSync(join(tmpdir(), "energy-")), file = join(dir, "loomr.db"), log = join(dir, "session.jsonl"), n = { readTx: 0, hc: 0, modfeed: 0, outline: 0 };
  const at = (kind, fields) => makeEvent({ kind, author: "bench", repo: "app", role: "orchestrator", ...fields });
  appendEvents(file, () => [
    ...Array.from({ length: 12 }, (_, i) => at("intent", { thread: "T" + i, title: "T" + i, terminal: "t10" })),
    at("intent", { thread: "OBS", title: "OBS", setpoint: "p95", observe_window_s: 86_400 }),
    at("evidence", { thread: "OBS", role: "worker", evidence: { cmd: "check", exit: 0, head: HEAD, summary: null }, body: "done" }),
    at("verify", { thread: "OBS", role: "system", evidence: { cmd: "check", exit: 0, head: HEAD, summary: null } }),
  ]);
  writeMarker(markerOf(file, "t10"), { terminal: "t10", repo: "app", agent: "claude", ts: new Date().toISOString() });
  mkdirSync(outlinesDir(file), { recursive: true });
  for (let i = 0; i < OUTLINES; i++) writeOutline(file, "repo" + i, [{ id: "bench" + i, text: "item", depth: 0, collapsed: false, queued: null, promoted: { repo: "repo" + i, terminal: "t10", sentAt: "2026-01-01T00:00:00.000Z", mode: "now" } }]);
  writeFileSync(log, "1\n");
  const past = new Date(Date.now() - MINUTE);
  utimesSync(log, past, past);
  const jsonl = (...lines) => ({ code: 0, stdout: [{ type: "header", protocol: 1 }, ...lines, { type: "end", ok: true }].map((l) => JSON.stringify(l) + "\n").join(""), stderr: "" });
  const exec = async (cmd) => {
    if (cmd[0] === "hc" && cmd[1] === "ls") { n.hc++; return { code: 0, stdout: JSON.stringify({ terminals: [LEAD] }), stderr: "" }; }
    if (cmd[0] === MODFEED && cmd[1] === "feed") { n.modfeed++; return jsonl({ type: "log", agent: "claude", path: log }, { type: "row", id: "u1", k: "user", text: "hi" }); }
    if (cmd[0] === MODFEED && cmd[1] === "card") { n.modfeed++; return jsonl(CARD); }
    return { code: 1, stdout: "", stderr: "" };
  };
  return { dir, file, exec, n, env: { FEED_FILE: file, HOME: dir, FLOCKBOOK_MODFEED: MODFEED } };
}

const got = {}, spies = [];
let clock, world, server, base;
const ask = async (path, init) => { const r = await fetch(base + path, init); return [r.status, await r.text()]; };
async function minute(name, poll = null) {
  const from = { ...world.n }, fired = clock.fired;
  for (let s = 0; s < 60; s += 2) {
    if (poll) await poll(s);
    await clock.pass(2000);
  }
  got[name] = { ...Object.fromEntries(Object.entries(world.n).map(([k, v]) => [k, v - from[k]])), wakeups: clock.fired - fired };
}
const orchTab = async (s) => {
  const want = ["/api/orch/feed?terminal=t10&limit=80", "/api/orch/card?terminal=t10", ...(s % 14 === 0 ? ["/api/orch/list?repo=app"] : []), ...(s % 30 === 0 ? ["/api/state", "/api/terminals"] : [])];
  expect(await Promise.all(want.map(async (path) => [path, (await ask(path))[0]]))).toEqual(want.map((path) => [path, 200]));
};

beforeAll(async () => {
  world = bench();
  const transaction = Database.prototype.transaction, parse = JSON.parse;
  spies.push(spyOn(Database.prototype, "transaction").mockImplementation(function (fn) {
    const tx = transaction.call(this, fn);
    return new Proxy(tx, { get: (t, k) => { if (k === "deferred") world.n.readTx++; return t[k]; } });
  }), spyOn(JSON, "parse").mockImplementation((text, ...more) => { if (typeof text === "string" && /"id":"bench\d/.test(text)) world.n.outline++; return parse(text, ...more); }));
  clock = virtualClock();
  server = serve({ port: 0, env: world.env, exec: world.exec, chat: { watch() {}, async close() {} }, updateMs: 0 });
  base = "http://127.0.0.1:" + server.port;
});
afterAll(async () => {
  await server?.stop(true);
  clock?.restore();
  for (const s of spies) s.mockRestore();
  rmSync(world.dir, { recursive: true, force: true });
});

test("an idle serve and one idle tab cost a tenth or less of what they did (hc ls a fifth), and a change still reaches the tab", async () => {
  await clock.pass(MINUTE);
  await minute("no client");
  const off = new AbortController(), pushed = [], stream = await fetch(base + "/api/state/stream", { signal: off.signal });
  expect(stream.status).toBe(200);
  (async () => { for await (const chunk of stream.body) pushed.push(...new TextDecoder().decode(chunk).split("\n").filter((l) => l.startsWith("data: "))); })().catch(() => {});
  await clock.pass(3 * MINUTE);
  await minute("one idle tab");
  await orchTab(0);
  await clock.pass(2000);
  await minute("one tab on a blocked Lead", orchTab);
  console.log("energy " + JSON.stringify(got));
  for (const [name, was] of Object.entries(BEFORE)) for (const [what, n] of Object.entries(was)) expect([name, what, got[name][what] * (what === "hc" ? 5 : 10) <= n]).toEqual([name, what, true]);
  const seen = pushed.length;
  appendEvents(world.file, () => [makeEvent({ kind: "intent", author: "bench", repo: "app", role: "orchestrator", thread: "NEW", title: "NEW" })]);
  await clock.pass(2100);
  for (let i = 0; i < 400 && pushed.length === seen; i++) await Bun.sleep(5);
  expect(pushed.length).toBe(seen + 1);
  const [status, health] = await ask("/api/health");
  expect([status, JSON.parse(health).ok]).toEqual([200, true]);
  off.abort();
}, 20_000);
