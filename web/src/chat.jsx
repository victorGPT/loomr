import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Bot, ChevronRight, FolderGit2, MessagesSquare, SquarePen } from "lucide-react";
import { Button, Dialog, DialogClose, DialogContent, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "./ui.jsx";
import { Markdown } from "./bits.jsx";
import { mergeQuoteText } from "../../mods/loomr-flockbook/pure.js";
import { chatMode, orchAgent, orchLabel, orchNote, orchStale, quietDetail, quietText, withPending } from "./orch.js";

const AGENTS = ["claude", "agy"];
const ORCH_LINK = { working: ["bg-sky-500 animate-pulse", "Working"], blocked: ["bg-rose-500", "Blocked"], done: ["bg-emerald-500", "Live"], idle: ["bg-emerald-500", "Live"] };
const ORCH_STALE = ["bg-amber-500", "Retrying"];
const LINK = { open: ["bg-emerald-500", "Connected"], connecting: ["bg-amber-500 animate-pulse", "Connecting"], error: ["bg-rose-500", "Reconnecting"], idle: ["bg-zinc-400", "Offline"] };

const Assistant = ({ children }) => (
  <div className="flex min-w-0 gap-3">
    <div className="mt-0.5 flex size-6.5 shrink-0 items-center justify-center rounded-full bg-muted"><Bot className="size-3.5 text-muted-foreground" /></div>
    <div className="min-w-0 flex-1 pt-0.5 break-words [overflow-wrap:anywhere]">{children}</div>
  </div>
);

// quote = {text, at}: merged into the draft once (never duplicated), then the caret lands at the end.
export function Composer({ disabled, onSend, label = "Ask Orch", placeholder = "Ask Orch…", quote, onQuoted }) {
  const [text, setText] = useState(""), ta = useRef(null), caret = useRef(false);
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
  const submit = async () => { const t = text.trim(); if (!t || disabled) return; setText(""); if (!(await onSend(t))) setText(t); };
  return (
    <form className="mx-auto w-full max-w-3xl" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="rounded-2xl border border-border-strong/70 bg-card shadow-[0_2px_14px_rgba(0,0,0,0.05)] transition-[box-shadow,border-color] focus-within:border-border-strong focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.08)] dark:shadow-[0_2px_14px_rgba(0,0,0,0.35)]">
        <textarea ref={ta} rows={1} value={text} name="text" enterKeyHint="send" aria-label={label} placeholder={disabled ? "Pick a project first" : placeholder} disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
          className="block max-h-[200px] w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[14px] leading-relaxed outline-none placeholder:text-dim disabled:cursor-not-allowed max-lg:text-[15px]" />
        <div className="flex items-center justify-between gap-2 pr-2 pb-2 pl-4">
          <span className="truncate text-[11px] text-dim max-sm:invisible"><kbd className="font-mono">Enter</kbd> to send · <kbd className="font-mono">Shift+Enter</kbd> for newline</span>
          <Button type="submit" size="icon-xs" className="size-8 rounded-full disabled:bg-muted disabled:text-dim disabled:opacity-100" disabled={disabled || !text.trim()} aria-label="Send"><ArrowUp className="size-4" /></Button>
        </div>
      </div>
    </form>
  );
}

// Herdr's quiet chip: a run of <loomr>/<hc> notes and tool calls the orchestrator handled without a reply; click for the breakdown.
function Quiet({ q }) {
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
    </div>
  );
}

const Human = ({ text, pending }) => (
  <div data-row="user" data-pending={pending ? "true" : undefined} className="flex min-w-0 justify-end">
    <div className={cn("max-w-[82%] min-w-0 rounded-[18px] rounded-br-md bg-muted px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]", pending && "opacity-60")}>{text}</div>
  </div>
);

// One modfeed row of the live orchestrator, folded like the Flockbook Orch mode.
function OrchRow({ r }) {
  if (r.k === "user") return <Human text={r.text} pending={r.pending} />;
  if (r.k === "assistant") return <div data-row="assistant"><Assistant><Markdown text={r.text} /></Assistant></div>;
  if (r.k === "quiet") return <Quiet q={r} />;
  if (r.k === "footer") return <div data-row="footer" className="-mt-4 pl-9.5 font-mono text-[11px] tabular-nums text-dim">{r.text}</div>;
  return r.text ? <div data-row={r.k} className="pl-9.5 text-xs text-muted-foreground break-words">{r.text}</div> : null;
}

const Hello = ({ title, hint }) => (
  <div className="flex flex-col items-center gap-2.5 py-20 text-center">
    <div className="flex size-10 items-center justify-center rounded-full bg-muted"><MessagesSquare className="size-4.5 text-dim" /></div>
    <div className="text-[13.5px] font-medium">{title}</div>
    <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{hint}</p>
  </div>
);

export function Chat({ chat, orch, repos, quote, onQuoted }) {
  const [ask, setAsk] = useState(null), view = useRef(null), stick = useRef(true);
  const mode = chatMode(orch), herdr = mode === "herdr";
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

  return (
    <section aria-label="Orch chat" data-chat-mode={mode} data-orch={herdr ? orch.terminal : undefined} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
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
                    orch.terminal === o.terminal ? "bg-background text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.08)]" : "text-dim hover:text-foreground")}>{orchLabel(o)}</button>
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
                <Hello title={<>ORCH · <span className="font-mono">{orch.terminal} · {orchAgent(orch.live?.agent)}</span></>} hint="The orchestrator live in Herdr. Same conversation as on the desk; what you send goes straight to it." />
              )}
              {!rows.length && !orch.fed && !orch.error && <div className="flex h-24 items-center justify-center text-xs text-dim">Reading {orch.terminal}…</div>}
              {rows.map((r) => <OrchRow key={r.id} r={r} />)}
            </>
          ) : mode === "loading" ? (
            <div className="flex h-24 items-center justify-center text-xs text-dim">Looking for a live orchestrator…</div>
          ) : (
            <>
              {!chat.msgs.length && !chat.draft && !chat.waiting && (
                <Hello title={chat.repo ? <>ORCH · 1v1 · <span className="font-mono">{chat.repo}</span></> : "Pick a project to start"} hint="Just you and Orch here. Worker evidence reaches Orch in the background." />
              )}
              {chat.msgs.map((m, i) => m.role === "human"
                ? <Human key={m.ts + i} text={m.text} />
                : <Assistant key={m.ts + i}><Markdown text={m.text} /></Assistant>)}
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
        <Composer disabled={!chat.repo || mode === "loading"} onSend={herdr ? orch.send : chat.send} quote={quote} onQuoted={onQuoted}
          placeholder={herdr ? `Message ${orchLabel(orch.live ?? { terminal: orch.terminal })}…` : "Ask Orch…"} />
      </div>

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
