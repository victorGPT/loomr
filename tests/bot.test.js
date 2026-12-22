import { test, expect } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { webhookPath, webhookStore, webhookTick } from "../cli/bot.js";
import { readBots } from "../cli/config.js";
import { sandbox } from "./bot-fixture.js";

test("webhookTick reads each bot store once when updating memo.wake", async () => {
  const s = sandbox(), env = { LOOMR_CONFIG: s.config, FEED_FILE: s.file, HOME: s.dir };
  const hookPath = webhookPath(env, "grok");
  mkdirSync(dirname(hookPath), { recursive: true, mode: 0o700 });
  writeFileSync(hookPath, JSON.stringify({ id: "grok", url: "https://peer.example/hook", secret: "whsec_1234567890", auth: "hmac-sha256", window_ms: 0 }) + "\n", { mode: 0o600 });
  chmodSync(hookPath, 0o600);

  const real = webhookStore(s.file), reads = [];
  const store = {
    read: (id) => { reads.push(id); return real.read(id); },
    update: (id, fn) => real.update(id, fn),
    remove: (id) => real.remove(id),
  };
  const memo = {}, now = Date.now();
  const r1 = await webhookTick({ file: s.file, bots: () => readBots(env), env, now, store, memo });
  expect(r1).toMatchObject({ skipped: false, results: [{ id: "grok", init: true }] });
  expect(reads).toEqual(["grok", "grok"]);
  expect(memo.wake).toBe(Infinity);

  reads.length = 0;
  const r2 = await webhookTick({ file: s.file, bots: () => readBots(env), env, now: now + 1, store, memo });
  expect(r2).toMatchObject({ skipped: true, results: [] });
  expect(reads).toEqual([]);

  const emptyReads = [];
  const emptyStore = { read: (id) => { emptyReads.push(id); return null; }, update: () => undefined, remove: () => {} };
  const emptyMemo = {};
  await webhookTick({ file: s.file, bots: () => readBots(env), env, now: now + 2, store: emptyStore, memo: emptyMemo });
  expect(emptyReads).toEqual(["grok", "grok"]);
  expect(emptyMemo.wake).toBe(-Infinity);
});
