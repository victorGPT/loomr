const TOKEN = /\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu;
const HAN = /\p{Script=Han}/u;
const HEX = /^[0-9a-f]{7,}$/;
const FIELDS = [["title", 3], ["dead_ends", 2], ["meta", 1], ["body", 1]];
const BONUS = [["title", 10], ["dead_ends", 6], ["body", 3]];

function eachToken(text, fn) {
  for (const run of String(text ?? "").toLowerCase().match(TOKEN) ?? []) {
    if (!HAN.test(run)) { fn(run); continue; }
    const chars = [...run];
    for (let i = 0; i < chars.length; i++) { fn(chars[i]); if (i + 1 < chars.length) fn(chars[i] + chars[i + 1]); }
  }
}
export function tokenize(text) {
  const out = [];
  eachToken(text, (tok) => out.push(tok));
  return out;
}

const decay = (ts, now) => {
  const days = (now - Date.parse(ts)) / 86400000;
  return Number.isFinite(days) && days > 0 ? 0.5 + 0.5 * 0.5 ** (days / 30) : 1;
};

export function search(docs, query, { now, limit = Infinity }) {
  const raw = String(query ?? "").trim().toLowerCase();
  const terms = [...new Set(tokenize(raw))];
  if (!terms.length || !docs.length) return [];
  const words = raw.split(/\s+/), compact = raw.replace(/\s+/g, "");
  let totalLen = 0;
  const df = new Map(terms.map((t) => [t, 0]));
  const indexed = docs.map((d) => {
    const tf = new Map();
    let len = 0;
    for (const [f, w] of FIELDS) eachToken(d[f], (tok) => { len++; if (df.has(tok)) tf.set(tok, (tf.get(tok) ?? 0) + w); });
    totalLen += len;
    for (const t of terms) if (tf.has(t)) df.set(t, df.get(t) + 1);
    return { tf, len };
  });
  const avgdl = totalLen / indexed.length || 1;
  const hits = [];
  docs.forEach((d, i) => {
    const { tf, len } = indexed[i];
    let score = 0;
    for (const t of terms) {
      const f = tf.get(t);
      if (!f) continue;
      const n = df.get(t);
      score += Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * len / avgdl));
    }
    score *= decay(d.ts, now);
    const exact = d.exact ?? [];
    for (const w of words) if (exact.some((x) => x === w || (HEX.test(w) && x.startsWith(w)))) score += 100;
    if (compact.length >= 2) score += BONUS.find(([f]) => String(d[f] ?? "").toLowerCase().includes(compact))?.[1] ?? 0;
    if (score > 0) hits.push({ id: d.id, score, ts: d.ts ?? "" });
  });
  hits.sort((a, b) => b.score - a.score || (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
  return hits.slice(0, limit).map(({ id, score }) => ({ id, score }));
}
