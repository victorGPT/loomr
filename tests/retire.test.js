import { test, expect } from "bun:test";
import { mkdtempSync, existsSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeEvent, readEvents, readThread } from "../cli/ledger.js";
import { seed } from "./store-fixture.js";
import { run } from "../cli/feed.js";
import { spawnExec } from "../cli/runtime.js";

const git = (args) => spawnExec(["git", ...args]);
async function rig() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "reclaim-"))), repo = dir + "/app", file = dir + "/feed.db";
  await git(["init", "-q", "-b", "main", repo]);
  await git(["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  const live = new Set();
  let n = 0;
  const exec = async (cmd) => {
    if (cmd[0] !== "hc") return spawnExec(cmd);
    if (cmd[1] === "run") { const address = "t" + (100 + ++n); live.add(address); return { code: 0, stdout: JSON.stringify({ address }), stderr: "" }; }
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: [...live].map((address) => ({ address, state: "live" })) }), stderr: "" };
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
  return { file, repo, live, exec, r, post, launch, notes };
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
  expect([done.code, done.out]).toEqual([0, expect.stringContaining("retired T1 · closed " + terminal + "\n")]);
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
  expect([done.code, done.out]).toEqual([0, expect.stringContaining("retired T1 · closed t101 · returned " + c.repo + " to main · deleted wt/t1 (was " + sha + ")\n")]);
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
