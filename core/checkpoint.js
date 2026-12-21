import { oneLine } from "./view.js";

export const CHECKPOINT_BYTES = 1536;
export const CHECKPOINT_TAG = "prior-attempt-checkpoint";
const ELLIPSIS = "\u2026";
const width = (cp) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

export function utf8Bytes(s) {
  let n = 0;
  for (const ch of String(s)) n += width(ch.codePointAt(0));
  return n;
}

export function clipBytes(s, max, { from = "head" } = {}) {
  const text = String(s ?? "");
  if (utf8Bytes(text) <= max) return text;
  if (max < 3) return "";
  const chars = [...text], keep = [];
  let n = 3;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[from === "tail" ? chars.length - 1 - i : i], w = width(ch.codePointAt(0));
    if (n + w > max) break;
    keep.push(ch); n += w;
  }
  return from === "tail" ? ELLIPSIS + keep.reverse().join("") : keep.join("") + ELLIPSIS;
}

const TAG_TEXT = new RegExp("<\\/?" + CHECKPOINT_TAG, "gi");
const clean = (s) => String(s ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n").replace(TAG_TEXT, CHECKPOINT_TAG).trim();
const attr = (s) => clipBytes(String(s ?? "").replace(/[^A-Za-z0-9._:/-]/g, "_"), 40);

export function priorAttemptCheckpoint({ attempt = null, gate = null, reason = null, diffStat = "", files = [], deadEnds = [], tail = "" } = {}, maxBytes = CHECKPOINT_BYTES) {
  const why = oneLine(clean(reason)), touched = [...new Set(files.map((f) => oneLine(f)).filter(Boolean))].sort();
  if (!why && !gate && !touched.length) return null;
  const open = "<" + CHECKPOINT_TAG + (attempt ? ' attempt="' + attr(attempt) + '"' : "") + (gate ? ' gate="' + attr(gate) + '"' : "") + ">", close = "</" + CHECKPOINT_TAG + ">";
  const stat = clean(diffStat).split("\n").map((l) => l.trim()).filter(Boolean).join("\n"), ends = deadEnds.map((d) => oneLine(clean(typeof d === "string" ? d : d?.text))).filter(Boolean).slice(-3);
  const fixed = [
    "failed: " + clipBytes(why || "no reason given", 300),
    ...(stat ? ["diff --stat:", clipBytes(stat, 300)] : []),
    ...(touched.length ? ["touched: " + clipBytes(touched.join(", "), 240)] : []),
    ...(ends.length ? ["dead_ends:", clipBytes(ends.map((d) => "- " + clipBytes(d, 160)).join("\n"), 360)] : []),
  ].join("\n");
  const room = maxBytes - utf8Bytes(open) - utf8Bytes(close) - 2, out = clean(tail), label = "\noutput tail:\n", left = room - utf8Bytes(fixed) - utf8Bytes(label);
  const body = out && left >= 40 ? fixed + label + clipBytes(out, left, { from: "tail" }) : fixed;
  return open + "\n" + clipBytes(body, Math.max(0, room)) + "\n" + close;
}
