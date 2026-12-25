import { resolve } from "node:path";
import { quoted } from "../core/herd.js";
import { sameHead, shortHead } from "../core/ledger.js";
import { clip, oneLine } from "../core/view.js";
import { SAFE_GIT } from "./confine.js";
import { MAIN, trunkRef } from "./launch.js";
import { Exit, bodyOrPreview, look } from "./ledger.js";

const NAMED = /(?:^|\s)Head: ([0-9a-f]{40}|[0-9a-f]{64})(?=\s|$)/, PASS = /^PASS(?=$|[\s:.,])/, EMPTIES = 100;

const DIFF = ["diff", "--binary", "--full-index", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=none", "--end-of-options"];
const patchOf = (diff) => diff.replace(/^index [^\n]*\n/gm, "").replace(/^@@ -\S+ \S+ @@[^\n]*/gm, "@@");

async function onlyTookTrunk([head, tree, ours, theirs], { git, trunk }) {
  const within = async (commit) => (await git("merge-base", "--is-ancestor", commit, trunk)).code;
  if (!trunk || (await within(theirs)) !== 0 || (await within(head)) !== 1) return false;
  const clean = await git("merge-tree", "--write-tree", ours, theirs);
  if (clean.code !== 0 || String(clean.stdout).trim() !== tree) return false;
  const fork = await git("merge-base", "--all", ours, theirs), base = String(fork.stdout).trim();
  if (fork.code !== 0 || /\s/.test(base)) return false;
  const [before, after] = await Promise.all([git(...DIFF, base, ours), git(...DIFF, theirs, head)]);
  return before.code === 0 && after.code === 0 && patchOf(before.stdout) === patchOf(after.stdout);
}

export async function sameContent(head, { dir, exec }) {
  const git = (...args) => exec(["git", "--no-replace-objects", ...SAFE_GIT, "-c", "log.showSignature=false", "-C", dir, ...args]);
  const r = await git("log", "--first-parent", "-n", String(EMPTIES), "--format=%H %T %P", "--end-of-options", head, "--");
  if (r.code !== 0) throw new Exit(1, "git cannot read " + shortHead(head) + " in " + dir + ": " + (oneLine(r.stderr ?? "") || "exited " + r.code));
  const rows = String(r.stdout).trim().split("\n").map((l) => l.split(" ")), heads = [head];
  for (let i = 0, trunk; i + 1 < rows.length; i++) {
    if (rows[i].length === 4) trunk ??= await trunkRef(dir, { exec, commit: head });
    if (!(rows[i].length === 3 ? rows[i][1] === rows[i + 1][1] : rows[i].length === 4 && await onlyTookTrunk(rows[i], { git, trunk }))) break;
    heads.push(rows[i + 1][0]);
  }
  return heads;
}

const isReview = (t) => Boolean(t.parent_thread) && t.thread.startsWith(t.parent_thread + "-review-");
const holds = (who, { worker, terminal }) => who.has("@" + worker) || (Boolean(terminal) && who.has(terminal));
function authorsOf(timelines) {
  const who = new Set(), add = (worker, terminal) => { who.add("@" + worker); if (terminal) who.add(terminal); };
  for (const e of timelines.flat()) {
    if (e.kind === "dispatch") add(e.assignee.worker, e.assignee.terminal);
    else if (e.kind === "evidence" && e.role === "worker") add(e.author, e.terminal);
  }
  return who;
}
function verdictOf(events) {
  const at = events.findLastIndex((e) => e.kind === "dispatch"), reviewer = events[at]?.assignee ?? null;
  const report = reviewer && events.slice(at + 1).findLast((e) => (e.kind === "evidence" || e.kind === "blocked") && e.role === "worker" && (e.author === reviewer.worker || (e.terminal && e.terminal === reviewer.terminal)));
  return { reviewer, report: report ?? null, said: report?.evidence?.summary ?? report?.body ?? "", pass: report?.kind === "evidence" && PASS.test(report.evidence?.summary ?? "") };
}

export function reviewsOf(file, heads) {
  const { threads, found, working } = look(file, (feed) => {
    const all = feed.threads(), of = (t) => heads.some((h) => sameHead(h, t.evidence_head));
    const subjects = all.filter((t) => !isReview(t) && of(t));
    const reviews = all.filter((t) => isReview(t) && heads.some((h) => t.thread.startsWith(t.parent_thread + "-review-" + shortHead(h))));
    return {
      threads: all, working: subjects.filter((t) => !t.retired),
      found: reviews.map((t) => {
        const events = feed.timeline(t.thread), v = verdictOf(events);
        return { t, brief: events.find((e) => e.kind === "intent"), ...v, seq: v.report ? feed.seqOf(v.report.id) : 0, authors: authorsOf([t.parent_thread, ...subjects.map((s) => s.thread)].map((id) => feed.timeline(id))) };
      }),
    };
  });
  const about = found.filter((r) => heads.includes(NAMED.exec(bodyOrPreview(file, r.brief) ?? "")?.[1])).map((r) => ({
    ...r, head: NAMED.exec(bodyOrPreview(file, r.brief))[1],
    own: Boolean(r.reviewer) && (holds(r.authors, r.reviewer) || (r.report !== null && holds(r.authors, { worker: r.report.author, terminal: r.report.terminal }))),
  }));
  return { taken: new Set(threads.map((t) => t.thread)), reviews: about, thread: working.find((t) => t.evidence_head === heads[0]) ?? working[0] ?? null };
}

const START = (dir) => ["--launch", "--worker", "reviewer", "--no-worktree", "--repo-dir", dir];
function newReview(head, { thread, taken, dir, trunk }) {
  const parent = thread?.thread ?? "<thread>", first = parent + "-review-" + shortHead(head);
  let id = first;
  for (let n = 2; taken.has(id); n++) id = first + "-" + n;
  const brief = "Read-only review of " + parent + ". Head: " + head + " Intent: loomr show " + parent + " --full. Diff: git diff --merge-base " + trunk.replace(/^refs\/(?:heads|remotes)\//, "") + " " + head
    + ". Review that diff against the intent. Change no file and commit nothing. Finish with one report, with no --head on it: loomr reply " + id + ' --kind evidence --summary "<PASS|BLOCKED>: <the finding that decides it>" "<each finding with file:line>"';
  return ["loomr", "post", "--repo", thread?.repo ?? "<repo>", "--thread", id, "--parent", parent, "--title", "Review " + shortHead(head) + ": " + clip(oneLine(thread?.title ?? parent), 60), "--body", brief, ...START(dir)].map(quoted).join(" ");
}

export async function reviewGate({ file, head, dir: at, exec }) {
  const dir = resolve(at), heads = await sameContent(head, { dir, exec }), { taken, reviews, thread } = reviewsOf(file, heads);
  const open = reviews.filter((r) => !r.t.retired && !r.own), said = open.filter((r) => r.report).sort((a, b) => a.seq - b.seq).at(-1);
  if (said?.pass) return { code: 0, out: "reviewed " + said.t.thread + " @" + shortHead(said.head) + " by " + said.report.author + " · " + said.report.id + "\n" };
  const missing = (why, next) => ({ code: 2, out: "review_missing: no passing review of " + shortHead(head) + ": " + why + "\nnext: " + next + "\n" });
  if (said) return missing(said.t.thread + " did not pass it: " + clip(oneLine(said.said), 160), "fix what it found and deliver the new head. If the finding is wrong, its reviewer files a new verdict on the same thread: loomr show " + said.t.thread);
  const asked = open.find((r) => r.reviewer);
  if (asked) return missing(asked.t.thread + " has no verdict yet", "wait for it, one head gets one review: loomr show " + asked.t.thread + " (if its worker is gone, loomr withdraw " + asked.t.thread + ")");
  if (open.length) return missing(open[0].t.thread + " was never started", ["loomr", "dispatch", open[0].t.thread, ...START(dir)].map(quoted).join(" "));
  const last = reviews.at(-1), start = newReview(head, { thread, taken, dir, trunk: (await trunkRef(dir, { exec, commit: head })) ?? MAIN });
  if (!thread) return missing("no thread has its evidence there", "file that evidence on its thread, then: " + start);
  return missing(!last ? "nobody was asked" : last.t.retired ? last.t.thread + " was withdrawn" : last.t.thread + " went to an author of it, " + last.reviewer.worker, start);
}
