import { expect, test } from "bun:test";
import { FAN, awayAlert, fanArc, fanGeometry, fanLayout, hitCapsule, radialShown, repoTone } from "../web/src/radial-model.js";

const DESIGN = [[-44, -164.2], [-134.9, -103.5], [-170, 0], [-134.9, 103.5], [-44, 164.2]];
const boxes = (g) => g.points.map((p) => ({ l: g.pivot.x + p.x - FAN.cap / 2, r: g.pivot.x + p.x + FAN.cap / 2, t: g.pivot.y + p.y - FAN.capH / 2, b: g.pivot.y + p.y + FAN.capH / 2 }));
const overlap = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

test("radialShown: only a phone with two or more open workspaces, and never over the phone Outline", () => {
  expect(radialShown({ phone: false, repos: ["a", "b", "c"] })).toBe(false);
  expect(radialShown({ phone: true, repos: [] })).toBe(false);
  expect(radialShown({ phone: true, repos: ["a"] })).toBe(false);
  expect(radialShown({ phone: true, repos: ["a", "b"] })).toBe(true);
  expect(radialShown({ phone: true, repos: ["a", "b"], editing: true })).toBe(false);
});

test("awayAlert: a red dot only for a blocked card in a workspace other than the current one", () => {
  const blocked = new Map([["alpha", 2], ["beta", 0]]);
  expect(awayAlert(["alpha", "beta"], "alpha", blocked)).toBe(false);
  expect(awayAlert(["alpha", "beta"], "beta", blocked)).toBe(true);
  expect(awayAlert(["alpha", "beta", "gamma"], "", new Map())).toBe(false);
  expect(awayAlert(["alpha", "beta"], "", blocked)).toBe(true);
});

test("fanLayout: five workspaces sit on the Elyx design's ring, every 37.5 degrees from 105 to 255 at 170px", () => {
  const f = fanLayout(5);
  expect(f.radius).toBe(170);
  expect(f.step).toBe(37.5);
  expect(f.points.map((p) => p.deg)).toEqual([105, 142.5, 180, 217.5, 255]);
  f.points.forEach((p, i) => { expect(p.x).toBeCloseTo(DESIGN[i][0], 0); expect(p.y).toBeCloseTo(DESIGN[i][1], 0); });
});

test("fanLayout: the arc grows by 37.5 degrees a workspace up to 150, centred on the left; one workspace sits straight left", () => {
  expect([1, 2, 3, 5, 9].map(fanArc)).toEqual([0, 37.5, 75, 150, 150]);
  expect(fanLayout(2).points.map((p) => p.deg)).toEqual([161.25, 198.75]);
  const [one] = fanLayout(1).points;
  expect([one.deg, one.x, Math.abs(one.y) < 1e-9]).toEqual([180, -170, true]);
  expect(fanLayout(0).points).toEqual([]);
});

test("fanLayout: many workspaces widen the ring until no two neighbours overlap", () => {
  for (const n of [6, 7, 8, 10]) {
    const f = fanLayout(n);
    expect(f.points.length).toBe(n);
    f.points.slice(1).forEach((p, i) => {
      const q = f.points[i];
      expect(Math.abs(p.x - q.x) >= FAN.cap + FAN.gap || Math.abs(p.y - q.y) >= FAN.capH + FAN.gap).toBe(true);
    });
  }
  expect(fanLayout(10).radius).toBeGreaterThan(170);
  expect(fanLayout(10, { maxRadius: 200 }).radius).toBe(200);
});

test("fanGeometry: a 390x844 phone pivots 24px in from the right at 65% height, and the whole fan stays on screen", () => {
  const g = fanGeometry({ width: 390, height: 844 }, 5);
  expect(g.pivot.x).toBe(366);
  expect(g.pivot.y).toBeCloseTo(844 * 0.65, 5);
  for (const b of boxes(g)) { expect(b.l).toBeGreaterThanOrEqual(0); expect(b.r).toBeLessThanOrEqual(390); expect(b.t).toBeGreaterThanOrEqual(0); expect(b.b).toBeLessThanOrEqual(844); }
});

test("fanGeometry: small and crowded phones clamp the pivot and the ring so every capsule stays on screen", () => {
  for (const [width, height, n] of [[320, 568, 5], [320, 568, 8], [360, 640, 10], [375, 667, 3], [390, 844, 12]]) {
    const g = fanGeometry({ width, height }, n);
    for (const b of boxes(g)) {
      expect(b.l).toBeGreaterThanOrEqual(0);
      expect(b.r).toBeLessThanOrEqual(width);
      expect(b.t).toBeGreaterThanOrEqual(0);
      expect(b.b).toBeLessThanOrEqual(height);
    }
  }
  const g = fanGeometry({ width: 390, height: 844 }, 8);
  const bx = boxes(g);
  bx.slice(1).forEach((b, i) => expect(overlap(b, bx[i])).toBe(false));
});

test("hitCapsule: the thumb's direction from the pivot picks the capsule, a short wobble or a pull to the right picks none", () => {
  const f = fanLayout(5);
  f.points.forEach((p, i) => expect(hitCapsule(f.points, p.x, p.y, f.step)).toBe(i));
  f.points.forEach((p, i) => expect(hitCapsule(f.points, p.x * 0.3, p.y * 0.3, f.step)).toBe(i));
  expect(hitCapsule(f.points, -10, 5, f.step)).toBe(-1);
  expect(hitCapsule(f.points, 80, 0, f.step)).toBe(-1);
  expect(hitCapsule(f.points, 0, 120, f.step)).toBe(4);
  expect(hitCapsule(f.points, 60, 120, f.step)).toBe(-1);
  expect(hitCapsule([], -100, 0)).toBe(-1);
  const two = fanLayout(2);
  expect(hitCapsule(two.points, -100, -60, two.step)).toBe(0);
  expect(hitCapsule(two.points, -100, 60, two.step)).toBe(1);
  expect(hitCapsule(two.points, -100, -2, two.step)).toBe(0);
});

test("repoTone: blocked beats working beats idle; a workspace with no live agent is offline", () => {
  const space = (status, state = "live") => ({ orchs: [], sessions: [{ t: { address: "t1", agent: "claude-code", state, status } }] });
  expect(repoTone(1, space("working"))).toBe("blocked");
  expect(repoTone(0, space("working"))).toBe("working");
  expect(repoTone(0, space("idle"))).toBe("idle");
  expect(repoTone(0, undefined)).toBe("offline");
  expect(repoTone(0, { orchs: [], sessions: [] })).toBe("offline");
  expect(repoTone(0, { orchs: [{ t: { address: "t2", agent: "antigravity", state: "live", status: "idle" }, workers: [{ t: { address: "t3", agent: "claude-code", state: "live", status: "working" } }] }], sessions: [] })).toBe("working");
});
