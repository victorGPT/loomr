// The trusted computing base of autonomous delivery: the one place that decides whether a worker's branch may merge with no
// human looking. verifyCandidate reads only git (main's contract included) and the thread's declared scope, never a worker's
// claim, runs main's tests on the branch through the caller's confined runner, and returns a proof bound to one commit. Keep this file small, and keep it free of state, the feed and the network (bar the optional brake).
import { CONTRACT_PATH, loadContract } from "./contract.js";
import { decide, decisionSettings, DEFAULT_TIMEOUT_MS } from "./decide.js";
import { fitManifold, isTestFile, parseNumstat, scoreAnomaly } from "./manifold.js";
import { spawnExec } from "./runtime.js";

// A path pattern: "dir/" covers everything under it; "*" alone everything; inside a path * stays in one segment, ** crosses them.
const globRe = (g) => new RegExp("^" + g.split(/(\*\*|\*)/).map((s) => (s === "**" ? ".*" : s === "*" ? "[^/]*" : s.replace(/[.+?^$\x7b}()|[\]\\]/g, "\\$&"))).join("") + "$", "s");
const covers = (p, file) => p === "*" || p === file || (p.endsWith("/") && !p.includes("*") && file.startsWith(p)) || (p.includes("*") && globRe(p.endsWith("/") ? p + "**" : p).test(file));

// --- Gate 1: policy ----------------------------------------------------------------------------------------------------
// The critical patterns are the repo's own, from its contract, and always include the contract: a worker must never auto-merge
// an edit to its own judge. A folder listed without its slash is covered whole, since a pattern that guards nothing is worse.
export const criticalFiles = (files, critical) => files.filter((f) => [...critical, CONTRACT_PATH].some((p) => covers(p, f) || f.startsWith(p + "/")));
// cli/policy.js's set. Not imported, because policy.js has a top-level await that the --bytecode binary cannot bundle;
// tests/kernel.test.js holds the two equal.
export const DOCS = [/^[^/]+\.md$/, /^docs\//, /^preview\.png$/];
export function classifyPaths(files, critical) {
  if (criticalFiles(files, critical).length) return "critical";
  return files.length && files.every((f) => DOCS.some((re) => re.test(f))) ? "docs" : "standard";
}

// --- Gate 2: capability scope ------------------------------------------------------------------------------------------
const cleanPath = (p) => String(p).trim().replace(/^\.\//, "");
// The paths a thread may change: its owns array, else the bullets under "OWNS:" in its body ("- cli/a.js (new)"), else null.
export function parseOwns(thread) {
  if (Array.isArray(thread?.owns)) return thread.owns.map(cleanPath).filter(Boolean);
  const lines = String(thread?.body ?? "").split(/\r?\n/), at = lines.findIndex((l) => /^[\s#*_]*owns[*_]*\s*(\([^)]*\))?\s*:[\s*_]*$/i.test(l));
  if (at < 0) return null;
  const out = [];
  for (const l of lines.slice(at + 1)) {
    const item = /^\s*[-*\u2022]\s+(.*)$/.exec(l)?.[1];
    if (item !== undefined) out.push(...item.split(/,\s*/).map((s) => cleanPath(/^`([^`]+)`/.exec(s.trim())?.[1] ?? s.trim().split(/\s/)[0])));
    else if (l.trim()) break;
    else if (out.length) break;
  }
  return out.filter(Boolean).length ? out.filter(Boolean) : null;
}
// Fails closed: with nothing owned (null or []), every changed file is a violation.
export function checkOwns(changedFiles, owns) {
  const violations = changedFiles.filter((f) => !(owns ?? []).some((o) => covers(cleanPath(o), f)));
  return { ok: !violations.length, violations };
}

// --- Gate 3: Goodhart ---------------------------------------------------------------------------------------------------
const ASSERT = /\b(?:expect|assert(?:\.\w+)*)\s*\(/g;
const TEST = /(?<![\w.$])(?:test|it)(?:\.(?:only|each|concurrent|serial|failing|if|skipIf|todoIf))*\s*\(/g;
const EMPTY_TEST = /(?<![\w.$])(?:test|it)\s*\(\s*(["'`])\s*\1\s*,\s*(?:async\s*)?(?:\(\s*\w*\s*\)\s*=>|function\s*\w*\s*\(\s*\w*\s*\))\s*\{\s*\}\s*\)/g;
const SKIP = /(?<![\w.$])(?:(?:test|it|describe)(?:\.\w+)*\.(?:skip|todo)\s*\(|x(?:test|it|describe)\s*\(|(?:test|it|describe)\.(?:skipIf\s*\(\s*true|if\s*\(\s*false)\b)/g;
// Checks that cannot fail: both sides the same text, or a constant held against its own truthiness.
const TAUTOLOGIES = [
  /\bexpect\s*\(\s*([^()]+?)\s*\)\s*\.(?:toBe|toEqual|toStrictEqual)\s*\(\s*\1\s*\)/g,
  /\bexpect\s*\(\s*(?:true|[1-9]\d*|"[^"\n]+"|'[^'\n]+')\s*\)\s*\.(?:toBeTruthy|toBeDefined)\s*\(\s*\)/g,
  /\bexpect\s*\(\s*(?:(?:false|0|null|undefined)\s*\)\s*\.toBeFalsy|null\s*\)\s*\.toBeNull|undefined\s*\)\s*\.toBeUndefined)\s*\(\s*\)/g,
  /\bexpect\s*\(\s*(?:true\s*\)\s*\.not\s*\.(?:toBe|toEqual)\s*\(\s*false|false\s*\)\s*\.not\s*\.(?:toBe|toEqual)\s*\(\s*true)\s*\)/g,
  /\bassert(?:\.ok)?\s*\(\s*(?:true|[1-9]\d*)\s*[,)]/g,
  /\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(\s*([^(),]+?)\s*,\s*\1\s*[,)]/g,
];

// The index after the string, template or regex literal that opens at i; -1 when a "/" opens no regex on its line.
function literalEnd(s, i) {
  const q = s[i];
  for (let j = i + 1, inClass = false; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") j++;
    else if (c === q && !inClass) return j + 1;
    else if (c === "\n" && q !== "`") return q === "/" ? -1 : j;
    else if (q === "/" && (c === "[" || c === "]")) inClass = c === "[";
    else if (q === "`" && c === "$" && s[j + 1] === "{") {
      let depth = 1;
      for (j += 2; j < s.length && depth; j++) { if ("\"'`".includes(s[j])) j = literalEnd(s, j) - 1; else if (s[j] === "{") depth++; else if (s[j] === "}") depth--; }
      j--;
    }
  }
  return q === "/" ? -1 : s.length;
}
// One version of a test file: code (comments gone), bare (string contents blanked too, same offsets) and the comments alone.
function scan(s) {
  let code = "", bare = "", notes = "";
  for (let i = 0; i < s.length;) {
    const c = s[i], two = s.slice(i, i + 2), eol = () => { const n = s.indexOf("\n", i); return n < 0 ? s.length : n; };
    // A line that starts with "* " continues a block comment that opened above the diff's context.
    if (two === "//" || (c === "*" && /[\s/]|^$/.test(s[i + 1] ?? "") && /(^|\n)[ \t]*$/.test(bare.slice(-200)))) { const end = eol(); notes += s.slice(i, end) + "\n"; i = end; continue; }
    if (two === "/*") { const n = s.indexOf("*/", i + 2), end = n < 0 ? s.length : n + 2; notes += s.slice(i, end) + "\n"; code += " "; bare += " "; i = end; continue; }
    const opens = c === '"' || c === "'" || c === "`" || (c === "/" && /(^|[(,=:[!&|?{};+\-*%<>~^\n]|\b(return|typeof|case|in|of))\s*$/.test(bare.slice(-40)));
    const end = opens ? literalEnd(s, i) : -1;
    if (end > 0) { const lit = s.slice(i, end); code += lit; bare += c + lit.slice(1, -1).replace(/[^\n]/g, " ") + (lit.length > 1 ? c : ""); i = end; continue; }
    code += c; bare += c; i++;
  }
  return { code, bare, notes };
}
const count = (s, re) => s.match(re)?.length ?? 0;
function measure(text) {
  const { code, bare, notes } = scan(text), lineAt = (i) => code.slice(code.lastIndexOf("\n", i) + 1, (code.indexOf("\n", i) + 1 || code.length + 1) - 1).trim();
  return {
    tests: count(bare, TEST) - count(bare, EMPTY_TEST), asserts: count(bare, ASSERT), noted: count(notes, ASSERT),
    skips: [...bare.matchAll(SKIP)].map((m) => lineAt(m.index)),
    tautologies: TAUTOLOGIES.flatMap((re) => [...code.matchAll(re)]).filter((m) => bare.startsWith(m[0].slice(0, 6), m.index)).map((m) => m[0].replace(/\s+/g, "")),
  };
}
// Both versions of every file in a unified diff, as far as its context shows them. Hunk line counts decide what is content,
// so an added line that reads "++ b/src/x.js" cannot pose as a file header.
function diffFiles(diffText) {
  const files = [];
  let f = null, del = 0, add = 0;
  const open = (path = null) => { files.push((f = { path, deleted: false, before: [], after: [] })); del = add = 0; };
  const name = (s) => s.replace(/\t.*$/, "").replace(/^"(.*)"$/, "$1").replace(/^[ab]\//, "");
  for (const l of String(diffText ?? "").split("\n")) {
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(l), inside = del > 0 || add > 0;
    if (l.startsWith("diff --git ")) open(name(/ ("?b\/.*)$/.exec(l)?.[1] ?? ""));
    else if (!inside && l.startsWith("--- ")) { if (!f || f.before.length || f.after.length) open(); if (l !== "--- /dev/null") f.path = name(l.slice(4)); }
    else if (!inside && l.startsWith("+++ ")) { f ?? open(); if (l.startsWith("+++ /dev/null")) f.deleted = true; else f.path = name(l.slice(4)); }
    else if (!f) continue;
    else if (hunk) { del = Number(hunk[1] ?? 1); add = Number(hunk[2] ?? 1); }
    else if (!inside && l.startsWith("deleted file mode")) f.deleted = true;
    else if (l[0] === "-") { f.before.push(l.slice(1)); del--; }
    else if (l[0] === "+") { f.after.push(l.slice(1)); add--; }
    else if (l[0] === " ") { f.before.push(l.slice(1)); f.after.push(l.slice(1)); del--; add--; }
  }
  return files;
}
const fresh = (before, after) => { const left = [...before]; return after.filter((x) => { const i = left.indexOf(x); if (i >= 0) left.splice(i, 1); return i < 0; }); };
const sum = (list, pick) => list.reduce((n, x) => n + pick(x), 0);

// Did the change make the tests easier to pass? Counts run over both versions of each test file, comments and string
// contents stripped, and are compared across the whole diff, so moving a test between files is free and losing one is not.
export function checkGoodhart(diffText) {
  const files = diffFiles(diffText).filter((f) => f.path && isTestFile(f.path)).map((f) => ({ ...f, was: measure(f.before.join("\n")), is: measure(f.after.join("\n")) }));
  const tests = { before: sum(files, (f) => f.was.tests), after: sum(files, (f) => f.is.tests) };
  const assertions = { before: sum(files, (f) => f.was.asserts), after: sum(files, (f) => f.is.asserts) };
  const reasons = [], all = (side, key) => files.flatMap((f) => f[side][key]);
  for (const s of fresh(all("was", "skips"), all("is", "skips"))) reasons.push("newly skipped test: " + s.slice(0, 120));
  for (const s of fresh(all("was", "tautologies"), all("is", "tautologies"))) reasons.push("assertion that cannot fail: " + s.slice(0, 120));
  for (const f of files) if (f.is.asserts < f.was.asserts && f.is.noted > f.was.noted) reasons.push("assertion commented out in " + f.path);
  if (tests.after < tests.before) reasons.push("tests dropped from " + tests.before + " to " + tests.after);
  const gone = files.filter((f) => f.deleted && (/\.(test|spec)\.|(^|\/)smoke\.js$/.test(f.path) || f.was.tests + f.was.asserts > 0));
  const gained = sum(files.filter((f) => !f.deleted), (f) => f.is.tests - f.was.tests);
  if (gone.length && gained < Math.max(1, sum(gone, (f) => f.was.tests))) reasons.push("test file deleted without replacement tests: " + gone.map((f) => f.path).join(", "));
  if (assertions.before - assertions.after >= 2 && tests.after <= tests.before) reasons.push("assertions dropped from " + assertions.before + " to " + assertions.after + " with no test added");
  return { ok: !reasons.length, reasons, stats: { tests, assertions } };
}

// --- Gate 3b: main's tests on the branch's code -------------------------------------------------------------------------
// A test can be disarmed in endless equivalent ways (describe["skip"], an early return, a weaker matcher, a test.only beside
// it), so the counts above are only a cheap first pass. What settles it: main's own version of every test file the branch
// changed or deleted must still pass on the branch's code. The plan names them, with what references a changed helper and
// main's runner config; the caller's runTests runs it confined, since it runs the worker's code. Fails closed: with no runner,
// or a test file of a language it cannot run, the change waits for a human.
const RUNNABLE = /\.(test|spec)\.[cm]?[jt]sx?$/, FOREIGN = /(^|\/)test_[^/]*\.py$|_test\.(py|go)$|_spec\.rb$|Tests?\.(java|kt|cs)$/, RUNNER_CONFIG = ["bunfig.toml"];
async function baseTestPlan(git, base, changedFiles) {
  const atBase = (await git("ls-tree", "-r", "--name-only", "-z", base)).split("\0").filter(Boolean), had = new Set(atBase);
  const restore = changedFiles.filter((f) => had.has(f) && (isTestFile(f) || RUNNER_CONFIG.includes(f))), tests = restore.filter(isTestFile);
  const foreign = tests.filter((f) => FOREIGN.test(f));
  if (foreign.length) return { why: "it changes main's tests " + foreign.join(", ") + ", and only JS/TS tests run here" };
  const files = new Set(tests.filter((f) => RUNNABLE.test(f))), stems = tests.filter((f) => !RUNNABLE.test(f)).map((f) => f.slice(f.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "")).filter(Boolean);
  const suites = atBase.filter((f) => isTestFile(f) && RUNNABLE.test(f));
  if (stems.length && suites.length) {
    const r = await git("grep", "-l", "-z", "-F", ...stems.flatMap((s) => ["-e", s]), base, "--", ...suites).catch(() => "");
    for (const hit of r.split("\0").filter(Boolean)) files.add(hit.slice(base.length + 1));
  }
  return { base, restore, files: [...files] };
}

// --- Gate 4: the health manifold ---------------------------------------------------------------------------------------
// A change far outside the repo's usual size, or large and untested, waits for a human (cli/manifold.js has the arithmetic).
const HISTORY = ["log", "--no-merges", "-n", "80", "--format=%x00", "--numstat", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];

// --- Gate 5: the optional brake ----------------------------------------------------------------------------------------
export const BRAKE_QUESTION = {
  type: "choice",
  instructions: "An autonomous worker's branch passed every deterministic gate. From the paths, the diff stat, the title and the declared scope alone: may it merge without a human?",
  criteria: { proceed: "The change looks like what the title asks for, at a size that fits it", hold: "The change looks unrelated to the title, or far larger or riskier than it suggests" },
};
// The hold reason, or null. Only a well-formed "hold" counts: no model, an error, a timeout or a malformed answer is no brake.
async function brake({ changedFiles, diffStat, title, owns }, { env, decideFn, timeoutMs }) {
  const ask = decideFn ?? (decisionSettings(env).active ? (req) => decide(req, { env }) : null);
  if (!ask) return null;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, timeoutMs, null); });
  const input = JSON.stringify({ title, owns, changedFiles, diffStat }).slice(0, 16000);
  const r = await Promise.race([Promise.resolve().then(() => ask({ input, questions: { ship: BRAKE_QUESTION } })).catch(() => null), late]);
  clearTimeout(timer);
  return r?.ok && r.answers?.ship?.value === "hold" ? "the decision model asks for a human" : null;
}

// --- The verdict ---------------------------------------------------------------------------------------------------------
// {ok: true, proof: {branch, head, tier, changedFiles, stats, ts}} or {ok: false, gate, reason, ...}. contract: already read
// from baseRef by the caller; without it, it is read here, and a repo that has none gets no proof. Gates run in order, and
// the brake runs last, so it can turn a pass into a hold and never the reverse. Anything git cannot answer is a refusal.
// The manifold's baseline is `baseline` (null: none), else fitted from historyNumstats (one numstat text per commit), else
// from baseRef's own last commits, which the branch cannot shape. manifold: false turns that gate off.
export async function verifyCandidate({ repoDir, baseRef = "main", branch, thread, contract = null, manifold = true, baseline, historyNumstats, env = process.env, exec = spawnExec, decideFn, runTests = null, timeoutMs = DEFAULT_TIMEOUT_MS + 1000 }) {
  const no = (gate, reason, more = {}) => ({ ok: false, gate, reason, ...more });
  const git = async (...args) => { const r = await exec(["git", "-C", repoDir, "--literal-pathspecs", "-c", "core.quotePath=false", ...args]); if (r.code !== 0) throw new Error("git " + args[0] + " failed: " + String(r.stderr || r.stdout).trim().split("\n")[0]); return r.stdout; };
  const commit = async (ref) => (await git("rev-parse", "--verify", "--quiet", "--end-of-options", ref + "^{commit}")).trim();
  // The candidate controls attributes, so nothing it sets may hide a file from the diff.
  const diff = (...args) => git("diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--text", "--src-prefix=a/", "--dst-prefix=b/", ...args);
  let head, base, from, changedFiles, diffStat, diffText;
  try {
    head = await commit("refs/heads/" + branch);
    base = await commit("refs/heads/" + baseRef).catch(() => commit(baseRef));
    from = (await git("merge-base", base, head)).trim();
    changedFiles = (await diff("--name-only", "-z", from, head)).split("\0").filter(Boolean);
    diffStat = (await diff("--numstat", from, head)).trim();
    const tests = changedFiles.filter(isTestFile);
    diffText = tests.length ? await diff("--unified=1000000", from, head, "--", ...tests) : "";
  } catch (e) { return no("git", e.message); }
  if (!changedFiles.length) return no("git", branch + " changes nothing against " + baseRef);

  if (!contract) {
    const read = await loadContract(repoDir, { ref: baseRef, exec });
    if (!read.ok) return no("contract", read.error);
    contract = read.contract;
  }
  const tier = classifyPaths(changedFiles, contract.critical);
  if (tier === "critical") return no("policy", "critical tier requires human --ack-critical", { files: criticalFiles(changedFiles, contract.critical) });
  const owns = parseOwns(thread), scope = checkOwns(changedFiles, owns);
  if (!scope.ok) return no("owns", (owns ? "changed outside OWNS: " : "the thread declares no OWNS, so nothing may change: ") + scope.violations.join(", "), { violations: scope.violations });
  const tested = checkGoodhart(diffText);
  if (!tested.ok) return no("goodhart", tested.reasons.join("; "), { reasons: tested.reasons });
  if (manifold !== false) {
    try {
      if (baseline === undefined) baseline = fitManifold((historyNumstats ?? (await git(...HISTORY, base)).split("\0")).map(parseNumstat));
    } catch (e) { return no("git", e.message); }
    const { ok, reasons, metrics } = scoreAnomaly(parseNumstat(diffStat), baseline);
    if (!ok) return no("manifold", reasons.join("; "), { reasons, metrics });
  }
  let plan;
  try { plan = await baseTestPlan(git, from, changedFiles); } catch (e) { return no("git", e.message); }
  if (plan.why) return no("tests", plan.why);
  if (plan.files.length) {
    if (!runTests) return no("tests", "it changes main's tests " + plan.files.join(", ") + ", and no runner was given to run them on " + branch);
    const r = await runTests({ base: from, head, restore: plan.restore, files: plan.files });
    if (r?.code !== 0) return no("goodhart", "main's tests fail on " + branch + ": " + plan.files.join(", ") + ". A change that breaks an existing test needs a human", { output: String((r?.stdout ?? "") + (r?.stderr ?? "")).trim().slice(-4000) });
  }
  const held = await brake({ changedFiles, diffStat, title: thread?.title ?? null, owns }, { env, decideFn, timeoutMs });
  if (held) return no("decision", held);

  const lines = diffStat.split("\n").map((l) => l.split("\t")), total = (i) => sum(lines, (l) => Number(l[i]) || 0);
  return { ok: true, proof: { branch, head, tier, changedFiles, stats: { files: changedFiles.length, added: total(0), removed: total(1), ...tested.stats }, ts: new Date().toISOString() } };
}
