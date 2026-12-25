import { test, expect, spyOn, setSystemTime } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { reapExecs, START_GRACE_MS, TTL_GRACE_MS, tickObserveLaunch, tickObserveTimeouts } from "../cli/commands.js";
import { run } from "../cli/feed.js";
import { drainOutbox, outboxRoot, prepareOutbox, writeOutboxDraft } from "../cli/confine.js";
import { closeDb, dropClaim, Exit } from "../cli/db.js";
import { endOf, jobFiles, jobNames, readMeta, PS_WAIT_MS } from "../cli/exec.js";
import { appendEvent, appendEvents, feedSeq, fullBody, LEAD_ROLE, makeEvent, readEvents, readThreads } from "../cli/ledger.js";
import { batches, clearServePid, flushNotifyQueue, IDLE_BATCH_MS, KICK_TRIES, readArms, tickWorkerWatchdog, writeServePid } from "../cli/notify-queue.js";
import { markerOf, writeMarker } from "../cli/registry.js";
import { noticePosts, postOutboxes, startLoops } from "../cli/serve-loop.js";
import { handler } from "../cli/serve.js";
import { queryHc } from "../cli/terminals.js";
import { approvedBy } from "../core/contract.js";
import { FOLD_VERSION, foldThreads, sameHead, shortHead } from "../core/ledger.js";
import { REWORK_LIMIT, reworkRoundsOf } from "../core/ratchet.js";
import { execThread } from "../core/view.js";
import { questionPin } from "../web/src/data.js";
import { postReply } from "./human.js";
import { change, refuse, rows } from "./store-fixture.js";
import { stand } from "./verify-fixture.js";

const num = (k, d) => { const v = process.env[k]; if (v === undefined || v === "") return d; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(k + " must be a number, got " + v); return n; };
const ROUNDS = num("LOOMR_DST_ROUNDS", 100), STEPS = num("LOOMR_DST_STEPS", 80), SEED0 = num("LOOMR_DST_SEED", 1), PCRASH = num("LOOMR_DST_PCRASH", 0.06), REPLAY = Math.min(8, ROUNDS);
const BUDGET_MS = 60_000 + ROUNDS * STEPS * 25, RERUN = (seed) => "LOOMR_DST_SEED=" + seed + " LOOMR_DST_ROUNDS=1 LOOMR_DST_STEPS=" + STEPS + " LOOMR_DST_PCRASH=" + PCRASH + " bun test tests/dst.test.js";
const REPOS = ["alpha", "beta"], MAX_THREADS = 12, MAX_JOBS = 4, NOTIFY = 2000, OBSERVE = 10_000, HOLD_MS = 5 * 60_000, SETTLE_TICKS = 10;
const marksOf = (said) => said.match(/watchdog: you stopped .* after \S+|loomr body \S+|\bd\d{4}\b|\bline \d+ of T\d+\b/g) ?? [], RETHINK = "root cause is the boundary; new approach: split the module in two";
const KNOWN_NO = /^approval (?:stale|unbound)|^dismiss|breaker tripped|^busy|^stale observation|^verify refused|^cycle|outbox does not take this, nothing was written|^a card's --head|ps did not answer|its command did not start/;

const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, "0"); };
const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const viol = (w, kind, detail = "") => { w.viol.push({ kind, detail }); };
const pad = (n) => String(n).padStart(2, "0"), text = (list) => list.map((x) => JSON.stringify(x)).join("\n"), turn = () => new Promise((done) => setImmediate(done));

function newWorld(seed, { pcrash = PCRASH, parts = {} } = {}) {
  const rnd = mulberry32(seed), dir = realpathSync(mkdtempSync(join(tmpdir(), "dst-")));
  const w = { seed, rnd, pcrash, parts, dir, file: join(dir, "state/loomr.db"), now: Date.UTC(2026, 0, 1), writes: 0, ids: 0, seats: 0, terms: new Map(), leads: new Map(), boxes: new Map(), timers: new Map(), heard: [], log: [], keyed: [], untold: {}, serve: null, overlaps: false, races: false, pid: 5_000_000, procs: new Map(), naps: [], front: new Set(), paths: [], jobs: new Map(), trade: [0, 0, 2, 3][Math.floor(rnd() * 4)], mood: Array.from({ length: 5 }, () => [0.3, 1, 1, 3][Math.floor(rnd() * 4)]), size: [2, 3, 5, 9][Math.floor(rnd() * 4)], viol: [], stat: { did: {}, fault: {}, refused: {}, wd: {}, exec: {} } };
  w.pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  w.chance = (p) => rnd() < p;
  w.fault = (kind) => bump(w.stat.fault, kind);
  w.pass = (ms) => { w.now += ms; setSystemTime(new Date(w.now)); };
  w.sha = () => Array.from({ length: 5 }, () => Math.floor(rnd() * 0x100000000).toString(16).padStart(8, "0")).join("");
  return w;
}
async function inWorld(w, act) {
  let timers = 0;
  const noise = mulberry32(~w.seed), uuid = crypto.randomUUID.bind(crypto), spies = [
    spyOn(globalThis, "setTimeout").mockImplementation((fire, ms) => { w.timers.set(++timers, { fire, ms }); return timers; }),
    spyOn(globalThis, "clearTimeout").mockImplementation((id) => { w.timers.delete(id); }),
    spyOn(crypto, "getRandomValues").mockImplementation((bytes) => { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(noise() * 256); return bytes; }),
    spyOn(performance, "now").mockImplementation(() => w.now + ++w.writes / 100),
    spyOn(Bun, "sleep").mockImplementation((ms) => nap(w, ms)),
    spyOn(crypto, "randomUUID").mockImplementation(() => { const token = uuid(); PROC.getStore()?.claims.push(token); return token; }),
  ];
  Object.defineProperty(performance, "timeOrigin", { configurable: true, value: 0 });
  w.pass(0);
  try { return await act(); }
  finally { for (const s of spies) s.mockRestore(); delete performance.timeOrigin; setSystemTime(); for (const path of [...w.paths, w.file]) closeDb(path); rmSync(w.dir, { recursive: true, force: true }); }
}
function deal(w, hand) {
  const live = hand.filter(([weight, on]) => weight > 0 && (Array.isArray(on) ? on.length : on));
  let at = w.rnd() * live.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, on, play] of live) if ((at -= weight) < 0) return play(Array.isArray(on) ? w.pick(on) : on);
  return null;
}

const PROC = new AsyncLocalStorage(), never = () => new Promise(() => {}), lives = (w, test) => [...w.procs.values()].filter(test), crew = (w, job) => lives(w, (p) => p.job === job);
const nap = (w, ms, me = PROC.getStore() ?? {}) => (me.dead ? never() : new Promise((wake) => { w.naps.push({ at: w.now + ms, me, wake }); }));
async function pump(w) {
  if (w.pumping) return;
  w.pumping = true;
  while (w.front.size) {
    await turn();
    if (!w.front.size || ![...w.front].every(({ me }) => w.naps.some((n) => n.me === me))) continue;
    const next = w.naps.filter((n) => !n.me.frozen).reduce((a, b) => (b.at < a.at ? b : a));
    w.naps.splice(w.naps.indexOf(next), 1);
    if (next.at > w.now) w.pass(next.at - w.now);
    next.wake();
  }
  w.pumping = false;
}
async function inFront(w, me, act) {
  const post = { me };
  w.front.add(post);
  pump(w);
  try { return await PROC.run(me, act); } finally { w.front.delete(post); }
}
async function flow(w, ms) {
  if (w.overlaps) return w.pass(ms);
  const from = feedSeq(w.file), heard = w.heard.length;
  await inFront(w, { claims: [] }, () => nap(w, ms));
  if (feedSeq(w.file) > from) checkHeard(w, {}, from, heard);
}
function bear(w, what, { pid = ++w.pid, ...fields } = {}) {
  const me = { what, pid, pgid: pid, born: new Date(w.now - (w.now % 1000)).toUTCString(), job: null, parent: null, claims: [], mail: [], luck: {}, may: () => false, ...fields };
  me.exited = new Promise((tell) => { me.tell = tell; });
  w.procs.set(pid, me);
  return me;
}
function fall(w, group, code = 137) {
  const dead = group.filter((p) => !p.dead);
  for (const p of dead) {
    Object.assign(p, { dead: true, died: w.now, mail: [] });
    w.procs.delete(p.pid);
    for (const token of p.claims) dropClaim(token);
  }
  w.naps = w.naps.filter((n) => !n.me.dead);
  for (const { job, parent, tell } of dead) {
    if (parent?.frozen && !parent.dead) parent.mail.push(() => tell(code)); else if (!parent?.dead) tell(code);
    if (job?.hurt && job.boss.dead && job.child?.dead && crew(w, job).length) job.loose = true;
  }
}
function strike(w, me, target, name) {
  const hit = lives(w, (p) => (target < 0 ? p.pgid === -target : p.pid === target)), kills = name === "SIGKILL";
  for (const p of hit) if (!(p.job && me.may(p.job))) viol(w, "wrong_pid_signalled", me.what + " sent " + name + " to " + p.what);
  for (const p of hit) if (p.job) p.job.struck = me.luck;
  for (const p of kills ? [] : hit.filter((p) => p.slow && !p.deaf && !p.leaves)) { p.leaves = true; nap(w, p.slow, p).then(() => fall(w, [p], 143)); }
  fall(w, hit.filter((p) => kills || !(p.deaf || p.slow || p.frozen)), kills ? 137 : 143);
  return hit.length > 0;
}
function aliasOf(w) {
  const dir = join(w.dir, "p" + w.paths.length), path = join(dir, basename(w.file));
  symlinkSync(dirname(w.file), dir);
  w.paths.push(path);
  return path;
}
const psOf = (w) => new Map([...w.procs.values()].map((p) => [p.pid, { pgid: p.pgid, born: p.born }]));
const sysOf = (w, me) => ({
  pid: me.pid, now: () => w.now, clock: () => w.now, sleep: (ms) => nap(w, ms, me), signal: (target, name) => strike(w, me, target, name), shrug() { me.deaf = true; }, start: (argv, { env, log }) => begin(w, me, argv, env, log),
  async table() {
    const early = w.chance(0.5) ? psOf(w) : null;
    if (me.luck.slow) w.fault("ps_slow");
    if (me.luck.looks-- <= 0 && !me.luck.dark) { w.fault("ps_fades"); me.luck.dark = true; }
    await nap(w, me.luck.dark && w.chance(0.5) ? PS_WAIT_MS : me.luck.slow ? 500 + Math.floor(w.rnd() * (PS_WAIT_MS - 500)) : 5 + Math.floor(w.rnd() * 60), me);
    if (!me.luck.dark) return early ?? psOf(w);
    w.fault("ps_silent");
    return null;
  },
});
const loseBoss = (w, job, ms) => { nap(w, ms, {}).then(() => { job.hurt = true; fall(w, [job.boss]); }); };
const temper = (w) => ({ deaf: w.chance(0.2), slow: w.chance(0.3) ? w.pick([300, 2000, 6000]) : 0 });
function begin(w, parent, argv, env, log) {
  if (parent.luck.broke) { w.fault("spawn_failed"); throw new Error("posix_spawn failed: ENOMEM"); }
  const at = argv.indexOf("_exec"), job = at < 0 ? parent.job : w.jobs.get(argv[at + 1]);
  if (at >= 0 && parent.luck.blow && w.chance(0.05)) { w.fault("poster_killed_before_start"); parent.luck.blow(); return { pid: 0, exited: never() }; }
  if (at < 0) {
    job.child = bear(w, "the command of " + job.thread, { job, parent, pgid: parent.pgid, ...temper(w) });
    if (w.chance(0.5)) bear(w, "a grandchild of " + job.thread, { job, parent: job.child, pgid: parent.pgid, ...temper(w) });
    if (w.chance(0.06)) { w.fault("supervisor_died_starting"); loseBoss(w, job, Math.floor(w.rnd() * 60)); }
    return job.child;
  }
  const me = (job.boss = bear(w, "the supervisor of " + job.thread, { job, parent, may: (other) => other === job, late: w.chance(0.1), luck: { dark: w.chance(0.03), looks: w.chance(0.2) ? 1 + Math.floor(w.rnd() * 2) : Infinity, slow: w.chance(0.15), broke: w.chance(0.03), down: w.chance(0.05), garbled: w.chance(0.05), mute: w.chance(0.05) } }));
  const exec = async ([bin, ...call]) => (me.dead ? never() : bin === "hc" ? hc(w, me.luck, call) : said(1));
  if (me.late) w.fault("supervisor_late");
  PROC.run(me, async () => { await nap(w, me.late ? w.pick([1000, 8000, START_GRACE_MS]) + Math.floor(w.rnd() * 3000) : 20 + Math.floor(w.rnd() * 200)); return run(argv.slice(at), { env: { ...env, FEED_FILE: aliasOf(w) }, stdin: () => "", exec, sys: w.parts.boss?.(sysOf(w, me), me) ?? sysOf(w, me) }); })
    .then(() => 0, (e) => { appendFileSync(log, e.message + "\n"); return e.code ?? 1; }).then((code) => fall(w, [me], code));
  return me;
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
function luckOf(w, { calm = w.overlaps, dies = true, dark = 0.1 } = {}) {
  const luck = { left: Infinity, late: false, down: false, garbled: false, hung: false, mute: false, refused: false, spike: null, missed: false, asked: false, dead: false, dark: false, looks: Infinity, slow: false, broke: false, stuck: [] };
  if (calm) return luck;
  if (dies && w.chance(w.pcrash)) Object.assign(luck, { left: Math.floor(w.rnd() * 3), late: w.chance(0.5) });
  return Object.assign(luck, { down: w.chance(0.03), garbled: w.chance(0.03), hung: w.chance(0.04) && w.pick(["ls", "send"]), mute: w.chance(0.05), dark: w.chance(dark), looks: w.chance(0.05) ? 1 + Math.floor(w.rnd() * 2) : Infinity, slow: w.chance(0.05), broke: w.chance(0.05), refused: w.chance(0.03) && w.pick(["events", "threads_raw", "notify_queue"]) });
}
async function asProcess(w, me, luck, act) {
  let blow;
  w.timers.clear();
  const death = new Promise((resolve) => { blow = () => { w.fault("crash"); luck.dead = true; fall(w, [me]); resolve({ crashed: true }); return never(); }; });
  const doom = { at: w.now + Math.floor(w.rnd() ** 3 * 4500), me: {}, wake: () => blow() };
  if (luck.left < Infinity) w.naps.push(doom);
  me.luck = Object.assign(luck, { blow });
  const exec = async ([bin, ...args], { signal = null } = {}) => {
    if (luck.dead) return never();
    for (let n = w.overlaps ? Math.floor(w.rnd() * 5) : 0; n > 0; n--) await turn();
    if (luck.dead) return never();
    const dies = luck.left-- === 0;
    if (dies && !luck.late) return blow();
    const answer = bin === "hc" ? hc(w, luck, args, signal) : said(1);
    return dies ? blow() : answer;
  };
  const allow = luck.refused ? refuse(w.file, "1", luck.refused) : luck.spike ? refuse(w.file, "instr(json_extract(NEW.payload, '$.idempotency_key'), '" + basename(luck.spike) + "')") : null;
  if (allow) w.fault(luck.spike ? "one_draft_refused" : luck.refused === "notify_queue" ? "queue_refused" : "store_refused");
  const live = async () => { if (w.races) await nap(w, Math.floor(w.rnd() * 300)); return act(exec, sysOf(w, me)); };
  try { return await inFront(w, me, () => Promise.race([death, live().then((out) => ({ out }), (error) => ({ error }))])); }
  finally { w.naps = w.naps.filter((n) => n !== doom); allow?.(); }
}

async function command(w, { did, key = null, says, odds, unlocks = false, may, me = null }, act) {
  const luck = luckOf(w, odds), who = me ?? bear(w, says, { may });
  await flow(w, 1000 + Math.floor(w.rnd() * 4000));
  const from = feedSeq(w.file), seen = before(w), heard = w.heard.length, done = key && readEvents(w.file).some((e) => e.idempotency_key === key), locked = readThreads(w.file).filter((t) => t.needs_open.length).map((t) => t.thread);
  const r = await asProcess(w, who, luck, act);
  if (!me) fall(w, [who], 0);
  bump(w.stat.did, did);
  const no = r.error && !luck.refused ? String(r.error.message) : null;
  const why = no && (KNOWN_NO.exec(no)?.[0] ?? borneOut(w, no) ?? "other");
  if (why) bump(w.stat.refused, why);
  if (why === "other" || (no && !(r.error instanceof Exit))) viol(w, "command_failed", says + ": " + no);
  if (done && !r.crashed && !luck.refused && !r.out?.duplicate && !/^dup |, recorded \S+ before|already names/.test(no ?? r.out.out)) viol(w, "retry_not_recognised", says + ": " + (no ?? r.out.out));
  checkSilence(w, luck, seen, JSON.stringify(r.out ?? no));
  if (w.overlaps) return { ...r, luck };
  const wrote = readEvents(w.file).slice(from).filter((e) => !(e.kind === "progress" && e.role === "system") && !endOf([e]));
  if (wrote.length && (r.error || r.out?.duplicate) && did !== "exec") viol(w, "refused_or_repeated_command_wrote", says);
  const out = JSON.stringify(r.out ?? null);
  if (!r.crashed) checkHeard(w, luck, from, heard, out);
  if (r.out && unlocks) checkUnlocked(w, luck, locked, heard, out);
  checkArmed(w, r);
  return { ...r, luck };
}
const cli = (w, who, args, { stdin = "", ...odds } = {}) => command(w, { did: args.includes("--exec") ? "exec" : args[0], key: args[1] === "--idempotency-key" ? args[2] : null, says: args.join(" "), odds, unlocks: args[0] === "verify" && !who.FEED_TERMINAL, may: (job) => args.includes(job.thread) },
  (exec, sys) => run(args, { env: { FEED_FILE: args.some((a) => w.jobs.has(a)) ? aliasOf(w) : w.file, HOME: w.dir, USER: "nobody", ...who }, stdin: () => stdin, sys, ...stand(args, exec) }));
async function web(w, body) {
  if (!w.serve) bootServe(w);
  const heard = w.heard.length, key = body.idempotency_key ? "web:" + body.thread + ":" + body.idempotency_key : null;
  const r = await command(w, { did: "answer", key, says: JSON.stringify(body), me: w.serve.me }, async (exec) => {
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
const order = (w, who, args, odds) => once(w, (key) => cli(w, who, key ? [args[0], "--idempotency-key", key, ...args.slice(1)] : args, odds));
const answer = (w, body) => once(w, (key) => web(w, key ? { ...body, idempotency_key: key } : body));
const leadsOf = (w, repo) => [...w.leads].filter(([id, r]) => r === repo && w.terms.has(id)).map(([id]) => id);
const asLead = (w, repo) => ({ FEED_AUTHOR: "lead", FEED_TERMINAL: leadsOf(w, repo).at(-1) });
function unanswered(w, t) {
  let card = false, at = null, drifts = 0;
  for (const e of readEvents(w.file)) {
    if (e.thread !== t.thread || e.role === "system") continue;
    const says = e.kind === "reply" || e.kind === "decision";
    if (e.kind === "blocked" && e.role === "worker") at = card ? e.ts : null;
    else if (e.kind === "blocked") card = e.blocked_kind === "awaiting_approval";
    else if (e.kind === "observe_drift" && ++drifts > 1) card = false;
    else if (e.role === "human" && says) card = false;
    else if (e.role === LEAD_ROLE && (says || e.kind === "dispatch")) at = null;
  }
  return at !== null && !(t.verified_at > at);
}
const answered = (w, t) => readEvents(w.file).reduce((done, e) => (e.thread === t.thread && e.kind === "evidence" ? false : done || (e.thread === t.thread && e.role === LEAD_ROLE && ["reply", "decision", "dispatch"].includes(e.kind)) || (e.kind === "verify" && (!e.thread || e.thread === t.thread) && e.repo === t.repo && e.evidence.exit !== 0 && sameHead(e.evidence.head, t.evidence_head))), false);
const moot = (w, t, kind) => Boolean(t.retired || (kind === "evidence" && (t.verified || answered(w, t))) || (kind === "blocked" && !t.blocked_kind && !unanswered(w, t)));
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
const jobThread = (w, id) => readThreads(w.file).find((t) => t.thread === id), isUp = (job) => Boolean(job && ((job.boss && !job.boss.dead) || (job.child && !job.child.dead)));
const reapable = (w, job) => { const t = jobThread(w, job.thread), began = readMeta(w.file, job.thread)?.started_ms; return job.boss.dead || !execThread(t) || (job.ttl && w.now - began > job.ttl * 1000 + TTL_GRACE_MS); };
const leftOf = (w, job, end) => (job.loose ? [] : crew(w, job).filter((p) => p !== job.boss || (end?.author !== "exec" && readMeta(w.file, job.thread))));
async function startJob(w, repo, id = "T" + pad(++w.ids)) {
  const ttl = w.chance(0.4) ? w.pick([5, 60, 600]) : null, job = { thread: id, repo, ttl, boss: null, child: null, lines: 0, said: null, hurt: false, loose: false, struck: null, serves: 0 };
  w.jobs.set(id, job);
  const r = await order(w, asLead(w, repo), ["post", "--repo", repo, "--title", "job " + id, "--thread", id, "--exec", "train " + id, ...(ttl ? ["--ttl", String(ttl)] : []), ...(w.chance(0.3) ? ["--url", "https://wandb.ai/x/" + id] : [])]);
  if (r.out && !r.out.duplicate && !job.boss.late && !readMeta(w.file, id)) viol(w, "job_started_off_the_record", id);
  return r;
}
async function webStop(w, t) {
  if (!w.serve) bootServe(w);
  const heard = w.heard.length;
  w.serve.asked = w.jobs.get(t.thread);
  const r = await command(w, { did: "web_stop", says: "web stop " + t.thread, me: w.serve.me }, async (exec, sys) => {
    const page = handler({ env: { FEED_FILE: aliasOf(w), HOME: w.dir, USER: "nobody", FEED_AUTHOR: "human" }, exec, sys, chat: { watch() {}, close: async () => {} } });
    try {
      const res = await page(new Request("http://127.0.0.1:4200/api/exec/stop", { method: "POST", headers: { host: "127.0.0.1:4200", "content-type": "application/json" }, body: JSON.stringify({ thread: t.thread }) })), { error, ...told } = await res.json();
      if (res.status !== 200) throw res.status === 409 ? new Exit(1, error) : new Error(res.status + " " + error);
      return { ...told, out: told.said };
    } finally { page.close(); }
  });
  if (r.crashed) buryServe(w, heard);
  else if (r.out && !r.out.duplicate && !w.overlaps && !jobThread(w, t.thread).retired && leadsOf(w, t.repo).length && !queue(w).some((i) => i.thread === t.thread) && !reached(w, w.heard.slice(heard), t)) viol(w, "human_stop_told_nobody", t.thread);
  return r;
}
const HALT = { stop: (w, t) => cli(w, asLead(w, t.repo), ["stop", t.thread], { dark: 0.4 }), retire: (w, t) => cli(w, asLead(w, t.repo), ["retire", t.thread]), withdraw: (w, t) => order(w, asLead(w, t.repo), ["withdraw", t.thread, "no longer needed"], { dark: 0.7 }), web: webStop };
async function halt(w, t, how) {
  const job = w.jobs.get(t.thread), r = await HALT[how](w, t), end = endOf(readEvents(w.file).filter((e) => e.thread === t.thread));
  if (!r.out || r.luck.dark) return r;
  const left = leftOf(w, job, end);
  if (left.length || !end) viol(w, "stopped_job_still_runs", how + " " + t.thread + ": " + (end ? left.map((p) => p.what).join(", ") : "no end written"));
  return r;
}
function endJob(w, job, code = w.pick([0, 0, 0, 1, 7, 137])) {
  w.fault(code ? "job_failed" : "job_done");
  fall(w, [job.child], code);
  if (!w.chance(0.4)) return;
  w.fault("supervisor_died_ending");
  loseBoss(w, job, Math.floor(w.rnd() ** 2 * 400));
}
async function killTree(w, job) {
  const pid = job.boss.pid;
  w.fault("job_tree_killed");
  job.hurt = true;
  fall(w, crew(w, job));
  await flow(w, 1000);
  if (w.chance(0.9)) { w.fault("pid_reused"); bear(w, "a stranger", { pid }); }
}
function speak(w, job) {
  const line = "line " + ++job.lines + " of " + job.thread;
  appendFileSync(jobFiles(w.file, job.thread).log, line + "\n");
  job.said = { line, at: w.now };
}
const JOB_ENDS = { done: /^exec done/, failed: /^exec failed/, expired: /^exec stopped at its ttl/, lost: /^exec lost/, unstarted: /^exec did not start/, moved_on: /^exec stopped: its thread moved on/, taken_over: /^exec stopped: the thread goes to a worker/, reaped: /^exec stopped by .*gone already/, stopped: /^exec stopped by / };
function checkJobs(w, events) {
  for (const job of w.jobs.values()) {
    const on = events.filter((e) => e.thread === job.thread), ends = on.filter((e) => endOf([e])), left = ends.length ? leftOf(w, job, ends[0]) : [];
    if (ends.length > 1) viol(w, "job_ended_twice", ends.map((e) => e.id + " " + e.idempotency_key).join(", "));
    if (on.some((e) => e.author === "exec" && !ends.includes(e))) viol(w, "job_wrote_its_progress_to_the_log", job.thread);
    if (left.length) viol(w, "ended_job_still_runs", job.thread + ": " + left.map((p) => p.what).join(", "));
    if (JOB_ENDS.lost.test(ends[0]?.body) && !(job.hurt || job.struck?.dead || job.struck?.refused || job.boss.luck.broke)) viol(w, "job_lost_by_our_own_hand", job.thread);
  }
}
function checkReaped(w, at) {
  const events = readEvents(w.file), threads = threadsOf(w);
  for (const job of w.jobs.values()) {
    const on = events.filter((e) => e.thread === job.thread), sent = on.find((e) => e.kind === "dispatch"), meta = readMeta(w.file, job.thread);
    if (!sent || endOf(on)) continue;
    const why = !meta ? at - Date.parse(sent.ts) > START_GRACE_MS && "never started" : job.boss.died < at ? "its supervisor is dead" : !execThread(threads.get(job.thread)) ? "its thread moved on" : job.ttl && at - meta.started_ms > job.ttl * 1000 + TTL_GRACE_MS && "past its ttl";
    if (why) viol(w, "job_left_unended", job.thread + ": " + why);
    if (!why && job.said?.at <= at - NOTIFY && !job.boss.dead && !job.boss.frozen && meta?.state === "running" && meta.last_line !== job.said.line) viol(w, "job_shows_an_old_line", job.thread + " shows " + meta.last_line + ", said " + job.said.line);
  }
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
    if (admits(w, luck, out) || !t || moot(w, t, kind) || !leadsOf(w, e.repo).length) continue;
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
  const jobs = new Map(), me = bear(w, "serve", { may: (job) => job === serve.asked || reapable(w, job) }), serve = { jobs, me, asked: null, exec: null, health: null, threw: null, gaveUp: [], owed: [] }, parts = { watchdog: tickWorkerWatchdog, ...w.parts };
  const seen = (part) => async (job) => { try { return await part(job); } catch (e) { serve.threw = e; throw e; } };
  const watchdog = seen(async (job) => { const did = await parts.watchdog(job); serve.gaveUp = did.escalated ?? []; for (const [k, v] of Object.entries(did)) if (v.length) bump(w.stat.wd, k, v.length); return did; });
  const { outbox, notices, flush, reap, observeTick, observeLaunch } = Object.fromEntries(Object.entries({ outbox: postOutboxes, notices: noticePosts, flush: flushNotifyQueue, reap: reapExecs, observeTick: tickObserveTimeouts, observeLaunch: tickObserveLaunch, ...parts }).map(([name, part]) => [name, seen(part)]));
  const spy = spyOn(globalThis, "setInterval").mockImplementation((job, ms) => { jobs.set(ms, [...(jobs.get(ms) ?? []), job]); return {}; });
  try {
    serve.health = startLoops({ file: w.file, env: { FEED_FILE: w.file, HOME: w.dir, USER: "serve" }, exec: (...call) => serve.exec(...call), sys: sysOf(w, me), chat: { watch() {} }, nudgeEveryMs: 0, outlineFlushMs: 0, updateMs: 0,
      notifyFlushMs: NOTIFY, outbox, notices, reap, watchdog, flush, observeMs: OBSERVE, observeTick, observeLaunch }).health;
  } finally { spy.mockRestore(); }
  writeServePid(w.file);
  w.serve = serve;
}
function buryServe(w, heardAt = w.heard.length) {
  fall(w, [w.serve.me]);
  for (const job of w.jobs.values()) if (isUp(job)) job.serves++;
  for (const h of w.heard.slice(heardAt)) for (const mark of marksOf(h.text)) bump(w.untold, mark);
  clearServePid(w.file);
  w.serve = null;
}
async function beat(w, ms, odds, { spike = null, full = null, meanwhile = null } = {}) {
  if (!w.serve) bootServe(w);
  let begun;
  const luck = Object.assign(luckOf(w, odds), { meanwhile, started: new Promise((resolve) => { begun = resolve; }) }), seen = before(w), serve = w.serve;
  if (!luck.refused) Object.assign(luck, full ? { refused: "notify_queue" } : { spike });
  const at = w.now, r = await asProcess(w, serve.me, luck, async (exec) => {
    const running = [];
    Object.assign(serve, { exec, threw: null, gaveUp: [] });
    for (const job of serve.jobs.get(ms)) {
      running.push(job());
      await turn();
      if (luck.dead) return never();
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
  const threads = threadsOf(w), waits = queue(w), over = (i) => moot(w, threads.get(i.thread), i.kind), held = waits.filter((i) => !over(i)), idle = new Set(REPOS.filter((repo) => { const ids = leadsOf(w, repo); return ids.length && ids.every((id) => w.terms.get(id).status === "idle"); }));
  return { at: w.now, from: feedSeq(w.file), heardAt: w.heard.length, held, stale: waits.filter(over), idle };
}
function checkTick(w, luck, { at, from, heardAt, held, stale, idle }, out) {
  checkHeard(w, luck, from, heardAt, out);
  const stuck = boxed(w).filter((f) => f !== luck.spike);
  if (stuck.length) viol(w, luck.spike ? "one_bad_draft_blocks_another" : "draft_left_after_one_tick", stuck.join(", "));
  if (luck.spike && existsSync(luck.spike) && !w.serve.health().outbox.last_error?.message.includes(basename(luck.spike))) viol(w, "one_bad_draft_blocks_another", "health never names " + luck.spike);
  const left = queue(w), heard = w.heard.slice(heardAt), threads = threadsOf(w);
  for (const i of held) {
    if (moot(w, threads.get(i.thread), i.kind) || !leadsOf(w, i.repo).length) continue;
    if (!left.some((x) => x.thread === i.thread && x.kind === i.kind) && !reached(w, heard, i)) viol(w, "held_notice_dropped", (silent(luck) ? "hc silent: " : "") + JSON.stringify(i));
    if (idle.has(i.repo) && !(batches(i.kind) && at - Date.parse(i.ts) < IDLE_BATCH_MS) && !missed(luck) && !heard.some((h) => leadsOf(w, i.repo).includes(h.to))) viol(w, "idle_lead_left_waiting", JSON.stringify(i));
  }
  for (const i of stale) if (moot(w, threads.get(i.thread), i.kind) && heard.some((h) => [i.text, "(" + i.summary + ")"].some((said) => h.text.includes(i.thread + " " + said)))) viol(w, "stale_notice_sent", JSON.stringify(i));
  for (const id of w.serve?.gaveUp ?? []) {
    const t = threads.get(id), told = { thread: id, repo: t.repo };
    if (!t.retired && leadsOf(w, t.repo).length && !left.some((i) => i.thread === id && i.kind === "hold") && !reached(w, heard, told)) viol(w, "escalation_told_nobody", id);
  }
  if (!missed(luck)) for (const i of left) if (at - Date.parse(i.ts) > HOLD_MS + NOTIFY) viol(w, "notice_held_too_long", JSON.stringify(i));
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
  const owed = [...w.serve.owed, ...posts].filter((e) => !moot(w, threads.get(e.thread), e.kind) && leadsOf(w, e.repo).length && !waits.some((i) => i.thread === e.thread && i.kind === e.kind) && !reached(w, heard, e));
  if (sound) for (const e of owed) viol(w, "worker_post_told_nobody", "from an outbox, by the end of a tick that worked: " + e.thread + " " + e.kind + " " + e.id);
  w.serve.owed = sound ? [] : owed;
}
function lateDraft(w, f) {
  const { wrote } = w.boxes.get(dirname(f)), at = isJunk(f) ? -1 : wrote.indexOf(JSON.parse(readFileSync(f, "utf8")).body);
  if (at >= 0) wrote.push(...wrote.splice(at, 1));
}
async function serveStep(w, odds) {
  if (!w.serve) bootServe(w);
  await flow(w, NOTIFY);
  const seen = eyes(w), files = boxed(w), faulty = !w.overlaps && !odds?.calm, some = (list, p) => (faulty && list.length && w.chance(p) ? w.pick(list) : null), kept = some(files.filter((f) => !isJunk(f)), 0.2), copy = kept && readFileSync(kept, "utf8");
  const meanwhile = (luck) => { const waiting = boxed(w).filter((f) => f !== luck.spike); if (waiting.length && !luck.refused) viol(w, "hung_runtime_stalls_the_loop", "while hc hangs these wait: " + waiting.join(", ")); };
  const { luck, sound } = await beat(w, NOTIFY, odds, { spike: some(files.length > 1 ? files.slice(0, -1) : files, 0.25), full: some(files, 0.1), meanwhile });
  checkGone(w, files);
  if (w.serve) checkOwed(w, sound, seen);
  if (sound && !w.overlaps) checkTick(w, luck, seen);
  if (sound && !w.overlaps && !luck.dark) checkReaped(w, seen.at);
  if (luck.spike && existsSync(luck.spike)) lateDraft(w, luck.spike);
  if (copy && !existsSync(kept)) { writeFileSync(kept, copy); w.fault("replayed_draft"); }
  return luck;
}
const unasked = (w) => { const asked = readEvents(w.file).filter((e) => e.blocked_kind === "observe_timeout"); return readThreads(w.file).filter((t) => t.observing && t.observe_window_s && !asked.some((e) => e.thread === t.thread && e.ts > t.verified_at)); };
async function observeStep(w, odds) {
  await flow(w, NOTIFY);
  const { sound, at } = await beat(w, OBSERVE, odds);
  if (!sound) return;
  for (const t of unasked(w)) if (at - Date.parse(t.verified_at) > t.observe_window_s * 1000) viol(w, "observe_window_stays_open", t.thread);
}
async function overlapStep(w, acts = [() => deal(w, w.chance(0.5) ? leadHand(w) : humanHand(w))]) {
  const seen = eyes(w);
  w.fault("overlap");
  w.overlaps = true;
  let luck, did;
  try { [luck, ...did] = await Promise.all([serveStep(w), ...acts.map((act) => act())]); } finally { w.overlaps = w.races = false; }
  checkTick(w, { missed: luck.missed || did.some((r) => r?.luck?.missed) }, seen, JSON.stringify(did.map((r) => r?.out ?? null)));
  for (const r of did) checkArmed(w, r ?? {});
}
async function freezeStep(w, job) {
  w.fault("supervisor_frozen");
  job.boss.frozen = true;
  if (!job.ttl || w.chance(0.3)) return null;
  await flow(w, job.ttl * 1000 + TTL_GRACE_MS);
  return serveStep(w);
}
async function hastyStep(w, repo) {
  const id = "T" + pad(++w.ids), soon = Math.floor(w.rnd() * 6000);
  w.fault("start_and_stop_race");
  w.races = true;
  return overlapStep(w, [() => startJob(w, repo, id), async () => { await inFront(w, { claims: [] }, () => nap(w, soon)); const t = jobThread(w, id); return t ? halt(w, t, w.pick(["stop", "web", "withdraw"])) : null; }]);
}
async function raceStep(w, t) {
  const job = w.jobs.get(t.thread), soon = (act) => { nap(w, Math.floor(w.rnd() * 400), {}).then(act); };
  await flow(w, 1000);
  w.fault("exit_reap_and_stop_race");
  if (w.chance(0.6)) soon(() => { if (!job.child.dead) fall(w, [job.child], w.pick([0, 1])); });
  if (w.chance(0.4)) loseBoss(w, job, Math.floor(w.rnd() * 400));
  w.races = true;
  return overlapStep(w, ["stop", "web", w.pick(["withdraw", "retire", "stop"])].filter(() => w.chance(0.7)).map((how) => () => halt(w, t, how)));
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
  const address = "w" + pad(++w.seats), author = "claude-" + t.thread.toLowerCase(), job = w.jobs.get(t.thread), held = Boolean(t.terminal && w.terms.has(t.terminal));
  const box = w.chance(0.8) ? prepareOutbox(outboxRoot(w.file), t.thread.toLowerCase() + "-launch", { thread: t.thread, attempt: "launch", author, repo: t.repo }) : null;
  if (box && !w.boxes.has(box)) w.boxes.set(box, { thread: t.thread, wrote: [] });
  if (w.chance(0.1)) { change(w.file, "INSERT OR REPLACE INTO locks(name, owner_pid, token, acquired_at) VALUES (?, ?, 'a dead dispatch', ?)", "claim:" + t.thread, process.pid, w.now); w.fault("dead_lock_holder"); }
  w.terms.set(address, { address, status: "working", turn: 0, agent: "claude", cwd: "/r/" + t.repo, thread: t.thread, repo: t.repo, author, box });
  const tripped = reworkRoundsOf(readEvents(w.file), t.thread).tripped;
  const r = await cli(w, asLead(w, t.repo), ["dispatch", t.thread, "--worker", author, "--terminal", address, "--accept", "go", ...(force ? ["--force"] : []), ...(tripped ? ["--rethink", RETHINK] : [])], { dies: false });
  if (!r.out) w.terms.delete(address);
  else if ((held && !force) || (job && leftOf(w, job, endOf(readEvents(w.file).filter((e) => e.thread === t.thread))).length)) viol(w, "dispatch_took_a_live_seat", t.thread);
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
  const jobs = readThreads(w.file).filter(execThread), seated = out.split("\n").filter((line) => !jobs.some((t) => line.startsWith(t.thread + " "))).join("\n"), stale = Number(/^stale (\d+)/m.exec(out)?.[1] ?? 0);
  if (dark ? /\bSTALE\b/.test(seated) || stale > jobs.length || !out.includes("terminals unknown") : /unknown/i.test(out)) viol(w, "silent_runtime_reported_offline", (dark ? "hc said nothing: " : "hc answered: ") + out);
  for (const t of readThreads(w.file)) if (w.terms.has(t.terminal) && out.includes(t.thread + " STALE")) viol(w, "silent_runtime_reported_offline", t.thread + " is live and shown STALE");
  for (const { thread } of r.luck.dark ? [] : jobs) {
    const { boss, child } = w.jobs.get(thread), meta = readMeta(w.file, thread), at = w.now - 1000;
    if (isUp({ boss, child }) && meta?.state === "running" && meta.started_ms < at && out.includes(thread + " STALE")) viol(w, "running_job_shown_dead", out);
    if (boss?.died < at && !(child && !(child.died < at)) && out.includes(thread + " LIVE")) viol(w, "dead_job_shown_running", out);
  }
}
function leadHand(w) {
  const ts = readThreads(w.file), events = readEvents(w.file), open = ts.filter((t) => !t.retired && leadsOf(w, t.repo).length), led = REPOS.filter((repo) => leadsOf(w, repo).length);
  const jobs = open.filter(execThread), up = jobs.filter((t) => isUp(w.jobs.get(t.thread))), over = jobs.filter((t) => !up.includes(t)), room = open.length - jobs.length < w.size && ts.length - w.jobs.size < MAX_THREADS ? led : [];
  const seated = (t) => Boolean(t.terminal && w.terms.has(t.terminal)) || up.includes(t), serial = w.overlaps ? 0 : 1, needed = (t) => ts.some((x) => !x.retired && x.needs.includes(t.thread));
  const free = open.filter((t) => !t.blocked_kind && !t.verified && !t.shell), judged = open.filter((t) => t.delivered_at && !t.verified && t.blocked_kind !== "awaiting_approval");
  return [
    [open.length - jobs.length < 2 ? 30 : 4, room, (repo) => (w.chance(0.1) ? apply(w, repo) : post(w, ts, repo))],
    [14, free.filter((t) => !seated(t) && !t.needs_open.length && !execThread(t)), (t) => dispatch(w, t)],
    [(up.length ? 3 : 12) * w.trade, up.length < 3 && w.jobs.size < MAX_JOBS ? led : [], (repo) => startJob(w, repo)],
    [1.5 * w.trade, up, (t) => halt(w, t, w.pick(["stop", "retire", "withdraw", "withdraw"]))],
    [1.5 * w.trade, over, (t) => (w.chance(0.3) ? dispatch(w, t) : halt(w, t, w.pick(["withdraw", "withdraw", "stop"])))],
    [0.6, free.filter(seated), (t) => dispatch(w, t, { force: w.chance(0.5) })],
    [0.8 * w.trade, up, (t) => dispatch(w, t, { force: true })],
    [3 * serial, open.filter((t) => t.evidence_head && !t.verified), (t) => verify(w, t, asLead(w, t.repo))],
    [14, judged.filter((t) => reworkOracle(events, t.thread).submitted && !execThread(t)), (t) => rework(w, t)],
    [0.6, judged, (t) => rework(w, t, "any news?")],
    [4, open.filter((t) => t.blocked_kind === "needs_input"), (t) => rework(w, t, "go left")],
    [1.2, open.filter((t) => t.evidence_head && !t.blocked_kind && !execThread(t)), (t) => order(w, asLead(w, t.repo), ["reply", t.thread, "--role", "lead", "--kind", "blocked", "--blocked-kind", "awaiting_approval", "--option", "Approve", "--option", "Not now", "--recommend", "Approve", "may this ship?"])],
    [0.8, open.filter((t) => t.blocked_kind === "awaiting_approval" && t.blocked_role !== "worker"), (t) => rework(w, t, "the human decides this one")],
    [2, open.filter((t) => t.blocked_kind === "awaiting_approval" && t.blocked_role === "worker"), (t) => rework(w, t, "yes, go on")],
    [3, open.filter((t) => t.evidence_head && (t.observing || t.blocked_kind === "observe_timeout" || (t.setpoint && !t.verified && w.chance(0.1)))), (t) => observe(w, t)],
    [0.6, open.filter((t) => t.verified && !t.blocked_kind), (t) => retire(w, t)],
    [0.4, open, (t) => { if (needed(t)) w.fault("withdrawn_need"); return order(w, asLead(w, t.repo), ["withdraw", t.thread, "no longer needed"]); }],
    [0.4, open.length > 1, () => { const [a, b] = [w.pick(open), w.pick(open)]; return a === b ? null : order(w, asLead(w, a.repo), w.chance(0.4) ? ["supersede", a.thread, "--by", b.thread, "merged"] : ["reparent", a.thread, "--parent", b.thread]); }],
    [0.8 * serial, w.keyed, (again) => { w.fault("repeated_command"); return again(); }],
    [1, REPOS.filter((repo) => leadsOf(w, repo).length), (repo) => survey(w, repo)],
  ];
}
function humanHand(w) {
  const open = readThreads(w.file).filter((t) => !t.retired), cards = open.filter((t) => t.blocked_event_id), jobs = open.filter(execThread), asked = readEvents(w.file).filter((e) => e.kind === "blocked");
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
    [w.trade, jobs.filter((t) => isUp(w.jobs.get(t.thread))), (t) => halt(w, t, "web")],
    [w.overlaps ? 0 : 0.6, open.filter((t) => t.evidence_head && !t.verified), (t) => verify(w, t, { FEED_AUTHOR: "human" })],
  ];
}
function worldHand(w) {
  const seats = [...w.terms.values()].filter((s) => s.thread), leads = [...w.leads.keys()].filter((id) => w.terms.has(id));
  const jobs = [...w.jobs.values()], runs = jobs.filter((job) => job.child && !job.child.dead), bosses = jobs.filter((job) => job.boss && !job.boss.dead), strangers = lives(w, (p) => p.what === "a stranger");
  const thawed = bosses.filter((job) => !job.boss.frozen);
  return [
    [4, runs, (job) => speak(w, job)],
    [4, runs, (job) => endJob(w, job)],
    [1, bosses, (job) => { w.fault("supervisor_killed"); job.hurt = true; fall(w, [job.boss]); }],
    [1.5, bosses, (job) => killTree(w, job)],
    [0.7, thawed, (job) => freezeStep(w, job)],
    [5, thawed.filter((job) => job.ttl), (job) => freezeStep(w, job)],
    [0.3, strangers, (p) => fall(w, [p])],
    [1.4, seats, (s) => { w.terms.delete(s.address); w.fault("terminal_killed"); }],
    [0.4, leads, (id) => { w.terms.delete(id); w.fault("lead_killed"); }],
    [6, REPOS.filter((repo) => !leadsOf(w, repo).length), (repo) => seatLead(w, repo)],
    [0.2, REPOS, (repo) => { seatLead(w, repo); w.fault("second_lead"); }],
    [4, leads, (id) => { const l = w.terms.get(id); if (l.status === "idle") l.status = w.pick(["working", "working", "blocked"]); else { l.status = "idle"; l.turn++; } }],
    [0.6, true, () => { w.pass(w.pick([1, 6, 45, 600]) * 60_000); w.fault("clock_jump"); }],
    [0.6, true, () => { change(w.file, "UPDATE threads SET snapshot = '{}', verified = 0"); change(w.file, "UPDATE meta SET value = '2' WHERE key = 'fold_version'"); if (w.chance(0.5)) closeDb(w.file); w.fault("older_fold"); }],
    [runs.length ? 3 : 0.4, Boolean(w.serve), () => { buryServe(w); w.fault("serve_stopped"); }],
  ];
}
const serveHand = (w) => [[14, true, () => serveStep(w)], [2.5, true, () => observeStep(w)], [3, true, () => overlapStep(w)], [w.trade, w.jobs.size < MAX_JOBS ? REPOS.filter((repo) => leadsOf(w, repo).length) : [], (repo) => hastyStep(w, repo)], [3 * w.trade, readThreads(w.file).filter((t) => execThread(t) && w.jobs.get(t.thread).child && isUp(w.jobs.get(t.thread))), (t) => raceStep(w, t)]];
const step = (w) => deal(w, [serveHand, workerHand, leadHand, humanHand, worldHand].flatMap((hand, i) => hand(w).map(([weight, on, play]) => [weight * w.mood[i], on, play])));

function approvalOracle(events, thread) {
  const drifts = new Set();
  let q = null, approved = null, asked = false, head = null;
  for (const e of events) {
    if (e.thread !== thread || e.role === "system") continue;
    if (e.kind === "evidence") head = e.evidence?.head ?? head;
    if (e.kind === "observe_drift" && sameHead(e.head, head)) { drifts.add(shortHead(e.head)); if (drifts.size > 1) q = approved = null; }
    if (e.kind === "blocked" && e.role === "worker" && q?.[2]) continue;
    if (e.kind === "blocked") { q = e.blocked_kind === "awaiting_approval" ? [e.id, e.blocked_head ?? null, e.role !== "worker"] : null; approved = null; asked ||= Boolean(q); continue; }
    const ends = e.kind === "withdraw" || e.kind === "supersede", says = e.kind === "reply" || e.kind === "decision";
    if (!q || !(ends || (says && e.role === "human") || (!q[2] && (says || e.kind === "dispatch")))) continue;
    if (e.kind === "reply" && e.role === "human" && e.approval_of === q[0] && (e.approved_head ?? null) === q[1] && e.body === "Approve") approved = q.slice(0, 2);
    q = null;
  }
  return { asked, approved, head, open: q && q[0], forHuman: Boolean(q?.[2]) };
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
  checkJobs(w, events);
  for (const t of threads) {
    const { rounds } = reworkOracle(events, t.thread), human = approvalOracle(events, t.thread), proven = verifiedOracle(events, t.thread);
    if (rounds !== reworkRoundsOf(events, t.thread).rounds) viol(w, "rework_rounds_miscounted", t.thread);
    if (rounds > REWORK_LIMIT) viol(w, "rework_past_the_breaker", t.thread + " " + rounds);
    if (text([t.approval_asked, t.approval && [t.approval.event_id, t.approval.head]]) !== text([human.asked, human.approved])) viol(w, "approval_not_the_humans", t.thread);
    if (human.head && Boolean(approvedBy([t], human.head)) !== Boolean(!t.retired && human.approved?.[1] === human.head)) viol(w, "head_approved_by_no_human", t.thread + " " + human.head);
    const asks = t.blocked_kind === "awaiting_approval" ? t.blocked_event_id : null, outdated = t.verified && !human.forHuman && asks === null;
    if (asks !== human.open && !outdated) viol(w, human.forHuman ? "question_closed_without_the_human" : "worker_approval_out_of_step", t.thread);
    if (proven !== null && t.verified !== proven) viol(w, "verified_without_its_proof", t.thread);
    if (text(t.needs_open) !== text(t.needs.filter((id) => !holdsStill(byId.get(id))))) viol(w, "needs_open_out_of_step", t.thread + " needs " + t.needs + ", open " + t.needs_open);
  }
  for (const a of readArms(w.file)) if (a.kicks > 1 || a.kickAttempts > KICK_TRIES) viol(w, "watchdog_kicks_unbounded", JSON.stringify(a));
  for (const h of w.heard) for (const mark of marksOf(h.text)) bump(told, mark);
  for (const [mark, n] of Object.entries(told)) if (n > 1 + (w.untold[mark] ?? 0)) viol(w, mark.startsWith("watchdog") ? "kicked_twice" : "told_twice", mark);
}

async function settle(w) {
  for (const repo of REPOS) if (!leadsOf(w, repo).length) seatLead(w, repo);
  const calm = { calm: true }, unended = () => [...w.jobs].filter(([id, job]) => { const on = readEvents(w.file).filter((e) => e.thread === id); return isUp(job) || (on.length && !endOf(on)); }).map(([id]) => id), busy = () => readArms(w.file).length + queue(w).length + unasked(w).length + unended().length;
  for (const { boss, child } of w.jobs.values()) {
    if (child) fall(w, [child], 0);
    if (boss?.frozen) Object.assign(boss, { frozen: false, thawed: w.now });
    for (const open of boss?.mail.splice(0) ?? []) open();
  }
  for (let n = 1; n <= SETTLE_TICKS; n++) {
    for (const t of w.terms.values()) { t.turn++; t.status = t.thread ? "done" : "idle"; }
    await flow(w, 60_000);
    await serveStep(w, calm);
    await observeStep(w, calm);
    if (!busy()) return n;
  }
  viol(w, "never_settles", JSON.stringify({ arms: readArms(w.file), queue: queue(w), jobs: unended() }));
  return SETTLE_TICKS;
}
function ending(w, t) {
  if (t.retired) return "retired";
  if (t.blocked_kind) return t.blocked_kind;
  if (t.observing) return "observing";
  if (t.verified) return "verified";
  if (t.shell) return "waits_for_children";
  if (t.delivered_at) return "evidence_to_judge";
  if (t.terminal) return execThread(t) ? "job_stopped" : w.terms.has(t.terminal) ? "worker_stopped" : "worker_gone";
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
    for (const { thread, author, body, ts } of readEvents(w.file).filter((e) => endOf([e]))) {
      const [end] = Object.entries(JOB_ENDS).find(([, says]) => says.test(body)) ?? ["unknown: " + body], job = w.jobs.get(thread);
      bump(w.stat.exec, end);
      if (author === "exec" && /done|failed/.test(end) && job.serves) bump(w.stat.exec, "outlived_serve");
      if (end === "expired" && Date.parse(ts) < job.boss.thawed) bump(w.stat.exec, "expired_while_frozen");
    }
    return { seed, w, ticks, cls, events: w.log.length, hash: fnv((w.log.join("\n") + text(w.heard)).replaceAll(w.dir, "")), trace: readEvents(w.file).map(traceLine) };
  });
}

let SWEEP = null;
const swept = () => (SWEEP ??= (async () => {
  const s = { events: 0, ticks: 0, viol: {}, witness: {}, cls: {}, did: {}, fault: {}, refused: {}, wd: {}, exec: {}, hashes: [] }, t0 = Bun.nanoseconds();
  for (let i = 0; i < ROUNDS; i++) {
    const r = await runOne(SEED0 + i);
    s.hashes.push(r.hash); s.events += r.events; s.ticks = Math.max(s.ticks, r.ticks);
    for (const x of r.w.viol) { bump(s.viol, x.kind); if (!(s.witness[x.kind]?.events <= r.events)) s.witness[x.kind] = { ...r, detail: x.detail }; }
    for (const [, why] of r.cls) bump(s.cls, why);
    for (const k of ["did", "fault", "refused", "wd", "exec"]) for (const [name, n] of Object.entries(r.w.stat[k])) bump(s[k], name, n);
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
  console.log("dst " + JSON.stringify({ seeds: SEED0 + ".." + (SEED0 + ROUNDS - 1), events: s.events, ms: s.ms, did: s.did, fault: s.fault, refused: s.refused, wd: s.wd, exec: s.exec, cls: s.cls, settled_within: s.ticks }));
  if (Object.keys(s.viol).length) throw new Error(report(s));
}, BUDGET_MS);

test("DST: the same seed writes the same log, " + REPLAY + " seeds replayed in reverse order", async () => {
  const { hashes } = await swept();
  for (let i = REPLAY - 1; i >= 0; i--) expect([SEED0 + i, (await runOne(SEED0 + i)).hash]).toEqual([SEED0 + i, hashes[i]]);
}, BUDGET_MS);

const REACHED = {
  did: ["post", "apply", "dispatch", "reply", "answer", "verify", "observe", "retire", "withdraw", "supersede", "reparent", "ls", "brief", "exec", "stop", "web_stop"],
  fault: ["crash", "retried_after_a_crash", "repeated_command", "replayed_draft", "forged_draft", "junk_in_outbox", "store_refused", "queue_refused", "one_draft_refused", "older_fold", "hc_down", "hc_garbled", "hc_hung", "send_failed", "sent_to_a_prompt", "overlap", "dead_lock_holder", "clock_jump", "serve_stopped", "terminal_killed", "lead_killed", "second_lead", "silent_worker", "withdrawn_need", "answer_to_another_question", "unlocked_by_a_human", "retired_a_live_worker",
    "start_and_stop_race", "exit_reap_and_stop_race", "poster_killed_before_start", "supervisor_late", "supervisor_killed", "supervisor_frozen", "supervisor_died_starting", "supervisor_died_ending", "job_tree_killed", "pid_reused", "ps_silent", "ps_fades", "ps_slow", "spawn_failed", "job_done", "job_failed"],
  refused: ["breaker tripped", "approval stale", "approval unbound", "busy", "verify refused", "stale observation", "not verified yet", "outbox does not take this, nothing was written", "a card's --head", "its command did not start", "ps did not answer"],
  wd: ["waiting", "disarmed", "kicked", "escalated"],
  exec: ["done", "failed", "expired", "lost", "unstarted", "stopped", "reaped", "moved_on", "taken_over", "outlived_serve", "expired_while_frozen"],
  cls: ["verified", "retired", "ready", "worker_stopped", "worker_gone", "evidence_to_judge", "awaiting_approval", "needs_input", "observe_timeout", "needs_open", "needs_a_retired_thread", "waits_for_children", "job_stopped"],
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
const blind = (sys) => { let looks = 0; return { ...sys, table: async () => (looks++ ? null : sys.table()) }; };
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
  ["job_left_unended", "a reaper that never looks", { reap: async () => ({ ended: [], faults: [] }) }],
  ["wrong_pid_signalled", "a reaper that kills the group of a dead job to be sure", { reap: async (job) => { const did = await reapExecs(job); for (const { thread } of did.ended) { const meta = readMeta(job.file, thread); if (meta) job.sys.signal(-meta.pgid, "SIGKILL"); } return did; } }],
  ["job_left_unended", "a reaper that trusts a pid without its start time", { reap: (job) => reapExecs({ ...job, sys: { ...job.sys, table: async () => { const table = await job.sys.table(); for (const id of jobNames(job.file)) { const meta = readMeta(job.file, id), seen = meta && table?.get(meta.pid); if (seen) seen.born = meta.start_token; } return table; } } }) }],
  ["ended_job_still_runs", "a reaper that takes a silent ps for an empty machine", { reap: (job) => reapExecs({ ...job, sys: { ...job.sys, table: async () => (await job.sys.table()) ?? new Map() } }) }],
  ["ended_job_still_runs", "a supervisor that loses sight of its group and says nobody is left", { boss: (sys, me) => ({ ...blind(sys), signal: (target, name) => (target === -me.pgid && name === "SIGKILL") || sys.signal(target, name) }) }],
  ["job_ended_twice", "a reaper that writes an end of its own", { reap: async (job) => { const did = await reapExecs(job); for (const { id, thread, repo } of did.ended) appendEvent(job.file, "exec-done:" + thread + ":again", () => makeEvent({ kind: "progress", role: "worker", author: "exec", thread, repo, body: "ended " + id, idempotency_key: "exec-done:" + thread + ":again" })); return did; } }],
  ["worker_post_told_nobody", "a reaper that ends a job in silence", { reap: async (job) => { const did = await reapExecs(job); for (const { thread } of did.ended) change(job.file, "DELETE FROM notify_queue WHERE json_extract(payload, '$.thread') = ?", thread); return did; } }],
  ["rework_past_the_breaker", "a log written past the rework gate", { flush: (job) => {
    const round = ({ thread, repo, evidence_head: head }) => [{ kind: "evidence", role: "worker", evidence: { cmd: "c", exit: 0, head, summary: null } }, { kind: "reply", role: LEAD_ROLE, body: "once more" }].map((e) => makeEvent({ ...e, author: "x", thread, repo }));
    appendEvents(job.file, (feed) => feed.threads().filter((t) => t.evidence_head && !t.retired).flatMap((t) => Array.from({ length: REWORK_LIMIT + 1 }, () => round(t)).flat()));
    return flushNotifyQueue(job);
  } }],
];
for (const [kind, what, parts] of BROKEN) test("DST: " + what + " is caught as " + kind, async () => {
  const seen = new Set();
  for (let seed = SEED0; seed < SEED0 + 240 && !seen.has(kind); seed++) for (const v of (await runOne(seed, { parts })).w.viol) seen.add(v.kind);
  expect([...seen]).toContain(kind);
}, BUDGET_MS);
