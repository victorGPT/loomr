import { For, Show, createEffect, createMemo, createSignal, omit } from "solid-js";
import { AlarmClock, ArrowUpRight, ChevronDown, ChevronUp, Copy, GitCommitHorizontal, Inbox, Link2, ListTree, Quote, RotateCcw, RotateCw, SquareTerminal, X } from "./icons.jsx";
import { pendingOf, deliverableGroups, GROUP_ROWS, sliceGroup, SNOOZE_1D_MS, SNOOZE_3D_MS, cardStatus, isCompactGroup, compactRow, rowTerminal, verifiedMark, eventBodyText, evidenceUrl, historySlice, HISTORY_PAGE, HISTORY_STEP, postByline, summaryOf, SUMMARY_CHARS, plain, ACTION, choicesOf, age, clip, hrefOf } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, buttonVariants, ScrollArea, Sheet, Skeleton, cn } from "./ui.jsx";
import { Body, DecisionOptions, Empty, ExpandToggle, Markdown, Mono, ReplyBox, TermBadge } from "./bits.jsx";
import { createTerminal } from "./data.js";

const BLOCKED = { awaiting_approval: ["warning", "Approval"], needs_input: ["info", "Needs input"] };
const TASK_TONE = { blocked: "destructive", working: "success", done: "info", idle: "secondary" };
const KIND_TONE = { blocked: "text-rose-600 dark:text-rose-400 font-medium", evidence: "text-emerald-700 dark:text-emerald-400 font-medium", decision: "text-violet-700 dark:text-violet-400 font-medium" };
const GROUP_STEP = 25;
const ROW_DOT = { blocked: "bg-rose-500", working: "bg-emerald-500", done: "bg-sky-500", idle: "bg-dim/60" };
// A worker stuck on a terminal prompt (permission, trust): loud soft red, never the calm green Live.
const TERM_ALERT = "bg-rose-500/12 font-semibold text-rose-600 dark:bg-rose-400/15 dark:text-rose-400";

// A quiet footer action: ghost, small, never a hard border (matches Herdr's dim text actions).
const ACTION_BTN = "inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs text-dim transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 max-lg:h-8";
// Flockbook lists: white paper, a #efefef hairline between items, nothing boxed.
const HAIR_LIST = "flex min-w-0 flex-col divide-y divide-border";
const Act = (props) => {
  const rest = omit(props, "icon", "children", "class");
  return <button type="button" class={cn(ACTION_BTN, props.class)} {...rest}>{props.icon({ class: "size-3.5 shrink-0" })}<span>{props.children}</span></button>;
};
const isSnoozed = (map, t, now) => (map[t.thread] ?? 0) > now;
// What the Inbox shows: blocked threads, minus the snoozed ones and the ones just answered (optimistic, until the feed agrees).
export const livePending = (threads, snoozed, now, answered) => pendingOf(threads).filter((t) => !isSnoozed(snoozed, t, now) && !answered?.has(t.thread));

export function Pending(props) {
  const shown = createMemo(() => livePending(props.threads, props.act.snoozed, Date.now(), props.act.answered));
  const parked = () => pendingOf(props.threads).filter((t) => isSnoozed(props.act.snoozed, t, Date.now())).length;
  return (
    <Show when={shown().length} fallback={
      <div class="flex min-w-0 flex-col items-center gap-2.5">
        <Empty icon={Inbox} title="No pending decisions" hint={props.away ? props.away + " pending in other projects · switch to All" : "Workers show up here when they need you."} />
        <Show when={parked() > 0}><button type="button" data-goto-snoozed onClick={() => props.act.showSnoozed()} class={ACTION_BTN}>{parked()} snoozed · View</button></Show>
      </div>
    }>
      <div class={HAIR_LIST}>
        <For each={shown()} keyed={(t) => t.thread}>{(t) => <PendingCard t={t()} events={props.events[t().thread] ?? []} act={props.act} />}</For>
      </div>
    </Show>
  );
}

function PendingCard(props) {
  const ask = () => props.events.findLast((e) => e.kind === "blocked");
  const tone = () => BLOCKED[props.t.blocked_kind] ?? BLOCKED.needs_input;
  const answer = (text) => props.act.answer(props.t.thread, text);
  return (
    <article data-pending-card={props.t.thread} class="flex min-w-0 flex-col gap-3 px-2.5 pt-4 pb-3 first:pt-2 animate-in fade-in-0 duration-200">
      <div class="flex min-w-0 flex-col gap-1.5">
        <div class="flex min-w-0 items-start gap-2">
          <h3 class="min-w-0 flex-1 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">{props.t.title ?? "(no intent)"}</h3>
          <Badge variant={tone()[0]} class="mt-px">{tone()[1]}</Badge>
        </div>
        <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dim">
          <Mono class="min-w-0 truncate">{props.t.thread}</Mono>
          <span class="text-dim/60">·</span>
          <Mono class="shrink-0">#{props.t.repo}</Mono>
          <Show when={props.t.terminal}><TermBadge id={props.t.terminal} prefix="@" onPeek={props.act.peek} /></Show>
          <Mono class="ml-auto shrink-0 whitespace-nowrap">{age(props.t.updated, props.act.now)}</Mono>
        </div>
      </div>
      <div data-pending-body class="min-w-0 text-foreground/90">
        <Show when={ask()} fallback={<Markdown text={props.t.blocked_reason ?? ""} />}>{(a) => <Body e={a()} shown={a().body ?? ""} act={props.act} />}</Show>
      </div>
      <DecisionOptions choices={choicesOf(props.t)} disabled={props.act.busy} onPick={answer} />
      <div data-pending-reply class="min-w-0"><ReplyBox thread={props.t.thread} act={props.act} onSend={answer} /></div>
      <div data-pending-actions class="-mx-2 -mt-1 flex min-w-0 items-center gap-1">
        <Act icon={Quote} data-cite={props.t.thread} title="Quote into the ORCH composer" onClick={() => props.act.cite(props.t)}>Quote</Act>
        <div class="ml-auto flex shrink-0 items-center gap-0.5">
          <Act icon={AlarmClock} data-snooze="1d" title="Snooze 1 day: hidden from Inbox, back when it expires" onClick={() => props.act.snooze(props.t, SNOOZE_1D_MS, "1d")}>1d</Act>
          <Act icon={AlarmClock} data-snooze="3d" title="Snooze 3 days: hidden from Inbox, back when it expires" onClick={() => props.act.snooze(props.t, SNOOZE_3D_MS, "3d")}>3d</Act>
        </div>
      </div>
    </article>
  );
}

// tools=false (Threads cards): the link itself opens; no Copy / Open buttons beside it.
function Pin(props) {
  const href = () => hrefOf(props.a.url);
  return (
    <div data-pin class="flex w-full min-w-0 items-center gap-2 rounded-lg bg-muted py-1.5 pr-1.5 pl-2.5 transition-colors hover:bg-hover">
      <Link2 class="size-3.5 shrink-0 text-dim" />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
        <Show when={props.a.label}><span class="truncate text-xs font-medium text-foreground" title={props.a.label}>{props.a.label}</span></Show>
        <Show when={href()} fallback={<span title={props.a.url} class="truncate font-mono text-[11px] text-dim">{props.a.url}</span>}>
          <a href={href()} target="_blank" rel="noopener noreferrer" title={props.a.url} class="truncate font-mono text-[11px] text-dim hover:text-foreground hover:underline">{props.a.url}</a>
        </Show>
      </div>
      <Show when={props.tools !== false}>
        <div class="flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="icon-xs" title="Copy" aria-label="Copy link" onClick={() => props.act.copy(props.a.url)}><Copy /></Button>
          <Show when={href()}><a href={href()} target="_blank" rel="noopener noreferrer" title="Open" aria-label="Open link" class={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }))}><ArrowUpRight /></a></Show>
        </div>
      </Show>
    </div>
  );
}

export function Evidence(props) {
  const url = () => evidenceUrl(props.ev);
  return (
    // No frame: a dim command line, the summary, then the link as a soft #f4f4f4 capsule.
    <div data-evidence class="flex min-w-0 flex-col gap-1.5">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-dim">
        <Show when={props.ev.cmd}><span class="min-w-0 flex-1 break-all"><span class="select-none">$ </span>{props.ev.cmd}</span></Show>
        <span class="ml-auto flex shrink-0 items-center gap-1.5">
          <Show when={props.ev.exit != null}><Badge variant={props.ev.exit === 0 ? "success" : "destructive"} class="font-mono">exit {props.ev.exit}</Badge></Show>
          <Show when={props.ev.head}><Badge class="font-mono"><GitCommitHorizontal />{props.ev.head.slice(0, 7)}</Badge></Show>
        </span>
      </div>
      <Show when={props.ev.summary}><span class="min-w-0 text-[12.5px] text-muted-foreground break-words [overflow-wrap:anywhere]">{plain(props.ev.summary)}</span></Show>
      <Show when={url()}><Pin a={{ url: url() }} act={props.act} tools={props.tools} /></Show>
    </div>
  );
}

const SEARCH_ORDER = [["needsYou", "Inbox"], ["inProgress", "Active"], ["recent", "Recent"], ["stalled", "Stalled"], ["snoozed", "Snoozed"], ["archived", "Older"], ["queued", "Queued"]];
const FOLDED = [["recent", "Recent"], ["stalled", "Stalled"], ["snoozed", "Snoozed"], ["archived", "Older"], ["queued", "Queued"]];

// The Threads tab: Herdr's deliverableGroups projection. Only Active opens; Recent and the rest fold to a header row; 5 rows per group until Show more.
export function Deliverables(props) {
  const groups = createMemo(() => deliverableGroups(props.threads, props.events, { now: props.act.now, snoozed: props.act.snoozed, query: props.q }));
  const [limits, setLimits] = createSignal({});
  createEffect(() => [props.repo, props.q], () => { setLimits({}); }, { defer: true });
  const searching = () => Boolean(props.q?.trim());
  const folded = () => FOLDED.reduce((n, [k]) => n + groups()[k].length, 0);
  const section = (key, title, fold = false) => (
    <Group key={key} title={title} folded={fold} items={groups()[key]} searching={searching()} limit={limits()[key] ?? GROUP_ROWS}
      more={() => setLimits((m) => ({ ...m, [key]: (m[key] ?? GROUP_ROWS) + GROUP_STEP }))}
      less={() => setLimits((m) => { const n = { ...m }; delete n[key]; return n; })}
      events={props.events} repo={props.repo} act={props.act} />
  );
  return (
    <Show when={!searching()} fallback={
      <Show when={groups().total} fallback={<Empty icon={ListTree} title="No matching threads" hint="Try another word, or clear the search." />}>
        {SEARCH_ORDER.map(([k, title]) => section(k, title))}
      </Show>
    }>
      <Show when={groups().inProgress.length || folded()} fallback={<Empty icon={ListTree} title="No threads yet" />}>
        {section("inProgress", "Active")}
        <Show when={!groups().inProgress.length}><p class="py-2 text-center text-xs text-dim">{groups().recent.length ? "Nothing active" : "Nothing active or done in the last 48h"}</p></Show>
        {FOLDED.map(([k, title]) => section(k, title, true))}
      </Show>
    </Show>
  );
}

function Group(props) {
  const isOpen = () => props.searching || !props.folded || props.act.groups.has(props.key);
  const slice = createMemo(() => (isOpen() ? sliceGroup(props.items, props.limit) : { shown: [], rest: 0 }));
  const expandedMore = () => props.limit > GROUP_ROWS && props.items.length > GROUP_ROWS;
  return (
    <Show when={props.items.length}>
      <section data-deliverable-group={props.key} class="flex min-w-0 flex-col gap-1">
        <Show when={props.folded && !props.searching} fallback={
          <div class="flex h-7 min-w-0 items-center gap-1.5 px-2.5 text-xs text-dim">
            <span class="font-medium text-muted-foreground">{props.title}</span>
            <Mono>{props.items.length}</Mono>
          </div>
        }>
          <Button variant="ghost" size="sm" data-group-toggle={props.key} aria-expanded={isOpen() ? "true" : "false"} onClick={() => props.act.toggleGroup(props.key)}
            class={cn("h-8 w-full justify-between rounded-lg px-2.5 text-xs font-normal hover:text-foreground", isOpen() ? "text-muted-foreground" : "text-dim")}>
            <span>{props.title} ({props.items.length})</span>
            <Show when={isOpen()} fallback={<ChevronDown class="size-3.5" />}><ChevronUp class="size-3.5" /></Show>
          </Button>
        </Show>
        <Show when={isOpen()}>
          {/* Full cards sit on white paper split by hairlines; one-line rows need no rule at all. */}
          <div data-stream-list={props.key} class="flex min-w-0 flex-col gap-px">
            <For each={slice().shown} keyed={(c) => c.thread.thread}>{(c) => (
              <TaskCard c={c()} group={props.key} events={props.events[c().thread.thread] ?? []} showRepo={!props.repo} act={props.act} />
            )}</For>
          </div>
          <Show when={slice().rest > 0}>
            <Button variant="ghost" size="sm" data-group-more={props.key} onClick={() => props.more()} class="mt-1 h-8 w-full justify-center rounded-xl bg-muted text-xs text-dim hover:bg-hover hover:text-foreground">Show more</Button>
          </Show>
          <Show when={slice().rest === 0 && expandedMore()}>
            <Button variant="ghost" size="xs" onClick={() => props.less()} class="w-full justify-center rounded-xl text-xs text-dim">Show less</Button>
          </Show>
        </Show>
      </section>
    </Show>
  );
}

// Every Threads group but Active: one line (title, status dot, time) until clicked; a click opens the full card in place.
function CompactRow(props) {
  const r = () => compactRow(props.c, props.group, Date.now());
  return (
    <article data-stream-card={props.c.thread.thread} data-compact="row" class="min-w-0">
      <button type="button" data-compact-row={props.c.thread.thread} aria-expanded="false" onClick={() => props.act.unfold(props.c.thread.thread)} title={r().title}
        class="flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left transition-colors hover:bg-muted max-lg:h-10">
        <span class="min-w-0 flex-1 truncate text-[13px] text-foreground/90">{r().title}</span>
        <Show when={r().mark} fallback={<span data-task-status={r().label} title={r().label} class={cn("size-1.5 shrink-0 rounded-full", r().label === "Stalled" ? "bg-amber-500" : ROW_DOT[r().tone])} />}>
          <span data-task-status={r().label} data-verified-mark title={r().label} class="shrink-0 text-[11.5px] leading-none text-emerald-600 dark:text-emerald-400">{r().mark}</span>
        </Show>
        <Mono data-row-time class="shrink-0 whitespace-nowrap">{r().time}</Mono>
      </button>
    </article>
  );
}

const Byline = (props) => (
  <>
    <span class="font-medium text-foreground/80">{postByline(props.e)}</span>
    <span class={cn("text-muted-foreground/45", props.inline && "mx-1")}>·</span>
    <span class={cn(KIND_TONE[props.e.kind])}>{ACTION[props.e.kind] ?? props.e.kind}</span>
  </>
);
const MatchTag = (props) => <span class={cn("inline-flex items-center rounded bg-accent/12 px-1.5 py-px text-[10.5px] font-medium text-accent", props.class)}>Match · {age(props.e.ts, props.act.now)}</span>;

function TaskCard(props) {
  const grp = () => props.group ?? props.c.group ?? null, compact = () => isCompactGroup(grp());
  return (
    <Show when={!compact() || props.act.unfolded.has(props.c.thread.thread)} fallback={<CompactRow c={props.c} group={grp()} act={props.act} />}>
      <FullCard c={props.c} grp={grp()} compact={compact()} events={props.events} showRepo={props.showRepo} act={props.act} />
    </Show>
  );
}

function FullCard(props) {
  const [histLimit, setHistLimit] = createSignal(HISTORY_PAGE);
  const t = () => props.c.thread, e = () => props.c.event;
  const open = () => props.act.open.has(t().thread);
  // A verified or retired row's @terminal is dead: it shows a ✓ instead.
  const tag = createMemo(() => { const t = props.c.thread, e = props.c.event, term = rowTerminal(t, e); return { term, mark: term ? null : verifiedMark(t) }; });
  const term = () => tag().term, mark = () => tag().mark;
  const parked = () => props.grp === "snoozed" && Boolean(props.c.snoozedUntil);
  const st = () => cardStatus(props.c, props.grp, Date.now());
  const stVariant = () => (st().label === "Stalled" ? "warning" : TASK_TONE[st().tone]);
  const rawBody = () => (props.grp === "stalled" && !props.c.matched
    ? [`Goal: ${props.c.goalText || t().title || t().thread}`, props.c.progressText ? `Last: ${props.c.progressText}` : null].filter(Boolean).join(" · ")
    : (e() ? eventBodyText(e()) : (t().blocked_reason ? plain(t().blocked_reason) : "")));
  const sum = () => (rawBody() ? summaryOf(rawBody(), SUMMARY_CHARS) : { text: "", full: "", clipped: false });
  const full = () => (e() ? props.act.bodies[e().id] : undefined);
  const canExpandBody = () => Boolean(e() && (e().body_ref || sum().clipped || full() != null));
  const hist = () => (open() ? historySlice(props.events, histLimit()) : null);
  const needs = () => (t().needs.length ? "needs " + t().needs.map((n) => n + (t().needs_open.includes(n) ? "✗" : "✓")).join(",") : "");
  const toggleHistory = () => { if (open()) setHistLimit(HISTORY_PAGE); props.act.toggle(t().thread); };
  const extraArtifacts = () => { const ev = e()?.evidence ? evidenceUrl(e().evidence) : null; return (props.c.artifacts ?? []).filter((a) => a?.url && a.url !== ev).slice(0, 2); };
  const head = () => (
    <>
      <Show when={props.compact} fallback={<h3 class="min-w-0 flex-1 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">{t().title ?? t().thread}</h3>}>
        <span class="min-w-0 flex-1 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">{t().title ?? t().thread}</span>
      </Show>
      <span class="mt-0.5 flex shrink-0 items-center gap-1.5">
        <Show when={st().terminal} fallback={<Badge variant={stVariant()} data-task-status={st().label} class="h-5 px-2 text-[11px]">{st().label}</Badge>}>
          <Badge variant="destructive" data-task-status={st().label} data-terminal-blocked={t().terminal ?? ""} title={"Terminal blocked: @" + (t().terminal ?? "?") + " waits on a prompt"} class={cn("h-5 px-2 text-[11px]", TERM_ALERT)}><span class="size-1.5 shrink-0 animate-pulse rounded-full bg-rose-500" />{st().label}</Badge>
        </Show>
        <Mono class="shrink-0 whitespace-nowrap">{age(t().updated, props.act.now)}</Mono>
      </span>
    </>
  );

  return (
    <article data-stream-card={t().thread} data-compact={props.compact ? "open" : undefined} class="flex min-w-0 flex-col gap-2.5 border-b border-border px-2.5 py-4 last:border-b-0">
      <Show when={props.compact} fallback={<div class="flex min-w-0 items-start gap-2">{head()}</div>}>
        <button type="button" data-compact-row={t().thread} aria-expanded="true" onClick={() => props.act.unfold(t().thread)} class="flex w-full min-w-0 cursor-pointer items-start gap-2 text-left">{head()}</button>
      </Show>

      <Show when={e() || rawBody()}>
        <div class="flex min-w-0 flex-col gap-1.5">
          <Show when={full() != null} fallback={
            <p data-stream-latest class="min-w-0 text-[13px] leading-relaxed text-muted-foreground break-words [overflow-wrap:anywhere]">
              <Show when={props.c.matchedHistory}><MatchTag e={e()} act={props.act} class="mr-1.5 align-middle" /></Show>
              <Show when={e()}><Byline e={e()} inline /></Show>
              <Show when={sum().text}><Show when={e()}><span class="mx-1 text-dim/60">·</span></Show><span>{sum().text}</span></Show>
            </p>
          }>
            <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <Show when={props.c.matchedHistory}><MatchTag e={e()} act={props.act} /></Show>
              <Byline e={e()} />
            </div>
            <Markdown text={full()} />
          </Show>
          <Show when={canExpandBody()}><ExpandToggle open={full() != null} bytes={e().body_ref?.bytes} onToggle={() => props.act.expand(e().id)} /></Show>
        </div>
      </Show>

      <Show when={e()?.evidence}><Evidence ev={e().evidence} act={props.act} tools={false} /></Show>
      <Show when={extraArtifacts().length}><div class="flex min-w-0 flex-col gap-1.5"><For each={extraArtifacts()}>{(a) => <Pin a={a} act={props.act} tools={false} />}</For></div></Show>

      <div class="-mx-1.5 flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 text-xs text-dim">
        <Show when={term()}><TermBadge id={term()} prefix="@" onPeek={props.act.peek} /></Show>
        <Show when={mark()}><span data-verified-mark title="Verified" class="inline-flex h-6 shrink-0 items-center px-1.5 text-[11.5px] text-emerald-600 dark:text-emerald-400">{mark()}</span></Show>
        <Show when={props.c.count > 0}>
          <button type="button" data-history-toggle={t().thread} onClick={toggleHistory}
            class={cn("inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1.5 text-xs transition-colors hover:bg-muted hover:text-foreground max-lg:h-8", open() ? "font-medium text-foreground" : "text-dim")}>
            <ListTree class="size-3.5 shrink-0" />
            <span>{open() ? "Hide · " + props.c.count + " events" : props.c.count + " events"}</span>
          </button>
        </Show>
        <Show when={props.showRepo}><Mono class="max-w-[35%] truncate px-1 text-[11px]">{t().repo}</Mono></Show>
        <div class="ml-auto flex shrink-0 items-center gap-0.5">
          <Act icon={Quote} data-cite={t().thread} title="Quote into the ORCH composer" onClick={() => props.act.cite(t())}>Quote</Act>
          <Show when={parked()}><Act icon={RotateCcw} data-unsnooze={t().thread} title="Back to Inbox now" onClick={() => props.act.unsnooze(t())} class="text-foreground">Unsnooze</Act></Show>
        </div>
      </div>

      <Show when={hist()}>{(h) => (
        <div data-history-panel={t().thread} class="flex min-w-0 flex-col gap-3 rounded-xl bg-subtle p-3.5">
          <Mono class="truncate">{[t().status, needs()].filter(Boolean).join(" · ")}</Mono>
          <ul data-history-list={t().thread} class="relative flex min-w-0 flex-col gap-3 border-l border-border pl-4">
            <For each={h().items} keyed={(ev) => ev.id}>{(ev) => (
              <li data-history-item={ev().id} class="relative flex min-w-0 flex-col gap-1">
                <span class="absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-subtle bg-muted-foreground/60" />
                <div class="flex min-w-0 items-center gap-1.5 text-xs">
                  <span class="min-w-0 truncate font-medium text-foreground/85">{postByline(ev())}</span>
                  <span class="text-muted-foreground/45">·</span>
                  <span class={cn("shrink-0 whitespace-nowrap text-muted-foreground", KIND_TONE[ev().kind])}>{ACTION[ev().kind] ?? ev().kind}</span>
                  <Mono class="ml-auto shrink-0 whitespace-nowrap">{age(ev().ts, props.act.now)}</Mono>
                </div>
                <Show when={eventBodyText(ev()) || ev().body_ref}><Body e={ev()} shown={clip(eventBodyText(ev()), 280)} act={props.act} /></Show>
                <Show when={ev().evidence}><Evidence ev={ev().evidence} act={props.act} tools={false} /></Show>
              </li>
            )}</For>
          </ul>
          <Show when={h().rest > 0}>
            <Button variant="ghost" size="xs" data-history-more={t().thread} onClick={() => setHistLimit((n) => n + HISTORY_STEP)}
              class="w-full justify-center rounded-lg bg-muted text-dim hover:bg-hover hover:text-foreground max-lg:h-9">Older ({h().rest} more)</Button>
          </Show>
        </div>
      )}</Show>
    </article>
  );
}

export function TerminalSheet(props) {
  const s = createTerminal(() => props.id);
  let pre;
  createEffect(() => s.text, () => { if (pre) pre.scrollTop = pre.scrollHeight; });
  return (
    <Sheet open={Boolean(props.id)} onClose={() => props.onClose()} title={"Terminal " + props.id}>
      <div class="flex h-12 shrink-0 items-center gap-2 px-4">
        <SquareTerminal class="size-4 shrink-0 text-muted-foreground" /><span class="whitespace-nowrap text-sm font-semibold">Terminal</span>
        <Badge class="font-mono">{props.id}</Badge><Mono class="hidden whitespace-nowrap sm:inline">hc read · read-only</Mono>
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <Button variant="outline" size="xs" onClick={() => s.read()} disabled={s.loading}><RotateCw class={cn(s.loading && "animate-spin")} />Refresh</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => props.onClose()}><X /></Button>
        </div>
      </div>
      <ScrollArea ref={(el) => (pre = el)} class="min-h-0 flex-1 bg-[#0c0e13]">
        <Show when={!(s.loading && !s.text)} fallback={<div class="flex flex-col gap-2 p-4"><For each={[80, 65, 90, 40, 70]}>{(w) => <Skeleton class="h-3 bg-zinc-800" style={{ width: w + "%" }} />}</For></div>}>
          <Show when={!s.error} fallback={<div class="p-4 font-mono text-xs text-rose-400">Read failed · {s.error}</div>}>
            <pre class="p-4 font-mono text-xs leading-[1.55] whitespace-pre text-zinc-200">{s.text}</pre>
          </Show>
        </Show>
      </ScrollArea>
    </Sheet>
  );
}
