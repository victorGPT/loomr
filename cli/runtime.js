import { basename, join } from "node:path";
import { clip, firstLine, isObj } from "../core/view.js";
import { terminalRuntime } from "../core/ledger.js";

export const selfArgv = () => [process.execPath, ...(Bun.main.startsWith("/$bunfs/") ? [] : [join(import.meta.dir, "main.js")])];

export const REX_APP = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";

export const RUNTIMES = {
  hc: {
    bin: () => "hc",
    ls: ["ls", "--json"],
    rows: "terminals",
    live: (terminals) => terminals.filter((t) => t.state === "live").flatMap((t) => [t.address, t.name].filter(Boolean).map((id) => [id, t.status ?? null])),
    send: (id, text) => [["send", id, text]],
    codes: { 9: "blocked" },
    close: (id) => [["kill", id], ["rm", id]],
    launch: ({ cwd, argv, label, name, parent }) => ["run", "--bg", "--json", ...(parent ? ["--parent", parent, "--outlive-parent"] : ["--no-parent"]), "--no-notify", ...(name ? ["--name", name] : []), "--cwd", cwd, "--label", "thread=" + label, "--", ...argv],
    launched: (o) => o.address,
  },
  rex: {
    bin: (env) => env.REX_BIN || Bun.which("rex") || REX_APP,
    ls: ["block", "ls", "--json"],
    rows: "blocks",
    live: (blocks) => blocks.map((b) => [b.block_id, null]),
    send: (id, text) => [["send", "-b", id, text], ["send-key", "-b", id, "enter"]],
    codes: {},
    close: (id) => [["block", "close", id]],
    launch: ({ cwd, argv, label }) => ["run", "--json", "--focus=false", "--cwd", cwd, "--label", label, "--", ...argv],
    launched: (o) => o.block_ids?.[0],
  },
};

export function runtimeOf(terminal, choice = "auto") {
  if (choice !== "auto" && !RUNTIMES[choice]) throw new Error("runtime must be auto|" + Object.keys(RUNTIMES).join("|"));
  return choice === "auto" ? terminalRuntime(terminal) : choice;
}

export const SEND_NOTE = {
  blocked: (id) => id + " is waiting on a question or a permission prompt. Answer it first; nothing was sent.",
  box_not_empty: (id) => id + " already has text in its input box. Clear it in the terminal first; nothing was sent.",
  not_found: (id) => id + " is not a live terminal any more; nothing was sent.",
  not_started: (id) => "The text reached " + id + ", but the agent did not start on it: it may still sit in its input box. Look at the terminal before you send it again.",
};
const IDLE = new Set(["idle", "done"]);
const jsonOf = (s) => { try { const o = JSON.parse(String(s ?? "").trim()); return o && typeof o === "object" ? o : null; } catch { return null; } };

const printed = (r) => jsonOf(r.stdout) ?? jsonOf(r.stderr);
const errNote = (name, r) => {
  const said = printed(r)?.error?.message;
  return (typeof said === "string" && firstLine(said)) || firstLine(r.stderr || r.stdout) || name + " exited " + r.code;
};

export function sendOutcome(id, r, { name = "hc", codes = {} } = {}) {
  const o = printed(r);
  if (r.code !== 0) {
    const kind = (typeof o?.error?.kind === "string" && o.error.kind) || codes[r.code] || null;
    return { ok: false, note: SEND_NOTE[kind]?.(id) ?? errNote(name, r), ...(kind ? { kind } : {}) };
  }
  if (o?.started === false && IDLE.has(o.status)) return { ok: false, note: SEND_NOTE.not_started(id), kind: "not_started" };
  return { ok: true, note: null };
}

const STOPS = ["SIGHUP", "SIGINT", "SIGTERM"], groups = new Set();
function stopGroups(signal) {
  for (const group of groups) group.kill();
  for (const s of STOPS) process.off(s, stopGroups);
  process.kill(process.pid, signal);
}
export function spawnGroup(argv, options) {
  const group = {
    child: null,
    kill() { if (group.child) try { process.kill(-group.child.pid, "SIGKILL"); } catch {} },
    release() { if (groups.delete(group) && !groups.size) for (const s of STOPS) process.off(s, stopGroups); },
  };
  if (!groups.size) for (const s of STOPS) process.prependListener(s, stopGroups);
  groups.add(group);
  try { group.child = Bun.spawn(argv, { ...options, detached: true }); } catch (e) { group.release(); throw e; }
  return group;
}

export async function spawnExec(cmd, { signal = null } = {}) {
  const io = { stdin: "ignore", stdout: "pipe", stderr: "pipe" }, group = signal && spawnGroup(cmd, io), child = group?.child ?? Bun.spawn(cmd, io);
  signal?.addEventListener("abort", () => { group.kill(); group.release(); }, { once: true });
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, stdout, stderr };
  } finally { group?.release(); }
}

const ANSWER_MS = 15_000, SLOWER_MS = { run: 30_000, kill: 30_000, send: 75_000 };
export function answerLimit(argv) {
  const own = argv[1] === "interrupt" ? Number(argv[argv.indexOf("--timeout") + 1]) : 0;
  return (SLOWER_MS[argv[1]] ?? ANSWER_MS) + (own > 0 ? own * 1000 : 0);
}
export const bounded = (exec) => (argv) => new Promise((resolve) => {
  const late = new AbortController(), ms = answerLimit(argv);
  const timer = setTimeout(() => {
    resolve({ code: 124, stdout: "", stderr: basename(argv[0]) + " " + argv[1] + " timed out after " + ms / 1000 + "s" });
    late.abort();
  }, ms);
  const settle = (r) => { clearTimeout(timer); resolve(r); };
  Promise.resolve().then(() => exec(argv, { signal: late.signal })).then(settle, (e) => settle({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
});

export class NoAnswer extends Error {}
export const noAnswer = (name, why) => name + " did not answer: " + why;

export function makeRuntime(name, { env = process.env, exec = spawnExec } = {}) {
  const spec = RUNTIMES[name], ask = bounded(exec);
  const call = (args) => ask([spec.bin(env), ...args]);
  const runSteps = async (steps, outcome = (r) => (r.code !== 0 ? { ok: false, note: errNote(name, r) } : { ok: true, note: null })) => {
    for (const args of steps) {
      const out = outcome(await call(args));
      if (!out.ok) return out;
    }
    return { ok: true, note: null };
  };
  const runtime = {
    name,
    async query() {
      const r = await call(spec.ls), list = jsonOf(r.stdout)?.[spec.rows];
      if (r.code === 0 && Array.isArray(list) && list.every(isObj)) return { ok: true, list, sig: String(Bun.hash(r.stdout)), why: null };
      const why = r.code === 0 ? spec.ls.join(" ") + " printed no list of " + spec.rows : errNote(name, r);
      return { ok: false, list: [], sig: "unknown", why: clip(why, 160) };
    },
    async status() {
      const { ok, list, why } = await runtime.query();
      return { ok, live: new Map(spec.live(list)), why };
    },
    async rows() {
      const { ok, list, why } = await runtime.query();
      if (!ok) throw new NoAnswer(noAnswer(name, why));
      return list;
    },
    async liveStatus() { return new Map(spec.live(await runtime.rows())); },
    async liveTerminals() { return [...(await runtime.liveStatus()).keys()]; },
    async isLive(id) { return (await runtime.liveTerminals()).includes(id); },
    send: (id, text) => runSteps(spec.send(id, text), (r) => sendOutcome(id, r, { name, codes: spec.codes })),
    close: (id) => runSteps(spec.close(id)),
    async launch(job) {
      const r = await call(spec.launch(job));
      let id = null;
      try { id = spec.launched(JSON.parse(r.stdout)) ?? null; } catch {}
      return r.code !== 0 || !id ? { ok: false, id: null, note: errNote(name, r) } : { ok: true, id, note: null };
    },
  };
  return runtime;
}
