// Policy as code, the pure half: the tier a change needs from the paths it touches (the blast radius), the question an
// optional decision model answers, and the policy CLI's argv and output. cli/policy.js asks the model and runs git.
//   docs      every path is prose or the preview image: a fast gate is enough
//   standard  anything else: the full check
//   critical  a path in the hard set (core/contract.js CRITICAL): the full check and a human ack
import { CRITICAL, DOCS, matchesCritical } from "./contract.js";

export const TIERS = ["docs", "standard", "critical"];

export const criticalFiles = (files, patterns = CRITICAL) => files.filter((f) => matchesCritical(f, patterns));
const isDocs = (f) => DOCS.some((re) => re.test(f));

// Pure. An empty list is standard, never docs: an empty or merge-only diff must not buy the fast gate.
export function classifyFiles(files) {
  if (criticalFiles(files).length) return "critical";
  if (files.length && files.every(isDocs)) return "docs";
  return "standard";
}

export const ESCALATE_QUESTION = {
  type: "choice",
  instructions: "Does this change alter permissions or security boundaries, persisted data schemas, or a breaking public API?",
  criteria: {
    normal: "None of these: features, fixes, refactors, tests or docs that keep those boundaries, schemas and APIs as they are",
    escalate_critical: "Yes: it changes who may do what, how stored data is shaped, or a public API in a way callers would break on",
  },
};

export function parsePolicyArgs(args) {
  const res = { base: null, head: null, json: false, help: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-h" || a === "--help") res.help = true;
    else if (a === "--json") res.json = true;
    else if (a === "--base" || a === "--head") {
      const v = args[++i];
      if (!v || v.startsWith("--")) return { error: a + " needs a value" };
      res[a.slice(2)] = v;
    } else return { error: "unknown argument: " + a };
  }
  if (!res.help && (!res.base || !res.head)) return { error: "policy needs --base <ref> and --head <ref>" };
  return res;
}

export function formatPolicy(p) {
  return ["tier " + p.tier, "escalatedBy " + (p.escalatedBy ?? "-"), ...p.reasons.map((r) => "reason " + r),
    ...(p.decision && !p.decision.ok ? ["decision off: " + p.decision.reason] : []), ...p.files.map((f) => "file " + f)].join("\n") + "\n";
}
