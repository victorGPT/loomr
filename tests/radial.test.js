import { expect, test } from "bun:test";
import { FAN, awayAlert, fanArc, fanGeometry, fanLayout, hitCapsule, radialShown, repoTone } from "../web/src/radial-model.js";

const boxes = (g) => g.points.map((p) => ({ l: g.pivot.x + p.x - FAN.cap / 2, r: g.pivot.x + p.x + FAN.cap / 2, t: g.pivot.y + p.y - FAN.capH / 2, b: g.pivot.y + p.y + FAN.capH / 2 }));
const overlap = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

test("radialShown: always shown on a phone unless editing the phone Outline, even with 0 or 1 workspaces", () => {
  expect(radialShown({ phone: false, repos: ["a", "b", "c"] })).toBe(false);
  expect(radialShown({ phone: true, repos: [] })).toBe(true);
  expect(radialShown({ phone: true, repos: ["a"] })).toBe(true);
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

test("fanLayout: two and three workspaces sit on the upper arc ending straight left at 180 degrees", () => {
  expect([1, 2, 3, 4, 5, 9].map(fanArc)).toEqual([0, 37.5, 75, 90, 105, 105]);
  expect(fanLayout(2).points.map((p) => p.deg)).toEqual([142.5, 180]);
  expect(fanLayout(3).points.map((p) => p.deg)).toEqual([105, 142.5, 180]);
  expect(fanLayout(5).points.map((p) => p.deg)).toEqual([105, 131.25, 157.5, 183.75, 210]);
  const [one] = fanLayout(1).points;
  expect([one.deg, one.x, Math.abs(one.y) < 1e-9]).toEqual([180, -170, true]);
  expect(fanLayout(0).points).toEqual([]);
});

test("fanLayout: many workspaces widen the ring until no two neighbours overlap", () => {
  for (const n of [4, 5, 6, 7, 8]) {
    const f = fanLayout(n);
    expect(f.points.length).toBe(n);
    f.points.slice(1).forEach((p, i) => {
      const q = f.points[i];
      expect(Math.abs(p.x - q.x) >= FAN.cap + FAN.gap || Math.abs(p.y - q.y) >= FAN.capH + FAN.gap).toBe(true);
    });
  }
  expect(fanLayout(8).radius).toBeGreaterThan(170);
  expect(fanLayout(8, { maxRadius: 200 }).radius).toBe(200);
});

test("fanGeometry: a 390x844 phone pivots 24px in from the right at 65% height for 0 or 2 workspaces, keeping actions separated below the arc and clear of the composer", () => {
  const zero = fanGeometry({ width: 390, height: 844 }, 0);
  expect(zero.pivot.x).toBe(366);
  expect(zero.pivot.y).toBeCloseTo(844 * 0.65, 5);
  expect(zero.points).toEqual([]);
  expect(zero.actions.top + FAN.actionsH).toBeLessThanOrEqual(844 - FAN.bottomClear);
  const two = fanGeometry({ width: 390, height: 844 }, 2);
  expect(two.pivot.x).toBe(366);
  expect(two.pivot.y).toBeCloseTo(844 * 0.65, 5);
  const twoBoxes = boxes(two);
  for (const b of twoBoxes) {
    expect(b.l).toBeGreaterThanOrEqual(0);
    expect(b.r).toBeLessThanOrEqual(390);
    expect(b.t).toBeGreaterThanOrEqual(0);
    expect(b.b).toBeLessThan(two.actions.top);
  }
  expect(two.actions.top + FAN.actionsH).toBeLessThanOrEqual(844 - FAN.bottomClear);
});

test("fanGeometry: small and crowded phones keep every capsule and the lower actions clear of the viewport edges and composer", () => {
  for (const [width, height, n] of [[320, 568, 0], [320, 568, 2], [320, 568, 5], [320, 700, 2], [360, 700, 3], [375, 667, 3], [390, 844, 5], [390, 844, 8]]) {
    const g = fanGeometry({ width, height }, n);
    const bx = boxes(g);
    for (const b of bx) {
      expect(b.l).toBeGreaterThanOrEqual(0);
      expect(b.r).toBeLessThanOrEqual(width);
      expect(b.t).toBeGreaterThanOrEqual(0);
      expect(b.b + FAN.actionsGap - 1).toBeLessThanOrEqual(g.actions.top);
    }
    expect(g.actions.top).toBeGreaterThanOrEqual(0);
    expect(g.actions.top + FAN.actionsH).toBeLessThanOrEqual(height - FAN.bottomClear + 1);
    if (n <= 5) bx.slice(1).forEach((b, i) => expect(overlap(b, bx[i])).toBe(false));
  }
});

test("hitCapsule: the thumb's direction from the pivot picks the capsule, a short wobble or a pull toward actions/right picks none", () => {
  const f = fanLayout(5);
  f.points.forEach((p, i) => expect(hitCapsule(f.points, p.x, p.y, f.step)).toBe(i));
  f.points.forEach((p, i) => expect(hitCapsule(f.points, p.x * 0.3, p.y * 0.3, f.step)).toBe(i));
  expect(hitCapsule(f.points, -10, 5, f.step)).toBe(-1);
  expect(hitCapsule(f.points, 80, 0, f.step)).toBe(-1);
  expect(hitCapsule(f.points, 60, 120, f.step)).toBe(-1);
  expect(hitCapsule([], -100, 0)).toBe(-1);
  const two = fanLayout(2);
  expect(hitCapsule(two.points, -120, -90, two.step)).toBe(0);
  expect(hitCapsule(two.points, -130, 0, two.step)).toBe(1);
  expect(hitCapsule(two.points, -100, 90, two.step)).toBe(-1);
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
