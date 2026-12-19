import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, ".."), SCOPE = join(import.meta.dir, "tmpdir.js");
const LEAK = (name) => `import { expect, test } from "bun:test"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
test("${name}", () => { expect(tmpdir()).toMatch(/loomr-test-\\d+-/); const d = mkdtempSync(join(tmpdir(), "${name}-")); writeFileSync(join(d, "f"), "x"); if (process.env.KILL) process.kill(process.pid, "SIGKILL"); });`;
// A bun test run of test files that make temp dirs and never remove them, under an outer TMPDIR of its own.
const fixture = (names) => {
  const dir = mkdtempSync(join(tmpdir(), "scope-")), base = join(dir, "tmp"), files = names.map((n) => `${n}.test.js`);
  mkdirSync(base);
  names.forEach((n) => writeFileSync(join(dir, `${n}.test.js`), LEAK(n)));
  const run = (args = [], env = {}) => Bun.spawnSync([process.execPath, "test", "--preload", SCOPE, ...args, ...files], { cwd: dir, env: { ...process.env, TMPDIR: base, ...env }, stdout: "pipe", stderr: "pipe" });
  return { base, run, done: () => rmSync(dir, { recursive: true, force: true }) };
};

test("bun test loads the TMPDIR scope before anything else", () => {
  expect(readFileSync(join(ROOT, "bunfig.toml"), "utf8")).toMatch(/preload = \["\.\/tests\/tmpdir\.js"/);
});

for (const [how, args] of [["one file", null], ["several files in one process", []], ["--parallel, a fresh scope per file", ["--parallel=2"]]])
  test(`what a run leaves in its TMPDIR is gone when it ends: ${how}`, () => {
    const f = fixture(args ? ["uninstall", "lead", "self"] : ["uninstall"]), r = f.run(args ?? []);
    expect([r.exitCode, r.stderr.toString()]).toEqual([0, expect.stringContaining(" 0 fail")]);
    expect(readdirSync(f.base)).toEqual([]);
    f.done();
  });

test("a run killed by SIGKILL cannot clean up; the next run removes its dir by the dead pid and leaves a live run's alone", () => {
  const f = fixture(["self"]);
  expect(f.run([], { KILL: "1" }).signalCode).toBe("SIGKILL");
  expect(readdirSync(f.base)).toEqual([expect.stringMatching(/^loomr-test-\d+-/)]);
  const live = `loomr-test-${process.pid}-live`;
  mkdirSync(join(f.base, live));
  expect(f.run().exitCode).toBe(0);
  expect(readdirSync(f.base)).toEqual([live]);
  f.done();
});
