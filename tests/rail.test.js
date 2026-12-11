import { expect, test } from "bun:test";
import { railOf, rowLabel, treeOf } from "../web/src/rail.js";

const T = [
  { address: "t237", agent: "antigravity" },
  { address: "t2", agent: "claude-code" },
  { address: "t9", name: "claude-web-ui", agent: "claude-code", parent: "t237", thread: "WEB-UI" },
  { address: "t8", name: "vite-dev", agent: "node", parent: "t9" },
  { address: "t6", agent: "claude-code", parent: "t237", thread: "WEB-PERM" },
  { address: "t5", agent: "zsh" },
  { address: "t4", name: "t4", agent: "claude-code" },
];

test("railOf: the active orchestrator is never a row below ORCH; its subtree nests under it, the rest keeps its order", () => {
  const { under, rest } = railOf(T, "t237");
  expect(under.map((r) => [r.t.address, r.depth])).toEqual([["t9", 1], ["t8", 2], ["t6", 1]]);
  expect(rest.map((r) => [r.t.address, r.depth])).toEqual([["t2", 0], ["t5", 0], ["t4", 0]]);
  expect([...under, ...rest].some((r) => r.t.address === "t237")).toBe(false);
});

test("railOf: no active orchestrator (local chat) or one not in scope leaves the tree whole", () => {
  expect(railOf(T, null)).toEqual({ under: [], rest: treeOf(T) });
  expect(railOf(T, "t999")).toEqual({ under: [], rest: treeOf(T) });
});

test("rowLabel: human labels + engine; the raw address only in the tooltip", () => {
  const threads = new Map([["WEB-UI", { thread: "WEB-UI", title: "重做工作台" }]]), orchs = new Set(["t237", "t2"]);
  const at = (a) => rowLabel(T.find((t) => t.address === a), { threads, orchs });
  expect(at("t237")).toMatchObject({ label: "ORCH", meta: "agy" });
  expect(at("t2")).toMatchObject({ label: "ORCH", meta: "claude" });
  expect(at("t9")).toMatchObject({ label: "重做工作台", meta: "Worker · claude · WEB-UI" });
  expect(at("t6")).toMatchObject({ label: "WEB-PERM", meta: "Worker · claude" }); // no title known: the thread name, not repeated
  expect(at("t8")).toMatchObject({ label: "vite-dev", meta: "Session · node" });
  expect(at("t5")).toMatchObject({ label: "Shell", meta: "zsh" });
  expect(at("t4")).toMatchObject({ label: "Session", meta: "claude" }); // a name that is just the address is no name
  for (const t of T) {
    const r = rowLabel(t, { threads, orchs });
    expect(r.label + " " + r.meta).not.toMatch(new RegExp("(^|[^A-Za-z0-9])" + t.address + "([^A-Za-z0-9]|$)"));
    expect(r.tip).toContain(t.address);
  }
});
