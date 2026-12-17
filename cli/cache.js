// Content-addressed action cache: a verification action (a build, a suite) that passed on some inputs has passed on the same
// inputs for ever, so its receipt is filed under the SHA-256 of those inputs. An action's inputs are its closure: the path
// patterns of everything it may read. Two changes commute, so each one's proof still holds after the other lands, when no
// closure reads both. Every doubt here is a miss or an overlap, never a hit: the cost of a wrong answer is an unchecked merge.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnExec } from "./runtime.js";

// Loomr's own actions, as declared. Another repo passes its own {name: patterns}; these say nothing about its files.
export const DEFAULT_CLOSURES = {
  web: ["web/", "cli/serve.js", "cli/outline.js", "cli/prompts.js", "cli/orch-bridge.js", "cli/skills.js", "cli/chat.js", "cli/feed.js", "mods/spec01-panel/panel.js", "package.json", ".loomr/contract.json"],
  mods: ["mods/", "tests/loomr/", "tests/panel.test.mjs", "tests/panel-outline.test.mjs", "cli/orch-bridge.js", "cli/outline.js", "cli/feed.js", "package.json", ".loomr/contract.json"],
  cli: ["cli/", "tests/", "scripts/", "mods/spec01-panel/panel.js", "package.json", ".loomr/contract.json"],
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
