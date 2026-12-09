import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, CircleDashed, Copy, CornerDownRight, GitCommitHorizontal, Inbox, Link2, ListTree, Reply, RotateCw, SquareTerminal, Target, X, Zap } from "lucide-react";
import { pendingOf, deliverableGroups, GROUP_ROWS, sliceGroup, snoozeLeft, taskStatus, eventBodyText, evidenceUrl, historySlice, HISTORY_PAGE, HISTORY_STEP, postByline, summaryOf, SUMMARY_CHARS, plain, ACTION, matches, choicesOf, age, clip, okrState, statusLed, hrefOf } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, buttonVariants, Card, Progress, ScrollArea, Sheet, SheetClose, SheetContent, Skeleton, cn } from "./ui.jsx";
import { Body, DecisionOptions, Dot, Empty, Markdown, Mono, ReplyBox, TermBadge } from "./bits.jsx";
import { useTerminal } from "./data.js";

const BLOCKED = { awaiting_approval: ["warning", "待批准"], needs_input: ["info", "需要输入"] };
const OKR_TONE = { 停滞: "warning", 活跃: "success", "KR 全✓ 待收口": "info" };
const TASK_TONE = { blocked: "destructive", working: "success", done: "info", idle: "secondary" };
const MARK = {
  done: <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />,
  working: <Dot led="working" className="mx-[3px]" />,
  blocked: <Dot led="blocked" className="mx-[3px]" />,
  idle: <CircleDashed className="size-3.5 text-muted-foreground/70" />,
};
const KIND_TONE = { blocked: "text-rose-600 dark:text-rose-400 font-medium", evidence: "text-emerald-700 dark:text-emerald-400 font-medium", decision: "text-violet-700 dark:text-violet-400 font-medium" };
const GROUP_STEP = 25;

export function Pending({ threads, events, q, act, away }) {
  const shown = pendingOf(threads).filter((t) => matches(t, events[t.thread] ?? [], q));
  if (!shown.length) return <Empty icon={Inbox} title="没有待决" hint={away ? `其他项目有 ${away} 个待决 · 切到「全部项目」查看` : "worker 卡住求助时会出现在这里。"} />;
  return shown.map((t) => {
    const ask = (events[t.thread] ?? []).findLast((e) => e.kind === "blocked");
    const [tone, label] = BLOCKED[t.blocked_kind] ?? BLOCKED.needs_input;
    return (
      <Card key={t.thread} data-pending-card={t.thread} className="flex min-w-0 flex-col gap-3 p-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant={tone}><Dot led="blocked" className={tone === "warning" ? "bg-amber-500" : "bg-sky-500"} />{label}</Badge>
          <Mono className="min-w-0 truncate">{t.thread}</Mono>
          <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(t.updated, act.now)}</Mono>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-[14.5px] leading-snug font-semibold tracking-tight break-words [overflow-wrap:anywhere]">{t.title ?? "(no intent)"}</h3>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Mono className="shrink-0">#{t.repo}</Mono>
            {t.worker && <Mono className="min-w-0 truncate">{t.worker}</Mono>}
            {t.terminal && <TermBadge id={t.terminal} onPeek={act.peek} />}
          </div>
        </div>
        <div data-pending-body className="min-w-0 rounded-lg bg-muted/45 px-3 py-2.5">
          {ask ? <Body e={ask} shown={ask.body ?? ""} act={act} /> : <Markdown text={t.blocked_reason ?? ""} />}
        </div>
        <DecisionOptions choices={choicesOf(t)} disabled={act.busy} onPick={(text) => act.send(t.thread, text)} />
        <div data-pending-reply className="min-w-0"><ReplyBox thread={t.thread} act={act} /></div>
      </Card>
    );
  });
}

function Pin({ a, act }) {
  const href = hrefOf(a.url);
  return (
    <div data-pin className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-border/80 bg-muted/40 py-1.5 pr-1.5 pl-2.5 transition-colors hover:bg-muted/70">
      <Link2 className="size-3.5 shrink-0 text-accent" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
        {a.label && <span className="truncate text-xs font-medium text-foreground" title={a.label}>{a.label}</span>}
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" title={a.url} className="truncate font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline">{a.url}</a>
          : <span title={a.url} className="truncate font-mono text-[11px] text-muted-foreground">{a.url}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button variant="ghost" size="icon-xs" title="复制" aria-label="复制链接" onClick={() => act.copy(a.url)}><Copy /></Button>
        {href && <a href={href} target="_blank" rel="noopener noreferrer" title="打开" aria-label="打开链接" className={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }))}><ArrowUpRight /></a>}
      </div>
    </div>
  );
}

export function Okr({ data, threads, repo, q, act }) {
  const { summary: s, loose } = data.okr, words = String(q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const okrs = data.okr.okrs.filter((o) => !o.retired && (!words.length || words.every((w) => [o.thread, o.title, o.repo, ...(o.children ?? []).flatMap((c) => [c.thread, c.title]), ...(o.artifacts ?? []).flatMap((a) => [a.label, a.url])].filter(Boolean).join("\n").toLowerCase().includes(w))));
  const byId = new Map(threads.map((t) => [t.thread, t]));
  return (
    <>
      <Card data-okr-summary className="flex min-w-0 flex-col gap-2.5 p-3.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground"><Zap className="size-3.5 text-emerald-500" />主力算力</span>
          <span className="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
            <span className="font-mono text-base font-semibold tracking-tight tabular-nums">{s.live_on_o}<span className="text-muted-foreground">/{s.live}</span></span>
            <span className="text-[11px] text-muted-foreground">LIVE 在推 O</span>
          </span>
        </div>
        <Progress value={s.live ? (s.live_on_o / s.live) * 100 : 0} indicator="bg-emerald-500" />
        <div className="grid min-w-0 grid-cols-4 gap-1 border-t border-border/70 pt-2.5 text-center">
          {[["活跃 O", s.active_o], ["散票 LIVE", loose.live], ["ready", loose.ready], ["stale", loose.stale]].map(([k, v]) => (
            <div key={k} className="flex min-w-0 flex-col gap-0.5"><span className="font-mono text-[13px] font-semibold tabular-nums">{v}</span><span className="truncate whitespace-nowrap text-[10.5px] text-muted-foreground">{k}</span></div>
          ))}
        </div>
      </Card>
      {okrs.length ? okrs.map((o) => {
        const state = okrState(o);
        return (
          <Card key={o.thread} data-okr-card={o.thread} className="flex min-w-0 flex-col gap-3 overflow-hidden p-3.5">
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <Target className="size-3.5 shrink-0 text-muted-foreground" /><Mono className="min-w-0 truncate">{o.thread}</Mono>
                <Mono className="shrink-0 text-muted-foreground/75">#{o.repo}</Mono>
                <Badge variant={OKR_TONE[state]} className="ml-auto shrink-0">{o.stalled ? state + " " + o.stalled_for : state}</Badge>
              </div>
              <h3 className="text-[14.5px] leading-snug font-semibold tracking-tight break-words [overflow-wrap:anywhere]">{o.title ?? o.thread}</h3>
              {(o.live > 0 || o.blocked > 0) && (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {o.live > 0 && <Badge variant="success"><Dot led="working" className="size-1.5" />LIVE {o.live}</Badge>}
                  {o.blocked > 0 && <Badge variant="destructive">BLOCKED {o.blocked}</Badge>}
                </div>
              )}
            </div>
            {(o.artifacts ?? []).length > 0 && <div className="flex min-w-0 flex-col gap-1.5">{o.artifacts.map((a) => <Pin key={a.url + a.ts} a={a} act={act} />)}</div>}
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                <span className="shrink-0 whitespace-nowrap font-medium text-muted-foreground">KR 进度</span>
                <span className="shrink-0 whitespace-nowrap font-mono tabular-nums text-muted-foreground">{o.kr.verified}/{o.kr.total} ✓</span>
              </div>
              <Progress value={o.kr.total ? (o.kr.verified / o.kr.total) * 100 : 0} />
            </div>
            {o.children.length ? (
              <ul className="flex min-w-0 flex-col gap-1 border-t border-border/70 pt-2.5">
                {o.children.map((c) => {
                  const term = byId.get(c.thread)?.terminal, led = statusLed(c.status);
                  return (
                    <li key={c.thread} data-kr-row={c.thread} className="flex w-full min-w-0 items-start gap-2 rounded-md py-1 text-[13px]" style={{ paddingLeft: Math.min(c.depth - 1, 3) * 14 }}>
                      {c.depth > 1 && <CornerDownRight className="mt-1 size-3 shrink-0 text-muted-foreground/45" />}
                      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">{MARK[led]}</span>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className={cn("min-w-0 leading-snug break-words [overflow-wrap:anywhere]", led === "done" ? "text-muted-foreground line-through decoration-muted-foreground/40" : "text-foreground/95")}>{c.title ?? c.thread}</span>
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Mono className="max-w-full truncate text-[10.5px] text-muted-foreground/80">{c.thread}</Mono>
                          {term && !c.status.startsWith("VERIFIED") && <TermBadge id={term} onPeek={act.peek} />}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <Mono className="border-t border-border/70 pt-2.5">还没有 KR · loomr post --parent {o.thread}</Mono>}
          </Card>
        );
      }) : <Empty icon={Target} title={q?.trim() ? "没有匹配的 O" : "暂无活跃 O"} hint={q?.trim() ? "试试换个关键词，或清空搜索。" : repo ? "当前项目暂无活跃 O · 切「全部项目」可查看其他项目的 O，或用 loomr post --okr 新建" : "用 loomr post --okr 新建"} />}
    </>
  );
}

export const Evidence = ({ ev, act }) => {
  const url = evidenceUrl(ev);
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border/80 bg-subtle font-mono text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
        {ev.cmd && <span className="min-w-0 flex-1 break-all"><span className="text-muted-foreground select-none">$ </span>{ev.cmd}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {ev.exit != null && <Badge variant={ev.exit === 0 ? "success" : "destructive"} className="font-mono">exit {ev.exit}</Badge>}
          {ev.head && <Badge appearance="outline" className="font-mono"><GitCommitHorizontal />{ev.head.slice(0, 7)}</Badge>}
        </span>
      </div>
      {(ev.summary || url) && (
        <div className="flex min-w-0 flex-col gap-1.5 border-t border-border/70 px-3 py-2 font-sans text-[12.5px] text-muted-foreground">
          {ev.summary && <span className="min-w-0 break-words [overflow-wrap:anywhere]">{plain(ev.summary)}</span>}
          {url && <Pin a={{ url }} act={act} />}
        </div>
      )}
    </div>
  );
};

export function Stream({ threads, events, repo, q, act }) {
  const groups = useMemo(() => deliverableGroups(threads, events, { now: act.now, query: q }), [threads, events, act.now, q]);
  const [openGroups, setOpenGroups] = useState(() => new Set());
  const [limits, setLimits] = useState({});
  useEffect(() => { setOpenGroups(new Set()); setLimits({}); }, [repo, q]);
  const searching = Boolean(q?.trim());
  const toggleGroup = (k) => setOpenGroups((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const bumpLimit = (k) => setLimits((m) => ({ ...m, [k]: (m[k] ?? GROUP_ROWS) + GROUP_STEP }));
  const resetLimit = (k) => setLimits((m) => { const n = { ...m }; delete n[k]; return n; });

  const renderSection = (key, title, items, folded = false) => {
    if (!items.length) return null;
    const isOpen = searching || !folded || openGroups.has(key);
    const lim = limits[key] ?? GROUP_ROWS;
    const { shown, rest } = isOpen ? sliceGroup(items, lim) : { shown: [], rest: 0 };
    const expandedMore = lim > GROUP_ROWS && items.length > GROUP_ROWS;
    return (
      <section key={key} data-deliverable-group={key} className="flex min-w-0 flex-col gap-1.5">
        {folded && !searching ? (
          <Button type="button" variant="ghost" size="sm" data-group-toggle={key} onClick={() => toggleGroup(key)}
            className="h-8 w-full justify-between px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground">
            <span>{title} ({items.length})</span>
            <span>{isOpen ? "▴" : "▾"}</span>
          </Button>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
            <span>{title}</span>
            <Mono>{items.length}</Mono>
          </div>
        )}
        {isOpen && (
          <>
            <Card data-stream-list={key} className="flex min-w-0 flex-col divide-y divide-border/70 overflow-hidden">
              {shown.map((c) => <TaskCard key={c.thread.thread} c={c} group={key} events={events[c.thread.thread] ?? []} showRepo={!repo} act={act} />)}
            </Card>
            {rest > 0 && (
              <Button type="button" variant="outline" size="sm" data-group-more={key} onClick={() => bumpLimit(key)} className="w-full justify-center text-xs text-muted-foreground">
                展开其余 {rest} 项
              </Button>
            )}
            {rest === 0 && expandedMore && (
              <Button type="button" variant="ghost" size="xs" onClick={() => resetLimit(key)} className="w-full justify-center text-xs text-muted-foreground">
                收起至前 {GROUP_ROWS} 项
              </Button>
            )}
          </>
        )}
      </section>
    );
  };

  if (searching) {
    if (!groups.total) return <Empty icon={ListTree} title="没有匹配的动态" />;
    const allOrder = [["needsYou", "待决"], ["inProgress", "进行中"], ["recent", "最近成果"], ["stalled", "停滞待确认"], ["snoozed", "已延后"], ["archived", "更早成果"], ["queued", "待启动"]];
    return <>{allOrder.map(([k, title]) => renderSection(k, title, groups[k], false))}</>;
  }

  const primaryCount = groups.inProgress.length + groups.recent.length;
  const foldedCount = groups.stalled.length + groups.snoozed.length + groups.archived.length + groups.queued.length;
  if (!primaryCount && !foldedCount) return <Empty icon={ListTree} title="暂无动态" />;

  return (
    <>
      {renderSection("inProgress", "进行中", groups.inProgress, false)}
      {renderSection("recent", "最近成果", groups.recent, false)}
      {!primaryCount && foldedCount > 0 && <p className="text-center text-xs text-muted-foreground">暂无进行中或最近 48 小时成果</p>}
      {renderSection("stalled", "停滞待确认", groups.stalled, true)}
      {renderSection("snoozed", "已延后", groups.snoozed, true)}
      {renderSection("archived", "更早成果", groups.archived, true)}
      {renderSection("queued", "待启动", groups.queued, true)}
    </>
  );
}

function TaskCard({ c, group, events, showRepo, act }) {
  const { thread: t, event: e, count, matchedHistory } = c;
  const [replying, setReplying] = useState(false);
  const [histLimit, setHistLimit] = useState(HISTORY_PAGE);
  const open = act.open.has(t.thread), term = t.terminal || (e?.role === "worker" ? e.terminal : null);
  const grp = group ?? c.group ?? null;
  const isStalled = grp === "stalled" && !c.matched;
  const isSnoozed = grp === "snoozed" && Boolean(c.snoozedUntil);
  const st = isSnoozed ? { label: snoozeLeft(c.snoozedUntil, act.now), tone: "idle" }
    : grp === "recent" && !String(t.status).startsWith("VERIFIED") ? { label: "有成果", tone: "done" }
    : taskStatus(t.status);
  const stVariant = st.label === "停滞" ? "warning" : TASK_TONE[st.tone];
  const rawBody = isStalled
    ? [`目标：${c.goalText || t.title || t.thread}`, c.progressText ? `末条进展：${c.progressText}` : null].filter(Boolean).join(" · ")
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
    <article data-stream-card={t.thread} className="flex min-w-0 flex-col gap-2 px-3.5 py-3.5">
      <div className="flex min-w-0 items-start gap-2">
        <h3 className="min-w-0 flex-1 text-[14px] leading-snug font-semibold tracking-tight text-foreground break-words [overflow-wrap:anywhere]">
          {t.title ?? t.thread}
        </h3>
        <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
          <Badge variant={stVariant} data-task-status={st.label} className="h-5 px-1.5 text-[10.5px]">{st.label}</Badge>
          <Mono className="shrink-0 whitespace-nowrap">{age(t.updated, act.now)}</Mono>
        </div>
      </div>

      {(e || rawBody) && (
        <div className="flex min-w-0 flex-col gap-1.5">
          {full != null ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                {matchedHistory && <span className="inline-flex items-center rounded bg-accent/12 px-1.5 py-px text-[10.5px] font-medium text-accent">命中 · {age(e.ts, act.now)}</span>}
                <span className="font-medium text-foreground/80">{postByline(e)}</span>
                <span className="text-muted-foreground/45">·</span>
                <span className={cn(KIND_TONE[e.kind])}>{ACTION[e.kind] ?? e.kind}</span>
              </div>
              <Markdown text={full} />
            </>
          ) : (
            <p data-stream-latest className="min-w-0 text-[13px] leading-relaxed text-muted-foreground break-words [overflow-wrap:anywhere]">
              {matchedHistory && <span className="mr-1.5 inline-flex items-center rounded bg-accent/12 px-1.5 py-px align-middle text-[10.5px] font-medium text-accent">命中 · {age(e.ts, act.now)}</span>}
              {e && (
                <>
                  <span className="font-medium text-foreground/80">{postByline(e)}</span>
                  <span className="mx-1 text-muted-foreground/45">·</span>
                  <span className={cn(KIND_TONE[e.kind])}>{ACTION[e.kind] ?? e.kind}</span>
                </>
              )}
              {sum.text && <>{e && <span className="mx-1 text-muted-foreground/45">·</span>}<span className="text-foreground/85">{sum.text}</span></>}
            </p>
          )}
          {canExpandBody && (
            <button type="button" onClick={() => act.expand(e.id)} className="inline-flex w-fit shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground max-lg:min-h-9">
              {full != null ? <><ChevronUp className="size-3.5 shrink-0" />收起</> : <><ChevronDown className="size-3.5 shrink-0" />展开全文{e.body_ref ? " · " + e.body_ref.bytes + "B" : ""}</>}
            </button>
          )}
        </div>
      )}

      {e?.evidence && <Evidence ev={e.evidence} act={act} />}
      {extraArtifacts.length > 0 && <div className="flex min-w-0 flex-col gap-1.5">{extraArtifacts.map((a) => <Pin key={a.url + a.ts} a={a} act={act} />)}</div>}

      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 pt-0.5 text-xs text-muted-foreground">
        {term && <TermBadge id={term} prefix="@" onPeek={act.peek} />}
        {count > 0 && (
          <button type="button" data-history-toggle={t.thread} onClick={toggleHistory}
            className={cn("inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-muted/75 hover:text-foreground max-lg:h-8",
              open ? "font-medium text-foreground" : "text-muted-foreground")}>
            <ListTree className="size-3.5 shrink-0" />
            <span>{open ? `收起 · ${count} 条记录` : `${count} 条记录`}</span>
          </button>
        )}
        {showRepo && <Mono className="max-w-[35%] truncate text-[11px] text-muted-foreground/75">{t.repo}</Mono>}
        <button type="button" data-reply-toggle={t.thread} onClick={() => setReplying(!replying)}
          className={cn("ml-auto inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-muted/75 hover:text-foreground max-lg:h-8",
            replying ? "font-medium text-foreground" : "text-muted-foreground")}>
          <Reply className="size-3.5 shrink-0" />
          <span>{replying ? "收起" : "回复"}</span>
        </button>
      </div>

      {replying && <ReplyBox thread={t.thread} act={act} placeholder={`回复 ${t.thread} · 回车发送`} autoFocus onSent={() => setReplying(false)} />}

      {open && hist && (
        <div data-history-panel={t.thread} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border/80 bg-subtle p-3">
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
                  {ev.evidence && <Evidence ev={ev.evidence} act={act} />}
                </li>
              );
            })}
          </ul>
          {hist.rest > 0 && (
            <Button type="button" variant="ghost" size="xs" data-history-more={t.thread}
              onClick={() => setHistLimit((n) => n + HISTORY_STEP)}
              className="w-full justify-center text-muted-foreground hover:text-foreground max-lg:h-9">
              更早（还有 {hist.rest} 条）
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
      <SheetContent title={"终端 " + id}>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <SquareTerminal className="size-4 shrink-0 text-muted-foreground" /><span className="whitespace-nowrap text-sm font-semibold">终端</span>
          <Badge appearance="outline" className="font-mono">{id}</Badge><Mono className="hidden whitespace-nowrap sm:inline">hc read · 只读</Mono>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button variant="outline" size="xs" onClick={s.read} disabled={s.loading}><RotateCw className={cn(s.loading && "animate-spin")} />刷新</Button>
            <SheetClose asChild><Button variant="ghost" size="icon-sm" aria-label="关闭"><X /></Button></SheetClose>
          </div>
        </div>
        <ScrollArea ref={pre} className="min-h-0 flex-1 bg-[#0c0e13]">
          {s.loading && !s.text ? <div className="flex flex-col gap-2 p-4">{[80, 65, 90, 40, 70].map((w) => <Skeleton key={w} className="h-3 bg-zinc-800" style={{ width: w + "%" }} />)}</div>
            : s.error ? <div className="p-4 font-mono text-xs text-rose-400">读取失败 · {s.error}</div>
            : <pre className="p-4 font-mono text-xs leading-[1.55] whitespace-pre text-zinc-200">{s.text}</pre>}
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
