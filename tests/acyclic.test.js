// The module graph of the product code (core/, cli/, web/src/, mods/) has no cycle, static or dynamic: each module sits strictly above
// everything it loads, so none needs a lazy import() to dodge a load-time loop. And a module split out of a critical one stays
// critical. The scan reads imports the way the bundler does (Bun.Transpiler.scanImports), so comments and strings do not count.
import { test, expect } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { matchesCritical } from "../core/contract.js";

const ROOT = join(import.meta.dir, "..");
const PROD = ["core", "cli", "web/src", "mods"];
const SKIP = new Set(["node_modules", "dist"]);
const scanners = { js: new Bun.Transpiler({ loader: "js" }), jsx: new Bun.Transpiler({ loader: "jsx" }) };
const scanner = (path) => (path.endsWith(".jsx") ? scanners.jsx : scanners.js);

function sources(dirs) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      const path = dir + "/" + name;
      if (statSync(join(ROOT, path)).isDirectory()) { if (!SKIP.has(name) && !/^mods\/[^/]+\/(?:kit|core)$/.test(path)) walk(path); }
      else if (/\.(?:m?js|jsx)$/.test(name)) out.push(path);
    }
  };
  for (const d of dirs) walk(d);
  return out;
}

// A mod imports the kernel as its own ./core/<f>.js, the copy install.sh makes of core/<f>.js: that edge lands on core/<f>.js.
const kernel = (path) => path.replace(/^mods\/[^/]+\/core\/([^/]+\.js)$/, "core/$1");

// path → the paths of the set it imports, statically or with import(); a module outside the set (a package, an HTML page) is no node.
// Throws on an import() whose target is not a literal, since the graph could not see where it goes; it counts the import( of the
// transpiled code, comments gone, so a string that spells one counts too and fails closed.
function importGraph(files, read) {
  const known = new Set(files), graph = new Map();
  for (const f of files) {
    const src = read(f), t = scanner(f), found = t.scanImports(src);
    const calls = (t.transformSync(src).match(/(?<![\w$.])import\s*\(/g) ?? []).length;
    if (calls > found.filter((i) => i.kind === "dynamic-import").length) throw new Error(f + ": an import() whose target is not a string literal");
    graph.set(f, [...new Set(found.map((i) => i.path).filter((p) => p.startsWith(".")).map((p) => kernel(relative(ROOT, join(ROOT, dirname(f), p)))).filter((p) => known.has(p)))]);
  }
  return graph;
}

// Tarjan: every strongly connected component with a cycle in it (two or more modules, or one that imports itself), sorted.
function cycles(graph) {
  let next = 0;
  const index = new Map(), low = new Map(), stack = [], on = new Set(), out = [];
  const visit = (v) => {
    index.set(v, next); low.set(v, next); next++; stack.push(v); on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) !== index.get(v)) return;
    const scc = [];
    let w;
    do { w = stack.pop(); on.delete(w); scc.push(w); } while (w !== v);
    if (scc.length > 1 || (graph.get(v) ?? []).includes(v)) out.push(scc.sort());
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

// The edges inside one component, "a -> b", for a diagnosis that names the loop.
const inside = (graph, scc) => scc.flatMap((a) => (graph.get(a) ?? []).filter((b) => scc.includes(b)).map((b) => a + " -> " + b));

test("the product code has no import cycle, static or dynamic", () => {
  const files = sources(PROD);
  for (const f of ["core/view.js", "core/herd.js", "cli/main.js", "cli/feed.js", "cli/serve.js", "web/src/main.jsx", "mods/loomr/loomr.js"]) expect(files).toContain(f);
  const graph = importGraph(files, (f) => readFileSync(join(ROOT, f), "utf8"));
  expect([...graph.values()].flat().length).toBeGreaterThan(200);
  expect(cycles(graph).map((scc) => ({ scc, edges: inside(graph, scc) }))).toEqual([]);
});

test("the scan sees static, re-exported and dynamic imports in .js and .jsx, and finds every loop", () => {
  const fake = {
    "cli/a.js": 'import { b } from "./b.js";\n// import { z } from "./z.js";\nexport const a = b;',
    "cli/b.js": 'export const b = 1;\nexport const late = () => import("./c.js");',
    "cli/c.js": 'export * from "./a.js";\n// import("./d.js")\nconst s = "./d.js";',
    "cli/d.js": 'import "./d.js";',
    "web/src/e.jsx": 'import { a } from "../../cli/a.js";\nexport const E = () => <p>{a}</p>;',
    "mods/m/f.js": 'import { k } from "./core/k.js";',
    "core/k.js": 'import { f } from "../mods/m/f.js";',
    "cli/z.js": "export const z = 1;",
  };
  const graph = importGraph(Object.keys(fake), (f) => fake[f]);
  expect(Object.fromEntries(graph)).toEqual({ "cli/a.js": ["cli/b.js"], "cli/b.js": ["cli/c.js"], "cli/c.js": ["cli/a.js"], "cli/d.js": ["cli/d.js"], "web/src/e.jsx": ["cli/a.js"], "mods/m/f.js": ["core/k.js"], "core/k.js": ["mods/m/f.js"], "cli/z.js": [] });
  expect(cycles(graph)).toEqual([["cli/a.js", "cli/b.js", "cli/c.js"], ["cli/d.js"], ["core/k.js", "mods/m/f.js"]]);
  expect(inside(graph, ["cli/a.js", "cli/b.js", "cli/c.js"])).toEqual(["cli/a.js -> cli/b.js", "cli/b.js -> cli/c.js", "cli/c.js -> cli/a.js"]);
  expect(() => importGraph(["cli/x.js"], () => 'const n = "./a.js"; export const m = () => import(n);')).toThrow("not a string literal");
});

// What the guard decides with, wherever it lives: a split of cli/guard.js that leaves one of these in a module outside
// CRITICAL takes it out of the critical tier without a word.
const GUARDED = ["markerOf", "validSession", "readMarker", "writeMarker", "isOrchestrator", "terminalMarkers", "NAME_MAX", "cleanName", "customNames", "nameTerminal", "guardedTerminals",
  "preToolUse", "verdict", "envelopeVerdict", "hook", "stopGate", "stopVerdict", "pseudoPromptVerdict", "breakerPath", "briefHook", "setRole", "install", "installAgent", "uninstall", "installPi", "uninstallPi"];
test("every export the guard decides with is defined in a CRITICAL module", () => {
  const where = new Map();
  for (const f of sources(["cli"])) for (const m of readFileSync(join(ROOT, f), "utf8").matchAll(/^export (?:async )?(?:function\*?|const|let|class) ([\w$]+)/gm)) where.set(m[1], [...(where.get(m[1]) ?? []), f]);
  expect(GUARDED.map((name) => [name, where.get(name) ?? []]).filter(([, files]) => files.length !== 1 || !matchesCritical(files[0]))).toEqual([]);
});
