import { bare } from "./herd.js";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ONLY_UUID = new RegExp(`^${UUID}$`, "i");
const LOCK = new RegExp(`^n.*/\\.gemini/antigravity-cli/presence/(${UUID})\\.lock$`, "i");
const BRAIN = new RegExp(`^n.*/\\.gemini/antigravity-cli/brain/(${UUID})(/|$)`, "i");
const OPEN_DB = new RegExp(`^n.*/\\.gemini/antigravity-cli/conversations/(${UUID})\\.db(-wal|-shm)?$`, "i");

export const agyLogPath = (home, id) => `${home}/.gemini/antigravity-cli/brain/${id}/.system_generated/logs/transcript_full.jsonl`;

export const agyLost = (lines) => lines.some((l) => l?.type === "log" && l.agent === "agy" && l.path == null);

export function conversationOf(argv) {
  const list = Array.isArray(argv) ? argv.map(String) : [];
  for (let i = 0; i < list.length; i++) {
    const id = list[i] === "--conversation" ? list[i + 1] : list[i].startsWith("--conversation=") ? list[i].slice("--conversation=".length) : null;
    if (id && ONLY_UUID.test(id)) return id.toLowerCase();
  }
  return null;
}

const idsOf = (lsof, re) => [...new Set(String(lsof ?? "").split("\n").map((line) => re.exec(line.trim())?.[1].toLowerCase()).filter(Boolean))];

export const presentConversations = (lsof) => idsOf(lsof, LOCK);
export const openBrains = (lsof) => idsOf(lsof, BRAIN);

export function openConversations(lsof) {
  const db = new Set(), side = new Set();
  for (const line of String(lsof ?? "").split("\n")) {
    const m = OPEN_DB.exec(line.trim());
    if (m) (m[2] ? side : db).add(m[1].toLowerCase());
  }
  return [...(db.size ? db : side)];
}

export function patchCache(text, terminal, info, path, now) {
  const id = bare(terminal);
  let cache = null;
  try { cache = JSON.parse(text); } catch {}
  if (!cache || typeof cache !== "object" || Array.isArray(cache)) cache = {};
  const fg = info.foreground ?? {}, pid = fg.pid ?? info.pid, owner = `${pid}@${info.created_ms}`;
  const was = cache.entries?.[id];
  const entry = was?.kind === "agy" && was.process === owner && Array.isArray(was.pids) ? was
    : { kind: "agy", cwd: fg.cwd ?? info.cwd, pids: [...new Set([pid, info.pid].filter(Number.isInteger))], process: owner };
  return JSON.stringify({ ...cache, entries: { ...cache.entries, [id]: { ...entry, path, checked: now / 1000 } }, feeds: cache.feeds ?? {} });
}

const PLACES = { hc: (home) => [`${home}/.local/bin/hc`, "/opt/homebrew/bin/hc", "/usr/local/bin/hc"], lsof: () => ["/usr/sbin/lsof", "/usr/bin/lsof"] };

export async function findAgyLog({ terminal, home, exec }) {
  try {
    const id = bare(terminal);
    if (id.includes("/")) return null;
    const out = async ([cmd, ...args], ok = () => true) => {
      for (const bin of [cmd, ...(PLACES[cmd]?.(home) ?? [])]) {
        try { const r = await exec([bin, ...args]), text = String(r?.stdout ?? ""); if (r?.code !== 127 && ok(text)) return text; } catch {}
      }
      return "";
    };
    const pidOf = (text) => { const i = JSON.parse(text); return i.foreground?.pid ?? i.pid; };
    const logs = async (ids) => (ids.length ? (await out(["ls", "-1t", ...ids.map((id) => agyLogPath(home, id))])).split("\n").filter((l) => l.startsWith("/")) : []);
    const persons = async (paths) => {
      if (!paths.length) return [];
      const parts = (await out(["head", "-c", "400", ...paths, "/dev/null"])).split(/^==> (.*) <==$/m);
      return paths.filter((p) => /"source":\s*"([A-Z_]*)"/.exec(parts[parts.indexOf(p) + 1] ?? "")?.[1] === "USER_EXPLICIT");
    };
    const got = await out(["hc", "get", id, "--json"], (text) => Number.isInteger(pidOf(text)));
    if (!got) return null;
    const info = JSON.parse(got), lsof = await out(["lsof", "-nP", "-Fn", "-p", String(pidOf(got))]);
    const named = conversationOf(info.foreground?.argv) ?? conversationOf(info.argv);
    for (const ids of [presentConversations(lsof), openConversations(lsof), named ? [named] : []]) {
      const [path] = await logs(ids);
      if (path) return { info, path };
    }
    const [path] = await persons(await logs(openBrains(lsof)));
    return path ? { info, path } : null;
  } catch { return null; }
}

export async function recoverAgyLog({ terminal, home, exec, read, write, clock }) {
  const found = await findAgyLog({ terminal, home, exec });
  if (!found) return false;
  for (let n = 0; n < 2; n++) {
    try { const was = await read(); await write(patchCache(was, terminal, found.info, found.path, clock()), was); return true; } catch {}
  }
  return false;
}
