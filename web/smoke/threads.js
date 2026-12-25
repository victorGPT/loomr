import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { serve } from "../../cli/serve.js";

export const inbox = async ({ open, step, cite, quoteSays, valueOf, assertNoOverflow, out, assertCardFoot, freeWorker }) => {
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", theme: "dark" });
  const composer = page.getByLabel("Ask Lead");
  await step("Inbox Quote fills the Lead composer with the thread's context, closes a worker view, and focuses it", async () => {
    await page.locator('[data-terminal="t9"]').click();
    await page.locator('section[data-worker="t9"]').waitFor();
    await page.getByRole("tab", { name: /Inbox/ }).click();
    const pendingQuote = page.locator('[data-pending-card="WEB-DIST"] [data-cite]');
    await cite(pendingQuote);
    await quoteSays(pendingQuote, "Quoted");
    await composer.waitFor();
    const want = 'Re: "确认构建产物入库方式" (@t7): ';
    await valueOf(composer, want);
    if (!(await composer.evaluate((el) => el === document.activeElement))) throw new Error("composer not focused");
    await page.locator('[data-pending-card="WEB-DIST"] [data-cite]').click();
    if ((await composer.inputValue()) !== want) throw new Error("a second Quote duplicated the quote");
    await quoteSays(pendingQuote, "Quote");
    if (await page.getByText(/Quoted into composer/).count()) throw new Error("Quote still raises a toast");
    await assertNoOverflow(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-pending.png") });
  });
  const snoozeOf = (p = page) => p.evaluate(() => JSON.parse(localStorage.getItem("loomr.snooze") || "{}"));
  const badge = () => page.getByRole("tab", { name: /Inbox/ }).innerText();
  await step("Inbox 1d / 3d persist to localStorage, hide the card, and Threads Snoozed can Unsnooze them", async () => {
    const before = await badge();
    const t0 = Date.now();
    await page.locator('[data-pending-card="WEB-DIST"] [data-snooze-menu]').click();
    await page.locator('[data-pending-card="WEB-DIST"] [role="menu"]').waitFor();
    await assertCardFoot(page);
    await page.locator('[data-pending-card="WEB-DIST"] [data-snooze="1d"]').click();
    await page.locator('[data-pending-card="WEB-DIST"]').waitFor({ state: "detached" });
    await page.getByText(/Snoozed 1d → /).waitFor();
    const s1 = await snoozeOf();
    if (Math.abs(s1["WEB-DIST"] - (t0 + 86400000)) > 10000) throw new Error("1d stored " + s1["WEB-DIST"]);
    if ((await badge()) === before) throw new Error("Inbox count did not drop: " + before);
    await page.locator('[data-pending-card="WEB-GPU"] [data-snooze-menu]').click();
    await page.locator('[data-pending-card="WEB-GPU"] [data-snooze="3d"]').click();
    await page.locator('[data-pending-card="WEB-GPU"]').waitFor({ state: "detached" });
    const s3 = await snoozeOf();
    if (Math.abs(s3["WEB-GPU"] - (t0 + 3 * 86400000)) > 10000) throw new Error("3d stored " + s3["WEB-GPU"]);
    await page.locator('[data-stuck-card="t6"]').waitFor();
    freeWorker();
    await page.getByText("No pending decisions").waitFor();
    await page.locator("[data-goto-snoozed]").getByText("2 snoozed · View").click();
    const grp = page.locator('[data-deliverable-group="snoozed"]');
    await grp.locator('[data-stream-card="WEB-DIST"][data-compact="row"] [data-row-time]').getByText(/^in \d+h$/).waitFor();
    await grp.locator('[data-stream-card="WEB-GPU"][data-compact="row"] [data-row-time]').getByText(/^in \d+d/).waitFor();
    if (await grp.locator("[data-unsnooze]").count()) throw new Error("snoozed rows should fold Unsnooze away until opened");
    await assertNoOverflow(page);
    await grp.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-snoozed.png") });
    await grp.locator('[data-compact-row="WEB-DIST"]').click();
    await grp.locator('[data-stream-card="WEB-DIST"] [data-task-status]').getByText(/^in \d+h$/).waitFor();
    await grp.locator('[data-unsnooze="WEB-DIST"]').click();
    await grp.locator('[data-compact-row="WEB-GPU"]').click();
    await grp.locator('[data-unsnooze="WEB-GPU"]').click();
    await grp.waitFor({ state: "detached" });
    if (Object.keys(await snoozeOf()).length) throw new Error("snooze map not cleared");
    await page.getByRole("tab", { name: /Inbox/ }).click();
    await page.locator('[data-pending-card="WEB-DIST"]').waitFor();
    await page.locator('[data-pending-card="WEB-GPU"]').waitFor();
  });
  await page.context().close();
  const clocked = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", theme: "dark", before: (p) => p.clock.install() });
  try {
    await step("an expired snooze rebounds to Inbox by itself, also after a reload", async () => {
      const snoozeMs = 600_000;
      await clocked.evaluate((ms) => localStorage.setItem("loomr.snooze", JSON.stringify({ "WEB-DIST": Date.now() + ms })), snoozeMs);
      await clocked.reload();
      await clocked.locator('[data-pending-card="WEB-GPU"]').waitFor();
      if (await clocked.locator('[data-pending-card="WEB-DIST"]').count()) throw new Error("snoozed card still in Inbox after reload");
      await clocked.clock.fastForward(snoozeMs + 100);
      await clocked.locator('[data-pending-card="WEB-DIST"]').waitFor();
      if (Object.keys(await snoozeOf(clocked)).length) throw new Error("expired entry kept");
    });
  } finally {
    await clocked.context().close();
  }
};

const threadGroups = async ({ refuse, reads }, page) => {
  await page.getByRole("tab", { name: /Threads/ }).click();
  await page.getByPlaceholder("Search threads…").waitFor();
  const groupKeys = await page.locator("[data-deliverable-group]").evaluateAll((els) => els.map((e) => e.getAttribute("data-deliverable-group")));
  refuse(JSON.stringify(groupKeys) !== JSON.stringify(["live", "unverified", "verified"]), () => "Threads groups should read live, unverified, verified: " + groupKeys);
  const board = await page.locator('[role="tabpanel"]').innerText();
  for (const old of ["Done", "Stalled", "Recent", "Queued", "Active"]) refuse(new RegExp("\\b" + old + "\\b").test(board), () => "the Threads tab still says " + old);
  const unverified = page.locator('[data-deliverable-group="unverified"]');
  // Unverified is open: a plain header, no fold toggle; its fresh rows show, the 5-day-old DELIV rows wait behind +5 older.
  refuse(await unverified.locator("[data-group-toggle]").count(), "Unverified should not fold");
  if (!/^Unverified \(10\)$/.test((await unverified.locator(".grp").first().innerText()).trim())) throw new Error("Unverified header reads " + (await unverified.locator(".grp").first().innerText()));
  const freshIds = await unverified.locator("[data-compact-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-compact-row")));
  refuse(JSON.stringify([...freshIds].sort()) !== JSON.stringify(["BETA-DOCS", "O-WEB", "WEB-HIST", "WEB-MD", "WEB-PERM"]), () => "Unverified should show its 5 fresh rows: " + freshIds);
  const older = unverified.locator('[data-group-more="unverified"]');
  reads((await older.innerText()).trim(), "+5 older", "the aged row reads ");
  await older.click();
  const all = await unverified.locator("[data-compact-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-compact-row")));
  refuse(all.length !== 10 || !all.slice(5).every((id) => /^DELIV-/.test(id)), () => "+5 older should add the DELIV rows last: " + all);
  // Every row waiting for a verify wears an amber dot; the worker stuck on a terminal prompt wears a red one.
  const dots = await unverified.locator("[data-compact-row]").evaluateAll((els) => els.map((e) => { const d = e.querySelector(".dot"); return { id: e.getAttribute("data-compact-row"), label: d?.getAttribute("data-task-status"), dot: d ? getComputedStyle(d).backgroundColor : null }; }));
  for (const r of dots) {
    const [cr, cg, cb] = (r.dot?.match(/[\d.]+/g) ?? []).map(Number);
    const ok = r.id === "WEB-PERM" ? r.label === "Blocked" && cr > 150 && cr > cg * 1.5 && cr > cb * 1.2 : r.label === "Unverified" && cr > 180 && cr > cg && cg > cb * 1.3 && cb < 120;
    refuse(!ok, () => "Unverified row dot is off: " + JSON.stringify(r));
  }
  await unverified.getByRole("button", { name: "Show less", exact: true }).click();
  refuse((await unverified.locator("[data-compact-row]").count()) !== 5, "Show less should fold back to the fresh rows");
  for (const k of ["verified", "snoozed"]) refuse(await page.locator(`[data-deliverable-group="${k}"] [data-stream-card]`).count(), () => k + " should be folded");
  const verified = page.locator('[data-deliverable-group="verified"]');
  refuse((await verified.locator('[data-group-toggle="verified"]').getAttribute("aria-expanded")) !== "false", "Verified should start folded");
  // Non-Live rows are one line by default: title + status dot + time, no body, links or actions.
  refuse((await unverified.locator('[data-compact="row"]').count()) !== 5, "Unverified rows should all be compact by default");
  refuse(await unverified.locator("[data-cite], [data-pin], [data-stream-latest], [data-history-toggle], [data-unsnooze]").count(), "compact rows leak body/links/actions");
  for (const h of await unverified.locator('[data-compact="row"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) refuse(h > 48, () => "compact row is not one line: " + h + "px");
  const titleClip = await unverified.locator('[data-compact-row="WEB-HIST"] [data-row-title]').evaluate((el) => ({ ws: getComputedStyle(el).whiteSpace, of: getComputedStyle(el).textOverflow }));
  refuse(titleClip.ws !== "nowrap" || titleClip.of !== "ellipsis", () => "compact title should truncate on one line: " + JSON.stringify(titleClip));
};

const threadLive = async ({ refuse, reads, assertEngine, out, chroma }, page) => {
  const unverified = page.locator('[data-deliverable-group="unverified"]');
  // Live keeps full cards and holds only a working terminal.
  const live = page.locator('[data-deliverable-group="live"]');
  refuse(await live.locator('[data-compact="row"]').count(), "Live must not fold to rows");
  const liveIds = await live.locator("[data-stream-card]").evaluateAll((els) => els.map((e) => e.getAttribute("data-stream-card")));
  refuse(JSON.stringify(liveIds) !== JSON.stringify(["WEB-UI"]), () => "Live should hold only the working WEB-UI: " + liveIds);
  refuse((await live.locator('[data-stream-card="WEB-UI"] [data-task-status]').innerText()).trim() !== "Live", "a working terminal should read Live");
  await assertEngine(live.locator('[data-stream-card="WEB-UI"] [data-card-foot] [data-engine]'), "opus · max");
  await page.screenshot({ path: join(out, "desktop-engine-card.png") });
  // A worker whose terminal hc reports blocked is not working: it sits in Unverified and its card badges a loud Blocked.
  await unverified.locator('[data-compact-row="WEB-PERM"]').click();
  const perm = unverified.locator('[data-stream-card="WEB-PERM"] [data-terminal-blocked="t6"]');
  reads((await perm.innerText()).trim(), "Blocked", "terminal-blocked badge reads ");
  refuse(await page.locator('[data-stream-card="WEB-PERM"] [data-engine]').count(), "a dispatch that names no model shows one");
  const permDot = await perm.evaluate((el) => { const d = el.parentElement.querySelector(".dot"); return d ? getComputedStyle(d).backgroundColor : ""; });
  const [pr, pg, pb] = (permDot.match(/[\d.]+/g) ?? []).map(Number);
  refuse(!(pr > 150 && pr > pg * 1.5 && pr > pb * 1.2), () => "terminal-blocked status dot is not red: " + permDot);
  const permInk = await perm.evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).fontWeight]);
  refuse(chroma(permInk[0]) > 0.06 || Number(permInk[1]) < 500, () => "terminal-blocked label should be weighted ink, not colour: " + permInk.join(" "));
  await unverified.locator('[data-stream-card="WEB-PERM"] [data-compact-row="WEB-PERM"][aria-expanded="true"]').click();
  await unverified.locator('[data-stream-card="WEB-PERM"][data-compact="row"]').waitFor();
  await page.locator('[data-deliverable-group="live"]').evaluate((el) => el.closest("[data-scroll-viewport]").scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(out, "desktop-compact-threads.png") });
};

const threadVerified = async ({ refuse, reads, same, out, assertCardFoot, cite, quoteSays, valueOf }, page, composer) => {
  const verified = page.locator('[data-deliverable-group="verified"]');
  // Clicking a row opens the full card in place; clicking its head again folds it back.
  // WEB-API is VERIFIED: open the folded Verified group to reach it.
  await verified.locator('[data-group-toggle="verified"]').click();
  // WEB-API is VERIFIED with no live terminal: its row shows a ✓ (no dot), its card head the same grey ✓, a quiet @t3, its Quote no (@t3).
  refuse((await verified.locator('[data-compact-row="WEB-API"] [data-verified-mark]').innerText()).trim() !== "✓", "verified row should show ✓");
  await verified.locator('[data-compact-row="WEB-API"]').click();
  await verified.locator('[data-stream-card="WEB-API"][data-compact="open"] [data-cite]').waitFor();
  const apiCard = verified.locator('[data-stream-card="WEB-API"]');
  refuse((await apiCard.locator(".kick [data-verified-mark]").innerText()).trim() !== "✓" || await apiCard.locator(".kick .dot").count(), "the verified card head should carry the ✓, not a dot");
  const past = apiCard.locator("[data-card-foot] [data-past-worker]");
  reads((await past.innerText()).trim(), "@t3", "verified card should name who ran it, reads ");
  reads(await past.getAttribute("title"), "@t3 · no longer live", "the gone terminal lost its tooltip: ");
  // On a desk the gone @t3 opens WEB-API's own record in the middle column (the DELIV threads ran on t3 too), read-only: no Terminal, no composer.
  await past.click();
  const gone = page.locator('section[data-worker="t3"]');
  await gone.locator("[data-goal] h2").waitFor();
  reads((await gone.locator("[data-goal] h2").innerText()).trim(), "HTTP API 契约回归", "the past @t3 opened another thread: ");
  refuse(!(await gone.locator("[data-goal]").innerText()).includes("WEB-API"), "the past worker view does not name WEB-API");
  // The record's events are read on demand (GET /api/thread/<id>): the goal shows from the row first, the Timeline once they come.
  await gone.locator('ol[aria-label="Timeline"] [data-kind="evidence"]').first().waitFor({ timeout: 5000 }).catch(() => { throw new Error("the past worker view has no Timeline evidence"); });
  same(await gone.locator("[data-led]").evaluateAll((els) => els.map((e) => e.className + " " + e.parentElement.innerText.trim())), ["dot hollow Offline"], "a gone terminal's LED");
  refuse(await gone.getByRole("button", { name: "Terminal" }).count(), "an offline worker must not offer a live Terminal");
  refuse(await gone.locator("textarea, [data-cbox]").count(), "an offline worker must not offer a composer");
  refuse(!/no longer live/.test(await gone.locator("[data-offline-note]").innerText()), "the offline worker view does not say it is read-only");
  refuse(await page.locator('[role="dialog"]').count(), "the past @t3 opened a terminal sheet");
  await page.screenshot({ path: join(out, "desktop-past-worker.png") });
  await gone.getByRole("button", { name: "Back to Chat" }).click();
  await gone.waitFor({ state: "detached" });
  await composer.waitFor();
  refuse(await apiCard.locator("[data-card-foot] [data-verified-mark]").count() || /✓|verified/i.test(await apiCard.locator("[data-card-foot]").innerText()), "the footer repeats Verified");
  reads(((await apiCard.innerText()).match(/verified/gi) ?? []).length, 1, "Verified should be said once: ");
  await assertCardFoot(page);
  await cite(apiCard.locator("[data-cite]"));
  await quoteSays(apiCard.locator("[data-cite]"), "Quoted");
  await page.screenshot({ path: join(out, "desktop-verified-card.png") });
  await quoteSays(apiCard.locator("[data-cite]"), "Quote");
  await valueOf(composer, 'Re: "HTTP API 契约回归" (WEB-API): ');
  await composer.fill("");
  await verified.locator('[data-stream-card="WEB-API"] [data-compact-row="WEB-API"][aria-expanded="true"]').click();
  await verified.locator('[data-stream-card="WEB-API"][data-compact="row"]').waitFor();
  await verified.locator('[data-compact-row="WEB-API"]').click();
  const collapse = apiCard.getByRole("button", { name: "Collapse", exact: true });
  refuse((await collapse.getAttribute("title")) !== "Collapse", "the collapse button has no tooltip");
  const corner = await collapse.evaluate((e) => { const b = e.getBoundingClientRect(), c = e.closest("article").getBoundingClientRect(); return [c.right - b.right, b.top - c.top]; });
  refuse(corner.some((d) => d < 0 || d > 20), () => "the collapse button is not in the card's top-right corner: " + corner);
  await collapse.click();
  await verified.locator('[data-stream-card="WEB-API"][data-compact="row"]').waitFor();
  refuse(await page.locator('[data-deliverable-group="live"] [data-collapse]').count(), "a Live card has nothing to collapse to");
};

const threadHistory = async ({ reads, refuse, valueOf, assertNoOverflow, out, foundAre }, page, composer) => {
  const unverified = page.locator('[data-deliverable-group="unverified"]');
  await unverified.locator('[data-compact-row="WEB-HIST"]').click();
  await unverified.locator('[data-stream-card="WEB-HIST"][data-compact="open"]').waitFor();
  const link = page.locator('[data-stream-card="WEB-HIST"] [data-pin] a[href]').first();
  reads(await link.getAttribute("href"), "https://example.com/loomr/stars-preview", "WEB-HIST open link href ");
  await composer.fill("先看这个");
  await page.locator('[data-stream-card="WEB-HIST"] [data-cite]').click();
  await valueOf(composer, '先看这个\nRe: "前十明星候选页与动态历史批加载回归" (WEB-HIST): ');
  refuse(!(await composer.evaluate((el) => el === document.activeElement)), "composer not focused after Threads Quote");
  await composer.fill("");
  await page.locator('[data-deliverable-group="live"] [data-stream-card="WEB-UI"]').waitFor();
  await page.locator('[data-deliverable-group="unverified"] [data-stream-card="WEB-HIST"]').waitFor();
  await page.locator('[data-deliverable-group="verified"] [data-stream-card="WEB-API"]').waitFor();
  // Every visible card appears strictly once (14-event WEB-HIST occupies 1 card); an unverified thread with no worker stays one line.
  const ids = await page.locator("[data-stream-card]").evaluateAll((els) => els.map((e) => e.getAttribute("data-stream-card")));
  refuse(ids.length !== new Set(ids).size, () => "duplicate stream cards: " + ids.join(","));
  refuse(ids.filter((x) => x === "WEB-HIST").length !== 1, "WEB-HIST should occupy 1 card");
  refuse((await page.locator('[data-stream-card="BETA-DOCS"]').getAttribute("data-compact")) !== "row", "BETA-DOCS (no live worker) should be one compact row by default");
  const histCard = page.locator('[data-stream-card="WEB-HIST"]');
  await histCard.locator("[data-stream-latest]").getByText("前十明星候选页做完了").waitFor();
  await assertNoOverflow(page);
  await page.getByPlaceholder("Search threads…").scrollIntoViewIfNeeded();
  await page.locator('[data-deliverable-group="live"]').evaluate((el) => el.closest("[data-scroll-viewport]").scrollTo(0, 0));
  await page.mouse.move(0, 0);
  await page.waitForTimeout(4200);
  await page.screenshot({ path: join(out, "desktop-deliverables.png") });
  await page.screenshot({ path: join(out, "desktop-compact-unfolded.png") });
  // Expand history: default shows recent 10 items + Older (4 more); clicking Older reveals all 14.
  await histCard.locator('[data-history-toggle="WEB-HIST"]').getByText("14 events").click();
  await histCard.locator('[data-history-list="WEB-HIST"]').waitFor();
  const firstBatch = await histCard.locator("[data-history-item]").count();
  refuse(firstBatch !== 10, () => `expected 10 history items initially, got ${firstBatch}`);
  const moreBtn = histCard.locator('[data-history-more="WEB-HIST"]');
  await moreBtn.getByText(/Older \(4 more\)/).waitFor();
  await moreBtn.click();
  const allBatch = await histCard.locator("[data-history-item]").count();
  refuse(allBatch !== 14, () => `expected 14 history items after Older, got ${allBatch}`);
  refuse(await moreBtn.count(), "Older button still visible after loading all history");
  await histCard.locator('[data-history-toggle="WEB-HIST"]').click();
  await histCard.locator('[data-history-panel="WEB-HIST"]').waitFor({ state: "detached" });
  // Search hits an old historical event and automatically surfaces its summary on the task card.
  const searchBox = page.getByLabel("Search threads");
  await searchBox.fill("Safari 封面黑屏");
  await foundAre(page, "WEB-HIST");
  const pill = await searchBox.evaluate((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el), x = el.parentElement.querySelector('[aria-label="Clear search"]').getBoundingClientRect();
    return { full: parseFloat(cs.borderTopLeftRadius) >= r.height / 2 && parseFloat(cs.borderBottomRightRadius) >= r.height / 2, pads: [cs.paddingLeft, cs.paddingRight], clear: [x.top - r.top, r.bottom - x.bottom, r.right - x.right].map(Math.round) };
  });
  refuse(JSON.stringify(pill) !== JSON.stringify({ full: true, pads: ["36px", "36px"], clear: [6, 6, 6] }), () => "the search box is not a pill with its × centred in the cap: " + JSON.stringify(pill));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(out, "desktop-deliverables-search.png") });
  await histCard.locator("[data-stream-latest]").getByText("Safari 封面黑屏").waitFor();
  // Cross-group search also reveals folded groups without needing manual expand.
  await searchBox.fill("整理 README");
  await foundAre(page, "BETA-DOCS");
  await page.locator('[data-stream-card="BETA-DOCS"]').getByText("整理 README 的安装段落").waitFor();
  await page.getByLabel("Clear search").click();
  await histCard.locator("[data-stream-latest]").getByText("前十明星候选页做完了").waitFor();
};

const threadUnfold = async ({ refuse, assertNoOverflow }, page) => {
  // BETA-DOCS is a fresh Unverified row: unfolding it shows the card and its long body expand still works.
  await page.locator('[data-compact-row="BETA-DOCS"]').getByText("整理 README 的安装段落").waitFor();
  await page.locator('[data-compact-row="BETA-DOCS"]').click();
  await page.locator('[data-stream-card="BETA-DOCS"]').getByRole("button", { name: /^Show more/ }).click();
  await page.locator('[data-stream-card="BETA-DOCS"]').getByText("结尾").waitFor();
  // Threads cards carry one action, Quote (plus Unsnooze while snoozed): no Reply, no Copy / Open buttons; the link itself opens.
  const cards = page.locator('[data-stream-card]:not([data-compact="row"])'), nCards = await cards.count();
  refuse(await page.locator('[data-compact="row"] [data-cite]').count(), "compact rows carry no Quote");
  refuse(await page.locator('[data-stream-card] [data-reply-toggle], [data-stream-card] [aria-label="Copy link"], [data-stream-card] [aria-label="Open link"], [data-stream-card] input[aria-label^="Reply to"]').count(), "Threads card still shows Reply / Copy / Open");
  refuse((await page.locator('[data-stream-card]:not([data-compact="row"]) [data-cite]').count()) !== nCards, "every open Threads card needs exactly one Quote");
  refuse(await page.locator('[data-stream-card]').getByRole("button", { name: /^(Reply|Copy)$/ }).count(), "Threads card still has a Reply/Copy button");
  await assertNoOverflow(page);
};

export const threads = async (kit) => {
  const { refuse, open, step, assertBrand, assertNoOverflow, assertCardFoot, assertInkOnly, out, assertLongDecisionGeometry } = kit;
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark", theme: "dark" });
  const composer = page.getByLabel("Ask Lead");
  await step("Threads tab: three states (Live full cards first; Unverified open with 5 fresh one-line rows, then +5 older; Verified and Snoozed folded), amber Unverified dots, a red terminal-blocked dot, no Done/Stalled/Recent, verified rows show ✓ and their card names the past worker without repeating Verified, an unfolded card collapses by its chevron, batched history (10 + Older), full-history search, Quote, open link, long body expand, inline reply, zero overflow", async () => {
    await threadGroups(kit, page);
    await threadLive(kit, page);
    await threadVerified(kit, page, composer);
    await threadHistory(kit, page, composer);
    await threadUnfold(kit, page);
  });
  await step("theme toggle switches to light", async () => {
    await page.getByLabel("Light mode").click();
    refuse(await page.evaluate(() => document.documentElement.classList.contains("dark")), "still .dark");
    await page.waitForTimeout(300);
    await assertBrand(page);
  });
  await step("Threads tab light: zero clipping", async () => {
    await assertNoOverflow(page);
    await assertCardFoot(page);
    await assertInkOnly(page, "1440 light threads");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, "desktop-light-deliverables.png") });
  });
  await step("Pending tab light: long options zero overlap", async () => {
    await page.getByRole("tab", { name: /Inbox/ }).click();
    await assertLongDecisionGeometry(page, "WEB-GPU");
    await assertLongDecisionGeometry(page, "WEB-DIST");
    await assertNoOverflow(page);
    await assertCardFoot(page);
    await page.waitForTimeout(300);
    await assertInkOnly(page, "1440 light inbox");
    await page.screenshot({ path: join(out, "desktop-light-pending.png") });
  });
  await step("light WorkerView renders the same GUI timeline", async () => {
    await page.locator('[data-terminal="t9"]').click();
    await page.locator('section[data-worker="t9"] [data-kind="evidence"]').waitFor();
    await assertNoOverflow(page);
    await assertInkOnly(page, "1440 light worker");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, "desktop-light-worker-gui.png") });
    await page.getByLabel("Back to Chat").click();
  });
};

// What an open tab holds: the feed's rows and no events, the newest 20 verified threads, the rest of them and a thread's events
// when somebody opens them, and nothing new in /api/state when only a terminal moved.
export const lanes = async ({ dir, HC, hcExec, feed, worker, receipt, serveEnv, chat, open, step, assertNoOverflow, foundAre }) => {
  mkdirSync(join(dir, "lanes"));
  const fileL = join(dir, "lanes", "loomr.db"), lEnv = { FEED_FILE: fileL }, hcL = { terminals: HC.terminals }, execL = hcExec(hcL), OLD = 45;
  await feed(["post", "--repo", "alpha", "--thread", "LIVE-1", "--title", "A thread at work"], "", lEnv, execL);
  await feed(["dispatch", "LIVE-1", "--worker", "w", "--terminal", "t9", "--accept", "x"], "", lEnv, execL);
  for (let i = 1; i <= OLD; i++) {
    await feed(["post", "--repo", "alpha", "--thread", "OLD-" + i, "--title", "Settled thread " + i], "", lEnv, execL);
    await feed(["reply", "OLD-" + i, "--kind", "progress", "-"], i === 1 ? "The forgotten needle is here" : "step of " + i, { ...lEnv, ...worker("t3") }, execL);
    await feed(["reply", "OLD-" + i, "--kind", "evidence", "--cmd", "bun test", "--exit", "0", "--head", "fee1dead0000", "-"], "done " + i, { ...lEnv, ...worker("t3") }, execL);
  }
  receipt(fileL, "fee1dead0000");
  const srv = serve({ port: 0, env: { ...serveEnv, FEED_FILE: fileL }, exec: execL, chat });
  const got = [], bodies = (path) => got.filter((u) => { const p = u.split("?")[0]; return path.endsWith("/") ? p.startsWith(path) : p === path; }).length;
  const page = await open({ url: "http://127.0.0.1:" + srv.port, viewport: { width: 1440, height: 900 }, colorScheme: "light",
    before: (p) => p.on("response", (r) => { const u = new URL(r.url()); if (r.status() === 200) got.push(u.pathname + u.search); }) });
  const rows = page.locator('[data-stream-list="verified"] [data-stream-card]'), more = page.locator('[data-group-more="verified"]');
  try {
    await step("lanes: Verified counts all 45, its first rows ask the server nothing, Show more pages through the rest", async () => {
      await page.getByRole("tab", { name: /Threads/ }).click();
      const head = page.locator('[data-group-toggle="verified"]');
      await head.getByText("(" + OLD + ")").waitFor();
      await head.click();
      await rows.nth(4).waitFor();
      if ((await rows.count()) !== 5 || bodies("/api/threads")) throw new Error((await rows.count()) + " rows, " + bodies("/api/threads") + " pages read");
      await more.click();
      await rows.nth(29).waitFor();
      await more.click();
      await rows.nth(OLD - 1).waitFor();
      await more.waitFor({ state: "detached" });
      const ids = await rows.evaluateAll((els) => els.map((e) => e.dataset.streamCard));
      if (ids.length !== OLD || new Set(ids).size !== OLD) throw new Error("rows " + ids);
      await assertNoOverflow(page);
    });
    await step("lanes: a thread's events are read when its history opens, once", async () => {
      if (bodies("/api/thread/")) throw new Error("events read before anybody asked");
      await page.locator('[data-compact-row="OLD-1"]').click();
      await page.locator('[data-history-toggle="OLD-1"]').click();
      await page.locator('[data-history-list="OLD-1"]').getByText("The forgotten needle is here").waitFor();
      await page.locator('[data-history-toggle="OLD-1"]').click();
      await page.locator('[data-history-panel="OLD-1"]').waitFor({ state: "detached" });
      await page.locator('[data-history-toggle="OLD-1"]').click();
      await page.locator('[data-history-list="OLD-1"]').waitFor();
      if (bodies("/api/thread/") !== 1) throw new Error(bodies("/api/thread/") + " reads of the events");
    });
    await step("lanes: a terminal that turns idle moves /api/terminals alone; the live thread leaves Live", async () => {
      await page.locator('[data-deliverable-group="live"] [data-stream-card="LIVE-1"]').waitFor();
      const before = bodies("/api/state");
      hcL.terminals = HC.terminals.map((t) => (t.address === "t9" ? { ...t, status: "blocked" } : t));
      await page.locator('[data-deliverable-group="unverified"] [data-stream-card="LIVE-1"]').waitFor({ timeout: 8000 });
      if (bodies("/api/terminals") < 2 || bodies("/api/state") !== before) throw new Error("state bodies " + before + " then " + bodies("/api/state") + ", terminals " + bodies("/api/terminals"));
    });
    await step("lanes: a search finds an old event in a thread the page does not hold", async () => {
      await page.getByLabel("Search threads").fill("forgotten needle");
      await foundAre(page, "OLD-1");
      await page.locator('[data-stream-card="OLD-1"]').getByText("The forgotten needle is here").first().waitFor();
      await page.getByLabel("Search threads").fill("no such words anywhere");
      await page.getByText("No matching threads").waitFor();
    });
  } finally { await page.context().close(); srv.stop(true); }
};

export const mermaid = async ({ ORCH_ROWS, A1_TS, feed, worker, open, step, same, assertInkOnly, assertAllWhite, assertNoOverflow, settle, out }) => {
  const FLOW = "flowchart LR\n  A[Intent] --> B{Verify}\n  B -->|Pass| C[Ship]\n  B -->|Fail| D[Fix]";
  const WIDE = "flowchart LR\n  S1[Ingest Events] --> S2[Validate Schema] --> S3[Render Diagram] --> S4[Theme Tokens] --> S5[Smoke Check] --> S6[Merge Main]";
  const BROKEN = "flowchart LR\n  A -->";
  const PARTIAL = "flowchart LR";
  const CHAT_MD = [
    "Architecture overview:",
    "",
    "```mermaid",
    FLOW,
    "```",
    "",
    "Wide pipeline (case-insensitive fence):",
    "",
    "```MERMAID",
    WIDE,
    "```",
    "",
    "Malformed diagram fallback:",
    "",
    "```mermaid",
    BROKEN,
    "```",
    "",
    "Partial header fallback:",
    "",
    "```mermaid",
    PARTIAL,
    "```",
  ].join("\n");
  ORCH_ROWS.t1.push({ id: "a-mermaid", k: "assistant", text: CHAT_MD, ts: A1_TS + 10_000 });
  await feed(["reply", "WEB-UI", "--kind", "progress", "-"], "Thread diagram:\n\n```mermaid\n" + FLOW + "\n```\n\n" + "Extra context. ".repeat(70), worker("t9"));
  const clip = (p) => p.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.__copied = t; } } }));

  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }], ["phone", { viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true }]]) {
    const phone = name === "phone";
    const page = await open({ ...opts, before: clip });
    try {
      if (phone) await page.locator('[role="tab"][data-tab="chat"]').click();
      const chatPane = page.locator('section[aria-label="Lead chat"]');
      await step(name + " Mermaid: valid Chat flowcharts render inline SVGs in Light & Dark without overflow, toggle Code/Diagram, copy raw source, and fall back cleanly on malformed/partial blocks", async () => {
        const diagrams = chatPane.locator("[data-mermaid-diagram]");
        await diagrams.first().locator("svg").waitFor();
        same(await diagrams.count(), 2, "two valid mermaid diagrams rendered (including uppercase MERMAID)");

        const svg0 = diagrams.first().locator("svg");
        const box0 = await svg0.boundingBox();
        if (!box0 || box0.width < 80 || box0.height < 30) throw new Error("unexpected diagram bbox " + JSON.stringify(box0));
        same(await svg0.locator("rect, path, text").count() > 0, true, "SVG contains rendered shapes and labels");

        // Malformed and partial mermaid blocks stay plain <pre><code> with no [data-mermaid-diagram] / [data-mermaid-toggle].
        const fallbackPres = chatPane.locator('.code-box:not([data-mermaid-box]) pre code.language-mermaid');
        same(await fallbackPres.count(), 2, "malformed and partial blocks fall back to plain <pre><code>");
        same(await fallbackPres.nth(0).isVisible(), true, "malformed block visible as code");
        same(await fallbackPres.nth(1).isVisible(), true, "partial header block visible as code");

        await assertInkOnly(page, name + " mermaid light");
        await assertAllWhite(page, name + " mermaid light");
        await assertNoOverflow(page);

        // Live theme switch Light -> Dark updates SVG colors instantaneously without replacing the SVG node.
        const lightColors = await svg0.evaluate((el) => {
          window.__mermaidSvg = el;
          const rect = el.querySelector("rect");
          return { fg: getComputedStyle(el).color, fill: rect ? getComputedStyle(rect).fill : "" };
        });
        await page.locator('[data-mermaid-diagram]').first().scrollIntoViewIfNeeded();
        await settle(page);
        if (!phone) await page.screenshot({ path: join(out, "desktop-mermaid-light.png") });
        else await page.screenshot({ path: join(out, "phone-mermaid-light.png") });

        // Switch theme to dark via the real theme toggle (desktop header or phone Settings sheet).
        if (phone) {
          await page.locator("[data-settings-open]").click();
          await page.locator('[role="dialog"]').getByLabel("Dark mode").click();
          await page.keyboard.press("Escape");
        } else {
          await page.getByLabel("Dark mode").click();
        }
        const darkState = await svg0.evaluate((el) => {
          const rect = el.querySelector("rect");
          return { sameNode: window.__mermaidSvg === el, dark: document.documentElement.classList.contains("dark"), fg: getComputedStyle(el).color, fill: rect ? getComputedStyle(rect).fill : "" };
        });
        same(darkState.dark, true, "dark class active");
        same(darkState.sameNode, true, "SVG re-themed live without re-rendering");
        if (darkState.fg === lightColors.fg || darkState.fill === lightColors.fill) throw new Error("SVG colors did not update on dark theme: " + JSON.stringify({ lightColors, darkState }));
        await assertInkOnly(page, name + " mermaid dark");
        await assertNoOverflow(page);
        if (!phone) await page.screenshot({ path: join(out, "desktop-mermaid-dark.png") });

        // Toggle Diagram <-> Code and verify raw source copy in both modes.
        const mbox = chatPane.locator("[data-mermaid-box]").first();
        const toggle = mbox.locator("[data-mermaid-toggle]");
        const pre = mbox.locator("pre");
        const copyBtn = mbox.getByRole("button", { name: "Copy code" });
        same(await toggle.textContent(), "Code", "toggle starts as Code");
        same(await diagrams.first().isVisible(), true, "diagram visible initially");
        same(await pre.isVisible(), false, "source hidden initially");

        await page.evaluate(() => { window.__copied = null; });
        await copyBtn.click();
        same(await page.evaluate(() => window.__copied), FLOW, "copy in Diagram mode copies raw Mermaid source");

        await toggle.click();
        same(await toggle.textContent(), "Diagram", "toggle switches to Diagram");
        same(await diagrams.first().isVisible(), false, "diagram hidden in Code mode");
        same(await pre.isVisible(), true, "raw <pre><code> visible in Code mode");
        same((await pre.textContent()).trim(), FLOW, "raw <pre><code> holds exact Mermaid source");

        await page.evaluate(() => { window.__copied = null; });
        await copyBtn.click();
        same(await page.evaluate(() => window.__copied), FLOW, "copy in Code mode copies raw Mermaid source");

        await toggle.click();
        same(await toggle.textContent(), "Code", "toggle switches back to Code");
        same(await diagrams.first().isVisible(), true, "diagram visible again");
        same(await pre.isVisible(), false, "source hidden again");
      });

      await step(name + " Mermaid: Thread view renders inline SVG diagram with toggle and zero overflow", async () => {
        await page.locator('[role="tab"][data-tab="deliverables"]').first().click();
        const card = page.locator('[data-stream-card="WEB-UI"]');
        await card.getByRole("button", { name: /^Show more/ }).first().click();
        const diag = card.locator("[data-mermaid-diagram]").first();
        await diag.locator("svg").waitFor();
        const tgl = card.locator("[data-mermaid-toggle]").first();
        await tgl.scrollIntoViewIfNeeded();
        same(await diag.isVisible(), true, "thread mermaid diagram visible");
        await tgl.click();
        same(await diag.isVisible(), false, "thread mermaid toggled to code");
        same(await card.locator("[data-mermaid-box] pre").first().isVisible(), true, "thread mermaid code visible");
        await tgl.click();
        same(await diag.isVisible(), true, "thread mermaid toggled back to diagram");
        await assertNoOverflow(page);
      });
    } finally {
      await page.context().close();
    }
  }
};
