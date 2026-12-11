import { For, Show, createEffect, createMemo, createSignal, untrack } from "solid-js";
import { AlertCircle, CheckCircle2, FolderGit2, Layers, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, Waypoints, X } from "./icons.jsx";
import { clip, quoteTextFor } from "../../mods/spec01-panel/panel.js";
import { Button, Card, Input, ScrollArea, Select, Skeleton, TabsList, TabsTrigger, cn } from "./ui.jsx";
import { Count } from "./bits.jsx";
import { Chat } from "./chat.jsx";
import { Deliverables, Pending, TerminalSheet, livePending } from "./work.jsx";
import { REPO_RE, Sidebar, WorkerView } from "./herd.jsx";
import { api, copyText, createChat, createFeed, createMedia, createOrch, createSnooze, createTheme } from "./data.js";
import { createScroller } from "./scroll.js";

// Same mental model as Herdr's right column: Inbox | Threads on a desk, Chat joins them as a third tab on a phone.
const TABS = ["chat", "pending", "deliverables"];
const TAB_LABEL = { chat: "Chat", pending: "Inbox", deliverables: "Threads" };
const ALL = "__all__";
// An answered card stays out of Inbox until the feed stops listing it as blocked (or this long has passed).
const ANSWER_HOLD_MS = 60_000;

const ScopeSelect = (props) => (
  <Select label="Project scope" value={props.feed.repo() || ALL} onChange={(v) => props.onPick(v === ALL ? "" : v)} mono={Boolean(props.feed.repo())}
    options={[{ value: ALL, label: "All" }, ...(props.feed.data()?.repos ?? []).map((r) => ({ value: r.repo, label: r.repo, hint: r.blocked > 0 ? r.blocked : undefined }))]}
    icon={<Show when={props.feed.repo()} fallback={<Layers class="size-3.5 shrink-0 text-muted-foreground" />}><FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" /></Show>}
    class={cn("rounded-xl", props.ghost && "h-7.5 rounded-full bg-transparent px-2.5 text-[13px] font-medium hover:bg-muted max-lg:h-7.5", props.class)} />
);

const toggled = (s, k) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; };

export default function App() {
  const theme = createTheme(), feed = createFeed(), chat = createChat(), snz = createSnooze();
  const orch = createOrch(() => chat.repo);
  const wide = createMedia("(min-width: 1024px)"), tri = createMedia("(min-width: 1080px)");
  const [side, setSide] = createSignal(null);
  const sideOpen = () => wide() && (side() ?? tri());
  const [focus, setFocus] = createSignal(null);
  const [tab, setTabState] = createSignal(TABS.find((t) => location.hash === "#" + t || localStorage.getItem("loomr.tab") === t) ?? "pending");
  const setTab = (t) => { localStorage.setItem("loomr.tab", t); setTabState(t); };
  const [q, setQ] = createSignal(""), [peek, setPeek] = createSignal(null), [bodies, setBodies] = createSignal({});
  const [open, setOpen] = createSignal(new Set()), [busy, setBusy] = createSignal(false), [toast, setToast] = createSignal(null);
  const [groups, setGroups] = createSignal(new Set()), [quote, setQuote] = createSignal(null), [unfolded, setUnfolded] = createSignal(new Set());
  const [answered, setAnswered] = createSignal(new Map());
  const drafts = {};
  let started = false;
  const d = () => feed.data();

  // First Chat project: the remembered one, else the scoped repo; under All, the first repo with a live Herdr orchestrator.
  createEffect(d, (data) => {
    const remembered = untrack(() => chat.repo || feed.repo());
    if (started || !(remembered || data)) return;
    started = true;
    const fixed = remembered, fallback = () => data?.chat_repo || data?.repos[0]?.repo;
    if (fixed) return void chat.open(fixed);
    api("/api/orch/list").then((j) => (j.orchestrators ?? []).map((o) => o.repo).find((r) => REPO_RE.test(r ?? "")), () => null)
      .then((r) => { const pick = r || fallback(); if (pick) chat.open(pick); else started = false; });
  });
  createEffect(toast, (t) => { if (!t) return; const id = setTimeout(() => setToast(null), 4000); return () => clearTimeout(id); });
  // A fresh feed settles the optimistic answers: a thread it no longer lists as blocked leaves the hold.
  createEffect(() => [d(), answered()], ([data, held]) => {
    if (!data || !held.size) return;
    const still = new Set(livePending(data.threads ?? [], {}, Date.now()).map((t) => t.thread)), now = Date.now();
    const next = new Map([...held].filter(([th, at]) => still.has(th) && now - at < ANSWER_HOLD_MS));
    if (next.size !== held.size) setAnswered(next);
  });

  const notify = (ok, text) => setToast({ ok, text, at: Date.now() });
  async function deliver(to, path, body, done) {
    body.text = String(body.text ?? "").trim();
    if (!body.text || busy()) return false;
    setBusy(true); notify(true, "Sending → " + to);
    try { notify(true, done(await api(path, body))); delete drafts[to]; return true; }
    catch (err) { notify(false, "Failed " + (err.step || "http") + " → " + to + " · " + err.message); return false; }
    finally { setBusy(false); feed.reload(); }
  }
  const replied = (thread) => (j) => "Delivered → " + (j.sent || thread) + " · logged as your reply";
  const act = {
    get now() { return Date.parse(d()?.now ?? "") || Date.now(); },
    get bodies() { return bodies(); }, drafts, get busy() { return busy(); }, get open() { return open(); },
    peek: (id) => (wide() ? setFocus(id) : setPeek(id)), term: setPeek,
    toggle: (id) => setOpen((s) => toggled(s, id)),
    get snoozed() { return snz.map(); }, get groups() { return groups(); }, get unfolded() { return unfolded(); }, get answered() { return answered(); },
    // A compact Threads row opens into its full card; folding it again also closes its history.
    unfold: (id) => {
      const folding = unfolded().has(id);
      setUnfolded((s) => toggled(s, id));
      if (folding) setOpen((o) => { const m = new Set(o); m.delete(id); return m; });
    },
    toggleGroup: (k) => setGroups((s) => toggled(s, k)),
    showSnoozed: () => { setGroups((s) => new Set(s).add("snoozed")); setQ(""); setTab("deliverables"); },
    snooze: (t, ms, label) => { snz.snooze(t.thread, ms); notify(true, "Snoozed " + label + " → " + clip(t.title ?? t.thread, 24)); },
    unsnooze: (t) => { snz.unsnooze(t.thread); notify(true, "Back in Inbox → " + clip(t.title ?? t.thread, 24)); },
    cite: (t) => {
      if (!chat.repo) return notify(false, "Pick a project in Chat first, then quote");
      setFocus(null); if (!wide()) setTab("chat");
      setQuote({ text: quoteTextFor(t), at: Date.now() });
      notify(true, "Quoted into composer → " + clip(t.title ?? t.thread, 24));
    },
    async expand(id) {
      if (id in bodies()) return setBodies(({ [id]: _, ...rest }) => rest);
      try { const j = await api("/api/body?id=" + encodeURIComponent(id)); setBodies((b) => ({ ...b, [id]: j.body })); }
      catch (err) { notify(false, "Expand failed " + id + " · " + err.message); }
    },
    send: (thread, text) => deliver(thread, "/api/reply", { thread, text }, replied(thread)),
    // An Inbox answer (an option or a custom reply): the card leaves at once; a failed send brings it back with a toast.
    async answer(thread, text) {
      text = String(text ?? "").trim();
      if (!text) return false;
      setAnswered((m) => new Map(m).set(thread, Date.now()));
      try { notify(true, replied(thread)(await api("/api/reply", { thread, text }))); return true; }
      catch (err) {
        setAnswered((m) => { const n = new Map(m); n.delete(thread); return n; });
        notify(false, "Failed " + (err.step || "http") + " → " + thread + " · " + err.message);
        return false;
      } finally { feed.reload(); }
    },
    sendTerm: (id, text) => deliver(id, "/api/terminal/send", { id, text }, () => "Delivered → " + id),
    copy: (text) => copyText(text).then(() => notify(true, "Copied " + text), (err) => notify(false, "Copy failed · " + err.message)),
  };

  const threads = () => d()?.threads ?? [], events = () => d()?.events ?? {};
  const pending = createMemo(() => livePending(threads(), snz.map(), Date.now(), answered()).length);
  const away = () => (d()?.repos ?? []).filter((r) => r.repo !== feed.repo()).reduce((n, r) => n + r.blocked, 0);
  const wtab = () => (wide() && tab() === "chat" ? "pending" : tab());
  const pickRepo = (r) => { feed.setRepo(r); if (REPO_RE.test(r)) chat.pick(r); setFocus(null); };
  // Inbox and Threads each keep their own reading position per project (a tab switch, a trip to Chat and back).
  const board = createScroller(() => wtab() + ":" + (feed.repo() || ""));
  const Trigger = (p) => (
    <TabsTrigger value={p.t} active={(p.desk ? wtab() : tab()) === p.t} onSelect={setTab} class={p.class}>
      <span class="whitespace-nowrap">{TAB_LABEL[p.t]}</span>
      <Show when={p.t === "pending"}><Count n={pending()} alert /></Show>
    </TabsTrigger>
  );
  const chatView = () => <Chat chat={chat} orch={orch} repos={d()?.repos ?? []} quote={quote()} onQuoted={() => setQuote(null)} />;

  const Board = () => (
    <>
      <Show when={!wide() || wtab() === "deliverables"}>
        <div class="shrink-0 px-4.5 pt-1 pb-2">
          <div class="flex min-w-0 items-center gap-2">
            <Show when={!wide()}><ScopeSelect feed={feed} onPick={pickRepo} class={cn("shrink-0", wtab() === "deliverables" ? "w-[40%] max-w-44" : "max-w-56")} /></Show>
            <Show when={wtab() === "deliverables"}>
              <div class="relative min-w-0 flex-1">
                <Search class="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-dim" />
                <Input type="search" value={q()} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Search threads…" enterkeyhint="search" autocomplete="off" aria-label="Search threads"
                  class="h-8.5 rounded-xl pr-8 pl-8.5 text-[12.5px] [&::-webkit-search-cancel-button]:appearance-none max-lg:h-10 max-lg:text-sm" />
                <Show when={q()}><button type="button" onClick={() => setQ("")} aria-label="Clear search" class="absolute top-1/2 right-2 flex size-5.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-dim hover:bg-background hover:text-foreground"><X class="size-3" /></button></Show>
              </div>
            </Show>
          </div>
        </div>
      </Show>
      <ScrollArea ref={(el) => board.viewport(el)} class="min-h-0 flex-1">
        <div ref={(el) => board.content(el)} role="tabpanel" data-panel={wtab()} class="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3 px-2 pt-0.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <Show when={feed.error()}><div class="mx-2.5 flex min-w-0 items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-400"><AlertCircle class="size-4 shrink-0" /><span class="min-w-0 break-words">Feed read failed · {feed.error()}</span></div></Show>
          <Show when={d()} fallback={<For each={[0, 1, 2]}>{() => <Card class="flex flex-col gap-3 bg-transparent px-2.5 py-4"><div class="flex gap-2"><Skeleton class="h-5 w-16" /><Skeleton class="h-5 w-28" /></div><Skeleton class="h-4 w-3/4" /><Skeleton class="h-12 w-full" /></Card>}</For>}>
            <Show when={wtab() === "pending"} fallback={<Deliverables threads={threads()} events={events()} repo={feed.repo()} q={q()} act={act} />}>
              <Pending threads={threads()} events={events()} act={act} away={away()} />
            </Show>
          </Show>
        </div>
      </ScrollArea>
    </>
  );

  return (
    <div class="flex h-dvh w-full max-w-full min-w-0 flex-col overflow-hidden overflow-x-hidden bg-background pt-[env(safe-area-inset-top)]">
      <header class="flex h-12 min-w-0 shrink-0 items-center gap-2 overflow-x-hidden bg-background px-3 lg:px-3.5">
        <Show when={wide()}>
          <Button variant="ghost" size="icon-sm" class="-ml-1 rounded-full" onClick={() => setSide(!sideOpen())} aria-label={sideOpen() ? "Collapse sidebar" : "Expand sidebar"} aria-expanded={sideOpen() ? "true" : "false"} title={sideOpen() ? "Collapse sidebar" : "Expand sidebar"}>
            <Show when={sideOpen()} fallback={<PanelLeftOpen />}><PanelLeftClose /></Show>
          </Button>
        </Show>
        <div class="flex shrink-0 items-center gap-2">
          <div class="flex size-6 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Waypoints class="size-3.5" /></div>
          <span class="whitespace-nowrap text-[13.5px] font-semibold tracking-tight">Loomr</span>
        </div>
        <Show when={wide() && !sideOpen()}><span class="text-dim/50 select-none">/</span><ScopeSelect feed={feed} onPick={pickRepo} ghost class="max-w-44" /></Show>
        <Show when={wide() && sideOpen() && feed.repo()}>
          <span class="text-dim/50 select-none">/</span>
          <button type="button" onClick={() => pickRepo("")} title="Back to All" class="inline-flex h-7 max-w-40 cursor-pointer items-center gap-1 rounded-full px-2.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <span class="truncate">{feed.repo()}</span><X class="size-3 shrink-0 opacity-60" />
          </button>
        </Show>
        <div class="ml-auto flex shrink-0 items-center gap-1.5">
          <span id="count" class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 font-mono text-[11px] tabular-nums text-dim">
            <span class={cn("size-1.5 shrink-0 rounded-full", feed.error() ? "bg-rose-500" : d() ? "bg-emerald-500" : "bg-amber-500 animate-pulse")} />
            {feed.error() ? "ERR" : d() ? threads().length + " threads" : "Syncing"}
          </span>
          <Button variant="ghost" size="icon-sm" class="rounded-full" onClick={() => theme.toggle()} aria-label={theme.dark() ? "Light mode" : "Dark mode"} title={theme.dark() ? "Light mode" : "Dark mode"}>
            <Show when={theme.dark()} fallback={<Moon />}><Sun /></Show>
          </Button>
        </div>
      </header>

      <Show when={wide()} fallback={
        <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overflow-x-hidden bg-background">
          <TabsList class="shrink-0 gap-1.5 px-3 pb-1"><For each={TABS}>{(t) => <Trigger t={t} class="flex-1" />}</For></TabsList>
          <Show when={tab() === "chat"} fallback={<Board />}><div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">{chatView()}</div></Show>
        </div>
      }>
        <div data-cols={sideOpen() ? 3 : 2} class={cn("grid min-h-0 flex-1 overflow-hidden", sideOpen() ? "grid-cols-[clamp(212px,18vw,248px)_minmax(0,1fr)_clamp(352px,31vw,432px)]" : "grid-cols-[minmax(0,1fr)_clamp(380px,36vw,456px)]")}>
          <Show when={sideOpen()}><Sidebar data={d()} repo={feed.repo()} chat={chat} orch={orch} focus={focus()} setFocus={setFocus} pickRepo={pickRepo} /></Show>
          <div class={cn("flex min-h-0 min-w-0 flex-col overflow-x-hidden border-r border-border bg-background", sideOpen() && "rounded-tl-2xl")}>
            <Show when={focus()} keyed fallback={chatView()}>{(id) => <WorkerView id={id} data={d()} onBack={() => setFocus(null)} act={act} />}</Show>
          </div>
          <div class="flex min-h-0 min-w-0 flex-col overflow-hidden bg-background">
            <TabsList class="shrink-0 px-4"><For each={TABS.slice(1)}>{(t) => <Trigger t={t} desk />}</For></TabsList>
            <Board />
          </div>
        </div>
      </Show>

      <TerminalSheet id={peek()} onClose={() => setPeek(null)} />
      <For each={toast() ? [toast()] : []}>{(t) => (
        <div role="status" aria-live="polite" class="fixed bottom-24 left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-card px-4 py-2 text-[13px] shadow-[0_6px_24px_rgba(0,0,0,0.10)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] animate-in fade-in-0 slide-in-from-bottom-2 lg:top-2 lg:bottom-auto lg:px-3.5 lg:py-1.5 lg:text-xs lg:slide-in-from-top-1">
          <Show when={t.ok} fallback={<AlertCircle class="size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />}><CheckCircle2 class="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /></Show>
          <span class="min-w-0 truncate">{t.text}</span>
        </div>
      )}</For>
    </div>
  );
}
