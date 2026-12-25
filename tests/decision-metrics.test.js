import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../cli/db.js";
import { appendEvents, makeEvent, readEvents } from "../cli/ledger.js";
import { DISMISS_TEXT } from "../cli/serve.js";
import { foldThreads } from "../core/ledger.js";
import { BASIS, classify, decisionMetrics, inboxCards, main } from "../scripts/decision-metrics.js";

const NOW = Date.parse("2026-12-20T00:00:00Z"), MIN = 60_000, DAY = 86_400_000, HEAD = "abc1234";
function log() {
  const events = [];
  const at = (msAgo, e) => { const made = makeEvent({ author: "x", repo: "app", ...e }, NOW - msAgo); events.push(made); return made.id; };
  const open = (thread, msAgo, repo = "app") => at(msAgo, { thread, repo, role: "orchestrator", kind: "intent", title: thread, body: "do it" });
  const ask = (thread, msAgo, body, o = {}) => at(msAgo, { thread, role: "orchestrator", kind: "blocked", blocked_kind: "awaiting_approval", body, options: [{ label: "Approve", recommended: true }, { label: "Hold", recommended: false }], ...o });
  const say = (thread, msAgo, body, o = {}) => at(msAgo, { thread, role: "human", kind: "reply", body, ...o });
  const done = (thread, msAgo, head = HEAD, repo = "app") => {
    at(msAgo + 1000, { thread, repo, role: "worker", kind: "evidence", body: "done", evidence: { cmd: "bun test", exit: 0, head, summary: "green" } });
    at(msAgo, { thread, repo, role: "system", kind: "verify", evidence: { cmd: "bun test", exit: 0, head, summary: "PASS" } });
  };
  return { events, at, open, ask, say, done };
}

test("classify: observe kinds, then guardrail words, then an approval, then the rest", () => {
  for (const [kind, reason, want] of [
    ["awaiting_approval", "ship it?", "approval"],
    ["awaiting_approval", "raise the request timeout to 30s?", "approval"],
    ["awaiting_approval", "the sandbox refuses the push", "guardrail_or_sandbox"],
    ["needs_input", "hc: Operation not permitted (os error 1)", "guardrail_or_sandbox"],
    ["needs_input", "沙箱拦住了写入", "guardrail_or_sandbox"],
    ["observe_timeout", "no observation arrived", "observe_or_timeout"],
    ["observe_breaker", "sandbox drifted twice", "observe_or_timeout"],
    ["needs_input", "the deploy timed out", "observe_or_timeout"],
    ["needs_input", "A or B?", "other"],
    ["needs_input", null, "other"],
  ]) expect([kind, reason, classify(kind, reason)]).toEqual([kind, reason, want]);
});

test("decisionMetrics: verified threads, human events, cards and waits inside the window", () => {
  const l = log();
  l.open("A", 5 * DAY); l.open("B", 5 * DAY); l.open("C", 5 * DAY);
  const card = l.ask("A", 4 * DAY, "ship?");
  l.say("A", 4 * DAY - 2 * MIN, "Approve", { approval_of: card, approved_head: null });
  l.done("A", 3 * DAY);
  l.ask("B", 3 * DAY, "the sandbox refuses the push");
  l.at(3 * DAY - 4 * MIN, { thread: "B", role: "human", kind: "decision", body: DISMISS_TEXT });
  l.done("B", 2 * DAY, "bbb2222");
  l.ask("C", 60 * MIN, "A or B?", { blocked_kind: "needs_input", options: null });
  l.at(MIN, { thread: "C", role: "human", kind: "progress", body: "just talk" });
  l.at(MIN, { thread: "C", role: "orchestrator", kind: "reply", body: "not a human" });
  expect(decisionMetrics(l.events, { now: NOW })).toEqual({
    window: { days: 7, since: "2026-12-13T00:00:00.000Z", until: "2026-12-20T00:00:00.000Z" }, repo: null, basis: BASIS,
    verified_threads: 2, human_events: 2, human_approvals: 1, human_dismissals: 1, decisions_per_verified: 1,
    inbox_cards: { total: 3, open: 0, by_class: { approval: 1, guardrail_or_sandbox: 1, observe_or_timeout: 0, other: 1 } },
    median_wait_s: 240, total_wait_h: 1.08,
  });
});

test("the window goes by each event's own time, though the whole log is folded; an unverified or older one does not count", () => {
  const l = log();
  l.open("OLD", 20 * DAY); l.ask("OLD", 19 * DAY, "ship?"); l.say("OLD", 18 * DAY, "Hold"); l.done("OLD", 17 * DAY);
  l.open("NEW", 20 * DAY); l.say("NEW", DAY, "one"); l.say("NEW", DAY - 1000, "two"); l.say("NEW", DAY - 2000, "three");
  l.done("NEW", DAY / 2, "ccc3333");
  l.open("RED", 2 * DAY);
  l.at(DAY, { thread: "RED", role: "worker", kind: "evidence", body: "x", evidence: { cmd: "t", exit: 1, head: "ddd4444", summary: "red" } });
  l.at(DAY / 3, { thread: "RED", role: "system", kind: "verify", evidence: { cmd: "t", exit: 1, head: "ddd4444", summary: "FAIL" } });
  expect(decisionMetrics(l.events, { now: NOW })).toMatchObject({ verified_threads: 1, human_events: 3, decisions_per_verified: 3, inbox_cards: { total: 0 }, median_wait_s: null, total_wait_h: 0 });
  expect(decisionMetrics(l.events, { now: NOW, days: 30 })).toMatchObject({ verified_threads: 2, human_events: 4, decisions_per_verified: 2, inbox_cards: { total: 1 }, median_wait_s: 86_400 });
  expect(decisionMetrics(l.events, { now: NOW, days: 30, repo: "other" })).toMatchObject({ verified_threads: 0, human_events: 0, decisions_per_verified: null });
  l.open("W", 3000, "web"); l.done("W", 1000, "eee5555", "web");
  expect(decisionMetrics(l.events, { now: NOW, repo: "web" })).toMatchObject({ repo: "web", verified_threads: 1, human_events: 0, decisions_per_verified: 0 });
});

test("a verified thread counts by its own verify: not while it awaits observation, nor a parent closed through its children", () => {
  const l = log(), count = () => decisionMetrics(l.events, { now: NOW }).verified_threads;
  l.at(3 * DAY, { thread: "S", role: "orchestrator", kind: "intent", title: "S", body: "do it", setpoint: "it holds" });
  l.done("S", 2 * DAY);
  expect(count()).toBe(0);
  l.at(DAY, { thread: "S", role: "orchestrator", kind: "observe_ok", head: HEAD, summary: "held" });
  l.open("P", 3 * DAY);
  l.at(3 * DAY, { thread: "K", role: "orchestrator", kind: "intent", title: "K", body: "do it", parent_thread: "P" });
  l.done("K", DAY, "fff6666");
  expect(foldThreads(l.events).filter((t) => t.verified).map((t) => t.thread).sort()).toEqual(["K", "P", "S"]);
  expect(count()).toBe(2);
});

test("decisions_per_verified keeps two decimals; an empty log has none", () => {
  const l = log();
  for (const [i, t] of ["A", "B", "C"].entries()) { l.open(t, 3 * DAY); l.done(t, 2 * DAY - i * 10_000, "aaaaaa" + i); }
  l.say("A", DAY, "yes"); l.say("A", DAY, "and this");
  expect(decisionMetrics(l.events, { now: NOW }).decisions_per_verified).toBe(0.67);
  expect(decisionMetrics([], { now: NOW })).toMatchObject({ verified_threads: 0, human_events: 0, decisions_per_verified: null, median_wait_s: null, total_wait_h: 0 });
});

test("inboxCards: a worker's question is a card only when a human settled it; a newer question or a verify closes a card; an open one waits until now", () => {
  const l = log(), worker = { role: "worker", blocked_kind: "needs_input", options: null };
  for (const t of ["LEAD", "HUMAN", "TWICE", "CHECK", "OPEN"]) l.open(t, DAY);
  l.ask("LEAD", 50 * MIN, "which?", worker);
  l.at(49 * MIN, { thread: "LEAD", role: "orchestrator", kind: "decision", body: "B" });
  l.ask("HUMAN", 40 * MIN, "which?", worker); l.say("HUMAN", 37 * MIN, "B");
  l.ask("TWICE", 30 * MIN, "first?"); l.ask("TWICE", 28 * MIN, "second?"); l.say("TWICE", 27 * MIN, "Hold");
  l.ask("CHECK", 20 * MIN, "which head?", { blocked_kind: "needs_input", options: null }); l.done("CHECK", 15 * MIN);
  l.ask("OPEN", 10 * MIN, "ship?");
  expect(inboxCards(l.events).map((c) => [c.thread, c.closed && (Date.parse(c.closed) - Date.parse(c.opened)) / MIN])).toEqual([["HUMAN", 3], ["TWICE", 2], ["TWICE", 1], ["CHECK", 5], ["OPEN", null]]);
  expect(decisionMetrics(l.events, { now: NOW })).toMatchObject({ inbox_cards: { total: 5, open: 1 }, median_wait_s: 180, total_wait_h: 0.35 });
});

test("main: reads a store without changing it, prints a summary or --json, and refuses bad flags and a missing store", () => {
  const dir = mkdtempSync(join(tmpdir(), "metrics-")), file = join(dir, "loomr.db"), l = log();
  l.open("A", 2 * DAY); const card = l.ask("A", DAY, "ship?"); l.say("A", DAY - MIN, "Approve", { approval_of: card, approved_head: null }); l.done("A", DAY / 2);
  appendEvents(file, () => l.events);
  closeDb(file);
  const bytes = readFileSync(file), before = readEvents(file);
  const json = main(["--file", file, "--json", "--repo", "app"], { now: NOW });
  expect([json.code, json.err]).toEqual([0, ""]);
  expect(JSON.parse(json.out)).toEqual(decisionMetrics(before, { now: NOW, repo: "app" }));
  expect(JSON.parse(json.out)).toMatchObject({ verified_threads: 1, human_events: 1, human_approvals: 1, median_wait_s: 60 });
  const text = main(["--file", file, "--days", "3"], { now: NOW }).out;
  for (const part of ["last 3d", "all repos", "decisions per verified thread  1\n", "1 approvals, 0 dismissals", "approval 1", "median 60s", BASIS]) expect(text).toContain(part);
  expect(main(["--file", file, "--days", "0.001"], { now: NOW }).out).toContain("n/a (nothing verified)");
  closeDb(file);
  expect(readFileSync(file).equals(bytes)).toBe(true);
  for (const bad of [["--days", "0"], ["--days", "x"], ["--nope"], ["extra"]]) expect([bad, main(["--file", file, ...bad], { now: NOW }).code]).toEqual([bad, 2]);
  const missing = join(dir, "missing.db");
  expect(main(["--file", missing])).toEqual({ code: 1, out: "", err: "no store at " + missing + "\n" });
  expect(existsSync(missing)).toBe(false);
});

test("main: a store of an older fold is read as it is, never migrated", () => {
  const file = join(mkdtempSync(join(tmpdir(), "metrics-")), "loomr.db"), l = log();
  l.open("A", 2 * DAY); l.done("A", DAY);
  appendEvents(file, () => l.events);
  closeDb(file);
  const old = new Database(file);
  old.run("UPDATE meta SET value = '1' WHERE key = 'fold_version'");
  old.run("PRAGMA wal_checkpoint(TRUNCATE)");
  old.close();
  const bytes = readFileSync(file);
  expect(JSON.parse(main(["--file", file, "--json"], { now: NOW }).out).verified_threads).toBe(1);
  expect(readFileSync(file).equals(bytes)).toBe(true);
  const after = new Database(file, { readonly: true });
  expect(after.query("SELECT value FROM meta WHERE key = 'fold_version'").get().value).toBe("1");
  after.close();
});

test("main: a directory, a file that is no SQLite, a damaged store and a foreign one exit 1 with one readable line", () => {
  const dir = mkdtempSync(join(tmpdir(), "metrics-")), at = (name) => join(dir, name), l = log();
  mkdirSync(at("dir.db"));
  writeFileSync(at("text.db"), "not a database, only text\n".repeat(200));
  l.open("A", DAY);
  appendEvents(at("whole.db"), () => l.events);
  closeDb(at("whole.db"));
  writeFileSync(at("cut.db"), readFileSync(at("whole.db")).subarray(0, 5000));
  const foreign = new Database(at("foreign.db"));
  foreign.run("CREATE TABLE t(x)");
  foreign.close();
  for (const name of ["dir.db", "text.db", "cut.db", "foreign.db"]) {
    const r = main(["--file", at(name)], { now: NOW });
    expect([name, r.code, r.out]).toEqual([name, 1, ""]);
    expect(r.err).toMatch(/^cannot read .+ as a loomr store: .+\n$/);
  }
});
