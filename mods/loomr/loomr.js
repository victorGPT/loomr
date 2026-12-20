// Native Loomr integration: vertical sidebar tabs & tools, composer quote bridge, and local skills. Lead detection and names: leads.js.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, spaces, openOverlay, exec, checking, run } from "herdr";
import { spaceTabs, activeSpace, tabAgents, showTab, showAgent, showAgentAnywhere, currentTerminal, currentAgent, shownScreen, showScreen, icon, sidebarShown, toggleSidebar } from "./state.js";
import { openTerminal } from "./terminal.js";
import { frame, termOf, isOrch, parentOf, agentBase, leadOf, tabBase, leadById, leadTag, tabOf } from "./leads.js";
import { statusMark, alertMark, lightsRoom } from "./top.js";
import { openMenu, tabItems, renameItem } from "./menu.js";
import { KEY_ON, resourcesButton } from "./resources.js";
import { bare, agentTitle, engineOf, treeRows, sideLayout, squadRows, sessionTitle, shellLike, spaceOpen, pickSpace, descendantCounts, lineSlot, linkedKids, foldTree, foldIcon, foldStatus, mergeQuoteText, LEAD, SIDE_LINE, SIDE_ICON, SIDE_KID_ICON, SIDE_PL, SIDE_FOLD, SIDE_MARK_PL } from "./core/herd.js";

export const SIDE_HEAD_H = 56;
export const sideHidden = () => !sidebarShown();

const stop = (_e, cx) => cx.stop_propagation();
const button = (t, id, child, action, size = 26, tip = null) => div().id(id).when(Boolean(tip), (el) => el.tooltip(tip)).size(size).flex_none()
  .flex().items_center().justify_center().rounded(size / 2).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
  .on_mouse_down("left", stop).on_click(action).child(child);
export const openNewTab = () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });

export function sideTools(t) {
  const cur = currentTerminal();
  const b = (id, child, action, _size, tip) => button(t, id, child, action, 28, tip);
  return h_flex().flex_none().gap(2).items_center()
    .when(Boolean(cur), (el) => el.child(b("terminal", svg(icon("terminal")).size(15), () => openTerminal(cur), 28, "Agent's terminal (⌃`)")))
    .when(shared(KEY_ON) === true && Boolean(cur), (el) => el.child(resourcesButton(t, cur, b)));
}

// A space's (the active one's) tabs and agents as a parent → child tree (HC `parent`): one row per tab (its lead agent)
// and one per other agent of a tab, so a worker in its parent's tab shows under it too. Then every live terminal
// whose parent chain leads to one of those rows but whose own tab is elsewhere (`ext`: a worker in a sibling
// worktree's space, or a terminal with no tab), at any depth. A terminal in a settled tab of this space stays out.
// `agentsOnly`: no shells.
export function sideRows(space = activeSpace(), agentsOnly = false) {
  const nodes = [], { t, agentBy } = frame();
  const skip = (a, term) => agentsOnly && shellLike(a, term);
  for (const tab of (space?.tabs ?? []).filter((x) => !x.settled)) {
    const list = tabAgents(tab.id), lead = leadOf(tab, list), home = lead ? bare(lead.address) : `tab:${tab.id}`;
    if (!skip(lead, termOf(lead?.address))) nodes.push({ key: home, parent: parentOf(lead), orch: isOrch(lead), tab, agent: lead, lead: true });
    for (const a of list) if (a !== lead && !skip(a, termOf(a.address))) nodes.push({ key: bare(a.address), parent: parentOf(a), home, tab, agent: a, lead: false });
  }
  const settled = new Set((space?.tabs ?? []).filter((x) => x.settled).map((x) => x.id));
  const terms = t.filter((k) => { const a = agentBy.get(bare(k.address)); return !(a && a.space === space?.id && settled.has(a.tab)) && !skip(a, k); });
  const leadCwds = nodes.filter((n) => isOrch(n.agent)).map((n) => {
    const k = termOf(n.key);
    return { key: n.key, cwd: frame().cwds[n.key] || k?.foreground?.cwd || k?.cwd };
  });
  const alive = new Set(t.filter((k) => (k.state ?? "live") === "live").map((k) => bare(k.address)));
  for (const { key, parent, term } of linkedKids(nodes.map((n) => n.key), terms, leadCwds, alive)) {
    const a = agentBy.get(key) ?? null;
    nodes.push({ key, parent, ext: true, tab: a ? tabOf(a) : null, agent: a, term, lead: false });
  }
  return treeRows(nodes);
}

// Lead mode, the web rail's switch: the sidebar shows only the workspaces with a live Lead, and in them only the Leads and
// their workers. Off by default; shared() outlives a restart, and the peek window reads the same value. It changes what is
// drawn and nothing else, so turning it off brings the whole directory back with its folds. (The setting "Quiet Lead chat",
// `orchestrator_mode`, is another thing: it folds noise in a Lead's chat.)
export const KEY_ORCH_MODE = "loomr.side.orchMode";
export const orchMode = () => shared(KEY_ORCH_MODE) === true;
export const toggleOrchMode = () => setShared(KEY_ORCH_MODE, !orchMode());
// The workspaces with a live Lead: space id → its squads' rows (a Lead, then what runs under it, wherever its tab is).
export function orchSpaces() {
  const { orch, agentBy } = frame(), at = new Set([...orch].map((id) => agentBy.get(id)?.tab)), out = new Map();
  for (const s of spaces()) {
    if (!(s.tabs ?? []).some((x) => !x.settled && at.has(x.id))) continue;
    const squads = squadRows(sideRows(s, true));
    if (squads.length) out.set(s.id, squads);
  }
  return out;
}

// The workspaces somebody folded or opened against the default (pure.js spaceOpen), kept apart for Lead mode and the full
// directory, so a fold in one never changes the other.
export const KEY_SPACES = "loomr.side.spaces", KEY_LEAD_SPACES = "loomr.side.spaces.lead";
const spacesKey = () => (orchMode() ? KEY_LEAD_SPACES : KEY_SPACES);
export const isSpaceOpen = (space) => spaceOpen(shared(spacesKey()), space);
export const setSpaceOpen = (space, open) => setShared(spacesKey(), pickSpace(shared(spacesKey()), space, open, spaces()));

// Whether a row of sideRows waits for the human. A tab's status covers every agent in it, so a tab row answers for another
// agent only when that one has no blocked row of its own.
const rowBlocked = (r) => (r.agent?.status ?? r.term?.status) === "blocked"
  || (r.lead && r.tab.status === "blocked" && !tabAgents(r.tab.id).some((a) => a.status === "blocked"));
// The keys of the blocked rows in `rows`.
export const blockedKeys = (rows) => new Set(rows.filter(rowBlocked).map((r) => r.key));

// The status a row of sideRows shows: its tab's for a tab row, else its agent's or terminal's own.
const rowStatus = (r) => (r.lead ? r.tab.status : r.agent?.status ?? r.term?.status) ?? null;
// A workspace's one status, from all its rows: Leads, sessions and workers, the `ext` ones too. A tab row's agent also
// speaks for itself, so a tab status that lags behind never hides work.
export const spaceStatus = (rows) => foldStatus(rows.flatMap((r) => [rowStatus(r), r.agent?.status]));

// Subtrees hidden in the sidebar (row keys), shared by the docked sidebar and its peek window. Default: none.
export const KEY_FOLDED = "loomr.side.folded";
const folded = () => new Set(shared(KEY_FOLDED) ?? []);
export function toggleFold(key) {
  const s = folded();
  s.has(key) ? s.delete(key) : s.add(key);
  setShared(KEY_FOLDED, [...s]);
}
// The one fold button of the sidebar, at the left of a workspace row and of every row with rows under it. It only folds:
// the row under it never gets the click.
export const foldButton = (t, id, open, tip, toggle) => div().id(id).size(SIDE_FOLD).flex_none().flex().items_center().justify_center()
  .rounded(SIDE_FOLD / 2).text_color(t.dim).tooltip(tip).hover((s) => s.bg(t.hover).text_color(t.foreground))
  .on_mouse_down("left", stop).on_click((_e, cx) => { cx?.stop_propagation?.(); toggle(); cx?.notify?.(); })
  .child(svg(icon(foldIcon(open))).size(12));

// An ext row's click: that agent in its own space and tab; a terminal with no agent opens its terminal window.
function openLinked(r) {
  if (r.agent) return showAgentAnywhere(r.agent);
  openTerminal({ address: r.term.address, name: agentTitle(null, r.term) });
}

// The rows under an open workspace, Leads with their workers first, then the plain sessions: `rows`, its sideRows, or in
// Lead mode its squads alone (orchSpaces).
// `names`: the sidebar's leadname.js, which writes a Lead's name in its row; a double click or the row's menu starts it.
export function sideTabs(t, floating = false, space = activeSpace(), rows = sideRows(space), names = null) {
  const here = space?.active !== false, enter = () => { if (!here) run("space.select", { id: space.id }); };
  const all = rows, tabs = all.filter((r) => r.lead).map((r) => r.tab), cur = currentAgent();
  const split = new Set(all.filter((r) => !r.lead && !r.ext).map((r) => r.tab.id));
  const kidOn = Boolean(cur) && all.some((r) => !r.lead && !r.ext && r.agent.address === cur.address);
  const shown = foldTree(all, folded()), layout = sideLayout(shown), blocked = descendantCounts(all, rowBlocked);
  const under = new Map(all.map((r, i) => [r.key, blocked[i]]));   // the blocked rows a fold of that row hides
  // A child's tree prefix, inline before its mark: one slot per level, as tall as the row. A "│" or "├" slot's rail
  // runs the whole row and on into the next, so consecutive children join with no gap; the bend of "├" / "└" ends at
  // the mark in a rounded ╰. Lines only reach up across the gap between rows: a top row draws none, and none enters it.
  const slot = (id, l, k, h) => {
    const s = lineSlot(l, h);
    return div().id(`${id}-line-${k}`).relative().w(SIDE_LINE.w).h(h).mr(SIDE_LINE.mr).flex_none()
      .when(Boolean(s.rail), (el) => el.child(div().id(`${id}-rail-${k}`).absolute().left(0).top(s.rail.top).bottom(s.rail.bottom)
        .w(SIDE_LINE.w).border_l(SIDE_LINE.stroke).border_color(t.border)))
      .when(Boolean(s.bend), (el) => el.child(div().id(`${id}-bend-${k}`).absolute().left(0).top(s.bend.top).w(SIDE_LINE.w).h(s.bend.h)
        .border_l(SIDE_LINE.stroke).border_b(SIDE_LINE.stroke).rounded_bl(SIDE_LINE.r).border_color(t.border)));
  };
  const markCol = (id, g, mark) => g.kid
    ? h_flex().id(`${id}-tree`).h_full().flex_none().items_center().children(g.lines.map((l, k) => slot(id, l, k, g.h)))
      .child(h_flex().w(SIDE_KID_ICON).flex_none().justify_center().child(mark))
    : h_flex().w(SIDE_ICON).flex_none().justify_center().child(mark);
  const row = (r, g) => {
    const { tab, agent: a, lead, ext } = r;
    const id = lead ? `side-tab-${tab.id}` : `side-agent-${r.key}`, kids = lead && split.has(tab.id);
    const alert = alertMark(id, (rowBlocked(r) ? 1 : 0) + (r.collapsed ? under.get(r.key) : 0), t);
    const on = here && !ext && tab.active && (lead ? !kidOn : cur?.address === a.address);
    const orch = isOrch(a);
    // An ext row is named against this space: its worktree folder may be its own space's name, and tells it apart here.
    const label = lead && !orch && !r.depth ? sessionTitle(tab, a, termOf(a?.address)) : lead ? tabBase(tab, a) : !a ? agentTitle(null, r.term) : ext ? agentTitle(a, r.term, { space: space?.name ?? "" }) : agentBase(a);
    const engine = orch ? engineOf(a, termOf(a.address)) : null, tag = leadTag(a), writing = orch && names?.id === r.key;
    const rename = (cx) => names?.open(r.key, leadById(r.key), cx);
    const open = lead ? () => { enter(); showTab(tab, kids ? a.address : null); } : ext ? () => openLinked(r) : () => { enter(); showAgent(a.address, here ? tab : { ...tab, active: false }); };
    const address = a?.address ?? r.term?.address;
    const menu = lead ? () => tabItems(tab, { lead: orch && names ? r.key : null, agent: tabAgents(tab.id)[0] ?? null, spaceId: here ? null : space.id, list: tabs }) : () => [orch && names ? renameItem(r.key) : null, { label: "Open terminal", act: "terminal", args: { address } }];
    return h_flex().id(id).relative().flex_none().h(g.h).pl(g.pl).pr(12).gap(9).items_center().rounded(Math.floor(g.h / 2)).text_size(g.font)
      .when(g.gap > 0, (el) => el.mb(g.gap))
      .text_color(on ? t.foreground : g.kid ? t.dim : t.muted).when(on, (el) => el.bg(t.selected).font_weight(600))
      .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click((e, cx) => { if (writing) return; if (orch && names && e?.click_count === 2) rename(cx); else open(); })
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); openMenu(menu(), floating && e?.position ? { x: e.position.x, y: e.position.y } : "pointer"); })
      .child(markCol(id, g, statusMark(rowStatus(r), t)))
      .when(r.count > 0, (el) => el.child(div().absolute().left(SIDE_PL).top((g.h - SIDE_FOLD) / 2)
        .child(foldButton(t, `${id}-fold`, !r.collapsed, r.collapsed ? "Show workers" : "Hide workers", () => toggleFold(r.key)))))
      .child(writing ? names.field(t) : h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().when(orch, (el) => el.font_weight(600).text_color(label === LEAD ? t.accent : t.foreground)).child(label))
        .when(orch && label !== LEAD, (el) => el.child(div().id(`side-orch-${lead ? tab.id : r.key}`).flex_none().h(16).px(6).flex().items_center().rounded(8).border(1).border_color(t.accent).text_color(t.accent).text_size(10.5).font_weight(600).child(LEAD)))
        .when(Boolean(engine), (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(engine)))
        .when(Boolean(tag), (el) => el.child(div().id(`side-tag-${r.key}`).flex_none().text_size(11).text_color(t.muted).child(tag))))
      .when(Boolean(alert), (el) => el.child(alert))
      .when(r.count > 0, (el) => el.child(div().id(`${id}-count`).flex_none().text_size(12).text_color(t.muted).child(String(r.count))));
  };
  return v_flex().id(here ? "side-tabs" : `side-tabs-${space.id}`).pl(8).pt(2).pb(6).gap(SIDE_LINE.bridge)
    .children(all.length ? shown.map((r, i) => row(r, layout[i])) : [div().pl(SIDE_MARK_PL).pr(12).h(26).flex().items_center().text_size(12.5).text_color(t.muted).child("No tabs in this space")]);
}

export const sideButton = (t) => button(t, "side-open", svg(icon("sidebar")).size(16), () => toggleSidebar(), 28, "Sidebar (⌘B)")
  .absolute().top(14).left(lightsRoom()).bg(t.chrome).border(1).border_color(t.border);

export const KEY_QUOTE = "loomr.composer.quote";
export function applyComposerQuote(composer, cx) {
  const q = shared(KEY_QUOTE);
  if (!q?.at || typeof q.text !== "string" || !q.text.trim() || q.at === composer.quoteAt) return false;
  const cur = currentAgent();
  const orchTab = !isOrch(cur) ? spaceTabs().find((tab) => isOrch(leadOf(tab))) : null;
  if (orchTab && composer.quoteSwitchAt !== q.at) {
    composer.quoteSwitchAt = q.at;
    showTab(orchTab);
    return false;
  }
  if (shownScreen() !== "chat") showScreen("chat");
  const target = currentAgent();
  if (target && composer.address !== target.address) composer.box(target);
  if (!composer.address) return false;
  composer.quoteAt = q.at;
  const next = mergeQuoteText(composer.input.value(), q.text);
  composer.setText(next);
  composer.empty = !next.trim();
  composer.input.focus?.();
  try { composer.input.set_selected_range?.({ start: next.length, end: next.length }); } catch {}
  cx?.notify?.();
  return true;
}
export function watchComposerQuote(composer, cx) {
  const q = shared(KEY_QUOTE);
  composer.quoteAt = q?.at && Date.now() - q.at >= 15_000 ? q.at : null;
  composer.quoteSwitchAt = null;
  if (!checking() && cx?.timer?.every) cx.timer.every(80, (c) => applyComposerQuote(composer, c));
}

// Every local Skill for a folder, from `loomr skills`; [] when it is missing or fails.
export async function skillList(cwd) {
  try {
    const r = await exec("loomr", ["skills", ...(cwd ? ["--cwd", cwd] : []), "--json"], { timeout: 3000 });
    const j = JSON.parse(r.stdout);
    return j.ok ? j.skills : [];
  } catch { return []; }
}
