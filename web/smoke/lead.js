import { join } from "node:path";
import { setRole } from "../../cli/guard.js";
import { mkdirSync } from "node:fs";
import { serve } from "../../cli/serve.js";

export const lead = async ({ leadDesk, step, same, out, greyIs, assertInkOnly, assertAllWhite, assertNoOverflow, assertSingleLineChrome, fileOrch, feed, execOrch }) => {
  const { om, omRail, omSwitch, railRows, inbox, inboxTab, pressed, modeKept, railBadge, fullRowsOpen } = await leadDesk();
  let fullRail, fullInbox, fullTab;
  await step("rail badges: a red ! ends each blocked row, folds and workspaces carry the count, calm rows none; a workspace with threads but no live agent has no row", async () => {
    await omRail.locator('[data-terminal="t11"]').waitFor();
    await om.locator('[data-pending-card="BETA-ASK"]').waitFor();
    const rows = () => omRail.evaluate((el) => [...el.querySelectorAll(".srow[data-terminal], .srow[data-orch-row]")].filter((r) => r.querySelector("[data-alert]")).map((r) => r.dataset.terminal ?? r.dataset.orchRow).join(" "));
    same([await rows(), await railBadge('[data-space="alpha"]'), await railBadge('[data-space="beta"]'), await omRail.locator('[data-space="gamma"]').count(), await railBadge('[data-space="*"]')], ["t1 t6 t7", "! 3", "!", 0, "! 4"], "the badges");
    const look = await omRail.locator('[data-space="alpha"] [data-alert]').evaluate((b) => { const row = b.closest(".srow").getBoundingClientRect(), r = b.getBoundingClientRect(), cs = getComputedStyle(b); return { right: Math.round(row.right - r.right), h: r.height, bg: cs.backgroundColor, ink: cs.color, weight: cs.fontWeight }; });
    same(look, { right: 12, h: 16, bg: "rgb(214, 51, 74)", ink: "rgb(255, 255, 255)", weight: "700" }, "alpha's badge");
    await omRail.locator('[data-fold="orch:t1"]').click();
    await omRail.locator('[data-terminal="t6"]').waitFor({ state: "detached" });
    same([await railBadge('[data-orch-row="t1"]'), await rows()], ["! 3", "t1"], "the folded Lead answers for its blocked worker, terminal and thread");
    await omRail.locator('[data-space-fold="alpha"]').click();
    await omRail.locator('[data-folder="alpha"]').waitFor({ state: "detached" });
    same(await railBadge('[data-space="alpha"]'), "! 3", "a folded workspace keeps its count");
    await om.evaluate(() => localStorage.clear());
    await om.reload();
  });
  // One-line controls are full pills: the corner is at least half the height, and the words keep 12 px to the cap.
  await step("pill rows: every sidebar row and fold button is a full pill, its content 12 px in", async () => {
    await omRail.locator('[data-terminal="t11"]').waitFor();
    const bad = await omRail.evaluate((el) => [...el.querySelectorAll(".srow, .srow-main, .srow-chev, .srow-name")].filter((r) => r.getBoundingClientRect().height > 0).flatMap((r) => {
      const cs = getComputedStyle(r), h = r.getBoundingClientRect().height, split = r.matches(".srow-split, .srow-space"), pad = r.matches(".srow-name, .srow-main") ? 6 : 12; // after a chevron, 6
      return parseFloat(cs.borderTopLeftRadius) >= h / 2 && parseFloat(cs.borderBottomRightRadius) >= h / 2 && (split || parseFloat(cs.paddingLeft) >= pad) ? [] : [[r.className, h, cs.borderRadius, cs.paddingLeft]];
    }));
    same(bad, [], "rows that are not pills");
    same(await omRail.locator(".srow").count() > 8, true, "rows to check");
    await om.screenshot({ path: join(out, "desktop-rail-pills.png") });
  });
  await step("Lead mode: off by default; on, only alpha's Lead and its workers stay (no Sessions, no shell, no red-dotted beta) while All Workspaces and the Inbox keep every decision", async () => {
    await omRail.locator('[data-terminal="t11"]').waitFor();
    await om.locator('[data-pending-card="BETA-ASK"]').waitFor();
    await pressed("false");
    same(await modeKept(), null, "stored before any choice");
    await omRail.getByRole("button", { name: /Show shell/ }).click(); // a shell shown before must hide too, and come back after
    await omRail.locator('[data-terminal="t5"]').waitFor();
    same(await railBadge('[data-space="beta"]'), "!", "beta's badge");
    same([await railBadge('button[aria-label^="Lead mode"]'), fullRowsOpen((await railRows()).spaces)], [null, true], "nothing hidden, beta open, gamma off the rail");
    [fullRail, fullInbox, fullTab] = [await railRows(), await inbox(), await inboxTab()];
    same(fullInbox, "BETA-ASK WEB-DIST WEB-GPU", "the full Inbox");
    await om.mouse.move(700, 5);
    await om.screenshot({ path: join(out, "rail-orch-mode-off.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await omSwitch.click();
    await omRail.locator('[data-space="beta"]').waitFor({ state: "detached" });
    await pressed("true");
    same(await railRows(), { spaces: "*:- alpha:true", rows: "t1 t9 t8 t6 t7", sessions: 0, all: fullRail.all }, "Lead mode rail");
    same(await railBadge('button[aria-label^="Lead mode"]'), "!", "beta's decision, hidden, on the switch");
    same(await omSwitch.getAttribute("aria-label"), "Lead mode, 1 blocked in hidden workspaces", "the switch's name");
    if (await omRail.getByRole("button", { name: /Show shell/ }).count()) throw new Error("Show shell offered in Lead mode");
    same([await inbox(), await inboxTab()], [fullInbox, fullTab], "Inbox in Lead mode");
    await greyIs(om, "*", "Lead mode");
    await assertInkOnly(om, "Lead mode");
    await assertAllWhite(om, "Lead mode");
    for (const w of [1080, 1280, 1440]) { await om.setViewportSize({ width: w, height: 900 }); await assertNoOverflow(om); await assertSingleLineChrome(om); }
    await om.screenshot({ path: join(out, "rail-orch-mode-on.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
  });
  await step("Lead mode: survives a reload (its workspaces open), folds on its own, and off restores the whole directory", async () => {
    await om.reload();
    await omRail.locator('[data-terminal="t9"]').waitFor();
    await om.locator('[data-pending-card="BETA-ASK"]').waitFor();
    await pressed("true");
    same((await railRows()).spaces, "*:- alpha:true", "after a reload");
    await omRail.locator('[data-space-fold="alpha"]').click();
    await omRail.locator('[data-folder="alpha"]').waitFor({ state: "detached" });
    await omSwitch.click();
    await omRail.locator('[data-space="beta"]').waitFor();
    same(await modeKept(), "off", "stored after off");
    await omRail.getByRole("button", { name: /Show shell/ }).click(); // the shell switch itself is not remembered over a reload
    await omRail.locator('[data-terminal="t5"]').waitFor();
    same(await railRows(), fullRail, "the restored rail");
    await omRail.getByRole("button", { name: /Show shell/ }).click();
  });
  await step("Lead mode: hiding the viewed session or the scoped workspace leaves no grey row behind, keeps the view and widens the scope to All", async () => {
    await omRail.locator('[data-terminal="t11"]').click();
    await om.locator('section[data-worker="t11"]').waitFor();
    await omSwitch.click();
    await omRail.locator('[data-terminal="t11"]').waitFor({ state: "detached" });
    await om.locator('section[data-worker="t11"]').waitFor();
    await greyIs(om, null, "the viewed session is hidden");
    await omSwitch.click();
    await greyIs(om, "t11", "the session is back");
    await omRail.locator('[data-space="beta"]').click();
    await om.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
    same(await inbox(), "BETA-ASK", "Inbox scoped to beta");
    await omSwitch.click();
    await om.locator('[data-pending-card="WEB-GPU"]').waitFor();
    same([await inbox(), await om.evaluate(() => localStorage.getItem("loomr.repo"))], [fullInbox, ""], "scope after beta hid");
    await greyIs(om, "*", "the scoped workspace is hidden");
  });
  await step("two live Leads on one engine read LEAD agy #1 / #2 in the rail, the numbers of their Chat capsules; back to one, the row is plain LEAD agy again", async () => {
    const metas = () => omRail.locator("[data-orch-row]").evaluateAll((els) => els.map((e) => e.dataset.orchRow + "=" + [".tag", "[data-row-meta]"].map((s) => e.querySelector(s).innerText.trim()).join(" ")).join("|"));
    same(await metas(), "t1=LEAD agy", "one Lead");
    setRole(fileOrch, "S-second", true, { terminal: "t2qm", agent: "antigravity", repo: "alpha" });
    try {
      await om.waitForTimeout(1600); // past the server's hc cache
      await om.reload();
      await omRail.locator('[data-orch-row="t2qm"]').waitFor();
      same(await metas(), "t1=LEAD agy #1|t2qm=LEAD agy #2", "two Leads");
      await omRail.locator('[data-orch-row="t2qm"] .srow-main').click();
      await om.locator('[data-chat-mode="herdr"][data-orch="t2qm"]').waitFor();
      const picked = om.getByRole("radiogroup", { name: "Live agents" }).getByRole("radio", { name: "Lead · agy #2" });
      if ((await picked.getAttribute("aria-checked")) !== "true") throw new Error("the rail's #2 is not the capsule's #2");
      await assertNoOverflow(om);
      await assertInkOnly(om, "two Leads");
      await om.mouse.move(700, 5);
      await om.screenshot({ path: join(out, "rail-two-orchs.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
      const underLead = () => omRail.locator('[data-folder="alpha"]').evaluate((el) => {
        const out = {}; let lead = null;
        for (const r of el.querySelectorAll(".srow[data-terminal], .srow[data-orch-row]")) if (r.dataset.orchRow) out[(lead = r.dataset.orchRow)] = []; else if (lead && ["t9", "t8", "t6", "t7"].includes(r.dataset.terminal)) out[lead].push(r.dataset.terminal + "+" + getComputedStyle(r).paddingLeft);
        return out;
      });
      const handoff = (to) => feed(["handoff", "WEB-UI", "--to", to], "", { FEED_FILE: fileOrch }, execOrch), owner = async (id) => Object.entries(await underLead()).find(([, rows]) => rows.some((r) => r.startsWith(id + "+")))?.[0];
      const settled = async (id, lead) => { for (let i = 0; i < 40 && (await owner(id)) !== lead; i++) await om.waitForTimeout(250); };
      const was = await underLead();
      same([await owner("t9"), await owner("t8"), was.t2qm], ["t1", "t1", []], "before the handoff");
      await handoff("t2qm");
      await settled("t9", "t2qm");
      const now = await underLead();
      same([now.t2qm, now.t1], [was.t1.filter((r) => /^t[98]\+/.test(r)), was.t1.filter((r) => /^t[67]\+/.test(r))], "the handed-off worker and its subtree sit under the new Lead, at the same indent, with no reload");
      await om.screenshot({ path: join(out, "rail-handoff.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
      await handoff("t1");
      await settled("t9", "t1");
      same(await underLead(), was, "handed back");
    } finally { setRole(fileOrch, "S-second", false); }
    await om.waitForTimeout(1600);
    await om.reload();
    await omRail.locator('[data-orch-row="t1"]').waitFor();
    same(await metas(), "t1=LEAD agy", "back to one Lead");
  });
  await om.context().close();
};

export const rename = async ({ leadDesk, step, baseOrch, assertNoOverflow, assertInkOnly, assertAllWhite, out, same, open, HC_ORCH, HC }) => {
  const { om, omRail, omSwitch, railRows, inbox, pressed, modeKept, until } = await leadDesk();
  await om.locator('[data-pending-card="BETA-ASK"]').waitFor();
  const fullInbox = await inbox();
  await omSwitch.click();
  await step("rename a Lead in place: nothing extra at rest, double-click or the hover pencil, Esc cancels, Enter names the rail row and its Chat capsule, a reload keeps it, empty goes back to LEAD agy", async () => {
    const row = omRail.locator('[data-orch-row="t1"]'), field = row.locator("input[data-rename]"), pencil = row.locator("[data-rename-orch]");
    const reads = () => row.locator(".srow-main").innerText().then((t) => t.replace(/\s+/g, " ").trim());
    const capsule = (name) => om.getByRole("radiogroup", { name: "Live agents" }).getByRole("radio", { name, exact: true });
    const names = async () => (await (await fetch(baseOrch + "/api/orch/list?repo=alpha")).json()).orchestrators.filter((o) => o.custom_name).map((o) => o.terminal + "=" + o.custom_name);
    const box = () => row.boundingBox().then((b) => [b.x, b.y, b.width, b.height].map(Math.round));
    const pencilSeen = () => pencil.evaluate((el) => [getComputedStyle(el).opacity, Math.round(el.getBoundingClientRect().width)].join());
    const paper = async (where) => { await assertNoOverflow(om); await assertInkOnly(om, where); await assertAllWhite(om, where); };
    const shot = (name) => om.screenshot({ path: join(out, name), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await om.mouse.move(700, 5);
    await om.waitForTimeout(220);
    same([await reads(), await pencilSeen()], ["LEAD agy", "0,0"], "at rest");
    const rest = await box();

    await row.locator(".srow-main").dblclick();
    await field.waitFor();
    same(await field.evaluate((el) => [el === document.activeElement, el.value, el.placeholder]), [true, "", "Default (agy)"], "the field");
    same(await box(), rest, "the row moved while it is edited");
    await om.keyboard.type("Nope");
    await om.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    same([await reads(), await names()], ["LEAD agy", []], "after Esc");

    // A refused save brings the field back with what was typed and the reason, and the row never keeps a name nobody stored.
    await om.route("**/api/orch/rename", (r) => r.fulfill({ contentType: "application/json", body: '{"ok":false,"error":"disk full"}' }));
    await row.locator(".srow-main").dblclick();
    await om.keyboard.type("Lost");
    await om.keyboard.press("Enter");
    await row.locator('input[aria-invalid="true"]').waitFor();
    same(await field.evaluate((el) => [el === document.activeElement, el.value, el.title]), [true, "Lost", "Not saved · disk full"], "a refused save");
    await om.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    await om.unroute("**/api/orch/rename");
    same(await reads(), "LEAD agy", "after a refused save");

    await row.hover();
    await om.waitForTimeout(220);
    same(await pencilSeen(), "1,24", "the pencil under a pointer");
    await pencil.click();
    await field.waitFor();
    await om.keyboard.type("Atlas");
    await om.waitForTimeout(350); // past the hairline's draw
    await paper("renaming");
    await shot("rail-orch-rename.png");
    await om.keyboard.press("Enter");
    await field.waitFor({ state: "detached" });
    same(await reads(), "LEAD Atlas", "named at once");
    await capsule("Lead Atlas").waitFor();
    await om.getByPlaceholder("Message Lead Atlas…").waitFor();
    await until(names, ["t1=Atlas"], "the server's name");
    await om.reload();
    await row.locator("[data-row-name]").waitFor();
    await capsule("Lead Atlas").waitFor();
    await om.mouse.move(700, 5);
    for (const w of [1080, 1280, 1440]) { await om.setViewportSize({ width: w, height: 900 }); await paper("named " + w); }
    same([await reads(), await box()], ["LEAD Atlas", rest], "after a reload");
    if (!(await row.locator(".srow-main").getAttribute("title")).startsWith("Lead Atlas · agy · t1")) throw new Error("a named Lead lost its engine or address tooltip");
    await shot("rail-orch-named.png");

    await row.locator(".srow-main").dblclick();
    await field.waitFor();
    same(await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), "Atlas", "the old name is selected");
    await om.keyboard.press("Backspace");
    await om.keyboard.press("Enter");
    await field.waitFor({ state: "detached" });
    same(await reads(), "LEAD agy", "cleared at once");
    await capsule("Lead · agy").waitFor();
    await until(names, [], "the server's cleared name");
  });
  await step("rename a Lead on a phone: the drawer's row in use carries the pencil, 16px so iOS never zooms; Esc leaves the drawer open, Enter saves", async () => {
    const p = await open({ url: baseOrch, viewport: { width: 390, height: 760 }, colorScheme: "light", isMobile: true, hasTouch: true });
    await p.getByLabel("Open workspaces").click();
    const dlg = p.locator('[role="dialog"]'), row = dlg.locator('[data-orch-row="t1"]'), field = row.locator("input[data-rename]"), pencil = row.locator("[data-rename-orch]");
    await row.waitFor();
    await p.waitForTimeout(350);
    const b = await pencil.boundingBox();
    if (!(b?.width >= 36 && b.height >= 38)) throw new Error("the pencil is too small to tap: " + JSON.stringify(b));
    await pencil.tap();
    await field.waitFor();
    same(await field.evaluate((el) => [el === document.activeElement, getComputedStyle(el).fontSize]), [true, "16px"], "the phone field");
    await p.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    if (!(await dlg.count())) throw new Error("Esc closed the drawer with the field");
    await pencil.tap();
    await p.keyboard.type("A name of exactly thirty-two ch!!");
    await assertNoOverflow(p);
    await assertInkOnly(p, "390 rename");
    await p.keyboard.press("Enter");
    await row.locator("[data-row-name]").waitFor();
    await assertNoOverflow(p);
    await assertAllWhite(p, "390 named");
    await p.waitForTimeout(300);
    await p.screenshot({ path: join(out, "phone-390-orch-named.png") });
    await pencil.tap();
    await p.keyboard.press("Backspace");
    await p.keyboard.press("Enter");
    await row.locator("[data-row-name]").waitFor({ state: "detached" });
    await p.context().close();
  });
  await step("Lead mode: with no live Lead a quiet empty state turns it off in one click; a phone drawer has the same switch", async () => {
    HC_ORCH.terminals = HC.terminals.filter((t) => t.address === "t4" || t.address === "t5");
    await om.waitForTimeout(1600); // past the server's hc cache
    await om.reload();
    const empty = omRail.locator("[data-no-orch]");
    await empty.getByText("No live Lead").waitFor();
    same((await railRows()).spaces, "*:-", "no Lead");
    same(await inbox(), fullInbox, "Inbox without a Lead");
    await assertNoOverflow(om);
    await assertInkOnly(om, "Lead mode empty");
    await om.screenshot({ path: join(out, "rail-orch-mode-empty.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await empty.getByRole("button", { name: "Show all workspaces" }).click();
    await omRail.locator('[data-space="beta"]').waitFor();
    await empty.waitFor({ state: "detached" });
    await pressed("false");
    same(await modeKept(), "off", "stored after the empty state");
    await om.context().close();
    HC_ORCH.terminals = HC.terminals;
    await new Promise((r) => setTimeout(r, 1600));
    for (const w of [390, 320]) {
      const p = await open({ url: baseOrch, viewport: { width: w, height: 760 }, colorScheme: "light", isMobile: true, hasTouch: true });
      await p.getByLabel("Open workspaces").click();
      const dlg = p.locator('[role="dialog"]'), sw = dlg.getByRole("button", { name: "Lead mode" });
      await dlg.locator('[data-terminal="t11"]').waitFor();
      const box = await sw.boundingBox();
      if (box.height < 40) throw new Error(w + "px switch is only " + box.height + "px tall");
      await sw.click();
      await dlg.locator('[data-space="beta"]').waitFor({ state: "detached" });
      if (await dlg.locator('[data-terminal="t11"]').count()) throw new Error(w + "px drawer kept a session");
      await dlg.locator('[data-terminal="t9"]').waitFor();
      await assertNoOverflow(p);
      await assertInkOnly(p, w + " drawer Lead mode");
      await assertAllWhite(p, w + " drawer Lead mode");
      await p.waitForTimeout(300);
      if (w === 320) await p.screenshot({ path: join(out, "phone-320-orch-mode.png") });
      await p.context().close();
    }
  });
};

export const peers = async ({ dir, worker, HC, exec, feed, receipt, serveEnv, chat, open, same, step, out, assertInkOnly, outlineApi }) => {
  const pdir = join(dir, "peers");
  mkdirSync(pdir);
  const fileP = join(pdir, "loomr.db"), ended = new Set(), asLead = (t) => ({ FEED_FILE: fileP, FEED_TERMINAL: t }), by = (t) => ({ FEED_FILE: fileP, ...worker(t) });
  const execP = async (cmd) => (cmd[0] === "hc" && cmd[1] === "ls" ? { code: 0, stdout: JSON.stringify({ terminals: [...HC.terminals, ...extra].filter((t) => !ended.has(t.address)) }), stderr: "" } : exec(cmd));
  const extra = [];
  const post = async (lead, thread, title) => {
    await feed(["post", "--repo", "alpha", "--thread", thread, "--title", title], "", asLead(lead), execP);
    await feed(["dispatch", thread, "--worker", "w-" + thread, "--terminal", "gone-" + thread, "--accept", "x"], "", asLead(lead), execP);
  };
  const deliver = (thread, head) => feed(["reply", thread, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", head, "--summary", "ok", "-"], "ok", by("gone-" + thread), execP);
  // t2's verified thread is older than the 20 newest that /api/state carries: only a page read for t2 can hold it.
  await post("t2", "P-OLD", "peerword topic, verified long ago");
  await deliver("P-OLD", "aaaa11112222");
  await post("t2qm", "Q-OLD", "peerword idle Lead, verified long ago");
  await deliver("Q-OLD", "aaaa11112222");
  receipt(fileP, "aaaa11112222");
  for (let i = 1; i <= 21; i++) { await post("t1", "M-OLD-" + i, "peerword main, verified " + i); await deliver("M-OLD-" + i, "bbbb11112222"); }
  receipt(fileP, "bbbb11112222");
  for (const [lead, id] of [["t1", "M"], ["t2", "P"]]) {
    await post(lead, id + "-ASK", "peerword question of " + lead);
    await feed(["reply", id + "-ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], "Which one?", by("gone-" + id + "-ASK"), execP);
    await post(lead, id + "-DONE", "peerword result of " + lead);
    await deliver(id + "-DONE", id === "M" ? "cccc11112222" : "dddd11112222");
  }
  setRole(fileP, "S-main", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
  setRole(fileP, "S-peer", true, { terminal: "t2", agent: "claude", repo: "alpha" });
  const srv = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileP }, exec: execP, chat }), url = "http://127.0.0.1:" + srv.port;
  const page = await open({ url, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const idsOf = (sel, key) => page.locator(sel).evaluateAll((els, k) => els.map((e) => e.dataset[k]).sort(), key);
  const until = async (read, want, what, ms = 5000) => { const end = Date.now() + ms; let got = await read(); while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) { await page.waitForTimeout(50); got = await read(); } same(got, want, what); };
  const chatCards = () => idsOf("[data-chat-card]", "chatCard"), inbox = () => idsOf("[data-pending-card]", "pendingCard"), rows = () => idsOf("[data-stream-card]", "streamCard");
  const stuck = async () => [await idsOf("[data-stuck-card]", "stuckCard"), await idsOf("[data-chat-stuck]", "chatStuck")], leadBadge = (t) => page.locator('[data-orch-row="' + t + '"] [data-alert]').innerText();
  const badge = () => page.locator('[role="tab"][data-tab="pending"] .seg-n').innerText().then((t) => t.trim());
  const verified = () => page.locator('[data-group-toggle="verified"] .n').innerText();
  const tab = (t) => page.locator('[role="tab"][data-tab="' + t + '"]').click();
  const view = async (t) => {
    await page.locator('[data-orch-row="' + t + '"] .srow-main').click();
    await page.locator('[data-chat-mode="herdr"][data-orch="' + t + '"]').waitFor();
  };
  const search = page.getByLabel("Search threads"), railCount = () => page.locator('[data-space-row="alpha"] [data-alert]').innerText();
  let whole = "";
  try {
    await step("Two Leads in alpha: the main Lead's Chat holds only its own card, and its panel the whole repo, though the other Lead is the busy one", async () => {
      await page.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
      await until(chatCards, ["M-ASK"], "cards in t1's Chat");
      await tab("pending");
      await until(inbox, ["M-ASK", "P-ASK"], "t1's Inbox");
      await until(stuck, [["t6"], ["t6"]], "t1's worker stuck in its terminal");
      same([await badge(), await leadBadge("t1"), await leadBadge("t2")], ["3", "! 2", "!"], "t1's Inbox count and both Leads' badges");
      await tab("deliverables");
      await until(rows, ["M-DONE", "P-DONE"], "t1's Threads");
      same(await verified(), "(23)", "t1's Verified count");
      whole = await railCount();
      await page.screenshot({ path: join(out, "peers-main.png") });
    });
    await step("Two Leads in alpha: the project Lead's Chat, Inbox, count, Threads, Verified and search hold only the threads it sent", async () => {
      await view("t2");
      await until(chatCards, ["P-ASK"], "cards in t2's Chat");
      await until(rows, ["P-DONE"], "t2's Threads");
      await until(verified, "(1)", "t2's Verified count");
      await page.locator('[data-group-toggle="verified"]').click();
      await until(rows, ["P-DONE", "P-OLD"], "t2's Threads with Verified open");
      await search.fill("peerword");
      await until(rows, ["P-ASK", "P-DONE", "P-OLD"], "t2's search");
      await search.fill("");
      await tab("pending");
      await until(inbox, ["P-ASK"], "t2's Inbox");
      same([await badge(), await stuck()], ["1", [[], []]], "t2's Inbox count, without the other Lead's stuck worker");
      same(await railCount(), whole, "the rail's count with t2 open");
      await page.screenshot({ path: join(out, "peers-project.png") });
      await view("t1");
      await until(inbox, ["M-ASK", "P-ASK"], "back on t1, the whole Inbox");
    });
    await step("A worker stuck in its terminal, desk and phone: its card in the Lead's Inbox and Chat names it and opens its Worker view in one click", async () => {
      const text = await page.locator('[data-stuck-card="t6"]').innerText();
      if (!text.includes("Blocked") || !text.includes("@t6 \u00b7 terminal blocked") || !text.includes("claude-web-perm")) throw new Error("the card reads " + text);
      await assertInkOnly(page, "stuck card");
      await page.screenshot({ path: join(out, "stuck-desk.png") });
      same(await page.locator("[data-chat-page]").innerText(), "1 / 2", "the Chat's pager counts the stuck worker");
      for (const sel of ['[data-stuck-card="t6"]', '[data-chat-stuck="t6"]']) {
        await page.locator(sel).click();
        await page.locator('section[data-worker="t6"]').waitFor();
        await page.getByLabel("Back to Chat").click();
      }
      const p = await open({ url, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "light", before: (x) => x.addInitScript(() => { for (const [k, v] of [["loomr.repo", "alpha"], ["loomr.chat.repo", "alpha"], ["loomr.orch.alpha", "t1"], ["loomr.tab", "pending"]]) localStorage.setItem(k, v); }) });
      try {
        await p.locator('[data-stuck-card="t6"]').waitFor();
        for (const width of [320, 390]) {
          await p.setViewportSize({ width, height: 844 });
          same(await p.locator('[data-stuck-card="t6"]').evaluate((el) => { const r = el.getBoundingClientRect(); return [el.scrollWidth <= el.clientWidth, r.left >= 0 && r.right <= innerWidth]; }), [true, true], width + "px: the stuck card fits");
        }
        await p.screenshot({ path: join(out, "stuck-phone.png") });
        await p.locator('[data-stuck-card="t6"]').tap();
        await p.locator('section[data-worker="t6"]').waitFor();
      } finally { await p.context().close(); }
    });
    await step("A worker stuck under the project Lead, desk and phone: its badge, its card and its row all open the Worker view, over an expanded Outline too, and the phone's Chat tab leads back to the Lead; a threaded session with no Lead is the main Lead's, in Lead mode too", async () => {
      const loose = "gone-S-WORK";
      await post("t11", "S-WORK", "sent by a session that is no Lead");
      extra.push({ address: "t21", name: "claude-rag-perm", agent: "claude-code", parent: "t2", cwd: "/Users/me/alpha", state: "live", status: "blocked", turn: 1 }, { address: loose, agent: "claude-code", cwd: "/Users/me/alpha", state: "live", status: "blocked", turn: 1 });
      const badges = async () => [await leadBadge("t1"), await leadBadge("t2")], shown = (p, id) => p.locator('section[data-worker="' + id + '"]').waitFor(), back = () => page.getByLabel("Back to Chat").click();
      const expandOutline = async () => { await tab("outline"); await page.locator("[data-outline-expand]").click(); await page.locator('[data-outline-mode="center"]').waitFor(); };
      const inboxOpen = async (what) => same([await page.locator('[data-outline-mode]').count(), await page.locator('[role="tab"][data-tab="pending"]').getAttribute("aria-selected")], [0, "true"], what + ": Outline modes, Inbox tab");
      const reload = async (set, orch) => { await page.evaluate((kv) => { for (const [k, v] of kv) localStorage.setItem(k, v); }, set); await page.reload(); await page.locator('[data-chat-mode="herdr"][data-orch="' + orch + '"]').waitFor({ state: "attached" }); };
      try {
        await until(stuck, [[loose, "t21", "t6"], [loose, "t6"]], "t1's stuck workers", 15_000);
        await until(badges, ["! 3", "! 2"], "both Leads' badges");
        await reload([["loomr.leadMode", "on"]], "t1");
        await until(badges, ["! 3", "! 2"], "both Leads' badges in Lead mode");
        await reload([["loomr.leadMode", "off"]], "t1");
        await view("t2");
        await until(stuck, [["t21"], ["t21"]], "t2's stuck worker");
        same([await badge(), await inbox()], ["2", ["P-ASK"]], "t2's Inbox");
        for (const sel of ['[data-stuck-card="t21"]', '[data-chat-stuck="t21"]']) { await page.locator(sel).click(); await shown(page, "t21"); await back(); }
        await expandOutline();
        await page.locator('[data-orch-row="t2"] [data-orch-alert]').click();
        await page.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
        await inboxOpen("after the badge");
        await expandOutline();
        await page.locator('.srow[data-terminal="t21"]').click();
        await shown(page, "t21");
        await inboxOpen("after the worker's row");
        await back();
        await reload([["loomr.tab", "outline"], ["loomr.outline.expand", "1"]], "t2");
        await page.locator('[data-outline-mode="center"]').waitFor();
        await page.locator('[data-stuck-card="t21"]').click();
        await shown(page, "t21");
        await inboxOpen("after the card");
        await back();
        const p = await open({ url, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "light", before: (x) => x.addInitScript(() => { for (const [k, v] of [["loomr.repo", "alpha"], ["loomr.chat.repo", "alpha"], ["loomr.orch.alpha", "t2"], ["loomr.tab", "pending"]]) localStorage.setItem(k, v); }) });
        try {
          const dock = (t) => p.locator('[data-dock] [data-tab="' + t + '"]').tap(), lead = () => p.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
          for (const by of [[], ["pending"]]) {
            await p.locator('[data-stuck-card="t21"]').tap();
            await shown(p, "t21");
            for (const t of by) await dock(t);
            await dock("chat");
            await lead();
            same(await p.locator("section[data-worker]").count(), 0, "Worker views left after Chat");
            await dock("pending");
          }
        } finally { await p.context().close(); }
      } finally { extra.length = 0; }
      await view("t1");
      await until(stuck, [["t6"], ["t6"]], "t1's stuck workers once those are gone", 15_000);
    });
    await step("Two Leads in alpha: All shows every thread whichever Lead's Chat is open, and a Chat still looking for its Lead shows no card", async () => {
      await view("t2");
      await until(inbox, ["P-ASK"], "t2's Inbox");
      await page.evaluate(() => localStorage.setItem("loomr.repo", ""));
      let release;
      const held = new Promise((r) => { release = r; }), list = /\/api\/orch\/list\?repo=/;
      await page.route(list, async (r) => { await held; await r.continue().catch(() => {}); });
      try {
        await page.reload();
        await page.getByText("Looking for a live lead…").waitFor();
        await until(inbox, ["M-ASK", "P-ASK"], "Inbox under All, no Lead known");
        await page.waitForTimeout(200);
        same(await chatCards(), [], "cards before the Lead is known");
      } finally { release(); await page.unroute(list); }
      await page.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
      await until(inbox, ["M-ASK", "P-ASK"], "Inbox under All");
      await until(chatCards, ["P-ASK"], "t2's Chat under All");
    });
    await step("Two Leads in alpha, desk and phone, from alpha and from beta: with the project Lead picked, an Outline chip of the main Lead's question opens the repo and that Lead", async () => {
      await post("t1", "tmxpeerask", "asked from the Outline");
      await feed(["reply", "tmxpeerask", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], "Which one?", by("gone-tmxpeerask"), execP);
      for (const repo of ["alpha", "beta"]) await outlineApi(page, "/api/outline/save", { repo, nodes: [{ id: "peer-" + repo, text: "See #tmxpeerask", depth: 0 }] });
      for (const phone of [false, true]) for (const from of ["alpha", "beta"]) {
        const at = (phone ? "phone" : "desk") + " from " + from + ": ";
        const p = await open({ url, ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }), colorScheme: "light",
          before: (x) => x.addInitScript((r) => { if (localStorage.getItem("loomr.orch.alpha")) return; for (const [key, v] of [["loomr.repo", r], ["loomr.chat.repo", r], ["loomr.orch.alpha", "t2"], ["loomr.tab", "pending"]]) localStorage.setItem(key, v); }, from) });
        const cards = () => p.locator("[data-pending-card]").evaluateAll((els) => els.map((e) => e.dataset.pendingCard).sort());
        try {
          await until(cards, from === "alpha" ? ["P-ASK"] : [], at + "the Inbox before the jump");
          await p.locator(phone ? "[data-outline-open]" : '[role="tab"][data-tab="outline"]').click();
          await p.locator('[data-thread-chip="tmxpeerask"]').click();
          if (!phone) {
            await p.locator('section[aria-label="Worker view"][data-worker="gone-tmxpeerask"]').waitFor();
            await p.getByLabel("Back to Chat").click();
            await p.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
            await p.locator('[role="tab"][data-tab="pending"]').click();
          }
          await until(cards, ["M-ASK", "P-ASK", "tmxpeerask"], at + "the Inbox after the jump");
          same(await p.evaluate(() => [localStorage.getItem("loomr.repo"), localStorage.getItem("loomr.orch.alpha")]), ["alpha", "t1"], at + "repo and Lead");
        } finally { await p.context().close(); }
      }
    });
    const twoLeads = async (fn) => {
      const p = await open({ url: "about:blank", restarts: true, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
      const pane = p.locator('section[aria-label="Lead chat"]'), asks = [];
      let answer = null;
      await p.route("**/api/orch/feed*", async (route) => {
        const req = route.request(), t = new URL(req.url()).searchParams.get("terminal"), ask = { t, tag: req.headers()["if-none-match"] ?? null };
        asks.push(ask);
        await (answer?.(ask, route) ?? route.continue()).catch(() => {});
      });
      const to = async (t) => {
        await p.locator('[data-orch-row="' + t + '"] .srow-main').click();
        await p.locator('[data-chat-mode="herdr"][data-orch="' + t + '"]').waitFor();
      };
      const asked = async (ok, what, ms = 7000) => { for (const end = Date.now() + ms; !ok(); await p.waitForTimeout(25)) if (Date.now() > end) throw new Error(what + ": " + JSON.stringify(asks)); };
      try {
        await p.goto(url);
        await p.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
        await pane.getByText("O-WEB 进展").waitFor();
        await fn({ p, pane, asks, to, asked, answer: (f) => { answer = f; } });
      } finally {
        await p.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
        await p.context().close();
      }
    };
    await step("Two Leads in alpha: back to a Lead already read shows its rows at once, never Reading Lead…, while its feed is still on the way; then it polls with its own etag", () => twoLeads(async ({ p, pane, asks, to, asked, answer }) => {
      await to("t2");
      await pane.getByText("t2 的独立会话").waitFor();
      await p.evaluate(() => {
        const el = document.querySelector('section[aria-label="Lead chat"]');
        window.smokeReading = 0;
        new MutationObserver(() => { if (el.innerText.includes("Reading Lead…")) window.smokeReading++; }).observe(el, { childList: true, subtree: true, characterData: true });
      });
      for (const [t, text] of [["t1", "O-WEB 进展"], ["t2", "t2 的独立会话"]]) {
        const gate = Promise.withResolvers(), n = asks.length, mine = () => asks.slice(n).filter((a) => a.t === t);
        answer(async (a, route) => { await gate.promise; await route.continue(); });
        await to(t);
        await asked(() => mine().length > 0, "no refresh of " + t);
        await p.waitForTimeout(200);
        same([await pane.getByText(text).count() > 0, await p.evaluate(() => window.smokeReading)], [true, 0], t + "'s rows, and Reading Lead… seen, before its feed answers");
        gate.resolve();
        await asked(() => mine().some((a) => a.tag), t + " never polled with an etag");
        same(await p.evaluate(() => window.smokeReading), 0, "Reading Lead… seen on " + t);
      }
    }));
    await step("Two Leads in alpha: a 304 that overtakes a Lead's slow first feed drops nothing: no etag is sent before rows land, and the slow answer still shows", () => twoLeads(async ({ p, pane, asks, to, asked, answer }) => {
      const slow = Promise.withResolvers(), rest = Promise.withResolvers(), mine = () => asks.filter((a) => a.t === "t2");
      answer(async (a, route) => {
        if (a.t !== "t2") return route.continue();
        const n = mine().length;
        if (n === 2) return route.fulfill({ status: 304 });
        await (n === 1 ? slow : rest).promise;
        await route.continue();
      });
      try {
        await to("t2");
        await pane.getByText("Reading Lead…").waitFor();
        await asked(() => mine().length >= 3, "t2 was not polled again");
        same(mine().map((a) => a.tag).filter(Boolean), [], "etags sent before t2's rows landed");
        slow.resolve();
        await pane.getByText("t2 的独立会话").waitFor({ timeout: 3000 });
        same(await pane.getByText("Reading Lead…").count(), 0, "Reading Lead… after the slow answer");
      } finally { slow.resolve(); rest.resolve(); }
    }));
    await step("Two Leads in alpha: a first feed that fails, then a 304, never leaves Reading Lead… behind: the reason stays until the next full read", () => twoLeads(async ({ p, pane, asks, to, asked, answer }) => {
      const rest = Promise.withResolvers(), mine = () => asks.filter((a) => a.t === "t2");
      answer(async (a, route) => {
        if (a.t !== "t2") return route.continue();
        const n = mine().length;
        if (n === 1) return route.abort();
        if (n === 2) return route.fulfill({ status: 304 });
        await rest.promise;
        await route.continue();
      });
      try {
        await to("t2");
        await pane.getByText("Herdr feed unavailable").waitFor();
        await asked(() => mine().length >= 3, "t2 was not polled again");
        same([await pane.getByText("Herdr feed unavailable").count(), await pane.getByText("Reading Lead…").count()], [1, 0], "the reason, and Reading Lead…, after the 304");
        same(mine().map((a) => a.tag).filter(Boolean), [], "etags sent before t2's rows landed");
        rest.resolve();
        await pane.getByText("t2 的独立会话").waitFor({ timeout: 3000 });
      } finally { rest.resolve(); }
    }));
    await step("A project Lead with only old Verified threads: Threads says it is loading, then why it could not, and never that there are none", async () => {
      setRole(fileP, "S-idle", true, { terminal: "t2qm", agent: "antigravity", repo: "alpha" });
      const reads = /\/api\/threads\?.*dispatcher=t2qm/;
      let release;
      const held = new Promise((r) => { release = r; });
      await page.route(reads, async (r) => { await held; await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, error: "ledger is busy" }) }).catch(() => {}); });
      try {
        await page.evaluate(() => { localStorage.setItem("loomr.repo", "alpha"); localStorage.setItem("loomr.orch.alpha", "t2qm"); });
        await page.reload();
        await page.locator('[data-chat-mode="herdr"][data-orch="t2qm"]').waitFor();
        await tab("deliverables");
        await page.getByText("Loading threads…").waitFor();
        same(await page.getByText("No threads yet").count(), 0, "empty notes while loading");
        release();
        await page.getByText("Could not read threads").waitFor();
        await page.getByText("ledger is busy").waitFor();
      } finally { release(); await page.unroute(reads); }
      await page.reload();
      await until(() => page.locator('[data-group-toggle="verified"] .n').allInnerTexts(), ["(1)"], "t2qm's Verified count");
      await tab("pending");
    });
    await step("Two Leads in alpha: once the project Lead ends, its open card moves to the main Lead's Chat", async () => {
      await view("t1");
      await until(chatCards, ["M-ASK", "tmxpeerask"], "cards in t1's Chat");
      ended.add("t2");
      await until(chatCards, ["M-ASK", "P-ASK", "tmxpeerask"], "cards in t1's Chat after t2 ended", 30_000);
    });
  } finally {
    await page.context().close();
    srv.stop(true);
  }
};
