import { spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, copyFileSync, existsSync, fstatSync, mkdtempSync, openSync, readSync, rmSync, statSync, utimesSync } from "node:fs";
import { constants as osConstants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { executeReply, outboxMeta, ownsBreach, ownsOf } from "./commands.js";
import { loadContract } from "./contract.js";
import { MAIN, UNFINISHED, trunkRefSync } from "./launch.js";
import { Exit, readThread, usage } from "./ledger.js";

const HARNESS = "scripts/harness.sh";
const HEAD_BYTES = 300, TAIL_BYTES = 1200;

function gitIn(dir, env) {
  return (...args) => {
    const r = spawnSync("git", ["-C", dir, ...args], { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { code: r.status ?? 1, raw: r.stdout ?? "", out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() || r.error?.message || "" };
  };
}

const decode = (bytes) => new TextDecoder().decode(bytes).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\uFFFD/g, "");
function excerpt(fd) {
  const size = fstatSync(fd).size;
  const at = (start, length) => { const b = new Uint8Array(length); return decode(b.subarray(0, readSync(fd, b, 0, length, start))); };
  if (size <= HEAD_BYTES + TAIL_BYTES) return at(0, size).trim();
  return at(0, HEAD_BYTES) + "\n... " + (size - HEAD_BYTES - TAIL_BYTES) + " bytes cut ...\n" + at(size - TAIL_BYTES, TAIL_BYTES).trim();
}

async function shell(command, cwd, env) {
  const dir = mkdtempSync(join(tmpdir(), "loomr-submit-")), log = join(dir, "output.log"), fd = openSync(log, "w+");
  try {
    const code = await new Promise((resolve) => {
      const child = spawn("sh", ["-c", command], { cwd, env, stdio: ["ignore", fd, fd] });
      child.on("error", () => resolve(127));
      child.on("exit", (status, signal) => resolve(status ?? 128 + (osConstants.signals[signal] ?? 0)));
    });
    if (code !== 0) return { code, said: excerpt(fd), log };
    rmSync(dir, { recursive: true, force: true });
    return { code };
  } finally { closeSync(fd); }
}

const red = (code, what, note, r) => new Exit(code, ["submit: RED " + what + " (exit " + code + ") · " + note, r?.said, r?.log && "log: " + r.log].filter(Boolean).join("\n"));

async function detectCheck(root, env) {
  try { accessSync(join(root, HARNESS), constants.X_OK); return "./" + HARNESS + " check"; } catch {}
  const exec = async (argv) => { const r = spawnSync(argv[0], argv.slice(1), { env, encoding: "utf8" }); return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; };
  const loaded = await loadContract(root, { exec });
  return loaded.ok && loaded.contract.check ? loaded.contract.check : usage("submit needs --cmd <check>: no executable " + HARNESS + " and no check in .loomr/contract.json on main" + (loaded.ok ? "" : " (" + loaded.error + ")"));
}

export async function executeSubmit({ file, caller, thread = null, message = null, summary = null, pre = null, cmd = null, url = null, body = null, cwd = process.cwd(), env, exec, now = undefined }) {
  thread ??= caller.thread;
  if (!thread) usage("submit needs <thread>, or FEED_THREAD");
  if (!summary?.trim()) usage("submit needs --summary <outcome>");
  if (url !== null && !url.trim()) usage("--url needs a non-empty url or path");
  if (!caller.outbox && !readThread(file, thread)) usage("unknown thread: " + thread);
  const owns = caller.outbox ? outboxMeta(caller, thread).owns ?? null : ownsOf(file, thread);
  const top = gitIn(cwd, env)("rev-parse", "--show-toplevel");
  if (top.code !== 0) usage("submit runs inside a git repo: " + cwd);
  const root = top.out, git = gitIn(root, env);
  const must = (...args) => { const r = git(...args); if (r.code !== 0) throw new Exit(1, "submit: git " + args[0] + " failed: " + r.err.slice(-1500)); return r.out; };
  const headNow = () => { const r = git("rev-parse", "--verify", "--quiet", "HEAD"); return r.code === 0 ? r.out : null; };
  const gitDir = must("rev-parse", "--absolute-git-dir");
  const state = UNFINISHED.find((name) => existsSync(join(gitDir, name)));
  if (state) usage("submit: finish the merge, rebase, cherry-pick or revert in progress first (" + state + ")");
  const dirty = () => must("status", "--porcelain", "--ignore-submodules=dirty") !== "";
  if (dirty() && !message?.trim()) usage("submit needs -m <commit message>: the worktree has uncommitted changes");
  if (!dirty() && !headNow()) usage("submit: nothing to commit and no commit to check");
  const delivered = async () => {
    const dir = mkdtempSync(join(tmpdir(), "loomr-index-")), index = join(dir, "index"), staged = gitIn(root, { ...env, GIT_INDEX_FILE: index });
    const ask = (...args) => { const r = staged(...args); if (r.code !== 0) throw new Error("git " + args[0] + ": " + r.err); return r; };
    try {
      const real = resolve(root, must("rev-parse", "--git-path", "index"));
      if (existsSync(real)) { const { atime, mtimeMs } = statSync(real); copyFileSync(real, index); utimesSync(index, atime, Math.floor(mtimeMs / 1000)); }
      ask("add", "-A");
      const list = headNow() ? ["diff", "--cached", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", ask("merge-base", trunkRefSync(root, { env, commit: "HEAD" }) ?? MAIN, "HEAD").out] : ["ls-files", "--cached", "-z"];
      return ask(...list).raw.split("\0").filter(Boolean);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const stayInside = async () => {
    if (!owns) return;
    const files = await delivered().catch((e) => usage("submit refused, nothing committed: cannot tell which files it would deliver, and " + thread + " has OWNS (" + e.message + ")"));
    const breach = ownsBreach(thread, owns, files);
    if (breach) usage("submit refused, nothing committed: " + breach + "\nRevert them, or raise blocked and let the lead widen OWNS with a decision --owns");
  };
  await stayInside();
  const check = cmd ?? await detectCheck(root, env);

  if (pre !== null) {
    const r = await shell(pre, root, env);
    if (r.code !== 0) throw red(r.code, "--pre", "nothing committed, nothing written", r);
    await stayInside();
  }
  const before = headNow(), stage = dirty();
  if (stage) {
    if (!message?.trim()) usage("submit needs -m <commit message>: --pre changed the worktree");
    must("add", "-A");
  }
  const committed = stage && git("diff", "--cached", "--quiet", "--ignore-submodules=none").code !== 0;
  if (committed) must("commit", "-q", "-m", message);
  const head = headNow();
  if (!head) usage("submit: nothing to commit and no commit to check");
  const undo = () => {
    if (!committed) return "no commit of submit's to undo";
    if (headNow() !== head) return "HEAD moved during the check, commit " + head.slice(0, 7) + " left as is";
    if (before) must("reset", "-q", "--soft", before);
    else must("update-ref", "-d", "HEAD");
    return "commit undone, changes staged";
  };
  const r = await shell(check, root, env);
  if (r.code !== 0) throw red(r.code, "check", undo() + ", no evidence", r);
  if (headNow() !== head || must("status", "--porcelain", "--untracked-files=no") !== "") throw red(1, "check", "it passed but changed HEAD or tracked files; " + undo() + ", no evidence");

  const reply = await executeReply({ file, caller, thread, kind: "evidence", body: body?.trim() ? body : summary, env, exec, ...(now === undefined ? {} : { now }),
    evidence: { cmd: check, exit: 0, head, summary, ...(url === null ? {} : { url: url.trim() }) } });
  const event = reply.outbox ? "outbox:" + reply.outbox.slice(reply.outbox.lastIndexOf("/") + 1, -5) : reply.event.id;
  return { thread, head, event, committed, cmd: check, notes: reply.notes ?? [] };
}
