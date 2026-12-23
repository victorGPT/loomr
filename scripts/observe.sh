#!/bin/sh
set -u

if [ -z "${LOOMR_THREAD:-}" ] || [ -z "${LOOMR_HEAD:-}" ]; then
  echo "observe.sh: LOOMR_THREAD and LOOMR_HEAD are required" >&2
  exit 2
fi

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
export LOOMR_OBSERVE_SCRIPT_DIR="$SCRIPT_DIR"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY

exec bun -e '
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const env = process.env;
const thread = env.LOOMR_THREAD;
const targetHead = env.LOOMR_HEAD;
const baseUrl = (env.LOOMR_OBSERVE_URL || "http://127.0.0.1:4200").replace(/\/+$/, "");
const loomrCmd = env.LOOMR_BIN || "loomr";
const scriptDir = env.LOOMR_OBSERVE_SCRIPT_DIR || process.cwd();

const parseNum = (raw, fallback) => {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const waitS = parseNum(env.LOOMR_OBSERVE_WAIT_S, 180);
const pollMs = Math.max(20, parseNum(env.LOOMR_OBSERVE_POLL_MS, 2000));
const soakS = parseNum(env.LOOMR_OBSERVE_SOAK_S, 30);
const sseTimeoutMs = Math.max(50, parseNum(env.LOOMR_OBSERVE_SSE_TIMEOUT_MS, 5000));
const allowDevHead = env.LOOMR_OBSERVE_ALLOW_DEV_HEAD === "1";
const skipDb = env.LOOMR_OBSERVE_SKIP_DB === "1";
const skipCli = env.LOOMR_OBSERVE_SKIP_CLI === "1";
const skipL2 = env.LOOMR_OBSERVE_SKIP_L2 === "1";
const WAL_LIMIT_BYTES = 67_108_864;

const clip = (s, max = 480) => (s.length > max ? s.slice(0, max - 3) + "..." : s);
const firstLine = (s) => String(s ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";

function fileDrift(reasons) {
  const deadEnd = reasons.join("; ");
  const summary = clip("live probe failed: " + deadEnd, 480);
  const r = Bun.spawnSync(
    [loomrCmd, "observe", "drift", thread, "--head", targetHead, "--summary", summary, "--dead-end", deadEnd],
    { stdout: "inherit", stderr: "inherit" },
  );
  process.exit(r.exitCode ?? 1);
}

function fileOk(witness) {
  const headLabel = witness.head ? witness.head.slice(0, 7) : "dev";
  const summary = clip(
    `live probe green: head=${headLabel} l1=ok l2=${witness.l2} soak=${witness.soak_s}s (0 5xx, 0 client_errors)`,
    480,
  );
  const r = Bun.spawnSync(
    [loomrCmd, "observe", "ok", thread, "--head", targetHead, "--summary", summary, "--url", `${baseUrl}/api/health`, "--witness", JSON.stringify(witness)],
    { stdout: "inherit", stderr: "inherit" },
  );
  process.exit(r.exitCode ?? 1);
}

async function fetchWithTimeout(path, { headers = {}, timeoutMs = 5000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(baseUrl + path, { headers, signal: ctl.signal });
    const text = await res.text();
    return { ok: true, status: res.status, text };
  } catch (err) {
    return { ok: false, error: firstLine(err?.message ?? err) || "fetch failed" };
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function headMatches(liveHead) {
  if (liveHead === targetHead || liveHead.startsWith(targetHead)) return true;
  const r = Bun.spawnSync(["git", "merge-base", "--is-ancestor", targetHead, liveHead], { stdout: "ignore", stderr: "ignore" });
  return r.exitCode === 0;
}

// --- S1_BOOT_GATE ----------------------------------------------------------------------------------------------------
const waitDeadline = Date.now() + waitS * 1000;
let bootHead = null;
let bootPassed = false;
let bootReason = "boot_gate/health: timeout";

for (;;) {
  const r = await fetchWithTimeout("/api/health");
  if (!r.ok) {
    bootReason = `boot_gate/health: unreachable (${r.error})`;
  } else if (r.status !== 200) {
    bootReason = `boot_gate/health: HTTP ${r.status}`;
  } else {
    const data = parseJsonObject(r.text);
    if (!data) {
      bootReason = "boot_gate/health: invalid JSON";
    } else if (data.ok !== true) {
      bootReason = "boot_gate/health: expected ok === true";
    } else {
      const liveHead = typeof data.head === "string" && data.head.length > 0 ? data.head : null;
      if (liveHead !== null) {
        if (headMatches(liveHead)) {
          bootHead = liveHead;
          bootPassed = true;
          break;
        }
        bootReason = `boot_gate/health: stale head ${liveHead} (expected ${targetHead})`;
      } else if (allowDevHead) {
        bootHead = null;
        bootPassed = true;
        break;
      } else {
        bootReason = `boot_gate/health: stale/null head (expected ${targetHead})`;
      }
    }
  }
  const remaining = waitDeadline - Date.now();
  if (waitS <= 0 || remaining <= 0) break;
  await Bun.sleep(Math.min(pollMs, remaining));
}

if (!bootPassed) fileDrift([bootReason]);

// --- S2_L1 -----------------------------------------------------------------------------------------------------------
const failures = [];
const l1 = {};

async function probeJson(name, path, mode) {
  const r = await fetchWithTimeout(path);
  if (!r.ok) {
    l1[name] = 0;
    failures.push(`${name} (${r.error})`);
    return;
  }
  l1[name] = r.status;
  if (r.status !== 200) {
    failures.push(`${name} (HTTP ${r.status})`);
    return;
  }
  const data = parseJsonObject(r.text);
  if (mode === "state") {
    if (!data || !Array.isArray(data.threads)) failures.push(`${name} (HTTP 200, invalid JSON or missing threads array)`);
  } else if (!data || data.ok !== true) {
    failures.push(`${name} (HTTP 200, expected ok === true)`);
  }
}

await probeJson("health", "/api/health", "ok");
await probeJson("state", "/api/state", "state");
await probeJson("orch", "/api/orch/list", "ok");

{
  const r = await fetchWithTimeout("/");
  if (!r.ok) {
    l1.root = 0;
    failures.push(`root (${r.error})`);
  } else {
    l1.root = r.status;
    if (r.status !== 200) failures.push(`root (HTTP ${r.status})`);
    else if (!(r.text.trim().length > 0 && /<[a-z!]/i.test(r.text))) failures.push("root (HTTP 200, empty or non-HTML body)");
  }
}

{
  const r = await fetchWithTimeout("/api/health", { headers: { Host: "evil.example" } });
  if (!r.ok) {
    l1.evil_host = 0;
    failures.push(`evil_host (${r.error})`);
  } else {
    l1.evil_host = r.status;
    if (r.status !== 403) failures.push(`evil_host (expected HTTP 403, got HTTP ${r.status})`);
  }
}

if (skipDb) {
  l1.db = "skipped";
} else {
  const dbPath = env.FEED_FILE || join(env.HOME || homedir(), "loomr", ".state", "loomr.db");
  let dbErr = null;
  if (!existsSync(dbPath)) {
    dbErr = `missing db at ${dbPath}`;
  } else {
    const walPath = dbPath + "-wal";
    const walSize = existsSync(walPath) ? statSync(walPath).size : 0;
    if (walSize > WAL_LIMIT_BYTES) {
      dbErr = `WAL size ${walSize} exceeds ${WAL_LIMIT_BYTES}`;
    } else {
      let db = null;
      try {
        db = new Database(dbPath, { readonly: true });
        const qc = db.query("PRAGMA quick_check").all();
        const qcVal = qc.length === 1 ? Object.values(qc[0])[0] : null;
        if (qcVal !== "ok") dbErr = `PRAGMA quick_check returned ${String(qcVal)}`;
        else db.query("SELECT event_id FROM events_fts WHERE events_fts MATCH '\''loomr'\'' LIMIT 1").all();
      } catch (err) {
        dbErr = firstLine(err?.message ?? err) || "sqlite check failed";
      } finally {
        try { db?.close(); } catch {}
      }
    }
  }
  if (dbErr) {
    l1.db = "fail";
    failures.push(`db (${dbErr})`);
  } else {
    l1.db = "ok";
  }
}

{
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), sseTimeoutMs);
  let sseErr = null;
  try {
    const res = await fetch(baseUrl + "/api/state/stream", { signal: ctl.signal });
    if (res.status !== 200) {
      sseErr = `HTTP ${res.status}`;
    } else if (!res.body) {
      sseErr = "empty response body";
    } else {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let gotData = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          if (/^data:\s*\S/m.test(buf)) {
            gotData = true;
            break;
          }
        }
      } finally {
        reader.cancel().catch(() => {});
      }
      if (!gotData) sseErr = "stream ended without data chunk";
    }
  } catch (err) {
    sseErr = ctl.signal.aborted ? "timeout waiting for SSE data chunk" : (firstLine(err?.message ?? err) || "SSE error");
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
  if (sseErr) {
    l1.sse = "fail";
    failures.push(`sse (${sseErr})`);
  } else {
    l1.sse = "ok";
  }
}

if (skipCli) {
  l1.cli = "skipped";
} else {
  const cliChecks = [
    ["ls", "--limit", "5"],
    ["brief"],
    ["search", "loomr", "--limit", "1"],
  ];
  const cliErrs = [];
  for (const args of cliChecks) {
    const r = Bun.spawnSync([loomrCmd, ...args], { stdout: "ignore", stderr: "pipe", timeout: 10_000 });
    if (r.exitCode !== 0) {
      const msg = firstLine(r.stderr?.toString() ?? "");
      cliErrs.push(`${args[0]} exited ${r.exitCode ?? "timeout"}${msg ? ": " + msg : ""}`);
    }
  }
  if (cliErrs.length) {
    l1.cli = "fail";
    failures.push(`cli (${cliErrs.join(", ")})`);
  } else {
    l1.cli = "ok";
  }
}

// --- S3_L2 -----------------------------------------------------------------------------------------------------------
function hasWebSrcDiff() {
  const r = Bun.spawnSync(["git", "diff-tree", "-m", "--root", "--no-commit-id", "--name-only", "-r", targetHead], {
    stdout: "pipe",
    stderr: "ignore",
  });
  if (r.exitCode !== 0) return false;
  return r.stdout.toString().split(/\r?\n/).some((line) => /^web\/src\//.test(line.trim()));
}

function findChrome() {
  if (env.CHROME_PATH) return env.CHROME_PATH;
  const cache = join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
  if (!existsSync(cache)) return undefined;
  const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().at(-1);
  if (!shell) return undefined;
  const inner = readdirSync(join(cache, shell)).filter((d) => d.startsWith("chrome-headless-shell-"));
  return inner.length ? join(cache, shell, inner[0], "chrome-headless-shell") : undefined;
}

async function runL2Probe() {
  const candidates = [
    join(process.cwd(), "web", "node_modules", "playwright-core"),
    join(scriptDir, "..", "web", "node_modules", "playwright-core"),
  ];
  const pwPath = candidates.find((p) => existsSync(p));
  if (!pwPath) return "playwright-core not found in web/node_modules";

  let browser = null;
  let timer = null;
  let timedOut = false;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error("timeout after 15s"));
    }, 15_000);
  });

  const run = (async () => {
    const { chromium } = await import(pwPath);
    const executablePath = findChrome();
    const launched = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: ["--use-mock-keychain", "--password-store=basic"],
    });
    if (timedOut) {
      await launched.close().catch(() => {});
      return "timeout after 15s";
    }
    browser = launched;
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(firstLine(msg.text()));
    });
    page.on("pageerror", (err) => {
      pageErrors.push(firstLine(err?.message ?? err));
    });
    await page.goto(baseUrl + "/", { waitUntil: "domcontentloaded", timeout: 12_000 });
    await page.waitForFunction(() => (document.body?.innerText?.trim().length ?? 0) > 0, null, { polling: 100, timeout: 3_000 }).catch(() => {});
    await Bun.sleep(250);
    const bodyLen = await page.evaluate(() => document.body?.innerText?.trim().length ?? 0);
    const errs = [];
    if (consoleErrors.length) errs.push(`console.error (${consoleErrors.length}): ${consoleErrors[0]}`);
    if (pageErrors.length) errs.push(`pageerror (${pageErrors.length}): ${pageErrors[0]}`);
    if (bodyLen <= 0) errs.push("empty document.body.innerText");
    return errs.length ? errs.join("; ") : null;
  })();
  run.catch(() => {});

  try {
    return await Promise.race([run, timeout]);
  } catch (err) {
    return firstLine(err?.message ?? err) || "playwright probe failed";
  } finally {
    if (timer) clearTimeout(timer);
    if (browser) await browser.close().catch(() => {});
  }
}

let l2 = "skipped";
if (!skipL2 && hasWebSrcDiff()) {
  const l2Err = await runL2Probe();
  if (l2Err) {
    l2 = "fail";
    failures.push(`l2 (${l2Err})`);
  } else {
    l2 = "pass";
  }
}

// --- S4_SOAK ---------------------------------------------------------------------------------------------------------
let soak5xx = 0;
let soakClientErrors = 0;
if (failures.length === 0) {
  if (soakS > 0) await Bun.sleep(soakS * 1000);
  const r = await fetchWithTimeout("/api/health");
  if (!r.ok) {
    failures.push(`soak (health unreachable: ${r.error})`);
  } else if (r.status !== 200) {
    failures.push(`soak (health HTTP ${r.status})`);
  } else {
    const data = parseJsonObject(r.text);
    if (!data || data.ok !== true) {
      failures.push("soak (health expected ok === true)");
    } else if (typeof data.errors_5xx !== "number" || typeof data.client_errors !== "number") {
      failures.push("soak (health missing numeric errors_5xx/client_errors)");
    } else {
      soak5xx = data.errors_5xx;
      soakClientErrors = data.client_errors;
      if (soak5xx > 0 || soakClientErrors > 0) {
        const last = typeof data.last_error === "string" && data.last_error ? `, last_error: ${data.last_error}` : "";
        failures.push(`soak (errors_5xx=${soak5xx}, client_errors=${soakClientErrors}${last})`);
      }
    }
  }
}

// --- S5_OK / S5_DRIFT ------------------------------------------------------------------------------------------------
if (failures.length > 0) {
  fileDrift(failures);
} else {
  fileOk({
    head: bootHead,
    l1,
    l2,
    soak_s: soakS,
    errors_5xx: soak5xx,
    client_errors: soakClientErrors,
  });
}
'
