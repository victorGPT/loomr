import { evaluatePolicy, formatPolicy, parsePolicyArgs } from "../core/policy.js";

function git(args, cwd) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString(), err: r.stderr.toString().trim() };
}

export function diffOf(base, head, cwd = process.cwd()) {
  const mb = git(["merge-base", base, head], cwd), from = mb.ok ? mb.out.trim() : base;
  const r = git(["diff", "--numstat", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=none", "-z", from, head], cwd);
  if (!r.ok) throw new Error("git diff " + from + " " + head + " failed: " + r.err);
  return r.out.split("\0").filter(Boolean).map((row) => {
    const [added, deleted, ...path] = row.split("\t"), binary = added === "-";
    return { path: path.join("\t"), added: binary ? null : Number(added), deleted: binary ? null : Number(deleted) };
  });
}

const USAGE = "usage: bun cli/policy.js --base <ref> --head <ref> [--json]\n";

export function main(args) {
  const a = parsePolicyArgs(args);
  if (a.help) { process.stdout.write(USAGE); return 0; }
  if (a.error) { process.stderr.write(a.error + "\n" + USAGE); return 2; }
  let p;
  try { p = evaluatePolicy(diffOf(a.base, a.head)); } catch (e) { process.stderr.write(e.message + "\n"); return 1; }
  process.stdout.write(a.json ? JSON.stringify(p) + "\n" : formatPolicy(p));
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
