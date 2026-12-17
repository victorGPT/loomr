// Functional core, imperative shell: the core files compute and never reach the machine. Each is scanned with everything it
// imports, so I/O cannot come in through a helper either.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const CORE = ["cli/manifold.js", "cli/search.js", "web/src/slash.js", "mods/spec01-panel/outline.js"];
const js = new Bun.Transpiler({ loader: "js" });

// Only a relative import is allowed, which rules out node:fs, node:child_process, node:net, node:http and their bare names. The
// transpiler drops the comments, so prose may name what code may not.
const imports = (src) => js.scanImports(src).map((i) => i.path);
const GLOBALS = /(?<![\w$])(?:Bun|process|globalThis|require|WebSocket|XMLHttpRequest|EventSource|eval)(?![\w$])|(?<![\w$.])fetch(?![\w$])|(?<![\w$.])import\s*\(/g;
const impurities = (src) => [...imports(src).filter((p) => !/^\.\.?\//.test(p)), ...(js.transformSync(src).match(GLOBALS) ?? [])];

function closure(entry) {
  const seen = new Set(), todo = [join(ROOT, entry)];
  while (todo.length) {
    const at = todo.pop();
    if (seen.has(at)) continue;
    seen.add(at);
    todo.push(...imports(readFileSync(at, "utf8")).filter((p) => p.startsWith(".")).map((p) => join(dirname(at), p)));
  }
  return [...seen].map((p) => relative(ROOT, p));
}

for (const entry of CORE) test("pure, with all it imports: " + entry, () => {
  expect(closure(entry).map((f) => [f, impurities(readFileSync(join(ROOT, f), "utf8"))]).filter(([, found]) => found.length)).toEqual([]);
});

test("cli/manifold.js imports nothing and reads neither the clock nor chance", () => {
  const src = readFileSync(join(ROOT, "cli/manifold.js"), "utf8");
  expect(imports(src)).toEqual([]);
  expect(js.transformSync(src)).not.toMatch(/\bDate\b|\bMath\.random\b|\bperformance\b/);
});

test("the scan sees every way in, and is not fooled by comments or look-alike names", () => {
  for (const src of [
    'import fs from "node:fs";', 'import { spawn } from "node:child_process";', 'import "node:net";', 'import * as http from "node:http";', 'import { readFileSync } from "fs";',
    'export { readFileSync } from "node:fs";', 'const fs = await import("node:fs");', 'const n = "node:" + "fs"; export const m = import(n);', 'const fs = require("node:fs");',
    'export const p = Bun.spawn(["ls"]);', 'export const { spawn } = Bun;', 'export const r = () => fetch("/x");', 'export const f = fetch;', 'export const r = () => globalThis.fetch("/x");', "export const e = process.env;",
  ]) expect([src, impurities(src).length > 0]).toEqual([src, true]);
  for (const src of ['// fetch("x"), Bun.spawn, import "node:fs"\nexport const a = 1;', 'import { b } from "./b.js";\nexport const prefetch = (x) => x.fetch + x.fetchAll + b;', "export const processed = 1, evaluate = 2;"]) expect([src, impurities(src)]).toEqual([src, []]);
});
