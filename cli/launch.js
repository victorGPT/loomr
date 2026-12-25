import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnExec } from "./runtime.js";
import { clip, firstLine, oneLine } from "../core/view.js";
import { CONTRACT_PATH, coversPath, criticalOwned } from "../core/contract.js";
import { effortArgs } from "./config.js";
import { SAFE_GIT } from "./confine.js";
import { loadContract } from "./contract.js";
import WORKER_SKILL from "../skills/loomr/SKILL.md" with { type: "text" };

export const AGENTS = {
  claude: (model, prompt, cwd, effort, checkout = cwd) => ["claude", ...(checkout === cwd ? [] : ["--add-dir", checkout]), ...(model ? ["--model", model] : []), ...effortArgs("claude", effort), "--dangerously-skip-permissions", prompt],
  codex: (model, prompt, cwd, effort, checkout = cwd, writes = false) => ["codex", ...(writes && checkout !== cwd ? ["--add-dir", checkout] : []), ...(model ? ["-m", model] : []), ...effortArgs("codex", effort), "--ask-for-approval", "never", prompt],
  agy: (model, prompt, cwd, effort, checkout = cwd) => ["agy", ...(model ? ["--model", model] : []), ...effortArgs("agy", effort), "--settings", JSON.stringify({ trustedWorkspaces: [...new Set([cwd, checkout])] }), "--dangerously-skip-permissions", "-i", prompt],
  pi: (model, prompt, _cwd, effort) => ["pi", ...(model ? ["--model", model] : []), ...effortArgs("pi", effort), "--approve", prompt],
};
export const DEFAULT_ACCEPT = "Post evidence for each acceptance criterion in the thread.";
export const WORKER_PROTOCOL = WORKER_SKILL.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
export const slugOf = (thread) => thread.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "thread";
export const nameOf = (thread) => slugOf(thread).slice(0, 32).replace(/-+$/, "");
export const RECALL = { days: 60, max: 3, chars: 300 };
const overlaps = (owns, t) => (t.owns ?? []).some((p) => owns.some((o) => coversPath(o, p) || coversPath(p, o)));
const recallLine = (r) => "- [" + r.thread + "] " + r.text;
export function recallDeadEnds(target, threads, now = Date.now()) {
  const owns = target.owns ?? [];
  if (!owns.length) return [];
  const since = now - RECALL.days * 86400000, seen = new Set((target.dead_ends ?? []).map((d) => oneLine(d.text)));
  const picks = threads
    .filter((t) => t.repo === target.repo && t.thread !== target.thread && t.dead_ends?.length && overlaps(owns, t))
    .flatMap((t) => t.dead_ends.filter((d) => Date.parse(d.ts) >= since).map((d) => ({ rel: "dead_end", thread: t.thread, title: t.title ?? "", status: t.status ?? null, ts: d.ts, text: oneLine(d.text) })))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  const out = [];
  let left = RECALL.chars;
  for (const p of picks) {
    if (out.length >= RECALL.max) break;
    if (seen.has(p.text)) continue;
    const room = left - recallLine({ ...p, text: "" }).length - 1;
    if (room < 16) break;
    const r = { rel: p.rel, thread: p.thread, title: p.title, status: p.status, text: clip(p.text, room) };
    seen.add(p.text); out.push(r); left -= recallLine(r).length + 1;
  }
  return out;
}
export function relatedThreads(target, threads, limit = 3, now = Date.now(), { includeDeadEnds = true } = {}) {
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
  return includeDeadEnds ? [...out, ...recallDeadEnds(target, threads, now)] : out;
}
export const ownsLines = (owns) => (owns?.length ? ["OWNS: " + owns.join(", ")] : []);
export const relatedLines = (related) => {
  const doors = related.filter((r) => r.rel !== "dead_end");
  return doors.length ? ["Related threads (loomr show <ID> as needed):", ...doors.map((r) => "- [" + r.rel + "] " + r.thread + ": " + r.title)] : [];
};
export const deadEndLines = (deadEnds, recalled = []) => deadEnds.length || recalled.length ? ["Dead ends (do NOT retry these failed paths):", ...deadEnds.slice(-5).map((d) => "- " + clip(d.text, 500)), ...recalled.map(recallLine)] : [];
export const skillLines = (skills) => (skills.length ? ["Skills of your worker profile: read each file in full before you start, then follow it.", ...skills.map((f) => "- " + f)] : []);
export const checkoutLines = (checkout, branch = null) => (checkout && branch ? ["The repo is checked out at " + checkout + ", on your own branch " + branch + ": this is the main checkout, not a worktree, and you may write there. You start in an empty directory inside it, which keeps your session apart from the lead's: cd to " + checkout + " first and work there. Commit on " + branch + " only and never switch branches; main, .git/config, hooks and the contract's critical paths are read-only. Need one of those: raise blocked."] : checkout ? ["The repo is checked out at " + checkout + ". You start in an empty directory inside it, which keeps your session apart from the lead's: take every path from " + checkout + ", read anything there and change nothing."] : []);
export const firstPrompt = (thread, accept, related = [], deadEnds = [], owns = null, skills = [], checkout = null, branch = null) => [
  WORKER_PROTOCOL,
  "You are the worker for thread " + thread + "." + (accept && accept !== DEFAULT_ACCEPT ? " Note: " + accept : ""),
  "Run loomr show " + thread + " first. Non-blocking environment or tool fault: log it with harness-friction --tool <name> \"<symptom>\" and keep going.",
  ...checkoutLines(checkout, branch),
  ...ownsLines(owns),
  ...relatedLines(related),
  ...deadEndLines(deadEnds, related.filter((r) => r.rel === "dead_end")),
  ...skillLines(skills),
].join("\n");

const git = (dir, args) => spawnExec(["git", "-C", dir, ...args]);

export async function gitRoot(dir) {
  const r = await git(dir, ["rev-parse", "--show-toplevel"]);
  return r.code === 0 ? realpathSync(r.stdout.trim()) : null;
}

export async function mainCheckout(dir, run = git) {
  const r = await run(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), common = r.code === 0 ? String(r.stdout).trim() : "";
  if (common.endsWith("/.git")) return realpathSync(dirname(common));
  return common ? gitRoot(dir) : null;
}

export function seatDir(checkout, workspace) {
  const dir = join(checkout, ".loomr", workspace);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const branchOf = (thread) => "wt/" + slugOf(thread);
export const hostGit = (dir, args) => ["git", "-C", dir, ...SAFE_GIT, "-c", "status.showUntrackedFiles=normal", ...args];
const calm = (dir, args) => spawnExec(hostGit(dir, args));
const hasRef = async (dir, ref) => (await calm(dir, ["rev-parse", "--verify", "--quiet", ref])).code === 0;
export const MAIN = "refs/heads/main", ORIGIN = "refs/remotes/origin/main", UNFINISHED = ["MERGE_HEAD", "REVERT_HEAD", "CHERRY_PICK_HEAD", "rebase-merge", "rebase-apply"];

function* trunk(dir, commit) {
  const git = (...args) => ["git", "-C", dir, ...args], said = (r) => (r.code === 0 && String(r.stdout).trim()) || null;
  const local = said(yield git("rev-parse", "--verify", "--quiet", MAIN)), remote = said(yield git("rev-parse", "--verify", "--quiet", ORIGIN));
  if (!local || !remote || local === remote) return local ? MAIN : remote && ORIGIN;
  if ((yield git("merge-base", "--is-ancestor", local, remote)).code === 0) return ORIGIN;
  const ours = commit && said(yield git("merge-base", "--end-of-options", local, commit)), theirs = ours && said(yield git("merge-base", "--end-of-options", remote, commit));
  return theirs && ours !== theirs && (yield git("merge-base", "--is-ancestor", ours, theirs)).code === 0 ? ORIGIN : MAIN;
}
export async function trunkRef(dir, { exec = spawnExec, commit = null } = {}) {
  const steps = trunk(dir, commit);
  let s = steps.next();
  while (!s.done) s = steps.next(await exec(s.value));
  return s.value;
}
export function trunkRefSync(dir, { env = process.env, commit = null } = {}) {
  const steps = trunk(dir, commit);
  let s = steps.next();
  while (!s.done) { const r = Bun.spawnSync(s.value, { env }); s = steps.next({ code: r.exitCode, stdout: r.stdout }); }
  return s.value;
}

function shipping(main) {
  const lock = join(main, ".git", "harness-ship.lock");
  if (!existsSync(lock)) return false;
  try {
    const pid = Number(readFileSync(join(lock, "pid"), "utf8"));
    return !(pid > 0) || process.kill(pid, 0);
  } catch (e) { return e.code !== "ESRCH"; }
}

export async function judgeDirect(main, { thread, owns, holds = false, occupant = null, forced = false, confined = false }) {
  const branch = branchOf(thread), no = (why) => ({ why });
  if (forced) return no("--worktree");
  const read = await loadContract(main);
  if (!read.ok && !read.missing) return no(read.error);
  if (read.contract?.workspace === "worktree") return no(CONTRACT_PATH + " sets workspace worktree");
  if (!owns?.length) return no("no OWNS");
  const critical = read.contract?.critical ?? [CONTRACT_PATH], hit = criticalOwned(owns, critical);
  if (hit) return no("OWNS reaches critical " + hit);
  if (!confined) return no("no direct sandbox");
  if (occupant) return no("main occupied by " + occupant);
  if (!statSync(join(main, ".git")).isDirectory()) return no(main + "/.git is no directory");
  const trees = await calm(main, ["worktree", "list", "--porcelain"]), at = await calm(main, ["symbolic-ref", "-q", "HEAD"]), head = at.stdout.trim();
  if (trees.code !== 0) return no("cannot list the worktrees of " + main);
  if (holds && head === "refs/heads/" + branch) return { branch, critical, resumed: true };
  if (trees.stdout.split("\n").includes("branch refs/heads/" + branch)) return no(branch + " has a worktree already");
  if (head !== MAIN) return no("main checkout is on " + (head.replace("refs/heads/", "") || "a detached HEAD"));
  const open = UNFINISHED.find((n) => existsSync(join(main, ".git", n)));
  if (open) return no("main checkout has a git operation in progress: " + open);
  if (shipping(main)) return no("a ship is running");
  const status = await calm(main, ["status", "--porcelain"]);
  if (status.code !== 0) return no("cannot read the state of " + main);
  return status.stdout.trim() ? no("main checkout is dirty") : { branch, critical };
}

export async function takeMain(main, { branch, resumed = false }) {
  if (resumed) return { branch, created: false };
  const hasBranch = await hasRef(main, "refs/heads/" + branch);
  const cut = await calm(main, ["checkout", "-q", ...(hasBranch ? [branch] : ["--no-track", "-b", branch, (await trunkRef(main)) ?? MAIN])]);
  if (cut.code !== 0) throw new Error("git checkout " + branch + " in " + main + " failed: " + firstLine(cut.stderr || cut.stdout));
  return { branch, created: true, newBranch: !hasBranch };
}

export async function undoMain(main, { branch, created, newBranch }) {
  if (!created || (await calm(main, ["checkout", "-q", "main"])).code !== 0) return;
  if (newBranch && (await calm(main, ["merge-base", "--is-ancestor", "refs/heads/" + branch, (await trunkRef(main)) ?? MAIN])).code === 0) await calm(main, ["branch", "-D", branch]);
}

export async function ensureWorktree(repo, thread) {
  const worktree = repo + "-" + slugOf(thread), branch = branchOf(thread);
  if ((await git(repo, ["worktree", "list", "--porcelain"])).stdout.split("\n").includes("worktree " + worktree)) return { worktree, branch, created: false };
  const hasBranch = await hasRef(repo, "refs/heads/" + branch), base = hasBranch ? null : await trunkRef(repo);
  const added = await git(repo, ["worktree", "add", ...(hasBranch ? [worktree, branch] : [...(base ? ["--no-track"] : []), "-b", branch, worktree, ...(base ? [base] : [])])]);
  if (added.code !== 0) throw new Error("git worktree add " + worktree + " failed: " + firstLine(added.stderr || added.stdout));
  return { worktree, branch, created: true, newBranch: !hasBranch };
}

export async function dropWorktree(repo, { worktree, branch, created, newBranch }) {
  if (!created) return;
  await git(repo, ["worktree", "remove", "--force", worktree]);
  if (newBranch) await git(repo, ["branch", "-D", branch]);
}
