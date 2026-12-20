import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { search, tokenize } from "../core/search.js";
import { run } from "../cli/feed.js";

const NOW = Date.parse("2026-12-07T00:00:00Z");
const doc = (id, over = {}) => ({ id, ts: "2026-12-07T00:00:00Z", title: "", meta: "", body: "", exact: [id], ...over });
const ids = (hits) => hits.map((h) => h.id);

test("tokenize splits CJK into chars and adjacent pairs, keeps latin/digit runs whole", () => {
  const t = tokenize("左栏 感叹号 t256 Feed");
  for (const tok of ["左", "栏", "左栏", "感叹", "叹号", "t256", "feed"]) expect(t).toContain(tok);
});

test("multi-word CJK query ranks the doc that has both words first", () => {
  const docs = [doc("A", { title: "左栏 感叹号" }), doc("B", { body: "左栏 只提了一次" }), doc("C", { title: "无关" })];
  const hits = search(docs, "左栏 感叹号", { now: NOW });
  expect(ids(hits)[0]).toBe("A");
  expect(ids(hits)).not.toContain("C");
});

test("title match outweighs the same term in body", () => {
  const docs = [doc("body", { body: "alpha beta" }), doc("title", { title: "alpha beta" })];
  expect(ids(search(docs, "alpha", { now: NOW }))[0]).toBe("title");
});

test("exact thread id and evidence SHA prefix rank first", () => {
  const docs = [
    doc("t9", { title: "t256 t256 t256 mentioned", body: "t256" }),
    doc("t256", { title: "unrelated" }),
    doc("S", { exact: ["S", "88a9a9a1234abcdef"], title: "nothing" }),
    doc("O", { body: "88a9a9a is in the body text only" }),
  ];
  expect(ids(search(docs, "t256", { now: NOW }))[0]).toBe("t256");
  expect(ids(search(docs, "88a9a9a", { now: NOW }))[0]).toBe("S");
});

test("older docs decay: same text, newer doc wins", () => {
  const docs = [doc("old", { title: "rail ssot", ts: "2025-01-01T00:00:00Z" }), doc("new", { title: "rail ssot" })];
  const hits = search(docs, "rail ssot", { now: NOW });
  expect(ids(hits)).toEqual(["new", "old"]);
  expect(hits[0].score).toBeGreaterThan(hits[1].score);
});

test("empty query, no hits and limit", () => {
  const docs = [doc("A", { title: "alpha" }), doc("B", { title: "alpha beta" })];
  expect(search(docs, "   ", { now: NOW })).toEqual([]);
  expect(search(docs, "zzz", { now: NOW })).toEqual([]);
  expect(search([], "alpha", { now: NOW })).toEqual([]);
  expect(search(docs, "alpha", { now: NOW, limit: 1 })).toHaveLength(1);
});

// CLI level: runs the real command against a temp log.
const tempFile = () => join(mkdtempSync(join(tmpdir(), "feed-search-")), "feed-v2.jsonl");
async function feed(file, args, { author = "orch", input = "" } = {}) {
  const env = { FEED_FILE: file, FEED_AUTHOR: author, FEED_TERMINAL: "t1", FEED_LIVE: "" };
  try {
    const { code, out } = await run(args, { env, exec: async () => ({ code: 0, stdout: "{}", stderr: "" }), stdin: () => input });
    return { code, out };
  } catch (err) {
    return { code: err.exit ?? 2, out: "", err: err.message };
  }
}
async function seedSearch(file) {
  await feed(file, ["post", "--repo", "nawaban", "--title", "左栏 感叹号 修复", "--thread", "T1"]);
  await feed(file, ["post", "--repo", "nawaban", "--title", "渐进式披露 设计", "--thread", "T2"]);
  await feed(file, ["reply", "T2", "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "88a9a9a1234", "--summary", "ok", "done"], { author: "w2" });
  await feed(file, ["post", "--repo", "roubao", "--title", "左栏 感叹号 别的仓库", "--thread", "T3"]);
  await feed(file, ["post", "--repo", "nawaban", "--title", "左栏 感叹号 旧方案", "--thread", "T4"]);
  await feed(file, ["withdraw", "T4", "retired"]);
}

test("feed search: top hit, --repo, --limit, --all, --json, usage errors", async () => {
  const file = tempFile();
  await seedSearch(file);
  const top = (await feed(file, ["search", "左栏", "感叹号"])).out.split("\n");
  expect(top[0].startsWith("T1 ")).toBe(true);
  expect(top.join("\n")).not.toContain("T4");
  expect((await feed(file, ["search", "左栏 感叹号", "--all"])).out).toContain("T4");
  const repo = (await feed(file, ["search", "左栏 感叹号", "--repo", "roubao"])).out.trim().split("\n");
  expect(repo).toHaveLength(1);
  expect(repo[0].startsWith("T3 ")).toBe(true);
  expect((await feed(file, ["search", "左栏 感叹号", "--limit", "1"])).out.trim().split("\n")).toHaveLength(1);
  const json = JSON.parse((await feed(file, ["search", "88a9a9a", "--json"])).out);
  expect(json[0].thread).toBe("T2");
  expect(typeof json[0].score).toBe("number");
  expect((await feed(file, ["search", "zzzz无此词"])).out).toContain("no hits");
  expect((await feed(file, ["search"])).code).toBe(2);
  expect((await feed(file, ["search", "x", "--limit", "0"])).code).toBe(2);
});
