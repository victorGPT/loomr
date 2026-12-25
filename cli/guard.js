import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync, rmSync, readFileSync, renameSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { kvGet, kvPut, kvUpdate } from "./store.js";
import { bare, isOrchestrator, markerOf, nameTerminal, readMarker, scopeAfter, terminalMarkers, validSession, writeMarker } from "./registry.js";
import { carriesDigest, commitLeadCursor, leadKey, sendersOf, takeDelta } from "./notify-queue.js";
import { look, readFeed, repoOfCwd } from "./ledger.js";
import { decisionOf } from "./config.js";
import { frontmatter } from "./skills.js";
import { loadContractSync } from "./contract.js";
import { isBlocked, isPending } from "../core/view.js";

export const HOOK_MATCHER = "Edit|Write|MultiEdit|NotebookEdit|Bash|Read|Grep|Glob";
export const BRIEF_MATCHER = "compact|clear";
export const AGENT_HOOKS = {
  agy: { key: "loomr-guard", matcher: "edit_file|write_file|run_command|ask_question|read_file", events: [["Stop", "stop", 5], ["PreInvocation", "pre-invocation", 10]] },
  codex: { key: "hooks", matcher: "apply_patch|Bash", events: [] },
};
export const STOP_WINDOW_MS = 600_000;
export const STOP_REASON = "You asked the human in chat, but nothing is in the Inbox. Make reversible decisions yourself and keep going. If the human must decide, run loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option <A> --option <B> --recommend <A> \"<context>\" first, then stop.";
export const ASK_QUESTION_REASON = "A lead does not ask the human through ask_question: the web and mobile Inbox cannot reliably answer an AGY terminal picker (flockbook-modfeed rejects multi-question and wrapped prompts). Make reversible decisions yourself and keep going. If the human must decide, put it in the Loomr Inbox: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option \"<A>\" --option \"<B>\" --recommend \"<A>\" \"<context>\" (no thread fits: loomr post one first), then stop.";
export const LEAD_READ_SLICE_MAX = 80;
export const LEAD_READ_REASON = "A lead's context is for decisions, not source code. Delegate source investigation to a lightweight read-only subagent (e.g. flash/haiku) and have it return only the conclusion. To check one spot yourself, read a slice of at most " + LEAD_READ_SLICE_MAX + " lines (Read with limit, read_file with StartLine and EndLine). Docs, logs and manifests such as package.json stay open in full.";
const MANIFESTS = new Set(["package.json", "mod.json", "tsconfig.json", "jsconfig.json", "biome.json"]);
const CODE = new Set("js mjs cjs jsx ts mts cts tsx py rb go rs java kt kts swift c h cc cpp hpp m mm cs php sh bash zsh fish sql vue svelte css scss sass less html lua dart scala ex exs zig ipynb json jsonc yaml yml toml".split(" "));
const ASKS = /\u7b49\u4f60[:\uff1a]|\u7b49\u4f60(\u6765)?(\u62cd\u677f|\u5b9a|\u51b3\u5b9a|\u786e\u8ba4|\u9009|\u56de\u590d)|\u8bf7(\u4f60)?\u62cd\u677f|\u4f60(\u6765)?\u5b9a[\u5427\u3002\uff1f?\uff01!]|\u7531\u4f60(\u6765)?\u5b9a|\u9009\s*\S{1,20}?\s*\u8fd8\u662f|[AB12\u4e00\u4e8c]\s*\u8fd8\u662f\s*[AB12\u4e00\u4e8c]|\u4f60\u56de[\u300c"\u201c]|\u786e\u8ba4\u4e00\u4e0b|\u8981\u4e0d\u8981|\u662f\u5426\u9700\u8981\u4f60|\bwaiting (for|on) your\b|\byour call\b|\bshould I\b|\bdo you want me to\b|\bwhich (one|option) (do|would|should) you\b|\blet me know (which|whether|if)\b/i;

export const asksHuman = (text) => typeof text === "string" && ASKS.test(text);

function repoRoot(from, home) {
  for (let dir = from; dir !== "/"; dir = dirname(dir)) {
    if (dir === home || dir === home + "/.claude") return null;
    if (existsSync(dir + "/.git")) return dir;
  }
  return null;
}
export const isRepoCode = (path, home) => CODE.has(extname(path).slice(1).toLowerCase()) && repoRoot(dirname(path), home) !== null;
const isManifest = (path, home) => MANIFESTS.has(basename(path)) || path.startsWith(repoRoot(dirname(path), home) + "/.loomr/");

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?\s*\2(?=\n|$)/g;

export function bashTargets(command) {
  const s = command
    .replace(HEREDOC, "$3")
    .replace(/(["'])(.*?)\1/g, (_, q, body) => (/[\s<>|;&]/.test(body) ? q + q : body));
  const out = [...s.matchAll(/(?:^|[^<>])(?:&|\d)?>>?\|?\s*([^\s;|&<>()]+)/g)].map((m) => m[1]);
  for (const seg of s.split(/[;|&\n]+/)) {
    const words = seg.trim().split(/\s+/);
    const at = programAt(words);
    const cmd = words[at] ?? "", args = words.slice(at + 1);
    if (cmd === "tee" || (/^(sed|gsed|perl|ruby)$/.test(cmd) && args.some((a) => /^-[a-zA-Z]*i/.test(a)))) out.push(...args.filter((a) => !a.startsWith("-")));
  }
  return out;
}

export const ENVELOPE = /^\s*<(hc|loomr)(\s|>)/i;
export const ENVELOPE_REASON = 'blocked: hc send between agents must start with <hc> or <loomr> (or pass --from). Retry with "<hc> ..."';

const tilde = (command) => command.replace(/\$(\{HOME\}|HOME\b)/g, "~");
export const shellCommands = (command) => shellScan(command).cmds;
function shellScan(command) {
  const s = tilde(command).replace(HEREDOC, "$3").replace(/\\\n/g, " "), cmds = [];
  let words = [], w = null, dyn = false, skip = false, async = false;
  const add = (t, expands = false) => { if ((w ?? "") === "" && expands) dyn = true; w = (w ?? "") + t; };
  const end = () => { if (w !== null && !skip) words.push(dyn ? null : w); if (w !== null) skip = false; w = null; dyn = false; };
  const split = () => { end(); skip = false; if (words.length) cmds.push(words); words = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") { const j = s.indexOf("'", i + 1), k = j < 0 ? s.length : j; add(s.slice(i + 1, k)); i = k; }
    else if (c === '"') {
      if (w === null) w = "";
      let j = i + 1;
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === "\\" && j + 1 < s.length && '"\\$`'.includes(s[j + 1])) add(s[++j]);
        else add(s[j], s[j] === "$" || s[j] === "`");
      }
      i = j;
    }
    else if (c === "\\") { add(s[i + 1] ?? ""); i++; }
    else if (c === "#" && w === null) { const j = s.indexOf("\n", i); i = (j < 0 ? s.length : j) - 1; }
    else if (c === "\n") split();
    else if (/\s/.test(c)) end();
    else if (c === "<" || c === ">" || (c === "&" && s[i + 1] === ">")) {
      if (w !== null && /^\d+$/.test(w) && !dyn) { w = null; } else end();
      while (/[<>&|]/.test(s[i + 1] ?? "")) i++;
      skip = true;
    }
    else if (";|&()".includes(c)) {
      if ((c === "&" || c === "|") && s[i + 1] === "&") i++;
      else if (c === "&") async = true;
      split();
    }
    else add(c, c === "$" || c === "`");
  }
  split();
  return { cmds, async };
}

const LOOMR = /(^|\/)(loomr|loom|feed)$/;
const outerAt = (words, from = 0) => words.findIndex((x, i) => i >= from && (x === null || !/^(sudo|env|command|exec|nohup|time|\w+\+?=.*)$/s.test(x)));
function programAt(words, from = 0) {
  const at = outerAt(words, from);
  const cut = LOOMR.test(words[at] ?? "") && words[at + 1] === "verify" ? words.indexOf("--", at) : -1;
  return cut < 0 ? at : programAt(words, cut + 1);
}

export function bareHcSend(command) {
  for (const words of shellCommands(command)) {
    const at = programAt(words);
    if (at < 0 || words[at] === null || !/(^|\/)hc$/.test(words[at])) continue;
    const args = words.slice(at + 1), sub = args.findIndex((x) => x === null || !x.startsWith("-"));
    if (sub < 0 || args[sub] !== "send") continue;
    const pos = [];
    let help = false, from = false;
    for (let i = sub + 1, rest = false; i < args.length; i++) {
      const a = args[i];
      if (rest || a === null || a === "-" || !a.startsWith("-")) { pos.push(a); continue; }
      if (a === "--") rest = true;
      else if (a === "--help" || a === "-h") help = true;
      else if (a === "--from" || a.startsWith("--from=")) from = true;
      else if (a === "--if" || a === "--timeout") i++;
    }
    if (help || from || pos.length < 2 || pos[1] === null || pos[1] === "-") continue;
    if (!ENVELOPE.test(pos.slice(1).join(" "))) return true;
  }
  return false;
}

export const LEAD_OBSERVE_OK_REASON = "A lead does not self-certify observe ok. Delegate live verification against the setpoint to a fresh-context read-only subagent, an external monitor or a human, and let the observer file the ruling. You may still run loomr observe drift yourself.";
const OBSERVE_VALUED = /^--(head|summary|dead-end|witness|url|role|idempotency-key)$/;

export function leadObserveOk(command) {
  return shellCommands(command).some((words) => {
    const at = programAt(words);
    if (at < 0 || !LOOMR.test(words[at] ?? "")) return false;
    const args = words.slice(at + 1), pos = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "--help" || a === "-h") return false;
      if (a === null || !a.startsWith("-")) pos.push(a);
      else if (OBSERVE_VALUED.test(a)) i++;
    }
    return pos[0] === "observe" && pos[1] === "ok";
  });
}

const DISPATCH_IT = " A lead dispatches the work and keeps its own turn free: loomr post --launch for coding, loomr post --exec \"<cmd>\" for a long non-coding job. Acceptance runs in the foreground: loomr verify --thread <T> -- <command>.";
export const LEAD_BG_REASONS = {
  lead_bg_daemon: "lead_bg_daemon: a lead does not start a daemon." + DISPATCH_IT,
  lead_bg_flag: "lead_bg_flag: a lead runs only loomr, git, hc, scripts/harness.sh and the lead_scripts that .loomr/contract.json on main declares in the background." + DISPATCH_IT,
  lead_bg_detach: "lead_bg_detach: a lead does not detach a process with nohup, setsid or a trailing &." + DISPATCH_IT,
  lead_direct_exec: "lead_direct_exec: a lead does not run repo code, tests, evals or servers itself, except a script that lead_scripts in .loomr/contract.json on main declares, run as node <script> <args>." + DISPATCH_IT,
};
const INTERPRETER = /^(node|bun|tsx|python3?(\.\d+)?)$/;
const LAUNCHER = /^(pytest|npm|pnpm|uv)$/;
const RUNS = new Set(["run", "test", "eval"]);
const SERVES = /\bhttp\.server\b|\bBun\.serve\b|\bcreateServer\b/;
const INLINE = /^(-[a-zA-Z]*[ecp]|--eval|--print)(=|$)/;
const JS_FLAG = /^--(no-[a-z-]+|experimental-(strip|transform)-types|enable-source-maps|trace-(warnings|uncaught)|max-old-space-size=\d+)$/;
const PYTHON_FLAG = /^-[uBEIs]+$/;
const LOADER_ENV = /^(NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|BUN_INSPECT_PRELOAD|PYTHON(PATH|HOME|STARTUP|USERBASE)|BASH_ENV|ENV|ZDOTDIR|PATH|LD_\w+|DYLD_\w+)\+?=/;
const EXPORTS = /^(export|declare|typeset|readonly|builtin)$/;
const setsLoader = (words) => words.some((w) => w === null || LOADER_ENV.test(w));
const LEAD_TOOLS = new Set(["loomr", "git", "hc"]);

function leadCommands(command, tainted = false) {
  const { cmds, async } = shellScan(command), out = [];
  let detached = async;
  for (const words of cmds) {
    let at = outerAt(words);
    if (/(^|\/)g?timeout$/.test(words[at] ?? "")) {
      const limit = words.findIndex((x, i) => i > at && !x?.startsWith("-"));
      at = limit < 0 ? -1 : outerAt(words, limit + 1);
    }
    if (at < 0) { tainted ||= setsLoader(words); out.push({ name: "", path: "", args: [] }); continue; }
    const path = words[at] ?? "", name = path.split("/").pop(), args = words.slice(at + 1), loader = tainted || setsLoader(words.slice(0, at));
    tainted ||= EXPORTS.test(name) && setsLoader(args);
    detached ||= name === "setsid" || name === "nohup" || words.slice(0, at).includes("nohup");
    const flag = /^(ba|z|da)?sh$/.test(name) ? args.findIndex((a) => /^-[a-z]*c$/.test(a ?? "")) : -1, script = flag < 0 ? null : args[flag + 1];
    if (typeof script !== "string") { out.push({ name, path, args, loader }); continue; }
    const inner = leadCommands(script, loader);
    detached ||= inner.detached;
    out.push(...inner.cmds);
  }
  return { cmds: out, detached };
}

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

export function leadExec(command, { cwd, home, background = false, daemon = false }) {
  if (daemon) return "lead_bg_daemon";
  const { cmds, detached } = leadCommands(command);
  const stdin = (command.match(HEREDOC) ?? []).join("\n");
  let dir = cwd || "/";
  const abs = (p) => resolve(dir, p.replace(/^~(?=\/|$)/, () => home));
  const inRepo = (p) => p !== "" && (CODE.has(extname(p).slice(1).toLowerCase()) || isFile(abs(p))) && repoRoot(dirname(abs(p)), home) !== null;
  const scripts = new Map();
  const scriptsOf = (root) => {
    if (!scripts.has(root)) scripts.set(root, loadContractSync(root).contract?.lead_scripts ?? []);
    return scripts.get(root);
  };
  const declared = ({ name, path, args, loader }) => {
    if (!INTERPRETER.test(name) || loader || (path.includes("/") && inRepo(path))) return false;
    const at = args.findIndex((a) => a === null || !a.startsWith("-")), harmless = name.startsWith("python") ? PYTHON_FLAG : JS_FLAG;
    if (at < 0 || !/[./]/.test(args[at] ?? "") || !args.slice(0, at).every((a) => harmless.test(a))) return false;
    const script = abs(args[at]), root = isFile(script) ? repoRoot(dirname(script), home) : null;
    if (root === null) return false;
    const rel = relative(root, script);
    return scriptsOf(root).includes(rel) && relative(realpathSync(root), realpathSync(script)) === rel;
  };
  const cleared = new Set();
  if (background && !(cmds.length && cmds.every((c) => LEAD_TOOLS.has(c.name) || /^(\.\/)?scripts\/harness\.sh$/.test(c.path) || (declared(c) && cleared.add(c))))) return "lead_bg_flag";
  if (detached) return "lead_bg_detach";
  for (const cmd of cmds) {
    const { name, args: raw } = cmd;
    const args = raw.filter((a) => a !== null);
    if (name === "cd") { dir = abs(args.find((a) => !a.startsWith("-")) ?? "~"); continue; }
    if (!INTERPRETER.test(name) && !LAUNCHER.test(name)) continue;
    if (SERVES.test(args.join(" ") + "\n" + stdin)) return "lead_direct_exec";
    if (cleared.has(cmd) || declared(cmd)) continue;
    const plain = args.filter((a) => !a.startsWith("-")), code = args.findIndex((a) => INLINE.test(a));
    if (INTERPRETER.test(name) && code >= 0 && args.slice(0, code).every((a) => a.startsWith("-"))) continue;
    if (name === "pytest" ? !args.some((a) => /^(--version|--help|-h|-V)$/.test(a)) : args.includes("--test") || plain.slice(0, 2).some((a) => RUNS.has(a) || a === "pytest")) return "lead_direct_exec";
    if (args.some((a) => inRepo(a.startsWith("-") ? a.slice(a.indexOf("=") + 1 || a.length) : a))) return "lead_direct_exec";
  }
  return null;
}

const SKILL_ROOTS = [".agents/skills", ".gemini/config/skills", ".claude/skills"];
const SLASH = /(?<![\w./~}-])\/([a-z0-9]+(?:[-_:][a-z0-9]+)*)(?![\w/]|\.\w)/gi;
export function unloadedSkills(text, home) {
  const named = new Set([...text.matchAll(SLASH)].map((m) => m[1].toLowerCase())), found = new Map();
  if (!named.size) return [];
  for (const root of SKILL_ROOTS) {
    let dirs;
    try { dirs = readdirSync(join(home, root)).sort(); } catch { continue; }
    for (const dir of dirs) {
      const path = join(home, root, dir, "SKILL.md");
      let source;
      try { source = readFileSync(path, "utf8"); } catch { continue; }
      const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? "";
      if (!/^disable-model-invocation:\s*(["']?)true\1\s*(#.*)?$/m.test(head)) continue;
      for (const name of new Set([dir, frontmatter(source).name || dir])) if (named.has(name.toLowerCase())) found.set(name, [...(found.get(name) ?? []), path, realpathSync(path)]);
    }
  }
  return [...found].filter(([, paths]) => !paths.some((p) => text.includes(p))).map(([name, paths]) => ({ name, path: paths[0] }));
}
export function skillPathProblem(text, home) {
  const missing = unloadedSkills(text, home);
  return missing.length ? "refused: " + missing.map((s) => "/" + s.name).join(", ") + " sets disable-model-invocation: true, so a worker cannot load it by name. Tell the worker in the body to read the file, by its exact path: " + missing.map((s) => s.path).join(" ") : null;
}

export const BRAIN_WATCH_REASON = "agy watches ~/.gemini/antigravity-cli/brain/<id> recursively with kqueue; recursive copy or node_modules into brain/ opens 90k+ FDs and crashes the session with EMFILE. Copy only specific files, put bulk trees in /tmp, or use rsync --exclude=node_modules --exclude=.git.";
const BULK = /(^|\/)(node_modules|\.git)(\/|$)/;
const RECURSIVE = { cp: /^-[a-zA-Z]*[rRaL]|^--(recursive|archive)$/, rsync: /^-[a-zA-Z]*[ar]|^--(recursive|archive)$/ };
const VALUED = { rsync: /^(-[a-zA-Z]*[ef]|--(exclude|include|filter|exclude-from|include-from|rsh))$/, cp: /^-[a-zA-Z]*t$|^--target-directory$/ };
VALUED.mv = VALUED.ln = VALUED.cp;

export function brainBulkCopy(command, { cwd, home }) {
  const brain = resolve(home, ".gemini/antigravity-cli/brain");
  const literal = tilde(command).replace(/(?<!\\)\$/g, "\\$");
  let dir = cwd || "/";
  const abs = (p) => resolve(dir, p.replace(/^~(?=\/|$)/, () => home));
  for (const words of shellCommands(literal)) {
    const at = programAt(words);
    const name = words[at]?.split("/").pop(), args = words.slice(at + 1).filter((a) => a !== null);
    if (name === "cd") { dir = abs(args.find((a) => !a.startsWith("-")) ?? "~"); continue; }
    if (!/^(cp|mv|ln|rsync|ditto)$/.test(name ?? "")) continue;
    const paths = [], excluded = [];
    let target = null, recursive = name === "ditto";
    for (let i = 0, rest = false; i < args.length; i++) {
      const a = args[i];
      if (rest || !a.startsWith("-") || a === "-") { paths.push(a); continue; }
      if (a === "--") { rest = true; continue; }
      recursive ||= Boolean(RECURSIVE[name]?.test(a));
      const eq = a.startsWith("--") ? a.indexOf("=") : -1, flag = eq < 0 ? a : a.slice(0, eq);
      const value = eq >= 0 ? a.slice(eq + 1) : VALUED[name]?.test(a) ? args[++i] ?? "" : null;
      if (flag === "--exclude") excluded.push(value);
      else if (name !== "rsync" && value !== null) target = value;
    }
    const dest = target ?? (paths.length > 1 ? paths.pop() : name === "ln" ? "." : null);
    if (dest === null || dest.startsWith("$") || !(abs(dest) + "/").startsWith(brain + "/")) continue;
    if (paths.some((p) => BULK.test(p))) return true;
    if (recursive && !(name === "rsync" && excluded.some((x) => /(^|[{,/])node_modules([},/]|$)/.test(x ?? "")))) return true;
  }
  return false;
}

function shellCall(input) {
  const call = input?.toolCall, tool = call?.name ?? input?.tool_name, ti = call?.args ?? input?.tool_input;
  const command = tool === "run_command" ? ti?.CommandLine : tool === "Bash" || tool === "bash" ? ti?.command : null;
  return typeof command === "string" ? { command, cwd: ti.Cwd || input.cwd, daemon: tool === "run_command" && ti.IsDaemon === true, background: tool !== "run_command" && ti.run_in_background === true } : null;
}

const patchTargets = (patch) => [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map((m) => m[1]);
const shellTargets = (command) => [...bashTargets(command), ...(command.includes("*** Begin Patch") && shellCommands(command).some((w) => w[programAt(w)] === "apply_patch") ? patchTargets(command) : [])];

function targets(tool, ti) {
  const str = (x) => (typeof x === "string" && x ? [x] : []);
  switch (tool) {
    case "Edit": case "Write": case "MultiEdit": return str(ti.file_path);
    case "NotebookEdit": return str(ti.notebook_path);
    case "edit_file": case "write_file": return str(ti.Path);
    case "apply_patch": return str(ti.command).flatMap(patchTargets);
    case "Bash": return str(ti.command).flatMap(shellTargets);
    case "run_command": return str(ti.CommandLine).flatMap(shellTargets);
    case "edit": case "write": return str(ti.path).map((p) => p.replace(/^@/, ""));
    case "bash": return str(ti.command).flatMap(shellTargets);
    default: return [];
  }
}

const isCount = (n) => Number.isInteger(n) && n > 0;
const isSlice = (n) => isCount(n) && n <= LEAD_READ_SLICE_MAX;

function readsRepo(tool, ti, { abs, cwd, home }) {
  const opens = (path, sliced) => typeof path === "string" && path !== "" && !sliced && isRepoCode(abs(path), home) && !isManifest(abs(path), home);
  switch (tool) {
    case "Read": return opens(ti.file_path, isSlice(ti.limit));
    case "read_file": return opens(ti.Path, isCount(ti.StartLine) && isCount(ti.EndLine) && isSlice(ti.EndLine - ti.StartLine + 1));
    case "Grep": case "Glob": {
      if (typeof ti.path !== "string" || !ti.path) return true;
      const dir = abs(ti.path), within = tool === "Glob" && typeof ti.pattern === "string" ? resolve(dir, ti.pattern) : dir;
      return Boolean(repoRoot(dir, home) || repoRoot(within, home) || repoRoot(cwd, home)?.startsWith(dir === "/" ? dir : dir + "/"));
    }
    default: return false;
  }
}

export function verdict(input, home, { observer = false } = {}) {
  const tool = input.tool_name, cwd = input.cwd || "/";
  const abs = (p) => resolve(cwd, p === "~" || p.startsWith("~/") ? home + p.slice(1) : p);
  if (readsRepo(tool, input.tool_input ?? {}, { abs, cwd, home })) return LEAD_READ_REASON;
  const shell = shellCall(input);
  if (!observer && shell && leadObserveOk(shell.command)) return LEAD_OBSERVE_OK_REASON;
  const exec = !observer && shell && leadExec(shell.command, { ...shell, home });
  if (exec) return LEAD_BG_REASONS[exec];
  const hits = targets(tool, input.tool_input ?? {});
  const path = hits.map(abs).find((p) => isRepoCode(p, home));
  return path ? "A lead session does not edit repo code (" + tool + " → " + path + "). Dispatch a worker: loomr post --repo <r> --title <t> --launch --model <m> --repo-dir <dir> --body -. To edit it yourself, run loomr guard off first." : null;
}

function armed(text, feedFile, env) {
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  if (!input || input.agent_id) return null;
  return (isOrchestrator(feedFile, input.session_id) || isOrchestrator(feedFile, env.HC_TERMINAL_ID) || isOrchestrator(feedFile, env.REX_BLOCK)) ? input : null;
}

export function envelopeVerdict(text, env = {}) {
  if (!env.HC_TERMINAL_ID || !/\bhc\b[\s\S]*\bsend\b/.test(text)) return null;
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  const cmd = ["Bash", "bash"].includes(input?.tool_name) ? input.tool_input?.command : null;
  return typeof cmd === "string" && bareHcSend(cmd) ? ENVELOPE_REASON : null;
}

export const hook = (text, feedFile, home, env = {}) => { const e = envelopeVerdict(text, env); if (e) return e; const i = armed(text, feedFile, env); return i && verdict(i, home); };

export function inCodexServer(pid = process.ppid) {
  for (let i = 0; i < 16 && pid > 1; i++) {
    const row = Bun.spawnSync(["ps", "-ww", "-o", "ppid=,command=", "-p", String(pid)]).stdout.toString().match(/^\s*(\d+)\s+(.*)/);
    if (!row) return true;
    const codex = row[2].match(/^(?:.*?\/)?codex(?: (\S+)|$)/);
    if (codex) return codex[1] === "app-server";
    pid = Number(row[1]);
  }
  return false;
}

export function preToolUse(text, feedFile, home, env = {}, agent = null, shared = inCodexServer) {
  let input = null;
  try { input = JSON.parse(text); } catch {}
  const call = input?.toolCall, agy = Boolean(call) || agent === "agy";
  const shell = shellCall(input);
  if (shell && brainBulkCopy(shell.command, { cwd: shell.cwd, home })) return { reason: BRAIN_WATCH_REASON, agy };
  if (!agy && agent !== "codex") { const reason = hook(text, feedFile, home, env); return reason && { reason, agy }; }
  if (!input) return null;
  const on = (...keys) => keys.some((k) => isOrchestrator(feedFile, k));
  if (!on(input.session_id, input.conversationId, input.rootConversationId) && !(on(env.HC_TERMINAL_ID, env.REX_BLOCK) && (agy || !shared()))) return null;
  if (agy && call?.name === "ask_question") return { reason: ASK_QUESTION_REASON, agy };
  const subagent = input.conversationId && input.rootConversationId && input.conversationId !== input.rootConversationId;
  if (agy && subagent && call?.name === "read_file") return null;
  const reason = verdict(agy ? { tool_name: call?.name, tool_input: call?.args, cwd: input.cwd } : input, home, { observer: Boolean(agy && subagent) });
  return reason && { reason, agy };
}

function markedLead(ids, feedFile, env) {
  const own = [...ids, env.HC_TERMINAL_ID, env.REX_BLOCK].filter(validSession).map((k) => readMarker(markerOf(feedFile, k))).filter((m) => m && m.guard !== false);
  const terminal = env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || own.find((m) => typeof m.terminal === "string" && m.terminal)?.terminal || null;
  return { own, terminal, repo: own.find((m) => typeof m.repo === "string" && m.repo)?.repo ?? null };
}
async function leadOf({ ids, cwd }, feedFile, env, known) {
  const { own, terminal, repo: named } = markedLead(ids, feedFile, env);
  if (named) return { repo: named, terminal };
  for (const dir of [...own.map((m) => m.cwd), cwd]) { const repo = typeof dir === "string" && repoOfCwd(dir, known); if (repo) return { repo, terminal }; }
  return { repo: typeof cwd === "string" && cwd ? (await import("./outline.js")).cwdRepo(cwd) : null, terminal };
}

export const TRANSCRIPT_TAIL = 32 * 1024;
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.flatMap((b) => (typeof b === "string" ? [b] : b?.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("\n") : "");
export function lastAssistantText(path) {
  let fd, text;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size, start = Math.max(0, size - TRANSCRIPT_TAIL), buf = Buffer.alloc(size - start);
    text = buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, start));
    if (start) text = text.slice(text.indexOf("\n") + 1);
  } catch { return ""; } finally { if (fd !== undefined) closeSync(fd); }
  for (const line of text.split("\n").reverse()) {
    let step;
    try { step = JSON.parse(line); } catch { continue; }
    const who = isObject(step) ? step.role ?? step.message?.role ?? step.type : null;
    if (who === "user" || who === "USER_INPUT") return "";
    if (who === "assistant" || who === "PLANNER_RESPONSE") return textOf(step.content ?? step.message?.content ?? step.text);
  }
  return "";
}

function stopping(text, feedFile, env, agent) {
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  if (!isObject(input)) return null;
  if (agent === "agy" || ["conversationId", "rootConversationId", "continuationActive", "transcriptPath"].some((k) => k in input)) {
    if (input.continuationActive === true || (input.terminationReason && input.terminationReason !== "NO_TOOL_CALL")) return null;
    const ids = [input.conversationId, input.rootConversationId];
    if (![...ids, env.HC_TERMINAL_ID, env.REX_BLOCK].some((k) => isOrchestrator(feedFile, k))) return null;
    const said = typeof input.transcriptPath === "string" && input.transcriptPath ? lastAssistantText(resolve(input.cwd || "/", input.transcriptPath)) : "";
    return { ids, cwd: input.cwd, said, agy: true };
  }
  const lead = armed(text, feedFile, env);
  return lead && !lead.stop_hook_active ? { ids: [lead.session_id], cwd: lead.cwd, said: lead.last_assistant_message, agy: false } : null;
}

export const EVIDENCE_WINDOW_MS = 86_400_000;
export const evidenceReason = (threads) => "Worker evidence on " + threads.join(", ") + " is still unaddressed. Before you stop, verify it (in a checkout that holds the commit: loomr verify --thread <T> -- <acceptance command>), reply with the rework it needs, put the decision in the Inbox: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option <A> --option <B> --recommend <A> \"<context>\", or, for a finished exec job, which has no commit to verify, use its result and run loomr withdraw <T>.";
export const questionReason = (threads) => "Open worker questions on " + threads.join(", ") + ": a worker's blocked, a failed exec job's too, waits on you and is in no Inbox. Before you stop, settle each one: answer it with loomr reply <T> --kind decision --role lead \"<answer>\", drop it with loomr withdraw <T> \"<reason>\", or, if the human must decide, pass it on: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option <A> --option <B> --recommend <A> \"<context>\". A decision does not close a worker's awaiting_approval question: withdraw it or pass it on.";
export const WAITING_REASON = "You are holding the work for a human, but nothing is in the Inbox. Make reversible decisions yourself and keep going. If the human must decide, run loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option <A> --option <B> --recommend <A> \"<context>\" on the thread it concerns (none fits: loomr post a thread for it first), then stop.";
const TRANSITIONS = new Set(["intent", "dispatch", "verify", "decision", "reply", "withdraw", "supersede", "reparent"]);
const ANSWERS = new Set(["reply", "decision", "dispatch"]);

export function owedEvidence(events, threads, repo, now) {
  const mine = threads.filter((t) => t.repo === repo && !t.retired);
  const open = new Set(mine.filter((t) => !t.verified).map((t) => t.thread)), owed = new Map();
  for (const e of events) {
    if (!open.has(e.thread)) continue;
    if (e.kind === "evidence" && e.role === "worker") owed.set(e.thread, e);
    else if (e.kind === "blocked" || (ANSWERS.has(e.kind) && e.role !== "worker")) owed.delete(e.thread);
  }
  return [...owed.values()].filter((e) => now - Date.parse(e.ts) <= EVIDENCE_WINDOW_MS).map((e) => e.thread);
}

export const owedAnswers = (threads, repo) => threads.filter((t) => t.repo === repo && !t.retired && isBlocked(t) && !isPending(t)).map((t) => t.thread);

function transitioned(events, { repo, terminal }, now) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (now - Date.parse(e.ts) > STOP_WINDOW_MS) return false;
    if (e.repo !== repo || !TRANSITIONS.has(e.kind)) continue;
    if (terminal ? bare(e.terminal) === bare(terminal) : e.role === "orchestrator" || e.kind === "verify") return true;
  }
  return false;
}

export const READY_WINDOW_MS = 86_400_000;
const PARENT_DEPTH = 16;
export const readyReason = (threads) => "Ready phases with no worker yet: " + threads.join(", ") + ". Every step they need is done, so the plan goes on. Before you stop, dispatch each one: loomr dispatch <T> --launch --model <m> --repo-dir <path>, put what holds it in the Inbox: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --role lead --option <A> --option <B> --recommend <A> \"<context>\", or drop it: loomr withdraw <T> \"<reason>\" (on the parent thread, that pauses the whole plan).";

function parentHalted(t, byId) {
  const seen = new Set([t.thread]);
  for (let p = byId.get(t.parent_thread); p && !seen.has(p.thread) && seen.size <= PARENT_DEPTH; p = byId.get(p.parent_thread)) {
    if (p.retired || p.blocked_kind) return true;
    seen.add(p.thread);
  }
  return false;
}

export function readyPhases(events, threads, repo, now) {
  const ready = threads.filter((t) => t.repo === repo && !t.retired && !t.verified && !t.blocked_kind && !t.dispatched_at && !t.terminal && t.needs.length > 0 && t.needs_open.length === 0);
  if (!ready.length) return [];
  const byId = new Map(threads.map((t) => [t.thread, t])), needed = new Set(ready.flatMap((t) => t.needs)), settled = new Map();
  const settle = (id, ts) => settled.set(id, Math.max(settled.get(id) ?? 0, Date.parse(ts) || 0));
  for (const id of needed) settle(id, byId.get(id)?.verified_at);
  for (const e of events) if (e.kind === "observe_ok" && needed.has(e.thread)) settle(e.thread, e.ts);
  const since = (t) => Math.max(Date.parse(t.created), ...t.needs.map((id) => settled.get(id)));
  return ready.filter((t) => since(t) >= now - READY_WINDOW_MS && !parentHalted(t, byId)).map((t) => t.thread).sort();
}

const BREAKER = "breaker";
export const breakerAt = (feedFile, key) => kvGet(feedFile, BREAKER, key)?.cursor;
export function recordBreaker(feedFile, key, cursor) {
  try { kvPut(feedFile, BREAKER, key, { cursor, ts: new Date().toISOString() }); return true; } catch { return false; }
}

const peerLeads = (feedFile, { repo, terminal }) =>
  new Set(terminalMarkers(feedFile).filter((m) => repo && m.guard !== false && m.repo === repo && Number.isInteger(m.pid) && m.pid > 0 && bare(m.terminal) !== bare(terminal)).map((m) => bare(m.terminal)));

export async function stopGate(text, feedFile, env, now, agent = null, { settings, fetch, timeoutMs } = {}) {
  const s = stopping(text, feedFile, env, agent);
  if (!s) return null;
  const said = typeof s.said === "string" ? s.said : "", allow = (layer) => ({ allow: true, layer, reason: null, agy: s.agy }), block = (layer, reason) => ({ allow: false, layer, reason, agy: s.agy });
  const { events, threads } = readFeed(feedFile);
  const lead = await leadOf(s, feedFile, env, new Set(threads.map((t) => t.repo)));
  const peers = peerLeads(feedFile, lead), senders = peers.size ? sendersOf(threads, events) : new Map();
  const mine = (id) => !peers.has(senders.get(id));
  const owed = lead.repo ? owedEvidence(events, threads, lead.repo, now).filter(mine) : [];
  const asked = lead.repo ? owedAnswers(threads, lead.repo).filter(mine) : [];
  if (owed.length || asked.length) return block("L1_STRUCTURE", [owed.length && evidenceReason(owed), asked.length && questionReason(asked)].filter(Boolean).join("\n"));
  const fresh = new Set(events.filter((e) => e.kind === "blocked" && now - Date.parse(e.ts) <= STOP_WINDOW_MS).map((e) => e.thread));
  if (threads.some((t) => fresh.has(t.thread) && isPending(t) && !t.retired && mine(t.thread))) return allow("INBOX_PRESENT");
  if (asksHuman(said)) return block("KEYWORD", STOP_REASON);
  if (!lead.repo) return allow("NO_REPO");
  if (threads.some((t) => t.repo === lead.repo && !t.retired && isPending(t) && mine(t.thread))) return allow("INBOX_PRESENT");
  const key = lead.repo + "@" + bare(lead.terminal || s.ids.find(Boolean) || ""), cursor = events.at(-1)?.id ?? "";
  const ready = readyPhases(events, threads, lead.repo, now).filter(mine);
  if (ready.length) {
    const readyKey = "ready:" + key + ":" + ready.join(",");
    if (breakerAt(feedFile, readyKey) === cursor) return allow("CIRCUIT_BREAKER");
    return recordBreaker(feedFile, readyKey, cursor) ? block("L1_READY_PHASE", readyReason(ready)) : allow("FAIL_OPEN");
  }
  if (!said.trim() || !transitioned(events, lead, now)) return allow("PURE_CHAT");
  if (breakerAt(feedFile, key) === cursor) return allow("CIRCUIT_BREAKER");
  const { checkWaitingForHuman } = await import("./decide.js");
  const r = await checkWaitingForHuman(said, { env, settings: settings ?? (await decisionOf(env)), fetchImpl: fetch, timeoutMs });
  if (!r) return allow("FAIL_OPEN");
  if (!r.waiting) return allow("L2_CLEAR");
  return recordBreaker(feedFile, key, cursor) ? block("L2_SEMANTIC", WAITING_REASON) : allow("FAIL_OPEN");
}

export async function stopVerdict(text, feedFile, env, now, agent = null, opts = {}) {
  const v = await stopGate(text, feedFile, env, now, agent, opts);
  return v && !v.allow ? { reason: v.reason, agy: v.agy, layer: v.layer } : null;
}

function inherit(text, feedFile, env) {
  const terminal = env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK;
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  if (!terminal || input?.source !== "clear" || input.agent_id || !validSession(input.session_id)) return null;
  const dir = dirname(markerOf(feedFile, input.session_id));
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    try {
      if (name === terminal || JSON.parse(readFileSync(dir + "/" + name, "utf8"))?.terminal !== terminal) continue;
      renameSync(dir + "/" + name, markerOf(feedFile, input.session_id));
      return input;
    } catch {}
  }
  return null;
}

export const DELTA_BYTES = 900;
async function seatOf(cwd, ids, feedFile, env) {
  const { tail, known } = look(feedFile, (feed) => ({ tail: feed.tail(), known: new Set(feed.repos()) }));
  return { tail, session: ids.find(validSession) ?? null, ...(await leadOf({ ids, cwd }, feedFile, env, known)) };
}
async function reloaded(build, cwd, ids, feedFile, env) {
  const { repo, terminal } = markedLead(ids, feedFile, env), seat = await seatOf(cwd, ids, feedFile, env);
  const brief = await build(cwd, { repo, terminal });
  if (seat.repo && seat.tail.n && (seat.terminal || seat.session)) commitLeadCursor(feedFile, leadKey(seat.repo, seat.terminal ?? seat.session), seat.tail);
  return "loomr L0 brief (reloaded after compact/clear; drill down: L1 show --since, L2 body)\n" + brief;
}
async function turnDelta(cwd, ids, feedFile, env, beside = "") {
  const { repo, terminal, session } = await seatOf(cwd, ids, feedFile, env);
  return takeDelta(feedFile, { repo, terminal, session, maxBytes: DELTA_BYTES, beside });
}
export async function deltaHook(text, feedFile, env) {
  const input = armed(text, feedFile, env);
  if (!input || carriesDigest(input.prompt)) return null;
  const delta = await turnDelta(input.cwd, [input.session_id], feedFile, env, input.prompt);
  return delta ? JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: delta } }) : null;
}
export async function briefHook(text, feedFile, env, build) {
  const input = armed(text, feedFile, env) ?? inherit(text, feedFile, env);
  if (!input) return null;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: await reloaded(build, input.cwd, [input.session_id], feedFile, env) } });
}

export const NO_INJECTION = "{}";
const AGY_CKPT = "agy_ckpt";
export const checkpointAt = (feedFile, conversation) => kvGet(feedFile, AGY_CKPT, conversation);

function scanCheckpoints(path, from) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size, start = from <= size ? from : 0, buf = Buffer.alloc(size - start);
    const end = buf.subarray(0, readSync(fd, buf, 0, buf.length, start)).lastIndexOf(10) + 1;
    let step = -1;
    for (const line of buf.toString("utf8", 0, end).split("\n")) {
      if (!line.includes('"CHECKPOINT"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e?.source === "SYSTEM" && e.type === "CHECKPOINT" && e.status === "DONE" && Number.isInteger(e.step_index)) step = Math.max(step, e.step_index);
    }
    return { offset: start + end, step };
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

function compacted(feedFile, conversation, path) {
  const was = checkpointAt(feedFile, conversation), seen = scanCheckpoints(path, was?.offset ?? 0);
  if (!seen || (seen.offset === was?.offset && seen.step < 0)) return false;
  let fresh = false;
  kvUpdate(feedFile, AGY_CKPT, conversation, (cur) => {
    const last = cur?.step ?? -1;
    fresh = seen.step > last;
    return { offset: seen.offset, step: Math.max(last, seen.step) };
  });
  return fresh;
}

export async function preInvocation(text, feedFile, env, build) {
  let input;
  try { input = JSON.parse(text); } catch { return NO_INJECTION; }
  if (!isObject(input) || input.invocationNum !== 0 || input.agent_id) return NO_INJECTION;
  const { conversationId: id, rootConversationId: root, transcriptPath: path } = input;
  if (!validSession(id) || (root && root !== id) || ![id, env.HC_TERMINAL_ID, env.REX_BLOCK].some((k) => isOrchestrator(feedFile, k))) return NO_INJECTION;
  const lost = typeof path === "string" && path && compacted(feedFile, id, resolve(input.cwd || "/", path));
  const said = lost ? await reloaded(build, input.cwd, [id], feedFile, env) : await turnDelta(input.cwd, [id], feedFile, env);
  return said ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: said } }] }) : NO_INJECTION;
}

export function setRole(feedFile, session, on, meta = {}) {
  if (!validSession(session)) return false;
  const path = markerOf(feedFile, session), old = readMarker(path);
  if (!on) {
    if (old?.guard === false) return true;
    rmSync(path, { force: true });
    if (old?.name && old.terminal) nameTerminal(feedFile, old.terminal, old.name);
    return true;
  }
  const name = meta.name || old?.name, pid = meta.pid ?? old?.pid, repo = meta.repo || old?.repo, scope = scopeAfter(old, meta), { scope: _, ...rest } = meta;
  writeMarker(path, { ...rest, ...(repo ? { repo } : {}), ...(pid ? { pid } : {}), ...(name ? { name } : {}), ...(scope ? { scope } : {}) });
  if (meta.name && meta.terminal) nameTerminal(feedFile, meta.terminal, meta.name);
  return true;
}

function readHooks(path) {
  let text = null;
  try { text = readFileSync(path, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; }
  const json = text === null ? {} : JSON.parse(text);
  if (!isObject(json)) throw new Error("not a JSON object");
  return { text, json };
}
const isObject = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
function replaceFile(path, text, next, dryRun) {
  if (next === text) return false;
  if (dryRun) return true;
  mkdirSync(dirname(path), { recursive: true });
  const real = text === null ? path : realpathSync(path), tmp = real + ".loomr.tmp";
  writeFileSync(tmp, next, text === null ? {} : { mode: statSync(real).mode & 0o777 });
  renameSync(tmp, real);
  return true;
}
const writeHooks = (path, { text, json }, dryRun = false) => replaceFile(path, text, JSON.stringify(json, null, 2) + (text === null || text.endsWith("\n") ? "\n" : ""), dryRun);

const OURS = /\bloomr guard( stop| brief| delta| --agent (agy|codex)| (stop|pre-invocation) --agent agy)?$/;
const isOurs = (h) => OURS.test(String(h?.command ?? "").trim());
export function uninstall(settingsPath, { dryRun = false, key = "hooks", drop = false } = {}) {
  const doc = readHooks(settingsPath), hooks = doc.json[key], removed = [];
  if (!isObject(hooks)) return [];
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    const kept = [];
    let changed = false;
    for (const e of list) {
      if (isOurs(e)) { changed = true; removed.push(event + ": " + e.command); continue; }
      const hs = Array.isArray(e?.hooks) ? e.hooks : null, mine = hs?.filter(isOurs) ?? [];
      if (!mine.length) { kept.push(e); continue; }
      changed = true;
      removed.push(...mine.map((h) => event + ": " + h.command));
      const rest = hs.filter((h) => !mine.includes(h));
      if (rest.length) kept.push({ ...e, hooks: rest });
    }
    if (!changed) continue;
    if (kept.length) hooks[event] = kept; else delete hooks[event];
  }
  if (!removed.length || dryRun) return removed;
  if (key === "hooks" ? !Object.keys(hooks).length : !Object.values(hooks).some(Array.isArray)) delete doc.json[key];
  if (drop && !Object.keys(doc.json).length) rmSync(settingsPath, { force: true });
  else writeHooks(settingsPath, doc);
  return removed;
}

export const homeBin = (bin, home) => (home && bin.startsWith(home + "/") ? "$HOME" + bin.slice(home.length) : bin);

export function install(settingsPath, bin, { dryRun = false } = {}) {
  const doc = readHooks(settingsPath), settings = doc.json;
  settings.hooks ??= {};
  for (const [event, sub, extra, timeout] of [["PreToolUse", "guard", { matcher: HOOK_MATCHER }, 5], ["Stop", "guard stop", {}, 5], ["SessionStart", "guard brief", { matcher: BRIEF_MATCHER }, 10], ["UserPromptSubmit", "guard delta", {}, 5]]) {
    const ours = new RegExp("\\bloomr " + sub + "$");
    const kept = (settings.hooks[event] ?? []).map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !ours.test(h.command ?? "")) })).filter((e) => e.hooks.length);
    kept.push({ ...extra, hooks: [{ type: "command", command: bin + " " + sub, timeout }] });
    settings.hooks[event] = kept;
  }
  return writeHooks(settingsPath, doc, dryRun);
}

export function installAgent(path, bin, agent, { dryRun = false } = {}) {
  const doc = readHooks(path), { key, matcher, events } = AGENT_HOOKS[agent];
  const hooks = (doc.json[key] ??= {}), list = isObject(hooks) ? (hooks.PreToolUse ??= []) : null;
  if (!Array.isArray(list)) throw new Error("unexpected " + key);
  const handler = { type: "command", command: `${bin} guard --agent ${agent}`, timeout: 5 };
  const mine = list.find((e) => Array.isArray(e?.hooks) && e.hooks.some(isOurs));
  if (!mine) list.push({ matcher, hooks: [handler] });
  else {
    if (mine.hooks.every(isOurs)) mine.matcher = matcher;
    mine.hooks = mine.hooks.map((h) => (isOurs(h) ? handler : h));
  }
  for (const [event, sub, timeout] of events) {
    const flat = (hooks[event] ??= []), at = Array.isArray(flat) ? flat.findIndex(isOurs) : -1;
    if (!Array.isArray(flat)) throw new Error("unexpected " + key + "." + event);
    flat[at < 0 ? flat.length : at] = { type: "command", command: `${bin} guard ${sub} --agent ${agent}`, timeout };
  }
  return writeHooks(path, doc, dryRun);
}

const PI_MARK = "// loomr-guard: managed by Loomr.";
export const piExtension = (bin) => PI_MARK + String.raw` "loomr guard install" overwrites this file, "loomr guard uninstall" removes it.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const LOOMR = ${bin.startsWith("$HOME/") ? "(process.env.HOME || homedir()) + " + JSON.stringify(bin.slice(5)) : JSON.stringify(bin)};
const GUARDED = new Set(["edit", "write", "bash"]);

type Result = { code: number | null; stdout: string; stderr: string };

// Runs one loomr guard hook with its input on stdin. Only exit 2 refuses: a missing or slow loomr never stops Pi.
function guard(args: string[], input: object, timeout: number): Promise<Result> {
  return new Promise((done) => {
    const r: Result = { code: null, stdout: "", stderr: "" };
    const p = spawn(LOOMR, ["guard", ...args], { stdio: ["pipe", "pipe", "pipe"], timeout });
    p.stdout.setEncoding("utf8").on("data", (s: string) => { r.stdout += s; });
    p.stderr.setEncoding("utf8").on("data", (s: string) => { r.stderr += s; });
    p.stdin.on("error", () => {});
    p.on("error", () => done(r));
    p.on("close", (code) => done({ ...r, code }));
    p.stdin.end(JSON.stringify(input));
  });
}
const session = (ctx: ExtensionContext) => ({ session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd });

export default function (pi: ExtensionAPI) {
  let continued = false; // the Stop guard already sent this run on once
  let reload: "compact" | "clear" | null = null; // the context was lost: the next run loads a new brief
  let brief = "";

  pi.on("tool_call", async (event, ctx) => {
    if (!GUARDED.has(event.toolName)) return;
    const r = await guard(["--agent", "pi"], { ...session(ctx), tool_name: event.toolName, tool_input: event.input }, 5000);
    if (r.code === 2) return { block: true, reason: r.stderr.trim() };
  });

  pi.on("agent_before_settle", async (event, ctx) => {
    if (event.continue || event.outcome !== "completed") return;
    const last = event.context.contextMessages.filter((m) => m.role === "assistant").at(-1);
    const text = (last?.content ?? []).flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
    const r = await guard(["stop"], { ...session(ctx), stop_hook_active: continued, last_assistant_message: text }, 5000);
    continued = r.code === 2;
    if (!continued) return;
    return { entries: [...event.entries, { type: "custom_message", customType: "loomr-stop-guard", content: r.stderr.trim(), display: false }], continue: true };
  });

  pi.on("session_compact", () => { reload = "compact"; });
  pi.on("session_start", (event) => { if (event.reason === "new") reload = "clear"; });

  // Pi builds the system prompt anew for each run, so the brief goes on every one until the next reload.
  pi.on("before_agent_start", async (event, ctx) => {
    continued = false;
    if (reload) {
      const r = await guard(["brief"], { ...session(ctx), source: reload }, 10000);
      reload = null;
      brief = r.code === 0 && r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "";
    }
    if (brief) return { systemPrompt: event.systemPrompt + "\n\n" + brief };
  });
}
`;
const readPi = (path) => { try { return readFileSync(path, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; return null; } };
export function installPi(path, bin, { dryRun = false } = {}) {
  const text = readPi(path);
  if (text !== null && !text.startsWith(PI_MARK)) throw new Error("no loomr mark");
  return replaceFile(path, text, piExtension(bin), dryRun);
}
export function uninstallPi(path, { dryRun = false } = {}) {
  if (!readPi(path)?.startsWith(PI_MARK)) return false;
  if (!dryRun) rmSync(path);
  return true;
}

export function agentHookFiles(home, env = {}) {
  const codex = env.CODEX_HOME || home + "/.codex", gemini = home + "/.gemini";
  const pi = (env.PI_CODING_AGENT_DIR || "~/.pi/agent").replace(/^~(?=\/|$)/, () => home);
  return [
    ...([gemini + "/config", gemini + "/antigravity-cli"].some((d) => existsSync(d)) ? [{ agent: "agy", path: gemini + "/config/hooks.json" }] : []),
    ...(existsSync(codex) ? [{ agent: "codex", path: codex + "/hooks.json" }] : []),
    ...(existsSync(pi) ? [{ agent: "pi", path: join(pi, "extensions/loomr-guard.ts") }] : []),
  ];
}
