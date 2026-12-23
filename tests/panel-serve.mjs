import { serve } from "../cli/serve.js";

export const realExec = async (cmd, args = []) => {
  const p = Bun.spawn([cmd, ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr };
};
export function panelServe(file, chat = { watch() {}, send: null }) {
  const s = serve({ port: 0, env: { FEED_FILE: file, FEED_AUTHOR: "victor", LOOM_NO_NOTIFY: "1" }, exec: async () => ({ code: 0, stdout: '{"terminals":[]}', stderr: "" }), chat, nudgeEveryMs: 0, notifyFlushMs: 0, outlineFlushMs: 0 });
  return { base: "http://127.0.0.1:" + s.port, stop: () => s.stop(true) };
}
export const NOWHERE = "http://127.0.0.1:9";
