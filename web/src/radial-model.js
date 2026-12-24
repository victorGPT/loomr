import { terminalState } from "../../core/view.js";
import { blockedKeys, isLive, leadWorkers, ownedBy, spaceTerms } from "./rail.js";

export const FAN = Object.freeze({ radius: 170, step: 37.5, span: 105, cap: 112, capH: 38, gap: 6, lift: 24, rest: 15, at: 0.65, dead: 22, edge: 12, slop: 8, actionsH: 42, actionsGap: 18, bottomClear: 136 });

const rad = (d) => (d * Math.PI) / 180;

export const radialShown = ({ phone, editing = false }) => Boolean(phone) && !editing;

export const awayAlert = (keys, current, blocked) => keys.some((k) => k !== current && (blocked.get(k) ?? 0) > 0);

export function repoTone(blocked, space, threads = new Map()) {
  if (blocked > 0) return "blocked";
  if (!space) return "offline";
  const tones = new Set(spaceTerms(space).map((t) => terminalState(t, threads.get(t.thread)).tone));
  if (tones.has("blocked")) return "blocked";
  if (tones.has("working")) return "working";
  return isLive(space) ? "idle" : "offline";
}

export function radialItems({ repos, spaces, label, threads = [], here = "", lead = null }) {
  const byId = new Map(threads.map((t) => [t.thread, t]));
  const item = (rows, space, rest) => {
    const blocked = blockedKeys(rows, space ? spaceTerms(space) : [], byId).size;
    return { ...rest, blocked, tone: repoTone(blocked, space, byId) };
  };
  return repos.flatMap((repo) => {
    const space = spaces.get(repo), leads = space?.orchs ?? [], rows = threads.filter((t) => t.repo === repo), name = label(repo);
    if (leads.length < 2) return [item(rows, space, { key: repo, repo, terminal: null, label: name, tag: "", hint: name, current: repo === here })];
    return leads.map((o, i) => {
      const tag = o.name ? o.tag ?? "" : i ? "#" + (i + 1) : "", own = [o.name ?? name, tag].filter(Boolean).join(" ");
      return item(ownedBy(rows, leads, o.id), { ...space, orchs: [{ ...o, workers: leadWorkers(space, o.id) }], sessions: [] },
        { key: repo + ":" + o.id, repo, terminal: o.id, label: o.name ?? name, tag, hint: o.name ? own + " \u00b7 " + name : own, current: repo === here && o.id === lead });
    });
  });
}

const fanEnd = (n) => (n <= 3 ? 180 : Math.min(210, 180 + (n - 3) * 15));

export const fanArc = (n) => (n > 1 ? Math.min(fanEnd(n) - 105, FAN.step * (n - 1)) : 0);

export function fanLayout(n, { radius = FAN.radius, maxRadius = Infinity, w = FAN.cap, h = FAN.capH, gap = FAN.gap } = {}) {
  if (n <= 0) return { radius: 0, step: 0, points: [] };
  const end = fanEnd(n), arc = fanArc(n), start = end - arc, step = n > 1 ? arc / (n - 1) : 0;
  const at = (r) => Array.from({ length: n }, (_, i) => {
    const deg = start + i * step;
    return { deg, x: r * Math.cos(rad(deg)), y: -r * Math.sin(rad(deg)) };
  });
  const clear = (pts) => pts.every((p, i) => i === 0 || Math.abs(p.x - pts[i - 1].x) >= w + gap || Math.abs(p.y - pts[i - 1].y) >= h + gap);
  const top = Math.min(maxRadius, radius * 4);
  let r = Math.min(radius, top);
  while (r < top && !clear(at(r))) r = Math.min(top, r + 2);
  return { radius: r, step, points: at(r) };
}

export function fanGeometry({ width, height }, n, { bottomClear = FAN.bottomClear } = {}) {
  const pivotX = width - FAN.lift;
  const bottomLimit = Math.max(FAN.edge + FAN.actionsH, height - bottomClear);
  if (n <= 0) {
    const y = Math.min(Math.max(height * FAN.at, FAN.edge + 22), bottomLimit - Math.max(22, FAN.actionsH / 2));
    return { radius: 0, step: 0, points: [], pivot: { x: pivotX, y }, actions: { top: Math.round(y - FAN.actionsH / 2), right: FAN.lift + 30 } };
  }
  const end = fanEnd(n), arc = fanArc(n), start = end - arc;
  const upSin = Math.sin(rad(start)), downSin = end > 180 ? -Math.sin(rad(end)) : 0;
  const maxHoriz = width - FAN.lift - FAN.cap / 2 - FAN.edge;
  const availH = bottomLimit - FAN.edge - FAN.capH - FAN.actionsGap - FAN.actionsH;
  const maxVert = upSin + downSin > 0 ? Math.max(FAN.dead * 2, availH / (upSin + downSin)) : Infinity;
  const fan = fanLayout(n, { maxRadius: Math.max(FAN.dead * 2, Math.min(maxHoriz, maxVert)) });
  const up = Math.max(22, ...fan.points.map((p) => -p.y + FAN.capH / 2));
  const arcDown = Math.max(22, ...fan.points.map((p) => p.y + FAN.capH / 2));
  const down = arcDown + FAN.actionsGap + FAN.actionsH;
  const minY = FAN.edge + up, maxY = bottomLimit - down;
  const y = minY > maxY ? Math.max(FAN.edge + 22, bottomLimit - down) : Math.min(Math.max(height * FAN.at, minY), maxY);
  return { ...fan, pivot: { x: pivotX, y }, actions: { top: Math.round(y + arcDown + FAN.actionsGap), right: FAN.lift } };
}

export function hitCapsule(points, dx, dy, step = FAN.step) {
  if (!points.length || Math.hypot(dx, dy) < FAN.dead) return -1;
  const deg = (((Math.atan2(-dy, dx) * 180) / Math.PI) % 360 + 360) % 360;
  let best = -1, off = Infinity;
  points.forEach((p, i) => {
    const d = Math.abs(deg - ((p.deg % 360) + 360) % 360), wrap = Math.min(d, 360 - d);
    if (wrap < off) { best = i; off = wrap; }
  });
  return off <= Math.max(step / 2 + 6, 22) ? best : -1;
}
