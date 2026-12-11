import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake, log, reset } from "./stub/herdr.mjs";
import { textOf, byId } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { SideView, tabMarks } from "../../mods/loomr/side.js";
import { KEY_AGENT } from "../../mods/loomr/state.js";

const tab = (id, status) => ({ id, status });

beforeEach(() => {
  reset();
  fake.spaces = [space("sp1", { name: "flock book", tabs: [tab("a", "working"), tab("b", null)] }),
    space("sp2", { name: "api", active: false, tabs: [1, 2, 3, 4, 5, 6].map((i) => tab(`x${i}`, "done")) })];
  fake.agents = [agent("t1", "blocked", { tab_name: "fix login" }), agent("t2", "working"), agent("t3", "blocked", { space: "sp2", space_name: "api" })];
});

test("tab marks: up to 5 shown, else 3 and +N", () => {
  assert.equal(tabMarks([tab(1, "done"), tab(2, null)]).shown.length, 1);
  assert.deepEqual([tabMarks(Array(6).fill(tab(1, "done"))).shown.length, tabMarks(Array(6).fill(tab(1, "done"))).more], [3, 3]);
});

test("workspace rows: the plain name, no two-letter monogram badge; the active one in a heavier weight", () => {
  const el = new SideView(fakeCx()).render(fakeCx());
  for (const [id, name] of [["sp1", "flock book"], ["sp2", "api"]]) {
    assert.doesNotMatch(textOf(byId(el, `space-${id}`)), /\b(FB|AP)\b/);
    assert.equal(textOf(byId(el, `space-name-${id}`)), name);
  }
  assert.equal(byId(el, "space-name-sp1")._a.font_weight, 600);
  assert.equal(byId(el, "space-name-sp2")._a.font_weight, 500);
});

test("side: no Needs you or Overview rows; one row per space + vertical tabs; clicks run herdr commands", () => {
  const el = new SideView(fakeCx()).render(fakeCx());
  assert.equal(byId(el, "side-needs"), null, "Needs you removed");
  assert.equal(byId(el, "side-overview"), null, "Overview removed");
  assert.equal(byId(el, "update-line"), null, "update line removed");
  assert.ok(byId(el, "side-tabs"), "vertical tabs under active space");
  assert.match(textOf(byId(el, "space-sp2")), /\+3/);
  byId(el, "space-sp2")._h.on_click({}, fakeCx());
  assert.deepEqual(log.run.slice(-2), [["space.select", { id: "sp2" }], ["layout.select", { stack: "screen", child: "chat" }]]);
  assert.equal(fake.shared[KEY_AGENT], null, "the chat starts at that workspace's first agent");
  byId(el, "space-new")._h.on_click({}, fakeCx());
  assert.deepEqual(log.run.at(-1), ["space.new", undefined]);
});
