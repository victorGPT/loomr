import { test, expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FLAGS, VALUES, run } from "../cli/feed.js";

const ROOT = join(import.meta.dir, "..");
const CAPS = { lines: 9948, help: 19259, flags: 72 };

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
