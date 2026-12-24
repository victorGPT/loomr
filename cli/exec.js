import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { dirname, join, resolve } from "node:path";
import { selfArgv } from "./runtime.js";
import { pidDead } from "./db.js";

export const BEAT_MS = 1000, STOP_GRACE_MS = 3000, PS_WAIT_MS = 10_000, LINE_BYTES = 160;
const KILL_WAIT_MS = 1000, STEP_MS = 50, WINDOW_BYTES = 8192, JOB_ID = /^[A-Za-z0-9][\w.-]{0,127}$/;

export function tableOf(text) {
  const rows = new Map();
  for (const line of text.split("\n")) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S.*?)\s*$/.exec(line);
    if (row && !row[3].startsWith("Z")) rows.set(Number(row[1]), { pgid: Number(row[2]), born: row[4].replace(/\s+/g, " ") });
  }
  return rows.size ? rows : null;
}
async function readTable(ms = PS_WAIT_MS) {
  let late;
  try {
    const ps = Bun.spawn(["ps", "-A", "-o", "pid=,pgid=,stat=,lstart="], { env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, stdio: ["ignore", "pipe", "ignore"], detached: true });
    const pipe = ps.stdout.getReader(), parts = [];
    const told = async () => { for (let part; !(part = await pipe.read()).done;) parts.push(part.value); return (await ps.exited) === 0 ? tableOf(Buffer.concat(parts).toString()) : null; };
    const given = new Promise((giveUp) => { late = setTimeout(() => { ps.kill("SIGKILL"); ps.unref(); pipe.cancel().catch(() => {}); giveUp(null); }, ms); });
    return await Promise.race([told(), given]);
  } catch { return null; } finally { clearTimeout(late); }
}
export const machine = {
  pid: process.pid, now: () => Date.now(), clock: () => performance.now(), table: readTable,
  sleep: (ms, hold = true) => new Promise((done) => { const timer = setTimeout(done, ms); if (!hold) timer.unref(); }),
  signal(target, name) {
    try { process.kill(target, name); return true; } catch (e) { if (e?.code === "ESRCH" || e?.code === "EPERM") return false; throw e; }
  },
  shrug(names) { for (const name of names) process.on(name, () => {}); },
  start(argv, { cwd, env, log, detached = false }) {
    const fd = openSync(log, "a", 0o600);
    try {
      const child = Bun.spawn(argv, { cwd, env, detached, stdio: ["ignore", fd, fd] });
      if (detached) child.unref();
      return { pid: child.pid, exited: child.exited.then(() => child.exitCode ?? 128 + (osConstants.signals[child.signalCode] ?? 0)) };
    } finally { closeSync(fd); }
  },
};

const DONE = "exec-done:";
export const doneKey = (thread, token) => DONE + thread + ":" + token;
export const endOf = (events) => events.findLast((e) => e.idempotency_key?.startsWith(DONE)) ?? null;
export const jobNameProblem = (thread) => (JOB_ID.test(thread) ? null : "an exec job names its files after its thread, so the id is 1 to 128 letters, digits, . _ or -, and starts with a letter or digit: " + thread);
const jobDir = (file) => join(dirname(resolve(file)), "exec");
export const jobFiles = (file, thread) => ({ meta: join(jobDir(file), thread + ".json"), log: join(jobDir(file), thread + ".log") });

const isProc = (p) => Number.isSafeInteger(p?.pid) && p.pid > 1 && typeof p.start_token === "string" && p.start_token !== "";
export function readMeta(file, thread) {
  if (jobNameProblem(thread)) return null;
  try {
    const m = JSON.parse(readFileSync(jobFiles(file, thread).meta, "utf8"));
    return isProc(m) && m.pgid === m.pid && m.thread === thread && Number.isSafeInteger(m.started_ms) ? m : null;
  } catch { return null; }
}
export const isRunning = (meta) => meta?.state === "running" && !pidDead(meta.pid);
export function writeMeta(file, meta) {
  const { meta: path } = jobFiles(file, meta.thread), next = path + "." + process.pid + ".tmp";
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try { writeFileSync(next, JSON.stringify(meta), { mode: 0o600 }); renameSync(next, path); } catch (e) { rmSync(next, { force: true }); throw e; }
}
export function jobNames(file) {
  try { return readdirSync(jobDir(file)).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)); }
  catch (e) { if (e?.code === "ENOENT") return []; throw e; }
}

export function lastBytes(fd, bytes) {
  const size = fstatSync(fd).size, buf = Buffer.alloc(Math.min(size, bytes));
  readSync(fd, buf, 0, buf.length, size - buf.length);
  return Bun.stripANSI(buf.toString("utf8")).replaceAll("\uFFFD", "").trim();
}
const tidy = (line) => (line.split("\r").findLast((s) => s.trim()) ?? "").replaceAll("\t", " ").replace(/\p{Cc}/gu, "").trimEnd();
export function lastLines(log, n) {
  let fd;
  try { fd = openSync(log, "r"); } catch { return []; }
  try { return lastBytes(fd, WINDOW_BYTES).split("\n").map(tidy).filter(Boolean).slice(-n); } finally { closeSync(fd); }
}
export function clipBytes(text, max) {
  const bytes = Buffer.from(text);
  if (bytes.length <= max) return text;
  let end = max - 3;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString() + "\u2026";
}

export function vitals(meta, table) {
  if (!table) return "unknown";
  const boss = table.get(meta.pid), { child } = meta, seen = child && table.get(child.pid);
  if (boss) return boss.born === meta.start_token ? "alive" : "gone";
  return seen?.pgid === meta.pgid && (child.start_token ?? seen.born) === seen.born ? "orphaned" : "gone";
}
export async function endGroup(pgid, { sys = machine, spare = null } = {}) {
  const left = async (ms) => {
    for (const until = sys.clock() + ms; ; await sys.sleep(STEP_MS)) {
      const table = await sys.table(), pids = table && [...table].filter(([pid, p]) => p.pgid === pgid && pid !== spare).map(([pid]) => pid);
      if (pids?.length === 0 || sys.clock() >= until) return pids;
    }
  };
  sys.signal(-pgid, "SIGTERM");
  const deaf = await left(STOP_GRACE_MS);
  if (deaf?.length === 0) return deaf;
  if (spare === null) sys.signal(-pgid, "SIGKILL"); else for (const pid of deaf ?? []) sys.signal(pid, "SIGKILL");
  return left(KILL_WAIT_MS);
}

export function launchJob({ file, thread, cwd, env, url = null, ttl_s = null, sys = machine }) {
  const { log } = jobFiles(file, thread), flags = [...(ttl_s === null ? [] : ["--ttl", String(ttl_s)]), ...(url === null ? [] : ["--url", url])];
  mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
  return sys.start([...selfArgv(), "_exec", thread, ...flags], { cwd, env, log, detached: true });
}
export async function watchJob(meta, { file, cmd, cwd, env, sys = machine }) {
  let size = 0;
  const save = (next) => { Object.assign(meta, next); try { writeMeta(file, meta); } catch {} };
  const beat = () => {
    const at = statSync(meta.log_path, { throwIfNoEntry: false })?.size ?? size;
    if (at === size) return;
    size = at;
    save({ last_line: clipBytes(lastLines(meta.log_path, 1)[0]?.trim() ?? meta.last_line ?? "", LINE_BYTES) || null, last_output_ms: sys.now() });
  };
  const { pid, exited } = sys.start(["sh", "-c", cmd], { cwd, env, log: meta.log_path });
  save({ child: { pid, start_token: null } });
  let exit = null, dating = false;
  const date = async () => {
    dating = true;
    const born = (await sys.table())?.get(pid)?.born;
    if (born && meta.state === "running") save({ child: { pid, start_token: born } });
    dating = false;
  };
  while (exit === null && !(meta.ttl_s !== null && sys.now() - meta.started_ms >= meta.ttl_s * 1000)) {
    if (!dating && !meta.child.start_token) date();
    exit = await Promise.race([exited, sys.sleep(BEAT_MS, false).then(() => null)]);
    beat();
  }
  save(exit === null ? { state: "expired" } : { state: "exited", exit });
}
