import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { run } from "../../cli/feed.js";
import { machine, writeMeta, jobFiles, readMeta } from "../../cli/exec.js";
import { appendEvents, makeEvent, readEvents } from "../../cli/ledger.js";
import { execTerminal } from "../../core/view.js";
import { serve } from "../../cli/serve.js";

const workerTheme = async ({ refuse, step, assertAllWhite, painted, assertBrand, out }, page) => {
  await step("light-first: a dark system still opens Flockbook paper, the header toggle switches to dark", async () => {
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
    refuse(await isDark(), "opened .dark under a dark system");
    const [bg, sheet] = await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector("main")).backgroundColor]);
    refuse(bg !== "rgb(255, 255, 255)", () => "paper canvas is " + bg);
    refuse(sheet !== "rgb(255, 255, 255)", () => "the chat sheet is " + sheet);
    await assertAllWhite(page, "desktop chat + inbox");
    await page.getByLabel("Dark mode").click();
    refuse(!(await isDark()), "no .dark after the toggle");
    const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    refuse(Math.max(...dark.match(/\d+/g).map(Number)) > 40, () => "dark canvas is " + dark);
  });
  await page.mouse.move(0, 0);
  await painted(page); // the theme's colour transitions
  await step("the rail's brand turns white on dark, its back layer dark grey", () => assertBrand(page));
  await page.screenshot({ path: join(out, "desktop-dark-chat.png") });
};

const workerViews = async ({ refuse, step, assertNoOverflow, assertEngine, out, same, assertFootEngine, picksAre, pickThenConfirm }, page) => {
  const noTui = async (w) => {
    refuse(await w.locator("pre").count(), "a terminal <pre> in the worker view");
    refuse(await w.getByText("158 pass").count() || await w.getByText(/hc read/).count(), "hc read text in the worker view");
  };
  await step("left-column worker opens a pure GUI WorkerView: goal, typed timeline, composer, no hc read", async () => {
    await page.locator('[data-terminal="t9"]').click();
    const w = page.locator('section[data-worker="t9"]');
    await w.locator("[data-goal]").getByText("React + Vite 重做工作台").waitFor();
    await w.locator("[data-goal]").getByText("单文件产物内联进").waitFor();
    await w.locator('[data-kind="dispatch"]').getByText("claude-web-ui").waitFor();
    await w.locator('[data-kind="progress"]').getByText("正在调暗色边框").waitFor();
    await w.locator('[data-kind="decision"]').getByText("Lead decision").waitFor();
    await w.locator('[data-kind="evidence"]').getByText("桌面暗色截图").waitFor();
    await w.locator('[data-kind="evidence"]').getByRole("button", { name: "Copy link" }).waitFor();
    await w.getByLabel("Message claude-web-ui").waitFor();
    refuse(await page.getByLabel("Ask Lead").count(), "chat still in the middle column");
    await page.waitForTimeout(500);
    await noTui(w);
    refuse(await page.getByRole("dialog").count(), "terminal drawer open by default");
    await assertNoOverflow(page);
  });
  await step("model · effort sits quietly on the worker's goal line and its dispatch, whole in the tooltip", async () => {
    const w = page.locator('section[data-worker="t9"]');
    for (const at of ["[data-goal]", '[data-kind="dispatch"]']) await assertEngine(w.locator(at + " [data-engine]"), "opus · max");
  });
  await step("the worker composer talks to t9 as typed, logged on its thread and shown as a human bubble", async () => {
    const w = page.locator('section[data-worker="t9"]');
    await w.getByLabel("Message claude-web-ui").fill("边框改完先截一张暗色图");
    await page.keyboard.press("Enter");
    await page.getByText("Delivered → t9 · logged on WEB-UI").waitFor();
    await w.locator('[data-kind="progress"]').filter({ hasText: "You" }).getByText("边框改完先截一张暗色图").waitFor();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, "desktop-dark-worker-gui.png") });
  });
  await step("Terminal opens the TerminalSheet drawer only on click, Escape closes it", async () => {
    const w = page.locator('section[data-worker="t9"]');
    await w.getByRole("button", { name: "Terminal", exact: true }).click();
    await page.getByRole("dialog").getByText("158 pass").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await noTui(w);
    await page.locator("[data-orchestrator]").click();
    await page.getByLabel("Ask Lead").waitFor();
    await page.getByText("收到：截图前最后确认一下？").waitFor();
  });
  await step("the line under the composer names the Lead's model · effort quietly, whole in the tooltip, and the Chat bar does not; a session that names none shows nothing", async () => {
    const pane = page.locator('section[aria-label="Lead chat"]'), bar = pane.locator("[data-chat-bar]"), engine = pane.locator("[data-composer-foot] [data-engine]");
    await assertEngine(engine, "gemini-pro-orchestrator-neon · high");
    same(await bar.locator("[data-engine]").count(), 0, "engine labels in the Chat bar");
    await assertFootEngine(page, "1440px");
    await page.screenshot({ path: join(out, "desktop-engine-chat.png") });
    await bar.locator('[data-orch-pick="t2"]').click();
    await bar.locator('[data-orch-pick="t2"][aria-checked="true"]').waitFor();
    same(await pane.locator("[data-engine]").count(), 0, "engine labels for t2, which names no model");
    await bar.locator('[data-orch-pick="t1"]').click();
    await engine.waitFor();
    await page.getByText("收到：截图前最后确认一下？").waitFor();
    await assertNoOverflow(page);
  });
  await step("desktop terminal badge focuses the BLOCKED worker: an open question answered in two steps (pick, Confirm), no drawer", async () => {
    await page.getByTitle("Peek terminal").first().click();
    const w = page.locator('section[data-worker="t7"]');
    const ask = w.locator('[data-kind="blocked"]');
    await ask.getByText("构建产物要不要入库？").waitFor();
    const rec = ask.getByRole("radio", { name: /提交 web\/dist\/index.html/ });
    await rec.getByText("Recommended").waitFor();
    refuse(await rec.isDisabled(), "open option disabled");
    await picksAre(ask, null, "a worker's open question");
    const posted = [];
    await page.route("**/api/reply", (route) => { posted.push(route.request().postDataJSON().text); return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":false,"step":"send","error":"held by the test"}' }); });
    await rec.click();
    await picksAre(ask, "提交 web/dist/index.html", "after a pick in the worker view");
    await page.waitForTimeout(300);
    refuse(posted.length, () => "a pick alone sent " + posted.join("|"));
    await pickThenConfirm(ask, /install.sh 现场构建/);
    await page.getByText(/Failed send → /).waitFor();
    refuse(posted.join("|") !== "install.sh 现场构建", () => "Confirm sent " + posted.join("|"));
    await picksAre(ask, null, "after Confirm in the worker view");
    await page.unroute("**/api/reply");
    refuse(await page.getByRole("dialog").count(), "sheet opened on desktop");
    await noTui(w);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, "desktop-dark-worker-blocked.png") });
    await page.getByLabel("Back to Chat").click();
    await page.getByLabel("Ask Lead").waitFor();
  });
  await step("an unbound hc process shows a status card and its composer sends to the terminal", async () => {
    await page.locator('[data-terminal="t8"]').click();
    const w = page.locator('section[data-worker="t8"]');
    await w.locator("[data-process]").getByText("not bound to a Loomr thread").waitFor();
    await w.locator("[data-process]").getByText("/Users/me/alpha-web-ui/web").waitFor();
    await noTui(w);
    await w.getByLabel("Message vite-dev").fill("r");
    await page.keyboard.press("Enter");
    await page.getByText(/Delivered → t8/).waitFor();
    await page.getByLabel("Back to Chat").click();
    await page.getByLabel("Ask Lead").waitFor();
  });
};

const railShells = async ({ refuse, step }, page) => {
  await step("Show shell reveals the zsh among the sessions; a workspace opens beside the others and scopes the Chat, All keeps the tree", async () => {
    await page.getByRole("button", { name: /Show shell/ }).click();
    await page.locator('[data-terminal="t5"]').waitFor();
    refuse((await page.locator('[data-terminal="t5"]').innerText()).replace(/\s+/g, " ").trim() !== "Shell zsh", "shell row should read Shell zsh");
    await page.locator('[data-space="beta"]').click(); // open already: one click on its name scopes to it
    const pane = page.locator('section[aria-label="Lead chat"]');
    await page.locator('[data-folder="beta"] [data-terminal="t4"][data-role="Session"][aria-current="true"]').waitFor();
    await page.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
    refuse(await page.locator('[data-folder="beta"] [data-orch-row]').count(), "beta's lone plain session is tagged Lead in the rail");
    refuse((await pane.locator("[data-chat-kind]").innerText()).trim() !== "Session", "beta's header should read Session");
    refuse((await pane.getByRole("radio").allInnerTexts()).join("|").trim() !== "beta-docs", "t4's capsule should read its name");
    refuse(/Lead/.test(await pane.innerText()), "Lead printed over a plain session's chat");
    await page.locator('[data-terminal="t9"]').waitFor();
    await page.locator('[data-space-fold="beta"]').click();
    await page.locator('[data-folder="beta"]').waitFor({ state: "detached" });
    await page.locator('[data-terminal="t2"]').click();
    await page.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
    await page.locator('[data-terminal="t1"]').click();
    await page.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await page.locator('[data-space="*"]').click();
    await page.locator('[data-terminal="t9"]').waitFor();
    await page.getByRole("button", { name: /Show shell/ }).click();
    await page.locator('[data-terminal="t5"]').waitFor({ state: "detached" });
    await page.getByText("O-WEB 进展").waitFor();
  });
};

const railDirectory = async ({ refuse, step, greyIs, out }, tree, rail, spaceLook) => {
  await step("rail: first page under All Workspaces has every live workspace open; nothing ever hangs below All", async () => {
    await rail.locator('[data-folder="alpha"] [data-orchestrator][data-orch-terminal="t1"]').waitFor();
    const at = () => rail.evaluate((el) => ({
      rows: [...el.querySelectorAll("[data-space]")].map((b) => b.dataset.space + ":" + (b.closest(".srow").querySelector("[data-space-fold]")?.getAttribute("aria-expanded") ?? "-")).join(" "),
      stray: [...el.querySelectorAll("[data-terminal], [data-orchestrator], [data-fold]")].filter((b) => !b.closest("[data-folder]")).length,
      below: el.querySelector('[data-space="*"]').nextElementSibling.textContent.trim(),
    }));
    let m = await at();
    refuse(m.rows !== "*:- alpha:true beta:true" || m.stray || !m.below.startsWith("Workspaces"), () => "first page " + JSON.stringify(m));
    await greyIs(tree, "*", "first page");
    for (const r of ["alpha", "beta"]) { const k = await spaceLook(r); refuse(k.scope || k.weight > 450 || k.tick, () => r + " is open, not the scope, yet reads as it: " + JSON.stringify(k)); }
    await tree.screenshot({ path: join(out, "rail-all-light.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await rail.locator('[data-space="*"]').click();
    m = await at();
    refuse(m.stray || !m.below.startsWith("Workspaces"), () => "All was unfolded by a click " + JSON.stringify(m));
  });
  await step("rail: a single grey row follows what is on screen (Lead, worker, session, a session in the Chat, All), never the open workspace; the scope follows the pick out of All", async () => {
    // The scope as stored and as the right column reads it: Threads counts every workspace's threads under All, fewer under alpha.
    const listed = () => tree.locator('[role="tabpanel"][data-panel="deliverables"] [data-deliverable-group] .grp .n').allInnerTexts().then((ns) => ns.reduce((n, t) => n + Number(t.replace(/\D/g, "")), 0));
    let every = 0;
    const scopeIs = async (want, when) => {
      const got = await tree.evaluate(() => localStorage.getItem("loomr.repo"));
      refuse((got ?? "") !== want, () => when + ": scope is " + got + ", want " + want);
      const ok = (n) => (want ? n > 0 && n < every : n === every), end = Date.now() + 3000;
      let n = await listed();
      while (!ok(n) && Date.now() < end) { await tree.waitForTimeout(40); n = await listed(); }
      refuse(!ok(n), () => when + ": the right column lists " + n + " threads, All lists " + every);
    };
    await tree.getByRole("tab", { name: /Threads/ }).click();
    await tree.locator('[data-deliverable-group]').first().waitFor();
    every = await listed();
    await scopeIs("", "first page");
    await rail.locator("[data-orchestrator]").click();
    await greyIs(tree, "t1", "Lead picked");
    await scopeIs("alpha", "a Lead picked under All Workspaces");
    await rail.locator('[data-space="*"]').click();
    await greyIs(tree, "*", "All after the Lead");
    await scopeIs("", "All after the Lead");
    await rail.locator('[data-terminal="t9"]').click();
    await tree.locator('section[data-worker="t9"]').waitFor();
    await greyIs(tree, "t9", "worker");
    await scopeIs("alpha", "a worker picked under All Workspaces");
    await rail.locator('[data-terminal="t11"]').click();
    await tree.locator('section[data-worker="t11"]').waitFor();
    await greyIs(tree, "t11", "session");
    await rail.locator('[data-terminal="t2"]').click();
    await tree.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
    await greyIs(tree, "t2", "a plain session in the Chat");
    await scopeIs("alpha", "agents picked under All Workspaces");
    await rail.locator('[data-space="*"]').click();
    await greyIs(tree, "*", "All");
    await scopeIs("", "All picked");
    await tree.getByRole("tab", { name: /Inbox/ }).click();
    await rail.locator('[data-terminal="t1"]').click();
    await tree.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await greyIs(tree, "t1", "back on t1");
  });
  await step("rail: Leads and plain sessions sit right under their workspace, no Sessions header; a session's dot lines up with the Lead's", async () => {
    const m = await rail.evaluate((el) => {
      const folder = el.querySelector('[data-folder="alpha"]'), x = (s) => Math.round(folder.querySelector(s + " .dot").getBoundingClientRect().left);
      return { tops: [...folder.children].map((c) => c.querySelector("[data-orch-row]")?.dataset.orchRow ?? c.dataset.terminal ?? c.outerHTML.slice(0, 80)).join(" "),
        headers: el.querySelectorAll("[data-sessions]").length, says: /Sessions \(/.test(el.innerText), dots: [x('[data-orch-row="t1"]'), ...["t2", "t2qm", "t11"].map((t) => x(`[data-terminal="${t}"]`))] };
    });
    refuse(m.headers || m.says || m.tops.split(" ")[0] !== "t1" || m.tops.split(" ").sort().join(" ") !== "t1 t11 t2 t2qm" || new Set(m.dots).size !== 1, () => JSON.stringify(m));
  });
  await step("rail: one fold chevron, the same outline icon at the left of workspace and Lead rows, turned 90° while open; a Lead's count ends its row bare", async () => {
    const look = () => rail.evaluate((el) => [...el.querySelectorAll("[data-space-fold], [data-fold]")].map((b) => {
      const row = b.closest(".srow"), svg = b.querySelector("svg"), cs = getComputedStyle(svg), r = svg.getBoundingClientRect(), text = row.querySelector(".srow-name, .srow-main").getBoundingClientRect();
      return { id: b.dataset.spaceFold ?? b.dataset.fold, first: row.firstElementChild === b, left: r.right <= text.left, icon: svg.innerHTML, fill: cs.fill, size: cs.width, ink: cs.color, open: b.getAttribute("aria-expanded") === "true", turned: svg.classList.contains("open"), text: b.textContent };
    }));
    const all = await look(), kinds = new Set(all.map((k) => [k.icon, k.fill, k.size, k.ink].join("|")));
    refuse(all.map((k) => k.id).join(" ") !== "alpha orch:t1 beta" || kinds.size !== 1 || all.some((k) => !k.first || !k.left || k.fill !== "none" || k.open !== k.turned || k.text), () => JSON.stringify(all));
    const end = await rail.locator('[data-count="orch:t1"]').evaluate((e) => ({ text: e.textContent, icons: e.querySelectorAll("svg").length, last: e.parentElement.lastElementChild === e, right: Math.round(e.closest(".srow").getBoundingClientRect().right - e.lastElementChild.getBoundingClientRect().right) }));
    refuse(JSON.stringify(end) !== JSON.stringify({ text: "4", icons: 0, last: true, right: 12 }), () => "the count: " + JSON.stringify(end));
    refuse(/[▸▾▴▶▼]/.test(await rail.innerText()), "a solid triangle in the rail");
  });
};

const railFolds = async ({ reads, refuse, step, same, out, greyIs, assertInkOnly, assertNoOverflow }, tree, rail, spaceLook) => {
  const gone = (s) => rail.locator(s).waitFor({ state: "detached" });
  await step("rail: Lead folds its 4 workers alone; open or folded, its own row carries the red ! count of everything blocked under it, a blocked thread with no terminal included", async () => {
    const fold = rail.locator('[data-fold="orch:t1"]'), count = rail.locator('[data-count="orch:t1"]'), alarm = rail.locator('[data-orch-row="t1"] [data-orch-alert] [data-alert]');
    const says = async (when) => same([await alarm.innerText(), await alarm.getAttribute("title")], ["! 3", "3 blocked under this Lead"], "the Lead's badge " + when);
    reads((await count.innerText()).trim(), "4", "count reads ");
    await rail.locator('[data-terminal="t6"] [data-alert]').waitFor();
    await says("over its open workers");
    await tree.screenshot({ path: join(out, "rail-open-alert.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await fold.click();
    for (const t of ["t9", "t8", "t6", "t7"]) await gone(`[data-terminal="${t}"]`);
    await says("folded");
    const red = await alarm.evaluate((e) => getComputedStyle(e).backgroundColor), want = await tree.evaluate(() => { const d = document.body.appendChild(document.createElement("i")); d.style.color = "var(--red)"; const c = getComputedStyle(d).color; d.remove(); return c; });
    refuse(red !== want, () => "alarm is " + red + ", want " + want);
    refuse((await fold.getAttribute("aria-expanded")) !== "false", "aria-expanded");
    await tree.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await rail.locator('[data-terminal="t2"]').waitFor();
    await rail.locator('[data-terminal="t11"]').waitFor();
    await greyIs(tree, "t1", "folded Lead");
    await assertInkOnly(tree, "rail folded");
    await assertNoOverflow(tree);
    await tree.screenshot({ path: join(out, "rail-folded-light.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await tree.locator('[data-pending-card="WEB-DIST"]').getByTitle("Peek terminal").click(); // focusing a hidden worker opens the way to it
    await rail.locator('[data-terminal="t7"]').waitFor();
    await greyIs(tree, "t7", "revealed worker");
    await says("unfolded again");
  });
  await step("rail: a workspace's chevron only folds (scope and view stay); its name scopes in one click, unfolds a folded one, never folds; only the scope reads bold with a tick", async () => {
    const scopeIs = async (want, when) => { const got = await tree.evaluate(() => localStorage.getItem("loomr.repo")); refuse((got ?? "") !== want, () => when + ": scope is " + got + ", want " + want); };
    const chevron = (r) => rail.locator(`[data-space-fold="${r}"]`), name = (r) => rail.locator(`[data-space="${r}"]`);
    const onlyScope = async (want, other) => {
      await tree.waitForTimeout(220);
      const on = await spaceLook(want), off = await spaceLook(other);
      refuse(!on.scope || on.weight < 600 || !on.tick, () => want + " is the scope but does not stand out: " + JSON.stringify(on));
      refuse(off.scope || off.weight > 450 || off.tick || off.ink === on.ink, () => other + " is open, not the scope, yet reads like it: " + JSON.stringify([off, on]));
    };
    await chevron("alpha").click();
    await gone('[data-folder="alpha"]');
    refuse((await chevron("alpha").getAttribute("aria-expanded")) !== "false", "a folded chevron should say aria-expanded=false");
    await tree.locator('section[data-worker="t7"]').waitFor();
    await scopeIs("alpha", "folding alpha");
    await greyIs(tree, null, "the viewed worker is folded away");
    await chevron("alpha").click();
    await rail.locator('[data-folder="alpha"]').waitFor();
    await tree.locator('section[data-worker="t7"]').waitFor();
    await scopeIs("alpha", "unfolding alpha");
    await rail.locator('[data-space="*"]').click();
    await scopeIs("", "All Workspaces");
    await chevron("alpha").click();
    await gone('[data-folder="alpha"]');
    await name("alpha").click();
    await rail.locator('[data-folder="alpha"]').waitFor();
    await scopeIs("alpha", "the name of a folded workspace");
    await greyIs(tree, "t1", "alpha scoped");
    await onlyScope("alpha", "beta");
    await tree.screenshot({ path: join(out, "rail-scope-light.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
    await name("alpha").click();
    await rail.locator('[data-folder="alpha"]').waitFor();
    await scopeIs("alpha", "a second click on the name");
    await chevron("beta").click();
    await gone('[data-folder="beta"]');
    await scopeIs("alpha", "folding beta");
    await chevron("beta").click();
    await rail.locator('[data-folder="beta"] [data-terminal="t4"]').waitFor();
    await scopeIs("alpha", "unfolding beta");
    await name("beta").click(); // open already: one click scopes
    await rail.locator('[data-folder="beta"] [data-terminal="t4"]').waitFor();
    await rail.locator('[data-folder="alpha"] [data-terminal="t9"]').waitFor();
    await scopeIs("beta", "the name of an open workspace");
    await greyIs(tree, "t4", "beta scoped beside alpha");
    await onlyScope("beta", "alpha");
    refuse(!(await rail.locator('[data-terminal="t9"] [data-row-label]').innerText()).startsWith("React + Vite"), "alpha's titles were lost under beta's scope");
    await rail.locator('[data-terminal="t9"]').click();
    await tree.locator('section[data-worker="t9"] [data-goal]').waitFor();
    await greyIs(tree, "t9", "a worker of the other workspace");
    refuse((await tree.evaluate(() => localStorage.getItem("loomr.repo"))) !== "alpha", "the scope did not follow the worker");
  });
};

const railCollapse = async ({ refuse, reads, step, assertNoOverflow, assertInkOnly, assertAllWhite, out }, tree, rail) => {
  await step("Chat bar, desktop: the project picker shows only while the rail is folded and still switches projects; capsules and status stay either way", async () => {
    const pane = tree.locator('section[aria-label="Lead chat"]'), bar = pane.locator("[data-chat-bar]"), picker = pane.getByLabel("Project", { exact: true });
    const kept = async (when) => {
      await bar.getByRole("radiogroup", { name: "Live agents" }).waitFor();
      refuse(!(await bar.locator("[data-chat-status]").isVisible()), () => when + ": the status left the bar");
      await assertNoOverflow(tree); await assertInkOnly(tree, when); await assertAllWhite(tree, when);
    };
    await rail.locator("[data-orchestrator], [data-terminal='t1']").first().click();
    await tree.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    refuse(await picker.count(), "a project picker beside the open rail");
    await kept("rail open");
    await tree.getByLabel("Collapse sidebar").click();
    await picker.waitFor();
    reads(await picker.inputValue(), "alpha", "the picker reads ");
    await kept("rail folded");
    await picker.selectOption("beta");
    await tree.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
    await picker.selectOption("alpha");
    await tree.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await tree.screenshot({ path: join(out, "desktop-chat-bar-folded.png") });
    await tree.getByLabel("Expand sidebar").click();
    await tree.locator('[data-cols="3"]').waitFor();
    refuse(await picker.count(), "the picker stayed after the rail opened");
  });
  await step("rail: the folded left column survives a reload, and so does the unfolded one", async () => {
    await tree.getByLabel("Collapse sidebar").click();
    await tree.locator('[data-cols="2"]').waitFor();
    await tree.reload();
    await tree.getByLabel("Expand sidebar").waitFor();
    refuse((await tree.locator("[data-cols]").getAttribute("data-cols")) !== "2", "the fold was lost on reload");
    await tree.getByLabel("Expand sidebar").click();
    await tree.locator('[data-cols="3"]').waitFor();
    await tree.setViewportSize({ width: 1040, height: 800 }); // folded by default at this width: the choice wins
    await tree.reload();
    await tree.locator('[data-cols="3"]').waitFor();
    await rail.locator('[data-folder="alpha"] [data-orchestrator]').waitFor();
    for (const w of [1040, 1080, 1280, 1440]) { await tree.setViewportSize({ width: w, height: 800 }); await assertNoOverflow(tree); }
    await assertInkOnly(tree, "rail after reload");
    await tree.context().close();
  });
};

const workspaceSwitch = async ({ refuse, step, open, RAIL, same }) => {
  await step("workspace switch caches createOrch per repo without flashing, isolates feed etags per terminal, and shows Connecting to Lead… while loading an unvisited repo", async () => {
    const defer = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
    const sw = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    const pane = sw.locator('section[aria-label="Lead chat"]'), ta = pane.locator("textarea[data-composer]");
    const swRail = sw.locator(RAIL);
    let listBetaGate = null, listAlphaGate = null, feedAlphaGate = null, listAlphaHits = 0, feedAlphaHits = 0;
    const feedTags = new Map(), feedReqs = [];
    const releaseGates = () => { listBetaGate?.resolve(); listBetaGate = null; listAlphaGate?.resolve(); listAlphaGate = null; feedAlphaGate?.resolve(); feedAlphaGate = null; };
    try {
      await sw.route("**/api/state", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ threads: [], repos: [], verified_total: 0, now: new Date().toISOString(), chat_repo: "" }) }));
      await sw.route("**/api/terminals", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ terminals: [], live: {} }) }));
      await sw.route("**/api/orch/list*", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, orchestrators: [], workspaces: [] }) }));
      await sw.reload();
      await ta.waitFor();
      await sw.waitForTimeout(100);
      same([await ta.isDisabled(), await ta.getAttribute("placeholder")], [true, "Pick a project first"], "composer with no project picked");
      await sw.unroute("**/api/state");
      await sw.unroute("**/api/terminals");
      await sw.unroute("**/api/orch/list*");

      const holdList = async (route) => {
        const repo = new URL(route.request().url()).searchParams.get("repo");
        if (repo === "beta" && listBetaGate) await listBetaGate.promise;
        if (repo === "alpha" && listAlphaGate) { listAlphaHits++; await listAlphaGate.promise; }
        await route.continue();
      };
      const answerFeed = async (route) => {
        const req = route.request(), t = new URL(req.url()).searchParams.get("terminal");
        const inm = req.headers()["if-none-match"] ?? null;
        feedReqs.push({ t, inm });
        if (t === "t1" && feedAlphaGate) { feedAlphaHits++; await feedAlphaGate.promise; }
        if (t === "t4") {
          if (inm === '"etag-t4"') return route.fulfill({ status: 304, headers: { etag: '"etag-t4"' } });
          feedTags.set("t4", '"etag-t4"');
          return route.fulfill({ status: 200, contentType: "application/json", headers: { etag: '"etag-t4"' }, body: JSON.stringify({ ok: true, rows: [{ id: "b1", k: "assistant", text: "beta cached row", ts: 1 }], status: "idle" }) });
        }
        const res = await route.fetch();
        if (res.status() === 200) {
          const tag = res.headers()["etag"];
          if (t && tag) feedTags.set(t, tag);
        }
        await route.fulfill({ response: res });
      };
      await sw.route("**/api/orch/list*", holdList);
      await sw.route("**/api/orch/feed*", answerFeed);

      await sw.reload();
      await sw.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
      await pane.getByText("O-WEB 进展").waitFor();
      const t1Tag = feedTags.get("t1");
      refuse(!t1Tag, "missing etag for t1");

      listBetaGate = defer();
      await swRail.locator('[data-space="beta"]').click();
      await sw.locator('[data-chat-mode="loading"]').waitFor();
      refuse(!(await pane.innerText()).includes("Looking for a live lead…"), "unvisited beta should show Looking for a live lead…");
      same([await ta.isDisabled(), await ta.getAttribute("placeholder")], [true, "Connecting to Lead…"], "composer while loading an unvisited repo");
      listBetaGate.resolve(); listBetaGate = null;

      await sw.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
      await pane.getByText("beta cached row").waitFor();
      const betaEnd = Date.now() + 5000;
      while (!feedReqs.some((r) => r.t === "t4" && r.inm !== null) && Date.now() < betaEnd) await sw.waitForTimeout(50);
      const t4Reqs = feedReqs.filter((r) => r.t === "t4");
      refuse(!t4Reqs.some((r) => r.inm === '"etag-t4"'), () => "t4 never polled with its own etag: " + JSON.stringify(t4Reqs));
      refuse(t4Reqs.some((r) => r.inm === t1Tag), () => "t4 received t1's etag: " + JSON.stringify(t4Reqs));

      const watchFlash = () => sw.evaluate(() => {
        window.__chatFlashes = [];
        const el = document.querySelector('section[aria-label="Lead chat"]');
        const bad = ["Looking for a live lead…", "Reading Lead…", "Reading Session…"];
        const check = () => {
          const text = el.innerText;
          for (const b of bad) if (text.includes(b)) window.__chatFlashes.push("text:" + b);
          const ph = el.querySelector("textarea[data-composer]")?.getAttribute("placeholder") ?? "";
          if (ph === "Pick a project first" || ph === "Connecting to Lead…") window.__chatFlashes.push("ph:" + ph);
        };
        window.__chatObs?.disconnect();
        window.__chatObs = new MutationObserver(check);
        window.__chatObs.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["placeholder", "data-chat-mode"] });
        check();
      });
      const stopWatch = () => sw.evaluate(() => { window.__chatObs?.disconnect(); return [...new Set(window.__chatFlashes ?? [])]; });

      const preBack = feedReqs.length;
      listAlphaHits = 0; feedAlphaHits = 0;
      listAlphaGate = defer(); feedAlphaGate = defer();
      await watchFlash();
      await swRail.locator('[data-space="alpha"]').click();
      await sw.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
      await pane.getByText("O-WEB 进展").waitFor();
      const gateEnd = Date.now() + 3000;
      while ((listAlphaHits < 1 || feedAlphaHits < 1) && Date.now() < gateEnd) await sw.waitForTimeout(25);
      same([listAlphaHits >= 1, feedAlphaHits >= 1], [true, true], "background refresh fired on cached switch to alpha");
      same([await ta.isDisabled(), await ta.getAttribute("placeholder")], [false, "Message Lead · agy…"], "composer stays ready on cached switch to alpha");
      same(await stopWatch(), [], "flashes during cached switch back to alpha");
      listAlphaGate.resolve(); listAlphaGate = null; feedAlphaGate.resolve(); feedAlphaGate = null;

      const alphaEnd = Date.now() + 5000;
      while (!feedReqs.slice(preBack).some((r) => r.t === "t1" && r.inm !== null) && Date.now() < alphaEnd) await sw.waitForTimeout(50);
      const t1Back = feedReqs.slice(preBack).filter((r) => r.t === "t1");
      refuse(!t1Back.some((r) => r.inm === null), () => "t1 did not run a fresh background refresh after switch back: " + JSON.stringify(t1Back));
      refuse(!t1Back.some((r) => r.inm === t1Tag), () => "t1 did not poll with its own etag after switch back: " + JSON.stringify(t1Back));
      refuse(t1Back.some((r) => r.inm === '"etag-t4"'), () => "t1 received t4's etag: " + JSON.stringify(t1Back));

      listBetaGate = defer();
      await watchFlash();
      await swRail.locator('[data-space="beta"]').click();
      await sw.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
      await pane.getByText("beta cached row").waitFor();
      same(await stopWatch(), [], "flashes during cached switch back to beta");
      listBetaGate.resolve(); listBetaGate = null;
    } finally {
      releaseGates();
      await sw.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
      await sw.context().close();
    }
  });
};

export const worker = async (kit) => {
  const { asked, open, RAIL } = kit;
  asked();
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await workerTheme(kit, page);

  await workerViews(kit, page);
  await railShells(kit, page);
  // The left rail as a Workspace directory, on its own fresh page (nothing remembered, scope All Workspaces).
  const tree = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const rail = tree.locator(RAIL);
  // How a workspace row reads: its name's weight and ink, and the tick of the active scope.
  const spaceLook = (r) => rail.locator(`[data-space="${r}"]`).evaluate((e) => { const cs = getComputedStyle(e.firstElementChild), tick = getComputedStyle(e.closest(".srow"), "::before"); return { scope: e.dataset.scope === "true", weight: Number(cs.fontWeight), ink: cs.color, tick: tick.content !== "none" && parseFloat(tick.width) > 0 }; });
  await railDirectory(kit, tree, rail, spaceLook);
  await railFolds(kit, tree, rail, spaceLook);
  await railCollapse(kit, tree, rail);
  await workspaceSwitch(kit);
};

// WorkerView's live conversation, on a desk and a 375px phone: every row in order (bg ones too), an empty log, a failing read,
// a switch while the old worker's answer is still on its way, and no reads for a hidden page or a dead terminal.
export const talk = async ({ open, baseOrch, RAIL, step, same, assertNoOverflow, assertInkOnly, out, fault, HC_ORCH, HC, valueOf }) => {
  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 } }], ["phone 375px", { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }]]) {
    const wide = name === "desktop", p = await open({ url: baseOrch, colorScheme: "light", ...opts }), rail = p.locator(RAIL);
    const view = (t) => p.locator('section[data-worker="' + t + '"]'), talk = (t) => view(t).locator("[data-conversation]");
    const pick = async (t) => { if (!wide) await p.getByLabel("Open workspaces").click(); await rail.locator('[data-terminal="' + t + '"]').click(); await view(t).waitFor(); };
    const reads = [], gates = new Map();
    await p.route("**/api/orch/feed*", async (route) => {
      const t = new URL(route.request().url()).searchParams.get("terminal");
      reads.push(t);
      await gates.get(t);
      await route.continue().catch(() => {});
    });
    try {
      await step(name + " WorkerView: the worker's conversation in its log's order, bg answers included, scrolled to its end, no hc read", async () => {
        await pick("t9");
        await talk("t9").getByText("t9 的后台回答").waitFor();
        same(await talk("t9").locator("[data-row], [data-quiet]").evaluateAll((els) => els.slice(0, 4).map((e) => e.dataset.row ?? "quiet")), ["user", "assistant", "quiet", "assistant"], "t9's first rows (the seed's own notes follow)");
        const feed = await p.evaluate(() => fetch("/api/orch/feed?terminal=t9").then((r) => r.json()));
        same(feed.rows.find((r) => r.id === "w9b").bg, true, "the fixture's second answer is a bg row");
        await view("t9").locator('ol[aria-label="Timeline"] [data-kind="evidence"]').waitFor();
        await p.waitForFunction(() => { const v = document.querySelector('section[data-worker="t9"] [data-scroll-viewport]'); return v.scrollHeight - v.scrollTop - v.clientHeight < 4; });
        if (await view("t9").locator("pre").count() || await view("t9").getByText("158 pass").count()) throw new Error("hc read text in the worker view");
        if (await talk("t9").locator("[data-quote-row]").count()) throw new Error("a worker's row offers a Quote that has no composer to go to");
        await assertNoOverflow(p);
        await assertInkOnly(p, name + " worker conversation");
        await p.screenshot({ path: join(out, (wide ? "desktop" : "phone") + "-worker-talk.png") });
      });
      await step(name + " WorkerView: a worker with no rows says so", async () => {
        await pick("t11");
        await talk("t11").getByText("No conversation yet", { exact: true }).waitFor();
        await assertNoOverflow(p);
      });
      await step(name + " WorkerView: a switch drops the old worker's late answer", async () => {
        let free;
        gates.set("t9", new Promise((r) => { free = r; }));
        const n = reads.length;
        await pick("t9");
        for (const end = Date.now() + 4000; !reads.slice(n).includes("t9") && Date.now() < end;) await p.waitForTimeout(25);
        await talk("t9").locator("[data-reading]").waitFor();
        await pick("t7");
        await talk("t7").getByText("t7 的回答").waitFor();
        const late = p.waitForResponse((r) => r.url().includes("terminal=t9"));
        gates.delete("t9"); free();
        await late;
        await p.waitForTimeout(300);
        same(await talk("t7").locator("[data-row]").allInnerTexts(), ["t7 的回答：两种入库方式都试过了。"], "t7's rows after t9's late answer");
      });
      await step(name + " WorkerView: an answer that names another terminal is dropped", async () => {
        const wrong = (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, terminal: "t9", rows: [{ id: "x", k: "assistant", text: "串台" }] }) });
        await p.route("**/api/orch/feed?terminal=t7*", wrong);
        await p.waitForResponse((r) => r.url().includes("terminal=t7"));
        await p.waitForTimeout(200);
        await p.unroute("**/api/orch/feed?terminal=t7*", wrong);
        same([await talk("t7").getByText("串台").count(), await talk("t7").getByText("t7 的回答").count()], [0, 1], "t7 after an answer for t9");
      });
      await step(name + " WorkerView: a failing read gives its reason and leaves the Timeline, the composer and Terminal working; the next good read clears it", async () => {
        fault.feedDown = "flockbook-modfeed timed out after 15000ms";
        try {
          await pick("t9");
          await talk("t9").locator("[data-conversation-error]").getByText(fault.feedDown).waitFor({ timeout: 8000 });
          if (await talk("t9").getByText("No conversation yet").count()) throw new Error("a failed read reads as an empty conversation");
          await view("t9").locator('ol[aria-label="Timeline"] [data-kind="evidence"]').waitFor();
          if (await view("t9").getByLabel(/^Message /).isDisabled()) throw new Error("the composer is off");
          await view("t9").getByRole("button", { name: "Terminal", exact: true }).click();
          await p.getByRole("dialog").getByText("158 pass").waitFor();
          await p.keyboard.press("Escape");
          await p.getByRole("dialog").waitFor({ state: "detached" });
          await assertNoOverflow(p);
        } finally { fault.feedDown = null; }
        await talk("t9").getByText("t9 的回答").waitFor({ timeout: 8000 });
        await talk("t9").locator("[data-conversation-error]").waitFor({ state: "detached" });
      });
      await step(name + " WorkerView: no reads while the page is hidden or the terminal is gone", async () => {
        const quiet = async (when) => { await p.waitForTimeout(300); const n = reads.filter((t) => t === "t9").length; await p.waitForTimeout(4500); same(reads.filter((t) => t === "t9").length - n, 0, "t9 reads " + when); };
        const hide = (on) => p.evaluate((h) => { Object.defineProperty(document, "hidden", { configurable: true, get: () => h }); document.dispatchEvent(new Event("visibilitychange")); }, on);
        await hide(true);
        await quiet("while hidden");
        const n = reads.length;
        await hide(false);
        for (const end = Date.now() + 3000; !reads.slice(n).includes("t9") && Date.now() < end;) await p.waitForTimeout(25);
        if (!reads.slice(n).includes("t9")) throw new Error("no read once the page shows again");
        HC_ORCH.terminals = HC.terminals.filter((t) => t.address !== "t9");
        try {
          await view("t9").getByText("Offline", { exact: true }).waitFor({ timeout: 8000 });
          await quiet("after it died");
          if (!(await talk("t9").getByText("t9 的回答").count())) throw new Error("the conversation read so far is gone");
        } finally { HC_ORCH.terminals = HC.terminals; }
      });
      await step(name + " WorkerView: talk goes out as typed with a key and is logged; a refusal keeps the draft and says why; a repeat is not called delivered; an open question turns the composer into its answer", async () => {
        await pick("t9");
        const box = view("t9").getByLabel(/^Message /), text = "talk from " + name, mine = (t) => view("t9").locator('[data-kind="progress"]').filter({ hasText: "You" }).getByText(t, { exact: true });
        const post = async (t, enter) => { await t.fill(enter); const got = p.waitForResponse((r) => /\/api\/(reply|terminal\/send)$/.test(new URL(r.url()).pathname)); await t.press("Enter"); const r = await got; return [new URL(r.url()).pathname, r.status(), r.request().postDataJSON(), r.request().headers()["idempotency-key"]]; };
        same(await box.getAttribute("placeholder"), "Message @t9 · sent as typed and logged", "the composer with nothing asked");
        const [path, status, { key, ...body }, header] = await post(box, text);
        same([path, status, body, header === key && key.length], ["/api/terminal/send", 200, { id: "t9", text }, 26], "the talk");
        await p.getByText("Delivered → t9 · logged on WEB-UI").waitFor();
        await mine(text).waitFor();
        await valueOf(box, "");
        const held = "refused on " + name;
        fault.refuseOrch = true; fault.expectStatus = 409;
        try { same((await post(box, held))[1], 409, "a refused talk"); } finally { fault.refuseOrch = false; }
        await p.getByText("Failed send → t9 · t9 already has text in its input box").waitFor();
        await valueOf(box, held);
        await view("t9").locator('[data-kind="progress"]').getByText("not delivered to t9: t9 already has text in its input box").last().waitFor();
        await assertNoOverflow(p);
        await p.screenshot({ path: join(out, (wide ? "desktop" : "phone") + "-worker-send.png") });
        const repeat = (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, duplicate: true, sent: null }) });
        await p.route("**/api/terminal/send", repeat);
        await post(box, held);
        await p.getByText("Received before → t9 · not sent again, look at its terminal").waitFor();
        await p.unroute("**/api/terminal/send", repeat);
        await pick("t7");
        const answer = view("t7").getByLabel(/^Message /), dist = (await (await fetch(baseOrch + "/api/state")).json()).threads.find((t) => t.thread === "WEB-DIST");
        same(await answer.getAttribute("placeholder"), "Answer WEB-DIST · closes its open question", "the composer while t7 asks");
        const hold = (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":false,"step":"reply","error":"held by the test"}' });
        await p.route("**/api/reply", hold);
        const [to, , said] = await post(answer, "Approve");
        same([to, said.thread, said.expected_event_id], ["/api/reply", "WEB-DIST", dist.blocked_event_id], "the answer");
        await valueOf(answer, "Approve");
        await p.unroute("**/api/reply", hold);
        await answer.fill("");
        await assertNoOverflow(p);
      });
      if (!wide) await step(name + ": a terminal badge opens the WorkerView at the open question, the raw screen only from its Terminal button", async () => {
        await p.getByRole("tab", { name: /Inbox/ }).click();
        await p.locator('[data-pending-card="WEB-DIST"]').getByTitle("Peek terminal").click();
        await talk("t7").getByText("t7 的回答").waitFor();
        same(await p.getByRole("dialog").count(), 0, "sheets opened by the badge");
        await view("t7").locator('[data-kind="blocked"][data-open]').waitFor();
        await p.waitForFunction(() => { const q = document.querySelector('section[data-worker="t7"] [data-open]'), v = q?.closest("[data-scroll-viewport]"); if (!q) return false; const a = q.getBoundingClientRect(), b = v.getBoundingClientRect(); return a.top >= b.top - 1 && a.top < b.bottom - 60; });
        await assertNoOverflow(p);
        await p.screenshot({ path: join(out, "phone-worker-badge.png") });
        await view("t7").getByRole("button", { name: "Terminal", exact: true }).click();
        await p.getByRole("dialog").getByText("158 pass").waitFor();
      });
    } finally { fault.feedDown = null; await p.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {}); await p.context().close(); }
  }
};

// Both jobs hold real processes, so both are ended whatever failed; they also end by themselves.
export const exec = async ({ dir, serveEnv, exec, open, assertNoOverflow, assertCardFoot, env, chat, step, same, assertInkOnly, out }) => {
  mkdirSync(join(dir, "exec-rail"));
  const fileX = join(dir, "exec-rail", "loomr.db"), envX = { ...serveEnv, PATH: process.env.PATH, FEED_FILE: fileX };
  const cli = async (...args) => { const r = await run(args, { env: envX, exec, cwd: dir, stdin: () => "" }); if (r.code) throw new Error(args.slice(0, 2).join(" ") + ": " + r.err); return r; };
  const until = async (look, what) => { for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(50)) { const got = await look(); if (got) return got; } throw new Error("never came: " + what); };
  const RUN = "https://example.com/runs/reranker/2026-12-24/seed-7/a-path-that-is-longer-than-the-card";
  const idle = Bun.spawn(["sleep", "600"], { detached: true, stdio: ["ignore", "ignore", "ignore"] }), pages = [];
  let srv, url;
  const at = async (width, height, theme) => {
    const page = await open({ url, theme, viewport: { width, height }, colorScheme: "light", ...(width < 1024 ? { hasTouch: true, isMobile: true } : {}) });
    pages.push(page);
    await page.locator('[role="tab"][data-tab="deliverables"]').first().click();
    await page.locator('[data-exec="SCORE"]').waitFor();
    return page;
  };
  // One row per job: nothing wraps, overlaps or leaves the card, and a finger can hit Stop.
  const assertExecRow = async (page) => {
    const bad = await page.locator("[data-exec]").evaluateAll((els) => els.flatMap((el) => {
      const card = el.closest("[data-stream-card]").getBoundingClientRect(), foot = [...el.querySelector("[data-exec-foot]").children].map((c) => [c, c.getBoundingClientRect()]), stop = el.querySelector("[data-exec-stop]").getBoundingClientRect();
      const line = el.querySelector("[data-exec-line]").getBoundingClientRect(), id = el.dataset.exec + ": ", issues = [];
      if (line.height > 34) issues.push(id + "the line wraps, " + Math.round(line.height) + "px");
      for (const [c, r] of [...foot, [el, line]]) if (r.left < card.left - 1 || r.right > card.right + 1) issues.push(id + c.outerHTML.slice(0, 40) + " leaves the card");
      foot.forEach(([, a], i) => { const b = foot[i + 1]?.[1]; if (b && a.right > b.left + 1) issues.push(id + "item " + i + " runs into the next"); if (Math.abs((a.top + a.bottom) / 2 - (stop.top + stop.bottom) / 2) > 3) issues.push(id + "item " + i + " is off the row"); });
      if (stop.height < (innerWidth < 1024 ? 40 : 28)) issues.push(id + "Stop is " + stop.height + "px high");
      return issues;
    }));
    if (bad.length) throw new Error(bad.join("; "));
    await assertNoOverflow(page);
    await assertCardFoot(page);
  };
  try {
    await cli("post", "--repo", "alpha", "--thread", "TRAIN", "--title", "Train the reranker", "--url", RUN, "--ttl", "600", "--exec",
      "sleep 600 & i=0; while :; do i=$((i+1)); echo \"epoch $i · loss 0.$((900 - i)) · lr 3e-4 · 1.2k tokens per second · eta 00:41:07 · checkpoint saved to out/reranker/latest.safetensors\"; sleep 0.4; done");
    // A job's file has one writer. A live supervisor saves the whole of it whenever it learns something, over any edit made here,
    // so SCORE has none: a plain process stands for the job, and this scene keeps the file.
    const { born } = await until(async () => (await machine.table())?.get(idle.pid), "the process of SCORE"), by = { repo: "alpha", thread: "SCORE", author: env.FEED_AUTHOR, terminal: env.FEED_TERMINAL, role: "orchestrator" }, started_ms = Date.now() - 2 * 3600e3;
    const score = (last_output_ms) => writeMeta(fileX, { thread: "SCORE", pid: idle.pid, pgid: idle.pid, start_token: born, started_ms, last_line: "scoring 412 of 5000", last_output_ms, log_path: jobFiles(fileX, "SCORE").log, url: null, ttl_s: null, state: "running", child: null });
    appendEvents(fileX, () => [makeEvent({ ...by, kind: "intent", title: "Score the held-out set" }), makeEvent({ ...by, kind: "dispatch", body: "score --held-out", assignee: { worker: "exec", terminal: execTerminal("SCORE") } })]);
    score(Date.now());
    srv = serve({ port: 0, env: envX, exec, chat });
    url = "http://127.0.0.1:" + srv.port;
    const page = await at(1440, 900), train = page.locator('[data-deliverable-group="live"] [data-stream-card="TRAIN"]'), line = train.locator("[data-exec-line]"), epoch = async () => Number(/^epoch (\d+)/.exec(await line.innerText())?.[1]);
    await step("exec: a running job's card shows its newest output line, how long ago it came and its link, and follows the job with no reload and no event", async () => {
      await train.waitFor();
      const first = await until(epoch, "an epoch"), loads = await page.evaluate(() => performance.timeOrigin);
      await until(async () => (await epoch()) > first + 3, "a later epoch than " + first);
      same([await page.evaluate(() => performance.timeOrigin) === loads, readEvents(fileX).filter((e) => e.thread === "TRAIN").map((e) => e.kind)], [true, ["intent", "dispatch"]], "same page, and the feed's events");
      const look = await line.evaluate((el) => { const s = getComputedStyle(el); return [el.scrollWidth > el.clientWidth, s.textOverflow, s.whiteSpace, /mono/i.test(s.fontFamily), el.title === el.textContent, /^epoch \d+ · loss 0\.\d+ · lr 3e-4/.test(el.title)]; });
      same(look, [true, "ellipsis", "nowrap", true, true, true], "the line: cut, one line, mono, whole in its title");
      const beat = train.locator("[data-exec-beat]"), link = train.locator("[data-exec-url]");
      if (!/^\d+s ago$/.test((await beat.innerText()).trim())) throw new Error("the heartbeat reads " + (await beat.innerText()));
      same([await beat.getAttribute("data-exec-beat"), await beat.locator(".dot").count(), await train.locator("[data-exec-age]").innerText().then((s) => /up \d+[sm]/.test(s))], ["live", 0, true], "the heartbeat");
      same([await link.getAttribute("href"), await link.getAttribute("target"), await link.getAttribute("rel"), await train.getByText("@exec").count()], [RUN, "_blank", "noopener noreferrer", 0], "the link, and no terminal to open");
      await assertExecRow(page);
    });
    await step("exec: a job with no output for 15 minutes reads silent 15m behind an amber dot, in ink only", async () => {
      const beat = page.locator('[data-exec="SCORE"] [data-exec-beat]');
      score(Date.now() - 15 * 60e3);
      await beat.filter({ hasText: /^silent 15m$/ }).waitFor();
      same([await beat.getAttribute("data-exec-beat"), await page.locator('[data-exec="SCORE"] [data-exec-line]').innerText(), await page.locator('[data-exec="SCORE"] [data-exec-url]').count()], ["silent", "scoring 412 of 5000", 0], "the silent job");
      const hue = await beat.locator(".dot").evaluate((el) => { const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--amber)"; const want = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(el).backgroundColor === want; });
      same(hue, true, "the dot is amber");
      await assertInkOnly(page, "exec");
      await page.screenshot({ path: join(out, "exec-desktop.png") });
    });
    for (const [width, theme] of [[390, "light"], [320, "dark"]]) await step("exec: " + width + "px " + theme + " keeps the line, the heartbeat and Stop on their rows inside the card", async () => {
      const phone = await at(width, 844, theme);
      await phone.locator('[data-exec="TRAIN"]').waitFor();
      await assertExecRow(phone);
      await assertInkOnly(phone, "exec " + width);
      await phone.screenshot({ path: join(out, "exec-phone-" + width + ".png") });
    });
    await step("exec: one click on Stop ends the job and every process it started, says so, and leaves the other job alone", async () => {
      // A killed process answers EPERM until its parent has collected it, so only ESRCH means that the group is gone.
      const { pgid } = readMeta(fileX, "TRAIN"), gone = (group) => { try { process.kill(-group, 0); return false; } catch (e) { return e.code === "ESRCH"; } };
      same([gone(pgid), gone(idle.pid)], [false, false], "both groups run");
      // The note shows for 4 seconds, so the wait for it starts before the click.
      await Promise.all([page.locator('[role="status"]').getByText(/^Stopped → Train the reranker · exec stopped by /).waitFor(), train.locator("[data-exec-stop]").click()]);
      await page.locator('[data-exec="TRAIN"]').waitFor({ state: "detached" });
      await until(() => gone(pgid), "the end of TRAIN's group");
      same([gone(idle.pid), await page.locator('[data-exec="SCORE"]').count()], [false, 1], "SCORE after the Stop of TRAIN");
      same(readEvents(fileX).filter((e) => e.thread === "TRAIN").map((e) => [e.kind, e.role]).at(-1), ["progress", "human"], "the ending");
      await page.locator('[data-deliverable-group="unverified"] [data-compact-row="TRAIN"]').click();
      await page.locator('[data-stream-card="TRAIN"] [data-stream-latest]').getByText(/exec stopped by .* · epoch \d+/).waitFor();
      same(await page.locator('[data-stream-card="TRAIN"] [data-exec]').count(), 0, "a stopped job's card has no row left");
    });
    await step("exec: serve is healthy after it all: every loop ok, 0 5xx, 0 client errors", async () => {
      const h = await (await fetch(url + "/api/health")).json();
      same([h.ok, h.loops.exec.ok, h.errors_5xx, h.client_errors], [true, true, 0, 0], "/api/health");
    });
  } finally {
    idle.kill("SIGKILL");
    if (readMeta(fileX, "TRAIN")) await cli("stop", "TRAIN");
    for (const p of pages) await p.context().close();
    await srv?.stop(true);
  }
};
