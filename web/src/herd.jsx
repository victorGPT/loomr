import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js";
import { Activity, ArrowLeft, Bot, CheckCircle2, CircleAlert, FolderGit2, Gavel, Layers, Send, SquareTerminal, Target } from "./icons.jsx";
import { plain, clip, statusLed, age, handleOf, ROLE_NAME } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, Card, ScrollArea, cn } from "./ui.jsx";
import { Body, Count, DecisionOptions, Dot, Mono } from "./bits.jsx";
import { Composer } from "./chat.jsx";
import { chatMode, orchAgent } from "./orch.js";
import { agentOf, isShell, railOf, rowLabel } from "./rail.js";
import { Evidence } from "./work.jsx";

const TONE = { blocked: "destructive", working: "success", done: "info", idle: "secondary" };
const ASK = { awaiting_approval: "Approval", needs_input: "Needs input" };
export const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export { agentOf, isShell };
export const termLed = (t, byId) => (byId.get(t.thread)?.status?.startsWith("BLOCKED") || t.status === "blocked" ? "blocked" : t.status === "working" ? "busy" : t.status === "done" ? "ok" : "idle");

const Section = (props) => (
  <section class="flex min-w-0 flex-col gap-0.5">
    <div class="flex h-7 items-center justify-between gap-2 px-2.5 text-[11.5px] text-dim">{props.title}{props.aside}</div>
    {props.children}
  </section>
);
// Herdr side rows: no frame; the picked one is a soft #ececec pill, the rest only tint on hover.
const rowCls = (on) => cn("flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
  on ? "bg-hover font-medium text-foreground" : "text-muted-foreground hover:bg-foreground/[0.035] hover:text-foreground");

export function Sidebar(props) {
  const [shells, setShells] = createSignal(false);
  const terms = () => props.data?.terminals ?? [];
  const byId = createMemo(() => new Map((props.data?.threads ?? []).map((t) => [t.thread, t])));
  const blocked = createMemo(() => new Map((props.data?.repos ?? []).map((r) => [r.repo, r.blocked])));
  const projects = createMemo(() => [...new Set([...(props.data?.repos ?? []).map((r) => r.repo), ...terms().map((t) => t.repo)].filter(Boolean))].sort());
  const scoped = createMemo(() => terms().filter((t) => !props.repo || t.repo === props.repo));
  const hidden = () => scoped().filter(isShell).length;
  const herdr = () => Boolean(props.orch) && chatMode(props.orch) === "herdr";
  const orchs = createMemo(() => new Set(herdr() ? props.orch.list.map((o) => o.terminal) : []));
  // The active orchestrator is the ORCH row itself: never a second row below it; its workers nest under it.
  const rows = createMemo(() => {
    const { under, rest } = railOf(shells() ? scoped() : scoped().filter((t) => !isShell(t)), herdr() ? props.orch.terminal : null);
    return [...under, ...rest];
  });
  const chatLed = () => (herdr() ? (props.orch.status === "working" ? "busy" : props.orch.status === "blocked" ? "blocked" : "ok")
    : props.chat.waiting ? "busy" : props.chat.link === "open" ? "ok" : props.chat.link === "error" ? "blocked" : "idle");
  const goTerm = (t) => { if (orchs().has(t)) { props.orch.select(t); props.setFocus(null); } else props.setFocus(t); };
  const allBlocked = () => [...blocked().values()].reduce((a, b) => a + b, 0);

  const Project = (p) => {
    const n = () => terms().filter((t) => (!p.r || t.repo === p.r) && !isShell(t)).length;
    return (
      <button type="button" data-space={p.r || "*"} onClick={() => props.pickRepo(p.r)} class={cn(rowCls(props.repo === p.r), "h-7.5")}>
        <Show when={p.r} fallback={<Layers class="size-3.5 shrink-0 opacity-70" />}><FolderGit2 class="size-3.5 shrink-0 opacity-70" /></Show>
        <span class={cn("min-w-0 flex-1 truncate", p.r && "font-mono text-[12px]")}>{p.label}</span>
        <Count n={p.r ? blocked().get(p.r) : allBlocked()} alert />
        <Show when={n() > 0}><span class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-[10.5px] tabular-nums text-muted-foreground/85"><span class="size-1.5 rounded-full bg-sky-500" />{n()}</span></Show>
      </button>
    );
  };

  return (
    <aside aria-label="Projects and live terminals" class="flex min-h-0 min-w-0 flex-col overflow-hidden bg-subtle">
      <ScrollArea class="min-h-0 flex-1">
        <div class="flex min-w-0 flex-col gap-5 px-2.5 pt-1 pb-3">
          <Section title="Projects"><Project r="" label="All" /><For each={projects()}>{(r) => <Project r={r} label={r} />}</For></Section>
          <Section title="Live" aside={
            <button type="button" aria-pressed={shells() ? "true" : "false"} onClick={() => setShells(!shells())} class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-1 py-0.5 text-[11px] font-normal text-muted-foreground transition-colors hover:text-foreground">
              <span class={cn("relative h-3 w-5 shrink-0 rounded-full transition-colors", shells() ? "bg-foreground/75" : "bg-foreground/12")}>
                <span class={cn("absolute top-0.5 size-2 rounded-full bg-background transition-all", shells() ? "left-2.5" : "left-0.5")} />
              </span>
              Show shell{hidden() ? " " + hidden() : ""}
            </button>
          }>
            <button type="button" data-orchestrator data-orch-terminal={herdr() ? props.orch.terminal : undefined} title={herdr() ? "ORCH · " + props.orch.terminal : undefined}
              onClick={() => props.setFocus(null)} class={cn(rowCls(!props.focus), "h-8.5")}>
              <Bot class="size-3.5 shrink-0 opacity-75" /><span class="min-w-0 flex-1 truncate">ORCH</span>
              <Mono class="shrink-0 text-[10.5px]">{herdr() ? (props.orch.live ? orchAgent(props.orch.live.agent) : "") : props.chat.agent}</Mono><Dot led={chatLed()} />
            </button>
            <div class="mt-1 flex min-w-0 flex-col gap-0.5">
              <For each={rows()} keyed={(x) => x.t.address}>{(x) => {
                const r = () => rowLabel(x().t, { threads: byId(), orchs: orchs() }), on = () => props.focus === x().t.address;
                return (
                  <button type="button" data-terminal={x().t.address} data-depth={x().depth} data-role={r().role} title={r().tip}
                    data-live-orch={orchs().has(x().t.address) ? "true" : undefined} onClick={() => goTerm(x().t.address)} class={cn(rowCls(on()), "py-1.5")} style={{ "padding-left": 10 + Math.min(x().depth, 3) * 14 + "px" }}>
                    <Show when={x().depth > 0}><span aria-hidden="true" class="-mr-0.5 shrink-0 text-[12px] leading-none text-dim">↳</span></Show>
                    <Dot led={termLed(x().t, byId())} />
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span data-row-label class={cn("min-w-0 truncate leading-tight", on() ? "font-medium text-foreground" : "text-foreground/90")}>{r().label}</span>
                      <span data-row-meta class="min-w-0 truncate font-mono text-[10.5px] leading-tight text-dim">{r().meta}</span>
                    </span>
                  </button>
                );
              }}</For>
              <Show when={!rows().length}><p class="px-2 py-2.5 text-xs leading-relaxed text-muted-foreground">{terms().length ? "No live terminals in this project" : "No live hc terminals (or hc is unavailable)"}</p></Show>
            </div>
          </Section>
        </div>
      </ScrollArea>
    </aside>
  );
}

const Meta = (props) => (
  <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    {props.children}
    <span class="min-w-0 truncate font-medium text-foreground/85">{handleOf(props.e)}</span>
    <span class="shrink-0 whitespace-nowrap text-[11px] text-dim">{ROLE_NAME[props.e.role] ?? props.e.role}</span>
    <Mono class="ml-auto shrink-0 whitespace-nowrap">{age(props.e.ts, props.act.now)}</Mono>
  </div>
);

const STEP_STYLE = {
  // No frames: each kind is a soft sheet, its tone only in the pill.
  evidence: { cls: "gap-2.5 bg-emerald-500/[0.045] dark:bg-emerald-400/[0.06]", badge: () => <Badge variant="success"><CheckCircle2 />Evidence</Badge> },
  decision: { cls: "gap-2 bg-violet-500/[0.04] dark:bg-violet-400/[0.06]", badge: (e) => <Badge variant="violet"><Gavel />{e.role === "orchestrator" ? "Orch decision" : "Decision"}</Badge> },
  reply: { cls: "gap-2 bg-violet-500/[0.04] dark:bg-violet-400/[0.06]", badge: () => <Badge variant="violet"><Gavel />Reply</Badge> },
  progress: { cls: "gap-2 bg-subtle", badge: () => <Badge variant="info"><Activity />Progress</Badge> },
};

function Step(props) {
  const e = () => props.e, st = () => STEP_STYLE[e().kind];
  return (
    <Switch fallback={
      <li data-kind={e().kind} class="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
        <Mono class="shrink-0 uppercase">{e().kind}</Mono>
        <span class="min-w-0 flex-1 truncate">{clip(plain([e().title, e().successor, e().body].filter(Boolean).join(" · ")), 160)}</span>
        <Mono class="ml-auto shrink-0 whitespace-nowrap">{age(e().ts, props.act.now)}</Mono>
      </li>
    }>
      <Match when={e().kind === "dispatch"}>
        <li data-kind="dispatch" class="flex min-w-0 items-center gap-2 rounded-xl px-3 py-1.5 text-xs text-muted-foreground">
          <Send class="size-3.5 shrink-0 opacity-70" /><span class="shrink-0 whitespace-nowrap font-medium text-foreground/80">Dispatched</span>
          <Mono class="shrink-0 whitespace-nowrap">→ {e().assignee?.worker ?? "?"}{e().assignee?.terminal ? " @" + e().assignee.terminal : ""}</Mono>
          <Show when={e().body}><span class="min-w-0 flex-1 truncate" title={plain(e().body)}>· accept {clip(plain(e().body), 120)}</span></Show>
          <Mono class="ml-auto shrink-0 whitespace-nowrap">{age(e().ts, props.act.now)}</Mono>
        </li>
      </Match>
      <Match when={e().kind === "reply" && e().role === "human"}>
        <li data-kind="reply" class="flex min-w-0 flex-col items-end gap-1">
          <Mono>You · {age(e().ts, props.act.now)}</Mono>
          <div class="max-w-[84%] min-w-0 rounded-[18px] rounded-br-md bg-muted px-4 py-2.5 text-[13.5px] leading-relaxed break-words"><Body e={e()} shown={e().body ?? ""} act={props.act} /></div>
        </li>
      </Match>
      <Match when={e().kind === "blocked"}>
        <li data-kind="blocked" class={cn("flex min-w-0 flex-col gap-3 rounded-xl p-4", props.open ? "bg-rose-500/[0.045] dark:bg-rose-400/[0.07]" : "bg-subtle opacity-80")}>
          <Meta e={e()} act={props.act}><Badge variant={props.open ? "destructive" : "secondary"}><CircleAlert />{props.open ? "Inbox · " + (ASK[e().blocked_kind] ?? "Needs input") : "Answered"}</Badge></Meta>
          <Body e={e()} shown={e().body ?? ""} act={props.act} />
          <DecisionOptions choices={e().options ?? []} disabled={!props.open || props.act.busy} onPick={(label) => props.act.send(props.th.thread, label)} />
        </li>
      </Match>
      <Match when={st()}>
        <li data-kind={e().kind} class={cn("flex min-w-0 flex-col rounded-xl p-4", st().cls)}>
          <Meta e={e()} act={props.act}>{st().badge(e())}</Meta>
          <Show when={e().kind !== "evidence" || e().body}><Body e={e()} shown={e().body ?? ""} act={props.act} /></Show>
          <Show when={e().kind === "evidence" && e().evidence}><Evidence ev={e().evidence} act={props.act} /></Show>
        </li>
      </Match>
    </Switch>
  );
}

export function WorkerView(props) {
  let view;
  const threads = () => props.data?.threads ?? [];
  const term = createMemo(() => (props.data?.terminals ?? []).find((t) => t.address === props.id) ?? { address: props.id });
  const th = createMemo(() => threads().find((t) => t.thread === term().thread) ?? threads().find((t) => t.terminal === props.id));
  const events = createMemo(() => (th() ? props.data.events[th().thread] ?? [] : []));
  const intent = createMemo(() => events().find((e) => e.kind === "intent"));
  const open = createMemo(() => (th()?.status.startsWith("BLOCKED") ? events().findLast((e) => e.kind === "blocked") : null));
  const led = () => termLed({ ...term(), thread: th()?.thread }, new Map(threads().map((t) => [t.thread, t])));
  let seen = { id: null, n: 0 };
  // Another worker opens at its goal; a new event on this one glides down to it.
  createEffect(() => [props.id, events().length], ([id, n]) => {
    if (view && seen.id !== id) view.scrollTop = 0;
    else if (view && n > seen.n) view.scrollTo({ top: view.scrollHeight, behavior: "smooth" });
    seen = { id, n };
  });
  const procRows = () => [["address", term().address], ["agent", agentOf(term().agent)], ["status", term().status], ["cwd", term().cwd], ["turn", term().turn], ["where", term().where]].filter(([, v]) => v != null && v !== "");
  const name = () => term().name || props.id;

  return (
    <section aria-label="Worker view" data-worker={props.id} class="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div class="flex h-12 shrink-0 items-center gap-2 px-3 lg:px-4">
        <Button variant="ghost" size="xs" onClick={() => props.onBack()} aria-label="Back to Orch" class="-ml-1 shrink-0 rounded-full px-2.5 whitespace-nowrap"><ArrowLeft />ORCH</Button>
        <span class="h-3.5 w-px shrink-0 bg-border" /><Dot led={led()} />
        <div class="flex min-w-0 flex-1 items-center gap-2" title={term().cwd ? name() + " · " + term().cwd : name()}>
          <span class="min-w-0 truncate text-[13px] font-semibold tracking-tight">{name()}</span>
          <Mono class="shrink-0">{props.id}</Mono>
          <Show when={term().agent}><Badge variant="secondary" class="hidden font-mono text-[10.5px] sm:inline-flex">{agentOf(term().agent)}</Badge></Show>
        </div>
        <Button variant="ghost" size="xs" onClick={() => props.act.term(props.id)} class="shrink-0 rounded-full px-2.5 whitespace-nowrap text-muted-foreground hover:text-foreground"><SquareTerminal />Terminal</Button>
      </div>

      <ScrollArea ref={(el) => (view = el)} class="min-h-0 flex-1">
        <div class="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3.5 px-4 py-5 lg:px-6">
          <Show when={th()} fallback={
            <Card data-process class="flex min-w-0 flex-col gap-3.5 p-4">
              <div class="flex min-w-0 items-center gap-2">
                <Dot led={termLed(term(), new Map())} /><span class="min-w-0 truncate text-[15px] font-semibold tracking-tight">{term().name || term().address}</span>
                <Badge class="font-mono">{term().state ?? "live"}</Badge>
              </div>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
                <For each={procRows()}>{([k, v]) => <><dt class="font-mono text-xs leading-5 text-dim">{k}</dt><dd class="min-w-0 truncate font-mono text-xs leading-5" title={String(v)}>{String(v)}</dd></>}</For>
              </dl>
              <p class="text-xs leading-relaxed text-muted-foreground">Runs on its own in Herdr Core, not bound to a Loomr thread. The box below types straight into its terminal; open Terminal for the raw screen.</p>
              <Button variant="outline" size="sm" class="w-fit rounded-xl bg-background hover:bg-hover" onClick={() => props.act.term(term().address)}><SquareTerminal class="size-3.5" />Terminal</Button>
            </Card>
          }>
            <Card data-goal class="flex min-w-0 flex-col gap-3 p-5">
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <span class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-dim"><Target class="size-3.5" />Goal</span>
                <Badge variant={TONE[statusLed(th().status)]} class="font-mono">{th().status}</Badge>
                <Mono class="min-w-0 truncate text-foreground/80">{th().thread}</Mono>
                <Mono class="ml-auto shrink-0 whitespace-nowrap">#{th().repo} · updated {age(th().updated, props.act.now)}</Mono>
              </div>
              <h2 class="text-[15.5px] leading-snug font-semibold tracking-tight break-words [overflow-wrap:anywhere]">{th().title ?? th().thread}</h2>
              <Show when={intent()?.body}><div class="min-w-0 text-muted-foreground"><Body e={intent()} shown={intent().body} act={props.act} /></div></Show>
            </Card>
            <ol aria-label="Timeline" class="flex min-w-0 flex-col gap-3">
              <For each={events().filter((e) => e !== intent())} keyed={(e) => e.id}>{(e) => <Step e={e()} th={th()} open={e() === open()} act={props.act} />}</For>
            </ol>
          </Show>
        </div>
      </ScrollArea>

      <div class="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-6 lg:pb-4">
        <Composer label={"Message " + name()} placeholder={th() ? "Reply to " + th().thread + " · sent to the terminal and logged" : "Send to terminal " + props.id}
          onSend={(text) => (th() ? props.act.send(th().thread, text) : props.act.sendTerm(props.id, text))} />
      </div>
    </section>
  );
}
