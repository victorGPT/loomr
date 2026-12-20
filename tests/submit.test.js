import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "../cli/feed.js";
import { readEvents } from "../cli/ledger.js";

// A repo with one commit and a feed outside it, holding thread T.
async function rig() {
  const dir = mkdtempSync(join(tmpdir(), "submit-")), repo = join(dir, "repo"), file = join(dir, "feed.jsonl");
  mkdirSync(repo);
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, FEED_FILE: file, FEED_AUTHOR: "w1", FEED_LIVE: "", LOOM_NO_NOTIFY: "1",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...args) => { const r = spawnSync("git", ["-C", repo, ...args], { env, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  const put = (name, text) => writeFileSync(join(repo, name), text);
  git("init", "-q", "-b", "main"); put("a.txt", "one\n"); git("add", "-A"); git("commit", "-q", "-m", "init");
  const loomr = async (args, more = {}) => {
    try { return await run(args, { env: { ...env, ...more }, cwd: repo }); }
    catch (e) { return { code: e.exit ?? 2, out: "", err: e.message }; }
  };
  await loomr(["post", "--repo", "app", "--title", "Work", "--thread", "T"]);
  const evidence = async () => (await readEvents(file)).filter((e) => e.kind === "evidence");
  return { dir, repo, env, git, put, loomr, evidence };
}
const SUBMIT = ["submit", "T", "-m", "feat: x", "--summary", "done"];

test("green: a dirty worktree is committed, checked and posted as evidence naming the real HEAD", async () => {
  const { git, put, loomr, evidence } = await rig();
  put("a.txt", "two\n"); put("new.txt", "n\n");
  const r = await loomr([...SUBMIT, "--cmd", "true", "--url", "https://x/1", "--json"]);
  const head = git("rev-parse", "HEAD"), [event] = await evidence();
  expect(head).toMatch(/^[0-9a-f]{40}$/);
  expect(JSON.parse(r.out)).toEqual({ ok: true, thread: "T", head, event: event.id, committed: true, cmd: "true" });
  expect(event.evidence).toEqual({ cmd: "true", exit: 0, head, summary: "done", url: "https://x/1" });
  expect(git("log", "-1", "--format=%s")).toBe("feat: x");
  expect(git("status", "--porcelain")).toBe("");
});

test("red: the commit is undone, the changes stay staged, nothing is written and the diagnosis stays within 2 KB", async () => {
  const { git, put, loomr, evidence } = await rig();
  const before = git("rev-parse", "HEAD");
  put("a.txt", "two\n");
  const r = await loomr([...SUBMIT, "--cmd", "head -c 100000 /dev/zero | tr '\\0' x; echo boom >&2; exit 1"]);
  expect(r.code).toBe(1);
  expect(r.err).toContain("boom");
  expect(Buffer.byteLength("feed: " + r.err + "\n")).toBeLessThanOrEqual(2048);
  expect(git("rev-parse", "HEAD")).toBe(before);
  expect(git("diff", "--cached", "--name-only")).toBe("a.txt");
  expect(await evidence()).toEqual([]);
});

test("--pre fails fast: no commit, no check, no evidence", async () => {
  const { dir, git, put, loomr, evidence } = await rig();
  const before = git("rev-parse", "HEAD"), ran = join(dir, "ran");
  put("a.txt", "two\n");
  const r = await loomr([...SUBMIT, "--pre", "exit 2", "--cmd", "touch " + ran]);
  expect(r.code).toBe(2);
  expect(git("rev-parse", "HEAD")).toBe(before);
  expect(git("diff", "--cached", "--name-only")).toBe("");
  expect(existsSync(ran)).toBe(false);
  expect(await evidence()).toEqual([]);
});

test("a clean worktree needs no -m: HEAD is checked and posted, and a red check keeps that commit", async () => {
  const { git, loomr, evidence } = await rig();
  const head = git("rev-parse", "HEAD");
  expect((await loomr(["submit", "T", "--summary", "done", "--cmd", "exit 3"])).code).toBe(3);
  expect(git("rev-parse", "HEAD")).toBe(head);
  const r = await loomr(["submit", "T", "--summary", "done", "--cmd", "true"]);
  expect(r.out).toMatch(/^GREEN T @[0-9a-f]{7} · HEAD as is · evidence e\w+\n$/);
  expect((await evidence()).map((e) => e.evidence.head)).toEqual([head]);
});

test("the thread comes from FEED_THREAD, and with neither the call exits 2", async () => {
  const { loomr, evidence } = await rig();
  const args = ["submit", "--summary", "done", "--cmd", "true"];
  expect((await loomr(args)).code).toBe(2);
  expect((await loomr(args, { FEED_THREAD: "T" })).code).toBe(0);
  expect(await evidence()).toHaveLength(1);
});

test("a bad call commits nothing: no --summary, no -m on a dirty worktree, an unknown thread, no check to run", async () => {
  const { git, put, loomr, evidence } = await rig();
  const before = git("rev-parse", "HEAD");
  put("a.txt", "two\n");
  for (const args of [["submit", "T", "-m", "x", "--cmd", "true"], ["submit", "T", "--summary", "s", "--cmd", "true"], ["submit", "NOPE", "-m", "x", "--summary", "s", "--cmd", "true"], SUBMIT])
    expect([args, (await loomr(args)).code]).toEqual([args, 2]);
  expect(git("rev-parse", "HEAD")).toBe(before);
  expect(await evidence()).toEqual([]);
});

test("the default check is the executable harness, else the check of the contract on main", async () => {
  const { repo, git, put, loomr, evidence } = await rig();
  mkdirSync(join(repo, ".loomr"));
  put(".loomr/contract.json", JSON.stringify({ version: 1, critical: [], check: "test -f a.txt", deliver: "true", probe: null }));
  expect((await loomr([...SUBMIT, "--json"])).code).toBe(2); // not on main yet
  git("add", "-A"); git("commit", "-q", "-m", "contract");
  expect(JSON.parse((await loomr(["submit", "T", "--summary", "s", "--json"])).out).cmd).toBe("test -f a.txt");
  mkdirSync(join(repo, "scripts"));
  put("scripts/harness.sh", "#!/bin/sh\ntest \"$1\" = check\n");
  chmodSync(join(repo, "scripts/harness.sh"), 0o755);
  expect(JSON.parse((await loomr([...SUBMIT, "--json"])).out).cmd).toBe("./scripts/harness.sh check");
  expect(await evidence()).toHaveLength(2);
});

test("a check that passes but edits tracked files is red: the evidence would not name what passed", async () => {
  const { repo, git, put, loomr, evidence } = await rig();
  const before = git("rev-parse", "HEAD");
  put("a.txt", "two\n");
  expect((await loomr([...SUBMIT, "--cmd", "echo three > a.txt"])).code).toBe(1);
  expect(git("rev-parse", "HEAD")).toBe(before);
  expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("three\n");
  expect(await evidence()).toEqual([]);
});
