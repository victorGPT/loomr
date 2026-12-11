// A view that is not on screen asks the helper nothing: another screen of the stack, a stack of
// another layout that holds these views, or the window down. Shown again, it catches up at once.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake, log, reset } from "./stub/herdr.mjs";
import { calls } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { ChatView } from "../../mods/loomr/chat.js";
import { startTop, command } from "../../mods/loomr/top.js";
import { viewOnScreen, KEY_SCREEN } from "../../mods/loomr/state.js";
import { forgetCommands } from "../../mods/loomr/sidecar.js";
import { KEY_JUMP, KEY_ON, forgetResources, forgetCache } from "../../mods/loomr/resources.js";

const jl = (...lines) => ({ code: 0, stdout: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", stderr: "" });
const header = (command) => ({ type: "header", protocol: 1, sidecar: "0.1.0", command });
const end = { type: "end", ok: true };
const fb = (id, view) => ({ id, type: "block", content: { mod: "loomr", props: { view } } });
const blank = (id) => ({ id, type: "block", content: { mod: "other", props: { view: "blank" } } });

// This mod's own layout: sidebar + screen stack ("chat" and "tab").
const own = (active, sidebarHidden = false) => ({ id: "root", type: "row", children: [
  { id: "sidebar", type: "column", hidden: sidebarHidden, children: [fb("side", "side")] },
  { id: "work", type: "column", children: [
    { id: "screen", type: "stack", active, children: [fb("chat", "chat"), { id: "tab", type: "column", children: [] }] }] }] });
// Another layout that holds the chat in a stack of its own ("view"), beside a blank stack. No sidebar.
const other = (view, deck = "desktop", hidden = false) => ({ id: "root", type: "row", children: [
  { id: "deck", type: "stack", active: deck, children: [
    { id: "desktop", type: "column", hidden, children: [
      { id: "view", type: "stack", active: view, children: [{ id: "view-tab", type: "block", content: { tab: "active" } }, fb("view-chat", "chat")] }] },
    { id: "grid", type: "column", children: [] }] },
  { id: "screen", type: "stack", active: "chat", children: [blank("tab"), blank("chat")] }] });

const asked = () => log.exec.map(([, args]) => args[0]);

beforeEach(() => {
  reset(); calls.length = 0; forgetCommands(); forgetResources(); forgetCache();
  fake.spaces = [space()];
  fake.agents = [agent("t1", "working")];
  fake.window = { platform: "linux", titlebar: "none", buttons: false, maximized: false, fullscreen: false, active: true, visible: true };
});

test("viewOnScreen: the view's block on the shown path, in whatever layout holds it", () => {
  assert.equal(viewOnScreen("chat"), null, "no layout: a window of its own");
  fake.layout = own("chat", true);
  assert.equal(viewOnScreen("chat"), true);
  assert.equal(viewOnScreen("side"), false, "in the hidden sidebar");
  fake.layout = own("chat", false);
  assert.equal(viewOnScreen("side"), true);
  fake.layout = own("tab"); fake.shared[KEY_SCREEN] = "chat";
  assert.equal(viewOnScreen("chat"), false, "the live tree decides, whatever loomr.screen says");
  fake.layout = other("view-tab");
  assert.equal(viewOnScreen("chat"), false, "another layout's stack shows the panes");
  fake.layout = other("view-chat");
  assert.equal(viewOnScreen("chat"), true);
  assert.equal(viewOnScreen("side"), null, "no sidebar in that layout");
  fake.layout = other("view-chat", "grid");
  assert.equal(viewOnScreen("chat"), false, "another screen of the layout");
  fake.layout = other("view-chat", "desktop", true);
  assert.equal(viewOnScreen("chat"), false, "hidden on the way");
});

const rows = (...ids) => jl(header("feed"), { type: "log", agent: "claude", path: "/logs/s.jsonl", start: 0, size: 10, cursor: `c-${ids.at(-1)}`, model: "m" },
  { type: "splice", at: 0, count: ids.length }, ...ids.map((id, i) => ({ type: "row", id, k: i % 2 ? "assistant" : "user", text: id, ts: i })), end);

test("chat: not on screen, it asks the helper nothing, from the start; shown again, it reads at once and opens at the end", async () => {
  fake.exec = (_c, args) => (args[0] === "feed" ? rows("u1") : jl(header(args[0]), end));
  fake.layout = other("view-tab");
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle(); v.width = 900;
  for (let i = 0; i < 5; i++) { v.lastPoll = 0; v.composer.statusAt = 0; await v.tick(cx); await cx.settle(); }
  assert.deepEqual(asked(), [], "the panes are shown: no feed, status, or card");
  v.follow = false; v.lastPoll = Date.now(); calls.length = 0;
  fake.layout = other("view-chat");
  await v.tick(cx); await cx.settle();
  assert.ok(asked().includes("feed"), "shown again: the feed is read at once");
  assert.equal(v.follow, true, "and it opens at the newest row");
  assert.ok(calls.some((c) => c[0] === "scroll_to_item"));
  log.exec.length = 0;
  fake.window.visible = false;
  v.lastPoll = 0; v.composer.statusAt = 0; await v.tick(cx); await cx.settle();
  assert.deepEqual(asked(), [], "the window down: nothing either");
});

test("chat: the window brought back keeps the place you were reading and reads at once", async () => {
  fake.exec = (_c, args) => (args[0] === "feed" ? rows("u1", "a1") : jl(header(args[0]), end));
  fake.layout = other("view-chat");
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle(); v.width = 900;
  await v.tick(cx); await cx.settle();
  v.follow = false; v.lastPoll = Date.now();
  fake.window.visible = false; await v.tick(cx); await cx.settle();
  log.exec.length = 0; calls.length = 0;
  fake.window.visible = true; await v.tick(cx); await cx.settle();
  assert.equal(v.follow, false, "reading older rows: still there");
  assert.ok(!calls.some((c) => c[0] === "scroll_to_item"));
  assert.ok(asked().includes("feed"), "and it reads at once");
});

test("chat: in this mod's own layout, the chat reads while it is the shown screen", async () => {
  fake.exec = (_c, args) => jl(header(args[0]), end);
  fake.layout = own("tab"); fake.shared[KEY_SCREEN] = "tab";
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle();
  v.lastPoll = 0; await v.tick(cx); await cx.settle();
  assert.deepEqual(asked(), []);
  fake.layout = own("chat"); fake.shared[KEY_SCREEN] = "chat";
  await v.tick(cx); await cx.settle();
  assert.ok(asked().includes("feed"));
});

test("chat: Show in chat waits for the chat on screen and its first read, then finds a row added meanwhile", async () => {
  let list = ["u1", "a1"];
  fake.exec = (_c, args) => (args[0] === "feed" ? rows(...list) : jl(header(args[0]), end));
  fake.layout = own("chat");
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle(); v.width = 900;
  await v.tick(cx); await cx.settle();
  fake.layout = own("tab"); await v.tick(cx); await cx.settle();
  list = ["u1", "a1", "u2", "a2"];
  fake.shared[KEY_JUMP] = { terminal: "t1", row: "u2", at: Date.now() };
  await v.tick(cx); await cx.settle();
  assert.equal(v.pendingJump, null, "not taken while the chat is away");
  calls.length = 0;
  fake.layout = own("chat");
  await v.tick(cx); await cx.settle();
  await v.tick(cx); await cx.settle();
  assert.deepEqual(log.notify, [], "no 'not found' from the rows read before");
  assert.deepEqual(calls.filter((c) => c[0] === "scroll_to_item").at(-1), ["scroll_to_item", 2, "top"], "the row read on the way in");
  assert.equal(v.pendingJump, null);
});

test("the Resources badge is asked by the sidebar alone, while it is on screen", async () => {
  fake.exec = (_c, args) => args[0] === "version"
    ? jl(header("version"), { type: "version", commands: ["version", "resources"] }, end)
    : jl(header(args[0]), end);
  fake.layout = own("chat", false);
  const screen = fakeCx(); startTop(screen, {}, "chat"); await screen.settle();
  assert.equal(screen.timers.find((t) => t.ms === 3000), undefined, "chat does not poll the badge");
  assert.ok(!asked().includes("resources"));
  fake.layout = own("chat", true);
  const cx = fakeCx(); startTop(cx, {}, "side"); await cx.settle();
  const badge = cx.timers.find((t) => t.ms === 3000);
  badge.f(cx); await cx.settle();
  assert.ok(!asked().includes("resources"), "the sidebar hidden");
  fake.layout = own("chat", false);
  badge.f(cx); await cx.settle();
  assert.ok(asked().includes("resources"));
});

test("the Resources key works in a layout without the sidebar, which never asked the helper", async () => {
  fake.exec = (_c, args) => args[0] === "version"
    ? jl(header("version"), { type: "version", commands: ["version", "resources"] }, end)
    : jl(header(args[0]), end);
  fake.layout = other("view-tab");
  await command("resources");
  assert.equal(fake.shared[KEY_ON], true);
  assert.ok(log.overlays.length > 0, "the Resources window opens");
});

test("chat: Show in chat after the chat was away keeps waiting through a failed read and follows a new log", async () => {
  let answer = () => rows("u1", "a1");
  fake.exec = (_c, args) => (args[0] === "feed" ? answer() : jl(header(args[0]), end));
  fake.layout = own("chat");
  const cx = fakeCx(); const v = new ChatView(cx); await cx.settle(); v.width = 900;
  await v.tick(cx); await cx.settle();
  fake.layout = own("tab"); await v.tick(cx); await cx.settle();
  fake.shared[KEY_JUMP] = { terminal: "t1", row: "u9", at: Date.now() };
  answer = () => ({ code: 1, stdout: "", stderr: "busy" });
  fake.layout = own("chat");
  await v.tick(cx); await cx.settle();
  await v.tick(cx); await cx.settle();
  assert.deepEqual(log.notify, [], "a failed read is not the read it waits for");
  assert.ok(v.pendingJump);
  answer = () => jl(header("feed"), { type: "log", agent: "claude", path: "/logs/new.jsonl", start: 0, size: 10, cursor: "n1", model: "m" },
    { type: "splice", at: 0, count: 2 }, { type: "row", id: "u9", k: "user", text: "q", ts: 1 }, { type: "row", id: "a9", k: "assistant", text: "a", ts: 2 }, end);
  v.lastPoll = 0; await v.tick(cx); await cx.settle();
  await v.tick(cx); await cx.settle();
  assert.equal(v.pendingJump, null);
  assert.deepEqual(log.notify, []);
  assert.deepEqual(calls.filter((c) => c[0] === "scroll_to_item").at(-1), ["scroll_to_item", 0, "top"]);
});

test("the Resources key asks the helper again after it could not answer", async () => {
  fake.exec = () => ({ code: 127, stdout: "", stderr: "missing" });
  fake.layout = other("view-tab");
  await command("resources");
  assert.equal(log.overlays.length, 0);
  fake.exec = (_c, args) => args[0] === "version"
    ? jl(header("version"), { type: "version", commands: ["version", "resources"] }, end)
    : jl(header(args[0]), end);
  await command("resources");
  assert.equal(fake.shared[KEY_ON], true);
  assert.ok(log.overlays.length > 0);
});
