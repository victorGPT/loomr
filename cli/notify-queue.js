import { fstatSync, openSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUNTIMES, SEND_NOTE, makeRuntime, noAnswer, runtimeOf, spawnExec } from "./runtime.js";
import { LEAD_ROLE, look, readThreads } from "./ledger.js";
import { claimGone, dropClaim, newClaim, openDb, readTx, writeTx } from "./db.js";
import { foldEvent, memoryStore, sameHead } from "../core/ledger.js";
import { kvAdvance, kvAll, kvGet, kvPin, kvPut, kvUpdate } from "./store.js";
import { bare, customNames, leadRoster, markerOf, terminalMarkers } from "./registry.js";
import { isShell, listLiveOrchestrators, queryHc } from "./terminals.js";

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
  if (items.some((i) => (i.kind ?? "evidence") !== "evidence") || new Set(items.map((i) => i.thread)).size === 1) return formatMixed(items);
  const by = new Map();
  for (const i of items) by.set(i.thread, { summary: i.summary, n: (by.get(i.thread)?.n ?? 0) + 1 });
  const part = ([t, { summary, n }]) => `${t} (${summary})${n > 1 ? " ×" + n : ""}`;
  return `<loomr> ${by.size} threads evidence ready: ${[...by].map(part).join(" · ")} · loomr show <T>`;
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

export function sendersOf(threads, events) {
  const posted = new Map();
  for (const e of events) if (e.kind === "intent" && !posted.has(e.thread)) posted.set(e.thread, e.terminal);
  return new Map(threads.map((t) => [t.thread, bare(t.dispatcher_terminal ?? (t.dispatched_at ? null : posted.get(t.thread))) || null]));
}
export const ownersOf = (feed, threads) => sendersOf(threads, threads.flatMap((t) => (t.dispatcher_terminal || t.dispatched_at ? [] : feed.timeline(t.thread).filter((e) => e.kind === "intent"))));
function senderOf(file, id) {
  try { return look(file, (feed) => { const t = feed.thread(id); return t ? ownersOf(feed, [t]).get(id) : null; }); } catch { return null; }
}
export const leadLabel = (l, i) => l.name ?? (i ? l.agent ?? "lead" : "main");
export function ownerLabels(file, repo, roster = leadRoster(file, { repo })) {
  const labels = roster.map(leadLabel), names = customNames(file);
  const known = new Map(roster.map((l, i) => [l.terminal, labels.indexOf(labels[i]) === labels.lastIndexOf(labels[i]) ? labels[i] : l.terminal]));
  return (terminal) => (terminal ? known.get(terminal) ?? names.get(terminal) ?? terminal : null);
}
const mtimeOf = (p) => { try { return statSync(p).mtimeMs; } catch { return Number.NaN; } };
function onlyShell(file, rows, id) {
  const running = new Set(terminalMarkers(file).filter((m) => m.pid).map((m) => bare(m.terminal)));
  return rows.some((t) => t.state === "live" && (bare(t.address) === bare(id) || t.name === id) && t.agent !== undefined && isShell(t.agent) && !running.has(bare(t.address)) && !running.has(bare(t.name)));
}

function startsOf(file) {
  try { return new Map(terminalMarkers(file).map((m) => [bare(m.terminal), Date.parse(m.ts ?? "") || mtimeOf(markerOf(file, m.terminal))]).filter(([, at]) => Number.isFinite(at)).sort((a, b) => a[1] - b[1])); } catch { return new Map(); }
}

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
    const terminals = repo ? await hcList() : [];
    if (!leads.has(repo)) leads.set(repo, repo ? (await listLiveOrchestrators({ file, env, exec, repo, terminals })).filter((l) => l.guarded && !onlyShell(file, terminals, l.terminal)) : []);
    return leads.get(repo);
  };
  const startOf = (id) => (starts ??= startsOf(file)).get(bare(id)) ?? null;
  async function ownLead(id, repo) {
    const marked = (await leadsOf(repo)).some((l) => bare(l.terminal) === bare(id)) || terminalMarkers(file).some((m) => m.guard !== false && m.repo === repo && bare(m.terminal) === bare(id));
    if (!marked) return null;
    const runtime = runtimeOf(id), map = await live(runtime), key = [id, bare(id)].find((k) => map.has(k));
    return key === undefined || onlyShell(file, await ask(runtime), key) ? null : { to: id, runtime, status: map.get(key) ?? null };
  }
  async function lead({ repo = null, thread = null, preferred = null, runtime = null, since = null } = {}) {
    const sender = (thread && senderOf(file, thread)) ?? preferred, own = sender && repo ? await ownLead(sender, repo) : null;
    if (own) return own;
    const guarded = await leadsOf(repo), began = (l) => startOf(l.terminal) ?? -Infinity;
    const newest = guarded.reduce((a, l) => (a && began(a) >= began(l) ? a : l), null);
    if (preferred) {
      const rt = runtime ?? runtimeOf(preferred), map = await live(rt), key = [preferred, bare(preferred)].find((k) => map.has(k));
      const from = startOf(preferred) ?? (Date.parse(since ?? "") || Infinity);
      if (key !== undefined && !onlyShell(file, await ask(rt), key) && !(newest && began(newest) > from)) return { to: preferred, runtime: rt, status: map.get(key) ?? null };
    }
    const heir = guarded.find((l) => l.primary === true) ?? newest;
    return heir ? { to: heir.terminal, runtime: "hc", status: heir.status ?? null } : null;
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
const SAID_CHARS = 40, TITLE_CHARS = 28;
const inDigest = (s, n) => oneLineOf(String(s ?? "").replace(/\s\u00b7\s/g, " "), n);
export const undeliveredKey = (talkId) => "undelivered:" + talkId;
const MORE = (n) => "+" + n + " more (loomr ls)";
export function formatDigest(items, maxBytes = 400) {
  if (!items.length) return "";
  const part = (i) => [i.lead && "[" + inDigest(i.lead) + "]", i.thread, i.kind, i.sha, i.said && "(" + i.said + ")", i.title && '"' + inDigest(i.title, TITLE_CHARS) + '"'].filter(Boolean).join(" ");
  const line = (shown, rest) => "[since last turn: " + [...shown.map(part), ...(rest ? [MORE(rest)] : [])].join(" \u00b7 ") + "]";
  const all = line(items, 0);
  if (byteLen(all) <= maxBytes) return all;
  for (let k = items.length - 1; k >= 0; k--) { const s = line(items.slice(0, k), items.length - k); if (byteLen(s) <= maxBytes) return s; }
  return line([], items.length).slice(0, maxBytes);
}

const HUMAN_KINDS = new Set(["progress", "reply"]), URGENT = new Set(["blocked", "observe_drift", "handoff"]);
const undelivered = (e) => e.kind === "progress" && e.role === "system" && Boolean(e.idempotency_key?.startsWith(undeliveredKey("")));
const STATES = new Set(["intent", "evidence", "blocked", "decision", "observe_ok", "observe_drift", "handoff", "withdraw", "supersede"]);
const isNews = (e) => (e.kind === "verify" ? e.evidence?.exit === 0 && Boolean(e.evidence.head) : Boolean(e.thread) && (STATES.has(e.kind) || undelivered(e) || (e.role === "human" && HUMAN_KINDS.has(e.kind))));
function newsFor(file, { repo, terminal, key }) {
  const cur = readLeadCursor(file, key);
  const own = (e) => e.kind !== "handoff" && (terminal ? Boolean(e.terminal) && bare(e.terminal) === bare(terminal) : !e.terminal && (e.role === LEAD_ROLE || e.kind === "verify"));
  return look(file, (feed) => {
    const tail = feed.tail(), from = !cur ? null : cur.n === 0 || feed.idAt(cur.n) === cur.id ? cur.n : cur.id && feed.seqOf(cur.id);
    const fresh = from === null || from === tail.n ? [] : feed.since(from, repo).filter((e) => isNews(e) && !own(e));
    const threads = fresh.some((e) => !e.thread) ? feed.repoThreads(repo) : [...new Set(fresh.map((e) => e.thread))].map((id) => feed.thread(id)).filter(Boolean);
    return { tail, lost: from === null, fresh, snaps: new Map(threads.map((t) => [t.thread, t])), owners: ownersOf(feed, threads) };
  });
}
const shown = (role) => (role === "orchestrator" ? "lead" : role);
const sha7 = (h) => (typeof h === "string" && h.length >= 7 ? h.slice(0, 7) : null);
function newsOf(e) {
  const { body } = e, item = (lane, kind, summary, sha = null, quoted = true) => ({ lane, urgent: URGENT.has(e.kind), promised: PROMISED.has(e.kind), thread: e.thread, kind, summary: oneLineOf(summary), sha: sha7(sha), ...(quoted && summary ? { said: inDigest(summary, SAID_CHARS) } : {}) });
  switch (e.kind) {
    case "progress": return undelivered(e) ? item("said", "human said, undelivered", body, null, false) : item("said", "human said", body);
    case "reply": return item("answered", "human answered", body);
    case "decision": return item(e.role === "human" ? "ruled" : "decision", shown(e.role) + " decision", body);
    case "intent": return item("state", "opened", null);
    case "evidence": return item("state", "evidence ready", e.evidence?.summary || body, e.evidence?.head);
    case "blocked": return item("state", "BLOCKED:" + e.blocked_kind, body);
    case "handoff": return item("handoff", "handed off", body);
    case "observe_ok": case "observe_drift": return item("state", e.kind, e.dead_end ?? e.summary, e.head);
    default: return item("state", "retired", body ?? e.kind);
  }
}
const HUMAN_LANES = new Set(["said", "answered", "ruled"]);
const urgency = (i) => (HUMAN_LANES.has(i.lane) ? 0 : i.urgent ? 1 : 2);
const stands = (i, t) => i.kind === "retired" || HUMAN_LANES.has(i.lane) || Boolean(t && !t.retired && (i.kind !== "evidence ready" || !t.verified) && (!i.kind.startsWith("BLOCKED:") || t.blocked_kind));
const PROMISED = new Set(["evidence", "blocked"]);
const queuedFor = (file, terminal) => readTx(file, (db) => db?.query("SELECT id, state, payload FROM notify_queue").all() ?? []).map((r) => ({ ...r, item: JSON.parse(r.payload) })).filter(({ item }) => (item.role ?? "lead") === "lead" && bare(item.to) === bare(terminal));
const announces = ({ item }, i) => item.thread === i.thread && String(item.text ?? "").startsWith(i.kind);
function settleShown(file, terminal, items) {
  const seen = queuedFor(file, terminal).filter((r) => r.state === "pending" && items.some((i) => announces(r, i) && (!i.kind.startsWith("human ") || inDigest(r.item.summary, SAID_CHARS) === i.said)));
  if (!seen.length) return;
  const db = openDb(file);
  writeTx(db, () => { for (const { id } of seen) db.query("DELETE FROM notify_queue WHERE id = ? AND state = 'pending'").run(id); });
}
const NOTICE = /^\s*<loomr> /, CARRIES = /^\s*\[since last turn: [^\n]*\]\r?(?:\n|$)/;
export const carriesDigest = (msg) => CARRIES.test(String(msg ?? ""));
const toldBy = (msg, i) => NOTICE.test(msg) && (msg.includes(" " + i.thread + " " + i.kind) || (i.kind === "evidence ready" && msg.includes(" threads evidence ready: ") && msg.includes(" " + i.thread + " (")));
export function buildDeltaDigest(file, { repo, terminal = null, session = null, maxBytes = 400, beside = "", notices = true } = {}) {
  const none = (nextCursor) => ({ text: "", items: [], nextCursor });
  if (!repo || !(terminal || session)) return none(null);
  const key = leadKey(repo, terminal ?? session), latest = new Map();
  let news;
  try { news = newsFor(file, { repo, terminal, key }); } catch { return none(null); }
  const { tail, lost, fresh, snaps, owners } = news;
  if (lost) resetCursor(file, key, tail);
  const put = (i) => latest.set(i.thread + "\0" + i.lane, i);
  for (const e of fresh) {
    if (e.kind === "verify") {
      for (const t of snaps.values()) if (t.repo === repo && (!e.thread || t.thread === e.thread) && !t.retired && t.verified && sameHead(t.evidence_head, e.evidence.head))
        put({ lane: "state", thread: t.thread, kind: "verified", summary: oneLineOf(e.evidence.summary ?? e.evidence.cmd), sha: sha7(e.evidence.head) });
    } else {
      const i = newsOf(e), before = latest.get(e.thread + "\0said");
      put(undelivered(e) && before ? { ...before, kind: i.kind } : i);
    }
  }
  const found = [...latest.values()].filter((i) => stands(i, snaps.get(i.thread)) && !toldBy(String(beside ?? ""), i));
  const queued = found.length && terminal && !notices ? queuedFor(file, terminal) : [], roster = found.length ? leadRoster(file, { repo }) : [];
  const elsewhere = (i) => owners.get(i.thread) !== bare(terminal) && roster.some((l) => bare(l.terminal) === owners.get(i.thread));
  const fits = notices ? found : found.filter((i) => (!i.promised || elsewhere(i)) && !queued.some((r) => announces(r, i)));
  if (!fits.length) return none(tail);
  const label = ownerLabels(file, repo, roster);
  const items = fits.sort((a, b) => urgency(a) - urgency(b) || (a.thread < b.thread ? -1 : a.thread > b.thread ? 1 : 0))
    .map(({ lane: _lane, urgent: _urgent, promised: _promised, ...i }) => ({ ...i, lead: label(owners.get(i.thread)), title: snaps.get(i.thread)?.title ?? null }));
  return { text: formatDigest(items, maxBytes), items, nextCursor: tail };
}

export function takeDelta(file, { repo, terminal = null, session = null, maxBytes, beside }) {
  const { text, items, nextCursor } = buildDeltaDigest(file, { repo, terminal, session, maxBytes, beside });
  if (nextCursor?.n) commitLeadCursor(file, leadKey(repo, terminal ?? session), nextCursor);
  if (text && terminal) settleShown(file, terminal, items.filter((i) => text.includes(i.thread + " " + i.kind)));
  return text;
}

export async function deliverToLead({ file, repo, terminal, msg, send }) {
  let digest = { text: "", items: [], nextCursor: null };
  try { digest = buildDeltaDigest(file, { repo, terminal, beside: msg, notices: false }); } catch {}
  const text = digest.text ? (msg ? digest.text + "\n" + msg : digest.text) : msg;
  const result = await send(text);
  if (result?.ok && digest.nextCursor) { try { commitLeadCursor(file, leadKey(repo, terminal), digest.nextCursor); } catch {} }
  return { ok: Boolean(result?.ok), result, synced: result?.ok ? digest.items : [] };
}

export const WORKING_WAIT_MS = 120_000, BLOCKED_WAIT_MS = 300_000, IDLE_BATCH_MS = 15_000;
export const waitLimit = (status, { workingWaitMs = WORKING_WAIT_MS, blockedWaitMs = BLOCKED_WAIT_MS } = {}) => (status === "blocked" ? blockedWaitMs : status === "working" ? workingWaitMs : 0);
export const holds = (status) => waitLimit(status) > 0;
export const batches = (kind = "evidence") => kind === "evidence";

const steers = (e) => e.role === LEAD_ROLE && ["reply", "decision", "dispatch"].includes(e.kind);
const askedUnderCard = (file, t) => look(file, (feed) => {
  const store = memoryStore();
  let at = null;
  for (const [i, e] of feed.timeline(t.thread).entries()) {
    foldEvent(store, e, i + 1);
    if (e.kind === "blocked" && e.role === "worker") at = store.raw(t.thread).blocked_event_id === e.id ? null : e.ts;
    else if (steers(e)) at = null;
  }
  return at !== null && !(t.verified_at > at);
});
const answered = (file, t) => look(file, (feed) => {
  const events = feed.trail(t.thread), at = events.findLastIndex((e) => e.kind === "evidence");
  return at >= 0 && events.slice(at + 1).some((e) => steers(e) || (e.kind === "verify" && e.repo === t.repo && e.evidence.exit !== 0 && sameHead(e.evidence.head, t.evidence_head)));
});
const moot = (file, t, kind = "evidence") => Boolean(t && (t.retired || (kind === "evidence" && (t.verified || answered(file, t))) || (kind === "blocked" && !t.blocked_kind && !askedUnderCard(file, t))));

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
    if (moot(file, t, i.kind) || (batches(i.kind) && lastEvidence.get(i.thread) !== id)) { dropped++; continue; }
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
  const status = term?.status ?? null, early = now - arm.sentAt < graceMs;
  if (!term || status === "offline" || status === "error") return "ESCALATE";
  if (status === "blocked") return early ? "WAIT" : "ESCALATE";
  if (!QUIET.has(status)) return "WAIT";
  const turn = Number.isInteger(term.turn) ? term.turn : 0, armed = Number.isInteger(arm.turnAtSend) ? arm.turnAtSend : 0;
  if (turn <= armed && early) return "WAIT";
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
    const head = t.worktree && arm.headAtSend ? await exec(["git", "-C", t.worktree, "rev-parse", "HEAD"]).catch(() => null) : null;
    const headNow = head?.code === 0 ? String(head.stdout ?? "").trim() || null : null;
    const term = terminals.find((x) => x.state === "live" && (bare(x.address) === bare(arm.terminal) || x.name === arm.terminal)) ?? null;
    const verdict = evaluateWatchdog(arm, { term, hasNewEvent: workerMoved(file, arm), headNow, now, graceMs });
    if (verdict === "HEALTHY_DISARM") { advanceArm(file, arm, null); out.disarmed.push(arm.thread); continue; }
    if (verdict === "WAIT") { out.waiting.push(arm.thread); continue; }
    if (verdict === "KICK_ONCE") {
      const sent = await makeRuntime(t.runtime ?? runtimeOf(arm.terminal), { env, exec }).send(arm.terminal, kickText(arm)).catch(() => ({ ok: false }));
      advanceArm(file, arm, sent.ok ? { ...arm, kicks: 1, turnAtSend: Number.isInteger(term?.turn) ? term.turn : arm.turnAtSend, sentAt: now } : { ...arm, kickAttempts: (arm.kickAttempts ?? 0) + 1 });
      if (sent.ok) out.kicked.push(arm.thread);
      continue;
    }
    const why = !term ? "is offline" : term.status === "error" ? "is in error" : term.status === "blocked" ? "is blocked at a prompt" : arm.kicks >= 1 ? "stopped again after a kick" : `could not be kicked (${arm.kickAttempts} sends failed)`;
    enqueueNotification(file, { to: t.dispatcher_terminal ?? null, runtime: "hc", thread: arm.thread, repo: arm.repo ?? t.repo ?? null, role: "lead", kind: "hold",
      summary: why, text: `watchdog: worker ${arm.terminal} ${why}, with no progress/evidence after ${arm.eventId}`, ts: new Date(now).toISOString() });
    advanceArm(file, arm, null);
    out.escalated.push(arm.thread);
  }
  rest(Math.min(now + WATCHDOG_PROBE_MS, ...arms.map((a) => a.sentAt + graceMs).filter((at) => at > now)));
  return out;
}
