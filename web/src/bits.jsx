import { For, Show, createSignal, omit, untrack } from "solid-js";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { ChevronDown, ChevronUp, CornerDownLeft, SquareTerminal } from "./icons.jsx";
import { Button, Input, cn } from "./ui.jsx";

const TERM_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const displayLen = (s) => [...String(s ?? "")].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2ff ? 2 : 1), 0);

// Markdown → HTML with micromark + GFM: safe by default (raw HTML is escaped, javascript:/data: links are dropped),
// every link opens in a new tab. Cached per text, so a re-poll that keeps a message never re-parses it.
const MD_CACHE = new Map();
export const renderMarkdown = (text) => {
  const src = String(text ?? "");
  let html = MD_CACHE.get(src);
  if (html == null) {
    html = micromark(src, { extensions: [gfm()], htmlExtensions: [gfmHtml()] }).replace(/<a href=/g, '<a target="_blank" rel="noopener noreferrer" href=');
    if (MD_CACHE.size > 400) MD_CACHE.delete(MD_CACHE.keys().next().value);
    MD_CACHE.set(src, html);
  }
  return html;
};
export const Markdown = (props) => <div class={cn("md", props.class)} innerHTML={renderMarkdown(props.text)} />;
export const Mono = (props) => {
  const rest = omit(props, "class");
  return <span class={cn("font-mono text-[11px] tabular-nums text-dim", props.class)} {...rest} />;
};
export const Count = (props) => (
  <Show when={props.n}>
    <span class={cn("inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 font-mono text-[10px] leading-none font-medium tabular-nums",
      props.alert ? "bg-rose-500/12 text-rose-600 dark:text-rose-400" : "bg-foreground/[0.06] text-muted-foreground")}>{props.n}</span>
  </Show>
);

// Herdr's dim @terminal text: no frame, a soft fill only on hover.
const TERM_CLS = "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 font-mono text-[11px] leading-none text-dim";
export const TermBadge = (props) => (
  <Show when={TERM_RE.test(props.id ?? "")} fallback={<span class={TERM_CLS}>{props.prefix ?? ""}{props.id}</span>}>
    <button type="button" title="Peek terminal" onClick={() => props.onPeek(props.id)} class={cn(TERM_CLS, "cursor-pointer transition-colors hover:bg-muted hover:text-foreground max-lg:h-8")}>
      <SquareTerminal class="size-3 shrink-0" />{props.prefix ?? ""}{props.id}
    </button>
  </Show>
);

export function DecisionOptions(props) {
  const twoCol = () => props.choices?.length === 2 && props.choices.every((c) => displayLen(c.label) <= 16);
  return (
    <Show when={props.choices?.length}>
      <div data-decision-options class={cn("grid min-w-0 gap-2", twoCol() ? "grid-cols-2" : "grid-cols-1")}>
        <For each={props.choices}>{(c) => (
          <button type="button" data-decision-option data-recommended={c.recommended ? "true" : undefined} disabled={props.disabled} onClick={() => props.onPick(c.label)}
            class={cn(
              "group flex h-auto min-h-10 w-full min-w-0 cursor-pointer items-start justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-[13px] leading-snug font-medium whitespace-normal transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50",
              c.recommended
                ? "bg-accent/[0.07] text-foreground hover:bg-accent/[0.12] dark:bg-accent/[0.12] dark:hover:bg-accent/[0.18]"
                : "bg-muted text-foreground/90 hover:bg-hover",
            )}>
            <span class="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{c.label}</span>
            {c.recommended && <span class="mt-px inline-flex h-[18px] shrink-0 items-center whitespace-nowrap rounded-full bg-background px-2 text-[10.5px] leading-none font-medium text-accent">Recommended</span>}
          </button>
        )}</For>
      </div>
    </Show>
  );
}

// Show more / Show less for a folded body (one shape everywhere).
export const ExpandToggle = (props) => (
  <button type="button" onClick={() => props.onToggle()} class="inline-flex w-fit shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground max-lg:min-h-9">
    <Show when={props.open} fallback={<><ChevronDown class="size-3.5 shrink-0" />Show more{props.bytes ? " · " + props.bytes + "B" : ""}</>}><ChevronUp class="size-3.5 shrink-0" />Show less</Show>
  </button>
);

export function Body(props) {
  const full = () => props.act.bodies[props.e.id];
  const folded = () => Boolean(props.e.body_ref) || /…$/.test(props.shown ?? "");
  const text = () => full() ?? props.shown;
  return (
    <div class="flex min-w-0 flex-col gap-1.5">
      <Show when={text()}>
        <Show when={props.markdown !== false || full() != null} fallback={<p class="min-w-0 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap">{text()}</p>}>
          <Markdown text={text()} />
        </Show>
      </Show>
      <Show when={folded() || full() != null}>
        <ExpandToggle open={full() != null} bytes={props.e.body_ref?.bytes} onToggle={() => props.act.expand(props.e.id)} />
      </Show>
    </div>
  );
}

// A reply capsule whose draft survives a re-render (act.drafts keeps it per thread). Optimistic: the text clears on
// submit and comes back only if the send fails.
export function ReplyBox(props) {
  const [text, setText] = createSignal(untrack(() => props.act.drafts[props.thread] ?? ""));
  const change = (v) => { setText(v); props.act.drafts[props.thread] = v; };
  // The draft in act.drafts stays until the send succeeds, so a card that leaves optimistically and comes back
  // (a failed answer) still holds what was typed.
  const submit = async (ev) => {
    ev.preventDefault();
    const t = text();
    if (!t.trim()) return;
    setText("");
    const ok = await (props.onSend ? props.onSend(t) : props.act.send(props.thread, t));
    if (ok) { if (props.act.drafts[props.thread] === t) delete props.act.drafts[props.thread]; }
    else setText(t);
  };
  return (
    // Herdr's reply capsule: one borderless grey pill, the input and Send inside it.
    <form class="flex min-h-10 min-w-0 items-center gap-1.5 rounded-2xl bg-muted py-1 pr-1 pl-1 transition-colors focus-within:bg-hover/70 max-lg:min-h-11" onSubmit={submit}>
      <Input name="text" value={text()} onInput={(ev) => change(ev.currentTarget.value)} placeholder={props.placeholder ?? "Custom reply · Enter to send"} enterkeyhint="send" aria-label={"Reply to " + props.thread} class="h-8 min-w-0 flex-1 bg-transparent px-2.5 hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-0 max-lg:h-9" />
      <Button type="submit" size="sm" disabled={props.act.busy || !text().trim()} class="h-8 shrink-0 rounded-xl px-3 text-xs whitespace-nowrap disabled:bg-background disabled:text-dim disabled:opacity-100 max-lg:h-9"><CornerDownLeft class="size-3.5" />Send</Button>
    </form>
  );
}

export const Empty = (props) => (
  <div class="flex min-w-0 flex-col items-center gap-2 px-5 py-14 text-center">
    <Show when={props.icon}>{(Icon) => <div class="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">{Icon()({ class: "size-4 text-dim" })}</div>}</Show>
    <div class="text-[13.5px] font-medium">{props.title}</div>
    <Show when={props.hint}><p class="max-w-xs text-xs leading-relaxed text-muted-foreground">{props.hint}</p></Show>
  </div>
);

const STATUS = { blocked: "bg-rose-500", working: "bg-emerald-500", done: "bg-sky-500", busy: "bg-sky-500", ok: "bg-emerald-500", idle: "bg-neutral-300 dark:bg-neutral-600" };
export const Dot = (props) => (
  <span class={cn("relative inline-flex size-2 shrink-0 rounded-full", STATUS[props.led], props.class)}>
    <Show when={props.led === "working" || props.led === "busy"}><span class={cn("absolute inset-0 animate-ping rounded-full opacity-55", STATUS[props.led])} /></Show>
  </span>
);
