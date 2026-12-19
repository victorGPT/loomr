// OS confinement of one worker, and the one channel it reports through. The worker's process runs under sandbox-exec (macOS)
// with writes denied by default: it can change its workspace, its tmp dir, its own outbox dir and the state its engine
// needs, and nothing else. Identity follows the channel: the feed is read-only to a worker, so its replies go as drafts into
// its outbox, and the reconciler appends them to the feed as that worker, whatever a draft says about itself.
// Measured in the sandbox prototype report (thread tmxt0qebsdf); codex's state set was measured the same way.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec", SERVE_PORT = 4200, DRAFT_BYTES = 256 * 1024;
export const OUTBOX_KINDS = ["progress", "evidence", "blocked", "reply"], ENGINES = ["claude", "agy", "pi", "codex"];
// Fields a draft may set. Who wrote it (role, thread, author, repo, attempt) comes from the trusted meta file alone.
const DRAFT_FIELDS = ["body", "evidence", "options", "blocked_kind", "blocked_head", "dead_ends"];
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, META_KEYS = ["thread", "attempt", "author", "repo"], META_BYTES = 4096;
const BRANCH = /^(?!\/|.*\/\/|.*\/$|.*\.\.|.*\.lock$|.*@\{)[A-Za-z0-9._\/-]+$/;
const isText = (v) => typeof v === "string" && v.length > 0;

// git that loomr itself runs in a repo a worker could write: no hook and no fsmonitor of that repo's runs.
export const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
// A private clone (and any main checkout) has a .git directory; a linked worktree has a .git file.
export function isPrivateClone(dir) {
  try { return lstatSync(join(dir, ".git")).isDirectory(); } catch { return false; }
}

// --- Which sandbox ------------------------------------------------------------------------------------------------------------
const onPath = (name, env, exists) => (env.PATH ?? "").split(":").filter(Boolean).map((d) => join(d, name)).find(exists) ?? null;
// "sandbox-exec" on macOS, "bwrap" on Linux with bubblewrap on PATH, else null.
export function detectSandbox(env = process.env, { platform = process.platform, exists = existsSync } = {}) {
  if (platform === "darwin") return exists(SANDBOX_EXEC) ? "sandbox-exec" : null;
  if (platform === "linux") return onPath("bwrap", env, exists) ? "bwrap" : null;
  return null;
}

// The real path of p, also when its tail does not exist yet: SBPL matches resolved paths, so /tmp must read /private/tmp.
export function realPath(p) {
  const abs = resolve(p);
  try { return realpathSync(abs); } catch {}
  const up = dirname(abs);
  return up === abs ? abs : join(realPath(up), basename(abs));
}
const regexQuote = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
// Claude keys its per-project state by the cwd with every other character turned into "-".
export const claudeSlug = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, "-");

// --- Engine state ---------------------------------------------------------------------------------------------------------------
// What each engine must write to finish a turn with a shell tool and a commit, as [match, path] or ["regex", base, tail] (tail
// is a regex after the quoted base). Nothing wider: hooks, plugins, extensions, skills, settings and bin stay read-only.
export function engineState(engine, { home, workspace, uid }) {
  if (engine == null) return [];
  const c = home + "/.claude", a = home + "/.gemini/antigravity-cli", p = home + "/.pi/agent", x = home + "/.codex", slug = claudeSlug(workspace);
  const sub = (base, names) => names.map((n) => ["subpath", base + "/" + n]);
  const STATE = {
    claude: () => [["subpath", c + "/projects/" + slug], ...sub(c, ["session-env", "sessions", "file-history", "shell-snapshots", "tasks"]), ["literal", c + "/history.jsonl"],
      ["literal", home + "/.claude.json"], ["literal", home + "/.claude.json.lock"], ["prefix", home + "/.claude.json.tmp."], ["subpath", home + "/.local/state/claude/locks"],
      ["subpath", home + "/Library/Caches/claude-cli-nodejs/" + slug], ["subpath", "/private/tmp/claude-" + uid + "/" + slug], ["subpath", "/private/tmp/cc-socks"],
      ["regex", "", "/private/tmp/claude-[0-9a-f]+-cwd$"]],   // without it the Bash tool's exit code reads 1
    agy: () => [...sub(a, ["log", "crashes", "cache", "conversations", "brain", "presence", "daemon", "implicit", "annotations", "scratch"]),
      ...["conversation_summaries.db", "history.jsonl", "jetski_state.pbtxt", "jetbox_summaries_proto.pb", "last_check.timestamp", "cli.log", "installation_id"].map((n) => ["prefix", a + "/" + n])],
    pi: () => [["subpath", p + "/sessions"], ...sub(p, ["settings.json.lock", "trust.json.lock", "auth.json.lock", "models-store.json.lock", "install/update.lock"])],
    codex: () => [["regex", x, "/[a-z0-9_]+\\.sqlite(-wal|-shm|-journal)?$"], ...["installation_id", "models_cache.json", "memories.lock"].map((n) => ["literal", x + "/" + n]),
      ...sub(x, ["sessions", "archived_sessions", "log", "tmp", ".tmp", "shell_snapshots", "thread-writer-locks", "mcp-oauth-locks", "cache"])],
  };
  if (!STATE[engine]) throw new Error("unknown engine " + JSON.stringify(engine) + ": one of " + ENGINES.join(", ") + ", or null");
  return STATE[engine]();
}

// --- macOS profile ----------------------------------------------------------------------------------------------------------------
// The SBPL v1 profile and its params, pure. Every path goes in as a (param "KEY"), passed with -D KEY=VALUE, never spliced into
// the text, so a quote or a non-ASCII byte in a path cannot change the profile. Paths must be absolute and already real
// (confineArgv resolves them). Rule order is priority: a later rule wins.
// mode "clone": the workspace is a private clone, one directory. mode "worktree": a linked worktree, which shares the main
// repo's .git; then gitDir (its admin dir), commonDir and branch are required, and only that branch's ref is writable.
export function darwinProfile({ workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], home, uid = 0, darwinTemp = null, darwinCache = null, mode = "clone", gitDir = null, commonDir = null, branch = null }) {
  const params = {}, at = (key, value) => { if (!isText(value) || !value.startsWith("/")) throw new Error(key + " must be an absolute path, got " + JSON.stringify(value)); params[key] = value; return '(param "' + key + '")'; };
  const ports = denyPorts.map((n) => (Number.isInteger(n) && n > 0 && n < 65536 ? n : (() => { throw new Error("denyPorts takes ports 1-65535, got " + JSON.stringify(n)); })()));
  if (mode !== "clone" && mode !== "worktree") throw new Error('mode is "clone" or "worktree"');
  if (!isText(home)) throw new Error("home is required");
  const allow = [], deny = [], unlink = [], objects = [];
  const WS = at("WS", workspace), TMP = at("TMP", tmp);
  allow.push("(subpath " + WS + ")", "(subpath " + TMP + ")"); unlink.push("(literal " + WS + ")");
  if (outbox) { const OB = at("OUTBOX", outbox); allow.push("(subpath " + OB + ")"); unlink.push("(literal " + OB + ")"); }
  if (darwinTemp) allow.push("(subpath " + at("DARWIN_T", darwinTemp) + ")");
  if (darwinCache) allow.push("(subpath " + at("DARWIN_C", darwinCache) + ")");
  allow.push('(literal "/dev/null")', '(literal "/dev/ptmx")', '(regex #"^/dev/tty")');
  if (mode === "worktree") {
    if (!isText(branch) || !BRANCH.test(branch)) throw new Error("worktree mode needs a plain branch name, got " + JSON.stringify(branch));
    const GD = at("GITDIR", gitDir), CD = at("COMMON", commonDir), cat = (k, rel) => '(string-append (param "' + k + '") "' + rel + '")';
    at("COMMON_RE", regexQuote(commonDir));
    const parts = branch.split("/"), ns = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
    allow.push("(subpath " + GD + ")", "(subpath " + cat("COMMON", "/objects") + ")", "(literal " + cat("COMMON", "/packed-refs.lock") + ")",
      ...["refs/heads/", "logs/refs/heads/"].flatMap((r) => [branch, branch + ".lock", ...ns].map((n) => "(literal " + cat("COMMON", "/" + r + n) + ")")));
    // What would let the worker reach outside its branch: the worktree's pointers, alternates, and other objects.
    deny.push("(literal " + cat("WS", "/.git") + ")", ...["commondir", "gitdir", "config.worktree"].map((n) => "(literal " + cat("GITDIR", "/" + n) + ")"), "(subpath " + cat("COMMON", "/objects/info") + ")");
    unlink.push("(literal " + GD + ")", "(literal " + cat("COMMON", "/objects") + ")", '(regex (string-append "^" (param "COMMON_RE") "/objects/[0-9a-f][0-9a-f]$"))');
    objects.push('(regex (string-append "^" (param "COMMON_RE") "/objects/[0-9a-f][0-9a-f]/[0-9a-f]+$"))', '(regex (string-append "^" (param "COMMON_RE") "/objects/pack/pack-[0-9a-f]+\\\\."))');
  }
  engineState(engine, { home, workspace, uid }).forEach(([match, path, tail], i) => {
    const key = "S" + i;
    if (match === "regex") { if (path) at(key, regexQuote(path)); allow.push('(regex (string-append "^" ' + (path ? '(param "' + key + '")' : '""') + ' "' + tail.replace(/\\/g, "\\\\") + '"))'); return; }
    allow.push("(" + match + " " + at(key, path) + ")");
    if (match === "subpath") unlink.push("(literal (param \"" + key + "\"))");
  });
  const secrets = [["SSH", "subpath", "/.ssh"], ["AWS", "subpath", "/.aws"], ["GH", "subpath", "/.config/gh"], ["NETRC", "literal", "/.netrc"]].map(([k, m, rel]) => "(" + m + " " + at(k, home + rel) + ")");
  const profile = ["(version 1)", "(allow default)", "(deny file-write*)", "(allow file-write*\n  " + allow.join("\n  ") + ")",
    ...(deny.length ? ["(deny file-write*\n  " + deny.join("\n  ") + ")"] : []),
    "(deny file-write-unlink\n  " + unlink.join("\n  ") + ")",
    ...(objects.length ? ["(deny file-write-data file-write-unlink file-write-mode\n  " + objects.join("\n  ") + ")"] : []),
    "(deny file-read*\n  " + secrets.join("\n  ") + ")",
    ...(ports.length ? ["(deny network-outbound\n  " + ports.map((n) => '(remote ip "localhost:' + n + '")').join("\n  ") + ")"] : []),
    // A local daemon that runs commands on request (hc, tmux, an editor server) is an escape: unix sockets are denied but DNS's
    // and the worker's own, under its tmp.
    "(deny network-outbound (remote unix-socket))",
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")) (remote unix-socket (subpath ' + TMP + ")))",
    // /bin/ps is setuid, which no sandboxed process may exec; loomr's hooks call it.
    '(allow process-exec (literal "/bin/ps") (with no-sandbox))'].join("\n") + "\n";
  return { profile, params };
}

// --- Linux ------------------------------------------------------------------------------------------------------------------------
// bubblewrap has no per-port rule and binds only paths that exist, so it cannot express an engine's state set (Claude renames
// ~/.claude.json.tmp.* into place) or a worktree's lock files. It confines engine-less commands (a contract check) in a clone:
// the root read-only, secrets masked, and with any port to deny, no shared network at all.
export function bwrapArgv({ bwrap, argv, workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], home, mode = "clone", exists = existsSync }) {
  if (engine != null) throw new Error("bwrap cannot confine an engine: its state set needs rules bubblewrap lacks; run engines under sandbox-exec");
  if (mode !== "clone") throw new Error("bwrap confines a private clone only");
  const bind = [workspace, tmp, ...(outbox ? [outbox] : [])].flatMap((p) => ["--bind", p, p]);
  const mask = [home + "/.ssh", home + "/.aws", home + "/.config/gh", home + "/.local/state/herdr-core", home + "/.config/herdr-app"].filter(exists).flatMap((p) => ["--tmpfs", p]);
  const netrc = exists(home + "/.netrc") ? ["--ro-bind", "/dev/null", home + "/.netrc"] : [];
  return [bwrap, "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...bind, ...mask, ...netrc, ...(denyPorts.length ? ["--unshare-net"] : []),
    "--setenv", "TMPDIR", tmp, ...(outbox ? ["--setenv", "LOOMR_OUTBOX", outbox] : []), "--", ...argv];
}

// --- One confined command ---------------------------------------------------------------------------------------------------------
const getconf = (name) => { const r = Bun.spawnSync(["getconf", name]); return r.exitCode === 0 ? String(r.stdout).trim() || null : null; };
// The worktree's admin dir, from its .git file.
function gitDirOf(workspace) {
  const text = readFileSync(join(workspace, ".git"), "utf8"), m = /^gitdir: (.+)$/m.exec(text);
  if (!m) throw new Error(workspace + "/.git names no gitdir: worktree mode needs a linked worktree");
  return realPath(resolve(workspace, m[1].trim()));
}
// {argv, profile, params}: argv runs the given argv confined, with TMPDIR and LOOMR_OUTBOX set. Throws when no sandbox is there.
export function confineArgv({ argv, workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], env = process.env, mode = "clone", commonDir = null, branch = null, sandbox = detectSandbox(env), darwinTemp, darwinCache, uid = process.getuid?.() ?? 0 }) {
  if (!Array.isArray(argv) || !argv.length || !argv.every(isText)) throw new Error("argv must be a non-empty string[]");
  if (!sandbox) throw new Error("no OS sandbox here: need " + SANDBOX_EXEC + " (macOS) or bwrap on PATH (Linux)");
  if (!isText(workspace) || !isText(tmp)) throw new Error("workspace and tmp are required");
  const home = realPath(env.HOME ?? "/"), ws = realPath(workspace), tp = realPath(tmp), ob = outbox ? realPath(outbox) : null;
  const vars = ["TMPDIR=" + tp + "/", ...(ob ? ["LOOMR_OUTBOX=" + ob] : [])];
  if (sandbox === "bwrap") return { argv: bwrapArgv({ bwrap: onPath("bwrap", env, existsSync), argv, workspace: ws, tmp: tp, outbox: ob, engine, denyPorts, home, mode }), profile: null, params: {} };
  if (sandbox !== "sandbox-exec") throw new Error("unknown sandbox " + JSON.stringify(sandbox));
  const dt = darwinTemp === undefined ? getconf("DARWIN_USER_TEMP_DIR") : darwinTemp, dc = darwinCache === undefined ? getconf("DARWIN_USER_CACHE_DIR") : darwinCache;
  const wt = mode === "worktree" ? { gitDir: gitDirOf(ws), commonDir: realPath(commonDir ?? (() => { throw new Error("worktree mode needs commonDir"); })()), branch } : {};
  const { profile, params } = darwinProfile({ workspace: ws, tmp: tp, outbox: ob, engine, denyPorts, home, uid, darwinTemp: dt && realPath(dt), darwinCache: dc && realPath(dc), mode, ...wt });
  return { argv: [SANDBOX_EXEC, ...Object.entries(params).flatMap(([k, v]) => ["-D", k + "=" + v]), "-p", profile, "/usr/bin/env", ...vars, ...argv], profile, params };
}

// --- Outbox: one writer per directory -----------------------------------------------------------------------------------------------
// <root>/<attemptId>/ is the worker's, the only part of the outbox its sandbox may write. <root>/<attemptId>.meta.json, beside it,
// says who that worker is; the worker cannot touch it. The reconciler drains every draft into the feed under that identity.
export const outboxRoot = (feedFile) => join(dirname(resolve(feedFile)), "outbox");
const metaPath = (root, attemptId) => join(root, attemptId + ".meta.json");

function checkMeta(meta) {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) throw new Error("outbox meta must be an object");
  for (const k of META_KEYS) if (!isText(meta[k])) throw new Error("outbox meta needs " + k);
  if (meta.role !== undefined && meta.role !== "worker") throw new Error("an outbox belongs to a worker, not " + JSON.stringify(meta.role));
  return { thread: meta.thread, attempt: meta.attempt, author: meta.author, repo: meta.repo, role: "worker" };
}

// The worker's outbox dir. The meta is written first, so a dir is never there without the identity it posts as.
export function prepareOutbox(root, attemptId, meta) {
  if (!NAME.test(attemptId ?? "") || attemptId.endsWith(".meta.json")) throw new Error("bad outbox attempt id: " + JSON.stringify(attemptId));
  const trusted = checkMeta(meta), dir = join(root, attemptId), path = metaPath(root, attemptId), tmp = join(root, "." + attemptId + "." + process.pid + ".meta.tmp");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(tmp, JSON.stringify(trusted) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error(dir + " is not a directory");
  return dir;
}

// The meta of the outbox dir, or null: read without following a link, and only a small regular file.
export function readOutboxMeta(outboxDir) {
  const path = metaPath(dirname(outboxDir), basename(outboxDir));
  try { const st = lstatSync(path); if (!st.isFile() || st.size > META_BYTES) return null; return checkMeta(JSON.parse(readFileSync(path, "utf8"))); } catch { return null; }
}

// Writes one draft: *.tmp, then a rename to *.json, so a drain never sees half of one. Names sort by time, to the microsecond.
export function writeOutboxDraft(outboxDir, draft) {
  const text = JSON.stringify(draft), bytes = Buffer.byteLength(text);
  if (bytes > DRAFT_BYTES) throw new Error("outbox draft is " + bytes + " bytes, over the " + DRAFT_BYTES + " cap");
  const name = Math.floor((performance.timeOrigin + performance.now()) * 1000).toString(36).padStart(12, "0") + "-" + [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const tmp = join(outboxDir, name + ".tmp"), path = join(outboxDir, name + ".json");
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
  return path;
}

// The text of one draft file, or why it is refused. Never follows a link, never opens a non-regular file, never reads past the cap.
function readDraft(path) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return { why: "symlink" };
  if (!st.isFile()) return { why: "not a regular file" };
  if (st.nlink !== 1) return { why: "hard link" };
  if (st.size > DRAFT_BYTES) return { why: "over " + DRAFT_BYTES + " bytes" };
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (e) { return { why: "cannot open (" + e.code + ")" }; }
  try {
    const f = fstatSync(fd);
    if (!f.isFile() || f.ino !== st.ino || f.size > DRAFT_BYTES) return { why: "changed while read" };
    const buf = Buffer.alloc(f.size), n = f.size ? readSync(fd, buf, 0, f.size, 0) : 0;
    return { text: buf.subarray(0, n).toString("utf8") };
  } finally { closeSync(fd); }
}

// The event fields of one draft under the trusted meta, or why it is refused.
function eventOf(text, meta, key) {
  let d;
  try { d = JSON.parse(text); } catch { return { why: "not JSON" }; }
  if (d === null || typeof d !== "object" || Array.isArray(d)) return { why: "not an object" };
  if (!OUTBOX_KINDS.includes(d.kind)) return { why: "kind " + JSON.stringify(d.kind) + " is not one of " + OUTBOX_KINDS.join("|") };
  const own = Object.fromEntries(DRAFT_FIELDS.filter((k) => d[k] != null).map((k) => [k, d[k]]));
  return { fields: { ...own, kind: d.kind, role: "worker", thread: meta.thread, repo: meta.repo, author: meta.author, attempt: meta.attempt, blocked_kind: own.blocked_kind ?? null,
    idempotency_key: "outbox:" + meta.thread + ":" + meta.attempt + ":" + (isText(d.idempotency_key) ? d.idempotency_key : key) } };
}

// Drains every outbox under root into the feed through append(fields), oldest first, and removes each entry it took or refused.
// An append that fails on I/O (an error with an errno code) is the feed's failure: it keeps the file for the next drain and
// throws. Nothing a worker puts in its own dir throws: a directory, a link, a fifo, an unreadable or unremovable entry is
// refused and the drain goes on. Returns {drained: [{file, event}], refused: [{file, why}]}. A dir without its meta is left
// alone: nobody vouches for it.
export async function drainOutbox(root, { append }) {
  const out = { drained: [], refused: [] }, why = (e) => String(e?.code ?? e?.message ?? e);
  // A worker may chmod 000 a dir it made: open each dir back up (never through a symlink) and remove it again.
  const unlock = (p) => { if (!lstatSync(p).isDirectory()) return; chmodSync(p, 0o700); for (const f of readdirSync(p)) unlock(join(p, f)); };
  const remove = (file) => {
    try { rmSync(file, { recursive: true, force: true }); } catch {
      try { unlock(file); rmSync(file, { recursive: true, force: true }); } catch (e) { out.refused.push({ file, why: "cannot remove (" + why(e) + ")" }); }
    }
  };
  let names;
  try { names = readdirSync(root).sort(); } catch (e) { if (e.code === "ENOENT") return out; throw e; }
  for (const name of names) {
    if (!NAME.test(name) || name.endsWith(".meta.json")) continue;
    const dir = join(root, name);
    let meta, files;
    try {
      if (!lstatSync(dir).isDirectory() || !(meta = readOutboxMeta(dir))) continue;
      files = readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
    } catch (e) { out.refused.push({ file: dir, why: "cannot read (" + why(e) + ")" }); continue; }
    for (const f of files) {
      const file = join(dir, f);
      let ev;
      try { const got = readDraft(file); ev = got.why ? got : eventOf(got.text, meta, f); } catch (e) { ev = { why: "cannot read (" + why(e) + ")" }; }
      if (ev.why) { out.refused.push({ file, why: ev.why }); remove(file); continue; }
      try { out.drained.push({ file, event: await append(ev.fields) }); }
      catch (e) { if (typeof e?.code === "string") throw e; out.refused.push({ file, why: String(e?.message ?? e) }); }
      remove(file);
    }
  }
  return out;
}
