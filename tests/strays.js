// The processes a test run leaves behind: those of this user whose cwd is inside one of the run's temp dirs. reap() kills the
// whole process group of each, since a detached child leads its own (as a ship the reconciler hands off does) and its other
// members may sit elsewhere; a stray in the run's own group dies alone. darwin reads each cwd with lsof, linux from /proc.
import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";

// "[[dd-]hh:]mm:ss" in seconds
const seconds = (etime) => { const [d, rest] = etime.includes("-") ? etime.split("-") : [0, etime]; return rest.split(":").reduce((s, x) => s * 60 + Number(x), 0) + Number(d) * 86400; };
// This user's pids no older than this process: every one this run can have started. lsof of every process costs ~0.1 s and
// runs once per test file; ps and an lsof of these few pids cost a fraction of that.
function young() {
  const rows = Bun.spawnSync(["ps", "-U", String(process.getuid()), "-o", "pid=,etime="]).stdout.toString().trim().split("\n").map((l) => l.trim().split(/\s+/));
  const own = rows.find(([pid]) => Number(pid) === process.pid);
  return own ? rows.filter(([, t]) => seconds(t) <= seconds(own[1]) + 1).map(([pid]) => pid) : null;
}

function processes({ since = false } = {}) { // [{ pid, pgid, cwd, command }] of this user; since: only those younger than this process
  if (process.platform === "linux")
    return readdirSync("/proc").filter((n) => /^\d+$/.test(n)).flatMap((n) => {
      try {
        const stat = readFileSync(`/proc/${n}/stat`, "utf8"), [, , pgid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        return [{ pid: Number(n), pgid: Number(pgid), cwd: readlinkSync(`/proc/${n}/cwd`), command: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")) }];
      } catch { return []; } // gone, or another user's
    });
  // lsof exits 1 when some process vanished while it read; anything worse is a scan that cannot be trusted.
  const pids = since ? young() : null;
  const r = Bun.spawnSync(["/usr/sbin/lsof", "-a", "-d", "cwd", ...(pids ? ["-p", pids.join(",")] : ["-u", String(process.getuid())]), "-Fpgcn", "-w"], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode > 1) throw new Error("tests/strays.js: lsof exited " + r.exitCode + ": " + r.stderr.toString());
  const out = [];
  for (const line of r.stdout.toString().split("\n")) {
    const at = out.at(-1), v = line.slice(1);
    if (line[0] === "p") out.push({ pid: Number(v), pgid: 0, cwd: "", command: "" });
    else if (line[0] === "g") at.pgid = Number(v);
    else if (line[0] === "c") at.command = v;
    else if (line[0] === "n") at.cwd = v;
  }
  return out;
}

const within = (dirs) => {
  const real = dirs.flatMap((d) => { try { return [realpathSync(d)]; } catch { return []; } });
  return (cwd) => real.some((d) => cwd === d || cwd.startsWith(d + "/"));
};

export const strays = (dirs, all = processes()) => { const hit = within(dirs); return all.filter((p) => p.pid !== process.pid && hit(p.cwd)); };

// since: the dirs are this run's own, so only a process younger than this one can be in them.
export function reap(dirs, { since = false } = {}) { // the strays it killed
  const killed = new Map();
  for (let round = 0; round < 5; round++) {
    const all = processes({ since }), own = all.find((p) => p.pid === process.pid)?.pgid, left = strays(dirs, all).filter((p) => !killed.has(p.pid));
    if (!left.length) break;
    for (const p of left) {
      try { process.kill(p.pgid > 1 && p.pgid !== own ? -p.pgid : p.pid, "SIGKILL"); } catch {} // ESRCH: it went by itself
      killed.set(p.pid, p);
    }
    Bun.sleepSync(20);
  }
  return [...killed.values()];
}
