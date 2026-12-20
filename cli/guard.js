import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync, rmSync, readFileSync, renameSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { keyPath, readKeyed, writeKeyed } from "./store.js";
import { bare, isOrchestrator, markerOf, nameTerminal, readMarker, validSession, writeMarker } from "./registry.js";
import { readEvents, foldThreads, repoOfCwd } from "./ledger.js";
import { decisionOf } from "./config.js";

export const HOOK_MATCHER = "Edit|Write|MultiEdit|NotebookEdit|Bash";
export const BRIEF_MATCHER = "compact|clear";
// The hooks of the other leads' CLIs: the file's top-level key they live under, the tools PreToolUse matches, and whether a
// Stop hook goes beside it. AGY groups hooks by name, so the key is the owner mark; Codex has Claude's shape, where the command is the mark.
export const AGENT_HOOKS = {
  agy: { key: "loomr-guard", matcher: "edit_file|write_file|run_command|ask_question", stop: true },
  codex: { key: "hooks", matcher: "apply_patch|Bash" },
};
export const STOP_WINDOW_MS = 600_000;
export const STOP_REASON = "You asked the human in chat, but nothing is in the Inbox. Make reversible decisions yourself and keep going. If the human must decide, run loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option <A> --option <B> --recommend <A> \"<context>\" first, then stop.";
// AGY's ask_question opens a picker in the lead's terminal. The web and mobile Inbox cannot reliably answer one (flockbook-modfeed
// rejects multi-question and wrapped prompts), so an armed AGY lead puts the question in the Inbox instead.
export const ASK_QUESTION_REASON = "A lead does not ask the human through ask_question: the web and mobile Inbox cannot reliably answer an AGY terminal picker (flockbook-modfeed rejects multi-question and wrapped prompts). Make reversible decisions yourself and keep going. If the human must decide, put it in the Loomr Inbox: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option \"<A>\" --option \"<B>\" --recommend \"<A>\" \"<context>\" (no thread fits: loomr post one first), then stop.";
export const PIPELINE_REASON = "Pipeline still has ready/active goals (E > 0) with no irreversible barrier. Management by Exception: do not ask whether to continue \u2014 push the pipeline forward or record a real blocked exception.";
const CODE = new Set("js mjs cjs jsx ts mts cts tsx py rb go rs java kt kts swift c h cc cpp hpp m mm cs php sh bash zsh fish sql vue svelte css scss sass less html lua dart scala ex exs zig ipynb json jsonc yaml yml toml".split(" "));
// Chinese asking phrases first (\u-escaped: waiting for you, please decide, you decide, pick A or B, reply with, confirm, shall I), then English ones.
const ASKS = /\u7b49\u4f60[:\uff1a]|\u7b49\u4f60(\u6765)?(\u62cd\u677f|\u5b9a|\u51b3\u5b9a|\u786e\u8ba4|\u9009|\u56de\u590d)|\u8bf7(\u4f60)?\u62cd\u677f|\u4f60(\u6765)?\u5b9a[\u5427\u3002\uff1f?\uff01!]|\u7531\u4f60(\u6765)?\u5b9a|\u9009\s*\S{1,20}?\s*\u8fd8\u662f|[AB12\u4e00\u4e8c]\s*\u8fd8\u662f\s*[AB12\u4e00\u4e8c]|\u4f60\u56de[\u300c"\u201c]|\u786e\u8ba4\u4e00\u4e0b|\u8981\u4e0d\u8981|\u662f\u5426\u9700\u8981\u4f60|\bwaiting (for|on) your\b|\byour call\b|\bshould I\b|\bdo you want me to\b|\bwhich (one|option) (do|would|should) you\b|\blet me know (which|whether|if)\b/i;
// "May I go on with the plan?", in any wording: asked for leave (should I, want me to), ready for the next step, then in Chinese
// (\u-escaped) whether to go on, what to do next, and a question that ends on going on.
const GO_ON = "(?:(?:just|now|also|then|still)\\s+)?(?:continue|proceed|resume|move\\s+(?:on|forward|ahead)|go\\s+(?:on|ahead)|carry\\s+on|keep\\s+(?:going|pushing)|(?:start|begin|launch|dispatch|do|run|take)\\s+(?:on\\s+|with\\s+)?(?:the\\s+)?(?:next|step|phase|stage))\\b";
const CONTINUE = new RegExp([
  "\\b(?:should|shall|can|may|could)\\s+(?:I|we)\\s+" + GO_ON,
  "(?:\\blet me know (?:if|whether) )?(?:\\byou(?:'d| would)? )?\\b(?:want|like|need)\\s+(?:me|us)\\s+to\\s+" + GO_ON,
  "\\bready\\s+(?:for|to\\s+(?:start|begin|move\\s+(?:on\\s+)?to|proceed\\s+(?:to|with)))\\s+(?:the\\s+)?(?:next\\s+)?(?:step|phase|stage)\\b",
  /(?:\u8981\u4e0d\u8981|\u662f\u5426(?:\u9700\u8981|\u5e94\u8be5|\u8981)?|\u9700\u4e0d\u9700\u8981|\u80fd\u4e0d\u80fd|\u53ef\u4e0d\u53ef\u4ee5|\u53ef\u5426)(?:\u6211\u4eec?|\u73b0\u5728|\u76f4\u63a5|\u9a6c\u4e0a|\u518d)*(?:\u7ee7\u7eed|\u63a5\u7740|\u5f80\u4e0b|\u63a8\u8fdb|(?:\u5f00\u59cb|\u542f\u52a8|\u8fdb\u5165|\u6267\u884c|\u505a)(?:\u4e0b\u4e00|\u6b65\u9aa4|\u9636\u6bb5|\u7b2c))/.source,
  /\u63a5\u4e0b\u6765(?:\u6211\u4eec?)?(?:\u8981\u4e0d\u8981|\u662f\u5426|\u9700\u4e0d\u9700\u8981)/.source,
  /(?:\u7ee7\u7eed|\u63a5\u7740|\u5f80\u4e0b|\u63a8\u8fdb|(?:\u5f00\u59cb|\u542f\u52a8|\u8fdb\u5165|\u6267\u884c|\u505a)(?:\u4e0b\u4e00|\u6b65\u9aa4|\u9636\u6bb5|\u7b2c))[^\u3002\uff01\uff1f!?\uff0c,\uff1b;\n]{0,20}(?:\u5417|[\uff1f?])/.source,
].join("|"), "gi");

export const asksHuman = (text) => typeof text === "string" && ASKS.test(text);
export const asksToContinue = (text) => typeof text === "string" && text.search(CONTINUE) >= 0;

export function isRepoCode(path, home) {
  if (!CODE.has(extname(path).slice(1).toLowerCase())) return false;
  for (let dir = dirname(path); dir !== "/"; dir = dirname(dir)) {
    if (dir === home || dir === home + "/.claude") return false;
    if (existsSync(dir + "/.git")) return true;
  }
  return false;
}

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g;

export function bashTargets(command) {
  const s = command
    .replace(HEREDOC, "")
    .replace(/(["'])(.*?)\1/g, (_, q, body) => (/[\s<>|;&]/.test(body) ? q + q : body));
  const out = [...s.matchAll(/(?:^|[^<>])(?:&|\d)?>>?\|?\s*([^\s;|&<>()]+)/g)].map((m) => m[1]);
  for (const seg of s.split(/[;|&\n]+/)) {
    const words = seg.trim().split(/\s+/);
    const at = words.findIndex((w) => !/^(sudo|env|command|\w+=\S*)$/.test(w));
    const cmd = words[at] ?? "", args = words.slice(at + 1);
    if (cmd === "tee" || (/^(sed|gsed|perl|ruby)$/.test(cmd) && args.some((a) => /^-[a-zA-Z]*i/.test(a)))) out.push(...args.filter((a) => !a.startsWith("-")));
  }
  return out;
}

// Agent-to-agent envelope: Lead mode folds a message that starts with <hc> / <hc ...> / <loomr> into its quiet chip.
export const ENVELOPE = /^\s*<(hc|loomr)(\s|>)/i;
export const ENVELOPE_REASON = 'blocked: hc send between agents must start with <hc> or <loomr> (or pass --from). Retry with "<hc> ..."';

// The simple commands in a Bash command line as arrays of words, quotes removed. Heredoc bodies and # comments are
// dropped, redirections and their targets skipped, and ; | & ( ) newline split commands, so quoted prose
// (git commit -m "hc send t1 x") stays one word. A word that starts with a $ or ` expansion is null: not inspectable.
export function shellCommands(command) {
  const s = command.replace(HEREDOC, "").replace(/\\\n/g, " "), cmds = [];
  let words = [], w = null, dyn = false, skip = false;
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
    else if (";|&()".includes(c)) split();
    else add(c, c === "$" || c === "`");
  }
  split();
  return cmds;
}

// True when the command line runs `hc send <t> <text>` whose text is inline, inspectable and not in an envelope.
// Passes --help/-h, --from, a text on stdin (none or -), and a text that starts with an expansion.
export function bareHcSend(command) {
  for (const words of shellCommands(command)) {
    const at = words.findIndex((x) => x === null || !/^(sudo|env|command|exec|nohup|time|\w+=.*)$/.test(x));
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

// agy watches its brain/ tree with kqueue, one descriptor per file: a bulk tree copied or linked into it kills the session.
export const BRAIN_WATCH_REASON = "agy watches ~/.gemini/antigravity-cli/brain/<id> recursively with kqueue; recursive copy or node_modules into brain/ opens 90k+ FDs and crashes the session with EMFILE. Copy only specific files, put bulk trees in /tmp, or use rsync --exclude=node_modules --exclude=.git.";
const BULK = /(^|\/)(node_modules|\.git)(\/|$)/;
const RECURSIVE = { cp: /^-[a-zA-Z]*[rRaL]|^--(recursive|archive)$/, rsync: /^-[a-zA-Z]*[ar]|^--(recursive|archive)$/ };
// The options whose value is the next word, which is therefore no path.
const VALUED = { rsync: /^(-[a-zA-Z]*[ef]|--(exclude|include|filter|exclude-from|include-from|rsh))$/, cp: /^-[a-zA-Z]*t$|^--target-directory$/ };
VALUED.mv = VALUED.ln = VALUED.cp;

// True when the command line copies a tree into agy's brain/, or puts node_modules or .git there by any means.
export function brainBulkCopy(command, { cwd, home }) {
  const brain = resolve(home, ".gemini/antigravity-cli/brain");
  // $HOME reads as ~; every other expansion stays as literal text, so that "$REPO/node_modules" is still seen.
  const literal = command.replace(/\$(\{HOME\}|HOME\b)/g, "~").replace(/(?<!\\)\$/g, "\\$");
  let dir = cwd || "/";
  const abs = (p) => resolve(dir, p.replace(/^~(?=\/|$)/, () => home));
  for (const words of shellCommands(literal)) {
    const at = words.findIndex((x) => x === null || !/^(sudo|env|command|exec|nohup|time|\w+=.*)$/.test(x));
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

// The command a shell tool call runs, and the directory it runs in; null for any other tool.
function shellCall(input) {
  const call = input?.toolCall, tool = call?.name ?? input?.tool_name, ti = call?.args ?? input?.tool_input;
  const command = tool === "run_command" ? ti?.CommandLine : tool === "Bash" || tool === "bash" ? ti?.command : null;
  return typeof command === "string" ? { command, cwd: ti.Cwd || input.cwd } : null;
}

// The files an apply_patch envelope touches; its content lines start with "+", "-" or " ", so they never match.
const patchTargets = (patch) => [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map((m) => m[1]);
const shellTargets = (command) => [...bashTargets(command), ...(command.includes("*** Begin Patch") && shellCommands(command).some((w) => w[0] === "apply_patch") ? patchTargets(command) : [])];

// Claude's tools, then AGY's (edit_file, write_file, run_command), Codex's (apply_patch; its shell is also Bash) and Pi's
// (edit, write, bash; Pi drops a leading @ from a path).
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

export function verdict(input, home) {
  const tool = input.tool_name, cwd = input.cwd || "/";
  const abs = (p) => resolve(cwd, p.startsWith("~/") ? home + p.slice(1) : p);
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

// Inside an hc terminal (workers and leads alike, armed or not) a bare agent-to-agent `hc send` is refused first.
export function envelopeVerdict(text, env = {}) {
  if (!env.HC_TERMINAL_ID || !/\bhc\b[\s\S]*\bsend\b/.test(text)) return null;
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  const cmd = ["Bash", "bash"].includes(input?.tool_name) ? input.tool_input?.command : null;
  return typeof cmd === "string" && bareHcSend(cmd) ? ENVELOPE_REASON : null;
}

export const hook = (text, feedFile, home, env = {}) => { const e = envelopeVerdict(text, env); if (e) return e; const i = armed(text, feedFile, env); return i && verdict(i, home); };

// Codex serves most sessions from one background `codex app-server`, whose env is that of the terminal it was first
// started in: a hook running under it says nothing about the session's own terminal. The nearest codex above us tells.
export function inCodexServer(pid = process.ppid) {
  for (let i = 0; i < 16 && pid > 1; i++) {
    const row = Bun.spawnSync(["ps", "-ww", "-o", "ppid=,command=", "-p", String(pid)]).stdout.toString().match(/^\s*(\d+)\s+(.*)/);
    if (!row) return true;   // unknown: an ordinary session is never refused on a guess
    const codex = row[2].match(/^(?:.*?\/)?codex(?: (\S+)|$)/);
    if (codex) return codex[1] === "app-server";
    pid = Number(row[1]);
  }
  return false;
}

// `loomr guard` as any CLI's PreToolUse hook: null lets the call through, else {reason, agy}. A bulk copy into agy's
// brain/ is refused to every session, armed or not. AGY names the call in
// `toolCall` and is refused by JSON on stdout (it ignores a non-zero exit); the others by exit 2. Claude and Pi get the
// envelope gate and the armed lead's edit gate; for AGY and Codex only an armed lead is ever refused, its subagents included.
// An armed AGY lead is refused ask_question too (ASK_QUESTION_REASON).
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
  const reason = verdict(agy ? { tool_name: call?.name, tool_input: call?.args, cwd: input.cwd } : input, home);
  return reason && { reason, agy };
}

// The repo an armed lead drives (its marker's, else the one its marker's or its session's directory is in) and the
// terminal it writes from, which stamps the events it posts.
async function leadOf({ ids, cwd }, feedFile, env, known) {
  const own = [...ids, env.HC_TERMINAL_ID, env.REX_BLOCK].filter(validSession).map((k) => readMarker(markerOf(feedFile, k))).filter((m) => m && m.guard !== false);
  const terminal = env.FEED_TERMINAL || env.HC_TERMINAL_ID || env.REX_BLOCK || own.find((m) => typeof m.terminal === "string" && m.terminal)?.terminal || null;
  const named = own.find((m) => typeof m.repo === "string" && m.repo);
  if (named) return { repo: named.repo, terminal };
  for (const dir of [...own.map((m) => m.cwd), cwd]) { const repo = typeof dir === "string" && repoOfCwd(dir, known); if (repo) return { repo, terminal }; }
  return { repo: typeof cwd === "string" && cwd ? (await import("./outline.js")).cwdRepo(cwd) : null, terminal };
}

// Where a repo's autonomous goals stand: "moving" while one can go on with no human (an attempt under way, or ready to launch),
// "settled" when every one is verified, held, or behind a human (a question, a pause, an L2 approval), null when it has none.
// An L2 goal is the human's to start, so it never counts as moving.
async function pipelineOf(feedFile, repo) {
  const { foldAutoState, energyOf, stopReason } = await import("./reconciler.js");
  const events = await readEvents(feedFile), threads = foldThreads(events), state = foldAutoState(events), byId = new Map(threads.map((t) => [t.thread, t]));
  const energy = (id) => energyOf(byId.get(id), state.threads.get(id)), goals = [...state.threads.values()].filter((g) => g.repo === repo && !byId.get(g.thread).retired);
  if (!goals.length) return null;
  const moving = (g) => {
    const t = byId.get(g.thread), round = g.attempts.filter((a) => !a.retired);
    if (g.tier === "L2" || g.held || t.blocked_kind || !energy(g.thread)) return false;
    return round.length ? round.some((a) => !["failed", "rejected", "cancelled"].includes(a.status)) : !t.shell && t.needs.every((id) => !energy(id));
  };
  return !stopReason(repo, threads, state) && goals.some(moving) ? "moving" : "settled";
}
// Why a lead may not stop on "shall I continue?": its plan can go on without an answer. Null when it asks no such thing, or cannot.
export const pseudoPromptVerdict = async (text, feedFile, repo) => (repo && asksToContinue(text) && (await pipelineOf(feedFile, repo)) === "moving" ? PIPELINE_REASON : null);

// The text of the last model reply in a JSONL transcript, read from its last TRANSCRIPT_TAIL bytes only: AGY's PLANNER_RESPONSE
// step, or a line whose role (or type) is "assistant". "" when the file is missing or unreadable, the reply holds no text, or a
// user turn comes after it.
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

// An armed lead's stop as {ids, cwd, said, agy}; null when it is none of the guard's business. Claude's and Pi's payload carries
// the last message and stop_hook_active. AGY's is camelCase and names its transcript; continuationActive says a Stop hook already
// sent it on this turn, and only a turn that ended on its own (terminationReason NO_TOOL_CALL) is held, never an error, a cancel or a cap.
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

// The momentum gate a lead's stop passes through, cheapest layer first; every layer but L2 reads only the log.
//   L1_STRUCTURE   block: a worker's evidence on the lead's repo has had no verify, answer or blocked card since it came
//   INBOX_PRESENT  allow: a blocked card already hands the work to the human (one filed in the last STOP_WINDOW_MS anywhere,
//                  or any open one on the lead's repo)
//   KEYWORD        block: the asking phrases (STOP_REASON) or leave to go on while the plan moves (PIPELINE_REASON)
//   PURE_CHAT      allow: the lead changed no state of its repo in the last STOP_WINDOW_MS, so its turn was talk
//   CIRCUIT_BREAKER allow: L2 already blocked once at this ledger cursor; a false positive never deadlocks the lead
//   L2_SEMANTIC    block: the decision model reads the last message as holding the work for a human (WAITING_REASON)
//   L2_CLEAR, FAIL_OPEN, NO_REPO  allow: the model says no; it is off, slow or failed; the lead's repo is unknown
// null when the stop is none of the guard's business, else {allow, layer, reason, agy}.
export const EVIDENCE_WINDOW_MS = 86_400_000;
export const BREAKER_DIR = "guard-stop-breaker";
export const evidenceReason = (threads) => "Worker evidence on " + threads.join(", ") + " is still unaddressed. Before you stop, verify it (loomr verify --repo <r> --head <sha> --cmd <c> --exit <n>), reply with the rework it needs, or put the decision in the Inbox: loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option <A> --option <B> --recommend <A> \"<context>\".";
export const WAITING_REASON = "You are holding the work for a human, but nothing is in the Inbox. Make reversible decisions yourself and keep going. If the human must decide, run loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option <A> --option <B> --recommend <A> \"<context>\" on the thread it concerns (none fits: loomr post a thread for it first), then stop.";
// What a lead does to its repo's state; any of them in the last STOP_WINDOW_MS makes its turn an engineering one.
const TRANSITIONS = new Set(["intent", "dispatch", "verify", "decision", "reply", "withdraw", "supersede", "reparent", "auto_hold", "auto_resume", "auto_pause", "auto_unpause"]);
// What answers a worker's evidence on its thread, from anyone but a worker; a blocked card from anyone does too.
const ANSWERS = new Set(["reply", "decision", "dispatch"]);

// The threads of a repo whose latest worker evidence, newer than EVIDENCE_WINDOW_MS, nothing has answered: the thread is not
// verified, and no reply, decision or new dispatch from a lead or a human, and no blocked card, came after that evidence.
// "Verified" is foldThreads' own verdict (t.verified), never a second reading of the verify events: the board and the Stop
// gate cannot disagree on it. Retired threads and autonomous goals (an intent with a tier: the reconciler takes their
// evidence) are left out.
export function owedEvidence(events, threads, repo, now) {
  const mine = threads.filter((t) => t.repo === repo && !t.retired);
  const open = new Set(mine.filter((t) => !t.verified).map((t) => t.thread)), auto = new Set(), owed = new Map();
  for (const e of events) {
    if (!open.has(e.thread)) continue;
    if (e.kind === "intent" && e.tier) auto.add(e.thread);
    if (e.kind === "evidence" && e.role === "worker") owed.set(e.thread, e);
    else if (e.kind === "blocked" || (ANSWERS.has(e.kind) && e.role !== "worker")) owed.delete(e.thread);
  }
  return [...owed.values()].filter((e) => !auto.has(e.thread) && now - Date.parse(e.ts) <= EVIDENCE_WINDOW_MS).map((e) => e.thread);
}

// Whether the lead moved its repo's state in the last STOP_WINDOW_MS: by its own terminal when it has one, else as the lead.
function transitioned(events, { repo, terminal }, now) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (now - Date.parse(e.ts) > STOP_WINDOW_MS) return false;
    if (e.repo !== repo || !TRANSITIONS.has(e.kind)) continue;
    if (terminal ? bare(e.terminal) === bare(terminal) : e.role === "orchestrator" || e.kind === "verify") return true;
  }
  return false;
}

// The 1-shot circuit breaker: one file per "<repo>@<lead>" key beside the log, holding the ledger cursor at L2's last block.
// Each lead writes only its own key, so leads stopping at once never undo each other's breaker.
const breakerDir = (feedFile) => join(dirname(feedFile), BREAKER_DIR);
// The file of one lead's breaker.
export const breakerPath = (feedFile, key) => keyPath(breakerDir(feedFile), key);
const breakerAt = (feedFile, key) => readKeyed(breakerDir(feedFile), key)?.cursor;
// False when it cannot be written: a block nobody can undo is never risked.
function recordBreaker(feedFile, key, cursor) {
  try { writeKeyed(breakerDir(feedFile), key, { cursor, ts: new Date().toISOString() }); return true; } catch { return false; }
}

// opts: settings (the decision model's, else loomr's config), fetch and timeoutMs, for L2 alone.
export async function stopGate(text, feedFile, env, now, agent = null, { settings, fetch, timeoutMs } = {}) {
  const s = stopping(text, feedFile, env, agent);
  if (!s) return null;
  const said = typeof s.said === "string" ? s.said : "", allow = (layer) => ({ allow: true, layer, reason: null, agy: s.agy }), block = (layer, reason) => ({ allow: false, layer, reason, agy: s.agy });
  const events = await readEvents(feedFile), threads = foldThreads(events);
  const lead = await leadOf(s, feedFile, env, new Set(threads.map((t) => t.repo)));
  const owed = lead.repo ? owedEvidence(events, threads, lead.repo, now) : [];
  if (owed.length) return block("L1_STRUCTURE", evidenceReason(owed));
  const fresh = new Set(events.filter((e) => e.kind === "blocked" && now - Date.parse(e.ts) <= STOP_WINDOW_MS).map((e) => e.thread));
  if (threads.some((t) => fresh.has(t.thread) && t.blocked_kind && !t.retired)) return allow("INBOX_PRESENT");
  const goesOn = asksToContinue(said);
  if (goesOn || asksHuman(said)) {
    const repo = goesOn ? lead.repo : null, pseudo = await pseudoPromptVerdict(said, feedFile, repo);
    // A settled plan leaves nothing to push, so asking to go on is fair there. Any other question still needs its Inbox card.
    const rest = !pseudo && repo && (await pipelineOf(feedFile, repo)) === "settled" ? said.replace(CONTINUE, " ") : said;
    const reason = pseudo ?? (asksHuman(rest) ? STOP_REASON : null);
    if (reason) return block("KEYWORD", reason);
  }
  if (!lead.repo) return allow("NO_REPO");
  if (threads.some((t) => t.repo === lead.repo && !t.retired && t.blocked_kind)) return allow("INBOX_PRESENT");
  if (!said.trim() || !transitioned(events, lead, now)) return allow("PURE_CHAT");
  const key = lead.repo + "@" + bare(lead.terminal || s.ids.find(Boolean) || ""), cursor = events.at(-1)?.id ?? "";
  if (breakerAt(feedFile, key) === cursor) return allow("CIRCUIT_BREAKER");
  const { checkWaitingForHuman } = await import("./decide.js");
  const r = await checkWaitingForHuman(said, { env, settings: settings ?? (await decisionOf(env)), fetchImpl: fetch, timeoutMs });
  if (!r) return allow("FAIL_OPEN");
  if (!r.waiting) return allow("L2_CLEAR");
  return recordBreaker(feedFile, key, cursor) ? block("L2_SEMANTIC", WAITING_REASON) : allow("FAIL_OPEN");
}

// `loomr guard stop`: null lets the lead stop, else {reason, agy, layer}. AGY is sent on by {"decision": "continue"} on stdout
// (exit 0), Claude and Pi by exit 2 with the reason on stderr.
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

export async function briefHook(text, feedFile, env, build) {
  const input = armed(text, feedFile, env) ?? inherit(text, feedFile, env);
  if (!input) return null;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "loomr L0 brief (reloaded after compact/clear; drill down: L1 show --since, L2 body)\n" + (await build(input.cwd)) } });
}

export function setRole(feedFile, session, on, meta = {}) {
  if (!validSession(session)) return false;
  const path = markerOf(feedFile, session), old = readMarker(path);
  if (!on) {
    // `guard off` disarms; the name stays with the terminal. A name-only marker has no guard to drop.
    if (old?.guard === false) return true;
    rmSync(path, { force: true });
    if (old?.name && old.terminal) nameTerminal(feedFile, old.terminal, old.name);
    return true;
  }
  const name = meta.name || old?.name, pid = meta.pid ?? old?.pid;
  writeMarker(path, { ...meta, ...(pid ? { pid } : {}), ...(name ? { name } : {}) });
  if (meta.name && meta.terminal) nameTerminal(feedFile, meta.terminal, meta.name);
  return true;
}

// A hooks file as {text, json}; a missing one is {text: null, json: {}}. Anything but a JSON object throws.
function readHooks(path) {
  let text = null;
  try { text = readFileSync(path, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; }
  const json = text === null ? {} : JSON.parse(text);
  if (!isObject(json)) throw new Error("not a JSON object");
  return { text, json };
}
const isObject = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
// Replaces a file's `text` (null: no file yet) with `next`, through a symlink and keeping its mode; false when nothing would change.
function replaceFile(path, text, next, dryRun) {
  if (next === text) return false;
  if (dryRun) return true;
  mkdirSync(dirname(path), { recursive: true });
  const real = text === null ? path : realpathSync(path), tmp = real + ".loomr.tmp";
  writeFileSync(tmp, next, text === null ? {} : { mode: statSync(real).mode & 0o777 });
  renameSync(tmp, real);
  return true;
}
// Keeps a missing final newline.
const writeHooks = (path, { text, json }, dryRun = false) => replaceFile(path, text, JSON.stringify(json, null, 2) + (text === null || text.endsWith("\n") ? "\n" : ""), dryRun);

// The exact inverse of install and installAgent: drops only the hooks whose command ends in "loomr guard", "loomr guard
// stop", "loomr guard brief", "loomr guard --agent agy|codex" or "loomr guard stop --agent agy", grouped under a matcher or
// flat (AGY's Stop), then the entries and events that held nothing else (and `key` itself if it ends up empty). Every other
// hook, matcher, key and order is kept. No file, or no loomr hook: nothing written. Bad JSON throws, untouched. `drop`
// removes a file left with nothing in it.
const OURS = /\bloomr guard( stop| brief| --agent (agy|codex)| stop --agent agy)?$/;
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
  // Under loomr's own name a lone `enabled` flag is no hook either.
  if (key === "hooks" ? !Object.keys(hooks).length : !Object.values(hooks).some(Array.isArray)) delete doc.json[key];
  if (drop && !Object.keys(doc.json).length) rmSync(settingsPath, { force: true });
  else writeHooks(settingsPath, doc);
  return removed;
}

// The loomr path as the hooks write it: "$HOME/..." when bin is under home, so a synced settings file works under another
// user name; any other bin stays absolute. Checked per agent: Claude Code, Codex and AGY run a hook command in a shell,
// which expands $HOME; Pi's extension spawns with no shell and reads HOME itself (piExtension).
export const homeBin = (bin, home) => (home && bin.startsWith(home + "/") ? "$HOME" + bin.slice(home.length) : bin);

export function install(settingsPath, bin, { dryRun = false } = {}) {
  const doc = readHooks(settingsPath), settings = doc.json;
  settings.hooks ??= {};
  for (const [event, sub, extra, timeout] of [["PreToolUse", "guard", { matcher: HOOK_MATCHER }, 5], ["Stop", "guard stop", {}, 5], ["SessionStart", "guard brief", { matcher: BRIEF_MATCHER }, 10]]) {
    const ours = new RegExp("\\bloomr " + sub + "$");
    const kept = (settings.hooks[event] ?? []).map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !ours.test(h.command ?? "")) })).filter((e) => e.hooks.length);
    kept.push({ ...extra, hooks: [{ type: "command", command: bin + " " + sub, timeout }] });
    settings.hooks[event] = kept;
  }
  return writeHooks(settingsPath, doc, dryRun);
}

// The AGY or Codex PreToolUse hook, and AGY's Stop hook, whose list holds handlers flat with no matcher. An older loomr
// entry is rewritten where it stands and a new one goes last: Codex keeps its trust in a hook by position, so moving an
// entry would switch off the user's own hooks.
export function installAgent(path, bin, agent, { dryRun = false } = {}) {
  const doc = readHooks(path), { key, matcher, stop } = AGENT_HOOKS[agent];
  const hooks = (doc.json[key] ??= {}), list = isObject(hooks) ? (hooks.PreToolUse ??= []) : null;
  if (!Array.isArray(list)) throw new Error("unexpected " + key);
  const handler = { type: "command", command: `${bin} guard --agent ${agent}`, timeout: 5 };
  const mine = list.find((e) => Array.isArray(e?.hooks) && e.hooks.some(isOurs));
  if (!mine) list.push({ matcher, hooks: [handler] });
  else {
    if (mine.hooks.every(isOurs)) mine.matcher = matcher;
    mine.hooks = mine.hooks.map((h) => (isOurs(h) ? handler : h));
  }
  if (stop) {
    const stops = (hooks.Stop ??= []), at = Array.isArray(stops) ? stops.findIndex(isOurs) : -1;
    if (!Array.isArray(stops)) throw new Error("unexpected " + key + ".Stop");
    stops[at < 0 ? stops.length : at] = { type: "command", command: `${bin} guard stop --agent ${agent}`, timeout: 5 };
  }
  return writeHooks(path, doc, dryRun);
}

// Pi has no hooks file: an extension, checked against pi 1.10.0, runs the same three hooks. Its first line is the owner mark.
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
// The extension's text; null when there is none. A file without the mark is the user's own.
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

// Where each CLI on this machine reads its user hooks (Pi: its extension); a CLI that has never run here has no entry.
export function agentHookFiles(home, env = {}) {
  const codex = env.CODEX_HOME || home + "/.codex", gemini = home + "/.gemini";
  const pi = (env.PI_CODING_AGENT_DIR || "~/.pi/agent").replace(/^~(?=\/|$)/, () => home);
  return [
    ...([gemini + "/config", gemini + "/antigravity-cli"].some((d) => existsSync(d)) ? [{ agent: "agy", path: gemini + "/config/hooks.json" }] : []),
    ...(existsSync(codex) ? [{ agent: "codex", path: codex + "/hooks.json" }] : []),
    ...(existsSync(pi) ? [{ agent: "pi", path: join(pi, "extensions/loomr-guard.ts") }] : []),
  ];
}
