import { join } from "node:path";
import { readEvents } from "../../cli/ledger.js";

export const deckPhone = async ({
  freeWorker, step, open, baseDeck, laneIs, swipe, assertNoOverflow, assertLongDecisionGeometry, assertCardFoot, assertSingleLineChrome, assertInkOnly,
  assertAllWhite, out,
}) => {
  freeWorker();
  for (const w of [390, 375, 320]) {
    await step(`Chat pending cards, phone ${w}px: three sit side by side at one card's height after the last message, a swipe snaps to the next with the page and the chat still, zero overflow, white paper, no blue`, async () => {
      const p = await open({ url: baseDeck, viewport: { width: w, height: w === 320 ? 640 : 844 }, colorScheme: "light", isMobile: true, hasTouch: true });
      await p.getByRole("tab", { name: "Chat" }).click();
      const l = await laneIs(p, { ids: "WEB-DIST WEB-GPU WEB-NAME", page: "1 / 3", after: true }, "the lane");
      if (l.lines !== 1 || l.height > l.tallest + 60) throw new Error("the lane stacks its cards: " + JSON.stringify(l));
      if (!/^x mandatory/.test(l.snap)) throw new Error("no scroll snap: " + l.snap);
      if (l.current !== l.order[0]) throw new Error("first in view is " + l.current);
      await p.waitForTimeout(400);
      const still = () => p.evaluate(() => [document.documentElement.scrollLeft, document.documentElement.scrollWidth, document.querySelector("[data-chat-track]").closest("[data-scroll-viewport]").scrollTop, document.querySelector("[data-chat-track]").closest("[data-scroll-viewport]").scrollLeft].join(" "));
      const before = await still();
      for (const i of [1, 2]) {
        await swipe(p, -Math.round(w * 0.6));
        await laneIs(p, { current: l.order[i], page: i + 1 + " / 3" }, "after swipe " + i);
        if ((await still()) !== before) throw new Error("the page or the chat moved with the swipe: " + before + " → " + (await still()));
        await assertNoOverflow(p);
      }
      await swipe(p, Math.round(w * 0.6));
      await laneIs(p, { current: l.order[1], page: "2 / 3" }, "a swipe back");
      await assertLongDecisionGeometry(p, "WEB-GPU", "data-chat-card");
      await assertCardFoot(p);
      await assertSingleLineChrome(p);
      await assertInkOnly(p, w + " chat pending");
      await assertAllWhite(p, w + " chat pending");
      await p.locator('[data-chat-card="' + l.order[1] + '"] [data-snooze-menu]').click();
      await p.locator('[data-chat-card] [role="menu"]').waitFor();
      await p.waitForTimeout(200);
      await assertCardFoot(p);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(250);
      await p.screenshot({ path: join(out, "phone-" + w + "-chat-pending.png") });
      await p.context().close();
    });
  }
};

export const deck = async ({ freeWorker, open, baseDeck, step, laneIs, deckInbox, out, assertNoOverflow, assertCardFoot, assertInkOnly, assertAllWhite, valueOf }) => {
  freeWorker();
  const deck = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const card = (t) => deck.locator('[data-chat-card="' + t + '"]');
  await step("Chat pending cards, desktop: only the chat's own project, the pager walks them, zero overflow from 1440 to 1040px, white paper, no blue", async () => {
    const l = await laneIs(deck, { ids: "WEB-DIST WEB-GPU WEB-NAME", page: "1 / 3", after: true }, "the lane");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-DIST WEB-GPU WEB-NAME") throw new Error("the Inbox lists " + (await deckInbox(deck)));
    if (!(await deck.locator("[data-chat-prev]").isDisabled())) throw new Error("Previous is live on the first card");
    await deck.waitForTimeout(400);
    await deck.screenshot({ path: join(out, "desktop-chat-pending.png") });
    for (const i of [1, 2]) { await deck.locator("[data-chat-next]").click(); await laneIs(deck, { current: l.order[i], page: i + 1 + " / 3" }, "Next " + i); }
    if (!(await deck.locator("[data-chat-next]").isDisabled())) throw new Error("Next is live on the last card");
    for (const w of [1280, 1080, 1040, 1440]) {
      await deck.setViewportSize({ width: w, height: 900 });
      await laneIs(deck, { current: l.order[2], page: "3 / 3" }, "kept at " + w + "px");
      await assertNoOverflow(deck);
      await assertCardFoot(deck);
    }
    await assertInkOnly(deck, "desktop chat pending");
    await assertAllWhite(deck, "desktop chat pending");
    await deck.locator('[data-space="beta"]').click();
    await deck.locator('[data-chat-mode="herdr"][data-orch="t4"]').waitFor();
    await laneIs(deck, { ids: "BETA-ASK", page: null }, "beta's chat");
    await deck.locator('[data-space="alpha"]').click();
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU WEB-NAME", page: "1 / 3" }, "back in alpha");
  });
  await step("Chat pending cards: pressing a card or typing in it is no scroll, a message landing above the cards right after keeps the chat at the bottom", async () => {
    const vp = deck.locator('section[aria-label="Lead chat"] [data-scroll-viewport]');
    const gap = () => vp.evaluate((v) => v.scrollHeight - v.scrollTop - v.clientHeight);
    for (const type of ["pointerdown", "keydown"]) {
      await vp.evaluate((v) => v.scrollTo({ top: v.scrollHeight }));
      await deck.waitForTimeout(1700); // any earlier hand has expired
      // What Safari does when a row lands above the cards: the content grows and the view moves up a few px in the same frame.
      await vp.evaluate((v, type) => {
        v.querySelector("[data-chat-card] button").dispatchEvent(new Event(type, { bubbles: true }));
        const top = v.scrollTop;
        const row = document.createElement("div");
        row.id = "landed";
        row.style.cssText = "height:400px;flex:none";
        v.querySelector("[data-chat-pending]").before(row);
        v.scrollTop = top - 9;
      }, type);
      await deck.waitForTimeout(300);
      const g = await gap();
      await vp.evaluate(() => document.getElementById("landed").remove());
      if (g > 4) throw new Error(type + " on a card let go of the bottom: gap " + g);
    }
  });
  await step("Chat pending cards: Quote fills the composer, Snooze takes the card out of Chat and Inbox, Write your own sends the typed reply", async () => {
    await card("WEB-DIST").locator("[data-cite]").click();
    await valueOf(deck.getByLabel("Ask Lead"), 'Re: "确认构建产物入库方式" (@t7): ');
    await deck.getByLabel("Ask Lead").fill("");
    await card("WEB-GPU").locator("[data-snooze-menu]").click();
    await card("WEB-GPU").locator('[data-snooze="1d"]').click();
    await laneIs(deck, { ids: "WEB-DIST WEB-NAME" }, "after Snooze");
    if ((await deckInbox(deck)) !== "WEB-DIST WEB-NAME") throw new Error("the Inbox after Snooze lists " + (await deckInbox(deck)));
    await deck.evaluate(() => localStorage.removeItem("loomr.snooze"));
    await deck.reload();
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU WEB-NAME" }, "snooze cleared");
    await card("WEB-NAME").locator("[data-reply-open]").click();
    const own = card("WEB-NAME").getByLabel("Reply to WEB-NAME");
    await own.fill("就叫工作台");
    await own.press("Enter");
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU", page: "1 / 2" }, "after a typed reply");
    if ((await deckInbox(deck)) !== "WEB-DIST WEB-GPU") throw new Error("the Inbox after a typed reply lists " + (await deckInbox(deck)));
  });
  await deck.context().close();
};

export const deckConfirm = async ({
  freeWorker, humanReply, baseDeck, open, step, laneIs, deckInbox, picksAre, settle, painted, out, deckSends, feed, deckEnv, execDeck, LONG_OPT_B, LONG_OPT_A,
  assertNoOverflow, worker, fileDeck, pickThenConfirm, same, fault, valueOf,
}) => {
  freeWorker();
  await humanReply(baseDeck, "WEB-NAME", "就叫工作台");
  const deck = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const card = (t) => deck.locator('[data-chat-card="' + t + '"]');
  await step("Chat pending cards: nothing is picked at first, a pick sends nothing, Confirm sends the last pick; a confirmed card leaves Chat and Inbox before the reply returns, also when the Inbox is scoped elsewhere; a failed send brings it back; the last one settled by a human decision leaves no trace", async () => {
    // The Chat stays on alpha while the Inbox is scoped to beta: the optimistic hold must still know alpha's threads.
    await deck.evaluate(() => { localStorage.setItem("loomr.repo", "beta"); localStorage.setItem("loomr.chat.repo", "alpha"); });
    await deck.reload();
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU" }, "chat on alpha, Inbox on beta");
    if ((await deckInbox(deck)) !== "BETA-ASK") throw new Error("the Inbox should be scoped to beta, lists " + (await deckInbox(deck)));
    let letGo, reply = "fail";
    const held = new Promise((r) => (letGo = r));
    const posted = [], A = "提交 web/dist/index.html", B = "install.sh 现场构建";
    await deck.route("**/api/reply", async (route) => { posted.push(route.request().postDataJSON().text); if (reply === "fail") return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":false,"step":"send","error":"herdr-core is not running"}' }); await held; return route.continue(); });
    const dist = card("WEB-DIST"), confirm = dist.getByRole("button", { name: "Confirm", exact: true });
    const fill = () => confirm.evaluate((el) => { const c = getComputedStyle(el); return [c.backgroundColor, c.color].join(" on "); });
    await picksAre(dist, null, "a fresh card, its Recommended option included");
    await settle(deck);
    const muted = await fill();
    await dist.locator('[data-recommended="true"]').click();
    await picksAre(dist, A, "after a pick");
    await deck.mouse.move(0, 0);
    await painted(deck); // the pill's colour transition
    if ((await fill()) === muted) throw new Error("Confirm looks the same open and closed: " + muted);
    await deck.screenshot({ path: join(out, "deck-picked.png") });
    await dist.locator('[data-recommended="true"]').click();
    await picksAre(dist, A, "a second click on the picked option keeps it");
    await deck.keyboard.press("ArrowDown");
    await picksAre(dist, B, "an arrow key moves the pick");
    await deck.keyboard.press("ArrowUp");
    await dist.getByRole("radio", { name: B }).click();
    await picksAre(dist, B, "after switching the pick");
    await deck.waitForTimeout(400);
    if (posted.length) throw new Error("a pick alone sent " + posted.join("|"));
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU" }, "picked, not confirmed");
    await confirm.click();
    await deck.getByText(/Failed send → WEB-DIST/).waitFor();
    if (posted.join("|") !== B) throw new Error("Confirm sent " + posted.join("|") + ", the last pick was " + B);
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU" }, "after a failed send");
    await picksAre(dist, null, "a card back from a failed send");
    reply = "hold";
    await dist.locator('[data-recommended="true"]').click();
    await confirm.click();
    await laneIs(deck, { ids: "WEB-GPU", page: null }, "while the reply is on its way");
    await deck.waitForTimeout(600);
    await laneIs(deck, { ids: "WEB-GPU" }, "still gone while the reply is on its way");
    letGo();
    await deck.getByText(/Delivered → /).waitFor();
    await deck.unroute("**/api/reply");
    if (!deckSends.some(([t, text]) => t === "t1" && text.includes("WEB-DIST human answered (提交 web/dist/index.html)"))) throw new Error("the Lead that asked never got the answer: " + JSON.stringify(deckSends));
    await deck.evaluate(() => localStorage.setItem("loomr.repo", ""));
    await deck.reload();
    await laneIs(deck, { ids: "WEB-GPU" }, "after a reload");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-GPU") throw new Error("the Inbox after the answer lists " + (await deckInbox(deck)));
    // A pick outlives a new state, but never the question it was made for: the same options asked again start unpicked.
    // `arrives` is the state that carries the event itself, so an earlier one still on its way cannot pass for it.
    const arrives = (body) => deck.waitForResponse(async (r) => new URL(r.url()).pathname === "/api/state" && r.status() === 200 && (await r.json()).threads.find((t) => t.thread === "WEB-GPU")?.latest.summary === body);
    await card("WEB-GPU").locator('[data-recommended="true"]').click();
    let next = arrives("still waiting");
    await feed(["reply", "WEB-GPU", "--kind", "progress", "-"], "still waiting", deckEnv, execDeck);
    await next; await deck.waitForTimeout(200);
    await picksAre(card("WEB-GPU"), LONG_OPT_B, "a pick after a new state");
    next = arrives("asked again");
    await feed(["reply", "WEB-GPU", "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--option", LONG_OPT_A, "--option", LONG_OPT_B, "--recommend", LONG_OPT_B, "-"], "asked again", deckEnv, execDeck);
    await next; await deck.waitForTimeout(200);
    await picksAre(card("WEB-GPU"), null, "the question asked again");
    await humanReply(baseDeck, "WEB-GPU", "先不上"); // only a human settles an approval question
    await card("WEB-GPU").waitFor({ state: "detached", timeout: 8000 });
    if (await deck.locator("[data-chat-pending]").count()) throw new Error("an empty lane is left in the chat");
    if ((await deckInbox(deck)) !== "BETA-ASK") throw new Error("the Inbox after the decision lists " + (await deckInbox(deck)));
    await assertNoOverflow(deck);
    await deck.context().close();
  });
  await step("an answer given in the worker view, by the timeline's option or typed in the composer, names the card and the commit on screen; the ledger binds an approval to both, and the toast says whether it was one", async () => {
    const p = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await p.locator('[data-terminal="t7"]').click();
    const w = p.locator('section[data-worker="t7"]');
    for (const [head, typed, text, note] of [["1".repeat(40), false, "Approve", "approved"], ["2".repeat(40), true, "Approve", "approved"], ["3".repeat(40), true, "Approve it, once the docs are in", "not an approval"]]) {
      const question = "Ship " + head.slice(0, 7) + "?";
      await feed(["reply", "WEB-DIST", "--kind", "blocked", "--role", "lead", "--blocked-kind", "awaiting_approval", "--head", head, "--option", "Approve", "--option", "Hold", "--recommend", "Approve", "-"], question, { ...deckEnv, ...worker("t7") }, execDeck);
      const ask = w.locator('[data-kind="blocked"]').filter({ hasText: question }), card = (await readEvents(fileDeck)).at(-1);
      await ask.getByRole("radio", { name: /Approve/ }).waitFor();
      const answered = p.waitForResponse((r) => new URL(r.url()).pathname === "/api/reply");
      if (typed) { await w.getByLabel(/^Message /).fill(text); await p.keyboard.press("Enter"); } else await pickThenConfirm(ask, /Approve/);
      const r = await answered, bound = note === "approved" ? [card.id, head] : [null, null];
      same(r.request().postDataJSON(), { thread: "WEB-DIST", text, expected_event_id: card.id, expected_head: head }, "what the " + (typed ? "composer" : "option") + " sent");
      if (r.status() !== 200) throw new Error("the server answered " + r.status() + ": " + (await r.text()));
      await p.getByText("logged as your reply · " + note).waitFor();
      const said = (await readEvents(fileDeck)).findLast((e) => e.thread === "WEB-DIST" && e.kind === "reply");
      same([said.role, said.body, said.approval_of ?? null, said.approved_head ?? null], ["human", text, ...bound], "the answer in the log");
      await ask.getByRole("radio").first().waitFor({ state: "detached" });
    }
    await p.context().close();
  });
  await step("words sent before the page has shown a new question do not answer it: they come back to the composer with the reason, and Enter again, with the question on screen, is the answer", async () => {
    const p = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await p.locator('[data-terminal="t7"]').click();
    const w = p.locator('section[data-worker="t7"]'), box = w.getByLabel(/^Message /), question = "Which folder goes first?", text = "web/ first";
    const send = async (path) => { const sent = p.waitForResponse((r) => new URL(r.url()).pathname === path); await box.press("Enter"); const r = await sent; return [r.status(), r.request().postDataJSON()]; };
    await box.fill(text);
    let letGo;
    const held = new Promise((r) => (letGo = r));
    await p.route("**/api/state", async (route) => { await held; await route.continue(); });
    await feed(["reply", "WEB-DIST", "--kind", "blocked", "--role", "lead", "--blocked-kind", "needs_input", "-"], question, { ...deckEnv, ...worker("t7") }, execDeck);
    const card = (await readEvents(fileDeck)).at(-1);
    fault.expectStatus = 409;
    const [status, { key, ...talk }] = await send("/api/terminal/send");
    same([status, talk, key.length], [409, { id: "t7", text }, 26], "what a page showing no question sent");
    await p.getByText("Not sent → t7 · the question changed").waitFor();
    await valueOf(box, text);
    same((await readEvents(fileDeck)).at(-1).id, card.id, "the last event in the log");
    letGo();
    await w.locator('[data-kind="blocked"]').filter({ hasText: question }).waitFor();
    same(await send("/api/reply"), [200, { thread: "WEB-DIST", text, expected_event_id: card.id }], "what the next Enter sent");
    await p.getByText("logged as your reply").waitFor();
    await p.context().close();
  });
  await step("a worker's question to its Lead reads Lead handling in the worker view while it is open, with no options, no red dot and no Inbox card; once the Lead decides it reads Answered", async () => {
    const p = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await p.locator('[data-terminal="t7"]').click();
    const w = p.locator('section[data-worker="t7"]'), question = "Widen OWNS to a.js?", ask = w.locator('[data-kind="blocked"]').filter({ hasText: question });
    await feed(["reply", "WEB-DIST", "--kind", "blocked", "--role", "worker", "--blocked-kind", "needs_input", "--option", "Widen", "--option", "Hold", "-"], question, { ...deckEnv, ...worker("t7") }, execDeck);
    await ask.getByText("Lead handling · Needs input").waitFor();
    same([await ask.getAttribute("data-open"), await ask.getByRole("radio").count(), await ask.getByText(/Answered|Waiting on you/).count(), await ask.locator(".tl-dot.red").count()], ["true", 0, 0, 0], "the open question");
    if ((await deckInbox(p)).split(" ").includes("WEB-DIST")) throw new Error("the worker's question is in the Inbox");
    await feed(["reply", "WEB-DIST", "--kind", "decision", "--role", "lead", "-"], "widened", deckEnv, execDeck);
    await ask.getByText("Answered").waitFor();
    same(await ask.getAttribute("data-open"), null, "the closed question");
    await p.context().close();
  });
};

// Dismiss: an obsolete card closes for good from either surface, approving nothing and telling the Lead that owns it. A failed one comes back
// with the reason on it. Phones keep the extra button inside the card, paper and ink only.
export const deckDismiss = async ({
  freeWorker, fileDeck, step, open, baseDeck, settle, assertNoOverflow, assertCardFoot, assertInkOnly, assertAllWhite, laneIs, out, deckInbox, deckSends, same,
}) => {
  freeWorker();
  const card = (p, t) => p.locator('[data-chat-card="' + t + '"]');
  const decided = async (t) => (await readEvents(fileDeck)).filter((e) => e.thread === t && e.kind === "decision" && e.role === "human").map((e) => e.body);
  for (const w of [375, 320]) {
    await step(`Dismiss, phone ${w}px: the button sits whole in every card's footer in Inbox and Chat, zero overflow, paper and ink only`, async () => {
      const p = await open({ url: baseDeck, viewport: { width: w, height: w === 320 ? 640 : 844 }, colorScheme: "light", isMobile: true, hasTouch: true });
      await p.getByRole("tab", { name: /Inbox/ }).click();
      await p.locator('[data-pending-card="WEB-GPU"] [data-dismiss="WEB-GPU"]').waitFor();
      await settle(p);
      await assertNoOverflow(p); await assertCardFoot(p); await assertInkOnly(p, w + " inbox dismiss"); await assertAllWhite(p, w + " inbox dismiss");
      await p.getByRole("tab", { name: "Chat" }).click();
      await laneIs(p, { ids: "WEB-DIST WEB-GPU WEB-NAME" }, w + "px lane");
      await card(p, "WEB-DIST").locator("[data-dismiss]").waitFor();
      await settle(p);
      await assertNoOverflow(p); await assertCardFoot(p); await assertInkOnly(p, w + " chat dismiss"); await assertAllWhite(p, w + " chat dismiss");
      await p.screenshot({ path: join(out, "phone-" + w + "-dismiss.png") });
      await p.context().close();
    });
  }
  const deck = await open({ url: baseDeck, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  await step("Dismiss: a failed one keeps the card in Chat and Inbox with an inline reason; a good one takes it out of both at once, logs a human decision that approves nothing, and tells the owning Lead alone, once, when the question was its own", async () => {
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU WEB-NAME" }, "the lane");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-DIST WEB-GPU WEB-NAME") throw new Error("the Inbox lists " + (await deckInbox(deck)));
    const gpu = (await (await deck.request.get(baseDeck + "/api/state")).json()).threads.find((t) => t.thread === "WEB-GPU");
    const posted = [];
    let mode = "fail";
    await deck.route("**/api/reply", async (route) => {
      posted.push(route.request().postDataJSON());
      if (mode === "fail") return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":false,"step":"dismiss","error":"feed is locked"}' });
      return route.continue();
    });
    const sendsBefore = deckSends.length;
    await card(deck, "WEB-GPU").locator("[data-dismiss]").click();
    await card(deck, "WEB-GPU").locator("[data-dismiss-error]").getByText("Dismiss failed · feed is locked").waitFor();
    await deck.locator('[data-pending-card="WEB-GPU"] [data-dismiss-error]').waitFor();
    await laneIs(deck, { ids: "WEB-DIST WEB-GPU WEB-NAME" }, "after a failed Dismiss");
    same(posted, [{ thread: "WEB-GPU", dismiss: true, expected_event_id: gpu.blocked_event_id }], "the Dismiss request");
    await assertNoOverflow(deck); await assertCardFoot(deck); await assertInkOnly(deck, "desktop dismiss error");
    await deck.screenshot({ path: join(out, "desktop-dismiss-error.png") });
    mode = "pass";
    await card(deck, "WEB-GPU").locator("[data-dismiss]").click();
    await laneIs(deck, { ids: "WEB-DIST WEB-NAME" }, "after Dismiss in Chat");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-DIST WEB-NAME") throw new Error("the Inbox after a Chat Dismiss lists " + (await deckInbox(deck)));
    await deck.getByText(/Dismissed → /).waitFor();
    same(await decided("WEB-GPU"), ["dismissed: obsolete"], "the decision in the log");
    await deck.locator('[data-pending-card="WEB-DIST"] [data-dismiss="WEB-DIST"]').click();
    await laneIs(deck, { ids: "WEB-NAME", page: null }, "after Dismiss in the Inbox");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-NAME") throw new Error("the Inbox after an Inbox Dismiss lists " + (await deckInbox(deck)));
    await deck.unroute("**/api/reply");
    await deck.reload();
    await laneIs(deck, { ids: "WEB-NAME", page: null }, "after a reload");
    if ((await deckInbox(deck)) !== "BETA-ASK WEB-NAME") throw new Error("the Inbox after a reload lists " + (await deckInbox(deck)));
    const ev = (await readEvents(fileDeck)).filter((e) => (e.thread === "WEB-GPU" || e.thread === "WEB-DIST") && e.kind === "decision");
    if (ev.length !== 2 || ev.some((e) => e.approval_of)) throw new Error("a Dismiss recorded an approval: " + JSON.stringify(ev));
    const told = (t) => ["t1", "<loomr> " + t + " human decision (dismissed: obsolete) · loomr show " + t];
    same(deckSends.slice(sendsBefore), [told("WEB-GPU"), told("WEB-DIST")], "who a Dismiss told");
    await assertNoOverflow(deck); await assertInkOnly(deck, "desktop after dismiss");
  });
  await deck.context().close();
};
