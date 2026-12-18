import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chatHub, AGENTS, spawnAgent, ROLE } from "../cli/chat.js";

const FAKE = join(import.meta.dir, "fake-agent.js");
const hubs = [];
afterAll(async () => { for (const h of hubs) await h.close(); });

// A hub whose agent is the fake claude: argv is recorded, then run as "bun fake-agent.js <args>".
// The fake answers by the turn's whole text ("crash", "slow", "two"), so by default the brief is empty and adds no <context>.
const BRIEF = async (repo) => "L0 brief · " + repo;
function setup(dir = mkdtempSync(join(tmpdir(), "chat-")), brief = async () => "") {
  const log = join(dir, "stdin.log");
  const argvs = [];
  const hub = chatHub({
    dir: join(dir, "chat"),
    env: { ...process.env, FAKE_LOG: log },
    cwdOf: () => dir,
    brief,
    spawn: (argv, opts) => { argvs.push(argv); return spawnAgent(["bun", FAKE, ...argv.slice(1)], opts); },
  });
  hubs.push(hub);
  const seen = [];
  hub.subscribe("alpha", (m) => seen.push(m));
  const stdin = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).message.content) : []);
  return { dir, hub, argvs, seen, stdin };
}

const until = async (cond, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(20)) if (cond()) return;
  throw new Error("timed out waiting for " + cond);
};

const sysOf = (argv) => argv[argv.indexOf("--append-system-prompt") + 1];

test("a human turn streams back token by token, lands once in chat/<repo>.jsonl, and the session id survives a restart via --resume", async () => {
  const { dir, hub, argvs, seen, stdin } = setup();
  await hub.send("alpha", "hello");
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(argvs[0]).toEqual(AGENTS.claude.argv(null, ROLE("alpha")));
  expect(argvs[0]).toContain("--include-partial-messages");
  expect(sysOf(argvs[0])).toContain("You do not edit repo code");
  expect(argvs[0]).not.toContain("--resume");
  const deltas = seen.filter((m) => m.type === "delta").map((m) => m.text);
  expect(deltas).toEqual([..."echo: hello"]);
  expect(seen.map((m) => m.type)).toEqual(["human", ...deltas.map(() => "delta"), "assistant"]);
  expect(seen.at(-1).text).toBe("echo: hello");
  expect(stdin()).toEqual(["hello"]);
  const h = hub.history("alpha");
  expect(h.messages.map((m) => [m.role, m.text])).toEqual([["human", "hello"], ["assistant", "echo: hello"]]);
  expect(h.session_id).toBe("sid-1");
  expect(JSON.parse(readFileSync(join(dir, "chat", "alpha.meta.json"), "utf8"))).toEqual({ agent: "claude", session_id: "sid-1" });
  await hub.close();

  const again = setup(dir);
  await again.hub.send("alpha", "back");
  await until(() => again.seen.some((m) => m.type === "assistant"));
  expect(again.argvs[0].slice(-2)).toEqual(["--resume", "sid-1"]);
  expect(sysOf(again.argvs[0])).toBe(sysOf(argvs[0]));
  expect(again.stdin()).toEqual(["hello", "back"]);
  expect(again.hub.history("alpha").messages.map((m) => m.text)).toEqual(["hello", "echo: hello", "back", "echo: back"]);
});

test("ipc and watched evidence reach the orchestrator's stdin but never the 1v1 history or stream", async () => {
  const { hub, seen, stdin } = setup();
  await hub.ipc("alpha", "<hc from=t9>secret ipc</hc>");
  await until(() => stdin().includes("<hc from=t9>secret ipc</hc>"));
  hub.watch([{ kind: "evidence", repo: "alpha", thread: "OLD" }]);
  hub.watch([{ kind: "evidence", repo: "alpha", thread: "OLD" }, { kind: "evidence", repo: "alpha", thread: "T1", author: "w", terminal: "t2", evidence: { cmd: "bun test", exit: 0, head: "abc1234", summary: "green" } }, { kind: "evidence", repo: "beta", thread: "T2" }]);
  await until(() => stdin().some((s) => s.startsWith("[loomr evidence] T1")));
  await Bun.sleep(100);
  expect(stdin().some((s) => s.includes("OLD") || s.includes("T2"))).toBe(false);
  expect(stdin().find((s) => s.startsWith("[loomr evidence] T1"))).toContain("green · $ bun test · exit 0 · @abc1234");
  expect(hub.history("alpha").messages).toEqual([]);
  expect(seen).toEqual([]);
  await hub.send("alpha", "hi");
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(hub.history("alpha").messages.map((m) => m.text)).toEqual(["hi", "echo: hi"]);
});

test("reset clears the view, drops the session id and wakes the next session with the brief; agent switch is kept", async () => {
  const { hub, argvs, seen, stdin } = setup(undefined, BRIEF);
  await hub.send("alpha", "one");
  await until(() => seen.some((m) => m.type === "assistant"));
  await hub.reset("alpha", "agy");
  expect(seen.at(-1)).toEqual({ type: "reset" });
  expect(hub.history("alpha")).toMatchObject({ agent: "agy", session_id: null, messages: [] });
  await hub.reset("alpha", "claude");
  await hub.send("alpha", "two");
  await until(() => seen.filter((m) => m.type === "assistant").length === 2);
  expect(argvs).toHaveLength(2);
  expect(argvs[1]).not.toContain("--resume");
  const ctx = (t) => "<context>\nL0 brief · alpha\n</context>\n\n" + t;
  expect(stdin()).toEqual([ctx("one"), ctx("two")]);
  expect(hub.history("alpha").messages.map((m) => m.text)).toEqual(["two", "echo: " + ctx("two")]);
  await expect(hub.reset("alpha", "gpt")).rejects.toThrow("agent must be");
  expect(() => hub.history("../etc")).toThrow("bad repo");
});

test("agy adapter reads its own stream-json and resumes by conversation id", () => {
  const a = AGENTS.agy;
  expect(a.argv("c1")).toEqual(["agy", "--input-format", "stream-json", "--output-format", "stream-json", "--dangerously-skip-permissions", "--resume", "c1", "-p="]);
  expect(a.input("hi")).toEqual({ event: "user", message: { content: "hi" } });
  expect(a.read({ event: "init", conversation_id: "c1" })).toEqual({ session: "c1", delta: null, done: null });
  expect(a.read({ event: "step_update", step_update: { conversation_id: "c1", step_type: "agent_response", text_delta: "po" } }).delta).toBe("po");
  expect(a.read({ event: "step_update", step_update: { conversation_id: "c1", step_type: "user_input" } }).delta).toBeNull();
  expect(a.read({ event: "result", result: { conversation_id: "c1", status: "SUCCESS", response: "pong" } }).done).toEqual({ text: "pong", error: null });
  expect(a.read({ event: "result", result: { status: "ERROR", error: "boom" } }).done.error).toBe("boom");
  expect(AGENTS.claude.read({ type: "result", is_error: true, result: "bad" }).done.error).toBe("bad");
  expect(AGENTS.claude.read({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "po" } } }).delta).toBe("po");
  expect(AGENTS.claude.read({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } } }).delta).toBeNull();
  expect(AGENTS.claude.read({ type: "assistant", message: { content: [{ type: "text", text: "pong" }] } }).delta).toBeNull();
});

test("agy has no system prompt flag, so role and brief prefix its first turn as <context>", async () => {
  const { hub, argvs, stdin } = setup(undefined, BRIEF);
  await hub.reset("alpha", "agy");
  await hub.send("alpha", "hi");
  await until(() => stdin().length === 1);
  expect(argvs[0]).not.toContain("--append-system-prompt");
  expect(stdin()[0]).toBe("<context>\n" + ROLE("alpha") + "\n\nL0 brief · alpha\n</context>\n\nhi");
});

test("an agent that dies mid-turn sends error with its stderr tail, never leaves the view thinking, and the next send respawns", async () => {
  const { hub, argvs, seen } = setup();
  await hub.send("alpha", "crash");
  await until(() => seen.some((m) => m.type === "error"));
  expect(seen.find((m) => m.type === "error").text).toBe("claude exited 3 · boom: model unavailable");
  expect(hub.history("alpha")).toMatchObject({ running: false, busy: false });
  await hub.send("alpha", "again");
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(argvs).toHaveLength(2);
  expect(hub.history("alpha").messages.map((m) => m.text)).toEqual(["crash", "again", "echo: again"]);
});

test("a spawn that throws rejects send and streams error instead of a stuck thinking bubble", async () => {
  const seen = [];
  const hub = chatHub({ dir: join(mkdtempSync(join(tmpdir(), "chat-")), "chat"), spawn: () => { throw new Error("claude: not found"); } });
  hubs.push(hub);
  hub.subscribe("alpha", (m) => seen.push(m));
  await expect(hub.send("alpha", "hi")).rejects.toThrow("not found");
  expect(seen.map((m) => [m.type, m.text])).toEqual([["human", "hi"], ["error", "claude: not found"]]);
});

test("history reports a human turn in flight with its partial text, so a reconnecting page resumes the draft", async () => {
  const { hub, seen } = setup();
  await hub.send("alpha", "slow");
  await until(() => seen.some((m) => m.type === "delta"));
  expect(hub.history("alpha")).toMatchObject({ busy: true, draft: "e" });
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(hub.history("alpha")).toMatchObject({ busy: false, draft: "" });
});

test("assistant messages within one turn stream apart by a blank line, and history keeps result's text once", async () => {
  const { hub, seen } = setup();
  await hub.send("alpha", "two");
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(seen.filter((m) => m.type === "delta").map((m) => m.text).join("")).toBe("echo: two\n\necho: two");
  expect(hub.history("alpha").messages.map((m) => m.text)).toEqual(["two", "echo: two"]);
});

test("prefix cache: a resume with a changed brief keeps --append-system-prompt byte-identical; the brief rides once in the first turn's <context>", async () => {
  let n = 0;
  const brief = async (repo) => `L0 brief · ${repo} · IDLE 1: T${++n}(${n * 3}m)`;
  const first = setup(undefined, brief);
  await first.hub.send("alpha", "one");
  await until(() => first.seen.some((m) => m.type === "assistant"));
  await first.hub.send("alpha", "two");
  await until(() => first.seen.filter((m) => m.type === "assistant").length === 2);
  await first.hub.close();
  const again = setup(first.dir, brief);
  await again.hub.send("alpha", "three");
  await until(() => again.seen.some((m) => m.type === "assistant"));
  const [a, b] = [sysOf(first.argvs[0]), sysOf(again.argvs[0])];
  expect(again.argvs[0].slice(-2)).toEqual(["--resume", "sid-1"]);
  expect(a).toBe(ROLE("alpha"));
  expect(b).toBe(a);
  for (const sys of [a, b]) expect(sys).not.toContain("L0 brief ·");
  expect(again.stdin()).toEqual([
    "<context>\nL0 brief · alpha · IDLE 1: T1(3m)\n</context>\n\none",
    "two",
    "<context>\nL0 brief · alpha · IDLE 1: T2(6m)\n</context>\n\nthree",
  ]);
});

test("an empty brief adds no <context> block for claude", async () => {
  const { hub, seen, stdin, argvs } = setup(undefined, async () => "");
  await hub.send("alpha", "hi");
  await until(() => seen.some((m) => m.type === "assistant"));
  expect(sysOf(argvs[0])).toBe(ROLE("alpha"));
  expect(stdin()).toEqual(["hi"]);
});

test("ROLE puts the static protocol before the repo name, so repos share the longest prefix", () => {
  const [a, b] = [ROLE("alpha"), ROLE("beta")];
  const shared = [...a].findIndex((c, i) => c !== b[i]);
  expect(a.slice(0, shared)).toContain("the lead skill is the protocol");
  expect(a).toEndWith("This session is the Loomr lead for repo alpha.");
});
