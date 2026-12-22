import { openSync, closeSync, readSync, writeSync, ftruncateSync, readFileSync, statSync, mkdirSync, existsSync, writeFileSync, renameSync } from "node:fs";
import { isLive, isReady, isStale, isObj } from "../core/view.js";
import { CHECKPOINT_BYTES, utf8Bytes } from "../core/checkpoint.js";
import { TOKEN_KEYS } from "../core/telemetry.js";
import { extendEvents, isObserveWindow, isSetpoint, sameHead, shortHead, OBSERVE_WINDOW, SETPOINT_CHARS } from "../core/ledger.js";

export const ROLES = ["orchestrator", "worker", "human", "system", "bot"], LEAD_ROLE = "orchestrator";
export const storedRole = (r) => (r === "lead" ? LEAD_ROLE : r);
export const shownRole = (r) => (r === LEAD_ROLE ? "lead" : r);
export const KINDS = ["intent", "dispatch", "progress", "evidence", "decision", "blocked", "reply", "verify", "withdraw", "supersede", "reparent",
  "attempt_fail", "attempt_bounce", "attempt_cancel", "proof", "auto_hold", "auto_resume", "auto_pause", "auto_unpause", "auto_delivered", "auto_ship_fail", "auto_ship_ok",
  "workspace_hold", "workspace_ready", "observe_ok", "observe_drift"];
export const BLOCKED_KINDS = ["needs_input", "awaiting_approval", "observe_timeout"];
export const FIELDS = ["id", "ts", "thread", "parent_thread", "needs", "repo", "author", "role", "terminal", "kind", "blocked_kind", "idempotency_key", "title", "body", "body_ref", "evidence", "assignee", "successor", "options"];
export const OPTIONAL_FIELDS = ["dead_ends", "tier", "owns", "attempt", "branch", "gate", "proof", "blocked_head", "approval_of", "approved_head", "rethink", "workspace", "to_bot", "usage", "checkpoint", "setpoint", "observe_window_s", "head", "summary", "dead_end", "witness", "url"], AUTO_TIERS = ["L0", "L1", "L2"];
export const WITNESS_BYTES = 2048, OBSERVE_SUMMARY_CHARS = 500;
export const INLINE_BYTES = 1024, IDLE_MS = 3600e3;
export const DEFAULT_FILE = process.env.HOME + "/loomr/.state/feed-v2.jsonl";

const BOT_KINDS = new Set(["reply", "decision", "intent"]), BOT_AUTHOR = /^bot:[a-z0-9][a-z0-9_-]{0,31}$/;
const ROLE_SET = new Set(ROLES), KIND_SET = new Set(KINDS), BLOCKED_SET = new Set(BLOCKED_KINDS);
const FIELD_SET = new Set([...FIELDS, ...OPTIONAL_FIELDS]);
const REPO_KINDS = new Set(["auto_pause", "auto_unpause"]), SYSTEM_KINDS = new Set(["attempt_fail", "attempt_bounce", "attempt_cancel", "proof", "auto_delivered", "auto_ship_fail", "auto_ship_ok", "workspace_hold", "workspace_ready"]);
const ISO_FAST = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?Z$/;
const SHA64 = /^[0-9a-f]{64}$/;
const dirname = (p) => p.slice(0, p.lastIndexOf("/")) || "/";

export class Exit extends Error { constructor(code, message, usage = false) { super(message); this.exit = code; this.usage = usage; } }
export const fail = (m) => { throw new Exit(2, m); };
export const usage = (m) => { throw new Exit(2, m, true); };

export const newEventId = (now = Date.now()) => "e" + now.toString(36) + [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("");
const isText = (v) => typeof v === "string" && v.length > 0;
const isTextOrNull = (v) => v === null || typeof v === "string";
const isIntOrNull = (v) => v === null || Number.isInteger(v);

function checkKeys(o, req, opt, msg) {
  if (!isObj(o)) fail(msg);
  let n = 0;
  for (const k in o) { if (req.has(k)) n++; else if (!opt?.has(k)) fail(msg); }
  if (n !== req.size) fail(msg);
}
const EV_REQ = new Set(["cmd", "exit", "head", "summary"]), EV_OPT = new Set(["url"]);
const AS_REQ = new Set(["worker", "terminal"]), AS_OPT = new Set(["runtime", "worktree"]);
const BR_REQ = new Set(["sha256", "bytes"]), OPT_REQ = new Set(["label", "recommended"]);
const WS_STEP = new Set(["op", "of", "dir"]), WS_VERDICT = new Set(["verdict", "of"]);
const USAGE_COUNTS = new Set([...TOKEN_KEYS, "wall_ms"]);
const isCount = (v) => Number.isInteger(v) && v >= 0;
function checkUsage(e) {
  if (e.usage === undefined) return;
  const msg = "usage is {" + [...USAGE_COUNTS].join(", ") + ": int >= 0, cache_hit_rate: 0..1 | null}, each optional, on attempt_fail and proof events only";
  if ((e.kind !== "attempt_fail" && e.kind !== "proof") || !isObj(e.usage) || !Object.keys(e.usage).length) fail(msg);
  for (const [k, v] of Object.entries(e.usage)) if (USAGE_COUNTS.has(k) ? !isCount(v) : k !== "cache_hit_rate" || !(v === null || (typeof v === "number" && v >= 0 && v <= 1))) fail(msg);
}
function checkWorkspace(e) {
  const ws = e.workspace;
  if (e.kind === "workspace_hold" || e.kind === "workspace_ready") {
    const msg = e.kind + " carries workspace {op: create|wake, of: <proposal event id>, dir: path|null}";
    checkKeys(ws, WS_STEP, null, msg);
    if ((ws.op !== "create" && ws.op !== "wake") || !isText(ws.of) || !isTextOrNull(ws.dir) || !isText(e.body)) fail(msg);
  } else if (ws === undefined) return;
  else if (e.kind === "intent") { if (e.role !== "bot" || !isObj(ws) || Object.keys(ws).length !== 1 || ws.op !== "create") fail('workspace on an intent is {op: "create"}, on a bot\'s proposal of a new workspace only'); }
  else if (e.kind === "reply") {
    if (e.role !== "human") fail("workspace on a reply is a human's ruling only: a bot never confirms a workspace");
    checkKeys(ws, WS_VERDICT, null, "workspace on a reply is {verdict: confirm|decline, of: <proposal event id>}");
    if ((ws.verdict !== "confirm" && ws.verdict !== "decline") || !isText(ws.of)) fail("workspace on a reply is {verdict: confirm|decline, of: <proposal event id>}");
  } else fail("workspace is set on intent, reply, workspace_hold and workspace_ready events only");
}

const OBSERVE_KINDS = new Set(["observe_ok", "observe_drift"]), OBSERVE_FIELDS = ["head", "summary", "dead_end", "witness", "url"], OBSERVED_HEAD = /^[0-9a-z]{7,64}$/i;
const holdsList = (v) => Array.isArray(v) || (isObj(v) && Object.values(v).some(holdsList));
export const setpointProblem = (v) => (isSetpoint(v) ? null : "setpoint is a non-blank string of at most " + SETPOINT_CHARS + " characters");
export const observeWindowProblem = (v) => (isObserveWindow(v) ? null : "observe_window_s is a whole number of seconds in " + OBSERVE_WINDOW.join(".."));
export function witnessProblem(v) {
  if (!isObj(v) || holdsList(v)) return "witness is a JSON object of aggregates: no array at any depth, so no raw rows reach the ledger";
  return utf8Bytes(JSON.stringify(v)) > WITNESS_BYTES ? "witness is at most " + WITNESS_BYTES + " bytes of JSON" : null;
}
function checkObserve(e) {
  if (e.setpoint !== undefined || e.observe_window_s !== undefined) {
    if (e.setpoint === undefined || (e.kind !== "intent" && e.kind !== "verify")) fail("setpoint is set on intent and verify events only, and observe_window_s next to it");
    if (e.kind === "verify" && e.observe_window_s !== undefined) fail("observe_window_s is set on intent events only");
    const no = setpointProblem(e.setpoint) ?? (e.observe_window_s === undefined ? null : observeWindowProblem(e.observe_window_s));
    if (no) fail(no);
  }
  if (!OBSERVE_KINDS.has(e.kind)) { for (const k of OBSERVE_FIELDS) if (e[k] !== undefined) fail(k + " is set on observe_ok and observe_drift events only"); return; }
  if (typeof e.head !== "string" || !OBSERVED_HEAD.test(e.head)) fail(e.kind + " names the head it observed: 7 to 64 letters and digits");
  if (!isText(e.summary) || e.summary.length > OBSERVE_SUMMARY_CHARS) fail(e.kind + " carries a summary of 1 to " + OBSERVE_SUMMARY_CHARS + " characters");
  if (e.dead_end !== undefined && (e.kind !== "observe_drift" || !isText(e.dead_end))) fail("dead_end is a non-empty string, on observe_drift events only");
  if (e.url !== undefined && !isText(e.url)) fail("url is a non-empty string when set");
  const no = e.witness === undefined ? null : witnessProblem(e.witness);
  if (no) fail(no);
}

export function checkEvent(e) {
  if (!isText(e.id)) fail("id required");
  if (!isText(e.ts) || (!ISO_FAST.test(e.ts) && Number.isNaN(Date.parse(e.ts)))) fail("ts must be an ISO time");
  if (!KIND_SET.has(e.kind)) fail("kind must be one of " + KINDS.join("|"));
  e.role = storedRole(e.role);
  if (!ROLE_SET.has(e.role)) fail("role must be one of " + ROLES.map(shownRole).join("|"));
  if (!isText(e.repo)) fail("repo required");
  if (!isText(e.author)) fail("author required");
  if (REPO_KINDS.has(e.kind) ? e.thread !== null : e.kind !== "verify" && !isText(e.thread)) fail(e.kind + (REPO_KINDS.has(e.kind) ? " is about a repo and takes no thread" : " needs a thread"));
  if (e.kind === "verify" && e.thread !== null && !isText(e.thread)) fail("a verify's thread is null or a thread id");
  if (SYSTEM_KINDS.has(e.kind) && e.role !== "system") fail(e.kind + " is written by the system only");
  if (e.role === "bot") {
    if (!BOT_KINDS.has(e.kind)) fail("a bot writes reply, decision or intent only, not " + e.kind);
    if (!BOT_AUTHOR.test(e.author) || e.terminal !== null) fail("a bot writes as bot:<id>, from no terminal");
    for (const k of ["approval_of", "approved_head", "tier", "owns", "rethink", "dead_ends", "attempt"]) if (e[k] !== undefined) fail("a bot's event carries no " + k + ": only a human approves");
  }
  if (!isTextOrNull(e.thread) || !isTextOrNull(e.parent_thread) || !isTextOrNull(e.terminal) || !isTextOrNull(e.idempotency_key) || !isTextOrNull(e.body)) fail("thread, parent_thread, terminal, idempotency_key, body are string|null");
  if (!Array.isArray(e.needs) || !e.needs.every(isText)) fail("needs must be string[]");
  if ((e.kind === "intent") !== isText(e.title)) fail("title is set on intent events and only there");
  if (e.kind !== "intent" && e.needs.length) fail("needs are set on intent events only");
  if (e.kind !== "intent" && e.kind !== "reparent" && e.parent_thread !== null) fail("parent_thread is set on intent and reparent events only");
  if ((e.kind === "blocked") !== (e.blocked_kind !== null)) fail("blocked_kind is set on blocked events and only there");
  if (e.blocked_kind !== null && !BLOCKED_SET.has(e.blocked_kind)) fail("blocked_kind must be " + BLOCKED_KINDS.join("|"));
  e.body_ref ??= null; e.successor ??= null; e.options ??= null;
  if (e.body_ref !== null) {
    checkKeys(e.body_ref, BR_REQ, null, "body_ref must be {sha256, bytes} next to a preview body, or null");
    if (!SHA64.test(e.body_ref.sha256) || !Number.isInteger(e.body_ref.bytes) || e.body_ref.bytes < 1 || !isText(e.body)) fail("body_ref must be {sha256, bytes} next to a preview body, or null");
  }
  if (e.options !== null) {
    const msg = "options must be [{label, recommended}] with at most one recommended, or null";
    if (!Array.isArray(e.options) || !e.options.length) fail(msg);
    let recs = 0;
    for (const o of e.options) { checkKeys(o, OPT_REQ, null, msg); if (!isText(o.label) || typeof o.recommended !== "boolean" || (o.recommended && ++recs > 1)) fail(msg); }
    if (e.kind !== "blocked") fail("options are set on blocked events only");
  }
  if (e.dead_ends !== undefined && (!Array.isArray(e.dead_ends) || !e.dead_ends.length || !e.dead_ends.every(isText))) fail("dead_ends must be a non-empty string[] when set");
  if (e.tier !== undefined && (e.kind !== "intent" || !AUTO_TIERS.includes(e.tier))) fail("tier is " + AUTO_TIERS.join("|") + ", on intent events only");
  if (e.owns !== undefined && (e.kind !== "intent" || !Array.isArray(e.owns) || !e.owns.length || !e.owns.every(isText))) fail("owns is a non-empty string[], on intent events only");
  if (e.attempt !== undefined && !isText(e.attempt)) fail("attempt is a non-empty string when set");
  if (e.branch !== undefined && (e.kind !== "dispatch" || !isText(e.branch))) fail("branch is a non-empty string, on dispatch events only");
  if (e.gate !== undefined && ((e.kind !== "attempt_fail" && e.kind !== "attempt_bounce") || !isText(e.gate))) fail("gate is a non-empty string, on attempt_fail and attempt_bounce events only");
  if (e.kind === "attempt_bounce" && (!isText(e.attempt) || !isText(e.gate))) fail("attempt_bounce names its attempt and gate");
  if (e.blocked_head !== undefined && (e.kind !== "blocked" || !isText(e.blocked_head))) fail("blocked_head is a non-empty string, on blocked events only");
  if (e.approval_of !== undefined && (e.kind !== "reply" || e.role !== "human" || !isText(e.approval_of))) fail("approval_of is a non-empty string, on a human reply only");
  if (e.approved_head !== undefined && (e.approval_of === undefined || !isText(e.approved_head))) fail("approved_head is a non-empty string, next to approval_of only");
  if (e.to_bot !== undefined && (e.to_bot !== true || e.kind !== "reply" || e.role !== LEAD_ROLE)) fail("to_bot is true, on a lead's reply only");
  if (e.rethink !== undefined && ((e.kind !== "reply" && e.kind !== "decision" && e.kind !== "dispatch") || e.role !== LEAD_ROLE || !isText(e.rethink))) fail("rethink is a non-empty string, on a lead's reply, decision or dispatch only");
  if ((e.kind === "proof") !== (e.proof !== undefined) || (e.proof !== undefined && (!isObj(e.proof) || !isText(e.proof.branch) || !isText(e.proof.head) || !isText(e.attempt)))) fail("proof is {branch, head, ...} with an attempt, on proof events and only there");
  if ((e.kind === "supersede") !== isText(e.successor)) fail("successor is set on supersede events and only there");
  checkWorkspace(e);
  checkUsage(e);
  checkObserve(e);
  if (e.checkpoint !== undefined && (e.kind !== "attempt_fail" || !isText(e.checkpoint) || utf8Bytes(e.checkpoint) > CHECKPOINT_BYTES)) fail("checkpoint is a non-empty string of at most " + CHECKPOINT_BYTES + " bytes, on attempt_fail events only");
  if (e.evidence !== null) {
    checkKeys(e.evidence, EV_REQ, EV_OPT, "evidence keys must be exactly cmd, exit, head, summary, and an optional url");
    if ("url" in e.evidence && !isText(e.evidence.url)) fail("evidence.url is a non-empty string when set");
    if (!isTextOrNull(e.evidence.cmd) || !isIntOrNull(e.evidence.exit) || !isTextOrNull(e.evidence.head) || !isTextOrNull(e.evidence.summary)) fail("evidence field types: cmd string|null, exit int|null, head string|null, summary string|null");
  }
  if (e.kind === "verify" && (!e.evidence || !isText(e.evidence.head) || !isText(e.evidence.cmd) || e.evidence.exit === null)) fail("verify needs evidence with cmd, exit and head");
  if ((e.kind === "dispatch") !== (e.assignee !== null)) fail("assignee is set on dispatch events and only there");
  if (e.assignee !== null) {
    const a = e.assignee, msg = "assignee must be {worker, terminal|null, runtime?: hc|rex, worktree?: path}";
    checkKeys(a, AS_REQ, AS_OPT, msg);
    if (!isText(a.worker) || !isTextOrNull(a.terminal) || (a.runtime !== undefined && a.runtime !== "hc" && a.runtime !== "rex") || (a.worktree !== undefined && !isText(a.worktree))) fail(msg);
  }
  return e;
}

export function makeEvent(input, now = Date.now()) {
  const extra = Object.keys(input).filter((k) => !FIELD_SET.has(k));
  if (extra.length) fail("unknown fields: " + extra.join(", "));
  const event = Object.fromEntries(FIELDS.map((k) => [k, input[k] ?? (k === "needs" ? [] : null)]));
  for (const k of OPTIONAL_FIELDS) if (input[k] != null) event[k] = input[k];
  event.id ??= newEventId(now); event.ts ??= new Date(now).toISOString();
  return checkEvent(event);
}

function parseInto(text, seenIds, seenKeys, out) {
  for (let pos = 0, len = text.length; pos < len;) {
    let nl = text.indexOf("\n", pos); if (nl < 0) nl = len;
    if (nl > pos) {
      let ev;
      try { ev = checkEvent(JSON.parse(text.slice(pos, nl))); } catch { pos = nl + 1; continue; }
      if (!seenIds.has(ev.id) && (!ev.idempotency_key || !seenKeys.has(ev.idempotency_key))) {
        seenIds.add(ev.id); if (ev.idempotency_key) seenKeys.add(ev.idempotency_key); out.push(ev);
      }
    }
    pos = nl + 1;
  }
}
export function parseEvents(text) { const out = []; parseInto(text ?? "", new Set(), new Set(), out); return out; }

const FEED_CACHE = new Map();
export function feedStamp(path) {
  try { const st = statSync(path, { bigint: true }); return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`; }
  catch (err) { if (err.code === "ENOENT") return "0"; throw err; }
}
function readCachedSync(path) {
  let st;
  try { st = statSync(path, { bigint: true }); }
  catch (err) { if (err.code === "ENOENT") { FEED_CACHE.delete(path); return { events: [], size: 0n, endsWithNl: true }; } throw err; }
  const c = FEED_CACHE.get(path);
  if (c && c.ino === st.ino && c.size === st.size && c.mtimeNs === st.mtimeNs && c.ctimeNs === st.ctimeNs) return c;
  if (c && c.ino === st.ino && st.size > c.size && c.size > 0n && c.tail.length > 0 && c.endsWithNl) {
    const oldSize = Number(c.size), tLen = c.tail.length, want = tLen + (Number(st.size) - oldSize), buf = Buffer.allocUnsafe(want);
    const fd = openSync(path, "r");
    let got = 0;
    try { got = readSync(fd, buf, 0, want, oldSize - tLen); } finally { closeSync(fd); }
    if (got === want && buf.subarray(0, tLen).equals(c.tail)) {
      const added = [];
      parseInto(buf.subarray(tLen).toString("utf8"), c.seenIds, c.seenKeys, added);
      const events = added.length ? extendEvents(c.events, added) : c.events;
      c.size = st.size; c.mtimeNs = st.mtimeNs; c.ctimeNs = st.ctimeNs; c.events = events;
      c.tail = Buffer.from(buf.subarray(Math.max(0, buf.length - 64))); c.endsWithNl = !c.tail.length || c.tail[c.tail.length - 1] === 10;
      return c;
    }
  }
  const buf = readFileSync(path), seenIds = new Set(), seenKeys = new Set(), events = [];
  parseInto(buf.toString("utf8"), seenIds, seenKeys, events);
  const tail = buf.length ? Buffer.from(buf.subarray(Math.max(0, buf.length - 64))) : Buffer.alloc(0);
  if (FEED_CACHE.size >= 16) FEED_CACHE.delete(FEED_CACHE.keys().next().value);
  const entry = { ino: st.ino, size: st.size, mtimeNs: st.mtimeNs, ctimeNs: st.ctimeNs, tail, endsWithNl: !tail.length || tail[tail.length - 1] === 10, seenIds, seenKeys, events };
  FEED_CACHE.set(path, entry);
  return entry;
}
export async function readEvents(path) { return readCachedSync(path).events; }

export const blobPath = (file, sha) => dirname(file) + "/blobs/" + sha;
export const sha256 = (data) => new Bun.CryptoHasher("sha256").update(data).digest("hex");
export function preview(text, lines, chars) {
  const cut = [...text.split("\n").slice(0, lines).join("\n")].slice(0, chars).join("");
  return cut === text ? text : cut.trimEnd() + " …";
}
export async function externalize(file, fields) {
  if (!fields.body || Buffer.byteLength(fields.body) <= INLINE_BYTES) return fields;
  const bytes = Buffer.from(fields.body), sha = sha256(bytes), path = blobPath(file, sha);
  if (!existsSync(path)) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path + "." + process.pid + ".tmp", bytes); renameSync(path + "." + process.pid + ".tmp", path); }
  return { ...fields, body: preview(fields.body, 6, 280), body_ref: { sha256: sha, bytes: bytes.length } };
}
async function readBlob(file, sha) {
  const path = blobPath(file, sha), data = await Bun.file(path).bytes().catch(() => null);
  if (!data) return { text: null, why: "is missing at " + path };
  return sha256(data) === sha ? { text: new TextDecoder().decode(data), why: null } : { text: null, why: "fails its sha256 at " + path };
}
export async function fullBody(file, e) {
  if (!e.body_ref) return e.body;
  const { text, why } = await readBlob(file, e.body_ref.sha256);
  if (text === null) throw new Exit(1, "body of " + e.id + " " + why);
  return text;
}
const BLOB_TEXT = new Map();
export async function cachedBody(file, e) {
  if (!e.body_ref) return e.body;
  const sha = e.body_ref.sha256;
  if (!BLOB_TEXT.has(sha)) {
    const { text } = await readBlob(file, sha);
    if (text === null) return e.body;
    BLOB_TEXT.set(sha, text);
  }
  return BLOB_TEXT.get(sha);
}

let libc;
async function flock() {
  if (!libc) {
    const { dlopen, FFIType } = await import("bun:ffi");
    libc = dlopen(process.platform === "darwin" ? "libc.dylib" : "libc.so.6", { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
  }
  return libc.symbols.flock;
}
export async function lockExclusive(fd) { if ((await flock())(fd, 2) !== 0) fail("flock failed"); }
export const tryLock = async (fd) => (await flock())(fd, 2 | 4) === 0;
const writers = new Map();
async function oneWriter(path, fn) {
  const prev = writers.get(path) ?? null;
  let done;
  const mine = new Promise((r) => { done = r; });
  writers.set(path, mine);
  try { if (prev) await prev; return await fn(); }
  finally { done(); if (writers.get(path) === mine) writers.delete(path); }
}
export const appendEvents = (path, build) => oneWriter(path, () => appendLocked(path, build));
async function appendLocked(path, build) {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "a");
  try {
    await lockExclusive(fd);
    const { events, size, endsWithNl } = readCachedSync(path), added = (await build(events)).map(checkEvent);
    if (!added.length) return added;
    const data = Buffer.from((size > 0n && !endsWithNl ? "\n" : "") + added.map((e) => JSON.stringify(e) + "\n").join(""));
    let wrote = 0;
    try { wrote = writeSync(fd, data); } finally { if (wrote !== data.length) ftruncateSync(fd, Number(size)); }
    if (wrote !== data.length) fail("the feed took only " + wrote + " of " + data.length + " bytes, nothing was recorded");
    return added;
  } finally { closeSync(fd); }
}
export async function appendEvent(path, idempotencyKey, build, { scope = null, same = null } = {}) {
  const key = idempotencyKey && scope ? scope + ":" + idempotencyKey : idempotencyKey;
  let existing = null;
  const [event] = await appendEvents(path, async (events) => {
    existing = (key && events.find((e) => e.idempotency_key === key)) || null;
    return existing ? [] : [await build(events, key)];
  });
  if (!existing) return { event, duplicate: false };
  return same && !same(existing) ? { event: existing, duplicate: false, conflict: true } : { event: existing, duplicate: true };
}


export const parseDuration = (s) => { const m = /^([1-9]\d*)([mhd])$/.exec(s ?? ""); return m ? Number(m[1]) * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2]] : null; };
export function pruneCandidates(snapshots, { repo = null, olderThan, now = Date.now() }) {
  const picked = new Set(snapshots.filter((t) => !t.retired && (!repo || t.repo === repo) && (t.status === "OPEN" || t.status === "STALE") && now - Date.parse(t.updated) > olderThan).map((t) => t.thread));
  for (let changed = true; changed;) {
    changed = false;
    for (const t of snapshots) if (!t.retired && !picked.has(t.thread)) for (const id of [t.parent_thread, ...t.needs]) if (picked.delete(id)) changed = true;
  }
  return sortThreads(snapshots.filter((t) => picked.has(t.thread)));
}

export const liveCandidates = (snapshots) => snapshots.filter((t) => t.terminal && !t.blocked_kind);
const RANK = ({ status, retired }) => (retired ? 4 : status.startsWith("BLOCKED") ? 0 : status.startsWith("LIVE") ? 1 : status.startsWith("VERIFIED") ? 3 : 2);
export const sortThreads = (snapshots) => [...snapshots].sort((a, b) => RANK(a) - RANK(b) || (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
export const FILTERS = { all: () => true, current: (t) => !t.retired, open: (t) => !t.retired && !t.status.startsWith("VERIFIED"), ready: isReady, stale: isStale, blocked: (t) => t.status.startsWith("BLOCKED"), live: isLive };
export function selectThreads(snapshots, { filter = "current", repo = null } = {}) {
  if (!FILTERS[filter]) usage("filter must be one of " + Object.keys(FILTERS).join("|"));
  return sortThreads(snapshots).filter((t) => (!repo || t.repo === repo) && FILTERS[filter](t));
}
export function relTime(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(ts)) / 1000));
  return s < 60 ? "now" : s < 3600 ? Math.floor(s / 60) + "m" : s < 172800 ? Math.floor(s / 3600) + "h" : Math.floor(s / 86400) + "d";
}
export function fmtElapsed(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  return m < 1 ? "<1m" : m < 60 ? m + "m" : Math.floor(m / 60) + "h" + (m % 60 ? (m % 60) + "m" : "");
}
export const repoOfCwd = (cwd, repos) => (cwd ?? "").split("/").reverse().find((s) => repos.has(s)) ?? null;
export function staleApproval(t, forEvent = null, forHead = null) {
  if (forEvent && t.blocked_event_id !== forEvent) return "approval stale: " + t.thread + (t.blocked_event_id ? " now asks " + t.blocked_event_id : " asks nothing now") + ", not " + forEvent;
  if (forHead && !sameHead(t.blocked_head, forHead)) return "approval stale: " + t.thread + " asks about " + (t.blocked_head ? shortHead(t.blocked_head) : "no head") + ", not " + shortHead(forHead);
  return null;
}
