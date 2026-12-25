import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orchPlan, startOrch } from "../cli/orch.js";
import { terminalMarkers } from "../cli/registry.js";
import { listLiveOrchestrators } from "../cli/terminals.js";

const TERMS = [{ address: "t10", agent: "antigravity", cwd: "/w/alpha", state: "live", status: "idle" }];
const guard = { session: "t10", terminal: "t10", own: false };
async function started(choice) {
  const file = join(mkdtempSync(join(tmpdir(), "orch-")), "loomr.db"), seen = {};
  const plan = orchPlan({ agent: "agy", repo: "alpha", cwd: "/w/alpha", brief: "b", guard, ...choice });
  await startOrch(plan, { file, env: {}, spawn: async () => {
    [seen.marker] = terminalMarkers(file);
    [seen.lead] = await listLiveOrchestrators({ file, env: {}, terminals: TERMS });
    return 0;
  } });
  return { plan, ...seen, after: terminalMarkers(file) };
}

test("an agy lead trusts its own folder for the session and still may not write files", () => {
  const settings = (more) => { const { args } = orchPlan({ agent: "agy", repo: "alpha", cwd: "/w/alpha", brief: "b", guard, ...more }); return JSON.parse(args[args.indexOf("--settings") + 1]); };
  for (const more of [{}, { resume: true }]) expect(settings(more)).toEqual({ permissions: { deny: ["write_file(*)"] }, trustedWorkspaces: ["/w/alpha"] });
});

test("a started lead's model and effort go from the plan to its marker to the live list, and end with it", async () => {
  const want = { model: "gemini-pro", effort: "high" }, r = await started(want);
  expect(r.plan).toMatchObject(want);
  expect(r.marker).toMatchObject({ terminal: "t10", agent: "agy", repo: "alpha", ...want });
  expect(r.lead).toMatchObject({ terminal: "t10", guarded: true, ...want });
  expect(r.after).toEqual([]);
});

test("a lead on its agent's own defaults names no model or effort anywhere; a model alone stands alone", async () => {
  const none = await started({});
  for (const o of [none.plan, none.marker, none.lead]) for (const k of ["model", "effort"]) expect(o).not.toHaveProperty(k);
  const { lead } = await started({ model: "opus" });
  expect(lead.model).toBe("opus");
  expect(lead).not.toHaveProperty("effort");
});
