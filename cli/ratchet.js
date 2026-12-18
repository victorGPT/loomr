// Auto-ratchet: a deterministic 2-strike detector. A thread that struggled, or a file that keeps getting fixed, is a
// pitfall the repo has not locked yet. The verdict carries a minimal worker brief that turns it into an executable check.
//   strike 1, single thread: a recorded dead end, or 2+ distinct evidence heads, or 2+ lead rejections (a lead decision
//             that answers delivered evidence)
//   strike 2, cross thread:  3+ fix commits or fix threads in the repo touched the same production file within the window
// Pure but for fixHistory and filesOf, which read git through an injected exec.

// cli/policy.js's critical set, named in the brief. Not imported: policy.js has a top-level await, which the --bytecode
// binary cannot bundle. tests/ratchet.test.js holds the two lists equal.
export const CRITICAL = ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"];
export const WINDOW_DAYS = 14, MIN_FIXES = 3, MIN_HEADS = 2, MIN_REJECTIONS = 2;
const DAY_MS = 864e5, LEAD_ROLE = "orchestrator";
// Not production code: tests, the smoke driver (its timing flakes must never ratchet), the built page, prose, the preview.
const IGNORED = [/(^|\/)tests?\//, /\.test\.[cm]?[jt]sx?$/, /^web\/smoke\.js$/, /^web\/dist\//, /\.md$/i, /^docs\//, /(^|\/)preview\.png$/];
const FIX = /^(fix|hotfix|revert)\b/i;

export const isProduction = (f) => !IGNORED.some((re) => re.test(f));
export const isFix = (subject) => FIX.test(String(subject ?? "").trim());
const samePrefix = (a, b) => Boolean(a && b) && Math.min(a.length, b.length) >= 7 && (a.startsWith(b) || b.startsWith(a));
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

// Strike 1 facts from the feed events (any thread; only thread.thread's count).
export function struggleOf(thread, events = []) {
  const deadEnds = (thread?.dead_ends ?? []).map((d) => (typeof d === "string" ? d : d.text)).filter(Boolean);
  const heads = [];
  let rejections = 0, delivered = false;
  for (const e of events) {
    if (e.thread !== thread?.thread) continue;
    if (e.kind === "evidence" && e.role === "worker") {
      delivered = true;
      const h = e.evidence?.head;
      if (h && !heads.some((x) => samePrefix(x, h) || x === h)) heads.push(h);
    } else if (e.kind === "decision" && e.role === LEAD_ROLE && delivered) { rejections++; delivered = false; }
  }
  return { deadEnds, heads, rejections };
}

// Strike 2: fix records {ref, ts, files} from git (fileHistory) and from fix threads in the same repo that carry files.
// A thread whose evidence head is a commit already in fileHistory counts once. Only the thread's own changed files can be
// hot: a repo-wide hotspot the thread never touched is not its pitfall, so no changedFiles means no strike 2.
export function hotFilesOf({ thread, allThreads = [], changedFiles = [], fileHistory = [], now = Date.now(), windowDays = WINDOW_DAYS }) {
  const since = now - windowDays * DAY_MS, inWindow = (ts) => { const t = Date.parse(ts); return Number.isFinite(t) && t >= since && t <= now; };
  const records = fileHistory.filter((r) => r && inWindow(r.ts) && Array.isArray(r.files)).map((r) => ({ ref: String(r.ref ?? ""), files: r.files }));
  for (const t of allThreads) {
    if (!t || t.repo !== thread?.repo || !isFix(t.title) || !Array.isArray(t.files) || !inWindow(t.updated ?? t.created)) continue;
    if (t.evidence_head && records.some((r) => samePrefix(r.ref, t.evidence_head))) continue;
    records.push({ ref: "thread:" + t.thread, files: t.files });
  }
  const focus = new Set(changedFiles.filter(isProduction)), touched = new Map();
  for (const r of records) {
    for (const f of new Set(r.files)) {
      if (!focus.has(f)) continue;
      touched.set(f, (touched.get(f) ?? 0) + 1);
    }
  }
  return [...touched].filter(([, n]) => n >= MIN_FIXES).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function ratchetBrief({ thread, reasons, deadEnds, hotFiles }) {
  const id = thread?.thread ?? "?";
  return [
    `Ratchet ${id}${thread?.title ? " (" + thread.title + ")" : ""}: lock this pitfall into an executable check so it cannot come back.`,
    "Why: " + reasons.join("; ") + ".",
    ...(deadEnds.length ? ["Dead ends (the failed paths to guard against):", ...deadEnds.slice(-5).map((d) => "- " + d)] : []),
    ...(hotFiles.length ? ["Hot files (fixed again and again): " + hotFiles.join(", ")] : []),
    "Rules:",
    "1. Add an executable regression test or lint check ONLY. Never add prose warnings to AGENTS.md, AGENT.md or SKILL.md.",
    "2. Prove red-before-green: run it against the broken behavior (the old commit, or the fix reverted) and show it fails, then show it passes on the current HEAD. Post both runs as evidence.",
    `3. Ship: a test-only change rides the standard gate and ships on its own. A change that touches a critical file (${CRITICAL.join(", ")}) is halted by the critical gate until a human passes --ack-critical.`,
  ].join("\n");
}

// {trigger, reasons, deadEnds, hotFiles, brief}. events: the feed events, for the thread's evidence heads and decisions.
export function evaluateRatchet({ thread, allThreads = [], changedFiles = [], fileHistory = [], now = Date.now(), windowDays = WINDOW_DAYS, events = [] } = {}) {
  const { deadEnds, heads, rejections } = struggleOf(thread, events), reasons = [];
  if (deadEnds.length) reasons.push(plural(deadEnds.length, "dead end"));
  if (heads.length >= MIN_HEADS) reasons.push(plural(heads.length, "distinct evidence head"));
  if (rejections >= MIN_REJECTIONS) reasons.push(plural(rejections, "lead rejection"));
  const hot = hotFilesOf({ thread, allThreads, changedFiles, fileHistory, now, windowDays });
  for (const [f, n] of hot) reasons.push(`${f} fixed ${n} times in ${windowDays}d`);
  const hotFiles = hot.map(([f]) => f), trigger = reasons.length > 0;
  return { trigger, reasons, deadEnds, hotFiles, brief: trigger ? ratchetBrief({ thread, reasons, deadEnds, hotFiles }) : null };
}

export function formatRatchet(id, r) {
  return [
    `ratchet ${id}: ${r.trigger ? "2-strike triggered" : "clean, no strike"}`,
    ...r.reasons.map((x) => "reason " + x),
    ...r.deadEnds.map((x) => "dead end " + x),
    ...r.hotFiles.map((x) => "hot file " + x),
    ...(r.changedFiles?.length ? ["changed " + r.changedFiles.join(", ")] : []),
    ...(r.brief ? ["", "brief:", r.brief] : []),
  ].join("\n") + "\n";
}

export const ratchetNotice = (id, r) => `ratchet: 2-strike triggered (${r.reasons.join("; ")}) — run: loomr ratchet ${id}`;

// --- git, best effort: any failure reads as no history -----------------------------------------------------------------
const lines = (s) => String(s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

// Fix commits (subject fix|hotfix|revert, no merges) in dir over the window: [{ref, ts, subject, files}].
export async function fixHistory(dir, { exec, now = Date.now(), windowDays = WINDOW_DAYS } = {}) {
  const since = new Date(now - windowDays * DAY_MS).toISOString();
  const r = await Promise.resolve().then(() => exec(["git", "-C", dir, "log", "--no-merges", "--since=" + since, "--format=%x1e%H%x1f%cI%x1f%s", "--name-only"])).catch(() => null);
  if (r?.code !== 0) return [];
  return String(r.stdout).split("\x1e").slice(1).flatMap((chunk) => {
    const [meta, ...rest] = chunk.split("\n"), [ref, ts, subject] = meta.split("\x1f");
    return isFix(subject) ? [{ ref, ts, subject, files: lines(rest.join("\n")) }] : [];
  });
}

// The paths one commit changed against its first parent (a merge: everything it brought in).
export async function filesOf(dir, head, { exec } = {}) {
  const r = await Promise.resolve().then(() => exec(["git", "-C", dir, "diff-tree", "-r", "-m", "--first-parent", "--root", "--no-commit-id", "--name-only", head])).catch(() => null);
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
