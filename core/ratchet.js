import { CRITICAL } from "./contract.js";

export const WINDOW_DAYS = 14, MIN_FIXES = 3, MIN_REJECTIONS = 2;
export const DAY_MS = 864e5;
const LEAD_ROLE = "orchestrator";
const IGNORED = [/(^|\/)tests?\//, /\.test\.[cm]?[jt]sx?$/, /^web\/smoke(\.js$|\/)/, /^web\/dist\//, /\.md$/i, /^docs\//, /(^|\/)preview\.png$/];
const FIX = /^(fix|hotfix|revert)\b/i, FIX_THREAD = /\b(fix|hotfix|revert|bug)\b|\u4fee\u590d?/i;

export const isProduction = (f) => !IGNORED.some((re) => re.test(f));
export const isFix = (subject) => FIX.test(String(subject ?? "").trim());
export const isFixThread = (title) => isFix(title) || FIX_THREAD.test(String(title ?? ""));
const samePrefix = (a, b) => Boolean(a && b) && Math.min(a.length, b.length) >= 7 && (a.startsWith(b) || b.startsWith(a));
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

export function struggleOf(thread, events = []) {
  const deadEnds = (thread?.dead_ends ?? []).map((d) => (typeof d === "string" ? d : d.text)).filter(Boolean);
  let rejections = 0, delivered = false;
  for (const e of events) {
    if (e.thread !== thread?.thread) continue;
    if (e.kind === "evidence" && e.role === "worker") delivered = true;
    else if (e.kind === "decision" && e.role === LEAD_ROLE && delivered) { rejections++; delivered = false; }
  }
  return { deadEnds, rejections };
}

export function hotFilesOf({ thread, allThreads = [], changedFiles = [], fileHistory = [], now, windowDays = WINDOW_DAYS }) {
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
    `3. Ship: a test-only change that touches no critical file rides the standard gate and ships on its own. A change that touches a critical file (${CRITICAL.join(", ")}) ships only once a human approved that very commit on the web page: verify it, file the card that harness.sh ship prints, and ship again after the answer.`,
  ].join("\n");
}

export function evaluateRatchet({ thread, allThreads = [], changedFiles = [], fileHistory = [], now, windowDays = WINDOW_DAYS, events = [] }) {
  const { deadEnds, rejections } = struggleOf(thread, events), reasons = [];
  if (reworkTrippedEver(events, thread?.thread)) reasons.push(`rework breaker tripped (>=${REWORK_LIMIT} rounds)`);
  if (deadEnds.length) reasons.push(plural(deadEnds.length, "dead end"));
  if (rejections >= MIN_REJECTIONS) reasons.push(plural(rejections, "lead rejection"));
  const hot = isFixThread(thread?.title) ? hotFilesOf({ thread, allThreads, changedFiles, fileHistory, now, windowDays }) : [];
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

export const REWORK_LIMIT = 3, RETHINK_MIN = 20;
const REWORK_KINDS = new Set(["reply", "decision", "dispatch"]);

function foldRework(events, threadId) {
  let rounds = 0, state = "IDLE", repo = null, head = null, peak = 0;
  const reset = () => { rounds = 0; state = "IDLE"; };
  for (const e of events) {
    if (e.kind === "verify") {
      if ((e.thread ?? threadId) === threadId && e.evidence?.exit === 0 && repo !== null && e.repo === repo && samePrefix(e.evidence.head, head)) reset();
      continue;
    }
    if (e.thread !== threadId) continue;
    repo ??= e.repo;
    if (e.rethink || (e.role === "human" && (e.kind === "reply" || e.kind === "decision"))) reset();
    else if (e.kind === "evidence" && e.role === "worker") { state = "SUBMITTED"; head = e.evidence?.head || head; }
    else if (state === "SUBMITTED" && e.role === LEAD_ROLE && REWORK_KINDS.has(e.kind)) { rounds++; state = "IDLE"; if (rounds > peak) peak = rounds; }
  }
  return { rounds, state, peak };
}
export function reworkRoundsOf(events = [], threadId) {
  const { rounds, state } = foldRework(events, threadId);
  return { rounds, state, tripped: rounds >= REWORK_LIMIT };
}
export const reworkTrippedEver = (events = [], threadId) => foldRework(events, threadId).peak >= REWORK_LIMIT;

export const breakerRefusal = (id, rounds) => `rework circuit breaker tripped on ${id} (${rounds} rounds of evidence -> rework without human ruling). ` +
  `Stop patching symptoms: file a blocked card for the human (loomr reply ${id} --kind blocked --blocked-kind awaiting_approval --role lead ...), ` +
  `withdraw/supersede the thread, or pass --rethink "<architectural root cause and new approach (>=${RETHINK_MIN} chars)>" to reset the breaker.`;

export const ratchetNotice = (id, r) => `ratchet: 2-strike triggered (${r.reasons.join("; ")}) — run: loomr ratchet ${id}`;
