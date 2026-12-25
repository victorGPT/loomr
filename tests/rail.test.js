import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { LED_COLOR, leadState, taskStatus, terminalState } from "../core/view.js";
import { bareName, byline, orchNames, roleName } from "../web/src/orch.js";
import { countNeeds, currentRow, isLive, leadsOf, needKey, needsOf, orchOnly, ownedBy, ownerOf, pickSpace, placeOf, projectLead, readOrchMode, readSide, rowLabel, spaceOpen, spacesOf, writeOrchMode, writeSide } from "../web/src/rail.js";

const T = [
  { address: "t237", agent: "antigravity" },
  { address: "t2", agent: "claude-code" },
  { address: "t9", name: "claude-web-ui", agent: "claude-code", parent: "t237", thread: "WEB-UI" },
  { address: "t8", name: "vite-dev", agent: "node", parent: "t9" },
  { address: "t6", agent: "claude-code", parent: "t237", thread: "WEB-PERM" },
  { address: "t5", agent: "zsh" },
  { address: "t4", name: "t4", agent: "claude-code" },
];

const R = T.map((t) => ({ repo: "alpha", ...t }));
const ids = (rows) => rows.map((r) => [r.t.address, r.depth]);

test("leadsOf: Lead only when guarded or running a live worker; a lone or busy plain session never is; Leads lead the list", () => {
  const marks = (list, terms) => leadsOf(list, terms).map((o) => [o.terminal, o.orch]);
  expect(marks([{ terminal: "solo", repo: "x", agent: "claude-code", guarded: false }], [{ address: "solo", agent: "claude-code" }])).toEqual([["solo", false]]);
  expect(marks([{ terminal: "g", guarded: true }], [])).toEqual([["g", true]]);
  expect(marks([{ terminal: "a", guarded: false, status: "working" }, { terminal: "b", guarded: false }], [{ address: "a" }, { address: "b" }, { address: "w", agent: "claude-code", parent: "b" }]))
    .toEqual([["b", true], ["a", false]]);
  expect(marks([{ terminal: "a" }], [{ address: "s", agent: "zsh", parent: "a" }])).toEqual([["a", false]]);
  expect(marks([{ terminal: "a" }], [{ address: "s", agent: "zsh", parent: "a", thread: "X" }])).toEqual([["a", true]]);
  expect(marks([{ terminal: "a" }], [{ address: "a", agent: "codex", parent: "a" }])).toEqual([["a", false]]);
  expect(marks([{ terminal: "a" }], undefined)).toEqual([["a", false]]);
  expect(leadsOf()).toEqual([]);
});

test("spacesOf: guarded:false without a worker is a plain session, even alone in its workspace; guarded:true or with a worker is a Lead", () => {
  const terms = [
    { address: "t2rb", agent: "antigravity", repo: "roubao" }, { address: "t2qk", agent: "antigravity", repo: "roubao" },
    { address: "t2vy", name: "nightly-1211", agent: "claude-code", repo: "roubao-nightly-1211" },
    { address: "t237", agent: "antigravity", repo: "nawaban" }, { address: "t2w3", agent: "claude-code", parent: "t237", repo: "nawaban", thread: "X" },
  ];
  const s = spacesOf(terms, [{ terminal: "t2rb", repo: "roubao", guarded: true }, { terminal: "t237", repo: "nawaban", guarded: false },
    { terminal: "t2qk", repo: "roubao", guarded: false }, { terminal: "t2vy", repo: "roubao-nightly-1211", guarded: false }]);
  const at = (r) => [s.get(r).orchs.map((o) => o.id), s.get(r).sessions.map((x) => x.t.address)];
  expect(at("roubao")).toEqual([["t2rb"], ["t2qk"]]);
  expect(at("roubao-nightly-1211")).toEqual([[], ["t2vy"]]);
  expect(at("nawaban")).toEqual([["t237"], []]);
  const orchs = new Set([...s.values()].flatMap((x) => x.orchs.map((o) => o.id)));
  expect(rowLabel(terms[1], { orchs })).toMatchObject({ label: "Session", meta: "agy", role: "Session" });
  expect(rowLabel(terms[2], { orchs })).toMatchObject({ label: "nightly-1211", role: "Session" });
});

test("spacesOf: each workspace holds its Leads (the list's order) with their subtrees; every other root is a session", () => {
  const s = spacesOf([...R, { address: "t50", agent: "claude-code", repo: "beta", thread: "DOCS" }], [{ terminal: "t2", repo: "alpha", guarded: true }, { terminal: "t237", repo: "alpha" }]);
  const a = s.get("alpha");
  expect(a.orchs.map((o) => o.id)).toEqual(["t2", "t237"]);
  expect(ids(a.orchs[0].workers)).toEqual([]);
  expect(ids(a.orchs[1].workers)).toEqual([["t9", 1], ["t8", 2], ["t6", 1]]);
  expect(ids(a.sessions)).toEqual([["t5", 0], ["t4", 0]]);
  expect(s.get("beta")).toMatchObject({ orchs: [], away: [] });
  expect(ids(s.get("beta").sessions)).toEqual([["t50", 0]]);
});

test("spacesOf: Leads of one workspace on the same engine carry their Chat capsule's #1/#2, whoever the list puts first; a lone one carries none", () => {
  const list = [{ terminal: "t9z", repo: "alpha", agent: "antigravity", guarded: true }, { terminal: "t2", repo: "alpha", agent: "claude-code", guarded: true },
    { terminal: "t237", repo: "alpha", agent: "antigravity", guarded: true }, { terminal: "b", repo: "beta", agent: "antigravity", guarded: true }];
  const terms = list.map((o) => ({ address: o.terminal, agent: o.agent, repo: o.repo }));
  const tags = (l) => Object.fromEntries([...spacesOf(terms, l).values()].flatMap((s) => s.orchs.map((o) => [o.id, o.tag])));
  expect(tags(list)).toEqual({ t237: "#1", t9z: "#2", t2: undefined, b: undefined });
  expect(tags([...list].reverse())).toEqual(tags(list));
  const names = orchNames(leadsOf(list.filter((o) => o.repo === "alpha"), terms));
  for (const id of ["t237", "t9z"]) expect(names[id]).toBe("Lead · agy " + tags(list)[id]);
  expect(tags(list.slice(1))).toEqual({ t2: undefined, t237: undefined, b: undefined });
});

test("named Leads: the name is the label in the rail and the capsules, and only two that read the same are numbered", () => {
  const o = (terminal, agent, custom_name) => ({ terminal, repo: "alpha", agent, guarded: true, ...(custom_name ? { custom_name } : {}) });
  const read = (list) => {
    const rail = spacesOf(list.map((x) => ({ address: x.terminal, agent: x.agent, repo: "alpha" })), list).get("alpha").orchs, caps = orchNames(leadsOf(list));
    return Object.fromEntries(rail.map((x) => [x.id, [x.name ?? null, x.tag ?? null, caps[x.id]]]));
  };
  expect(read([o("a", "antigravity", "Atlas"), o("b", "antigravity")])).toEqual({ a: ["Atlas", null, "Lead Atlas"], b: [null, null, "Lead · agy"] });
  expect(read([o("a", "antigravity", "Atlas"), o("b", "claude-code", "Atlas"), o("c", "claude-code")])).toEqual({ a: ["Atlas", "#1", "Lead Atlas #1"], b: ["Atlas", "#2", "Lead Atlas #2"], c: [null, null, "Lead · claude"] });
  expect(read([o("a", "antigravity"), o("b", "claude-code", "agy")])).toEqual({ a: [null, "#1", "Lead · agy #1"], b: ["agy", "#2", "Lead agy #2"] });
  const t = { address: "t1", agent: "antigravity", cwd: "/w" }, orchs = new Set(["t1"]);
  expect(rowLabel(t, { orchs, name: "Atlas" }).tip).toBe("Lead Atlas · agy · t1 · /w");
  expect(rowLabel(t, { orchs }).tip).toBe("Lead · t1 · /w");
  const s = [{ terminal: "t2", repo: "alpha", agent: "codex", custom_name: "Scratch" }];
  expect(orchNames(leadsOf(s))).toEqual({ t2: "Scratch" });
  expect(spacesOf([{ address: "t2", agent: "codex", repo: "alpha" }], s).get("alpha").sessions[0].t.name).toBe("Scratch");
});

test("spacesOf: a worker on another repo's thread stays under its Lead; its own repo only points there", () => {
  const s = spacesOf([{ address: "o", agent: "antigravity", repo: "hq" }, { address: "w", agent: "claude-code", parent: "o", repo: "lib", thread: "X" }], [{ terminal: "o", repo: "hq" }]);
  expect(ids(s.get("hq").orchs[0].workers)).toEqual([["w", 1]]);
  expect(s.get("lib")).toMatchObject({ orchs: [], sessions: [] });
  expect(s.get("lib").away.map((x) => [x.t.address, x.repo])).toEqual([["w", "hq"]]);
});

test("spacesOf: no terminal is ever lost or shown twice, whatever the parents (exited, self, a cycle)", () => {
  const odd = [...R, { address: "a", parent: "b", repo: "alpha" }, { address: "b", parent: "a", repo: "alpha" }, { address: "c", parent: "c", repo: "alpha" }, { address: "d", parent: "gone", repo: "alpha" }];
  const s = spacesOf(odd, [{ terminal: "t237", repo: "alpha" }, { terminal: "late", repo: "alpha", agent: "codex", guarded: true }]).get("alpha");
  const seen = [...s.orchs.flatMap((o) => [o.id, ...o.workers.map((r) => r.t.address)]), ...s.sessions.map((r) => r.t.address)];
  expect(seen.sort()).toEqual([...odd.map((t) => t.address), "late"].sort());
});

test("spacesOf: a live Loomr worker whose Lead is gone joins its repo's live Lead with its own subtree; other agents and a live parent stay", () => {
  const terms = [
    { address: "t3b2", agent: "claude-code", repo: "roubao" },
    { address: "w", agent: "claude-code", repo: "roubao", parent: "t38w", thread: "A" },
    { address: "ww", agent: "codex", repo: "roubao", parent: "w" },
    { address: "plain", agent: "codex", repo: "roubao", parent: "t38w" },
    { address: "solo", agent: "codex", repo: "roubao", parent: null },
    { address: "p", agent: "codex", repo: "roubao" },
    { address: "c", agent: "codex", repo: "roubao", parent: "p" },
    { address: "far", agent: "codex", repo: "nolead", parent: "t38w", thread: "B" },
  ];
  const all = spacesOf(terms, [{ terminal: "t3b2", repo: "roubao", guarded: true }]), s = orchOnly(all).get("roubao");
  expect(ids(s.orchs[0].workers)).toEqual([["w", 1], ["ww", 2]]);
  expect(ids(all.get("roubao").sessions)).toEqual([["plain", 0], ["solo", 0], ["p", 0], ["c", 1]]);
  expect(ids(all.get("nolead").sessions)).toEqual([["far", 0]]);
});

test("placeOf: the workspace a terminal sits in, and its Lead's fold when it is a worker; a session hides under none", () => {
  const s = spacesOf(R, [{ terminal: "t237", repo: "alpha" }]);
  expect(placeOf(s, "t237")).toEqual({ repo: "alpha", group: null });
  expect(placeOf(s, "t8")).toEqual({ repo: "alpha", group: "orch:t237" });
  expect(placeOf(s, "t4")).toEqual({ repo: "alpha", group: null });
  expect(placeOf(s, "t999")).toBeNull();
});

test("currentRow: one grey row — the focused agent, else All while it is the scope, else the Chat's Lead", () => {
  const at = (o) => currentRow({ focus: null, repo: "", orchPicked: false, orchRow: "t237", ...o });
  expect(at({})).toBe("*");
  expect(at({ orchPicked: true })).toBe("t237");
  expect(at({ repo: "alpha" })).toBe("t237");
  expect(at({ focus: "t9" })).toBe("t9");
  expect(at({ repo: "alpha", focus: "t9" })).toBe("t9");
});

test("readSide / writeSide: the left column's fold survives a reload; unset or junk leaves it to the width", () => {
  const m = new Map(), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  expect(readSide(store)).toBeNull();
  writeSide(store, false); expect(readSide(store)).toBe(false);
  writeSide(store, true); expect(readSide(store)).toBe(true);
  store.setItem("loomr.side", "junk"); expect(readSide(store)).toBeNull();
});

test("orchOnly: only workspaces with a live Lead, only the Leads and their workers; the full directory is left as it was", () => {
  const terms = [...R,
    { address: "b1", agent: "claude-code", repo: "beta", thread: "BETA", status: "blocked" },
    { address: "w", agent: "claude-code", parent: "t237", repo: "lib", thread: "X" }];
  const full = spacesOf(terms, [{ terminal: "t237", repo: "alpha" }, { terminal: "t2", repo: "alpha" }, { terminal: "g", repo: "gamma", agent: "codex", guarded: true }]);
  const before = structuredClone(full), only = orchOnly(full);
  expect([...full.keys()].sort()).toEqual(["alpha", "beta", "gamma", "lib"]);
  expect([...only.keys()].sort()).toEqual(["alpha", "gamma"]);
  expect(only.get("alpha").orchs.map((o) => o.id)).toEqual(["t237"]);
  expect(ids(only.get("alpha").orchs[0].workers)).toEqual([["t9", 1], ["t8", 2], ["t6", 1], ["w", 1]]);
  expect(only.get("gamma").orchs.map((o) => [o.id, o.workers.length])).toEqual([["g", 0]]);
  for (const s of only.values()) expect([s.sessions, s.away]).toEqual([[], []]);
  for (const id of ["t2", "t4", "t5", "b1"]) expect(placeOf(only, id)).toBeNull();
  expect(full).toEqual(before);
  expect(orchOnly(spacesOf(terms, [])).size).toBe(0);
});

test("spaceOpen: a workspace with a live Lead, worker or session starts open, an empty one folded; the reader's choice wins and the default is not stored", () => {
  const s = spacesOf([{ address: "a1", agent: "codex", repo: "lone" }, { address: "z1", agent: "zsh", repo: "shell" }, { address: "o", agent: "codex", repo: "led" },
    { address: "w", agent: "codex", parent: "o", thread: "X", repo: "away" }], [{ terminal: "o", repo: "led" }]);
  expect(["lone", "shell", "led", "away", "threads-only"].map((r) => spaceOpen(new Map(), r, s.get(r)))).toEqual([true, false, true, false, false]);
  expect(isLive(undefined)).toBe(false);
  const folded = pickSpace(new Map(), "led", false, s.get("led"));
  expect([...folded]).toEqual([["led", false]]);
  expect([spaceOpen(folded, "led", s.get("led")), spaceOpen(folded, "lone", s.get("lone"))]).toEqual([false, true]);
  expect([...pickSpace(folded, "led", true, s.get("led"))]).toEqual([]);
  const opened = pickSpace(folded, "threads-only", true, undefined);
  expect([...opened]).toEqual([["led", false], ["threads-only", true]]);
  expect(spaceOpen(opened, "threads-only", undefined)).toBe(true);
  expect([...folded]).toEqual([["led", false]]);
});

test("needsOf / countNeeds: blocked threads and blocked agents by workspace, one waiting twice counts once; Lead mode's hidden ones", () => {
  const terms = [{ address: "o", agent: "codex", repo: "a" }, { address: "w1", agent: "codex", parent: "o", thread: "A1", repo: "a", status: "blocked" }, { address: "w2", agent: "codex", parent: "o", thread: "B1", repo: "b", status: "working" },
    { address: "s1", agent: "codex", repo: "a", status: "blocked" }, { address: "s2", agent: "codex", repo: "c", status: "blocked" }, { address: "s3", agent: "codex", repo: "c", status: "working" }];
  const threads = [{ thread: "A1", repo: "a", status: "BLOCKED:needs_input" }, { thread: "A2", repo: "a", status: "OPEN" }, { thread: "B1", repo: "b", status: "BLOCKED:awaiting_approval" }, { thread: "B2", repo: "b", status: "BLOCKED:needs_input" }];
  const all = spacesOf(terms, [{ terminal: "o", repo: "a" }]), needs = needsOf(all, new Map(threads.map((t) => [t.thread, t])));
  expect(Object.fromEntries([...needs].map(([r, k]) => [r, [...k].sort()]))).toEqual({ a: ["A1", "B1", "s1"], b: ["B1", "B2"], c: ["s2"] });
  expect(countNeeds(needs)).toBe(5);
  expect(countNeeds(needs, orchOnly(all).keys())).toBe(2);
  expect(countNeeds(needs, ["a", "b", "c"])).toBe(0);
  expect(countNeeds(needsOf(new Map(), new Map()))).toBe(0);
});

test("readOrchMode / writeOrchMode: off by default and on junk; the choice survives a reload", () => {
  const m = new Map(), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  expect(readOrchMode(store)).toBe(false);
  writeOrchMode(store, true); expect(readOrchMode(store)).toBe(true);
  writeOrchMode(store, false); expect(readOrchMode(store)).toBe(false);
  store.setItem("loomr.leadMode", "junk"); expect(readOrchMode(store)).toBe(false);
});

test("readOrchMode: the key from before the rename counts until the switch is used once, then never again", () => {
  const m = new Map([["loomr.orchMode", "on"]]), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  expect(readOrchMode(store)).toBe(true);
  writeOrchMode(store, false);
  expect([readOrchMode(store), Object.fromEntries(m)]).toEqual([false, { "loomr.orchMode": "on", "loomr.leadMode": "off" }]);
});

test("a decision's byline and a capsule's short face say Lead, not the stored role", () => {
  expect(roleName("orchestrator")).toBe("Lead");
  expect(roleName("worker")).not.toBe("Lead");
  expect(byline({ role: "orchestrator", author: "me", terminal: "t1" })).toMatch(/^Lead\b/);
  expect([bareName("Lead Atlas", "Lead"), bareName("Lead · agy #1", "Lead"), bareName("Session · agy", "Session"), bareName("nightly", null)]).toEqual(["Atlas", "agy #1", "agy", "nightly"]);
});

test("rowLabel: human labels + engine; the raw address only in the tooltip", () => {
  const threads = new Map([["WEB-UI", { thread: "WEB-UI", title: "重做工作台" }]]), orchs = new Set(["t237", "t2"]);
  const at = (a) => rowLabel(T.find((t) => t.address === a), { threads, orchs });
  expect(at("t237")).toMatchObject({ label: "Lead", meta: "agy" });
  expect(at("t2")).toMatchObject({ label: "Lead", meta: "claude" });
  expect(at("t9")).toMatchObject({ label: "重做工作台", meta: "Worker · claude · WEB-UI" });
  expect(at("t6")).toMatchObject({ label: "WEB-PERM", meta: "Worker · claude" });
  expect(at("t8")).toMatchObject({ label: "vite-dev", meta: "Session · node" });
  expect(at("t5")).toMatchObject({ label: "Shell", meta: "zsh" });
  expect(at("t4")).toMatchObject({ label: "Session", meta: "claude" });
  for (const t of T) {
    const r = rowLabel(t, { threads, orchs });
    expect(r.label + " " + r.meta).not.toMatch(new RegExp("(^|[^A-Za-z0-9])" + t.address + "([^A-Za-z0-9]|$)"));
    expect(r.tip).toContain(t.address);
  }
});

test("a workspace row is two targets: the chevron only folds, the name only scopes; the scope alone is bold", async () => {
  const read = (p) => Bun.file(new URL("../web/src/" + p, import.meta.url)).text(), [tree, herd, css] = await Promise.all(["tree.js", "herd.jsx", "index.css"].map(read));
  expect(tree.match(/toggleSpace: (.*),\n/)[1]).not.toMatch(/scope|setRepo/);
  expect(tree).toContain("scope: (r) => { if (r) expand(r); scope(r); }");
  const row = herd.slice(herd.indexOf("data-space-row={p.r}"), herd.indexOf("<Folder r={p.r}"));
  expect(row).toMatch(/data-space-fold=\{p\.r\}[^\n]*aria-expanded[^\n]*tree\.toggleSpace\(p\.r\)/);
  expect(row).toMatch(/data-space=\{p\.r\}[^\n]*tree\.scope\(p\.r\)/);
  expect(row).toContain('scoped() && "scoped font-[640] text-ink"');
  expect(row).not.toContain('open() && "font');
  expect(css).toContain(".srow-space.scoped::before");
});

test("one fold style: every fold button is the same left chevron class, the worker count is no button, and no Sessions header is left", async () => {
  const [herd, css] = await Promise.all(["herd.jsx", "index.css"].map((p) => Bun.file(new URL("../web/src/" + p, import.meta.url)).text()));
  const folds = [...herd.matchAll(/<button type="button"[^\n]*data-(?:space-)?fold=[^\n]*/g)].map((m) => m[0]);
  expect(folds).toHaveLength(2);
  for (const f of folds) expect(f).toContain('class="srow-chev"');
  expect(herd.match(/<ChevronRight /g)).toHaveLength(2);
  expect(herd).toMatch(/<span class="srow-count"/);
  expect(herd + css).not.toMatch(/data-sessions|Sessions \(|srow-fold|[▸▾]/);
});

test("spacesOf: a workspace's label is the Herdr name its Leads (else sessions) sit in; the repo stays its key", () => {
  const terms = [
    { address: "t2zq", agent: "antigravity", repo: "roubao", workspace: "Software factory" },
    { address: "t9", agent: "claude-code", parent: "t2zq", repo: "roubao", thread: "R1", workspace: "Software factory" },
    { address: "t5", agent: "codex", repo: "beta", workspace: null },
    { address: "t6", agent: "codex", repo: "gamma", workspace: "软件工厂" },
  ];
  const s = spacesOf(terms, [{ terminal: "t2zq", repo: "roubao", workspace: "Software factory", guarded: true }, { terminal: "late", repo: "delta", workspace: "Delta Lab", guarded: true }]);
  expect([...s.values()].map((x) => [x.repo, x.workspace])).toEqual([["roubao", "Software factory"], ["delta", "Delta Lab"], ["beta", null], ["gamma", "软件工厂"]]);
  expect(orchOnly(s).get("roubao").workspace).toBe("Software factory");
});

const webSrc = (p) => readFileSync(new URL("../web/src/" + p, import.meta.url), "utf8");
const LIVE_NOT_WORKING = ["done", "idle", "unauthenticated", "starting", null, undefined];
const look = (term, thread) => { const st = terminalState(term, thread); return [st.tone, LED_COLOR[st.tone], st.label]; };

test("agent LEDs are a strict traffic light: green only while working, red when blocked, amber for every other live status, hollow only offline", () => {
  expect(LED_COLOR).toEqual({ blocked: "red", working: "green", unverified: "amber", idle: "amber", offline: "hollow" });
  const ask = { status: "BLOCKED:awaiting_approval" }, run = { status: "LIVE:t1" };
  for (const th of [undefined, run]) {
    expect(look({ status: "working" }, th)).toEqual(["working", "green", "Working"]);
    for (const status of LIVE_NOT_WORKING) expect([status, ...look({ status }, th)]).toEqual([status, "idle", "amber", "Idle"]);
    for (const status of ["blocked", "error"]) expect(look({ status }, th)).toEqual(["blocked", "red", "Blocked"]);
  }
  for (const status of ["working", "done", null]) expect(look({ status }, ask)).toEqual(["blocked", "red", "Blocked"]);
  expect(look(null, ask)).toEqual(["offline", "hollow", "Offline"]);
});

test("the rail's LED and its thread's badge agree for every status, and a red LED is what the rail counts as a need", () => {
  for (const s of ["working", "blocked", "error", ...LIVE_NOT_WORKING]) for (const status of ["LIVE:t1", "BLOCKED:needs_input"]) {
    const th = { thread: "X", status, terminal: "t1", terminal_status: s, verified: false }, term = { address: "t1", thread: "X", status: s }, [, color] = look(term, th);
    expect([s, status, color]).toEqual([s, status, LED_COLOR[taskStatus(th).tone]]);
    expect([s, status, needKey(term, new Map([["X", th]])) !== null]).toEqual([s, status, color === "red"]);
  }
});

test("the active Lead's rail LED and the Chat header share leadState: green only on a turn in progress, red on blocked or a lost link, hollow without a link, else amber", () => {
  const led = (o) => LED_COLOR[leadState(o).tone], herdr = (status) => led({ mode: "herdr", status, link: "error", waiting: true });
  expect(["working", "blocked", "error"].map(herdr)).toEqual(["green", "red", "red"]);
  for (const status of LIVE_NOT_WORKING) expect([status, herdr(status)]).toEqual([status, "amber"]);
  const direct = (link, waiting = false) => led({ mode: "local", link, waiting });
  expect(["open", "connecting", "idle", "error"].map((l) => direct(l))).toEqual(["amber", "amber", "hollow", "red"]);
  expect(direct("open", true)).toBe("green");
  expect(led({ mode: "loading" })).toBe("amber");
});

test("no web module keeps a copy of the LED colours or the status rules: every light is LED_COLOR of a panel.js state", () => {
  const src = Object.fromEntries(readdirSync(new URL("../web/src/", import.meta.url)).filter((f) => /\.jsx?$/.test(f)).map((f) => [f, webSrc(f)]));
  for (const [f, s] of Object.entries(src)) {
    const code = s.replace(/^const TL_DOT = .*$/m, "");
    expect([f, code.match(/\b(?:blocked|working|busy|idle|done|unverified|offline): \[?["'](?:red|green|amber|hollow)|["'\x60](?:amber|green pulse|red pulse)\b/g)]).toEqual([f, null]);
    expect([f, code.match(/terminal_status|startsWith\("(?:BLOCKED|LIVE)|\bstatus === "working"/g)]).toEqual([f, null]);
  }
  expect(src["bits.jsx"]).toMatch(/export const Dot = .*data-led=\{props\.led\} class=\{cn\("dot", LED_COLOR\[props\.led\]/);
  for (const f of ["herd.jsx", "chat.jsx"]) expect(src[f]).toContain("leadState({ mode: ");
  expect(src["herd.jsx"].match(/terminalState\(/g)).toHaveLength(2);
});

test("a repo's threads by Lead: the live dispatcher owns one, the main Lead takes the rest, and the main Lead stays the same whoever is busy", () => {
  const lead = (terminal, guarded = true) => ({ terminal, repo: "alpha", agent: "claude-code", guarded });
  const leadsIn = (list) => spacesOf(list.map((o) => ({ address: o.terminal, agent: o.agent, repo: "alpha" })), list).get("alpha").orchs;
  const leads = leadsIn([lead("t3b0"), lead("t9"), lead("t10")]);
  expect(leads.map((o) => o.id)).toEqual(["t9", "t10", "t3b0"]);
  expect(leadsIn([lead("t10"), lead("t3b0"), lead("t9")]).map((o) => o.id)).toEqual(["t9", "t10", "t3b0"]);
  const mixed = [lead("t2", false), lead("t10"), lead("t9")], worked = [...mixed.map((o) => ({ address: o.terminal, agent: o.agent, repo: "alpha" })), { address: "w", agent: "codex", parent: "t2", repo: "alpha" }];
  for (const list of [mixed, [...mixed].reverse()]) {
    expect(leadsOf(list, worked).map((o) => [o.terminal, o.orch])).toEqual([["t9", true], ["t10", true], ["t2", true]]);
    expect(spacesOf(worked, list).get("alpha").orchs.map((o) => o.id)).toEqual(["t9", "t10", "t2"]);
  }
  expect(leadsOf([{ ...lead("t30"), repo: "beta" }, lead("t10"), lead("t9"), { ...lead("t4"), repo: "beta" }]).map((o) => o.terminal)).toEqual(["t4", "t30", "t9", "t10"]);

  const threads = [{ thread: "main", dispatcher_terminal: "t9" }, { thread: "topic", dispatcher_terminal: "t10" }, { thread: "gone", dispatcher_terminal: "t4" }, { thread: "none" }];
  const of = (list, id) => ownedBy(threads, list, id).map((t) => t.thread);
  expect(threads.map((t) => ownerOf(t, leads))).toEqual(["t9", "t10", "t9", "t9"]);
  expect([of(leads, "t9"), of(leads, "t10"), of(leads, "t3b0")]).toEqual([["main", "gone", "none"], ["topic"], []]);
  const left = leads.filter((o) => o.id !== "t10");
  expect(of(left, "t9")).toEqual(["main", "topic", "gone", "none"]);
  expect([of(leads, "plain"), of([], null), ownerOf(threads[0], [])]).toEqual([threads.map((t) => t.thread), threads.map((t) => t.thread), null]);
  expect([projectLead(leads, "t9"), projectLead(leads, "t10"), projectLead(leads, "plain"), projectLead(leads.slice(0, 1), "t9"), projectLead([], null)]).toEqual([null, "t10", null, null, null]);
});

test("the main Lead comes first in its repo, takes the threads no live Lead owns, and is the one the repo opens on; the mark moves all of it", () => {
  const list = (main) => ["t9", "t10", "t11"].map((terminal) => ({ terminal, repo: "alpha", agent: "claude-code", guarded: terminal !== "t11", ...(terminal === main ? { primary: true } : {}) }));
  const at = (main) => spacesOf(list(main).map((o) => ({ address: o.terminal, agent: o.agent, repo: "alpha" })).concat({ address: "w", agent: "codex", parent: "t11", repo: "alpha" }), list(main)).get("alpha").orchs;
  expect(leadsOf(list("t10")).map((o) => o.terminal)).toEqual(["t10", "t9", "t11"]);
  expect(at("t10").map((o) => [o.id, o.primary, o.guarded])).toEqual([["t10", true, true], ["t9", false, true], ["t11", false, false]]);
  expect(at("t11").map((o) => o.id)).toEqual(["t9", "t10", "t11"]);
  const gone = { thread: "gone", dispatcher_terminal: "t4" }, own = { thread: "own", dispatcher_terminal: "t9" };
  expect([null, "t9", "t10"].map((m) => ownerOf(gone, at(m)))).toEqual(["t9", "t9", "t10"]);
  expect(ownerOf(own, at("t10"))).toBe("t9");
  expect([projectLead(at(null), "t10"), projectLead(at("t10"), "t10"), projectLead(at("t10"), "t9")]).toEqual(["t10", null, "t9"]);
});
