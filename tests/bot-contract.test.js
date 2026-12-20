// The bot contract (core/bot-contract.js) holds to its lock and to itself: the export is the one the lock pins, each tool's
// schema takes what it declares and refuses the rest, each declared precondition is reachable as its declared error code from
// the engine (cli/bot.js), and nothing the engine or the /v1 transport says is outside the closed catalog.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SPEC, validate, exportMcp, exportOpenApi, exportPreconditions, contractSnapshot, relayBody, parseRelay } from "../core/bot-contract.js";
import { makeEngine, botHandler, revOf, scrub } from "../cli/bot.js";
import { foldThreads, readEvents } from "../cli/ledger.js";
import { sandbox, GROK, CARD, TOKEN, sha256 } from "./bot-fixture.js";

const LOCK = JSON.parse(readFileSync(join(import.meta.dir, "../core/bot-contract.lock.json"), "utf8"));
const CODES = Object.keys(SPEC.errors);

test("the lock pins the export: a SPEC change bumps core/bot-contract.lock.json in the same commit", () => {
  const snap = contractSnapshot();
  expect([LOCK.name, LOCK.version]).toEqual([SPEC.name, SPEC.version]);
  expect(sha256(JSON.stringify(snap))).toBe(LOCK.sha256);
  // The export is plain data and the same on every call: what the lock hashes is all a client sees.
  expect(JSON.parse(JSON.stringify(snap))).toEqual(contractSnapshot());
});

test("five verbs, eleven error codes, one error shape; every export is written from SPEC", () => {
  expect(Object.keys(SPEC.verbs)).toEqual(["inbox", "card", "answer", "propose", "events"]);
  expect(CODES).toEqual(["INVALID_ARGS", "UNKNOWN_VERB", "NOT_FOUND", "SCOPE_DENIED", "CARD_RETIRED", "NOT_ASKING", "STALE_REV", "DECISION_INVALID", "CHOICE_INVALID", "DEP_RETIRED", "IDEMPOTENCY_CONFLICT"]);
  for (const [code, e] of Object.entries(SPEC.errors)) expect([code, typeof e.status, typeof e.fix_hint, e.fix_hint.length > 10]).toEqual([code, "number", "string", true]);
  const mcp = exportMcp(), api = exportOpenApi(), pre = exportPreconditions();
  expect(mcp.tools.map((t) => t.name)).toEqual(Object.keys(SPEC.verbs).map((v) => "loomr_" + v));
  expect(mcp.error_shape.required ?? Object.keys(mcp.error_shape.properties ?? mcp.error_shape)).toEqual(expect.arrayContaining(["error_code", "status", "message", "fix_hint", "allowed_next"]));
  for (const t of mcp.tools) {
    const v = SPEC.verbs[t.name.slice(6)];
    expect([t.name, t.inputSchema.additionalProperties, Object.keys(t.inputSchema.properties).sort(), t.annotations.readOnlyHint]).toEqual([t.name, false, Object.keys(v.args).sort(), !v.write]);
    expect(pre.tools[t.name]).toEqual(v.pre);
    const [method, path] = v.route, op = api.paths[path.replace(/\{(\w+)\}/g, "{$1}")][method.toLowerCase()];
    expect(op).toBeTruthy();
    for (const p of v.pre) expect(CODES).toContain(pre.catalog[p].error_code);
  }
  expect(Object.values(pre.catalog).every((c) => CODES.includes(c.error_code))).toBe(true);
  expect(api.components.securitySchemes).toMatchObject({ bearer: { type: "http", scheme: "bearer" } });
});

// Each tool: samples it takes, and samples it refuses with the field named.
const KEY = { idempotency_key: "tg:msg:1001" }, REV = "r_0123456789ab";
const SAMPLES = {
  inbox: { ok: [{}, { repo: "app" }], bad: [[{ repo: "a b" }, "repo"], [{ extra: 1 }, "extra"], [{ repo: 7 }, "repo"]] },
  card: { ok: [{ card_id: "tmxa1readme" }], bad: [[{}, "card_id"], [{ card_id: "UP" }, "card_id"], [{ card_id: "x".repeat(80) }, "card_id"]] },
  answer: {
    ok: [{ card_id: "tmxa1readme", rev: REV, decision: "approve", ...KEY }, { card_id: "tmxf6index", rev: REV, decision: "choose", choice: "btree", note: "fine", ...KEY }, { card_id: "tmxj0lint", rev: REV, decision: "dismiss", ...KEY }],
    bad: [[{ card_id: "tmxa1readme", decision: "approve", ...KEY }, "rev"], [{ card_id: "tmxa1readme", rev: "r_1", decision: "approve", ...KEY }, "rev"], [{ card_id: "tmxa1readme", rev: REV, decision: "merge", ...KEY }, "decision"],
      [{ card_id: "tmxa1readme", rev: REV, decision: "approve" }, "idempotency_key"], [{ card_id: "tmxa1readme", rev: REV, decision: "choose", ...KEY }, "choice"], [{ card_id: "tmxa1readme", rev: REV, decision: "approve", choice: "x", ...KEY }, "choice"],
      [{ card_id: "tmxa1readme", rev: REV, decision: "approve", approval_of: "e1", ...KEY }, "approval_of"], [{ card_id: "tmxa1readme", rev: REV, decision: "approve", role: "human", ...KEY }, "role"],
      [{ card_id: "tmxa1readme", rev: REV, decision: "approve", note: "x".repeat(2001), ...KEY }, "note"], [{ card_id: "tmxa1readme", rev: REV, decision: "approve", idempotency_key: "has space" }, "idempotency_key"]],
  },
  propose: {
    ok: [{ repo: "app", title: "Add rate limit", body: "Why and what.", ...KEY }, { repo: "app", title: "t", body: "b", needs: ["tmxa1readme"], ...KEY }],
    bad: [[{ repo: "app", title: "t", body: "b", tier: "L1", ...KEY }, "tier"], [{ repo: "app", title: "t", body: "b", owns: ["x"], ...KEY }, "owns"], [{ repo: "app", title: "t", body: "b", auto: true, ...KEY }, "auto"],
      [{ repo: "app", title: "t", ...KEY }, "body"], [{ repo: "app", title: "t", body: "b", needs: "tmxa1readme", ...KEY }, "needs"], [{ repo: "app", title: "t", body: "b", needs: Array(11).fill("tmxa1readme"), ...KEY }, "needs"],
      [{ repo: "app", title: "x".repeat(201), body: "b", ...KEY }, "title"]],
  },
  events: { ok: [{}, { cursor: "c0", limit: 1 }, { cursor: "c12", limit: 100 }], bad: [[{ cursor: "12" }, "cursor"], [{ limit: 0 }, "limit"], [{ limit: 101 }, "limit"], [{ limit: 1.5 }, "limit"]] },
};
test("each tool's schema takes its valid samples and refuses each illegal one, naming the field", () => {
  expect(Object.keys(SAMPLES)).toEqual(Object.keys(SPEC.verbs));
  for (const [verb, s] of Object.entries(SAMPLES)) {
    for (const ok of s.ok) expect([verb, ok, validate(verb, ok)]).toEqual([verb, ok, null]);
    for (const [bad, field] of s.bad) expect([verb, bad, (validate(verb, bad) ?? []).map((p) => p.field)]).toEqual([verb, bad, expect.arrayContaining([field])]);
  }
});

// One probe per declared precondition: a call on the sandbox that breaks it, and nothing else.
async function probe(name) {
  const s = sandbox(), call = makeEngine({ file: s.file, principal: GROK });
  const card = async (id) => (await call("card", { card_id: id })).card;
  const rev = async (id) => (await card(id)).ask.rev;
  const answer = (id, a) => call("answer", { card_id: id, idempotency_key: "k-" + name, ...a });
  switch (name) {
    case "exists": return answer("tmxnosuch", { rev: REV, decision: "approve" });
    case "in_scope": return call("card", { card_id: CARD.I });
    case "not_retired": return answer(CARD.K, { rev: REV, decision: "dismiss" });
    case "asking": return answer(CARD.G2, { rev: REV, decision: "approve" });
    case "rev_current": { const r = await rev(CARD.A); s.reask(); const old = sandbox({ reask: false }); return makeEngine({ file: old.file, principal: GROK })("answer", { card_id: CARD.D, rev: await rev(CARD.D), decision: "approve", idempotency_key: "k" }).then(async () => answer(CARD.D, { rev: r, decision: "approve" })); }
    case "decision_fits": return answer(CARD.A, { rev: await rev(CARD.A), decision: "dismiss" });
    case "choice_listed": return answer(CARD.F, { rev: await rev(CARD.F), decision: "choose", choice: "hash" });
    case "deps_live": return call("propose", { repo: "app", title: "t", body: "b", needs: [CARD.G], idempotency_key: "k" });
    case "new_workspace": {
      // A bot that may propose new repos, one past its quota of pending ones (core/workspace.js MAX_PENDING_NEW_REPOS).
      const open = makeEngine({ file: s.file, principal: { ...GROK, allow_new_repos: true } });
      for (let i = 0; i < 3; i++) await open("propose", { repo: "fresh" + i, title: "t", body: "b", idempotency_key: "nw" + i });
      return open("propose", { repo: "fresh3", title: "t", body: "b", idempotency_key: "nw3" });
    }
    case "key_fresh": await answer(CARD.A, { rev: await rev(CARD.A), decision: "approve" }); return answer(CARD.B, { rev: await rev(CARD.B), decision: "approve" });
  }
  return null;
}
test("a probe for every declared precondition reaches its declared error code, with the one error shape", async () => {
  const { tools, catalog } = exportPreconditions(), names = [...new Set(Object.values(tools).flat())];
  expect(names.sort()).toEqual(Object.keys(catalog).sort());
  for (const name of names) {
    const r = await probe(name);
    expect([name, r?.ok, r?.error_code]).toEqual([name, false, catalog[name].error_code]);
    expect(Object.keys(r).sort()).toEqual(expect.arrayContaining(["allowed_next", "error_code", "fix_hint", "message", "ok", "status"]));
    expect([r.status, r.fix_hint]).toEqual([SPEC.errors[r.error_code].status, SPEC.errors[r.error_code].fix_hint]);
    expect(Array.isArray(r.allowed_next)).toBe(true);
  }
});

// Every call shape the engine and the transport can be handed, good and bad: what comes back is ok, or a declared code.
test("the engine and /v1 raise no undeclared code: a sweep of calls lands in the catalog, and reaches all of it", async () => {
  const s = sandbox(), call = makeEngine({ file: s.file, principal: GROK }), seen = new Set();
  const note = (r) => { expect(r.ok === true || CODES.includes(r.error_code)).toBe(true); if (!r.ok) seen.add(r.error_code); return r; };
  const ids = [...Object.values(CARD), "tmxnosuch", "BAD ID"];
  const own = async (id) => (await call("card", { card_id: id })).card?.ask?.rev ?? REV;
  const revs = [REV, "nope", await own(CARD.A), await own(CARD.B)];
  let k = 0;
  for (const verb of [...Object.keys(SPEC.verbs), "delete", "", "__proto__"]) note(await call(verb, {}));
  for (const id of ids) {
    note(await call("card", { card_id: id }));
    for (const decision of ["approve", "reject", "choose", "dismiss", "merge"]) for (const rev of [REV, "nope", await own(id), revs[2]])
      for (const choice of decision === "choose" ? ["hash", "btree"] : [undefined]) note(await call("answer", { card_id: id, rev, decision, ...(choice ? { choice } : {}), idempotency_key: "sweep-" + k++ }));
  }
  for (const repo of ["app", "infra", "x y"]) { note(await call("inbox", { repo })); note(await call("propose", { repo, title: "t", body: "b", needs: [CARD.A], idempotency_key: "p-" + k++ })); }
  note(await call("propose", { repo: "app", title: "t", body: "b", needs: [CARD.G], idempotency_key: "p-dep" }));
  const relayed = note(await call("answer", { card_id: CARD.A, rev: revs[2], decision: "approve", idempotency_key: "once" }));
  expect(relayed.ok).toBe(true);
  note(await call("answer", { card_id: CARD.B, rev: revs[3], decision: "approve", idempotency_key: "once" }));
  for (const cursor of ["c0", "c5", "c999999"]) note(await call("events", { cursor, limit: 100 }));
  // The transport: no token, a wrong one, unknown routes and methods, bad JSON, a disagreeing key header.
  const v1 = botHandler({ file: s.file, bots: () => [{ id: "grok", token_sha256: sha256(TOKEN), repos: GROK.repos }] }), auth = { authorization: "Bearer " + TOKEN };
  const http = async (method, path, { headers = auth, body } = {}) => {
    const r = await v1(new Request("http://localhost/v1" + path, { method, headers: { ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body }));
    const j = await r.json();
    if (!j.ok && j.error_code) expect(r.status).toBe(SPEC.errors[j.error_code].status);
    return note(j.jsonrpc ? { ok: true } : j);
  };
  await http("GET", "/inbox", { headers: {} });
  await http("GET", "/inbox", { headers: { authorization: "Bearer " + "x".repeat(40) } });
  await http("DELETE", "/cards/" + CARD.A);
  await http("GET", "/nothing");
  await http("POST", "/proposals", { body: "{not json" });
  await http("POST", "/cards/" + CARD.A + "/answers", { headers: { ...auth, "idempotency-key": "h1" }, body: JSON.stringify({ rev: REV, decision: "approve", idempotency_key: "h2" }) });
  await http("GET", "/events?limit=abc");
  expect([...seen].sort()).toEqual([...CODES].sort());
});

test("rev is node:crypto sha256 of the question, 12 hex; a relay ticket round-trips; scrub drops terminals, paths and liveness", async () => {
  const s = sandbox(), events = await readEvents(s.file), a = foldThreads(events).find((t) => t.thread === CARD.A);
  expect(revOf(a)).toBe("r_" + sha256(a.blocked_event_id + "|" + a.blocked_head).slice(0, 12));
  expect(validate("answer", { card_id: CARD.A, rev: revOf(a), decision: "approve", idempotency_key: "k" })).toBeNull();
  expect(parseRelay(relayBody("approve", revOf(a), "ok by me"))).toEqual({ decision: "approve", rev: revOf(a), note: "ok by me" });
  expect(parseRelay(relayBody("dismiss", revOf(a)))).toEqual({ decision: "dismiss", rev: revOf(a), note: null });
  expect(parseRelay("relay choose rev=" + revOf(a))).toBeNull();
  expect(scrub("LIVE:t3k1 in /Users/dev/app-x and ~/w, ask @t39x or hc:t2zq, block:abc-1")).toBe("working in [path] and [path], ask [terminal] or [terminal], [terminal]");
});
