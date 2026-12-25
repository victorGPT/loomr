import { fstatSync, openSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUNTIMES, SEND_NOTE, makeRuntime, noAnswer, runtimeOf, spawnExec } from "./runtime.js";
import { look, readThreads } from "./ledger.js";
import { claimGone, dropClaim, newClaim, openDb, readTx, writeTx } from "./db.js";
import { sameHead } from "../core/ledger.js";
import { kvAdvance, kvAll, kvGet, kvPin, kvPut, kvUpdate } from "./store.js";
import { markerOf, terminalMarkers } from "./registry.js";
import { listLiveOrchestrators, queryHc } from "./terminals.js";

export const patience = (quietMs, least, most) => Math.max(least, Math.min(most, quietMs / 4));
export const STAMP_SLACK_MS = 50;
export function fileStamp(path) {
  const s = statSync(path, { bigint: true, throwIfNoEntry: false });
  return s ? { key: s.dev + ":" + s.ino + ":" + s.size + ":" + s.mtimeNs, mtimeMs: Number(s.mtimeNs / 1000000n) } : null;
}
export function steadyStamp(paths) {
  const now = Date.now(), all = paths.map((p) => { try { return fileStamp(p); } catch { return null; } });
  return all.some((s) => s && Math.abs(now - s.mtimeMs) < STAMP_SLACK_MS) ? null : all.map((s) => s?.key ?? "-").join("|");
}
const WAL_HEADER = 48, WAL_READY = 12, INDEXES = new Map();
const inodeOf = (s) => s.dev + ":" + s.ino;
function committedAt(path) {
  const id = inodeOf(statSync(path, { bigint: true })), head = Buffer.alloc(2 * WAL_HEADER);
  if (!INDEXES.has(id)) { const fd = openSync(path, "r"); INDEXES.set(inodeOf(fstatSync(fd, { bigint: true })), fd); }
  const fd = INDEXES.get(id);
  if (fd === undefined || readSync(fd, head, 0, head.length, 0) !== head.length || !head[WAL_READY]) return null;
  return head.subarray(0, WAL_HEADER).equals(head.subarray(WAL_HEADER)) ? id + ":" + head.toString("hex", 0, WAL_HEADER) : null;
}
export function storeStamp(file) {
  try {
    const real = realpathSync(file), wal = statSync(real + "-wal", { bigint: true, throwIfNoEntry: false }), db = fileStamp(real), committed = committedAt(real + "-shm");
    return db && committed && [db.key, wal ? inodeOf(wal) + ":" + wal.size : "-", committed].join("|");
  } catch { return null; }
}

export const pidPath = (file) => join(dirname(file), "serve.pid");

export function serveAlive(file) {
  try { const pid = Number.parseInt(readFileSync(pidPath(file), "utf8"), 10); if (!(pid > 0)) return false; process.kill(pid, 0); return true; }
  catch (e) { return e?.code === "EPERM"; }
}
export const writeServePid = (file) => writeFileSync(pidPath(file), String(process.pid));
export function clearServePid(file) {
  try { if (readFileSync(pidPath(file), "utf8").trim() === String(process.pid)) unlinkSync(pidPath(file)); } catch {}
}

export function enqueueNotification(file, { to, runtime, thread, repo = null, role = "lead", kind = "evidence", summary, text = `evidence ready (${summary})`, msg, ts = new Date().toISOString() }) {
  const db = openDb(file), item = { to, runtime, thread, repo, role, kind, summary, text, msg, ts };
  writeTx(db, () => db.query("INSERT INTO notify_queue(payload, enqueued_at) VALUES (?, ?)").run(JSON.stringify(item), ts));
}

export function formatMergedNotification(items) {
  if (items.some((i) => (i.kind ?? "evidence") !== "evidence")) return formatMixed(items);
  const by = new Map();
  for (const i of items) by.set(i.thread, { summary: i.summary, n: (by.get(i.thread)?.n ?? 0) + 1 });
  const part = ([t, { summary, n }]) => `${t} (${summary})${n > 1 ? " ×" + n : ""}`;
  const all = [...by];
  if (all.length === 1) { const [t, { summary, n }] = all[0]; return `<loomr> ${t} evidence ready (${summary})${n > 1 ? " ×" + n : ""} · loomr show ${t}`; }
  return `<loomr> ${all.length} threads evidence ready: ${all.map(part).join(" · ")} · loomr show <T>`;
}

function formatMixed(items) {
  const by = new Map();
  for (const i of items) {
    const kind = i.kind ?? "evidence", text = i.text ?? `evidence ready (${i.summary})`, k = [i.thread, kind, kind === "reply" ? text : ""].join("\0");
    by.set(k, { thread: i.thread, text, n: (by.get(k)?.n ?? 0) + 1 });
  }
  const parts = [...by.values()], threads = new Set(parts.map((p) => p.thread));
  const lines = parts.map(({ thread, text, n }) => `${thread} ${text}${n > 1 ? " ×" + n : ""}`);
  return `<loomr> ${parts.length > 1 ? parts.length + " notices: " : ""}${lines.join(" | ")} · loomr show ${threads.size === 1 ? parts[0].thread : "<T>"}`;
}

export function feedThreads(file) {
  try { return new Map(readThreads(file).map((t) => [t.thread, t])); } catch { return new Map(); }
}

const bare = (t) => String(t ?? "").replace(/^hc:/, "");
export function sendersOf(threads, events) {
  const posted = new Map();
  for (const e of events) if (e.kind === "intent" && !posted.has(e.thread)) posted.set(e.thread, e.terminal);
  return new Map(threads.map((t) => [t.thread, bare(t.dispatcher_terminal ?? (t.dispatched_at ? null : posted.get(t.thread))) || null]));
}
function senderOf(file, id) {
  try { return look(file, (feed) => { const t = feed.thread(id); return t ? sendersOf([t], feed.timeline(id)).get(id) : null; }); } catch { return null; }
}
const mtimeOf = (p) => { try { return statSync(p).mtimeMs; } catch { return Number.NaN; } };

export function liveSnapshot({ file, env = process.env, exec = spawnExec } = {}) {
  const asked = new Map(), leads = new Map(), silent = new Map();
  let starts = null;
  const ask = async (runtime) => {
    if (!asked.has(runtime)) asked.set(runtime, await makeRuntime(runtime, { env, exec }).query());
    const got = asked.get(runtime);
    if (!got.ok) silent.set(runtime, noAnswer(runtime, got.why));
    return got.list;
  };
  const hcList = () => ask("hc"), live = async (runtime) => new Map(RUNTIMES[runtime].live(await ask(runtime)));
  const leadsOf = async (repo) => {
    if (!leads.has(repo)) leads.set(repo, repo ? await listLiveOrchestrators({ file, env, exec, repo, terminals: await hcList() }) : []);
    return leads.get(repo);
  };
  const startOf = async (id) => {
    if (!starts) {
      starts = new Map();
      try {
        for (const m of terminalMarkers(file)) {
          const t = bare(m.terminal), s = Date.parse(m.ts ?? "") || mtimeOf(markerOf(file, m.terminal));
          if (Number.isFinite(s) && !(starts.get(t) >= s)) starts.set(t, s);
        }
      } catch {}
    }
    return starts.get(bare(id)) ?? null;
  };
  async function ownLead(id, repo) {
    const marked = (await leadsOf(repo)).some((l) => l.guarded && bare(l.terminal) === bare(id)) || terminalMarkers(file).some((m) => m.guard !== false && m.repo === repo && bare(m.terminal) === bare(id));
    if (!marked) return null;
    const runtime = runtimeOf(id), map = await live(runtime), key = [id, bare(id)].find((k) => map.has(k));
    return key === undefined ? null : { to: id, runtime, status: map.get(key) ?? null };
  }
  async function lead({ repo = null, thread = null, preferred = null, runtime = null, since = null } = {}) {
    const sender = (thread && senderOf(file, thread)) ?? preferred, own = sender && repo ? await ownLead(sender, repo) : null;
    if (own) return own;
    let newest = null, top = -Infinity;
    for (const l of await leadsOf(repo)) {
      if (!l.guarded) continue;
      const s = (await startOf(l.terminal)) ?? -Infinity;
      if (!newest || s > top) { newest = l; top = s; }
    }
    if (preferred) {
      const rt = runtime ?? runtimeOf(preferred), map = await live(rt), key = [preferred, bare(preferred)].find((k) => map.has(k));
      if (key !== undefined) {
        const began = (await startOf(preferred)) ?? (Date.parse(since ?? "") || Infinity);
        if (!newest || !(top > began)) return { to: preferred, runtime: rt, status: map.get(key) ?? null };
      }
    }
    return newest ? { to: newest.terminal, runtime: "hc", status: newest.status ?? null } : null;
  }
  const terminal = async (id) => (await hcList()).find((t) => t.state === "live" && (bare(t.address) === bare(id) || t.name === id)) ?? null;
  return { live, lead, terminal, silent };
}

export const leadKey = (repo, terminal) => repo + "@" + bare(terminal);
const validCursor = (c) => Boolean(c && typeof c === "object" && Number.isInteger(c.n) && c.n >= 0 && (c.id === null || typeof c.id === "string"));
const stamped = (cursor) => ({ id: cursor.id, n: cursor.n, ts: new Date().toISOString() });
const resetCursor = (file, key, cursor) => kvPin(file, "lead_cursor", key, stamped(cursor), cursor.n);
export const readLeadCursor = (file, key) => { const c = kvGet(file, "lead_cursor", key); return validCursor(c) ? { id: c.id, n: c.n } : null; };
export const commitLeadCursor = (file, key, cursor) => validCursor(cursor) && kvAdvance(file, "lead_cursor", key, stamped(cursor), cursor.n);

const oneLineOf = (s, n = 120) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "\u2026" : t; };
const byteLen = (s) => Buffer.byteLength(s, "utf8");
const SAID_CHARS = 40;
export const undeliveredKey = (talkId) => "undelivered:" + talkId;
const MORE = (n) => "+" + n + " more (loomr ls)";
export function formatDigest(items, maxBytes = 400) {
  if (!items.length) return "";
  const part = (i) => i.thread + " " + i.kind + (i.sha ? " " + i.sha : "") + (i.said ? ' "' + i.said + '"' : "");
  const line = (shown, rest) => "[since last turn: " + [...shown.map(part), ...(rest ? [MORE(rest)] : [])].join(" \u00b7 ") + "]";
  const all = line(items, 0);
  if (byteLen(all) <= maxBytes) return all;
  for (let k = Math.min(3, items.length - 1); k >= 0; k--) { const s = line(items.slice(0, k), items.length - k); if (byteLen(s) <= maxBytes) return s; }
  return line([], items.length).slice(0, maxBytes);
}

function newsFor(file, { repo, terminal, key }) {
  const cur = readLeadCursor(file, key);
  return look(file, (feed) => {
    const tail = feed.tail(), from = !cur ? null : cur.n === 0 || feed.idAt(cur.n) === cur.id ? cur.n : cur.id && feed.seqOf(cur.id);
    const fresh = from === null ? [] : feed.since(from, repo).filter((e) => !(e.terminal && bare(e.terminal) === bare(terminal)));
    return { tail, lost: from === null, fresh, snaps: new Map(fresh.length ? feed.threads().map((t) => [t.thread, t]) : []) };
  });
}
export function buildDeltaDigest(file, { repo, terminal, maxBytes = 400 } = {}) {
  const none = (nextCursor) => ({ text: "", items: [], nextCursor });
  if (!repo || !terminal) return none(null);
  const key = leadKey(repo, terminal), latest = new Map(), talks = new Map();
  let news;
  try { news = newsFor(file, { repo, terminal, key }); } catch { return none(null); }
  const { tail, lost, fresh, snaps } = news;
  if (lost) resetCursor(file, key, tail);
  if (!fresh.length) return none(tail);
  const sha7 = (h) => (typeof h === "string" && h.length >= 7 ? h.slice(0, 7) : null);
  for (const e of fresh) {
    if (e.kind === "verify" && e.evidence?.exit === 0 && e.evidence.head) {
      for (const t of snaps.values()) if (t.repo === repo && (!e.thread || t.thread === e.thread) && !t.retired && t.verified && sameHead(t.evidence_head, e.evidence.head))
        latest.set(t.thread, { thread: t.thread, kind: "verified", summary: oneLineOf(e.evidence.summary ?? e.evidence.cmd), sha: sha7(e.evidence.head) });
    } else if (e.kind === "progress" && e.thread && e.role === "human") {
      talks.set(e.thread, { thread: e.thread, kind: "human said", summary: oneLineOf(e.body), sha: null, said: oneLineOf(e.body, SAID_CHARS).replaceAll(" \u00b7 ", " ") });
    } else if (e.kind === "progress" && e.thread && e.role === "system" && e.idempotency_key?.startsWith(undeliveredKey(""))) {
      talks.set(e.thread, { thread: e.thread, summary: oneLineOf(e.body), sha: null, ...talks.get(e.thread), kind: "human said, undelivered" });
    } else if ((e.kind === "withdraw" || e.kind === "supersede") && e.thread) latest.set(e.thread, { thread: e.thread, kind: "retired", summary: oneLineOf(e.body ?? e.kind), sha: null });
  }
  const items = [talks, latest].flatMap((found) => [...found.values()].sort((a, b) => (a.thread < b.thread ? -1 : a.thread > b.thread ? 1 : 0)));
  return { text: formatDigest(items, maxBytes), items, nextCursor: tail };
}

export async function deliverToLead({ file, repo, terminal, msg, send }) {
  let digest = { text: "", items: [], nextCursor: null };
  try { digest = buildDeltaDigest(file, { repo, terminal }); } catch {}
  const text = digest.text ? (msg ? digest.text + "\n" + msg : digest.text) : msg;
  const result = await send(text);
  if (result?.ok && digest.text && digest.nextCursor) { try { commitLeadCursor(file, leadKey(repo, terminal), digest.nextCursor); } catch {} }
  return { ok: Boolean(result?.ok), result, synced: result?.ok ? digest.items : [] };
}

export const WORKING_WAIT_MS = 15_000;
export const BLOCKED_WAIT_MS = 300_000;
export const waitLimit = (status, { workingWaitMs = WORKING_WAIT_MS, blockedWaitMs = BLOCKED_WAIT_MS } = {}) => (status === "blocked" ? blockedWaitMs : status === "working" ? workingWaitMs : 0);
export const holds = (status) => waitLimit(status) > 0;
export const IDLE_BATCH_MS = 5000;
export const batches = (kind = "evidence") => kind === "evidence";

const moot = (t, kind = "evidence") => Boolean(t && (t.retired || (kind === "evidence" && t.verified) || (kind === "blocked" && !t.blocked_kind)));

const RELEASED = "state = 'pending', claim_owner_pid = NULL, claim_token = NULL, claimed_at = NULL";
const heldSig = (n, last) => n + ":" + last;
function claimQueued(file, token, { held, now }) {
  const seen = readTx(file, (db) => db?.query("SELECT state, claim_owner_pid AS pid, claim_token AS token, MIN(claimed_at) AS at, COUNT(*) AS n, MAX(id) AS last FROM notify_queue GROUP BY 1, 2, 3").all() ?? []);
  const claimed = seen.filter((r) => r.state === "claimed"), gone = claimed.filter(claimGone).map((r) => r.token), pending = seen.find((r) => r.state === "pending");
  const early = pending && heldSig(pending.n, pending.last) === held.sig && now >= held.at && now < held.due;
  if (!gone.length && (!pending || early)) return { rows: [], pending: pending?.n ?? 0, due: claimed.length ? now : early ? held.due : Infinity };
  const db = openDb(file);
  const rows = writeTx(db, () => {
    const free = db.query("SELECT id, payload, state, claim_token AS token FROM notify_queue ORDER BY id").all().filter((r) => r.state === "pending" || gone.includes(r.token));
    for (const { id } of free) db.query("UPDATE notify_queue SET state = 'claimed', claim_owner_pid = ?, claim_token = ?, claimed_at = ? WHERE id = ?").run(process.pid, token, Date.now(), id);
    return free.map((r) => ({ id: r.id, item: JSON.parse(r.payload) }));
  });
  return { rows, pending: 0, due: now };
}
function settleClaim(file, token, keep) {
  const db = openDb(file);
  return writeTx(db, () => {
    for (const { id, item } of keep) db.query("UPDATE notify_queue SET payload = ?, " + RELEASED + " WHERE id = ? AND claim_token = ?").run(JSON.stringify(item), id, token);
    db.query("DELETE FROM notify_queue WHERE claim_token = ?").run(token);
    return db.query("SELECT COUNT(*) AS n FROM notify_queue WHERE state = 'pending'").get().n;
  });
}

export async function flushNotifyQueue({ file, env = process.env, exec, now = Date.now(), workingWaitMs, blockedWaitMs, idleBatchMs, held = {}, rest = () => {} } = {}) {
  const token = newClaim();
  try {
    const { rows, pending, due } = claimQueued(file, token, { held, now });
    if (!rows.length) { rest(due); return { sent: 0, dropped: 0, pending }; }
    let out;
    try { out = await deliverBatch(rows, { file, env, exec, now, workingWaitMs, blockedWaitMs, idleBatchMs }); } catch (e) { out = { sent: 0, dropped: 0, keep: rows, due: now, faults: [String(e?.message ?? e)] }; }
    Object.assign(held, { sig: heldSig(out.keep.length, Math.max(...out.keep.map((r) => r.id))), at: now, due: out.due });
    return { sent: out.sent, dropped: out.dropped, pending: settleClaim(file, token, out.keep), ...(out.faults.length ? { faults: out.faults } : {}) };
  } finally { dropClaim(token); }
}

async function deliverBatch(rows, { file, env, exec, now, workingWaitMs, blockedWaitMs, idleBatchMs = IDLE_BATCH_MS }) {
  const groups = new Map(), keep = [], faults = new Set();
  let sent = 0, dropped = 0, snap = null, due = Infinity;
  const retry = (...rows) => { keep.push(...rows); due = now; };
  const threads = feedThreads(file), lastEvidence = new Map(), waitingSince = new Map();
  for (const { id, item: i } of rows) if (batches(i.kind)) { lastEvidence.set(i.thread, id); if (!waitingSince.has(i.thread)) waitingSince.set(i.thread, i.ts); }
  for (const { id, item } of rows) {
    const i = batches(item.kind) ? { ...item, ts: waitingSince.get(item.thread) } : item, row = { id, item: i }, toLead = (i.role ?? "lead") === "lead";
    const t = threads.get(i.thread);
    if (moot(t, i.kind) || (batches(i.kind) && lastEvidence.get(i.thread) !== id)) { dropped++; continue; }
    let dest;
    try {
      snap ??= liveSnapshot({ file, env, exec });
      dest = toLead
        ? await snap.lead({ repo: i.repo ?? t?.repo ?? null, thread: i.thread, preferred: i.to, runtime: i.runtime, since: t?.dispatched_at ?? null })
        : (await snap.live(i.runtime)).has(i.to) ? { to: i.to, runtime: i.runtime, status: (await snap.live(i.runtime)).get(i.to) ?? null } : null;
    } catch (e) { retry(row); faults.add(String(e?.message ?? e)); continue; }
    if (!dest) {
      const dark = snap.silent.get(i.runtime) ?? (toLead ? snap.silent.get("hc") : undefined);
      if (dark) { retry(row); faults.add(dark); } else dropped++;
      continue;
    }
    const k = dest.runtime + "\0" + dest.to;
    if (!groups.has(k)) groups.set(k, { dest, held: [] });
    groups.get(k).held.push({ id, item: { ...i, to: dest.to, runtime: dest.runtime, repo: i.repo ?? t?.repo ?? null } });
  }
  for (const { dest: { to, runtime, status }, held } of groups.values()) {
    try {
      const group = held.map((h) => h.item);
      const oldest = Math.min(...group.map((i) => Date.parse(i.ts) || now));
      const wait = holds(status) ? waitLimit(status, { workingWaitMs, blockedWaitMs }) : group.every((i) => batches(i.kind)) ? idleBatchMs : 0;
      if (wait > 0 && now - oldest < wait) { keep.push(...held); due = holds(status) ? now : Math.min(due, oldest + wait); continue; }
      const rt = makeRuntime(runtime, { env, exec }), msg = formatMergedNotification(group);
      const lead = group.every((i) => (i.role ?? "lead") === "lead"), repo = lead ? [...new Set(group.map((i) => i.repo).filter(Boolean))][0] ?? null : null;
      const result = repo ? (await deliverToLead({ file, repo, terminal: to, msg, send: (text) => rt.send(to, text) })).result : await rt.send(to, msg);
      if (result.ok) { sent += held.length; continue; }
      retry(...held);
      if (!SEND_NOTE[result.kind]) faults.add("not delivered to " + to + ": " + result.note);
    } catch (e) { retry(...held); faults.add(String(e?.message ?? e)); }
  }
  return { sent, dropped, keep, due, faults: [...faults] };
}

const shown = (role) => (role === "orchestrator" ? "lead" : role);
export const workerNotice = ({ thread, role, kind, summary, eventId }) =>
  `<loomr> ${thread} ${shown(role)} ${kind} (${oneLineOf(summary, 80)}) · loomr body ${eventId}`;

export const WATCHDOG_GRACE_MS = 15_000, WATCHDOG_PROBE_MS = 6000;
export const KICK_TRIES = 2;
const validArm = (x) => Boolean(x && typeof x === "object" && !Array.isArray(x) && x.terminal && x.thread && x.eventId);
export const readArms = (file) => kvAll(file, "watchdog").filter(validArm).sort((a, b) => (bare(a.terminal) < bare(b.terminal) ? -1 : bare(a.terminal) > bare(b.terminal) ? 1 : 0));
export function armWatchdog(file, { thread, repo = null, terminal, eventId, headAtSend = null, turnAtSend = null, sentAt = Date.now() }) {
  try {
    const arm = { thread, repo, terminal, eventId, headAtSend: headAtSend || null, turnAtSend: Number.isInteger(turnAtSend) ? turnAtSend : 0, sentAt, kicks: 0, kickAttempts: 0 };
    kvPut(file, "watchdog", bare(terminal), arm);
    return arm;
  } catch { return null; }
}
const sameArm = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const advanceArm = (file, arm, next) => kvUpdate(file, "watchdog", bare(arm.terminal), (cur) => (sameArm(cur, arm) ? next : undefined));
const workerMoved = (file, arm) => look(file, (feed) => { const at = feed.seqOf(arm.eventId); return at !== null && feed.timeline(arm.thread, at).some((e) => e.role === "worker"); });

const QUIET = new Set(["done", "idle"]);
export function evaluateWatchdog(arm, { term = null, hasNewEvent = false, headNow = null, now = Date.now(), graceMs = WATCHDOG_GRACE_MS } = {}) {
  if (hasNewEvent || (headNow && arm.headAtSend && headNow !== arm.headAtSend)) return "HEALTHY_DISARM";
  const status = term?.status ?? null;
  if (!term || status === "offline" || status === "error") return "ESCALATE";
  if (!QUIET.has(status)) return "WAIT";
  const turn = Number.isInteger(term.turn) ? term.turn : 0, armed = Number.isInteger(arm.turnAtSend) ? arm.turnAtSend : 0;
  if (turn <= armed && now - arm.sentAt < graceMs) return "WAIT";
  return arm.kicks >= 1 || (arm.kickAttempts ?? 0) >= KICK_TRIES ? "ESCALATE" : "KICK_ONCE";
}

export const kickText = (arm) => `<loomr> ${arm.thread} watchdog: you stopped with no progress/evidence after ${arm.eventId}. Run loomr show ${arm.thread} --full and proceed or raise blocked.`;

export async function tickWorkerWatchdog({ file, env = process.env, exec, now = Date.now(), graceMs = WATCHDOG_GRACE_MS, rest = () => {} } = {}) {
  const out = { kicked: [], escalated: [], disarmed: [], waiting: [] };
  const arms = readArms(file);
  if (!arms.length) { rest(Infinity); return out; }
  const { ok, list: terminals, why: silence } = await queryHc(exec);
  if (!ok) return { ...out, waiting: arms.map((a) => a.thread), faults: [noAnswer("hc", silence)] };
  const threads = new Map(readThreads(file).map((t) => [t.thread, t]));
  for (const arm of arms) {
    const t = threads.get(arm.thread);
    if (!t || t.retired || bare(t.terminal) !== bare(arm.terminal)) { advanceArm(file, arm, null); out.disarmed.push(arm.thread); continue; }
    const hasNewEvent = workerMoved(file, arm);
    let headNow = null;
    if (t.worktree && arm.headAtSend) {
      const r = await exec(["git", "-C", t.worktree, "rev-parse", "HEAD"]).catch(() => null);
      headNow = r?.code === 0 ? String(r.stdout ?? "").trim() || null : null;
    }
    const term = terminals.find((x) => x.state === "live" && (bare(x.address) === bare(arm.terminal) || x.name === arm.terminal)) ?? null;
    const verdict = evaluateWatchdog(arm, { term, hasNewEvent, headNow, now, graceMs });
    if (verdict === "HEALTHY_DISARM") { advanceArm(file, arm, null); out.disarmed.push(arm.thread); continue; }
    if (verdict === "WAIT") { out.waiting.push(arm.thread); continue; }
    if (verdict === "KICK_ONCE") {
      const sent = await makeRuntime(t.runtime ?? runtimeOf(arm.terminal), { env, exec }).send(arm.terminal, kickText(arm)).catch(() => ({ ok: false }));
      advanceArm(file, arm, sent.ok ? { ...arm, kicks: 1, turnAtSend: Number.isInteger(term?.turn) ? term.turn : arm.turnAtSend, sentAt: now } : { ...arm, kickAttempts: (arm.kickAttempts ?? 0) + 1 });
      if (sent.ok) out.kicked.push(arm.thread);
      continue;
    }
    const why = !term ? "is offline" : term.status === "error" ? "is in error" : arm.kicks >= 1 ? "stopped again after a kick" : `could not be kicked (${arm.kickAttempts} sends failed)`;
    enqueueNotification(file, { to: t.dispatcher_terminal ?? null, runtime: "hc", thread: arm.thread, repo: arm.repo ?? t.repo ?? null, role: "lead", kind: "hold",
      summary: why, text: `watchdog: worker ${arm.terminal} ${why}, with no progress/evidence after ${arm.eventId}`, ts: new Date(now).toISOString() });
    advanceArm(file, arm, null);
    out.escalated.push(arm.thread);
  }
  rest(Math.min(now + WATCHDOG_PROBE_MS, ...arms.map((a) => a.sentAt + graceMs).filter((at) => at > now)));
  return out;
}
