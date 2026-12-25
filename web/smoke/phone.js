import { join } from "node:path";
import { hhmm } from "../src/quote.js";
import { serve } from "../../cli/serve.js";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { setRole } from "../../cli/guard.js";
import { tmpdir } from "node:os";

export const phone = async ({
  asked, open, step, valueOf, assertNoOverflow, assertLongDecisionGeometry, assertCardFoot, assertInkOnly, assertAllWhite, settle, out, pickThenConfirm,
  freeWorker, same, assertEngine, assertFootEngine, sends, assertPhoneCapsules, chipText, A1_TS, selectPhrase, makePng, TONES,
}) => {
  asked();
  const phone = await open({ viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true });
  await step("phone 390px: 3 tabs (Chat | Inbox | Threads), Quote jumps back to Chat, zero overflow, long options geometry, drawer, and answers blocked cards", async () => {
    const names = (await phone.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\d+/g, "").trim());
    if (names.join("|") !== "Chat|Inbox|Threads") throw new Error("phone tabs are " + names.join("|"));
    await phone.getByRole("tab", { name: /Inbox/ }).click();
    await phone.locator('[data-pending-card="WEB-GPU"] [data-cite]').click();
    const box = phone.getByLabel("Ask Lead");
    await box.waitFor();
    await valueOf(box, 'Re: "向量模型要不要上常驻 GPU（含超长中文英文混排待决选项回归用例）" (WEB-GPU): ');
    if (!(await box.evaluate((el) => el === document.activeElement))) throw new Error("phone composer not focused");
    if ((await phone.getByRole("tab", { selected: true }).innerText()).trim() !== "Chat") throw new Error("Quote did not switch to Chat");
    await box.fill("");
    await phone.getByRole("tab", { name: /Inbox/ }).click();
    await phone.locator('[data-pending-card="WEB-DIST"]').getByText("确认构建产物入库方式").waitFor();
    await phone.locator('[data-pending-card="WEB-GPU"]').getByText("向量模型要不要上常驻 GPU").waitFor();
    await assertNoOverflow(phone);
    await assertLongDecisionGeometry(phone, "WEB-GPU");
    await assertCardFoot(phone);
    await assertInkOnly(phone, "390 inbox");
    await assertAllWhite(phone, "390 inbox");
    await phone.evaluate(() => document.activeElement?.blur());
    await settle(phone);
    await phone.screenshot({ path: join(out, "phone-light.png") });
    await phone.screenshot({ path: join(out, "phone-inbox.png") });
    await phone.getByTitle("Peek terminal").first().click(); // the badge opens the worker's view; the raw screen is one more click
    const w = phone.locator('section[data-worker="t7"]');
    await w.locator("[data-conversation]").getByText("t7 的回答").waitFor();
    if (await phone.getByRole("dialog").count()) throw new Error("the badge opened the raw terminal");
    await w.getByRole("button", { name: "Terminal", exact: true }).click();
    await phone.getByRole("dialog").getByText("158 pass").waitFor();
    await phone.keyboard.press("Escape");
    await phone.getByText("158 pass").waitFor({ state: "detached" });
    await w.getByLabel("Back to Chat").click();
    await phone.getByLabel("Ask Lead").waitFor();
    await phone.getByRole("tab", { name: /Inbox/ }).click();
    await phone.locator('[data-pending-card="WEB-GPU"]').getByRole("radio", { name: /先不上常驻 GPU/ }).click();
    await phone.waitForTimeout(300);
    await phone.screenshot({ path: join(out, "phone-picked.png") });
    await pickThenConfirm(phone.locator('[data-pending-card="WEB-DIST"]'), /提交 web\/dist\/index.html/);
    await phone.getByText(/Delivered → WEB-DIST/).waitFor();
    await pickThenConfirm(phone.locator('[data-pending-card="WEB-GPU"]'), /先不上常驻 GPU/);
    await phone.getByText(/Delivered → WEB-GPU/).waitFor();
    await phone.locator('[data-stuck-card="t6"]').waitFor();
    freeWorker();
    await phone.getByText("No pending decisions").waitFor();
  });
  await step("phone 390px: the app shell follows the layout viewport as a keyboard resizes it", async () => {
    await phone.getByRole("tab", { name: /Chat/ }).click();
    await phone.getByLabel("Ask Lead").focus();
    same(await phone.getByLabel("Ask Lead").evaluate((el) => getComputedStyle(el).fontSize), "16px", "the composer's size: under 16px iOS zooms in");
    const shell = () => phone.locator("[data-shell]").evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; });
    const full = phone.viewportSize();
    await phone.setViewportSize({ width: full.width, height: 500 });
    same(await shell(), [0, 500], "the shell under a keyboard");
    await phone.setViewportSize(full);
    same(await shell(), [0, full.height], "the shell after the keyboard");
    await phone.evaluate(() => document.activeElement.blur());
  });
  await step("phone Chat & Threads tabs fit cleanly with zero overflow", async () => {
    await phone.getByRole("tab", { name: /Threads/ }).click();
    await phone.locator('[data-stream-card="WEB-HIST"]').waitFor();
    await assertNoOverflow(phone);
    await settle(phone);
    await phone.screenshot({ path: join(out, "phone-threads.png") });
    await phone.getByRole("tab", { name: /Chat/ }).click();
    await phone.getByLabel("Ask Lead").waitFor();
    await phone.getByText("O-WEB 进展").waitFor();
    await assertNoOverflow(phone);
    await settle(phone);
    await phone.screenshot({ path: join(out, "phone-chat.png") });
  });
  await step("phone 390/375/360/320px Chat: the Lead's model · effort shows under the composer, clear of the dock and the radial droplet, at rest and fanned open", async () => {
    await phone.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await assertEngine(phone.locator("[data-composer-foot] [data-engine]"), "gemini-pro-orchestrator-neon · high");
    const drop = phone.locator("[data-radial-dock]"), fan = async (open) => { await drop.click(); await phone.locator("[data-radial]" + (open ? "[data-open]" : ":not([data-open])")).waitFor({ state: "attached" }); await phone.waitForTimeout(450); };
    for (const w of [390, 375, 360, 320]) {
      await phone.setViewportSize({ width: w, height: 812 });
      await settle(phone);
      await assertFootEngine(phone, w + "px");
      await fan(true);
      await assertFootEngine(phone, w + "px fanned");
      await fan(false);
      await assertNoOverflow(phone);
      if (w === 375) await phone.screenshot({ path: join(out, "phone-375-engine-chat.png") });
    }
    await phone.setViewportSize({ width: 390, height: 844 });
    await settle(phone);
  });
  await step("phone 390px Chat: the same live t1 conversation as the desk (capsules, quiet chip, footer), sends into t1, zero overflow", async () => {
    const pane = phone.locator('section[aria-label="Lead chat"]');
    await phone.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await pane.getByRole("radio", { name: "Lead · agy" }).waitFor();
    await pane.getByRole("radio", { name: "Session · claude" }).waitFor();
    await pane.getByText("收到：截图前最后确认一下？").waitFor();
    await pane.locator("[data-quiet]").first().waitFor();
    await phone.getByLabel("Ask Lead").fill("手机上接着问");
    await pane.getByRole("button", { name: "Send" }).click();
    await pane.getByText("收到：手机上接着问").waitFor();
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", "手机上接着问"])) throw new Error("phone hc send got " + JSON.stringify(sends.at(-1)));
    await assertNoOverflow(phone);
    const head = await pane.evaluate((el) => { const r = el.firstElementChild.getBoundingClientRect(); return { w: el.firstElementChild.scrollWidth, cw: el.firstElementChild.clientWidth, right: r.right }; });
    if (head.w > head.cw + 1 || head.right > 391) throw new Error("phone chat header overflows " + JSON.stringify(head));
    await assertPhoneCapsules(phone, 390);
    for (const w of [375, 360, 320]) { await phone.setViewportSize({ width: w, height: 800 }); await settle(phone); await assertPhoneCapsules(phone, w); }
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.evaluate(() => document.activeElement?.blur());
    await settle(phone);
    await phone.screenshot({ path: join(out, "phone-herdr-chat.png") });
  });

  await step("phone Quote at 390/375/360/320: a message Quote shows the Re chip with zero overflow, the selection pill stays on screen, the send carries only the anchor", async () => {
    const pane = phone.locator('section[aria-label="Lead chat"]'), chip = pane.locator("[data-quote-chip]"), pill = pane.locator("[data-quote-pill]");
    await pane.locator('[data-quote-row="a1"]').click();
    await chip.waitFor();
    if ((await chipText(chip)) !== "Re " + hhmm(A1_TS) + " O-WEB 进展") throw new Error("phone chip reads " + JSON.stringify(await chipText(chip)));
    for (const w of [390, 375, 360, 320]) {
      await phone.setViewportSize({ width: w, height: 800 });
      await settle(phone);
      await assertNoOverflow(phone);
      const m = await phone.evaluate(() => ({ doc: document.documentElement.scrollWidth, chip: document.querySelector("[data-quote-chip]").getBoundingClientRect().right, composer: document.querySelector('section[aria-label="Lead chat"] form').getBoundingClientRect().right }));
      if (m.doc > w || m.chip > w || m.composer > w) throw new Error(w + "px overflow " + JSON.stringify(m));
      if (w === 390) { await phone.evaluate(() => document.activeElement?.blur()); await phone.screenshot({ path: join(out, "phone-chat-quote-chip.png") }); }
    }
    // A whole long answer (O_WEB: headings, lists, a code block, a long path) goes out as its 40-char anchor only.
    await phone.getByLabel("Ask Lead").fill("手机上引用整条");
    await pane.getByRole("button", { name: "Send" }).click();
    const whole = 'Re [' + hhmm(A1_TS) + '] "O-WEB 进展" — 手机上引用整条';
    await pane.getByText("收到：" + whole).waitFor();
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", whole])) throw new Error("phone hc send got " + JSON.stringify(sends.at(-1)));
    if (/WEB-PATH|loomr brief|example\.com/.test(sends.at(-1)[1])) throw new Error("the long answer was pasted back");
    await chip.waitFor({ state: "detached" });
    await selectPhrase(phone, "右侧差 1px");
    await pill.waitFor();
    const pb = await pill.boundingBox();
    if (!pb || pb.x < 0 || pb.x + pb.width > 320) throw new Error("320px pill off-screen " + JSON.stringify(pb));
    await phone.screenshot({ path: join(out, "phone-chat-selection-pill.png") });
    await pill.click();
    await chip.locator("[data-quote-anchor]", { hasText: "右侧差 1px" }).waitFor();
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.getByLabel("Ask Lead").fill("手机上引用");
    await pane.getByRole("button", { name: "Send" }).click();
    const want = 'Re: "右侧差 1px" — 手机上引用';
    await pane.getByText("收到：" + want).waitFor();
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", want])) throw new Error("phone hc send got " + JSON.stringify(sends.at(-1)));
    if (await chip.count()) throw new Error("chip left after the phone send");
  });

  await step("phone pictures: thumbnails, attachment strip and lightbox with zero horizontal overflow at 390/375/360/320", async () => {
    const pane = phone.locator('section[aria-label="Lead chat"]');
    await pane.locator('[data-row="user"] [data-pics="2"] img').first().waitFor();
    await pane.locator("[data-attach-input]").setInputFiles([1, 2, 3, 4, 5].map((i) => ({ name: "p" + i + ".png", mimeType: "image/png", buffer: makePng(160, 120, ...TONES["abcd"[i % 4]]) })));
    await pane.locator('[data-attachment="ok"]').nth(4).waitFor();
    for (const w of [390, 375, 360, 320]) {
      await phone.setViewportSize({ width: w, height: 800 });
      await settle(phone);
      await assertNoOverflow(phone);
      const m = await phone.evaluate(() => {
        const r = (el) => el.getBoundingClientRect().right;
        return { doc: document.documentElement.scrollWidth, pics: Math.max(...[...document.querySelectorAll("[data-pics]")].map(r)), strip: Math.max(...[...document.querySelectorAll("[data-attachments]")].map(r)), composer: Math.max(...[...document.querySelectorAll("form")].map(r)) };
      });
      if (m.doc > w || m.pics > w || m.strip > w || m.composer > w) throw new Error(w + "px overflow " + JSON.stringify(m));
      if (w === 390) { await phone.evaluate(() => document.activeElement?.blur()); await phone.screenshot({ path: join(out, "phone-chat-images.png") }); }
    }
    await pane.getByRole("button", { name: "Open image 1" }).first().click();
    const lb = phone.locator("[data-lightbox]");
    await lb.waitFor();
    const box = await lb.locator("img").boundingBox();
    if (!box || box.x < 0 || box.x + box.width > 321) throw new Error("lightbox image off-screen " + JSON.stringify(box));
    await phone.screenshot({ path: join(out, "phone-lightbox.png") });
    await lb.getByRole("button", { name: "Close" }).click();
    await lb.waitFor({ state: "detached" });
    for (let i = 1; i <= 5; i++) await pane.getByRole("button", { name: "Remove p" + i + ".png" }).click();
    await phone.setViewportSize({ width: 390, height: 844 });
  });
};

export const phoneBar = async ({ orchSend, step, HC_ORCH, HC, open, baseOrch, assertNoOverflow, assertInkOnly, assertAllWhite, out, fault, assertPhoneCapsules }) => {
  orchSend("t1", "手机上接着问");
  await step("phone Chat bar: gone over a lone session (the chat starts at the top), back as Retrying while the feed fails, back with the capsules at 2+, never a project picker", async () => {
    HC_ORCH.terminals = HC.terminals.filter((t) => !["t2", "t2qm", "t11"].includes(t.address)); // alpha keeps t1 and its workers
    await new Promise((r) => setTimeout(r, 1600));
    const p = await open({ url: baseOrch, viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true });
    const pane = p.locator('section[aria-label="Lead chat"]'), bar = pane.locator("[data-chat-bar]"), status = bar.locator("[data-chat-status]");
    const top = () => pane.evaluate((el) => Math.round(el.querySelector("[data-scroll-viewport]").getBoundingClientRect().top - el.getBoundingClientRect().top));
    const clean = async (when) => {
      if (await p.getByLabel("Project", { exact: true }).count()) throw new Error(when + ": a project picker on the phone");
      await assertNoOverflow(p); await assertInkOnly(p, when); await assertAllWhite(p, when);
    };
    const cut = () => bar.evaluate((el) => { const s = el.querySelector("[data-chat-status]").getBoundingClientRect(); return el.scrollWidth > el.clientWidth + 1 || s.width <= 0 || s.right > innerWidth; });
    try {
      await p.getByRole("tab", { name: /Chat/ }).click();
      await p.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
      await pane.getByText("收到：手机上接着问").waitFor();
      if (await bar.count()) throw new Error("a bar over a lone session");
      if ((await top()) !== 0) throw new Error("the chat starts " + (await top()) + "px down");
      // alpha sits in a Herdr workspace its owner renamed: the top row reads that name, the Chat still talks to repo alpha.
      if ((await p.locator("[data-here]").innerText()).trim() !== "Software factory") throw new Error("the top row does not name the chat's workspace: " + (await p.locator("[data-here]").innerText()));
      // A project name fits whole; a longer workspace name a person chose ends in an ellipsis, whole in its title.
      const clipped = await p.locator("[data-here]").evaluate((el) => { const t = el.firstChild, was = t.data, cut = () => el.scrollWidth > el.clientWidth; t.data = "alpha"; const a = cut(); t.data = "nawaban"; const b = cut(); t.data = was; return [a, b]; });
      if (clipped.some(Boolean)) throw new Error("the phone's only project name is cut at 390px beside the Inbox count: alpha, nawaban " + clipped);
      const long = await p.locator("[data-here]").evaluate((el) => [getComputedStyle(el).textOverflow, el.title]);
      if (long[0] !== "ellipsis" || long[1] !== "Software factory") throw new Error("a long workspace name is not ellipsized with its whole name in the title: " + long);
      if ((await p.getByLabel("Ask Lead").getAttribute("placeholder")) !== "Message Lead · agy…") throw new Error("the composer does not name the session");
      for (const w of [375, 360, 320, 390]) { await p.setViewportSize({ width: w, height: 844 }); await clean(w + " lone session"); }
      await p.waitForTimeout(300);
      await p.screenshot({ path: join(out, "phone-chat-lone-session.png") });
      fault.feedDown = "flockbook-modfeed timed out after 15000ms";
      await status.filter({ hasText: "Retrying" }).waitFor({ timeout: 8000 });
      await clean("390 retrying");
      await p.setViewportSize({ width: 320, height: 844 });
      if (await cut()) throw new Error("Retrying is cut at 320px");
      fault.feedDown = null;
      await bar.waitFor({ state: "detached", timeout: 8000 });
      HC_ORCH.terminals = HC.terminals;
      await new Promise((r) => setTimeout(r, 1600));
      await p.reload();
      await pane.getByRole("radio", { name: "Session · claude" }).waitFor();
      for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); await assertPhoneCapsules(p, w); await clean(w + " capsules"); }
      await p.screenshot({ path: join(out, "phone-chat-capsules.png") });
      await pane.getByRole("radio", { name: "Session · claude" }).click();
      await p.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
      fault.feedDown = "flockbook-modfeed timed out after 15000ms";
      await pane.getByText("只看").waitFor();
      await status.filter({ hasText: "Retrying" }).waitFor({ timeout: 8000 });
      await p.setViewportSize({ width: 320, height: 844 });
      if (await cut()) throw new Error("Retrying is cut beside the capsules at 320px");
    } finally { fault.feedDown = null; HC_ORCH.terminals = HC.terminals; await p.context().close(); }
  });
};

export const offline = async ({
  asked, step, open, fault, baseOrch, HC_ORCH, HC, same, chatLight, LIGHT, railLights, baseLocal, sends, assertNoOverflow, out, assertInkOnly, assertAllWhite,
}) => {
  asked();
  await step("a failing modfeed poll keeps the conversation: no 'Herdr feed unavailable' under it, a quiet Retrying status, Idle again after", async () => {
    const p = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" }), pane = p.locator('section[aria-label="Lead chat"]');
    await p.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await pane.getByText("收到：截图前最后确认一下？").waitFor();
    fault.feedDown = "flockbook-modfeed timed out after 15000ms";
    try {
      await pane.locator("[data-chat-status]", { hasText: "Retrying" }).waitFor({ timeout: 8000 });
      if (await pane.getByText("Herdr feed unavailable").count()) throw new Error("feed error note shown over a live conversation");
      if (!(await pane.getByText("收到：截图前最后确认一下？").isVisible())) throw new Error("conversation dropped on a failed poll");
      if (!(await pane.locator("[data-chat-status]").getAttribute("title"))?.includes("timed out")) throw new Error("status title lacks the error");
    } finally { fault.feedDown = null; }
    await pane.locator("[data-chat-status]", { hasText: /Idle|Working/ }).waitFor({ timeout: 8000 });
    await p.context().close();
  });
  await step("a poll that never reached the server leaves Retrying at the next 304: the conversation itself did not change", async () => {
    const p = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light", restarts: true }), status = p.locator('section[aria-label="Lead chat"] [data-chat-status]');
    try {
      await p.getByText("收到：截图前最后确认一下？").waitFor();
      await p.route("**/api/orch/feed*", (r) => r.abort());
      await status.filter({ hasText: "Retrying" }).waitFor({ timeout: 8000 });
      const same304 = p.waitForResponse((r) => r.url().includes("/api/orch/feed") && r.status() === 304, { timeout: 8000 });
      await p.unroute("**/api/orch/feed*");
      await same304;
      await status.filter({ hasText: /Idle|Working/ }).waitFor({ timeout: 3000 });
    } finally { await p.context().close(); }
  });
  await step("the active Lead's rail LED and the Chat header follow its status together; a viewed terminal that dies turns hollow and reads Offline", async () => {
    const p = await open({ url: baseOrch, viewport: { width: 1440, height: 900 }, colorScheme: "light" }), pane = p.locator('section[aria-label="Lead chat"]');
    const rail = p.locator('aside[aria-label="Projects and live terminals"]');
    try {
      await p.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
      for (const [status, tone, word] of [["working", "green", "Working"], ["done", "amber", "Idle"], ["blocked", "red", "Blocked"], ["unauthenticated", "amber", "Idle"]]) {
        HC_ORCH.terminals = HC.terminals.map((t) => (t.address === "t1" ? { ...t, status } : t));
        await pane.locator("[data-chat-status]", { hasText: word }).waitFor({ timeout: 8000 });
        await rail.locator('[data-orch-row="t1"] .dot.' + tone).waitFor({ timeout: 8000 });
        same(await chatLight(pane), tone + " " + word, "the header of a Lead that is " + status);
      }
      await rail.locator('[data-terminal="t11"]').click();
      const w = p.locator('section[data-worker="t11"]');
      await w.locator("[data-process] .dot.amber").waitFor();
      same(await w.locator("[data-led]").evaluateAll((els) => els.map((e) => e.dataset.led)), ["idle", "idle"], "a live idle session's LEDs");
      HC_ORCH.terminals = HC.terminals.filter((t) => t.address !== "t11");
      await w.getByText("Offline", { exact: true }).waitFor({ timeout: 8000 });
      same(await w.locator(".dot.hollow[data-led]").count(), 2, "hollow LEDs of a dead terminal");
    } finally { HC_ORCH.terminals = HC.terminals; await p.context().close(); }
  });

  await step("left == right: the rail's LED, the worker view's head and Goal, and the Threads card of one agent turn colour together, whatever its terminal reports", async () => {
    const p = await open({ url: baseOrch, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    const rail = p.locator('aside[aria-label="Projects and live terminals"]'), w = p.locator('section[data-worker="t9"]');
    const lit = (root, sel) => p.evaluate(([r, s, L]) => { const e = document.querySelector(r)?.querySelector(s); return e ? L.filter((c) => e.classList.contains(c)).join("+") : null; }, [root, sel, LIGHT]);
    const read = async () => ({ rail: (await railLights(rail)).t9, head: await lit('section[data-worker="t9"]', "[data-led]"), goal: await lit('section[data-worker="t9"]', "[data-thread-state]"), thread: await lit('[data-stream-card="WEB-UI"]', ".dot") });
    try {
      await rail.locator('[data-terminal="t9"]').click();
      await w.waitFor();
      await p.getByRole("tab", { name: /Threads/ }).click();
      for (const [status, color] of [["working", "green"], [null, "amber"], ["blocked", "red"], ["unauthenticated", "amber"], ["error", "red"], ["done", "amber"]]) {
        HC_ORCH.terminals = HC.terminals.map((t) => (t.address === "t9" ? { ...t, status } : t));
        const want = { rail: color, head: color, goal: color, thread: color }, end = Date.now() + 8000;
        let got = await read();
        while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) { await p.waitForTimeout(50); got = await read(); }
        same(got, want, "the lights of a worker that is " + status);
      }
    } finally { HC_ORCH.terminals = HC.terminals; await p.context().close(); }
  });

  const local = await open({ url: baseLocal, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  await step("no live Herdr orchestrator: Chat falls back to the local /api/chat/* session (claude|agy + New, history, streamed echo)", async () => {
    await local.locator('[data-chat-mode="local"]').waitFor();
    await local.getByRole("radiogroup", { name: "Lead agent" }).waitFor();
    await local.getByRole("button", { name: "New" }).waitFor();
    await local.getByText("O-WEB 进展").waitFor();
    await local.locator("[data-chat-status]", { hasText: "Connected" }).waitFor();
    same(await chatLight(local), "amber Connected", "the header of a direct chat at rest");
    if (await local.getByRole("radiogroup", { name: "Live agents" }).count()) throw new Error("orchestrator capsules shown without one");
    const before = sends.length;
    await local.getByLabel("Ask Lead").fill("回退模式还在吗？");
    await local.keyboard.press("Enter");
    await local.getByText("echo: 回退模式还在吗？").waitFor();
    if (sends.length !== before) throw new Error("fallback chat reached hc send");
    await assertNoOverflow(local);
    await local.mouse.move(0, 0);
    await local.screenshot({ path: join(out, "desktop-fallback-chat.png") });
  });
  await step("phone, local /api/chat/* session: the bar keeps claude | agy and New, a lost stream reads Reconnecting, whole at 320px, no project picker", async () => {
    const p = await open({ url: baseLocal, viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true });
    const bar = p.locator('section[aria-label="Lead chat"] [data-chat-bar]');
    const whole = async (when) => {
      if (await p.getByLabel("Project", { exact: true }).count()) throw new Error(when + ": a project picker on the phone");
      const bad = await bar.evaluate((el) => { const rs = [...el.querySelectorAll("button, [data-chat-status]")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0); return el.scrollWidth > el.clientWidth + 1 || rs.some((r, i) => r.right > innerWidth || (i && r.left < rs[i - 1].right - 1)); });
      if (bad) throw new Error(when + ": the bar's controls are cut or overlap");
      await assertNoOverflow(p); await assertInkOnly(p, when); await assertAllWhite(p, when);
    };
    await p.getByRole("tab", { name: /Chat/ }).click();
    await p.locator('[data-chat-mode="local"]').waitFor();
    await bar.getByRole("radio", { name: "claude" }).waitFor();
    await bar.getByRole("radio", { name: "agy" }).click();
    await p.getByRole("dialog").getByText("Switch to agy?").waitFor();
    await p.getByRole("button", { name: "Cancel" }).click();
    await bar.getByRole("button", { name: "New" }).click();
    await p.getByRole("dialog").getByText("New session?").waitFor();
    await p.getByRole("button", { name: "Cancel" }).click();
    await p.getByRole("dialog").waitFor({ state: "detached" });
    await whole("390 local");
    await p.screenshot({ path: join(out, "phone-fallback-chat.png") });
    // A stream that never opens, without the browser's own network error in the console.
    await p.addInitScript(() => { window.EventSource = class { static CLOSED = 2; readyState = 0; constructor() { setTimeout(() => this.onerror?.(), 50); } close() {} }; });
    await p.reload();
    await bar.locator("[data-chat-status]", { hasText: "Reconnecting" }).waitFor();
    for (const w of [390, 320]) { await p.setViewportSize({ width: w, height: 844 }); await whole(w + " local reconnecting"); }
    await p.context().close();
  });
};

// The phone's two-zone Liquid Glass radial hub: none on a desk; on a phone (even with one workspace), a droplet
// half-docked on the right edge at 65% height, clear of the composer (a 6px red dot while another capsule holds a blocked card,
// and an inner dot on .rs-glyph while Focus is on). A tap fans Zone 1 (upper arc, when 2+ capsules: one per workspace, or one per
// Lead in a workspace with 2+ Leads) and Zone 2 (lower [data-radial-actions]: Focus + Theme) with zero overflow and clear of
// composer/dock. Press-and-slide picks a capsule.
export const radial = async ({ same, serveEnv, hcExec, HC, chat, dir, feed, worker, step, open, assertInkOnly, out, assertNoOverflow, settle }) => {
  const DOCK = "[data-radial-dock]", ACTIONS = "[data-radial-actions]", cap = (p, r) => p.locator('[data-radial-cap="' + r + '"]');
  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const on = (tab, repo) => (p) => p.addInitScript(([t, r]) => { localStorage.setItem("loomr.tab", t); if (r) localStorage.setItem("loomr.repo", r); }, [tab, repo]);
  const fanned = (p) => p.locator("[data-radial]").evaluate((el) => el.hasAttribute("data-open"));
  const fannedIs = async (p, want, what) => { await p.waitForFunction((w) => document.querySelector("[data-radial]")?.hasAttribute("data-open") === w, want, { timeout: 3000 }).catch(() => {}); same(await fanned(p), want, what); };
  const scopeIs = async (p, repo) => { await p.waitForFunction((r) => localStorage.getItem("loomr.repo") === r, repo, { timeout: 3000 }).catch(() => {}); same(await p.evaluate(() => localStorage.getItem("loomr.repo")), repo, "the scoped workspace"); };
  const scaleOf = (loc) => loc.evaluate((el) => { const m = getComputedStyle(el).transform.match(/matrix\(([^,]+),\s*([^,]+)/); return m ? Math.round(Math.hypot(+m[1], +m[2]) * 100) / 100 : 1; });
  const actionsClear = (p) => p.evaluate(() => {
    const a = document.querySelector("[data-radial-actions]").getBoundingClientRect();
    const comp = document.querySelector("[data-cbox]")?.getBoundingClientRect();
    const nav = document.querySelector("[data-dock]")?.getBoundingClientRect();
    const caps = [...document.querySelectorAll("[data-radial-cap]")].map((el) => el.getBoundingClientRect());
    return {
      vis: getComputedStyle(document.querySelector("[data-radial-actions]")).visibility === "visible",
      inside: a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight,
      belowCaps: caps.every((c) => c.bottom <= a.top - 10),
      clearComposer: !comp || a.bottom <= comp.top + 1,
      clearDock: !nav || a.bottom <= nav.top + 1,
    };
  });
  const serverLone = serve({ port: 0, env: serveEnv, exec: hcExec({ terminals: HC.terminals.filter((t) => !t.cwd.includes("/beta")) }), chat });
  mkdirSync(join(dir, "radial-pair"));
  const filePair = join(dir, "radial-pair", "loomr.db"), execPair = hcExec({ terminals: HC.terminals.filter((t) => ["t1", "t2"].includes(t.address)) });
  for (const [lead, id] of [["t1", "PAIR-MAIN"], ["t2", "PAIR-SUB"], ["t2", "PAIR-ASK"]]) await feed(["post", "--repo", "alpha", "--thread", id, "--title", id + " of " + lead], "", { FEED_FILE: filePair, FEED_TERMINAL: lead }, execPair);
  await feed(["reply", "PAIR-ASK", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], "Which one?", { FEED_FILE: filePair, ...worker("gone-pair") }, execPair);
  setRole(filePair, "S-main", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
  setRole(filePair, "S-peer", true, { terminal: "t2", agent: "claude", repo: "alpha" });
  const serverPair = serve({ port: 0, env: { ...serveEnv, FEED_FILE: filePair }, exec: execPair, chat });
  try {
    await step("desktop 1440px: no radial switcher", async () => {
      const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
      await page.locator('[data-space-row="beta"]').waitFor();
      same(await page.locator("[data-radial]").count(), 0, "radial switchers on a desk");
      await page.context().close();
    });
    await step("phone 390px: single workspace shows radial dock for actions with 0 workspace capsules and visible Focus + Theme controls", async () => {
      const page = await open({ url: "http://127.0.0.1:" + serverLone.port, ...PHONE, colorScheme: "light", before: on("chat") });
      await page.locator("[data-here]").filter({ hasText: "Software factory" }).waitFor();
      await page.locator(DOCK).waitFor();
      same(await page.locator("[data-radial-cap]").count(), 0, "0 workspace pills for single repo");
      same(await page.locator("[data-cbox] [data-chat-focus-toggle], [data-composer] [data-chat-focus-toggle]").count(), 0, "no Focus toggle inside composer");
      await page.locator(DOCK).click();
      await fannedIs(page, true, "single-repo radial opens");
      await page.waitForTimeout(450);
      same(await actionsClear(page), { vis: true, inside: true, belowCaps: true, clearComposer: true, clearDock: true }, "single-repo radial actions geometry");
      same(await page.locator(ACTIONS + " [data-chat-focus-toggle]").innerText(), "Focus", "Focus label in single-repo actions");
      same(await page.locator(ACTIONS + " [data-radial-theme]").innerText(), "Dark", "Theme label in single-repo actions");
      await assertInkOnly(page, "390 single radial open");
      await page.screenshot({ path: join(out, "phone-radial-single-light.png") });
      await page.locator(ACTIONS + " [data-radial-theme]").click();
      same(await page.evaluate(() => document.documentElement.classList.contains("dark")), true, "radial Theme switches to dark");
      same(await page.locator(ACTIONS + " [data-radial-theme]").innerText(), "Light", "Theme label flips to Light");
      await page.locator(ACTIONS + " [data-radial-theme]").click();
      same(await page.evaluate(() => document.documentElement.classList.contains("dark")), false, "radial Theme switches back to light");
      for (const w of [375, 360, 320]) {
        await page.setViewportSize({ width: w, height: 700 });
        await page.waitForTimeout(250);
        await assertNoOverflow(page);
        same(await actionsClear(page), { vis: true, inside: true, belowCaps: true, clearComposer: true, clearDock: true }, w + "px single-repo radial actions clear");
      }
      await page.context().close();
    });
    await step("phone 390px: two workspaces rest as half-docked glass droplet at 65% height clear of composer; tap fans upper workspace arc + lower action group", async () => {
      const page = await open({ ...PHONE, colorScheme: "light", before: on("chat", "beta") });
      await page.locator(DOCK).waitFor();
      same(await page.locator("[data-radial-cap]").evaluateAll((els) => els.map((e) => e.dataset.radialCap)), ["alpha", "beta"], "capsules");
      await page.locator("[data-radial-alert]").waitFor();
      const rest = await page.evaluate(() => {
        const d = document.querySelector("[data-radial-dock]"), r = d.getBoundingClientRect(), glass = getComputedStyle(d, "::before"), a = document.querySelector("[data-radial-alert]").getBoundingClientRect();
        const box = document.querySelector("[data-composer]").getBoundingClientRect();
        return { left: Math.round(r.left + 3), cy: Math.round(r.top + r.height / 2), bottom: r.bottom, composer: box.top, blur: (glass.backdropFilter || glass.webkitBackdropFilter || "").includes("blur"), alert: [Math.round(a.width), a.left >= r.left && a.right <= innerWidth], vh: innerHeight };
      });
      same([rest.left, Math.abs(rest.cy - Math.round(rest.vh * 0.65)) <= 1, rest.bottom < rest.composer, rest.blur, rest.alert], [390 - 28, true, true, true, [6, true]], "the resting droplet");
      same(await page.locator("[data-radial-cap]").evaluateAll((els) => els.map((e) => getComputedStyle(e).visibility)), ["hidden", "hidden"], "capsules at rest");
      same(await page.locator(ACTIONS).evaluate((el) => getComputedStyle(el).visibility), "hidden", "actions hidden at rest");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 radial rest");
      await settle(page);
      await page.screenshot({ path: join(out, "phone-radial-rest-light.png") });
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned after a tap");
      await page.waitForTimeout(500);
      const fan = await page.evaluate(() => {
        const d = document.querySelector("[data-radial-dock]").getBoundingClientRect(), px = d.left + d.width / 2, py = d.top + d.height / 2;
        return { pivot: Math.round(px), caps: [...document.querySelectorAll("[data-radial-cap]")].map((el) => { const r = el.getBoundingClientRect(); return { cur: el.getAttribute("aria-current"), vis: getComputedStyle(el).visibility, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, left: r.right < px - 20, side: Math.abs(r.top + r.height / 2 - py) <= 2 ? 0 : Math.sign(r.top + r.height / 2 - py) }; }) };
      });
      same(fan, { pivot: 366, caps: [{ cur: null, vis: "visible", inside: true, left: true, side: -1 }, { cur: "true", vis: "visible", inside: true, left: true, side: 0 }] }, "the open upper-arc fan");
      same(await actionsClear(page), { vis: true, inside: true, belowCaps: true, clearComposer: true, clearDock: true }, "lower actions separated below arc and clear of composer/dock");
      same(await page.locator(ACTIONS + " [data-radial-theme]").innerText(), "Dark", "Theme action label visible");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 radial open");
      await page.screenshot({ path: join(out, "phone-radial-open-light.png") });
      for (const w of [375, 360, 320]) {
        await page.setViewportSize({ width: w, height: 700 });
        await page.waitForTimeout(250);
        await assertNoOverflow(page);
        same(await actionsClear(page), { vis: true, inside: true, belowCaps: true, clearComposer: true, clearDock: true }, w + "px two-zone radial clear");
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(250);
      await cap(page, "alpha").click();
      await scopeIs(page, "alpha");
      await fannedIs(page, false, "fanned after a switch");
      await page.locator("[data-here]").filter({ hasText: "Software factory" }).waitFor();
      await page.locator("[data-radial-alert]").waitFor({ state: "detached" });
      same(await cap(page, "alpha").getAttribute("aria-current"), "true", "alpha is current");
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned again");
      await page.mouse.click(40, 300);
      await fannedIs(page, false, "fanned after a tap on the page");
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned once more");
      await page.keyboard.press("Escape");
      await fannedIs(page, false, "fanned after Escape");
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned before the drawer");
      await page.evaluate(() => document.querySelector('[aria-label="Open workspaces"]').click());
      await page.getByRole("dialog").waitFor();
      await fannedIs(page, false, "fanned under the open drawer");
      await page.context().close();
    });
    await step("phone 390px: press the droplet and slide toward beta: beta lights up at 1.08x, alpha steps back, and the release switches", async () => {
      const page = await open({ ...PHONE, colorScheme: "light", before: on("chat", "alpha") });
      await page.locator(DOCK).waitFor();
      const d = await page.locator(DOCK).boundingBox(), x = d.x + d.width / 2, y = d.y + d.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 40, y, { steps: 4 });
      await page.mouse.move(x - 130, y, { steps: 8 });
      await page.waitForTimeout(400);
      same([await fanned(page), await cap(page, "beta").getAttribute("data-target"), await cap(page, "alpha").getAttribute("data-target")], [true, "", null], "the drag target");
      same([await scaleOf(cap(page, "beta")), await scaleOf(cap(page, "alpha"))], [1.08, 0.94], "target and receded scales");
      await assertInkOnly(page, "390 radial drag");
      await page.screenshot({ path: join(out, "phone-radial-drag-light.png") });
      await page.mouse.move(x - 120, y - 90, { steps: 6 });
      await page.waitForTimeout(250);
      same([await cap(page, "alpha").getAttribute("data-target"), await cap(page, "beta").getAttribute("data-target")], ["", null], "the target follows the thumb");
      await page.mouse.move(x - 130, y, { steps: 6 });
      await page.mouse.up();
      await scopeIs(page, "beta");
      await fannedIs(page, false, "fanned after the release");
      await page.locator("[data-here]").filter({ hasText: "beta" }).waitFor();
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 100, y + 90, { steps: 6 });
      await page.mouse.up();
      await fannedIs(page, false, "a slide down toward actions picks no workspace and folds back");
      await scopeIs(page, "beta");
      await page.context().close();
    });
    await step("phone 390px dark: the two-zone fan wears the dark glass, ink only; reduced motion drops every transition", async () => {
      const page = await open({ ...PHONE, colorScheme: "dark", theme: "dark", reducedMotion: "reduce", before: on("chat", "beta") });
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned in dark");
      same(await page.locator("[data-radial-cap]").first().evaluate((el) => [getComputedStyle(el).transitionDuration, getComputedStyle(el, "::before").transitionDuration].every((t) => t.split(",").every((s) => parseFloat(s) === 0))), true, "capsule transitions under reduced motion");
      same(await page.locator(ACTIONS).evaluate((el) => [getComputedStyle(el).transitionDuration, getComputedStyle(el, "::before").transitionDuration].every((t) => t.split(",").every((s) => parseFloat(s) === 0))), true, "actions transitions under reduced motion");
      same(await page.locator(ACTIONS + " [data-radial-theme]").innerText(), "Light", "dark mode Theme label");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 radial dark");
      await settle(page);
      await page.screenshot({ path: join(out, "phone-radial-open-dark.png") });
      await page.context().close();
    });
    for (const width of [390, 375]) await step("phone " + width + "px: two Leads in the only workspace are two capsules; a tap or a slide opens that Lead's Chat, Inbox and Threads; the red dot tells of the other Lead's question", async () => {
      const url = "http://127.0.0.1:" + serverPair.port;
      const rename = async (name) => { const r = await fetch(url + "/api/orch/rename", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ terminal: "t2", name }) }); if (!r.ok) throw new Error("rename: " + (await r.text())); };
      await rename("");
      const page = await open({ url, ...PHONE, viewport: { width, height: width === 390 ? 844 : 667 }, colorScheme: "light", before: on("pending", "alpha") });
      const chatOf = (t) => page.locator('[data-chat-mode="herdr"][data-orch="' + t + '"]').waitFor(), dot = page.locator("[data-radial-alert]");
      const caps = () => page.locator("[data-radial-cap]").evaluateAll((els) => els.map((e) => [e.dataset.radialCap, [...e.querySelectorAll(".rs-name, [data-radial-tag]")].map((x) => x.textContent).join(" "), e.getAttribute("aria-current"), e.querySelector(".dot").classList.contains("red")]));
      const idsAre = async (tab, sel, key, want) => {
        await page.locator('[data-dock] [data-tab="' + tab + '"]').click();
        const ids = () => page.locator(sel).evaluateAll((els, k) => els.map((e) => e.dataset[k]).sort().join(), key);
        for (const end = Date.now() + 5000; (await ids()) !== want && Date.now() < end;) await page.waitForTimeout(50);
        same(await ids(), want, tab);
      };
      const fan = async (want, what) => {
        await page.locator(DOCK).click();
        await fannedIs(page, true, what);
        await page.waitForTimeout(500);
        same(await caps(), want, what);
        await assertNoOverflow(page);
        same(await page.locator("[data-radial-cap]").evaluateAll((els) => els.every((e) => { const r = e.getBoundingClientRect(), tag = e.querySelector("[data-radial-tag]")?.getBoundingClientRect(); return getComputedStyle(e).visibility === "visible" && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && (!tag || tag.right <= r.right); })), true, what + ": capsules inside the screen");
        same(await actionsClear(page), { vis: true, inside: true, belowCaps: true, clearComposer: true, clearDock: true }, what + ": actions");
      };
      await dot.waitFor();
      await fan([["alpha:t1", "Software factory", "true", false], ["alpha:t2", "Software factory #2", null, true]], "the fan on t1");
      await assertInkOnly(page, width + " radial Leads");
      await page.screenshot({ path: join(out, "phone-radial-leads-" + width + ".png") });
      await cap(page, "alpha:t2").click();
      await chatOf("t2");
      await fannedIs(page, false, "fanned after the switch");
      await dot.waitFor({ state: "detached" });
      await assertNoOverflow(page);
      await idsAre("pending", "[data-pending-card]", "pendingCard", "PAIR-ASK");
      await idsAre("deliverables", "[data-stream-card]", "streamCard", "PAIR-SUB");
      await rename("RAG");
      await page.reload();
      await cap(page, "alpha:t2").filter({ hasText: "RAG" }).waitFor({ state: "attached" });
      await fan([["alpha:t1", "Software factory", null, false], ["alpha:t2", "RAG", "true", true]], "the fan on t2, named");
      await page.screenshot({ path: join(out, "phone-radial-leads-named-" + width + ".png") });
      await cap(page, "alpha:t1").click();
      await chatOf("t1");
      await dot.waitFor();
      await idsAre("deliverables", "[data-stream-card]", "streamCard", "PAIR-MAIN,PAIR-SUB");
      const d = await page.locator(DOCK).boundingBox(), x = d.x + d.width / 2, y = d.y + d.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 130, y, { steps: 8 });
      await page.mouse.up();
      await chatOf("t2");
      same(await page.evaluate(() => [localStorage.getItem("loomr.repo"), localStorage.getItem("loomr.orch.alpha")]), ["alpha", "t2"], "repo and Lead after the slide");
      await fannedIs(page, false, "fanned after the slide");
      await page.waitForTimeout(400);
      await page.locator(DOCK).click();
      await fannedIs(page, true, "fanned before the fold");
      await page.waitForTimeout(500);
      const fold = await page.evaluate(async () => {
        const dock = document.querySelector("[data-radial-dock]"), caps = [...document.querySelectorAll("[data-radial-cap]")], hits = new Set(), end = performance.now() + 450;
        const style = (k) => caps.map((c) => getComputedStyle(c)[k]);
        const open = style("pointerEvents");
        dock.click();
        await new Promise(requestAnimationFrame);
        const closing = [document.querySelector("[data-radial]").hasAttribute("data-open"), style("visibility"), style("pointerEvents")];
        while (performance.now() < end) {
          const r = dock.getBoundingClientRect();
          hits.add(dock.contains(document.elementFromPoint(Math.min(innerWidth - 2, r.left + r.width / 2), r.top + r.height / 2)));
          await new Promise(requestAnimationFrame);
        }
        return { open, closing, hits: [...hits] };
      });
      same(fold, { open: ["auto", "auto"], closing: [false, ["visible", "visible"], ["none", "none"]], hits: [true] }, "a press on the droplet while the capsules fold back over it");
      await page.context().close();
    });
  } finally { serverLone.stop(true); serverPair.stop(true); }
};

export const dock = async ({
  same, step, open, assertNoOverflow, assertInkOnly, assertAllWhite, settle, out, pickThenConfirm, freeWorker, copyLog, file, HC, MODFEED, helperOut, serveEnv,
  chat,
}) => {
  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const DOCK = "[data-radial-dock]", ACTIONS = "[data-radial-actions]";
  const onChat = (p) => p.addInitScript(() => localStorage.setItem("loomr.tab", "chat"));
  const selected = (p) => p.locator('[data-dock] [role="tab"][aria-selected="true"]').getAttribute("data-tab");
  const pillOver = (p) => p.evaluate(() => {
    const pill = document.querySelector("[data-dock] .pd-pill").getBoundingClientRect(), tab = document.querySelector('[data-dock] [role="tab"][aria-selected="true"]').getBoundingClientRect();
    return Math.abs(pill.left + pill.width / 2 - (tab.left + tab.width / 2)) <= 2;
  });
  const pick = async (p, name, panel) => {
    await p.locator("[data-dock]").getByRole("tab", { name }).click();
    await panel.waitFor();
    await p.waitForTimeout(450);
    same(await pillOver(p), true, "the lit pill under " + name);
  };
  const setRadialOpen = async (p, want) => {
    const cur = await p.locator("[data-radial]").evaluate((el) => el.hasAttribute("data-open"));
    if (cur !== want) await p.locator(DOCK).click();
    await p.waitForFunction((w) => document.querySelector("[data-radial]")?.hasAttribute("data-open") === w, want, { timeout: 3000 });
    await p.waitForTimeout(want ? 400 : 250);
  };
  await step("phone 390px: a narrow glass dock at the bottom (Chat | Inbox | Threads, 42-46px tall) with a round Outline key of the same glass on its right, in the lower half, under the composer and the last message, clear of the radial droplet", async () => {
    const page = await open({ ...PHONE, colorScheme: "light", before: onChat });
    try {
      await page.locator("[data-dock]").waitFor();
      await page.locator("[data-radial-dock]").waitFor();
      await page.locator("[data-composer]").waitFor();
      same(await page.locator('[data-dock] [role="tab"]').evaluateAll((els) => els.map((e) => [e.dataset.tab, e.innerText.trim()])), [["chat", "Chat"], ["pending", "Inbox"], ["deliverables", "Threads"]], "the dock's tabs");
      same(await page.locator('[data-dock] [role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").replace(/\d+/, "N"))), ["Chat", "Inbox, N pending", "Threads"], "the dock's tab names");
      same(await selected(page), "chat", "the selected tab");
      const g = await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect();
        const bar = box('[data-dock] [role="tablist"]'), key = box("[data-dock] [data-outline-open]"), composer = box("[data-composer]");
        const view = box('section[aria-label="Lead chat"] [data-scroll-viewport]'), drop = box("[data-radial-dock]"), dot = box("[data-dock-alert]"), ico = document.querySelector('[data-dock] [data-tab="pending"] svg').getBoundingClientRect();
        const glass = (s) => { const cs = getComputedStyle(document.querySelector(s), "::before"); return (cs.backdropFilter || cs.webkitBackdropFilter || "").includes("blur"); };
        const apart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        return {
          bar: [bar.height >= 42 && bar.height <= 46, Math.round(key.width) === Math.round(key.height) && key.height >= 42 && key.height <= 46, key.left >= bar.right, Math.abs(key.top + key.height / 2 - (bar.top + bar.height / 2)) <= 1],
          lower: bar.top > innerHeight / 2 && bar.bottom <= innerHeight && key.right <= innerWidth,
          clear: [composer.bottom <= bar.top, view.bottom <= bar.top, apart(drop, bar), apart(drop, key)],
          glass: [glass('[data-dock] [role="tablist"]'), glass("[data-dock] [data-outline-open]")],
          dot: [Math.round(dot.width), dot.left + dot.width / 2 > ico.left + ico.width / 2, dot.top + dot.height / 2 < ico.top + ico.height / 2],
        };
      });
      same(g, { bar: [true, true, true, true], lower: true, clear: [true, true, true, true], glass: [true, true], dot: [6, true, true] }, "the dock's geometry");
      same(await pillOver(page), true, "the lit pill under Chat");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 dock");
      await assertAllWhite(page, "390 dock");
      await settle(page);
      await page.screenshot({ path: join(out, "phone-dock-chat-light.png") });
      await pick(page, /Inbox/, page.locator('[data-panel="pending"]'));
      same(await selected(page), "pending", "after a tap on Inbox");
      await page.screenshot({ path: join(out, "phone-dock-inbox-light.png") });
      await pick(page, /Threads/, page.locator('[data-panel="deliverables"]'));
      same(await selected(page), "deliverables", "after a tap on Threads");
      await pick(page, /Chat/, page.locator("[data-composer]"));
      same(await selected(page), "chat", "back on Chat");
      await assertNoOverflow(page);
      for (const w of [375, 360, 320]) {
        await page.setViewportSize({ width: w, height: 700 });
        await assertNoOverflow(page);
        same(await page.locator("[data-dock]").evaluate((el) => [...el.querySelectorAll(".pd-lbl")].every((l) => l.scrollWidth <= l.clientWidth) && el.getBoundingClientRect().right <= innerWidth), true, w + "px: the dock's labels whole");
      }
      await page.screenshot({ path: join(out, "phone-320-dock.png") });
    } finally { await page.context().close(); }
  });
  await step("phone 390px: the round key opens the Outline and closes it again; a tab tapped over the Outline closes it into that tab", async () => {
    const page = await open({ ...PHONE, colorScheme: "light", before: onChat });
    try {
      const key = page.locator("[data-dock] [data-outline-open]");
      await key.tap();
      await page.locator('[data-outline="phone"]').waitFor();
      same(await key.getAttribute("aria-pressed"), "true", "the key while the Outline is open");
      same(await page.locator("[data-dock]").isVisible(), true, "the dock over the Outline");
      await assertNoOverflow(page);
      await page.screenshot({ path: join(out, "phone-dock-outline-light.png") });
      await key.tap();
      await page.locator('[data-outline="phone"]').waitFor({ state: "detached" });
      same(await key.getAttribute("aria-pressed"), "false", "the key once the Outline closed");
      await key.tap();
      await page.locator('[data-outline="phone"]').waitFor();
      await page.locator("[data-dock]").getByRole("tab", { name: /Inbox/ }).tap();
      await page.locator('[data-outline="phone"]').waitFor({ state: "detached" });
      await page.locator('[data-panel="pending"]').waitFor();
      same(await selected(page), "pending", "the tab tapped over the Outline");
    } finally { await page.context().close(); }
  });
  await step("phone 390px top bar: the menu on the left, the Loomr logo centred with the workspace beside it, Settings on the right; no tabs and no Outline up there", async () => {
    const page = await open({ ...PHONE, colorScheme: "light", before: onChat });
    try {
      const bar = page.locator("[data-topbar]");
      await bar.locator('[role="img"][aria-label="Loomr"]').waitFor();
      const t = await bar.evaluate((el) => {
        const r = (s) => el.querySelector(s).getBoundingClientRect(), logo = r('[role="img"][aria-label="Loomr"]'), here = r("[data-here]"), menu = r('[aria-label="Open workspaces"]'), gear = r('[aria-label="Settings"]');
        const group = (Math.min(logo.left, here.left) + Math.max(logo.right, here.right)) / 2;
        return { centred: Math.abs(group - innerWidth / 2) <= 2, order: menu.right <= logo.left && here.right <= gear.left, row: [menu, logo, gear].every((b) => Math.abs(b.top + b.height / 2 - (menu.top + menu.height / 2)) <= 1), tabs: el.querySelectorAll('[role="tab"], [data-outline-open]').length, tall: Math.round(el.getBoundingClientRect().height) };
      });
      same(t, { centred: true, order: true, row: true, tabs: 0, tall: 52 }, "the top bar");
      same(await page.locator('[role="tablist"]').count(), 1, "tablists on a phone (the dock's alone)");
      for (const w of [320, 390]) { await page.setViewportSize({ width: w, height: 760 }); await assertNoOverflow(page); }
    } finally { await page.context().close(); }
  });
  await step("phone 390px dark: the dock wears the dark glass, ink only; reduced motion stills the pill", async () => {
    const page = await open({ ...PHONE, colorScheme: "dark", theme: "dark", reducedMotion: "reduce", before: onChat });
    try {
      await page.locator("[data-dock]").waitFor();
      same(await page.locator("[data-dock] .pd-pill").evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)), 0, "the pill's transition under reduced motion");
      await assertInkOnly(page, "390 dock dark");
      await settle(page);
      await page.screenshot({ path: join(out, "phone-dock-chat-dark.png") });
      await page.locator("[data-dock]").getByRole("tab", { name: /Inbox/ }).click();
      await page.locator('[data-panel="pending"]').waitFor();
      await settle(page);
      await page.screenshot({ path: join(out, "phone-dock-inbox-dark.png") });
    } finally { await page.context().close(); }
  });
  await step("phone 390px: Focus lives in RadialSwitcher [data-radial-actions] (never Composer), shows hidden count & resting dock cue, persists across tab switch, resets on reload, zero overflow at 320/360/375/390", async () => {
    const page = await open({ ...PHONE, colorScheme: "light", before: onChat });
    try {
      const chatTab = page.locator('[data-dock] [data-tab="chat"]');
      const focusBtn = page.locator(ACTIONS + " [data-chat-focus-toggle]");
      const themeBtn = page.locator(ACTIONS + " [data-radial-theme]");
      const pane = page.locator('section[aria-label="Lead chat"]');
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      await pane.getByText("Worked 50s").waitFor();
      await pane.locator("[data-chat-card]").first().waitFor();
      same(await page.locator("[data-cbox] [data-chat-focus-toggle], [data-composer] [data-chat-focus-toggle]").count(), 0, "Focus toggle removed from Composer");
      same(await page.locator(DOCK).getAttribute("data-focus-on"), null, "resting dock has no focus cue initially");

      await chatTab.click();
      same(await pane.locator('[data-quiet="quiet-tl1"]').isVisible(), true, "tapping active Chat tab does not toggle Focus");
      same(await chatTab.innerText(), "Chat", "Chat tab label stays Chat");

      await setRadialOpen(page, true);
      same(await focusBtn.isVisible(), true, "Focus button visible inside [data-radial-actions]");
      same(await themeBtn.isVisible(), true, "Theme button visible inside [data-radial-actions]");
      same(await focusBtn.innerText(), "Focus", "Focus explicit label");
      same(await themeBtn.innerText(), "Dark", "Theme explicit label");
      same(await focusBtn.getAttribute("aria-pressed"), "false", "aria-pressed false initially");
      same(await focusBtn.getAttribute("aria-label"), "Focus: hide background updates", "default aria-label");
      same(await focusBtn.getAttribute("title"), "Focus: hide background updates", "default title");
      same(await focusBtn.locator("circle").count(), 1, "hollow ring icon initially");
      same(await focusBtn.locator("[data-focus-hidden]").count(), 0, "no hidden count initially");

      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor({ state: "detached" });
      same(await focusBtn.getAttribute("aria-pressed"), "true", "aria-pressed true when Focus active");
      same(await focusBtn.getAttribute("aria-label"), "Focus on \u00b7 show all", "active aria-label");
      same(await focusBtn.getAttribute("title"), "Focus on \u00b7 show all", "active title");
      same(await focusBtn.locator("circle").count(), 2, "double ring + dot icon when Focus active");
      const hidden = Number(await focusBtn.locator("[data-focus-hidden]").innerText());
      same(hidden >= 3, true, "hidden count badge reflects hidden bg rows: " + hidden);
      same(await page.locator(DOCK).getAttribute("data-focus-on"), "true", "radial dock carries data-focus-on=true");
      same(await chatTab.innerText(), "Chat", "PhoneDock Chat tab stays pure nav");
      same(await pane.getByText("O-WEB 现在进展怎么样？").isVisible(), true, "human row visible in Focus");
      same(await pane.getByText("是的，右侧差 1px").isVisible(), true, "human-turn assistant reply visible in Focus");
      same(await pane.locator('[data-quiet="quiet-tl0"]').isVisible(), true, "human-turn tool quiet chip visible in Focus");
      same(await pane.getByText("Worked 50s").count(), 0, "background footer hidden in Focus");
      same((await pane.locator("[data-chat-card]").count()) > 0, true, "bottom pending cards stay visible in Focus");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 radial focus open");
      await assertAllWhite(page, "390 radial focus open");
      await settle(page);
      await page.waitForTimeout(220);
      await page.screenshot({ path: join(out, "phone-dock-focus-light.png") });
      for (const w of [375, 360, 320]) {
        await page.setViewportSize({ width: w, height: 700 });
        await page.waitForTimeout(200);
        await assertNoOverflow(page);
        same(await focusBtn.isVisible(), true, w + "px: Focus action visible");
        same(await themeBtn.isVisible(), true, w + "px: Theme action visible");
        same(await page.locator("[data-dock]").evaluate((el) => [...el.querySelectorAll(".pd-lbl")].every((l) => l.scrollWidth <= l.clientWidth) && el.getBoundingClientRect().right <= innerWidth), true, w + "px: dock labels whole");
      }
      await page.screenshot({ path: join(out, "phone-320-dock-focus.png") });
      await page.setViewportSize({ width: 390, height: 844 });

      await setRadialOpen(page, false);
      same(await page.locator(DOCK).getAttribute("data-focus-on"), "true", "resting radial dock keeps data-focus-on=true");
      same(await page.locator(DOCK + " .rs-glyph").evaluate((el) => parseFloat(getComputedStyle(el, "::before").opacity)), 1, "resting .rs-glyph inner dot lit");

      await page.locator("[data-dock]").getByRole("tab", { name: /Inbox/ }).click();
      await page.locator('[data-panel="pending"]').waitFor();
      await chatTab.click();
      await pane.locator("[data-composer]").waitFor();
      same(await page.locator(DOCK).getAttribute("data-focus-on"), "true", "returning to Chat keeps Focus resting cue");
      same(await pane.locator('[data-quiet="quiet-tl1"]').count(), 0, "bg rows stay hidden on return to Chat");

      await setRadialOpen(page, true);
      same(await focusBtn.getAttribute("aria-pressed"), "true", "returning to Chat keeps Focus on");
      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      same(await focusBtn.getAttribute("aria-pressed"), "false", "second Focus button click turns Focus off");
      same(await focusBtn.locator("[data-focus-hidden]").count(), 0, "hidden count cleared");
      same(await page.locator(DOCK).getAttribute("data-focus-on"), null, "resting focus cue cleared");
      same(await pane.getByText("Worked 50s").isVisible(), true, "background footer restored");

      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor({ state: "detached" });
      await page.reload();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      same(await page.locator(DOCK).getAttribute("data-focus-on"), null, "Focus is not persisted across reload");
      await setRadialOpen(page, true);
      same(await focusBtn.getAttribute("aria-pressed"), "false", "Focus toggle is off after reload");
    } finally { await page.context().close(); }
  });
  await step("phone 390px: the Inbox dot goes once no card waits", async () => {
    const page = await open({ ...PHONE, colorScheme: "light" });
    try {
      await page.locator("[data-dock]").getByRole("tab", { name: /Inbox/ }).click();
      await page.locator("[data-dock-alert]").waitFor();
      await pickThenConfirm(page.locator('[data-pending-card="WEB-DIST"]'), /提交 web\/dist\/index.html/);
      await page.getByText(/Delivered → WEB-DIST/).waitFor();
      await pickThenConfirm(page.locator('[data-pending-card="WEB-GPU"]'), /先不上常驻 GPU/);
      await page.getByText(/Delivered → WEB-GPU/).waitFor();
      await page.locator('[data-stuck-card="t6"]').waitFor();
      freeWorker();
      await page.getByText("No pending decisions").waitFor();
      await page.locator("[data-dock-alert]").waitFor({ state: "detached" });
      same(await page.locator('[data-dock] [data-tab="pending"]').getAttribute("aria-label"), "Inbox", "the Inbox tab with nothing waiting");
    } finally { await page.context().close(); }
  });
  await step("phone 390px dark: radial Focus + Theme actions and resting cue stay ink-only with zero overflow", async () => {
    const page = await open({ ...PHONE, colorScheme: "dark", theme: "dark", before: onChat });
    try {
      const focusBtn = page.locator(ACTIONS + " [data-chat-focus-toggle]");
      const themeBtn = page.locator(ACTIONS + " [data-radial-theme]");
      const pane = page.locator('section[aria-label="Lead chat"]');
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      await setRadialOpen(page, true);
      same(await themeBtn.innerText(), "Light", "dark mode Theme label");
      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor({ state: "detached" });
      same(await focusBtn.getAttribute("aria-pressed"), "true", "dark Focus active");
      same(Number(await focusBtn.locator("[data-focus-hidden]").innerText()) >= 3, true, "dark hidden count visible");
      same(await page.locator(DOCK).getAttribute("data-focus-on"), "true", "dark dock focus cue");
      await assertNoOverflow(page);
      await assertInkOnly(page, "390 radial focus dark");
      await settle(page);
      await page.waitForTimeout(220);
      await page.screenshot({ path: join(out, "phone-dock-focus-dark.png") });
    } finally { await page.context().close(); }
  });
  await step("phone 390px: all-background feed shows empty hint with Show all; decision notes stay visible; sending in Focus stays visible", async () => {
    const runWith = async (initial, fn) => {
      const fdir = mkdtempSync(join(tmpdir(), "loomr-focus-")), ffile = join(fdir, "loomr.db");
      copyLog(file, ffile);
      setRole(ffile, "S-guard", true, { terminal: "t1", agent: "antigravity", repo: "alpha" });
      let rows = [...initial];
      const focusHc = { terminals: HC.terminals.filter((t) => t.address === "t1" || t.parent === "t1") };
      const focusExec = async (cmd) => {
        if (cmd[0] === MODFEED && cmd[1] === "feed") return helperOut("feed", { type: "log", agent: "claude", path: "/fake/focus/session.jsonl" }, ...rows.map((r) => ({ type: "row", ...r })));
        if (cmd[0] === MODFEED && cmd[1] === "version") return helperOut("version", { type: "version", commands: ["version", "feed", "send"] });
        if (cmd[0] === "hc" && cmd[1] === "send") { rows = [...rows, { id: "hu" + rows.length, k: "user", text: cmd[3], ts: rows.length + 1 }]; return { code: 0, stdout: "", stderr: "" }; }
        if (cmd[0] === "hc" && cmd[1] === "ls") return { code: 0, stdout: JSON.stringify(focusHc), stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      };
      const fserver = serve({ port: 0, env: { ...serveEnv, FEED_FILE: ffile }, exec: focusExec, chat });
      const page = await open({ ...PHONE, url: "http://127.0.0.1:" + fserver.port, colorScheme: "light", before: onChat });
      try { await fn(page); } finally { await page.context().close(); fserver.stop(true); rmSync(fdir, { recursive: true, force: true }); }
    };
    await runWith([
      { id: "bn1", k: "user", text: "<loomr> X-1 evidence ready (ok)", ts: 1 },
      { id: "ba1", k: "assistant", text: "X-1 logged.", ts: 2 },
      { id: "bf1", k: "footer", text: "12:00 · bg only" },
    ], async (page) => {
      const focusBtn = page.locator(ACTIONS + " [data-chat-focus-toggle]");
      const pane = page.locator('section[aria-label="Lead chat"]');
      await pane.getByText("X-1 logged.").waitFor();
      await setRadialOpen(page, true);
      await focusBtn.click();
      const empty = pane.locator("[data-focus-empty]");
      await empty.waitFor();
      same(await focusBtn.locator("[data-focus-hidden]").innerText(), "3", "hidden count equals all 3 folded bg rows");
      await setRadialOpen(page, false);
      same((await empty.innerText()).replace(/\s+/g, " ").trim(), "Only background updates here Show all", "empty hint text");
      const oneLine = (el) => el.scrollWidth <= el.clientWidth + 1 && el.querySelector("span").getBoundingClientRect().height <= 24 && el.querySelector("button").getBoundingClientRect().height <= 36;
      same(await empty.evaluate(oneLine), true, "390px: empty hint on one line");
      await page.setViewportSize({ width: 320, height: 700 });
      await assertNoOverflow(page);
      same(await empty.evaluate(oneLine), true, "320px: empty hint on one line");
      await page.setViewportSize({ width: 390, height: 844 });
      await pane.locator("[data-focus-show-all]").click();
      await pane.getByText("X-1 logged.").waitFor();
      same(await page.locator(DOCK).getAttribute("data-focus-on"), null, "Show all turns Focus off");

      await setRadialOpen(page, true);
      await focusBtn.click();
      await empty.waitFor();
      await setRadialOpen(page, false);
      await pane.locator("[data-composer]").fill("Hello from Focus");
      await pane.locator("[data-composer]").press("Enter");
      await pane.getByText("Hello from Focus").waitFor();
      same(await empty.count(), 0, "empty hint gone after sending");
      same(await pane.getByText("X-1 logged.").count(), 0, "background row stays hidden after sending");
    });
    await runWith([
      { id: "bg1", k: "user", text: "<loomr> Y-1 evidence ready (ok)", ts: 1 },
      { id: "bga1", k: "assistant", text: "Y-1 background only.", ts: 2 },
      { id: "dn1", k: "user", text: "<loomr> Z-1 BLOCKED:needs_input (A or B?)", ts: 3 },
      { id: "dna1", k: "assistant", text: "Z-1 needs your decision.", ts: 4 },
    ], async (page) => {
      const focusBtn = page.locator(ACTIONS + " [data-chat-focus-toggle]");
      const pane = page.locator('section[aria-label="Lead chat"]');
      await pane.getByText("Y-1 background only.").waitFor();
      await setRadialOpen(page, true);
      await focusBtn.click();
      await pane.getByText("Y-1 background only.").waitFor({ state: "detached" });
      same(await focusBtn.locator("[data-focus-hidden]").innerText(), "2", "hidden count equals 2 bg rows while BLOCKED stays visible");
      same(await pane.getByText("Z-1 needs your decision.").isVisible(), true, "BLOCKED decision turn stays visible in Focus");
    });
  });
  await step("desktop 1440px and 1080px: no radial or phone dock; Focus pill sits cleanly in Chat header outside Composer", async () => {
    const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    try {
      const pane = page.locator('section[aria-label="Lead chat"]');
      const focusBtn = pane.locator("[data-chat-bar] [data-chat-focus-toggle]");
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      for (const w of [1440, 1080]) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.locator("[data-composer]").waitFor();
        same(await page.locator("[data-dock], [data-topbar], [data-radial]").count(), 0, w + "px: phone chrome and radial absent on desktop");
        same(await page.locator("[data-cbox] [data-chat-focus-toggle], [data-composer] [data-chat-focus-toggle]").count(), 0, w + "px: no Focus toggle inside Composer");
        same(await page.locator('[role="tablist"]').last().locator('[role="tab"]').evaluateAll((els) => els.map((e) => e.dataset.tab).join(" ")), "pending deliverables outline", w + "px: the rail's tabs");
        same(await page.locator("[data-composer]").evaluate((el) => getComputedStyle(el.closest("[data-composer-foot]")).paddingBottom), "18px", w + "px: the composer's foot");
        same(await focusBtn.isVisible(), true, w + "px: Focus pill visible in Chat header");
        same(await focusBtn.innerText(), "Focus", w + "px: Focus pill label");
        await assertNoOverflow(page);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor({ state: "detached" });
      same(await focusBtn.getAttribute("aria-pressed"), "true", "desktop Focus active");
      same(await focusBtn.locator("circle").count(), 2, "desktop active Focus icon has 2 circles");
      same(Number(await focusBtn.locator("[data-focus-hidden]").innerText()) >= 3, true, "desktop hidden count shown");
      same(await pane.getByText("O-WEB 现在进展怎么样？").isVisible(), true, "desktop human row visible");
      await assertInkOnly(page, "1440 header focus");
      await assertAllWhite(page, "1440 header focus");
      await assertNoOverflow(page);
      await settle(page);
      await page.waitForTimeout(220);
      await page.screenshot({ path: join(out, "desktop-focus-light.png") });
      await focusBtn.click();
      await pane.locator('[data-quiet="quiet-tl1"]').waitFor();
      same(await focusBtn.getAttribute("aria-pressed"), "false", "desktop Focus toggled back off");
    } finally { await page.context().close(); }
  });
};
