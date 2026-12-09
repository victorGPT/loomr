import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const theme = JSON.parse(await readFile(new URL("../themes/spec01.json", import.meta.url), "utf8"));
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test("every ANSI color except black reads at 4.5:1 or better on the #0d0d0c screen", () => {
  assert.equal(theme.background, "#0d0d0c");
  assert.equal(theme.ansi.length, 16);
  theme.ansi.forEach((c, i) => assert.ok(contrast(c, theme.background) >= (i === 0 ? 2.5 : 4.5), `ansi${i} ${c} ${contrast(c, theme.background).toFixed(2)}`));
});

test("panel colors match the ticket's spec-01 palette", () => {
  assert.deepEqual(
    Object.fromEntries(["chrome", "canvas", "surface", "raised", "border", "foreground", "muted", "dim", "accent", "solid", "solid_foreground", "working", "blocked", "done", "idle"].map((k) => [k, theme.colors[k]])),
    { chrome: "#efefeb", canvas: "#efefeb", surface: "#f8f8f5", raised: "#f8f8f5", border: "#dcdcd6", foreground: "#1b1b19", muted: "#6e6e68", dim: "#8a8a84", accent: "#1c1c1a", solid: "#1c1c1a", solid_foreground: "#f4f4f1", working: "#22a06b", blocked: "#b83b24", done: "#1c1c1a", idle: "#8a8a84" },
  );
  assert.equal(theme.foreground, "#f4f4f1");
});
