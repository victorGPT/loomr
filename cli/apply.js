// loomr apply: an approved multi-step plan becomes autonomous goals, one intent per step, in one append. The whole plan is
// checked first, and a plan with any fault posts nothing. A step's id is local to the plan; needs go into the log as thread ids.
import { AUTO_TIERS, Exit, LEAD_ROLE, appendEvents, externalize, foldThreads, makeEvent, newEventId, readEvents } from "./ledger.js";
import { oneLine } from "../mods/spec01-panel/panel.js";
import { parseOwns } from "./kernel.js";

const PLAN_KEYS = new Set(["repo", "steps"]), STEP_KEYS = new Set(["id", "title", "body", "tier", "owns", "needs"]);
const refuse = (why) => { throw new Exit(2, "plan refused: " + why); };
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isText = (x) => typeof x === "string" && x.trim() !== "";
const isTexts = (x) => Array.isArray(x) && x.every(isText);
// A misspelled key would silently drop a dependency or a scope, so an unknown one is a fault.
const onlyKeys = (o, keys, what) => { for (const k of Object.keys(o)) if (!keys.has(k)) refuse(what + " has an unknown key: " + k); };

function parseStep(step, at) {
  if (!isObject(step)) refuse("step " + at + " is not an object");
  if (!isText(step.id)) refuse("step " + at + " needs a non-empty id");
  const { id, title, body = null, tier = "L0", owns = [], needs = [] } = step, what = "step " + id;
  onlyKeys(step, STEP_KEYS, what);
  if (!isText(title)) refuse(what + " needs a non-empty title");
  if (body !== null && typeof body !== "string") refuse(what + ": body must be a string");
  if (!AUTO_TIERS.includes(tier)) refuse(what + ": tier must be " + AUTO_TIERS.join("|"));
  if (!isTexts(owns)) refuse(what + ": owns must be an array of paths");
  if (!isTexts(needs)) refuse(what + ": needs must be an array of step ids or threads");
  const paths = parseOwns({ owns });
  if (tier !== "L2" && !paths.length) refuse(what + " is " + tier + " and must declare owns, or the kernel would refuse every change");
  return { id, title, body, tier, owns: paths, needs: [...new Set(needs)] };
}

// The steps with every need before what needs it, otherwise in the plan's own order.
function inOrder(steps) {
  const left = new Map(steps.map((s) => [s.id, s])), out = [], waits = (s) => s.needs.find((id) => left.has(id));
  while (left.size) {
    const next = [...left.values()].find((s) => waits(s) === undefined);
    if (!next) {
      const path = [];
      let id = left.keys().next().value;
      for (; !path.includes(id); id = waits(left.get(id))) path.push(id);
      refuse("needs form a cycle: " + [...path.slice(path.indexOf(id)), id].join(" -> "));
    }
    left.delete(next.id); out.push(next);
  }
  return out;
}

// Everything that can be judged without the log: {repo, steps}, the steps in the order they are posted.
export function parsePlan(text, repoFlag = null) {
  let plan;
  try { plan = JSON.parse(text); } catch (e) { refuse("not valid JSON: " + e.message); }
  if (!isObject(plan)) refuse("it must be an object with repo and steps");
  onlyKeys(plan, PLAN_KEYS, "the plan");
  const repo = repoFlag ?? plan.repo;
  if (!isText(repo)) refuse("it names no repo: set repo, or pass --repo");
  if (!Array.isArray(plan.steps) || !plan.steps.length) refuse("steps must be a non-empty array");
  const steps = plan.steps.map((s, i) => parseStep(s, i + 1)), seen = new Set();
  for (const { id } of steps) { if (seen.has(id)) refuse("duplicate step id: " + id); seen.add(id); }
  return { repo, steps: inOrder(steps) };
}

// [{alias, thread, tier, needs, owns}]: each step with its thread id and its needs as thread ids. idFor(step, taken) names a thread.
function bind(steps, events, idFor) {
  const known = new Set(foldThreads(events).map((t) => t.thread)), taken = new Set(known), threads = new Map();
  for (const s of steps) { const id = idFor(s, taken); taken.add(id); threads.set(s.id, id); }
  const refer = (s, ref) => {
    if (threads.has(ref) && known.has(ref)) refuse("step " + s.id + " needs " + ref + ", which is both a step and an existing thread: rename the step");
    return threads.get(ref) ?? (known.has(ref) ? ref : refuse("step " + s.id + " needs " + ref + ", which is neither a step of the plan nor an existing thread"));
  };
  return steps.map((s) => ({ alias: s.id, thread: threads.get(s.id), tier: s.tier, needs: s.needs.map((ref) => refer(s, ref)), owns: s.owns }));
}
// An id holds a millisecond and two random hex digits, too few for a batch made within one millisecond: count on until one is free.
const freshId = (now) => (_, taken) => { for (let at = now; ; at++) { const id = "t" + newEventId(at).slice(1, 11); if (!taken.has(id)) return id; } };

// {ok, repo, created}; with dryRun {ok, repo, dryRun, planned}, where <id> stands for the thread a step would get.
export async function applyPlan({ text, repo: repoFlag = null, file, author, terminal = null, now = Date.now(), dryRun = false }) {
  const { repo, steps } = parsePlan(text, repoFlag);
  if (dryRun) return { ok: true, repo, dryRun: true, planned: bind(steps, await readEvents(file), (s) => "<" + s.id + ">") };
  let created;
  await appendEvents(file, async (events) => {
    created = bind(steps, events, freshId(now));
    return Promise.all(steps.map(async ({ title, body, tier, owns }, i) => makeEvent({
      author, terminal, kind: "intent", role: LEAD_ROLE, thread: created[i].thread, repo, title, needs: created[i].needs, tier, owns: owns.length ? owns : null, ...(await externalize(file, { body })),
    }, now)));
  });
  return { ok: true, repo, created };
}

export function formatApply({ repo, dryRun, planned, created }) {
  const rows = planned ?? created, count = rows.length + (rows.length === 1 ? " step" : " steps");
  return [
    dryRun ? "would apply " + count + " to " + repo + " (dry run, nothing written)" : "applied " + count + " to " + repo,
    ...rows.map((r, i) => "  " + [i + 1 + ".", oneLine(r.alias), ...(dryRun ? [] : [r.thread]), r.tier, r.needs.length && "needs:" + r.needs.join(","), r.owns.length && "owns:" + r.owns.join(",")].filter(Boolean).join(" ")),
  ].join("\n") + "\n";
}
