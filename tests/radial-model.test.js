import { expect, test } from "bun:test";
import { awayAlert, radialItems } from "../web/src/radial-model.js";
import { spacesOf } from "../web/src/rail.js";

const lead = (terminal, extra = {}) => ({ terminal, repo: "alpha", agent: "claude-code", status: "idle", guarded: true, ...extra });
const live = (address, repo, extra = {}) => ({ address, repo, agent: "claude-code", state: "live", status: "idle", ...extra });
const thread = (id, repo, from, status = "OPEN") => ({ thread: id, repo, dispatcher_terminal: from, status });
const ring = ({ leads = [], terms = [], repos = ["alpha"], label = (r) => r, ...rest }) => radialItems({ repos, spaces: spacesOf(terms, leads), label, ...rest });
const alertOf = (items) => awayAlert(items.map((i) => i.key), items.find((i) => i.current)?.key, new Map(items.map((i) => [i.key, i.blocked])));

test("a repo with no Lead or one Lead stays one item that switches the repo", () => {
  const items = ring({ repos: ["alpha", "beta"], leads: [lead("t1", { custom_name: "Boss" })], terms: [live("t1", "alpha"), live("t4", "beta")], label: (r) => r.toUpperCase(), here: "alpha", lead: "t1",
    threads: [thread("B", "beta", "t9", "BLOCKED:needs_input")] });
  expect(items.map((i) => [i.key, i.repo, i.terminal, i.label, i.tag, i.tone, i.current])).toEqual([["alpha", "alpha", null, "ALPHA", "", "idle", true], ["beta", "beta", null, "BETA", "", "blocked", false]]);
  expect(alertOf(items)).toBe(true);
});

test("two Leads in the only repo are two items, the main one first, however the server lists them", () => {
  const items = ring({ leads: [lead("t2", { custom_name: "RAG", status: "working" }), lead("t1")], terms: [live("t2", "alpha"), live("t1", "alpha")], label: () => "Factory", here: "alpha", lead: "t2" });
  expect(items.map((i) => [i.key, i.terminal, i.label, i.tag, i.hint, i.current])).toEqual([["alpha:t1", "t1", "Factory", "", "Factory", false], ["alpha:t2", "t2", "RAG", "", "RAG \u00b7 Factory", true]]);
});

test("a Lead without a name reads as the repo and its place; two of one name keep their tags; a named main Lead shows its name", () => {
  const terms = ["t1", "t2", "t3"].map((t) => live(t, "alpha"));
  const names = (leads) => ring({ leads, terms }).map((i) => [i.label, i.tag].filter(Boolean).join(" "));
  expect(names([lead("t1"), lead("t2"), lead("t3")])).toEqual(["alpha", "alpha #2", "alpha #3"]);
  expect(names([lead("t1", { custom_name: "Boss" }), lead("t2", { custom_name: "RAG" }), lead("t3", { custom_name: "RAG" })])).toEqual(["Boss", "RAG #1", "RAG #2"]);
});

test("each Lead's light and the red dot follow the threads it owns; a thread of a Lead that is gone counts for the main one", () => {
  const leads = [lead("t1"), lead("t2")], terms = [live("t1", "alpha"), live("t2", "alpha"), live("t7", "alpha", { thread: "W", dispatcher: "t2", parent: "t2", status: "working" })];
  const at = (id, threads) => ring({ leads, terms, here: "alpha", lead: id, threads });
  const tones = (items) => items.map((i) => i.tone);
  expect(tones(at("t1", [thread("W", "alpha", "t2")]))).toEqual(["idle", "working"]);
  const asks = [thread("P", "alpha", "t2", "BLOCKED:needs_input")];
  expect([tones(at("t1", asks)), alertOf(at("t1", asks)), alertOf(at("t2", asks))]).toEqual([["idle", "blocked"], true, false]);
  const orphan = [thread("G", "alpha", "gone", "BLOCKED:needs_input")];
  expect([tones(at("t2", orphan)), alertOf(at("t1", orphan)), alertOf(at("t2", orphan))]).toEqual([["blocked", "working"], false, true]);
});

test("current needs both the open repo and the open Lead", () => {
  const leads = [lead("t1"), lead("t2")], terms = [live("t1", "alpha"), live("t2", "alpha"), live("t4", "beta")];
  const current = (here, id) => ring({ repos: ["alpha", "beta"], leads, terms, here, lead: id }).filter((i) => i.current).map((i) => i.key);
  expect([current("alpha", "t1"), current("alpha", "t2"), current("beta", "t2"), current("alpha", null)]).toEqual([["alpha:t1"], ["alpha:t2"], ["beta"], []]);
});
