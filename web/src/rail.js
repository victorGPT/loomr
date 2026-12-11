// Pure helpers for the left rail's Live tree: no framework, no DOM, so bun test imports them.
// Every row reads as a human label (ORCH, a thread title, Session, Shell) plus its engine; the raw hc address
// (t237, t2rb) only ever goes into the row's title tooltip.
export const SHELLS = new Set(["zsh", "bash", "sh", "fish", "nu", "pwsh", "tmux"]);
const AGENT = { "claude-code": "claude", antigravity: "agy" };
export const isShell = (t) => !t.thread && SHELLS.has(t.agent);
export const agentOf = (a) => AGENT[a] ?? a;

export function treeOf(terms) {
  const shown = new Map(terms.map((t) => [t.address, t])), kids = new Map(), out = [], seen = new Set();
  for (const t of terms) if (shown.has(t.parent) && t.parent !== t.address) (kids.get(t.parent) ?? kids.set(t.parent, []).get(t.parent)).push(t);
  const walk = (t, depth) => { if (seen.has(t.address)) return; seen.add(t.address); out.push({ t, depth }); for (const k of kids.get(t.address) ?? []) walk(k, depth + 1); };
  for (const t of terms) if (!shown.has(t.parent) || t.parent === t.address) walk(t, 0);
  for (const t of terms) walk(t, 0);
  return out;
}

// The tree split around the rail's ORCH row: the active orchestrator IS that row, so it never renders again below it;
// its own subtree (its workers) moves up under it (depth 1+), and every other row keeps its place in `rest`.
export function railOf(terms, active) {
  const tree = treeOf(terms), i = active ? tree.findIndex((r) => r.t.address === active) : -1;
  if (i < 0) return { under: [], rest: tree };
  const d = tree[i].depth;
  let j = i + 1;
  while (j < tree.length && tree[j].depth > d) j++;
  return { under: tree.slice(i + 1, j).map((r) => ({ t: r.t, depth: r.depth - d })), rest: [...tree.slice(0, i), ...tree.slice(j)] };
}

// A row's human label and its quiet meta line. Orchestrators: ORCH + engine. Bound workers: the thread's title,
// "Worker · engine · THREAD". Shells: Shell + zsh. Anything else: its explicit name (never one that is just its
// address) or Session, + engine. `tip` is the only place the raw address appears.
export function rowLabel(t, { threads = new Map(), orchs = new Set() } = {}) {
  const engine = agentOf(t.agent) || "?", where = t.cwd ? t.address + " · " + t.cwd : t.address;
  let label, role, thread = "";
  if (orchs.has(t.address)) [label, role] = ["ORCH", "ORCH"];
  else if (t.thread) {
    const title = threads.get(t.thread)?.title;
    [label, role] = [title || t.thread, "Worker"];
    if (title && title !== t.thread) thread = t.thread;
  } else if (SHELLS.has(t.agent)) [label, role] = ["Shell", "Shell"];
  else [label, role] = [t.name && t.name !== t.address ? t.name : "Session", "Session"];
  const meta = [label === role ? "" : role, engine, thread].filter(Boolean).join(" · ");
  return { label, meta, engine, role, tip: label + " · " + where };
}
