export const WORKSPACE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const isValidWorkspaceSlug = (s) => typeof s === "string" && WORKSPACE_SLUG_RE.test(s);

export const MAX_PENDING_NEW_REPOS = 3;
export const EXPIRE_MS = 72 * 3600e3;
export const ANOMALY_WINDOW_MS = 3600e3;
export const BURST = 5;
export const HIBERNATE_IDLE_MS = 2 * 3600e3;
export const BLAST = { create_repo: Infinity, wake_dormant_lead: 1 };
export const BLAST_LOW = 1;
export const TRUST_MIN_N = 5, TRUST_MIN_MEAN = 0.9;
export const PHASE = { S0: "GASEOUS", S1: "SUPERCOOLED", S2: "APPROVED", S4: "ACTIVE", S5: "DORMANT", SX: "REJECTED|EXPIRED" };

const ms = (ts) => Date.parse(ts);
const lapsed = (ts, at) => ms(at) - ms(ts) >= EXPIRE_MS;

export function knownRepos(events, roster = []) {
  const botThreads = new Set(), out = new Set(roster);
  for (const e of events ?? []) {
    if (e.kind === "intent" && e.role === "bot") botThreads.add(e.thread);
    else if (e.role !== "bot" && e.repo && !botThreads.has(e.thread)) out.add(e.repo);
  }
  return [...out];
}

export function foldWorkspaces(events, { knownRepos = [], liveOrchs = [], now }) {
  const known = new Set(knownRepos), live = new Set(liveOrchs), slugs = new Map(), byProposal = new Map(), byThread = new Map();
  const entry = (slug) => slugs.get(slug) ?? slugs.set(slug, { slug, state: "S0", why: null, bot: null, thread: null, proposal: null, proposed_at: null, confirmed: null, hold: null, ready: null, wakes: [] }).get(slug);
  for (const e of events ?? []) {
    if (e.kind === "intent" && e.role === "bot") {
      if (e.workspace?.op === "create") {
        const w = entry(e.repo), pending = (w.state === "S1" && !lapsed(w.proposed_at, e.ts)) || w.state === "S2" || w.ready;
        if (!pending) Object.assign(w, { state: "S1", why: null, bot: e.author, thread: e.thread, proposal: e.id, proposed_at: e.ts, confirmed: null, hold: null });
        byProposal.set(e.id, { w, r: null });
        byThread.set(e.thread, { w, r: null, id: e.id });
      } else {
        const w = entry(e.repo), r = { thread: e.thread, proposal: e.id, bot: e.author, ts: e.ts, verdict: null, hold: null, done: false, expired: false };
        w.wakes.push(r);
        byProposal.set(e.id, { w, r });
        byThread.set(e.thread, { w, r, id: e.id });
      }
      continue;
    }
    const of = e.workspace?.of, p = of ? byProposal.get(of) : e.thread ? byThread.get(e.thread) : null;
    if (!p) continue;
    const { w, r } = p;
    if (e.kind === "reply" && e.role === "human" && e.workspace?.verdict) {
      const v = { verdict: e.workspace.verdict, by: e.author, ts: e.ts, event: e.id };
      if (r) {
        if (r.done || r.verdict?.verdict === "decline" || lapsed(r.ts, e.ts)) continue;
        r.verdict = v;
        if (v.verdict === "confirm") r.hold = null;
        continue;
      }
      if (w.proposal !== of || w.ready) continue;
      if (w.state === "S1" && !lapsed(w.proposed_at, e.ts)) Object.assign(w, v.verdict === "confirm" ? { state: "S2", confirmed: v } : { state: "SX", why: "REJECTED" });
      else if (w.state === "S2") { if (v.verdict === "confirm") w.hold = null; else Object.assign(w, { state: "SX", why: "REJECTED", hold: null }); }
    } else if (e.role === "system" && (e.kind === "workspace_hold" || e.kind === "workspace_ready")) {
      const hold = e.kind === "workspace_hold" ? { reason: e.body, ts: e.ts, event: e.id } : null;
      if (r) { if (hold) r.hold = hold; else Object.assign(r, { done: true, hold: null }); }
      else if (w.proposal === of && w.state === "S2") { if (hold) w.hold = hold; else Object.assign(w, { ready: { ts: e.ts, dir: e.workspace.dir ?? null, event: e.id }, hold: null }); }
    } else if (e.kind === "withdraw" || e.kind === "supersede" || e.kind === "dispatch") {
      if (r) r.done = true;
      else if (e.kind !== "dispatch" && w.thread === e.thread && !w.ready && (w.state === "S1" || w.state === "S2")) Object.assign(w, { state: "SX", why: "REJECTED", hold: null });
    }
  }
  for (const w of slugs.values()) {
    if (w.state === "S1" && lapsed(w.proposed_at, now)) Object.assign(w, { state: "SX", why: "EXPIRED" });
    if (w.ready || (w.state === "S0" && known.has(w.slug))) w.state = live.has(w.slug) ? "S4" : "S5";
    for (const r of w.wakes) r.expired = !r.done && lapsed(r.ts, now);
  }
  return slugs;
}

export function askOf(workspaces, thread) {
  for (const w of workspaces.values()) {
    if (w.thread === thread && w.proposal && (w.state === "S1" || (w.state === "S2" && w.hold)))
      return { op: "create", slug: w.slug, bot: w.bot, proposal: w.proposal, state: w.state, hold: w.hold?.reason ?? null, expires_at: w.state === "S1" ? new Date(ms(w.proposed_at) + EXPIRE_MS).toISOString() : null, key: w.proposal + "|" + (w.hold?.event ?? "") };
    const r = w.wakes.find((x) => x.thread === thread && x.hold && !x.done && !x.expired && x.verdict?.verdict !== "decline");
    if (r) return { op: "wake", slug: w.slug, bot: r.bot, proposal: r.proposal, state: w.state, hold: r.hold.reason, expires_at: new Date(ms(r.ts) + EXPIRE_MS).toISOString(), key: r.proposal + "|" + r.hold.event };
  }
  return null;
}

export const pendingCount = (workspaces, bot) => [...workspaces.values()].filter((w) => w.state === "S1" && w.bot === bot).length;

export function admitNewWorkspace({ slug, bot, allowNew, workspaces, knownRepos = [] }) {
  if (!allowNew) return { error: "SCOPE_DENIED", message: "repo " + slug + " is outside this bot's scope" };
  if (!isValidWorkspaceSlug(slug)) return { error: "INVALID_ARGS", message: "a new workspace's repo must match " + WORKSPACE_SLUG_RE.source, field: "repo" };
  const w = workspaces.get(slug);
  if (new Set(knownRepos).has(slug) || (w && (w.ready || w.state === "S4" || w.state === "S5"))) return { error: "SCOPE_DENIED", message: "repo " + slug + " exists and is outside this bot's scope" };
  if (w && (w.state === "S1" || w.state === "S2")) return w.bot === bot ? { op: "attach" } : { error: "SCOPE_DENIED", message: "repo " + slug + " is pending for another proposer" };
  if (pendingCount(workspaces, bot) >= MAX_PENDING_NEW_REPOS) return { error: "SCOPE_DENIED", message: "quota: " + MAX_PENDING_NEW_REPOS + " new workspaces already wait on the human; ask them to confirm or decline those first" };
  return { op: "create" };
}

export function betaTrust(events, bot, { now }) {
  const mine = new Set();
  let alpha = 1, beta = 1, recent = 0, precursors = 0;
  const inWindow = (ts) => ms(now) - ms(ts) < ANOMALY_WINDOW_MS;
  for (const e of events ?? []) {
    if (e.kind === "intent" && e.role === "bot" && e.author === bot) {
      mine.add(e.id);
      if (inWindow(e.ts) && ++recent > BURST) precursors++;
    } else if (e.kind === "reply" && e.role === "human" && e.workspace?.verdict && mine.has(e.workspace.of)) {
      if (e.workspace.verdict === "confirm") alpha++;
      else { beta++; if (inWindow(e.ts)) precursors++; }
    }
  }
  return { alpha, beta, mean: alpha / (alpha + beta), n: alpha + beta - 2, anomaly: recent ? precursors / recent : precursors ? 1 : 0 };
}

export function shouldAutoWake({ trust, blast }) {
  if (!(blast <= BLAST_LOW) || !trust) return false;
  const { alpha, beta } = trust;
  if (!Number.isFinite(alpha) || !Number.isFinite(beta) || alpha <= 0 || beta < 0) return false;
  return alpha + beta - 2 >= TRUST_MIN_N && alpha / (alpha + beta) >= TRUST_MIN_MEAN && trust.anomaly === 0;
}

export function mayHibernate(lead, { now }) {
  if (!lead || lead.draft) return false;
  const idle = ms(now) - ms(lead.last_active);
  return Number.isFinite(idle) && idle >= HIBERNATE_IDLE_MS;
}

export function planWorkspaces({ workspaces, trustOf }) {
  const steps = [];
  for (const w of workspaces.values()) {
    if (w.state === "S2" && !w.hold && !w.ready) { steps.push({ action: "nucleate", slug: w.slug, thread: w.thread, proposal: w.proposal, bot: w.bot }); continue; }
    if (w.state !== "S5") continue;
    const r = w.wakes.find((x) => !x.done && !x.expired && x.verdict?.verdict !== "decline" && (x.verdict?.verdict === "confirm" || !x.hold));
    if (!r) continue;
    const go = r.verdict?.verdict === "confirm" || shouldAutoWake({ trust: trustOf(r.bot), blast: BLAST.wake_dormant_lead });
    steps.push({ action: go ? "wake" : "ask_wake", slug: w.slug, thread: r.thread, proposal: r.proposal, bot: r.bot, dir: w.ready?.dir ?? null });
  }
  return steps;
}
