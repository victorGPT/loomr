import { expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { drainOutboxes, ownsBreach, ownsOf } from "../cli/commands.js";
import { outboxRoot, prepareOutbox, readOutboxMeta } from "../cli/confine.js";
import { run } from "../cli/feed.js";
import { LEAD_ROLE, makeEvent, readEvents, readThread, readThreads } from "../cli/ledger.js";
import { reviewGate } from "../cli/review-gate.js";
import { spawnExec } from "../cli/runtime.js";
import { refuse, seed } from "./store-fixture.js";

const num = (k) => { const v = process.env[k]; if (!v) return null; const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(k + " must be a whole number from 1, got " + v); return n; };
const SEED0 = num("LOOMR_PROP_SEED") ?? 1, ROUNDS = num("LOOMR_PROP_ROUNDS"), DEFAULTS = SEED0 === 1 && ROUNDS === null, AT_ONCE = 8, LIMIT_MS = 60_000 + (ROUNDS ?? 0) * 2000;
const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const dice = (rnd) => { const pick = (xs) => xs[Math.floor(rnd() * xs.length)], chance = (p) => rnd() < p; return { pick, chance, some: (xs, n) => Array.from({ length: n }, () => pick(xs)), weigh: (table) => { let at = rnd() * Object.values(table).reduce((a, b) => a + b); for (const [k, w] of Object.entries(table)) if ((at -= w) < 0) return k; return Object.keys(table)[0]; } }; };

class Broken extends Error { constructor(kind, detail) { super(kind + ": " + detail); this.kind = kind; } }
const hold = (ok, kind, detail) => { if (!ok) throw new Broken(kind, typeof detail === "string" ? detail : JSON.stringify(detail)); };
const same = (a, b, kind) => hold(Bun.deepEquals(a, b), kind, { got: a, want: b });
const outcome = (play, ops, saw) => play(ops, saw).then(() => null, (e) => ({ kind: e.kind ?? "threw", why: e.kind ? e.message : e.stack }));

async function shrink(ops, still) {
  for (let size = Math.ceil(ops.length / 2), cut = false; ops.length > 1; ) {
    for (let i = 0; i < ops.length; ) { const less = ops.toSpliced(i, size); if (less.length && await still(less)) { ops = less; cut = true; } else i += size; }
    if (size === 1 && !cut) break;
    size = Math.max(1, Math.floor(size / 2)); cut = size === 1 ? false : cut;
  }
  return ops;
}
async function sweep(name, { seeds: usual, steps, draw, play, reaches }) {
  const reached = {}, saw = (what) => { reached[what] = (reached[what] ?? 0) + 1; }, seeds = DEFAULTS ? [...usual] : Array.from({ length: ROUNDS ?? usual.length }, (_, i) => SEED0 + i);
  const history = (n) => { const d = dice(mulberry32(n)), ops = []; while (ops.length < steps) ops.push(draw(d, ops.at(-1)?.op)); return ops; };
  let bad = null;
  const lane = async () => { while (seeds.length && !bad) { const n = seeds.shift(), said = await outcome(play, history(n), saw); if (said && (!bad || n < bad.n)) bad = { n, said }; } };
  await Promise.all(Array.from({ length: AT_ONCE }, lane));
  if (bad) {
    let { said } = bad;
    const least = await shrink(history(bad.n), async (ops) => { const r = await outcome(play, ops, () => {}); if (r?.kind !== said.kind) return false; said = r; return true; });
    throw new Error([name + ": seed " + bad.n + " breaks " + said.why, "smallest history, " + least.length + " of " + steps + " operations:", ...least.map((op, i) => "  " + (i + 1) + ". " + JSON.stringify(op)),
      "rerun: LOOMR_PROP_SEED=" + bad.n + " LOOMR_PROP_ROUNDS=1 bun test tests/tcb-gates-property.test.js -t " + JSON.stringify(name)].join("\n"));
  }
  if (DEFAULTS) expect(reaches.filter((what) => !reached[what])).toEqual([]);
  return reached;
}

const who = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const gitIn = (dir) => async (...args) => {
  const child = Bun.spawn(["git", "-C", dir, ...args], { env: { ...process.env, ...who }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (code !== 0) throw new Error("git " + args.join(" ") + ": " + err);
  return out.trim();
};
const put = (dir, path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const contract = (more = {}) => JSON.stringify({ version: 1, critical: ["infra/"], check: "true", deliver: "true", ...more });
const BASE = { "src/a.js": "a\n", "src/b.js": "b\n", "src/deep/d.js": "d\n", "docs/x.md": "x\n", "lib/c1.js": "c1\n", "lib/c22.js": "c22\n", "infra/x.tf": "tf\n" };
let stamp = null;
const repoAt = async (prefix) => {
  stamp ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), "property-stamp-")), git = gitIn(dir);
    await git("init", "-q", "--template=", "-b", "main");
    for (const [path, text] of Object.entries({ ...BASE, ".gitignore": "*.log\n", ".loomr/contract.json": contract() })) put(dir, path, text);
    await git("add", "-A"); await git("commit", "-q", "-m", "init");
    return dir;
  })();
  const from = await stamp, dir = realpathSync(mkdtempSync(join(tmpdir(), prefix))), repo = join(dir, "app");
  cpSync(from, repo, { recursive: true });
  return { dir, repo, file: join(dir, "loomr.db"), git: gitIn(repo) };
};
const refOf = (repo, branch) => { const path = join(repo, ".git/refs/heads", branch); return existsSync(path) ? readFileSync(path, "utf8").trim() : null; };
const caught = (e) => ({ code: e.exit ?? "threw", out: "", err: e.message });

const WRITERS = ["T0", "T1", "T2", "T3"], branchOf = (id) => "wt/" + id.toLowerCase();
const SCOPES = { clear: "src/,docs/", none: null, critical: "src/,infra/x.tf", everything: "*", contract: ".loomr/" };
const drawLaunch = ({ pick, chance, weigh }, writer) => ({ t: writer, scope: weigh({ clear: 8, none: 1, critical: 1, everything: 1, contract: 1 }), flag: weigh({ "": 8, "--worktree": 2, "--no-worktree": 1 }), boxed: chance(0.9), gone: chance(0.85), fail: chance(0.25) ? pick(["run", "mute", "store"]) : null });
const drawWorkspace = (d, prev) => {
  const op = prev === "commit" && d.chance(0.6) ? "finish" : prev === "human" && d.chance(0.6) ? "launch" : d.weigh({ launch: 9, race: 2, commit: 4, finish: 3, human: 5 });
  if (op === "launch") return { op, ...drawLaunch(d, d.pick(WRITERS)) };
  if (op === "race") return { op, launches: WRITERS.filter(() => d.chance(0.7)).map((t) => ({ ...drawLaunch(d, t), gone: true, fail: d.chance(0.2) ? "run" : null })) };
  if (op === "commit") return { op, t: d.pick(WRITERS) };
  if (op === "finish") return { op, t: d.pick(WRITERS), how: d.pick(["withdraw", "retire", "retire", "force"]) };
  return { op, does: d.weigh({ edit: 3, add: 2, clean: 3, feature: 1, home: 6, merge: 1, ship: 1, advance: 3, contract: 1 }), to: d.pick(["{}", "{}", '{"workspace":"worktree"}', '{"version":9}']) };
};
async function playWorkspace(ops, told) {
  const { dir, repo, file, git } = await repoAt("tiers-"), live = new Set(), state = join(repo, ".git");
  const m = { on: "main", dirty: false, merging: false, ship: false, contract: "{}", scope: new Map(), direct: new Set(), retired: new Set() };
  let terminals = 0, edits = 0, raced = false;
  const saw = (what) => { if (!raced) told(what); };
  const hc = (fail) => async (cmd, options) => {
    const said = (stdout, code = 0) => ({ code, stdout, stderr: code ? "hc: down" : "" });
    if (cmd[0] !== "hc") return spawnExec(cmd, options);
    if (cmd[1] === "ls") return said(JSON.stringify({ terminals: [...live].map((address) => ({ address, state: "live", status: "idle" })) }));
    if (cmd[1] === "kill" || cmd[1] === "rm") { live.delete(cmd[2]); return said(""); }
    if (cmd[1] !== "run" || fail === "run") return said("", 1);
    if (fail === "mute") return said("{}");
    const address = "tl" + ++terminals;
    live.add(address);
    return said(JSON.stringify({ address }));
  };
  const env = { PATH: process.env.PATH, HOME: dir, FEED_FILE: file, FEED_AUTHOR: "lead", FEED_TERMINAL: "tlead", LOOMR_CONFIG: join(dir, "config.json"), LOOM_NO_NOTIFY: "1" };
  const go = (args, { fail = null, boxed = true } = {}) => run(args, { env, cwd: repo, exec: hc(fail), detectSandbox: () => (boxed ? "sandbox-exec" : null), stdin: () => "" }).catch(caught);
  const head = () => { const at = readFileSync(join(state, "HEAD"), "utf8").trim(); return at.replace(/^ref: refs\/heads\//, ""); };
  const treeOf = (id) => { const at = join(state, "worktrees"); return existsSync(at) && readdirSync(at).some((n) => readFileSync(join(at, n, "gitdir"), "utf8").trim() === repo + "-" + id.toLowerCase() + "/.git"); };
  const holder = () => [...m.direct].find((id) => !m.retired.has(id)) ?? null;
  const active = () => readThreads(file).filter((t) => t.workspace === "direct" && !t.retired && t.checkout === repo).map((t) => t.thread);
  const post = async (l) => {
    if (m.scope.has(l.t)) return;
    m.scope.set(l.t, l.scope);
    const owns = SCOPES[l.scope];
    same((await go(["post", "--repo", "app", "--title", l.t, "--thread", l.t, ...(owns ? ["--owns", owns] : [])])).code, 0, "post_refused");
  };
  const always = (l) => [l.flag === "--worktree" && "--worktree", !l.boxed && "no sandbox", m.scope.get(l.t) !== "clear" && "OWNS " + m.scope.get(l.t), m.contract !== "{}" && "contract " + m.contract].filter(Boolean);
  const triggers = (l) => {
    const h = holder(), mine = h === l.t && m.on === branchOf(l.t);
    return [...always(l), h && h !== l.t && "held by " + h, treeOf(l.t) && "has a worktree", ...(mine ? [] : [m.on !== "main" && "main is on " + m.on, m.dirty && "dirty", m.merging && "merging", m.ship && "ship"])].filter(Boolean);
  };
  const fire = (l) => go(["dispatch", l.t, "--launch", "--runtime", "hc", "--repo-dir", repo, "--cmd", "true", ...(l.flag ? [l.flag] : [])], l);
  const placeOf = (r) => /^workspace (\w+)/m.exec(r.out)?.[1] ?? null;
  const checkMain = async () => {
    same(head(), m.on, "main_checkout_on_the_wrong_branch");
    same(active(), holder() ? [holder()] : [], "direct_slot_not_as_held");
    same((await git("status", "--porcelain")) !== "", Boolean(m.dirty), "main_checkout_left_dirty");
  };
  const checkBranch = (l, tip, was) => { if (was) same(refOf(repo, branchOf(l.t)), was, "launch_moved_a_branch"); else same(refOf(repo, branchOf(l.t)), tip, "branch_not_cut_from_main"); };
  const act = {
    async launch(l) {
      await post(l);
      const t = readThread(file, l.t), branch = branchOf(l.t), tip = refOf(repo, "main"), was = refOf(repo, branch), hadTree = treeOf(l.t);
      if (l.gone) live.delete(t.terminal);
      const why = triggers(l), want = l.flag === "--no-worktree" ? "readonly" : why.length ? "worktree" : "direct", held = m.direct.has(l.t), resumed = held && m.on === branch, seats = [...live];
      const undo = l.fail === "store" ? refuse(file) : () => {};
      const r = await fire(l).finally(undo), place = placeOf(r), at = JSON.stringify({ why, said: r.err ?? r.out });
      if (m.retired.has(l.t) || live.has(t.terminal) && seats.includes(t.terminal)) { hold(r.code !== 0 && place === null, "launched_over_a_live_or_retired_thread", at); saw("refused"); return checkMain(); }
      if (want !== "direct" && resumed && m.dirty) { hold(r.code === 1, "dirty_holder_moved", at); saw("dirty holder stays"); return checkMain(); }
      if (want !== "direct" && resumed) m.on = "main";
      if (l.fail) {
        hold(r.code !== 0, "failed_launch_passed", at);
        same([...live], seats, "failed_launch_left_a_terminal");
        same([refOf(repo, branch), treeOf(l.t)], [was, hadTree], "failed_launch_left_a_branch_or_worktree");
        saw("rolled back " + want);
        return checkMain();
      }
      hold(place !== "direct" || want === "direct", "direct_despite_a_trigger", at);
      hold(r.code === 0 && place === want, "wrong_workspace", want + " wanted: " + at);
      if (want !== "readonly") checkBranch(l, tip, was);
      if (want === "direct") { m.direct.add(l.t); m.on = branch; } else m.direct.delete(l.t);
      saw(resumed && want === "direct" ? "resumed" : held && want !== "direct" ? "holder upgraded" : want);
      for (const x of why) saw("trigger " + x.replace(/ T\d$| wt\/\S+$/, ""));
      return checkMain();
    },
    async race({ launches }) {
      const runs = launches.filter((l) => !m.retired.has(l.t));
      for (const l of runs) { await post(l); live.delete(readThread(file, l.t).terminal); }
      if (runs.length < 2) return;
      const tip = refOf(repo, "main"), was = runs.map((l) => refOf(repo, branchOf(l.t))), before = holder(), on = m.on, open = runs.filter((l) => !l.fail && l.flag !== "--no-worktree" && !triggers(l).length);
      if (before === null && open.length > 1) saw("race for a free main");
      raced = true;
      const rs = await Promise.all(runs.map(fire)), now = active(), at = JSON.stringify(rs.map((r) => placeOf(r) ?? r.err));
      hold(now.length <= 1, "two_direct_slots", now.join(", "));
      for (const [i, l] of runs.entries()) {
        const place = placeOf(rs[i]);
        if (place === "direct") hold(!always(l).length && (before === null || before === l.t || !now.includes(before)), "direct_despite_a_trigger", l.t + " " + always(l).join(", ") + " " + at);
        if (place === "direct" || place === "worktree") checkBranch(l, tip, was[i]);
        else if (place === null) same(refOf(repo, branchOf(l.t)), was[i], "failed_launch_left_a_branch_or_worktree");
      }
      for (const id of m.direct) if (!m.retired.has(id)) m.direct.delete(id);
      for (const id of now) m.direct.add(id);
      const left = before !== null && on === branchOf(before) ? "main" : on;
      m.on = now.length && !(now[0] === before && head() === "main") ? branchOf(now[0]) : left;
      return checkMain();
    },
    async commit({ t }) {
      const main = m.direct.has(t) && m.on === branchOf(t);
      if (!main && !treeOf(t)) return;
      const tree = main ? git : gitIn(repo + "-" + t.toLowerCase());
      if (main) { await tree("add", "-A"); m.dirty = false; }
      await tree("commit", "-q", "--allow-empty", "-m", "work of " + t);
    },
    async finish({ t: id, how }) {
      const t = readThread(file, id), branch = branchOf(id), force = how === "force";
      if (!t?.workspace || (how === "withdraw" && t.retired)) return;
      if (how !== "withdraw" && !t.retired) {
        const evidence = { cmd: "check", exit: 0, head: refOf(repo, branch) ?? refOf(repo, "main"), summary: "done" };
        seed(file, makeEvent({ kind: "evidence", role: "worker", author: t.worker, repo: "app", thread: id, evidence }), makeEvent({ kind: "verify", role: "system", author: "lead", repo: "app", thread: id, evidence }));
      }
      const r = await go(how === "withdraw" ? ["withdraw", id, "no longer needed"] : ["retire", id, ...(force ? ["--force"] : [])]);
      if (how === "withdraw") { same(r.code, 0, "withdraw_refused"); m.retired.add(id); }
      if (!m.direct.has(id)) return checkMain();
      if (m.on === branch && m.dirty && !force) { hold(/dirty/.test(r.out), "dirty_work_given_up", r.out); saw("dirty slot kept"); return checkMain(); }
      m.direct.delete(id);
      if (m.on === branch) { m.on = "main"; if (m.dirty === "edit") m.dirty = false; saw(force ? "forced back" : "given back"); }
      same(readThread(file, id).workspace, null, "slot_not_released");
      return checkMain();
    },
    async human({ does, to }) {
      const free = m.on === "main" && !m.dirty && !m.merging && !holder();
      if (does === "edit" && !m.dirty) { put(repo, "src/a.js", "half done " + ++edits + "\n"); m.dirty = "edit"; }
      else if (does === "add" && !m.dirty) { put(repo, "new-" + ++edits + ".txt", "new\n"); m.dirty = "add"; }
      else if (does === "clean") { for (const x of [...(m.dirty === "add" ? ["new-" + edits + ".txt"] : []), ".git/MERGE_HEAD", ".git/harness-ship.lock"]) rmSync(join(repo, x), { recursive: true, force: true }); if (m.dirty === "edit") await git("reset", "-q", "--hard"); Object.assign(m, { dirty: false, merging: false, ship: false }); }
      else if (does === "feature" && free) { await git("checkout", "-q", "-B", "feature"); await git("commit", "-q", "--allow-empty", "-m", "ahead of main"); m.on = "feature"; }
      else if (does === "home" && !m.dirty && m.on !== "main") { await git("checkout", "-q", "main"); m.on = "main"; if (holder()) saw("holder sent home by hand"); }
      else if (does === "merge" && free) { writeFileSync(join(state, "MERGE_HEAD"), refOf(repo, "main") + "\n"); m.merging = true; }
      else if (does === "ship" && !m.ship) { put(state, "harness-ship.lock/pid", process.pid + "\n"); m.ship = true; }
      else if (does === "advance") writeFileSync(join(state, "refs/heads/main"), (await git("commit-tree", "main^{tree}", "-p", "main", "-m", "main moves")) + "\n");
      else if (does === "contract" && free && to !== m.contract) { put(repo, ".loomr/contract.json", contract(JSON.parse(to))); await git("commit", "-q", "-a", "-m", "contract"); m.contract = to; }
    },
  };
  for (const op of ops) await act[op.op](op);
}
const TIERS = "workspaces: one direct slot, no direct past a trigger, every branch from main, main given back";
test(TIERS, () => sweep(TIERS, { seeds: [2, 7, 15, 20, 31, 99], steps: 10, draw: drawWorkspace, play: playWorkspace, reaches: ["direct", "worktree", "given back", "race for a free main", "rolled back direct", "rolled back worktree", "resumed", "holder upgraded", "holder sent home by hand"] }), LIMIT_MS);

const PEOPLE = { ann: ["ann", "t1"], anns_terminal: ["ann-2", "t1"], ann_elsewhere: ["ann", "t9"], bob: ["bob", "t2"], cy: ["cy", "t3"], di: ["di", "t4"] };
const NEXT = { deliver: "review", review: "verdict", verdict: "verdict" };
const drawReview = ({ pick, chance, weigh }, prev) => {
  const op = NEXT[prev] && chance(0.6) ? NEXT[prev] : weigh({ commit: 2, empty: 4, revert: 2, merge: 1, deliver: 7, review: 3, verdict: 4, redispatch: 1, withdraw: 2, lead: 3 });
  if (op === "revert") return { op, back: pick([1, 2, 3]) };
  if (op === "deliver") return { op, t: pick(["T", "T", "U"]), by: pick(["ann", "ann", "ann", "bob"]) };
  if (op === "review") return { op, by: pick([...Object.keys(PEOPLE), "cy", "di"]) };
  if (op === "verdict") return { op, of: pick([0, 0, 1, 2]), says: weigh({ PASS: 6, "PASS: no finding": 2, "BLOCKED: a.js:1": 3, "PASSABLE": 1, "PASS|BLOCKED: x": 1, asks: 1, progress: 1 }), by: weigh({ reviewer: 9, stranger: 1 }) };
  if (op === "redispatch") return { op, of: pick([0, 1]), by: pick(["cy", "di", "ann"]) };
  if (op === "withdraw") return { op, of: pick([0, 0, 1, 2]) };
  if (op === "lead") return { op, of: pick([0, 1]), kind: pick(["reply", "decision", "evidence", "progress"]) };
  return { op };
};
async function playReview(ops, saw) {
  const file = join(mkdtempSync(join(tmpdir(), "gate-")), "loomr.db"), commits = [], reviews = [], work = new Map();
  const commit = (tree, ...parents) => { commits.push({ sha: (commits.length + 1).toString(16).padStart(7, "0") + "e".repeat(33), tree, parents }); return commits.at(-1); };
  let trees = 0, tip = commit("t" + trees);
  const grow = () => { tip = commit("t" + ++trees, tip); };
  grow();
  const write = (thread, kind, [author, terminal], more = {}) => seed(file, makeEvent({ kind, role: kind === "evidence" || kind === "blocked" ? "worker" : LEAD_ROLE, author, terminal, repo: "app", thread, ...more }));
  const lead = ["lead", "tlead"], proof = (summary, head = null) => ({ evidence: { cmd: "check", exit: 0, head, summary } });
  const send = (thread, [worker, terminal]) => write(thread, "dispatch", lead, { assignee: { worker, terminal, runtime: "hc" }, body: "go" });
  const exec = async (cmd) => {
    const at = commits.find((c) => c.sha === cmd.at(-2)), lines = [];
    for (let c = at; c; c = c.parents[0]) lines.push([c.sha, c.tree, ...c.parents.map((p) => p.sha)].join(" "));
    return { code: 0, stdout: lines.join("\n") + "\n", stderr: "" };
  };
  const covered = () => { const on = [tip]; while (on.at(-1).parents.length === 1 && on.at(-1).parents[0].tree === on.at(-1).tree) on.push(on.at(-1).parents[0]); return new Set(on.map((c) => c.sha)); };
  const wrote = (id, heads) => { const w = work.get(id); return w && w.heads.some((h) => heads.has(h)) ? w.by : []; };
  const model = () => {
    const heads = covered(), said = [];
    for (const r of reviews) {
      const authors = [...(work.get(r.parent)?.by ?? []), ...[...work.keys()].flatMap((id) => wrote(id, heads))], own = [r.by, ...(r.verdict ? [r.verdict.by] : [])].some(([name, terminal]) => authors.some((a) => a[0] === name || a[1] === terminal));
      if (!r.withdrawn && !own && r.verdict && heads.has(r.head)) said.push(r.verdict);
      if (own && r.verdict?.pass && heads.has(r.head)) saw("own pass ignored");
      if (r.withdrawn && r.verdict?.pass && heads.has(r.head)) saw("withdrawn pass ignored");
      if (r.verdict?.pass && !heads.has(r.head) && commits.find((c) => c.sha === r.head).tree === tip.tree) saw("revert not inherited");
    }
    const last = said.sort((a, b) => a.at - b.at).at(-1);
    if (last?.pass && !reviews.some((r) => r.head === tip.sha && r.verdict === last)) saw("empty commit inherits");
    if (last && !last.pass && said.some((v) => v.pass)) saw("later blocked wins");
    return last?.pass ? 0 : 2;
  };
  const nth = (n) => reviews.at(-1 - n);
  let at = 0;
  const act = {
    commit: grow, empty() { tip = commit(tip.tree, tip); },
    revert({ back }) { let c = tip; for (let i = 0; i < back && c.parents.length; i++) c = c.parents[0]; if (c.tree !== tip.tree) tip = commit(c.tree, tip); },
    merge() { tip = commit(tip.tree, tip, commit("side" + ++trees, tip)); },
    deliver({ t, by }) {
      if (!work.has(t)) { work.set(t, { heads: [], by: [] }); write(t, "intent", lead, { title: t }); }
      const w = work.get(t);
      if (w.by.at(-1) !== PEOPLE[by]) { send(t, PEOPLE[by]); w.by.push(PEOPLE[by]); }
      write(t, "evidence", PEOPLE[by], proof("done", tip.sha)); w.heads.push(tip.sha);
    },
    review({ by }) {
      const parent = [...work.keys()].find((id) => work.get(id).heads.at(-1) === tip.sha);
      if (!parent) return;
      const id = parent + "-review-" + tip.sha.slice(0, 7) + (reviews.length ? "-" + (reviews.length + 1) : "");
      write(id, "intent", lead, { title: "Review", parent_thread: parent, body: "Read-only review.\nHead: " + tip.sha + "\nReview it." }); send(id, PEOPLE[by]);
      reviews.push({ id, parent, head: tip.sha, by: PEOPLE[by], verdict: null, withdrawn: false });
    },
    verdict({ of, says, by }) {
      const r = nth(of);
      if (!r || r.withdrawn) return;
      const author = by === "reviewer" ? r.by : ["passer-by", "t8"];
      if (says === "asks") write(r.id, "blocked", author, { blocked_kind: "needs_input", body: "PASS, or is it?" });
      else if (says === "progress") write(r.id, "progress", author, { role: "worker", body: "PASS so far" });
      else write(r.id, "evidence", author, proof(says));
      if (by === "reviewer" && says !== "progress") r.verdict = { at: ++at, by: author, pass: says === "PASS" || says === "PASS: no finding" };
    },
    redispatch({ of, by }) { const r = nth(of); if (r && !r.withdrawn) { send(r.id, PEOPLE[by]); r.by = PEOPLE[by]; r.verdict = null; } },
    withdraw({ of }) { const r = nth(of); if (r && !r.withdrawn) { write(r.id, "withdraw", lead); r.withdrawn = true; } },
    lead({ of, kind }) { const r = nth(of); if (r) write(r.id, kind, lead, { role: LEAD_ROLE, body: "PASS: trust me", ...(kind === "evidence" ? proof("PASS: trust me") : {}) }); },
  };
  for (const op of ops) {
    act[op.op](op);
    const want = model(), got = await reviewGate({ file, head: tip.sha, dir: "/nowhere", exec });
    hold(got.code === want, got.code === 0 ? "gate_open_without_a_review" : "gate_shut_on_a_review", "want " + want + ", got " + got.code + ": " + got.out);
    saw(want ? "shut" : "open");
  }
}
const GATE = "review gate: open exactly when the last word on this content, from no author of it, is PASS";
test(GATE, () => sweep(GATE, { seeds: [18, 21, 27, 38], steps: 24, draw: drawReview, play: playReview, reaches: ["open", "shut", "own pass ignored", "withdrawn pass ignored", "revert not inherited", "empty commit inherits", "later blocked wins"] }), LIMIT_MS);

const under = (d) => (f) => f.startsWith(d + "/"), level = (d, name) => (f) => dirname(f) === d && name.test(f.slice(d.length + 1));
const OWNS = {
  "src/a.js": (f) => f === "src/a.js", "./src/b.js": (f) => f === "src/b.js", "docs/": under("docs"), "src/": under("src"), "src/*.js": level("src", /\.js$/), "lib/c?.js": level("lib", /^c.\.js$/),
  "src/**": under("src"), "**/new.md": (f) => f.split("/").at(-1) === "new.md", "docs": () => false, "lib/*": level("lib", /./),
};
const CRITICAL = { "infra/": under("infra"), "infra/x.tf": (f) => f === "infra/x.tf", "INFRA/": () => false, "*": () => true, "inf*/x.tf": (f) => f === "infra/x.tf", ".loomr/": under(".loomr"), "infra": () => false };
const REACHES = new Set([...Object.keys(CRITICAL), "**/new.md"]);
const MEANS = { ...OWNS, ...CRITICAL }, covers = (owns, f) => owns.some((p) => MEANS[p](f));
const FILES = [...Object.keys(BASE), "src/new.md", "docs/new.md", "docs/deep/n.md", "lib/c3.js", "lib/deep/c4.js", "rogue.js", "with space.js", "docs.md", "infrastructure.md"];
const LEAD = ["--role", "lead"], OWN_WAYS = [[["--role", "worker"], {}], [LEAD, { FEED_THREAD: "T" }], [LEAD, { FEED_TERMINAL: "hc:t9" }], [LEAD, { LOOMR_OUTBOX: true }]];
const drawOwns = ({ pick, some, chance, weigh }, prev) => {
  if (!prev) return { op: "start", owns: some(Object.keys(OWNS), pick([1, 2, 3])), place: pick(["direct", "worktree"]) };
  const op = prev === "verify" && chance(0.6) ? pick(["work", "work", "verify"]) : weigh(prev === "tidy" || ((prev === "work" || prev === "move") && chance(0.5)) ? { submit: 1, verify: 1 } : { work: 5, edit: 4, force: 2, remove: 1, move: 3, tidy: 3, submit: 3, verify: 4, widen: 4, sync: 1 });
  if (op === "move") return { op, from: pick(FILES), to: pick([null, pick(FILES)]), n: pick([0, 1, 2, 3]), staged: chance(0.5) };
  if (op === "widen") return { op, owns: some(Object.keys(chance(0.3) ? CRITICAL : OWNS), pick([1, 2])), by: pick(["lead", "lead", "worker"]) };
  if (op === "submit") return { op, boxed: chance(0.5) };
  if (op === "verify") return { op, landed: pick([null, null, "fast-forward", "merge"]) };
  if (op === "work") return { op, n: pick([0, 1, 2, 3]) };
  if (op === "tidy" || op === "sync" || op === "force") return { op };
  return { op, f: pick(FILES) };
};
async function playOwns(ops, saw) {
  const { dir, repo, file, git } = await repoAt("owns-"), ran = join(dir, "ran"), runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").length : 0);
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, FEED_FILE: file, FEED_AUTHOR: "w1", FEED_LIVE: "", LOOM_NO_NOTIFY: "1", ...who };
  const go = (args, more = {}) => run(args, { env: { ...env, ...more }, cwd: repo, stdin: () => "" }).catch(caught);
  const start = ops.find((o) => o.op === "start") ?? { owns: ["src/a.js"], place: "worktree" }, tip = () => refOf(repo, "wt/t");
  await git("checkout", "-q", "-b", "wt/t");
  same((await go(["post", "--repo", "app", "--title", "Work", "--thread", "T", "--owns", start.owns.join(",")])).code, 0, "post_refused");
  seed(file, makeEvent({ kind: "dispatch", role: LEAD_ROLE, author: "lead", terminal: "t1", repo: "app", thread: "T", assignee: { worker: "w1", terminal: "t9", runtime: "hc", ...(start.place === "direct" ? { workspace: "direct", worktree: null, checkout: repo } : { workspace: "worktree", worktree: repo }) } }));
  const box = prepareOutbox(outboxRoot(file), "t-launch", { thread: "T", attempt: "launch", author: "w1", repo: "app", owns: ownsOf(file, "T") });
  const base = new Map(Object.entries(BASE)), m = { owns: [...start.owns], now: new Map(base), head: new Map(base), index: new Map(base) }, equal = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  const outside = () => [...new Set([...base.keys(), ...m.now.keys()])].filter((f) => base.get(f) !== m.now.get(f) && !covers(m.owns, f)).sort();
  const set = (f, text) => { if (text === undefined) { m.now.delete(f); rmSync(join(repo, f), { force: true }); } else { m.now.set(f, text); put(repo, f, text); } };
  const mine = (n) => { const own = FILES.filter((f) => covers(m.owns, f)); return own[n % own.length]; };
  const dirty = () => !equal(m.now, m.head), stands = () => [tip(), readEvents(file).length, runs()], named = (r, out) => out.every((f) => r.err.includes("\n  " + (f.includes(" ") ? JSON.stringify(f) : f) + "\n"));
  const committed = () => { m.head = new Map(m.now); m.index = new Map(m.now); };
  let edits = 0, left = null;
  const verified = new Set();
  const act = {
    start() {},
    work({ n }) { const f = mine(n); if (f) set(f, "work " + ++edits + "\n"); },
    async force() { set("debug.log", "forced " + ++edits + "\n"); await git("add", "-f", "debug.log"); m.index.set("debug.log", m.now.get("debug.log")); saw("ignored file forced in"); },
    edit({ f }) { set(f, "edit " + ++edits + "\n"); }, remove({ f }) { set(f); }, tidy() { for (const f of outside()) set(f, base.get(f)); },
    async move({ from, n, to = null, staged }) {
      to ??= mine(n);
      if (!to || !m.now.has(from) || from === to) return;
      mkdirSync(dirname(join(repo, to)), { recursive: true }); renameSync(join(repo, from), join(repo, to));
      m.now.set(to, m.now.get(from)); m.now.delete(from); left = covers(m.owns, to) ? from : null;
      if (staged) { await git("add", "-A"); m.index = new Map(m.now); }
    },
    async sync() {
      if (dirty() || !equal(m.index, m.head)) return;
      const f = "main-" + ++edits + ".js";
      await git("checkout", "-q", "main"); put(repo, f, f); await git("add", "-A"); await git("commit", "-q", "-m", "main moves"); await git("checkout", "-q", "wt/t"); await git("merge", "-q", "--no-edit", "main");
      for (const x of [base, m.now, m.head, m.index]) x.set(f, f);
      saw("main merged in");
    },
    async submit({ boxed }) {
      const out = outside(), was = stands(), index = readFileSync(join(repo, ".git/index")), idle = !dirty();
      if (idle && !equal(m.index, m.head)) saw("submit with a stale index");
      const r = await go(["submit", "T", "-m", "feat: x", "--summary", "done", "--cmd", "printf x >> " + ran], boxed ? { LOOMR_OUTBOX: box, FEED_FILE: join(dir, "none.db") } : {});
      if (out.length) {
        hold(r.code === 2, "submit_passed_a_path_outside_owns", { out, said: r.err || r.out });
        hold(named(r, out), "submit_missed_a_path_outside_owns", { out, said: r.err });
        same(stands(), was, "refused_submit_left_a_trace");
        hold(readFileSync(join(repo, ".git/index")).equals(index) || (await git("diff", "--cached", "--name-only", "HEAD")) === "" || !equal(m.index, m.head), "refused_submit_staged_files", out);
        saw("submit refused"); return;
      }
      hold(r.code === 0, "submit_refused_what_owns_covers", r.err);
      committed();
      if (boxed) await drainOutboxes(file);
      const last = readEvents(file).at(-1);
      same([last.kind, last.evidence?.head, tip() !== was[0], runs()], ["evidence", tip(), !idle, was[2] + 1], "submit_delivered_something_else");
      saw(boxed ? "boxed submit passed" : "submit passed");
    },
    async verify({ landed }) {
      if (!equal(m.index, m.head) || dirty()) { await git("add", "-A"); if (dirty()) await git("commit", "-q", "-m", "by hand"); committed(); }
      if (tip() === refOf(repo, "main")) return;
      same((await go(["reply", "T", "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", tip(), "done"])).code, 0, "evidence_refused");
      const main = refOf(repo, "main");
      if (landed) await git("update-ref", "-m", "merge wt/t: landed", "refs/heads/main", landed === "merge" ? await git("commit-tree", "HEAD^{tree}", "-p", "main", "-p", "HEAD", "-m", "Merge branch 'wt/t'") : tip());
      const erased = landed === "fast-forward" && !verified.has(tip());
      const out = outside(), was = stands(), r = await go(["verify", "--thread", "T", "--", "sh", "-c", "printf x >> " + ran]);
      if (landed) await git("update-ref", "-m", "reset: undone", "refs/heads/main", main);
      if (erased) { hold(r.code === 2 && r.err.includes("main already holds it"), "verify_guessed_where_the_branch_began", r.err || r.out); same(stands(), was, "refused_verify_left_a_trace"); saw("fork unknown, refused"); return; }
      if (landed) saw("verified after a " + landed);
      if (out.length) { hold(r.code === 2, "verify_passed_a_path_outside_owns", { out, said: r.err || r.out }); hold(named(r, out), "verify_missed_a_path_outside_owns", { out, said: r.err }); same(stands(), was, "refused_verify_left_a_trace"); same(readThread(file, "T").verified, false, "refused_verify_verified"); saw("verify refused"); if (out.length === 1 && out[0] === left) saw("moved into OWNS, refused"); return; }
      hold(r.code === 0 && readThread(file, "T").verified, "verify_refused_what_owns_covers", r.err || r.out);
      verified.add(tip());
      saw("verify passed");
    },
    async widen({ owns, by }) {
      const was = [stands(), ownsOf(file, "T"), readOutboxMeta(box)], critical = owns.some((p) => REACHES.has(p)), blocked = outside();
      const ask = (flags, more) => go(["reply", "T", "--kind", "decision", ...flags, "--owns", owns.join(","), ...(flags === LEAD ? ["--rethink", "the lead widens what this thread may change"] : []), "go on"], { ...more, ...(more.LOOMR_OUTBOX ? { LOOMR_OUTBOX: box } : {}) });
      if (by === "worker") for (const [flags, more] of OWN_WAYS) {
        const r = await ask(flags, more);
        hold(r.code === 2, "worker_widened_its_own_owns", { flags, more, out: r.out });
        same([stands(), ownsOf(file, "T"), readOutboxMeta(box)], was, "refused_widening_left_a_trace");
      }
      if (by === "worker") { saw("own widening refused"); return; }
      const r = await ask(LEAD, { FEED_AUTHOR: "lead" });
      if (critical && start.place === "direct") {
        hold(r.code === 2, "direct_widened_to_critical", r.out);
        same([stands(), ownsOf(file, "T"), readOutboxMeta(box)], was, "refused_widening_left_a_trace");
        saw("direct critical refused"); return;
      }
      hold(r.code === 0, "lead_widening_refused", r.err);
      m.owns.push(...owns);
      same(readOutboxMeta(box).owns, ownsOf(file, "T"), "outbox_meta_differs_from_the_ledger");
      same(ownsBreach("T", ownsOf(file, "T"), FILES)?.split("\n").length ?? 2, FILES.filter((f) => !covers(m.owns, f)).length + 2, "owns_not_the_union");
      saw(blocked.length && !outside().length ? "widening frees a submit" : "widened");
    },
  };
  for (const op of ops) await act[op.op](op);
}
const SCOPE = "OWNS: submit and verify refuse every path outside, only a lead widens it, never direct onto critical";
test(SCOPE, () => sweep(SCOPE, { seeds: [22, 51, 61, 62, 191], steps: 9, draw: drawOwns, play: playOwns, reaches: ["submit refused", "submit passed", "boxed submit passed", "verify refused", "verify passed", "own widening refused", "direct critical refused", "widened", "verified after a merge", "verified after a fast-forward", "fork unknown, refused", "moved into OWNS, refused", "ignored file forced in"] }), LIMIT_MS);

const MENDED = {
  "a path moved out by hand and put back as on main is no change": [{ op: "move", from: "infra/x.tf", to: "docs/new.md", staged: false }, { op: "verify", landed: null }, { op: "tidy" }, { op: "submit", boxed: false }],
  "the index alone lacks a path, and nothing is left to commit": [{ op: "work", n: 0 }, { op: "submit", boxed: false }, { op: "move", from: "docs/x.md", to: "rogue.js", staged: true }, { op: "tidy" }, { op: "submit", boxed: false }],
};
test("histories that once broke a gate hold", () => Promise.all(Object.entries(MENDED).map(([what, ops]) => playOwns(ops, () => {}).catch((e) => { throw new Error(what + ": " + e.message); }))), LIMIT_MS);

async function submitter(owns = "src/a.js") {
  const { dir, repo, file, git } = await repoAt("submit-"), ran = join(dir, "ran"), env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, FEED_FILE: file, FEED_AUTHOR: "w1", FEED_LIVE: "", LOOM_NO_NOTIFY: "1", ...who };
  const go = async (...args) => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../cli/main.js"), ...args], { env, cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, out, err };
  };
  expect((await go("post", "--repo", "app", "--title", "Work", "--thread", "T", "--owns", owns)).code).toBe(0);
  const submit = async (...more) => { const r = await go("submit", "T", "-m", "feat: x", "--summary", "done", "--cmd", "touch " + ran, ...more); expect(readdirSync(dir).filter((f) => f.startsWith("loomr-index-"))).toEqual([]); return r; };
  const kinds = () => readEvents(file).map((e) => e.kind);
  return { dir, repo, file, git, go, submit, ran, kinds };
}

test.concurrent("submit sees a path outside OWNS rewritten at its old size within the second the index was written", async () => {
  const r = await submitter(), at = 1_700_000_000, index = join(r.repo, ".git/index"), b = join(r.repo, "src/b.js"), touch = "TZ=UTC touch -t 202311142213.20";
  await r.git("config", "core.trustctime", "false"); await r.git("config", "core.checkStat", "minimal");
  utimesSync(b, at, at); await r.git("update-index", "--refresh"); utimesSync(index, at, at);
  put(r.repo, "src/a.js", "changed\n");
  const was = refOf(r.repo, "main"), got = await r.submit("--pre", "echo z > src/b.js && " + touch + " src/b.js .git/index");
  expect([got.code, got.err, refOf(r.repo, "main"), existsSync(r.ran), r.kinds()]).toEqual([2, expect.stringContaining("  src/b.js\n"), was, false, ["intent"]]);
}, LIMIT_MS);

const nested = async (r, dir) => { await r.git("init", "-q", dir); await gitIn(join(r.repo, dir))("commit", "-q", "--allow-empty", "-m", "inner"); };
const hideIn = { "diff.ignoreSubmodules": (r) => r.git("config", "diff.ignoreSubmodules", "all"), ".gitmodules": async (r) => { put(r.repo, ".gitmodules", '[submodule "vendor"]\n\tpath = vendor\n\turl = ./vendor\n\tignore = all\n'); await r.git("add", "-A"); await r.git("commit", "-q", "-m", "modules"); } };
for (const [where, hide] of Object.entries(hideIn)) test.concurrent("a nested repo outside OWNS is refused by submit and by verify, new or moved, though " + where + " says to ignore it", async () => {
  const r = await submitter();
  await hide(r); await r.git("checkout", "-q", "-b", "wt/t"); await nested(r, "vendor");
  put(r.repo, "src/a.js", "changed\n");
  const refused = async (kinds) => { const was = refOf(r.repo, "wt/t"), got = await r.submit(); expect([got.code, got.err, refOf(r.repo, "wt/t"), r.kinds()]).toEqual([2, expect.stringContaining("  vendor\n"), was, kinds]); };
  const stage = async () => r.git("update-index", "--add", "--cacheinfo", "160000," + await gitIn(join(r.repo, "vendor"))("rev-parse", "HEAD") + ",vendor");
  const byHand = async () => {
    await stage(); await r.git("add", "src/a.js"); await r.git("commit", "-q", "-m", "by hand");
    await r.go("reply", "T", "--kind", "evidence", "--role", "worker", "--cmd", "check", "--exit", "0", "--head", refOf(r.repo, "wt/t"), "done");
    const got = await r.go("verify", "--thread", "T", "--", "touch", r.ran);
    expect([got.code, got.err, existsSync(r.ran)]).toEqual([2, expect.stringContaining("  vendor\n"), false]);
  };
  await refused(["intent"]); await byHand();
  await r.git("update-ref", "refs/heads/main", "HEAD"); await gitIn(join(r.repo, "vendor"))("commit", "-q", "--allow-empty", "-m", "moved"); await stage();
  await refused(["intent", "evidence"]); put(r.repo, "src/a.js", "again\n"); await byHand();
}, LIMIT_MS);

test.concurrent("a nested repo OWNS covers is committed when it alone moved, though git is told to ignore it", async () => {
  const r = await submitter("vendor");
  await nested(r, "vendor"); await r.git("add", "-A"); await r.git("commit", "-q", "-m", "vendor"); await hideIn["diff.ignoreSubmodules"](r);
  const inner = gitIn(join(r.repo, "vendor"));
  await r.git("checkout", "-q", "-b", "wt/t"); await inner("commit", "-q", "--allow-empty", "-m", "moved");
  const got = await r.submit();
  expect([got.code, got.err, await r.git("rev-parse", "wt/t:vendor")]).toEqual([0, "", await inner("rev-parse", "HEAD")]);
}, LIMIT_MS);

test.concurrent("submit in a repo with no commit stops before the check once staging leaves nothing to commit", async () => {
  const r = await submitter();
  await r.git("checkout", "-q", "--orphan", "bare"); await r.git("rm", "-rqf", "."); rmSync(join(r.repo, ".loomr"), { recursive: true, force: true });
  put(r.repo, "src/a.js", "a\n"); await r.git("add", "-A"); rmSync(join(r.repo, "src/a.js"));
  const got = await r.submit();
  expect([got.code, got.err, existsSync(r.ran), r.kinds()]).toEqual([2, expect.stringContaining("nothing to commit and no commit to check"), false, ["intent"]]);
}, LIMIT_MS);

test("a failing history is cut to the operations that break it, and the report names its seed", async () => {
  const play = async (ops) => { const a = ops.findIndex((o) => o.n === 3), b = ops.findLastIndex((o) => o.n === 5); hold(a < 0 || b < a, "three_then_five", a + " " + b); };
  const said = await sweep("demo", { seeds: [1, 2, 3], steps: 40, draw: ({ pick }) => ({ n: pick([1, 2, 3, 4, 5]) }), play, reaches: [] }).catch((e) => e.message);
  expect(said).toContain("breaks three_then_five: 0 1\nsmallest history, 2 of 40 operations:\n  1. {\"n\":3}\n  2. {\"n\":5}\nrerun: LOOMR_PROP_SEED=");
});
