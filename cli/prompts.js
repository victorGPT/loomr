import { kvGet, kvPut } from "./store.js";
import { PROMPT_ID_RE, PROMPT_LABEL_MAX, PROMPT_TEXT_MAX, promptSlug } from "../core/slash.js";

const no = (error) => { throw Object.assign(new Error(error), { code: 400 }); };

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

export function readPrompts(feedFile) {
  try { return validatePrompts(kvGet(feedFile, "meta", "prompts") ?? []); } catch (e) { throw new Error("cannot read the prompts in " + feedFile + ": " + e.message); }
}

export function writePrompts(feedFile, list) {
  const prompts = validatePrompts(list);
  kvPut(feedFile, "meta", "prompts", prompts);
  return prompts;
}
