import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FolderGit2, Layers, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, Waypoints, X } from "lucide-react";
import { clip, quoteTextFor } from "../../mods/spec01-panel/panel.js";
import { Badge, Button, Card, Input, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton, Tabs, TabsList, TabsTrigger, cn } from "./ui.jsx";
import { Count } from "./bits.jsx";
import { Chat } from "./chat.jsx";
import { Deliverables, Pending, TerminalSheet, livePending } from "./work.jsx";
import { REPO_RE, Sidebar, WorkerView } from "./herd.jsx";
import { api, copyText, useChat, useFeed, useMedia, useOrch, useSnooze, useTheme } from "./data.js";

// Same mental model as Herdr's right column: Inbox | Threads on a desk, Chat joins them as a third tab on a phone.
const TABS = ["chat", "pending", "deliverables"];
const TAB_LABEL = { chat: "Chat", pending: "Inbox", deliverables: "Threads" };
const ALL = "__all__";

const ScopeSelect = ({ feed, onPick, className, ghost = false }) => (
  <Select value={feed.repo || ALL} onValueChange={(v) => onPick(v === ALL ? "" : v)}>
    <SelectTrigger aria-label="Project scope" className={cn("rounded-xl", ghost && "h-7.5 rounded-full bg-transparent px-2.5 text-[13px] font-medium hover:bg-muted", className)}>
      {feed.repo ? <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" /> : <Layers className="size-3.5 shrink-0 text-muted-foreground" />}
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      <SelectItem value={ALL}>All</SelectItem>
      {(feed.data?.repos ?? []).map((r) => (
        <SelectItem key={r.repo} value={r.repo}><span className="font-mono text-[12.5px]">{r.repo}</span>{r.blocked > 0 && <Badge variant="destructive" className="ml-1.5 h-4 px-1 font-mono tabular-nums">{r.blocked}</Badge>}</SelectItem>
      ))}
    </SelectContent>
  </Select>
);

export default function App() {
  const theme = useTheme(), feed = useFeed(), chat = useChat(), orch = useOrch(chat.repo), snz = useSnooze();
  const wide = useMedia("(min-width: 1024px)"), tri = useMedia("(min-width: 1080px)");
  const [side, setSide] = useState(null), sideOpen = wide && (side ?? tri);
  const [focus, setFocus] = useState(null);
  const [tab, setTabState] = useState(() => TABS.find((t) => location.hash === "#" + t || localStorage.getItem("loomr.tab") === t) ?? "pending");
  const setTab = (t) => { localStorage.setItem("loomr.tab", t); setTabState(t); };
  const [q, setQ] = useState(""), [peek, setPeek] = useState(null), [bodies, setBodies] = useState({});
  const [open, setOpen] = useState(() => new Set()), [busy, setBusy] = useState(false), [toast, setToast] = useState(null);
  const [groups, setGroups] = useState(() => new Set()), [quote, setQuote] = useState(null), [unfolded, setUnfolded] = useState(() => new Set());
  const drafts = useRef({}).current, started = useRef(false), d = feed.data;

  // First Chat project: the remembered one, else the scoped repo; under All, the first repo with a live Herdr orchestrator.
  useEffect(() => {
    if (started.current || !(chat.repo || d)) return;
    started.current = true;
    const fixed = chat.repo || feed.repo, fallback = () => d?.chat_repo || d?.repos[0]?.repo;
    if (fixed) return chat.open(fixed);
    api("/api/orch/list").then((j) => (j.orchestrators ?? []).map((o) => o.repo).find((r) => REPO_RE.test(r ?? "")), () => null)
      .then((r) => { const pick = r || fallback(); if (pick) chat.open(pick); else started.current = false; });
  }, [d]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

  const notify = (ok, text) => setToast({ ok, text, at: Date.now() });
  async function deliver(to, path, body, done) {
    body.text = String(body.text ?? "").trim();
    if (!body.text || busy) return false;
    setBusy(true); notify(true, "Sending → " + to);
    try { notify(true, done(await api(path, body))); delete drafts[to]; return true; }
    catch (err) { notify(false, `Failed ${err.step || "http"} → ${to} · ${err.message}`); return false; }
    finally { setBusy(false); feed.reload(); }
  }
  const act = {
    now: Date.parse(d?.now ?? "") || Date.now(), bodies, drafts, busy, open, peek: wide ? setFocus : setPeek, term: setPeek,
    toggle: (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }),
    snoozed: snz.map, groups, unfolded,
    // A compact Threads row opens into its full card; folding it again also closes its history.
    unfold: (id) => {
      const folding = unfolded.has(id);
      setUnfolded((s) => { const n = new Set(s); folding ? n.delete(id) : n.add(id); return n; });
      if (folding) setOpen((o) => { const m = new Set(o); m.delete(id); return m; });
    },
    toggleGroup: (k) => setGroups((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }),
    showSnoozed: () => { setGroups((s) => new Set(s).add("snoozed")); setQ(""); setTab("deliverables"); },
    snooze: (t, ms, label) => { snz.snooze(t.thread, ms); notify(true, `Snoozed ${label} → ${clip(t.title ?? t.thread, 24)}`); },
    unsnooze: (t) => { snz.unsnooze(t.thread); notify(true, "Back in Inbox → " + clip(t.title ?? t.thread, 24)); },
    cite: (t) => {
      if (!chat.repo) return notify(false, "Pick a project in Chat first, then quote");
      setFocus(null); if (!wide) setTab("chat");
      setQuote({ text: quoteTextFor(t), at: Date.now() });
      notify(true, "Quoted into composer → " + clip(t.title ?? t.thread, 24));
    },
    async expand(id) {
      if (id in bodies) return setBodies(({ [id]: _, ...rest }) => rest);
      try { const j = await api("/api/body?id=" + encodeURIComponent(id)); setBodies((b) => ({ ...b, [id]: j.body })); }
      catch (err) { notify(false, `Expand failed ${id} · ${err.message}`); }
    },
    send: (thread, text) => deliver(thread, "/api/reply", { thread, text }, (j) => `Delivered → ${j.sent || thread} · logged as your reply`),
    sendTerm: (id, text) => deliver(id, "/api/terminal/send", { id, text }, () => "Delivered → " + id),
    copy: (text) => copyText(text).then(() => notify(true, "Copied " + text), (err) => notify(false, "Copy failed · " + err.message)),
  };

  const threads = d?.threads ?? [], events = d?.events ?? {}, pending = livePending(threads, snz.map, Date.now()).length;
  const away = (d?.repos ?? []).filter((r) => r.repo !== feed.repo).reduce((n, r) => n + r.blocked, 0);
  const wtab = wide && tab === "chat" ? "pending" : tab;
  const pickRepo = (r) => { feed.setRepo(r); if (REPO_RE.test(r)) chat.pick(r); setFocus(null); };
  const trigger = (t) => (
    <TabsTrigger key={t} value={t} data-tab={t}>
      <span className="whitespace-nowrap">{TAB_LABEL[t]}</span>
      {t === "pending" && <Count n={pending} alert />}
    </TabsTrigger>
  );

  const board = (
    <>
      {(!wide || wtab === "deliverables") && (
        <div className="shrink-0 px-4.5 pt-1 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            {!wide && <ScopeSelect feed={feed} onPick={pickRepo} className={cn("shrink-0", wtab === "deliverables" ? "w-[40%] max-w-44" : "max-w-56")} />}
            {wtab === "deliverables" && (
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-dim" />
                <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search threads…" enterKeyHint="search" autoComplete="off" aria-label="Search threads"
                  className="h-8.5 rounded-xl pr-8 pl-8.5 text-[12.5px] [&::-webkit-search-cancel-button]:appearance-none max-lg:h-10 max-lg:text-sm" />
                {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute top-1/2 right-2 flex size-5.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-dim hover:bg-background hover:text-foreground"><X className="size-3" /></button>}
              </div>
            )}
          </div>
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3 px-2 pt-0.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {feed.error && <div className="mx-2.5 flex min-w-0 items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-400"><AlertCircle className="size-4 shrink-0" /><span className="min-w-0 break-words">Feed read failed · {feed.error}</span></div>}
          {!d ? [0, 1, 2].map((i) => <Card key={i} className="flex flex-col gap-3 bg-transparent px-2.5 py-4"><div className="flex gap-2"><Skeleton className="h-5 w-16" /><Skeleton className="h-5 w-28" /></div><Skeleton className="h-4 w-3/4" /><Skeleton className="h-12 w-full" /></Card>)
            : wtab === "pending" ? <Pending threads={threads} events={events} act={act} away={away} />
            : <Deliverables threads={threads} events={events} repo={feed.repo} q={q} act={act} />}
        </div>
      </ScrollArea>
    </>
  );

  return (
    <div className="flex h-dvh w-full max-w-full min-w-0 flex-col overflow-hidden overflow-x-hidden bg-background pt-[env(safe-area-inset-top)]">
      <header className="flex h-12 min-w-0 shrink-0 items-center gap-2 overflow-x-hidden bg-background px-3 lg:px-3.5">
        {wide && <Button variant="ghost" size="icon-sm" className="-ml-1 rounded-full" onClick={() => setSide(!sideOpen)} aria-label={sideOpen ? "Collapse sidebar" : "Expand sidebar"} aria-expanded={sideOpen} title={sideOpen ? "Collapse sidebar" : "Expand sidebar"}>{sideOpen ? <PanelLeftClose /> : <PanelLeftOpen />}</Button>}
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex size-6 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Waypoints className="size-3.5" /></div>
          <span className="whitespace-nowrap text-[13.5px] font-semibold tracking-tight">Loomr</span>
        </div>
        {wide && !sideOpen && <><span className="text-dim/50 select-none">/</span><ScopeSelect feed={feed} onPick={pickRepo} ghost className="max-w-44" /></>}
        {wide && sideOpen && feed.repo && (
          <><span className="text-dim/50 select-none">/</span>
          <button type="button" onClick={() => pickRepo("")} title="Back to All" className="inline-flex h-7 max-w-40 cursor-pointer items-center gap-1 rounded-full px-2.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <span className="truncate">{feed.repo}</span><X className="size-3 shrink-0 opacity-60" />
          </button></>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span id="count" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 font-mono text-[11px] tabular-nums text-dim">
            <span className={cn("size-1.5 shrink-0 rounded-full", feed.error ? "bg-rose-500" : d ? "bg-emerald-500" : "bg-amber-500 animate-pulse")} />
            {feed.error ? "ERR" : d ? threads.length + " threads" : "Syncing"}
          </span>
          <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={theme.toggle} aria-label={theme.dark ? "Light mode" : "Dark mode"} title={theme.dark ? "Light mode" : "Dark mode"}>{theme.dark ? <Sun /> : <Moon />}</Button>
        </div>
      </header>

      {wide ? (
        <div data-cols={sideOpen ? 3 : 2} className={cn("grid min-h-0 flex-1 overflow-hidden", sideOpen ? "grid-cols-[clamp(212px,18vw,248px)_minmax(0,1fr)_clamp(352px,31vw,432px)]" : "grid-cols-[minmax(0,1fr)_clamp(380px,36vw,456px)]")}>
          {sideOpen && <Sidebar data={d} repo={feed.repo} chat={chat} orch={orch} focus={focus} setFocus={setFocus} pickRepo={pickRepo} />}
          <div className={cn("flex min-h-0 min-w-0 flex-col overflow-x-hidden border-r border-border bg-background", sideOpen && "rounded-tl-2xl")}>
            {focus ? <WorkerView id={focus} data={d} onBack={() => setFocus(null)} act={act} /> : <Chat chat={chat} orch={orch} repos={d?.repos ?? []} quote={quote} onQuoted={() => setQuote(null)} />}
          </div>
          <Tabs value={wtab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-background">
            <TabsList className="shrink-0 px-4">{TABS.slice(1).map(trigger)}</TabsList>{board}
          </Tabs>
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overflow-x-hidden bg-background">
          <TabsList className="shrink-0 gap-1.5 px-3 pb-1">{TABS.map((t) => <TabsTrigger key={t} value={t} data-tab={t} className="flex-1"><span className="whitespace-nowrap">{TAB_LABEL[t]}</span>{t === "pending" && <Count n={pending} alert />}</TabsTrigger>)}</TabsList>
          {tab === "chat" ? <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background"><Chat chat={chat} orch={orch} repos={d?.repos ?? []} quote={quote} onQuoted={() => setQuote(null)} /></div> : board}
        </Tabs>
      )}

      <TerminalSheet id={peek} onClose={() => setPeek(null)} />
      {toast && (
        <div role="status" aria-live="polite" key={toast.at} className="fixed bottom-24 left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-card px-4 py-2 text-[13px] shadow-[0_6px_24px_rgba(0,0,0,0.10)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] animate-in fade-in-0 slide-in-from-bottom-2 lg:top-2 lg:bottom-auto lg:px-3.5 lg:py-1.5 lg:text-xs lg:slide-in-from-top-1">
          {toast.ok ? <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <AlertCircle className="size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />}
          <span className="min-w-0 truncate">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
