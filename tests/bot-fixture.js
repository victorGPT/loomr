// The sandbox the bot contract tests run on: a feed with the shapes real history has, written with the ledger's own makeEvent
// so every line passes checkEvent. Cards: A, B, D awaiting approval in app (D is asked again at a new head with reask), C in
// docs-site; E tripped the rework breaker; F asks a question; G was superseded by G2; I asks in infra, outside the bot's
// scope; J asks about a head that has since passed verify (obsolete); K asked, then was withdrawn.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { makeEvent } from "../cli/ledger.js";

export const CARD = { A: "tmxa1readme", B: "tmxb2payret", C: "tmxc3chlog", D: "tmxd4cache", E: "tmxe5flaky", F: "tmxf6index", G: "tmxg7auth", G2: "tmxg8auth2", I: "tmxi9guard", J: "tmxj0lint", K: "tmxk1layer" };
export const SCOPE = ["app", "docs-site"];
export const TOKEN = "test-token-" + "5".repeat(32), OTHER_TOKEN = "test-token-" + "6".repeat(32);
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

function events({ reask }) {
  let clock = Date.parse("2026-12-19T01:00:00.000Z"), n = 0;
  const ev = (f) => { clock += 60_000; n++; return makeEvent({ author: "victor", terminal: null, ...f, id: "e" + clock.toString(36) + String(n).padStart(6, "0") }, clock); };
  const H = (c) => c.repeat(40).slice(0, 40);
  const lead = { role: "orchestrator", terminal: "t2zq" };
  const intent = (id, repo, title) => ev({ kind: "intent", ...lead, thread: id, repo, title, body: title });
  const dispatch = (id, repo, term) => ev({ kind: "dispatch", ...lead, thread: id, repo, body: "go", assignee: { worker: "claude", terminal: term, runtime: "hc", worktree: "/Users/dev/" + repo + "-" + id } });
  const evidence = (id, repo, term, head, summary) => ev({ kind: "evidence", role: "worker", terminal: term, author: "claude", thread: id, repo, body: summary + " (worktree /Users/dev/" + repo + "-" + id + ")", evidence: { cmd: "./scripts/harness.sh check", exit: 0, head, summary } });
  const ask = (id, repo, text, head, options = ["Merge", "Not now"]) => ev({ kind: "blocked", ...lead, thread: id, repo, blocked_kind: "awaiting_approval", body: text + " LIVE:t3k1 at /Users/dev/" + repo, blocked_head: head, options: options.map((l, i) => ({ label: l, recommended: i === 0 })) });
  const question = (id, repo, term, text, options) => ev({ kind: "blocked", role: "worker", terminal: term, author: "claude", thread: id, repo, blocked_kind: "needs_input", body: text, options: options.map((l, i) => ({ label: l, recommended: i === 0 })) });
  const all = [];
  const push = (...es) => all.push(...es);
  push(intent(CARD.A, "app", "Merge: fix README typo"), dispatch(CARD.A, "app", "t3k1"), evidence(CARD.A, "app", "t3k1", H("a1"), "typo fixed"), ask(CARD.A, "app", "Approve merging the README fix?", H("a1")));
  push(intent(CARD.B, "app", "Merge: payment retry backoff"), dispatch(CARD.B, "app", "t3k2"), evidence(CARD.B, "app", "t3k2", H("b2"), "backoff refactored"), ask(CARD.B, "app", "Approve merging the retry backoff?", H("b2")));
  push(intent(CARD.C, "docs-site", "Publish: December changelog"), dispatch(CARD.C, "docs-site", "t3k3"), evidence(CARD.C, "docs-site", "t3k3", H("c3"), "page built"), ask(CARD.C, "docs-site", "Approve publishing the changelog?", H("c3"), ["Publish", "Not now"]));
  push(intent(CARD.D, "app", "Merge: cache invalidation"), dispatch(CARD.D, "app", "t3k4"), evidence(CARD.D, "app", "t3k4", H("d4"), "invalidation done"), ask(CARD.D, "app", "Approve merging cache invalidation?", H("d4")));
  push(intent(CARD.E, "app", "Fix flaky checkout e2e"), dispatch(CARD.E, "app", "t3k5"));
  for (const r of [1, 2, 3]) push(evidence(CARD.E, "app", "t3k5", H("e" + r), "attempt " + r), ev({ kind: "reply", ...lead, thread: CARD.E, repo: "app", body: "still flaky, round " + r }));
  push(intent(CARD.F, "app", "Add search index for orders"), dispatch(CARD.F, "app", "t3k6"), question(CARD.F, "app", "t3k6", "Which index strategy?", ["btree", "gin"]));
  push(intent(CARD.G, "app", "Auth token rotation v1"), intent(CARD.G2, "app", "Auth token rotation v2"), ev({ kind: "supersede", ...lead, thread: CARD.G, repo: "app", body: "replaced", successor: CARD.G2 }));
  push(intent(CARD.I, "infra", "Merge: tighten deploy guard"), dispatch(CARD.I, "infra", "t3k7"), evidence(CARD.I, "infra", "t3k7", H("f9"), "guard tightened"), ask(CARD.I, "infra", "Approve the deploy guard?", H("f9")));
  push(intent(CARD.J, "app", "Merge: bump lint config"), dispatch(CARD.J, "app", "t3k8"), evidence(CARD.J, "app", "t3k8", H("0a"), "lint bumped"), ask(CARD.J, "app", "Approve the lint bump?", H("0a")),
    ev({ kind: "verify", role: "system", thread: null, repo: "app", body: "verify", evidence: { cmd: "./scripts/harness.sh check", exit: 0, head: H("0a"), summary: "GREEN" } }));
  push(intent(CARD.K, "app", "Choose cache layer"), dispatch(CARD.K, "app", "t3k9"), question(CARD.K, "app", "t3k9", "redis or memcached?", ["redis", "memcached"]), ev({ kind: "withdraw", ...lead, thread: CARD.K, repo: "app", body: "dropped" }));
  if (reask) push(evidence(CARD.D, "app", "t3k4", H("d5"), "rebased; touches the session store"), ask(CARD.D, "app", "Approve cache invalidation, now touching the session store?", H("d5")));
  return all;
}
export const dump = (list) => list.map((e) => JSON.stringify(e)).join("\n") + "\n";
// A fresh sandbox: the feed, and a config whose roster is bot "grok" (scope app, docs-site) and bot "rival" (scope app).
export function sandbox({ reask = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bot-")), file = join(dir, "feed-v2.jsonl"), config = join(dir, "config.json");
  writeFileSync(file, dump(events({ reask })));
  writeFileSync(config, JSON.stringify({ bots: [{ id: "grok", token_sha256: sha256(TOKEN), repos: SCOPE }, { id: "rival", token_sha256: sha256(OTHER_TOKEN), repos: ["app"] }] }));
  return { dir, file, config, reask: () => { const extra = events({ reask: true }).slice(events({ reask: false }).length); writeFileSync(file, dump(events({ reask: false })) + dump(extra)); } };
}
export const GROK = { id: "grok", repos: SCOPE };
