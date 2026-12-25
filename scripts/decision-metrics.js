// bun scripts/decision-metrics.js [--days 7] [--repo <r>] [--file <db>] [--json]: how many human decisions one verified thread costs.
// Read-only: a read-only SQLite handle on the events table, never openDb, which migrates a store of an older fold. The whole log
// is folded, then only what happened inside the window counts.
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULT_FILE } from "../cli/ledger.js";
import { DISMISS_TEXT } from "../cli/serve.js";
import { advance, awaitsObservation, foldThreads, memoryStore } from "../core/ledger.js";

const DAY_MS = 86_400_000, HUMAN_KINDS = new Set(["reply", "decision"]);
const GUARDRAIL = /\b(guardrails?|sandbox(ed)?|seatbelt|permission denied|operation not permitted|EPERM|EACCES)\b|沙箱|护栏|权限(不足|拦截|被拒)/i;
const OBSERVE = /\b(observ(e|ed|ation)|time[- ]?outs?|timed out)\b|超时|观察/i;
export const CARD_CLASSES = ["approval", "guardrail_or_sandbox", "observe_or_timeout", "other"];
export function classify(kind, reason) {
  if (kind.startsWith("observe_")) return "observe_or_timeout";
  if (GUARDRAIL.test(reason ?? "")) return "guardrail_or_sandbox";
  if (kind === "awaiting_approval") return "approval";
  return OBSERVE.test(reason ?? "") ? "observe_or_timeout" : "other";
}

const round2 = (n) => Math.round(n * 100) / 100;
function median(sorted) {
  const mid = sorted.length >> 1;
  return !sorted.length ? null : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// One card is one question that stood in the human's Inbox: it opens when a thread starts to ask it and closes when the
// thread stops (an answer, a verify, a retire or a newer question). A worker's question is its Lead's to settle, so it counts
// only when a human settled it, as they did while the Inbox still showed those.
export function inboxCards(events) {
  const store = memoryStore(), open = new Map(), cards = [];
  events.forEach((event, i) => {
    for (const { thread, after: t } of advance(store, [{ event, seq: i + 1 }])) {
      const asks = !t.retired && t.blocked_kind ? t.blocked_event_id : null, card = open.get(thread);
      if (card?.id === asks) continue;
      if (card) { card.closed = event.ts; card.human ||= event.role === "human"; open.delete(thread); }
      if (!asks) continue;
      const next = { id: asks, thread, repo: t.repo, class: classify(t.blocked_kind, t.blocked_reason), opened: t.blocked_at, closed: null, human: t.blocked_role !== "worker" };
      cards.push(next); open.set(thread, next);
    }
  });
  return cards.filter((c) => c.human);
}

export function readEventsOnly(file) {
  const db = new Database(file, { readonly: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    return db.query("SELECT payload FROM events ORDER BY seq").all().map((r) => JSON.parse(r.payload));
  } finally { db.close(); }
}

export const BASIS = "a card counts by when it opened; a verified thread by its own passing verify, not one still observing or closed through its children";
export function decisionMetrics(events, { days = 7, repo = null, now = Date.now() } = {}) {
  const since = now - days * DAY_MS, inside = (ts) => { const at = Date.parse(ts ?? ""); return at >= since && at <= now; }, here = (x) => repo === null || x.repo === repo;
  const past = events.filter((e) => Date.parse(e.ts) <= now);
  const verified = foldThreads(past).filter((t) => here(t) && t.verified && !awaitsObservation(t) && t.evidence_head && inside(t.verified_at)).length;
  const human = past.filter((e) => here(e) && e.role === "human" && HUMAN_KINDS.has(e.kind) && inside(e.ts));
  const cards = inboxCards(past).filter((c) => here(c) && inside(c.opened));
  const waits = cards.map((c) => Math.max(0, (c.closed ? Date.parse(c.closed) : now) - Date.parse(c.opened))).sort((a, b) => a - b), mid = median(waits);
  return {
    window: { days, since: new Date(since).toISOString(), until: new Date(now).toISOString() }, repo, basis: BASIS,
    verified_threads: verified,
    human_events: human.length,
    human_approvals: human.filter((e) => e.approval_of).length,
    human_dismissals: human.filter((e) => e.kind === "decision" && e.body === DISMISS_TEXT).length,
    decisions_per_verified: verified ? round2(human.length / verified) : null,
    inbox_cards: { total: cards.length, open: cards.filter((c) => !c.closed).length, by_class: Object.fromEntries(CARD_CLASSES.map((k) => [k, cards.filter((c) => c.class === k).length])) },
    median_wait_s: mid === null ? null : Math.round(mid / 1000),
    total_wait_h: round2(waits.reduce((sum, ms) => sum + ms, 0) / 3_600_000),
  };
}

export function format(m) {
  const { total, open, by_class: by } = m.inbox_cards;
  return [
    `human decisions · last ${m.window.days}d · ${m.repo ?? "all repos"} · ${m.window.since} to ${m.window.until}`,
    `decisions per verified thread  ${m.decisions_per_verified ?? "n/a (nothing verified)"}`,
    `verified threads               ${m.verified_threads}`,
    `human replies and decisions    ${m.human_events} (${m.human_approvals} approvals, ${m.human_dismissals} dismissals)`,
    `Inbox cards                    ${total} (${CARD_CLASSES.map((k) => k + " " + by[k]).join(", ")}; ${open} still open)`,
    `card wait                      ${m.median_wait_s === null ? "n/a" : "median " + m.median_wait_s + "s"}, total ${m.total_wait_h}h (an open card counts up to now)`,
    `basis                          ${m.basis}`,
  ].join("\n") + "\n";
}

const USAGE = "usage: bun scripts/decision-metrics.js [--days 7] [--repo <r>] [--file <db>] [--json]\n";
export function main(argv, { now = Date.now() } = {}) {
  let v;
  try { v = parseArgs({ args: argv, options: { days: { type: "string", default: "7" }, repo: { type: "string" }, file: { type: "string", default: DEFAULT_FILE }, json: { type: "boolean", default: false } } }).values; }
  catch (e) { return { code: 2, out: "", err: e.message + "\n" + USAGE }; }
  const days = Number(v.days);
  if (!(days > 0 && days <= 36_500)) return { code: 2, out: "", err: "--days is a number above 0\n" + USAGE };
  if (!existsSync(v.file)) return { code: 1, out: "", err: "no store at " + v.file + "\n" };
  let events;
  try { events = readEventsOnly(v.file); } catch (e) { return { code: 1, out: "", err: "cannot read " + v.file + " as a loomr store: " + e.message + "\n" }; }
  const m = decisionMetrics(events, { days, repo: v.repo ?? null, now });
  return { code: 0, out: v.json ? JSON.stringify(m, null, 2) + "\n" : format(m), err: "" };
}

if (import.meta.main) {
  const r = main(process.argv.slice(2));
  process.stdout.write(r.out);
  process.stderr.write(r.err);
  process.exitCode = r.code;
}
