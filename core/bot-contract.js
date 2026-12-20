// The external bot contract, pure and single-sourced. SPEC holds the five verbs a bot may call, each one's arguments, routes
// and preconditions, and the closed catalog of error codes. validate() reads SPEC alone. exportMcp() (the MCP tool list),
// exportOpenApi() (the /v1 HTTP surface) and exportPreconditions() are written from SPEC, so nothing else declares an argument,
// an enum, a route or an error code. contractSnapshot() is the whole export, which core/bot-contract.lock.json pins by hash:
// a change to SPEC changes the snapshot, and the lock is bumped in the same commit (tests/bot-contract.test.js holds both).
// The engine that runs the verbs is cli/bot.js; the relay helpers at the end are the one format a bot's relayed approval takes
// in the feed, read by cli/serve.js and the web Inbox. A new workspace takes no verb of its own: propose names a repo outside the
// bot's repos, and core/workspace.js holds what follows (a pending card the human confirms; nothing is made before that).
import { WORKSPACE_SLUG_RE, MAX_PENDING_NEW_REPOS } from "./workspace.js";
export const CARD_RE = "^[a-z0-9][a-z0-9-]{2,63}$", REPO_RE = "^[A-Za-z0-9._-]{1,64}$", REV_RE = "^r_[0-9a-f]{12}$", CURSOR_RE = "^c[0-9]{1,9}$";
// A platform's own message id is a fine idempotency key: Telegram's 4021, Slack's 1712345678.123456, a UUID, a snowflake.
export const KEY_RE = "^[A-Za-z0-9_.:@=+/-]{1,128}$";
// A bot's id in the config file (cli/config.js bots[].id). Its events carry author "bot:<id>".
export const BOT_ID_RE = "^[a-z0-9][a-z0-9_-]{0,31}$";
export const DECISIONS = ["approve", "reject", "choose", "dismiss"];

export const SPEC = {
  name: "loomr-bot",
  version: 1,
  verbs: {
    inbox: {
      write: false, route: ["GET", "/v1/inbox"],
      desc: "List the cards that wait on the human in your repos: approvals and questions, newest first, each with the rev to answer it by; plus obsolete asks and cards that need a human ruling.",
      args: { repo: { type: "string", pattern: REPO_RE, desc: "Only this repo (default: every repo in your scope)" } },
      pre: ["in_scope"],
    },
    card: {
      write: false, route: ["GET", "/v1/cards/{card_id}"],
      desc: "Read one card: its state, its open question (options and rev), its successor when retired, and what you may do next.",
      args: { card_id: { type: "string", required: true, pattern: CARD_RE, desc: "The card id, from inbox or events" } },
      pre: ["exists", "in_scope"],
    },
    answer: {
      write: true, route: ["POST", "/v1/cards/{card_id}/answers"],
      desc: "Answer a card's open question for the human. On an approval card, approve, reject or dismiss (dismiss only once it is obsolete) is relayed: the human confirms it with one tap in the Loomr Inbox, and nothing is approved before that. On a question card, choose (with choice) or dismiss answers it. rev is the rev you showed the human; idempotency_key is stable for one human message, so sending it again is safe.",
      args: {
        card_id: { type: "string", required: true, pattern: CARD_RE, desc: "The card id" },
        rev: { type: "string", required: true, pattern: REV_RE, desc: "The rev of the question you showed the human" },
        decision: { type: "string", required: true, enum: DECISIONS, desc: "approve|reject|dismiss for an approval; choose|dismiss for a question" },
        choice: { type: "string", maxLength: 200, with: ["decision", "choose"], desc: "With decision choose, and only then: one of the card's options, verbatim" },
        note: { type: "string", maxLength: 2000, desc: "The human's own words, optional" },
        idempotency_key: { type: "string", required: true, pattern: KEY_RE, desc: "Stable per human message: the chat message id" },
      },
      pre: ["exists", "in_scope", "not_retired", "asking", "rev_current", "decision_fits", "choice_listed", "key_fresh"],
    },
    propose: {
      write: true, route: ["POST", "/v1/proposals"],
      desc: "Propose a new goal in a repo. It lands as a pending card, with no tier and no owned paths, for that repo's Lead to review and dispatch; nothing runs until the Lead does. A bot allowed new repos may name a repo outside its repos, a new workspace slug (" + WORKSPACE_SLUG_RE.source + "): the answer's state is then pending_workspace_confirm, nothing is made on disk and nothing starts until the human confirms it in the Loomr Inbox, at most " + MAX_PENDING_NEW_REPOS + " such slugs wait at once, and an unconfirmed one lapses after 72 hours.",
      args: {
        repo: { type: "string", required: true, pattern: REPO_RE, desc: "The repo" },
        title: { type: "string", required: true, maxLength: 200, desc: "One line" },
        body: { type: "string", required: true, maxLength: 8000, desc: "What and why, in the human's words" },
        needs: { type: "array", items: { type: "string", pattern: CARD_RE }, maxItems: 10, desc: "Card ids that must be verified first" },
        idempotency_key: { type: "string", required: true, pattern: KEY_RE, desc: "Stable per human message: the chat message id" },
      },
      pre: ["in_scope", "new_workspace", "deps_live", "key_fresh"],
    },
    events: {
      write: false, route: ["GET", "/v1/events"],
      desc: "What changed in your repos since a cursor, oldest first. Keep next_cursor and pass it back: a cursor never skips or repeats an event. GET /v1/events/stream sends the same as server-sent events.",
      args: {
        cursor: { type: "string", pattern: CURSOR_RE, desc: "next_cursor from the last call; omit it for the start" },
        limit: { type: "integer", minimum: 1, maximum: 100, desc: "At most this many (default 50)" },
      },
      pre: ["in_scope"],
    },
  },
  // Each precondition, the error code it raises when it fails, and what it holds.
  preconditions: {
    exists: { error_code: "NOT_FOUND", desc: "the card exists" },
    in_scope: { error_code: "SCOPE_DENIED", desc: "the repo, the card and every card it needs are in this bot's repos, or are a new workspace this bot proposed" },
    new_workspace: { error_code: "SCOPE_DENIED", desc: "a repo outside this bot's repos is a new workspace: the bot is allowed new repos, the slug matches " + WORKSPACE_SLUG_RE.source + " (else INVALID_ARGS), no repo or other proposer has it, and fewer than " + MAX_PENDING_NEW_REPOS + " of its own wait on the human" },
    not_retired: { error_code: "CARD_RETIRED", desc: "the card is not withdrawn or superseded" },
    asking: { error_code: "NOT_ASKING", desc: "the card has an open question" },
    rev_current: { error_code: "STALE_REV", desc: "rev names the question the card asks now" },
    decision_fits: { error_code: "DECISION_INVALID", desc: "approve, reject or dismiss an approval (dismiss only once it is obsolete); choose or dismiss a question" },
    choice_listed: { error_code: "CHOICE_INVALID", desc: "choice repeats one of the card's options" },
    deps_live: { error_code: "DEP_RETIRED", desc: "no card in needs is withdrawn or superseded" },
    key_fresh: { error_code: "IDEMPOTENCY_CONFLICT", desc: "idempotency_key is new, or names this same request" },
  },
  // The closed catalog: no other code ever leaves the engine.
  errors: {
    INVALID_ARGS: { status: 400, fix_hint: "Fix the named fields to match the verb's schema; send no other field." },
    UNKNOWN_VERB: { status: 404, fix_hint: "Use one of the five verbs: inbox, card, answer, propose, events (GET /v1 lists the routes)." },
    NOT_FOUND: { status: 404, fix_hint: "Find the card id with inbox or events; never guess one." },
    SCOPE_DENIED: { status: 403, fix_hint: "Outside this bot's scope (its repos, or no valid bearer token): tell the human to act in Loomr directly." },
    CARD_RETIRED: { status: 410, fix_hint: "The card was withdrawn or superseded: read its successor, or tell the human it is gone." },
    NOT_ASKING: { status: 409, fix_hint: "The card asks nothing now: read it again; there is nothing to answer." },
    STALE_REV: { status: 409, fix_hint: "The question changed after you read it: show the human the new question and get a fresh answer before you answer again." },
    DECISION_INVALID: { status: 422, fix_hint: "approve, reject or dismiss answer an approval (dismiss only an obsolete one); choose or dismiss answer a question." },
    CHOICE_INVALID: { status: 422, fix_hint: "choice must repeat one of the card's options verbatim." },
    DEP_RETIRED: { status: 422, fix_hint: "A needed card is retired: depend on its successor, or drop it and tell the human." },
    IDEMPOTENCY_CONFLICT: { status: 409, fix_hint: "This idempotency_key was used for a different request: use a new key for a new human message." },
  },
};

const typeOk = (s, v) => (s.type === "string" ? typeof v === "string" : s.type === "integer" ? Number.isInteger(v) : s.type === "array" ? Array.isArray(v) : false);
const RE = new Map();
const re = (p) => RE.get(p) ?? RE.set(p, new RegExp(p)).get(p);
// The one validator: a verb's arguments against SPEC alone. null when they hold, else [{field, problem}], every breach named.
export function validate(verb, input) {
  const v = Object.hasOwn(SPEC.verbs, verb) ? SPEC.verbs[verb] : null;
  if (!v) return [{ field: "verb", problem: "unknown verb" }];
  if (input === null || typeof input !== "object" || Array.isArray(input)) return [{ field: "args", problem: "must be an object" }];
  const out = [];
  for (const k of Object.keys(input)) if (!Object.hasOwn(v.args, k)) out.push({ field: k, problem: "unknown field" });
  for (const [k, s] of Object.entries(v.args)) {
    const x = input[k];
    // with [field, value]: this argument is required when that field has that value, and refused otherwise.
    const wanted = s.with ? input[s.with[0]] === s.with[1] : null;
    if (x === undefined || x === null) { if (s.required || wanted) out.push({ field: k, problem: s.required ? "required" : "required with " + s.with.join(" ") }); continue; }
    if (wanted === false) { out.push({ field: k, problem: "only with " + s.with.join(" ") }); continue; }
    if (!typeOk(s, x)) { out.push({ field: k, problem: "must be " + s.type }); continue; }
    if (s.type === "string") {
      if (s.required && !x.trim()) out.push({ field: k, problem: "must not be empty" });
      else if (s.pattern && !re(s.pattern).test(x)) out.push({ field: k, problem: "must match " + s.pattern });
      else if (s.enum && !s.enum.includes(x)) out.push({ field: k, problem: "must be one of " + s.enum.join("|") });
      else if (s.maxLength && x.length > s.maxLength) out.push({ field: k, problem: "at most " + s.maxLength + " chars" });
    }
    if (s.type === "integer" && ((s.minimum != null && x < s.minimum) || (s.maximum != null && x > s.maximum))) out.push({ field: k, problem: "must be " + s.minimum + ".." + s.maximum });
    if (s.type === "array") {
      if (s.maxItems && x.length > s.maxItems) out.push({ field: k, problem: "at most " + s.maxItems + " items" });
      else if (x.some((it) => typeof it !== "string" || !re(s.items.pattern).test(it))) out.push({ field: k, problem: "items must match " + s.items.pattern });
    }
  }
  return out.length ? out : null;
}

const KEEP = ["type", "enum", "pattern", "maxLength", "minimum", "maximum", "items", "maxItems"];
const propOf = (s) => Object.fromEntries([["description", s.desc], ...KEEP.map((k) => [k, s[k]]), ["x-with", s.with && { [s.with[0]]: s.with[1] }]].filter(([, x]) => x !== undefined));
const jsonSchema = (args) => ({ type: "object", additionalProperties: false, required: Object.keys(args).filter((k) => args[k].required),
  properties: Object.fromEntries(Object.entries(args).map(([k, s]) => [k, propOf(s)])) });
const toolName = (verb) => "loomr_" + verb;
const preOf = (v) => v.pre.map((name) => ({ name, error_code: SPEC.preconditions[name].error_code }));

// MCP tools/list, each tool with its preconditions, and the error shape and catalog every tool result may carry.
export const exportMcp = () => ({
  tools: Object.entries(SPEC.verbs).map(([verb, v]) => ({ name: toolName(verb), description: v.desc, inputSchema: jsonSchema(v.args),
    annotations: { readOnlyHint: !v.write, idempotentHint: true, destructiveHint: false, openWorldHint: false, preconditions: preOf(v) } })),
  error_shape: { ok: false, error_code: Object.keys(SPEC.errors), status: "integer", message: "string", fix_hint: "string", allowed_next: "[{verb, args}]" },
  errors: SPEC.errors,
});

// Each tool's preconditions in the order the engine checks them, and what each one raises.
export const exportPreconditions = () => ({
  tools: Object.fromEntries(Object.entries(SPEC.verbs).map(([verb, v]) => [toolName(verb), v.pre])),
  catalog: SPEC.preconditions,
});

// The HTTP surface of the same verbs. A path argument goes in the path, a read's others in the query, a write's in the JSON
// body; a write's idempotency_key may come as the Idempotency-Key header instead.
const PROBLEM = { type: "object", required: ["ok", "error_code", "status", "message", "fix_hint", "allowed_next"],
  properties: { ok: { const: false }, error_code: { enum: Object.keys(SPEC.errors) }, status: { type: "integer" }, message: { type: "string" }, fix_hint: { type: "string" }, allowed_next: { type: "array" } } };
export const exportOpenApi = () => ({
  openapi: "3.1.0",
  info: { title: SPEC.name, version: String(SPEC.version) },
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas: { Error: PROBLEM } },
  security: [{ bearer: [] }],
  paths: Object.fromEntries(Object.entries(SPEC.verbs).map(([verb, v]) => {
    const [method, path] = v.route, inPath = Object.keys(v.args).filter((k) => path.includes("{" + k + "}"));
    const rest = Object.fromEntries(Object.entries(v.args).filter(([k]) => !inPath.includes(k)));
    const op = {
      operationId: verb, summary: v.desc, "x-preconditions": preOf(v),
      parameters: [...inPath.map((k) => ({ name: k, in: "path", required: true, schema: propOf(v.args[k]) })),
        ...(method === "GET" ? Object.entries(rest).map(([k, s]) => ({ name: k, in: "query", required: Boolean(s.required), schema: propOf(s) })) : []),
        ...(v.args.idempotency_key ? [{ name: "Idempotency-Key", in: "header", required: false, schema: propOf(v.args.idempotency_key) }] : [])],
      responses: { [v.write ? "201" : "200"]: { description: "ok: true, the verb's result, and allowed_next" }, default: { description: "an error from the catalog", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } } },
    };
    if (method === "POST") op.requestBody = { required: true, content: { "application/json": { schema: jsonSchema(rest) } } };
    return [path, { [method.toLowerCase()]: op }];
  })),
  "x-errors": SPEC.errors,
  "x-conventions": "Authorization: Bearer <token> on every request. Every answer is JSON: {ok: true, ...result, allowed_next} or the Error shape; allowed_next lists the calls that make sense now, as {verb, args}. GET /v1 is the index, GET /v1/mcp the MCP tool list (POST /v1/mcp speaks MCP JSON-RPC), GET /v1/events/stream the events as server-sent events.",
});

// Everything the contract exports, in one canonical value: the lock hashes JSON.stringify of it.
export const contractSnapshot = () => ({ name: SPEC.name, version: SPEC.version, mcp: exportMcp(), openapi: exportOpenApi(), preconditions: exportPreconditions() });

// --- A relayed approval ------------------------------------------------------------------------------------------------
// A bot's answer to an approval card is a ticket, never an approval: a reply by role "bot" whose body is
// "relay <decision> rev=<rev>", then the human's own words after a blank line. The engine writes it under the feed's lock only
// while rev is the card's question, so a ticket logged after the card's latest question is about that question.
export const RELAY_DECISIONS = ["approve", "reject", "dismiss"];
const RELAY_LINE = /^relay (approve|reject|dismiss) rev=(r_[0-9a-f]{12})(?:\n\n([\s\S]*))?$/;
export const relayBody = (decision, rev, note = null) => "relay " + decision + " rev=" + rev + (note ? "\n\n" + note : "");
export function parseRelay(body) {
  const m = RELAY_LINE.exec(String(body ?? ""));
  return m ? { decision: m[1], rev: m[2], note: m[3] ?? null } : null;
}
// The ticket waiting on a card's open question: the latest bot relay logged after the blocked event blockedEventId, or null.
// events: the card's events in log order. by is the bot's author ("bot:<id>").
export function pendingRelay(events, blockedEventId) {
  if (!blockedEventId) return null;
  let found = null, after = false;
  for (const e of events ?? []) {
    if (e.id === blockedEventId) { after = true; found = null; continue; }
    if (!after || e.role !== "bot" || e.kind !== "reply") continue;
    const r = parseRelay(e.body);
    if (r) found = { ...r, by: e.author, event_id: e.id, ts: e.ts };
  }
  return found;
}
