import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../cli/db.js";
import { setRole } from "../cli/guard.js";
import { appendEvents, LEAD_ROLE, makeEvent, readThreads } from "../cli/ledger.js";
import { leadRoster, markerOf, nameTerminal, writeMarker } from "../cli/registry.js";
import { listLiveOrchestrators, mapTerminals, terminalRepos } from "../cli/terminals.js";
import { withStatus } from "../core/ledger.js";
import { terminalState } from "../core/view.js";
import { awayAlert, radialItems, repoTone } from "../web/src/radial-model.js";
import { blockedKeys, isShell, leadsOf, leadWorkers, needKey, needsOf, ownedBy, ownerOf, spacesOf, stuckWorkers } from "../web/src/rail.js";
import { rng } from "./histories.js";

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
      "rerun: LOOMR_PROP_SEED=" + n + " LOOMR_PROP_ROUNDS=1 bun test tests/multi-lead-property.test.js -t " + JSON.stringify(name)].join("\n"));
  }
  if (DEFAULTS) expect(reaches.filter((what) => !reached.has(what))).toEqual([]);
}

const REPOS = ["alpha", "beta", "gamma"], STATUS = ["idle", "working", "blocked", "error", "done"], OLD = 8;
const drawMove = ({ pick, int, chance, weigh }) => {
  const op = weigh({ lead: 5, session: 2, work: 9, talk: 3, status: 8, ask: 5, answer: 2, withdraw: 1, handoff: 4, exit: 2, restart: 2, stop: 1, unguard: 1, rename: 2, turn: 3 }), i = int(60);
  if (op === "lead") return { op, repo: pick(REPOS.slice(0, 2)), name: pick([null, null, "RAG", "Boss"]) };
  if (op === "session") return { op, repo: pick(REPOS), agent: pick(["claude-code", "codex", "zsh"]) };
  if (op === "work") return { op, i, away: chance(0.2) ? pick(REPOS) : null, status: pick(STATUS) };
  if (op === "talk") return { op, i, agent: pick(["claude-code", "zsh"]), status: pick(STATUS) };
  if (op === "status" || op === "exit") return { op, i, ...(op === "status" && { status: pick(STATUS) }) };
  if (op === "ask") return { op, i, kind: pick(["needs_input", "awaiting_approval"]), role: pick([LEAD_ROLE, LEAD_ROLE, "worker"]) };
  if (op === "handoff") return { op, i, to: int(60) };
  if (op === "rename") return { op, i, name: pick(["", "RAG", "Zed"]) };
  return { op, i };
};

function world(dir) {
  const file = join(dir, "loomr.db"), all = [], guarded = new Map(), threads = [];
  let seats = OLD, events = 0, turns = 0;
  const live = () => all.filter((t) => t.state === "live"), at = (list, i) => list[i % list.length];
  const open = (more) => { const t = { address: "t" + seats++, name: null, agent: "claude-code", state: "live", status: "idle", parent: null, where: null, turn: 0, ...more }; all.push(t); return t; };
  const lead = (repo, name) => { const t = open({ cwd: "/w/" + repo }); guarded.set(t.address, repo); writeMarker(markerOf(file, "s-" + t.address), { terminal: t.address, repo, agent: t.agent, pid: process.pid, cwd: t.cwd, ts: String(seats), ...(name && { name }) }); return t; };
  const gone = (t) => { t.state = "exited"; if (guarded.delete(t.address)) rmSync(markerOf(file, "s-" + t.address), { force: true }); };
  const log = (...list) => appendEvents(file, () => list.map((e) => { const n = events++; return makeEvent({ id: "e" + n, ts: new Date(1_700_000_000_000 + n * 1000).toISOString(), author: "a", role: "worker", ...e }); }));
  const bosses = () => live().filter((t) => t.agent !== "zsh"), leads = () => live().filter((t) => guarded.has(t.address)), open_ = () => threads.filter((t) => !t.retired);
  return {
    file, all, guarded, live,
    act: {
      lead: ({ repo, name }) => { lead(repo, name); },
      session: ({ repo, agent }) => { open({ agent, cwd: "/w/" + repo }); },
      work({ i, away, status }) {
        const boss = at(bosses(), i);
        if (!boss) return;
        const repo = away ?? boss.cwd.slice(3), t = open({ parent: boss.address, cwd: "/w/" + repo, status }), thread = "W" + threads.length;
        threads.push({ thread, repo, retired: false });
        log({ kind: "intent", role: LEAD_ROLE, thread, repo, title: "Work " + thread }, { kind: "dispatch", role: LEAD_ROLE, thread, repo, terminal: boss.address, assignee: { worker: "w", terminal: t.address } });
      },
      talk({ i, agent, status }) { const boss = at(bosses(), i); if (boss) open({ parent: boss.address, cwd: boss.cwd, agent, status }); },
      status({ i, status }) { const t = at(live(), i); if (t) t.status = status; },
      ask({ i, kind, role }) { const t = at(open_(), i); if (t) log({ kind: "blocked", role, thread: t.thread, repo: t.repo, blocked_kind: kind, body: "which one?" }); },
      answer({ i }) { const t = at(open_(), i); if (t) log({ kind: "reply", role: "human", thread: t.thread, repo: t.repo, body: "go on" }); },
      withdraw({ i }) { const t = at(open_(), i); if (t) { t.retired = true; log({ kind: "withdraw", role: LEAD_ROLE, thread: t.thread, repo: t.repo }); } },
      handoff({ i, to }) { const t = at(open_(), i), next = t && at(leads().filter((l) => guarded.get(l.address) === t.repo), to); if (next) log({ kind: "handoff", role: LEAD_ROLE, thread: t.thread, repo: t.repo, terminal: next.address }); },
      exit({ i }) { const t = at(live(), i); if (t) gone(t); },
      restart({ i }) { const t = at(leads(), i); if (t) { const repo = guarded.get(t.address); gone(t); lead(repo, null); } },
      stop({ i }) { const t = at(leads(), i); if (t) gone(t); },
      unguard({ i }) { const t = at(leads(), i); if (t) { guarded.delete(t.address); setRole(file, "s-" + t.address, false); } },
      rename({ i, name }) { const t = at(leads(), i); if (t) nameTerminal(file, t.address, name); },
      turn({ i }) { const t = at(live(), i); if (t) { t.turn = ++turns; t.status = "working"; } },
    },
  };
}

const age = (id) => Number(id.slice(1)), sorted = (xs) => [...xs].sort(), rotated = (xs, n) => xs.map((_, i) => xs[(i + n) % xs.length]).reverse();
async function look({ file, all, guarded }, turn) {
  const status = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t.status])), threads = withStatus(readThreads(file).map((t) => ({ ...t })), status);
  const terms = mapTerminals(rotated(all, turn), terminalRepos({ file, threads, terminals: all })).filter((t) => !isShell(t)), list = await listLiveOrchestrators({ file, terminals: rotated(all, turn), exec: null });
  const spaces = spacesOf(terms, list), byId = new Map(threads.map((t) => [t.thread, t])), up = new Map(terms.map((t) => [t.address, t]));
  const heads = new Map(terms.filter((t) => !t.parent && (guarded.has(t.address) || (!t.thread && terms.some((k) => k.parent === t.address)))).map((t) => [t.address, t.repo]));
  const chain = (repo) => [...heads].filter(([, r]) => r === repo).map(([id]) => id).sort((a, b) => guarded.has(b) - guarded.has(a) || age(a) - age(b));
  return { file, guarded, threads, terms, list, spaces, byId, up, heads, chain };
}

function placeIn(v, t) {
  if (!t || v.heads.has(t.address)) return { lead: t?.address ?? null, root: t };
  const lost = (id) => Boolean(id) && !v.up.has(id), heir = v.chain(t.repo)[0];
  if (t.thread && v.heads.has(t.dispatcher)) return { lead: t.dispatcher };
  if (t.thread && heir && (lost(t.dispatcher) || lost(t.parent))) return { lead: heir };
  const boss = v.up.get(t.parent);
  return boss ? placeIn(v, boss) : { lead: null, root: t };
}
const ownerIn = (v, t) => { const { lead, root } = placeIn(v, t); return lead ?? (t.thread ? v.chain(root.repo)[0] ?? null : null); };

function threadOwnerIn(v, th, orchs) {
  const ours = (id) => orchs.some((o) => o.id === id), worker = v.terms.find((t) => t.thread === th.thread), at = worker && !v.heads.has(worker.address) ? ownerIn(v, worker) : null;
  return ours(th.dispatcher_terminal) ? th.dispatcher_terminal : ours(at) ? at : orchs[0].id;
}
function checkOrder(v, saw) {
  for (const repo of REPOS) {
    const want = v.chain(repo), roster = leadRoster(v.file, { repo }).map((l) => l.terminal);
    same((v.spaces.get(repo)?.orchs ?? []).map((o) => o.id), want, "leads_out_of_order", repo);
    same(roster, want.filter((id) => v.guarded.has(id)), "leads_table_differs", repo);
    for (const n of [1, 2, 3]) same(leadsOf(rotated(v.list, n), rotated(v.terms, n)).filter((o) => o.orch && o.repo === repo).map((o) => o.terminal), want, "leads_drift_with_the_list", repo);
    if (want.length > 1) saw("several Leads");
    if (want.length && want.some((id, i) => i && age(id) < age(want[i - 1]))) saw("a guarded Lead before an older one");
    if (roster.length > 1 && age(roster[0]) < 10 && age(roster.at(-1)) >= 10) saw("t9 before t10");
  }
}

function checkOwners(v, saw) {
  const held = new Map();
  for (const s of v.spaces.values()) for (const o of s.orchs) for (const { t } of leadWorkers(s, o.id)) held.set(t.address, [...(held.get(t.address) ?? []), o.id]);
  for (const t of v.terms) {
    if (!t.thread || v.heads.has(t.address)) continue;
    const want = ownerIn(v, t), th = v.byId.get(t.thread), orchs = v.spaces.get(t.repo)?.orchs ?? [];
    same(held.get(t.address) ?? [], want ? [want] : [], "worker_not_with_its_one_lead", t);
    if (want && v.heads.get(want) === t.repo) same(ownerOf(th, orchs), want, "thread_and_worker_differ_on_the_lead", t);
    if (want && want === t.dispatcher && want !== t.parent) saw("handed off");
    if (want && !v.up.has(t.dispatcher)) saw("fell back to the main Lead");
    if (want && v.heads.get(want) !== t.repo) saw("away worker");
    if (!want) saw("no Lead");
  }
}

function checkBlocked(v, saw) {
  const { threads, terms, spaces, byId } = v, tone = (t) => t.status === "blocked" || t.status === "error", open = (th) => th?.status.startsWith("BLOCKED") ?? false, forHuman = (th) => open(th) && th.blocked_role === LEAD_ROLE, asks = (t) => forHuman(byId.get(t.thread));
  const keyOf = (t) => (asks(t) ? t.thread : tone(t) ? t.address : null), repos = sorted(spaces.keys()), ring = (here, lead) => radialItems({ repos, spaces, label: (r) => r, threads, here, lead });
  const items = ring("", null), needs = needsOf(spaces, byId);
  for (const repo of repos) {
    const s = spaces.get(repo), orchs = s.orchs, rows = threads.filter((t) => t.repo === repo), mine = items.filter((i) => i.repo === repo), pending = rows.filter(forHuman), held = rows.filter((t) => open(t) && !forHuman(t)).map((t) => t.thread), cards = new Map(), solo = orchs.length < 2;
    same(mine.map((i) => i.terminal), solo ? [null] : orchs.map((o) => o.id), "ring_items_differ", repo);
    const whole = new Set(pending.map((t) => t.thread));
    for (const o of orchs) {
      const staff = terms.filter((t) => !v.heads.has(t.address) && ownerIn(v, t) === o.id), self = terms.find((t) => t.address === o.id);
      const own = pending.filter((t) => threadOwnerIn(v, t, orchs) === o.id).map((t) => t.thread);
      const stuck = staff.filter((t) => tone(t) && !asks(t)).map((t) => t.address), away = staff.filter((t) => t.repo !== repo && asks(t)).map((t) => t.thread), want = new Set([...own, ...stuck, ...away]);
      const inbox = stuckWorkers(spaces, repo, o.id, byId).map((x) => x.address);
      same(sorted(inbox), sorted(stuck), "inbox_differs", o.id);
      const side = blockedKeys(ownedBy(rows, orchs, o.id), leadWorkers(s, o.id).map((x) => x.t), byId);
      same(sorted(side), sorted(want), "sidebar_differs", o.id);
      same(sorted(side), sorted(new Set([...ownedBy(rows, orchs, o.id).filter(forHuman).map((t) => t.thread), ...inbox, ...away])), "sidebar_and_inbox_differ", o.id);
      if (terminalState(o.t).tone === "blocked") side.add(needKey(o.t, byId) ?? o.id);
      if (tone(self)) { want.add(o.id); saw("the Lead itself is blocked"); }
      if (!solo) { const item = mine.find((i) => i.terminal === o.id); same([item.blocked, item.tone === "blocked"], [side.size, side.size > 0], "ring_and_sidebar_differ", o.id); }
      for (const key of want) { whole.add(key); if (!away.includes(key)) cards.set(key, [...(cards.get(key) ?? []), o.id]); }
      if (stuck.length) saw("stuck worker"); if (own.length) saw("thread asks"); if (away.length) saw("away worker asks");
      if (staff.some((t) => tone(t) && asks(t))) saw("stuck and asking is one key");
    }
    for (const [key, ids] of cards) hold(ids.length === 1, "counted_for_two_leads", { key, ids });
    const loose = terms.filter((t) => !v.heads.has(t.address) && s.sessions.some((x) => x.t.address === t.address) && keyOf(t)).map(keyOf);
    if (loose.length) saw("blocked session of no Lead");
    for (const key of loose) whole.add(key);
    same(sorted(needs.get(repo) ?? []), sorted(whole), "repo_total_differs", repo);
    if (held.length) saw("a worker asks its Lead");
    for (const id of held) hold(![...needs.values()].some((keys) => keys.has(id)), "worker_ask_reaches_the_human", id);
    if (solo) same(mine[0].blocked, whole.size, "ring_misses_the_repo_total", repo);
    for (const i of mine) if (i.tone !== "blocked") same(repoTone(0, solo ? s : { ...s, orchs: orchs.filter((o) => o.id === i.terminal), sessions: [] }, byId) === "blocked", false, "tone_hides_a_block", i.key);
  }
  for (const here of items) {
    const now = ring(here.repo, here.terminal), current = now.find((i) => i.current)?.key, want = items.some((i) => i.key !== here.key && i.blocked > 0);
    same([current, awayAlert(now.map((i) => i.key), current, new Map(now.map((i) => [i.key, i.blocked])))], [here.key, want], "red_dot_differs", here.key);
    if (want) saw("red dot");
  }
}

async function playLeads(ops, saw) {
  const dir = mkdtempSync(join(tmpdir(), "leads-")), w = world(dir);
  try {
    for (const [turn, op] of ops.entries()) {
      w.act[op.op](op);
      const v = await look(w, turn);
      checkOrder(v, saw); checkOwners(v, saw); checkBlocked(v, saw);
    }
  } finally { closeDb(w.file); rmSync(dir, { recursive: true, force: true }); }
}
const CHATS = { alpha: ["t1", "t2", "t3"], beta: ["t4", "t5"] };
const drawChat = ({ weigh, pick, int, chance }) => {
  const op = weigh({ select: 6, say: 4, answer: 9, poll: 5, show: 2, repo: 1, fail: 1, refuse: 1 });
  return { op, ...((op === "select" || op === "say") && { lead: pick(["t1", "t2", "t3", "t4", "t5"]) }), ...(op === "answer" && { i: chance(0.6) ? 0 : int(4) }), ...(op === "repo" && { repo: pick(Object.keys(CHATS)) }), ...((op === "fail" || op === "refuse") && { i: int(4) }) };
};
async function playChat(ops, saw) {
  const { createRoot, createSignal, flush } = await import(Bun.resolveSync("solid-js", join(import.meta.dir, "../web/src"))), { createOrch } = await import("../web/src/data.js");
  const said = new Map(Object.values(CHATS).flat().map((t) => [t, 1])), read = new Map(), waiting = [], polls = new Set(), eyes = new Set(), store = new Map(), old = {};
  const rowsOf = (t, n) => Array.from({ length: n }, (_, i) => ({ id: t + "-" + i, text: t + " says " + i })), answer = (body, status = 200, headers = {}) => new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
  const fetch = (path, { headers = {} } = {}) => {
    const url = new URL(path, "http://x"), t = url.searchParams.get("terminal");
    if (url.pathname === "/api/orch/list") return Promise.resolve(answer({ ok: true, orchestrators: CHATS[url.searchParams.get("repo")].map((terminal) => ({ terminal, repo: url.searchParams.get("repo"), agent: "claude-code", status: "idle", guarded: true })) }));
    if (url.pathname !== "/api/orch/feed") return Promise.resolve(answer({ ok: true, card: null }));
    const n = said.get(t), tag = "v" + n, sent = headers["if-none-match"];
    return new Promise((resolve, reject) => waiting.push({ t, same: sent === tag, reject, resolve, reply: () => (sent === tag ? answer(null, 304, { etag: tag }) : answer({ ok: true, rows: rowsOf(t, n), status: "idle" }, 200, { etag: tag })) }));
  };
  const fakes = {
    fetch, setInterval: (run) => { const p = { run }; polls.add(p); return p; }, clearInterval: (p) => polls.delete(p),
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, document: { hidden: false, addEventListener: (_, run) => eyes.add(run), removeEventListener: (_, run) => eyes.delete(run) },
  };
  for (const [k, v] of Object.entries(fakes)) { old[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); }
  const settle = async () => { for (let i = 0; i < 12; i++) { flush(); await Promise.resolve(); } flush(); };
  let stop = () => {};
  try {
    const [repo, setRepo] = createSignal("alpha"), [terms] = createSignal([]), chat = createRoot((dispose) => { stop = dispose; return createOrch(repo, terms); });
    await settle();
    const shown = (at) => {
      const t = chat.terminal, rows = chat.rows;
      hold(CHATS[repo()].includes(t), "no_lead_picked", { at, t });
      same(rows, rowsOf(t, rows.length), "rows_of_another_lead", at);
      hold(!read.has(t) || (chat.fed && rows.length > 0), "a_read_lead_shows_reading", { at, t, fed: chat.fed, rows: rows.length });
      hold(rows.length >= (read.get(t) ?? 0), "an_older_answer_won", { at, t, had: read.get(t), rows: rows.length });
      if (chat.fed) read.set(t, rows.length);
    };
    const land = async (w, how = "reply") => { waiting.splice(waiting.indexOf(w), 1); if (how === "fail") w.reject(new TypeError("offline")); else w.resolve(how === "refuse" ? answer({ ok: false, error: "gone" }, 500) : w.reply()); await settle(); };
    for (const [at, { op, lead, i, repo: next }] of ops.entries()) {
      if (op === "select") { if (lead !== chat.terminal && read.has(lead) && CHATS[repo()].includes(lead)) saw("back to a read Lead"); chat.select(lead); }
      else if (op === "say") said.set(lead, said.get(lead) + 1);
      else if (op === "repo") setRepo(next);
      else if (op === "poll") for (const p of [...polls]) p.run();
      else if (op === "show") for (const run of [...eyes]) run();
      else if (waiting.length) {
        const w = waiting[i % waiting.length];
        if (op !== "answer") saw(op); else { if (w.same) saw("304"); if (w.t !== chat.terminal) saw("an answer for a Lead already left"); if (i % waiting.length) saw("answers out of order"); }
        await land(w, op === "answer" ? "reply" : op);
      }
      await settle();
      shown("operation " + (at + 1));
    }
    while (waiting.length) await land(waiting[0]);
    for (const p of [...polls]) p.run();
    await settle();
    while (waiting.length) await land(waiting[0]);
    shown("the last poll");
    same([chat.fed, chat.error, chat.rows.length], [true, null, said.get(chat.terminal)], "stuck_after_a_good_answer", chat.terminal);
  } finally {
    stop();
    for (const [k, d] of Object.entries(old)) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  }
}

const LEADS = "every worker has one Lead, the Leads keep one order, and sidebar, ring, red dot and Inbox count the same blocks";
test(LEADS, () => sweep(LEADS, { rounds: 40, steps: 24, draw: drawMove, play: playLeads, reaches: ["several Leads", "a guarded Lead before an older one", "t9 before t10", "handed off", "fell back to the main Lead", "away worker", "no Lead", "the Lead itself is blocked", "stuck worker", "thread asks", "a worker asks its Lead", "away worker asks", "stuck and asking is one key", "blocked session of no Lead", "red dot"] }), LIMIT_MS);

const lead = { op: "lead", repo: "alpha", name: null }, asks = { op: "ask", i: 0, kind: "needs_input", role: LEAD_ROLE }, PINNED = {
  "seed 52, a Lead that lost its guard and still runs its worker's workers": [{ ...lead, name: "RAG" }, { op: "work", i: 0, away: null, status: "error" }, { op: "unguard", i: 45 }, { op: "work", i: 37, away: null, status: "error" }, lead],
  "a session under the second Lead sends a thread, and it asks": [lead, lead, { op: "talk", i: 1, agent: "claude-code", status: "idle" }, { op: "work", i: 2, away: null, status: "idle" }, asks],
  "a thread handed to a Lead that then turns its guard off, and it asks": [lead, lead, lead, { op: "work", i: 1, away: null, status: "idle" }, { op: "handoff", i: 0, to: 2 }, { op: "unguard", i: 2 }, asks],
  "a stuck worker asks its Lead: its terminal still counts, its question does not": [lead, { op: "work", i: 0, away: null, status: "blocked" }, { ...asks, role: "worker" }],
};
for (const [name, ops] of Object.entries(PINNED)) test("one Lead for the thread and its worker: " + name, async () => expect((await outcome(playLeads, ops, () => {}))?.why ?? null).toBe(null));

const CHAT = "a Lead already read comes back at once, and no answer, 304 or late, leaves it reading";
const inBrowser = () => {
  const { exitCode, stderr } = Bun.spawnSync([process.execPath, "test", "--conditions=browser", import.meta.path, "-t", CHAT], { cwd: join(import.meta.dir, ".."), env: { ...process.env, LOOMR_PROP_BROWSER: "1" } });
  if (exitCode) throw new Error(stderr.toString());
};
test(CHAT, () => (process.env.LOOMR_PROP_BROWSER === "1" ? sweep(CHAT, { rounds: 100, steps: 30, draw: drawChat, play: playChat, reaches: ["back to a read Lead", "304", "an answer for a Lead already left", "answers out of order", "fail", "refuse"] }) : inBrowser()), LIMIT_MS);
