import { expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { leadExec } from "../cli/guard.js";
import { rng } from "./histories.js";

const num = (k) => { const v = process.env[k]; if (!v) return null; const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(k + " must be a whole number from 1, got " + v); return n; };
const SEED0 = num("LOOMR_PROP_SEED") ?? 1, ROUNDS = num("LOOMR_PROP_ROUNDS"), DEFAULTS = SEED0 === 1 && ROUNDS === null, LIMIT_MS = 60_000 + (ROUNDS ?? 0) * 2000;
const dice = (seed) => { const r = rng(seed), int = (n) => Math.floor(r() * n), pick = (xs) => xs[int(xs.length)]; return { int, pick, chance: (p) => r() < p, weigh: (table) => { let at = r() * Object.values(table).reduce((a, b) => a + b); for (const [k, w] of Object.entries(table)) if ((at -= w) < 0) return k; return Object.keys(table)[0]; } }; };
class Broken extends Error { constructor(kind, detail) { super(kind + ": " + detail); this.kind = kind; } }
const hold = (ok, kind, detail) => { if (!ok) throw new Broken(kind, typeof detail === "string" ? detail : JSON.stringify(detail)); };
const outcome = async (play, ops, saw) => { try { await play(ops, saw); return null; } catch (e) { return { kind: e.kind ?? "threw", why: e.kind ? e.message : e.stack }; } };
async function shrink(ops, still) {
  for (let size = Math.ceil(ops.length / 2); size >= 1; ) {
    let cut = false;
    for (let i = 0; i < ops.length && ops.length > 1; ) { const less = ops.toSpliced(i, size); if (less.length && await still(less)) { ops = less; cut = true; } else i += size; }
    if (size > 1) size = Math.floor(size / 2); else if (!cut) break;
  }
  return ops;
}
async function sweep(name, { rounds, steps, draw, play, reaches }) {
  const reached = new Set(), saw = (what) => reached.add(what), history = (n) => { const d = dice(n); return Array.from({ length: steps }, () => draw(d)); };
  for (let n = SEED0; n < SEED0 + (ROUNDS ?? rounds); n++) {
    let said = await outcome(play, history(n), saw);
    if (!said) continue;
    const least = await shrink(history(n), async (ops) => { const r = await outcome(play, ops, () => {}); if (r?.kind !== said.kind) return false; said = r; return true; });
    throw new Error([name + ": seed " + n + " breaks " + said.why, "smallest history, " + least.length + " of " + steps + " operations:", ...least.map((op, i) => "  " + (i + 1) + ". " + JSON.stringify(op)),
      "rerun: LOOMR_PROP_SEED=" + n + " LOOMR_PROP_ROUNDS=1 bun test tests/guard-fuzz.test.js -t " + JSON.stringify(name)].join("\n"));
  }
  if (DEFAULTS) expect(reaches.filter((what) => !reached.has(what))).toEqual([]);
}

const DECLARED = { js: ["scripts/release.ts", "scripts/prod-approve.ts"], py: ["scripts/ops.py"] }, OTHER = { js: ["scripts/other.ts", "other.mjs", "sub/x.ts"], py: ["scripts/other.py"] }, LINKS = { js: ["scripts/alias.ts", "scripts/stray.ts"], py: ["scripts/alias.py"] };
const RUNNERS = [["node", "js"], ["/opt/bin/node", "js"], ["bun", "js"], ["tsx", "js"], ["python3", "py"], ["python3.12", "py"]];
const SAFE_FLAGS = { js: ["--no-warnings", "--experimental-strip-types", "--enable-source-maps", "--trace-uncaught", "--max-old-space-size=4096"], py: ["-u", "-B", "-I", "-uB"] };
const SWALLOWS = { js: ["-u", "-r", "-I", "--import", "--require", "--preload", "--import=./other.mjs", "--cwd=sub", "--test"], py: ["-m", "-W", "-X", "--no-warnings"] };
const WORDS = { js: ["run", "test", "eval", "pytest", "x", "build"], py: ["pytest", "-m pytest", "test"] };
const SAFE_ARGS = ["PATH=/usr/local/bin", "NODE_OPTIONS=foo", '--reason="PATH=/usr/local/bin"', "BASH_ENV=x", "--manual-ok=0001_foo.sql", "0001_foo.sql", "sub/x.ts", "run", "test", "--test", "-e prod", "-u", "'a b; c & d'", "a\\ b"];
const SAFE_ENV = ["FOO=bar", "CI=1", "FOO='a b'", 'MY_PATH="/x y"', "NODE_ENV=production"];
const LOADERS = ["NODE_OPTIONS", "NODE_PATH", "BUN_OPTIONS", "BUN_INSPECT_PRELOAD", "BASH_ENV", "ENV", "ZDOTDIR", "PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP"];
const VALUES = ["./scripts/other.ts", "'--import ./other.mjs'", '"--import=./other.mjs"', "'--no-warnings\n--import=./other.mjs'", "./bin:$PATH", "x"];
const SPELL = {
  raw: (s) => s, single: (s) => "'" + s + "'", double: (s) => '"' + s + '"',
  spliced: (s) => s.slice(0, 2) + '""' + s.slice(2), halves: (s) => '"' + s.slice(0, 2) + "\"'" + s.slice(2) + "'", escaped: (s) => s.slice(0, 2) + "\\" + s.slice(2),
};
const PLACE = { plain: (p) => p, dotted: (p) => "./" + p, absolute: (p, repo) => join(repo, p) };
const single = (s) => "'" + s.replaceAll("'", "'\\''") + "'", double = (s) => '"' + s.replace(/[\\"$`]/g, "\\$&") + '"';
const WRAPS = {
  "sh -c": (c) => "sh -c " + single(c), "bash -lc": (c) => "bash -lc " + double(c), "zsh -c": (c) => "zsh -c " + single(c),
  before: (c) => "git status && " + c, named: (c) => "git log --grep NODE_OPTIONS=foo; " + c, after: (c) => c + " && loomr brief", harness: (c) => c + " && ./scripts/harness.sh check", redirect: (c) => c + " 2>&1",
};
const VIA = {
  prefix: (n, v) => ({ assign: n + "=" + v }), append: (n, v) => ({ assign: n + "+=" + v }), env: (n, v) => ({ env: "env " + n + "=" + v }),
  export: (n, v) => ({ first: "export " + n + "=" + v }), declare: (n, v) => ({ first: "declare -x " + n + "=" + v }), typeset: (n, v) => ({ first: "typeset -x " + n + "=" + v }), assigned: (n, v) => ({ first: n + "=" + v }),
};
const SHELL_NAMES = new Set(["prefix", "append", "assigned"]);
const BESIDE = [(c) => c + " && node scripts/other.ts", (c) => c + "; bun test", (c) => "npm test && " + c, (c) => c + " | node other.mjs", (c) => "pytest; " + c, (c) => c + " $(bun test)", (c) => "sh -c 'bun scripts/other.ts' && " + c];

const drawPart = ({ pick, int, weigh, chance }) => {
  const part = weigh({ run: 5, flag: 3, arg: 5, env: 3, wrap: 4, ...(chance(0.4) && { attack: 3 }) }), n = int(60);
  if (part === "run") return { part, runner: pick(RUNNERS), n, place: pick(Object.keys(PLACE)), spell: pick(Object.keys(SPELL)) };
  if (part === "flag") return { part, n };
  if (part === "arg") return { part, text: pick(SAFE_ARGS) };
  if (part === "env") return { part, text: pick(SAFE_ENV), how: pick(["prefix", "env", "timeout"]) };
  if (part === "wrap") return { part, how: pick(Object.keys(WRAPS)) };
  const kind = weigh({ loader: 6, undeclared: 2, link: 1, swallow: 3, word: 3, beside: 2, "repo runner": 1 });
  if (kind !== "loader") return { part, kind, n };
  const via = pick(Object.keys(VIA));
  return { part, kind, via, name: pick(LOADERS), value: pick(VALUES), spell: SHELL_NAMES.has(via) ? "raw" : pick(Object.keys(SPELL)) };
};

function commandOf(parts, repo) {
  const last = parts.findLast((p) => p.part === "run") ?? { runner: RUNNERS[0], n: 0, place: "plain", spell: "raw" }, [bin, lang] = last.runner, at = (list, n) => list[n % list.length];
  const attacks = parts.filter((p) => p.part === "attack"), of = (kind) => attacks.filter((a) => a.kind === kind), loaders = of("loader").map((a) => VIA[a.via](SPELL[a.spell](a.name), a.value));
  const envs = parts.filter((p) => p.part === "env"), stray = of("undeclared").at(-1), link = of("link").at(-1);
  const file = link ? at(LINKS[lang], link.n) : stray ? at(OTHER[lang], stray.n) : at(DECLARED[lang], last.n);
  const words = [
    ...envs.filter((e) => e.how === "prefix").map((e) => e.text), ...loaders.map((l) => l.assign),
    ...(envs.some((e) => e.how === "timeout") ? ["timeout 60"] : []), ...envs.filter((e) => e.how === "env").map((e) => "env " + e.text), ...loaders.map((l) => l.env),
    of("repo runner").length ? (lang === "js" ? "bin/node" : "bin/python3") : bin,
    ...parts.filter((p) => p.part === "flag").map((p) => at(SAFE_FLAGS[lang], p.n)), ...of("swallow").map((a) => at(SWALLOWS[lang], a.n)), ...of("word").map((a) => at(WORDS[lang], a.n)),
    SPELL[last.spell](PLACE[last.place](file, repo)), ...parts.filter((p) => p.part === "arg").map((p) => p.text),
  ].filter(Boolean);
  let command = [...loaders.map((l) => l.first).filter(Boolean), words.join(" ")].join("; ");
  for (const p of parts) if (p.part === "wrap") command = WRAPS[p.how](command); else if (p.kind === "beside") command = at(BESIDE, p.n)(command);
  return { command, attacks, bin, wraps: parts.filter((p) => p.part === "wrap") };
}

function leadRepo() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "guard-fuzz-"))), repo = join(home, "app"), put = (p, text = "") => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), text); };
  const git = (...a) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); };
  const words = [...new Set(Object.values(WORDS).flat())].filter((w) => !w.startsWith("-")), scripts = [...Object.values(DECLARED).flat(), "scripts/alias.ts", "scripts/alias.py", ...words];
  for (const p of [...Object.values(DECLARED).flat(), ...Object.values(OTHER).flat(), ...words, "scripts/harness.sh", "0001_foo.sql", "bin/node", "bin/python3"]) put(p);
  symlinkSync("other.ts", join(repo, "scripts/alias.ts")); symlinkSync("other.ts", join(repo, "scripts/stray.ts")); symlinkSync("other.py", join(repo, "scripts/alias.py"));
  put(".loomr/contract.json", JSON.stringify({ version: 1, critical: [], check: "true", deliver: "true", lead_scripts: scripts }));
  git("init", "-q", "--template=", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "c");
  return { home, repo };
}

const REFUSED = { false: ["lead_direct_exec"], true: ["lead_bg_flag", "lead_direct_exec"] };
function judge({ home, repo }) {
  return (parts, saw) => {
    const { command, attacks, bin, wraps } = commandOf(parts, repo);
    for (const background of [false, true]) {
      const said = leadExec(command, { cwd: repo, home, background }), where = background ? "background" : "foreground";
      if (attacks.length) hold(REFUSED[background].includes(said), "let_through", { where, command, said }); else hold(said === null, "refused_a_declared_script", { where, command, said });
    }
    saw(attacks.length ? "refused" : "allowed"); saw((attacks.length ? "refused " : "allowed ") + bin);
    for (const a of attacks) saw(a.kind === "loader" ? "loader by " + a.via : a.kind);
    for (const a of attacks) if (a.kind === "loader") { saw(a.name); saw("spelled " + a.spell); }
    for (const w of wraps) saw((attacks.length ? "refused in " : "allowed in ") + w.how);
  };
}

const FUZZ = "a guarded Lead runs every spelling of a declared script and no spelling of anything else, in the foreground and the background";
test(FUZZ, async () => {
  const at = leadRepo(), real = Bun.spawnSync, answers = new Map();
  const git = spyOn(Bun, "spawnSync").mockImplementation((argv) => { const key = argv.join("\0"); if (!answers.has(key)) answers.set(key, real(argv)); return answers.get(key); });
  try {
    await sweep(FUZZ, { rounds: 1000, steps: 7, draw: drawPart, play: judge(at), reaches: [
      ...["refused", "allowed"].flatMap((said) => [said, ...RUNNERS.map(([bin]) => said + " " + bin), ...Object.keys(WRAPS).map((how) => said + " in " + how)]),
      "undeclared", "link", "swallow", "word", "beside", "repo runner", ...LOADERS, ...Object.keys(VIA).map((via) => "loader by " + via), ...Object.keys(SPELL).map((s) => "spelled " + s)] });
    expect([...answers.keys()].filter((key) => !key.startsWith("git\0-C\0" + at.repo + "\0"))).toEqual([]);
  } finally { git.mockRestore(); }
}, LIMIT_MS);
