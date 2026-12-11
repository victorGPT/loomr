// Bun test preload: maps gpui-kit, gpui-base and herdr to the local test stubs.
import { mock } from "bun:test";
import * as ui from "./ui.mjs";
import * as herdr from "./herdr.mjs";

mock.module("gpui-kit", () => ui);
mock.module("gpui-base", () => ui);
mock.module("herdr", () => herdr);
