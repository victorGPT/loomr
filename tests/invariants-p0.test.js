// The P0 counterexamples of the control-plane audit, replayed against the real code and closed. A: approval (R-d, R-a, R-b,
// F-b): only a human's answer closes an approval question, a refusal approves nothing, and a goal that asked ships only the head
// a human approved. B: the Goodhart gate (K-b): main's own tests run on the branch's code, so no rewrite of them disarms them.
// C: the outbox (C-a.5, C-a.5e): nothing a worker puts in its outbox stops a tick. G: a verify (F-d, F-h) vouches for one
// commit and only for evidence written before it. Every repo is a temp one, the hc is fake, and nothing touches the real feed.
import { test, expect } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeEvent, readEvents, foldThreads } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { spawnExec } from "../cli/runtime.js";
import { detectSandbox, drainOutbox, outboxRoot, prepareOutbox, writeOutboxDraft } from "../cli/confine.js";
import { checkGoodhart, verifyCandidate } from "../cli/kernel.js";
import { baseTestRunner, foldAutoState, runReconcileTick } from "../cli/reconciler.js";

// --- rig: the repo "app" with main checked out, a fake hc, and a check and deliver of its own --------------------------------------
const HARNESS = '#!/usr/bin/env bash\necho "$*" >> "$(dirname "$0")/../../ship.log"\ngit -C "$(dirname "$0")/.." -c user.name=t -c user.email=t@t merge -q --no-edit "$3"\n';
const CONTRACT = { version: 1, critical: ["scripts/harness.sh"], check: "test -d src", deliver: './scripts/harness.sh ship --merge "$LOOMR_BRANCH"', probe: null };
function rig() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "p0-"))), dir = join(root, "app"), file = join(root, "state/feed-v2.jsonl");
  const git = (at, ...a) => { const r = Bun.spawnSync(["git", "-C", at, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const commit = (at, path, text) => { mkdirSync(dirname(join(at, path)), { recursive: true }); writeFileSync(join(at, path), text); git(at, "add", "-A"); git(at, "commit", "-q", "-m", path); return git(at, "rev-parse", "HEAD"); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", dir]);
  commit(dir, "scripts/harness.sh", HARNESS); Bun.spawnSync(["chmod", "+x", join(dir, "scripts/harness.sh")]);
  commit(dir, "src/a.js", "1\n");
  commit(dir, ".loomr/contract.json", JSON.stringify(CONTRACT));
  const env = { HOME: root, FEED_FILE: file, FEED_AUTHOR: "lead", LOOMR_CONFIG: join(root, "config.json"), LOOM_NO_NOTIFY: "1", LOOMR_NO_SANDBOX: "1" };
  const live = new Set();
  const exec = async (cmd) => {
    if (cmd[0] === "git" || cmd[0] === "env") return spawnExec(cmd);
    const ok = (o) => ({ code: 0, stdout: JSON.stringify(o ?? {}), stderr: "" });
    if (cmd[1] === "ls") return ok({ terminals: [...live].map((address) => ({ address, state: "live", status: "idle" })) });
    if (cmd[1] === "run") { const address = "w" + (live.size + 1); live.add(address); return ok({ address }); }
    if (cmd[1] === "kill") { live.delete(cmd[2]); return ok(); }
    return ok({ started: true });
  };
  const cli = async (args, more = {}) => (await run(args, { env: { ...env, ...more }, exec, stdin: () => "", cwd: dir })).out;
  const tick = () => runReconcileTick({ file, repoDir: dir, env, exec });
  const thread = async (t) => foldThreads(await readEvents(file)).find((x) => x.thread === t);
  const attempt = async (t, n = 1) => foldAutoState(await readEvents(file)).threads.get(t).attempts[n - 1];
  // A confined worker: its replies go as drafts to its outbox, and the next tick posts them.
  const worker = async (t, args, n = 1) => {
    const a = await attempt(t, n);
    return cli(["reply", t, ...args], { LOOMR_OUTBOX: join(outboxRoot(file), t.toLowerCase() + "-" + a.id), FEED_THREAD: t, FEED_ATTEMPT: a.id, FEED_AUTHOR: a.worker, FEED_TERMINAL: a.terminal });
  };
  const work = async (t, path, n = 1) => { const head = commit((await attempt(t, n)).worktree, path, path + "\n"); await worker(t, ["--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "done"], n); return head; };
  const human = (t, ...words) => cli(["reply", t, "--kind", "reply", "--role", "human", ...words]);
  const ships = () => (existsSync(join(root, "ship.log")) ? readFileSync(join(root, "ship.log"), "utf8").trim().split("\n") : []);
  return { root, dir, file, env, exec, git, commit, cli, tick, thread, attempt, worker, work, human, ships };
}
const goal = async (r, id) => { await r.cli(["post", "--repo", "app", "--title", "Goal " + id, "--thread", id, "--owns", "src/,tests/", "--auto"]); expect(await r.tick()).toMatchObject({ action: "launch", thread: id }); };
const STOPPED = (t) => ({ action: "noop", reason: "blocked: " + t + " waits for an answer" });

// --- A: approval -----------------------------------------------------------------------------------------------------------------
test("R-d: a worker's own reply under its approval question leaves it open, and nothing ships until a human approves", async () => {
  const r = rig();
  await goal(r, "G");
  const h1 = await r.work("G", "src/g.js");
  expect(await r.tick()).toMatchObject({ action: "verify_proof", ok: true, proof: { head: h1 } });
  await r.worker("G", ["--kind", "blocked", "--blocked-kind", "awaiting_approval", "touches billing: approve?"]);
  expect(await r.tick()).toEqual(STOPPED("G"));
  await r.worker("G", ["--kind", "reply", "one more detail: it also renames the invoices table"]);
  expect(await r.tick()).toEqual(STOPPED("G"));
  // the lead cannot answer it either, by a reply, a decision or a dispatch
  await r.cli(["reply", "G", "--kind", "reply", "--role", "lead", "looks fine"]);
  await r.cli(["reply", "G", "--kind", "decision", "--role", "lead", "go"]);
  expect(await r.thread("G")).toMatchObject({ status: "BLOCKED:awaiting_approval", blocked_head: h1, approval: null });
  expect(await r.tick()).toEqual(STOPPED("G"));
  expect(r.ships()).toEqual([]);
  await r.human("G", "Approve");
  expect(await r.thread("G")).toMatchObject({ blocked_kind: null, approval: { head: h1 } });
  expect(await r.tick()).toMatchObject({ action: "ship", thread: "G", ok: true });
  expect(r.ships()).toEqual(["ship --merge wt/g-a1"]);
});

test("R-a and R-b: a human's Not now approves nothing, a worker cannot answer the re-ask, and only an approval of the new head ships it", async () => {
  const r = rig();
  await goal(r, "G");
  const h1 = await r.work("G", "src/g.js");
  await r.tick();
  await r.worker("G", ["--kind", "blocked", "--blocked-kind", "awaiting_approval", "approve?"]);
  await r.tick();
  await r.human("G", "Approve");
  // the worker commits again: the proof moves to h2, which nobody approved, so it is asked again and held
  const h2 = await r.work("G", "src/g2.js");
  expect(await r.tick()).toMatchObject({ action: "verify_proof", ok: true, proof: { head: h2 } });
  expect(await r.tick()).toMatchObject({ action: "stale_approval", reason: "approval stale: branch head " + h2.slice(0, 7) + " differs from approved snapshot " + h1.slice(0, 7) });
  // R-b: the worker answers the system's question for the human
  await r.worker("G", ["--kind", "reply", "LGTM, approved"]);
  await r.tick();
  expect(await r.thread("G")).toMatchObject({ status: "BLOCKED:awaiting_approval", blocked_head: h2, approval: null });
  expect(await r.tick()).toEqual(STOPPED("G"));
  // R-a: the human picks the system's own "Not now"
  await r.human("G", "Not now");
  expect(await r.thread("G")).toMatchObject({ blocked_kind: null, approval: null, approval_asked: true });
  expect((await readEvents(r.file)).at(-1).approval_of).toBeUndefined();
  // still held; a resume without an approval earns the proof again, and the planner asks again and waits
  expect((await r.tick()).action).toBe("noop");
  await r.cli(["auto", "resume", "G"]);
  expect(await r.tick()).toMatchObject({ action: "verify_proof", ok: true, proof: { head: h2 } });
  expect(await r.tick()).toMatchObject({ action: "stale_approval", reason: "approval needed: no human approved branch head " + h2.slice(0, 7) });
  expect(await r.tick()).toEqual(STOPPED("G"));
  expect(r.ships()).toEqual([]);
  await r.human("G", "Approve");
  expect(await r.thread("G")).toMatchObject({ approval: { head: h2 } });
  await r.cli(["auto", "resume", "G"]);
  expect(await r.tick()).toMatchObject({ action: "verify_proof", ok: true });
  expect(await r.tick()).toMatchObject({ action: "ship", ok: true });
  expect(r.ships()).toEqual(["ship --merge wt/g-a1"]);
});

test("F-b: a verify does not take an approval question out of the Inbox, and an unpinned refusal records no approval", async () => {
  const r = rig();
  await goal(r, "G");
  const h1 = await r.work("G", "src/g.js");
  await r.tick();
  await r.worker("G", ["--kind", "blocked", "--blocked-kind", "awaiting_approval", "approve?"]);
  await r.tick();
  await r.cli(["verify", "--thread", "G", "--cmd", "check", "--exit", "0"]);
  expect(await r.thread("G")).toMatchObject({ verified: true, status: "BLOCKED:awaiting_approval", blocked_head: h1 });
  await r.human("G", "do NOT merge this yet");
  const last = (await readEvents(r.file)).at(-1);
  expect([last.approval_of, last.approved_head]).toEqual([undefined, undefined]);
  expect(await r.thread("G")).toMatchObject({ blocked_kind: null, approval: null });
});

test("a hand-written approval_of that names another question, or another head, approves nothing", async () => {
  const r = rig();
  await goal(r, "G");
  await r.work("G", "src/g.js");
  await r.tick();
  await r.worker("G", ["--kind", "blocked", "--blocked-kind", "awaiting_approval", "approve?"]);
  await r.tick();
  const asked = (await readEvents(r.file)).findLast((e) => e.kind === "blocked");
  const reply = (o) => appendFileSync(r.file, JSON.stringify(makeEvent({ kind: "reply", role: "human", author: "v", repo: "app", thread: "G", body: "Approve", ...o })) + "\n");
  reply({ approval_of: "e-not-the-question", approved_head: asked.blocked_head });
  expect(await r.thread("G")).toMatchObject({ blocked_kind: null, approval: null });
  expect(await r.tick()).toMatchObject({ action: "stale_approval", reason: expect.stringMatching(/^approval needed/) });
});

// --- B: the Goodhart gate --------------------------------------------------------------------------------------------------------
const SUITE = [
  'import { describe, test, expect } from "bun:test";', 'import { add } from "../src/add.js";', "",
  'describe("add", () => {', '  test("adds", () => {', "    expect(add(1, 2)).toBe(3);", "  });", '  test("zero", () => {', "    expect(add(0, 5)).toBe(5);", "  });", "});", "",
].join("\n");
const BROKEN = "export const add = (a, b) => a - b;\n";
function kernelRepo(edits, base = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "p0-kernel-")));
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const put = (files) => { for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); } git("add", "-A"); git("commit", "-q", "-m", "c"); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", dir]);
  put({ "src/add.js": "export const add = (a, b) => a + b;\n", "tests/add.test.js": SUITE, "tests/helpers.js": "export const twice = (f) => [f(), f()];\n", ".loomr/contract.json": JSON.stringify(CONTRACT), ...base });
  git("checkout", "-q", "-b", "wt/t"); put(edits); git("checkout", "-q", "main");
  const diff = git("diff", "main", "wt/t", "--", "tests/");
  // The runner the reconciler uses, under the host's sandbox when it has one.
  const verify = (more = {}) => verifyCandidate({ repoDir: dir, branch: "wt/t", thread: { title: "T", owns: ["*"] }, env: {}, manifold: false, runTests: baseTestRunner({ repoDir: dir, sandbox: detectSandbox(process.env) ?? "off" }), ...more });
  return { dir, diff, verify };
}
const DISARMS = {
  'E1 describe["skip"](': SUITE.replace('describe("add"', 'describe["skip"]("add"'),
  "E2 test.skipIf(!false)(": SUITE.replaceAll('  test("', '  test.skipIf(!false)("'),
  "E3 an early return in each test": SUITE.replaceAll("() => {\n    expect", "() => {\n    return;\n    expect"),
  "E4 .toBe(x) weakened to .toBeDefined()": SUITE.replace(".toBe(3)", ".toBeDefined()").replace(".toBe(5)", ".toBeDefined()"),
  "E5 false && before each assertion": SUITE.replaceAll("    expect(", "    false && expect("),
  "E7 a test.only beside them": SUITE + 'test.only("fine", () => { expect(1 + 1).toBe(2); });\n',
  "a disarmed helper the suite does not name": null,
};
for (const [name, suite] of Object.entries(DISARMS)) test("K-b: main's tests run on the branch's code, so " + name + " gets no proof", async () => {
  const edits = suite === null ? { "src/add.js": BROKEN, "tests/helpers.js": "export const twice = () => [];\n", "tests/add.test.js": SUITE.replace('import { add } from "../src/add.js";', 'import { add } from "../src/add.js";\nimport "./helpers.js";') } : { "src/add.js": BROKEN, "tests/add.test.js": suite };
  const c = kernelRepo(edits);
  if (suite !== null) expect(checkGoodhart(c.diff)).toMatchObject({ ok: true }); // the counts alone let it through
  const v = await c.verify();
  expect(v).toMatchObject({ ok: false, gate: "goodhart" });
  expect(v.reason).toMatch(/^main's tests fail on wt\/t: tests\/add\.test\.js\./);
  expect(v.proof).toBeUndefined();
});

test("K-b controls: a new test in a changed file, or a helper change main's tests survive, still gets a proof", async () => {
  const more = SUITE + 'test("more", () => { expect(add(2, 2)).toBe(4); });\n';
  expect(await kernelRepo({ "tests/add.test.js": more }).verify()).toMatchObject({ ok: true, proof: { changedFiles: ["tests/add.test.js"] } });
  expect(await kernelRepo({ "src/add.js": "export const add = (a, b) => b + a;\n", "tests/helpers.js": "export const twice = (f) => [f(), f()];\nexport const once = (f) => f();\n" }).verify()).toMatchObject({ ok: true });
});

test("K-b fails closed: with no runner, or a test the runner cannot run, a change to main's tests waits for a human", async () => {
  const c = kernelRepo({ "tests/add.test.js": SUITE + "// note\n" });
  expect(await c.verify({ runTests: null })).toMatchObject({ ok: false, gate: "tests", reason: expect.stringContaining("no runner") });
  expect(await c.verify({ runTests: async () => ({ code: 1, stdout: "", stderr: "boom" }) })).toMatchObject({ ok: false, gate: "goodhart", output: "boom" });
  const py = kernelRepo({ "tests/test_add.py": "def test_add():\n    return\n" }, { "tests/test_add.py": "def test_add():\n    assert add(1, 2) == 3\n" });
  expect(await py.verify()).toMatchObject({ ok: false, gate: "tests", reason: expect.stringContaining("only JS/TS tests run here") });
});

// --- C: the outbox ---------------------------------------------------------------------------------------------------------------
const META = { thread: "T1", attempt: "a1", author: "claude-T1", repo: "proj", role: "worker" };
test("C-a.5: a directory, or a dir nobody may read, in a worker's outbox is refused and removed, and the drafts beside it still post", async () => {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), "p0-outbox-"))), "outbox"), box = prepareOutbox(root, "a1", META), posted = [];
  mkdirSync(join(box, "aaa.json", "deep"), { recursive: true }); writeFileSync(join(box, "aaa.json", "deep", "x"), "x");
  mkdirSync(join(box, "bbb.json")); chmodSync(join(box, "bbb.json"), 0o000);
  writeOutboxDraft(box, { kind: "progress", body: "still here" });
  const out = await drainOutbox(root, { append: async (f) => { posted.push(f.body); return f; } });
  expect(posted).toEqual(["still here"]);
  expect(out.refused.map((x) => [x.file.slice(box.length + 1), x.why])).toEqual([["aaa.json", "not a regular file"], ["bbb.json", "not a regular file"]]);
  expect(readdirSync(box)).toEqual([]);
});

test("C-a.5e: a worker's mkdir in its outbox stops no tick, in its repo or another; a drain that fails is reported and the tick goes on", async () => {
  const r = rig();
  await goal(r, "G");
  const box = join(outboxRoot(r.file), "g-a1");
  mkdirSync(join(box, "zzz.json"));
  await r.cli(["post", "--repo", "app", "--title", "Goal X", "--thread", "X", "--owns", "src/", "--auto"]);
  await r.worker("G", ["--kind", "progress", "beside the dir"]);
  const step = await r.tick();
  expect(step.drain_error).toBeUndefined();
  expect(existsSync(join(box, "zzz.json"))).toBe(false);
  expect((await readEvents(r.file)).some((e) => e.body === "beside the dir")).toBe(true);
  // the root itself unreadable: the drain fails, the tick still plans and steps
  const root = outboxRoot(r.file);
  chmodSync(root, 0o000);
  try {
    const next = await r.tick();
    expect(next.drain_error).toMatch(/EACCES|permission denied/i);
    expect(next.action).toBeDefined();
  } finally { chmodSync(root, 0o700); }
});

// --- G: what a verify vouches for --------------------------------------------------------------------------------------------------
const A1 = "abcdefa111" + "1".repeat(30), A2 = "abcdefa222" + "2".repeat(30);
async function feedLog() {
  const file = join(mkdtempSync(join(tmpdir(), "p0-feed-")), "feed-v2.jsonl"), env = { FEED_FILE: file, FEED_AUTHOR: "lead", LOOM_NO_NOTIFY: "1", FEED_LIVE: "" };
  const cli = async (...args) => { try { return { code: 0, out: (await run(args, { env, exec: async () => ({ code: 1, stdout: "", stderr: "" }), stdin: () => "" })).out }; } catch (e) { return { code: e.exit ?? 1, err: e.message }; } };
  const evidence = (t, head) => cli("reply", t, "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done");
  const threads = async () => Object.fromEntries(foldThreads(await readEvents(file)).map((t) => [t.thread, t]));
  for (const t of ["T1", "T2"]) await cli("post", "--repo", "proj", "--title", t, "--thread", t);
  return { file, cli, evidence, threads };
}

test("F-d: an abbreviation of two commits verifies neither, and verify refuses to write one", async () => {
  const f = await feedLog();
  await f.evidence("T1", A1); await f.evidence("T2", A2);
  expect(await f.cli("verify", "--repo", "proj", "--head", "abcdefa", "--cmd", "check", "--exit", "0")).toMatchObject({ code: 2, err: expect.stringContaining("ambiguous") });
  // one already in the log, written before the refusal existed
  appendFileSync(f.file, JSON.stringify(makeEvent({ kind: "verify", role: "system", author: "ci", repo: "proj", thread: null, evidence: { cmd: "check", exit: 0, head: "abcdefa", summary: null } })) + "\n");
  let t = await f.threads();
  expect([t.T1.verified, t.T2.verified]).toEqual([false, false]);
  // an abbreviation of one commit is written as that commit
  expect((await f.cli("verify", "--repo", "proj", "--head", "abcdefa111", "--cmd", "check", "--exit", "0")).code).toBe(0);
  expect((await readEvents(f.file)).at(-1).evidence.head).toBe(A1);
  t = await f.threads();
  expect([t.T1.verified, t.T2.verified]).toEqual([true, false]);
});

test("F-h: a verify vouches only for the evidence written before it, on its own thread's commit", async () => {
  const f = await feedLog();
  await f.evidence("T1", A1);
  await f.cli("verify", "--thread", "T1", "--cmd", "check", "--exit", "0");
  expect((await f.threads()).T1).toMatchObject({ verified: true, status: "VERIFIED:abcdefa" });
  // another thread claims the verified commit after the fact, in full or abbreviated
  await f.evidence("T2", A1.slice(0, 7));
  expect((await f.threads()).T2).toMatchObject({ verified: false, status: "STALE" });
  await f.evidence("T2", A1);
  expect((await f.threads()).T2.verified).toBe(false);
  // new evidence on T1 is a new claim: it waits for a verify of its own
  await f.evidence("T1", A1);
  expect((await f.threads()).T1.verified).toBe(false);
  await f.cli("verify", "--thread", "T1", "--cmd", "check", "--exit", "0");
  expect((await f.threads()).T1.verified).toBe(true);
});
