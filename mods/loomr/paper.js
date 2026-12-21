import { theme as herdrTheme } from "herdr";

export const LIGHT = Object.freeze({
  background: "#ffffff", canvas: "#ffffff", chrome: "#ffffff", raised: "#f5f5f5", hover: "#f0f0f0", selected: "#ebebeb", border: "#e6e6e6",
  foreground: "#1a1a1a", muted: "#646464", dim: "#8a8a8a", accent: "#1a1a1a", working: "#646464", done: "#16865a", blocked: "#d6334a",
});
export const DARK = Object.freeze({
  background: "#202020", canvas: "#202020", chrome: "#1c1c1c", raised: "#272727", hover: "#2c2c2c", selected: "#363636", border: "#323232",
  foreground: "#ececec", muted: "#a2a2a2", dim: "#757575", accent: "#ececec", working: "#a2a2a2", done: "#3fb37f", blocked: "#ec5e70",
});
export const MARK = "#8080804d", MARK_CURRENT = "#808080a6";

export function isLight(color) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(String(color ?? ""));
  if (!m) return null;
  const [r, g, b] = m.slice(1, 4).map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b >= 128;
}
export function paper(base) {
  const light = isLight(base?.background);
  return light === null ? base : light ? LIGHT : DARK;
}
export const theme = () => paper(herdrTheme());
