import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setRole } from "../cli/guard.js";
import { nameTerminal, primaryTerminal } from "../cli/registry.js";
import { listLiveOrchestrators } from "../cli/terminals.js";

const term = (address, extra = {}) => ({ address, agent: "claude-code", cwd: "/w/alpha", state: "live", status: "idle", ...extra });
const leads = async (file, terminals) => Object.fromEntries((await listLiveOrchestrators({ file, env: {}, terminals })).map((o) => [o.terminal, [o.model, o.effort]]));
const store = () => join(mkdtempSync(join(tmpdir(), "terminals-")), "loomr.db");

test("listLiveOrchestrators: model and effort come from the terminal's newest marker, by address or by name, and survive a rename", async () => {
  const file = store(), at = (n) => new Date(n).toISOString();
  setRole(file, "old", true, { ts: at(1), terminal: "hc:t1", model: "sonnet", effort: "low" });
  setRole(file, "new", true, { ts: at(2), terminal: "t1", model: "opus", effort: "max" });
  setRole(file, "named", true, { ts: at(1), terminal: "lead-two", model: "gpt-5" });
  nameTerminal(file, "t1", "Captain");
  expect(await leads(file, [term("t1"), term("t2", { name: "lead-two" })])).toEqual({ t1: ["opus", "max"], t2: ["gpt-5", undefined] });
});

test("listLiveOrchestrators: an older marker, a plain session and a malformed field leave model and effort out", async () => {
  const file = store();
  setRole(file, "a", true, { terminal: "t1" });
  setRole(file, "b", true, { terminal: "t2", model: 7, effort: "" });
  const list = await listLiveOrchestrators({ file, env: {}, terminals: [term("t1"), term("t2"), term("t3")] });
  expect(list.map((o) => o.terminal).sort()).toEqual(["t1", "t2", "t3"]);
  for (const o of list) for (const k of ["model", "effort"]) expect(o).not.toHaveProperty(k);
});

test("listLiveOrchestrators: the main Lead leads the guarded ones, over a busy or newer one, and an unguarded session never does", async () => {
  const file = store(), terms = [term("t1"), term("t2", { status: "working", turn: 9 }), term("t3"), term("t4", { status: "working" })];
  for (const t of ["t1", "t2", "t3"]) setRole(file, t, true, { terminal: t, agent: "claude", repo: "alpha", pid: process.pid });
  const list = async () => (await listLiveOrchestrators({ file, env: {}, terminals: terms })).map((o) => [o.terminal, o.primary]);
  expect(await list()).toEqual([["t2", undefined], ["t1", undefined], ["t3", undefined], ["t4", undefined]]);
  primaryTerminal(file, "t3");
  expect(await list()).toEqual([["t3", true], ["t2", undefined], ["t1", undefined], ["t4", undefined]]);
});
