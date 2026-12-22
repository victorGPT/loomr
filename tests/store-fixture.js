import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, stageStore, writeTx } from "../cli/db.js";
import { appendEvents, readEvents } from "../cli/ledger.js";

let blank = null;
export function memoryStore() {
  if (!blank) { const db = stageStore(join(mkdtempSync(join(tmpdir(), "blank-")), "loomr.db")); blank = db.serialize(); db.close(); blank[18] = blank[19] = 1; }
  return Database.deserialize(blank);
}
export const rows = (file, sql, ...args) => openDb(file).query(sql).all(...args);
export const change = (file, sql, ...args) => { const db = openDb(file); return writeTx(db, () => db.query(sql).run(...args)).changes; };
export const seed = (file, ...events) => appendEvents(file, () => events.flat());
export const logText = (file) => readEvents(file).map((e) => JSON.stringify(e) + "\n").join("");
export const queued = (file) => rows(file, "SELECT payload FROM notify_queue WHERE state = 'pending' ORDER BY id").map((r) => JSON.parse(r.payload));
export const claimedBy = (file) => rows(file, "SELECT claim_owner_pid AS pid FROM notify_queue WHERE state = 'claimed' ORDER BY id").map((r) => r.pid);
export const claimAs = (file, pid, at = Date.now()) => change(file, "UPDATE notify_queue SET state = 'claimed', claim_owner_pid = ?, claim_token = ?, claimed_at = ? WHERE state = 'pending'", pid, [pid, at].join("@"), at);
export function writable(file) {
  const db = new Database(file, { readwrite: true });
  try { db.run("PRAGMA busy_timeout = 0"); db.run("BEGIN IMMEDIATE"); db.run("ROLLBACK"); return true; } catch { return false; } finally { db.close(); }
}
export function refuse(file, when = "1", table = "events") {
  openDb(file).run("CREATE TRIGGER refused BEFORE INSERT ON " + table + " WHEN " + when + " BEGIN SELECT RAISE(ABORT, 'the store refused'); END");
  return () => openDb(file).run("DROP TRIGGER refused");
}
export function commitsDuring(file, act) {
  const eye = new Database(file, { readonly: true }), version = () => eye.query("PRAGMA data_version").get().data_version, before = version();
  return Promise.resolve(act()).then((out) => ({ out, committed: version() !== before })).finally(() => eye.close());
}
