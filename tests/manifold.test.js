// core/manifold.js: what a numstat says about a change, the repo's usual shape, and which changes fall outside it.
import { test, expect } from "bun:test";
import { fitManifold, isTestFile, modZ, parseNumstat, scoreAnomaly } from "../core/manifold.js";

const row = (path, added = 10, deleted = 0) => added + "\t" + deleted + "\t" + path;
const change = (...rows) => parseNumstat(rows.join("\n"));
// n files over the given number of directories, every third one a test.
const spread = (n, lines, dirs = 3) => change(...Array.from({ length: n }, (_, i) => row("d" + (i % dirs) + "/f" + i + (i % 3 === 2 ? ".test.js" : ".js"), lines)));
// Commits shaped like this repo's: median 5 files (MAD 2), about 280 lines (MAD of log1p near 0.9), 3 directories (MAD 1).
const USUAL = [[2, 30, 1], [3, 35, 2], [3, 40, 2], [4, 45, 3], [5, 55, 3], [5, 60, 3], [5, 56, 3], [6, 70, 4], [7, 80, 4], [8, 90, 4], [9, 100, 5], [3, 20, 2]].map((s) => spread(...s));
const BASELINE = fitManifold(USUAL);

test("parseNumstat: counts, splits production from tests and prose, and leaves the generated page out", () => {
  const c = parseNumstat(["commit 1234567", "Author: a", "", "    3\tnot a row", row("cli/a.js", 30, 10), row("tests/a.test.js", 20, 0), row("README.md", 5, 5), row("docs/x.html", 10, 0), row("web/dist/index.html", 900, 900), "-\t-\tassets/logo.png", ""].join("\n"));
  expect(c).toMatchObject({ files: 5, added: 65, deleted: 15, rawLines: 80, prodLines: 40, testLines: 20, dirCount: 5 });
  expect(c.logLines).toBeCloseTo(Math.log(81), 10);
  expect(c.changed).toEqual(["cli/a.js", "tests/a.test.js", "README.md", "docs/x.html", "assets/logo.png"]);
  expect(Object.keys(c).sort()).toEqual(["added", "changed", "deleted", "dirCount", "entropy", "files", "logLines", "prodLines", "rawLines", "testLines"]);
});

test("parseNumstat: entropy is 0 for one file and log2(n) for n equal ones; nothing in, zeros out", () => {
  expect(change(row("a.js", 50)).entropy).toBe(0);
  expect(change(row("a.js"), row("b.js"), row("c.js"), row("d.js")).entropy).toBeCloseTo(2, 10);
  expect(change(row("a.js", 97), row("b.js", 1), row("c.js", 1), row("d.js", 1)).entropy).toBeLessThan(0.3);
  for (const none of ["", null, undefined, "\n\n"]) expect(parseNumstat(none)).toEqual({ files: 0, added: 0, deleted: 0, rawLines: 0, logLines: 0, prodLines: 0, testLines: 0, dirCount: 0, entropy: 0, changed: [] });
  expect(change("-\t-\ta.png", "0\t0\tempty.js")).toMatchObject({ files: 2, rawLines: 0, entropy: 0 });
});

test("parseNumstat: a path is taken as it stands, spaces, quotes and arrows included", () => {
  expect(change(row("my dir/a b.js"), row('"tests/a\\tb.js"'), row("src/x => web/dist/index.html"))).toMatchObject({ changed: ["my dir/a b.js", "tests/a\\tb.js", "src/x => web/dist/index.html"], testLines: 10, prodLines: 20 });
  for (const f of ["tests/a.js", "src/__tests__/b.js", "a.spec.ts", "web/smoke.js"]) expect([f, isTestFile(f)]).toEqual([f, true]);
  for (const f of ["src/contest.js", "latest/a.js", "web/smoke.jsx"]) expect([f, isTestFile(f)]).toEqual([f, false]);
});

test("fitManifold: median and MAD over the commits that change production code, null under 10 of them", () => {
  expect(BASELINE).toMatchObject({ samples: 12, files: { median: 5, mad: 2 }, dirCount: { median: 3, mad: 1 } });
  expect(BASELINE.logLines.median).toBeCloseTo(5.6, 0);
  const docs = Array.from({ length: 20 }, () => change(row("README.md", 400)));
  expect(fitManifold([...USUAL, ...docs])).toEqual(BASELINE);
  expect(fitManifold([...USUAL.slice(0, 9), ...docs])).toBeNull();
  expect(fitManifold(USUAL.slice(0, 10))).toMatchObject({ samples: 10 });
  expect(fitManifold([])).toBeNull();
});

test("modZ is 0.6745 * (x - median) / MAD, and finite when the MAD is 0", () => {
  expect(modZ(20, { median: 5, mad: 2 })).toBeCloseTo(5.05875, 10);
  expect(modZ(5, { median: 5, mad: 0 })).toBe(0);
  expect(Number.isFinite(modZ(6, { median: 5, mad: 0 }))).toBe(true);
});

test("a blast radius far outside the usual is an anomaly on each axis alone", () => {
  // 5 files +- 2: 15 files score 3.37 and pass, 16 score 3.71 and do not
  expect(scoreAnomaly(spread(15, 20), BASELINE)).toMatchObject({ ok: true, reasons: [] });
  expect(scoreAnomaly(spread(16, 20), BASELINE)).toMatchObject({ ok: false, reasons: ["files: 16 against a usual 5 (z 3.7 > 3.5)"] });
  expect(scoreAnomaly(spread(12, 5, 12), BASELINE).reasons).toEqual([expect.stringMatching(/^directories: 12 against a usual 3 /)]);
  const small = fitManifold(Array.from({ length: 12 }, (_, i) => spread(5, 2 + (i % 3))));
  expect(scoreAnomaly(spread(5, 200), small).reasons).toEqual([expect.stringMatching(/^lines: 1000 against a usual 15 /)]);
});

test("normal features pass, the usual commits themselves and a small one included", () => {
  for (const c of [...USUAL, spread(1, 1, 1), spread(10, 60, 5), change(row("src/a.js", 400), row("tests/a.test.js", 200))]) expect(scoreAnomaly(c, BASELINE)).toMatchObject({ ok: true, reasons: [] });
});

test("a repo whose commits are all alike still lets an ordinary change through, and stops a huge one", () => {
  const alike = fitManifold(Array.from({ length: 30 }, () => change(row("src/a.js", 10))));
  expect(scoreAnomaly(change(row("src/a.js", 30), row("tests/a.test.js", 30)), alike).ok).toBe(true);
  expect(scoreAnomaly(spread(20, 5), alike).ok).toBe(false);
});

test("untested production code and a massive rewrite are anomalies with or without a baseline", () => {
  for (const b of [BASELINE, null]) {
    expect(scoreAnomaly(change(row("src/a.js", 100, 50)), b).reasons).toEqual(["untested_prod: 150 production lines changed and no test line (limit 150)"]);
    expect(scoreAnomaly(change(row("src/a.js", 149)), b).ok).toBe(true);
    expect(scoreAnomaly(change(row("src/a.js", 150), row("tests/a.test.js", 1)), b).ok).toBe(true);
    expect(scoreAnomaly(change(row("README.md", 300), row("docs/a.md", 100)), b).ok).toBe(true); // prose needs no test
    expect(scoreAnomaly(change(row("src/a.js", 700, 300), row("tests/a.test.js", 500)), b).reasons).toEqual(["massive_rewrite: 1500 lines changed (limit 1500)"]);
    expect(scoreAnomaly(change(row("src/a.js", 699, 300), row("tests/a.test.js", 500)), b).ok).toBe(true);
  }
  expect(scoreAnomaly(spread(60, 1, 60), null).ok).toBe(true); // a young repo has no usual to compare with
});

test("the limits are the caller's to set, and the metrics are always reported", () => {
  const c = change(row("src/a.js", 40), row("src/b.js", 40));
  expect(scoreAnomaly(c, null)).toEqual({ ok: true, reasons: [], metrics: { files: 2, rawLines: 80, prodLines: 80, testLines: 0, dirCount: 1, entropy: 1 } });
  expect(scoreAnomaly(c, null, { maxUntestedProd: 80, maxRawLines: 80 })).toMatchObject({ ok: false, reasons: [expect.stringMatching(/^untested_prod/), expect.stringMatching(/^massive_rewrite/)], metrics: { files: 2 } });
  expect(scoreAnomaly(spread(16, 20), BASELINE, { zThreshold: 4 }).ok).toBe(true);
});
