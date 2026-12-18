// Interrupt-free delivery: a notice (evidence, a human's answer, a worker's blocked) for a lead that is mid-turn
// (hc status "working") waits in a queue beside the feed log; serve flushes it once that terminal is free (see `holds`,
// or the oldest item waited maxWaitMs), merged into one line per terminal. Which Lead a notice goes to is judged at
// delivery and again at flush time (see `liveSnapshot`), so a restarted or handed-over Lead still gets it. A notice
// is dropped only when its repo has no live Lead left, or when it is moot by flush time (see `moot`): it would only wake the lead.
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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

// One O_APPEND write of one line: concurrent writers never interleave.
// kind: evidence | reply | blocked; text: what the notice says after the thread id. role "lead" (the default): `to` is
// only where the notice was headed, and the flush sends it to whichever Lead of `repo` (else of the thread's repo) is live then.
export const enqueueNotification = (file, { to, runtime, thread, repo = null, role = "lead", kind = "evidence", summary, text = `evidence ready (${summary})`, msg, ts = new Date().toISOString() }) =>
  appendItems(queuePath(file), [{ to, runtime, thread, repo, role, kind, summary, text, msg, ts }]);

// Receipts of raw sends that reached their terminal (`send --raw`, then `reply --role human`, are two commands, run by
// serve or by the panel): only a receipt lets the lead's copy say the worker already has the answer. Text is
// kept as a hash; the file starts over at 64 KB, and a lost receipt only makes the copy say "not sent".
const RECEIPT_MS = 60_000;
const receiptPath = (file) => join(dirname(file), "raw-sent.jsonl");
const textHash = (text) => String(Bun.hash(text));
export function recordRawSend(file, to, text, now = Date.now()) {
  try {
    const p = receiptPath(file), line = JSON.stringify({ to, text: textHash(text), ts: now }) + "\n";
    if ((statSync(p, { throwIfNoEntry: false })?.size ?? 0) > 64 * 1024) writeFileSync(p, line); else appendFileSync(p, line);
  } catch {}
}
export function wasRawSent(file, to, text, now = Date.now()) {
  try { const h = textHash(text); return readLines(receiptPath(file)).some((r) => r.to === to && r.text === h && Math.abs(now - r.ts) <= RECEIPT_MS); } catch { return false; }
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
  return { live, lead };
}

// --- Delta Digest ------------------------------------------------------------------------------------------------------
// State sync is decoupled from interrupts. A routine background completion (an autonomous ship, a passing verify, a thread
// retired by someone else) never wakes a Lead: it waits in the log, and rides as one line, "[since last turn: ...]", in front of
// the next text that reaches that Lead anyway (a human's chat send, or a high-entropy notice). Each (repo, Lead terminal) keeps a
// monotonic cursor, the last event it was told about, in <feed dir>/lead-cursors.json; it moves only after a send succeeded.
// The digest is Turn Input only, never part of a system prompt, so the Lead's prompt prefix stays byte-identical.
export const cursorPath = (file) => join(dirname(file), "lead-cursors.json");
export const leadKey = (repo, terminal) => repo + "@" + bare(terminal);
const readCursors = (file) => { try { const o = JSON.parse(readFileSync(cursorPath(file), "utf8")); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const validCursor = (c) => Boolean(c && typeof c === "object" && Number.isInteger(c.n) && c.n >= 0 && (c.id === null || typeof c.id === "string"));
function writeCursor(file, key, cursor) {
  const all = readCursors(file), tmp = cursorPath(file) + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
  all[key] = { id: cursor.id, n: cursor.n, ts: new Date().toISOString() };
  writeFileSync(tmp, JSON.stringify(all, null, 1) + "\n");
  renameSync(tmp, cursorPath(file)); // atomic: a reader sees the old file or the new one, never half of it
}
// { id, n } or null: id is the last event seen, n how many events of the log it is from the start.
export const readLeadCursor = (file, key) => { const c = readCursors(file)[key]; return validCursor(c) ? { id: c.id, n: c.n } : null; };
// Monotonic: a cursor at or behind the stored one changes nothing. true when it moved.
export function commitLeadCursor(file, key, cursor) {
  if (!validCursor(cursor)) return false;
  const cur = readLeadCursor(file, key);
  if (cur && cur.n >= cursor.n) return false;
  writeCursor(file, key, cursor);
  return true;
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
    if (!cur) { writeCursor(file, key, tail); return none(tail); }
  }
  if (!cur) { writeCursor(file, key, tail); return none(tail); }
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
// The cursor is committed only when the send answered ok; a failed send leaves lead-cursors.json as it was, so the next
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

export async function flushNotifyQueue({ file, env = process.env, exec, now = Date.now(), maxWaitMs = 5 * 60 * 1000 } = {}) {
  const q = queuePath(file), claim = q + "." + process.pid + ".flushing";
  if (!existsSync(q)) return { sent: 0, dropped: 0, pending: 0 };
  try { renameSync(q, claim); } catch { return { sent: 0, dropped: 0, pending: 0 }; } // claim the batch; new appends start a fresh file
  const items = readLines(claim), groups = new Map(), keep = [];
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
  // An append that opened the old path just before the rename landed in the claim file after we read it: keep it too.
  const late = readLines(claim).slice(items.length);
  try { unlinkSync(claim); } catch {}
  appendItems(q, [...keep, ...late]);
  return { sent, dropped, pending: keep.length + late.length };
}
