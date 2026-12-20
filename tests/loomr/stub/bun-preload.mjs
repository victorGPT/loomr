// Bun test preload: maps gpui-kit, gpui-base and herdr to the local test stubs, and a mod's ./core/<file> to the repo's
// core/<file>: install.sh copies core/ into each mod (Herdr loads nothing from outside a mod's folder), the tests read the
// source itself.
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
