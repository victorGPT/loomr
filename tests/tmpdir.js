// Bun test preload: every run gets its own TMPDIR and removes it when its tests finish, so a temp dir a test makes and never
// removes cannot fill the disk. bun test does not fire process "exit", hence afterAll. Restoring TMPDIR lets the next file that
// --parallel runs in this worker start from the outer dir again. A run killed first (SIGKILL, OOM) is swept by the next run, by its dead pid.
import { afterAll } from "bun:test";
import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = tmpdir();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
for (const name of readdirSync(base)) {
  const pid = Number(/^loomr-test-(\d+)-/.exec(name)?.[1]), path = join(base, name);
  if (pid && !alive(pid) && lstatSync(path, { throwIfNoEntry: false })?.uid === process.getuid()) rmSync(path, { recursive: true, force: true });
}

const dir = mkdtempSync(join(base, `loomr-test-${process.pid}-`));
process.env.TMPDIR = dir;
afterAll(() => { process.env.TMPDIR = base; rmSync(dir, { recursive: true, force: true }); });
