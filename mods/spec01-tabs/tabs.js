export const PANEL_ID = "panel";

export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) { const hit = findNode(child, id); if (hit) return hit; }
  return null;
}

export const panelOn = (tree) => findNode(tree, PANEL_ID)?.hidden !== true;
export const tabKeys = (space, panes = []) => (space?.tabs ?? []).filter((t) => t.active || !t.settled).map((t) => {
  const lead = panes.find((p) => p.tab === t.id && p.program?.agent) ?? panes.find((p) => p.tab === t.id);
  return { id: t.id, label: t.named ? t.name : lead?.program?.name ?? t.name, on: Boolean(t.active), status: t.status ?? null };
});
