// The ledger: the event schema, the append-only JSONL log (flock, idempotency, blobs beside it) and the pure fold of its
// events into thread snapshots with their status. A leaf: it imports no other cli/ module (tests/feed-cli.test.js holds that).
import { openSync, closeSync, readSync, writeSync, ftruncateSync, readFileSync, statSync, mkdirSync, existsSync, writeFileSync, renameSync } from "node:fs";
import { pinArtifacts, clip, oneLine, isLive, isReady, isStale, isObj } from "../core/view.js";

// The lead's role is stored as "orchestrator", the value every log already holds and every older reader knows (one it does not
// know makes it drop the whole event). "lead" is the name people use: taken wherever a role is given or read, and shown.
// "bot": an external chat bot over the /v1 contract (cli/bot.js), never through the CLI. A reader older than it drops a bot's
// events, which are relays and proposals only: losing one approves nothing.
export const ROLES = ["orchestrator", "worker", "human", "system", "bot"], LEAD_ROLE = "orchestrator";
export const storedRole = (r) => (r === "lead" ? LEAD_ROLE : r);
export const shownRole = (r) => (r === LEAD_ROLE ? "lead" : r);
export const KINDS = ["intent", "dispatch", "progress", "evidence", "decision", "blocked", "reply", "verify", "withdraw", "supersede", "reparent",
  "attempt_fail", "attempt_bounce", "attempt_cancel", "proof", "auto_hold", "auto_resume", "auto_pause", "auto_unpause", "auto_delivered", "auto_ship_fail", "auto_ship_ok",
  "workspace_hold", "workspace_ready"];
export const RETIRE_KINDS = ["withdraw", "supersede"];
export const BLOCKED_KINDS = ["needs_input", "awaiting_approval"];
export const FIELDS = ["id", "ts", "thread", "parent_thread", "needs", "repo", "author", "role", "terminal", "kind", "blocked_kind", "idempotency_key", "title", "body", "body_ref", "evidence", "assignee", "successor", "options"];
// Optional keys: present only on the events that carry them. dead_ends: failed paths, on replies. The rest belong to autonomous
// delivery (cli/reconciler.js folds them): tier and owns on an intent; attempt (which try of the goal) on the events about
// one, with its branch on the dispatch and the refusing gate on its attempt_fail or attempt_bounce (sent back to its live
// worker once); proof, what cli/kernel.js vouched for.
// Versioned approval: blocked_head, the commit a blocked question is about; approval_of and approved_head, on a human reply, the
// blocked event it answered and that event's head. An approval binds to that one snapshot: a newer question or head voids it.
// rethink: on a lead's reply, decision or dispatch, the root cause and new approach that reset the rework breaker (core/ratchet.js).
// to_bot: true on a lead's reply addressed to the external bots of its repo (loomr reply --to-bot): their webhook pushes it
// (core/bot-spike.js leadMessagesOf); it wakes no worker and is no rework.
export const OPTIONAL_FIELDS = ["dead_ends", "tier", "owns", "attempt", "branch", "gate", "proof", "blocked_head", "approval_of", "approved_head", "rethink", "workspace", "to_bot"], AUTO_TIERS = ["L0", "L1", "L2"];
export const INLINE_BYTES = 1024, IDLE_MS = 3600e3;
export const DEFAULT_FILE = process.env.HOME + "/loomr/.state/feed-v2.jsonl";

// What a bot may write: an answer (reply, decision) or a proposal (intent), as "bot:<id>", from no terminal.
const BOT_KINDS = new Set(["reply", "decision", "intent"]), BOT_AUTHOR = /^bot:[a-z0-9][a-z0-9_-]{0,31}$/;
const ROLE_SET = new Set(ROLES), KIND_SET = new Set(KINDS), RETIRE_SET = new Set(RETIRE_KINDS), BLOCKED_SET = new Set(BLOCKED_KINDS);
// Only these answer a blocked question; progress (a note), evidence and intent leave it in the Inbox. A passing verify of the
// evidence head written after the blocked also clears it (finalizeFold). An awaiting_approval question is a human's alone: only a
// human's reply, or the thread's retirement, closes it (closesQuestion).
const UNBLOCK_SET = new Set(["reply", "decision", "dispatch", "withdraw", "supersede"]);
// A human answer that turns an approval question down: "Not now", "no", "deny", "reject", "cancel", "do not merge"... It closes
// the question and approves nothing. Every other human answer to it approves the question and its head.
const REFUSAL = /^(?:no|nope|nah|not|never|deny|denied|declined?|reject(?:ed)?|refused?|cancel(?:l?ed)?|abort(?:ed)?|stop|hold|wait|later|don'?t|do\s+not)\b/i;
export const refusesApproval = (body) => REFUSAL.test(String(body ?? "").replace(/^[\s"'`*_>(\[-]+/, ""));
const FIELD_SET = new Set([...FIELDS, ...OPTIONAL_FIELDS]);
// About a repo, not a thread. And the facts only the reconciler may state: a worker's CLI has no way to write them.
const REPO_KINDS = new Set(["auto_pause", "auto_unpause"]), SYSTEM_KINDS = new Set(["attempt_fail", "attempt_bounce", "attempt_cancel", "proof", "auto_delivered", "auto_ship_fail", "auto_ship_ok", "workspace_hold", "workspace_ready"]);
const ISO_FAST = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?Z$/;
const SHA64 = /^[0-9a-f]{64}$/, LINK = /https?:\/\/[^\s"'<>()[\]{}\uff0c\u3002\u3001\uff1b\uff01\uff1f]+/i;
const dirname = (p) => p.slice(0, p.lastIndexOf("/")) || "/";

export class Exit extends Error { constructor(code, message, usage = false) { super(message); this.exit = code; this.usage = usage; } }
export const fail = (m) => { throw new Exit(2, m); };
export const usage = (m) => { throw new Exit(2, m, true); };

export const newEventId = (now = Date.now()) => "e" + now.toString(36) + [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("");
const isText = (v) => typeof v === "string" && v.length > 0;
const isTextOrNull = (v) => v === null || typeof v === "string";
const isIntOrNull = (v) => v === null || Number.isInteger(v);

// Zero-allocation object shape check: exact required keys + allowed optional keys.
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
// The workspace phase (core/workspace.js): a bot's proposal of a new workspace, a human's ruling on a proposal, and the
// reconciler's hold and ready. Only a human rules: a bot's confirm, or a workspace_ready from anyone but the system, is refused.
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

export function checkEvent(e) {
  if (!isText(e.id)) fail("id required");
  if (!isText(e.ts) || (!ISO_FAST.test(e.ts) && Number.isNaN(Date.parse(e.ts)))) fail("ts must be an ISO time");
  if (!KIND_SET.has(e.kind)) fail("kind must be one of " + KINDS.join("|"));
  e.role = storedRole(e.role);
  if (!ROLE_SET.has(e.role)) fail("role must be one of " + ROLES.map(shownRole).join("|"));
  if (!isText(e.repo)) fail("repo required");
  if (!isText(e.author)) fail("author required");
  if (REPO_KINDS.has(e.kind) ? e.thread !== null : e.kind !== "verify" && !isText(e.thread)) fail(e.kind + (REPO_KINDS.has(e.kind) ? " is about a repo and takes no thread" : " needs a thread"));
  // A verify is repo-wide (thread null: every thread whose evidence head it names) or bound to one thread.
  if (e.kind === "verify" && e.thread !== null && !isText(e.thread)) fail("a verify's thread is null or a thread id");
  if (SYSTEM_KINDS.has(e.kind) && e.role !== "system") fail(e.kind + " is written by the system only");
  // G1: a bot never approves, and never states what only a human, the Lead or the reconciler may.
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

const FEED_CACHE = new Map(), DELTA_PARENT = new WeakMap(), FOLD_CACHE = new WeakMap(), SNAP_META = new WeakMap(), EMPTY_SET = new Set();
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
      const events = added.length ? c.events.concat(added) : c.events;
      if (added.length) DELTA_PARENT.set(events, { prev: c.events, from: c.events.length });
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
export async function fullBody(file, e) {
  if (!e.body_ref) return e.body;
  const path = blobPath(file, e.body_ref.sha256), data = await Bun.file(path).bytes().catch(() => null);
  if (!data) throw new Exit(1, "body of " + e.id + " is missing at " + path);
  if (sha256(data) !== e.body_ref.sha256) throw new Exit(1, "body of " + e.id + " fails its sha256 at " + path);
  return new TextDecoder().decode(data);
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
// LOCK_EX | LOCK_NB: false at once when another open file holds it. The lock goes with the descriptor, so a crash frees it.
export const tryLock = async (fd) => (await flock())(fd, 2 | 4) === 0;
// The writers of each feed in this process, one at a time. flock blocks the thread: a second writer here that reached it while
// the first awaited its build would block the very loop the first needs to finish, and the process would hang (serve takes
// concurrent writes: the page's, and a bot's resent message). Across processes flock alone orders them.
const writers = new Map();
async function oneWriter(path, fn) {
  const prev = writers.get(path) ?? null;
  let done;
  const mine = new Promise((r) => { done = r; });
  writers.set(path, mine);
  try { if (prev) await prev; return await fn(); }
  finally { done(); if (writers.get(path) === mine) writers.delete(path); }
}
// Appends every event that build(events) returns, or none: one lock, one write, and a write cut short is taken back.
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
// One event, or none when its idempotency key is in the log already. scope: whose key it is (a bot principal, "bot:grok"): the
// log keeps it as scope + ":" + key, so one principal's key never answers for another's, and build sees that stored key as
// its argument. same(existing): whether the logged event is this same request. A key reused for a different one is a
// conflict ({conflict: true}, nothing written), never a duplicate that swallows the new request in silence.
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

export const shortHead = (h) => (h ?? "").slice(0, 7);
export const sameHead = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a)) && Math.min(a.length, b.length) >= 7;
// The heads in known that short abbreviates, one per commit: a head and its own abbreviation are one commit, two heads that
// part after the prefix are two. More than one means short names nobody for sure.
export function expansions(short, known) {
  const longer = [...new Set(known)].filter((h) => h && h.length > short.length && h.startsWith(short)).sort((a, b) => b.length - a.length);
  return longer.filter((h, i) => !longer.slice(0, i).some((x) => x.startsWith(h)));
}

export function artifactOf(e) {
  const ev = e.evidence;
  if (!ev || !e.thread) return null;
  let url = ev.url;
  if (url === undefined) {
    const hit = (ev.summary?.includes("http") && ev.summary.match(LINK)) || (ev.cmd?.includes("http") && ev.cmd.match(LINK));
    url = hit?.[0]?.replace(/[.,;:!?]+$/, "");
  }
  return url ? { url, label: clip(oneLine(ev.summary).replace(url, "") || e.body, 80), thread: e.thread, ts: e.ts, explicit: "url" in ev } : null;
}

// The runtime a stored terminal id names when its dispatch did not say: a rex block is "block:<id>", every other id is hc's.
// cli/runtime.js runtimeOf(id, "auto") draws the same line (tests/feed-cli.test.js holds the two together).
export const terminalRuntime = (id) => (id.startsWith("block:") ? "rex" : "hc");

const blankThread = (thread, e) => ({
  thread, status: "OPEN", repo: e.repo, title: null, parent_thread: null, needs: [], needs_open: [], children: [], tier: null,
  author: e.author, created: e.ts, updated: e.ts, events: 0, terminal: null, runtime: null, worker: null, worktree: null, dispatcher_terminal: null,
  blocked_kind: null, blocked_reason: null, blocked_options: null, blocked_at: null, blocked_event_id: null, blocked_head: null, approval: null, approval_asked: false, dispatched_at: null, delivered_at: null, terminal_status: null, evidence_head: null, verified: false, verify: null, retired: null, needs_retired: {}, artifacts: [], dead_ends: [],
});

// Whether e closes t's open question, and whether it approves it. An approval is a human's reply that names the question it
// answers (approval_of, approved_head: written under the feed's lock) and does not turn it down; nothing else records one.
const closesQuestion = (t, e) => t.blocked_kind !== "awaiting_approval" || RETIRE_SET.has(e.kind) || ((e.kind === "reply" || e.kind === "decision") && e.role === "human");
const approves = (t, e) => e.kind === "reply" && e.role === "human" && t.blocked_kind === "awaiting_approval" && Boolean(t.blocked_event_id) && e.approval_of === t.blocked_event_id
  && (e.approved_head ?? null) === t.blocked_head && !refusesApproval(e.body);

// The newest verify per scope (one thread, or "" for repo-wide) and 7-char head.
const shortKey = (thread, head) => (thread ?? "") + "\0" + head.slice(0, 7);

function foldOne(state, e) {
  if (e.kind === "verify") {
    let b = state.verifies.get(e.repo);
    if (!b) state.verifies.set(e.repo, (b = { list: [], byShort: new Map() }));
    const v = { id: e.id, thread: e.thread, ts: e.ts, head: e.evidence.head, exit: e.evidence.exit, cmd: e.evidence.cmd };
    state.seq.set(v, ++state.n);
    b.list.push(v); if (v.head.length >= 7) b.byShort.set(shortKey(v.thread, v.head), v);
    return;
  }
  if (!e.thread) return;
  let t = state.threads.get(e.thread);
  if (!t) state.threads.set(e.thread, (t = blankThread(e.thread, e)));
  t.events++; if (e.ts > t.updated) t.updated = e.ts;
  const k = e.kind;
  if (k === "intent") { t.title = e.title; t.repo = e.repo; t.parent_thread = e.parent_thread; t.needs = e.needs; t.tier = e.tier ?? null; t.author = e.author; t.created = e.ts; }
  else if (k === "dispatch") { const a = e.assignee; t.worker = a.worker; t.terminal = a.terminal; t.dispatched_at = e.ts; t.runtime = a.terminal ? a.runtime ?? terminalRuntime(a.terminal) : null; if (a.worktree !== undefined) t.worktree = a.worktree; if (e.terminal != null) t.dispatcher_terminal = e.terminal; if (e.attempt) state.seats.set(e.thread + "\0" + e.attempt, { worker: t.worker, terminal: t.terminal, runtime: t.runtime, worktree: a.worktree ?? null }); }
  // Several models may race on one goal. The proven one's seat is the thread's from here on, so a retire reclaims the winner's.
  else if (k === "proof") Object.assign(t, state.seats.get(e.thread + "\0" + e.attempt));
  else if (k === "reparent") t.parent_thread = e.parent_thread;
  else if (RETIRE_SET.has(k)) t.retired = { event: e.id, ts: e.ts, successor: e.successor };
  if (e.role !== "system") {
    // approval: the last awaiting_approval a human approved, bound to that question and its head. A newer question voids it.
    // approval_asked: the thread ever asked for one, so the reconciler ships it only at a head a human approved.
    if (k === "blocked") {
      Object.assign(t, { blocked_kind: e.blocked_kind, blocked_reason: e.body, blocked_options: e.options, blocked_at: e.ts, blocked_event_id: e.id, blocked_head: e.blocked_head ?? null, approval: null });
      if (e.blocked_kind === "awaiting_approval") t.approval_asked = true;
      state.seq.set(t, ++state.n);
    } else if (UNBLOCK_SET.has(k) && closesQuestion(t, e)) {
      if (approves(t, e)) t.approval = { event_id: t.blocked_event_id, head: t.blocked_head, reply_id: e.id, ts: e.ts, author: e.author };
      unblock(t);
    }
    // Delivered: the worker's latest evidence with no dispatch or human reply after it.
    if (k === "evidence" && e.role === "worker") t.delivered_at = e.ts;
    else if (k === "dispatch" || (k === "reply" && e.role === "human")) t.delivered_at = null;
  }
  for (const text of e.dead_ends ?? []) if (!t.dead_ends.some((d) => d.text === text)) t.dead_ends = [...t.dead_ends, { id: e.id, ts: e.ts, author: e.author, text }];
  if (e.evidence) {
    if (e.evidence.head && e.repo === t.repo) { t.evidence_head = e.evidence.head; state.evidenceSeq.set(e.thread, ++state.n); }
    const pin = artifactOf(e); if (pin) t.artifacts = pinArtifacts([pin, ...t.artifacts]);
  }
}

const unblock = (t) => Object.assign(t, { blocked_kind: null, blocked_reason: null, blocked_options: null, blocked_event_id: null, blocked_head: null });

function finalizeFold(state) {
  const byId = new Map(), baseSnaps = [], indexById = new Map();
  for (const raw of state.threads.values()) {
    const t = { ...raw, children: [], needs_open: [], needs_retired: {}, verify: null, verified: false, shell: false };
    byId.set(t.thread, t); indexById.set(t.thread, baseSnaps.length); baseSnaps.push(t);
  }
  // A verify vouches for one commit, and only for the evidence written before it. Heads of two lengths match by prefix only when
  // the shorter one abbreviates no other head the repo knows (expansions).
  const known = new Map(), knownOf = (repo) => {
    if (!known.has(repo)) known.set(repo, [...baseSnaps.filter((x) => x.repo === repo).map((x) => x.evidence_head), ...(state.verifies.get(repo)?.list ?? []).map((v) => v.head)].filter(Boolean));
    return known.get(repo);
  };
  const names = (a, b, repo) => a === b || (sameHead(a, b) && expansions(a.length < b.length ? a : b, knownOf(repo)).length === 1);
  for (const t of baseSnaps) {
    const own = state.verifies.get(t.repo);
    if (own) {
      // A verify bound to another thread never vouches for this one.
      const mine = (v) => !v.thread || v.thread === t.thread;
      let hit = null;
      if (t.evidence_head && t.evidence_head.length >= 7) {
        const a = own.byShort.get(shortKey(t.thread, t.evidence_head)), b = own.byShort.get(shortKey(null, t.evidence_head));
        const fast = a && (!b || state.seq.get(a) > state.seq.get(b)) ? a : b;
        hit = fast && fast.head === t.evidence_head ? fast : own.list.findLast((v) => mine(v) && names(v.head, t.evidence_head, t.repo));
      }
      t.verify = hit || own.list[own.list.length - 1] || null;
      t.verified = Boolean(hit && hit.exit === 0 && state.seq.get(hit) > (state.evidenceSeq.get(t.thread) ?? 0));
      // A passing verify answers a question asked before it, except a request for approval: that one waits for a human.
      if (t.verified && t.blocked_kind && t.blocked_kind !== "awaiting_approval" && state.seq.get(t.verify) > state.seq.get(state.threads.get(t.thread))) unblock(t);
    }
    if (t.parent_thread) byId.get(t.parent_thread)?.children.push(t.thread);
  }
  for (const t of baseSnaps) {
    let hasKid = false;
    for (const id of t.children) if (!byId.get(id)?.retired) { hasKid = true; break; }
    t.shell = hasKid;
  }
  const seen = new Set();
  const rolled = (t) => {
    if (t.verified || seen.has(t.thread)) return t.verified;
    seen.add(t.thread);
    if (!t.retired && !t.blocked_kind && !t.worker && !t.evidence_head && t.shell) {
      let allOk = true;
      for (const id of t.children) { const c = byId.get(id); if (c && !c.retired && !rolled(c)) { allOk = false; break; } }
      t.verified = allOk;
    }
    return t.verified;
  };
  for (const t of baseSnaps) rolled(t);
  for (const t of baseSnaps) {
    t.status = threadStatus(t, EMPTY_SET);
    if (t.needs.length) {
      const open = [], ret = {};
      for (const k of t.needs) { const x = byId.get(k); if (!x?.verified) open.push(k); if (x?.retired) ret[k] = x.retired.successor; }
      t.needs_open = open; t.needs_retired = ret;
    }
  }
  return { baseSnaps, indexById };
}

const cloneSnaps = (base) => {
  const n = base.length, out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = { ...base[i] };
  SNAP_META.set(out, { stamped: false });
  return out;
};
const isTrivialDelta = (state, e) => (e.kind === "progress" || e.kind === "reply" || e.kind === "decision") && !e.evidence && !e.dead_ends && state.threads.has(e.thread) && !state.threads.get(e.thread).blocked_kind;

export function foldThreads(events) {
  const cached = FOLD_CACHE.get(events);
  if (cached && cached.len === events.length) return cloneSnaps(cached.baseSnaps);
  const delta = DELTA_PARENT.get(events), prev = delta && FOLD_CACHE.get(delta.prev);
  let state, baseSnaps, indexById;
  if (prev && prev.state.applied === delta.from) {
    state = prev.state;
    let trivial = true;
    for (let i = delta.from; i < events.length; i++) if (!isTrivialDelta(state, events[i])) { trivial = false; break; }
    for (let i = delta.from; i < events.length; i++) foldOne(state, events[i]);
    state.applied = events.length;
    if (trivial) {
      baseSnaps = prev.baseSnaps.slice(); indexById = prev.indexById;
      for (let i = delta.from; i < events.length; i++) {
        const idx = indexById.get(events[i].thread), raw = state.threads.get(events[i].thread);
        baseSnaps[idx] = { ...baseSnaps[idx], events: raw.events, updated: raw.updated, delivered_at: raw.delivered_at };
      }
    } else ({ baseSnaps, indexById } = finalizeFold(state));
  } else {
    state = { verifies: new Map(), threads: new Map(), seats: new Map(), evidenceSeq: new Map(), applied: events.length, seq: new WeakMap(), n: 0 };
    for (let i = 0; i < events.length; i++) foldOne(state, events[i]);
    ({ baseSnaps, indexById } = finalizeFold(state));
  }
  FOLD_CACHE.set(events, { len: events.length, state, baseSnaps, indexById });
  return cloneSnaps(baseSnaps);
}

export function threadStatus(t, live) {
  if (t.retired) return t.retired.successor ? "SUPERSEDED:" + t.retired.successor : "WITHDRAWN";
  if (t.blocked_kind) return "BLOCKED:" + t.blocked_kind;
  if (t.terminal && live.has(t.terminal)) return "LIVE:" + t.terminal;
  if (t.verified) return "VERIFIED:" + (t.evidence_head ? shortHead(t.verify.head) : "children");
  return (t.evidence_head && t.verify) || t.terminal ? "STALE" : "OPEN";
}

// live: terminal ids (array or Set), or a Map id → runtime status (hc: working|idle|done|blocked|…, rex: null).
export function withStatus(snapshots, live = []) {
  const set = live instanceof Set || live instanceof Map ? live : live.length ? new Set(live) : EMPTY_SET;
  const stamp = (t, s) => { t.status = threadStatus(t, s); t.terminal_status = s instanceof Map && t.terminal ? s.get(t.terminal) ?? null : null; };
  const meta = SNAP_META.get(snapshots);
  if (meta) {
    if (set.size) {
      for (const t of snapshots) stamp(t, set);
      meta.stamped = true;
    } else {
      if (meta.stamped) for (const t of snapshots) stamp(t, EMPTY_SET);
      meta.stamped = false;
    }
    return snapshots;
  }
  let byId = null;
  for (const t of snapshots) {
    stamp(t, set);
    if (!t.needs.length) { t.needs_open = []; t.needs_retired = {}; continue; }
    if (!byId) { byId = new Map(); for (const x of snapshots) byId.set(x.thread, x); }
    const open = [], ret = {};
    for (const k of t.needs) { const x = byId.get(k); if (!x?.verified) open.push(k); if (x?.retired) ret[k] = x.retired.successor; }
    t.needs_open = open; t.needs_retired = ret;
  }
  return snapshots;
}
export const reduceThreads = (events, live = []) => withStatus(foldThreads(events), live);

export const parseDuration = (s) => { const m = /^([1-9]\d*)([mhd])$/.exec(s ?? ""); return m ? Number(m[1]) * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2]] : null; };
// Idle OPEN/STALE threads, minus every one a kept thread still hangs on as its parent or in its needs.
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
// Why a human answer pinned to forEvent (a blocked event id) or forHead (its head) no longer fits the thread t, or null. A thread
// that asks nothing now is stale too: the question was answered, withdrawn or replaced.
export function staleApproval(t, forEvent = null, forHead = null) {
  if (forEvent && t.blocked_event_id !== forEvent) return "approval stale: " + t.thread + (t.blocked_event_id ? " now asks " + t.blocked_event_id : " asks nothing now") + ", not " + forEvent;
  if (forHead && !sameHead(t.blocked_head, forHead)) return "approval stale: " + t.thread + " asks about " + (t.blocked_head ? shortHead(t.blocked_head) : "no head") + ", not " + shortHead(forHead);
  return null;
}
