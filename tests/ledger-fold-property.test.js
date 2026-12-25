import { expect, test } from "bun:test";
import { recordEvents, writeTx } from "../cli/db.js";
import { KINDS, LEAD_ROLE, makeEvent } from "../cli/ledger.js";
import { foldThreads } from "../core/ledger.js";
import { rng } from "./histories.js";
import { memoryStore } from "./store-fixture.js";

const num = (k) => { const v = process.env[k]; if (!v) return null; const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(k + " must be a whole number from 1, got " + v); return n; };
const SEED0 = num("LOOMR_PROP_SEED") ?? 1, ROUNDS = num("LOOMR_PROP_ROUNDS"), DEFAULTS = SEED0 === 1 && ROUNDS === null, LIMIT_MS = 60_000 + (ROUNDS ?? 0) * 2000;
const dice = (seed) => { const r = rng(seed), int = (n) => Math.floor(r() * n), pick = (xs) => xs[int(xs.length)]; return { int, pick, chance: (p) => r() < p, weigh: (table) => { let at = r() * Object.values(table).reduce((a, b) => a + b); for (const [k, w] of Object.entries(table)) if ((at -= w) < 0) return k; return Object.keys(table)[0]; } }; };
class Broken extends Error { constructor(kind, detail) { super(kind + ": " + detail); this.kind = kind; } }
const hold = (ok, kind, detail) => { if (!ok) throw new Broken(kind, typeof detail === "string" ? detail : JSON.stringify(detail)); };
const same = (got, want, kind, at = null) => hold(Bun.deepEquals(got, want, true), kind, { at, got, want });
const outcome = async (play, ops, saw) => { try { await play(ops, saw); return null; } catch (e) { return { kind: e.kind ?? "threw", why: e.kind ? e.message : e.stack }; } };
async function shrink(ops, still) {
  for (let size = Math.ceil(ops.length / 2); size >= 1; ) {
    let cut = false;
    for (let i = 0; i < ops.length && ops.length > 1; ) { const less = ops.toSpliced(i, size); if (less.length && await still(less)) { ops = less; cut = true; } else i += size; }
    if (size > 1) size = Math.floor(size / 2); else if (!cut) break;
  }
  return ops;
}
async function sweep(name, { rounds, steps, draw, play, reaches }) {
  const reached = new Set(), saw = (what) => reached.add(what), history = (n) => { const d = dice(n); return Array.from({ length: steps }, () => draw(d)); };
  for (let n = SEED0; n < SEED0 + (ROUNDS ?? rounds); n++) {
    let said = await outcome(play, history(n), saw);
    if (!said) continue;
    const least = await shrink(history(n), async (ops) => { const r = await outcome(play, ops, () => {}); if (r?.kind !== said.kind) return false; said = r; return true; });
    throw new Error([name + ": seed " + n + " breaks " + said.why, "smallest history, " + least.length + " of " + steps + " operations:", ...least.map((op, i) => "  " + (i + 1) + ". " + JSON.stringify(op)),
      "rerun: LOOMR_PROP_SEED=" + n + " LOOMR_PROP_ROUNDS=1 bun test tests/ledger-fold-property.test.js -t " + JSON.stringify(name)].join("\n"));
  }
  if (DEFAULTS) expect(reaches.filter((what) => !reached.has(what))).toEqual([]);
}

const THREADS = ["A", "B", "C", "D", "E", "P", "Q"], LEADS = ["t1", "t2", "t30"], PATHS = ["src/a.js", "src/b.js", "docs/", "tests/", "core/x.js"];
const HEADS = ["abcdef0", "abcdef01", "abcdef0123", "abcdef0199", "1234567", "12345678ff", "9999999aa"];
const WEIGHTS = { intent: 5, dispatch: 4, progress: 2, evidence: 6, decision: 4, blocked: 5, reply: 5, verify: 7, observe_ok: 2, observe_drift: 2, handoff: 2, reparent: 2, withdraw: 1, supersede: 1, retire: 2 };
const PLACES = [{}, { worktree: "/w/a" }, { workspace: "readonly" }, { workspace: "direct", worktree: null, checkout: "/w/main" }, { workspace: "worktree", worktree: "/w/b" }];

const drawEvents = (d) => Array.from({ length: d.chance(0.2) ? 2 + d.int(2) : 1 }, () => {
  const { pick, chance, int } = d, kind = d.weigh(WEIGHTS), some = (xs) => Array.from({ length: 1 + int(3) }, () => pick(xs)), at = { thread: pick(THREADS), repo: chance(0.9) ? "x" : "y", late: chance(0.1) };
  const check = (more) => ({ cmd: "bun test", exit: chance(0.8) ? 0 : 1, head: pick(HEADS), summary: chance(0.3) ? "see https://x.y/z" + int(4) : null, ...more });
  const seen = { head: pick(HEADS), summary: "saw " + int(5) };
  const shape = {
    intent: () => ({ title: "T" + int(9), needs: chance(0.4) ? some(THREADS) : [], parent_thread: chance(0.5) ? pick(["P", "Q", "A"]) : null, ...(chance(0.4) && { owns: some(PATHS) }), ...(chance(0.3) && { setpoint: "holds " + int(3), observe_window_s: 60 + int(100) }) }),
    dispatch: () => ({ role: LEAD_ROLE, terminal: chance(0.8) ? pick(LEADS) : null, assignee: { worker: "w" + int(4), terminal: chance(0.8) ? pick(["t7", "t8", "block:2"]) : null, ...pick(PLACES) } }),
    evidence: () => ({ role: "worker", evidence: check({ head: chance(0.85) ? pick(HEADS) : null }) }),
    decision: () => ({ role: pick([LEAD_ROLE, "human"]), ...(chance(0.7) && { owns: some(PATHS) }) }),
    blocked: () => ({ role: pick(["worker", LEAD_ROLE, "worker", LEAD_ROLE, "system"]), blocked_kind: pick(["needs_input", "awaiting_approval", "awaiting_approval", "observe_timeout"]), ...(chance(0.4) && { blocked_head: pick(HEADS) }), ...(chance(0.6) && { options: [{ label: "Approve A", recommended: true }, { label: pick(["Hold", "Approve B"]), recommended: false }] }) }),
    reply: () => ({ role: pick(["human", "human", LEAD_ROLE, "worker"]), answers: chance(0.8), body: pick(["Approve", "Approve A", "no"]) }),
    verify: () => ({ thread: chance(0.6) ? at.thread : null, evidence: check(), ...(chance(0.2) && { setpoint: "verified holds" }) }),
    observe_ok: () => seen, observe_drift: () => ({ ...seen, ...(chance(0.4) && { dead_end: "dead " + int(4) }) }),
    handoff: () => ({ role: LEAD_ROLE, terminal: pick(LEADS) }),
    reparent: () => ({ parent_thread: chance(0.8) ? pick(["P", "Q", "A", "B"]) : null }),
    supersede: () => ({ successor: pick(THREADS) }),
    retire: () => ({ kind: "progress", role: "system", released: true }),
  }[kind]?.() ?? {};
  return { kind, role: "worker", body: kind, ...at, ...(chance(0.08) && { dead_ends: ["wall " + int(5)] }), ...shape };
});

function eventsOf(steps) {
  const asked = new Map();
  let n = 0;
  return steps.map((step) => step.map(({ late, answers, ...e }) => {
    const ask = answers && e.role === "human" ? asked.get(e.thread) : null;
    const event = makeEvent({ id: "e" + n, ts: new Date(1_700_000_000_000 + n++ * 1000 - (late ? 5000 : 0)).toISOString(), author: "a", ...e, ...(ask && { approval_of: ask.id, ...(ask.blocked_head && { approved_head: ask.blocked_head }) }) });
    if (e.kind === "blocked") asked.set(e.thread, event);
    return event;
  }));
}

const parsed = (db, sql) => db.query(sql).values().map(([text]) => JSON.parse(text));
function agrees(stored, whole, at) {
  same(stored.map((t) => t.thread), whole.map((t) => t.thread), "threads_differ", at);
  stored.forEach((t, i) => { for (const k of new Set([...Object.keys(t), ...Object.keys(whole[i])])) same(t[k], whole[i][k], "field_differs:" + k, at + " " + t.thread); });
}
const CLOSES = new Set(["reply", "decision", "dispatch", "withdraw", "supersede"]);
function nextCard(card, e, log, saw) {
  if (e.kind === "observe_drift") return foldThreads(log).find((t) => t.thread === e.thread).blocked_kind === "observe_breaker" ? null : card;
  if (e.role === "system") return card;
  if (e.kind === "blocked" && e.role === "worker" && card?.human) { saw("a Lead's card outlives a worker's blocked"); return card; }
  if (e.kind === "blocked") return e.blocked_kind === "awaiting_approval" ? { id: e.id, human: e.role !== "worker" } : null;
  if (!card || !CLOSES.has(e.kind)) return card;
  const ends = e.kind === "withdraw" || e.kind === "supersede", answered = e.role === "human" && e.kind !== "dispatch";
  if (card.human && !ends && !answered) { saw("a Lead's card outlives " + e.kind); return card; }
  if (!card.human && e.role === LEAD_ROLE && !ends) saw("a Lead's " + e.kind + " settles a worker's approval");
  return null;
}
function playFold(steps, saw) {
  const db = memoryStore(), log = [], owns = new Map(), cards = new Map();
  try {
    eventsOf(steps).forEach((batch, i) => {
      const was = new Map(parsed(db, "SELECT snapshot FROM threads").map((t) => [t.thread, t]));
      writeTx(db, () => recordEvents(db, batch));
      for (const e of batch) { log.push(e); if (e.thread && e.kind !== "verify") cards.set(e.thread, nextCard(cards.get(e.thread) ?? null, e, log, saw)); }
      const stored = parsed(db, "SELECT snapshot FROM threads ORDER BY rowid");
      agrees(stored, JSON.parse(JSON.stringify(foldThreads(log))), "after step " + (i + 1));
      for (const e of batch) {
        saw(e.released ? "retire" : e.kind);
        if (e.kind === "intent") owns.set(e.thread, e.owns ?? null);
        else if (e.kind === "decision" && e.owns) {
          const had = owns.get(e.thread) ?? [], all = [...had, ...e.owns], union = all.filter((p, at) => all.indexOf(p) === at);
          if (had.length && e.owns.some((p) => !had.includes(p))) saw("decision widens owns");
          if (union.length < all.length) saw("decision repeats a path");
          owns.set(e.thread, union);
        } else if (e.thread && !owns.has(e.thread) && e.kind !== "verify") owns.set(e.thread, null);
      }
      const reposted = new Set(batch.filter((e) => e.kind === "intent").map((e) => e.thread));
      for (const t of stored) {
        same(t.owns, owns.get(t.thread), "owns_not_the_union", "after step " + (i + 1) + " " + t.thread);
        const lost = reposted.has(t.thread) ? [] : (was.get(t.thread)?.owns ?? []).filter((p) => !t.owns?.includes(p));
        hold(!lost.length, "owns_shrank", { thread: t.thread, lost });
        const card = cards.get(t.thread) ?? null, asks = t.blocked_kind === "awaiting_approval" ? t.blocked_event_id : null, cleared = card && !card.human && t.verified && asks === null;
        if (!cleared) same(asks, card?.id ?? null, card?.human ? "human_card_closed_by_no_human" : "approval_out_of_step", "after step " + (i + 1) + " " + t.thread);
        if (cleared) saw("a verify clears a worker's approval");
        if (card?.human && t.verified) saw("a Lead's card outlives a verify");
        saw(t.status.split(":")[0]);
        if (t.approval) saw("approved");
        if (t.verified && !t.evidence_head) saw("verified by its children");
      }
      if (batch.length > 1) saw("several events in one write");
    });
  } finally { db.close(); }
}

const FOLD = "the fold SQLite keeps after each write is the whole fold of the log, a decision only adds to OWNS, and only a human or the thread's end closes a Lead's approval card";
test(FOLD, () => sweep(FOLD, { rounds: 100, steps: 30, draw: drawEvents, play: playFold, reaches: [...KINDS, "retire", "decision widens owns", "decision repeats a path", "several events in one write", "approved", "a Lead's card outlives a verify", "a Lead's card outlives a worker's blocked", "a Lead's card outlives decision", "a Lead's card outlives reply", "a Lead's card outlives dispatch", "a Lead's decision settles a worker's approval", "a Lead's reply settles a worker's approval", "a verify clears a worker's approval", "verified by its children", "OPEN", "STALE", "BLOCKED", "OBSERVING", "VERIFIED", "WITHDRAWN", "SUPERSEDED"] }), LIMIT_MS);
