// Pure (no framework) so tests/serve.test.js can drive it with a fake Storage.
import { pruneSnooze, setSnoozeEntry } from "../../mods/spec01-panel/panel.js";

// Snooze lives in localStorage under one key, the same {thread: untilMs} map Herdr keeps in snooze.json.
// Every read and write prunes what has expired, so a lapsed entry rebounds to Inbox by itself.
export const SNOOZE_KEY = "loomr.snooze";
export function snoozeStore(storage, key = SNOOZE_KEY) {
  const read = (now = Date.now()) => pruneSnooze(storage.getItem(key), now);
  const write = (map) => { storage.setItem(key, JSON.stringify(map)); return map; };
  return {
    read,
    prune: (now = Date.now()) => write(read(now)),
    snooze: (thread, ms, now = Date.now()) => write(setSnoozeEntry(read(now), thread, now + ms)),
    unsnooze: (thread, now = Date.now()) => write(setSnoozeEntry(read(now), thread, 0)),
  };
}
