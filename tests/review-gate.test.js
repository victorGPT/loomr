import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../cli/feed.js";
import { readEvents, readThread, readThreads } from "../cli/ledger.js";

const HC = '#!/bin/sh\ncase "$1" in\n  ls) echo \'{"terminals":[]}\' ;;\n  run) printf \'%s\\n\' run >> "$HOME/runs"; echo \'{"address":"trev"}\' ;;\nesac\n';
function rig() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "review-gate-"))), bin = join(home, "bin"), repo = join(home, "app"), file = join(home, "loomr.db"), config = join(home, ".config/loomr/config.json");
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  put(join(bin, "hc"), HC); chmodSync(join(bin, "hc"), 0o755);
  put(join(bin, "loomr"), '#!/bin/sh\nexec "' + process.execPath + '" "' + join(import.meta.dir, "../cli/main.js") + '" "$@"\n'); chmodSync(join(bin, "loomr"), 0o755);
  put(config, JSON.stringify({ workers: [{ name: "reviewer", agent: "agy", auto: false }] }));
  const git = (...args) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", repo]);
  git("commit", "-q", "--allow-empty", "-m", "init");
  const tip = () => git("rev-parse", "HEAD");
  const commit = (path, text = path) => { put(join(repo, path), text); git("add", "-A"); git("commit", "-q", "-m", path); return tip(); };
  const empty = (...more) => { git("commit", "-q", "--allow-empty", "-m", "re-verify", ...more); return tip(); };
  git("checkout", "-q", "-b", "work");
  const env = { HOME: home, PATH: bin + ":" + process.env.PATH, FEED_FILE: file, FEED_AUTHOR: "lead", FEED_TERMINAL: "tlead", FEED_LIVE: "", LOOMR_NO_SANDBOX: "1", LOOM_NO_NOTIFY: "1" };
  const cli = async (args, who = {}) => { const r = await run(args, { env: { ...env, ...who }, stdin: () => "", cwd: repo }); if (r.code) throw new Error(r.err ?? r.out); return r; };
  const ask = async (head) => { const r = await run(["reviewed", "--head", head, "--repo-dir", repo], { env, stdin: () => "" }).catch((e) => ({ code: e.exit, err: e.message })); return { code: r.code, err: r.err, lines: (r.out ?? "").trim().split("\n") }; };
  const as = (worker, terminal) => ({ FEED_AUTHOR: worker, FEED_TERMINAL: terminal });
  const brief = (head) => "Read-only review.\nHead: " + head + "\nReview it.";
  return {
    home, repo, file, git, commit, empty, cli, ask, tip,
    runs: () => (existsSync(join(home, "runs")) ? readFileSync(join(home, "runs"), "utf8").trim().split("\n").length : 0),
    shell(line) { const r = Bun.spawnSync(["sh", "-c", line], { cwd: repo, env: { ...env, TMPDIR: home } }); return { code: r.exitCode, said: r.stdout.toString() + r.stderr.toString() }; },
    async deliver(id, head, worker = "author", terminal = "tauth") {
      if (!readThread(file, id)) { await cli(["post", "--repo", "app", "--title", "Goal " + id, "--thread", id]); await cli(["dispatch", id, "--worker", worker, "--terminal", terminal, "--accept", "do it"]); }
      await cli(["reply", id, "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done"], as(worker, terminal));
    },
    async review(id, head, { worker = "rev", terminal = "trev", at = id + "-review-" + head.slice(0, 7) } = {}) {
      await cli(["post", "--repo", "app", "--title", "Review", "--thread", at, "--parent", id, "--body", brief(head)]);
      await cli(["dispatch", at, "--worker", worker, "--terminal", terminal, "--accept", "review"]);
      return at;
    },
    say: (at, summary, worker = "rev", terminal = "trev") => cli(["reply", at, "--kind", "evidence", "--role", "worker", "--summary", summary, "each finding"], as(worker, terminal)),
  };
}
const missing = (r, head, why) => { expect([r.code, r.lines[0]]).toEqual([2, "review_missing: no passing review of " + head.slice(0, 7) + ": " + why]); expect(r.lines).toHaveLength(2); expect(r.lines[1]).toStartWith("next: "); return r.lines[1]; };
const passed = (r, head, at) => expect([r.code, r.lines]).toEqual([0, [expect.stringMatching(new RegExp("^reviewed " + at + " @" + head.slice(0, 7) + " by \\S+ · \\S+$"))]]);

test("only a delivered PASS on this very head counts: no review, no verdict yet, BLOCKED and an unfilled template do not, and a reviewer's later word replaces the earlier one", async () => {
  const r = rig(), head = r.commit("a.js");
  expect(missing(await r.ask(head), head, "no thread has its evidence there")).toContain("--parent '<thread>'");
  expect(existsSync(r.file)).toBe(false);
  await r.deliver("T", head);
  missing(await r.ask(head), head, "nobody was asked");
  const at = await r.review("T", head);
  expect(missing(await r.ask(head), head, at + " has no verdict yet")).not.toContain("loomr post");
  await r.cli(["reply", at, "--kind", "progress", "--role", "worker", "PASS so far"], { FEED_AUTHOR: "rev", FEED_TERMINAL: "trev" });
  missing(await r.ask(head), head, at + " has no verdict yet");
  for (const no of ["BLOCKED: a.js:1 loses data", "PASS|BLOCKED: the finding", "PASSABLE", "I would PASS it"]) {
    await r.say(at, no);
    expect(missing(await r.ask(head), head, at + " did not pass it: " + no)).not.toContain("loomr post");
  }
  await r.say(at, "PASS: no finding");
  passed(await r.ask(head), head, at);
  await r.cli(["reply", at, "--kind", "blocked", "--blocked-kind", "needs_input", "--role", "worker", "wait, a.js:1"], { FEED_AUTHOR: "rev", FEED_TERMINAL: "trev" });
  expect((await r.ask(head)).code).toBe(2);
  await r.say(at, "PASS");
  passed(await r.ask(head), head, at);
  await r.cli(["dispatch", at, "--worker", "rev2", "--terminal", "trev2", "--accept", "look again", "--force"]);
  missing(await r.ask(head), head, at + " has no verdict yet");
});

test("only the reviewer the review was dispatched to can pass it: the Lead's word, or another worker's, is no verdict", async () => {
  const r = rig(), head = r.commit("a.js");
  await r.deliver("T", head);
  const at = await r.review("T", head);
  await r.cli(["reply", at, "--kind", "evidence", "--role", "lead", "--summary", "PASS: trust me", "x"]);
  await r.say(at, "PASS: me too", "passer-by", "tby");
  missing(await r.ask(head), head, at + " has no verdict yet");
  await r.say(at, "PASS");
  passed(await r.ask(head), head, at);
});

test("the author does not review their own work: neither under their name, nor from their terminal, nor as any earlier worker of the thread or of another thread with this head", async () => {
  for (const [worker, terminal] of [["author", "tnew"], ["alias", "tauth"], ["second", "t2nd"], ["other", "toth"]]) {
    const r = rig(), head = r.commit("a.js");
    await r.deliver("T", head);
    await r.cli(["dispatch", "T", "--worker", "second", "--terminal", "t2nd", "--accept", "rework", "--force"]);
    await r.deliver("T", head);
    await r.deliver("U", head, "other", "toth");
    const at = await r.review("T", head, { worker, terminal });
    await r.say(at, "PASS: mine is fine", worker, terminal);
    const next = missing(await r.ask(head), head, at + " went to an author of it, " + worker);
    expect(next).toContain("--thread " + at + "-2 --parent T ");
    const other = await r.review("T", head, { at: at + "-2" });
    await r.say(other, "PASS");
    passed(await r.ask(head), head, other);
  }
});

test("a withdrawn PASS counts no more, and the next command opens a fresh review beside it", async () => {
  const r = rig(), head = r.commit("a.js");
  await r.deliver("T", head);
  const at = await r.review("T", head);
  await r.say(at, "PASS");
  await r.cli(["withdraw", at, "wrong model"]);
  expect(missing(await r.ask(head), head, at + " was withdrawn")).toContain("--thread " + at + "-2 --parent T ");
});

test("a review of an older head does not carry over to new content, a revert, or a merge that keeps the old tree over main's work", async () => {
  const r = rig(), h1 = r.commit("a.js");
  await r.deliver("T", h1);
  await r.say(await r.review("T", h1), "PASS");
  passed(await r.ask(h1), h1, "T-review-" + h1.slice(0, 7));
  const h2 = r.commit("a.js", "more");
  await r.deliver("T", h2);
  missing(await r.ask(h2), h2, "nobody was asked");
  const back = r.commit("a.js", "a.js");
  expect(r.git("rev-parse", back + "^{tree}")).toBe(r.git("rev-parse", h1 + "^{tree}"));
  expect((await r.ask(back)).code).toBe(2);
  r.git("checkout", "-q", "main"); r.commit("main.js"); r.git("checkout", "-q", "-B", "work", h1);
  r.git("merge", "-q", "-s", "ours", "-m", "keep mine", "main");
  expect(r.git("rev-parse", "HEAD^{tree}")).toBe(r.git("rev-parse", h1 + "^{tree}"));
  expect((await r.ask(r.tip())).code).toBe(2);
});

test("empty commits on top of a reviewed head keep its verdict, BLOCKED as well as PASS; asking for review of one still under review starts none", async () => {
  const r = rig(), h1 = r.commit("a.js");
  await r.deliver("T", h1);
  const at = await r.review("T", h1);
  r.empty(); const h3 = r.empty();
  expect(missing(await r.ask(h3), h3, at + " has no verdict yet")).not.toContain("loomr post");
  await r.say(at, "BLOCKED: a.js:1");
  missing(await r.ask(h3), h3, at + " did not pass it: BLOCKED: a.js:1");
  await r.say(at, "PASS");
  passed(await r.ask(h3), h1, at);
  const later = await r.review("T", h3);
  passed(await r.ask(h3), h1, at);
  await r.say(later, "BLOCKED: on second thought");
  missing(await r.ask(h3), h3, later + " did not pass it: BLOCKED: on second thought");
});

test("a thread is a review of the head its brief names, not of the one its id or its verdict claims", async () => {
  const r = rig(), h1 = r.commit("a.js"), h2 = r.commit("b.js");
  await r.deliver("T", h2);
  const at = "T-review-" + h2.slice(0, 7);
  await r.review("T", h1, { at });
  await r.say(at, "PASS: " + h2);
  expect((await r.ask(h2)).code).toBe(2);
});

test("the printed command runs as it stands and starts one reviewer; run again it is refused, and ship's question then waits for that one", async () => {
  const r = rig(), head = r.commit("a.js"), at = "T-review-" + head.slice(0, 7);
  await r.deliver("T", head);
  const next = missing(await r.ask(head), head, "nobody was asked"), line = next.slice(next.indexOf("loomr post"));
  expect(r.shell(line)).toMatchObject({ code: 0 });
  expect([r.runs(), readThread(r.file, at)]).toEqual([1, expect.objectContaining({ parent_thread: "T", repo: "app", terminal: "trev", worktree: null })]);
  expect(readEvents(r.file).find((e) => e.thread === at && e.kind === "dispatch").assignee.profile).toBe("reviewer");
  const wrote = readEvents(r.file).length, again = r.shell(line);
  expect([again.code, again.said.includes("thread exists: " + at), r.runs(), readEvents(r.file).length]).toEqual([2, true, 1, wrote]);
  expect(missing(await r.ask(head), head, at + " has no verdict yet")).toContain("loomr show " + at);
  await r.say(at, "PASS", readThread(r.file, at).worker, "trev");
  passed(await r.ask(head), head, at);
});

test("a review that was posted but never started is started, not posted twice", async () => {
  const r = rig(), head = r.commit("a.js"), at = "T-review-" + head.slice(0, 7);
  await r.deliver("T", head);
  await r.cli(["post", "--repo", "app", "--title", "Review", "--thread", at, "--parent", "T", "--body", "Head: " + head]);
  const next = missing(await r.ask(head), head, at + " was never started");
  expect(r.shell(next.slice("next: ".length))).toMatchObject({ code: 0 });
  missing(await r.ask(head), head, at + " has no verdict yet");
  expect([r.runs(), readThreads(r.file).length]).toEqual([1, 2]);
});

test("it takes the full sha of a commit this checkout holds, writes nothing, and an unknown commit is an error, not a missing review", async () => {
  const r = rig(), head = r.commit("a.js");
  await r.deliver("T", head);
  const wrote = readEvents(r.file).length;
  for (const bad of [head.slice(0, 7), "HEAD", head.toUpperCase(), ""]) expect([bad, (await r.ask(bad)).err]).toEqual([bad, expect.stringContaining("reviewed needs --head <sha>: the full sha")]);
  const gone = await r.ask("f".repeat(40));
  expect([gone.code, gone.err]).toEqual([1, expect.stringContaining("git cannot read " + "f".repeat(7))]);
  await r.ask(head);
  expect(readEvents(r.file).length).toBe(wrote);
});

test("the brief diffs against origin/main when local main is behind it", async () => {
  const r = rig();
  r.commit("upstream.js"); r.git("update-ref", "refs/remotes/origin/main", "HEAD");
  const head = r.commit("a.js");
  await r.deliver("T", head);
  expect(missing(await r.ask(head), head, "nobody was asked")).toContain("git diff --merge-base origin/main " + head + ". Review");
  r.git("update-ref", "refs/heads/main", "refs/remotes/origin/main");
  expect(missing(await r.ask(head), head, "nobody was asked")).toContain("git diff --merge-base main " + head + ". Review");
});

const LINES = Array.from({ length: 40 }, (_, i) => "line " + i);
const withLine = (at, text) => LINES.with(at, text).join("\n") + "\n";
async function reviewedBranch({ verdict = "PASS" } = {}) {
  const r = rig();
  r.git("checkout", "-q", "main"); r.commit("shared.js", withLine(0, LINES[0])); r.git("checkout", "-q", "-B", "work");
  const h1 = r.commit("shared.js", withLine(30, "mine"));
  await r.deliver("T", h1);
  const at = await r.review("T", h1);
  await r.say(at, verdict);
  const onMain = (path, text) => { r.git("checkout", "-q", "main"); r.commit(path, text); r.git("checkout", "-q", "work"); };
  const merge = (from = "main", ...more) => { r.git("merge", "-q", "--no-ff", "--no-edit", ...more, from); return r.tip(); };
  const amend = (path, text) => { writeFileSync(join(r.repo, path), text); r.git("add", "-A"); r.git("commit", "-q", "--amend", "--no-edit"); return r.tip(); };
  return { ...r, h1, at, onMain, merge, amend };
}

test("a merge of main that took it as it is keeps the verdict of the head before it, over several merges and empty commits, BLOCKED as well as PASS", async () => {
  const r = await reviewedBranch();
  r.onMain("main.js", "1\n"); passed(await r.ask(r.merge()), r.h1, r.at);
  r.empty();
  r.onMain("shared.js", "new top\n" + withLine(5, "theirs")); passed(await r.ask(r.merge()), r.h1, r.at);
  const wrote = r.commit("b.js");
  expect((await r.ask(wrote)).code).toBe(2);
  const no = await reviewedBranch({ verdict: "BLOCKED: shared.js:31" });
  no.onMain("main.js", "1\n");
  const head = no.merge();
  missing(await no.ask(head), head, no.at + " did not pass it: BLOCKED: shared.js:31");
});

test("a merge that changed one line by hand asks for a review: an edit, a space, a moved line, a file of main's, a solved conflict", async () => {
  const both = (r) => { r.onMain("shared.js", "new top\n" + withLine(5, "theirs")); return LINES.with(5, "theirs").with(30, "mine"); };
  const text = (lines) => "new top\n" + lines.join("\n") + "\n";
  const byHand = {
    edit: (r) => { const l = both(r); r.merge(); return r.amend("shared.js", text(l.with(30, "mine!"))); },
    space: (r) => { const l = both(r); r.merge(); return r.amend("shared.js", text(l.with(30, "mine "))); },
    elsewhere: (r) => { both(r); r.merge(); return r.amend("evil.js", "1\n"); },
    "main's file": (r) => { r.onMain("main.js", "1\n"); r.merge(); return r.amend("main.js", "2\n"); },
    "main's work dropped": (r) => { r.onMain("main.js", "1\n"); return r.merge("main", "-s", "ours"); },
    conflict: (r) => {
      r.onMain("shared.js", withLine(30, "theirs"));
      expect(() => r.merge()).toThrow();
      writeFileSync(join(r.repo, "shared.js"), withLine(30, "mine")); r.git("add", "-A"); r.git("commit", "-q", "--no-edit");
      return r.tip();
    },
  };
  for (const [name, make] of Object.entries(byHand)) {
    const r = await reviewedBranch(), head = make(r);
    expect([name, r.git("rev-list", "--parents", "-n", "1", head).split(" ").length]).toEqual([name, 3]);
    const said = await r.ask(head);
    expect([name, said.code, said.lines[0]]).toEqual([name, 2, expect.stringMatching(/^review_missing: /)]);
  }
});

test("a block that a merge moved to a twin place has the same patch, and still asks for a review", async () => {
  const r = rig(), block = "a\nb\nc\nd\ne\nf\n", file = (top, one, two) => top + block + one + block + "----\n" + block + two + block;
  r.git("checkout", "-q", "main"); r.commit("twin.js", file("", "", "")); r.git("checkout", "-q", "-B", "work");
  const h1 = r.commit("twin.js", file("", "new\n", ""));
  await r.deliver("T", h1); await r.say(await r.review("T", h1), "PASS");
  r.git("checkout", "-q", "main"); r.commit("main.js"); r.git("checkout", "-q", "work"); r.git("merge", "-q", "--no-edit", "main");
  expect((await r.ask(r.tip())).code).toBe(0);
  writeFileSync(join(r.repo, "twin.js"), file("", "", "new\n")); r.git("commit", "-qa", "--amend", "--no-edit");
  expect((await r.ask(r.tip())).code).toBe(2);
});

test("only main's own work comes in unreviewed: a merge of another branch, and main's own merge of an unreviewed branch, ask for a review", async () => {
  const r = await reviewedBranch();
  r.git("checkout", "-q", "-b", "side", "main"); r.commit("evil.js"); r.git("checkout", "-q", "work");
  expect((await r.ask(r.merge("side"))).code).toBe(2);
  const m = await reviewedBranch();
  m.git("checkout", "-q", "-b", "side", "main"); m.commit("evil.js");
  m.git("checkout", "-q", "main"); m.git("merge", "-q", "--ff-only", "work"); m.git("merge", "-q", "--no-ff", "--no-edit", "side");
  expect((await m.ask(m.tip())).code).toBe(2);
});
