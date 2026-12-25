import { closeSync, existsSync, mkdtempSync, openSync, rmSync, statSync } from "node:fs";
import { constants as osConstants, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { makeRuntime, runtimeOf, selfArgv, spawnExec, spawnGroup } from "./runtime.js";
import { SAFE_GIT, drainOutbox, outboxFields, outboxRoot, prepareOutbox, readOutboxMeta, realPath, refreshOutboxOwns, writeOutboxDraft } from "./confine.js";
import { openDb, tryLock, withLock } from "./db.js";
import { doneKey, endGroup, endOf, jobFiles, jobNameProblem, jobNames, lastBytes, lastLines, launchJob, machine, readMeta, vitals, watchJob, writeMeta, PS_WAIT_MS } from "./exec.js";
import { loadContract } from "./contract.js";
import { configPath, profileSkills, readConfig, workerProfiles } from "./config.js";
import { CONTRACT_PATH, coversPath, criticalOwned, parseOwns } from "../core/contract.js";
import { classifyFiles } from "../core/policy.js";
import { kvAll, kvClaim, kvDrop, kvGet, kvKeys, kvUpdate } from "./store.js";
import { armWatchdog, batches, deliverToLead, enqueueNotification, flushNotifyQueue, holds, leadLabel, liveSnapshot, ownerLabels, ownersOf, patience, serveAlive, steadyStamp, undeliveredKey, workerNotice } from "./notify-queue.js";
import { leadRepo, leadRoster, SCOPE_MAX, terminalMarkers } from "./registry.js";
import { gitRepoName } from "./terminals.js";
import { quoted } from "../core/herd.js";
import { age, clip, execTerminal, execThread, firstLine, hrefOf, oneLine } from "../core/view.js";
import { evaluateRatchet, reworkRoundsOf, breakerRefusal, WINDOW_DAYS } from "../core/ratchet.js";
import { fail, usage, WITNESS_BYTES, OBSERVE_SUMMARY_CHARS, witnessProblem, appendEvents, LEAD_ROLE, storedRole, shownRole, IDLE_MS, Exit, look, makeEvent, readThread, readThreads, externalize, appendEvent, liveCandidates, selectThreads, sortThreads, relTime, fullBody, repoOfCwd, staleApproval } from "./ledger.js";
import { askedHead, awaitsObservation, withStatus, saysApprove, sameHead, shortHead } from "../core/ledger.js";

export const BRIEF_BYTES = 3072;
export const BRIEF_HINT = "L1: loomr show <T> --since <cursor> · L2: loomr body <event_id>";
export class Stale extends Exit { constructor(message) { super(2, message); this.stale = true; } }

export const callerOf = (env) => ({
  author: env.FEED_AUTHOR || env.USER || "unknown", terminal: env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || null,
  outbox: env.LOOMR_OUTBOX || null, thread: env.FEED_THREAD || null,
});
export const humanCaller = (env) => ({ author: callerOf(env).author, terminal: null, outbox: null, thread: null });

export const appendAs = ({ file, caller, key = null, now = Date.now() }, build) =>
  appendEvent(file, key, (feed) => makeEvent({ author: caller.author, terminal: caller.terminal, idempotency_key: key, ...externalize(feed, build(feed)) }, now));

const holdsOut = (meta, table) => meta?.state === "running" && vitals(meta, table) !== "gone";
export async function jobRuns(file, thread, { sys = machine } = {}) {
  const meta = readMeta(file, thread);
  return holdsOut(meta, meta && await sys.table()) ? meta : null;
}
export async function liveTerminals(snapshots, { file, env, exec, sys = machine }) {
  if (env.FEED_LIVE !== undefined) return { live: new Map(env.FEED_LIVE.split(",").map((t) => t.trim()).filter(Boolean).map((id) => [id, null])), unknown: new Map() };
  const open = liveCandidates(snapshots).filter((t) => !t.retired), jobs = open.filter(execThread), table = jobs.length ? await sys.table() : null;
  const names = [...new Set(open.filter((t) => !execThread(t)).map((t) => t.runtime))], seen = await Promise.all(names.map((n) => makeRuntime(n, { env, exec }).status()));
  return { live: new Map([...seen.flatMap((s) => [...s.live]), ...jobs.filter((t) => holdsOut(readMeta(file, t.thread), table)).map((t) => [t.terminal, "working"])]), unknown: new Map(names.flatMap((n, i) => (seen[i].ok ? [] : [[n, seen[i].why]]))) };
}
export const mayHold = (t, unknown) => Boolean(t.terminal && !execThread(t) && unknown.has(t.runtime));
export function showStatus(snapshots, { live, unknown }) {
  withStatus(snapshots, live);
  for (const t of snapshots) if (t.status === "STALE" && mayHold(t, unknown)) t.status = "UNKNOWN:" + t.terminal;
  return snapshots;
}
export const unknownNote = (unknown) => (unknown?.size ? "terminals unknown (" + [...unknown].map(([name, why]) => name + ": " + why).join("; ") + ")" : null);
export async function liveThreads({ file, env, exec, sys }) {
  const { seq, threads } = look(file, (feed) => ({ seq: feed.seq(), threads: feed.threads() }));
  const seen = await liveTerminals(threads, { file, env, exec, sys });
  return { seq, threads: showStatus(threads, seen), unknown: seen.unknown };
}
function buildBriefView(snapshots, { repo = null, now = Date.now(), seq = 0, after = null, cursor, ratchet, unknown = null }) {
  const row = (t) => ({ thread: t.thread, status: t.status, repo: t.repo, cursor: cursor.get(t.thread), updated: t.updated, title: t.title });
  const pick = (filter) => selectThreads(snapshots, { filter, repo }).map(row);
  const queue = (filter) => { const all = pick(filter); return { count: all.length, top: all.slice(0, 5) }; };
  const idle = snapshots.filter((t) => (!repo || t.repo === repo) && (t.status === "OPEN" || t.status === "STALE") && !t.shell && now - Date.parse(t.updated) > IDLE_MS)
    .sort((a, b) => (a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0)).map(row);
  const observing = sortThreads(snapshots).filter((t) => (!repo || t.repo === repo) && t.observing)
    .map((t) => ({ ...row(t), head: t.evidence_head, setpoint: t.setpoint, observe_window_s: t.observe_window_s, verified_at: t.verified_at }));
  const dark = unknownNote(unknown) && { why: unknownNote(unknown), threads: sortThreads(snapshots).filter((t) => (!repo || t.repo === repo) && t.status.startsWith("UNKNOWN")).map(row) };
  return { repo, seq, ...(after !== null ? { after } : {}), ...(dark ? { unknown: dark } : {}), idle, blocked: pick("blocked"), live: pick("live"), observing, ready: queue("ready"), stale: queue("stale"), ratchet };
}

export function briefView(events, snapshots, { repo = null, now = Date.now(), seq = events.length } = {}) {
  const cursor = new Map(); for (const e of events) if (e.thread) cursor.set(e.thread, e.id);
  return buildBriefView(snapshots, { repo, now, seq, cursor, ratchet: ratchetRows(events, snapshots, { repo, now, cursor }) });
}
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
  cands.sort((a, b) => ts(b) - ts(a) || (at.get(b.verify.id) ?? 0) - (at.get(a.verify.id) ?? 0));
  const rows = [];
  for (const t of cands) {
    const r = evaluateRatchet({ thread: t, events: own.get(t.thread), now });
    if (r.trigger) rows.push({ thread: t.thread, repo: t.repo, cursor: cursor.get(t.thread), verified: t.verify.ts, title: t.title, reasons: r.reasons });
    if (rows.length === RATCHET_TOP) break;
  }
  return rows;
}
function ratchetRowsTargeted({ cands, verifies, trails, now, cursor }) {
  if (!cands.length) return [];
  const ts = (t) => Date.parse(t.verify?.ts ?? ""), at = new Map(), byRepo = new Map();
  for (const v of verifies) {
    at.set(v.id, v.seq);
    const ev = { seq: v.seq, event: { id: v.id, kind: "verify", repo: v.repo, thread: v.thread, ts: v.ts, evidence: { head: v.head, exit: v.exit, cmd: v.cmd } } };
    if (!byRepo.has(v.repo)) byRepo.set(v.repo, []);
    byRepo.get(v.repo).push(ev);
  }
  cands.sort((a, b) => ts(b) - ts(a) || (at.get(b.verify.id) ?? 0) - (at.get(a.verify.id) ?? 0));
  const rows = [];
  for (const t of cands) {
    const own = trails.get(t.thread) ?? [], rv = byRepo.get(t.repo) ?? [];
    const merged = [...own, ...rv].sort((a, b) => a.seq - b.seq).map((x) => x.event);
    const r = evaluateRatchet({ thread: t, events: merged, now });
    if (r.trigger) rows.push({ thread: t.thread, repo: t.repo, cursor: cursor.get(t.thread), verified: t.verify.ts, title: t.title, reasons: r.reasons });
    if (rows.length === RATCHET_TOP) break;
  }
  return rows;
}
export const LEADS_BYTES = 1536;
function leadLines({ repo, rows: leads }) {
  const rows = leads.map((l, i) => ({ ...l, label: leadLabel(l, i) }));
  const fits = (lines) => Buffer.byteLength(lines.join("\n")) <= LEADS_BYTES, head = `LEADS (${repo}):`;
  const line = (max) => (l) => `- ${l.terminal} [${l.label}]` + (l.you ? " (you)" : "") + (l.scope && max ? " · " + clip(l.scope, max) : "");
  for (const max of [SCOPE_MAX, 80, 40, 20, 0]) { const lines = [head, ...rows.map(line(max))]; if (fits(lines)) return lines; }
  const me = rows.findIndex((l) => l.you);
  for (let n = rows.length - 1; ; n--) {
    const kept = me < n ? rows.slice(0, n) : [...rows.slice(0, n - 1), rows[me]], lines = [head, ...kept.map(line(0)), `  +${rows.length - n} more`];
    if (n <= 1 || fits(lines)) return lines;
  }
}
export function formatBrief(view, now = Date.now()) {
  const head = [`L0 brief · ${view.repo ?? "all repos"}`, ...(view.leads ? leadLines(view.leads) : [])].join("\n");
  const tLine = (st) => (t) => "  " + [t.thread, t.lead && "[" + t.lead + "]", st && t.status, !view.repo && t.repo, "cursor:" + t.cursor, relTime(t.updated, now), clip(t.title ?? "(no intent)", 28)].filter(Boolean).join(" ");
  const obsLine = (t) => {
    const sh = t.head ? shortHead(t.head) : null;
    return "  " + [t.thread, t.lead && "[" + t.lead + "]", "@" + (sh ?? "children"), !view.repo && t.repo, t.setpoint && clip(t.setpoint, 40), "· loomr observe ok|drift " + t.thread + " --head " + (sh ?? "<sha>")].filter(Boolean).join(" ");
  };
  const seqLine = `seq ${view.seq ?? 0}`;
  let out;
  for (let cap = 8; cap >= 0; cap--) {
    const fold = (rows, total, line) => { const shown = rows.slice(0, cap); return [...shown.map(line), ...(total > shown.length ? [`  +${total - shown.length} more`] : [])]; };
    const idle = [...view.idle.slice(0, cap).map((t) => `${t.thread}(${relTime(t.updated, now)})`), view.idle.length > cap && `+${view.idle.length - cap} more`].filter(Boolean);
    const obs = view.observing ?? [];
    const rat = view.ratchet ?? [], ratchet = [...rat.slice(0, cap).map((t) => `${t.thread}(${clip(t.reasons.join("; "), 48)})`), rat.length > cap && `+${rat.length - cap} more`].filter(Boolean);
    out = [head, ...(view.idle.length ? [`IDLE ${view.idle.length}: ${idle.join(", ")}`] : []), "BLOCKED " + view.blocked.length, ...fold(view.blocked, view.blocked.length, tLine(true)), "LIVE " + view.live.length, ...fold(view.live, view.live.length, tLine(true)), ...(view.unknown ? [view.unknown.why + " " + view.unknown.threads.length, ...fold(view.unknown.threads, view.unknown.threads.length, tLine(true))] : []), ...(obs.length ? ["OBSERVING " + obs.length, ...fold(obs, obs.length, obsLine)] : []), "ready " + view.ready.count, ...fold(view.ready.top, view.ready.count, tLine(false)), "stale " + view.stale.count, ...fold(view.stale.top, view.stale.count, tLine(false)), ...(rat.length ? [`RATCHET ${rat.length}: ${ratchet.join(", ")} · loomr ratchet <T>`] : []), BRIEF_HINT, seqLine].join("\n") + "\n";
    if (Buffer.byteLength(out) <= BRIEF_BYTES) break;
  }
  return out;
}
function leadsOnline(file, { repo, scope, dir, self }) {
  const at = repo ?? self.repo ?? leadRepo(file, self.terminal) ?? scope ?? gitRepoName(dir), rows = at ? leadRoster(file, { repo: at, self }) : [];
  return rows.length > 1 || rows.some((l) => l.scope) ? { repo: at, rows } : null;
}
function markOwners(file, view, snapshots) {
  const label = ownerLabels(file, view.leads.repo, view.leads.rows), rows = [view.blocked, view.live, view.observing, view.ready.top, view.stale.top, view.unknown?.threads ?? []].flat();
  const shown = new Set(rows.map((r) => r.thread)), owners = look(file, (feed) => ownersOf(feed, snapshots.filter((t) => shown.has(t.thread))));
  for (const r of rows) r.lead = label(owners.get(r.thread));
}
export async function executeBrief({ file, repo = null, cwd = undefined, dir = cwd, lead = null, after = null, env, exec, sys, now = Date.now() }) {
  const { seq, scope, rows, verifies, trails } = look(file, (feed) => {
    const scope = cwd === undefined ? repo : lead?.repo ?? repoOfCwd(cwd, new Set(feed.repos()));
    const rows = feed.briefRows({ repo: scope, after });
    const since = now - WINDOW_DAYS * 864e5;
    const cands = rows.filter(({ snap: t }) => t.verified && !t.retired && Date.parse(t.verify?.ts ?? "") >= since);
    const candRepos = [...new Set(cands.map(({ snap: t }) => t.repo))];
    const verifies = feed.verifiesIn(candRepos);
    const trails = new Map(cands.map(({ snap: t }) => [t.thread, feed.threadEventsWithSeq(t.thread)]));
    return { seq: feed.seq(), scope, rows, verifies, trails };
  });
  const snapshots = rows.map((r) => r.snap);
  const cursor = new Map(rows.map((r) => [r.snap.thread, r.cursor]));
  const seen = await liveTerminals(snapshots, { file, env, exec, sys });
  showStatus(snapshots, seen);
  const since = now - WINDOW_DAYS * 864e5;
  const cands = snapshots.filter((t) => t.verified && !t.retired && (!scope || t.repo === scope) && Date.parse(t.verify?.ts ?? "") >= since);
  const ratchet = ratchetRowsTargeted({ cands, verifies, trails, now, cursor });
  const leads = leadsOnline(file, { repo, scope, dir, self: lead ?? { terminal: callerOf(env).terminal } });
  const view = { ...buildBriefView(snapshots, { repo: scope, now, seq, after, cursor, ratchet, unknown: seen.unknown }), ...(leads ? { leads } : {}) };
  if (leads) markOwners(file, view, snapshots);
  return { view, text: formatBrief(view, now) };
}

export const bareId = (t) => String(t ?? "").replace(/^hc:/, "");
function routeReply({ kind, role, body, summary, blockedKind }) {
  const short = clip(summary || body, 80);
  if (kind === "evidence") return { kind, lead: true, summary: short, text: `evidence ready (${short})` };
  if (kind === "blocked" && role !== LEAD_ROLE) return { kind, lead: true, summary: short, text: `BLOCKED:${blockedKind} (${short})` };
  return null;
}
const checkDraft = (fields) => { makeEvent(fields); askableHead(fields.blocked_head); };
export async function drainOutboxes(file) {
  const root = outboxRoot(file);
  if (!existsSync(root)) return null;
  openDb(file);
  return drainOutbox(root, { check: checkDraft, append: (fields) => appendEvent(file, fields.idempotency_key,
    (feed) => makeEvent(externalize(feed, { ...fields, blocked_head: askedHead(fields.blocked_kind, feed.thread(fields.thread), fields.blocked_head) }))).event });
}
export async function noticeOutboxPosts({ file, env, exec, posted }) {
  const said = [], owed = [], faults = new Set();
  if (!posted.length || env.LOOM_NO_NOTIFY === "1") return { said, owed, faults: [] };
  const snap = liveSnapshot({ file, env, exec });
  for (const e of posted) {
    try {
      const target = readThread(file, e.thread), note = target && routeReply({ kind: e.kind, role: e.role, body: e.body, summary: e.evidence?.summary || e.body, blockedKind: e.blocked_kind });
      if (note) said.push(await noticeToLead({ file, env, exec, snap, target, note, sender: null, serving: true }));
    } catch (err) { owed.push(e); faults.add(String(err?.message ?? err)); }
  }
  return { said, owed, faults: [...faults] };
}
async function noticeToLead({ file, env, exec, snap, target, note, sender, serving = serveAlive(file) }) {
  const { thread, repo, dispatcher_terminal: boss } = target, msg = `<loomr> ${thread} ${note.text} · loomr show ${thread}`;
  const dest = await snap.lead({ repo, thread, preferred: boss, since: target.dispatched_at });
  const to = dest?.to ?? boss, runtime = dest?.runtime ?? (boss ? runtimeOf(boss) : "hc");
  let why = dest ? null : snap.silent.get(runtime) ?? snap.silent.get("hc");
  if ((!dest && !why) || (sender && bareId(to) === bareId(sender))) return null;
  if (dest && serving && holds(dest.status)) why = dest.status;
  else if (dest && serving && batches(note.kind)) why = "batching";
  else if (dest) {
    const rt = makeRuntime(runtime, { env, exec }), { ok, result } = await deliverToLead({ file, repo, terminal: to, msg, send: (text) => rt.send(to, text) });
    if (ok) return "notified " + to;
    why = result.note;
  }
  if (!serving) return "lead not told: " + why;
  enqueueNotification(file, { to, runtime, thread, repo, role: "lead", kind: note.kind, summary: note.summary, text: note.text, msg });
  return `queued ${to ?? "for the lead"} (${why})`;
}
const tellLead = (job) => noticeToLead(job).catch((e) => "lead not told: " + clip(e?.message ?? e, 160));
async function isGuardedLead(file, terminal, repo) {
  try { return terminalMarkers(file).some((m) => bareId(m.terminal) === bareId(terminal) && m.repo === repo); } catch { return false; }
}
export async function headOf(exec, dir) {
  if (!dir) return null;
  const r = await exec(["git", "-C", dir, "rev-parse", "HEAD"]).catch(() => null);
  return r?.code === 0 ? String(r.stdout ?? "").trim() || null : null;
}

export const VERIFY_LIMIT_MS = 900e3, VERIFY_FAILS = 2, VERIFY_TAIL_BYTES = 1200;
const COMMIT = /^[0-9a-f]{7,64}$/, LOOMR_ENV = /^(?:FEED_|HC_|LOOMR_OUTBOX$)/;
const plainEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !LOOMR_ENV.test(k)));
const askableHead = (head) => { if (head != null && !COMMIT.test(head)) usage("a card's --head is the sha it asks about, 7 to 64 hex digits, not " + head); };
export async function runCheck(argv, { cwd, env = process.env, limitMs = VERIFY_LIMIT_MS }) {
  const cmd = argv.map(quoted).join(" "), log = join(mkdtempSync(join(tmpdir(), "loomr-verify-")), "output.log"), fd = openSync(log, "w+");
  let group = null, timer = null, expired = false, exit = null;
  try {
    try { group = spawnGroup(argv, { cwd, env: plainEnv(env), stdio: ["ignore", fd, fd] }); }
    catch (e) { fail("verify could not start " + cmd + ", nothing ran: " + firstLine(e.message) + ". -- takes the command as separate words; a shell line goes as -- sh -c '<line>'"); }
    const { child } = group;
    timer = setTimeout(() => { expired = true; group.kill(); }, limitMs);
    await child.exited;
    exit = expired ? 124 : child.exitCode ?? 128 + (osConstants.signals[child.signalCode] ?? 0);
    return { cmd, exit, expired, tail: lastBytes(fd, VERIFY_TAIL_BYTES), log: exit === 0 ? null : log };
  } finally {
    clearTimeout(timer);
    group?.kill();
    group?.release();
    closeSync(fd);
    if (!exit) rmSync(dirname(log), { recursive: true, force: true });
  }
}
const askGit = (dir, exec) => async (...args) => { const r = await exec(["git", "-C", dir, ...args]); if (r.code !== 0) throw new Error("git " + args[0] + ": " + (oneLine(r.stderr || r.stdout) || "exited " + r.code)); return String(r.stdout); };
export async function forkOf({ file, repo, dir, head, exec }) {
  const git = askGit(dir, exec), main = "refs/heads/main", since = async (tip, commit) => (await git("merge-base", tip, commit)).trim();
  const commit = (await git("rev-parse", "--verify", "--end-of-options", head + "^{commit}")).trim(), base = await since(main, commit);
  if (base !== commit) return { commit, base };
  const merges = (await git("rev-list", "--first-parent", "--merges", "--format=%P", commit + ".." + main)).split("\n").filter((l) => l && !l.startsWith("commit ")).map((l) => l.split(" "));
  const merge = merges.findLast(([, ...merged]) => merged.includes(commit));
  if (merge) return { commit, base: await since(merge[0], commit) };
  return { commit, base: look(file, (feed) => feed.forkBase(repo, commit)) };
}
export async function touchedFiles(dir, { commit, base }, exec) {
  const range = base === null ? ["--no-commit-id", "--root", "--diff-merges=first-parent", commit] : [base, commit];
  return (await askGit(dir, exec)("diff-tree", "-r", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", ...range)).split("\0").filter(Boolean);
}

export function ownsIn(feed, file, thread) {
  const t = feed.thread(thread), intent = t?.owns ? null : feed.timeline(thread).findLast((e) => e.kind === "intent");
  const owns = parseOwns({ owns: t?.owns, body: intent ? fullBody(file, intent) : null });
  return owns?.length ? owns : null;
}
export const ownsOf = (file, thread) => look(file, (feed) => ownsIn(feed, file, thread));
export function ownsBreach(thread, owns, files) {
  const out = files.filter((f) => f !== f.trim() || !owns.some((p) => coversPath(p, f)));
  return out.length ? out.length + " path(s) outside the OWNS of " + thread + ":\n" + out.map((f) => "  " + (/\s/.test(f) ? JSON.stringify(f) : f) + "\n").join("") + "OWNS: " + owns.join(", ") : null;
}
const ownsLock = (thread) => "owns:" + thread;
export const openOutbox = (file, attemptId, meta) => withLock(file, ownsLock(meta.thread), () => prepareOutbox(outboxRoot(file), attemptId, { ...meta, owns: ownsOf(file, meta.thread) ?? undefined }));
const tellOwns = (file, thread) => withLock(file, ownsLock(thread), () => {
  const owns = ownsOf(file, thread);
  refreshOutboxOwns(outboxRoot(file), thread, owns);
  return "OWNS of " + thread + ": " + owns.join(", ");
}).catch((e) => "OWNS recorded, but a confined worker's submit does not see them yet (" + clip(e?.message ?? e, 160) + "): send this decision again");
async function widenOwns({ file, caller, thread, kind, role, owns, exec }) {
  if (kind !== "decision" || role === "worker") usage("--owns on a reply goes with a lead's --kind decision only: a worker that needs another path raises blocked");
  const own = () => usage("a worker cannot widen its own OWNS: raise blocked on " + thread + " and its lead decides");
  if (caller.outbox) own();
  const added = parseOwns({ owns }), t = look(file, (feed) => threadIn(feed, thread));
  if (!added.length) usage("--owns needs at least one path");
  if (caller.thread === t.thread || (caller.terminal && t.terminal && bareId(caller.terminal) === bareId(t.terminal))) own();
  if (t.workspace === "direct") {
    const read = await loadContract(t.checkout, { exec });
    if (!read.ok && !read.missing) usage("nothing was written, " + t.thread + " works in the main checkout and its critical paths cannot be read: " + read.error);
    const hit = criticalOwned(added, read.contract?.critical ?? [CONTRACT_PATH]);
    if (hit) usage("nothing was written: --owns reaches critical " + hit + ", and " + t.thread + " works direct in the main checkout. Post that work as its own thread and launch it with --worktree");
  }
  return { workspace: t.workspace, owns: [...new Set([...(t.owns ? [] : ownsOf(file, t.thread) ?? []), ...added])] };
}
function elsewhere(cwd, worktrees) {
  const here = realPath(cwd), away = [...new Set(worktrees)].filter((dir) => dir && existsSync(dir) && !(here + "/").startsWith(realPath(dir) + "/"));
  return away.length ? ". Go where that commit is checked out: " + away.map((dir) => "cd " + quoted(dir)).join(" or ") : "";
}
async function standingTree({ exec, cwd, head, no, named }) {
  const git = async (...args) => {
    const r = await Promise.resolve().then(() => exec(["git", ...SAFE_GIT, "-C", cwd, ...args])).catch((e) => ({ code: 127, stderr: e.message }));
    return { code: r.code, out: String(r.stdout ?? "").trim(), said: firstLine(r.stderr) };
  };
  const at = await git("rev-parse", "--verify", "HEAD"), tree = at.out;
  if (at.code !== 0 || !tree) no(cwd + " is not a git checkout with a commit");
  const meant = await git("rev-parse", "--verify", head + "^{commit}");
  if (meant.code === 0 && !meant.out.startsWith(head)) named();
  const holds = await git("merge-base", "--is-ancestor", "--end-of-options", head, tree);
  if (holds.code !== 0) no("HEAD " + shortHead(tree) + " of " + cwd + " does not contain " + shortHead(head) + (holds.code === 1 ? "" : " (" + (holds.said || "git exited " + holds.code) + ")"));
  const status = await git("status", "--porcelain", "--untracked-files=normal"), dirty = status.out.split("\n").filter(Boolean);
  if (status.code !== 0) no("git status failed in " + cwd + ": " + (status.said || "exited " + status.code));
  if (dirty.length) no(dirty.length + " uncommitted path(s) in " + cwd + ", so no commit is what would run: " + clip(dirty.map((l) => l.trim()).join(", "), 160));
  return tree;
}
export async function executeVerify({ file, caller, key = null, thread = null, repo, head, argv, summary = null, setpoint = null, admit = async () => () => {}, cwd, env, exec, limitMs = VERIFY_LIMIT_MS, now = undefined }) {
  const { prior, worktrees } = look(file, (feed) => ({
    prior: key === null ? null : feed.keyed(key),
    worktrees: (thread === null ? feed.repoThreads(repo).filter((t) => sameHead(t.evidence_head, head)) : [feed.thread(thread)]).map((t) => t.worktree),
  }));
  const no = (why) => fail("verify refused, nothing ran: " + why + elsewhere(cwd, worktrees)), spent = (e) => "--idempotency-key " + key + " already names " + e.id;
  if (!argv.length) no("there is no command after --, and a verdict is the exit of a command loomr runs itself");
  const named = () => fail("verify refused, nothing ran: " + (thread === null ? "--head is " + head : "the evidence of " + thread + " names " + head) + ", no commit sha, and a name can move. " + (thread === null ? "Give the sha git rev-parse prints for it" : "Hand it back with loomr reply: its worker posts evidence again with the sha"));
  if (!COMMIT.test(head)) named();
  if (prior) {
    if (prior.kind !== "verify" || prior.thread !== thread || prior.repo !== repo || !sameHead(prior.evidence.head, head)) fail("verify refused, nothing ran: " + spent(prior) + ", which is no verify of " + shortHead(head));
    return { event: prior, duplicate: true, changes: [], log: null };
  }
  const tree = await standingTree({ exec, cwd, head, no, named });
  const touched = await forkOf({ file, repo, dir: cwd, head, exec }).then(async (fork) => {
    if (fork.base === null) throw new Error("main already holds it, and neither a merge commit nor a verify made before the merge says where its branch began: verify a head before main takes it");
    return { base: fork.base, files: await touchedFiles(cwd, fork, exec) };
  }).catch((e) => ({ base: null, files: null, why: e.message }));
  const stayInside = (feed, so) => {
    const bound = thread === null ? feed.repoThreads(repo).filter((t) => !t.retired && sameHead(t.evidence_head, head)).map((t) => t.thread) : [thread];
    const scoped = bound.map((id) => [id, ownsIn(feed, file, id)]).filter(([, owns]) => owns);
    if (scoped.length && !touched.files) fail("verify refused, " + so + ": " + scoped.map(([id]) => id).join(", ") + " has OWNS, and the files " + shortHead(head) + " touches cannot be read in " + cwd + " (" + touched.why + ")");
    const breaches = scoped.map(([id, owns]) => ownsBreach(id, owns, touched.files)).filter(Boolean);
    if (breaches.length) fail("verify refused, " + so + ": " + shortHead(head) + " touches " + breaches.join("\n") + "\nHand it back to be reverted, or widen OWNS with loomr reply <t> --kind decision --owns <paths>");
  };
  look(file, (feed) => stayInside(feed, "nothing ran"));
  const gate = await admit();
  const allowed = (feed, so) => {
    const failed = feed.failedVerifies(repo, head);
    if (failed.length >= VERIFY_FAILS) fail("verify refused, " + so + ": " + failed.length + " verifies of " + shortHead(head) + " failed since its last evidence (" + failed.map((f) => f.id + " exit " + f.exit).join(", ") + "). Hand it back with loomr reply: once its worker posts evidence again, verify again");
    gate(feed, so);
    stayInside(feed, so);
  };
  appendEvents(file, (feed) => { allowed(feed, "nothing ran"); return []; });
  const ran = await runCheck(argv, { cwd, env, limitMs });
  try {
    const after = await headOf(exec, cwd);
    if (after !== tree) throw new Exit(1, "verify wrote nothing: HEAD of " + cwd + " moved from " + shortHead(tree) + " to " + (after ? shortHead(after) : "nothing") + " while the command ran (exit " + ran.exit + "), so no one commit was measured. Run it again");
    const said = [ran.expired && "killed after " + limitMs / 1000 + "s", summary].filter(Boolean).join(" · ") || null;
    const { event, duplicate, changes } = appendAs({ file, caller, key, now: now ?? Date.now() }, (feed) => {
      allowed(feed, "nothing was written");
      return { kind: "verify", role: "system", thread, repo, evidence: { cmd: ran.cmd, exit: ran.exit, head, tree, ...(touched.base ? { base: touched.base } : {}), summary: said }, setpoint, body: ran.exit === 0 ? null : ran.tail || null };
    });
    if (duplicate) fail("verify refused, nothing was written: " + spent(event) + ", written while this command ran (exit " + ran.exit + ")");
    return { event, duplicate, changes, log: ran.log };
  } catch (e) {
    if (e instanceof Exit && ran.log) e.message += "\nlog: " + ran.log;
    throw e;
  }
}

const ROLE_CHOICES = { post: ["lead", "human"], observe: ["lead", "human"], reply: ["worker", "lead", "human"], withdraw: ["lead", "human"], supersede: ["lead", "human"], reparent: ["lead", "human"], handoff: ["lead"], stop: ["lead", "human"] };
export const pickRole = (cmd, role, fb) => (role === undefined || role === null ? fb : ROLE_CHOICES[cmd].includes(shownRole(role)) ? storedRole(role) : usage(`--role for ${cmd} must be ${ROLE_CHOICES[cmd].join("|")}`));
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

export function outboxMeta(caller, thread) {
  const meta = readOutboxMeta(caller.outbox);
  if (!meta) fail("LOOMR_OUTBOX " + caller.outbox + " has no outbox meta beside it: nothing would post it");
  if (thread !== meta.thread) usage("this outbox posts to " + meta.thread + " only, not " + thread);
  return meta;
}

export async function executeReply({ file, caller, thread, kind, role, body, blockedKind = null, blockedHead = null, options = null, recommend = null, deadEnds = null, evidence = null, owns = null,
  forEvent = null, forHead = null, unasked = false, idempotencyKey = null, rethink = null, env, exec, now = Date.now() }) {
  if ((role === undefined || role === null) && caller.terminal && !caller.outbox && thread) {
    const t = readThread(file, thread);
    if (t && bareId(caller.terminal) !== bareId(t.terminal) && (bareId(caller.terminal) === bareId(t.dispatcher_terminal) || (await isGuardedLead(file, caller.terminal, t.repo)))) { role = "lead"; kind ??= "reply"; }
  }
  if (!REPLY_KINDS.includes(kind)) usage("reply needs --kind " + REPLY_KINDS.join("|"));
  if ((kind === "blocked") !== Boolean(blockedKind)) usage("--blocked-kind goes with --kind blocked, and only there");
  askableHead(blockedHead);
  if (blockedKind === "observe_timeout") usage("--blocked-kind must be needs_input|awaiting_approval: serve alone files observe_timeout");
  role = pickRole("reply", role, "worker");
  const rework = role === LEAD_ROLE && (kind === "reply" || kind === "decision");
  if (rethink && !rework) usage("--rethink goes with a lead's --kind reply or decision only");
  const blocking = kind === "blocked", opts = replyOptions(kind, options, recommend), dead = replyDeadEnds(kind, deadEnds);
  if (!body) usage("reply needs a body (text or -)");
  const wider = owns === null ? null : await widenOwns({ file, caller, thread, kind, role, owns, exec });
  if (caller.outbox) {
    if (role !== "worker") usage("an outbox posts as its worker: drop --role " + shownRole(role));
    const draft = { kind, body, evidence, options: opts, dead_ends: dead, idempotency_key: idempotencyKey, blocked_kind: blockedKind ?? null, blocked_head: blocking ? blockedHead : null };
    const { fields, why } = outboxFields(draft, outboxMeta(caller, thread), "draft");
    if (why) usage("a confined worker's outbox does not take this, nothing was written: " + why);
    checkDraft(fields);
    return { outbox: writeOutboxDraft(caller.outbox, draft), thread };
  }
  let target = null, prevUpdated = null;
  const written = appendAs({ file, caller, key: idempotencyKey, now }, (feed) => {
    target = threadIn(feed, thread); prevUpdated = target.updated;
    if (rework) reworkGate(feed.trail(target.thread), target.thread, rethink);
    if (wider && target.workspace === "direct" && wider.workspace !== "direct") throw new Stale("nothing was written: " + target.thread + " was launched in the main checkout meanwhile. Send this decision again");
    const stale = staleApproval(target, forEvent, forHead);
    if (stale) throw new Stale(stale);
    if (unasked && target.blocked_event_id) throw new Stale("reply stale: " + target.thread + " now asks " + target.blocked_event_id + ", and this was sent as if it asked nothing");
    const approves = kind === "reply" && role === "human" && target.blocked_kind === "awaiting_approval" && saysApprove(body, target.blocked_options);
    if (approves && !(forEvent && (forHead || !target.blocked_head))) throw new Stale("approval unbound: " + target.thread + " now asks " + target.blocked_event_id + (target.blocked_head ? " about " + shortHead(target.blocked_head) : "") + ", and this answer does not say it is for that. Approve it on its card");
    return { kind, role, thread: target.thread, repo: target.repo, blocked_kind: blockedKind ?? null, body, evidence, options: opts, dead_ends: dead,
      blocked_head: askedHead(blockedKind, target, blockedHead),
      approval_of: approves ? target.blocked_event_id : null, approved_head: approves ? target.blocked_head : null, rethink, owns: wider?.owns };
  });
  const notes = wider ? [await tellOwns(file, target?.thread ?? written.event.thread)] : [];
  let delivered = null;
  if (!written.duplicate && target && env.LOOM_NO_NOTIFY !== "1") {
    const snap = liveSnapshot({ file, env, exec }), summary = evidence?.summary || body;
    try {
      let note = routeReply({ kind, role, body, summary, blockedKind });
      if (role !== "worker" && (kind === "reply" || kind === "decision")) {
        const leadAsked = role === "human" && Boolean(target.blocked_kind) && target.blocked_role === LEAD_ROLE;
        const job = execThread(target), wt = !leadAsked && !job && target.terminal && bareId(target.terminal) !== bareId(caller.terminal) ? target.terminal : null;
        let miss = job && role === LEAD_ROLE ? "an exec job reads no replies" : null;
        if (wt) {
          const rt = makeRuntime(target.runtime ?? runtimeOf(wt), { env, exec }), live = await snap.live(rt.name), dark = snap.silent.get(rt.name);
          const key = [wt, bareId(wt)].find((k) => live.has(k)), status = key === undefined ? "offline" : live.get(key);
          if (dark) miss = `not delivered to ${wt}: ${dark}`;
          else if (status === "offline" || status === "error") miss = `worker ${wt} is ${status}`;
          else {
            const sent = await rt.send(wt, workerNotice({ thread: target.thread, role, kind, summary, eventId: written.event.id }));
            if (sent.ok) {
              delivered = wt;
              notes.push("notified " + wt);
              if (rt.name === "hc" && bareId(wt) !== bareId(target.dispatcher_terminal)) {
                armWatchdog(file, { thread: target.thread, repo: target.repo, terminal: wt, eventId: written.event.id, headAtSend: await headOf(exec, target.worktree),
                  turnAtSend: (await snap.terminal(wt))?.turn ?? null, sentAt: now });
              }
            } else miss = `not delivered to ${wt}: ${sent.note}`;
          }
        }
        note = role === "human" && (kind === "decision" || !delivered) ? { kind: "reply", lead: true, summary: clip(summary, 80), text: `human ${kind === "decision" ? "decision" : "answered"} (${clip(summary, 80)})${miss ? " · " + miss : ""}` } : null;
        if (miss && !note) notes.push("recorded only, " + miss);
      }
      if (note) {
        const said = await tellLead({ file, env, exec, snap, target, note, sender: caller.terminal });
        if (said) notes.push(said);
      }
    } catch (e) { notes.push("notice failed: " + clip(e?.message ?? e, 160)); }
  }
  return { event: written.event, duplicate: written.duplicate, thread: target, prevUpdated, delivered, notes };
}

export async function executeHandoff({ file, caller, thread, to, role = null, body = null, idempotencyKey = null, env, exec, now = Date.now() }) {
  const dest = bareId(to), stored = pickRole("handoff", role, LEAD_ROLE);
  if (!dest) usage("handoff needs --to <lead-terminal>");
  const openIn = (feed) => { const t = threadIn(feed, thread); if (t.retired) usage(`retired: ${t.thread} is ${t.status}`); return t; };
  const { repo } = look(file, openIn), snap = liveSnapshot({ file, env, exec }), refuse = (why) => usage(`${dest} ${why}: nothing was written`);
  if (!(await isGuardedLead(file, dest, repo))) refuse("is not a guarded Lead of " + repo);
  const runtime = runtimeOf(dest), live = await snap.live(runtime);
  if (snap.silent.has(runtime)) refuse("may not be live, " + snap.silent.get(runtime));
  if (!live.has(dest)) refuse("is not live in " + runtime);
  const { event, duplicate } = appendAs({ file, caller: { ...caller, terminal: dest }, key: idempotencyKey, now }, (feed) => {
    const t = openIn(feed);
    return { kind: "handoff", role: stored, thread: t.thread, repo: t.repo, body };
  });
  const target = readThread(file, event.thread), summary = clip(target.title, 80);
  const said = duplicate || env.LOOM_NO_NOTIFY === "1" ? null
    : await tellLead({ file, env, exec, snap, target, note: { kind: "handoff", summary, text: `handed off to you (${summary})` }, sender: caller.terminal });
  return { event, duplicate, thread: target, to: event.terminal, notes: said ? [said] : [] };
}

const RAW_SENT = "raw_sent", RAW_KEPT = 50;
const boundTo = (threads, terminal) => threads.reduce((top, t) => (t.retired || !t.terminal || bareId(t.terminal) !== bareId(terminal) || (top && String(top.updated) > String(t.updated)) ? top : t), null);
export async function executeTalk({ file, caller, terminal, text, key = null, env, exec, now = Date.now() }) {
  let duplicate = false, target = null;
  const [talk] = appendEvents(file, (feed) => {
    duplicate = key !== null && Boolean(feed.keyed(key) || kvGet(file, RAW_SENT, terminal)?.includes(key));
    if (duplicate) return [];
    target = boundTo(feed.threads(), terminal);
    if (!target) {
      if (key !== null) kvUpdate(file, RAW_SENT, terminal, (kept) => [...(kept ?? []), key].slice(-RAW_KEPT));
      return [];
    }
    if (target.blocked_event_id) throw new Stale(target.thread + " now asks " + target.blocked_event_id + ": answer it first, nothing was sent");
    return [makeEvent({ author: caller.author, terminal: caller.terminal, idempotency_key: key, ...externalize(feed, { kind: "progress", role: "human", thread: target.thread, repo: target.repo, body: text }) }, now)];
  });
  if (duplicate) return { ok: true, duplicate, thread: null, sent: null };
  const thread = target?.thread ?? null;
  let r;
  try { r = await makeRuntime(target?.runtime ?? runtimeOf(terminal), { env, exec }).send(terminal, text); } catch (e) { r = { ok: false, note: String(e?.message ?? e) }; }
  if (r.ok) return { ok: true, duplicate, thread, sent: terminal };
  if (talk) appendAs({ file, caller: { author: "loomr", terminal: null }, key: undeliveredKey(talk.id) }, () => ({ kind: "progress", role: "system", thread, repo: target.repo, body: "not delivered to " + terminal + ": " + r.note }));
  return { ok: false, duplicate, thread, sent: null, kind: r.kind ?? null, error: r.note };
}
const threadIn = (feed, id) => { if (!id) usage("reply needs <thread>"); return feed.thread(id) ?? usage("unknown thread: " + id); };

export const unlockedBy = (changes) => changes.filter(({ before, after: t }) => !t.retired && !t.verified && t.needs.length > 0 && t.needs_open.length === 0 && (before?.needs_open.length ?? 0) > 0)
  .map((c) => c.after).sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
export async function announceUnlocked({ file, env, exec, sender, changes }) {
  const unlocked = unlockedBy(changes), lines = [];
  const snap = !unlocked.length || env.LOOM_NO_NOTIFY === "1" ? null : liveSnapshot({ file, env, exec });
  for (const t of unlocked) {
    const needs = t.needs.join(","), note = { kind: "needs_unlocked", summary: "needs " + needs + " verified", text: `needs_unlocked (needs ${needs} verified: ready to dispatch)` };
    const said = snap && (await tellLead({ file, env, exec, snap, target: t, note, sender }));
    lines.push(`unlocked ${t.thread} (needs ${needs} verified)${said ? " · " + said : ""}`);
  }
  return { unlocked, lines };
}

export function parseWitness(text) {
  if (text == null) return null;
  if (Buffer.byteLength(text) > WITNESS_BYTES) usage("--witness is at most " + WITNESS_BYTES + " bytes of JSON");
  let v;
  try { v = JSON.parse(text); } catch (e) { usage("--witness is not valid JSON: " + e.message); }
  const no = witnessProblem(v);
  return no ? usage("--" + no) : v;
}
const observeRefusal = (t, verdict, head) =>
  !t.setpoint ? "thread " + t.thread + " has no setpoint to observe: post it with --setpoint"
    : t.retired ? "thread " + t.thread + " is retired: " + t.status
    : !t.evidence_head ? "thread " + t.thread + " has no evidence head to observe: file and verify evidence naming the head it runs first"
    : !sameHead(head, t.evidence_head) ? "stale observation: --head " + head + " is not the evidence head " + shortHead(t.evidence_head) + " of " + t.thread
    : !t.verified ? "thread " + t.thread + " is not verified at " + shortHead(t.evidence_head) + ", so there is nothing to observe yet: " + t.status
    : verdict === "ok" && !awaitsObservation(t) ? "thread " + t.thread + " is already observed ok at " + shortHead(t.evidence_head) : null;

export async function executeObserve({ file, caller, verdict, thread, head, summary = null, deadEnds = null, witness = null, url = null, role = null, idempotencyKey = null, env, exec, now = Date.now() }) {
  if (verdict !== "ok" && verdict !== "drift") usage("observe takes ok|drift <thread>");
  if (caller.outbox) usage("a confined worker does not observe its own work: a fresh-context observer, a human or a monitor does");
  if (!thread) usage("observe " + verdict + " needs <thread>");
  if (!/^[0-9a-z]{7,64}$/i.test(head ?? "")) usage("observe needs --head <sha>: the observed head, 7 to 64 letters and digits");
  if (deadEnds && (verdict !== "drift" || deadEnds.length > 1)) usage("--dead-end goes once, with observe drift only");
  const said = summary?.trim(), dead = deadEnds?.[0].trim(), link = url?.trim(), proof = parseWitness(witness), kind = "observe_" + verdict;
  if (said === "" || said?.length > OBSERVE_SUMMARY_CHARS) usage("--summary is 1 to " + OBSERVE_SUMMARY_CHARS + " characters");
  if (dead === "") usage("--dead-end needs a non-empty text");
  if (link === "") usage("--url needs a non-empty url or path");
  const by = pickRole("observe", role, LEAD_ROLE);
  if (verdict === "ok" && !said) usage("observe ok needs --summary: what was seen in the running system");
  if (verdict === "ok" && !link && !Object.keys(proof ?? {}).length) usage("observe ok needs proof: --witness <json object with what was measured> or --url <link to it>");
  let before = null;
  const found = readThread(file, thread) ?? usage("unknown thread: " + thread);
  if (!idempotencyKey && (!found.setpoint || !sameHead(head, found.evidence_head))) usage(observeRefusal(found, verdict, head));
  const key = idempotencyKey ?? ["observe", verdict, found.thread, shortHead(head).toLowerCase(), ...(verdict === "ok" ? [found.verify?.id] : [])].join(":");
  const written = appendAs({ file, caller, key, now }, (feed) => {
    before = feed.thread(found.thread);
    const no = observeRefusal(before, verdict, head);
    if (no) usage(no);
    return { kind, role: by, thread: before.thread, repo: before.repo, body: null, head: before.evidence_head, dead_end: dead ?? null, witness: proof, url: link ?? null,
      summary: said ?? clip("setpoint missed: " + before.setpoint, OBSERVE_SUMMARY_CHARS / 2 - 1) };
  });
  if (written.duplicate && (written.event.kind !== kind || written.event.thread !== found.thread || !sameHead(written.event.head, head)))
    usage("--idempotency-key " + key + " already names " + written.event.id + ", which is no " + kind + " of " + found.thread + " at " + shortHead(head));
  const after = readThread(file, found.thread), notes = [after.thread + " is " + after.status];
  if (written.duplicate) return { event: written.event, duplicate: true, thread: after, notes, unlocked: [] };
  if (verdict === "ok") {
    const { unlocked, lines } = await announceUnlocked({ file, env, exec, sender: caller.terminal, changes: written.changes });
    return { event: written.event, duplicate: false, thread: after, notes: [...notes, ...lines], unlocked: unlocked.map((t) => t.thread) };
  }
  if (after.blocked_kind !== "observe_breaker" && env.LOOM_NO_NOTIFY !== "1") {
    const short = clip(dead ?? written.event.summary, 80), note = { kind, summary: short, text: `observe_drift @${shortHead(written.event.head)} (${short}): rework needed, dead end pinned` };
    const told = await tellLead({ file, env, exec, snap: liveSnapshot({ file, env, exec }), target: after, note, sender: caller.terminal });
    if (told) notes.push(told);
  }
  return { event: written.event, duplicate: false, thread: after, notes, unlocked: [] };
}

export const observeExpired = (t, now) => Boolean(t.observing && t.observe_window_s && t.verified_at && now - Date.parse(t.verified_at) > t.observe_window_s * 1000);
export function tickObserveTimeouts({ file, now = Date.now(), rest = () => {} }) {
  const due = (feed) => feed.threads().filter((t) => observeExpired(t, now)).map((t) => ({ t, key: ["observe_timeout", t.thread, t.evidence_head ? t.verify.id : "children:" + t.verified_at].join(":") })).filter(({ key }) => !feed.keyed(key));
  const { ripe, next } = look(file, (feed) => ({ ripe: due(feed).length, next: feed.threads().filter((t) => t.observing && t.observe_window_s && t.verified_at).map((t) => Date.parse(t.verified_at) + t.observe_window_s * 1000 + 1).filter((at) => at > now) }));
  if (!ripe) { rest(Math.min(...next)); return []; }
  return appendEvents(file, (feed) => due(feed).map(({ t, key }) => makeEvent({ kind: "blocked", blocked_kind: "observe_timeout", role: LEAD_ROLE, author: "loomr", thread: t.thread, repo: t.repo, idempotency_key: key, blocked_head: t.evidence_head,
    body: `No observation of ${t.evidence_head ? shortHead(t.evidence_head) : "its children"} arrived within ${t.observe_window_s}s of its verify. Setpoint: ${t.setpoint}. Check it, then run loomr observe ok|drift ${t.thread} --head <sha>; a new verify of the same head restarts the window.` }, now)));
}

const LAUNCHED = "observe_launched", SEAT_MS = 10_000, SEAT_IDLE_MS = 600_000;
const observeKey = (t) => [t.thread, shortHead(t.evidence_head), t.verify?.id ?? ""].join(":");
const offTerminal = ({ HC_TERMINAL_ID: _hc, REX_BLOCK: _rex, ...rest }) => rest;
function observerEnv({ env, file, t }) {
  return { ...offTerminal(env), FEED_FILE: resolve(file), LOOMR_THREAD: t.thread, LOOMR_HEAD: t.evidence_head, LOOMR_SETPOINT: t.setpoint, LOOMR_REPO: t.repo, ...(t.observe_window_s ? { LOOMR_OBSERVE_WINDOW_S: String(t.observe_window_s) } : {}) };
}
function startObserver({ command, cwd, env, thread, spawn }) {
  const failed = (why) => console.error("loomr observe " + thread + ": the observer " + why);
  try {
    const child = spawn(["sh", "-c", command], { cwd, env, detached: true, stdio: ["ignore", "inherit", "inherit"] });
    child?.unref?.();
    Promise.resolve(child?.exited).then((code) => { if (code) failed("exited " + code); }, (e) => failed("failed: " + (e?.message ?? e)));
  } catch (e) { failed("did not start: " + (e?.message ?? e)); }
}
export async function tickObserveLaunch({ file, repos, env = process.env, exec = spawnExec, spawn = Bun.spawn, liveHead = null, now = Date.now(), rest = () => {} }) {
  const waiting = readThreads(file).filter((t) => !t.retired && t.setpoint && t.evidence_head && awaitsObservation(t));
  const current = new Set(waiting.map(observeKey)), before = new Set(kvKeys(file, LAUNCHED));
  kvDrop(file, LAUNCHED, [...before].filter((k) => !current.has(k)));
  const seats = new Map(), launched = [], faults = new Set();
  const hasLiveHead = typeof liveHead === "string" && liveHead.length > 0;
  const seatOf = async (cwd) => {
    const read = cwd ? await loadContract(cwd, { exec }) : null;
    if (!read?.contract?.observe) return null;
    const known = hasLiveHead
      ? await exec(["git", "-C", cwd, "rev-parse", "--verify", "--quiet", "--end-of-options", liveHead + "^{commit}"]).catch(() => null)
      : null;
    return { cwd, command: read.contract.observe, checkLiveHead: known?.code === 0 };
  };
  const liveReady = async (seat, targetHead) => {
    if (!seat.checkLiveHead) return true;
    if (liveHead === targetHead || liveHead.startsWith(targetHead)) return true;
    const anc = await exec(["git", "-C", seat.cwd, "merge-base", "--is-ancestor", "--end-of-options", targetHead, liveHead]).catch(() => null);
    return anc?.code === 0;
  };
  for (const t of waiting) {
    const key = observeKey(t);
    if (!t.observing || before.has(key)) continue;
    if (!seats.has(t.repo)) {
      const cwd = await repos(t.repo).catch((e) => { faults.add(t.repo + " has no checkout to observe from: " + String(e?.message ?? e)); return null; });
      seats.set(t.repo, await seatOf(cwd).catch(() => null));
    }
    const seat = seats.get(t.repo);
    if (!seat || !(await liveReady(seat, t.evidence_head)) || !kvClaim(file, LAUNCHED, key, new Date(now).toISOString())) continue;
    startObserver({ ...seat, env: observerEnv({ env, file, t }), thread: t.thread, spawn });
    launched.push({ thread: t.thread, head: t.evidence_head, verify: t.verify?.id ?? null });
  }
  if (faults.size) throw new Error([...faults].join("; "));
  const seatless = waiting.filter((t) => t.observing && !before.has(observeKey(t)));
  rest(Math.min(...seatless.map((t) => now + patience(now - (Date.parse(t.verified_at) || now), SEAT_MS, SEAT_IDLE_MS))));
  return launched;
}

const AUTO_REVIEW = "auto_review", REVIEWER = "reviewer";
export const REVIEW_RETRY_MS = 300_000, REVIEW_FRESH_MS = 24 * 3600e3, REVIEW_LIMIT_MS = 120_000;
const reviewBrief = (t, { root, head }) => [
  "Read-only review of thread " + t.thread + " (" + t.repo + "): " + (t.title ?? t.thread),
  "Checkout: " + root + (t.worktree ? " · author's worktree: " + t.worktree : ""),
  "Head: " + head,
  "Intent: loomr show " + t.thread + " --full",
  "Diff: git diff --merge-base main " + head,
  "",
  "Review that diff against the intent. Change no file, commit nothing, and do not run loomr submit.",
  "Finish with exactly one report, and no --head on it, because a review delivers no commit:",
  "loomr reply " + reviewId(t) + ' --kind evidence --summary "<PASS|BLOCKED: the finding that decides it>" "<each finding with file:line>"',
].join("\n");
const reviewId = (t) => t.thread + "-review-" + shortHead(t.evidence_head);
async function runLoomr(args, { env, cwd }) {
  const child = Bun.spawn([...selfArgv(), ...args], { env, cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: REVIEW_LIMIT_MS, killSignal: "SIGKILL" });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code: child.exitCode, stdout, stderr };
}
async function startReview(t, { file, repos, env, exec }) {
  const cwd = t.worktree && existsSync(t.worktree) ? t.worktree : await repos(t.repo);
  if (!cwd) return { done: false, skipped: "no checkout here" };
  const git = (...args) => exec(["git", ...SAFE_GIT, "-C", cwd, ...args]);
  const read = async (...args) => { const r = await git(...args); if (r.code !== 0) throw new Error("git " + args[0] + " failed in " + cwd + ": " + (firstLine(r.stderr) || "exited " + r.code)); return String(r.stdout); };
  const { mainCheckout } = await import("./launch.js"), root = await mainCheckout(cwd, (dir, args) => exec(["git", ...SAFE_GIT, "-C", dir, ...args]));
  if (!root) throw new Error("git finds no checkout at " + cwd);
  const known = await git("rev-parse", "--verify", "--quiet", "--end-of-options", t.evidence_head + "^{commit}");
  if (known.code !== 0) return { skipped: "no commit" };
  const head = String(known.stdout).trim(), base = (await read("merge-base", "main", head)).trim();
  const files = (await read("diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", base, head)).split("\0").filter(Boolean);
  if (!files.length) return { skipped: "no change against main" };
  if (classifyFiles(files) === "docs") return { skipped: "docs" };
  const { contract } = await loadContract(root, { exec }), id = reviewId(t);
  const r = await runLoomr(["post", "--repo", t.repo, "--thread", id, "--parent", t.thread, "--title", "Review " + shortHead(head) + ": " + clip(t.title ?? t.thread, 120), "--body", reviewBrief(t, { root, head }),
    ...(contract?.require_setpoint ? ["--setpoint", "The review verdict on " + shortHead(head) + " is filed"] : []),
    "--launch", "--worker", REVIEWER, "--no-worktree", "--repo-dir", root, "--idempotency-key", AUTO_REVIEW + ":" + id],
  { cwd: root, env: { ...offTerminal(env), FEED_FILE: resolve(file), FEED_AUTHOR: "loomr", FEED_TERMINAL: t.dispatcher_terminal ?? "" } });
  if (r.code !== 0) throw new Error(firstLine(r.stderr || r.stdout) || "loomr post " + (r.code === null ? "timed out" : "exited " + r.code));
  return { launched: true };
}
let reviewer = {};
function reviewerOf(env) {
  const path = configPath(env), at = steadyStamp([path]);
  if (at === null || reviewer.path !== path || reviewer.at !== at) reviewer = { path, at, profile: workerProfiles(readConfig(path)).find((w) => w.name.toLowerCase() === REVIEWER) };
  return reviewer.profile;
}
export async function tickAutoReview({ file, repos = async () => null, env = process.env, exec = spawnExec, now = Date.now() }, rest = () => {}) {
  const launched = [], faults = [], profile = reviewerOf(env);
  if (!profile?.auto) return { launched, faults };
  const marks = kvAll(file, AUTO_REVIEW), reviews = new Set(marks.map((mark) => mark.review));
  const keyOf = (t) => t.thread + ":" + t.evidence_head, due = (mark) => !mark || (!mark.done && now - mark.at >= REVIEW_RETRY_MS);
  const waiting = readThreads(file).filter((t) => !t.retired && !t.verified && COMMIT.test(t.evidence_head ?? "") && !reviews.has(t.thread) && now - Date.parse(t.delivered_at ?? t.updated) < REVIEW_FRESH_MS && due(kvGet(file, AUTO_REVIEW, keyOf(t))));
  if (!waiting.length) { rest(Math.min(...marks.filter((m) => !m.done).map((m) => m.at + REVIEW_RETRY_MS).filter((at) => at > now))); return { launched, faults }; }
  try { profileSkills(profile, env); } catch (e) { return { launched, faults: ["auto review: " + e.message] }; }
  for (const t of waiting) {
    const key = keyOf(t), mark = { at: now, review: reviewId(t) };
    let mine = false;
    kvUpdate(file, AUTO_REVIEW, key, (held) => ((mine = due(held)) ? mark : undefined));
    if (!mine) continue;
    let end;
    try { end = { done: true, ...(await startReview(t, { file, repos, env, exec })) }; }
    catch (e) { end = { error: clip(e?.message ?? e, 200) }; faults.push("auto review of " + t.thread + ": " + end.error); }
    kvUpdate(file, AUTO_REVIEW, key, () => ({ ...mark, ...end }));
    if (end.launched) launched.push({ thread: t.thread, head: t.evidence_head, review: mark.review });
  }
  return { launched, faults };
}

export const START_GRACE_MS = 2 * PS_WAIT_MS, TTL_GRACE_MS = 10_000;
const START_WAIT_MS = PS_WAIT_MS + 5000, START_POLL_MS = 20, TAIL_LINES = 10, CMD_CHARS = 200;
const jobLock = (thread) => "exec:" + thread;
const jobOf = (file, thread) => look(file, (feed) => {
  const t = feed.thread(thread), events = t ? feed.timeline(thread) : [];
  return { t, end: endOf(events), order: events.findLast((e) => e.assignee?.terminal === execTerminal(thread)) ?? null };
});
const lasted = (meta, now) => age(new Date(meta.started_ms).toISOString(), now);
const failure = (why, log, lines = lastLines(log, TAIL_LINES)) => ({ kind: "blocked", blocked_kind: "needs_input", body: [why, ...lines, "log: " + log].join("\n") });
function outcomeOf(meta, cmd, now) {
  const took = lasted(meta, now);
  if (meta.state === "expired") return failure("exec stopped at its ttl of " + meta.ttl_s + "s", meta.log_path);
  if (meta.state !== "exited") return failure("exec lost after " + took + ": its supervisor, pid " + meta.pid + ", ended without a report", meta.log_path);
  if (meta.exit !== 0) return failure("exec failed: exit " + meta.exit + " after " + took, meta.log_path);
  return { kind: "evidence", body: "exec done after " + took + "\nlog: " + meta.log_path, evidence: { cmd: clip(cmd, CMD_CHARS), exit: 0, head: null, summary: meta.last_line ?? "no output", ...(meta.url ? { url: meta.url } : {}) } };
}
function writeEnd({ file, env, thread, token, now, by = {}, sender = null }, fields) {
  let end = null;
  const [event] = appendEvents(file, (feed) => {
    end = endOf(feed.timeline(thread));
    if (end) return [];
    const t = feed.thread(thread), boss = t.dispatcher_terminal, summary = fields.evidence?.summary || firstLine(fields.body);
    const note = routeReply({ kind: fields.kind, role: "worker", body: fields.body, summary, blockedKind: fields.blocked_kind }) ?? { kind: "stopped", summary: clip(summary, 80), text: clip(summary, 80) };
    const made = makeEvent({ author: "exec", role: "worker", terminal: execTerminal(thread), ...by, thread, repo: t.repo, idempotency_key: doneKey(thread, token), ...externalize(feed, fields) }, now);
    if (!t.retired && env.LOOM_NO_NOTIFY !== "1" && !(sender && bareId(sender) === bareId(boss)))
      enqueueNotification(file, { to: boss, runtime: boss ? runtimeOf(boss) : "hc", thread, repo: t.repo, kind: note.kind, summary: note.summary, text: note.text, msg: `<loomr> ${thread} ${note.text} · loomr show ${thread}`, ts: new Date(now).toISOString() });
    return [made];
  });
  return { event: end ?? event, duplicate: end !== null };
}
async function endJob({ file, thread, env, sys, by = null, sender = null, why = null, expired = false }) {
  const { end, order } = jobOf(file, thread), meta = readMeta(file, thread);
  if (end) return { event: end, duplicate: true };
  const seen = meta ? vitals(meta, await sys.table()) : "gone", over = Boolean(meta) && meta.state !== "running";
  if (seen === "unknown") throw new Exit(1, "nothing was signalled: ps did not answer, so pid " + meta.pid + " of " + thread + " cannot be told from another process");
  if (seen === "alive" && !by && !expired) return null;
  const left = seen === "gone" ? [] : await endGroup(meta.pgid, { sys });
  if (left?.length) throw new Exit(1, thread + " still runs after SIGKILL: pid " + left.join(", "));
  const now = sys.now(), at = { file, env, thread, token: meta?.start_token ?? "unstarted", now, ...(by && !over ? { by, sender } : {}) };
  const last = meta && { ...(readMeta(file, thread) ?? meta), state: over ? meta.state : expired ? "expired" : !by ? "lost" : seen === "gone" ? "reaped" : "stopped" };
  const stopped = ["exec " + (why ?? "stopped by " + by?.author), !meta ? "it had not started" : seen === "gone" ? "it was gone already, nothing was signalled" : "after " + lasted(meta, now), last?.last_line].filter(Boolean).join(" · ");
  const done = writeEnd(at, by && !over ? { kind: "progress", body: stopped } : meta ? outcomeOf(last, order.body, now) : failure("exec did not start: " + (why ?? "no supervisor reported"), jobFiles(file, thread).log));
  if (last) writeMeta(file, last);
  return done;
}
async function tellOwed({ file, env, exec, sys }) {
  if (serveAlive(file)) return [];
  try { return (await flushNotifyQueue({ file, env, exec, now: sys.now(), idleBatchMs: 0 })).faults ?? []; } catch (e) { return [String(e?.message ?? e)]; }
}

export function execOrder({ exec: cmd, cwd, url, ttl }, base) {
  const dir = resolve(base, cwd ?? "."), link = url === undefined ? null : hrefOf(url.trim());
  if (!cmd.trim()) usage("--exec needs a command");
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) usage("--cwd is not a directory: " + dir);
  if (ttl !== undefined && !/^[1-9]\d{0,8}$/.test(ttl)) usage("--ttl must be a whole number of seconds, 1 or more");
  if (url !== undefined && !link) usage("--url must be an http(s) link: " + url);
  return { cmd, cwd: dir, url: link, ttl_s: ttl === undefined ? null : Number(ttl) };
}
export async function executeExec({ file, caller, key = null, cmd, cwd, url = null, ttl_s = null, env, exec, sys = machine, now = Date.now() }, intentOf) {
  let prior = null;
  const [event] = appendEvents(file, (feed) => {
    prior = key === null ? null : feed.keyed(key);
    if (prior) return [];
    const intent = intentOf(feed), { thread, repo } = intent, order = { kind: "dispatch", role: LEAD_ROLE, thread, repo, body: cmd, assignee: { worker: "exec", terminal: execTerminal(thread) } };
    if (jobNameProblem(thread)) usage(jobNameProblem(thread));
    if (existsSync(jobFiles(file, thread).meta)) usage("an exec job's files are there already: " + jobFiles(file, thread).meta);
    return [[intent, key], [order, key && key + ":dispatch"]].map(([fields, k]) => makeEvent({ author: caller.author, terminal: caller.terminal, idempotency_key: k, ...externalize(feed, fields) }, now));
  });
  if (prior) return { event: prior, duplicate: true, pid: null };
  const { thread } = event, at = { file, thread, env, sys };
  const unstarted = async (why) => {
    const { event: said } = await withLock(file, jobLock(thread), () => endJob({ ...at, why }));
    await tellOwed({ file, env, exec, sys });
    throw new Exit(1, thread + " is posted, and its command did not start: " + why + ". It is blocked (" + said.id + "); log: " + jobFiles(file, thread).log);
  };
  let child, code = null;
  try { child = launchJob({ file, thread, cwd, env: { ...offTerminal(env), FEED_FILE: resolve(file) }, url, ttl_s, sys }); } catch (e) { return unstarted(firstLine(e?.message ?? e)); }
  child.exited.then((c) => { code = c; });
  for (const until = sys.clock() + START_WAIT_MS; sys.clock() < until; await sys.sleep(START_POLL_MS)) {
    const left = code;
    if (readMeta(file, thread)?.pid === child.pid) break;
    if (left !== null) return unstarted(lastLines(jobFiles(file, thread).log, 1)[0] ?? "its supervisor exited " + left);
  }
  return { event, duplicate: false, pid: child.pid, log: jobFiles(file, thread).log };
}
export async function superviseExec({ file, thread, url = null, ttl_s = null, cwd, env, exec, sys = machine }) {
  sys.shrug(["SIGTERM", "SIGINT", "SIGHUP"]);
  const me = (await sys.table())?.get(sys.pid);
  const { meta, order } = await withLock(file, jobLock(thread), () => {
    const { t, end, order } = jobOf(file, thread), prior = readMeta(file, thread);
    const no = !execThread(t) ? "is no open exec thread" : end ? "ended already (" + end.id + ")" : prior ? "was started already, pid " + prior.pid : !me ? "has no supervisor: ps gave no start time for pid " + sys.pid
      : me.pgid !== sys.pid ? "is started by loomr post --exec, which gives it a process group of its own" : null;
    if (no) throw new Exit(1, thread + " " + no);
    const meta = { thread, pid: sys.pid, pgid: sys.pid, start_token: me.born, started_ms: sys.now(), last_line: null, last_output_ms: null, log_path: jobFiles(file, thread).log, url, ttl_s, state: "running", child: null };
    writeMeta(file, meta);
    return { meta, order };
  });
  let left = null, done = null;
  try { await watchJob(meta, { file, cmd: fullBody(file, order), cwd, env: plainEnv(env), sys }); } finally { left = await endGroup(meta.pgid, { sys, spare: sys.pid }); }
  const unlock = tryLock(file, jobLock(thread));
  if (unlock) try { done = writeEnd({ file, env, thread, token: meta.start_token, now: sys.now() }, outcomeOf(meta, order.body, sys.now())); } finally { unlock(); }
  if (done && !done.duplicate) await tellOwed({ file, env, exec, sys });
  if (left?.length !== 0) sys.signal(-meta.pgid, "SIGKILL");
  return done;
}
export async function stopExec({ file, thread, caller, role = LEAD_ROLE, why = null, env, exec, sys = machine }) {
  const { t, order } = jobOf(file, thread);
  if (!t) usage("unknown thread: " + thread);
  if (!order) usage(thread + " runs no exec job: loomr stop ends what loomr post --exec started");
  const done = await withLock(file, jobLock(thread), () => endJob({ file, thread, env, sys, why, by: { author: caller.author, role, terminal: caller.terminal }, sender: caller.terminal }));
  if (!done.duplicate) await tellOwed({ file, env, exec, sys });
  return done;
}
export async function reapExecs({ file, env, sys = machine, over = new Set(), rest = () => {} }) {
  const threads = new Map(readThreads(file).map((t) => [t.thread, t])), now = sys.now(), ended = [], faults = new Set();
  const jobs = [...new Set([...[...threads.values()].filter(execThread).map((t) => t.thread), ...jobNames(file).filter((id) => threads.has(id))])].filter((id) => !over.has(id));
  let table;
  for (const thread of jobs) {
    const t = threads.get(thread), open = execThread(t), meta = readMeta(file, thread);
    const { end, order } = jobOf(file, thread);
    if (end || !order || (!open && !meta)) { over.add(thread); continue; }
    if (meta) table ??= await sys.table();
    const seen = meta ? vitals(meta, table) : now - Date.parse(t.dispatched_at) > START_GRACE_MS ? "gone" : "alive";
    const expired = seen === "alive" && Boolean(meta?.ttl_s) && now - meta.started_ms > meta.ttl_s * 1000 + TTL_GRACE_MS;
    if (seen === "unknown") { faults.add("ps did not answer: exec jobs are unwatched"); continue; }
    if (seen === "alive" && open && !expired) continue;
    const unlock = tryLock(file, jobLock(thread));
    if (!unlock) continue;
    try {
      const done = await endJob({ file, thread, env, sys, expired, ...(open ? {} : { by: { author: "loomr", role: "system" }, why: "stopped: its thread moved on" }) });
      if (done && !done.duplicate) ended.push(done.event);
    } catch (e) { faults.add(String(e?.message ?? e)); } finally { unlock(); }
  }
  if (jobs.every((id) => over.has(id))) rest(Infinity);
  return { ended, faults: [...faults] };
}
