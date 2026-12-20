import { test, expect, afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as store from "../cli/prompts.js";
import { handler } from "../cli/serve.js";
import * as page from "../core/slash.js";

const { promptsPath, readPrompts, validatePrompts, writePrompts } = store;
const { PROMPT_ID_RE, appendPrompt, expandPrompt, fuzzyMatchSkills, promptItem, promptSlug, slashToken } = page;

const feedFile = () => join(mkdtempSync(join(tmpdir(), "prompts-")), "feed-v2.jsonl");
const SIMPLER = { id: "could-be-simpler", label: "能不能更简单", text: "Could this be simpler?\nShow me the smallest change.", pin: true, autoSend: false };
const SHIP = { id: "ship-it", label: "Ship it", text: "Commit, push and open a PR.", pin: false, autoSend: true };

test("the library sits beside the feed; a missing one reads as []", () => {
  const file = feedFile();
  expect(promptsPath(file)).toBe(join(dirname(file), "prompts.json"));
  expect(readPrompts(file)).toEqual([]);
});

test("writePrompts stores the list whole, atomically, and returns what readPrompts reads back", () => {
  const file = join(dirname(feedFile()), "not", "there", "yet", "feed-v2.jsonl"); // the folder is made
  expect(writePrompts(file, [SIMPLER, SHIP])).toEqual([SIMPLER, SHIP]);
  expect(readPrompts(file)).toEqual([SIMPLER, SHIP]);
  expect(() => writePrompts(file, [{ ...SIMPLER, text: " " }])).toThrow("needs a text");
  expect(readPrompts(file)).toEqual([SIMPLER, SHIP]); // a refused save leaves the old one
  expect(writePrompts(file, [])).toEqual([]);
  expect(readdirSync(dirname(file))).toEqual(["prompts.json"]); // no temp file left behind
});

test("a failed rename throws and leaves no temp file", () => {
  const file = feedFile();
  mkdirSync(promptsPath(file)); // a folder in its place: the rename cannot land
  expect(() => writePrompts(file, [SHIP])).toThrow();
  expect(readdirSync(dirname(file))).toEqual(["prompts.json"]);
});

test("a broken library throws, naming the file, instead of reading as empty", () => {
  const file = feedFile();
  for (const raw of ["{ not json", "{}", '[{"label":"x"}]']) {
    writeFileSync(promptsPath(file), raw);
    expect(() => readPrompts(file)).toThrow(promptsPath(file));
  }
});

test("validatePrompts: ids are derived or checked, labels tidied, flags default to false, unknown keys dropped", () => {
  expect(validatePrompts([{ label: "  Ship\n it ", text: "go", extra: 1 }])).toEqual([{ id: "ship-it", label: "Ship it", text: "go", pin: false, autoSend: false }]);
  // A derived id clears the explicit ones after it too.
  expect(validatePrompts([{ label: "Ship it", text: "a" }, { label: "更简单", text: "b" }, { label: "再来", text: "c" }, { ...SHIP }]).map((p) => p.id)).toEqual(["ship-it-2", "prompt", "prompt-2", "ship-it"]);
  expect(validatePrompts([{ ...SHIP, label: "x".repeat(60), text: "y".repeat(8000), id: "a".repeat(48) }]).length).toBe(1);
  for (const [list, why] of [
    [null, "must be an array"], [{}, "must be an array"], [[null], "prompt 1 must be an object"], [[[]], "must be an object"],
    [[{ ...SHIP, label: " " }], "needs a label"], [[{ ...SHIP, label: 7 }], "needs a label"], [[{ ...SHIP, label: "x".repeat(61) }], "label over 60"],
    [[{ ...SHIP, text: undefined }], "needs a text"], [[{ ...SHIP, text: "y".repeat(8001) }], "text over 8000"],
    ...["", "Ship", "-ship", "ship it", "a/b", "a".repeat(49), "ship\n", 7].map((id) => [[{ ...SHIP, id }], "slug must match"]),
    [[SHIP, { ...SIMPLER, id: SHIP.id }], "already in use"], [[{ ...SHIP, pin: "yes" }], "pin must be true or false"], [[{ ...SHIP, autoSend: null }], "autoSend must be true or false"],
  ]) expect(() => validatePrompts(list)).toThrow(why);
});

test("promptSlug: always a valid slug, clear of the taken ones", () => {
  expect(promptSlug("Could be simpler?")).toBe("could-be-simpler");
  expect(promptSlug("  Déjà vu_2 ")).toBe("deja-vu-2");
  expect(promptSlug("能不能更简单", ["prompt", "prompt-2"])).toBe("prompt-3");
  const long = "ab ".repeat(30), one = promptSlug(long), two = promptSlug(long, [one]);
  for (const id of [one, two]) expect(id).toMatch(PROMPT_ID_RE);
  expect(two).not.toBe(one);
});

test("the page suggests the slug the server gives, under the same limits: one copy, core/slash.js", () => {
  const src = readFileSync(join(import.meta.dir, "../cli/prompts.js"), "utf8");
  expect(src).toContain('import { PROMPT_ID_RE, PROMPT_LABEL_MAX, PROMPT_TEXT_MAX, promptSlug } from "../core/slash.js";');
  expect(src).not.toMatch(/(const|function) (PROMPT_ID_RE|promptSlug)\b/);
  for (const label of ["Could be simpler?", "  Déjà vu_2 ", "能不能更简单", "ＡＢＣ １", "ab ".repeat(30), "a".repeat(60), "--"]) {
    const taken = [];
    for (let i = 0; i < 12; i++) { const id = page.promptSlug(label, taken); expect(id).toMatch(PROMPT_ID_RE); taken.push(id); }
    expect(new Set(taken).size).toBe(12);
  }
});

const closing = [];
afterAll(() => { for (const s of closing) s.close(); });
const api = (file = feedFile()) => {
  const serve = handler({ env: { FEED_FILE: file, HOME: dirname(file) }, exec: async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" }) });
  closing.push(serve);
  const ask = async (path, init = {}) => { const r = await serve(new Request("http://localhost" + path, { ...init, headers: { host: "localhost", ...init.headers } })); return { status: r.status, ...(await r.json()) }; };
  const save = (body, headers = {}) => ask("/api/prompts/save", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { file, ask, save };
};

test("GET /api/prompts and POST /api/prompts/save: one library, saved whole", async () => {
  const { file, ask, save } = api();
  expect(await ask("/api/prompts")).toEqual({ status: 200, ok: true, prompts: [] });
  expect(await save({ prompts: [SIMPLER, { label: "Ship it", text: SHIP.text, autoSend: true }] })).toEqual({ status: 200, ok: true, prompts: [SIMPLER, SHIP] });
  expect(await ask("/api/prompts")).toEqual({ status: 200, ok: true, prompts: [SIMPLER, SHIP] });
  expect(JSON.parse(readFileSync(promptsPath(file), "utf8"))).toEqual([SIMPLER, SHIP]);
});

test("POST /api/prompts/save refuses a bad list, a foreign origin, a GET and a non-JSON body, and writes nothing", async () => {
  const { file, ask, save } = api();
  expect(await save({ prompts: [SHIP, SHIP] })).toEqual({ status: 400, ok: false, error: 'prompt "Ship it": slug "ship-it" is already in use' });
  for (const body of [{}, [], "null", "{ not json", { prompts: {} }]) expect([body, (await save(body)).status]).toEqual([body, 400]);
  expect((await save({ prompts: [SHIP] }, { origin: "https://evil.example" })).status).toBe(403);
  expect((await save({ prompts: [SHIP] }, { "content-type": "text/plain" })).status).toBe(415);
  expect((await ask("/api/prompts/save")).status).toBe(405);
  expect(existsSync(promptsPath(file))).toBe(false);
});

test("an unreadable library is a 500 that names it, never an empty list", async () => {
  const { file, ask } = api();
  writeFileSync(promptsPath(file), "{ not json");
  const r = await ask("/api/prompts");
  expect([r.status, r.ok, r.error.includes("prompts.json")]).toEqual([500, false, true]);
});

const SKILLS = [{ name: "ship-log", description: "Write the log" }, { name: "compact", description: "Make it simpler" }, { name: "init", description: "" }];
const ITEMS = [SIMPLER, SHIP].map(promptItem).concat(SKILLS);
const found = (q, limit) => fuzzyMatchSkills(ITEMS, q, limit).map((s) => (s.source === "prompt" ? "prompt:" : "") + s.name);

test("the / list matches a prompt by slug, label and text, beside the skills", () => {
  expect(found("could-be")).toEqual(["prompt:could-be-simpler"]);
  expect(found("cbs")).toEqual(["prompt:could-be-simpler"]);
  expect(found("能不能")).toEqual(["prompt:could-be-simpler"]);
  expect(found("更简单")).toEqual(["prompt:could-be-simpler"]);
  expect(found("smallest")).toEqual(["prompt:could-be-simpler"]); // its text
  expect(found("ship")).toEqual(["prompt:ship-it", "ship-log"]); // equal rank: the prompt first
  expect(found("simpler")).toEqual(["prompt:could-be-simpler", "compact"]); // slug above a skill's description
});

test("an empty query lists the prompts first, in library order, and leaves the skills half the room", () => {
  expect(found("")).toEqual(["prompt:could-be-simpler", "prompt:ship-it", "compact", "init", "ship-log"]);
  expect(found("", 2)).toEqual(["prompt:could-be-simpler", "compact"]);
  const many = Array.from({ length: 9 }, (_, i) => promptItem({ ...SHIP, id: "p" + i }));
  expect(fuzzyMatchSkills([...many, ...SKILLS], "").map((s) => s.name)).toEqual(["p0", "p1", "p2", "p3", "p4", "compact", "init", "ship-log"]);
});

test("a prompt and a skill of one name both stay", () => {
  expect(fuzzyMatchSkills([promptItem({ ...SHIP, id: "init" }), ...SKILLS], "init").map((s) => s.source ?? "skill")).toEqual(["prompt", "skill"]);
});

test("expandPrompt puts the whole text where /query was, the caret at its end", () => {
  expect(expandPrompt("/could", slashToken("/could", 6), SIMPLER.text)).toEqual({ text: SIMPLER.text, cursor: SIMPLER.text.length });
  expect(expandPrompt("now /ship please", slashToken("now /ship please", 7), "go $& on")).toEqual({ text: "now go $& on please", cursor: 12 });
});

test("appendPrompt joins a draft cleanly", () => {
  expect(appendPrompt("", "go")).toBe("go");
  expect(appendPrompt(" \n", "go")).toBe("go");
  expect(appendPrompt("the rail", "go")).toBe("the rail go");
  expect(appendPrompt("the rail ", "go")).toBe("the rail go");
  expect(appendPrompt("the rail", "go\non")).toBe("the rail\ngo\non");
  expect(appendPrompt("a\nb", "go")).toBe("a\nb\ngo");
});
