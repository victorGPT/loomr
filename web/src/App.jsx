import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { Check, FolderGit2, Layers, ListTree, Menu, Moon, PanelLeftOpen, RotateCw, Search, Settings, Sun, X } from "./icons.jsx";
import { clip, isPending, quoteTextFor } from "../../core/view.js";
import { Drawer, ScrollArea, Select, Skeleton, TabsList, TabsTrigger, cn } from "./ui.jsx";
import { Chat } from "./chat.jsx";
import { Deliverables, Pending, TerminalSheet, livePending } from "./work.jsx";
import { REPO_RE, Sidebar, WorkerView } from "./herd.jsx";
import { api, write, copyText, questionPin, createChat, createFeed, createMedia, createOrch, createOrchs, createOutline, createSnooze, createTheme, createThreadEvents, createThreadRows } from "./data.js";
import { OUTLINE_KEYS, Outline } from "./outline.jsx";
import { leadsOf, readSide, writeSide } from "./rail.js";
import { createTree, without } from "./tree.js";
import { threadRefs } from "../../core/outline.js";
import { createScroller } from "./scroll.js";
import { SettingsSheet } from "./settings.jsx";

// Same mental model as Herdr's right column: Inbox | Threads | Outline on a desk; on a phone Chat joins Inbox | Threads, and
// the Outline is a view of its own behind the top bar's Outline button.
const TABS = ["chat", "pending", "deliverables"];
const DESK_TABS = ["pending", "deliverables", "outline"];
const TAB_LABEL = { chat: "Chat", pending: "Inbox", deliverables: "Threads", outline: "Outline" };
const ALL = "__all__";
// An answered card stays out of Inbox until the feed stops listing it as blocked (or this long has passed).
const ANSWER_HOLD_MS = 60_000;
// The expanded texts kept: past that many, the one opened longest ago folds again.
const BODIES_KEPT = 32;

const ScopeSelect = (props) => (
  <Select label="Project scope" value={props.feed.repo() || ALL} onChange={(v) => props.onPick(v === ALL ? "" : v)} mono={Boolean(props.feed.repo()) && props.label(props.feed.repo()) === props.feed.repo()}
    options={[{ value: ALL, label: "All" }, ...(props.feed.data()?.repos ?? []).map((r) => ({ value: r.repo, label: props.label(r.repo), hint: r.blocked > 0 ? r.blocked : undefined }))]}
    icon={<Show when={props.feed.repo()} fallback={<Layers class="size-3.5 shrink-0 text-ink-3" />}><FolderGit2 class="size-3.5 shrink-0 text-ink-3" /></Show>}
    class={cn("h-8 rounded-[10px] bg-transparent px-2.5 text-[12.5px] font-[560] text-ink-2 hover:bg-soft hover:text-ink", props.class)} />
);

const toggled = (s, k) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; };

export default function App() {
  const theme = createTheme(), feed = createFeed(), chat = createChat(), snz = createSnooze();
  const orch = createOrch(() => chat.repo, () => feed.all()?.terminals ?? (feed.error() ? [] : null));
  const wide = createMedia("(min-width: 1024px)"), tri = createMedia("(min-width: 1080px)");
  const [side, setSideState] = createSignal(readSide(localStorage));
  const setSide = (on) => { writeSide(localStorage, on); setSideState(on); };
  const sideOpen = () => wide() && (side() ?? tri());
  // What the middle column shows instead of the Chat: a live agent's address, or { id, thread } for a settled thread's gone terminal.
  // The object matches no rail row, and the thread it names is the one that was clicked, whoever else ran on that terminal id.
  const [focus, setFocus] = createSignal(null);
  const tree = createTree({ feed, chat, orch, orchs: createOrchs(), focus, setFocus, valid: (r) => REPO_RE.test(r) });
  const [tab, setTabState] = createSignal([...TABS, "outline"].find((t) => location.hash === "#" + t || localStorage.getItem("loomr.tab") === t) ?? "pending");
  const setTab = (t) => { localStorage.setItem("loomr.tab", t); setTabState(t); };
  const [q, setQ] = createSignal(""), [peek, setPeek] = createSignal(null), [bodies, setBodies] = createSignal({});
  // sending: the threads (or terminal ids) with a send on its way. One per target: a send to A never holds B.
  const [open, setOpen] = createSignal(new Set()), [sending, setSending] = createSignal(new Set()), [toast, setToast] = createSignal(null);
  const [groups, setGroups] = createSignal(new Set()), [quote, setQuote] = createSignal(null), [unfolded, setUnfolded] = createSignal(new Set());
  const [answered, setAnswered] = createSignal(new Map()), [drawer, setDrawer] = createSignal(false);
  // thread -> why its last Dismiss failed, shown on its card until the next try.
  const [dismissErr, setDismissErr] = createSignal({});
  const [refreshing, setRefreshing] = createSignal(false), [settings, setSettings] = createSignal(false);
  let search;
  const drafts = {};
  let started = false;
  const d = () => feed.data();

  // The Outline: on a desk a right-rail tab, or expanded into the middle column (720px; the Chat stays mounted behind it); on a
  // phone a view of its own. One per workspace: it follows the active one (the scope; under All the Chat's project; else the
  // first repo), as Inbox and Threads do. A feed write re-reads it; while a line waits for the idle pull, so does a terminal that
  // changed and the minute, so the line shows as sent once it is.
  const outline = createOutline(() => feed.repo() || chat.repo || feed.all()?.repos?.[0]?.repo || "");
  const [expanded, setExpandedState] = createSignal(localStorage.getItem("loomr.outline.expand") === "1");
  const setExpanded = (on) => { localStorage.setItem("loomr.outline.expand", on ? "1" : "0"); setExpandedState(on); };
  // phoneOutline: the phone's Outline view is open. autofocus: the human opened the Outline (not a reload landing on its tab).
  const [phoneOutline, setPhoneOutline] = createSignal(false), [autofocus, setAutofocus] = createSignal(false);
  let outlineHandle = null;
  const closeOutline = () => { outline.save(); setPhoneOutline(false); };
  // Expanding moves the Outline out of the rail, which falls back to Inbox; docking puts it back in the rail as its tab.
  const expandOutline = (on) => {
    setAutofocus(true);
    if (on) { if (tab() === "outline") setTab("pending"); setExpanded(true); }
    else { setExpanded(false); setTab("outline"); }
  };
  // ⌘⇧D: to the Outline, wherever it is, with the keys in it.
  const jumpOutline = () => {
    setAutofocus(true);
    if (!wide()) { setPhoneOutline(true); return; }
    if (!expanded() && tab() !== "outline") return setTab("outline");
    outlineHandle?.focus();
  };
  let read = null;
  createEffect(() => [feed.rows(), feed.lane(), feed.now()], ([rows]) => {
    if (!rows || (rows === read && !untrack(outline.queued))) return;
    read = rows;
    outline.refresh();
  });
  // The threads its lines name, also the settled ones the feed does not carry.
  const refRows = createThreadRows(feed, () => {
    const here = new Set((feed.all()?.threads ?? []).map((t) => t.thread));
    return feed.all() ? threadRefs((outline.tree() ?? []).map((n) => n.text).join("\n")).filter((id) => !here.has(id)) : [];
  });
  const refThreads = createMemo(() => [...(feed.all()?.threads ?? []), ...refRows()]);

  // First Chat project: the remembered one, else the scoped repo; under All, the first repo with a live Herdr agent, a real Lead first.
  createEffect(d, (data) => {
    const remembered = untrack(() => chat.repo || feed.repo());
    if (started || !(remembered || data)) return;
    started = true;
    const fixed = remembered, fallback = () => data?.chat_repo || data?.repos[0]?.repo;
    if (fixed) return void chat.open(fixed);
    api("/api/orch/list").then((j) => leadsOf(j.orchestrators ?? [], data?.terminals ?? []).map((o) => o.repo).find((r) => REPO_RE.test(r ?? "")), () => null)
      .then((r) => { const pick = r || fallback(); if (pick) chat.open(pick); else started = false; });
  });
  onSettled(() => {
    const key = (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.code === "KeyD" || e.key === "d" || e.key === "D")) {
        if (document.querySelector('[aria-modal="true"]')) return;
        e.preventDefault();
        return jumpOutline();
      }
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const el = document.activeElement;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      setTab("deliverables");
      requestAnimationFrame(() => search?.focus());
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  createEffect(toast, (t) => { if (!t) return; const id = setTimeout(() => setToast(null), 4000); return () => clearTimeout(id); });
  // A fresh feed settles the optimistic answers: a thread it no longer lists as blocked leaves the hold. It reads the whole feed:
  // the Chat can answer for a project outside the Inbox scope.
  createEffect(() => [feed.all(), answered()], ([data, held]) => {
    if (!data || !held.size) return;
    const still = new Set(livePending(data.threads ?? [], {}, Date.now()).map((t) => t.thread)), now = Date.now();
    const next = new Map([...held].filter(([th, at]) => still.has(th) && now - at < ANSWER_HOLD_MS));
    if (next.size !== held.size) setAnswered(next);
  });

  const notify = (ok, text) => setToast({ ok, text, at: Date.now() });
  const hold = (to, on) => setSending((s) => { const n = new Set(s); if (on) n.add(to); else n.delete(to); return n; });
  // A second send to the same target while one is on its way says so (the caller keeps the text); never a silent drop.
  const held = (to) => { if (!sending().has(to)) return false; notify(false, "Still sending the last message → " + to); return true; };
  const failed = (to, err) => "Failed " + (err.step || "http") + " → " + to + " · " + err.message;
  // The text reached the terminal but the log write failed (err.sent): delivered, so no resend that would give it twice.
  const unlogged = (err) => "Delivered → " + err.sent + " · not logged: " + err.message;
  async function deliver(to, post, body, done) {
    body.text = String(body.text ?? "").trim();
    if (!body.text || held(to)) return false;
    hold(to, true); notify(true, "Sending → " + to);
    try { notify(true, done(await post(body))); delete drafts[to]; return true; }
    catch (err) {
      if (err.sent) { notify(false, unlogged(err)); delete drafts[to]; return true; }
      notify(false, failed(to, err)); return false;
    }
    finally { hold(to, false); feed.reload(); }
  }
  const replied = (thread) => (j) => "Delivered → " + (j.sent || thread) + " · logged as your reply";
  // A history that fell out of the kept ones closes: opening it again reads it again.
  const history = createThreadEvents((id) => setOpen((s) => without(s, id)));
  const act = {
    get now() { return feed.now(); },
    history,
    get bodies() { return bodies(); }, drafts, sending: (to) => sending().has(to), get open() { return open(); },
    peek: (id) => (wide() ? setFocus(id) : setPeek(id)), term: setPeek,
    get wide() { return wide(); },
    past: (thread, id) => { if (wide()) setFocus({ id, thread }); },
    toggle: (id) => setOpen((s) => toggled(s, id)),
    get snoozed() { return snz.map(); }, get groups() { return groups(); }, get unfolded() { return unfolded(); }, get answered() { return answered(); }, get dismissErr() { return dismissErr(); },
    // A compact Threads row opens into its full card; folding it again also closes its history.
    unfold: (id) => {
      const folding = unfolded().has(id);
      setUnfolded((s) => toggled(s, id));
      if (folding) setOpen((o) => without(o, id));
    },
    toggleGroup: (k) => setGroups((s) => toggled(s, k)),
    showSnoozed: () => { setGroups((s) => new Set(s).add("snoozed")); setQ(""); setTab("deliverables"); },
    snooze: (t, ms, label) => { snz.snooze(t.thread, ms); notify(true, "Snoozed " + label + " → " + clip(t.title ?? t.thread, 24)); },
    unsnooze: (t) => { snz.unsnooze(t.thread); notify(true, "Back in Inbox → " + clip(t.title ?? t.thread, 24)); },
    // True once the quote is in the composer; the button that was clicked says so, no toast.
    cite: (t) => {
      if (!chat.repo) { notify(false, "Pick a project in Chat first, then quote"); return false; }
      setFocus(null); if (!wide()) setTab("chat");
      setQuote({ text: quoteTextFor(t), at: Date.now() });
      return true;
    },
    async expand(id) {
      if (id in bodies()) return setBodies(({ [id]: _, ...rest }) => rest);
      try { const j = await api("/api/body?id=" + encodeURIComponent(id)); setBodies((b) => Object.fromEntries([...Object.entries(b), [id, j.body]].slice(-BODIES_KEPT))); }
      catch (err) { notify(false, "Expand failed " + id + " · " + err.message); }
    },
    send: (thread, text) => deliver(thread, (b) => write("/api/reply", b), { thread, text }, replied(thread)),
    // An Inbox answer (an option or a custom reply): the card leaves at once; a failed send brings it back with a toast. The
    // answer names the question it saw (its blocked event and head): if the thread asks something else by now, serve refuses it
    // (409 stale) and the reload shows the new question.
    async answer(t, text) {
      const thread = t.thread;
      text = String(text ?? "").trim();
      if (!text || held(thread)) return false;
      hold(thread, true);
      setAnswered((m) => new Map(m).set(thread, Date.now()));
      try { notify(true, replied(thread)(await write("/api/reply", { thread, text, ...questionPin(t) }))); return true; }
      catch (err) {
        if (err.sent) { notify(false, unlogged(err)); return true; }
        setAnswered((m) => { const n = new Map(m); n.delete(thread); return n; });
        notify(false, err.stale ? "Not sent → " + thread + " · the question changed, here is the new one (" + err.message + ")" : failed(thread, err));
        return false;
      } finally { hold(thread, false); feed.reload(); }
    },
    // Dismiss an obsolete card: it leaves Chat and Inbox at once, like an answer; serve logs a human decision that approves
    // nothing and wakes nobody. A failed one brings the card back with the reason on it.
    async dismiss(t) {
      const thread = t.thread;
      if (held(thread)) return false;
      hold(thread, true);
      setDismissErr(({ [thread]: _, ...rest }) => rest);
      setAnswered((m) => new Map(m).set(thread, Date.now()));
      try { await write("/api/reply", { thread, dismiss: true, ...questionPin(t) }); notify(true, "Dismissed → " + clip(t.title ?? thread, 24)); return true; }
      catch (err) {
        setAnswered((m) => { const n = new Map(m); n.delete(thread); return n; });
        setDismissErr((m) => ({ ...m, [thread]: "Dismiss failed · " + (err.stale ? "the question changed, here is the new one" : err.message) }));
        return false;
      } finally { hold(thread, false); feed.reload(); }
    },
    // A ruling on a workspace question (work.jsx WorkspaceCard), pinned to the rev the card shows: the card leaves at once; a
    // refused one (409 stale: ruled on, declined or lapsed since) comes back with the reason, and the reload shows what stands.
    async workspace(t, verdict) {
      const thread = t.thread, w = t.workspace;
      if (!w?.rev || held(thread)) return false;
      hold(thread, true);
      setAnswered((m) => new Map(m).set(thread, Date.now()));
      try { await write("/api/reply", { thread, workspace: verdict, rev: w.rev }); notify(true, (verdict === "confirm" ? "Confirmed → " : "Declined → ") + clip(w.slug, 24)); return true; }
      catch (err) {
        setAnswered((m) => { const n = new Map(m); n.delete(thread); return n; });
        notify(false, err.stale ? "Not sent → " + thread + " · the question changed (" + err.message + ")" : failed(thread, err));
        return false;
      } finally { hold(thread, false); feed.reload(); }
    },
    toInbox: (t) => {
      setFocus(null); setTab("pending");
      setTimeout(() => {
        const el = document.querySelector('[data-pending-card="' + CSS.escape(t.thread) + '"]');
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        el?.focus?.({ preventScroll: true });
      }, 80);
    },
    sendTerm: (id, text) => deliver(id, (b) => api("/api/terminal/send", b), { id, text }, () => "Delivered → " + id),
    copy: (text) => copyText(text).then(() => notify(true, "Copied " + text), (err) => notify(false, "Copy failed · " + err.message)),
  };

  const threads = () => d()?.threads ?? [];
  const pending = createMemo(() => livePending(threads(), snz.map(), Date.now(), answered()).length);
  const away = () => (d()?.repos ?? []).filter((r) => r.repo !== feed.repo()).reduce((n, r) => n + r.blocked, 0);
  // rail: the desk's right-rail tab (Chat lives in the middle; an expanded Outline too). wtab: the board shown, Inbox or Threads.
  const rail = () => (tab() === "chat" || (tab() === "outline" && expanded()) ? "pending" : tab());
  const wtab = () => (tab() === "outline" || (wide() && tab() === "chat") ? "pending" : tab());
  const railOutline = () => wide() && rail() === "outline";
  // Inbox and Threads each keep their own reading position per project (a tab switch, a trip to Chat and back).
  const board = createScroller(() => wtab() + ":" + (feed.repo() || ""));
  const Trigger = (p) => (
    <TabsTrigger value={p.t} active={(p.desk ? rail() : wtab()) === p.t} onSelect={(t) => (t !== "outline" ? setTab(t) : expanded() ? expandOutline(false) : (setAutofocus(true), setTab(t)))} class={p.class}>
      <span class="whitespace-nowrap">{TAB_LABEL[p.t]}</span>
      <Show when={p.t === "pending" && pending()}><span class="seg-n inline-flex items-center gap-1"><span class="dot red" />{pending()}</span></Show>
      <Show when={p.t === "outline" && outline.queued()}><span class="dot hollow" aria-label={outline.queued() + " queued"} /></Show>
    </TabsTrigger>
  );
  const expandBtn = () => (
    <Show when={wide() && !sideOpen()}>
      <button type="button" class="icon-btn -ml-1 mr-1" onClick={() => setSide(true)} aria-label="Expand sidebar" aria-expanded="false" title="Expand sidebar"><PanelLeftOpen /></button>
    </Show>
  );
  // The desk's columns: sidebar? | middle (the Chat, a worker, or the expanded Outline) | right rail.
  const cols = () => (sideOpen() ? 3 : 2);
  const grid = () => (sideOpen() ? "grid-cols-[clamp(224px,17.5vw,252px)_minmax(0,1fr)_clamp(360px,30vw,428px)]" : "grid-cols-[minmax(0,1fr)_clamp(360px,36vw,420px)]");
  const chatThreads = createMemo(() => (feed.all()?.threads ?? []).filter((t) => t.repo === chat.repo));
  const chatView = () => <Chat chat={chat} orch={orch} threads={chatThreads()} act={act} repos={d()?.repos ?? []} label={tree.label} quote={quote()} onQuoted={() => setQuote(null)} lead={expandBtn()} phone={!wide()} picker={wide() && !sideOpen()} />;
  const center = () => <Show when={focus()} keyed fallback={chatView()}>{(f) => <WorkerView id={f.id ?? f} thread={f.thread} data={feed.all()} onBack={() => setFocus(null)} act={act} lead={expandBtn()} />}</Show>;
  // The phone's one project label: over the Chat the project it talks to (the scope may be All), elsewhere the scope.
  const here = () => { const r = (tab() === "chat" && !focus() && chat.repo) || feed.repo(); return r ? tree.label(r) : "All"; };
  const themeBtn = () => (
    <button type="button" class="icon-btn max-lg:size-10" onClick={() => theme.toggle()} aria-label={theme.dark() ? "Light mode" : "Dark mode"} title={theme.dark() ? "Light mode" : "Dark mode"}>
      <Show when={theme.dark()} fallback={<Moon />}><Sun /></Show>
    </button>
  );
  // Settings: in the sidebar's footer on a desk (the rail's top row while the sidebar is shut), in the top bar on a phone, where
  // it takes the theme toggle's place and the sheet carries the toggle instead.
  const settingsBtn = () => (
    <button type="button" data-settings-open class="icon-btn max-lg:size-10" onClick={() => setSettings(true)} aria-label="Settings" title="Settings \u00b7 Lead, Workers and Autonomous fleet"><Settings /></button>
  );
  const sidebar = (extra) => <Sidebar data={feed.all()} scoped={d()} error={feed.error()} repo={feed.repo()} chat={chat} orch={orch} tree={tree} onSettings={() => setSettings(true)} {...extra} />;
  const outlineBtn = () => (
    <button type="button" data-outline-open class="icon-btn max-lg:size-10" onClick={() => jumpOutline()} aria-label="Outline" title={"Outline \u00b7 " + OUTLINE_KEYS}>
      <span class="relative flex"><ListTree /><Show when={outline.queued()}><span class="dot hollow absolute -top-0.5 -right-1" /></Show></span>
    </button>
  );
  // A thread chip in the Outline opens that thread where the human reads threads: its agent (or its settled history) in the
  // middle column on a desk (an expanded Outline docks to make room), its Inbox card (blocked) or its row in Threads on a phone.
  const openThread = (t) => {
    if (!wide()) {
      closeOutline();
      if (isPending(t)) return act.toInbox(t);
      setFocus(null); setTab("deliverables"); setQ(t.thread);
      return;
    }
    if (expanded()) expandOutline(false);
    if (feed.repo() && feed.repo() !== t.repo) tree.scope(t.repo);
    const live = t.terminal && (feed.all()?.terminals ?? []).some((x) => x.address === t.terminal);
    setFocus(live ? t.terminal : { id: t.terminal || t.thread, thread: t.thread });
  };
  const openLead = (repo, terminal) => {
    if (!wide()) closeOutline();
    else if (expanded()) expandOutline(false);
    setFocus(null);
    tree.pickOrch(repo, terminal || null);
    if (!wide()) setTab("chat");
  };
  // Configure with Lead (Settings): the sheet closes, the Chat opens, and the server hands the live Lead a CONFIG request (POST
  // /api/config/handoff: the Chat's own Lead, else the repo's, else any; else the repo's web Chat). The Chat then follows the
  // Lead that took it. When none did, the request waits in the composer instead, a frame later, once the sheet has handed focus
  // back, so the composer keeps it; the toast says why.
  const askLead = async () => {
    setSettings(false); setFocus(null);
    if (!wide()) { closeOutline(); setTab("chat"); } else if (expanded()) setExpanded(false);
    const repo = chat.repo || feed.repo() || null;
    let j;
    try { j = await api("/api/config/handoff", { repo, terminal: (repo && repo === chat.repo && orch.terminal) || null }); }
    catch (err) { j = { delivered: null, path: null, reason: err.message }; }
    const d = j.delivered;
    if (d) {
      if (d.repo) tree.pickOrch(d.repo, d.terminal);
      if (!wide()) setTab("chat");
      return notify(true, "Sent to the Lead " + (d.terminal ? "\u2192 " + d.terminal : "\u00b7 " + d.repo + " Chat"));
    }
    notify(false, "No Lead took it \u00b7 " + j.reason + " \u00b7 the request is in the composer");
    const text = "Configure loomr with me: run loomr config --schema, show me my current setup and options, then apply what I ask with loomr config apply." + (j.path ? " Config file: " + j.path : "");
    requestAnimationFrame(() => setQuote({ text, at: Date.now() }));
  };
  const outlineRepos = () => (feed.all()?.repos ?? []).map((r) => ({ value: r.repo, label: tree.label(r.repo) }));
  const outlineView = (mode, lead) => (
    <Outline store={outline} threads={refThreads()} repos={outlineRepos()} label={tree.label} mode={mode} onExpand={expandOutline} onClose={closeOutline}
      onOpenThread={openThread} onOpenLead={openLead} lead={lead} autofocus={autofocus()} handle={(h) => (outlineHandle = h)} />
  );

  const Board = () => (
    <>
      <Show when={wtab() === "deliverables"}>
        <div class="shrink-0 px-3 pb-1">
          <div class="relative min-w-0">
            <Search class="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-ink-3" />
            <input ref={(el) => (search = el)} type="search" value={q()} onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape" && q()) { e.preventDefault(); setQ(""); } }}
              placeholder="Search threads…" enterkeyhint="search" autocomplete="off" aria-label="Search threads"
              class="h-9 w-full min-w-0 rounded-full bg-fill pr-9 pl-9 text-[13px] text-ink outline-none transition-[background-color,box-shadow] placeholder:text-ink-3 focus:bg-[var(--focus)] focus:shadow-[var(--shadow-focus)] [&::-webkit-search-cancel-button]:appearance-none max-lg:h-10 max-lg:text-[14px]" />
            <Show when={q()} fallback={<kbd class="kbd pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 max-lg:hidden">/</kbd>}>
              <button type="button" onClick={() => setQ("")} aria-label="Clear search" class="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ink-3 hover:bg-fill hover:text-ink"><X class="size-3" /></button>
            </Show>
          </div>
        </div>
      </Show>
      <ScrollArea ref={(el) => board.viewport(el)} class="fade-top min-h-0 flex-1">
        <div ref={(el) => board.content(el)} role="tabpanel" data-panel={wtab()} class="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3.5 px-3 pt-2.5 pb-[max(1.75rem,env(safe-area-inset-bottom))]">
          <Show when={feed.error()}><div class="flex min-w-0 items-center gap-2 rounded-xl bg-sheet px-3.5 py-2.5 text-[12.5px] text-ink-2 shadow-[var(--shadow-card)]"><span class="dot red" /><span class="min-w-0 break-words">Feed read failed · {feed.error()}</span></div></Show>
          <Show when={d()} fallback={<For each={[0, 1, 2]}>{() => <div class="card gap-3"><div class="flex gap-2"><Skeleton class="h-4 w-16" /><Skeleton class="h-4 w-24" /></div><Skeleton class="h-4 w-3/4" /><Skeleton class="h-10 w-full" /></div>}</For>}>
            <Show when={wtab() === "pending"} fallback={<Deliverables feed={feed} threads={threads()} verified={d().verified_total} repo={feed.repo()} q={q()} act={act} />}>
              <Pending threads={threads()} act={act} away={away()} />
            </Show>
          </Show>
        </div>
      </ScrollArea>
    </>
  );

  return (
    <div data-shell class="fixed inset-x-0 top-0 flex h-dvh w-full max-w-full min-w-0 flex-col overflow-hidden overflow-x-hidden bg-canvas pt-[env(safe-area-inset-top)]">
      {/* The shell's own top row, over every layout and view: no sidebar, tab or Outline can hide it. */}
      <Show when={feed.staleBuild()}>
        <div class="shrink-0 px-2 pt-2">
          <button type="button" data-refresh-build aria-busy={refreshing() ? "true" : "false"} disabled={refreshing()} onClick={() => { setRefreshing(true); feed.hardReload(); }}
            class="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-ink px-4 text-[14px] font-[620] whitespace-nowrap text-sheet outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:opacity-70 lg:h-9 lg:text-[13px]">
            <RotateCw class={cn("size-4 shrink-0", refreshing() && "animate-spin")} />
            <span aria-live="polite">{refreshing() ? "Refreshing…" : "New version \u00b7 Refresh"}</span>
          </button>
        </div>
      </Show>
      <Show when={wide()} fallback={
        <>
        <Show when={phoneOutline()}><div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overflow-x-hidden rounded-t-[16px] bg-sheet">{outlineView("phone")}</div></Show>
        {/* Behind the Outline the phone's own view stays mounted (a half-written message, its scroll), only hidden. */}
        <div class={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overflow-x-hidden", phoneOutline() && "hidden")}>
          <div class="flex h-13 min-w-0 shrink-0 items-center gap-1.5 px-1.5">
            <button type="button" aria-label="Open workspaces" title="Workspaces" onClick={() => setDrawer(true)}
              class="flex h-10 min-w-0 flex-[1_1_auto] cursor-pointer items-center gap-1.5 rounded-[10px] px-1.5 text-left text-[14px] font-[620] text-ink transition-colors hover:bg-soft">
              <span class="relative flex shrink-0"><Menu class="size-[18px] text-ink-2" /><Show when={(d()?.repos ?? []).some((r) => r.blocked > 0)}><span class="dot red absolute -top-0.5 -right-1" /></Show></span>
              <span data-here class="min-w-0 truncate" title={here()}>{here()}</span>
            </button>
            <TabsList class="shrink-0 [&_.seg-btn]:!gap-1 [&_.seg-btn]:!px-2">{TABS.map((t) => <Trigger t={t} />)}</TabsList>
            {/* No room for a third icon at 390px beside a whole project name: on a phone the theme toggle lives in Settings. */}
            <div class="-mr-1 flex flex-[1_0_auto] justify-end">{outlineBtn()}{settingsBtn()}</div>
          </div>
          <Show when={tab() === "chat"} fallback={<Board />}>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden rounded-t-[16px] bg-sheet shadow-[var(--shadow)]">{center()}</div>
          </Show>
        </div>
        </>
      }>
        <div data-cols={cols()} data-outline-mode={expanded() ? "center" : railOutline() ? "rail" : undefined} class={cn("grid min-h-0 flex-1 overflow-hidden py-2 pr-2", grid(), !sideOpen() && "pl-2")}>
          <Show when={sideOpen()}>{sidebar({ class: "pt-2 pr-2.5 pl-3", onCollapse: () => setSide(false) })}</Show>
          <main class="sheet flex min-h-0 min-w-0 flex-col overflow-hidden overflow-x-hidden">
            <Show when={expanded()}>{outlineView("center", expandBtn())}</Show>
            <div class={cn("flex min-h-0 min-w-0 flex-1 flex-col", expanded() && "hidden")}>{center()}</div>
          </main>
          <div class="flex min-h-0 min-w-0 flex-col overflow-hidden pl-1">
            <div class="flex h-13 min-w-0 shrink-0 items-center gap-2 px-3">
              <TabsList class="shrink-0">{DESK_TABS.map((t) => <Trigger t={t} desk />)}</TabsList>
              <Show when={!sideOpen() && !railOutline()}><ScopeSelect feed={feed} label={tree.label} onPick={tree.scope} class="max-w-40 min-w-0" /></Show>
              <div class="ml-auto flex shrink-0 items-center"><Show when={!sideOpen()}>{settingsBtn()}</Show>{themeBtn()}</div>
            </div>
            <Show when={railOutline()} fallback={<Board />}>{outlineView("rail")}</Show>
          </div>
        </div>
      </Show>

      <Drawer open={!wide() && drawer()} onClose={() => setDrawer(false)} title="Workspaces">
        {sidebar({ class: "min-h-0 flex-1 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]", onPicked: () => { setDrawer(false); setTab("chat"); }, onSettings: () => { setDrawer(false); setSettings(true); } })}
      </Drawer>
      <TerminalSheet id={peek()} onClose={() => setPeek(null)} />
      <SettingsSheet open={settings()} onClose={() => setSettings(false)} onSaved={() => notify(true, "Settings saved")} onLead={askLead} theme={wide() ? null : themeBtn} />
      <For each={toast() ? [toast()] : []}>{(t) => (
        <div role="status" aria-live="polite" class="fixed bottom-24 left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-sheet px-4 py-2 text-[13px] text-ink shadow-[var(--shadow-pop),0_0_0_1px_var(--hair)] animate-in fade-in-0 slide-in-from-bottom-2 lg:top-16 lg:bottom-auto lg:px-3.5 lg:py-1.5 lg:text-[12.5px] lg:slide-in-from-top-1">
          <Show when={t.ok} fallback={<span class="dot red" />}><Check class="size-3.5 shrink-0 text-ink-3" /></Show>
          <span class="min-w-0 truncate">{t.text}</span>
        </div>
      )}</For>
    </div>
  );

}
