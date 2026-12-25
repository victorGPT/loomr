import { test, expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { FLAGS, VALUES, run } from "../cli/feed.js";

const ROOT = join(import.meta.dir, "..");
const CAPS = { lines: 9938, help: 19259, flags: 72 };

const jsIn = (dir) => readdirSync(join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith(".js")).map((f) => join(ROOT, dir, f));
const linesOf = (path) => readFileSync(path, "utf8").split("\n").length - 1;

test("size only goes down: cli/ and core/ JS lines, loomr --help bytes and the flags every command shares stay within their caps; lower a cap after a cut, never raise one", async () => {
  const files = ["cli", "core"].flatMap(jsIn), size = {
    lines: files.reduce((n, f) => n + linesOf(f), 0),
    help: Buffer.byteLength((await run(["--help"], { env: { HOME: "/nowhere" } })).out),
    flags: new Set([...FLAGS, ...VALUES]).size,
  };
  expect(files.length).toBeGreaterThan(30);
  for (const [name, cap] of Object.entries(CAPS)) expect([name, size[name] > 0, size[name] <= cap || size[name] + " is over the cap of " + cap]).toEqual([name, true, true]);
});

const DEFAULT_SHAPE = [40,30], FILE_SHAPES = { "cli/feed.js": [33, 23], "cli/ledger.js": [27, 30], "cli/commands.js": [29, 27] };
const KNOWN_SHAPES = {
  "cli/serve.js handler": [436, 377],
  "cli/chat.js chatHub": [112, 63],
  "core/ledger.js foldEvent": [41, 54],
  "cli/guard.js leadExec": [37, 47],
  "cli/leads.js openWorkspace": [29, 45],
  "cli/notify-queue.js liveSnapshot": [54, 44],
  "core/ledger.js projector": [49, 44],
  "cli/submit.js executeSubmit": [68, 43],
  "cli/guard.js shellScan": [37, 43],
  "cli/notify-queue.js deliverBatch": [42, 41],
  "cli/decide.js decisionSettings": [29, 41],
  "cli/commands.js executeObserve": [39, 40],
  "cli/retire.js retireOne": [34, 39],
  "cli/terminals.js listLiveOrchestrators": [20, 38],
  "cli/notify-queue.js buildDeltaDigest": [28, 34],
  "cli/guard.js stopGate": [31, 34],
  "cli/config.js saveWebConfig": [38, 33],
  "core/view.js streamCards": [39, 33],
  "cli/db.js searchFts": [83, 32],
  "cli/guard.js brainBulkCopy": [28, 32],
  "cli/commands.js executeVerify": [49, 31],
  "cli/confine.js darwinProfile": [58, 31],
  "cli/confine.js drainOutbox": [41, 30],
  "cli/serve.js stateHub": [65, 27],
  "cli/db.js formatSnippetWindow": [53, 21],
  "cli/runtime.js makeRuntime": [41, 13],
  "cli/config.js configSchema": [48, 13],
  "cli/guard.js piExtension": [61, 2],
};
const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\w$]+|\?\?=?|\?\.|&&=?|\|\|=?|=>|[\s\S]/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])+\/[a-z]*/y, TEXT = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(?:`|\$\{)/y;
const BEFORE_REGEX = /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await|[^\w$)\]"]|=>|&&=?|\|\|=?|\?\?=?)$/;
const BRANCH = /^(?:if|for|while|case|catch|\?|&&=?|\|\|=?|\?\?=?)$/;

function tokens(src) {
  const out = [], holes = [];
  let at = 0, line = 1, depth = 0, prev = ";";
  const take = (re) => { re.lastIndex = at; const text = re.exec(src)?.[0] ?? src[at]; at += text.length; return text; };
  while (at < src.length) {
    const from = line, inHole = src[at] === "}" && holes.at(-1) === depth, literal = src[at] === "`" || inHole;
    if (inHole) { holes.pop(); depth--; }
    let text = literal ? src[at++] + take(TEXT) : take(src[at] === "/" && !/[/*]/.test(src[at + 1]) && BEFORE_REGEX.test(prev) ? REGEX : TOKEN);
    line += text.split("\n").length - 1;
    if (/^(?:\s|\/\/|\/\*)/.test(text)) continue;
    if (literal && text.endsWith("${")) { holes.push(++depth); prev = "("; continue; }
    if (literal || /^(?:["']|\/.)/.test(text)) text = '"';
    if (/^[)\]}]$/.test(text)) depth--;
    out.push({ text, from, line, depth, prev });
    if (/^[([{]$/.test(text)) depth++;
    prev = text;
  }
  return out;
}

function units(src) {
  const out = [];
  let unit = null, list = false, named = false;
  const open = (from) => { out.push(unit = { name: "", from, to: from, branches: 1 }); named = false; };
  for (const { text, from, line, depth, prev } of tokens(src)) {
    if (depth === 0 && /^(?:function|class|const|let|var)$/.test(text) && prev !== "=" && prev !== "=>") { list = !/^[fc](?:u|l)/.test(text); open(from); continue; }
    if (depth === 0 && list && text === ",") { open(from); continue; }
    if (depth === 0 && list && text === ";") { if (unit) unit.to = line; unit = null; list = false; continue; }
    if (!unit) continue;
    if (!named && /^[\w$]+$/.test(text)) { unit.name = text; named = true; }
    if (BRANCH.test(text) && !/^\??\.$/.test(prev)) unit.branches++;
    unit.to = line;
    if (!list && depth === 0 && text === "}") unit = null;
  }
  return out.map(({ name, from, to, branches }) => ({ name, lines: to - from + 1, branches }));
}

test("the shape scanner counts lines and branches, and is not fooled by strings, templates, regexes, optional chaining or .catch", () => {
  const src = [
    "import { a } from \"./a.js\";",
    "const one = (x) => x?.y ?? \"if (a && b)\", two = /[/?]||&&/g;",
    "export async function three(x) {",
    "  if (x && x.z) return `? ${x ? `${x || 1}` : \"}\"} &&`;",
    "  for (const y of x) y.catch(() => { while (y) y.w ||= 2; });",
    "  try { x(); } catch { x(); }",
    "}",
  ].join("\n");
  expect(units(src)).toEqual([{ name: "one", lines: 1, branches: 2 }, { name: "two", lines: 1, branches: 1 }, { name: "three", lines: 5, branches: 9 }]);
});

test("functions only get flatter: every top-level one in cli/ and core/ keeps to its file's lines and branches; a known giant never grows, and leaves the list once it fits", () => {
  const all = ["cli", "core"].flatMap(jsIn).flatMap((path) => units(readFileSync(path, "utf8")).map((u) => ({ ...u, at: relative(ROOT, path) + " " + u.name, file: relative(ROOT, path) })));
  const over = (u, [lines, branches]) => u.lines > lines || u.branches > branches, limit = (u) => FILE_SHAPES[u.file] ?? DEFAULT_SHAPE;
  expect(all.length).toBeGreaterThan(1000);
  expect(all.filter((u) => over(u, KNOWN_SHAPES[u.at] ?? limit(u))).map((u) => `${u.at}: ${u.lines} lines, ${u.branches} branches`)).toEqual([]);
  expect(Object.keys(KNOWN_SHAPES).filter((at) => !all.some((u) => u.at === at && over(u, limit(u))))).toEqual([]);
});
