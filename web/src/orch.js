// Pure helpers for the Chat tab's live-Herdr-orchestrator mode (/api/orch/*): no React, no DOM, so bun test imports them.
export const ORCH_POLL_MS = 2000, ORCH_LIST_MS = 15000, ORCH_FEED_LIMIT = 80, PENDING_TTL_MS = 120_000;
const SHORT = { "claude-code": "claude", antigravity: "agy" };
export const orchAgent = (a) => SHORT[a] ?? (a || "?");
export const orchLabel = (o) => o.terminal + " · " + orchAgent(o.agent);
export const orchKey = (repo) => "loomr.orch." + repo;

// The list arrives guarded-first; keep the one in use (or the remembered one) while it stays live, else take the first.
export const pickOrch = (list, ...want) => want.find((w) => w && list.some((o) => o.terminal === w)) ?? list[0]?.terminal ?? null;

// The Chat tab's mode: wait for the first /api/orch/list answer, then a live Herdr orchestrator wins over the local /api/chat/* one.
export const chatMode = (orch) => (!orch.repo ? "local" : !orch.loaded ? "loading" : orch.list.length ? "herdr" : "local");

const plural = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);
// A folded run of <loomr>/<hc> notes and tool calls: one quiet chip, its breakdown on click.
export const quietText = (q) => [q.notes && plural(q.notes, "note"), (q.tools || !q.notes) && plural(q.tools || 0, "quiet tool call")].filter(Boolean).join(" · ");
export const quietDetail = (q) => [
  q.tools ? plural(q.tools, "tool call") + " (read, edit, shell…) done without a reply" : null,
  q.notes ? plural(q.notes, "collaboration note") + " from <loomr> / <hc> (worker evidence, idle nudges)" : null,
  plural(q.count ?? 0, "folded row"),
].filter(Boolean);

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const userIds = (rows, text) => rows.filter((r) => r.k === "user" && norm(r.text) === text).map((r) => r.id);

// An optimistic send: remembered with the ids of identical user rows already in the feed, so only a new one settles it.
export const pendingOf = (rows, text, now = Date.now()) => ({ id: "local-" + now + "-" + Math.random().toString(36).slice(2, 7), text: norm(text), at: now, before: userIds(rows, norm(text)) });
export const settled = (p, rows, now = Date.now()) => now - p.at > PENDING_TTL_MS || userIds(rows, p.text).some((id) => !p.before.includes(id));
export const prunePending = (pending, rows, now = Date.now()) => pending.filter((p) => !settled(p, rows, now));
// Feed rows, then the sends the orchestrator has not echoed yet as soft user bubbles.
export const withPending = (rows, pending) => [...rows, ...pending.map((p) => ({ id: p.id, k: "user", text: p.text, pending: true }))];

// A failed or timed-out poll never replaces a conversation already on screen: with rows shown it is only a quiet "Retrying"
// status (the next poll retries by itself); with nothing shown yet the note says why the pane is empty.
export const orchStale = (orch, shown) => Boolean(orch.error && shown > 0);
export const orchNote = (orch, shown) => orch.note || (orch.error && !(shown > 0) ? "Herdr feed unavailable · " + orch.error : "");
