import { basename, dirname, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { readFileSync, statSync } from "node:fs";
import { makeRuntime, NoAnswer, noAnswer, spawnExec } from "./runtime.js";
import { readWorkspaceRoot } from "./config.js";
import { customNames, guardedTerminals, leadMarks, terminalMarkers } from "./registry.js";
import { readThreads, repoOfCwd, DEFAULT_FILE } from "./ledger.js";
import { REPO_RE } from "./chat.js";

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "shell", "nu", "pwsh", "tmux"]);
export const isShell = (agent) => !agent || SHELLS.has(String(agent).toLowerCase());
export const bare = (a) => String(a ?? "").replace(/^hc:/, "");

export const queryHc = (exec = spawnExec) => makeRuntime("hc", { exec }).query();
export const hcTerminals = (exec = spawnExec) => makeRuntime("hc", { exec }).rows();

const GENERIC = new Set([...SHELLS, "antigravity", "agy", "claude code", "claude-code", "claude", "codex", "pi", "agent", "terminal"]);
function customName(t, names) {
  const id = bare(t.address), own = String(t.name ?? "").trim(), low = own.toLowerCase();
  const plain = !own || bare(low) === id.toLowerCase() || /^(hc:)?t?\d+$/.test(low) || GENERIC.has(low) || low === String(t.agent ?? "").toLowerCase();
  return names.get(id) ?? (plain ? null : own);
}

export const workspaceOf = (t) => String(t?.where ?? "").split(" / ")[0].trim() || null;
const fit = (r) => (typeof r === "string" && REPO_RE.test(r) ? r : null);
const slug = (s) => fit(String(s ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64).replace(/-+$/, ""));

export function gitRepoName(dir) {
  if (typeof dir !== "string" || !isAbsolute(dir)) return null;
  for (let d = dir; ; d = dirname(d)) {
    let st = null;
    try { st = statSync(join(d, ".git")); } catch {}
    if (st?.isDirectory()) return basename(d) || null;
    if (st?.isFile()) {
      let to = null;
      try { to = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(d, ".git"), "utf8"))?.[1]?.trim() ?? null; } catch {}
      const main = to && /^(.*)\/\.git\/worktrees\/[^/]+\/?$/.exec(isAbsolute(to) ? to : join(d, to))?.[1];
      return basename(main || d) || null;
    }
    if (d === dirname(d)) return null;
  }
}

export function homeCheckouts(env, repo) {
  let root = null;
  try { root = readWorkspaceRoot(env); } catch {}
  return [root && join(root, repo), join(env.HOME || homedir(), repo)].filter((dir) => dir && gitRepoName(dir) === repo);
}

export async function checkoutOf({ file, repo, env, exec }) {
  const here = (dir) => gitRepoName(dir) === repo;
  const trees = readThreads(file).filter((t) => t.repo === repo && t.worktree).sort((a, b) => (a.dispatched_at < b.dispatched_at ? 1 : -1)).map((t) => t.worktree);
  const seen = trees.some(here) ? null : await queryHc(exec);
  const dir = trees.find(here) ?? seen.list.map((t) => t.cwd).find(here) ?? homeCheckouts(env, repo)[0];
  if (!dir && !seen.ok) throw new NoAnswer(noAnswer("hc", seen.why));
  if (!dir) return null;
  const r = await exec(["git", "-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]).catch(() => null), common = r?.code === 0 ? String(r.stdout).trim() : "";
  return common.endsWith("/.git") ? dirname(common) : dir;
}

function newestMarks(file) {
  const marks = new Map();
  for (const m of file ? terminalMarkers(file) : []) {
    const id = bare(m.terminal), o = marks.get(id);
    if (!o || String(m.ts ?? "") >= String(o.ts ?? "")) marks.set(id, m);
  }
  return marks;
}
const markOf = (marks, t) => marks.get(bare(t.address)) ?? (t.name != null ? marks.get(bare(t.name)) : null);
const word = (v) => (typeof v === "string" && v ? v : null);

export function terminalRepos({ file = null, threads = [], terminals = [] } = {}) {
  const known = new Set(threads.map((t) => t.repo).filter(Boolean)), owner = new Map(), marks = newestMarks(file), byId = new Map(), memo = new Map();
  for (const t of threads) {
    if (t.retired || !t.terminal) continue;
    const id = bare(t.terminal), o = owner.get(id);
    if (!o || String(t.updated) >= String(o.updated)) owner.set(id, t);
  }
  for (const t of terminals) if (t?.address) byId.set(bare(t.address), t);
  const dir = (cwd) => (typeof cwd === "string" && cwd ? fit(repoOfCwd(cwd, known)) ?? fit(gitRepoName(cwd)) : null);
  const named = (cwd) => (typeof cwd === "string" && cwd ? fit(basename(cwd)) : null);
  const repoOf = (t, seen) => {
    const id = bare(t.address);
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return null;
    seen.add(id);
    const m = markOf(marks, t), up = t.parent != null ? byId.get(bare(t.parent)) : null;
    const r = owner.get(id)?.repo || fit(m?.repo) || dir(m?.cwd) || named(m?.cwd) || dir(t.cwd) || (up ? repoOf(up, seen) : null) || named(t.cwd) || slug(workspaceOf(t));
    memo.set(id, r);
    return r;
  };
  return (t) => {
    const held = owner.get(bare(t.address));
    return { repo: repoOf(t, new Set()), thread: held?.thread ?? null, workspace: workspaceOf(t), ...(held?.dispatcher_terminal ? { dispatcher: bare(held.dispatcher_terminal) } : {}) };
  };
}

export function mapTerminals(list, identity) {
  const out = [];
  for (const t of list) {
    if (t?.state !== "live" || !t.address) continue;
    const { repo, thread, workspace, dispatcher } = identity(t);
    out.push({ address: t.address, name: t.name ?? null, agent: t.agent ?? null, state: t.state, status: t.status ?? null, parent: t.parent ?? null, cwd: t.cwd ?? null, where: t.where ?? null, turn: t.turn ?? null, repo, workspace, thread, ...(dispatcher ? { dispatcher } : {}) });
  }
  return out;
}

export async function listLiveOrchestrators({ file = DEFAULT_FILE, env = process.env, exec = spawnExec, repo = null, terminals = null } = {}) {
  const list = terminals ?? (await hcTerminals(exec));
  const guarded = new Set([...(file ? guardedTerminals(file) : [])].map(bare));
  const names = file ? customNames(file) : new Map(), marks = newestMarks(file), held = file ? leadMarks(file) : new Map();
  let threads = [];
  if (file) { try { threads = readThreads(file); } catch {} }
  const workers = new Set(threads.filter((t) => !t.retired && t.terminal).map((t) => bare(t.terminal))), identity = terminalRepos({ file, threads, terminals: list });
  const out = [];
  for (const t of list) {
    if (t?.state !== "live" || !t.address || t.parent) continue;
    const id = bare(t.address), agent = t.agent ? String(t.agent) : null, g = guarded.has(id) || (t.name != null && guarded.has(bare(t.name)));
    if (!g && (isShell(agent) || workers.has(id))) continue;
    const { repo: r, workspace } = identity(t);
    if (repo && r !== repo) continue;
    const custom = customName(t, names), mark = markOf(marks, t), model = word(mark?.model), effort = word(mark?.effort), lead = markOf(held, t), scope = word(lead?.scope);
    out.push({ terminal: id, repo: r, workspace, cwd: t.cwd ?? null, agent, name: t.name ?? null, status: t.status ?? null, guarded: g, turn: Number.isFinite(t.turn) ? t.turn : null, ...(custom ? { custom_name: custom } : {}), ...(scope ? { scope } : {}), ...(lead?.primary === true ? { primary: true } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
  }
  const busy = (o) => (o.status === "working" ? 1 : 0), main = (o) => (o.primary ? 1 : 0);
  return out.sort((a, b) => Number(b.guarded) - Number(a.guarded) || main(b) - main(a) || busy(b) - busy(a) || (b.turn ?? 0) - (a.turn ?? 0) || a.terminal.localeCompare(b.terminal));
}
