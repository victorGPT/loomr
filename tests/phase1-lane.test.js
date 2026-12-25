import { test as bunTest, expect, afterAll } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const test = bunTest.concurrent;
const REPO = join(import.meta.dir, ".."), HARNESS = join(REPO, "scripts/harness.sh"), ROOT = realpathSync(mkdtempSync(join(tmpdir(), "loomr-phase1-")));
const servers = [];
afterAll(async () => { await Promise.all(servers.map((s) => s.stop(true))); rmSync(ROOT, { recursive: true, force: true }); });
let made = 0;
const put = (path, text, mode) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); if (mode) chmodSync(path, mode); };
const SHIMS = {
  bun: `#!/bin/sh
case "$1 $2" in
*"/cli/cache.js "*) echo "$2" >> "$BOX/cache-calls"; shift; exec "$REAL_BUN" "$REAL/cli/cache.js" "$@" ;;
*"/cli/policy.js "*) shift; exec "$REAL_BUN" "$REAL/cli/policy.js" "$@" ;;
*"/cli/main.js reviewed") echo "reviewed R @stub" ;;
"--version ") echo 1.0.0 ;;
"install --frozen-lockfile") mkdir -p node_modules/.bin; printf '#!/bin/sh\\necho "Checked 1 file in 1ms"\\n' > node_modules/.bin/biome; chmod +x node_modules/.bin/biome ;;
"run build") mkdir -p "$4"; echo page > "$4/index.html" ;;
"test --timeout")
  echo "$(git rev-parse HEAD) $(git -C "$BOX/repo" rev-parse main) $PWD" >> "$BOX/suites"
  case "$FAULT" in
  moved) git -C "$BOX/repo" commit -q --allow-empty -m meanwhile ;;
  overtake) git -C "$BOX/repo" merge -q feat; git -C "$BOX/repo" commit -q --allow-empty -m meanwhile ;;
  dirty) echo '{"edited": 1}' > "$BOX/repo/package.json" ;;
  untracked) echo new > "$BOX/repo/new.txt" ;;
  switch) git -C "$BOX/repo" checkout -q -b other ;;
  broken) echo junk > "$BOX/repo/.git/index" ;;
  esac
  sleep "$NAP"
  [ "$FAULT" != red ] || { printf " 1 fail\\n"; exit 1; }
  printf " 1 pass\\n 0 fail\\n" ;;
"web/smoke.js ") echo "3/3 checks passed" ;;
*) exit 64 ;;
esac
`,
  getconf: '#!/bin/sh\necho "$BOX/"\n',
  gh: "#!/bin/sh\nexit 0\n",
  launchctl: '#!/bin/sh\necho restart >> "$BOX/effects"\n',
  loomr: '#!/bin/sh\necho "$PWD: $*" >> "$BOX/loomr-calls"\n',
};
function rig() {
  const box = join(ROOT, String(++made)), repo = join(box, "repo"), wt = join(box, "wt"), lock = join(box, "loomr-check.lock"), gets = [];
  const env = { BOX: box, REAL: REPO, REAL_BUN: process.execPath, HOME: box, NAP: "0", PATH: join(box, "shims") + ":/usr/bin:/bin:/usr/sbin:/sbin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
  const git = (dir, ...args) => { const r = Bun.spawnSync(["git", "-C", dir, ...args], { env: { ...env, PATH: process.env.PATH } }); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
  const commit = (dir, files) => { for (const [p, text] of Object.entries(files)) put(join(dir, p), text); git(dir, "add", "."); git(dir, "commit", "-qm", "edit " + Object.keys(files).join(" ")); return git(dir, "rev-parse", "HEAD"); };
  for (const [name, text] of Object.entries(SHIMS)) put(join(box, "shims", name), text, 0o755);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  const files = Object.fromEntries(["package.json", "bun.lock", "biome.json", "web/package.json", "web/bun.lock", "web/smoke.js", "tests/public-surface.test.js"].map((f) => [f, "{}\n"]));
  commit(repo, { ...files, "README.md": "one\n", "web/dist/index.html": "page\n", ".gitignore": "node_modules/\n", "install.sh": 'pwd -P >> "$BOX/install-cwd"\necho install >> "$BOX/effects"\n' });
  git(repo, "worktree", "add", "-q", "-b", "feat", wt);
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => { gets.push(req.method); return new Response("page\n"); } });
  servers.push(server);
  const start = (args, extra = {}) => Bun.spawn([HARNESS, ...args], { cwd: box, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, LOOMR_LOG_BASE: box, LOOMR_CACHE_DIR: join(box, "cache"), LOOMR_ROOT: repo, LOOMR_LIVE_URL: server.url.href, LOOMR_LIVE_WAIT: "1", ...extra } });
  const end = async (p) => { const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code }; };
  const lines = (name) => (existsSync(join(box, name)) ? readFileSync(join(box, name), "utf8").split("\n").filter(Boolean) : []);
  const state = () => ({ main: git(repo, "rev-parse", "main"), reflog: git(repo, "reflog", "main"), refs: git(repo, "show-ref"), worktrees: git(repo, "worktree", "list", "--porcelain"), status: git(repo, "status", "--porcelain"), effects: lines("effects"), locked: existsSync(lock) });
  return { box, repo, wt, lock, gets, git, commit, start, end, lines, state, run: (args, extra) => end(start(args, extra)), check: (extra) => end(start(["check"], { LOOMR_ROOT: wt, ...extra })), hold: () => put(join(lock, "owner"), process.pid + " " + born(process.pid) + "\n") };
}
const born = (pid) => Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { env: { PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" } }).stdout.toString().replace(/\n$/, "");
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await Bun.sleep(50); expect(ok()).toBe(true); };
const green = (r) => expect([r.code, r.err]).toEqual([0, ""]);
const SHIP = ["ship", "--merge", "feat"], CODE = { "tests/a.test.js": "two\n" }, HIT = /^check +cached [0-9a-f]{12} \(1 pass 0 fail, 3\/3 checks passed\)$/m;

test("a branch that passed the check in its own worktree ships on that receipt: nothing runs again, and main becomes that very commit", async () => {
  const r = rig(), tip = r.commit(r.wt, CODE);
  green(await r.check());
  expect(r.lines("suites")).toHaveLength(1);
  const shipped = await r.run([...SHIP, "--retire"]);
  green(shipped);
  expect(shipped.out).toMatch(HIT);
  expect([r.lines("suites").length, r.gets, r.lines("effects")]).toEqual([1, ["GET"], ["install", "restart"]]);
  expect(r.lines("loomr-calls")).toEqual([r.repo + ": verify --repo loomr --head " + tip + " --retire --summary shipped: gate green, page live -- git merge-base --is-ancestor " + tip + " refs/heads/main"]);
  expect(r.state()).toMatchObject({ main: tip, status: "", locked: false, refs: tip + " refs/heads/main" });
  expect(r.state().worktrees.match(/^worktree /gm)).toHaveLength(1);
}, 60000);

test("a branch that main has moved past is merged in a candidate, gated there while main stands still, and main then takes that commit", async () => {
  const r = rig(), tip = r.commit(r.wt, CODE), base = r.commit(r.repo, { "tests/b.test.js": "main\n" });
  green(await r.run(SHIP));
  const now = r.state(), [gated, mainThen, where] = r.lines("suites")[0].split(" ");
  expect([gated, mainThen, where.endsWith("/work/cand"), existsSync(where)]).toEqual([now.main, base, true, false]);
  expect(r.git(r.repo, "log", "-1", "--format=%P %s")).toBe(base + " " + tip + " Merge branch 'feat'");
  expect([now.status, now.locked, now.worktrees.match(/^worktree /gm).length]).toEqual(["", false, 2]);
  const again = await r.run(SHIP);
  green(again);
  expect(again.out).toMatch(HIT);
  expect([r.state().main, r.lines("suites").length]).toEqual([now.main, 1]);
}, 60000);

test("a red gate, a conflict or a signal leaves main, its reflog, the branches and the worktrees as they were, and installs nothing", async () => {
  for (const [how, code, stage] of [["red", 1, "test"], ["conflict", 1, "merge"], ["signal", 143, null]]) for (const diverged of [false, true]) {
    if (how === "conflict" && !diverged) continue;
    const r = rig();
    r.commit(r.wt, CODE);
    if (diverged) r.commit(r.repo, how === "conflict" ? { "tests/a.test.js": "other\n" } : { "tests/b.test.js": "main\n" });
    const before = r.state(), p = r.start(SHIP, how === "signal" ? { NAP: "1" } : { FAULT: how });
    if (how === "signal") { await until(() => r.lines("suites").length === 1); p.kill("SIGTERM"); }
    const ended = await r.end(p);
    expect([how, diverged, ended.code, ended.out]).toEqual([how, diverged, code, ""]);
    if (stage) expect(ended.err).toContain("RED ship · stage: " + stage + "\n");
    expect(ended.err).not.toContain("undone");
    expect([how, diverged, r.state()]).toEqual([how, diverged, before]);
  }
}, 60000);

test("main that moved while the candidate was gated is not overwritten: the ship is red and installs nothing", async () => {
  const r = rig();
  r.commit(r.wt, CODE);
  const red = await r.run(SHIP, { FAULT: "moved" }), now = r.state();
  expect([red.code, red.err.match(/stage: .+\nbreach: .+/)[0]]).toEqual([1, expect.stringMatching(/^stage: main\nbreach: main cannot fast-forward to [0-9a-f]{7}, /)]);
  expect(r.git(r.repo, "log", "-1", "--format=%s")).toBe("meanwhile");
  expect([now.effects, now.locked, now.worktrees.match(/^worktree /gm).length]).toEqual([[], false, 2]);
}, 60000);

test("a main checkout that changes while the candidate is gated is red at main, and nothing unverified is installed", async () => {
  const LEFT = /breach: .+\/repo is no longer a clean checkout of main$/m, MOVED = /breach: main is not [0-9a-f]{7}, the commit that passed: it moved meanwhile$/m;
  for (const [how, fault, breach] of [["rerun", "moved", MOVED], ["overtake", "overtake", MOVED], ["dirty", "dirty", LEFT], ["untracked", "untracked", LEFT], ["switch", "switch", LEFT], ["broken", "broken", LEFT]]) {
    const r = rig(), tip = r.commit(r.wt, CODE), base = r.git(r.repo, "rev-parse", "main");
    if (how === "rerun") r.git(r.repo, "merge", "-q", "feat");
    const red = await r.run([...SHIP, "--retire"], { FAULT: fault });
    expect([how, red.code, red.out, red.err.match(/stage: .+/)?.[0]]).toEqual([how, 1, "", "stage: main"]);
    expect(red.err).toMatch(breach);
    expect([how, r.lines("effects"), r.lines("loomr-calls"), r.gets, existsSync(r.lock)]).toEqual([how, [], [], [], false]);
    expect([how, r.git(r.repo, "worktree", "list", "--porcelain").match(/^worktree /gm).length]).toEqual([how, 2]);
    if (breach === LEFT) expect([how, r.git(r.repo, "rev-parse", "main")]).toEqual([how, base]);
    else expect([how, r.git(r.repo, "rev-parse", "main~1")]).toEqual([how, tip]);
    if (how === "switch") expect(r.git(r.repo, "rev-parse", "other")).toBe(base);
  }
}, 60000);

test("install.sh runs in main's checkout, never in the candidate the gate ran in and ship has removed", async () => {
  for (const [how, files, diverged] of [["fast-forward", CODE, false], ["merge", CODE, true], ["docs", { "README.md": "two\n" }, true]]) {
    const r = rig();
    r.commit(r.wt, files);
    if (diverged) r.commit(r.repo, { "tests/b.test.js": "main\n" });
    const shipped = await r.run(SHIP);
    expect([how, shipped.code, shipped.err, r.lines("install-cwd")]).toEqual([how, 0, "", [r.repo]]);
    expect([how, existsSync(r.lines("suites")[0].split(" ")[2])]).toEqual([how, false]);
  }
}, 60000);

test("a red ship checks the direct worker's branch out again only while main's checkout is as ship left it", async () => {
  for (const [fault, at, status] of [["red", "feat", ""], ["switch", "other", ""], ["dirty", "main", "M package.json"], ["untracked", "main", "?? new.txt"]]) {
    const r = rig();
    r.commit(r.wt, CODE);
    r.git(r.repo, "worktree", "remove", r.wt);
    r.git(r.repo, "checkout", "-q", "feat");
    const red = await r.run(SHIP, { FAULT: fault });
    expect([fault, red.code, r.git(r.repo, "symbolic-ref", "--short", "HEAD"), r.state().status, r.lines("effects")]).toEqual([fault, 1, at, status, []]);
    expect(red.err).toContain(at === "feat" ? "restored: feat is checked out again" : "NOT RESTORED: " + r.repo + " is no longer a clean checkout of main");
  }
}, 60000);

test("a ship and a check of one tree share the lane: whichever waits takes the other's receipt, so the suites run once", async () => {
  const r = rig(), tip = r.commit(r.wt, CODE);
  r.hold();
  const both = [r.start(SHIP), r.start(["check"], { LOOMR_ROOT: r.wt })];
  await until(() => r.lines("cache-calls").filter((c) => c === "get").length === 2);
  expect([r.lines("suites"), r.state().main === tip]).toEqual([[], false]);
  rmSync(r.lock, { recursive: true });
  const ended = await Promise.all(both.map(r.end));
  ended.forEach(green);
  expect(ended.map((e) => HIT.test(e.out)).sort()).toEqual([false, true]);
  expect([r.lines("suites").length, r.state().main, r.state().locked]).toEqual([1, tip, false]);
}, 60000);

test("a receipt and the docs gate need no lane: neither waits for a check that holds it", async () => {
  const r = rig();
  r.commit(r.wt, CODE);
  green(await r.check());
  r.hold();
  expect((await r.check({ LOOMR_CHECK_WAIT: "0" })).out).toMatch(HIT);
  const docs = rig(), tip = docs.commit(docs.wt, { "README.md": "two\n" });
  docs.hold();
  green(await docs.run(SHIP, { LOOMR_CHECK_WAIT: "0" }));
  expect([docs.state().main, docs.state().locked]).toEqual([tip, true]);
}, 60000);

test("verify outlives a full wait for the lane, so a queued check is never killed for waiting", async () => {
  const { VERIFY_LIMIT_MS } = await import("../cli/commands.js"), wait = Number(readFileSync(HARNESS, "utf8").match(/LOOMR_CHECK_WAIT:-(\d+)/)[1]);
  expect(wait).toBe(1800);
  expect(VERIFY_LIMIT_MS).toBeGreaterThanOrEqual((wait + 900) * 1000);
});
