import { describe, expect, test } from "bun:test";
import { answeredAt, answersFor, cardRowId, cardWanted, doneNote, draftFor, isPending, permLine, pickIn, questionSummary } from "../web/src/leadcard.js";
import { AGENT_CHANGED } from "../core/herd.js";

const Q = { agent: "agy", questions: [{ text: "one", multi: false, options: [{ label: "a" }, { label: "b" }] }, { text: "many", multi: true, options: [{ label: "x" }, { label: "y" }, { label: "z" }] }] };
const qrow = (id, state, toolUseId = "q" + id) => ({ id, k: "question", question: { ...Q, toolUseId, state } });
const prow = (id, state, toolUseId = "p" + id) => ({ id, k: "perm", text: "Wants to use Bash", perm: { toolUseId, state, title: "Wants to use Bash", command: "ls -la", tool: "Bash" } });

describe("web/src/leadcard.js", () => {
  test("cardWanted: blocked, or the last perm/question row pends; an idle lead asks nothing", () => {
    expect(cardWanted([], "blocked")).toBe(true);
    expect(cardWanted([], "running")).toBe(false);
    expect(cardWanted([{ id: 1, k: "assistant" }, prow(2, "pending")], "running")).toBe(true);
    expect(cardWanted([qrow(1, "pending"), prow(2, "resolved"), { id: 3, k: "assistant" }], "idle")).toBe(false);
    expect(cardWanted([qrow(1, "answered")], null)).toBe(false);
    expect(isPending({ k: "assistant", question: { state: "pending" } })).toBe(false);
  });

  test("cardRowId: the pending row of the card's request, else the last pending row of its kind, else null", () => {
    const rows = [qrow(1, "pending"), prow(2, "pending"), qrow(3, "pending", "toolu_x"), prow(4, "resolved")];
    expect(cardRowId(rows, { kind: "question", request: "toolu_x" })).toBe(3);
    expect(cardRowId(rows, { kind: "question", request: "screen-1" })).toBe(3);
    expect(cardRowId(rows, { kind: "approval", request: "nope" })).toBe(2);
    expect(cardRowId([qrow(1, "answered")], { kind: "question", request: "q1" })).toBe(null);
    expect(cardRowId(rows, null)).toBe(null);
  });

  test("picks, answers and drafts: one choice replaces, many toggle, claude's own answer wins a single choice", () => {
    let p = {};
    p = pickIn(Q, p, 0, 1); p = pickIn(Q, p, 0, 0);
    expect(p).toEqual({ 0: [0] });
    p = pickIn(Q, p, 1, 2); p = pickIn(Q, p, 1, 0); p = pickIn(Q, p, 1, 2);
    expect(p).toEqual({ 0: [0], 1: [0] });
    expect(pickIn(Q, p, 1, 9)).toBe(p);
    expect(answersFor(Q, { 0: [1] }, {})).toBe(null);
    expect(draftFor(Q, {}, { 1: "  " })).toBe(null);
    expect(draftFor(Q, { 0: [1] }, {})).toEqual([{ picks: [1] }, { picks: [] }]);
    expect(answersFor(Q, { 0: [1], 1: [2, 0] }, { 1: " lint " })).toEqual([{ picks: [1] }, { picks: [0, 2], other: "lint" }]);
    expect(answersFor({ ...Q, agent: "claude" }, { 0: [1], 1: [2] }, { 0: "mine" })).toEqual([{ picks: [], other: "mine" }, { picks: [2] }]);
    expect(answersFor(Q, { 0: [1], 1: [2] }, { 0: "mine" })).toEqual([{ picks: [1], other: "mine" }, { picks: [2] }]);
    expect([answeredAt({}, { 0: "x" }, 0), answeredAt({ 1: [] }, {}, 1)]).toEqual([true, false]);
  });

  test("doneNote: nothing when sent, a reason for every other outcome", () => {
    expect(doneNote({ sent: true, result: "sent" })).toBe("");
    expect(doneNote({ sent: false, result: "changed", message: null })).toBe("It changed on screen. Here is what it shows now.");
    expect(doneNote({ sent: false, result: "changed", message: "Another agent took the pane." })).toBe(AGENT_CHANGED);
    expect(doneNote({ sent: false, result: "changed", message: "Another agent took over; some keys may already be in." })).toBe("Another agent took over; some keys may already be in.");
    expect(doneNote({ sent: false, result: "blocked", message: null })).toBe("The terminal could not take this answer. Answer in the terminal.");
    expect(doneNote({ sent: false, result: "failed", message: "" })).toBe("The keys did not go out (failed).");
  });

  test("settled rows read compactly", () => {
    expect(questionSummary({ question: { ...Q, answers: ["b", ""] } })).toEqual([{ text: "one", answer: "b" }, { text: "many", answer: "" }]);
    expect(permLine(prow(1, "resolved"))).toEqual({ title: "Wants to use Bash", command: "ls -la" });
    expect(permLine({ k: "perm", perm: { tool: "Poll", command: "Poll" } })).toEqual({ title: "Poll", command: "" });
  });
});
