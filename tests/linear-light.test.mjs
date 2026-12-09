import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SKINS, skinOf } from "../mods/spec01-kit/skins.js";
import { headerModel } from "../mods/spec01-pane/model.js";

const read = async (path) => JSON.parse(await readFile(new URL("../" + path, import.meta.url), "utf8"));
const [linear, glass, spec01, theme, darkTheme] = await Promise.all(["layouts/linear-light.json", "layouts/glass.json", "layouts/spec01.json", "themes/linear-light.json", "themes/linear-dark.json"].map(read));
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
const shapeOf = (layout) => nodes(layout).map((n) => [n.id, n.type, n.content?.mod ?? n.content?.tab ?? null, n.content?.pane?.header?.content?.mod ?? null]);
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const L = SKINS["linear-light"];

test("linear-light keeps the native sheet-side sidebar (with settings footer) and shares tabs/pane/panel with spec01 and glass", () => {
  assert.deepEqual(shapeOf(glass), shapeOf(spec01));
  const sideParts = nodes(linear).filter((n) => n.content?.mod === "sheet-side").map((n) => n.content.props?.part);
  assert.deepEqual(sideParts, ["top", "spaces", "agents", "foot"]);
  assert.deepEqual([spec01, glass, linear].map(skinOf), ["spec01", "glass", "linear-light"]);
  assert.deepEqual([null, { theme: "nope" }, { theme: "toString" }].map(skinOf), ["spec01", "spec01", "spec01"]);
});

test("all three skins name the same tokens so every mod renders under any of them", () => {
  const keys = (o) => Object.keys(o).sort();
  for (const name of Object.keys(SKINS)) {
    assert.deepEqual(keys(SKINS[name]), keys(SKINS.spec01), name);
    assert.deepEqual(keys(SKINS[name].pane), keys(SKINS.spec01.pane), name);
    assert.ok(["2xs", "xs", "sm"].includes(SKINS[name].lift), name);
  }
});

test("terminal is soft paper-grey, every ANSI color reads at 4.5:1 or better on it and on the selection", () => {
  assert.deepEqual([theme.background, theme.foreground, theme.selection, theme.cursor], ["#f7f8fa", "#18191b", "#dfe4f8", "#5e6ad2"]);
  assert.equal(theme.ansi.length, 16);
  theme.ansi.forEach((c, i) => assert.ok(contrast(c, theme.background) >= 4.5 || i === 7 || i === 15, `ansi${i} ${c} ${contrast(c, theme.background).toFixed(2)}`));
  theme.ansi.forEach((c, i) => { if (i !== 7 && i !== 15) assert.ok(contrast(c, theme.selection) >= 4.5, `selected ansi${i} ${c}`); });
});

test("anti-blindness: bright white slots stay light, so dark text on a light bubble stays readable", () => {
  assert.ok(lum(theme.ansi[7]) >= 0.55, "ansi7 must stay light");
  assert.equal(theme.ansi[15], "#ffffff");
  assert.ok(contrast(theme.ansi[0], theme.ansi[7]) >= 4.5, "ansi0 ink on ansi7 bubble");
  assert.ok(contrast(theme.ansi[8], theme.background) >= 4.5, "ansi8 mid grey on background");
});

test("cool-white chrome, white cards and 1px cool-grey hairlines with #5e6ad2 kept for focus", () => {
  assert.deepEqual([L.chrome, L.keyLit, L.groove, L.hair, L.radius, L.pill], ["#f7f8fa", "#ffffff", "#ffffff", "#e6e8ec", 6, false]);
  assert.deepEqual([L.foreground, L.muted, L.dim, L.accent], ["#18191b", "#5c6066", "#8b909a", "#5e6ad2"]);
  assert.ok(contrast(L.foreground, L.chrome) >= 12);
  assert.ok(contrast(L.muted, L.chrome) >= 4.5);
  assert.ok(contrast(L.blocked, L.chrome) >= 4.5, "blocked row text");
  assert.ok(contrast("#ffffff", L.blocked) >= 4.5, "white ! on the red mark");
  assert.ok(contrast(L.solidForeground, L.done) >= 4.5, "✓ on the ink mark");
  const pane = nodes(linear).find((n) => n.id === "main").content.pane;
  assert.deepEqual([pane.radius, pane.border, pane.focus], [6, { width: 1, color: "border" }, { width: 1, color: "accent" }]);
  assert.equal(theme.colors.border, L.hair);
  assert.equal(theme.colors.canvas, L.canvas);
});

test("linear-dark pairs with linear-light for automatic light/dark switching with >=4.5:1 readability", () => {
  assert.deepEqual(linear.theme, { light: "linear-light", dark: "linear-dark" });
  const D = SKINS["linear-dark"];
  assert.ok(contrast(D.foreground, D.chrome) >= 12);
  assert.ok(contrast(D.muted, D.chrome) >= 4.5);
  assert.ok(contrast(D.blocked, D.chrome) >= 4.5);
  assert.equal(darkTheme.ansi.length, 16);
  darkTheme.ansi.forEach((c, i) => { if (i !== 0) assert.ok(contrast(c, darkTheme.background) >= 4.5, `dark ansi${i} ${c} ${contrast(c, darkTheme.background).toFixed(2)}`); });
  assert.equal(skinOf(linear, "linear-light", { background: "#0f1115" }), "linear-dark");
  assert.equal(skinOf(linear, "linear-light", { background: "#f7f8fa" }), "linear-light");
  assert.equal(skinOf(linear, undefined, { background: "#0f1115" }), "linear-dark");
  assert.equal(skinOf(linear, undefined, { background: "#f7f8fa" }), "linear-light");
});

test("the pane header names its skin in the layout, since a header mod only sees its own props", () => {
  const header = nodes(linear).find((n) => n.id === "main").content.pane.header.content;
  assert.deepEqual([header.mod, header.props], ["spec01-pane", { skin: "linear-light" }]);
  assert.equal(skinOf(null, "linear-light"), "linear-light");
  assert.equal(skinOf({ theme: "spec01" }, "linear-light"), "linear-light");
  assert.equal(skinOf({ theme: "glass" }, undefined), "glass");
});

test("the pane header is soft paper too, and every status LED stays visible on its bar", () => {
  assert.equal(L.pane.bg, "#f2f4f7");
  for (const status of ["working", "blocked", "done", "idle"]) {
    const { led } = headerModel({ pane: "p", status }, "/h", L.pane);
    assert.ok(contrast(led, L.pane.bg) >= 2.5, status + " " + led);
  }
  assert.equal(headerModel({ pane: "p" }, "/h", L.pane).led, L.pane.off);
});

test("terminal stays opaque in linear-light and spec01: a transparent terminal lets terminal.peek's light float show white-on-white", () => {
  assert.equal(linear.terminal_opacity, 1);
  assert.equal(spec01.terminal_opacity, 1);
});

test("every custom mod block in all three layouts names its own skin in props, so none falls back to the spec01 default", () => {
  const ALL = ["spec01-rail", "spec01-tabs", "spec01-pane", "spec01-panel"];
  const LINEAR = ["spec01-tabs", "spec01-pane", "spec01-panel"];
  for (const [layout, skin, expected] of [[linear, "linear-light", LINEAR], [glass, "glass", ALL], [spec01, "spec01", ALL]]) {
    const blocks = nodes(layout).flatMap((n) => [n.content, n.content?.pane?.header?.content]).filter((c) => ALL.includes(c?.mod));
    assert.deepEqual(blocks.map((c) => c.mod).sort(), [...expected].sort(), skin);
    for (const c of blocks) assert.equal(c.props?.skin, skin, skin + " " + c.mod);
    assert.equal(skinOf(layout, blocks[0].props.skin), skin);
  }
});
