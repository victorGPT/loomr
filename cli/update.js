import { dirname } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { readKeyed, writeKeyed } from "./store.js";
import { normalVersion, updateNotice, UPGRADE_COMMAND } from "../core/version.js";

export const VERSION = pkg.version;
export const RELEASES_API = "https://api.github.com/repos/victorGPT/loomr/releases/latest";
export const RELEASES_PAGE = "https://github.com/victorGPT/loomr/releases/latest";
export const UPDATE_TTL_MS = 24 * 3600_000, UPDATE_TIMEOUT_MS = 2500, UPDATE_KEY = "update-check";

const off = (env) => env.LOOMR_NO_UPDATE_CHECK === "1";
const releaseUrl = (u) => (typeof u === "string" && u.startsWith("https://github.com/") ? u : RELEASES_PAGE);
function cached(dir) {
  const c = readKeyed(dir, UPDATE_KEY), latest = normalVersion(c?.latest);
  return latest && Number.isFinite(c.checked_at) ? { latest, url: releaseUrl(c.url), checked_at: c.checked_at } : null;
}
const record = (c, current) => (c ? { current, ...c } : null);

export function cachedUpdate({ file, env = process.env, current = VERSION } = {}) {
  return off(env) ? null : record(cached(dirname(file)), current);
}

export async function checkUpdate({ file, env = process.env, now = Date.now(), fetchFn, force = false, current = VERSION } = {}) {
  if (off(env)) return null;
  const dir = dirname(file), c = cached(dir);
  if (!force && c && now >= c.checked_at && now - c.checked_at < UPDATE_TTL_MS) return record(c, current);
  const get = fetchFn ?? (process.env.NODE_ENV === "test" ? null : globalThis.fetch);
  if (!get) return record(c, current);
  let fresh;
  try {
    const res = await get(RELEASES_API, { headers: { accept: "application/vnd.github+json", "user-agent": "loomr/" + current }, signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS) });
    if (!res?.ok) return record(c, current);
    const body = await res.json(), latest = normalVersion(body?.tag_name);
    if (!latest) return record(c, current);
    fresh = { latest, url: releaseUrl(body.html_url), checked_at: now };
  } catch { return record(c, current); }
  try { writeKeyed(dir, UPDATE_KEY, fresh); } catch {}
  return record(fresh, current);
}

const hint = (n) => "update available: " + n.latest + " · run: " + UPGRADE_COMMAND;
export function versionText(r, current = VERSION) {
  const n = r && updateNotice(r);
  return "loomr " + current + "\n" + (n ? hint(n) + "\n" : "");
}

export async function updateCommand({ file, env, now, fetchFn, current = VERSION }) {
  if (off(env)) return { code: 0, data: { current, enabled: false, latest: null, url: null, checked_at: null, fresh: false, update: null }, text: "loomr " + current + " · the update check is off (LOOMR_NO_UPDATE_CHECK=1)\n" };
  const r = await checkUpdate({ file, env, now, fetchFn, force: true, current });
  if (!r) return { code: 1, data: { current, enabled: true, latest: null, url: null, checked_at: null, fresh: false, update: null }, text: "loomr " + current + " · could not reach " + RELEASES_API + "; try again later\n" };
  const n = updateNotice(r), fresh = r.checked_at === now;
  const head = "loomr " + current + " · latest " + r.latest + (fresh ? "" : " (GitHub unreachable; from the check at " + new Date(r.checked_at).toISOString() + ")");
  const text = n ? head + "\n" + hint(n) + ", then restart loomr serve\nrelease: " + n.url + "\n" : head + " · up to date\n";
  return { code: 0, data: { current, enabled: true, latest: r.latest, url: r.url, checked_at: r.checked_at, fresh, update: n }, text };
}
