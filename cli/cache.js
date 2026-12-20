// Content-addressed action cache: a verification action (a build, a suite) that passed on some inputs has passed on the same
// inputs for ever, so its receipt is filed under the SHA-256 of those inputs. An action's inputs are its closure: the path
// patterns of everything it may read. Two changes commute, so each one's proof still holds after the other lands, when no
// closure reads both. Every doubt here is a miss or an overlap, never a hit: the cost of a wrong answer is an unchecked merge.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnExec } from "./runtime.js";

// Loomr's own actions, as declared. Another repo passes its own {name: patterns}; these say nothing about its files. Each one is
// closed under import: whatever a file it covers imports, statically or not, it covers too (tests/cache.test.js walks them). So
// all three read cli/, since cli/main.js reaches every module of it, and core/, the pure kernel that cli/, web/src and mods/ all
// load (a mod loads it as its own ./core, the copy install.sh makes of core/).
export const DEFAULT_CLOSURES = {
  web: ["web/", "cli/", "core/", "skills/loomr/SKILL.md", "package.json", ".loomr/contract.json"],
  mods: ["mods/", "core/", "tests/loomr/", "tests/panel.test.mjs", "tests/panel-outline.test.mjs", "tests/stage-mod.mjs", "cli/", "web/dist/index.html", "skills/loomr/SKILL.md", "package.json", ".loomr/contract.json"],
  cli: ["cli/", "core/", "tests/", "scripts/", "mods/", "web/src/", "web/dist/index.html", "skills/loomr/SKILL.md", "package.json", ".loomr/contract.json"],
};

// What the browser smoke (web/smoke.js) reads, wider than `web`, which says which changes commute: the smoke runs the CLI and
// the server in its own process, so a change to any module they load can break it. tests/cache.test.js walks its imports.
export const ACTION_CLOSURES = {
  ...DEFAULT_CLOSURES,
  "web-smoke": ["web/", "cli/", "core/", "mods/", "skills/loomr/SKILL.md", "tests/fake-agent.js", "scripts/harness.sh", "package.json", "bunfig.toml", ".loomr/contract.json"],
};

// A pattern is a path, a folder (with or without its slash: a pattern that covers nothing would hide an input), or a glob
// where * stays in one segment and ** crosses them; "*" alone is everything. Every other character stands for itself.
const covers = (pattern, path) => {
  const p = pattern.replace(/^(\.\/)+/, "");
  return p === "*" || p === path || path.startsWith(p.endsWith("/") ? p : p + "/") || (p.includes("*") && new Bun.Glob((p.endsWith("/") ? p + "**" : p).replace(/[[\]{}?!\\]/g, "\\$&")).match(path));
};
const inside = (patterns, path) => patterns.some((p) => covers(p, path));

// --- Keys ------------------------------------------------------------------------------------------------------------------
// SHA-256 over the mode, blob id and path of every file of ref inside the closure, then extra: the inputs git does not hold,
// in order (a tool's version, a contract's hash). It is about ref, not the working tree: the caller runs the action on a clean
// checkout of it. Throws when git cannot list ref or the closure covers no file, since such a key would never change.
export async function closureKey({ repoDir, ref = "HEAD", patterns, extra = [], exec = spawnExec }) {
  const r = await exec(["git", "-C", repoDir, "ls-tree", "-r", "--full-tree", "-z", "--end-of-options", ref]);
  if (r.code !== 0) throw new Error("cannot list " + ref + " in " + repoDir + ": " + String(r.stderr || r.stdout).trim().split("\n")[0]);
  const entries = String(r.stdout).split("\0").filter((e) => e && inside(patterns, e.slice(e.indexOf("\t") + 1)));
  if (!entries.length) throw new Error("the closure covers no file of " + ref + ": " + patterns.join(", "));
  return new Bun.CryptoHasher("sha256").update(JSON.stringify([entries, extra])).digest("hex");
}

// --- Receipts ---------------------------------------------------------------------------------------------------------------
function receiptPath(cacheDir, action, key) {
  for (const part of [action, key]) if (!/^\w[\w.-]*$/.test(String(part))) throw new Error("not a cache file name: " + JSON.stringify(part));
  return join(cacheDir, action + "-" + key + ".json");
}

// The receipt {ok: true, key, action, ts, summary}, or null: absent, unreadable, or not a pass of this very action and key.
export function readActionCache(cacheDir, action, key) {
  const path = receiptPath(cacheDir, action, key);
  try {
    const r = JSON.parse(readFileSync(path, "utf8"));
    return r?.ok === true && r.action === action && r.key === key ? r : null;
  } catch { return null; }
}

// Files a pass and returns its receipt. Only a pass: a failure may be a flake, and must run again. Written beside its final
// name and renamed, so a reader sees a whole receipt or none, and the last of two writers wins.
export function writeActionCache(cacheDir, action, key, receipt) {
  if (receipt?.ok !== true) throw new Error("only a passing " + action + " is cached");
  const path = receiptPath(cacheDir, action, key), tmp = path + "." + crypto.randomUUID() + ".tmp";
  const full = { ok: true, key, action, ts: receipt.ts ?? new Date().toISOString(), summary: receipt.summary ?? null };
  mkdirSync(cacheDir, { recursive: true });
  try { writeFileSync(tmp, JSON.stringify(full) + "\n"); renameSync(tmp, path); }
  catch (e) { rmSync(tmp, { force: true }); throw e; }
  return full;
}

// --- Orthogonality ------------------------------------------------------------------------------------------------------------
// The names of the closures that read at least one of these files.
export const touchedClosures = (changedFiles, closures = DEFAULT_CLOSURES) => Object.keys(closures).filter((name) => changedFiles.some((f) => inside(closures[name], f)));

// Do two changes commute? Only when they share no file and no closure reads both. A file no closure covers has readers nobody
// declared, and a change with no known files could be anything: neither is ever disjoint.
export function areClosuresDisjoint(filesA, filesB, closures = DEFAULT_CLOSURES) {
  const known = (files) => files?.length > 0 && files.every((f) => touchedClosures([f], closures).length);
  if (!known(filesA) || !known(filesB) || filesA.some((f) => filesB.includes(f))) return false;
  const a = touchedClosures(filesA, closures), b = touchedClosures(filesB, closures);
  return !a.some((name) => b.includes(name));
}

// --- CLI, for scripts/harness.sh ----------------------------------------------------------------------------------------------
const USAGE = `usage: bun cli/cache.js key <action> --repo-dir <d> [--extra <v>]...   print the action's key for HEAD of <d>
       bun cli/cache.js get <cacheDir> <action> <key>             print the receipt's summary; exit 1 on a miss
       bun cli/cache.js put <cacheDir> <action> <key> <summary>   file a pass
`;

// {code, out, err}: 0 done, 1 a miss, 2 an error. Only 0 prints to stdout, so a caller cannot take a failure for a key or a hit.
export async function cacheCommand([cmd, ...args]) {
  const bad = (why) => ({ code: 2, out: "", err: why + "\n" + USAGE });
  try {
    if (cmd === "key") {
      const [action, ...flags] = args, extra = [];
      let repoDir = null;
      if (!Object.hasOwn(ACTION_CLOSURES, action ?? "")) return bad("unknown action: " + (action ?? "(none)"));
      for (let i = 0; i < flags.length; i += 2) {
        if (!["--repo-dir", "--extra"].includes(flags[i])) return bad("unknown argument: " + flags[i]);
        if (flags[i + 1] === undefined) return bad(flags[i] + " needs a value");
        if (flags[i] === "--extra") extra.push(flags[i + 1]); else repoDir = flags[i + 1];
      }
      if (!repoDir) return bad("key needs --repo-dir <d>");
      return { code: 0, out: (await closureKey({ repoDir, patterns: ACTION_CLOSURES[action], extra })) + "\n", err: "" };
    }
    if (cmd === "get" && args.length === 3) {
      const hit = readActionCache(...args);
      return hit ? { code: 0, out: (hit.summary ?? "") + "\n", err: "" } : { code: 1, out: "", err: "" };
    }
    if (cmd === "put" && args.length === 4) {
      writeActionCache(args[0], args[1], args[2], { ok: true, summary: args[3] });
      return { code: 0, out: "", err: "" };
    }
    return bad("unknown command: " + [cmd ?? "(none)", ...args].join(" "));
  } catch (e) { return { code: 2, out: "", err: (e?.message ?? e) + "\n" }; }
}

// No top-level await: the --bytecode binary bundles this file (cli/reconciler.js imports it) and cannot hold one.
if (import.meta.main) cacheCommand(process.argv.slice(2)).then(({ code, out, err }) => { process.stdout.write(out); process.stderr.write(err); process.exitCode = code; });
