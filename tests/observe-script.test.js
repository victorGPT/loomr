import { test, expect, afterEach } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { closeDb, openDb } from "../cli/db.js";
import { handler } from "../cli/serve.js";

const SCRIPT = join(import.meta.dir, "..", "scripts", "observe.sh");
const cleanup = [];

afterEach(() => {
  while (cleanup.length) cleanup.pop()();
});

function makeSandbox({ failCliSubcmd = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "observe-script-"));
  const observeLog = join(dir, "observe.json");
  const allLog = join(dir, "all.jsonl");
  const bin = join(dir, "fake-loomr");
  const dbPath = join(dir, "loomr.db");
  const db = openDb(dbPath);
  closeDb(dbPath);
  void db;
  writeFileSync(
    bin,
    `#!/usr/bin/env bun
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_ALL_LOG, JSON.stringify(args) + "\\n");
if (args[0] === "observe") {
  writeFileSync(process.env.FAKE_LOG, JSON.stringify(args));
  process.exit(Number(process.env.FAKE_EXIT ?? 0));
}
if (process.env.FAKE_FAIL_SUBCMD && args[0] === process.env.FAKE_FAIL_SUBCMD) {
  console.error("injected cli failure on " + args[0]);
  process.exit(Number(process.env.FAKE_CLI_EXIT ?? 1));
}
process.exit(0);
`,
  );
  chmodSync(bin, 0o755);
  cleanup.push(() => {
    closeDb(dbPath);
    rmSync(dir, { recursive: true, force: true });
  });
  const readCalls = () => (existsSync(observeLog) ? JSON.parse(readFileSync(observeLog, "utf8")) : null);
  const readAllCalls = () =>
    existsSync(allLog)
      ? readFileSync(allLog, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  const baseEnv = {
    LOOMR_BIN: bin,
    FAKE_LOG: observeLog,
    FAKE_ALL_LOG: allLog,
    FAKE_FAIL_SUBCMD: failCliSubcmd,
    FEED_FILE: dbPath,
    LOOMR_OBSERVE_WAIT_S: "0",
    LOOMR_OBSERVE_SOAK_S: "0",
    LOOMR_OBSERVE_POLL_MS: "40",
  };
  return { dir, observeLog, allLog, bin, dbPath, readCalls, readAllCalls, baseEnv };
}

function startMock(overrides = {}, { port = 0, head = "f167f96000000000000000000000000000000000" } = {}) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(req) {
      const url = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      if (host.startsWith("evil.example")) {
        return overrides.evilHost ? overrides.evilHost(req) : new Response("host not allowed", { status: 403 });
      }
      if (url.pathname === "/api/health") {
        return overrides.health
          ? overrides.health(req)
          : Response.json({
              ok: true,
              version: "0.3.0",
              head,
              build: "mock-build",
              observing: 1,
              errors_5xx: 0,
              client_errors: 0,
              last_error: null,
            });
      }
      if (url.pathname === "/api/state") {
        return overrides.state ? overrides.state(req) : Response.json({ repo: null, threads: [] });
      }
      if (url.pathname === "/api/state/stream") {
        return overrides.sse
          ? overrides.sse(req)
          : new Response('retry: 1000\n\ndata: {"etag":"e1","termEtag":"t1","build":"mock-build"}\n\n', {
              status: 200,
              headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
            });
      }
      if (url.pathname === "/api/orch/list") {
        return overrides.orch ? overrides.orch(req) : Response.json({ ok: true, repo: null, orchestrators: [] });
      }
      if (url.pathname === "/") {
        return overrides.root
          ? overrides.root(req)
          : new Response("<!doctype html><html><body><div>Loomr live</div></body></html>", {
              status: 200,
              headers: { "content-type": "text/html" },
            });
      }
      return new Response("not found", { status: 404 });
    },
  });
  cleanup.push(() => server.stop(true));
  return { server, url: `http://127.0.0.1:${server.port}` };
}

async function runScript(env, { cwd } = {}) {
  const proc = Bun.spawn([SCRIPT], {
    cwd,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? tmpdir(), TMPDIR: env.TMPDIR ?? tmpdir(), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

function flagValue(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : null;
}

function makeGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), "observe-git-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const r = Bun.spawnSync(["git", ...args], {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (r.exitCode !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr.toString());
    return r.stdout.toString().trim();
  };
  git("init", "-q");
  const commit = (relPath, content, msg) => {
    const full = join(dir, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
    git("add", relPath);
    git("commit", "-q", "-m", msg);
    return git("rev-parse", "HEAD");
  };
  return { dir, git, commit };
}

test("exits 2 without calling LOOMR_BIN when LOOMR_THREAD or LOOMR_HEAD is missing", async () => {
  const sb = makeSandbox();
  for (const env of [
    { ...sb.baseEnv, LOOMR_HEAD: "abcdef1" },
    { ...sb.baseEnv, LOOMR_THREAD: "T1" },
    { ...sb.baseEnv, LOOMR_THREAD: "", LOOMR_HEAD: "abcdef1" },
  ]) {
    const r = await runScript(env);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("LOOMR_THREAD");
    expect(sb.readCalls()).toBeNull();
  }
});

test("runs observe ok with structured witness and url against a real serve handler", async () => {
  const sb = makeSandbox();
  const liveHead = "f167f96a1b2c3d4e5f60718293a4b5c6d7e8f901";
  const h = handler({
    env: { FEED_FILE: sb.dbPath, LOOMR_CONFIG: join(sb.dir, "config.json"), HOME: sb.dir, LOOMR_NO_UPDATE_CHECK: "1" },
    exec: async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" }),
    chat: { watch: () => {}, close: async () => {} },
    liveHead,
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h });
  cleanup.push(() => {
    server.stop(true);
    h.close();
  });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const r = await runScript({
    ...sb.baseEnv,
    LOOMR_OBSERVE_URL: `${baseUrl}///`,
    LOOMR_THREAD: "tmxyy3fmwc9",
    LOOMR_HEAD: "f167f96",
  });
  expect(r.code).toBe(0);
  const args = sb.readCalls();
  expect(args.slice(0, 5)).toEqual(["observe", "ok", "tmxyy3fmwc9", "--head", "f167f96"]);
  expect(flagValue(args, "--url")).toBe(`${baseUrl}/api/health`);
  const witness = JSON.parse(flagValue(args, "--witness"));
  expect(witness).toEqual({
    head: liveHead,
    l1: { health: 200, state: 200, orch: 200, root: 200, evil_host: 403, db: "ok", sse: "ok", cli: "ok" },
    l2: "pass",
    soak_s: 0,
    errors_5xx: 0,
    client_errors: 0,
  });
  const cliCalls = sb.readAllCalls().filter((c) => c[0] !== "observe");
  expect(cliCalls).toEqual([
    ["ls", "--limit", "5"],
    ["brief"],
    ["search", "loomr", "--limit", "1"],
  ]);
});

test("I1_NO_STALE_GREEN: Boot Gate waits across ECONNREFUSED + 2 stale-head polls then succeeds on head switch; times out with drift when stale", async () => {
  const sb = makeSandbox();
  const targetHead = "1111111222222233333334444444555555566666";
  const staleHead = "deadbeef00000000000000000000000000000000";

  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  const port = probe.port;
  probe.stop(true);

  let healthCalls = 0;
  const runPromise = runScript({
    ...sb.baseEnv,
    LOOMR_OBSERVE_URL: `http://127.0.0.1:${port}`,
    LOOMR_OBSERVE_WAIT_S: "5",
    LOOMR_OBSERVE_POLL_MS: "50",
    LOOMR_OBSERVE_SOAK_S: "0",
    LOOMR_THREAD: "T-BOOT-OK",
    LOOMR_HEAD: targetHead,
  });

  await Bun.sleep(120);
  startMock(
    {
      health: () => {
        healthCalls++;
        const head = healthCalls <= 2 ? staleHead : targetHead;
        return Response.json({
          ok: true,
          version: "0.3.0",
          head,
          build: "b1",
          observing: 1,
          errors_5xx: 0,
          client_errors: 0,
          last_error: null,
        });
      },
    },
    { port },
  );

  const okRes = await runPromise;
  expect(okRes.code).toBe(0);
  expect(healthCalls).toBeGreaterThanOrEqual(3);
  const okArgs = sb.readCalls();
  expect(okArgs.slice(0, 5)).toEqual(["observe", "ok", "T-BOOT-OK", "--head", targetHead]);
  expect(JSON.parse(flagValue(okArgs, "--witness")).head).toBe(targetHead);

  const sbStale = makeSandbox();
  const staleServer = startMock({}, { head: staleHead });
  const driftRes = await runScript({
    ...sbStale.baseEnv,
    LOOMR_OBSERVE_URL: staleServer.url,
    LOOMR_OBSERVE_WAIT_S: "0.15",
    LOOMR_OBSERVE_POLL_MS: "40",
    LOOMR_THREAD: "T-STALE",
    LOOMR_HEAD: targetHead,
  });
  expect(driftRes.code).toBe(0);
  const driftArgs = sbStale.readCalls();
  expect(driftArgs.slice(0, 5)).toEqual(["observe", "drift", "T-STALE", "--head", targetHead]);
  expect(flagValue(driftArgs, "--dead-end")).toContain("stale head");
  expect(flagValue(driftArgs, "--dead-end")).toContain(staleHead);

  const sbNull = makeSandbox();
  const nullServer = startMock({}, { head: null });
  await runScript({
    ...sbNull.baseEnv,
    LOOMR_OBSERVE_URL: nullServer.url,
    LOOMR_OBSERVE_WAIT_S: "0",
    LOOMR_THREAD: "T-NULL-DENY",
    LOOMR_HEAD: targetHead,
  });
  expect(sbNull.readCalls().slice(0, 2)).toEqual(["observe", "drift"]);
  expect(flagValue(sbNull.readCalls(), "--dead-end")).toContain("null head");

  await runScript({
    ...sbNull.baseEnv,
    LOOMR_OBSERVE_URL: nullServer.url,
    LOOMR_OBSERVE_WAIT_S: "0",
    LOOMR_OBSERVE_ALLOW_DEV_HEAD: "1",
    LOOMR_THREAD: "T-NULL-ALLOW",
    LOOMR_HEAD: targetHead,
  });
  expect(sbNull.readCalls().slice(0, 2)).toEqual(["observe", "ok"]);
  expect(JSON.parse(flagValue(sbNull.readCalls(), "--witness")).head).toBeNull();

  const repo = makeGitRepo();
  const c1 = repo.commit("README.md", "v1\n", "c1");
  const c2 = repo.commit("README.md", "v2\n", "c2");
  const sbAnc = makeSandbox();
  const ancServer = startMock({}, { head: c2 });
  await runScript(
    {
      ...sbAnc.baseEnv,
      LOOMR_OBSERVE_URL: ancServer.url,
      LOOMR_THREAD: "T-ANC",
      LOOMR_HEAD: c1,
    },
    { cwd: repo.dir },
  );
  expect(sbAnc.readCalls().slice(0, 2)).toEqual(["observe", "ok"]);
  expect(JSON.parse(flagValue(sbAnc.readCalls(), "--witness")).head).toBe(c2);
});

test("I2_5XX_DRIFT: errors_5xx > 0 or client_errors > 0 after soak files observe drift with last_error in --dead-end", async () => {
  const head = "2222222333333344444445555555666666677777";

  const sb5xx = makeSandbox();
  let calls5xx = 0;
  const s5xx = startMock({
    health: () => {
      calls5xx++;
      const bad = calls5xx >= 3;
      return Response.json({
        ok: true,
        version: "0.3.0",
        head,
        build: "b1",
        observing: 1,
        errors_5xx: bad ? 2 : 0,
        client_errors: 0,
        last_error: bad ? "HTTP 500 POST /api/reply: sqlite locked" : null,
      });
    },
  });
  const r1 = await runScript({
    ...sb5xx.baseEnv,
    LOOMR_OBSERVE_URL: s5xx.url,
    LOOMR_OBSERVE_SOAK_S: "0.1",
    LOOMR_THREAD: "T-SOAK-5XX",
    LOOMR_HEAD: head,
  });
  expect(r1.code).toBe(0);
  const args1 = sb5xx.readCalls();
  expect(args1.slice(0, 5)).toEqual(["observe", "drift", "T-SOAK-5XX", "--head", head]);
  expect(flagValue(args1, "--dead-end")).toContain("errors_5xx=2");
  expect(flagValue(args1, "--dead-end")).toContain("HTTP 500 POST /api/reply: sqlite locked");

  const sbClient = makeSandbox();
  const sClient = startMock({
    health: () =>
      Response.json({
        ok: true,
        version: "0.3.0",
        head,
        build: "b1",
        observing: 1,
        errors_5xx: 0,
        client_errors: 1,
        last_error: "client: TypeError: cannot read properties of undefined",
      }),
  });
  const r2 = await runScript({
    ...sbClient.baseEnv,
    LOOMR_OBSERVE_URL: sClient.url,
    LOOMR_THREAD: "T-SOAK-CLIENT",
    LOOMR_HEAD: head,
  });
  expect(r2.code).toBe(0);
  const args2 = sbClient.readCalls();
  expect(args2.slice(0, 5)).toEqual(["observe", "drift", "T-SOAK-CLIENT", "--head", head]);
  expect(flagValue(args2, "--dead-end")).toContain("client_errors=1");
  expect(flagValue(args2, "--dead-end")).toContain("client: TypeError: cannot read properties of undefined");
});

const HTTP_FAILURES = [
  ["health returns 500", { health: () => new Response("boom", { status: 500 }) }, "health"],
  ["health returns ok false", { health: () => Response.json({ ok: false }) }, "health"],
  ["state omits threads array", { state: () => Response.json({ ok: true }) }, "state"],
  ["state returns invalid JSON", { state: () => new Response("{bad", { status: 200 }) }, "state"],
  ["orch returns ok false", { orch: () => Response.json({ ok: false }) }, "orch"],
  ["root returns empty body", { root: () => new Response("   ", { status: 200 }) }, "root"],
  ["root returns non-HTML text", { root: () => new Response("plain text", { status: 200 }) }, "root"],
  ["evil Host returns 200", { evilHost: () => Response.json({ ok: true }) }, "evil_host"],
];

for (const [name, overrides, expectedProbe] of HTTP_FAILURES) {
  test(`runs observe drift naming ${expectedProbe} when ${name}`, async () => {
    const sb = makeSandbox();
    const mock = startMock(overrides, { head: "1234567000000000000000000000000000000000" });
    const r = await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-FAIL",
      LOOMR_HEAD: "1234567",
    });
    expect(r.code).toBe(0);
    const args = sb.readCalls();
    expect(args.slice(0, 5)).toEqual(["observe", "drift", "T-FAIL", "--head", "1234567"]);
    expect(flagValue(args, "--summary")).toContain("live probe failed:");
    expect(flagValue(args, "--summary")).toContain(expectedProbe);
    expect(flagValue(args, "--dead-end")).toContain(expectedProbe);
  });
}

test("I4_L1_REAL_INVARIANTS: fault-injected SSE, CLI, corrupted/missing DB, missing FTS, and oversized WAL all trigger observe drift naming exact probe", async () => {
  const head = "4444444555555566666667777777888888899999";

  for (const [label, sseHandler] of [
    ["sse-500", () => new Response("err", { status: 500 })],
    ["sse-empty", () => new Response(": comment only\n\n", { status: 200, headers: { "content-type": "text/event-stream" } })],
    [
      "sse-timeout",
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(": waiting\n\n"));
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    ],
  ]) {
    const sb = makeSandbox();
    const mock = startMock({ sse: sseHandler }, { head });
    await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_OBSERVE_SSE_TIMEOUT_MS: "120",
      LOOMR_THREAD: "T-" + label,
      LOOMR_HEAD: head,
    });
    const args = sb.readCalls();
    expect([label, args.slice(0, 2)]).toEqual([label, ["observe", "drift"]]);
    expect(flagValue(args, "--dead-end")).toContain("sse (");
  }

  for (const subcmd of ["ls", "brief", "search"]) {
    const sb = makeSandbox({ failCliSubcmd: subcmd });
    const mock = startMock({}, { head });
    await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-CLI-" + subcmd,
      LOOMR_HEAD: head,
    });
    const args = sb.readCalls();
    expect(args.slice(0, 2)).toEqual(["observe", "drift"]);
    expect(flagValue(args, "--dead-end")).toContain("cli (");
    expect(flagValue(args, "--dead-end")).toContain(subcmd);
  }

  {
    const sb = makeSandbox();
    const mock = startMock({}, { head });
    await runScript({
      ...sb.baseEnv,
      FEED_FILE: join(sb.dir, "does-not-exist.db"),
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-DB-MISSING",
      LOOMR_HEAD: head,
    });
    expect(sb.readCalls().slice(0, 2)).toEqual(["observe", "drift"]);
    expect(flagValue(sb.readCalls(), "--dead-end")).toContain("db (missing db");
  }

  {
    const sb = makeSandbox();
    writeFileSync(sb.dbPath, "not a valid sqlite database at all");
    const mock = startMock({}, { head });
    await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-DB-CORRUPT",
      LOOMR_HEAD: head,
    });
    expect(sb.readCalls().slice(0, 2)).toEqual(["observe", "drift"]);
    expect(flagValue(sb.readCalls(), "--dead-end")).toContain("db (");
  }

  {
    const sb = makeSandbox();
    const raw = new Database(sb.dbPath);
    raw.run("DROP TABLE events_fts");
    raw.close();
    const mock = startMock({}, { head });
    await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-DB-NOFTS",
      LOOMR_HEAD: head,
    });
    expect(sb.readCalls().slice(0, 2)).toEqual(["observe", "drift"]);
    expect(flagValue(sb.readCalls(), "--dead-end")).toContain("db (");
    expect(flagValue(sb.readCalls(), "--dead-end")).toContain("events_fts");
  }

  {
    const sb = makeSandbox();
    const walPath = sb.dbPath + "-wal";
    writeFileSync(walPath, "");
    truncateSync(walPath, 67_108_865);
    const mock = startMock({}, { head });
    await runScript({
      ...sb.baseEnv,
      LOOMR_OBSERVE_URL: mock.url,
      LOOMR_THREAD: "T-DB-WAL",
      LOOMR_HEAD: head,
    });
    expect(sb.readCalls().slice(0, 2)).toEqual(["observe", "drift"]);
    expect(flagValue(sb.readCalls(), "--dead-end")).toContain("WAL size");
  }
});

test("I5_WEB_DIFF_GATED: non-web commit skips L2; web/src/* commit runs live Playwright L2 and catches console.error, pageerror, and empty body", async () => {
  const repo = makeGitRepo();
  const nonWebHead = repo.commit("cli/demo.js", "export const x = 1;\n", "chore: non-web change");
  const webHead = repo.commit("web/src/demo.jsx", "export const y = 2;\n", "feat(web): touch web/src");

  {
    const sb = makeSandbox();
    const mock = startMock(
      {
        root: () =>
          new Response("<!doctype html><html><body><div>ok</div><script>throw new Error('ignored when skipped')</script></body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
      { head: nonWebHead },
    );
    const r = await runScript(
      {
        ...sb.baseEnv,
        LOOMR_OBSERVE_URL: mock.url,
        LOOMR_THREAD: "T-L2-SKIP",
        LOOMR_HEAD: nonWebHead,
      },
      { cwd: repo.dir },
    );
    expect(r.code).toBe(0);
    const args = sb.readCalls();
    expect(args.slice(0, 2)).toEqual(["observe", "ok"]);
    expect(JSON.parse(flagValue(args, "--witness")).l2).toBe("skipped");
  }

  {
    const sb = makeSandbox();
    const mock = startMock(
      {
        root: () =>
          new Response("<!doctype html><html><body><div id='root'>Loomr Ready</div></body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
      { head: webHead },
    );
    const r = await runScript(
      {
        ...sb.baseEnv,
        LOOMR_OBSERVE_URL: mock.url,
        LOOMR_THREAD: "T-L2-PASS",
        LOOMR_HEAD: webHead,
      },
      { cwd: repo.dir },
    );
    expect(r.code).toBe(0);
    const args = sb.readCalls();
    expect(args.slice(0, 2)).toEqual(["observe", "ok"]);
    expect(JSON.parse(flagValue(args, "--witness")).l2).toBe("pass");
  }

  for (const [label, html, expectedMsg] of [
    [
      "console-error",
      "<!doctype html><html><body><div>ok</div><script>console.error('injected console boom')</script></body></html>",
      "console.error",
    ],
    [
      "pageerror",
      "<!doctype html><html><body><div>ok</div><script>throw new Error('injected uncaught boom')</script></body></html>",
      "pageerror",
    ],
    ["empty-body", "<!doctype html><html><body>   </body></html>", "empty document.body.innerText"],
  ]) {
    const sb = makeSandbox();
    const mock = startMock(
      {
        root: () => new Response(html, { status: 200, headers: { "content-type": "text/html" } }),
      },
      { head: webHead },
    );
    const r = await runScript(
      {
        ...sb.baseEnv,
        LOOMR_OBSERVE_URL: mock.url,
        LOOMR_THREAD: "T-L2-" + label,
        LOOMR_HEAD: webHead,
      },
      { cwd: repo.dir },
    );
    expect(r.code).toBe(0);
    const args = sb.readCalls();
    expect([label, args.slice(0, 2)]).toEqual([label, ["observe", "drift"]]);
    expect(flagValue(args, "--dead-end")).toContain("l2 (");
    expect(flagValue(args, "--dead-end")).toContain(expectedMsg);
  }
}, 25_000);

test("reports unreachable server on Boot Gate failure and propagates non-zero LOOMR_BIN exit", async () => {
  const sb = makeSandbox();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  const deadUrl = `http://127.0.0.1:${server.port}`;
  server.stop(true);
  const r = await runScript({
    ...sb.baseEnv,
    LOOMR_OBSERVE_URL: deadUrl,
    LOOMR_THREAD: "T-DOWN",
    LOOMR_HEAD: "abcdef0",
  });
  expect(r.code).toBe(0);
  const args = sb.readCalls();
  expect(args.slice(0, 5)).toEqual(["observe", "drift", "T-DOWN", "--head", "abcdef0"]);
  const deadEnd = flagValue(args, "--dead-end");
  expect(deadEnd).toContain("boot_gate/health");
  expect(deadEnd).toContain("unreachable");

  const sbExit = makeSandbox();
  const okServer = startMock({}, { head: "abcdef0000000000000000000000000000000000" });
  const bad = await runScript({
    ...sbExit.baseEnv,
    FAKE_EXIT: "7",
    LOOMR_OBSERVE_URL: okServer.url,
    LOOMR_THREAD: "T-EXIT",
    LOOMR_HEAD: "abcdef0",
  });
  expect(bad.code).toBe(7);
});

test("I3_CLIENT_ERR_SCOPED (e2e): built web/dist/index.html posts uncaught browser error with booted build to /api/client-error and triggers soak drift", async () => {
  const sb = makeSandbox();
  const liveHead = "c3".repeat(20);
  const h = handler({
    env: { FEED_FILE: sb.dbPath, LOOMR_CONFIG: join(sb.dir, "config.json"), HOME: sb.dir, LOOMR_NO_UPDATE_CHECK: "1" },
    exec: async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" }),
    chat: { watch: () => {}, close: async () => {} },
    buildId: "e2e-build-42",
    liveHead,
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h });
  cleanup.push(() => {
    server.stop(true);
    h.close();
  });
  const baseUrl = `http://127.0.0.1:${server.port}`;

  const { chromium } = await import(join(import.meta.dir, "..", "web", "node_modules", "playwright-core"));
  const { homedir } = await import("node:os");
  const { readdirSync } = await import("node:fs");
  const cache = join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
  const shell = existsSync(cache) && readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().at(-1);
  const executablePath = process.env.CHROME_PATH ?? (shell && readdirSync(join(cache, shell)).filter((d) => d.startsWith("chrome-headless-shell-")).map((d) => join(cache, shell, d, "chrome-headless-shell"))[0]);
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
  try {
    const page = await browser.newPage();
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (document.body?.innerText?.trim().length ?? 0) > 0, null, { polling: 50, timeout: 5000 });
    await Bun.sleep(150);
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("e2e beacon uncaught boom");
      }, 0);
    });
    for (let i = 0; i < 40; i++) {
      const health = await (await fetch(baseUrl + "/api/health")).json();
      if (health.client_errors > 0) break;
      await Bun.sleep(50);
    }
    const health = await (await fetch(baseUrl + "/api/health")).json();
    expect(health.client_errors).toBe(1);
    expect(health.last_error).toContain("e2e beacon uncaught boom");
  } finally {
    await browser.close();
  }

  const r = await runScript({
    ...sb.baseEnv,
    LOOMR_OBSERVE_URL: baseUrl,
    LOOMR_THREAD: "T-BEACON-E2E",
    LOOMR_HEAD: liveHead,
  });
  expect(r.code).toBe(0);
  const args = sb.readCalls();
  expect(args.slice(0, 2)).toEqual(["observe", "drift"]);
  expect(flagValue(args, "--dead-end")).toContain("client_errors=1");
  expect(flagValue(args, "--dead-end")).toContain("e2e beacon uncaught boom");
}, 20_000);
