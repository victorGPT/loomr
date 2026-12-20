// The prompt library: the human's reusable prompts, one prompts.json beside the feed, so every workspace and every browser
// shares it. The slug rules and limits are core/slash.js's, the same the page uses.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROMPT_ID_RE, PROMPT_LABEL_MAX, PROMPT_TEXT_MAX, promptSlug } from "../core/slash.js";

export const promptsPath = (feedFile) => join(dirname(feedFile), "prompts.json");

// A refused library: `code` 400 tells it from a failed read or write.
const no = (error) => { throw Object.assign(new Error(error), { code: 400 }); };

// The list as it is stored, { id, label, text, pin, autoSend } each, unknown keys left out; throws on the first fault. A prompt
// without an id gets one from its label, clear of every id the list holds.
export function validatePrompts(list) {
  if (!Array.isArray(list)) no("prompts must be an array");
  const taken = new Set(), flag = (p, key, who) => (p[key] === undefined ? false : typeof p[key] === "boolean" ? p[key] : no(who + ": " + key + " must be true or false"));
  const out = list.map((p, i) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) no("prompt " + (i + 1) + " must be an object");
    const label = typeof p.label === "string" ? p.label.trim().replace(/\s+/g, " ") : "";
    if (!label) no("prompt " + (i + 1) + " needs a label");
    const who = 'prompt "' + label.slice(0, PROMPT_LABEL_MAX) + '"';
    if (label.length > PROMPT_LABEL_MAX) no(who + ": label over " + PROMPT_LABEL_MAX + " characters");
    if (typeof p.text !== "string" || !p.text.trim()) no(who + " needs a text");
    if (p.text.length > PROMPT_TEXT_MAX) no(who + ": text over " + PROMPT_TEXT_MAX + " characters");
    const id = p.id ?? null;
    if (id !== null) {
      if (typeof id !== "string" || !PROMPT_ID_RE.test(id)) no(who + ": slug must match " + PROMPT_ID_RE.source);
      if (taken.has(id)) no(who + ': slug "' + id + '" is already in use');
      taken.add(id);
    }
    return { id, label, text: p.text, pin: flag(p, "pin", who), autoSend: flag(p, "autoSend", who) };
  });
  for (const p of out) if (p.id === null) taken.add((p.id = promptSlug(p.label, taken)));
  return out;
}

// [] when there is no library yet. A file that cannot be read as one throws: an empty answer would invite a save over it.
export function readPrompts(feedFile) {
  const path = promptsPath(feedFile);
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { if (e?.code === "ENOENT") return []; throw e; }
  try { return validatePrompts(JSON.parse(raw)); } catch (e) { throw new Error("cannot read " + path + ": " + e.message); }
}

// Writes the whole library atomically (temp file, then rename) and returns it as stored.
export function writePrompts(feedFile, list) {
  const prompts = validatePrompts(list), path = promptsPath(feedFile), tmp = path + "." + process.pid + "." + Date.now().toString(36) + ".tmp";
  mkdirSync(dirname(path), { recursive: true });
  try { writeFileSync(tmp, JSON.stringify(prompts, null, 2) + "\n"); renameSync(tmp, path); }
  catch (e) { try { unlinkSync(tmp); } catch {} throw e; }
  return prompts;
}
