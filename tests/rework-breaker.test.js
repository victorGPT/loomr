import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readEvents, LEAD_ROLE } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { reworkRoundsOf, REWORK_LIMIT, RETHINK_MIN } from "../core/ratchet.js";
import { spawnExec } from "../cli/runtime.js";

const T = "T", HEAD = "abc1234def5678";
const RETHINK = "root cause: the parser owns no grammar; replace the regex patches with a real tokenizer";

// An hc whose worker terminal t9 is live and working; every hc call is recorded.
function fakeHc(live = ["t9"]) {
  const calls = [];
  const exec = async (cmd) => {
    if (cmd[0] !== "hc") return spawnExec(cmd);
    calls.push(cmd.slice(1));
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: live.map((address) => ({ address, state: "live", status: "working" })) }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  return { calls, exec };
}

function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "breaker-"))), file = join(dir, "feed-v2.jsonl"), hc = fakeHc();
  const as = (author, terminal, extra = {}) => (args) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: author, FEED_TERMINAL: terminal, ...extra }, exec: hc.exec, stdin: () => "" })
    .catch((err) => ({ code: err.exit ?? 2, out: "", err: err.message }));
  const lead = as("orch", "t1"), worker = as("w1", "t9", { FEED_THREAD: T }), human = as("victor", "t0");
  const lines = () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").length : 0);
  const sends = () => hc.calls.filter((c) => c[0] === "send").length;
  const rounds = async () => reworkRoundsOf(await readEvents(file), T);
  // Multi-AC evidence: several evidence events make one submission.
  const evidence = async (n = 1, head = HEAD) => { for (let i = 1; i <= n; i++) expect((await worker(["reply", T, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "--summary", "AC" + i, "ac" + i])).code).toBe(0); };
  return { dir, file, hc, lead, worker, human, lines, sends, rounds, evidence };
}

async function seeded() {
  const c = setup();
  expect((await c.lead(["post", "--repo", "app", "--title", "Breaker", "--thread", T])).code).toBe(0);
  expect((await c.lead(["dispatch", T, "--worker", "w1", "--terminal", "t9", "--accept", "AC1..AC3"])).code).toBe(0);
  return c;
}

// The three rework kinds, each a round once the worker has submitted.
const reworks = [
  ["reply", T, "--kind", "reply", "--role", "lead", "AC2 still red, fix it"],
  ["reply", T, "--kind", "decision", "--role", "lead", "take approach B instead"],
  ["dispatch", T, "--worker", "w1", "--terminal", "t9", "--force", "--accept", "redo AC3"],
];

async function threeRounds(c) {
  for (let i = 0; i < REWORK_LIMIT; i++) {
    await c.evidence(3);
    const r = await c.lead(reworks[i]);
    expect([i, r.code, r.err]).toEqual([i, 0, undefined]);
    expect((await c.rounds()).rounds).toBe(i + 1);
  }
}

test("the reconciler's relaunches are no Lead rework: 4 resumes and relaunches count 0 rounds, and a Lead's 3 reworks still trip", () => {
  let n = 0;
  const ev = (o) => makeEvent({ id: "r" + ++n, repo: "app", thread: T, author: "x", ...o });
  const evidence = () => ev({ role: "worker", terminal: "w" + n, kind: "evidence", evidence: { cmd: "check", exit: 0, head: String(n).padStart(40, "c"), summary: "ok" } });
  // What cli/reconciler.js STEPS.launch writes: a dispatch that names its attempt, under the Lead's role.
  const relaunch = (id) => ev({ author: "loomr-auto", role: LEAD_ROLE, kind: "dispatch", attempt: id, branch: "wt/t-" + id, assignee: { worker: "claude", terminal: "w" + id, runtime: "hc" } });
  const events = [ev({ role: LEAD_ROLE, kind: "intent", title: "goal", tier: "L0", owns: ["src/**"] }), relaunch("a1")], rounds = [];
  for (let i = 2; i <= 5; i++) {
    events.push(evidence(), ev({ role: "system", kind: "attempt_fail", attempt: "a" + (i - 1), gate: "check", body: "check gate: red" }), ev({ role: "system", kind: "auto_hold", body: "every attempt failed" }), ev({ role: "human", author: "human", kind: "auto_resume", body: "resume" }), relaunch("a" + i));
    rounds.push(reworkRoundsOf(events, T));
  }
  expect(rounds).toEqual(Array(4).fill({ rounds: 0, state: "SUBMITTED", tripped: false }));
  // A Lead's own rework between them still counts, round by round, and trips at the limit.
  for (let i = 1; i <= REWORK_LIMIT; i++) {
    events.push(evidence(), relaunch("b" + i), ev({ role: LEAD_ROLE, kind: i === 2 ? "dispatch" : "reply", ...(i === 2 ? { assignee: { worker: "w", terminal: "t9" } } : {}), body: "redo" }));
    expect(reworkRoundsOf(events, T)).toEqual({ rounds: i, state: "IDLE", tripped: i === REWORK_LIMIT });
  }
});

test("pure counter: multi-AC evidence is one submission, consecutive lead messages are one rework", () => {
  const ev = (kind, role, extra = {}) => makeEvent({ thread: T, repo: "app", author: "a", role, kind, ...extra });
  const evidence = () => ev("evidence", "worker", { evidence: { cmd: "t", exit: 0, head: HEAD, summary: null } });
  const events = [ev("intent", "lead", { title: "x" }), evidence(), evidence(), evidence()];
  expect(reworkRoundsOf(events, T)).toEqual({ rounds: 0, state: "SUBMITTED", tripped: false });
  events.push(ev("reply", "lead"), ev("decision", "lead"), ev("reply", "lead"));
  expect(reworkRoundsOf(events, T)).toEqual({ rounds: 1, state: "IDLE", tripped: false });
  events.push(ev("progress", "lead"), ev("progress", "worker"), ev("blocked", "lead", { blocked_kind: "needs_input" }));
  expect(reworkRoundsOf(events, T).rounds).toBe(1);
  for (let i = 0; i < 2; i++) events.push(evidence(), ev("dispatch", "lead", { assignee: { worker: "w", terminal: "t9" } }));
  expect(reworkRoundsOf(events, T)).toEqual({ rounds: 3, state: "IDLE", tripped: true });
  // Another thread's events and a passing verify of another head or repo leave it alone.
  events.push(ev("reply", "human", { thread: "OTHER" }), makeEvent({ kind: "verify", role: "system", thread: null, repo: "app", author: "s", evidence: { cmd: "c", exit: 0, head: "fff9999aaa", summary: null } }),
    makeEvent({ kind: "verify", role: "system", thread: null, repo: "other", author: "s", evidence: { cmd: "c", exit: 0, head: HEAD, summary: null } }));
  expect(reworkRoundsOf(events, T).rounds).toBe(3);
  expect(reworkRoundsOf(events, "OTHER").rounds).toBe(0);
  // rethink is a lead's reply, decision or dispatch only.
  expect(() => ev("evidence", "worker", { evidence: { cmd: "t", exit: 0, head: HEAD, summary: null }, rethink: RETHINK })).toThrow(/rethink is a non-empty string/);
  expect(() => ev("reply", "human", { rethink: RETHINK })).toThrow(/rethink is a non-empty string/);
  expect(ev("reply", "lead", { rethink: RETHINK }).rethink).toBe(RETHINK);
});

test("rounds 1-3 pass; the 4th lead rework (reply, decision, dispatch, send) exits 2, writes nothing and sends no notice", async () => {
  const c = await seeded();
  await threeRounds(c);
  expect(c.sends()).toBeGreaterThan(0); // the reworks that passed did notify the live worker
  await c.evidence(2);
  expect(await c.rounds()).toEqual({ rounds: 3, state: "SUBMITTED", tripped: true });
  const before = c.lines(), sent = c.sends();
  for (const args of [...reworks, ["reply", T, "follow-up from the dispatcher, role inferred"]]) {
    const r = await c.lead(args);
    expect([args[0], r.code]).toEqual([args[0], 2]);
    expect(r.err).toContain("rework circuit breaker tripped on T (3 rounds of evidence -> rework without human ruling)");
    expect(r.err).toContain("loomr reply T --kind blocked --blocked-kind awaiting_approval");
    expect(r.err).toContain("--rethink");
  }
  const send = await c.lead(["send", "t9", "<loomr> one more patch"]);
  expect(send.code).toBe(2);
  expect(send.err).toContain("rework circuit breaker tripped on T");
  expect([c.lines(), c.sends()]).toEqual([before, sent]);
  // A lead's follow-up before any new evidence is refused as well: the breaker holds until someone rules.
  expect((await c.lead(["reply", T, "--kind", "reply", "--role", "lead", "never mind"])).code).toBe(2);
});

test("dispatch --launch on a tripped thread exits 2 before it makes a worktree or starts a terminal", async () => {
  const c = await seeded();
  await threeRounds(c);
  const repo = join(c.dir, "app");
  for (const args of [["init", "-q", "-b", "main", repo], ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]]) expect((await spawnExec(["git", ...args])).code).toBe(0);
  const before = c.lines();
  const r = await c.lead(["dispatch", T, "--launch", "--force", "--runtime", "hc", "--repo-dir", repo, "--cmd", "true"]);
  expect(r.code).toBe(2);
  expect(r.err).toContain("rework circuit breaker tripped on T");
  expect(c.lines()).toBe(before);
  expect(c.hc.calls.some((x) => x[0] === "run")).toBe(false);
  expect((await spawnExec(["git", "-C", repo, "worktree", "list"])).stdout.trim().split("\n")).toHaveLength(1);
});

test("a tripped breaker never blocks blocked, progress, evidence or a human; a human reply or decision resets it", async () => {
  const c = await seeded();
  await threeRounds(c);
  await c.evidence(1);
  for (const [who, args] of [
    [c.lead, ["reply", T, "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "Rethink", "--option", "Stop", "--recommend", "Rethink", "three rounds and still red"]],
    [c.lead, ["reply", T, "--kind", "progress", "--role", "lead", "waiting on the human"]],
    [c.worker, ["reply", T, "--kind", "progress", "still here"]],
    [c.worker, ["reply", T, "--kind", "blocked", "--blocked-kind", "needs_input", "A or B?"]],
    [c.worker, ["reply", T, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", HEAD, "again"]],
    [c.human, ["reply", T, "--kind", "decision", "--role", "human", "stop patching, rethink the parser"]],
  ]) expect([args.slice(0, 3), (await who(args)).code]).toEqual([args.slice(0, 3), 0]);
  expect(await c.rounds()).toEqual({ rounds: 0, state: "IDLE", tripped: false });
  expect((await c.lead(reworks[0])).code).toBe(0);
  // A human reply resets it too.
  await threeRounds(c);
  await c.evidence(1);
  expect((await c.lead(reworks[1])).code).toBe(2);
  expect((await c.human(["reply", T, "--kind", "reply", "--role", "human", "go with B"])).code).toBe(0);
  expect((await c.rounds()).rounds).toBe(0);
  expect((await c.lead(reworks[1])).code).toBe(0);
});

test(`--rethink: under ${RETHINK_MIN} non-space chars exits 2; a real one is recorded, resets the breaker, and it trips again after 3 more rounds`, async () => {
  const c = await seeded();
  await threeRounds(c);
  await c.evidence(3);
  const before = c.lines();
  for (const short of ["too short", "a b c d e f g h i j k l m n o p q r s", "                         "]) {
    const r = await c.lead([...reworks[0], "--rethink", short]);
    expect([short, r.code]).toEqual([short, 2]);
    expect(r.err).toContain("--rethink needs the root cause");
  }
  // Wrong places for it: a worker's evidence, a human's reply, a blocked card, a post.
  expect((await c.worker(["reply", T, "--kind", "evidence", "--cmd", "x", "--exit", "0", "--head", HEAD, "--rethink", RETHINK, "x"])).code).toBe(2);
  expect((await c.human(["reply", T, "--kind", "reply", "--role", "human", "--rethink", RETHINK, "x"])).code).toBe(2);
  expect((await c.lead(["reply", T, "--kind", "blocked", "--blocked-kind", "needs_input", "--rethink", RETHINK, "x"])).code).toBe(2);
  expect((await c.lead(["post", "--repo", "app", "--title", "y", "--rethink", RETHINK])).code).toBe(2);
  expect(c.lines()).toBe(before);

  const ok = await c.lead([...reworks[1], "--rethink", "  " + RETHINK + "  "]);
  expect(ok.code).toBe(0);
  expect((await readEvents(c.file)).at(-1)).toMatchObject({ kind: "decision", role: "orchestrator", rethink: RETHINK });
  expect(await c.rounds()).toEqual({ rounds: 0, state: "IDLE", tripped: false });
  await threeRounds(c);
  await c.evidence(1);
  expect((await c.lead(reworks[2])).code).toBe(2);
  const d = await c.lead([...reworks[2], "--rethink", RETHINK]);
  expect(d.code).toBe(0);
  expect((await readEvents(c.file)).at(-1)).toMatchObject({ kind: "dispatch", rethink: RETHINK });
  expect((await c.rounds()).rounds).toBe(0);
  // send carries it onto the reply it logs.
  await threeRounds(c);
  expect((await c.lead(["send", "t9", "--rethink", RETHINK, "<loomr> new approach: tokenizer"])).code).toBe(0);
  expect((await readEvents(c.file)).at(-1)).toMatchObject({ kind: "reply", role: "orchestrator", rethink: RETHINK });
  expect((await c.lead(["send", "t9", "--raw", "--rethink", RETHINK, "plain"])).code).toBe(2);
});

test("a passing verify of the thread's evidence head resets the breaker; a failing one or another head does not", async () => {
  const c = await seeded();
  await threeRounds(c);
  await c.evidence(1);
  expect((await c.lead(["verify", "--repo", "app", "--head", "fff9999aaa", "--cmd", "check", "--exit", "0"])).code).toBe(0);
  expect((await c.lead(["verify", "--thread", T, "--cmd", "check", "--exit", "1"])).code).toBe(0);
  expect((await c.rounds()).tripped).toBe(true);
  expect((await c.lead(["verify", "--thread", T, "--cmd", "check", "--exit", "0"])).code).toBe(0);
  expect(await c.rounds()).toEqual({ rounds: 0, state: "IDLE", tripped: false });
  expect((await c.lead(reworks[0])).code).toBe(0);
});
