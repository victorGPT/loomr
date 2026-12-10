import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, ArrowUpRight, ChevronDown, ChevronUp, Copy, GitCommitHorizontal, Inbox, Link2, ListTree, Quote, RotateCcw, RotateCw, SquareTerminal, X } from "lucide-react";
import { pendingOf, deliverableGroups, GROUP_ROWS, sliceGroup, SNOOZE_1D_MS, SNOOZE_3D_MS, cardStatus, isCompactGroup, compactRow, rowTerminal, verifiedMark, eventBodyText, evidenceUrl, historySlice, HISTORY_PAGE, HISTORY_STEP, postByline, summaryOf, SUMMARY_CHARS, plain, ACTION, choicesOf, age, clip, hrefOf } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, buttonVariants, ScrollArea, Sheet, SheetClose, SheetContent, Skeleton, cn } from "./ui.jsx";
import { Body, DecisionOptions, Empty, Markdown, Mono, ReplyBox, TermBadge } from "./bits.jsx";
import { useTerminal } from "./data.js";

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
const Act = ({ icon: Icon, children, className, ...p }) => (
  <button type="button" className={cn(ACTION_BTN, className)} {...p}><Icon className="size-3.5 shrink-0" /><span>{children}</span></button>
);
const isSnoozed = (map, t, now) => (map[t.thread] ?? 0) > now;
export const livePending = (threads, snoozed, now) => pendingOf(threads).filter((t) => !isSnoozed(snoozed, t, now));

export function Pending({ threads, events, act, away }) {
  const now = Date.now(), shown = livePending(threads, act.snoozed, now);
  const parked = pendingOf(threads).length - shown.length;
  if (!shown.length) return (
    <div className="flex min-w-0 flex-col items-center gap-2.5">
      <Empty icon={Inbox} title="No pending decisions" hint={away ? `${away} pending in other projects · switch to All` : "Workers show up here when they need you."} />
      {parked > 0 && <button type="button" data-goto-snoozed onClick={act.showSnoozed} className={ACTION_BTN}>{parked} snoozed · View</button>}
    </div>
  );
  return (
    <div className={HAIR_LIST}>
      {shown.map((t) => {
    const ask = (events[t.thread] ?? []).findLast((e) => e.kind === "blocked");
    const [tone, label] = BLOCKED[t.blocked_kind] ?? BLOCKED.needs_input;
    return (
      <article key={t.thread} data-pending-card={t.thread} className="flex min-w-0 flex-col gap-3 px-2.5 pt-4 pb-3 first:pt-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-start gap-2">
            <h3 className="min-w-0 flex-1 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">{t.title ?? "(no intent)"}</h3>
            <Badge variant={tone} className="mt-px">{label}</Badge>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-dim">
            <Mono className="min-w-0 truncate">{t.thread}</Mono>
            <span className="text-dim/60">·</span>
            <Mono className="shrink-0">#{t.repo}</Mono>
            {t.terminal && <TermBadge id={t.terminal} prefix="@" onPeek={act.peek} />}
            <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(t.updated, act.now)}</Mono>
          </div>
        </div>
        <div data-pending-body className="min-w-0 text-foreground/90">
          {ask ? <Body e={ask} shown={ask.body ?? ""} act={act} /> : <Markdown text={t.blocked_reason ?? ""} />}
        </div>
        <DecisionOptions choices={choicesOf(t)} disabled={act.busy} onPick={(text) => act.send(t.thread, text)} />
        <div data-pending-reply className="min-w-0"><ReplyBox thread={t.thread} act={act} /></div>
        <div data-pending-actions className="-mx-2 -mt-1 flex min-w-0 items-center gap-1">
          <Act icon={Quote} data-cite={t.thread} title="Quote into the ORCH · 1v1 composer" onClick={() => act.cite(t)}>Quote</Act>
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <Act icon={AlarmClock} data-snooze="1d" title="Snooze 1 day: hidden from Inbox, back when it expires" onClick={() => act.snooze(t, SNOOZE_1D_MS, "1d")}>1d</Act>
            <Act icon={AlarmClock} data-snooze="3d" title="Snooze 3 days: hidden from Inbox, back when it expires" onClick={() => act.snooze(t, SNOOZE_3D_MS, "3d")}>3d</Act>
          </div>
        </div>
      </article>
    );
      })}
    </div>
  );
}

// tools=false (Threads cards): the link itself opens; no Copy / Open buttons beside it.
function Pin({ a, act, tools = true }) {
  const href = hrefOf(a.url);
  return (
    <div data-pin className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-muted py-1.5 pr-1.5 pl-2.5 transition-colors hover:bg-hover">
      <Link2 className="size-3.5 shrink-0 text-dim" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
        {a.label && <span className="truncate text-xs font-medium text-foreground" title={a.label}>{a.label}</span>}
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" title={a.url} className="truncate font-mono text-[11px] text-dim hover:text-foreground hover:underline">{a.url}</a>
          : <span title={a.url} className="truncate font-mono text-[11px] text-dim">{a.url}</span>}
      </div>
      {tools && <div className="flex shrink-0 items-center gap-0.5">
        <Button variant="ghost" size="icon-xs" title="Copy" aria-label="Copy link" onClick={() => act.copy(a.url)}><Copy /></Button>
        {href && <a href={href} target="_blank" rel="noopener noreferrer" title="Open" aria-label="Open link" className={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }))}><ArrowUpRight /></a>}
      </div>}
    </div>
  );
}

export const Evidence = ({ ev, act, tools = true }) => {
  const url = evidenceUrl(ev);
  return (
    // No frame: a dim command line, the summary, then the link as a soft #f4f4f4 capsule.
    <div data-evidence className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-dim">
        {ev.cmd && <span className="min-w-0 flex-1 break-all"><span className="select-none">$ </span>{ev.cmd}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {ev.exit != null && <Badge variant={ev.exit === 0 ? "success" : "destructive"} className="font-mono">exit {ev.exit}</Badge>}
          {ev.head && <Badge className="font-mono"><GitCommitHorizontal />{ev.head.slice(0, 7)}</Badge>}
        </span>
      </div>
      {ev.summary && <span className="min-w-0 text-[12.5px] text-muted-foreground break-words [overflow-wrap:anywhere]">{plain(ev.summary)}</span>}
      {url && <Pin a={{ url }} act={act} tools={tools} />}
    </div>
  );
};

const SEARCH_ORDER = [["needsYou", "Inbox"], ["inProgress", "Active"], ["recent", "Recent"], ["stalled", "Stalled"], ["snoozed", "Snoozed"], ["archived", "Older"], ["queued", "Queued"]];
const FOLDED = [["recent", "Recent"], ["stalled", "Stalled"], ["snoozed", "Snoozed"], ["archived", "Older"], ["queued", "Queued"]];

// The Threads tab: Herdr's deliverableGroups projection. Only Active opens; Recent and the rest fold to a header row; 5 rows per group until Show more.
export function Deliverables({ threads, events, repo, q, act }) {
  const groups = useMemo(() => deliverableGroups(threads, events, { now: act.now, snoozed: act.snoozed, query: q }), [threads, events, act.now, act.snoozed, q]);
  const [limits, setLimits] = useState({});
  useEffect(() => { setLimits({}); }, [repo, q]);
  const searching = Boolean(q?.trim());
  const bumpLimit = (k) => setLimits((m) => ({ ...m, [k]: (m[k] ?? GROUP_ROWS) + GROUP_STEP }));
  const resetLimit = (k) => setLimits((m) => { const n = { ...m }; delete n[k]; return n; });

  const section = (key, title, folded = false) => {
    const items = groups[key];
    if (!items.length) return null;
    const isOpen = searching || !folded || act.groups.has(key);
    const lim = limits[key] ?? GROUP_ROWS;
    const { shown, rest } = isOpen ? sliceGroup(items, lim) : { shown: [], rest: 0 };
    const expandedMore = lim > GROUP_ROWS && items.length > GROUP_ROWS;
    return (
      <section key={key} data-deliverable-group={key} className="flex min-w-0 flex-col gap-1">
        {folded && !searching ? (
          <Button type="button" variant="ghost" size="sm" data-group-toggle={key} aria-expanded={isOpen} onClick={() => act.toggleGroup(key)}
            className={cn("h-8 w-full justify-between rounded-lg px-2.5 text-xs font-normal hover:text-foreground", isOpen ? "text-muted-foreground" : "text-dim")}>
            <span>{title} ({items.length})</span>
            {isOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </Button>
        ) : (
          <div className="flex h-7 min-w-0 items-center gap-1.5 px-2.5 text-xs text-dim">
            <span className="font-medium text-muted-foreground">{title}</span>
            <Mono>{items.length}</Mono>
          </div>
        )}
        {isOpen && (
          <>
            {/* Full cards sit on white paper split by hairlines; one-line rows need no rule at all. */}
            <div data-stream-list={key} className="flex min-w-0 flex-col gap-px">
              {shown.map((c) => <TaskCard key={c.thread.thread} c={c} group={key} events={events[c.thread.thread] ?? []} showRepo={!repo} act={act} />)}
            </div>
            {rest > 0 && (
              <Button type="button" variant="ghost" size="sm" data-group-more={key} onClick={() => bumpLimit(key)} className="mt-1 h-8 w-full justify-center rounded-xl bg-muted text-xs text-dim hover:bg-hover hover:text-foreground">
                Show more
              </Button>
            )}
            {rest === 0 && expandedMore && (
              <Button type="button" variant="ghost" size="xs" onClick={() => resetLimit(key)} className="w-full justify-center rounded-xl text-xs text-dim">
                Show less
              </Button>
            )}
          </>
        )}
      </section>
    );
  };

  if (searching) return groups.total ? <>{SEARCH_ORDER.map(([k, title]) => section(k, title))}</> : <Empty icon={ListTree} title="No matching threads" hint="Try another word, or clear the search." />;
  const folded = FOLDED.reduce((n, [k]) => n + groups[k].length, 0);
  if (!groups.inProgress.length && !folded) return <Empty icon={ListTree} title="No threads yet" />;
  return (
    <>
      {section("inProgress", "Active")}
      {!groups.inProgress.length && <p className="py-2 text-center text-xs text-dim">{groups.recent.length ? "Nothing active" : "Nothing active or done in the last 48h"}</p>}
      {FOLDED.map(([k, title]) => section(k, title, true))}
    </>
  );
}

// Every Threads group but Active: one line (title, status dot, time) until clicked; a click opens the full card in place.
function CompactRow({ c, group, act }) {
  const t = c.thread, r = compactRow(c, group, Date.now());
  return (
    <article data-stream-card={t.thread} data-compact="row" className="min-w-0">
      <button type="button" data-compact-row={t.thread} aria-expanded={false} onClick={() => act.unfold(t.thread)} title={r.title}
        className="flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left transition-colors hover:bg-muted max-lg:h-10">
        <span className="min-w-0 flex-1 truncate text-[13px] text-foreground/90">{r.title}</span>
        {r.mark
          ? <span data-task-status={r.label} data-verified-mark title={r.label} className="shrink-0 text-[11.5px] leading-none text-emerald-600 dark:text-emerald-400">{r.mark}</span>
          : <span data-task-status={r.label} title={r.label} className={cn("size-1.5 shrink-0 rounded-full", r.label === "Stalled" ? "bg-amber-500" : ROW_DOT[r.tone])} />}
        <Mono data-row-time className="shrink-0 whitespace-nowrap">{r.time}</Mono>
      </button>
    </article>
  );
}

function TaskCard({ c, group, events, showRepo, act }) {
  const { thread: t, event: e, count, matchedHistory } = c;
  const [histLimit, setHistLimit] = useState(HISTORY_PAGE);
  const grp = group ?? c.group ?? null, compact = isCompactGroup(grp);
  if (compact && !act.unfolded.has(t.thread)) return <CompactRow c={c} group={grp} act={act} />;
  const open = act.open.has(t.thread), term = rowTerminal(t, e), mark = term ? null : verifiedMark(t);
  const isStalled = grp === "stalled" && !c.matched;
  const parked = grp === "snoozed" && Boolean(c.snoozedUntil);
  const st = cardStatus(c, grp, Date.now());
  const stVariant = st.label === "Stalled" ? "warning" : TASK_TONE[st.tone];
  const Head = compact ? "button" : "div", Title = compact ? "span" : "h3";
  const headProps = compact ? { type: "button", "data-compact-row": t.thread, "aria-expanded": true, onClick: () => act.unfold(t.thread), className: "w-full cursor-pointer text-left" } : {};
  const rawBody = isStalled
    ? [`Goal: ${c.goalText || t.title || t.thread}`, c.progressText ? `Last: ${c.progressText}` : null].filter(Boolean).join(" · ")
    : (e ? eventBodyText(e) : (t.blocked_reason ? plain(t.blocked_reason) : ""));
  const sum = rawBody ? summaryOf(rawBody, SUMMARY_CHARS) : { text: "", full: "", clipped: false };
  const full = e ? act.bodies[e.id] : undefined;
  const canExpandBody = Boolean(e && (e.body_ref || sum.clipped || full != null));
  const hist = open ? historySlice(events, histLimit) : null;
  const needs = t.needs.length ? "needs " + t.needs.map((n) => n + (t.needs_open.includes(n) ? "✗" : "✓")).join(",") : "";
  const toggleHistory = () => { if (open) setHistLimit(HISTORY_PAGE); act.toggle(t.thread); };
  const evUrl = e?.evidence ? evidenceUrl(e.evidence) : null;
  const extraArtifacts = (c.artifacts ?? []).filter((a) => a?.url && a.url !== evUrl).slice(0, 2);

  return (
    <article data-stream-card={t.thread} data-compact={compact ? "open" : undefined} className="flex min-w-0 flex-col gap-2.5 border-b border-border px-2.5 py-4 last:border-b-0">
      <Head {...headProps} className={cn("flex min-w-0 items-start gap-2", headProps.className)}>
        <Title className="min-w-0 flex-1 text-[14.5px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">
          {t.title ?? t.thread}
        </Title>
        <span className="mt-0.5 flex shrink-0 items-center gap-1.5">
          {st.terminal
            ? <Badge variant="destructive" data-task-status={st.label} data-terminal-blocked={t.terminal ?? ""} title={`Terminal blocked: @${t.terminal ?? "?"} waits on a prompt`} className={cn("h-5 px-2 text-[11px]", TERM_ALERT)}><span className="size-1.5 shrink-0 animate-pulse rounded-full bg-rose-500" />{st.label}</Badge>
            : <Badge variant={stVariant} data-task-status={st.label} className="h-5 px-2 text-[11px]">{st.label}</Badge>}
          <Mono className="shrink-0 whitespace-nowrap">{age(t.updated, act.now)}</Mono>
        </span>
      </Head>

      {(e || rawBody) && (
        <div className="flex min-w-0 flex-col gap-1.5">
          {full != null ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                {matchedHistory && <span className="inline-flex items-center rounded bg-accent/12 px-1.5 py-px text-[10.5px] font-medium text-accent">Match · {age(e.ts, act.now)}</span>}
                <span className="font-medium text-foreground/80">{postByline(e)}</span>
                <span className="text-muted-foreground/45">·</span>
                <span className={cn(KIND_TONE[e.kind])}>{ACTION[e.kind] ?? e.kind}</span>
              </div>
              <Markdown text={full} />
            </>
          ) : (
            <p data-stream-latest className="min-w-0 text-[13px] leading-relaxed text-muted-foreground break-words [overflow-wrap:anywhere]">
              {matchedHistory && <span className="mr-1.5 inline-flex items-center rounded bg-accent/12 px-1.5 py-px align-middle text-[10.5px] font-medium text-accent">Match · {age(e.ts, act.now)}</span>}
              {e && (
                <>
                  <span className="font-medium text-foreground/80">{postByline(e)}</span>
                  <span className="mx-1 text-muted-foreground/45">·</span>
                  <span className={cn(KIND_TONE[e.kind])}>{ACTION[e.kind] ?? e.kind}</span>
                </>
              )}
              {sum.text && <>{e && <span className="mx-1 text-dim/60">·</span>}<span>{sum.text}</span></>}
            </p>
          )}
          {canExpandBody && (
            <button type="button" onClick={() => act.expand(e.id)} className="inline-flex w-fit shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground max-lg:min-h-9">
              {full != null ? <><ChevronUp className="size-3.5 shrink-0" />Show less</> : <><ChevronDown className="size-3.5 shrink-0" />Show more{e.body_ref ? " · " + e.body_ref.bytes + "B" : ""}</>}
            </button>
          )}
        </div>
      )}

      {e?.evidence && <Evidence ev={e.evidence} act={act} tools={false} />}
      {extraArtifacts.length > 0 && <div className="flex min-w-0 flex-col gap-1.5">{extraArtifacts.map((a) => <Pin key={a.url + a.ts} a={a} act={act} tools={false} />)}</div>}

      <div className="-mx-1.5 flex min-w-0 flex-wrap items-center gap-x-0.5 gap-y-1 text-xs text-dim">
        {term && <TermBadge id={term} prefix="@" onPeek={act.peek} />}
        {mark && <span data-verified-mark title="Verified" className="inline-flex h-6 shrink-0 items-center px-1.5 text-[11.5px] text-emerald-600 dark:text-emerald-400">{mark}</span>}
        {count > 0 && (
          <button type="button" data-history-toggle={t.thread} onClick={toggleHistory}
            className={cn("inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-1.5 text-xs transition-colors hover:bg-muted hover:text-foreground max-lg:h-8",
              open ? "font-medium text-foreground" : "text-dim")}>
            <ListTree className="size-3.5 shrink-0" />
            <span>{open ? `Hide · ${count} events` : `${count} events`}</span>
          </button>
        )}
        {showRepo && <Mono className="max-w-[35%] truncate px-1 text-[11px]">{t.repo}</Mono>}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Act icon={Quote} data-cite={t.thread} title="Quote into the ORCH · 1v1 composer" onClick={() => act.cite(t)}>Quote</Act>
          {parked && <Act icon={RotateCcw} data-unsnooze={t.thread} title="Back to Inbox now" onClick={() => act.unsnooze(t)} className="text-foreground">Unsnooze</Act>}
        </div>
      </div>

      {open && hist && (
        <div data-history-panel={t.thread} className="flex min-w-0 flex-col gap-3 rounded-xl bg-subtle p-3.5">
          <Mono className="truncate">{[t.status, needs].filter(Boolean).join(" · ")}</Mono>
          <ul data-history-list={t.thread} className="relative flex min-w-0 flex-col gap-3 border-l border-border pl-4">
            {hist.items.map((ev) => {
              const text = eventBodyText(ev);
              return (
                <li key={ev.id} data-history-item={ev.id} className="relative flex min-w-0 flex-col gap-1">
                  <span className="absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-subtle bg-muted-foreground/60" />
                  <div className="flex min-w-0 items-center gap-1.5 text-xs">
                    <span className="min-w-0 truncate font-medium text-foreground/85">{postByline(ev)}</span>
                    <span className="text-muted-foreground/45">·</span>
                    <span className={cn("shrink-0 whitespace-nowrap text-muted-foreground", KIND_TONE[ev.kind])}>{ACTION[ev.kind] ?? ev.kind}</span>
                    <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(ev.ts, act.now)}</Mono>
                  </div>
                  {(text || ev.body_ref) && <Body e={ev} shown={clip(text, 280)} act={act} />}
                  {ev.evidence && <Evidence ev={ev.evidence} act={act} tools={false} />}
                </li>
              );
            })}
          </ul>
          {hist.rest > 0 && (
            <Button type="button" variant="ghost" size="xs" data-history-more={t.thread}
              onClick={() => setHistLimit((n) => n + HISTORY_STEP)}
              className="w-full justify-center rounded-lg bg-muted text-dim hover:bg-hover hover:text-foreground max-lg:h-9">
              Older ({hist.rest} more)
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

export function TerminalSheet({ id, onClose }) {
  const s = useTerminal(id), pre = useRef(null);
  useEffect(() => { const v = pre.current; if (v) v.scrollTop = v.scrollHeight; }, [s.text]);
  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={"Terminal " + id}>
        <div className="flex h-12 shrink-0 items-center gap-2 px-4">
          <SquareTerminal className="size-4 shrink-0 text-muted-foreground" /><span className="whitespace-nowrap text-sm font-semibold">Terminal</span>
          <Badge className="font-mono">{id}</Badge><Mono className="hidden whitespace-nowrap sm:inline">hc read · read-only</Mono>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button variant="outline" size="xs" onClick={s.read} disabled={s.loading}><RotateCw className={cn(s.loading && "animate-spin")} />Refresh</Button>
            <SheetClose asChild><Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button></SheetClose>
          </div>
        </div>
        <ScrollArea ref={pre} className="min-h-0 flex-1 bg-[#0c0e13]">
          {s.loading && !s.text ? <div className="flex flex-col gap-2 p-4">{[80, 65, 90, 40, 70].map((w) => <Skeleton key={w} className="h-3 bg-zinc-800" style={{ width: w + "%" }} />)}</div>
            : s.error ? <div className="p-4 font-mono text-xs text-rose-400">Read failed · {s.error}</div>
            : <pre className="p-4 font-mono text-xs leading-[1.55] whitespace-pre text-zinc-200">{s.text}</pre>}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
