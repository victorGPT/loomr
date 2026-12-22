// bun scripts/bench.js [base commit] [runs]: the compiled CLI of this checkout against the one of a base commit, each on its own copy of the same made-up log.
// The default base is the last commit that kept the log in a .jsonl file. Nothing is read from or written to an installed store.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "../cli/db.js";
import { appendEvents, makeEvent } from "../cli/ledger.js";

const ROOT = join(import.meta.dir, ".."), BASE = process.argv[2] ?? "f167f96", RUNS = Number(process.argv[3] ?? 50), WARMUP = 3;
const dir = mkdtempSync(join(tmpdir(), "loomr-bench-")), base = join(dir, "base");

function must(cmd) {
  const r = Bun.spawnSync(cmd, { cwd: dir, stdout: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(cmd.join(" ") + " exited " + r.exitCode + ": " + r.stderr);
}
function compile(tree, name) {
  must(["bun", "build", "--compile", "--minify", "--bytecode", join(tree, "cli/main.js"), "--outfile", join(dir, name)]);
  return join(dir, name);
}

function madeUp(threads) {
  const out = [], t0 = Date.parse("2026-12-01T00:00:00Z");
  const ev = (e) => out.push(makeEvent({ id: "s" + out.length, author: "w", role: "worker", ...e }, t0 + out.length * 1000));
  for (let i = 0; i < threads; i++) {
    const thread = "T" + i, repo = "repo" + (i % 5);
    ev({ thread, repo, role: "orchestrator", kind: "intent", title: "made-up thread " + i + " \u4e2d\u6587\u6807\u9898", parent_thread: i ? "T0" : null, needs: i > 1 ? ["T" + (i - 1)] : [], body: "spec ".repeat(20) });
    ev({ thread, repo, role: "orchestrator", kind: "dispatch", assignee: { worker: "w" + i, terminal: "t" + i, runtime: "hc" }, body: "accept" });
    ev({ thread, repo, kind: "progress", body: "working on it ".repeat(5) });
    ev({ thread, repo, kind: "evidence", body: "done", evidence: { cmd: "bun test", exit: 0, head: (i % 2 ? "aaaaaaa" : "bbbbbbb") + i, summary: "pass" } });
    if (i % 10 === 0) ev({ thread, repo, kind: "blocked", blocked_kind: "needs_input", body: "A or B?" });
  }
  for (let r = 0; r < 5; r++) ev({ repo: "repo" + r, author: "check", role: "system", kind: "verify", evidence: { cmd: "check", exit: 0, head: "aaaaaaa1", summary: "PASS" } });
  return out;
}

function time(cmd, env) {
  const ms = [];
  for (let i = 0; i < RUNS + WARMUP; i++) {
    const t = Bun.nanoseconds(), r = Bun.spawnSync(cmd, { env, stdout: "ignore", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(cmd.join(" ") + " exited " + r.exitCode + ": " + r.stderr);
    if (i >= WARMUP) ms.push((Bun.nanoseconds() - t) / 1e6);
  }
  ms.sort((a, b) => a - b);
  return { p50: ms[Math.floor(RUNS * 0.5)], p95: ms[Math.floor(RUNS * 0.95)] };
}

try {
  mkdirSync(base);
  must(["sh", "-c", 'git -C "$0" archive "$1" | tar -x -C "$2"', ROOT, BASE, base]);
  const variants = [
    { name: BASE, bin: compile(base, "before"), database: existsSync(join(base, "cli/db.js")) },
    { name: "this checkout", bin: compile(ROOT, "after"), database: true },
  ];
  const table = [["events", "command", "build", "p50 ms", "p95 ms", "p50 speedup"]];
  for (const threads of [25, 500, 5000]) {
    const events = madeUp(threads), cells = new Map();
    for (const [i, { name, bin, database }] of variants.entries()) {
      const home = join(dir, threads + "-" + i), file = join(home, database ? "loomr.db" : "feed-v2.jsonl");
      mkdirSync(home);
      if (database) { appendEvents(file, () => events); closeDb(file); } else writeFileSync(file, events.map((e) => JSON.stringify(e) + "\n").join(""));
      const env = { PATH: process.env.PATH, HOME: home, FEED_FILE: file, FEED_AUTHOR: "bench", FEED_TERMINAL: "t0", FEED_LIVE: "", LOOM_NO_NOTIFY: "1" };
      for (const args of [["ls"], ["show", "T" + (threads - 1)], ["search", "thread 7"], ["reply", "T1", "--kind", "progress", "bench"]]) cells.set(args[0], [...(cells.get(args[0]) ?? []), { name, ...time([bin, ...args], env) }]);
    }
    for (const [command, runs] of cells) for (const { name, p50, p95 } of runs) table.push([String(events.length), command, name, p50.toFixed(1), p95.toFixed(1), (runs[0].p50 / p50).toFixed(1) + "x"]);
  }
  const floor = time(["/usr/bin/true"], { PATH: process.env.PATH });
  console.log(table.map((r) => "| " + r.join(" | ") + " |").join("\n").replace(/\n/, "\n|" + " --- |".repeat(table[0].length) + "\n"));
  console.log("\nruns per cell: " + RUNS + " (+" + WARMUP + " warmup) · spawn floor /usr/bin/true p50 " + floor.p50.toFixed(1) + " ms · bun " + Bun.version + " · " + process.platform + "/" + process.arch);
} finally { rmSync(dir, { recursive: true, force: true }); }
