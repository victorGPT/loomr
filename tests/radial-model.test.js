import { expect, test } from "bun:test";
import { awayAlert, radialItems } from "../web/src/radial-model.js";
import { leadWorkers, orchOnly, spacesOf, stuckWorkers } from "../web/src/rail.js";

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

test("a worker blocked or failed in its terminal lights the Lead it works for, counts once with its own question, and alerts from the other Lead", () => {
  const leads = [lead("t1"), lead("t2")], worker = (status) => live("t7", "alpha", { thread: "W", dispatcher: "t2", parent: "t2", status });
  const at = (id, status, state = "OPEN") => ring({ leads, terms: [live("t1", "alpha"), live("t2", "alpha"), worker(status)], here: "alpha", lead: id, threads: [thread("W", "alpha", "t2", state)] });
  for (const status of ["blocked", "error"]) {
    expect(at("t1", status).map((i) => [i.blocked, i.tone])).toEqual([[0, "idle"], [1, "blocked"]]);
    expect([alertOf(at("t1", status)), alertOf(at("t2", status))]).toEqual([true, false]);
  }
  expect(at("t1", "blocked", "BLOCKED:needs_input").map((i) => i.blocked)).toEqual([0, 1]);
  expect(at("t1", "working").map((i) => [i.blocked, i.tone])).toEqual([[0, "idle"], [0, "working"]]);
  const single = ring({ repos: ["alpha", "beta"], leads: [lead("t1")], terms: [live("t1", "alpha"), live("t7", "alpha", { parent: "t1", status: "blocked" }), live("t4", "beta")], here: "beta" });
  expect([single.map((i) => i.tone), alertOf(single)]).toEqual([["blocked", "idle"], true]);
});

test("stuckWorkers: a Lead sees only its own workers, the main one also those of a Lead that is gone, no Lead the whole repo; a worker with a question of its own is left to that card", () => {
  const w = (id, from, extra = {}) => live(id, "alpha", { thread: "T-" + id, dispatcher: from, parent: from, status: "blocked", ...extra });
  const terms = [live("t1", "alpha"), live("t2", "alpha", { status: "blocked" }), w("t5", "t1"), w("t6", "t2", { status: "error" }), w("t7", "gone"), w("t8", "t2"), w("t9", "t2", { status: "idle" }), live("t3", "alpha", { status: "blocked" }), live("t4", "beta", { thread: "B", status: "blocked" })];
  const spaces = spacesOf(terms, [lead("t1"), lead("t2")]), byId = new Map([thread("T-t8", "alpha", "t2", "BLOCKED:needs_input"), { ...thread("T-t6", "alpha", "t2"), title: "Six" }].map((t) => [t.thread, t]));
  const of = (repo, id) => stuckWorkers(spaces, repo, id, byId).map((x) => x.address).sort();
  expect([of("alpha", "t1"), of("alpha", "t2"), of("alpha", null), of("", null), of("none", null)]).toEqual([["t5", "t7"], ["t6"], ["t5", "t6", "t7"], ["t4", "t5", "t6", "t7"], []]);
  expect(stuckWorkers(spaces, "alpha", "t2", byId)[0]).toMatchObject({ address: "t6", status: "error", title: "Six", thread: "T-t6" });
});

test("one set of workers per Lead: the main one also answers for a threaded session with no Lead, never for a plain session or another repo's worker, in Lead mode too", () => {
  const leads = [lead("t1"), lead("t2"), lead("h1", { repo: "hq" })], base = [live("t1", "alpha"), live("t2", "alpha"), live("h1", "hq"), live("t11", "alpha")];
  const at = (extra, byId = new Map()) => {
    const terms = [...base, ...extra], spaces = spacesOf(terms, leads), of = (repo, id) => stuckWorkers(spaces, repo, id, byId).map((x) => x.address);
    const items = ring({ repos: ["alpha", "hq"], leads, terms, here: "alpha", lead: "t2", threads: [...byId.values()] });
    return { spaces, ring: items.map((i) => i.blocked), tones: items.map((i) => i.tone), alert: alertOf(items), t1: of("alpha", "t1"), t2: of("alpha", "t2"), repo: of("alpha", null), hq: of("hq", "h1"), all: of("", null) };
  };
  expect(at([live("t3", "alpha", { status: "blocked" })])).toMatchObject({ ring: [0, 0, 0], tones: ["idle", "idle", "idle"], alert: false, t1: [], t2: [], repo: [], all: [] });
  const loose = at([live("t5", "alpha", { thread: "W", dispatcher: "t11", status: "blocked" })]);
  expect(loose.spaces.get("alpha").sessions.map((x) => x.t.address)).toContain("t5");
  expect(loose).toMatchObject({ ring: [1, 0, 0], tones: ["blocked", "idle", "idle"], alert: true, t1: ["t5"], t2: [], repo: ["t5"], all: ["t5"] });
  expect(leadWorkers(loose.spaces.get("alpha"), "t1").map((x) => x.t.address)).toEqual(["t5"]);
  expect(leadWorkers(orchOnly(loose.spaces).get("alpha"), "t1")).toEqual([]);
  const abroad = at([live("t6", "alpha", { thread: "X", dispatcher: "h1", parent: "h1", status: "error" })]);
  expect(abroad.spaces.get("alpha").away.map((x) => x.t.address)).toEqual(["t6"]);
  expect(abroad).toMatchObject({ ring: [0, 0, 1], t1: [], t2: [], repo: [], hq: ["t6"], all: ["t6"] });
});

test("stuckWorkers: a thread named like its own terminal is one question, not a stuck terminal as well", () => {
  const at = (status, state) => stuckWorkers(spacesOf([live("t1", "alpha"), live("t7", "alpha", { thread: "t7", dispatcher: "t1", parent: "t1", status })], [lead("t1")]), "alpha", "t1", new Map([["t7", thread("t7", "alpha", "t1", state)]])).map((x) => x.address);
  expect([at("idle", "BLOCKED:needs_input"), at("blocked", "BLOCKED:needs_input"), at("blocked", "OPEN"), at("idle", "OPEN")]).toEqual([[], [], ["t7"], []]);
});

test("current needs both the open repo and the open Lead", () => {
  const leads = [lead("t1"), lead("t2")], terms = [live("t1", "alpha"), live("t2", "alpha"), live("t4", "beta")];
  const current = (here, id) => ring({ repos: ["alpha", "beta"], leads, terms, here, lead: id }).filter((i) => i.current).map((i) => i.key);
  expect([current("alpha", "t1"), current("alpha", "t2"), current("beta", "t2"), current("alpha", null)]).toEqual([["alpha:t1"], ["alpha:t2"], ["beta"], []]);
});
