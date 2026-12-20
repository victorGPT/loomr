// A send to an agent that asks something (a question or a permission, herdr status "blocked"): hc refuses the text and the
// helper says only "herdr-core did not take the text". The receipt says what to do instead (BOX_ASKS) with the way to the
// terminal, and Retry sends nothing while the agent still asks: it would only be refused again.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake, reset } from "./stub/herdr.mjs";
import { textOf, byId } from "./stub/ui.mjs";
import { fakeCx } from "./fake-cx.mjs";
import { agent, space } from "./fixtures.mjs";
import { Composer, BOX_ASKS, STILL_ASKS, NOT_SENT } from "../../mods/loomr/composer.js";
import { KEY_TERM } from "../../mods/loomr/state.js";
import { AGENT_ASKS, agentAsks, boxFull, receiptStuck } from "../../core/herd.js";

const T = new Proxy({}, { get: (_t, k) => `#${k}` });
const jl = (...lines) => ({ code: 0, stdout: lines.map((l) => JSON.stringify(l)).join("\n") + "\n", stderr: "" });
const ADDR = "hc:t1";
const REFUSED = "herdr-core did not take the text";

// hc's rule: a blocked agent takes no text. `sends`: the helper's sends that went out.
let sends;
const asking = (yes) => { fake.agents = [agent(ADDR, yes ? "blocked" : "idle")]; };
beforeEach(() => {
  reset(); sends = 0; fake.refuse = false;
  fake.spaces = [space()];
  asking(false);
  fake.exec = (_cmd, args) => {
    if (args[0] !== "send") return jl({ type: "header", protocol: 1, command: args[0] }, { type: "end", ok: true });
    sends++;
    const refused = fake.agents[0].status === "blocked" || fake.refuse;
    return jl({ type: "header", protocol: 1, command: "send" }, { type: "done", result: refused ? "failed" : "sent", message: refused ? REFUSED : null }, { type: "end", ok: true });
  };
});

async function send(text = "ship it") {
  const cx = fakeCx(), c = new Composer(cx);
  c.box(fake.agents[0]); c.input.set_value(text); await c.submit(cx);
  const r = c.receiptsOf(ADDR).at(-1);
  const at = (what) => byId(c.receiptsView(ADDR, T, 800), `receipt-${what}-${r.id}`);
  const press = async (what) => { at(what)._h.on_click({}, cx); await cx.settle(); await new Promise((res) => setTimeout(res, 5)); };
  return { cx, c, r, at, press };
}

test("Enter while the agent asks: nothing goes out, and the receipt says to answer in the terminal, not that herdr-core failed", async () => {
  asking(true);
  const { r, at } = await send();
  assert.equal(sends, 0, "a send hc must refuse is not made");
  assert.deepEqual([r.state, r.code, r.note], ["failed", AGENT_ASKS, BOX_ASKS]);
  assert.ok(agentAsks(r) && receiptStuck(r) && !boxFull(r));
  assert.equal(textOf(at("state")), `${BOX_ASKS} Retry Open terminal ×`);
  assert.doesNotMatch(textOf(at("state")), /herdr-core/);
  assert.equal(at("clear"), null, "no Clear and resend: its keys would answer the dialog");
});

test("the agent starts asking while the send is on its way: the refusal is told as BOX_ASKS", async () => {
  const cx = fakeCx(), c = new Composer(cx);
  c.box(fake.agents[0]); c.input.set_value("ship it");
  const real = fake.exec;
  fake.exec = (cmd, args) => { if (args[0] === "send") asking(true); return real(cmd, args); };
  await c.submit(cx);
  const [r] = c.receiptsOf(ADDR);
  assert.equal(sends, 1);
  assert.deepEqual([r.state, r.code, r.note], ["failed", AGENT_ASKS, BOX_ASKS]);
});

test("a refusal while the agent does not ask keeps the helper's own words and a plain Retry", async () => {
  fake.refuse = true;
  const { r, at } = await send();
  assert.deepEqual([r.state, r.code, r.note], ["failed", "failed", REFUSED]);
  assert.ok(at("retry")); assert.equal(at("terminal"), null);
  fake.refuse = false;
});

test("Retry while it still asks: no send, and the line says it is still waiting; after the answer the same Retry sends", async () => {
  asking(true);
  const { r, at, press } = await send();
  await press("retry");
  assert.equal(sends, 0, "Retry did not fire a request that must fail");
  assert.deepEqual([r.state, r.code, r.note], ["failed", AGENT_ASKS, STILL_ASKS]);
  assert.equal(textOf(at("state")), `${STILL_ASKS} Retry Open terminal ×`);
  asking(false);
  await press("retry");
  assert.equal(sends, 1);
  assert.deepEqual([r.state, r.note], ["sent", null]);
});

test("Retry of another failure once the agent asks: no send, BOX_ASKS (not \"still\")", async () => {
  fake.refuse = true;
  const { r, press } = await send();
  fake.refuse = false; asking(true);
  await press("retry");
  assert.equal(sends, 1, "only the first send");
  assert.deepEqual([r.state, r.code, r.note], ["failed", AGENT_ASKS, BOX_ASKS]);
});

test("Open terminal on an asking receipt shows that agent's terminal and types nothing", async () => {
  asking(true);
  const { press } = await send();
  await press("terminal");
  assert.ok(fake.shared[KEY_TERM]);
  assert.equal(sends, 0);
});

test("a sidecar that broke is not blamed on the question", async () => {
  const cx = fakeCx(), c = new Composer(cx);
  c.box(fake.agents[0]); c.input.set_value("ship it");
  fake.exec = (_cmd, args) => { if (args[0] === "send") asking(true); return { code: 1, stdout: "", stderr: "boom" }; };
  await c.submit(cx);
  const [r] = c.receiptsOf(ADDR);
  assert.equal(r.state, "failed");
  assert.notEqual(r.code, AGENT_ASKS);
  assert.notEqual(r.note, NOT_SENT);
});
