import { existsSync, realpathSync, rmSync } from "node:fs";
import { spawnExec } from "./runtime.js";
import { clip, firstLine } from "../mods/spec01-panel/panel.js";
import { effortArgs } from "./config.js";
import { SAFE_GIT, isPrivateClone } from "./confine.js";
// The worker protocol ships inside the binary: bun build --compile bundles a text import, so no install path is read at run time.
import WORKER_SKILL from "../skills/loomr/SKILL.md" with { type: "text" };

// Each takes (model, prompt, cwd, effort); a null model or effort is the agent's own default (EFFORT_LEVELS in cli/config.js).
export const AGENTS = {
  claude: (model, prompt, _cwd, effort) => ["claude", ...(model ? ["--model", model] : []), ...effortArgs("claude", effort), prompt],
  codex: (model, prompt, _cwd, effort) => ["codex", ...(model ? ["-m", model] : []), ...effortArgs("codex", effort), prompt],
  // AGY asks to trust each new directory, and --dangerously-skip-permissions alone does not answer that (agy 1.5.30).
  // The worktree is trusted through --settings, which lasts for this session and never touches the user's settings.json.
  agy: (model, prompt, cwd, effort) => ["agy", ...(model ? ["--model", model] : []), ...effortArgs("agy", effort), "--settings", JSON.stringify({ trustedWorkspaces: [cwd] }), "--dangerously-skip-permissions", "-i", prompt],
  // Pi asks to trust a directory that has .pi or .agents/skills resources. --approve answers for this run only and loads
  // them; --no-approve would skip the prompt too, but leave the worker without the repo's own skills and settings.
  pi: (model, prompt, _cwd, effort) => ["pi", ...(model ? ["--model", model] : []), ...effortArgs("pi", effort), "--approve", prompt],
};
export const DEFAULT_ACCEPT = "Post evidence for each acceptance criterion in the thread.";
// skills/loomr/SKILL.md is manual-load (disable-model-invocation), so every launched worker gets its body here instead, whatever the engine.
export const WORKER_PROTOCOL = WORKER_SKILL.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
export const slugOf = (thread) => thread.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "thread";
export const nameOf = (thread) => slugOf(thread).slice(0, 32).replace(/-+$/, "");
// Same-repo door numbers for a new worker: parent, then needs, then verified-or-evidenced siblings (newest first). No bodies, no cross-repo, no retired threads.
export function relatedThreads(target, threads, limit = 3) {
  const byId = new Map(threads.map((t) => [t.thread, t]));
  const ok = (t) => t && t.repo === target.repo && t.thread !== target.thread && !t.retired;
  const out = [], seen = new Set();
  const add = (rel, t) => { if (out.length < limit && ok(t) && !seen.has(t.thread)) { seen.add(t.thread); out.push({ rel, thread: t.thread, title: t.title ?? "", status: t.status ?? null }); } };
  if (target.parent_thread) add("parent", byId.get(target.parent_thread));
  for (const id of target.needs ?? []) add("needs", byId.get(id));
  if (target.parent_thread) threads
    .filter((t) => t.parent_thread === target.parent_thread && (t.verified || t.evidence_head))
    .sort((a, b) => String(b.updated ?? "").localeCompare(String(a.updated ?? "")))
    .forEach((t) => add("sibling", t));
  return out;
}
export const relatedLines = (related) => related.length ? ["Related threads (loomr show <ID> as needed):", ...related.map((r) => "- [" + r.rel + "] " + r.thread + ": " + r.title)] : [];
// Failed paths recorded on the thread: the last 5, one bounded line each; loomr show lists them all.
export const deadEndLines = (deadEnds) => deadEnds.length ? ["Dead ends (do NOT retry these failed paths):", ...deadEnds.slice(-5).map((d) => "- " + clip(d.text, 500))] : [];
// Prefix-cache layout: the immutable protocol leads, byte-identical for every worker; per-thread fields follow it.
export const firstPrompt = (thread, accept, related = [], deadEnds = []) => [
  WORKER_PROTOCOL,
  "You are the worker for thread " + thread + "." + (accept && accept !== DEFAULT_ACCEPT ? " Note: " + accept : ""),
  "Run loomr show " + thread + " first. Non-blocking environment or tool fault: log it with harness-friction --tool <name> \"<symptom>\" and keep going.",
  ...relatedLines(related),
  ...deadEndLines(deadEnds),
].join("\n");

const git = (dir, args) => spawnExec(["git", "-C", dir, ...args]);

export async function gitRoot(dir) {
  const r = await git(dir, ["rev-parse", "--show-toplevel"]);
  return r.code === 0 ? realpathSync(r.stdout.trim()) : null;
}

export async function ensureWorktree(repo, thread) {
  const slug = slugOf(thread), worktree = repo + "-" + slug, branch = "wt/" + slug;
  if ((await git(repo, ["worktree", "list", "--porcelain"])).stdout.split("\n").includes("worktree " + worktree)) return { worktree, branch, created: false };
  const hasBranch = (await git(repo, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch])).code === 0;
  const added = await git(repo, ["worktree", "add", ...(hasBranch ? [worktree, branch] : ["-b", branch, worktree])]);
  if (added.code !== 0) throw new Error("git worktree add " + worktree + " failed: " + firstLine(added.stderr || added.stdout));
  return { worktree, branch, created: true, newBranch: !hasBranch };
}

export async function dropWorktree(repo, { worktree, branch, created, newBranch }) {
  if (!created) return;
  await git(repo, ["worktree", "remove", "--force", worktree]);
  if (newBranch) await git(repo, ["branch", "-D", branch]);
}

// An autonomous attempt's own checkout: a clone of base with its objects copied, not linked, so it shares no file of the
// repo's .git, and on its own branch. loomr.clone marks it as one, for retire. An existing clone is reused.
export async function ensureClone(repo, thread, { branch = "wt/" + slugOf(thread), base = "main" } = {}) {
  const dir = repo + "-" + slugOf(thread);
  if (existsSync(dir)) {
    if (!isPrivateClone(dir)) throw new Error(dir + " exists and is not a private clone");
    return { dir, branch, created: false };
  }
  const cloned = await spawnExec(["git", ...SAFE_GIT, "clone", "-q", "--no-hardlinks", "--no-tags", "-b", base, "--", repo, dir]);
  if (cloned.code !== 0) throw new Error("git clone " + repo + " failed: " + firstLine(cloned.stderr || cloned.stdout));
  for (const args of [["config", "loomr.clone", "true"], ["checkout", "-q", "-b", branch]]) {
    const r = await spawnExec(["git", ...SAFE_GIT, "-C", dir, ...args]);
    if (r.code !== 0) { dropClone(dir); throw new Error("git " + args.join(" ") + " in " + dir + " failed: " + firstLine(r.stderr || r.stdout)); }
  }
  return { dir, branch, created: true };
}

// Removes a private clone, and nothing that is not one. true when it removed it.
export function dropClone(dir) {
  if (!isPrivateClone(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}
