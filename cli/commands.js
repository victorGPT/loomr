// The domain operations the CLI (cli/feed.js) and the server (cli/serve.js) share, each with structured input and output: no
// argv. Each shell parses its own surface (flags, JSON) and calls one of these; neither imports the other.
import { makeRuntime, runtimeOf } from "./runtime.js";
import { armWatchdog, classifyInterrupt, deliverToLead, enqueueNotification, holds, liveSnapshot, serveAlive, workerNotice } from "./notify-queue.js";
import { terminalMarkers } from "./registry.js";
import { clip } from "../core/view.js";
import { evaluateRatchet, reworkRoundsOf, breakerRefusal, WINDOW_DAYS } from "../core/ratchet.js";
import { fail, usage, LEAD_ROLE, storedRole, shownRole, IDLE_MS, Exit, makeEvent, readEvents, externalize, appendEvent, foldThreads, withStatus, liveCandidates, selectThreads, relTime, repoOfCwd, staleApproval, refusesApproval } from "./ledger.js";

export const BRIEF_BYTES = 3072;
export const BRIEF_HINT = "L1: loomr show <T> --since <cursor> · L2: loomr body <event_id>";
// A human answer named a question, or a head, the thread no longer asks about: nothing is written.
export class Stale extends Exit { constructor(message) { super(2, message); this.stale = true; } }

// Who writes: the author and terminal an event records, the confined worker's outbox, and the thread and attempt the caller
// works on. The CLI's caller is its environment; serve writes as the human in the browser, who has no terminal.
export const callerOf = (env) => ({
  author: env.FEED_AUTHOR || env.USER || "unknown", terminal: env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || null,
  outbox: env.LOOMR_OUTBOX || null, thread: env.FEED_THREAD || null, attempt: env.FEED_ATTEMPT || null,
});
export const humanCaller = (env) => ({ author: callerOf(env).author, terminal: null, outbox: null, thread: null, attempt: null });

// One event appended as the caller, under the feed's lock; a key already in the log writes nothing and returns its event.
export async function appendAs({ file, caller, key = null, now = Date.now() }, build) {
  return appendEvent(file, key, async (events) => makeEvent({ author: caller.author, terminal: caller.terminal, idempotency_key: key, ...(await externalize(file, await build(events))) }, now));
}

export async function liveTerminals(snapshots, env, exec) {
  if (env.FEED_LIVE !== undefined) return env.FEED_LIVE.split(",").map((t) => t.trim()).filter(Boolean);
  return new Map((await Promise.all([...new Set(liveCandidates(snapshots).map((t) => t.runtime))].map((n) => makeRuntime(n, { env, exec }).liveStatus()))).flatMap((m) => [...m]));
}
// The log, folded, with each thread's live status.
export async function loadLive({ file, env, exec }) {
  const events = await readEvents(file), snapshots = foldThreads(events);
  withStatus(snapshots, await liveTerminals(snapshots, env, exec));
  return { events, snapshots };
}

export function briefView(events, snapshots, { repo = null, now = Date.now() } = {}) {
  const cursor = new Map(); for (const e of events) if (e.thread) cursor.set(e.thread, e.id);
  const row = (t) => ({ thread: t.thread, status: t.status, repo: t.repo, cursor: cursor.get(t.thread), updated: t.updated, title: t.title });
  const pick = (filter) => selectThreads(snapshots, { filter, repo }).map(row);
  const queue = (filter) => { const all = pick(filter); return { count: all.length, top: all.slice(0, 5) }; };
  // Idle (ORCA nothingRuns): unfinished, nothing running it (not LIVE, BLOCKED, VERIFIED, retired, nor a shell over live children), quiet > 1h; oldest first.
  const idle = snapshots.filter((t) => (!repo || t.repo === repo) && (t.status === "OPEN" || t.status === "STALE") && !t.shell && now - Date.parse(t.updated) > IDLE_MS)
    .sort((a, b) => (a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0)).map(row);
  return { repo, idle, blocked: pick("blocked"), live: pick("live"), ready: queue("ready"), stale: queue("stale"), ratchet: ratchetRows(events, snapshots, { repo, now, cursor }) };
}
// Threads verified in the ratchet window whose history struck (core/ratchet.js evaluateRatchet), newest verify first, at most
// RATCHET_TOP. Pure and in memory: no git, so only the feed's own signals count. One pass buckets the events of the candidates.
const RATCHET_TOP = 5;
function ratchetRows(events, snapshots, { repo, now, cursor }) {
  const since = now - WINDOW_DAYS * 864e5, ts = (t) => Date.parse(t.verify?.ts ?? "");
  const cands = snapshots.filter((t) => t.verified && !t.retired && (!repo || t.repo === repo) && ts(t) >= since);
  if (!cands.length) return [];
  const own = new Map(cands.map((t) => [t.thread, []])), byRepo = new Map(), at = new Map();
  for (const t of cands) { if (!byRepo.has(t.repo)) byRepo.set(t.repo, []); byRepo.get(t.repo).push(own.get(t.thread)); }
  for (const [i, e] of events.entries()) {
    if (e.kind === "verify") { at.set(e.id, i); for (const list of byRepo.get(e.repo) ?? []) list.push(e); }
    else if (e.thread && own.has(e.thread)) own.get(e.thread).push(e);
  }
  // newest verify first; two in the same millisecond go by their order in the log
  cands.sort((a, b) => ts(b) - ts(a) || (at.get(b.verify.id) ?? 0) - (at.get(a.verify.id) ?? 0));
  const rows = [];
  for (const t of cands) {
    const r = evaluateRatchet({ thread: t, events: own.get(t.thread), now });
    if (r.trigger) rows.push({ thread: t.thread, repo: t.repo, cursor: cursor.get(t.thread), verified: t.verify.ts, title: t.title, reasons: r.reasons });
    if (rows.length === RATCHET_TOP) break;
  }
  return rows;
}
export function formatBrief(view, now = Date.now()) {
  const head = `L0 brief · ${view.repo ?? "all repos"}`;
  const tLine = (st) => (t) => "  " + [t.thread, st && t.status, !view.repo && t.repo, "cursor:" + t.cursor, relTime(t.updated, now), clip(t.title ?? "(no intent)", 28)].filter(Boolean).join(" ");
  let out;
  for (let cap = 8; cap >= 0; cap--) {
    const fold = (rows, total, line) => { const shown = rows.slice(0, cap); return [...shown.map(line), ...(total > shown.length ? [`  +${total - shown.length} more`] : [])]; };
    const idle = [...view.idle.slice(0, cap).map((t) => `${t.thread}(${relTime(t.updated, now)})`), view.idle.length > cap && `+${view.idle.length - cap} more`].filter(Boolean);
    const rat = view.ratchet ?? [], ratchet = [...rat.slice(0, cap).map((t) => `${t.thread}(${clip(t.reasons.join("; "), 48)})`), rat.length > cap && `+${rat.length - cap} more`].filter(Boolean);
    out = [head, ...(view.idle.length ? [`IDLE ${view.idle.length}: ${idle.join(", ")}`] : []), "BLOCKED " + view.blocked.length, ...fold(view.blocked, view.blocked.length, tLine(true)), "LIVE " + view.live.length, ...fold(view.live, view.live.length, tLine(true)), "ready " + view.ready.count, ...fold(view.ready.top, view.ready.count, tLine(false)), "stale " + view.stale.count, ...fold(view.stale.top, view.stale.count, tLine(false)), ...(rat.length ? [`RATCHET ${rat.length}: ${ratchet.join(", ")} · loomr ratchet <T>`] : []), BRIEF_HINT].join("\n") + "\n";
    if (Buffer.byteLength(out) <= BRIEF_BYTES) break;
  }
  return out;
}
// The L0 brief of one repo (null: all), or of the repo a cwd sits in. → {view, text}
export async function executeBrief({ file, repo = null, cwd = undefined, env, exec, now = Date.now() }) {
  const { events, snapshots } = await loadLive({ file, env, exec });
  const view = briefView(events, snapshots, { repo: cwd === undefined ? repo : repoOfCwd(cwd, new Set(snapshots.map((t) => t.repo))), now });
  return { view, text: formatBrief(view, now) };
}

export const bareId = (t) => String(t ?? "").replace(/^hc:/, "");
// Who hears about a reply, besides the log: the lead gets evidence, a human's answer and a worker's blocked; the
// worker gets decisions. A lead notice names no terminal: which Lead of the repo is live is judged at delivery
// (liveSnapshot().lead), the dispatcher first while it lives and nobody replaced it.
// What a reply tells the repo's Lead, or null. A non-worker reply or decision goes to the worker on the single bus instead.
function routeReply({ kind, role, body, summary, blockedKind }) {
  const short = clip(summary || body, 80);
  if (kind === "evidence") return { kind, lead: true, summary: short, text: `evidence ready (${short})` };
  if (kind === "blocked" && role !== LEAD_ROLE) return { kind, lead: true, summary: short, text: `BLOCKED:${blockedKind} (${short})` };
  return null;
}
// The single bus to a repo's Lead: the one live now (the thread's dispatcher first), never the sender itself. A Lead mid-turn
// (or in a dialog) gets its copy later, merged, from serve's flush (cli/notify-queue.js); else it goes now, with the delta
// digest in front. → the line to print, or null when no live Lead took it.
export async function noticeToLead({ file, env, exec, snap, target, note, sender }) {
  const dest = await snap.lead({ repo: target.repo, preferred: target.dispatcher_terminal, since: target.dispatched_at });
  const to = dest?.to;
  const rt = !dest || bareId(to) === bareId(sender) ? null : makeRuntime(dest.runtime, { env, exec }), live = rt ? await snap.live(rt.name) : null;
  if (!live?.has(to)) return null;
  const msg = `<loomr> ${target.thread} ${note.text} · loomr show ${target.thread}`;
  if (holds(live.get(to)) && serveAlive(file)) {
    enqueueNotification(file, { to, runtime: rt.name, thread: target.thread, repo: target.repo, role: "lead", kind: note.kind, summary: note.summary, text: note.text, msg });
    return `queued ${to} (${live.get(to)})`;
  }
  return (await deliverToLead({ file, repo: target.repo, terminal: to, msg, send: (text) => rt.send(to, text) })).ok ? "notified " + to : null;
}
async function isGuardedLead(file, terminal, repo) {
  try { return terminalMarkers(file).some((m) => bareId(m.terminal) === bareId(terminal) && m.repo === repo); } catch { return false; }
}
// A worktree's HEAD for the watchdog, null when there is none to read.
export async function headOf(exec, dir) {
  if (!dir) return null;
  const r = await exec(["git", "-C", dir, "rev-parse", "HEAD"]).catch(() => null);
  return r?.code === 0 ? String(r.stdout ?? "").trim() || null : null;
}

const ROLE_CHOICES = { post: ["lead", "human"], reply: ["worker", "lead", "human"], withdraw: ["lead", "human"], supersede: ["lead", "human"], reparent: ["lead", "human"] };
// --role orchestrator, the old name, is still taken.
export const pickRole = (cmd, role, fb) => (role === undefined || role === null ? fb : ROLE_CHOICES[cmd].includes(shownRole(role)) ? storedRole(role) : usage(`--role for ${cmd} must be ${ROLE_CHOICES[cmd].join("|")}`));
// A lead's rework on a thread whose breaker tripped writes nothing and notifies no one, unless it carries a rethink. Called
// under the feed's lock.
export const reworkGate = (events, id, rethink) => { if (rethink) return; const r = reworkRoundsOf(events, id); if (r.tripped) fail(breakerRefusal(id, r.rounds)); };

export const REPLY_KINDS = ["progress", "evidence", "decision", "blocked", "reply"];
function replyOptions(kind, labels, recommend) {
  if (labels == null && recommend == null) return null;
  if (kind !== "blocked") usage("--option and --recommend go with --kind blocked only");
  const list = (labels ?? []).map((s) => s.trim()), rec = recommend?.trim();
  if (list.length < 2) usage("--option needs at least two choices");
  if (list.some((l) => !l)) usage("--option needs a non-empty label");
  if (new Set(list).size !== list.length) usage("--option labels must differ");
  if (rec !== undefined && !list.includes(rec)) usage("--recommend must repeat one of the --option labels");
  return list.map((label) => ({ label, recommended: label === rec }));
}
function replyDeadEnds(kind, deadEnds) {
  if (deadEnds == null) return null;
  if (kind === "reply") usage("--dead-end goes with --kind progress|evidence|decision|blocked");
  const texts = deadEnds.map((s) => s.trim());
  if (texts.some((s) => !s)) usage("--dead-end needs a non-empty text");
  return [...new Set(texts)];
}

// One reply on a thread, and whoever must hear of it: a lead's or a human's reply or decision reaches the thread's live worker
// as one notice naming the event; evidence, a worker's blocked and a human's answer no worker took reach the repo's Lead.
// evidence is already structured ({cmd, exit, head, summary, url}); blockedHead is the commit a blocked asks about. A confined
// caller (caller.outbox) writes a draft to its outbox instead. toBot: a lead's reply addressed to the repo's external bots, which
// serve's webhook pushes them (cli/bot.js); it tells no worker and no Lead. noNotify writes and tells no one.
// → {event, duplicate, thread, prevUpdated, delivered, notes} or, from an outbox, {outbox, thread}.
export async function executeReply({ file, caller, thread, kind, role, body, blockedKind = null, blockedHead = null, options = null, recommend = null, deadEnds = null, evidence = null,
  forEvent = null, forHead = null, idempotencyKey = null, rethink = null, toBot = false, noNotify = false, env, exec, now = Date.now() }) {
  // A Lead answering its worker need not say so: a caller that is not the thread's worker but its dispatcher, or a guarded Lead
  // of its repo, writes as the lead, and its kind defaults to reply. An explicit role or kind always wins.
  if ((role === undefined || role === null) && caller.terminal && !caller.outbox && thread) {
    const t = foldThreads(await readEvents(file)).find((x) => x.thread === thread);
    if (t && bareId(caller.terminal) !== bareId(t.terminal) && (bareId(caller.terminal) === bareId(t.dispatcher_terminal) || (await isGuardedLead(file, caller.terminal, t.repo)))) { role = "lead"; kind ??= "reply"; }
  }
  if (!REPLY_KINDS.includes(kind)) usage("reply needs --kind " + REPLY_KINDS.join("|"));
  if ((kind === "blocked") !== Boolean(blockedKind)) usage("--blocked-kind goes with --kind blocked, and only there");
  role = pickRole("reply", role, "worker");
  const pinned = forEvent != null || forHead != null;
  if (pinned && (kind !== "reply" || role !== "human")) usage("--for-event and --for-head go with --kind reply --role human only");
  // A lead's reply to the bots of its repo (to_bot): pushed by their webhook alone, never to the worker, and no rework.
  if (toBot && (role !== LEAD_ROLE || kind !== "reply")) usage("--to-bot goes with a lead's --kind reply only");
  const rework = role === LEAD_ROLE && (kind === "reply" || kind === "decision") && !toBot;
  if (rethink && !rework) usage("--rethink goes with a lead's --kind reply or decision only");
  const blocking = kind === "blocked", opts = replyOptions(kind, options, recommend), dead = replyDeadEnds(kind, deadEnds);
  if (!body) usage("reply needs a body (text or -)");
  // A confined worker cannot write the feed: its reply goes as a draft to its outbox, and the reconciler posts it as that worker.
  if (caller.outbox) {
    const { readOutboxMeta, writeOutboxDraft } = await import("./confine.js"), meta = readOutboxMeta(caller.outbox);
    if (!meta) fail("LOOMR_OUTBOX " + caller.outbox + " has no outbox meta beside it: nothing would post it");
    if (role !== "worker") usage("an outbox posts as its worker: drop --role " + shownRole(role));
    if (thread !== meta.thread) usage("this outbox posts to " + meta.thread + " only, not " + thread);
    const target = threadOf(await readEvents(file), thread);
    const path = writeOutboxDraft(caller.outbox, { kind, body, evidence, options: opts, dead_ends: dead, idempotency_key: idempotencyKey, blocked_kind: blockedKind ?? null,
      blocked_head: blocking ? blockedHead ?? (blockedKind === "awaiting_approval" ? target.evidence_head : null) : null });
    return { outbox: path, thread: target.thread };
  }
  let target = null, prevUpdated = null, routine = false;
  const written = await appendAs({ file, caller, key: idempotencyKey, now }, (events) => {
    target = threadOf(events, thread); prevUpdated = target.updated;
    if (rework) reworkGate(events, target.thread, rethink);
    // An L0/L1 goal's evidence is the reconciler's to prove and ship: the Lead hears of it in its next digest, not now.
    routine = events.some((e) => e.kind === "intent" && e.thread === target.thread && (e.tier === "L0" || e.tier === "L1"));
    // Checked under the feed's lock: a question asked since the caller read the thread is never approved by its answer.
    const stale = pinned && staleApproval(target, forEvent, forHead);
    if (stale) throw new Stale(stale);
    const approves = kind === "reply" && role === "human" && target.blocked_kind === "awaiting_approval" && !refusesApproval(body);
    return { kind, role, thread: target.thread, repo: target.repo, blocked_kind: blockedKind ?? null, body, evidence, options: opts, dead_ends: dead, attempt: caller.thread === target.thread ? caller.attempt : null,
      blocked_head: blocking ? blockedHead ?? (blockedKind === "awaiting_approval" ? target.evidence_head : null) : null,
      approval_of: approves ? target.blocked_event_id : null, approved_head: approves ? target.blocked_head : null, rethink, to_bot: toBot || null };
  });
  const notes = [];
  let delivered = null;
  if (!written.duplicate && target && !noNotify && env.LOOM_NO_NOTIFY !== "1") {
    try {
      const snap = liveSnapshot({ file, env, exec }), summary = evidence?.summary || body;
      let note = routeReply({ kind, role, body, summary, blockedKind });
      // The single bus: a Lead's or a human's reply or decision goes to the thread's worker as one notice naming the event.
      if (role !== "worker" && (kind === "reply" || kind === "decision") && !toBot) {
        const wt = target.terminal && bareId(target.terminal) !== bareId(caller.terminal) ? target.terminal : null;
        let miss = null;
        if (wt) {
          const rt = makeRuntime(target.runtime ?? runtimeOf(wt), { env, exec }), live = await snap.live(rt.name);
          const key = [wt, bareId(wt)].find((k) => live.has(k)), status = key === undefined ? "offline" : live.get(key);
          if (status === "offline" || status === "error") miss = `worker ${wt} is ${status}`;
          else {
            const sent = await rt.send(wt, workerNotice({ thread: target.thread, role, kind, summary, eventId: written.event.id }));
            if (sent.ok) {
              delivered = wt;
              notes.push("notified " + wt);
              // A thread the Lead dispatched to itself has no worker to watch.
              if (rt.name === "hc" && bareId(wt) !== bareId(target.dispatcher_terminal)) {
                armWatchdog(file, { thread: target.thread, repo: target.repo, terminal: wt, eventId: written.event.id, headAtSend: await headOf(exec, target.worktree),
                  turnAtSend: (await snap.terminal(wt))?.turn ?? null, sentAt: now });
              }
            } else miss = `not delivered to ${wt}: ${sent.note}`;
          }
        }
        // A human's answer always reaches someone who can act on it: its worker, else the repo's Lead (no deadlock on a dead worker).
        note = role === "human" && !delivered ? { kind: "reply", lead: true, summary: clip(summary, 80), text: `human answered (${clip(summary, 80)})${miss ? " · " + miss : ""}` } : null;
        if (miss && !note) notes.push("recorded only, " + miss);
      }
      if (note && classifyInterrupt({ kind: note.kind, auto: routine }) !== "piggyback") {
        const said = await noticeToLead({ file, env, exec, snap, target, note, sender: caller.terminal });
        if (said) notes.push(said);
      }
    } catch {}
  }
  if (toBot && !written.duplicate) notes.push("for the bots of " + target.repo + ": serve's webhook pushes it");
  return { event: written.event, duplicate: written.duplicate, thread: target, prevUpdated, delivered, notes };
}
const threadOf = (events, id) => { if (!id) usage("reply needs <thread>"); return foldThreads(events).find((x) => x.thread === id) ?? usage("unknown thread: " + id); };
