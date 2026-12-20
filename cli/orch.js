// loomr lead: start an interactive lead (agy by default, or claude, codex or pi) in a repo, warm with its L0 brief, guard on.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { Exit } from "./ledger.js";
import { setRole } from "./guard.js";
import { isOrchestrator, nameTerminal, terminalMarkers } from "./registry.js";
import { effortArgs } from "./config.js";

export const DENIED = "Edit,Write,NotebookEdit";
// AGY: the one rule that stops both edit_file and write_file (edit_file(*) and bare names match nothing); it is added to
// the user's own permissions for this session only, and run_command stays as it was.
export const AGY_SETTINGS = JSON.stringify({ permissions: { deny: ["write_file(*)"] } });
// Static instructions first, repo last, so the role prefix is shared across repos.
export const ORCH_ROLE = (repo) => `You are the Loomr lead, guard on. You do not edit repo code: split work into threads, dispatch workers with loomr, accept on evidence. Delegate research or probing past 3 commands to a read-only subagent or a worker to keep this context clean. The lead skill is the protocol. The L0 brief below is a map, not a task: wait for the user, then answer in their language. This session is the Loomr lead for repo ${repo}.`;
// `resume` is null for a new session, true for the most recent one, else the id of the one to continue. A resumed session
// already holds its brief, so none is sent and no new turn is started.
const continued = (resume, byId = "--resume") => (resume === true ? ["--continue"] : resume ? [byId, resume] : []);
export const ORCH_AGENTS = {
  claude: ({ model, effort, prompt, session, resume }) => ["claude", "--disallowedTools", DENIED, ...(model ? ["--model", model] : []), ...effortArgs("claude", effort), ...(session ? ["--session-id", session] : []), ...continued(resume), "--append-system-prompt", prompt],
  agy: ({ model, effort, prompt, resume }) => ["agy", "--settings", AGY_SETTINGS, ...(model ? ["--model", model] : []), ...effortArgs("agy", effort), ...(resume ? continued(resume) : ["-i", prompt])],
  // Codex has no flag that takes apply_patch away, and -s read-only stops loomr, hc and git too: its PreToolUse hook blocks
  // the edits, and the role sits in developer_instructions, which compaction keeps. A JSON string is a TOML one.
  // --no-daemon: in the shared background server the hook could not tell this terminal from another.
  codex: ({ model, effort, prompt, role, resume }) => ["codex", ...(resume ? ["resume", resume === true ? "--last" : resume] : []), "--no-daemon", "-c", "developer_instructions=" + JSON.stringify(role), ...(model ? ["-m", model] : []), ...effortArgs("codex", effort), ...(resume ? [] : [prompt])],
  // Pi waits for the user when it gets no positional message, so role and brief sit in the system prompt, as with claude.
  pi: ({ model, effort, prompt, session, resume }) => ["pi", "--exclude-tools", "edit,write", ...(model ? ["--model", model] : []), ...effortArgs("pi", effort), ...(session ? ["--session-id", session] : []), ...continued(resume, "--session"), "--append-system-prompt", prompt],
};

// Guard key: the terminal the lead runs in (hc or rex, which Herdr pins by the marker's terminal);
// outside a terminal claude and pi get a fresh --session-id to key the marker; agy and codex take no id, so nothing arms their hook there.
// A session resumed by id is keyed by that id too, on every agent; the most recent one has no id known here.
export function guardKey(agent, env, uuid = () => crypto.randomUUID(), resume = null) {
  const terminal = env.HC_TERMINAL_ID || env.REX_BLOCK || null, id = typeof resume === "string" ? resume : null;
  if (terminal) return { session: terminal, terminal, own: false, ...(id ? { resumed: id } : {}) };
  if (resume) return id ? { session: id, terminal: null, own: false } : null;
  return agent === "claude" || agent === "pi" ? { session: uuid(), terminal: null, own: true } : null;
}

// The user's own developer_instructions: -c replaces the key, so the role is put after them.
export function codexInstructions(env) {
  try { const own = Bun.TOML.parse(readFileSync((env.CODEX_HOME || env.HOME + "/.codex") + "/config.toml", "utf8")).developer_instructions; return typeof own === "string" ? own.trim() : ""; } catch { return ""; }
}

export function orchPlan({ agent = "agy", model = null, effort = null, repo, cwd, brief, guard = null, name = null, instructions = "", resume = null }) {
  const role = ORCH_ROLE(repo), prompt = resume ? role : role + "\n\n" + brief.trim();
  const [cmd, ...args] = ORCH_AGENTS[agent]({ model, effort, prompt, role: (instructions ? instructions + "\n\n" : "") + role, session: guard?.own ? guard.session : null, resume });
  return { agent, cwd, repo, cmd, args, briefChars: resume ? 0 : brief.length, guard: guard && { session: guard.session, terminal: guard.terminal, ...(guard.resumed ? { resumed: guard.resumed } : {}) }, ...(resume ? { resume } : {}), ...(name ? { name } : {}) };
}

// One repo, one lead: the markers of the same repo in other terminals, one per terminal as {terminal, agent}, live or
// not (the caller asks the runtime). A `loomr guard on` marker records no repo: its cwd names it, as it does for `loomr lead`.
export function otherOrchs(file, { repo, env }) {
  const bare = (t) => t.replace(/^hc:/, ""), out = new Map();
  const self = new Set([env.FEED_TERMINAL, env.HC_TERMINAL_ID, env.REX_BLOCK].filter(Boolean).map(bare));
  for (const m of terminalMarkers(file)) {
    const terminal = bare(m.terminal), agent = m.agent ?? out.get(terminal)?.agent ?? null;
    if (!self.has(terminal) && (m.repo ?? basename(m.cwd ?? "")) === repo) out.set(terminal, { terminal, agent });
  }
  return [...out.values()];
}
export const refusal = (repo, live) => `${repo} already has a live lead: ${live.map((o) => o.terminal + (o.agent ? ` (${o.agent})` : "")).join(", ")}; reuse it, or pass --force to start another`;

const ignore = () => {};
const spawnTty = (argv, { cwd, env }) => Bun.spawn(argv, { cwd, env, stdio: ["inherit", "inherit", "inherit"] }).exited;

// Becomes the agent: same pid, no loomr process above it, so hc sees the agent itself in the foreground. Returns only by throwing.
function execTty([cmd, ...args], { cwd, env }) {
  process.chdir(cwd);
  const path = Bun.which(cmd, { PATH: env.PATH });
  if (!path) throw new Error("not found on PATH");
  // Bun ignores these two, and an ignored signal stays ignored across exec; a handled one goes back to its default.
  for (const s of ["SIGPIPE", "SIGXFSZ"]) process.on(s, ignore);
  process.execve(path, [cmd, ...args], { ...env });
}
const startTty = process.platform !== "win32" && typeof process.execve === "function" ? execTty : spawnTty;   // an older Bun has no execve

// Arms the guard and hands this tty to the agent. The marker it creates ends with this pid, which is the agent's after the exec;
// when the agent could not start, or ran as a child, the marker is dropped here, its name included.
export async function startOrch(plan, { file, env, now = Date.now(), spawn = startTty }) {
  const g = plan.guard, made = [];
  // The terminal's marker (or own session's), and the resumed session's: hooks look a lead up by either.
  for (const key of g ? new Set([g.session, g.resumed ?? g.session]) : []) {
    const fresh = !isOrchestrator(file, key);
    if (setRole(file, key, true, { ts: new Date(now).toISOString(), terminal: g.terminal, cwd: plan.cwd, agent: plan.agent, repo: plan.repo, ...(fresh ? { pid: process.pid } : {}), ...(plan.name ? { name: plan.name } : {}) }) && fresh) made.push(key);
  }
  process.on("SIGINT", ignore);
  try { return await spawn([plan.cmd, ...plan.args], { cwd: plan.cwd, env }); }
  catch (e) { throw new Exit(127, `cannot start ${plan.cmd}: ${e.message}`); }
  finally {
    process.off("SIGINT", ignore);
    if (made.length) nameTerminal(file, g.terminal ?? g.session, "");
    for (const key of made) setRole(file, key, false);
  }
}
