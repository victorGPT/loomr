import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { imageCount, picsOf, splitDeltaDigest, withoutPaths } from "./orch.js";
import { messageQuote } from "./quote.js";

const SAVED = new Map();
const NEAR = 96, GIVE_UP_MS = 2500, ROW_TOP = 16;

export function shownText(text, row) {
  const { body } = splitDeltaDigest(text), pasted = row ? picsOf(row).filter((p) => p.paste) : [];
  return pasted.length ? withoutPaths(body, pasted.map((p) => p.file)) : body;
}

export function indexLines(rows) {
  return rows.flatMap((r) => {
    const mine = r.k === "user";
    if (r.pending || !(mine || r.k === "assistant")) return [];
    const q = messageQuote(mine ? shownText(r.text, r) : r.text, r.ts, imageCount(r));
    return q ? [{ id: r.id, mine, ts: q.ts, anchor: q.anchor }] : [];
  }).reverse();
}

export function createScroller(key, { bottom = false } = {}) {
  let el = null, ro = null, cur = null, target = null, until = 0, stick = bottom, lastTop = 0, lastHeight = 0, handAt = 0, hold = null;
  const [away, setAway] = createSignal(false);
  const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
  const topOf = (node) => node.getBoundingClientRect().top - el.getBoundingClientRect().top;
  const save = () => { if (el && cur != null && target == null) SAVED.set(cur, { top: el.scrollTop, stick }); };
  const mark = () => { if (bottom) setAway(gap() >= NEAR && !stick); };
  const onScroll = () => {
    if (!el) return;
    const top = el.scrollTop, height = el.scrollHeight;
    if (hold && height === lastHeight && Math.abs(topOf(hold.node) - hold.top) > 2) hold = null;
    if (target == null) {
      if (bottom && !hold) { if (top < lastTop - 1 && Date.now() - handAt < 1500) stick = gap() - Math.max(0, height - lastHeight) < NEAR; else if (gap() < NEAR) stick = true; }
      save();
    }
    lastTop = top;
    lastHeight = height;
    mark();
  };
  let raf = 0;
  const settle = () => {
    if (!el) return;
    if (hold && !hold.node.isConnected) hold = null;
    if (target != null) {
      if (el.scrollHeight - el.clientHeight >= target - 1 || Date.now() > until) { el.scrollTop = target; target = null; save(); }
      else if (!raf) raf = requestAnimationFrame(() => { raf = 0; settle(); });
    } else if (hold) {
      const drift = topOf(hold.node) - hold.top;
      if (Math.abs(drift) > 0.5) el.scrollTop += drift;
    } else if (bottom && stick) el.scrollTop = el.scrollHeight;
    lastHeight = el.scrollHeight;
    mark();
  };
  const takeOver = () => { handAt = Date.now(); hold = null; if (target != null) { target = null; save(); } };
  const restore = (k) => {
    cur = k;
    hold = null;
    const s = SAVED.get(k);
    if (!el) return;
    if (!s) { stick = bottom; target = bottom ? null : 0; }
    else { stick = bottom && s.stick; target = stick ? null : s.top; }
    until = Date.now() + GIVE_UP_MS;
    settle();
  };
  const k = createMemo(key);
  createEffect(k, (next) => { if (next !== cur || !el) restore(next); });
  onSettled(() => () => { cancelAnimationFrame(raf); ro?.disconnect(); save(); });
  return {
    away,
    viewport(node) {
      el = node;
      node.addEventListener("scroll", onScroll, { passive: true });
      for (const t of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown"]) node.addEventListener(t, takeOver, { passive: true });
      ro ??= new ResizeObserver(() => settle());
      ro.observe(node);
      if (cur != null) restore(cur);
    },
    content(node) { ro ??= new ResizeObserver(() => settle()); ro.observe(node); },
    toRow(node) {
      if (!el || !node) return;
      stick = false; target = null;
      el.scrollTop += topOf(node) - ROW_TOP;
      hold = { node, top: topOf(node) };
      lastHeight = el.scrollHeight;
      save();
      mark();
    },
    toBottom(smooth = false) {
      if (!el) return;
      stick = true; target = null; hold = null; setAway(false);
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    },
  };
}
