// Bun test preload: every run gets its own TMPDIR and removes it when its tests finish, so a temp dir a test makes and never
// removes cannot fill the disk. A process a test starts in that dir and never stops is killed first, with its whole group
// (tests/strays.js), and named on stderr so the test that leaked it can be fixed. bun test does not fire process "exit", hence
// afterAll. Restoring TMPDIR lets the next file that --parallel runs in this worker start from the outer dir again. A run
// killed first (SIGKILL, OOM) is swept by the next run, by its dead pid: its processes, then its dir.
import { afterAll } from "bun:test";
import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reap } from "./strays.js";

const base = tmpdir();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const clear = (dirs, since = false) => {
  const killed = dirs.length ? reap(dirs, { since }) : [];
  if (killed.length) console.warn(`tests/tmpdir.js: killed ${killed.length} processes a test left in ${dirs.join(", ")}: ${killed.map((p) => `${p.pid} ${p.command} (cwd ${p.cwd})`).join("; ")}`);
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
};
clear(readdirSync(base).flatMap((name) => {
  const pid = Number(/^loomr-test-(\d+)-/.exec(name)?.[1]), path = join(base, name);
  return pid && !alive(pid) && lstatSync(path, { throwIfNoEntry: false })?.uid === process.getuid() ? [path] : [];
}));

const dir = mkdtempSync(join(base, `loomr-test-${process.pid}-`));
process.env.TMPDIR = dir;
afterAll(() => { process.env.TMPDIR = base; clear([dir], true); });
