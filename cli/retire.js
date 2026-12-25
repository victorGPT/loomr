import { existsSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import { makeRuntime } from "./runtime.js";
import { firstLine } from "../core/view.js";
import { branchOf, hostGit } from "./launch.js";

export const retirable = (t) => (t.retired ? true : Boolean(t.verified) && !t.blocked_kind);
const real = (p) => (existsSync(p) ? realpathSync(p) : p);
const gitErr = (r) => firstLine(r.stderr || r.stdout) || "git exited " + r.code;
const refuse = (note) => ({ ok: false, remove: false, note });

export async function worktreeGuard(exec, worktree, force = false) {
  if (!existsSync(worktree)) return { ok: true, remove: false, note: null };
  const git = (dir, args) => exec(["git", "-C", dir, ...args]);
  const common = await git(worktree, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common.code !== 0) return refuse("not a git worktree: " + worktree);
  const gitDir = common.stdout.trim();
  if (basename(gitDir) !== ".git") return refuse("unexpected git dir " + gitDir + ", not removing " + worktree);
  const main = dirname(gitDir), path = real(worktree);
  if (real(main) === path) return refuse("refusing to remove the main checkout " + main);
  const listed = (await git(main, ["worktree", "list", "--porcelain"])).stdout.split("\n").filter((l) => l.startsWith("worktree ")).map((l) => real(l.slice(9)));
  if (!listed.includes(path)) return refuse("not listed by git worktree list of " + main);
  const branch = (await git(worktree, ["symbolic-ref", "-q", "HEAD"])).stdout.trim().replace(/^refs\/heads\//, "");
  const dirty = (await git(worktree, ["status", "--porcelain"])).stdout.trim();
  if (dirty && !force) return refuse("dirty: " + dirty.split("\n").length + " uncommitted path(s); --force removes them");
  const unmerged = await git(worktree, ["rev-list", "--count", "HEAD", "--not", ...(branch ? ["--exclude=" + branch] : []), "--branches", "--exclude=*/HEAD", "--remotes"]);
  if (unmerged.code !== 0) return refuse("cannot count unmerged commits: " + gitErr(unmerged));
  const n = Number(unmerged.stdout.trim());
  if (n > 0 && !force) return refuse(n + " commit(s) on " + (branch || "HEAD") + " not on any other branch or remote; merge, push, or --force");
  return { ok: true, remove: true, main, worktree, note: null };
}

export async function mainGuard(exec, main, branch, force = false) {
  if (!existsSync(main)) return { ok: true, back: false };
  const head = (await exec(hostGit(main, ["symbolic-ref", "-q", "HEAD"]))).stdout.trim();
  if (!head) return refuse("detached HEAD in " + main + "; finish or abort what runs there, or check out main");
  if (head !== "refs/heads/" + branch) return { ok: true, back: false };
  const status = await exec(hostGit(main, ["status", "--porcelain"])), dirty = status.stdout.trim();
  if (status.code !== 0) return refuse("cannot read the state of " + main + ": " + gitErr(status));
  if (dirty && !force) return refuse("dirty: " + dirty.split("\n").length + " uncommitted path(s) on " + branch + " in " + main + "; commit them, or --force discards the changes to tracked files");
  return { ok: true, back: true };
}

export async function giveMainBack(exec, main, branch, force = false) {
  const guard = await mainGuard(exec, main, branch, force);
  if (!guard.ok) return guard;
  if (!guard.back) return { ok: true, note: null };
  const out = await exec(hostGit(main, ["checkout", "-q", ...(force ? ["-f"] : []), "main"]));
  return out.code === 0 ? { ok: true, note: "returned " + main + " to main" } : refuse("checkout of main failed: " + gitErr(out));
}

async function dropBranch(exec, main, branch, force) {
  const tip = await exec(hostGit(main, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch])), sha = tip.stdout.trim();
  if (tip.code !== 0 || !sha) return null;
  const merged = (await exec(hostGit(main, ["merge-base", "--is-ancestor", sha, "refs/heads/main"]))).code === 0;
  if (!merged && !force) return "kept " + branch + ", not merged";
  const gone = await exec(hostGit(main, ["branch", "-D", branch]));
  return gone.code === 0 ? "deleted " + branch + " (was " + sha.slice(0, 7) + ")" : "kept " + branch + ": " + gitErr(gone);
}

export async function retireOne(t, { exec, env = process.env, dry = false, force = false, record = async () => {} }) {
  const base = { thread: t.thread, terminal: t.terminal ?? null, worktree: t.worktree ?? null };
  if (!retirable(t)) return { ...base, action: "skip", note: "not finished: " + t.status };
  const runtime = t.terminal && t.runtime ? makeRuntime(t.runtime, { env, exec }) : null;
  const live = runtime ? await runtime.isLive(t.terminal) : false;
  const branch = t.workspace === "direct" && t.checkout ? branchOf(t.thread) : null;
  const guard = branch ? { remove: false, ...(await mainGuard(exec, t.checkout, branch, force)) } : t.worktree ? await worktreeGuard(exec, t.worktree, force) : { ok: true, remove: false, note: null };
  if (!guard.ok) return { ...base, action: "kept", note: guard.note };
  if (!live && !guard.remove && !branch) return { ...base, action: "nothing", note: null };
  if (dry) return { ...base, action: "would", note: [live && "close " + t.terminal, guard.remove && "remove " + t.worktree, branch && (guard.back ? "return " + t.checkout + " to main" : "free the main checkout")].filter(Boolean).join(" · ") };
  const done = [];
  if (live) {
    const closed = await runtime.close(t.terminal);
    if (!closed.ok) return { ...base, action: "kept", note: "close " + t.terminal + " failed: " + closed.note };
    done.push("closed " + t.terminal);
  }
  let action = "retired", note = null;
  if (guard.remove) {
    const removed = await exec(["git", "-C", guard.main, "worktree", "remove", ...(force ? ["--force"] : []), t.worktree]);
    if (removed.code !== 0) { action = "partial"; note = "worktree remove failed: " + gitErr(removed); }
    else done.push("removed " + t.worktree);
  }
  let released = false;
  if (branch) {
    const back = await giveMainBack(exec, t.checkout, branch, force);
    released = back.ok;
    if (!back.ok) { action = "partial"; note = back.note; }
    else done.push(back.note ?? "freed the main checkout", ...[existsSync(t.checkout) && (await dropBranch(exec, t.checkout, branch, force))].filter(Boolean));
  }
  if (done.length) await record(t, "retired: " + done.join(" · "), released ? { released } : {});
  return { ...base, action, note: note ?? done.join(" · ") };
}

const LABELS = { retired: "retired", would: "would retire", kept: "kept", partial: "partial", nothing: "nothing to reclaim", skip: "skipped" };
export const retireLine = (r) => LABELS[r.action] + " " + r.thread + (r.note ? " · " + r.note : "");
