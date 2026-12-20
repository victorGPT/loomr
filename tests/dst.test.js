// Deterministic simulation (DST) of the autonomous loop: Lead, Worker, Human, Reconciler and Watchdog under seeded faults.
// The kernel under test is the repo's real exported pure functions, imported unmodified: makeEvent, parseEvents, foldThreads,
// sameHead, refusesApproval (cli/ledger.js); foldAutoState, planReconcile, energyOf, confirmed, stopReason (cli/reconciler.js);
// evaluateWatchdog (cli/notify-queue.js); reworkRoundsOf (core/ratchet.js). The shell is a model: an in-memory log, a virtual
// clock, a mulberry32 PRNG, a terminal table, and an interpreter that writes the same events in the same appends as
// cli/reconciler.js STEPS, confirm, red and settle, with every gate, ship, probe, launch and send a PRNG outcome and a crash
// possible before any one append. Faults: crashes, killed terminals, a runtime that lists no terminals, failed sends, kicks,
// launches and syncs, duplicate, blank, garbage and torn log lines, silent workers, humans answering out of order, withdrawn
// needs and reconciler relaunches after a resume. Not modelled: two writers appending at once (flock serializes them).
// Every failure names its seed and a one-line rerun:
//   LOOMR_DST_SEED=<seed> LOOMR_DST_ROUNDS=1 bun test tests/dst.test.js
// Longer runs: LOOMR_DST_ROUNDS (default 2000), LOOMR_DST_STEPS (60), LOOMR_DST_SEED (1), LOOMR_DST_PCRASH (0.06).
import { test, expect } from "bun:test";
import * as L from "../cli/ledger.js";
import * as RC from "../cli/reconciler.js";
import * as NQ from "../cli/notify-queue.js";
import * as RT from "../core/ratchet.js";

const num = (k, d) => { const v = process.env[k]; if (v === undefined || v === "") return d; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(k + " must be a number, got " + v); return n; };
const ROUNDS = num("LOOMR_DST_ROUNDS", 2000), STEPS_N = num("LOOMR_DST_STEPS", 60), SEED0 = num("LOOMR_DST_SEED", 1), PCRASH = num("LOOMR_DST_PCRASH", 0.06), REPLAY = Math.min(50, ROUNDS);
const BUDGET_MS = ROUNDS * STEPS_N <= 2000 * 60 ? 60_000 : 3_600_000; // the default run takes ~2s; the timeout only stops a hang
const ALIVE = new Set(["running", "candidate", "proven", "delivered"]), BOUNCE_GATES = new Set(["policy", "owns", "goodhart", "manifold", "check", "rebase"]); // cli/reconciler.js, not exported
const LEAD = L.LEAD_ROLE, REPOS = ["alpha", "beta"], WIP = 2, MAX_GOALS = 6;
const CONFIG = { l0: [{ agent: "claude", model: "m1", effort: null }], l1: [{ agent: "claude", model: "m1", effort: null }, { agent: "agy", model: null, effort: null }] };
const CONTRACT = { alpha: { deliver: "deliver", probe: null }, beta: { deliver: "deliver", probe: "probe" } };
const OPTIONS = ["Approve", "Not now"].map((label) => ({ label, recommended: false }));
const RERUN = (seed) => "LOOMR_DST_SEED=" + seed + " LOOMR_DST_ROUNDS=1 LOOMR_DST_STEPS=" + STEPS_N + " LOOMR_DST_PCRASH=" + PCRASH + " bun test tests/dst.test.js";

const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const deepFreeze = (o) => { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, "0"); };
class Crash extends Error {}
class Moved extends Error {}
const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };

function newWorld(seed, pcrash = PCRASH) {
  const rnd = mulberry32(seed);
  const w = { seed, rnd, pcrash, now: Date.UTC(2026, 0, 1), n: 0, events: [], terms: new Map(), termSeq: 0, goalSeq: 0, arms: new Map(), faults: 0, steps: 0, plans: 0, viol: [],
    stat: { plan: {}, wd: {}, fault: {}, crashes: 0, refusals: 0 } };
  w.pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  w.chance = (p) => rnd() < p;
  w.fault = (kind) => { w.faults++; bump(w.stat.fault, kind); };
  w.sha = () => { let s = ""; for (let i = 0; i < 5; i++) s += Math.floor(rnd() * 0x100000000).toString(16).padStart(8, "0"); return s; };
  return w;
}
const viol = (w, kind, detail = "") => { w.viol.push({ kind, at: w.events.length, detail }); };
// One append of one or more events: all of them or, after a crash before it, none.
function appendAll(w, inputs) {
  const out = inputs.map((input) => { w.now += 1000 + Math.floor(w.rnd() * 4000); return deepFreeze(L.makeEvent({ id: "e" + String(++w.n).padStart(4, "0"), ...input }, w.now)); }); // id and ts supplied: no randomness, no clock
  w.events = w.events.concat(out); // a new array: the kernel's caches are keyed by array identity
  return out;
}
const append = (w, input) => appendAll(w, [input])[0];
const VIEW = new WeakMap();
const view = (w) => { let v = VIEW.get(w.events); if (!v) VIEW.set(w.events, (v = { threads: L.foldThreads(w.events), autoState: RC.foldAutoState(w.events) })); return v; };
const newTerm = (w) => { const id = "w" + (++w.termSeq); w.terms.set(id, { status: "working", turn: 0 }); return id; };
const arm = (w, thread, terminal, eventId) => w.arms.set(terminal, { thread, terminal, eventId, headAtSend: null, turnAtSend: w.terms.get(terminal)?.turn ?? 0, sentAt: w.now, kicks: 0, kickAttempts: 0, quiet: 0 });

// --- actors ------------------------------------------------------------------------------------------------------------
function leadNewGoal(w) {
  if (w.goalSeq >= MAX_GOALS) return false;
  const repo = w.pick(REPOS), r = w.rnd(), tier = r < 0.55 ? "L0" : r < 0.85 ? "L1" : "L2", id = "t" + (++w.goalSeq);
  const earlier = [...view(w).autoState.threads.values()].filter((g) => g.repo === repo).map((g) => g.thread);
  append(w, { thread: id, repo, author: "lead", role: LEAD, kind: "intent", title: "goal " + id, body: "do " + id, tier, owns: ["src/" + id + "/**"], needs: earlier.length && w.chance(0.2) ? [w.pick(earlier)] : [] });
  return true;
}
function workerAct(w) {
  const v = view(w), seats = [];
  for (const g of v.autoState.threads.values()) for (const a of g.attempts) if (a.terminal && w.terms.has(a.terminal) && (a.status === "running" || a.status === "candidate" || a.status === "proven")) seats.push([g, a]);
  if (!seats.length) return false;
  const [g, a] = w.pick(seats), term = w.terms.get(a.terminal), r = w.rnd();
  const base = { thread: g.thread, repo: g.repo, author: a.worker ?? "worker", role: "worker", terminal: a.terminal };
  if (r < 0.2) append(w, { ...base, kind: "progress", body: "working" });
  else if (r < 0.6) { append(w, { ...base, kind: "evidence", body: "done", evidence: { cmd: "check", exit: 0, head: w.sha(), summary: "ok" }, ...(w.chance(0.5) ? { attempt: a.id } : {}) }); term.status = "done"; term.turn++; }
  else if (r < 0.7) append(w, { ...base, kind: "evidence", body: "red", evidence: { cmd: "check", exit: 1, head: w.sha(), summary: "red" } });
  else if (r < 0.76) { // a question, or a request to approve the head it delivered (pinned to it, as loomr reply does by default)
    const approval = w.chance(0.5);
    append(w, { ...base, kind: "blocked", blocked_kind: approval ? "awaiting_approval" : "needs_input", ...(approval && a.evidence?.head ? { blocked_head: a.evidence.head } : {}), body: approval ? "may this head ship?" : "which way?" });
  }
  else if (r < 0.9) { term.status = w.pick(["done", "idle"]); term.turn++; w.fault("silent_worker"); }
  else term.status = "working";
  return true;
}
function humanAct(w) {
  const v = view(w), blocked = v.threads.filter((t) => t.blocked_kind && !t.retired), goals = [...v.autoState.threads.values()], held = goals.filter((g) => g.held), r = w.rnd();
  const open = REPOS.filter((repo) => (v.autoState.repos.get(repo)?.consecFailures ?? 0) >= RC.BREAKER || v.autoState.repos.get(repo)?.paused);
  if (blocked.length && r < 0.55) {
    const t = w.pick(blocked), base = { thread: t.thread, repo: t.repo, author: "human", role: "human", kind: "reply" };
    if (t.blocked_kind === "needs_input") append(w, { ...base, body: "go left" });
    else {
      const q = w.rnd(), head = t.blocked_head ? { approved_head: t.blocked_head } : {};
      if (q < 0.7) append(w, { ...base, body: "Approve", approval_of: t.blocked_event_id, ...head });
      else if (q < 0.9) append(w, { ...base, body: "Not now", approval_of: t.blocked_event_id, ...head });
      else { append(w, { ...base, body: "Approve", approval_of: "e0000" }); w.fault("answer_to_another_question"); }
    }
    return true;
  }
  if (held.length && r < 0.8) { const g = w.pick(held); append(w, { thread: g.thread, repo: g.repo, author: "human", role: "human", kind: "auto_resume", body: "resume" }); return true; }
  if (open.length && r < 0.9) { append(w, { thread: null, repo: w.pick(open), author: "human", role: "human", kind: "auto_unpause" }); return true; }
  const l2 = goals.filter((g) => g.tier === "L2" && g.attempts.some((a) => a.status === "candidate"));
  if (l2.length && r < 0.96) { const g = w.pick(l2), a = g.attempts.find((x) => x.status === "candidate"); append(w, { thread: null, repo: g.repo, author: "human", role: "human", kind: "verify", evidence: { cmd: "check", exit: 0, head: a.evidence.head, summary: "by hand" } }); return true; }
  if (r > 0.98) { append(w, { thread: null, repo: w.pick(REPOS), author: "human", role: "human", kind: "auto_pause", body: "maintenance" }); return true; }
  return false;
}
// The CLI's rework gate (cli/feed.js reworkGate): a Lead's reply, decision or dispatch on a tripped thread is refused, unless
// it carries a rethink. Returns the fields to write, or null when the Lead gives up.
function gate(w, thread) {
  if (!RT.reworkRoundsOf(w.events, thread).tripped) return {};
  w.stat.refusals++;
  return w.chance(0.4) ? { rethink: "root cause is the boundary; new approach: split the module" } : null;
}
function leadAct(w) {
  const v = view(w), r = w.rnd();
  if (r < 0.35) return leadNewGoal(w);
  if (r < 0.6) { // an approved L2 goal: the Lead dispatches it by hand, rarely to a worker with no terminal
    const ready = [...v.autoState.threads.values()].filter((g) => { const t = v.threads.find((x) => x.thread === g.thread); return g.tier === "L2" && g.parked && !t.blocked_kind && !t.retired && t.approval; });
    if (!ready.length) return false;
    const g = w.pick(ready), ok = gate(w, g.thread);
    if (!ok) return true;
    const term = w.chance(0.9) ? newTerm(w) : null;
    const ev = append(w, { thread: g.thread, repo: g.repo, author: "lead", role: LEAD, kind: "dispatch", body: "go", assignee: { worker: "claude", terminal: term, ...(term ? { runtime: "hc" } : {}) }, ...ok });
    if (term) arm(w, g.thread, term, ev.id);
    return true;
  }
  if (r < 0.92) { // rework: the Lead answers a delivery
    const cands = v.threads.filter((t) => t.delivered_at && !t.retired && !t.blocked_kind && t.terminal);
    if (!cands.length) return false;
    const t = w.pick(cands), ok = gate(w, t.thread);
    if (!ok) return true;
    const ev = append(w, { thread: t.thread, repo: t.repo, author: "lead", role: LEAD, kind: "reply", body: "rework: tighten it", ...ok });
    if (w.terms.has(t.terminal)) arm(w, t.thread, t.terminal, ev.id);
    return true;
  }
  if (r > 0.975) {
    const open = v.threads.filter((t) => !t.retired);
    if (!open.length) return false;
    const t = w.pick(open);
    append(w, { thread: t.thread, repo: t.repo, author: "lead", role: LEAD, kind: "withdraw", body: "no longer needed" });
    if (v.threads.some((x) => !x.retired && (x.needs ?? []).includes(t.thread))) w.fault("withdrawn_need");
    return true;
  }
  return false;
}
function watchdogTick(w) {
  if (!w.arms.size) return false;
  w.now += 2000;
  const v = view(w);
  for (const [key, a] of [...w.arms]) {
    const t = v.threads.find((x) => x.thread === a.thread);
    if (!t || t.retired || t.terminal !== a.terminal) { w.arms.delete(key); bump(w.stat.wd, "disarmed_moved"); continue; }
    const at = w.events.findIndex((e) => e.id === a.eventId), hasNewEvent = at >= 0 && w.events.slice(at + 1).some((e) => e.thread === a.thread && e.role === "worker");
    const term = w.terms.get(a.terminal) ?? null, verdict = NQ.evaluateWatchdog(a, { term, hasNewEvent, headNow: null, now: w.now });
    bump(w.stat.wd, verdict);
    const quietNow = term && (term.status === "done" || term.status === "idle") && w.now - a.sentAt >= NQ.WATCHDOG_GRACE_MS;
    if (verdict === "HEALTHY_DISARM" || verdict === "ESCALATE") w.arms.delete(key);
    else if (verdict === "WAIT") w.arms.set(key, { ...a, quiet: quietNow ? a.quiet + 1 : 0 });
    else if (verdict === "KICK_ONCE") {
      const ok = w.chance(0.8);
      if (!ok) w.fault("kick_failed");
      w.arms.set(key, ok ? { ...a, kicks: 1, turnAtSend: term.turn, sentAt: w.now, quiet: 0 } : { ...a, kickAttempts: a.kickAttempts + 1, quiet: a.quiet + 1 });
      if (ok && w.chance(0.5)) term.status = "working";
    } else viol(w, "watchdog_verdict_outside_table", String(verdict));
    const b = w.arms.get(key);
    if (b && (b.kicks > 1 || b.kickAttempts > NQ.KICK_TRIES)) viol(w, "watchdog_kick_bound", JSON.stringify(b));
    if (b && b.quiet > NQ.KICK_TRIES + 3) viol(w, "watchdog_quiet_arm_never_resolves", JSON.stringify(b));
  }
  return true;
}

// --- the reconciler's shell, as a model of cli/reconciler.js STEPS -----------------------------------------------------
const hold = (c, reason) => { c.write({ kind: "auto_hold", body: reason }); return { held: reason }; };
const settle = (c) => { const goal = view(c.w).autoState.threads.get(c.t.thread), left = goal.attempts.filter((a) => ALIVE.has(a.status)); return left.length || goal.held ? { alive: left.length } : hold(c, "every attempt failed"); };
const failAttempt = (c, { gate, reason }) => { c.write({ kind: "attempt_fail", attempt: c.attempt.id, gate, body: gate + " gate: " + reason }); return { ok: false, gate, ...settle(c) }; };
function bounce(c, v) {
  const { id, terminal } = c.attempt, w = c.w;
  if (!terminal || !w.terms.has(terminal)) return null;
  if (!w.chance(0.9)) { w.fault("send_failed"); return null; }
  c.write({ kind: "attempt_bounce", attempt: id, gate: v.gate, evidence: { cmd: "loomr kernel", exit: 1, head: v.head ?? null, summary: v.gate + " gate refused " + v.branch }, body: v.gate + " gate: " + v.reason });
  w.terms.get(terminal).status = "working";
  return terminal;
}
const reject = (c, v) => { const to = BOUNCE_GATES.has(v.gate) && c.attempt.bounces < 1 ? bounce(c, v) : null; return to ? { ok: false, gate: v.gate, bounced: to } : failAttempt(c, v); };
const threadOf = (c) => view(c.w).threads.find((x) => x.thread === c.t.thread);
const writeProof = (c, proof) => c.write({ kind: "proof", attempt: c.attempt.id, proof, evidence: { cmd: "loomr kernel", exit: 0, head: proof.head, summary: proof.tier + " tier" }, body: "kernel proof for " + proof.branch });
const restoreHead = (c, proof) => { if (!L.sameHead(threadOf(c).evidence_head, proof.head)) writeProof(c, proof); };
function cancelSiblings(c) {
  const out = [];
  for (const a of view(c.w).autoState.threads.get(c.t.thread).attempts.filter((x) => ALIVE.has(x.status) && x.id !== c.attempt.id)) { if (a.terminal) c.w.terms.delete(a.terminal); c.write({ kind: "attempt_cancel", attempt: a.id, body: c.attempt.id + " won" }); out.push(a.id); }
  return out;
}
// cli/reconciler.js confirm: cancel, restore the head, then verify (unless the thread is verified) and auto_ship_ok in one append, then retire the winner.
function confirm(c, proof, cmd) {
  const cancelled = cancelSiblings(c);
  restoreHead(c, proof);
  c.writeAll([...(threadOf(c).verified ? [] : [{ kind: "verify", thread: null, evidence: { cmd, exit: 0, head: proof.head, summary: "auto-shipped " + c.t.thread } }]), { kind: "auto_ship_ok", attempt: c.attempt.id, body: "shipped " + proof.branch }]);
  if (c.attempt.terminal) c.w.terms.delete(c.attempt.terminal);
  return { ok: true, cancelled };
}
const red = (c, reason) => { c.write({ kind: "auto_ship_fail", attempt: c.attempt.id, body: reason }); return { ok: false, ...hold(c, reason) }; };
function judge(c, branch) {
  const w = c.w;
  if (w.chance(0.25)) { w.fault("gate_refused"); return { ok: false, gate: w.pick(["owns", "check", "policy", "manifold", "git", "decision", "rebase"]), reason: "refused", branch, head: c.attempt.evidence?.head ?? null }; }
  return { ok: true, proof: { branch, head: c.attempt.evidence?.head ?? w.sha(), tier: c.goal.tier, changedFiles: ["src/" + c.t.thread + "/a.js"] } };
}
const STEPS = {
  reap_dead_attempt(c) {
    if (view(c.w).autoState.threads.get(c.t.thread).attempts.find((a) => a.id === c.attempt.id)?.status !== "running") throw new Moved();
    c.write({ kind: "attempt_fail", attempt: c.attempt.id, body: "terminal " + c.attempt.terminal + " ended without passing evidence" });
    return settle(c);
  },
  hold_exhausted: (c) => settle(c),
  hold: (c, { reason }) => hold(c, reason),
  ship(c, { proof }) {
    const w = c.w;
    if (w.chance(0.03)) { w.fault("git_sync_failed"); return failAttempt(c, { gate: "git", reason: "sync failed" }); }
    if (c.attempt.evidence && !L.sameHead(c.attempt.evidence.head, proof.head)) return { rejudged: true, ...STEPS.verify_proof(c) }; // the branch moved since the proof
    if (w.chance(0.08)) { w.fault("main_moved"); const v = { ok: false, gate: w.pick(["rebase", "check", "owns"]), reason: "main moved", branch: proof.branch, head: proof.head }; return v.gate === "rebase" ? reject(c, v) : failAttempt(c, v); }
    restoreHead(c, proof);
    if (w.chance(0.12)) { w.fault("ship_red"); return red(c, "ship of " + proof.branch + " is RED"); }
    if (!c.contract.probe) return confirm(c, proof, c.contract.deliver);
    c.write({ kind: "auto_delivered", attempt: c.attempt.id, evidence: { cmd: c.contract.deliver, exit: 0, head: proof.head, summary: null }, body: "delivered " + proof.branch });
    return { ok: true, delivered: true };
  },
  probe(c, { proof }) { if (c.w.chance(0.15)) { c.w.fault("probe_red"); return red(c, "probe of " + proof.branch + " is RED"); } return confirm(c, proof, c.contract.probe ?? c.contract.deliver); },
  verify_proof(c) {
    const branch = c.attempt.branch, v = !branch ? { ok: false, gate: "git", reason: "the attempt names no branch" } : judge(c, branch);
    if (!v.ok) return reject(c, v);
    writeProof(c, v.proof);
    return { ok: true, cancelled: cancelSiblings(c) };
  },
  launch(c, { models }) {
    const w = c.w, launched = [];
    for (const [i, m] of models.entries()) {
      const id = "a" + (c.goal.attempts.length + 1 + i), now = view(w), t = now.threads.find((x) => x.thread === c.t.thread), g = now.autoState.threads.get(c.t.thread);
      if (t.retired || t.blocked_kind || g.held || now.autoState.repos.get(c.t.repo)?.paused || g.attempts.length !== c.goal.attempts.length + i) { if (launched.length) break; throw new Moved(); }
      if (w.chance(0.1)) { w.fault("launch_failed"); c.write({ kind: "attempt_fail", attempt: id, body: m.agent + " did not start" }); continue; }
      const term = newTerm(w); // the terminal exists before its dispatch is written: launchFn runs inside the write
      c.write({ kind: "dispatch", role: LEAD, attempt: id, branch: "wt/" + c.t.thread + "-" + id, assignee: { worker: m.agent, terminal: term, runtime: "hc" }, body: null });
      launched.push(id);
    }
    return { launched, ...(launched.length ? {} : settle(c)) };
  },
  stale_approval(c, { proof, reason }) {
    const t = threadOf(c);
    if (t.blocked_kind || t.approval?.head === proof.head) throw new Moved();
    c.write({ kind: "blocked", role: LEAD, blocked_kind: "awaiting_approval", blocked_head: proof.head, options: OPTIONS, body: reason });
    return hold(c, reason);
  },
  park_l2(c) {
    const g = view(c.w).autoState.threads.get(c.t.thread);
    if (!(g.tier === "L2" && g.attempts.every((a) => a.retired))) throw new Moved();
    c.write({ kind: "blocked", role: LEAD, blocked_kind: "awaiting_approval", options: OPTIONS, body: "L2 goal, ready to start" });
    return {};
  },
};

// --- oracles -------------------------------------------------------------------------------------------------------------
// An independent reading of the approval rule over raw events (cli/ledger.js), not the fold.
function approvalOracle(events, thread) {
  let q = null, approved = null, asked = false;
  for (const e of events) {
    if (e.thread !== thread || e.role === "system") continue;
    if (e.kind === "blocked") { q = { id: e.id, head: e.blocked_head ?? null, approval: e.blocked_kind === "awaiting_approval" }; approved = null; if (q.approval) asked = true; continue; }
    if (!q) continue;
    const retire = e.kind === "withdraw" || e.kind === "supersede", humanAnswer = (e.kind === "reply" || e.kind === "decision") && e.role === "human";
    if (q.approval) { if (retire || humanAnswer) { if (e.kind === "reply" && humanAnswer && e.approval_of === q.id && (e.approved_head ?? null) === q.head && !L.refusesApproval(e.body)) approved = q.head; q = null; } }
    else if (["reply", "decision", "dispatch", "withdraw", "supersede"].includes(e.kind)) q = null;
  }
  return { asked, approved };
}
// An independent count of the Lead's rework rounds over raw events (the rule in core/ratchet.js), told apart by who wrote the
// event: the reconciler writes as loomr-auto under the Lead's role, so only the Lead's own reply, decision or dispatch is a round.
function reworkOracle(events, thread) {
  let rounds = 0, submitted = false, repo = null, head = null;
  for (const e of events) {
    if (e.kind === "verify") { if ((e.thread ?? thread) === thread && e.evidence?.exit === 0 && repo !== null && e.repo === repo && L.sameHead(e.evidence.head, head)) [rounds, submitted] = [0, false]; continue; }
    if (e.thread !== thread) continue;
    repo ??= e.repo;
    if (e.rethink || (e.role === "human" && (e.kind === "reply" || e.kind === "decision"))) [rounds, submitted] = [0, false];
    else if (e.kind === "evidence" && e.role === "worker") { submitted = true; head = e.evidence?.head || head; }
    else if (submitted && e.author === "lead" && ["reply", "decision", "dispatch"].includes(e.kind)) { rounds++; submitted = false; }
  }
  return rounds;
}
const aliveGoals = (v, repo, movableOnly) => {
  const byId = new Map(v.threads.map((t) => [t.thread, t])), stop = RC.stopReason(repo, v.threads, v.autoState);
  return [...v.autoState.threads.values()].filter((g) => { const t = byId.get(g.thread); return g.repo === repo && g.tier !== "L2" && !t.retired && g.attempts.some((a) => ALIVE.has(a.status)) && (!movableOnly || (!RC.confirmed(t, g) && !g.held && !stop)); }).length;
};
function checkPlan(w, repo, step, v) {
  if (step.action === "launch" && aliveGoals(v, repo, true) >= WIP) viol(w, "launch_over_wip", step.thread);
  if (step.action === "ship") {
    const proofs = w.events.filter((e) => e.kind === "proof" && e.thread === step.thread && e.attempt === step.attempt);
    if (!proofs.length || proofs.at(-1).proof.head !== step.proof.head) viol(w, "ship_without_matching_proof", step.thread);
    const ap = approvalOracle(w.events, step.thread);
    if (ap.asked && ap.approved !== step.proof.head) viol(w, "ship_without_approval_of_this_head", step.thread + " approved=" + ap.approved + " proof=" + step.proof.head);
  }
}
function checkState(w) {
  const v = view(w);
  if (JSON.stringify(v.threads) !== JSON.stringify(L.foldThreads(w.events.slice()))) viol(w, "fold_threads_not_a_function_of_the_log");
  const a1 = RC.foldAutoState(w.events), a2 = RC.foldAutoState(w.events.slice());
  if (JSON.stringify([...a1.threads]) !== JSON.stringify([...a2.threads]) || JSON.stringify([...a1.repos]) !== JSON.stringify([...a2.repos])) viol(w, "fold_auto_not_a_function_of_the_log");
  // The parser under duplicate lines, blank and garbage lines and a torn tail: the log it returns is the log that was written.
  const lines = w.events.map((e) => JSON.stringify(e)), noisy = [];
  for (const l of lines) {
    noisy.push(l);
    if (w.chance(0.1)) { noisy.push(l); w.fault("duplicate_line"); }
    if (w.chance(0.03)) { noisy.push(w.chance(0.5) ? "" : "{not json"); w.fault("garbage_line"); }
  }
  const torn = lines.length && w.chance(0.5);
  if (torn) w.fault("torn_tail");
  const text = noisy.join("\n") + "\n" + (torn ? lines.at(-1).slice(0, 1 + Math.floor(w.rnd() * (lines.at(-1).length - 1))) : "");
  if (JSON.stringify(L.parseEvents(text)) !== JSON.stringify(w.events)) viol(w, "parse_differs_under_duplicates_or_torn_tail");
  const byId = new Map(v.threads.map((t) => [t.thread, t]));
  for (const g of v.autoState.threads.values()) {
    const e = RC.energyOf(byId.get(g.thread), g, CONTRACT[g.repo]);
    if (![0, 1, 2, 3, 4].includes(e)) viol(w, "energy_out_of_range", g.thread + "=" + e);
    const rw = RT.reworkRoundsOf(w.events, g.thread);
    if (rw.rounds > RT.REWORK_LIMIT) viol(w, "rework_rounds_over_limit", g.thread + "=" + rw.rounds);
    const lead = reworkOracle(w.events, g.thread);
    if (rw.rounds !== lead) viol(w, "rework_rounds_not_the_leads", g.thread + " breaker=" + rw.rounds + " lead=" + lead);
  }
}

function reconcilerTick(w, { faults = true, repo = w.pick(REPOS) } = {}) {
  const outage = faults && w.chance(0.05);
  if (outage) w.fault("runtime_outage");
  const v = view(w), step = RC.planReconcile({ threads: v.threads, autoState: v.autoState, liveTerminals: outage ? null : new Set(w.terms.keys()), wipLimit: WIP, repo, config: CONFIG });
  w.plans++; bump(w.stat.plan, step.action);
  checkPlan(w, repo, step, v);
  if (step.action === "noop") return step;
  const t = v.threads.find((x) => x.thread === step.thread), goal = v.autoState.threads.get(step.thread), attempt = goal.attempts.find((a) => a.id === step.attempt);
  const c = { w, repo, t, goal, attempt, contract: CONTRACT[repo] };
  c.writeAll = (list) => { if (faults && w.chance(w.pcrash)) { w.fault("crash"); w.stat.crashes++; throw new Crash(); } return appendAll(w, list.map((fields) => ({ author: "loomr-auto", role: "system", terminal: null, thread: t.thread, repo: t.repo, ...fields }))); };
  c.write = (fields) => c.writeAll([fields])[0];
  if (!STEPS[step.action]) { viol(w, "planner_step_the_model_does_not_know", step.action); return step; }
  try { return { ...step, ...(STEPS[step.action](c, step) ?? {}) }; }
  catch (e) { if (e instanceof Crash) return { ...step, crashed: true }; if (e instanceof Moved) return { action: "noop", reason: "moved" }; throw e; }
}
function drain(w) { // the reconciler alone, with no crash and no outage: it must come to rest
  for (let n = 0; ; n++) {
    let acted = false;
    for (const repo of REPOS) if (reconcilerTick(w, { faults: false, repo }).action !== "noop") acted = true;
    if (!acted) return n;
    if (n > 400) { viol(w, "livelock_in_drain"); return n; }
  }
}
// Why each goal stands where it ends. A name in capitals is an end the system cannot explain: each one is a violation.
function classify(w) {
  const v = view(w), byId = new Map(v.threads.map((t) => [t.thread, t])), out = {}, list = [];
  const conf = (id) => RC.confirmed(byId.get(id), v.autoState.threads.get(id));
  for (const g of v.autoState.threads.values()) {
    const t = byId.get(g.thread), alive = g.attempts.filter((a) => ALIVE.has(a.status)), stop = RC.stopReason(g.repo, v.threads, v.autoState);
    let why;
    if (t.retired) why = "retired";
    else if (RC.confirmed(t, g)) why = g.attempts.some((a) => a.status === "shipped") ? "done" : g.tier === "L2" ? "done_by_hand" : "DONE_WITHOUT_AUTO_SHIP_OK";
    else if (g.held) why = "held";
    else if (stop) why = "repo_stopped:" + stop.split(/[:\s]/)[0];
    else if (g.tier === "L2" && (alive.length || g.parked)) why = alive.length ? "l2_by_hand" : "l2_parked";
    else if (alive.some((a) => a.status !== "running")) why = "STALL:" + alive.find((a) => a.status !== "running").status + "_and_noop";
    else if (alive.some((a) => a.terminal && w.terms.has(a.terminal))) why = "waits_for_worker";
    else if (alive.some((a) => !a.terminal)) why = "ORPHAN:running_without_terminal";
    else if (alive.length) why = "STALL:dead_terminal_not_reaped";
    else if (g.attempts.some((a) => !a.retired)) why = "STALL:exhausted_not_held";
    else if (t.blocked_kind) why = "blocked";
    else if (t.shell) why = "shell";
    else if (!(t.needs ?? []).every(conf)) why = (t.needs ?? []).some((id) => byId.get(id)?.retired) ? "NEEDS_A_RETIRED_THREAD" : "needs_unmet";
    else why = aliveGoals(v, g.repo, true) >= WIP ? "wip_saturated" : "STALL:not_launched";
    bump(out, why); list.push(g.thread + ":" + why);
    if (/^[A-Z]/.test(why)) viol(w, why, g.thread);
  }
  return { out, list };
}

function runOne(seed, steps = STEPS_N, pcrash = PCRASH) {
  const w = newWorld(seed, pcrash);
  leadNewGoal(w); leadNewGoal(w);
  for (let i = 0; i < steps; i++) {
    const r = w.rnd();
    if (r < 0.36) reconcilerTick(w);
    else if (r < 0.64) workerAct(w);
    else if (r < 0.76) humanAct(w);
    else if (r < 0.87) leadAct(w);
    else if (r < 0.94) { const ids = [...w.terms.keys()]; if (ids.length) { w.terms.delete(w.pick(ids)); w.fault("terminal_killed"); } }
    else watchdogTick(w);
    w.steps++;
    if ((i & 7) === 7) checkState(w);
  }
  const drained = drain(w);
  checkState(w);
  const cls = classify(w);
  return { seed, hash: fnv(JSON.stringify(w.events)), events: w.events.length, steps: w.steps + drained, drained, cls, w };
}

const trace = (w) => w.events.map((e) => [e.id, e.kind.padEnd(15), (e.thread ?? "-").padEnd(3), e.repo.padEnd(5), e.role.padEnd(12), e.attempt ?? "", e.gate ?? "", e.terminal ?? e.assignee?.terminal ?? "", e.evidence?.head?.slice(0, 7) ?? "", e.blocked_kind ?? "", e.rethink ? "rethink" : "", String(e.body ?? "").slice(0, 40)].join(" ").replace(/\s+$/, ""));
// The report a failure prints: every violated invariant with its count and smallest seed, then that seed's rerun and its log.
function report(s) {
  const kinds = Object.entries(s.viol).sort((a, b) => a[0].localeCompare(b[0]));
  const worst = kinds.map(([k]) => s.witness[k]).sort((a, b) => a.events - b.events)[0];
  return ["DST: " + kinds.length + " invariant(s) broken over seeds " + SEED0 + ".." + (SEED0 + ROUNDS - 1) + " x " + STEPS_N + " steps",
    ...kinds.map(([k, n]) => "  " + k + " x" + n + ": smallest seed " + s.witness[k].seed + " (" + s.witness[k].events + " events) " + s.witness[k].detail),
    "rerun: " + RERUN(worst.seed),
    "seed " + worst.seed + " ends " + JSON.stringify(worst.cls) + ", log:",
    ...worst.trace.slice(0, 60), ...(worst.trace.length > 60 ? ["... " + (worst.trace.length - 60) + " more events"] : [])].join("\n");
}

function sweep() {
  const s = { runs: 0, steps: 0, events: 0, plans: 0, faults: 0, crashes: 0, refusals: 0, viol: {}, witness: {}, cls: {}, plan: {}, wd: {}, fault: {}, hashes: [] };
  const t0 = performance.now();
  for (let i = 0; i < ROUNDS; i++) {
    const r = runOne(SEED0 + i), w = r.w;
    s.hashes.push(r.hash); s.runs++; s.steps += r.steps; s.events += r.events; s.plans += w.plans; s.faults += w.faults; s.crashes += w.stat.crashes; s.refusals += w.stat.refusals;
    for (const x of w.viol) {
      bump(s.viol, x.kind);
      const f = s.witness[x.kind];
      if (!f || r.events < f.events) s.witness[x.kind] = { seed: r.seed, events: r.events, detail: x.detail, cls: r.cls.list, trace: trace(w) };
    }
    for (const [k, n] of Object.entries(r.cls.out)) bump(s.cls, k, n);
    for (const [k, n] of Object.entries(w.stat.plan)) bump(s.plan, k, n);
    for (const [k, n] of Object.entries(w.stat.wd)) bump(s.wd, k, n);
    for (const [k, n] of Object.entries(w.stat.fault)) bump(s.fault, k, n);
  }
  s.ms = Math.round(performance.now() - t0);
  return s;
}
let SWEEP = null;
const swept = () => (SWEEP ??= sweep());

test("DST: " + ROUNDS + " seeded rounds x " + STEPS_N + " steps keep every invariant, and every goal ends for a reason", () => {
  const s = swept();
  console.log("dst " + JSON.stringify({ seeds: SEED0 + ".." + (SEED0 + ROUNDS - 1), steps: s.steps, events: s.events, plans: s.plans, faults: s.faults, crashes: s.crashes, ms: s.ms, faults_per_s: Math.round(s.faults / s.ms * 1000) }));
  if (Object.keys(s.viol).length) throw new Error(report(s));
  // The three W0 regressions by name: confirm's crash window, a need withdrawn under a goal, the reconciler's relaunch counted as rework.
  expect([s.cls.DONE_WITHOUT_AUTO_SHIP_OK ?? 0, s.cls.NEEDS_A_RETIRED_THREAD ?? 0, s.viol.rework_rounds_over_limit ?? 0]).toEqual([0, 0, 0]);
  if (ROUNDS < 2000) return; // a short rerun of one seed need not reach every path
  // An empty sweep proves nothing: the default seeds reach every planner step, every fault and every watchdog verdict.
  for (const k of ["noop", "launch", "verify_proof", "ship", "probe", "reap_dead_attempt", "hold_exhausted", "hold", "stale_approval", "park_l2"]) expect([k, (s.plan[k] ?? 0) > 0]).toEqual([k, true]);
  for (const k of ["crash", "terminal_killed", "runtime_outage", "duplicate_line", "garbage_line", "torn_tail", "silent_worker", "answer_to_another_question", "withdrawn_need", "send_failed", "kick_failed", "launch_failed", "git_sync_failed", "gate_refused", "ship_red", "probe_red", "main_moved"]) expect([k, (s.fault[k] ?? 0) > 0]).toEqual([k, true]);
  for (const k of ["HEALTHY_DISARM", "WAIT", "KICK_ONCE", "ESCALATE"]) expect([k, (s.wd[k] ?? 0) > 0]).toEqual([k, true]);
  for (const k of ["done", "done_by_hand", "held", "retired", "waits_for_worker", "l2_parked"]) expect([k, (s.cls[k] ?? 0) > 0]).toEqual([k, true]);
  expect(s.refusals).toBeGreaterThan(0);
}, BUDGET_MS);

test("DST: the same seed writes the same log, " + REPLAY + " seeds replayed in reverse order", () => {
  const s = swept(), differ = [];
  for (let i = REPLAY - 1; i >= 0; i--) { const r = runOne(SEED0 + i); if (r.hash !== s.hashes[i]) differ.push(SEED0 + i); }
  if (differ.length) throw new Error("DST: nondeterministic seeds " + differ.join(", ") + "; rerun: " + RERUN(differ[0]));
  expect(differ).toEqual([]);
}, BUDGET_MS);

// The oracles bite: each W0 gap, written by hand as the log it used to leave, is caught.
function world(inputs) {
  const w = newWorld(0, 0);
  for (const x of inputs) append(w, { repo: "alpha", author: "lead", role: LEAD, ...x });
  return w;
}
const intent = (thread, extra = {}) => ({ thread, kind: "intent", title: "goal " + thread, body: "do " + thread, tier: "L0", owns: ["src/**"], ...extra });
const kinds = (w) => w.viol.map((x) => x.kind);

const HEAD = "94010cf0000000000000000000000000000000000";
const delivered = [intent("t1"), { thread: "t1", kind: "dispatch", attempt: "a1", branch: "wt/t1-a1", assignee: { worker: "claude", terminal: null }, body: null },
  { thread: "t1", author: "claude", role: "worker", kind: "evidence", attempt: "a1", body: "done", evidence: { cmd: "check", exit: 0, head: HEAD, summary: "ok" } }];
const verify = { thread: null, author: "human", role: "human", kind: "verify", evidence: { cmd: "deliver", exit: 0, head: HEAD, summary: "by hand" } };

test("DST oracles: a goal confirmed with no auto_ship_ok ends DONE_WITHOUT_AUTO_SHIP_OK; confirm's old crash window is not confirmed, and the next ticks end it", () => {
  const byHand = world([...delivered, verify]);
  expect([classify(byHand).list, kinds(byHand)]).toEqual([["t1:DONE_WITHOUT_AUTO_SHIP_OK"], ["DONE_WITHOUT_AUTO_SHIP_OK"]]);
  // The log a crash between confirm's verify and its auto_ship_ok used to leave: proven at the head the verify names.
  const proof = { thread: "t1", author: "loomr-auto", role: "system", kind: "proof", attempt: "a1", proof: { branch: "wt/t1-a1", head: HEAD, tier: "L0", changedFiles: ["src/a.js"] }, evidence: { cmd: "loomr kernel", exit: 0, head: HEAD, summary: "L0 tier" }, body: "proof" };
  const torn = world([...delivered, proof, { ...verify, author: "loomr-auto", role: "system" }]);
  expect(classify(torn).list).toEqual(["t1:STALL:proven_and_noop"]);
  const healed = world([...delivered, proof, { ...verify, author: "loomr-auto", role: "system" }]);
  drain(healed);
  expect(kinds((classify(healed), healed))).toEqual([]);
});

test("DST oracles: a goal whose need was withdrawn reads NEEDS_A_RETIRED_THREAD until the planner holds it", () => {
  const w = world([intent("t1"), intent("t2", { needs: ["t1"] }), { thread: "t1", kind: "withdraw", body: "no longer needed" }]);
  expect(classify(w).list).toEqual(["t1:retired", "t2:NEEDS_A_RETIRED_THREAD"]);
  const after = world([intent("t1"), intent("t2", { needs: ["t1"] }), { thread: "t1", kind: "withdraw", body: "no longer needed" }]);
  drain(after);
  expect([classify(after).list, kinds(after)]).toEqual([["t1:retired", "t2:held"], []]);
});

test("DST oracles: a fourth round of the Lead's rework is caught, and the reconciler's relaunch is no round", () => {
  const evidence = (n) => ({ thread: "t1", author: "claude", role: "worker", kind: "evidence", terminal: "w1", body: "done", evidence: { cmd: "check", exit: 0, head: String(n).repeat(7), summary: "ok" } });
  const relaunch = (n, attempt) => ({ thread: "t1", kind: "dispatch", ...(attempt ? { author: "loomr-auto", attempt: "a" + n, branch: "wt/t1-a" + n } : {}), assignee: { worker: "claude", terminal: "w1", runtime: "hc" }, body: null });
  const rounds = (attempt) => [intent("t1"), ...[1, 2, 3, 4].flatMap((n) => [evidence(n), relaunch(n, attempt)])];
  const lead = world(rounds(false)), auto = world(rounds(true));
  checkState(lead); checkState(auto);
  expect([kinds(lead), kinds(auto)]).toEqual([["rework_rounds_over_limit"], []]);
});
