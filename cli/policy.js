// Policy as code: how much gate a change needs before it ships, from the paths it touches (the blast radius).
//   docs      every path is prose or the preview image: a fast gate is enough
//   standard  anything else: the full check
//   critical  a path in the hard set (core/contract.js CRITICAL): the full check and a human ack
// The tiers and the question are core/policy.js's; this file asks the model and runs git.
// The tier is a floor set by the paths alone. An optional decision model (cli/decide.js) may only raise a standard
// change to critical; it never sees docs or critical changes, and every failure of it leaves the floor as it is.
// CLI: bun cli/policy.js --base <ref> --head <ref> [--json], run in the repo. It diffs what head changed since it forked
// from base (base itself when it is not a commit, such as the empty tree).
import { ESCALATE_QUESTION, classifyFiles, criticalFiles, formatPolicy, parsePolicyArgs } from "../core/policy.js";
import { clip, decide, decisionSettings, DEFAULT_TIMEOUT_MS } from "./decide.js";

const MAX_INPUT = 16000;

// The configured decision model; off (and so fail-open) when the config cannot be read.
export async function defaultDecideFn(env) {
  let settings;
  try {
    const { readConfig, configPath } = await import("./config.js");
    settings = decisionSettings(env, readConfig(configPath(env)), configPath(env));
  } catch (e) { settings = { ...decisionSettings({}, {}), reason: "config unreadable: " + (e?.message ?? e) }; }
  return (req) => decide(req, { env, settings });
}

// {tier, files, reasons, escalatedBy, decision}. escalatedBy is "decision" only when the model raised standard to critical.
// decision: null when no model was asked, else {ok, choice?, confidence?, reason?}. Never throws on a model failure.
export async function evaluatePolicy({ files = [], diffStat = "", env = {}, decideFn, timeoutMs = DEFAULT_TIMEOUT_MS + 1000 } = {}) {
  const tier = classifyFiles(files), out = { tier, files, reasons: [], escalatedBy: null, decision: null };
  if (tier === "critical") { out.reasons = criticalFiles(files).map((f) => f + " is in the critical set"); return out; }
  if (tier === "docs") { out.reasons = ["every path is docs"]; return out; }
  out.reasons = [files.length ? "code paths changed" : "empty diff: no path to call docs"];
  if (!files.length) return out;
  const input = clip(["Changed paths:", ...files, "", "git diff --stat:", diffStat || "(none)"].join("\n"), MAX_INPUT);
  let r, timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timed out after " + timeoutMs + "ms")), timeoutMs); });
  try {
    const ask = decideFn ?? (await defaultDecideFn(env));
    r = await Promise.race([Promise.resolve().then(() => ask({ input, questions: { blast: ESCALATE_QUESTION } })), late]);
  } catch (e) { r = { ok: false, reason: "decision failed: " + clip(String(e?.message ?? e), 160) }; }
  finally { clearTimeout(timer); }
  const a = r?.ok ? r.answers?.blast : null;
  if (!a || !Object.hasOwn(ESCALATE_QUESTION.criteria, a.value)) {
    out.decision = { ok: false, reason: r?.ok ? "malformed decision answer" : String(r?.reason ?? "no decision") };
    return out;
  }
  out.decision = { ok: true, choice: a.value, confidence: a.confidence ?? null };
  if (a.value === "escalate_critical") {
    out.tier = "critical"; out.escalatedBy = "decision";
    out.reasons = ["decision model: may alter permissions, data schemas or a public API" + (typeof a.confidence === "number" ? " (confidence " + a.confidence.toFixed(2) + ")" : "")];
  }
  return out;
}

function git(args, cwd) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
}

// What head changed since it forked from base. Renames count as a delete and an add, so moving a critical file away
// still names it.
export function diffOf(base, head, cwd = process.cwd()) {
  const mb = git(["merge-base", base, head], cwd), from = mb.ok ? mb.out.trim() : base;
  const names = git(["diff", "--name-only", "--no-renames", "-z", from, head], cwd);
  if (!names.ok) throw new Error("git diff " + from + " " + head + " failed: " + names.err);
  const stat = git(["diff", "--stat", "--no-renames", from, head], cwd);
  return { files: names.out.split("\0").filter(Boolean), diffStat: stat.ok ? stat.out.trim() : "" };
}

const USAGE = "usage: bun cli/policy.js --base <ref> --head <ref> [--json]\n";

export async function main(args, env = process.env) {
  const a = parsePolicyArgs(args);
  if (a.help) { process.stdout.write(USAGE); return 0; }
  if (a.error) { process.stderr.write(a.error + "\n" + USAGE); return 2; }
  let d;
  try { d = diffOf(a.base, a.head); } catch (e) { process.stderr.write(e.message + "\n"); return 1; }
  const p = await evaluatePolicy({ ...d, env });
  process.stdout.write(a.json ? JSON.stringify(p) + "\n" : formatPolicy(p));
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
