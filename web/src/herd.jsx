import { useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, Bot, CheckCircle2, CircleAlert, FolderGit2, Gavel, Layers, Send, SquareTerminal, Target } from "lucide-react";
import { plain, clip, statusLed, age, handleOf, ROLE_NAME } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, Card, ScrollArea, cn } from "./ui.jsx";
import { Body, Count, DecisionOptions, Dot, Mono } from "./bits.jsx";
import { Composer } from "./chat.jsx";
import { chatMode, orchLabel } from "./orch.js";
import { Evidence } from "./work.jsx";

const SHELLS = new Set(["zsh", "bash", "sh", "fish", "nu", "pwsh", "tmux"]);
const AGENT = { "claude-code": "claude", antigravity: "agy" };
const TONE = { blocked: "destructive", working: "success", done: "info", idle: "secondary" };
const ASK = { awaiting_approval: "Approval", needs_input: "Needs input" };
export const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const isShell = (t) => !t.thread && SHELLS.has(t.agent);
export const agentOf = (a) => AGENT[a] ?? a;
export const termLed = (t, byId) => (byId.get(t.thread)?.status?.startsWith("BLOCKED") || t.status === "blocked" ? "blocked" : t.status === "working" ? "busy" : t.status === "done" ? "ok" : "idle");

export function treeOf(terms) {
  const shown = new Map(terms.map((t) => [t.address, t])), kids = new Map(), out = [], seen = new Set();
  for (const t of terms) if (shown.has(t.parent) && t.parent !== t.address) (kids.get(t.parent) ?? kids.set(t.parent, []).get(t.parent)).push(t);
  const walk = (t, depth) => { if (seen.has(t.address)) return; seen.add(t.address); out.push({ t, depth }); for (const k of kids.get(t.address) ?? []) walk(k, depth + 1); };
  for (const t of terms) if (!shown.has(t.parent) || t.parent === t.address) walk(t, 0);
  for (const t of terms) walk(t, 0);
  return out;
}

const Section = ({ title, aside, children }) => (
  <section className="flex min-w-0 flex-col gap-0.5">
    <div className="flex h-7 items-center justify-between gap-2 px-2.5 text-[11.5px] text-dim">{title}{aside}</div>
    {children}
  </section>
);
// Herdr side rows: no frame; the picked one is a soft #ececec pill, the rest only tint on hover.
const rowCls = (on) => cn("flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
  on ? "bg-hover font-medium text-foreground" : "text-muted-foreground hover:bg-foreground/[0.035] hover:text-foreground");

export function Sidebar({ data, repo, chat, orch, focus, setFocus, pickRepo }) {
  const [shells, setShells] = useState(false);
  const terms = data?.terminals ?? [], byId = new Map((data?.threads ?? []).map((t) => [t.thread, t]));
  const blocked = new Map((data?.repos ?? []).map((r) => [r.repo, r.blocked]));
  const projects = [...new Set([...(data?.repos ?? []).map((r) => r.repo), ...terms.map((t) => t.repo)].filter(Boolean))].sort();
  const scoped = terms.filter((t) => !repo || t.repo === repo), hidden = scoped.filter(isShell).length;
  const tree = treeOf(shells ? scoped : scoped.filter((t) => !isShell(t)));
  const herdr = orch && chatMode(orch) === "herdr", orchs = new Set(herdr ? orch.list.map((o) => o.terminal) : []);
  const chatLed = herdr ? (orch.status === "working" ? "busy" : orch.status === "blocked" ? "blocked" : "ok")
    : chat.waiting ? "busy" : chat.link === "open" ? "ok" : chat.link === "error" ? "blocked" : "idle";
  const goTerm = (t) => { if (orchs.has(t)) { orch.select(t); setFocus(null); } else setFocus(t); };
  const allBlocked = [...blocked.values()].reduce((a, b) => a + b, 0);

  const project = (r, label) => {
    const n = terms.filter((t) => (!r || t.repo === r) && !isShell(t)).length;
    return (
      <button key={r || "*"} type="button" data-space={r || "*"} onClick={() => pickRepo(r)} className={cn(rowCls(repo === r), "h-7.5")}>
        {r ? <FolderGit2 className="size-3.5 shrink-0 opacity-70" /> : <Layers className="size-3.5 shrink-0 opacity-70" />}
        <span className={cn("min-w-0 flex-1 truncate", r && "font-mono text-[12px]")}>{label}</span>
        <Count n={r ? blocked.get(r) : allBlocked} alert />
        {n > 0 && <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground/85"><span className="size-1.5 rounded-full bg-sky-500" />{n}</span>}
      </button>
    );
  };

  return (
    <aside aria-label="Projects and live terminals" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-subtle">
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-w-0 flex-col gap-5 px-2.5 pt-1 pb-3">
          <Section title="Projects">{project("", "All")}{projects.map((r) => project(r, r))}</Section>
          <Section title="Live" aside={
            <button type="button" aria-pressed={shells} onClick={() => setShells(!shells)} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-1 py-0.5 text-[11px] font-normal text-muted-foreground transition-colors hover:text-foreground">
              <span className={cn("relative h-3 w-5 shrink-0 rounded-full transition-colors", shells ? "bg-foreground/75" : "bg-foreground/12")}>
                <span className={cn("absolute top-0.5 size-2 rounded-full bg-background transition-all", shells ? "left-2.5" : "left-0.5")} />
              </span>
              Show shell{hidden ? " " + hidden : ""}
            </button>
          }>
            <button type="button" data-orchestrator onClick={() => setFocus(null)} className={cn(rowCls(!focus), "h-8.5")}>
              <Bot className="size-3.5 shrink-0 opacity-75" /><span className="min-w-0 flex-1 truncate">ORCH · 1v1</span>
              <Mono className="shrink-0 text-[10.5px]">{herdr ? orchLabel(orch.live ?? { terminal: orch.terminal }) : chat.agent}</Mono><Dot led={chatLed} />
            </button>
            <div className="mt-1 flex min-w-0 flex-col gap-0.5">
              {tree.map(({ t, depth }) => (
                <button key={t.address} type="button" data-terminal={t.address} title={t.cwd ? `${t.name || t.address} · ${t.cwd}` : t.address}
                  data-live-orch={orchs.has(t.address) ? "true" : undefined} onClick={() => goTerm(t.address)} className={cn(rowCls(focus === t.address), "py-1.5")} style={{ paddingLeft: 10 + Math.min(depth, 3) * 14 }}>
                  {depth > 0 && <span aria-hidden className="-mr-0.5 shrink-0 text-[12px] leading-none text-dim">↳</span>}
                  <Dot led={termLed(t, byId)} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className={cn("min-w-0 flex-1 truncate leading-tight", focus === t.address ? "font-medium text-foreground" : "text-foreground/90")}>{t.name || t.address}</span>
                      <span className="shrink-0 font-mono text-[10px] leading-none text-dim">{t.address}</span>
                    </span>
                    <span className="flex min-w-0 items-center gap-1 font-mono text-[10.5px] leading-tight text-dim">
                      <span className="shrink-0">{agentOf(t.agent) ?? "?"}</span>
                      {t.thread && <span className="min-w-0 truncate">· {t.thread}</span>}
                    </span>
                  </span>
                </button>
              ))}
              {!tree.length && <p className="px-2 py-2.5 text-xs leading-relaxed text-muted-foreground">{terms.length ? "No live terminals in this project" : "No live hc terminals (or hc is unavailable)"}</p>}
            </div>
          </Section>
        </div>
      </ScrollArea>
    </aside>
  );
}

const Meta = ({ e, act, children }) => (
  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    {children}
    <span className="min-w-0 truncate font-medium text-foreground/85">{handleOf(e)}</span>
    <span className="shrink-0 whitespace-nowrap text-[11px] text-dim">{ROLE_NAME[e.role] ?? e.role}</span>
    <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(e.ts, act.now)}</Mono>
  </div>
);

const STEP_STYLE = {
  // No frames: each kind is a soft sheet, its tone only in the pill.
  evidence: { cls: "gap-2.5 bg-emerald-500/[0.045] dark:bg-emerald-400/[0.06]", badge: (e) => <Badge variant="success"><CheckCircle2 />Evidence</Badge> },
  decision: { cls: "gap-2 bg-violet-500/[0.04] dark:bg-violet-400/[0.06]", badge: (e) => <Badge variant="violet"><Gavel />{e.role === "orchestrator" ? "Orch decision" : "Decision"}</Badge> },
  reply: { cls: "gap-2 bg-violet-500/[0.04] dark:bg-violet-400/[0.06]", badge: () => <Badge variant="violet"><Gavel />Reply</Badge> },
  progress: { cls: "gap-2 bg-subtle", badge: () => <Badge variant="info"><Activity />Progress</Badge> },
};

function Step({ e, th, open, act }) {
  if (e.kind === "dispatch") return (
    <li data-kind="dispatch" className="flex min-w-0 items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-muted-foreground">
      <Send className="size-3.5 shrink-0 opacity-70" /><span className="shrink-0 whitespace-nowrap font-medium text-foreground/80">Dispatched</span>
      <Mono className="shrink-0 whitespace-nowrap">→ {e.assignee?.worker ?? "?"}{e.assignee?.terminal ? " @" + e.assignee.terminal : ""}</Mono>
      {e.body && <span className="min-w-0 flex-1 truncate" title={plain(e.body)}>· accept {clip(plain(e.body), 120)}</span>}
      <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(e.ts, act.now)}</Mono>
    </li>
  );
  if (e.kind === "reply" && e.role === "human") return (
    <li data-kind="reply" className="flex min-w-0 flex-col items-end gap-1">
      <Mono>You · {age(e.ts, act.now)}</Mono>
      <div className="max-w-[84%] min-w-0 rounded-[18px] rounded-br-md bg-muted px-4 py-2.5 text-[13.5px] leading-relaxed break-words"><Body e={e} shown={e.body ?? ""} act={act} /></div>
    </li>
  );
  if (e.kind === "blocked") return (
    <li data-kind="blocked" className={cn("flex min-w-0 flex-col gap-3 rounded-xl p-4", open ? "bg-rose-500/[0.045] dark:bg-rose-400/[0.07]" : "bg-subtle opacity-80")}>
      <Meta e={e} act={act}><Badge variant={open ? "destructive" : "secondary"}><CircleAlert />{open ? "Inbox · " + (ASK[e.blocked_kind] ?? "Needs input") : "Answered"}</Badge></Meta>
      <Body e={e} shown={e.body ?? ""} act={act} />
      <DecisionOptions choices={e.options ?? []} disabled={!open || act.busy} onPick={(label) => act.send(th.thread, label)} />
    </li>
  );
  const st = STEP_STYLE[e.kind];
  if (st) return (
    <li data-kind={e.kind} className={cn("flex min-w-0 flex-col rounded-xl p-4", st.cls)}>
      <Meta e={e} act={act}>{st.badge(e)}</Meta>
      {(e.kind !== "evidence" || e.body) && <Body e={e} shown={e.body ?? ""} act={act} />}
      {e.kind === "evidence" && e.evidence && <Evidence ev={e.evidence} act={act} />}
    </li>
  );
  return (
    <li data-kind={e.kind} className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
      <Mono className="shrink-0 uppercase">{e.kind}</Mono>
      <span className="min-w-0 flex-1 truncate">{clip(plain([e.title, e.successor, e.body].filter(Boolean).join(" · ")), 160)}</span>
      <Mono className="ml-auto shrink-0 whitespace-nowrap">{age(e.ts, act.now)}</Mono>
    </li>
  );
}

export function WorkerView({ id, data, onBack, act }) {
  const view = useRef(null), threads = data?.threads ?? [];
  const term = (data?.terminals ?? []).find((t) => t.address === id) ?? { address: id };
  const th = threads.find((t) => t.thread === term.thread) ?? threads.find((t) => t.terminal === id);
  const events = th ? data.events[th.thread] ?? [] : [], intent = events.find((e) => e.kind === "intent");
  const open = th?.status.startsWith("BLOCKED") ? events.findLast((e) => e.kind === "blocked") : null;
  const led = termLed({ ...term, thread: th?.thread }, new Map(threads.map((t) => [t.thread, t])));
  const seen = useRef({ id, n: events.length });
  useEffect(() => {
    const v = view.current;
    if (v && seen.current.id !== id) v.scrollTop = 0;
    else if (v && events.length > seen.current.n) v.scrollTo({ top: v.scrollHeight, behavior: "smooth" });
    seen.current = { id, n: events.length };
  }, [id, events.length]);
  const procRows = [["address", term.address], ["agent", agentOf(term.agent)], ["status", term.status], ["cwd", term.cwd], ["turn", term.turn], ["where", term.where]].filter(([, v]) => v != null && v !== "");

  return (
    <section aria-label="Worker view" data-worker={id} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 lg:px-4">
        <Button variant="ghost" size="xs" onClick={onBack} aria-label="Back to Orch" className="-ml-1 shrink-0 rounded-full px-2.5 whitespace-nowrap"><ArrowLeft />ORCH</Button>
        <span className="h-3.5 w-px shrink-0 bg-border" /><Dot led={led} />
        <div className="flex min-w-0 flex-1 items-center gap-2" title={term.cwd ? `${term.name || id} · ${term.cwd}` : term.name || id}>
          <span className="min-w-0 truncate text-[13px] font-semibold tracking-tight">{term.name || id}</span>
          <Mono className="shrink-0">{id}</Mono>
          {term.agent && <Badge variant="secondary" className="hidden font-mono text-[10.5px] sm:inline-flex">{agentOf(term.agent)}</Badge>}
        </div>
        <Button variant="ghost" size="xs" onClick={() => act.term(id)} className="shrink-0 rounded-full px-2.5 whitespace-nowrap text-muted-foreground hover:text-foreground"><SquareTerminal />Terminal</Button>
      </div>

      <ScrollArea ref={view} className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3.5 px-4 py-5 lg:px-6">
          {th ? (
            <>
              <Card data-goal className="flex min-w-0 flex-col gap-3 p-5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-dim"><Target className="size-3.5" />Goal</span>
                  <Badge variant={TONE[statusLed(th.status)]} className="font-mono">{th.status}</Badge>
                  <Mono className="min-w-0 truncate text-foreground/80">{th.thread}</Mono>
                  <Mono className="ml-auto shrink-0 whitespace-nowrap">#{th.repo} · updated {age(th.updated, act.now)}</Mono>
                </div>
                <h2 className="text-[15.5px] leading-snug font-semibold tracking-tight break-words [overflow-wrap:anywhere]">{th.title ?? th.thread}</h2>
                {intent?.body && <div className="min-w-0 text-muted-foreground"><Body e={intent} shown={intent.body} act={act} /></div>}
              </Card>
              <ol aria-label="Timeline" className="flex min-w-0 flex-col gap-3">
                {events.filter((e) => e !== intent).map((e) => <Step key={e.id} e={e} th={th} open={e === open} act={act} />)}
              </ol>
            </>
          ) : (
            <Card data-process className="flex min-w-0 flex-col gap-3.5 p-4">
              <div className="flex min-w-0 items-center gap-2">
                <Dot led={termLed(term, new Map())} /><span className="min-w-0 truncate text-[15px] font-semibold tracking-tight">{term.name || term.address}</span>
                <Badge className="font-mono">{term.state ?? "live"}</Badge>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
                {procRows.map(([k, v]) => [<dt key={k} className="font-mono text-xs leading-5 text-dim">{k}</dt>, <dd key={k + "v"} className="min-w-0 truncate font-mono text-xs leading-5" title={String(v)}>{String(v)}</dd>])}
              </dl>
              <p className="text-xs leading-relaxed text-muted-foreground">Runs on its own in Herdr Core, not bound to a Loomr thread. The box below types straight into its terminal; open Terminal for the raw screen.</p>
              <Button variant="outline" size="sm" className="w-fit rounded-xl bg-background hover:bg-hover" onClick={() => act.term(term.address)}><SquareTerminal className="size-3.5" />Terminal</Button>
            </Card>
          )}
        </div>
      </ScrollArea>

      <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6 lg:pb-4">
        <Composer label={`Message ${term.name || id}`} placeholder={th ? `Reply to ${th.thread} · sent to the terminal and logged` : `Send to terminal ${id}`} onSend={(text) => (th ? act.send(th.thread, text) : act.sendTerm(id, text))} />
      </div>
    </section>
  );
}
