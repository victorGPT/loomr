// The Lead's card in the web Chat (the Herdr card, mods/loomr/cards.js, for the page): what a live lead waits for, an approval
// or a question, read from /api/orch/card and answered with /api/orch/answer and /api/orch/approve. Pure helpers: no
// framework, no DOM, so bun test imports them.
import { AGENT_CHANGED } from "../../core/herd.js";

export const isCardRow = (r) => r?.k === "question" || r?.k === "perm";
export const rowState = (r) => (r?.k === "question" ? r.question?.state : r?.k === "perm" ? r.perm?.state : null) ?? null;
export const rowRequest = (r) => (r?.k === "question" ? r.question?.toolUseId : r?.k === "perm" ? r.perm?.toolUseId : null) ?? null;
export const isPending = (r) => isCardRow(r) && rowState(r) === "pending";

// Whether to read the card (cards.js wanted): the lead shows blocked, or its log ends with a call that waits (a pending
// perm or question row). Otherwise the card is not asked for at all.
export function cardWanted(rows, status) {
  if (status === "blocked") return true;
  return isPending((rows ?? []).filter(isCardRow).at(-1));
}

// The row a card belongs to: the pending row of its request, else the last pending row of its kind; null: the card stands
// alone under the conversation (a picker the log does not show yet, a blocked screen).
export function cardRowId(rows, card) {
  if (!card?.kind) return null;
  const pend = (rows ?? []).filter(isPending), kind = card.kind === "approval" ? "perm" : "question";
  return (pend.find((r) => rowRequest(r) === card.request) ?? pend.filter((r) => r.k === kind).at(-1))?.id ?? null;
}

const otherOf = (others, i) => String(others?.[i] ?? "").trim();
// Claude's single choice takes the own answer over a pick (cards.js answerItem); picks sorted.
const itemOf = (q, picks, others, i, otherWins) => {
  const other = otherOf(others, i), p = otherWins && !q?.multi && other ? [] : [...(picks?.[i] ?? [])].sort((a, b) => a - b);
  return other ? { picks: p, other } : { picks: p };
};
// The answers `answer` takes, one { picks, other? } per question; null while one is empty. picks: { [qi]: number[] },
// others: { [qi]: string }.
export function answersFor(question, picks, others) {
  const qs = question?.questions ?? [], otherWins = question?.agent === "claude", out = [];
  for (let i = 0; i < qs.length; i++) {
    const item = itemOf(qs[i], picks, others, i, otherWins);
    if (!item.picks.length && !item.other) return null;
    out.push(item);
  }
  return out.length ? out : null;
}
// The answers so far (`card --answers`: the helper re-checks `blocked`), null while nothing is picked or typed.
export function draftFor(question, picks, others) {
  const qs = question?.questions ?? [], otherWins = question?.agent === "claude";
  if (!qs.some((_q, i) => (picks?.[i]?.length ?? 0) > 0 || otherOf(others, i))) return null;
  return qs.map((q, i) => itemOf(q, picks, others, i, otherWins));
}
export const answeredAt = (picks, others, i) => Boolean(picks?.[i]?.length || otherOf(others, i));
// Picks option oi of question qi: one choice replaces, many toggle. A new object; the old one is left as it was.
export function pickIn(question, picks, qi, oi) {
  const q = question?.questions?.[qi];
  if (!q || oi < 0 || oi >= (q.options ?? []).length) return picks;
  const now = new Set(q.multi ? picks?.[qi] ?? [] : []);
  if (q.multi && now.has(oi)) now.delete(oi); else now.add(oi);
  return { ...picks, [qi]: [...now].sort((a, b) => a - b) };
}

// What a sent answer's outcome says (cards.js act): "" when it went out, else why not, never a silent success.
export function doneNote(out) {
  if (!out || out.sent) return "";
  const m = typeof out.message === "string" ? out.message : "";
  if (out.result === "changed" && /another agent/i.test(m)) return /some keys may already be in/i.test(m) ? m : AGENT_CHANGED;
  if (out.result === "changed") return m || "It changed on screen. Here is what it shows now.";
  if (out.result === "blocked") return m || "The terminal could not take this answer. Answer in the terminal.";
  return m || "The keys did not go out" + (out.result ? " (" + out.result + ")" : "") + ".";
}

// A settled question row, compactly: each question and what was answered ("" for none).
export function questionSummary(row) {
  const q = row?.question ?? {}, answers = Array.isArray(q.answers) ? q.answers : [];
  return (q.questions ?? []).map((x, i) => ({ text: String(x?.text || x?.header || "Question " + (i + 1)), answer: String(answers[i] ?? "").trim() }));
}
// A perm row's one line: its title or tool, then the command when it says more.
export function permLine(row) {
  const p = row?.perm ?? {}, title = String(row?.text || p.title || p.tool || "a tool").trim(), cmd = String(p.command ?? "").trim();
  return { title, command: cmd && cmd !== title && cmd !== p.tool ? cmd : "" };
}
