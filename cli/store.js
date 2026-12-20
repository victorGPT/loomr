import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// State kept per key beside the log (lead cursors, watchdog arms, the Stop gate's breaker) is one small JSON file per key in a
// directory of its own. Writers of different keys never share a file or a lock, so none can roll back another's write and no
// key waits on another. A value lands by rename from a temp file, so a reader, which never locks, sees a whole value or none.
// Writers of the same key take turns on that key's lock file, so a read-modify-write (a monotonic cursor, a watchdog step)
// never loses a concurrent update either.
const HEX = (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
// A key as a file name: percent-encoded, so it holds no "/" and never starts with "."; a very long key keeps a hash of the rest.
export function keyName(key) {
  const s = encodeURIComponent(String(key).toWellFormed()).replace(/[!'()*.~]/g, HEX);
  return s.length <= 200 ? s : s.slice(0, 180) + "-" + Bun.hash(s).toString(36);
}
export const keyPath = (dir, key) => join(dir, keyName(key) + ".json");
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
// The value stored under key, or null.
export const readKeyed = (dir, key) => readJson(keyPath(dir, key));
// Every value in dir (temp and lock files are not values).
export function readAllKeyed(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.endsWith(".json")).map((n) => readJson(join(dir, n))).filter((v) => v !== null);
}

// A key's lock: a file created exclusively beside it, holding its holder's pid. A write holds it for microseconds, so a lock
// whose holder is dead, or that is older than KEY_LOCK_STALE_MS, is broken by the next writer.
export const KEY_LOCK_STALE_MS = 2_000;
const nap = new Int32Array(new SharedArrayBuffer(4));
const scratch = (p, tag) => p + "." + process.pid + "." + Math.random().toString(36).slice(2, 10) + "." + tag;
function stale(lock) {
  try {
    const pid = Number.parseInt(readFileSync(lock, "utf8"), 10);
    if (pid > 0 && pid !== process.pid) { try { process.kill(pid, 0); } catch (e) { if (e?.code === "ESRCH") return true; } }
    return Date.now() - statSync(lock).mtimeMs > KEY_LOCK_STALE_MS;
  } catch { return false; }
}
function withKeyLock(p, fn, waitMs = 5_000) {
  const lock = p + ".lock", until = Date.now() + waitMs;
  mkdirSync(dirname(p), { recursive: true });
  for (;;) {
    try { writeFileSync(lock, String(process.pid), { flag: "wx" }); break; }
    catch (e) {
      if (e?.code !== "EEXIST") throw e;
      if (stale(lock)) {
        // Moved aside and judged again there: a writer that judged it stale too, but late, moves a fresh lock aside and so
        // links it back rather than take the key beside its holder.
        const aside = scratch(lock, "stale");
        try { renameSync(lock, aside); } catch { continue; }
        if (!stale(aside)) { try { linkSync(aside, lock); } catch {} }
        rmSync(aside, { force: true });
        continue;
      }
      if (Date.now() > until) throw new Error("key busy: " + p);
      Atomics.wait(nap, 0, 0, 1);
    }
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}
function put(p, value) {
  const tmp = scratch(p, "tmp");
  try { writeFileSync(tmp, JSON.stringify(value) + "\n"); renameSync(tmp, p); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
// Last writer wins.
export const writeKeyed = (dir, key, value) => { const p = keyPath(dir, key); withKeyLock(p, () => put(p, value)); };
// Read-modify-write of one key: fn(stored value, or null) → the new value, null to remove the key, undefined to leave it.
// → what is stored after.
export function updateKeyed(dir, key, fn) {
  const p = keyPath(dir, key);
  return withKeyLock(p, () => {
    const cur = readJson(p), next = fn(cur);
    if (next === undefined) return cur;
    if (next === null) rmSync(p, { force: true }); else put(p, next);
    return next;
  });
}
