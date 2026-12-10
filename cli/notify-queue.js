// Interrupt-free delivery: an evidence notice for an orchestrator that is mid-turn (hc status "working") waits in a
// queue beside the feed log; serve flushes it once that terminal goes idle (or the oldest item waited maxWaitMs),
// merged into one line per terminal and deduplicated by thread. A terminal that is gone drops its queue, and so does a
// notice whose thread has settled (verified, withdrawn or superseded) by flush time: it would only wake the orchestrator.
import { appendFileSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeRuntime } from "./runtime.js";

export const queuePath = (file) => join(dirname(file), "notify-queue.jsonl");
export const pidPath = (file) => join(dirname(file), "serve.pid");

const readLines = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const appendItems = (p, items) => items.length && appendFileSync(p, items.map((i) => JSON.stringify(i) + "\n").join(""));

export function serveAlive(file) {
  try { const pid = Number.parseInt(readFileSync(pidPath(file), "utf8"), 10); if (!(pid > 0)) return false; process.kill(pid, 0); return true; }
  catch (e) { return e?.code === "EPERM"; }
}
export const writeServePid = (file) => writeFileSync(pidPath(file), String(process.pid));
export function clearServePid(file) {
  try { if (readFileSync(pidPath(file), "utf8").trim() === String(process.pid)) unlinkSync(pidPath(file)); } catch {}
}

// One O_APPEND write of one line: concurrent writers never interleave.
export const enqueueNotification = (file, { to, runtime, thread, summary, msg, ts = new Date().toISOString() }) =>
  appendItems(queuePath(file), [{ to, runtime, thread, summary, msg, ts }]);

export function formatMergedNotification(items) {
  const by = new Map();
  for (const i of items) by.set(i.thread, { summary: i.summary, n: (by.get(i.thread)?.n ?? 0) + 1 });
  const part = ([t, { summary, n }]) => `${t} (${summary})${n > 1 ? " ×" + n : ""}`;
  const all = [...by];
  if (all.length === 1) { const [t, { summary, n }] = all[0]; return `<loomr> ${t} evidence ready (${summary})${n > 1 ? " ×" + n : ""} · loomr show ${t}`; }
  return `<loomr> ${all.length} threads evidence ready: ${all.map(part).join(" · ")} · loomr show <T>`;
}

// Threads that are verified or retired in the feed log. feed.js imports this module, so feed.js is loaded lazily here
// (no import cycle at module load). Fails open: a missing or unreadable log settles nothing.
export async function settledThreads(file) {
  try {
    if (!existsSync(file)) return new Set();
    const { readEvents, foldThreads } = await import("./feed.js");
    return new Set(foldThreads(await readEvents(file)).filter((t) => t.verified || t.retired).map((t) => t.thread));
  } catch { return new Set(); }
}

export async function flushNotifyQueue({ file, env = process.env, exec, now = Date.now(), maxWaitMs = 5 * 60 * 1000 } = {}) {
  const q = queuePath(file), claim = q + "." + process.pid + ".flushing";
  if (!existsSync(q)) return { sent: 0, dropped: 0, pending: 0 };
  try { renameSync(q, claim); } catch { return { sent: 0, dropped: 0, pending: 0 }; } // claim the batch; new appends start a fresh file
  const items = readLines(claim), groups = new Map(), lives = new Map(), keep = [];
  let sent = 0, dropped = 0;
  const settled = items.length ? await settledThreads(file) : new Set();
  for (const i of items) {
    if (settled.has(i.thread)) { dropped++; continue; }
    const k = i.runtime + "\0" + i.to;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  for (const group of groups.values()) {
    const { to, runtime } = group[0];
    try {
      const rt = makeRuntime(runtime, { env, exec });
      if (!lives.has(runtime)) lives.set(runtime, await rt.liveStatus());
      const live = lives.get(runtime);
      if (!live.has(to)) { dropped += group.length; continue; }
      const oldest = Math.min(...group.map((i) => Date.parse(i.ts) || now));
      if (live.get(to) === "working" && now - oldest < maxWaitMs) { keep.push(...group); continue; }
      if ((await rt.send(to, formatMergedNotification(group))).ok) sent += group.length; else keep.push(...group);
    } catch { keep.push(...group); }
  }
  // An append that opened the old path just before the rename landed in the claim file after we read it: keep it too.
  const late = readLines(claim).slice(items.length);
  try { unlinkSync(claim); } catch {}
  appendItems(q, [...keep, ...late]);
  return { sent, dropped, pending: keep.length + late.length };
}
