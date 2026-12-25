import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnExec } from "../cli/runtime.js";

const STAND = realpathSync(mkdtempSync(join(tmpdir(), "stand-"))), TREE = "5".repeat(40);
const SAYS = { "rev-parse --verify HEAD": TREE, "rev-parse HEAD": TREE, "status --porcelain --untracked-files=normal": "" };

export const standing = (exec = spawnExec) => async (cmd, options) => {
  const asked = cmd[0] === "git" && cmd.includes(STAND) ? cmd.slice(cmd.indexOf(STAND) + 1) : [];
  const says = ["merge-base", "rev-list", "diff-tree"].includes(asked[0]) ? "" : SAYS[asked.join(" ")] ?? /^rev-parse --verify (?:--end-of-options )?(\w+)\^\{commit\}$/.exec(asked.join(" "))?.[1];
  return says === undefined ? exec(cmd, options) : { code: 0, stdout: says, stderr: "" };
};
export const stand = (args, exec) => (args[0] === "verify" ? { cwd: STAND, exec: standing(exec) } : { exec });
