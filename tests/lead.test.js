import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readEvents } from "../cli/ledger.js";
import { migrate } from "../cli/migrate.js";
import { logText, rows } from "./store-fixture.js";
import { run } from "../cli/feed.js";
import { setRole } from "../cli/guard.js";
import { customNames, guardedTerminals, isOrchestrator, markerOf } from "../cli/registry.js";
import { goalTurn, startOrch } from "../cli/orch.js";

const ROOT = join(import.meta.dir, ".."), tmp = () => mkdtempSync(join(tmpdir(), "lead-"));
const TERMS = [
  { address: "t10", agent: "antigravity", cwd: "/w/alpha", state: "live", status: "idle" },
  { address: "t11", agent: "claude-code", cwd: "/w/alpha", state: "live", status: "idle" },
];
function desk(env = {}) {
  const dir = tmp(), file = join(dir, "loomr.db");
  const exec = async (cmd) => (cmd[1] === "ls" ? { code: 0, stdout: JSON.stringify({ terminals: TERMS }), stderr: "" } : { code: 0, stdout: "", stderr: "" });
  const loomr = (...args) => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "me", FEED_LIVE: "", HOME: dir, LOOM_NO_NOTIFY: "1", ...env }, exec });
  return { dir, file, loomr };
}

test("loomr lead and its old name loomr orch print the same plan", async () => {
  const { dir, loomr } = desk(), plan = async (...args) => JSON.parse((await loomr(...args, "--dir", dir, "--repo", "alpha", "--print-cmd")).out);
  const lead = await plan("lead");
  expect(lead).toMatchObject({ agent: "agy", repo: "alpha" });
  expect(await plan("orch")).toEqual(lead);
  expect(JSON.stringify(lead)).not.toMatch(/\borch(estrator)?\b/i);
});

test("LOOMR_LEAD_AGENT picks the agent, LOOMR_ORCH_AGENT only while it is unset or empty, --agent over both", async () => {
  const agent = async (env, ...args) => { const { dir, loomr } = desk(env); return JSON.parse((await loomr("lead", "--dir", dir, "--print-cmd", ...args)).out).agent; };
  expect(await agent({ LOOMR_ORCH_AGENT: "claude" })).toBe("claude");
  expect(await agent({ LOOMR_LEAD_AGENT: "pi", LOOMR_ORCH_AGENT: "claude" })).toBe("pi");
  expect(await agent({ LOOMR_LEAD_AGENT: "", LOOMR_ORCH_AGENT: "claude" })).toBe("claude");
  expect(await agent({ LOOMR_LEAD_AGENT: "pi" }, "--agent", "agy")).toBe("agy");
});

test("--help speaks of the lead only", async () => {
  const { out } = await run(["--help"], { env: {} });
  for (const s of ["loomr lead [--dir", "loomr lead rename <terminal> --name <label>", "loomr lead close <terminal>", "[--brief <text>|-]", "[--launch", "LOOMR_LEAD_AGENT", "--role worker|lead]"]) expect(out).toContain(s);
  expect(out).not.toMatch(/orchestrator|LOOMR_ORCH|loomr orch/i);
});

test("--role lead and --role orchestrator store the same event; show reads lead", async () => {
  const { file, loomr } = desk();
  await loomr("post", "--repo", "alpha", "--title", "One", "--thread", "L1", "--role", "lead");
  await loomr("reply", "L1", "--kind", "decision", "--role", "lead", "new word");
  await loomr("reply", "L1", "--kind", "decision", "--role", "orchestrator", "old word");
  expect(rows(file, "SELECT role, json_extract(payload, '$.role') AS written FROM events")).toEqual(Array(3).fill({ role: "orchestrator", written: "orchestrator" }));
  const { out } = await loomr("show", "L1", "--full");
  expect(out.match(/\[lead\/(intent|decision)\]/g)).toEqual(["[lead/intent]", "[lead/decision]", "[lead/decision]"]);
  expect(out).not.toContain("orchestrator");
});

test("a JSONL log with either role word migrates to the same store, no line dropped", async () => {
  const { file, loomr } = desk();
  await loomr("post", "--repo", "alpha", "--title", "Old", "--thread", "L1");
  await loomr("reply", "L1", "--kind", "decision", "--role", "orchestrator", "kept");
  const old = logText(file), lead = old.replaceAll('"role":"orchestrator"', '"role":"lead"');
  expect(lead).not.toBe(old);
  const moved = (text) => { const dir = tmp(); writeFileSync(join(dir, "feed-v2.jsonl"), text); migrate({ from: dir, feed: join(dir, "loomr.db") }); return join(dir, "loomr.db"); };
  const [a, b] = [moved(old), moved(lead)];
  expect(readEvents(b)).toEqual(readEvents(a));
  expect(readEvents(b)).toHaveLength(2);
  expect((await run(["show", "L1"], { env: { FEED_FILE: b, FEED_LIVE: "", HOME: dirname(b) } })).out).toContain("[lead/decision]");
});

test("loomr lead rename names a live Lead on its marker, clears it with an empty name, and never arms a guard", async () => {
  const { dir, file, loomr } = desk();
  setRole(file, "t10", true, { terminal: "t10", agent: "agy", repo: "alpha" });
  expect((await loomr("lead", "rename", "t10", "--name", " Atlas  desk ")).out).toBe("named t10 Atlas desk\n");
  expect(JSON.parse((await loomr("lead", "rename", "t11", "--name", "Nova", "--json")).out)).toMatchObject({ ok: true, terminal: "t11", name: "Nova" });
  expect(Object.fromEntries(customNames(file))).toEqual({ t10: "Atlas desk", t11: "Nova" });
  expect([[...guardedTerminals(file)], isOrchestrator(file, "t11")]).toEqual([["t10"], false]);
  expect((await loomr("lead", "rename", "t11", "--name", "")).out).toBe("named t11 (default)\n");
  expect(Object.fromEntries(customNames(file))).toEqual({ t10: "Atlas desk" });
  expect(existsSync(join(dir, "orchestrators"))).toBe(true);
  await expect(loomr("lead", "rename", "t77", "--name", "x")).rejects.toMatchObject({ exit: 1, message: "no live lead in hc: t77" });
  for (const bad of [["t10"], ["--name", "x"], ["t10", "t11", "--name", "x"], ["t10", "--name", "x".repeat(33)], ["../t10", "--name", "x"]])
    await expect(loomr("lead", "rename", ...bad)).rejects.toMatchObject({ exit: 2 });
});

function hcDesk(env = {}) {
  const dir = realpathSync(tmp()), file = join(dir, "loomr.db"), box = { calls: [], terms: [...TERMS], fail: null };
  const exec = async (cmd) => {
    box.calls.push(cmd.slice(1));
    if (cmd[1] === "ls") return { code: 0, stdout: JSON.stringify({ terminals: box.terms }), stderr: "" };
    if (cmd[1] === box.fail) return { code: 1, stdout: "", stderr: "hc: no core" };
    if (cmd[1] === "run") return { code: 0, stdout: JSON.stringify({ address: "t12" }), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const loomr = (args, text = "") => run(args, { env: { FEED_FILE: file, FEED_AUTHOR: "me", FEED_LIVE: "", HOME: dir, LOOM_NO_NOTIFY: "1", HC_TERMINAL_ID: "t10", ...env }, exec, stdin: () => text });
  return { dir, file, loomr, box, of: (verb) => box.calls.filter((c) => c[0] === verb) };
}
const GOAL = "- ship \"it\" for $HOME; rm -rf `x` 'q' \\ \u4e2d\u6587\n\n--force line\n" + "long ".repeat(8000) + "end";

test("loomr lead --launch starts a peer in its own hc terminal while the caller's Lead runs, and the brief arrives whole, whatever is in it", async () => {
  const d = hcDesk();
  setRole(d.file, "t10", true, { terminal: "t10", agent: "agy", repo: "alpha", pid: process.pid });
  const flags = ["lead", "--launch", "--dir", d.dir, "--repo", "alpha", "--agent", "claude", "--name", "Search desk"];
  const r = await d.loomr([...flags, "--brief", GOAL, "--json"]);
  expect(JSON.parse(r.out)).toEqual({ ok: true, repo: "alpha", dir: d.dir, terminal: "t12", name: "Search desk" });
  expect((await d.loomr([...flags, "--brief", "-"], GOAL + "\n")).out).toBe("t12\n");
  const [one, two] = d.of("run"), argv = one.slice(one.indexOf("--") + 1);
  expect(two).toEqual(one);
  expect([one.includes("--no-parent"), one[one.indexOf("--name") + 1], one[one.indexOf("--cwd") + 1]]).toEqual([true, "lead-alpha", d.dir]);
  expect(argv.slice(0, 2)).toEqual(["env", "FEED_FILE=" + d.file]);
  const args = argv.slice(argv.indexOf("lead")), child = JSON.parse((await d.loomr([...args, "--print-cmd"])).out);
  expect(args).toContain("--force");
  expect(child).toMatchObject({ agent: "claude", repo: "alpha", cwd: d.dir, name: "Search desk" });
  expect(child.args.at(-1)).toEndWith("\n\n" + GOAL);
  expect([...guardedTerminals(d.file)]).toEqual(["t10"]);
  expect(d.of("kill")).toEqual([]);
});

test("loomr lead --launch: each peer gets a free hc name; a failed start or a bad flag starts nothing", async () => {
  const d = hcDesk();
  const nameFor = async (repo) => { await d.loomr(["lead", "--launch", "--dir", d.dir, "--repo", repo]); const c = d.of("run").at(-1); return c[c.indexOf("--name") + 1]; };
  d.box.terms = [...TERMS, { address: "t20", name: "lead-alpha", state: "live" }, { address: "t21", name: "lead-alpha-2", state: "live" }, { address: "t22", name: "lead-beta", state: "exited" }];
  expect([await nameFor("alpha"), await nameFor("beta"), await nameFor("My.App")]).toEqual(["lead-alpha-3", "lead-beta", "lead-my-app"]);
  const long = "r".repeat(50), first = await nameFor(long);
  d.box.terms.push({ address: "t23", name: first, state: "live" });
  const next = await nameFor(long);
  for (const n of [first, next]) expect(n).toMatch(/^[a-z0-9_-]{1,32}$/);
  expect(next).not.toBe(first);
  const runs = d.of("run").length, at = ["lead", "--launch", "--dir", d.dir];
  for (const bad of [[...at, "--brief", " "], [...at, "--brief", "a\0b"], [...at, "--resume"], [...at, "--print-cmd"], [...at, "--name", "x".repeat(33)], ["lead", "--launch", "--dir", join(d.dir, "none")], ["lead", "--dir", d.dir, "--brief", "x", "--resume", "s1", "--print-cmd"]])
    await expect(d.loomr(bad)).rejects.toMatchObject({ exit: 2 });
  expect(d.of("run").length).toBe(runs);
  d.box.fail = "run";
  await expect(d.loomr([...at, "--repo", "alpha"])).rejects.toMatchObject({ exit: 1, message: "the Lead of alpha did not start: hc: no core" });
});

test("--brief starts the first turn on every agent, after the L0 brief where the two share a prompt; without it the command is as before", async () => {
  const d = hcDesk(), plan = async (agent, ...more) => JSON.parse((await d.loomr(["lead", "--dir", d.dir, "--repo", "alpha", "--agent", agent, "--print-cmd", ...more])).out).args;
  for (const agent of ["claude", "agy", "codex", "pi"]) {
    const plain = await plan(agent), told = await plan(agent, "--brief", "- fix search");
    const turn = goalTurn("- fix search");
    if (agent === "claude" || agent === "pi") expect([agent, told]).toEqual([agent, [...plain, turn]]);
    else expect([agent, told]).toEqual([agent, [...plain.slice(0, -1), plain.at(-1) + "\n\n" + turn]]);
  }
});

test("loomr handoff takes only a live guarded Lead of the thread's repo: any other target, or a bad thread, exits 2, writes nothing and tells no one", async () => {
  const d = hcDesk({ LOOM_NO_NOTIFY: "" }), lead = (t, repo, pid = process.pid) => setRole(d.file, t, true, { terminal: t, agent: "claude", repo, pid });
  d.box.terms = [...["t10", "t11", "t12", "t13", "w1"].map((address) => ({ address, agent: "claude-code", cwd: "/w/alpha", state: "live", status: "idle" })), { address: "t14", agent: "claude-code", state: "exited" }];
  for (const [t, repo] of [["t10", "alpha"], ["t12", "alpha"], ["t13", "beta"], ["t14", "alpha"], ["t15", "alpha"]]) lead(t, repo);
  for (const id of ["T", "OLD"]) await d.loomr(["post", "--repo", "alpha", "--title", "Job " + id, "--thread", id]);
  await d.loomr(["dispatch", "T", "--worker", "w", "--terminal", "w1", "--runtime", "hc", "--accept", "go"]);
  await d.loomr(["withdraw", "OLD", "done"]);
  const before = readEvents(d.file), sent = d.of("send").length;
  for (const [args, message] of [
    [["T"], /needs <thread> and --to/], [["--to", "t12"], /needs <thread> and --to/], [["T", "--to", "t12", "a", "b"], /at most one note/], [["T", "--to", "hc:"], /needs --to/],
    [["NOPE", "--to", "t12"], /unknown thread: NOPE/], [["OLD", "--to", "t12"], /retired: OLD/],
    [["T", "--to", "t11"], /t11 is not a guarded Lead of alpha/], [["T", "--to", "t13"], /t13 is not a guarded Lead of alpha/],
    [["T", "--to", "t14"], /t14 is not live in hc/], [["T", "--to", "t15"], /t15 is not live in hc/], [["T", "--to", "t12", "--role", "worker"], /--role for handoff must be lead/],
  ]) await expect(d.loomr(["handoff", ...args])).rejects.toMatchObject({ exit: 2, message: expect.stringMatching(message) });
  const terms = d.box.terms;
  d.box.terms = null;
  await expect(d.loomr(["handoff", "T", "--to", "t12"])).rejects.toMatchObject({ exit: 2, message: expect.stringMatching(/^t12 may not be live, /) });
  d.box.terms = terms;
  expect([readEvents(d.file), d.of("send").length]).toEqual([before, sent]);
  expect(JSON.parse((await d.loomr(["handoff", "T", "--to", "hc:t12", "--json", "yours now"])).out)).toEqual({ ok: true, thread: "T", to: "t12", worker: "w" });
  expect(readEvents(d.file).slice(before.length)).toMatchObject([{ kind: "handoff", role: "orchestrator", thread: "T", repo: "alpha", terminal: "t12", body: "yours now" }]);
  expect(d.of("send").slice(sent)).toEqual([["send", "t12", expect.stringMatching(/<loomr> T handed off to you \(Job T\) · loomr show T$/)]]);
  expect((await d.loomr(["show", "T"])).out).toContain("[lead/handoff] me → lead@t12\n  yours now");
});

test("loomr lead close ends that one live Lead and no other terminal; a session that is no Lead, or is gone, is refused", async () => {
  const d = hcDesk();
  d.box.terms = [...TERMS, { address: "t12", agent: "claude-code", cwd: "/w/alpha", state: "live", status: "idle" }];
  for (const t of ["t10", "t12"]) setRole(d.file, t, true, { terminal: t, agent: "claude", repo: "alpha", pid: process.pid });
  for (const t of ["t11", "t77"]) await expect(d.loomr(["lead", "close", t])).rejects.toMatchObject({ exit: 1, message: t + " is not a live Lead in hc: nothing was closed" });
  for (const bad of [[], ["t10", "t12"]]) await expect(d.loomr(["lead", "close", ...bad])).rejects.toMatchObject({ exit: 2 });
  expect(d.of("kill")).toEqual([]);
  expect((await d.loomr(["lead", "close", "hc:t12"])).out).toBe("closed t12 (alpha)\n");
  expect([d.of("kill"), d.of("rm")]).toEqual([[["kill", "t12"]], [["rm", "t12"]]]);
  d.box.fail = "kill";
  await expect(d.loomr(["lead", "close", "t10", "--json"])).rejects.toMatchObject({ exit: 1, message: "hc could not stop t10: hc: no core" });
});

test("the skill is skills/lead, and it uses the new words only", () => {
  expect(existsSync(join(ROOT, "skills/orchestrator"))).toBe(false);
  const skill = readFileSync(join(ROOT, "skills/lead/SKILL.md"), "utf8");
  expect(skill).toMatch(/^---\nname: lead\n/);
  for (const n of ["lead", "loomr"]) expect(readFileSync(join(ROOT, "skills", n, "SKILL.md"), "utf8")).not.toMatch(/orchestrator|loomr orch\b/i);
});

const SRC = join(ROOT, "cli/main.js");
const STUB = `#!/bin/sh
{ echo "pid $$"; echo "ppid $PPID"; echo "cwd $(pwd -P)"; echo "argc $#"; } > "$OUT/who"
cp "$FEED_DIR"/orchestrators/* "$OUT/marker" 2>/dev/null
/bin/sh -c 'kill -PIPE $$; echo ignored > "$OUT/sigpipe"'
read -r line; echo "agent got $line"
exit 7
`;
function launch(cmd, agent, { env = {}, stub = STUB } = {}) {
  const dir = tmp(), out = tmp(), bin = tmp(), repo = realpathSync(tmp()), file = join(dir, "loomr.db");
  if (stub) { writeFileSync(join(bin, agent), stub); chmodSync(join(bin, agent), 0o755); }
  const p = Bun.spawn([...cmd, "lead", "--agent", agent, "--dir", repo, "--repo", "alpha"], { stdin: Buffer.from("hello\n"), stdout: "pipe", stderr: "pipe",
    env: { PATH: bin + ":/usr/bin:/bin", HOME: dir, FEED_FILE: file, FEED_DIR: dir, FEED_LIVE: "t42,t43", OUT: out, ...env } });
  const done = Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]).then(([code, stdout, stderr]) => ({ code, stdout, stderr }));
  const who = () => Object.fromEntries(readFileSync(join(out, "who"), "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)]));
  const marks = () => (existsSync(join(dir, "orchestrators")) ? readdirSync(join(dir, "orchestrators")) : []);
  return { pid: p.pid, done, who, marks, file, repo, out };
}

test("loomr lead becomes the agent: same pid, no loomr left above it, the marker written first and ending with it", async () => {
  const bin = join(tmp(), "loomr");
  expect(Bun.spawnSync(["bun", "build", "--compile", "--minify", "--bytecode", SRC, "--outfile", bin], { cwd: dirname(bin) }).exitCode).toBe(0);
  for (const [cmd, agent] of [[[process.execPath, SRC], "agy"], ...["agy", "claude", "codex", "pi"].map((a) => [[bin], a])]) {
    const l = launch(cmd, agent, { env: { HC_TERMINAL_ID: "t42" } });
    expect(await l.done).toEqual({ code: 7, stdout: "agent got hello\n", stderr: "" });
    expect(l.who()).toMatchObject({ pid: String(l.pid), ppid: String(process.pid), cwd: l.repo });
    expect(JSON.parse(readFileSync(join(l.out, "marker"), "utf8"))).toMatchObject({ terminal: "t42", agent, repo: "alpha", cwd: l.repo, pid: l.pid });
    expect(existsSync(join(l.out, "sigpipe"))).toBe(false);
    expect(l.marks()).toEqual(["t42"]);
    expect(isOrchestrator(l.file, "t42")).toBe(false);
    expect([[...guardedTerminals(l.file)], l.marks()]).toEqual([[], []]);
  }
  for (const agent of ["claude", "pi"]) {
    const own = launch([bin], agent);
    expect((await own.done).code).toBe(7);
    expect(own.who().pid).toBe(String(own.pid));
    expect(JSON.parse(readFileSync(join(own.out, "marker"), "utf8"))).toMatchObject({ terminal: null, agent, pid: own.pid });
    expect([[...guardedTerminals(own.file)], own.marks()]).toEqual([[], []]);
  }
  for (const [stub, why] of [[null, /not found on PATH/], ["#!/no/such/interpreter\n", /ENOENT/]]) {
    const l = launch([bin], "agy", { stub, env: { HC_TERMINAL_ID: "t42" } }), r = await l.done;
    expect([r.code, r.stdout, l.marks()]).toEqual([127, "", []]);
    expect(r.stderr).toMatch(/^feed: cannot start agy: /);
    expect(r.stderr).toMatch(why);
  }
}, 60000);

test("a marker with a pid holds while that process lives, over guard on and a rename; one without a pid never ends", async () => {
  const { file, loomr } = desk({ HC_TERMINAL_ID: "t10" }), p = Bun.spawn(["sleep", "60"]);
  setRole(file, "t10", true, { terminal: "t10", agent: "agy", repo: "alpha", pid: p.pid });
  setRole(file, "t11", true, { terminal: "t11", repo: "beta" });
  await loomr("guard", "on", "--session", "t10");
  await loomr("lead", "rename", "t10", "--name", "Atlas");
  expect(JSON.parse(readFileSync(markerOf(file, "t10"), "utf8"))).toMatchObject({ pid: p.pid, name: "Atlas" });
  expect([...guardedTerminals(file)].sort()).toEqual(["t10", "t11"]);
  p.kill(); await p.exited;
  expect([isOrchestrator(file, "t10"), isOrchestrator(file, "t11")]).toEqual([false, true]);
  expect([[...guardedTerminals(file)], customNames(file).size, existsSync(markerOf(file, "t10"))]).toEqual([["t11"], 0, false]);
});

test("agy and codex leads start disarmed for this session only: source and compiled binary print the same flags", async () => {
  const dir = tmp(), home = tmp(), bin = join(tmp(), "loomr");
  expect(Bun.spawnSync(["bun", "build", "--compile", "--minify", "--bytecode", SRC, "--outfile", bin], { cwd: dirname(bin) }).exitCode).toBe(0);
  const env = { PATH: process.env.PATH, HOME: home, FEED_FILE: join(dir, "loomr.db"), FEED_LIVE: "", HC_TERMINAL_ID: "t42" };
  const plans = (agent, extra = {}) => [[process.execPath, SRC], [bin]].map((cmd) => JSON.parse(Bun.spawnSync([...cmd, "lead", "--agent", agent, "--dir", dir, "--repo", "alpha", "--print-cmd"], { env: { ...env, ...extra } }).stdout.toString()));
  for (const { cmd, args } of plans("agy")) {
    expect([cmd, args[0], JSON.parse(args[1]), args[2]]).toEqual(["agy", "--settings", { permissions: { deny: ["write_file(*)"] } }, "-i"]);
    expect(args).toHaveLength(4);
  }
  const said = ({ args }) => Bun.TOML.parse(args[2]).developer_instructions;
  for (const plan of plans("codex")) {
    expect([plan.cmd, ...plan.args.slice(0, 2)]).toEqual(["codex", "--no-daemon", "-c"]);
    expect(said(plan)).toStartWith("You are the Loomr lead, guard on.");
    expect(said(plan)).toEndWith("This session is the Loomr lead for repo alpha.");
    expect(plan.args[3]).toContain("L0 brief");
    expect(plan.args).toHaveLength(4);
  }
  const codex = tmp();
  writeFileSync(join(codex, "config.toml"), 'developer_instructions = """\nSay "hi".\n"""\n');
  for (const plan of plans("codex", { CODEX_HOME: codex })) expect(said(plan)).toStartWith('Say "hi".\n\nYou are the Loomr lead');
  writeFileSync(join(codex, "config.toml"), "= broken");
  for (const plan of plans("codex", { CODEX_HOME: codex })) expect(said(plan)).toStartWith("You are the Loomr lead");
}, 60000);

test("loomr lead --resume continues a session: each CLI's own flags, the deny flags kept, no brief, prompt or new session id", async () => {
  const plan = async (env, ...args) => { const { dir, loomr } = desk(env); return JSON.parse((await loomr("lead", "--dir", dir, "--repo", "alpha", "--print-cmd", ...args)).out); };
  const deny = ["--settings", JSON.stringify({ permissions: { deny: ["write_file(*)"] } })], no = ["--disallowedTools", "Edit,Write,NotebookEdit"];
  const role = expect.stringMatching(/^You are the Loomr lead.*repo alpha\.$/s), hc = { HC_TERMINAL_ID: "t42" };
  expect((await plan({}, "--agent", "agy", "--resume")).args).toEqual([...deny, "--continue"]);
  expect((await plan({}, "--resume", "abc-1", "--agent", "agy")).args).toEqual([...deny, "--resume", "abc-1"]);
  expect((await plan({}, "--agent", "claude", "--resume")).args).toEqual([...no, "--continue", "--append-system-prompt", role]);
  expect((await plan(hc, "--agent", "claude", "--resume=abc-1")).args).toEqual([...no, "--resume", "abc-1", "--append-system-prompt", role]);
  expect((await plan({}, "--agent", "pi", "--resume")).args).toEqual(["--exclude-tools", "edit,write", "--continue", "--append-system-prompt", role]);
  expect((await plan({}, "--agent", "pi", "--resume", "abc-1")).args).toEqual(["--exclude-tools", "edit,write", "--session", "abc-1", "--append-system-prompt", role]);
  for (const [args, head] of [[["--resume"], ["resume", "--last"]], [["--resume", "abc-1"], ["resume", "abc-1"]]]) {
    const p = await plan({}, "--agent", "codex", "--model", "gpt-5", ...args);
    expect(p.args.slice(0, 4)).toEqual([...head, "--no-daemon", "-c"]);
    expect(p.args.slice(5)).toEqual(["-m", "gpt-5"]);
  }
  expect((await plan(hc, "--agent", "agy", "--resume", "abc-1")).guard).toEqual({ session: "t42", terminal: "t42", resumed: "abc-1" });
  expect((await plan({}, "--agent", "claude", "--resume", "abc-1")).guard).toEqual({ session: "abc-1", terminal: null });
  expect((await plan({}, "--agent", "claude", "--resume")).guard).toBe(null);
  await expect(plan({}, "--resume=")).rejects.toMatchObject({ exit: 2 });
});

test("a resumed lead is guarded at once, by its terminal and by its session id, and both markers end with it", async () => {
  for (const [env, keys] of [[{ HC_TERMINAL_ID: "t10" }, ["t10", "abc-1"]], [{}, ["abc-1"]]]) {
    const { dir, file, loomr } = desk(env), seen = [];
    const plan = JSON.parse((await loomr("lead", "--dir", dir, "--repo", "alpha", "--agent", "claude", "--resume", "abc-1", "--print-cmd")).out);
    expect(await startOrch(plan, { file, env, spawn: async () => { seen.push(...keys.map((k) => isOrchestrator(file, k))); return 0; } })).toBe(0);
    expect(seen).toEqual(keys.map(() => true));
    expect(keys.map((k) => isOrchestrator(file, k))).toEqual(keys.map(() => false));
  }
});

test("the lead skill lists one command per line: none is glued to the end of another", () => {
  const skill = readFileSync(new URL("../skills/lead/SKILL.md", import.meta.url), "utf8");
  const block = skill.split("## Commands\n")[1].split("```")[1];
  expect(block).toContain("\nloomr brief;");
  expect(block).not.toMatch(/[a-z0-9]loomr /);
});
