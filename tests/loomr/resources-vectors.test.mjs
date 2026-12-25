import { test } from "node:test";
import assert from "node:assert/strict";
import * as R from "../../mods/loomr/resources.js";

const VECTORS = [
  ["doc", "/p/Plan.MD", "markdown"],
  ["doc", "/p/a.html", "web"],
  ["doc", "/p/a.HTM", "web"],
  ["doc", "/p/a.pdf", "pdfs"],
  ["doc", "/p/a.png", "images"],
  ["doc", "/p/a.svg", "images"],
  ["doc", "/p/a.txt", "otherdocs"],
  ["doc", "/p/.md", "otherdocs"],
  ["doc", "/p.d/noext", "otherdocs"],
  ["artifact", "https://claude.ai/artifact/x", "artifacts"],
  ["pr", "https://github.com/o/r/pull/1", "github"],
  ["issue", "https://github.com/o/r/issues/1", "github"],
  ["ci", "https://github.com/o/r/actions/runs/1", "github"],
  ["cmd", "make", "commands"],
  ["link", "https://x.com", "links"],
  ["local", "http://localhost:3000", "links"],
];

test("each kind and target goes to the group the shared vectors give", () => {
  for (const [kind, target, group] of VECTORS) assert.equal(R.groupOf({ kind, target }), group, `${kind} ${target}`);
});

test("the groups are in the shared order", () => {
  const order = [...new Set(VECTORS.map((g) => g[2]))];
  assert.deepEqual(R.GROUPS.map((g) => g.id).filter((g) => order.includes(g)), order);
});
