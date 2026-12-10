import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronDown, ChevronUp, CornerDownLeft, SquareTerminal } from "lucide-react";
import { Button, Input, cn } from "./ui.jsx";

const TERM_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const mdComponents = { a: ({ node, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" /> };
const displayLen = (s) => [...String(s ?? "")].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2ff ? 2 : 1), 0);

export const Markdown = ({ text, className }) => (
  <div className={cn("md", className)}><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{String(text ?? "")}</ReactMarkdown></div>
);
export const Mono = ({ className, ...p }) => <span className={cn("font-mono text-[11px] tabular-nums text-dim", className)} {...p} />;
export const Count = ({ n, alert }) => !n ? null : (
  <span className={cn("inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 font-mono text-[10px] leading-none font-medium tabular-nums",
    alert ? "bg-rose-500/12 text-rose-600 dark:text-rose-400" : "bg-foreground/[0.06] text-muted-foreground")}>{n}</span>
);

export function TermBadge({ id, onPeek, prefix = "" }) {
  // Herdr's dim @terminal text: no frame, a soft fill only on hover.
  const cls = "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 font-mono text-[11px] leading-none text-dim";
  if (!TERM_RE.test(id ?? "")) return <span className={cls}>{prefix}{id}</span>;
  return (
    <button type="button" title="Peek terminal" onClick={() => onPeek(id)} className={cn(cls, "cursor-pointer transition-colors hover:bg-muted hover:text-foreground max-lg:h-8")}>
      <SquareTerminal className="size-3 shrink-0" />{prefix}{id}
    </button>
  );
}

export function DecisionOptions({ choices, disabled, onPick }) {
  if (!choices?.length) return null;
  const twoCol = choices.length === 2 && choices.every((c) => displayLen(c.label) <= 16);
  return (
    <div data-decision-options className={cn("grid min-w-0 gap-2", twoCol ? "grid-cols-2" : "grid-cols-1")}>
      {choices.map((c) => (
        <button key={c.label} type="button" data-decision-option data-recommended={c.recommended ? "true" : undefined} disabled={disabled} onClick={() => onPick(c.label)}
          className={cn(
            "group flex h-auto min-h-10 w-full min-w-0 cursor-pointer items-start justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-[13px] leading-snug font-medium whitespace-normal transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50",
            c.recommended
              ? "bg-accent/[0.07] text-foreground hover:bg-accent/[0.12] dark:bg-accent/[0.12] dark:hover:bg-accent/[0.18]"
              : "bg-muted text-foreground/90 hover:bg-hover",
          )}>
          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{c.label}</span>
          {c.recommended && <span className="mt-px inline-flex h-[18px] shrink-0 items-center whitespace-nowrap rounded-full bg-background px-2 text-[10.5px] leading-none font-medium text-accent">Recommended</span>}
        </button>
      ))}
    </div>
  );
}

export function Body({ e, shown, act, markdown = true }) {
  const full = act.bodies[e.id], folded = Boolean(e.body_ref) || /…$/.test(shown ?? ""), text = full ?? shown;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {text ? (markdown || full != null ? <Markdown text={text} /> : <p className="min-w-0 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap">{text}</p>) : null}
      {(folded || full != null) && (
        <button type="button" onClick={() => act.expand(e.id)} className="inline-flex w-fit shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground max-lg:min-h-9">
          {full != null ? <><ChevronUp className="size-3.5 shrink-0" />Show less</> : <><ChevronDown className="size-3.5 shrink-0" />Show more{e.body_ref ? " · " + e.body_ref.bytes + "B" : ""}</>}
        </button>
      )}
    </div>
  );
}

export function ReplyBox({ thread, act, placeholder = "Custom reply · Enter to send", autoFocus, onSent }) {
  const [text, setText] = useState(act.drafts[thread] ?? "");
  const change = (v) => { setText(v); act.drafts[thread] = v; };
  return (
    // Herdr's reply capsule: one borderless grey pill, the input and Send inside it.
    <form className="flex min-h-10 min-w-0 items-center gap-1.5 rounded-2xl bg-muted py-1 pr-1 pl-1 transition-colors focus-within:bg-hover/70 max-lg:min-h-11" onSubmit={async (ev) => { ev.preventDefault(); if (await act.send(thread, text)) { change(""); onSent?.(); } }}>
      <Input name="text" value={text} onChange={(ev) => change(ev.target.value)} placeholder={placeholder} enterKeyHint="send" autoFocus={autoFocus} aria-label={"Reply to " + thread} className="h-8 min-w-0 flex-1 bg-transparent px-2.5 hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-0 max-lg:h-9" />
      <Button type="submit" size="sm" disabled={act.busy || !text.trim()} className="h-8 shrink-0 rounded-xl px-3 text-xs whitespace-nowrap disabled:bg-background disabled:text-dim disabled:opacity-100 max-lg:h-9"><CornerDownLeft className="size-3.5" />Send</Button>
    </form>
  );
}

export const Empty = ({ icon: Icon, title, hint }) => (
  <div className="flex min-w-0 flex-col items-center gap-2 px-5 py-14 text-center">
    {Icon && <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted"><Icon className="size-4 text-dim" /></div>}
    <div className="text-[13.5px] font-medium">{title}</div>
    {hint && <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{hint}</p>}
  </div>
);

const STATUS = { blocked: "bg-rose-500", working: "bg-emerald-500", done: "bg-sky-500", busy: "bg-sky-500", ok: "bg-emerald-500", idle: "bg-neutral-300 dark:bg-neutral-600" };
export const Dot = ({ led, className }) => (
  <span className={cn("relative inline-flex size-2 shrink-0 rounded-full", STATUS[led], className)}>
    {(led === "working" || led === "busy") && <span className={cn("absolute inset-0 animate-ping rounded-full opacity-55", STATUS[led])} />}
  </span>
);
