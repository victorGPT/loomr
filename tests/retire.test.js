import { afterEach, test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readEvents, readThread } from "../cli/ledger.js";
import { seed } from "./store-fixture.js";
import { run } from "../cli/feed.js";
import { sandboxTmpDirs } from "../cli/retire.js";
import { spawnExec } from "../cli/runtime.js";

const { TMPDIR } = process.env;
afterEach(() => { process.env.TMPDIR = TMPDIR; });

const git = (args) => spawnExec(["git", ...args]);
async function rig() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "reclaim-"))), repo = dir + "/app", file = dir + "/feed.db", tmp = dir + "/tmp";
  mkdirSync(tmp);
  process.env.TMPDIR = tmp;
  await git(["init", "-q", "-b", "main", repo]);
  await git(["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  const live = new Set(), names = new Map();
  let n = 0;
  const exec = async (cmd) => {
    if (cmd[0] !== "hc") return spawnExec(cmd);
    if (cmd[1] === "run") { const address = "t" + (100 + ++n); live.add(address); return { code: 0, stdout: JSON.stringify({ address }), stderr: "" }; }
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: [...live].map((address) => ({ address, state: "live", ...(names.has(address) ? { name: names.get(address) } : {}) })) }), stderr: "" };
    if (cmd[1] === "kill") live.delete(cmd[2]);
    return { code: 0, stdout: "", stderr: "" };
  };
  const r = (args, env = {}, x = exec) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "orch", FEED_TERMINAL: "t1", ...env }, exec: x, detectSandbox: () => "sandbox-exec", stdin: () => "" });
  const post = (thread) => r(["post", "--repo", "app", "--title", thread, "--thread", thread]);
  const launch = async (thread) => {
    await post(thread);
    await r(["dispatch", thread, "--launch", "--runtime", "hc", "--repo-dir", repo, "--cmd", "true"]);
    return (await readEvents(file)).findLast((e) => e.thread === thread && e.kind === "dispatch").assignee;
  };
  const notes = async (thread) => (await readEvents(file)).filter((e) => e.thread === thread && e.kind === "progress").map((e) => e.body);
  return { file, repo, live, names, tmp, left: () => readdirSync(tmp).filter((f) => f.startsWith("loomr-")).sort(), exec, r, post, launch, notes };
}

test("withdraw closes the live terminal, removes the clean worktree and records it, even under an idempotency key", async () => {
  const c = await rig(), a = await c.launch("T1");
  const done = await c.r(["withdraw", "T1", "dropped", "--idempotency-key", "k1"]);
  expect(done.code).toBe(0);
  expect(done.out).toContain("retired T1 · closed " + a.terminal + " · removed " + a.worktree);
  expect(c.live.has(a.terminal)).toBe(false);
  expect(existsSync(a.worktree)).toBe(false);
  expect(await c.notes("T1")).toEqual(["retired: closed " + a.terminal + " · removed " + a.worktree]);
});

test("supersede closes the old thread's terminal and --json carries the reclaim", async () => {
  const c = await rig(), a = await c.launch("T1"), b = await c.launch("T2");
  const out = JSON.parse((await c.r(["supersede", "T1", "--by", "T2", "--json"])).out);
  expect(out.thread).toBe("T1");
  expect(out.retired).toContain("closed " + a.terminal);
  expect([...c.live]).toEqual([b.terminal]);
  expect(existsSync(b.worktree)).toBe(true);
});

test("withdraw closes the terminal of a dirty worktree but keeps the worktree", async () => {
  const c = await rig(), a = await c.launch("T1");
  writeFileSync(a.worktree + "/notes.txt", "unsaved");
  const done = await c.r(["withdraw", "T1"]);
  expect(done.code).toBe(0);
  expect(done.out).toContain("kept T1 · dirty");
  expect(done.out).toContain("retired T1 · closed " + a.terminal);
  expect(c.live.has(a.terminal)).toBe(false);
  expect(existsSync(a.worktree + "/notes.txt")).toBe(true);
});

test("withdraw leaves a terminal that another thread or the caller still uses", async () => {
  const c = await rig(), a = await c.launch("T1");
  await c.post("T2");
  await c.r(["dispatch", "T2", "--worker", "w", "--terminal", a.terminal, "--force", "--accept", "x"]);
  await c.r(["withdraw", "T1"]);
  expect(c.live.has(a.terminal)).toBe(true);
  await c.r(["withdraw", "T2"], { FEED_TERMINAL: a.terminal });
  expect(c.live.has(a.terminal)).toBe(true);
});

test("a failing reclaim never fails the withdraw", async () => {
  const c = await rig();
  await c.launch("T1");
  const done = await c.r(["withdraw", "T1"], {}, async (cmd) => { if (cmd[0] === "git") throw new Error("git is gone"); return c.exec(cmd); });
  expect(done.code).toBe(0);
  expect(done.out).toContain("kept T1 · git is gone");
});

test("prune closes the terminals of pruned threads; --dry-run touches nothing", async () => {
  const c = await rig(), a = await c.launch("T1"), later = Date.now() + 3 * 86400e3;
  const prune = (extra) => run(["prune", ...extra], { env: { FEED_FILE: c.file, FEED_AUTHOR: "orch", FEED_LIVE: "" }, exec: c.exec, now: later });
  expect((await prune(["--dry-run"])).out).toContain("would prune 1");
  expect(c.live.has(a.terminal)).toBe(true);
  expect(existsSync(a.worktree)).toBe(true);
  const done = await prune([]);
  expect(done.code).toBe(0);
  expect(done.out).toContain("retired T1 · closed " + a.terminal);
  expect(c.live.has(a.terminal)).toBe(false);
  expect(existsSync(a.worktree)).toBe(false);
});

test("retire of a thread launched with --no-worktree closes its terminal and leaves the checkout, dirty as it is, and every branch alone", async () => {
  const c = await rig();
  await c.post("T1");
  expect((await c.r(["dispatch", "T1", "--launch", "--no-worktree", "--runtime", "hc", "--repo-dir", c.repo, "--cmd", "true"])).code).toBe(0);
  const { terminal } = readThread(c.file, "T1"), state = async () => (await Promise.all([["worktree", "list"], ["branch", "--list"], ["status", "--porcelain"]].map((a) => git(["-C", c.repo, ...a])))).map((r) => r.stdout);
  writeFileSync(c.repo + "/notes.txt", "unsaved");
  const before = await state(), head = (await git(["-C", c.repo, "rev-parse", "HEAD"])).stdout.trim();
  seed(c.file, makeEvent({ kind: "evidence", role: "worker", thread: "T1", repo: "app", author: "w", body: "done", evidence: { cmd: "true", exit: 0, head, summary: "ok" } }),
    makeEvent({ kind: "verify", role: "system", repo: "app", author: "loomr", thread: "T1", body: "verified", evidence: { cmd: "true", exit: 0, head, summary: "ok" } }));
  expect(readThread(c.file, "T1")).toMatchObject({ worktree: null, verified: true });
  const done = await c.r(["retire", "T1"]);
  expect([done.code, done.out]).toEqual([0, expect.stringContaining("retired T1 · closed " + terminal + " · removed 1 sandbox tmp dir\n")]);
  expect(c.live.has(terminal)).toBe(false);
  expect([await state(), existsSync(c.repo + "/notes.txt")]).toEqual([before, true]);
  expect(await c.notes("T1")).toEqual(["retired: closed " + terminal]);
});

async function directRig() {
  const c = await rig(), g = async (...args) => (await git(["-C", c.repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args])).stdout.trim();
  const direct = async (thread) => {
    await c.r(["post", "--repo", "app", "--title", thread, "--thread", thread, "--owns", "src/"]);
    return (await c.r(["dispatch", thread, "--launch", "--runtime", "hc", "--repo-dir", c.repo, "--cmd", "true"])).out;
  };
  const verified = async (thread) => {
    const head = await g("rev-parse", "HEAD"), evidence = { cmd: "true", exit: 0, head, summary: "ok" };
    seed(c.file, makeEvent({ kind: "evidence", role: "worker", thread, repo: "app", author: "w", body: "done", evidence }), makeEvent({ kind: "verify", role: "system", repo: "app", author: "loomr", thread, body: "verified", evidence }));
  };
  expect(await direct("T1")).toContain("workspace direct on wt/t1\n");
  await g("commit", "-q", "--allow-empty", "-m", "work");
  return { ...c, g, direct, verified, state: async () => [await g("symbolic-ref", "--short", "HEAD"), (await g("branch", "--format=%(refname:short)")).split("\n")] };
}

test("retire of a merged direct thread gives main back, deletes its branch, frees the checkout for the next one, and is done once", async () => {
  const c = await directRig();
  await c.verified("T1");
  await c.g("update-ref", "refs/heads/main", "wt/t1");
  expect((await c.r(["retire", "T1", "--dry-run"])).out).toContain("would retire T1 · close t101 · return " + c.repo + " to main");
  expect(await c.state()).toEqual(["wt/t1", ["main", "wt/t1"]]);
  const sha = (await c.g("rev-parse", "HEAD")).slice(0, 7), done = await c.r(["retire", "T1"]);
  expect([done.code, done.out]).toEqual([0, expect.stringContaining("retired T1 · closed t101 · returned " + c.repo + " to main · deleted wt/t1 (was " + sha + ") · removed 1 sandbox tmp dir\n")]);
  expect([await c.state(), c.live.size, readThread(c.file, "T1").workspace]).toEqual([["main", ["main"]], 0, null]);
  expect((await c.r(["retire", "T1"])).out).toContain("nothing to reclaim T1");
  expect(await c.direct("T2")).toContain("workspace direct on wt/t2\n");
});

test("retire keeps an unmerged direct branch, and --force deletes it and names its commit", async () => {
  const c = await directRig();
  await c.verified("T1");
  expect((await c.r(["retire", "T1"])).out).toContain("returned " + c.repo + " to main · kept wt/t1, not merged");
  expect(await c.state()).toEqual(["main", ["main", "wt/t1"]]);
  const f = await directRig(), sha = (await f.g("rev-parse", "HEAD")).slice(0, 7);
  await f.verified("T1");
  expect((await f.r(["retire", "T1", "--force"])).out).toContain("deleted wt/t1 (was " + sha + ")");
  expect(await f.state()).toEqual(["main", ["main"]]);
});

test("retire refuses a dirty direct checkout and touches nothing, the terminal included; the slot stays taken until it is clean", async () => {
  const c = await directRig();
  await c.verified("T1");
  writeFileSync(c.repo + "/notes.txt", "unsaved");
  const kept = await c.r(["retire", "T1"]);
  expect([kept.code, kept.out]).toEqual([1, expect.stringContaining("kept T1 · dirty: 1 uncommitted path(s) on wt/t1 in " + c.repo)]);
  expect([(await c.state())[0], c.live.size, existsSync(c.repo + "/notes.txt"), readThread(c.file, "T1").workspace]).toEqual(["wt/t1", 1, true, "direct"]);
  expect(await c.direct("T2")).toContain("(upgraded: main occupied by T1)");
});

test("withdraw of a direct thread gives main back; a dirty one keeps the checkout but loses its terminal, and no other thread takes that checkout", async () => {
  const c = await directRig();
  expect((await c.r(["withdraw", "T1", "dropped"])).out).toContain("returned " + c.repo + " to main · kept wt/t1, not merged");
  expect((await c.state())[0]).toBe("main");
  const d = await directRig();
  writeFileSync(d.repo + "/notes.txt", "unsaved");
  const out = (await d.r(["withdraw", "T1", "dropped"])).out;
  expect([out.includes("kept T1 · dirty"), out.includes("retired T1 · closed t101"), d.live.size, (await d.state())[0]]).toEqual([true, true, 0, "wt/t1"]);
  expect(await d.direct("T2")).toContain("(upgraded: main checkout is on wt/t1)");
});

test("the sandbox tmp dir of a thread stays while its terminal lives and goes once retire closes it; --dry-run counts it and removes nothing", async () => {
  const c = await rig(), a = await c.launch("T1");
  await c.launch("T2");
  const [mine, other] = c.left();
  expect([mine, other]).toEqual([expect.stringMatching(/^loomr-t1-\w{6}$/), expect.stringMatching(/^loomr-t2-\w{6}$/)]);
  mkdirSync(join(c.tmp, mine, "cache/ro"), { recursive: true });
  writeFileSync(join(c.tmp, mine, "cache/ro/f"), "x");
  chmodSync(join(c.tmp, mine, "cache/ro"), 0o555);
  expect((await c.r(["retire", "T1"])).out).toContain("skipped T1");
  expect(c.left()).toEqual([mine, other]);
  const x = async (cmd) => (cmd[1] === "kill" ? { code: 1, stdout: "", stderr: "busy" } : c.exec(cmd));
  expect((await c.r(["withdraw", "T1"], {}, x)).out).toContain("kept T1 · close " + a.terminal + " failed");
  expect(c.left()).toEqual([mine, other]);
  expect((await c.r(["retire", "T1", "--dry-run"])).out).toContain("close " + a.terminal + " · remove " + a.worktree + " · remove 1 sandbox tmp dir\n");
  expect(c.left()).toEqual([mine, other]);
  expect((await c.r(["retire", "T1"])).out).toContain("removed " + a.worktree + " · removed 1 sandbox tmp dir\n");
  expect(c.left()).toEqual([other]);
});

test("retire --all sweeps what retired threads left behind, with nothing else of them to reclaim, and never a live thread's or a foreign directory", async () => {
  const c = await rig();
  await c.launch("T1");
  await c.launch("T2");
  await c.r(["withdraw", "T1"]);
  const [live] = c.left(), spared = ["loomr-test-123-abcdef", "loomr-test-abcdef", "loomr-verify-abcdef", "loomr-t1-review-abc1234-abcdef", "loomr-t11-abcdef", "loomr-t1-toolong7", "loomr-t1"];
  for (const d of [...spared, "loomr-t1-aaaaaa", "loomr-t1-bbbbbb"]) mkdirSync(join(c.tmp, d));
  const outside = join(c.tmp, "outside");
  mkdirSync(outside); writeFileSync(join(outside, "keep"), "x");
  symlinkSync(outside, join(c.tmp, "loomr-t1-cccccc")); symlinkSync(outside, join(c.tmp, "loomr-t1-aaaaaa/link"));
  writeFileSync(join(c.tmp, "loomr-t1-dddddd"), "a file");
  const before = c.left(), notes = await c.notes("T1");
  expect((await c.r(["retire", "--all", "--dry-run"])).out).toBe("would retire T1 · remove 2 sandbox tmp dirs\n");
  expect(c.left()).toEqual(before);
  expect((await c.r(["retire", "--all"])).out).toBe("retired T1 · removed 2 sandbox tmp dirs\n");
  expect(c.left()).toEqual([live, ...spared, "loomr-t1-cccccc", "loomr-t1-dddddd"].sort());
  expect([readdirSync(outside), await c.notes("T1")]).toEqual([["keep"], notes]);
  expect((await c.r(["retire", "T1"])).out).toBe("nothing to reclaim T1\n");
});

test("a tmp dir stays while a terminal another thread shares, or an older one of the same thread, may still use it", async () => {
  const c = await rig(), a = await c.launch("T1");
  await c.post("T2");
  await c.r(["dispatch", "T2", "--worker", "w", "--terminal", a.terminal, "--force", "--accept", "x"]);
  await c.r(["withdraw", "T1"]);
  expect([c.live.has(a.terminal), c.left().length]).toEqual([true, 1]);
  const d = await rig(), b = await d.launch("T1");
  d.live.add("t900"); d.names.set("t900", "t1");
  expect((await d.r(["withdraw", "T1"])).out).toContain("closed " + b.terminal + " · removed " + b.worktree + " · kept 1 sandbox tmp dir: t900 is still live");
  for (const more of [["--dry-run"], []]) expect((await d.r(["retire", "T1", ...more])).out).toBe("nothing to reclaim T1\n");
  expect(d.left().length).toBe(1);
  d.live.delete("t900");
  expect((await d.r(["retire", "--all"])).out).toBe("retired T1 · removed 1 sandbox tmp dir\n");
  expect(d.left()).toEqual([]);
});

test("rex, whose terminals carry no name: an older live terminal of the thread keeps its tmp dirs, and --dry-run says so too", async () => {
  const c = await rig(), blocks = new Set();
  const ok = (o) => ({ code: 0, stdout: JSON.stringify(o), stderr: "" });
  const x = async (cmd) => {
    if (cmd[0] !== "rex-test") return c.exec(cmd);
    if (cmd[1] === "run") { const id = "block:" + (blocks.size + 1); blocks.add(id); return ok({ block_ids: [id] }); }
    if (cmd[2] === "ls") return ok({ blocks: [...blocks].map((block_id) => ({ block_id })) });
    blocks.delete(cmd[3]);
    return ok({});
  };
  const r = (...args) => c.r(args, { REX_BIN: "rex-test" }, x);
  await c.post("T1");
  for (const more of [[], ["--force"]]) expect((await r("dispatch", "T1", "--launch", "--runtime", "rex", "--repo-dir", c.repo, "--cmd", "true", ...more)).code).toBe(0);
  expect([[...blocks], c.left().length]).toEqual([["block:1", "block:2"], 2]);
  seed(c.file, makeEvent({ kind: "withdraw", role: "orchestrator", author: "orch", repo: "app", thread: "T1", body: "dropped" }));
  expect((await r("retire", "T1", "--dry-run")).out).toContain("close block:2 · remove " + c.repo + "-t1 · keep 2 sandbox tmp dirs: block:1 is still live\n");
  expect((await r("retire", "T1")).out).toContain("kept 2 sandbox tmp dirs: block:1 is still live\n");
  expect([[...blocks], c.left().length]).toEqual([["block:1"], 2]);
  blocks.clear();
  expect((await r("retire", "T1", "--dry-run")).out).toBe("would retire T1 · remove 2 sandbox tmp dirs\n");
  expect((await r("retire", "T1")).out).toBe("retired T1 · removed 2 sandbox tmp dirs\n");
  expect(c.left()).toEqual([]);
});

test("a thread handed to a worker with no terminal still gives back the tmp dir of its earlier launch, once that terminal is gone and its runtime says so", async () => {
  const c = await rig(), a = await c.launch("T1");
  seed(c.file, makeEvent({ kind: "dispatch", role: "orchestrator", author: "orch", repo: "app", thread: "T1", body: "go", assignee: { worker: "human", terminal: null } }),
    makeEvent({ kind: "withdraw", role: "orchestrator", author: "orch", repo: "app", thread: "T1", body: "dropped" }));
  expect(readThread(c.file, "T1")).toMatchObject({ terminal: null, runtime: null });
  await c.r(["retire", "T1"]);
  expect([c.live.has(a.terminal), c.left().length]).toEqual([true, 1]);
  c.live.delete(a.terminal);
  const mute = async (cmd) => (cmd[0] === "hc" ? { code: 1, stdout: "", stderr: "no answer" } : c.exec(cmd));
  await c.r(["retire", "T1"], {}, mute);
  expect(c.left().length).toBe(1);
  expect((await c.r(["retire", "T1", "--dry-run"])).out).toBe("would retire T1 · remove 1 sandbox tmp dir\n");
  expect((await c.r(["retire", "T1"])).out).toBe("retired T1 · removed 1 sandbox tmp dir\n");
  expect(c.left()).toEqual([]);
});

test("a thread whose name is one of loomr's own tmp prefixes, or does not survive the slug, claims no directory", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "names-")));
  for (const d of ["loomr-verify-abcdef", "loomr-submit-abcdef", "loomr-test-12-abcdef", "loomr-a-b-abcdef", "loomr-thread-abcdef"]) mkdirSync(join(base, d));
  expect(["verify", "Submit", "test-12", "a.b", "\u7ebf\u7a0b"].flatMap((t) => sandboxTmpDirs(t, base))).toEqual([]);
  expect(sandboxTmpDirs("A-B", base)).toEqual([join(base, "loomr-a-b-abcdef")]);
  expect(sandboxTmpDirs("a-b", join(base, "gone"))).toEqual([]);
});

test("retire deletes a direct branch that origin/main took while local main is behind, or has diverged", async () => {
  for (const diverged of [false, true]) {
    const c = await directRig(), sha = (await c.g("rev-parse", "HEAD")).slice(0, 7);
    await c.verified("T1");
    await c.g("update-ref", "refs/remotes/origin/main", "wt/t1");
    if (diverged) await c.g("update-ref", "refs/heads/main", await c.g("commit-tree", "main^{tree}", "-p", "main", "-m", "local only"));
    expect((await c.r(["retire", "T1"])).out).toContain("returned " + c.repo + " to main · deleted wt/t1 (was " + sha + ")");
    expect(await c.state()).toEqual(["main", ["main"]]);
  }
});

test("retire judges a direct branch by local main when origin/main is a squashed mirror with no common history", async () => {
  for (const merged of [false, true]) {
    const c = await directRig();
    await c.verified("T1");
    await c.g("update-ref", "refs/remotes/origin/main", await c.g("commit-tree", "main^{tree}", "-m", "squashed"));
    if (merged) await c.g("update-ref", "refs/heads/main", "wt/t1");
    expect((await c.r(["retire", "T1"])).out).toContain(merged ? "deleted wt/t1" : "kept wt/t1, not merged");
    expect(await c.state()).toEqual(["main", merged ? ["main"] : ["main", "wt/t1"]]);
  }
});
