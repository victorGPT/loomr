import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedKids } from "../core/herd.js";

test("linkedKids: a live worktree worker of a gone parent joins the Lead of that checkout; only when leadCwds is given", () => {
  const terms = [
    { address: "kid", parent: "w", cwd: "/x" },
    { address: "w", parent: "t38w", cwd: "/r/roubao-tm1" },
    { address: "main", parent: "t38w", cwd: "/r/roubao" },
    { address: "web", parent: "t38w", cwd: "/r/roubao-web-tm2" },
    { address: "solo", parent: null, cwd: "/r/roubao" },
    { address: "other", parent: "t38w", cwd: "/r/roubaox" },
    { address: "hidden", parent: "shell", cwd: "/r/roubao" },
    { address: "gone", parent: "t38w", cwd: "/r/roubao", state: "exited" },
  ];
  const cwds = new Map([["t3b2", "/r/roubao"], ["web-lead", "/r/roubao-web"]]);
  const out = linkedKids(["t3b2", "web-lead"], terms, cwds, new Set(["t3b2", "web-lead", "shell", "kid", "w"]));
  assert.deepEqual(out.map((k) => [k.key, k.parent]), [["w", "t3b2"], ["main", "t3b2"], ["web", "web-lead"], ["kid", "w"]]);
  assert.deepEqual(linkedKids(["t3b2"], terms), []);
});
