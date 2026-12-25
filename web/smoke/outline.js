import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { setRole } from "../../cli/guard.js";
import { serve } from "../../cli/serve.js";
// The Outline on a feed copy of its own (outlines/<repo>.md live beside it) with a #tmx thread blocked in alpha; its hc logs
// every send, and the idle pull is off so a queued line stays queued.
// noTerminal: terminals that end between the page's last look and the send, as hc reports them.
const outlineDesk = async ({ dir, exec, copyLog, file, feed, serveEnv, chat }, name) => {
  const tdir = join(dir, name);
  mkdirSync(tdir);
  const fileT = join(tdir, "loomr.db"), tEnv = { FEED_FILE: fileT }, outlineSends = [], noTerminal = new Set();
  const execT = async (cmd) => { if (cmd[0] === "hc" && cmd[1] === "send" && noTerminal.has(cmd[2])) return { code: 1, stdout: "", stderr: JSON.stringify({ error: { kind: "not_found", message: "no terminal " + cmd[2] } }) }; if (cmd[0] === "hc" && cmd[1] === "send") outlineSends.push([cmd[2], cmd[3]]); return exec(cmd); };
  copyLog(file, fileT);
  await feed(["post", "--repo", "alpha", "--thread", "tmxsmoke1", "--title", "Outline chip target"], "", tEnv, execT);
  await feed(["dispatch", "tmxsmoke1", "--worker", "chip", "--terminal", "t2qm", "--accept", "x"], "", tEnv, exec);
  await feed(["reply", "tmxsmoke1", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], "Which name?", tEnv, execT);
  setRole(fileT, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
  const srv = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileT }, exec: execT, chat, outlineFlushMs: 0 });
  return { srv, url: "http://127.0.0.1:" + srv.port, outlineSends, noTerminal, fileT };
};
// The rows on screen: two spaces per level, "~" before a sent (struck) line.
const outlineRows = (page) => page.locator("[data-outline] [data-node]").evaluateAll((els) => els.map((e) => "  ".repeat(+e.dataset.depth) + (e.dataset.promoted !== undefined ? "~" : "") + e.querySelector("textarea").value));
const eqRows = async (page, want, what) => {
  const end = Date.now() + 3000;
  let got = await outlineRows(page);
  while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) { await page.waitForTimeout(50); got = await outlineRows(page); }
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(what + ": rows " + JSON.stringify(got) + ", want " + JSON.stringify(want));
};
const focusedNode = (page) => page.evaluate(() => document.activeElement?.dataset?.nodeInput ? document.activeElement.value : null);
const savedOutline = async (page) => { await page.locator('[data-save-state="saved"]').waitFor(); };
const left = (page, sel) => page.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().left));

const outlineDock = async ({ refuse, reads, step, outlineApi, assertNoOverflow, out }, { page, T, railTabs, chatSec }) => {
  await step("Outline: a third right-rail tab (Inbox | Threads | Outline) docks the one outline beside the Chat; nothing in the sidebar, no 4th column", async () => {
    await page.getByLabel("Ask Lead").waitFor();
    const r = await outlineApi(page, "/api/outline/save", { repo: "alpha", nodes: [{ id: "old1", text: "An older thought", depth: 0 }, { id: "old2", text: "its detail", depth: 1 }] });
    refuse(!r.ok || r.repo !== "alpha" || Object.keys(r).sort().join() !== "nodes,ok,repo,rev", () => "seed save " + JSON.stringify(r));
    await page.getByLabel("Ask Lead").fill("a draft the Chat keeps");
    reads(await railTabs(), "pending* deliverables outline", "rail tabs ");
    refuse(await page.locator('aside[aria-label="Projects and live terminals"] [data-outline-open]').count(), "an Outline row in the sidebar");
    await page.locator('[role="tab"][data-tab="outline"]').click();
    await page.locator('[data-outline="rail"]').waitFor();
    await page.locator('[data-cols="3"][data-outline-mode="rail"]').waitFor();
    reads(await railTabs(), "pending deliverables outline*", "rail tabs ");
    await eqRows(page, ["An older thought", "  its detail"], "seeded");
    refuse(!(await chatSec.isVisible()), "the Chat hid behind the docked Outline");
    const xs = [await left(page, "aside[aria-label='Projects and live terminals']"), await left(page, 'section[aria-label="Lead chat"]'), await left(page, '[data-outline="rail"]')];
    refuse(!(xs[0] < xs[1] && xs[1] < xs[2]), () => "columns at " + xs);
    refuse((await page.getByLabel("Ask Lead").inputValue()) !== "a draft the Chat keeps", "the Chat lost its draft");
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "outline-rail-1440.png") });
  });

  await step("Outline: the header's Expand icon moves it into the middle column (720px, the Chat kept mounted behind it, the rail back on Inbox); Dock puts it back in the rail", async () => {
    const btn = T.locator("[data-outline-expand]");
    reads(await btn.getAttribute("aria-label"), "Expand to center", "button reads ");
    await btn.click();
    await page.locator('[data-outline="center"]').waitFor();
    await page.locator('[data-outline-mode="center"]').waitFor();
    refuse((await page.locator('[data-outline="rail"]').count()) !== 0, "two Outlines at once");
    const w = await T.locator(".otl").evaluate((el) => el.getBoundingClientRect().width);
    refuse(w > 720.5 || w < 600, () => "reading column " + w + "px");
    refuse((await chatSec.count()) !== 1 || (await chatSec.isVisible()), "the Chat unmounted or still shows over the expanded Outline");
    reads(await railTabs(), "pending* deliverables outline", "rail tabs while expanded ");
    await page.locator('[data-panel="pending"]').waitFor();
    const dock = T.locator("[data-outline-expand]");
    if ((await dock.getAttribute("aria-label")) !== "Dock in right rail" || (await dock.getAttribute("aria-pressed")) !== "true") throw new Error("expanded button reads " + (await dock.getAttribute("aria-label")));
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "outline-center-1440.png") });
    await dock.click();
    await page.locator('[data-outline="rail"]').waitFor();
    await chatSec.waitFor({ state: "visible" });
    refuse((await page.getByLabel("Ask Lead").inputValue()) !== "a draft the Chat keeps", "the Chat lost its draft across expand and dock");
    // The Outline tab of the rail docks an expanded Outline too, and the choice outlives a reload.
    await T.locator("[data-outline-expand]").click();
    await page.locator('[data-outline="center"]').waitFor();
    await page.reload();
    await page.locator('[data-outline="center"]').waitFor();
    await page.locator('[role="tab"][data-tab="outline"]').click();
    await page.locator('[data-outline="rail"]').waitFor();
    await T.locator("[data-outline-expand]").click();
    await page.locator('[data-outline="center"]').waitFor();
  });
};

const outlineKeys = async ({ refuse, reads, step, outlineApi }, { page, T, rowOf, input }) => {
  await step("Outline keys: typing, Enter splits at the caret, Tab indents, Shift+Tab outdents, ArrowUp/Down walk the lines; no checkbox, and Cmd+Enter does nothing", async () => {
    await T.locator("[data-append]").click();
    await page.waitForFunction(() => document.activeElement?.dataset?.nodeInput);
    await page.keyboard.type("Plan the release");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Draft notesShip it");
    for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "Ship it"], "after the split");
    refuse((await focusedNode(page)) !== "Ship it", "the caret did not follow the split");
    await page.keyboard.press("Tab");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "after Tab");
    await page.keyboard.press("Shift+Tab");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "Ship it"], "after Shift+Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowUp");
    reads(await focusedNode(page), "Draft notes", "ArrowUp went to ");
    await page.keyboard.press("ArrowDown");
    reads(await focusedNode(page), "Ship it", "ArrowDown went to ");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForTimeout(150);
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "after Cmd+Enter");
    refuse(await T.locator('[role="checkbox"]').count(), "a checkbox is left");
    await page.keyboard.type("!");
    await page.keyboard.press("ControlOrMeta+z");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "undo");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it!"], "redo");
    await page.keyboard.press("Backspace");
  });

  await step("Outline: ⌘↑ folds a line (ringed bullet, children gone), ⌘↓ and the hover chevron unfold it", async () => {
    await input("Draft notes").click();
    await page.keyboard.press("ControlOrMeta+ArrowUp");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes"], "folded");
    refuse((await rowOf("Draft notes").getAttribute("data-folded")) === null, "no folded mark");
    const ring = await rowOf("Draft notes").locator(".otl-bullet span").evaluate((el) => getComputedStyle(el).boxShadow);
    refuse(!ring || ring === "none", "the folded bullet has no ring");
    await page.keyboard.press("ControlOrMeta+ArrowDown");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "unfolded");
    refuse(await rowOf("Plan the release").locator("[data-fold]").count(), "a line with no children has a chevron");
    await page.evaluate(() => document.activeElement?.blur());
    await rowOf("Draft notes").hover();
    await rowOf("Draft notes").locator("[data-fold]").click();
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes"], "folded by the chevron");
    refuse(await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"), "a chevron click took the focus into a line");
    await rowOf("Draft notes").locator("[data-fold]").click();
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "unfolded by the chevron");
  });

  await step("Outline saves itself as one tree and survives a reload; ⌘⇧D jumps to it from anywhere, docked or expanded, keys inside", async () => {
    await savedOutline(page);
    const v = await outlineApi(page, "/api/outline?repo=alpha");
    const saved = v.nodes.map((n) => "  ".repeat(n.depth) + n.text);
    refuse(JSON.stringify(saved) !== JSON.stringify(["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"]), () => "server holds " + JSON.stringify(saved));
    refuse(Object.keys(v.nodes[0]).sort().join() !== "collapsed,depth,id,promoted,queued,text", () => "node shape " + Object.keys(v.nodes[0]));
    // Docked on Inbox, reloaded: the Outline waits behind its tab until ⌘⇧D.
    await T.locator("[data-outline-expand]").click();
    await page.locator('[role="tab"][data-tab="pending"]').click();
    await page.reload();
    await page.getByLabel("Ask Lead").waitFor();
    refuse(await T.count(), "the Outline opened by itself");
    await page.locator("body").click({ position: { x: 700, y: 400 } });
    await page.keyboard.press("ControlOrMeta+Shift+KeyD");
    await page.locator('[data-outline="rail"]').waitFor();
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes", "  Ship it"], "after reload");
    await page.waitForFunction(() => document.activeElement?.closest?.("[data-outline]") && document.activeElement.dataset.nodeInput);
    await T.locator("[data-outline-expand]").click();
    await page.locator('[data-outline="center"]').waitFor();
    await page.getByLabel("Ask Lead").evaluate((el) => el.focus());
    await page.keyboard.press("ControlOrMeta+Shift+KeyD");
    await page.waitForFunction(() => document.activeElement?.closest?.('[data-outline="center"]') && document.activeElement.dataset.nodeInput);
  });
};

const outlineHoist = async ({ refuse, step, outlineApi }, { page, T, rowOf, input }) => {
  await step("Outline: a bullet hoists its line (breadcrumbs Outline › Parent › Node, an editable title, children at depth 0); ⌥← and a crumb go back", async () => {
    await rowOf("Draft notes").locator("[data-bullet]").click();
    await T.locator("[data-hoist]").waitFor();
    let crumbs = (await T.locator("[data-crumbs]").innerText()).replace(/\s+/g, " ").trim();
    refuse(crumbs !== "Outline › Draft notes", () => "crumbs read " + crumbs);
    refuse((await T.locator("[data-hoist-title] textarea").inputValue()) !== "Draft notes", "title is not the line");
    await eqRows(page, ["Ship it"], "hoisted rows");
    await T.locator("[data-hoist-title] textarea").press("End");
    await page.keyboard.type(" v2");
    await input("Ship it").click();
    await page.keyboard.press("Alt+ArrowRight");
    await page.waitForFunction(() => document.querySelector("[data-hoist-title] textarea")?.value === "Ship it");
    crumbs = (await T.locator("[data-crumbs]").innerText()).replace(/\s+/g, " ").trim();
    refuse(crumbs !== "Outline › Draft notes v2 › Ship it", () => "nested crumbs read " + crumbs);
    await page.keyboard.press("Alt+ArrowLeft");
    await page.waitForFunction(() => document.querySelector("[data-hoist-title] textarea")?.value === "Draft notes v2");
    await T.locator('[data-crumb="outline"]').click();
    await T.locator("[data-hoist]").waitFor({ state: "detached" });
    await eqRows(page, ["An older thought", "  its detail", "Plan the release", "Draft notes v2", "  Ship it"], "back from the hoist");
  });

  await step("Outline: a #tmx reference shows its thread's live status from /api/state and opens the thread, docking the expanded Outline", async () => {
    await input("Plan the release").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" see #tmxsmoke1");
    const chip = T.locator('[data-thread-chip="tmxsmoke1"]');
    await chip.waitFor();
    const t = (await outlineApi(page, "/api/state")).threads.find((x) => x.thread === "tmxsmoke1");
    refuse(!/^BLOCKED/.test(t?.status ?? ""), () => "state says " + t?.status);
    if ((await chip.getAttribute("data-status")) !== "Blocked" || !(await chip.locator(".bang").count())) throw new Error("chip reads " + (await chip.getAttribute("data-status")));
    await savedOutline(page);
    await chip.click();
    const wv = page.locator('section[aria-label="Worker view"]');
    await wv.waitFor();
    await wv.getByText("Outline chip target").first().waitFor();
    refuse((await wv.getAttribute("data-worker")) !== "t2qm" || await wv.locator("[data-offline-note]").count() || !(await wv.getByRole("button", { name: "Terminal" }).count()), "a chip whose worker is live should open that live worker, not its read-only record");
    await page.locator('[data-outline="rail"]').waitFor();
  });
};

const outlineSend = async ({ reads, refuse, step, outlineApi, out }, { page, T, rowOf, input, outlineSends }) => {
  await step("Outline: Send to Lead → Queue for idle shows Queued · alpha (and a dot on the Outline tab), one click cancels it", async () => {
    const line = rowOf("Plan the release see #tmxsmoke1");
    await line.hover();
    await line.locator("[data-send-node]").click();
    const panel = page.locator("[data-send-panel]");
    await panel.waitFor();
    reads(await panel.getByLabel("Target workspace").inputValue(), "alpha", "workspace defaults to ");
    reads((await panel.locator("[data-context-count]").innerText()).trim(), "1 node", "count reads ");
    refuse(await panel.locator("[data-include-parents]").count(), "a top-level line offers parent context");
    await panel.locator("[data-queue]").click();
    await panel.waitFor({ state: "detached" });
    const pill = line.locator("[data-queued-pill]");
    await pill.waitFor();
    if (!(await pill.innerText()).includes("Queued · alpha")) throw new Error("pill reads " + (await pill.innerText()));
    await page.locator('[role="tab"][data-tab="outline"] .dot').waitFor();
    const q = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.find((n) => n.text.startsWith("Plan the release"));
    refuse(q.queued?.repo !== "alpha" || q.promoted, () => "server queue " + JSON.stringify(q));
    await pill.locator("[data-cancel-queue]").click();
    await pill.waitFor({ state: "detached" });
    await page.locator('[role="tab"][data-tab="outline"] .dot').waitFor({ state: "detached" });
    const c = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.find((n) => n.text.startsWith("Plan the release"));
    refuse(c.queued, () => "cancel left " + JSON.stringify(c.queued));
    refuse(outlineSends.length, () => "queue sent " + JSON.stringify(outlineSends));
  });

  await step("Outline: Send now hands a line and its sub-items to alpha's Lead (a refused send says No live Lead inline, nothing struck); the server strikes it: folded, Sent · alpha, read-only muted strikethrough, its child too", async () => {
    const from = rowOf("Ship it");
    await from.hover();
    await from.locator("[data-node-menu]").click();
    await from.locator("[data-menu-send]").click();
    let panel = page.locator("[data-send-panel]");
    await panel.waitFor();
    refuse((await panel.locator("[data-include-parents]").getAttribute("aria-checked")) !== "true", "a nested line does not default to parent context");
    await page.route("**/api/outline/promote", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, error: "no live lead for repo alpha" }) }));
    await panel.locator("[data-send-now]").click();
    await panel.locator("[data-send-error]").getByText("No live Lead for alpha").waitFor();
    await page.unroute("**/api/outline/promote");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    refuse(await T.locator("[data-promoted]").count(), "a refused send struck a line");
    const dn = rowOf("Draft notes v2");
    await dn.hover();
    await dn.locator("[data-send-node]").click();
    panel = page.locator("[data-send-panel]");
    await panel.waitFor();
    reads((await panel.locator("[data-context-count]").innerText()).trim(), "1 node + 1 sub-item", "count reads ");
    await panel.locator("[data-send-now]").click();
    await panel.waitFor({ state: "detached" });
    const pill = dn.locator("[data-sent-pill]");
    await pill.waitFor();
    if (!(await pill.innerText()).includes("Sent · alpha")) throw new Error("pill reads " + (await pill.innerText()));
    await eqRows(page, ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "~Draft notes v2"], "sent and folded");
    const sent = outlineSends.find(([t, text]) => t === "t1" && text.includes("Draft notes v2"));
    refuse(!sent || !sent[1].includes("Ship it") || !sent[1].startsWith("<loomr> OUTLINE:"), () => "hc sends " + JSON.stringify(outlineSends));
    // The tombstone: struck, muted, read-only, no Send; it still unfolds to show what went out, its child struck with it.
    const look = await input("Draft notes v2").evaluate((el) => ({ ro: el.readOnly, deco: getComputedStyle(el).textDecorationLine, ink: getComputedStyle(el).color }));
    const live = await input("Plan the release see #tmxsmoke1").evaluate((el) => getComputedStyle(el).color);
    refuse(!look.ro || !look.deco.includes("line-through") || look.ink === live, () => "tombstone looks " + JSON.stringify(look) + " vs " + live);
    refuse(await dn.locator("[data-send-node]").count(), "a sent line offers Send");
    await input("Draft notes v2").click();
    await page.keyboard.press("End");
    await page.keyboard.type("XYZ");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Tab");
    refuse((await input("Draft notes v2").inputValue()) !== "Draft notes v2", "a sent line took typing");
    await eqRows(page, ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "~Draft notes v2"], "keys on a sent line");
    await dn.locator("[data-fold]").click();
    await eqRows(page, ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "~Draft notes v2", "  ~Ship it"], "a sent line unfolds");
    const sv = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.filter((n) => n.promoted).map((n) => n.text + ":" + n.promoted.repo + ":" + n.promoted.mode);
    refuse(sv.join() !== "Draft notes v2:alpha:now,Ship it:alpha:now", () => "server strikes " + sv);
    // A second send of the same line is refused by the page and the server alike.
    const again = await outlineApi(page, "/api/outline/promote", { nodeId: (await outlineApi(page, "/api/outline?repo=alpha")).nodes.find((n) => n.text === "Draft notes v2").id, repo: "alpha", mode: "now" });
    refuse(!again.alreadyPromoted || outlineSends.length !== 1, () => "resend " + JSON.stringify(again) + " sends " + outlineSends.length);
    // A page cannot rewrite or clear a strike: the server restores it on save.
    const forged = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.map((n) => (n.text === "Ship it" ? { ...n, text: "rewritten", promoted: null } : n));
    const back = (await outlineApi(page, "/api/outline/save", { repo: "alpha", nodes: forged })).nodes.find((n) => n.id === forged.find((f) => f.text === "rewritten").id);
    refuse(back.text !== "Ship it" || !back.promoted, () => "save forged " + JSON.stringify(back));
    await page.screenshot({ path: join(out, "outline-sent-1440.png") });
  });
};

const outlineUnsend = async ({ reads, refuse, step, outlineApi, assertNoOverflow, out }, { page, T, rowOf, input, outlineSends }) => {
  await step("Outline: the × beside a Sent pill unmarks that line alone: no strike, writable, Send back; its sent child stays struck, and a hoisted sent title offers the same ×", async () => {
    const dn = rowOf("Draft notes v2");
    const un = dn.locator("[data-sent-mark] [data-unpromote]");
    reads(await un.getAttribute("aria-label"), "Unmark sent", "unmark reads ");
    await rowOf("Ship it").locator("[data-bullet]").click();
    await T.locator("[data-hoist-title][data-promoted] [data-unpromote]").waitFor();
    await T.locator('[data-crumb="outline"]').click();
    await T.locator("[data-hoist]").waitFor({ state: "detached" });
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/outline/promote");
    await un.click();
    const res = await answer;
    refuse(res.request().postDataJSON().mode !== "unpromote", () => "unmark posted " + res.request().postData());
    await eqRows(page, ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "Draft notes v2", "  ~Ship it"], "unmarked, its child still struck");
    refuse(await dn.locator("[data-sent-pill]").count(), "an unmarked line keeps its Sent pill");
    const look = await input("Draft notes v2").evaluate((el) => ({ ro: el.readOnly, deco: getComputedStyle(el).textDecorationLine }));
    refuse(look.ro || look.deco.includes("line-through"), () => "unmarked line looks " + JSON.stringify(look));
    await page.waitForFunction(() => document.activeElement?.value === "Draft notes v2");
    await page.keyboard.type("!");
    refuse((await input("Draft notes v2!").inputValue()) !== "Draft notes v2!", "the unmarked line took no typing");
    await page.keyboard.press("Backspace");
    await savedOutline(page);
    await dn.hover();
    refuse(!(await dn.locator("[data-send-node]").count()), "an unmarked line offers no Send");
    const sv = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.map((n) => n.text + ":" + (n.promoted ? n.promoted.repo : "-"));
    refuse(sv.join() !== "An older thought:-,its detail:-,Plan the release see #tmxsmoke1:-,Draft notes v2:-,Ship it:alpha", () => "server marks " + sv);
    refuse(outlineSends.length !== 1, () => "unmark sent " + JSON.stringify(outlineSends));
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "outline-unmark-1440.png") });
  });

  await step("Outline: a sent line can still be deleted (menu Delete), and the deletion is saved", async () => {
    const kid = rowOf("Ship it");
    await kid.hover();
    await kid.locator("[data-node-menu]").click();
    await kid.locator("[data-menu-delete]").click();
    await eqRows(page, ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "Draft notes v2"], "after delete");
    await savedOutline(page);
    const texts = (await outlineApi(page, "/api/outline?repo=alpha")).nodes.map((n) => n.text);
    refuse(texts.includes("Ship it"), "server still holds the deleted line");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('[data-outline="rail"]').waitFor();
    await assertNoOverflow(page);
    await T.locator("[data-outline-expand]").click();
    await page.locator('[data-outline="center"]').waitFor();
    await assertNoOverflow(page);
  });
};

const outlineRepos = async ({ reads, refuse, step, outlineApi, assertNoOverflow, out }, { page, T, rowOf, outlineSends }) => {
  await step("Outline: one per workspace: scoping to beta opens beta's own (its pill reads beta, nothing of alpha's); a line written there and the switch back land in beta alone, alpha's comes back untouched, and Send defaults to the open workspace", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const alphaRows = ["An older thought", "  its detail", "Plan the release see #tmxsmoke1", "Draft notes v2"], rail = page.locator("aside[aria-label='Projects and live terminals']");
    const pillOf = () => T.locator("[data-outline-repo]").getAttribute("data-outline-repo", { timeout: 3000 }).catch(() => null);
    if ((await pillOf()) !== "alpha") throw new Error("the Outline names " + (await pillOf()) + ", " + (await T.count()) + " Outlines, mode " + (await T.getAttribute("data-outline").catch(() => "?")));
    await rail.locator('[data-space="beta"]').click();
    await T.locator('[data-outline-repo="beta"]').waitFor();
    await eqRows(page, [""], "beta's outline (one blank line to write in)");
    await T.locator("[data-append]").click();
    await page.waitForFunction(() => document.activeElement?.dataset?.nodeInput !== undefined);
    await page.keyboard.type("Beta only");
    await rail.locator('[data-space="alpha"]').click(); // well inside the save debounce
    await T.locator('[data-outline-repo="alpha"]').waitFor();
    await eqRows(page, alphaRows, "alpha after a trip to beta");
    const texts = async (repo) => (await outlineApi(page, "/api/outline?repo=" + repo)).nodes.map((n) => n.text);
    const end = Date.now() + 3000;
    while (!(await texts("beta")).includes("Beta only") && Date.now() < end) await page.waitForTimeout(50);
    reads(JSON.stringify(await texts("beta")), '["Beta only"]', "beta holds ");
    refuse((await texts("alpha")).includes("Beta only"), "beta's line leaked into alpha");
    await rail.locator('[data-space="beta"]').click();
    await T.locator('[data-outline-repo="beta"]').waitFor();
    await eqRows(page, ["Beta only"], "beta again");
    const row = rowOf("Beta only");
    await row.hover();
    await row.locator("[data-send-node]").click();
    const panel = page.locator("[data-send-panel]");
    await panel.waitFor();
    reads(await panel.getByLabel("Target workspace").inputValue(), "beta", "beta's Send defaults to ");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "outline-beta-1440.png") });
    await rail.locator('[data-space="*"]').click();
    // All Workspaces: the Outline is the Chat's project's.
    const chatRepo = await page.evaluate(() => localStorage.getItem("loomr.chat.repo"));
    refuse(!["alpha", "beta"].includes(chatRepo), () => "the Chat is on " + chatRepo);
    await T.locator('[data-outline-repo="' + chatRepo + '"]').waitFor();
    await eqRows(page, chatRepo === "alpha" ? alphaRows : ["Beta only"], chatRepo + " under All Workspaces");
    refuse(outlineSends.length !== 1, () => "switching sent " + JSON.stringify(outlineSends));
  });
};

export const outline = async (kit) => {
  const { open } = kit;
  const { srv, url, outlineSends } = await outlineDesk(kit, "outline-desk");
  const page = await open({ url, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const T = page.locator("[data-outline]"), chatSec = page.locator('section[aria-label="Lead chat"]');
  const rowOf = (text) => T.locator('[data-node]:has(> .otl-body > .otl-grow[data-value="' + text + '"])');
  const input = (text) => rowOf(text).locator("textarea");
  const railTabs = () => page.locator('[role="tablist"]').last().locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.dataset.tab + (e.getAttribute("aria-selected") === "true" ? "*" : "")).join(" "));
  const desk = { page, T, rowOf, input, railTabs, chatSec, outlineSends };
  try {
    await outlineDock(kit, desk);

    await outlineKeys(kit, desk);

    await outlineHoist(kit, desk);

    await outlineSend(kit, desk);

    await outlineUnsend(kit, desk);

    await outlineRepos(kit, desk);
  } finally {
    await page.context().close();
    srv.stop(true);
  }
};

export const outlinePeer = async (kit) => {
  const { open, step, outlineApi, fault } = kit;
  const { srv, url, outlineSends, noTerminal, fileT } = await outlineDesk(kit, "outline-peer");
  setRole(fileT, "S-peer", true, { terminal: "t2", agent: "claude", repo: "alpha" });
  const page = await open({ url, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const rowOf = (text) => page.locator('[data-outline] [data-node]:has(> .otl-body > .otl-grow[data-value="' + text + '"])');
  const view = async (t) => {
    await page.locator('section[aria-label="Lead chat"] [data-orch-pick="' + t + '"]').click();
    await page.locator('[data-chat-mode="herdr"][data-orch="' + t + '"]').waitFor();
  };
  const sendNow = async (text) => {
    await rowOf(text).hover();
    await rowOf(text).locator("[data-send-node]").click();
    await page.locator("[data-send-panel] [data-send-now]").click();
  };
  try {
    await step("Outline: with two Leads in alpha, Send now goes to the one the Chat is open on; if it has ended, the send says so and strikes nothing", async () => {
      await page.getByLabel("Ask Lead").waitFor();
      await outlineApi(page, "/api/outline/save", { repo: "alpha", nodes: ["For the first", "For the peer", "Too late"].map((text, i) => ({ id: "peer" + i, text, depth: 0 })) });
      await page.locator('[role="tab"][data-tab="outline"]').click();
      await eqRows(page, ["For the first", "For the peer", "Too late"], "seeded");
      for (const [t, text] of [["t2", "For the peer"], ["t1", "For the first"]]) {
        await view(t);
        await sendNow(text);
        await rowOf(text).locator("[data-sent-pill]").waitFor();
      }
      if (outlineSends.map(([t, text]) => t + ":" + text.split("\n").at(-1)).join() !== "t2:- For the peer,t1:- For the first") throw new Error("hc sends " + JSON.stringify(outlineSends));
      await view("t2");
      noTerminal.add("t2");
      fault.expectStatus = 409;
      const answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/outline/promote");
      await sendNow("Too late");
      const res = await answer;
      if (res.status() !== 409 || res.request().postDataJSON().terminal !== "t2") throw new Error("a send to an ended Lead: HTTP " + res.status() + " " + res.request().postData());
      await page.locator("[data-send-panel] [data-send-error]").waitFor();
      await eqRows(page, ["~For the first", "~For the peer", "Too late"], "the refused line is not struck");
      if (outlineSends.length !== 2) throw new Error("it went elsewhere: " + JSON.stringify(outlineSends));
      fault.expectStatus = 0;
    });
  } finally {
    await page.context().close();
    srv.stop(true);
  }
};

export const outlinePhone = async (kit) => {
  const { open, step, assertNoOverflow, out, onWebkit, outlineApi } = kit;
  // The phone Chat keeps its half-written message across a trip to the Outline (its view stays mounted, hidden).
  const { srv, url, outlineSends } = await outlineDesk(kit, "outline-phone");
  const page = await open({ url, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "light" });
  const T = page.locator("[data-outline]");
  const rowOf = (text) => T.locator('[data-node]:has(> .otl-body > .otl-grow[data-value="' + text + '"])');
  try {
    await step("phone Outline: the dock's round Outline key right of Chat | Inbox | Threads, in the thumb's half of the screen; it opens a browse view with Back and no keyboard", async () => {
      await page.getByRole("tab", { name: /Chat/ }).click();
      await page.getByLabel("Ask Lead").fill("a phone draft");
      const btn = page.locator("[data-outline-open]");
      await btn.waitFor();
      if ((await btn.getAttribute("aria-label")) !== "Outline") throw new Error("button named " + (await btn.getAttribute("aria-label")));
      const prev = await btn.evaluate((el) => el.previousElementSibling?.getAttribute("role"));
      if (prev !== "tablist") throw new Error("beside " + prev);
      const tabs = await page.getByRole("tablist").first().locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.dataset.tab).join(" "));
      if (tabs !== "chat pending deliverables") throw new Error("phone tabs " + tabs);
      const [b, tl] = await Promise.all([btn.boundingBox(), page.getByRole("tablist").first().boundingBox()]);
      if (b.width < 40 || b.height < 40) throw new Error("button " + b.width + "x" + b.height);
      if (b.x < tl.x + tl.width) throw new Error("the button overlaps the tabs");
      if (b.y < 844 / 2) throw new Error("the Outline key sits in the top half at y " + b.y);
      await assertNoOverflow(page);
      await btn.tap();
      await page.locator('[data-outline="phone"]').waitFor();
      await T.locator("[data-outline-back]").waitFor();
      if (await T.locator("[data-outline-expand]").count()) throw new Error("the phone offers Expand");
      await T.locator("[data-outline-root] textarea").first().waitFor();
      await page.waitForTimeout(200);
      if (await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA")) throw new Error("the keyboard opened on entry");
      if (await T.locator("[data-outline-toolbar]").count()) throw new Error("the toolbar shows while browsing");
    });
    await step("phone Outline: a tap on the blank end writes; the toolbar (Outdent, Indent, New item, Up, Down, Send to Lead, Undo, Focus; ≥40px) indents and undoes without taking focus", async () => {
      await T.locator("[data-append]").tap();
      await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
      await page.keyboard.type("Groceries");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Milk");
      const bar = T.locator("[data-outline-toolbar]");
      await bar.waitFor();
      const sizes = await bar.locator("button").evaluateAll((els) => els.map((e) => [e.getAttribute("aria-label"), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]));
      const labels = sizes.map((s) => s[0]).join("|");
      if (labels !== "Outdent|Indent|New item|Move up|Move down|Send to Lead|Undo|Focus") throw new Error("toolbar " + labels);
      if (sizes.some(([, w, h]) => w < 40 || h < 40)) throw new Error("small targets " + JSON.stringify(sizes));
      await bar.getByLabel("Indent").tap();
      if ((await page.evaluate(() => document.activeElement?.value)) !== "Milk") throw new Error("a toolbar tap took the focus");
      await eqRows(page, ["Groceries", "  Milk"], "after Indent");
      await bar.getByLabel("Undo").tap();
      await eqRows(page, ["Groceries", "Milk"], "after Undo");
      await bar.getByLabel("Indent").tap();
      await eqRows(page, ["Groceries", "  Milk"], "indented again");
      await rowOf("Groceries").locator("textarea").tap();
      await page.waitForFunction(() => document.activeElement?.value === "Groceries");
      await bar.getByLabel("Focus").tap();
      await T.locator("[data-hoist]").waitFor();
      if ((await T.locator("[data-crumbs]").innerText()).replace(/\s+/g, " ").trim() !== "Outline › Groceries") throw new Error("phone crumbs");
      await T.locator('[data-crumb="outline"]').tap();
      await T.locator("[data-hoist]").waitFor({ state: "detached" });
      await assertNoOverflow(page);
      await page.screenshot({ path: join(out, "outline-phone-390.png") });
    });
    await step("phone Outline: every unsent row ends in a ≥40px Send, one tap to the bottom sheet, no keyboard", async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await T.locator("[data-outline-toolbar]").waitFor({ state: "detached" });
      const rows = await T.locator("[data-node]").count(), sends = T.locator("[data-node] [data-send-node]");
      if ((await sends.count()) !== rows) throw new Error((await sends.count()) + " Send buttons on " + rows + " rows");
      const sizes = await sends.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height, r.right]; }));
      if (sizes.some(([w, h, right]) => w < 40 || h < 40 || right > 390)) throw new Error("targets " + JSON.stringify(sizes));
      await rowOf("Milk").locator("[data-send-node]").tap();
      const panel = page.locator("[data-send-panel]");
      await panel.waitFor();
      if (await focusedNode(page) !== null) throw new Error("the row's Send opened the keyboard");
      await page.screenshot({ path: join(out, "outline-phone-send-390.png") });
      await page.keyboard.press("Escape");
      await panel.waitFor({ state: "detached" });
    });
    await step("phone Outline: a soft Return (beforeinput insertLineBreak, a bare newline from the IME, Shift held by auto-capitals) and New item split the line; Indent and Outdent keep the focus", async () => {
      const bar = T.locator("[data-outline-toolbar]"), focused = async (want, what) => { if ((await focusedNode(page)) !== want) throw new Error(what + ": focus on " + JSON.stringify(await focusedNode(page))); };
      await rowOf("Milk").locator("textarea").tap();
      await page.keyboard.press("End");
      // insertLineBreak with no Enter keydown, as a soft keyboard sends it.
      const cdp = onWebkit ? null : await page.context().newCDPSession(page);
      const softReturn = () => cdp ? cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Process", windowsVirtualKeyCode: 229, commands: ["insertNewline"] }) : page.keyboard.press("Shift+Enter");
      await softReturn();
      await eqRows(page, ["Groceries", "  Milk", "  "], "after insertLineBreak");
      await focused("", "after insertLineBreak");
      await page.keyboard.type("Eggs");
      // The newline already in the text, as an IME commit leaves it.
      await page.evaluate(() => {
        const el = document.activeElement;
        el.value += "\n";
        el.setSelectionRange(el.value.length, el.value.length);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "\n" }));
      });
      await eqRows(page, ["Groceries", "  Milk", "  Eggs", "  "], "after an inserted newline");
      await page.keyboard.type("Tea");
      await page.keyboard.press("Shift+Enter");
      await eqRows(page, ["Groceries", "  Milk", "  Eggs", "  Tea", "  "], "after Shift+Return");
      await page.keyboard.type("Jam");
      await bar.getByLabel("New item").tap();
      await eqRows(page, ["Groceries", "  Milk", "  Eggs", "  Tea", "  Jam", "  "], "after New item");
      await focused("", "after New item");
      await bar.getByLabel("Outdent").tap();
      await eqRows(page, ["Groceries", "  Milk", "  Eggs", "  Tea", "  Jam", ""], "after Outdent");
      await bar.getByLabel("Indent").tap();
      await eqRows(page, ["Groceries", "  Milk", "  Eggs", "  Tea", "  Jam", "  "], "after Indent");
      await focused("", "after Outdent and Indent");
    });
    await step("phone Outline: the toolbar rides above the soft keyboard as the layout viewport shrinks, and settles back", async () => {
      const bar = T.locator("[data-outline-toolbar]");
      const bottom = () => bar.evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
      const rest = await bottom(), full = page.viewportSize();
      await page.setViewportSize({ width: full.width, height: 500 });
      await page.waitForFunction(() => Math.round(document.querySelector("[data-outline-toolbar]").getBoundingClientRect().bottom) === 500);
      await page.waitForFunction(() => document.activeElement.getBoundingClientRect().bottom <= document.querySelector("[data-outline-toolbar]").getBoundingClientRect().top);
      await page.screenshot({ path: join(out, "outline-phone-keyboard-390.png") });
      await page.setViewportSize(full);
      await page.waitForFunction((y) => Math.round(document.querySelector("[data-outline-toolbar]").getBoundingClientRect().bottom) === y, rest);
    });
    await step("phone Outline: Send to Lead from the toolbar is a bottom sheet; Queue for idle shows Queued · alpha; Back returns to the tabs with the Chat's draft intact", async () => {
      await rowOf("Groceries").locator("textarea").tap();
      await T.locator("[data-outline-toolbar]").getByLabel("Send to Lead").tap();
      await page.locator("[data-send-panel]").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("[data-send-panel]").waitFor({ state: "detached" });
      if ((await focusedNode(page)) !== "Groceries") throw new Error("closing the sheet lost the line: " + (await focusedNode(page)));
      await T.locator("[data-outline-toolbar]").getByLabel("Send to Lead").tap();
      const panel = page.locator("[data-send-panel]");
      await panel.waitFor();
      const box = await panel.boundingBox();
      if (Math.round(box.y + box.height) < 840 || box.width < 380) throw new Error("not a bottom sheet: " + JSON.stringify(box));
      if ((await panel.locator("[data-context-count]").innerText()).trim() !== "1 node + 4 sub-items") throw new Error("count reads " + (await panel.locator("[data-context-count]").innerText()));
      await panel.locator("[data-queue]").tap();
      await panel.waitFor({ state: "detached" });
      await rowOf("Groceries").locator("[data-queued-pill]").getByText("Queued · alpha").waitFor();
      if (outlineSends.length) throw new Error("queue sent " + JSON.stringify(outlineSends));
      await savedOutline(page);
      await T.locator("[data-outline-back]").tap();
      await T.waitFor({ state: "detached" });
      await page.getByRole("tablist").first().waitFor();
      await page.locator("[data-outline-open] .dot").waitFor();
      if ((await page.getByLabel("Ask Lead").inputValue()) !== "a phone draft") throw new Error("the phone Chat lost its draft behind the Outline");
    });
    await step("phone Outline: one per workspace: beta from the drawer opens beta's own (its pill reads beta, empty); a line written there stays in beta, and alpha's comes back whole", async () => {
      const texts = async (repo) => (await outlineApi(page, "/api/outline?repo=" + repo)).nodes.map((n) => n.text);
      const pick = async (repo) => {
        await page.getByLabel("Open workspaces").tap();
        const box = page.getByRole("dialog");
        await box.locator('[data-space="' + repo + '"]').tap();
        await page.keyboard.press("Escape");
        await box.waitFor({ state: "detached" });
      };
      const alpha = await texts("alpha");
      await page.locator("[data-outline-open]").tap();
      const rows = await outlineRows(page);
      await T.locator('[data-outline-repo="alpha"]').waitFor();
      await T.locator("[data-outline-back]").tap();
      await T.waitFor({ state: "detached" });
      await pick("beta");
      await page.locator("[data-outline-open]").tap();
      await T.locator('[data-outline-repo="beta"]').waitFor();
      await eqRows(page, [""], "beta's outline (one blank line to write in)");
      await assertNoOverflow(page);
      await T.locator("[data-append]").tap();
      await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
      await page.keyboard.type("Phone beta");
      await T.locator("[data-outline-back]").tap();
      await T.waitFor({ state: "detached" });
      await pick("alpha");
      await page.locator("[data-outline-open]").tap();
      await T.locator('[data-outline-repo="alpha"]').waitFor();
      await eqRows(page, rows, "alpha after a trip to beta");
      const end = Date.now() + 3000;
      while (!(await texts("beta")).includes("Phone beta") && Date.now() < end) await page.waitForTimeout(50);
      if (JSON.stringify(await texts("beta")) !== '["Phone beta"]') throw new Error("beta holds " + JSON.stringify(await texts("beta")));
      if (JSON.stringify(await texts("alpha")) !== JSON.stringify(alpha)) throw new Error("alpha changed: " + JSON.stringify(await texts("alpha")));
      if (outlineSends.length) throw new Error("switching sent " + JSON.stringify(outlineSends));
    });
  } finally {
    await page.context().close();
    srv.stop(true);
  }
};
