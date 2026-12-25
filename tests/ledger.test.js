import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, newEventId, readThread } from "../cli/ledger.js";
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

test("owns are set by an intent and widened by a decision, never a worker's: the new paths join the old ones, once each", () => {
  const decision = (owns, over = {}) => makeEvent({ kind: "decision", role: "orchestrator", thread: "T1", repo: "app", author: "lead", body: "ok", owns, ...over });
  const owned = makeEvent({ ...goal(), id: undefined, owns: ["a.js", "b/"] }), owns = (...events) => foldThreads(events)[0].owns;
  expect(owns(owned, decision(["c.js", "a.js"]), decision(["d.js"], { role: "human" }))).toEqual(["a.js", "b/", "c.js", "d.js"]);
  expect([owns(goal(), decision(["c.js"])), owns(owned, decision(undefined))]).toEqual([["c.js"], ["a.js", "b/"]]);
  for (const [bad, over] of [[["c.js"], { role: "worker" }], [[]], ["c.js"], [[""]], [["c.js"], { kind: "reply" }], [["c.js"], { kind: "progress" }]]) expect(() => decision(bad, over)).toThrow("owns is a non-empty string[]");
});

test("evidence.base is a verify's own finding: no worker's evidence can say where its branch began", () => {
  const said = (kind, base) => makeEvent({ kind, role: kind === "verify" ? "system" : "worker", author: "w", repo: "app", thread: "T", body: "x", evidence: { cmd: "c", exit: 0, head: "a".repeat(40), summary: null, base } });
  expect(said("verify", "b".repeat(40)).evidence.base).toBe("b".repeat(40));
  for (const [kind, base] of [["evidence", "b".repeat(40)], ["verify", ""], ["verify", 7]]) expect(() => said(kind, base)).toThrow("evidence.base is the commit");
});

test("event ids made within one millisecond never meet: 48 random bits after the clock, so 200,000 of them are 200,000", () => {
  const now = Date.parse("2026-12-25T00:00:00Z"), ids = Array.from({ length: 200_000 }, () => newEventId(now));
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(ids.map((id) => id.length)).size).toBe(1);
  for (const id of ids.slice(0, 100)) expect(id).toMatch(/^e[0-9a-z]{8}[0-9a-f]{12}$/);
});
