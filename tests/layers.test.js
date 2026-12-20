// R3, the layers: core/ is the pure kernel at the bottom; cli/, web/src/ and mods/ are shells above it that share it and never
// each other's insides. So no shell code reaches into mods/ (what a mod and the web share lives in core/), core/ imports only
// core/, and a mod imports only its own folder: Herdr loads no module from outside it, so a mod reads the kernel as its own
// ./core/<f>.js, the copy install.sh makes of core/<f>.js. And a top-level function or constant is written once: two files
// with the same name for the same body are one helper that drifted apart in waiting. The scans read code the way the bundler
// does (Bun.Transpiler), so comments and strings do not count.
import { test, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const scanners = { js: new Bun.Transpiler({ loader: "js" }), jsx: new Bun.Transpiler({ loader: "jsx" }) };
const scanner = (path) => (path.endsWith(".jsx") ? scanners.jsx : scanners.js);

// The product's modules: core/, cli/, web/src/, mods/, without what install.sh and Herdr generate in a mod (kit/, core/) or a build.
function sources(dirs) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      const path = dir + "/" + name;
      if (statSync(join(ROOT, path)).isDirectory()) { if (!["node_modules", "dist"].includes(name) && !/^mods\/[^/]+\/(?:kit|core)$/.test(path)) walk(path); }
      else if (/\.(?:m?js|jsx)$/.test(name)) out.push(path);
    }
  };
  for (const d of dirs) if (existsSync(join(ROOT, d))) walk(d);
  return out;
}
const PROD = ["core", "cli", "web/src", "mods"];

// Every import of a module, static (import, export from) or dynamic (import(), require), as [kind, spec, where it lands]: a
// relative one resolved from the repo root, a package or builtin as written. An import() whose target is not a literal throws,
// since nothing could say where it goes.
function importsOf(file, src) {
  const t = scanner(file), found = t.scanImports(src);
  const calls = (t.transformSync(src).match(/(?<![\w$.])import\s*\(/g) ?? []).length;
  if (calls > found.filter((i) => i.kind === "dynamic-import").length) throw new Error(file + ": an import() whose target is not a string literal");
  return found.map((i) => [i.kind === "dynamic-import" || i.kind === "require-call" ? "dynamic" : "static", i.path, /^\.\.?\//.test(i.path) ? relative(ROOT, join(ROOT, dirname(file), i.path.replace(/[?#].*$/, ""))) : i.path]);
}

// What breaks the layers, one line each: "<file> -> <spec> (<kind>): <rule>".
function violations(files, readFile) {
  const out = [];
  for (const f of files) for (const [kind, spec, to] of importsOf(f, readFile(f))) {
    const bad = (rule) => out.push(f + " -> " + spec + " (" + kind + "): " + rule);
    const rel = /^\.\.?\//.test(spec);
    if (f.startsWith("core/")) { if (!rel || !to.startsWith("core/")) bad("core/ imports only core/"); continue; }
    if ((f.startsWith("cli/") || f.startsWith("web/src/")) && to.startsWith("mods/")) bad("cli/ and web/src/ never import mods/; share through core/");
    const mod = /^mods\/[^/]+\//.exec(f)?.[0];
    if (mod && rel && !to.startsWith(mod)) bad("a mod imports only its own folder (Herdr loads nothing outside it); the kernel is ./core/");
    const kernel = /^mods\/[^/]+\/core\/([^/]+\.js)$/.exec(to);
    if (mod && kernel && !files.includes("core/" + kernel[1])) bad("no core/" + kernel[1] + " for install.sh to copy");
  }
  return out.sort();
}

// --- verbatim copies ----------------------------------------------------------------------------------------------------
const KW = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
// The bracket depth at each character of transpiled code, strings, templates, comments and regex literals skipped.
function depths(src) {
  const d = new Int32Array(src.length + 1), tpl = [];
  let depth = 0, i = 0, prev = "";
  const mark = (a, b) => { for (let k = a; k < b; k++) d[k] = depth; };
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i), j = e < 0 ? src.length : e; mark(i, j); i = j; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2), j = e < 0 ? src.length : e + 2; mark(i, j); i = j; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < src.length && src[j] !== c) { if (src[j] === "\\") j++; j++; } mark(i, j + 1); i = j + 1; prev = "a"; continue; }
    if (c === "/" && !(/[\w$)\]]/.test(prev) && !KW.has(prev))) {
      let j = i + 1, cls = false;
      while (j < src.length && (cls || src[j] !== "/")) { if (src[j] === "\\") j++; else if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; j++; }
      j++; while (/[a-z]/.test(src[j] ?? "")) j++;
      mark(i, j); i = j; prev = "a"; continue;
    }
    if (c === "`" || (c === "}" && tpl.length && tpl[tpl.length - 1] === depth)) {
      if (c === "}") { tpl.pop(); depth--; }
      let j = i + 1;
      while (j < src.length && src[j] !== "`" && !(src[j] === "$" && src[j + 1] === "{")) { if (src[j] === "\\") j++; j++; }
      mark(i, j);
      if (src[j] === "$") { depth++; tpl.push(depth); mark(j, j + 2); i = j + 2; prev = "("; continue; }
      mark(j, j + 1); i = j + 1; prev = "a"; continue;
    }
    if ("([{".includes(c)) { d[i] = depth++; i++; prev = c; continue; }
    if (")]}".includes(c)) { d[i] = --depth; i++; prev = c; continue; }
    d[i] = depth;
    if (/[\w$]/.test(c)) { let j = i; while (/[\w$]/.test(src[j] ?? "")) j++; mark(i, j); prev = src.slice(i, j); if (!KW.has(prev)) prev = "a"; i = j; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return d;
}

// A module's top-level symbols, [{name, text}]: each function, class and declarator.
function symbols(path, src) {
  const code = scanner(path).transformSync(src), d = depths(code), out = [];
  const starts = [...code.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(function\*?|class|const|let|var)\s/gm)].filter((m) => d[m.index] === 0).map((m) => ({ at: m.index, kind: m[1] }));
  const blockEnd = (from) => { let open = false; for (let k = from; k < code.length; k++) { if (d[k] === 0 && code[k] === "{") open = true; if (open && d[k] === 0 && code[k] === "}") return k + 1; } return code.length; };
  const stmtEnd = (from) => { for (let k = from; k < code.length; k++) if (d[k] === 0 && code[k] === ";") return k + 1; return code.length; };
  for (const s of starts) {
    const block = s.kind.startsWith("function") || s.kind === "class", end = block ? blockEnd(s.at) : stmtEnd(s.at + 1), text = code.slice(s.at, end);
    if (block) { const n = /(?:function\*?|class)\s+([\w$]+)/.exec(text); if (n) out.push({ name: n[1], text }); continue; }
    let a = s.at + /^(?:export\s+)?(?:const|let|var)\s+/.exec(text)[0].length;
    for (let k = a; k <= end; k++) if (k === end || (d[k] === 0 && (code[k] === "," || code[k] === ";"))) {
      const piece = code.slice(a, k).trim(), n = /^([\w$]+)\s*=/.exec(piece);
      if (n) out.push({ name: n[1], text: piece });
      a = k + 1;
    }
  }
  return out;
}

// Same-named top-level symbols of 40 bytes or more in two or more files whose bodies match once whitespace and export are
// ignored: "name @ file file ...".
function verbatimCopies(files, readFile) {
  const by = new Map(), norm = (t) => t.replace(/\/\/[^\n]*/g, "").replace(/\s+/g, " ").replace(/^export\s+/, "").trim();
  for (const f of files) for (const s of symbols(f, readFile(f))) if (s.text.length >= 40) (by.get(s.name) ?? by.set(s.name, []).get(s.name)).push({ file: f, body: norm(s.text) });
  return [...by].filter(([, v]) => new Set(v.map((s) => s.file)).size > 1 && new Set(v.map((s) => s.body)).size === 1).map(([name, v]) => name + " @ " + [...new Set(v.map((s) => s.file))].join(" ")).sort();
}

// --- the product -----------------------------------------------------------------------------------------------------------
const files = sources(PROD);

test("the layers hold: no shell imports mods/, core/ imports only core/, a mod only its own folder", () => {
  for (const f of ["core/view.js", "core/herd.js", "cli/feed.js", "web/src/App.jsx", "mods/loomr/loomr.js", "mods/spec01-panel/main.js"]) expect(files).toContain(f);
  expect(files.filter((f) => /^mods\/[^/]+\/(?:kit|core)\//.test(f))).toEqual([]);
  expect(files.flatMap((f) => importsOf(f, read(f))).length).toBeGreaterThan(300);
  expect(violations(files, read)).toEqual([]);
});

test("each mod reads the kernel only through its own ./core/, which install.sh fills from core/", () => {
  const used = new Set(files.filter((f) => f.startsWith("mods/")).flatMap((f) => importsOf(f, read(f)).map(([, , to]) => /^mods\/[^/]+\/core\/([^/]+\.js)$/.exec(to)?.[1]).filter(Boolean)));
  for (const f of ["view.js", "herd.js", "agylog.js", "outline.js"]) expect(used).toContain(f);
  expect(read("install.sh")).toContain('cp "$src"/core/*.js "$1/core/"');
  expect(read(".gitignore").split("\n")).toContain("mods/*/core/");
});

test("no top-level helper is written twice: verbatim copies across the product are 0", () => {
  expect(files.reduce((n, f) => n + symbols(f, read(f)).length, 0)).toBeGreaterThan(1500);
  expect(verbatimCopies(files, read)).toEqual([]);
});

// The CLI and the server are two adapters over the shared domain operations of cli/commands.js: no product module but the
// entry loads the CLI router, so the server can never route through argv again.
test("no product module but cli/main.js imports cli/feed.js, and cli/commands.js loads neither adapter", () => {
  const into = (target) => files.filter((f) => importsOf(f, read(f)).some(([, , to]) => to === target)).sort();
  expect(into("cli/feed.js")).toEqual(["cli/main.js"]);
  expect(into("cli/serve.js")).toEqual(["cli/main.js"]);
  expect(into("cli/commands.js")).toEqual(expect.arrayContaining(["cli/feed.js", "cli/serve.js"]));
  expect(importsOf("cli/commands.js", read("cli/commands.js")).map(([, , to]) => to).filter((to) => ["cli/feed.js", "cli/serve.js", "cli/main.js"].includes(to))).toEqual([]);
});

test("mods/loomr-flockbook is gone: its pure helpers are core/herd.js", () => {
  expect(existsSync(join(ROOT, "mods/loomr-flockbook"))).toBe(false);
});

// --- the scans themselves --------------------------------------------------------------------------------------------------
test("the import scan sees static, re-exported, dynamic and required imports, and names each broken rule", () => {
  const fake = {
    "core/a.js": 'import { b } from "./b.js";\nimport fs from "node:fs";\nexport * from "../cli/c.js";',
    "core/b.js": '// import { x } from "../mods/loomr/x.js";\nexport const b = "../mods/loomr/x.js";',
    "cli/c.js": 'import { v } from "../core/b.js";\nexport const late = () => import("../mods/loomr/x.js");',
    "web/src/d.jsx": 'import { h } from "../../mods/loomr/x.js";\nexport const D = () => <p>{h}</p>;',
    "web/src/e.js": 'export { leads } from "../../mods/loomr/leads.js";\nconst r = require("../../mods/spec01-panel/main.js");',
    "mods/loomr/x.js": 'import { v } from "./core/view.js";\nimport { z } from "./core/zzz.js";\nimport { t } from "../spec01-kit/tokens.js";\nimport { View } from "gpui-kit";',
    "core/view.js": "export const v = 1;",
  };
  expect(violations(Object.keys(fake), (f) => fake[f])).toEqual([
    "cli/c.js -> ../mods/loomr/x.js (dynamic): cli/ and web/src/ never import mods/; share through core/",
    "core/a.js -> ../cli/c.js (static): core/ imports only core/",
    "core/a.js -> node:fs (static): core/ imports only core/",
    "mods/loomr/x.js -> ../spec01-kit/tokens.js (static): a mod imports only its own folder (Herdr loads nothing outside it); the kernel is ./core/",
    "mods/loomr/x.js -> ./core/zzz.js (static): no core/zzz.js for install.sh to copy",
    "web/src/d.jsx -> ../../mods/loomr/x.js (static): cli/ and web/src/ never import mods/; share through core/",
    "web/src/e.js -> ../../mods/loomr/leads.js (static): cli/ and web/src/ never import mods/; share through core/",
    "web/src/e.js -> ../../mods/spec01-panel/main.js (dynamic): cli/ and web/src/ never import mods/; share through core/",
  ]);
  expect(() => importsOf("web/src/f.js", 'const m = "../../mods/x.js"; export const g = () => import(m);')).toThrow("not a string literal");
});

test("the copy scan finds same-named, same-bodied top-level symbols and nothing else", () => {
  const fake = {
    "cli/a.js": "const isObj = (v) => v !== null && typeof v === \"object\" && !Array.isArray(v);\nexport function sum(xs) { return xs.reduce((a, b) => a + b, 0); }\nconst short = 1;",
    "cli/b.js": "export const isObj = (v) =>   v !== null && typeof v === \"object\"\n  && !Array.isArray(v); // the same, spaced out\nfunction sum(xs) { return xs.reduce((a, b) => a + b, 1); }\nconst short = 1;",
    "web/src/c.jsx": "const isObj = (v) => v !== null && typeof v === \"object\" && !Array.isArray(v);\nexport const View = () => <div class=\"a\">{\"}\"}</div>;",
    "mods/m/d.js": "export const View = () => { const s = \`${1}}\`; return s + \"long enough to be counted\"; };",
  };
  expect(verbatimCopies(Object.keys(fake), (f) => fake[f])).toEqual(["isObj @ cli/a.js cli/b.js web/src/c.jsx"]);
});
