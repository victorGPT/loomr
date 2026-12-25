import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { clip } from "../core/view.js";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec", SERVE_PORT = 4200, DRAFT_BYTES = 256 * 1024;
export const OUTBOX_KINDS = ["progress", "evidence", "blocked", "reply"], ENGINES = ["claude", "agy", "pi", "codex"];
const DRAFT_FIELDS = ["body", "evidence", "options", "blocked_kind", "blocked_head", "dead_ends"];
const MAY_PASS = /^(?:EAGAIN|EINTR|EIO|EMFILE|ENFILE|ENOMEM)$/, STORE_LOCKED = /^SQLITE_BUSY/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, META_KEYS = ["thread", "attempt", "author", "repo"], META_BYTES = 64 * 1024;
const BRANCH = /^(?!\/|.*\/\/|.*\/$|.*\.\.|.*\.lock$|.*@\{)[A-Za-z0-9._\/-]+$/;
const isText = (v) => typeof v === "string" && v.length > 0;
export const HOST_SECRET_ENV = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITLAB_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN", "LOOMR_DECISION_API_KEY", "JEV_API_KEY", "JEV_OMNI_API_KEY",
  "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "GOOGLE_APPLICATION_CREDENTIALS", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY"];
const ENGINE_ENV = { claude: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"], codex: ["OPENAI_API_KEY", "CODEX_API_KEY"], agy: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  pi: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENROUTER_API_KEY"] };
export const scrubbedEnv = (engine) => HOST_SECRET_ENV.filter((k) => !(ENGINE_ENV[engine] ?? []).includes(k));

export const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

const onPath = (name, env, exists) => (env.PATH ?? "").split(":").filter(Boolean).map((d) => join(d, name)).find(exists) ?? null;
let seatbeltApplies = null;
const seatbeltUsable = () => (seatbeltApplies ??= Bun.spawnSync([SANDBOX_EXEC, "-p", "(version 1)(allow default)", "/usr/bin/true"]).exitCode === 0);
export function detectSandbox(env = process.env, { platform = process.platform, exists = existsSync, usable = seatbeltUsable } = {}) {
  if (platform === "darwin") return exists(SANDBOX_EXEC) && usable() ? "sandbox-exec" : null;
  if (platform === "linux") return onPath("bwrap", env, exists) ? "bwrap" : null;
  return null;
}

export function realPath(p) {
  const abs = resolve(p);
  try { return realpathSync(abs); } catch {}
  const up = dirname(abs);
  return up === abs ? abs : join(realPath(up), basename(abs));
}
const globRegex = (p) => p.split(/(\*\*\/|\*\*|\*|\?)/).map((s) => (s === "**/" ? "(.*/)?" : s === "**" ? ".*" : s === "*" ? (p === "*" ? ".*" : "[^/]*") : s === "?" ? "[^/]" : regexQuote(s))).join("");
const foldersOf = (paths) => [...new Set(paths.flatMap((p) => { const parts = p.split("/"), wild = parts.findIndex((s) => /[*?]/.test(s)), n = wild < 0 ? parts.length - 1 : wild; return Array.from({ length: n }, (_, i) => parts.slice(0, i + 1).join("/")); }))];
const GIT_STATE = "/((HEAD|ORIG_HEAD|AUTO_MERGE|MERGE_HEAD|MERGE_MSG|MERGE_MODE|MERGE_RR|SQUASH_MSG|CHERRY_PICK_HEAD|REVERT_HEAD|REBASE_HEAD|COMMIT_EDITMSG|index|next-index-[0-9]+|logs/HEAD)(\\.lock)?|(rebase-merge|rebase-apply|sequencer)(/.*)?)$";
const SEATS = [".loomr/direct", ".loomr/readonly"];
const regexQuote = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
export const claudeSlug = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, "-");

export function engineState(engine, { home, workspace, uid }) {
  if (engine == null) return [];
  const c = home + "/.claude", a = home + "/.gemini/antigravity-cli", p = home + "/.pi/agent", x = home + "/.codex", slug = claudeSlug(workspace);
  const sub = (base, names) => names.map((n) => ["subpath", base + "/" + n]);
  const STATE = {
    claude: () => [["subpath", c + "/projects/" + slug], ...sub(c, ["session-env", "sessions", "file-history", "shell-snapshots", "tasks"]), ["literal", c + "/history.jsonl"],
      ["literal", home + "/.claude.json"], ["literal", home + "/.claude.json.lock"], ["prefix", home + "/.claude.json.tmp."], ["subpath", home + "/.local/state/claude/locks"],
      ["subpath", home + "/Library/Caches/claude-cli-nodejs/" + slug], ["subpath", "/private/tmp/claude-" + uid + "/" + slug], ["subpath", "/private/tmp/cc-socks"],
      ["regex", "", "/private/tmp/claude-[0-9a-f]+-cwd$"]],
    agy: () => [...sub(a, ["log", "crashes", "cache", "conversations", "brain", "presence", "daemon", "implicit", "annotations", "scratch"]),
      ...["conversation_summaries.db", "history.jsonl", "jetski_state.pbtxt", "jetbox_summaries_proto.pb", "last_check.timestamp", "cli.log", "installation_id"].map((n) => ["prefix", a + "/" + n])],
    pi: () => [["subpath", p + "/sessions"], ...sub(p, ["settings.json.lock", "trust.json.lock", "auth.json.lock", "models-store.json.lock", "install/update.lock"])],
    codex: () => [["regex", x, "/[a-z0-9_]+\\.sqlite(-wal|-shm|-journal)?$"], ...["installation_id", "models_cache.json", "memories.lock"].map((n) => ["literal", x + "/" + n]),
      ...sub(x, ["sessions", "archived_sessions", "log", "tmp", ".tmp", "shell_snapshots", "thread-writer-locks", "mcp-oauth-locks", "cache"])],
  };
  if (!STATE[engine]) throw new Error("unknown engine " + JSON.stringify(engine) + ": one of " + ENGINES.join(", ") + ", or null");
  return STATE[engine]();
}

export function darwinProfile({ workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], home, uid = 0, darwinTemp = null, darwinCache = null, mode = "clone", gitDir = null, commonDir = null, branch = null, critical = [], feed = null, cwd = workspace }) {
  const params = {}, at = (key, value) => { if (!isText(value) || !value.startsWith("/")) throw new Error(key + " must be an absolute path, got " + JSON.stringify(value)); params[key] = value; return '(param "' + key + '")'; };
  const ports = denyPorts.map((n) => (Number.isInteger(n) && n > 0 && n < 65536 ? n : (() => { throw new Error("denyPorts takes ports 1-65535, got " + JSON.stringify(n)); })()));
  if (!["clone", "worktree", "direct", "readonly"].includes(mode)) throw new Error('mode is "clone", "worktree", "direct" or "readonly"');
  if (!isText(home)) throw new Error("home is required");
  const caches = [], allow = [], deny = [], unlink = [], objects = [], shut = [], readonly = mode === "readonly", direct = mode === "direct";
  const WS = at("WS", workspace), TMP = at("TMP", tmp);
  allow.push(...(readonly || direct ? [] : ["(subpath " + WS + ")"]), "(subpath " + TMP + ")"); unlink.push("(literal " + WS + ")");
  if (outbox) { const OB = at("OUTBOX", outbox); allow.push("(subpath " + OB + ")"); unlink.push("(literal " + OB + ")"); }
  if (darwinTemp) caches.push("(subpath " + at("DARWIN_T", darwinTemp) + ")");
  if (darwinCache) caches.push("(subpath " + at("DARWIN_C", darwinCache) + ")");
  allow.push('(literal "/dev/null")', '(literal "/dev/ptmx")', '(regex #"^/dev/tty")', '(regex #"^/private/tmp/diff\\.' + "[A-Za-z0-9]".repeat(8) + '$")');
  if (mode === "worktree" || direct) {
    if (!isText(branch) || !BRANCH.test(branch)) throw new Error(mode + " mode needs a plain branch name, got " + JSON.stringify(branch));
    at("COMMON", commonDir);
    const cat = (k, rel) => '(string-append (param "' + k + '") "' + rel + '")';
    at("COMMON_RE", regexQuote(commonDir));
    const parts = branch.split("/"), ns = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
    allow.push("(subpath " + cat("COMMON", "/objects") + ")", "(literal " + cat("COMMON", "/packed-refs.lock") + ")",
      ...["refs/heads/", "logs/refs/heads/"].flatMap((r) => [branch, branch + ".lock", ...ns].map((n) => "(literal " + cat("COMMON", "/" + r + n) + ")")));
    deny.push("(subpath " + cat("COMMON", "/objects/info") + ")");
    if (direct) {
      allow.push('(regex (string-append "^" (param "COMMON_RE") "' + GIT_STATE.replace(/\\/g, "\\\\") + '"))');
      shut.push("(subpath " + cat("WS", "/.git") + ")", ...SEATS.map((s) => "(subpath " + cat("WS", "/" + s) + ")"));
      critical.forEach((p, i) => { at("C" + i, regexQuote(workspace) + "/" + globRegex(p.replace(/\/+$/, "")) + "(/.*)?$"); shut.push('(regex (string-append "^" (param "C' + i + '")))'); });
      if (feed?.startsWith(workspace + "/")) shut.push("(prefix " + at("FEED", feed) + ")", ...(dirname(feed) === workspace ? [] : ["(subpath " + at("FEED_DIR", dirname(feed)) + ")"]));
      foldersOf([...SEATS, ...critical, ...(feed?.startsWith(workspace + "/") ? [feed.slice(workspace.length + 1)] : [])].map((p) => p.replace(/\/+$/, ""))).forEach((d, i) => unlink.push("(literal " + at("D" + i, workspace + "/" + d) + ")"));
    } else {
      const GD = at("GITDIR", gitDir);
      allow.push("(subpath " + GD + ")");
      deny.push("(literal " + cat("WS", "/.git") + ")", ...["commondir", "gitdir", "config.worktree"].map((n) => "(literal " + cat("GITDIR", "/" + n) + ")"));
      unlink.push("(literal " + GD + ")");
    }
    allow.push(...["/Library/pnpm/store", "/Library/Caches/pnpm"].map((p, i) => "(subpath " + at("PNPM" + i, home + p) + ")"));
    unlink.push("(literal " + cat("COMMON", "/objects") + ")", '(regex (string-append "^" (param "COMMON_RE") "/objects/[0-9a-f][0-9a-f]$"))');
    objects.push('(regex (string-append "^" (param "COMMON_RE") "/objects/[0-9a-f][0-9a-f]/[0-9a-f]+$"))', '(regex (string-append "^" (param "COMMON_RE") "/objects/pack/pack-[0-9a-f]+\\\\."))');
  }
  engineState(engine, { home, workspace: cwd, uid }).forEach(([match, path, tail], i) => {
    const key = "S" + i;
    if (match === "regex") { if (path) at(key, regexQuote(path)); allow.push('(regex (string-append "^" ' + (path ? '(param "' + key + '")' : '""') + ' "' + tail.replace(/\\/g, "\\\\") + '"))'); return; }
    allow.push("(" + match + " " + at(key, path) + ")");
    if (match === "subpath") unlink.push("(literal (param \"" + key + "\"))");
  });
  const secrets = [["SSH", "subpath", "/.ssh"], ["AWS", "subpath", "/.aws"], ["GH", "subpath", "/.config/gh"], ["LOOMR", "subpath", "/.config/loomr"], ["NETRC", "literal", "/.netrc"]].map(([k, m, rel]) => "(" + m + " " + at(k, home + rel) + ")");
  const profile = ["(version 1)", "(allow default)", "(deny file-write*)",
    ...(caches.length ? ["(allow file-write*\n  " + caches.join("\n  ") + ")"] : []), ...(readonly ? ["(deny file-write* (subpath " + WS + "))"] : []),
    ...(direct ? ["(allow file-write* (subpath " + WS + "))", "(deny file-write* file-link\n  " + shut.join("\n  ") + ")"] : []),
    "(allow file-write*\n  " + allow.join("\n  ") + ")",
    ...(deny.length ? ["(deny file-write*\n  " + deny.join("\n  ") + ")"] : []),
    "(deny file-write-unlink\n  " + unlink.join("\n  ") + ")",
    ...(objects.length ? ["(deny file-write-data file-write-unlink file-write-mode\n  " + objects.join("\n  ") + ")"] : []),
    "(deny file-read*\n  " + secrets.join("\n  ") + ")",
    ...(ports.length ? ["(deny network-outbound\n  " + ports.map((n) => '(remote ip "localhost:' + n + '")').join("\n  ") + ")"] : []),
    "(deny network-outbound (remote unix-socket))",
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")) (remote unix-socket (subpath ' + TMP + ")))",
    '(allow process-exec (literal "/bin/ps") (with no-sandbox))'].join("\n") + "\n";
  return { profile, params };
}

export function bwrapArgv({ bwrap, argv, workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], home, mode = "clone", exists = existsSync }) {
  if (engine != null) throw new Error("bwrap cannot confine an engine: its state set needs rules bubblewrap lacks; run engines under sandbox-exec");
  if (mode !== "clone") throw new Error("bwrap confines a private clone only");
  const bind = [workspace, tmp, ...(outbox ? [outbox] : [])].flatMap((p) => ["--bind", p, p]);
  const mask = [home + "/.ssh", home + "/.aws", home + "/.config/gh", home + "/.config/loomr", home + "/.local/state/herdr-core", home + "/.config/herdr-app"].filter(exists).flatMap((p) => ["--tmpfs", p]);
  const netrc = exists(home + "/.netrc") ? ["--ro-bind", "/dev/null", home + "/.netrc"] : [];
  return [bwrap, "--die-with-parent", "--new-session", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...bind, ...mask, ...netrc, ...(denyPorts.length ? ["--unshare-net"] : []),
    ...scrubbedEnv(engine).flatMap((k) => ["--unsetenv", k]), "--setenv", "TMPDIR", tmp, "--setenv", "TMPPREFIX", tmp + "/zsh", ...(outbox ? ["--setenv", "LOOMR_OUTBOX", outbox] : []), "--", ...argv];
}

const getconf = (name) => { const r = Bun.spawnSync(["getconf", name]); return r.exitCode === 0 ? String(r.stdout).trim() || null : null; };
function gitDirOf(workspace) {
  const text = readFileSync(join(workspace, ".git"), "utf8"), m = /^gitdir: (.+)$/m.exec(text);
  if (!m) throw new Error(workspace + "/.git names no gitdir: worktree mode needs a linked worktree");
  return realPath(resolve(workspace, m[1].trim()));
}
export function confineArgv({ argv, workspace, tmp, outbox = null, engine = null, denyPorts = [SERVE_PORT], env = process.env, mode = "clone", commonDir = null, branch = null, critical = [], feed = null, cwd = workspace, sandbox = detectSandbox(env), darwinTemp, darwinCache, uid = process.getuid?.() ?? 0 }) {
  if (!Array.isArray(argv) || !argv.length || !argv.every(isText)) throw new Error("argv must be a non-empty string[]");
  if (!sandbox) throw new Error("no OS sandbox here: need " + SANDBOX_EXEC + " (macOS) or bwrap on PATH (Linux)");
  if (!isText(workspace) || !isText(tmp)) throw new Error("workspace and tmp are required");
  const home = realPath(env.HOME ?? "/"), ws = realPath(workspace), tp = realPath(tmp), ob = outbox ? realPath(outbox) : null;
  const vars = ["TMPDIR=" + tp + "/", "TMPPREFIX=" + tp + "/zsh", ...(ob ? ["LOOMR_OUTBOX=" + ob] : [])];
  if (sandbox === "bwrap") return { argv: bwrapArgv({ bwrap: onPath("bwrap", env, existsSync), argv, workspace: ws, tmp: tp, outbox: ob, engine, denyPorts, home, mode }), profile: null, params: {} };
  if (sandbox !== "sandbox-exec") throw new Error("unknown sandbox " + JSON.stringify(sandbox));
  const dt = darwinTemp === undefined ? getconf("DARWIN_USER_TEMP_DIR") : darwinTemp, dc = darwinCache === undefined ? getconf("DARWIN_USER_CACHE_DIR") : darwinCache;
  const wt = mode === "worktree" ? { gitDir: gitDirOf(ws), commonDir: realPath(commonDir ?? (() => { throw new Error("worktree mode needs commonDir"); })()), branch } : mode === "direct" ? { commonDir: join(ws, ".git"), branch, critical, feed: feed && realPath(feed) } : {};
  const { profile, params } = darwinProfile({ workspace: ws, tmp: tp, outbox: ob, engine, denyPorts, home, uid, darwinTemp: dt && realPath(dt), darwinCache: dc && realPath(dc), mode, cwd: realPath(cwd), ...wt });
  return { argv: [SANDBOX_EXEC, ...Object.entries(params).flatMap(([k, v]) => ["-D", k + "=" + v]), "-p", profile, "/usr/bin/env", ...scrubbedEnv(engine).flatMap((k) => ["-u", k]), ...vars, ...argv], profile, params };
}

function unlock(path) {
  if (!lstatSync(path).isDirectory()) return;
  chmodSync(path, 0o700);
  for (const name of readdirSync(path)) unlock(join(path, name));
}
export function removeTree(path) {
  try { rmSync(path, { recursive: true, force: true }); } catch { unlock(path); rmSync(path, { recursive: true, force: true }); }
}

export const outboxRoot = (feedFile) => join(dirname(resolve(feedFile)), "outbox");
const metaPath = (root, attemptId) => join(root, attemptId + ".meta.json");

function checkMeta(meta) {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) throw new Error("outbox meta must be an object");
  for (const k of META_KEYS) if (!isText(meta[k])) throw new Error("outbox meta needs " + k);
  if (meta.role !== undefined && meta.role !== "worker") throw new Error("an outbox belongs to a worker, not " + JSON.stringify(meta.role));
  if (meta.owns !== undefined && (!Array.isArray(meta.owns) || !meta.owns.length || !meta.owns.every(isText))) throw new Error("outbox meta owns is a non-empty string[] when set");
  return { thread: meta.thread, attempt: meta.attempt, author: meta.author, repo: meta.repo, role: "worker", ...(meta.owns === undefined ? {} : { owns: meta.owns }) };
}
function saveMeta(root, attemptId, meta) {
  const text = JSON.stringify(checkMeta(meta)) + "\n", bytes = Buffer.byteLength(text), tmp = join(root, "." + attemptId + "." + process.pid + ".meta.tmp");
  if (bytes > META_BYTES) throw new Error("outbox meta is " + bytes + " bytes, over the " + META_BYTES + " cap: name fewer paths in OWNS");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, metaPath(root, attemptId));
}

export function prepareOutbox(root, attemptId, meta) {
  if (!NAME.test(attemptId ?? "") || attemptId.endsWith(".meta.json")) throw new Error("bad outbox attempt id: " + JSON.stringify(attemptId));
  const dir = join(root, attemptId);
  saveMeta(root, attemptId, meta);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error(dir + " is not a directory");
  return dir;
}

export function readOutboxMeta(outboxDir) {
  const path = metaPath(dirname(outboxDir), basename(outboxDir));
  try { const st = lstatSync(path); if (!st.isFile() || st.size > META_BYTES) return null; return checkMeta(JSON.parse(readFileSync(path, "utf8"))); } catch { return null; }
}

export function refreshOutboxOwns(root, thread, owns) {
  if (!existsSync(root)) return 0;
  const held = readdirSync(root).filter((n) => NAME.test(n) && n.endsWith(".meta.json")).map((n) => n.slice(0, -".meta.json".length)).map((id) => [id, readOutboxMeta(join(root, id))]).filter(([, meta]) => meta?.thread === thread);
  for (const [id, meta] of held) saveMeta(root, id, { ...meta, owns });
  return held.length;
}

export function writeOutboxDraft(outboxDir, draft) {
  const text = JSON.stringify(draft), bytes = Buffer.byteLength(text);
  if (bytes > DRAFT_BYTES) throw new Error("outbox draft is " + bytes + " bytes, over the " + DRAFT_BYTES + " cap");
  const name = Math.floor((performance.timeOrigin + performance.now()) * 1000).toString(36).padStart(12, "0") + "-" + [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const tmp = join(outboxDir, name + ".tmp"), path = join(outboxDir, name + ".json");
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
  return path;
}

function readDraft(path) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return { why: "symlink" };
  if (!st.isFile()) return { why: "not a regular file" };
  if (st.nlink !== 1) return { why: "hard link" };
  if (st.size > DRAFT_BYTES) return { why: "over " + DRAFT_BYTES + " bytes" };
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const f = fstatSync(fd);
    if (!f.isFile() || f.ino !== st.ino || f.size > DRAFT_BYTES) return { why: "changed while read" };
    const buf = Buffer.alloc(f.size), n = f.size ? readSync(fd, buf, 0, f.size, 0) : 0;
    return { text: buf.subarray(0, n).toString("utf8") };
  } finally { closeSync(fd); }
}

export function outboxFields(draft, meta, key) {
  if (draft === null || typeof draft !== "object" || Array.isArray(draft)) return { why: "not an object" };
  if (!OUTBOX_KINDS.includes(draft.kind)) return { why: "kind " + clip(String(JSON.stringify(draft.kind)), 60) + " is not one of " + OUTBOX_KINDS.join("|") };
  const own = Object.fromEntries(DRAFT_FIELDS.filter((k) => draft[k] != null).map((k) => [k, draft[k]]));
  return { fields: { ...own, kind: draft.kind, role: "worker", thread: meta.thread, repo: meta.repo, author: meta.author, attempt: meta.attempt, blocked_kind: own.blocked_kind === "awaiting_approval" ? "needs_input" : own.blocked_kind ?? null,
    idempotency_key: "outbox:" + meta.thread + ":" + meta.attempt + ":" + (isText(draft.idempotency_key) ? draft.idempotency_key : key) } };
}

function eventOf(text, meta, key) {
  let draft;
  try { draft = JSON.parse(text); } catch { return { why: "not JSON" }; }
  return outboxFields(draft, meta, key);
}

const refusalOf = (meta, name, why, text) => ({
  kind: "progress", role: "system", author: "loomr", thread: meta.thread, repo: meta.repo, attempt: meta.attempt,
  body: "refused and deleted an outbox draft of " + meta.author + ": " + clip(why, 240) + " (" + clip(JSON.stringify(name), 80) + ")",
  idempotency_key: ["outbox_refused", meta.thread, meta.attempt, name, createHash("sha256").update(why + "\0" + (text ?? "")).digest("hex").slice(0, 16)].join(":"),
});

export async function drainOutbox(root, { check, append }) {
  const out = { drained: [], refused: [], failed: [] }, why = (e) => String(e?.code ?? e?.message ?? e);
  const remove = (file) => { try { removeTree(file); } catch (e) { out.failed.push({ file, why: "cannot remove (" + why(e) + ")" }); } };
  const read = (file, name, meta) => {
    let got;
    try { got = readDraft(file); } catch (e) {
      if (e.code === "ENOENT") return null;
      if (MAY_PASS.test(e.code)) throw e;
      return { why: "cannot read (" + why(e) + ")" };
    }
    const ev = got.why ? got : eventOf(got.text, meta, name);
    if (ev.fields) try { check(ev.fields); } catch (e) { return { why: String(e?.message ?? e), text: got.text }; }
    return { ...ev, text: got.text };
  };
  let names;
  try { names = readdirSync(root).sort(); } catch (e) { if (e.code === "ENOENT") return out; throw e; }
  for (const name of names) {
    if (!NAME.test(name) || name.endsWith(".meta.json")) continue;
    const dir = join(root, name);
    let files;
    try { files = lstatSync(dir).isDirectory() ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort() : []; }
    catch (e) { if (e.code !== "ENOENT") out.failed.push({ file: dir, why: "cannot read (" + why(e) + ")" }); continue; }
    const meta = files.length ? readOutboxMeta(dir) : null;
    if (files.length && !meta) out.failed.push({ file: dir, why: "no outbox meta names its thread" });
    for (const f of meta ? files : []) {
      const file = join(dir, f);
      try {
        const got = read(file, f, meta);
        if (!got) continue;
        const event = await append(got.fields ?? refusalOf(meta, f, got.why, got.text));
        if (got.fields) out.drained.push({ file, event }); else out.refused.push({ file, why: got.why });
      } catch (e) {
        out.failed.push({ file, why: "not recorded (" + [e?.code, clip(e?.message ?? e, 160)].filter(Boolean).join(": ") + ")" });
        if (STORE_LOCKED.test(e?.code)) return out;
        continue;
      }
      remove(file);
    }
  }
  return out;
}
