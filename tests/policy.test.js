import { test, expect } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffOf } from "../cli/policy.js";
import { HIGH_RISK, classifyFiles, criticalFiles, evaluatePolicy, parsePolicyArgs, formatPolicy } from "../core/policy.js";
import { CRITICAL, coversPath, matchesCritical } from "../core/contract.js";

test("classifyFiles: docs only is docs; an empty list is standard, never docs", () => {
  expect(classifyFiles(["README.md", "README.zh-CN.md", "docs/a/b.md", "docs/x.png", "preview.png"])).toBe("docs");
  expect(classifyFiles([])).toBe("standard");
});

test("classifyFiles: each critical file is critical, alone or among docs and code; the guard, the cache, the ledger and the lint tests are standard", () => {
  for (const f of CRITICAL) {
    expect([f, classifyFiles([f])]).toEqual([f, "critical"]);
    expect([f, classifyFiles(["README.md", "cli/feed.js", f])]).toEqual([f, "critical"]);
  }
  for (const f of ["cli/guard.js", "cli/registry.js", "cli/cache.js", "core/ledger.js", "cli/serve.js", "tests/layers.test.js", "tests/dst.test.js"]) expect([f, classifyFiles([f])]).toEqual([f, "standard"]);
});

test("classifyFiles: docs mixed with code is standard; near misses are not docs or critical", () => {
  expect(classifyFiles(["README.md", "cli/feed.js"])).toBe("standard");
  for (const f of ["cli/feed.js", "cli/launch.js", "skills/loomr/SKILL.md", "web/README.md", "mods/x/preview.png", "scripts/harness.sh.bak", "tests/guard.test.js", "docsx/a.md", "README.mdx"])
    expect([f, classifyFiles([f])]).toEqual([f, "standard"]);
});

test("matchesCritical: exact paths, dir/**, *, **, a/**/b.js, ?, ./ normalized, and no prefix collision", () => {
  const cases = [
    ["cli/guard.js", "cli/guard.js", true], ["cli/guard.js", "cli/guard.js.bak", false], ["cli/guard.js", "./cli/guard.js", true],
    ["migrations/**", "migrations/001.sql", true], ["migrations/**", "migrations/a/b.sql", true], ["migrations/**", "migrations-doc/a.md", false],
    ["auth/*.ts", "auth/login.ts", true], ["auth/*.ts", "auth/sub/login.ts", false], ["auth/*.ts", "auth/login.tsx", false],
    ["**/secret.json", "secret.json", true], ["**/secret.json", "x/y/secret.json", true], ["**/secret.json", "x/notsecret.json", false],
    ["a/**/b.js", "a/b.js", true], ["a/**/b.js", "a/x/y/b.js", true], ["a/**/b.js", "ab/b.js", false], ["a/**/b.js", "a/b.jsx", false],
    ["db/schema?.sql", "db/schema1.sql", true], ["db/schema?.sql", "db/schema12.sql", false], ["db/schema?.sql", "db/schema/.sql", false],
    ["./scripts/", "scripts/harness.sh", true], ["scripts/", "scripts-old/a.sh", false],
    ["infra", "infra/a/b.tf", true], ["infra", "infrared/a", false], ["infra", "infra", true],
  ];
  for (const [p, f, want] of cases) expect([p, f, matchesCritical(f, [p])]).toEqual([p, f, want]);
  expect([coversPath("infra", "infra/a"), coversPath("*", "a/b/c"), coversPath("", "a")]).toEqual([false, true, false]);
  expect(criticalFiles(["cli/confine.js", "cli/feed.js", "./install.sh"])).toEqual(["cli/confine.js", "./install.sh"]);
  expect(criticalFiles(["migrations/1.sql", "migrations-doc/a.md"], ["migrations/**"])).toEqual(["migrations/1.sql"]);
  expect(CRITICAL.every((p) => matchesCritical(p))).toBe(true);
});

test("matchesCritical: a name that a case-insensitive disk takes for a critical file, or for a directory above one, is critical too, and a wildcard keeps every path it had", () => {
  for (const f of ["Install.sh", "in\u017ftall.sh", "in\ufb06all.sh", "CLI/Confine.js", "cli/con\ufb01ne.js", "scripts/harne\u00df.sh", "scripts/harne\u1e9e.sh", "Cli", "CORE", "\u017fcripts", ".Loomr"])
    expect([f, classifyFiles([f, "evil/policy.js"])]).toEqual([f, "critical"]);
  for (const f of ["Installer.sh", "Install.sh.bak", "CLI/Confined.js", "client/confine.js", "Clip", "evil/policy.js"]) expect([f, classifyFiles([f])]).toEqual([f, "standard"]);
  for (const [p, f] of [["migrations/**", "Migrations"], ["migrations/**", "MIGRATIONS/1.sql"], ["auth/*.ts", "Auth"], ["infra", "Infra/a.tf"], ["caf\u00e9.js", "cafe\u0301.js"], ["a?.txt", "a\u00df.txt"], ["a?.txt", "a\u00e9.txt"]]) expect([p, f, matchesCritical(f, [p])]).toEqual([p, f, true]);
});

const row = (path, added = 1, deleted = 0) => ({ path, added, deleted });
const HIGH = "high-risk: ";

test("evaluatePolicy: docs and small everyday code skip the review, whatever a model might say: it asks none", () => {
  expect(evaluatePolicy([row("README.md", 900, 900), row("docs/a.md")])).toEqual({ tier: "docs", review: "skip", reasons: ["every path is docs"], files: ["README.md", "docs/a.md"] });
  expect(evaluatePolicy([])).toEqual({ tier: "standard", review: "skip", reasons: ["empty diff: no path to call docs"], files: [] });
  const low = ["cli/outline.js", "core/view.js", "web/src/App.jsx", "web/smoke/phone.js", "web/smoke.js", "tests/guard.test.js", "cli/serve-loop.js", "cli/guard.js.bak"];
  expect(evaluatePolicy(low.map((f) => row(f, 10, 10)))).toEqual({ tier: "standard", review: "skip", reasons: ["code paths changed, none high-risk, under the size limits"], files: low });
});

test("evaluatePolicy: every critical and every high-risk path needs a review, alone or among others, under any name the disk takes for it", () => {
  for (const f of CRITICAL) expect([f, evaluatePolicy([row(f), row("README.md")])]).toEqual([f, { tier: "critical", review: "required", reasons: [f + " is in the critical set"], files: [f, "README.md"] }]);
  for (const f of HIGH_RISK) expect([f, evaluatePolicy([row("cli/outline.js"), row(f)])]).toEqual([f, { tier: "standard", review: "required", reasons: [HIGH + f], files: ["cli/outline.js", f] }]);
  expect(evaluatePolicy([row("CLI/Serve.js"), row("./core/ledger.js"), row("web/src/data.js", 0, 400)])).toMatchObject({ review: "required", reasons: [HIGH + "CLI/Serve.js, ./core/ledger.js, web/src/data.js", "402 lines changed, the limit is 300"] });
});

test("the two files that answer ship's reviewed and approved questions need a review, so no change can first pass itself through them", () => {
  for (const f of ["cli/main.js", "cli/feed.js"]) expect([f, evaluatePolicy([row(f)])]).toEqual([f, { tier: "standard", review: "required", reasons: [HIGH + f], files: [f] }]);
});

test("what bun reads before it runs the gate needs a review: a preload, another package, an import remapped by paths or a variable from .env could answer for it", () => {
  for (const f of ["bunfig.toml", "package.json", "bun.lock", "tsconfig.json", "jsconfig.json", ".env", ".env.local", ".env.production"]) expect([f, evaluatePolicy([row(f)])]).toEqual([f, { tier: "standard", review: "required", reasons: [HIGH + f], files: [f] }]);
});

test("the high-risk set names real files, but for the three that bun would read and this repo has not, and holds every observe_paths entry of the contract", () => {
  const root = join(import.meta.dir, ".."), { observe_paths } = JSON.parse(readFileSync(join(root, ".loomr/contract.json"), "utf8"));
  expect(observe_paths.filter((p) => !HIGH_RISK.includes(p))).toEqual([]);
  expect(HIGH_RISK.filter((p) => !existsSync(join(root, p)))).toEqual(["tsconfig.json", "jsconfig.json", ".env*"]);
});

test("evaluatePolicy: 300 changed lines over all files, or 100 deleted under tests/, need a review; one fewer does not", () => {
  const asks = (...stats) => { const p = evaluatePolicy(stats); return [p.review, p.reasons]; };
  expect(asks(row("cli/outline.js", 200, 50), row("README.md", 49, 0))[0]).toBe("skip");
  expect(asks(row("cli/outline.js", 200, 50), row("README.md", 50, 0))).toEqual(["required", ["300 lines changed, the limit is 300"]]);
  expect(asks(row("tests/a.test.js", 150, 60), row("tests/loomr/b.mjs", 0, 39))[0]).toBe("skip");
  expect(asks(row("tests/a.test.js", 150, 60), row("tests/loomr/b.mjs", 0, 40))).toEqual(["required", ["100 lines deleted under tests/, the limit is 100"]]);
  expect(asks(row("cli/outline.js", 0, 150))[0]).toBe("skip");
  expect(asks(row("tests/a.test.js", 299, 0))[0]).toBe("skip");
  expect(asks(row("web/src/App.jsx", 200, 99), row("web/dist/index.html", 250, 250))[0]).toBe("skip");
  expect(asks(row("web/src/App.jsx", 200, 100), row("web/dist/index.html", 250, 250))).toEqual(["required", ["300 lines changed, the limit is 300"]]);
  for (const f of ["web/dist/other.js", "x/web/dist/index.html", "web/dist/index.html.js"]) expect([f, ...asks(row(f, 300, 0))]).toEqual([f, "required", ["300 lines changed, the limit is 300"]]);
  expect(asks(row("web/dist/index.html", null, null))).toEqual(["required", ["git counts no lines in web/dist/index.html"]]);
});

test("CLI args and output", () => {
  expect(parsePolicyArgs(["--base", "main", "--head", "feat", "--json"])).toEqual({ base: "main", head: "feat", json: true, help: false });
  expect(parsePolicyArgs(["--base", "main"]).error).toContain("--base <ref> and --head <ref>");
  expect(parsePolicyArgs(["--base", "--head", "x"]).error).toBe("--base needs a value");
  expect(parsePolicyArgs(["--tier"]).error).toBe("unknown argument: --tier");
  expect(formatPolicy({ tier: "critical", files: ["install.sh"], reasons: ["install.sh is in the critical set"], review: "required" }))
    .toBe("tier critical\nreview required\nreason install.sh is in the critical set\nfile install.sh\n");
});

test("diffOf: what head changed since it forked from base, a rename naming both paths; bun cli/policy.js --json prints the verdict", () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-git-")), env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, ...a], { env }); if (r.exitCode) throw new Error(String(r.stderr)); return r.stdout.toString().trim(); };
  const put = (p, t) => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), t); };
  try {
    git("init", "-q", "-b", "main"); put("cli/confine.js", "confine\n".repeat(20)); put("README.md", "x\n"); git("add", "."); git("commit", "-qm", "one");
    git("checkout", "-qb", "feat"); git("mv", "cli/confine.js", "cli/gate.js"); git("commit", "-qm", "move");
    git("checkout", "-q", "main"); put("docs/later.md", "y\n"); git("add", "."); git("commit", "-qm", "main moves on");
    expect(diffOf("main", "feat", dir)).toEqual([{ path: "cli/confine.js", added: 0, deleted: 20 }, { path: "cli/gate.js", added: 20, deleted: 0 }]);
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "../cli/policy.js"), "--base", "main", "--head", "feat", "--json"], { cwd: dir, env: { ...env, HOME: dir } });
    expect(r.exitCode).toBe(0);
    expect(JSON.parse(r.stdout.toString())).toMatchObject({ tier: "critical", review: "required", reasons: ["cli/confine.js is in the critical set"] });
    const bad = Bun.spawnSync([process.execPath, join(import.meta.dir, "../cli/policy.js"), "--base", "nope", "--head", "feat"], { cwd: dir, env });
    expect(bad.exitCode).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("diffOf: a gitlink added on a critical path is seen and critical, whether diff.ignoreSubmodules or .gitmodules hides it", () => {
  const link = "cli/confine.js", hide = {
    config: (git) => git("config", "diff.ignoreSubmodules", "all"),
    gitmodules: (git, dir) => { writeFileSync(join(dir, ".gitmodules"), '[submodule "x"]\n\tpath = ' + link + "\n\turl = ./x\n\tignore = all\n"); git("add", ".gitmodules"); git("commit", "-qm", "modules"); },
  };
  for (const [name, hidden] of Object.entries(hide)) {
    const dir = mkdtempSync(join(tmpdir(), "policy-link-")), env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
    const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, ...a], { env }); if (r.exitCode) throw new Error(String(r.stderr)); return r.stdout.toString().trim(); };
    try {
      git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "one"); hidden(git, dir);
      git("checkout", "-qb", "feat"); git("update-index", "--add", "--cacheinfo", "160000," + git("rev-parse", "HEAD") + "," + link); git("commit", "-qm", "link");
      const d = diffOf("main", "feat", dir);
      expect([name, d, evaluatePolicy(d).tier]).toEqual([name, [{ path: link, added: 1, deleted: 0 }], "critical"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("diffOf shows an odd name, an empty file and a bare mode change; a file git calls binary, by its bytes or by .gitattributes, has no count and so needs a review", () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-count-")), env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", dir, ...a], { env }); if (r.exitCode) throw new Error(String(r.stderr)); };
  try {
    git("init", "-q", "-b", "main"); writeFileSync(join(dir, ".gitattributes"), "*.js -diff\n"); writeFileSync(join(dir, "run.sh"), "x\n"); git("add", "."); git("commit", "-qm", "one");
    git("checkout", "-qb", "feat"); writeFileSync(join(dir, "big.js"), "x\n".repeat(300)); writeFileSync(join(dir, "a\tb\n\u00e9.txt"), "x\n"); writeFileSync(join(dir, "empty"), "");
    git("add", "."); git("update-index", "--chmod=+x", "run.sh"); git("commit", "-qm", "two");
    const d = diffOf("main", "feat", dir);
    expect(new Set(d.map((s) => [s.path, s.added, s.deleted].join("|")))).toEqual(new Set(["a\tb\n\u00e9.txt|1|0", "big.js||", "empty|0|0", "run.sh|0|0"]));
    expect(evaluatePolicy(d)).toMatchObject({ review: "required", reasons: ["git counts no lines in big.js"] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
