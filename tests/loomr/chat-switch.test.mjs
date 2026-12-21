import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fake, log, reset } from "./stub/herdr.mjs";
import { calls } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { ChatView, READ_MS } from "../../mods/loomr/chat.js";
import { forgetCommands } from "../../mods/loomr/sidecar.js";
import { KEY_CONFIG } from "../../mods/loomr/config.js";

const jl = (...lines) => ({ code: 0, stdout: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", stderr: "" });
const header = (command) => ({ type: "header", protocol: 1, sidecar: "0.1.0", command });
const end = { type: "end", ok: true };
const rows = (...ids) => jl(header("feed"), { type: "log", agent: "claude", path: "/logs/s.jsonl", start: 0, size: 10, cursor: `c-${ids.at(-1)}`, model: "m" },
  { type: "splice", at: 0, count: ids.length }, ...ids.map((id, i) => ({ type: "row", id, k: i % 2 ? "assistant" : "user", text: id, ts: i })), end);
const answer = (args) => (args[0] === "feed" ? rows("u1", "a1") : args[0] === "version" ? jl(header("version"), { type: "version", commands: ["picture"] }, end) : jl(header(args[0]), end));
const never = () => new Promise(() => {});
const feeds = () => log.exec.filter(([, a]) => a[0] === "feed");

const realNow = Date.now;
let clock = 0;
beforeEach(() => {
  reset(); calls.length = 0; forgetCommands();
  fake.spaces = [space()];
  fake.agents = [agent("t1", "working")];
  fake.shared[KEY_CONFIG] = { file: { orchestrator_mode: false }, bad: false, text: null };
  clock = realNow(); Date.now = () => clock;
});
afterEach(() => { Date.now = realNow; });

async function startDuringSwitch() {
  let settingUp = true;
  fake.exec = (_c, args) => (settingUp ? never() : answer(args));
  const cx = fakeCx(); const v = new ChatView(cx);
  await new Promise((r) => setTimeout(r, 0));
  settingUp = false;
  await cx.settle();
  return { cx, v };
}

test("a chat started by a layout switch asks nothing while it is set up: its first read loads the chat", async () => {
  const { v } = await startDuringSwitch();
  assert.equal(v.feed().loaded, true, "not held on Loading…");
  assert.deepEqual(v.feed().rows.map((r) => r.id), ["u1", "a1"]);
});

test("also the second copy, whose module already knows the helper's commands (no ask before the read)", async () => {
  fake.exec = (_c, args) => answer(args);
  const first = fakeCx(); new ChatView(first); await first.settle();
  assert.equal(feeds().length, 1);
  const { v } = await startDuringSwitch();
  assert.equal(v.feed().loaded, true);
});

test("a read the host never answers holds the reads after it only READ_MS; its answer, if it ever comes, is dropped", async () => {
  let late = null;
  fake.exec = (_c, args) => (args[0] === "feed" && !late ? new Promise((r) => { late = r; }) : answer(args));
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle();
  assert.equal(feeds().length, 1); assert.equal(v.feed().loaded, false);
  clock += READ_MS - 1; v.lastPoll = 0; await v.tick(cx); await cx.settle();
  assert.equal(feeds().length, 1, "a read still out within READ_MS: no second one");
  clock += 1; v.lastPoll = 0; await v.tick(cx); await cx.settle();
  assert.equal(feeds().length, 2, "past READ_MS the read no longer counts: read again");
  assert.equal(v.feed().loaded, true);
  assert.deepEqual(v.feed().rows.map((r) => r.id), ["u1", "a1"]);
  late(rows("old")); await cx.settle(); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(v.feed().rows.map((r) => r.id), ["u1", "a1"], "the lost read's late answer would write older rows over newer ones");
  clock += 2000; await v.tick(cx); await cx.settle();
  assert.equal(feeds().length, 3, "and polling goes on");
});
