// loomr orch: start an interactive orchestrator (agy by default, or claude, or pi) in a repo, warm with its L0 brief, guard on.
import { existsSync } from "node:fs";
import { markerOf, setRole } from "./guard.js";

export const DENIED = "Edit,Write,NotebookEdit";
export const ORCH_ROLE = (repo) => `你是 loomr 编排者，负责 repo ${repo}，本会话已 guard on。你不直接修改仓库代码：拆票、用 loomr 派 worker、按证据验收；超过 3 条命令的多步调研或批量探针交给只读 sub-agent 或 worker，保持主上下文干净。协议见 orchestrator skill。下面的 L0 brief 只是现状地图，不是任务：等用户开口再行动。`;
export const ORCH_AGENTS = {
  claude: ({ model, prompt, session }) => ["claude", "--disallowedTools", DENIED, ...(model ? ["--model", model] : []), ...(session ? ["--session-id", session] : []), "--append-system-prompt", prompt],
  agy: ({ model, prompt }) => ["agy", ...(model ? ["--model", model] : []), "-i", prompt],
  pi: ({ model, prompt }) => ["pi", ...(model ? ["--model", model] : []), prompt],
};

// Guard key: the terminal the orchestrator runs in (hc or rex, which Herdr pins by the marker's terminal);
// outside a terminal claude gets a fresh --session-id to key the marker; agy there has no hook to arm.
export function guardKey(agent, env, uuid = () => crypto.randomUUID()) {
  const terminal = env.HC_TERMINAL_ID || env.REX_BLOCK || null;
  if (terminal) return { session: terminal, terminal, own: false };
  return agent === "claude" ? { session: uuid(), terminal: null, own: true } : null;
}

export function orchPlan({ agent = "agy", model = null, repo, cwd, brief, guard = null }) {
  const prompt = ORCH_ROLE(repo) + "\n\n" + brief.trim();
  const [cmd, ...args] = ORCH_AGENTS[agent]({ model, prompt, session: guard?.own ? guard.session : null });
  return { agent, cwd, repo, cmd, args, briefChars: brief.length, guard: guard && { session: guard.session, terminal: guard.terminal } };
}

const spawnTty = (argv, { cwd, env }) => Bun.spawn(argv, { cwd, env, stdio: ["inherit", "inherit", "inherit"] }).exited;

// Arms the guard, runs the agent on this tty, and on exit drops only a marker it created itself.
export async function startOrch(plan, { file, env, now = Date.now(), spawn = spawnTty }) {
  const g = plan.guard, made = g && !existsSync(markerOf(file, g.session));
  if (g) setRole(file, g.session, true, { ts: new Date(now).toISOString(), terminal: g.terminal, cwd: plan.cwd, agent: plan.agent, repo: plan.repo });
  const ignore = () => {};
  process.on("SIGINT", ignore);
  try { return await spawn([plan.cmd, ...plan.args], { cwd: plan.cwd, env }); }
  finally {
    process.off("SIGINT", ignore);
    if (made) setRole(file, g.session, false);
  }
}
