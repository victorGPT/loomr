import { test as bunTest, expect, afterAll } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const test = bunTest.concurrent;
const HARNESS = join(import.meta.dir, "../scripts/harness.sh"), ROOT = realpathSync(mkdtempSync(join(tmpdir(), "loomr-check-lane-")));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));
let made = 0;
const put = (path, text, mode) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); if (mode) chmodSync(path, mode); };
const BUN = `#!/bin/sh
case "$1 $2" in
*"/cli/cache.js "*) echo "$2" >> "$BOX/cache-calls"; shift; exec "$REAL_BUN" "$CACHE" "$@" ;;
"--version ") echo 1.0.0 ;;
"install --frozen-lockfile")
  [ ! -f install.sh ] || mkdir "$BOX/busy" 2> /dev/null || echo overlap >> "$BOX/overlap"
  mkdir -p node_modules/.bin; printf '#!/bin/sh\\necho "Checked 1 file in 1ms"\\n' > node_modules/.bin/biome; chmod +x node_modules/.bin/biome ;;
"run build") mkdir -p "$4"; echo page > "$4/index.html" ;;
"test --timeout") env > "$BOX/test-env"; printf " 1 pass\\n 0 fail\\n" ;;
"web/smoke.js ")
  env > "$BOX/smoke-env"
  echo "$PWD" >> "$BOX/ran"
  sleep "$NAP"
  rmdir "$BOX/busy"
  [ -z "$BREAK" ] || exit 1
  echo "3/3 checks passed" ;;
*) exit 64 ;;
esac
`;
function rig(trees = 1) {
  const box = join(ROOT, String(++made)), repo = join(box, "repo"), lock = join(box, "loomr-check.lock");
  const env = { BOX: box, REAL_BUN: process.execPath, CACHE: join(import.meta.dir, "../cli/cache.js"), HOME: box, PATH: join(box, "shims") + ":/usr/bin:/bin:/usr/sbin:/sbin", LOOMR_NO_CACHE: "1", NAP: "0.3", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" };
  const git = (...args) => { const r = Bun.spawnSync(["git", "-C", repo, ...args], { env: { ...env, PATH: process.env.PATH } }); if (r.exitCode) throw new Error(r.stderr.toString()); };
  put(join(box, "shims/bun"), BUN, 0o755); put(join(box, "shims/getconf"), '#!/bin/sh\necho "$BOX/"\n', 0o755);
  for (const f of ["install.sh", "package.json", "bun.lock", "biome.json", "web/package.json", "web/bun.lock", "web/smoke.js", "tests/public-surface.test.js"]) put(join(repo, f), "{}\n");
  put(join(repo, "web/dist/index.html"), "page\n"); put(join(repo, ".gitignore"), "node_modules/\n");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "one");
  const dirs = Array.from({ length: trees }, (_, i) => join(box, "wt" + i));
  for (const d of dirs) git("worktree", "add", "-q", "--detach", d);
  const start = (i = 0, extra = {}) => { mkdirSync(join(box, "tmp" + i), { recursive: true }); return Bun.spawn([HARNESS, "check"], { cwd: box, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, TMPDIR: join(box, "tmp" + i), LOOMR_ROOT: dirs[i], ...extra } }); };
  const end = async (p) => { const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]); return { out, err, code }; };
  const said = (name) => (existsSync(join(box, name)) ? readFileSync(join(box, name), "utf8") : "");
  return { box, lock, start, end, said, check: async (i, extra) => end(start(i, extra)), hold: (owner) => put(join(lock, "owner"), owner + "\n"), ran: () => said("ran").split("\n").filter(Boolean).length };
}
const green = (r) => expect([r.code, r.err, /^smoke +3\/3 checks passed$/m.test(r.out)]).toEqual([0, "", true]);
const born = (pid) => Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { env: { PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" } }).stdout.toString().replace(/\n$/, "");
const until = async (ok) => { for (let i = 0; i < 400 && !ok(); i++) await Bun.sleep(50); expect(ok()).toBe(true); };

test("worktrees that check at once, each with a TMPDIR of its own, run whole one after another, from the install to the smoke, and leave no lock", async () => {
  const r = rig(4);
  for (const one of await Promise.all([0, 1, 2, 3].map((i) => r.check(i)))) green(one);
  expect([r.ran(), r.said("overlap"), existsSync(r.lock)]).toEqual([4, "", false]);
}, 60000);

test("a lock whose owner died, or whose pid now belongs to another process, is taken over by one waiter at a time", async () => {
  const gone = Bun.spawnSync(["true"]).pid;
  for (const owner of [gone + " Thu Jan  1 00:00:00 1970", process.pid + " Thu Jan  1 00:00:00 1970", "junk"]) {
    const r = rig(3);
    r.hold(owner);
    for (const one of await Promise.all([0, 1, 2].map((i) => r.check(i)))) green(one);
    expect([owner, r.ran(), r.said("overlap"), existsSync(r.lock)]).toEqual([owner, 3, "", false]);
  }
}, 60000);

test("a lock nobody signed is taken over after a few seconds", async () => {
  const r = rig();
  mkdirSync(r.lock);
  green(await r.check());
  expect(existsSync(r.lock)).toBe(false);
}, 60000);

test("a live owner is waited for, and past LOOMR_CHECK_WAIT the check is red, names it and leaves its lock alone", async () => {
  const r = rig(), owner = process.pid + " " + born(process.pid);
  r.hold(owner);
  const red = await r.check(0, { LOOMR_CHECK_WAIT: "2" });
  expect([red.code, red.out]).toEqual([2, ""]);
  expect(red.err).toContain("RED check · stage: lane\nbreach: another check still runs (pid " + process.pid + ", " + r.lock + ")");
  expect([r.ran(), readFileSync(join(r.lock, "owner"), "utf8")]).toEqual([0, owner + "\n"]);
  r.hold("junk"); mkdirSync(join(r.lock, "reap"));
  expect((await r.check(0, { LOOMR_CHECK_WAIT: "2" })).err).toContain("(pid junk, " + r.lock + ")");
  rmSync(join(r.lock, "reap"), { recursive: true }); r.hold(owner);
  const waits = r.start();
  await Bun.sleep(2500);
  expect([waits.exitCode, r.ran()]).toEqual([null, 0]);
  rmSync(r.lock, { recursive: true });
  green(await r.end(waits));
}, 60000);

test("a smoke that fails and a check that is told to stop both give the lock back, the second once its smoke ended", async () => {
  const r = rig(), red = await r.check(0, { BREAK: "1" });
  expect([red.code, existsSync(r.lock)]).toEqual([1, false]);
  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]]) {
    const runs = r.ran(), p = r.start(0, { NAP: "1" });
    await until(() => r.ran() > runs);
    p.kill(signal);
    await Bun.sleep(200);
    expect([signal, existsSync(r.lock)]).toEqual([signal, true]);
    expect([signal, (await r.end(p)).code, existsSync(r.lock), existsSync(join(r.box, "busy"))]).toEqual([signal, code, false, false]);
  }
}, 60000);

test("LOOMR_SMOKE_JOBS reaches the smoke and only the smoke; every other LOOMR_ variable stays out of both", async () => {
  const r = rig(), loomr = (name) => r.said(name).split("\n").filter((l) => /^(?:LOOMR|LOOM|FEED|HC)_/.test(l));
  green(await r.check(0, { LOOMR_SMOKE_JOBS: "2", LOOMR_SMOKE_SCENE: "phone", FEED_FILE: "/real.db" }));
  expect([loomr("smoke-env"), loomr("test-env")]).toEqual([["LOOMR_SMOKE_JOBS=2"], []]);
  green(await r.check());
  expect(loomr("smoke-env")).toEqual([]);
}, 60000);

test("a check that waited for another's check of the same tree takes its receipt and runs none of its own", async () => {
  const r = rig(2), cached = { LOOMR_NO_CACHE: "", LOOMR_CACHE_DIR: join(r.box, "cache") }, gets = () => r.said("cache-calls").split("\n").filter((l) => l === "get").length;
  r.hold(process.pid + " " + born(process.pid));
  const both = [0, 1].map((i) => r.start(i, cached));
  await until(() => gets() === 2);
  expect(r.ran()).toBe(0);
  rmSync(r.lock, { recursive: true });
  const ended = await Promise.all(both.map(r.end));
  expect(ended.map((e) => [e.code, e.err])).toEqual([[0, ""], [0, ""]]);
  expect(ended.map((e) => /^check +cached [0-9a-f]{12} \(1 pass 0 fail, 3\/3 checks passed\)$/m.test(e.out)).sort()).toEqual([false, true]);
  expect([r.ran(), gets(), existsSync(r.lock)]).toEqual([1, 5, false]);
}, 60000);

test("LOOMR_CHECK_LOCK names another lock: a check that takes it does not wait for the machine's", async () => {
  const r = rig(), own = join(r.box, "own.lock"), owner = process.pid + " " + born(process.pid);
  r.hold(owner);
  green(await r.check(0, { LOOMR_CHECK_LOCK: own, LOOMR_CHECK_WAIT: "1" }));
  expect([existsSync(own), readFileSync(join(r.lock, "owner"), "utf8")]).toEqual([false, owner + "\n"]);
}, 60000);
