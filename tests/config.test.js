import { test, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";
import { API_FORMATS, PROVIDER_NAMES } from "../cli/decide.js";
import { CLAUDE_MODELS, CODEX_FALLBACK, EFFORT_LEVELS, ROLES, discoverModels, effortArgs, effortProblem, modelMismatch, parseModelList, configSchema, formatSchema, readConfig, readWebConfig, resolveWorkerProfile, profileSkills, saveWebConfig, workerProfiles } from "../cli/config.js";
import { AGENTS as LAUNCH } from "../cli/launch.js";
import { CONTRACT_PATH, criticalOwned, parseContract } from "../core/contract.js";
import { orchPlan } from "../cli/orch.js";
import { logText } from "./store-fixture.js";

const ROOT = join(import.meta.dir, ".."), SRC = join(ROOT, "cli/main.js");
function rig({ clis = [], config, env = {} } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "config-"))), bin = join(home, "bin"), repo = join(home, "app"), feed = join(home, "feed.db");
  const path = join(home, ".config/loomr/config.json"), runs = [];
  mkdirSync(bin);
  for (const c of clis) { writeFileSync(join(bin, c), "#!/bin/sh\n"); chmodSync(join(bin, c), 0o755); }
  if (config !== undefined) { mkdirSync(join(home, ".config/loomr"), { recursive: true }); writeFileSync(path, typeof config === "string" ? config : JSON.stringify(config)); }
  Bun.spawnSync(["git", "init", "-q", "-b", "main", repo]);
  Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  const full = { HOME: home, PATH: bin, FEED_FILE: feed, FEED_AUTHOR: "me", FEED_LIVE: "", ...env };
  const exec = async (cmd) => { if (cmd[1] === "run") runs.push(cmd); return { code: 0, stdout: cmd[1] === "run" ? '{"address":"tl1"}' : '{"terminals":[]}', stderr: "" }; };
  const loomr = (...args) => run(args, { env: full, exec, stdin: () => "" });
  const lead = async (...args) => { const { agent, args: a } = JSON.parse((await loomr("lead", "--dir", repo, "--print-cmd", ...args)).out); return [agent, a.find((_, i) => ["--model", "-m"].includes(a[i - 1])) ?? null]; };
  const worker = async (...args) => {
    await loomr("post", "--repo", "app", "--title", "One", "--launch", "--runtime", "hc", "--repo-dir", repo, ...args);
    const a = runs.at(-1), at = a.findIndex((x) => x.startsWith("FEED_AUTHOR=")) + 1;
    return [a[at], ["--model", "-m"].includes(a[at + 1]) ? a[at + 2] : null];
  };
  return { home, bin, path, repo, feed, env: full, runs, loomr, lead, worker, saved: () => JSON.parse(readFileSync(path, "utf8")) };
}
const ALL = ["agy", "claude", "codex", "pi"];

test("priority: flag over env over config file over PATH, for the lead and for workers", async () => {
  const config = { lead: { agent: "claude", model: "opus" }, worker: { agent: "agy", model: "gemini-file" } };
  const env = { LOOMR_LEAD_AGENT: "codex", LOOMR_LEAD_MODEL: "gpt-env", LOOMR_WORKER_AGENT: "codex", LOOMR_WORKER_MODEL: "gpt-env" };
  expect([await rig({ clis: ALL }).lead(), await rig({ clis: ALL }).worker("--model", "opus")]).toEqual([["agy", null], ["claude", "opus"]]);
  expect([await rig({ clis: ALL, config }).lead(), await rig({ clis: ALL, config }).worker()]).toEqual([["claude", "opus"], ["agy", "gemini-file"]]);
  const r = rig({ clis: ALL, config, env });
  expect([await r.lead(), await r.worker()]).toEqual([["codex", "gpt-env"], ["codex", "gpt-env"]]);
  expect([await r.lead("--agent", "pi", "--model", "flag"), await r.worker("--agent", "pi", "--model", "flag")]).toEqual([["pi", "flag"], ["pi", "flag"]]);
  const halves = rig({ clis: ALL, config, env: { LOOMR_LEAD_MODEL: "sonnet", LOOMR_WORKER_MODEL: "gemini-env" } });
  expect([await halves.lead(), await halves.worker(), await halves.lead("--model", "haiku")]).toEqual([["claude", "sonnet"], ["agy", "gemini-env"], ["claude", "haiku"]]);
});

test("a model set beside an agent stays with that agent; an explicit empty --model is the agent's default", async () => {
  const r = rig({ clis: ALL, config: { lead: { agent: "claude", model: "opus" }, worker: { agent: "claude", model: "opus" } } });
  expect([await r.lead("--agent", "codex"), await r.lead("--agent", "claude"), await r.lead("--model", "")]).toEqual([["codex", null], ["claude", "opus"], ["claude", null]]);
  expect([await r.worker("--agent", "pi"), await r.worker("--agent", "claude")]).toEqual([["pi", null], ["claude", "opus"]]);
});

test("LOOMR_ORCH_AGENT still works, below LOOMR_LEAD_AGENT and above the config file", async () => {
  const config = { lead: { agent: "codex" } };
  expect(await rig({ clis: ALL, config, env: { LOOMR_ORCH_AGENT: "claude" } }).lead()).toEqual(["claude", null]);
  expect(await rig({ clis: ALL, config, env: { LOOMR_ORCH_AGENT: "claude", LOOMR_LEAD_AGENT: "pi" } }).lead()).toEqual(["pi", null]);
});

test("PATH fallback: the first installed CLI in each role's order; with none, the old default and its old error", async () => {
  for (const [clis, lead, worker] of [[ALL, "agy", "claude"], [["claude"], "claude", "claude"], [["codex"], "codex", "codex"], [["pi"], "pi", "pi"], [["pi", "codex", "claude"], "claude", "claude"], [["agy", "pi"], "agy", "agy"], [[], "agy", "claude"]]) {
    const r = rig({ clis });
    expect([clis, (await r.lead())[0], (await r.worker("--model", "any"))[0]]).toEqual([clis, lead, worker]);
  }
  const spawned = (r, ...args) => { const p = Bun.spawnSync([process.execPath, SRC, "lead", "--dir", r.repo, ...args], { env: r.env }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
  expect(JSON.parse(spawned(rig({ clis: ["codex"] }), "--print-cmd").out).cmd).toBe("codex");
  expect(spawned(rig())).toMatchObject({ code: 127, err: expect.stringMatching(/^feed: cannot start agy: not found on PATH/) });
});

test("a model of another vendor is refused; its own, an unknown one, and anything on pi pass", () => {
  const no = { agy: ["opus", "sonnet", "haiku", "gpt-5", "o1", "o3-mini", "o4-mini", "codex-mini"], claude: ["gemini-2.5-pro", "Gemini_x", "gpt-5", "o1-pro", "o3", "o4-mini"], codex: ["claude-opus", "sonnet", "opus[1m]", "gemini-2.5-pro"] };
  const yes = { agy: ["gemini-2.5-pro", "gemini-helium-high", "claude-opus-5-5-high", "claude-sonnet-5-5-medium", "Claude_x", "other"], claude: ["opus", "opus[1m]", "sonnet", "haiku", "claude-opus-5-5"], codex: ["gpt-5", "o3", "codex-mini", "my-proxy"], pi: [...no.agy, ...no.claude, ...no.codex] };
  for (const [a, models] of Object.entries(no)) for (const m of models) expect([a, m, modelMismatch(a, m)]).toEqual([a, m, expect.stringContaining(`model "${m}" belongs to `)]);
  for (const [a, models] of Object.entries(yes)) for (const m of [...models, null]) expect([a, m, modelMismatch(a, m)]).toEqual([a, m, null]);
  expect(modelMismatch("agy", "gpt-5")).toBe('model "gpt-5" belongs to codex, not agy — pass --agent codex or pick a Gemini or claude-* model');
  expect(modelMismatch("agy", "o3")).toContain("belongs to codex");
});

test("lead, post --launch and dispatch --launch all refuse a mismatch, and write and start nothing", async () => {
  const r = rig({ clis: ALL }), bad = ["--agent", "claude", "--model", "gemini-2.5-pro"], refused = { exit: 2, message: expect.stringContaining("belongs to agy, not claude") };
  await expect(r.lead(...bad)).rejects.toMatchObject(refused);
  await expect(r.worker(...bad)).rejects.toMatchObject(refused);
  await expect(r.worker("--agent", "claude")).rejects.toMatchObject({ exit: 2, message: expect.stringContaining("needs --model") });
  expect(existsSync(r.feed)).toBe(false);
  await r.loomr("post", "--repo", "app", "--title", "Two", "--thread", "T2");
  const before = logText(r.feed);
  await expect(r.loomr("dispatch", "T2", "--launch", "--runtime", "hc", "--repo-dir", r.repo, ...bad)).rejects.toMatchObject(refused);
  expect([logText(r.feed), r.runs]).toEqual([before, []]);
  await expect(rig({ clis: ALL, env: { LOOMR_LEAD_MODEL: "gpt-5" } }).lead()).rejects.toThrow("(model set by LOOMR_LEAD_MODEL)");
  expect((await rig({ clis: ALL, config: "{" }).loomr("post", "--repo", "app", "--title", "C", "--launch", "--runtime", "hc", "--repo-dir", r.repo, "--cmd", "true")).out).toContain("launched hc tl1");
});

test("a broken config file is a clear error where it is needed, and stops nothing else", async () => {
  for (const [config, why] of [["{ nope", "is not valid JSON"], ["[]", "must be a JSON object"], [{ lead: "claude" }, "lead must be an object"], [{ worker: { agent: "vim" } }, "worker.agent must be agy|claude|codex|pi"], [{ lead: { model: 5 } }, "lead.model must be a string"]]) {
    const r = rig({ clis: ALL, config }), text = readFileSync(r.path, "utf8"), error = { exit: 2, message: expect.stringContaining(why) };
    for (const go of [() => r.lead(), () => r.worker(), () => r.loomr("config"), () => r.loomr("config", "set", "lead.agent", "pi")]) await expect(go()).rejects.toMatchObject(error);
    expect(readFileSync(r.path, "utf8")).toBe(text);
    expect((await r.loomr("post", "--repo", "app", "--title", "Plain")).code).toBe(0);
    expect((await r.loomr("ls")).code).toBe(0);
    expect(await r.lead("--agent", "codex", "--model", "gpt-5")).toEqual(["codex", "gpt-5"]);
  }
});

test("loomr config shows each value and its source; LOOMR_CONFIG moves the file", async () => {
  const r = rig({ clis: ["claude", "codex"], config: { worker: { agent: "codex", model: "gpt-5" } }, env: { LOOMR_LEAD_MODEL: "opus" } });
  expect((await r.loomr("config")).out).toBe(`lead   claude (PATH) · model opus (LOOMR_LEAD_MODEL)\nworker codex (${r.path}) · model gpt-5 (${r.path})\nfile   ${r.path}\nPATH   claude, codex\n`);
  expect(JSON.parse((await r.loomr("config", "--json")).out)).toMatchObject({ lead: { agent: "claude", agentFrom: "PATH", model: "opus", problem: null }, worker: { agent: "codex" }, installed: ["claude", "codex"] });
  const other = rig({ env: { LOOMR_LEAD_AGENT: "vim", LOOMR_WORKER_MODEL: "gemini-x" } });
  other.env.LOOMR_CONFIG = join(other.home, "mine.json");
  expect((await other.loomr("config")).out).toContain('! unknown agent "vim"');
  expect((await other.loomr("config")).out).toContain('! model "gemini-x" belongs to agy, not claude');
  await other.loomr("config", "set", "worker.agent", "agy");
  expect([existsSync(other.path), await other.worker()]).toEqual([false, ["agy", "gemini-x"]]);
});

test("loomr config set writes one key, keeps the rest, and never saves a mismatch", async () => {
  const r = rig({ clis: ALL });
  await r.loomr("config", "set", "lead.agent", "claude");
  await r.loomr("config", "set", "lead.model", "opus");
  writeFileSync(r.path, JSON.stringify({ ...r.saved(), note: "mine" }));
  await r.loomr("config", "set", "worker.model", "gpt-5");
  expect(r.saved()).toEqual({ lead: { agent: "claude", model: "opus" }, note: "mine", worker: { model: "gpt-5" } });
  await expect(r.loomr("config", "set", "lead.model", "gemini-x")).rejects.toThrow("belongs to agy, not claude");
  expect((await r.loomr("config", "set", "lead.agent", "codex")).out).toContain("dropped lead.model opus");
  expect((await r.loomr("config", "set", "worker.agent", "codex")).out).not.toContain("dropped");
  expect(r.saved()).toEqual({ lead: { agent: "codex" }, note: "mine", worker: { model: "gpt-5", agent: "codex" } });
  await r.loomr("config", "set", "lead.agent", "");
  expect(r.saved().lead).toEqual({});
  for (const args of [["lead.agent", "vim"], ["lead.nope", "x"], ["lead.agent"], []]) await expect(r.loomr("config", "set", ...args)).rejects.toMatchObject({ exit: 2 });
  await expect(r.loomr("config", "get")).rejects.toMatchObject({ exit: 2 });
});

test("the four setups in each README are valid config files that run as written", async () => {
  for (const [f, heading] of [["README.md", "### Configure your agents & models"], ["README.zh-CN.md", "### \u914d\u7f6e\u4f60\u7684 Agent \u4e0e\u6a21\u578b"]]) {
    const section = readFileSync(join(ROOT, f), "utf8").split(heading + "\n")[1].split("\n## ")[0];
    const setups = [...section.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]), got = [];
    for (const config of setups) { const r = rig({ clis: ALL, config }); got.push([await r.lead(), await r.worker()]); }
    expect(got).toEqual([[["claude", "opus"], ["claude", "opus"]], [["codex", null], ["codex", null]], [["agy", null], ["agy", null]], [["agy", null], ["claude", "opus"]]]);
  }
});

test("effort: each agent's levels and flag, refused off its agent, null the agent's own default", () => {
  expect(EFFORT_LEVELS).toEqual({ claude: ["low", "medium", "high", "max"], agy: ["none", "low", "medium", "high", "xhigh", "max"], pi: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], codex: ["low", "medium", "high", "xhigh"] });
  expect([effortArgs("claude", "high"), effortArgs("agy", "none"), effortArgs("pi", "minimal"), effortArgs("codex", "xhigh"), effortArgs("claude", null), effortArgs("codex", "")])
    .toEqual([["--effort", "high"], ["--effort", "none"], ["--thinking", "minimal"], ["-c", "model_reasoning_effort=xhigh"], [], []]);
  for (const [agent, levels] of Object.entries(EFFORT_LEVELS)) for (const e of [...levels, null, ""]) expect([agent, e, effortProblem(agent, e)]).toEqual([agent, e, null]);
  expect(effortProblem("claude", "xhigh")).toBe('effort "xhigh" is not a level of claude: pick low|medium|high|max');
  expect(effortProblem("codex", "none")).toContain('effort "none" is not a level of codex');
  expect(effortProblem(null, "high")).toBe("effort needs an agent: each agent has its own levels");
  expect(effortProblem("pi", 3)).toBe("effort must be a string");
  const W = (a, e) => LAUNCH[a]("m", "go", "/w", e), L = (a, e) => orchPlan({ agent: a, model: "m", effort: e, repo: "r", cwd: "/w", brief: "b" }).args;
  expect([W("claude", "max"), W("codex", "low"), W("pi", "off")]).toEqual([["claude", "--model", "m", "--effort", "max", "--dangerously-skip-permissions", "go"], ["codex", "-m", "m", "-c", "model_reasoning_effort=low", "--ask-for-approval", "never", "go"], ["pi", "--model", "m", "--thinking", "off", "--approve", "go"]]);
  expect(W("agy", "xhigh").slice(0, 5)).toEqual(["agy", "--model", "m", "--effort", "xhigh"]);
  expect(W("claude", null)).toEqual(["claude", "--model", "m", "--dangerously-skip-permissions", "go"]);
  for (const [a, flag] of [["claude", ["--effort", "high"]], ["agy", ["--effort", "high"]], ["codex", ["-c", "model_reasoning_effort=high"]], ["pi", ["--thinking", "high"]]]) {
    const args = L(a, "high"), at = args.indexOf(flag[0], args.indexOf("m"));
    expect([a, args.slice(at, at + 2)]).toEqual([a, flag]);
    expect(L(a, null).join(" ")).not.toMatch(/--effort|--thinking|model_reasoning_effort/);
  }
});

test("lead and worker effort from the config file reach the launched argv, and stay with their agent", async () => {
  const config = { lead: { agent: "claude", model: "opus", effort: "max" }, worker: { agent: "codex", model: "gpt-5", effort: "xhigh" } };
  const r = rig({ clis: ALL, config });
  const leadArgs = async (...a) => JSON.parse((await r.loomr("lead", "--dir", r.repo, "--print-cmd", ...a)).out).args;
  expect((await leadArgs()).slice(0, 6)).toEqual(["--disallowedTools", "Edit,Write,NotebookEdit", "--model", "opus", "--effort", "max"]);
  expect((await leadArgs("--agent", "agy")).join(" ")).not.toContain("--effort");
  await r.worker();
  const argv = r.runs.at(-1), at = argv.indexOf("codex");
  expect(argv.slice(at, at + 5)).toEqual(["codex", "-m", "gpt-5", "-c", "model_reasoning_effort=xhigh"]);
  await r.worker("--agent", "pi");
  expect(r.runs.at(-1).join(" ")).not.toContain("xhigh");
  expect((await r.loomr("config")).out).toContain("lead   claude (" + r.path + ") · model opus (" + r.path + ") · effort max\n");
  for (const [bad, why] of [[{ lead: { agent: "claude", effort: "none" } }, 'lead.effort "none" is not a level of claude'], [{ worker: { effort: "high" } }, "worker.effort needs an agent"]])
    await expect(rig({ clis: ALL, config: bad }).loomr("config")).rejects.toMatchObject({ exit: 2, message: expect.stringContaining(why) });
});

test("loomr config set lead.effort checks the agent's levels; a new agent drops an effort it does not take", async () => {
  const r = rig({ clis: ALL });
  await expect(r.loomr("config", "set", "lead.effort", "high")).rejects.toThrow("lead.effort: effort needs an agent: each agent has its own levels — run loomr config set lead.agent first");
  await r.loomr("config", "set", "lead.agent", "agy");
  await r.loomr("config", "set", "lead.effort", "none");
  await expect(r.loomr("config", "set", "lead.effort", "minimal")).rejects.toThrow('effort "minimal" is not a level of agy');
  expect((await r.loomr("config", "set", "lead.agent", "claude")).out).toContain("dropped lead.effort none: claude takes low|medium|high|max");
  await r.loomr("config", "set", "lead.effort", "high");
  expect((await r.loomr("config", "set", "lead.agent", "codex")).out).not.toContain("dropped lead.effort");
  expect(r.saved()).toEqual({ lead: { agent: "codex", effort: "high" } });
  await r.loomr("config", "set", "lead.effort", "");
  expect(r.saved()).toEqual({ lead: { agent: "codex" } });
});

test("parseModelList: one id per line, or a table's model column (provider/model when it names a provider)", () => {
  expect(parseModelList("Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n\n")).toEqual(["gemini-4-neon-high", "claude-opus-5-5-low"]);
  expect(parseModelList("provider    model              context  max-out  thinking  images\nanthropic   claude-sonnet-4-5  200K     64K      yes       yes\nopenai      gpt-5              400K     128K     yes       yes\nollama      qwen3:8b           40K      8K       no        no\n"))
    .toEqual(["anthropic/claude-sonnet-4-5", "openai/gpt-5", "ollama/qwen3:8b"]);
  expect(parseModelList("Model ID      Name\ngpt-5.4       GPT 5.4\no3            o3\n")).toEqual(["gpt-5.4", "o3"]);
  expect([parseModelList(""), parseModelList(null), parseModelList("{}"), parseModelList("No models found")]).toEqual([[], [], [], []]);
});

test("discoverModels asks agy and pi with a timeout, reads codex's cache, and never throws", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "models-"))), bin = join(home, "bin");
  mkdirSync(bin);
  for (const c of ["agy", "pi"]) { writeFileSync(join(bin, c), "#!/bin/sh\n"); chmodSync(join(bin, c), 0o755); }
  const env = { HOME: home, PATH: bin }, asked = [];
  const answers = { "agy models": { code: 0, stdout: "gemini-5-pro\tGemini 5 Pro\n" }, "pi --list-models": { code: 0, stdout: "provider  model\nopenai    gpt-5\n" } };
  const exec = async (argv, opts) => { asked.push([argv.join(" "), opts.timeoutMs]); return { stderr: "", ...answers[argv.join(" ")] }; };
  const r = await discoverModels({ env, exec, timeoutMs: 500, now: () => new Date("2026-12-18T00:00:00Z") });
  expect(r).toEqual({ ok: true, models: { claude: CLAUDE_MODELS, agy: ["gemini-5-pro"], codex: CODEX_FALLBACK, pi: ["openai/gpt-5"] },
    sources: { claude: "claude aliases", agy: "agy models", codex: "fallback: no " + join(home, ".codex/models_cache.json"), pi: "pi --list-models" }, efforts: EFFORT_LEVELS, fetchedAt: "2026-12-18T00:00:00.000Z" });
  expect(asked.sort()).toEqual([["agy models", 500], ["pi --list-models", 500]]);
  mkdirSync(join(home, "cx"));
  writeFileSync(join(home, "cx/models_cache.json"), JSON.stringify({ models: [{ slug: "b", priority: 2 }, { slug: "a", priority: 1 }, { slug: "hidden", visibility: "hide" }] }));
  expect((await discoverModels({ env: { ...env, CODEX_HOME: join(home, "cx") }, exec })).models.codex).toEqual(["a", "b"]);
  writeFileSync(join(home, "cx/models_cache.json"), "{");
  expect((await discoverModels({ env: { ...env, CODEX_HOME: join(home, "cx") }, exec })).sources.codex).toBe("fallback: " + join(home, "cx/models_cache.json") + " is unreadable");
  const hang = await discoverModels({ env, exec: (argv) => (argv[0] === "agy" ? new Promise(() => {}) : Promise.reject(new Error("no tty"))), timeoutMs: 50 });
  expect([hang.ok, hang.models.agy, hang.sources.agy, hang.models.pi, hang.sources.pi]).toEqual([true, [], "agy models timed out after 50ms", [], "pi --list-models failed: no tty"]);
  const exit = await discoverModels({ env, exec: async () => ({ code: 3, stdout: "gemini-x\n", stderr: "" }) });
  expect([exit.models.agy, exit.sources.agy]).toEqual([[], "agy models exited 3"]);
  const none = await discoverModels({ env: { HOME: home, PATH: "" }, exec: () => { throw new Error("never asked"); } });
  expect([none.models.agy, none.sources.agy, none.models.pi]).toEqual([[], "agy is not on PATH", []]);
  rmSync(join(bin, "agy"));
  symlinkSync(join(import.meta.dir, "fixtures/fake-agy.sh"), join(bin, "agy"));
  writeFileSync(join(bin, "pi"), "#!/bin/sh\nsleep 10\n");
  const real = await discoverModels({ env: { HOME: home, PATH: bin + ":/bin:/usr/bin" }, timeoutMs: 2500 });
  expect([real.models.agy, real.models.pi, real.sources.pi]).toEqual([["gemini-real-1"], [], expect.stringMatching(/^pi --list-models (timed out|exited)/)]);
});

test("readWebConfig and saveWebConfig: the decision model round-trips, its key never leaves the file", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "webcfg-"))), path = join(home, "config.json"), env = { HOME: home, LOOMR_CONFIG: path, PATH: "", JEV_API_KEY: "jk-secret" };
  const saved = saveWebConfig(env, { decision: { provider: "jev", model: "jev-2", light_model: "sonnet", heavy_model: "opus" } });
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ decision: { provider: "jev", model: "jev-2", light_model: "sonnet", heavy_model: "opus" } });
  expect(saved.decision).toEqual({ provider: "jev", model: "jev-2", base_url: null, api_format: null, api_key_env: null, light_model: "sonnet", heavy_model: "opus",
    status: { active: true, provider: "jev", from: path, keyEnv: "JEV_API_KEY", keySet: true, model: "jev-2", base_url: "https://api.typesafe.ai", api_format: "systemone", reason: null } });
  expect(readWebConfig(env)).toEqual(saved);
  expect(JSON.stringify(saved)).not.toContain("jk-secret");
  const omni = saveWebConfig(env, { decision: { provider: "jev-omni" } });
  expect([omni.decision.provider, omni.decision.light_model, omni.decision.status.active, omni.decision.status.reason]).toEqual(["jev-omni", null, false, "jev-omni needs a base URL: set decision.base_url or JEV_OMNI_BASE_URL"]);
  const withUrl = saveWebConfig(env, { decision: { provider: "jev-omni", base_url: "http://gpu:9000/v1/decisions" } });
  expect(withUrl.decision.status).toMatchObject({ active: true, keySet: false, api_format: "decisions", base_url: "http://gpu:9000/v1/decisions" });
  expect(readWebConfig({ ...env, LOOMR_DECISION_PROVIDER: "off" }).decision.status).toMatchObject({ active: false, provider: "off", from: "LOOMR_DECISION_PROVIDER" });
  expect(() => saveWebConfig(env, { decision: { provider: "custom", api_key: "x" } })).toThrow("not api_key");
});

test("workers: a roster of named profiles, each held to the worker's rules; the file names the breach and a launch refuses to start", () => {
  const ok = [{ name: "docs", agent: "claude", model: "sonnet", effort: "low", when: "docs and small fixes" }, { name: "deep-refactor", agent: "codex", model: "gpt-5", effort: "xhigh" }, { name: "Scout_1.b", agent: "pi" }];
  expect(workerProfiles({ workers: ok })).toEqual([{ ...ok[0] }, { ...ok[1], when: null }, { name: "Scout_1.b", agent: "pi", model: null, effort: null, when: null }]);
  expect([workerProfiles({}), workerProfiles({ workers: [] })]).toEqual([[], []]);
  const refusal = (workers) => { try { workerProfiles({ workers }); return null; } catch (e) { return [e.exit, e.message]; } };
  for (const [workers, message] of [
    [[{ name: "docs", agent: "claude", model: "opus" }, { name: "DOCS", agent: "agy" }], "workers.DOCS: the name is taken twice (names ignore case)"],
    [[{ name: "x", agent: "codex", model: "opus" }], 'workers.x: model "opus" belongs to claude, not codex'],
    [[{ name: "x", agent: "claude" }], 'workers.x.model: claude needs a model, e.g. "opus"'],
    [[{ name: "x", agent: "claude", model: "opus", effort: "xhigh" }], 'workers.x.effort "xhigh" is not a level of claude: pick low|medium|high|max'],
    [[{ name: "x", agent: "gemini" }], 'workers.x.agent must be agy|claude|codex|pi, got "gemini"'],
    [[{ name: "", agent: "agy" }], "workers[0].name must be 1-32 letters"],
    [[{ name: "a".repeat(33), agent: "agy" }], "workers[0].name must be 1-32 letters"],
    [[{ name: "-x", agent: "agy" }], "workers[0].name must be 1-32 letters"],
    [[{ name: "x", agent: "agy", when: "w".repeat(161) }], "workers.x.when must be at most 160 characters, got 161"],
    [[{ name: "x", agent: "agy", model: 7 }], "workers.x.model must be a string"],
    [["agy"], "workers[0] must be an object"],
    [{ docs: {} }, "workers must be an array"],
  ]) expect(refusal(workers)).toEqual([2, expect.stringContaining(message)]);
  expect(workerProfiles({ workers: [{ name: "x", agent: "agy", when: "w".repeat(160) }] })[0].when).toHaveLength(160);
  const r = rig({ config: { workers: [{ name: "docs", agent: "claude" }] } });
  expect(() => readConfig(r.path)).toThrow("config " + r.path + ": workers.docs.model: claude needs a model");
});

test("resolveWorkerProfile: the named profile whatever its case, else Exit 2 naming the ones the file has", () => {
  const config = { workers: [{ name: "docs", agent: "claude", model: "sonnet", effort: "low", when: "docs" }, { name: "Deep", agent: "codex", model: "gpt-5" }] };
  const r = rig({ config });
  expect(resolveWorkerProfile("docs", { env: r.env })).toEqual({ name: "docs", agent: "claude", model: "sonnet", effort: "low", when: "docs" });
  expect(resolveWorkerProfile("deep", { env: r.env, config })).toEqual({ name: "Deep", agent: "codex", model: "gpt-5", effort: null, when: null });
  const err = (name, env, cfg) => { try { resolveWorkerProfile(name, { env, config: cfg }); return null; } catch (e) { return [e.exit, e.message]; } };
  expect(err("nope", r.env)).toEqual([2, 'unknown worker profile "nope": config ' + r.path + " has docs, Deep"]);
  const none = rig();
  expect(err("docs", none.env)).toEqual([2, 'unknown worker profile "docs": config ' + none.path + " has none; add one under workers, or in Settings"]);
});

test("readWebConfig and saveWebConfig: workers round-trip whole, in order, beside every other key of the file", () => {
  const r = rig({ config: { lead: { agent: "agy" }, auto: { wip: 3 }, decision: { provider: "off" }, extra: { kept: true } } });
  expect(readWebConfig(r.env).workers).toEqual([]);
  const view = saveWebConfig(r.env, { workers: [{ name: "docs", agent: "claude", model: "sonnet", effort: "", when: " small fixes " }, { name: "race", agent: "agy", model: "", effort: "high" }] });
  expect(view.workers).toEqual([{ name: "docs", agent: "claude", model: "sonnet", effort: null, when: "small fixes" }, { name: "race", agent: "agy", model: null, effort: "high", when: null }]);
  expect(r.saved()).toEqual({ lead: { agent: "agy" }, auto: { wip: 3 }, decision: { provider: "off" }, extra: { kept: true },
    workers: [{ name: "docs", agent: "claude", model: "sonnet", when: "small fixes" }, { name: "race", agent: "agy", effort: "high" }] });
  expect(readWebConfig(r.env)).toEqual(view);
  expect(() => saveWebConfig(r.env, { workers: [{ name: "docs", agent: "claude", model: "opus" }, { name: "Docs", agent: "agy" }] })).toThrow("workers.Docs: the name is taken twice");
  expect(r.saved().workers).toHaveLength(2);
  saveWebConfig(r.env, { workers: null });
  expect(r.saved()).toEqual({ lead: { agent: "agy" }, auto: { wip: 3 }, decision: { provider: "off" }, extra: { kept: true } });
});

test("workers[].skills: up to 10 absolute or ~/ paths; anything else is refused by name, and none is the same as no field", () => {
  const of = (skills) => workerProfiles({ workers: [{ name: "x", agent: "agy", skills }] })[0], bare = workerProfiles({ workers: [{ name: "x", agent: "agy" }] })[0];
  expect(of([" /opt/a.md ", "~/b c.md"]).skills).toEqual(["/opt/a.md", "~/b c.md"]);
  expect(of(Array(10).fill("/a")).skills).toHaveLength(10);
  for (const none of [undefined, null, []]) expect(of(none)).toStrictEqual(bare);
  const shape = "must be a file path, absolute or starting with ~/";
  for (const [skills, message] of [["/a", "workers.x.skills must be an array"], [{}, "workers.x.skills must be an array"], [Array(11).fill("/a"), "workers.x.skills takes at most 10 paths, got 11"],
    [["/a", ""], "workers.x.skills[1] " + shape], [["  "], shape], [[7], shape], [[null], shape], [["a/b.md"], shape], [["~"], shape], [["~other/a.md"], shape], [["/a\0b"], shape], [["/a\nb"], shape]]) {
    let got = null;
    try { of(skills); } catch (e) { got = [e.exit, e.message]; }
    expect([skills, got]).toEqual([skills, [2, expect.stringContaining(message)]]);
  }
});

test("workers[].skills shows in every view and survives a save: left out keeps them, [] clears them", async () => {
  const skills = ["~/s/one.md", "/opt/two.md"], reviewer = { name: "reviewer", agent: "agy", skills }, r = rig({ clis: ["agy"], config: { workers: [reviewer] } });
  expect((await r.loomr("config")).out).toContain("profile reviewer · agy · skills ~/s/one.md, /opt/two.md\n");
  const schema = JSON.parse((await r.loomr("config", "--schema", "--json")).out);
  expect([schema.current.workers, schema.sections.workers.shape[0].skills]).toEqual([[reviewer], ["path"]]);
  expect((await r.loomr("config", "--schema")).out).toContain("skills: at most 10 files");
  saveWebConfig(r.env, { workers: readWebConfig(r.env).workers });
  expect(r.saved().workers).toEqual([reviewer]);
  saveWebConfig(r.env, { lead: { agent: "agy" } });
  expect(r.saved().workers).toEqual([reviewer]);
  saveWebConfig(r.env, { workers: [{ name: "other", agent: "agy" }, { name: "Reviewer", agent: "agy", when: "reviews" }] });
  expect(r.saved().workers).toEqual([{ name: "other", agent: "agy" }, { name: "Reviewer", agent: "agy", when: "reviews", skills }]);
  const applied = await run(["config", "apply"], { env: r.env, stdin: () => JSON.stringify({ workers: [{ name: "reviewer", agent: "agy", skills: ["/opt/new.md"] }] }) });
  expect([applied.code, r.saved().workers[0].skills]).toEqual([0, ["/opt/new.md"]]);
  expect(() => saveWebConfig(r.env, { workers: [{ name: "reviewer", agent: "agy", skills: ["new.md"] }] })).toThrow("workers.reviewer.skills[0] must be a file path");
  saveWebConfig(r.env, { workers: [{ name: "reviewer", agent: "agy", skills: [] }] });
  expect(r.saved().workers).toEqual([{ name: "reviewer", agent: "agy" }]);
});

test("workers[].auto: true or false only; it shows in every view, a save that leaves it out keeps it, and false turns it off", async () => {
  const of = (auto) => workerProfiles({ workers: [{ name: "x", agent: "agy", auto }] })[0], bare = workerProfiles({ workers: [{ name: "x", agent: "agy" }] })[0];
  expect(of(true).auto).toBe(true);
  for (const off of [undefined, null, false]) expect(of(off)).toStrictEqual(bare);
  for (const wrong of ["true", "", 1, 0, [], {}]) {
    let got = null;
    try { of(wrong); } catch (e) { got = [e.exit, e.message]; }
    expect([wrong, got]).toEqual([wrong, [2, "workers.x.auto must be true or false, got " + JSON.stringify(wrong)]]);
  }
  const reviewer = { name: "reviewer", agent: "agy", skills: ["/opt/a.md"], auto: true }, r = rig({ clis: ["agy"], config: { workers: [reviewer] } });
  expect((await r.loomr("config")).out).toContain("profile reviewer · agy · skills /opt/a.md · auto\n");
  const schema = JSON.parse((await r.loomr("config", "--schema", "--json")).out);
  expect([schema.current.workers, schema.sections.workers.shape[0].auto]).toEqual([[reviewer], "boolean"]);
  expect((await r.loomr("config", "--schema")).out).toContain("auto: true on the profile named reviewer");
  saveWebConfig(r.env, { workers: readWebConfig(r.env).workers });
  expect(r.saved().workers).toEqual([reviewer]);
  saveWebConfig(r.env, { workers: [{ name: "other", agent: "agy" }, { name: "Reviewer", agent: "agy" }] });
  expect(r.saved().workers).toEqual([{ name: "other", agent: "agy" }, { ...reviewer, name: "Reviewer" }]);
  const apply = (auto) => run(["config", "apply"], { env: r.env, stdin: () => JSON.stringify({ workers: [{ name: "reviewer", agent: "agy", auto }] }) });
  await expect(apply("yes")).rejects.toThrow('workers.reviewer.auto must be true or false, got "yes"');
  await apply(false);
  expect(r.saved().workers).toEqual([{ name: "reviewer", agent: "agy", skills: ["/opt/a.md"] }]);
  await apply(true);
  expect(r.saved().workers).toEqual([reviewer]);
});

test("post|dispatch --launch --worker puts the profile's skills, ~ expanded, last in the prompt; a missing one exits 2 with nothing written or started", async () => {
  const r = rig({ clis: ["agy"], config: { workers: [{ name: "reviewer", agent: "agy", skills: ["~/one.md", "/nowhere/two.md"] }, { name: "plain", agent: "agy" }] }, env: { LOOMR_NO_SANDBOX: "1" } });
  const at = ["--runtime", "hc", "--repo-dir", r.repo], post = (id, ...more) => r.loomr("post", "--repo", "app", "--title", id, "--thread", id, ...more), prompt = () => r.runs.at(-1).at(-1);
  const one = join(r.home, "one.md"), two = join(r.home, "two.md");
  await post("OLD");
  const before = logText(r.feed);
  const refused = async (go, ...paths) => { const e = await go.then(() => null, (x) => x); expect([e?.exit, e?.message]).toEqual([2, expect.stringContaining("worker profile reviewer: no readable file at " + paths.join(", ") + ";")]); };
  await refused(post("NEW", "--launch", "--worker", "reviewer", ...at), one, "/nowhere/two.md");
  await refused(r.loomr("dispatch", "OLD", "--launch", "--worker", "reviewer", ...at), one, "/nowhere/two.md");
  writeFileSync(one, "one");
  mkdirSync(two);
  writeFileSync(r.path, JSON.stringify({ workers: [{ name: "reviewer", agent: "agy", skills: ["~/one.md", "~/two.md"] }, { name: "plain", agent: "agy" }] }));
  await refused(post("NEW", "--launch", "--worker", "reviewer", ...at), two);
  expect([logText(r.feed), r.runs.length, existsSync(r.repo + "-new"), existsSync(r.repo + "-old")]).toEqual([before, 0, false, false]);
  rmSync(two, { recursive: true });
  writeFileSync(two, "two");
  expect(profileSkills({ name: "x" }, r.env)).toEqual([]);
  const tail = "\nSkills of your worker profile: read each file in full before you start, then follow it.\n- " + one + "\n- " + two;
  expect((await post("NEW", "--launch", "--worker", "reviewer", ...at)).out).toContain("worker profile reviewer: agy · skills " + one + ", " + two + "\n");
  expect(prompt().endsWith(tail)).toBe(true);
  await r.loomr("dispatch", "OLD", "--launch", "--worker", "reviewer", ...at);
  expect(prompt().endsWith(tail)).toBe(true);
  await post("PLAIN", "--launch", "--worker", "plain", ...at);
  expect(prompt()).not.toContain("Skills of your worker profile");
});

test("loomr config lists the worker profiles, one line each", async () => {
  const r = rig({ clis: ["claude"], config: { workers: [{ name: "docs", agent: "claude", model: "sonnet", effort: "low", when: "docs and small fixes" }, { name: "scout", agent: "agy" }] } });
  const out = (await r.loomr("config")).out;
  expect(out).toContain("profile docs · claude:sonnet:low · docs and small fixes\nprofile scout · agy\n");
  expect(JSON.parse((await r.loomr("config", "--json")).out).workers.map((w) => w.name)).toEqual(["docs", "scout"]);
});

test("loomr config --schema names every agent, effort level, decision provider and wire format from the code, and its examples pass loomr config apply", async () => {
  const r = rig({ clis: ["claude", "codex"], config: { lead: { agent: "agy", effort: "xhigh" }, workers: [{ name: "docs", agent: "claude", model: "sonnet", when: "docs" }], note: "mine" } });
  const s = JSON.parse((await r.loomr("config", "--schema", "--json")).out), text = (await r.loomr("config", "--schema")).out;
  expect([...s.agents].sort()).toEqual([...new Set([...ROLES.lead.order, ...ROLES.worker.order])].sort());
  expect([s.efforts, s.providers.map((p) => p.name), s.apiFormats]).toEqual([EFFORT_LEVELS, PROVIDER_NAMES, API_FORMATS]);
  expect(Object.keys(s.sections)).toEqual(["lead", "worker", "workers", "decision"]);
  expect([s.sections.lead.shape.agent, s.sections.workers.shape[0].agent, s.sections.decision.shape.provider, s.sections.decision.shape.api_format]).toEqual([s.agents, s.agents, ["off", ...PROVIDER_NAMES], API_FORMATS]);
  for (const a of s.agents) expect(text).toContain(a + " " + EFFORT_LEVELS[a].join("|"));
  for (const word of [...PROVIDER_NAMES, ...API_FORMATS, r.path, "loomr config apply"]) expect(text).toContain(word);
  expect([s.path, s.installed, s.models.claude, s.problem]).toEqual([r.path, ["claude", "codex"], CLAUDE_MODELS, null]);
  expect(s.current).toMatchObject({ lead: { agent: "agy", model: null, effort: "xhigh" }, workers: [{ name: "docs", agent: "claude", model: "sonnet", when: "docs" }] });
  const apply = (patch) => { const p = Bun.spawnSync([process.execPath, SRC, "config", "apply"], { env: r.env, stdin: new TextEncoder().encode(JSON.stringify(patch)) }); return [p.exitCode, p.stderr.toString()]; };
  expect(apply(s.example)).toEqual([0, ""]);
  const set = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
  expect(r.saved()).toEqual({ lead: set(s.example.lead), worker: set(s.example.worker), workers: [{ name: "docs", agent: "claude", model: "sonnet", when: "docs" }], note: "mine" });
  for (const [k, sec] of Object.entries(s.sections)) expect([k, ...apply({ [k]: sec.example })]).toEqual([k, 0, ""]);
  expect(apply(s.current)).toEqual([0, ""]);
  expect(r.saved().note).toBe("mine");
  writeFileSync(r.path, "{");
  const broken = JSON.parse((await r.loomr("config", "--schema", "--json")).out);
  expect([broken.current, broken.problem]).toEqual([null, expect.stringContaining("is not valid JSON")]);
});

test("the fleet and bot sections of an older config file are never read: whatever they hold, the file works, no view shows them, a save keeps them and apply refuses them", async () => {
  const old = { auto: { wip: "two", l0: "claude" }, bots: [{ id: "Grok!", token: "s3cret" }] }, r = rig({ clis: ["claude"], config: { ...old, lead: { agent: "claude", model: "opus" } } });
  const shown = (await r.loomr("config")).out + (await r.loomr("config", "--json")).out + (await r.loomr("config", "--schema", "--json")).out + JSON.stringify(readWebConfig(r.env));
  expect(shown).not.toMatch(/s3cret|Grok|"wip"|"l0"|"bots"|^auto /m);
  await r.loomr("config", "set", "lead.model", "sonnet");
  saveWebConfig(r.env, { worker: { agent: "agy" } });
  expect(r.saved()).toEqual({ ...old, lead: { agent: "claude", model: "sonnet" }, worker: { agent: "agy" } });
  for (const key of ["auto", "bots"]) expect(() => saveWebConfig(r.env, { [key]: old[key] })).toThrow("settings take lead, worker, workers, decision, not " + key);
});

test("formatSchema caps each agent's model line at 20 and counts the rest; configSchema keeps every model", () => {
  const many = (p, n) => Array.from({ length: n }, (_, i) => p + "-" + (i + 1));
  const models = { claude: CLAUDE_MODELS, agy: many("gemini", 100), codex: many("gpt", 20), pi: many("pi/m", 100) };
  const s = configSchema({ env: rig().env, models: { models } }), lines = formatSchema(s).split("\n");
  const line = (a) => lines.map((l) => l.slice(10)).find((l) => l.startsWith(a + " ") && l.includes(models[a][0]));
  expect(s.models).toEqual(models);
  expect(line("pi")).toBe("pi " + models.pi.slice(0, 20).join(", ") + ", ... (+80 more; run pi --list-models <search>)");
  expect(line("agy")).toBe("agy " + models.agy.slice(0, 20).join(", ") + ", ... (+80 more)");
  expect(line("codex")).toBe("codex " + models.codex.join(", "));
  expect(line("claude")).toBe("claude " + CLAUDE_MODELS.join(", "));
});

test("the contract's workspace is direct or worktree, direct when left out, and nothing else", () => {
  const base = { version: 1, critical: ["infra/"], check: "true", deliver: "true" };
  for (const workspace of ["direct", "worktree"]) expect(parseContract({ ...base, workspace }).contract.workspace).toBe(workspace);
  expect(parseContract(base)).toMatchObject({ ok: true, contract: { critical: ["infra/", CONTRACT_PATH] } });
  expect(parseContract(base).contract.workspace).toBeUndefined();
  for (const workspace of ["readonly", "", null, true, "Direct"]) expect([workspace, parseContract({ ...base, workspace })]).toEqual([workspace, { ok: false, missing: false, error: CONTRACT_PATH + " is invalid: workspace must be direct or worktree" }]);
});

test("criticalOwned: OWNS that could reach a critical path name it, whichever side is the folder, the glob or the other case", () => {
  const critical = ["infra/", "cli/confine.js", "db/*.sql", "**/secret.env"];
  for (const [owns, hit] of [[["infra/x.tf"], "infra/"], [["infra"], "infra/"], [["cli/"], "cli/confine.js"], [["cli"], "cli/confine.js"], [["CLI/Confine.js"], "cli/confine.js"], [["cli/*.js"], "cli/confine.js"], [["db/one.sql"], "db/*.sql"], [["*"], "infra/"], [["../x"], "infra/"], [["./"], "infra/"]]) expect([owns, criticalOwned(owns, critical)]).toEqual([owns, hit]);
  for (const owns of [["src/"], ["cli/feed.js"], ["cli/f*.js"], ["db/readme.md"], ["infrared/x"]]) expect([owns, criticalOwned(owns, critical.slice(0, 3))]).toEqual([owns, null]);
});

test("workers[].worktree: true or false only; only false is kept and shown, and a save with true, or that leaves it out, gives the worktree back", async () => {
  const of = (worktree) => workerProfiles({ workers: [{ name: "x", agent: "agy", worktree }] })[0], bare = workerProfiles({ workers: [{ name: "x", agent: "agy" }] })[0];
  expect(of(false)).toStrictEqual({ ...bare, worktree: false });
  for (const on of [undefined, null, true]) expect(of(on)).toStrictEqual(bare);
  for (const wrong of ["false", "", 1, 0, [], {}]) {
    let got = null;
    try { of(wrong); } catch (e) { got = [e.exit, e.message]; }
    expect([wrong, got]).toEqual([wrong, [2, "workers.x.worktree must be true or false, got " + JSON.stringify(wrong)]]);
  }
  const reader = { name: "reader", agent: "agy", worktree: false }, r = rig({ clis: ["agy"], config: { workers: [reader] } });
  expect((await r.loomr("config")).out).toContain("profile reader · agy · no worktree\n");
  const schema = JSON.parse((await r.loomr("config", "--schema", "--json")).out);
  expect([schema.current.workers, schema.sections.workers.shape[0].worktree]).toEqual([[reader], "boolean"]);
  expect((await r.loomr("config", "--schema")).out).toContain("worktree: false starts its workers in the repo's main checkout");
  saveWebConfig(r.env, { workers: readWebConfig(r.env).workers });
  expect(r.saved().workers).toEqual([reader]);
  for (const back of [{ worktree: true }, {}, { worktree: null }]) {
    saveWebConfig(r.env, { workers: [reader] });
    expect(r.saved().workers).toEqual([reader]);
    saveWebConfig(r.env, { workers: [{ name: "reader", agent: "agy", ...back }] });
    expect(r.saved().workers).toEqual([{ name: "reader", agent: "agy" }]);
  }
});
