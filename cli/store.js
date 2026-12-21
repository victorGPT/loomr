import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const HEX = (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");
export function keyName(key) {
  const s = encodeURIComponent(String(key).toWellFormed()).replace(/[!'()*.~]/g, HEX);
  return s.length <= 200 ? s : s.slice(0, 180) + "-" + Bun.hash(s).toString(36);
}
export const keyPath = (dir, key) => join(dir, keyName(key) + ".json");
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
export const readKeyed = (dir, key) => readJson(keyPath(dir, key));
export function readAllKeyed(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.endsWith(".json")).map((n) => readJson(join(dir, n))).filter((v) => v !== null);
}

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
export const writeKeyed = (dir, key, value) => { const p = keyPath(dir, key); withKeyLock(p, () => put(p, value)); };
export function updateKeyed(dir, key, fn) {
  const p = keyPath(dir, key);
  return withKeyLock(p, () => {
    const cur = readJson(p), next = fn(cur);
    if (next === undefined) return cur;
    if (next === null) rmSync(p, { force: true }); else put(p, next);
    return next;
  });
}
