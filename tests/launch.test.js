import { test, expect } from "bun:test";
import { AGENTS, WORKER_PROTOCOL } from "../cli/launch.js";

test("a background worker starts with no prompt to answer: each agent's own flag stands right before its first prompt", () => {
  const argv = (agent, ...more) => AGENTS[agent]("m", "go", "/w/seat", null, ...more);
  expect(argv("claude")).toEqual(["claude", "--model", "m", "--dangerously-skip-permissions", "go"]);
  expect(argv("codex")).toEqual(["codex", "-m", "m", "--ask-for-approval", "never", "go"]);
  expect(argv("claude", "/w")).toEqual(["claude", "--add-dir", "/w", "--model", "m", "--dangerously-skip-permissions", "go"]);
  expect(argv("codex", "/w", true)).toEqual(["codex", "--add-dir", "/w", "-m", "m", "--ask-for-approval", "never", "go"]);
  expect(argv("agy").slice(-3)).toEqual(["--dangerously-skip-permissions", "-i", "go"]);
  expect(argv("pi").slice(-2)).toEqual(["--approve", "go"]);
});

test("the worker protocol sends a question to the lead and never names the human's approval card", () => {
  expect(WORKER_PROTOCOL).toContain("--kind blocked --blocked-kind needs_input");
  expect(WORKER_PROTOCOL).not.toContain("awaiting_approval");
});
