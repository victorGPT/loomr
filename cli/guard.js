import { existsSync, mkdirSync, writeFileSync, rmSync, readFileSync, renameSync, readdirSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

export const HOOK_MATCHER = "Edit|Write|MultiEdit|NotebookEdit|Bash";
export const BRIEF_MATCHER = "compact|clear";
export const STOP_WINDOW_MS = 600_000;
export const STOP_REASON = "你在回复里口头向人类请示了，但未写入右侧『待决』面板。可逆决策请直接自主拍板推进；确需人类拍板，请先执行 loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option <A> --option <B> --recommend <A> \"<背景>\" 再停。";
const CODE = new Set("js mjs cjs jsx ts mts cts tsx py rb go rs java kt kts swift c h cc cpp hpp m mm cs php sh bash zsh fish sql vue svelte css scss sass less html lua dart scala ex exs zig ipynb json jsonc yaml yml toml".split(" "));
const ASKS = /等你[:：]|等你(来)?(拍板|定|决定|确认|选|回复)|请(你)?拍板|你(来)?定[吧。？?！!]|由你(来)?定|选\s*\S{1,20}?\s*还是|[AB12一二]\s*还是\s*[AB12一二]|你回[「"“]|确认一下|要不要|是否需要你|\bwaiting (for|on) your\b|\byour call\b|\bshould I\b|\bdo you want me to\b|\bwhich (one|option) (do|would|should) you\b|\blet me know (which|whether|if)\b/i;

export const markerOf = (feedFile, session) => dirname(feedFile) + "/orchestrators/" + session;
const validSession = (s) => typeof s === "string" && /^[\w:-]{1,128}$/.test(s);
export const isOrchestrator = (feedFile, session) => validSession(session) && existsSync(markerOf(feedFile, session));
export function guardedTerminals(feedFile) {
  const dir = dirname(markerOf(feedFile, "x")), out = new Set();
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    try { const t = JSON.parse(readFileSync(dir + "/" + name, "utf8"))?.terminal; if (typeof t === "string" && t) out.add(t); } catch {}
  }
  return out;
}
export const asksHuman = (text) => typeof text === "string" && ASKS.test(text);

export function isRepoCode(path, home) {
  if (!CODE.has(extname(path).slice(1).toLowerCase())) return false;
  for (let dir = dirname(path); dir !== "/"; dir = dirname(dir)) {
    if (dir === home || dir === home + "/.claude") return false;
    if (existsSync(dir + "/.git")) return true;
  }
  return false;
}

export function bashTargets(command) {
  const s = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "")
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

export function verdict(input, home) {
  const tool = input.tool_name, ti = input.tool_input ?? {}, cwd = input.cwd || "/";
  const abs = (p) => resolve(cwd, p.startsWith("~/") ? home + p.slice(1) : p);
  const hits = (tool === "Edit" || tool === "Write" || tool === "MultiEdit") && ti.file_path ? [ti.file_path]
    : tool === "NotebookEdit" && ti.notebook_path ? [ti.notebook_path]
    : tool === "Bash" && typeof ti.command === "string" ? bashTargets(ti.command) : [];
  const path = hits.map(abs).find((p) => isRepoCode(p, home));
  return path ? "编排者会话不直接改业务代码（" + tool + " → " + path + "）。改用 loomr post --repo <r> --title <t> --launch --model <m> --repo-dir <dir> --body - 派给 worker；确需亲手改，先 loomr guard off。" : null;
}

function armed(text, feedFile, env) {
  let input;
  try { input = JSON.parse(text); } catch { return null; }
  if (!input || input.agent_id) return null;
  return (isOrchestrator(feedFile, input.session_id) || isOrchestrator(feedFile, env.HC_TERMINAL_ID) || isOrchestrator(feedFile, env.REX_BLOCK)) ? input : null;
}

export const hook = (text, feedFile, home, env = {}) => { const i = armed(text, feedFile, env); return i && verdict(i, home); };

export async function stopHook(text, feedFile, env, now, load) {
  const input = armed(text, feedFile, env);
  if (!input || input.stop_hook_active || !asksHuman(input.last_assistant_message)) return null;
  const { events, threads } = await load();
  const fresh = new Set(events.filter((e) => e.kind === "blocked" && now - Date.parse(e.ts) <= STOP_WINDOW_MS).map((e) => e.thread));
  return threads.some((t) => fresh.has(t.thread) && t.blocked_kind && !t.retired) ? null : STOP_REASON;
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
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "loomr L0 brief（compact/clear 后自动装回；下钻 L1 show --since，L2 body）\n" + (await build(input.cwd)) } });
}

export function setRole(feedFile, session, on, meta = {}) {
  if (!validSession(session)) return false;
  const path = markerOf(feedFile, session);
  if (!on) { rmSync(path, { force: true }); return true; }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(meta) + "\n");
  return true;
}

// The exact inverse of install: drops only the hooks whose command ends in "loomr guard", "loomr guard stop" or
// "loomr guard brief", then the entries and events that held nothing else (and hooks itself if it ends up empty).
// Every other hook, matcher, key and order is kept. No file, or no loomr hook: nothing written. Bad JSON throws, untouched.
const OURS = /\bloomr guard( stop| brief)?$/;
export function uninstall(settingsPath, { dryRun = false } = {}) {
  let text;
  try { text = readFileSync(settingsPath, "utf8"); } catch (err) { if (err.code === "ENOENT") return []; throw err; }
  const settings = JSON.parse(text), hooks = settings?.hooks, removed = [];
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return [];
  for (const [event, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue;
    const kept = [];
    let changed = false;
    for (const e of list) {
      const hs = Array.isArray(e?.hooks) ? e.hooks : null, mine = hs?.filter((h) => OURS.test(String(h?.command ?? "").trim())) ?? [];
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
  if (!Object.keys(hooks).length) delete settings.hooks;
  writeFileSync(settingsPath + ".loomr.tmp", JSON.stringify(settings, null, 2) + "\n");
  renameSync(settingsPath + ".loomr.tmp", settingsPath);
  return removed;
}

export function install(settingsPath, bin) {
  let text = "{}";
  try { text = readFileSync(settingsPath, "utf8"); } catch (err) { if (err.code !== "ENOENT") throw err; }
  const settings = JSON.parse(text);
  settings.hooks ??= {};
  for (const [event, sub, extra, timeout] of [["PreToolUse", "guard", { matcher: HOOK_MATCHER }, 5], ["Stop", "guard stop", {}, 5], ["SessionStart", "guard brief", { matcher: BRIEF_MATCHER }, 10]]) {
    const ours = new RegExp("\\bloomr " + sub + "$");
    const kept = (settings.hooks[event] ?? []).map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !ours.test(h.command ?? "")) })).filter((e) => e.hooks.length);
    kept.push({ ...extra, hooks: [{ type: "command", command: bin + " " + sub, timeout }] });
    settings.hooks[event] = kept;
  }
  const next = JSON.stringify(settings, null, 2) + "\n";
  if (next === text) return false;
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath + ".loomr.tmp", next);
  renameSync(settingsPath + ".loomr.tmp", settingsPath);
  return true;
}
