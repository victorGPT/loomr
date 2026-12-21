import { plugin } from "bun";
import { mock } from "bun:test";
import { fileURLToPath } from "node:url";
import { modCore } from "./mod-core.mjs";
import * as ui from "./ui.mjs";
import * as herdr from "./herdr.mjs";

mock.module("gpui-kit", () => ui);
mock.module("gpui-base", () => ui);
mock.module("herdr", () => herdr);

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
plugin({
  name: "mod-core",
  setup(build) {
    build.onResolve({ filter: /(^|\/)core\/[^/]+\.js$/ }, (args) => {
      const path = modCore(ROOT, args.importer, args.path);
      return path ? { path } : undefined;
    });
  },
});
