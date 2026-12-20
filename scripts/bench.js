import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const BASE = process.argv[2] ?? "ba38ac1";
const RUNS = Number(process.argv[3] ?? 100);
const dir = mkdtempSync(join(tmpdir(), "feed-bench-"));

Bun.spawnSync(["sh", "-c", "git -C \"$0\" archive \"$1\" cli bin | tar -x -C \"$2\"", ROOT, BASE, dir]);
Bun.spawnSync(["bun", "build", "--compile", "--minify", "--bytecode", join(ROOT, "cli/main.js"), "--outfile", join(ROOT, "bin/feed")], { stdout: "ignore", cwd: dir });

const legacy = (e) => JSON.stringify({ ...e, resolution: null });
const real = readFileSync(join(ROOT, ".state/feed-v2.jsonl"), "utf8").trim().split("\n").map((l) => legacy(JSON.parse(l))).join("\n") + "\n";

function stress(threads) {
  const out = [];
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  let n = 0;
  const ev = (e) => out.push(legacy({ id: "s" + n, ts: new Date(t0 + n++ * 1000).toISOString(), parent_thread: null, needs: [], repo: "repo" + (n % 5), author: "w", role: "worker", terminal: null, blocked_kind: null, idempotency_key: null, title: null, body: null, evidence: null, assignee: null, ...e }));
  for (let i = 0; i < threads; i++) {
    const thread = "T" + i;
    const repo = "repo" + (i % 5);
    ev({ thread, repo, role: "orchestrator", kind: "intent", title: "stress thread " + i + " \u4e2d\u6587\u6807\u9898", parent_thread: i ? "T0" : null, needs: i > 1 ? ["T" + (i - 1)] : [], body: "spec ".repeat(20) });
    ev({ thread, repo, role: "orchestrator", kind: "dispatch", assignee: { worker: "w" + i, terminal: "t" + i }, body: "accept" });
    ev({ thread, repo, kind: "progress", body: "working on it ".repeat(5) });
    ev({ thread, repo, kind: "evidence", body: "done", evidence: { cmd: "bun test", exit: 0, head: (i % 2 ? "aaaaaaa" : "bbbbbbb") + i, summary: "pass" } });
    if (i % 10 === 0) ev({ thread, repo, kind: "blocked", blocked_kind: "needs_input", body: "A or B?" });
  }
  for (let r = 0; r < 5; r++) ev({ thread: null, repo: "repo" + r, role: "system", kind: "verify", evidence: { cmd: "check", exit: 0, head: "aaaaaaa1", summary: "PASS" } });
  return out.join("\n") + "\n";
}

const datasets = { "real-25": real, "stress-500": stress(500) };
const variants = {
  "node (before)": ["node", join(dir, "bin/feed")],
  "bun cli/main.js": ["bun", join(ROOT, "cli/main.js")],
  "bin/feed (after)": [join(ROOT, "bin/feed")],
};

function time(cmd, env) {
  const ms = [];
  for (let i = 0; i < RUNS + 5; i++) {
    const t = Bun.nanoseconds();
    const r = Bun.spawnSync(cmd, { env, stdout: "ignore", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(cmd.join(" ") + " exited " + r.exitCode + ": " + r.stderr);
    if (i >= 5) ms.push((Bun.nanoseconds() - t) / 1e6);
  }
  ms.sort((a, b) => a - b);
  return { p50: ms[Math.floor(RUNS * 0.5)], p95: ms[Math.floor(RUNS * 0.95)] };
}

const rows = [["data", "events", "command", "variant", "p50 ms", "p95 ms", "p50 speedup"]];
for (const [name, text] of Object.entries(datasets)) {
  const events = text.trim().split("\n").length;
  const thread = JSON.parse(text.split("\n")[0]).thread;
  const commands = {
    ls: { args: ["ls"], live: "" },
    "ls (hc probe)": { args: ["ls"], live: undefined },
    show: { args: ["show", thread], live: "" },
    reply: { args: ["reply", thread, "--kind", "progress", "bench"], live: "" },
  };
  for (const [label, { args, live }] of Object.entries(commands)) {
    let before;
    for (const [variant, bin] of Object.entries(variants)) {
      const file = join(dir, name + "-" + variant.replace(/\W+/g, "_") + "-" + label.replace(/\W+/g, "_") + ".jsonl");
      writeFileSync(file, text);
      const env = { ...process.env, FEED_FILE: file, FEED_AUTHOR: "bench", FEED_TERMINAL: "t0" };
      if (live === undefined) delete env.FEED_LIVE; else env.FEED_LIVE = live;
      const { p50, p95 } = time([...bin, ...args], env);
      before ??= p50;
      rows.push([name, String(events), label, variant, p50.toFixed(2), p95.toFixed(2), (before / p50).toFixed(1) + "x"]);
    }
  }
}
const floor = time(["/usr/bin/true"], process.env);
console.log(rows.map((r) => "| " + r.join(" | ") + " |").join("\n").replace(/\n/, "\n|" + " --- |".repeat(rows[0].length) + "\n"));
console.log("\nruns per cell: " + RUNS + " (+5 warmup) · spawn floor /usr/bin/true p50 " + floor.p50.toFixed(2) + " ms · base " + BASE + " · bun " + Bun.version + " · " + process.platform + "/" + process.arch);
