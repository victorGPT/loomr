export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const THREADS = ["A", "B", "C", "D", "E", "F", "G", "H"], EPICS = ["P", "Q", "R"];
const HEADS = ["abcdef0", "abcdef01", "abcdef0123", "abcdef0199", "1234567", "12345678ff", "9999999aa", "abc"];
const EPIC_KINDS = ["intent", "intent", "reparent", "reply", "progress", "progress", "withdraw"];
const WORK_KINDS = ["intent", "intent", "dispatch", "progress", "evidence", "evidence", "evidence", "verify", "verify", "verify", "blocked", "reply", "reply", "decision", "withdraw", "supersede", "reparent", "proof", "observe_ok", "observe_drift", "attempt_fail"];

export function history(seed, n) {
  const r = rng(seed), pick = (list) => list[Math.floor(r() * list.length)], maybe = (p) => r() < p, asked = [];
  const check = (o = {}) => ({ cmd: maybe(0.5) ? "bun test" : null, exit: maybe(0.8) ? 0 : 1, head: maybe(0.85) ? pick(HEADS) : null, summary: maybe(0.3) ? "see https://x.y/z" + Math.floor(r() * 4) : null, ...o });
  const SHAPE = {
    intent: (i) => ({ title: "T" + i, parent_thread: maybe(0.6) ? pick([...EPICS, ...THREADS.slice(0, 3)]) : null, needs: maybe(0.4) ? [pick(THREADS), pick(THREADS)] : [], ...(maybe(0.3) && { setpoint: "sp" + i }), ...(maybe(0.2) && { observe_window_s: 100 }), ...(maybe(0.2) && { owns: ["f" + i] }), ...(maybe(0.2) && { tier: "L1" }) }),
    dispatch: (i) => ({ assignee: { worker: "w" + i, terminal: maybe(0.7) ? pick(["t1", "block:2"]) : null, ...(maybe(0.4) && { worktree: "/w" + i }) }, ...(maybe(0.5) && { attempt: "at" + Math.floor(r() * 4) }) }),
    evidence: () => ({ evidence: check() }),
    verify: (i) => ({ evidence: check({ cmd: "check", head: pick(HEADS) }), role: pick(["system", "worker"]), ...(maybe(0.4) && { thread: null }), ...(maybe(0.2) && { setpoint: "vsp" + i }) }),
    blocked: () => ({ blocked_kind: pick(["needs_input", "awaiting_approval", "observe_timeout"]), ...(maybe(0.4) && { blocked_head: pick(HEADS) }), ...(maybe(0.2) && { role: "system" }), ...(maybe(0.3) && { options: [{ label: "a", recommended: true }] }) }),
    reply: () => { const q = maybe(0.6) ? asked.at(-1) : null; return q ? { role: "human", approval_of: q.id, ...(q.blocked_head && { approved_head: q.blocked_head }), ...(maybe(0.2) && { body: "no" }) } : {}; },
    supersede: () => ({ successor: pick(THREADS) }),
    reparent: () => ({ parent_thread: maybe(0.8) ? pick([...EPICS, ...THREADS.slice(0, 4)]) : null }),
    proof: (i) => ({ role: "system", attempt: "at" + Math.floor(r() * 4), proof: { branch: "b", head: pick(HEADS), ...(maybe(0.5) && { changedFiles: ["c" + i, "d"] }) }, ...(maybe(0.6) && { evidence: check() }) }),
    observe_ok: (i) => ({ head: pick(HEADS), summary: "s" + i }),
    observe_drift: (i) => ({ head: pick(HEADS), summary: "s" + i, ...(maybe(0.3) && { dead_end: "de" + (i % 5) }) }),
    attempt_fail: () => ({ role: "system" }),
  };
  return Array.from({ length: n }, (_, i) => {
    const epic = maybe(0.25), kind = pick(epic ? EPIC_KINDS : WORK_KINDS), ts = new Date(1700000000000 + i * 1000 - (maybe(0.1) ? 5000 : 0)).toISOString();
    const event = { id: "e" + seed + "_" + i, ts, thread: pick(epic ? EPICS : THREADS), parent_thread: null, needs: [], repo: maybe(0.85) ? "x" : "y", author: "a" + Math.floor(r() * 3), role: pick(["orchestrator", "worker", "human", "worker"]), terminal: maybe(0.3) ? "t9" : null, kind,
      blocked_kind: null, idempotency_key: null, title: null, body: "b" + i, body_ref: null, evidence: null, assignee: null, successor: null, options: null, ...SHAPE[kind]?.(i), ...(maybe(0.08) && { dead_ends: ["dd" + (i % 7)] }) };
    if (kind === "blocked") asked.push(event);
    return event;
  });
}
