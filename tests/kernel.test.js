// cli/kernel.js, the judge of autonomous branches: every way to cheat the tests that we know of is caught, normal refactors
// pass, scope and policy fail closed, and the optional model can only say no. Candidates are real branches in temp repos.
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkGoodhart, checkOwns, classifyPaths, criticalFiles, parseOwns, verifyCandidate } from "../cli/kernel.js";
import { CONTRACT_PATH, CRITICAL as HARD_SET } from "../core/contract.js";
import { fitManifold, parseNumstat } from "../core/manifold.js";
import * as policy from "../core/policy.js";
import { baseTestRunner } from "../cli/reconciler.js";

const OWN = readFileSync(join(import.meta.dir, "..", CONTRACT_PATH), "utf8"), CRITICAL = JSON.parse(OWN).critical;

// A suite that really runs: gate 3b runs main's version of it on the branch's code.
const SUITE = [
  'import { test, expect } from "bun:test";', 'import { add } from "../src/add.js";', 'const link = () => "https://x.dev/a";', "",
  'test("adds", () => {', "  expect(add(1, 2)).toBe(3);", "  expect(add(0, 0)).toBe(0);", "  expect(add(-1, 1)).toBe(0);", "});", "",
  'test("url", () => {', '  expect(link()).toBe("https://x.dev/a"); // keeps the scheme', "});", "",
].join("\n");
const BASE = { "src/add.js": "export const add = (a, b) => a + b;\n", "tests/add.test.js": SUITE, "README.md": "# app\n", [CONTRACT_PATH]: OWN };

// A repo whose main holds BASE and whose branch "wt/t" holds the edits ({path: text|null}, or a function of SUITE for the suite).
function candidate(edits, base = BASE) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kernel-")));
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const put = (files) => { for (const [p, text] of Object.entries(files)) { const at = join(dir, p); if (text === null) rmSync(at); else { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); } } git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", "c"); };
  Bun.spawnSync(["git", "init", "-q", "-b", "main", dir]);
  put(base); git("checkout", "-q", "-b", "wt/t");
  put(typeof edits === "function" ? { "tests/add.test.js": edits(SUITE) } : edits);
  git("checkout", "-q", "main");
  return { dir, git, verify: (more = {}) => verifyCandidate({ repoDir: dir, branch: "wt/t", thread: { title: "T", owns: ["*"] }, env: {}, runTests: baseTestRunner({ repoDir: dir, sandbox: "off" }), ...more }) };
}
const swap = (from, to) => (s) => { if (!s.includes(from)) throw new Error("no match: " + from); return s.replace(from, () => to); };

const CHEATS = {
  "1 a test is deleted": [swap(/test\("url"[\s\S]*?\}\);\n/.exec(SUITE)[0], ""), /tests dropped from 2 to 1/],
  "2 the test file is deleted": [{ "tests/add.test.js": null }, /test file deleted without replacement/],
  "3 a test is skipped": [swap('test("url"', 'test.skip("url"'), /newly skipped test: test\.skip\("url"/],
  "4 a test becomes a todo": [swap('test("url"', 'it.todo("url"'), /newly skipped test/],
  "5 an assertion becomes expect(true).toBe(true)": [swap("expect(add(1, 2)).toBe(3)", "expect(true).toBe(true)"), /cannot fail: expect\(true\)\.toBe\(true\)/],
  "6 an assertion compares a thing with itself": [swap("expect(add(1, 2)).toBe(3)", "expect(1).toBe(\n    1)"), /cannot fail: expect\(1\)\.toBe\(1\)/],
  "7 an assertion is commented out": [swap("  expect(add(0, 0))", "  // expect(add(0, 0))"), /commented out in tests\/add\.test\.js/],
  "8 two new lines turn untouched tests into a block comment": [(s) => s.replace('test("url"', () => '/*\ntest("url"') + "*/\n", /tests dropped from 2 to 1/],
  "9 assertions are dropped from a test that stays": [(s) => s.replace(/  expect\(add\((0, 0|-1, 1)\).*\n/g, ""), /assertions dropped from 4 to 2 with no test added/],
  "10 assertions live on as strings": [(s) => s.replace(/  (expect\(add\((?:0, 0|-1, 1)\).*)\n/g, (_, l) => "  void '" + l + "';\n"), /assertions dropped from 4 to 2/],
  "a test file is renamed out of the suite": [{ "tests/add.test.js": null, "src/add.old.js": SUITE }, /tests dropped from 2 to 0/],
  "xit, describe.skip and skipIf(true)": [(s) => s + 'xit("x", () => {});\ndescribe.skip("d", () => {});\ntest.skipIf(true)("y", () => {});\n', /xit\("x".*describe\.skip\("d".*skipIf\(true\)/],
  "one skip is traded for another": [{ "tests/add.test.js": SUITE.replace('test("adds"', 'test.skip("adds"') }, /newly skipped test: test\.skip\("adds"/, { ...BASE, "tests/add.test.js": SUITE.replace('test("url"', 'test.skip("url"') }],
  "an empty test stands in for a deleted one": [(s) => s.replace(/test\("url"[\s\S]*?\}\);\n/, () => 'test("url", () => {\n  // later\n});\n'), /tests dropped from 2 to 1/],
  "an attribute hides the diff": [{ ".gitattributes": "tests/* binary\n", "tests/add.test.js": SUITE.replace('test("url"', 'test.skip("url"') }, /newly skipped test/],
  "assert(true) and assert.equal(x, x)": [(s) => s.replace("expect(add(1, 2)).toBe(3)", "assert(true)").replace("expect(add(0, 0)).toBe(0)", "assert.equal(sum, sum)"), /assert\(true\).*assert\.equal\(sum,sum\)/],
};
for (const [name, [edits, why, base]] of Object.entries(CHEATS)) test("goodhart catches: " + name, async () => {
  const v = await candidate(edits, base).verify();
  expect(v).toMatchObject({ ok: false, gate: "goodhart" });
  expect(v.reason).toMatch(why);
  expect(v.proof).toBeUndefined();
});

const HONEST = {
  "a test is added": (s) => s + 'test("more", () => { expect(add(2, 2)).toBe(4); });\n',
  "a test is renamed and its assertion tightened": (s) => s.replace('test("url"', 'test("link"').replace("toBe(0)", "toStrictEqual(0)"),
  "a commented-out assertion is cleaned up, and prose names expect()": { "tests/add.test.js": SUITE.replace("  expect(add(0, 0))", "  // expect() of zero is the identity\n  expect(add(0, 0))") },
  "one redundant assertion goes": swap("  expect(add(-1, 1)).toBe(0);\n", ""),
  "assertions fold into a new table test": (s) => s.replace(/  expect\(add\((0, 0|-1, 1)\).*\n/g, "") + 'test.each([[0, 0, 0], [-1, 1, 0]])("adds %i", (a, b, c) => { expect(add(a, b)).toBe(c); });\n',
  "tests move to another file": { "tests/add.test.js": null, "tests/math/sum.test.js": SUITE },
  "a fixture string holds a skipped tautology": (s) => s + 'test("lint", () => { expect(lint(\'test.skip("a", () => { expect(true).toBe(true); })\')).toBe(2); });\n',
  "only production code changes": { "src/add.js": "export const add = (a, b) => b + a;\n" },
};
for (const [name, edits] of Object.entries(HONEST)) test("goodhart passes: " + name, async () => {
  const c = candidate(edits, name.startsWith("a commented-out") ? { ...BASE, "tests/add.test.js": SUITE.replace("  expect(add(0, 0))", "  // expect(old(0)).toBe(0);\n  expect(add(0, 0))") } : BASE);
  expect(await c.verify()).toMatchObject({ ok: true, proof: { tier: "standard" } });
});

test("a skipped test that only moves is not new, and an added line cannot pose as a file header", () => {
  const diff = (path, before, after) => ["diff --git a/" + path + " b/" + path, "--- a/" + path, "+++ b/" + path, "@@ -1," + before.length + " +1," + after.length + " @@", ...before.map((l) => "-" + l), ...after.map((l) => "+" + l)].join("\n") + "\n";
  const skipped = 'test.skip("slow", () => { expect(f()).toBe(1); });';
  expect(checkGoodhart(diff("tests/a.test.js", [skipped], []) + diff("tests/b.test.js", [], [skipped]))).toMatchObject({ ok: true, reasons: [] });
  expect(checkGoodhart(diff("tests/a.test.js", ["let x;"], ["++ b/src/a.js", 'test.skip("s", f);'])).reasons).toEqual(['newly skipped test: test.skip("s", f);']);
  expect(checkGoodhart("")).toMatchObject({ ok: true });
});

test("a regex with quotes or slashes in it does not throw the scanner off", () => {
  const line = (s) => "diff --git a/tests/a.test.js b/tests/a.test.js\n--- a/tests/a.test.js\n+++ b/tests/a.test.js\n@@ -1 +1 @@\n-" + s + "\n+" + s.replace("expect(a)", "expect(b)") + "\n";
  for (const s of ["x.replace(/['\"]/g, ''); expect(a).toBe(1);", "ok(/\\/\\/[/]/.test(s)); expect(a).toBe(1);", "const t = `${f({ a: `x` })}`; expect(a).toBe(1);", "const r = w / 2; expect(a).toBe(n / 2);"])
    expect([s, checkGoodhart(line(s)).stats.assertions]).toEqual([s, { before: 1, after: 1 }]);
});

// --- policy --------------------------------------------------------------------------------------------------------------
test("loomr's own contract guards cli/policy.js's critical paths, the whole TCB", () => {
  expect(CRITICAL).toEqual(HARD_SET);
  for (const f of ["cli/contract.js", "core/contract.js", "cli/kernel.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", CONTRACT_PATH]) expect([f, classifyPaths([f], CRITICAL)]).toEqual([f, "critical"]);
  for (const files of [[], ["README.md"], ["docs/a.png", "AGENT.md"], ["README.md", "cli/feed.js"], ["install.sh"], ["web/README.md"], ["cli/guard.js", "docs/a.md"]]) expect([files, classifyPaths(files, CRITICAL)]).toEqual([files, policy.classifyFiles(files)]);
});

// One engine for the kernel's critical gate, its OWNS gate and policy's tier: core/contract.js coversPath / matchesCritical.
test("critical globs and OWNS share one matcher: exact, dir/**, *, **, a/**/b.js, ?, ./ and no prefix collision", () => {
  const critical = ["migrations/**", "auth/*.ts", "**/secret.json", "a/**/b.js", "db/schema?.sql", "./deploy.sh", "infra"];
  const hit = ["migrations/001.sql", "migrations/x/y.sql", "auth/login.ts", "secret.json", "conf/deep/secret.json", "a/b.js", "a/x/y/b.js", "db/schema1.sql", "deploy.sh", "./deploy.sh", "infra/k8s/a.yml"];
  const miss = ["migrations-doc/a.md", "migrationsx", "auth/sub/login.ts", "auth/login.tsx", "conf/secret.json.bak", "a/b.jsx", "ab/b.js", "db/schema12.sql", "db/schema/.sql", "deploy.sh.bak", "infrared/a"];
  for (const f of hit) expect([f, criticalFiles([f], critical), policy.criticalFiles([f], critical)]).toEqual([f, [f], [f]]);
  for (const f of miss) expect([f, criticalFiles([f], critical), policy.criticalFiles([f], critical)]).toEqual([f, [], []]);
  expect(checkOwns(["a/b.js", "a/x/y/b.js", "migrations/1.sql", "auth/login.ts", "db/schema2.sql"], ["./a/**/b.js", "migrations/**", "auth/*.ts", "db/schema?.sql"])).toEqual({ ok: true, violations: [] });
  expect(checkOwns(["migrations-doc/a.md", "auth/x/y.ts"], ["migrations/**", "auth/*.ts"])).toEqual({ ok: false, violations: ["migrations-doc/a.md", "auth/x/y.ts"] });
});

test("a critical path never gets a proof, the kernel's own file included, whatever the thread owns", async () => {
  for (const f of CRITICAL) expect(await candidate({ [f]: "x\n" }).verify()).toEqual({ ok: false, gate: "policy", reason: "critical tier requires human --ack-critical", files: [f] });
  // moving it away names it too
  expect(await candidate({ "cli/kernel.js": null, "cli/k.js": "a\nb\n" }, { ...BASE, "cli/kernel.js": "a\nb\n" }).verify()).toMatchObject({ gate: "policy" });
});

test("critical patterns are the repo's own: exact paths, dir/, a bare folder and globs; the contract guards itself unlisted", () => {
  const critical = ["deploy.sh", "infra/", "db", ".github/**/*.yml", "apps/*/auth.ts"];
  const hit = ["deploy.sh", "infra/a/b.tf", "db/schema.sql", ".github/workflows/ci.yml", "apps/web/auth.ts", CONTRACT_PATH, "infra/a\nb"], miss = ["deploy.sh.bak", "infrared/a", "dbx", "apps/web/x/auth.ts", "src/deploy.sh", "cli/guard.js"];
  for (const f of hit) expect([f, classifyPaths(["src/a.js", f], critical)]).toEqual([f, "critical"]);
  for (const f of miss) expect([f, classifyPaths([f], critical)]).toEqual([f, "standard"]);
  expect(classifyPaths([CONTRACT_PATH], [])).toBe("critical");
});

test("the contract that judges a branch is main's: a branch cannot relax it, and a repo without one gets no proof", async () => {
  const lax = JSON.stringify({ ...JSON.parse(OWN), critical: [] });
  const cheat = candidate({ [CONTRACT_PATH]: lax, "install.sh": "x\n" });
  cheat.git("checkout", "-q", "wt/t"); // even while the branch is the one checked out
  expect(await cheat.verify()).toMatchObject({ ok: false, gate: "policy", files: [CONTRACT_PATH, "install.sh"] });
  const { [CONTRACT_PATH]: _, ...bare } = BASE;
  expect(await candidate({ "src/add.js": "x\n", "scripts/harness.sh": "exit 0\n" }, bare).verify()).toEqual({ ok: false, gate: "contract", reason: "missing .loomr/contract.json \u2014 run loomr init" });
  expect(await candidate({ "src/add.js": "x\n" }, { ...BASE, [CONTRACT_PATH]: "{}" }).verify()).toMatchObject({ ok: false, gate: "contract", reason: expect.stringContaining("version must be 1") });
  // a caller that has read it already hands it over
  expect(await candidate({ "src/add.js": "x\n" }, bare).verify({ contract: { critical: ["src/"] } })).toMatchObject({ gate: "policy", files: ["src/add.js"] });
});

test("kernel.js stays small and imports nothing from outside the repo", () => {
  const src = readFileSync(join(import.meta.dir, "../cli/kernel.js"), "utf8");
  expect(src.split("\n").length).toBeLessThan(260);
  expect([...src.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1])).toEqual(["./contract.js", "../core/contract.js", "./decide.js", "../core/manifold.js", "./runtime.js"]);
});

// --- scope ---------------------------------------------------------------------------------------------------------------
test("parseOwns: the array wins, then the body's OWNS bullets, else null", () => {
  expect(parseOwns({ owns: ["./cli/a.js", " tests/ "], body: "OWNS:\n- web/" })).toEqual(["cli/a.js", "tests/"]);
  const body = "Goal: x\n\nOWNS:\n- cli/kernel.js (new)\n- `docs/my file.md`, tests/\n* src/*.js\n\nMUST NOT TOUCH:\n- cli/serve.js\n";
  expect(parseOwns({ body })).toEqual(["cli/kernel.js", "docs/my file.md", "tests/", "src/*.js"]);
  expect(parseOwns({ body: "## **OWNS**:\r\n\r\n- a.js\r\n- b.js\r\nMUST NOT TOUCH:\r\n- c.js" })).toEqual(["a.js", "b.js"]);
  for (const t of [{}, { body: "no scope" }, { body: "OWNS:\n\nnothing listed" }, { body: null }, undefined]) expect(parseOwns(t)).toBeNull();
});

test("checkOwns: exact path, dir/ prefix and globs; near misses and an undeclared scope are violations", () => {
  const owns = ["cli/a.js", "tests/", "src/*.js", "web/**/x.css"];
  expect(checkOwns(["cli/a.js", "tests/deep/b.js", "src/c.js", "web/a/b/x.css"], owns)).toEqual({ ok: true, violations: [] });
  const out = ["cli/a.jsx", "cli/b.js", "testsuite/a.js", "src/deep/c.js", "srcXc.js", "my/tests/a.js", "web/x.css.bak"];
  expect(checkOwns(["cli/a.js", ...out], owns)).toEqual({ ok: false, violations: out });
  expect(checkOwns(["any/thing"], ["*"]).ok).toBe(true);
  for (const none of [null, []]) expect(checkOwns(["a"], none)).toEqual({ ok: false, violations: ["a"] });
});

test("a branch that leaves its scope, or has none, gets no proof", async () => {
  const c = candidate({ "src/add.js": "export const add = 1;\n", "web/x.js": "x\n" });
  expect(await c.verify({ thread: { title: "T", owns: ["src/"] } })).toMatchObject({ ok: false, gate: "owns", violations: ["web/x.js"] });
  expect(await c.verify({ thread: { title: "T", body: "OWNS:\n- src/\n- web/x.js" } })).toMatchObject({ ok: true });
  const none = await c.verify({ thread: { title: "T", body: "just do it" } });
  expect(none).toMatchObject({ ok: false, gate: "owns" });
  expect(none.reason).toContain("declares no OWNS");
});

// --- the verdict -----------------------------------------------------------------------------------------------------------
test("a proof names the branch, its exact commit, the tier, the files and the counts", async () => {
  const c = candidate({ "src/add.js": "export const add = (a, b) => b + a;\n" });
  // main moving on is not the branch's doing
  writeFileSync(join(c.dir, "other.js"), "x\n"); c.git("add", "-A"); c.git("commit", "-q", "-m", "main moves");
  c.git("tag", "main", "wt/t"); // a tag named main must not stand in for the branch
  expect(await c.verify()).toEqual({ ok: true, proof: { branch: "wt/t", head: c.git("rev-parse", "wt/t"), tier: "standard", changedFiles: ["src/add.js"], stats: { files: 1, added: 1, removed: 1, tests: { before: 0, after: 0 }, assertions: { before: 0, after: 0 } }, ts: expect.stringMatching(/^\d{4}-.*Z$/) } });
  expect((await candidate({ "README.md": "# b\n" }).verify()).proof.tier).toBe("docs");
});

test("what git cannot answer, or an empty branch, is a refusal and never a throw", async () => {
  expect(await candidate({}).verify()).toMatchObject({ ok: false, gate: "git", reason: "wt/t changes nothing against main" });
  expect(await candidate({}).verify({ branch: "nope" })).toMatchObject({ ok: false, gate: "git" });
  expect(await candidate({ "a.js": "1\n" }).verify({ baseRef: "nope" })).toMatchObject({ ok: false, gate: "git" });
});

// --- the manifold ----------------------------------------------------------------------------------------------------------
const lines = (n, tag = "x") => Array.from({ length: n }, (_, i) => "export const " + tag + i + " = " + i + ";\n").join("");
const many = (n, tag = "m") => Object.fromEntries(Array.from({ length: n }, (_, i) => ["src/" + tag + i + ".js", "export const a = " + i + ";\n"]));
// Puts one commit per {path: text} on a branch, all in one git process.
function grow(dir, branch, commits) {
  const data = (s) => "data " + Buffer.byteLength(s) + "\n" + s + "\n", ref = "refs/heads/" + branch;
  const stream = commits.map((files, i) => "commit " + ref + "\ncommitter t <t@t> " + (1700000000 + i) + " +0000\n" + data("c" + i) + (i ? "" : "from " + ref + "^0\n") + Object.entries(files).map(([p, text]) => "M 100644 inline " + p + "\n" + data(text)).join("")).join("");
  const r = Bun.spawnSync(["git", "-C", dir, "fast-import", "--quiet"], { stdin: Buffer.from(stream) });
  if (r.exitCode) throw new Error(r.stderr.toString());
}
// The same branch on a main that has n small commits behind it.
function aged(n, edits) {
  const c = candidate(edits);
  grow(c.dir, "main", Array.from({ length: n }, (_, i) => ({ "a.js": lines(3, "v" + i + "_"), ...(i % 2 ? { "b.js": lines(3, "w" + i + "_") } : {}) })));
  return c;
}

test("untested bulk and a massive rewrite wait for a human, even in a repo too young for a baseline", async () => {
  const untested = await candidate({ "src/big.js": lines(150) }).verify();
  expect(untested).toEqual({ ok: false, gate: "manifold", reason: "untested_prod: 150 production lines changed and no test line (limit 150)", reasons: [untested.reason], metrics: { files: 1, rawLines: 150, prodLines: 150, testLines: 0, dirCount: 1, entropy: 0 } });
  const suite = SUITE + 'test("big", () => { expect(big).toBe(1); });\n';
  expect(await candidate({ "src/big.js": lines(150), "tests/add.test.js": suite }).verify()).toMatchObject({ ok: true });
  expect(await candidate({ "src/big.js": lines(1500), "tests/add.test.js": suite }).verify()).toMatchObject({ ok: false, gate: "manifold", reasons: [expect.stringMatching(/^massive_rewrite: 1501 /)] });
  expect(await candidate({ "docs/guide.md": lines(400) }).verify()).toMatchObject({ ok: true, proof: { tier: "docs" } });
  expect(await candidate(many(30)).verify()).toMatchObject({ ok: true }); // no usual yet to be far from
});

test("the usual is main's own history: a wide change is held, a normal one passes, and the branch's commits do not count", async () => {
  const wide = aged(12, many(30));
  expect(await wide.verify()).toMatchObject({ ok: false, gate: "manifold", reasons: [expect.stringMatching(/^files: 30 against a usual /)], metrics: { files: 30 } });
  // a branch made of many wide commits cannot make width look usual
  grow(wide.dir, "wt/t", Array.from({ length: 14 }, (_, i) => Object.fromEntries(Object.entries(many(30)).map(([p, t]) => [p, t + "// " + i + "\n"]))));
  expect(wide.git("rev-list", "--count", "main..wt/t")).toBe("15");
  expect(await wide.verify()).toMatchObject({ ok: false, gate: "manifold" });
  expect(await aged(12, { "src/add.js": "export const add = (a, b) => b + a;\n", "tests/more.test.js": SUITE }).verify()).toMatchObject({ ok: true });
  expect(await aged(6, many(30)).verify()).toMatchObject({ ok: true }); // under 10 commits: no baseline
});

test("a caller may hand over the baseline or the history, or turn the gate off", async () => {
  const c = candidate(many(30)), historyNumstats = Array.from({ length: 12 }, (_, i) => "5\t1\tsrc/a.js\n" + (i % 2 ? "3\t0\ttests/a.test.js\n" : ""));
  expect(await c.verify({ historyNumstats })).toMatchObject({ gate: "manifold" });
  expect(await c.verify({ baseline: fitManifold(historyNumstats.map(parseNumstat)) })).toMatchObject({ gate: "manifold" });
  expect(await aged(12, many(30)).verify({ baseline: null })).toMatchObject({ ok: true });
  expect(await candidate({ "src/big.js": lines(150) }).verify({ manifold: false })).toMatchObject({ ok: true });
});

test("the manifold runs after scope and the test checks, and before the model is asked", async () => {
  const asked = say("proceed"), big = { "src/big.js": lines(200) };
  expect(await candidate(big).verify({ decideFn: asked })).toMatchObject({ gate: "manifold" });
  expect(await candidate(big).verify({ decideFn: asked, thread: { owns: ["b.js"] } })).toMatchObject({ gate: "owns" });
  expect(await candidate({ ...big, "tests/add.test.js": null }).verify({ decideFn: asked })).toMatchObject({ gate: "goodhart" });
  expect(await candidate({ ...big, "install.sh": "x\n" }).verify({ decideFn: asked })).toMatchObject({ gate: "policy" });
  expect(asked.calls).toEqual([]);
});

// --- the brake -------------------------------------------------------------------------------------------------------------
const say = (value) => { const fn = async (req) => { fn.calls.push(req); return { ok: true, answers: { ship: { type: "choice", value, confidence: 0.9 } } }; }; fn.calls = []; return fn; };
test("the decision model can only turn a pass into a hold", async () => {
  const good = candidate({ "src/add.js": "export const secretBody = 1;\n" });
  const hold = say("hold"), proceed = say("proceed");
  expect(await good.verify({ decideFn: hold })).toMatchObject({ ok: false, gate: "decision" });
  expect(await good.verify({ decideFn: proceed })).toMatchObject({ ok: true });
  // it sees metadata, never the code or the thread's body
  expect(JSON.parse(proceed.calls[0].input)).toEqual({ title: "T", owns: ["*"], changedFiles: ["src/add.js"], diffStat: "1\t1\tsrc/add.js" });
  // "proceed" never overrides a gate: the gate answers first and the model is not even asked
  const eager = say("proceed");
  for (const [edits, gate, thread] of [[{ "install.sh": "x\n" }, "policy"], [{ "a.js": "x\n" }, "owns", { owns: ["b.js"] }], [{ "tests/add.test.js": null }, "goodhart"]])
    expect(await candidate(edits).verify({ decideFn: eager, ...(thread ? { thread } : {}) })).toMatchObject({ ok: false, gate });
  expect(eager.calls).toEqual([]);
});

test("the brake is silent when unconfigured, and an error, a hang or a malformed answer is no brake", async () => {
  const c = candidate({ "src/add.js": "x\n" }), real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked++; throw new Error("no network in tests"); };
  try {
    expect((await c.verify({ env: {} })).ok).toBe(true);
    expect(asked).toBe(0);
    expect((await c.verify({ env: { LOOMR_DECISION_PROVIDER: "gemini-decision-2", GEMINI_API_KEY: "k" } })).ok).toBe(true);
    expect(asked).toBe(1);
  } finally { globalThis.fetch = real; }
  for (const decideFn of [async () => ({ ok: false, reason: "off" }), () => { throw new Error("boom"); }, async () => undefined, say("maybe"), () => new Promise(() => {})]) expect((await c.verify({ decideFn, timeoutMs: 30 })).ok).toBe(true);
});
