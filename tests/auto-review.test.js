import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../cli/feed.js";
import { REVIEW_FRESH_MS, REVIEW_RETRY_MS, tickAutoReview } from "../cli/commands.js";
import { readEvents, readThread } from "../cli/ledger.js";
import { spawnExec } from "../cli/runtime.js";
import { startLoops } from "../cli/serve-loop.js";
import { kvAll, kvKeys } from "../cli/store.js";
import { stand } from "./verify-fixture.js";

const HC = `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[]}' ;;
  run) [ -e "$HOME/hc-down" ] && { echo "hc is down" >&2; exit 1; }
    printf '%s\\0' "$@" >> "$HOME/runs"; printf '\\1\\0' >> "$HOME/runs"; echo '{"address":"trev"}' ;;
esac
`;
function rig({ profile = {} } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "auto-review-"))), bin = join(home, "bin"), repo = join(home, "app"), file = join(home, "loomr.db"), skill = join(home, "review.md"), config = join(home, ".config/loomr/config.json");
  mkdirSync(bin); writeFileSync(join(bin, "hc"), HC); chmodSync(join(bin, "hc"), 0o755);
  writeFileSync(skill, "review");
  const configure = (over) => { mkdirSync(dirname(config), { recursive: true }); writeFileSync(config, JSON.stringify({ workers: [{ name: "reviewer", agent: "agy", skills: ["~/review.md"], auto: true, ...over }] })); };
  configure(profile);
  const git = (...args) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", repo]);
  git("commit", "-q", "--allow-empty", "-m", "init");
  const commit = (path, text = path) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); git("add", "-A"); git("commit", "-q", "-m", path); return git("rev-parse", "HEAD"); };
  git("checkout", "-q", "-b", "work");
  const env = { HOME: home, PATH: bin + ":" + process.env.PATH, FEED_FILE: file, HC_TERMINAL_ID: "tserve", LOOMR_NO_SANDBOX: "1", LOOM_NO_NOTIFY: "1" };
  const asked = [], exec = async (cmd) => { asked.push(cmd); return cmd[0] === "git" ? spawnExec(cmd) : { code: 0, stdout: '{"terminals":[]}', stderr: "" }; };
  const cli = (...args) => run(args, { env: { ...env, HC_TERMINAL_ID: "", FEED_AUTHOR: "w", FEED_TERMINAL: "tlead" }, ...stand(args, exec), stdin: () => "" });
  const evidence = (thread, head) => cli("reply", thread, "--kind", "evidence", "--cmd", "check", "--exit", "0", ...(head ? ["--head", head] : []), "--summary", "done", "done");
  const tick = (over = {}) => tickAutoReview({ file, repos: async (name) => (name === "app" ? repo : null), env, exec, ...over });
  const runs = () => (existsSync(join(home, "runs")) ? readFileSync(join(home, "runs"), "utf8").split("\0\x01\0").filter(Boolean).map((r) => r.split("\0")) : []);
  const trees = () => ({ worktrees: git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)), branches: git("branch", "--format=%(refname:short)").split("\n") });
  return { home, repo, file, skill, env, trees, exec, asked, configure, git, commit, cli, evidence, tick, runs, thread: (id) => readThread(file, id), post: (id, ...more) => cli("post", "--repo", "app", "--title", "Task " + id, "--thread", id, ...more) };
}
const NONE = { launched: [], faults: [] }, idOf = (thread, head) => thread + "-review-" + head.slice(0, 7);

test("without a reviewer profile, or with its auto off, a tick runs no command and writes nothing", async () => {
  const r = rig({ profile: { auto: false } });
  await r.post("T"); await r.evidence("T", r.commit("a.js"));
  const wrote = readEvents(r.file).length;
  r.asked.length = 0;
  expect(await r.tick()).toEqual(NONE);
  r.configure({ name: "docs" });
  expect(await r.tick()).toEqual(NONE);
  rmSync(join(r.home, ".config"), { recursive: true });
  expect(await r.tick()).toEqual(NONE);
  expect([r.asked, r.runs(), readEvents(r.file).length, kvKeys(r.file, "auto_review")]).toEqual([[], [], wrote, []]);
});

test("a code commit starts the reviewer once, under the thread, in the main checkout with no worktree or branch, with its skills and a read-only brief; a tick again starts nothing, and a new head starts one more", async () => {
  const r = rig();
  await r.post("T"); await r.cli("dispatch", "T", "--worker", "w", "--terminal", "tw", "--accept", "do it");
  const h1 = r.commit("src/a.js"), id = idOf("T", h1);
  expect(await r.tick()).toEqual(NONE);
  await r.evidence("T", h1);
  expect(await r.tick()).toEqual({ launched: [{ thread: "T", head: h1, review: id }], faults: [] });
  expect(r.thread(id)).toMatchObject({ parent_thread: "T", repo: "app", title: "Review " + h1.slice(0, 7) + ": Task T", author: "loomr", worker: "agy-" + id.toLowerCase(), terminal: "trev", dispatcher_terminal: "tlead", evidence_head: null });
  const [argv] = r.runs(), prompt = argv.at(-1), events = readEvents(r.file).filter((e) => e.thread === id), { body } = events[0];
  expect(argv).toContain("--no-parent");
  expect(argv).toContain("agy");
  expect(prompt.endsWith("\n- " + r.skill)).toBe(true);
  expect(prompt).toContain("You are the worker for thread " + id + ".");
  expect(events.map((e) => e.kind)).toEqual(["intent", "dispatch"]);
  expect(events[1].assignee).toEqual({ worker: "agy-" + id.toLowerCase(), terminal: "trev", runtime: "hc", workspace: "readonly", profile: "reviewer" });
  expect(r.thread(id).worktree).toBeNull();
  expect(argv[argv.indexOf("--cwd") + 1]).toBe(r.repo + "/.loomr/readonly");
  expect(r.trees()).toEqual({ worktrees: [r.repo], branches: ["main", "work"] });
  for (const part of ["thread T (app): Task T", "Checkout: " + r.repo, "Head: " + h1, "git diff --merge-base main " + h1, "loomr reply " + id + " --kind evidence --summary", "no --head"]) expect(body).toContain(part);
  for (let i = 0; i < 3; i++) expect(await r.tick({ now: Date.now() + i * REVIEW_RETRY_MS })).toEqual(NONE);
  expect(r.runs()).toHaveLength(1);
  const h2 = r.commit("src/b.js");
  await r.evidence("T", h2);
  expect((await r.tick()).launched).toEqual([{ thread: "T", head: h2, review: idOf("T", h2) }]);
  expect(r.runs()).toHaveLength(2);
});

test("ticks that overlap start one reviewer", async () => {
  const r = rig();
  await r.post("T"); await r.evidence("T", r.commit("a.js"));
  expect((await Promise.all([1, 2, 3].map(() => r.tick()))).flatMap((x) => x.launched)).toHaveLength(1);
  expect(r.runs()).toHaveLength(1);
});

test("docs alone, a head that is no commit and a commit main already holds are marked and skipped; docs moved out of code are not docs", async () => {
  const r = rig(), docs = r.commit("docs/a.md");
  await r.post("DOCS"); await r.evidence("DOCS", docs);
  await r.post("FILE"); await r.evidence("FILE", "ab".repeat(32));
  await r.post("MAIN"); await r.evidence("MAIN", r.git("rev-parse", "main"));
  expect(await r.tick()).toEqual(NONE);
  expect(kvAll(r.file, "auto_review").map((m) => [m.review.split("-")[0], m.done, m.skipped])).toEqual([["DOCS", true, "docs"], ["FILE", true, "no commit"], ["MAIN", true, "no change against main"]]);
  r.asked.length = 0;
  expect(await r.tick()).toEqual(NONE);
  expect([r.asked, r.runs()]).toEqual([[], []]);
  r.git("checkout", "-q", "main"); r.commit("src/x.js", "long enough to be seen as a rename\n".repeat(9)); r.git("checkout", "-q", "-b", "move");
  r.git("mv", "src/x.js", "docs-x.md"); r.git("commit", "-q", "-m", "move");
  await r.post("MOVE"); await r.evidence("MOVE", r.git("rev-parse", "HEAD"));
  expect((await r.tick()).launched.map((l) => l.thread)).toEqual(["MOVE"]);
});

test("a review never starts a review: neither its verdict without a head nor one that names a commit by mistake", async () => {
  const r = rig(), head = r.commit("a.js"), id = idOf("T", head);
  await r.post("T"); await r.evidence("T", head); await r.tick();
  await r.cli("reply", id, "--kind", "evidence", "--summary", "PASS", "no finding");
  expect(r.thread(id).evidence_head).toBeNull();
  expect(await r.tick()).toEqual(NONE);
  await r.evidence(id, head);
  expect(r.thread(id).evidence_head).toBe(head);
  expect(await r.tick()).toEqual(NONE);
  expect(r.runs()).toHaveLength(1);
});

test("a retired thread, a verified one and evidence older than a day start nothing", async () => {
  const r = rig(), head = r.commit("a.js");
  for (const id of ["GONE", "OLD"]) { await r.post(id); await r.evidence(id, head); }
  await r.cli("withdraw", "GONE", "not needed");
  expect(await r.tick({ now: Date.now() + REVIEW_FRESH_MS + 1000 })).toEqual(NONE);
  await r.cli("verify", "--thread", "OLD", "--", "true");
  expect([r.thread("GONE").retired !== null, r.thread("OLD").verified]).toEqual([true, true]);
  expect([await r.tick(), r.runs()]).toEqual([NONE, []]);
});

test("a missing skill file is a fault that starts and marks nothing; once the file is there the review starts", async () => {
  const r = rig();
  rmSync(r.skill);
  await r.post("T"); await r.evidence("T", r.commit("a.js"));
  const wrote = readEvents(r.file).length, bad = await r.tick();
  expect(bad).toEqual({ launched: [], faults: [expect.stringContaining("auto review: worker profile reviewer: no readable file at " + r.skill)] });
  expect([r.runs(), readEvents(r.file).length, kvKeys(r.file, "auto_review")]).toEqual([[], wrote, []]);
  writeFileSync(r.skill, "review");
  expect((await r.tick()).launched).toHaveLength(1);
});

test("a launch that fails is one fault, waits before it tries again, and then goes on in the same review thread", async () => {
  const r = rig(), head = r.commit("a.js"), id = idOf("T", head), down = join(r.home, "hc-down"), at = Date.now();
  writeFileSync(down, "");
  await r.post("T"); await r.evidence("T", head);
  expect(await r.tick({ now: at })).toEqual({ launched: [], faults: [expect.stringMatching(/^auto review of T: .*hc is down/)] });
  expect([r.thread(id).worker, r.trees()]).toEqual([null, { worktrees: [r.repo], branches: ["main", "work"] }]);
  rmSync(down);
  expect(await r.tick({ now: at + REVIEW_RETRY_MS - 1 })).toEqual(NONE);
  expect((await r.tick({ now: at + REVIEW_RETRY_MS })).launched.map((l) => l.review)).toEqual([id]);
  expect(readEvents(r.file).filter((e) => e.thread === id).map((e) => e.kind)).toEqual(["intent", "dispatch"]);
  expect(await r.tick({ now: at + 3 * REVIEW_RETRY_MS })).toEqual(NONE);
});

test("a repo that asks a setpoint of every thread still gets its review", async () => {
  const r = rig();
  r.git("checkout", "-q", "main");
  r.commit(".loomr/contract.json", JSON.stringify({ version: 1, critical: [], check: "true", deliver: "true", require_setpoint: true }));
  r.git("checkout", "-q", "-b", "next");
  const head = r.commit("a.js");
  await r.post("T", "--setpoint", "it holds", "--repo-dir", r.repo); await r.evidence("T", head);
  expect((await r.tick()).faults).toEqual([]);
  expect(r.thread(idOf("T", head)).setpoint).toContain("review verdict");
});

test("cli/commands.js bundles as bytecode, as install.sh builds it: no module it loads awaits at its top level", () => {
  const out = mkdtempSync(join(tmpdir(), "auto-review-build-"));
  const built = Bun.spawnSync(["bun", "build", "--compile", "--minify", "--bytecode", join(import.meta.dir, "../cli/commands.js"), "--outfile", join(out, "commands")], { cwd: out });
  expect([built.exitCode, built.stderr.toString()]).toEqual([0, expect.not.stringContaining("error:")]);
});

test("serve runs it beside the observer launch: either one's fault shows, and neither stops the other", async () => {
  const r = rig(), ran = [], jobs = [], real = globalThis.setInterval;
  let loops;
  try {
    globalThis.setInterval = (job, ms) => { if (ms === 7777) jobs.push(job); return {}; };
    loops = startLoops({ file: r.file, env: r.env, exec: r.exec, chat: { watch() {} }, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0, updateMs: 0, observeMs: 7777, observeTick: () => [],
      observeLaunch: async () => { ran.push("observe"); throw new Error("no checkout"); }, autoReview: async (at) => { ran.push(Object.keys(at).sort().join()); return { launched: [], faults: ["no skill"] }; } });
  } finally { globalThis.setInterval = real; }
  for (const job of jobs) await job();
  expect(ran).toEqual(["observe", "env,exec,file,now,repos"]);
  expect(loops.health().observe_launch.last_error.message).toBe("no checkout; no skill");
});
