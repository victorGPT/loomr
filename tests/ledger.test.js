import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readThread } from "../cli/ledger.js";
import { foldThreads } from "../core/ledger.js";
import { seed } from "./store-fixture.js";

const goal = () => makeEvent({ kind: "intent", role: "orchestrator", thread: "T1", repo: "app", author: "lead", title: "goal" });
const sent = (more) => makeEvent({ kind: "dispatch", role: "orchestrator", thread: "T1", repo: "app", author: "lead", body: "go", assignee: { worker: "w", terminal: "t9", ...more } });
const freed = (over = {}) => makeEvent({ kind: "progress", role: "system", thread: "T1", repo: "app", author: "loomr", body: "retired", released: true, ...over });
const place = (...events) => { const { workspace, worktree, checkout } = foldThreads([goal(), ...events])[0]; return { workspace, worktree, checkout }; };

test("a dispatch says where its worker works, and says it whole: readonly, direct with its checkout, or worktree with its path", () => {
  expect(place(sent({ workspace: "readonly" }))).toEqual({ workspace: "readonly", worktree: null, checkout: null });
  expect(place(sent({ workspace: "direct", worktree: null, checkout: "/w/app" }))).toEqual({ workspace: "direct", worktree: null, checkout: "/w/app" });
  expect(place(sent({ workspace: "worktree", worktree: "/w/app-t1" }))).toEqual({ workspace: "worktree", worktree: "/w/app-t1", checkout: null });
  for (const bad of [{ workspace: "home" }, { workspace: "toString" }, { workspace: null }, { workspace: "worktree" }, { workspace: "worktree", worktree: null }, { workspace: "direct", worktree: null }, { workspace: "direct", checkout: "/w/app" }, { workspace: "direct", worktree: "/w/app-t1", checkout: "/w/app" },
    { workspace: "readonly", worktree: "/w/app-t1" }, { worktree: null }, { checkout: "/w/app" }]) expect(() => sent(bad)).toThrow("assignee must be");
});

test("a dispatch written before there were workspaces still reads, and one that names none leaves the thread where it works", () => {
  expect(place(sent({ worktree: "/w/app-t1" }))).toEqual({ workspace: null, worktree: "/w/app-t1", checkout: null });
  expect(place(sent({ workspace: "direct", worktree: null, checkout: "/w/app" }), sent({}))).toEqual({ workspace: "direct", worktree: null, checkout: "/w/app" });
  expect(place(sent({ workspace: "worktree", worktree: "/w/app-t1" }), sent({ workspace: "direct", worktree: null, checkout: "/w/app" }))).toEqual({ workspace: "direct", worktree: null, checkout: "/w/app" });
});

test("only loomr's own progress event releases the main checkout, and the stored thread agrees with the fold", () => {
  const events = [goal(), sent({ workspace: "direct", worktree: null, checkout: "/w/app" }), freed()], file = join(mkdtempSync(join(tmpdir(), "ledger-")), "loomr.db");
  expect(place(...events.slice(1))).toEqual({ workspace: null, worktree: null, checkout: null });
  seed(file, ...events);
  expect(readThread(file, "T1")).toMatchObject({ workspace: null, checkout: null, terminal: "t9" });
  for (const over of [{ role: "worker" }, { kind: "reply" }, { released: "yes" }, { released: false }]) expect(() => freed(over)).toThrow("released is true");
});
