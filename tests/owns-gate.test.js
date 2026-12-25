import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { outboxRoot, prepareOutbox, readOutboxMeta } from "../cli/confine.js";
import { run } from "../cli/feed.js";
import { makeEvent, readEvents, readThread } from "../cli/ledger.js";
import { seed } from "./store-fixture.js";

async function rig(owns = "src/a.js,docs/,tests/*.test.js", { body = null } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "owns-"))), repo = join(dir, "app"), file = join(dir, "loomr.db"), ran = join(dir, "ran");
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, FEED_FILE: file, FEED_AUTHOR: "w1", FEED_LIVE: "", LOOM_NO_NOTIFY: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...args) => { const r = spawnSync("git", ["-C", repo, ...args], { env, encoding: "utf8" }); if (r.status !== 0) throw new Error(args.join(" ") + ": " + r.stderr); return r.stdout.trim(); };
  const put = (name, text = name + "\n") => { mkdirSync(dirname(join(repo, name)), { recursive: true }); writeFileSync(join(repo, name), text); };
  const loomr = async (args, more = {}) => {
    try { return { err: "", ...(await run(args, { env: { ...env, ...more }, cwd: repo, stdin: () => "" })) }; }
    catch (e) { if (!e.exit) throw e; return { code: e.exit, out: "", err: e.message }; }
  };
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  for (const f of ["src/a.js", "src/b.js", "docs/x.md", "tests/a.test.js"]) put(f);
  git("add", "-A"); git("commit", "-q", "-m", "init"); git("checkout", "-q", "-b", "wt/t");
  await loomr(["post", "--repo", "app", "--title", "Work", "--thread", "T", ...(owns ? ["--owns", owns] : []), ...(body ? ["--body", body] : [])]);
  const events = () => readEvents(file), submit = (more = {}, ...args) => loomr(["submit", "T", "-m", "feat: x", "--summary", "done", "--cmd", "touch " + ran, ...args], more);
  const refused = async (paths, more = {}) => {
    const was = [git("rev-parse", "HEAD"), git("status", "--porcelain"), git("diff", "--cached", "--name-only"), events().length], r = await submit(more);
    expect([r.code, r.out, existsSync(ran), [git("rev-parse", "HEAD"), git("status", "--porcelain"), git("diff", "--cached", "--name-only"), events().length]]).toEqual([2, "", false, was]);
    expect(r.err).toContain("submit refused, nothing committed: " + paths.length + " path(s) outside the OWNS of T:\n" + paths.map((p) => "  " + p + "\n").join("") + "OWNS: ");
    return r.err;
  };
  const evidence = (head) => loomr(["reply", "T", "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done"]);
  const commit = (message = "by hand") => { git("add", "-A"); git("commit", "-q", "-m", message); return git("rev-parse", "HEAD"); };
  const verify = (...args) => loomr(["verify", ...(args.length ? args : ["--thread", "T"]), "--", "touch", ran]);
  const box = () => prepareOutbox(outboxRoot(file), "t-launch", { thread: "T", attempt: "launch", author: "w1", repo: "app", owns: readThread(file, "T").owns ?? undefined });
  const decide = (owns, more = {}, ...args) => loomr(["reply", "T", "--kind", "decision", "--role", "lead", "--owns", owns, ...args, "go on"], more);
  return { dir, repo, file, ran, env, git, put, loomr, events, submit, refused, evidence, commit, verify, box, decide, thread: () => readThread(file, "T") };
}

test("submit passes what OWNS covers: an exact path, a folder and a glob, changed, new or deleted", async () => {
  const r = await rig();
  r.put("src/a.js", "2\n"); r.put("docs/deep/new.md"); r.put("tests/b.test.js"); rmSync(join(r.repo, "docs/x.md"));
  expect([(await r.submit()).code, r.git("status", "--porcelain"), r.events().at(-1).kind]).toEqual([0, "", "evidence"]);
});

test("submit refuses every path outside OWNS before it stages or commits: unstaged, staged, untracked, deleted and past a glob's one level", async () => {
  const r = await rig();
  r.put("src/a.js", "2\n"); r.put("src/b.js", "2\n"); r.put("staged.js"); r.git("add", "staged.js"); r.put("tests/deep/c.test.js"); r.put("with space \u00fc.js"); rmSync(join(r.repo, "tests/a.test.js"));
  expect(await r.refused(["src/b.js", "staged.js", "tests/deep/c.test.js", JSON.stringify("with space \u00fc.js")])).toContain("OWNS: src/a.js, docs/, tests/*.test.js");
});

test("submit judges both ends of a rename, staged or not", async () => {
  const out = await rig();
  out.git("mv", "docs/x.md", "x.md");
  await out.refused(["x.md"]);
  const into = await rig();
  renameSync(join(into.repo, "src/b.js"), join(into.repo, "docs/b.js"));
  await into.refused(["src/b.js"]);
});

test("submit judges what the branch already committed since main, with a clean worktree or a dirty one, and not what main did meanwhile", async () => {
  const r = await rig();
  r.put("src/b.js", "2\n"); r.commit();
  await r.refused(["src/b.js"]);
  r.put("src/a.js", "2\n");
  await r.refused(["src/b.js"]);
  r.put("src/b.js"); 
  expect((await r.submit()).code).toBe(0);
  r.git("checkout", "-q", "main"); r.put("other.js"); r.commit("main moves"); r.git("checkout", "-q", "wt/t");
  r.git("merge", "-q", "--no-edit", "main");
  r.put("docs/y.md");
  expect((await r.submit()).code).toBe(0);
});

test("a file that --pre writes outside OWNS is refused too, and a path OWNS misses stops submit before --pre runs", async () => {
  const r = await rig(), pre = join(r.dir, "pre");
  r.put("src/a.js", "2\n");
  const late = await r.submit({}, "--pre", "echo x > made.js");
  expect([late.code, late.err, r.git("log", "-1", "--format=%s"), existsSync(r.ran)]).toEqual([2, expect.stringContaining("  made.js\n"), "init", false]);
  expect([(await r.submit({}, "--pre", "touch " + pre)).code, existsSync(pre)]).toEqual([2, false]);
});

test("the empty seats of the read-only and direct workspaces are no change", async () => {
  const r = await rig();
  for (const seat of ["direct", "readonly"]) mkdirSync(join(r.repo, ".loomr", seat), { recursive: true });
  r.put("src/a.js", "2\n");
  expect((await r.submit()).code).toBe(0);
});

test("a thread with no OWNS submits and verifies whatever it changed", async () => {
  const r = await rig(null);
  r.put("src/b.js", "2\n"); r.put("any/where.js");
  expect((await r.submit()).code).toBe(0);
  expect((await r.verify()).code).toBe(0);
});

test("OWNS bullets in a long body bind like --owns, on submit and on verify", async () => {
  const r = await rig(null, { body: "why\n".repeat(600) + "\nOWNS:\n- src/a.js\n- docs/\n" });
  expect([r.thread().owns, Boolean(r.events()[0].body_ref)]).toEqual([null, true]);
  r.put("src/b.js", "2\n");
  await r.refused(["src/b.js"]);
  await r.evidence(r.commit());
  expect((await r.verify()).err).toContain("  src/b.js\n");
});

test("when git cannot tell what would be delivered, submit refuses", async () => {
  const r = await rig();
  r.git("branch", "-D", "main"); r.put("src/a.js", "2\n");
  const got = await r.submit();
  expect([got.code, got.err, existsSync(r.ran), r.git("log", "-1", "--format=%s")]).toEqual([2, expect.stringMatching(/^submit refused, nothing committed: cannot tell /), false, "init"]);
});

test("a confined worker's submit reads OWNS from the outbox meta, not from the ledger", async () => {
  const r = await rig(), LOOMR_OUTBOX = r.box();
  expect(readOutboxMeta(LOOMR_OUTBOX).owns).toEqual(["src/a.js", "docs/", "tests/*.test.js"]);
  r.put("src/b.js", "2\n");
  await r.refused(["src/b.js"], { LOOMR_OUTBOX, FEED_FILE: join(r.dir, "none.db") });
  r.put("src/b.js"); r.put("src/a.js", "2\n");
  expect(await r.submit({ LOOMR_OUTBOX, FEED_FILE: join(r.dir, "none.db") })).toMatchObject({ code: 0, out: expect.stringContaining("evidence outbox:") });
});

test("a commit and evidence made around submit do not pass verify: it names every path outside OWNS, runs nothing and writes nothing", async () => {
  const r = await rig();
  r.git("mv", "src/b.js", "docs/b.js"); r.put("rogue.js"); r.commit();
  r.put("src/a.js", "2\n");
  const head = r.commit();
  await r.evidence(head);
  const before = r.events().length;
  for (const args of [["--thread", "T"], ["--repo", "app", "--head", head]]) {
    const got = await r.verify(...args);
    expect([got.code, got.out, existsSync(r.ran), r.events().length]).toEqual([2, "", false, before]);
    expect(got.err).toStartWith("verify refused, nothing ran: " + head.slice(0, 7) + " touches 2 path(s) outside the OWNS of T:\n  rogue.js\n  src/b.js\nOWNS: src/a.js, docs/, tests/*.test.js");
  }
  r.git("mv", "docs/b.js", "src/b.js"); r.git("rm", "-q", "rogue.js");
  await r.evidence(r.commit("revert"));
  expect([(await r.verify()).code, existsSync(r.ran), r.thread().verified]).toEqual([0, true, true]);
});

test("a lead's decision --owns adds to OWNS and reaches the running worker's outbox meta: the same submit then passes", async () => {
  const r = await rig(), LOOMR_OUTBOX = r.box(), other = prepareOutbox(outboxRoot(r.file), "u-launch", { thread: "U", attempt: "launch", author: "w2", repo: "app", owns: ["u.js"] });
  r.put("extra.js");
  await r.refused(["extra.js"], { LOOMR_OUTBOX });
  const got = await r.decide("./extra.js,docs/"), all = ["src/a.js", "docs/", "tests/*.test.js", "extra.js"];
  expect([got.code, got.out]).toEqual([0, expect.stringContaining("OWNS of T: " + all.join(", "))]);
  expect([r.thread().owns, r.events().at(-1).owns, readOutboxMeta(LOOMR_OUTBOX), readOutboxMeta(other).owns]).toEqual([all, ["extra.js", "docs/"], { thread: "T", attempt: "launch", author: "w1", repo: "app", role: "worker", owns: all }, ["u.js"]]);
  expect((await r.submit({ LOOMR_OUTBOX })).code).toBe(0);
  await r.evidence(r.git("rev-parse", "HEAD"));
  expect((await r.verify()).code).toBe(0);
});

test("decision --owns keeps the OWNS a body declared", async () => {
  const r = await rig(null, { body: "OWNS:\n- src/a.js\n" });
  await r.decide("extra.js");
  expect(r.thread().owns).toEqual(["src/a.js", "extra.js"]);
});

test("no worker widens its own OWNS: not by role, not as lead from its own session or terminal, not through its outbox; and --owns goes with a decision only", async () => {
  const r = await rig(), LOOMR_OUTBOX = r.box();
  seed(r.file, makeEvent({ kind: "dispatch", role: "orchestrator", author: "lead", terminal: "t1", repo: "app", thread: "T", assignee: { worker: "w1", terminal: "t9", runtime: "hc" } }));
  const before = r.events().length, was = readFileSync(LOOMR_OUTBOX + ".meta.json", "utf8"), reply = ["reply", "T", "--owns", "extra.js"];
  for (const [args, env] of [
    [[...reply, "--kind", "decision", "x"], {}], [[...reply, "--kind", "decision", "--role", "worker", "x"], {}],
    [[...reply, "--kind", "decision", "--role", "lead", "x"], { FEED_THREAD: "T" }], [[...reply, "--kind", "decision", "--role", "lead", "x"], { FEED_TERMINAL: "hc:t9" }],
    [[...reply, "--kind", "decision", "--role", "lead", "x"], { LOOMR_OUTBOX }], [[...reply, "--kind", "progress", "x"], { LOOMR_OUTBOX }],
    [[...reply, "--kind", "reply", "--role", "lead", "x"], {}], [["reply", "T", "--owns", ",", "--kind", "decision", "--role", "lead", "x"], {}],
  ]) expect([args, env, (await r.loomr(args, env)).code]).toEqual([args, env, 2]);
  expect([r.events().length, r.thread().owns.length, readFileSync(LOOMR_OUTBOX + ".meta.json", "utf8")]).toEqual([before, 3, was]);
  expect((await r.decide("extra.js", { FEED_TERMINAL: "t1" })).code).toBe(0);
});

test("a direct thread is never widened onto a critical path of main's contract, and one with a worktree is", async () => {
  const r = await rig(), sent = (assignee) => seed(r.file, makeEvent({ kind: "dispatch", role: "orchestrator", author: "lead", repo: "app", thread: "T", assignee: { worker: "w1", terminal: "t9", runtime: "hc", ...assignee } }));
  r.git("checkout", "-q", "main"); r.put(".loomr/contract.json", JSON.stringify({ version: 1, critical: ["infra/"], check: "true", deliver: "true" })); r.commit("contract"); r.git("checkout", "-q", "wt/t");
  sent({ workspace: "direct", worktree: null, checkout: r.repo });
  const before = r.events().length;
  for (const [owns, hit] of [["infra/x.tf", "infra/"], ["ok.js,infra/", "infra/"], ["*", "infra/"], [".loomr/", ".loomr/contract.json"]]) {
    const got = await r.decide(owns);
    expect([owns, got.code, got.err]).toEqual([owns, 2, expect.stringContaining("critical " + hit)]);
    expect(got.err).toContain("--worktree");
  }
  expect([r.events().length, r.thread().owns.length]).toEqual([before, 3]);
  expect((await r.decide("ok.js")).code).toBe(0);
  sent({ workspace: "worktree", worktree: r.repo });
  expect([(await r.decide("infra/x.tf")).code, r.thread().owns.at(-1)]).toEqual([0, "infra/x.tf"]);
});

test("a direct thread is not widened while main's contract cannot be read", async () => {
  const r = await rig();
  r.git("checkout", "-q", "main"); r.put(".loomr/contract.json", "{"); r.commit("broken"); r.git("checkout", "-q", "wt/t");
  seed(r.file, makeEvent({ kind: "dispatch", role: "orchestrator", author: "lead", repo: "app", thread: "T", assignee: { worker: "w1", terminal: "t9", runtime: "hc", workspace: "direct", worktree: null, checkout: r.repo } }));
  expect(await r.decide("ok.js")).toMatchObject({ code: 2, err: expect.stringContaining("contract.json is invalid") });
});

const land = (r, how) => { r.git("checkout", "-q", "main"); r.git("merge", "-q", how, ...(how === "--no-ff" ? ["--no-edit"] : []), "wt/t"); };
const base = (r) => r.events().findLast((e) => e.kind === "verify")?.evidence.base;

test("once main holds a merged branch, verify still judges every commit of it, not its tip alone", async () => {
  const r = await rig();
  r.put("rogue.js"); r.commit(); r.put("src/a.js", "2\n");
  await r.evidence(r.commit());
  land(r, "--no-ff"); r.put("later.js"); r.commit("main moves on");
  const got = await r.verify();
  expect([got.code, got.err, existsSync(r.ran)]).toEqual([2, expect.stringContaining("touches 1 path(s) outside the OWNS of T:\n  rogue.js\nOWNS: "), false]);
});

test("a branch that merged main on its way answers for its own files only, whichever way it lands", async () => {
  for (const [how, before] of [["--no-ff", false], ["--no-ff", true], ["--ff-only", true]]) {
    const r = await rig();
    r.put("src/a.js", "2\n"); r.commit();
    r.git("checkout", "-q", "main"); r.put("other.js"); const fork = r.commit("main moves"); r.git("checkout", "-q", "wt/t");
    r.git("merge", "-q", "--no-edit", "main");
    await r.evidence(r.git("rev-parse", "HEAD"));
    if (before) expect([(await r.verify()).code, base(r)]).toEqual([0, fork]);
    land(r, how);
    expect([how, before, (await r.verify()).err, base(r)]).toEqual([how, before, "", fork]);
  }
});

test("a fast-forward leaves no trace of the fork: verify takes it from a verify made before, and refuses without one", async () => {
  for (const before of [false, true]) {
    const r = await rig(), fork = r.git("rev-parse", "main");
    r.put("rogue.js"); r.commit(); r.put("src/a.js", "2\n");
    const head = r.commit();
    if (before) expect([(await r.verify("--repo", "app", "--head", head)).code, base(r)]).toEqual([0, fork]);
    rmSync(r.ran, { force: true });
    await r.evidence(head);
    land(r, "--ff-only");
    const n = r.events().length, got = await r.verify();
    expect([got.code, existsSync(r.ran), r.events().length]).toEqual([2, false, n]);
    expect(got.err).toContain(before ? "outside the OWNS of T:\n  rogue.js\nOWNS: " : "main already holds it");
  }
});

test("a branch with no commit and no change of its own delivers nothing, whatever main's last commit touched", async () => {
  const r = await rig();
  r.git("checkout", "-q", "main"); r.put("other.js"); r.commit("main moves"); r.git("checkout", "-q", "wt/t"); r.git("merge", "-q", "--ff-only", "main");
  expect((await r.submit()).code).toBe(0);
});

test("a thread that delivers the head while its verify runs is held to its OWNS too: nothing is written", async () => {
  for (const more of [["--owns", "src/"], ["--body", "why\n".repeat(600) + "\nOWNS:\n- src/\n"]]) {
    const r = await rig(null);
    await r.loomr(["post", "--repo", "app", "--title", "Late", "--thread", "U", ...more]);
    r.put("rogue.js");
    const head = r.commit(), late = [process.execPath, join(import.meta.dir, "../cli/main.js"), "reply", "U", "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done"];
    const got = await r.loomr(["verify", "--repo", "app", "--head", head, "--", "env", "FEED_FILE=" + r.file, "FEED_LIVE=", "LOOM_NO_NOTIFY=1", ...late]);
    expect([got.code, got.err]).toEqual([2, expect.stringMatching(/^verify refused, nothing was written: [0-9a-f]{7} touches 1 path\(s\) outside the OWNS of U:\n {2}rogue\.js\n/)]);
    expect(r.events().map((e) => e.kind)).toEqual(["intent", "intent", "evidence"]);
  }
});

test("a decision that reaches a critical path while a direct launch is under way sends the worker to a worktree, and main is given back", async () => {
  const r = await rig("src/"), runs = [], live = new Set();
  r.git("checkout", "-q", "main"); r.put(".loomr/contract.json", JSON.stringify({ version: 1, critical: ["infra/"], check: "true", deliver: "true" })); r.commit("contract"); r.git("branch", "-D", "wt/t");
  const exec = async (cmd) => {
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: [...live].map((address) => ({ address })) }), stderr: "" };
    if (cmd[1] !== "run") return { code: 0, stdout: "", stderr: "" };
    runs.push(cmd); live.add("tl" + runs.length);
    if (runs.length === 1) expect((await r.decide("infra/x.tf")).code).toBe(0);
    return { code: 0, stdout: JSON.stringify({ address: "tl" + runs.length }), stderr: "" };
  };
  const got = await run(["dispatch", "T", "--launch", "--runtime", "hc", "--repo-dir", r.repo, "--cmd", "true"], { env: { ...r.env, LOOMR_CONFIG: join(r.dir, "config.json") }, exec, detectSandbox: () => "sandbox-exec", stdin: () => "" });
  expect(got.out).toContain("workspace worktree (upgraded: OWNS reaches critical infra/)\n");
  expect([runs.length, r.git("symbolic-ref", "--short", "HEAD"), r.events().filter((e) => e.kind === "dispatch").map((e) => e.assignee.workspace), r.thread().owns]).toEqual([2, "main", ["worktree"], ["src/", "infra/x.tf"]]);
});

test("a name that only looks owned once its outer blanks are cut is outside OWNS", async () => {
  const r = await rig();
  r.put("src/a.js "); r.put(" src/a.js");
  await r.refused([JSON.stringify(" src/a.js"), JSON.stringify("src/a.js ")]);
});

test("a confined worker's --owns is refused before any ledger is opened", async () => {
  const r = await rig(), LOOMR_OUTBOX = r.box(), none = join(r.dir, "none.db");
  const got = await r.loomr(["reply", "T", "--owns", "extra.js", "--kind", "decision", "--role", "lead", "x"], { LOOMR_OUTBOX, FEED_FILE: none });
  expect([got.code, got.err, existsSync(none)]).toEqual([2, expect.stringContaining("a worker cannot widen its own OWNS"), false]);
});

const MIDDLE = Array.from({ length: 10 }, (_, i) => "upstream/" + i + ".js");
async function trunkRig(shape) {
  const r = await rig(), ref = (name, at) => r.git("update-ref", name, at);
  r.git("checkout", "-q", "main"); r.git("branch", "-D", "wt/t");
  if (shape === "mirror") {
    ref("refs/remotes/origin/main", r.git("commit-tree", "main^{tree}", "-m", "squashed"));
    r.put("local.js"); r.commit("local only");
    r.git("checkout", "-q", "-b", "wt/t");
    return r;
  }
  r.git("checkout", "-q", "-b", "upstream");
  for (const f of MIDDLE) { r.put(f); r.commit(f); }
  ref("refs/remotes/origin/main", "HEAD");
  if (shape === "diverged") { r.git("checkout", "-q", "main"); r.put("local.js"); r.commit("local only"); }
  if (shape === "remote only") r.git("branch", "-D", "main");
  r.git("checkout", "-q", "-b", "wt/t", "refs/remotes/origin/main"); r.git("branch", "-D", "upstream");
  return r;
}

for (const shape of ["behind", "diverged", "remote only", "mirror"]) test("submit and verify count only the branch's own files when local main and origin/main are: " + shape, async () => {
  const r = await trunkRig(shape);
  r.put("src/a.js", "2\n"); r.put("rogue.js");
  await r.refused(["rogue.js"]);
  const bad = r.commit();
  await r.evidence(bad);
  expect((await r.verify()).err).toStartWith("verify refused, nothing ran: " + bad.slice(0, 7) + " touches 1 path(s) outside the OWNS of T:\n  rogue.js\nOWNS: ");
  rmSync(join(r.repo, "rogue.js"));
  const sent = await r.submit();
  expect([sent.err, sent.code, (await r.verify()).code, r.thread().verified]).toEqual(["", 0, 0, true]);
  expect(r.events().at(-1).evidence.base).toBe(r.git("merge-base", shape === "mirror" ? "refs/heads/main" : "refs/remotes/origin/main", "HEAD"));
});

test("trunkRef and trunkRefSync name the same trunk from local refs alone, and null when there is none", async () => {
  const { trunkRef, trunkRefSync } = await import("../cli/launch.js"), MAIN = "refs/heads/main", ORIGIN = "refs/remotes/origin/main";
  const r = await rig(), base = r.git("rev-parse", "main"), child = (of, name) => r.git("commit-tree", of + "^{tree}", "-p", of, "-m", name);
  const local = child(base, "local"), remote = child(base, "remote"), orphan = r.git("commit-tree", base + "^{tree}", "-m", "orphan");
  for (const [name, main, origin, commit, want] of [
    ["neither", null, null, null, null], ["only local", base, null, null, MAIN], ["only remote", null, base, null, ORIGIN], ["equal", base, base, null, MAIN],
    ["behind", base, remote, null, ORIGIN], ["behind, a commit cut from the old main", base, remote, child(base, "old"), ORIGIN], ["ahead", local, base, null, MAIN], ["ahead, with a commit", local, base, child(local, "x"), MAIN],
    ["diverged", local, remote, null, MAIN], ["diverged, cut from origin", local, remote, child(remote, "x"), ORIGIN], ["diverged, cut from main", local, remote, child(local, "x"), MAIN], ["diverged, cut before both", local, remote, child(base, "x"), MAIN],
    ["mirror", local, orphan, null, MAIN], ["mirror, with a commit", local, orphan, child(local, "x"), MAIN],
  ]) {
    for (const [ref, at] of [[MAIN, main], [ORIGIN, origin]]) r.git("update-ref", ...(at ? [ref, at] : ["-d", ref]));
    expect([name, await trunkRef(r.repo, { commit }), trunkRefSync(r.repo, { env: r.env, commit })]).toEqual([name, want, want]);
  }
});
