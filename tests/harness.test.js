import { test as bunTest, expect, afterAll } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { run as loomr } from "../cli/feed.js";
import { readEvents, readThread } from "../cli/ledger.js";
import { CRITICAL } from "../core/contract.js";
import { questionPin } from "../web/src/data.js";
import { human, postReply } from "./human.js";

const test = bunTest.concurrent;
const GIT = Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim();
const REPO = join(import.meta.dir, ".."), HARNESS = join(REPO, "scripts/harness.sh");
const BIOME = join(REPO, "node_modules/@biomejs", readdirSync(join(REPO, "node_modules/@biomejs")).find((n) => n.startsWith("cli-")) ?? "cli-missing", "biome");
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "loomr-harness-test-")));
const servers = [];
let made = 0, seeded;
afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop(true)));
  rmSync(ROOT, { recursive: true, force: true });
});
const SLOTS = 6, waiting = [];
let running = 0;
async function ended(cmd, opts) {
  if (running < SLOTS) running++;
  else await new Promise((go) => waiting.push(go));
  try {
    const p = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", ...opts });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { code, out, err };
  } finally {
    if (waiting.length) waiting.shift()();
    else running--;
  }
}
const write = (p, text, mode) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); if (mode) chmodSync(p, mode); };
const bytes = (s) => Buffer.byteLength(s);

function serve(root) {
  const methods = [], server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    methods.push(req.method);
    return req.method === "GET" ? new Response(readFileSync(join(root, "served.html"))) : new Response(null, { status: 404 });
  } });
  servers.push(server);
  return { url: server.url.href, methods };
}

const SHIMS = {
  bun: '#!/bin/sh\n' +
    'echo "bun $*" >> "$BOX/calls"\n' +
    'case "$1" in\n' +
    '*/cli/policy.js) [ "$FAULT" != policy ] || { echo "fatal: bad revision"; exit 1; }\n' +
    '  [ "$FAULT" != late ] || git -C "$BOX/wt-feat" commit -q --allow-empty -m late\n' +
    '  shift; exec "$REAL_BUN" "$POLICY" "$@" ;;\n' +
    '*/cli/cache.js) shift; exec "$REAL_BUN" "$CACHE" "$@" ;;\n' +
    '*/cli/main.js) [ "$2$REVIEWS" != reviewed ] || { echo "reviewed R @stub"; exit; }\n' +
    '  shift; exec "$REAL_BUN" "$MAIN" "$@" ;;\n' +
    'esac\n' +
    'case "$1 $2" in\n' +
    '"install --frozen-lockfile") mkdir -p node_modules/.bin; : > node_modules/.bin/vite\n' +
    '  [ ! -f biome.json ] || [ "$FAULT" = nobiome ] || ln -sf "$BOX/biome" node_modules/.bin/biome ;;\n' +
    '"run build")\n' +
    '  [ -e node_modules/.bin/vite ] || { echo "vite: command not found"; exit 127; }\n' +
    '  mkdir -p "$4"; { printf "page "; cat src.txt; } > "$4/index.html"\n' +
    '  [ "$FAULT" != build ] || echo "$4" >> "$4/index.html" ;;\n' +
    '"test --timeout")\n' +
    '  env > "$BOX/test-env"\n' +
    '  [ "$FAULT" != silent ] || exit 0\n' +
    '  if [ "$FAULT" = test ]; then\n' +
    '    i=0; while [ $i -lt 400 ]; do echo "(pass) passed ✓→é case $i: access denied is handled"; i=$((i+1)); [ $i != 200 ] || echo "(fail) CULPRIT failed ✗→ü case"; done\n' +
    '    printf " 400 pass\\n 1 fail\\n"; exit 1\n' +
    '  fi\n' +
    '  [ "$FAULT" != stray ] || echo stray >> web/src.txt\n' +
    '  [ "$FAULT" != commit ] || git commit -q --allow-empty -m stray\n' +
    '  printf " 12 pass\\n 0 fail\\nRan 12 tests\\n" ;;\n' +
    '"--version ") echo "${BUN_V:-1.0.0}" ;;\n' +
    '"web/smoke.js ")\n' +
    '  [ "$FAULT" != smoke ] || { echo "1 of 57 checks failed"; exit 1; }\n' +
    '  [ "$FAULT" != smokestray ] || echo stray >> web/src.txt\n' +
    '  echo "57/57 checks passed" ;;\n' +
    '*) echo "unexpected: bun $*"; exit 64 ;;\n' +
    'esac\n',
  gh: '#!/bin/sh\n' +
    'echo "gh $*" >> "$BOX/calls"\n' +
    'for last; do :; done\n' +
    'case "$1 $2" in\n' +
    '"config get") cat "$BOX/gh-user" ;;\n' +
    '"auth token") grep -x "$last" "$BOX/gh-known" ;;\n' +
    '"auth switch") echo "$last" > "$BOX/gh-user"; [ "$FAULT $last" != "switch publisher" ] ;;\n' +
    '*) exit 64 ;;\n' +
    'esac\n',
  getconf: '#!/bin/sh\necho "$BOX/"\n', loomr: '#!/bin/sh\necho "loomr $*" >> "$BOX/calls"\necho "verified"\n[ "$FAULT" != kept ] || echo "kept T1 · dirty: 1 uncommitted path(s)"\n',
  launchctl: '#!/bin/sh\necho "launchctl $*" >> "$BOX/calls"\n[ "$FAULT" != restart ] || { echo "Could not find service"; exit 113; }\n[ "$FAULT" = live ] || cp "$BOX/repo/web/dist/index.html" "$BOX/served.html"\n',
};

const envOf = (root) => ({
  BOX: root, HOME: join(root, "home"), PATH: join(root, "shims") + ":" + GIT + ":/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
});
const gitIn = (env) => async (dir, ...args) => {
  const r = await ended(["git", "-C", dir, ...args], { env });
  if (r.code !== 0) throw new Error("git " + args.join(" ") + ": " + r.err);
  return r.out.trim();
};
async function seed() {
  const root = join(ROOT, "seed"), repo = join(root, "repo"), origin = join(root, "origin.git"), env = envOf(root), git = gitIn(env);
  mkdirSync(env.HOME, { recursive: true });
  for (const [name, text] of Object.entries(SHIMS)) write(join(root, "shims", name), text, 0o755);
  write(join(root, "biome"), '#!/bin/sh\necho "biome $*" >> "$BOX/calls"\nexec "$BIOME" "$@"\n', 0o755);
  write(join(root, "gh-user"), "owner\n"); write(join(root, "gh-known"), "owner\npublisher\n");
  write(join(root, "served.html"), "an old page\n"); write(join(root, "calls"), "");
  write(join(repo, ".gitignore"), "node_modules/\n");
  write(join(repo, "package.json"), "{}\n"); write(join(repo, "bun.lock"), "{}\n"); write(join(repo, "biome.json"), readFileSync(join(REPO, "biome.json"), "utf8"));
  write(join(repo, "install.sh"), '#!/bin/sh\necho "install.sh" >> "$BOX/calls"\n[ "$FAULT" != install ]\n', 0o755);
  write(join(repo, "web/package.json"), "{}\n"); write(join(repo, "web/bun.lock"), "{}\n"); write(join(repo, "web/smoke.js"), "\n");
  write(join(repo, "web/src.txt"), "one\n"); write(join(repo, "web/dist/index.html"), "page one\n"); write(join(repo, "tests/public-surface.test.js"), "\n");
  await git(root, "init", "-q", "-b", "main", repo); await git(repo, "add", "."); await git(repo, "commit", "-qm", "local first");
  write(join(repo, "cli/app.js"), "\n"); await git(repo, "add", "."); await git(repo, "commit", "-qm", "local second");
  await git(root, "init", "-q", "--bare", "-b", "main", origin); await git(repo, "remote", "add", "origin", origin);
  await git(repo, "push", "-q", "origin", await git(repo, "commit-tree", "HEAD^{tree}", "-m", "public first") + ":refs/heads/main");
  return root;
}

async function sandbox() {
  const from = await (seeded ??= seed()), root = join(ROOT, String(++made)), repo = join(root, "repo"), origin = join(root, "origin.git"), env = envOf(root), git = gitIn(env);
  cpSync(from, root, { recursive: true });
  const config = join(repo, ".git/config");
  writeFileSync(config, readFileSync(config, "utf8").replace(join(from, "origin.git"), () => origin));
  const live = serve(root), b = {
    root, repo, origin, git,
    methods: () => live.methods,
    calls: () => readFileSync(join(root, "calls"), "utf8").split("\n").filter(Boolean),
    ghUser: () => readFileSync(join(root, "gh-user"), "utf8").trim(),
    async branch(name, text) {
      const wt = join(root, "wt-" + name);
      await git(repo, "worktree", "add", "-q", "-b", name, wt);
      write(join(wt, "web/src.txt"), text + "\n"); write(join(wt, "web/dist/index.html"), "page " + text + "\n");
      await git(wt, "commit", "-qam", "feat: " + text);
      return wt;
    },
    async branchWith(name, files) {
      const wt = join(root, "wt-" + name);
      await git(repo, "worktree", "add", "-q", "-b", name, wt);
      for (const [p, text] of Object.entries(files)) write(join(wt, p), text, p.endsWith(".sh") ? 0o755 : undefined);
      await git(wt, "add", "."); await git(wt, "commit", "-qm", "change " + Object.keys(files).join(" "));
      return wt;
    },
    async state() {
      const [head, status, branches, worktrees, at] = await Promise.all([
        git(repo, "rev-parse", "HEAD"), git(repo, "status", "--porcelain"), git(repo, "branch", "--format=%(refname)"), git(repo, "worktree", "list", "--porcelain"), git(origin, "rev-parse", "main"),
      ]);
      return { head, status, branches, worktrees, origin: at, gh: b.ghUser(), page: readFileSync(join(root, "served.html"), "utf8") };
    },
    async run(args, extra = {}) {
      writeFileSync(join(root, "calls"), "");
      return ended([HARNESS, ...args], { cwd: root, env: {
        ...env, REAL_BUN: process.execPath, BIOME, POLICY: join(REPO, "cli/policy.js"), CACHE: join(REPO, "cli/cache.js"), MAIN: join(REPO, "cli/main.js"), LOOMR_CACHE_DIR: join(root, "cache"), LOOMR_ROOT: repo, LOOMR_LIVE_URL: live.url, LOOMR_LIVE_WAIT: "1", LOOMR_LOG_BASE: root, LOOMR_PUSH_URL: origin, LOOMR_PUSH_USER: "publisher", ...extra,
      } });
    },
  };
  return b;
}

function expectClean(b) {
  expect(b.ghUser()).toBe("owner");
  expect(existsSync(join(b.repo, ".git/harness-ship.lock"))).toBe(false);
  for (const d of readdirSync(b.root).filter((n) => n.startsWith("loomr-harness."))) expect(existsSync(join(b.root, d, "work"))).toBe(false);
}
function expectGreen(r, mode) {
  expect(r.err.replace(/^restored.*\n/gm, "")).toBe("");
  expect(r.code).toBe(0);
  expect(r.out).toStartWith("GREEN " + mode);
  expect(bytes(r.out)).toBeLessThanOrEqual(1024);
}
function expectRed(b, r, stage, breach, code = 1) {
  expect(r.err).toContain("stage: " + stage + "\n");
  expect(r.err).toMatch(breach);
  expect(r.code).toBe(code);
  expect(r.out).toBe("");
  expect(bytes(r.out + r.err)).toBeLessThanOrEqual(2048);
  const refused = /^breach: approval_missing: /m.test(r.err), unreviewed = /^breach: review_missing: /m.test(r.err);
  expect(/^next: .*scripts\/harness\.sh and tests\/harness\.test\.js in one commit, then rerun/m.test(r.err)).toBe(stage !== "arguments" && !refused && !unreviewed);
  expect(/^next: .*\bloomr .*\nthen: run the same ship again\.$/m.test(r.err)).toBe(refused || unreviewed);
  expect(/^next: .*loomr reply \S+ --kind blocked --blocked-kind awaiting_approval --head [0-9a-f]{40} --option .*\nthen: run the same ship again\.$/m.test(r.err)).toBe(refused);
  expect(r.err).not.toContain("�");
  expectClean(b);
}
const ran = (b, what) => b.calls().some((c) => c.startsWith(what));
const measured = (sha) => "loomr verify --repo loomr --head " + sha + " --retire -- ./scripts/harness.sh shipped " + sha;

const smoked = (b) => ran(b, "bun web/smoke.js"), receipts = (b) => (existsSync(join(b.root, "cache")) ? readdirSync(join(b.root, "cache")) : []);
const CACHED = /^smoke +cached [0-9a-f]{12} \(57\/57 checks passed\)$/m;
async function expectRun(b, live, extra) {
  const r = await b.run(["check"], extra);
  expectGreen(r, "check"); expectClean(b);
  expect([smoked(b), CACHED.test(r.out), /^smoke +57\/57 checks passed$/m.test(r.out)]).toEqual([live, !live, live]);
  for (const c of ["bun run build", "bun test --timeout 30000 --parallel=8"]) expect(bunCalls(b)).toContain(c);
  return r;
}

test("smoke cache: the first check runs the smoke and files it, the second skips it, and only a change to its inputs runs it again", async () => {
  const b = await sandbox(), save = async (files) => { for (const [p, text] of Object.entries(files)) write(join(b.repo, p), text); await b.git(b.repo, "add", "."); await b.git(b.repo, "commit", "-qm", "edit"); };
  await expectRun(b, true);
  expect(receipts(b)).toEqual([expect.stringMatching(/^web-smoke-[0-9a-f]{64}\.json$/)]);
  await expectRun(b, false);
  await save({ "README.md": "# hi\n", "tests/other.test.js": "\n" });
  await expectRun(b, false);
  for (const files of [{ "web/src.txt": "onf\n", "web/dist/index.html": "page onf\n" }, { "web/smoke.js": " \n" }, { "web/bun.lock": "{} \n" }, { "cli/app.js": " \n" }, { "mods/loomr/loomr.js": "\n" }, { "core/herd.js": "\n" }, { "tests/fake-agent.js": "\n" }, { ".loomr/contract.json": "{}\n" }]) {
    await save(files);
    await expectRun(b, true);
    await expectRun(b, false);
  }
  expect(receipts(b)).toHaveLength(9);
}, 120000);

test("check: all green in <= 1 KB, installs missing deps, writes nothing tracked, hides the session's feed from the suites", async () => {
  const b = await sandbox(), before = await b.state();
  const r = await b.run(["check"], { FEED_FILE: "/real/feed.db", HC_TERMINAL_ID: "t1" });
  expectGreen(r, "check"); expectClean(b);
  expect(b.calls().slice(0, 4).map((c) => c.split(" --outDir")[0])).toEqual(["bun install --frozen-lockfile", "bun install --frozen-lockfile", "biome lint --error-on-warnings --colors=off", "bun run build"]);
  expect(r.out).toMatch(/^lint +Checked \d+ files? in [0-9.]+\S*s$/m);
  expect(bunCalls(b)).toEqual(["bun install --frozen-lockfile", "bun install --frozen-lockfile", "bun run build", "bun run build", "bun test --timeout 30000 --parallel=8", "bun --version", "bun cache key", "bun cache get", "bun cache get", "bun web/smoke.js", "bun cache put"]);
  expect(readFileSync(join(b.root, "test-env"), "utf8")).not.toMatch(/^(FEED_|HC_|LOOMR_)/m);
  expect(await b.state()).toEqual(before);
  expect(r.out).toMatch(new RegExp("^tree +" + before.head + " clean$", "m"));
}, 60000);

test("check rotates its log directories: the newest 10 stay, this run's among them", async () => {
  const b = await sandbox(), old = (i) => join(b.root, "loomr-harness.old" + String(i).padStart(2, "0"));
  for (let i = 0; i < 12; i++) { write(join(old(i), "contract.log"), ""); utimesSync(old(i), 1000 + i, 1000 + i); }
  const r = await b.run(["check"]);
  expectGreen(r, "check");
  const left = readdirSync(b.root).filter((n) => n.startsWith("loomr-harness."));
  expect(left.length).toBe(10);
  expect(existsSync(r.out.match(/^logs +(.+)$/m)[1])).toBe(true);
  expect([0, 1, 2, 3, 11].map((i) => existsSync(old(i)))).toEqual([false, false, false, true, true]);
}, 60000);

test("check keeps its logs under TMPDIR without LOOMR_LOG_BASE: a sandboxed check may write no other tmp", async () => {
  const b = await sandbox(), tmp = join(b.root, "own-tmp");
  mkdirSync(tmp);
  const r = await b.run(["check"], { LOOMR_LOG_BASE: "", TMPDIR: tmp + "/" });
  expectGreen(r, "check");
  expect(r.out).toContain("logs     " + tmp + "/loomr-harness.");
  expect(readdirSync(tmp).filter((n) => n.startsWith("loomr-harness.")).length).toBe(1);
}, 60000);

test("check on uncommitted work is green but says it is no evidence for the commit", async () => {
  const b = await sandbox();
  write(join(b.repo, "new.txt"), "draft\n"); write(join(b.repo, "install.sh"), "#!/bin/sh\n", 0o755);
  const r = await b.run(["check"]);
  expectGreen(r, "check");
  expect(r.out).toContain((await b.state()).head + " + 2 uncommitted path(s): not evidence for that commit");
}, 60000);

test("fault 6: a suite that writes a tracked file, edits one already dirty, or commits is red at tree; ship installs nothing", async () => {
  const b = await sandbox();
  expectRed(b, await b.run(["check"], { FAULT: "stray" }), "tree", /changed during the run[^]*M web\/src\.txt/);
  const page = () => write(join(b.repo, "web/dist/index.html"), "page " + readFileSync(join(b.repo, "web/src.txt"), "utf8"));
  page();
  expectRed(b, await b.run(["check"], { FAULT: "stray" }), "tree", /changed during the run/);
  await b.git(b.repo, "checkout", "-q", ".");
  expectRed(b, await b.run(["check"], { FAULT: "commit" }), "tree", /changed during the run/);
  expectRed(b, await b.run(["ship"], { FAULT: "stray" }), "tree", /M web\/src\.txt/);
  expect(ran(b, "install.sh")).toBe(false);
  rmSync(join(b.repo, ".git"), { recursive: true });
  expectRed(b, await b.run(["check"]), "contract", /not a git checkout/, 2);
}, 60000);

test("ship without --push: goes live locally, only ever GETs the page, never calls gh or touches origin", async () => {
  const b = await sandbox(), origin = (await b.state()).origin;
  const r = await b.run(["ship"]);
  expectGreen(r, "ship"); expectClean(b);
  expect(await b.state()).toMatchObject({ origin, page: "page one\n" });
  expect(new Set(b.methods())).toEqual(new Set(["GET"]));
  expect(ran(b, "gh")).toBe(false); expect(ran(b, "loomr")).toBe(false);
}, 60000);

test("ship --merge --retire --push: every stage in order, worktree then branch gone, one commit on origin; a rerun changes nothing", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two"), tip = await b.git(wt, "rev-parse", "HEAD"), was = (await b.state()).origin;
  const args = ["ship", "--merge", "feat", "--retire", "--push"];
  const first = await b.run(args);
  expectGreen(first, "ship"); expectClean(b);
  const at = (s) => b.calls().findIndex((c) => c.startsWith(s));
  const order = ["bun install", "bun run build", "bun test", "bun web/smoke.js", "install.sh", "launchctl kickstart -k gui/", measured(tip), "gh auth switch -h github.com -u publisher", "gh auth switch -h github.com -u owner"].map(at);
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((x, y) => x - y));
  const after = await b.state();
  expect(after).toMatchObject({ head: tip, status: "", branches: "refs/heads/main", gh: "owner", page: "page two\n" });
  expect(existsSync(wt)).toBe(false);
  expect(await b.git(b.origin, "log", "-1", "--format=%P %s", "main")).toBe(was + " feat: two");
  expect(await b.git(b.origin, "rev-parse", "main^{tree}")).toBe(await b.git(b.repo, "rev-parse", "HEAD^{tree}"));

  for (let i = 0; i < 2; i++) {
    const again = await b.run(args);
    expectGreen(again, "ship"); expectClean(b);
    expect(await b.state()).toEqual(after);
    expect(ran(b, "gh auth switch")).toBe(false);
  }
}, 60000);

test("ship --merge runs no hook and no fsmonitor planted in .git; plain git would run both", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two"), pwn = (n) => join(b.root, "pwned-" + n);
  write(join(b.repo, ".git/hooks/post-merge"), "#!/bin/sh\ntouch " + pwn("hook") + "\n", 0o755);
  write(join(b.root, "fsm.sh"), "#!/bin/sh\ntouch " + pwn("fsmonitor") + "\n", 0o755);
  await b.git(b.repo, "config", "core.fsmonitor", join(b.root, "fsm.sh"));
  expectGreen(await b.run(["ship", "--merge", "feat"]), "ship");
  expect([await b.git(b.repo, "rev-parse", "HEAD"), existsSync(pwn("hook")), existsSync(pwn("fsmonitor"))]).toEqual([await b.git(wt, "rev-parse", "HEAD"), false, false]);
  await b.branchWith("other", { "docs/x.md": "x\n" });
  await b.git(b.repo, "merge", "-q", "--no-edit", "other");
  expect([existsSync(pwn("hook")), existsSync(pwn("fsmonitor"))]).toEqual([true, true]);
}, 60000);

test("fault 1: two builds that differ stop at build, before any suite", async () => {
  const b = await sandbox(), r = await b.run(["check"], { FAULT: "build" });
  expectRed(b, r, "build", /not deterministic: index\.html sha1 [0-9a-f]{40} then [0-9a-f]{40}/);
  expect(ran(b, "bun test")).toBe(false);
}, 60000);

test("fault 7: lint stops a real defect before the build and any suite, ignores style, and needs its pinned binary", async () => {
  const b = await sandbox();
  for (const [src, rule] of [
    ["const unused = 1;\nexport const one = 1;\n", /lint\/correctness\/noUnusedVariables/],
    ['import { join } from "node:path";\nexport const one = 1;\n', /lint\/correctness\/noUnusedImports/],
    ["export const o = { a: 1, a: 2 };\n", /lint\/suspicious\/noDuplicateObjectKeys/],
    ["export const bad = (x) => x === NaN;\n", /lint\/correctness\/useIsNan/],
    ["export const loose = (x) => x == null;\nexport const f = (a) => { switch (a) { case 1: return 1; case 1: return 2; } };\n", /lint\/suspicious\/noDuplicateCase/],
  ]) {
    write(join(b.repo, "cli/app.js"), src);
    const r = await b.run(["check"]);
    expectRed(b, r, "lint", rule);
    expect(r.err).toContain("breach: biome lint failed (exit 1)");
    expect(r.err).toContain("cli/app.js");
    expect(ran(b, "bun run build")).toBe(false);
  }
  write(join(b.repo, "cli/app.js"), 'export var shout = "a" + String(1);\nexport let quiet = function () { return arguments.length; };\nexport const img = "<img>";\n');
  expectGreen(await b.run(["check"]), "check");
  await b.git(b.repo, "checkout", "-q", ".");
  rmSync(join(b.repo, "node_modules/.bin/biome"));
  expectRed(b, await b.run(["check"], { FAULT: "nobiome" }), "lint", /biome lint failed \(exit 127\)/);
  expect(ran(b, "bun run build")).toBe(false);
}, 60000);

test("a committed web/dist that the sources no longer build stops at build", async () => {
  const b = await sandbox();
  write(join(b.repo, "web/src.txt"), "newer\n");
  expectRed(b, await b.run(["check"]), "build", /web\/dist\/index\.html is stale/);
}, 60000);

test("fault 2: a failing test is named out of a long log, the merge is undone and nothing is installed", async () => {
  const b = await sandbox(); await b.branch("feat", "two");
  const before = await b.state(), r = await b.run(["ship", "--merge", "feat", "--retire", "--push"], { FAULT: "test" });
  expectRed(b, r, "test", /\(fail\) CULPRIT failed ✗→ü case/);
  expect(r.err).toContain("undone: merge");
  expect(r.err).not.toMatch(/^\d+:\(pass\)/m);
  const log = r.err.match(/^log: (.+)$/m)[1];
  expect(readFileSync(log, "utf8").split("\n").length).toBeGreaterThan(400);
  expect(await b.state()).toEqual(before);
  for (const later of ["bun web/smoke.js", "install.sh", "launchctl", "loomr", "gh auth switch"]) expect(ran(b, later)).toBe(false);
}, 60000);

test("a suite that exits 0 without reporting passes is not green", async () => {
  const b = await sandbox();
  expectRed(b, await b.run(["check"], { FAULT: "silent" }), "test", /without reporting passes/);
}, 60000);

test("fault 3: HTTP 200 with other bytes stops at live, before retire and push", async () => {
  const b = await sandbox(); await b.branch("feat", "two");
  const origin = (await b.state()).origin, r = await b.run(["ship", "--merge", "feat", "--retire", "--push"], { FAULT: "live" });
  expectRed(b, r, "live", /want HTTP 200 sha1 [0-9a-f]{40}, got HTTP 200 sha1 [0-9a-f]{40}/);
  expect(ran(b, "loomr")).toBe(false); expect(ran(b, "gh auth switch")).toBe(false);
  expect(await b.state()).toMatchObject({ origin, branches: "refs/heads/feat\nrefs/heads/main" });
  expectGreen(await b.run(["ship", "--merge", "feat", "--retire", "--push"]), "ship");
  expect(await b.state()).toMatchObject({ branches: "refs/heads/main", page: "page two\n" });
}, 60000);

test("fault 4: a missing dependency, a missing path or a bad argument exits 2 before anything runs", async () => {
  const b = await sandbox();
  for (const [args, breach] of [
    [[], /unknown command: \(none\)/], [["deploy"], /unknown command: deploy/], [["check", "--push"], /unknown_flag: check takes no --push/],
    ...[["check"], ["ship"], ["ship", "--merge", "feat", "--retire"]].map((args) => [[...args, "--ack-critical"], new RegExp("unknown_flag: " + args[0] + " takes no --ack-critical")]),
    [["ship", "--merge"], /--merge needs a value/], [["ship", "--merge", "--push"], /--merge needs a value/], [["ship", "--head", "abc1234"], /--head goes with --retire/],
    [["shipped"], /shipped takes one <sha>/], [["shipped", ""], /shipped takes one <sha>/], [["shipped", "abc1234", "def5678"], /shipped takes one <sha>/],
  ]) expectRed(b, await b.run(args), "arguments", breach, 2);
  expectRed(b, await b.run(["check"], { LOOMR_ROOT: "/nowhere" }), "arguments", /no such directory: LOOMR_ROOT=\/nowhere/, 2);
  expectRed(b, await b.run(["ship", "--merge", "typo"]), "preflight", /unknown branch: typo/, 2);
  writeFileSync(join(b.root, "gh-known"), "owner\n");
  expectRed(b, await b.run(["ship", "--push"]), "preflight", /gh is not logged in as publisher/, 2);
  rmSync(join(b.root, "shims/bun"));
  for (const [args, stage] of [[["check"], "contract"], [["ship"], "preflight"]]) expectRed(b, await b.run(args), stage, /missing dependency: bun/, 2);
  expect(b.calls()).toEqual([]);
  write(join(b.root, "shims/bun"), SHIMS.bun, 0o755);
  rmSync(join(b.repo, "web/smoke.js"));
  expectRed(b, await b.run(["check"]), "contract", /missing required path: .*web\/smoke\.js/, 2);
  expect(b.calls()).toEqual([]);
}, 60000);

test("ship refuses an unknown --head, a linked worktree, a dirty main and a dirty worker worktree, whatever status.showUntrackedFiles says", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two");
  await b.git(b.repo, "config", "status.showUntrackedFiles", "no");
  expectRed(b, await b.run(["ship", "--retire", "--head", "nosuch"]), "preflight", /unknown --head: nosuch$/m, 2);
  expectRed(b, await b.run(["ship"], { LOOMR_ROOT: wt }), "preflight", /not the worktree/, 2);
  write(join(wt, "left.txt"), "unsaved\n");
  expectRed(b, await b.run(["ship", "--merge", "feat"]), "preflight", /uncommitted changes in the worktree of feat[^]*left\.txt/, 2);
  write(join(b.repo, "mine.txt"), "unsaved\n");
  expectRed(b, await b.run(["ship"]), "preflight", /uncommitted changes in [^]*mine\.txt/, 2);
  expect(b.calls()).toEqual([]);
}, 60000);

test("a failing install.sh or restart stops there and keeps the accepted merge, so a rerun picks up from it", async () => {
  const b = await sandbox(), tip = await b.git(await b.branch("feat", "two"), "rev-parse", "HEAD");
  expectRed(b, await b.run(["ship", "--merge", "feat"], { FAULT: "install" }), "install", /install\.sh failed \(exit 1\)/);
  expect(ran(b, "launchctl")).toBe(false);
  expectRed(b, await b.run(["ship", "--merge", "feat"], { FAULT: "restart" }), "restart", /\(exit 113\)[^]*Could not find service/);
  expect(await b.state()).toMatchObject({ head: tip, page: "an old page\n" });
  expectGreen(await b.run(["ship", "--merge", "feat"]), "ship");
}, 60000);

async function onBranch(files) {
  const b = await sandbox(), wt = await b.branchWith("feat", files);
  await b.git(b.repo, "worktree", "remove", wt); await b.git(b.repo, "checkout", "-q", "feat");
  return b;
}
const FEAT = { "web/src.txt": "two\n", "web/dist/index.html": "page two\n" }, on = (b) => b.git(b.repo, "symbolic-ref", "--short", "HEAD");
test("ship --merge from a clean checkout of that very branch goes to main by itself, merges, retires and drops the branch, also when loomr already dropped it", async () => {
  for (const drop of [false, true]) {
    const b = await onBranch(FEAT), tip = await b.git(b.repo, "rev-parse", "HEAD");
    if (drop) write(join(b.root, "shims/loomr"), '#!/bin/sh\necho "loomr $*" >> "$BOX/calls"\ngit -C "$BOX/repo" branch -q -d feat\n', 0o755);
    expectGreen(await b.run(["ship", "--merge", "feat", "--retire"]), "ship"); expectClean(b);
    expect([drop, await b.state()]).toEqual([drop, expect.objectContaining({ head: tip, status: "", branches: "refs/heads/main", page: "page two\n" })]);
    expect(await on(b)).toBe("main");
  }
}, 60000);

test("ship from the branch refuses a dirty tree, another branch and a branch that changes the gate; a ship that fails before the merge holds puts the branch back", async () => {
  const dirty = await onBranch(FEAT);
  write(join(dirty.repo, "web/src.txt"), "three\n");
  expectRed(dirty, await dirty.run(["ship", "--merge", "feat"]), "preflight", /uncommitted changes in/, 2);
  await dirty.git(dirty.repo, "checkout", "-q", "--", "."); await dirty.git(dirty.repo, "branch", "other");
  expectRed(dirty, await dirty.run(["ship", "--merge", "other"]), "preflight", /ship needs main checked out/, 2);
  expect(await on(dirty)).toBe("feat");
  for (const path of ["scripts/harness.sh", "cli/policy.js", "cli/main.js"]) {
    const b = await onBranch({ [path]: "changed\n" }), before = await b.state();
    expectRed(b, await b.run(["ship", "--merge", "feat"]), "preflight", /differs from main in the ship gate itself/, 2);
    expect([path, await b.state(), await on(b)]).toEqual([path, before, "feat"]);
  }
  const red = await onBranch(FEAT), was = await red.state(), r = await red.run(["ship", "--merge", "feat"], { FAULT: "test" });
  expectRed(red, r, "test", /CULPRIT/);
  expect(r.err).toContain("restored: feat is checked out again\n");
  expect([await red.state(), await on(red)]).toEqual([was, "feat"]);
}, 60000);

test("a merge conflict is aborted and main is left as it was", async () => {
  const b = await sandbox(); await b.branch("feat", "two");
  write(join(b.repo, "web/src.txt"), "three\n"); await b.git(b.repo, "commit", "-qam", "three");
  const before = await b.state();
  expectRed(b, await b.run(["ship", "--merge", "feat"]), "merge", /CONFLICT/);
  expect(await b.state()).toEqual(before);
}, 60000);

test("a finished thread loomr could not retire is red, and its worktree and branch stay", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two");
  expectRed(b, await b.run(["ship", "--merge", "feat", "--retire"], { FAULT: "kept" }), "retire", /kept T1/);
  expect(existsSync(wt)).toBe(true);
}, 60000);

test("shipped: green only if main holds the commit and the live page is main's own, from any checkout; it only ever GETs and writes nothing", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two"), tip = await b.git(wt, "rev-parse", "HEAD"), main = await b.git(b.repo, "rev-parse", "HEAD");
  expectRed(b, await b.run(["shipped", main]), "live", /want HTTP 200 sha1 [0-9a-f]{40}, got HTTP 200 sha1 [0-9a-f]{40}/);
  write(join(b.root, "served.html"), "page two\n");
  expectRed(b, await b.run(["shipped", main], { LOOMR_ROOT: wt }), "live", /want HTTP 200 sha1/);
  write(join(b.root, "served.html"), "page one\n");
  const before = await b.state();
  for (const [at, sha] of [[b.repo, main], [wt, main], [b.repo, await b.git(b.repo, "rev-parse", "HEAD~1")]]) {
    const r = await b.run(["shipped", sha], { LOOMR_ROOT: at });
    expectGreen(r, "shipped"); expectClean(b);
    expect(r.out).toMatch(new RegExp("^main +contains " + sha + "$", "m"));
  }
  for (const sha of [tip, "f".repeat(40), "--all"]) expectRed(b, await b.run(["shipped", sha]), "main", new RegExp("breach: main does not contain " + sha + " \\(exit \\d+\\)"));
  expect([await b.state(), b.calls(), new Set(b.methods())]).toEqual([before, [], new Set(["GET"])]);
}, 60000);

test("ship --retire: the receipt is the exit loomr saw shipped end with, so a page that went stale since live leaves the thread unverified and the branch in place", async () => {
  const b = await sandbox(), file = join(b.root, "loomr.db"), feed = (...args) => loomr(args, { env: { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_LIVE: "", LOOM_NO_NOTIFY: "1" }, stdin: () => "", cwd: b.repo });
  write(join(b.root, "shims/loomr"), '#!/bin/sh\n[ "$FAULT" != stale ] || echo stale > "$BOX/served.html"\nexec "$REAL_BUN" "$MAIN" "$@"\n', 0o755);
  write(join(b.repo, "scripts/harness.sh"), readFileSync(HARNESS, "utf8"), 0o755); await b.git(b.repo, "add", "."); await b.git(b.repo, "commit", "-qm", "harness");
  const wt = await b.branch("feat", "two"), tip = await b.git(wt, "rev-parse", "HEAD"), ship = (extra) => b.run(["ship", "--merge", "feat", "--retire"], { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_LIVE: "", TMPDIR: b.root, ...extra });
  await feed("post", "--repo", "loomr", "--title", "Goal", "--thread", "T");
  await feed("reply", "T", "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", tip, "done");
  expectRed(b, await ship({ FAULT: "stale" }), "retire", /loomr verify --retire failed \(exit 1\)[^]*RED loomr @[0-9a-f]{7} · exit 1 · not verified/);
  expect([readThread(file, "T").verified, existsSync(wt), (await b.state()).branches]).toEqual([false, true, "refs/heads/feat\nrefs/heads/main"]);
  expectGreen(await ship(), "ship"); expectClean(b);
  expect([readThread(file, "T").verified, existsSync(wt), (await b.state()).branches]).toEqual([true, false, "refs/heads/main"]);
  const cmd = "./scripts/harness.sh shipped " + tip, head = tip, tree = (await b.state()).head;
  expect(readEvents(file).filter((e) => e.kind === "verify").map((e) => e.evidence)).toEqual([1, 0].map((exit) => expect.objectContaining({ cmd, exit, head, tree })));
}, 60000);

test("fault 5: --push that fails at the switch, at the remote or by a signal always gives the gh account back", async () => {
  const b = await sandbox(), hook = join(b.origin, "hooks/pre-receive");
  write(join(b.repo, "web/src.txt"), "two\n"); write(join(b.repo, "web/dist/index.html"), "page two\n"); await b.git(b.repo, "commit", "-qam", "two");
  const before = { ...await b.state(), page: "page two\n" };
  const failed = async (extra, breach) => {
    expectRed(b, await b.run(["ship", "--push"], extra), "push", breach);
    expect(b.calls().filter((c) => c.startsWith("gh auth switch")).map((c) => c.split(" ").at(-1))).toEqual(["publisher", "owner"]);
    expect(await b.state()).toEqual(before);
  };
  await failed({ FAULT: "switch" }, /gh auth switch to publisher failed/);
  write(hook, "#!/bin/sh\necho 'Permission denied to owner'\nexit 1\n", 0o755);
  await failed({}, /git push to .* failed \(exit 1\)[^]*Permission denied/);

  write(hook, '#!/bin/sh\nkill -TERM "$(cat "$BOX/repo/.git/harness-ship.lock/pid")"\nsleep 0.5\necho "push ended" >> "$BOX/calls"\nexit 1\n', 0o755);
  const killed = await b.run(["ship", "--push"]);
  expect(killed.code).toBe(143); expect(killed.out).toBe("");
  expect(b.calls().filter((c) => /^(gh auth switch|push ended)/.test(c)).map((c) => c.split(" ").at(-1))).toEqual(["publisher", "ended", "owner"]);
  expectClean(b); expect(await b.state()).toEqual(before);
}, 60000);

test("--push refuses to revert work that only origin has, before switching accounts", async () => {
  const b = await sandbox(), blob = Bun.spawnSync(["git", "-C", b.origin, "mktree"], { stdin: Buffer.from("") }).stdout.toString().trim();
  await b.git(b.origin, "update-ref", "refs/heads/main", await b.git(b.origin, "-c", "user.name=t", "commit-tree", blob, "-p", "main", "-m", "theirs"));
  expectRed(b, await b.run(["ship", "--push"]), "push", /holds a tree local main never had/);
  expect(ran(b, "gh auth switch")).toBe(false);
}, 60000);

test("a second ship is refused while one runs; a lock left by a dead one is taken over", async () => {
  const b = await sandbox(), lock = join(b.repo, ".git/harness-ship.lock/pid");
  write(lock, process.pid + "\n");
  const r = await b.run(["ship"]);
  expect(r.code).toBe(2); expect(r.err).toContain("another ship is running (pid " + process.pid + ")");
  expect(existsSync(lock)).toBe(true);
  const dead = Bun.spawnSync(["true"]).pid;
  write(lock, dead + "\n");
  expectGreen(await b.run(["ship"]), "ship"); expectClean(b);
}, 60000);

const FULL = ["bun install --frozen-lockfile", "bun run build", "bun web/smoke.js"];
const bunCalls = (b) => b.calls().filter((c) => c.startsWith("bun ")).map((c) => c.split(" --outDir")[0].replace(/^bun \S*\/cli\/policy\.js/, "bun policy").replace(/^bun \S*\/cli\/cache\.js (\w+).*/s, "bun cache $1"));

test("policy docs: a docs-only branch ships through the fast gate, with no build, full suite or smoke, and still retires the --head named before the merge", async () => {
  const b = await sandbox(), wt = await b.branchWith("notes", { "README.md": "# hello\n", "docs/guide.md": "how\n", "preview.png": "png\n" });
  const tip = await b.git(wt, "rev-parse", "HEAD"), r = await b.run(["ship", "--merge", "notes", "--retire", "--head", "notes"]);
  expectGreen(r, "ship"); expectClean(b);
  expect(r.out).toMatch(/^policy +docs, review skip: every path is docs$/m);
  expect(bunCalls(b)).toEqual(["bun policy --base HEAD --head " + tip, "bun test --timeout 30000 tests/public-surface.test.js"]);
  for (const later of ["install.sh", "launchctl kickstart", measured(tip)]) expect(ran(b, later)).toBe(true);
  expect(await b.state()).toMatchObject({ head: tip, status: "", branches: "refs/heads/main", page: "page one\n" });
}, 60000);

test("policy standard: docs mixed with code, or HEAD's own code commit without --merge, run the full check", async () => {
  const b = await sandbox(); await b.branchWith("mixed", { "README.md": "# hi\n", "cli/outline.js": "\n" });
  const r = await b.run(["ship", "--merge", "mixed"]);
  expectGreen(r, "ship");
  expect(r.out).toMatch(/^policy +standard, review skip: code paths changed, none high-risk, under the size limits$/m);
  for (const c of [...FULL, "bun test --timeout 30000 --parallel=8"]) expect(bunCalls(b)).toContain(c);
  const own = await b.run(["ship"]);
  expectGreen(own, "ship");
  expect(bunCalls(b)[0]).toMatch(/^bun policy --base [0-9a-f]{40} --head HEAD$/);
  expect(own.out).toMatch(/^policy +standard, review skip/m);
}, 60000);

const CARD = " --kind blocked --blocked-kind awaiting_approval --head ";
function ledger(b) {
  const file = join(b.root, "loomr.db"), env = { HOME: join(b.root, "home"), FEED_FILE: file, FEED_AUTHOR: "lead", FEED_LIVE: "", TMPDIR: b.root };
  write(join(b.root, "shims/loomr"), '#!/bin/sh\n[ "$1" != verify ] || { echo "loomr $*" >> "$BOX/calls"; echo verified; exit; }\nexec "$REAL_BUN" "$MAIN" "$@"\n', 0o755);
  const feed = (args, cwd = b.repo) => loomr(args, { env: { ...env, LOOM_NO_NOTIFY: "1" }, stdin: () => "", cwd });
  return {
    file, ship: (args, extra) => b.run(["ship", ...args], { ...env, ...extra }),
    post: (id) => feed(["post", "--repo", basename(b.repo), "--title", "Goal", "--thread", id]),
    evidence: (id, head) => feed(["reply", id, "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", head, "done"]),
    verify: (id, cwd) => feed(["verify", "--thread", id, "--", "true"], cwd),
    async shell(line) {
      const r = await ended(["sh", "-c", line], { cwd: b.repo, env: { ...env, LOOM_NO_NOTIFY: "1", BOX: b.root, REAL_BUN: process.execPath, MAIN: join(REPO, "cli/main.js"), PATH: join(b.root, "shims") + ":/usr/bin:/bin" } });
      if (r.code) throw new Error(line + ": " + r.err);
    },
  };
}
async function refusedShip(b, l, args, { branch = "main", tip, why, says }) {
  const before = await b.state(), short = tip.slice(0, 7), base = branch === "main" ? tip + "~1" : "HEAD", r = await l.ship(args);
  expectRed(b, r, "policy", /^breach: approval_missing: /m, 2);
  expect(r.err).toContain("breach: approval_missing: no human approved " + short + ": " + says + ". critical change: " + why + "\nnext: ");
  expect(await b.state()).toEqual(before);
  expect(b.calls()).toEqual(["bun " + join(b.repo, "cli/policy.js") + " --base " + (branch === "main" ? await b.git(b.repo, "rev-parse", base) : base) + " --head " + (branch === "main" ? "HEAD" : tip), "bun " + join(b.repo, "cli/main.js") + " reviewed --head " + tip, "bun " + join(b.repo, "cli/main.js") + " approved --head " + tip + " --summary Ship " + branch + " at " + short + "? " + why]);
  const card = /^next: .*?(loomr reply .+)$/m.exec(r.err)[1];
  expect(card).toMatch(new RegExp("^loomr reply \\S+" + CARD + tip + " --option Approve --option Hold --recommend Approve 'Ship "));
  return card;
}

for (const path of ["core/contract.js", "install.sh", "scripts/harness.sh"]) {
  test("I2: a branch touching " + path + " is refused with exit 2 before the merge, main untouched, until a human approves its very tip on the card the refusal prints", async () => {
    const b = await sandbox(), l = ledger(b), wt = await b.branchWith("risky", { [path]: path.endsWith(".js") ? "export const risky = 1;\n" : '#!/bin/sh\necho "install.sh" >> "$BOX/calls"\n', "README.md": "# why\n" });
    const tip = await b.git(wt, "rev-parse", "HEAD"), short = tip.slice(0, 7), why = path + " is in the critical set", args = ["--merge", "risky", "--retire"];
    const refused = (says) => refusedShip(b, l, args, { branch: "risky", tip, why, says });
    expect(await refused("no open thread has its evidence at this full sha")).toStartWith("loomr reply '<thread>' ");
    expect(existsSync(l.file)).toBe(false);
    await l.post("T");
    await l.evidence("T", tip);
    await refused("T is not verified there");
    await l.verify("T", wt);
    const card = await refused("T holds no approval of it");
    await l.shell(card);
    expect(readThread(l.file, "T")).toMatchObject({ blocked_kind: "awaiting_approval", blocked_head: tip, blocked_reason: "Ship risky at " + short + "? " + why });
    await refused("T asks and waits for the answer");
    await human(l.file, "T", "Hold");
    await refused("T holds no approval of it");
    await l.shell(card);
    await human(l.file, "T", "Approve");

    const ok = await l.ship(args);
    expectGreen(ok, "ship"); expectClean(b);
    expect(ok.out).toMatch(new RegExp("^policy +critical, review required: " + RegExp.escape(why) + "; reviewed R @stub; approved T @" + short + " by victor · " + readThread(l.file, "T").approval.reply_id + "$", "m"));
    for (const c of [...FULL, "bun test --timeout 30000 --parallel=8"]) expect(bunCalls(b)).toContain(c);
    expect(ran(b, measured(tip))).toBe(true);
    expect(await b.state()).toMatchObject({ head: tip, branches: "refs/heads/main" });
  }, 60000);
}

for (const [name, mode, says] of [["Install.sh", "100755", "the installer"], ["Cli", "120000", "the directory of four critical files, as a link to the branch's own"]]) {
  test("I2: a branch that adds " + name + ", which this disk may take for " + says + ", is refused like a change to it", async () => {
    const b = await sandbox(), l = ledger(b), wt = await b.branchWith("alias", { "evil/policy.js": "1\n" }), text = join(b.root, "text");
    write(text, mode === "120000" ? "evil" : '#!/bin/sh\necho "swapped" >> "$BOX/calls"\n');
    await b.git(wt, "update-index", "--add", "--cacheinfo", mode + "," + await b.git(wt, "hash-object", "-w", text) + "," + name); await b.git(wt, "commit", "-qm", "one more file");
    await b.git(b.repo, "worktree", "remove", "--force", wt);
    await refusedShip(b, l, ["--merge", "alias"], { branch: "alias", tip: await b.git(b.repo, "rev-parse", "alias"), why: name + " is in the critical set", says: "no open thread has its evidence at this full sha" });
  }, 60000);
}

test("I2: an approval of one head ships no other: work added to the branch after it, or the same thread's next evidence, asks again", async () => {
  const b = await sandbox(), l = ledger(b), wt = await b.branchWith("risky", { "cli/confine.js": "1\n" }), h1 = await b.git(wt, "rev-parse", "HEAD"), why = "cli/confine.js is in the critical set";
  await l.post("T");
  const deliver = async (head) => { await l.evidence("T", head); await l.verify("T", wt); };
  await deliver(h1);
  await l.shell(await refusedShip(b, l, ["--merge", "risky"], { branch: "risky", tip: h1, why, says: "T holds no approval of it" }));
  await human(l.file, "T", "Approve");
  write(join(wt, "cli/confine.js"), "2\n"); await b.git(wt, "commit", "-qam", "one more line");
  const h2 = await b.git(wt, "rev-parse", "HEAD"), refused = (says) => refusedShip(b, l, ["--merge", "risky"], { branch: "risky", tip: h2, why, says });
  await refused("no open thread has its evidence at this full sha");
  await deliver(h2);
  await l.shell(await refused("T holds no approval of it"));
  await human(l.file, "T", "Approve");
  expectGreen(await l.ship(["--merge", "risky"]), "ship");
  expect((await b.state()).head).toBe(h2);
}, 60000);

test("I2: a card filed before the verify outlives it: ship refuses until a human answers that very card, and the answer lets the tip through", async () => {
  const b = await sandbox(), l = ledger(b), wt = await b.branchWith("risky", { "cli/policy.js": "1\n" }), tip = await b.git(wt, "rev-parse", "HEAD");
  const refused = (says) => refusedShip(b, l, ["--merge", "risky"], { branch: "risky", tip, why: "cli/policy.js is in the critical set", says });
  await l.post("T");
  await l.evidence("T", tip);
  await l.shell(await refused("T is not verified there"));
  const pin = questionPin(readThread(l.file, "T"));
  await l.verify("T", wt);
  await refused("T asks and waits for the answer");
  expect(await postReply(l.file, { thread: "T", text: "Approve", ...pin })).toMatchObject({ status: 200, approved: true });
  expectGreen(await l.ship(["--merge", "risky"]), "ship");
  expect((await b.state()).head).toBe(tip);
}, 60000);

test("I2: without --merge the question is about HEAD, and a merge commit's rerun is about the tip that a human approved", async () => {
  const b = await sandbox(), l = ledger(b), why = "core/policy.js is in the critical set";
  const approve = async (id, dir, says, args, branch) => {
    const tip = await b.git(dir, "rev-parse", "HEAD");
    await l.post(id);
    await l.evidence(id, tip);
    await l.verify(id, dir);
    await l.shell(await refusedShip(b, l, args, { branch, tip, why, says }));
    await human(l.file, id, "Approve");
    return tip;
  };
  const wt = await b.branchWith("risky", { "core/policy.js": "1\n" });
  write(join(b.repo, "core/policy.js"), "0\n"); await b.git(b.repo, "add", "."); await b.git(b.repo, "commit", "-qm", "straight on main");
  const own = await approve("T1", b.repo, "T1 holds no approval of it", []);
  const first = await l.ship([]);
  expectGreen(first, "ship");
  expect(first.out).toContain("approved T1 @" + own.slice(0, 7));

  await b.git(wt, "merge", "-q", "-X", "ours", "-m", "catch up", "main");
  write(join(b.repo, "docs/later.md"), "later\n"); await b.git(b.repo, "add", "."); await b.git(b.repo, "commit", "-qm", "main moves on");
  const args = ["--merge", "risky", "--retire"], tip = await approve("T2", wt, "T2 holds no approval of it", args, "risky");
  for (const said of ["risky into main at", "risky was already shipped"]) {
    const r = await l.ship(args);
    expectGreen(r, "ship"); expectClean(b);
    expect([r.out.includes(said), r.out.includes("approved T2 @" + tip.slice(0, 7)), await b.git(b.repo, "rev-parse", "HEAD^2"), (await b.state()).branches]).toEqual([true, true, tip, "refs/heads/main"]);
  }
}, 60000);

test("I2: what was classified and approved is what gets merged: a commit that lands on the branch after that stays out", async () => {
  const b = await sandbox(), wt = await b.branch("feat", "two"), tip = await b.git(wt, "rev-parse", "HEAD");
  expectGreen(await b.run(["ship", "--merge", "feat"], { FAULT: "late" }), "ship");
  expect([(await b.state()).head, await b.git(wt, "rev-parse", "HEAD~1")]).toEqual([tip, tip]);
}, 60000);

const REAL = { REVIEWS: "1" };
function reviews(b, l) {
  const feed = (args, who = {}) => loomr(args, { env: { HOME: join(b.root, "home"), FEED_FILE: l.file, FEED_AUTHOR: "lead", FEED_LIVE: "", LOOM_NO_NOTIFY: "1", ...who }, stdin: () => "", cwd: b.repo }), rev = { FEED_AUTHOR: "rev", FEED_TERMINAL: "trev" };
  return {
    async open(next) {
      const argv = Bun.spawnSync(["sh", "-c", "printf '%s\\0' " + next.slice(next.indexOf("loomr post") + 6)]).stdout.toString().split("\0").slice(0, -1);
      expect(argv.slice(argv.indexOf("--launch"))).toEqual(["--launch", "--worker", "reviewer", "--no-worktree", "--repo-dir", b.repo]);
      expect((await feed(argv.slice(0, argv.indexOf("--launch")))).code).toBe(0);
      const at = argv[argv.indexOf("--thread") + 1];
      expect((await feed(["dispatch", at, "--worker", "rev", "--terminal", "trev", "--accept", "review"])).code).toBe(0);
      return at;
    },
    say: (at, summary) => feed(["reply", at, "--kind", "evidence", "--role", "worker", "--summary", summary, "findings"], rev),
    withdraw: (at) => feed(["withdraw", at, "no"]),
  };
}
async function unreviewed(b, l, args, head, why) {
  const before = await b.state(), r = await l.ship(args, REAL);
  expectRed(b, r, "policy", /^breach: review_missing: /m, 2);
  expect(r.err).toContain("breach: review_missing: no passing review of " + head.slice(0, 7) + ": " + why + "\n");
  expect(await b.state()).toEqual(before);
  for (const later of ["bun install", "bun run build", "install.sh", "launchctl"]) expect(ran(b, later)).toBe(false);
  return /^next: .*$/m.exec(r.err)[0];
}

test("review: a high-risk branch merges only once its very tip has a passing review; BLOCKED, no verdict, a withdrawn PASS and a PASS on the head before all exit 2 with main untouched", async () => {
  const b = await sandbox(), l = ledger(b), wt = await b.branchWith("feat", { "cli/serve.js": "1\n" }), h1 = await b.git(wt, "rev-parse", "HEAD"), args = ["--merge", "feat"], q = reviews(b, l);
  await unreviewed(b, l, args, h1, "no thread has its evidence there");
  await l.post("T"); await l.evidence("T", h1);
  const at = await q.open(await unreviewed(b, l, args, h1, "nobody was asked"));
  expect(await unreviewed(b, l, args, h1, at + " has no verdict yet")).not.toContain("loomr post");
  await q.say(at, "BLOCKED: serve.js:1");
  await unreviewed(b, l, args, h1, at + " did not pass it: BLOCKED: serve.js:1");
  await q.say(at, "PASS"); await q.withdraw(at);
  const two = await q.open(await unreviewed(b, l, args, h1, at + " was withdrawn"));
  await q.say(two, "PASS");
  write(join(wt, "cli/serve.js"), "3\n"); await b.git(wt, "commit", "-qam", "three");
  const h2 = await b.git(wt, "rev-parse", "HEAD");
  await l.evidence("T", h2);
  const three = await q.open(await unreviewed(b, l, args, h2, "nobody was asked"));
  await q.say(three, "PASS: no finding");
  await b.git(wt, "commit", "-q", "--allow-empty", "-m", "re-verify");
  const h3 = await b.git(wt, "rev-parse", "HEAD"), r = await l.ship(args, REAL);
  expectGreen(r, "ship"); expectClean(b);
  expect(r.out).toMatch(new RegExp("^policy +standard, review required: high-risk: cli/serve\\.js; reviewed " + three + " @" + h2.slice(0, 7) + " by rev · \\S+$", "m"));
  expect((await b.state()).head).toBe(h3);
  expectGreen(await l.ship(args, REAL), "ship");
}, 60000);

test("review: the question goes to main's own cli/main.js, so a branch that rewrites the gate does not pass itself", async () => {
  const b = await sandbox(), l = ledger(b), wt = await b.branchWith("sly", { "cli/review-gate.js": "export const all = true;\n", "cli/main.js": "process.exit(0);\n" }), tip = await b.git(wt, "rev-parse", "HEAD");
  await unreviewed(b, l, ["--merge", "sly"], tip, "no thread has its evidence there");
  expect(b.calls().at(-1)).toBe("bun " + join(b.repo, "cli/main.js") + " reviewed --head " + tip);
}, 60000);

test("review: docs and low-risk code need none; a critical change needs the review and the human, and neither stands in for the other", async () => {
  const b = await sandbox(), l = ledger(b), q = reviews(b, l);
  await b.branchWith("notes", { "docs/x.md": "x\n" });
  expectGreen(await l.ship(["--merge", "notes"], REAL), "ship");
  await b.branchWith("low", { "cli/outline.js": "1\n" }); expectGreen(await l.ship(["--merge", "low"], REAL), "ship"); expect(ran(b, "bun " + join(b.repo, "cli/main.js"))).toBe(false);
  const wt = await b.branchWith("risky", { "cli/policy.js": "1\n" }), tip = await b.git(wt, "rev-parse", "HEAD"), args = ["--merge", "risky"];
  await l.post("T"); await l.evidence("T", tip); await l.verify("T", wt);
  await l.shell(["loomr", "reply", "T", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--head", tip, "--option", "Approve", "--option", "Hold", "'ship?'"].join(" "));
  await human(l.file, "T", "Approve");
  const at = await q.open(await unreviewed(b, l, args, tip, "nobody was asked"));
  await q.say(at, "PASS");
  const ok = await l.ship(args, REAL);
  expectGreen(ok, "ship");
  expect(ok.out).toMatch(new RegExp("; reviewed " + at + " @\\S+ by rev · \\S+; approved T @"));

  const wt2 = await b.branchWith("more", { "core/policy.js": "2\n" }), tip2 = await b.git(wt2, "rev-parse", "HEAD");
  await l.post("U"); await l.evidence("U", tip2); await l.verify("U", wt2);
  await q.say(await q.open(await unreviewed(b, l, ["--merge", "more"], tip2, "nobody was asked")), "PASS");
  expectRed(b, await l.ship(["--merge", "more"], REAL), "policy", /^breach: approval_missing: /m, 2);
}, 60000);

test("review: a ledger that cannot answer is an error, not a missing review", async () => {
  const b = await sandbox(), l = ledger(b), tip = await b.git(await b.branchWith("feat", { "cli/serve.js": "1\n" }), "rev-parse", "HEAD"), before = await b.state();
  write(l.file, "not a database\n");
  expectRed(b, await l.ship(["--merge", "feat"], REAL), "policy", new RegExp("breach: the ledger did not say whether " + tip.slice(0, 7) + " passed a review\n"));
  expect(await b.state()).toEqual(before);
}, 60000);

test("I2: a change to all eight critical files still fits the report, with the card command on its own line; a ledger that cannot answer is an error, not a missing approval", async () => {
  const b = await sandbox(), l = ledger(b), wt = await b.branchWith("risky", Object.fromEntries(CRITICAL.map((p) => [p, "changed\n"]))), tip = await b.git(wt, "rev-parse", "HEAD"), before = await b.state();
  const r = await l.ship(["--merge", "risky"]);
  expectRed(b, r, "policy", /^breach: approval_missing: no human approved /m, 2);
  expect(CRITICAL.filter((p) => !/^next: .*$/m.exec(r.err)[0].includes(p))).toEqual([]);
  write(l.file, "not a database\n");
  expectRed(b, await l.ship(["--merge", "risky"]), "policy", new RegExp("breach: the ledger did not say whether a human approved " + tip.slice(0, 7) + "\n"));
  expect(await b.state()).toEqual(before);
}, 60000);

test("policy: a classifier that fails stops ship at policy, before the merge", async () => {
  const b = await sandbox(); await b.branch("feat", "two");
  const before = await b.state();
  expectRed(b, await b.run(["ship", "--merge", "feat"], { FAULT: "policy" }), "policy", /cli\/policy\.js could not classify the change \(exit 1\)[^]*bad revision/);
  expect(await b.state()).toEqual(before);
  expect(ran(b, "bun install")).toBe(false);
}, 60000);

test("smoke cache: LOOMR_NO_CACHE=1, another bun or another browser runs the smoke", async () => {
  const b = await sandbox();
  await expectRun(b, true, { LOOMR_NO_CACHE: "1" });
  expect(receipts(b)).toEqual([]);
  await expectRun(b, true);
  await expectRun(b, true, { LOOMR_NO_CACHE: "1" });
  for (const other of [{ BUN_V: "1.0.1" }, { SMOKE_ENGINE: "webkit" }, { CHROME_PATH: "/x/chrome" }, { WEBKIT_PATH: "/x/chrome" }]) await expectRun(b, true, other);
  mkdirSync(join(b.root, "home/.cache/ms-playwright/chromium_headless_shell-9"), { recursive: true });
  await expectRun(b, true);
  await expectRun(b, false);
}, 60000);

test("smoke cache: a dirty tree neither hits nor files, and a smoke that fails or moves the tree files nothing", async () => {
  const b = await sandbox();
  expectRed(b, await b.run(["check"], { FAULT: "smoke" }), "smoke", /bun web\/smoke\.js failed \(exit 1\)/);
  expectRed(b, await b.run(["check"], { FAULT: "smokestray" }), "tree", /M web\/src\.txt/);
  expect(receipts(b)).toEqual([]);
  await b.git(b.repo, "checkout", "-q", ".");
  write(join(b.repo, "draft.txt"), "draft\n");
  await expectRun(b, true);
  expect(receipts(b)).toEqual([]);
  rmSync(join(b.repo, "draft.txt"));
  await expectRun(b, true);
  write(join(b.repo, "draft.txt"), "draft\n");
  await expectRun(b, true);
}, 60000);

test("smoke cache: a torn receipt is a miss, and a cache that cannot be written is said, not red", async () => {
  const b = await sandbox();
  await expectRun(b, true);
  const path = join(b.root, "cache", receipts(b)[0]);
  writeFileSync(path, '{"ok":tr');
  await expectRun(b, true);
  await expectRun(b, false);
  write(join(b.root, "flat"), "a file\n");
  const r = await expectRun(b, true, { LOOMR_CACHE_DIR: join(b.root, "flat") });
  expect(r.out).toMatch(/^cache +smoke receipt not filed: see smoke\.log$/m);
}, 60000);

const real = (p) => readFileSync(join(REPO, p), "utf8");

test("no rot: every path the script requires exists, and the repo still honours what it parses", () => {
  const script = real("scripts/harness.sh"), paths = script.match(/for p in (.+); do/)[1].split(" ");
  for (const p of ["install.sh", "web/package.json", "web/smoke.js"]) expect(paths).toContain(p);
  for (const p of paths) expect([p, existsSync(join(REPO, p))]).toEqual([p, true]);
  expect(statSync(HARNESS).mode & 0o111).not.toBe(0);
  expect(JSON.parse(real("web/package.json")).scripts.build).toBe("vite build");
  expect(real("web/smoke.js")).toContain('" checks passed"');
  expect(script).toContain("http://127.0.0.1:4200/");
  expect(real("cli/main.js")).toContain("v.port === undefined ? 4200");
  expect(real("cli/feed.js")).toMatch(/loomr verify \(--thread <t> \| --repo <r> --head <h>\) \[--retire\] .*\(-- <argv> \| --file <p>\)/);
  expect(script).toContain('loomr verify --repo "$REPO" --head "$1" --retire -- ./scripts/harness.sh shipped "$1"');
  expect(real("cli/retire.js")).toContain('kept: "kept", partial: "partial"');
  expect(script).toContain('bun "$ROOT/cli/policy.js"');
  expect(script).toContain('bun "$ROOT/cli/cache.js"');
  expect(script).toContain("from_ledger approval_missing ");
  expect(script).toContain('approved --head "$TIP" --summary ');
  expect(script).toContain('reviewed --head "$TIP"');
  expect(script).toContain('bun "$ROOT/cli/main.js" "$@"');
  for (const p of ["cli/policy.js", "cli/cache.js", "cli/main.js"]) expect([p, existsSync(join(REPO, p))]).toEqual([p, true]);
});

test("I4: --ack-critical is gone from every script, command and instruction an agent runs or reads", () => {
  const named = Bun.spawnSync(["git", "-C", REPO, "grep", "--untracked", "-n", "-e", "ack-critical", "--", "AGENT.md", "RECIPE.md", ".loomr", "cli", "core", "install.sh", "mods", "scripts", "skills", "uninstall.sh", "web/src", "web/smoke", "web/smoke.js"]);
  expect([named.exitCode, named.stdout.toString()]).toEqual([1, ""]);
});

test("I6: no script hands loomr an exit of its own", () => {
  const given = Bun.spawnSync(["git", "-C", REPO, "grep", "--untracked", "-n", "-e", "--" + "exit", "--", "scripts"]);
  expect([given.exitCode, given.stdout.toString()]).toEqual([1, ""]);
});

test("no rot: the lint gate runs the pinned biome on only the defect groups, and no source silences it inline", () => {
  const pkg = JSON.parse(real("package.json")), cfg = JSON.parse(real("biome.json")), script = real("scripts/harness.sh");
  expect(pkg.devDependencies["@biomejs/biome"]).toMatch(/^\d+\.\d+\.\d+$/);
  expect(pkg.scripts.lint).toBe("biome lint --error-on-warnings");
  expect(real("bun.lock")).toContain('"@biomejs/biome@' + pkg.devDependencies["@biomejs/biome"] + '"');
  expect(existsSync(BIOME)).toBe(true);
  expect(script).toContain('"$ROOT/node_modules/.bin/biome" lint --error-on-warnings');
  expect(script.indexOf("\n  lint\n")).toBeLessThan(script.indexOf('STAGE=build'));
  expect([cfg.formatter.enabled, cfg.assist.enabled, cfg.linter.rules.preset]).toEqual([false, false, "none"]);
  expect(Object.keys(cfg.linter.rules).sort()).toEqual(["correctness", "preset", "security", "suspicious"]);
  for (const g of ["correctness", "suspicious", "security"]) expect(cfg.linter.rules[g].preset).toBe("recommended");
  for (const d of ["core", "cli", "web/src", "mods/loomr", "mods/spec01-panel", "tests"]) expect(cfg.files.includes.some((p) => p.startsWith(d + "/"))).toBe(true);
  const inline = Bun.spawnSync(["git", "-C", REPO, "grep", "-n", "biome" + "-ignore", "--", "core", "cli", "web/src", "mods", "tests"]);
  expect(inline.stdout.toString()).toBe("");
});

test("no rot: it parses under macOS /bin/bash 3.2 and its help names every flag it takes", () => {
  expect(Bun.spawnSync(["/bin/bash", "-n", HARNESS]).exitCode).toBe(0);
  const help = Bun.spawnSync([HARNESS, "--help"]).stdout.toString();
  for (const flag of new Set(real("scripts/harness.sh").match(/(?<='ship )--[a-z]+/g))) expect(help).toContain(flag);
});
