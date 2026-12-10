import { realpathSync } from "node:fs";
import { spawnExec } from "./runtime.js";
import { firstLine } from "../mods/spec01-panel/panel.js";

export const AGENTS = {
  claude: (model, prompt) => ["claude", ...(model ? ["--model", model] : []), prompt],
  codex: (model, prompt) => ["codex", ...(model ? ["-m", model] : []), prompt],
  agy: (model, prompt) => ["agy", ...(model ? ["--model", model] : []), "-i", prompt],
  pi: (model, prompt) => ["pi", ...(model ? ["--model", model] : []), prompt],
};
export const DEFAULT_ACCEPT = "照线程正文的完成标准逐条贴证据";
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
export const relatedLines = (related) => related.length ? ["相关线程（按需 loomr show <ID>）：", ...related.map((r) => "- [" + r.rel + "] " + r.thread + "：" + r.title)] : [];
export const firstPrompt = (thread, accept, related = []) => [
  "你是线程 " + thread + " 的 worker。" + (accept && accept !== DEFAULT_ACCEPT ? "补充提示：" + accept : ""),
  "在线程约束与不可逆红线之内，实现方式全由你自己掌控——我们不限制你如何完成，你的目标是尽最大努力、尽可能高效且准确地达成验收标准；唯有触及不可逆红线或要求冲突时，才挂 `blocked` 请拍板。",
  "先跑 loomr show " + thread + " 读取唯一要求（intent 与最新 decision）。进展用 loomr reply " + thread + " --kind progress，证据用 loomr reply " + thread + " --kind evidence --cmd <命令> --exit <码> --head <commit>，请拍板用 loomr reply " + thread + " --kind blocked --blocked-kind awaiting_approval --option <A> --option <B> --recommend <A>。非阻塞环境/工具异常跑 harness-friction --tool <名> \"<现象>\" 记账继续。",
  ...relatedLines(related),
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
