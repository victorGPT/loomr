import { openDb, readTx, writeTx } from "./db.js";

const ONE = "SELECT value FROM kv WHERE ns = ? AND key = ?";
const PUT = "INSERT INTO kv(ns, key, value, version, updated_at) VALUES (?1, ?2, ?3, 1, ?4) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, version = kv.version + 1, updated_at = excluded.updated_at";
const PIN = "INSERT INTO kv(ns, key, value, version, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value, version = excluded.version, updated_at = excluded.updated_at";
const decoded = (row) => (row ? JSON.parse(row.value) : null);
const run = (file, sql, ...args) => { const db = openDb(file); return writeTx(db, () => db.query(sql).run(...args)).changes; };

export const kvGet = (file, ns, key) => readTx(file, (db) => decoded(db?.query(ONE).get(ns, key)));
export const kvAll = (file, ns) => readTx(file, (db) => (db?.query("SELECT value FROM kv WHERE ns = ? ORDER BY key").all(ns) ?? []).map(decoded));
export const kvPut = (file, ns, key, value) => { run(file, PUT, ns, key, JSON.stringify(value), Date.now()); };
export const kvPin = (file, ns, key, value, version) => { run(file, PIN, ns, key, JSON.stringify(value), version, Date.now()); };
export const kvAdvance = (file, ns, key, value, version) => run(file, PIN + " WHERE excluded.version > kv.version", ns, key, JSON.stringify(value), version, Date.now()) > 0;
export const kvClaim = (file, ns, key, value) => run(file, "INSERT OR IGNORE INTO kv(ns, key, value, version, updated_at) VALUES (?, ?, ?, 1, ?)", ns, key, JSON.stringify(value), Date.now()) > 0;
export const kvKeys = (file, ns) => readTx(file, (db) => (db?.query("SELECT key FROM kv WHERE ns = ? ORDER BY key").values(ns) ?? []).flat());
export function kvDrop(file, ns, keys) {
  const db = keys.length ? openDb(file, { create: false }) : null;
  if (db) writeTx(db, () => { for (const key of keys) db.query("DELETE FROM kv WHERE ns = ? AND key = ?").run(ns, key); });
}
export function kvUpdate(file, ns, key, fn) {
  const db = openDb(file);
  return writeTx(db, () => {
    const cur = decoded(db.query(ONE).get(ns, key)), next = fn(cur);
    if (next === undefined) return cur;
    if (next === null) db.query("DELETE FROM kv WHERE ns = ? AND key = ?").run(ns, key);
    else db.query(PUT).run(ns, key, JSON.stringify(next), Date.now());
    return next;
  });
}
