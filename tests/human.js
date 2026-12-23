import { readThread } from "../cli/ledger.js";
import { handler } from "../cli/serve.js";
import { questionPin } from "../web/src/data.js";

const nobody = async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" });

export async function postReply(file, body, { env = {}, exec = nobody } = {}) {
  const web = handler({ env: { FEED_FILE: file, FEED_AUTHOR: "victor", ...env }, exec, chat: { watch() {}, close: async () => {} } });
  try {
    const r = await web(new Request("http://127.0.0.1:4200/api/reply", { method: "POST", headers: { host: "127.0.0.1:4200", "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: r.status, ...(await r.json()) };
  } finally { web.close(); }
}
export async function human(file, thread, said, on) {
  const r = await postReply(file, { thread, ...(said === null ? { dismiss: true } : { text: said }), ...questionPin(readThread(file, thread)) }, on);
  if (r.status !== 200) throw new Error("the web page refused the answer on " + thread + ": " + r.status + " " + r.error);
  return r;
}
