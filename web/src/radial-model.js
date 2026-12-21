import { terminalState } from "../../core/view.js";
import { isLive } from "./rail.js";

export const FAN = Object.freeze({ radius: 170, step: 37.5, span: 150, cap: 112, capH: 38, gap: 6, lift: 24, rest: 15, at: 0.65, dead: 22, edge: 12, slop: 8 });

const rad = (d) => (d * Math.PI) / 180;

export const radialShown = ({ phone, repos, editing = false }) => Boolean(phone) && !editing && repos.length >= 2;

export const awayAlert = (repos, current, blocked) => repos.some((r) => r !== current && (blocked.get(r) ?? 0) > 0);

export function repoTone(blocked, space, threads = new Map()) {
  if (blocked > 0) return "blocked";
  if (!space) return "offline";
  const terms = [...space.orchs.flatMap((o) => [o.t, ...o.workers.map((x) => x.t)]), ...space.sessions.map((x) => x.t)];
  if (terms.some((t) => terminalState(t, threads.get(t.thread)).tone === "working")) return "working";
  return isLive(space) ? "idle" : "offline";
}

export const fanArc = (n) => (n > 1 ? Math.min(FAN.span, FAN.step * (n - 1)) : 0);

export function fanLayout(n, { radius = FAN.radius, maxRadius = Infinity, w = FAN.cap, h = FAN.capH, gap = FAN.gap } = {}) {
  const arc = fanArc(n), step = n > 1 ? arc / (n - 1) : 0;
  const at = (r) => Array.from({ length: n }, (_, i) => {
    const deg = 180 - arc / 2 + i * step;
    return { deg, x: r * Math.cos(rad(deg)), y: -r * Math.sin(rad(deg)) };
  });
  const clear = (pts) => pts.every((p, i) => i === 0 || Math.abs(p.x - pts[i - 1].x) >= w + gap || Math.abs(p.y - pts[i - 1].y) >= h + gap);
  const top = Math.min(maxRadius, radius * 4);
  let r = Math.min(radius, top);
  while (r < top && !clear(at(r))) r = Math.min(top, r + 2);
  return { radius: r, step, points: at(r) };
}

export function fanGeometry({ width, height }, n) {
  const half = Math.sin(rad(fanArc(n) / 2));
  const room = half > 0 ? (height / 2 - FAN.capH / 2 - FAN.edge) / half : Infinity;
  const fan = fanLayout(n, { maxRadius: Math.max(FAN.dead * 2, Math.min(width - FAN.lift - FAN.cap / 2 - FAN.edge, room)) });
  const reach = fan.radius * half + FAN.capH / 2 + FAN.edge;
  const y = reach * 2 > height ? height / 2 : Math.min(Math.max(height * FAN.at, reach), height - reach);
  return { ...fan, pivot: { x: width - FAN.lift, y } };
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
