import { createEffect, createMemo, createSignal, onSettled } from "solid-js";

const SAVED = new Map();
const NEAR = 96, GIVE_UP_MS = 2500;

export function createScroller(key, { bottom = false } = {}) {
  let el = null, ro = null, cur = null, target = null, until = 0, stick = bottom, lastTop = 0, lastHeight = 0, handAt = 0;
  const [away, setAway] = createSignal(false);
  const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight;
  const save = () => { if (el && cur != null && target == null) SAVED.set(cur, { top: el.scrollTop, stick }); };
  const mark = () => { if (bottom) setAway(gap() >= NEAR && !stick); };
  const onScroll = () => {
    if (!el) return;
    const top = el.scrollTop, height = el.scrollHeight;
    if (target == null) {
      if (bottom) { if (top < lastTop - 1 && Date.now() - handAt < 1500) stick = gap() - Math.max(0, height - lastHeight) < NEAR; else if (gap() < NEAR) stick = true; }
      save();
    }
    lastTop = top;
    lastHeight = height;
    mark();
  };
  let raf = 0;
  const settle = () => {
    if (!el) return;
    if (target != null) {
      if (el.scrollHeight - el.clientHeight >= target - 1 || Date.now() > until) { el.scrollTop = target; target = null; save(); }
      else if (!raf) raf = requestAnimationFrame(() => { raf = 0; settle(); });
    } else if (bottom && stick) el.scrollTop = el.scrollHeight;
    lastHeight = el.scrollHeight;
    mark();
  };
  const takeOver = () => { handAt = Date.now(); if (target != null) { target = null; save(); } };
  const restore = (k) => {
    cur = k;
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
    toBottom(smooth = false) {
      if (!el) return;
      stick = true; target = null; setAway(false);
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    },
  };
}
