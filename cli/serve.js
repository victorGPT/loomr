import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { realpathSync, statSync, watch } from "node:fs";
import { look, readThreads, sortThreads, liveCandidates, fullBody, DEFAULT_FILE, Exit } from "./ledger.js";
import { closeDb, openDb } from "./db.js";
import { executeBrief, executeReply, executeTalk, humanCaller, stopExec } from "./commands.js";
import { isRunning, readMeta } from "./exec.js";
import { configPath, discoverModels, readWebConfig, saveWebConfig } from "./config.js";
import { makeRuntime, NoAnswer, noAnswer, spawnExec } from "./runtime.js";
import { clearServePid, fileStamp, patience, STAMP_SLACK_MS, steadyStamp, storeStamp, writeServePid } from "./notify-queue.js";
import { chatHub, REPO_RE } from "./chat.js";
import { readOrchFeed, sendToOrch, interruptOrch, sendKeysOrch, sendCode, liveTerminal, renameOrch, readOrchCard, answerOrch, approveOrch, modfeedBin, ORCH_TERMINAL_RE, FEED_LIMIT, PicRegistry, attachPics, helperCommands, readPicture, saveUpload, pasteFile, typeOfPath, IMAGE_TYPES, UPLOAD_MAX } from "./orch-bridge.js";
import { mapTerminals, terminalRepos, listLiveOrchestrators, queryHc } from "./terminals.js";
import { isDir, scanSkills } from "./skills.js";
import { closeWorkspace, openWorkspace, workspaceList } from "./leads.js";
import { readPrompts, writePrompts } from "./prompts.js";
import { outlineView, saveOutline, promoteOutlineNode } from "./outline.js";
import { HC_TTL_MS, shareHc, startLoops } from "./serve-loop.js";
import { VERSION } from "./update.js";
import { bareTerminal, senderTerminal, firstLine, isPending, isSettled, byActivity, compactThread, execRow, execThread, streamCards } from "../core/view.js";
import PAGE from "../web/dist/index.html" with { type: "text" };

const BUILD_ID = Bun.hash(PAGE).toString(36);
export const LIVE_HEAD = typeof __LOOMR_HEAD__ === "string" && __LOOMR_HEAD__ ? __LOOMR_HEAD__ : null;
const CLIENT_ERROR_MAX = 2048, TELEMETRY_RING_MAX = 20;
const clipTelemetry = (s, max) => {
  const clean = String(s ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 3) + "..." : clean;
};
const MARKERS_TTL_MS = 60_000;
export const MODELS_TTL_MS = 60_000;
export const ORCH_FEED_TTL_MS = 2500, ORCH_FEED_MAX_AGE_MS = 30_000;
const logStamp = (path) => { try { return fileStamp(path); } catch { return null; } };
const json = (v, status = 200, headers = {}) => Response.json(v, { status, headers });
const bad = (status, error) => json({ ok: false, error }, status);
const str = (o, k, trim = false) => (typeof o?.[k] === "string" ? (trim ? o[k].trim() : o[k]) : "");

const INDEX = new WeakMap(), READ = new Map();
function feedNow(file) {
  const at = storeStamp(file), hit = READ.get(file);
  if (at !== null && hit?.at === at) return hit;
  const box = { at, ...look(file, (feed) => ({ seq: feed.seq(), ix: indexOf(feed) })) };
  if (READ.size >= 16) READ.clear();
  READ.set(file, box);
  return box;
}
const feedIndex = (file) => feedNow(file).ix;
const indexOf = (feed) => {
  const events = feed.events();
  let ix = INDEX.get(events);
  if (!ix) {
    const snapshots = feed.threads(), current = snapshots.filter((t) => !t.retired), eventsOf = new Map(current.map((t) => [t.thread, []]));
    for (const e of events) eventsOf.get(e.thread)?.push(e);
    ix = { snapshots, current, eventsOf, byId: new Map(current.map((t) => [t.thread, t])), settled: current.filter(isSettled).sort(byActivity), open: sortThreads(current.filter((t) => !isSettled(t))) };
    INDEX.set(events, ix);
  }
  return ix;
};
const jobOf = (file, t) => { const meta = execThread(t) ? readMeta(file, t.thread) : null; return isRunning(meta) ? execRow(meta) : null; };
const liveJobs = (file, ix) => ix.current.flatMap((t) => { const job = jobOf(file, t); return job ? [[t.terminal, job]] : []; });
const rowOf = (file, ix, t, hit = null) => compactThread(t, ix.eventsOf.get(t.thread), hit, jobOf(file, t));
const inRepo = (list, repo) => (repo ? list.filter((t) => t.repo === repo) : list);

export async function terminalsView(file, { env = process.env, exec = spawnExec, hcData = null } = {}) {
  const hc = hcData ?? (await queryHc(exec)), ix = feedIndex(file), rex = env.FEED_LIVE === undefined && hasRex(ix) ? await makeRuntime("rex", { env, exec }).status() : null;
  const dark = [!hc.ok && noAnswer("hc", hc.why), rex && !rex.ok && noAnswer("rex", rex.why)].filter(Boolean).join("; ");
  const all = env.FEED_LIVE !== undefined
    ? new Map(env.FEED_LIVE.split(",").map((t) => t.trim()).filter(Boolean).map((id) => [id, null]))
    : new Map([...hc.list.filter((t) => t?.state === "live").flatMap((t) => [t.address, t.name].filter(Boolean).map((id) => [id, t.status ?? null])),
      ...(rex?.live ?? []), ...liveJobs(file, ix).map(([id]) => [id, "working"])]);
  const live = {};
  for (const t of ix.current) if (t.terminal && all.has(t.terminal)) live[t.terminal] = all.get(t.terminal) ?? null;
  return { terminals: mapTerminals(hc.list, terminalRepos({ file, threads: ix.snapshots, terminals: hc.list })), live, ...(dark ? { unknown: dark } : {}) };
}
const hasRex = (ix) => liveCandidates(ix.snapshots).some((t) => t.runtime === "rex");

export const VERIFIED_WINDOW = 20;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
export function idempotencyKey(req, input, thread) {
  const header = req.headers.get("idempotency-key"), body = input?.idempotency_key;
  if (body !== undefined && body !== null && typeof body !== "string") return { error: "idempotency_key is a string when set" };
  if (header !== null && body != null && header !== body) return { error: "the Idempotency-Key header and idempotency_key differ" };
  const key = body ?? header;
  if (key === null || key === undefined) return { key: null };
  if (!IDEMPOTENCY_KEY_RE.test(key)) return { error: "an idempotency key is 8-128 of A-Z a-z 0-9 _ . : -" };
  return { key: "web:" + thread + ":" + key };
}
export const DISMISS_TEXT = "dismissed: obsolete";
export async function state(file, { repo = null, held = new Set() } = {}) {
  const ix = feedIndex(file), stats = new Map();
  for (const t of ix.current) {
    const s = stats.get(t.repo) ?? stats.set(t.repo, { blocked: 0, verified: 0, latest: "" }).get(t.repo);
    if (isPending(t)) s.blocked++;
    if (isSettled(t)) s.verified++;
    if ((t.updated ?? "") > s.latest) s.latest = t.updated ?? "";
  }
  const settled = inRepo(ix.settled, repo), threads = [...inRepo(ix.open, repo), ...settled.filter((t, i) => i < VERIFIED_WINDOW || held.has(t.terminal))];
  const repos = [...stats.keys()].sort().map((r) => ({ repo: r, blocked: stats.get(r).blocked, verified: stats.get(r).verified }));
  let chat_repo = null, best = "";
  for (const { repo: r } of repos) { const { latest } = stats.get(r); if (latest > best) { best = latest; chat_repo = r; } }
  return { repo, threads: threads.map((t) => rowOf(file, ix, t)), verified_total: settled.length, repos, chat_repo };
}

export const PAGE_ROWS = 20, PAGE_MAX = 100;
export async function threadsPage(file, { repo = null, group = null, dispatcher = null, q = "", offset = 0, limit = PAGE_ROWS, ids = null } = {}) {
  const ix = feedIndex(file);
  if (ids) { const threads = ids.slice(0, PAGE_MAX).map((id) => ix.byId.get(id)).filter(Boolean).map((t) => rowOf(file, ix, t)); return { threads, total: threads.length, offset: 0, limit: PAGE_MAX }; }
  let list = inRepo(group === "verified" ? ix.settled : group === "active" ? ix.open : [...ix.open, ...ix.settled], repo), hits = new Map();
  if (dispatcher) { const id = bareTerminal(dispatcher); list = id ? list.filter((t) => senderTerminal(t, ix.eventsOf.get(t.thread)) === id) : []; }
  if (q.trim()) {
    hits = new Map(streamCards(list, ix.eventsOf, q).map((c) => [c.thread.thread, c.matchedHistory ? c.event : null]));
    list = list.filter((t) => hits.has(t.thread));
  }
  return { threads: list.slice(offset, offset + limit).map((t) => rowOf(file, ix, t, hits.get(t.thread))), total: list.length, offset, limit };
}

export const hostOk = (host) => {
  const n = String(host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return Boolean(n) && (n === "localhost" || /^[\d.]+$/.test(n) || n.includes(":") || !n.includes(".") || n.endsWith(".ts.net"));
};
export const TERMINAL_RE = /^[a-zA-Z0-9_-]{1,32}$/;
export const defaultChat = (file, env, exec) => chatHub({ dir: dirname(file) + "/chat", env, brief: async (repo) => (await executeBrief({ file, repo, env, exec })).text });

const crossOrigin = (req) => { const origin = req.headers.get("origin"); return Boolean(origin && origin !== "null" && new URL(origin).host !== req.headers.get("host")); };
async function jsonPost(req) {
  if (req.method !== "POST") return { error: bad(405, "POST only") };
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return { error: bad(415, "content-type must be application/json") };
  if (crossOrigin(req)) return { error: bad(403, "cross-origin request refused") };
  return { input: await req.json().catch(() => null) };
}
async function readCapped(req, max) {
  if (!req.body) return new Uint8Array(0);
  const parts = [], reader = req.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}
const packed = (view) => { const text = JSON.stringify(view); return { text, etag: '"' + Bun.hash(text).toString(36) + '"' }; };
const tagged = (req, { text, etag }, { body = () => text, headers = {} } = {}) => (req.headers.get("if-none-match") === etag
  ? new Response(null, { status: 304, headers: { ...headers, etag } })
  : new Response(body(), { headers: { "content-type": "application/json", "cache-control": "no-store", ...headers, etag } }));
const PIC_HEADERS = { "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" };
const sse = (chat, repo) => {
  const enc = new TextEncoder(); let off = () => {};
  return new Response(new ReadableStream({
    start(c) { c.enqueue(enc.encode(": ok\n\n")); off = chat.subscribe(repo, (m) => { try { c.enqueue(enc.encode("data: " + JSON.stringify(m) + "\n\n")); } catch { off(); } }); },
    cancel() { off(); },
  }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
};

export const SKILLS_TTL_MS = 15_000;
export const BUILTIN_COMMANDS = Object.entries({
  boost: "Spend more effort on this task",
  browser: "Drive a browser for this task",
  clear: "Clear the conversation and start fresh",
  compact: "Summarize the conversation to free context",
  goal: "Set a goal to work toward until it is met",
  "grill-me": "Question a plan until it holds up",
  learn: "Save a lesson from this session",
  plan: "Plan before making changes",
  schedule: "Run a task on a schedule",
}).map(([name, description]) => ({ name, description, source: "builtin" }));


export function listSkills({ cwd, home }) {
  const all = new Map(BUILTIN_COMMANDS.map((s) => [s.name, s]));
  for (const s of scanSkills({ cwd, home })) all.set(s.name, { ...s, description: s.description || (all.get(s.name)?.description ?? "") });
  return [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const HC_IDLE_TICKS = 5;
export const STATE_STAMP_MS = 100, STATE_TICK_MS = 3000, STATE_BEAT_MS = 15_000, STATE_IDLE_MS = 2000;
function stateHub({ file, build, etagsOf, onFeed, tickMs, stampMs = STATE_STAMP_MS }) {
  const enc = new TextEncoder(), clients = new Set();
  const stampOf = () => { let box = null; try { box = feedNow(file); } catch {} if (box === null || box !== lastBox) movedAt = Date.now(); lastBox = box; return box?.seq ?? null; };
  let timers = [], running = false, again = false, closed = false, lastStamp, lastBox = null, movedAt = 0, polling = null, polledAt = 0, watcher = null;
  const send = (c, text) => { try { c.out.enqueue(enc.encode(text)); } catch { leave(c); } };
  const syncStamp = () => {
    const stamp = stampOf();
    const changed = lastStamp !== undefined && stamp !== lastStamp;
    lastStamp = stamp;
    return changed;
  };
  const check = async () => {
    if (running) { again = true; return; }
    running = true;
    do {
      again = false;
      const tags = JSON.stringify({ ...(await etagsOf().catch(() => ({ etag: null, termEtag: null }))), build });
      for (const c of [...clients]) if (c.tags !== tags) { c.tags = tags; send(c, "data: " + tags + "\n\n"); }
    } while (again && clients.size);
    running = false;
  };
  const poke = () => { if (clients.size) { lastStamp = stampOf(); onFeed(); check(); } };
  const pollIn = (ms) => { clearTimeout(polling); polling = setTimeout(poll, ms); };
  const poll = () => {
    polledAt = Date.now();
    if (syncStamp()) { onFeed(); check(); }
    if (clients.size) pollIn(patience(Date.now() - movedAt, stampMs, STATE_IDLE_MS));
  };
  const tick = () => { if (syncStamp()) onFeed(); check(); };
  const unwatch = () => { watcher?.close(); watcher = null; };
  const follow = () => {
    try {
      const store = realpathSync(file), names = [basename(store), basename(store) + "-wal"];
      watcher = watch(dirname(store), { persistent: false }, (_, name) => { if (clients.size && names.includes(String(name))) { movedAt = Date.now(); pollIn(Math.max(0, Math.min(stampMs, polledAt + stampMs - Date.now()))); } });
      watcher.on("error", unwatch);
    } catch { unwatch(); }
  };
  const stop = () => { for (const t of timers) clearInterval(t); clearTimeout(polling); unwatch(); timers = []; lastStamp = undefined; };
  const leave = (c) => { if (clients.delete(c) && !clients.size) stop(); };
  const join = (c) => {
    clients.add(c);
    send(c, "retry: 1000\n\n");
    if (!timers.length) {
      onFeed();
      lastStamp = stampOf();
      follow();
      pollIn(stampMs);
      timers = [
        setInterval(tick, tickMs),
        setInterval(() => { for (const x of [...clients]) send(x, ": beat\n\n"); }, STATE_BEAT_MS),
      ];
    }
    check();
  };
  return {
    poke,
    response: () => {
      if (closed) return bad(503, "server is closing");
      const c = { out: null, tags: undefined };
      return new Response(new ReadableStream({ start(out) { c.out = out; join(c); }, cancel() { leave(c); } }),
        { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
    },
    close: () => { closed = true; for (const c of [...clients]) { leave(c); try { c.out.close(); } catch {} } },
  };
}

export const configHandoffText = (path) => [
  "<loomr> CONFIG: the human opened Settings and asked you to configure loomr with them.",
  "1. Run loomr config --schema: the current values, every section, field and rule, and the installed agent CLIs with their live models. Run pi --list-models <keyword> only if the human wants a specific Pi model.",
  "2. Summarize the current setup briefly, in the human's language, and propose a concrete config that is ready to apply, fitted to what is installed and to their goal. If they have not stated a goal yet, also ask what to tweak.",
  "3. Write changes only with loomr config apply (a JSON object on stdin, each section whole); never edit the file by hand. It writes all of it or nothing; on exit 2, fix what it names and apply again.",
  "4. Right after applying, verify end to end: run loomr config (every role, every named worker profile and the decision model status, with no ! problem line) and loomr lead --print-cmd (the Lead's launch command resolves with the new config). Only then report what changed and what these checks showed, failures included.",
  "Config file: " + path,
].join("\n");
export async function configHandoff({ file, env, exec, repo = null, terminal = null, terminals = null, dark = null, chat = null }) {
  const path = configPath(env), text = configHandoffText(path), id = terminal?.replace(/^hc:/, "") ?? null;
  const leads = await listLiveOrchestrators({ file, env, exec, terminals });
  const [lead, mode] = [[id && leads.find((o) => o.terminal === id), "terminal"], [repo && leads.find((o) => o.repo === repo), "repo_lead"], [leads.find((o) => o.guarded), "any_lead"]].find(([o]) => o) ?? [];
  if (lead) {
    const r = await sendToOrch({ terminal: lead.terminal, text, env, exec, terminals });
    if (r.ok || r.kind === "not_started") return { ok: true, delivered: { terminal: lead.terminal, repo: lead.repo, mode, ...(r.ok ? {} : { note: r.error }) }, path };
    return { ok: true, delivered: null, path, reason: "the send to Lead " + lead.terminal + " failed: " + r.error };
  }
  if (dark) return { ok: true, delivered: null, path, reason: dark };
  if (repo && chat?.send) {
    try { await chat.send(repo, text); return { ok: true, delivered: { terminal: null, repo, mode: "chat" }, path }; }
    catch (e) { return { ok: true, delivered: null, path, reason: "the web Chat of " + repo + " did not start: " + String(e?.message ?? e) }; }
  }
  return { ok: true, delivered: null, path, reason: repo ? "no live Lead, and no web Chat for " + repo : "no live Lead, and no project picked" };
}

export function handler({ env = process.env, exec, hc = null, sys, chat, modfeedTimeoutMs, stateTickMs = STATE_TICK_MS, stateStampMs = STATE_STAMP_MS, buildId = BUILD_ID, liveHead = LIVE_HEAD, update = () => null, loops = () => ({}) } = {}) {
  const buildHeader = { "x-loomr-build": buildId };
  const telemetry = { errors_5xx: 0, client_errors: 0, last_error: null, ring: [], get loops() { return loops(); } };
  const recordTelemetry = (entry, summary) => {
    telemetry.ring.push(entry);
    if (telemetry.ring.length > TELEMETRY_RING_MAX) telemetry.ring.shift();
    telemetry.last_error = clipTelemetry(summary, 240);
  };
  const file = env.FEED_FILE || DEFAULT_FILE, runExec = hc ?? shareHc(exec ?? spawnExec, { idleMs: HC_IDLE_TICKS * stateTickMs }), respCache = new Map();
  let models = null;
  chat ??= defaultChat(file, env, exec);
  let hcGood = null, hcSeen = null, hcFrom = null;
  const seeHc = (entry) => {
    if (entry === hcFrom) return hcSeen;
    const { got } = entry;
    if (got.ok) hcGood = got;
    hcSeen = got.ok ? got : { ...got, list: hcGood?.list ?? [], sig: got.why + "|" + hcGood?.sig, never: !hcGood };
    hcFrom = entry;
    return hcSeen;
  };
  const getHc = async () => { const flight = runExec.glance().then(seeHc); return hcSeen && !hcSeen.ok ? hcSeen : flight; };
  const hcNow = async () => { if (hcSeen && !hcSeen.ok) runExec.drop(); const { ok, list, why } = seeHc(await runExec.now()); if (!ok) throw new NoAnswer(noAnswer("hc", why)); return list; };
  let termBox = null;
  const terminalsOf = async () => {
    const hcData = await getHc(), { seq, ix } = feedNow(file), sig = [seq, hcData.sig, ...liveJobs(file, ix).map(([id]) => id)].join("|");
    if (!termBox || termBox.sig !== sig || Date.now() - termBox.at >= (termBox.rex ? HC_TTL_MS : MARKERS_TTL_MS)) {
      const at = Date.now(), view = await terminalsView(file, { env, exec: runExec, hcData });
      termBox = { ...packed(view), sig, at, rex: hasRex(feedIndex(file)), held: new Set(Object.keys(view.live)), repos: new Set(view.terminals.map((t) => t.repo)) };
    }
    return termBox;
  };
  const stateOf = async (repo) => {
    const { held, repos } = await terminalsOf(), { seq, ix } = feedNow(file), notice = update() ?? null, sig = seq + "|" + [...held].sort() + "|" + JSON.stringify([notice, liveJobs(file, ix)]);
    let hit = respCache.get(repo ?? "");
    if (!hit || hit.sig !== sig) {
      if (repo && !repos.has(repo) && !feedIndex(file).snapshots.some((t) => t.repo === repo)) return null;
      hit = { ...packed({ ...(await state(file, { repo, held })), update: notice }), sig };
      if (respCache.size >= 32) respCache.clear();
      respCache.set(repo ?? "", hit);
    }
    return hit;
  };
  const states = stateHub({ file, build: buildId, etagsOf: async () => ({ etag: (await stateOf(null)).etag, termEtag: (await terminalsOf()).etag }), onFeed: () => { runExec.drop(); runExec.wake(); }, tickMs: stateTickMs, stampMs: stateStampMs });
  const orchFeeds = new Map(), orchLogs = new Map(), orchCards = new Map(), modfeedRuns = new Map();
  let drops = 0;
  const feedExec = (cmd) => {
    if (cmd[0] !== modfeedBin(env)) return runExec(cmd);
    const key = cmd.join("\0");
    let run = modfeedRuns.get(key);
    if (!run) {
      run = Promise.resolve().then(() => runExec(cmd));
      run.at = Date.now();
      run.finally(() => modfeedRuns.delete(key)).catch(() => {});
      modfeedRuns.set(key, run);
    }
    return run;
  };
  const pics = new PicRegistry(), picFiles = new Map();
  let caps = null;
  const helperHas = async (name) => {
    if (!caps || (!caps.ok && Date.now() - caps.at > 60_000)) {
      const box = { at: Date.now(), ok: false };
      box.p = helperCommands({ env, exec: runExec }).then((l) => { box.ok = l.length > 0; return new Set(l); });
      caps = box;
    }
    return (await caps.p).has(name);
  };
  const picture = (t, size, entry) => {
    const key = t + "|" + size, hit = picFiles.get(key);
    if (hit?.flight) return hit.flight;
    if (hit?.path && (() => { try { return statSync(hit.path).isFile(); } catch { return false; } })()) return Promise.resolve({ ok: true, path: hit.path });
    const flight = readPicture({ ...entry, size, env, exec: runExec }).then((r) => {
      if (r.ok) { if (picFiles.size >= 2000) picFiles.clear(); picFiles.set(key, { path: r.path }); } else picFiles.delete(key);
      return r;
    });
    picFiles.set(key, { flight });
    return flight;
  };
  const dropFeed = (terminal) => {
    drops++;
    runExec.drop(); runExec.wake();
    for (const kept of [orchFeeds, orchCards]) for (const k of kept.keys()) if (k.startsWith(terminal + "|")) kept.delete(k);
  };
  const orchCard = async (input) => {
    const hc = await getHc(), t = liveTerminal(hc.list, input.terminal), log = orchLogs.get(input.terminal), stamp = log ? steadyStamp([log]) : null, turn = drops;
    const key = input.terminal + "|" + Bun.hash(JSON.stringify([input.answers ?? null, input.question ?? null])).toString(36), sig = t ? [t.status, t.turn, t.agent, stamp].join("|") : null, hit = orchCards.get(key);
    if (hit && hit.sig === sig && Date.now() - hit.at < (hit.firm ? ORCH_FEED_MAX_AGE_MS : patience(Date.now() - hit.since, ORCH_FEED_TTL_MS, ORCH_FEED_MAX_AGE_MS))) return hit.r;
    const r = await readOrchCard({ ...input, all: input.all ?? false, env, exec: feedExec, terminals: hc.list, timeoutMs: modfeedTimeoutMs });
    if (!r.ok || !sig || turn !== drops) return r;
    const at = Date.now(), text = JSON.stringify(r), firm = stamp !== null && r.card !== null && !r.card.unread && !String(r.card.request).startsWith("screen-");
    if (orchCards.size >= 64) orchCards.clear();
    orchCards.set(key, { r, sig, text, at, firm, since: hit?.sig === sig && hit.text === text ? hit.since : at });
    return r;
  };
  const orchFeed = (terminal, limit) => {
    const key = terminal + "|" + limit, hit = orchFeeds.get(key);
    if (hit?.flight) return hit.flight;
    if (hit && !hit.stamp && Date.now() - hit.at < ORCH_FEED_TTL_MS) return Promise.resolve(hit);
    const read = async () => {
      if (hit?.stamp && logStamp(hit.log)?.key !== hit.stamp) runExec.wake();
      const [hc, pictures] = await Promise.all([getHc(), helperHas("picture")]);
      const t = liveTerminal(hc.list, terminal), sig = t ? [t.status, t.turn, t.agent, pictures].join("|") : null;
      if (hit?.stamp && sig === hit.sig && Date.now() - hit.at < ORCH_FEED_MAX_AGE_MS && logStamp(hit.log)?.key === hit.stamp) { hit.at = Date.now(); return hit; }
      let since = Date.now();
      const exec = (cmd) => { const run = feedExec(cmd); since = Math.min(since, run.at ?? since); return run; };
      const { log, ...view } = await readOrchFeed({ terminal, limit, env, exec, terminals: hc.list, timeoutMs: modfeedTimeoutMs, pictures });
      if (view.ok && log) { if (orchLogs.size >= 64) orchLogs.clear(); orchLogs.set(terminal, log); }
      if (view.ok) view.rows = attachPics(view.rows, { log, registry: pics, env });
      const seen = view.ok && log && sig ? logStamp(log) : null, stamp = seen && seen.mtimeMs < since - STAMP_SLACK_MS ? seen.key : null;
      const text = JSON.stringify(view);
      return { at: Date.now(), text, ok: view.ok, etag: '"' + Bun.hash(text).toString(36) + '"', log, sig, stamp };
    };
    const flight = read().then((box) => {
      if (orchFeeds.get(key)?.flight !== flight) return box;
      if (orchFeeds.size >= 64) orchFeeds.clear();
      orchFeeds.set(key, box);
      return box;
    }, (e) => { if (orchFeeds.get(key)?.flight === flight) orchFeeds.delete(key); throw e; });
    orchFeeds.set(key, { flight });
    return flight;
  };

  const skillLists = new Map();
  const skillsOf = async (repo) => {
    const hit = skillLists.get(repo);
    if (hit && Date.now() - hit.at < SKILLS_TTL_MS) return hit.skills;
    const home = env.HOME || homedir();
    let cwd = null;
    if (repo) {
      const hc = await getHc(), here = mapTerminals(hc.list, terminalRepos({ file, threads: readThreads(file), terminals: hc.list }))
        .filter((t) => t.repo === repo && t.cwd && isDir(t.cwd))
        .sort((a, b) => Number(Boolean(a.parent || a.thread)) - Number(Boolean(b.parent || b.thread)));
      cwd = here[0]?.cwd ?? (isDir(join(home, repo)) ? join(home, repo) : null);
    }
    const skills = listSkills({ cwd, home });
    if (skillLists.size >= 32) skillLists.clear();
    skillLists.set(repo, { at: Date.now(), skills });
    return skills;
  };

  const route = async (req, url, path) => {
    if (!hostOk(req.headers.get("host"))) return bad(403, "host not allowed");
    try {
      if (req.method === "GET" && path === "/") return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...buildHeader } });
      if (req.method === "GET" && path === "/api/health") {
        const ix = feedIndex(file), running = loops();
        return json({
          ok: Object.values(running).every((l) => l.ok),
          version: VERSION,
          head: liveHead,
          build: buildId,
          observing: ix.current.filter((t) => t.observing).length,
          errors_5xx: telemetry.errors_5xx,
          client_errors: telemetry.client_errors,
          last_error: telemetry.last_error,
          loops: running,
        }, 200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      }
      if (path === "/api/client-error") {
        if (req.method !== "POST") return bad(405, "POST only");
        if (crossOrigin(req)) return bad(403, "cross-origin request refused");
        if (Number(req.headers.get("content-length")) > CLIENT_ERROR_MAX) return bad(413, "client-error body over " + CLIENT_ERROR_MAX + " bytes");
        const bytes = await readCapped(req, CLIENT_ERROR_MAX);
        if (!bytes) return bad(413, "client-error body over " + CLIENT_ERROR_MAX + " bytes");
        let input = null;
        try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
        if (!input || typeof input !== "object" || Array.isArray(input)) return bad(400, "client-error needs a JSON object");
        const message = typeof input.message === "string" ? input.message.trim() : "";
        const build = typeof input.build === "string" ? input.build : "";
        const stack = input.stack === undefined || input.stack === null ? null : typeof input.stack === "string" ? input.stack : false;
        if (!message || !build || stack === false) return bad(400, "client-error needs JSON {message, build, stack?}");
        if (build !== buildId) return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
        telemetry.client_errors++;
        const entry = { ts: new Date().toISOString(), message: clipTelemetry(message, 240), stack: stack ? clipTelemetry(stack, 512) : null };
        recordTelemetry(entry, "client: " + entry.message);
        return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
      }
      if (req.method === "GET" && path === "/api/state") {
        const repo = url.searchParams.get("repo") || null, hit = await stateOf(repo);
        if (!hit) return bad(404, "unknown repo: " + repo);
        return tagged(req, hit, { headers: buildHeader, body: () => hit.text.slice(0, -1) + ',"now":' + JSON.stringify(new Date().toISOString()) + "}" });
      }
      if (req.method === "GET" && path === "/api/terminals") return tagged(req, await terminalsOf(), { headers: buildHeader });
      if (req.method === "GET" && path.startsWith("/api/thread/")) {
        let id = "";
        try { id = decodeURIComponent(path.slice("/api/thread/".length)); } catch {}
        const ix = feedIndex(file), t = ix.byId.get(id);
        return t ? tagged(req, packed({ ok: true, thread: rowOf(file, ix, t), events: ix.eventsOf.get(id) })) : bad(404, "unknown thread: " + id);
      }
      if (req.method === "GET" && path === "/api/threads") {
        const get = (k) => url.searchParams.get(k), group = get("group") || null, int = (k, d) => (get(k) === null ? d : /^\d{1,9}$/.test(get(k)) ? Number(get(k)) : null);
        const offset = int("offset", 0), limit = int("limit", PAGE_ROWS);
        if (group && group !== "verified" && group !== "active") return bad(400, "group must be verified or active");
        if (offset === null || !limit) return bad(400, "offset and limit must be whole numbers, limit at least 1");
        const page = await threadsPage(file, { repo: get("repo") || null, group, dispatcher: get("dispatcher") || null, q: get("q") ?? "", offset, limit: Math.min(limit, PAGE_MAX), ids: get("ids")?.split(",").filter(Boolean) ?? null });
        return tagged(req, packed({ ok: true, ...page }));
      }
      if (req.method === "GET" && path === "/api/state/stream") return states.response();
      if (req.method === "GET" && path === "/api/skills") {
        const repo = url.searchParams.get("repo") ?? "";
        if (repo && !REPO_RE.test(repo)) return bad(400, "repo must match " + REPO_RE.source);
        return json({ ok: true, skills: await skillsOf(repo) }, 200, { "cache-control": "no-store" });
      }
      if (req.method === "GET" && path === "/api/prompts") return json({ ok: true, prompts: readPrompts(file) }, 200, { "cache-control": "no-store" });
      if (path === "/api/prompts/save") {
        const { input, error } = await jsonPost(req); if (error) return error;
        try { return json({ ok: true, prompts: writePrompts(file, input?.prompts) }, 200, { "cache-control": "no-store" }); }
        catch (e) { return bad(e?.code === 400 ? 400 : 500, String(e?.message ?? e)); }
      }
      if (req.method === "GET" && path === "/api/models") {
        if (url.searchParams.get("refresh") === "1" || !models || Date.now() - models.at > MODELS_TTL_MS) models = { at: Date.now(), p: discoverModels({ env, ...(exec ? { exec } : {}) }) };
        return json(await models.p, 200, { "cache-control": "no-store" });
      }
      if (path === "/api/config") {
        const headers = { "cache-control": "no-store" };
        if (req.method === "GET") {
          try { return json({ ok: true, ...readWebConfig(env) }, 200, headers); }
          catch (e) { if (e instanceof Exit) return json({ ok: false, error: e.message }, 500, headers); throw e; }
        }
        const { input, error } = await jsonPost(req);
        if (error) return error;
        try { return json({ ok: true, ...saveWebConfig(env, input) }, 200, headers); }
        catch (e) { if (e instanceof Exit) return json({ ok: false, error: e.message }, 400, headers); throw e; }
      }
      if (path === "/api/config/handoff") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const repo = input?.repo ?? null, terminal = input?.terminal ?? null;
        if (repo !== null && (typeof repo !== "string" || !REPO_RE.test(repo))) return bad(400, "repo must match " + REPO_RE.source);
        if (terminal !== null && (typeof terminal !== "string" || !ORCH_TERMINAL_RE.test(terminal.replace(/^hc:/, "")))) return bad(400, "terminal must match " + ORCH_TERMINAL_RE.source);
        const hc = await getHc(), r = await configHandoff({ file, env, exec: runExec, repo, terminal, terminals: hc.list, dark: hc.ok ? null : noAnswer("hc", hc.why), chat });
        if (r.delivered?.terminal) dropFeed(r.delivered.terminal);
        return json(r, 200, { "cache-control": "no-store" });
      }
      if (req.method === "GET" && path === "/api/body") {
        const id = url.searchParams.get("id");
        if (!id) return bad(400, "body needs ?id=<event_id>");
        const e = look(file, (feed) => feed.event(id));
        return e ? json({ ok: true, id, body: fullBody(file, e) ?? "" }) : bad(404, "unknown event: " + id);
      }
      if (req.method === "GET" && path === "/api/terminal") {
        const id = url.searchParams.get("id") ?? "";
        if (!TERMINAL_RE.test(id)) return bad(400, "terminal id must match " + TERMINAL_RE.source);
        const r = await runExec(["hc", "read", id]);
        return r.code !== 0 ? bad(502, firstLine(r.stderr || r.stdout) || "hc read exited " + r.code) : json({ ok: true, id, text: r.stdout });
      }
      if (path === "/api/terminal/send") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const id = str(input, "id"), text = str(input, "text", true);
        if (!TERMINAL_RE.test(id)) return bad(400, "terminal id must match " + TERMINAL_RE.source);
        if (!text) return bad(400, "send needs JSON {id, text, key} with a non-empty text");
        const idem = idempotencyKey(req, { idempotency_key: input.key }, "@" + id); if (idem.error) return bad(400, idem.error);
        let r;
        try { r = await executeTalk({ file, caller: humanCaller(env), terminal: id, text, key: idem.key, env, exec: runExec }); }
        catch (e) { if (!e?.stale) throw e; return json({ ok: false, step: "send", stale: true, error: e.message }, 409); }
        const on = r.thread ? { thread: r.thread } : {};
        if (r.thread) states.poke();
        if (!r.ok) return json({ ok: false, step: "send", ...on, ...(r.kind ? { kind: r.kind } : {}), error: r.error }, sendCode(r.kind));
        if (r.sent) dropFeed(id);
        return json({ ok: true, ...on, sent: r.sent, ...(r.duplicate ? { duplicate: true } : {}) });
      }
      if (req.method === "GET" && path === "/api/orch/list") {
        const repo = url.searchParams.get("repo") || null, hc = await getHc(), dark = hc.ok ? null : noAnswer("hc", hc.why);
        if (hc.never) return json({ ok: false, repo, error: dark }, 200, { "cache-control": "no-store" });
        const orchestrators = await listLiveOrchestrators({ file, env, exec: runExec, repo, terminals: hc.list });
        const workspaces = repo ? null : await workspaceList({ file, env, exec: runExec, terminals: hc.list, leads: orchestrators });
        return json({ ok: true, repo, orchestrators, ...(workspaces ? { workspaces } : {}), ...(dark ? { unknown: dark } : {}) }, 200, { "cache-control": "no-store" });
      }
      if (req.method === "GET" && path === "/api/orch/feed") {
        const terminal = url.searchParams.get("terminal") ?? "", limit = Number.parseInt(url.searchParams.get("limit") ?? "", 10) || FEED_LIMIT;
        if (!ORCH_TERMINAL_RE.test(terminal)) return bad(400, "terminal must match " + ORCH_TERMINAL_RE.source);
        const box = await orchFeed(terminal, limit), headers = { "cache-control": "no-store", etag: box.etag };
        if (req.headers.get("if-none-match") === box.etag) return new Response(null, { status: 304, headers });
        return new Response(box.text, { status: 200, headers: { "content-type": "application/json", ...headers } });
      }
      if (path === "/api/orch/send") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const r = await sendToOrch({ terminal: input?.terminal, text: input?.text, files: input?.files, env, exec: runExec, terminals: await hcNow(), feed: file, interrupt: input?.interrupt === true });
        if (!r.ok) return json({ ok: false, terminal: r.terminal, ...(r.kind ? { kind: r.kind } : {}), error: r.error }, r.code ?? 502);
        dropFeed(r.terminal);
        return json({ ok: true, terminal: r.terminal, synced: r.synced ?? [] });
      }
      if (path === "/api/orch/interrupt") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const r = await interruptOrch({ terminal: input?.terminal, timeout: input?.timeout, env, exec: runExec, terminals: await hcNow() });
        if (!r.ok) return json({ ok: false, terminal: r.terminal, error: r.error }, r.code ?? 502);
        dropFeed(r.terminal);
        return json({ ok: true, terminal: r.terminal, result: r.result });
      }
      if (path === "/api/orch/keys") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const r = await sendKeysOrch({ terminal: input?.terminal, keys: input?.keys, env, exec: runExec, terminals: await hcNow() });
        if (!r.ok) return json({ ok: false, terminal: r.terminal, error: r.error }, r.code ?? 502);
        dropFeed(r.terminal);
        return json({ ok: true, terminal: r.terminal, keys: r.keys });
      }
      if (path === "/api/orch/card" || path === "/api/orch/answer" || path === "/api/orch/approve") {
        const card = path === "/api/orch/card", headers = { "cache-control": "no-store" };
        let input = {};
        if (card && req.method === "GET") {
          input = { terminal: url.searchParams.get("terminal") ?? "" };
          if (!ORCH_TERMINAL_RE.test(input.terminal)) return bad(400, "terminal must match " + ORCH_TERMINAL_RE.source);
        } else {
          const got = await jsonPost(req); if (got.error) return got.error;
          if (!got.input || typeof got.input !== "object" || Array.isArray(got.input)) return bad(400, "needs a JSON object body");
          input = got.input;
        }
        const reads = card && input.all !== true, common = reads ? null : { terminal: input.terminal, env, exec: runExec, terminals: await hcNow(), timeoutMs: modfeedTimeoutMs };
        const r = reads ? await orchCard({ terminal: input.terminal, all: input.all, answers: input.answers ?? null, question: input.question ?? null })
          : card ? await readOrchCard({ ...common, all: true, answers: input.answers ?? null, question: input.question ?? null })
          : path === "/api/orch/answer" ? await answerOrch({ ...common, request: input.request, answers: input.answers })
          : await approveOrch({ ...common, request: input.request, allow: input.allow });
        if (!card || (r.ok && input.all === true)) dropFeed(r.terminal ?? String(input.terminal));
        if (!r.ok) return json({ ok: false, terminal: r.terminal, error: r.error }, r.code ?? 502, headers);
        const { code, ...out } = r;
        return json(out, 200, headers);
      }
      if (path === "/api/workspace/open" || path === "/api/workspace/close") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const go = path === "/api/workspace/open" ? openWorkspace : closeWorkspace;
        const { code, ...r } = await go({ file, env, exec: runExec, terminals: await hcNow(), input });
        runExec.drop();
        states.poke();
        return json(r, r.ok ? 200 : code ?? 500, { "cache-control": "no-store" });
      }
      if (path === "/api/orch/rename") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const r = await renameOrch({ terminal: input?.terminal, name: input?.name, file, env, exec: runExec, terminals: await hcNow() });
        if (r.ok) { runExec.drop(); termBox = null; states.poke(); }
        return r.ok ? json({ ok: true, terminal: r.terminal, name: r.name }) : json({ ok: false, terminal: r.terminal, error: r.error }, r.code);
      }
      if (path === "/api/orch/upload") {
        if (req.method !== "POST") return bad(405, "POST only");
        if (crossOrigin(req)) return bad(403, "cross-origin request refused");
        const type = req.headers.get("content-type") ?? "";
        if (!IMAGE_TYPES[type.split(";")[0].trim().toLowerCase()]) return bad(415, "content-type must be image/png, image/jpeg, image/webp or image/gif");
        if (Number(req.headers.get("content-length")) > UPLOAD_MAX) return bad(413, "picture over " + UPLOAD_MAX / 1048576 + " MB");
        const bytes = await readCapped(req, UPLOAD_MAX);
        if (!bytes) return bad(413, "picture over " + UPLOAD_MAX / 1048576 + " MB");
        const r = saveUpload({ bytes, type, env });
        return r.ok ? json(r) : bad(r.code, r.error);
      }
      if (req.method === "GET" && path === "/api/orch/pic") {
        const p = url.searchParams.get("path"), t = url.searchParams.get("t");
        let found = null;
        if (p !== null) {
          found = pasteFile(p, env);
          if (!found) return bad(403, "not an uploaded picture");
        } else if (t !== null) {
          const entry = pics.get(t);
          if (!entry) return bad(403, "unknown picture");
          const r = await picture(t, url.searchParams.get("size") === "view" ? "view" : "thumb", entry);
          if (!r.ok) return bad(r.code ?? 502, r.error);
          found = r.path;
        } else return bad(400, "pic needs ?path= or ?t=");
        return new Response(Bun.file(found), { headers: { "content-type": typeOfPath(found), ...PIC_HEADERS } });
      }
      if (path.startsWith("/api/chat/")) {
        const action = path.slice(10);
        if (req.method === "GET" && (action === "history" || action === "stream")) {
          const repo = url.searchParams.get("repo") ?? "";
          if (!REPO_RE.test(repo)) return bad(400, "repo must match " + REPO_RE.source);
          return action === "history" ? json({ ok: true, ...chat.history(repo) }) : sse(chat, repo);
        }
        if (!["send", "ipc", "reset"].includes(action)) return bad(404, "not found");
        const { input, error } = await jsonPost(req); if (error) return error;
        const repo = str(input, "repo"), text = str(input, "text", true);
        if (!REPO_RE.test(repo)) return bad(400, "chat needs JSON {repo} matching " + REPO_RE.source);
        if (action === "reset") {
          if (input.agent !== undefined && typeof input.agent !== "string") return bad(400, "agent must be a string");
          try { await chat.reset(repo, input.agent); } catch (e) { return bad(400, String(e?.message ?? e)); }
          return json({ ok: true, ...chat.history(repo) });
        }
        if (!text) return bad(400, action + " needs JSON {repo, text} with non-empty strings");
        try { await chat[action](repo, text); } catch (e) { return bad(502, String(e?.message ?? e)); }
        return json({ ok: true, repo });
      }
      if (req.method === "GET" && path === "/api/outline") {
        const r = outlineView(file, url.searchParams.get("repo") ?? "");
        return r.ok ? json(r, 200, { "cache-control": "no-store" }) : bad(r.code, r.error);
      }
      if (path === "/api/outline/save" || path === "/api/outline/promote") {
        const { input, error } = await jsonPost(req); if (error) return error;
        if (!input || typeof input !== "object" || Array.isArray(input)) return bad(400, "needs a JSON object body");
        const r = path === "/api/outline/save" ? await saveOutline({ file, repo: input.repo, nodes: input.nodes })
          : await promoteOutlineNode({ file, repo: input.repo, nodeId: input.nodeId, targetRepo: input.targetRepo ?? null, terminal: input.terminal ?? null, includeAncestors: input.includeAncestors ?? true,
            mode: input.mode ?? "now", env, exec: runExec, terminals: (input.mode ?? "now") === "now" ? await hcNow() : null, chat });
        if (!r.ok) return json({ ok: false, error: r.error, ...(r.kind ? { kind: r.kind } : {}) }, r.code ?? 500);
        if (r.delivered?.terminal) dropFeed(r.delivered.terminal);
        const { code, ...out } = r;
        return json(out, 200, { "cache-control": "no-store" });
      }
      if (path === "/api/reply") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const dismiss = input?.dismiss, thread = str(input, "thread"), text = str(input, "text", true);
        if (dismiss !== undefined && dismiss !== true) return bad(400, "dismiss is true when set");
        if (dismiss && input.text !== undefined) return bad(400, "dismiss takes no text");
        if (!thread || (!dismiss && !text)) return bad(400, "reply needs JSON {thread, text} or {thread, dismiss: true} with non-empty strings");
        const idem = idempotencyKey(req, input, thread); if (idem.error) return bad(400, idem.error);
        const pin = {};
        for (const k of ["expected_event_id", "expected_head"]) if (input[k] != null) { if (!str(input, k)) return bad(400, k + " is a non-empty string when set"); pin[k] = input[k]; }
        const { before, t } = look(file, (feed) => ({ before: idem.key ? feed.keyed(idem.key) : null, t: feed.thread(thread) }));
        const said = (e, asked) => (dismiss ? { dismissed: true } : e.approval_of ? { approved: true } : asked === "awaiting_approval" ? { approved: false } : {});
        if (before) return json({ ok: true, thread, ...said(before), sent: null, duplicate: true });
        if (!t || t.retired) return bad(404, "unknown or retired thread: " + thread);
        if (dismiss && !t.blocked_kind) return json({ ok: false, stale: true, error: "dismiss: " + thread + " asks nothing now" }, 409);
        const reply = { file, caller: humanCaller(env), thread: t.thread, role: "human", forEvent: pin.expected_event_id ?? null, forHead: pin.expected_head ?? null, unasked: input.expected_event_id === null, idempotencyKey: idem.key, env, exec: runExec };
        let r;
        try { r = await executeReply(dismiss ? { ...reply, kind: "decision", body: DISMISS_TEXT, noNotify: true } : { ...reply, kind: "reply", body: text }); }
        catch (e) { return json({ ok: false, step: dismiss ? "dismiss" : "reply", ...(e?.stale ? { stale: true } : {}), error: String(e?.message ?? e) }, e?.stale ? 409 : 500); }
        states.poke();
        const untold = r.notes.find((note) => /^(?:lead not told|notice failed): /.test(note));
        return json({ ok: true, thread, ...said(r.event, r.thread?.blocked_kind), sent: r.delivered, ...(untold ? { warning: untold } : {}), ...(r.duplicate ? { duplicate: true } : {}) });
      }
      if (path === "/api/exec/stop") {
        const { input, error } = await jsonPost(req); if (error) return error;
        const thread = str(input, "thread");
        if (!thread) return bad(400, "stop needs JSON {thread} with a non-empty string");
        if (!look(file, (feed) => feed.thread(thread))) return bad(404, "unknown thread: " + thread);
        let r;
        try { r = await stopExec({ file, thread, caller: humanCaller(env), role: "human", env, exec: runExec, sys }); }
        catch (e) { if (!(e instanceof Exit)) throw e; return bad(e.usage ? 400 : 409, e.message); }
        states.poke();
        return json({ ok: true, thread, event: r.event.id, said: firstLine(r.event.body), ...(r.duplicate ? { duplicate: true } : {}) });
      }
      return bad(404, "not found");
    } catch (e) { return bad(e instanceof NoAnswer ? 502 : 500, String(e?.message ?? e)); }
  };
  const answer = async (req) => {
    const url = new URL(req.url), path = url.pathname;
    const res = await route(req, url, path);
    if (res.status >= 500 && res.status < 600) {
      telemetry.errors_5xx++;
      let detail = "";
      if ((res.headers.get("content-type") ?? "").includes("application/json")) {
        const body = await res.clone().json().catch(() => null);
        if (typeof body?.error === "string" && body.error) detail = ": " + body.error;
      }
      recordTelemetry(
        { ts: new Date().toISOString(), method: req.method, path, status: res.status },
        `HTTP ${res.status} ${req.method} ${path}${detail}`,
      );
    }
    return res;
  };
  return Object.assign(answer, { close: states.close, telemetry });
}

export const serve = ({ host = "127.0.0.1", port = 4200, env = process.env, exec, sys, chat, stateTickMs, stateStampMs, buildId, liveHead = LIVE_HEAD, ...loopOptions } = {}) => {
  const file = env.FEED_FILE || DEFAULT_FILE;
  openDb(file);
  chat ??= defaultChat(file, env, exec);
  const hc = shareHc(exec ?? spawnExec, { idleMs: HC_IDLE_TICKS * (stateTickMs ?? STATE_TICK_MS) });
  const loops = startLoops({ ...loopOptions, file, env, exec: hc, sys, chat, liveHead });
  const handle = handler({ env, exec, hc, sys, chat, stateTickMs, stateStampMs, buildId, liveHead, update: loops.update, loops: loops.health }), server = Bun.serve({ hostname: host, port, idleTimeout: 0, fetch: handle }), stop = server.stop.bind(server);
  const quit = (_, number) => { try { server.stop(true); } finally { process.exit(128 + number); } }, signals = (act) => { for (const signal of ["SIGINT", "SIGTERM"]) process[act](signal, quit); };
  try { writeServePid(file); } catch {}
  signals("on");
  server.stop = (...a) => {
    signals("off"); loops.stop(); handle.close(); clearServePid(file);
    const done = stop(...a);
    closeDb(file);
    return Promise.resolve(done).finally(() => closeDb(file));
  };
  return server;
};
