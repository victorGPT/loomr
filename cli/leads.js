import { basename, isAbsolute, join, resolve } from "node:path";
import { lstatSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { look, readThreads } from "./ledger.js";
import { makeRuntime, selfArgv } from "./runtime.js";
import { cleanScope, primaryTerminal, scopeTerminal, terminalMarkers, validSession } from "./registry.js";
import { bare, gitRepoName, hcTerminals, homeCheckouts, listLiveOrchestrators, SHELLS } from "./terminals.js";
import { readWorkspaceRoot } from "./config.js";
import { initContract } from "./contract.js";
import { kvAll, kvPut } from "./store.js";
import { REPO_RE } from "./chat.js";
import { nameOf } from "./launch.js";
import { isDir } from "./skills.js";
import { isValidWorkspaceSlug, WORKSPACE_SLUG_RE } from "../core/herd.js";

const DIRS = "workspace_dir";
const statOf = (p) => { try { return lstatSync(p); } catch { return null; } };
const folder = (p) => typeof p === "string" && isAbsolute(p) && !p.includes("\0") && isDir(p);
const flag = (v) => v === undefined || typeof v === "boolean";
const refuse = (code, error, more = {}) => ({ ok: false, code, error, ...more });
const rememberDir = (file, repo, dir) => kvPut(file, DIRS, repo, { repo, dir, ts: new Date().toISOString() });

function liveIds(terminals) {
  const live = new Set();
  for (const t of terminals ?? []) if (t?.state === "live") for (const id of [t.address, t.name]) if (id) live.add(bare(id));
  return live;
}

function workersOf({ repo, leads, threads, terminals }) {
  const live = liveIds(terminals), heads = new Set(leads.map(bare)), out = new Set();
  for (const t of threads) if (t.repo === repo && !t.retired && t.terminal && live.has(bare(t.terminal)) && !heads.has(bare(t.terminal))) out.add(bare(t.terminal));
  for (const t of terminals ?? []) {
    if (t?.state !== "live" || !t.address || !t.parent || !heads.has(bare(t.parent)) || heads.has(bare(t.address))) continue;
    if (t.agent && !SHELLS.has(String(t.agent).toLowerCase())) out.add(bare(t.address));
  }
  return [...out].sort();
}

function dirCandidates({ file, env, repo }) {
  const kept = kvAll(file, DIRS).filter((x) => x?.repo === repo).map((x) => x.dir);
  const marked = terminalMarkers(file).filter((m) => m.repo === repo && m.cwd).sort((a, b) => String(b.ts ?? "").localeCompare(String(a.ts ?? ""))).map((m) => m.cwd);
  return [...kept, ...marked, ...homeCheckouts(env, repo)];
}

export async function workspaceList({ file, env, exec, terminals, leads = null }) {
  const { threads, filed } = look(file, (feed) => ({ threads: feed.threads(), filed: feed.filedRepos() }));
  const orchs = (leads ?? (await listLiveOrchestrators({ file, env, exec, terminals }))).filter((o) => o.guarded && o.repo);
  const kept = kvAll(file, DIRS).map((x) => x?.repo).filter(Boolean);
  const repos = new Set([...filed, ...kept, ...orchs.map((o) => o.repo)].filter((r) => REPO_RE.test(r)));
  const out = [];
  for (const repo of [...repos].sort()) {
    const mine = orchs.filter((o) => o.repo === repo), ids = mine.map((o) => o.terminal);
    const dir = mine.map((o) => o.cwd).find(folder) ?? dirCandidates({ file, env, repo }).find(folder) ?? null;
    if (!dir && !mine.length) continue;
    out.push({ repo, dir, active: mine.length > 0, leads: ids, workers: mine.length ? workersOf({ repo, leads: ids, threads, terminals }).length : 0 });
  }
  return out;
}

function freeName(repo, terminals) {
  const taken = liveIds(terminals), base = nameOf("lead-" + repo);
  for (let n = 1; ; n++) {
    const tail = n === 1 ? "" : "-" + n, name = base.slice(0, 32 - tail.length).replace(/-+$/, "") + tail;
    if (!taken.has(name)) return name;
  }
}

async function launchLead({ env, exec, terminals, repo, dir, vars = [], args }) {
  const argv = [...(vars.length ? ["env", ...vars] : []), ...selfArgv(), "lead", "--dir", dir, "--repo", repo, ...args];
  return makeRuntime("hc", { env, exec }).launch({ cwd: dir, argv, label: "lead-" + repo, name: freeName(repo, terminals) });
}

export async function launchPeer({ file, env, exec, repo, dir, agent, model = null, effort = null, name = null, scope = null, brief = null }) {
  const args = ["--force", "--agent", agent, ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...(name ? ["--name=" + name] : []), ...(scope ? ["--scope=" + scope] : []), ...(brief ? ["--brief=" + brief] : [])];
  const r = await launchLead({ env, exec, terminals: await hcTerminals(exec), repo, dir, vars: env.FEED_FILE ? ["FEED_FILE=" + resolve(file)] : [], args });
  return r.ok ? { ok: true, repo, dir, terminal: r.id, name, scope } : refuse(502, "the Lead of " + repo + " did not start: " + r.note);
}

async function markLead({ file, env, exec, terminal, terminals = null }, mark, unmarked = null) {
  const id = bare(terminal);
  if (!validSession(id)) return refuse(400, "not a terminal id: " + terminal, { terminal: id });
  const live = (await listLiveOrchestrators({ file, env, exec, terminals })).some((o) => o.guarded && o.terminal === id), done = live && mark(id);
  return done ? { ok: true, ...done, terminal: id } : refuse(404, live && unmarked ? id + unmarked : "no live guarded lead in hc: " + id, { terminal: id });
}
export async function scopeLead({ scope, ...at }) {
  let text;
  try { text = cleanScope(scope); } catch (e) { return refuse(400, e.message); }
  return markLead(at, (id) => scopeTerminal(at.file, id, text) && { scope: text || null });
}
export const primaryLead = (at) => markLead(at, (id) => { const repo = primaryTerminal(at.file, id); return repo && { repo }; }, " has no repo on its marker: start it with loomr lead, which records one");

export async function closeLead({ file, env, exec, terminal }) {
  const id = bare(terminal), leads = (await listLiveOrchestrators({ file, env, exec })).filter((o) => o.guarded), own = leads.find((o) => o.terminal === id);
  if (!own) return refuse(404, id + " is not a live Lead in hc: nothing was closed");
  const r = await makeRuntime("hc", { env, exec }).close(id);
  if (!r.ok) return refuse(502, "hc could not stop " + id + ": " + r.note);
  if (own.repo && folder(own.cwd) && !leads.some((o) => o !== own && o.repo === own.repo)) rememberDir(file, own.repo, own.cwd);
  return { ok: true, repo: own.repo, terminal: id, name: own.custom_name ?? null };
}

async function createDir({ env, exec, slug }) {
  let root;
  try { root = readWorkspaceRoot(env); } catch (e) { return refuse(500, String(e?.message ?? e)); }
  mkdirSync(root, { recursive: true });
  const realRoot = realpathSync(root), dir = join(root, slug), st = statOf(dir);
  if (st?.isSymbolicLink()) return refuse(409, dir + " is a symbolic link: nothing was changed");
  if (st && !st.isDirectory()) return refuse(409, dir + " exists and is not a folder: nothing was changed");
  if (st && readdirSync(dir).length) return refuse(409, dir + " exists and is not empty: open it as an existing folder instead");
  if (!st) mkdirSync(dir);
  if (realpathSync(dir) !== join(realRoot, slug)) return refuse(409, dir + " does not sit right under " + root + ": nothing more was done");
  const git = await exec(["git", "init", "--quiet", "--", dir]).catch((e) => ({ code: 127, stderr: String(e?.message ?? e) }));
  if (git.code !== 0 || !statOf(join(dir, ".git"))) return refuse(500, "git init " + dir + " failed: " + String(git.stderr || git.stdout || "exit " + git.code).trim());
  const init = initContract(dir);
  if (!init.ok) return refuse(500, "loomr init " + dir + " failed: " + init.error);
  return { ok: true, dir };
}

export async function openWorkspace({ file, env, exec, terminals, input }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return refuse(400, "open needs a JSON object body");
  const { create, slug, repo: named, dir: given, resume, force } = input;
  if (!flag(resume) || !flag(force) || !flag(create)) return refuse(400, "resume, force and create are booleans when set");
  if (create && (named !== undefined || given !== undefined)) return refuse(400, "a new workspace takes {create: true, slug}, with no repo or dir");
  if (create && !isValidWorkspaceSlug(slug)) return refuse(400, "slug must match " + WORKSPACE_SLUG_RE.source);
  if (!create && named === undefined && given === undefined) return refuse(400, "open needs {repo}, {dir} or {create: true, slug}");
  if (named !== undefined && (typeof named !== "string" || !REPO_RE.test(named))) return refuse(400, "repo must match " + REPO_RE.source);
  if (given !== undefined && (typeof given !== "string" || !isAbsolute(given) || given.includes("\0"))) return refuse(400, "dir must be an absolute path");
  const known = await workspaceList({ file, env, exec, terminals });
  let repo = create ? slug : named, dir = given === undefined ? null : resolve(given);
  if (create && known.some((w) => w.repo === repo)) return refuse(409, "a workspace named " + repo + " exists: open it instead");
  if (dir && !folder(dir)) return refuse(404, "not a folder: " + dir);
  if (dir && !repo) repo = gitRepoName(dir) ?? basename(dir);
  if (!REPO_RE.test(repo ?? "")) return refuse(400, "cannot name a workspace for " + dir + ": pass repo matching " + REPO_RE.source);
  const here = known.find((w) => w.repo === repo);
  if (here?.active && !force) return refuse(409, repo + " already has a live Lead: " + here.leads.join(", "), { leads: here.leads });
  if (!create && !dir) dir = here?.dir ?? null;
  if (!create && !dir) return refuse(404, "no checkout of " + repo + " is known: open it by its folder");
  if (create) {
    const made = await createDir({ env, exec, slug });
    if (!made.ok) return made;
    dir = made.dir;
  }
  const r = await launchLead({ env, exec, terminals, repo, dir, args: [...(force ? ["--force"] : []), ...(resume ? ["--resume"] : [])] });
  if (!r.ok) return refuse(502, "the Lead of " + repo + " did not start: " + r.note);
  rememberDir(file, repo, dir);
  return { ok: true, repo, dir, terminal: r.id, created: create === true, resumed: resume === true };
}

export async function closeWorkspace({ file, env, exec, terminals, input }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return refuse(400, "close needs a JSON object body");
  const { repo, stopWorkers } = input;
  if (typeof repo !== "string" || !REPO_RE.test(repo)) return refuse(400, "repo must match " + REPO_RE.source);
  if (!flag(stopWorkers)) return refuse(400, "stopWorkers is a boolean when set");
  const orchs = (await listLiveOrchestrators({ file, env, exec, terminals })).filter((o) => o.guarded && o.repo === repo);
  if (!orchs.length) return refuse(409, repo + " has no live Lead: it is closed already");
  const leads = orchs.map((o) => o.terminal), workers = workersOf({ repo, leads, threads: readThreads(file), terminals });
  const dir = orchs.map((o) => o.cwd).find(folder);
  if (dir) rememberDir(file, repo, dir);
  const hc = makeRuntime("hc", { env, exec }), stop = async (ids) => {
    const done = [], failed = [];
    for (const id of ids) { const r = await hc.close(id); if (r.ok) done.push(id); else failed.push(id + ": " + r.note); }
    return { done, failed };
  };
  const lead = await stop(leads), crew = stopWorkers === true ? await stop(workers) : { done: [], failed: [] };
  const out = { repo, stoppedLeads: lead.done, stoppedWorkers: crew.done, keptWorkers: stopWorkers === true ? [] : workers };
  const failed = [...lead.failed, ...crew.failed];
  return failed.length ? refuse(502, "hc could not stop " + failed.join("; "), out) : { ok: true, ...out };
}
