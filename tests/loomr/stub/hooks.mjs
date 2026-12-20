// Resolves the app's built-in modules to the fakes, and a mod's ./core/<file> to the repo's core/<file> (mod-core.mjs).
import { fileURLToPath, pathToFileURL } from "node:url";
import { modCore } from "./mod-core.mjs";

const map = { "gpui-kit": "./ui.mjs", "gpui-base": "./ui.mjs", herdr: "./herdr.mjs" };
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export async function resolve(spec, ctx, next) {
  if (map[spec]) return { url: new URL(map[spec], import.meta.url).href, shortCircuit: true };
  const core = ctx.parentURL?.startsWith("file:") ? modCore(ROOT, fileURLToPath(ctx.parentURL), spec) : null;
  if (core) return { url: pathToFileURL(core).href, shortCircuit: true };
  return next(spec, ctx);
}
