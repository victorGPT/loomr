// The left rail's state (folds, the one grey row), kept outside <Sidebar> so a closed drawer or a folded column forgets nothing.
import { createEffect, createMemo, createSignal } from "solid-js";
import { chatMode, orchKey } from "./orch.js";
import { currentRow, foldKey, isShell, placeOf, spacesOf } from "./rail.js";

export const LOCAL = "local:";
const without = (s, k) => { if (!s.has(k)) return s; const n = new Set(s); n.delete(k); return n; };
const withKey = (s, k) => (s.has(k) ? s : new Set(s).add(k));

export function createTree({ feed, chat, orch, orchs, focus, setFocus, valid }) {
  const [open, setOpen] = createSignal(new Set()), [shut, setShut] = createSignal(new Set());
  const [shells, setShells] = createSignal(false), [orchPicked, setOrchPicked] = createSignal(false);
  const terms = () => feed.all()?.terminals ?? [];
  // The Chat's own list is the fresher one for its project.
  const leads = createMemo(() => (orch.repo && orch.loaded ? [...orchs().filter((o) => o.repo !== orch.repo), ...orch.list] : orchs()));
  const talks = createMemo(() => new Set(leads().map((o) => o.terminal)));
  const spaces = createMemo(() => spacesOf(shells() ? terms() : terms().filter((t) => !isShell(t)), leads()));
  const repos = createMemo(() => [...new Set([...(feed.all()?.repos ?? []).map((r) => r.repo), ...terms().map((t) => t.repo), ...leads().map((o) => o.repo)].filter(Boolean))].sort());
  const orchRow = () => (!chat.repo ? null : chatMode(orch) === "herdr" ? orch.terminal : LOCAL + chat.repo);
  const current = createMemo(() => currentRow({ focus: focus(), repo: feed.repo(), orchPicked: orchPicked(), orchRow: orchRow() }));
  const expand = (r) => setOpen((s) => withKey(s, r));

  // The Chat's workspace opens by itself (the first page too, whatever the scope); so does the path to a focused agent.
  createEffect(() => chat.repo, (r) => { if (r) expand(r); });
  createEffect(focus, (id) => {
    const at = id && placeOf(spaces(), id);
    if (!at) return;
    expand(at.repo);
    if (at.group) setShut((s) => without(s, at.group));
  });

  const scope = (r) => { feed.setRepo(r); setOrchPicked(false); setFocus(null); if (valid(r)) chat.pick(r); };
  // Opens the Chat on one of its live agents (`id` null: the local session).
  const pickOrch = (r, id) => {
    if (feed.repo() && feed.repo() !== r) feed.setRepo(r);
    setOrchPicked(true);
    setFocus(null);
    if (r === chat.repo) return id && orch.select(id);
    if (id) localStorage.setItem(orchKey(r), id);
    if (valid(r)) chat.pick(r);
  };
  return {
    spaces, repos, current, orchRow, shells, terms,
    toggleShells: () => setShells((s) => !s),
    isOpen: (r) => open().has(r), isShut: (k) => shut().has(k),
    toggleFold: (k) => setShut((s) => (s.has(k) ? without(s, k) : withKey(s, k))),
    // Opening a workspace also scopes the right column and the Chat to it; folding one changes nothing else.
    toggleSpace: (r) => { if (open().has(r)) return setOpen((s) => without(s, r)); expand(r); if (feed.repo() !== r) scope(r); },
    scope: (r) => { if (r) expand(r); scope(r); },
    // A plain top-level session talks in the Chat like an ORCH does; any other agent opens its WorkerView. An agent of another
    // workspace takes a narrowed scope (and the Chat) along; All Workspaces stays All.
    pickAgent: (r, id) => {
      if (talks().has(id)) return pickOrch(r, id);
      if (feed.repo() && feed.repo() !== r) scope(r);
      setFocus(id);
    },
    pickOrch,
  };
}
