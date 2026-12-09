import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SKINS, skinOf } from "../mods/spec01-kit/skins.js";
import { PANE } from "../mods/spec01-pane/model.js";

const read = async (path) => JSON.parse(await readFile(new URL("../" + path, import.meta.url), "utf8"));
const [glass, spec01, theme] = await Promise.all([read("layouts/glass.json"), read("layouts/spec01.json"), read("themes/glass.json")]);
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
const shapeOf = (layout) => nodes(layout).map((n) => [n.id, n.type, n.content?.mod ?? n.content?.tab ?? null, n.content?.pane?.header?.content?.mod ?? null]);
const byId = Object.fromEntries(nodes(glass).map((n) => [n.id, n]));
const alpha = (hex) => parseInt(hex.slice(7, 9), 16) / 255;
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("glass reuses spec01's blocks and the same four mods, only the look differs", () => {
  assert.deepEqual(shapeOf(glass), shapeOf(spec01));
  assert.equal(glass.theme, "glass");
  assert.equal(spec01.window_blur, undefined);
});

test("glass blurs the desktop behind a translucent dark window with glass cards on top", () => {
  assert.equal(glass.window_blur, true);
  assert.ok(alpha(glass.background) >= 0.6 && alpha(glass.background) <= 0.75, glass.background);
  for (const id of ["rail", "tabs", "panel"]) {
    const n = byId[id];
    assert.ok(alpha(n.background) <= 0.09, id + " " + n.background);
    assert.equal(n.border.width, 1);
    assert.ok(alpha(n.border.color) >= 0.12 && alpha(n.border.color) <= 0.2, id + " " + n.border.color);
    assert.ok(n.radius >= 14 && ["sm", "md"].includes(n.shadow), id);
  }
  assert.ok(glass.terminal_opacity >= 0.84 && glass.terminal_opacity <= 0.9);
  const pane = byId.main.content.pane;
  assert.ok(pane.radius >= 12 && pane.border.width === 1 && alpha(pane.border.color) < 1);
});

test("the layout picks its skin by theme name, everything else stays spec01", () => {
  assert.equal(skinOf(glass), "glass");
  assert.equal(skinOf(spec01), "spec01");
  assert.equal(skinOf(null), "spec01");
});

test("both skins name the same tokens so every mod renders under either", () => {
  const keys = (o) => Object.keys(o).sort();
  assert.deepEqual(keys(SKINS.glass), keys(SKINS.spec01));
  assert.deepEqual(keys(SKINS.glass.pane), keys(SKINS.spec01.pane));
  assert.deepEqual({ ...SKINS.spec01.pane }, { ...PANE });
  assert.equal(SKINS.glass.pill, true);
  for (const k of ["working", "blocked", "done", "idle"]) assert.match(SKINS.glass[k], /^#[0-9a-f]{6}$/, k);
});

test("glass terminal text reads at 4.5:1 or better on the #0a0c11 screen", () => {
  assert.equal(theme.ansi.length, 16);
  theme.ansi.forEach((c, i) => assert.ok(contrast(c, theme.background) >= (i === 0 ? 2.5 : 4.5), `ansi${i} ${c} ${contrast(c, theme.background).toFixed(2)}`));
  assert.ok(contrast(theme.foreground, theme.background) >= 12);
});
