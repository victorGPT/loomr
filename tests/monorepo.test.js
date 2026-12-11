// One repo, one install: the native Herdr mod lives in mods/loomr with Flockbook's MIT notice, and install.sh /
// uninstall.sh default to it, never to a second checkout (~/loomr-flockbook). The sandboxed install itself is in
// tests/uninstall.test.js (no LOOMR_MOD_SRC, no ~/loomr-flockbook, mods/loomr linked from the copied checkout).
import { test, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..");
const read = (p) => readFileSync(join(REPO, p), "utf8");

test("mods/loomr is in this repo: main.js, mod.json named loomr, and Flockbook's MIT LICENSE (Minchen Lee)", () => {
  expect(existsSync(join(REPO, "mods/loomr/main.js"))).toBe(true);
  expect(JSON.parse(read("mods/loomr/mod.json"))).toMatchObject({ name: "loomr", title: "Loomr" });
  const lic = read("mods/loomr/LICENSE");
  expect(lic).toContain("MIT License");
  expect(lic).toContain("Copyright (c) 2026 Minchen Lee");
  expect(read("LICENSE")).toContain("Copyright (c) 2026 victorGPT");
});

test("install.sh and uninstall.sh default the loomr mod to $src/mods/loomr, not ~/loomr-flockbook", () => {
  for (const f of ["install.sh", "uninstall.sh"]) {
    expect(read(f)).toContain('loomr_mod="${LOOMR_MOD_SRC:-$src/mods/loomr}"');
    expect(read(f)).not.toContain("loomr-flockbook/herdr-app");
  }
});

test("the READMEs ask for one clone only and credit Flockbook", () => {
  for (const f of ["README.md", "README.zh-CN.md", "AGENT.md"]) {
    const s = read(f);
    expect(s).not.toContain("git clone https://github.com/victorGPT/loomr-flockbook");
    expect(s).not.toContain("~/loomr-flockbook");
    expect(s).toContain("https://github.com/minchenlee/flockbook");
  }
});
