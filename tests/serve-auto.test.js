// The auto loop in cli/serve.js and GET /api/auto/status, over temp feeds, a temp git repo and a fake hc.
import { test, expect, afterAll, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { serve } from "../cli/serve.js";

const servers = [];
afterAll(() => { for (const s of servers) s.stop(true); });

function setup(opts = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "serve-auto-"))), file = join(root, "state/feed-v2.jsonl");
  const env = { HOME: root, FEED_FILE: file, FEED_AUTHOR: "lead", LOOMR_CONFIG: join(root, "config.json"), LOOM_NO_NOTIFY: "1" }, live = [];
  const exec = async (cmd) => {
    if (cmd[0] === "git") { const r = Bun.spawnSync(cmd); return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() }; }
    return { code: 0, stdout: cmd[1] === "ls" ? JSON.stringify({ terminals: live.map((address) => ({ address, state: "live" })) }) : "{}", stderr: "" };
  };
  const server = serve({ port: 0, env, exec, chat: { watch() {}, async close() {} }, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0, autoTickMs: 0, ...opts });
  servers.push(server);
  const status = async (query = "") => { const r = await fetch("http://127.0.0.1:" + server.port + "/api/auto/status" + query); return [r.status, await r.json()]; };
  return { root, file, env, exec, live, server, status, cli: (...args) => run(args, { env, exec, stdin: () => "" }) };
}
const until = async (done) => { for (let i = 0; i < 300 && !(await done()); i++) await Bun.sleep(10); expect(await done()).toBe(true); };

test("serve ticks with { file, env, exec }, never two at once, and stops with the server", async () => {
  const calls = [];
  let going = 0, most = 0;
  const s = setup({ autoTickMs: 5, autoTick: async (o) => { calls.push(o); most = Math.max(most, ++going); await Bun.sleep(25); going--; } });
  await until(() => calls.length >= 3);
  expect(most).toBe(1);
  expect(Object.keys(calls[0]).sort()).toEqual(["env", "exec", "file"]);
  expect([calls[0].file, calls[0].env === s.env, calls[0].exec === s.exec]).toEqual([s.file, true, true]);
  s.server.stop(true);
  const n = calls.length;
  await Bun.sleep(60);
  expect(calls).toHaveLength(n);
});

test("a tick that throws is logged once per message and neither stops the loop nor serve", async () => {
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    let n = 0;
    const s = setup({ autoTickMs: 5, autoTick: () => { n++; throw new Error(n < 4 ? "first" : "second"); } });
    await until(() => n >= 6);
    s.server.stop(false);
    expect(log.mock.calls).toEqual([["loomr auto: first"], ["loomr auto: second"]]);
  } finally { log.mockRestore(); }
});

test("autoTickMs 0 never ticks", async () => {
  let n = 0;
  const s = setup({ autoTickMs: 0, autoTick: () => { n++; } });
  await Bun.sleep(40);
  expect(n).toBe(0);
  expect((await s.status())[0]).toBe(200);
});

test("GET /api/auto/status is live, per repo, and writes nothing", async () => {
  const s = setup();
  expect(await s.status()).toEqual([200, { ok: true, repos: [] }]);
  await s.cli("post", "--repo", "app", "--title", "Goal A", "--thread", "A", "--auto", "--owns", "src/");
  await s.cli("post", "--repo", "lib", "--title", "Goal B", "--thread", "B", "--tier", "L2");
  const [, { repos }] = await s.status();
  expect(repos).toMatchObject([{ repo: "app", stopped: null, wip: 0, limit: 2, next: { action: "launch", thread: "A" }, goals: [{ thread: "A", tier: "L0", owns: ["src/"], state: "ready" }] }, { repo: "lib", next: { action: "park_l2" } }]);
  await s.cli("dispatch", "A", "--worker", "w", "--terminal", "w1", "--accept", "go");
  s.live.push("w1");
  await s.cli("auto", "pause", "--repo", "app", "--reason", "freeze");
  const before = readFileSync(s.file, "utf8"), [code, one] = await s.status("?repo=app");
  expect([code, one]).toMatchObject([200, { ok: true, repos: [{ repo: "app", stopped: "paused: freeze", wip: 1, goals: [{ thread: "A", state: "running", attempts: [{ terminal: "w1", status: "running" }] }] }] }]);
  expect(one.repos).toHaveLength(1);
  expect(readFileSync(s.file, "utf8")).toBe(before);
  expect(await s.status("?repo=" + encodeURIComponent("../x"))).toMatchObject([400, { ok: false }]);
});

test("by default the loop is the reconciler itself: it finds the repo's checkout and takes the step", async () => {
  const s = setup({ autoTickMs: 20, autoTick: undefined });
  mkdirSync(join(s.root, "app"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main", join(s.root, "app")]);
  await s.cli("post", "--repo", "app", "--title", "Rotate keys", "--thread", "Z", "--tier", "L2");
  await until(async () => (await readEvents(s.file)).length > 1);
  await Bun.sleep(60);
  expect((await readEvents(s.file)).map((e) => [e.thread, e.kind, e.author])).toEqual([["Z", "intent", "lead"], ["Z", "blocked", "loomr-auto"]]);
  expect((await s.status())[1].repos).toMatchObject([{ repo: "app", stopped: null, next: { action: "noop" }, goals: [{ thread: "Z", state: "parked" }] }]);
});
