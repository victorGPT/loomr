import { test, expect } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const DIRS = ["core", "cli", "web/src", "mods", "tests"];
const SKIP = new Set(["node_modules", "dist"]);
const LINK = /https?:\/\/\S+/;
const BEFORE_EXPR = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await", "extends"]);
const WORD = /[\w$#\\]/;

export function sources(dirs = DIRS) {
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

export function comments(src, jsx = false) {
  const n = src.length, found = [], stack = [{ mode: "code", depth: 0 }];
  let i = src.startsWith("#!") ? (src.indexOf("\n") + 1 || n) : 0, expr = false;
  const lineOf = (at) => src.slice(0, at).split("\n").length;
  const fail = (what, at) => { throw new Error(what + " at line " + lineOf(at)); };
  const comment = (at) => {
    const block = src[at + 1] === "*", close = block ? src.indexOf("*/", at + 2) : src.indexOf("\n", at);
    if (block && close < 0) fail("unterminated comment", at);
    const end = block ? close + 2 : close < 0 ? n : close;
    found.push({ start: at, end, line: lineOf(at), text: src.slice(at, end) });
    return end;
  };
  const quoted = (at) => {
    let j = at + 1;
    for (; j < n && src[j] !== src[at]; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === "\n") fail("unterminated string", at);
    }
    if (j >= n) fail("unterminated string", at);
    return j + 1;
  };
  const regex = (at) => {
    let j = at + 1, inClass = false;
    for (; j < n; j++) {
      const c = src[j];
      if (c === "\\") j++;
      else if (c === "\n") fail("unterminated regex", at);
      else if (inClass) inClass = c !== "]";
      else if (c === "[") inClass = true;
      else if (c === "/") break;
    }
    if (j >= n) fail("unterminated regex", at);
    for (j++; /[a-z]/i.test(src[j] ?? ""); j++);
    return j;
  };
  const elementDone = () => { if (stack.at(-1).mode === "code") expr = true; };
  const prevChar = (at) => { let j = at - 1; while (j >= 0 && /\s/.test(src[j])) j--; return src[j]; };
  while (i < n) {
    const top = stack.at(-1), c = src[i], next = src[i + 1];
    if (top.mode === "template") {
      if (c === "\\") i += 2;
      else if (c === "$" && next === "{") { stack.push({ mode: "code", depth: 0 }); i += 2; expr = false; }
      else if (c === "\x60") { stack.pop(); i++; expr = true; }
      else i++;
    } else if (top.mode === "children") {
      if (c === "{") { stack.push({ mode: "code", depth: 0, open: i, from: found.length }); i++; expr = false; }
      else if (c === "<") {
        let j = i + 1;
        while (/\s/.test(src[j] ?? "")) j++;
        if (src[j] === "/") { stack.push({ mode: "tag", closing: true }); i = j + 1; }
        else { stack.push({ mode: "tag" }); i++; }
      } else i++;
    } else if (top.mode === "tag") {
      if (c === "/" && (next === "/" || next === "*")) i = comment(i);
      else if (c === "{") { stack.push({ mode: "code", depth: 0 }); i++; expr = false; }
      else if (c === '"' || c === "'") { const close = src.indexOf(c, i + 1); if (close < 0) fail("unterminated attribute", i); i = close + 1; }
      else if (c === "/" && next === ">") { stack.pop(); i += 2; elementDone(); }
      else if (c === ">") {
        stack.pop(); i++;
        if (!top.closing) stack.push({ mode: "children" });
        else if (stack.pop()?.mode !== "children") fail("closing tag without an element", i);
        else elementDone();
      } else i++;
    } else if (c === "/" && (next === "/" || next === "*")) i = comment(i);
    else if (c === '"' || c === "'") { i = quoted(i); expr = true; }
    else if (c === "\x60") { stack.push({ mode: "template" }); i++; }
    else if (c === "/") { if (expr) { i++; expr = false; } else { i = regex(i); expr = true; } }
    else if (c === "<" && jsx && !expr) { stack.push({ mode: "tag" }); i++; }
    else if (c === "{") { top.depth++; i++; expr = false; }
    else if (c === "}") {
      if (top.depth > 0) { top.depth--; i++; expr = false; continue; }
      if (stack.length === 1) fail("unbalanced }", i);
      stack.pop();
      if (top.open !== undefined) {
        const inner = found.slice(top.from);
        let rest = src.slice(top.open + 1, i);
        for (const k of inner.toReversed()) rest = rest.slice(0, k.start - top.open - 1) + rest.slice(k.end - top.open - 1);
        if (inner.length && !rest.trim()) for (const k of inner) k.slot = [top.open, i + 1];
      }
      i++;
    } else if (c === ")" || c === "]") { i++; expr = true; }
    else if ((c === "+" || c === "-") && next === c) i += 2;
    else if (WORD.test(c) || c > "\x7f") {
      const start = i;
      while (i < n && (WORD.test(src[i]) || src[i] > "\x7f")) i++;
      expr = !BEFORE_EXPR.has(src.slice(start, i)) || prevChar(start) === ".";
    } else if (/\s/.test(c)) i++;
    else { i++; expr = false; }
  }
  if (stack.length > 1) fail("unterminated " + stack.at(-1).mode, n);
  for (const k of found) k.slot ??= [k.start, k.end];
  return found;
}

export const violations = (path, src) =>
  comments(src, path.endsWith(".jsx")).filter((k) => !LINK.test(k.text)).map((k) => path + ":" + k.line + " " + src.slice(...k.slot).replace(/\s+/g, " ").slice(0, 100));

const read = (f) => readFileSync(join(ROOT, f), "utf8");

test("every comment in core, cli, web/src, mods and tests names a URL", () => {
  const files = sources();
  for (const f of ["core/contract.js", "cli/guard.js", "web/src/main.jsx", "mods/loomr/loomr.js", "tests/comments.test.js", "tests/loomr/fixtures.mjs"]) expect(files).toContain(f);
  expect(files.some((f) => /^mods\/[^/]+\/(?:kit|core)\//.test(f))).toBe(false);
  expect(files.flatMap((f) => violations(f, read(f)))).toEqual([]);
});

test("every comment the scanner finds is one the transpiler drops, so code is never read as a comment", () => {
  const transpilers = { js: new Bun.Transpiler({ loader: "js" }), jsx: new Bun.Transpiler({ loader: "jsx" }) };
  const files = sources();
  expect(files.length).toBeGreaterThan(200);
  for (const f of files) {
    const src = read(f), t = f.endsWith(".jsx") ? transpilers.jsx : transpilers.js;
    let blank = src;
    for (const k of comments(src, f.endsWith(".jsx")).toReversed()) blank = blank.slice(0, k.start) + (k.text.includes("\n") ? "\n" : " ") + blank.slice(k.end);
    expect([f, t.transformSync(blank)]).toEqual([f, t.transformSync(src)]);
  }
});

test("the scanner catches line, block, trailing and JSX comments, and allows a comment that names a URL", () => {
  const src = "// prose\nconst x = 1; // trailing prose\n/* block\n   prose */\nf(); /* see https://example.com/a */\n// https://example.com/b\n";
  expect(comments(src).map((k) => [k.line, k.text])).toEqual([[1, "// prose"], [2, "// trailing prose"], [3, "/* block\n   prose */"], [5, "/* see https://example.com/a */"], [6, "// https://example.com/b"]]);
  expect(violations("cli/x.js", src)).toEqual(["cli/x.js:1 // prose", "cli/x.js:2 // trailing prose", "cli/x.js:3 /* block prose */"]);
  const page = 'export const A = () => (\n  <div className="a">\n    {/* jsx prose */}\n    {x /* inline */}\n    <a href="https://x.y" title=\'//t\'>// text, not a comment</a>\n    {/* https://example.com/c */}\n  </div>\n);\n';
  expect(comments(page, true).map((k) => [k.line, k.text, page.slice(...k.slot)])).toEqual([[3, "/* jsx prose */", "{/* jsx prose */}"], [4, "/* inline */", "/* inline */"], [6, "/* https://example.com/c */", "{/* https://example.com/c */}"]]);
  expect(violations("web/src/a.jsx", page)).toEqual(["web/src/a.jsx:3 {/* jsx prose */}", "web/src/a.jsx:4 /* inline */"]);
  expect(comments("#!/usr/bin/env bun\nrun();\n")).toEqual([]);
});

test("the scanner reads no comment out of strings, templates or regex literals", () => {
  const src = [
    'const a = "// not" + \'/* not */\' + "\\" // still not";',
    "const t = \x60// not ${\x60/* nested ${\"//\"} */\x60} still // not ${{ a: \"}\" }.a}\x60;",
    "const r = /\\/\\/ not/g, k = /[/*]/.test(x), d = a / b / c, e = (a) / 2;",
    "if (ok) x = typeof /\\/*/; else y = z ? /a\\// : [/b/][0];",
    "const s = obj.return / 2 + i++ / 3;",
    "const page = () => <p title=\"// not\" data-x={\"/* not */\"}>// text {\x60// not\x60} <br />https://x.y</p>;",
  ].join("\n");
  expect(comments(src, true)).toEqual([]);
});

test("the scanner refuses a source it cannot read to the end", () => {
  for (const bad of ['const a = "open', "const t = \x60open", "/* open", "const r = /open", "f(); }", "<div>open"]) expect(() => comments(bad, true)).toThrow();
});
