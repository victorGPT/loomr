import { basename } from "node:path";
import { feedSeq, look, readEvents, readThreads, relTime } from "./ledger.js";
import { clip } from "../core/view.js";
import { drainOutboxes, liveTerminals, noticeOutboxPosts, reapExecs, showStatus, tickAutoReview, tickObserveLaunch, tickObserveTimeouts } from "./commands.js";
import { bounded, makeRuntime, noAnswer, spawnExec } from "./runtime.js";
import { flushNotifyQueue, patience, steadyStamp, storeStamp, tickWorkerWatchdog } from "./notify-queue.js";
import { guardedTerminals } from "./registry.js";
import { bare, checkoutOf, hcTerminals, mapTerminals, queryHc, terminalRepos } from "./terminals.js";
import { jobNames } from "./exec.js";
import { configPath } from "./config.js";
import { flushOutlineQueue, OUTLINE_FLUSH_MS } from "./outline.js";
import { checkUpdate } from "./update.js";
import { updateNotice } from "../core/version.js";

export const HC_TTL_MS = 1500, HC_IDLE_MS = 15_000;
const HC_LS = ["hc", "ls", "--json"];
const looks = (list) => JSON.stringify(list.map((t) => [t.address, t.name, t.state, t.status, t.turn, t.agent]));
export function shareHc(exec = spawnExec, { ttlMs = HC_TTL_MS, idleMs = HC_IDLE_MS } = {}) {
  const run = bounded(exec);
  let held = null, flight = null, round = 0, last = null, since = 0;
  const kept = (ms) => { const age = held ? Date.now() - held.at : -1; return age >= 0 && age < ms ? held : null; };
  const read = async () => {
    const mine = round, answer = await run(HC_LS), got = await queryHc(async () => answer), at = Date.now(), look = got.ok ? looks(got.list) : null;
    if (look === null || look !== last || at < since || got.list.some((t) => t.state === "live" && t.status === "working")) since = at;
    last = look;
    const entry = { at, answer, got };
    if (mine === round) { held = entry; flight = null; }
    return entry;
  };
  const now = async () => kept(ttlMs) ?? (flight ??= read());
  const drop = () => { round++; held = flight = null; };
  const share = (cmd, options) => {
    if (cmd[0] !== "hc") return exec(cmd, options);
    if (cmd.length === HC_LS.length && HC_LS.every((arg, i) => arg === cmd[i])) return now().then((entry) => entry.answer);
    return cmd[1] === "read" ? run(cmd) : run(cmd).finally(drop);
  };
  return Object.assign(share, {
    now, drop,
    wake: () => { since = Date.now(); },
    glance: async () => kept(patience(Date.now() - since, ttlMs, idleMs)) ?? now(),
  });
}

export const NUDGE_EVERY_MS = 600_000, DAY_MS = 24 * 3600 * 1000;
const SHELLS = new Set(["zsh", "bash", "fish", "sh", "shell"]);
export const nudgeText = (thread, age) => `<loomr> IDLE: ${thread} (${age}) has no live worker: re-dispatch, raise blocked, or withdraw`;

export function idleThreads(snapshots, { now = Date.now(), minIdleMs = DAY_MS } = {}) {
  const byId = new Map(snapshots.map((t) => [t.thread, t])), out = [];
  for (const t of snapshots) {
    if (t.parent_thread || t.retired || !/^(OPEN|STALE)$/.test(t.status)) continue;
    let last = t.updated ?? "", busy = false;
    const seen = new Set([t.thread]), stack = [...t.children];
    while (stack.length && !busy) {
      const c = byId.get(stack.pop());
      if (!c || c.retired || seen.has(c.thread)) continue;
      seen.add(c.thread);
      busy = /^(LIVE|BLOCKED|UNKNOWN)/.test(c.status);
      if ((c.updated ?? "") > last) last = c.updated;
      stack.push(...c.children);
    }
    if (!busy && now - Date.parse(last) > minIdleMs) out.push({ thread: t.thread, repo: t.repo, last });
  }
  return out;
}

export async function nudgeIdle({ file, env = process.env, exec: ask = spawnExec, sys, chat = null, now = Date.now(), minIdleMs = DAY_MS, nudgedMap = new Map() } = {}) {
  const exec = ask.glance ? ask : shareHc(ask), snaps = readThreads(file), seen = await liveTerminals(snaps, { file, env, exec, sys });
  showStatus(snaps, seen);
  const faults = new Set(snaps.filter((t) => t.status.startsWith("UNKNOWN")).map((t) => noAnswer(t.runtime, seen.unknown.get(t.runtime))));
  let agents = null, sent = 0;
  const findAgents = async () => {
    const guarded = new Set([...guardedTerminals(file)].map(bare)), list = await hcTerminals(exec);
    return mapTerminals(list, terminalRepos({ file, threads: snaps, terminals: list }))
      .filter((t) => !t.parent && !t.thread && t.agent && !SHELLS.has(String(t.agent).toLowerCase()))
      .sort((a, b) => Number(guarded.has(bare(b.address))) - Number(guarded.has(bare(a.address))));
  };
  const hcAgents = () => (agents ??= findAgents()), hc = makeRuntime("hc", { env, exec });
  const deliver = async (repo, text) => {
    try { if (chat?.running?.(repo)) { await chat.ipc(repo, text); return true; } } catch {}
    for (const t of (await hcAgents()).filter((a) => a.repo === repo)) if ((await hc.send(t.address, text)).ok) return true;
    return false;
  };
  for (const t of idleThreads(snaps, { now, minIdleMs })) {
    if (now - (nudgedMap.get(t.thread) ?? -Infinity) < DAY_MS) continue;
    try { if (await deliver(t.repo, nudgeText(t.thread, relTime(t.last, now)))) { nudgedMap.set(t.thread, now); sent++; } } catch (e) { faults.add(e.message); }
  }
  if (faults.size) throw new Error([...faults].join("; "));
  return sent;
}

export const NOTIFY_FLUSH_MS = 2000, OBSERVE_TICK_MS = 10_000, UPDATE_REFRESH_MS = 3600_000;
export async function postOutboxes({ file, state }) {
  state.seen ??= feedSeq(file);
  const got = await drainOutboxes(file);
  return { ...got, faults: (got?.failed ?? []).map(({ file: at, why }) => "outbox kept " + basename(at) + ": " + why) };
}
export async function noticePosts({ file, env, exec, state, rest = () => {} }) {
  if (state.seen === undefined) return { said: [], faults: [] };
  const { seq, fresh } = look(file, (feed) => ({ seq: feed.seq(), fresh: feed.since(state.seen) }));
  const posted = [...(state.owed ?? []), ...fresh.filter((e) => e.role === "worker" && String(e.idempotency_key ?? "").startsWith("outbox:"))];
  state.seen = seq; state.owed = posted;
  if (!posted.length) { rest(Infinity); return { said: [], faults: [] }; }
  const { said, owed, faults } = await noticeOutboxPosts({ file, env, exec, posted });
  state.owed = owed;
  return { said, faults };
}

export const RED_AFTER = 3, STUCK_MS = 180_000;
function tracked(job) {
  let since = null, last_ok = null, last_error = null, failures = 0;
  const stamp = (ms) => new Date(ms).toISOString();
  return {
    async run() {
      if (since !== null) return;
      since = Date.now();
      try {
        const faults = (await job())?.faults ?? [];
        if (faults.length) throw new Error(faults.join("; "));
        last_ok = stamp(Date.now()); failures = 0;
      } catch (e) { failures++; last_error = { at: stamp(Date.now()), message: clip(e?.message ?? e, 300) }; }
      since = null;
    },
    view(now = Date.now()) {
      const stuck = since !== null && now - since > STUCK_MS;
      return { ok: failures < RED_AFTER && !stuck, last_ok, last_error, failures, ...(stuck ? { running_since: stamp(since) } : {}) };
    },
  };
}

function resting(file, job, key = () => "") {
  let at = null, from = 0, until = 0;
  return async () => {
    const store = storeStamp(file), more = key(), stamp = store === null || more === null ? null : store + "|" + more, now = Date.now();
    if (stamp !== null && stamp === at && now >= from && now < until) return null;
    at = null;
    let next = 0;
    const out = await job((due) => { next = due; });
    if (!out?.faults?.length) { at = stamp; from = now; until = next; }
    return out;
  };
}

export function startLoops({ file, env = process.env, exec, sys, chat, nudgeEveryMs = NUDGE_EVERY_MS, nudge = nudgeIdle, notifyFlushMs = NOTIFY_FLUSH_MS, outbox = postOutboxes, notices = noticePosts, reap = reapExecs, watchdog = tickWorkerWatchdog, flush = flushNotifyQueue,
  outlineFlushMs = OUTLINE_FLUSH_MS, outlineFlush = flushOutlineQueue, observeMs = OBSERVE_TICK_MS, observeTick = tickObserveTimeouts, observeLaunch = tickObserveLaunch, autoReview = tickAutoReview, liveHead = null, updateMs = UPDATE_REFRESH_MS, updateCheck = checkUpdate }) {
  const loops = new Map(), timers = [], nudgedMap = new Map(), over = new Set(), state = {}, held = {};
  let update = null, telling = Promise.resolve();
  const inTurn = (tell) => (telling = telling.then(tell, tell));
  const every = (name, ms, job) => {
    if (!(ms > 0)) return () => {};
    const loop = tracked(job);
    loops.set(name, loop);
    timers.push(setInterval(loop.run, ms));
    return loop.run;
  };
  every("chat", 3000, resting(file, (rest) => { chat.watch(readEvents(file)); rest(Infinity); }))();
  every("nudge", nudgeEveryMs, () => nudge({ file, env, exec, sys, chat, now: Date.now(), nudgedMap }));
  every("outbox", notifyFlushMs, () => outbox({ file, env, exec, state }));
  every("notices", notifyFlushMs, resting(file, (rest) => inTurn(() => notices({ file, env, exec, state, rest }))));
  every("exec", notifyFlushMs, resting(file, (rest) => reap({ file, env, sys, over, rest }), () => jobNames(file).join()));
  every("watchdog", notifyFlushMs, resting(file, (rest) => watchdog({ file, env, exec, now: Date.now(), rest })));
  every("queue", notifyFlushMs, resting(file, (rest) => inTurn(() => flush({ file, env, exec, now: Date.now(), held, rest }))));
  every("outline", outlineFlushMs, async () => ({ faults: ((await outlineFlush({ file, env, exec, now: Date.now() }))?.waiting ?? []).filter((w) => !w.repo).map((w) => w.reason) }));
  every("observe", observeMs, resting(file, (rest) => observeTick({ file, now: Date.now(), rest })));
  const seat = () => ({ file, repos: (repo) => checkoutOf({ file, repo, env, exec }), env, exec, now: Date.now() });
  const launch = resting(file, (rest) => observeLaunch({ ...seat(), liveHead, rest })), review = resting(file, (rest) => autoReview(seat(), rest), () => steadyStamp([configPath(env)]));
  every("observe_launch", observeMs, async () => {
    const ran = await Promise.allSettled([launch(), review()]);
    return { faults: ran.flatMap((r) => (r.status === "rejected" ? [String(r.reason?.message ?? r.reason)] : r.value?.faults ?? [])) };
  });
  every("update", updateMs, async () => { const r = await updateCheck({ file, env, now: Date.now() }); update = r ? updateNotice(r) : null; })();
  for (const t of timers) t.unref?.();
  return { update: () => update, health: () => Object.fromEntries([...loops].map(([name, loop]) => [name, loop.view()])), stop: () => { for (const t of timers) clearInterval(t); } };
}
