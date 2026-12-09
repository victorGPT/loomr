import { test } from "node:test";
import assert from "node:assert/strict";
import { tabKeys, panelOn } from "../mods/spec01-tabs/tabs.js";

test("tab keys follow the shown space, name unnamed tabs after their agent and hide settled ones", () => {
  const space = { tabs: [
    { id: "a", name: "1", named: false, active: false, settled: false, status: "working" },
    { id: "b", name: "fix login", named: true, active: true, settled: false, status: null },
    { id: "c", name: "3", named: false, active: false, settled: true, status: null },
    { id: "d", name: "4", named: false, active: false, settled: false, status: null },
  ] };
  const panes = [{ tab: "a", program: { name: "zsh" } }, { tab: "a", program: { name: "claude", agent: true } }];
  assert.deepEqual(tabKeys(space, panes), [
    { id: "a", label: "claude", on: false, status: "working" },
    { id: "b", label: "fix login", on: true, status: null },
    { id: "d", label: "4", on: false, status: null },
  ]);
  assert.deepEqual(tabKeys(undefined), []);
});

test("panel switch reads the panel node's hidden flag anywhere in the tree", () => {
  const tree = (hidden) => ({ id: "root", children: [{ id: "work", children: [] }, { id: "panel", hidden }] });
  assert.equal(panelOn(tree(false)), true);
  assert.equal(panelOn(tree(true)), false);
  assert.equal(panelOn({ id: "root", children: [] }), true);
});
