import { test, expect, afterAll } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { reduceThreads } from "../core/ledger.js";
import { run } from "../cli/feed.js";
import { serve } from "../cli/serve.js";
import { refuse } from "./store-fixture.js";

function fakeHc() {
  const calls = [];
  const box = { calls, live: true, lead: false, leadStatus: "idle", sendAnswer: { code: 0, stdout: "", stderr: "" } };
  box.exec = async (cmd) => {
    calls.push(cmd);
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: [...(box.live ? [{ address: "t9", state: "live", status: "done", turn: 2 }] : []), ...(box.lead ? [{ address: "t1", state: "live", status: box.leadStatus }] : [])] }), stderr: "" };
    if (cmd[1] === "send") return cmd[2] === "t9" ? box.sendAnswer : { code: 0, stdout: "", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return box;
}
const HC_NOT_FOUND = { code: 1, stdout: JSON.stringify({ error: { kind: "not_found", message: "no terminal t9" } }), stderr: "" };
const HC_DENIED = { code: 1, stdout: "", stderr: "hc: permission denied" };
const quietChat = { watch() {}, history: () => ({}), subscribe: () => () => {}, running: () => false };

const servers = [];
afterAll(() => { for (const s of servers) s.stop(true); });

async function setup() {
  const file = join(mkdtempSync(join(tmpdir(), "serve-dead-")), "loomr.db");
  const hc = fakeHc();
  const env = { FEED_FILE: file, FEED_AUTHOR: "orch", FEED_TERMINAL: "t1" };
  const feed = (args, extra = {}) => run(args, { env: { ...env, LOOM_NO_NOTIFY: "1", ...extra }, exec: hc.exec, stdin: () => "" });
  await feed(["post", "--repo", "alpha", "--title", "Blocked", "--thread", "B1"]);
  await feed(["dispatch", "B1", "--worker", "w1", "--terminal", "t9", "--accept", "go"]);
  await feed(["reply", "B1", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "A", "--option", "B", "--recommend", "A", "A or B?"], { FEED_TERMINAL: "t9" });
  const server = serve({ port: 0, env, exec: hc.exec, chat: quietChat, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0 });
  servers.push(server);
  const post = (body) => fetch("http://127.0.0.1:" + server.port + "/api/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  hc.calls.length = 0;
  return { file, hc, post };
}
const sends = (hc) => hc.calls.filter((c) => c[1] === "send").map((c) => c.slice(2));
const lastHuman = async (file) => (await readEvents(file)).filter((e) => e.thread === "B1" && e.kind === "reply" && e.role === "human").at(-1);
const unblocked = async (file) => !reduceThreads(await readEvents(file)).find((t) => t.thread === "B1").blocked_kind;
const offline = (text, why = "worker t9 is offline") => ["t1", `<loomr> B1 human answered (${text}) · ${why} · loomr show B1`];

test("POST /api/reply on a BLOCKED thread with a live worker records the answer, then sends the worker one notice naming it; the Lead is left alone", async () => {
  const { file, hc, post } = await setup();
  hc.lead = true;
  const r = await post({ thread: "B1", text: "A" });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, thread: "B1", approved: false, sent: "t9" });
  const ev = await lastHuman(file);
  expect(ev.body).toBe("A");
  expect(sends(hc)).toEqual([["t9", "<loomr> B1 human reply (A) · loomr body " + ev.id]]);
  expect(await unblocked(file)).toBe(true);
  expect(existsSync(join(dirname(file), "raw-sent.jsonl"))).toBe(false);
});

test("POST /api/reply on a BLOCKED thread whose worker is gone: recorded, unblocked, and the live Lead is interrupted so nothing deadlocks", async () => {
  const { file, hc, post } = await setup();
  hc.live = false; hc.lead = true;
  const r = await post({ thread: "B1", text: "B" });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, thread: "B1", approved: false, sent: null });
  expect(sends(hc)).toEqual([offline("B")]);
  expect((await lastHuman(file)).body).toBe("B");
  expect(await unblocked(file)).toBe(true);
});

test("POST /api/reply with no live worker and no live Lead: still recorded and unblocked, nothing sent, never an error", async () => {
  const { file, hc, post } = await setup();
  hc.live = false;
  const r = await post({ thread: "B1", text: "B" });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, thread: "B1", approved: false, sent: null });
  expect(sends(hc)).toEqual([]);
  expect(await unblocked(file)).toBe(true);
});

test("POST /api/reply that could tell nobody says so: the answer stays recorded and the response carries why the Lead was not told", async () => {
  const { file, hc, post } = await setup();
  hc.live = false; hc.lead = true; hc.leadStatus = "working";
  const allow = refuse(file, "1", "notify_queue"), r = await post({ thread: "B1", text: "B" });
  allow();
  expect([r.status, await r.json()]).toEqual([200, { ok: true, thread: "B1", approved: false, sent: null, warning: "lead not told: the store refused" }]);
  expect(sends(hc)).toEqual([]);
  expect((await lastHuman(file)).body).toBe("B");
  expect(await (await post({ thread: "B1", text: "again" })).json()).toEqual({ ok: true, thread: "B1", sent: null });
});

test("POST /api/reply: a worker that dies before the send (not_found), or any refused send, leaves the answer recorded and goes to the Lead", async () => {
  for (const [answer, note] of [[HC_NOT_FOUND, "not delivered to t9: "], [HC_DENIED, "not delivered to t9: hc: permission denied"]]) {
    const { file, hc, post } = await setup();
    hc.sendAnswer = answer; hc.lead = true;
    const r = await post({ thread: "B1", text: "A" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, thread: "B1", approved: false, sent: null });
    const [first, second, ...rest] = sends(hc);
    expect([first[0], rest]).toEqual(["t9", []]);
    expect(second[0]).toBe("t1");
    expect(second[1]).toStartWith("<loomr> B1 human answered (A) · " + note);
    expect((await lastHuman(file)).body).toBe("A");
    expect(await unblocked(file)).toBe(true);
  }
});
