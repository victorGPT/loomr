// Fake claude for chat tests: speaks claude's stream-json, echoes each user turn, logs every stdin line to FAKE_LOG.
// With --include-partial-messages it streams the echo one character per text_delta first. "crash" exits 3 with a stderr line;
// "slow" pauses 300ms after its first delta; "two" answers in two assistant messages.
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const at = argv.indexOf("--resume");
const sid = at >= 0 ? argv[at + 1] : process.env.FAKE_SID || "sid-1";
const partial = argv.includes("--include-partial-messages");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
out({ type: "system", subtype: "init", session_id: sid });
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += new TextDecoder().decode(chunk);
  for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
    const line = buf.slice(0, i);
    appendFileSync(process.env.FAKE_LOG, line + "\n");
    const text = JSON.parse(line).message.content;
    if (text === "crash") { process.stderr.write("boom: model unavailable\n"); process.exit(3); }
    const reply = "echo: " + text;
    if (partial) for (let k = text === "two" ? 2 : 1; k > 0; k--) {
      out({ type: "stream_event", event: { type: "message_start" }, session_id: sid });
      for (const [n, ch] of [...reply].entries()) {
        out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: ch } }, session_id: sid });
        if (n === 0 && text === "slow") await Bun.sleep(300);
      }
    }
    out({ type: "assistant", message: { content: [{ type: "text", text: reply }] }, session_id: sid });
    out({ type: "result", subtype: "success", is_error: false, result: reply, session_id: sid });
  }
}
