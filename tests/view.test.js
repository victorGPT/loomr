import { expect, test } from "bun:test";
import { foldThreads, withStatus } from "../core/ledger.js";
import { compactThread, deliverableGroups, isBlocked, isPending, isSettled, offScopeBlocked, pendingOf, scopeChips, taskStatus, terminalState, threadState, withLive } from "../core/view.js";

const HEAD = "abc1234def5678", LEAD = "orchestrator", now = Date.parse("2026-12-09T12:00:00Z"), at = (n) => new Date(now - 3600e3 + n * 60e3).toISOString();
const e = (n, kind, extra = {}) => ({ id: "e" + n, ts: at(n), thread: "T", repo: "r", role: "worker", author: "w", terminal: null, body: kind, evidence: null, ...extra, kind });
const intent = e(1, "intent", { role: LEAD, title: "T", needs: [], parent_thread: null });
const verified = [e(2, "evidence", { evidence: { cmd: "check", exit: 0, head: HEAD } }), { id: "v3", ts: at(3), kind: "verify", repo: "r", role: "system", evidence: { cmd: "check", exit: 0, head: HEAD } }];
const fold = (...events) => { const list = [intent, ...events], [t] = withStatus(foldThreads(list), new Map()); return { t, list }; };
const blocked = (role, blocked_kind, body = "which one?", extra = {}) => e(4, "blocked", { role, blocked_kind, body, options: null, ...extra });
const groupOf = (t) => { const g = deliverableGroups([t], new Map(), { now }); return ["needsYou", "snoozed", "live", "unverified", "verified"].filter((k) => g[k].length); };
const counts = (t) => ({ pending: pendingOf([t]).length, chips: scopeChips([t]).map((c) => c.blocked), away: offScopeBlocked([t], "other"), groups: groupOf(t) });

const EXEC_FAILED = "exec failed: exit 128 after 3s\nfatal: not a git repository\nlog: /tmp/x.log";
for (const [name, ask] of [
  ["a failed --exec job", blocked("worker", "needs_input", EXEC_FAILED, { author: "exec", terminal: "exec:T" })],
  ["a worker that wants its OWNS widened", blocked("worker", "needs_input", "widen OWNS to a.js?")],
  ["a worker that asks for an approval", blocked("worker", "awaiting_approval", "drop it?")],
]) for (const done of [false, true]) test(name + (done ? " on a verified head" : "") + " is the Lead's to settle: in no Inbox and no count, still open, and its question stays readable", () => {
  const { t, list } = fold(...(done ? verified : []), ask);
  expect([t.verified, t.blocked_role, isBlocked(t), isPending(t), isSettled(t)]).toEqual([done, "worker", true, false, false]);
  expect(counts(t)).toEqual({ pending: 0, chips: [0, 0], away: 0, groups: [done ? "verified" : "unverified"] });
  expect(taskStatus(t)).toEqual({ label: "Lead handling", tone: "unverified" });
  const row = compactThread(t, list);
  expect(row).toMatchObject({ status: "BLOCKED:" + ask.blocked_kind, blocked_role: "worker", blocked_kind: ask.blocked_kind, ask: { id: "e4", body: ask.body } });
  expect([isPending(row), counts(row)]).toEqual([false, counts(t)]);
});

for (const [name, events, role] of [
  ["a Lead's approval card", [blocked(LEAD, "awaiting_approval")], LEAD],
  ["a Lead's question", [blocked(LEAD, "needs_input")], LEAD],
  ["an overdue observation", [blocked(LEAD, "observe_timeout", "no ruling", { author: "loomr" })], LEAD],
  ["the drift breaker", ["1111111aaa", "2222222bbb"].flatMap((head, i) => [e(4 + 2 * i, "evidence", { evidence: { cmd: "check", exit: 0, head } }), e(5 + 2 * i, "observe_drift", { role: LEAD, head, body: "drifted", summary: "drifted" })]), null],
]) test(name + " goes to the human: Inbox, counts and a red Blocked", () => {
  const { t, list } = fold(...events);
  expect([t.blocked_role, isBlocked(t), isPending(t), isSettled(t)]).toEqual([role, true, true, false]);
  expect(counts(t)).toEqual({ pending: 1, chips: [1, 1], away: 1, groups: ["needsYou"] });
  expect(taskStatus(t)).toEqual({ label: "Blocked", tone: "blocked" });
  const row = compactThread(t, list);
  expect([row.blocked_role, isPending(row), counts(row)]).toEqual([role ?? undefined, true, counts(t)]);
});

test("a snapshot that names no blocked_role is the human's", () => {
  expect(isPending({ status: "BLOCKED:needs_input" })).toBe(true);
});

test("the asker of the latest question decides: a Lead that passes a worker's question on puts it in the Inbox", () => {
  const { t } = fold(blocked("worker", "needs_input"), e(5, "blocked", { role: LEAD, blocked_kind: "needs_input", body: "A or B?", options: null }));
  expect([t.blocked_role, isPending(t)]).toEqual([LEAD, true]);
});

test("a live terminal keeps a worker's BLOCKED status, and turns red only for its own prompt or a question to the human", () => {
  const own = { ...fold(blocked("worker", "needs_input")).t, terminal: "t9" }, asks = { ...fold(blocked(LEAD, "needs_input")).t, terminal: "t9" };
  for (const [status, light, label, group] of [["idle", "idle", "Lead handling", "unverified"], ["working", "working", "Lead handling", "live"], ["blocked", "blocked", "Blocked", "unverified"], ["error", "blocked", "Blocked", "unverified"]]) {
    const [t] = withLive([own], { t9: status }), [h] = withLive([asks], { t9: status });
    expect([t.status, threadState(t), groupOf(t)]).toEqual(["BLOCKED:needs_input", group, [group]]);
    expect([terminalState({ status }, t).tone, taskStatus(t).label]).toEqual([light, label]);
    expect([h.status, terminalState({ status }, h).tone, groupOf(h)]).toEqual(["BLOCKED:needs_input", "blocked", ["needsYou"]]);
  }
});
