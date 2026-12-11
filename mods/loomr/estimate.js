// Row heights for the virtual list, guessed from the text (the list needs them before layout).
// Body text as TextView draws it (measured in the app): 16 px (1rem), 26 px per line (gpui's line
// height, about 1.618 × the size). Over-guessing leaves a gap; under-guessing cuts the row, so the
// guesses lean high: prose wraps by unit (a Latin word or an inline code span does not break, closing
// full-width punctuation stays with the character before it, opening punctuation with the one after),
// letters are counted per character a little wide, and END_PAD px go on the end.
// No percentage on top: on a long pasted message 8% of the height was many lines of empty space.
import { splitBlocks, tableCells, isSpace, openFence, closesFence } from "./blocks.js";
import { ROW_PAD_Y, BUBBLE_PAD_X, BUBBLE_PAD_Y, bubbleTextWidth, BUBBLE_GAP, IMAGES_LINE_H, CHIP_ROW, CHIP_H, CHIP_PAD_Y, CHIP_GAP, OPEN_INDENT, CALL_H, CALLS_PAD,
  SEP_H, FOOTER_H, STATUS_H, CARD_ROW_H, OTHER_H } from "./metrics.js";
import { showsPictures, stripLayout } from "./pictures.js";

export const READ_W = 760;  // the reading column's width at most
export const GUTTER = 24;   // each side of the column

const isWide = (c) => c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
  (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6));

// Body text size and line height, in px.
export const FS = 16, LH = 26;
// Kept under the prose, for what the count misses (a bold word, an emoji). Small: the guess is meant to
// be within a line of the drawn height.
const END_PAD = 6;
// Latin letters in prose: Helvetica's widths (1/1000 em, ASCII 33-126), 6% wider. The Mac's system font draws
// a hyphenated lowercase word 6% wider than Helvetica and digits 0.6 em (measured, Herdr app 0.1.13); a flat 0.5 em was
// narrower than drawn on digits and capitals, and a line that just fit in the guess wrapped on screen.
const HELV = [278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584];
const LATIN_SCALE = 1.06;  // more puts the long VM-measured message (Linux font) a line over
// Other narrow characters (an en dash, an accented letter): 0.6 em. latinPx: a unit's 1/1000 em widths, summed, in px.
const latinPx = (w, fs) => w * LATIN_SCALE * fs / 1000;
// Inline code: Menlo at 14 px, 0.6 em a character, 4 px padding each side.
const CODE_CH = 14 * 0.6, CODE_PAD = 8;
// Full-width punctuation that may not start a line: it goes down with the character before it.
const NO_START_CHARS = "，。、；：？！）」』】〉》〕｝％…—～·";
// Full-width punctuation that may not end a line: it goes down with the character after it.
const NO_END_CHARS = "（「『【〈《〔｛";
const TICK = String.fromCharCode(96);
// Each UTF-16 code unit's class for the scans, from one table (QuickJS runs a call per character slowly):
// a Latin word's character (ASCII 33-126 but for , / ; \ | and the backtick), a space (JavaScript's \s), a
// full-width character (isWide), the backtick and the slash, full-width punctuation that may not end a line
// (NO_END), may not start one (NO_START, full-width or not), and the first half of a surrogate pair.
const C_NARROW = 0, C_WORD = 1, C_SPACE = 2, C_WIDE = 3, C_TICK = 4, C_SLASH = 5, C_NO_END = 6, C_NO_START_WIDE = 7,
  C_NO_START = 8, C_HIGH = 9;
// WIDE: isWide, by code unit (the ideographic space is wide there, and a space in CLS).
const WIDE = new Uint8Array(0x10000), CLS = new Uint8Array(0x10000);
for (const [a, b] of [[0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6]]) {
  WIDE.fill(1, a, b + 1); CLS.fill(C_WIDE, a, b + 1);
}
CLS.fill(C_HIGH, 0xd800, 0xdc00);
CLS.fill(C_WORD, 33, 127);
for (const c of [44, 59, 92, 124]) CLS[c] = C_NARROW;
CLS[96] = C_TICK; CLS[47] = C_SLASH;
for (const c of [9, 10, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]) CLS[c] = C_SPACE;
CLS.fill(C_SPACE, 0x2000, 0x200b);
for (const ch of NO_START_CHARS) { const c = ch.charCodeAt(0); CLS[c] = CLS[c] === C_WIDE ? C_NO_START_WIDE : C_NO_START; }
for (const ch of NO_END_CHARS) CLS[ch.charCodeAt(0)] = C_NO_END;

// Where the last count (proseScan, wrapScan) started its second line and its last one, and the lines between: the
// samples' density is read from whole lines only (sampledLines).
let firstBreak = -1, lastBreak = -1, breaks = 0;

// Characters read by the scans (proseScan, wrapScan, cellLines) and the markdown read line by line (countHeight),
// since the last resetWork: the tests hold the work a height takes to a bound, the same in any JavaScript engine.
let scanned = 0;
export const work = () => scanned;
export function resetWork() { scanned = 0; }

// A unit's kind, for keeping punctuation with its neighbour.
const U_OTHER = 0, U_SPACE = 1, U_NO_END = 2, U_NO_START = 3;

// Lines of prose drawn width px wide, read unit by unit: an inline code span, a word (letters, digits, brackets and
// the marks gpui keeps inside one; a slash starts a new word: gpui breaks "HC_SESSION/HC_SOCKET" before the slash,
// measured in the VM), a run of spaces, or one character. Opening punctuation stays with the unit after it (unless
// that is a space), and a run of no-start punctuation with the unit before it, as one group; a group goes on the
// line when the next unit shows it is whole. One pass, nothing allocated.
function proseScan(s, width, fs, k) {
  const L = s.length;
  scanned += L;
  let n = 1, w = 0, fb = -1, lb = -1, nb = 0;
  let gKind = -1, gW = 0, gAt = 0;  // the group in hand (gKind -1: none yet)
  for (let p = 0; p <= L;) {
    // The unit at p: its kind, width and end.
    let kind = U_OTHER, uw = 0, end = p + 1;
    if (p < L) {
      const c = s.charCodeAt(p), cls = CLS[c];
      if (cls === C_TICK && (end = s.indexOf(TICK, p + 1)) > p + 1) { uw = (end - 1 - p) * CODE_CH * k + CODE_PAD; end++; }
      else if (cls === C_WORD || (cls === C_SLASH && p + 1 < L && CLS[s.charCodeAt(p + 1)] === C_WORD)) {
        let q = p + 1, em = HELV[c - 33];
        for (; q < L; q++) { const d = s.charCodeAt(q); if (d > 126 || CLS[d] !== C_WORD) break; em += HELV[d - 33]; }
        uw = latinPx(em, fs); end = q;
      } else if (cls === C_SPACE) {
        let q = p + 1;
        while (q < L && CLS[s.charCodeAt(q)] === C_SPACE) q++;
        kind = U_SPACE; uw = fs * 0.3 * (q - p); end = q;
      } else {
        end = p + 1;
        if (cls === C_HIGH && p + 1 < L && (s.charCodeAt(p + 1) & 0xfc00) === 0xdc00) end = p + 2;  // a pair: not wide
        if (cls === C_NO_END) kind = U_NO_END;
        else if (cls === C_NO_START || cls === C_NO_START_WIDE) kind = U_NO_START;
        uw = WIDE[c] === 1 ? fs : latinPx(c <= 126 && c >= 33 ? HELV[c - 33] : 600, fs);
      }
      // Joined to the group in hand: after opening punctuation (not a space), or no-start punctuation.
      if (gKind === U_NO_END && kind !== U_SPACE) { gKind = kind; gW += uw; p = end; continue; }
      if (gKind >= 0 && kind === U_NO_START) { gW += fs; p = end; continue; }
    }
    // The group in hand is whole: on the line, or on the next one.
    if (gKind >= 0) {
      let skip = false;
      if (w > 0 && w + gW > width) {
        n++; w = 0;
        if (gKind === U_SPACE) skip = true;  // a space at the break is not drawn
        const at = skip ? p : gAt;
        if (fb < 0) fb = at; lb = at; nb++;
      }
      if (!skip) {
        // Wider than the line (a long word or span): it breaks where it must.
        while (gW > width) { n++; gW -= width; if (fb < 0) fb = gAt; lb = gAt; nb++; }
        w += gW;
      }
    }
    if (p >= L) break;
    gKind = kind; gW = uw; gAt = p; p = end;
  }
  firstBreak = fb; lastBreak = lb; breaks = nb;
  return n;
}

// Text longer than LONG_TEXT is measured on samples (sampledLines): counted character by character in QuickJS, a
// pasted 100 KB log took the whole frame and the render was stopped ("interrupted at proseLines"). The samples
// read LONG_TEXT characters in all, so a long text never costs more than one just under it. Pieces of 1024: on 235
// long texts at 5 widths, without the margin, pieces of 512 counted up to 6% under and these 3.5% (0.3% over at the
// median).
const SAMPLES = 8, SAMPLE_LEN = 1024;
export const LONG_TEXT = SAMPLES * SAMPLE_LEN;
// Over what the samples count, so a part between them denser than they are is still covered (an under-guess cuts
// the row's end; an over-guess leaves a gap under it).
const LONG_MARGIN = 1.06;

// Lines of a long text, from SAMPLES pieces spread evenly over it, each counted as it is: the whole lines of each
// (from its second line's start to its last one's), over the characters they hold, for the whole text, LONG_MARGIN
// over. A piece starts after a space when one is near, not inside a word, and not inside an inline code span (the
// backticks before it counted, up to TICKS of them). A denser part between two pieces is not seen: the margin
// covers one about as long as the gap between pieces.
const TICKS = 4096;
function sampledLines(s, width, count) {
  const L = s.length;
  let lines = 0, chars = 0, ticks = 0, tick = s.indexOf(TICK), seen = 0;
  for (let i = 0; i < SAMPLES; i++) {
    let a = Math.floor((L - SAMPLE_LEN) * i / (SAMPLES - 1));
    while (tick >= 0 && tick < a && seen++ < TICKS) { ticks++; tick = s.indexOf(TICK, tick + 1); }
    if (ticks % 2 === 1 && tick >= 0 && tick - a < 64) a = tick + 1;  // in a code span: from its end
    else if (a > 0) {
      let b = a;
      while (b < a + 64 && b < L && !isSpace(s.charCodeAt(b))) b++;
      if (b < a + 64) a = b;
      else if ((s.charCodeAt(a) & 0xfc00) === 0xdc00) a++;  // not the second half of a pair
    }
    const piece = s.slice(a, a + SAMPLE_LEN), n = count(piece);
    if (breaks >= 2) { lines += breaks - 1; chars += lastBreak - firstBreak; }
    else { lines += n; chars += piece.length; }  // a word longer than the piece, or few breaks: counted whole
  }
  return Math.max(1, Math.ceil(L * lines / Math.max(1, chars) * LONG_MARGIN) + 1);
}

// Lines of prose drawn width px wide at fs px. gpui fills a line to its full width and lets
// punctuation start a line (measured in the VM: 35 full-width characters fit 564 px, 36 wrap), so no
// slack is kept: a character of slack per line counted a line too many on 5 of 54 measured paragraphs
// and none too few without it. Latin letters, counted wide, keep their own margin.
// k: the chat's text size over the default 16 px (settings: text_size); inline code scales with it.
// A text over LONG_TEXT characters is counted on samples (sampledLines), leaning high.
// Every unit counted, however long the text (the tests hold the samples to it).
export const countProseLines = (text, width, fs = FS, k = 1) => proseScan(String(text), Math.max(fs, width), fs, k);

export function proseLines(text, width, fs = FS, k = 1) {
  width = Math.max(fs, width);
  const s = String(text);
  if (s.length > LONG_TEXT) return sampledLines(s, width, (piece) => proseScan(piece, width, fs, k));
  return proseScan(s, width, fs, k);
}

// Lines of a table cell (13.5 px) as gpui fills it, measured on a 2× screenshot of a 760 px column (11-10):
// character by character to the cell's width; a line may break at a space, after a hyphen, or next to a
// full-width character, and a word with none of these breaks where it must. A full-width ） that does
// not fit goes to a line of its own. Inline code: Menlo 11.8 px (7.05 px a character) and about 4.5 px
// padding each side; counted a little wide. A backtick is drawn as the code box's padding, not a character.
const CELL_CODE_CH = 7.1, CELL_CODE_PAD = 5;
export function cellLines(text, width, fs = 13.5, k = 1) {
  const s = stripBold(String(text));
  scanned += s.length;
  if (fs !== cellFs) { cellFs = fs; for (let c = 33; c <= 126; c++) CELL_PX[c - 33] = latinPx(HELV[c - 33], fs); cellOther = latinPx(600, fs); }
  const codeW = CELL_CODE_CH * k, space = fs * 0.3;
  let n = 1, x = 0, candX = -1, code = false;  // candX: where the line may break, in px from its start
  let prevBreak = false;  // the character before is a space, a hyphen or full-width: a break may follow it
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let w, wide = false;
    if (c === 96) { code = !code; w = CELL_CODE_PAD; }
    else {
      // A surrogate pair is one character, not full-width.
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) i++;
      else wide = WIDE[c] === 1;
      w = code ? codeW : wide ? fs : c === 32 ? space : c >= 33 && c <= 126 ? CELL_PX[c - 33] : cellOther;
    }
    if (x > 0 && (prevBreak || wide)) candX = x;
    if (x > 0 && x + w > width) {
      n++;
      x = candX > 0 ? x - candX : 0;
      candX = -1;
    }
    x += w;
    prevBreak = c === 32 || c === 45 || wide;
  }
  return n;
}
// A cell character's width at cellFs, ASCII 33-126 (CELL_PX) and the rest (cellOther): latinPx's, kept per size.
const CELL_PX = new Float64Array(94);
let cellFs = -1, cellOther = 0;

function wrapScan(text, width, fs) {
  let w = 0, n = 1;
  scanned += text.length;
  let fb = -1, lb = -1, nb = 0;
  const narrow = fs * 0.58;
  for (let i = 0; i < text.length; i++) {
    const cw = WIDE[text.charCodeAt(i)] === 1 ? fs : narrow;
    if (w + cw > width) { n++; w = cw; if (fb < 0) fb = i; lb = i; nb++; } else w += cw;
  }
  firstBreak = fb; lastBreak = lb; breaks = nb;
  return n;
}

// Lines of a code line, character by character (a long one on samples, like proseLines).
export function wrapLines(text, width, fs = 14) {
  if (text.length > LONG_TEXT && width > 0) return sampledLines(text, width, (piece) => wrapScan(piece, width, fs));
  return wrapScan(text, width, fs);
}

// `spans`, when given, gets each code box as drawn: { top, bottom, lines } in px from the text's top
// (the box itself, without its 6 px margin) and its source lines, for finding the box under a point.
// A line as gpui draws it: 1.618 × the text size, rounded to the screen's pixels, so at a zoom the rounding
// is in zoomed px: whole px on a 1× screen, half px on a 2× one (measured on 2×: 26, 21 and 22 px for prose
// (16), code (13) and table text (13.5) at zoom 1; code 19 px at zoom 0.9, not 18.9; Small code 16.5 px at
// zoom 0.9). The scale is not known here, so the larger of the two roundings is counted: never under what
// either screen draws, at most half a px a line over. Counted as 18.9, a 113-line code box came out 12 px
// short at zoom 0.9.
export function lineHeight(size, zoom = 1) {
  const v = size * zoom * 1.618;
  return Math.max(Math.round(v), Math.round(v * 2) / 2) / zoom;
}

// "**" left out, without a regular expression: QuickJS's replace took most of a frame on a 100 KB text.
const stripBold = (s) => s.indexOf("**") < 0 ? s : s.split("**").join("");

// Heights already counted, by text, then by width, text size and zoom: a render asks for every row's height, and the
// feed sends a row again as a new object (feedstate.js), so chat.js's cache by row misses. Bounded: the
// oldest text goes first, past HEIGHTS_MAX texts or HEIGHTS_CHARS characters in all.
const HEIGHTS = new Map(), HEIGHTS_MAX = 4096, HEIGHTS_CHARS = 4e6;
let heightsChars = 0;
export function clearHeights() { HEIGHTS.clear(); heightsChars = 0; }
export const heightsSize = () => HEIGHTS.size;

// `k`: the chat's text size over the default 16 px (settings: text_size); `zoom`: Herdr's zoom. Text and its
// line heights scale by k; padding and margins stay. Headings and list indents are counted at no less than
// their default size, so a guess never comes out shorter than drawn.
export function markdownHeight(text, width, spans = null, k = 1, zoom = 1) {
  const s = String(text ?? "");
  if (spans) return countHeight(s, width, spans, k, zoom);
  let byText = HEIGHTS.get(s);
  if (byText) {
    for (let i = 0; i < byText.length; i += 4) {
      if (byText[i] === width && byText[i + 1] === k && byText[i + 2] === zoom) return byText[i + 3];
    }
  }
  const h = s.length > HUGE_TEXT ? sampledHeight(s, width, k, zoom) : countHeight(s, width, null, k, zoom);
  if (!byText) {
    byText = [];
    heightsChars += s.length;
    while (HEIGHTS.size && (HEIGHTS.size >= HEIGHTS_MAX || heightsChars > HEIGHTS_CHARS)) {
      const old = HEIGHTS.keys().next().value;
      heightsChars -= old.length; HEIGHTS.delete(old);
    }
  } else HEIGHTS.delete(s);
  // A few sizes a text (a window resized back and forth), the newest last.
  if (byText.length >= 16) byText.splice(0, 4);
  byText.push(width, k, zoom, h);
  HEIGHTS.set(s, byText);
  return h;
}

// A text longer than HUGE_TEXT (a pasted log of a megabyte) is measured on HUGE_SLICES slices spread evenly over
// it, each from a line's start to a line's end, about HUGE_SLICE characters: their heights over their characters,
// for the whole text, LONG_MARGIN over. Read whole, it took longer than a frame in QuickJS on its own (about
// 0.3 µs a character). A slice that starts inside a code box is read as one (the fences before it followed,
// up to TICKS of them), less the box's own 34 px.
export const HUGE_SLICES = 8, HUGE_SLICE = 2048, HUGE_TEXT = HUGE_SLICES * HUGE_SLICE;
function sampledHeight(s, width, k, zoom) {
  const L = s.length;
  let hs = 0, chars = 0, fence = null, at = 0, looked = 0;
  for (let i = 0; i < HUGE_SLICES; i++) {
    let a = Math.floor((L - HUGE_SLICE) * i / (HUGE_SLICES - 1));
    if (a > 0) { const nl = s.indexOf("\n", a - 1); a = nl < 0 || nl - a > HUGE_SLICE ? a : nl + 1; }
    let b = s.indexOf("\n", Math.min(L, a + HUGE_SLICE));
    if (b < 0 || b - a > 2 * HUGE_SLICE) b = Math.min(L, a + HUGE_SLICE);
    // The fences between the last slice's start and this one's: is this one in a code box?
    while (at < a && looked < TICKS) {
      const t = nextFence(s, at, a);
      if (t < 0) break;
      looked++;
      const e = s.indexOf("\n", t), line = s.slice(t, e < 0 ? L : e);
      if (!fence) fence = openFence(line);
      else if (closesFence(line, fence)) fence = null;
      at = e < 0 ? L : e + 1;
    }
    at = Math.max(at, a);
    const slice = s.slice(a, b);
    let h = countHeight(fence ? fence + "\n" + slice : slice, width, null, k, zoom);
    if (fence) h -= 34;
    hs += h; chars += slice.length;
  }
  return Math.ceil(hs / Math.max(1, chars) * L * LONG_MARGIN);
}
// The start of the next line in s[from, to) that may be a fence (spaces, then three backticks or tildes), or -1.
function nextFence(s, from, to) {
  for (let p = from; p < to;) {
    const bt = s.indexOf("\x60\x60\x60", p), td = s.indexOf("~~~", p);
    const t = bt < 0 ? td : td < 0 ? bt : Math.min(bt, td);
    if (t < 0 || t >= to) return -1;
    const ls = s.lastIndexOf("\n", t) + 1;
    let q = ls;
    while (q < t && isSpace(s.charCodeAt(q))) q++;
    if (q === t) return ls;
    p = t + 3;
  }
  return -1;
}

// Every line counted, however long the text (the tests hold the samples to it). Long paragraphs are still sampled.
export const countMarkdownHeight = (text, width, k = 1, zoom = 1) => countHeight(String(text ?? ""), width, null, k, zoom);

function countHeight(text, width, spans, k, zoom) {
  const CODE_LH = lineHeight(13 * k, zoom);    // TextView at 13 px (Menlo): its own line height
  const CELL_LH = lineHeight(13.5 * k, zoom);  // table text at 13.5 px (measured 11-10)
  const fs = FS * k, lh = lineHeight(fs, zoom), up = Math.max(1, k);
  let h = 0, p = 0, prevBlank = true;  // h: drawn exactly; p: prose, wraps
  // A blank line is a 10 px paragraph gap, but not next to a code box or table: their margin is the gap.
  let gap = 0;
  const box = () => { h -= gap; gap = 0; };
  // The open paragraph, list item or quote. Markdown joins a line that starts no new block to it (a soft
  // break draws as a space), so its lines are counted once, joined: counted one by one, a long pasted
  // message with short source lines came out many lines too tall.
  let para = null, lastLevel = null;  // lastLevel: the last list item's nesting, while in a list
  // "**" (bold) is markup, not drawn. The lines a paragraph joins are kept apart (more) and joined once: added to
  // its text one by one, a pasted log of a thousand lines was copied a thousand times over.
  const close = () => {
    if (!para) return;
    const t = para.more ? para.text + " " + para.more.join(" ") : para.text;
    p += proseLines(stripBold(t), para.width, para.fs, k) * para.lh + para.extra; para = null;
  };
  // The blocks mdblocks.js draws (blocks.js): code boxes and tables on their own, the rest markdown.
  for (const b of splitBlocks(text)) {
    if (b.k === "code") {
      // A code box as mdblocks.js draws it: 6 px margin, 10 px padding and a 1 px border, each side.
      close(); lastLevel = null; box();
      if (spans) spans.push({ top: h + p + 6, bottom: 0, lines: [] });
      h += 34;
      for (const raw of b.lines) {
        if (spans) spans.at(-1).lines.push(raw.replace(/\r$/, ""));
        h += CODE_LH * Math.max(1, wrapLines(raw.indexOf("\t") < 0 ? raw : raw.replace(/\t/g, "    "), width - 30, 13 * k));
      }
      if (spans) spans.at(-1).bottom = h + p - 6;
      prevBlank = true;
      continue;
    }
    if (b.k === "table") {
      // A table as mdblocks.js draws it: 6 px above and below, a 1 px frame; each row 8 px padding top
      // and bottom plus a 1 px line (none on the header), as tall as its tallest cell at the colWidths widths.
      close(); lastLevel = null;
      const rows = [b.head, ...b.rows];
      const n = Math.max(...rows.map((r) => r.length));
      const ws = colWidths(width, rows, n, k);
      // The paragraph gap above a table stays (unlike a code box's): as counted before the shared parser.
      gap = 0; h += 14;
      for (const r of rows) h += 17 + CELL_LH * Math.max(1, ...ws.map((w, c) => cellLines(r[c] ?? "", w - 24, 13.5 * k, k)));
      prevBlank = true;
      continue;
    }
    let hard = false;  // the line before ended in a hard break: two or more spaces, or a backslash
    const mdLines = b.text.split("\n");
    scanned += mdLines.length;
    for (const raw of mdLines) {
      const line = raw.indexOf("\t") < 0 ? raw : raw.replace(/\t/g, "    ");
      const brk = hard;
      hard = raw.endsWith("  ") || raw.endsWith("\\");
      if (!line.trim()) { close(); if (!prevBlank) { h += 10; gap = 10; } prevBlank = true; continue; }
      prevBlank = false; gap = 0;
      // The first character that is not a space: a line that cannot open a heading, list item, quote or rule is not
      // matched against them (a long pasted log is thousands of lines).
      let at = 0;
      while (isSpace(line.charCodeAt(at))) at++;
      const c0 = line.charCodeAt(at);
      let m;
      if (at === 0 && c0 === 35 && (m = /^(#{1,6})\s/.exec(line))) { close(); lastLevel = null; const size = [30, 25, 22, 20, 17, 16][m[1].length - 1] * up; p += proseLines(line, width, size, k) * size * 1.62 + 12; continue; }
      if ((c0 === 45 || c0 === 42 || c0 === 43 || (c0 >= 48 && c0 <= 57)) && (m = /^(\s*)([-*+]|\d+\.)\s/.exec(line))) {
        // Text is 22 px in per level (measured). A list right under a paragraph (no blank line) still gets
        // the paragraph gap above it.
        // Items are 4 px apart; the first item of a list, nested ones too, has no gap above it (measured).
        const level = m[1].length ? Math.ceil(m[1].length / 4) : 0;
        if (para && !para.item) p += 10;
        else if (lastLevel !== null && level <= lastLevel) p += 4;
        lastLevel = level;
        close(); para = { text: line.slice(m[0].length), width: width - 22 * up * (1 + level), fs, lh, extra: 0, item: true };
        continue;
      }
      if (at === 0 && c0 === 62) {
        close(); lastLevel = null; para = { text: line.replace(/^>\s?/, ""), width: width - 24 * up, fs, lh, extra: 0 };
        continue;
      }
      // A line under a rule-like or setext marker is left as its own line (rare in chat; counted high).
      if ((c0 === 45 || c0 === 42 || c0 === 95 || c0 === 61) && /^\s*([-*_=])(\s*\1){2,}\s*$/.test(line)) { close(); lastLevel = null; p += lh; continue; }
      // A hard break starts a new line in the same paragraph (no gap); a soft break joins with a space.
      if (para && brk) { const q = para; close(); para = { ...q, text: line.trim(), more: null, extra: 0 }; continue; }
      if (para) { (para.more ??= []).push(line.trim()); continue; }
      lastLevel = null; para = { text: line, width, fs, lh, extra: 0 };
    }
  }
  close();
  return Math.ceil(h + p + (p > 0 ? END_PAD : 0));
}

export { tableCells };

// One line of text, in px at font size fs (markdown marks left out; leans wide like wrapLines).
export function textWidth(text, fs = 13.5) {
  let s = String(text);
  if (s.indexOf("**") >= 0 || s.indexOf("__") >= 0 || s.indexOf("`") >= 0) s = s.replace(/\*\*|__|`/g, "");
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += isWide(c) ? fs : fs * 0.58;
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) i++;  // a pair: one character
  }
  return Math.ceil(w);
}

// Column widths for a table `width` px wide (1 px frame each side), from the cells' content, like an
// HTML table: each column wants its longest cell on one line (+24 px padding). If all fit, the space
// left is shared out in proportion. If not, the columns that fit their share keep their width and the
// rest split what is left in proportion to what they want, never under MIN_COL.
const MIN_COL = 64;
export function colWidths(width, rows, n, k = 1) {
  const inner = Math.max(n * MIN_COL, width - 2);
  const want = Array.from({ length: n }, (_v, c) => Math.max(MIN_COL, ...rows.map((r) => textWidth(r[c] ?? "", 13.5 * k) + 24 + 4)));
  const total = want.reduce((a, b) => a + b, 0);
  let ws;
  if (total <= inner) ws = want.map((w) => w + (inner - total) * w / total);
  else {
    const fixed = new Set();
    for (;;) {
      const room = inner - [...fixed].reduce((a, c) => a + want[c], 0);
      const open = want.map((w, c) => c).filter((c) => !fixed.has(c));
      const wantOpen = open.reduce((a, c) => a + want[c], 0);
      const fits = open.filter((c) => want[c] <= room / open.length);
      if (!fits.length) {
        ws = want.map((w, c) => fixed.has(c) ? w : Math.max(MIN_COL, room * w / wantOpen));
        break;
      }
      fits.forEach((c) => fixed.add(c));
    }
  }
  const out = ws.map(Math.floor);
  out[n - 1] += Math.max(0, inner - out.reduce((a, b) => a + b, 0));
  return out;
}

export const columnWidth = (paneWidth) => Math.max(240, Math.min(READ_W, (paneWidth || 800) - GUTTER * 2));

const callCount = (row) => (row.chips || []).reduce((n, c) => n + (c.calls || []).length, 0);

// Where a row's pictures are (pictures.js stripLayout), against the row's content box `width` wide (the reading
// column, the row's padding included): { x, y, layout }, or null for a row that shows none. A user row's strip
// sits at the bubble's right, under its text; a tools row's under the chips (and under the calls when open).
export function pictureBox(row, width, open = false, k = 1, zoom = 1) {
  if (!showsPictures(row) || row.from != null) return null;
  if (row.k === "user") {
    const tw = bubbleTextWidth(width), layout = stripLayout(row.pics, tw);
    const y = ROW_PAD_Y + BUBBLE_PAD_Y + markdownHeight(row.text || "", tw, null, k, zoom) + BUBBLE_GAP;
    return { x: width - BUBBLE_PAD_X - layout.w, y, layout };
  }
  if (row.k === "tools") {
    const layout = stripLayout(row.pics, width, !open);
    return { x: 0, y: CHIP_PAD_Y + CHIP_H + CHIP_GAP + (open ? callCount(row) * CALL_H + CHIP_GAP : 0), layout };
  }
  return null;
}

// The height of a row. `open`: its tool chip shows the calls, or its note from another agent the whole text.
// The sizes are the drawing's (metrics.js).
export function rowHeight(row, width, open = false, k = 1, zoom = 1) {
  switch (row.k) {
    case "user":
      if (row.from != null) return CHIP_ROW + (open ? markdownHeight(row.text || "", width - OPEN_INDENT, null, k, zoom) + CHIP_GAP : 0);
      // Pictures (a terminal on this machine, `feed --pictures`): their strip; else "N images", one line.
      return markdownHeight(row.text || "", bubbleTextWidth(width), null, k, zoom)
        + (showsPictures(row) ? BUBBLE_GAP + stripLayout(row.pics, bubbleTextWidth(width)).h : row.images ? BUBBLE_GAP + IMAGES_LINE_H : 0)
        + 2 * BUBBLE_PAD_Y + 2 * ROW_PAD_Y;
    case "assistant": return markdownHeight(row.text || "", width, null, k, zoom) + 2 * ROW_PAD_Y;
    case "tools": {
      // The pictures: CHIP_GAP under the chips (folded) or under the calls (open), then the strip.
      const pics = showsPictures(row) ? CHIP_GAP + stripLayout(row.pics, width, !open).h : 0;
      return CHIP_ROW + (open ? callCount(row) * CALL_H + CALLS_PAD : 0) + pics;
    }
    case "fold": return CHIP_ROW;
    case "sep": return SEP_H;
    case "footer": return FOOTER_H;
    case "status": return STATUS_H;
    case "perm": case "question": return CARD_ROW_H;
    default: return OTHER_H;
  }
}

// A quick guess at a row's height, leaning tall, for a row not counted yet (chat.js: a render's time for counting
// heights is up): the height counted before at another width, scaled, or else a line per source line plus the
// characters at full width. Constant time but for the line breaks, read up to ROUGH_LINES of them.
const ROUGH_LINES = 512;
export function roughHeight(row, width, open = false, k = 1, zoom = 1, before = null) {
  const text = row.text || "";
  if (!text || (row.k !== "user" && row.k !== "assistant") || (row.from != null && !open)) return rowHeight(row, width, open, k, zoom);
  if (before?.h > 0 && before.w > 0 && before.open === open) return Math.ceil(before.h * Math.max(1, before.w / width) * Math.max(1, k / (before.k || 1)));
  let breaks = 0, i = text.indexOf("\n");
  for (; i >= 0 && breaks < ROUGH_LINES; i = text.indexOf("\n", i + 1)) breaks++;
  if (i >= 0) breaks = Math.ceil(breaks * text.length / i);
  const lines = breaks + 1 + Math.ceil(text.length * FS * k / Math.max(FS, width - 2 * BUBBLE_PAD_X - OPEN_INDENT));
  return rowHeight({ ...row, text: "" }, width, open, k, zoom) + Math.ceil(lines * lineHeight(FS * k, zoom));
}

// Where the line with offset `at` (UTF-16, in the row's text) starts, from the top of the row, as rowHeight counts
// it: the text before that line, measured. A line in a table counts the table's rows above it.
export function textY(row, width, at, k = 1, zoom = 1) {
  const text = row.text || "";
  const from = at > 0 ? text.lastIndexOf("\n", at - 1) + 1 : 0;
  const pre = text.slice(0, from);
  // A long paragraph or list item is one source line that wraps to many: measure up to the match itself, less
  // one line (the match's own). A table row does not wrap that way: its start is the place.
  const inLine = at > from && !text.slice(from, at).trimStart().startsWith("|");
  const lh = lineHeight(FS * k, zoom);
  const above = (w) => {
    const y = pre ? markdownHeight(pre, w, null, k, zoom) : 0;
    return inLine ? Math.max(y, markdownHeight(text.slice(0, at), w, null, k, zoom) - lh) : y;
  };
  switch (row.k) {
    case "user":
      if (row.from != null) return CHIP_ROW + CHIP_GAP + above(width - OPEN_INDENT);
      return ROW_PAD_Y + BUBBLE_PAD_Y + above(bubbleTextWidth(width));
    case "assistant": return ROW_PAD_Y + above(width);
    default: return 0;
  }
}

export function sizes(rows, width, open = new Set(), k = 1, zoom = 1) {
  return rows.map((r) => rowHeight(r, width, open.has(r.id), k, zoom));
}
