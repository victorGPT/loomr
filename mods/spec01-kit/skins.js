const mk = (s, pane) => Object.freeze({
  chrome: s.canvas, surface: s.canvas, surfaceSubtle: s.canvas, done: s.foreground,
  accentForeground: "#ffffff", radius: null, pill: false, card: false, clean: false, ...s, pane: Object.freeze(pane),
});

export const SKINS = Object.freeze({
  spec01: mk({
    canvas: "#efefeb", surfaceSubtle: "#e6e6e0", well: "#e6e6e0", groove: "#e5e5df", grooveEdge: "#d4d4ce",
    hair: "#dcdcd6", edge: "#d5d5cf", hover: "#e8e8e3", keyFace: "#f8f8f5", keyLit: "#f8f8f5",
    foreground: "#1b1b19", muted: "#6e6e68", dim: "#8a8a84", solid: "#1c1c1a", solidForeground: "#f4f4f1", solidHover: "#33332f",
    ledOff: "#cfcfc9", working: "#22a06b", blocked: "#b83b24", done: "#1c1c1a", idle: "#b3b3ad", doneBg: "#1c1c1a", doneFg: "#f4f4f1",
    accent: "#22a06b", lift: "xs",
  }, { bg: "#141412", rule: "#262624", ink: "#f4f4f1", silk: "#8a8a84", key: "#1c1c1b", off: "#3a3a37" }),
  glass: mk({
    canvas: "#00000000", surfaceSubtle: "#ffffff0a", well: "#ffffff0d", groove: "#ffffff0a", grooveEdge: "#ffffff24",
    hair: "#ffffff14", edge: "#ffffff2b", hover: "#ffffff10", keyFace: "#ffffff12", keyLit: "#ffffff2e",
    foreground: "#eef1f6", muted: "#a3aab7", dim: "#7a8291", solid: "#eef1f6", solidForeground: "#0b0d12", solidHover: "#d4d9e2",
    ledOff: "#ffffff2e", working: "#3ddc97", blocked: "#ff6b5e", idle: "#7a8291", doneBg: "#eef1f6", doneFg: "#0b0d12",
    accent: "#3ddc97", accentForeground: "#0b0d12", lift: "sm", pill: true, card: true,
  }, { bg: "#ffffff08", rule: "#ffffff14", ink: "#eef1f6", silk: "#8d95a3", key: "#ffffff0f", off: "#3a3f4a" }),
  "linear-light": mk({
    canvas: "#f7f8fa", surface: "#ffffff", well: "#eef0f3", groove: "#ffffff", grooveEdge: "#dfe2e8",
    hair: "#e6e8ec", edge: "#e2e5ea", hover: "#f1f3f6", keyFace: "#ffffff", keyLit: "#ffffff",
    foreground: "#18191b", muted: "#5c6066", dim: "#8b909a", solid: "#18191b", solidForeground: "#ffffff", solidHover: "#2e3035",
    ledOff: "#d5d8de", working: "#0f9960", blocked: "#d92d20", idle: "#b4b8bf", doneBg: "#eceef2", doneFg: "#5c6066",
    accent: "#5e6ad2", radius: 6, lift: "2xs", card: true, clean: true,
  }, { bg: "#f2f4f7", rule: "#e6e8ec", ink: "#18191b", silk: "#5c6066", key: "#ffffff", off: "#c9ced6" }),
  "linear-dark": mk({
    canvas: "#13161b", surface: "#181c23", well: "#1e232c", groove: "#181c23", grooveEdge: "#2b313e",
    hair: "#242934", edge: "#2b313e", hover: "#1d222b", keyFace: "#1d222b", keyLit: "#252b36",
    foreground: "#eceff4", muted: "#9aa1af", dim: "#6e7585", solid: "#eceff4", solidForeground: "#0f1115", solidHover: "#d6dbe5",
    ledOff: "#2e3442", working: "#3ecf8e", blocked: "#f27474", idle: "#555c6b", doneBg: "#222733", doneFg: "#9aa1af",
    accent: "#7c86e8", radius: 6, lift: "2xs", card: true, clean: true,
  }, { bg: "#13161b", rule: "#242934", ink: "#eceff4", silk: "#9aa1af", key: "#1d222b", off: "#3a4050" }),
});

const isDarkHex = (hex) => {
  if (typeof hex !== "string" || !/^#[0-9a-f]{6}/i.test(hex)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
};

export const skinOf = (layoutTree, pick, activeTheme) => {
  const tf = layoutTree?.theme;
  const dark = activeTheme ? isDarkHex(activeTheme.background ?? activeTheme.chrome) : null;
  const fromObj = tf && typeof tf === "object" ? (dark ? tf.dark : tf.light) : tf;
  const base = [pick, fromObj].find((n) => typeof n === "string" && Object.hasOwn(SKINS, n)) ?? "spec01";
  return dark !== null && (base === "linear-light" || base === "linear-dark") ? (dark ? "linear-dark" : "linear-light") : base;
};

const NATIVE = {
  canvas: "canvas", chrome: "chrome", surface: "background", surfaceSubtle: "raised", well: "selected",
  groove: "background", grooveEdge: "border", hair: "border", edge: "border", hover: "hover", keyFace: "background", keyLit: "selected",
  foreground: "foreground", muted: "muted", dim: "dim", accent: "accent", accentForeground: "accent_foreground",
  solid: "solid", solidForeground: "solid_foreground", ledOff: "border", working: "working", blocked: "blocked", done: "done", idle: "idle",
  doneBg: "selected", doneFg: "muted",
};
export const nativeTheme = (tree) => {
  const f = tree?.theme, names = (f && typeof f === "object" ? [f.light, f.dark] : [f]).filter((n) => typeof n === "string");
  return names.length > 0 && !names.some((n) => Object.hasOwn(SKINS, n));
};
export const inkOf = (layoutTree, pick, activeTheme) => {
  const base = SKINS[skinOf(layoutTree, pick, activeTheme)];
  if (!base.clean || !activeTheme || !nativeTheme(layoutTree)) return base;
  const out = { ...base };
  for (const [token, name] of Object.entries(NATIVE)) if (typeof activeTheme[name] === "string") out[token] = activeTheme[name];
  if (typeof activeTheme.accent_foreground !== "string") out.accentForeground = out.surface;
  return out;
};
