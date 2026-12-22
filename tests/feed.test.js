import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";

test("withdraw on a thread with no terminal or worktree prints only the receipt and runs nothing", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "feed-")), "feed.jsonl");
  const calls = [];
  const r = (args) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "orch" }, exec: async (cmd) => { calls.push(cmd); return { code: 0, stdout: "", stderr: "" }; }, stdin: () => "" });
  await r(["post", "--repo", "app", "--title", "a", "--thread", "T1"]);
  await r(["post", "--repo", "app", "--title", "b", "--thread", "T2"]);
  calls.length = 0;
  const done = await r(["withdraw", "T1", "dropped"]);
  expect(done.code).toBe(0);
  expect(done.out).toMatch(/^ok e\w+ T1\n$/);
  expect(JSON.parse((await r(["withdraw", "T2", "--json"])).out)).toMatchObject({ thread: "T2", retired: null });
  expect(calls).toEqual([]);
});
