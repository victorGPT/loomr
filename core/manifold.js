export const isTestFile = (f) => /(^|\/)(tests?|__tests__)\//.test(f) || /\.(test|spec)\.[^/]+$/.test(f) || /(^|\/)smoke\.js$/.test(f);
const isProse = (f) => /^docs\//.test(f) || /\.mdx?$/i.test(f);
const GENERATED = new Set(["web/dist/index.html"]);
const MIN_SAMPLES = 10;

export function parseNumstat(numstatText) {
  const rows = String(numstatText ?? "").split("\n").map((l) => /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l)).filter(Boolean)
    .map(([, a, d, path]) => ({ path: path.replace(/^"(.*)"$/, "$1"), added: Number(a) || 0, deleted: Number(d) || 0 })).filter((r) => !GENERATED.has(r.path));
  const total = (pick) => rows.reduce((n, r) => n + pick(r), 0), size = (r) => r.added + r.deleted;
  const rawLines = total(size), share = (r) => size(r) / rawLines;
  return {
    files: rows.length, added: total((r) => r.added), deleted: total((r) => r.deleted), rawLines, logLines: Math.log1p(rawLines),
    prodLines: total((r) => (isTestFile(r.path) || isProse(r.path) ? 0 : size(r))), testLines: total((r) => (isTestFile(r.path) ? size(r) : 0)),
    dirCount: new Set(rows.map((r) => r.path.slice(0, r.path.lastIndexOf("/") + 1))).size,
    entropy: total((r) => (size(r) ? share(r) * Math.log2(1 / share(r)) : 0)), changed: rows.map((r) => r.path),
  };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const AXES = { files: 1, logLines: Math.LN2, dirCount: 1 };

export function fitManifold(samples) {
  const code = samples.filter((s) => s.prodLines > 0);
  if (code.length < MIN_SAMPLES) return null;
  const fit = (axis) => { const xs = code.map((s) => s[axis]), mid = median(xs); return { median: mid, mad: Math.max(AXES[axis], median(xs.map((x) => Math.abs(x - mid)))) }; };
  return { samples: code.length, ...Object.fromEntries(Object.keys(AXES).map((axis) => [axis, fit(axis)])) };
}

export const modZ = (x, { median: mid, mad }) => (0.6745 * (x - mid)) / Math.max(1e-6, mad);

export function scoreAnomaly(candidate, baseline, { zThreshold = 3.5, maxUntestedProd = 150, maxRawLines = 1500 } = {}) {
  const { files, rawLines, logLines, prodLines, testLines, dirCount, entropy } = candidate, reasons = [];
  const far = (name, x, axis, show = (n) => n) => {
    const z = modZ(x, axis);
    if (z > zThreshold) reasons.push(name + ": " + show(x) + " against a usual " + show(axis.median) + " (z " + z.toFixed(1) + " > " + zThreshold + ")");
  };
  if (baseline) {
    far("files", files, baseline.files);
    far("lines", logLines, baseline.logLines, (n) => Math.round(Math.expm1(n)));
    far("directories", dirCount, baseline.dirCount);
  }
  if (prodLines >= maxUntestedProd && testLines === 0) reasons.push("untested_prod: " + prodLines + " production lines changed and no test line (limit " + maxUntestedProd + ")");
  if (rawLines >= maxRawLines) reasons.push("massive_rewrite: " + rawLines + " lines changed (limit " + maxRawLines + ")");
  return { ok: !reasons.length, reasons, metrics: { files, rawLines, prodLines, testLines, dirCount, entropy } };
}
