import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const layout = JSON.parse(await readFile(new URL("layouts/spec01.json", root), "utf8"));
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
const byId = Object.fromEntries(nodes(layout).map((n) => [n.id, n]));

test("rail, terminal-first work column and collapsible panel sit side by side", () => {
  assert.deepEqual(layout.children.map((n) => n.id), ["rail", "work", "panel"]);
  assert.deepEqual([byId.rail.size, byId.rail.min, byId.rail.max, byId.rail.content.mod], [{ px: 252 }, 200, 360, "spec01-rail"]);
  assert.deepEqual(byId.work.size, { weight: 1 });
  assert.deepEqual(byId.work.children.map((n) => n.id), ["tabs", "main"]);
  assert.deepEqual([byId.tabs.size, byId.tabs.content.mod], [{ px: 40 }, "spec01-tabs"]);
  assert.equal(byId.main.content.tab, "active");
  assert.equal(byId.main.content.pane.header.content.mod, "spec01-pane");
  assert.deepEqual([byId.panel.size, byId.panel.min, byId.panel.max, byId.panel.content.mod], [{ px: 400 }, 320, 640, "spec01-panel"]);
});

test("every mod the layout names exists in mods/ with a main.js", async () => {
  const mods = nodes(layout).flatMap((n) => [n.content?.mod, n.content?.pane?.header?.content?.mod]).filter(Boolean);
  assert.deepEqual(mods.sort(), ["spec01-pane", "spec01-panel", "spec01-rail", "spec01-tabs"]);
  for (const mod of mods) assert.ok((await stat(new URL(`mods/${mod}/main.js`, root))).isFile(), mod);
});
