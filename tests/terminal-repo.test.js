import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../cli/feed.js";
import { setRole } from "../cli/guard.js";
import { REPO_RE } from "../cli/chat.js";
import { gitRepoName, listLiveOrchestrators, terminalRepos, workspaceOf } from "../cli/orch-bridge.js";
import { handler, terminalsView } from "../cli/serve.js";

// Herdr's workspace name is a label a person renames; the repo a terminal belongs to must not move with it.
const ROUBAO = "/Users/victor/商务中心/roubao";
const TERMS = [
  { address: "t2zq", agent: "antigravity", cwd: ROUBAO, where: "Software factory / 1", state: "live", status: "idle", turn: 40 },
  { address: "t31y", agent: "claude-code", cwd: ROUBAO, where: "软件工厂 / 5", state: "live", status: "idle", turn: 2 },
  // A guarded Lead whose hc cwd is where its terminal opened, not where its marker says it works.
  { address: "t303", agent: "antigravity", cwd: ROUBAO, where: "loomr / 1", state: "live", status: "working", turn: 9 },
  { address: "t9", agent: "claude-code", cwd: "/w/roubao-R1", where: "Software factory / 1", parent: "t2zq", state: "live", status: "working", turn: 3 },
];
const hcOf = (terms) => async (cmd) => (cmd[0] === "hc" && cmd[1] === "ls" ? { code: 0, stdout: JSON.stringify({ terminals: terms }), stderr: "" } : { code: 1, stdout: "", stderr: "" });

async function feed(terms = TERMS) {
  const file = join(mkdtempSync(join(tmpdir(), "term-repo-")), "feed-v2.jsonl");
  const env = { FEED_FILE: file, FEED_AUTHOR: "lead", FEED_TERMINAL: "t2zq", FEED_LIVE: "" }, exec = hcOf(terms);
  await run(["post", "--repo", "roubao", "--title", "Fix", "--thread", "R1"], { env, exec });
  await run(["dispatch", "R1", "--worker", "w", "--terminal", "t9", "--accept", "go"], { env, exec });
  await run(["post", "--repo", "loomr", "--title", "L", "--thread", "L1"], { env, exec });
  setRole(file, "t303", true, { terminal: "t303", agent: "agy", cwd: "/Users/victor/loomr" }); // a marker with a cwd and no repo
  return { file, exec };
}

test("AC1: a renamed workspace (spaces, CJK) keeps the repo its folder names; the name is only its workspace label", async () => {
  const { file, exec } = await feed();
  const { terminals } = await terminalsView(file, { env: { FEED_FILE: file, FEED_LIVE: "" }, exec });
  const by = Object.fromEntries(terminals.map((t) => [t.address, t]));
  expect([by.t2zq.repo, by.t2zq.workspace]).toEqual(["roubao", "Software factory"]);
  expect([by.t31y.repo, by.t31y.workspace]).toEqual(["roubao", "软件工厂"]);
  expect([by.t9.repo, by.t9.thread]).toEqual(["roubao", "R1"]);
  for (const t of terminals) expect(REPO_RE.test(t.repo)).toBe(true);
  const leads = await listLiveOrchestrators({ file, exec, env: {} });
  expect(leads.map((o) => [o.terminal, o.repo, o.workspace])).toEqual([["t303", "loomr", "loomr"], ["t2zq", "roubao", "Software factory"], ["t31y", "roubao", "软件工厂"]]);
  expect((await listLiveOrchestrators({ file, exec, env: {}, repo: "roubao" })).map((o) => o.terminal)).toEqual(["t2zq", "t31y"]);
  expect(await listLiveOrchestrators({ file, exec, env: {}, repo: "Software factory" })).toEqual([]);
});

test("AC2: a guarded Lead with a stale hc cwd takes its marker's repo, else its marker's cwd", async () => {
  const { file, exec } = await feed();
  const { terminals } = await terminalsView(file, { env: { FEED_FILE: file, FEED_LIVE: "" }, exec });
  expect(terminals.find((t) => t.address === "t303").repo).toBe("loomr");
  expect((await listLiveOrchestrators({ file, exec, env: {}, repo: "loomr" })).map((o) => o.terminal)).toEqual(["t303"]);
  // `loomr lead` records the repo itself: it wins over both cwds.
  setRole(file, "t303", true, { terminal: "t303", agent: "agy", cwd: ROUBAO, repo: "loomr" });
  expect(terminalRepos({ file })(TERMS[2]).repo).toBe("loomr");
  // A thread bound to a terminal still decides first.
  expect(terminalRepos({ file, threads: [{ thread: "X", repo: "lib", terminal: "hc:t303", updated: "1" }] })(TERMS[2])).toMatchObject({ repo: "lib", thread: "X" });
});

test("folders: the deepest segment a thread uses, else the git checkout (a worktree's main one), else the folder's name", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "term-repo-git-")));
  mkdirSync(join(root, "proj/.git/worktrees/proj-T1"), { recursive: true });
  mkdirSync(join(root, "proj/web/src"), { recursive: true });
  mkdirSync(join(root, "proj-T1/sub"), { recursive: true });
  writeFileSync(join(root, "proj-T1/.git"), "gitdir: " + join(root, "proj/.git/worktrees/proj-T1") + "\n");
  expect(gitRepoName(join(root, "proj/web/src"))).toBe("proj");
  expect(gitRepoName(join(root, "proj-T1/sub"))).toBe("proj");
  expect(gitRepoName(join(root, "nowhere"))).toBe(null);
  expect(gitRepoName("relative/dir")).toBe(null);
  const at = (cwd, threads = []) => terminalRepos({ threads })({ address: "t1", cwd, where: "Renamed space / 1" }).repo;
  expect(at(join(root, "proj-T1/sub"))).toBe("proj");
  expect(at(join(root, "proj/web/src"), [{ thread: "W", repo: "web" }])).toBe("web");
  expect(at("/x/商务中心")).toBe("Renamed-space"); // a folder name REPO_RE refuses falls through to the workspace
});

test("a child terminal with no repo of its own (no thread, marker, known repo or git checkout) takes its parent's", () => {
  const terms = [
    { address: "w1", agent: "claude-code", cwd: "/w/proj-T1", parent: "lead", where: "Renamed / 2" },
    { address: "dev", agent: "node", cwd: "/w/proj-T1/web", parent: "w1", where: "Renamed / 2" },
    { address: "a", parent: "b", cwd: "/w/x/web" }, { address: "b", parent: "a" },
  ];
  const id = terminalRepos({ threads: [{ thread: "T1", repo: "proj", terminal: "w1", updated: "1" }], terminals: terms });
  expect(id(terms[1])).toEqual({ repo: "proj", thread: null, workspace: "Renamed" });
  expect([id(terms[2]).repo, id(terms[3]).repo]).toEqual(["web", null]); // a parent cycle ends; then the folder's own name
});

test("the workspace name decides only as a last resort, and never as a repo REPO_RE refuses", () => {
  const at = (t) => terminalRepos()({ address: "t1", ...t });
  expect(at({ where: "beta / 2" })).toEqual({ repo: "beta", thread: null, workspace: "beta" });
  expect(at({ where: "Software factory / 1" }).repo).toBe("Software-factory");
  expect(at({ where: "  -- my  app!! / 1" }).repo).toBe("my-app");
  expect(at({ where: "软件工厂 / 1" })).toEqual({ repo: null, thread: null, workspace: "软件工厂" });
  expect(at({})).toEqual({ repo: null, thread: null, workspace: null });
  expect(workspaceOf({ where: "Software factory / 3" })).toBe("Software factory");
});

test("AC3: over HTTP a renamed workspace's Lead, threads and Chat all key on the stable repo, with no 400", async () => {
  const { file, exec } = await feed();
  const chat = { watch: () => {}, close: async () => {}, history: (repo) => ({ repo, messages: [] }) };
  const h = handler({ env: { FEED_FILE: file, FEED_LIVE: "", HOME: "/h" }, exec, chat });
  const get = (path) => h(new Request("http://127.0.0.1:4200" + path, { headers: { host: "127.0.0.1:4200" } }));
  const s = await (await get("/api/state")).json(), { terminals } = await (await get("/api/terminals")).json();
  const lead = terminals.find((t) => t.address === "t2zq");
  expect([lead.repo, lead.workspace]).toEqual(["roubao", "Software factory"]);
  expect(s.threads.filter((t) => t.repo === lead.repo).map((t) => t.thread)).toEqual(["R1"]);
  const list = await (await get("/api/orch/list?repo=" + lead.repo)).json();
  expect(list.orchestrators.map((o) => o.terminal)).toEqual(["t2zq", "t31y"]);
  const hist = await get("/api/chat/history?repo=" + encodeURIComponent(lead.repo));
  expect(hist.status).toBe(200);
  expect((await hist.json()).repo).toBe("roubao");
  for (const t of terminals) expect((await get("/api/chat/history?repo=" + encodeURIComponent(t.repo))).status).toBe(200);
});
