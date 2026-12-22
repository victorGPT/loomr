import { awaitsObservation, drifted, observeBlocked, sameHead, terminalRuntime } from "./ledger.js";
import { oneLine } from "./view.js";

export const BREAKER = 2;
export const AUTO_DEFAULTS = { wip: 2, l0: [{ agent: "claude", model: "opus", effort: null }], l1: [{ agent: "claude", model: "opus", effort: null }, { agent: "agy", model: null, effort: null }] };
const ALIVE = new Set(["running", "candidate", "proven", "delivered"]);
const NEVER = () => false;
const has = (goal, status) => Boolean(goal?.attempts?.some((a) => a.status === status));
export const confirmed = (thread, goal) => !awaitsObservation(thread) && !drifted(thread) && (has(goal, "shipped") || (Boolean(thread?.verified) && !has(goal, "delivered") && !goal?.attempts?.some((a) => a.status === "proven" && sameHead(a.proof?.head, thread.verify?.head))));
export function energyOf(thread, autoEntry, contract) {
  if (confirmed(thread, autoEntry)) return 0;
  if (awaitsObservation(thread)) return 1;
  if (has(autoEntry, "delivered")) return contract && !contract.probe ? 0 : 1;
  return has(autoEntry, "proven") ? 2 : has(autoEntry, "candidate") ? 3 : 4;
}
export const aliveOf = (goal) => goal.attempts.filter((a) => ALIVE.has(a.status));
export const bare = (t) => String(t ?? "").replace(/^hc:/, "");
export const unstartedL2 = (goal) => goal?.tier === "L2" && goal.attempts.every((a) => a.retired);

export function foldAutoState(events) {
  const threads = new Map(), repos = new Map(), heads = new Map();
  const repoOf = (r) => { if (!repos.has(r)) repos.set(r, { paused: null, consecFailures: 0 }); return repos.get(r); };
  let seq = 0;
  for (const e of events) {
    seq++;
    if (e.kind === "auto_pause") repoOf(e.repo).paused = { reason: e.body, ts: e.ts };
    else if (e.kind === "auto_unpause") Object.assign(repoOf(e.repo), { paused: null, consecFailures: 0 });
    else if (e.kind === "auto_ship_fail") repoOf(e.repo).consecFailures++;
    else if (e.kind === "auto_ship_ok") repoOf(e.repo).consecFailures = 0;
    if (!e.thread) continue;
    if (e.kind === "intent") {
      if (e.tier) threads.set(e.thread, { thread: e.thread, repo: e.repo, title: e.title, tier: e.tier, owns: e.owns ?? null, intent: e, created: e.ts, seq, held: null, parked: false, attempts: [] });
      continue;
    }
    const goal = threads.get(e.thread);
    if (!goal) continue;
    if (e.evidence?.head && e.repo === goal.repo) heads.set(e.thread, e.evidence.head);
    const named = e.attempt && goal.attempts.find((a) => a.id === e.attempt);
    if (e.kind === "dispatch") {
      const t = e.assignee.terminal;
      for (const a of goal.attempts) if (t && a.terminal === t && ALIVE.has(a.status)) a.status = "cancelled";
      goal.attempts.push({ id: e.attempt ?? e.id, status: "running", branch: e.branch ?? null, worker: e.assignee.worker, terminal: t, runtime: t ? e.assignee.runtime ?? terminalRuntime(t) : null, worktree: e.assignee.worktree ?? null, started: e.ts, evidence: null, proof: null, reason: null, bounces: 0, bounce: null, retired: false, seq });
      goal.parked = false;
    } else if (e.kind === "evidence" && Number.isInteger(e.evidence?.exit)) {
      const a = e.attempt ? named : goal.attempts.findLast((x) => e.terminal && bare(x.terminal) === bare(e.terminal)) ?? goal.attempts.at(-1);
      if (!a || a.status === "cancelled" || a.status === "shipped") continue;
      if (a.status === "delivered" && !(a.reason && e.evidence.exit === 0 && !sameHead(e.evidence.head, a.proof.head))) continue;
      a.evidence = { head: e.evidence.head, cmd: e.evidence.cmd, exit: e.evidence.exit, ts: e.ts };
      if (e.evidence.exit === 0) { if (a.status !== "proven") Object.assign(a, { status: "candidate", reason: null, retired: false, seq }); }
      else if (ALIVE.has(a.status)) Object.assign(a, { status: "running", proof: null });
    } else if (e.kind === "attempt_fail") {
      const end = { status: e.gate ? "rejected" : "failed", gate: e.gate ?? null, reason: e.body, ...(e.usage ? { usage: e.usage } : {}), ...(e.checkpoint ? { checkpoint: e.checkpoint } : {}) };
      if (named) Object.assign(named, end); else goal.attempts.push({ id: e.attempt ?? e.id, branch: null, worker: null, terminal: null, runtime: null, worktree: null, evidence: null, proof: null, bounces: 0, bounce: null, retired: false, seq, ...end });
    } else if (e.kind === "attempt_bounce") {
      if (named && (named.status === "candidate" || named.status === "proven")) Object.assign(named, { status: "running", proof: null, bounces: named.bounces + 1, bounce: { gate: e.gate, reason: e.body, head: e.evidence?.head ?? null } });
    } else if (e.kind === "attempt_cancel") { if (named) Object.assign(named, { status: "cancelled", reason: e.body }); }
    else if (e.kind === "proof") { if (named && !(named.status === "delivered" && sameHead(named.proof.head, e.proof.head))) Object.assign(named, { status: "proven", proof: e.proof, seq, ...(e.usage ? { usage: e.usage } : {}) }); }
    else if (e.kind === "auto_delivered") { if (named?.status === "proven") Object.assign(named, { status: "delivered", reason: null }); }
    else if (e.kind === "auto_ship_fail") { if (named?.status === "delivered") named.reason = e.body; }
    else if (e.kind === "auto_ship_ok") { if (named) Object.assign(named, { status: "shipped", reason: null }); }
    else if (e.kind === "auto_hold") goal.held = { reason: e.body, ts: e.ts };
    else if (e.kind === "auto_resume") {
      Object.assign(goal, { held: null, parked: false });
      for (const a of goal.attempts) { if (a.status === "proven") Object.assign(a, { status: "candidate", proof: null }); if (!ALIVE.has(a.status)) a.retired = true; }
    } else if (e.kind === "observe_drift" && goal.tier !== "L2" && sameHead(e.head, heads.get(e.thread))) {
      const missed = goal.attempts.filter((a) => sameHead(a.proof?.head ?? a.evidence?.head, e.head) && a.status !== "drifted" && a.status !== "cancelled");
      for (const a of missed) Object.assign(a, { status: "drifted", reason: e.dead_end || e.summary });
      if (missed.length) for (const a of goal.attempts) if (!ALIVE.has(a.status)) a.retired = true;
    } else if (e.kind === "blocked" && !observeBlocked(e) && unstartedL2(goal)) goal.parked = true;
  }
  return { threads, repos };
}

const approvalReason = (head, approved) => approved ? "approval stale: branch head " + head.slice(0, 7) + " differs from approved snapshot " + approved.slice(0, 7) : "approval needed: no human approved branch head " + head.slice(0, 7);
export const resolvePortfolio = (config, tier) => config?.[tier.toLowerCase()] ?? AUTO_DEFAULTS[tier.toLowerCase()] ?? [];

export function stopReason(repo, threads, autoState) {
  const r = autoState.repos.get(repo), stuck = threads.find((t) => t.repo === repo && !t.retired && t.blocked_kind && (observeBlocked(t) || !unstartedL2(autoState.threads.get(t.thread))));
  return r?.paused ? "paused" + (r.paused.reason ? ": " + oneLine(r.paused.reason) : "")
    : r?.consecFailures >= BREAKER ? "circuit open: " + r.consecFailures + " ships failed in a row"
    : stuck ? "blocked: " + stuck.thread + " waits for an answer" : null;
}

export function movable({ threads, autoState, repo }) {
  const byId = new Map(threads.map((t) => [t.thread, t])), stops = new Map(), stop = (r) => { if (!stops.has(r)) stops.set(r, stopReason(r, threads, autoState)); return stops.get(r); };
  return [...autoState.threads.values()].filter((g) => { const t = byId.get(g.thread); return t && (!repo || g.repo === repo) && !t.retired && !confirmed(t, g) && !awaitsObservation(t) && !g.held && !stop(g.repo); })
    .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.seq - b.seq));
}
const provenOf = (goal) => goal.attempts.filter((a) => a.status === "proven").sort((a, b) => a.seq - b.seq)[0];

export function orthogonalBatch(provenItems, disjoint = NEVER) {
  const commutes = provenItems.map((a, i) => provenItems.map((b, j) => i < j && disjoint(a.changedFiles, b.changedFiles)));
  const ceiling = (ids) => {
    const groups = [];
    for (const j of ids) { const g = groups.find((members) => !members.some((i) => commutes[i][j])); if (g) g.push(j); else groups.push([j]); }
    return groups.length;
  };
  const solved = new Map();
  const largest = (ids) => {
    if (!ids.length) return ids;
    const key = ids.join();
    if (solved.has(key)) return solved.get(key);
    const [first, ...rest] = ids, taken = [first, ...largest(rest.filter((j) => commutes[first][j]))];
    const left = taken.length < ceiling(rest) ? largest(rest) : [], best = left.length > taken.length ? left : taken;
    solved.set(key, best);
    return best;
  };
  const picked = new Set(largest(provenItems.map((_, i) => i)));
  return { batch: provenItems.filter((_, i) => picked.has(i)), serial: provenItems.filter((_, i) => !picked.has(i)) };
}
export function orthogonalGoals(goals, repo, disjoint = NEVER) {
  const items = goals.filter((g) => g.repo === repo && g.tier !== "L2" && provenOf(g)).map((g) => ({ thread: g.thread, changedFiles: provenOf(g).proof.changedFiles }));
  const { batch, serial } = orthogonalBatch(items, (a, b) => disjoint(a, b, repo)), ids = (list) => list.map((x) => x.thread);
  return items.length ? { batch: ids(batch), serial: ids(serial) } : null;
}

export function planReconcile({ threads, autoState, liveTerminals, wipLimit = 2, repo = null, config, disjoint = NEVER }) {
  const byId = new Map(threads.map((t) => [t.thread, t])), live = liveTerminals === null ? null : liveTerminals instanceof Map ? liveTerminals : new Set(liveTerminals ?? []);
  const goals = movable({ threads, autoState, repo }), auto = goals.filter((g) => g.tier !== "L2");

  for (const g of auto) {
    const dead = live && g.attempts.find((a) => a.status === "running" && a.terminal && !live.has(a.terminal));
    if (dead) return { action: "reap_dead_attempt", thread: g.thread, attempt: dead.id };
    const round = g.attempts.filter((a) => !a.retired);
    if (round.length && !aliveOf(g).length) return { action: "hold_exhausted", thread: g.thread };
  }
  for (const g of auto) {
    const out = g.attempts.find((a) => a.status === "delivered");
    if (out) return { action: "probe", thread: g.thread, attempt: out.id, proof: out.proof };
  }
  for (const g of auto) {
    const won = provenOf(g);
    if (!won) continue;
    const t = byId.get(g.thread), approved = t?.approval?.head ?? null;
    if ((t?.approval_asked || t?.approval) && approved !== won.proof.head) return { action: "stale_approval", thread: g.thread, attempt: won.id, proof: won.proof, reason: approvalReason(won.proof.head, approved) };
    const split = orthogonalGoals(goals, g.repo, disjoint);
    return { action: "ship", thread: g.thread, attempt: won.id, proof: won.proof, ...(split.batch.length + split.serial.length > 1 ? { orthogonal_batch: split } : {}) };
  }
  for (const g of auto) {
    const next = g.attempts.filter((a) => a.status === "candidate").sort((a, b) => a.seq - b.seq)[0];
    if (next) return { action: "verify_proof", thread: g.thread, attempt: next.id };
  }
  const running = (r) => auto.filter((g) => g.repo === r && aliveOf(g).length).length;
  for (const g of goals) {
    const t = byId.get(g.thread);
    const orphan = Object.entries(t.needs_retired ?? {}).find(([id, successor]) => !successor && !confirmed(byId.get(id), autoState.threads.get(id)))?.[0];
    if (orphan && !g.attempts.some((a) => !a.retired)) return { action: "hold", thread: g.thread, reason: "needs retired thread " + orphan + " with no successor" };
    if (g.parked || t.blocked_kind || t.shell || g.attempts.some((a) => !a.retired) || running(g.repo) >= wipLimit || !(t.needs ?? []).every((id) => confirmed(byId.get(id), autoState.threads.get(id)))) continue;
    if (g.tier === "L2") return { action: "park_l2", thread: g.thread };
    const stuck = g.tier === "L0" && (t.dead_ends?.length > 0 || has(g, "failed") || has(g, "rejected"));
    if (live) return { action: "launch", thread: g.thread, models: resolvePortfolio(config, stuck ? "L1" : g.tier), ...(stuck ? { phase: "L0->L1" } : {}) };
  }
  const why = repo ? stopReason(repo, threads, autoState) : null;
  return { action: "noop", ...(why ? { reason: why } : live ? {} : { reason: "the runtime did not list its terminals" }) };
}

export const openGoals = (threads, autoState) => { const byId = new Map(threads.map((t) => [t.thread, t])); return [...autoState.threads.values()].filter((g) => { const t = byId.get(g.thread); return !t.retired && !confirmed(t, g); }); };
export function goalState(g, t, open, met) {
  const alive = aliveOf(g);
  return !open ? "verified" : g.held ? "held" : t.blocked_kind && !observeBlocked(t) && unstartedL2(g) ? "parked" : t.blocked_kind ? "blocked" : awaitsObservation(t) ? "observing" : ["delivered", "proven", "candidate", "running"].find((s) => alive.some((a) => a.status === s)) ?? (g.parked ? "parked" : t.needs.every(met) ? "ready" : "waiting");
}
