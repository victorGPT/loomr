import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applySlashCompletion, fuzzyMatchSkills, slashToken } from "../core/slash.js";
import { BUILTIN_COMMANDS, handler } from "../cli/serve.js";

test("slashToken finds the /query the caret is in, at the start or after whitespace only", () => {
  expect(slashToken("/", 1)).toEqual({ start: 0, end: 1, query: "" });
  expect(slashToken("run /ref", 8)).toEqual({ start: 4, end: 8, query: "ref" });
  expect(slashToken("a\n/db", 5)).toEqual({ start: 2, end: 5, query: "db" });
  expect(slashToken("/reframe now", 3)).toEqual({ start: 0, end: 8, query: "re" }); // the whole word is replaced
  for (const [text, at] of [["and/or", 6], ["/plan ", 6], ["/usr/bin", 8], ["/usr/bin", 2], ["hello", 5], ["/x", 0], ["", 3]]) expect([text, at, slashToken(text, at)]).toEqual([text, at, null]);
});

const SKILLS = [
  { name: "in-your-own-words", description: "Restate the request" },
  { name: "diagnosing-bugs", description: "Loop for hard bugs" },
  { name: "reframe", description: "Look at it again" },
  { name: "init", description: "Write the agent file" },
  { name: "pr-review", description: "Sharpen a pull request" },
  { name: "unsharp", description: "" },
];
const names = (q, limit) => fuzzyMatchSkills(SKILLS, q, limit).map((s) => s.name);

test("fuzzyMatchSkills ranks prefix, initials, subsequence, name substring, then description", () => {
  expect(names("in")).toEqual(["init", "in-your-own-words", "diagnosing-bugs", "reframe"]); // the last by "again" in its description
  expect(names("iyow")).toEqual(["in-your-own-words"]);
  expect(names("db")).toEqual(["diagnosing-bugs"]);
  expect(names("ref")).toEqual(["reframe"]);
  expect(names("RFM")).toEqual(["reframe"]); // scattered letters, any case
  expect(names("sharp")).toEqual(["unsharp", "pr-review"]); // name substring above description
  expect(names("zzz")).toEqual([]);
});

test("fuzzyMatchSkills: an empty query lists by name up to the limit, with no duplicates", () => {
  expect(names("", 3)).toEqual(["diagnosing-bugs", "in-your-own-words", "init"]);
  expect(fuzzyMatchSkills([...SKILLS, ...SKILLS], "").length).toBe(SKILLS.length);
  expect(fuzzyMatchSkills([...SKILLS, ...SKILLS], "re").map((s) => s.name)).toEqual(["reframe", "pr-review", "in-your-own-words"]); // prefix, initials, description
});

test("applySlashCompletion writes /name and one space, the caret after it", () => {
  expect(applySlashCompletion("/iy", slashToken("/iy", 3), "in-your-own-words")).toEqual({ text: "/in-your-own-words ", cursor: 19 });
  expect(applySlashCompletion("do /re now", slashToken("do /re now", 6), "reframe")).toEqual({ text: "do /reframe now", cursor: 12 });
});

const skill = (root, name, description) => {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "SKILL.md"), "---\nname: " + name + "\ndescription: " + description + "\n---\n");
};

test("GET /api/skills: built-ins plus the Skills of the user and of the repo's live checkout, local first, cached briefly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "slash-")), home = join(dir, "home"), work = join(dir, "alpha"), worker = join(dir, "wt", "alpha");
  skill(join(home, ".claude/skills"), "mine", "A user skill");
  skill(join(home, ".claude/skills"), "plan", "My own planner");
  skill(join(work, ".claude/skills"), "ours", "A project skill");
  skill(join(worker, ".claude/skills"), "workers-only", "Not the lead's checkout");
  skill(join(home, "beta/.agents/skills"), "betas", "Found under the home checkout");
  const terminals = [{ address: "t9", state: "live", parent: "t1", cwd: worker }, { address: "t1", state: "live", agent: "claude-code", cwd: work }];
  const exec = async () => ({ code: 0, stdout: JSON.stringify({ terminals }), stderr: "" });
  const serve = handler({ env: { FEED_FILE: join(dir, "feed.jsonl"), HOME: home }, exec });
  const get = async (query) => { const r = await serve(new Request("http://localhost/api/skills" + query, { headers: { host: "localhost" } })); return { status: r.status, ...(await r.json()) }; };
  const local = (j) => j.skills.filter((s) => s.source === "skill").map((s) => s.name);

  const alpha = await get("?repo=alpha");
  expect(alpha.ok).toBe(true);
  expect(local(alpha)).toEqual(["mine", "ours", "plan"]);
  expect(alpha.skills.filter((s) => s.name === "plan")).toEqual([{ name: "plan", description: "My own planner", source: "skill" }]);
  for (const b of BUILTIN_COMMANDS) expect(alpha.skills.map((s) => s.name)).toContain(b.name);
  expect(local(await get("?repo=beta"))).toEqual(["betas", "mine", "plan"]);
  expect(local(await get("?repo=nowhere"))).toEqual(["mine", "plan"]);
  expect(local(await get(""))).toEqual(["mine", "plan"]);
  skill(join(home, ".claude/skills"), "late", "Added inside the TTL");
  expect(local(await get("?repo=alpha"))).toEqual(["mine", "ours", "plan"]);
  expect((await get("?repo=..%2Fetc")).status).toBe(400);
  serve.close();
});
