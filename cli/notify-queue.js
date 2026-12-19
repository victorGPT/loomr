// Interrupt-free delivery: a notice (evidence, a human's answer, a worker's blocked) for a lead that is mid-turn
// (hc status "working") waits in a queue beside the feed log; serve flushes it once that terminal is free (see `holds`,
// or the oldest item waited maxWaitMs), merged into one line per terminal. Which Lead a notice goes to is judged at
// delivery and again at flush time (see `liveSnapshot`), so a restarted or handed-over Lead still gets it. A notice
// is dropped only when its repo has no live Lead left, or when it is moot by flush time (see `moot`): it would only wake the lead.
import { appendFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUNTIMES, makeRuntime, runtimeOf } from "./runtime.js";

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

// --- One file per key ----------------------------------------------------------------------------------------------------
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

// One O_APPEND write of one line: concurrent writers never interleave.
// kind: evidence | reply | blocked; text: what the notice says after the thread id. role "lead" (the default): `to` is
// only where the notice was headed, and the flush sends it to whichever Lead of `repo` (else of the thread's repo) is live then.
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

// Evidence and blocked keep the latest text per thread; every distinct human answer is listed, none hides another.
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

// Thread snapshots by id. feed.js imports this module, so feed.js is loaded lazily here (no import cycle at module
// load). Fails open: with a missing or unreadable log no notice is moot.
export async function feedThreads(file) {
  try {
    if (!existsSync(file)) return new Map();
    const { readEvents, foldThreads } = await import("./feed.js");
    return new Map(foldThreads(await readEvents(file)).map((t) => [t.thread, t]));
  } catch { return new Map(); }
}

const bare = (t) => String(t ?? "").replace(/^hc:/, "");
const mtimeOf = (p) => { try { return statSync(p).mtimeMs; } catch { return Number.NaN; } };

// One look at the live terminals, for one delivery or one flush: a single `hc ls` (another runtime is asked only when a
// terminal of it is named), the Lead lists cached per repo. Nothing here throws on a missing hc or a bad marker.
// lead({ repo, preferred, runtime, since }) → { to, runtime, status } | null, the Lead a notice goes to now:
//   - `preferred` (the thread's dispatcher, or where a queued notice was headed) while it is live and no guarded Lead of
//     the repo started after it did (a restart beside it, `loomr lead --force`);
//   - else the newest live guarded Lead of the repo (latest start first, then listLiveOrchestrators' order);
//   - null when neither exists: nobody to tell.
// Only a guarded Lead (a marker from `loomr lead` or `loomr guard on`) is ever chosen in place of `preferred`: any other
// top-level agent in the repo's checkout may be a person's unrelated session, and a notice typed into it would derail it.
// A Lead's start is its marker's `ts` (the marker's mtime when it has none: a rename rewrites the file, so mtime comes
// second). An unguarded `preferred` has no marker; it was running when it dispatched, so `since` (the dispatch time)
// stands in for its start, and without it nothing supersedes it.
export function liveSnapshot({ file, env = process.env, exec } = {}) {
  const lives = new Map(), leads = new Map();
  let terminals = null, starts = null;
  const bridge = () => import("./orch-bridge.js"); // lazy: orch-bridge imports feed.js, which imports this module
  const hcList = async () => (terminals ??= await (await bridge()).hcTerminals(exec));
  const live = async (runtime) => {
    if (!lives.has(runtime)) lives.set(runtime, runtime === "hc" ? new Map(RUNTIMES.hc.live({ terminals: await hcList() })) : await makeRuntime(runtime, { env, exec }).liveStatus());
    return lives.get(runtime);
  };
  const leadsOf = async (repo) => {
    if (!leads.has(repo)) leads.set(repo, repo ? await (await bridge()).listLiveOrchestrators({ file, env, exec, repo, terminals: await hcList() }) : []);
    return leads.get(repo);
  };
  const startOf = async (id) => {
    if (!starts) {
      starts = new Map();
      try {
        const { markerOf, terminalMarkers } = await import("./guard.js");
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
  // The hc record of a live terminal ({ address, status, turn, ... }), or null when it is not live there.
  const terminal = async (id) => (await hcList()).find((t) => t.state === "live" && (bare(t.address) === bare(id) || t.name === id)) ?? null;
  return { live, lead, terminal };
}

// --- Delta Digest ------------------------------------------------------------------------------------------------------
// State sync is decoupled from interrupts. A routine background completion (an autonomous ship, a passing verify, a thread
// retired by someone else) never wakes a Lead: it waits in the log, and rides as one line, "[since last turn: ...]", in front of
// the next text that reaches that Lead anyway (a human's chat send, or a high-entropy notice). Each (repo, Lead terminal) keeps a
// monotonic cursor, the last event it was told about, in <feed dir>/lead-cursors/<key>.json; it moves only after a send succeeded.
// The digest is Turn Input only, never part of a system prompt, so the Lead's prompt prefix stays byte-identical.
// The cursors' directory; with a key, that key's file.
export const cursorPath = (file, key) => (key === undefined ? join(dirname(file), "lead-cursors") : keyPath(join(dirname(file), "lead-cursors"), key));
export const leadKey = (repo, terminal) => repo + "@" + bare(terminal);
const validCursor = (c) => Boolean(c && typeof c === "object" && Number.isInteger(c.n) && c.n >= 0 && (c.id === null || typeof c.id === "string"));
const stamped = (cursor) => ({ id: cursor.id, n: cursor.n, ts: new Date().toISOString() });
// Sets the cursor whatever it was: for a log that no longer holds it.
const resetCursor = (file, key, cursor) => writeKeyed(cursorPath(file), key, stamped(cursor));
// { id, n } or null: id is the last event seen, n how many events of the log it is from the start.
export const readLeadCursor = (file, key) => { const c = readKeyed(cursorPath(file), key); return validCursor(c) ? { id: c.id, n: c.n } : null; };
// Monotonic: a cursor at or behind the stored one changes nothing, also against a commit racing it on the same key. true when it moved.
export function commitLeadCursor(file, key, cursor) {
  if (!validCursor(cursor)) return false;
  const cur = readLeadCursor(file, key);
  if (cur && cur.n >= cursor.n) return false;
  let moved = false;
  updateKeyed(cursorPath(file), key, (c) => (validCursor(c) && c.n >= cursor.n ? undefined : ((moved = true), stamped(cursor))));
  return moved;
}

// High-entropy kinds need the Lead now; low-entropy ones only change state it will read later. Evidence on an L0/L1 goal is
// the reconciler's to prove and ship, so it is routine too. Anything unknown interrupts: a lost notice costs more than a spare one.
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

// What a Lead of repo, at terminal, has not been told yet: { text, items, nextCursor }. text "" when nothing; items are
// { thread, kind: shipped|verified|retired, summary, sha } (sha7 or null), one per thread, its latest, sorted by thread id.
// With no cursor yet the cursor starts at the log's tail and nothing from before is replayed. Events the Lead's own terminal
// wrote are skipped: it already knows. Reads only; commit nextCursor after the send succeeded (deliverToLead does).
export async function buildDeltaDigest(file, { repo, terminal, maxBytes = 400 } = {}) {
  const none = (nextCursor) => ({ text: "", items: [], nextCursor });
  if (!repo || !terminal) return none(null);
  let events = [];
  try { if (existsSync(file)) events = await (await import("./feed.js")).readEvents(file); } catch { return none(null); }
  const key = leadKey(repo, terminal), tail = { id: events.at(-1)?.id ?? null, n: events.length };
  let cur = readLeadCursor(file, key);
  // A log that no longer holds the cursor's event where it was: find it again by id, else start over at the tail.
  if (cur && cur.n > 0 && events[cur.n - 1]?.id !== cur.id) {
    const at = cur.id ? events.findIndex((e) => e.id === cur.id) : -1;
    cur = at >= 0 ? { id: cur.id, n: at + 1 } : null;
    if (!cur) { resetCursor(file, key, tail); return none(tail); }
  }
  if (!cur) { resetCursor(file, key, tail); return none(tail); }
  const fresh = events.slice(cur.n).filter((e) => e.repo === repo && !(e.terminal && bare(e.terminal) === bare(terminal)));
  if (!fresh.length) return none(tail);
  const { foldThreads, sameHead } = await import("./feed.js");
  const snaps = new Map(foldThreads(events).map((t) => [t.thread, t])), latest = new Map();
  const sha7 = (h) => (typeof h === "string" && h.length >= 7 ? h.slice(0, 7) : null);
  for (const e of fresh) {
    if (e.kind === "auto_ship_ok" && e.thread) latest.set(e.thread, { thread: e.thread, kind: "shipped", summary: oneLineOf(e.body), sha: sha7(snaps.get(e.thread)?.evidence_head) });
    else if (e.kind === "verify" && e.evidence?.exit === 0 && e.evidence.head) {
      for (const t of snaps.values()) if (t.repo === repo && !t.retired && t.verified && sameHead(t.evidence_head, e.evidence.head))
        latest.set(t.thread, { thread: t.thread, kind: "verified", summary: oneLineOf(e.evidence.summary ?? e.evidence.cmd), sha: sha7(e.evidence.head) });
    } else if ((e.kind === "withdraw" || e.kind === "supersede") && e.thread) latest.set(e.thread, { thread: e.thread, kind: "retired", summary: oneLineOf(e.body ?? e.kind), sha: null });
  }
  const items = [...latest.values()].sort((a, b) => (a.thread < b.thread ? -1 : a.thread > b.thread ? 1 : 0));
  return { text: formatDigest(items, maxBytes), items, nextCursor: tail };
}

// One send to a Lead with its digest in front: send(text) is the transport, called once with the digest line (if any) and msg.
// The cursor is committed only when the send answered ok; a failed send leaves the cursor file as it was, so the next
// send carries the same digest. msg "" sends the digest alone. → { ok, result, synced }.
export async function deliverToLead({ file, repo, terminal, msg, send }) {
  let digest = { text: "", items: [], nextCursor: null };
  try { digest = await buildDeltaDigest(file, { repo, terminal }); } catch {}
  const text = digest.text ? (msg ? digest.text + "\n" + msg : digest.text) : msg;
  const result = await send(text);
  if (result?.ok && digest.text && digest.nextCursor) { try { commitLeadCursor(file, leadKey(repo, terminal), digest.nextCursor); } catch {} }
  return { ok: Boolean(result?.ok), result, synced: result?.ok ? digest.items : [] };
}

// A terminal that takes no notice now: mid-turn ("working"), or asking a question or a permission ("blocked", where hc
// refuses text and a line typed in would land in that dialog).
export const holds = (status) => status === "working" || status === "blocked";

// Nothing left to act on: the thread is retired, its evidence is verified, or its question is already answered.
// A human's answer on a verified thread still stands.
const moot = (t, kind = "evidence") => Boolean(t && (t.retired || (kind === "evidence" && t.verified) || (kind === "blocked" && !t.blocked_kind)));

// A flush claims the queue by renaming it to <queue>.<pid>.<tag>.flushing, and drops the claim only after what it did not send
// is back in the queue. A claim whose flusher died before that (serve killed mid-send) is an orphan: the next flush adopts it,
// renaming it to a claim of its own (only one adopter wins the rename), and sends its notices with the batch. A crash between
// the put-back and the drop repeats a notice; none is ever lost. An orphan is a claim of a dead pid, or of this pid that no
// flush of this process holds (a pid reused after a restart).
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
  // Orphans first: their notices are the oldest. New appends after the rename start a fresh queue file.
  const claims = [...orphanClaims(q), ...(existsSync(q) ? [q] : [])].map(claimFrom).filter(Boolean);
  if (!claims.length) return { sent: 0, dropped: 0, pending: 0 };
  const read = claims.map((c) => readLines(c)), items = read.flat();
  let out;
  try { out = await deliverBatch(items, { file, env, exec, now, maxWaitMs }); } catch { out = { sent: 0, dropped: 0, keep: items }; }
  // An append that opened the old path just before the rename landed in its claim after we read it: keep it too.
  const late = claims.flatMap((c, k) => readLines(c).slice(read[k].length));
  appendItems(q, [...out.keep, ...late]);
  for (const c of claims) { try { unlinkSync(c); } catch {} claimsHeld.delete(c); }
  return { sent: out.sent, dropped: out.dropped, pending: out.keep.length + late.length };
}

// One batch: → { sent, dropped, keep }, keep being what goes back to the queue.
async function deliverBatch(items, { file, env, exec, now, maxWaitMs }) {
  const groups = new Map(), keep = [];
  let sent = 0, dropped = 0, snap = null;
  const threads = items.length ? await feedThreads(file) : new Map();
  // Multi-AC evidence: only each thread's latest evidence is still news; the older ones are dropped, not sent.
  const lastEvidence = new Map();
  items.forEach((i, n) => { if ((i.kind ?? "evidence") === "evidence") lastEvidence.set(i.thread, n); });
  for (const [n, i] of items.entries()) {
    const t = threads.get(i.thread);
    if (moot(t, i.kind) || classifyInterrupt(i) === "piggyback" || ((i.kind ?? "evidence") === "evidence" && lastEvidence.get(i.thread) !== n)) { dropped++; continue; }
    // Where it goes now, not where it was headed: a Lead that restarted or was handed over takes its predecessor's queue.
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
      // A Lead hears what completed in the background along with the interrupt: the digest of the batch's repo in front.
      const lead = group.every((i) => (i.role ?? "lead") === "lead"), repo = lead ? [...new Set(group.map((i) => i.repo).filter(Boolean))][0] ?? null : null;
      const ok = repo ? (await deliverToLead({ file, repo, terminal: to, msg, send: (text) => rt.send(to, text) })).ok : (await rt.send(to, msg)).ok;
      if (ok) sent += group.length; else keep.push(...group);
    } catch { keep.push(...group); }
  }
  return { sent, dropped, keep };
}

// --- Single bus to a worker ----------------------------------------------------------------------------------------------
// A Lead's or a human's reply or decision reaches the thread's worker as one canonical line naming the event; the text itself
// is in the log, read with `loomr body`. Nothing else ever types a non-worker answer into a worker terminal.
const shown = (role) => (role === "orchestrator" ? "lead" : role);
export const workerNotice = ({ thread, role, kind, summary, eventId }) =>
  `<loomr> ${thread} ${shown(role)} ${kind} (${oneLineOf(summary, 80)}) · loomr body ${eventId}`;

// --- Worker Idle Watchdog ------------------------------------------------------------------------------------------------
// A 1-shot anti-stall latch. When a dispatch, reply or decision reaches a live worker, an arm is written to
// <feed dir>/worker-watchdog/<terminal>.json (one per worker terminal; a newer delivery replaces it). serve's tick folds each
// arm with the worker's terminal and the log: any worker event after the arm, or a commit, disarms it; a worker that went quiet
// ("done" or "idle") without either is kicked once; a second quiet stop, an "error", a terminal that is gone, or KICK_TRIES
// kicks that could not be sent escalate to the Lead. The arm only ever moves forward (kicks 0 -> 1 -> removed, kickAttempts
// up), so no worker is kicked twice for one delivery, and none that cannot be reached is watched in silence forever.
export const WATCHDOG_GRACE_MS = 15_000;
export const KICK_TRIES = 2;
// The arms' directory: one file per worker terminal.
export const watchdogPath = (file) => join(dirname(file), "worker-watchdog");
const validArm = (x) => Boolean(x && typeof x === "object" && !Array.isArray(x) && x.terminal && x.thread && x.eventId);
// Every arm, by terminal.
export const readArms = (file) => readAllKeyed(watchdogPath(file)).filter(validArm).sort((a, b) => (bare(a.terminal) < bare(b.terminal) ? -1 : bare(a.terminal) > bare(b.terminal) ? 1 : 0));
// Arms the watchdog for one delivery; replaces the arm of the same terminal. Never throws.
export function armWatchdog(file, { thread, repo = null, terminal, eventId, headAtSend = null, turnAtSend = null, sentAt = Date.now() }) {
  try {
    const arm = { thread, repo, terminal, eventId, headAtSend: headAtSend || null, turnAtSend: Number.isInteger(turnAtSend) ? turnAtSend : 0, sentAt, kicks: 0, kickAttempts: 0 };
    writeKeyed(watchdogPath(file), bare(terminal), arm);
    return arm;
  } catch { return null; }
}
// Moves one arm to next (null: removes it), only while it is still the arm a tick read: a newer delivery's arm always wins.
const sameArm = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const advanceArm = (file, arm, next) => updateKeyed(watchdogPath(file), bare(arm.terminal), (cur) => (sameArm(cur, arm) ? next : undefined));

const QUIET = new Set(["done", "idle"]);
// Pure: what to do with one arm now. term: the worker's live hc record ({ status, turn }) or null when it is gone.
//   HEALTHY_DISARM  the worker wrote an event after the arm, or its HEAD moved: it is alive and the arm is spent.
//   ESCALATE        the terminal is gone, offline or in error; or it stopped quiet again after its one kick; or KICK_TRIES
//                   kicks could not be sent to it.
//   WAIT            it is working (or in a dialog), or it stopped quiet but within graceMs of the send without a new turn.
//   KICK_ONCE       it stopped quiet with nothing to show, and was never kicked for this delivery.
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

// One watchdog pass over every arm: → { kicked, escalated, disarmed, waiting }. Free when nothing is armed. An hc that does
// not answer leaves every arm as it was: "no list" is not "every worker is gone".
export async function tickWorkerWatchdog({ file, env = process.env, exec, now = Date.now(), graceMs = WATCHDOG_GRACE_MS } = {}) {
  const out = { kicked: [], escalated: [], disarmed: [], waiting: [] };
  const arms = readArms(file);
  if (!arms.length) return out;
  const { hcTerminals } = await import("./orch-bridge.js");
  const ls = await exec(["hc", "ls", "--json"]).catch(() => null);
  if (ls?.code !== 0) return { ...out, waiting: arms.map((a) => a.thread) };
  const terminals = await hcTerminals(async () => ls);
  const threads = await feedThreads(file);
  let events = [];
  try { events = existsSync(file) ? await (await import("./feed.js")).readEvents(file) : []; } catch {}
  // Each arm moves on its own key, and only while it is still the arm read here: one a delivery wrote meanwhile stays.
  for (const arm of arms) {
    const t = threads.get(arm.thread);
    // A retired thread, or one handed to another terminal, has nothing left for this arm to watch.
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
      // A kick that did not land is counted and tried again next tick, KICK_TRIES times in all; then the Lead hears of it.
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
