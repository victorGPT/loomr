import { isObsoleteAsk } from "./view.js";

const byAskedDesc = (a, b) => (a.blocked_at < b.blocked_at ? 1 : a.blocked_at > b.blocked_at ? -1 : 0);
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
const LEAD_ROLE = "orchestrator";
export function leadMessagesOf(events, snaps, { inScope }) {
  const live = new Map(snaps.filter((t) => t.title && !t.retired && inScope(t.repo)).map((t) => [t.thread, t])), out = new Map();
  for (const e of events) {
    const t = e.to_bot === true && e.role === LEAD_ROLE && e.kind === "reply" ? live.get(e.thread) : undefined;
    if (t) out.set("msg|" + t.thread + "|" + e.id, { kind: "lead_message", card_id: t.thread, repo: t.repo, event_id: e.id, title: t.title, body: e.body ?? "", at: e.ts });
  }
  return out;
}
export const ownKeysOf = (attention, ownIds) => [...attention].filter(([, i]) => i.kind === "pending_workspace" && ownIds.has(i.workspace.proposal)).map(([k]) => k);

const sorted = (xs) => [...new Set(xs)].sort();
export const initSpike = (keys) => ({ delivered: sorted(keys), seen: sorted(keys), due: null, backoff_ms: 0, next_retry_at: null, failures: 0 });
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
export function commitSpike(state, keys) {
  const delivered = sorted([...state.delivered, ...keys]), done = new Set(delivered);
  const left = (state.seen ?? []).some((k) => !done.has(k));
  return { ...state, delivered, due: left ? state.due ?? null : null, backoff_ms: 0, next_retry_at: null, failures: 0 };
}
export function failSpike(state, { now, retryable }) {
  if (!retryable) return { ...state, due: null, backoff_ms: 0, next_retry_at: null, failures: (state.failures ?? 0) + 1 };
  const backoff = nextBackoffMs(state.backoff_ms);
  return { ...state, backoff_ms: backoff, next_retry_at: now + backoff, failures: (state.failures ?? 0) + 1 };
}
export const wakeOf = (state) => (state?.due == null ? Infinity : Math.max(state.due, state.next_retry_at ?? 0));

export const spikeIdFor = (botId, fireKeys, sha256Hex) => "spk_" + sha256Hex(botId + "\n" + sorted(fireKeys).join("\n")).slice(0, 32);

export const isRetryableWebhookStatus = (status, bodyText = "") =>
  status == null || status === 0 || status === 429 || status >= 500 || (status === 400 && /rate.?limit/i.test(String(bodyText ?? "")));
export const BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
export const nextBackoffMs = (prevMs) => BACKOFF_MS.find((b) => b > (prevMs ?? 0)) ?? BACKOFF_MS[BACKOFF_MS.length - 1];

export const WEBHOOK_AUTHS = ["hmac-sha256", "bearer", "stripe"];
export function formatWebhookAuth({ auth = "hmac-sha256", secret, rawBody, unixSec, hmacSha256Hex }) {
  if (auth === "hmac-sha256") return { "X-Hub-Signature-256": "sha256=" + hmacSha256Hex(secret, rawBody) };
  if (auth === "bearer") return { Authorization: "Bearer " + secret };
  if (auth === "stripe") return { "X-Loomr-Signature": "t=" + unixSec + ",v1=" + hmacSha256Hex(secret, unixSec + "." + rawBody) };
  throw new Error("webhook auth must be one of " + WEBHOOK_AUTHS.join(", "));
}
