import { statSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { makeRuntime, runtimeOf, spawnExec } from "./runtime.js";
import { armWatchdog, classifyInterrupt, deliverToLead, enqueueNotification, holds, liveSnapshot, serveAlive, workerNotice } from "./notify-queue.js";
import { isOrchestrator } from "./registry.js";
import { clip, oneLine, isLive, viewedThreads } from "../mods/spec01-panel/panel.js";
import { evaluateRatchet, reworkRoundsOf, breakerRefusal, REWORK_LIMIT, RETHINK_MIN, WINDOW_DAYS } from "./ratchet.js";
import { LEAD_ROLE, storedRole, shownRole, AUTO_TIERS, RETIRE_KINDS, IDLE_MS, DEFAULT_FILE, refusesApproval, Exit, newEventId, makeEvent, readEvents, sha256, preview, externalize, fullBody, appendEvent, shortHead, sameHead, expansions, foldThreads, threadStatus, withStatus, parseDuration, pruneCandidates, liveCandidates, sortThreads, FILTERS, selectThreads, relTime, fmtElapsed, repoOfCwd, staleApproval } from "./ledger.js";
import { decisionOf } from "./config.js";

const fail = (m) => { throw new Exit(2, m); };
export const usage = (m) => { throw new Exit(2, m, true); };
export const BRIEF_BYTES = 3072, SHOW_TAIL = 3;
export const BRIEF_HINT = "L1: loomr show <T> --since <cursor> · L2: loomr body <event_id>";
// A human answer named a question, or a head, the thread no longer asks about: nothing is written.
export class Stale extends Exit { constructor(message) { super(2, message); this.stale = true; } }
export function workerClockLine(t, now = Date.now(), prevUpdated = t?.updated) {
  if (!t?.dispatched_at) return null;
  const elapsed = now - Date.parse(t.dispatched_at), idle = prevUpdated ? now - Date.parse(prevUpdated) : 0;
  if (!Number.isFinite(elapsed) || !Number.isFinite(idle)) return null;
  return `clock ${new Date(now).toISOString()} · elapsed ${fmtElapsed(elapsed)} · idle ${fmtElapsed(idle)}${idle >= 45 * 60e3 ? " · cache-ttl near 1h: report progress or close out" : ""}`;
}

const verifyTag = (v) => (v ? `v:${shortHead(v.head)}${v.exit === 0 ? "✓" : "✗"}` : null);
const needsTag = (t) => t.needs.length && "needs:" + t.needs.map((k) => k + (k in t.needs_retired ? "⊘" + (t.needs_retired[k] ? "→" + t.needs_retired[k] : "") : t.needs_open.includes(k) ? "✗" : "✓")).join(",");
export const formatLsLine = (t, now = Date.now()) => [
  t.thread, t.status, t.repo, t.parent_thread && "^" + t.parent_thread, needsTag(t),
  t.terminal && FILTERS.open(t) && !isLive(t) && "@" + t.terminal,
  verifyTag(t.verify), relTime(t.updated, now), clip(t.title ?? "(no intent)", 40), t.blocked_kind && "⟂ " + clip(t.blocked_reason, 36),
].filter(Boolean).join(" ");
export function formatLs(shown, now = Date.now(), hidden = 0) {
  const c = (p) => shown.filter((t) => t.status.startsWith(p)).length;
  return [`${shown.length} threads · blocked ${c("BLOCKED")} · live ${c("LIVE")} · open ${shown.filter(FILTERS.open).length}${hidden ? ` · ${hidden} retired hidden, --all shows them` : ""}`, ...shown.map((t) => formatLsLine(t, now))].join("\n") + "\n";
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
// Threads verified in the ratchet window whose history struck (cli/ratchet.js evaluateRatchet), newest verify first, at most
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

export function threadDocs(events, threads) {
  const by = new Map(threads.map((t) => [t.thread, { id: t.thread, ts: t.updated, title: t.title ?? "", meta: [t.repo, t.worker, t.terminal, t.parent_thread].filter(Boolean).join(" "), body: [], exact: [t.thread] }]));
  for (const e of events) {
    const d = by.get(e.thread); if (!d) continue;
    if (e.body) d.body.push(e.body);
    if (e.evidence) { d.body.push([e.evidence.cmd, e.evidence.summary].filter(Boolean).join(" ")); if (e.evidence.head) d.exact.push(e.evidence.head); }
  }
  return by.size ? [...by.values()].map((d) => ({ ...d, body: d.body.join("\n") })) : [];
}
export function threadView(events, snapshots, thread, since = null) {
  const own = events.filter((e) => e.thread === thread);
  if (!own.length) usage("unknown thread: " + thread);
  let shown = own;
  if (since) { const at = own.findIndex((e) => e.id === since); if (at < 0) usage(`event ${since} is not in thread ${thread}`); shown = own.slice(at + 1); }
  return { thread: snapshots.find((t) => t.thread === thread), events: shown, cursor: own.at(-1).id };
}
const KEEP_KINDS = new Set(["intent", "dispatch", "decision"]);
export function formatShow({ thread: t, events, cursor }, { since = null, now = Date.now(), full = false, workerThread = null } = {}) {
  const lines = [
    [t.thread, t.status, t.repo, t.parent_thread && "^" + t.parent_thread, needsTag(t), t.children.length && "children:" + t.children.join(","), verifyTag(t.verify), relTime(t.updated, now)].filter(Boolean).join(" "),
    "# " + (t.title ?? "(no intent)"),
  ];
  if (t.dead_ends.length) lines.push("Dead ends:", ...t.dead_ends.map((d) => "- " + (full ? oneLine(d.text) : clip(d.text, 200)) + " (" + d.author + " " + d.id + ")"));
  let cut = 0, hiddenBytes = 0;
  events.forEach((e, i) => {
    lines.push([e.id, relTime(e.ts, now), `[${shownRole(e.role)}/${e.kind}]`, e.author + (e.terminal ? "@" + e.terminal : ""), e.blocked_kind, e.blocked_head && "@" + shortHead(e.blocked_head), e.approval_of && "approves " + e.approval_of + (e.approved_head ? "@" + shortHead(e.approved_head) : ""), e.assignee && "→ " + e.assignee.worker + (e.assignee.terminal ? "@" + e.assignee.terminal : ""), e.successor && "→ " + e.successor, e.kind === "reparent" && "→ ^" + (e.parent_thread ?? "none")].filter(Boolean).join(" "));
    if (e.body) {
      const kept = KEEP_KINDS.has(e.kind) || i >= events.length - SHOW_TAIL;
      const total = !full && e.body_ref ? e.body_ref.bytes : Buffer.byteLength(e.body);
      const text = full ? e.body : kept ? preview(e.body, 12, 1200) : clip(e.body, 100);
      const hidden = text === e.body && (full || !e.body_ref) ? 0 : Math.max(0, total - Buffer.byteLength(text));
      const more = hidden ? `⋯ +${hidden}B · feed body ${e.id}` : null;
      lines.push(kept ? text.split("\n").map((l) => "  " + l).join("\n") + (more ? "\n  " + more : "") : "  " + text + (more ? " " + more : ""));
      if (hidden) { cut++; hiddenBytes += hidden; }
    }
    if (e.options) lines.push("  options: " + e.options.map((o) => o.label + (o.recommended ? " (recommended)" : "")).join(" | "));
    if (e.evidence) { const ev = e.evidence; lines.push("  ⊢ " + [ev.cmd && "$ " + ev.cmd, ev.exit !== null && "exit " + ev.exit, ev.head && "@" + shortHead(ev.head), ev.summary, ev.url && "🔗 " + ev.url].filter(Boolean).join(" · ")); }
  });
  if (!events.length) lines.push(`(no events after ${since})`);
  if (cut) lines.push(`⋯ ${cut} of ${events.length} bodies cut, ${hiddenBytes}B hidden · all: feed show ${t.thread} --full · one: feed body <id>`);
  const clock = workerThread === t.thread && workerClockLine(t, now);
  if (clock) lines.push(clock);
  return [...lines, "cursor " + cursor].join("\n") + "\n";
}

export const USAGE = [
  "loomr skills [--cwd <dir>] [--json]",
  "loomr ls [--repo <r>] [--filter current|open|ready|stale|blocked|live|all] [--ready|--stale|--all] [--json]",
  "loomr show <thread> [--since <id>] [--full] [--json] | body <event_id> | search <query> [--repo <r>] [--limit N] [--all] [--json]",
  "loomr brief [--repo <r>] [--json]",
  "loomr view [--repo <r>] [--filter ...|--ready|--stale|--all] [--threads <a,b>] [--json]   one read for a whole panel: {threads, events}. threads is what ls prints for the same flags; events maps each thread the panel streams (the newest non-retired ones) and each one --threads names to the events show prints for it",
  "loomr lead [--dir <path>] [--agent agy|claude|codex|pi] [--model <m>] [--repo <r>] [--print-cmd] [--force] [--name <label>] [--effort <e>] [--resume [<session-id>]]   start the repo's lead here (agent and model: see loomr config; --name: what the web and Herdr call it, at most 32 characters): L0 brief warm-start, guard on; claude, agy and pi also deny file edits, codex by its hook; refused while the repo has another live lead, unless --force. --resume: continue the agent's most recent session, or that one, with no new brief or prompt",
  "loomr lead rename <terminal> --name <label>   name a live lead, --name \"\" for its default again",
  "loomr config [--json] | config --schema [--json] | config apply [--file <path>] [--json] | config set lead.agent|lead.model|lead.effort|worker.agent|worker.model|worker.effort|decision.provider|decision.light_model|decision.heavy_model <value>   show which agent and model the lead and the workers get and where each comes from, or save one (\"\" clears it). Order: --agent/--model, env, config file, first agent CLI on PATH (lead: agy, claude, codex, pi; worker: claude, codex, agy, pi); another vendor's model is refused, except on pi. Optional decision model (off by default, needs its API key): with both tiers set, post|dispatch --launch without --model asks it light or heavy and takes that tier's model; any failure keeps the usual model. --schema: every section, field and rule the file takes, with live models, an example and the current values, written from the checks themselves. apply: a JSON object on stdin (or --file) with any of lead, worker, workers, auto, decision, each section whole; all of it holds or nothing is written (exit 2 names the refusal)",
  "loomr post --repo <r> --title <t> [--thread <id>] [--parent <t>] [--needs <a,b>] [--body <t>|-] [--auto] [--tier L0|L1|L2] [--owns <p1,p2,...>] [--launch --model <m> ...]   --launch takes the flags of dispatch --launch: --worker <profile> takes a named profile's agent, model and effort from the config file's workers, each overridden by its own flag. --auto hands the goal to loomr auto: tier L0 (one worker) unless --tier says L1 (several models race, the first proven branch wins) or L2 (never launched, waits for your approval). --owns (or an \"OWNS:\" bullet list in the body) names the only paths its branch may change: dir/, an exact path, or a glob with *",
  "loomr apply [<file>|-] [--repo <r>] [--dry-run] [--json]   post an approved multi-step plan as autonomous goals, all of them or none. The plan is JSON, from a file or stdin: {\"repo\": \"app\", \"steps\": [{\"id\": \"a\", \"title\": \"...\", \"body\": \"...\", \"tier\": \"L0\", \"owns\": [\"src/a.js\"], \"needs\": []}, ...]}. id is local to the plan; needs names other ids of the plan or existing threads; tier is L0 unless set, and L0 and L1 must declare owns. An unknown key or reference, a duplicate id or a cycle refuses the whole plan. --repo wins over the plan's repo; --dry-run checks the plan and prints its order, and writes nothing",
  "loomr auto status [--repo <r>] [--json] | auto tick [--repo <r>] [--repo-dir <d>] [--dry-run] [--json] | auto hold <t> --reason <s> | auto resume <t> | auto pause --repo <r> [--reason <s>] | auto unpause --repo <r>   autonomous delivery of the goals posted with --auto. tick takes one step, then exits: fail an attempt whose terminal died, probe a delivered branch, deliver a proven one, prove a finished one (critical paths, OWNS, weakened tests, then the check), or launch the next ready goal. The critical paths and the check, deliver and probe commands come from .loomr/contract.json on the repo's main (loomr init writes one); without it nothing launches. status shows each goal's energy: E4 open, E3 candidate, E2 proven, E1 delivered, E0 verified. A failed goal is held until resume; an L0 goal with a dead end or a failed attempt launches next as L1; a BLOCKED thread, a pause or 2 failed ships in a row stop the whole repo, and unpause also closes that circuit. Config file section: {\"auto\": {\"wip\": 2, \"l0\": [\"claude:opus\"], \"l1\": [\"claude:opus\", \"agy\"]}}",
  "loomr init [--dir <path>] [--force] [--json]   write .loomr/contract.json for the git repo at --dir (default: here) from the stack found there: critical (paths only a human may merge), check (run in the branch's worktree before its proof), deliver (run in the main checkout, must be safe to run twice), probe (optional, run after deliver; the goal is verified only when it exits 0). deliver and probe get LOOMR_BRANCH, LOOMR_HEAD, LOOMR_THREAD and LOOMR_REPO. Review it and commit it to main, the only place it is read from; an existing one is kept unless --force",
  "loomr dispatch <t> (--worker <w> --terminal <id> --accept <t>|- | --launch [--worker <profile>] [--agent claude|agy|codex|pi] [--model <m>] [--effort <e>] [--repo-dir <d>] [--cmd <c>]) [--runtime auto|hc|rex] [--force] [--rethink <reason>]   without --launch --worker names the worker; with it a profile from the config file's workers (loomr config lists them). --rethink: see reply",
  "loomr reply <t> --kind progress|evidence|decision|blocked|reply [--role worker|lead|human] [--blocked-kind needs_input|awaiting_approval [--head <sha>]] [--option <a> ... [--recommend <a>]] [--for-event <id>] [--for-head <sha>] [--cmd <c> --exit <n> --head <h> | --file <p>] [--summary <s>] [--url <u>] [--dead-end <tried X; failed because Y> ...] [--rethink <reason>] <text>|-   A lead's or a human's reply or decision reaches the thread's live worker as one notice naming the event (read it with loomr body <id>); a human's answer that no live worker takes goes to the repo's Lead. Without --role, the thread's dispatcher or a guarded Lead of its repo writes as lead, and --kind defaults to reply. --dead-end records a failed path (not with --kind reply): show lists them all, --launch hands the worker the last 5. A blocked's --head pins the commit it asks about (awaiting_approval: the evidence head by default); a human reply approves that one question and head, and --for-event / --for-head refuse it (exit 2) once the thread asks something else. Rework breaker: after " + REWORK_LIMIT + " rounds of worker evidence answered by lead rework with no human ruling or passing verify, a lead's reply, decision, dispatch or send on the thread exits 2 and writes nothing; file a blocked card, retire the thread, or pass --rethink \"<root cause and new approach, >=" + RETHINK_MIN + " chars>\" (recorded on the event) to reset it",
  "loomr verify --repo <r> --head <h> (--cmd <c> --exit <n> | --file <p>) [--summary <s>] [--retire] [--json] [--thread <t>]   --thread <t> may replace --repo and --head: both come from the thread's evidence head (exit 2 if it has none, or if a --repo or --head also given disagrees). a passing verify also runs the ratchet on the threads it verifies and prints one line for each that struck (--json: ratchet[])",
  "loomr ratchet <t> [--files <a,b>] [--repo-dir <d>] [--json]   2-strike detector: the rework breaker ever tripped on the thread, a dead end, or 2+ lead rejections; or, on a fix thread only, one of its changed files (--files, else its evidence head's diff in --repo-dir) fixed 3+ times in 14 days (git log of --repo-dir, and fix threads); prints the verdict and, when it strikes, a worker brief to lock the pitfall into a red-before-green test",
  "loomr withdraw|supersede|reparent <t> [--by <t>|--parent <t>|none] [<reason>|-] | retire [<t>|--all] [--dry-run] [--force] | prune [--repo <r>] [--older-than 48h] [--dry-run]",
  "loomr decide --input <text>|- (--q <question> [--choice <a,b,...>|--score <low,...,high>] ... | --questions-json <json>|-) [--json]   ask the optional decision model closed questions; with none configured, or on any failure, it prints a fallback (exit 0, --json: {ok: false, fallback: true, reason}) and you decide yourself",
  "loomr outline [read] [--repo <r>] [--json] | outline add <text>|- [--repo <r>] [--queue] [--json]   one outline per workspace, <feed dir>/outlines/<repo>.md (--repo defaults to the current git repo, a worktree's own repo, else the cwd's name); add appends a draft line, --queue marks it for the idle pull: serve hands it to the repo's lead once the repo has no BLOCKED thread, no working worker and an idle lead. Only that delivery strikes a line through (sent)",
  "loomr send <terminal> [--runtime auto|hc|rex] [--raw] [--rethink <reason>] <text>|- | serve [--host 127.0.0.1] [--port 4200] | guard [on|off|status|install|uninstall [--dry-run]|check [--agent agy|codex|pi]|stop [--agent agy]|brief]",
  "env: FEED_FILE, FEED_AUTHOR, FEED_TERMINAL, FEED_LIVE, LOOMR_OUTBOX (a confined worker's outbox dir: reply writes a draft there, posted by the next auto tick), REX_BIN, LOOM_NO_NOTIFY=1, LOOMR_LEAD_AGENT, LOOMR_LEAD_MODEL, LOOMR_WORKER_AGENT, LOOMR_WORKER_MODEL, LOOMR_CONFIG (config file, ~/.config/loomr/config.json), LOOMR_DECISION_PROVIDER (gemini-decision-2|off), GEMINI_API_KEY, GEMINI_BASE_URL",
].join("\n");

const FLAGS = new Set(["json", "force", "help", "full", "all", "launch", "dry-run", "retire", "ready", "stale", "raw", "print-cmd", "queue", "auto", "schema"]);
const VALUES = new Set(["repo", "filter", "since", "title", "thread", "parent", "needs", "role", "idempotency-key", "body", "worker", "terminal", "accept", "runtime", "kind", "blocked-kind", "cmd", "exit", "head", "summary", "file", "by", "repo-dir", "agent", "model", "limit", "option", "recommend", "dead-end", "session", "settings", "host", "port", "url", "older-than", "cwd", "dir", "name", "files", "threads", "tier", "owns", "reason", "for-event", "for-head", "effort", "rethink"]);
export function parseArgv(args) {
  const values = {}, positionals = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h") { values.help = true; continue; }
    if (!arg.startsWith("--")) { positionals.push(arg); continue; }
    const eq = arg.indexOf("="), name = arg.slice(2, eq < 0 ? undefined : eq);
    if (FLAGS.has(name) && eq < 0) values[name] = true;
    else if (name === "resume") {   // its id is optional: bare means the most recent session
      const val = eq >= 0 ? arg.slice(eq + 1) : args[i + 1]?.startsWith("-") === false ? args[++i] : true;
      if (val === "") usage("--resume= needs a session id");
      values[name] = val;
    } else if (VALUES.has(name)) {
      if (eq < 0 && i + 1 >= args.length) usage("--" + name + " needs a value");
      const val = eq < 0 ? args[++i] : arg.slice(eq + 1);
      if (name === "option" || name === "dead-end") (values[name] ??= []).push(val); else values[name] = val;
    } else usage("unknown option: " + arg);
  }
  return { values, positionals };
}

const ROLE_CHOICES = { post: ["lead", "human"], reply: ["worker", "lead", "human"], withdraw: ["lead", "human"], supersede: ["lead", "human"], reparent: ["lead", "human"] };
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
const bareId = (t) => String(t ?? "").replace(/^hc:/, "");
// The single bus to a repo's Lead: the one live now (the thread's dispatcher first), never the sender itself. A Lead mid-turn
// (or in a dialog) gets its copy later, merged, from serve's flush (cli/notify-queue.js); else it goes now, with the delta
// digest in front. → the line to print, or null when no live Lead took it.
async function noticeToLead({ file, env, exec, snap, target, note, sender }) {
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
// The threads a verify unlocked: every need was open before it and is verified after it. A retired, verified or autonomous
// (tier) thread is left out: nobody dispatches the first two, and loomr auto picks up the third on its own.
export function unlockedByVerify(before, after) {
  const was = new Map(before.map((t) => [t.thread, t]));
  return after.filter((t) => !t.retired && !t.verified && !t.tier && t.needs.length > 0 && t.needs_open.length === 0 && (was.get(t.thread)?.needs_open.length ?? 0) > 0);
}
async function isGuardedLead(file, terminal, repo) {
  try { const { terminalMarkers } = await import("./registry.js"); return terminalMarkers(file).some((m) => bareId(m.terminal) === bareId(terminal) && m.repo === repo); } catch { return false; }
}
const REPLY_KINDS = ["progress", "evidence", "decision", "blocked", "reply"];
const textArg = async (v, stdin) => (v === "-" ? await stdin() : v ?? null);
const parseExit = (v) => (v === undefined ? null : /^-?\d+$/.test(v) ? Number(v) : usage("--exit must be an integer"));
// --role orchestrator, the old name, is still taken.
const pickRole = (cmd, role, fb) => (role === undefined ? fb : ROLE_CHOICES[cmd].includes(shownRole(role)) ? storedRole(role) : usage(`--role for ${cmd} must be ${ROLE_CHOICES[cmd].join("|")}`));
const pickRuntime = (t, c) => { try { return runtimeOf(t, c ?? "auto"); } catch (e) { usage(e.message); } };

function optionsFrom(v) {
  if (v.option === undefined && v.recommend === undefined) return null;
  if (v.kind !== "blocked") usage("--option and --recommend go with --kind blocked only");
  const labels = (v.option ?? []).map((s) => s.trim()), rec = v.recommend?.trim();
  if (labels.length < 2) usage("--option needs at least two choices");
  if (labels.some((l) => !l)) usage("--option needs a non-empty label");
  if (new Set(labels).size !== labels.length) usage("--option labels must differ");
  if (rec !== undefined && !labels.includes(rec)) usage("--recommend must repeat one of the --option labels");
  return labels.map((label) => ({ label, recommended: label === rec }));
}
function deadEndsFrom(v) {
  if (v["dead-end"] === undefined) return null;
  if (v.kind === "reply") usage("--dead-end goes with --kind progress|evidence|decision|blocked");
  const texts = v["dead-end"].map((s) => s.trim());
  if (texts.some((s) => !s)) usage("--dead-end needs a non-empty text");
  return [...new Set(texts)];
}
async function evidenceFrom(v) {
  if (v.url !== undefined && v.kind !== "evidence") usage("--url goes with reply --kind evidence only");
  const url = v.url === undefined ? {} : { url: v.url.trim() || usage("--url needs a non-empty url or path") };
  if (v.file !== undefined) {
    if (v.cmd !== undefined || v.exit !== undefined) usage("--file sets cmd and exit itself");
    const digest = sha256(await Bun.file(v.file).bytes().catch(() => usage("cannot read --file " + v.file))), head = v.head ?? digest;
    return { cmd: "sha256 " + v.file, exit: head === digest ? 0 : 1, head, summary: head === digest ? v.summary ?? null : "sha256 mismatch: file is " + digest, ...url };
  }
  return ["cmd", "exit", "head", "summary", "url"].some((k) => v[k] !== undefined)
    ? { cmd: v.cmd ?? null, exit: parseExit(v.exit), head: v.head ?? null, summary: v.summary ?? null, ...url } : null;
}
export async function liveTerminals(snapshots, env, exec) {
  if (env.FEED_LIVE !== undefined) return env.FEED_LIVE.split(",").map((t) => t.trim()).filter(Boolean);
  return new Map((await Promise.all([...new Set(liveCandidates(snapshots).map((t) => t.runtime))].map((n) => makeRuntime(n, { env, exec }).liveStatus()))).flatMap((m) => [...m]));
}

let guardMod;
async function runGuard(rest, { env, stdin, now, exec }) {
  const file = env.FEED_FILE || DEFAULT_FILE, home = env.HOME ?? "";
  // With no lead anywhere only the envelope gate is left: Claude's and Pi's, inside an hc terminal.
  const envelope = env.HC_TERMINAL_ID && (!rest.length || rest[1] === "pi");
  if ((((!rest.length || rest[0] === "--agent") && !envelope) || (rest.length === 1 && (rest[0] === "stop" || rest[0] === "brief"))) && !existsSync(dirname(file) + "/orchestrators")) return { code: 0, out: "" };
  guardMod ??= await import("./guard.js");
  const parsed = rest.length ? parseArgv(rest) : { values: {}, positionals: [] };
  if (parsed.values.help) return { code: 0, out: USAGE + "\n" };
  const sub = parsed.positionals[0], v = parsed.values;
  if (!sub || sub === "check") {   // check: the bare hook by name
    const no = guardMod.preToolUse(await stdin(), file, home, env, v.agent);
    if (no && !no.agy) throw new Exit(2, no.reason);
    return { code: 0, out: no ? JSON.stringify({ decision: "deny", reason: no.reason }) + "\n" : "" };
  }
  if (sub === "stop") {
    const no = await guardMod.stopVerdict(await stdin(), file, env, now, v.agent);
    if (no && !no.agy) throw new Exit(2, no.reason);
    return { code: 0, out: no ? JSON.stringify({ decision: "continue", reason: no.reason }) + "\n" : "" };
  }
  if (sub === "brief") {
    const out = await guardMod.briefHook(await stdin(), file, env, async (cwd) => {
      const events = await readEvents(file), snaps = foldThreads(events);
      withStatus(snaps, await liveTerminals(snaps, env, exec));
      return formatBrief(briefView(events, snaps, { repo: repoOfCwd(cwd, new Set(snaps.map((t) => t.repo))), now }), now);
    });
    return { code: 0, out: out ? out + "\n" : "" };
  }
  if (sub === "install" || sub === "uninstall") {
    const settings = v.settings ?? home + "/.claude/settings.json", bin = home + "/.local/bin/loomr", dry = Boolean(v["dry-run"]), bad = [];
    // --settings names one Claude file; without it AGY's and Codex's hooks and Pi's extension go along. A file that does
    // not parse, or an extension loomr did not write, is left alone and reported after the others are done.
    let out = "";
    const did = (fresh, what, path) => (fresh ? (dry ? "would  install " : "installed ") : "ok     ") + what + " loomr guard in " + path + "\n";
    for (const { agent, path } of [{ agent: "claude", path: settings }, ...(v.settings ? [] : guardMod.agentHookFiles(home, env))]) {
      try {
        if (agent === "pi") {
          if (sub === "install") out += did(guardMod.installPi(path, bin, { dryRun: dry }), "Pi extension", path);
          else out += guardMod.uninstallPi(path, { dryRun: dry }) ? (dry ? "would  remove " : "remove ") + path + "\n" : "ok     no loomr guard extension at " + path + "\n";
        } else if (sub === "uninstall") {
          const removed = guardMod.uninstall(path, { dryRun: dry, ...(agent === "claude" ? {} : { key: guardMod.AGENT_HOOKS[agent].key, drop: true }) });
          out += removed.map((r) => (dry ? "would  unhook " : "unhook ") + r + " in " + path + "\n").join("") || "ok     no loomr guard hook in " + path + "\n";
        } else if (agent === "claude") out += did(guardMod.install(path, bin, { dryRun: dry }), "PreToolUse+Stop+SessionStart", path);
        else {
          const fresh = guardMod.installAgent(path, bin, agent, { dryRun: dry });
          out += did(fresh, guardMod.AGENT_HOOKS[agent].stop ? "PreToolUse+Stop" : "PreToolUse", path);
          if (fresh && !dry && agent === "codex") out += "note   Codex runs a new hook only after you trust it: start codex once and accept the review, or open /hooks\n";
        }
      } catch (e) { bad.push("refuse: " + path + (agent === "pi" ? " is not loomr's" : " is not valid JSON") + ", left untouched (" + e.message + ")"); }
    }
    if (bad.length) throw new Exit(1, out + bad.join("\n"));
    return { code: 0, out };
  }
  if (!["on", "off", "status"].includes(sub)) usage("guard takes on|off|status|install|uninstall|check|stop|brief, or hook input on stdin");
  const session = v.session ?? env.CLAUDE_CODE_SESSION_ID ?? env.HC_TERMINAL_ID ?? env.REX_BLOCK;
  if (!session) usage(`guard ${sub} needs --session <id> (or run it inside Claude Code, hc or rex)`);
  const terminal = env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || null;
  if (sub !== "status" && !guardMod.setRole(file, session, sub === "on", { ts: new Date(now).toISOString(), terminal, cwd: env.PWD ?? null })) usage("bad session id: " + session);
  return { code: 0, out: (isOrchestrator(file, session) ? "lead " : "not lead ") + session + "\n" };
}

// decide has its own argv: --choice and --score shape the --q before them, so order matters.
async function runDecide(rest, { env, stdin, fetch }) {
  const { parseDecideArgs, checkQuestions, decide, formatDecision } = await import("./decide.js"), a = parseDecideArgs(rest);
  if (a.help) return { code: 0, out: USAGE + "\n" };
  if (a.error) usage(a.error);
  const input = a.input === "-" ? await stdin() : a.input;
  let questions = a.questions;
  if (!questions) {
    const raw = a.questionsJson === "-" ? await stdin() : a.questionsJson;
    try { questions = JSON.parse(raw); } catch (e) { usage("--questions-json is not valid JSON: " + e.message); }
  }
  const problem = checkQuestions(questions);
  if (problem) usage("--questions-json: " + problem);
  if (!input?.trim()) usage("decide needs a non-empty --input");
  const r = await decide({ input, questions }, { env, settings: await decisionOf(env), fetch });
  return { code: 0, out: a.json ? JSON.stringify(r) + "\n" : formatDecision(r, questions) };
}

export async function run(argv, deps = {}) {
  const env = deps.env ?? process.env, stdin = deps.stdin ?? (() => Bun.stdin.text()), now = deps.now ?? Date.now(), exec = deps.exec ?? spawnExec;
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") return { code: 0, out: USAGE + "\n" };
  if (command === "guard") return runGuard(rest, { env, stdin, now, exec });
  if (command === "decide") return runDecide(rest, { env, stdin, fetch: fetchFn });
  const { values: v, positionals } = parseArgv(rest);
  if (v.help) return { code: 0, out: USAGE + "\n" };
  if (command === "skills") {
    const { scanSkills } = await import("./skills.js"), skills = scanSkills({ cwd: v.cwd ?? null, home: env.HOME });
    return { code: 0, out: v.json ? JSON.stringify({ ok: true, skills }) + "\n" : skills.map((k) => k.name + "\t" + k.description).join("\n") + "\n" };
  }
  if (command === "config") {
    const { configView, formatConfig, setConfig, configSchema, formatSchema, discoverModels, applyConfig } = await import("./config.js"), [sub, name, value, ...extra] = positionals;
    if (v.schema) {
      if (sub) usage("config --schema takes no subcommand");
      const schema = configSchema({ env, models: await discoverModels({ env }) });
      return { code: 0, out: v.json ? JSON.stringify(schema) + "\n" : formatSchema(schema) };
    }
    if (sub === "apply") {
      if (name !== undefined) usage("config apply reads a JSON object from stdin, or --file <path>");
      const text = v.file !== undefined ? await Bun.file(v.file).text().catch((e) => fail("config apply: cannot read " + v.file + ": " + e.message)) : await stdin();
      const { applied, config } = applyConfig(env, text);
      return { code: 0, out: v.json ? JSON.stringify({ ok: true, applied, ...config }) + "\n" : `applied ${applied.join(", ")} to ${config.path}\n` + formatConfig(configView(env)) };
    }
    if (!sub) { const view = configView(env); return { code: 0, out: v.json ? JSON.stringify(view) + "\n" : formatConfig(view) }; }
    if (sub !== "set" || name === undefined || value === undefined || extra.length) usage("config takes nothing, --schema, apply, or set lead.agent|lead.model|lead.effort|worker.agent|worker.model|worker.effort|decision.provider|decision.light_model|decision.heavy_model <value>");
    return { code: 0, out: setConfig(env, name, value.trim()) };
  }
  if (command === "init") {
    if (positionals.length) usage("init takes no positional arguments: --dir <path> names the repo");
    const [{ initContract }, { gitRoot }] = await Promise.all([import("./contract.js"), import("./launch.js")]), dir = v.dir ?? deps.cwd ?? process.cwd();
    const r = initContract(await gitRoot(dir) ?? usage("not inside a git repo: " + dir), { force: Boolean(v.force) });
    if (!r.ok) throw new Exit(1, r.error);
    const { path, contract: c, unchecked } = r;
    return { code: 0, out: v.json ? JSON.stringify({ path, contract: c, unchecked }) + "\n" : ["wrote " + path, "  critical " + c.critical.join(", "), "  check    " + c.check, "  deliver  " + c.deliver, "  probe    " + (c.probe ?? "(none)"),
      ...(unchecked ? ["! no check command found: set one, until then every branch is refused"] : []), "next: review it, then commit it to main, the only place loomr reads it from"].join("\n") + "\n" };
  }
  const file = env.FEED_FILE || DEFAULT_FILE, author = env.FEED_AUTHOR || env.USER || "unknown";
  const terminal = env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || null, key = v["idempotency-key"] ?? null;
  const emit = (val, text) => ({ code: 0, out: v.json ? JSON.stringify(val) + "\n" : text });
  const load = async () => { const events = await readEvents(file), snapshots = foldThreads(events); withStatus(snapshots, await liveTerminals(snapshots, env, exec)); return { events, snapshots }; };
  const threadIn = (events, id) => { if (!id) usage(command + " needs <thread>"); return foldThreads(events).find((x) => x.thread === id) ?? usage("unknown thread: " + id); };
  const write = async (build, k = key) => {
    const { event, duplicate } = await appendEvent(file, k, async (events) => makeEvent({ author, terminal, idempotency_key: k, ...(await externalize(file, await build(events))) }, now));
    return { code: 0, out: `${duplicate ? "dup " : "ok "}${event.id} ${event.thread ?? event.repo}\n`, event, duplicate };
  };
  const claimable = async (events, id = positionals[0]) => {
    const t = threadIn(events, id);
    if (t.retired) throw new Exit(1, `retired: ${t.thread} is ${threadStatus(t, new Set())} since ${t.retired.event}; post a new thread instead`);
    if (t.terminal && !v.force && await makeRuntime(t.runtime, { env, exec }).isLive(t.terminal)) throw new Exit(1, `busy: ${t.thread} is held by live ${t.runtime} terminal ${t.terminal} (worker ${t.worker}); --force takes it over`);
    return t;
  };
  // Checked before anything is written, so a refused agent or model leaves no thread behind. task() gives the
  // {title, body} the optional decision model routes by; it runs only when routing can happen: no --model, no --cmd, a
  // decision provider on and both tiers set. A routed model that is not the agent's is dropped like any other failure.
  const launchAgent = async (task) => {
    if (v.terminal) usage("--launch starts its own terminal; drop --terminal");
    const [{ AGENTS }, { resolveAgent, resolveWorkerProfile, checkModel, modelMismatch, effortProblem }] = await Promise.all([import("./launch.js"), import("./config.js")]);
    // A profile fills the agent, model and effort; a flag overrides its own field. The profile's model and effort go with its
    // agent only: --agent codex on a claude profile takes neither.
    const fromProfile = (p) => {
      const same = v.agent === undefined || v.agent === p.agent, from = "worker profile " + p.name;
      const model = v.model !== undefined ? { model: v.model || null, modelFrom: "--model" } : same ? { model: p.model, modelFrom: p.model ? from : null } : { model: null, modelFrom: null };
      const effort = v.effort !== undefined ? { effort: v.effort || null, effortFrom: "--effort" } : same ? { effort: p.effort, effortFrom: p.effort ? from : null } : { effort: null, effortFrom: null };
      return { agent: v.agent ?? p.agent, agentFrom: v.agent !== undefined ? "--agent" : from, ...model, ...effort, profile: p.name };
    };
    // --cmd runs no agent: the name only labels the worker.
    if (v.cmd && (v.worker !== undefined || v.effort !== undefined)) usage("--cmd runs no agent: drop --worker and --effort");
    let picked = v.cmd ? { agent: v.agent ?? "claude", agentFrom: "--agent", model: null } : v.worker !== undefined ? fromProfile(resolveWorkerProfile(v.worker, { env })) : resolveAgent("worker", { flags: v, env });
    if (!AGENTS[picked.agent]) usage("--agent must be " + Object.keys(AGENTS).join("|") + (picked.agentFrom === "--agent" ? "" : ` (${picked.agentFrom} is "${picked.agent}")`));
    const effortBad = effortProblem(picked.agent, picked.effort);
    if (effortBad) usage((picked.effortFrom === "--effort" ? "--" : "") + effortBad);
    // A profile's own model is a choice already made: the decision model routes only a launch that has none.
    if (!v.cmd && v.model === undefined && !(picked.profile && picked.model)) {
      const settings = await decisionOf(env);
      if (settings.active && settings.light_model && settings.heavy_model) {
        const { routeModel } = await import("./decide.js"), about = await task().catch(() => null), routed = about && await routeModel(about, { env, settings, fetch: fetchFn });
        if (routed && !modelMismatch(picked.agent, routed.model)) picked = { ...picked, model: routed.model, modelFrom: "decision." + routed.tier + "_model", routed };
      }
    }
    if (!v.cmd && picked.agent === "claude" && !picked.model) usage("--launch with claude needs --model <m> (e.g. opus|sonnet), or a default: loomr config set worker.model opus");
    checkModel(picked);
    return picked;
  };
  // The thread's title, its latest intent and the acceptance text, for routing a dispatch --launch.
  const threadTask = (id, accept) => async () => {
    const events = await readEvents(file), t = foldThreads(events).find((x) => x.thread === id), intent = events.findLast((e) => e.thread === id && e.kind === "intent");
    return { title: t?.title ?? id, body: [intent ? await fullBody(file, intent) : null, accept].filter(Boolean).join("\n\n") };
  };
  // A worktree's HEAD for the watchdog, null when there is none to read.
  const headOf = async (dir) => { if (!dir) return null; const r = await exec(["git", "-C", dir, "rev-parse", "HEAD"]).catch(() => null); return r?.code === 0 ? String(r.stdout ?? "").trim() || null : null; };
  const routedLine = ({ routed }) => (routed ? `model ${routed.model}: ${routed.provider} routed it ${routed.tier} (confidence ${routed.confidence.toFixed(2)})\n` : "");
  const profileLine = ({ profile, agent, model, effort }) => (profile ? `worker profile ${profile}: ${[agent, model, effort].filter(Boolean).join(" · ")}\n` : "");
  const launchThread = async (threadId, acceptText, picked, k = key) => {
    const { agent, model, effort = null } = picked;
    const [{ AGENTS, DEFAULT_ACCEPT, slugOf, nameOf, firstPrompt, relatedThreads, gitRoot, ensureWorktree, dropWorktree }, { resolve }] = await Promise.all([import("./launch.js"), import("node:path")]);
    const runtime = (v.runtime ?? "auto") === "auto" ? (Bun.which("hc") ? "hc" : "rex") : pickRuntime("", v.runtime);
    const repo = await gitRoot(v["repo-dir"] ?? process.cwd()) ?? usage("--repo-dir is not inside a git repo: " + (v["repo-dir"] ?? process.cwd()));
    const body = acceptText || DEFAULT_ACCEPT;
    let started = null;
    const done = await write(async (events) => {
      const t = await claimable(events, threadId), worker = `${agent}-${slugOf(t.thread)}`;
      reworkGate(events, t.thread);
      const tree = await ensureWorktree(repo, t.thread).catch((e) => { throw new Exit(1, e.message); });
      const argv = ["env", "FEED_FILE=" + resolve(file), "FEED_THREAD=" + t.thread, "FEED_AUTHOR=" + worker, ...(v.cmd ? ["sh", "-c", v.cmd] : AGENTS[agent](model, firstPrompt(t.thread, body, relatedThreads(t, foldThreads(events)), t.dead_ends), tree.worktree, effort))];
      started = await makeRuntime(runtime, { env, exec }).launch({ cwd: tree.worktree, argv, label: t.thread, name: nameOf(t.thread), parent: env.HC_TERMINAL_ID || null });
      if (!started.ok) { await dropWorktree(repo, tree); throw new Exit(1, `launch on ${runtime} failed: ${started.note}`); }
      started.worktree = tree.worktree;
      return { kind: "dispatch", role: LEAD_ROLE, thread: t.thread, repo: t.repo, assignee: { worker, terminal: started.id, runtime, worktree: tree.worktree }, body, rethink };
    }, k);
    // The first prompt is a delivery too: a worker that stops on it with nothing to show is kicked once by serve's watchdog.
    if (started && !done.duplicate && runtime === "hc" && env.LOOM_NO_NOTIFY !== "1")
      armWatchdog(file, { thread: done.event.thread, repo: done.event.repo, terminal: started.id, eventId: done.event.id, headAtSend: await headOf(started.worktree), turnAtSend: 0, sentAt: now });
    return started ? { code: 0, out: done.out + profileLine(picked) + routedLine(picked) + `launched ${runtime} ${started.id} in ${started.worktree}\n` } : done;
  };
  const reclaim = async (targets, opts = {}) => {
    const { retireOne, retireLine } = await import("./retire.js"), results = [];
    for (const t of targets) results.push(await retireOne(t, { exec, env, ...opts, record: (x, body) => write(() => ({ kind: "progress", role: "system", thread: x.thread, repo: x.repo, body }), null) }));
    return { results, retireLine, text: results.filter((r) => r.action !== "skip" && r.action !== "nothing").map(retireLine).join("\n") };
  };
  // The reclaim that follows a withdraw or a supersede. A window or worktree another thread still works in stays, and so does
  // the caller's own window. A worktree retire refuses to delete is kept, but its window still closes. Never fatal: the
  // retire event is already written.
  const reclaimRetired = async (ids) => {
    const snapshots = foldThreads(await readEvents(file)), held = snapshots.filter((t) => !t.retired), lines = new Set();
    for (const id of ids) {
      const t = snapshots.find((x) => x.thread === id);
      const target = { ...t, terminal: t.terminal === terminal || held.some((x) => x.terminal === t.terminal) ? null : t.terminal,
        worktree: held.some((x) => x.worktree === t.worktree) ? null : t.worktree };
      try {
        const first = await reclaim([target]);
        if (first.text) lines.add(first.text);
        if (first.results[0].action !== "kept" || !target.worktree) continue;
        const window = await reclaim([{ ...target, worktree: null }]);
        if (window.text) lines.add(window.text);
      } catch (err) { lines.add(`kept ${id} · ${oneLine(err.message)}`); }
    }
    return [...lines].join("\n");
  };
  // Best effort and never fatal: a verify keeps its exit code whatever the ratchet does. Git history comes from the cwd
  // only when the cwd is the verified repo.
  const ratchetsOf = async (named, snapshots, events) => {
    if (!named.length) return [];
    try {
      const [{ inspectRatchet, ratchetNotice }, { cwdRepo }] = await Promise.all([import("./ratchet.js"), import("./outline.js")]);
      const cwd = deps.cwd ?? process.cwd(), dir = (await cwdRepo(cwd, exec)) === v.repo ? cwd : null;
      const all = await Promise.all(named.map(async (t) => ({ thread: t.thread, ...(await inspectRatchet({ thread: t, snapshots, events, dir, exec, now })) })));
      return all.filter((r) => r.trigger).map((r) => ({ ...r, notice: ratchetNotice(r.thread, r) }));
    } catch { return []; }
  };
  const signed = (ev, done) => { if (v.file !== undefined && ev.exit) throw new Exit(1, `${ev.summary}, not ${ev.head} (${v.file}); recorded ${done.out.trim()}`); return done; };
  // --rethink: the Lead's root cause and new approach, recorded on the event it writes. It resets the rework breaker
  // (cli/ratchet.js), and it is the only way past a tripped one short of a human ruling or a passing verify.
  if (v.rethink !== undefined && command !== "reply" && command !== "dispatch" && command !== "send") usage("--rethink goes with a lead's reply, decision, dispatch or send");
  const rethink = v.rethink === undefined ? null : v.rethink.replace(/\s/g, "").length >= RETHINK_MIN ? v.rethink.trim() : usage(`--rethink needs the root cause and the new approach: at least ${RETHINK_MIN} non-space characters`);
  // A lead's rework on a thread whose breaker tripped writes nothing and notifies no one. Called under the feed's lock.
  const reworkGate = (events, id) => { if (rethink) return; const r = reworkRoundsOf(events, id); if (r.tripped) fail(breakerRefusal(id, r.rounds)); };

  if (command === "search") {
    const query = positionals.join(" ").trim() || usage("search needs <query>");
    const limit = v.limit === undefined ? 5 : /^[1-9]\d*$/.test(v.limit) ? Number(v.limit) : usage("--limit must be a positive integer");
    const [{ search }, events] = await Promise.all([import("./search.js"), readEvents(file)]);
    const snapshots = foldThreads(events), pool = snapshots.filter((t) => (v.all || !t.retired) && (!v.repo || t.repo === v.repo));
    const hits = search(threadDocs(events, pool), query, { now, limit });
    if (hits.length) withStatus(snapshots, await liveTerminals(snapshots, env, exec));
    const byId = new Map(snapshots.map((t) => [t.thread, t])), ranked = hits.map((h) => ({ ...byId.get(h.id), score: h.score }));
    return emit(ranked, ranked.length ? ranked.map((t) => formatLsLine(t, now)).join("\n") + "\n" : `no hits for "${query}" in ${pool.length} threads (--all includes retired)\n`);
  }
  const lsFilter = () => (v.all ? "all" : v.ready ? "ready" : v.stale ? "stale" : v.filter ?? "current");
  if (command === "ls") {
    const { snapshots } = await load(), repo = v.repo ?? null;
    const shown = selectThreads(snapshots, { filter: lsFilter(), repo }), set = new Set(shown);
    return emit(shown, formatLs(shown, now, snapshots.filter((t) => (!repo || t.repo === repo) && t.retired && !set.has(t)).length));
  }
  // ls and the show of every thread a panel draws, from one read of the log and one look at the live terminals.
  if (command === "view") {
    if (positionals.length) usage("view takes no positional arguments: --threads <a,b> names threads");
    const { events, snapshots } = await load(), threads = selectThreads(snapshots, { filter: lsFilter(), repo: v.repo ?? null });
    const named = (v.threads ?? "").split(",").map((t) => t.trim()).filter(Boolean), own = new Map(viewedThreads(threads, named).map((t) => [t.thread, []]));
    for (const e of events) own.get(e.thread)?.push(e);
    return emit({ threads, events: Object.fromEntries(own) }, formatLs(threads, now, 0) + `events of ${own.size} threads: --json prints them\n`);
  }
  if (command === "show") {
    if (!positionals[0]) usage("show needs <thread>");
    const { events, snapshots } = await load(), view = threadView(events, snapshots, positionals[0], v.since ?? null);
    if (v.full) view.events = await Promise.all(view.events.map(async (e) => (e.body_ref ? { ...e, body: await fullBody(file, e) } : e)));
    return emit(view, formatShow(view, { since: v.since ?? null, now, full: Boolean(v.full), workerThread: env.FEED_THREAD ?? null }));
  }
  if (command === "brief") { const { events, snapshots } = await load(), view = briefView(events, snapshots, { repo: v.repo ?? null, now }); return emit(view, formatBrief(view, now)); }
  if (command === "lead" || command === "orch") {   // orch: its old name
    if (positionals[0] === "rename") {
      if (!positionals[1] || positionals.length > 2 || v.name === undefined) usage("lead rename needs <terminal> and --name <label>");
      const { renameOrch } = await import("./orch-bridge.js"), r = await renameOrch({ terminal: positionals[1], name: v.name, file, env, exec });
      if (!r.ok) throw new Exit(r.code === 400 ? 2 : 1, r.error);
      return emit(r, `named ${r.terminal} ${r.name ?? "(default)"}\n`);
    }
    const [{ ORCH_AGENTS, orchPlan, codexInstructions, guardKey, startOrch, otherOrchs, refusal }, { cleanName }, { resolve, basename }, { resolveAgent, checkModel, effortProblem }] = await Promise.all([import("./orch.js"), import("./registry.js"), import("node:path"), import("./config.js")]);
    const picked = resolveAgent("lead", { flags: v, env }), { agent, model, effort } = picked, cwd = resolve(v.dir ?? process.cwd());
    const effortBad = effortProblem(agent, effort);
    if (effortBad) usage((picked.effortFrom === "--effort" ? "--" : "") + effortBad);
    if (!ORCH_AGENTS[agent]) usage("--agent for lead must be " + Object.keys(ORCH_AGENTS).join("|") + (picked.agentFrom === "--agent" ? "" : ` (${picked.agentFrom} is "${agent}")`));
    checkModel(picked);
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) usage("--dir is not a directory: " + cwd);
    let name = null;
    if (v.name !== undefined) try { name = cleanName(v.name) || null; } catch (e) { usage("--name: " + e.message); }
    const repo = v.repo ?? basename(cwd), { events, snapshots } = await load();
    const plan = orchPlan({ agent, model, effort, repo, cwd, brief: formatBrief(briefView(events, snapshots, { repo, now }), now), guard: guardKey(agent, env, undefined, v.resume), resume: v.resume, name, instructions: agent === "codex" ? codexInstructions(env) : "" });
    if (v["print-cmd"]) return { code: 0, out: JSON.stringify(plan) + "\n" };
    const others = v.force ? [] : otherOrchs(file, { repo, env });
    if (others.length) {
      const up = await liveTerminals(others.map((o) => ({ terminal: o.terminal, runtime: runtimeOf(o.terminal) })), env, exec);
      const ids = new Set(up instanceof Map ? up.keys() : up), live = others.filter((o) => ids.has(o.terminal));
      if (live.length) throw new Exit(1, refusal(repo, live));
    }
    return { code: (await startOrch(plan, { file, env, now, spawn: deps.spawnTty })) ?? 0, out: "" };
  }
  if (command === "body") {
    if (!positionals[0]) usage("body needs <event_id>");
    const e = (await readEvents(file)).find((x) => x.id === positionals[0]) ?? usage("unknown event: " + positionals[0]);
    return { code: 0, out: (await fullBody(file, e)) ?? "" };
  }
  if (command === "post") {
    // A bare word here is almost always a thread id missing its --thread; posting anyway would bury it under a random t… slug.
    if (positionals.length) usage(`post takes no positional arguments — pass --thread <id> (got: ${positionals.join(" ")})`);
    if (!v.repo || !v.title) usage("post needs --repo and --title");
    const body = await textArg(v.body, stdin), picked = v.launch ? await launchAgent(async () => ({ title: v.title, body: [body, v.accept && v.accept !== "-" ? v.accept : null].filter(Boolean).join("\n\n") })) : null;
    const list = (s) => (s ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const tier = v.tier ?? (v.auto ? "L0" : null), owns = v.owns === undefined ? null : list(v.owns);
    if (tier !== null && !AUTO_TIERS.includes(tier)) usage("--tier must be " + AUTO_TIERS.join("|"));
    if (owns && !owns.length) usage("--owns needs at least one path");
    const needs = list(v.needs), thread = v.thread ?? "t" + newEventId(now).slice(1, 11);
    const posted = await write((events) => {
      const known = new Set(foldThreads(events).map((t) => t.thread));
      for (const ref of [v.parent, ...needs].filter(Boolean)) if (!known.has(ref)) usage("unknown thread: " + ref);
      if (known.has(thread)) usage("thread exists: " + thread);
      return { kind: "intent", role: pickRole("post", v.role, LEAD_ROLE), thread, repo: v.repo, title: v.title, parent_thread: v.parent ?? null, needs, body, tier, owns };
    });
    if (tier && tier !== "L2" && !(await import("./kernel.js")).parseOwns({ owns, body })) posted.out += "note: no OWNS declared, so the kernel will refuse every change; supersede it with one that has --owns\n";
    if (!v.launch) return posted;
    const launched = await launchThread(posted.event.thread, v.accept && v.accept !== "-" ? v.accept : null, picked, key ? key + ":dispatch" : null);
    return { code: 0, out: posted.out + launched.out };
  }
  if (command === "apply") {
    if (positionals.length > 1) usage("apply takes one plan file, or - for stdin");
    const src = positionals[0] ?? "-", text = src === "-" ? await stdin() : await Bun.file(src).text().catch(() => usage("cannot read the plan " + src));
    const { applyPlan, formatApply } = await import("./apply.js"), r = await applyPlan({ text, repo: v.repo ?? null, file, author, terminal, now, dryRun: Boolean(v["dry-run"]) });
    return emit(r, formatApply(r));
  }
  if (command === "dispatch") {
    if (v.launch) { const accept = await textArg(v.accept, stdin), picked = await launchAgent(threadTask(positionals[0], accept)); return launchThread(positionals[0], accept, picked); }
    if (!v.worker || !v.terminal || !v.accept) usage("dispatch needs --worker, --terminal and --accept");
    const runtime = pickRuntime(v.terminal, v.runtime), body = await textArg(v.accept, stdin);
    return write(async (events) => { const t = await claimable(events); reworkGate(events, t.thread); return { kind: "dispatch", role: LEAD_ROLE, thread: t.thread, repo: t.repo, assignee: { worker: v.worker, terminal: v.terminal, runtime }, body, rethink }; });
  }
  if (command === "reply") {
    // A Lead answering its worker need not say so: a caller that is not the thread's worker but its dispatcher, or a guarded Lead
    // of its repo, writes as the lead, and its kind defaults to reply. An explicit --role or --kind always wins.
    if (v.role === undefined && terminal && !env.LOOMR_OUTBOX && positionals[0]) {
      const t = foldThreads(await readEvents(file)).find((x) => x.thread === positionals[0]);
      if (t && bareId(terminal) !== bareId(t.terminal) && (bareId(terminal) === bareId(t.dispatcher_terminal) || (await isGuardedLead(file, terminal, t.repo)))) { v.role = "lead"; v.kind ??= "reply"; }
    }
    if (!REPLY_KINDS.includes(v.kind)) usage("reply needs --kind " + REPLY_KINDS.join("|"));
    if ((v.kind === "blocked") !== Boolean(v["blocked-kind"])) usage("--blocked-kind goes with --kind blocked, and only there");
    const role = pickRole("reply", v.role, "worker"), pinned = v["for-event"] !== undefined || v["for-head"] !== undefined;
    if (pinned && (v.kind !== "reply" || role !== "human")) usage("--for-event and --for-head go with --kind reply --role human only");
    const rework = role === LEAD_ROLE && (v.kind === "reply" || v.kind === "decision");
    if (rethink && !rework) usage("--rethink goes with a lead's --kind reply or decision only");
    // A blocked's --head is the commit it asks about, not evidence.
    const blocking = v.kind === "blocked", evidence = await evidenceFrom(blocking ? { ...v, head: undefined } : v), options = optionsFrom(v), deadEnds = deadEndsFrom(v), body = await textArg(positionals[1], stdin);
    if (!body) usage("reply needs a body (text or -)");
    // A confined worker cannot write the feed: its reply goes as a draft to its outbox, and the reconciler posts it as that worker.
    if (env.LOOMR_OUTBOX) {
      const { readOutboxMeta, writeOutboxDraft } = await import("./confine.js"), meta = readOutboxMeta(env.LOOMR_OUTBOX);
      if (!meta) fail("LOOMR_OUTBOX " + env.LOOMR_OUTBOX + " has no outbox meta beside it: nothing would post it");
      if (role !== "worker") usage("an outbox posts as its worker: drop --role " + shownRole(role));
      if (positionals[0] !== meta.thread) usage("this outbox posts to " + meta.thread + " only, not " + positionals[0]);
      const target = threadIn(await readEvents(file), positionals[0]);
      const path = writeOutboxDraft(env.LOOMR_OUTBOX, { kind: v.kind, body, evidence, options, dead_ends: deadEnds, idempotency_key: key, blocked_kind: v["blocked-kind"] ?? null,
        blocked_head: blocking ? v.head ?? (v["blocked-kind"] === "awaiting_approval" ? target.evidence_head : null) : null });
      return signed(evidence, { code: 0, out: "outbox " + path.slice(path.lastIndexOf("/") + 1, -5) + " " + target.thread + "\n" });
    }
    let target = null, prevUpdated = null, routine = false;
    const written = await write((events) => {
      target = threadIn(events, positionals[0]); prevUpdated = target.updated;
      if (rework) reworkGate(events, target.thread);
      // An L0/L1 goal's evidence is the reconciler's to prove and ship: the Lead hears of it in its next digest, not now.
      routine = events.some((e) => e.kind === "intent" && e.thread === target.thread && (e.tier === "L0" || e.tier === "L1"));
      // Checked under the feed's lock: a question asked since the caller read the thread is never approved by its answer.
      const stale = pinned && staleApproval(target, v["for-event"], v["for-head"]);
      if (stale) throw new Stale(stale);
      const approves = v.kind === "reply" && role === "human" && target.blocked_kind === "awaiting_approval" && !refusesApproval(body);
      return { kind: v.kind, role, thread: target.thread, repo: target.repo, blocked_kind: v["blocked-kind"] ?? null, body, evidence, options, dead_ends: deadEnds, attempt: env.FEED_THREAD === target.thread ? env.FEED_ATTEMPT || null : null,
        blocked_head: blocking ? v.head ?? (v["blocked-kind"] === "awaiting_approval" ? target.evidence_head : null) : null,
        approval_of: approves ? target.blocked_event_id : null, approved_head: approves ? target.blocked_head : null, rethink };
    });
    const done = signed(evidence, written);
    const clock = !written.duplicate && target && env.FEED_THREAD === target.thread ? workerClockLine(target, now, prevUpdated) : null;
    const lines = [];
    let delivered = null;
    if (!written.duplicate && target && env.LOOM_NO_NOTIFY !== "1") {
      try {
        const snap = liveSnapshot({ file, env, exec }), summary = evidence?.summary || body;
        let note = routeReply({ kind: v.kind, role, body, summary, blockedKind: v["blocked-kind"] });
        // The single bus: a Lead's or a human's reply or decision goes to the thread's worker as one notice naming the event.
        if (role !== "worker" && (v.kind === "reply" || v.kind === "decision")) {
          const wt = target.terminal && bareId(target.terminal) !== bareId(terminal) ? target.terminal : null;
          let miss = null;
          if (wt) {
            const rt = makeRuntime(target.runtime ?? runtimeOf(wt), { env, exec }), live = await snap.live(rt.name);
            const key = [wt, bareId(wt)].find((k) => live.has(k)), status = key === undefined ? "offline" : live.get(key);
            if (status === "offline" || status === "error") miss = `worker ${wt} is ${status}`;
            else {
              const sent = await rt.send(wt, workerNotice({ thread: target.thread, role, kind: v.kind, summary, eventId: written.event.id }));
              if (sent.ok) {
                delivered = wt;
                lines.push("notified " + wt);
                // A thread the Lead dispatched to itself has no worker to watch.
                if (rt.name === "hc" && bareId(wt) !== bareId(target.dispatcher_terminal)) {
                  armWatchdog(file, { thread: target.thread, repo: target.repo, terminal: wt, eventId: written.event.id, headAtSend: await headOf(target.worktree),
                    turnAtSend: (await snap.terminal(wt))?.turn ?? null, sentAt: now });
                }
              } else miss = `not delivered to ${wt}: ${sent.note}`;
            }
          }
          // A human's answer always reaches someone who can act on it: its worker, else the repo's Lead (no deadlock on a dead worker).
          note = role === "human" && !delivered ? { kind: "reply", lead: true, summary: clip(summary, 80), text: `human answered (${clip(summary, 80)})${miss ? " · " + miss : ""}` } : null;
          if (miss && !note) lines.push("recorded only, " + miss);
        }
        if (note && classifyInterrupt({ kind: note.kind, auto: routine }) !== "piggyback") {
          const said = await noticeToLead({ file, env, exec, snap, target, note, sender: terminal });
          if (said) lines.push(said);
        }
      } catch {}
    }
    return { ...done, out: done.out + [...lines, ...(clock ? [clock] : [])].map((l) => l + "\n").join(""), delivered };
  }
  if (command === "verify") {
    // --thread names the repo and head for the caller (a squash merge leaves main without the worker's SHA). The event
    // stays the same head-bound fact, and a --repo or --head that disagrees with the thread is refused.
    if (v.thread !== undefined) {
      const t = foldThreads(await readEvents(file)).find((x) => x.thread === v.thread) ?? usage("unknown thread: " + v.thread);
      if (!t.evidence_head) usage("thread " + t.thread + " has no evidence head to verify");
      if (v.repo !== undefined && v.repo !== t.repo) usage("--repo " + v.repo + " conflicts with thread " + t.thread + " in repo " + t.repo);
      if (v.head !== undefined && !sameHead(t.evidence_head, v.head)) usage("--head " + v.head + " conflicts with thread " + t.thread + " evidence head " + t.evidence_head);
      v.repo = t.repo; v.head = t.evidence_head;
    }
    if (!v.repo || !v.head || (v.file === undefined && (!v.cmd || v.exit === undefined))) usage("verify needs --thread or --repo with --head, and --cmd with --exit or --file");
    // An abbreviated --head is written as the one evidence head of the repo it abbreviates, and refused when it could be two.
    if (v.file === undefined) {
      const heads = foldThreads(await readEvents(file)).filter((t) => t.repo === v.repo).map((t) => t.evidence_head), full = expansions(v.head, heads);
      if (full.length > 1) usage("--head " + v.head + " is ambiguous in " + v.repo + ": it abbreviates " + full.join(", ") + "; give the full sha");
      if (full.length === 1) v.head = full[0];
    }
    const evidence = await evidenceFrom(v);
    if (v.retire && evidence.exit !== 0) usage("--retire needs a passing verify");
    const written = await write(() => ({ kind: "verify", role: "system", thread: null, repo: v.repo, evidence, body: null }));
    const events = evidence.exit === 0 ? await readEvents(file) : [], snapshots = foldThreads(events);
    const named = snapshots.filter((t) => t.verified && t.verify?.id === written.event.id);
    const done = signed(evidence, written), struck = await ratchetsOf(named, snapshots, events);
    // needs_unlocked: the edge from "some need open" to "all needs verified", folded on the log just before and just after this
    // verify, so a repeat verify (or one that unlocks nothing) wakes nobody. Each goes to the repo's Lead on the single bus.
    const at = written.duplicate ? -1 : events.findIndex((e) => e.id === written.event.id);
    const unlocked = at < 0 ? [] : unlockedByVerify(foldThreads(events.slice(0, at)), snapshots), unlockLines = [];
    if (unlocked.length) {
      const snap = env.LOOM_NO_NOTIFY === "1" ? null : liveSnapshot({ file, env, exec });
      for (const t of unlocked) {
        const needs = t.needs.join(","), note = { kind: "needs_unlocked", summary: "needs " + needs + " verified", text: `needs_unlocked (needs ${needs} verified: ready to dispatch)` };
        let said = null;
        if (snap) try { said = await noticeToLead({ file, env, exec, snap, target: t, note, sender: terminal }); } catch {}
        unlockLines.push(`unlocked ${t.thread} (needs ${needs} verified)${said ? " · " + said : ""}`);
      }
    }
    let retired = "";
    if (v.retire) { const { retirable } = await import("./retire.js"); retired = (await reclaim(named.filter(retirable))).text; }
    const notices = struck.map((r) => r.notice + "\n").join("");
    if (v.json) return { code: 0, out: JSON.stringify({ id: written.event.id, duplicate: written.duplicate, repo: v.repo, head: evidence.head, exit: evidence.exit, threads: named.map((t) => t.thread), ratchet: struck.map(({ notice, ...r }) => r), unlocked: unlocked.map((t) => t.thread), retired: retired || null }) + "\n" };
    return { code: 0, out: done.out + notices + unlockLines.map((l) => l + "\n").join("") + (retired ? retired + "\n" : "") };
  }
  if (command === "ratchet") {
    if (!positionals[0] || positionals.length > 1) usage("ratchet needs one <thread>");
    const events = await readEvents(file), snapshots = foldThreads(events), t = snapshots.find((x) => x.thread === positionals[0]) ?? usage("unknown thread: " + positionals[0]);
    let dir = null;
    if (v["repo-dir"] !== undefined) { const { gitRoot } = await import("./launch.js"); dir = (await gitRoot(v["repo-dir"])) ?? usage("--repo-dir is not inside a git repo: " + v["repo-dir"]); }
    const files = v.files === undefined ? null : v.files.split(",").map((s) => s.trim()).filter(Boolean);
    const { inspectRatchet, formatRatchet } = await import("./ratchet.js"), r = await inspectRatchet({ thread: t, snapshots, events, dir, files, exec, now });
    return emit({ thread: t.thread, ...r }, formatRatchet(t.thread, r));
  }
  if (RETIRE_KINDS.includes(command) || command === "reparent") {
    if (command === "reparent" && !v.parent) usage("reparent needs --parent <thread>|none");
    if (command !== "reparent" && (command === "supersede") !== Boolean(v.by)) usage(command === "supersede" ? "supersede needs --by <thread>" : "--by goes with supersede only");
    const role = pickRole(command, v.role, LEAD_ROLE), body = await textArg(positionals[1], stdin);
    const done = await write((events) => {
      if (command !== "reparent") {
        const t = threadIn(events, positionals[0]);
        if (v.by && threadIn(events, v.by).thread === t.thread) usage("a thread cannot supersede itself");
        return { kind: command, role, thread: t.thread, repo: t.repo, successor: v.by ?? null, body };
      }
      const byId = new Map(foldThreads(events).map((x) => [x.thread, x]));
      const open = (id) => { if (!id) usage("reparent needs <thread>"); const x = byId.get(id) ?? usage("unknown thread: " + id); if (x.retired) usage(`retired: ${id} is ${threadStatus(x, new Set())}`); return x; };
      const t = open(positionals[0]), parent = v.parent === "none" ? null : open(v.parent).thread;
      for (let p = parent, n = 0; p && n <= byId.size; p = byId.get(p)?.parent_thread, n++) if (p === t.thread) usage(p === parent ? "a thread cannot be its own parent" : `cycle: ${parent} is under ${t.thread}`);
      return { kind: "reparent", role, thread: t.thread, repo: t.repo, parent_thread: parent, body };
    });
    if (command === "reparent") return done;
    const retired = await reclaimRetired([done.event.thread]);
    return emit({ id: done.event.id, duplicate: done.duplicate, thread: done.event.thread, retired: retired || null }, done.out + (retired ? retired + "\n" : ""));
  }
  if (command === "prune") {
    const dur = v["older-than"] ?? "48h", olderThan = parseDuration(dur) ?? usage("--older-than must be <N>m|<N>h|<N>d, e.g. 48h");
    const stale = pruneCandidates((await load()).snapshots, { repo: v.repo ?? null, olderThan, now });
    if (!stale.length) return { code: 0, out: `nothing to prune: no OPEN/STALE thread idle > ${dur}\n` };
    const rows = stale.map((t) => formatLsLine(t, now)).join("\n") + "\n";
    if (v["dry-run"]) return { code: 0, out: `would prune ${stale.length} threads idle > ${dur} (dry run, nothing written)\n${rows}` };
    let out = `pruned ${stale.length} threads idle > ${dur}\n${rows}`;
    for (const t of stale) out += (await write(() => ({ kind: "withdraw", role: LEAD_ROLE, thread: t.thread, repo: t.repo, body: `pruned: stale thread > ${dur}` }), "prune:" + t.thread)).out;
    const retired = await reclaimRetired(stale.map((t) => t.thread));
    return { code: 0, out: out + (retired ? retired + "\n" : "") };
  }
  if (command === "retire") {
    const all = v.all !== undefined;
    if (all === Boolean(positionals[0])) usage(all ? "retire takes <thread> or --all, not both" : "retire needs <thread> or --all");
    const { snapshots } = await load(), named = all ? null : snapshots.find((t) => t.thread === positionals[0]) ?? usage("unknown thread: " + positionals[0]);
    const { results, retireLine, text } = await reclaim(named ? [named] : snapshots, { dry: Boolean(v["dry-run"]), force: Boolean(v.force) });
    return named ? { code: ["skip", "kept", "partial"].includes(results[0].action) ? 1 : 0, out: retireLine(results[0]) + "\n" } : { code: 0, out: text ? text + "\n" : "no finished threads to retire\n" };
  }
  if (command === "outline") {
    const outline = await import("./outline.js"), [sub = "read", ...extra] = positionals;
    const check = (r) => { if (!r.ok) throw new Exit(r.code === 400 ? 2 : 1, r.error); return r; };
    const cwd = deps.cwd ?? process.cwd();
    const repo = v.repo ?? (await outline.cwdRepo(cwd, exec)) ?? usage("outline needs --repo: " + cwd + " names no repo");
    const mark = (n) => [n.queued && "queued " + n.queued.repo, n.promoted && "sent to " + n.promoted.repo + (n.promoted.terminal ? " " + n.promoted.terminal : " chat") + " (" + n.promoted.mode + ")", n.collapsed && "folded"].filter(Boolean);
    const line = (n) => "  ".repeat(n.depth) + "- " + (n.promoted ? "~~" + n.text + "~~" : n.text) + (mark(n).length ? "   [" + mark(n).join(", ") + "]" : "");
    if (sub === "read") {
      if (extra.length) usage("outline read takes no positional arguments");
      if (v.queue) usage("outline read takes no --queue");
      const r = check(outline.outlineView(file, repo));
      return emit({ repo: r.repo, nodes: r.nodes, rev: r.rev }, r.nodes.length ? r.nodes.map(line).join("\n") + "\n" : "(the " + r.repo + " outline is empty)\n");
    }
    if (sub === "add") {
      if (extra.length > 1) usage("outline add takes one text (quote it), or - for stdin");
      const text = (await textArg(extra[0], stdin))?.trim() || usage("outline add needs a text (or -)");
      const r = check(await outline.addOutline({ file, repo, text, queue: Boolean(v.queue), now }));
      return emit({ repo: r.repo, node: r.node, rev: r.rev }, `ok ${r.node.id} ${r.repo}${r.node.queued ? " queued" : ""}\n`);
    }
    usage("outline takes read|add");
  }
  if (command === "auto") {
    const [sub, id, ...extra] = positionals, onThread = sub === "hold" || sub === "resume", auto = await import("./reconciler.js");
    if (!["status", "tick", "hold", "resume", "pause", "unpause"].includes(sub)) usage("auto takes status|tick|hold|resume|pause|unpause");
    if (extra.length || (id !== undefined && !onThread)) usage("auto " + sub + (onThread ? " takes one <thread>" : " takes no positional arguments"));
    if (sub === "status") { const rows = await auto.autoStatus({ file, repo: v.repo ?? null, env, exec }); return emit(rows, auto.formatAutoStatus(rows)); }
    if (sub === "tick") {
      const r = await auto.runReconcileTick({ file, repo: v.repo ?? null, repoDir: v["repo-dir"] ?? deps.cwd ?? process.cwd(), dryRun: Boolean(v["dry-run"]), env, exec });
      return emit(r, auto.formatTick(r));
    }
    const reason = v.reason?.trim() || null, role = LEAD_ROLE;
    if (onThread) {
      if (sub === "hold" && !reason) usage("auto hold needs --reason");
      return write((events) => {
        const t = threadIn(events, id), goal = auto.foldAutoState(events).threads.get(t.thread) ?? usage(t.thread + " is not an autonomous goal: it was posted without --auto or --tier");
        if (t.retired || auto.confirmed(t, goal)) throw new Exit(1, t.thread + " is finished: " + t.status);
        if (Boolean(goal.held) === (sub === "hold")) throw new Exit(1, t.thread + (goal.held ? " is already held: " + oneLine(goal.held.reason) : " is not held"));
        return { kind: "auto_" + sub, role, thread: t.thread, repo: t.repo, body: reason };
      });
    }
    if (!v.repo) usage("auto " + sub + " needs --repo");
    return write((events) => {
      const r = auto.foldAutoState(events).repos.get(v.repo);
      if (sub === "pause" ? r?.paused : !r?.paused && !(r?.consecFailures >= auto.BREAKER)) throw new Exit(1, v.repo + (sub === "pause" ? " is already paused" : " is not paused"));
      return { kind: "auto_" + sub, role, thread: null, repo: v.repo, body: reason };
    });
  }
  if (command === "send") {
    const target = positionals[0] || usage("send needs <terminal>"), text = (await textArg(positionals[1], stdin)) || usage("send needs a text (or -)");
    guardMod ??= await import("./guard.js");
    if (!v.raw && !guardMod.ENVELOPE.test(text)) throw new Exit(2, "refused: agent-to-agent message must start with <hc> or <loomr> (pass --raw for raw input)");
    // A message to a thread's terminal is logged on that thread as a reply, so a lead's counts as rework: checked before it is sent.
    const role = pickRole("reply", v.role, LEAD_ROLE), events = v.raw ? [] : await readEvents(file);
    const bound = v.raw ? null : sortThreads(foldThreads(events).filter((t) => !t.retired && t.terminal === target))[0] ?? null;
    if (rethink && !(bound && role === LEAD_ROLE)) usage("--rethink goes with a lead's send that a thread logs (not --raw, and the terminal holds a thread)");
    if (bound && role === LEAD_ROLE) reworkGate(events, bound.thread);
    const name = pickRuntime(target, v.runtime), sent = await makeRuntime(name, { env, exec }).send(target, text);
    if (!sent.ok) throw new Exit(1, `send to ${name} ${target} failed: ${sent.note}`);
    const logged = bound ? `logged ${(await write(() => ({ kind: "reply", role, thread: bound.thread, repo: bound.repo, body: text, rethink }), null)).event.id} ${bound.thread}\n` : "";
    return { code: 0, out: `sent ${name} ${target}\n${logged}` };
  }
  usage("unknown command: " + command);
}
