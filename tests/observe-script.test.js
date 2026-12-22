import { test, expect, afterEach } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handler } from "../cli/serve.js";

const SCRIPT = join(import.meta.dir, "..", "scripts", "observe.sh");
const WITNESS = '{"health":200,"state":200,"orch":200,"root":200,"evil_host":403}';
const cleanup = [];

afterEach(() => {
  while (cleanup.length) cleanup.pop()();
});

function makeSandbox() {
  const dir = mkdtempSync(join(tmpdir(), "observe-script-"));
  const log = join(dir, "args.json");
  const bin = join(dir, "fake-loomr");
  writeFileSync(
    bin,
    '#!/usr/bin/env bun\nimport { writeFileSync } from "node:fs";\nwriteFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)));\nprocess.exit(Number(process.env.FAKE_EXIT ?? 0));\n',
  );
  chmodSync(bin, 0o755);
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const readCalls = () => (existsSync(log) ? JSON.parse(readFileSync(log, "utf8")) : null);
  return { dir, log, bin, readCalls };
}

function startMock(overrides = {}) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      if (host.startsWith("evil.example")) {
        return overrides.evilHost ? overrides.evilHost(req) : new Response("host not allowed", { status: 403 });
      }
      if (url.pathname === "/api/health") {
        return overrides.health ? overrides.health(req) : Response.json({ ok: true, version: "0.2.0", observing: 1 });
      }
      if (url.pathname === "/api/state") {
        return overrides.state ? overrides.state(req) : Response.json({ repo: null, threads: [] });
      }
      if (url.pathname === "/api/orch/list") {
        return overrides.orch ? overrides.orch(req) : Response.json({ ok: true, repo: null, orchestrators: [] });
      }
      if (url.pathname === "/") {
        return overrides.root ? overrides.root(req) : new Response("<!doctype html><html><body>ok</body></html>", { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response("not found", { status: 404 });
    },
  });
  cleanup.push(() => server.stop(true));
  return `http://127.0.0.1:${server.port}`;
}

async function runScript(env) {
  const proc = Bun.spawn([SCRIPT], {
    env: { PATH: process.env.PATH ?? "", TMPDIR: env.TMPDIR ?? tmpdir(), ...env },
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

test("exits 2 without calling LOOMR_BIN when LOOMR_THREAD or LOOMR_HEAD is missing", async () => {
  const sb = makeSandbox();
  for (const env of [
    { LOOMR_BIN: sb.bin, FAKE_LOG: sb.log, LOOMR_HEAD: "abcdef1" },
    { LOOMR_BIN: sb.bin, FAKE_LOG: sb.log, LOOMR_THREAD: "T1" },
    { LOOMR_BIN: sb.bin, FAKE_LOG: sb.log, LOOMR_THREAD: "", LOOMR_HEAD: "abcdef1" },
  ]) {
    const r = await runScript(env);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("LOOMR_THREAD");
    expect(sb.readCalls()).toBeNull();
  }
});

test("runs observe ok with witness and url when all 5 checks pass against a real serve handler", async () => {
  const sb = makeSandbox();
  const h = handler({
    env: { FEED_FILE: join(sb.dir, "feed.jsonl"), LOOMR_CONFIG: join(sb.dir, "config.json"), HOME: sb.dir, LOOMR_NO_UPDATE_CHECK: "1" },
    exec: async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" }),
    chat: { watch: () => {}, close: async () => {} },
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h });
  cleanup.push(() => {
    server.stop(true);
    h.close();
  });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const r = await runScript({
    LOOMR_BIN: sb.bin,
    FAKE_LOG: sb.log,
    LOOMR_OBSERVE_URL: `${baseUrl}///`,
    LOOMR_THREAD: "tmxyy3fmwc9",
    LOOMR_HEAD: "f167f96",
  });
  expect(r.code).toBe(0);
  expect(sb.readCalls()).toEqual([
    "observe",
    "ok",
    "tmxyy3fmwc9",
    "--head",
    "f167f96",
    "--summary",
    "live probe green: health/state/orch/root 200, evil Host 403",
    "--url",
    `${baseUrl}/api/health`,
    "--witness",
    WITNESS,
  ]);
});

const FAILURES = [
  ["health returns 500", { health: () => new Response("boom", { status: 500 }) }, "health"],
  ["health returns ok false", { health: () => Response.json({ ok: false }) }, "health"],
  ["state omits threads array", { state: () => Response.json({ ok: true }) }, "state"],
  ["state returns invalid JSON", { state: () => new Response("{bad", { status: 200 }) }, "state"],
  ["orch returns ok false", { orch: () => Response.json({ ok: false }) }, "orch"],
  ["root returns empty body", { root: () => new Response("   ", { status: 200 }) }, "root"],
  ["root returns non-HTML text", { root: () => new Response("plain text", { status: 200 }) }, "root"],
  ["evil Host returns 200", { evilHost: () => Response.json({ ok: true }) }, "evil_host"],
];

for (const [name, overrides, expectedProbe] of FAILURES) {
  test(`runs observe drift naming ${expectedProbe} when ${name}`, async () => {
    const sb = makeSandbox();
    const baseUrl = startMock(overrides);
    const r = await runScript({
      LOOMR_BIN: sb.bin,
      FAKE_LOG: sb.log,
      LOOMR_OBSERVE_URL: baseUrl,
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

test("reports curl exit code when server is unreachable and propagates non-zero LOOMR_BIN exit", async () => {
  const sb = makeSandbox();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
  const deadUrl = `http://127.0.0.1:${server.port}`;
  server.stop(true);
  const r = await runScript({
    LOOMR_BIN: sb.bin,
    FAKE_LOG: sb.log,
    LOOMR_OBSERVE_URL: deadUrl,
    LOOMR_THREAD: "T-DOWN",
    LOOMR_HEAD: "abcdef0",
  });
  expect(r.code).toBe(0);
  const args = sb.readCalls();
  expect(args.slice(0, 5)).toEqual(["observe", "drift", "T-DOWN", "--head", "abcdef0"]);
  const deadEnd = flagValue(args, "--dead-end");
  for (const probe of ["health", "state", "orch", "root", "evil_host"]) expect(deadEnd).toContain(probe);
  expect(deadEnd).toMatch(/curl exit [1-9]/);

  const okUrl = startMock();
  const bad = await runScript({
    LOOMR_BIN: sb.bin,
    FAKE_LOG: sb.log,
    FAKE_EXIT: "7",
    LOOMR_OBSERVE_URL: okUrl,
    LOOMR_THREAD: "T-EXIT",
    LOOMR_HEAD: "abcdef0",
  });
  expect(bad.code).toBe(7);
});
