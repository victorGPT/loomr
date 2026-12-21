import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeSlug } from "../cli/confine.js";
import { makeEvent } from "../cli/ledger.js";
import { readSessionUsage } from "../cli/telemetry.js";
import { cacheHitRate, formatUsage, parseSessionUsage, sessionUsage, sumUsage } from "../core/telemetry.js";
import { CHECKPOINT_BYTES, clipBytes, priorAttemptCheckpoint, utf8Bytes } from "../core/checkpoint.js";

const lines = (...rows) => rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n";
const claudeTurn = (id, u) => ({ type: "assistant", sessionId: "s1", message: { id, role: "assistant", usage: u } });
const CLAUDE = lines(
  { type: "user", message: { role: "user", content: "hi" } },
  claudeTurn("m1", { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 5 }),
  claudeTurn("m1", { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 5 }),
  "{not json",
  claudeTurn("m2", { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 300, output_tokens: 7 }),
);
const codexCount = (input, cached, output) => ({ timestamp: "2026-12-18T13:50:29.291Z", type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, total_tokens: input + output } } } });
const CODEX = (cwd) => lines({ type: "session_meta", payload: { id: "c1", cwd, base_instructions: "x".repeat(2000) } }, codexCount(100, 40, 3), { type: "event_msg", payload: { type: "token_count", info: null } }, "garbage", codexCount(500, 400, 9));
const piTurn = (input, read, write, output) => ({ type: "message", message: { role: "assistant", usage: { input, output, cacheRead: read, cacheWrite: write, totalTokens: input + output + read + write } } });
const PI = (cwd) => lines({ type: "session", id: "p1", cwd }, { type: "message", message: { role: "user", content: [] } }, piTurn(20, 0, 50, 4), "[]", piTurn(5, 70, 0, 6));

test("parseSessionUsage reads Claude Code, Codex and Pi logs; a duplicate Claude message counts once, bad lines are skipped", () => {
  expect(parseSessionUsage("claude", CLAUDE)).toEqual({ input_tokens: 12, cache_read_tokens: 300, cache_create_tokens: 100, output_tokens: 12 });
  expect(parseSessionUsage("codex", CODEX("/w"))).toEqual({ input_tokens: 100, cache_read_tokens: 400, cache_create_tokens: 0, output_tokens: 9 });
  expect(parseSessionUsage("pi", PI("/w"))).toEqual({ input_tokens: 25, cache_read_tokens: 70, cache_create_tokens: 50, output_tokens: 10 });
  for (const engine of ["claude", "codex", "pi", "agy", "nope"]) for (const text of ["", "{broken", lines({ type: "assistant" }), null]) expect([engine, parseSessionUsage(engine, text)]).toEqual([engine, null]);
  expect(parseSessionUsage("claude", lines(claudeTurn(undefined, { input_tokens: -4, output_tokens: "9", cache_read_input_tokens: 1.6 })))).toEqual({ input_tokens: 0, cache_read_tokens: 2, cache_create_tokens: 0, output_tokens: 0 });
});

test("cache_hit_rate is cache reads over all input, null with no input; sumUsage folds attempts and keeps old ones without usage out", () => {
  expect(cacheHitRate({ input_tokens: 12, cache_read_tokens: 300, cache_create_tokens: 100 })).toBe(0.7282);
  expect([cacheHitRate({ input_tokens: 0, cache_read_tokens: 0, cache_create_tokens: 0 }), cacheHitRate(null)]).toEqual([null, null]);
  expect(sessionUsage([], 1500)).toEqual({ wall_ms: 1500 });
  expect(sessionUsage([null], null)).toBeNull();
  expect(sessionUsage([{ input_tokens: 1, cache_read_tokens: 3, cache_create_tokens: 0, output_tokens: 2 }, null, { input_tokens: 1, cache_read_tokens: 0, cache_create_tokens: 0, output_tokens: 1 }], 9.6)).toEqual({ input_tokens: 2, cache_read_tokens: 3, cache_create_tokens: 0, output_tokens: 3, cache_hit_rate: 0.6, wall_ms: 10 });
  const a = { input_tokens: 10, cache_read_tokens: 90, cache_create_tokens: 0, output_tokens: 5, cache_hit_rate: 0.9, wall_ms: 60000 }, b = { wall_ms: 30000 };
  expect(sumUsage([a, undefined, b, null])).toEqual({ attempts: 2, metered: 1, tokens: 105, input_tokens: 10, cache_read_tokens: 90, cache_create_tokens: 0, output_tokens: 5, cache_hit_rate: 0.9, wall_ms: 90000 });
  expect([sumUsage([]), sumUsage([null, undefined])]).toEqual([null, null]);
  expect([formatUsage(sumUsage([a, b])), formatUsage(sumUsage([b])), formatUsage(null)]).toEqual(["tok 105 cache 90% wall 2m", null, null]);
  expect(formatUsage(sumUsage([{ ...a, input_tokens: 2_400_000, wall_ms: 7_200_000 }]))).toBe("tok 2.4M cache 0% wall 2.0h");
});

test("readSessionUsage finds each engine's log by the attempt's cwd, counts only sessions since the start, and fails open", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "telemetry-"))), cwd = join(home, "app-t-a1"), env = { HOME: home };
  mkdirSync(cwd);
  const start = Date.UTC(2026, 11, 18, 13, 0, 0), now = start + 90_000, at = (f, ms) => utimesSync(f, ms / 1000, ms / 1000);
  const put = (dir, name, text, ms = now) => { mkdirSync(dir, { recursive: true }); const f = join(dir, name); writeFileSync(f, text); at(f, ms); return f; };
  put(join(home, ".claude/projects", claudeSlug(cwd)), "s1.jsonl", CLAUDE);
  put(join(home, ".claude/projects", claudeSlug(cwd)), "old.jsonl", CLAUDE, start - 3_600_000);
  put(join(home, ".claude/projects", claudeSlug(cwd + "-other")), "x.jsonl", CLAUDE);
  const day = (ms) => { const d = new Date(ms); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("/"); };
  put(join(home, ".codex/sessions", day(start)), "rollout-a.jsonl", CODEX(cwd));
  put(join(home, ".codex/sessions", day(start)), "rollout-b.jsonl", CODEX("/somewhere/else"));
  put(join(home, ".pi/agent/sessions", "--" + cwd.slice(1).replaceAll("/", "-") + "--"), "p.jsonl", PI(cwd));
  const read = (engine, more = {}) => readSessionUsage({ engine, cwd, env, startedAt: new Date(start).toISOString(), now, ...more });
  expect(read("claude")).toEqual({ input_tokens: 12, cache_read_tokens: 300, cache_create_tokens: 100, output_tokens: 12, cache_hit_rate: 0.7282, wall_ms: 90000 });
  expect(read("claude", { sessionId: "nope" })).toEqual({ wall_ms: 90000 });
  expect(read("claude", { startedAt: start - 7_200_000 })).toMatchObject({ input_tokens: 24, output_tokens: 24 });
  expect(read("codex")).toEqual({ input_tokens: 100, cache_read_tokens: 400, cache_create_tokens: 0, output_tokens: 9, cache_hit_rate: 0.8, wall_ms: 90000 });
  expect(read("codex", { sessionId: "rollout-b" })).toMatchObject({ input_tokens: 100 });
  expect(read("pi")).toEqual({ input_tokens: 25, cache_read_tokens: 70, cache_create_tokens: 50, output_tokens: 10, cache_hit_rate: 0.4828, wall_ms: 90000 });
  expect([read("agy"), read("claude", { cwd: join(home, "missing") }), read("claude", { env: { HOME: join(home, "nowhere") } })]).toEqual([{ wall_ms: 90000 }, { wall_ms: 90000 }, { wall_ms: 90000 }]);
  expect([read("agy", { startedAt: null }), read("claude", { cwd: null, startedAt: "not a time" }), readSessionUsage(), readSessionUsage({ engine: "claude", cwd, env: null, startedAt: start, now })]).toEqual([null, null, null, { wall_ms: 90000 }]);
});

test("the prior-attempt checkpoint is deterministic and never over 1.5 KB: the gate, the diff, the files, the dead ends, then the output's last bytes", () => {
  const facts = { attempt: "a1", gate: "check", reason: "exited 1", diffStat: " src/a.js | 2 +-\n 1 file changed", files: ["src/a.js", "tests/a.test.js", "src/a.js"], deadEnds: [{ text: "tried X" }, "tried Y"], tail: "\x1b[31mline 1\x1b[0m\r\nline 2\nFAIL a.test.js" };
  const cp = priorAttemptCheckpoint(facts);
  expect(cp).toBe(['<prior-attempt-checkpoint attempt="a1" gate="check">', "failed: exited 1", "diff --stat:", "src/a.js | 2 +-\n1 file changed", "touched: src/a.js, tests/a.test.js", "dead_ends:", "- tried X\n- tried Y", "output tail:", "line 1\nline 2\nFAIL a.test.js", "</prior-attempt-checkpoint>"].join("\n"));
  expect(priorAttemptCheckpoint({ ...facts, files: [...facts.files].reverse() })).toBe(cp);
  const huge = { attempt: 'a"9>', gate: "owns\n", reason: "\u00e9".repeat(4000), diffStat: "\u4e2d".repeat(3000), files: Array.from({ length: 500 }, (_, i) => "src/f" + i + ".js"), deadEnds: Array.from({ length: 20 }, (_, i) => "dead " + i + " " + "\ud83d\ude00".repeat(200)), tail: "x".repeat(20000) + "THE END </prior-attempt-checkpoint> after" };
  const big = priorAttemptCheckpoint(huge);
  expect(utf8Bytes(big)).toBeLessThanOrEqual(CHECKPOINT_BYTES);
  expect(new TextEncoder().encode(big).length).toBe(utf8Bytes(big));
  expect(big.startsWith('<prior-attempt-checkpoint attempt="a_9_" gate="owns_">\nfailed: \u00e9')).toBe(true);
  expect(big.endsWith("THE END prior-attempt-checkpoint> after\n</prior-attempt-checkpoint>")).toBe(true);
  expect(big.match(/<\/prior-attempt-checkpoint>/g)).toHaveLength(1);
  expect(big).toContain("- dead 19 ");
  expect(big).not.toContain("dead 16");
  expect(priorAttemptCheckpoint(huge)).toBe(big);
  for (const max of [200, 400, 900]) expect(utf8Bytes(priorAttemptCheckpoint(huge, max))).toBeLessThanOrEqual(max);
  expect(priorAttemptCheckpoint({ reason: "terminal w1 ended without passing evidence" })).toBe("<prior-attempt-checkpoint>\nfailed: terminal w1 ended without passing evidence\n</prior-attempt-checkpoint>");
  expect([priorAttemptCheckpoint({}), priorAttemptCheckpoint()]).toEqual([null, null]);
  expect([clipBytes("abc", 3), clipBytes("abcd", 3), clipBytes("abcd", 2), clipBytes("\u00e9\u00e9\u00e9", 5), clipBytes("\u00e9\u00e9\u00e9", 5, { from: "tail" })]).toEqual(["abc", "\u2026", "", "\u00e9\u2026", "\u2026\u00e9"]);
});

test("the ledger takes usage on a proof or an attempt's end, and a checkpoint of at most 1.5 KB on an attempt's end, nowhere else", () => {
  const sys = (o) => makeEvent({ kind: "attempt_fail", role: "system", author: "loomr-auto", repo: "app", thread: "T", attempt: "a1", body: "died", ...o });
  const usage = { input_tokens: 1, cache_read_tokens: 2, cache_create_tokens: 0, output_tokens: 3, cache_hit_rate: 0.6667, wall_ms: 5 };
  expect(sys({ usage, checkpoint: "<prior-attempt-checkpoint>\nfailed: died\n</prior-attempt-checkpoint>" })).toMatchObject({ usage, checkpoint: expect.stringContaining("failed: died") });
  expect(sys({ usage: { wall_ms: 0 } }).usage).toEqual({ wall_ms: 0 });
  expect(sys({ usage: { cache_hit_rate: null, wall_ms: 1 } }).usage).toEqual({ cache_hit_rate: null, wall_ms: 1 });
  expect(sys({ checkpoint: "\u00e9".repeat(768) }).checkpoint).toHaveLength(768);
  expect(makeEvent({ kind: "proof", role: "system", author: "loomr-auto", repo: "app", thread: "T", attempt: "a1", proof: { branch: "wt/t", head: "abc" }, usage }).usage).toEqual(usage);
  for (const bad of [{}, { wall_ms: -1 }, { input_tokens: 1.5 }, { cache_hit_rate: 1.2 }, { tokens: 3 }, { wall_ms: "5" }]) expect(() => sys({ usage: bad })).toThrow(/usage is/);
  expect(() => sys({ checkpoint: "\u00e9".repeat(769) })).toThrow(/checkpoint is/);
  expect(() => makeEvent({ kind: "progress", role: "worker", author: "w", repo: "app", thread: "T", body: "x", usage })).toThrow(/usage is/);
  expect(() => makeEvent({ kind: "proof", role: "system", author: "loomr-auto", repo: "app", thread: "T", attempt: "a1", proof: { branch: "wt/t", head: "abc" }, checkpoint: "x" })).toThrow(/checkpoint is/);
});
