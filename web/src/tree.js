import { createEffect, createMemo, createSignal } from "solid-js";
import { chatMode, orchKey } from "./orch.js";
import { currentRow, foldKey, isShell, orchOnly, pickSpace, placeOf, readOrchMode, spaceOpen, spacesOf, writeOrchMode } from "./rail.js";

export const LOCAL = "local:";
export const without = (s, k) => { if (!s.has(k)) return s; const n = new Set(s); n.delete(k); return n; };
const withKey = (s, k) => (s.has(k) ? s : new Set(s).add(k));

export function createTree({ feed, chat, orch, orchs, focus, setFocus, valid }) {
  const [shut, setShut] = createSignal(new Set());
  const [shells, setShells] = createSignal(false), [orchPicked, setOrchPicked] = createSignal(false);
  const [orchMode, setOrchMode] = createSignal(readOrchMode(localStorage));
  const full = createSignal(new Map()), narrow = createSignal(new Map()), folds = () => (orchMode() ? narrow : full);
  const terms = () => feed.all()?.terminals ?? [];
  const leads = createMemo(() => (orch.repo && orch.loaded ? [...(orchs() ?? []).filter((o) => o.repo !== orch.repo), ...orch.list] : orchs() ?? []));
  const talks = createMemo(() => new Set(leads().map((o) => o.terminal)));
  const all = createMemo(() => spacesOf(shells() && !orchMode() ? terms() : terms().filter((t) => !isShell(t)), leads()));
  const spaces = createMemo(() => (orchMode() ? orchOnly(all()) : all()));
  const ready = () => Boolean(feed.all() && orchs());
  const repos = createMemo(() => [...new Set(orchMode() ? spaces().keys() : [...(feed.all()?.repos ?? []).map((r) => r.repo), ...terms().map((t) => t.repo), ...leads().map((o) => o.repo)].filter(Boolean))].sort());
  const orchRow = () => (!chat.repo ? null : chatMode(orch) === "herdr" ? orch.terminal : LOCAL + chat.repo);
  const current = createMemo(() => currentRow({ focus: focus(), repo: feed.repo(), orchPicked: orchPicked(), orchRow: orchRow() }));
  const isOpen = (r) => spaceOpen(folds()[0](), r, all().get(r));
  const fold = ([, set], r, open) => set((picks) => pickSpace(picks, r, open, all().get(r)));
  const expand = (r) => { fold(full, r, true); fold(narrow, r, true); };

  createEffect(() => chat.repo, (r) => { if (r) expand(r); });
  createEffect(() => orchMode() && ready() && Boolean(feed.repo()) && !spaces().has(feed.repo()), (hidden) => { if (hidden) feed.setRepo(""); });
  createEffect(focus, (id) => {
    const at = id && placeOf(all(), id);
    if (!at) return;
    expand(at.repo);
    if (at.group) setShut((s) => without(s, at.group));
  });

  const scope = (r) => { feed.setRepo(r); setOrchPicked(false); setFocus(null); if (valid(r)) chat.pick(r); };
  const follows = (r) => valid(r) && feed.repo() !== r;
  const pickOrch = (r, id) => {
    if (follows(r)) feed.setRepo(r);
    setOrchPicked(true);
    setFocus(null);
    if (r === chat.repo) return id && orch.select(id);
    if (id) localStorage.setItem(orchKey(r), id);
    if (valid(r)) chat.pick(r);
  };
  return {
    spaces, directory: all, repos, current, orchRow, shells, terms,
    label: (r) => all().get(r)?.workspace || r,
    toggleShells: () => setShells((s) => !s),
    orchMode, noOrch: () => orchMode() && ready() && !spaces().size,
    toggleOrchMode: () => {
      const on = !orchMode();
      writeOrchMode(localStorage, on);
      setOrchMode(on);
    },
    isOpen, isShut: (k) => shut().has(k),
    toggleFold: (k) => setShut((s) => (s.has(k) ? without(s, k) : withKey(s, k))),
    toggleSpace: (r) => fold(folds(), r, !isOpen(r)),
    scope: (r) => { if (r) expand(r); scope(r); },
    pickAgent: (r, id) => {
      if (talks().has(id)) return pickOrch(r, id);
      if (follows(r)) scope(r);
      setFocus(id);
    },
    pickOrch,
  };
}
