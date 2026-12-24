import { basename } from "node:path";
import { feedSeq, look, readEvents, readThreads, relTime } from "./ledger.js";
import { clip } from "../core/view.js";
import { drainOutboxes, liveTerminals, noticeOutboxPosts, reapExecs, showStatus, tickAutoReview, tickObserveLaunch, tickObserveTimeouts } from "./commands.js";
import { makeRuntime, noAnswer, spawnExec } from "./runtime.js";
import { flushNotifyQueue, tickWorkerWatchdog } from "./notify-queue.js";
import { guardedTerminals } from "./registry.js";
import { bare, checkoutOf, hcTerminals, mapTerminals, terminalRepos } from "./terminals.js";
import { flushOutlineQueue, OUTLINE_FLUSH_MS } from "./outline.js";
import { checkUpdate } from "./update.js";
import { updateNotice } from "../core/version.js";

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

export async function nudgeIdle({ file, env = process.env, exec = spawnExec, sys, chat = null, now = Date.now(), minIdleMs = DAY_MS, nudgedMap = new Map() } = {}) {
  const snaps = readThreads(file), seen = await liveTerminals(snaps, { file, env, exec, sys });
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
export async function noticePosts({ file, env, exec, state }) {
  if (state.seen === undefined) return { said: [], faults: [] };
  const { seq, fresh } = look(file, (feed) => ({ seq: feed.seq(), fresh: feed.since(state.seen) }));
  const posted = [...(state.owed ?? []), ...fresh.filter((e) => e.role === "worker" && String(e.idempotency_key ?? "").startsWith("outbox:"))];
  state.seen = seq; state.owed = posted;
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

export function startLoops({ file, env = process.env, exec, sys, chat, nudgeEveryMs = NUDGE_EVERY_MS, nudge = nudgeIdle, notifyFlushMs = NOTIFY_FLUSH_MS, outbox = postOutboxes, notices = noticePosts, reap = reapExecs, watchdog = tickWorkerWatchdog, flush = flushNotifyQueue,
  outlineFlushMs = OUTLINE_FLUSH_MS, outlineFlush = flushOutlineQueue, observeMs = OBSERVE_TICK_MS, observeTick = tickObserveTimeouts, observeLaunch = tickObserveLaunch, autoReview = tickAutoReview, liveHead = null, updateMs = UPDATE_REFRESH_MS, updateCheck = checkUpdate }) {
  const loops = new Map(), timers = [], nudgedMap = new Map(), over = new Set(), state = {};
  let update = null, telling = Promise.resolve();
  const inTurn = (tell) => (telling = telling.then(tell, tell));
  const every = (name, ms, job) => {
    if (!(ms > 0)) return () => {};
    const loop = tracked(job);
    loops.set(name, loop);
    timers.push(setInterval(loop.run, ms));
    return loop.run;
  };
  every("chat", 3000, () => chat.watch(readEvents(file)))();
  every("nudge", nudgeEveryMs, () => nudge({ file, env, exec, sys, chat, now: Date.now(), nudgedMap }));
  every("outbox", notifyFlushMs, () => outbox({ file, env, exec, state }));
  every("notices", notifyFlushMs, () => inTurn(() => notices({ file, env, exec, state })));
  every("exec", notifyFlushMs, () => reap({ file, env, sys, over }));
  every("watchdog", notifyFlushMs, () => watchdog({ file, env, exec, now: Date.now() }));
  every("queue", notifyFlushMs, () => inTurn(() => flush({ file, env, exec, now: Date.now() })));
  every("outline", outlineFlushMs, async () => ({ faults: ((await outlineFlush({ file, env, exec, now: Date.now() }))?.waiting ?? []).filter((w) => !w.repo).map((w) => w.reason) }));
  every("observe", observeMs, () => observeTick({ file, now: Date.now() }));
  every("observe_launch", observeMs, async () => {
    const at = { file, repos: (repo) => checkoutOf({ file, repo, env, exec }), env, exec, now: Date.now() };
    const ran = await Promise.allSettled([observeLaunch({ ...at, liveHead }), autoReview(at)]);
    return { faults: ran.flatMap((r) => (r.status === "rejected" ? [String(r.reason?.message ?? r.reason)] : r.value?.faults ?? [])) };
  });
  every("update", updateMs, async () => { const r = await updateCheck({ file, env, now: Date.now() }); update = r ? updateNotice(r) : null; })();
  for (const t of timers) t.unref?.();
  return { update: () => update, health: () => Object.fromEntries([...loops].map(([name, loop]) => [name, loop.view()])), stop: () => { for (const t of timers) clearInterval(t); } };
}
