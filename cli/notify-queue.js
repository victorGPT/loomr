import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUNTIMES, makeRuntime, runtimeOf } from "./runtime.js";
import { readEvents } from "./ledger.js";
import { foldThreads, sameHead } from "../core/ledger.js";
import { keyPath, readKeyed, readAllKeyed, writeKeyed, updateKeyed } from "./store.js";
import { markerOf, terminalMarkers } from "./registry.js";
import { hcTerminals, listLiveOrchestrators } from "./terminals.js";

export const queuePath = (file) => join(dirname(file), "notify-queue.jsonl");
export const pidPath = (file) => join(dirname(file), "serve.pid");

const readLines = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const appendItems = (p, items) => items.length && appendFileSync(p, items.map((i) => JSON.stringify(i) + "\n").join(""));

export function serveAlive(file) {
  try { const pid = Number.parseInt(readFileSync(pidPath(file), "utf8"), 10); if (!(pid > 0)) return false; process.kill(pid, 0); return true; }
  catch (e) { return e?.code === "EPERM"; }
}
export const writeServePid = (file) => writeFileSync(pidPath(file), String(process.pid));
export function clearServePid(file) {
  try { if (readFileSync(pidPath(file), "utf8").trim() === String(process.pid)) unlinkSync(pidPath(file)); } catch {}
}

export const enqueueNotification = (file, { to, runtime, thread, repo = null, role = "lead", kind = "evidence", summary, text = `evidence ready (${summary})`, msg, ts = new Date().toISOString() }) =>
  appendItems(queuePath(file), [{ to, runtime, thread, repo, role, kind, summary, text, msg, ts }]);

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

export async function feedThreads(file) {
  try {
    if (!existsSync(file)) return new Map();
    return new Map(foldThreads(await readEvents(file)).map((t) => [t.thread, t]));
  } catch { return new Map(); }
}

const bare = (t) => String(t ?? "").replace(/^hc:/, "");
const mtimeOf = (p) => { try { return statSync(p).mtimeMs; } catch { return Number.NaN; } };

export function liveSnapshot({ file, env = process.env, exec } = {}) {
  const lives = new Map(), leads = new Map();
  let terminals = null, starts = null;
  const hcList = async () => (terminals ??= await hcTerminals(exec));
  const live = async (runtime) => {
    if (!lives.has(runtime)) lives.set(runtime, runtime === "hc" ? new Map(RUNTIMES.hc.live({ terminals: await hcList() })) : await makeRuntime(runtime, { env, exec }).liveStatus());
    return lives.get(runtime);
  };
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
  async function lead({ repo = null, preferred = null, runtime = null, since = null } = {}) {
    let newest = null, top = -Infinity;
    for (const l of await leadsOf(repo)) {
      if (!l.guarded) continue;
      const s = (await startOf(l.terminal)) ?? -Infinity;
      if (!newest || s > top) { newest = l; top = s; }
    }
    if (preferred) {
      const rt = runtime ?? runtimeOf(preferred), map = await live(rt), key = [preferred, bare(preferred)].find((k) => map.has(k));
      if (key !== undefined) {
        const own = (await startOf(preferred)) ?? (Date.parse(since ?? "") || Infinity);
        if (!newest || bare(newest.terminal) === bare(preferred) || !(top > own)) return { to: preferred, runtime: rt, status: map.get(key) ?? null };
      }
    }
    return newest ? { to: newest.terminal, runtime: "hc", status: newest.status ?? null } : null;
  }
  const terminal = async (id) => (await hcList()).find((t) => t.state === "live" && (bare(t.address) === bare(id) || t.name === id)) ?? null;
  return { live, lead, terminal };
}

export const cursorPath = (file, key) => (key === undefined ? join(dirname(file), "lead-cursors") : keyPath(join(dirname(file), "lead-cursors"), key));
export const leadKey = (repo, terminal) => repo + "@" + bare(terminal);
const validCursor = (c) => Boolean(c && typeof c === "object" && Number.isInteger(c.n) && c.n >= 0 && (c.id === null || typeof c.id === "string"));
const stamped = (cursor) => ({ id: cursor.id, n: cursor.n, ts: new Date().toISOString() });
const resetCursor = (file, key, cursor) => writeKeyed(cursorPath(file), key, stamped(cursor));
export const readLeadCursor = (file, key) => { const c = readKeyed(cursorPath(file), key); return validCursor(c) ? { id: c.id, n: c.n } : null; };
export function commitLeadCursor(file, key, cursor) {
  if (!validCursor(cursor)) return false;
  const cur = readLeadCursor(file, key);
  if (cur && cur.n >= cursor.n) return false;
  let moved = false;
  updateKeyed(cursorPath(file), key, (c) => (validCursor(c) && c.n >= cursor.n ? undefined : ((moved = true), stamped(cursor))));
  return moved;
}

const INTERRUPT_KINDS = new Set(["blocked", "hold", "reply", "critical", "needs_unlocked", "attempt_failed"]);
const PIGGYBACK_KINDS = new Set(["shipped", "verified", "retired"]);
export function classifyInterrupt(item) {
  const kind = item?.kind ?? "evidence";
  if (INTERRUPT_KINDS.has(kind)) return "interrupt";
  if (PIGGYBACK_KINDS.has(kind)) return "piggyback";
  return kind === "evidence" && item?.auto ? "piggyback" : "interrupt";
}

const oneLineOf = (s, n = 120) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "\u2026" : t; };
const byteLen = (s) => Buffer.byteLength(s, "utf8");
const MORE = (n) => "+" + n + " more (loomr ls)";
export function formatDigest(items, maxBytes = 400) {
  if (!items.length) return "";
  const part = (i) => i.thread + " " + i.kind + (i.sha ? " " + i.sha : "");
  const line = (shown, rest) => "[since last turn: " + [...shown.map(part), ...(rest ? [MORE(rest)] : [])].join(" \u00b7 ") + "]";
  const all = line(items, 0);
  if (byteLen(all) <= maxBytes) return all;
  for (let k = Math.min(3, items.length - 1); k >= 0; k--) { const s = line(items.slice(0, k), items.length - k); if (byteLen(s) <= maxBytes) return s; }
  return line([], items.length).slice(0, maxBytes);
}

export async function buildDeltaDigest(file, { repo, terminal, maxBytes = 400 } = {}) {
  const none = (nextCursor) => ({ text: "", items: [], nextCursor });
  if (!repo || !terminal) return none(null);
  let events = [];
  try { if (existsSync(file)) events = await readEvents(file); } catch { return none(null); }
  const key = leadKey(repo, terminal), tail = { id: events.at(-1)?.id ?? null, n: events.length };
  let cur = readLeadCursor(file, key);
  if (cur && cur.n > 0 && events[cur.n - 1]?.id !== cur.id) {
    const at = cur.id ? events.findIndex((e) => e.id === cur.id) : -1;
    cur = at >= 0 ? { id: cur.id, n: at + 1 } : null;
    if (!cur) { resetCursor(file, key, tail); return none(tail); }
  }
  if (!cur) { resetCursor(file, key, tail); return none(tail); }
  const fresh = events.slice(cur.n).filter((e) => e.repo === repo && !(e.terminal && bare(e.terminal) === bare(terminal)));
  if (!fresh.length) return none(tail);
  const snaps = new Map(foldThreads(events).map((t) => [t.thread, t])), latest = new Map();
  const sha7 = (h) => (typeof h === "string" && h.length >= 7 ? h.slice(0, 7) : null);
  for (const e of fresh) {
    if (e.kind === "auto_ship_ok" && e.thread) latest.set(e.thread, { thread: e.thread, kind: "shipped", summary: oneLineOf(e.body), sha: sha7(snaps.get(e.thread)?.evidence_head) });
    else if (e.kind === "verify" && e.evidence?.exit === 0 && e.evidence.head) {
      for (const t of snaps.values()) if (t.repo === repo && (!e.thread || t.thread === e.thread) && !t.retired && t.verified && sameHead(t.evidence_head, e.evidence.head))
        latest.set(t.thread, { thread: t.thread, kind: "verified", summary: oneLineOf(e.evidence.summary ?? e.evidence.cmd), sha: sha7(e.evidence.head) });
    } else if ((e.kind === "withdraw" || e.kind === "supersede") && e.thread) latest.set(e.thread, { thread: e.thread, kind: "retired", summary: oneLineOf(e.body ?? e.kind), sha: null });
  }
  const items = [...latest.values()].sort((a, b) => (a.thread < b.thread ? -1 : a.thread > b.thread ? 1 : 0));
  return { text: formatDigest(items, maxBytes), items, nextCursor: tail };
}

export async function deliverToLead({ file, repo, terminal, msg, send }) {
  let digest = { text: "", items: [], nextCursor: null };
  try { digest = await buildDeltaDigest(file, { repo, terminal }); } catch {}
  const text = digest.text ? (msg ? digest.text + "\n" + msg : digest.text) : msg;
  const result = await send(text);
  if (result?.ok && digest.text && digest.nextCursor) { try { commitLeadCursor(file, leadKey(repo, terminal), digest.nextCursor); } catch {} }
  return { ok: Boolean(result?.ok), result, synced: result?.ok ? digest.items : [] };
}

export const holds = (status) => status === "working" || status === "blocked";

const moot = (t, kind = "evidence") => Boolean(t && (t.retired || (kind === "evidence" && t.verified) || (kind === "blocked" && !t.blocked_kind)));

const CLAIM = /^notify-queue\.jsonl\.(\d+)\.(?:[a-z0-9]+\.)?flushing$/;
const claimsHeld = new Set();
const pidDead = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return e?.code === "ESRCH"; } };
function orphanClaims(q) {
  const dir = dirname(q);
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((n) => {
    const m = CLAIM.exec(n), p = join(dir, n);
    if (!m) return [];
    const pid = Number(m[1]);
    return (pid === process.pid ? !claimsHeld.has(p) : pidDead(pid)) ? [p] : [];
  });
}
function claimFrom(path) {
  const claim = path.replace(/\.\d+\.(?:[a-z0-9]+\.)?flushing$/, "") + "." + process.pid + "." + Math.random().toString(36).slice(2, 10) + ".flushing";
  claimsHeld.add(claim);
  try { renameSync(path, claim); return claim; } catch { claimsHeld.delete(claim); return null; }
}

export async function flushNotifyQueue({ file, env = process.env, exec, now = Date.now(), maxWaitMs = 5 * 60 * 1000 } = {}) {
  const q = queuePath(file);
  const claims = [...orphanClaims(q), ...(existsSync(q) ? [q] : [])].map(claimFrom).filter(Boolean);
  if (!claims.length) return { sent: 0, dropped: 0, pending: 0 };
  const read = claims.map((c) => readLines(c)), items = read.flat();
  let out;
  try { out = await deliverBatch(items, { file, env, exec, now, maxWaitMs }); } catch { out = { sent: 0, dropped: 0, keep: items }; }
  const late = claims.flatMap((c, k) => readLines(c).slice(read[k].length));
  appendItems(q, [...out.keep, ...late]);
  for (const c of claims) { try { unlinkSync(c); } catch {} claimsHeld.delete(c); }
  return { sent: out.sent, dropped: out.dropped, pending: out.keep.length + late.length };
}

async function deliverBatch(items, { file, env, exec, now, maxWaitMs }) {
  const groups = new Map(), keep = [];
  let sent = 0, dropped = 0, snap = null;
  const threads = items.length ? await feedThreads(file) : new Map();
  const lastEvidence = new Map();
  items.forEach((i, n) => { if ((i.kind ?? "evidence") === "evidence") lastEvidence.set(i.thread, n); });
  for (const [n, i] of items.entries()) {
    const t = threads.get(i.thread);
    if (moot(t, i.kind) || classifyInterrupt(i) === "piggyback" || ((i.kind ?? "evidence") === "evidence" && lastEvidence.get(i.thread) !== n)) { dropped++; continue; }
    let dest;
    try {
      snap ??= liveSnapshot({ file, env, exec });
      dest = (i.role ?? "lead") === "lead"
        ? await snap.lead({ repo: i.repo ?? t?.repo ?? null, preferred: i.to, runtime: i.runtime, since: t?.dispatched_at ?? null })
        : (await snap.live(i.runtime)).has(i.to) ? { to: i.to, runtime: i.runtime, status: (await snap.live(i.runtime)).get(i.to) ?? null } : null;
    } catch { keep.push(i); continue; }
    if (!dest) { dropped++; continue; }
    const k = dest.runtime + "\0" + dest.to;
    if (!groups.has(k)) groups.set(k, { dest, items: [] });
    groups.get(k).items.push({ ...i, to: dest.to, runtime: dest.runtime, repo: i.repo ?? t?.repo ?? null });
  }
  for (const { dest: { to, runtime, status }, items: group } of groups.values()) {
    try {
      const oldest = Math.min(...group.map((i) => Date.parse(i.ts) || now));
      if (holds(status) && now - oldest < maxWaitMs) { keep.push(...group); continue; }
      const rt = makeRuntime(runtime, { env, exec }), msg = formatMergedNotification(group);
      const lead = group.every((i) => (i.role ?? "lead") === "lead"), repo = lead ? [...new Set(group.map((i) => i.repo).filter(Boolean))][0] ?? null : null;
      const ok = repo ? (await deliverToLead({ file, repo, terminal: to, msg, send: (text) => rt.send(to, text) })).ok : (await rt.send(to, msg)).ok;
      if (ok) sent += group.length; else keep.push(...group);
    } catch { keep.push(...group); }
  }
  return { sent, dropped, keep };
}

const shown = (role) => (role === "orchestrator" ? "lead" : role);
export const workerNotice = ({ thread, role, kind, summary, eventId }) =>
  `<loomr> ${thread} ${shown(role)} ${kind} (${oneLineOf(summary, 80)}) · loomr body ${eventId}`;

export const WATCHDOG_GRACE_MS = 15_000;
export const KICK_TRIES = 2;
export const watchdogPath = (file) => join(dirname(file), "worker-watchdog");
const validArm = (x) => Boolean(x && typeof x === "object" && !Array.isArray(x) && x.terminal && x.thread && x.eventId);
export const readArms = (file) => readAllKeyed(watchdogPath(file)).filter(validArm).sort((a, b) => (bare(a.terminal) < bare(b.terminal) ? -1 : bare(a.terminal) > bare(b.terminal) ? 1 : 0));
export function armWatchdog(file, { thread, repo = null, terminal, eventId, headAtSend = null, turnAtSend = null, sentAt = Date.now() }) {
  try {
    const arm = { thread, repo, terminal, eventId, headAtSend: headAtSend || null, turnAtSend: Number.isInteger(turnAtSend) ? turnAtSend : 0, sentAt, kicks: 0, kickAttempts: 0 };
    writeKeyed(watchdogPath(file), bare(terminal), arm);
    return arm;
  } catch { return null; }
}
const sameArm = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const advanceArm = (file, arm, next) => updateKeyed(watchdogPath(file), bare(arm.terminal), (cur) => (sameArm(cur, arm) ? next : undefined));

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

export async function tickWorkerWatchdog({ file, env = process.env, exec, now = Date.now(), graceMs = WATCHDOG_GRACE_MS } = {}) {
  const out = { kicked: [], escalated: [], disarmed: [], waiting: [] };
  const arms = readArms(file);
  if (!arms.length) return out;
  const ls = await exec(["hc", "ls", "--json"]).catch(() => null);
  if (ls?.code !== 0) return { ...out, waiting: arms.map((a) => a.thread) };
  const terminals = await hcTerminals(async () => ls);
  const threads = await feedThreads(file);
  let events = [];
  try { events = existsSync(file) ? await readEvents(file) : []; } catch {}
  for (const arm of arms) {
    const t = threads.get(arm.thread);
    if (!t || t.retired || bare(t.terminal) !== bare(arm.terminal)) { advanceArm(file, arm, null); out.disarmed.push(arm.thread); continue; }
    const at = events.findIndex((e) => e.id === arm.eventId);
    const hasNewEvent = at >= 0 && events.slice(at + 1).some((e) => e.thread === arm.thread && e.role === "worker");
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
  return out;
}
