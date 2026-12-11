import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js";
import { ArrowLeft, ChevronRight, Layers, PanelLeftClose, SquareTerminal, Waypoints } from "./icons.jsx";
import { plain, clip, statusLed, age, handleOf, ROLE_NAME } from "../../mods/spec01-panel/panel.js";
import { ScrollArea, cn } from "./ui.jsx";
import { Body, Count, DecisionOptions, Dot } from "./bits.jsx";
import { Composer } from "./chat.jsx";
import { chatMode, orchAgent } from "./orch.js";
import { agentOf, isShell, railOf, rowLabel } from "./rail.js";
import { Evidence } from "./work.jsx";

const ASK = { awaiting_approval: "Approval", needs_input: "Needs input" };
const LED_LABEL = { blocked: "Blocked", busy: "Running", ok: "Idle", idle: "Idle" };
export const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export { agentOf, isShell };
export const termLed = (t, byId) => (byId.get(t.thread)?.status?.startsWith("BLOCKED") || t.status === "blocked" ? "blocked" : t.status === "working" ? "busy" : t.status === "done" ? "ok" : "idle");

export const Brand = (props) => (
  <div class={cn("flex h-9 min-w-0 shrink-0 items-center gap-[9px] px-2", props.class)}>
    <span class="flex size-[22px] shrink-0 items-center justify-center rounded-[7px] bg-sheet text-ink shadow-[var(--shadow-card)]"><Waypoints class="size-3" /></span>
    <span class="whitespace-nowrap text-[14px] font-[640] tracking-[-0.01em] text-ink">Loomr</span>
    {props.children}
  </div>
);

export function SyncState(props) {
  return (
    <span id="count" class="inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-[12px] tabular-nums text-ink-3">
      <span class={cn("dot", props.error ? "red" : props.data ? "green" : "pulse")} />
      {props.error ? "Feed error" : props.data ? (props.data.threads?.length ?? 0) + " threads · synced" : "Syncing…"}
    </span>
  );
}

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
  const rows = createMemo(() => {
    const { under, rest } = railOf(shells() ? scoped() : scoped().filter((t) => !isShell(t)), herdr() ? props.orch.terminal : null);
    return [...under, ...rest];
  });
  const chatLed = () => (herdr() ? (props.orch.status === "working" ? "busy" : props.orch.status === "blocked" ? "blocked" : "ok")
    : props.chat.waiting ? "busy" : props.chat.link === "open" ? "ok" : props.chat.link === "error" ? "blocked" : "idle");
  const goTerm = (t) => { if (orchs().has(t)) { props.orch.select(t); props.setFocus(null); } else props.setFocus(t); props.onPicked?.(); };
  const allBlocked = () => [...blocked().values()].reduce((a, b) => a + b, 0);
  const running = (r) => terms().filter((t) => (!r || t.repo === r) && !isShell(t) && t.status === "working").length;

  const Live = () => (
    <div class="mt-0.5 mb-1.5 ml-[15px] flex min-w-0 flex-col gap-px border-l border-[var(--hair-2)] pl-1.5">
      <button type="button" data-orchestrator data-orch-terminal={herdr() ? props.orch.terminal : undefined} title={herdr() ? "ORCH · " + props.orch.terminal : undefined}
        onClick={() => { props.setFocus(null); props.onPicked?.(); }} class={cn("srow", !props.focus && "on")}>
        <span class="tag">ORCH</span>
        <span class="m min-w-0 flex-1 truncate">{herdr() ? (props.orch.live ? orchAgent(props.orch.live.agent) : "") : props.chat.agent}</span>
        <Dot led={chatLed()} />
      </button>
      <For each={rows()} keyed={(x) => x.t.address}>{(x) => {
        const r = () => rowLabel(x().t, { threads: byId(), orchs: orchs() }), on = () => props.focus === x().t.address, isOrch = () => r().role === "ORCH";
        return (
          <button type="button" data-terminal={x().t.address} data-depth={x().depth} data-role={r().role} title={r().tip}
            data-live-orch={orchs().has(x().t.address) ? "true" : undefined} onClick={() => goTerm(x().t.address)}
            class={cn("srow h-7 text-[12.5px] max-lg:h-10", on() && "on")} style={{ "padding-left": 8 + Math.max(0, Math.min(x().depth, 3) - 1) * 12 + "px" }}>
            <Show when={isOrch()} fallback={<Dot led={termLed(x().t, byId())} />}><span data-row-label class="tag">{r().label}</span></Show>
            <Show when={!isOrch()}><span data-row-label class="min-w-0 flex-1 truncate">{r().label}</span></Show>
            <span data-row-meta class={isOrch() ? "m min-w-0 flex-1 truncate" : "sr-only"}>{r().meta}</span>
          </button>
        );
      }}</For>
      <Show when={!rows().length}><p class="px-2 py-2 text-[12px] leading-relaxed text-ink-3">{terms().length ? "No live terminals in this workspace" : "No live hc terminals (or hc is unavailable)"}</p></Show>
    </div>
  );

  const Space = (p) => {
    const on = () => props.repo === p.r;
    return (
      <>
        <button type="button" data-space={p.r || "*"} aria-current={on() ? "true" : undefined} onClick={() => props.pickRepo(p.r)} class={cn("srow h-8 text-[13.5px] max-lg:h-11", on() && "on")}>
          <Show when={p.r} fallback={<Layers class="size-3.5 shrink-0 text-ink-3" />}><ChevronRight class={cn("chev", on() && "open")} /></Show>
          <span class="min-w-0 flex-1 truncate">{p.label}</span>
          <Count n={p.r ? blocked().get(p.r) : allBlocked()} alert />
          <Show when={running(p.r) > 0}><span class="m inline-flex items-center gap-1.5 tabular-nums" title={running(p.r) + " running"}><span class="dot green" />{running(p.r)}</span></Show>
        </button>
        <Show when={on()}><Live /></Show>
      </>
    );
  };

  return (
    <aside aria-label="Projects and live terminals" class={cn("flex min-h-0 min-w-0 flex-col overflow-hidden", props.class)}>
      <Show when={props.brand !== false}>
        <Brand class="mb-1.5">
          <Show when={props.onCollapse}><button type="button" class="icon-btn ml-auto size-7" onClick={() => props.onCollapse()} aria-label="Collapse sidebar" aria-expanded="true" title="Collapse sidebar"><PanelLeftClose /></button></Show>
        </Brand>
      </Show>
      <ScrollArea class="min-h-0 flex-1">
        <div class="flex min-w-0 flex-col gap-px pb-3">
          <Space r="" label="All Workspaces" />
          <div class="side-h mt-3">
            <span class="min-w-0 flex-1 truncate">Workspaces</span>
            <button type="button" aria-pressed={shells() ? "true" : "false"} onClick={() => setShells(!shells())} class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-1 py-0.5 text-[12px] text-ink-3 transition-colors hover:text-ink max-lg:py-2">
              <span class={cn("relative h-3 w-5 shrink-0 rounded-full transition-colors", shells() ? "bg-ink-2" : "bg-fill-2")}>
                <span class={cn("absolute top-0.5 size-2 rounded-full bg-sheet transition-all", shells() ? "left-2.5" : "left-0.5")} />
              </span>
              Show shell{hidden() ? " " + hidden() : ""}
            </button>
          </div>
          <For each={projects()}>{(r) => <Space r={r} label={r} />}</For>
        </div>
      </ScrollArea>
      <div class="flex h-10 shrink-0 items-center px-2"><SyncState data={props.data} error={props.error} /></div>
    </aside>
  );
}

const STEP_LABEL = { evidence: "Evidence", progress: "Progress" };
const TL_DOT = { blocked: "red", evidence: "ink", decision: "ink", reply: "ink" };

const Top = (props) => (
  <div class="tl-top">
    <b class="min-w-0 truncate">{props.by ?? handleOf(props.e)}</b>
    <span class="text-ink-4">·</span>
    <span class="shrink-0 whitespace-nowrap">{props.action}</span>
    {props.children}
    <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums">{age(props.e.ts, props.act.now)}</span>
  </div>
);

function Step(props) {
  const e = () => props.e;
  const role = () => ROLE_NAME[e().role] ?? e().role;
  return (
    <li data-kind={e().kind}>
      <span class={cn("tl-dot", e().kind === "blocked" && !props.open ? "" : TL_DOT[e().kind])} />
      <Switch fallback={
        <>
          <Top e={e()} act={props.act} by={e().kind.toUpperCase()} action={role()} />
          <div class="tl-txt line-clamp-2">{clip(plain([e().title, e().successor, e().body].filter(Boolean).join(" · ")), 160)}</div>
        </>
      }>
        <Match when={e().kind === "dispatch"}>
          <Top e={e()} act={props.act} action="Dispatched" />
          <div class="tl-txt">
            <span class="font-mono text-[12px] text-ink">→ {e().assignee?.worker ?? "?"}{e().assignee?.terminal ? " @" + e().assignee.terminal : ""}</span>
            <Show when={e().body}><span class="text-ink-3" title={plain(e().body)}> · accept {clip(plain(e().body), 120)}</span></Show>
          </div>
        </Match>
        <Match when={e().kind === "reply" && e().role === "human"}>
          <Top e={e()} act={props.act} by="You" action="Reply" />
          <div class="mt-1.5 w-fit max-w-[88%] min-w-0 rounded-[18px_18px_18px_6px] bg-bubble px-3.5 py-2 text-[13.5px] leading-relaxed break-words text-ink"><Body e={e()} shown={e().body ?? ""} act={props.act} mdClass="md-sm" /></div>
        </Match>
        <Match when={e().kind === "blocked"}>
          <Top e={e()} act={props.act} action={props.open ? "Waiting on you · " + (ASK[e().blocked_kind] ?? "Needs input") : "Answered"} />
          <div class="tl-txt"><Body e={e()} shown={e().body ?? ""} act={props.act} mdClass="md-sm text-ink-2" /></div>
          <Show when={props.open}><DecisionOptions choices={e().options ?? []} disabled={props.act.busy} onPick={(label) => props.act.send(props.th.thread, label)} class="mt-1" /></Show>
        </Match>
        <Match when={e().kind === "decision" || e().kind === "reply"}>
          <Top e={e()} act={props.act} action={e().kind === "reply" ? "Reply" : e().role === "orchestrator" ? "Orch decision" : "Decision"} />
          <div class="tl-txt"><Body e={e()} shown={e().body ?? ""} act={props.act} mdClass="md-sm text-ink-2" /></div>
        </Match>
        <Match when={STEP_LABEL[e().kind]}>
          <Top e={e()} act={props.act} action={STEP_LABEL[e().kind]} />
          <Show when={e().kind !== "evidence" || e().body}><div class="tl-txt"><Body e={e()} shown={e().body ?? ""} act={props.act} mdClass="md-sm text-ink-2" /></div></Show>
          <Show when={e().kind === "evidence" && e().evidence}><div class="mt-2"><Evidence ev={e().evidence} act={props.act} /></div></Show>
        </Match>
      </Switch>
    </li>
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
    <section aria-label="Worker view" data-worker={props.id} class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div class="flex h-13 shrink-0 items-center gap-2 px-3 lg:px-4">
        {props.lead}
        <button type="button" onClick={() => props.onBack()} aria-label="Back to Orch" class="ghost -ml-1 h-8 text-[12.5px] max-lg:h-10"><ArrowLeft />Chat</button>
        <span class="h-3.5 w-px shrink-0 bg-[var(--hair-2)]" />
        <div class="flex min-w-0 flex-1 items-center gap-2" title={term().cwd ? name() + " · " + term().cwd : name()}>
          <span class="shrink-0 font-mono text-[12px] text-ink-2">@{props.id}</span>
          <span class="min-w-0 truncate text-[13px] text-ink-3">{name()}</span>
          <Show when={term().agent}><span class="hidden shrink-0 text-[12px] text-ink-3 sm:inline">· {agentOf(term().agent)}</span></Show>
        </div>
        <span class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12px] font-[560] text-ink-2"><Dot led={led()} />{LED_LABEL[led()]}</span>
        <button type="button" onClick={() => props.act.term(props.id)} class="ghost h-8 max-lg:h-10"><SquareTerminal />Terminal</button>
      </div>

      <ScrollArea ref={(el) => (view = el)} class="min-h-0 flex-1">
        <div class="mx-auto flex w-full max-w-[720px] min-w-0 flex-col gap-6 px-5 pt-4 pb-6 lg:px-8">
          <Show when={th()} fallback={
            <div data-process class="flex min-w-0 flex-col gap-4">
              <div class="flex min-w-0 flex-col gap-1.5">
                <div class="kick"><Dot led={termLed(term(), new Map())} /><b>{term().state ?? "live"}</b><span class="sep">·</span><span>Process</span></div>
                <h2 class="min-w-0 truncate text-[18px] leading-snug font-[640] tracking-[-0.01em] text-ink">{term().name || term().address}</h2>
              </div>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 rounded-xl bg-fill px-4 py-3.5 text-[13px]">
                <For each={procRows()}>{([k, v]) => <><dt class="font-mono text-[12px] leading-5 text-ink-3">{k}</dt><dd class="min-w-0 truncate font-mono text-[12px] leading-5 text-ink" title={String(v)}>{String(v)}</dd></>}</For>
              </dl>
              <p class="text-[12.5px] leading-relaxed text-ink-3">Runs on its own in Herdr Core, not bound to a Loomr thread. The box below types straight into its terminal; open Terminal for the raw screen.</p>
              <button type="button" class="btn-soft w-fit" onClick={() => props.act.term(term().address)}><SquareTerminal />Terminal</button>
            </div>
          }>
            <div data-goal class="flex min-w-0 flex-col gap-2">
              <div class="kick mb-0"><span class={cn("dot", statusLed(th().status) === "blocked" ? "red" : statusLed(th().status) === "working" ? "green" : "")} /><b>Goal</b><span class="sep">·</span><span class="font-mono">{th().status}</span></div>
              <h2 class="text-[18px] leading-snug font-[640] tracking-[-0.01em] text-ink break-words [overflow-wrap:anywhere]">{th().title ?? th().thread}</h2>
              <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
                <span class="font-mono text-ink-2">{th().thread}</span><span class="text-ink-4">·</span><span>#{th().repo}</span>
                <Show when={term().agent}><span class="text-ink-4">·</span><span>{agentOf(term().agent)}</span></Show>
                <span class="text-ink-4">·</span><span>updated {age(th().updated, props.act.now)}</span>
              </div>
              <Show when={intent()?.body}><div class="mt-1.5 min-w-0 text-ink-2"><Body e={intent()} shown={intent().body} act={props.act} mdClass="md-sm" /></div></Show>
            </div>
            <section class="flex min-w-0 flex-col gap-3">
              <div class="text-[12px] font-[560] text-ink-3">Timeline</div>
              <ol aria-label="Timeline" class="tl">
                <For each={events().filter((e) => e !== intent())} keyed={(e) => e.id}>{(e) => <Step e={e()} th={th()} open={e() === open()} act={props.act} />}</For>
              </ol>
            </section>
          </Show>
        </div>
      </ScrollArea>

      <div class="shrink-0 px-3 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:px-8 lg:pb-[18px]">
        <div class="mx-auto w-full max-w-[720px]">
          <Composer label={"Message " + name()} placeholder={th() ? "Reply to " + th().thread + " · sent to the terminal and logged" : "Send to terminal " + props.id}
            onSend={(text) => (th() ? props.act.send(th().thread, text) : props.act.sendTerm(props.id, text))} />
        </div>
      </div>
    </section>
  );
}
