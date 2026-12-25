import { serve } from "../../cli/serve.js";
import { join } from "node:path";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { setRole } from "../../cli/guard.js";
import { readEvents } from "../../cli/ledger.js";

// loomr serve restarts under open tabs: the same page stays quiet, a new one puts one Refresh button on top of every layout.
export const build = async ({ serveEnv, exec, chat, open, assertNoOverflow, step, out }) => {
  let srv = null;
  const start = async (buildId) => { const port = srv?.port ?? 0; await srv?.stop(true); srv = serve({ port, env: serveEnv, exec, chat, buildId }); };
  await start("one");
  const url = "http://127.0.0.1:" + srv.port, button = (p) => p.locator("[data-refresh-build]");
  const streams = { desk: 0, phone: 0 }, count = (name) => (p) => p.on("response", (r) => { if (r.url().endsWith(name === "desk" ? "/api/state/stream" : "/api/state")) streams[name]++; });
  const desk = await open({ url, viewport: { width: 1440, height: 900 }, colorScheme: "light", restarts: true, before: count("desk") });
  // The phone has no stream: the header of a polled answer alone must tell it.
  const phone = await open({ url, viewport: { width: 320, height: 700 }, colorScheme: "light", isMobile: true, hasTouch: true, restarts: true, before: async (p) => {
    count("phone")(p);
    await p.addInitScript(() => { window.EventSource = class { static CLOSED = 2; readyState = 0; close() {} }; });
  } });
  const heard = async (name, n) => { const end = Date.now() + 12_000; while (streams[name] < n && Date.now() < end) await desk.waitForTimeout(50); if (streams[name] < n) throw new Error(name + " heard the server " + streams[name] + " times, want " + n); };
  const onTop = async (p) => {
    await button(p).getByText("New version · Refresh").waitFor({ timeout: 12_000 });
    const m = await button(p).evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, h: r.height, vw: innerWidth, hit: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), cut: el.scrollWidth > el.clientWidth }; });
    if (!(m.top >= 0 && m.top < 20 && m.left >= 0 && m.right <= m.vw && m.h >= 36 && m.hit) || m.cut) throw new Error("the button is not whole in the top bar: " + JSON.stringify(m));
    await assertNoOverflow(p);
  };
  try {
    await step("build: a restart that serves the same page shows no Refresh button", async () => {
      await heard("desk", 1); await heard("phone", 1);
      const before = { ...streams };
      await start("one");
      await heard("desk", before.desk + 1); await heard("phone", before.phone + 2);
      await desk.waitForTimeout(300);
      if ((await button(desk).count()) || (await button(phone).count())) throw new Error("a Refresh button although the build is the same");
    });
    await step("build: a new page puts one Refresh button in the top bar, with the sidebar collapsed, on a polling 320px phone and over its Outline", async () => {
      await desk.getByRole("button", { name: "Collapse sidebar" }).click();
      await start("two");
      await onTop(desk); await onTop(phone);
      await desk.screenshot({ path: join(out, "build-desk.png") });
      await phone.screenshot({ path: join(out, "build-phone.png") });
      await phone.locator("[data-outline-open]").click();
      await onTop(phone);
    });
    await step("build: Refresh reads the page past the cache once, says Refreshing… meanwhile, and the new page has no button", async () => {
      let reads = 0, loads = 0;
      phone.on("load", () => loads++);
      await phone.route(url + "/", async (route) => { if (route.request().resourceType() === "fetch") { reads++; await Bun.sleep(400); } await route.continue(); });
      await button(phone).evaluate((el) => { el.click(); el.click(); });
      await phone.locator("[data-refresh-build]:disabled").getByText("Refreshing…").waitFor();
      const end = Date.now() + 8000, seen = streams.phone;
      while (!loads && Date.now() < end) await phone.waitForTimeout(50);
      if (loads !== 1 || reads !== 1) throw new Error(loads + " loads, " + reads + " reads of the page");
      await heard("phone", seen + 2);
      if (await button(phone).count()) throw new Error("the button outlived the refresh");
    });
  } finally { await desk.context().close(); await phone.context().close(); await srv.stop(true); }
};

export const workspaces = async ({ dir, hcExec, feed, serveEnv, chat, open, RAIL, out, step, settle, same, assertNoOverflow, assertInkOnly }) => {
  const wsDir = join(dir, "workspaces"), fileWs = join(wsDir, "loomr.db"), root = join(wsDir, "root"), cfg = join(wsDir, "config.json");
  const alphaDir = join(wsDir, "alpha"), betaDir = join(root, "beta");
  const gitInit = (d) => { mkdirSync(d, { recursive: true }); if (Bun.spawnSync(["git", "init", "--quiet", "--", d]).exitCode !== 0) throw new Error("git init " + d); };
  gitInit(alphaDir); gitInit(betaDir);
  writeFileSync(cfg, JSON.stringify({ workspace_root: root }) + "\n");
  const HC_WS = { terminals: [
    { address: "t1", agent: "antigravity", cwd: alphaDir, state: "live", status: "idle", turn: 3, where: "alpha / 1" },
    { address: "t9", name: "claude-web-ui", agent: "claude-code", parent: "t1", cwd: alphaDir + "-web-ui", state: "live", status: "working", turn: 5, where: "alpha / 2" },
  ] };
  const readWs = hcExec(HC_WS), hcCalls = [];
  let next = 60;
  const execWs = async (cmd) => {
    if (cmd[0] === "git") { const p = Bun.spawnSync(cmd); return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() }; }
    if (cmd[0] !== "hc" || !["run", "kill", "rm"].includes(cmd[1])) return readWs(cmd);
    hcCalls.push(cmd[1] + " " + (cmd[1] === "run" ? cmd[cmd.indexOf("--repo") + 1] + (cmd.includes("--resume") ? " --resume" : "") : cmd[2]));
    if (cmd[1] === "kill") { const t = HC_WS.terminals.find((x) => x.address === cmd[2]); if (t) t.state = "exited"; }
    if (cmd[1] !== "run") return { code: 0, stdout: "", stderr: "" };
    const address = "t" + next++, repo = cmd[cmd.indexOf("--repo") + 1], cwd = cmd[cmd.indexOf("--dir") + 1];
    HC_WS.terminals.push({ address, agent: "antigravity", cwd, state: "live", status: "idle", turn: 0, where: repo + " / 1" });
    setRole(fileWs, "S-" + address, true, { terminal: address, agent: "antigravity", repo, cwd });
    return { code: 0, stdout: JSON.stringify({ address }), stderr: "" };
  };
  const wsEnv = { FEED_FILE: fileWs, LOOMR_CONFIG: cfg };
  await feed(["post", "--repo", "alpha", "--thread", "WS-UI", "--title", "alpha web ui"], "", wsEnv, execWs);
  await feed(["dispatch", "WS-UI", "--worker", "w-ui", "--terminal", "t9", "--accept", "builds"], "", wsEnv, execWs);
  await feed(["post", "--repo", "beta", "--thread", "WS-BETA", "--title", "beta is closed"], "", wsEnv, execWs);
  await feed(["post", "--repo", "gamma", "--thread", "WS-GAMMA", "--title", "gamma has threads and no checkout"], "", wsEnv, execWs);
  setRole(fileWs, "S-ws", true, { terminal: "t1", agent: "antigravity", repo: "alpha", cwd: alphaDir });
  const serverWs = serve({ port: 0, env: { ...serveEnv, ...wsEnv }, exec: execWs, chat });
  try {
    const page = await open({ url: "http://127.0.0.1:" + serverWs.port, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    const rail = page.locator(RAIL), spaces = () => rail.locator("[data-space-row]").evaluateAll((els) => els.map((e) => e.dataset.spaceRow).join(" "));
    const picked = (t) => rail.locator('[data-orch-row="' + t + '"] .srow-main[aria-current="true"]').waitFor({ timeout: 8000 });
    const shot = (name) => page.screenshot({ path: join(out, name) });
    const panel = () => page.getByRole("dialog", { name: "Open workspace" });
    const openPanel = async () => { await rail.locator("[data-workspace-add]").click(); await panel().waitFor(); return panel(); };
    const recent = (dlg) => dlg.locator("[data-recent-row]").evaluateAll((els) => els.map((e) => e.dataset.recentRow).join(" "));
    const askClose = async (repo) => {
      const row = rail.locator('[data-space-row="' + repo + '"]');
      await row.hover();
      await row.locator('[data-close-space="' + repo + '"]').click();
      const dlg = page.getByRole("dialog", { name: "Close " + repo + "?" });
      await dlg.waitFor();
      return dlg;
    };
    await rail.locator('[data-orch-row="t1"]').waitFor();
    await step("the rail holds only open workspaces: no Dormant section, and a closed or ledger-only repo has no row", async () => {
      await settle(page);
      same([await spaces(), await rail.getByText("Dormant").count(), await rail.locator("[data-dormant], [data-wake]").count()], ["alpha", 0, 0], "the rail at rest");
      same(await rail.locator("[data-workspace-add]").getAttribute("aria-label"), "Open workspace", "the + button");
    });
    await step("+ opens Open workspace on Recent: the closed local repo is listed, and Resume starts its Lead with --resume and selects it once online", async () => {
      const dlg = await openPanel();
      same(await dlg.getByRole("tab").allInnerTexts(), ["Recent", "Folder", "New"], "the three ways in");
      same(await dlg.getByRole("tab", { selected: true }).innerText(), "Recent", "Recent first");
      same(await recent(dlg), "beta", "Recent lists the closed checkout only");
      same(await dlg.locator('[data-recent-row="beta"]').innerText().then((t) => t.includes(betaDir)), true, "its folder shows");
      await assertNoOverflow(page);
      await assertInkOnly(page, "open workspace recent");
      await page.waitForTimeout(250);
      await shot("workspaces-open-recent.png");
      await dlg.locator('[data-recent-resume="beta"]').click();
      await dlg.waitFor({ state: "detached" });
      await picked("t60");
      same([hcCalls, await spaces()], [["run beta --resume"], "alpha beta"], "after Resume");
      await page.locator('[role="status"]').getByText("Resuming beta \u2192 t60").waitFor();
    });
    await step("Folder refuses a relative path; New refuses a bad name, then makes <root>/<slug> with git and a contract and selects its Lead", async () => {
      await settle(page);
      const dlg = await openPanel(), input = dlg.locator("[data-workspace-input]"), submit = dlg.locator("[data-workspace-submit]");
      same(await dlg.getByRole("tab", { selected: true }).innerText(), "Folder", "nothing closed: Folder first");
      await dlg.locator("[data-workspace-resume]").waitFor();
      await input.fill("relative/path");
      await dlg.locator("[data-workspace-error]").getByText("Give the absolute path, starting with /").waitFor();
      await assertNoOverflow(page);
      await assertInkOnly(page, "open workspace folder");
      await shot("workspaces-open-folder.png");
      await dlg.getByRole("tab", { name: "Recent" }).click();
      await dlg.locator("[data-recent-empty]").waitFor();
      await dlg.getByRole("tab", { name: "New" }).click();
      same(await dlg.locator("[data-workspace-resume]").count(), 0, "no Resume when creating");
      await input.fill("Bad Name");
      await dlg.locator("[data-workspace-error]").waitFor();
      same(await submit.isDisabled(), true, "a bad slug can not be sent");
      await input.fill("fresh-app");
      same(await submit.isDisabled(), false, "a good slug can be sent");
      await shot("workspaces-open-new.png");
      await submit.click();
      await dlg.waitFor({ state: "detached" });
      await picked("t61");
      same([existsSync(join(root, "fresh-app", ".git")), existsSync(join(root, "fresh-app", ".loomr", "contract.json")), hcCalls.at(-1)], [true, true, "run fresh-app"], "created on disk");
    });
    await step("Close on a workspace with a live worker asks first: Close Lead only (keep 1 worker) / Close & stop 1 worker / Cancel; keeping it kills only the Lead and writes no event", async () => {
      await settle(page);
      const dlg = await askClose("alpha");
      same(await dlg.locator("button[data-close-lead], button[data-close-all], button[data-close-cancel]").allInnerTexts(), ["Close Lead only (keep 1 worker)", "Close & stop 1 worker", "Cancel"], "the options");
      await assertNoOverflow(page);
      await assertInkOnly(page, "close dialog with workers");
      await page.waitForTimeout(250);
      await shot("workspaces-close-workers.png");
      const before = hcCalls.length, events = (await readEvents(fileWs)).length;
      await dlg.locator("[data-close-cancel]").click();
      await dlg.waitFor({ state: "detached" });
      same([hcCalls.length, await spaces()], [before, "alpha beta fresh-app"], "Cancel stops nothing");
      await (await askClose("alpha")).locator("[data-close-lead]").click();
      await page.locator('[role="status"]').getByText("Closed alpha \u00b7 1 worker still running").waitFor();
      await rail.locator('[data-orch-row="t1"]').waitFor({ state: "detached" });
      same([hcCalls.slice(before), HC_WS.terminals.find((t) => t.address === "t9").state], [["kill t1", "rm t1"], "live"], "only the Lead stopped");
      same((await readEvents(fileWs)).length, events, "events after a close");
      await rail.locator('[data-close-space="alpha"]').waitFor({ state: "detached" });
    });
    await step("Close on a workspace with no worker still asks: Close <repo>? with Cancel and Close; Close stops its Lead and takes it off the rail", async () => {
      await settle(page);
      const before = hcCalls.length, dlg = await askClose("beta");
      same(await dlg.locator("button[data-close-cancel], button[data-close-confirm]").allInnerTexts(), ["Cancel", "Close"], "the two buttons");
      same(await dlg.locator("[data-close-lead], [data-close-all]").count(), 0, "no worker options");
      await assertNoOverflow(page);
      await assertInkOnly(page, "close dialog");
      await page.waitForTimeout(250);
      await shot("workspaces-close.png");
      same(hcCalls.length, before, "asking stops nothing");
      await dlg.locator("[data-close-confirm]").click();
      await rail.locator('[data-space-row="beta"]').waitFor({ state: "detached" });
      same([hcCalls.slice(before), await page.locator('[role="status"]').getByText("Closed beta").count()], [["kill t60", "rm t60"], 1], "closed beta");
    });
    await step("a closed workspace comes back from + Recent with one click on Open; Close & stop 1 worker then stops the Lead and its worker and the row goes", async () => {
      await settle(page);
      const dlg = await openPanel();
      same(await recent(dlg), "alpha beta", "both closed workspaces are in Recent");
      await dlg.locator('[data-recent-open="alpha"]').click();
      await dlg.waitFor({ state: "detached" });
      await picked("t62");
      same(hcCalls.at(-1), "run alpha", "a fresh Lead");
      await settle(page);
      const before = hcCalls.length;
      await (await askClose("alpha")).locator("[data-close-all]").click();
      await rail.locator('[data-space-row="alpha"]').waitFor({ state: "detached" });
      same([hcCalls.slice(before), await spaces()], [["kill t62", "rm t62", "kill t9", "rm t9"], "fresh-app"], "Lead and worker stopped");
      await page.locator('[role="status"]').getByText("Closed alpha \u00b7 stopped 1 worker").waitFor();
      await shot("workspaces-closed.png");
    });
    await page.context().close();
  } finally { serverWs.stop(true); }
};

// Settings: a read-only live document of the one config file (HOME/.config/loomr/config.json beside the servers). The sheet holds
// no field: a change written to the file or through /api/config shows on Refresh or on reopen, and Edit with Lead hands the
// change to the Lead, who writes it with loomr config apply. The page itself never writes the file.
export const settings = async ({ HOME, open, same, assertNoOverflow, assertInkOnly, step, base, out, ORCH_ROWS }) => {
  const cfgDir = join(HOME, ".config/loomr"), cfgPath = join(cfgDir, "config.json"), cfg = () => JSON.parse(readFileSync(cfgPath, "utf8"));
  const START = { decision: { provider: "off" }, lead: { agent: "agy" }, worker: { agent: "claude", model: "opus" } };
  const DECISION = { provider: "custom", model: "jev-omni-local", base_url: "http://127.0.0.1:9/v1", api_format: "openai-chat", api_key_env: "BOX_DECISION_KEY", light_model: "sonnet", heavy_model: "opus" };
  const PROFILES = [{ name: "docs", agent: "claude", model: "sonnet", effort: "high", when: "docs & small fixes" }, { name: "deep", agent: "codex", model: "gpt-5" }];
  // What a loomr config apply by the Lead leaves in the file, written here the way any author outside the page would.
  const WRITTEN = { decision: DECISION, lead: { agent: "agy", effort: "xhigh" }, worker: { agent: "claude", model: "sonnet", effort: "high" }, workers: PROFILES };
  const API_WORKER = { agent: "codex", model: "gpt-5", effort: "high" };
  // codex's own models cache in the servers' HOME: what /api/models reads for codex (agy and pi are not on the servers' PATH).
  const codexCache = (slugs) => { mkdirSync(join(HOME, ".codex"), { recursive: true }); writeFileSync(join(HOME, ".codex/models_cache.json"), JSON.stringify({ models: slugs.map((slug, priority) => ({ slug, priority, visibility: "list" })) })); };
  for (const [name, opts] of [["desktop", { viewport: { width: 1440, height: 900 }, colorScheme: "light" }], ["phone", { viewport: { width: 390, height: 844 }, colorScheme: "light", isMobile: true, hasTouch: true }]]) {
    const phone = name === "phone";
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(cfgPath, JSON.stringify(START));
    codexCache(["gpt-6-luna", "gpt-5.6-luna"]);
    const page = await open(opts);
    const press = (loc) => (phone ? loc.tap() : loc.click());
    const sheet = page.getByRole("dialog", { name: "Settings" }), loaded = sheet.locator("[data-settings][data-loaded]");
    const section = (s) => sheet.locator('[data-settings-section="' + s + '"]');
    const words = async (loc) => (await loc.innerText()).replace(/\s+/g, " ").trim();
    // A section's fields as the reader sees them, polled: a Refresh lands one render after its answers.
    const fieldsAre = async (s, want) => {
      const end = Date.now() + 3000, read = async () => Object.fromEntries(await Promise.all(Object.keys(want).map(async (k) => [k, await words(section(s).locator('[data-settings-field="' + k + '"] dd'))])));
      let got = await read();
      while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < end) { await new Promise((r) => setTimeout(r, 50)); got = await read(); }
      same(got, want, s + " fields");
    };
    const rawIs = async (want) => {
      const raw = sheet.locator("[data-settings-raw]");
      await press(raw.locator("summary"));
      same(JSON.parse(await raw.locator("pre").innerText()), want, "the raw config");
      await press(raw.locator("summary"));
    };
    const openSheet = async () => {
      const buttons = page.locator("[data-settings-open]:visible");
      await buttons.first().waitFor();
      if ((await buttons.count()) !== 1) throw new Error((await buttons.count()) + " Settings buttons in sight, want 1");
      await press(buttons.first());
      await loaded.waitFor();
    };
    // Zero input: no field of any kind, and the controls are Refresh, (the phone's theme toggle,) Close, Edit with Lead and the raw JSON's disclosure.
    const readOnly = async () => {
      same(await sheet.locator("input, select, textarea, datalist, [contenteditable]").count(), 0, "fields in the Settings sheet");
      same(await sheet.locator('[data-settings] button, [data-settings] summary, [data-settings] a[href], [data-settings] [role="button"]').evaluateAll((els) => els.map((e) =>
        e.hasAttribute("data-settings-lead") ? "Edit with Lead" : e.hasAttribute("data-settings-refresh") ? "Refresh" : e.tagName === "SUMMARY" ? "Raw config" : e.getAttribute("aria-label"))),
        ["Refresh", ...(phone ? ["Dark mode"] : []), "Close", "Edit with Lead", "Raw config"], "the sheet's controls");
    };
    const inside = async (w) => {
      await assertNoOverflow(page);
      const m = await sheet.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: innerHeight, wide: [...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().right > r.right + 1).length }; });
      if (m.left < 0 || m.right > w || m.top < 0 || m.bottom > m.h || m.wide) throw new Error("the sheet does not fit " + w + "px: " + JSON.stringify(m));
    };
    const fits = async (label) => {
      for (const w of phone ? [390, 320] : [1440]) { await page.setViewportSize({ width: w, height: opts.viewport.height }); await inside(w); }
      await page.setViewportSize(opts.viewport);
      await assertInkOnly(page, label);
    };

    await step(name + " settings: one Settings button opens a read-only document with 0 inputs and 0 selects" + (phone ? " (it holds the theme toggle)" : "") + ": header, Read-only badge, the config path, the callout, and the file's values with Auto / Default where unset", async () => {
      await page.locator("[data-panel]").waitFor();
      await openSheet();
      await readOnly();
      await sheet.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      same(await words(sheet.locator("[data-settings-readonly]")), "Read-only", "the badge");
      same(await words(sheet.locator("[data-settings-path]")), cfgPath, "the config path");
      same(await words(sheet.locator("[data-settings-callout] p")), "Read-only live view of your config. Click Edit with Lead to change anything in natural language \u2014 Lead validates and writes via loomr config apply.", "the callout");
      await fieldsAre("lead", { agent: "agy", model: "Default", effort: "Default" });
      await fieldsAre("worker", { agent: "claude", model: "opus", effort: "Default" });
      same(await words(section("worker").locator("h3")), "## Worker (default)", "the Worker heading");
      same(await words(section("workers").locator("[data-settings-profiles-empty]")), "No profiles: every launch takes the Worker above.", "no profiles");
      same(await sheet.locator("[data-settings-decision-status]").getAttribute("data-settings-decision-status"), "off", "the decision status");
      same(await words(sheet.locator("[data-settings-decision-status]")), "Off", "the decision badge");
      await fieldsAre("decision", { provider: "Off" });
      // Which CLIs are on PATH is the machine's: the document says what the server found, CLI by CLI.
      const { installed } = await (await fetch(base + "/api/config")).json();
      same(await sheet.locator("[data-settings-cli][data-installed]").evaluateAll((els) => els.map((e) => e.getAttribute("data-settings-cli"))), installed, "CLIs on PATH");
      same(await words(sheet.locator("[data-settings-installed]")), installed.length ? "On PATH: " + installed.join(", ") : "No agent CLI on PATH", "the PATH summary");
      await sheet.locator('[data-settings-cli="claude"]').getByText(/ · 3 live models$/).waitFor();
      await sheet.locator("[data-settings-catalog-status]").getByText(/^\d+ live models from the agent CLIs/).waitFor();
      await rawIs({ lead: { agent: "agy" }, worker: { agent: "claude", model: "opus" }, workers: [], decision: { provider: "off" } });
      if (phone) {
        // The phone's top bar gives the theme toggle's place to Settings; the sheet (and radial hub) carry it, and it still switches.
        if (await page.locator('[data-topbar] [aria-label$=" mode"]').count()) throw new Error("a theme toggle in the phone's top bar");
        const dark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
        await press(sheet.getByLabel("Dark mode", { exact: true }));
        if (!(await dark())) throw new Error("no .dark after the sheet's toggle");
        await press(sheet.getByLabel("Light mode", { exact: true }));
        if (await dark()) throw new Error("still .dark after the sheet's toggle");
      }
      await fits("the settings document");
      same(cfg(), START, "config.json after reading it");
      await page.screenshot({ path: join(out, name + "-settings-document.png") });
    });
    await step(name + " settings: the Lead writes the file; Refresh reads it and the agent CLIs' models again (/api/models?refresh=1) and the document shows every section: Lead, Worker, a Profile | Engine | Model | Effort | When table, an Active decision model", async () => {
      writeFileSync(cfgPath, JSON.stringify(WRITTEN));
      const fresh = ["gpt-8-terra", "gpt-7-sol", "gpt-6-luna"].slice(phone ? 0 : 1).concat(phone ? ["gpt-5.6-luna"] : []);
      codexCache(fresh);
      const asked = page.waitForRequest((r) => { const u = new URL(r.url()); return u.pathname === "/api/models" && u.searchParams.get("refresh") === "1"; });
      const reread = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config");
      await press(sheet.locator("[data-settings-refresh]"));
      await Promise.all([asked, reread]);
      await readOnly();
      await fieldsAre("lead", { agent: "agy", model: "Default", effort: "xhigh" });
      await fieldsAre("worker", { agent: "claude", model: "sonnet", effort: "high" });
      const rows = section("workers").locator("[data-settings-profile]");
      same(await rows.evaluateAll((els) => els.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.innerText.replace(/\s+/g, " ").trim()))),
        [["docs", "claude", "sonnet", "high", "docs & small fixes"], ["deep", "codex", "gpt-5", "Default", "\u2014"]], "the profile rows");
      if (phone) {
        // On a phone each row stacks into labelled lines: one cell per line, its column name before it, no header row in sight.
        if (await section("workers").locator("thead").isVisible()) throw new Error("the profile table's header row shows on a phone");
        const tops = await rows.first().locator("td").evaluateAll((els) => els.map((td) => [Math.round(td.getBoundingClientRect().top), getComputedStyle(td, "::before").content]));
        if (!tops.every(([t, label], i) => label === JSON.stringify(["Profile", "Engine", "Model", "Effort", "When"][i]) && (i === 0 || t > tops[i - 1][0]))) throw new Error("profile cells do not stack with their labels: " + JSON.stringify(tops));
      } else same(await section("workers").locator("th").allInnerTexts(), ["Profile", "Engine", "Model", "Effort", "When"], "the profile table's columns");
      await sheet.locator("[data-settings-decision-status=green]").getByText("Active \u00b7 " + DECISION.model).waitFor();
      await fieldsAre("decision", { provider: "custom Custom", model: DECISION.model, base_url: DECISION.base_url, api_format: DECISION.api_format, key: "BOX_DECISION_KEY not set, optional", light_model: DECISION.light_model, heavy_model: DECISION.heavy_model });
      await sheet.locator('[data-settings-cli="codex"]').getByText(new RegExp(" \u00b7 " + fresh.length + " live models$")).waitFor();
      await rawIs({ lead: WRITTEN.lead, worker: WRITTEN.worker, workers: PROFILES, decision: DECISION });
      await fits("the settings document with every section");
      same(cfg(), WRITTEN, "config.json after a Refresh");
      await page.screenshot({ path: join(out, name + "-settings-refreshed.png") });
      await section("workers").screenshot({ path: join(out, name + "-settings-profiles.png") });
      await section("decision").screenshot({ path: join(out, name + "-settings-decision.png") });
    });
    await step(name + " settings: Esc closes; a change made through /api/config shows when the sheet opens again, the rest of the file kept", async () => {
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
      const res = await fetch(base + "/api/config", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ worker: API_WORKER }) });
      same(res.status, 200, "POST /api/config");
      same(cfg(), { ...WRITTEN, worker: API_WORKER }, "config.json after the API change");
      await openSheet();
      await readOnly();
      await fieldsAre("worker", { agent: "codex", model: "gpt-5", effort: "high" });
      await fieldsAre("lead", { agent: "agy", model: "Default", effort: "xhigh" });
      same(await section("workers").locator("[data-settings-profile]").count(), 2, "profiles after reopening");
    });
    await step(name + " settings: Edit with Lead posts /api/config/handoff, closes the sheet, opens the Lead Chat" + (phone ? " tab" : "") + " and hands alpha's live Lead t1 a <loomr> CONFIG: request naming the config file; the composer stays empty and the file untouched", async () => {
      const lead = sheet.locator("[data-settings-lead]");
      await lead.getByText("Edit with Lead", { exact: true }).waitFor();
      // The one action comes first: in sight without a scroll, above the document's first section.
      const place = await lead.evaluate((el) => ({ bottom: Math.round(el.getBoundingClientRect().bottom), first: Math.round(el.closest("[data-settings]").querySelector("[data-settings-section]").getBoundingClientRect().top), h: innerHeight }));
      if (!(place.bottom <= place.h && place.bottom <= place.first)) throw new Error("Edit with Lead is not first and in sight: " + JSON.stringify(place));
      const before = ORCH_ROWS.t1.length, answer = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config/handoff");
      await press(lead);
      const res = await answer;
      same({ method: res.request().method(), body: res.request().postDataJSON() }, { method: "POST", body: { repo: "alpha", terminal: "t1" } }, "the handoff request");
      same((await res.json()).delivered, { terminal: "t1", repo: "alpha", mode: "terminal" }, "the handoff answer");
      await sheet.waitFor({ state: "detached" });
      const sent = ORCH_ROWS.t1.slice(before).filter((r) => r.k === "user").map((r) => r.text);
      if (sent.length !== 1 || !sent[0].startsWith("<loomr> CONFIG:") || !sent[0].includes("loomr config --schema") || !sent[0].includes("loomr config apply") || !sent[0].endsWith("Config file: " + cfgPath)) throw new Error("t1 got " + JSON.stringify(sent));
      await page.locator('[role="status"]').getByText("Sent to the Lead \u2192 t1").waitFor();
      await page.locator('section[aria-label="Lead chat"] [data-composer]:visible').waitFor();
      same(await page.locator('section[aria-label="Lead chat"] [data-composer]:visible').inputValue(), "", "the composer after a delivered handoff");
      if (phone && (await page.locator('[role="tabpanel"][data-panel]:visible').count())) throw new Error("the phone still shows a board, not the Lead Chat");
      await assertNoOverflow(page);
      await page.screenshot({ path: join(out, name + "-settings-lead.png") });
      same(cfg(), { ...WRITTEN, worker: API_WORKER }, "config.json after Edit with Lead");
    });
    await page.context().close();
  }
};

export const update = async ({ serveEnv, exec, chat, RAIL, step, open, same, settle, assertNoOverflow, assertInkOnly, out }) => {
  const NOTICE = { current: "0.1.0", latest: "0.2.0", url: "https://github.com/victorGPT/loomr/releases/tag/v0.2.0", checked_at: 0 };
  const serverU = serve({ port: 0, env: { ...serveEnv, LOOMR_NO_UPDATE_CHECK: "0" }, exec, chat, updateCheck: async () => NOTICE });
  const urlU = "http://127.0.0.1:" + serverU.port, rail = (p) => p.locator(RAIL);
  const badge = (p) => rail(p).locator('[data-update="0.2.0"]');
  try {
    await step("no newer release: /api/state says update null and the rail has no Update badge", async () => {
      const page = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
      await rail(page).locator('[data-orch-row="t1"]').waitFor();
      same(await page.evaluate(async () => (await (await fetch("/api/state")).json()).update), null, "update on /api/state");
      same(await rail(page).locator("[data-update]").count(), 0, "Update badges");
      await page.context().close();
    });
    await step("a newer release: a quiet Update v0.2.0 badge over the rail footer opens to the upgrade command and the release link, ink only", async () => {
      const page = await open({ url: urlU, viewport: { width: 1440, height: 900 }, colorScheme: "light" });
      await badge(page).waitFor();
      same(await page.evaluate(async () => (await (await fetch("/api/state")).json()).update), { current: "0.1.0", latest: "0.2.0", url: NOTICE.url }, "update on /api/state");
      const toggle = badge(page).locator("[data-update-toggle]");
      same([await toggle.innerText(), await toggle.getAttribute("aria-expanded"), await badge(page).locator("[data-update-body]").count()], ["Update v0.2.0", "false", 0], "the folded badge");
      await toggle.click();
      same(await toggle.getAttribute("aria-expanded"), "true", "the toggle after a click");
      const link = badge(page).locator("[data-update-release]");
      const cmd = badge(page).locator("[data-update-cmd]");
      same(await cmd.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "the whole command in sight");
      same([await cmd.innerText(), await link.getAttribute("href"), await link.getAttribute("target")], ["git pull && ./install.sh", NOTICE.url, "_blank"], "the open badge");
      same(await badge(page).getByRole("button", { name: "Copy upgrade command" }).count(), 1, "the copy button");
      await settle(page);
      await assertNoOverflow(page);
      await assertInkOnly(page, "1440 update");
      await page.screenshot({ path: join(out, "desktop-update.png") });
      await badge(page).getByRole("button", { name: "Dismiss the v0.2.0 update" }).click();
      await badge(page).waitFor({ state: "detached" });
      same(await page.evaluate(() => localStorage.getItem("loomr.update.dismissed")), "0.2.0", "the dismissed release");
      await page.reload();
      await rail(page).locator('[data-orch-row="t1"]').waitFor();
      same(await rail(page).locator("[data-update]").count(), 0, "badges after a reload");
      await page.evaluate(() => localStorage.setItem("loomr.update.dismissed", "0.1.9"));
      await page.reload();
      await badge(page).waitFor();
      await page.context().close();
    });
    for (const w of [390, 320]) await step(w + "px: the badge sits in the drawer whole, with 40px touch targets", async () => {
      const page = await open({ url: urlU, viewport: { width: w, height: 760 }, colorScheme: "light", isMobile: true, hasTouch: true });
      await page.getByLabel("Open workspaces").click();
      await badge(page).waitFor();
      await badge(page).locator("[data-update-toggle]").click();
      await badge(page).locator("[data-update-body]").waitFor();
      const bad = await badge(page).evaluate((el) => { const box = el.closest("aside").getBoundingClientRect(); return [...el.querySelectorAll("button, a, code")].map((b) => [b.dataset.updateToggle !== undefined ? "toggle" : b.getAttribute("aria-label") ?? b.textContent, b.getBoundingClientRect(), b.tagName, b.classList.contains("copy-btn") ? 12 : 0]).filter(([, r, tag, reach]) => r.left < box.left || r.right > box.right || (tag === "BUTTON" && r.height + reach < 40)).map(([t]) => t); });
      same(bad, [], w + "px badge parts outside the drawer or under 40px");
      await assertInkOnly(page, w + " update");
      await page.screenshot({ path: join(out, "phone-update-" + w + ".png") });
      await page.context().close();
    });
  } finally { serverU.stop(true); }
};
