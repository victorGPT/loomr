import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Dialog as D } from "radix-ui";
import { ArrowUp, Bot, ChevronLeft, ChevronRight, CircleAlert, FolderGit2, ImagePlus, MessagesSquare, Quote, SquarePen, X } from "lucide-react";
import { Button, Dialog, DialogClose, DialogContent, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "./ui.jsx";
import { Markdown } from "./bits.jsx";
import { mergeQuoteText } from "../../mods/loomr-flockbook/pure.js";
import { ATTACH_MAX, PICS_SHOWN, attachError, chatMode, imageCount, imagesLabel, orchAgent, orchNames, orchNote, orchStale, picsOf, quietDetail, quietText, withPending, withoutPaths } from "./orch.js";
import { uploadImage } from "./data.js";
import { formatQuotePayload, hhmm, messageQuote, selectionQuote } from "./quote.js";

const AGENTS = ["claude", "agy"];
const ORCH_LINK = { working: ["bg-sky-500 animate-pulse", "Working"], blocked: ["bg-rose-500", "Blocked"], done: ["bg-emerald-500", "Live"], idle: ["bg-emerald-500", "Live"] };
const ORCH_STALE = ["bg-amber-500", "Retrying"];
const LINK = { open: ["bg-emerald-500", "Connected"], connecting: ["bg-amber-500 animate-pulse", "Connecting"], error: ["bg-rose-500", "Reconnecting"], idle: ["bg-zinc-400", "Offline"] };

// A message's Quote: one quiet icon in the gap under it, shown on hover (always on a touch screen), never moving the layout.
const QuoteBtn = ({ id, onQuote }) => (
  <button type="button" data-quote-row={id} aria-label="Quote this message" title="Quote · Re this message in the composer" onClick={onQuote}
    className="absolute right-0 -bottom-5 z-10 flex size-5 cursor-pointer items-center justify-center rounded-full text-dim opacity-0 transition-opacity after:absolute after:-inset-2 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-50">
    <Quote className="size-3" />
  </button>
);

const Assistant = ({ children, qid, onQuote }) => (
  <div className="group/msg relative flex min-w-0 gap-3">
    <div className="mt-0.5 flex size-6.5 shrink-0 items-center justify-center rounded-full bg-muted"><Bot className="size-3.5 text-muted-foreground" /></div>
    <div data-quotable={onQuote ? "" : undefined} className="min-w-0 flex-1 pt-0.5 break-words [overflow-wrap:anywhere]">{children}</div>
    {onQuote && <QuoteBtn id={qid} onQuote={onQuote} />}
  </div>
);

// The Quote above the textarea: a soft paper strip, muted "Re", the time of a whole-message quote, the anchor, × to drop it.
function QuoteChip({ quote, onClear }) {
  const time = quote.selected ? "" : hhmm(quote.ts);
  return (
    <div data-quote-chip data-selected={quote.selected ? "true" : undefined} className="flex min-w-0 px-2.5 pt-2.5">
      <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted/80 pr-0.5 pl-2.5 text-[12px] leading-none">
        <span className="shrink-0 font-medium text-dim">Re</span>
        {time && <span className="shrink-0 font-mono text-[11px] tabular-nums text-dim">{time}</span>}
        <span data-quote-anchor title={quote.anchor} className="min-w-0 flex-1 truncate text-muted-foreground">{quote.anchor}</span>
        <button type="button" aria-label="Clear quote" title="Clear quote · Esc" onClick={onClear}
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-dim transition-colors hover:bg-hover hover:text-foreground"><X className="size-3" /></button>
      </div>
    </div>
  );
}

// Pending pictures above the text: a soft square each, × to drop it; while it uploads a thin bar fills, a failed one says why.
function Attachments({ items, onRemove }) {
  if (!items.length) return null;
  return (
    <div data-attachments className="no-scrollbar flex min-w-0 gap-2 overflow-x-auto px-3 pt-3">
      {items.map((a) => (
        <div key={a.id} data-attachment={a.state} title={a.error || a.file.name} className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-muted">
          {a.src && <img src={a.src} alt={a.file.name} className={cn("size-full object-cover", a.state !== "ok" && "opacity-55")} />}
          {a.state === "up" && <div className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-background/70"><div className="h-full rounded-full bg-foreground/70 transition-[width]" style={{ width: Math.round(a.pct * 100) + "%" }} /></div>}
          {a.state === "err" && <div className="absolute inset-0 flex items-center justify-center bg-rose-500/12 text-rose-600 dark:text-rose-400"><CircleAlert className="size-4" /></div>}
          <button type="button" aria-label={"Remove " + a.file.name} onClick={() => onRemove(a.id)}
            className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-foreground/65 text-background transition-colors hover:bg-foreground/85"><X className="size-3" /></button>
        </div>
      ))}
    </div>
  );
}

const pickImages = (list) => [...(list ?? [])].filter((f) => f && f.kind !== "string").map((f) => (typeof f.getAsFile === "function" ? f.getAsFile() : f)).filter((f) => f && /^image\//.test(f.type));

// quote = {text, at}: merged into the draft once (never duplicated), then the caret lands at the end.
// attach: pictures may go with the text (the ImagePlus button, paste, a drop through ref.addFiles); onSend(text, files).
// anchor = {anchor, ts, selected}: the inline Quote chip; a send goes out as formatQuotePayload(anchor, text) and drops it
// (back on a failed send); × or Esc in an empty textarea drops it too (onAnchor(null)).
export const Composer = forwardRef(function Composer({ disabled, onSend, label = "Ask Orch", placeholder = "Ask Orch…", quote, onQuoted, attach = false, anchor = null, onAnchor }, ref) {
  const [text, setText] = useState(""), [atts, setAtts] = useState([]), [note, setNote] = useState(""), ta = useRef(null), caret = useRef(false), pick = useRef(null), live = useRef([]);
  live.current = atts;
  useLayoutEffect(() => {
    const el = ta.current; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px";
    if (caret.current) { caret.current = false; el.setSelectionRange(el.value.length, el.value.length); }
  }, [text]);
  useEffect(() => {
    if (!quote?.text || disabled) return;
    const next = mergeQuoteText(text, quote.text), el = ta.current;
    if (next !== text) { caret.current = true; setText(next); }
    el?.focus();
    if (next === text) el?.setSelectionRange(next.length, next.length);
    onQuoted?.();
  }, [quote?.at, disabled]);
  useEffect(() => () => { for (const a of live.current) { a.ctl?.abort(); if (a.src) URL.revokeObjectURL(a.src); } }, []);
  const upd = (id, p) => setAtts((l) => l.map((a) => (a.id === id ? { ...a, ...p } : a)));
  const addFiles = (files) => {
    if (!attach || disabled) return;
    const list = pickImages(files), room = ATTACH_MAX - live.current.length;
    if (!list.length) return;
    setNote(list.length > room ? "Up to " + ATTACH_MAX + " images per message" : "");
    const added = list.slice(0, Math.max(0, room)).map((file) => {
      const id = "att-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), error = attachError(file);
      const a = { id, file, src: error ? null : URL.createObjectURL(file), state: error ? "err" : "up", pct: 0, error, ctl: error ? null : new AbortController() };
      if (!error) uploadImage(file, { signal: a.ctl.signal, onProgress: (pct) => upd(id, { pct }) })
        .then((r) => upd(id, { state: "ok", pct: 1, path: r.path, url: r.url, ctl: null }), (e) => { if (!e.aborted) upd(id, { state: "err", error: e.message, ctl: null }); });
      return a;
    });
    setAtts((l) => [...l, ...added]);
  };
  useImperativeHandle(ref, () => ({ addFiles, focus: () => ta.current?.focus() }));
  const remove = (id) => setAtts((l) => l.filter((a) => { if (a.id !== id) return true; a.ctl?.abort(); if (a.src) URL.revokeObjectURL(a.src); return false; }));
  const ready = atts.filter((a) => a.state === "ok"), busy = atts.some((a) => a.state === "up");
  const canSend = !disabled && !busy && Boolean(text.trim() || ready.length);
  const submit = async () => {
    const t = text.trim();
    if (!canSend) return;
    const kept = atts, files = ready.map((a) => ({ path: a.path, url: a.url })), cited = anchor, out = cited ? formatQuotePayload(cited, t) : t;
    setText(""); setAtts([]); setNote(""); if (cited) onAnchor?.(null);
    if (!(await (attach ? onSend(out, files) : onSend(out)))) { setText(t); setAtts(kept); if (cited) onAnchor?.(cited); return; }
    for (const a of kept) if (a.src) URL.revokeObjectURL(a.src);
  };
  return (
    <form className="mx-auto w-full max-w-3xl min-w-0" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="min-w-0 rounded-2xl border border-border-strong/70 bg-card shadow-[0_2px_14px_rgba(0,0,0,0.05)] transition-[box-shadow,border-color] focus-within:border-border-strong focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.08)] dark:shadow-[0_2px_14px_rgba(0,0,0,0.35)]">
        <Attachments items={atts} onRemove={remove} />
        {anchor && <QuoteChip quote={anchor} onClear={() => { onAnchor?.(null); ta.current?.focus(); }} />}
        <textarea ref={ta} rows={1} value={text} name="text" enterKeyHint="send" aria-label={label} placeholder={disabled ? "Pick a project first" : placeholder} disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { if (!attach) return; const imgs = pickImages(e.clipboardData?.files?.length ? e.clipboardData.files : e.clipboardData?.items); if (imgs.length) { e.preventDefault(); addFiles(imgs); } }}
          onKeyDown={(e) => { if (e.key === "Escape" && anchor && !text) { e.preventDefault(); onAnchor?.(null); return; } if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
          className="block max-h-[200px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[14px] leading-relaxed outline-none placeholder:text-dim disabled:cursor-not-allowed max-lg:text-[15px]" />
        <div className={cn("flex min-w-0 items-center justify-between gap-2 pr-2 pb-2", attach ? "pl-2" : "pl-4")}>
          {attach && (
            <>
              <input ref={pick} type="file" accept="image/*" multiple hidden data-attach-input onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
              <Button type="button" variant="ghost" size="icon-xs" disabled={disabled} aria-label="Attach images" title="Attach images · or paste / drop them"
                onClick={() => pick.current?.click()} className="size-8 shrink-0 rounded-full"><ImagePlus className="size-4" /></Button>
            </>
          )}
          {note || atts.some((a) => a.state === "err")
            ? <span role="alert" className="mr-auto min-w-0 truncate text-[11px] text-rose-600 dark:text-rose-400">{note || atts.find((a) => a.state === "err").error}</span>
            : <span className="mr-auto min-w-0 truncate text-[11px] text-dim max-sm:invisible"><kbd className="font-mono">Enter</kbd> to send · <kbd className="font-mono">Shift+Enter</kbd> for newline</span>}
          <Button type="submit" size="icon-xs" className="size-8 shrink-0 rounded-full disabled:bg-muted disabled:text-dim disabled:opacity-100" disabled={!canSend} aria-label="Send"><ArrowUp className="size-4" /></Button>
        </div>
      </div>
    </form>
  );
});

// A row's pictures: a soft rounded strip (wraps, never wider than its column); the "+N" tile opens the rest.
function Pics({ pics, onOpen, small = false, align = "start" }) {
  const shown = pics.slice(0, PICS_SHOWN), more = pics.length - shown.length;
  const h = small ? "h-16 max-sm:h-14" : "h-36 max-sm:h-28";
  return (
    <div data-pics={pics.length} className={cn("flex max-w-full min-w-0 flex-wrap gap-1.5", align === "end" && "justify-end")}>
      {shown.map((p, i) => (
        <button key={p.url} type="button" aria-label={"Open image " + (i + 1)} onClick={() => onOpen(pics, i)}
          className={cn("block max-w-full min-w-0 shrink cursor-zoom-in overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/40", h)}>
          <img src={p.url} alt="" loading="lazy" decoding="async" draggable={false} className="block h-full w-auto max-w-full object-cover"
            style={p.width > 0 && p.height > 0 ? { aspectRatio: p.width + " / " + p.height } : undefined} />
        </button>
      ))}
      {more > 0 && (
        <button type="button" aria-label={"Open " + more + " more images"} onClick={() => onOpen(pics, PICS_SHOWN)}
          className={cn("flex aspect-square shrink-0 cursor-zoom-in items-center justify-center rounded-xl bg-muted text-[13px] text-muted-foreground hover:bg-hover", h)}>+{more}</button>
      )}
    </div>
  );
}
const ImagesNote = ({ n, className }) => (n > 0 ? <div data-images-label className={cn("text-xs text-dim", className)}>{imagesLabel(n)}</div> : null);
// The row's drawable pictures, else its "N images" count (a picture the helper cannot read back, a remote terminal).
function RowPics({ row, onOpen, small, align, className }) {
  const pics = picsOf(row);
  if (pics.length) return <div className={className}><Pics pics={pics} onOpen={onOpen} small={small} align={align} /></div>;
  return <ImagesNote n={imageCount(row)} className={className} />;
}

// The full-screen picture: object-contain on a dark scrim; × / Esc / a click beside it closes, ← → walk the row's pictures.
function Lightbox({ box, onClose }) {
  const [i, setI] = useState(() => box?.i ?? 0);
  const pics = box?.pics ?? [], n = pics.length, p = pics[i];
  const go = (d) => setI((x) => Math.max(0, Math.min(n - 1, x + d)));
  return (
    <D.Root open={Boolean(box)} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <D.Content aria-describedby={undefined} data-lightbox onKeyDown={(e) => { if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); }}
          onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 pt-14 pb-12 outline-none">
          <D.Title className="sr-only">{n > 1 ? "Image " + (i + 1) + " of " + n : "Image"}</D.Title>
          {p && <img key={p.view || p.url} src={p.view || p.url} alt="" className="max-h-full max-w-full rounded-lg object-contain shadow-[0_8px_40px_rgba(0,0,0,0.45)]" onClick={(e) => e.stopPropagation()} />}
          <D.Close aria-label="Close" className="absolute top-3 right-3 flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/85 transition-colors hover:bg-white/20 hover:text-white"><X className="size-4.5" /></D.Close>
          {n > 1 && (
            <>
              <button type="button" aria-label="Previous image" disabled={i === 0} onClick={() => go(-1)} className="absolute top-1/2 left-3 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/85 transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-0 max-sm:hidden"><ChevronLeft className="size-4.5" /></button>
              <button type="button" aria-label="Next image" disabled={i === n - 1} onClick={() => go(1)} className="absolute top-1/2 right-3 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/85 transition-colors hover:bg-white/20 disabled:pointer-events-none disabled:opacity-0 max-sm:hidden"><ChevronRight className="size-4.5" /></button>
              <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3 font-mono text-xs tabular-nums text-white/70">
                <button type="button" aria-label="Previous image" disabled={i === 0} onClick={() => go(-1)} className="cursor-pointer px-2 disabled:opacity-30 sm:hidden"><ChevronLeft className="size-4" /></button>
                {i + 1} / {n}
                <button type="button" aria-label="Next image" disabled={i === n - 1} onClick={() => go(1)} className="cursor-pointer px-2 disabled:opacity-30 sm:hidden"><ChevronRight className="size-4" /></button>
              </div>
            </>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

// Herdr's quiet chip: a run of <loomr>/<hc> notes and tool calls the orchestrator handled without a reply; click for the breakdown.
function Quiet({ q, onOpen }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-quiet={q.id} className="-my-2.5 flex min-w-0 flex-col items-start gap-1.5 pl-9.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="inline-flex h-6 max-w-full min-w-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full bg-muted/70 px-2.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
        <ChevronRight className={cn("size-3 shrink-0 opacity-70 transition-transform", open && "rotate-90")} /><span className="min-w-0 truncate">{quietText(q)}</span>
      </button>
      {open && (
        <ul data-quiet-detail className="flex min-w-0 flex-col gap-0.5 pl-3 text-xs leading-relaxed text-muted-foreground">
          {quietDetail(q).map((l) => <li key={l} className="min-w-0 break-words">{l}</li>)}
          {q.label && <li className="min-w-0 break-words text-dim">{q.label}</li>}
        </ul>
      )}
      <RowPics row={q} onOpen={onOpen} small className="max-w-full min-w-0" />
    </div>
  );
}

// The human's turn: its pictures right-aligned above the bubble (no bubble for a pictures-only send); the paths of
// uploaded pictures it names are left out of the text, they show as the pictures.
function Human({ text, pending, row, onOpen, qid, onQuote }) {
  const pics = row ? picsOf(row) : [], shown = pics.some((p) => p.paste) ? withoutPaths(text, pics.filter((p) => p.paste).map((p) => p.file)) : text;
  const quotable = Boolean(onQuote && !pending);
  return (
    <div data-row="user" data-pending={pending ? "true" : undefined} className={cn("group/msg relative flex min-w-0 flex-col items-end gap-1.5", pending && "opacity-60")}>
      {row && <RowPics row={row} onOpen={onOpen} align="end" className="flex max-w-[82%] min-w-0 justify-end" />}
      {shown && <div data-quotable={quotable ? "" : undefined} className="max-w-[82%] min-w-0 rounded-[18px] rounded-br-md bg-muted px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{shown}</div>}
      {quotable && <QuoteBtn id={qid} onQuote={() => onQuote(shown)} />}
    </div>
  );
}

// One modfeed row of the live orchestrator, folded like the Flockbook Orch mode.
function OrchRow({ r, onOpen, onQuote }) {
  if (r.k === "user") return <Human text={r.text} pending={r.pending} row={r} onOpen={onOpen} qid={r.id} onQuote={(shown) => onQuote(messageQuote(shown, r.ts, imageCount(r)))} />;
  if (r.k === "assistant") return <div data-row="assistant"><Assistant qid={r.id} onQuote={() => onQuote(messageQuote(r.text, r.ts, imageCount(r)))}><Markdown text={r.text} /><RowPics row={r} onOpen={onOpen} className="mt-2.5 min-w-0" /></Assistant></div>;
  if (r.k === "quiet") return <Quiet q={r} onOpen={onOpen} />;
  if (r.k === "footer") return <div data-row="footer" className="-mt-4 pl-9.5 font-mono text-[11px] tabular-nums text-dim">{r.text}</div>;
  if (r.k === "tools" || r.k === "tool" || r.k === "tool_group") return <RowPics row={r} onOpen={onOpen} small className="min-w-0 pl-9.5" />;
  return r.text ? <div data-row={r.k} className="pl-9.5 text-xs text-muted-foreground break-words">{r.text}</div> : null;
}

const Hello = ({ title, hint }) => (
  <div className="flex flex-col items-center gap-2.5 py-20 text-center">
    <div className="flex size-10 items-center justify-center rounded-full bg-muted"><MessagesSquare className="size-4.5 text-dim" /></div>
    <div className="text-[13.5px] font-medium">{title}</div>
    <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{hint}</p>
  </div>
);

// The selection Quote pill: a tiny paper button over (with a fine pointer) or under (touch, below the native callout) the
// highlighted phrase, kept inside the chat column; null when nothing inside one message is selected.
const PILL_W = 84, PILL_H = 28;
function pillFor(section, viewport) {
  const sel = document.getSelection(), text = sel?.toString() ?? "";
  if (!section || !viewport || !sel || sel.isCollapsed || !sel.rangeCount || !text.trim()) return null;
  const owner = (n) => (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.("[data-quotable]");
  const msg = owner(sel.anchorNode);
  if (!msg || msg !== owner(sel.focusNode) || !section.contains(msg)) return null;
  const r = sel.getRangeAt(0).getBoundingClientRect(), box = section.getBoundingClientRect(), vp = viewport.getBoundingClientRect();
  if (r.bottom < vp.top || r.top > vp.bottom) return null;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - box.left - PILL_W / 2, box.width - PILL_W - 8));
  const below = Math.min(r.bottom, vp.bottom - PILL_H - 8) - box.top + 8, above = r.top - box.top - PILL_H - 8;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  return { text, left, top: coarse || above < vp.top - box.top ? below : above };
}

export function Chat({ chat, orch, repos, quote, onQuoted }) {
  const [ask, setAsk] = useState(null), [box, setBox] = useState(null), [drag, setDrag] = useState(false), view = useRef(null), stick = useRef(true), composer = useRef(null);
  const [anchor, setAnchor] = useState(null), [pill, setPill] = useState(null), section = useRef(null);
  const mode = chatMode(orch), herdr = mode === "herdr", orchName = orchNames(orch.list);
  const cite = (q) => { if (!q) return; setAnchor(q); setPill(null); composer.current?.focus(); };
  // A quote points at one conversation: switching orchestrator, project or mode drops it.
  useEffect(() => { setAnchor(null); setPill(null); }, [mode, orch.terminal, chat.repo]);
  useEffect(() => {
    let raf = 0;
    const measure = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setPill(pillFor(section.current, view.current))); };
    const v = view.current;
    document.addEventListener("selectionchange", measure);
    v?.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("selectionchange", measure); v?.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); };
  }, []);
  const names = [...new Set([...repos.map((r) => r.repo), chat.repo].filter(Boolean))];
  const rows = herdr ? withPending(orch.rows, orch.pending) : [];
  useEffect(() => {
    const v = view.current; if (!v) return;
    const on = () => { stick.current = v.scrollHeight - v.scrollTop - v.clientHeight < 96; };
    v.addEventListener("scroll", on, { passive: true });
    return () => v.removeEventListener("scroll", on);
  }, []);
  useEffect(() => { stick.current = true; }, [mode, orch.terminal, chat.repo, orch.pending.length]);
  useEffect(() => { const v = view.current; if (v && stick.current) v.scrollTop = v.scrollHeight; },
    [mode, orch.terminal, orch.rows, orch.pending.length, orch.note, orch.error, chat.msgs, chat.draft, chat.waiting, chat.note]);
  const stale = herdr && orchStale(orch, rows.length);
  const [dot, label] = stale ? ORCH_STALE : herdr ? ORCH_LINK[orch.status] ?? ORCH_LINK.idle : mode === "loading" ? LINK.connecting : chat.waiting ? ["bg-sky-500 animate-pulse", "Thinking"] : LINK[chat.link] ?? LINK.idle;
  const note = herdr ? orchNote(orch, rows.length) : mode === "local" ? chat.note : "";
  const canAttach = herdr && Boolean(chat.repo);
  const openPics = (pics, i) => setBox({ pics, i, at: Date.now() });
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  // Desktop: pictures dropped anywhere on the chat go into the composer (live Herdr orchestrator only).
  const dropProps = canAttach ? {
    onDragOver: (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!drag) setDrag(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); },
    onDrop: (e) => { if (!hasFiles(e)) return; e.preventDefault(); setDrag(false); composer.current?.addFiles(e.dataTransfer.files); },
  } : {};

  return (
    <section ref={section} aria-label="Orch chat" data-chat-mode={mode} data-orch={herdr ? orch.terminal : undefined} {...dropProps} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
      {drag && <div data-dropzone className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-2xl bg-background/80 text-[13px] text-muted-foreground ring-1 ring-border-strong ring-inset backdrop-blur-[1px]"><ImagePlus className="mr-2 size-4" />Drop images to attach</div>}
      <div className="flex h-12 min-w-0 shrink-0 items-center gap-2 overflow-x-hidden px-3 lg:px-4">
        <Select value={chat.repo || undefined} onValueChange={chat.pick}>
          <SelectTrigger aria-label="Project" className="h-8 max-w-[44%] min-w-0 bg-transparent px-2.5 font-mono text-[13px] font-medium hover:bg-muted">
            <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" /><SelectValue placeholder="Pick a project" />
          </SelectTrigger>
          <SelectContent>{names.map((n) => <SelectItem key={n} value={n}><span className="font-mono text-[12.5px]">{n}</span></SelectItem>)}</SelectContent>
        </Select>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
          {herdr ? (
            // Live Herdr orchestrators of this repo, guarded first: one soft capsule each, the picked one raised. 3+ of them on a
            // phone scroll sideways inside this lane (ml-auto keeps a short row right-aligned and a long one scrollable from its start).
            <div data-orch-lane className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
            <div role="radiogroup" aria-label="Live orchestrator" className="ml-auto inline-flex h-7.5 shrink-0 items-center whitespace-nowrap rounded-full bg-muted p-0.5 max-lg:h-8">
              {orch.list.map((o) => (
                <button key={o.terminal} type="button" role="radio" aria-checked={orch.terminal === o.terminal} data-orch-pick={o.terminal} title={(o.name || o.terminal) + (o.cwd ? " · " + o.cwd : "") + (o.guarded ? " · guarded" : "")}
                  onClick={() => orch.select(o.terminal)}
                  className={cn("h-full shrink-0 cursor-pointer whitespace-nowrap rounded-full px-2.5 font-mono text-[11px] font-medium transition-colors",
                    orch.terminal === o.terminal ? "bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.08)]" : "text-dim hover:text-foreground")}>{orchName[o.terminal]}</button>
              ))}
            </div>
            </div>
          ) : mode === "local" ? (
            <div role="radiogroup" aria-label="Orch agent" className="inline-flex h-7.5 shrink-0 items-center rounded-full bg-muted p-0.5 max-lg:h-8">
              {AGENTS.map((a) => (
                <button key={a} type="button" role="radio" aria-checked={chat.agent === a} disabled={!chat.repo}
                  onClick={() => a !== chat.agent && setAsk({ title: `Switch to ${a}?`, description: `Clears the current ${chat.repo} chat and starts a new ${a} session.`, run: () => chat.reset(a) })}
                  className={cn("h-full cursor-pointer whitespace-nowrap rounded-full px-2.5 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed",
                    chat.agent === a ? "bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.08)]" : "text-dim hover:text-foreground")}>{a}</button>
              ))}
            </div>
          ) : null}
          <span data-chat-status className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground sm:inline-flex" title={stale ? "Herdr " + orch.terminal + " · retrying · " + orch.error : herdr ? "Herdr " + orch.terminal + " · " + (orch.status ?? "live") : chat.link}>
            <span className={cn("size-1.5 shrink-0 rounded-full", dot)} /><span>{label}</span>
          </span>
          {mode === "local" && (
            <Button variant="ghost" size="xs" disabled={!chat.repo} className="h-7.5 shrink-0 rounded-full px-2.5 whitespace-nowrap text-muted-foreground hover:text-foreground max-lg:h-8"
              onClick={() => setAsk({ title: "New session?", description: `Clears the ${chat.repo} chat and starts a new session.`, run: () => chat.reset() })}>
              <SquarePen className="size-3.5" /><span className="max-sm:sr-only">New</span>
            </Button>
          )}
        </div>
      </div>

      <ScrollArea ref={view} className="min-h-0 min-w-0 flex-1" viewportClassName="overflow-x-hidden">
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6 overflow-x-hidden px-4 py-5 lg:px-6">
          {herdr ? (
            <>
              {!rows.length && (orch.fed || orch.error) && (
                <Hello title={<>ORCH · <span className="font-mono">{orchAgent(orch.live?.agent)}</span></>} hint="The orchestrator live in Herdr. Same conversation as on the desk; what you send goes straight to it." />
              )}
              {!rows.length && !orch.fed && !orch.error && <div className="flex h-24 items-center justify-center text-xs text-dim">Reading ORCH…</div>}
              {rows.map((r) => <OrchRow key={r.id} r={r} onOpen={openPics} onQuote={cite} />)}
            </>
          ) : mode === "loading" ? (
            <div className="flex h-24 items-center justify-center text-xs text-dim">Looking for a live orchestrator…</div>
          ) : (
            <>
              {!chat.msgs.length && !chat.draft && !chat.waiting && (
                <Hello title={chat.repo ? <>ORCH · <span className="font-mono">{chat.repo}</span></> : "Pick a project to start"} hint="Just you and Orch here. Worker evidence reaches Orch in the background." />
              )}
              {chat.msgs.map((m, i) => m.role === "human"
                ? <Human key={m.ts + i} text={m.text} qid={"m" + i} onQuote={(shown) => cite(messageQuote(shown, m.ts))} />
                : <div key={m.ts + i} data-row="assistant"><Assistant qid={"m" + i} onQuote={() => cite(messageQuote(m.text, m.ts))}><Markdown text={m.text} /></Assistant></div>)}
              {chat.draft ? <Assistant><Markdown text={chat.draft} className="md-stream" /></Assistant> : chat.waiting ? (
                <Assistant>
                  <div className="flex h-6 items-center gap-2 text-[13px] text-muted-foreground">
                    <span className="font-mono text-xs">{chat.agent}</span> thinking
                    <span className="inline-flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="size-1 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: i * 150 + "ms" }} />)}</span>
                  </div>
                </Assistant>
              ) : null}
            </>
          )}
          {note && <div className="mx-auto max-w-full rounded-full bg-muted px-3 py-1 text-xs break-words text-muted-foreground">{note}</div>}
        </div>
      </ScrollArea>

      <div className="shrink-0 px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6 lg:pb-5">
        <Composer ref={composer} attach={canAttach} disabled={!chat.repo || mode === "loading"} onSend={herdr ? orch.send : chat.send} quote={quote} onQuoted={onQuoted} anchor={anchor} onAnchor={setAnchor}
          placeholder={herdr ? `Message ${orchName[orch.terminal] ?? "ORCH"}…` : "Ask Orch…"} />
      </div>

      {pill && (
        <button type="button" data-quote-pill aria-label="Quote selection" title="Quote the selected text" style={{ left: pill.left, top: pill.top }}
          onMouseDown={(e) => e.preventDefault()} onClick={() => { const q = selectionQuote(pill.text); document.getSelection()?.removeAllRanges(); cite(q); }}
          className="absolute z-30 inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-card px-2.5 text-[12px] font-medium text-foreground shadow-[0_4px_16px_rgba(0,0,0,0.10)] ring-1 ring-black/[0.06] transition-colors animate-in fade-in-0 zoom-in-95 hover:bg-muted dark:shadow-[0_4px_16px_rgba(0,0,0,0.45)] dark:ring-white/[0.08]">
          <Quote className="size-3.5 shrink-0" />Quote
        </button>
      )}

      <Lightbox key={box?.at ?? "none"} box={box} onClose={() => setBox(null)} />

      <Dialog open={Boolean(ask)} onOpenChange={(o) => !o && setAsk(null)}>
        {ask && (
          <DialogContent title={ask.title} description={ask.description}>
            <div className="flex justify-end gap-2">
              <DialogClose asChild><Button variant="outline" size="sm">Cancel</Button></DialogClose>
              <Button size="sm" onClick={() => { ask.run(); setAsk(null); }}>Confirm</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
