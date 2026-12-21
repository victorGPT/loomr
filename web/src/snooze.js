import { pruneSnooze, setSnoozeEntry } from "../../core/view.js";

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
