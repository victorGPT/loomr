// The "/" autocomplete of the chat composer, pure: find the token at the caret, rank skills and the human's own prompts against
// it, write the pick back. Also the slug rules and limits the prompt form follows, the same as cli/prompts.js checks.

export const PROMPT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/, PROMPT_LABEL_MAX = 60, PROMPT_TEXT_MAX = 8000;

// The slug a label suggests, clear of the `taken` ids: "Could be simpler?" is could-be-simpler. A label with no Latin letter or
// digit in it is "prompt", then prompt-2.
export function promptSlug(label, taken = []) {
  const used = new Set(taken), cut = (n) => words.slice(0, n).replace(/-+$/, "");
  const words = label.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "prompt";
  let id = cut(48);
  for (let n = 2; used.has(id); n++) id = cut(47 - String(n).length) + "-" + n;
  return id;
}

// A prompt as a "/" row, beside the skills' { name, description, source }.
export const promptItem = (p) => ({ name: p.id, label: p.label, description: p.text, source: "prompt" });
const isPrompt = (item) => item.source === "prompt";

// The "/query" the caret is in: "/" at the start of the text or after whitespace, no whitespace (and no second "/", so a path
// is not one) up to the caret. { start, end, query }, end being where the whole word ends; null when there is none.
export function slashToken(text, cursor) {
  const before = /(?:^|\s)\/([^\s/]*)$/.exec(text.slice(0, cursor));
  if (!before || cursor > text.length) return null;
  const query = before[1], rest = /^\S*/.exec(text.slice(cursor))[0];
  return rest.includes("/") ? null : { start: cursor - query.length - 1, end: cursor + rest.length, query };
}

// query as prefixes of the name's words, in order, words skipped at will: "iyow" is in-your-own-words, "db" diagnosing-bugs.
function initials(words, query) {
  const from = (w, q) => {
    if (q === query.length) return true;
    for (let i = w; i < words.length; i++)
      for (let n = 0; q + n < query.length && words[i][n] === query[q + n]; n++) if (from(i + 1, q + n + 1)) return true;
    return false;
  };
  return from(0, 0);
}

// Letters of query in order anywhere in the name, the first one starting a word.
function subsequence(name, query) {
  for (let at = 0; at < name.length; at++) {
    if (name[at] !== query[0] || (at > 0 && !/[-_:. ]/.test(name[at - 1]))) continue;
    let i = at, hit = 1;
    while (hit < query.length && (i = name.indexOf(query[hit], i + 1)) >= 0) hit++;
    if (hit === query.length) return true;
  }
  return false;
}

// Name prefix, then word initials, then a scattered subsequence, then a substring of the name.
function nameScore(name, query) {
  const n = name.toLowerCase();
  if (n.startsWith(query)) return 5;
  if (initials(n.split(/[-_:. ]+/), query)) return 4;
  if (n.includes(query)) return 2;
  return subsequence(n, query) ? 3 : 0;
}
// The better of slug and label (only a prompt has one), then a substring of the description (a prompt's text).
const score = ({ name, label, description }, query) =>
  Math.max(nameScore(name, query), label ? nameScore(label, query) : 0) || (String(description ?? "").toLowerCase().includes(query) ? 1 : 0);

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Skills and prompts (promptItem) in one ranking; of two equal matches the human's own prompt comes first. An empty query lists
// the prompts in library order, then the skills by name, the prompts taking at most half the room the skills could fill.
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

// The token becomes "/name " and the caret lands after that space (the one already there, if any).
export function applySlashCompletion(text, token, name) {
  const head = text.slice(0, token.start) + "/" + name, tail = text.slice(token.end);
  return { text: head + (tail.startsWith(" ") ? tail : " " + tail), cursor: head.length + 1 };
}

// The token becomes the prompt's whole text, the caret at its end.
export function expandPrompt(text, token, prompt) {
  const head = text.slice(0, token.start) + prompt;
  return { text: head + text.slice(token.end), cursor: head.length };
}

// A prompt put after a draft: on a line of its own when either has lines, else one space apart; a blank draft gives way to it.
export function appendPrompt(draft, prompt) {
  if (!draft.trim()) return prompt;
  return draft + (/\s$/.test(draft) ? "" : /\n/.test(draft + prompt) ? "\n" : " ") + prompt;
}
