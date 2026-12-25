// Headless smoke & geometric regression suite of the built page against a seeded throwaway feed:
// renders the Inbox | Threads workbench (Chat | Inbox | Threads on a phone), streams a chat turn, peeks a terminal,
// answers blocked cards (including long-copy options), snoozes 1d/3d with auto-rebound, dismisses obsolete ones, quotes a thread into the Lead composer,
// filters Threads by search, quotes a message inline (hover Quote / selection pill → "Re" chip → a minimal Re [HH:MM] "anchor" — text send),
// asserts zero horizontal overflow / zero right-edge clipping / zero bounding-box overlap at 1440px, 1280px, 1080px, 1040px, 390px, 375px, 360px and 320px,
// the Chat bar: no project picker on a phone or beside an open rail, no bar at all over a phone's lone session,
// the phone's bottom dock (a narrow glass Chat | Inbox | Threads capsule and a round Outline key) under a top bar that centres the Loomr logo,
// card footers whole inside their cards, and paper-and-ink only (no blue anywhere; a tiny red / green / amber status dot is the one hue),
// sticks the chat to the bottom only while the reader is there (a ↓ pill otherwise; each capsule and tab keeps its scroll),
// grows the composer to ~5 lines then scrolls inside, shows a send at once (a failed one keeps an inline Retry),
// opens light-first (neutral paper canvas, white sheet) even under a dark system, toggles light/dark themes, and fails on any console error or page error. Screenshots land in argv[2] (default <tmpdir>/loomr-web-deliv-shots).
// Chat: alpha has one real Lead (t1 agy, guarded, with workers) and two plain sessions (t2 claude, t2qm agy), which are never
// labelled Lead; beta's lone agent (t4) is a plain session too. The Chat tab reads /api/orch/list, polls
// /api/orch/feed (ETag 304s) for the faked flockbook-modfeed rows, folds quiet chips, sends via /api/orch/send (hc send) and
// switches capsules; a second server whose hc lists no orchestrator proves the fallback to the local /api/chat/* session.
// Lead mode runs on its own server and feed copy, where beta (no Lead) holds a blocked thread and gamma has a thread but no agent, so no rail row.
// Chat pending cards run on a third server and feed copy (alpha: three blocked threads, beta: one): the Inbox's cards inside the
// chat flow, the chat's own project only, side by side in one swipeable lane, gone from Chat and Inbox at once when settled.
// Pictures: the faked modfeed has `picture` (feed --pictures rows carry pics, `picture` writes real PNGs), so row thumbnails
// load through the /api/orch/pic allowlist and open a lightbox; the composer uploads (picker, paste, drop) into a throwaway
// HERDR_HOME paste folder and sends image-only and text+image messages as Herdr's withFiles text.
// Prompts: the manager writes the one library (a row of the store), a pinned prompt is a button over the composer
// that inserts or sends, and "/" expands any of them.
// Settings: a read-only document of the config file (0 inputs, 0 selects): Lead, Worker, Worker profiles, the decision model,
// the CLIs on PATH and their live models (/api/models), the raw JSON. A change written to the file or
// through /api/config shows on Refresh or reopen. Edit with Lead posts /api/config/handoff: the sheet closes, the Chat
// opens, and the live Lead t1 gets the <loomr> CONFIG: request.
// Exec: on a feed of its own, TRAIN is a real job of loomr post --exec: its card shows the newest output line, how long ago it came
// and the job's link, and Stop is one click that leaves no process of the job. SCORE is a job whose file only this scene writes, so
// it can fall silent for 15 minutes: its dot turns amber.
// Peers: two guarded Leads in alpha. Each Lead's Chat holds its own cards; t1, the main one, keeps the whole repo in the panel, t2 sees
// only what it sent, the Verified total and search included; when t2 ends, its card moves to t1's Chat.
// Uses Playwright's cached chrome-headless-shell (never the user's Chrome, so no keychain prompt); CHROME_PATH overrides.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright-core";
import { appendEvents, makeEvent, readEvents } from "../cli/ledger.js";
import { run } from "../cli/feed.js";
import { serve } from "../cli/serve.js";
import { chatHub, spawnAgent } from "../cli/chat.js";
import { setRole } from "../cli/guard.js";
import * as deskScenes from "./smoke/desk.js";
import * as chatScenes from "./smoke/chat.js";
import * as workerScenes from "./smoke/worker.js";
import * as leadScenes from "./smoke/lead.js";
import * as threadsScenes from "./smoke/threads.js";
import * as phoneScenes from "./smoke/phone.js";
import * as deckScenes from "./smoke/deck.js";
import * as outlineScenes from "./smoke/outline.js";
import * as workspaceScenes from "./smoke/workspace.js";

const out = process.argv[2] ?? join(tmpdir(), "loomr-web-deliv-shots");
mkdirSync(out, { recursive: true });

// Every scene runs in a process with a feed, servers and a browser of its own, 8 at a time or LOOMR_SMOKE_JOBS. LOOMR_SMOKE_SCENE=<name> runs one alone.
const SCENES = ["desk", "scroll", "worker", "talk", "lead", "rename", "inbox", "threads", "sizes", "lanes", "exec", "build", "phone", "phoneBar", "offline", "deckPhone", "deck", "deckConfirm", "deckDismiss", "cards", "sends", "outline", "outlinePeer", "peers", "outlinePhone", "copy", "slash", "prompts", "workspaces", "settings", "keys", "update", "radial", "dock", "mermaid"];
const scenes = { ...deskScenes, ...chatScenes, ...workerScenes, ...leadScenes, ...threadsScenes, ...phoneScenes, ...deckScenes, ...outlineScenes, ...workspaceScenes };
if (Object.keys(scenes).sort().join() !== SCENES.toSorted().join()) throw new Error("SCENES lists " + SCENES + ", the scenes are " + Object.keys(scenes));
const only = process.env.LOOMR_SMOKE_SCENE;
if (only && !scenes[only]) throw new Error("no scene " + only + ": " + SCENES.join(" "));
const report = (checks) => {
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log((failed ? failed + " of " + checks.length + " checks failed" : checks.length + "/" + checks.length + " checks passed") + " · screenshots in " + out);
  process.exit(failed ? 1 : 0);
};
if (!only) {
  const asked = process.env.LOOMR_SMOKE_JOBS ?? "", jobs = Math.min(/^0*[1-9]\d*$/.test(asked) ? Number(asked) : 8, SCENES.length);
  const runScene = async (scene) => {
    const p = Bun.spawn([process.execPath, import.meta.path, out], { env: { ...process.env, LOOMR_SMOKE_SCENE: scene }, stdout: "pipe", stderr: "inherit" });
    const [text, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    const checks = [...text.matchAll(/^(PASS|FAIL) (.*)$/gm)].map(([, verdict, name]) => [name, verdict === "PASS"]);
    // A scene that died says so: its own last line must count the checks it printed.
    if (!/^\d+( of |\/)\d+ checks /m.test(text) || (code !== 0) !== checks.some(([, ok]) => !ok)) checks.push(["scene " + scene + " ended early (exit " + code + ")", false]);
    return checks;
  };
  const runs = [], queue = SCENES.entries();
  await Promise.all(Array.from({ length: jobs }, async () => { for (const [i, scene] of queue) runs[i] = await runScene(scene); }));
  const quiet = (name) => name.startsWith("0 console errors"), all = runs.flat(), loud = all.filter(([name, ok]) => quiet(name) && !ok);
  const checks = [...all.filter(([name]) => !quiet(name)), ...(loud.length ? loud : [["0 console errors and 0 page errors", true]])];
  for (const [name, ok] of checks) console.log((ok ? "PASS " : "FAIL ") + name);
  report(checks);
}
const dir = mkdtempSync(join(tmpdir(), "loomr-web-feed-"));
// The exit hook also covers a setup that throws before the scene's try; the screenshots in `out` stay.
const dropDir = () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };
process.on("exit", dropDir);
const file = join(dir, "loomr.db");
const env = { FEED_FILE: file, FEED_AUTHOR: "orch", FEED_TERMINAL: "t1", FEED_LIVE: "t6,t7,t9" };
// The server reads liveness and runtime status from the hc fixture (no FEED_LIVE), so terminal_status reaches the page.
const MODFEED = "/fake/flockbook-modfeed";
const HERDR = join(dir, "herdr"), PASTE = join(HERDR, "flockbook", "paste");
// The servers' HOME holds three Skills for the composer's "/" completion.
const HOME = join(dir, "home");
for (const [name, description] of [["in-your-own-words", "Restate the request before acting on it"], ["diagnosing-bugs", "A loop for hard bugs"], ["reframe", "Look at the problem again from the start"]]) {
  mkdirSync(join(HOME, ".claude/skills", name), { recursive: true });
  writeFileSync(join(HOME, ".claude/skills", name, "SKILL.md"), "---\nname: " + name + "\ndescription: " + description + "\n---\n");
}
const { FEED_LIVE: _seedOnly, ...seedless } = env, serveEnv = { ...seedless, HOME, FLOCKBOOK_MODFEED: MODFEED, HERDR_HOME: HERDR, LOOMR_NO_UPDATE_CHECK: "1" };
// A real PNG (soft two-tone gradient) so the browser decodes every thumbnail; no image library needed.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makePng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = (x / w + y / h) / 2, o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = r1 + (r2 - r1) * t; raw[o + 1] = g1 + (g2 - g1) * t; raw[o + 2] = b1 + (b2 - b1) * t;
  }
  const chunk = (type, data) => { const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const TONES = { a: [[238, 240, 255], [190, 198, 245]], b: [[255, 244, 230], [242, 200, 160]], c: [[232, 246, 238], [170, 215, 190]], d: [[245, 245, 245], [205, 205, 205]] };
const PIC = (digest, width, height, extra = {}) => ({ format: "png", width, height, offset: 1000 + width, index: 0, digest, ...extra });
const TERM = "$ bun test\nbun test v1.4.4\n\ntests/serve.test.js:\n✓ GET / serves the built web/dist page whole\n✓ POST /api/reply sends to the live terminal first\n\n 158 pass\n 0 fail\nRan 158 tests across 13 files. [5.31s]\n$ ";
const HC = { terminals: [
  { address: "t1", agent: "antigravity", cwd: "/Users/me/alpha", state: "live", status: "idle", turn: 40, where: "Software factory / 1" },
  { address: "t2", agent: "claude-code", cwd: "/Users/me/alpha", state: "live", status: "working", turn: 7, where: "Software factory / 6" },
  { address: "t2qm", agent: "antigravity", cwd: "/Users/me/alpha", state: "live", status: "idle", turn: 2, where: "Software factory / 7" },
  { address: "t9", name: "claude-web-ui", agent: "claude-code", parent: "t1", cwd: "/Users/me/alpha-web-ui", state: "live", status: "working", turn: 12, where: "Software factory / web-ui" },
  { address: "t8", name: "vite-dev", agent: "node", parent: "t9", cwd: "/Users/me/alpha-web-ui/web", state: "live", turn: 0, where: "Software factory / web-ui" },
  { address: "t6", name: "claude-web-perm", agent: "claude-code", parent: "t1", cwd: "/Users/me/alpha-web-perm", state: "live", status: "blocked", turn: 4, where: "Software factory / 5" },
  { address: "t7", name: "claude-web-dist", agent: "claude-code", parent: "t1", cwd: "/Users/me/alpha-web-dist", state: "live", status: "done", turn: 3, where: "Software factory / 2" },
  { address: "t5", agent: "zsh", cwd: "/Users/me/alpha", state: "live", turn: 0, where: "Software factory / 3" },
  { address: "t4", name: "beta-docs", agent: "claude-code", cwd: "/Users/me/beta", state: "live", status: "done", turn: 2, where: "beta / 1" },
  { address: "t3", agent: "claude-code", cwd: "/Users/me/alpha", state: "exited", where: "Software factory / 4" },
  { address: "t11", name: "release-notes", agent: "claude-code", parent: "t3", cwd: "/Users/me/alpha", state: "live", status: "idle", turn: 1, where: "Software factory / 8" }, // its parent is gone: an independent session
] };
// The live orchestrators' structured conversations, as flockbook-modfeed would stream them; hc send to one appends the turn
// and its answer, like the real orchestrator replying in Herdr. t4 (beta) is live but unknown to modfeed: an error row.
const O_WEB = "## O-WEB 进展\n\n- **WEB-UI** LIVE @t9：四格已接上，正在调暗色边框\n- **WEB-DIST** 待你拍板：产物是否入库（推荐提交 `web/dist/index.html`）\n- **WEB-API** ✓ 已验证\n- **WEB-PATH** 改在 `/Users/me/alpha-web-ui/web/src/components/OrchestratorCapsuleStrip.jsx`，见 https://example.com/loomr/very/long/path/that/never/breaks/anywhere\n\n```sh\nloomr brief --repo alpha\n```\n\n详见 [预览](https://example.com/loomr)。";
// modfeed rows carry epoch-ms ts: a0's and a1's give the whole-message Quote its [HH:MM].
const A0_TS = new Date(2026, 11, 11, 16, 21, 40).getTime(), A1_TS = new Date(2026, 11, 11, 16, 22, 5).getTime();
const ORCH_ROWS = {
  t1: [
    { id: "u0", k: "user", text: "看下这两张截图，暗色边框是不是不齐？", ts: 0, images: 2, pics: [PIC("aaaaaaaaaaaaaaaa", 1440, 900), PIC("bbbbbbbbbbbbbbbb", 390, 844)] },
    { id: "tl0", k: "tools", ts: 0, chips: [{ text: "Screenshot", calls: [{ name: "Bash" }] }], pics: [PIC("cccccccccccccccc", 1280, 800)] },
    { id: "a0", k: "assistant", text: "是的，右侧差 1px，已记到 **WEB-UI**。", ts: A0_TS },
    { id: "u00", k: "user", text: "远端那台机器上的图", ts: 0, images: 1 },
    { id: "u1", k: "user", text: "O-WEB 现在进展怎么样？", ts: 1 },
    { id: "tl1", k: "tools", ts: 2, chips: [{ text: "Read 2 files", calls: [{ name: "Read" }, { name: "Read" }] }, { text: "Bash", calls: [{ name: "Bash" }] }] },
    { id: "n1", k: "user", from: "t9 worker", text: "<loomr> WEB-UI evidence ready (bun run build exit 0)", ts: 3 },
    { id: "n2", k: "user", text: "<hc> t9 finished", ts: 4 },
    { id: "a1", k: "assistant", text: O_WEB, ts: A1_TS },
    { id: "f-a1", k: "footer", text: "16:22 · Worked 50s · 5 tools" },
  ],
  t2: [
    { id: "v1", k: "user", text: "t2 这边只盯 beta 的文档", ts: 1 },
    { id: "b1", k: "assistant", text: "好的，t2 的独立会话：只看 **BETA-DOCS**。", ts: 2 },
    { id: "f-b1", k: "footer", text: "15:02 · Worked 8s" },
  ],
  // Workers. t9's log is Pi's: it keeps the <loomr> note as a row, so the server marks the answer after it bg. t11 has said nothing yet.
  t9: [
    { id: "w9u", k: "user", text: "先把暗色边框调齐", ts: 1 },
    { id: "w9a", k: "assistant", text: "t9 的回答：右侧那 1px 已经补上。", ts: 2 },
    { id: "w9n", k: "user", text: "<loomr> WEB-UI decision · loomr show WEB-UI", ts: 3 },
    { id: "w9b", k: "assistant", text: "t9 的后台回答：边框改用 **border** token。", ts: 4 },
  ],
  t7: [{ id: "w7a", k: "assistant", text: "t7 的回答：两种入库方式都试过了。", ts: 1 }],
  t11: [],
};
const sends = [];
const jsonl = (xs) => xs.map((x) => JSON.stringify(x)).join("\n") + "\n";
// The faults a scene arms, shared by the fake hc, the fake modfeed and the scenes.
const fault = {
  feedDown: null, // set: every modfeed run fails with this message (a flaky or timed-out flockbook-modfeed)
  failKeys: false, // the next hc keys fails once
  queueNextSend: false, // the next hc send to an orchestrator is only queued in the agent: no echo, and a stop drops it
  failNextSend: false, // the next hc send to an orchestrator fails once (an offline Herdr), so the inline Retry shows
  refuseOrch: false, // hc refuses every send on the Lead mode desk, as it does over a half-typed line
  expectStatus: 0, // the one error status a scene provokes on purpose
};
const pictureRuns = [];
// flockbook-modfeed's `picture`: a real PNG of the pic's aspect in --dir, its path back (as the Rust helper answers).
const modfeedPicture = (cmd) => {
  pictureRuns.push(cmd);
  const dir = cmd[cmd.indexOf("--dir") + 1], pic = JSON.parse(cmd[cmd.indexOf("--pic") + 1]), view = cmd.includes("--view");
  const k = Math.min(1, (view ? 1600 : 640) / pic.width, (view ? 1600 : 640) / pic.height), w = Math.max(1, Math.round(pic.width * k)), h = Math.max(1, Math.round(pic.height * k));
  mkdirSync(dir, { recursive: true });
  const path = join(dir, (view ? "v-" : "") + pic.digest + "-" + w + "x" + h + ".png");
  writeFileSync(path, makePng(w, h, ...TONES[pic.digest[0]] ?? TONES.d));
  return { code: 0, stdout: jsonl([{ type: "header", cmd: "picture", protocol: 1 }, { type: "picture", ok: true, path, width: w, height: h }, { type: "end", ok: true }]), stderr: "" };
};
const modfeedCmd = (cmd) => cmd[1] === "version"
  ? { code: 0, stdout: jsonl([{ type: "header", cmd: "version", protocol: 1 }, { type: "version", commands: ["version", "feed", "send", "picture"] }, { type: "end", ok: true }]), stderr: "" }
  : cmd[1] === "picture" ? modfeedPicture(cmd) : modfeed(cmd[cmd.indexOf("--terminal") + 1]);
const modfeed = (t) => fault.feedDown ? { code: 1, stdout: jsonl([{ type: "error", code: "timeout", message: fault.feedDown }]), stderr: "" }
  : ORCH_ROWS[t]
  ? { code: 0, stdout: jsonl([{ type: "header", cmd: "feed", protocol: 1 }, { type: "log", agent: "claude", path: "/fake/" + t + "/session.jsonl" }, ...ORCH_ROWS[t].map((r) => ({ type: "row", ...r })), { type: "end", ok: true }]), stderr: "" }
  : { code: 1, stdout: jsonl([{ type: "error", code: "no-terminal", message: "no terminal " + t + " in herdr-core" }]), stderr: "" };
const orchSend = (t, text) => {
  const rows = ORCH_ROWS[t], n = rows?.length;
  // loomr's own evidence/idle notes (the notify queue flushes them to an idle orchestrator) are handled quietly
  if (/^\s*<(loomr|hc)>/.test(text)) return rows?.push({ id: "n" + n, k: "user", text, ts: n }, { id: "t" + n, k: "tools", ts: n, calls: [{ name: "Bash" }] });
  sends.push([t, text]);
  if (rows) rows.push({ id: "u" + n, k: "user", text, ts: n }, { id: "t" + n, k: "tools", ts: n, calls: [{ name: "Read" }] }, { id: "a" + n, k: "assistant", text: "收到：" + text, ts: n + 1 }, { id: "f" + n, k: "footer", text: "16:30 · Worked 3s · 1 tool" });
};
// hc interrupt: each stop is logged (interrupts) and, like the real stop key, leaves the agent idle; hcOrder: interrupts and
// orchestrator sends in the order hc got them.
const interrupts = [], hcOrder = [];
const keySends = []; // every hc keys, as [terminal, ...keys]; the screen hc read answers then shows the last one
const loginSends = []; // the argv after "hc send" of every /login typed from the keypad
// t6 waits on a permission prompt from the start, so it has a card in t1's Inbox and Chat until someone answers it there.
const freeWorker = () => { HC.terminals.find((t) => t.address === "t6").status = "idle"; };
const hcExec = (hc) => async (cmd) => {
  if (cmd[0] === MODFEED) return modfeedCmd(cmd);
  if (fault.failNextSend && cmd[0] === "hc" && cmd[1] === "send" && ORCH_ROWS[cmd[2]]) { fault.failNextSend = false; return { code: 1, stdout: "", stderr: "herdr-core is not running" }; }
  if (cmd[0] === "hc" && cmd[1] === "interrupt") {
    const t = cmd.at(-1), term = hc.terminals.find((x) => x.address === t);
    interrupts.push(cmd.slice(2)); hcOrder.push("interrupt " + t);
    if (term) term.status = "idle";
    return { code: 0, stdout: JSON.stringify({ terminal: t, effect: "stopped", status: "idle" }), stderr: "" };
  }
  if (cmd[0] === "hc" && cmd[1] === "send" && cmd.length === 4 && ORCH_ROWS[cmd[2]]) { hcOrder.push("send " + cmd[2]); if (fault.queueNextSend) fault.queueNextSend = false; else orchSend(cmd[2], cmd[3]); }
  if (cmd[0] === "hc" && cmd[1] === "send" && cmd.at(-1) === "/login") { loginSends.push(cmd.slice(2)); return { code: 0, stdout: "", stderr: "" }; }
  if (cmd[0] === "hc" && cmd[1] === "keys") {
    if (fault.failKeys) { fault.failKeys = false; return { code: 1, stdout: "", stderr: "hc: the pane refused the key" }; }
    keySends.push(cmd.slice(3));
  }
  const screen = keySends.length ? TERM + "pressed " + keySends.at(-1).slice(1).join(" ") : TERM;
  return cmd[1] === "read" ? { code: 0, stdout: screen, stderr: "" } : cmd[1] === "ls" ? { code: 0, stdout: JSON.stringify(hc), stderr: "" } : { code: 0, stdout: "", stderr: "" };
};
const exec = hcExec(HC);
// Same desk without any live top-level agent: Chat falls back to the local /api/chat/* orchestrator.
const execLocal = hcExec({ terminals: HC.terminals.filter((t) => t.parent || t.agent === "zsh") });
const feed = async (args, input = "", as = {}, runExec = exec, now = Date.now()) => {
  const r = await run(args, { env: { ...env, ...as }, exec: runExec, stdin: () => input, now });
  if (r.code !== 0) throw new Error("seed " + args.join(" ") + ": " + (r.err || r.out));
};
const worker = (t) => ({ FEED_AUTHOR: "worker:" + t, FEED_TERMINAL: t });
// A human's answer goes the way the page sends it, pinned to the question that is open: no command line can speak for a human.
const humanReply = async (at, thread, text) => {
  const t = (await (await fetch(at + "/api/state")).json()).threads.find((x) => x.thread === thread);
  const r = await fetch(at + "/api/reply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ thread, text, expected_event_id: t.blocked_event_id, expected_head: t.blocked_head }) });
  if (!r.ok) throw new Error("answer " + thread + ": " + (await r.text()));
};
const copyLog = (from, to) => appendEvents(to, () => readEvents(from));
// The receipt a passing loomr verify leaves. The seeded heads are made up, so no checkout holds them for it to run in.
const receipt = (to, head) => appendEvents(to, () => [makeEvent({ kind: "verify", role: "system", repo: "alpha", author: env.FEED_AUTHOR, terminal: env.FEED_TERMINAL, evidence: { cmd: "bun test", exit: 0, head, tree: head, summary: null } })]);

await feed(["post", "--repo", "alpha", "--thread", "O-WEB", "--title", "把 Loomr Web 工作台做到产品级质感（信息架构瘦身、零溢出与暗亮色一致精致）", "--body", "React 19 + Vite + Tailwind v4 + shadcn/ReUI"]);
// Five deliverables a worker handed in five days ago: they wait behind Unverified's "+N older" row.
for (let i = 1; i <= 5; i++) {
  const then = Date.now() - 5 * 86400e3 + i * 60e3;
  await feed(["post", "--repo", "alpha", "--thread", "DELIV-" + i, "--title", "交付物分组回归样本 " + i], "", {}, exec, then);
  await feed(["reply", "DELIV-" + i, "--kind", "evidence", "--cmd", "bun run build", "--exit", "0", "--head", "d" + i + "0000000000", "--summary", "样本成果 " + i, "--url", "https://example.com/loomr/deliv-" + i, "-"], "样本 " + i, worker("t3"), exec, then + 1000);
}
await feed(["post", "--repo", "alpha", "--parent", "O-WEB", "--thread", "WEB-UI", "--title", "React + Vite 重做工作台：统一顶栏与三栏节奏、消除重复项目选择器", "--body", "-"], "用 **React 19 + Vite** 重做工作台：\n\n- 对话、待决、动态三格\n- 单文件产物内联进 `loomr serve`");
// As dispatch --launch records it: the engine rides on the assignee. The other dispatches name none, like every older event.
appendEvents(file, () => [makeEvent({ kind: "dispatch", role: "orchestrator", repo: "alpha", thread: "WEB-UI", author: env.FEED_AUTHOR, terminal: env.FEED_TERMINAL, body: "照完成标准贴证据", assignee: { worker: "claude-web-ui", terminal: "t9", runtime: "hc", model: "opus", effort: "max" } })]);
await feed(["reply", "WEB-UI", "--kind", "progress", "-"], "对话、待决、动态三格已接上 **/api/state**，正在调暗色边框。", worker("t9"));
await feed(["reply", "WEB-UI", "--kind", "decision", "--role", "orchestrator", "-"], "暗色边框统一用 `border` token，不再手写 zinc 色值。");
await feed(["reply", "WEB-UI", "--kind", "evidence", "--cmd", "bun run build", "--exit", "0", "--head", "e29d7630c0ffee", "--summary", "桌面暗色截图与长标题验收阶段成果预览页", "--url", "https://example.com/loomr/desktop-dark.png", "-"], "产物 720KB 单文件", worker("t9"));
// A worker stuck on a terminal trust/permission prompt: hc says t6 is blocked, so Active badges it a loud Blocked.
await feed(["post", "--repo", "alpha", "--parent", "O-WEB", "--thread", "WEB-PERM", "--title", "终端权限确认框卡住的 worker（醒目 Blocked 徽章回归）"]);
await feed(["dispatch", "WEB-PERM", "--worker", "claude-web-perm", "--terminal", "t6", "--accept", "照完成标准贴证据"]);
await feed(["reply", "WEB-PERM", "--kind", "progress", "-"], "正在改 web/src/work.jsx，等终端里的权限确认。", worker("t6"));
await feed(["post", "--repo", "alpha", "--parent", "WEB-UI", "--thread", "WEB-MD", "--title", "对话气泡支持 Markdown、代码横向滚动与超长外链安全换行"]);
await feed(["post", "--repo", "alpha", "--parent", "O-WEB", "--thread", "WEB-DIST", "--title", "确认构建产物入库方式"]);
await feed(["dispatch", "WEB-DIST", "--worker", "claude-web-dist", "--terminal", "t7", "--accept", "给出方案"]);
await feed(["reply", "WEB-DIST", "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--option", "提交 web/dist/index.html", "--option", "install.sh 现场构建", "--recommend", "提交 web/dist/index.html", "-"],
  "构建产物要不要入库？\n\n- **提交产物**：`bun test` 与 `bin/loomr` 不依赖 node_modules\n- **现场构建**：仓库更干净，但 install.sh 需要联网装依赖", worker("t7"));
// Realistic long-copy blocked decision to lock down multi-line CJK + English option geometry and zero overlap.
const LONG_OPT_A = "A: 上同 VPC 常驻 GPU (AWS g6.xlarge 1xL4, 东京按需约 $847/月, 1年预留约 $500-590/月), CPU 兜底";
const LONG_OPT_B = "B: 先不上常驻 GPU，做零成本优化（线上 8188 调小 -c、预热高频标签组合、监控内测自由文本比例后再决定）";
await feed(["post", "--repo", "alpha", "--parent", "O-WEB", "--thread", "WEB-GPU", "--title", "向量模型要不要上常驻 GPU（含超长中文英文混排待决选项回归用例）"]);
await feed(["reply", "WEB-GPU", "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--option", LONG_OPT_A, "--option", LONG_OPT_B, "--recommend", LONG_OPT_B, "-"],
  "影响面：冷轮的 21% 受益，整体冷轮 P50 只再降约 95ms、P95 约 113ms；现在整轮 P50 1.9s、P95 2.9s。每月 $500–850 换这点收益，现阶段不划算；内测后自由文本查询明显增多再上，迁移不用重算向量。");
await feed(["post", "--repo", "alpha", "--parent", "O-WEB", "--thread", "WEB-API", "--title", "HTTP API 契约回归"]);
await feed(["reply", "WEB-API", "--kind", "evidence", "--cmd", "bun test tests/serve.test.js", "--exit", "0", "--head", "abc1234def5678", "--summary", "12 pass", "ok"], "", worker("t3"));
receipt(file, "abc1234def5678");
await feed(["post", "--repo", "beta", "--thread", "BETA-DOCS", "--title", "整理 README 的安装段落", "--body", "-"], "x".repeat(1500) + "\n结尾");
// Multi-event task to verify one-card-per-task, batched history (10 + Older) and full-history search.
await feed(["post", "--repo", "alpha", "--thread", "WEB-HIST", "--title", "前十明星候选页与动态历史批加载回归", "--body", "初始任务目标"]);
await feed(["reply", "WEB-HIST", "--kind", "progress", "-"], "排查历史唯一锚点 Safari 封面黑屏问题", worker("t9"));
for (let i = 1; i <= 11; i++) await feed(["reply", "WEB-HIST", "--kind", "progress", "-"], `常规阶段进展 ${i}`, worker("t9"));
await feed(["reply", "WEB-HIST", "--kind", "evidence", "--cmd", "bun test tests/panel.test.mjs", "--exit", "0", "--head", "f00ba4123456", "--summary", "前十明星候选页做完了，动态批加载全绿", "--url", "https://example.com/loomr/stars-preview", "-"], "前十明星候选页做完了，已过回归", worker("t9"));

mkdirSync(join(dir, "chat"), { recursive: true });
const ts = (m) => new Date(Date.now() - m * 60000).toISOString();
writeFileSync(join(dir, "chat", "alpha.jsonl"), [
  { ts: ts(9), role: "human", text: "O-WEB 现在进展怎么样？" },
  { ts: ts(8), role: "assistant", text: "## O-WEB 进展\n\n- **WEB-UI** LIVE @t9：四格已接上，正在调暗色边框\n- **WEB-DIST** 待你拍板：产物是否入库（推荐提交 `web/dist/index.html`）\n- **WEB-API** ✓ 已验证\n\n```sh\nloomr brief --repo alpha\n```\n\n详见 [预览](https://example.com/loomr)。" },
].map((m) => JSON.stringify(m)).join("\n") + "\n");

const chat = chatHub({ dir: join(dir, "chat"), env: { ...process.env, FAKE_LOG: join(dir, "stdin.log") }, cwdOf: () => dir, brief: async () => "",
  spawn: (argv, opts) => spawnAgent(["bun", join(import.meta.dir, "../tests/fake-agent.js"), ...argv.slice(1)], opts) });
// t1 is the guarded orchestrator: it leads the capsules although t2 is the one working.
setRole(file, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha", model: "gemini-pro-orchestrator-neon", effort: "high" });
const server = serve({ port: 0, env: serveEnv, exec, chat });
const base = "http://127.0.0.1:" + server.port;
const serverLocal = serve({ port: 0, env: serveEnv, exec: execLocal, chat });
const baseLocal = "http://127.0.0.1:" + serverLocal.port;

// Lead mode's desk: a copy of the feed with beta blocked on the human, and an hc that swallows sends (the main one logs them).
mkdirSync(join(dir, "orch-mode"));
const fileOrch = join(dir, "orch-mode", "loomr.db"), HC_ORCH = { terminals: HC.terminals }, readOrch = hcExec(HC_ORCH);
const execOrch = async (cmd) => (cmd[0] === "hc" && cmd[1] === "send" ? fault.refuseOrch ? { code: 1, stdout: JSON.stringify({ error: { kind: "box_not_empty", message: "text in the box" } }), stderr: "" } : { code: 0, stdout: "", stderr: "" } : readOrch(cmd));
copyLog(file, fileOrch);
await feed(["post", "--repo", "beta", "--thread", "BETA-ASK", "--title", "beta 没有 Lead 的待决"], "", { FEED_FILE: fileOrch }, execOrch);
await feed(["reply", "BETA-ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--option", "发", "--option", "不发", "--recommend", "发", "-"], "要不要发？", { FEED_FILE: fileOrch }, execOrch);
setRole(fileOrch, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
const serverOrch = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileOrch }, exec: execOrch, chat });
await feed(["post", "--repo", "gamma", "--thread", "GAMMA-IDEA", "--title", "gamma has no agent yet"], "later", { FEED_FILE: fileOrch }, execOrch);
const baseOrch = "http://127.0.0.1:" + serverOrch.port;

// The Chat's pending lane: a copy of the same feed with a third blocked thread in alpha and one in beta; its sends are kept apart.
mkdirSync(join(dir, "chat-pending"));
const fileDeck = join(dir, "chat-pending", "loomr.db"), deckEnv = { FEED_FILE: fileDeck }, readDeck = hcExec(HC), deckSends = [];
const execDeck = async (cmd) => { if (cmd[0] === "hc" && cmd[1] === "send") { deckSends.push([cmd[2], cmd[3]]); return { code: 0, stdout: "", stderr: "" }; } return readDeck(cmd); };
copyLog(fileOrch, fileDeck);
await feed(["post", "--repo", "alpha", "--thread", "WEB-NAME", "--title", "新入口叫什么名字"], "", deckEnv, execDeck);
await feed(["reply", "WEB-NAME", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], "没有候选项，直接写一个名字就行。", deckEnv, execDeck);
setRole(fileDeck, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
const serverDeck = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileDeck }, exec: execDeck, chat });
const baseDeck = "http://127.0.0.1:" + serverDeck.port;

// The Lead's cards: t1 asks a two-question picker (one choice, then many) and, once answered, waits for an approval. The
// fake helper answers `card` from what waits now, and `answer` / `approve` move the log on the way the agent would. `cardSays`:
// the next outcomes the helper reports instead of "sent" (a picker that moved on screen), one per call.
mkdirSync(join(dir, "cards"));
const fileCards = join(dir, "cards", "loomr.db");
copyLog(file, fileCards);
setRole(fileCards, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
const CARD_Q = { toolUseId: "toolu_q", agent: "claude", delivery: "picker", state: "pending", questions: [
  { id: "a", header: "Build", text: "web/dist/index.html 要不要随源码一起提交？", multi: false, options: [{ label: "提交产物", detail: "部署时不再现场构建", recommended: true }, { label: "只提交源码" }] },
  { id: "b", header: "Checks", text: "合并前还要跑哪些检查？", multi: true, options: [{ label: "bun test" }, { label: "web smoke" }, { label: "harness check · 一条很长很长的选项文字用来确认三百二十像素的窄屏上也会整齐换行而不是溢出" }] }] };
const CARD_P = { toolUseId: "toolu_p", title: "Bash command", command: "rm -rf web/dist && bun run build --outDir web/dist --emptyOutDir", tool: "Bash", state: "pending" };
const cardsBase = () => [
  { id: "cu1", k: "user", text: "开始合并前的准备", ts: 1 },
  { id: "cq0", k: "question", ts: 2, question: { toolUseId: "toolu_q0", agent: "claude", state: "answered", answers: ["main"], questions: [{ id: "z", text: "合到哪个分支？", multi: false, options: [{ label: "main" }, { label: "dev" }] }] } },
  { id: "ca1", k: "assistant", text: "先确认两件事。", ts: 3 },
];
const cardLog = { rows: cardsBase(), card: null, answers: [], approves: [], says: [] };
const cardsReset = () => { cardLog.rows = [...cardsBase(), { id: "cq1", k: "question", ts: 4, question: { ...CARD_Q } }]; cardLog.card = { kind: "question", request: "toolu_q", unread: 0, question: CARD_Q }; cardLog.says = []; };
cardsReset();
const helperOut = (cmd, ...lines) => ({ code: 0, stdout: jsonl([{ type: "header", cmd, protocol: 1 }, ...lines, { type: "end", ok: true }]), stderr: "" });
const execCards = async (cmd) => {
  if (cmd[0] !== MODFEED || cmd[1] === "version" || cmd[1] === "picture" || cmd[cmd.indexOf("--terminal") + 1] !== "t1") return exec(cmd);
  const arg = (k) => cmd[cmd.indexOf(k) + 1];
  if (cmd[1] === "feed") return helperOut("feed", { type: "log", agent: "claude", path: "/fake/t1/cards.jsonl" }, ...cardLog.rows.map((r) => ({ type: "row", ...r })));
  if (cmd[1] === "card") return helperOut("card", cardLog.card ? { type: "card", ...cardLog.card } : { type: "card" });
  const said = cardLog.says.shift();
  if (said) return helperOut(cmd[1], { type: "done", ...said });
  if (cmd[1] === "answer") {
    const answers = JSON.parse(arg("--answers"));
    cardLog.answers.push([arg("--request"), answers]);
    const q = cardLog.rows.find((r) => r.question?.toolUseId === arg("--request"));
    if (q) q.question = { ...q.question, state: "answered", answers: answers.map((a, i) => [...a.picks.map((p) => CARD_Q.questions[i].options[p].label), ...(a.other ? [a.other] : [])].join(", ")) };
    cardLog.rows.push({ id: "cp1", k: "perm", ts: 5, text: CARD_P.title, perm: { ...CARD_P } });
    cardLog.card = { kind: "approval", request: "toolu_p", title: CARD_P.title, command: CARD_P.command, tool: "Bash" };
    return helperOut("answer", { type: "done", result: "sent" });
  }
  if (cmd[1] === "approve") {
    cardLog.approves.push([arg("--request"), cmd.includes("--allow") ? "allow" : "deny"]);
    const p = cardLog.rows.find((r) => r.perm?.toolUseId === arg("--request"));
    if (p) p.perm = { ...p.perm, state: "resolved" };
    cardLog.rows.push({ id: "ca2", k: "assistant", text: "产物已重建，准备合并。", ts: 6 });
    cardLog.card = null;
    return helperOut("approve", { type: "done", result: "sent" });
  }
  return exec(cmd);
};
const serverCards = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileCards }, exec: execCards, chat });
const baseCards = "http://127.0.0.1:" + serverCards.port;

const cache = join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
const shell = existsSync(cache) && readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().at(-1);
const executablePath = process.env.CHROME_PATH ?? (shell && readdirSync(join(cache, shell)).filter((d) => d.startsWith("chrome-headless-shell-")).map((d) => join(cache, shell, d, "chrome-headless-shell"))[0]);
// SMOKE_ENGINE=webkit runs the same suite in Playwright's WebKit (the iPhone's engine); Chromium is the default.
const onWebkit = process.env.SMOKE_ENGINE === "webkit";
if (!executablePath && !onWebkit) throw new Error("no chrome-headless-shell: bunx playwright install chromium-headless-shell, or set CHROME_PATH");

const browser = onWebkit ? await webkit.launch(process.env.WEBKIT_PATH ? { executablePath: process.env.WEBKIT_PATH } : {}) : await chromium.launch({ executablePath, args: ["--use-mock-keychain", "--password-store=basic"] });
const errors = [];
const checks = [];
const check = (name, ok) => { checks.push([name, ok]); console.log((ok ? "PASS " : "FAIL ") + name); };
// theme: "dark" stores the header toggle's choice before load; the page is light-first and never follows a dark system.
const feedStatus = [];
// before(page) runs ahead of the first load (a fake clock, say). restarts: the server goes away under the page on purpose, so a
// connection it cuts is no error; an answer with an error status still is.
const open = async ({ theme, url = base, before, restarts = false, ...opts }) => {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, ...opts });
  if (theme) await ctx.addInitScript((m) => localStorage.setItem("loomr.theme", m), theme);
  const page = await ctx.newPage();
  if (before) await before(page);
  // The error statuses the smoke provokes on purpose, one at a time (expectStatus: a send while Herdr is down, then Retry, is a
  // 502) are the only expected errors.
  page.on("console", (m) => { if (restarts && /^Failed to load resource: (?!the server responded)/.test(m.text())) return; if (m.type() === "error" && !(fault.expectStatus && m.text().includes("status of " + fault.expectStatus))) errors.push("console: " + m.text()); else if (m.type() === "error") fault.expectStatus = 0; });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("response", (r) => { if (r.url().includes("/api/orch/feed")) feedStatus.push(r.status()); });
  await page.goto(url);
  return page;
};
// Polls a textarea's value: the quote lands one render after the click.
const valueOf = async (loc, want) => {
  const end = Date.now() + 3000;
  let v = await loc.inputValue();
  while (v !== want && Date.now() < end) { await new Promise((r) => setTimeout(r, 50)); v = await loc.inputValue(); }
  if (v !== want) throw new Error("composer holds " + JSON.stringify(v) + ", want " + JSON.stringify(want));
};
// Colours move by frames, not by the clock: on a busy machine a fixed wait can end before one is drawn, and the old colour still reads.
// Two frames start every transition that is due; then each running one is waited for, 4 s at most.
const painted = (p) => p.evaluate(() => {
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const ended = frame().then(frame).then(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
  return Promise.race([ended, new Promise((r) => setTimeout(r, 4000))]).then(() => {});
});
// Screenshots wait for the 4s toast to leave, so it never covers the content being shown.
const settle = (p) => p.locator('[role="status"]').waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
// The Threads a search leaves: the server answers it, so the cards are waited for.
const foundAre = async (p, ids) => {
  const now = () => p.locator("[data-stream-card]").evaluateAll((els) => els.map((e) => e.getAttribute("data-stream-card")).join(","));
  const end = Date.now() + 4000;
  while ((await now()) !== ids && Date.now() < end) await p.waitForTimeout(50);
  if ((await now()) !== ids) throw new Error("the search shows " + (await now()) + ", want " + ids);
};
const assertEngine = async (at, text) => {
  await at.waitFor();
  const got = await at.evaluate((el) => { const s = getComputedStyle(el); return [el.innerText.trim(), el.title, s.fontSize, s.borderTopWidth, s.backgroundColor, s.color === getComputedStyle(document.documentElement).color]; });
  same(got, [text, text, "11px", "0px", "rgba(0, 0, 0, 0)", false], "the engine label");
};
// The Lead's model · effort: under the composer's box, inside its column and foot, whole, clear of the phone's dock and droplet.
const assertFootEngine = async (p, what) => {
  const got = await p.evaluate(() => {
    const all = document.querySelectorAll('section[aria-label="Lead chat"] [data-engine]'), el = all[0], foot = el?.closest("[data-composer-foot]");
    if (!foot) return { count: all.length, foot: false };
    const r = el.getBoundingClientRect(), box = foot.querySelector("[data-cbox]").getBoundingClientRect(), f = foot.getBoundingClientRect();
    const over = ["[data-dock]", "[data-radial-dock]", "[data-radial-actions]"].filter((s) => {
      const o = document.querySelector(s)?.getBoundingClientRect();
      return o && !(o.right <= r.left || r.right <= o.left || o.bottom <= r.top || r.bottom <= o.top);
    });
    return { count: all.length, foot: true, seen: el.checkVisibility() && r.width > 0 && r.height > 0, outside: !el.closest("[data-cbox]"), below: r.top >= box.bottom, column: Math.abs(r.left - box.left) <= 1 && Math.abs(r.right - box.right) <= 1,
      inside: r.bottom <= f.bottom && r.bottom <= innerHeight && r.right <= innerWidth, whole: el.scrollWidth <= el.clientWidth, over };
  });
  same(got, { count: 1, foot: true, seen: true, outside: true, below: true, column: true, inside: true, whole: true, over: [] }, what + ": the engine line under the composer");
};
const step = async (name, fn) => { try { await fn(); check(name, true); } catch (err) { check(name + " · " + err.message.split("\n").filter((l) => l.trim()).slice(0, 3).join(" | "), false); } };

// Geometric regression checks: zero horizontal overflow, zero right-edge clipping, single-line status chrome,
// and zero bounding-box overlap between pending body, multi-line option buttons, and reply input.
// 3+ live orchestrators on a 390px phone: the page never gets wider than the screen (scrollWidth <= 390, strictly), the
// capsules scroll sideways inside their own lane on one line, and the conversation's text keeps clear of the right edge.
async function assertPhoneCapsules(page, vw) {
  const m = await page.evaluate(() => {
    const doc = document.documentElement, body = document.body, pane = document.querySelector('section[aria-label="Lead chat"]');
    const group = pane.querySelector('[role="radiogroup"][aria-label="Live agents"]'), lane = group.closest("[data-orch-lane]") ?? group;
    const radios = [...group.querySelectorAll('[role="radio"]')].map((b) => { const r = b.getBoundingClientRect(); return { h: Math.round(r.height), lines: Math.round(r.height / parseFloat(getComputedStyle(b).lineHeight || "16")) }; });
    const lr = lane.getBoundingClientRect();
    const text = [...pane.querySelectorAll("[data-row] p, [data-row] li, [data-row] h2, [data-row] pre, [data-row='user'] > div")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    return { doc: doc.scrollWidth, body: body.scrollWidth, pane: pane.scrollWidth, n: radios.length, radios, lane: { right: lr.right, sw: lane.scrollWidth, cw: lane.clientWidth }, textRight: Math.max(...text.map((r) => r.right)) };
  });
  const bad = [];
  if (m.doc > vw || m.body > vw || m.pane > vw) bad.push("page wider than the phone: " + JSON.stringify({ doc: m.doc, body: m.body, pane: m.pane }));
  if (m.n < 3) bad.push("expected 3+ capsules, got " + m.n);
  if (m.radios.some((r) => r.h > 34)) bad.push("a capsule wrapped: " + JSON.stringify(m.radios));
  if (m.lane.right > vw) bad.push("capsule lane clipped past the right edge " + m.lane.right);
  if (!(m.textRight <= vw - 12)) bad.push("conversation text runs into the right edge: " + m.textRight);
  if (bad.length) throw new Error(bad.join("; "));
}

// The rail's brand: both vectors drawn, named Loomr, clear of the Lead switch, and zero-hue in the theme that is on.
async function assertBrand(page) {
  const m = await page.evaluate(() => {
    const el = document.querySelector('aside[aria-label="Projects and live terminals"] [role="img"][aria-label="Loomr"]');
    if (!el) return null;
    const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, h: r.height }; };
    const mark = el.querySelector('svg[data-brand="mark"]'), word = el.querySelector('svg[data-brand="wordmark"]');
    return { dark: document.documentElement.classList.contains("dark"), mark: box(mark), word: box(word), next: box(el.nextElementSibling), last: box(el.parentElement.lastElementChild), rail: box(el.closest("aside")),
      back: getComputedStyle(mark.children[0]).fill, ink: getComputedStyle(mark.children[1]).fill, stroke: getComputedStyle(word).stroke, cap: getComputedStyle(word).strokeLinecap };
  });
  if (!m) throw new Error("no Loomr brand in the rail");
  const [ink, back] = m.dark ? ["rgb(255, 255, 255)", "rgb(82, 82, 82)"] : ["rgb(17, 17, 17)", "rgb(212, 212, 212)"];
  if (m.ink !== ink || m.stroke !== ink || m.back !== back || m.cap !== "round") throw new Error("brand colours: " + JSON.stringify(m));
  if (m.mark.w !== 24 || m.mark.h !== 24 || m.word.w < 40 || m.word.l < m.mark.r || m.word.r > m.next.l || m.last.r > m.rail.r) throw new Error("brand layout: " + JSON.stringify(m));
}

async function assertNoOverflow(page) {
  const bad = await page.evaluate(() => {
    const issues = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) issues.push(`document overflow ${doc.scrollWidth} > ${doc.clientWidth}`);
    const vw = window.innerWidth;
    for (const vp of document.querySelectorAll("[data-scroll-viewport]")) {
      const r = vp.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (vp.scrollWidth > vp.clientWidth + 1) issues.push(`scroll viewport overflow ${vp.scrollWidth} > ${vp.clientWidth}`);
    }
    for (const el of document.querySelectorAll("[data-pending-card], [data-chat-card], [data-pin], [data-stream-card], [data-pending-actions]")) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      // A slide waiting beside the one in view lies past the edge on purpose: only the Chat lane's current card is measured.
      const lane = el.closest("[data-chat-track]")?.getBoundingClientRect(), slide = el.closest("[data-chat-card]")?.getBoundingClientRect();
      if (lane && (slide.left >= lane.right - 40 || slide.right <= lane.left + 40)) continue;
      if (el.scrollWidth > el.clientWidth + 1) issues.push(`${el.tagName} overflow ${el.scrollWidth} > ${el.clientWidth}`);
      if (r.right > vw + 1) issues.push(`${el.tagName} clipped past viewport right ${Math.round(r.right)} > ${vw}`);
      const vp = el.closest("[data-scroll-viewport]");
      if (vp) {
        const vr = vp.getBoundingClientRect();
        if (r.right > vr.right + 1) issues.push(`${el.tagName} clipped past column right ${Math.round(r.right)} > ${Math.round(vr.right)}`);
      }
    }
    for (const row of document.querySelectorAll("[data-pending-actions]")) {
      const btns = [...row.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
      const rr = row.getBoundingClientRect();
      btns.forEach((a, i) => {
        if (a.height > 40) issues.push(`pending action ${i} wrapped (${Math.round(a.height)}px)`);
        if (a.right > rr.right + 1 || a.left < rr.left - 1) issues.push(`pending action ${i} clipped`);
        for (const b of btns.slice(i + 1)) if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) issues.push("pending actions overlap");
      });
    }
    for (const pin of document.querySelectorAll("[data-pin]")) {
      const pr = pin.getBoundingClientRect();
      if (pr.width <= 0) continue;
      for (const act of pin.querySelectorAll("button, a[aria-label]")) {
        const ar = act.getBoundingClientRect();
        if (ar.right > pr.right + 1) issues.push(`pin action clipped right ${Math.round(ar.right)} > ${Math.round(pr.right)}`);
        if (ar.width < 20) issues.push(`pin action too narrow ${Math.round(ar.width)}px`);
      }
    }
    return issues;
  });
  if (bad.length) throw new Error(bad.join("; "));
}

async function assertSingleLineChrome(page) {
  const bad = await page.evaluate(() => {
    const issues = [];
    for (const sel of ["#count", "[data-chat-status]"]) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 24) issues.push(`${sel} wrapped to ${Math.round(r.height)}px`);
    }
    for (const tab of document.querySelectorAll('[role="tab"]')) {
      const r = tab.getBoundingClientRect();
      if (r.width > 0 && tab.scrollWidth > tab.clientWidth + 1) issues.push(`tab overflow ${tab.textContent}`);
    }
    return issues;
  });
  if (bad.length) throw new Error(bad.join("; "));
}

async function assertLongDecisionGeometry(page, threadId, attr = "data-pending-card") {
  const card = page.locator(`[${attr}="${threadId}"]`);
  await card.waitFor();
  const bad = await card.evaluate((root) => {
    const issues = [];
    const body = root.querySelector("[data-pending-body]");
    const reply = root.querySelector("[data-pending-reply]");
    const opts = [...root.querySelectorAll("[data-decision-option]")];
    if (!body || !reply || opts.length < 2) return ["missing pending card geometry nodes"];
    const br = body.getBoundingClientRect();
    const rr = reply.getBoundingClientRect();
    const rects = opts.map((o) => o.getBoundingClientRect());
    const intersects = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    opts.forEach((o, i) => {
      const r = rects[i];
      if (r.top < br.bottom - 1) issues.push(`option ${i} overlaps body above (${Math.round(r.top)} < ${Math.round(br.bottom)})`);
      if (r.bottom > rr.top + 1) issues.push(`option ${i} overlaps reply below (${Math.round(r.bottom)} > ${Math.round(rr.top)})`);
      if (o.scrollHeight > o.clientHeight + 2) issues.push(`option ${i} text overflows height (${o.scrollHeight} > ${o.clientHeight})`);
      if (o.scrollWidth > o.clientWidth + 2) issues.push(`option ${i} text overflows width (${o.scrollWidth} > ${o.clientWidth})`);
      if (r.height < 40) issues.push(`long option ${i} looks cramped/clipped (${Math.round(r.height)}px)`);
      const badge = o.querySelector(".opt-tag");
      if (o.dataset.recommended === "true" && (!badge || badge.textContent.trim() !== "Recommended")) issues.push(`recommended option ${i} lost its Recommended label`);
      if (o.dataset.recommended === "true" && badge) {
        const lbl = o.querySelector(".opt-lbl").getBoundingClientRect(), b = badge.getBoundingClientRect(), room = o.querySelector(".opt-text").getBoundingClientRect().width;
        if (lbl.height < 24 && lbl.width + b.width + 12 <= room && b.top > lbl.top + 4) issues.push(`short recommended option ${i} pushed Recommended to its own line though it fits`);
      }
      if (o.dataset.recommended === "true" && badge && badge.getBoundingClientRect().height > 24) {
        issues.push(`recommended badge wrapped (${Math.round(badge.getBoundingClientRect().height)}px)`);
      }
    });
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        if (intersects(rects[i], rects[j])) issues.push(`option ${i} overlaps option ${j}`);
      }
    }
    const confirm = root.querySelector("[data-decision-confirm]"), own = root.querySelector("[data-reply-open]");
    if (!confirm) return [...issues, "no Confirm under the options"];
    const kr = confirm.getBoundingClientRect(), cr = root.getBoundingClientRect();
    if (kr.top < Math.max(...rects.map((r) => r.bottom)) - 1) issues.push("Confirm is not under the options");
    if (kr.left < cr.left || kr.right > cr.right + 1) issues.push("Confirm leaves its card");
    if (kr.height < (innerWidth < 1024 ? 40 : 30)) issues.push(`Confirm is a small target (${Math.round(kr.height)}px)`);
    if (parseFloat(getComputedStyle(confirm).borderRadius) < kr.height / 2) issues.push("Confirm is not a full pill");
    if (own && intersects(kr, own.getBoundingClientRect())) issues.push("Confirm overlaps Write your own");
    return issues;
  });
  if (bad.length) throw new Error(bad.join("; "));
}

// What a decision card says: its radios (label → picked), and whether Confirm is open.
const picksOf = (card) => card.evaluate((root) => {
  const all = [...root.querySelectorAll('[role="radiogroup"] [role="radio"]')], confirm = root.querySelector("[data-decision-confirm]");
  return { options: all.length, picked: all.filter((o) => o.getAttribute("aria-checked") === "true").map((o) => o.querySelector(".opt-lbl").textContent), confirm: !confirm.disabled, name: confirm.textContent };
});
const picksAre = async (card, picked, when) => {
  const s = await picksOf(card);
  if (s.options < 2 || s.name !== "Confirm" || s.picked.join("|") !== (picked ?? "") || s.confirm !== (picked != null)) throw new Error(when + ": " + JSON.stringify(s));
};
const pickThenConfirm = async (card, name) => {
  await card.getByRole("radio", { name }).click();
  await card.getByRole("button", { name: "Confirm", exact: true }).click();
};

// Ink only: every rendered colour is a grey step (paper, ink, hairlines); the hues allowed are a tiny red / green / amber status dot and the
// red "!" badge of what waits for the human (.bang: at most 16px tall and 34px wide).
// Each computed colour is normalised through a 1×1 canvas (so oklch / color-mix / rgba all compare the same way).
async function assertInkOnly(page, where = "") {
  const bad = await page.evaluate(() => {
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data]; };
    const COLOR = /(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8}\b)/gi;
    const hueOf = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
    const issues = new Set();
    const DOT = ".dot, .tl-dot";
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("img, picture, video, canvas, [data-pics] button, [data-attachment]")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const props = [["color", cs.color], ["background", cs.backgroundColor], ["shadow", cs.boxShadow]];
      for (const side of ["Top", "Right", "Bottom", "Left"]) if (parseFloat(cs["border" + side + "Width"]) > 0) props.push(["border", cs["border" + side + "Color"]]);
      if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) props.push(["outline", cs.outlineColor]);
      if (cs.textDecorationLine !== "none") props.push(["decoration", cs.textDecorationColor]);
      if (el instanceof SVGElement) props.push(["fill", cs.fill], ["stroke", cs.stroke]);
      for (const [prop, value] of props) {
        for (const c of String(value ?? "").match(COLOR) ?? []) {
          const [r, g, b, a] = rgba(c), spread = Math.max(r, g, b) - Math.min(r, g, b);
          if (a < 26 || spread <= 24) continue;
          const hue = hueOf([r, g, b]), blue = hue >= 170 && hue <= 290;
          const dot = prop === "background" && el.matches(DOT) && !blue && el.getBoundingClientRect().width <= 10;
          const box = el.getBoundingClientRect(), bang = prop === "background" && el.matches(".bang[data-alert]") && (hue >= 340 || hue <= 10) && box.height <= 16 && box.width <= 34;
          if (dot || bang) continue;
          const name = el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "");
          issues.add((blue ? "BLUE " : "hue ") + prop + " " + c + " on " + name);
        }
      }
    }
    return [...issues].slice(0, 12);
  });
  if (bad.length) throw new Error("colour beyond paper/ink" + (where ? " (" + where + ")" : "") + ": " + bad.join("; "));
}

// Card footers (@term, Quote, Snooze, N events) sit whole inside their card: no clipping past its edges, no overlap, one line each.
async function assertCardFoot(page) {
  const bad = await page.evaluate(() => {
    const issues = [];
    for (const foot of document.querySelectorAll("[data-pending-actions], [data-card-foot]")) {
      const card = foot.closest("[data-pending-card], [data-chat-card], [data-stream-card]");
      const fr = foot.getBoundingClientRect();
      if (!card || fr.width <= 0) continue;
      const cr = card.getBoundingClientRect();
      if (fr.left < cr.left - 1 || fr.right > cr.right + 1 || fr.bottom > cr.bottom + 1) issues.push("footer escapes its card " + (card.dataset.pendingCard || card.dataset.chatCard || card.dataset.streamCard));
      const kids = [...foot.querySelectorAll(":scope button, :scope a, :scope [data-past-worker]")].filter((k) => !k.closest('[role="menu"]')).map((k) => [k, k.getBoundingClientRect()]).filter(([, r]) => r.width > 0);
      kids.forEach(([k, r], i) => {
        if (r.left < cr.left - 1 || r.right > cr.right + 1) issues.push("footer control clipped: " + k.textContent.trim());
        if (r.height > 42) issues.push("footer control wrapped: " + k.textContent.trim() + " " + Math.round(r.height) + "px");
        if (k.scrollWidth > k.clientWidth + 1) issues.push("footer control text cut: " + k.textContent.trim());
        for (const [k2, b] of kids.slice(i + 1)) if (!k.contains(k2) && !k2.contains(k) && r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1) issues.push("footer controls overlap: " + k.textContent.trim() + " / " + k2.textContent.trim());
      });
      for (const menu of foot.querySelectorAll('[role="menu"]')) {
        const mr = menu.getBoundingClientRect();
        if (mr.right > window.innerWidth + 1 || mr.left < -1) issues.push("snooze menu leaves the viewport");
        const lane = foot.closest("[data-chat-track]")?.getBoundingClientRect();
        if (lane && (mr.top < lane.top || mr.bottom > lane.bottom)) issues.push("snooze menu clipped by the Chat lane");
      }
    }
    return issues;
  });
  if (bad.length) throw new Error(bad.join("; "));
}

// Light is one white paper: the page, the rail, the chat, the board and its cards (or an open drawer) all resolve to #fff, and the
// order comes from whitespace, so no structural border or 1px outline is drawn around the rail's rows, the columns or the cards.
async function assertAllWhite(page, where) {
  const bad = await page.evaluate(() => {
    const issues = [], clear = (c) => /^(transparent|rgba\(.*, 0\))$/.test(c);
    const ground = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!clear(c)) return c; } return "none"; };
    const seen = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().width > 0);
    const rail = 'aside[aria-label="Projects and live terminals"]', cards = "[data-pending-card], [data-chat-card], [data-stream-card]:not(.calm)";
    const papers = ["body", "#root > div", "main", rail, '[aria-label="Lead chat"]', "[data-worker]", "[data-panel]", '[role="dialog"]', cards];
    for (const sel of papers) for (const el of seen(sel)) if (ground(el) !== "rgb(255, 255, 255)") issues.push(sel + " is " + ground(el));
    for (const el of seen([rail, rail + " *", "main", "[data-panel]", cards, "[data-history-panel]"].join(", "))) {
      const cs = getComputedStyle(el);
      if (["Top", "Right", "Bottom", "Left"].some((s) => parseFloat(cs["border" + s + "Width"]) > 0 && !clear(cs["border" + s + "Color"]))) issues.push("a line on " + el.tagName.toLowerCase() + "." + el.className);
    }
    for (const el of seen(cards)) if (/ 0px 0px 0px 1px/.test(getComputedStyle(el).boxShadow)) issues.push("an outlined card");
    return [...new Set(issues)].slice(0, 8);
  });
  if (bad.length) throw new Error("not one white paper (" + where + "): " + bad.join("; "));
}

const chroma = (c) => { const [r, g, b] = (String(c).match(/[\d.]+/g) ?? []).map(Number); return (Math.max(r, g, b) - Math.min(r, g, b)) / 255; };

// Selects a phrase inside the first rendered message paragraph containing it (scrolled to the middle), like a drag would.
const selectPhrase = (p, phrase) => p.evaluate((phrase) => {
  const walk = document.createTreeWalker(document.querySelector('section[aria-label="Lead chat"]'), NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = n.data.indexOf(phrase);
    if (i < 0 || !n.parentElement.closest("[data-quotable]")) continue;
    n.parentElement.scrollIntoView({ block: "center" });
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + phrase.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    return true;
  }
  throw new Error("phrase not in a quotable message: " + phrase);
}, phrase);
const chipText = async (chip) => (await chip.innerText()).replace(/\s+/g, " ").trim();
// Thumbnails decode (naturalWidth > 0) once loaded: the bytes came back through the allowlist as real PNGs.
const picsLoaded = async (loc) => {
  const end = Date.now() + 6000;
  for (;;) {
    const st = await loc.evaluateAll((els) => els.map((i) => ({ ok: i.complete && i.naturalWidth > 0, src: i.getAttribute("src") })));
    if (st.length && st.every((x) => x.ok)) return st;
    if (Date.now() > end) throw new Error("pictures not loaded: " + JSON.stringify(st));
    await new Promise((r) => setTimeout(r, 100));
  }
};
const pngFile = (name, w = 320, h = 200, tone = "a") => ({ name, mimeType: "image/png", buffer: makePng(w, h, ...TONES[tone]) });
// The chat viewport's scroll geometry: gap is the distance from the bottom edge.
const chatGeo = (p) => p.locator('section[aria-label="Lead chat"] [data-scroll-viewport]').evaluate((v) => ({ top: v.scrollTop, gap: v.scrollHeight - v.scrollTop - v.clientHeight, h: v.clientHeight }));
const RAIL = 'aside[aria-label="Projects and live terminals"]';
// Every rail row painted with a background (the pointer parked away): the one grey row, read from pixels, not classes.
const greys = async (p, park = true) => {
  if (park) await p.mouse.move(700, 5);
  await p.waitForTimeout(220);
  await painted(p); // the .14s background transition
  return p.locator(RAIL + " .srow").evaluateAll((els) => els.filter((e) => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(e).backgroundColor))
    .map((e) => e.dataset.space ?? e.dataset.terminal ?? e.dataset.orchRow ?? e.textContent.trim()));
};
const greyIs = async (p, want, when, park) => {
  const got = await greys(p, park), cur = await p.locator(RAIL + ' [aria-current="true"]').count();
  if (JSON.stringify(got) !== JSON.stringify(want ? [want] : [])) throw new Error(when + ": grey rows " + JSON.stringify(got) + ", want " + want);
  if (cur !== got.length) throw new Error(when + ": " + cur + " aria-current rows for " + got.length + " grey");
};
const same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(what + ": " + JSON.stringify(got) + ", want " + JSON.stringify(want)); };
const refuse = (bad, why) => { if (bad) throw new Error(typeof why === "function" ? why() : why); };
const reads = (got, want, what) => refuse(got !== want, () => what + got);
// "Quoted" shows for 1.2 s only, which a busy machine can miss: the page itself notes what the button read when it turned.
const cite = async (b) => {
  await b.evaluate((e) => {
    e.smokeCited = null;
    new MutationObserver((_, o) => { if (e.dataset.quoted === "true") { e.smokeCited = [e.innerText.trim(), true]; o.disconnect(); } }).observe(e, { attributes: true, attributeFilter: ["data-quoted"] });
  });
  await b.click();
};
const quoteSays = async (b, want) => { // the label and its icon: "Quoted" as cite() caught it, "Quote" as it reads now
  const end = Date.now() + 3000, read = () => b.evaluate((e, past) => (past ? e.smokeCited : null) ?? [e.innerText.trim(), e.dataset.quoted === "true"], want === "Quoted");
  let got = await read();
  while (got[0] !== want && Date.now() < end) { await b.page().waitForTimeout(40); got = await read(); }
  if (got[0] !== want || got[1] !== (want === "Quoted")) throw new Error("Quote button reads " + JSON.stringify(got) + ", want " + want);
};
// The Inbox's cards inside the Chat flow. lane(): what the Chat shows; deckInbox(): its Inbox twin.
const lane = (p) => p.evaluate(() => {
  const t = document.querySelector("[data-chat-track]");
  if (!t) return { ids: "", page: null, height: 0 };
  const box = t.getBoundingClientRect(), cards = [...t.querySelectorAll("[data-chat-card]")].map((c) => [c, c.getBoundingClientRect()]);
  const view = cards.filter(([, r]) => r.left >= box.left && r.right <= box.right + 1);
  return {
    ids: cards.map(([c]) => c.dataset.chatCard).sort().join(" "), order: cards.map(([c]) => c.dataset.chatCard), current: view.map(([c]) => c.dataset.chatCard).join(" "),
    page: document.querySelector("[data-chat-page]")?.textContent ?? null, lines: new Set(cards.map(([, r]) => Math.round(r.bottom))).size,
    height: Math.round(t.closest("[data-chat-pending]").getBoundingClientRect().height), tallest: Math.round(Math.max(...cards.map(([, r]) => r.height))),
    snap: getComputedStyle(t).scrollSnapType, after: [...document.querySelectorAll('section[aria-label="Lead chat"] [data-row]')].every((r) => r.getBoundingClientRect().bottom <= box.top + 1),
  };
});
const laneIs = async (p, want, what) => {
  const end = Date.now() + 8000;
  let l;
  do { l = await lane(p); if (Object.entries(want).every(([k, v]) => l[k] === v)) return l; await p.waitForTimeout(50); } while (Date.now() < end);
  throw new Error(what + ": " + JSON.stringify(l) + ", want " + JSON.stringify(want));
};
const deckInbox = (p) => p.locator("[data-pending-card]").evaluateAll((els) => els.map((e) => e.dataset.pendingCard).sort().join(" "));
// A finger drags the card in view: dx < 0 brings the next one. Chromium gets a real touch gesture; WebKit has none to synthesize.
const swipe = async (p, dx) => {
  const b = await p.locator("[data-chat-track]").boundingBox();
  if (onWebkit) return p.locator("[data-chat-track]").evaluate((t, d) => t.scrollBy({ left: -Math.sign(d) * (t.firstElementChild.offsetWidth + 12), behavior: "smooth" }), dx);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Input.synthesizeScrollGesture", { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height - 80), xDistance: dx, yDistance: 0, gestureSourceType: "touch", speed: 900 });
  await cdp.detach();
};
// The colour each rail row's LED wears, by terminal; and the Chat header's light with its word.
const LIGHT = ["red", "green", "amber", "hollow"];
const railLights = (rail) => rail.locator("[data-led]").evaluateAll((els, L) => Object.fromEntries(els.map((e) => [(e.closest("[data-orch-row]")?.dataset.orchRow ?? e.closest("[data-terminal]").dataset.terminal), L.filter((c) => e.classList.contains(c)).join("+")])), LIGHT);
const chatLight = (pane) => pane.locator("[data-chat-status]").evaluate((e, L) => L.filter((c) => e.querySelector(".dot").classList.contains(c)).join("+") + " " + e.textContent.trim(), LIGHT);
// The Lead mode desk: its page, rail and what they read.
const leadDesk = async () => {
  const om = await open({ url: baseOrch, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const omRail = om.locator(RAIL), omSwitch = omRail.getByRole("button", { name: "Lead mode" });
  const railRows = () => omRail.evaluate((el) => ({
    spaces: [...el.querySelectorAll("[data-space]")].map((b) => b.dataset.space + ":" + (b.closest(".srow").querySelector("[data-space-fold]")?.getAttribute("aria-expanded") ?? "-")).join(" "),
    rows: [...el.querySelectorAll("[data-orch-row], button[data-terminal]:not(.srow-main)")].map((b) => b.dataset.orchRow ?? b.dataset.terminal).join(" "),
    sessions: el.querySelectorAll("[data-sessions]").length, all: el.querySelector('[data-space="*"]').innerText.replace(/\s+/g, " ").trim(),
  }));
  const inbox = () => om.locator("[data-pending-card]").evaluateAll((els) => els.map((e) => e.dataset.pendingCard).sort().join(" "));
  const inboxTab = () => om.getByRole("tab", { name: /Inbox/ }).innerText().then((t) => t.replace(/\s+/g, " ").trim());
  const pressed = async (want) => { if ((await omSwitch.getAttribute("aria-pressed")) !== want) throw new Error("Lead mode aria-pressed is not " + want); };
  const modeKept = () => om.evaluate(() => localStorage.getItem("loomr.leadMode"));
  const until = async (read, want, what) => { const end = Date.now() + 3000; let got = await read(); while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) { await om.waitForTimeout(50); got = await read(); } same(got, want, what); };
  const railBadge = (sel) => omRail.locator(sel).first().evaluate((e) => { const b = e.matches("[data-alert]") ? e : e.querySelector("[data-alert]"); return b ? b.textContent : null; });
  const fullRowsOpen = (spaces) => spaces === "*:- alpha:true beta:true";
  return { om, omRail, omSwitch, railRows, inbox, inboxTab, pressed, modeKept, until, railBadge, fullRowsOpen };
};
// The conversation a desk send leaves behind, for the scenes that only read it.
const asked = () => orchSend("t1", "截图前最后确认一下？");
const outlineApi = (page, path, body) => page.evaluate(([p, b]) => fetch(p, b ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) } : undefined).then((r) => r.json()), [path, body]);

const kit = {
  A0_TS, A1_TS, asked, assertAllWhite, assertBrand, assertCardFoot, assertEngine, assertFootEngine, assertInkOnly, assertLongDecisionGeometry,
  assertNoOverflow, assertPhoneCapsules, assertSingleLineChrome, base, baseCards, baseDeck, baseLocal, baseOrch, CARD_P, CARD_Q, cardLog, cardsBase,
  cardsReset, chat, chatGeo, chatLight, chipText, chroma, cite, copyLog, deckEnv, deckInbox, deckSends, dir, env, exec, execDeck, execOrch, fault,
  feed, feedStatus, file, fileDeck, fileOrch, foundAre, freeWorker, greyIs, HC, HC_ORCH, hcExec, hcOrder, helperOut, HOME, humanReply, interrupts,
  keySends, laneIs, leadDesk, LIGHT, loginSends, LONG_OPT_A, LONG_OPT_B, makePng, MODFEED, onWebkit, open, ORCH_ROWS, orchSend, out, outlineApi,
  painted, PASTE, picksAre, pickThenConfirm, picsLoaded, pictureRuns, pngFile, quoteSays, RAIL, railLights, reads, receipt, refuse, same,
  selectPhrase, sends, serveEnv, settle, step, swipe, TONES, valueOf, worker,
};
try {
  await scenes[only](kit);
} finally {
  await browser.close();
  server.stop(true);
  serverLocal.stop(true);
  serverOrch.stop(true);
  serverDeck.stop(true);
  serverCards.stop(true);
  await chat.close();
  dropDir();
}
check("0 console errors and 0 page errors" + (errors.length ? " · " + errors.join(" | ") : ""), errors.length === 0);
report(checks);
