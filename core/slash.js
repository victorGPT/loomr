export const PROMPT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/, PROMPT_LABEL_MAX = 60, PROMPT_TEXT_MAX = 8000;

export function promptSlug(label, taken = []) {
  const used = new Set(taken), cut = (n) => words.slice(0, n).replace(/-+$/, "");
  const words = label.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "prompt";
  let id = cut(48);
  for (let n = 2; used.has(id); n++) id = cut(47 - String(n).length) + "-" + n;
  return id;
}

export const promptItem = (p) => ({ name: p.id, label: p.label, description: p.text, source: "prompt" });
const isPrompt = (item) => item.source === "prompt";

export function slashToken(text, cursor) {
  const before = /(?:^|\s)\/([^\s/]*)$/.exec(text.slice(0, cursor));
  if (!before || cursor > text.length) return null;
  const query = before[1], rest = /^\S*/.exec(text.slice(cursor))[0];
  return rest.includes("/") ? null : { start: cursor - query.length - 1, end: cursor + rest.length, query };
}

function initials(words, query) {
  const from = (w, q) => {
    if (q === query.length) return true;
    for (let i = w; i < words.length; i++)
      for (let n = 0; q + n < query.length && words[i][n] === query[q + n]; n++) if (from(i + 1, q + n + 1)) return true;
    return false;
  };
  return from(0, 0);
}

function subsequence(name, query) {
  for (let at = 0; at < name.length; at++) {
    if (name[at] !== query[0] || (at > 0 && !/[-_:. ]/.test(name[at - 1]))) continue;
    let i = at, hit = 1;
    while (hit < query.length && (i = name.indexOf(query[hit], i + 1)) >= 0) hit++;
    if (hit === query.length) return true;
  }
  return false;
}

function nameScore(name, query) {
  const n = name.toLowerCase();
  if (n.startsWith(query)) return 5;
  if (initials(n.split(/[-_:. ]+/), query)) return 4;
  if (n.includes(query)) return 2;
  return subsequence(n, query) ? 3 : 0;
}
const score = ({ name, label, description }, query) =>
  Math.max(nameScore(name, query), label ? nameScore(label, query) : 0) || (String(description ?? "").toLowerCase().includes(query) ? 1 : 0);

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function fuzzyMatchSkills(items, query, limit = 8) {
  const q = query.toLowerCase(), unique = [...new Map(items.map((s) => [(isPrompt(s) ? "prompt/" : "/") + s.name, s])).values()];
  if (!q) {
    const prompts = unique.filter(isPrompt), skills = unique.filter((s) => !isPrompt(s)).sort(byName);
    return [...prompts.slice(0, Math.max(Math.floor(limit / 2), limit - skills.length)), ...skills].slice(0, limit);
  }
  return unique.map((s) => ({ s, rank: score(s, q) })).filter((m) => m.rank)
    .sort((a, b) => b.rank - a.rank || isPrompt(b.s) - isPrompt(a.s) || a.s.name.length - b.s.name.length || byName(a.s, b.s))
    .slice(0, limit).map((m) => m.s);
}

export function applySlashCompletion(text, token, name) {
  const head = text.slice(0, token.start) + "/" + name, tail = text.slice(token.end);
  return { text: head + (tail.startsWith(" ") ? tail : " " + tail), cursor: head.length + 1 };
}

export function expandPrompt(text, token, prompt) {
  const head = text.slice(0, token.start) + prompt;
  return { text: head + text.slice(token.end), cursor: head.length };
}

export function appendPrompt(draft, prompt) {
  if (!draft.trim()) return prompt;
  return draft + (/\s$/.test(draft) ? "" : /\n/.test(draft + prompt) ? "\n" : " ") + prompt;
}
