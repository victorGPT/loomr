import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { makeRuntime, RUNTIMES } from "./runtime.js";
import { execTerminal, firstLine } from "../core/view.js";
import { terminalRuntime } from "../core/ledger.js";
import { DEFAULT_FILE, look } from "./ledger.js";
import { removeTree } from "./confine.js";
import { MAIN, branchOf, hostGit, nameOf, slugOf, trunkRef } from "./launch.js";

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
  const merged = (await exec(hostGit(main, ["merge-base", "--is-ancestor", sha, (await trunkRef(main, { exec, commit: sha })) ?? MAIN]))).code === 0;
  if (!merged && !force) return "kept " + branch + ", not merged";
  const gone = await exec(hostGit(main, ["branch", "-D", branch]));
  return gone.code === 0 ? "deleted " + branch + " (was " + sha.slice(0, 7) + ")" : "kept " + branch + ": " + gitErr(gone);
}

const OTHER_TMP = /^(?:bench|focus|index|submit|verify|test(?:-.*)?)$/;
export function sandboxTmpDirs(thread, base = tmpdir()) {
  const slug = slugOf(thread), mine = new RegExp("^loomr-" + slug + "-[A-Za-z0-9]{6}$");
  if (slug !== thread.toLowerCase() || OTHER_TMP.test(slug) || !existsSync(base)) return [];
  return readdirSync(base).filter((name) => mine.test(name)).map((name) => join(base, name)).filter((dir) => {
    const st = lstatSync(dir, { throwIfNoEntry: false });
    return Boolean(st?.isDirectory()) && st.uid === process.getuid();
  });
}
const tmpCount = (n) => n + " sandbox tmp dir" + (n === 1 ? "" : "s");
async function claimTmp(t, { env, exec }) {
  const withheld = !t.terminal && t.runtime, dirs = withheld ? [] : sandboxTmpDirs(t.thread);
  if (!dirs.length) return { dirs, held: null };
  const seats = look(env.FEED_FILE || DEFAULT_FILE, (feed) => feed.timeline(t.thread)).flatMap((e) => (e.kind === "dispatch" && e.assignee?.terminal && e.assignee.terminal !== execTerminal(t.thread) ? [e.assignee] : []));
  if (!seats.length) return { dirs: [], held: null };
  const ids = new Set([nameOf(t.thread), ...seats.map((a) => a.terminal)]);
  for (const name of new Set(seats.map((a) => a.runtime ?? terminalRuntime(a.terminal)))) {
    let rows;
    try { rows = await makeRuntime(name, { env, exec }).rows(); } catch (e) { return { dirs, held: e.message }; }
    const other = rows.map((row) => RUNTIMES[name].live([row]).map(([id]) => id)).find((own) => !own.includes(t.terminal) && own.some((id) => ids.has(id)));
    if (other) return { dirs, held: other[0] + " is still live" };
  }
  return { dirs, held: null };
}
function sweep(dirs) {
  const kept = dirs.flatMap((dir) => { try { removeTree(dir); return []; } catch (e) { return [dir + " (" + (e.code ?? e.message) + ")"]; } }), gone = dirs.length - kept.length;
  return [gone && "removed " + tmpCount(gone), kept.length && "kept " + kept.join(", ")].filter(Boolean);
}

export async function retireOne(t, { exec, env = process.env, dry = false, force = false, record = async () => {} }) {
  const base = { thread: t.thread, terminal: t.terminal ?? null, worktree: t.worktree ?? null };
  if (!retirable(t)) return { ...base, action: "skip", note: "not finished: " + t.status };
  const runtime = t.terminal && t.runtime ? makeRuntime(t.runtime, { env, exec }) : null;
  const live = runtime ? await runtime.isLive(t.terminal) : false;
  const branch = t.workspace === "direct" && t.checkout ? branchOf(t.thread) : null;
  const guard = branch ? { remove: false, ...(await mainGuard(exec, t.checkout, branch, force)) } : t.worktree ? await worktreeGuard(exec, t.worktree, force) : { ok: true, remove: false, note: null };
  if (!guard.ok) return { ...base, action: "kept", note: guard.note };
  const { dirs, held } = await claimTmp(t, { env, exec }), stay = held && "keep " + tmpCount(dirs.length) + ": " + held;
  if (!live && !guard.remove && !branch && (held || !dirs.length)) return { ...base, action: "nothing", note: null };
  if (dry) return { ...base, action: "would", note: [live && "close " + t.terminal, guard.remove && "remove " + t.worktree, branch && (guard.back ? "return " + t.checkout + " to main" : "free the main checkout"), stay || (dirs.length && "remove " + tmpCount(dirs.length))].filter(Boolean).join(" · ") };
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
  if (dirs.length) done.push(...(held ? ["kept " + tmpCount(dirs.length) + ": " + held] : sweep(dirs)));
  return { ...base, action, note: note ?? done.join(" · ") };
}

const LABELS = { retired: "retired", would: "would retire", kept: "kept", partial: "partial", nothing: "nothing to reclaim", skip: "skipped" };
export const retireLine = (r) => LABELS[r.action] + " " + r.thread + (r.note ? " · " + r.note : "");
