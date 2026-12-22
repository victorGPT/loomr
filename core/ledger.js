import { pinArtifacts, clip, oneLine } from "./view.js";

export const RETIRE_KINDS = ["withdraw", "supersede"];
const RETIRE_SET = new Set(RETIRE_KINDS);
const UNBLOCK_SET = new Set(["reply", "decision", "dispatch", "withdraw", "supersede"]);
const REFUSAL = /^(?:no|nope|nah|not|never|deny|denied|declined?|reject(?:ed)?|refused?|cancel(?:l?ed)?|abort(?:ed)?|stop|hold|wait|later|don'?t|do\s+not)\b/i;
export const refusesApproval = (body) => REFUSAL.test(String(body ?? "").replace(/^[\s"'`*_>(\[-]+/, ""));
const LINK = /https?:\/\/[^\s"'<>()[\]{}\uff0c\u3002\u3001\uff1b\uff01\uff1f]+/i;

const DELTA_PARENT = new WeakMap(), FOLD_CACHE = new WeakMap(), SNAP_META = new WeakMap(), EMPTY_SET = new Set();
export function extendEvents(prev, added) {
  const events = prev.concat(added);
  DELTA_PARENT.set(events, { prev, from: prev.length });
  return events;
}

export const shortHead = (h) => (h ?? "").slice(0, 7);
export const sameHead = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a)) && Math.min(a.length, b.length) >= 7;
export const OBSERVE_BREAKER = 2, SETPOINT_CHARS = 500, OBSERVE_WINDOW = [60, 86400];
export const isSetpoint = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= SETPOINT_CHARS;
export const isObserveWindow = (v) => Number.isInteger(v) && v >= OBSERVE_WINDOW[0] && v <= OBSERVE_WINDOW[1];
export const awaitsObservation = (t) => Boolean(t?.observing || (t?.verified && t.setpoint && !sameHead(t.observed_ok_head, t.evidence_head)));
export const drifted = (t) => Boolean(t?.evidence_head && t.observe_drift_heads?.includes(shortHead(t.evidence_head)));
export const observeBlocked = (t) => t.blocked_kind === "observe_breaker" || t.blocked_kind === "observe_timeout";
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

export const terminalRuntime = (id) => (id.startsWith("block:") ? "rex" : "hc");

const blankThread = (thread, e) => ({
  thread, status: "OPEN", repo: e.repo, title: null, parent_thread: null, needs: [], needs_open: [], children: [], tier: null,
  author: e.author, created: e.ts, updated: e.ts, events: 0, terminal: null, runtime: null, worker: null, worktree: null, dispatcher_terminal: null,
  blocked_kind: null, blocked_reason: null, blocked_options: null, blocked_at: null, blocked_event_id: null, blocked_head: null, blocked_role: null, approval: null, approval_asked: false, dispatched_at: null, delivered_at: null, terminal_status: null, evidence_head: null, verified: false, verify: null, retired: null, needs_retired: {}, artifacts: [], dead_ends: [], owns: null, changed_files: [],
  setpoint: null, observe_window_s: null, verified_at: null, observed_ok_head: null, observe_drift_heads: [], observing: false,
});

const closesQuestion = (t, e) => t.blocked_kind !== "awaiting_approval" || RETIRE_SET.has(e.kind) || ((e.kind === "reply" || e.kind === "decision") && e.role === "human");
const approves = (t, e) => e.kind === "reply" && e.role === "human" && t.blocked_kind === "awaiting_approval" && Boolean(t.blocked_event_id) && e.approval_of === t.blocked_event_id
  && (e.approved_head ?? null) === t.blocked_head && !refusesApproval(e.body);

function foldObserve(state, t, e) {
  if (!sameHead(e.head, t.evidence_head)) return;
  if (e.kind === "observe_ok") {
    if (drifted(t)) return;
    t.observed_ok_head = e.head;
    if (t.blocked_kind === "observe_timeout") unblock(t);
    return;
  }
  if (drifted(t)) return;
  t.observe_drift_heads = [...t.observe_drift_heads, shortHead(e.head)];
  t.observed_ok_head = null;
  pinDeadEnd(t, e, e.dead_end || e.summary);
  if (t.observe_drift_heads.length >= OBSERVE_BREAKER) {
    Object.assign(t, { blocked_kind: "observe_breaker", blocked_reason: e.body || e.summary, blocked_options: null, blocked_at: e.ts, blocked_event_id: e.id, blocked_head: e.head, blocked_role: null, approval: null });
    state.seq.set(t, ++state.n);
  } else if (t.blocked_kind === "observe_timeout") unblock(t);
}
const pinDeadEnd = (t, e, text) => { if (text && !t.dead_ends.some((d) => d.text === text)) t.dead_ends = [...t.dead_ends, { id: e.id, ts: e.ts, author: e.author, text }]; };

const shortKey = (thread, head) => (thread ?? "") + "\0" + head.slice(0, 7);

function foldOne(state, e) {
  if (e.kind === "verify") {
    let b = state.verifies.get(e.repo);
    if (!b) state.verifies.set(e.repo, (b = { list: [], byShort: new Map() }));
    const v = { id: e.id, thread: e.thread, ts: e.ts, head: e.evidence.head, exit: e.evidence.exit, cmd: e.evidence.cmd };
    state.seq.set(v, ++state.n);
    b.list.push(v); if (v.head.length >= 7) b.byShort.set(shortKey(v.thread, v.head), v);
    if (isSetpoint(e.setpoint)) for (const t of state.threads.values()) if (t.repo === e.repo && (!e.thread || e.thread === t.thread) && sameHead(t.evidence_head, v.head)) t.setpoint ??= e.setpoint;
    return;
  }
  if (!e.thread) return;
  let t = state.threads.get(e.thread);
  if (!t) state.threads.set(e.thread, (t = blankThread(e.thread, e)));
  t.events++; if (e.ts > t.updated) t.updated = e.ts;
  const k = e.kind;
  if (k === "intent") { t.title = e.title; t.repo = e.repo; t.parent_thread = e.parent_thread; t.needs = e.needs; t.tier = e.tier ?? null; t.owns = e.owns ?? null; t.setpoint = isSetpoint(e.setpoint) ? e.setpoint : null; t.observe_window_s = isObserveWindow(e.observe_window_s) ? e.observe_window_s : null; t.author = e.author; t.created = e.ts; }
  else if (k === "dispatch") { const a = e.assignee; t.worker = a.worker; t.terminal = a.terminal; t.dispatched_at = e.ts; t.runtime = a.terminal ? a.runtime ?? terminalRuntime(a.terminal) : null; if (a.worktree !== undefined) t.worktree = a.worktree; if (e.terminal != null) t.dispatcher_terminal = e.terminal; if (e.attempt) state.seats.set(e.thread + "\0" + e.attempt, { worker: t.worker, terminal: t.terminal, runtime: t.runtime, worktree: a.worktree ?? null }); }
  else if (k === "proof") { Object.assign(t, state.seats.get(e.thread + "\0" + e.attempt)); if (Array.isArray(e.proof.changedFiles)) t.changed_files = [...new Set([...t.changed_files, ...e.proof.changedFiles])]; }
  else if (k === "observe_ok" || k === "observe_drift") foldObserve(state, t, e);
  else if (k === "reparent") t.parent_thread = e.parent_thread;
  else if (RETIRE_SET.has(k)) t.retired = { event: e.id, ts: e.ts, successor: e.successor };
  if (e.role !== "system") {
    if (k === "blocked") {
      Object.assign(t, { blocked_kind: e.blocked_kind, blocked_reason: e.body, blocked_options: e.options, blocked_at: e.ts, blocked_event_id: e.id, blocked_head: e.blocked_head ?? null, blocked_role: e.role ?? null, approval: null });
      if (e.blocked_kind === "awaiting_approval") t.approval_asked = true;
      state.seq.set(t, ++state.n);
    } else if (UNBLOCK_SET.has(k) && closesQuestion(t, e)) {
      if (approves(t, e)) t.approval = { event_id: t.blocked_event_id, head: t.blocked_head, reply_id: e.id, ts: e.ts, author: e.author };
      unblock(t);
    }
    if (k === "evidence" && e.role === "worker") t.delivered_at = e.ts;
    else if (k === "dispatch" || (k === "reply" && e.role === "human")) t.delivered_at = null;
  }
  for (const text of e.dead_ends ?? []) pinDeadEnd(t, e, text);
  if (e.evidence) {
    if (e.evidence.head && e.repo === t.repo) { t.evidence_head = e.evidence.head; state.evidenceSeq.set(e.thread, ++state.n); }
    const pin = artifactOf(e); if (pin) t.artifacts = pinArtifacts([pin, ...t.artifacts]);
  }
}

const unblock = (t) => Object.assign(t, { blocked_kind: null, blocked_reason: null, blocked_options: null, blocked_event_id: null, blocked_head: null, blocked_role: null });

function finalizeFold(state) {
  const byId = new Map(), baseSnaps = [], indexById = new Map();
  for (const raw of state.threads.values()) {
    const t = { ...raw, children: [], needs_open: [], needs_retired: {}, verify: null, verified: false, verified_at: null, observing: false, shell: false };
    byId.set(t.thread, t); indexById.set(t.thread, baseSnaps.length); baseSnaps.push(t);
  }
  const known = new Map(), knownOf = (repo) => {
    if (!known.has(repo)) known.set(repo, [...baseSnaps.filter((x) => x.repo === repo).map((x) => x.evidence_head), ...(state.verifies.get(repo)?.list ?? []).map((v) => v.head)].filter(Boolean));
    return known.get(repo);
  };
  const names = (a, b, repo) => a === b || (sameHead(a, b) && expansions(a.length < b.length ? a : b, knownOf(repo)).length === 1);
  for (const t of baseSnaps) {
    const own = state.verifies.get(t.repo);
    if (own) {
      const mine = (v) => !v.thread || v.thread === t.thread;
      let hit = null;
      if (t.evidence_head && t.evidence_head.length >= 7) {
        const a = own.byShort.get(shortKey(t.thread, t.evidence_head)), b = own.byShort.get(shortKey(null, t.evidence_head));
        const fast = a && (!b || state.seq.get(a) > state.seq.get(b)) ? a : b;
        hit = fast && fast.head === t.evidence_head ? fast : own.list.findLast((v) => mine(v) && names(v.head, t.evidence_head, t.repo));
      }
      t.verify = hit || own.list[own.list.length - 1] || null;
      t.verified = Boolean(hit && hit.exit === 0 && state.seq.get(hit) > (state.evidenceSeq.get(t.thread) ?? 0)) && !drifted(t);
      if (t.verified) t.verified_at = hit.ts;
      if (t.verified && t.blocked_kind && t.blocked_kind !== "awaiting_approval" && t.blocked_kind !== "observe_breaker" && state.seq.get(t.verify) > state.seq.get(state.threads.get(t.thread))) unblock(t);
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
      let allOk = true, at = null;
      for (const id of t.children) { const c = byId.get(id); if (!c || c.retired) continue; if (!rolled(c) || awaitsObservation(c)) { allOk = false; break; } if (at === null || c.verified_at > at) at = c.verified_at; }
      t.verified = allOk; t.verified_at = allOk ? at : null;
    }
    return t.verified;
  };
  for (const t of baseSnaps) rolled(t);
  for (const t of baseSnaps) {
    t.observing = observing(t);
    t.status = threadStatus(t, EMPTY_SET);
    if (t.needs.length) stampNeeds(t, byId);
  }
  return { baseSnaps, indexById };
}

const observing = (t) => !t.retired && !t.blocked_kind && awaitsObservation(t);
function stampNeeds(t, byId) {
  const open = [], ret = {};
  for (const k of t.needs) { const x = byId.get(k); if (!x?.verified || awaitsObservation(x)) open.push(k); if (x?.retired) ret[k] = x.retired.successor; }
  t.needs_open = open; t.needs_retired = ret;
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
  if (t.observing) return "OBSERVING:" + (t.evidence_head ? shortHead(t.evidence_head) : "children");
  if (t.verified) return "VERIFIED:" + (t.evidence_head ? shortHead(t.verify.head) : "children");
  return (t.evidence_head && t.verify) || t.terminal ? "STALE" : "OPEN";
}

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
    stampNeeds(t, byId);
  }
  return snapshots;
}
export const reduceThreads = (events, live = []) => withStatus(foldThreads(events), live);
