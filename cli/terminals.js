// Live terminals as hc sees them: the list, the repo each one is filed under, and the live Leads among them.
import { basename, dirname, isAbsolute, join } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { spawnExec } from "./runtime.js";
import { customNames, guardedTerminals, terminalMarkers } from "./registry.js";
import { readEvents, foldThreads, repoOfCwd, DEFAULT_FILE } from "./ledger.js";
import { REPO_RE } from "./chat.js";

export const SHELLS = new Set(["zsh", "bash", "fish", "sh", "shell", "nu", "pwsh", "tmux"]);
export const bare = (a) => String(a ?? "").replace(/^hc:/, "");

// hc ls --json → its terminal list; a missing or failing hc reads as no terminals.
export async function hcTerminals(exec = spawnExec) {
  const r = await exec(["hc", "ls", "--json"]).catch(() => null);
  if (r?.code !== 0) return [];
  try { const l = JSON.parse(r.stdout).terminals; return Array.isArray(l) ? l : []; } catch { return []; }
}

// A lead's custom name: the one on its marker, else the name Herdr has for the terminal when a person gave it one
// (not its address, a number, or just the agent's own name). null for none.
const GENERIC = new Set([...SHELLS, "antigravity", "agy", "claude code", "claude-code", "claude", "codex", "pi", "agent", "terminal"]);
function customName(t, names) {
  const id = bare(t.address), own = String(t.name ?? "").trim(), low = own.toLowerCase();
  const plain = !own || bare(low) === id.toLowerCase() || /^(hc:)?t?\d+$/.test(low) || GENERIC.has(low) || low === String(t.agent ?? "").toLowerCase();
  return names.get(id) ?? (plain ? null : own);
}

// A terminal's repo is a stable identity: the key its threads, Leads, Chat and /api/orch are filed under. Herdr's workspace
// name (the first segment of `where`) is only a label a person renames at will (spaces, CJK, anything): it is
// kept apart as `workspace`, and names the repo only when nothing else can, made to fit REPO_RE, else no repo at all.
export const workspaceOf = (t) => String(t?.where ?? "").split(" / ")[0].trim() || null;
const fit = (r) => (typeof r === "string" && REPO_RE.test(r) ? r : null);
const slug = (s) => fit(String(s ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64).replace(/-+$/, ""));

// The name of the git checkout a folder is in: a linked worktree's main checkout, else the checkout itself; null outside one.
// It only reads `.git` on the way up.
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

// One resolver for every reader of hc's terminals (serve's /api/state, the Lead list): t → { repo, thread, workspace }.
// `threads`: the folded snapshots; the newest unretired one bound to a terminal owns it. `terminals`: hc's list, for parents.
// The repo, the first that fits REPO_RE: the owning thread's; a Lead's marker (its `repo`, else its `cwd`), as hc's `cwd` is
// where the terminal opened and goes stale once the Lead moves; hc's `cwd` when it is in a repo a thread uses (its deepest
// such segment) or in a git checkout; the parent terminal's repo; hc's `cwd` folder name; the workspace name last.
export function terminalRepos({ file = null, threads = [], terminals = [] } = {}) {
  const known = new Set(threads.map((t) => t.repo).filter(Boolean)), owner = new Map(), marks = new Map(), byId = new Map(), memo = new Map();
  for (const t of threads) {
    if (t.retired || !t.terminal) continue;
    const id = bare(t.terminal), o = owner.get(id);
    if (!o || String(t.updated) >= String(o.updated)) owner.set(id, t);
  }
  for (const m of file ? terminalMarkers(file) : []) {
    const id = bare(m.terminal), o = marks.get(id);
    if (!o || String(m.ts ?? "") >= String(o.ts ?? "")) marks.set(id, m);
  }
  for (const t of terminals) if (t?.address) byId.set(bare(t.address), t);
  const dir = (cwd) => (typeof cwd === "string" && cwd ? fit(repoOfCwd(cwd, known)) ?? fit(gitRepoName(cwd)) : null);
  const named = (cwd) => (typeof cwd === "string" && cwd ? fit(basename(cwd)) : null);
  const markOf = (t) => marks.get(bare(t.address)) ?? (t.name != null ? marks.get(bare(t.name)) : null);
  const repoOf = (t, seen) => {
    const id = bare(t.address);
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return null;
    seen.add(id);
    const m = markOf(t), up = t.parent != null ? byId.get(bare(t.parent)) : null;
    const r = owner.get(id)?.repo || fit(m?.repo) || dir(m?.cwd) || named(m?.cwd) || dir(t.cwd) || (up ? repoOf(up, seen) : null) || named(t.cwd) || slug(workspaceOf(t));
    memo.set(id, r);
    return r;
  };
  return (t) => ({ repo: repoOf(t, new Set()), thread: owner.get(bare(t.address))?.thread ?? null, workspace: workspaceOf(t) });
}

// Live Herdr leads: live, top-level (no parent), a real agent (not a shell), not a dispatched worker's terminal.
// A guarded terminal (.state/orchestrators/* marker) always counts and sorts first; then working before idle, then busiest.
// `name` is Herdr's own; `custom_name` is there only for a named one.
export async function listLiveOrchestrators({ file = DEFAULT_FILE, env = process.env, exec = spawnExec, repo = null, terminals = null } = {}) {
  try {
    const list = terminals ?? (await hcTerminals(exec));
    const guarded = new Set([...(file ? guardedTerminals(file) : [])].map(bare));
    const names = file ? customNames(file) : new Map();
    let threads = [];
    if (file) { try { threads = foldThreads(await readEvents(file)); } catch {} }
    const workers = new Set(threads.filter((t) => !t.retired && t.terminal).map((t) => bare(t.terminal))), identity = terminalRepos({ file, threads, terminals: list });
    const out = [];
    for (const t of list) {
      if (t?.state !== "live" || !t.address || t.parent) continue;
      const id = bare(t.address), agent = t.agent ? String(t.agent) : null, g = guarded.has(id) || (t.name != null && guarded.has(bare(t.name)));
      if (!g && (!agent || SHELLS.has(agent.toLowerCase()) || workers.has(id))) continue;
      const { repo: r, workspace } = identity(t);
      if (repo && r !== repo) continue;
      const custom = customName(t, names);
      out.push({ terminal: id, repo: r, workspace, cwd: t.cwd ?? null, agent, name: t.name ?? null, status: t.status ?? null, guarded: g, turn: Number.isFinite(t.turn) ? t.turn : null, ...(custom ? { custom_name: custom } : {}) });
    }
    const busy = (o) => (o.status === "working" ? 1 : 0);
    return out.sort((a, b) => Number(b.guarded) - Number(a.guarded) || busy(b) - busy(a) || (b.turn ?? 0) - (a.turn ?? 0) || a.terminal.localeCompare(b.terminal));
  } catch { return []; }
}
