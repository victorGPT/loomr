import { join } from "node:path";
import { hhmm } from "../src/quote.js";
import { existsSync } from "node:fs";

const deskColumns = async ({ refuse, step, assertNoOverflow, assertSingleLineChrome, assertLongDecisionGeometry, assertCardFoot, assertInkOnly }, page) => {
  await step("desktop 1440px renders chat history and both pending cards (including long-copy options)", async () => {
    await page.locator('[data-pending-card="WEB-DIST"]').getByText("确认构建产物入库方式").waitFor(); // the rail row reads the same title now
    await page.locator('[data-pending-card="WEB-GPU"]').getByText("向量模型要不要上常驻 GPU").waitFor();
    await page.getByText("O-WEB 进展").waitFor();
  });
  await step("desktop 1440px shows 3 columns: spaces + hc process tree, the Lead chat, the workbench", async () => {
    await page.locator('[data-cols="3"]').waitFor();
    for (const s of ['[data-space="*"]', '[data-space="alpha"]', '[data-space="beta"]', "[data-orchestrator]", '[data-terminal="t9"]', '[data-terminal="t8"]', '[data-terminal="t7"]']) await page.locator(s).waitFor();
    refuse(await page.locator('[data-terminal="t5"]').count(), "zsh shell shown by default");
    refuse(await page.locator('[data-terminal="t3"]').count(), "exited terminal shown");
    await page.getByLabel("Ask Lead").waitFor();
    await page.getByRole("tab", { name: /Inbox/ }).waitFor();
  });
  await step("desktop: a renamed Herdr workspace (Software factory) labels repo alpha's row, keyed and talking by the repo, with no 4xx", async () => {
    const row = page.locator('[data-space="alpha"]');
    const label = (await row.locator("span").first().innerText()).replace(/\s+/g, " ").trim(), repo = (await row.locator("[data-space-repo]").innerText()).trim();
    refuse(!label.startsWith("Software factory") || repo !== "alpha", () => "alpha's row reads: " + label + " / " + repo);
    refuse(await page.locator('[data-space="Software factory"], [data-space="Software-factory"]').count(), "the workspace name became a repo of its own");
    const s = await page.evaluate(() => fetch("/api/terminals").then((r) => r.json()));
    const t1 = s.terminals.find((t) => t.address === "t1");
    refuse(t1?.repo !== "alpha" || t1.workspace !== "Software factory", () => "t1 is " + JSON.stringify(t1));
    const codes = await page.evaluate(() => Promise.all(["/api/orch/list?repo=alpha", "/api/chat/history?repo=alpha"].map((u) => fetch(u).then((r) => r.status))));
    refuse(codes.some((c) => c !== 200), () => "statuses " + codes);
  });
  await step("desktop right column has exactly 3 tabs: Inbox | Threads | Outline", async () => {
    const tabs = await page.getByRole("tab").allInnerTexts();
    const names = tabs.map((t) => t.replace(/\d+/g, "").trim());
    refuse(names.join("|") !== "Inbox|Threads|Outline", () => "tabs are " + names.join("|"));
  });
  await step("desktop 1440px geometry: zero overflow, single-line status, non-overlapping long options", async () => {
    await assertNoOverflow(page);
    await assertSingleLineChrome(page);
    await assertLongDecisionGeometry(page, "WEB-GPU");
    await assertCardFoot(page);
    await assertInkOnly(page, "1440 dark inbox");
  });
};

const deskAgents = async ({ refuse, reads, step, HC, same, chatLight, railLights, assertBrand, out }, page, chatPane) => {
  await step("Chat connects to alpha's live Herdr agents: guarded t1 first, Lead · agy / Session · claude / Session · agy capsules (only t1 is a Lead; raw tXXX only in tooltips and the placeholder free of it), no claude|agy + New", async () => {
    await page.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    const radios = chatPane.getByRole("radiogroup", { name: "Live agents" }).getByRole("radio");
    const caps = await radios.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    refuse(caps.join("|") !== "Lead · agy|Session · claude|Session · agy", () => "capsules are " + caps.join("|"));
    const engines = (await radios.allInnerTexts()).map((t) => t.trim());
    refuse(engines.join("|") !== "Lead · agy|Session · claude|Session · agy", () => "capsule faces read " + engines.join("|") + " (a Lead and sessions: each says its own kind)");
    refuse(await chatPane.locator("[data-chat-kind]").count(), "the header names one kind over a mixed list");
    refuse((await chatPane.getByRole("radio", { name: "Lead · agy" }).getAttribute("aria-checked")) !== "true", "t1 not picked");
    const tips = await chatPane.getByRole("radiogroup", { name: "Live agents" }).getByRole("radio").evaluateAll((els) => els.map((e) => e.dataset.orchPick + "=" + (e.getAttribute("title") ?? "")));
    for (const tip of tips) { const [t, title] = tip.split("="); refuse(!title.startsWith(t + " "), () => "capsule " + t + " lost its address tooltip: " + title); }
    const ph = await page.getByLabel("Ask Lead").getAttribute("placeholder");
    refuse(ph !== "Message Lead · agy…", () => "placeholder reads " + JSON.stringify(ph));
    const head = await chatPane.locator(":scope > div").first().innerText();
    const raw = HC.terminals.map((t) => t.address).filter((a) => new RegExp("(^|[^A-Za-z0-9])" + a + "([^A-Za-z0-9]|$)").test(head + " " + ph));
    refuse(raw.length, () => "raw terminal ids in the chat header / placeholder: " + raw.join(","));
    refuse(await chatPane.getByRole("radiogroup", { name: "Lead agent" }).count(), "claude|agy switch still shown");
    refuse(await chatPane.getByRole("button", { name: "New" }).count(), "New session button still shown");
    same(await chatLight(chatPane), "amber Idle", "the header of an idle Lead");
  });
  await step("rail LEDs are a strict traffic light: green only on a working terminal, amber on done / idle / no status, red on a blocked terminal or thread", async () => {
    const want = { t1: "amber", t9: "green", t8: "amber", t6: "red", t7: "red", t2: "green", t2qm: "amber", t11: "amber", t4: "amber" }; // t7 is done, its thread waits for the human
    const rail = page.locator('aside[aria-label="Projects and live terminals"]');
    same(await railLights(rail), want, "the rail's LEDs");
    const green = await rail.locator(".dot.green[data-led]").evaluateAll((els) => els.map((e) => e.closest("[data-terminal]").dataset.terminal).sort());
    same(green, HC.terminals.filter((t) => t.status === "working").map((t) => t.address).sort(), "the green LEDs");
  });
  await step("left rail is human-only: Lead (no 1v1) · agy, active t1 not repeated, its workers nest under it, sessions apart, no raw tXXX as visible text", async () => {
    const rail = page.locator('aside[aria-label="Projects and live terminals"]'), orchRow = rail.locator("[data-orchestrator]");
    const head = (await orchRow.innerText()).replace(/\s+/g, " ").trim();
    refuse(head !== "LEAD agy", () => "Lead row reads " + JSON.stringify(head));
    refuse((await orchRow.getAttribute("data-orch-terminal")) !== "t1" || !(await orchRow.getAttribute("title"))?.includes("t1"), "Lead row lost its t1 tooltip");
    refuse(await rail.locator('[data-terminal="t1"]').count(), "the active Lead t1 is rendered again as a tree row");
    const roles = await rail.locator("[data-terminal]").evaluateAll((els) => els.map((e) => [e.dataset.terminal, e.dataset.depth, e.dataset.role]));
    const want = [["t9", "1", "Worker"], ["t8", "2", "Session"], ["t6", "1", "Worker"], ["t7", "1", "Worker"], ["t2", "0", "Session"], ["t2qm", "0", "Session"], ["t11", "0", "Session"], ["t4", "0", "Session"]];
    refuse(JSON.stringify(roles) !== JSON.stringify(want), () => "rail rows " + JSON.stringify(roles));
    const row = (t) => rail.locator(`[data-terminal="${t}"]`);
    refuse((await row("t9").locator("[data-row-label]").innerText()).trim() !== "React + Vite 重做工作台：统一顶栏与三栏节奏、消除重复项目选择器", "t9 should read its thread title");
    reads((await row("t9").locator("[data-row-meta]").innerText()).trim(), "Worker · claude · WEB-UI", "t9 meta ");
    refuse((await row("t8").locator("[data-row-label]").innerText()).trim() !== "vite-dev", "t8 should keep its explicit name");
    refuse((await row("t7").locator("[data-row-label]").innerText()).trim() !== "确认构建产物入库方式", "t7 should read its thread title");
    for (const [t, eng] of [["t2", "claude"], ["t2qm", "agy"]]) refuse((await row(t).innerText()).replace(/\s+/g, " ").trim() !== "Session " + eng, () => t + " should read Session " + eng + ", never Lead");
    refuse((await rail.locator(".tag").allInnerTexts()).join("|") !== "LEAD", "more than one Lead tag in the rail");
    const text = await rail.innerText();
    refuse(/1v1/.test(text), "1v1 still in the left rail");
    const raw = HC.terminals.map((t) => t.address).filter((a) => new RegExp("(^|[^A-Za-z0-9])" + a + "([^A-Za-z0-9]|$)").test(text));
    refuse(raw.length, () => "raw terminal ids printed in the rail: " + raw.join(","));
    for (const [t] of roles) refuse(!(await row(t).getAttribute("title"))?.includes(t), () => t + " lost its address tooltip");
    await assertBrand(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-left-rail.png"), clip: { x: 0, y: 0, width: 320, height: 520 } });
  });
};

const deskFeed = async ({ reads, refuse, step, assertNoOverflow, assertSingleLineChrome, ORCH_ROWS, feedStatus, sends, out }, page, chatPane) => {
  await step("Herdr rows render as one conversation: user bubble, Markdown answer, quiet chip that expands, footer timestamp", async () => {
    await chatPane.locator('[data-row="user"]').getByText("O-WEB 现在进展怎么样？").waitFor();
    await chatPane.locator('[data-row="assistant"] h2').getByText("O-WEB 进展").waitFor();
    const chip = chatPane.locator('[data-quiet="quiet-tl1"] button');
    reads((await chip.innerText()).trim(), "2 notes · 3 quiet tool calls", "quiet chip reads ");
    refuse(await chatPane.getByText("WEB-UI evidence ready").count(), "a <loomr> note leaked out of the quiet chip");
    await chatPane.locator('[data-row="footer"]').getByText("16:22 · Worked 50s · 5 tools").waitFor();
    await chip.click();
    const detail = chatPane.locator('[data-quiet="quiet-tl1"] [data-quiet-detail]');
    await detail.getByText("3 tool calls (read, edit, shell…) done without a reply").waitFor();
    await detail.getByText("Handled quietly: 2 worker notes · 3 tool calls").waitFor();
    await assertNoOverflow(page);
    await assertSingleLineChrome(page);
  });
  await step("a reply's lines stay lines: every newline is one line break, a • line keeps its indent, code is untouched", async () => {
    const blocks = [
      "🔹 Top point:\n  • first sub point  \n  • second sub point", // the first sub point ends in a hard break: still one break
      "😇 how can i resume my last loomr\n👉 How can I resume my last Loomr session? (Missing noun)",
      "- a list item\n  • under the item\n😇 also under it", // a tight list item has no <p>
      "🔹 After a blank line:",
      "    • four spaces, not a code block",
      "```\n  • code\n  stays\n```",
    ];
    ORCH_ROWS.t1.push({ id: "lines", k: "assistant", text: blocks.join("\n\n"), ts: 5 });
    const md = chatPane.locator('[data-row="assistant"] .md').filter({ hasText: "🔹 Top point:" });
    await md.waitFor();
    const got = await md.locator(":scope > *").evaluateAll((els) => els.map((e) => e.innerText.trimEnd()));
    ORCH_ROWS.t1.pop();
    await md.waitFor({ state: "detached" });
    const sp = (n) => "\u2002".repeat(n), want = [
      "🔹 Top point:\n" + sp(2) + "• first sub point\n" + sp(2) + "• second sub point",
      "😇 how can i resume my last loomr\n👉 How can I resume my last Loomr session? (Missing noun)",
      "a list item\n" + sp(2) + "• under the item\n😇 also under it",
      "🔹 After a blank line:",
      sp(4) + "• four spaces, not a code block",
      "  • code\n  stays",
    ];
    refuse(JSON.stringify(got) !== JSON.stringify(want), () => "the reply reads " + JSON.stringify(got));
  });
  await step("the feed is polled every 2s with an ETag: steady polls come back 304", async () => {
    const from = feedStatus.length;
    await page.waitForTimeout(4600);
    const seen = feedStatus.slice(from);
    refuse(seen.length < 2, () => "only " + seen.length + " feed polls in 4.6s");
    refuse(!seen.includes(304), () => "no 304 among " + seen.join(","));
  });
  await step("send goes to the live orchestrator via /api/orch/send (hc send t1), shows at once and its answer lands in the feed", async () => {
    await page.getByLabel("Ask Lead").fill("截图前最后确认一下？");
    await page.keyboard.press("Enter");
    await chatPane.locator('[data-row="user"]').getByText("截图前最后确认一下？").waitFor();
    await chatPane.getByText("收到：截图前最后确认一下？").waitFor();
    refuse(JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", "截图前最后确认一下？"]), () => "hc send got " + JSON.stringify(sends));
    refuse((await chatPane.locator('[data-row="user"]').getByText("截图前最后确认一下？").count()) !== 1, "optimistic bubble not replaced by the feed row");
    refuse(await chatPane.locator('[data-pending="true"]').count(), "a pending bubble is left behind");
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-light-herdr-chat.png") });
  });
};

const deskQuotes = async ({ refuse, reads, step, A0_TS, chipText, assertNoOverflow, out, sends, selectPhrase }, page, chatPane) => {
  await step("message Quote: hover reveals one quiet Quote per message, chip shows Re HH:MM + anchor, × / Esc clear it, a send carries only Re [HH:MM] \"anchor\" — text", async () => {
    const ta = page.getByLabel("Ask Lead"), chip = chatPane.locator("[data-quote-chip]"), btn = chatPane.locator('[data-quote-row="a0"]');
    await page.mouse.move(0, 0);
    refuse(Number(await btn.evaluate((el) => getComputedStyle(el).opacity)) !== 0, "Quote visible without hover");
    const n = await chatPane.locator('[data-row="assistant"]:has([data-quote-row="a0"]) [data-quote-row]').count();
    refuse(n !== 1, () => "the a0 message carries " + n + " Quote buttons, want 1");
    refuse(await chatPane.locator('[data-quiet] [data-quote-row], [data-row="footer"] [data-quote-row]').count(), "quiet chips / footers carry a Quote");
    await chatPane.locator('[data-row="assistant"]:has([data-quote-row="a0"])').hover();
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('[data-quote-row="a0"]')).opacity) > 0.9);
    await btn.click();
    await chip.waitFor();
    const time = hhmm(A0_TS);
    refuse(!/^\d\d:\d\d$/.test(time), "fixture ts gave no time");
    reads(await chipText(chip), "Re " + time + " 是的，右侧差 1px，已记到 WEB-UI", "chip reads ");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Ask Lead", null, { timeout: 2000 }).catch(() => { throw new Error("composer not focused after Quote"); });
    refuse((await ta.inputValue()) !== "", "the quote leaked into the textarea");
    await chip.getByRole("button", { name: "Clear quote" }).click();
    await chip.waitFor({ state: "detached" });
    await btn.click();
    await chip.waitFor();
    await ta.press("Escape");
    await chip.waitFor({ state: "detached" });
    await btn.click();
    await chip.waitFor();
    await assertNoOverflow(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-chat-quote-chip.png") });
    await ta.fill("展开 WEB-DIST");
    await page.keyboard.press("Enter");
    const want = 'Re [' + time + '] "是的，右侧差 1px，已记到 WEB-UI" — 展开 WEB-DIST';
    await chatPane.getByText("收到：" + want).waitFor();
    const sent = sends.at(-1);
    refuse(JSON.stringify(sent) !== JSON.stringify(["t1", want]), () => "hc send got " + JSON.stringify(sent));
    refuse(sent[1].length > 60 || /\*\*|。/.test(sent[1]), () => "the send pasted the message back: " + sent[1]);
    refuse(await chip.count(), "chip left after the send");
  });
  await step("selection Quote: a phrase highlighted inside one message floats a paper Quote pill; it sets Re: \"phrase\" and sends Re: \"phrase\" — text; a two-message selection shows no pill", async () => {
    const ta = page.getByLabel("Ask Lead"), chip = chatPane.locator("[data-quote-chip]"), pill = chatPane.locator("[data-quote-pill]");
    await page.evaluate(() => {
      const ms = [...document.querySelectorAll('section[aria-label="Lead chat"] [data-quotable]')], r = document.createRange();
      r.setStart(ms[0], 0); r.setEnd(ms[1], ms[1].childNodes.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    });
    await page.waitForTimeout(300);
    refuse(await pill.count(), "a selection across two messages showed the pill");
    await selectPhrase(page, "右侧差 1px");
    await pill.waitFor();
    const [pb, sb, cb] = await Promise.all([pill.boundingBox(), chatPane.boundingBox(), page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.x, y: r.y, bottom: r.bottom }; })]);
    refuse(pb.x < sb.x || pb.x + pb.width > sb.x + sb.width, () => "pill outside the chat pane " + JSON.stringify(pb));
    refuse(pb.y + pb.height > cb.y || cb.y - (pb.y + pb.height) > 24, () => "pill not just above the selection " + JSON.stringify({ pb, cb }));
    await page.screenshot({ path: join(out, "desktop-chat-selection-pill.png") });
    await pill.click();
    await chip.waitFor();
    if ((await chip.getAttribute("data-selected")) !== "true" || (await chipText(chip)) !== "Re 右侧差 1px") throw new Error("chip reads " + JSON.stringify(await chipText(chip)));
    refuse(await pill.count(), "pill left after quoting");
    refuse(await page.evaluate(() => getSelection().toString()), "selection kept after quoting");
    await ta.fill("这个 1px 修了吗");
    await page.keyboard.press("Enter");
    const want = 'Re: "右侧差 1px" — 这个 1px 修了吗';
    await chatPane.getByText("收到：" + want).waitFor();
    refuse(JSON.stringify(sends.at(-1)) !== JSON.stringify(["t1", want]), () => "hc send got " + JSON.stringify(sends.at(-1)));
    await assertNoOverflow(page);
  });
};

const deskPictures = async ({ refuse, reads, step, picsLoaded, pictureRuns, base, assertNoOverflow, out, pngFile, sends, PASTE }, page, chatPane) => {
  await step("row pictures: user-row thumbnails via the /api/orch/pic allowlist, the quiet chip keeps its tool screenshot, '1 image' fallback", async () => {
    const user = chatPane.locator('[data-row="user"] [data-pics="2"] img');
    const st = await picsLoaded(user);
    refuse(!st.every((x) => /^\/api\/orch\/pic\?t=[0-9a-f]{32}$/.test(x.src)), () => "thumbnail srcs " + JSON.stringify(st));
    await picsLoaded(chatPane.locator("[data-quiet] [data-pics] img"));
    refuse((await chatPane.locator("[data-images-label]").allInnerTexts()).map((t) => t.trim()).join("|") !== "1 image", "missing the '1 image' fallback");
    refuse(!pictureRuns.some((c) => c.includes("--box")) || pictureRuns.some((c) => c[3] !== "/fake/t1/session.jsonl"), () => "picture runs " + JSON.stringify(pictureRuns.map((c) => c.slice(1, 4))));
    const denied = (await Promise.all(["/api/orch/pic?path=%2Fetc%2Fpasswd", "/api/orch/pic?t=" + "0".repeat(32)].map((u) => fetch(base + u)))).map((r) => r.status);
    refuse(denied.join() !== "403,403", () => "pic allowlist answered " + denied);
    await assertNoOverflow(page);
  });
  await step("lightbox: a thumbnail opens it full-screen (object-contain, viewer size), ← → walk, Esc / × / backdrop close", async () => {
    const lb = page.locator("[data-lightbox]");
    await chatPane.getByRole("button", { name: "Open image 1" }).first().click();
    await lb.waitFor();
    const [v] = await picsLoaded(lb.locator("img"));
    refuse(!v.src.endsWith("&size=view"), () => "lightbox src " + v.src);
    refuse((await lb.locator("img").evaluate((i) => getComputedStyle(i).objectFit)) !== "contain", "lightbox image is not object-contain");
    await lb.getByText("1 / 2").waitFor();
    await page.keyboard.press("ArrowRight");
    await lb.getByText("2 / 2").waitFor();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-lightbox.png") });
    await page.keyboard.press("Escape");
    await lb.waitFor({ state: "detached" });
    await chatPane.getByRole("button", { name: "Open image 1" }).first().click();
    await lb.getByRole("button", { name: "Close" }).click();
    await lb.waitFor({ state: "detached" });
    await chatPane.getByRole("button", { name: "Open image 2" }).first().click();
    await lb.waitFor();
    await page.mouse.click(720, 20); // the scrim above the picture
    await lb.waitFor({ state: "detached" });
  });
  await step("attach by picker: uploads into the paste folder with a progress strip, image-only send → hc send <paste path>, shows as a picture bubble", async () => {
    await chatPane.locator("[data-attach-input]").setInputFiles(pngFile("shot.png", 480, 300, "b"));
    await chatPane.locator('[data-attachment="ok"]').waitFor();
    const send = chatPane.getByRole("button", { name: "Send" });
    refuse(await send.isDisabled(), "image-only send is disabled");
    await send.click();
    await chatPane.locator("[data-attachments]").waitFor({ state: "detached" });
    const sent = sends.at(-1);
    refuse(sent[0] !== "t1" || !new RegExp("^" + PASTE + "/web-\\d{8}-\\d{6}-[0-9A-F]{6}\\.png$").test(sent[1]), () => "hc send got " + JSON.stringify(sent));
    refuse(!existsSync(sent[1]), "upload not in the paste folder");
    const bubble = chatPane.locator('[data-row="user"]:not([data-pending]) [data-pics="1"] img').last();
    await bubble.waitFor();
    await picsLoaded(bubble);
    if (!(await bubble.getAttribute("src")).startsWith("/api/orch/pic?path=")) throw new Error("upload bubble src " + (await bubble.getAttribute("src")));
    refuse((await chatPane.locator('[data-row="user"]').last().innerText()).includes(PASTE), "the paste path shows as text");
  });
  await step("paste + drop + ×: a pasted and a dropped image join the strip, × removes one, an SVG is refused with a reason, text + image sends as withFiles", async () => {
    const ta = page.getByLabel("Ask Lead");
    const b64 = (f) => f.buffer.toString("base64");
    const put = async (sel, type, f) => page.evaluate(([sel, type, b64, name]) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
      dt.items.add(new File([bin], name, { type: "image/png" }));
      const el = document.querySelector(sel);
      if (type === "paste") el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      else { el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true })); el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); }
    }, [sel, type, b64(f), f.name]);
    await put('section[aria-label="Lead chat"] textarea', "paste", pngFile("pasted.png", 200, 200, "c"));
    await put('section[aria-label="Lead chat"] [data-row]', "drop", pngFile("dropped.png", 300, 160, "a"));
    await chatPane.locator('[data-attachment="ok"]').nth(1).waitFor();
    await chatPane.locator("[data-attach-input]").setInputFiles({ name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
    await chatPane.locator('[data-attachment="err"]').waitFor();
    await chatPane.getByRole("alert").getByText("Only PNG, JPEG, WebP or GIF").waitFor();
    await chatPane.getByRole("button", { name: "Remove x.svg" }).click();
    await chatPane.getByRole("button", { name: "Remove dropped.png" }).click();
    refuse((await chatPane.locator("[data-attachment]").count()) !== 1, "× did not remove");
    await ta.fill("两张图里留这张");
    await page.keyboard.press("Enter");
    await chatPane.locator("[data-attachments]").waitFor({ state: "detached" });
    const sent = sends.at(-1);
    refuse(!new RegExp("^两张图里留这张 " + PASTE + "/web-\\S+\\.png$").test(sent[1]), () => "hc send got " + JSON.stringify(sent));
    const row = chatPane.locator('[data-row="user"]:not([data-pending])', { hasText: "两张图里留这张" }).last();
    await row.waitFor();
    await picsLoaded(row.locator("img"));
    reads((await row.innerText()).trim(), "两张图里留这张", "bubble text ");
    await assertNoOverflow(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, "desktop-chat-images.png") });
  });
};

export const desk = async (kit) => {
  const { refuse, open, step, same, chatLight } = kit;
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await deskColumns(kit, page);
  const chatPane = page.locator('section[aria-label="Lead chat"]');
  await deskAgents(kit, page, chatPane);
  await deskFeed(kit, page, chatPane);
  await deskQuotes(kit, page, chatPane);
  await deskPictures(kit, page, chatPane);
  await step("a capsule switches to a plain session (Session · claude = t2), remembered per repo, and back", async () => {
    await chatPane.getByRole("radio", { name: "Session · claude" }).click();
    await page.locator('[data-chat-mode="herdr"][data-orch="t2"]').waitFor();
    await chatPane.getByText("t2 的独立会话").waitFor();
    refuse(await chatPane.getByText("O-WEB 现在进展怎么样？").count(), "t1's rows still shown on t2");
    same(await chatLight(chatPane), "green Working", "the header of a working session");
    refuse((await page.evaluate(() => localStorage.getItem("loomr.orch.alpha"))) !== "t2", "pick not remembered");
    refuse((await page.getByLabel("Message Session · claude").getAttribute("placeholder")) !== "Message Session · claude…", "t2 placeholder");
    await chatPane.getByRole("radio", { name: "Lead · agy" }).click();
    await page.locator('[data-chat-mode="herdr"][data-orch="t1"]').waitFor();
    await chatPane.getByText("收到：截图前最后确认一下？").waitFor();
  });
};

export const sizes = async ({
  open, step, assertNoOverflow, assertSingleLineChrome, assertLongDecisionGeometry, assertBrand, out, foundAre, assertInkOnly, settle, assertCardFoot,
  assertAllWhite, greyIs,
}) => {
  // 1280×800 MacBook laptop viewport: 3 columns, zero overflow, single-line status, long options & Threads checks.
  const lap1280 = await open({ viewport: { width: 1280, height: 800 }, colorScheme: "dark", theme: "dark" });
  await step("1280×800 dark: 3 columns, long pending options, and Threads pass geometric checks", async () => {
    await lap1280.locator('[data-cols="3"]').waitFor();
    await lap1280.locator('[data-pending-card="WEB-GPU"]').getByText("向量模型要不要上常驻 GPU").waitFor();
    await assertNoOverflow(lap1280);
    await assertSingleLineChrome(lap1280);
    await assertLongDecisionGeometry(lap1280, "WEB-GPU");
    await lap1280.getByRole("tab", { name: /Threads/ }).click();
    await lap1280.locator('[data-stream-card="WEB-HIST"]').waitFor();
    await assertNoOverflow(lap1280);
    await assertSingleLineChrome(lap1280);
  });

  // 1080×900 narrow laptop viewport: default 3-column workbench, zero overflow, zero overlap, zero Threads right clip.
  const lapDark = await open({ viewport: { width: 1080, height: 900 }, colorScheme: "dark", theme: "dark" });
  await step("1080×900 dark: 3 columns fit comfortably with zero overflow, single-line status, and non-overlapping long options", async () => {
    await lapDark.locator('[data-cols="3"]').waitFor();
    await lapDark.locator('[data-pending-card="WEB-GPU"]').getByText("向量模型要不要上常驻 GPU").waitFor();
    await lapDark.getByText("O-WEB 进展").waitFor();
    await assertBrand(lapDark); // the rail at its narrowest
    await assertNoOverflow(lapDark);
    await assertSingleLineChrome(lapDark);
    await assertLongDecisionGeometry(lapDark, "WEB-GPU");
    await assertLongDecisionGeometry(lapDark, "WEB-DIST");
    await lapDark.mouse.move(0, 0);
    await lapDark.screenshot({ path: join(out, "laptop-1080-dark-pending.png") });
  });
  await step("1080×900 dark Threads: search box, 5-row groups, pin link and Quote strictly inside the right column", async () => {
    await lapDark.getByRole("tab", { name: /Threads/ }).click();
    await lapDark.getByPlaceholder("Search threads…").waitFor();
    await lapDark.locator('[data-compact-row="WEB-HIST"]').click();
    await lapDark.locator('[data-stream-card="WEB-HIST"] [data-cite]').waitFor();
    await lapDark.getByRole("link", { name: "https://example.com/loomr/stars-preview" }).first().waitFor();
    await assertNoOverflow(lapDark);
    await assertSingleLineChrome(lapDark);
    await lapDark.mouse.move(0, 0);
    await lapDark.screenshot({ path: join(out, "laptop-1080-dark-deliverables.png") });
    await lapDark.getByLabel("Search threads").fill("整理 README");
    await foundAre(lapDark, "BETA-DOCS");
    await assertNoOverflow(lapDark);
    await lapDark.getByLabel("Clear search").click();
  });
  await step("1080×900 dark WorkerView: header and timeline fit cleanly without overflow", async () => {
    await lapDark.locator('[data-terminal="t9"]').click();
    await lapDark.locator('section[data-worker="t9"] [data-kind="evidence"]').waitFor();
    await assertNoOverflow(lapDark);
    await assertInkOnly(lapDark, "1080 dark worker");
    await lapDark.screenshot({ path: join(out, "laptop-1080-dark-worker.png") });
  });

  const lapLight = await open({ viewport: { width: 1080, height: 900 }, colorScheme: "light" });
  await step("1080×900 light: pending long options and Threads pass geometric checks", async () => {
    await lapLight.locator('[data-cols="3"]').waitFor();
    await lapLight.locator('[data-pending-card="WEB-GPU"]').getByText("向量模型要不要上常驻 GPU").waitFor();
    await assertNoOverflow(lapLight);
    await assertSingleLineChrome(lapLight);
    await assertLongDecisionGeometry(lapLight, "WEB-GPU");
    await lapLight.waitForTimeout(300); // past the fades
    await lapLight.screenshot({ path: join(out, "laptop-1080-light-pending.png") });
    await lapLight.getByRole("tab", { name: /Threads/ }).click();
    await lapLight.locator('[data-stream-card="WEB-HIST"]').waitFor();
    await assertNoOverflow(lapLight);
    await lapLight.waitForTimeout(300); // past the fades
    await lapLight.screenshot({ path: join(out, "laptop-1080-light-deliverables.png") });
  });

  // 1040×800 narrow desktop: left column folded by default, header scope selector shown, toggle unfolds cleanly.
  const mid = await open({ viewport: { width: 1040, height: 800 }, colorScheme: "dark", theme: "dark" });
  await step("1040px: left column folded by default, header button unfolds it with zero overflow", async () => {
    await mid.locator('[data-cols="2"]').waitFor();
    await mid.getByLabel("Ask Lead").waitFor();
    await mid.getByLabel("Project scope").waitFor();
    await assertNoOverflow(mid);
    await mid.getByLabel("Expand sidebar").click();
    await mid.locator('[data-cols="3"]').waitFor();
    await mid.locator('[data-terminal="t9"]').waitFor();
    await assertNoOverflow(mid);
    await assertSingleLineChrome(mid);
  });

  for (const w of [375, 360, 320]) {
    await step(`phone ${w}px Inbox, Threads and the workspace drawer: zero overflow, long options whole (Recommended kept), footers inside their cards, paper and ink only`, async () => {
      const p = await open({ viewport: { width: w, height: 760 }, colorScheme: "light", isMobile: true, hasTouch: true });
      const names = (await p.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\d+/g, "").trim());
      if (names.join("|") !== "Chat|Inbox|Threads") throw new Error(w + "px tabs are " + names.join("|"));
      await p.getByRole("tab", { name: /Inbox/ }).click();
      await p.locator('[data-pending-card="WEB-GPU"]').waitFor();
      await settle(p);
      await assertNoOverflow(p);
      await assertSingleLineChrome(p);
      await assertLongDecisionGeometry(p, "WEB-GPU");
      if ((await p.locator('[data-pending-card="WEB-GPU"] [data-recommended="true"]').innerText()).indexOf("Recommended") < 0) throw new Error(w + "px dropped the Recommended label");
      await assertCardFoot(p);
      await assertInkOnly(p, w + " inbox");
      await assertAllWhite(p, w + " inbox");
      await p.locator('[data-pending-card="WEB-DIST"] [data-snooze-menu]').click();
      await assertCardFoot(p);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(300); // past the fades
      if (w === 320) await p.screenshot({ path: join(out, "phone-320-inbox.png") });
      await p.getByRole("tab", { name: /Threads/ }).click();
      await p.locator('[data-deliverable-group="live"]').waitFor();
      if (w === 375) { // a phone has no middle column: the gone @t3 stays a label and reads no terminal
        const verified = p.locator('[data-deliverable-group="verified"]');
        await verified.locator('[data-group-toggle="verified"]').click();
        await verified.locator('[data-compact-row="WEB-API"]').click();
        const past = verified.locator('[data-stream-card="WEB-API"] [data-card-foot] [data-past-worker]');
        await past.waitFor();
        if (await past.evaluate((e) => Boolean(e.closest("button, a")))) throw new Error(w + "px: a gone terminal must not be clickable on a phone");
        await past.click();
        await p.waitForTimeout(200);
        if (await p.locator('[role="dialog"], section[data-worker]').count()) throw new Error(w + "px: the gone @t3 opened a terminal or worker view");
        await verified.locator('[data-stream-card="WEB-API"] [data-compact-row="WEB-API"]').click();
        await verified.locator('[data-stream-card="WEB-API"][data-compact="row"]').waitFor();
        await verified.locator('[data-group-toggle="verified"]').click();
        await verified.locator("[data-stream-card]").first().waitFor({ state: "detached" });
      }
      await settle(p);
      await assertNoOverflow(p);
      await assertCardFoot(p);
      await assertInkOnly(p, w + " threads");
      await assertAllWhite(p, w + " threads");
      await p.waitForTimeout(300); // past the fades
      if (w === 320) await p.screenshot({ path: join(out, "phone-320-threads.png") });
      await p.getByLabel("Open workspaces").click();
      await p.locator('[role="dialog"] [data-orchestrator]').waitFor();
      await assertNoOverflow(p);
      await assertInkOnly(p, w + " drawer");
      await assertAllWhite(p, w + " drawer");
      const dlg = p.locator('[role="dialog"]');
      await dlg.locator('[data-fold="orch:t1"]').click();
      await dlg.locator('[data-terminal="t9"]').waitFor({ state: "detached" });
      await assertNoOverflow(p);
      await assertInkOnly(p, w + " drawer folded");
      await greyIs(p, "*", w + "px drawer after a tap on the fold", false); // no hover left behind by the tap
      await p.waitForTimeout(400);
      if (w === 320) await p.screenshot({ path: join(out, "phone-320-drawer.png") });
      await p.keyboard.press("Escape");
      await p.locator('[role="dialog"]').waitFor({ state: "detached" });
      await p.getByLabel("Open workspaces").click(); // the fold outlives the drawer; a worker closes it into its WorkerView
      await dlg.locator("[data-orchestrator]").waitFor();
      if (await dlg.locator('[data-terminal="t9"]').count()) throw new Error("the drawer forgot its fold");
      await dlg.locator('[data-fold="orch:t1"]').click();
      await dlg.locator('[data-terminal="t9"]').click();
      await dlg.waitFor({ state: "detached" });
      await p.locator('section[data-worker="t9"]').waitFor();
      await assertNoOverflow(p);
      await p.close();
    });
  }
};

export const keys = async ({ open, step, same, assertInkOnly, out, keySends, fault, loginSends }) => {
  const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const sheet = page.getByRole("dialog"), pad = sheet.locator("[data-keypad]");
  const key = (name) => pad.getByRole("button", { name, exact: true });
  await step("TerminalSheet renders the keypad: \u2191 \u2193 Enter 1 2 Tab Esc Ctrl+C /login, paper and ink only", async () => {
    await page.locator('[data-terminal="t9"]').click();
    await page.locator('section[data-worker="t9"]').getByRole("button", { name: "Terminal", exact: true }).click();
    await sheet.getByText("158 pass").waitFor();
    same(await pad.getByRole("button").allInnerTexts(), ["\u2191", "\u2193", "Enter", "1", "2", "Tab", "Esc", "Ctrl+C", "/login"], "the keys");
    await assertInkOnly(page, "1440 keypad");
    await page.screenshot({ path: join(out, "desktop-terminal-keys.png") });
  });
  await step("Enter posts /api/orch/keys, reaches hc keys and refreshes the screen", async () => {
    const [res] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/orch/keys")), key("Enter").click()]);
    same({ method: res.request().method(), body: res.request().postDataJSON() }, { method: "POST", body: { terminal: "t9", keys: ["enter"] } }, "the keys request");
    same(keySends, [["t9", "enter"]], "hc keys");
    await sheet.getByText("pressed enter").waitFor();
  });
  await step("a refused key shows its error inline and the keypad stays usable", async () => {
    fault.failKeys = true; fault.expectStatus = 502;
    await key("Esc").click();
    await pad.getByRole("alert").getByText("hc: the pane refused the key").waitFor();
    await key("Esc").click();
    await sheet.getByText("pressed esc").waitFor();
    await pad.getByRole("alert").waitFor({ state: "detached" });
  });
  await step("/login posts /api/orch/keys and is typed by hc send, not pressed as a key", async () => {
    const pressed = keySends.length;
    const [res] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/orch/keys")), key("/login").click()]);
    same({ status: res.status(), body: res.request().postDataJSON() }, { status: 200, body: { terminal: "t9", keys: ["/login"] } }, "the /login request");
    same(loginSends, [["--force", "--json", "t9", "/login"]], "hc send");
    same(keySends.length, pressed, "hc keys");
  });
  await step("the keypad fits the sheet at 390px and 320px with 40px touch targets", async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      await page.waitForTimeout(300);
      const bad = await pad.evaluate((el) => { const box = el.closest('[role="dialog"]').getBoundingClientRect(); return [...el.querySelectorAll("button")].map((b) => [b.textContent, b.getBoundingClientRect()]).filter(([, r]) => r.left < box.left || r.right > box.right || r.bottom > box.bottom || r.height < 40).map(([t]) => t); });
      same(bad, [], width + "px keys outside the sheet or under 40px");
      await assertInkOnly(page, width + " keypad");
      await page.screenshot({ path: join(out, "phone-terminal-keys-" + width + ".png") });
    }
  });
  await page.context().close();
};
