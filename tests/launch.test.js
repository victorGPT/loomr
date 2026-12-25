import { test, expect } from "bun:test";
import { WORKER_PROTOCOL } from "../cli/launch.js";

test("the worker protocol sends a question to the lead and never names the human's approval card", () => {
  expect(WORKER_PROTOCOL).toContain("--kind blocked --blocked-kind needs_input");
  expect(WORKER_PROTOCOL).not.toContain("awaiting_approval");
});
