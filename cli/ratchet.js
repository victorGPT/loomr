// Auto-ratchet, the git side: the fix history and the changed files evaluateRatchet (core/ratchet.js) weighs, read through an
// injected exec. Best effort: any failure reads as no history.
import { DAY_MS, WINDOW_DAYS, evaluateRatchet, isFix } from "../core/ratchet.js";

const lines = (s) => String(s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

// Fix commits (subject fix|hotfix|revert, no merges) in dir over the window: [{ref, ts, subject, files}].
export async function fixHistory(dir, { exec, now = Date.now(), windowDays = WINDOW_DAYS } = {}) {
  const since = new Date(now - windowDays * DAY_MS).toISOString();
  const r = await Promise.resolve().then(() => exec(["git", "-C", dir, "-c", "core.quotepath=false", "log", "--no-merges", "--since=" + since, "--format=%x1e%H%x1f%cI%x1f%s", "--name-only"])).catch(() => null);
  if (r?.code !== 0) return [];
  return String(r.stdout).split("\x1e").slice(1).flatMap((chunk) => {
    const [meta, ...rest] = chunk.split("\n"), [ref, ts, subject] = meta.split("\x1f");
    return isFix(subject) ? [{ ref, ts, subject, files: lines(rest.join("\n")) }] : [];
  });
}

// The paths one commit changed against its first parent (a merge: everything it brought in).
export async function filesOf(dir, head, { exec } = {}) {
  const r = await Promise.resolve().then(() => exec(["git", "-C", dir, "-c", "core.quotepath=false", "diff-tree", "-r", "-m", "--first-parent", "--root", "--no-commit-id", "--name-only", head])).catch(() => null);
  return r?.code === 0 ? [...new Set(lines(r.stdout))] : [];
}

// Everything evaluateRatchet needs for one thread, from the feed and, when dir is set, from git in dir.
export async function inspectRatchet({ thread, snapshots = [], events = [], dir = null, files = null, exec, now = Date.now(), windowDays = WINDOW_DAYS }) {
  let fileHistory = [], changedFiles = files ?? [], allThreads = snapshots;
  if (dir) {
    const since = now - windowDays * DAY_MS;
    const fixThreads = snapshots.filter((t) => t.repo === thread.repo && isFix(t.title) && t.evidence_head && Date.parse(t.updated) >= since);
    const [history, own, ...theirs] = await Promise.all([
      fixHistory(dir, { exec, now, windowDays }),
      files === null && thread.evidence_head ? filesOf(dir, thread.evidence_head, { exec }) : Promise.resolve(changedFiles),
      ...fixThreads.map((t) => filesOf(dir, t.evidence_head, { exec })),
    ]);
    fileHistory = history; changedFiles = own;
    const byId = new Map(fixThreads.map((t, i) => [t.thread, theirs[i]]));
    allThreads = snapshots.map((t) => (byId.has(t.thread) ? { ...t, files: byId.get(t.thread) } : t));
  }
  return { ...evaluateRatchet({ thread, allThreads, changedFiles, fileHistory, now, windowDays, events }), changedFiles };
}
