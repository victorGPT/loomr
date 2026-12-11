// Markdown split into the blocks the chat draws on its own: code fences and tables. One parser for both
// sides: mdblocks.js draws these blocks and estimate.js guesses their heights, so the two always see the
// same code boxes and tables. Pure (no gpui): the node tests import it as it is.

// A fence, as in CommonMark: ``` or ~~~ (3 or more), then an info string. The language is the info's first
// word ("```js title=a.js" is js). A backtick fence's info has no backtick.
const OPEN = /^\s*(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const TILDE_OPEN = /^\s*(~{3,})\s*(\S*).*$/;
// JavaScript's \s, by UTF-16 code unit.
export const isSpace = (c) => c === 32 || (c >= 9 && c <= 13) || (c >= 0xa0 && (c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff));
// The first character of a line that is not a space (\s), NaN for none: a line that cannot open a fence or a
// table is not matched against them (a long pasted log is thousands of lines).
const lead = (line) => {
  let i = 0;
  while (i < line.length && isSpace(line.charCodeAt(i))) i++;
  return i < line.length ? line.charCodeAt(i) : NaN;
};
const fenceLike = (line) => { const c = lead(line); return c === 96 || c === 126; };

// A closing fence: the same character, at least as many, nothing after it but spaces.
const closes = (line, fence) => {
  if (!fenceLike(line)) return false;
  const m = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1][0] === fence[0] && m[1].length >= fence.length;
};

// The fence a line opens ("```", "~~~~"), or null; and whether a line closes the fence (splitBlocks' reading, for
// estimate.js finding the code boxes before a part of a long text).
export const openFence = (line) => { const f = fenceLike(line) ? OPEN.exec(line) ?? TILDE_OPEN.exec(line) : null; return f ? f[1] : null; };
export const closesFence = (line, fence) => closes(line, fence);

// A table's separator row: "| --- | :--: |".
export const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
// A table starts at a pipe line with a separator row under it.
export const tableStarts = (lines, i) => lead(lines[i]) === 124 && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]);

const alignOf = (cell) => {
  const c = cell.trim();
  return c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left";
};

// "| a | b |" → ["a", "b"]. An escaped pipe and pipes inside `code` stay in the cell. `src` (find marks): gets one
// array per cell, where each of the cell's characters is in `line` (UTF-16).
export function tableCells(line, src = null) {
  const lead = line.length - line.trimStart().length;
  let s = line.trim(), from = lead;
  if (s.startsWith("|")) { s = s.slice(1); from++; }
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  if (!src) return fastCells(s);
  const out = []; let cur = "", at = [], code = false;
  const push = () => {
    const t = cur.trim(), a = cur.length - cur.trimStart().length;
    out.push(t); if (src) src.push(at.slice(a, a + t.length));
    cur = ""; at = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") { cur += "|"; at.push(from + i + 1); i++; continue; }
    if (c === "`") code = !code;
    if (c === "|" && !code) { push(); continue; }
    cur += c; at.push(from + i);
  }
  push();
  return out;
}

// tableCells without the places (src): whole runs sliced, not built a character at a time (QuickJS took about
// 2 ms a table that way).
function fastCells(s) {
  const out = [];
  let cur = "", seg = 0, code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 92 && s.charCodeAt(i + 1) === 124) { cur += s.slice(seg, i) + "|"; i++; seg = i + 1; continue; }
    if (c === 96) code = !code;
    else if (c === 124 && !code) { out.push((cur + s.slice(seg, i)).trim()); cur = ""; seg = i + 1; }
  }
  out.push((cur + s.slice(seg)).trim());
  return out;
}

// [{k:"md", text, start}, {k:"code", lang, text, lines, start}, {k:"table", head, align, rows, at}] in order. A
// markdown block's `start` is where its text begins in `text` (UTF-16), for the helper's link offsets; a code
// block's, where its first line begins (null for an empty box). A table's `at`: where its lines begin, the head's
// first, then each row's (the separator's is left out). A code block's
// `lines` are its source lines (none for an empty box; `text` cannot tell that from one empty line). An
// unclosed fence runs to the end. A markdown block of blank lines only is left out.
export function splitBlocks(text) {
  const lines = String(text ?? "").split("\n");
  const out = []; let md = [], mdStart = 0, pos = 0;
  const flush = () => { if (md.length && md.join("\n").trim()) out.push({ k: "md", text: md.join("\n"), start: mdStart }); md = []; };
  // Where each line starts in the text.
  const starts = []; for (const l of lines) { starts.push(pos); pos += l.length + 1; }
  for (let i = 0; i < lines.length; i++) {
    const f = fenceLike(lines[i]) ? OPEN.exec(lines[i]) ?? TILDE_OPEN.exec(lines[i]) : null;
    if (f) {
      flush();
      const body = []; i++;
      const start = i < lines.length ? starts[i] : null;
      while (i < lines.length && !closes(lines[i], f[1])) body.push(lines[i++]);
      out.push({ k: "code", lang: f[2] || "", text: body.join("\n"), lines: body, start: body.length ? start : null });
      continue;
    }
    if (tableStarts(lines, i)) {
      flush();
      const head = tableCells(lines[i]), at = [starts[i]];
      const align = tableCells(lines[i + 1]).map(alignOf);
      const rows = []; i += 2;
      while (i < lines.length && lead(lines[i]) === 124) { at.push(starts[i]); rows.push(tableCells(lines[i++])); }
      i--;
      out.push({ k: "table", head, align, rows, at });
      continue;
    }
    if (!md.length) mdStart = starts[i];
    md.push(lines[i]);
  }
  flush();
  return out;
}
