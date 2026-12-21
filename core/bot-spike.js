// The outbound bot webhook's pure half (Model B: an edge-triggered diff of the attention set, with one fixed merge window).
// attentionOf is the one definition of what waits on a bot's human: the inbox verb (cli/bot.js) lists it, and the webhook
// pushes what is new in it, and in leadMessagesOf, what the Lead addressed to the bots. planSpike and commitSpike are the delivery state machine: a wake fires once per new key, after the
// merge window, and only a 2xx moves it on. No clock, no chance, no IO: the caller passes now, and the hash and HMAC functions.
import { isObsoleteAsk } from "./view.js";

// --- The attention set -----------------------------------------------------------------------------------------------------
// A key names one thing to tell, and a new question, a new trip or a new proposal is a new key:
//   ask|<thread>|<blocked_event_id>|<blocked_head>   a card that asks (approval or question), not obsolete
//   trip|<thread>|<rounds>                            a card whose rework breaker tripped, not verified
//   ws|<slug>|<proposal_id>                           a new workspace the bot proposed, waiting on the human's confirm
// and, beside it, what the Lead says to the bot (leadMessagesOf), never in the inbox:
//   msg|<thread>|<event_id>                           a lead's reply addressed to the bots (to_bot), on a live card
const byAskedDesc = (a, b) => (a.blocked_at < b.blocked_at ? 1 : a.blocked_at > b.blocked_at ? -1 : 0);
// snaps: the folded threads. inScope(repo): the bot's scope. ownPendingWorkspaces: its own S1 proposals (core/workspace.js
// entries). reworkTripped(thread) -> {tripped, rounds}. -> Map key -> {kind, card_id, repo, snap | workspace, rounds?}, asks
// newest first, then trips, then workspaces.
export function attentionOf(snaps, { inScope, ownPendingWorkspaces = [], reworkTripped }) {
  const out = new Map(), mine = snaps.filter((t) => t.title && !t.retired && inScope(t.repo));
  for (const t of mine.filter((x) => x.blocked_kind && !isObsoleteAsk(x)).sort(byAskedDesc))
    out.set("ask|" + t.thread + "|" + t.blocked_event_id + "|" + (t.blocked_head ?? ""), { kind: t.blocked_kind === "awaiting_approval" ? "approval" : "question", card_id: t.thread, repo: t.repo, snap: t });
  for (const t of mine) {
    if (t.verified) continue;
    const r = reworkTripped(t.thread);
    if (r?.tripped) out.set("trip|" + t.thread + "|" + r.rounds, { kind: "rework_tripped", card_id: t.thread, repo: t.repo, rounds: r.rounds, snap: t });
  }
  for (const w of ownPendingWorkspaces) out.set("ws|" + w.slug + "|" + w.proposal, { kind: "pending_workspace", card_id: w.thread, repo: w.slug, workspace: w });
  return out;
}
// What the Lead says to the bots in scope: each reply a lead addressed to them (loomr reply --to-bot) on a card neither retired nor
// out of scope, in log order. It is news to push, not something that waits on the human: the inbox never lists it.
// -> Map key -> {kind: "lead_message", card_id, repo, event_id, title, body, at}
const LEAD_ROLE = "orchestrator";
export function leadMessagesOf(events, snaps, { inScope }) {
  const live = new Map(snaps.filter((t) => t.title && !t.retired && inScope(t.repo)).map((t) => [t.thread, t])), out = new Map();
  for (const e of events) {
    const t = e.to_bot === true && e.role === LEAD_ROLE && e.kind === "reply" ? live.get(e.thread) : undefined;
    if (t) out.set("msg|" + t.thread + "|" + e.id, { kind: "lead_message", card_id: t.thread, repo: t.repo, event_id: e.id, title: t.title, body: e.body ?? "", at: e.ts });
  }
  return out;
}
// What a bot raises on its own attention by writing: only its proposal of a workspace. It never asks, and its replies are no
// Lead's rework. ownIds: the ids of the bot's own events. -> the keys of attention they raised.
export const ownKeysOf = (attention, ownIds) => [...attention].filter(([, i]) => i.kind === "pending_workspace" && ownIds.has(i.workspace.proposal)).map(([k]) => k);

// --- The delivery state machine ----------------------------------------------------------------------------------------------
// state: {delivered, seen, due, backoff_ms, next_retry_at, failures}. delivered: the keys a 2xx carried (or the bot wrote
// itself); seen: the keys at the last look; due: when the armed wake fires, or null.
const sorted = (xs) => [...new Set(xs)].sort();
export const initSpike = (keys) => ({ delivered: sorted(keys), seen: sorted(keys), due: null, backoff_ms: 0, next_retry_at: null, failures: 0 });
// One look at the attention set. keys: its keys now. foreign: whether an in-scope event someone other than this bot wrote
// arrived since the last look (false, true, or the ms of the earliest one, which then starts the window). own: the keys the
// bot's own writes since the last look raised (ownKeysOf). -> {state, fire}: fire, the keys to push now (sorted), or null.
// - A key no longer there leaves delivered: a trip that clears and trips again is new.
// - A key the bot raised itself (its proposal) is its own doing, never news to it: delivered as is, the first time it is seen.
// - Armed only by a foreign write while some key is undelivered; fires at due, outside a backoff; nothing new at due (it healed,
//   or was handled within the window) disarms without a POST.
export function planSpike(state, { keys, foreign, own = [], now, windowMs }) {
  const ks = sorted(keys), present = new Set(ks), seen = new Set(state.seen ?? state.delivered), mine = new Set(own);
  const news = foreign !== false && foreign != null;
  let delivered = state.delivered.filter((k) => present.has(k));
  delivered = [...delivered, ...ks.filter((k) => !seen.has(k) && mine.has(k))];
  const done = new Set(delivered), fresh = ks.filter((k) => !done.has(k));
  let due = state.due ?? null;
  if (due === null && news && fresh.length) due = (typeof foreign === "number" ? Math.min(foreign, now) : now) + windowMs;
  const next = { ...state, delivered: sorted(delivered), seen: ks, due };
  if (due === null || now < due || (state.next_retry_at != null && now < state.next_retry_at)) return { state: next, fire: null };
  if (!fresh.length) return { state: { ...next, due: null, backoff_ms: 0, next_retry_at: null }, fire: null };
  return { state: next, fire: fresh };
}
// After a 2xx for a spike planned on keys: they are delivered. What a look since then found undelivered keeps the wake armed.
export function commitSpike(state, keys) {
  const delivered = sorted([...state.delivered, ...keys]), done = new Set(delivered);
  const left = (state.seen ?? []).some((k) => !done.has(k));
  return { ...state, delivered, due: left ? state.due ?? null : null, backoff_ms: 0, next_retry_at: null, failures: 0 };
}
// After a failed POST. A retryable one keeps the wake armed and backs off; any other disarms it, and the keys stay undelivered
// until the next foreign write arms it again.
export function failSpike(state, { now, retryable }) {
  if (!retryable) return { ...state, due: null, backoff_ms: 0, next_retry_at: null, failures: (state.failures ?? 0) + 1 };
  const backoff = nextBackoffMs(state.backoff_ms);
  return { ...state, backoff_ms: backoff, next_retry_at: now + backoff, failures: (state.failures ?? 0) + 1 };
}
// When this state next needs a look with the log unchanged: its due, or the end of its backoff; Infinity when disarmed.
export const wakeOf = (state) => (state?.due == null ? Infinity : Math.max(state.due, state.next_retry_at ?? 0));

// The idempotency key of a spike: the same bot and the same new keys give the same id, so a retry or a resend after a crash is
// one delivery to a receiver that dedups on it. sha256Hex: the caller's.
export const spikeIdFor = (botId, fireKeys, sha256Hex) => "spk_" + sha256Hex(botId + "\n" + sorted(fireKeys).join("\n")).slice(0, 32);

// --- The wire ---------------------------------------------------------------------------------------------------------------
// Retryable: a network error or timeout (status null), 429, any 5xx, and Cursor Automations' rate limit, which answers 400 with
// "rate limit" in the body. Any other status (a redirect, 401, 403, 404, another 400) is not.
export const isRetryableWebhookStatus = (status, bodyText = "") =>
  status == null || status === 0 || status === 429 || status >= 500 || (status === 400 && /rate.?limit/i.test(String(bodyText ?? "")));
export const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
export const nextBackoffMs = (prevMs) => BACKOFF_MS.find((b) => b > (prevMs ?? 0)) ?? BACKOFF_MS[BACKOFF_MS.length - 1];

export const WEBHOOK_AUTHS = ["hmac-sha256", "bearer", "stripe"];
// The auth headers of one POST, over the exact bytes sent (rawBody). hmacSha256Hex(key, data): the caller's.
export function formatWebhookAuth({ auth = "hmac-sha256", secret, rawBody, unixSec, hmacSha256Hex }) {
  if (auth === "hmac-sha256") return { "X-Hub-Signature-256": "sha256=" + hmacSha256Hex(secret, rawBody) };
  if (auth === "bearer") return { Authorization: "Bearer " + secret };
  if (auth === "stripe") return { "X-Loomr-Signature": "t=" + unixSec + ",v1=" + hmacSha256Hex(secret, unixSec + "." + rawBody) };
  throw new Error("webhook auth must be one of " + WEBHOOK_AUTHS.join(", "));
}
