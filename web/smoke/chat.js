import { join } from "node:path";
import { PENDING_TTL_MS } from "../src/orch.js";
import { readPrompts, writePrompts } from "../../cli/prompts.js";

export const scroll = async ({ open, step, ORCH_ROWS, chatGeo, same, out, fault, sends, assertNoOverflow }) => {
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const chatPane = page.locator('section[aria-label="Lead chat"]');
  await step("sticky bottom + jump pill: new rows follow only at the bottom; reading back up is never pulled down, a ↓ pill jumps to the latest; each capsule keeps its scroll", async () => {
    const vp = chatPane.locator("[data-scroll-viewport]");
    const n0 = ORCH_ROWS.t1.length;
    // Earlier steps scrolled messages into view (Quote, pictures): start from the latest.
    await page.waitForFunction(() => { const v = document.querySelector('section[aria-label="Lead chat"] [data-scroll-viewport]'); return document.querySelector("[data-jump-bottom]") || v.scrollHeight - v.scrollTop - v.clientHeight < 4; });
    if (await chatPane.locator("[data-jump-bottom]").count()) await chatPane.locator("[data-jump-bottom]").click();
    await page.waitForFunction(() => { const v = document.querySelector('section[aria-label="Lead chat"] [data-scroll-viewport]'); return v.scrollHeight - v.scrollTop - v.clientHeight < 4; });
    for (let i = 0; i < 14; i++) ORCH_ROWS.t1.push({ id: "fill" + i, k: "assistant", text: "滚动填充第 " + i + " 段：" + "这一段只为让对话足够长，好检验吸底与跳底。".repeat(4), ts: 100 + i });
    await chatPane.getByText("滚动填充第 13 段").waitFor();
    await page.waitForTimeout(300);
    let g = await chatGeo(page);
    if (g.gap > 4) throw new Error("new rows at the bottom did not follow: gap " + g.gap);
    if (await chatPane.locator("[data-jump-bottom]").count()) throw new Error("jump pill shown while at the bottom");
    await vp.hover();
    await page.mouse.wheel(0, -2400);
    await chatPane.locator("[data-jump-bottom]").waitFor();
    await page.waitForTimeout(200);
    const up = await chatGeo(page);
    if (up.gap < 400) throw new Error("wheel up did not leave the bottom: gap " + up.gap);
    ORCH_ROWS.t1.push({ id: "fill-late", k: "assistant", text: "上翻时到达的新消息：不应把人拽回底部", ts: 200 });
    await chatPane.getByText("上翻时到达的新消息").waitFor();
    await page.waitForTimeout(500);
    g = await chatGeo(page);
    if (Math.abs(g.top - up.top) > 2) throw new Error("a new row pulled the reader down: " + up.top + " → " + g.top);
    await chatPane.locator("[data-jump-bottom]").waitFor();
    const pill = await chatPane.locator("[data-jump-bottom]").boundingBox(), box = await vp.boundingBox();
    if (pill.x + pill.width > box.x + box.width || pill.y + pill.height > box.y + box.height || pill.x < box.x + box.width / 2) throw new Error("jump pill not at the viewport's bottom right");
    if ((await chatPane.locator("[data-jump-bottom]").getAttribute("aria-label")) !== "Jump to latest") throw new Error("jump pill unlabeled");
    await chatPane.locator("[data-jump-bottom]").click();
    await chatPane.locator("[data-jump-bottom]").waitFor({ state: "detached" });
    await page.waitForFunction(() => { const v = document.querySelector('section[aria-label="Lead chat"] [data-scroll-viewport]'); return v.scrollHeight - v.scrollTop - v.clientHeight < 4; });
    // Scroll memory: read t1 halfway up, visit t2 (its own position: the bottom), come back to the same place.
    await vp.hover();
    await page.mouse.wheel(0, -900);
    await chatPane.locator("[data-jump-bottom]").waitFor();
    await page.waitForTimeout(250);
    const kept = await chatGeo(page);
    await chatPane.locator('[data-orch-pick="t2"]').click();
    await chatPane.getByText("t2 的独立会话").waitFor();
    await page.waitForTimeout(300);
    if ((await chatGeo(page)).gap > 4) throw new Error("t2 did not open at its latest message");
    await chatPane.locator('[data-orch-pick="t1"]').click();
    await chatPane.getByText("上翻时到达的新消息").waitFor();
    await page.waitForFunction((top) => Math.abs(document.querySelector('section[aria-label="Lead chat"] [data-scroll-viewport]').scrollTop - top) <= 2, kept.top, { timeout: 5000 })
      .catch(async () => { throw new Error("t1 scroll not restored: " + kept.top + " → " + (await chatGeo(page)).top); });
    await chatPane.locator("[data-jump-bottom]").waitFor();
    await chatPane.locator("[data-jump-bottom]").click();
    await chatPane.locator("[data-jump-bottom]").waitFor({ state: "detached" });
    // The Inbox | Threads column keeps its own position per tab.
    const board = page.locator('[role="tabpanel"]').locator("xpath=..");
    await page.getByRole("tab", { name: /Threads/ }).click();
    await page.locator('[data-deliverable-group="live"]').waitFor();
    const room = await board.evaluate((v) => v.scrollHeight - v.clientHeight);
    if (room > 40) {
      await board.evaluate((v) => v.scrollTo({ top: 40 }));
      await page.waitForTimeout(150);
      await page.getByRole("tab", { name: /Inbox/ }).click();
      await page.locator("[data-pending-card]").first().waitFor();
      await page.getByRole("tab", { name: /Threads/ }).click();
      await page.waitForFunction(() => Math.abs(document.querySelector('[role="tabpanel"]').parentElement.scrollTop - 40) <= 2, null, { timeout: 5000 });
    }
    await page.getByRole("tab", { name: /Inbox/ }).click();
    ORCH_ROWS.t1.splice(n0);
    await chatPane.getByText("滚动填充第 0 段").waitFor({ state: "detached" });
  });
  await step("message index: a list button above the pill opens Messages (newest first, yours bold, the Lead's indented); a pick puts the row 16px from the top and it stays there while rows arrive below and the oldest leave; a row that leaves the window leaves the list; nothing is stored", async () => {
    const vp = chatPane.locator("[data-scroll-viewport]"), button = chatPane.locator("[data-jump-index]"), pill = chatPane.locator("[data-jump-bottom]");
    const sheet = page.getByRole("dialog", { name: "Messages", exact: true }), line = (id) => sheet.locator('[data-index-row="' + id + '"]');
    const at = (h, m) => new Date(2026, 11, 11, h, m).getTime();
    const rows = ORCH_ROWS.t1, before = [...rows], stored = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
    const atEnd = () => page.waitForFunction(() => { const v = document.querySelector('section[aria-label="Lead chat"] [data-scroll-viewport]'); return v.scrollHeight - v.scrollTop - v.clientHeight < 4; });
    const topOf = (id) => vp.evaluate((v, id) => v.querySelector('[data-quote-row="' + id + '"]').closest("[data-row]").getBoundingClientRect().top - v.getBoundingClientRect().top, id);
    const near = (got, want, what) => { if (!(Math.abs(got - want) <= 2)) throw new Error(what + ": " + want + " → " + got); };
    const up = async () => { await vp.hover(); await page.mouse.wheel(0, -900); await button.waitFor(); await page.waitForTimeout(250); await page.evaluate(() => Promise.all([...document.querySelectorAll("[data-jump-index], [data-jump-bottom]")].flatMap((el) => el.getAnimations()).map((a) => a.finished))); };
    const writes = [], onRequest = (r) => { if (r.method() !== "GET") writes.push(r.method() + " " + r.url()); };
    try {
      for (let i = 0; i < 16; i++) rows.push({ id: "ix" + i, k: i % 2 ? "assistant" : "user", text: "索引第 " + i + " 条。" + "正文只为让对话足够长。".repeat(24), ts: at(16, 10 + i) });
      await chatPane.getByText("索引第 15 条").waitFor();
      await atEnd();
      if (await button.count()) throw new Error("index button shown at the bottom");
      const kept = await stored();
      page.on("request", onRequest);
      await up();
      const b = await button.boundingBox(), p = await pill.boundingBox();
      if (b.x !== p.x || b.width !== p.width || b.y + b.height > p.y) throw new Error("the index button is not right above the pill: " + JSON.stringify([b, p]));
      await button.click();
      await sheet.waitFor();
      const got = await sheet.locator("[data-index-row]").evaluateAll((els) => els.map((e) => { const s = getComputedStyle(e); return { id: e.dataset.indexRow, mine: e.dataset.mine === "true", text: e.innerText.replace(/\s+/g, " ").trim(), anchor: e.querySelector("[data-index-anchor]").textContent, weight: Number(s.fontWeight), pad: parseFloat(s.paddingLeft) }; }));
      same(got.slice(0, 3).map((l) => [l.id, l.text]), [["ix15", "16:25 索引第 15 条"], ["ix14", "16:24 索引第 14 条"], ["ix13", "16:23 索引第 13 条"]], "the newest lines");
      same(got.map((l) => l.id), await chatPane.locator("[data-quote-row]").evaluateAll((els) => els.map((e) => e.dataset.quoteRow).reverse()), "the lines against the messages shown");
      const mine = got.filter((l) => l.mine), lead = got.filter((l) => !l.mine);
      if (!mine.length || !lead.length || Math.min(...mine.map((l) => l.weight)) <= Math.max(...lead.map((l) => l.weight)) || Math.max(...mine.map((l) => l.pad)) >= Math.min(...lead.map((l) => l.pad))) throw new Error("yours are not bold, or the Lead's not indented");
      if (got.some((l) => Array.from(l.anchor).length > 40)) throw new Error("an anchor is over 40 characters");
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, "chat-message-index.png") });

      await line("ix4").click();
      await sheet.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      const top = await topOf("ix4");
      near(top, 16, "the picked row's top");
      for (let i = 16; i < 19; i++) rows.push({ id: "ix" + i, k: "assistant", text: "索引第 " + i + " 条，跳转后到达", ts: at(16, 10 + i) });
      await chatPane.getByText("索引第 18 条").waitFor();
      await page.waitForTimeout(400);
      near(await topOf("ix4"), top, "new rows moved the picked row");
      const oldest = rows.filter((r) => r.k === "user" || r.k === "assistant")[0].id;
      const tall = (await chatGeo(page)).top;
      rows.splice(0, rows.findIndex((r) => r.id === "ix1"));
      await chatPane.locator('[data-quote-row="' + oldest + '"]').waitFor({ state: "detached" });
      await page.waitForTimeout(400);
      if (tall - (await chatGeo(page)).top < 100) throw new Error("the oldest rows left without changing the height above");
      near(await topOf("ix4"), top, "the oldest rows leaving moved the picked row");

      await button.click();
      await line("ix1").waitFor();
      rows.shift();
      await line("ix1").waitFor({ state: "detached" });
      if (!(await sheet.isVisible()) || !(await line("ix2").count())) throw new Error("a row leaving the window took more than its own line");
      // The page patches the list and the chat in one render, so a pick of a lost row is staged: its message can no longer be found.
      await chatPane.locator('[data-quote-row="ix9"]').evaluate((e) => { e.dataset.quoteRow = "gone"; });
      const still = (await chatGeo(page)).top;
      await line("ix9").click();
      await sheet.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      near((await chatGeo(page)).top, still, "picking a lost row scrolled the chat");

      // The newest row cannot reach the top; it still holds its place, and the chat does not go back to following.
      await button.click();
      await line("ix18").click();
      await sheet.waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      const low = await topOf("ix18");
      for (let i = 19; i < 22; i++) rows.push({ id: "ix" + i, k: "assistant", text: "索引第 " + i + " 条。" + "再来一段。".repeat(60), ts: at(16, 10 + i) });
      await chatPane.getByText("索引第 21 条").waitFor();
      await page.waitForTimeout(400);
      near(await topOf("ix18"), low, "new rows moved the newest picked row");
      await up();
      await pill.click();
      await pill.waitFor({ state: "detached" });
      await button.waitFor({ state: "detached" });
      await atEnd();
      rows.push({ id: "ix22", k: "assistant", text: "回到底部后继续跟随。" + "再来一段。".repeat(60), ts: at(16, 40) });
      await chatPane.getByText("回到底部后继续跟随").waitFor();
      await atEnd();
      same(await stored(), kept, "localStorage after using the index");
      same(writes, [], "requests that write, sent by the index");

      rows.splice(0, rows.length, ...Array.from({ length: 80 }, (_, i) => ({ id: "ft" + i, k: "footer", text: "16:22 · Worked " + i + "s" })));
      await chatPane.getByText("Worked 79s").waitFor();
      await vp.hover();
      await page.mouse.wheel(0, -900);
      await pill.waitFor();
      await page.waitForTimeout(200);
      if (await button.count()) throw new Error("index button shown with no message to list");
    } finally {
      page.off("request", onRequest);
      rows.splice(0, rows.length, ...before);
    }
    await chatPane.locator('[data-quote-row="a1"]').waitFor();
    if (await pill.count()) await pill.click();
    await atEnd();
  });
  await step("optimistic send: the bubble shows at once; a failed send stays with an inline Retry that delivers it", async () => {
    fault.failNextSend = true; fault.expectStatus = 502;
    const text = "这条第一次会发送失败";
    await page.getByLabel("Ask Lead").fill(text);
    await page.keyboard.press("Enter");
    const bubble = chatPane.locator('[data-row="user"][data-pending="true"]').filter({ hasText: text });
    await bubble.waitFor({ timeout: 1000 });
    await bubble.locator("[data-send-failed]").waitFor();
    await bubble.getByText("Not delivered").waitFor();
    if ((await page.getByLabel("Ask Lead").inputValue()) !== "") throw new Error("composer kept the text of an optimistic send");
    await bubble.locator("[data-retry]").click();
    await chatPane.getByText("收到：" + text).waitFor();
    await chatPane.locator("[data-send-failed]").waitFor({ state: "detached" });
    if (await chatPane.locator('[data-pending="true"]').count()) throw new Error("a pending bubble is left behind after Retry");
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", text])) throw new Error("Retry sent " + JSON.stringify(sends.at(-1)));
  });
  await step("auto-grow composer: grows smoothly with each line up to ~5 lines, then scrolls inside; a send resets it and lands at the bottom", async () => {
    const ta = page.getByLabel("Ask Lead");
    const geo = () => ta.evaluate((el) => ({ h: el.offsetHeight, sh: el.scrollHeight, ch: el.clientHeight, oy: getComputedStyle(el).overflowY }));
    await ta.fill("");
    await page.waitForTimeout(250);
    const h0 = (await geo()).h;
    await ta.fill("第一行\n第二行\n第三行");
    await page.waitForTimeout(350);
    const h3 = (await geo()).h;
    if (h3 < h0 + 30) throw new Error("composer did not grow for 3 lines: " + h0 + " → " + h3);
    if ((await geo()).oy !== "hidden") throw new Error("3 lines should not scroll inside");
    await ta.fill(Array.from({ length: 12 }, (_, i) => "第 " + (i + 1) + " 行").join("\n"));
    await page.waitForTimeout(350);
    const big = await geo();
    if (big.h > 140 || big.h < h3 + 20) throw new Error("composer cap is ~5 lines (≤140px), got " + big.h);
    if (big.sh <= big.ch + 20 || big.oy !== "auto") throw new Error("past the cap the text should scroll inside: " + JSON.stringify(big));
    await assertNoOverflow(page);
    await page.keyboard.press("Enter");
    await chatPane.getByText("收到：第 1 行").waitFor();
    await page.waitForTimeout(350);

    const after = (await geo()).h;
    if (Math.abs(after - h0) > 2) throw new Error("composer did not reset after send: " + h0 + " → " + after);
    if ((await chatGeo(page)).gap > 96) throw new Error("own send did not land at the bottom");
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", Array.from({ length: 12 }, (_, i) => "第 " + (i + 1) + " 行").join("\n")])) throw new Error("multi-line send got " + JSON.stringify(sends.at(-1)));
  });
};

export const cards = async ({ open, baseCards, step, CARD_Q, same, assertNoOverflow, out, cardLog, CARD_P, cardsReset }) => {
  const page = await open({ url: baseCards, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const pane = page.locator('section[aria-label="Lead chat"]'), qcard = pane.locator('[data-lead-card="question"][data-live="true"]');
  const calls = [];
  page.on("request", (r) => { const p = new URL(r.url()).pathname; if (/^\/api\/orch\/(card|answer|approve)$/.test(p)) calls.push([r.method(), p, r.postDataJSON?.() ?? null]); });
  await step("Lead question card: a pending ask_question row renders as an interactive card (one question at a time, Recommended, details, own answer), a settled one as question → answer", async () => {
    await page.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await qcard.waitFor();
    if ((await qcard.locator("[data-lead-question]").innerText()).trim() !== CARD_Q.questions[0].text) throw new Error("first question reads " + (await qcard.locator("[data-lead-question]").innerText()));
    const opts = await qcard.locator("[data-lead-option]").evaluateAll((els) => els.map((e) => e.getAttribute("role") + ":" + e.getAttribute("aria-checked") + ":" + e.innerText.replace(/\s+/g, " ").trim()));
    same(opts, ["radio:false:提交产物 Recommended 部署时不再现场构建", "radio:false:只提交源码"], "question 1 options");
    if (!(await qcard.locator(".kick").innerText()).includes("Question 1 of 2")) throw new Error("no 'Question 1 of 2' in " + (await qcard.locator(".kick").innerText()));
    if (!(await qcard.locator("[data-lead-next]").isDisabled())) throw new Error("Next is on before question 1 has an answer");
    if (await qcard.locator("[data-lead-send]").count()) throw new Error("Send shows on question 1 of 2");
    const settled = pane.locator('[data-row="question"][data-state="answered"]');
    if ((await settled.innerText()).replace(/\s+/g, " ").trim() !== "合到哪个分支？ → main") throw new Error("settled question reads " + (await settled.innerText()));
    if (!calls.some(([m, p]) => m === "GET" && p === "/api/orch/card")) throw new Error("the card was never read: " + JSON.stringify(calls));
    await assertNoOverflow(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-lead-question-card.png") });
  });
  await step("Lead question card: a single pick goes on, many picks toggle, Back keeps them, Send answer posts /api/orch/answer once and the card turns answered", async () => {
    await qcard.locator('[data-lead-option="0-1"]').click();
    await qcard.locator('[data-lead-question]').getByText(CARD_Q.questions[1].text).waitFor();
    const boxes = await qcard.locator("[data-lead-option]").evaluateAll((els) => els.map((e) => e.getAttribute("role")));
    same(boxes, ["checkbox", "checkbox", "checkbox"], "question 2 is many-choice");
    if (!(await qcard.locator("[data-lead-send]").isDisabled())) throw new Error("Send is on before question 2 has an answer");
    for (const o of ["1-0", "1-2", "1-1", "1-1"]) await qcard.locator('[data-lead-option="' + o + '"]').click();
    same(await qcard.locator("[data-lead-option]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked"))), ["true", "false", "true"], "toggled picks");
    await qcard.locator("[data-lead-back]").click();
    same(await qcard.locator("[data-lead-option]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked"))), ["false", "true"], "question 1 keeps its pick");
    await qcard.locator('[data-lead-dot="1"]').click();
    await qcard.locator("[data-lead-other]").fill("再加一次 lint");
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "desktop-lead-question-picked.png") });
    await qcard.locator("[data-lead-send]").click();
    await pane.locator('[data-row="question"][data-state="answered"]').nth(1).waitFor();
    same(cardLog.answers, [["toolu_q", [{ picks: [1] }, { picks: [0, 2], other: "再加一次 lint" }]]], "answer sent to the helper");
    same(calls.filter(([, p]) => p === "/api/orch/answer").map(([m, , b]) => [m, b]), [["POST", { terminal: "t1", request: "toolu_q", answers: [{ picks: [1] }, { picks: [0, 2], other: "再加一次 lint" }] }]], "one POST /api/orch/answer");
    const said = (await pane.locator('[data-row="question"][data-state="answered"]').nth(1).innerText()).replace(/\s+/g, " ");
    if (!said.includes("→ 只提交源码") || !said.includes("→ bun test, harness check")) throw new Error("answered card reads " + said);
    if (await pane.locator('[data-lead-card="question"]').count()) throw new Error("the question card stayed after the answer");
  });
  await step("Lead approval card: a pending perm the helper calls an approval shows its command, a 'changed' outcome stays as a note, Allow once posts /api/orch/approve and the row settles", async () => {
    const acard = pane.locator('[data-lead-card="approval"]');
    await acard.waitFor();
    if ((await acard.locator("[data-lead-command]").innerText()).trim() !== CARD_P.command) throw new Error("command reads " + (await acard.locator("[data-lead-command]").innerText()));
    await assertNoOverflow(page);
    await page.screenshot({ path: join(out, "desktop-lead-approval-card.png") });
    cardLog.says.push({ result: "changed", message: "It changed on screen: another prompt is up." });
    await acard.locator("[data-lead-allow]").click();
    await acard.locator("[data-lead-note]").getByText("It changed on screen: another prompt is up.").waitFor();
    if (cardLog.approves.length) throw new Error("a 'changed' approve moved the log");
    await acard.locator("[data-lead-allow]").click();
    await pane.locator('[data-row="perm"][data-state="resolved"]').waitFor();
    await pane.getByText("产物已重建，准备合并。").waitFor();
    same(cardLog.approves, [["toolu_p", "allow"]], "approve sent to the helper");
    same(calls.filter(([, p]) => p === "/api/orch/approve").map(([, , b]) => b), [{ terminal: "t1", request: "toolu_p", allow: true }, { terminal: "t1", request: "toolu_p", allow: true }], "two POST /api/orch/approve");
    if (await pane.locator("[data-lead-card]").count()) throw new Error("a card is left after the approval");
    const reads = calls.filter(([, p]) => p === "/api/orch/card").length;
    await page.waitForTimeout(2600);
    if (calls.filter(([, p]) => p === "/api/orch/card").length !== reads) throw new Error("the card is still polled while nothing waits");
    await assertNoOverflow(page);
  });
  await page.context().close();
  cardsReset();
  const phone = await open({ url: baseCards, viewport: { width: 320, height: 640 }, colorScheme: "dark", theme: "dark", isMobile: true, hasTouch: true });
  await step("phone 320px: the question and approval cards fit with zero overflow, their buttons whole", async () => {
    await phone.getByRole("tab", { name: /Chat/ }).click();
    const card = phone.locator('section[aria-label="Lead chat"] [data-lead-card="question"][data-live="true"]');
    await card.waitFor();
    const fits = async (sel) => {
      await assertNoOverflow(phone);
      const bad = await phone.locator(sel).evaluate((el) => {
        const r = el.getBoundingClientRect(), out = [];
        if (r.right > innerWidth + 0.5 || r.left < -0.5) out.push("card " + Math.round(r.left) + ".." + Math.round(r.right));
        if (el.scrollWidth > el.clientWidth + 1) out.push("card scrolls " + el.scrollWidth + " > " + el.clientWidth);
        for (const b of el.querySelectorAll("button, input, pre")) { const x = b.getBoundingClientRect(); if (x.width && (x.right > r.right + 0.5 || x.left < r.left - 0.5)) out.push((b.dataset.leadOption ?? b.tagName) + " past the card"); }
        for (const b of el.querySelectorAll(".confirm, .btn-soft")) if (b.getBoundingClientRect().height > 40) out.push("button wrapped: " + b.innerText);
        return out;
      });
      if (bad.length) throw new Error(bad.join("; "));
    };
    await card.locator('[data-lead-option="0-0"]').click();
    await card.locator('[data-lead-option="1-2"]').click();
    same(await card.locator("[data-lead-option]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked"))), ["false", "false", "true"], "phone picks");
    await card.locator("[data-lead-send]").scrollIntoViewIfNeeded();
    await fits('[data-lead-card="question"]');
    await phone.screenshot({ path: join(out, "phone-320-lead-question-card.png") });
    await card.locator("[data-lead-send]").click();
    const acard = phone.locator('[data-lead-card="approval"]');
    await acard.waitFor();
    await acard.locator("[data-lead-deny]").scrollIntoViewIfNeeded();
    await phone.waitForTimeout(300);
    await fits('[data-lead-card="approval"]');
    await phone.screenshot({ path: join(out, "phone-320-lead-approval-card.png") });
    await acard.locator("[data-lead-deny]").click();
    await phone.locator('[data-row="perm"][data-state="resolved"]').waitFor();
    same(cardLog.approves.at(-1), ["toolu_p", "deny"], "Deny on the phone");
    await assertNoOverflow(phone);
  });
  await phone.context().close();
};

// Sends race nothing: a send held on one thread leaves every other thread's box and Enter free, an IME's Enter
// (Safari: keyCode 229) is no send, and a Lead send the feed never echoes turns into a failed bubble with Retry.
export const sends = async ({ open, step, same, sends, ORCH_ROWS, assertInkOnly, out, HC, fault, interrupts, hcOrder }) => {
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const ime = (loc) => loc.evaluate((el) => {
    const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(e, "keyCode", { get: () => 229 });
    return el.dispatchEvent(e);
  });
  await step("a send held on one thread leaves another thread's reply box and Enter free; the same thread again says it is still sending", async () => {
    let letGo;
    const held = new Promise((r) => (letGo = r)), posted = [], SLOW = "这条先卡在路上", paths = /\/api\/(reply|terminal\/send)$/;
    await page.route(paths, async (route) => {
      const { thread, id, text } = route.request().postDataJSON();
      posted.push([thread ?? id, text]);
      if (text === SLOW) await held;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(id ? { ok: true, thread: "WEB-UI", sent: id } : { ok: true, thread, sent: null }) });
    });
    await page.locator('[data-terminal="t9"]').click();
    const w = page.locator('section[data-worker="t9"]'), composer = w.getByLabel("Message claude-web-ui");
    await composer.fill(SLOW);
    await composer.press("Enter");
    await page.waitForFunction(() => document.body.innerText.includes("Sending → "));
    const [slow] = posted.map(([t]) => t);
    if (!slow) throw new Error("the worker composer posted nothing");
    await page.locator('[data-pending-card="WEB-GPU"] [data-reply-open]').click();
    const other = page.getByLabel("Reply to WEB-GPU"), send = page.locator('[data-pending-card="WEB-GPU"] form.reply button[type="submit"]');
    await other.fill("另一个线程照发");
    if (await send.isDisabled()) throw new Error("WEB-GPU's Send is off while " + slow + " is sending");
    await other.press("Enter");
    await page.getByText(/Delivered → WEB-GPU/).waitFor();
    same(posted, [[slow, SLOW], ["WEB-GPU", "另一个线程照发"]], "posts while " + slow + " is held");
    await composer.fill("同一个线程再发");
    await composer.press("Enter");
    await page.getByText("Still sending the last message → " + slow).waitFor();
    if (posted.length !== 2) throw new Error("a second send to " + slow + " went out while the first was on its way");
    letGo();
    await page.getByText("Delivered → " + slow + " · logged on WEB-UI").waitFor();
    await page.unroute(paths);
    await page.getByLabel("Back to Chat").click();
    await page.getByLabel("Ask Lead").waitFor();
  });
  await step("Safari IME: an Enter with keyCode 229 neither sends from Ask Lead nor submits a reply box", async () => {
    const ask = page.getByLabel("Ask Lead"), n = sends.length;
    await ask.fill("输入法还在选字");
    await ime(ask);
    await page.waitForTimeout(400);
    if ((await ask.inputValue()) !== "输入法还在选字") throw new Error("Ask Lead sent on an IME Enter: composer holds " + JSON.stringify(await ask.inputValue()));
    if (sends.length !== n) throw new Error("an IME Enter reached the Lead: " + JSON.stringify(sends.slice(n)));
    await ask.fill("");
    await page.locator('[data-pending-card="WEB-DIST"] [data-reply-open]').click();
    const box = page.getByLabel("Reply to WEB-DIST");
    await box.fill("选字中");
    if (await ime(box)) throw new Error("the reply box let an IME Enter through (keydown not cancelled)");
    if ((await box.inputValue()) !== "选字中") throw new Error("the reply box lost its text on an IME Enter");
  });
  await step("a turn's Delta Digest folds into a muted line above the bubble, the raw prefix stays out, a click expands it", async () => {
    const pane = page.locator('section[aria-label="Lead chat"]'), text = "digest check, what is next?";
    let letGo;
    const held = new Promise((r) => (letGo = r));
    await page.route("**/api/orch/send", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, synced: [{ thread: "t1", kind: "verified", summary: "", sha: "6a8ba32c0ffee" }] }) });
      await held;
    });
    await page.getByLabel("Ask Lead").fill(text);
    await page.getByLabel("Ask Lead").press("Enter");
    const row = pane.locator('[data-row="user"]').filter({ hasText: text }), toggle = row.getByRole("button", { name: "Synced 1 background update" });
    await toggle.waitFor(); // before the echo: from the send's answer
    ORCH_ROWS.t1.push({ id: "u-digest", k: "user", text: "[since last turn: t1 verified 6a8ba32 · t2 retired]\n" + text, ts: 90 });
    const two = row.getByRole("button", { name: "Synced 2 background updates" });
    await two.waitFor();
    await row.and(pane.locator(":not([data-pending])")).waitFor();
    same(await row.count(), 1, "bubbles once the prefixed echo lands");
    same(await row.locator("[data-quotable]").innerText(), text, "the bubble text");
    same(await two.getAttribute("aria-expanded"), "false", "collapsed by default");
    same(await row.locator("[data-synced-detail]").count(), 0, "items while collapsed");
    const above = await row.evaluate((r) => r.querySelector("[data-synced]").getBoundingClientRect().bottom <= r.querySelector("[data-quotable]").getBoundingClientRect().top);
    if (!above) throw new Error("the disclosure is not above the bubble");
    await two.click();
    same(await row.locator("[data-synced-detail] li").allInnerTexts(), ["t1 verified 6a8ba32", "t2 retired"], "expanded items");
    if ((await pane.innerText()).includes("since last turn")) throw new Error("the raw prefix shows in the chat");
    same(await two.locator("span").evaluate((e) => e.scrollWidth > e.clientWidth), false, "the summary is cut off");
    await assertInkOnly(page, "with the digest open");
    await page.screenshot({ path: join(out, "sends-digest.png") });
    letGo();
    await page.unroute("**/api/orch/send");
  });
  await step("a working Lead: an empty composer offers Stop (hc interrupt, Stopping..., a failure inline), a drafted one only Send; idle shows no Stop; a send the stop dropped goes once more", async () => {
    const pane = page.locator('section[aria-label="Lead chat"]'), ask = page.getByLabel("Ask Lead"), t1 = HC.terminals.find((t) => t.address === "t1");
    const stopBtn = pane.locator("[data-stop]"), both = pane.getByText("Stop & Send"), sendBtn = pane.locator('form button[type="submit"][aria-label="Send"]');
    await ask.fill("");
    same([await stopBtn.count(), await both.count()], [0, 0], "Stop and Stop & Send on an idle Lead");
    t1.status = "working";
    await stopBtn.waitFor({ timeout: 10000 });
    same(await stopBtn.innerText(), "Stop", "the Stop label");
    same([await both.count(), await sendBtn.count()], [0, 0], "Stop & Send and Send beside an empty composer");
    await assertInkOnly(page, "with Stop shown");
    await page.screenshot({ path: join(out, "sends-stop.png") });

    // A stop hc refuses: the reason shows under the composer, Stop comes back, nothing was sent.
    await page.route("**/api/orch/interrupt", (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, terminal: "t1", error: "t1 did not stop" }) }));
    fault.expectStatus = 502;
    await stopBtn.click();
    await pane.locator("[data-composer-note]").getByText("Stop failed · t1 did not stop").waitFor();
    same(await stopBtn.innerText(), "Stop", "Stop after a failed stop");
    await page.unroute("**/api/orch/interrupt");

    const n = interrupts.length, sent = sends.length;
    let letGo;
    const held = new Promise((r) => (letGo = r)), asked = page.waitForRequest((r) => r.url().endsWith("/api/orch/interrupt") && r.method() === "POST");
    await page.route("**/api/orch/interrupt", async (route) => { await held; await route.continue(); });
    await stopBtn.click();
    same((await asked).postDataJSON(), { terminal: "t1" }, "the Stop request");
    await pane.locator("[data-stop]", { hasText: "Stopping…" }).waitFor();
    same(await stopBtn.isDisabled(), true, "Stop while stopping");
    letGo();
    await stopBtn.waitFor({ state: "detached", timeout: 10000 }); // hc stopped it: the Lead reads idle, Send is back
    await page.unroute("**/api/orch/interrupt");
    same(interrupts.slice(n), [["--json", "--timeout", "10", "t1"]], "hc interrupt");
    same(sends.length, sent, "sends after Stop");
    await sendBtn.waitFor();
    if (await pane.locator("[data-composer-note]").count()) throw new Error("the failed stop's note outlived the stop");

    // A draft on a working Lead: only Send, which never stops it.
    t1.status = "working";
    await ask.fill("");
    await stopBtn.waitFor({ timeout: 10000 });
    const queued = "take this instead";
    await ask.fill(queued);
    await sendBtn.waitFor();
    same([await sendBtn.count(), await stopBtn.count(), await both.count()], [1, 0, 0], "buttons beside a draft");
    await assertInkOnly(page, "with a draft on a working Lead");
    await page.screenshot({ path: join(out, "sends-working-draft.png") });

    // Sent but only queued in the agent: the composer clears to Stop. A refused stop resends nothing.
    const k = interrupts.length, before = sends.length, o = hcOrder.length;
    const bubble = pane.locator('[data-row="user"]').filter({ hasText: queued });
    fault.queueNextSend = true;
    const posted = page.waitForResponse((r) => r.url().endsWith("/api/orch/send"));
    await ask.press("Enter");
    same((await posted).request().postDataJSON(), { terminal: "t1", text: queued }, "the plain send request");
    await stopBtn.waitFor();
    same([interrupts.length, await ask.inputValue()], [k, ""], "interrupts and the composer after a plain send");
    await page.route("**/api/orch/interrupt", (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ ok: false, terminal: "t1", error: "t1 did not stop" }) }));
    fault.expectStatus = 502;
    await stopBtn.click();
    await pane.locator("[data-composer-note]").getByText("Stop failed · t1 did not stop").waitFor();
    await page.unroute("**/api/orch/interrupt");
    same([hcOrder.slice(o), await bubble.and(pane.locator("[data-pending]")).count()], [["send t1"], 1], "hc calls and the pending bubble after a failed stop");

    // The stop drops the queued text; it is sent once more, after the stop.
    await stopBtn.click();
    await pane.getByText("收到：" + queued).waitFor({ timeout: 10000 });
    await bubble.and(pane.locator(":not([data-pending])")).waitFor();
    same(hcOrder.slice(o), ["send t1", "interrupt t1", "send t1"], "hc calls for a stop after a queued send");
    same([sends.slice(before), await bubble.count()], [[["t1", queued]], 1], "deliveries and bubbles");

    // Stop while the send request is still on its way: the stop waits for it, then resends.
    t1.status = "working";
    const late = "and this one too", p = hcOrder.length;
    let release;
    const gate = new Promise((r) => (release = r));
    let first = true;
    await page.route("**/api/orch/send", async (route) => { if (first) { first = false; fault.queueNextSend = true; await gate; } await route.continue(); });
    await ask.fill(late);
    await ask.press("Enter");
    await stopBtn.waitFor({ timeout: 10000 });
    const stopped = page.waitForResponse((r) => r.url().endsWith("/api/orch/interrupt"));
    await stopBtn.click();
    await stopped;
    release();
    await pane.getByText("收到：" + late).waitFor({ timeout: 10000 });
    same(hcOrder.slice(p), ["interrupt t1", "send t1", "send t1"], "hc calls for a stop during a send");
    same(sends.filter(([, x]) => x === late).length, 1, "deliveries");
    await page.unroute("**/api/orch/send");

    // A send the feed already echoed is not sent again.
    t1.status = "working";
    const seen = "already echoed", q = hcOrder.length;
    await ask.fill(seen);
    await ask.press("Enter");
    await pane.getByText("收到：" + seen).waitFor({ timeout: 10000 });
    await stopBtn.click();
    await stopBtn.waitFor({ state: "detached", timeout: 10000 });
    same(hcOrder.slice(q), ["send t1", "interrupt t1"], "hc calls for a stop after an echo");
    same(await both.count(), 0, "Stop & Send anywhere");
  });
  await page.context().close();
  const clocked = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light", before: (p) => p.clock.install() });
  await step("a Lead send the feed never echoes turns failed after PENDING_TTL_MS: Not confirmed, with Retry that delivers it", async () => {
    const pane = clocked.locator('section[aria-label="Lead chat"]'), text = "这条发出去没有回声";
    await clocked.route("**/api/orch/send", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, terminal: route.request().postDataJSON().terminal }) }));
    await clocked.getByLabel("Ask Lead").fill(text);
    // The echo's clock starts once the send is taken, and the poll that follows it comes after: wait for both.
    const taken = clocked.waitForResponse((r) => r.url().includes("/api/orch/send")).then(() => clocked.waitForResponse((r) => r.url().includes("/api/orch/feed")));
    await clocked.keyboard.press("Enter");
    const bubble = pane.locator('[data-row="user"][data-pending="true"]').filter({ hasText: text });
    await bubble.waitFor();
    await taken;
    await clocked.clock.fastForward(PENDING_TTL_MS - 5000);
    await clocked.waitForTimeout(300);
    if (await bubble.locator("[data-send-failed]").count()) throw new Error("failed before PENDING_TTL_MS");
    await clocked.clock.fastForward(10000);
    await bubble.locator("[data-send-failed]").waitFor();
    await bubble.getByText("Not confirmed").waitFor();
    await clocked.unroute("**/api/orch/send");
    await bubble.locator("[data-retry]").click();
    await pane.getByText("收到：" + text).waitFor();
    await pane.locator("[data-send-failed]").waitFor({ state: "detached" });
    if (JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", text])) throw new Error("Retry sent " + JSON.stringify(sends.at(-1)));
  });
  await clocked.context().close();
};

export const copy = async ({ feed, worker, same, open, step, out, assertNoOverflow, cardsReset, cardLog, CARD_P, cardsBase, baseCards }) => {
  // Two fences, one with what a sloppy copy would lose: indentation, a blank line, shell and HTML metacharacters.
  const SNIPPET = 'if [ -n "$A" ]; then\n  echo "<b> & </b>"\n\nfi';
  // Over 1 KB, so the card shows a preview and renders the whole Markdown on Show more.
  await feed(["reply", "WEB-UI", "--kind", "progress", "-"], "Run this:\n\n```sh\n" + SNIPPET + "\n```\n\n" + "Then report back. ".repeat(80), worker("t9"));
  // The clipboard is a stub in the page, so both engines record the exact text and can be made to refuse.
  const clip = (p) => p.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { if (window.__deny) throw new Error("denied"); window.__copied = t; } } }));
  // The tick lasts 1.5s, less than a loaded run's round-trips can take: the page itself records each change of the
  // button's state, when it came and which face showed, and the checks read that record.
  const press = async (btn) => {
    await btn.evaluate((b) => {
      const shown = (c) => getComputedStyle(b.querySelector(c)).display !== "none", flips = [];
      const next = (i) => new Promise((done, fail) => {
        const seen = () => { if (flips[i]) done(flips[i]); };
        new MutationObserver(seen).observe(b, { attributes: true, attributeFilter: ["data-copied"] });
        setTimeout(() => fail(new Error("no state change " + (i + 1))), 10_000);
      });
      new MutationObserver(() => flips.push({ at: performance.now(), state: b.dataset.copied ?? null, ok: shown(".copy-ok"), no: shown(".copy-no"), idle: shown(".copy-idle") }))
        .observe(b, { attributes: true, attributeFilter: ["data-copied"] });
      b.__on = next(0);
      b.__off = next(1);
      b.__off.catch(() => {});
    });
    await btn.click();
    return btn.evaluate((b) => b.__on);
  };
  const copies = async (p, btn, want) => {
    await p.evaluate(() => { window.__copied = null; });
    const on = await press(btn);
    same(await p.evaluate(() => window.__copied), want, "clipboard");
    same([on.state, on.ok, on.idle], ["true", true, false], "the tick");
    return on;
  };
  const reverts = async (btn, on) => {
    const off = await btn.evaluate((b) => b.__off);
    if (off.at - on.at < 1400) throw new Error("the tick left too soon: " + Math.round(off.at - on.at) + "ms");
    same([off.state, off.idle, off.ok], [null, true, false], "the idle face");
  };
  const opacity = (btn) => btn.evaluate((b) => getComputedStyle(b).opacity);
  const until = async (read, want, what) => { const end = Date.now() + 3000; let got = await read(); while (got !== want && Date.now() < end) { await new Promise((r) => setTimeout(r, 50)); got = await read(); } same(got, want, what); };
  // The tap area: points 19px either side of the face's centre still land on the button.
  const tappable = async (btn) => {
    await btn.scrollIntoViewIfNeeded();
    same(await btn.evaluate((b) => { const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return [[-19, 0], [19, 0], [0, -19], [0, 19]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest("button") === b); }), true, "40px tap area");
  };

  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }], ["phone", { viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true }]]) {
    const phone = name === "phone";
    const page = await open({ ...opts, before: clip });
    if (phone) await page.locator('[role="tab"][data-tab="chat"]').click();
    const chatCode = page.locator('section[aria-label="Lead chat"] .code-box').first();
    await step(name + " Copy: a chat code block copies exactly its code, ticks for ~1.5s, then returns", async () => {
      await chatCode.locator("pre").waitFor();
      const btn = chatCode.getByRole("button", { name: "Copy code" });
      if (phone) { if (!(Number(await opacity(btn)) > 0)) throw new Error("hidden on touch"); await tappable(btn); }
      else { await page.mouse.move(0, 0); await until(() => opacity(btn), "0", "hidden at rest"); await chatCode.hover(); await until(() => opacity(btn), "1", "revealed on hover"); }
      const on = await copies(page, btn, "loomr brief --repo alpha");
      await page.screenshot({ path: join(out, name + "-copy-chat.png") });
      await reverts(btn, on);
      await assertNoOverflow(page);
    });
    await step(name + " Copy: a refusing clipboard shows a cross, with no error", async () => {
      const btn = chatCode.getByRole("button", { name: "Copy code" });
      await page.evaluate(() => { window.__deny = true; });
      const on = await press(btn);
      same([on.state, on.no, on.idle], ["failed", true, false], "the cross");
      await page.evaluate(() => { window.__deny = false; });
    });
    await step(name + " Copy: a thread body's block keeps every character; its evidence command copies without the prompt", async () => {
      await page.locator('[role="tab"][data-tab="deliverables"]').first().click();
      const card = page.locator('[data-stream-card="WEB-UI"]');
      await card.getByRole("button", { name: /^Show more/ }).first().click();
      const code = card.locator(".code-box").first();
      await code.scrollIntoViewIfNeeded();
      await copies(page, code.getByRole("button", { name: "Copy code" }), SNIPPET);
      await card.locator("[data-history-toggle]").click();
      const cmd = card.locator("[data-evidence] [data-cmd]").first();
      await cmd.scrollIntoViewIfNeeded();
      if (phone) await tappable(cmd.getByRole("button", { name: "Copy command" }));
      else await cmd.hover();
      await copies(page, cmd.getByRole("button", { name: "Copy command" }), "bun run build");
      await assertNoOverflow(page);
      await page.screenshot({ path: join(out, name + "-copy-thread.png") });
    });
    await page.context().close();

    cardsReset();
    cardLog.card = { kind: "approval", request: "toolu_p", title: CARD_P.title, command: CARD_P.command, tool: "Bash" };
    cardLog.rows = [...cardsBase(), { id: "cp0", k: "perm", ts: 4, text: CARD_P.title, perm: { ...CARD_P, toolUseId: "toolu_p0", state: "resolved" } }, { id: "cp1", k: "perm", ts: 5, text: CARD_P.title, perm: { ...CARD_P } }];
    const chatPage = await open({ ...opts, url: baseCards, before: clip });
    if (phone) await chatPage.locator('[role="tab"][data-tab="chat"]').click();
    await step(name + " Copy: the Lead's approval command and a settled tool line copy the raw command", async () => {
      const card = chatPage.locator('[data-lead-card="approval"]');
      await copies(chatPage, card.getByRole("button", { name: "Copy command" }), CARD_P.command);
      const line = chatPage.locator('[data-row="perm"]').first();
      await line.hover();
      await copies(chatPage, line.getByRole("button", { name: "Copy command" }), CARD_P.command);
      await assertNoOverflow(chatPage);
      await chatPage.screenshot({ path: join(out, name + "-copy-command.png") });
    });
    await chatPage.context().close();
  }
};

export const slash = async ({ open, step, assertNoOverflow, out, sends, valueOf }) => {
  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }], ["phone", { viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true }]]) {
    const phone = name === "phone";
    const page = await open(opts);
    if (phone) await page.locator('[role="tab"][data-tab="chat"]').click();
    const chatPane = page.locator('section[aria-label="Lead chat"][data-chat-mode="herdr"]');
    const box = chatPane.locator("[data-composer]"), menu = page.locator("[data-slash-menu]"), first = menu.locator("[data-slash-item]").first();
    const press = (loc) => (phone ? loc.tap() : loc.click());
    const type = async (text) => { await box.fill(""); await box.pressSequentially(text); await menu.waitFor(); };
    const focused = async () => { if (!(await box.evaluate((el) => el === document.activeElement))) throw new Error("composer lost focus"); };
    await step(name + " slash: / opens the list over the composer with 44px rows, no overflow", async () => {
      await press(box);
      await type("/");
      const rows = await menu.locator("[data-slash-item]").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
      if (rows.length !== 8 || rows.some((h) => h < 44)) throw new Error("rows " + rows.join(", "));
      const [m, c] = [await menu.boundingBox(), await box.boundingBox()];
      if (m.y + m.height > c.y || m.y < 0) throw new Error("menu not above the composer: " + JSON.stringify([m, c]));
      await assertNoOverflow(page);
      await page.screenshot({ path: join(out, name + "-slash.png") });
    });
    await step(name + " slash: /iyow filters to the initials match; Enter completes it without sending", async () => {
      const before = sends.length;
      await type("/iyow");
      if ((await first.getAttribute("data-slash-item")) !== "in-your-own-words") throw new Error("first is " + (await first.getAttribute("data-slash-item")));
      await box.press("Enter");
      await valueOf(box, "/in-your-own-words ");
      await menu.waitFor({ state: "detached" });
      await box.pressSequentially("x");
      await valueOf(box, "/in-your-own-words x");
      await focused();
      if (sends.length !== before) throw new Error("Enter sent the message");
    });
    await step(name + " slash: a " + (phone ? "tap" : "click") + " on /ref's row inserts it and keeps the composer focused", async () => {
      await type("/ref");
      await press(menu.locator('[data-slash-item="reframe"]'));
      await valueOf(box, "/reframe ");
      await focused();
    });
    await step(name + " slash: arrows move, Tab picks, Escape closes until the text changes", async () => {
      await type("/");
      await box.press("ArrowDown");
      const second = menu.locator("[data-slash-item]").nth(1), want = await second.getAttribute("data-slash-item");
      await menu.locator('[data-slash-item="' + want + '"][aria-selected="true"]').waitFor();
      await box.press("Tab");
      await valueOf(box, "/" + want + " ");
      await type("/db");
      await box.press("Escape");
      await menu.waitFor({ state: "detached" });
      await valueOf(box, "/db");
      await box.press("Backspace");
      await menu.waitFor();
      await box.press("Escape");
      await menu.waitFor({ state: "detached" });
      await type("/d"); // the same text typed anew is not dismissed
    });
    await page.context().close();
  }
};

export const prompts = async ({ file, open, assertNoOverflow, step, valueOf, assertInkOnly, out, same, sends }) => {
  const library = () => readPrompts(file);
  const SIMPLER = "Could this be simpler?\nShow me the smallest change that still works.", GO = "Looks good, go ahead.";
  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }], ["phone", { viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true }]]) {
    const phone = name === "phone";
    writePrompts(file, []);
    const page = await open(opts);
    if (phone) await page.locator('[role="tab"][data-tab="chat"]').click();
    const chatPane = page.locator('section[aria-label="Lead chat"][data-chat-mode="herdr"]');
    const box = chatPane.locator("[data-composer]"), strip = chatPane.locator("[data-pinned-prompts]"), pill = (id) => strip.locator('[data-pinned-prompt="' + id + '"]');
    const opener = chatPane.getByRole("button", { name: "Prompts", exact: true }), manager = page.getByRole("dialog", { name: "Prompts" }), form = manager.locator("[data-prompt-form]");
    const row = (id) => manager.locator('[data-prompt="' + id + '"]');
    const press = (loc) => (phone ? loc.tap() : loc.click());
    const on = (toggle, want) => form.locator('[data-prompt-toggle="' + toggle + '"][aria-checked="' + want + '"]').waitFor();
    const focused = async () => { if (!(await box.evaluate((el) => el === document.activeElement))) throw new Error("the composer is not focused"); };
    const inside = async (w) => {
      await assertNoOverflow(page);
      const m = await manager.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: innerHeight, wide: [...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().right > r.right + 1).length }; });
      if (m.left < 0 || m.right > w || m.top < 0 || m.bottom > m.h || m.wide) throw new Error("the manager does not fit " + w + "px: " + JSON.stringify(m));
    };

    await step(name + " prompts: no strip without a pinned prompt; the toolbar button opens the manager, a new prompt gets its slug from its label, and its pill shows over the composer", async () => {
      await box.waitFor();
      const bare = (await box.boundingBox()).y;
      if (await strip.count()) throw new Error("a strip with nothing pinned");
      await press(opener);
      await manager.locator("[data-prompts-empty]").waitFor();
      await press(manager.locator("[data-prompt-new]"));
      await form.getByLabel("Label").fill("Could be simpler?");
      await valueOf(form.getByLabel("Slug"), "could-be-simpler");
      await form.getByLabel("Prompt", { exact: true }).fill(SIMPLER);
      await on("pin", true); await on("autoSend", false);
      await inside(opts.viewport.width);
      await assertInkOnly(page, "the prompt form");
      await page.screenshot({ path: join(out, name + "-prompt-form.png") });
      await press(form.locator("[data-prompt-save]"));
      await row("could-be-simpler").getByText("Could be simpler?").waitFor();
      same(library(), [{ id: "could-be-simpler", label: "Could be simpler?", text: SIMPLER, pin: true, autoSend: false }], "the library");
      await press(manager.locator("[data-prompt-new]"));
      await form.getByLabel("Label").fill("就这么做");
      await form.getByLabel("Slug").fill("Go Ahead");
      await valueOf(form.getByLabel("Slug"), "go-ahead");
      await form.getByLabel("Prompt", { exact: true }).fill(GO);
      await press(form.locator('[data-prompt-toggle="autoSend"]'));
      await on("autoSend", true);
      await press(form.locator("[data-prompt-save]"));
      await row("go-ahead").waitFor();
      for (const w of phone ? [390, 320] : [1440]) { await page.setViewportSize({ width: w, height: opts.viewport.height }); await inside(w); }
      await page.setViewportSize(opts.viewport);
      await page.screenshot({ path: join(out, name + "-prompts-manager.png") });
      await page.keyboard.press("Escape");
      await manager.waitFor({ state: "detached" });
      const at = await pill("could-be-simpler").boundingBox(), c = await box.boundingBox();
      if (at.height < (phone ? 36 : 32) || at.y + at.height > c.y) throw new Error("pill " + JSON.stringify(at) + ", composer " + JSON.stringify(c));
      if (Math.abs(c.y - bare) > 1) throw new Error("the composer moved from " + bare + " to " + c.y);
      await assertNoOverflow(page);
      await assertInkOnly(page, "the pinned strip");
      await page.screenshot({ path: join(out, name + "-prompts-strip.png") });
    });
    await step(name + " prompts: a pinned prompt joins the draft and keeps the composer focused; a Send-immediately one goes to the Lead alone, the draft kept", async () => {
      const before = sends.length;
      await press(pill("could-be-simpler"));
      await valueOf(box, SIMPLER);
      await focused();
      await box.fill("The rail");
      await page.waitForTimeout(600); // past the double-tap window: a new tap
      await press(pill("could-be-simpler"));
      await valueOf(box, "The rail\n" + SIMPLER);
      await focused();
      if (sends.length !== before) throw new Error("an insert was sent");
      if (phone) { await pill("go-ahead").tap(); await pill("go-ahead").tap(); } else await pill("go-ahead").dblclick(); // a double tap sends once
      await chatPane.locator('[data-row="user"]').getByText(GO).last().waitFor();
      await chatPane.getByText("\u6536\u5230\uff1a" + GO).last().waitFor();
      same(sends.slice(before), [["t1", GO]], "hc send");
      await valueOf(box, "The rail\n" + SIMPLER);
      await focused();
    });
    await step(name + " prompts: / and a slug or a label finds a prompt, badged; a pick expands its whole text without sending", async () => {
      const before = sends.length, menu = page.locator("[data-slash-menu]");
      const type = async (text) => { await box.fill(""); await box.pressSequentially(text); await menu.waitFor(); };
      await type("/simpler");
      const item = menu.locator('[data-slash-item="could-be-simpler"]');
      same(await item.locator("[data-slash-badge]").innerText(), "Prompt", "the badge");
      await page.screenshot({ path: join(out, name + "-prompts-slash.png") });
      await box.press("Enter");
      await valueOf(box, SIMPLER);
      await menu.waitFor({ state: "detached" });
      await focused();
      await type("so /就这");
      await press(menu.locator('[data-slash-item="go-ahead"]'));
      await valueOf(box, "so " + GO);
      await focused();
      await type("/reframe");
      if (await menu.locator('[data-slash-item="reframe"] [data-slash-badge]').count()) throw new Error("a skill wears the Prompt badge");
      if (sends.length !== before) throw new Error("a pick was sent");
      await box.fill("");
    });
    await step(name + " prompts: unpin drops the pill at once, Edit renames, an unsaved form warns before Esc drops it, Delete asks once; another tab's prompt survives", async () => {
      await press(opener);
      await press(row("go-ahead").locator("[data-prompt-pin]"));
      await row("go-ahead").locator('[data-prompt-pin][aria-pressed="false"]').waitFor();
      await pill("go-ahead").waitFor({ state: "detached" });
      writePrompts(file, [...library(), { id: "elsewhere", label: "Elsewhere", text: "Written in another tab", pin: false, autoSend: false }]);
      await press(row("could-be-simpler").locator("[data-prompt-edit]"));
      await form.getByLabel("Label").fill("Simpler?");
      await page.keyboard.press("Escape");
      await form.getByText("Unsaved changes").waitFor();
      await press(form.locator("[data-prompt-save]"));
      await row("could-be-simpler").getByText("Simpler?", { exact: true }).waitFor();
      same(library().map((p) => [p.id, p.label, p.pin]), [["could-be-simpler", "Simpler?", true], ["go-ahead", "就这么做", false], ["elsewhere", "Elsewhere", false]], "the library");
      await press(row("could-be-simpler").locator("[data-prompt-delete]"));
      same(library().length, 3, "prompts before the second press");
      await press(row("could-be-simpler").locator("[data-prompt-delete]"));
      await row("could-be-simpler").waitFor({ state: "detached" });
      await strip.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await manager.waitFor({ state: "detached" });
      same(library().map((p) => p.id), ["go-ahead", "elsewhere"], "the library");
    });
    await page.context().close();
  }
};
