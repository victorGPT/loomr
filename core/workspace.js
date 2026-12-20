// The workspace phase, pure: how a bot's propose() of a repo no Lead runs in becomes a workspace, with no new verb. A proposal
// of a new slug is supercooled (S1): it lands in the log as an intent and nothing touches the disk or starts until a human
// confirms it (S2). The reconciler then nucleates it in four idempotent steps and writes workspace_ready; from there the slug is
// ACTIVE (S4) while a Lead runs in it and DORMANT (S5) while none does. A declined, withdrawn or expired proposal is SX. A plain
// proposal in a dormant repo is a wake request: the reconciler wakes its Lead when a human confirms it, or on its own when the
// bot's track record says so and the blast radius is low. Creating a repo has an infinite one: only a human ever confirms it.
// Everything here folds the log or answers from its arguments: the caller passes the time, the known repos and the live Leads.

// The alphabet a new workspace's name is held to: no "/", ".", space, "~" or anything outside [a-z0-9-], so join(root, slug)
// is always one fresh directory right under root. A path traversal cannot be spelled in it.
export const WORKSPACE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const isValidWorkspaceSlug = (s) => typeof s === "string" && WORKSPACE_SLUG_RE.test(s);

export const MAX_PENDING_NEW_REPOS = 3; // S1 slugs one bot may have waiting on the human at once
export const EXPIRE_MS = 72 * 3600e3; // an unconfirmed proposal, or a wake request nobody acted on, lapses after this
export const ANOMALY_WINDOW_MS = 3600e3; // the window betaTrust reads precursors of trouble in
export const BURST = 5; // proposals within the window beyond this many are a precursor each
export const HIBERNATE_IDLE_MS = 2 * 3600e3; // a Lead idle for less is never put to sleep
// Blast radius H of what the reconciler may do for a bot. Infinite: never without a human. LOW: on trust.
export const BLAST = { create_repo: Infinity, wake_dormant_lead: 1 };
export const BLAST_LOW = 1;
// A wake on trust alone: this many human rulings on the bot's proposals at least, this posterior mean, and no precursor.
export const TRUST_MIN_N = 5, TRUST_MIN_MEAN = 0.9;
export const PHASE = { S0: "GASEOUS", S1: "SUPERCOOLED", S2: "APPROVED", S4: "ACTIVE", S5: "DORMANT", SX: "REJECTED|EXPIRED" };

const ms = (ts) => Date.parse(ts);
const lapsed = (ts, at) => ms(at) - ms(ts) >= EXPIRE_MS;

// The repos the log knows apart from what bots proposed: every repo a human, a Lead, a worker or the system wrote in, outside
// the threads a bot opened, and every repo of the roster. A slug in it is never a new workspace.
export function knownRepos(events, roster = []) {
  const botThreads = new Set(), out = new Set(roster);
  for (const e of events ?? []) {
    if (e.kind === "intent" && e.role === "bot") botThreads.add(e.thread);
    else if (e.role !== "bot" && e.repo && !botThreads.has(e.thread)) out.add(e.repo);
  }
  return [...out];
}

// The log as workspaces: Map slug -> entry. An entry for every slug a create proposal named, and for every known repo a plain
// bot proposal named (its wakes). state: S0 | S1 | S2 | S4 | S5 | SX, why: REJECTED | EXPIRED with SX. proposal: the id of the
// create intent the entry stands on now, and ask: the question a human answers now (rev input), or null. hold: the reason the
// reconciler stopped at, until a human confirms again. wakes: [{thread, proposal, bot, ts, verdict, hold, done, expired}].
export function foldWorkspaces(events, { knownRepos = [], liveOrchs = [], now }) {
  const known = new Set(knownRepos), live = new Set(liveOrchs), slugs = new Map(), byProposal = new Map(), byThread = new Map();
  const entry = (slug) => slugs.get(slug) ?? slugs.set(slug, { slug, state: "S0", why: null, bot: null, thread: null, proposal: null, proposed_at: null, confirmed: null, hold: null, ready: null, wakes: [] }).get(slug);
  for (const e of events ?? []) {
    if (e.kind === "intent" && e.role === "bot") {
      if (e.workspace?.op === "create") {
        const w = entry(e.repo), pending = (w.state === "S1" && !lapsed(w.proposed_at, e.ts)) || w.state === "S2" || w.ready;
        // A second proposal of a slug that is pending or ready already starts nothing: the first one stands.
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
      // A ruling counts only on the proposal the slug stands on now, while it can still be ruled on.
      if (w.proposal !== of || w.ready) continue;
      if (w.state === "S1" && !lapsed(w.proposed_at, e.ts)) Object.assign(w, v.verdict === "confirm" ? { state: "S2", confirmed: v } : { state: "SX", why: "REJECTED" });
      else if (w.state === "S2") { if (v.verdict === "confirm") w.hold = null; else Object.assign(w, { state: "SX", why: "REJECTED", hold: null }); }
    } else if (e.role === "system" && (e.kind === "workspace_hold" || e.kind === "workspace_ready")) {
      const hold = e.kind === "workspace_hold" ? { reason: e.body, ts: e.ts, event: e.id } : null;
      if (r) { if (hold) r.hold = hold; else Object.assign(r, { done: true, hold: null }); }
      else if (w.proposal === of && w.state === "S2") { if (hold) w.hold = hold; else Object.assign(w, { ready: { ts: e.ts, dir: e.workspace.dir ?? null, event: e.id }, hold: null }); }
    } else if (e.kind === "withdraw" || e.kind === "supersede" || e.kind === "dispatch") {
      // The Lead took the proposal up, or retired it: a wake request is settled; a create proposal not yet ready is off.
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

// The question a human answers on a proposal's thread now, or null: what it is and what pins it (key: the caller hashes it into
// a rev, so a ruling on an older question, or on another proposal, is stale). op create: confirm creating the slug; op wake:
// confirm waking its Lead, asked once the reconciler held it.
export function askOf(workspaces, thread) {
  for (const w of workspaces.values()) {
    if (w.thread === thread && w.proposal && (w.state === "S1" || (w.state === "S2" && w.hold)))
      return { op: "create", slug: w.slug, bot: w.bot, proposal: w.proposal, state: w.state, hold: w.hold?.reason ?? null, expires_at: w.state === "S1" ? new Date(ms(w.proposed_at) + EXPIRE_MS).toISOString() : null, key: w.proposal + "|" + (w.hold?.event ?? "") };
    const r = w.wakes.find((x) => x.thread === thread && x.hold && !x.done && !x.expired && x.verdict?.verdict !== "decline");
    if (r) return { op: "wake", slug: w.slug, bot: r.bot, proposal: r.proposal, state: w.state, hold: r.hold.reason, expires_at: new Date(ms(r.ts) + EXPIRE_MS).toISOString(), key: r.proposal + "|" + r.hold.event };
  }
  return null;
}

// How many slugs a bot has waiting on the human (S1).
export const pendingCount = (workspaces, bot) => [...workspaces.values()].filter((w) => w.state === "S1" && w.bot === bot).length;

// Whether bot may propose slug, which is outside its repos. → {op: "create"} (a new S1), {op: "attach"} (its own proposal of
// that slug is pending already: this one is a plain intent beside it), or {error, message} with a code of the bot contract.
export function admitNewWorkspace({ slug, bot, allowNew, workspaces, knownRepos = [] }) {
  if (!allowNew) return { error: "SCOPE_DENIED", message: "repo " + slug + " is outside this bot's scope" };
  if (!isValidWorkspaceSlug(slug)) return { error: "INVALID_ARGS", message: "a new workspace's repo must match " + WORKSPACE_SLUG_RE.source, field: "repo" };
  const w = workspaces.get(slug);
  if (new Set(knownRepos).has(slug) || (w && (w.ready || w.state === "S4" || w.state === "S5"))) return { error: "SCOPE_DENIED", message: "repo " + slug + " exists and is outside this bot's scope" };
  if (w && (w.state === "S1" || w.state === "S2")) return w.bot === bot ? { op: "attach" } : { error: "SCOPE_DENIED", message: "repo " + slug + " is pending for another proposer" };
  if (pendingCount(workspaces, bot) >= MAX_PENDING_NEW_REPOS) return { error: "SCOPE_DENIED", message: "quota: " + MAX_PENDING_NEW_REPOS + " new workspaces already wait on the human; ask them to confirm or decline those first" };
  return { op: "create" };
}

// The bot's track record from the log: Beta(alpha, beta) over the human's rulings on its proposals (confirm adds to alpha,
// decline to beta, from Beta(1, 1)), and the rate of precursors of trouble in the last ANOMALY_WINDOW_MS: each decline in it,
// and each proposal past the BURST-th, over its proposals in it.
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

// Whether the reconciler may act for a bot without a human: only on a low blast radius, a long and good record, and no precursor.
// create_repo's H is infinite, so it is false whatever the record. Anything unreadable is false.
export function shouldAutoWake({ trust, blast }) {
  if (!(blast <= BLAST_LOW) || !trust) return false;
  const { alpha, beta } = trust;
  if (!Number.isFinite(alpha) || !Number.isFinite(beta) || alpha <= 0 || beta < 0) return false;
  return alpha + beta - 2 >= TRUST_MIN_N && alpha / (alpha + beta) >= TRUST_MIN_MEAN && trust.anomaly === 0;
}

// Whether a Lead may be put to sleep: never while its terminal holds a human's draft, nor within HIBERNATE_IDLE_MS of the last
// key or turn. lead: {draft, last_active}, last_active an ISO time.
export function mayHibernate(lead, { now }) {
  if (!lead || lead.draft) return false;
  const idle = ms(now) - ms(lead.last_active);
  return Number.isFinite(idle) && idle >= HIBERNATE_IDLE_MS;
}

// What the reconciler does next, at most one step per slug: nucleate an approved slug, wake a dormant Lead for a request a human
// confirmed or the bot's record allows, or ask the human (ask_wake) about one it may not wake alone. trustOf(bot) → betaTrust.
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
