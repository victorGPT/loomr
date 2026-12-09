import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Bot, FolderGit2, MessagesSquare, SquarePen } from "lucide-react";
import { Button, Dialog, DialogClose, DialogContent, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from "./ui.jsx";
import { Markdown } from "./bits.jsx";
import { mergeQuoteText } from "../../mods/loomr-flockbook/pure.js";

const AGENTS = ["claude", "agy"];
const LINK = { open: ["bg-emerald-500", "已连接"], connecting: ["bg-amber-500 animate-pulse", "连接中"], error: ["bg-rose-500", "重连中"], idle: ["bg-zinc-400", "未连接"] };

const Assistant = ({ children }) => (
  <div className="flex min-w-0 gap-3">
    <div className="mt-0.5 flex size-6.5 shrink-0 items-center justify-center rounded-full border border-border bg-subtle"><Bot className="size-3.5 text-muted-foreground" /></div>
    <div className="min-w-0 flex-1 pt-0.5">{children}</div>
  </div>
);

// quote = {text, at}: merged into the draft once (never duplicated), then the caret lands at the end.
export function Composer({ disabled, onSend, label = "对编排者说", placeholder = "对编排者说…", quote, onQuoted }) {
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
      <div className="rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-[box-shadow,border-color] focus-within:border-ring/70 focus-within:ring-2 focus-within:ring-ring/20 dark:shadow-none">
        <textarea ref={ta} rows={1} value={text} name="text" enterKeyHint="send" aria-label={label} placeholder={disabled ? "先选一个项目" : placeholder} disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
          className="block max-h-[200px] w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-[13.5px] leading-relaxed outline-none placeholder:text-muted-foreground/80 disabled:cursor-not-allowed" />
        <div className="flex items-center justify-between gap-2 px-3 pb-2">
          <span className="truncate text-[11px] text-muted-foreground/80"><kbd className="font-mono">Enter</kbd> 发送 · <kbd className="font-mono">Shift+Enter</kbd> 换行</span>
          <Button type="submit" size="icon-xs" className="size-7 rounded-full max-lg:size-8" disabled={disabled || !text.trim()} aria-label="发送"><ArrowUp className="size-3.5" /></Button>
        </div>
      </div>
    </form>
  );
}

export function Chat({ chat, repos, quote, onQuoted }) {
  const [ask, setAsk] = useState(null), view = useRef(null);
  const names = [...new Set([...repos.map((r) => r.repo), chat.repo].filter(Boolean))];
  useEffect(() => { const v = view.current; if (v) v.scrollTop = v.scrollHeight; }, [chat.msgs, chat.draft, chat.waiting, chat.note]);
  const [dot, label] = chat.waiting ? ["bg-sky-500 animate-pulse", "思考中"] : LINK[chat.link] ?? LINK.idle;

  return (
    <section aria-label="编排者对话" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3 lg:px-4">
        <Select value={chat.repo || undefined} onValueChange={chat.pick}>
          <SelectTrigger aria-label="项目" className="h-7 max-w-[44%] min-w-0 border-transparent bg-transparent px-2 font-mono text-[13px] font-medium hover:border-transparent hover:bg-muted/75 max-lg:h-8 dark:bg-transparent dark:hover:bg-muted/60">
            <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" /><SelectValue placeholder="选择项目" />
          </SelectTrigger>
          <SelectContent>{names.map((n) => <SelectItem key={n} value={n}><span className="font-mono text-[12.5px]">{n}</span></SelectItem>)}</SelectContent>
        </Select>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <div role="radiogroup" aria-label="编排者" className="inline-flex h-7 shrink-0 items-center rounded-md bg-muted/85 p-0.5 max-lg:h-8">
            {AGENTS.map((a) => (
              <button key={a} type="button" role="radio" aria-checked={chat.agent === a} disabled={!chat.repo}
                onClick={() => a !== chat.agent && setAsk({ title: `切换到 ${a}？`, description: `会清空 ${chat.repo} 的当前对话并用 ${a} 新开会话。`, run: () => chat.reset(a) })}
                className={cn("h-full cursor-pointer whitespace-nowrap rounded-[5px] px-2 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed",
                  chat.agent === a ? "bg-card text-foreground shadow-2xs ring-1 ring-border/80" : "text-muted-foreground hover:text-foreground")}>{a}</button>
            ))}
          </div>
          <span data-chat-status className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] text-muted-foreground sm:inline-flex" title={chat.link}>
            <span className={cn("size-1.5 shrink-0 rounded-full", dot)} /><span>{label}</span>
          </span>
          <Button variant="ghost" size="xs" disabled={!chat.repo} className="h-7 shrink-0 whitespace-nowrap text-muted-foreground hover:text-foreground max-lg:h-8"
            onClick={() => setAsk({ title: "新建会话？", description: `清空 ${chat.repo} 的对话并新开会话。`, run: () => chat.reset() })}>
            <SquarePen className="size-3.5" /><span className="max-sm:sr-only">新建</span>
          </Button>
        </div>
      </div>

      <ScrollArea ref={view} className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-6 lg:px-6">
          {!chat.msgs.length && !chat.draft && !chat.waiting && (
            <div className="flex flex-col items-center gap-2.5 py-20 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-subtle"><MessagesSquare className="size-4.5 text-muted-foreground" /></div>
              <div className="text-[13.5px] font-medium">{chat.repo ? <>和 <span className="font-mono">{chat.repo}</span> 的编排者 1v1</> : "选一个项目开始对话"}</div>
              <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">只显示你和它的对话；worker 的证据在后台送达编排者，不出现在这里。</p>
            </div>
          )}
          {chat.msgs.map((m, i) => m.role === "human"
            ? <div key={m.ts + i} className="flex min-w-0 justify-end"><div className="max-w-[82%] min-w-0 rounded-2xl rounded-br-sm bg-muted px-3.5 py-2 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.text}</div></div>
            : <Assistant key={m.ts + i}><Markdown text={m.text} /></Assistant>)}
          {chat.draft ? <Assistant><Markdown text={chat.draft} className="md-stream" /></Assistant> : chat.waiting ? (
            <Assistant>
              <div className="flex h-6 items-center gap-2 text-[13px] text-muted-foreground">
                <span className="font-mono text-xs">{chat.agent}</span> 思考中
                <span className="inline-flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="size-1 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: i * 150 + "ms" }} />)}</span>
              </div>
            </Assistant>
          ) : null}
          {chat.note && <div className="mx-auto rounded-full border border-border bg-subtle px-3 py-1 text-xs text-muted-foreground">{chat.note}</div>}
        </div>
      </ScrollArea>

      <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6 lg:pb-4"><Composer disabled={!chat.repo} onSend={chat.send} quote={quote} onQuoted={onQuoted} /></div>

      <Dialog open={Boolean(ask)} onOpenChange={(o) => !o && setAsk(null)}>
        {ask && (
          <DialogContent title={ask.title} description={ask.description}>
            <div className="flex justify-end gap-2">
              <DialogClose asChild><Button variant="outline" size="sm">取消</Button></DialogClose>
              <Button size="sm" onClick={() => { ask.run(); setAsk(null); }}>确认</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
