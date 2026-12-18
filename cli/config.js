// Which agent CLI and model the lead and the workers run. Highest first: flags, environment, the config file, then the
// first agent CLI on PATH. Only lead, post|dispatch --launch, decide and config read the file, so a broken one stops
// nothing else. The optional decision model (decision.*, cli/decide.js) is read loosely: whatever is wrong with it turns
// it off, never the lead or a launch. The "auto" section (autonomous delivery) is read by loomr auto alone.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Exit } from "./feed.js";
import { PROVIDER_NAMES, decisionSettings } from "./decide.js";

export const ROLES = {
  lead: { order: ["agy", "claude", "codex", "pi"], agentEnv: ["LOOMR_LEAD_AGENT", "LOOMR_ORCH_AGENT"], modelEnv: ["LOOMR_LEAD_MODEL"] },
  worker: { order: ["claude", "codex", "agy", "pi"], agentEnv: ["LOOMR_WORKER_AGENT"], modelEnv: ["LOOMR_WORKER_MODEL"] },
};
const AGENTS = ROLES.lead.order;
const FIELDS_OF = { lead: ["agent", "model"], worker: ["agent", "model"], decision: ["provider", "light_model", "heavy_model"] };
export const CONFIG_KEYS = Object.entries(FIELDS_OF).flatMap(([role, fields]) => fields.map((f) => role + "." + f));
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const bad = (m) => { throw new Exit(2, m); };

export const configPath = (env) => env.LOOMR_CONFIG || (env.HOME ?? "") + "/.config/loomr/config.json";

// {} when there is no file. null and "" count as unset; anything else that cannot be used is an error naming the file.
export function readConfig(path) {
  let text, data;
  try { text = readFileSync(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; bad(`cannot read config ${path}: ${e.message}`); }
  try { data = JSON.parse(text); } catch (e) { bad(`config ${path} is not valid JSON: ${e.message}`); }
  if (!isObj(data)) bad(`config ${path} must be a JSON object`);
  for (const role of Object.keys(ROLES)) {
    const r = data[role] ?? {};
    if (!isObj(r)) bad(`config ${path}: ${role} must be an object like {"agent": "claude", "model": "opus"}`);
    if (r.agent && !AGENTS.includes(r.agent)) bad(`config ${path}: ${role}.agent must be ${AGENTS.join("|")}`);
    if (r.model && typeof r.model !== "string") bad(`config ${path}: ${role}.model must be a string`);
  }
  return data;
}

// An env without PATH has no CLI on it; Bun.which would look on this process's own.
export const onPath = (env, names = AGENTS) => names.filter((a) => Bun.which(a, { PATH: env.PATH ?? "" }));

// {agent, agentFrom, model, modelFrom}. A model set beside an agent goes with that agent only: --agent codex does not
// take the "opus" the config holds for claude. An explicit --model "" is the agent's own default.
export function resolveAgent(role, { flags = {}, env, config = null }) {
  const { order, agentEnv, modelEnv } = ROLES[role], path = configPath(env);
  const file = config ?? (flags.agent !== undefined && flags.model !== undefined ? {} : readConfig(path));
  const named = (keys) => keys.find((k) => env[k]), a = named(agentEnv), m = named(modelEnv);
  const layers = [
    { agent: flags.agent, model: flags.model, agentFrom: "--agent", modelFrom: "--model" },
    { agent: env[a], model: env[m], agentFrom: a, modelFrom: m },
    { agent: file[role]?.agent || undefined, model: file[role]?.model || undefined, agentFrom: path, modelFrom: path },
  ];
  const found = onPath(env, order)[0];
  const top = layers.find((l) => l.agent !== undefined) ?? { agent: found ?? order[0], agentFrom: found ? "PATH" : "default, no agent CLI on PATH" };
  const model = layers.find((l) => l.model !== undefined && (l.agent === undefined || l.agent === top.agent));
  return { agent: top.agent, agentFrom: top.agentFrom, model: model?.model || null, modelFrom: model?.model ? model.modelFrom : null };
}

// Model names that plainly belong to one vendor. Pi runs any provider, so it is never checked; an unknown name passes.
const VENDORS = {
  claude: { re: /^(claude[-_]|(opus|sonnet|haiku)\b)/i, pick: "a Claude model" },
  agy: { re: /^gemini[-_]/i, pick: "a Gemini model" },
  codex: { re: /^(gpt-|o1|o3|o4|codex)/i, pick: "an OpenAI model" },
};
export function modelMismatch(agent, model) {
  if (!model || !VENDORS[agent]) return null;
  const owner = Object.keys(VENDORS).find((a) => VENDORS[a].re.test(model));
  return owner && owner !== agent ? `model "${model}" belongs to ${owner}, not ${agent} — pass --agent ${owner} or pick ${VENDORS[agent].pick}` : null;
}
export function checkModel({ agent, model, modelFrom }) {
  const no = modelMismatch(agent, model);
  if (no) bad(no + (modelFrom && modelFrom !== "--model" ? ` (model set by ${modelFrom})` : ""));
}

// The file's "auto" section: {wip, l0, l1}. wip: how many goals of one repo run at once. l0, l1: what a goal of that tier
// launches, one attempt per entry, each {agent, model} or "agent:model" ("claude:opus", "agy"). L2 never launches.
export const AUTO_DEFAULTS = { wip: 2, l0: [{ agent: "claude", model: "opus" }], l1: [{ agent: "claude", model: "opus" }, { agent: "agy", model: null }] };
export function autoSettings(data, path = "file") {
  const auto = data?.auto ?? {}, no = (m) => bad(`config ${path}: ${m}`);
  if (!isObj(auto)) no('auto must be an object like {"wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"]}');
  const wip = auto.wip ?? AUTO_DEFAULTS.wip;
  if (!Number.isInteger(wip) || wip < 1) no("auto.wip must be a positive integer");
  const portfolio = (key) => {
    const list = auto[key] ?? AUTO_DEFAULTS[key];
    if (!Array.isArray(list) || !list.length) no(`auto.${key} must be a non-empty array like ["claude:opus", "agy"]`);
    return list.map((x) => {
      const at = typeof x === "string" ? x.indexOf(":") : -1;
      const { agent, model } = typeof x === "string" ? { agent: at < 0 ? x : x.slice(0, at), model: at < 0 ? null : x.slice(at + 1) } : isObj(x) ? x : {};
      if (!AGENTS.includes(agent)) no(`auto.${key}: the agent must be ${AGENTS.join("|")}, got ${JSON.stringify(x)}`);
      if (model && typeof model !== "string") no(`auto.${key}: the model must be a string, got ${JSON.stringify(x)}`);
      if (agent === "claude" && !model) no(`auto.${key}: claude needs a model, e.g. "claude:opus"`);
      const mismatch = modelMismatch(agent, model);
      if (mismatch) no(`auto.${key}: ${mismatch.split(" — ")[0]}`);
      return { agent, model: model || null };
    });
  };
  return { wip, l0: portfolio("l0"), l1: portfolio("l1") };
}
export const readAutoSettings = (env) => autoSettings(readConfig(configPath(env)), configPath(env));
// For loomr config: null when the file has no auto section, and a problem instead of an error.
function autoView(config, path) {
  if (config.auto == null) return null;
  try { return { ...autoSettings(config, path), problem: null }; } catch (e) { return { problem: e.message }; }
}

export function configView(env) {
  const path = configPath(env), config = readConfig(path);
  const roles = Object.keys(ROLES).map((role) => { const r = resolveAgent(role, { env, config }); return [role, { ...r, problem: AGENTS.includes(r.agent) ? modelMismatch(r.agent, r.model) : `unknown agent "${r.agent}": pick ${AGENTS.join("|")}` }]; });
  const view = Object.fromEntries(roles);
  return { ...view, decision: decisionView(env, config, path, view.worker.agent), auto: autoView(config, path), path, installed: onPath(env) };
}
// What --launch routing would do. routes: both tiers set and the provider active; problems: what keeps it from routing.
function decisionView(env, config, path, workerAgent) {
  const { active, provider, from, keyEnv, light_model, heavy_model, reason } = decisionSettings(env, config, path);
  const problems = [...(provider && provider !== "off" && !active ? [reason] : []),
    ...(active && !(light_model && heavy_model) ? ["--launch routing needs both decision.light_model and decision.heavy_model"] : []),
    ...[light_model, heavy_model].map((m) => modelMismatch(workerAgent, m)).filter(Boolean).map((p) => "routing skips it: " + p)];
  return { provider, from, active, keyEnv, light_model, heavy_model, routes: active && Boolean(light_model && heavy_model), problems };
}
const launchName = ({ agent, model }) => agent + (model ? ":" + model : "");
// The decision and auto lines show only once something about them is set: without one, nothing changes.
export function formatConfig(view) {
  const line = (role, r) => `${role.padEnd(7)}${r.agent} (${r.agentFrom}) · model ${r.model ? `${r.model} (${r.modelFrom})` : role === "worker" && r.agent === "claude" ? "unset: claude workers need --model or worker.model" : `${r.agent}'s own default`}\n` + (r.problem ? `  ! ${r.problem}\n` : "");
  const d = view.decision, tiers = `light ${d.light_model ?? "unset"} · heavy ${d.heavy_model ?? "unset"}`;
  const decision = !d.provider && !d.light_model && !d.heavy_model ? ""
    : `decision ${d.provider ? `${d.provider} (${d.from})` : "unset"} · ${d.active ? "on" : "off, the agent decides itself"} · ${tiers}${d.routes ? " · --launch without --model routes by task" : ""}\n` + d.problems.map((p) => `  ! ${p}\n`).join("");
  const a = view.auto, auto = !a ? "" : a.problem ? `auto   off\n  ! ${a.problem}\n` : `auto   wip ${a.wip} · L0 ${a.l0.map(launchName).join(", ")} · L1 ${a.l1.map(launchName).join(", ")}\n`;
  return Object.keys(ROLES).map((role) => line(role, view[role])).join("") + decision + auto + `file   ${view.path}\nPATH   ${view.installed.join(", ") || "no agent CLI found"}\n`;
}

// Writes one key and keeps the rest of the file; "" clears it. A new agent drops the model that was set for the old one.
export function setConfig(env, key, value) {
  if (!CONFIG_KEYS.includes(key)) bad("config set takes " + CONFIG_KEYS.join(", ") + ", not " + key);
  const [role, field] = key.split(".");
  if (field === "agent" && value && !AGENTS.includes(value)) bad(`${key} must be ${AGENTS.join("|")}`);
  if (field === "provider" && value && !PROVIDER_NAMES.includes(value)) bad(`${key} must be ${PROVIDER_NAMES.join("|")}, or "" to turn the decision model off`);
  const path = configPath(env), data = readConfig(path), old = isObj(data[role]) ? data[role] : {}, next = { ...old, [field]: value };
  if (!value) delete next[field];
  const dropped = field === "agent" && old.agent !== next.agent && old.model && (old.agent || modelMismatch(value, old.model)) ? old.model : null;
  if (dropped) delete next.model;
  const no = modelMismatch(next.agent, next.model);
  if (no) bad(`${no.split(" — ")[0]} — run loomr config set ${role}.agent first`);
  writeConfig(path, { ...data, [role]: next });
  return `${value ? `set ${key} ${value}` : "cleared " + key} in ${path}\n` + (dropped ? `dropped ${role}.model ${dropped}: it was set for ${old.agent ?? "another agent"}\n` : "");
}

// The whole file at once: a temp file beside it, then a rename, so a reader never sees half of one.
function writeConfig(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  renameSync(tmp, path);
}

// The web page's Settings: the agents it can pick, lead and worker as the file sets them (null: unset, the PATH and env rules
// decide), auto as it runs (AUTO_DEFAULTS where unset). autoProblem: why the file's auto section cannot run; the page then starts from the defaults.
export function readWebConfig(env) {
  const path = configPath(env), data = readConfig(path);
  const role = (r) => ({ agent: data[r]?.agent || null, model: data[r]?.model || null });
  let auto, autoProblem = null;
  try { auto = autoSettings(data, path); } catch (e) { auto = autoSettings({}, path); autoProblem = e.message; }
  return { path, agents: AGENTS, installed: onPath(env), lead: role("lead"), worker: role("worker"), auto, autoProblem, defaults: AUTO_DEFAULTS };
}

// POST /api/config: { lead?, worker?, auto? }, each section whole. The same rules as loomr config set, a launch and loomr auto;
// every other key of the file (decision.*, anything newer) stays as it is. Nothing is written unless all of it holds.
const ROLE_KEYS = ["lead", "worker"], WEB_KEYS = [...ROLE_KEYS, "auto"];
const blank = (v) => v === null || v === undefined || (typeof v === "string" && !v.trim());
export function saveWebConfig(env, input) {
  if (!isObj(input)) bad('settings must be an object like {"lead": {...}, "worker": {...}, "auto": {...}}');
  const extra = Object.keys(input).filter((k) => !WEB_KEYS.includes(k));
  if (extra.length) bad(`settings take ${WEB_KEYS.join(", ")}, not ${extra.join(", ")}`);
  const path = configPath(env), data = readConfig(path), next = { ...data };
  for (const role of ROLE_KEYS.filter((r) => r in input)) {
    const r = input[role];
    if (!isObj(r)) bad(`${role} must be an object like {"agent": "claude", "model": "opus"}`);
    const agent = blank(r.agent) ? null : r.agent, model = blank(r.model) ? null : r.model;
    if (agent !== null && !AGENTS.includes(agent)) bad(`${role}.agent must be ${AGENTS.join("|")}, got ${JSON.stringify(agent)}`);
    if (model !== null && typeof model !== "string") bad(`${role}.model must be a string`);
    const mismatch = modelMismatch(agent, model?.trim());
    if (mismatch) bad(`${role}: ${mismatch.split(" — ")[0]}`);
    if (role === "worker" && agent === "claude" && !model) bad('worker: claude workers need a model, e.g. "opus"');
    const { agent: _a, model: _m, ...rest } = isObj(data[role]) ? data[role] : {};
    const held = { ...rest, ...(agent ? { agent } : {}), ...(model ? { model: model.trim() } : {}) };
    if (Object.keys(held).length) next[role] = held; else delete next[role];
  }
  if ("auto" in input) {
    const auto = autoSettings({ auto: input.auto ?? {} }, path), name = ({ agent, model }) => agent + (model ? ":" + model.trim() : "");
    next.auto = { ...(isObj(data.auto) ? data.auto : {}), wip: auto.wip, l0: auto.l0.map(name), l1: auto.l1.map(name) };
  }
  writeConfig(path, next);
  return readWebConfig(env);
}
