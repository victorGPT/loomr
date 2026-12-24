import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";
import { reapExecs, superviseExec } from "../cli/commands.js";
import { tryLock } from "../cli/db.js";
import { clipBytes, jobFiles, lastLines, machine, readMeta, tableOf, vitals, watchJob, writeMeta, LINE_BYTES } from "../cli/exec.js";
import { makeEvent, readEvents, readThread } from "../cli/ledger.js";
import { writeServePid } from "../cli/notify-queue.js";
import { serve } from "../cli/serve.js";
import { execTerminal, heartbeat, SILENT_MS } from "../core/view.js";
import { commitsDuring, queued, seed } from "./store-fixture.js";

setDefaultTimeout(180_000);
const T = "J", LONG_AGO = "Mon Jan 5 00:00:00 2026", worlds = [], procs = () => machine.table(60_000);
const noTerminals = async (cmd) => ({ code: 0, stdout: cmd.includes("ls") ? JSON.stringify({ terminals: [], blocks: [] }) : "", stderr: "" });
async function until(look, ms = 60_000) {
  for (const end = performance.now() + ms; ; await Bun.sleep(20)) {
    const got = await look();
    if (got) return got;
    if (performance.now() > end) throw new Error("never came: " + look);
  }
}

function world({ exec = noTerminals, env: more = {} } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "exec-"))), file = join(dir, "loomr.db"), servers = [];
  const env = { ...process.env, FEED_FILE: file, FEED_AUTHOR: "orch", FEED_TERMINAL: "t1", ...more };
  const w = {
    dir, file, env,
    at: (name) => join(dir, name),
    fake(name, does) {
      mkdirSync(w.at("bin"));
      writeFileSync(w.at("bin/" + name), "#!/bin/sh\n" + does + "\n", { mode: 0o755 });
      return { ...env, PATH: w.at("bin") + ":" + process.env.PATH };
    },
    async feed(args, deps = {}) {
      try { return { err: "", ...(await run(args, { env, exec, cwd: dir, ...deps })) }; } catch (e) { return { code: e.exit ?? 2, out: "", err: e.message }; }
    },
    post: (cmd, flags = [], deps) => w.feed(["post", "--repo", "app", "--title", "A job", "--thread", T, "--exec", cmd, ...flags], deps),
    order() {
      const by = { thread: T, repo: "app", author: "orch", terminal: "t1", role: "orchestrator" };
      seed(file, makeEvent({ ...by, kind: "intent", title: "A job" }), makeEvent({ ...by, kind: "dispatch", body: "sleep 300", assignee: { worker: "exec", terminal: execTerminal(T) } }));
    },
    plant(meta) {
      w.order();
      writeMeta(file, { thread: T, started_ms: Date.now() - 60_000, last_line: "epoch 3", last_output_ms: Date.now() - 1000, log_path: jobFiles(file, T).log, url: null, ttl_s: null, state: "running", child: null, ...meta });
    },
    events: () => readEvents(file).filter((e) => e.thread === T),
    ends: () => w.events().filter((e) => e.idempotency_key?.startsWith("exec-done:")),
    ended: () => until(() => w.ends()[0]),
    meta: () => readMeta(file, T),
    group: async (pgid) => [...(await procs())].filter(([, p]) => p.pgid === pgid).map(([pid]) => pid),
    pidIn: (name) => until(() => existsSync(w.at(name)) && Number(readFileSync(w.at(name), "utf8"))),
    serve() {
      const server = serve({ port: 0, env, exec, chat: { watch() {}, close: async () => {} }, nudgeEveryMs: 0, outlineFlushMs: 0, observeMs: 0, updateMs: 0, stateTickMs: 50 });
      servers.push(server);
      return Object.assign(server, { state: async () => (await (await fetch(server.url + "api/state")).json()).threads.find((t) => t.thread === T) });
    },
    async close() {
      for (const s of servers) await s.stop(true);
      const meta = w.meta();
      if (meta && ["alive", "orphaned"].includes(vitals(meta, await procs()))) machine.signal(-meta.pgid, "SIGKILL");
    },
  };
  worlds.push(w);
  return w;
}
afterEach(async () => { for (const w of worlds.splice(0)) await w.close(); });

const TREE = [
  "sh -c 'trap \"\" TERM; echo $$ > stubborn; while :; do sleep 0.1; done' &",
  "sh -c 'sleep 300 & echo $! > grandchild; echo $$ > child; wait' &",
  "echo the tree is up",
  "wait",
].join("\n");
async function tree(w) {
  expect((await w.post(TREE)).code).toBe(0);
  const named = await Promise.all(["stubborn", "child", "grandchild"].map(w.pidIn)), meta = await until(() => w.meta()?.child?.start_token && w.meta());
  const pids = [...named, meta.pid, meta.child.pid], table = await procs();
  expect(pids.map((pid) => table.get(pid)?.pgid)).toEqual(pids.map(() => meta.pid));
  return { meta, pids };
}

test("post --exec refuses an order it cannot run: exit 2, no event, no job directory", async () => {
  const w = world();
  writeFileSync(w.at("plain"), "");
  const bad = [
    [["--exec", ""], "--exec needs a command"], [["--exec", "  \n"], "--exec needs a command"], [["--exec"], "--exec needs a value"],
    [["--exec", "true", "--cwd", "missing"], "--cwd is not a directory: " + w.at("missing")], [["--exec", "true", "--cwd", "plain"], "--cwd is not a directory: " + w.at("plain")],
    ...["0", "-5", "1.5", "soon", "9999999999"].map((ttl) => [["--exec", "true", "--ttl=" + ttl], "--ttl must be a whole number of seconds"]),
    [["--exec", "true", "--url", "javascript:alert(1)"], "--url must be an http(s) link"],
    [["--exec", "true", "--launch"], "drop --launch"], [["--exec", "true", "--cmd", "true"], "drop --cmd"], [["--exec", "true", "--accept", "x"], "drop --accept"],
    [["--cwd", "."], "--cwd goes with --exec"], [["--ttl", "5"], "--ttl goes with --exec"], [["--url", "https://a.b"], "--url goes with --exec"],
    [["--exec", "true", "--thread", "../escape"], "an exec job names its files after its thread"], [["--exec", "true", "--needs", "ghost"], "unknown thread: ghost"],
  ];
  for (const [flags, said] of bad) {
    const r = await w.feed(["post", "--repo", "app", "--title", "A job", ...flags]);
    expect([flags, r.code, r.err.includes(said) || r.err]).toEqual([flags, 2, true]);
  }
  expect([readEvents(w.file), existsSync(w.at("exec"))]).toEqual([[], false]);
});

test("exit 0 posts one evidence with the last output line and the link, and tells the Lead once", async () => {
  const w = world();
  mkdirSync(w.at("work"));
  writeServePid(w.file);
  const r = await w.post("env > seen; pwd; echo 'score 0.93'; echo", ["--cwd", "work", "--url", "https://example.com/run/7"], { env: { ...w.env, HC_TERMINAL_ID: "t1", REX_BLOCK: "b1", LOOMR_OUTBOX: "/x", KEPT: "yes" } });
  expect([r.code, r.err]).toEqual([0, ""]);
  const end = await w.ended(), meta = w.meta();
  expect(r.out).toContain("exec pid " + meta.pid + " · log: " + meta.log_path + " · stop: loomr stop " + T);
  expect(w.events().map((e) => [e.role, e.kind, e.author, e.terminal])).toEqual([["orchestrator", "intent", "orch", "t1"], ["orchestrator", "dispatch", "orch", "t1"], ["worker", "evidence", "exec", "exec:J"]]);
  expect(w.events()[1]).toMatchObject({ body: "env > seen; pwd; echo 'score 0.93'; echo", assignee: { worker: "exec", terminal: "exec:J" } });
  expect(end).toMatchObject({ idempotency_key: "exec-done:J:" + meta.start_token, evidence: { cmd: "env > seen; pwd; echo 'score 0.93'; echo", exit: 0, head: null, summary: "score 0.93", url: "https://example.com/run/7" } });
  expect(end.body).toContain("log: " + meta.log_path);
  expect(meta).toMatchObject({ thread: T, pgid: meta.pid, state: "exited", exit: 0, last_line: "score 0.93", url: "https://example.com/run/7", ttl_s: null, log_path: w.at("exec/J.log") });
  expect(readFileSync(meta.log_path, "utf8")).toBe(w.at("work") + "\nscore 0.93\n\n");
  const env = readFileSync(w.at("work/seen"), "utf8");
  expect([env.includes("KEPT=yes"), /^(?:FEED_|HC_|REX_BLOCK|LOOMR_OUTBOX)/m.test(env)]).toEqual([true, false]);
  await until(async () => !(await w.group(meta.pid)).length);
  expect(queued(w.file)).toMatchObject([{ to: "t1", runtime: "hc", thread: T, repo: "app", role: "lead", kind: "evidence", summary: "score 0.93", msg: "<loomr> J evidence ready (score 0.93) · loomr show J" }]);
});

test("slot I3: the evidence of an exec job names no head, so verify refuses it and records nothing", async () => {
  const w = world();
  writeServePid(w.file);
  await w.post("echo READY");
  expect((await w.ended()).evidence).toMatchObject({ exit: 0, head: null, summary: "READY" });
  const r = await w.feed(["verify", "--thread", T, "--retire", "--", "true"]);
  expect([r.code, r.err]).toEqual([2, "thread J has no evidence head to verify"]);
  expect([w.events().some((e) => e.kind === "verify"), readThread(w.file, T).verified, readThread(w.file, T).retired]).toEqual([false, false, null]);
});

test("a non-zero exit and a signal each post one blocked card with the last 10 lines", async () => {
  const [w, killed] = [world(), world()];
  writeServePid(w.file);
  await Promise.all([w.post("for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo line $i; done; exit 3"), killed.post("echo started; kill -9 $$")]);
  const end = await w.ended(), [why, ...tail] = end.body.split("\n");
  expect(end).toMatchObject({ kind: "blocked", role: "worker", blocked_kind: "needs_input", evidence: null, idempotency_key: "exec-done:J:" + w.meta().start_token });
  expect(why).toMatch(/^exec failed: exit 3 after \d+s$/);
  expect(tail).toEqual([...Array.from({ length: 10 }, (_, i) => "line " + (i + 3)), "log: " + w.meta().log_path]);
  expect(queued(w.file)).toMatchObject([{ to: "t1", kind: "blocked", text: "BLOCKED:needs_input (" + why + ")" }]);
  expect((await killed.ended()).body).toMatch(/^exec failed: exit 137 after \d+s\nstarted\nlog: /);
});

test("with no serve to deliver it, the job tells the Lead itself", async () => {
  const w = world();
  await w.post("echo ready", [], { env: w.fake("hc", "echo \"$*\" >> '" + w.at("hc.log") + "'\n[ \"$1\" = ls ] && echo '{\"terminals\":[{\"address\":\"t1\",\"state\":\"live\",\"status\":\"idle\"}]}'\nexit 0") });
  const sent = await until(() => existsSync(w.at("hc.log")) && readFileSync(w.at("hc.log"), "utf8").split("\n").filter((l) => l.startsWith("send ")).join("\n"));
  await until(async () => !(await w.group(w.meta().pid)).length);
  expect([sent.includes("<loomr> J evidence ready (ready) · loomr show J"), readFileSync(w.at("hc.log"), "utf8").match(/^send /gm).length, queued(w.file)]).toEqual([true, 1, []]);
});

test("I2: stop, withdraw, retire and the web Stop each end the whole group, a grandchild and one that ignores SIGTERM included", async () => {
  const ways = [
    ["stop", (w) => w.feed(["stop", T]), "orchestrator"],
    ["withdraw", (w) => w.feed(["withdraw", T, "not needed"]), "orchestrator"],
    ["retire", (w) => w.feed(["retire", T]), "orchestrator"],
    ["web", async (w) => { const r = await fetch(w.serve().url + "api/exec/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ thread: T }) }); return { code: r.status - 200, out: await r.text(), err: "" }; }, "human"],
  ];
  await Promise.all(ways.map(async ([name, end, role]) => {
    const w = world(), { meta, pids } = await tree(w), r = await end(w);
    expect([name, r.code, r.err]).toEqual([name, 0, ""]);
    const [event] = w.ends(), table = await procs();
    expect([name, event.kind, event.role, event.body.startsWith("exec stopped by orch · after ") || event.body, event.idempotency_key]).toEqual([name, "progress", role, true, "exec-done:J:" + meta.start_token]);
    expect([name, pids.filter((pid) => table.has(pid)), await w.group(meta.pid), w.meta().state]).toEqual([name, [], [], "stopped"]);
    expect([name, (await w.feed(["stop", T])).out.startsWith("dup " + event.id), w.ends().length]).toEqual([name, true, 1]);
  }));
});

test("I2: the ttl ends the whole group too, and a stop after it finds the job ended", async () => {
  const w = world();
  await w.post(TREE, ["--ttl", "2"]);
  const event = await w.ended(), meta = w.meta();
  await until(async () => !(await w.group(meta.pid)).length);
  expect([event.kind, event.role, event.body.split("\n")[0], event.idempotency_key, meta.state]).toEqual(["blocked", "worker", "exec stopped at its ttl of 2s", "exec-done:J:" + meta.start_token, "expired"]);
  expect([(await w.feed(["stop", T])).out.startsWith("dup " + event.id), w.ends().length]).toEqual([true, 1]);
});

test("I2: a supervisor that can no longer see its group ends all of it as its last act", async () => {
  const w = world(), once = "mkdir '" + w.at("asked") + "' 2>/dev/null || exit 1\nPATH='" + process.env.PATH + "'\nexec ps \"$@\"";
  await w.post("sh -c 'trap \"\" TERM; echo $$ > stubborn; while :; do sleep 0.1; done' & while [ ! -s stubborn ]; do sleep 0.05; done; echo finished", [], { env: w.fake("ps", once) });
  expect((await w.ended()).evidence.summary).toBe("finished");
  await until(async () => !(await w.group(w.meta().pid)).length);
  expect((await procs()).has(await w.pidIn("stubborn"))).toBe(false);
});

test("I3: a pid that now belongs to another process is never signalled, by stop or by the reaper", async () => {
  const other = Bun.spawn(["sleep", "300"], { detached: true, cwd: tmpdir() }), sent = [], sys = { ...machine, signal: (...to) => { sent.push(to); return machine.signal(...to); } };
  try {
    const born = (await until(async () => (await procs()).get(other.pid))).born, reused = { pid: other.pid, pgid: other.pid, start_token: LONG_AGO };
    await Promise.all([null, { pid: other.pid, start_token: LONG_AGO }, { pid: other.pid, start_token: null }].map(async (child) => {
      const meta = { ...reused, child }, [a, b] = [world(), world()];
      a.plant(meta); b.plant(meta);
      const r = await a.feed(["stop", T], { sys }), { ended, faults } = await reapExecs({ file: b.file, env: b.env, sys });
      expect([r.code, a.meta().state, a.ends().map((e) => [e.kind, e.body])]).toEqual([0, "reaped", [["progress", "exec stopped by orch · it was gone already, nothing was signalled · epoch 3"]]]);
      expect([faults, b.meta().state, ended.map((e) => [e.id, e.kind])]).toEqual([[], "lost", b.ends().map((e) => [e.id, "blocked"])]);
      expect(b.ends()[0].body).toMatch(/^exec lost after \d+m: its supervisor, pid \d+, ended without a report\nlog: /);
    }));
    expect([sent, other.exitCode, (await procs()).get(other.pid).born]).toEqual([[], null, born]);
  } finally { other.kill("SIGKILL"); }
});

test("I1: the job's lock decides who writes its ending: the supervisor and the reaper leave it to the holder, a stop waits its turn", async () => {
  const w = world();
  await w.post("while [ ! -e go ]; do sleep 0.05; done; echo finished");
  const { pid } = w.meta(), unlock = tryLock(w.file, "exec:" + T);
  writeFileSync(w.at("go"), "");
  await until(async () => !(await w.group(pid)).length);
  let answered = false;
  const reap = await reapExecs({ file: w.file, env: w.env }), stop = w.feed(["stop", T]).then((r) => { answered = true; return r; });
  await Bun.sleep(300);
  expect([w.meta().state, reap, answered, w.ends()]).toEqual(["exited", { ended: [], faults: [] }, false, []]);
  unlock();
  expect([(await stop).code, w.ends().map((e) => [e.kind, e.author, e.evidence.summary])]).toEqual([0, [["evidence", "exec", "finished"]]]);
});

test("I1: a supervisor that still waits for ps holds up no stop, and runs nothing once ps answers", async () => {
  const w = world(), asked = [], sys = { ...machine, shrug() {}, start() { throw new Error("started"); }, table: () => new Promise((tell) => { asked.push(tell); }) };
  w.order();
  const late = superviseExec({ file: w.file, thread: T, cwd: w.dir, env: w.env, exec: noTerminals, sys }).catch((e) => e.message);
  await until(() => asked.length);
  const stop = await Promise.race([w.feed(["stop", T]), Bun.sleep(30_000).then(() => ({ code: "held up" }))]);
  expect([stop.code, w.ends().map((e) => e.body)]).toEqual([0, ["exec stopped by orch · it had not started"]]);
  asked[0](await procs());
  expect([await late, w.meta()]).toEqual(["J ended already (" + w.ends()[0].id + ")", null]);
});

test("a ps that hangs holds up neither the last line nor the exit", async () => {
  const w = world(), { log } = jobFiles(w.file, T), meta = { thread: T, pid: 2 ** 30, pgid: 2 ** 30, start_token: LONG_AGO, started_ms: Date.now(), last_line: null, log_path: log, ttl_s: null, state: "running" };
  writeMeta(w.file, meta);
  const watch = watchJob(meta, { file: w.file, cmd: "echo up; for i in $(seq 1800); do [ -e go ] && exit 4; sleep 0.05; done", cwd: w.dir, env: process.env, sys: { ...machine, table: () => new Promise(() => {}) } });
  await until(() => w.meta().last_line === "up");
  writeFileSync(w.at("go"), "");
  await watch;
  expect(w.meta()).toMatchObject({ state: "exited", exit: 4, last_line: "up", child: { start_token: null } });
});

test("a ps that does not answer decides nothing: no signal, no event, the job still counts as live", async () => {
  const w = world(), sent = [], sys = { ...machine, table: async () => null, signal: (...to) => sent.push(to) };
  w.plant({ pid: process.pid, pgid: process.pid, start_token: LONG_AGO });
  const stop = await w.feed(["stop", T], { sys }), reap = await reapExecs({ file: w.file, env: w.env, sys });
  expect([stop.code, stop.err.startsWith("nothing was signalled: ps did not answer"), reap]).toEqual([1, true, { ended: [], faults: ["ps did not answer: exec jobs are unwatched"] }]);
  expect([sent, w.ends(), (await w.feed(["ls"], { sys })).out.includes("LIVE:exec:J")]).toEqual([[], [], true]);
});

test("I4: 10,000 lines of output commit nothing to the feed, while the page shows the newest non-empty line and when it came", async () => {
  const w = world(), server = w.serve();
  await w.post("while [ ! -e go ]; do sleep 0.05; done; i=0; while [ $i -lt 10000 ]; do i=$((i+1)); echo \"line $i\"; done; echo; echo '   '; sleep 300", ["--url", "https://example.com/live"]);
  await until(() => w.meta()?.child?.start_token);
  const quiet = await until(server.state);
  expect(quiet).toMatchObject({ terminal: "exec:J", exec: { started_ms: w.meta().started_ms, url: "https://example.com/live" } });
  expect(quiet.exec.last_line).toBeUndefined();
  const from = Date.now(), { out: row, committed } = await commitsDuring(w.file, async () => {
    writeFileSync(w.at("go"), "");
    await until(() => existsSync(w.meta().log_path) && readFileSync(w.meta().log_path, "utf8").endsWith("line 10000\n\n   \n"));
    const got = await until(async () => { const t = await server.state(); return t.exec?.last_line === "line 10000" && t; });
    await Bun.sleep(2200);
    return got;
  });
  expect([committed, w.events().map((e) => e.kind)]).toEqual([false, ["intent", "dispatch"]]);
  expect(readFileSync(w.meta().log_path, "utf8").match(/^line \d+$/gm)).toHaveLength(10_000);
  expect([row.exec.last_output_ms >= from, row.exec.last_output_ms <= Date.now()]).toEqual([true, true]);
  const live = await (await fetch(server.url + "api/terminals")).json();
  expect(live.live).toEqual({ "exec:J": "working" });
  await w.feed(["stop", T]);
  const after = await until(async () => { const t = await server.state(); return !t.exec && t; });
  expect([after.latest.summary.includes("line 10000"), (await (await fetch(server.url + "api/terminals")).json()).live, w.events().length]).toEqual([true, {}, 3]);
});

test("I5: a job outlives serve, shows again after the restart and still wakes the Lead", async () => {
  const w = world(), first = w.serve();
  await w.post("echo working; while [ ! -e go ]; do sleep 0.05; done; echo finished");
  await until(async () => (await first.state()).exec?.last_line === "working");
  const { pid } = w.meta();
  await first.stop(true);
  expect(vitals(w.meta(), await procs())).toBe("alive");
  const second = w.serve(), row = await second.state();
  expect([row.exec.last_line, row.exec.started_ms, w.meta().pid]).toEqual(["working", w.meta().started_ms, pid]);
  writeFileSync(w.at("go"), "");
  expect(await w.ended()).toMatchObject({ kind: "evidence", evidence: { summary: "finished" } });
  expect([(await (await fetch(second.url + "api/health")).json()).ok, w.ends().length]).toEqual([true, 1]);
});

test("S5: a killed supervisor leaves one blocked card and no process behind, however often serve looks", async () => {
  const w = world();
  writeServePid(w.file);
  const { meta, pids } = await tree(w);
  process.kill(meta.pid, "SIGKILL");
  await until(async () => !(await procs()).has(meta.pid));
  const over = new Set(), first = await reapExecs({ file: w.file, env: w.env, over }), again = await Promise.all([reapExecs({ file: w.file, env: w.env, over }), reapExecs({ file: w.file, env: w.env })]);
  expect([first.faults, first.ended.map((e) => e.id), again]).toEqual([[], w.ends().map((e) => e.id), [{ ended: [], faults: [] }, { ended: [], faults: [] }]]);
  expect(w.ends()).toMatchObject([{ kind: "blocked", blocked_kind: "needs_input", idempotency_key: "exec-done:J:" + meta.start_token }]);
  const table = await procs();
  expect([pids.filter((pid) => table.has(pid)), w.meta().state, queued(w.file).length]).toEqual([[], "lost", 1]);
});

test("I1: a natural exit, three stops and three reapers at once write one ending and one notice", async () => {
  await Promise.all([0, 60, 120, 180, 240, 300, 360].map(async (delay) => {
    const w = world();
    writeServePid(w.file);
    await w.post("sleep 0.2; echo done");
    await Bun.sleep(delay);
    const person = { env: { ...w.env, FEED_AUTHOR: "victor", FEED_TERMINAL: "t2" } };
    const all = await Promise.all([1, 2, 3].flatMap(() => [w.feed(["stop", T], person), reapExecs({ file: w.file, env: w.env })]));
    await until(async () => !(await w.group(w.meta().pid)).length);
    await reapExecs({ file: w.file, env: w.env });
    expect([delay, all.map((r) => r.err || r.faults?.join() || "")]).toEqual([delay, all.map(() => "")]);
    expect([delay, w.ends().length, queued(w.file).length, w.events().length]).toEqual([delay, 1, 1, 3]);
  }));
});

test("a command that cannot start leaves a blocked card and exits 1", async () => {
  const [thrown, shut, blind] = [world(), world(), world()];
  mkdirSync(shut.at("shut"), { mode: 0o000 });
  const got = await Promise.all([
    thrown.post("true", [], { sys: { ...machine, start() { throw new Error("spawn EAGAIN"); } } }),
    shut.post("true", ["--cwd", "shut"]),
    blind.post("true", [], { env: blind.fake("ps", "exit 1") }),
  ]);
  chmodSync(shut.at("shut"), 0o700);
  for (const [i, w] of [thrown, shut, blind].entries()) {
    expect([i, got[i].code, got[i].err.startsWith("J is posted, and its command did not start: "), w.events().map((e) => e.kind)]).toEqual([i, 1, true, ["intent", "dispatch", "blocked"]]);
    expect(w.ends()).toMatchObject([{ blocked_kind: "needs_input", idempotency_key: "exec-done:J:unstarted" }]);
  }
  expect([got[0].err.includes("spawn EAGAIN"), got[2].err.includes("ps gave no start time")]).toEqual([true, true]);
});

test("a ps that keeps its pipe open past the limit gives no table, and holds no process open", async () => {
  const w = world(), look = "import { machine } from " + JSON.stringify(join(import.meta.dir, "../cli/exec.js")) + "; console.log(await machine.table(1000));";
  const asker = Bun.spawn([process.execPath, "-e", look], { cwd: w.dir, env: w.fake("ps", "while [ ! -e go ]; do sleep 0.05; done & wait"), stdout: "pipe" }), said = new Response(asker.stdout).text();
  const end = await Promise.race([asker.exited, Bun.sleep(30_000).then(() => "held open")]);
  writeFileSync(w.at("go"), "");
  expect([end, await said]).toEqual([0, "null\n"]);
});

test("a supervisor that comes late, twice or by hand runs nothing", async () => {
  const w = world(), late = (thread) => { const p = Bun.spawnSync([process.execPath, join(import.meta.dir, "../cli/main.js"), "_exec", thread], { cwd: w.dir, env: w.env }); return [p.exitCode, p.stderr.toString().trim()]; };
  await w.feed(["post", "--repo", "app", "--title", "Not a job", "--thread", "P"]);
  expect(late("P")).toEqual([1, "feed: P is no open exec thread"]);
  await w.post("while [ ! -e go ]; do sleep 0.05; done; touch ran");
  expect(late(T)).toEqual([1, "feed: J was started already, pid " + w.meta().pid]);
  writeFileSync(w.at("go"), "");
  const end = await w.ended();
  expect(late(T)).toEqual([1, "feed: J ended already (" + end.id + ")"]);
  await w.feed(["withdraw", T]);
  expect([late(T), w.ends().length]).toEqual([[1, "feed: J is no open exec thread"], 1]);
});

test("the same idempotency key posts and starts one job", async () => {
  const w = world(), post = () => w.feed(["post", "--repo", "app", "--title", "A job", "--idempotency-key", "nightly-0001", "--exec", "echo once >> runs"]);
  const first = await post(), again = await post(), thread = first.out.split(/\s/)[2];
  await until(() => readEvents(w.file).some((e) => e.kind === "evidence"));
  expect([again.code, again.out]).toEqual([0, "dup " + first.out.split(/\s/)[1] + " " + thread + "\n"]);
  expect([readFileSync(w.at("runs"), "utf8"), readEvents(w.file).map((e) => e.kind)]).toEqual(["once\n", ["intent", "dispatch", "evidence"]]);
});

test("a running job holds its thread: a dispatch is busy, --force ends the job first, and a reply goes to no terminal", async () => {
  const calls = [], w = world({ exec: async (cmd) => { calls.push(cmd.join(" ")); return noTerminals(cmd); } }), to = ["dispatch", T, "--worker", "w1", "--terminal", "t9", "--accept", "go"];
  const { meta } = await tree(w);
  const busy = await w.feed(to);
  expect([busy.code, busy.err]).toEqual([1, "busy: J runs an exec job, pid " + meta.pid + "; loomr stop J ends it, --force ends it and takes the thread over"]);
  const said = await w.feed(["reply", T, "stop after epoch 5"]);
  expect([said.code, said.out.includes("an exec job reads no replies"), calls.filter((c) => c.includes("send"))]).toEqual([0, true, []]);
  expect([(await w.feed([...to, "--force"])).code, await w.group(meta.pid)]).toEqual([0, []]);
  expect([w.events().map((e) => e.kind), readThread(w.file, T).terminal]).toEqual([["intent", "dispatch", "reply", "progress", "dispatch"], "t9"]);
  expect((await w.feed(["dispatch", T, "--worker", "w1", "--terminal", "exec:J", "--accept", "go", "--force"])).err).toStartWith("exec: names the job of loomr post --exec");
});

test("the reaper ends a job whose thread moved on, and leaves one that this feed does not know", async () => {
  const [w, other] = [world(), world()], { meta } = await tree(w);
  other.feed(["post", "--repo", "app", "--title", "Elsewhere", "--thread", "K"]);
  mkdirSync(other.at("exec"));
  writeFileSync(jobFiles(other.file, T).meta, JSON.stringify(meta));
  expect([await reapExecs({ file: other.file, env: other.env }), vitals(meta, await procs())]).toEqual([{ ended: [], faults: [] }, "alive"]);
  seed(w.file, makeEvent({ thread: T, repo: "app", author: "orch", role: "orchestrator", kind: "withdraw" }));
  const { ended, faults } = await reapExecs({ file: w.file, env: w.env });
  expect([faults, ended.map((e) => [e.kind, e.role, e.body.split(" · ")[0]]), await w.group(meta.pid)]).toEqual([[], [["progress", "system", "exec stopped: its thread moved on"]], []]);
});

test("show and ls tell a running job from a finished one, and say how long it has been silent", async () => {
  const w = world();
  await w.post("echo epoch 1; while [ ! -e go ]; do sleep 0.05; done; echo all done", ["--url", "https://example.com/r"]);
  await until(() => w.meta()?.last_line === "epoch 1");
  const { last_output_ms: last } = w.meta(), line = async (now) => (await w.feed(["show", T], { now })).out.split("\n").find((l) => l.startsWith("exec "));
  expect((await w.feed(["ls"])).out).toContain("J LIVE:exec:J app");
  expect(await line(last + 6000)).toMatch(/^exec running <1m · 6s ago · epoch 1 · 🔗 https:\/\/example\.com\/r · log: \S+J\.log · stop: loomr stop J$/);
  expect(await line(last + 15 * 60_000)).toContain("exec running 15m · silent 15m · epoch 1");
  expect(JSON.parse((await w.feed(["show", T, "--json"])).out).exec).toMatchObject({ pid: w.meta().pid, state: "running", last_line: "epoch 1" });
  const kept = await w.feed(["retire", "--all"]);
  expect([kept.out, vitals(w.meta(), await procs())]).toEqual(["no finished threads to retire\n", "alive"]);
  writeFileSync(w.at("go"), "");
  await w.ended();
  expect(await line(Date.now())).toMatch(/^exec exited 0 · all done · /);
  expect([(await w.feed(["ls"])).out.includes("J STALE app"), (await w.feed(["retire", T])).out]).toEqual([true, "nothing to reclaim J\n"]);
});

test("the pieces: the ps table, the last line of a log, the byte cut and the heartbeat", () => {
  const table = tableOf("  501   501 Ss   Mon Jan  5 00:00:00 2026    \n  502   501 S+   Mon Jan  5 00:00:01 2026\n  503   501 Z    Mon Jan  5 00:00:02 2026\nnoise\n");
  expect([...table]).toEqual([[501, { pgid: 501, born: "Mon Jan 5 00:00:00 2026" }], [502, { pgid: 501, born: "Mon Jan 5 00:00:01 2026" }]]);
  expect(tableOf("ps: illegal option\n")).toBeNull();
  const meta = { pid: 501, pgid: 501, start_token: LONG_AGO, child: { pid: 502, start_token: "Mon Jan 5 00:00:01 2026" } }, without = new Map([...table].slice(1));
  expect([vitals(meta, table), vitals(meta, without), vitals({ ...meta, child: null }, without), vitals({ ...meta, start_token: "Tue" }, new Map([[501, table.get(501)]])), vitals(meta, null)]).toEqual(["alive", "orphaned", "gone", "gone", "unknown"]);
  const child = table.get(502), undated = { ...meta, child: { pid: 502, start_token: null } };
  expect([undated, meta].flatMap((m) => [child, { ...child, pgid: 900 }, { ...child, born: "Tue" }].map((p) => vitals(m, new Map([[502, p]]))))).toEqual(["orphaned", "gone", "orphaned", "orphaned", "gone", "gone"]);

  const log = join(mkdtempSync(join(tmpdir(), "exec-log-")), "x.log"), last = (text, n = 1) => { writeFileSync(log, text); return lastLines(log, n); };
  expect(last("a\n\u001b[32mgreen\u001b[0m\n\n  \n")).toEqual(["green"]);
  expect(last("start\n 10%\r 55%\r 80%\r")).toEqual([" 80%"]);
  expect(last("one\ntwo\nthree", 2)).toEqual(["two", "three"]);
  expect([last(""), lastLines(log + ".none", 3), last("bell\u0007\ttab")]).toEqual([[], [], ["bell tab"]]);
  expect(last("x".repeat(50_000) + "\nend")).toEqual(["end"]);

  expect([clipBytes("short", LINE_BYTES), clipBytes("é".repeat(200), LINE_BYTES), Buffer.byteLength(clipBytes("界".repeat(100), LINE_BYTES)) <= LINE_BYTES]).toEqual(["short", "é".repeat(78) + "…", true]);
  const now = Date.parse("2026-12-24T00:00:00Z"), job = { started_ms: now - 3_600_000 };
  expect([heartbeat({ ...job, last_output_ms: now - 6000 }, now), heartbeat({ ...job, last_output_ms: now - SILENT_MS }, now), heartbeat({ ...job, last_output_ms: now - 15 * 60_000 }, now), heartbeat(job, now)])
    .toEqual([{ silent: false, text: "6s ago" }, { silent: false, text: "5m ago" }, { silent: true, text: "silent 15m" }, { silent: true, text: "silent 1h" }]);
});
