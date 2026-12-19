import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEvents, foldThreads } from "../cli/ledger.js";
import { run } from "../cli/feed.js";

const HEADER = "Dead ends (do NOT retry these failed paths):";

function desk() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dead-end-"))), file = join(root, "feed-v2.jsonl"), repo = join(root, "app");
  const g = (...args) => Bun.spawnSync(["git", "-C", repo, ...args]);
  Bun.spawnSync(["git", "init", "-q", "-b", "main", repo]);
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init");
  const prompts = [];
  const exec = async (cmd) => {
    if (cmd[1] === "run") { prompts.push(cmd.at(-1)); return { code: 0, stdout: JSON.stringify({ address: "tl" + prompts.length }), stderr: "" }; }
    return { code: 0, stdout: JSON.stringify({ terminals: [] }), stderr: "" };
  };
  const loomr = async (...args) => (await run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_LIVE: "", LOOM_NO_NOTIFY: "1" }, exec, stdin: () => "" })).out;
  const launch = async () => { await loomr("dispatch", "T", "--launch", "--runtime", "hc", "--repo-dir", repo, "--model", "opus"); return prompts.at(-1); };
  return { file, loomr, launch, post: () => loomr("post", "--repo", "app", "--title", "Try things", "--thread", "T") };
}
const texts = async (file) => foldThreads(await readEvents(file))[0].dead_ends.map((d) => d.text);

test("reply --dead-end persists on the event and folds in order, trimmed and deduped by exact text", async () => {
  const { file, loomr, post } = desk();
  await post();
  await loomr("reply", "T", "--kind", "decision", "--role", "lead", "--dead-end", "  tried A; failed because B  ", "--dead-end=tried C; failed because D", "rejected");
  await loomr("reply", "T", "--kind", "progress", "--dead-end", "tried A; failed because B", "note");
  await loomr("reply", "T", "--kind", "evidence", "--dead-end", "tried E; failed because F", "proof");
  await loomr("reply", "T", "--kind", "blocked", "--blocked-kind", "needs_input", "--dead-end", "Tried E; failed because F", "stuck");
  expect((await readEvents(file))[1].dead_ends).toEqual(["tried A; failed because B", "tried C; failed because D"]);
  expect(await texts(file)).toEqual(["tried A; failed because B", "tried C; failed because D", "tried E; failed because F", "Tried E; failed because F"]);
});

test("a dead end appended after a fold is folded too, and earlier snapshots keep their list", async () => {
  const { file, loomr, post } = desk();
  await post();
  await loomr("reply", "T", "--kind", "progress", "--dead-end", "one", "note");
  const before = foldThreads(await readEvents(file))[0];
  await loomr("reply", "T", "--kind", "progress", "--dead-end", "two", "note");
  expect(await texts(file)).toEqual(["one", "two"]);
  expect(before.dead_ends.map((d) => d.text)).toEqual(["one"]);
});

test("--dead-end refuses an empty text and --kind reply, writing nothing", async () => {
  const { file, loomr, post } = desk();
  await post();
  const log = readFileSync(file, "utf8");
  await expect(loomr("reply", "T", "--kind", "progress", "--dead-end", "  ", "note")).rejects.toMatchObject({ exit: 2 });
  await expect(loomr("reply", "T", "--kind", "reply", "--dead-end", "x", "note")).rejects.toMatchObject({ exit: 2 });
  expect(readFileSync(file, "utf8")).toBe(log);
});

test("show lists the dead ends above the log, also with --since, and --json carries them; none means no block", async () => {
  const { loomr, post } = desk();
  await post();
  expect(await loomr("show", "T")).not.toContain("Dead ends");
  await loomr("reply", "T", "--kind", "decision", "--dead-end", "tried A; failed because B", "rejected");
  const shown = await loomr("show", "T");
  expect(shown.split("\n").slice(2, 4)).toEqual(["Dead ends:", expect.stringMatching(/^- tried A; failed because B \(lead e\w+\)$/)]);
  const { cursor, thread } = JSON.parse(await loomr("show", "T", "--json"));
  expect(thread.dead_ends).toEqual([{ id: cursor, ts: expect.any(String), author: "lead", text: "tried A; failed because B" }]);
  expect(await loomr("show", "T", "--since", cursor)).toContain("Dead ends:\n- tried A");
});

test("dispatch --launch puts the 5 most recent dead ends in the prompt, and no section when there are none", async () => {
  const { loomr, launch, post } = desk();
  await post();
  expect(await launch()).not.toContain("Dead ends");
  for (let n = 1; n <= 7; n++) await loomr("reply", "T", "--kind", "decision", "--dead-end", "path " + n, "rejected");
  const prompt = await launch();
  expect(prompt.slice(prompt.indexOf(HEADER)).split("\n")).toEqual([HEADER, "- path 3", "- path 4", "- path 5", "- path 6", "- path 7"]);
});
