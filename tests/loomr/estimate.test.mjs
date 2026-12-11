// Row heights must never be guessed under what the chat draws: an under-guess cuts the row's last line.
// The drawn sizes below are measured from the app (2× screenshot of a 748 px reading column): prose
// 16 px with 26 px lines, a 10 px gap between paragraphs, 4 px between list items, list text 22 px in,
// a full-width character 16 px wide, inline code Menlo 8.4 px a character plus 4 px padding each side.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownHeight, rowHeight, lineHeight, proseLines, cellLines, wrapLines, countProseLines, countMarkdownHeight,
  LONG_TEXT, HUGE_TEXT, clearHeights, work, resetWork } from "../../mods/loomr/estimate.js";

const W = 748;
const LINE = 26, GAP = 10, ITEM_GAP = 4;
// Lines a full-width text takes when drawn: gpui fills each line to its width and lets punctuation start
// a line (measured in the VM, Linux herdr-app 0.1.13: 35 characters fit a 564 px bubble, 36 wrap; gpui's
// line wrapping is the same code on macOS).
const drawnCjkLines = (chars, width) => Math.ceil(chars / Math.floor(width / 16));

// Synthetic text, shaped like the cut reply: CJK with full-width punctuation, inline code, Latin words, a list.
const reply = [
  "目前還有兩個問題",
  "",
  "- 使用者在地圖外面放開手指時，程式可能收不到結束事件。要用 `on_pointer_cancel_out` 這類事件補上，讓拖動一定會停下。",
  "- 每張卡片寬度都不同，要先知道它們的實際位置，分隔線才放得準。",
  "",
  "範圍： 我建議先做上方的 card 列。左邊的 folder，系統自己已經能拖動排序（說明裡有寫）。",
  "",
  "要不要做？要的話，我等 build-bot 修完 Shift+Enter，再接著交給它。它熟 `grid.js`，也最能避開和設定畫面的衝突，順便補上測試。",
].join("\n");

test("line heights round like gpui's: whole px of the window, so a zoom or a text size can round them up", () => {
  assert.deepEqual([lineHeight(16), lineHeight(13), lineHeight(13.5)], [26, 21, 22], "the measured heights at zoom 1");
  // Zoom 0.9: code lines are drawn 19 px apart (measured), 21.11 px at zoom 1; counted as 21, a 113-line
  // code box came out 12 px short and cut the reply's last line.
  assert.equal(lineHeight(13, 0.9), 19 / 0.9);
  const code = "```\n" + Array.from({ length: 113 }, (_v, i) => `line_${i} = ${i}`).join("\n") + "\n```";
  assert.ok(markdownHeight(code, W, null, 1, 0.9) >= 34 + 113 * 19 / 0.9);
  // Small text (14 px): prose lines are 22.65 px, drawn 23 on a 1× screen and 22.5 on a 2× one; 23 covers both.
  assert.equal(lineHeight(14), 23);
  // 21.3 px is drawn 21.5 on a 2× screen: counted as 21 it would come out short.
  assert.equal(lineHeight(21.3 / 1.618), 21.5);
  const para = "目".repeat(400);
  assert.ok(markdownHeight(para, W, null, 14 / 16) >= Math.ceil(400 / Math.floor(W / 14)) * 23);
});

test("text size: the default guesses as before; a smaller size is shorter but not under its own drawing", () => {
  assert.equal(markdownHeight(reply, W, null, 1), markdownHeight(reply, W));
  const small = markdownHeight(reply, W, null, 14 / 16), large = markdownHeight(reply, W, null, 18 / 16);
  assert.ok(small < markdownHeight(reply, W) && markdownHeight(reply, W) < large);
  // Full-width text at 14 px: 14 px characters on 23 px lines.
  const para = "目".repeat(120);
  assert.ok(markdownHeight(para, W, null, 14 / 16) >= Math.ceil(120 / Math.floor(W / 14)) * lineHeight(14));
  assert.equal(rowHeight({ k: "assistant", text: reply }, W, false, 1), rowHeight({ k: "assistant", text: reply }, W));
});

test("lines ending in two spaces or a backslash are hard breaks: each starts a line, as drawn", () => {
  // A report shaped like Codex's: label lines ended with two spaces, then a paragraph after a code box.
  const lines = ["Result: **the call worked.**", "To do: none", "Open: why the earlier call failed", "Checked: one row came back", "Branch: none"];
  const twoSpaces = lines.join("  \n");
  assert.ok(markdownHeight(twoSpaces, W) >= lines.length * LINE, `${markdownHeight(twoSpaces, W)} < ${lines.length * LINE}`);
  const backslash = lines.join("\\\n");
  assert.ok(markdownHeight(backslash, W) >= lines.length * LINE, `${markdownHeight(backslash, W)} < ${lines.length * LINE}`);
  // A soft break still joins: the same lines without the marks are one wrapped paragraph.
  assert.ok(markdownHeight(lines.join("\n"), W) < lines.length * LINE);
});

test("a CJK reply with inline code and a list is not guessed shorter than drawn (the cut last line)", () => {
  // Drawn: 1 + (2 + 1) + 1 + 2 lines; gaps: title to list, between items, list to paragraph, paragraph to paragraph.
  const drawn = 7 * LINE + GAP + ITEM_GAP + GAP + GAP;
  assert.ok(markdownHeight(reply, W) >= drawn, `${markdownHeight(reply, W)} < ${drawn}`);
});

test("short CJK paragraphs of two or three lines get at least their drawn height", () => {
  for (let chars = 40; chars <= 140; chars++) {
    const text = "測".repeat(chars - 1) + "。";
    const drawn = drawnCjkLines(chars, W) * LINE;
    assert.ok(markdownHeight(text, W) >= drawn, `${chars} chars: ${markdownHeight(text, W)} < ${drawn}`);
  }
});

test("a CJK list item is guessed at least as drawn, its indent taken off the width", () => {
  for (let chars = 30; chars <= 120; chars += 3) {
    const text = "- " + "清".repeat(chars);
    const drawn = drawnCjkLines(chars, W - 22) * LINE;
    assert.ok(markdownHeight(text, W) >= drawn, `${chars} chars: ${markdownHeight(text, W)} < ${drawn}`);
  }
});

test("a line full of inline code is guessed at least as drawn", () => {
  const spans = Array.from({ length: 12 }, (_v, i) => `\`on_event_name_${i}\``).join(" ");
  // Each span: 15 or 16 characters at 8.4 px + 8 px padding, then a 4.5 px space.
  const width = Array.from({ length: 12 }, (_v, i) => `on_event_name_${i}`.length * 8.4 + 8 + 4.5).reduce((a, b) => a + b, 0);
  const drawn = Math.ceil(width / (W - 40)) * LINE;  // a span does not break: a line can end a whole span early
  assert.ok(markdownHeight(spans, W) >= drawn, `${markdownHeight(spans, W)} < ${drawn}`);
});

test("a long English answer is not guessed far taller than drawn (no big gap)", () => {
  // About 0.47 em a letter, spaces included: 7.5 px at 16 px.
  const text = Array.from({ length: 6 }, () => "The helper reads the log on that machine and sends the lines back as they are. ".repeat(4)).join("\n\n");
  const perPara = Math.ceil(("The helper reads the log on that machine and sends the lines back as they are. ".repeat(4)).length * 7.5 / W);
  const drawn = 6 * perPara * LINE + 5 * GAP;
  const guess = markdownHeight(text, W);
  assert.ok(guess >= drawn, `${guess} < ${drawn}`);
  assert.ok(guess <= drawn * 1.3, `${guess} is more than 30% over ${drawn}`);
});

test("an assistant row is its text's guess plus 16", () => {
  assert.equal(rowHeight({ k: "assistant", text: reply }, W), markdownHeight(reply, W) + 16);
});

// A user bubble's text width at a 760 px column: 78% of the column, less 14 px padding each side.
const BUBBLE = Math.floor(760 * 0.78) - 28;

test("a paragraph pasted with short source lines is guessed as one joined paragraph", () => {
  // Markdown joins lines that start no new block (a soft break draws as a space): this draws as one line
  // (measured in the VM). Counted line by line it was guessed three lines tall.
  const text = "Line one of a paragraph\nline two joins it\nline three joins it too";
  const guess = markdownHeight(text, BUBBLE);
  assert.ok(guess >= LINE && guess < 2 * LINE, `${guess}`);
});

test("a long pasted message with a list is guessed within one line of its drawn height", () => {
  // Synthetic, shaped like the long pasted worker message that left a big gap under its bubble: a title, a
  // numbered list with nested items, CJK mixed with commands and paths, a line that continues an item.
  const text = [
    "worker-a：relay 計畫（等你同意才寫程式）",
    "1. Server：新增 `serve` 子命令，預設 port 8787，只聽 127.0.0.1；加 --bind 才對外。原因：手機只透過 Tailscale 連進來，不需要對整個網路開 port，這樣也不用處理 TLS 憑證。",
    "2. Login：第一次啟動產生一組 token，存在 state 目錄，權限 0600。",
    "   - on：寫檔、載入（systemctl --user enable --now），然後等 health 回 200 才算成功。",
    "   - off：只在檔案有我們的標記時才停掉並刪那一個檔；手動裝的檔案不動。",
    "   - status：看 systemctl --user is-active，再連一下 127.0.0.1:port。",
    "3. Client：設定頁加一欄 URL 和一欄 token，存檔後馬上重連。",
    "重連失敗時顯示一行錯誤，不跳視窗。",
    "4. Tests：unit 12 個，integration 3 個（含斷線重連、token 錯誤、port 被占用）。",
    "   - Rust：temp HOME，PATH 上放假的 systemctl，記錄被呼叫的引數。",
    "   - npm：設定區塊的各種狀態、鍵盤操作、Copy、--home 有傳。",
    "   - VM：在 test-vm 用真的 systemd --user（我自己的 HOME/session）。",
    "   - Docs：RECIPE、SERVE.md、next.md 各加一段。",
    "問題：1) QR 要不要做（多一個 qrcode crate）？2) Port 和 token 用文字輸入欄可以嗎？還是 Port 先固定 8787，只讓改 token？",
  ].join("\n");
  // Drawn text height, measured in the VM (Linux herdr-app 0.1.13, 760 px column): the bubble is 554 px,
  // 20 px of it padding. The guess was 1.18 times that before (8% on top, a character of slack a line,
  // each source line counted alone).
  const drawn = 534;
  const guess = markdownHeight(text, BUBBLE);
  assert.ok(guess >= drawn, `${guess} < ${drawn}`);
  assert.ok(guess - drawn < LINE, `${guess} is a line or more over ${drawn}`);
});

// Latin words drawn on macOS (2× screenshot of a 760 px column, Herdr app 0.1.13): "Ran a command" is
// about 112 px, "Herdr" with its two spaces about 44 px; a full-width character 16 px.
test("a list item whose Latin words push the last full-width mark past the edge is guessed two lines", () => {
  // Drawn: 「 + "Ran a command" + 」 + 36 full-width characters = 16 + 112 + 16 + 576 = 720 px, then 。
  // (16 px) does not fit the item's 737 px (760 less the 22 px indent) and goes to a line of its own.
  const text = "1. 「Ran a command」" + "測".repeat(36) + "。";
  const guess = markdownHeight(text, 760);
  assert.ok(guess >= 2 * LINE, `${guess} < ${2 * LINE}`);
});

test("digits and an en dash in a CJK list item are not counted narrower than drawn", () => {
  // " 17–23" (space, digits, en dash) is drawn about 48 px wide; counted at 0.5 em it was 44.8 px. Drawn:
  // 32 full-width characters + 5 × 48 = 752 px, wider than the item's 737 px: two lines.
  const text = "- " + "測".repeat(32) + " 17–23".repeat(5);
  assert.ok(markdownHeight(text, 760) >= 2 * LINE, `${markdownHeight(text, 760)}`);
});

test("bold markers are not counted as drawn text", () => {
  // "**" is markup: a line of 46 full-width characters (736 px) in bold fits a 748 px column.
  const text = "**" + "粗".repeat(46) + "**";
  assert.ok(markdownHeight(text, W) < 2 * LINE, `${markdownHeight(text, W)}`);
});

test("a user row with pictures counts the \"N images\" line under its text (4 px gap, an 11.5 px line)", () => {
  for (const text of ["hi", "", "目前還有兩個問題，使用者在地圖外面放開手指時。".repeat(4)]) {
    const plain = rowHeight({ k: "user", text }, W), with2 = rowHeight({ k: "user", text, images: 2 }, W);
    // gpui's line height is about 1.618 × the size: 18.6 px, counted 19.
    assert.equal(with2 - plain, 4 + 19, JSON.stringify(text));
  }
});

// A table whose first column is narrow and starts with long inline code (2× screenshot of a 760 px column,
// Herdr app, 11-10): cell text 13.5 px on 22 px lines; inline code Menlo 11.8 px (7.05 px a character) with
// about 4.5 px padding each side; a code word that does not fit breaks after its hyphen; a full-width ）
// that does not fit goes to a line of its own. A row is 8 + 8 px padding and a 1 px line, plus its tallest
// cell; the table 6 px above and below and a 1 px frame. Synthetic text of the same shape as the cut reply.
const narrowFirst = [
  "| 工具 | 現在的問題 | 新版改了什麼 |",
  "|---|---|---|",
  "| `kite-press`（收件的看門員） | 風箏線收不回來時只顯示「失敗」，沒有原因；Kite 的 `.spool`、舊的備用線軸都被拒 | 多三條收線規則：線軸的下載副本、倉庫資料夾裡面的子資料夾、有登記過的備用線軸。`--explain` 只看不收，會清楚列出每一項沒通過的檢查和下一步要做什麼。每次收線都會寫進同一份新的紀錄檔 `kite-moves.jsonl` |",
  "| `kite-guard`（每 30 分鐘量一次剩餘空間） | 風太大的時候要叫 `kite-inventory` 點名，但從 10-29 起一次都沒送出 | 找到原因了：排程的工作一結束，就把背景跑的 `kite-inventory` 一起停掉。改成在前景跑，大約 20 秒。另外每 30 分鐘寫一行時間線，之後才能看出風是在什麼時候、怎麼變大的 |",
  "| `kite-inventory`（點名 admin 清理） | 同上，通知送不出去 | 修好送出；單位改成正確的 m/s |",
  "| `kite-deletes-read`（新增） | — | 讀收線紀錄：誰、什麼時候、收了什麼、多長 |",
].join("\n");

test("a narrow table column with long inline code is guessed at least as drawn (the cut reply)", () => {
  // First column, 78 px inside at 760: kite- / press（收 / 件的看門員 / ） = 4 lines; kite- / guard（每 /
  // 30 分鐘量一 / 次剩餘空間 / ） = 5; kite- / inventory / （點名 / admin 清理 / ） = 5; kite- / deletes- /
  // read（新增 / ） = 4. The other columns take fewer lines.
  const drawn = 6 + 6 + 2 + (16 + 22) + [4, 5, 5, 4].reduce((a, n) => a + 17 + 22 * n, 0);
  const guess = markdownHeight(narrowFirst, 760);
  assert.ok(guess >= drawn, `${guess} < ${drawn}`);
  assert.ok(guess - drawn < 22, `${guess} is a line or more over ${drawn}`);
});

// ---- Speed: a long chat or a pasted log must not stop the render (QuickJS: "interrupted at proseLines"). ----

// The counting as it was before it was made fast (a regular expression's units, each measured on its own): the
// fast scan must give the same lines for every text under LONG_TEXT.
const REF_HELV = [278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584];
const refWide = (c) => c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
  (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6));
const refLatin = (u, fs) => { let w = 0; for (const ch of u) { const c = ch.codePointAt(0); w += c >= 33 && c <= 126 ? REF_HELV[c - 33] : 600; } return w * 1.06 * fs / 1000; };
const REF_NO_START = new Set("，。、；：？！）」』】〉》〕｝％…—～·"), REF_NO_END = new Set("（「『【〈《〔｛");
function refProseLines(text, width, fs = 16, k = 1) {
  width = Math.max(fs, width);
  const units = String(text).match(/`[^`]+`|\/?[A-Za-z0-9_\-+.:@#%&=?!'"$<>~^*()[\]{}]+|\s+|./gsu) ?? [];
  const size = (u) => u[0] === "`" && u.length > 1 ? (u.length - 2) * 14 * 0.6 * k + 8
    : /^\s+$/.test(u) ? fs * 0.3 * u.length : refWide(u.codePointAt(0)) ? fs : refLatin(u, fs);
  let n = 1, w = 0;
  for (let i = 0; i < units.length; i++) {
    let u = units[i], uw = size(u);
    while (REF_NO_END.has(u) && i + 1 < units.length && !/^\s+$/.test(units[i + 1])) { u = units[++i]; uw += size(u); }
    while (i + 1 < units.length && REF_NO_START.has(units[i + 1])) { uw += fs; i++; }
    if (w > 0 && w + uw > width) { if (/^\s+$/.test(u)) { n++; w = 0; continue; } n++; w = 0; }
    while (uw > width) { n++; uw -= width; }
    w += uw;
  }
  return n;
}
function refCellLines(text, width, fs = 13.5, k = 1) {
  const gs = []; let code = false;
  for (const ch of String(text).replace(/\*\*/g, "")) {
    if (ch === "`") { code = !code; gs.push({ ch: "", w: 5 }); continue; }
    const wide = refWide(ch.codePointAt(0));
    gs.push({ ch, wide, w: code ? 7.1 * k : wide ? fs : ch === " " ? fs * 0.3 : refLatin(ch, fs) });
  }
  let n = 1, x = 0, candX = -1;
  for (let i = 0; i < gs.length; i++) {
    const g = gs[i], prev = gs[i - 1];
    if (x > 0 && (prev.ch === " " || prev.ch === "-" || prev.wide || g.wide)) candX = x;
    if (x > 0 && x + g.w > width) { n++; x = candX > 0 ? x - candX : 0; candX = -1; }
    x += g.w;
  }
  return n;
}

// Seeded random text from the pieces that change a count: words, a slash, code spans, spaces of every kind,
// full-width text and punctuation that may not start or end a line, pairs and lone halves, markup.
const PIECES = ["a", "Z", "9", "_", "-", "+", ".", ":", "@", "#", "%", "&", "=", "?", "!", "'", '"', "$", "<", ">", "~", "^", "*", "(", ")",
  "[", "]", "{", "}", ",", "/", ";", "\\", "|", "`", " ", "  ", "\t", "\n", " ", "　", " ", "﻿", "\u2028", "中", "測", "。",
  "，", "、", "；", "：", "？", "！", "）", "」", "』", "】", "〉", "》", "〕", "｝", "％", "…", "—", "～", "·", "（", "「", "『", "【", "〈",
  "《", "〔", "｛", "é", "–", "😀", "\ud800", "\udc00", "word", "HC_SESSION/HC_SOCKET", "`code`", "**", "\u0000", "\u007f", "한", "ｱ", "！", "/x"];
const seeded = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

test("the fast scan counts the lines the regular-expression units counted, text for text", () => {
  const rnd = seeded(42);
  for (let t = 0; t < 4000; t++) {
    let s = ""; const len = 1 + Math.floor(rnd() * (t % 40 === 0 ? 1500 : 60));
    for (let i = 0; i < len; i++) s += PIECES[Math.floor(rnd() * PIECES.length)];
    const w = [30, 100, 300, 564, 748][t % 5], fs = [16, 14, 20, 13.5][t % 4], k = [1, 0.875, 1.25][t % 3];
    assert.equal(proseLines(s, w, fs, k), refProseLines(s, w, fs, k), JSON.stringify({ s, w, fs, k }));
    assert.equal(cellLines(s, w, fs, k), refCellLines(s, w, fs, k), JSON.stringify({ s, w, fs, k, cell: true }));
  }
});

// Long texts of different make: one script, mixed, a dense part between Latin, code spans, a word with no break.
const LONG = {
  cjk: "使用者在地圖外面放開手指時，程式可能收不到結束事件。".repeat(400),
  latin: "The helper reads the log on that machine and sends the lines back as they are. ".repeat(200),
  log: "2026-12-10 INFO 處理 path=/api/v1 status=200 ".repeat(2500),
  halves: "測".repeat(6000) + " word".repeat(1200),
  island: "word ".repeat(3000) + "測".repeat(700) + " word".repeat(3000),
  code: "run `npm install --save-dev typescript` then ".repeat(300),
  blob: Array.from({ length: 20000 }, (_v, i) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[(i * 37) % 64]).join(""),
};

test("a paragraph over LONG_TEXT is counted on samples: never under the full count, at most 12% over", () => {
  for (const [name, text] of Object.entries(LONG)) {
    assert.ok(text.length > LONG_TEXT, name);
    for (const w of [300, 420, 564, 640, 748]) {
      const full = countProseLines(text, w), guess = proseLines(text, w);
      assert.ok(guess >= full, `${name} at ${w}: ${guess} < ${full}`);
      assert.ok(guess <= full * 1.12, `${name} at ${w}: ${guess} is over ${full} by more than 12%`);
    }
  }
  // A long code line, the same way.
  const line = "x".repeat(9000) + "中".repeat(3000);
  for (const w of [300, 718]) {
    resetWork(); const guess = wrapLines(line, w, 13);
    assert.ok(work() <= LONG_TEXT, "the samples read LONG_TEXT characters at most");
    let full = 1, x = 0; for (const ch of line) { const cw = ch === "中" ? 13 : 13 * 0.58; if (x + cw > w) { full++; x = cw; } else x += cw; }
    assert.ok(guess >= full && guess <= full * 1.12, `${guess} for ${full}`);
  }
});

// 500 chat rows as a long session has them: CJK and English prose, inline code, lists, tables, code boxes, and a
// pasted log of 20-100 KB every 12 rows or so, as prose (soft-broken lines join into one paragraph) or in a code box.
function longChat(n = 500) {
  const rnd = seeded(7), pick = (a) => a[Math.floor(rnd() * a.length)];
  const cjk = ["使用者在地圖外面放開手指時，程式可能收不到結束事件。", "要用 `on_pointer_cancel_out` 這類事件補上，讓拖動一定會停下。",
    "範圍：我建議先做上方的 card 列（說明裡有寫）。", "它熟 `grid.js`，也最能避開和設定畫面的衝突。"];
  const en = ["The helper reads the log on that machine and sends the lines back as they are. ",
    "Run `bun test` and check HC_SESSION/HC_SOCKET before the release. "];
  const logLine = (i) => "2026-12-10T06:" + String(i % 60).padStart(2, "0") + ":12Z INFO worker[" + (i % 17) + "] request id=" +
    (i * 2654435761 >>> 0).toString(16) + " path=/api/v1/items/" + i + " status=200 took=" + (i % 97) + "ms 處理完成";
  const rows = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 25 === 7 ? "logp" : i % 25 === 19 ? "logc" : pick(["cjk", "en", "mix", "list", "code", "table"]);
    let text;
    if (kind === "cjk") text = Array.from({ length: 2 + Math.floor(rnd() * 6) }, () => pick(cjk).repeat(1 + Math.floor(rnd() * 3))).join("\n\n");
    else if (kind === "en") text = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => pick(en).repeat(1 + Math.floor(rnd() * 4))).join("\n\n");
    else if (kind === "mix") text = Array.from({ length: 4 }, () => pick(cjk) + pick(en) + pick(cjk)).join("\n");
    else if (kind === "list") text = "目前還有兩個問題\n\n" + Array.from({ length: 6 }, () => "- " + pick(cjk) + pick(en)).join("\n");
    else if (kind === "code") text = "改這裡：\n\n```js\n" + Array.from({ length: 30 }, (_v, j) => "const line_" + j + " = compute(" + j + ", \"值\");").join("\n") + "\n```\n\n" + pick(cjk);
    else if (kind === "table") text = "| 欄 | 說明 |\n|---|---|\n" + Array.from({ length: 8 }, () => "| " + pick(["a", "`x`", "測試"]) + " | " + pick(cjk) + pick(en) + " |").join("\n");
    else {
      const lines = Array.from({ length: 200 + Math.floor(rnd() * 800) }, (_v, j) => logLine(i * 1000 + j));
      text = kind === "logp" ? "貼一段日誌：\n\n" + lines.join("\n") : "```\n" + lines.join("\n") + "\n```";
    }
    rows.push({ id: "r" + i, k: i % 2 ? "assistant" : "user", text });
  }
  return rows;
}

test("a text over HUGE_TEXT is measured on slices: never under the full count, at most 12% over", () => {
  const huge = longChat(100).filter((r) => r.text.length > HUGE_TEXT);
  assert.ok(huge.length >= 6);
  const mixed = Array.from({ length: 40 }, (_v, i) => i % 3 === 0 ? "```\n" + "x = 1 + 2 # 計算\n".repeat(80) + "```"
    : i % 3 === 1 ? "目前還有兩個問題，使用者在地圖外面放開手指時。".repeat(30) + " The helper reads the log. ".repeat(10)
      : "| a | b |\n|---|---|\n" + "| 測試 | value here |\n".repeat(20)).join("\n\n");
  for (const text of [...huge.map((r) => r.text), mixed, "ok\n".repeat(20000)]) {
    for (const w of [300, 564, 748]) {
      const full = countMarkdownHeight(text, w), guess = markdownHeight(text, w);
      assert.ok(guess >= full && guess <= full * 1.12, `${text.length} chars at ${w}: ${guess} for ${full}`);
    }
  }
});

test("500 long-chat rows: every row's work is bounded, and counted again (new row objects, same text) they cost nothing", () => {
  const rows = longChat(), chars = rows.reduce((a, r) => a + r.text.length, 0);
  assert.ok(chars > 2e6, "the chat holds megabytes of pasted logs");
  clearHeights(); resetWork();
  // Cold: each row reads at most HUGE_TEXT characters and a little over (a slice runs to its line's end).
  let most = 0;
  const t0 = performance.now();
  for (const r of rows) { const w0 = work(); rowHeight(r, W); most = Math.max(most, work() - w0); }
  const cold = performance.now() - t0, coldWork = work();
  assert.ok(most <= HUGE_TEXT * 1.25, `a row read ${most} characters`);
  assert.ok(coldWork < chars / 2, `${coldWork} characters read for ${chars}`);
  // Hot: the feed sends rows again as new objects; their heights come from the cache, nothing is read.
  resetWork();
  const t1 = performance.now();
  const again = rows.map((r) => rowHeight({ ...r }, W));
  const hot = performance.now() - t1;
  assert.equal(work(), 0, "nothing read again");
  assert.deepEqual(again, rows.map((r) => rowHeight(r, W)));
  // Time, as a guard: the work bound above is what holds in QuickJS (measured there: about 0.9 s for all 500
  // rows cold, which chat.js spreads over frames, 40 ms a render; 6 ms for a 100 KB paragraph, 149 ms before).
  assert.ok(cold < 400, `cold ${cold.toFixed(1)} ms`);
  assert.ok(hot < 20, `hot ${hot.toFixed(2)} ms`);
  console.log(`500 rows, ${(chars / 1e6).toFixed(2)} MB: cold ${cold.toFixed(1)} ms (${coldWork} characters read), hot ${hot.toFixed(3)} ms`);
});

test("a 100 KB pasted log as one paragraph: proseLines under 0.1 ms", () => {
  const big = LONG.log;
  assert.ok(big.length > 100000);
  for (let i = 0; i < 50; i++) proseLines(big, W);
  // The fastest of 5 runs of 40: another process on the machine slows one run, not all.
  let each = Infinity;
  for (let run = 0; run < 5; run++) {
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) proseLines(big, W);
    each = Math.min(each, (performance.now() - t0) / 40);
  }
  assert.ok(each < 0.1, `${each.toFixed(4)} ms`);
});
