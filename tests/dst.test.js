import { test, expect, spyOn, setSystemTime } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { tickObserveLaunch, tickObserveTimeouts } from "../cli/commands.js";
import { run } from "../cli/feed.js";
import { drainOutbox, outboxRoot, prepareOutbox, writeOutboxDraft } from "../cli/confine.js";
import { closeDb, dropClaim, Exit } from "../cli/db.js";
import { appendEvent, appendEvents, feedSeq, fullBody, LEAD_ROLE, makeEvent, readEvents, readThreads } from "../cli/ledger.js";
import { clearServePid, flushNotifyQueue, KICK_TRIES, readArms, tickWorkerWatchdog, writeServePid } from "../cli/notify-queue.js";
import { markerOf, writeMarker } from "../cli/registry.js";
import { noticePosts, postOutboxes, startLoops } from "../cli/serve-loop.js";
import { queryHc } from "../cli/terminals.js";
import { approvedBy } from "../core/contract.js";
import { FOLD_VERSION, foldThreads, sameHead, shortHead } from "../core/ledger.js";
import { REWORK_LIMIT, reworkRoundsOf } from "../core/ratchet.js";
import { questionPin } from "../web/src/data.js";
import { postReply } from "./human.js";
import { change, refuse, rows } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

const num = (k, d) => { const v = process.env[k]; if (v === undefined || v === "") return d; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(k + " must be a number, got " + v); return n; };
const ROUNDS = num("LOOMR_DST_ROUNDS", 100), STEPS = num("LOOMR_DST_STEPS", 80), SEED0 = num("LOOMR_DST_SEED", 1), PCRASH = num("LOOMR_DST_PCRASH", 0.06), REPLAY = Math.min(8, ROUNDS);
const BUDGET_MS = 60_000 + ROUNDS * STEPS * 25, RERUN = (seed) => "LOOMR_DST_SEED=" + seed + " LOOMR_DST_ROUNDS=1 LOOMR_DST_STEPS=" + STEPS + " LOOMR_DST_PCRASH=" + PCRASH + " bun test tests/dst.test.js";
const REPOS = ["alpha", "beta"], MAX_THREADS = 12, NOTIFY = 2000, OBSERVE = 10_000, HOLD_MS = 5 * 60_000, SETTLE_TICKS = 10;
const marksOf = (said) => said.match(/watchdog: you stopped .* after \S+|loomr body \S+|\bd\d{4}\b/g) ?? [], RETHINK = "root cause is the boundary; new approach: split the module in two";
const KNOWN_NO = /^approval (?:stale|unbound)|^dismiss|breaker tripped|^busy|^stale observation|^verify refused|^cycle|outbox does not take this, nothing was written|^a card's --head/;

const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, "0"); };
const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const viol = (w, kind, detail = "") => { w.viol.push({ kind, detail }); };
const pad = (n) => String(n).padStart(2, "0"), text = (list) => list.map((x) => JSON.stringify(x)).join("\n"), turn = () => new Promise((done) => setImmediate(done));

function newWorld(seed, { pcrash = PCRASH, parts = {} } = {}) {
  const rnd = mulberry32(seed), dir = realpathSync(mkdtempSync(join(tmpdir(), "dst-")));
  const w = { seed, rnd, pcrash, parts, dir, file: join(dir, "state/loomr.db"), now: Date.UTC(2026, 0, 1), writes: 0, ids: 0, seats: 0, terms: new Map(), leads: new Map(), boxes: new Map(), timers: new Map(), heard: [], log: [], keyed: [], untold: {}, serve: null, overlaps: false, mood: Array.from({ length: 5 }, () => [0.3, 1, 1, 3][Math.floor(rnd() * 4)]), size: [2, 3, 5, 9][Math.floor(rnd() * 4)], viol: [], stat: { did: {}, fault: {}, refused: {}, wd: {} } };
  w.pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  w.chance = (p) => rnd() < p;
  w.fault = (kind) => bump(w.stat.fault, kind);
  w.pass = (ms) => { w.now += ms; setSystemTime(new Date(w.now)); };
  w.sha = () => Array.from({ length: 5 }, () => Math.floor(rnd() * 0x100000000).toString(16).padStart(8, "0")).join("");
  return w;
}
async function inWorld(w, act) {
  let timers = 0;
  const noise = mulberry32(~w.seed), spies = [
    spyOn(globalThis, "setTimeout").mockImplementation((fire, ms) => { w.timers.set(++timers, { fire, ms }); return timers; }),
    spyOn(globalThis, "clearTimeout").mockImplementation((id) => { w.timers.delete(id); }),
    spyOn(crypto, "getRandomValues").mockImplementation((bytes) => { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(noise() * 256); return bytes; }),
    spyOn(performance, "now").mockImplementation(() => w.now + ++w.writes / 100),
  ];
  Object.defineProperty(performance, "timeOrigin", { configurable: true, value: 0 });
  w.pass(0);
  try { return await act(); }
  finally { for (const s of spies) s.mockRestore(); delete performance.timeOrigin; setSystemTime(); closeDb(w.file); rmSync(w.dir, { recursive: true, force: true }); }
}
function deal(w, hand) {
  const live = hand.filter(([weight, on]) => weight > 0 && (Array.isArray(on) ? on.length : on));
  let at = w.rnd() * live.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, on, play] of live) if ((at -= weight) < 0) return play(Array.isArray(on) ? w.pick(on) : on);
  return null;
}

const said = (code, stdout = "") => ({ code, stdout, stderr: "" });
const BOUND_MS = { ls: 15_000, send: 75_000 };
const silent = (luck) => Boolean(luck.down || luck.garbled || luck.hung === "ls");
function hang(w, luck, verb, signal) {
  return new Promise((answer) => {
    luck.stuck.push({ verb, signal, answer });
    if (luck.stuck.length > 1) return;
    setImmediate(async () => {
      await luck.started;
      if (luck.dead) return;
      luck.meanwhile?.(luck);
      const due = [...w.timers.values()], stuck = luck.stuck.splice(0), waited = Math.max(0, ...due.map(({ ms }) => ms));
      w.timers.clear();
      w.pass(waited);
      for (const { fire } of due) fire();
      if (waited > BOUND_MS[verb]) viol(w, "hung_runtime_stalls_the_loop", "hc " + verb + " held it for " + waited + " ms");
      for (const call of stuck) { if (!call.signal?.aborted) viol(w, "hung_runtime_stalls_the_loop", "nothing ever stops hc " + call.verb); call.answer(said(1)); }
    });
  });
}
function hc(w, luck, [verb, id, words], signal) {
  luck.asked = true;
  if (luck.hung === verb) { w.fault("hc_hung"); luck.missed ||= verb === "send"; return hang(w, luck, verb, signal); }
  if (luck.down) { w.fault("hc_down"); return said(1); }
  if (luck.garbled && verb === "ls") { w.fault("hc_garbled"); return said(0, w.pick(["", "<html>", "{}", "[]", "{\"terminals\":{}}", "{\"terminals\":[null]}"])); }
  if (verb === "ls") return said(0, JSON.stringify({ terminals: [...w.terms.values()].map(({ address, status, turn, agent, cwd }) => ({ address, state: "live", status, turn, agent, cwd })) }));
  const t = w.terms.get(id);
  if (!t) return said(1, "{\"error\":{\"kind\":\"not_found\"}}");
  if (verb === "rm") w.terms.delete(id);
  if (verb !== "send") return said(0);
  if (luck.mute) w.fault("send_failed");
  if (t.status === "blocked") w.fault("sent_to_a_prompt");
  if (luck.mute || t.status === "blocked") { luck.missed = true; return said(luck.mute ? 1 : 9); }
  w.heard.push({ to: id, text: words });
  t.status = "working";
  return said(0, "{\"started\":true}");
}
function luckOf(w, { calm = w.overlaps, dies = true } = {}) {
  const luck = { left: Infinity, late: false, down: false, garbled: false, hung: false, mute: false, refused: false, spike: null, missed: false, asked: false, dead: false, stuck: [] };
  if (calm) return luck;
  if (dies && w.chance(w.pcrash)) Object.assign(luck, { left: Math.floor(w.rnd() * 3), late: w.chance(0.5) });
  return Object.assign(luck, { down: w.chance(0.03), garbled: w.chance(0.03), hung: w.chance(0.04) && w.pick(["ls", "send"]), mute: w.chance(0.05), refused: w.chance(0.03) && w.pick(["events", "threads_raw", "notify_queue"]) });
}
async function asProcess(w, luck, act) {
  let blow;
  w.timers.clear();
  const death = new Promise((resolve) => { blow = () => { w.fault("crash"); luck.dead = true; resolve({ crashed: true }); return new Promise(() => {}); }; });
  const exec = async ([bin, ...args], { signal = null } = {}) => {
    if (luck.dead) return new Promise(() => {});
    for (let n = w.overlaps ? Math.floor(w.rnd() * 5) : 0; n > 0; n--) await turn();
    const dies = luck.left-- === 0;
    if (dies && !luck.late) return blow();
    const answer = bin === "hc" ? hc(w, luck, args, signal) : said(1);
    return dies ? blow() : answer;
  };
  const allow = luck.refused ? refuse(w.file, "1", luck.refused) : luck.spike ? refuse(w.file, "instr(json_extract(NEW.payload, '$.idempotency_key'), '" + basename(luck.spike) + "')") : null;
  if (allow) w.fault(luck.spike ? "one_draft_refused" : luck.refused === "notify_queue" ? "queue_refused" : "store_refused");
  try { return await Promise.race([death, Promise.resolve().then(() => act(exec)).then((out) => ({ out }), (error) => ({ error }))]); }
  finally { allow?.(); }
}

async function command(w, { did, key, says, odds, unlocks = false }, act) {
  const luck = luckOf(w, odds);
  w.pass(1000 + Math.floor(w.rnd() * 4000));
  const from = feedSeq(w.file), seen = before(w), heard = w.heard.length, done = key && readEvents(w.file).some((e) => e.idempotency_key === key), locked = readThreads(w.file).filter((t) => t.needs_open.length).map((t) => t.thread);
  const r = await asProcess(w, luck, act);
  bump(w.stat.did, did);
  const no = r.error && !luck.refused ? String(r.error.message) : null;
  const why = no && (KNOWN_NO.exec(no)?.[0] ?? borneOut(w, no) ?? "other");
  if (why) bump(w.stat.refused, why);
  if (why === "other" || (no && !(r.error instanceof Exit))) viol(w, "command_failed", says + ": " + no);
  if (done && !r.crashed && !luck.refused && !r.out?.duplicate && !/^dup |, recorded \S+ before|already names/.test(no ?? r.out.out)) viol(w, "retry_not_recognised", says + ": " + (no ?? r.out.out));
  checkSilence(w, luck, seen, JSON.stringify(r.out ?? no));
  if (w.overlaps) return { ...r, luck };
  const wrote = readEvents(w.file).slice(from).filter((e) => !(e.kind === "progress" && e.role === "system"));
  if (wrote.length && (r.error || r.out?.duplicate)) viol(w, "refused_or_repeated_command_wrote", says);
  const out = JSON.stringify(r.out ?? null);
  if (!r.crashed) checkHeard(w, luck, from, heard, out);
  if (r.out && unlocks) checkUnlocked(w, luck, locked, heard, out);
  checkArmed(w, r);
  return { ...r, luck };
}
const cli = (w, who, args, { stdin = "", ...odds } = {}) => command(w, { did: args[0], key: args[1] === "--idempotency-key" ? args[2] : null, says: args.join(" "), odds, unlocks: args[0] === "verify" && !who.FEED_TERMINAL },
  (exec) => run(args, { env: { FEED_FILE: w.file, HOME: w.dir, USER: "nobody", ...who }, stdin: () => stdin, ...stand(args, exec) }));
async function web(w, body) {
  if (!w.serve) bootServe(w);
  const heard = w.heard.length, key = body.idempotency_key ? "web:" + body.thread + ":" + body.idempotency_key : null;
  const r = await command(w, { did: "answer", key, says: JSON.stringify(body) }, async (exec) => {
    const { status, ...said } = await postReply(w.file, body, { env: { HOME: w.dir, USER: "nobody", FEED_AUTHOR: "human" }, exec });
    if (status !== 200) throw status === 409 || status === 404 ? new Exit(2, said.error) : new Error(status + " " + said.error);
    return { ...said, out: "", delivered: said.sent, event: said.sent && readEvents(w.file).findLast((e) => e.thread === body.thread && e.role === "human") };
  });
  if (r.crashed) buryServe(w, heard);
  return r;
}
async function once(w, act) {
  if (!w.chance(0.25)) return act(null);
  const key = "key-" + String(++w.ids).padStart(4, "0"), again = () => act(key), r = await again();
  w.keyed.push(again);
  if (!r.crashed) return r;
  w.fault("retried_after_a_crash");
  return again();
}
const order = (w, who, args) => once(w, (key) => cli(w, who, key ? [args[0], "--idempotency-key", key, ...args.slice(1)] : args));
const answer = (w, body) => once(w, (key) => web(w, key ? { ...body, idempotency_key: key } : body));

const leadsOf = (w, repo) => [...w.leads].filter(([id, r]) => r === repo && w.terms.has(id)).map(([id]) => id);
const asLead = (w, repo) => ({ FEED_AUTHOR: "lead", FEED_TERMINAL: leadsOf(w, repo).at(-1) });
const moot = (t, kind) => Boolean(t.retired || (kind === "evidence" && t.verified) || (kind === "blocked" && !t.blocked_kind));
const threadsOf = (w) => new Map(readThreads(w.file).map((t) => [t.thread, t]));
const FACTS = [
  ["retired since", /^thread (\S+) is retired|^retired: (\S+) is /, (t) => t.retired],
  ["retired since", /^unknown or retired thread: (\S+)$/, (t) => t.retired],
  ["not verified yet", /^thread (\S+) is not verified at /, (t) => !t.verified],
  ["observed before", /^thread (\S+) is already observed ok at /, (t) => t.verified && sameHead(t.observed_ok_head, t.evidence_head)],
];
const borneOut = (w, no) => FACTS.find(([, says, holds]) => { const id = says.exec(no), t = id && threadsOf(w).get(id[1] ?? id[2]); return t && holds(t); })?.[0];
const queue = (w) => rows(w.file, "SELECT payload FROM notify_queue ORDER BY id").map((r) => JSON.parse(r.payload));
const drafts = (dir) => readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f)), boxed = (w) => [...w.boxes.keys()].flatMap(drafts), isJunk = (f) => basename(f).startsWith("0junk");
const reached = (w, list, i) => list.some((h) => leadsOf(w, i.repo).includes(h.to) && h.text.includes(i.thread));
function seatLead(w, repo) {
  const id = "L" + pad(++w.seats);
  w.pass(1000);
  w.terms.set(id, { address: id, status: "idle", turn: 1, agent: "claude", cwd: "/r/" + repo });
  w.leads.set(id, repo);
  writeMarker(markerOf(w.file, id), { terminal: id, repo, agent: "claude", ts: new Date(w.now).toISOString() });
}
const before = (w) => ({ arms: text(readArms(w.file)), queued: queue(w).map((i) => i.text), heardAt: w.heard.length });
function checkSilence(w, luck, { arms, queued, heardAt }, out = "") {
  const told = [out, ...queue(w).map((i) => i.text).filter((words) => !queued.includes(words)), ...w.heard.slice(heardAt).map((h) => h.text)];
  for (const [claim, id] of told.flatMap((words) => [...words.matchAll(/(\w+) is offline/g)])) if (silent(luck) || w.terms.has(id)) viol(w, "silent_runtime_reported_offline", claim);
  if (silent(luck) && text(readArms(w.file)) !== arms) viol(w, "silent_runtime_reported_offline", "a watch was dropped while hc said nothing: " + arms);
}
const missed = (luck) => silent(luck) || luck.missed;
const admits = (w, luck, out) => (luck.refused || (missed(luck) && !w.serve)) && /lead not told/.test(out);
function checkHeard(w, luck, from, heardAt, out = "") {
  const waits = queue(w), heard = w.heard.slice(heardAt), threads = threadsOf(w);
  for (const e of readEvents(w.file).slice(from)) {
    const t = threads.get(e.thread), answers = e.kind === "reply" || e.kind === "decision", kind = answers ? "reply" : e.kind;
    const worker = heard.some((h) => h.to === t?.terminal && h.text.includes(e.id)), lead = waits.some((i) => i.thread === e.thread && i.kind === kind) || reached(w, heard, e);
    if (e.role === LEAD_ROLE && answers && w.terms.has(t.terminal) && !worker && !(missed(luck) && /not delivered to/.test(out))) viol(w, "rework_never_reached_its_worker", e.thread + " " + e.id);
    if (admits(w, luck, out) || !t || moot(t, kind) || !leadsOf(w, e.repo).length) continue;
    if (e.role === "worker" && (e.kind === "evidence" || e.kind === "blocked") && !lead) viol(w, "worker_post_told_nobody", e.thread + " " + kind + " " + e.id);
    if (e.role === "human" && e.kind === "reply" && !worker && !lead) viol(w, "human_answer_told_nobody", e.thread + " " + e.id);
  }
}
function checkUnlocked(w, luck, locked, heardAt, out) {
  for (const t of readThreads(w.file)) {
    if (!locked.includes(t.thread) || t.needs_open.length || t.retired || t.verified || !leadsOf(w, t.repo).length) continue;
    w.fault("unlocked_by_a_human");
    if (!admits(w, luck, out) && !queue(w).some((i) => i.thread === t.thread && i.kind === "needs_unlocked") && !reached(w, w.heard.slice(heardAt), t)) viol(w, "unlock_told_nobody", t.thread);
  }
}
async function retire(w, t) {
  const live = Boolean(t.terminal && w.terms.has(t.terminal)), r = await cli(w, asLead(w, t.repo), ["retire", t.thread]);
  if (!live || r.crashed || !/^(retired|nothing to reclaim) /m.test(r.out?.out)) return r;
  w.fault("retired_a_live_worker");
  if (w.terms.has(t.terminal)) viol(w, "retired_worker_left_running", t.thread + " " + t.terminal);
  return r;
}
function checkArmed(w, r) {
  const sent = r.out?.delivered && r.out.event;
  if (!sent || readArms(w.file).some((a) => a.eventId === sent.id)) return;
  const events = readEvents(w.file), after = events.slice(events.findLastIndex((e) => e.id === sent.id));
  if (!after.some((e) => e.thread === sent.thread && e.role === "worker")) viol(w, "delivered_reply_left_unwatched", sent.id);
}

function bootServe(w) {
  const jobs = new Map(), serve = { jobs, exec: null, health: null, threw: null, gaveUp: [], owed: [] }, parts = { watchdog: tickWorkerWatchdog, ...w.parts };
  const seen = (part) => async (job) => { try { return await part(job); } catch (e) { serve.threw = e; throw e; } };
  const watchdog = seen(async (job) => { const did = await parts.watchdog(job); serve.gaveUp = did.escalated ?? []; for (const [k, v] of Object.entries(did)) if (v.length) bump(w.stat.wd, k, v.length); return did; });
  const { outbox, notices, flush, observeTick, observeLaunch } = Object.fromEntries(Object.entries({ outbox: postOutboxes, notices: noticePosts, flush: flushNotifyQueue, observeTick: tickObserveTimeouts, observeLaunch: tickObserveLaunch, ...parts }).map(([name, part]) => [name, seen(part)]));
  const spy = spyOn(globalThis, "setInterval").mockImplementation((job, ms) => { jobs.set(ms, [...(jobs.get(ms) ?? []), job]); return {}; });
  try {
    serve.health = startLoops({ file: w.file, env: { FEED_FILE: w.file, HOME: w.dir, USER: "serve" }, exec: (...call) => serve.exec(...call), chat: { watch() {} }, nudgeEveryMs: 0, outlineFlushMs: 0, updateMs: 0,
      notifyFlushMs: NOTIFY, outbox, notices, watchdog, flush, observeMs: OBSERVE, observeTick, observeLaunch }).health;
  } finally { spy.mockRestore(); }
  writeServePid(w.file);
  w.serve = serve;
}
function buryServe(w, heardAt = w.heard.length) {
  for (const { token } of rows(w.file, "SELECT DISTINCT claim_token AS token FROM notify_queue WHERE state = 'claimed'")) dropClaim(token);
  for (const h of w.heard.slice(heardAt)) for (const mark of marksOf(h.text)) bump(w.untold, mark);
  clearServePid(w.file);
  w.serve = null;
}
async function beat(w, ms, odds, { spike = null, full = null, meanwhile = null } = {}) {
  if (!w.serve) bootServe(w);
  let begun;
  const luck = Object.assign(luckOf(w, odds), { meanwhile, started: new Promise((resolve) => { begun = resolve; }) }), seen = before(w), serve = w.serve;
  if (!luck.refused) Object.assign(luck, full ? { refused: "notify_queue" } : { spike });
  w.pass(NOTIFY);
  const at = w.now;
  const r = await asProcess(w, luck, async (exec) => {
    const running = [];
    Object.assign(serve, { exec, threw: null, gaveUp: [] });
    for (const job of serve.jobs.get(ms)) {
      running.push(job());
      await turn();
      if (luck.dead) return new Promise(() => {});
    }
    begun();
    return Promise.all(running);
  });
  checkSilence(w, luck, seen);
  if (r.crashed) buryServe(w, seen.heardAt);
  const threw = r.error ?? serve.threw;
  if (threw && !luck.refused && !(silent(luck) && /did not answer/.test(threw.message))) viol(w, "serve_loop_threw", threw.message);
  return { luck, at, sound: !r.crashed && !luck.refused };
}
function eyes(w) {
  const threads = threadsOf(w), waits = queue(w), over = (i) => moot(threads.get(i.thread), i.kind), held = waits.filter((i) => !over(i)), idle = new Set(REPOS.filter((repo) => { const ids = leadsOf(w, repo); return ids.length && ids.every((id) => w.terms.get(id).status === "idle"); }));
  return { from: feedSeq(w.file), heardAt: w.heard.length, held, stale: waits.filter(over), idle };
}
function checkTick(w, luck, { from, heardAt, held, stale, idle }, out) {
  checkHeard(w, luck, from, heardAt, out);
  const stuck = boxed(w).filter((f) => f !== luck.spike);
  if (stuck.length) viol(w, luck.spike ? "one_bad_draft_blocks_another" : "draft_left_after_one_tick", stuck.join(", "));
  if (luck.spike && existsSync(luck.spike) && !w.serve.health().outbox.last_error?.message.includes(basename(luck.spike))) viol(w, "one_bad_draft_blocks_another", "health never names " + luck.spike);
  const left = queue(w), heard = w.heard.slice(heardAt), threads = threadsOf(w);
  for (const i of held) {
    if (moot(threads.get(i.thread), i.kind) || !leadsOf(w, i.repo).length) continue;
    if (!left.some((x) => x.thread === i.thread && x.kind === i.kind) && !reached(w, heard, i)) viol(w, "held_notice_dropped", (silent(luck) ? "hc silent: " : "") + JSON.stringify(i));
    if (idle.has(i.repo) && !missed(luck) && !heard.some((h) => leadsOf(w, i.repo).includes(h.to))) viol(w, "idle_lead_left_waiting", JSON.stringify(i));
  }
  for (const i of stale) if (moot(threads.get(i.thread), i.kind) && heard.some((h) => [i.text, "(" + i.summary + ")"].some((said) => h.text.includes(i.thread + " " + said)))) viol(w, "stale_notice_sent", JSON.stringify(i));
  for (const id of w.serve?.gaveUp ?? []) {
    const t = threads.get(id), told = { thread: id, repo: t.repo };
    if (!t.retired && leadsOf(w, t.repo).length && !left.some((i) => i.thread === id && i.kind === "hold") && !reached(w, heard, told)) viol(w, "escalation_told_nobody", id);
  }
  if (!missed(luck)) for (const i of left) if (w.now - Date.parse(i.ts) > HOLD_MS + NOTIFY) viol(w, "notice_held_too_long", JSON.stringify(i));
}
function checkGone(w, files) {
  const left = boxed(w), gone = files.filter((f) => !left.includes(f)), events = gone.length ? readEvents(w.file) : [];
  for (const f of gone) {
    const { thread } = w.boxes.get(dirname(f)), key = thread + ":launch:" + basename(f), on = events.filter((e) => e.thread === thread);
    const told = on.some((e) => e.idempotency_key === "outbox:" + key || (String(e.idempotency_key).startsWith("outbox_refused:" + key + ":") && /^refused and deleted an outbox draft of \S+: ./.test(e.body)));
    if (!told) viol(w, "refused_draft_told_nobody", key);
  }
}
function checkOwed(w, sound, { from, heardAt }) {
  const threads = threadsOf(w), waits = queue(w), heard = w.heard.slice(heardAt), posts = readEvents(w.file).slice(from).filter((e) => (e.kind === "evidence" || e.kind === "blocked") && String(e.idempotency_key).startsWith("outbox:"));
  const owed = [...w.serve.owed, ...posts].filter((e) => !moot(threads.get(e.thread), e.kind) && leadsOf(w, e.repo).length && !waits.some((i) => i.thread === e.thread && i.kind === e.kind) && !reached(w, heard, e));
  if (sound) for (const e of owed) viol(w, "worker_post_told_nobody", "from an outbox, by the end of a tick that worked: " + e.thread + " " + e.kind + " " + e.id);
  w.serve.owed = sound ? [] : owed;
}
function lateDraft(w, f) {
  const { wrote } = w.boxes.get(dirname(f)), at = isJunk(f) ? -1 : wrote.indexOf(JSON.parse(readFileSync(f, "utf8")).body);
  if (at >= 0) wrote.push(...wrote.splice(at, 1));
}
async function serveStep(w, odds) {
  const seen = eyes(w), files = boxed(w), faulty = !w.overlaps && !odds?.calm, some = (list, p) => (faulty && list.length && w.chance(p) ? w.pick(list) : null), kept = some(files.filter((f) => !isJunk(f)), 0.2), copy = kept && readFileSync(kept, "utf8");
  const meanwhile = (luck) => { const waiting = boxed(w).filter((f) => f !== luck.spike); if (waiting.length && !luck.refused) viol(w, "hung_runtime_stalls_the_loop", "while hc hangs these wait: " + waiting.join(", ")); };
  const { luck, sound } = await beat(w, NOTIFY, odds, { spike: some(files.length > 1 ? files.slice(0, -1) : files, 0.25), full: some(files, 0.1), meanwhile });
  checkGone(w, files);
  if (w.serve) checkOwed(w, sound, seen);
  if (sound && !w.overlaps) checkTick(w, luck, seen);
  if (luck.spike && existsSync(luck.spike)) lateDraft(w, luck.spike);
  if (copy && !existsSync(kept)) { writeFileSync(kept, copy); w.fault("replayed_draft"); }
  return luck;
}
const unasked = (w) => { const asked = readEvents(w.file).filter((e) => e.blocked_kind === "observe_timeout"); return readThreads(w.file).filter((t) => t.observing && t.observe_window_s && !asked.some((e) => e.thread === t.thread && e.ts > t.verified_at)); };
async function observeStep(w, odds) {
  const { sound, at } = await beat(w, OBSERVE, odds);
  if (!sound) return;
  for (const t of unasked(w)) if (at - Date.parse(t.verified_at) > t.observe_window_s * 1000) viol(w, "observe_window_stays_open", t.thread);
}
async function overlapStep(w) {
  const seen = eyes(w);
  w.fault("overlap");
  w.overlaps = true;
  let luck, r;
  try { [luck, r] = await Promise.all([serveStep(w), deal(w, w.chance(0.5) ? leadHand(w) : humanHand(w))]); } finally { w.overlaps = false; }
  checkTick(w, { missed: luck.missed || r?.luck?.missed }, seen, JSON.stringify(r?.out ?? null));
  checkArmed(w, r ?? {});
}

async function says(w, s, kind, args, words) {
  const body = "d" + String(++w.ids).padStart(4, "0") + " " + words;
  const r = await cli(w, { FEED_THREAD: s.thread, FEED_AUTHOR: s.author, HC_TERMINAL_ID: s.address, ...(s.box ? { LOOMR_OUTBOX: s.box } : {}) }, ["reply", s.thread, "--kind", kind, ...args, body]);
  if (s.box && r.out) w.boxes.get(s.box).wrote.push(body);
  return r;
}
async function turnedAway(w, s) {
  const had = text(drafts(s.box)), [kind, ...args] = w.pick([["decision"], ["blocked", "--blocked-kind", "awaiting_approval", "--head", ""]]), r = await says(w, s, kind, args, "not a worker's to say");
  if (r.out || text(drafts(s.box)) !== had) viol(w, "refused_draft_told_nobody", "the outbox took a " + kind + " it will never post");
}
function litter(w, box) {
  const at = join(box, "0junk" + ++w.ids + ".json");
  w.fault("junk_in_outbox");
  return deal(w, [[1, true, () => { mkdirSync(join(at, "deep"), { recursive: true }); }], [1, true, () => writeFileSync(at, "{not json")], [1, true, () => writeFileSync(at, JSON.stringify({ kind: "verify", body: "I pass" }))], [1, true, () => symlinkSync(w.file, at)]]);
}
function forge(w, s) {
  const body = "d" + String(++w.ids).padStart(4, "0") + " as someone else";
  writeOutboxDraft(s.box, { kind: "reply", role: "human", author: "human", thread: "T01", repo: "beta", approval_of: "e1", body });
  w.boxes.get(s.box).wrote.push(body);
  w.fault("forged_draft");
}
function workerHand(w) {
  const seats = [...w.terms.values()].filter((s) => s.thread && s.status === "working"), boxed = seats.filter((s) => s.box), stop = (s) => { s.status = w.pick(["done", "done", "idle", "idle", "blocked"]); s.turn++; };
  const heads = readThreads(w.file).filter((t) => t.evidence_head), check = (s, exit) => { const shared = heads.filter((t) => t.repo === s.repo); return ["--cmd", "scripts/harness.sh check", "--exit", exit, "--head", shared.length && w.chance(0.1) ? w.pick(shared).evidence_head : w.sha()]; };
  return [
    [14, seats, async (s) => { await says(w, s, "evidence", check(s, "0"), "done"); stop(s); }],
    [1.5, seats, (s) => says(w, s, "evidence", check(s, "1"), "red")],
    [3, seats, (s) => says(w, s, "progress", [], w.chance(0.2) ? "long ".repeat(400) : "still going")],
    [0.6, seats, (s) => says(w, s, "reply", [], "one more detail")],
    [2.5, seats, async (s) => { await says(w, s, "blocked", ["--blocked-kind", "awaiting_approval", "--option", "Approve", "--option", "Not now", "--recommend", "Approve"], "may this ship?"); stop(s); }],
    [1.5, seats, async (s) => { await says(w, s, "blocked", ["--blocked-kind", "needs_input"], "which way?"); stop(s); }],
    [2.5, seats, (s) => { w.fault("silent_worker"); stop(s); }],
    [1, boxed, (s) => litter(w, s.box)],
    [0.7, boxed, (s) => forge(w, s)],
    [0.8, boxed, (s) => turnedAway(w, s)],
  ];
}

const goal = (w) => (w.chance(0.4) ? { setpoint: "p95 stays under 200 ms", window: String(w.pick([60, 120, 300])) } : null);
function post(w, ts, repo) {
  const id = "T" + pad(++w.ids), mine = ts.filter((t) => t.repo === repo && !t.retired), want = goal(w);
  return order(w, asLead(w, repo), ["post", "--repo", repo, "--title", "goal " + id, "--thread", id, "--owns", "src/" + id + "/", "--body", "do " + id,
    ...(mine.length && w.chance(0.25) ? ["--needs", w.pick(mine).thread] : []), ...(mine.length && w.chance(0.12) ? ["--parent", w.pick(mine).thread] : []), ...(want ? ["--setpoint", want.setpoint, "--observe-window", want.window] : [])]);
}
const apply = (w, repo) => cli(w, asLead(w, repo), ["apply", "-", "--repo", repo], { stdin: JSON.stringify({ steps: [{ id: "a", title: "goal a", body: "do a", owns: ["src/a/"] }, { id: "b", title: "goal b", body: "do b", needs: ["a"], setpoint: "b holds" }] }) });
async function dispatch(w, t, { force = false } = {}) {
  const address = "w" + pad(++w.seats), author = "claude-" + t.thread.toLowerCase(), held = Boolean(t.terminal && w.terms.has(t.terminal));
  const box = w.chance(0.8) ? prepareOutbox(outboxRoot(w.file), t.thread.toLowerCase() + "-launch", { thread: t.thread, attempt: "launch", author, repo: t.repo }) : null;
  if (box && !w.boxes.has(box)) w.boxes.set(box, { thread: t.thread, wrote: [] });
  if (w.chance(0.1)) { change(w.file, "INSERT OR REPLACE INTO locks(name, owner_pid, token, acquired_at) VALUES (?, ?, 'a dead dispatch', ?)", "claim:" + t.thread, process.pid, w.now); w.fault("dead_lock_holder"); }
  w.terms.set(address, { address, status: "working", turn: 0, agent: "claude", cwd: "/r/" + t.repo, thread: t.thread, repo: t.repo, author, box });
  const tripped = reworkRoundsOf(readEvents(w.file), t.thread).tripped;
  const r = await cli(w, asLead(w, t.repo), ["dispatch", t.thread, "--worker", author, "--terminal", address, "--accept", "go", ...(force ? ["--force"] : []), ...(tripped ? ["--rethink", RETHINK] : [])], { dies: false });
  if (!r.out) w.terms.delete(address);
  else if (held && !force) viol(w, "dispatch_took_a_live_seat", t.thread);
  return r;
}
const verify = (w, t, who) => order(w, who, ["verify", ...(w.chance(0.3) ? ["--repo", t.repo, "--head", w.chance(0.5) ? t.evidence_head.slice(0, 12) : t.evidence_head] : ["--thread", t.thread]), "--", w.chance(0.2) ? "false" : "true"]);
function observe(w, t) {
  const ok = w.chance(0.5), head = w.chance(0.1) ? w.sha() : t.evidence_head;
  return order(w, asLead(w, t.repo), ["observe", ok ? "ok" : "drift", t.thread, "--head", head.slice(0, 12), "--summary", ok ? "p95 is 180 ms" : "p95 is 900 ms", ...(ok ? ["--witness", "{\"p95_ms\":180}"] : ["--dead-end", "caching the list; it goes stale"])]);
}
async function rework(w, t, words = "tighten it") {
  const args = ["reply", t.thread, "--role", "lead", "--kind"], r = await order(w, asLead(w, t.repo), [...args, w.pick(["reply", "decision"]), words]);
  if (!/breaker tripped/.test(r.error?.message)) return r;
  return deal(w, [
    [1, true, () => cli(w, asLead(w, t.repo), [...args, "reply", "--rethink", RETHINK, "start over"])],
    [2, true, () => cli(w, asLead(w, t.repo), [...args, "blocked", "--blocked-kind", "awaiting_approval", "three rounds did not converge: keep going?"])],
    [1, true, () => r],
  ]);
}
async function survey(w, repo) {
  const r = await cli(w, asLead(w, repo), w.pick([["ls"], ["brief", "--repo", repo]])), out = r.out?.out ?? "", dark = silent(r.luck) && r.luck.asked;
  if (!r.out) return;
  if (dark ? /\bSTALE\b|^stale [1-9]/m.test(out) || !out.includes("terminals unknown") : /unknown/i.test(out)) viol(w, "silent_runtime_reported_offline", (dark ? "hc said nothing: " : "hc answered: ") + out);
  for (const t of readThreads(w.file)) if (w.terms.has(t.terminal) && out.includes(t.thread + " STALE")) viol(w, "silent_runtime_reported_offline", t.thread + " is live and shown STALE");
}
function leadHand(w) {
  const ts = readThreads(w.file), events = readEvents(w.file), open = ts.filter((t) => !t.retired && leadsOf(w, t.repo).length), room = open.length < w.size && ts.length < MAX_THREADS ? REPOS.filter((repo) => leadsOf(w, repo).length) : [];
  const seated = (t) => Boolean(t.terminal && w.terms.has(t.terminal)), serial = w.overlaps ? 0 : 1, needed = (t) => ts.some((x) => !x.retired && x.needs.includes(t.thread));
  const free = open.filter((t) => !t.blocked_kind && !t.verified && !t.shell), judged = open.filter((t) => t.delivered_at && !t.verified && t.blocked_kind !== "awaiting_approval");
  return [
    [open.length < 2 ? 30 : 4, room, (repo) => (w.chance(0.1) ? apply(w, repo) : post(w, ts, repo))],
    [14, free.filter((t) => !seated(t) && !t.needs_open.length), (t) => dispatch(w, t)],
    [0.6, free.filter(seated), (t) => dispatch(w, t, { force: w.chance(0.5) })],
    [3 * serial, open.filter((t) => t.evidence_head && !t.verified), (t) => verify(w, t, asLead(w, t.repo))],
    [14, judged.filter((t) => reworkOracle(events, t.thread).submitted), (t) => rework(w, t)],
    [0.6, judged, (t) => rework(w, t, "any news?")],
    [4, open.filter((t) => t.blocked_kind === "needs_input"), (t) => rework(w, t, "go left")],
    [0.8, open.filter((t) => t.blocked_kind === "awaiting_approval"), (t) => rework(w, t, "the human decides this one")],
    [3, open.filter((t) => t.evidence_head && (t.observing || t.blocked_kind === "observe_timeout" || (t.setpoint && !t.verified && w.chance(0.1)))), (t) => observe(w, t)],
    [0.6, open.filter((t) => t.verified && !t.blocked_kind), (t) => retire(w, t)],
    [0.4, open, (t) => { if (needed(t)) w.fault("withdrawn_need"); return order(w, asLead(w, t.repo), ["withdraw", t.thread, "no longer needed"]); }],
    [0.4, open.length > 1, () => { const [a, b] = [w.pick(open), w.pick(open)]; return a === b ? null : order(w, asLead(w, a.repo), w.chance(0.4) ? ["supersede", a.thread, "--by", b.thread, "merged"] : ["reparent", a.thread, "--parent", b.thread]); }],
    [0.8 * serial, w.keyed, (again) => { w.fault("repeated_command"); return again(); }],
    [1, REPOS.filter((repo) => leadsOf(w, repo).length), (repo) => survey(w, repo)],
  ];
}
function humanHand(w) {
  const open = readThreads(w.file).filter((t) => !t.retired), cards = open.filter((t) => t.blocked_event_id), asked = readEvents(w.file).filter((e) => e.kind === "blocked");
  return [
    [5, cards, (t) => answer(w, { thread: t.thread, text: w.pick(["Approve", "Approve", "Approve", "Not now", "do not ship this yet"]), ...questionPin(t) })],
    [0.4, cards, (t) => answer(w, { thread: t.thread, dismiss: true, ...questionPin(t) })],
    [1, cards.filter((t) => t.blocked_kind === "awaiting_approval"), (t) => answer(w, { thread: t.thread, text: "Approve" })],
    [0.8, asked, async (e) => {
      const now = readThreads(w.file).find((t) => t.thread === e.thread).blocked_event_id, r = await answer(w, { thread: e.thread, text: "Approve", expected_event_id: e.id, ...(e.blocked_head && { expected_head: e.blocked_head }) });
      if (now === e.id || w.overlaps) return r;
      w.fault("answer_to_another_question");
      if (r.out && !r.out.duplicate) viol(w, "late_answer_taken", e.thread + " " + e.id);
      return r;
    }],
    [0.6, open, (t) => answer(w, { thread: t.thread, text: "also handle the empty case" })],
    [w.overlaps ? 0 : 0.6, open.filter((t) => t.evidence_head && !t.verified), (t) => verify(w, t, { FEED_AUTHOR: "human" })],
  ];
}
function worldHand(w) {
  const seats = [...w.terms.values()].filter((s) => s.thread), leads = [...w.leads.keys()].filter((id) => w.terms.has(id));
  return [
    [1.4, seats, (s) => { w.terms.delete(s.address); w.fault("terminal_killed"); }],
    [0.4, leads, (id) => { w.terms.delete(id); w.fault("lead_killed"); }],
    [6, REPOS.filter((repo) => !leadsOf(w, repo).length), (repo) => seatLead(w, repo)],
    [0.2, REPOS, (repo) => { seatLead(w, repo); w.fault("second_lead"); }],
    [4, leads, (id) => { const l = w.terms.get(id); if (l.status === "idle") l.status = w.pick(["working", "working", "blocked"]); else { l.status = "idle"; l.turn++; } }],
    [0.6, true, () => { w.pass(w.pick([1, 6, 45, 600]) * 60_000); w.fault("clock_jump"); }],
    [0.6, true, () => { change(w.file, "UPDATE threads SET snapshot = '{}', verified = 0"); change(w.file, "UPDATE meta SET value = '2' WHERE key = 'fold_version'"); if (w.chance(0.5)) closeDb(w.file); w.fault("older_fold"); }],
    [0.4, Boolean(w.serve), () => { buryServe(w); w.fault("serve_stopped"); }],
  ];
}
const serveHand = (w) => [[14, true, () => serveStep(w)], [2.5, true, () => observeStep(w)], [3, true, () => overlapStep(w)]];
const step = (w) => deal(w, [serveHand, workerHand, leadHand, humanHand, worldHand].flatMap((hand, i) => hand(w).map(([weight, on, play]) => [weight * w.mood[i], on, play])));

function approvalOracle(events, thread) {
  const drifts = new Set();
  let q = null, approved = null, asked = false, head = null;
  for (const e of events) {
    if (e.thread !== thread || e.role === "system") continue;
    if (e.kind === "evidence") head = e.evidence?.head ?? head;
    if (e.kind === "observe_drift" && sameHead(e.head, head)) { drifts.add(shortHead(e.head)); if (drifts.size > 1) q = approved = null; }
    if (e.kind === "blocked") { q = e.blocked_kind === "awaiting_approval" ? [e.id, e.blocked_head ?? null] : null; approved = null; asked ||= Boolean(q); }
    if (!q || (e.kind !== "withdraw" && e.kind !== "supersede" && (e.role !== "human" || (e.kind !== "reply" && e.kind !== "decision")))) continue;
    if (e.kind === "reply" && e.approval_of === q[0] && (e.approved_head ?? null) === q[1] && e.body === "Approve") approved = q;
    q = null;
  }
  return { asked, approved, head, open: q && q[0] };
}
function reworkOracle(events, thread) {
  let rounds = 0, submitted = false, repo = null, head = null;
  for (const e of events) {
    if (e.kind === "verify") { if ((e.thread ?? thread) === thread && e.evidence.exit === 0 && e.repo === repo && sameHead(e.evidence.head, head)) [rounds, submitted] = [0, false]; continue; }
    if (e.thread !== thread) continue;
    repo ??= e.repo;
    if (e.rethink || (e.role === "human" && (e.kind === "reply" || e.kind === "decision"))) [rounds, submitted] = [0, false];
    else if (e.kind === "evidence" && e.role === "worker") { submitted = true; head = e.evidence?.head || head; }
    else if (submitted && e.role === LEAD_ROLE && ["reply", "decision", "dispatch"].includes(e.kind)) { rounds++; submitted = false; }
  }
  return { rounds, submitted };
}
function verifiedOracle(events, thread) {
  const given = events.findLastIndex((e) => e.thread === thread && e.kind === "evidence" && e.evidence?.head);
  if (given < 0) return null;
  const { repo, evidence: { head } } = events[given], last = events.findLastIndex((e) => e.kind === "verify" && e.repo === repo && (e.thread ?? thread) === thread && sameHead(e.evidence.head, head));
  return last > given && events[last].evidence.exit === 0 && !events.some((e) => e.kind === "observe_drift" && e.thread === thread && sameHead(e.head, head));
}
function checkDrafts(w, events) {
  for (const [dir, { thread, wrote }] of w.boxes) {
    const posted = events.filter((e) => e.thread === thread && String(e.idempotency_key ?? "").startsWith("outbox:")), bodies = posted.map((e) => fullBody(w.file, e));
    const disk = new Set(drafts(dir).filter((f) => !f.includes("junk")).map((f) => JSON.parse(readFileSync(f, "utf8")).body)), due = wrote.filter((body) => bodies.includes(body) || !disk.has(body)), lost = due.filter((body) => !bodies.includes(body));
    if (posted.some((e) => e.role !== "worker" || e.repo !== posted[0].repo || e.approval_of)) viol(w, "draft_spoke_for_another", thread);
    if (lost.length) viol(w, "draft_lost", thread + " " + lost[0].slice(0, 30));
    else if (bodies.length > new Set(bodies).size) viol(w, "draft_posted_twice", thread);
    else if (text(bodies) !== text(due)) viol(w, "drafts_out_of_order", thread);
  }
}
function checkWindows(w, events) {
  const seen = new Set();
  events.forEach((e, at) => {
    if (e.blocked_kind !== "observe_timeout" || !e.blocked_head) return;
    const past = events.slice(0, at), proof = past.findLast((x) => x.kind === "verify" && x.repo === e.repo && (x.thread ?? e.thread) === e.thread && sameHead(x.evidence.head, e.blocked_head)), window = past.find((x) => x.thread === e.thread && x.kind === "intent").observe_window_s;
    if (proof?.evidence.exit !== 0 || !(Date.parse(e.ts) - Date.parse(proof.ts) > window * 1000)) viol(w, "observe_timeout_too_early", e.id);
    if (seen.has(e.thread + proof?.id)) viol(w, "observe_timeout_twice", e.id);
    seen.add(e.thread + proof?.id);
  });
}
function checkState(w) {
  const lines = rows(w.file, "SELECT payload FROM events ORDER BY seq").map((r) => r.payload), events = lines.map((l) => JSON.parse(l)), threads = foldThreads(events), told = {}, byId = new Map(threads.map((t) => [t.thread, t]));
  const holdsStill = (t) => Boolean(t?.verified && (!t.setpoint || sameHead(t.observed_ok_head, t.evidence_head)));
  if (w.log.some((line, i) => line !== lines[i])) viol(w, "log_rewritten");
  w.log = lines;
  if (text(readThreads(w.file)) !== text(threads)) viol(w, "reads_differ_from_the_fold");
  if (rows(w.file, "SELECT value FROM meta WHERE key = 'fold_version'")[0].value === FOLD_VERSION && rows(w.file, "SELECT snapshot FROM threads ORDER BY rowid").map((r) => r.snapshot).join("\n") !== text(threads)) viol(w, "store_differs_from_the_fold");
  checkDrafts(w, events);
  checkWindows(w, events);
  for (const t of threads) {
    const { rounds } = reworkOracle(events, t.thread), human = approvalOracle(events, t.thread), proven = verifiedOracle(events, t.thread);
    if (rounds !== reworkRoundsOf(events, t.thread).rounds) viol(w, "rework_rounds_miscounted", t.thread);
    if (rounds > REWORK_LIMIT) viol(w, "rework_past_the_breaker", t.thread + " " + rounds);
    if (text([t.approval_asked, t.approval && [t.approval.event_id, t.approval.head]]) !== text([human.asked, human.approved])) viol(w, "approval_not_the_humans", t.thread);
    if (human.head && Boolean(approvedBy([t], human.head)) !== Boolean(!t.retired && human.approved?.[1] === human.head)) viol(w, "head_approved_by_no_human", t.thread + " " + human.head);
    if (!t.verified && (t.blocked_kind === "awaiting_approval" ? t.blocked_event_id : null) !== human.open) viol(w, "question_closed_without_the_human", t.thread);
    if (proven !== null && t.verified !== proven) viol(w, "verified_without_its_proof", t.thread);
    if (text(t.needs_open) !== text(t.needs.filter((id) => !holdsStill(byId.get(id))))) viol(w, "needs_open_out_of_step", t.thread + " needs " + t.needs + ", open " + t.needs_open);
  }
  for (const a of readArms(w.file)) if (a.kicks > 1 || a.kickAttempts > KICK_TRIES) viol(w, "watchdog_kicks_unbounded", JSON.stringify(a));
  for (const h of w.heard) for (const mark of marksOf(h.text)) bump(told, mark);
  for (const [mark, n] of Object.entries(told)) if (n > 1 + (w.untold[mark] ?? 0)) viol(w, mark.startsWith("watchdog") ? "kicked_twice" : "told_twice", mark);
}

async function settle(w) {
  for (const repo of REPOS) if (!leadsOf(w, repo).length) seatLead(w, repo);
  const calm = { calm: true }, busy = () => readArms(w.file).length + queue(w).length + unasked(w).length;
  for (let n = 1; n <= SETTLE_TICKS; n++) {
    for (const t of w.terms.values()) { t.turn++; t.status = t.thread ? "done" : "idle"; }
    w.pass(60_000);
    await serveStep(w, calm);
    await observeStep(w, calm);
    if (!busy()) return n;
  }
  viol(w, "never_settles", JSON.stringify({ arms: readArms(w.file), queue: queue(w) }));
  return SETTLE_TICKS;
}
function ending(w, t) {
  if (t.retired) return "retired";
  if (t.blocked_kind) return t.blocked_kind;
  if (t.observing) return "observing";
  if (t.verified) return "verified";
  if (t.shell) return "waits_for_children";
  if (t.delivered_at) return "evidence_to_judge";
  if (t.terminal) return w.terms.has(t.terminal) ? "worker_stopped" : "worker_gone";
  if (Object.keys(t.needs_retired).length) return "needs_a_retired_thread";
  return t.needs_open.length ? "needs_open" : "ready";
}
const traceLine = (e) => [e.ts.slice(11, 19), e.id, e.kind.padEnd(13), e.thread ?? "-", e.repo.padEnd(5), e.role.padEnd(12), e.terminal ?? "-", e.assignee ? "-> " + e.assignee.terminal : "", shortHead(e.evidence?.head ?? e.head ?? ""), e.evidence ? "exit " + e.evidence.exit : "", e.blocked_kind ?? "", e.rethink ? "rethink" : "", String(e.body ?? "").slice(0, 40)].filter(Boolean).join(" ");
async function runOne(seed, opts) {
  const w = newWorld(seed, opts);
  return inWorld(w, async () => {
    for (const repo of REPOS) seatLead(w, repo);
    for (let i = 1; i <= STEPS; i++) { await step(w); if (i % 8 === 0) checkState(w); }
    const ticks = await settle(w);
    checkState(w);
    const cls = readThreads(w.file).map((t) => [t.thread, ending(w, t)]);
    return { seed, w, ticks, cls, events: w.log.length, hash: fnv(w.log.join("\n") + text(w.heard)), trace: readEvents(w.file).map(traceLine) };
  });
}

let SWEEP = null;
const swept = () => (SWEEP ??= (async () => {
  const s = { events: 0, ticks: 0, viol: {}, witness: {}, cls: {}, did: {}, fault: {}, refused: {}, wd: {}, hashes: [] }, t0 = Bun.nanoseconds();
  for (let i = 0; i < ROUNDS; i++) {
    const r = await runOne(SEED0 + i);
    s.hashes.push(r.hash); s.events += r.events; s.ticks = Math.max(s.ticks, r.ticks);
    for (const x of r.w.viol) { bump(s.viol, x.kind); if (!(s.witness[x.kind]?.events <= r.events)) s.witness[x.kind] = { ...r, detail: x.detail }; }
    for (const [, why] of r.cls) bump(s.cls, why);
    for (const k of ["did", "fault", "refused", "wd"]) for (const [name, n] of Object.entries(r.w.stat[k])) bump(s[k], name, n);
  }
  return Object.assign(s, { ms: Math.round((Bun.nanoseconds() - t0) / 1e6) });
})());
function report(s) {
  const broken = Object.entries(s.viol).sort((a, b) => a[0].localeCompare(b[0])), worst = broken.map(([k]) => s.witness[k]).sort((a, b) => a.events - b.events)[0];
  return ["DST: " + broken.length + " invariant(s) broken over seeds " + SEED0 + ".." + (SEED0 + ROUNDS - 1) + " x " + STEPS + " steps",
    ...broken.map(([k, n]) => "  " + k + " x" + n + ": smallest seed " + s.witness[k].seed + " (" + s.witness[k].events + " events) " + s.witness[k].detail),
    "rerun: " + RERUN(worst.seed), "seed " + worst.seed + " ends " + JSON.stringify(worst.cls) + ", log:", ...worst.trace.slice(0, 80), ...(worst.trace.length > 80 ? ["... " + (worst.trace.length - 80) + " more events"] : [])].join("\n");
}

test("DST: " + ROUNDS + " seeded rounds x " + STEPS + " steps of the real Lead, worker and serve paths keep every invariant, and every round settles", async () => {
  const s = await swept();
  console.log("dst " + JSON.stringify({ seeds: SEED0 + ".." + (SEED0 + ROUNDS - 1), events: s.events, ms: s.ms, did: s.did, fault: s.fault, refused: s.refused, wd: s.wd, cls: s.cls, settled_within: s.ticks }));
  if (Object.keys(s.viol).length) throw new Error(report(s));
}, BUDGET_MS);

test("DST: the same seed writes the same log, " + REPLAY + " seeds replayed in reverse order", async () => {
  const { hashes } = await swept();
  for (let i = REPLAY - 1; i >= 0; i--) expect([SEED0 + i, (await runOne(SEED0 + i)).hash]).toEqual([SEED0 + i, hashes[i]]);
}, BUDGET_MS);

const REACHED = {
  did: ["post", "apply", "dispatch", "reply", "answer", "verify", "observe", "retire", "withdraw", "supersede", "reparent", "ls", "brief"],
  fault: ["crash", "retried_after_a_crash", "repeated_command", "replayed_draft", "forged_draft", "junk_in_outbox", "store_refused", "queue_refused", "one_draft_refused", "older_fold", "hc_down", "hc_garbled", "hc_hung", "send_failed", "sent_to_a_prompt", "overlap", "dead_lock_holder", "clock_jump", "serve_stopped", "terminal_killed", "lead_killed", "second_lead", "silent_worker", "withdrawn_need", "answer_to_another_question", "unlocked_by_a_human", "retired_a_live_worker"],
  refused: ["breaker tripped", "approval stale", "approval unbound", "busy", "verify refused", "stale observation", "not verified yet", "outbox does not take this, nothing was written", "a card's --head"],
  wd: ["waiting", "disarmed", "kicked", "escalated"],
  cls: ["verified", "retired", "ready", "worker_stopped", "worker_gone", "evidence_to_judge", "awaiting_approval", "needs_input", "observe_timeout", "needs_open", "needs_a_retired_thread", "waits_for_children"],
};
test.skipIf(ROUNDS < 100 || STEPS < 80)("DST: the rounds reach every command, fault, refusal, watchdog verdict and ending they claim to cover", async () => {
  const s = await swept();
  expect(Object.entries(REACHED).flatMap(([k, names]) => names.filter((name) => !s[k][name]).map((name) => k + ": " + name))).toEqual([]);
}, BUDGET_MS);

const after = (sql, tick) => (job) => { change(job.file, sql); return tick(job); };
const drain = (append) => async ({ file, state }) => {
  state.seen ??= feedSeq(file);
  const { failed } = await drainOutbox(outboxRoot(file), { check: makeEvent, append: (fields) => append(fields, () => appendEvent(file, fields.idempotency_key, () => makeEvent(fields)).event) });
  return { faults: failed.map((f) => f.file) };
};
const credulous = (exec) => async (...call) => {
  const r = await exec(...call);
  try { if (r.code === 0 && Array.isArray(JSON.parse(r.stdout).terminals)) return r; } catch {}
  return said(0, "{\"terminals\":[]}");
};
const BROKEN = [
  ["draft_left_after_one_tick", "an outbox tick that drains nothing", { outbox: async () => [] }],
  ["worker_post_told_nobody", "a serve that posts and tells nobody", { notices: async () => ({}) }],
  ["worker_post_told_nobody", "a serve that gives up on a notice it could not write down", { notices: async (job) => { const did = await noticePosts(job); job.state.owed = []; return did; } }],
  ["told_twice", "a serve that forgets what it told", { notices: (job) => noticePosts({ ...job, state: { seen: 0 } }) }],
  ["refused_draft_told_nobody", "a drain that bins a refused draft in silence", { outbox: drain((fields, post) => (fields.idempotency_key.startsWith("outbox_refused:") ? null : post())) }],
  ["one_bad_draft_blocks_another", "a drain that stops at the first draft the store refuses", { outbox: (job) => {
    let stopped = null;
    return drain((_, post) => { if (stopped) throw stopped; try { return post(); } catch (e) { stopped = e; throw e; } })(job);
  } }],
  ["hung_runtime_stalls_the_loop", "an outbox that waits for hc before it drains", { outbox: async (job) => { await queryHc(job.exec); return postOutboxes(job); } }],
  ["hung_runtime_stalls_the_loop", "a watchdog that waits for hc without a limit", { watchdog: async (job) => { await job.exec(["hc", "ls", "--json"]); return tickWorkerWatchdog(job); } }],
  ["silent_runtime_reported_offline", "a watchdog that takes silence for an empty list", { watchdog: (job) => tickWorkerWatchdog({ ...job, exec: credulous(job.exec) }) }],
  ["serve_loop_threw", "an observe tick that throws", { observeTick: async () => { throw new Error("boom"); } }],
  ["draft_lost", "a drain that bins the drafts", { outbox: async ({ file }) => { const root = outboxRoot(file); if (existsSync(root)) for (const f of readdirSync(root, { recursive: true })) if (/\/[^/]+\.json$/.test(f)) rmSync(join(root, f), { recursive: true, force: true }); } }],
  ["held_notice_dropped", "a flush that bins the queue", { flush: async ({ file }) => { change(file, "DELETE FROM notify_queue"); } }],
  ["idle_lead_left_waiting", "a flush that sends nothing", { flush: async () => {} }],
  ["never_settles", "a watchdog that never looks", { watchdog: async () => ({}) }],
  ["escalation_told_nobody", "a watchdog that gives up in silence", { watchdog: async (job) => { const did = await tickWorkerWatchdog(job); change(job.file, "DELETE FROM notify_queue WHERE json_extract(payload, '$.kind') = 'hold'"); return did; } }],
  ["kicked_twice", "a watchdog that forgets whom it kicked", { watchdog: after("UPDATE kv SET value = json_set(value, '$.kicks', 0) WHERE ns = 'watchdog'", tickWorkerWatchdog) }],
  ["observe_window_stays_open", "an observe tick that files nothing", { observeTick: async () => [] }],
  ["reads_differ_from_the_fold", "a snapshot edited behind the fold", { flush: after("UPDATE threads SET snapshot = json_set(snapshot, '$.title', 'edited')", flushNotifyQueue) }],
  ["log_rewritten", "an event edited in place", { flush: after("UPDATE events SET payload = json_set(payload, '$.body', 'edited') WHERE seq = 1", flushNotifyQueue) }],
  ["rework_past_the_breaker", "a log written past the rework gate", { flush: (job) => {
    const round = ({ thread, repo, evidence_head: head }) => [{ kind: "evidence", role: "worker", evidence: { cmd: "c", exit: 0, head, summary: null } }, { kind: "reply", role: LEAD_ROLE, body: "once more" }].map((e) => makeEvent({ ...e, author: "x", thread, repo }));
    appendEvents(job.file, (feed) => feed.threads().filter((t) => t.evidence_head && !t.retired).flatMap((t) => Array.from({ length: REWORK_LIMIT + 1 }, () => round(t)).flat()));
    return flushNotifyQueue(job);
  } }],
];
for (const [kind, what, parts] of BROKEN) test("DST: " + what + " is caught as " + kind, async () => {
  const seen = new Set();
  for (let seed = SEED0; seed < SEED0 + 60 && !seen.has(kind); seed++) for (const v of (await runOne(seed, { parts })).w.viol) seen.add(v.kind);
  expect([...seen]).toContain(kind);
}, BUDGET_MS);
