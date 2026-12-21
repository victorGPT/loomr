import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { readEvents, appendEvent, appendEvents, makeEvent, externalize, fullBody, foldThreads, sameHead, tryLock, Exit, LEAD_ROLE, DEFAULT_FILE } from "./ledger.js";
import { oneLine, clip } from "../core/view.js";
import { DEFAULT_CLOSURES, areClosuresDisjoint } from "./cache.js";
import { AUTO_DEFAULTS, addBotRepo, decisionOf, entryName, readAutoSettings, readBots, readWorkspaceRoot } from "./config.js";
import { terminalMarkers } from "./registry.js";
import { betaTrust, foldWorkspaces, isValidWorkspaceSlug, knownRepos, planWorkspaces } from "../core/workspace.js";
import { SAFE_GIT, SERVE_PORT, confineArgv, detectSandbox, drainOutbox, isPrivateClone, outboxRoot, prepareOutbox } from "./confine.js";
import { loadContract, runContract } from "./contract.js";
import { contractCommand } from "../core/contract.js";
import { verifyCandidate } from "./kernel.js";
import { RUNTIMES, makeRuntime, runtimeOf, spawnExec } from "./runtime.js";
import { readSessionUsage } from "./telemetry.js";
import { formatUsage, sumUsage } from "../core/telemetry.js";
import { priorAttemptCheckpoint } from "../core/checkpoint.js";

export const BREAKER = 2;
const AUTHOR = "loomr-auto", BASE = "main", MAIN = "refs/heads/" + BASE;
const MERGE_ID = ["NAME=" + AUTHOR, "EMAIL=" + AUTHOR + "@loomr.invalid", "DATE=@0 +0000"].flatMap((v) => ["GIT_AUTHOR_" + v, "GIT_COMMITTER_" + v]);
const BOUNCE_GATES = new Set(["policy", "owns", "goodhart", "manifold", "check", "rebase"]);
const TAIL_LINES = 80, TAIL_BYTES = 8000;
const ALIVE = new Set(["running", "candidate", "proven", "delivered"]);
const CONTRACTED = new Set(["launch", "verify_proof", "ship", "probe"]);
const has = (goal, status) => Boolean(goal?.attempts?.some((a) => a.status === status));
export const confirmed = (thread, goal) => has(goal, "shipped") || (Boolean(thread?.verified) && !has(goal, "delivered") && !goal?.attempts?.some((a) => a.status === "proven" && sameHead(a.proof?.head, thread.verify?.head)));
export function energyOf(thread, autoEntry, contract) {
  if (confirmed(thread, autoEntry)) return 0;
  if (has(autoEntry, "delivered")) return contract && !contract.probe ? 0 : 1;
  return has(autoEntry, "proven") ? 2 : has(autoEntry, "candidate") ? 3 : 4;
}
const aliveOf = (goal) => goal.attempts.filter((a) => ALIVE.has(a.status));
const bare = (t) => String(t ?? "").replace(/^hc:/, "");
const unstartedL2 = (goal) => goal?.tier === "L2" && goal.attempts.every((a) => a.retired);

export function foldAutoState(events) {
  const threads = new Map(), repos = new Map();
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
    const named = e.attempt && goal.attempts.find((a) => a.id === e.attempt);
    if (e.kind === "dispatch") {
      const t = e.assignee.terminal;
      for (const a of goal.attempts) if (t && a.terminal === t && ALIVE.has(a.status)) a.status = "cancelled";
      goal.attempts.push({ id: e.attempt ?? e.id, status: "running", branch: e.branch ?? null, worker: e.assignee.worker, terminal: t, runtime: t ? e.assignee.runtime ?? runtimeOf(t) : null, worktree: e.assignee.worktree ?? null, started: e.ts, evidence: null, proof: null, reason: null, bounces: 0, bounce: null, retired: false, seq });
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
    } else if (e.kind === "blocked" && unstartedL2(goal)) goal.parked = true;
  }
  return { threads, repos };
}

const approvalReason = (head, approved) => approved ? "approval stale: branch head " + head.slice(0, 7) + " differs from approved snapshot " + approved.slice(0, 7) : "approval needed: no human approved branch head " + head.slice(0, 7);
export const resolvePortfolio = (config, tier) => config?.[tier.toLowerCase()] ?? AUTO_DEFAULTS[tier.toLowerCase()] ?? [];

export function stopReason(repo, threads, autoState) {
  const r = autoState.repos.get(repo), stuck = threads.find((t) => t.repo === repo && !t.retired && t.blocked_kind && !unstartedL2(autoState.threads.get(t.thread)));
  return r?.paused ? "paused" + (r.paused.reason ? ": " + oneLine(r.paused.reason) : "")
    : r?.consecFailures >= BREAKER ? "circuit open: " + r.consecFailures + " ships failed in a row"
    : stuck ? "blocked: " + stuck.thread + " waits for an answer" : null;
}

function movable({ threads, autoState, repo }) {
  const byId = new Map(threads.map((t) => [t.thread, t])), stops = new Map(), stop = (r) => { if (!stops.has(r)) stops.set(r, stopReason(r, threads, autoState)); return stops.get(r); };
  return [...autoState.threads.values()].filter((g) => { const t = byId.get(g.thread); return t && (!repo || g.repo === repo) && !t.retired && !confirmed(t, g) && !g.held && !stop(g.repo); })
    .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.seq - b.seq));
}
const provenOf = (goal) => goal.attempts.filter((a) => a.status === "proven").sort((a, b) => a.seq - b.seq)[0];

export function orthogonalBatch(provenItems, closures = DEFAULT_CLOSURES) {
  const largest = ([first, ...rest]) => {
    if (!first) return [];
    const taken = [first, ...largest(rest.filter((x) => areClosuresDisjoint(first.changedFiles, x.changedFiles, closures)))], left = largest(rest);
    return left.length > taken.length ? left : taken;
  };
  const batch = largest(provenItems);
  return { batch, serial: provenItems.filter((x) => !batch.includes(x)) };
}
function orthogonalGoals(goals, repo) {
  const items = goals.filter((g) => g.repo === repo && g.tier !== "L2" && provenOf(g)).map((g) => ({ thread: g.thread, changedFiles: provenOf(g).proof.changedFiles }));
  const { batch, serial } = orthogonalBatch(items, repo === "loomr" ? DEFAULT_CLOSURES : {}), ids = (list) => list.map((x) => x.thread);
  return items.length ? { batch: ids(batch), serial: ids(serial) } : null;
}

export function planReconcile({ threads, autoState, liveTerminals, wipLimit = 2, repo = null, config }) {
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
    const split = orthogonalGoals(goals, g.repo);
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

export const confinement = (env, sandbox = detectSandbox(env)) => (env.LOOMR_NO_SANDBOX === "1" ? "off" : sandbox);

export async function launchAttempt({ file, repoDir, thread, threads, attempt, agent, model, effort = null, checkpoint = null, env, exec, sandbox = confinement(env) }) {
  if (!sandbox) throw new Error("no sandbox on this host: a worker runs confined or not at all (LOOMR_NO_SANDBOX=1 opts out)");
  const { AGENTS, slugOf, nameOf, firstPrompt, relatedThreads, ensureClone, dropClone } = await import("./launch.js");
  const name = thread.thread + "-" + attempt, worker = agent + "-" + slugOf(name), clone = await ensureClone(repoDir, name);
  try {
    const outbox = prepareOutbox(outboxRoot(file), slugOf(name), { thread: thread.thread, attempt, author: worker, repo: thread.repo, role: "worker" });
    const accept = "Autonomous attempt " + attempt + ". Commit your work on " + clone.branch + ", in this clone; main moves in the repo it was cloned from, so git pull --rebase origin " + BASE + " brings it in. Change only the paths the intent OWNS, and keep every existing test and assertion: a gate reads the diff and refuses the branch otherwise. When it is done and committed, post evidence with --exit 0 and --head.";
    const inner = ["env", "FEED_FILE=" + resolve(file), "FEED_THREAD=" + thread.thread, "FEED_ATTEMPT=" + attempt, "LOOMR_OUTBOX=" + outbox, "FEED_AUTHOR=" + worker, ...AGENTS[agent](model, firstPrompt(thread.thread, accept, relatedThreads(thread, threads), thread.dead_ends, checkpoint), clone.dir, effort)];
    const argv = sandbox === "off" ? inner : confineArgv({ argv: inner, workspace: clone.dir, tmp: mkdtempSync(join(tmpdir(), "loomr-" + slugOf(name) + "-")), outbox, engine: agent, denyPorts: [SERVE_PORT], env, mode: "clone", sandbox }).argv;
    const runtime = Bun.which("hc") ? "hc" : "rex";
    const started = await makeRuntime(runtime, { env, exec }).launch({ cwd: clone.dir, argv, label: thread.thread, name: nameOf(name), parent: env.HC_TERMINAL_ID || null });
    if (!started.ok) throw new Error("launch on " + runtime + " failed: " + started.note);
    return { worker, terminal: started.id, runtime, worktree: clone.dir, branch: clone.branch, accept };
  } catch (e) { if (clone.created) dropClone(clone.dir); throw e; }
}
export const closeAttempt = ({ attempt, env, exec }) => (attempt.terminal ? makeRuntime(attempt.runtime, { env, exec }).close(attempt.terminal) : { ok: true });
const contractVars = ({ repo, file, thread, branch, head }) => ({ FEED_FILE: file ? resolve(file) : null, LOOMR_REPO: repo, LOOMR_THREAD: thread, LOOMR_BRANCH: branch, LOOMR_HEAD: head });
export const shipCommand = ({ repoDir, contract, ...job }) => contractCommand(repoDir, contract.deliver, contractVars(job));
export const shipBranch = ({ repoDir, contract, exec, ...job }) => runContract(repoDir, contract.deliver, contractVars(job), exec);

async function liveOf(autoState, env, exec) {
  if (env.FEED_LIVE !== undefined) return new Set(env.FEED_LIVE.split(",").map((t) => t.trim()).filter(Boolean));
  const names = new Set([...autoState.threads.values()].flatMap((g) => g.attempts.filter((a) => a.status === "running" && a.terminal).map((a) => a.runtime))), out = new Set();
  for (const n of names) {
    try {
      const r = await exec([RUNTIMES[n].bin(env), ...RUNTIMES[n].ls]);
      if (r.code !== 0) return null;
      for (const [id] of RUNTIMES[n].live(JSON.parse(r.stdout))) out.add(id);
    } catch { return null; }
  }
  return out;
}

async function notifyLead({ file, env, exec, t, text }) {
  if (env.LOOM_NO_NOTIFY === "1") return null;
  try {
    const { liveSnapshot, holds, serveAlive, enqueueNotification, deliverToLead } = await import("./notify-queue.js");
    const dest = await liveSnapshot({ file, env, exec }).lead({ repo: t.repo, preferred: t.dispatcher_terminal, since: t.dispatched_at });
    if (!dest || bare(dest.to) === bare(env.FEED_TERMINAL || env.HC_TERMINAL_ID)) return null;
    const msg = "<loomr> " + t.thread + " " + text + " · loomr show " + t.thread;
    if (holds(dest.status) && serveAlive(file)) { enqueueNotification(file, { to: dest.to, runtime: dest.runtime, thread: t.thread, repo: t.repo, kind: "hold", summary: clip(text, 80), text, msg }); return "queued " + dest.to; }
    const rt = makeRuntime(dest.runtime, { env, exec });
    return (await deliverToLead({ file, repo: t.repo, terminal: dest.to, msg, send: (line) => rt.send(dest.to, line) })).ok ? "notified " + dest.to : null;
  } catch { return null; }
}

async function mainCheckout(dir, exec) {
  const r = await exec(["git", "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]).catch(() => null), common = r?.code === 0 ? String(r.stdout).trim() : "";
  return common.endsWith("/.git") ? dirname(common) : dir;
}

class Moved extends Error {}

export async function runReconcileTick(opts = {}) {
  const drainError = opts.dryRun ? null : await drainOutboxes(opts.file ?? DEFAULT_FILE).then(() => null, (e) => String(e?.message ?? e));
  const step = await tickOnce(opts);
  return drainError ? { ...step, drain_error: drainError } : step;
}
async function tickOnce({ file = DEFAULT_FILE, repo = null, repoDir = null, dryRun = false, env = process.env, exec = spawnExec, shipFn = shipBranch, launchFn = launchAttempt, cancelFn = closeAttempt, decideFn, handoffFn, sandbox = detectSandbox(env), workspace = {} } = {}) {
  if (!repo && !repoDir) return sweep({ file, dryRun, env, exec, shipFn, launchFn, cancelFn, decideFn, handoffFn, sandbox, workspace });
  const { cwdRepo } = await import("./outline.js"), dir = repoDir && (await mainCheckout(resolve(repoDir), exec)), dirRepo = dir && (await cwdRepo(dir, exec));
  repo ??= dirRepo;
  if (!repo) throw new Exit(2, dir + " names no repo");
  const config = readAutoSettings(env);
  const load = async () => { const events = await readEvents(file); return { events, threads: foldThreads(events), autoState: foldAutoState(events) }; };
  const plan = async () => { const s = await load(); return { ...s, step: planReconcile({ ...s, liveTerminals: await liveOf(s.autoState, env, exec), wipLimit: config.wip, repo, config }) }; };
  if (dryRun) return { ...(await plan()).step, dryRun: true };

  mkdirSync(dirname(file), { recursive: true });
  const fd = openSync(join(dirname(file), "reconcile.lock"), "a");
  try {
    if (!(await tryLock(fd))) return { action: "busy" };
    const { threads, autoState, step } = await plan();
    if (step.action === "noop") return step;
    if (dirRepo !== repo) throw new Exit(2, dir ? dir + " is the repo " + dirRepo + ", not " + repo : "auto tick needs the checkout of " + repo);
    let contract = null;
    if (CONTRACTED.has(step.action)) {
      const read = await loadContract(dir, { ref: BASE, exec });
      if (!read.ok) throw new Exit(1, "cannot " + step.action + " " + step.thread + " in " + repo + ": " + read.error);
      contract = read.contract;
    }
    if (step.action === "ship" && handoffFn) { await handoffFn({ file, repo, repoDir: dir, env }); return { ...step, handed_off: true }; }
    const t = threads.find((x) => x.thread === step.thread), goal = autoState.threads.get(step.thread), attempt = goal.attempts.find((a) => a.id === step.attempt);
    const ctx = { file, env, exec, t, goal, attempt, load, dir, repo, threads, contract, decideFn, shipFn, launchFn, cancelFn, sandbox: confinement(env, sandbox) };
    const stamp = async (fields) => makeEvent({ author: AUTHOR, role: "system", terminal: env.FEED_TERMINAL || env.HC_TERMINAL_ID || null, thread: t.thread, repo: t.repo, ...(await externalize(file, fields)) });
    ctx.writeAll = async (build) => appendEvents(file, async (events) => Promise.all((await build(events)).map(stamp)));
    ctx.write = async (build) => (await ctx.writeAll(async (events) => [typeof build === "function" ? await build(events) : build]))[0];
    try { return { ...step, ...(await STEPS[step.action](ctx, step)) }; }
    catch (e) { if (e instanceof Moved) return { action: "noop", reason: e.message }; throw e; }
  } finally { closeSync(fd); }
}

export async function drainOutboxes(file) {
  const root = outboxRoot(file);
  if (!existsSync(root)) return null;
  return drainOutbox(root, { append: async (fields) => (await appendEvent(file, fields.idempotency_key, async () => makeEvent(await externalize(file, fields)))).event });
}

async function sweep({ file, dryRun, env, exec, handoffFn = handoffShip, workspace = {}, ...effects }) {
  const failed = [];
  const workspaces = await tickWorkspaces({ ...workspace, file, dryRun, env, exec }).catch((e) => { failed.push("workspaces: " + (e?.message ?? e)); return null; });
  const events = await readEvents(file), threads = foldThreads(events), autoState = foldAutoState(events), steps = [];
  for (const repo of new Set(openGoals(threads, autoState).map((g) => g.repo))) {
    try {
      const { dryRun: _, ...planned } = await runReconcileTick({ file, repo, dryRun: true, env, exec });
      if (dryRun || planned.action === "noop") { steps.push({ repo, ...planned }); continue; }
      const repoDir = await findCheckout({ repo, threads, autoState, env, exec });
      if (!repoDir) throw new Exit(2, "cannot " + planned.action + " " + planned.thread + ", no checkout found: start the repo's lead in one, or clone it to ~/" + repo);
      steps.push({ repo, ...(await runReconcileTick({ ...effects, file, repo, repoDir, env, exec, handoffFn })) });
    } catch (e) { failed.push(repo + ": " + (e?.message ?? e)); }
  }
  if (failed.length) throw new Error(failed.join("; "));
  return { action: "sweep", steps, ...(workspaces?.steps?.length ? { workspaces: workspaces.steps } : {}) };
}

async function findCheckout({ repo, threads, autoState, env, exec, root = null }) {
  const [{ gitRepoName, hcTerminals }, { slugOf }] = await Promise.all([import("./terminals.js"), import("./launch.js")]);
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  const attempts = [...autoState.threads.values()].flatMap((g) => g.attempts.filter((a) => a.worktree).map((a) => ({ ...a, suffix: "-" + slugOf(g.thread + "-" + a.id) }))).sort((a, b) => b.seq - a.seq);
  const seats = attempts.map((a) => real(a.worktree)), inSeat = (dir) => { const d = real(dir); return seats.some((s) => d === s || d.startsWith(s + "/")); };
  const here = (dir) => typeof dir === "string" && !inSeat(dir) && gitRepoName(dir) === repo;
  const cut = attempts.filter((a) => a.worktree.endsWith(a.suffix)).map((a) => a.worktree.slice(0, -a.suffix.length));
  const trees = threads.filter((t) => t.repo === repo && t.worktree).sort((a, b) => (a.dispatched_at < b.dispatched_at ? 1 : -1)).map((t) => t.worktree);
  return cut.find(here) ?? trees.find(here) ?? (await hcTerminals(exec)).map((t) => t.cwd).find(here) ?? [...(workspaceRootOr(env, root) ? [join(workspaceRootOr(env, root), repo)] : []), join(env.HOME || homedir(), repo)].find(here) ?? null;
}

const WS_AUTHOR = "loomr-workspace";
export async function liveLead({ file, repo, env, exec }) {
  const live = await makeRuntime("hc", { env, exec }).liveStatus(), alive = (t) => live.has(t) || live.has("hc:" + t) || live.has(t.replace(/^hc:/, ""));
  return live.has(leadName(repo)) || terminalMarkers(file).some((m) => m.terminal && (m.repo ?? basename(m.cwd ?? "")) === repo && alive(m.terminal));
}
const leadName = (repo) => "lead-" + repo;
export const startLead = ({ dir, repo, thread, env, exec }) => makeRuntime("hc", { env, exec }).launch({ cwd: dir, argv: [...selfArgv(), "lead"], label: thread, name: leadName(repo) });
const workspaceRootOr = (env, root) => { if (root) return root; try { return readWorkspaceRoot(env); } catch { return null; } };
const lstatOf = (p) => { try { return lstatSync(p); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };

export async function tickWorkspaces({ file = DEFAULT_FILE, env = process.env, exec = spawnExec, dryRun = false, now = () => Date.now(), startLeadFn = startLead, leadsLive = liveLead, onStep = () => {}, root = null } = {}) {
  const events = await readEvents(file), at = new Date(now()).toISOString();
  let roster = [];
  try { roster = readBots(env); } catch {}
  const known = knownRepos(events, roster.flatMap((b) => b.repos));
  const first = foldWorkspaces(events, { knownRepos: known, liveOrchs: [], now: at }), live = [];
  for (const w of first.values()) if ((w.state === "S2" || w.state === "S5") && (w.state === "S2" || w.wakes.some((r) => !r.done && !r.expired)) && (await leadsLive({ file, repo: w.slug, env, exec }))) live.push(w.slug);
  const workspaces = foldWorkspaces(events, { knownRepos: known, liveOrchs: live, now: at }), trust = new Map();
  const plan = planWorkspaces({ workspaces, trustOf: (bot) => trust.get(bot) ?? trust.set(bot, betaTrust(events, bot, { now: at })).get(bot) });
  if (dryRun || !plan.length) return { action: "workspaces", steps: plan, ...(dryRun ? { dryRun: true } : {}) };
  mkdirSync(dirname(file), { recursive: true });
  const fd = openSync(join(dirname(file), "workspace.lock"), "a");
  try {
    if (!(await tryLock(fd))) return { action: "busy" };
    const write = (step, kind, fields, key = null) => appendEvent(file, key, async () => makeEvent({ author: WS_AUTHOR, role: "system", terminal: null, thread: step.thread, repo: step.slug, kind, idempotency_key: key, ...fields }, now()));
    const hold = async (step, op, reason, dir = null) => { await write(step, "workspace_hold", { body: reason, workspace: { op, of: step.proposal, dir } }); return { held: reason }; };
    const out = [];
    for (const step of plan) {
      if (step.action === "ask_wake") out.push({ ...step, ...(await hold(step, "wake", "The Lead of " + step.slug + " is dormant and " + step.bot + " proposed this; " + step.bot + "'s record does not let it wake the Lead alone. Confirm to wake it.")) });
      else if (step.action === "nucleate") out.push({ ...step, ...(await nucleate(step, { file, env, exec, root: root ?? readWorkspaceRoot(env), startLeadFn, leadsLive, onStep, hold, write })) });
      else if (step.action === "wake") out.push({ ...step, ...(await wake(step, { file, env, exec, root, startLeadFn, leadsLive, hold, write, events })) });
    }
    return { action: "workspaces", steps: out };
  } finally { closeSync(fd); }
}

async function nucleate(step, { file, env, exec, root, startLeadFn, leadsLive, onStep, hold, write }) {
  const { slug } = step, dir = join(root, slug);
  if (!isValidWorkspaceSlug(slug)) return hold(step, "create", "refused: " + JSON.stringify(slug) + " is not a workspace slug");
  mkdirSync(root, { recursive: true });
  const realRoot = realpathSync(root), here = () => lstatOf(dir), git = join(dir, ".git");
  let st = here();
  if (st?.isSymbolicLink()) return hold(step, "create", dir + " is a symbolic link: nothing was changed", dir);
  if (st && !st.isDirectory()) return hold(step, "create", dir + " exists and is not a folder: nothing was changed", dir);
  if (realpathSync(dirname(dir)) !== realRoot) return hold(step, "create", dir + " does not sit right under " + root + ": nothing was changed", dir);
  if (st && !lstatOf(git) && readdirSync(dir).length) return hold(step, "create", dir + " exists, is not empty and is not a git repo: nothing was changed. Empty or move it, then confirm again", dir);
  if (lstatOf(git)?.isSymbolicLink()) return hold(step, "create", git + " is a symbolic link: nothing was changed", dir);
  if (!st) {
    try { mkdirSync(dir); } catch (e) { if (e.code !== "EEXIST") throw e; }
    st = here();
    if (!st?.isDirectory() || st.isSymbolicLink() || realpathSync(dir) !== join(realRoot, slug)) return hold(step, "create", dir + " changed under the tick: nothing more was done", dir);
  }
  await onStep("mkdir", step);
  if (!lstatOf(git)) {
    const r = await exec(["git", "init", "--quiet", "--", dir]);
    if (r.code !== 0 || !lstatOf(git)) return hold(step, "create", "git init " + dir + " failed: " + oneLine(r.stderr || r.stdout || "exit " + r.code), dir);
  }
  await onStep("git", step);
  if (!(await leadsLive({ file, repo: slug, env, exec }))) {
    const r = await startLeadFn({ file, dir, repo: slug, thread: step.thread, env, exec });
    if (!r?.ok) return hold(step, "create", "the Lead of " + slug + " did not start: " + (r?.note ?? "no answer"), dir);
  }
  await onStep("lead", step);
  const scoped = addBotRepo(env, step.bot.replace(/^bot:/, ""), slug);
  await onStep("scope", step);
  await write(step, "workspace_ready", { body: "Workspace " + slug + " is ready at " + dir + ": git, its Lead, and " + step.bot + (scoped.bot ? " may act in it" : " is no longer on the roster"), workspace: { op: "create", of: step.proposal, dir } }, "workspace_ready:" + step.proposal);
  return { dir, ready: true };
}

async function wake(step, { file, env, exec, root, startLeadFn, leadsLive, hold, write, events }) {
  let dir = step.dir;
  if (!dir) {
    const threads = foldThreads(events);
    dir = await findCheckout({ repo: step.slug, threads, autoState: foldAutoState(events), env, exec, root });
  }
  if (!dir) return hold(step, "wake", "the Lead of " + step.slug + " cannot be woken: no checkout of it was found");
  if (!(await leadsLive({ file, repo: step.slug, env, exec }))) {
    const r = await startLeadFn({ file, dir, repo: step.slug, thread: step.thread, env, exec });
    if (!r?.ok) return hold(step, "wake", "the Lead of " + step.slug + " did not start: " + (r?.note ?? "no answer"), dir);
  }
  await write(step, "workspace_ready", { body: "Woke the Lead of " + step.slug + " for " + step.bot + "'s proposal", workspace: { op: "wake", of: step.proposal, dir } }, "workspace_ready:" + step.proposal);
  return { dir, woken: true };
}

export const selfArgv = () => [process.execPath, ...(Bun.main.startsWith("/$bunfs/") ? [] : [join(import.meta.dir, "main.js")])];

function handoffShip({ file, repo, repoDir, env }) {
  Bun.spawn([...selfArgv(), "auto", "tick", "--repo", repo, "--repo-dir", repoDir], { cwd: repoDir, env: { ...env, FEED_FILE: resolve(file) }, detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();
}

const STEPS = {
  async reap_dead_attempt(c) {
    const body = "terminal " + c.attempt.terminal + " ended without passing evidence", ended = await attemptEnd(c, { reason: body });
    await c.write((events) => {
      if (foldAutoState(events).threads.get(c.t.thread).attempts.find((a) => a.id === c.attempt.id)?.status !== "running") throw new Moved(c.attempt.id + " moved on");
      return { kind: "attempt_fail", attempt: c.attempt.id, body, ...ended };
    });
    return settle(c);
  },
  hold_exhausted: (c) => settle(c),
  hold: (c, { reason }) => hold(c, reason),
  async ship(c, { proof }) {
    const synced = await syncBranch(c, proof.branch);
    if (synced) return failAttempt(c, synced);
    const tip = await c.exec(["git", "-C", c.dir, "rev-parse", "--verify", "--quiet", "refs/heads/" + proof.branch]).catch(() => null);
    if (tip?.code === 0 && tip.stdout.trim() && tip.stdout.trim() !== proof.head) return { action: "verify_proof", proof: undefined, ...(await STEPS.verify_proof(c)) };
    if ((await isAncestor(c, proof.head, MAIN)) !== true) {
      const v = await judge(c, { branch: proof.branch, skipBrake: true });
      if (!v.ok) return v.gate === "rebase" || v.integrated ? reject(c, v) : failAttempt(c, v);
      const drift = v.proof.head !== proof.head ? "head " + v.proof.head.slice(0, 7) + ", not " + String(proof.head).slice(0, 7)
        : !sameFiles(v.proof.changedFiles, proof.changedFiles) ? "changed files " + v.proof.changedFiles.join(", ") + ", not " + [proof.changedFiles].flat().join(", ") : null;
      if (drift) return failAttempt(c, { gate: "proof", reason: "the proof does not match the kernel's verdict: " + drift });
    }
    await restoreHead(c, proof);
    const r = await Promise.resolve().then(() => c.shipFn({ ...jobOf(c, proof), repoDir: c.dir, contract: c.contract, proof, env: c.env, exec: c.exec })).catch((e) => ({ ok: false, note: String(e?.message ?? e) }));
    if (!r?.ok) return red(c, "ship of " + proof.branch + " is RED: " + (r?.note || "no reason given"));
    if (!c.contract.probe) return confirm(c, proof, c.contract.deliver);
    await c.write({ kind: "auto_delivered", attempt: c.attempt.id, evidence: { cmd: c.contract.deliver, exit: 0, head: proof.head, summary: null }, body: "delivered " + proof.branch + " at " + proof.head.slice(0, 7) + ", not probed yet" });
    return { ok: true, delivered: true };
  },
  async probe(c, { proof }) {
    const { probe, deliver } = c.contract, r = probe ? await runContract(c.dir, probe, contractVars(jobOf(c, proof)), c.exec) : { ok: true };
    return r.ok ? confirm(c, proof, probe ?? deliver) : red(c, "probe of " + proof.branch + " is RED: " + r.note);
  },
  async verify_proof(c) {
    const { slugOf } = await import("./launch.js");
    const branch = c.attempt.branch ?? (c.attempt.worktree ? "wt/" + slugOf(c.t.thread) : null);
    const v = !branch ? { ok: false, gate: "git", reason: "the attempt names no branch" } : (await syncBranch(c, branch)) ?? (await judge(c, { branch }));
    if (!v.ok) return reject(c, v);
    await writeProof(c, v.proof, usageOf(c, c.attempt));
    return { ok: true, proof: v.proof, cancelled: await cancelSiblings(c) };
  },
  async launch(c, { models }) {
    const launched = [], failed = [], first = c.goal.attempts.length + 1, checkpoint = c.goal.attempts.findLast((a) => a.checkpoint)?.checkpoint ?? null;
    for (const [i, { agent, model, effort = null }] of models.entries()) {
      const id = "a" + (first + i);
      try {
        await c.write(async (events) => {
          const now = foldAutoState(events), t = foldThreads(events).find((x) => x.thread === c.t.thread), g = now.threads.get(c.t.thread);
          if (t.retired || t.blocked_kind || g.held || now.repos.get(c.t.repo)?.paused || g.attempts.length !== c.goal.attempts.length + i) throw new Moved(c.t.thread + " changed while it launched");
          const { accept = null, branch, ...assignee } = await c.launchFn({ file: c.file, repoDir: c.dir, thread: t, threads: c.threads, attempt: id, agent, model, effort, checkpoint, env: c.env, exec: c.exec, sandbox: c.sandbox });
          launched.push({ attempt: id, agent, model, effort, terminal: assignee.terminal, branch });
          return { kind: "dispatch", role: LEAD_ROLE, attempt: id, branch, assignee: { worker: assignee.worker, terminal: assignee.terminal, runtime: assignee.runtime, ...(assignee.worktree ? { worktree: assignee.worktree } : {}) }, body: accept };
        });
      } catch (e) {
        if (e instanceof Moved) { if (launched.length) break; throw e; }
        failed.push({ attempt: id, agent, model, effort, error: String(e?.message ?? e) });
        await c.write({ kind: "attempt_fail", attempt: id, body: agent + " did not start: " + String(e?.message ?? e) });
      }
    }
    return { launched, failed, ...(launched.length ? {} : await settle(c)) };
  },
  async stale_approval(c, { proof, reason }) {
    await c.write((events) => {
      const t = foldThreads(events).find((x) => x.thread === c.t.thread);
      if (t.blocked_kind || t.approval?.head === proof.head) throw new Moved(c.t.thread + " was asked or answered since the plan");
      return { kind: "blocked", role: LEAD_ROLE, blocked_kind: "awaiting_approval", blocked_head: proof.head, options: ["Approve", "Not now"].map((label) => ({ label, recommended: false })),
        body: reason + "\n" + (t.approval?.head ? "The approval was for " + t.approval.head.slice(0, 7) + "; " : "") + proof.branch + " is now proven at " + proof.head.slice(0, 7) + ". Approve this head, then loomr auto resume " + c.t.thread + " ships it." };
    });
    return hold(c, reason);
  },
  async park_l2(c) {
    await c.write((events) => {
      if (!unstartedL2(foldAutoState(events).threads.get(c.t.thread))) throw new Moved(c.t.thread + " was dispatched");
      return { kind: "blocked", role: LEAD_ROLE, blocked_kind: "awaiting_approval", options: ["Approve", "Not now"].map((label) => ({ label, recommended: false })), body: "L2 goal, ready to start: " + c.t.title + "\nL2 never launches by itself. Approve it and the Lead dispatches it: loomr dispatch " + c.t.thread + " --launch" };
    });
    return {};
  },
};

const jobOf = (c, proof) => ({ repo: c.repo, file: c.file, thread: c.t.thread, branch: proof.branch, head: proof.head });

async function judge(c, { branch, skipBrake = false }) {
  const [head, main] = await Promise.all([revParse(c.dir, "refs/heads/" + branch, c.exec), revParse(c.dir, MAIN, c.exec)]), at = { branch, head };
  if (!head || !main) return { ok: false, gate: "git", reason: (head ? MAIN : "refs/heads/" + branch) + " names no commit", ...at };
  const fresh = await isAncestor(c, main, head);
  if (fresh === null) return { ok: false, gate: "git", reason: "git cannot tell whether " + branch + " contains " + BASE, ...at };
  const kernel = (where) => kernelVerdict(c, { branch, skipBrake }).then((v) => (v.ok ? checkCandidate(c, v, { main, ...where }) : v));
  const v = fresh ? await kernel({}) : await integrate(c, main, head, kernel);
  if (v.conflicts) return { ok: false, gate: "rebase", reason: "merging " + main.slice(0, 7) + " conflicts in " + v.conflicts.join(", ") + ": rebase " + branch + " onto " + BASE, conflicts: v.conflicts, ...at };
  return v.ok ? v : { ...at, ...v };
}
async function kernelVerdict(c, { branch, skipBrake }) {
  const thread = { thread: c.t.thread, title: c.t.title, owns: c.goal.owns ?? undefined, body: await fullBody(c.file, c.goal.intent) };
  let decideFn = skipBrake ? () => null : c.decideFn;
  if (!decideFn) {
    const settings = await decisionOf(c.env), { decide } = await import("./decide.js");
    if (settings.active) decideFn = (req) => decide(req, { env: c.env, settings });
  }
  const runTests = baseTestRunner({ repoDir: c.dir, exec: c.exec, sandbox: c.sandbox, env: c.env });
  return verifyCandidate({ repoDir: c.dir, baseRef: BASE, branch, thread, contract: c.contract, env: c.env, exec: c.exec, decideFn, runTests });
}

class GitFailed extends Error {}
const gitIn = (exec, dir, pre = []) => async (...args) => {
  const r = await exec([...pre, "git", ...SAFE_GIT, "-C", dir, ...args]);
  if (r.code !== 0) throw new GitFailed("git " + args.find((a) => !a.startsWith("-")) + " failed: " + (oneLine(String(r.stderr || r.stdout)) || "exited " + r.code));
  return String(r.stdout);
};
async function inClone({ repoDir, exec }, prefix, use) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), prefix))), dir = join(tmp, "tree"), scratch = join(tmp, "tmp");
  try {
    await gitIn(exec, tmp)("clone", "-q", "--shared", "--no-checkout", "--", repoDir, dir);
    if (existsSync(join(repoDir, "node_modules"))) symlinkSync(join(repoDir, "node_modules"), join(dir, "node_modules"));
    mkdirSync(scratch);
    return await use({ dir, scratch, git: gitIn(exec, dir) });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

async function integrate(c, main, head, use) {
  try {
    return await inClone({ repoDir: c.dir, exec: c.exec }, "loomr-integrate-", async ({ dir, scratch, git }) => {
      const r = await c.exec(["git", ...SAFE_GIT, "-C", dir, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", main, head]);
      const [tree, ...names] = String(r.stdout).split("\0");
      if (r.code === 1) return { conflicts: [...new Set(names.filter(Boolean))] };
      if (r.code !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) throw new GitFailed("git merge-tree failed: " + (oneLine(String(r.stderr || r.stdout)) || "exited " + r.code));
      const merge = (await gitIn(c.exec, dir, ["env", ...MERGE_ID])("-c", "commit.gpgSign=false", "commit-tree", tree, "-p", main, "-p", head, "-m", "loomr: " + head.slice(0, 7) + " merged onto " + BASE + " at " + main.slice(0, 7))).trim();
      await git("checkout", "-q", "--detach", merge);
      return use({ dir, scratch, merge });
    });
  } catch (e) {
    if (e instanceof GitFailed) return { ok: false, gate: "git", reason: "merging " + main.slice(0, 7) + " in a private clone: " + e.message };
    throw e;
  }
}
const revParse = async (dir, ref, exec) => { const r = await exec(["git", "-C", dir, "rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}"]).catch(() => null); return r?.code === 0 ? String(r.stdout).trim() || null : null; };
async function isAncestor(c, older, newer) {
  const r = await c.exec(["git", "-C", c.dir, "merge-base", "--is-ancestor", "--end-of-options", older, newer]).catch(() => null);
  return r?.code === 0 ? true : r?.code === 1 ? false : null;
}
const sameFiles = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().every((f, i) => f === [...b].sort()[i]);

export function outputTail(text) {
  const lines = String(text ?? "").replace(/\n+$/, "").split("\n").slice(-TAIL_LINES).join("\n"), bytes = new TextEncoder().encode(lines);
  if (bytes.length <= TAIL_BYTES) return lines;
  let from = bytes.length - TAIL_BYTES;
  while (from < bytes.length && (bytes[from] & 0xc0) === 0x80) from++;
  return new TextDecoder().decode(bytes.subarray(from));
}

async function checkCandidate(c, v, { main, merge = null, dir = c.attempt.worktree, scratch = null }) {
  const { branch, head } = v.proof, on = merge ? "on " + branch + " merged with " + BASE + " at " + main.slice(0, 7) + ": " : "";
  const no = (reason, more = {}) => ({ ok: false, gate: "check", reason: on + reason, ...(merge ? { integrated: merge } : {}), ...more });
  if (!dir || !existsSync(dir)) return no("no worktree of " + branch + " to run it in");
  if (!c.sandbox) return { ok: false, gate: "sandbox", reason: "no sandbox on this host to run the check in (LOOMR_NO_SANDBOX=1 opts out)" };
  const own = c.sandbox !== "off" && !scratch, tmp = c.sandbox === "off" ? null : scratch ?? mkdtempSync(join(tmpdir(), "loomr-check-"));
  const run = (argv) => Promise.resolve().then(() => c.exec(tmp ? confineArgv({ argv, workspace: dir, tmp, engine: null, denyPorts: [SERVE_PORT], env: c.env, mode: "clone", sandbox: c.sandbox }).argv : argv)).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
  try {
    const git = async (...args) => { const r = await run(["git", ...SAFE_GIT, "-C", dir, ...args]); return r.code === 0 ? String(r.stdout).trim() : null; };
    if ((await git("rev-parse", "HEAD")) !== (merge ?? head)) return no("the worktree " + dir + " is not at " + (merge ?? head).slice(0, 7));
    const dirty = merge ? "" : await git("status", "--porcelain");
    if (dirty !== "") return no("uncommitted changes in " + dir + ": " + (dirty === null ? "git status failed" : clip(oneLine(dirty), 200)));
    const check = () => run(contractCommand(dir, c.contract.check, contractVars({ ...jobOf(c, v.proof), file: null })));
    const first = await check(), r = first.code === 0 ? first : await check();
    if (r.code === 0) return { ...v, proof: { ...v.proof, main, integrated: merge, flaky_retry: r !== first } };
    const out = [r.stdout, r.stderr].map((s) => String(s ?? "").trim()).filter(Boolean), said = (out.at(-1) ?? "").replace(/\s+/g, " ");
    return no(said.length > 400 ? said.slice(0, 200) + " \u2026 " + said.slice(-200) : said || "exited " + r.code, out.length ? { output: outputTail(out.join("\n")) } : {});
  } finally { if (own) rmSync(tmp, { recursive: true, force: true }); }
}

export function baseTestRunner({ repoDir, exec = spawnExec, sandbox, env = process.env }) {
  if (!sandbox) return null;
  return ({ base, head, restore, files }) => inClone({ repoDir, exec }, "loomr-base-tests-", async ({ dir, scratch, git }) => {
    await git("checkout", "-q", "--detach", head);
    await git("--literal-pathspecs", "checkout", "-q", base, "--", ...restore);
    const argv = ["env", "-u", "FEED_FILE", "sh", "-c", 'cd "$0" || exit 1; exec "$@"', dir, "bun", "test", "--timeout", "30000", ...files.map((f) => "./" + f)];
    return exec(sandbox === "off" ? argv : confineArgv({ argv, workspace: dir, tmp: scratch, engine: null, denyPorts: [SERVE_PORT], env, mode: "clone", sandbox }).argv);
  }).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
}

const CLONE_BRANCH = /^wt\/[a-z0-9]+(-[a-z0-9]+)*$/;
async function syncBranch(c, branch) {
  const dir = c.attempt.worktree;
  if (!dir || !isPrivateClone(dir)) return null;
  if (!CLONE_BRANCH.test(branch ?? "")) return { ok: false, gate: "git", reason: "a clone's branch is wt/<slug>, not " + JSON.stringify(branch), branch };
  const r = await Promise.resolve().then(() => c.exec(["git", ...SAFE_GIT, "-C", c.dir, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--", dir, "+refs/heads/" + branch + ":refs/heads/" + branch])).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
  return r.code === 0 ? null : { ok: false, gate: "git", reason: "fetching " + branch + " from " + dir + " failed: " + (oneLine(String(r.stderr || r.stdout || "")) || "exited " + r.code), branch };
}

async function reject(c, v) {
  const to = BOUNCE_GATES.has(v.gate) && c.attempt.bounces < 1 ? await bounce(c, v) : null;
  return to ? { ok: false, gate: v.gate, reason: v.reason, ...(v.conflicts ? { conflicts: v.conflicts } : {}), bounced: to } : failAttempt(c, v);
}
const engineOf = (worker) => String(worker ?? "").split("-")[0];
const usageOf = (c, a) => readSessionUsage({ engine: engineOf(a.worker), cwd: a.worktree, env: c.env, startedAt: a.started });
async function branchFacts(c, dir) {
  if (!dir || !existsSync(dir)) return {};
  const git = async (...args) => { const r = await Promise.resolve().then(() => c.exec(["git", ...SAFE_GIT, "-C", dir, ...args])).catch(() => null); return r?.code === 0 ? String(r.stdout).trim() : null; };
  const base = (await git("merge-base", "HEAD", "refs/remotes/origin/" + BASE)) ?? (await git("merge-base", "HEAD", MAIN));
  if (!base) return {};
  const [diffStat, names, untracked] = await Promise.all([git("diff", "--no-ext-diff", "--no-textconv", "--stat=100", base), git("diff", "--no-ext-diff", "--name-only", base), git("ls-files", "--others", "--exclude-standard")]);
  return { diffStat: diffStat ?? "", files: [names, untracked].flatMap((s) => (s ? s.split("\n") : [])) };
}
async function attemptEnd(c, { gate = null, reason, output = null }) {
  const facts = await branchFacts(c, c.attempt.worktree).catch(() => ({}));
  return { usage: usageOf(c, c.attempt), checkpoint: priorAttemptCheckpoint({ attempt: c.attempt.id, gate, reason, deadEnds: c.t.dead_ends ?? [], tail: output ?? "", ...facts }) };
}
async function failAttempt(c, { gate, reason, output = null }) {
  await c.write({ kind: "attempt_fail", attempt: c.attempt.id, gate, body: gate + " gate: " + reason, ...(await attemptEnd(c, { gate, reason, output })) });
  return { ok: false, gate, reason, ...(await settle(c)) };
}
async function bounce(c, v) {
  const { id, terminal, runtime } = c.attempt;
  if (!terminal || !RUNTIMES[runtime]) return null;
  const rt = makeRuntime(runtime, { env: c.env, exec: c.exec });
  const live = c.env.FEED_LIVE !== undefined ? c.env.FEED_LIVE.split(",").map((t) => t.trim()).includes(terminal) : await rt.isLive(terminal).catch(() => false);
  if (!live) return null;
  const text = ["<loomr> " + c.t.thread + " attempt " + id + ": the " + v.gate + " gate refused " + v.branch + (v.head ? " at " + v.head.slice(0, 7) : "") + ".", "reason: " + oneLine(v.reason),
    ...(v.output ? ["output, last lines:", v.output] : []), "Fix it inside OWNS and post new evidence. If the gate is wrong, raise blocked."].join("\n");
  const sent = await Promise.resolve().then(() => rt.send(terminal, text)).catch(() => null);
  if (!sent?.ok) return null;
  await c.write({ kind: "attempt_bounce", attempt: id, gate: v.gate, evidence: { cmd: "loomr kernel", exit: 1, head: v.head ?? null, summary: v.gate + " gate refused " + v.branch }, body: v.gate + " gate: " + v.reason });
  return terminal;
}

async function confirm(c, proof, cmd) {
  const cancelled = await cancelSiblings(c);
  await restoreHead(c, proof);
  await c.writeAll((events) => [
    ...(foldThreads(events).find((x) => x.thread === c.t.thread).verified ? [] : [{ kind: "verify", thread: null, evidence: { cmd, exit: 0, head: proof.head, summary: "auto-shipped " + c.t.thread } }]),
    { kind: "auto_ship_ok", attempt: c.attempt.id, body: "shipped " + proof.branch + " at " + proof.head.slice(0, 7) },
  ]);
  return { ok: true, cancelled, retired: await retireWinner(c) };
}
async function red(c, reason) {
  await c.write({ kind: "auto_ship_fail", attempt: c.attempt.id, body: reason });
  const open = (await c.load()).autoState.repos.get(c.t.repo).consecFailures >= BREAKER;
  return { ok: false, ...(await hold(c, reason)), circuit: open ? "open" : "closed" };
}
const threadOf = async (c) => (await c.load()).threads.find((x) => x.thread === c.t.thread);
async function restoreHead(c, proof) { if (!sameHead((await threadOf(c)).evidence_head, proof.head)) await writeProof(c, proof); }
const writeProof = (c, proof, usage = null) => c.write({ kind: "proof", attempt: c.attempt.id, proof, usage, evidence: { cmd: "loomr kernel", exit: 0, head: proof.head, summary: proof.tier + " tier, " + proof.changedFiles.length + " files inside OWNS, tests intact, check passed" + (proof.integrated ? " on the merge with " + BASE + " at " + String(proof.main).slice(0, 7) : "") + (proof.flaky_retry ? " on its second run" : "") }, body: "kernel proof for " + proof.branch + " at " + proof.head.slice(0, 7) });

async function cancelSiblings(c) {
  const out = [];
  for (const a of aliveOf((await c.load()).autoState.threads.get(c.t.thread)).filter((x) => x.id !== c.attempt.id)) {
    const closed = await Promise.resolve().then(() => c.cancelFn({ thread: c.t.thread, attempt: a, env: c.env, exec: c.exec })).catch((e) => ({ ok: false, note: String(e?.message ?? e) }));
    await c.write({ kind: "attempt_cancel", attempt: a.id, body: c.attempt.id + " won" + (closed?.ok === false ? "; closing " + a.terminal + " failed: " + closed.note : "") });
    out.push(a.id);
  }
  return out;
}

async function hold(c, reason) {
  await c.write({ kind: "auto_hold", body: reason });
  return { held: reason, notified: await notifyLead({ file: c.file, env: c.env, exec: c.exec, t: c.t, text: "held: " + clip(oneLine(reason), 200) }) };
}
async function settle(c) {
  const goal = (await c.load()).autoState.threads.get(c.t.thread), left = aliveOf(goal).map((a) => a.id);
  if (left.length || goal.held) return { alive: left };
  return { alive: [], ...(await hold(c, "every attempt failed: " + goal.attempts.filter((a) => !a.retired).map((a) => a.id + " " + oneLine(a.reason)).join("; "))) };
}
async function retireWinner(c) {
  try {
    const { retireOne } = await import("./retire.js"), a = c.attempt;
    const r = await retireOne({ thread: c.t.thread, verified: true, terminal: a.terminal, runtime: a.runtime, worktree: a.worktree }, { exec: c.exec, env: c.env });
    if (r.action === "retired" && a.worktree) await c.exec(["git", "-C", c.dir, "branch", "-d", "--", c.attempt.proof.branch]);
    return r.action;
  } catch { return null; }
}

const openGoals = (threads, autoState) => { const byId = new Map(threads.map((t) => [t.thread, t])); return [...autoState.threads.values()].filter((g) => { const t = byId.get(g.thread); return !t.retired && !confirmed(t, g); }); };
export async function autoStatus({ file = DEFAULT_FILE, repo = null, env = process.env, exec = spawnExec } = {}) {
  const config = readAutoSettings(env), events = await readEvents(file), threads = foldThreads(events), autoState = foldAutoState(events), liveTerminals = await liveOf(autoState, env, exec);
  const byId = new Map(threads.map((t) => [t.thread, t])), open = new Set(openGoals(threads, autoState)), goals = [...autoState.threads.values()].filter((g) => !byId.get(g.thread).retired);
  const met = (id) => confirmed(byId.get(id), autoState.threads.get(id));
  const stateOf = (g) => { const t = byId.get(g.thread), alive = aliveOf(g); return !open.has(g) ? "verified" : g.held ? "held" : t.blocked_kind && unstartedL2(g) ? "parked" : t.blocked_kind ? "blocked" : ["delivered", "proven", "candidate", "running"].find((s) => alive.some((a) => a.status === s)) ?? (g.parked ? "parked" : t.needs.every(met) ? "ready" : "waiting"); };
  const repos = repo ? [repo] : [...new Set([...goals.map((g) => g.repo), ...[...autoState.repos].filter(([, r]) => r.paused || r.consecFailures).map(([r]) => r)])].sort();
  return Promise.all(repos.map(async (r) => {
    const own = goals.filter((g) => g.repo === r), dir = own.some((g) => open.has(g)) ? await findCheckout({ repo: r, threads, autoState, env, exec }) : null, contract = dir ? await loadContract(dir, { ref: BASE, exec }) : null, state = autoState.repos.get(r) ?? { paused: null, consecFailures: 0 };
    return {
      repo: r, stopped: stopReason(r, threads, autoState), ...state, contract, usage: sumUsage(own.flatMap((g) => g.attempts.map((a) => a.usage))), wip: own.filter((g) => open.has(g) && g.tier !== "L2" && !g.held && aliveOf(g).length).length, limit: config.wip,
      next: planReconcile({ threads, autoState, liveTerminals, wipLimit: config.wip, repo: r, config }),
      orthogonal_batch: orthogonalGoals(movable({ threads, autoState, repo: r }), r),
      goals: own.map((g) => ({ thread: g.thread, title: g.title, tier: g.tier, owns: g.owns, energy: energyOf(byId.get(g.thread), g, contract?.contract), state: stateOf(g), held: g.held, needs_open: byId.get(g.thread).needs.filter((id) => !met(id)), usage: sumUsage(g.attempts.map((a) => a.usage)), attempts: g.attempts.map(({ seq, checkpoint, ...a }) => a) })),
    };
  }));
}

const modelName = entryName;
export function formatTick(r) {
  const head = [r.dryRun ? "would" : null, r.action, r.thread, r.attempt].filter(Boolean).join(" ");
  return [head + (r.ok === undefined ? "" : r.ok ? " ok" : " refused") + (r.reason ? " · " + r.reason : ""),
    ...(r.phase ? ["  phase " + r.phase + ": one model already failed here"] : []),
    ...(r.dryRun && r.models ? ["  models " + r.models.map(modelName).join(", ")] : []),
    ...(r.launched ?? []).map((l) => "  launched " + l.attempt + " " + modelName(l) + " " + l.terminal + " on " + l.branch),
    ...(r.failed ?? []).map((f) => "  failed " + f.attempt + " " + modelName(f) + ": " + f.error),
    ...(r.cancelled?.length ? ["  cancelled " + r.cancelled.join(", ")] : []),
    ...(r.alive?.length ? ["  still going " + r.alive.join(", ")] : []),
    ...(r.bounced ? ["  bounced to " + r.bounced + ": its worker fixes the branch and posts new evidence"] : []),
    ...(r.held ? ["  held " + oneLine(r.held) + (r.notified ? " (" + r.notified + ")" : "")] : []),
    ...(r.circuit === "open" ? ["  circuit open: loomr auto unpause --repo <r> closes it"] : [])].join("\n") + "\n";
}
export function formatAutoStatus(rows) {
  if (!rows.length) return "no autonomous goals: loomr post --auto posts one\n";
  return rows.map((r) => [
    r.repo + " · " + (r.stopped ?? "running") + " · wip " + r.wip + "/" + r.limit + " · next " + [r.next.action, r.next.thread, r.next.attempt].filter(Boolean).join(" ") + (r.contract?.ok === false ? " · " + r.contract.error : "") + (formatUsage(r.usage) ? " · " + formatUsage(r.usage) : ""),
    ...r.goals.map((g) => "  " + [g.thread, g.tier, "E" + g.energy, g.state, g.needs_open.length && "needs:" + g.needs_open.join(","), ...g.attempts.filter((a) => !a.retired).map((a) => a.id + ":" + a.status + (a.terminal ? "@" + a.terminal : "")), clip(g.title, 40), formatUsage(g.usage) && "(" + formatUsage(g.usage) + ")", g.held && "held: " + clip(g.held.reason, 80)].filter(Boolean).join(" ")),
  ].join("\n")).join("\n") + "\n";
}
