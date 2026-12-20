import { firstLine } from "../core/view.js";

export const REX_APP = "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex";

export const RUNTIMES = {
  hc: {
    bin: () => "hc",
    ls: ["ls", "--json"],
    live: (l) => (l.terminals ?? []).filter((t) => t.state === "live").flatMap((t) => [t.address, t.name].filter(Boolean).map((id) => [id, t.status ?? null])),
    send: (id, text) => [["send", id, text]],
    // hc prints JSON when its output is not a terminal; exit 9 is its refusal of a blocked program.
    codes: { 9: "blocked" },
    close: (id) => [["kill", id], ["rm", id]],
    launch: ({ cwd, argv, label, name, parent }) => ["run", "--bg", "--json", ...(parent ? ["--parent", parent, "--outlive-parent"] : ["--no-parent"]), "--no-notify", ...(name ? ["--name", name] : []), "--cwd", cwd, "--label", "thread=" + label, "--", ...argv],
    launched: (o) => o.address,
  },
  rex: {
    bin: (env) => env.REX_BIN || Bun.which("rex") || REX_APP,
    ls: ["block", "ls", "--json"],
    live: (l) => (l.blocks ?? []).map((b) => [b.block_id, null]),
    send: (id, text) => [["send", "-b", id, text], ["send-key", "-b", id, "enter"]],
    codes: {},
    close: (id) => [["block", "close", id]],
    launch: ({ cwd, argv, label }) => ["run", "--json", "--focus=false", "--cwd", cwd, "--label", label, "--", ...argv],
    launched: (o) => o.block_ids?.[0],
  },
};

export function runtimeOf(terminal, choice = "auto") {
  if (choice !== "auto" && !RUNTIMES[choice]) throw new Error("runtime must be auto|" + Object.keys(RUNTIMES).join("|"));
  return choice === "auto" ? (terminal.startsWith("block:") ? "rex" : "hc") : choice;
}

// A send the runtime refused or did not finish, in words a person can act on. The kind stays for code: blocked (a question or
// a permission prompt is open), box_not_empty (text already waits in the agent's box), not_found, not_started (hc typed
// it into an idle agent that never went working: the text may still sit in its box, so a blind resend would double it).
export const SEND_NOTE = {
  blocked: (id) => id + " is waiting on a question or a permission prompt. Answer it first; nothing was sent.",
  box_not_empty: (id) => id + " already has text in its input box. Clear it in the terminal first; nothing was sent.",
  not_found: (id) => id + " is not a live terminal any more; nothing was sent.",
  not_started: (id) => "The text reached " + id + ", but the agent did not start on it: it may still sit in its input box. Look at the terminal before you send it again.",
};
const IDLE = new Set(["idle", "done"]);
const jsonOf = (s) => { try { const o = JSON.parse(String(s ?? "").trim()); return o && typeof o === "object" ? o : null; } catch { return null; } };

// One send step's outcome { ok, note, kind? }. A refusal: hc's error.kind (or the kind its exit code means), with SEND_NOTE's
// words, else hc's own message. A success hc reports as started: false on an idle agent is not_started. kind only when known.
export function sendOutcome(id, r, { name = "hc", codes = {} } = {}) {
  const o = jsonOf(r.stdout) ?? jsonOf(r.stderr);
  if (r.code !== 0) {
    const kind = (typeof o?.error?.kind === "string" && o.error.kind) || codes[r.code] || null;
    const said = typeof o?.error?.message === "string" ? o.error.message : firstLine(r.stderr || r.stdout);
    return { ok: false, note: SEND_NOTE[kind]?.(id) ?? (said || name + " exited " + r.code), ...(kind ? { kind } : {}) };
  }
  if (o?.started === false && IDLE.has(o.status)) return { ok: false, note: SEND_NOTE.not_started(id), kind: "not_started" };
  return { ok: true, note: null };
}

export async function spawnExec(cmd) {
  const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { code, stdout, stderr };
}

export function makeRuntime(name, { env = process.env, exec = spawnExec } = {}) {
  const spec = RUNTIMES[name];
  const call = (args) => exec([spec.bin(env), ...args]).catch((err) => ({ code: 127, stdout: "", stderr: String(err.message ?? err) }));
  const errNote = (r) => firstLine(r.stderr || r.stdout) || name + " exited " + r.code;
  const runSteps = async (steps, outcome = (r) => (r.code !== 0 ? { ok: false, note: errNote(r) } : { ok: true, note: null })) => {
    for (const args of steps) {
      const out = outcome(await call(args));
      if (!out.ok) return out;
    }
    return { ok: true, note: null };
  };
  const runtime = {
    name,
    // Live terminal id → runtime status (hc: working|idle|done|…; rex: null).
    async liveStatus() {
      const r = await call(spec.ls);
      if (r.code !== 0) return new Map();
      try { return new Map(spec.live(JSON.parse(r.stdout))); } catch { return new Map(); }
    },
    async liveTerminals() { return [...(await runtime.liveStatus()).keys()]; },
    async isLive(id) { return (await runtime.liveTerminals()).includes(id); },
    // { ok, note, kind? }: see sendOutcome.
    send: (id, text) => runSteps(spec.send(id, text), (r) => sendOutcome(id, r, { name, codes: spec.codes })),
    close: (id) => runSteps(spec.close(id)),
    async launch(job) {
      const r = await call(spec.launch(job));
      let id = null;
      try { id = spec.launched(JSON.parse(r.stdout)) ?? null; } catch {}
      return r.code !== 0 || !id ? { ok: false, id: null, note: errNote(r) } : { ok: true, id, note: null };
    },
  };
  return runtime;
}
