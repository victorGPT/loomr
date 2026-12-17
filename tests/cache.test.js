// cli/cache.js: keys over real git trees, receipts in a temp folder, and which changes commute.
import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_CLOSURES, areClosuresDisjoint, closureKey, readActionCache, touchedClosures, writeActionCache } from "../cli/cache.js";

const temp = () => mkdtempSync(join(tmpdir(), "cache-"));
function repo(files) {
  const dir = temp();
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const commit = (edits) => { for (const [p, text] of Object.entries(edits)) { const at = join(dir, p); if (text === null) rmSync(at); else { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); } } git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "c"); return git("rev-parse", "HEAD"); };
  git("init", "-q", "-b", "main");
  commit(files);
  return { dir, git, commit };
}
const FILES = { "web/src/app.js": "let a = 1;\n", "web/index.html": "<p>\n", "webby.js": "1\n", "cli/feed.js": "f\n", "cli/kernel.js": "k\n", "package.json": "{}\n", "docs/a.md": "a\n" };

// --- closureKey ----------------------------------------------------------------------------------------------------------------
test("closureKey: one tree has one key, in any commit, checkout or working tree", async () => {
  const r = repo(FILES), key = (o = {}) => closureKey({ repoDir: r.dir, patterns: DEFAULT_CLOSURES.web, extra: ["1.3.0"], ...o }), first = await key();
  expect(first).toMatch(/^[0-9a-f]{64}$/);
  expect(await key()).toBe(first);
  r.commit({}); // another commit, the same tree
  expect(await key()).toBe(first);
  expect(await closureKey({ repoDir: repo(FILES).dir, patterns: DEFAULT_CLOSURES.web, extra: ["1.3.0"] })).toBe(first);
  expect(await key({ repoDir: join(r.dir, "web") })).toBe(first); // from a subfolder, still the whole tree
  writeFileSync(join(r.dir, "web/index.html"), "<b>\n"); // the key is about ref, not about what is checked out
  expect(await key()).toBe(first);
});

test("closureKey: one byte, a new, gone, renamed or executable file inside the closure changes it; a change outside does not", async () => {
  const r = repo(FILES), base = r.git("rev-parse", "HEAD"), key = (ref = "HEAD") => closureKey({ repoDir: r.dir, ref, patterns: DEFAULT_CLOSURES.web }), seen = new Set([await key()]);
  for (const edits of [{ "web/src/app.js": "let a = 2;\n" }, { "cli/feed.js": "g\n" }, { "package.json": "{} \n" }, { "web/new \u00e9.js": "" }, { "web/index.html": null }, { "web/src/app.js": null, "web/src/main.js": "let a = 2;\n" }]) {
    r.commit(edits);
    const now = await key();
    expect([edits, seen.has(now)]).toEqual([edits, false]);
    seen.add(now);
  }
  chmodSync(join(r.dir, "web/src/main.js"), 0o755); r.commit({});
  const last = await key();
  expect(seen.has(last)).toBe(false);
  r.commit({ "cli/kernel.js": "K\n", "webby.js": "2\n", "docs/a.md": null });
  expect(await key()).toBe(last);
  expect(seen.has(await key(base))).toBe(true); // the old commit still has its old key
});

test("closureKey: extra inputs count, their order and their borders too", async () => {
  const r = repo(FILES), key = (...extra) => closureKey({ repoDir: r.dir, patterns: ["web/"], extra });
  const keys = await Promise.all([key(), key("1.3.0"), key("1.3.1"), key("a", "b"), key("b", "a"), key("ab"), key("")]);
  expect(new Set(keys).size).toBe(keys.length);
});

test("closureKey: no key for a ref git cannot list, or for a closure that covers no file", async () => {
  const r = repo(FILES);
  await expect(closureKey({ repoDir: r.dir, ref: "nope", patterns: ["web/"] })).rejects.toThrow("cannot list nope");
  await expect(closureKey({ repoDir: r.dir, ref: "--name-only", patterns: ["web/"] })).rejects.toThrow("cannot list --name-only");
  await expect(closureKey({ repoDir: temp(), patterns: ["web/"] })).rejects.toThrow("not a git repository");
  for (const patterns of [["wbe/"], []]) await expect(closureKey({ repoDir: r.dir, patterns })).rejects.toThrow("covers no file");
});

// --- receipts ------------------------------------------------------------------------------------------------------------------
test("the cache hits on the same tree and misses after one byte inside the closure", async () => {
  const r = repo(FILES), at = join(temp(), "deep/cache"), key = () => closureKey({ repoDir: r.dir, patterns: DEFAULT_CLOSURES.web }), k = await key();
  expect(readActionCache(at, "web", k)).toBeNull();
  const receipt = writeActionCache(at, "web", k, { ok: true, ts: "2026-01-01T00:00:00.000Z", summary: "57/57 checks passed" });
  expect(receipt).toEqual({ ok: true, key: k, action: "web", ts: "2026-01-01T00:00:00.000Z", summary: "57/57 checks passed" });
  expect(readdirSync(at)).toEqual(["web-" + k + ".json"]); // no temp file left
  r.commit({ "docs/a.md": "b\n" });
  expect(readActionCache(at, "web", await key())).toEqual(receipt);
  expect(readActionCache(at, "cli", k)).toBeNull();
  r.commit({ "web/index.html": "<q>\n" });
  expect(readActionCache(at, "web", await key())).toBeNull();
});

test("a torn, foreign or failing receipt is a miss, and only a pass is filed", () => {
  const at = temp(), path = join(at, "web-abc.json"), good = { ok: true, key: "abc", action: "web", ts: "t", summary: null };
  for (const bad of ["", '{"ok":tr', "null", "[]", ...[{ ok: false }, { ok: "true" }, { key: "abd" }, { action: "cli" }].map((o) => JSON.stringify({ ...good, ...o }))]) {
    writeFileSync(path, bad);
    expect([bad, readActionCache(at, "web", "abc")]).toEqual([bad, null]);
  }
  expect(writeActionCache(at, "web", "abc", { ok: true })).toMatchObject({ ok: true, summary: null, ts: expect.stringMatching(/^\d{4}-/) });
  expect(readActionCache(at, "web", "abc")).toMatchObject({ ok: true });
  for (const r of [{ ok: false }, {}, null]) expect(() => writeActionCache(at, "web", "red", r)).toThrow("only a passing web is cached");
  expect(readdirSync(at)).toEqual(["web-abc.json"]);
});

test("an action or a key that is no plain file name never leaves the cache folder, and a failed write leaves no temp file", () => {
  const root = temp(), at = join(root, "cache");
  for (const [action, key] of [["../x", "k"], ["a/b", "k"], ["web", "../../k"], ["", "k"], ["web", ""], [".web", "k"]]) {
    expect(() => writeActionCache(at, action, key, { ok: true })).toThrow("not a cache file name");
    expect(() => readActionCache(at, action, key)).toThrow("not a cache file name");
  }
  expect(existsSync(at)).toBe(false);
  mkdirSync(join(at, "web-k.json"), { recursive: true }); // a folder sits where the receipt goes
  expect(() => writeActionCache(at, "web", "k", { ok: true })).toThrow();
  expect(readdirSync(at)).toEqual(["web-k.json"]);
});

// --- orthogonality ---------------------------------------------------------------------------------------------------------------
test("touchedClosures: every closure that reads a file, in declared order", () => {
  for (const [files, names] of [
    [["web/src/app.js"], ["web"]], [["mods/loomr/pure.js"], ["mods"]], [["cli/kernel.js"], ["cli"]], [["scripts/bench.js"], ["cli"]], [["tests/loomr/a.test.mjs"], ["mods", "cli"]],
    [["cli/serve.js"], ["web", "cli"]], [["mods/spec01-panel/panel.js"], ["web", "mods", "cli"]], [["cli/feed.js"], ["web", "mods", "cli"]], [["package.json"], ["web", "mods", "cli"]], [[".loomr/contract.json"], ["web", "mods", "cli"]],
    [["web/a.js", "cli/kernel.js"], ["web", "cli"]], [["README.md", "webby.js", "web.js"], []], [[], []],
  ]) expect([files, touchedClosures(files)]).toEqual([files, names]);
});

test("touchedClosures: a custom closure takes paths, folders with or without a slash, and globs", () => {
  const of = (pattern, ...files) => files.map((f) => touchedClosures([f], { x: [pattern] }).length);
  expect(of("src", "src/a.js", "src", "srcs/a.js")).toEqual([1, 1, 0]);
  expect(of("./src/", "src/a.js", "lib/src/a.js")).toEqual([1, 0]);
  expect(of("*", "a", "a/.b/c")).toEqual([1, 1]);
  expect(of("src/*.js", "src/a.js", "src/.a.js", "src/b/a.js")).toEqual([1, 1, 0]);
  expect(of("src/**/*.js", "src/a.js", "src/b/c/a.js", "src/a.ts")).toEqual([1, 1, 0]);
  expect(of("apps/*/", "apps/x/y/z.js", "apps/x")).toEqual([1, 0]);
  expect(of("app/[id]/*", "app/[id]/page.js", "app/i/page.js")).toEqual([1, 0]); // a bracket is a character of the path
});

test("areClosuresDisjoint: strictly orthogonal edits commute, in either order", () => {
  const both = (a, b, closures) => { const r = areClosuresDisjoint(a, b, closures); expect([a, b, areClosuresDisjoint(b, a, closures)]).toEqual([a, b, r]); return r; };
  expect(both(["web/src/app.js"], ["mods/loomr/pure.js"])).toBe(true);
  expect(both(["web/src/app.js", "web/index.html"], ["cli/kernel.js", "tests/kernel.test.js"])).toBe(true);
  expect(both(["mods/loomr/pure.js"], ["cli/kernel.js"])).toBe(true);
  for (const [a, b] of [
    [["web/a.js"], ["web/a.js"]], [["web/a.js"], ["web/b.js"]], // one file; one closure
    [["mods/spec01-panel/panel.js"], ["web/a.js"]], [["mods/spec01-panel/panel.js"], ["mods/loomr/pure.js"]], [["mods/spec01-panel/panel.js"], ["cli/kernel.js"]],
    [["cli/feed.js"], ["web/a.js"]], [["cli/feed.js"], ["mods/loomr/pure.js"]], [["cli/feed.js"], ["cli/kernel.js"]],
    [["cli/serve.js"], ["web/a.js"]], [["tests/loomr/a.test.mjs"], ["cli/kernel.js"]], [["package.json"], ["web/a.js"]], [["web/a.js", "cli/feed.js"], ["mods/loomr/pure.js"]],
  ]) expect([a, b, both(a, b)]).toEqual([a, b, false]);
  const own = { api: ["api/", "shared/"], ui: ["ui/", "shared/"] };
  expect([both(["api/a.go"], ["ui/b.ts"], own), both(["shared/s.ts"], ["ui/b.ts"], own), both(["web/a.js"], ["cli/kernel.js"], own)]).toEqual([true, false, false]);
});

test("areClosuresDisjoint: a file no closure reads, or a change with no known files, is never disjoint", () => {
  for (const unknown of [["install.sh"], ["web/a.js", "install.sh"], [], undefined, null]) for (const pair of [[unknown, ["cli/kernel.js"]], [["cli/kernel.js"], unknown], [unknown, unknown]]) expect([pair, areClosuresDisjoint(...pair)]).toEqual([pair, false]);
});
