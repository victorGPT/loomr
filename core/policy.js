import { CRITICAL, DOCS, matchesCritical } from "./contract.js";

export const HIGH_RISK = ["cli/serve.js", "cli/orch-bridge.js", "cli/db.js", "web/src/chat.jsx", "web/src/data.js",
  "core/ledger.js", "cli/guard.js", "cli/ledger.js", "cli/commands.js", "cli/review-gate.js", "cli/launch.js", "cli/notify-queue.js", "cli/main.js", "cli/feed.js",
  "bunfig.toml", "package.json", "bun.lock", "tsconfig.json", "jsconfig.json", ".env*"];
export const BUILT = "web/dist/index.html";
export const LIMITS = { changed: 300, testsDeleted: 100 };

export const criticalFiles = (files, patterns = CRITICAL) => files.filter((f) => matchesCritical(f, patterns));
const isDocs = (f) => DOCS.some((re) => re.test(f));

export function classifyFiles(files) {
  if (criticalFiles(files).length) return "critical";
  if (files.length && files.every(isDocs)) return "docs";
  return "standard";
}

function risksOf(stats) {
  const risky = criticalFiles(stats.map((s) => s.path), HIGH_RISK), changed = stats.reduce((n, s) => n + (s.path === BUILT ? 0 : s.added + s.deleted), 0);
  const cut = stats.reduce((n, s) => n + (matchesCritical(s.path, ["tests/"]) ? s.deleted : 0), 0);
  const uncounted = stats.filter((s) => s.added === null).map((s) => s.path);
  return [risky.length && "high-risk: " + risky.join(", "), uncounted.length && "git counts no lines in " + uncounted.join(", "), changed >= LIMITS.changed && changed + " lines changed, the limit is " + LIMITS.changed,
    cut >= LIMITS.testsDeleted && cut + " lines deleted under tests/, the limit is " + LIMITS.testsDeleted].filter(Boolean);
}

export function evaluatePolicy(stats) {
  const files = stats.map((s) => s.path), tier = classifyFiles(files);
  if (tier === "critical") return { tier, review: "required", reasons: criticalFiles(files).map((f) => f + " is in the critical set"), files };
  if (tier === "docs") return { tier, review: "skip", reasons: ["every path is docs"], files };
  const risks = risksOf(stats);
  if (risks.length) return { tier, review: "required", reasons: risks, files };
  return { tier, review: "skip", reasons: [files.length ? "code paths changed, none high-risk, under the size limits" : "empty diff: no path to call docs"], files };
}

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

export const formatPolicy = (p) => ["tier " + p.tier, "review " + p.review, ...p.reasons.map((r) => "reason " + r), ...p.files.map((f) => "file " + f)].join("\n") + "\n";
