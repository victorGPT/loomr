import { afterAll } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reap } from "./strays.js";

for (const k of Object.keys(process.env)) if (/^(FEED_|HC_)|^LOOMR_OUTBOX$/.test(k)) delete process.env[k];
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

const dir = mkdtempSync(join(base, `loomr-test-${process.pid}-`)), bin = join(dir, "bin"), { PATH } = process.env, { spawn, spawnSync, which } = Bun;
mkdirSync(bin);
for (const [name, ls, none] of [["hc", "ls --json", { terminals: [] }], ["rex", "block ls --json", { blocks: [] }]])
  writeFileSync(join(bin, name), `#!/bin/sh\n[ "$*" = "${ls}" ] && exec echo '${JSON.stringify(none)}'\necho 'tests/tmpdir.js: a test run has no terminals, inject exec to give it some' >&2\nexit 1\n`, { mode: 0o755 });
for (const name of ["agy", "claude", "codex", "pi"]) writeFileSync(join(bin, name), "#!/bin/sh\necho 'tests/tmpdir.js: a test run starts no agent, inject exec, spawn or spawnTty' >&2\nexit 97\n", { mode: 0o755 });
Object.assign(process.env, { TMPDIR: dir, PATH: bin + ":" + PATH });
Object.assign(Bun, {
  spawn: (cmd, opts) => spawn(cmd, { env: process.env, ...opts }),
  spawnSync: (cmd, opts) => spawnSync(cmd, { env: process.env, ...opts }),
  which: (name, opts) => which(name, { PATH: process.env.PATH, ...opts }),
});
afterAll(() => { Object.assign(process.env, { TMPDIR: base, PATH }); clear([dir], true); });
